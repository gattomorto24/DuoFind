// Profili collegati, aggiornamento automatico, archivio delle foto.
// Solo dati inventati: pagine e risposte sintetiche (tests/lib/listing-pages.js).
import { describe, assert } from '../lib/harness.js';
import { vintedItemPage, ebaySellerPage } from '../lib/listing-pages.js';
import { classifyListingPage, vintedPhotosFromPage } from '../../app/js/services/listing-status.js';
import { parseVintedProfileInput, parseWardrobePage, vintedProfileUrl } from '../../app/js/import/vinted-profile.js';
import {
  profilesOf, missingProfiles, syncDue, readEbayProfile, readVintedProfile, syncProfiles, closedToDelete, deleteClosedListings,
} from '../../app/js/services/profile-sync.js';
import { sellerFromStoreHtml, storeUrl } from '../../app/js/import/ebay-seller.js';
import { needsPhotoVisit, archiveTargets, archivePhotos, downloadUrl, archiveStats } from '../../app/js/services/photo-archive.js';
import { pageChecksFor, autoWork, startUpdate, inventoryUpdateDue } from '../../app/js/services/auto-update.js';
import { startStatusCheck } from '../../app/js/services/status-check.js';
import { exportBackup } from '../../app/js/db/backup.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const hoursAgo = (h) => new Date(NOW - h * 3600 * 1000).toISOString();
const noSleep = async () => {};

// Articolo del guardaroba Vinted (struttura della risposta osservata a dicembre 2026).
const wItem = (id, { photos = 2, closed = false, reserved = false, title = `Maglia finta ${id}` } = {}) => ({
  id: Number(id), title, price: { amount: '8.0', currency_code: 'EUR' }, url: `https://www.vinted.it/items/${id}-maglia-finta`,
  brand_title: 'MarcaFinta', size_title: 'M', status: 'Ottime condizioni', is_closed: closed, is_reserved: reserved, is_hidden: false,
  photos: Array.from({ length: photos }, (_, k) => ({ id: Number(`9${id}${k}`), url: `https://images1.vinted.net/t/01_w${id}_${k}/f800/${k}.webp?s=x${k}` })),
});
const wardrobe = (items, { total = items.length, pages = 1, page = 1 } = {}) => ({ items, pagination: { current_page: page, total_pages: pages, total_entries: total, per_page: 20 } });

async function pngBlob(w = 1200, h = 600) {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  g.fillStyle = '#c33'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#33c'; g.fillRect(w / 4, h / 4, w / 2, h / 2);
  return c.convertToBlob({ type: 'image/png' });
}

