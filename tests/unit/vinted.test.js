// Pacchetto Vinted (da eBay alla coda di CronoBridge), confronto automatico,
// trasferimento dei dati nell'estensione. Solo dati sintetici.
import { describe, assert } from '../lib/harness.js';
import {
  bigPhotoUrl, priceText, calibratedPrice, packagePhotos, queueItemFromListing, packageCandidates,
  needsEnrichment, mergeQueue, queueSummary, buildPackageZip, KEY_PREFIX, VINTED_PHOTO_LIMIT,
} from '../../app/js/services/vinted-package.js';
import { analysisSignature, analysisDue, AUTO_ANALYSIS_GAP_MS } from '../../app/js/services/analysis.js';
import { encodeValue, moveToExtension, MOVE_ORDER } from '../../app/js/services/move-to-extension.js';
import { startStatusCheck } from '../../app/js/services/status-check.js';
import { openZip } from '../../app/js/lib/zip.js';
import { parseCsv, rowsToObjects } from '../../app/js/import/csv.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const photo = (k, size = 500) => ({ url: `https://i.ebayimg.com/images/g/FAKE${k}/s-l${size}.jpg` });
const E = (id, extra = {}) => ({
  id: `ebay:${id}`, platform: 'ebay', externalId: id, url: `https://www.ebay.it/itm/${id}`,
  title: `Oggetto finto ${id}`, description: 'Descrizione inventata', price: 1250, condition: 'Usato', category: 'Libri',
  brand: 'MarcaFinta', photos: [photo(1), photo(2)], ...extra,
});
const V = (id, extra = {}) => ({ id: `vinted:${id}`, platform: 'vinted', externalId: id, title: `Vinted finto ${id}`, price: 900, photos: [], ...extra });

