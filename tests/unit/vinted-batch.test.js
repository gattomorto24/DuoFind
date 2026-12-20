import { describe, assert } from '../lib/harness.js';
import { collectVintedBatch, batchCandidates, duplicateQueueKeys, prepareVintedBatch, refreshVintedForBatch } from '../../app/js/services/vinted-batch.js';
import { readEbayProfile } from '../../app/js/services/profile-sync.js';
import { startStatusCheck } from '../../app/js/services/status-check.js';
import { queueItemFromListing } from '../../app/js/services/vinted-package.js';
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
      else if (type === 'vintedProfilePage') result = wardrobe([]);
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
      modalRoot.querySelector('#ap-go').click();
      const until = Date.now() + 15000;
      while (!requests.some((r) => r.type === 'cbAutoStart') && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
      const start = requests.find((r) => r.type === 'cbAutoStart');
      assert.ok(start, modalRoot.querySelector('#ap-progress')?.textContent || 'pilota non avviato');
      assert.equal(start.options.mode, 'check', 'la prova non diventa pubblicazione');
      assert.deepEqual(start.onlyKeys, [`duofind:ebay:${eId(10)}`]);
      assert.equal(requests.find((r) => r.type === 'sellerPage').categoryId, '267');
      assert.ok(requests.findIndex((r) => r.type === 'vintedProfilePage') < requests.findIndex((r) => r.type === 'sellerPage'));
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
      if (type === 'vintedProfilePage') return wardrobe([]);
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
  it('legge 600 libri Vinted prima di eBay; prepara 50 nuovi e il giorno dopo riprende', async () => {
    await fresh();
    const calls = [];
    const existing = Array.from({ length: 600 }, (_, i) => `Libro storico catalogo ${i + 1}`);
    const source = [...existing, ...Array.from({ length: 60 }, (_, i) => `Opera inedita diversa ${i + 1}`)];
    const request = async (type, p) => {
      calls.push({ type, page: p.page, categoryId: p.categoryId });
      if (type === 'vintedProfilePage') {
        const offset = (p.page - 1) * 20;
        return wardrobe(existing.slice(offset, offset + 20).map((t, i) => vItem(offset + i, t.toUpperCase().replace(/ /g, ' - '))), 600, p.page);
      }
      const offset = (p.page - 1) * 240;
      return { status: 200, html: ebaySellerPage(source.slice(offset, offset + 240).map((title, i) => ({ id: eId(offset + i), title })), { total: source.length, next: offset + 240 < source.length }) };
    };
    const inQueue = new Set(Array.from({ length: 5 }, (_, i) => `duofind:ebay:${eId(600 + i)}`));
    // Un altro annuncio non letto nel lotto deve restare attivo.
    await repo.upsertListings([E(9999, { availability: { state: 'active' } })]);
    await repo.setAvailability([[E(9999).id, { state: 'active', method: 'page' }]]);
    const run = () => collectVintedBatch({ settings: settings(), request, sleep: noSleep, match: noMatch, inQueue, limit: 50 });
    const first = await run();
    assert.equal(first.picked.length, 50);
    assert.equal(first.picked[0].externalId, eId(605));
    assert.ok(calls.slice(0, 30).every((c) => c.type === 'vintedProfilePage'));
    assert.equal(calls[30].type, 'sellerPage');
    assert.ok(calls.filter((c) => c.type === 'sellerPage').every((c) => c.categoryId === '267'));
    assert.equal((await repo.getListing(E(9999).id)).availability.state, 'active');
    assert.equal(await repo.getMeta('lastProfileSync'), null);
    for (const l of first.picked) inQueue.add(`duofind:${l.id}`);
    const second = await run();
    assert.equal(second.picked.length, 5);
    assert.ok(second.picked.every((l) => !first.picked.some((a) => a.id === l.id)));
    assert.ok((await repo.getListing(first.picked[0].id)).category.includes('Libri'));
  });
  it('riusa un guardaroba completo recente solo per lo stesso profilo', async () => {
    await fresh();
    let reads = 0;
    const options = {
      settings: settings(), sleep: noSleep, match: noMatch,
      request: async () => { reads++; return wardrobe([vItem(4, 'Libro prova')]); },
    };
    await refreshVintedForBatch(options);
    await refreshVintedForBatch({ ...options, maxAgeMs: 60000 });
    assert.equal(reads, 1);
    const other = mergeSettings({ profiles: { vinted: 'https://www.vinted.it/member/7000099' } });
    await refreshVintedForBatch({ ...options, settings: other, maxAgeMs: 60000 });
    assert.equal(reads, 2);
    await refreshVintedForBatch({ ...options, settings: other });
    assert.equal(reads, 3);
  });

  it('Vinted incompleto: non legge eBay e non prepara il lotto', async () => {
    await fresh();
    const calls = [];
    await assert.rejects(collectVintedBatch({
      settings: settings(), sleep: noSleep, match: noMatch,
      request: async (type) => { calls.push(type); return wardrobe([vItem(1, 'Un libro')], 600); },
    }), /Vinted incompleta/);
    assert.ok(calls.every((c) => c === 'vintedProfilePage'));
  });
  it('risposta Vinted priva di elenco: non la considera un guardaroba vuoto', async () => {
    await fresh();
    await assert.rejects(collectVintedBatch({
      settings: settings(), sleep: noSleep, match: noMatch,
      request: async (type) => { assert.equal(type, 'vintedProfilePage'); return { status: 200, json: { error: 'sessione scaduta' } }; },
    }), /senza elenco/);
  });
  it('anche il 90% del guardaroba è insufficiente per avviare un lotto', async () => {
    await fresh();
    const response = wardrobe(Array.from({ length: 9 }, (_, i) => vItem(i, `Volume ${i}`)), 10);
    response.json.pagination.total_pages = 1;
    await assert.rejects(collectVintedBatch({
      settings: settings(), sleep: noSleep, match: noMatch,
      request: async (type) => { assert.equal(type, 'vintedProfilePage'); return response; },
    }), /Vinted incompleta/);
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
  it('annullamento: nessun passaggio alla scansione eBay', async () => {
    await fresh();
    const ctl = { stopped: false };
    await assert.rejects(collectVintedBatch({
      settings: settings(), sleep: noSleep, ctl,
      request: async (type) => { assert.equal(type, 'vintedProfilePage'); ctl.stopped = true; return wardrobe([]); },
    }), /interrotta/);
  });
  it('ISBN mancante: dieci zeri solo per i libri; ISBN reale prima del segnaposto', () => {
    const core = globalThis.CronoBridgeAutopilotCore;
    assert.equal(core.isbnFor({ title: 'Libro antico' }, {}), '0000000000');
    assert.equal(core.isbnFor({ title: 'Titolo generico', sourceCategory: 'Libri e riviste' }, {}), '0000000000');
    assert.equal(core.isbnFor({ title: 'Vaso blu' }, {}), '');
    assert.ok(!core.validIsbn('0000000000'));
    assert.equal(core.isbnFor({ title: 'Libro', description: 'ISBN 9788804668237', parametri: { isbn: '0000000000' } }, {}), '9788804668237');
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
  it('il pilota lavora solo le chiavi del lotto e rispetta esclusioni e storico', () => {
    const core = globalThis.CronoBridgeAutopilotCore;
    const queue = ['vecchio', 'a', 'b', 'c'].map((key) => ({ key, status: 'pending' }));
    assert.equal(core.nextIndex(queue, { onlyKeys: ['a', 'b'], exclude: ['a'] }), 2);
    assert.equal(core.nextIndex(queue, { onlyKeys: ['a', 'b'], exclude: ['a'], seen: ['b'] }), -1);
    assert.equal(core.nextIndex(queue, { onlyKeys: [] }), -1);
  });
});
