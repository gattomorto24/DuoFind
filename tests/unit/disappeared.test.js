// «Verifiche»: annunci spariti e annunci rinnovati con un altro link. Solo dati
// sintetici: foto disegnate, titoli inventati.
import { describe, assert } from '../lib/harness.js';
import { mulberry32, productLook, shotOf, renderPhoto, toJpeg, variant } from '../lib/synth.js';
import { imageFeaturesFromBlob } from '../../app/js/engine/image-features.js';
import { runMatching } from '../../app/js/engine/matcher.js';
import { mergeSettings, pairKey } from '../../app/js/engine/defaults.js';
import { goneInfo, disappeared, confirmRenewal, rejectRenewal } from '../../app/js/services/disappeared.js';
import { slim, matchInput, saveMatchResult, analysisDue, analysisSignature } from '../../app/js/services/analysis.js';
import { syncProfiles } from '../../app/js/services/profile-sync.js';
import { state, loadState, derive } from '../../app/js/services/state.js';
import { renderChecks, checksHomeCard } from '../../app/js/ui/views/checks.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { ebaySellerPage } from '../lib/listing-pages.js';

const S = mergeSettings({});
const DAY = 86400000;
const NOW = Date.now();
const ago = (d) => new Date(NOW - d * DAY).toISOString();
const hashOf = async (blob) => (await imageFeaturesFromBlob(blob, { thumb: false })).hashes;

const A = (id, title, { h = null, state: st = 'active', created = 60, since = 0, ...extra } = {}) => ({
  id, platform: id.split(':')[0], externalId: id.split(':')[1], title, price: 2000, currency: 'EUR', createdAt: ago(created),
  photos: h ? [{ url: 'u', h }] : [], hashStatus: 'done', availability: { state: st, since: ago(since), checkedAt: ago(since) }, ...extra,
});

/** Come l'app: abbinamenti di prima, confronto, esito salvato sugli annunci. */
function analyze(listings, before = [], decisions = []) {
  const extra = goneInfo(listings, before, S.thresholds);
  return runMatching(listings.map((l) => ({ ...slim(l), ...extra(l) })), S, decisions);
}
const matchBefore = (listings) => runMatching(listings.map(slim), S).matches;
const renewalFor = (r, id) => r.renewals.find((x) => x.oldId === id);

