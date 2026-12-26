import { describe, assert } from '../lib/harness.js';
import { collectVintedBatch, batchCandidates, duplicateQueueKeys, prepareVintedBatch } from '../../app/js/services/vinted-batch.js';
import { recentVintedPublications, reviewPublications } from '../../app/js/services/vinted-publications.js';
import { readEbayProfile, syncProfiles } from '../../app/js/services/profile-sync.js';
import { startStatusCheck } from '../../app/js/services/status-check.js';
import { needsEnrichment, queueItemFromListing } from '../../app/js/services/vinted-package.js';
import { sellerSearchUrl } from '../../app/js/import/ebay-seller.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { ebaySellerPage } from '../lib/listing-pages.js';
import '../../cronobridge/autopilot-core.js';
import { openAutopilot } from '../../app/js/ui/autopilot-ui.js';
import { state, loadState } from '../../app/js/services/state.js';

const noSleep = async () => {};
const noMatch = async () => ({ matches: [] });
const settings = () => mergeSettings({ profiles: { ebay: 'venditore_finto', vinted: 'https://www.vinted.it/member/7000001' } });
let dbSeq = 0;
async function fresh() {
  const name = `duofind-test-batch-${++dbSeq}`;
  await deleteDatabase(name); useDatabase(name);
}
const eId = (i) => String(300000000000 + i);
const vItem = (i, title) => ({
  id: 7000000 + i, title, price: { amount: '12', currency_code: 'EUR' },
  url: `https://www.vinted.it/items/${7000000 + i}`, photos: [],
});
const wardrobe = (items, total = items.length, page = 1) => ({
  status: 200, json: { items, pagination: { current_page: page, total_pages: Math.max(1, Math.ceil(total / 20)), total_entries: total } },
});
const E = (i, extra = {}) => ({ id: `ebay:${eId(i)}`, externalId: eId(i), platform: 'ebay', title: `Titolo di prova ${i}`, ...extra });

