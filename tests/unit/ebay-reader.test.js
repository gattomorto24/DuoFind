// Il lettore di eBay della 2.7.3: il passo (pace.js), l'elenco letto per intero
// anche se eBay sposta gli annunci, la lettura veloce, le foto. Dati inventati.
import { describe, assert } from '../lib/harness.js';
import { ebaySellerPage } from '../lib/listing-pages.js';
import { createPace, MIN_GAP_MS, PACE } from '../../extension/reader/pace.js';
import { createEbayReader } from '../../extension/reader/ebay.js';
import '../../extension/content/ebay-list.js';
import { readEbayProfile, syncProfiles } from '../../app/js/services/profile-sync.js';
import { needsPhotoVisit } from '../../app/js/services/photo-archive.js';
import { maybeCutPhotos } from '../../app/js/services/vinted-package.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const noSleep = async () => {};
const WHO = { user: 'venditore_finto', domain: 'ebay.it' };
const id = (n) => String(300000000000 + n);
const MIN = 60e3;

// Orologio finto: dormire fa solo passare il tempo.
function clockwork(data = {}, start = 1e12) {
  const c = { t: start, data, starts: [] };
  const store = { get: async (k) => ({ [k]: structuredClone(c.data[k]) }), set: async (x) => { Object.assign(c.data, structuredClone(x)); } };
  c.open = () => createPace({ store, now: () => c.t, sleep: async (ms) => { c.t += ms; } });
  c.page = (answer = { status: 200 }, took = 2000) => async () => { c.starts.push(c.t); c.t += took; return answer; };
  return c;
}

describe('eBay: il passo delle letture', (it) => {
  it('una pagina alla volta, con la pausa contata da quando la pagina è finita', async () => {
    const c = clockwork(); const pace = c.open();
    await Promise.all([1, 2, 3].map(() => pace.run('ebay', c.page(), { gapMs: 8000 })));
    assert.deepEqual(c.starts.map((t) => t - c.starts[0]), [0, 10000, 20000]);
    await pace.run('ebay', c.page(), { gapMs: 10 });
    assert.ok(c.starts[3] - c.starts[2] >= 2000 + MIN_GAP_MS, 'mai sotto la pausa minima');
  });
  it('al primo rifiuto non apre più niente per mezz’ora, anche se Chrome spegne l’estensione', async () => {
    const c = clockwork();
    const no = await c.open().run('ebay', c.page({ status: 429, refused: true }));
    assert.ok(no.resting && no.retryAfterMs === 30 * MIN, JSON.stringify(no));
    c.t += 10 * MIN;
    const again = await c.open().run('ebay', c.page()); // service worker riavviato: stessi dati su disco
    assert.equal(c.starts.length, 1, 'nessuna pagina aperta'); assert.equal(again.status, 429); assert.ok(again.resting);
    c.t += 21 * MIN;
    assert.equal((await c.open().run('ebay', c.page())).status, 200);
  });
  it('ogni rifiuto raddoppia l’attesa, fino a quattro ore; il sito può chiedere di più', async () => {
    const c = clockwork(); const pace = c.open(); const waits = [];
    for (let i = 0; i < 5; i++) { const r = await pace.run('ebay', c.page({ status: 403, refused: true })); waits.push(r.retryAfterMs / MIN); c.t += r.retryAfterMs + 1000; }
    assert.deepEqual(waits, [30, 60, 120, 240, 240]);
    assert.equal((await pace.run('ebay', c.page({ status: 429, refused: true, retryAfterMs: 300 * MIN }))).retryAfterMs, 300 * MIN);
  });
  it('nessun tetto di pagine all’ora, neanche dopo un rifiuto passato', async () => {
    const c = clockwork(); const pace = c.open(); let r;
    await pace.run('ebay', c.page({ status: 429, refused: true })); c.t += 31 * MIN;
    for (let i = 0; i < 400; i++) r = await pace.run('ebay', c.page({ status: 200 }, 10));
    assert.equal(r.status, 200); assert.equal(c.starts.length, 401);
  });
  it('gli annunci partono distanziati anche se quelli prima sono ancora aperti; un solo rifiuto per tutti', async () => {
    const c = clockwork(); const pace = c.open(); const open = [];
    const slow = (answer) => () => new Promise((done) => { c.starts.push(c.t); open.push(() => done(answer)); });
    const all = [1, 2, 3].map(() => pace.run('ebay', slow({ status: 403, refused: true }), { gapMs: 3000, parallel: true }));
    for (let i = 0; i < 200 && open.length < 3; i++) await new Promise((res) => setTimeout(res, 5));
    assert.equal(open.length, 3, 'tre schede aperte insieme');
    assert.deepEqual(c.starts.map((t) => t - c.starts[0]), [0, 3000, 6000]);
    open.forEach((f) => f());
    const r = await Promise.all(all);
    assert.ok(r.every((x) => x.resting && x.retryAfterMs <= 30 * MIN), JSON.stringify(r));
    assert.equal(c.data[PACE].ebay.refusals, 1);
  });
  it('orologio tornato indietro o pagina fallita: non si blocca', async () => {
    const c = clockwork(); const pace = c.open();
    await pace.run('ebay', c.page()); c.t -= 600 * MIN; const t = c.t;
    await pace.run('ebay', c.page(), { gapMs: 8000 });
    assert.ok(c.starts[1] - t <= 8000);
    await assert.rejects(pace.run('ebay', async () => { throw new Error('rotta'); }), /rotta/);
    assert.equal((await pace.run('ebay', c.page())).status, 200);
    assert.ok(c.data[PACE].ebay);
  });
});