describe('Annunci rinnovati: conta l\'oggetto, non il link', async (it) => {
  const r = mulberry32(31);
  const look = (kind) => renderPhoto(productLook(r, { kind }), shotOf(r, 0));
  const shoe = look('shoe'); const bag = look('bag'); const shirt = look('tshirt');
  const [hShoe, hShoeV, hShoe2, hBag, hShirt] = await Promise.all([
    toJpeg(shoe, 0.9), variant(shoe, { scale: 0.7, quality: 0.6 }), variant(shoe, { scale: 0.8, quality: 0.7 }), toJpeg(bag, 0.9), toJpeg(shirt, 0.9),
  ].map(async (b) => hashOf(await b)));
  const TITLE = 'Scarpe running Nike Pegasus blu usate poco';
  const old = (extra = {}) => A('ebay:1', TITLE, { h: hShoe, ...extra });
  const gone = old({ state: 'missing' });
  const V = A('vinted:1', 'Nike Pegasus scarpe running blu', { h: hShoeV });
  const others = [A('ebay:8', 'Borsa a tracolla Furla in pelle', { h: hBag }), A('vinted:8', 'Maglietta Champion bianca', { h: hShirt })];
  const before = matchBefore([old(), V, ...others]);

  it('stesse foto e stesso titolo con un altro link: è rinnovato, e il doppio Vinted passa a lui', () => {
    assert.ok(before.some((m) => m.id === pairKey('ebay:1', 'vinted:1') && m.score >= 80), 'prima erano collegati');
    const next = A('ebay:2', TITLE, { h: hShoe2, created: 0 });
    const res = analyze([gone, next, V, ...others], before);
    const x = renewalFor(res, 'ebay:1');
    assert.ok(x?.sure, JSON.stringify(res.renewals));
    assert.equal(x.id, 'ebay:2');
    assert.ok(res.matches.some((m) => m.id === pairKey('ebay:2', 'vinted:1') && m.score >= 80), 'collegato al nuovo');
    assert.ok(!res.matches.some((m) => m.aId === 'ebay:1'), 'il vecchio non si abbina più');
  });

  it('titolo quasi uguale (parole aggiunte): ancora rinnovato; anche se risultava venduto', () => {
    const next = A('ebay:2', `${TITLE} ottime`, { h: hShoe2, created: 1 });
    assert.ok(renewalFor(analyze([gone, next, V, ...others], before), 'ebay:1')?.sure);
    assert.ok(renewalFor(analyze([old({ state: 'removed' }), next, V], before), 'ebay:1')?.sure, 'link non più accessibile');
  });

  it('nessun annuncio simile: è sparito davvero, il collegamento con Vinted resta', () => {
    const res = analyze([gone, V, ...others], before);
    assert.equal(renewalFor(res, 'ebay:1'), undefined);
    assert.ok(res.matches.some((m) => m.id === pairKey('ebay:1', 'vinted:1')));
  });

  it('casi dubbi: titolo cambiato, foto rifatte o foto mancanti → decide l\'utente', () => {
    const why = (next) => { const x = renewalFor(analyze([gone, next, V, ...others], before), 'ebay:1'); assert.ok(x && !x.sure, `${next.title}: ${JSON.stringify(x)}`); return x.why; };
    assert.equal(why(A('ebay:2', 'Nike Pegasus da corsa', { h: hShoe2, created: 0 })), 'title');
    assert.equal(why(A('ebay:2', TITLE, { h: hBag, created: 0 })), 'photo');
    assert.equal(why(A('ebay:2', TITLE, { created: 0 })), 'nophoto');
  });

  it('stessa foto ma oggetti diversi, in vendita insieme: non è un rinnovo', () => {
    const a = A('ebay:21', 'Matita Faber Castell gradazione 2B', { h: hBag, state: 'missing' });
    const b = A('ebay:22', 'Matita Faber Castell gradazione 4B', { h: hBag });
    assert.equal(analyze([a, b, V]).renewals.length, 0, 'numeri diversi nel titolo');
    const c = A('ebay:23', 'Carta Pokemon Pikachu rara holo italiana', { h: hShirt, state: 'missing' });
    const d = A('ebay:24', 'Carta Pokemon Charizard rara holo italiana', { h: hShirt });
    assert.equal(analyze([c, d, V]).renewals.length, 0, 'nome diverso nel titolo');
  });

  it('due pezzi uguali, ognuno col suo doppio: se ne sparisce uno, l\'altro non lo copre', () => {
    const e2 = A('ebay:2', TITLE, { h: hShoe2 }); const v2 = A('vinted:2', V.title, { h: hShoeV });
    const pairs = [{ aId: 'ebay:1', bId: 'vinted:1', score: 90, status: 'auto' }, { aId: 'ebay:2', bId: 'vinted:2', score: 90, status: 'auto' }];
    const x = renewalFor(analyze([gone, e2, V, v2], pairs), 'ebay:1');
    assert.ok(x && !x.sure);
    assert.equal(x.why, 'copy');
  });

  it('un annuncio nuovo vale per un solo oggetto sparito', () => {
    const g2 = A('ebay:3', TITLE, { h: hShoe, state: 'missing' }); const v2 = A('vinted:2', V.title, { h: hShoeV });
    const pairs = [{ aId: 'ebay:1', bId: 'vinted:1', score: 90, status: 'auto' }, { aId: 'ebay:3', bId: 'vinted:2', score: 90, status: 'auto' }];
    const res = analyze([gone, g2, A('ebay:2', TITLE, { h: hShoe2, created: 0 }), V, v2], pairs);
    assert.equal(res.renewals.filter((x) => x.sure).length, 1);
  });

  it('le decisioni prese sul vecchio annuncio valgono per il nuovo', () => {
    const next = A('ebay:2', TITLE, { h: hShoe2, created: 0 });
    const d = (decision) => [{ key: pairKey('ebay:1', 'vinted:1'), aId: 'ebay:1', bId: 'vinted:1', decision }];
    const ok = analyze([gone, next, V], before, d('confirmed'));
    assert.equal(ok.matches.find((m) => m.id === pairKey('ebay:2', 'vinted:1'))?.status, 'confirmed');
    assert.deepEqual(ok.carried.map((x) => x.key), [pairKey('ebay:2', 'vinted:1')]);
    const no = analyze([gone, next, V], [], d('rejected'));
    assert.ok(!no.matches.some((m) => m.id === pairKey('ebay:2', 'vinted:1')));
  });

  it('vale anche al contrario, per gli annunci Vinted', () => {
    const v = A('vinted:1', V.title, { h: hShoeV, state: 'missing' });
    const res = analyze([old(), v, A('vinted:5', V.title, { h: hShoeV, created: 0 })], before);
    assert.equal(renewalFor(res, 'vinted:1')?.id, 'vinted:5');
    assert.ok(res.matches.some((m) => m.id === pairKey('ebay:1', 'vinted:5')));
  });
});