describe('Profili: link, elenchi e foto delle pagine', (it) => {
  it('profilo Vinted: link del profilo, ID numerico, errori chiari', () => {
    assert.deepEqual(parseVintedProfileInput('https://www.vinted.it/member/7000001-utente_finto?tab=closet'), { memberId: '7000001', domain: 'vinted.it', login: 'utente_finto' });
    assert.deepEqual(parseVintedProfileInput('vinted.fr/member/7000002'), { memberId: '7000002', domain: 'vinted.fr', login: null });
    assert.deepEqual(parseVintedProfileInput(' 7000003 '), { memberId: '7000003', domain: 'vinted.it', login: null });
    assert.ok(/link di un annuncio/.test(parseVintedProfileInput('https://www.vinted.it/items/4100000001-libro').error));
    assert.ok(/Non è un link di Vinted/.test(parseVintedProfileInput('https://vinted.evil.example/member/1234567').error));
    assert.ok(parseVintedProfileInput('https://www.vinted.it/catalog').error);
    assert.ok(parseVintedProfileInput('').error);
    assert.equal(vintedProfileUrl('7000001', 'vinted.de'), 'https://www.vinted.de/member/7000001');
  });

  it('impostazioni dei profili: più righe, errori, piattaforme non usate, scadenza', () => {
    const s = mergeSettings({ profiles: { ebay: 'venditore_finto\nhttps://www.ebay.de/usr/zweiter; nome con spazi', vinted: '' } });
    const p = profilesOf(s);
    assert.deepEqual(p.ebay.map((x) => `${x.user}@${x.domain}`), ['venditore_finto@ebay.it', 'zweiter@ebay.de']);
    assert.equal(p.errors.length, 1);
    assert.deepEqual(missingProfiles(s), ['vinted']);
    assert.deepEqual(missingProfiles(mergeSettings({ profiles: { ebay: 'x1', skip: { vinted: true } } })), []);
    assert.deepEqual(missingProfiles(mergeSettings({})), ['ebay', 'vinted']);
    const ss = mergeSettings({ profiles: { ebay: 'venditore_finto' }, sync: { everyHours: 6, scheduleVersion: 1 } });
    assert.ok(syncDue(ss, null, NOW), 'mai letto');
    assert.ok(!syncDue(ss, { at: hoursAgo(2) }, NOW));
    assert.ok(syncDue(ss, { at: hoursAgo(7) }, NOW));
    assert.ok(!syncDue(mergeSettings({}), null, NOW), 'senza profili niente da leggere');
  });

  it('guardaroba Vinted: articoli, stato, prezzo, foto, pagine', () => {
    const p = parseWardrobePage(wardrobe([wItem('5000001'), wItem('5000002', { closed: true, photos: 1 }), wItem('5000003', { reserved: true }), { id: 'x' }], { total: 45, pages: 3 }), { domain: 'vinted.it' });
    assert.equal(p.items.length, 3, 'scarta gli elementi senza ID numerico');
    assert.equal(p.total, 45);
    assert.equal(p.totalPages, 3);
    const [a, b, c] = p.items;
    assert.equal(a.externalId, '5000001');
    assert.equal(a.price, '8.0');
    assert.equal(a.currency, 'EUR');
    assert.equal(a.brand, 'MarcaFinta');
    assert.equal(a.size, 'M');
    assert.equal(a.images.length, 2);
    assert.equal(a.state, 'active');
    assert.equal(b.state, 'sold');
    assert.equal(c.state, 'reserved');
    assert.deepEqual(parseWardrobePage({}), { items: [], total: null, totalPages: null });
  });

  it('pagina di un annuncio Vinted: tutte le foto, non quelle di altri annunci', () => {
    const V = '4100000001';
    const r = classifyListingPage({ platform: 'vinted', externalId: V, status: 200, html: vintedItemPage(V, { photos: 3 }), finalUrl: `https://www.vinted.it/items/${V}-libro-finto` });
    assert.equal(r.state, 'active');
    assert.equal(r.data.images.length, 3, r.evidence.join(' | '));
    assert.includes(r.evidence, 'foto=3');
    assert.ok(r.data.images.every((u) => u.includes(`01_fake${V}_`) && u.includes('/f800/')), 'solo le foto di questo annuncio');
    // Senza l'elenco delle foto dell'annuncio non si prendono quelle di un altro annuncio della pagina.
    const only = classifyListingPage({ platform: 'vinted', externalId: V, status: 200, html: vintedItemPage(V), finalUrl: `https://www.vinted.it/items/${V}-libro-finto` });
    assert.equal(only.data.images.length, 1, 'resta la sola foto del JSON-LD');
    // Dati non interpretabili come JSON: lettura degli indirizzi f800.
    const broken = `{"item_id":"${V}","photos":[{"url":"https://images1.vinted.net/t/01_a/f800/1.webp?s=1"},{"url":"https://images1.vinted.net/t/01_b/f800/2.webp?s=2", oops}]`;
    assert.equal(vintedPhotosFromPage(broken, V).length, 2);
    assert.deepEqual(vintedPhotosFromPage('{"photos":[]}', V), []);
  });

  it('lettura del profilo Vinted: tutte le pagine, rallenta su 429, completo', async () => {
    const pages = {
      1: wardrobe(Array.from({ length: 20 }, (_, k) => wItem(String(6000000 + k))), { total: 25, pages: 2, page: 1 }),
      2: wardrobe(Array.from({ length: 5 }, (_, k) => wItem(String(6000020 + k))), { total: 25, pages: 2, page: 2 }),
    };
    const calls = []; const sleeps = []; let once = true;
    const request = async (type, p) => {
      calls.push(`${type}:${p.memberId}:${p.page}`);
      if (p.page === 2 && once) { once = false; return { status: 429, retryAfterMs: 0 }; }
      return { status: 200, json: pages[p.page] };
    };
    const r = await readVintedProfile({ memberId: '7000001', domain: 'vinted.it', login: 'utente_finto' }, { request, sleep: async (ms) => { sleeps.push(ms); }, delayMs: 4000 });
    assert.equal(r.items.length, 25);
    assert.equal(r.total, 25);
    assert.ok(r.complete);
    assert.deepEqual(calls, ['vintedProfilePage:7000001:1', 'vintedProfilePage:7000001:2', 'vintedProfilePage:7000001:2']);
    assert.ok(sleeps.includes(4000) && sleeps.includes(60000), sleeps.join(','));
  });

  it('lettura del profilo: errori, verifica anti-robot, elenco incompleto', async () => {
    const who = { memberId: '7000001', domain: 'vinted.it', login: null };
    const nf = await readVintedProfile(who, { request: async () => ({ status: 404 }), sleep: noSleep });
    assert.ok(!nf.complete && /non trovato/.test(nf.error));
    const blocked = await readVintedProfile(who, { request: async () => ({ status: 403, html: '<script src="https://ct.captcha-delivery.com/c.js"></script>', finalUrl: 'https://www.vinted.it/member/7000001' }), sleep: noSleep });
    assert.ok(blocked.blocked && /non la aggira/.test(blocked.error), blocked.error);
    // Meno del 90% degli articoli dichiarati: le assenze non contano.
    const few = await readVintedProfile(who, { request: async () => ({ status: 200, json: wardrobe([wItem('6100001')], { total: 10, pages: 1 }) }), sleep: noSleep });
    assert.ok(!few.complete);
    // eBay: tutte le pagine dell'elenco del venditore.
    const ePages = {
      1: ebaySellerPage([{ id: '300000000001', title: 'Libro finto uno' }, { id: '300000000002', title: 'Lampada finta' }], { total: 3, next: true }),
      2: ebaySellerPage([{ id: '300000000003', title: 'Tazza finta' }], { total: 3, next: false }),
    };
    const e = await readEbayProfile({ user: 'venditore_finto', domain: 'ebay.it' }, { request: async (t, p) => ({ status: 200, html: ePages[p.page], finalUrl: '' }), sleep: noSleep });
    assert.equal(e.items.length, 3);
    assert.ok(e.complete);
    assert.equal(e.items[0].state, 'active');
    // Negozio eBay: il nome utente si legge dalla pagina del negozio (può essere diverso).
    const storeHtml = `<html><head><title>Negozio Finto | eBay Stores</title></head><body><h2>Oggetti in vendita</h2>
      <a href="https://www.ebay.it/sch/i.html?_dkr=1&amp;iconV2Request=true&amp;_ssn=venditore-finto&amp;store_cat=0&amp;store_name=negoziofinto&amp;_oac=1">Vedi tutti</a>
      <script>{"name":"CONTACT_EBAY_USER","params":{"username":"venditore-finto"}}</script></body></html>`;
    assert.equal(sellerFromStoreHtml(storeHtml, 'negoziofinto'), 'venditore-finto');
    assert.equal(sellerFromStoreHtml('<script>{"params":{"tabEnum":"ABOUT","username":"altro.nome"}}</script>'), 'altro.nome');
    assert.equal(sellerFromStoreHtml('<html>niente</html>'), null);
    assert.equal(storeUrl('negoziofinto', 'ebay.it'), 'https://www.ebay.it/str/negoziofinto');
    const asked = [];
    const storeReq = async (t, p) => {
      asked.push(p.store ? `store:${p.store}` : `user:${p.user}:${p.page}`);
      const cards = p.page === 1 ? [{ id: '300000000001', title: 'Libro finto uno' }, { id: '300000000002', title: 'Lampada finta' }] : [{ id: '300000000003', title: 'Tazza finta' }];
      return p.store ? { status: 200, html: storeHtml, finalUrl: 'https://www.ebay.it/str/negoziofinto' }
        : { status: 200, html: ebaySellerPage(cards, { seller: 'venditore-finto', total: 3, next: p.page === 1 }), finalUrl: '' };
    };
    const st = await readEbayProfile({ user: null, store: 'negoziofinto', domain: 'ebay.it' }, { request: storeReq, sleep: noSleep });
    assert.equal(st.items.length, 3);
    assert.ok(st.complete);
    assert.deepEqual(asked, ['store:negoziofinto', 'user:venditore-finto:1', 'user:venditore-finto:2']);
    const nfs = await readEbayProfile({ user: null, store: 'negoziofinto', domain: 'ebay.it' }, { request: async () => ({ status: 200, html: '<html></html>', finalUrl: '' }), sleep: noSleep });
    assert.ok(!nfs.complete && /non trovo il nome utente/.test(nfs.error), nfs.error);
    const eb = await readEbayProfile({ user: 'venditore_finto', domain: 'ebay.it' }, { request: async () => ({ status: 200, html: '<html></html>', finalUrl: 'https://www.ebay.it/splashui/challenge?x=1' }), sleep: noSleep });
    assert.ok(eb.blocked && !eb.complete);
  });
});