// Un Chrome finto: una scheda che mostra un negozio di pagine numerate.
function browser({ pages, signedIn = true, refuseAt = 0 }) {
  const b = { log: [], windows: 0, closed: 0, opened: [], session: {}, at: 0, url: '' };
  const listing = (n) => ({ items: pages[n - 1].map((k) => ({ externalId: id(k), title: `Oggetto ${k}` })), total: pages.flat().length, hasNext: n < pages.length, otherSellers: 0 });
  const go = (n) => { b.at = n; b.born = (b.born || 0) + 1; b.status = refuseAt && n >= refuseAt ? 429 : 200; };
  b.chrome = {
    storage: { session: { get: async (k) => ({ [k]: b.session[k] }), set: async (x) => Object.assign(b.session, x), remove: async (k) => { delete b.session[k]; } } },
    windows: { create: async (o) => { b.windows++; b.opened.push(o); return { id: 7, tabs: [{ id: 70 }] }; }, remove: async () => { b.closed++; } },
    tabs: {
      get: async () => ({}), query: async () => [{ id: 70 }],
      create: async () => { b.tabs = (b.tabs || 0) + 1; return { id: 100 + b.tabs }; }, remove: async () => { b.tabsClosed = (b.tabsClosed || 0) + 1; },
      sendMessage: async (_, m) => {
        if (m.type === 'ebayListPhotos') return { status: 200, photos: Object.fromEntries(m.ids.map((x) => [x, ['https://i.ebayimg.com/images/g/ALTRA/s-l500.jpg']])) };
        if (!b.born) return null;
        const ok = b.status === 200; const list = ok ? listing(b.at) : { items: [], total: null, hasNext: false, otherSellers: 0 };
        return { url: `https://www.ebay.it/sch/i.html?_pgn=${b.at}`, born: b.born, status: b.status, loaded: true, signedIn, page: b.at, empty: false, list, html: '' };
      },
    },
  };
  b.navigate = async (_, url) => { const n = Number(new URL(url).searchParams.get('_pgn')) || 1; b.log.push(`apre ${n}`); if (b.stuck === 'muta') throw new Error('tempo scaduto'); go(n); if (b.stuck === 'lenta') throw new Error('tempo scaduto'); };
  const c = clockwork();
  b.reader = createEbayReader({ chrome: b.chrome, pace: c.open(), navigate: b.navigate, snapshot: async () => ({ url: 'https://www.ebay.it/itm/1', status: 200, html: '<html></html>', signedIn }) });
  b.read = (page) => b.reader.listPage({ url: `https://www.ebay.it/sch/i.html?_ssn=venditore_finto&_pgn=${page}`, page, ...WHO });
  return b;
}