describe('Verifiche: elenchi', (it) => {
  const view = (pairs = [], review = []) => {
    const matchOf = new Map(); const reviewOf = new Map();
    for (const m of pairs) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
    for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
    return { matchOf, reviewOf };
  };
  const done = { renewalAt: ago(0) };
  const M = (a, b, extra) => ({ aId: a, bId: b, score: 90, ...extra });
  const ids = (rows) => rows.map((x) => x.listing.id);

  it('ogni sparito va nel suo gruppo, e nella scheda della piattaforma dove è sparito', () => {
    const listings = [
      A('ebay:1', 'a', { state: 'missing', ...done }), A('vinted:1', 'a'),
      A('ebay:2', 'b'), A('vinted:2', 'b', { state: 'sold', ...done }),
      A('ebay:3', 'c', { state: 'missing', ...done, renewal: { id: 'ebay:4', sure: true } }), A('ebay:4', 'c', { created: 0 }), A('vinted:4', 'c'),
      A('ebay:5', 'd', { state: 'removed', ...done, renewal: { id: 'ebay:6', sure: false, why: 'title' } }), A('ebay:6', 'd2'), A('vinted:5', 'd'),
      A('ebay:7', 'e', { state: 'missing' }), A('vinted:7', 'e'),
      A('ebay:9', 'f', { state: 'ended', ...done }),
      A('ebay:10', 'g', { state: 'missing', ...done }), A('vinted:10', 'g'),
      A('ebay:11', 'h', { state: 'missing', ...done }), A('vinted:11', 'h', { state: 'missing', ...done }),
    ];
    const g = disappeared({ listings, keep: new Set(['vinted:10']), view: view([M('ebay:1', 'vinted:1'), M('ebay:2', 'vinted:2'), M('ebay:4', 'vinted:4'), M('ebay:5', 'vinted:5'), M('ebay:7', 'vinted:7'), M('ebay:10', 'vinted:10'), M('ebay:11', 'vinted:11')]) });
    assert.deepEqual(ids(g.ebay.ask), ['ebay:1']);
    assert.equal(g.ebay.ask[0].twin.id, 'vinted:1');
    assert.deepEqual(ids(g.vinted.ask), ['vinted:2'], 'viceversa: venduto su Vinted, ancora su eBay');
    assert.deepEqual(ids(g.ebay.renewed), ['ebay:3']);
    assert.deepEqual(ids(g.ebay.check), ['ebay:5']);
    assert.deepEqual(ids(g.ebay.pending), ['ebay:7'], 'mai confrontato: prima si guarda se è rinnovato');
    assert.deepEqual(ids(g.ebay.kept), ['ebay:10']);
    assert.deepEqual(ids(g.ebay.alone).sort(), ['ebay:11', 'ebay:9']);
    assert.deepEqual(ids(g.vinted.alone), ['vinted:11']);
    assert.equal(g.todo, 3);
  });

  it('rinnovato e poi sparito anche il nuovo: si parla solo del nuovo', () => {
    const listings = [A('ebay:1', 'a', { state: 'missing', ...done, renewal: { id: 'ebay:2', sure: true } }), A('ebay:2', 'a', { state: 'missing', ...done }), A('vinted:1', 'a')];
    const g = disappeared({ listings, view: view([M('ebay:2', 'vinted:1')]) });
    assert.deepEqual(ids(g.ebay.ask), ['ebay:2']);
    assert.equal(g.ebay.renewed.length, 0);
  });

  it('il doppio assomiglia a un altro annuncio ancora in vendita: prima lo si guarda', () => {
    const listings = [A('ebay:1', 'a', { state: 'missing', ...done }), A('ebay:2', 'a2'), A('vinted:1', 'a')];
    const v = view([M('ebay:1', 'vinted:1', { alt: { id: 'ebay:2', score: 84 } })]);
    assert.equal(disappeared({ listings, view: v }).ebay.check[0].candidate.id, 'ebay:2');
    listings[0].notRenewal = ['ebay:2'];
    assert.deepEqual(ids(disappeared({ listings, view: v }).ebay.ask), ['ebay:1'], 'dopo «No, è un altro»');
  });

  it('uno sparito fa rifare subito il confronto, una volta sola', () => {
    const l = [A('ebay:1', 'a'), A('vinted:1', 'a')];
    const last = { at: new Date().toISOString(), listingCount: 2, sig: analysisSignature(l) };
    assert.ok(!analysisDue(l, last));
    const g = [A('ebay:1', 'a', { state: 'missing' }), l[1]];
    assert.ok(analysisDue(g, last));
    assert.ok(!analysisDue([{ ...g[0], renewalAt: ago(0) }, l[1]], { ...last, sig: analysisSignature(g) }));
  });
});

