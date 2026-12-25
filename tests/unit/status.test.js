// Stato online degli annunci e importazione dal profilo eBay.
// Pagine sintetiche con la struttura delle pagine reali (tests/lib/listing-pages.js).
import { describe, assert } from '../lib/harness.js';
import {
  vintedItemPage, vintedNotFoundPage, vintedTooManyRequests, captchaPage,
  ebayItemPage, ebayNotFoundPage, ebayProductPage, ebaySellerPage,
} from '../lib/listing-pages.js';
import { classifyListingPage, checkTarget, nextAvailability, fieldsNearId, jsonLdProducts, FINAL_STATES } from '../../app/js/services/listing-status.js';
import { startStatusCheck, dueForCheck, checkableListings } from '../../app/js/services/status-check.js';
import { parseSellerInput, sellerSearchUrl, parseSellerSearchHtml } from '../../app/js/import/ebay-seller.js';
import { importFromEbaySeller } from '../../app/js/services/seller-import.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const V = '4100000001';
const E = '123456789012';
const vinted = (html, status = 200, finalUrl = `https://www.vinted.it/items/${V}-libro-finto`) => classifyListingPage({ platform: 'vinted', externalId: V, status, html, finalUrl });
const ebay = (html, status = 200, finalUrl = `https://www.ebay.it/itm/${E}`) => classifyListingPage({ platform: 'ebay', externalId: E, status, html, finalUrl });