describe('Pacchetto Vinted: dati dall\'annuncio eBay', (it) => {
  it('foto grandi, prezzo come testo, prezzo adattato', () => {
    assert.equal(bigPhotoUrl('https://i.ebayimg.com/images/g/ABC/s-l500.jpg'), 'https://i.ebayimg.com/images/g/ABC/s-l1600.jpg');
    assert.equal(bigPhotoUrl('https://i.ebayimg.com/images/g/ABC/s-l140.webp?x=1'), 'https://i.ebayimg.com/images/g/ABC/s-l1600.jpg');
    assert.equal(bigPhotoUrl('https://example.org/a.jpg'), 'https://example.org/a.jpg', 'gli altri indirizzi restano uguali');
    assert.equal(priceText(1250), '12.5');
    assert.equal(priceText(1000), '10');
    assert.equal(priceText(1999), '19.99');
    assert.equal(priceText(0), '');
    assert.equal(priceText(null), '');
    assert.equal(calibratedPrice('12.5'), '15');
    assert.equal(calibratedPrice('1'), '5', 'minimo 5 €');
    assert.equal(calibratedPrice(''), '');
  });

  it('solo foto di eBay, senza doppioni, al massimo 20', () => {
    const many = Array.from({ length: 24 }, (_, i) => photo(i));
    assert.equal(packagePhotos({ photos: many }).length, VINTED_PHOTO_LIMIT);
    const mixed = { photos: [photo(1), photo(1, 140), { url: 'https://images1.vinted.net/t/x.jpg' }, { url: 'http://i.ebayimg.com/images/g/X/s-l500.jpg' }, { name: 'locale.jpg' }] };
    assert.deepEqual(packagePhotos(mixed), ['https://i.ebayimg.com/images/g/FAKE1/s-l1600.jpg']);
  });

  it('voce della coda di CronoBridge', () => {
    const q = queueItemFromListing(E('110000000001'), '2026-01-01T00:00:00.000Z');
    assert.equal(q.key, `${KEY_PREFIX}ebay:110000000001`);
    assert.equal(q.itemId, '110000000001');
    assert.equal(q.ebayUrl, 'https://www.ebay.it/itm/110000000001');
    assert.equal(q.title, 'Oggetto finto 110000000001');
    assert.equal(q.description, 'Descrizione inventata');
    assert.equal(q.descriptionSource, 'duofind');
    assert.equal(q.price, '12.5');
    assert.equal(q.originalPrice, '12.5');
    assert.equal(q.calibratedPrice, '15');
    assert.equal(q.priceMode, 'original');
    assert.equal(q.sourceCondition, 'Usato');
    assert.equal(q.status, 'pending');
    assert.equal(q.imageUrls.length, 2);
    assert.ok(q.imageUrls.every((u) => u.endsWith('/s-l1600.jpg')));
    assert.equal(q.addedAt, '2026-01-01T00:00:00.000Z');
    const long = queueItemFromListing(E('110000000002', { title: 'x'.repeat(150), description: null }));
    assert.equal(long.title.length, 100, 'titolo tagliato al limite di Vinted');
    assert.equal(long.description, '');
    assert.equal(long.descriptionSource, '');
    const old = queueItemFromListing(E('110000000003', { title: 'VASO BLU DI PROVA', description: 'eBay div> - Vaso integro.\n\nMisure 10x20.', photos: Array.from({ length: 24 }, (_, i) => photo(i + 1)) }));
    assert.equal(old.title, 'Vaso Blu di Prova');
    assert.equal(old.description, 'Vaso integro.\n\nMisure 10x20.');
    assert.equal(old.imageUrls.length, 20, 'il massimo di Vinted');
  });

  it('quali annunci proporre', () => {
    const list = [
      E('1'), E('2'), E('3'), E('4', { availability: { state: 'sold' } }), E('5', { title: '' }), E('6'), V('7'),
      E('8', { availability: { state: 'active' } }),
    ];
    const view = { matchOf: new Map([['ebay:2', {}]]), reviewOf: new Map([['ebay:3', {}]]) };
    const ids = packageCandidates(list, view, new Set([`${KEY_PREFIX}ebay:6`])).map((l) => l.id);
    assert.deepEqual(ids, ['ebay:1', 'ebay:8'], 'esclusi: doppio, da controllare, venduto, senza titolo, già in coda, Vinted');
  });

  it('quando aprire prima la pagina eBay', () => {
    assert.ok(!needsEnrichment(E('1', { isbnCheckedAt: '2026-01-01T00:00:00Z' })), 'descrizione, 2 foto e ISBN verificato: pronto');
    assert.ok(needsEnrichment(E('1')), 'libro: cerco anche l’ISBN nelle specifiche eBay');
    assert.ok(needsEnrichment(E('1', { description: '' })), 'manca la descrizione');
    assert.ok(needsEnrichment(E('1', { photos: [photo(1)] })), 'una sola foto mai verificata');
    assert.ok(!needsEnrichment(E('1', { photos: [photo(1)], photosCheckedAt: '2026-01-01T00:00:00Z', isbnCheckedAt: '2026-01-01T00:00:00Z' })), 'foto e ISBN già letti dalla pagina');
    const five = { photos: [1, 2, 3, 4, 5].map((n) => photo(n)), isbnCheckedAt: '2026-01-01T00:00:00Z' };
    assert.ok(needsEnrichment(E('1', five)), 'cinque foto: potevano essere solo quelle dei dati strutturati');
    assert.ok(!needsEnrichment(E('1', { ...five, galleryReadAt: '2026-01-01T00:00:00Z' })), 'galleria già letta');
    assert.ok(needsEnrichment(E('1', { description: 'eBay', isbnCheckedAt: '2026-01-01T00:00:00Z' })), '«eBay» non è una descrizione');
    assert.ok(!needsEnrichment(V('1', { description: '' })), 'solo eBay');
  });
});