// ---------------------------------------------------------------- Sincronizzazione

const SET = (extra = {}) => mergeSettings({ statusCheck: { delaySec: { ebay: 3, vinted: 4 } }, ...extra });
const L = (platform, id, extra = {}) => ({ id: `${platform}:${id}`, platform, externalId: id, url: platform === 'ebay' ? `https://www.ebay.it/itm/${id}` : `https://www.vinted.it/items/${id}`, title: `Annuncio ${id}`, price: 1000, photos: [], ...extra });

describe('Profili: sincronizzazione dell\'archivio', async (it) => {
  await deleteDatabase('duofind-test-profiles');
  useDatabase('duofind-test-profiles');

  it('aggiunge i nuovi, aggiorna lo stato, trova gli spariti, conserva le foto note', async () => {
    await repo.upsertListings([
      L('ebay', '300000000001', { photos: [{ url: 'https://i.ebayimg.com/images/g/KNOWN1/s-l500.jpg' }, { url: 'https://i.ebayimg.com/images/g/KNOWN2/s-l500.jpg' }] }),
      L('ebay', '300000000099'), L('ebay', '300000000098'),
      L('vinted', '5000001', { photos: [1, 2, 3].map((k) => ({ url: `https://images1.vinted.net/t/01_old${k}/f800/${k}.webp?s=o` })) }),
      L('vinted', '5000009'),
    ]);
    await repo.setAvailability([
      ['ebay:300000000099', { state: 'active', checkedAt: hoursAgo(10), method: 'profile' }],
      ['ebay:300000000098', { state: 'sold', checkedAt: hoursAgo(10) }],
    ], { notify: false });
    const settings = SET({ profiles: { ebay: 'venditore_finto', vinted: 'https://www.vinted.it/member/7000001-utente_finto' } });
    const request = async (type, p) => {
      if (type === 'sellerPage') return { status: 200, finalUrl: '', html: ebaySellerPage([{ id: '300000000001', title: 'Libro finto uno' }, { id: '300000000002', title: 'Lampada finta', price: 'EUR 12,50' }], { total: 2 }) };
      if (type === 'vintedProfilePage') return { status: 200, json: wardrobe([wItem('5000001', { photos: 2 }), wItem('5000002', { closed: true, photos: 1 })]) };
      throw new Error(`richiesta inattesa ${type}`);
    };
    const r = await syncProfiles({ settings, request, sleep: noSleep });
    assert.deepEqual(r.stops, {});
    assert.equal(r.platforms.ebay.found, 2);
    assert.equal(r.platforms.ebay.added, 1);
    assert.equal(r.platforms.ebay.missing, 1);
    assert.equal(r.platforms.vinted.added, 1);
    assert.deepEqual(r.missing.map((l) => l.id).sort(), ['ebay:300000000099', 'vinted:5000009'], 'non quello già venduto');
    const gone = await repo.getListing('ebay:300000000099');
    assert.equal(gone.availability.state, 'missing', 'sparito dal profilo: «Forse venduto»');
    assert.equal(gone.availability.method, 'profile-missing');
    assert.equal(gone.availability.previous, 'active');
    assert.equal((await repo.getListing('vinted:5000009')).availability.state, 'missing');
    assert.equal(r.missing.find((l) => l.id === 'ebay:300000000099').availability.method, 'profile', 'la verifica della pagina parte subito');
    const e1 = await repo.getListing('ebay:300000000001');
    assert.equal(e1.photos.length, 2, 'foto già note conservate');
    assert.equal(e1.availability.state, 'active');
    assert.equal(e1.availability.method, 'profile');
    const e2 = await repo.getListing('ebay:300000000002');
    assert.equal(e2.price, 1250);
    assert.equal(e2.source, 'ebay-seller');
    const v1 = await repo.getListing('vinted:5000001');
    assert.equal(v1.photos.length, 3, 'tre foto note: non sostituite dalle due del profilo');
    assert.equal(v1.price, 800);
    assert.ok(v1.photosCheckedAt);
    const v2 = await repo.getListing('vinted:5000002');
    assert.equal(v2.availability.state, 'sold');
    assert.equal(v2.photos.length, 1);
    assert.equal(v2.brand, 'MarcaFinta');
    assert.equal((await repo.getMeta('lastProfileSync')).platforms.vinted.found, 2);
    const full = await repo.getMeta('lastCompleteRead');
    assert.equal(full.ebay, r.at, 'lettura completa di eBay registrata');
    assert.equal(full.vinted, r.at);
    const imports = await repo.listImports();
    assert.ok(imports.some((i) => i.source === 'profilo eBay' && i.counts.added === 1), JSON.stringify(imports.map((i) => i.source)));
  });

  it('elenco letto solo in parte: nessun annuncio considerato sparito', async () => {
    const settings = SET({ profiles: { vinted: '7000001', skip: { ebay: true } } });
    const request = async (type, p) => (p.page === 1
      ? { status: 200, json: wardrobe(Array.from({ length: 20 }, (_, k) => wItem(String(6200000 + k))), { total: 40, pages: 2 }) }
      : { status: 500, error: 'errore del server' });
    const before = await repo.getMeta('lastCompleteRead');
    assert.ok(before?.vinted, 'lettura completa del test precedente');
    const r = await syncProfiles({ settings, request, sleep: noSleep });
    assert.ok(!r.platforms.vinted.complete);
    assert.equal(r.missing.length, 0);
    assert.ok(/errore del server/.test(r.stops.vinted), r.stops.vinted);
    assert.ok((await repo.getMeta('lastProfileSync')).interrupted);
    assert.deepEqual(await repo.getMeta('lastCompleteRead'), before, 'la lettura parziale non sostituisce l\'ultima completa');
  });
});