describe('Stato online: lettura delle pagine', (it) => {
  it('Vinted: in vendita (JSON-LD InStock e is_closed:false accanto all\'ID)', () => {
    const r = vinted(vintedItemPage(V));
    assert.equal(r.state, 'active', r.evidence.join(' | '));
    assert.includes(r.evidence, 'availability=InStock');
    assert.includes(r.evidence, 'is_closed=false');
    assert.equal(r.data.title, 'Libro finto - Autore inventato');
    assert.equal(r.data.price, 500);
    assert.equal(r.data.images.length, 1);
  });

  it('Vinted: venduto, riservato, nascosto, bozza', () => {
    assert.equal(vinted(vintedItemPage(V, { closed: true, availability: 'SoldOut' })).state, 'sold');
    assert.equal(vinted(vintedItemPage(V, { closed: true, withJsonLd: false })).state, 'sold', 'basta is_closed:true');
    assert.equal(vinted(vintedItemPage(V, { reserved: true })).state, 'reserved');
    assert.equal(vinted(vintedItemPage(V, { hidden: true })).state, 'hidden');
    assert.equal(vinted(vintedItemPage(V, { draft: true })).state, 'hidden');
  });

  it('Vinted: i dati di altri annunci nella stessa pagina non contano', () => {
    const html = vintedItemPage(V).replace(/\\"is_closed\\":false/, '\\"x\\":0').replace(/"availability":"InStock"/, '"availability":"?"');
    const r = vinted(html);
    assert.notEqual(r.state, 'sold', 'is_closed:true di un altro annuncio ignorato');
    assert.equal(r.state, 'unknown');
  });

  it('Vinted: eliminato, troppe richieste, captcha, reindirizzamento', () => {
    assert.equal(vinted(vintedNotFoundPage(), 404).state, 'removed');
    assert.equal(vinted(vintedNotFoundPage(), 200).state, 'removed', 'anche senza 404, dal data-testid');
    assert.equal(vinted(vintedTooManyRequests(), 429).state, 'ratelimited');
    const c = vinted(captchaPage(), 403);
    assert.equal(c.state, 'blocked');
    assert.ok(/anti-robot/.test(c.detail), c.detail);
    assert.equal(vinted(vintedItemPage(V), 200, 'https://www.vinted.it/catalog').state, 'unknown');
    assert.equal(vinted('', 503).state, 'error');
  });

  it('eBay: in vendita, terminato (HTTP 404 con pagina completa), esaurito', () => {
    const a = ebay(ebayItemPage(E));
    assert.equal(a.state, 'active', a.evidence.join(' | '));
    assert.includes(a.evidence, 'listingStatus=ACTIVE', 'il valore più vicino all\'ID, non quello di un altro annuncio');
    assert.equal(a.data.price, 1250);
    assert.equal(a.data.currency, 'EUR');
    assert.equal(a.data.images.length, 2);
    assert.equal(ebay(ebayItemPage(E, { gallery: 18 })).data.images.length, 18, 'la galleria completa, non le cinque del JSON-LD');
    const ended = ebay(ebayItemPage(E, { listingStatus: 'ENDED', availability: 'https://schema.org/OutOfStock' }), 404);
    assert.equal(ended.state, 'ended');
    assert.equal(ebay(ebayItemPage(E, { listingStatus: 'ENDED', availability: 'https://schema.org/SoldOut' }), 404).state, 'sold');
    assert.equal(ebay(ebayItemPage(E, { outOfStock: true })).state, 'outofstock');
    assert.equal(ebay(ebayItemPage(E, { availability: 'https://schema.org/OutOfStock' })).state, 'outofstock');
  });

  it('eBay: inesistente, scheda prodotto, accesso e verifica anti-robot', () => {
    assert.equal(ebay(ebayNotFoundPage(), 404).state, 'removed');
    assert.equal(ebay(ebayProductPage(), 200, 'https://www.ebay.it/p/79458976').state, 'ended');
    assert.equal(ebay('<html></html>', 200, 'https://signin.ebay.it/ws/eBayISAPI.dll?SignIn').state, 'blocked');
    assert.equal(ebay('<html><head><title>Pardon Our Interruption...</title></head></html>', 200).state, 'blocked');
    assert.equal(ebay('<html></html>', 200, 'https://www.ebay.it/splashui/challenge?ap=1').state, 'blocked');
    assert.equal(ebay('<html><body>niente</body></html>', 200).state, 'unknown');
  });

  it('JSON-LD con attributo type senza virgolette (come su eBay) e campi vicini all\'ID', () => {
    assert.equal(jsonLdProducts(ebayItemPage(E)).length, 1);
    const f = fieldsNearId('{"listingStatus":"ACTIVE","listingId":"1"}' + ' '.repeat(3000) + '{"listingStatus":"ENDED"}', '1', ['listingStatus']);
    assert.equal(f.listingStatus, 'ACTIVE');
    assert.deepEqual(fieldsNearId('{"listingStatus":"ENDED"}', '7', ['listingStatus']), {}, 'senza ID nessun valore');
  });

  it('indirizzo da verificare: solo la pagina canonica dell\'annuncio', () => {
    assert.deepEqual(checkTarget({ platform: 'vinted', externalId: V, url: `https://www.vinted.fr/items/${V}-x?ref=1` }),
      { platform: 'vinted', externalId: V, host: 'www.vinted.fr', url: `https://www.vinted.fr/items/${V}` });
    assert.equal(checkTarget({ platform: 'ebay', externalId: E }).url, `https://www.ebay.it/itm/${E}`);
    assert.equal(checkTarget({ platform: 'ebay', url: `https://befr.ebay.be/itm/titolo/${E}` }).url, `https://www.ebay.be/itm/${E}`);
    assert.equal(checkTarget({ platform: 'ebay', externalId: E, url: 'https://ebay.evil.example/itm/123456789012' }).host, 'www.ebay.it', 'mai un dominio estraneo');
    assert.equal(checkTarget({ platform: 'altro', externalId: '1' }), null);
    assert.equal(checkTarget({ platform: 'ebay', externalId: '123' }), null);
    assert.equal(checkTarget({ platform: 'vinted', url: 'javascript:alert(1)' }), null);
    assert.equal(checkTarget({ platform: null, url: `https://www.vinted.it/items/${V}` }).platform, 'vinted');
  });

  it('esiti temporanei non cancellano l\'ultimo stato verificato', () => {
    const a = nextAvailability(null, { state: 'active', detail: 'ok', checkedAt: '2026-12-01T10:00:00Z', evidence: ['HTTP 200'] });
    assert.equal(a.state, 'active');
    assert.equal(a.previous, null);
    const b = nextAvailability(a, { state: 'blocked', detail: 'captcha', checkedAt: '2026-12-02T10:00:00Z' });
    assert.equal(b.state, 'active');
    assert.equal(b.checkedAt, '2026-12-01T10:00:00Z');
    assert.equal(b.lastError.state, 'blocked');
    const c = nextAvailability(b, { state: 'sold', detail: 'venduto', checkedAt: '2026-12-03T10:00:00Z' });
    assert.equal(c.state, 'sold');
    assert.equal(c.previous, 'active');
    assert.equal(c.since, '2026-12-03T10:00:00Z');
    assert.equal(c.lastError, undefined, 'verifica riuscita: errore precedente rimosso');
    const d = nextAvailability(c, { state: 'sold', checkedAt: '2026-12-04T10:00:00Z' });
    assert.equal(d.since, '2026-12-03T10:00:00Z', 'stato invariato: data del cambio conservata');
    assert.ok(FINAL_STATES.has('sold') && FINAL_STATES.has('removed') && !FINAL_STATES.has('reserved'));
  });

  it('«Forse venduto» resta se la pagina non dice nulla, cambia se la pagina lo dice', () => {
    const m = nextAvailability({ state: 'active', checkedAt: '2026-12-01T10:00:00Z' }, { state: 'missing', checkedAt: '2026-12-02T10:00:00Z', method: 'profile-missing' });
    assert.equal(m.state, 'missing');
    assert.ok(!FINAL_STATES.has('missing'), 'non viene eliminato subito');
    const u = nextAvailability(m, { state: 'unknown', detail: 'pagina senza stato', checkedAt: '2026-12-02T11:00:00Z' });
    assert.equal(u.state, 'missing');
    assert.equal(u.checkedAt, '2026-12-02T10:00:00Z');
    assert.equal(u.lastCheck.state, 'unknown');
    assert.equal(nextAvailability(u, { state: 'sold', checkedAt: '2026-12-02T12:00:00Z' }).state, 'sold');
    assert.equal(nextAvailability(u, { state: 'active', checkedAt: '2026-12-02T12:00:00Z' }).state, 'active', 'la pagina dice che è in vendita');
  });
});

