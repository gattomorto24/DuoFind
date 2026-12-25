// Lettura del profilo eBay a pezzi: ripresa da dove era arrivata, e rapporto
// ufficiale di Seller Hub al posto delle pagine. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { ebaySellerPage } from '../lib/listing-pages.js';
import { applyEbayReport, isActiveReport, readEbayProfile, reportProblem, syncProfiles } from '../../app/js/services/profile-sync.js';
import { EBAY_READING, nextTry } from '../../app/js/services/ebay-reading.js';
import { inventoryUpdateDue, resumeDue, startUpdate } from '../../app/js/services/auto-update.js';
import { readsSlowly } from '../../app/js/services/status-check.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

const noSleep = async () => {};
const WHO = { user: 'venditore_finto', domain: 'ebay.it' };
const SET = (extra = {}) => mergeSettings({ profiles: { ebay: 'venditore_finto', skip: { vinted: true } }, photos: { collect: false, archive: false }, ...extra });
const id = (n) => String(300000000000 + n);
const L = (n, extra = {}) => ({ id: `ebay:${id(n)}`, platform: 'ebay', externalId: id(n), url: `https://www.ebay.it/itm/${id(n)}`, title: `Annuncio ${n}`, price: 1000, photos: [], ...extra });
const denied = { status: 403, html: '<html><title>Error Page | eBay</title></html>', finalUrl: '' };
const slow = { status: 429, html: '', finalUrl: '', retryAfterMs: 0 };

// Un profilo di 5 pagine da 2 inserzioni; eBay ne concede `quota`, poi rifiuta.
function shop({ quota = 99, refuse = denied, pages = 5 } = {}) {
  const s = { calls: [], quota };
  s.request = async (type, p) => {
    if (type !== 'sellerPage') return { ok: true };
    s.calls.push(p.page);
    if (s.quota-- <= 0) return refuse;
    return { status: 200, finalUrl: '', html: ebaySellerPage([1, 2].map((k) => ({ id: id(p.page * 10 + k), title: `Oggetto ${p.page}-${k}` })), { total: pages * 2, next: p.page < pages }) };
  };
  return s;
}
let n = 0;
async function fresh() { const name = `duofind-test-resume-${++n}`; await deleteDatabase(name); useDatabase(name); }