// ---------------------------------------------------------------- Pulizia

describe('Profili: pulizia degli annunci chiusi', async (it) => {
  await deleteDatabase('duofind-test-cleanup');
  useDatabase('duofind-test-cleanup');
  const S = SET();
  const av = (state) => ({ availability: { state, checkedAt: hoursAgo(1) } });

  it('elimina i chiusi, ma non i duplicati ancora in vendita sull\'altra piattaforma', () => {
    const listings = [
      L('ebay', '1', av('sold')), L('vinted', '11', av('active')),
      L('ebay', '2', av('sold')), L('vinted', '12', av('sold')),
      L('ebay', '3', av('removed')), L('vinted', '13', av('active')),
      L('ebay', '4', av('ended')), L('vinted', '14', av('active')),
      L('ebay', '5', av('active')),
    ];
    const matches = [
      { aId: 'ebay:1', bId: 'vinted:11', status: 'confirmed', score: 40 },
      { aId: 'ebay:2', bId: 'vinted:12', status: 'proposed', score: 90 },
      { aId: 'ebay:3', bId: 'vinted:13', status: 'rejected', score: 99 },
      { aId: 'ebay:4', bId: 'vinted:14', status: 'proposed', score: S.thresholds.probable - 1 },
    ];
    const c = closedToDelete({ listings, matches, settings: S });
    assert.deepEqual(c.kept.map((l) => l.id), ['ebay:1'], 'il gemello Vinted è ancora in vendita');
    assert.deepEqual(c.del.map((l) => l.id).sort(), ['ebay:2', 'ebay:3', 'ebay:4', 'vinted:12']);
    assert.deepEqual(c.held, {});
  });

  it('«Forse venduto»: resta in memoria 30 giorni, il doppio in vendita lo tiene', () => {
    const miss = (days) => ({ availability: { state: 'missing', checkedAt: hoursAgo(days * 24), since: hoursAgo(days * 24) } });
    const listings = [
      L('ebay', '1', miss(2)), L('vinted', '11', av('active')), // sparito da poco: resta
      L('ebay', '2', miss(40)), // sparito da tanto, senza doppio: via
      L('ebay', '3', miss(40)), L('vinted', '13', av('active')), // sparito da tanto, doppio in vendita: resta
      L('ebay', '4', av('sold')), L('vinted', '14', miss(1)), // venduto, doppio sparito: via
    ];
    const matches = [
      { aId: 'ebay:1', bId: 'vinted:11', score: 95 }, { aId: 'ebay:3', bId: 'vinted:13', score: 95 }, { aId: 'ebay:4', bId: 'vinted:14', score: 95 },
    ];
    const c = closedToDelete({ listings, matches, settings: SET({ sync: { safetyMax: 100 } }) });
    assert.deepEqual(c.del.map((l) => l.id).sort(), ['ebay:2', 'ebay:4']);
    assert.deepEqual(c.kept.map((l) => l.id), ['ebay:3']);
  });

  it('troppi annunci chiusi tutti insieme: aspetta la conferma', () => {
    const listings = Array.from({ length: 60 }, (_, k) => L('ebay', String(k + 1), av(k < 30 ? 'sold' : 'active')));
    const c = closedToDelete({ listings, matches: [], settings: S });
    assert.deepEqual(c.held, { ebay: 30 });
    assert.equal(c.del.length, 0);
    assert.equal(closedToDelete({ listings, matches: [], settings: S, force: true }).del.length, 30);
    assert.equal(closedToDelete({ listings, matches: [], settings: SET({ sync: { safetyMax: 60 } }) }).del.length, 30, 'quota più alta: nessuna attesa');
  });

  it('eliminazione: annuncio, foto salvate e registro', async () => {
    const url = 'https://i.ebayimg.com/images/g/SOLD/s-l500.jpg';
    await repo.upsertListings([L('ebay', '700000000001', { title: 'Venduto finto', photos: [{ url }] }), L('ebay', '700000000002')]);
    await repo.setAvailability([['ebay:700000000001', { state: 'sold', checkedAt: hoursAgo(1) }]], { notify: false });
    assert.ok(await repo.setPhotoFile('ebay:700000000001', url, { blob: await pngBlob(10, 10), w: 10, h: 10 }));
    const before = await repo.getListing('ebay:700000000001');
    const fileId = before.photos[0].fileId;
    assert.ok(fileId && await repo.getImage(fileId));
    const n = await deleteClosedListings([before], 'prova');
    assert.equal(n, 1);
    assert.ok(!(await repo.getListing('ebay:700000000001')));
    assert.ok(await repo.getListing('ebay:700000000002'));
    assert.ok(!(await repo.getImage(fileId)), 'anche la foto salvata viene eliminata');
    const log = await repo.getMeta('deletedLog');
    assert.equal(log[0].id, 'ebay:700000000001');
    assert.equal(log[0].title, 'Venduto finto');
    assert.equal(log[0].state, 'sold');
    assert.equal(log[0].reason, 'prova');
    assert.equal(await deleteClosedListings([]), 0);
  });
});