describe('Pacchetto Vinted: coda e file ZIP', (it) => {
  const item = (id, extra = {}) => ({ ...queueItemFromListing(E(id)), ...extra });

  it('unione con la coda: nuovi in fondo, in attesa aggiornati, pubblicati lasciati stare', () => {
    const queue = [
      { key: 'cb:esterno', title: 'Annuncio di CronoBridge', status: 'published' },
      { ...item('1'), title: 'Vecchio titolo', addedAt: '2025-01-01T00:00:00.000Z' },
      { ...item('2'), status: 'published' },
    ];
    const r = mergeQueue(queue, [item('1'), item('2', { title: 'Nuovo' }), item('3'), { title: 'senza chiave' }], 0);
    assert.equal(r.added, 1);
    assert.equal(r.updated, 1);
    assert.equal(r.kept, 1);
    assert.equal(r.queue.length, 4);
    assert.equal(r.queue[1].title, 'Oggetto finto 1', 'dati aggiornati');
    assert.equal(r.queue[1].addedAt, '2025-01-01T00:00:00.000Z', 'data di inserimento conservata');
    assert.equal(r.queue[1].status, 'pending');
    assert.equal(r.queue[2].status, 'published');
    assert.equal(r.queue[2].title, 'Oggetto finto 2', 'pubblicato: non toccato');
    assert.equal(r.queue[3].key, `${KEY_PREFIX}ebay:3`);
    assert.equal(r.cursor, 1, 'il cursore va al primo in attesa');
    assert.equal(queue[1].title, 'Vecchio titolo', 'la coda originale non cambia');
    assert.equal(mergeQueue(r.queue, [], 3).cursor, 3, 'cursore valido: resta');
    assert.equal(mergeQueue([], [], 5).cursor, 0);
  });

  it('riepilogo della coda', () => {
    const s = queueSummary([{ key: 'cb:x', status: 'published' }, { key: `${KEY_PREFIX}ebay:1`, status: 'pending' }, { key: `${KEY_PREFIX}ebay:2`, status: 'skipped' }, { key: `${KEY_PREFIX}ebay:3` }]);
    assert.deepEqual([s.total, s.pending, s.published, s.skipped], [4, 2, 1, 1]);
    assert.deepEqual(s.keys, { [`${KEY_PREFIX}ebay:1`]: 'pending', [`${KEY_PREFIX}ebay:2`]: 'skipped', [`${KEY_PREFIX}ebay:3`]: 'pending' });
    assert.equal(queueSummary(null).total, 0);
  });

  it('il riepilogo esclude dagli annunci pronti gli scarti e i possibili duplicati', () => {
    const s = queueSummary([
      { key: 'valid', status: 'pending' }, { key: 'rejected', status: 'pending', autoError: 'ISBN richiesto' },
      { key: 'possible', status: 'pending' }, { key: 'done', status: 'published' },
    ], new Set(['possible']));
    assert.deepEqual([s.pending, s.ready, s.attention], [3, 1, 2]);
    assert.deepEqual(s.readyKeys, ['valid']);
    assert.deepEqual(s.failedKeys, ['rejected', 'possible']);
  });

  it('ZIP: CSV per CronoBridge, foto per annuncio, schede di testo; le foto non scaricabili si contano', async () => {
    const items = [item('1'), item('2', { title: 'Oggetto finto 1' }), item('3', { imageUrls: [] })];
    const asked = [];
    const fetchBlob = async (u) => {
      asked.push(u);
      if (u.includes('FAKE2') && u.includes('/s-l1600') && asked.length === 4) throw new Error('HTTP 404');
      return new Blob([new Uint8Array([0xff, 0xd8, 0xff, asked.length])], { type: 'image/jpeg' });
    };
    const progress = [];
    const z = await buildPackageZip(items, { fetchBlob, onProgress: (p) => progress.push(p.done) });
    assert.equal(asked.length, 4);
    assert.equal(z.photos, 3);
    assert.equal(z.failed, 1);
    assert.deepEqual(progress, [1, 2, 3, 4]);
    const entries = await openZip(z.blob);
    const names = entries.map((e) => e.name);
    assert.equal(names[0], 'duofind-pacchetto-vinted.csv');
    assert.includes(names, 'foto/Oggetto finto 1/01.jpg');
    assert.includes(names, 'foto/Oggetto finto 1_2/01.jpg', 'stesso titolo: cartella distinta');
    assert.ok(!names.includes('foto/Oggetto finto 1_2/02.jpg'), 'foto non scaricata: assente');
    assert.includes(names, 'foto/Oggetto finto 3/info-annuncio.txt');
    const csv = rowsToObjects(parseCsv(new TextDecoder().decode(await entries[0].read()), ','));
    assert.deepEqual(csv.headers.slice(0, 4), ['Item number', 'Title', 'Description', 'Start price']);
    assert.equal(csv.records.length, 3);
    assert.equal(csv.records[0]['Item number'], '1');
    assert.equal(csv.records[0]['Start price'], '12.5');
    assert.equal(csv.records[0]['Picture Files'], 'foto/Oggetto finto 1/01.jpg|foto/Oggetto finto 1/02.jpg');
    const info = new TextDecoder().decode(await entries.find((e) => e.name === 'foto/Oggetto finto 1/info-annuncio.txt').read());
    assert.ok(info.includes('Descrizione inventata') && info.includes('12.5 EUR'));
  });

  it('ZIP: si ferma quando lo chiedi', async () => {
    const ctl = { stopped: false };
    let n = 0;
    const z = await buildPackageZip([item('1'), item('2')], { ctl, fetchBlob: async () => { n++; ctl.stopped = true; return new Blob(['x'], { type: 'image/jpeg' }); } });
    assert.equal(n, 1);
    assert.equal(z.photos, 1);
  });
});