// ---------------------------------------------------------------- Verifica di tutti gli annunci

const SETTINGS = mergeSettings({ statusCheck: { delaySec: { ebay: 3, vinted: 4 } } });
const L = (platform, id, extra = {}) => ({ id: `${platform}:${id}`, platform, externalId: id, url: platform === 'ebay' ? `https://www.ebay.it/itm/${id}` : `https://www.vinted.it/items/${id}`, title: `Annuncio ${id}`, price: 1000, photos: [{ url: `https://i.ebayimg.com/images/g/P${id}/s-l500.jpg` }], ...extra });

function fakeExtension(script) {
  const calls = [];
  const other = [];
  const request = async (type, p) => {
    if (type !== 'checkListing') { other.push(type); return { ok: true }; }
    calls.push(`${p.platform}:${p.externalId}`);
    const next = script[`${p.platform}:${p.externalId}`];
    const r = Array.isArray(next) ? next.shift() : next;
    if (r instanceof Error) throw r;
    return { checkedAt: new Date().toISOString(), evidence: [], ...r };
  };
  return { request, calls, other };
}

describe('Stato online: verifica di tutti gli annunci', async (it) => {
  await deleteDatabase('duofind-test-status');
  useDatabase('duofind-test-status');

  it('controlla eBay e Vinted, rallenta su 429, si ferma su verifica anti-robot', async () => {
    const list = [L('ebay', '100000000001'), L('ebay', '100000000002'), L('ebay', '100000000003'), L('vinted', '201'), L('vinted', '202'), L('vinted', '203')];
    await repo.upsertListings(list);
    const before = await repo.getListing('vinted:201');
    const fx = fakeExtension({
      'ebay:100000000001': { state: 'active', detail: 'eBay: in vendita' },
      'ebay:100000000002': { state: 'blocked', detail: 'eBay: il sito ha mostrato una verifica anti-robot' },
      'ebay:100000000003': { state: 'active' },
      'vinted:201': { state: 'active' },
      'vinted:202': [{ state: 'ratelimited', retryAfterMs: 0 }, { state: 'sold', detail: 'Vinted: annuncio chiuso (venduto)' }],
      'vinted:203': { state: 'removed' },
    });
    const sleeps = [];
    const job = startStatusCheck({ listings: list, settings: SETTINGS, request: fx.request, sleep: async (ms) => { sleeps.push(ms); } });
    const sum = await job.done;
    assert.equal(sum.total, 6);
    assert.equal(sum.done, 4, '1 eBay + 3 Vinted');
    assert.ok(!fx.calls.includes('ebay:100000000003'), 'dopo il blocco eBay si ferma');
    assert.equal(fx.calls.filter((c) => c === 'vinted:202').length, 2, 'dopo il 429 riprova lo stesso annuncio');
    assert.ok(sleeps.includes(60000), 'pausa di 60 s dopo il 429');
    assert.ok(sleeps.includes(4000) && sleeps.includes(3000), 'pause impostate per Vinted e eBay');
    assert.ok(/anti-robot/.test(sum.stops.ebay) && /non la aggira/.test(sum.stops.ebay), sum.stops.ebay);
    assert.ok(sum.interrupted);
    assert.equal(sum.counts.sold, 1);
    const v202 = await repo.getListing('vinted:202');
    assert.equal(v202.availability.state, 'sold');
    const v201 = await repo.getListing('vinted:201');
    assert.equal(v201.updatedAt, before.updatedAt, 'lo stato non rende l\'annuncio "da analizzare"');
    const e2 = await repo.getListing('ebay:100000000002');
    assert.equal(e2.availability.state, null);
    assert.equal(e2.availability.lastError.state, 'blocked');
    const meta = await repo.getMeta('lastStatusCheck');
    assert.ok(meta.interrupted && meta.done === 4);
    assert.deepEqual(fx.other, ['closeChecker'], 'a fine verifica chiude la finestra usata per eBay');
  });

  it('eBay sovrappone le verifiche con un massimo di 30 pagine attive', async () => {
    const list = Array.from({ length: 31 }, (_, i) => L('ebay', String(300000090001 + i)));
    await repo.upsertListings(list);
    let release, allStarted, timer;
    const pending = new Promise((resolve) => { release = resolve; });
    const full = new Promise((resolve) => { allStarted = resolve; });
    let started = 0;
    let active = 0;
    let peak = 0;
    const job = startStatusCheck({
      listings: list, settings: SETTINGS, sleep: async () => {},
      request: async (type) => {
        if (type !== 'checkListing') return { ok: true };
        started++;
        peak = Math.max(peak, ++active);
        if (active === 30) allStarted();
        await pending;
        active--;
        return { state: 'active', checkedAt: new Date().toISOString(), evidence: [] };
      },
    });
    try {
      await Promise.race([full, new Promise((resolve) => { timer = setTimeout(resolve, 1000); })]);
      assert.equal(started, 30);
    } finally {
      clearTimeout(timer);
      release();
      await job.done;
    }
    assert.equal((await job.done).done, 31);
    assert.equal(peak, 30);
  });

  it('la reimportazione non cancella lo stato verificato', async () => {
    await repo.upsertListings([L('vinted', '202', { title: 'Titolo cambiato' })]);
    const l = await repo.getListing('vinted:202');
    assert.equal(l.title, 'Titolo cambiato');
    assert.equal(l.availability.state, 'sold');
  });

  it('completa titolo, prezzo e foto degli annunci aggiunti da link', async () => {
    const bare = { id: 'ebay:100000000009', platform: 'ebay', externalId: '100000000009', url: 'https://www.ebay.it/itm/100000000009', title: null, photos: [], incomplete: true };
    await repo.upsertListings([bare]);
    const fx = fakeExtension({ 'ebay:100000000009': { state: 'active', data: { title: 'Lampada finta', price: 1250, currency: 'EUR', images: ['https://i.ebayimg.com/images/g/FAKE/s-l1600.jpg'] } } });
    const sum = await startStatusCheck({ listings: [bare], settings: SETTINGS, request: fx.request, sleep: async () => {} }).done;
    assert.equal(sum.filled, 1);
    const l = await repo.getListing('ebay:100000000009');
    assert.equal(l.title, 'Lampada finta');
    assert.equal(l.price, 1250);
    assert.equal(l.photos[0].url, 'https://i.ebayimg.com/images/g/FAKE/s-l500.jpg');
    assert.equal(l.incomplete, false);
    // dati già presenti: non sostituiti
    const fx2 = fakeExtension({ 'ebay:100000000009': { state: 'active', data: { title: 'Altro titolo', price: 99, images: ['https://i.ebayimg.com/images/g/OTHER/s-l1600.jpg'] } } });
    const s2 = await startStatusCheck({ listings: [l], settings: SETTINGS, request: fx2.request, sleep: async () => {} }).done;
    assert.equal(s2.filled, 0);
    assert.equal((await repo.getListing('ebay:100000000009')).title, 'Lampada finta');
  });

  it('estensione assente: si ferma dopo 3 tentativi falliti', async () => {
    const list = [L('vinted', '301'), L('vinted', '302'), L('vinted', '303'), L('vinted', '304')];
    await repo.upsertListings(list);
    const fx = fakeExtension(Object.fromEntries(list.map((l) => [l.id, new Error('L\'estensione non risponde')])));
    const sum = await startStatusCheck({ listings: list, settings: SETTINGS, request: fx.request, sleep: async () => {} }).done;
    assert.equal(fx.calls.length, 3);
    assert.deepEqual(fx.other, [], 'solo Vinted: nessuna finestra da chiudere');
    assert.ok(/estensione DuoFind non risponde/.test(sum.stops.all), sum.stops.all);
  });

  it('interruzione da parte dell\'utente', async () => {
    const list = [L('vinted', '401'), L('vinted', '402'), L('vinted', '403')];
    let job;
    const fx = fakeExtension({ 'vinted:401': { state: 'active' }, 'vinted:402': { state: 'active' }, 'vinted:403': { state: 'active' } });
    job = startStatusCheck({ listings: list, settings: SETTINGS, request: fx.request, sleep: async () => { job.stop(); } });
    assert.throws(() => startStatusCheck({ listings: list, settings: SETTINGS, request: fx.request }), /già in corso/);
    const sum = await job.done;
    assert.ok(sum.cancelled);
    assert.equal(fx.calls.length, 1);
  });

  it('annunci da verificare: mai verificati o più vecchi del periodo scelto', () => {
    const now = Date.parse('2026-12-07T12:00:00Z');
    const list = [
      L('ebay', '100000000011'),
      L('ebay', '100000000012', { availability: { state: 'active', checkedAt: '2026-12-07T08:00:00Z' } }),
      L('ebay', '100000000013', { availability: { state: 'active', checkedAt: '2026-12-05T08:00:00Z' } }),
      L('ebay', '100000000014', { availability: { state: null, lastError: { state: 'error', at: '2026-12-07T11:00:00Z' } } }),
      { id: 'altro:1', platform: 'altro', title: 'x' },
    ];
    assert.equal(checkableListings(list).length, 4);
    assert.deepEqual(dueForCheck(list, 24, now).map((l) => l.externalId), ['100000000011', '100000000013']);
  });
});