describe('eBay: la finestra di DuoFind', (it) => {
  it('l’elenco in una scheda sola, una pagina dopo l’altra, senza rubare lo schermo', async () => {
    const b = browser({ pages: [[1, 2], [3, 4], [5]] });
    const r = [await b.read(1), await b.read(2), await b.read(3)];
    assert.deepEqual(b.log, ['apre 1', 'apre 2', 'apre 3']); assert.equal(b.windows, 1);
    assert.deepEqual(r.map((x) => x.list.items.length), [2, 2, 1]); assert.equal(r[0].list.items[0].more.length, 1);
    assert.ok(!b.opened[0].incognito && b.opened[0].state === 'minimized' && !b.opened[0].focused);
    assert.equal(await b.reader.close(), 1); assert.equal(b.closed, 1);
  });
  it('pagina lenta: vale se l’elenco c’è; se non arriva niente non riusa quella di prima', async () => {
    const b = browser({ pages: [[1, 2]] }); await b.read(1);
    b.stuck = 'lenta'; assert.equal((await b.read(1)).list.items.length, 2);
    b.stuck = 'muta'; const real = Date.now; let skew = 0; Date.now = () => real() + skew;
    const timer = setInterval(() => { skew += 15000; }, 100); // l'attesa vera è di 30 secondi
    try { const r = await b.read(1); assert.ok(!r.list && r.status === 0 && r.error); } finally { clearInterval(timer); Date.now = real; }
  });
  it('al rifiuto si ferma: la pagina dopo non viene nemmeno chiesta', async () => {
    const b = browser({ pages: [[1], [2], [3]], refuseAt: 2 });
    await b.read(1);
    const r = await b.read(2); const steps = b.log.length;
    assert.equal(r.status, 429); assert.ok(r.resting && r.retryAfterMs >= 30 * MIN);
    assert.ok((await b.read(3)).resting); assert.equal(b.log.length, steps);
  });
  it('con l’account aperto legge lo stesso; ogni annuncio ha la sua scheda, poi chiusa', async () => {
    const b = browser({ pages: [[1]], signedIn: true });
    assert.equal((await b.read(1)).list.items.length, 1);
    const both = await Promise.all([1, 2].map((n) => b.reader.page(`https://www.ebay.it/itm/${n}`)));
    assert.ok(both.every((r) => r.status === 200 && !r.account), JSON.stringify(both));
    assert.equal(b.windows, 1); assert.equal(b.tabs, 2); assert.equal(b.tabsClosed, 2);
  });
  it('senza accesso non legge né elenco né annunci, e lo dice senza mettersi in pausa', async () => {
    const b = browser({ pages: [[1]], signedIn: false });
    const list = await b.read(1); const item = await b.reader.page('https://www.ebay.it/itm/1');
    for (const r of [list, item]) assert.ok(r.signedOut && !r.resting && /fai l’accesso/.test(r.error), JSON.stringify(r));
  });
  it('le altre foto si chiedono solo per gli annunci che non le hanno già', async () => {
    const b = browser({ pages: [[1, 2]] });
    const at = (needPhotos) => b.reader.listPage({ url: 'https://www.ebay.it/sch/i.html?_ssn=venditore_finto&_pgn=1', page: 1, needPhotos, ...WHO });
    const asked = []; const send = b.chrome.tabs.sendMessage;
    b.chrome.tabs.sendMessage = (t, m) => { if (m.type === 'ebayListPhotos') asked.push(m.ids); return send(t, m); };
    assert.equal((await at(async () => [])).list.items.length, 2);
    assert.equal(asked.length, 0, 'li ha già: nessuna richiesta');
    const r = await at(async (ids) => ids.slice(1));
    assert.deepEqual(asked, [[id(2)]]); assert.ok(!r.list.items[0].more && r.list.items[1].more.length === 1);
  });
  it('riconosce chi non ha fatto l’accesso dall’intestazione', () => {
    const at = (h) => globalThis.DuoFindEbayList.signedIn(new DOMParser().parseFromString(h, 'text/html'));
    assert.equal(at('<header id="gh"><span class="gh-identity">Ciao! <a href="https://signin.ebay.it/ws/eBayISAPI.dll?SignIn&ru=x">Accedi</a> o <a href="https://signup.ebay.it/pa/crte">registrati</a></span></header>'), false);
    assert.equal(at('<header id="gh"><span class="gh-identity">Ciao Nome! <a href="https://signin.ebay.it/signin/security">Sicurezza</a></span></header>'), true);
    assert.equal(at('<header id="gh"><span class="gh-identity"><button>Ciao Nome!</button><a href="https://signin.ebay.it/ws/eBayISAPI.dll?SignIn&lgout=1">Esci</a></span></header>'), true);
    assert.equal(at('<p>pagina senza intestazione</p>'), null);
  });
});