describe('eBay: la lettura del profilo riprende da dove era arrivata', (it) => {
  it('eBay concede poche pagine per volta: ogni ripresa avanza, senza ripartire da pagina 1', async () => {
    await fresh();
    await repo.upsertListings([L(900)]);
    await repo.setAvailability([[`ebay:${id(900)}`, { state: 'active', checkedAt: new Date().toISOString(), method: 'profile' }]], { notify: false });
    const settings = SET({ statusCheck: { ebayTabs: 1 } });
    const s = shop({ quota: 2 });
    const a = await syncProfiles({ settings, request: s.request, sleep: noSleep });
    assert.deepEqual(s.calls, [1, 2, 3, 3], 'una sola attesa, poi si ferma');
    assert.ok(!a.platforms.ebay.complete); assert.equal(a.missing.length, 0, 'lettura parziale: nessuno sparito');
    assert.equal(a.platforms.ebay.found, 4, 'quello che ha letto è già in archivio');
    assert.ok(/HTTP 403.*4 inserzioni su 10.*riprendo da solo verso le \d\d:\d\d/.test(a.stops.ebay), a.stops.ebay);
    assert.ok(await readsSlowly('ebay'), 'la prossima va più piano');
    s.calls.length = 0; s.quota = 2;
    await syncProfiles({ settings, request: s.request, sleep: noSleep });
    assert.deepEqual(s.calls, [2, 3, 4, 4], 'rilegge solo l’ultima pagina, poi va avanti');
    s.calls.length = 0; s.quota = 99;
    const c = await syncProfiles({ settings, request: s.request, sleep: noSleep });
    assert.deepEqual(s.calls, [3, 4, 5]);
    assert.ok(c.platforms.ebay.complete); assert.equal(c.platforms.ebay.found, 10);
    assert.deepEqual(c.missing.map((l) => l.externalId), [id(900)], 'adesso l’elenco è intero: si vede chi manca');
    assert.deepEqual(await repo.getMeta(EBAY_READING), {}, 'niente da riprendere');
  });

  it('anche con «troppe richieste» (429); se non avanza aspetta sempre di più', async () => {
    await fresh();
    const s = shop({ quota: 0, refuse: slow });
    const settings = SET();
    const waits = [];
    for (let i = 0; i < 3; i++) {
      await syncProfiles({ settings, request: s.request, sleep: noSleep });
      const [r] = Object.values(await repo.getMeta(EBAY_READING));
      waits.push(Math.round((Date.parse(r.retryAt) - Date.now()) / 60e3));
    }
    assert.deepEqual(waits, [30, 60, 120]);
    assert.equal(nextTry(9, false).tries, 10);
    assert.equal(Math.round((Date.parse(nextTry(9, false).retryAt) - Date.now()) / 60e3), 240, 'mai più di quattro ore');
    assert.equal(nextTry(3, true).tries, 1, 'se avanza si torna all’attesa breve');
  });

  it('una verifica da completare o «Ferma» non fanno ripartire niente da soli, ma il punto resta', async () => {
    await fresh();
    const s = shop({ quota: 2, refuse: { status: 200, html: '<html></html>', finalUrl: 'https://www.ebay.it/splashui/challenge?x=1' } });
    const r = await syncProfiles({ settings: SET({ statusCheck: { ebayTabs: 1 } }), request: s.request, sleep: noSleep });
    assert.ok(/non la aggira/.test(r.stops.ebay));
    const [saved] = Object.values(await repo.getMeta(EBAY_READING));
    assert.equal(saved.retryAt, null); assert.equal(saved.page, 2); assert.equal(saved.items.length, 4);
    // «Ferma» durante l'attesa.
    await fresh();
    const t = shop({ quota: 1 }); const ctl = {};
    const f = await syncProfiles({ settings: SET(), request: t.request, ctl, sleep: async (ms) => { if (ms === 20000) ctl.stopped = true; } });
    assert.ok(!f.stops.ebay, f.stops.ebay);
    assert.equal(Object.values(await repo.getMeta(EBAY_READING))[0].retryAt, null);
  });

  it('una lettura a metà più vecchia di un giorno si butta', async () => {
    await fresh();
    await repo.setMeta(EBAY_READING, { 'ebay:venditore_finto': { startedAt: new Date(Date.now() - 25 * 3600e3).toISOString(), page: 4, total: 10, items: [{ externalId: id(777), state: 'active', images: [] }], tries: 1, retryAt: null } });
    const s = shop();
    const r = await syncProfiles({ settings: SET({ statusCheck: { ebayTabs: 1 } }), request: s.request, sleep: noSleep });
    assert.equal(s.calls[0], 1); assert.equal(r.platforms.ebay.found, 10);
  });

  it('le pagine già arrivate insieme a quella rifiutata non si chiedono due volte', async () => {
    const calls = []; let first = true;
    const request = async (type, p) => {
      calls.push(p.page);
      if (p.page === 2 && first) { first = false; await new Promise((r) => setTimeout(r, 15)); return slow; }
      return { status: 200, finalUrl: '', html: ebaySellerPage([{ id: id(p.page), title: `Oggetto ${p.page}` }], { total: 960, next: p.page < 4 }) };
    };
    const r = await readEbayProfile(WHO, { request, sleep: noSleep, parallel: 30 });
    assert.equal(r.items.length, 4);
    assert.deepEqual(calls.sort(), [1, 2, 2, 3, 4]);
  });

  it('il giro automatico riprende all’ora prevista e solo da eBay', async () => {
    await fresh();
    const now = Date.now(); const ago = (min) => new Date(now - min * 60e3).toISOString();
    const settings = SET({ profiles: { ebay: 'venditore_finto', vinted: '7000001' }, statusCheck: { ebayTabs: 1 } });
    const last = { at: ago(40), interrupted: true, resumeAt: ago(5) };
    assert.ok(resumeDue(last, now));
    assert.ok(inventoryUpdateDue({ settings, lastUpdate: last, lastAttempt: ago(40), now }), 'senza aspettare il giorno dopo');
    assert.ok(!inventoryUpdateDue({ settings, lastUpdate: { ...last, resumeAt: new Date(now + 60e3).toISOString() }, lastAttempt: ago(40), now }), 'prima dell’ora no');
    assert.ok(!inventoryUpdateDue({ settings, lastUpdate: last, lastAttempt: ago(3), now }), 'mai due tentativi di fila');
    await repo.setMeta('lastProfileSync', { at: ago(40), platforms: { vinted: { found: 7 } }, stops: { ebay: 'fermo' }, interrupted: true });
    await repo.setMeta('lastUpdate', last);
    const s = shop(); const types = new Set();
    const sum = await startUpdate({ settings, request: async (type, p) => { types.add(type); return s.request(type, p); }, sleep: noSleep }).done;
    assert.deepEqual(sum.stops, {}); assert.ok(!types.has('vintedProfilePage'));
    const sync = await repo.getMeta('lastProfileSync');
    assert.equal(sync.at, ago(40)); assert.equal(sync.platforms.vinted.found, 7); assert.equal(sync.platforms.ebay.found, 10);
    assert.deepEqual(sync.stops, {});
    assert.equal((await repo.getMeta('lastUpdate')).resumeAt, null);
  });

  it('dopo un rifiuto l’aggiornamento segna quando riprendere', async () => {
    await fresh();
    const s = shop({ quota: 1 });
    await startUpdate({ settings: SET(), manual: true, request: s.request, sleep: noSleep }).done;
    const u = await repo.getMeta('lastUpdate');
    assert.ok(u.interrupted && Date.parse(u.resumeAt) > Date.now() + 25 * 60e3, JSON.stringify(u));
  });
});

