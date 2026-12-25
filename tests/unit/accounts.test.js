// Cambio del profilo collegato: gli annunci dell'account di prima si mettono da
// parte, senza aprirli uno per uno e senza darli per venduti. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { syncProfiles } from '../../app/js/services/profile-sync.js';
import { startUpdate, pageChecksFor, missingChecks, MISSING_BATCH } from '../../app/js/services/auto-update.js';
import { accountKey, isOther, ownListings, ownMatches, otherAccountListings } from '../../app/js/services/accounts.js';
import { checkableListings } from '../../app/js/services/status-check.js';
import { nextAvailability } from '../../app/js/services/listing-status.js';
import { needsPhotoVisit, archiveTargets } from '../../app/js/services/photo-archive.js';
import { batchCandidates } from '../../app/js/services/vinted-batch.js';
import { toDeleteFromData } from '../../app/js/services/to-delete.js';
import { analysisSignature, matchInput } from '../../app/js/services/analysis.js';
import { mergeWardrobe, profileToOpen } from '../../app/js/services/wardrobe-link.js';
import { state, loadState } from '../../app/js/services/state.js';
import { renderListings } from '../../app/js/ui/views/listings.js';
import { profilesPanelHtml } from '../../app/js/ui/profiles.js';
import { updateSummary } from '../../app/js/ui/status-runner.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const noSleep = async () => {};
const OLD = 'https://www.vinted.it/member/7000001-account_vecchio';
const NEW = 'https://www.vinted.it/member/7000002-account_nuovo';
const SET = (vinted) => mergeSettings({ profiles: { vinted, skip: { ebay: true } }, photos: { archive: false } });
const ids = (from, n) => Array.from({ length: n }, (_, k) => String(from + k));
const idOf = (n) => `vinted:${n}`;
const ago = (days) => new Date(Date.now() - days * 86400000).toISOString();

const item = (id) => ({ id: Number(id), title: `Oggetto finto ${id}`, price: { amount: '8.0', currency_code: 'EUR' }, url: `https://www.vinted.it/items/${id}`, photos: [{ url: `https://images1.vinted.net/t/01_a${id}/f800/1.webp` }, { url: `https://images1.vinted.net/t/01_b${id}/f800/2.webp` }] });
/** Un sito finto con più armadi; `calls` conta le pagine degli annunci aperte. */
function site(wardrobes, page = { state: 'active', detail: 'Vinted: in vendita' }) {
  const calls = [];
  const request = async (type, p) => {
    if (type === 'vintedProfilePage') {
      const all = wardrobes[p.memberId] || [];
      return { status: 200, json: { items: all.slice((p.page - 1) * 20, p.page * 20).map(item), pagination: { current_page: p.page, total_pages: Math.max(1, Math.ceil(all.length / 20)), total_entries: all.length } } };
    }
    if (type === 'checkListing') { calls.push(p.externalId); return { ...page, checkedAt: new Date().toISOString(), evidence: [] }; }
    return { ok: true };
  };
  return { request, calls };
}
const update = (settings, s) => startUpdate({ settings, manual: true, request: s.request, sleep: noSleep, minDelayMs: 0 }).done;
const stateOf = async (n) => (await repo.getListing(idOf(n))).availability.state;
const fresh = async (name) => { await deleteDatabase(name); useDatabase(name); };
/** L'archivio com'era prima della 2.7.1: nessun segno dell'account. */
const forgetOwners = async () => repo.patchListings((await repo.getAllListings()).map((l) => [l.id, { owner: null }]));