describe('Lotti Vinted per categoria: inventario e ripresa', (it) => {
  it('finestra principale: scegli Libri e avvia la prova con solo le chiavi del lotto', async () => {
    await fresh();
    await repo.saveSettings(settings());
    await loadState();
    const previousExtension = state.extension;
    state.extension = { available: true, mode: 'bridge' };
    const modalRoot = document.createElement('div'); modalRoot.id = 'modal-root'; document.body.append(modalRoot);
    const requests = [];
    const keys = { 'duofind:ebay:399999999999': 'pending' };
    const handler = (e) => {
      if (e.source !== window || e.data?.source !== 'duofind-app') return;
      const { id, type, payload: p } = e.data;
      requests.push({ type, ...p });
      let result = {};
      if (type === 'cbAutoOptions') result = { options: { mode: 'check', limit: 1 }, crono: {}, catalog: [] };
      else if (type === 'cbQueue') result = { keys: { ...keys } };
      else if (type === 'sellerPage') result = { status: 200, html: ebaySellerPage([{ id: eId(10), title: 'Romanzo per il test della finestra' }]) };
      else if (type === 'checkListing') result = { state: 'active', data: { description: 'Un romanzo inventato per un test.', isbn: '9788804668237' } };
      else if (type === 'cbQueueAdd') { p.items.forEach((i) => { keys[i.key] = 'pending'; }); result = { added: p.items.length, updated: 0, kept: 0 }; }
      else if (type === 'cbAutoStart') result = { running: true };
      window.postMessage({ source: 'duofind-ext', id, result }, location.origin);
    };
    window.addEventListener('message', handler);
    try {
      await openAutopilot();
      assert.equal(modalRoot.querySelector('[name="sourceCategory"]').value, '267');
      modalRoot.querySelector('[name="limit"]').value = '300';
      modalRoot.querySelector('#ap-go').click();
      const until = Date.now() + 15000;
      while (!requests.some((r) => r.type === 'cbAutoStart') && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      const start = requests.find((r) => r.type === 'cbAutoStart');
      assert.ok(start, modalRoot.querySelector('#ap-progress')?.textContent || 'pilota non avviato');
      assert.equal(start.options.mode, 'check', 'la prova non diventa pubblicazione');
      assert.equal(start.options.limit, 300);
      assert.equal(start.sourceCategoryId, '267');
      assert.deepEqual(start.onlyKeys, [`duofind:ebay:${eId(10)}`]);
      assert.equal(requests.find((r) => r.type === 'sellerPage').categoryId, '267');
      assert.ok(!requests.some((r) => r.type === 'vintedProfilePage'), 'Prova parte senza rilettura Vinted');
    } finally {
      window.removeEventListener('message', handler); state.extension = previousExtension; modalRoot.remove();
      document.body.classList.remove('modal-open');
    }
  });
  it('Duo AI: scansiona tutti i 4.000 libri e prepara soltanto il lotto, riusando i pendenti della categoria', async () => {
    await fresh();
    const queued = { [`duofind:ebay:${eId(0)}`]: 'published', [`duofind:ebay:${eId(1)}`]: 'pending', [`duofind:ebay:${eId(2)}`]: 'pending', 'duofind:ebay:399999999999': 'pending' };
    const asked = [];
    let appended = [];
    const request = async (type, p = {}) => {
      asked.push({ type, page: p.page, categoryId: p.categoryId });
      if (type === 'cbQueue') return { keys: { ...queued }, pending: 3, failedKeys: [`duofind:ebay:${eId(2)}`] };
      if (type === 'sellerPage') {
        const offset = (p.page - 1) * 240;
        const count = Math.min(240, 4000 - offset);
        return { status: 200, html: ebaySellerPage(Array.from({ length: count }, (_, i) => ({ id: eId(offset + i), title: `Libro antico ${offset + i}` })), { total: 4000, next: offset + count < 4000 }) };
      }
      if (type === 'checkListing') return { state: 'active', data: { description: 'Un volume antico.', isbn: '9788804668237' } };
      if (type === 'closeChecker') return {};
      if (type === 'cbQueueAdd') {
        appended = p.items;
        p.items.forEach((i) => { queued[i.key] = 'pending'; });
        return { added: p.items.length, updated: 0, kept: 0, pending: 4 };
      }
      throw new Error(type);
    };
    const batch = await prepareVintedBatch({ settings: settings(), request, sleep: noSleep, match: noMatch, limit: 3, scanAll: true });
    assert.equal(batch.scanned, 4000);
    assert.equal(asked.filter((a) => a.type === 'sellerPage').length, 17);
    assert.ok(asked.filter((a) => a.type === 'sellerPage').every((a) => a.categoryId === '267'));
    assert.deepEqual(batch.keys, [1, 3, 4].map((i) => `duofind:ebay:${eId(i)}`));
    assert.equal(batch.reused, 1);
    assert.equal(appended.length, 2, 'il libro già pendente non viene aggiunto o riscritto');
    assert.ok(!batch.keys.includes('duofind:ebay:399999999999'), 'la vecchia coda mista resta fuori dal lotto');
    assert.ok(appended.every((i) => i.isbn === '9788804668237'));
  });
  it('filtra la vera ricerca eBay per categoria, senza accettare parametri arbitrari', () => {
    const url = new URL(sellerSearchUrl('venditore_finto', 'ebay.it', 2, '267'));
    assert.equal(url.searchParams.get('_sacat'), '267');
    assert.equal(url.searchParams.get('_pgn'), '2');
    assert.ok(!sellerSearchUrl('venditore_finto', 'ebay.it', 1, '267&_ssn=altro').includes('_sacat'));
  });
  it('lettura limitata: non dichiara completo l’intero profilo eBay', async () => {
    const pages = [];
    const r = await readEbayProfile({ user: 'venditore_finto', domain: 'ebay.it' }, {
      sleep: noSleep, categoryId: '267', onPage: async () => false,
      request: async (_, p) => {
        pages.push(p);
        return { status: 200, html: ebaySellerPage([{ id: eId(1), title: 'Libro di prova' }], { total: 999, next: true }) };
      },
    });
    assert.ok(r.limited && !r.complete);
    assert.equal(pages.length, 1);
    assert.equal(pages[0].categoryId, '267');
  });
  it('riusa 600 libri Vinted già salvati, prepara 300 nuovi e riprende al lotto successivo', async () => {
    await fresh();
    const calls = [];
    const existing = Array.from({ length: 600 }, (_, i) => `Libro storico catalogo ${i + 1}`);
    const source = [...existing, ...Array.from({ length: 310 }, (_, i) => `Opera inedita diversa ${i + 1}`)];
    const request = async (type, p) => {
      calls.push({ type, page: p.page, categoryId: p.categoryId });
      assert.equal(type, 'sellerPage');
      const offset = (p.page - 1) * 240;
      return { status: 200, html: ebaySellerPage(source.slice(offset, offset + 240).map((title, i) => ({ id: eId(offset + i), title })), { total: source.length, next: offset + 240 < source.length }) };
    };
    await repo.upsertListings(existing.map((title, i) => ({
      id: 'vinted:' + (7000000 + i), externalId: String(7000000 + i), platform: 'vinted',
      title: title.toUpperCase().replace(/ /g, ' - '),
    })));
    const inQueue = new Set(Array.from({ length: 5 }, (_, i) => `duofind:ebay:${eId(600 + i)}`));
    // Un altro annuncio non letto nel lotto deve restare attivo.
    await repo.upsertListings([E(9999, { availability: { state: 'active' } })]);
    await repo.setAvailability([[E(9999).id, { state: 'active', method: 'page' }]]);
    const run = () => collectVintedBatch({ settings: settings(), request, sleep: noSleep, match: noMatch, inQueue, limit: 300 });
    const first = await run();
    assert.equal(first.picked.length, 300);
    assert.equal(first.picked[0].externalId, eId(605));
    assert.equal(calls[0].type, 'sellerPage');
    assert.ok(calls.filter((c) => c.type === 'sellerPage').every((c) => c.categoryId === '267'));
    assert.equal((await repo.getListing(E(9999).id)).availability.state, 'active');
    assert.equal(await repo.getMeta('lastProfileSync'), null);
    for (const l of first.picked) inQueue.add(`duofind:${l.id}`);
    const second = await run();
    assert.equal(second.picked.length, 5);
    assert.ok(second.picked.every((l) => !first.picked.some((a) => a.id === l.id)));
    assert.ok(calls.every((c) => c.type === 'sellerPage'), 'nessuna lettura Vinted fra lotti');
    assert.ok((await repo.getListing(first.picked[0].id)).category.includes('Libri'));
  });
  it('aggiornamento separato: fallimento o profilo parziale non rende mancanti gli annunci salvati', async () => {
    await fresh();
    await repo.upsertListings([{ id: 'vinted:7000099', externalId: '7000099', platform: 'vinted',
      url: 'https://www.vinted.it/items/7000099', title: 'Libro già salvato' }]);
    const old = '2026-12-01T10:00:00.000Z';
    await repo.setMeta('lastCompleteRead', { vinted: old });
    const partial = wardrobe(Array.from({ length: 9 }, (_, i) => vItem(i, 'Volume ' + i)), 10);
    const options = { settings: settings(), sleep: noSleep, platforms: ['vinted'] };
    const missing = await syncProfiles({ ...options, request: async () => ({ status: 200, json: { error: 'sessione scaduta' } }) });
    assert.ok(/senza elenco/.test(missing.stops.vinted));
    const read = await syncProfiles({ ...options, request: async (type) => { assert.equal(type, 'vintedProfilePage'); return partial; } });
    assert.equal(read.platforms.vinted.complete, false);
    assert.ok(/letto solo in parte/.test(read.stops.vinted));
    assert.equal(read.missing.length, 0);
    assert.deepEqual(await repo.getMeta('lastCompleteRead'), { vinted: old });
  });

  it('la selezione manuale conserva i filtri di duplicati, dubbi, coda e annunci chiusi', () => {
    const listings = [E(1), E(2), E(3), E(4), E(5, { availability: { state: 'sold' } }), E(6),
      { platform: 'vinted', id: 'vinted:1', title: 'TITOLO-DI-PROVA-1' }];
    const opts = {
      settings: settings(), ids: listings.map((l) => l.id), inQueue: new Set([`duofind:${E(4).id}`]),
      matches: [{ aId: E(2).id, bId: 'vinted:1', score: 99 }, { aId: E(3).id, bId: 'vinted:1', score: 65 }],
    };
    assert.deepEqual(batchCandidates(listings, opts).map((l) => l.id), [E(6).id]);
    const q = listings.filter((l) => l.platform === 'ebay').map((l) => ({ key: `duofind:${l.id}`, title: l.title, status: 'pending' }));
    assert.includes(duplicateQueueKeys(q, { listings, matches: opts.matches }, settings()), `duofind:${E(1).id}`);
  });
  it('annullamento durante il confronto della selezione salvata', async () => {
    await fresh();
    const ctl = { stopped: false };
    await assert.rejects(collectVintedBatch({
      settings: settings(), sleep: noSleep, ctl, ids: [E(1).id],
      match: async () => { ctl.stopped = true; return noMatch(); },
      request: async (type) => { throw new Error('Richiesta inattesa: ' + type); },
    }), /interrotta/);
  });
  it('ISBN mancante: dieci zeri solo per i libri; ISBN reale prima del segnaposto', () => {
    const core = globalThis.CronoBridgeAutopilotCore;
    assert.equal(core.isbnFor({ title: 'Libro antico' }, {}), '0000000000000');
    assert.equal(core.isbnFor({ title: 'Titolo generico', sourceCategory: 'Libri e riviste' }, {}), '0000000000000');
    assert.equal(core.isbnFor({ title: 'Vaso blu' }, {}), '');
    assert.ok(!core.validIsbn('0000000000'));
    assert.equal(core.isbnFor({ title: 'Libro', description: 'ISBN 9788804668237', parametri: { isbn: '0000000000' } }, {}), '9788804668237');
  });
  it('ISBN forzato: i dati già pronti non richiedono una visita eBay solo per l’ISBN', () => {
    const listing = E(55, { category: 'Libri e riviste', description: 'Testo già salvato', photosCheckedAt: new Date().toISOString() });
    assert.equal(needsEnrichment(listing), true);
    assert.equal(needsEnrichment(listing, { readIsbn: false }), false);
  });
  it('ISBN delle specifiche eBay: resta nel database e arriva fino al campo Vinted', async () => {
    await fresh();
    const listing = E(55, { category: 'Libri e riviste', description: 'Un volume senza ISBN nel testo', photos: [] });
    await repo.upsertListings([listing]);
    const check = startStatusCheck({
      listings: [listing], settings: settings(), sleep: noSleep, minDelayMs: 0,
      request: async (type) => type === 'closeChecker' ? {} : { state: 'active', data: { isbn: '978-88-04-66823-7' } },
    });
    const report = await check.done;
    assert.ok(!report.interrupted);
    const saved = await repo.getListing(listing.id);
    assert.equal(saved.isbn, '978-88-04-66823-7');
    assert.ok(saved.isbnCheckedAt);
    const item = queueItemFromListing(saved);
    assert.equal(globalThis.CronoBridgeAutopilotCore.isbnFor(item, {}), '9788804668237');
  });
  it('eBay si ferma a metà lettura: il lotto parte con gli annunci già completi', async () => {
    await fresh();
    const list = [61, 62, 63].map((i) => E(i, { photos: [] }));
    await repo.upsertListings(list);
    const queued = [];
    const make = (good) => async (type, p) => {
      if (type === 'cbQueue') return { keys: {}, failedKeys: [] };
      if (type === 'cbQueueAdd') { queued.push(...p.items.map((x) => x.key)); return { added: p.items.length, keys: {} }; }
      if (type !== 'checkListing') return {};
      return good.includes(p.externalId) ? { state: 'active', evidence: [], data: { description: 'Testo', images: [] } }
        : { state: 'blocked', denied: true, detail: 'eBay: accesso negato dal sito (HTTP 403)', evidence: [] };
    };
    const opts = { settings: mergeSettings(settings()), sleep: noSleep, match: noMatch, ids: list.map((l) => l.id), limit: 50 };
    await assert.rejects(prepareVintedBatch({ ...opts, request: make([]) }), /HTTP 403/);
    assert.equal(queued.length, 0);
    const r = await prepareVintedBatch({ ...opts, request: make([eId(61), eId(62)]) });
    assert.deepEqual(r.keys.sort(), [`duofind:${E(61).id}`, `duofind:${E(62).id}`]);
    assert.ok(/1 annuncio rimandato/.test(r.warning) && /HTTP 403/.test(r.warning), r.warning);
  });
  it('eBay rifiuta le pagine: la descrizione dal suo indirizzo, le foto dall’elenco', async () => {
    await fresh();
    const photo = (k) => ({ url: `https://i.ebayimg.com/images/g/Q${k}/s-l500.jpg` });
    const list = [
      E(71, { category: 'Libri e riviste', description: null, photos: [photo(1), photo(2)], photosCheckedAt: 'x' }),
      E(72, { description: null, photos: [1, 2, 3, 4].map((k) => photo(10 + k)), photosFromList: true }), // forse ce ne sono altre
      E(73, { description: null, photos: [photo(21)] }), // una sola, mai controllata
    ];
    await repo.upsertListings(list);
    const opened = []; const added = [];
    const request = async (type, p) => {
      if (type === 'cbQueue') return { keys: {}, failedKeys: [] };
      if (type === 'cbQueueAdd') { added.push(...p.items); return { added: p.items.length, keys: {} }; }
      if (type === 'ebayDescription') return { description: `Volume ${p.externalId} in buono stato.` };
      if (type !== 'checkListing') return {};
      opened.push(p.externalId);
      return { state: 'ratelimited', resting: true, retryAfterMs: 30 * 60e3, httpStatus: 429, evidence: [] };
    };
    const r = await prepareVintedBatch({ settings: mergeSettings(settings()), request, sleep: noSleep, match: noMatch, ids: list.map((l) => l.id), limit: 50 });
    assert.ok(opened.length >= 1);
    assert.deepEqual(added.map((x) => x.duofindId).sort(), [list[0].id, list[1].id]);
    assert.ok(added.every((x) => /in buono stato/.test(x.description)), JSON.stringify(added.map((x) => x.description)));
    assert.equal(added.find((x) => x.duofindId === list[1].id).imageUrls.length, 4);
    assert.ok(/1 annuncio rimandato/.test(r.warning) && /1 annuncio parte con le foto/.test(r.warning), r.warning);
  });
  it('senza accesso a eBay non prepara niente e chiede di accedere', async () => {
    await fresh();
    const list = [81, 82].map((i) => E(i, { description: null }));
    await repo.upsertListings(list);
    const added = [];
    const request = async (type, p) => {
      if (type === 'cbQueue') return { keys: {}, failedKeys: [] };
      if (type === 'cbQueueAdd') { added.push(...p.items); return { added: p.items.length, keys: {} }; }
      if (type === 'ebayDescription') return { description: 'Testo.' };
      if (type !== 'checkListing') return {};
      return { state: 'blocked', signedOut: true, detail: 'eBay: non sei collegato', evidence: [] };
    };
    await assert.rejects(prepareVintedBatch({ settings: mergeSettings(settings()), request, sleep: noSleep, match: noMatch, ids: list.map((l) => l.id), limit: 50 }), /non sei collegato/);
    assert.equal(added.length, 0);
  });
  it('il pilota lavora solo le chiavi del lotto e rispetta esclusioni e storico', () => {
    const core = globalThis.CronoBridgeAutopilotCore;
    const queue = ['vecchio', 'a', 'b', 'c'].map((key) => ({ key, status: 'pending' }));
    assert.equal(core.nextIndex(queue, { onlyKeys: ['a', 'b'], exclude: ['a'] }), 2);
    assert.equal(core.nextIndex(queue, { onlyKeys: ['a', 'b'], exclude: ['a'], seen: ['b'] }), -1);
    assert.equal(core.nextIndex(queue, { onlyKeys: [] }), -1);
  });
});
describe('Verifica pubblicazioni di Duo AI', (it) => {
  it('recupera un pubblicato dallo storico e segnala le omonimie online senza risolvere gli esiti incerti', () => {
    const book = { key: 'nuova-importazione', status: 'pending', ebayUrl: 'https://www.ebay.it/itm/300000000042', title: 'Volume già pubblicato' };
    const uncertain = { key: 'incerto', status: 'pending', title: 'Studio Sex 2004 (codice 793)', autoError: 'Esito incerto' };
    const knownVintedUrl = 'https://www.vinted.it/items/100-studio';
    const result = reviewPublications([book, uncertain],
      [{ platform: 'vinted', status: 'published', title: book.title, metadata: { key: 'duofind:ebay:300000000042' }, listing_url: 'https://www.vinted.it/items/43' }],
      [{ title: 'Studio sex 2004', url: knownVintedUrl }]);
    assert.equal(result.changes.get(book.key).status, 'published');
    assert.equal(result.changes.has(uncertain.key), false);
    assert.deepEqual(result.possible, [{ key: uncertain.key, title: uncertain.title, url: knownVintedUrl }]);
  });
  it('legge al massimo tre pagine recenti e si ferma se Vinted chiede di rallentare', async () => {
    const pages = [];
    const report = await recentVintedPublications(settings(), '', async ({ page }) => {
      pages.push(page);
      return wardrobe(Array.from({ length: 20 }, (_, i) => vItem(page * 20 + i, 'Volume ' + i)), 100, page);
    }, {});
    assert.deepEqual(pages, [1, 2, 3]);
    assert.equal(report.items.length, 60);
    const attempts = [];
    await assert.rejects(recentVintedPublications(settings(), '', async ({ page }) => {
      attempts.push(page);
      return { status: 429 };
    }, {}), /interrotta/i);
    assert.deepEqual(attempts, [1]);
  });
});