// ---------------------------------------------------------------- Il caso reale: 100 su eBay, 20 su Vinted

describe('Verifiche: da un controllo all\'altro', async (it) => {
  const DB = 'duofind-test-disappeared';
  await deleteDatabase(DB); useDatabase(DB);
  const r = mulberry32(9);
  const WORDS = ['lampada', 'vaso', 'orologio', 'cornice', 'teiera', 'specchio', 'candeliere', 'radio', 'valigia', 'tappeto'];
  const STYLES = ['ottone', 'ceramica', 'legno', 'vetro', 'argento', 'marmo', 'rame', 'vimini', 'cristallo', 'bronzo'];
  const name = (i) => `${WORDS[i % 10]} antico in ${STYLES[Math.floor(i / 10)]} da collezione`;
  const eId = (i) => String(300000000000 + i); const vId = (i) => String(7000000 + i);
  // Foto solo per i primi, quelli usati nelle prove.
  const pics = await Promise.all(['shoe', 'bag', 'tshirt', 'jeans'].map(async (kind) => {
    const src = renderPhoto(productLook(r, { kind }), shotOf(r, 0));
    return { e: await hashOf(await toJpeg(src, 0.9)), v: await hashOf(await variant(src, { scale: 0.7, quality: 0.6 })) };
  }));
  const settings = mergeSettings({ profiles: { ebay: 'venditore_finto', vinted: 'https://www.vinted.it/member/7000001-utente_finto' } });
  await repo.saveSettings(settings);

  const read = async (ebay, vinted, stop = false) => {
    const request = async (type) => {
      if (type === 'sellerPage') return stop ? { status: 503, html: '', finalUrl: '' } : { status: 200, finalUrl: '', html: ebaySellerPage(ebay.map(([id, title]) => ({ id, title })), { total: ebay.length }) };
      return { status: 200, json: { items: vinted.map(([id, title]) => ({ id: Number(id), title, price: { amount: '12', currency_code: 'EUR' }, url: `https://www.vinted.it/items/${id}`, photos: [] })), pagination: { current_page: 1, total_pages: 1, total_entries: vinted.length } } };
    };
    return syncProfiles({ settings, request, sleep: async () => {} });
  };
  const photos = async (id, h) => repo.patchListings([[id, { photos: [{ url: `https://i.ebayimg.com/images/g/F${id.slice(-6)}/s-l500.jpg`, h }], hashStatus: 'done' }]]);
  const compare = async () => {
    const listings = await repo.getAllListings();
    await saveMatchResult(listings, runMatching(await matchInput(listings, settings), settings, await repo.getAllDecisions()), settings);
    await loadState();
    return state.view.gone;
  };
  const ebay0 = Array.from({ length: 100 }, (_, i) => [eId(i), name(i)]);
  const vinted0 = Array.from({ length: 20 }, (_, i) => [vId(i), name(i)]);

  it('ieri 100 e 20, oggi 99 e 20: chiede se togliere da Vinted quello sparito', async () => {
    await read(ebay0, vinted0);
    for (let i = 0; i < 4; i++) { await photos(`ebay:${eId(i)}`, pics[i].e); await photos(`vinted:${vId(i)}`, pics[i].v); }
    assert.equal((await compare()).todo, 0);
    for (let i = 0; i < 4; i++) assert.ok(state.view.matchOf.has(`ebay:${eId(i)}`), `coppia ${i}`);
    await read(ebay0.slice(1), vinted0);
    await loadState();
    assert.deepEqual(state.view.gone.ebay.pendingIds, [`ebay:${eId(0)}`], 'prima del confronto non dice niente');
    assert.equal(state.view.gone.todo, 0);
    const g = await compare();
    assert.deepEqual(g.ebay.ask.map((x) => [x.listing.id, x.twin.id]), [[`ebay:${eId(0)}`, `vinted:${vId(0)}`]]);
    assert.ok(g.ebay.ask[0].isNew);
    assert.equal(g.vinted.todo, 0);
    assert.equal(g.ebay.read.live, 99);
    assert.equal(g.ebay.read.prev.live, 100);
  });

  it('rimesso in vendita con un altro link: non è sparito, niente da togliere', async () => {
    await read([['399999999999', name(0)], ...ebay0.slice(1)], vinted0);
    await photos('ebay:399999999999', pics[0].v);
    const g = await compare();
    assert.equal(g.todo, 0, JSON.stringify(g.ebay.ask.concat(g.ebay.check).map((x) => x.listing.id)));
    assert.equal(g.ebay.renewed[0].candidate.id, 'ebay:399999999999');
    assert.ok(state.view.matchOf.has('ebay:399999999999'), 'il doppio Vinted è collegato al nuovo');
  });

  it('sparisce anche il nuovo: allora sì, chiede di toglierlo da Vinted', async () => {
    await read(ebay0.slice(1), vinted0);
    const g = await compare();
    assert.deepEqual(g.ebay.ask.map((x) => [x.listing.id, x.twin.id]), [['ebay:399999999999', `vinted:${vId(0)}`]]);
  });

  it('viceversa: sparito da Vinted, chiede se toglierlo da eBay', async () => {
    await read(ebay0.slice(1), vinted0.filter((_, i) => i !== 1));
    const g = await compare();
    assert.deepEqual(g.vinted.ask.map((x) => [x.listing.id, x.twin.id]), [[`vinted:${vId(1)}`, `ebay:${eId(1)}`]]);
  });

  it('lettura non riuscita: nessuno risulta sparito', async () => {
    const before = state.view.gone.todo;
    await read([], vinted0.filter((_, i) => i !== 1), true);
    assert.equal((await compare()).todo, before);
  });

  it('tornato in vendita: esce da Verifiche', async () => {
    await read(ebay0.slice(1), vinted0);
    assert.equal((await compare()).vinted.todo, 0);
    assert.equal((await repo.getListing(`vinted:${vId(1)}`)).renewalAt, null);
  });

  it('«Sì, è lo stesso» e «No, è un altro» restano anche dopo un nuovo confronto', async () => {
    await read([['388888888888', 'orologio da parete vecchio'], ...ebay0.filter((_, i) => i > 2)], vinted0.filter((_, i) => i !== 0));
    await photos('ebay:388888888888', pics[2].e);
    const old = `ebay:${eId(2)}`;
    const inCheck = (g) => g.ebay.check.some((x) => x.listing.id === old);
    assert.ok(inCheck(await compare()), 'foto uguali, titolo cambiato: chiede');
    await rejectRenewal(old, 'ebay:388888888888');
    let g = await compare();
    assert.ok(!inCheck(g) && g.ebay.ask.some((x) => x.listing.id === old));
    await repo.patchListings([[old, { notRenewal: [] }]]);
    await confirmRenewal(old, 'ebay:388888888888');
    g = await compare(); g = await compare();
    assert.ok(g.ebay.renewed.some((x) => x.listing.id === old));
    const m = state.view.matchOf.get('ebay:388888888888');
    assert.ok(m && [m.aId, m.bId].includes(`vinted:${vId(2)}`), 'il doppio passa al nuovo');
  });

  it('pagina: due schede, domanda e tasti; Home con il riquadro', () => {
    const box = document.createElement('div');
    const ctx = { checkStatus() {}, analyze() {}, autoAnalyze() {}, refresh: async () => {} };
    renderChecks(box, ctx, { tab: 'ebay' });
    assert.deepEqual([...box.querySelectorAll('[data-tab]')].map((b) => b.dataset.tab), ['ebay', 'vinted']);
    const n = state.view.gone.ebay.ask.length;
    assert.ok(n > 0);
    assert.equal(box.querySelectorAll('[data-group="ask"] .vf-row').length, n);
    assert.ok(/vuoi toglierlo anche da Vinted\?/.test(box.textContent));
    assert.equal(box.querySelectorAll('[data-removed]').length, n);
    assert.ok(/Apri Verifiche/.test(checksHomeCard()));
    renderChecks(box, ctx, { tab: 'vinted' });
    assert.equal(box.querySelector('[data-tab].on').dataset.tab, 'vinted');
    state.keep = new Set(state.view.gone.ebay.ask.map((x) => x.twin.id)); derive();
    assert.equal(state.view.gone.ebay.ask.length, 0, '«No, lascialo»');
    assert.equal(checksHomeCard(), '');
  });
});