describe('Confronto automatico: quando rifarlo', (it) => {
  const base = [E('1'), V('2')];
  const last = (listings, at = new Date().toISOString()) => ({ at, sig: analysisSignature(listings), listingCount: listings.length });

  it('la firma cambia solo se cambiano i dati che contano', () => {
    const a = analysisSignature(base);
    assert.equal(analysisSignature([...base].reverse()), a, 'l\'ordine non conta');
    assert.equal(analysisSignature([{ ...base[0], availability: { state: 'active' }, updatedAt: 'x' }, base[1]]), a, 'stato online e date non contano');
    assert.notEqual(analysisSignature([{ ...base[0], title: 'Altro' }, base[1]]), a, 'titolo');
    assert.notEqual(analysisSignature([{ ...base[0], price: 1 }, base[1]]), a, 'prezzo');
    assert.notEqual(analysisSignature([{ ...base[0], description: 'Altra descrizione' }, base[1]]), a, 'descrizione');
    assert.notEqual(analysisSignature([{ ...base[0], photos: [...base[0].photos, photo(3)] }, base[1]]), a, 'foto nuova');
    assert.notEqual(analysisSignature([{ ...base[0], photos: [{ ...photo(1), h: 'abc' }, photo(2)] }, base[1]]), a, 'foto analizzata');
    assert.notEqual(analysisSignature([base[0]]), a, 'annuncio tolto');
  });

  it('decisione: dati uguali no, dati nuovi sì, giri automatici distanziati', () => {
    const now = Date.parse('2026-06-01T12:00:00Z');
    const recent = new Date(now - 60000).toISOString();
    const old = new Date(now - AUTO_ANALYSIS_GAP_MS - 1000).toISOString();
    assert.ok(!analysisDue([], null), 'nessun annuncio');
    assert.ok(analysisDue(base, null), 'mai fatto');
    assert.ok(!analysisDue(base, last(base, recent), { now }), 'niente di nuovo');
    assert.ok(analysisDue([{ ...base[0], hashStatus: 'pending' }, base[1]], last([{ ...base[0], hashStatus: 'pending' }, base[1]], recent), { now }) === false, 'foto in attesa ma già nell\'ultimo giro automatico recente');
    const changed = [{ ...base[0], title: 'Cambiato' }, base[1]];
    assert.ok(!analysisDue(changed, last(base, recent), { now, auto: true }), 'automatico: aspetta 30 minuti');
    assert.ok(analysisDue(changed, last(base, old), { now, auto: true }), 'automatico: dopo 30 minuti sì');
    assert.ok(analysisDue(changed, last(base, recent), { now, auto: false }), 'nella pagina aperta: subito');
    assert.ok(analysisDue([...base, E('9')], last(base, recent), { now, auto: true }), 'annuncio nuovo: subito anche in automatico');
  });
});