describe('Cambio di account: gli annunci di prima non si aprono uno per uno', async (it) => {
  const DB = 'duofind-test-accounts';
  await fresh(DB);
  const old = ids(5000000, 150);
  const now = ids(6000000, 5);

  it('150 annunci del vecchio account: nessuna pagina aperta, tutti messi da parte', async () => {
    await update(SET(OLD), site({ 7000001: old }));
    assert.equal((await repo.getListing(idOf(old[0]))).owner, 'vinted:7000001');
    const s = site({ 7000001: old, 7000002: now });
    const sum = await update(SET(NEW), s);
    assert.deepEqual(s.calls, []);
    assert.equal(sum.sync.platforms.vinted.otherAccount, 150);
    assert.equal(sum.sync.platforms.vinted.missing, 0);
    assert.equal((await repo.getAllListings()).length, 155, 'nessun annuncio eliminato');
    assert.ok((await repo.getAllListings()).filter((l) => l.owner === 'vinted:7000001').every(isOther));
    assert.ok(/150 di un altro account Vinted, messi da parte/.test(updateSummary(sum).parts.join()));
  });

  it('i giri dopo non li riprendono', async () => {
    const s = site({ 7000002: now });
    const at = (await repo.getListing(idOf(old[0]))).availability.checkedAt;
    const sum = await update(SET(NEW), s);
    assert.deepEqual(s.calls, []);
    assert.equal(sum.sync.platforms.vinted.otherAccount, 150);
    assert.equal(sum.sync.platforms.vinted.setAside, 0);
    assert.equal((await repo.getListing(idOf(old[0]))).availability.checkedAt, at, 'non vengono riscritti ogni volta');
  });

  it('nel nuovo account sparisce davvero un annuncio: si controlla solo quello', async () => {
    const s = site({ 7000002: now.slice(1) }, { state: 'sold', detail: 'Vinted: venduto' });
    await update(SET(NEW), s);
    assert.deepEqual(s.calls, [now[0]]);
    assert.equal(await stateOf(now[0]), 'sold');
  });

  it('ricolleghi il vecchio account: tornano, e chi manca risulta sparito', async () => {
    const s = site({ 7000001: old.slice(1), 7000002: now.slice(1) });
    const r = await syncProfiles({ settings: SET(`${OLD}\n${NEW}`), request: s.request, sleep: noSleep });
    assert.equal(r.platforms.vinted.otherAccount, 0);
    assert.equal(await stateOf(old[1]), 'active');
    assert.equal(await stateOf(old[0]), 'missing');
    assert.deepEqual(r.missing.map((l) => l.id), [idOf(old[0])]);
  });

  it('nuovo account ancora vuoto', async () => {
    await fresh(`${DB}-empty`);
    await update(SET(OLD), site({ 7000001: old }));
    const s = site({ 7000002: [] });
    const sum = await update(SET(NEW), s);
    assert.deepEqual(s.calls, []);
    assert.equal(sum.sync.platforms.vinted.otherAccount, 150);
  });
});

describe('Cambio di account fatto prima della 2.7.1', async (it) => {
  // Quello che la 2.7.0 aveva già scritto: tutti «Forse venduto», una parte aperta.
  const after270 = async (db, { nowOnline }) => {
    await fresh(db);
    const old = ids(5000000, 100);
    await syncProfiles({ settings: SET(OLD), request: site({ 7000001: old }).request, sleep: noSleep });
    // Venduto e sparito quando il vecchio account era ancora collegato.
    await repo.patchListings([
      [idOf(old[0]), { availability: { state: 'sold', detail: 'Vinted: venduto', method: 'page', checkedAt: ago(9), since: ago(9) } }],
      [idOf(old[1]), { availability: { state: 'missing', detail: 'Non c\'è più nel profilo account_vecchio: probabilmente venduto o mancante', method: 'profile-missing', checkedAt: ago(9), since: ago(9) } }],
    ]);
    const switched = ago(1);
    if (nowOnline.length) {
      const importId = await repo.addImport({ source: 'profilo Vinted', platform: 'vinted', fileName: 'Profilo Vinted: account_nuovo', status: 'completata', date: switched });
      await repo.upsertListings(nowOnline.map((n) => ({ id: idOf(n), platform: 'vinted', externalId: n, title: `Oggetto finto ${n}`, photos: [] })), { importId });
      await repo.setAvailability(nowOnline.map((n) => [idOf(n), { state: 'active', detail: 'Vinted: in vendita nel profilo account_nuovo', method: 'profile' }]));
    }
    await repo.patchListings(old.slice(2).map((n, k) => [idOf(n), {
      availability: k < 10 ? { state: 'active', detail: 'Vinted: in vendita', method: 'page', checkedAt: ago(0.9), since: ago(0.9), previous: 'missing' }
        : k < 20 ? { state: 'removed', detail: 'Vinted: rimosso', method: 'page', checkedAt: ago(0.9), since: ago(0.9), previous: 'missing' }
          : { state: 'missing', detail: 'Non c\'è più nel profilo account_nuovo: probabilmente venduto o mancante', method: 'profile-missing', checkedAt: switched, since: switched, previous: 'active' },
    }]));
    await forgetOwners();
    return old;
  };

  for (const [name, nowOnline] of [['con annunci nel nuovo account', ids(6000000, 3)], ['con il nuovo account ancora vuoto', []]]) {
    it(`riconosce gli annunci di prima, ${name}`, async () => {
      const old = await after270(`duofind-test-accounts-270-${nowOnline.length}`, { nowOnline });
      const s = site({ 7000002: nowOnline });
      const sum = await update(SET(NEW), s);
      assert.equal(sum.sync.platforms.vinted.otherAccount, 98);
      assert.equal(await stateOf(old[0]), 'sold', 'una vendita vera resta');
      assert.equal(await stateOf(old[1]), 'missing', 'sparito quando il vecchio era ancora collegato');
      assert.equal(await stateOf(old[5]), 'otheraccount', 'già aperto: in vendita, ma altrove');
      assert.equal(await stateOf(old[15]), 'otheraccount', 'risultato rimosso solo dopo il cambio');
      assert.equal(await stateOf(old[60]), 'otheraccount');
      assert.deepEqual(s.calls, []);
    });
  }

  it('annuncio importato da un file, senza account: segue quelli di prima', () => {
    const L = (id, extra) => ({ id: idOf(id), platform: 'vinted', externalId: String(id), createdAt: ago(30), ...extra });
    const file = L(1); const recent = L(2, { createdAt: ago(0.5) }); const labelled = L(3, { owner: 'vinted:7000001' });
    const run = (listings) => otherAccountListings({ platform: 'vinted', listings, seen: new Set(), profiles: [{ memberId: '7000002', login: 'account_nuovo' }], imports: [{ id: 9, platform: 'vinted', fileName: 'Profilo Vinted: account_nuovo', date: ago(1) }] }).aside.map((l) => l.id);
    assert.deepEqual(run([file, recent, labelled]), [file.id, labelled.id]);
    assert.deepEqual(run([file, recent]), [], 'se non c\'era un altro account è solo sparito');
  });
});