// ---------------------------------------------------------------- Foto

describe('Foto: lettura dalle pagine e archivio sul computer', async (it) => {
  await deleteDatabase('duofind-test-photos');
  useDatabase('duofind-test-photos');
  const S = SET({ photos: { perListing: 2, maxSide: 800 } });

  it('quali annunci aprire per leggere le foto', () => {
    const e = (extra) => L('ebay', '100000000001', extra);
    assert.ok(needsPhotoVisit(e(), NOW), 'dal report CSV, senza foto');
    assert.ok(needsPhotoVisit(e({ photos: [{ url: 'u1' }] }), NOW), 'solo la foto principale');
    assert.ok(!needsPhotoVisit(e({ photos: [{ url: 'u1' }, { url: 'u2' }] }), NOW));
    assert.ok(!needsPhotoVisit(e({ photosCheckedAt: hoursAgo(100) }), NOW), 'pagina già letta');
    assert.ok(!needsPhotoVisit(e({ photos: [{ name: 'foto.jpg' }] }), NOW), 'foto dai file dell\'utente');
    assert.ok(!needsPhotoVisit(e({ source: 'extension' }), NOW));
    assert.ok(!needsPhotoVisit(e({ availability: { state: 'sold' } }), NOW));
    assert.ok(!needsPhotoVisit(e({ availability: { state: null, lastError: { state: 'blocked', at: hoursAgo(1) } } }), NOW), 'dopo un blocco aspetta');
    assert.ok(!needsPhotoVisit(e({ photosTriedAt: hoursAgo(2) }), NOW), 'pagina non interpretata: riprova il giorno dopo');
    assert.ok(needsPhotoVisit(e({ photosTriedAt: hoursAgo(30) }), NOW));
    assert.ok(!needsPhotoVisit({ id: 'altro:1', platform: 'altro', externalId: '1' }, NOW));
  });

  it('quali foto scaricare', () => {
    const p = (k, extra = {}) => ({ url: `https://i.ebayimg.com/images/g/P${k}/s-l500.jpg`, ...extra });
    const list = [
      L('ebay', '100000000001', { photos: [p(1), p(2), p(3)] }),
      L('ebay', '100000000002', { photos: [p(4, { fileId: 'photo:x', fb: 10 }), p(5, { ferr: 'HTTP 404', fat: hoursAgo(2) })] }),
      L('ebay', '100000000003', { photos: [p(6, { ferr: 'HTTP 500', fat: hoursAgo(30) })] }),
      L('ebay', '100000000004', { photos: [p(7)], availability: { state: 'sold' } }),
      L('vinted', '5', { photos: [{ name: 'foto.jpg' }] }),
    ];
    assert.deepEqual(archiveTargets(list, S, NOW).map((t) => t.p.url.match(/P(\d)/)[1]), ['1', '2', '6']);
    assert.equal(downloadUrl('https://i.ebayimg.com/images/g/ABC/s-l500.jpg', 800), 'https://i.ebayimg.com/images/g/ABC/s-l1600.jpg');
    assert.equal(downloadUrl('https://i.ebayimg.com/images/g/ABC/s-l500.jpg', 400), 'https://i.ebayimg.com/images/g/ABC/s-l500.jpg');
    const st = archiveStats(list, S);
    assert.equal(st.saved, 1);
    assert.equal(st.bytes, 10);
    assert.equal(st.failed, 2);
  });

  it('scarica, riduce a 800 px e salva; gli errori restano segnati', async () => {
    const l = L('ebay', '100000000010', { photos: [{ url: 'https://i.ebayimg.com/images/g/GOOD/s-l500.jpg' }, { url: 'https://i.ebayimg.com/images/g/BAD/s-l500.jpg' }] });
    await repo.upsertListings([l]);
    const asked = [];
    const fetchBlob = async (u) => { asked.push(u); if (u.includes('BAD')) throw new Error('HTTP 404'); return pngBlob(1200, 600); };
    const stats = await archivePhotos(archiveTargets([await repo.getListing(l.id)], S, NOW), { settings: S, fetchBlob, sleep: noSleep });
    assert.equal(stats.saved, 1);
    assert.equal(stats.failed, 1);
    assert.ok(asked.includes('https://i.ebayimg.com/images/g/GOOD/s-l1600.jpg'), asked.join(' '));
    const saved = await repo.getListing(l.id);
    const good = saved.photos[0];
    assert.ok(good.fileId && good.fb > 0, JSON.stringify(good));
    const img = await repo.getImage(good.fileId);
    assert.equal(img.kind, 'photo');
    assert.equal(img.w, 800);
    assert.equal(img.h, 400);
    assert.equal(img.blob.type, 'image/jpeg');
    assert.equal(saved.photos[1].ferr, 'HTTP 404');
    assert.equal(archiveTargets([saved], S, Date.now()).length, 0, 'niente da riscaricare subito');
    // La reimportazione conserva la copia salvata.
    await repo.upsertListings([{ ...L('ebay', '100000000010'), photos: [{ url: 'https://i.ebayimg.com/images/g/GOOD/s-l500.jpg' }] }]);
    assert.equal((await repo.getListing(l.id)).photos[0].fileId, good.fileId);
    // Il backup non contiene l'archivio delle foto.
    const b = await exportBackup({ includeImages: true });
    assert.ok(!b.images.some((i) => i.kind === 'photo'));
    assert.ok(!b.stores.listings.some((x) => (x.photos || []).some((p) => p.fileId)));
  });

  it('verifica dello stato: prende tutte le foto della pagina e lo ricorda', async () => {
    const l = L('ebay', '100000000020', { photos: [] });
    await repo.upsertListings([l]);
    const images = ['A', 'B', 'C'].map((k) => `https://i.ebayimg.com/images/g/${k}${k}${k}/s-l1600.jpg`);
    const request = async (type) => (type === 'checkListing' ? { state: 'active', detail: 'eBay: in vendita', checkedAt: new Date().toISOString(), evidence: [], data: { title: 'x', price: 1, images } } : { ok: true });
    const sum = await startStatusCheck({ listings: [l], settings: S, request, sleep: noSleep }).done;
    assert.equal(sum.filled, 1);
    const after = await repo.getListing(l.id);
    assert.equal(after.photos.length, 3);
    assert.equal(after.photos[0].url, 'https://i.ebayimg.com/images/g/AAA/s-l500.jpg');
    assert.equal(after.title, 'Annuncio 100000000020', 'titolo già presente non sostituito');
    assert.ok(after.photosCheckedAt);
    assert.ok(!needsPhotoVisit(after));
    // Raccolta delle foto disattivata: elenco invariato.
    const m = L('ebay', '100000000021');
    await repo.upsertListings([m]);
    await startStatusCheck({ listings: [m], settings: SET({ photos: { collect: false } }), request, sleep: noSleep }).done;
    assert.equal((await repo.getListing(m.id)).photos.length, 0);
    // Pagina non interpretata: si riprova più avanti.
    const u = L('ebay', '100000000022');
    await repo.upsertListings([u]);
    await startStatusCheck({ listings: [u], settings: S, request: async (t) => (t === 'checkListing' ? { state: 'unknown', detail: '?', checkedAt: new Date().toISOString(), evidence: [] } : { ok: true }), sleep: noSleep }).done;
    const uu = await repo.getListing(u.id);
    assert.ok(uu.photosTriedAt && !uu.photosCheckedAt);
    assert.ok(!needsPhotoVisit(uu));
  });
});