describe('Spostamento dei dati nell\'estensione', async (it) => {
  await deleteDatabase('duofind-test-move');
  useDatabase('duofind-test-move');

  it('i Blob diventano dataURL, il resto resta uguale', async () => {
    const enc = await encodeValue({ a: 1, b: 'x', n: null, list: [new Blob(['ciao'], { type: 'text/plain' })], fn: () => 1, u: undefined, inner: { blob: new Blob([new Uint8Array([1, 2, 3])]) } });
    assert.equal(enc.a, 1);
    assert.equal(enc.n, null);
    assert.ok(!('fn' in enc) && !('u' in enc));
    assert.equal(enc.list[0].__blob, 'data:text/plain;base64,Y2lhbw==');
    assert.ok(/^data:[^,]*;base64,AQID$/.test(enc.inner.blob.__blob), enc.inner.blob.__blob);
    const back = await (await fetch(enc.list[0].__blob)).text();
    assert.equal(back, 'ciao');
  });

  it('invia tutti gli archivi a pezzi, nell\'ordine, senza il segno locale', async () => {
    await repo.upsertListings([E('1'), E('2'), V('3')]);
    await repo.setMeta('lastAnalysis', { at: '2026-01-01T00:00:00.000Z' });
    await repo.setMeta('movedToExtension', { at: 'prima' });
    const sent = [];
    const send = async (type, p) => { sent.push({ type, store: p?.store, n: p?.records?.length, keys: p?.records?.map((r) => r.key || r.id) }); return { ok: true }; };
    const progress = [];
    const counts = await moveToExtension({ send, onProgress: (p) => progress.push(p) });
    assert.equal(counts.listings, 3);
    const stores = sent.filter((s) => s.type === 'importRecords').map((s) => s.store);
    assert.deepEqual([...new Set(stores)], MOVE_ORDER.filter((k) => counts[k] > 0), 'ordine degli archivi');
    const meta = sent.filter((s) => s.store === 'meta').flatMap((s) => s.keys);
    assert.includes(meta, 'lastAnalysis');
    assert.ok(!meta.includes('movedToExtension'), 'il segno "già spostato" resta qui');
    assert.equal(sent.at(-1).type, 'importDone');
    assert.ok((await repo.getMeta('movedToExtension'))?.at !== 'prima', 'segnato come spostato');
  });
});

describe('Aggiornamento: descrizione mancante letta dalla pagina eBay', async (it) => {
  await deleteDatabase('duofind-test-desc');
  useDatabase('duofind-test-desc');
  const SETTINGS = mergeSettings({});

  it('chiede la descrizione solo per eBay e la salva se manca', async () => {
    const noDesc = E('120000000001', { description: null });
    const withDesc = E('120000000002');
    const vinted = V('3', { url: 'https://www.vinted.it/items/3', description: null });
    await repo.upsertListings([noDesc, withDesc, vinted]);
    const asked = {};
    const request = async (type, p) => {
      if (type !== 'checkListing') return { ok: true };
      asked[`${p.platform}:${p.externalId}`] = !!p.wantDescription;
      return { checkedAt: new Date().toISOString(), evidence: [], state: 'active', data: { description: 'Descrizione letta dalla pagina' } };
    };
    const sum = await startStatusCheck({ listings: [noDesc, withDesc, vinted], settings: SETTINGS, request, sleep: async () => {} }).done;
    assert.equal(Object.keys(asked).length, 3);
    assert.equal(asked['ebay:120000000001'], true, 'eBay senza descrizione: la chiede');
    assert.equal(asked['ebay:120000000002'], false, 'eBay con descrizione: no');
    assert.equal(asked['vinted:3'], false, 'Vinted: no');
    assert.equal((await repo.getListing('ebay:120000000001')).description, 'Descrizione letta dalla pagina');
    assert.equal((await repo.getListing('ebay:120000000002')).description, 'Descrizione inventata', 'quella già presente non cambia');
    assert.atLeast(sum.filled, 1);
  });
});