describe('Stesso account, altri casi', async (it) => {
  it('lo stesso profilo scritto senza nome non è un altro account', async () => {
    await fresh('duofind-test-accounts-same');
    const list = ids(5000000, 4);
    await syncProfiles({ settings: SET(OLD), request: site({ 7000001: list }).request, sleep: noSleep });
    await forgetOwners();
    const r = await syncProfiles({ settings: SET('7000001'), request: site({ 7000001: list.slice(1) }).request, sleep: noSleep });
    assert.equal(r.platforms.vinted.otherAccount, 0);
    assert.equal(await stateOf(list[0]), 'missing');
  });

  it('eBay: link del negozio e nome utente sono lo stesso account', () => {
    const L = (id, owner) => ({ id: `ebay:${id}`, platform: 'ebay', externalId: String(id), owner });
    const store = accountKey('ebay', { store: 'NegozioFinto' });
    const listings = [L(1, store), L(2, store), L(3, 'ebay:qualcun_altro')];
    const r = otherAccountListings({ platform: 'ebay', listings, seen: new Set(['ebay:1']), profiles: [{ user: 'Venditore_Finto' }] });
    assert.deepEqual(r.aside.map((l) => l.id), ['ebay:3']);
  });

  it('tanti spariti insieme: un gruppo per giro, prima quelli mai aperti', async () => {
    await fresh('duofind-test-accounts-many');
    const list = ids(5000000, 100);
    const settings = SET(OLD);
    await update(settings, site({ 7000001: list }));
    const opened = [];
    for (const left of [60, 20, 0]) {
      const s = site({ 7000001: [] }, { state: 'removed', detail: 'Vinted: rimosso' });
      const sum = await update(settings, s);
      assert.equal(s.calls.length, Math.min(MISSING_BATCH.vinted, 100 - opened.length));
      assert.equal(sum.checks.later, left);
      opened.push(...s.calls);
    }
    assert.equal(new Set(opened).size, 100, 'tutti, una volta sola');
  });

  it('chi è già stato aperto senza risposta non passa davanti agli altri', () => {
    const at = ago(3);
    const L = (id, a) => ({ id: idOf(id), platform: 'vinted', externalId: String(id), availability: { state: 'missing', method: 'profile-missing', checkedAt: at, ...a } });
    const tried = ids(1000, 40).map((n) => L(n, { lastCheck: { state: 'unknown', at: ago(2) } }));
    const never = ids(2000, 10).map((n) => L(n));
    const r = missingChecks({ missing: [...tried, ...never], settings: SET(OLD) });
    assert.deepEqual(r.list.slice(0, 10).map((l) => l.id), never.map((l) => l.id));
    assert.equal(r.later, 10);
  });
});