// ---------------------------------------------------------------- Aggiornamento completo

describe('Aggiornamento automatico dell\'archivio', async (it) => {
  await deleteDatabase('duofind-test-update');
  useDatabase('duofind-test-update');

  it('scadenza giornaliera persistente e intervalli personalizzati', async () => {
    const settings = mergeSettings({ sync: { everyHours: 6 } });
    assert.equal(settings.sync.everyHours, 24);
    await repo.setMeta('lastAutomaticAttempt', hoursAgo(23));
    const lastAttempt = await repo.getMeta('lastAutomaticAttempt');
    assert.equal(inventoryUpdateDue({ settings, lastAttempt, now: NOW }), false);
    assert.equal(inventoryUpdateDue({ settings, lastAttempt, now: NOW + 3600000 }), true);
    assert.equal(inventoryUpdateDue({ settings, lastUpdate: { at: hoursAgo(1) }, lastAttempt, now: NOW }), false);
    const faster = mergeSettings({ sync: { everyHours: 6, scheduleVersion: 1 } });
    assert.equal(inventoryUpdateDue({ settings: faster, lastAttempt, now: NOW }), true);
    assert.equal(inventoryUpdateDue({ settings: { sync: { auto: false } }, now: NOW }), false);
  });

  it('quali pagine aprire: spariti dal profilo, piattaforme senza profilo, foto mancanti', () => {
    const settings = SET({ profiles: { ebay: 'venditore_finto' }, photos: { batch: 10 } });
    const missingProfile = L('ebay', '100000000001', { photos: [{ url: 'a' }, { url: 'b' }], availability: { state: 'active', checkedAt: hoursAgo(1), method: 'profile' } });
    const missingRecent = L('ebay', '100000000002', { photos: [{ url: 'a' }, { url: 'b' }], availability: { state: 'outofstock', checkedAt: hoursAgo(1), method: 'page' } });
    const vintedNever = L('vinted', '5000001', { photos: [{ url: 'a' }, { url: 'b' }], photosCheckedAt: hoursAgo(1) });
    const csv = L('ebay', '100000000003');
    const listings = [missingProfile, missingRecent, vintedNever, csv];
    const ids = (auto) => pageChecksFor({ listings, missing: [missingProfile, missingRecent], settings, auto, now: NOW }).map((l) => l.id).sort();
    assert.deepEqual(ids(false), ['ebay:100000000001', 'vinted:5000001']);
    assert.deepEqual(ids(true), ['ebay:100000000001', 'ebay:100000000003', 'vinted:5000001'], 'nei giri automatici anche le foto mancanti');
    assert.equal(autoWork({ listings, settings: SET({ sync: { auto: false } }), now: NOW }), null, 'aggiornamento automatico disattivato');
    assert.equal(autoWork({ listings, settings, lastUpdate: { at: hoursAgo(0.2), interrupted: true }, now: NOW }), null, 'dopo un blocco aspetta');
    const w = autoWork({ listings, settings, lastSync: null, now: NOW });
    assert.ok(w.sync && w.checks >= 1);
  });

  it('un giro completo: profilo, annuncio sparito, eliminazione, foto sul computer', async () => {
    await repo.upsertListings([L('ebay', '300000000001', { source: 'csv' }), L('ebay', '300000000050')]);
    await repo.setAvailability([['ebay:300000000050', { state: 'active', checkedAt: hoursAgo(10), method: 'profile' }]], { notify: false });
    const settings = SET({ profiles: { ebay: 'venditore_finto', skip: { vinted: true } }, photos: { perListing: 2 } });
    const calls = [];
    const request = async (type, p) => {
      calls.push(type === 'checkListing' ? `${type}:${p.externalId}` : type);
      if (type === 'sellerPage') return { status: 200, finalUrl: '', html: ebaySellerPage([{ id: '300000000001', title: 'Libro finto uno' }, { id: '300000000002', title: 'Lampada finta' }], { total: 2 }) };
      if (type === 'checkListing') return { state: 'sold', detail: 'eBay: venduto', checkedAt: new Date().toISOString(), evidence: [] };
      return { ok: true };
    };
    const job = startUpdate({ settings, manual: true, request, sleep: noSleep, minDelayMs: 0, fetchBlob: () => pngBlob(900, 900) });
    const sum = await job.done;
    assert.deepEqual(sum.stops, {});
    assert.equal(sum.sync.platforms.ebay.found, 2);
    assert.deepEqual(calls.filter((c) => c.startsWith('checkListing')), ['checkListing:300000000050'], 'si apre solo l\'annuncio sparito');
    assert.equal(sum.deleted, 1);
    assert.ok(!(await repo.getListing('ebay:300000000050')));
    assert.equal((await repo.getMeta('deletedLog'))[0].id, 'ebay:300000000050');
    assert.equal(sum.archive.saved, 2, 'foto principale dei due annunci in vendita');
    const kept = await repo.getListing('ebay:300000000001');
    assert.ok(kept.photos[0].fileId);
    assert.equal(kept.source, 'csv', 'l\'origine resta quella dell\'importazione');
    const meta = await repo.getMeta('lastUpdate');
    assert.ok(meta.manual && !meta.interrupted && meta.deleted === 1 && meta.archive.saved === 2, JSON.stringify(meta));
    assert.ok(calls.includes('closeChecker'));
  });
});
