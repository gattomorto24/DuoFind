import { describe, assert } from '../lib/harness.js';
import { deleteDatabase, useDatabase, getAll } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { exportBackup, importBackup, listingsToCsv, validateBackup } from '../../app/js/db/backup.js';
import { pairKey } from '../../app/js/engine/defaults.js';

const DB = 'duofind-test-unit';
const rec = (id, extra = {}) => ({ id, platform: id.split(':')[0], externalId: id.split(':')[1], title: `Annuncio ${id}`, price: 1000, photos: [{ url: `https://i.ebayimg.com/images/g/${id.replace(':', '')}/s-l500.jpg` }], ...extra });

describe('Database locale (IndexedDB)', async (it) => {
  await deleteDatabase(DB);
  useDatabase(DB);

  it('inserisce nuovi annunci', async () => {
    const r = await repo.upsertListings([rec('ebay:111111111111'), rec('vinted:222')]);
    assert.equal(r.added, 2);
    assert.equal(await repo.countListings(), 2);
    assert.equal(await repo.countListings('ebay'), 1);
  });

  it('reimportazione: niente doppioni, campi vuoti non cancellano i dati', async () => {
    const r = await repo.upsertListings([rec('ebay:111111111111', { title: '', price: null, description: 'nuova descrizione' })]);
    assert.equal(r.added, 0); assert.equal(r.updated, 1);
    const l = await repo.getListing('ebay:111111111111');
    assert.equal(l.title, 'Annuncio ebay:111111111111');
    assert.equal(l.price, 1000);
    assert.equal(l.description, 'nuova descrizione');
    const again = await repo.upsertListings([rec('ebay:111111111111', { title: '', price: null, description: 'nuova descrizione' })]);
    assert.equal(again.unchanged, 1);
  });

  it('salva hash e miniature delle foto e li conserva alla reimportazione', async () => {
    await repo.setPhotoResult('ebay:111111111111', 0, { h: { v: 2, p: '0'.repeat(16) }, err: null }, new Blob([new Uint8Array(10)], { type: 'image/jpeg' }));
    let l = await repo.getListing('ebay:111111111111');
    assert.equal(l.hashStatus, 'done');
    assert.ok(l.photos[0].thumbId);
    // stessa foto in un'altra dimensione: hash conservato
    await repo.upsertListings([rec('ebay:111111111111', { photos: [{ url: 'https://i.ebayimg.com/images/g/ebay111111111111/s-l1600.jpg' }] })]);
    l = await repo.getListing('ebay:111111111111');
    assert.ok(l.photos[0].h, 'hash conservato');
    assert.ok((await repo.getImage(l.photos[0].thumbId)).blob instanceof Blob);
  });

  it('decisioni manuali: conferma, rifiuto e annullamento', async () => {
    await repo.replaceMatches([{ id: pairKey('ebay:111111111111', 'vinted:222'), aId: 'ebay:111111111111', bId: 'vinted:222', score: 70, status: 'auto' }]);
    await repo.setDecision('ebay:111111111111', 'vinted:222', 'confirmed', { score: 70 });
    let m = (await repo.getAllMatches())[0];
    assert.equal(m.status, 'confirmed');
    await repo.setDecision('ebay:111111111111', 'vinted:222', 'rejected', { score: 70 });
    m = (await repo.getAllMatches())[0];
    assert.equal(m.status, 'rejected');
    assert.equal((await repo.getAllDecisions()).length, 1);
    await repo.removeDecision('ebay:111111111111', 'vinted:222');
    m = (await repo.getAllMatches())[0];
    assert.equal(m.status, 'auto');
    assert.equal((await repo.getAllDecisions()).length, 0);
  });

  it('collegamento manuale di due annunci non proposti', async () => {
    await repo.upsertListings([rec('vinted:333')]);
    await repo.setDecision('ebay:111111111111', 'vinted:333', 'confirmed', { score: 55 });
    const m = (await repo.getAllMatches()).find((x) => x.id === pairKey('ebay:111111111111', 'vinted:333'));
    assert.ok(m && m.manual && m.status === 'confirmed');
  });

  it('impostazioni: valori predefiniti uniti a quelli salvati', async () => {
    await repo.saveSettings({ weights: { photo: 60 } });
    const s = await repo.loadSettings();
    assert.equal(s.weights.photo, 60);
    assert.equal(s.weights.title, 25);
    assert.equal(s.thresholds.probable, 80);
  });

  it('storico importazioni', async () => {
    const id = await repo.addImport({ source: 'csv', fileName: 'x.csv', counts: { rows: 2 } });
    await repo.updateImport({ id, source: 'csv', fileName: 'x.csv', status: 'completata', counts: { rows: 2, added: 2 } });
    const list = await repo.listImports();
    assert.ok(list.some((i) => i.id === id && i.status === 'completata'));
  });

  it('backup completo e ripristino (con miniature)', async () => {
    const b = await exportBackup();
    validateBackup(b);
    assert.equal(b.stores.listings.length, 3);
    assert.ok(b.images.length >= 1 && b.images[0].dataUrl.startsWith('data:image/jpeg'));
    await repo.clearAll();
    assert.equal(await repo.countListings(), 0);
    const r = await importBackup(JSON.parse(JSON.stringify(b)));
    assert.equal(r.listings, 3);
    assert.equal(await repo.countListings(), 3);
    const l = await repo.getListing('ebay:111111111111');
    assert.ok((await repo.getImage(l.photos[0].thumbId)).blob.size > 0);
  });

  it('un file qualsiasi non viene scambiato per un backup', () => {
    assert.throws(() => validateBackup({ app: 'altro' }), /non è un backup/);
  });

  it('esportazione CSV leggibile', async () => {
    const ls = await repo.getAllListings();
    const csv = listingsToCsv(ls, { matchOf: new Map(), reviewOf: new Map(), byId: new Map(ls.map((l) => [l.id, l])) });
    assert.ok(csv.startsWith('﻿Piattaforma;'));
    assert.equal(csv.split('\r\n').length, 4);
  });

  it('eliminazione di annunci con miniature e corrispondenze', async () => {
    await repo.deleteListings(['ebay:111111111111']);
    assert.equal(await repo.getListing('ebay:111111111111'), undefined);
    assert.equal((await getAll('images', 'listingId', 'ebay:111111111111')).length, 0);
    assert.ok(!(await repo.getAllMatches()).some((m) => m.aId === 'ebay:111111111111' || m.bId === 'ebay:111111111111'));
  });
});