describe('Annunci di un altro account: fuori dagli elenchi, non dall\'archivio', async (it) => {
  const e = { id: 'ebay:300000000001', platform: 'ebay', externalId: '300000000001', title: 'Vaso finto blu', price: 1000, photos: [{ url: 'https://i.ebayimg.com/images/g/A/s-l500.jpg' }], availability: { state: 'active', checkedAt: ago(0) } };
  const v = { id: 'vinted:5000001', platform: 'vinted', externalId: '5000001', title: 'Vaso finto blu', price: 1000, photos: [{ url: 'https://images1.vinted.net/t/01_a/f800/1.webp' }], availability: { state: 'otheraccount', method: 'profile-other', checkedAt: ago(0) } };
  const m = { id: 'x', aId: e.id, bId: v.id, score: 99, status: 'confirmed' };
  const settings = SET(NEW);

  it('niente pagine, foto o confronto; l\'oggetto eBay si può ripubblicare', async () => {
    assert.deepEqual(ownListings([e, v]), [e]);
    assert.deepEqual(ownMatches([m], [e, v]), []);
    assert.deepEqual(checkableListings([e, v]), [e]);
    assert.ok(!needsPhotoVisit(v));
    assert.deepEqual(archiveTargets([v], settings), []);
    assert.deepEqual(pageChecksFor({ listings: [v], settings: mergeSettings({}), auto: true }), []);
    assert.equal(analysisSignature([e, v]), analysisSignature([e]));
    await fresh('duofind-test-accounts-view');
    assert.deepEqual((await matchInput([e, v], settings)).map((l) => l.id), [e.id]);
    assert.deepEqual(batchCandidates([e, v], { matches: [m], settings }).map((l) => l.id), [e.id]);
    assert.equal(toDeleteFromData({ listings: [e, v], matches: [m], thresholds: settings.thresholds }).items.length, 0);
    assert.equal(mergeWardrobe([], [v]).added, 0);
    assert.equal(mergeWardrobe([{ itemId: '5000001', title: 'Vaso finto blu' }], [v]).removed, 0, 'chi è già nell\'armadio resta');
  });

  it('la pagina dell\'annuncio non lo riporta fra i tuoi, il profilo sì', () => {
    const page = nextAvailability(v.availability, { state: 'active', method: 'page' });
    assert.equal(page.state, 'otheraccount');
    assert.equal(page.lastCheck.state, 'active');
    assert.equal(nextAvailability(v.availability, { state: 'active', method: 'profile' }).state, 'active');
  });

  it('app: niente in «Verifiche» o fra i doppi; si vede con il filtro', async () => {
    await repo.saveSettings(settings);
    await repo.upsertListings([e, v]);
    await repo.setAvailability([[e.id, e.availability], [v.id, v.availability]]);
    await repo.replaceMatches([m]);
    await repo.setMeta('lastProfileSync', { at: ago(0), platforms: { vinted: { found: 0, total: 0, complete: true, missing: 0, otherAccount: 1 } }, stops: {} });
    await loadState();
    assert.equal(state.view.gone.todo, 0);
    assert.equal(state.view.accepted.length, 0);
    assert.equal(state.view.vinted.length, 0);
    assert.deepEqual([state.view.own, state.view.otherAccount], [1, 1]);
    assert.ok(/1 di un altro account/.test(profilesPanelHtml()));
    const box = document.createElement('div');
    const rows = () => [...box.querySelectorAll('tr[data-id]')].map((x) => x.dataset.id);
    renderListings(box, {}, { params: { stato: '' } });
    assert.deepEqual(rows(), [e.id]);
    renderListings(box, {}, { params: { stato: 'other' } });
    assert.deepEqual(rows(), [v.id]);
    assert.ok(/Altro account/.test(box.textContent));
    renderListings(box, {}, { params: { stato: '' } });
  });

  it('CronoBridge apre il profilo collegato, non quello di prima', () => {
    assert.equal(profileToOpen(OLD, NEW), NEW);
    assert.equal(profileToOpen(`${NEW}?tab=closet`, NEW), `${NEW}?tab=closet`);
    assert.equal(profileToOpen('', NEW), NEW);
    assert.equal(profileToOpen(OLD, ''), OLD);
    assert.equal(profileToOpen(OLD, `${NEW}\n${OLD}`), OLD);
  });
});