// ---------------------------------------------------------------- Profilo eBay

describe('Importazione dal profilo eBay', async (it) => {
  await deleteDatabase('duofind-test-seller');
  useDatabase('duofind-test-seller');

  it('riconosce link del profilo, link "articoli in vendita" e nome utente', () => {
    assert.deepEqual(parseSellerInput('https://www.ebay.it/usr/venditore_finto'), { user: 'venditore_finto', domain: 'ebay.it' });
    assert.deepEqual(parseSellerInput('ebay.de/usr/max.muster?_trksid=1'), { user: 'max.muster', domain: 'ebay.de' });
    assert.deepEqual(parseSellerInput('https://www.ebay.it/sch/i.html?_ssn=venditore_finto&_ipg=60'), { user: 'venditore_finto', domain: 'ebay.it' });
    assert.deepEqual(parseSellerInput('  venditore-finto2 '), { user: 'venditore-finto2', domain: 'ebay.it' });
    assert.deepEqual(parseSellerInput('https://www.ebay.it/str/negoziofinto'), { user: null, store: 'negoziofinto', domain: 'ebay.it' }, 'link del negozio');
    assert.deepEqual(parseSellerInput('ebay.de/str/laden-finto?_tab=shop'), { user: null, store: 'laden-finto', domain: 'ebay.de' });
    assert.ok(parseSellerInput('https://www.ebay.it/itm/123456789012').error);
    assert.ok(parseSellerInput('https://www.vinted.it/member/1').error);
    assert.ok(parseSellerInput('nome con spazi').error);
    assert.ok(parseSellerInput('').error);
    assert.equal(sellerSearchUrl('venditore_finto', 'ebay.it', 2), 'https://www.ebay.it/sch/i.html?_ssn=venditore_finto&_ipg=240&_pgn=2&rt=nc&_sop=10');
    assert.equal(sellerSearchUrl('a b'), null);
    assert.equal(sellerSearchUrl('x1', 'evil.example').startsWith('https://www.ebay.it/'), true);
  });

  it('legge le schede: titolo pulito, prezzo, condizione, foto; scarta segnaposto e altri venditori', () => {
    const html = ebaySellerPage([
      { id: '300000000001', title: 'Libro finto uno', price: 'EUR 1,00' },
      { id: '300000000002', title: 'Lampada finta', price: 'EUR 12,50', newListing: true, condition: 'Nuovo' },
      { id: '300000000003', title: 'Senza foto', img: false },
      { id: '300000000004', title: 'Di un altro venditore', seller: 'altro_utente' },
      // Una promozione con il simbolo % non è la riga del venditore (caso reale su ebay.it).
      { id: '300000000005', title: 'Cavo finto in offerta', promo: 'Fino a -20% se ne acquisti di più' },
      { id: '300000000006', title: 'Altro venditore in offerta', seller: 'altro_utente', promo: 'Fino a -30% se ne acquisti di più' },
    ], { total: 4, next: true });
    const p = parseSellerSearchHtml(html, { user: 'venditore_finto', domain: 'ebay.it' });
    assert.equal(p.items.length, 4);
    assert.equal(p.items[3].externalId, '300000000005', 'inserzione con promozione inclusa');
    assert.equal(p.otherSellers, 2);
    assert.equal(p.total, 4);
    assert.ok(p.hasNext);
    const [a, b, c] = p.items;
    assert.equal(a.title, 'Libro finto uno');
    assert.equal(a.price, 'EUR 1,00');
    assert.equal(a.url, 'https://www.ebay.it/itm/300000000001');
    assert.equal(a.image, 'https://i.ebayimg.com/images/g/IMG300000000001/s-l500.jpg');
    assert.equal(b.title, 'Lampada finta', 'senza "Nuova inserzione" e senza il testo nascosto');
    assert.equal(b.condition, 'Nuovo');
    assert.equal(c.image, null);
    assert.ok(!parseSellerSearchHtml(ebaySellerPage([], { total: 0 }), { user: 'venditore_finto' }).hasNext);
  });

  it('importa tutte le pagine, segna le inserzioni come attive, non sostituisce le foto note', async () => {
    await repo.upsertListings([L('ebay', '300000000001', { photos: [{ url: 'https://i.ebayimg.com/images/g/KNOWN/s-l500.jpg' }] }), L('ebay', '300000000099')]);
    const pages = {
      1: ebaySellerPage([{ id: '300000000001', title: 'Libro finto uno' }, { id: '300000000002', title: 'Lampada finta', price: 'EUR 12,50' }], { total: 3, next: true }),
      2: ebaySellerPage([{ id: '300000000003', title: 'Tazza finta', price: 'EUR 3,00' }], { total: 3, next: false }),
    };
    const calls = [];
    let first429 = true;
    const request = async (type, p) => {
      calls.push(`${type}:${p.user}:${p.page}`);
      if (p.page === 2 && first429) { first429 = false; return { status: 429, html: '', finalUrl: '', retryAfterMs: 0 }; }
      return { status: 200, html: pages[p.page], finalUrl: sellerSearchUrl(p.user, p.domain, p.page) };
    };
    const sleeps = [];
    const r = await importFromEbaySeller('https://www.ebay.it/usr/venditore_finto', { settings: SETTINGS, request, sleep: async (ms) => { sleeps.push(ms); } });
    assert.deepEqual(calls, ['sellerPage:venditore_finto:1', 'sellerPage:venditore_finto:2', 'sellerPage:venditore_finto:2', 'closeChecker:undefined:undefined']);
    assert.ok(sleeps.includes(3000) && sleeps.includes(60000), sleeps.join(','));
    assert.equal(r.counts.rows, 3);
    assert.equal(r.counts.added, 2);
    assert.deepEqual(r.notInList, ['ebay:300000000099']);
    const kept = await repo.getListing('ebay:300000000001');
    assert.equal(kept.photos.length, 1);
    assert.ok(kept.photos[0].url.includes('KNOWN'), 'foto già nota conservata');
    assert.equal(kept.availability.state, 'active');
    assert.equal(kept.availability.method, 'seller-list');
    const lamp = await repo.getListing('ebay:300000000002');
    assert.equal(lamp.price, 1250);
    assert.equal(lamp.photos[0].url, 'https://i.ebayimg.com/images/g/IMG300000000002/s-l500.jpg');
  });

  it('nome utente sbagliato o pagina di verifica: errore chiaro', async () => {
    const empty = async () => ({ status: 200, html: ebaySellerPage([], { total: 0 }), finalUrl: '' });
    await assert.rejects(importFromEbaySeller('venditore_finto', { settings: SETTINGS, request: empty, sleep: async () => {} }), /Nessuna inserzione in vendita trovata/);
    const closed = [];
    const blocked = async (type) => (type === 'closeChecker' ? (closed.push(type), { ok: true }) : { status: 200, html: '<html></html>', finalUrl: 'https://www.ebay.it/splashui/challenge?x=1' });
    await assert.rejects(importFromEbaySeller('venditore_finto', { settings: SETTINGS, request: blocked, sleep: async () => {} }), /non la aggira/);
    assert.equal(closed.length, 1, 'la finestra di eBay si chiude anche in caso di errore');
  });
});