// Un negozio le cui pagine contengono gli annunci indicati; `later`: come sono alla seconda lettura.
function shop(pages, { later = {}, total = null, more = 3 } = {}) {
  const s = { calls: [] };
  s.request = async (type, p) => {
    if (type !== 'sellerPage') return {};
    const again = s.calls.includes(p.page); s.calls.push(p.page);
    const ids = (again && later[p.page]) || pages[p.page - 1];
    return { status: 200, finalUrl: '', list: { total: total ?? new Set(pages.flat()).size, hasNext: p.page < pages.length, otherSellers: 0, items: ids.map((n) => ({ externalId: id(n), title: `Oggetto ${n}`, price: 'EUR 5,00', condition: 'Usato', url: `https://www.ebay.it/itm/${id(n)}`, image: `https://i.ebayimg.com/images/g/P${n}/s-l500.jpg`, more: Array.from({ length: more }, (_, k) => `https://i.ebayimg.com/images/g/P${n}x${k}/s-l500.jpg`) })) } };
  };
  return s;
}
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
let seq = 0;
async function fresh() { const name = `duofind-test-reader-${++seq}`; await deleteDatabase(name); useDatabase(name); }
const SET = () => mergeSettings({ profiles: { ebay: 'venditore_finto', skip: { vinted: true } } });
const state = async (n) => (await repo.getListing(`ebay:${id(n)}`))?.availability?.state;

describe('eBay: l’elenco per intero, anche se gli annunci si spostano', (it) => {
  it('un annuncio ripetuto ne ha fatto saltare un altro: rilegge la pagina prima e lo trova', async () => {
    const s = shop([[1, 2, 3, 4], [4, 5, 6, 7], [8, 9]], { later: { 1: [1, 2, 3, 99] }, total: 10 });
    const r = await readEbayProfile(WHO, { request: s.request, sleep: noSleep, exact: true });
    assert.deepEqual(s.calls, [1, 2, 3, 1]); assert.equal(r.items.length, 10); assert.ok(r.complete); assert.equal(r.doubts, 0);
  });
  it('se non lo ritrova lo dice; senza ripetuti non rilegge niente', async () => {
    const s = shop([[1, 2, 3, 4], [4, 5, 6, 7]]);
    const r = await readEbayProfile(WHO, { request: s.request, sleep: noSleep, exact: true });
    assert.deepEqual(s.calls, [1, 2, 1]); assert.equal(r.doubts, 1); assert.ok(r.complete);
    const t = shop([[1, 2], [3, 4]]);
    assert.equal((await readEbayProfile(WHO, { request: t.request, sleep: noSleep, exact: true })).doubts, 0); assert.deepEqual(t.calls, [1, 2]);
    const low = shop([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], { total: 11 });
    assert.equal((await readEbayProfile(WHO, { request: low.request, sleep: noSleep, exact: true })).doubts, 1, 'eBay ne conta uno in più');
  });
  it('elenco con dubbi: chi manca diventa «Forse venduto» solo alla seconda lettura', async () => {
    await fresh();
    await syncProfiles({ settings: SET(), request: shop([[1, 2, 3, 4], [5, 6, 50, 51]]).request, sleep: noSleep });
    const unsure = () => shop([[1, 2, 3, 4], [4, 5, 6]]).request;
    const a = await syncProfiles({ settings: SET(), request: unsure(), sleep: noSleep });
    assert.equal(a.missing.length, 0); assert.equal(a.platforms.ebay.unsure, 2); assert.equal(await state(50), 'active');
    // Il 51 ricompare: il conto riparte. Il 50 manca ancora: adesso è sparito.
    await syncProfiles({ settings: SET(), request: shop([[1, 2, 3, 4], [4, 5, 6, 51]]).request, sleep: noSleep });
    assert.equal(await state(50), 'missing'); assert.equal(await state(51), 'active');
    const c = await syncProfiles({ settings: SET(), request: unsure(), sleep: noSleep });
    assert.equal(await state(51), 'active'); assert.equal(c.platforms.ebay.unsure, 1);
    // Elenco esatto: chi manca è sparito subito, come prima.
    await syncProfiles({ settings: SET(), request: shop([[1, 2, 3, 4], [5, 6]]).request, sleep: noSleep });
    assert.equal(await state(51), 'missing');
  });
});

