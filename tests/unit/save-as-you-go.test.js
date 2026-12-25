// Tutto quello che DuoFind legge si salva subito: qui il lavoro si interrompe
// nei momenti peggiori (anche di colpo, come se Chrome si chiudesse) e si
// guarda che cosa resta e da dove si riparte. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { ebaySellerPage } from '../lib/listing-pages.js';
import { syncProfiles } from '../../app/js/services/profile-sync.js';
import { EBAY_READING } from '../../app/js/services/ebay-reading.js';
import { inventoryUpdateDue, leftUnopened, startUpdate } from '../../app/js/services/auto-update.js';
import { startStatusCheck } from '../../app/js/services/status-check.js';
import { refreshMigrationCategory, SHOP_CATALOG } from '../../app/js/services/migration.js';
import { openFolders } from '../../app/js/services/listing-folders.js';
import { listFiles } from '../../app/js/services/self-update.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const noSleep = async () => {};
const forever = () => new Promise(() => {}); // il computer si è spento qui
const until = async (fn) => { for (let i = 0; i < 400; i++) { if (await fn()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error('non è successo'); };
const SET = (profiles) => mergeSettings({ profiles, photos: { collect: false, archive: false } });
const EBAY = SET({ ebay: 'venditore_finto', skip: { vinted: true } });
const VINTED = SET({ vinted: '7000001', skip: { ebay: true } });
const BOTH = SET({ ebay: 'venditore_finto', vinted: '7000001' });
const eid = (p, k) => String(300000000000 + p * 100 + k);
const vid = (k) => String(6300000 + k);
let n = 0;
async function fresh() { const name = `duofind-test-subito-${++n}`; await deleteDatabase(name); useDatabase(name); }

const ebayPage = (page, pages, size = 2) => ({ status: 200, finalUrl: '', html: ebaySellerPage(Array.from({ length: size }, (_, i) => i + 1).map((k) => ({ id: eid(page, k), title: `Oggetto ${page}-${k}` })), { total: pages * size, next: page < pages }) });
const vintedPage = (page, pages, extra = 0) => ({
  status: 200,
  json: { items: Array.from({ length: 20 }, (_, k) => ({ id: Number(vid(page * 100 + k)), title: `Maglia ${page}-${k}`, price: { amount: '8.00', currency_code: 'EUR' }, url: `https://www.vinted.it/items/${vid(page * 100 + k)}-finta`, photos: [{ url: `https://images1.vinted.net/t/F${page}x${k}/f800/1.jpeg` }] })), pagination: { total_pages: pages, total_entries: pages * 20 + extra } },
});

/** I due siti finti. at(sito, pagina): cosa succede prima di rispondere. */
function sites({ ebay = 3, vinted = 3, size = 2, at = async () => {} } = {}) {
  const calls = [];
  return {
    calls,
    request: async (type, p) => {
      if (type === 'sellerPage') { calls.push(`e${p.page}`); return await at('ebay', p.page) || ebayPage(p.page, ebay, size); }
      if (type === 'vintedProfilePage') { calls.push(`v${p.page}`); return await at('vinted', p.page) || vintedPage(p.page, vinted); }
      if (type === 'checkListing') { calls.push(p.externalId); return { state: 'sold', detail: 'venduto', checkedAt: new Date().toISOString() }; }
      return { ok: true };
    },
  };
}

describe('Salvare subito: profili', (it) => {
  it('eBay: quando chiede una pagina, quelle prima sono già in archivio complete', async () => {
    await fresh();
    const seen = [];
    const s = sites({ at: async (_, page) => { seen.push(await repo.countListings('ebay')); if (page === 2) { const l = await repo.getListing(`ebay:${eid(1, 1)}`); assert.equal(l.availability.state, 'active'); assert.equal(l.owner, 'ebay:venditore_finto'); assert.ok(l.title && l.importId); } } });
    const r = await syncProfiles({ settings: EBAY, request: s.request, sleep: noSleep });
    assert.deepEqual(seen, [0, 2, 4]); assert.equal(r.platforms.ebay.added, 6); assert.equal(r.platforms.ebay.found, 6);
    const imports = await repo.listImports();
    assert.equal(imports.length, 1, 'una sola importazione, non una per pagina'); assert.equal(imports[0].counts.added, 6); assert.equal(imports[0].counts.rows, 6);
  });

  it('eBay: spento di colpo a pagina 3, riparte da lì e non ricopre quello che è cambiato dopo', async () => {
    await fresh();
    const s = sites({ at: (_, page) => (page === 3 ? forever() : null) });
    syncProfiles({ settings: EBAY, request: s.request, sleep: noSleep });
    await until(() => s.calls.includes('e3'));
    assert.equal(await repo.countListings('ebay'), 4);
    await repo.setAvailability([[`ebay:${eid(1, 1)}`, { state: 'sold', detail: 'venduto', method: 'page', checkedAt: new Date(Date.now() + 1000).toISOString() }]]);
    const t = sites();
    const r = await syncProfiles({ settings: EBAY, request: t.request, sleep: noSleep });
    assert.deepEqual(t.calls, ['e2', 'e3']); assert.ok(r.platforms.ebay.complete); assert.equal(r.platforms.ebay.found, 6);
    assert.equal(r.platforms.ebay.added, 2); assert.equal((await repo.getListing(`ebay:${eid(1, 1)}`)).availability.state, 'sold');
    assert.deepEqual(await repo.getMeta(EBAY_READING), {});
  });

  it('eBay: spento fra il punto salvato e l’archivio, gli annunci di quella pagina non si perdono', async () => {
    await fresh();
    await repo.setMeta(EBAY_READING, { 'ebay:venditore_finto': { startedAt: new Date().toISOString(), user: 'venditore_finto', page: 2, total: 6, items: [1, 2].flatMap((p) => [1, 2].map((k) => ({ externalId: eid(p, k), title: `Oggetto ${p}-${k}`, url: `https://www.ebay.it/itm/${eid(p, k)}`, images: [], page: p, state: 'active' }))), repeats: [], tries: 0, retryAt: null } });
    const s = sites({ at: async (_, page) => { if (page === 2) assert.equal(await repo.countListings('ebay'), 4, 'prima di chiedere altre pagine'); } });
    const r = await syncProfiles({ settings: EBAY, request: s.request, sleep: noSleep });
    assert.equal(r.platforms.ebay.found, 6); assert.equal(await repo.countListings('ebay'), 6);
  });

  it('Vinted: spento di colpo, le pagine lette restano e riparte da lì', async () => {
    await fresh();
    await repo.upsertListings([{ id: 'vinted:6399999', platform: 'vinted', externalId: '6399999', url: 'https://www.vinted.it/items/6399999-x', title: 'Vecchio', photos: [] }]);
    await repo.setAvailability([['vinted:6399999', { state: 'active', method: 'profile', checkedAt: new Date().toISOString() }]]);
    const s = sites({ vinted: 5, at: (_, page) => (page === 4 ? forever() : null) });
    syncProfiles({ settings: VINTED, request: s.request, sleep: noSleep });
    await until(async () => (await repo.countListings('vinted')) >= 21 && s.calls.includes('v4'));
    const kept = await repo.countListings('vinted');
    const [point] = Object.values(await repo.getMeta(EBAY_READING));
    const t = sites({ vinted: 5 });
    const r = await syncProfiles({ settings: VINTED, request: t.request, sleep: noSleep });
    assert.equal(t.calls[0], `v${point.page}`); assert.ok(kept >= 21); assert.equal(await repo.countListings('vinted'), 101);
    assert.ok(r.platforms.vinted.complete); assert.equal(r.platforms.vinted.found, 100);
    assert.equal(r.missing.length, 0, 'ripresa a metà: chi manca si conferma alla lettura dopo'); assert.equal(r.platforms.vinted.unsure, 1);
    const again = await syncProfiles({ settings: VINTED, request: sites({ vinted: 5 }).request, sleep: noSleep });
    assert.deepEqual(again.missing.map((l) => l.externalId), ['6399999']);
  });

  it('Vinted: con «Ferma» le pagine già arrivate si salvano', async () => {
    await fresh();
    const ctl = {}; const s = sites({ vinted: 6, at: async (_, page) => { if (page === 3) ctl.stopped = true; } });
    const r = await syncProfiles({ settings: VINTED, request: s.request, sleep: noSleep, ctl });
    assert.ok(!r.platforms.vinted.complete); assert.equal(await repo.countListings('vinted'), 20 * s.calls.length, s.calls.join());
  });

  it('un elenco Vinted che non torna si rilegge da capo, non sempre dallo stesso punto', async () => {
    await fresh();
    const s = sites({ vinted: 2, at: async (_, page) => vintedPage(page, 2, 5) });
    const r = await syncProfiles({ settings: VINTED, request: s.request, sleep: noSleep });
    assert.ok(/solo in parte/.test(r.stops.vinted), r.stops.vinted); assert.deepEqual(await repo.getMeta(EBAY_READING), {}); assert.equal(await repo.countListings('vinted'), 40);
  });

  it('un sito finito si registra subito: spento durante Vinted, eBay non si rilegge', async () => {
    await fresh();
    const s = sites({ size: 25, at: (site, page) => (site === 'vinted' && page === 2 ? forever() : null) });
    syncProfiles({ settings: BOTH, request: s.request, sleep: noSleep });
    await until(() => s.calls.includes('v2'));
    assert.ok((await repo.getMeta('lastCompleteRead')).ebay);
    const sync = await repo.getMeta('lastProfileSync');
    assert.equal(sync.at, null, 'la lettura dei profili non è finita'); assert.ok(sync.platforms.ebay.complete);
    const t = sites({ size: 25 });
    const r = await syncProfiles({ settings: BOTH, request: t.request, sleep: noSleep, quickHours: 1 });
    assert.deepEqual(t.calls.filter((c) => c[0] === 'e'), ['e1'], 'di eBay basta uno sguardo alle novità');
    assert.ok(r.platforms.vinted.complete); assert.ok((await repo.getMeta('lastProfileSync')).at);
  });
});

describe('Salvare subito: giri, pagine, cartelle', (it) => {
  it('un giro morto a metà riparte da solo dopo mezz’ora, non il giorno dopo, e finisce tutti e due i siti', async () => {
    await fresh();
    const now = Date.now(); const ago = (min) => new Date(now - min * 60e3).toISOString();
    await repo.setMeta('lastProfileSync', { at: ago(300), platforms: {}, stops: {} });
    await repo.setMeta('lastUpdate', { at: ago(300), interrupted: false, resumeAt: null, held: { ebay: 3 } });
    let during = null;
    const s = sites({ at: async () => { during ||= await repo.getMeta('lastUpdate'); } });
    await startUpdate({ settings: BOTH, manual: true, request: s.request, sleep: noSleep }).done;
    assert.equal(during.at, ago(300), 'la data dell’ultimo giro finito resta'); assert.deepEqual(during.held, { ebay: 3 }); assert.ok(during.unfinished.manual);
    const later = now + 31 * 60e3;
    assert.ok(!inventoryUpdateDue({ settings: BOTH, lastUpdate: during, lastAttempt: ago(600), now }), 'mentre lavora no');
    assert.ok(inventoryUpdateDue({ settings: BOTH, lastUpdate: during, lastAttempt: ago(600), now: later }));
    const end = await repo.getMeta('lastUpdate'); assert.ok(!end.unfinished && !end.resumeAt);
    await repo.setMeta('lastUpdate', { ...during, resumeAt: ago(1) });
    const t = sites();
    await startUpdate({ settings: BOTH, request: t.request, sleep: noSleep }).done;
    assert.ok(t.calls.includes('e1') && t.calls.includes('v1'), t.calls.join());
  });

  it('spariti non ancora aperti quando il giro si è interrotto: li apre quello dopo', async () => {
    await fresh();
    const gone = `ebay:${eid(90, 1)}`;
    await repo.upsertListings([{ id: gone, platform: 'ebay', externalId: eid(90, 1), url: `https://www.ebay.it/itm/${eid(90, 1)}`, title: 'Sparito', photos: [] }]);
    await repo.setAvailability([[gone, { state: 'missing', method: 'profile-missing', checkedAt: new Date().toISOString() }]]);
    assert.equal(leftUnopened(await repo.getAllListings()).length, 1);
    await repo.setMeta('lastProfileSync', { at: new Date().toISOString(), platforms: { ebay: { complete: true, found: 6 } }, stops: {} });
    await repo.setMeta('lastCompleteRead', { ebay: new Date().toISOString() });
    await repo.setMeta('lastUpdate', { at: new Date().toISOString(), interrupted: true, cancelled: true });
    const s = sites();
    await startUpdate({ settings: EBAY, manual: true, request: s.request, sleep: noSleep }).done;
    assert.ok(s.calls.includes(eid(90, 1)), s.calls.join()); assert.equal((await repo.getListing(gone)).availability.state, 'sold');
  });

  it('«Ferma» mentre si apre un annuncio: se la pagina arriva, si salva', async () => {
    await fresh();
    const list = [1, 2].map((k) => ({ id: `ebay:${eid(1, k)}`, platform: 'ebay', externalId: eid(1, k), url: `https://www.ebay.it/itm/${eid(1, k)}`, title: `A${k}`, photos: [] }));
    await repo.upsertListings(list);
    let job; const calls = [];
    const request = async (type, p) => { if (type !== 'checkListing') return {}; calls.push(p.externalId); job.stop(); return { state: 'active', data: { title: 'A', images: ['https://i.ebayimg.com/images/g/F1/s-l500.jpg'], description: 'Testo' } }; };
    await Promise.resolve(); job = startStatusCheck({ listings: list, settings: EBAY, request, sleep: noSleep });
    const sum = await job.done; assert.equal(calls.length, 1); assert.equal(sum.done, 1);
    const l = await repo.getListing(list[0].id); assert.equal(l.availability.state, 'active'); assert.equal(l.description, 'Testo');
  });

  it('categoria del negozio: errore a metà, le pagine lette restano e si riparte da lì', async () => {
    await fresh();
    const catalog = { store: 'negoziofinto', domain: 'ebay.it', user: 'venditore_finto' }; const category = { id: '55', label: 'Vasi' };
    await repo.setMeta(SHOP_CATALOG, { ...catalog, snapshots: {} });
    const calls = []; let broken = true;
    const request = async (type, p) => { calls.push(p.page); if (broken && p.page === 3) return { status: 500 }; return { ...ebayPage(p.page, 3), finalUrl: 'https://www.ebay.it/str/negoziofinto?store_cat=55' }; };
    const run = () => refreshMigrationCategory(catalog, category, { settings: EBAY, request, sleep: noSleep });
    await assert.rejects(run(), /errore/); assert.equal(await repo.countListings('ebay'), 4);
    broken = false; calls.length = 0;
    await assert.rejects(run(), /Collega il profilo Vinted/);
    assert.deepEqual(calls, [2, 3]); assert.equal((await repo.getMeta(SHOP_CATALOG)).snapshots['55'].ids.length, 6); assert.deepEqual(await repo.getMeta(EBAY_READING), {});
  });

  it('cartelle: spento fra una foto e l’altra, riprende dalla foto dopo senza doppioni', async () => {
    await fresh();
    const opfs = await navigator.storage.getDirectory(); const root = await opfs.getDirectoryHandle(`test-subito-${Date.now()}`, { create: true });
    const picture = async (url) => { const c = new OffscreenCanvas(8, 8); const g = c.getContext('2d'); g.fillStyle = `rgb(${url.charCodeAt(url.length - 14) * 2 % 255},40,90)`; g.fillRect(0, 0, 8, 8); return c.convertToBlob({ type: 'image/jpeg' }); };
    const photos = ['a', 'b', 'c', 'd'].map((x) => `https://i.ebayimg.com/images/g/F${x}/s-l1600.jpg`);
    const l = { id: 'ebay:300000000001', platform: 'ebay', externalId: '300000000001', url: 'https://www.ebay.it/itm/300000000001', title: 'Vaso finto', price: 100, photos: [], sheet: { at: 'x', description: 'Testo', photos, category: ['Vasi'] } };
    const first = [];
    const f = await openFolders({ root, fetchBlob: async (u) => { first.push(u); return first.length === 3 ? forever() : picture(u); } });
    f.write(l); await until(() => first.length === 3);
    const second = [];
    const g = await openFolders({ root, fetchBlob: async (u) => { second.push(u); return picture(u); } });
    await g.write(l); await g.finish();
    assert.equal(second.length, 2, 'le prime due c’erano già');
    // Scritta ma non annotata: la riconosce dal contenuto.
    const index = await repo.getMeta('folderIndex'); index[l.id].photos.pop(); await repo.setMeta('folderIndex', index); await repo.setMeta('folderJournal', { [l.id]: index[l.id] });
    const h = await openFolders({ root, fetchBlob: picture }); await h.write(l); await h.finish();
    const files = (await listFiles(root)).filter((x) => x.includes('Vaso finto')).map((x) => x.split('/').pop()).sort();
    assert.deepEqual(files, ['01.jpg', '02.jpg', '03.jpg', '04.jpg', 'descrizione.txt']);
    await opfs.removeEntry(root.name, { recursive: true }).catch(() => {});
  });
});