describe('eBay: il rapporto di Seller Hub vale come lettura completa', (it) => {
  const H = ['Item number', 'Title', 'Available quantity', 'Current price', 'Start date'];
  it('riconosce il rapporto delle inserzioni attive, non quello degli ordini', () => {
    assert.ok(isActiveReport(H)); assert.ok(isActiveReport(['Numero oggetto', 'Titolo', 'Quantità disponibile']));
    assert.ok(!isActiveReport(['Item number', 'Order number', 'Available quantity'])); assert.ok(!isActiveReport(['Titolo', 'Prezzo']));
  });
  it('non si fida di file vecchi, di un altro account o con più profili', () => {
    const active = Array.from({ length: 12 }, (_, i) => L(i, { availability: { state: 'active' } }));
    const base = { ids: active.map((l) => l.id), listings: active, settings: SET(), fileAt: Date.now() };
    assert.equal(reportProblem(base), null);
    assert.ok(/più di un giorno/.test(reportProblem({ ...base, fileAt: Date.now() - 30 * 3600e3 })));
    assert.ok(/altro account/.test(reportProblem({ ...base, ids: [active[0].id] })));
    assert.ok(/più profili/.test(reportProblem({ ...base, settings: SET({ profiles: { ebay: 'uno\ndue' } }) })));
    assert.ok(/Collega/.test(reportProblem({ ...base, settings: SET({ profiles: { ebay: '' } }) })));
  });
  it('aggiorna in vendita e spariti e toglie il fermo di eBay', async () => {
    await fresh();
    const seenAt = new Date(Date.now() - 48 * 3600e3).toISOString();
    await repo.upsertListings([L(1), L(2)]);
    await repo.setAvailability([1, 2].map((k) => [`ebay:${id(k)}`, { state: 'active', checkedAt: seenAt, method: 'profile' }]), { notify: false });
    const before = await repo.getAllListings();
    await repo.setMeta(EBAY_READING, { 'ebay:venditore_finto': { startedAt: new Date().toISOString(), page: 2, items: [], retryAt: new Date().toISOString() } });
    await repo.setMeta('lastUpdate', { at: seenAt, stops: { ebay: 'fermo' }, interrupted: true, resumeAt: seenAt });
    await repo.upsertListings([L(1), L(3)]); // l'importazione del file
    const r = await applyEbayReport({ ids: [`ebay:${id(1)}`, `ebay:${id(3)}`], listings: before, settings: SET() });
    assert.deepEqual(r, { active: 2, missing: 1 });
    assert.equal((await repo.getListing(`ebay:${id(2)}`)).availability.state, 'missing');
    const added = await repo.getListing(`ebay:${id(3)}`);
    assert.equal(added.availability.state, 'active'); assert.equal(added.owner, 'ebay:venditore_finto');
    const u = await repo.getMeta('lastUpdate'); assert.ok(!u.interrupted && !u.resumeAt && !u.stops.ebay);
    assert.deepEqual(await repo.getMeta(EBAY_READING), {});
    assert.ok((await repo.getMeta('lastCompleteRead')).ebay); assert.equal((await repo.getMeta('lastProfileSync')).platforms.ebay.added, 1);
  });
});