describe('eBay: lettura veloce delle novità', (it) => {
  const old = span(100, 220);
  const split = (list, n = 40) => Array.from({ length: Math.ceil(list.length / n) }, (_, k) => list.slice(k * n, (k + 1) * n));
  it('dopo una lettura intera recente guarda solo la prima pagina; i numeri restano giusti', async () => {
    await fresh();
    const first = shop(split(old)); await syncProfiles({ settings: SET(), request: first.request, sleep: noSleep, quickHours: 20 });
    assert.equal(first.calls.length, 4, 'la prima volta legge tutto');
    const whole = (await repo.getMeta('lastCompleteRead')).ebay;
    const rows = []; const s = shop(split([1, 2, 3, ...old.slice(5)])); // 3 nuovi, 5 spariti
    const r = await syncProfiles({ settings: SET(), request: s.request, sleep: noSleep, quickHours: 20, onProgress: (p) => rows.push(p.profiles?.[0]?.state) });
    assert.deepEqual(s.calls, [1]); assert.equal(await state(1), 'active');
    assert.equal(r.platforms.ebay.added, 3); assert.equal(r.platforms.ebay.found, old.length + 3); assert.ok(r.platforms.ebay.complete);
    assert.equal(r.missing.length, 0, 'non può dire chi è sparito'); assert.ok(!rows.includes('partial')); assert.equal(rows.at(-1), 'done');
    assert.equal((await repo.getMeta('lastCompleteRead')).ebay, whole, 'non vale come lettura intera');
  });
  it('tante novità: continua finché trova annunci noti; passate le ore, o con un altro account, legge tutto', async () => {
    await fresh();
    await syncProfiles({ settings: SET(), request: shop(split(old)).request, sleep: noSleep });
    const s = shop(split([...span(1, 55), ...old])); await syncProfiles({ settings: SET(), request: s.request, sleep: noSleep, quickHours: 1 });
    assert.deepEqual(s.calls, [1, 2]);
    const other = shop(split(old)); await syncProfiles({ settings: mergeSettings({ profiles: { ebay: 'altro_finto', skip: { vinted: true } } }), request: other.request, sleep: noSleep, quickHours: 20 });
    assert.equal(other.calls.length, 4);
    await repo.setMeta('lastCompleteRead', { ebay: new Date(Date.now() - 21 * 3600e3).toISOString() });
    const t = shop(split(old)); await syncProfiles({ settings: SET(), request: t.request, sleep: noSleep, quickHours: 20 });
    assert.equal(t.calls.length, 4);
  });
});

describe('eBay: foto dall’elenco', (it) => {
  it('fino a quattro per annuncio, senza aprirlo; prima di pubblicarlo si guarda se ce ne sono altre', async () => {
    await fresh();
    await syncProfiles({ settings: SET(), request: shop([[1]]).request, sleep: noSleep });
    const l = await repo.getListing(`ebay:${id(1)}`);
    assert.equal(l.photos.length, 4); assert.ok(!needsPhotoVisit(l)); assert.ok(maybeCutPhotos(l));
    assert.ok(!maybeCutPhotos({ ...l, galleryReadAt: 'x' }));
    await fresh();
    await syncProfiles({ settings: SET(), request: shop([[2]], { more: 0 }).request, sleep: noSleep });
    const one = await repo.getListing(`ebay:${id(2)}`);
    assert.equal(one.photos.length, 1); assert.ok(!needsPhotoVisit(one), 'ne ha una sola: niente da aprire'); assert.ok(!maybeCutPhotos(one));
  });
  it('chi aveva il passo lento torna a 3 secondi e a molte schede, una volta sola', () => {
    const m = mergeSettings({ statusCheck: { delaySec: { ebay: 8, vinted: 4 }, paceVersion: 2 } });
    assert.equal(m.statusCheck.delaySec.ebay, 3); assert.equal(m.statusCheck.ebayTabs, 30);
    m.statusCheck.delaySec.ebay = 6; m.statusCheck.ebayTabs = 5;
    const again = mergeSettings(m).statusCheck;
    assert.deepEqual([again.delaySec.ebay, again.ebayTabs], [6, 5], 'scelti dall’utente');
  });
  it('legge ancora le pagine arrivate come HTML', async () => {
    const r = await readEbayProfile(WHO, { request: async () => ({ status: 200, finalUrl: '', html: ebaySellerPage([{ id: id(1), title: 'Uno' }]) }), sleep: noSleep });
    assert.equal(r.items.length, 1); assert.ok(r.complete);
  });
});
