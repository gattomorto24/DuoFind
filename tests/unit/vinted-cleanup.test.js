// «Da cancellare su Vinted»: annunci Vinted senza un annuncio eBay in vendita.
// Solo dati sintetici.
import { describe, assert } from '../lib/harness.js';
import { vintedCleanup, ebayFreshness, vintedItemUrl, cleanupCsv, vintedLive, EBAY_GONE, cleanupFromData, lastEbayImportAt } from '../../app/js/services/vinted-cleanup.js';

const NOW = Date.parse('2026-12-08T12:00:00.000Z');
const ago = (h) => new Date(NOW - h * 3600 * 1000).toISOString();
const ANALYSIS = ago(2);

const av = (state, h = 1, extra = {}) => ({ availability: { state, checkedAt: ago(h), ...extra } });
const E = (id, extra = {}) => ({ id: `ebay:${id}`, platform: 'ebay', externalId: String(id), url: `https://www.ebay.it/itm/${id}`, title: `Oggetto eBay ${id}`, price: 1000, updatedAt: ago(5), ...extra });
const V = (id, extra = {}) => ({ id: `vinted:${id}`, platform: 'vinted', externalId: String(id), url: `https://www.vinted.it/items/${id}-oggetto-finto`, title: `Oggetto Vinted ${id}`, price: 900, updatedAt: ago(5), ...extra });
const M = (a, b, score = 0.95) => ({ aId: a, bId: b, score });

function view(accepted, review = []) {
  const matchOf = new Map(); const reviewOf = new Map();
  for (const m of accepted) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
  for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
  return { matchOf, reviewOf };
}

describe('Da cancellare su Vinted: regole', (it) => {
  const listings = [
    E(1, av('sold')), V(11, av('active')), // venduto su eBay -> da cancellare, sicuro
    E(2, av('ended')), V(12, av('active')), // terminato su eBay
    E(3, av('outofstock')), V(13), // esaurito su eBay; Vinted mai verificato: conta lo stesso
    E(4, av('active', 2)), V(14, av('active')), // eBay in vendita: resta
    E(5, av('active', 30)), V(15, av('active')), // eBay in vendita ma verificato 30 ore fa -> da riverificare
    E(6, av('sold')), V(16, av('sold')), // già venduto anche su Vinted: niente da fare
    V(17, av('active')), // nessun doppio eBay
    V(18, av('reserved')), // riservato, nessun doppio
    V(19, av('active', 1)), // aggiunto dopo l'ultima analisi
    E(7, av('active')), V(20, av('active')), // solo possibile doppio, eBay in vendita -> «forse»
    E(8, av('removed')), V(21, av('active')), // possibile doppio eBay rimosso -> da confermare
    E(9, av('active')), // solo eBay: non riguarda questa lista
    V(22, av('active')), // tenuto dall'utente
  ];
  listings.find((l) => l.id === 'vinted:19').updatedAt = ago(1);
  const v = view(
    [M('ebay:1', 'vinted:11'), M('ebay:2', 'vinted:12'), M('vinted:13', 'ebay:3'), M('ebay:4', 'vinted:14'), M('ebay:5', 'vinted:15'), M('ebay:6', 'vinted:16')],
    [M('ebay:7', 'vinted:20', 0.7), M('ebay:8', 'vinted:21', 0.68)],
  );
  const run = (fresh) => vintedCleanup({ listings, view: v, lastAnalysisAt: ANALYSIS, ebayFresh: fresh, keep: new Set(['vinted:22']), now: NOW });

  it('elenco eBay letto da poco: tutti i casi', () => {
    const r = run(true);
    const ids = (arr) => arr.map((x) => x.listing.id);
    assert.deepEqual(ids(r.items), ['vinted:11', 'vinted:12', 'vinted:13', 'vinted:17', 'vinted:18', 'vinted:21', 'vinted:19'], 'prima i sicuri, poi per motivo');
    const by = Object.fromEntries(r.items.map((x) => [x.listing.id, x]));
    assert.equal(by['vinted:11'].reason, 'ebay-sold');
    assert.equal(by['vinted:11'].ebay.id, 'ebay:1');
    assert.ok(by['vinted:11'].sure);
    assert.equal(by['vinted:12'].reason, 'ebay-closed');
    assert.equal(by['vinted:13'].reason, 'ebay-closed', 'esaurito su eBay = non più in vendita');
    assert.equal(by['vinted:17'].reason, 'not-on-ebay');
    assert.ok(by['vinted:17'].sure, 'elenco eBay completo e recente, annuncio già confrontato');
    assert.ok(by['vinted:18'].sure, 'anche un riservato va tolto');
    assert.ok(!by['vinted:19'].sure, 'non ancora confrontato');
    assert.ok(/non ancora confrontato/.test(by['vinted:19'].why));
    assert.ok(!by['vinted:21'].sure && by['vinted:21'].reason === 'ebay-closed');
    assert.equal(r.sure, 5);
    assert.deepEqual(r.maybe.map((x) => [x.listing.id, x.other.id]), [['vinted:20', 'ebay:7']]);
    assert.deepEqual(r.verify.map((l) => l.id), ['ebay:5'], 'doppio eBay verificato troppo tempo fa');
    assert.deepEqual(r.kept.map((l) => l.id), ['vinted:22']);
    assert.ok(!r.items.some((x) => x.listing.id === 'vinted:14' || x.listing.id === 'vinted:16'));
  });

  it('elenco eBay vecchio: i «non è su eBay» diventano da confermare', () => {
    const r = run(false);
    const by = Object.fromEntries(r.items.map((x) => [x.listing.id, x]));
    assert.ok(by['vinted:11'].sure, 'il venduto su eBay resta sicuro');
    assert.ok(!by['vinted:17'].sure);
    assert.ok(/non è stato letto per intero/.test(by['vinted:17'].why));
    assert.equal(r.sure, 3);
    assert.deepEqual(r.items.slice(0, 3).map((x) => x.listing.id), ['vinted:11', 'vinted:12', 'vinted:13'], 'prima i sicuri');
  });

  it('stato eBay sconosciuto o mai verificato: da riverificare, non da cancellare', () => {
    const ls = [E(1, av('unknown')), V(11, av('active')), E(2), V(12, av('active'))];
    const r = vintedCleanup({ listings: ls, view: view([M('ebay:1', 'vinted:11'), M('ebay:2', 'vinted:12')]), lastAnalysisAt: ANALYSIS, ebayFresh: true, now: NOW });
    assert.equal(r.items.length, 0);
    assert.deepEqual(r.verify.map((l) => l.id), ['ebay:1', 'ebay:2']);
  });

  it('nessuna analisi: tutto da confermare', () => {
    const r = vintedCleanup({ listings: [V(1, av('active'))], view: view([]), lastAnalysisAt: '', ebayFresh: true, now: NOW });
    assert.equal(r.items.length, 1);
    assert.ok(!r.items[0].sure);
  });

  it('stati', () => {
    assert.ok(vintedLive(V(1, av('active'))) && vintedLive(V(2)) && vintedLive(V(3, av('hidden'))));
    assert.ok(!vintedLive(V(4, av('sold'))) && !vintedLive(V(5, av('removed'))) && !vintedLive(E(6, av('active'))));
    assert.ok(EBAY_GONE.has('sold') && EBAY_GONE.has('outofstock') && !EBAY_GONE.has('active') && !EBAY_GONE.has('reserved'));
  });
});

describe('Da cancellare su Vinted: dati eBay recenti', (it) => {
  it('lettura completa del profilo o file importato', () => {
    assert.ok(ebayFreshness({ lastCompleteRead: { ebay: ago(3) }, hasEbayProfile: true, now: NOW }).fresh);
    assert.equal(ebayFreshness({ lastCompleteRead: { ebay: ago(3) }, hasEbayProfile: true, now: NOW }).via, 'profile');
    assert.ok(!ebayFreshness({ lastCompleteRead: { ebay: ago(30) }, hasEbayProfile: true, now: NOW }).fresh);
    assert.ok(!ebayFreshness({ lastCompleteRead: { ebay: ago(3) }, hasEbayProfile: false, now: NOW }).fresh, 'profilo scollegato: la vecchia lettura non vale');
    const imp = ebayFreshness({ lastCompleteRead: {}, hasEbayProfile: false, lastEbayImportAt: ago(2), now: NOW });
    assert.ok(imp.fresh && imp.via === 'import');
    const both = ebayFreshness({ lastCompleteRead: { ebay: ago(40) }, hasEbayProfile: true, lastEbayImportAt: ago(1), now: NOW });
    assert.ok(both.fresh && both.via === 'import' && both.at === ago(1));
    const none = ebayFreshness({ hasEbayProfile: false, now: NOW });
    assert.ok(!none.fresh && none.at === null && none.via === null);
  });
});

describe('Da cancellare su Vinted: calcolo dai dati dell\'archivio (riquadro dell\'estensione)', (it) => {
  it('stesse regole dell\'app, soglie e coppie rifiutate comprese', () => {
    const T = { possible: 60, probable: 80 };
    const listings = [E(1, av('sold')), V(11, av('active')), E(2, av('active')), V(12, av('active')), V(13, av('active')), E(3, av('active')), V(14, av('active'))];
    const matches = [
      { aId: 'ebay:1', bId: 'vinted:11', score: 85 }, // doppio: eBay venduto
      { aId: 'ebay:2', bId: 'vinted:12', score: 50, status: 'confirmed' }, // confermato a mano: eBay in vendita
      { aId: 'ebay:3', bId: 'vinted:13', score: 90, status: 'rejected' }, // rifiutato: non conta
      { aId: 'ebay:3', bId: 'vinted:14', score: 70 }, // solo possibile
      { aId: 'ebay:99', bId: 'vinted:13', score: 95 }, // annuncio eBay non più in archivio
    ];
    const r = cleanupFromData({ listings, matches, thresholds: T, lastAnalysisAt: ANALYSIS, lastCompleteRead: { ebay: ago(1) }, hasEbayProfile: true, keep: [], now: NOW });
    assert.deepEqual(r.items.map((x) => [x.listing.id, x.reason, x.sure]), [['vinted:11', 'ebay-sold', true], ['vinted:13', 'not-on-ebay', true]]);
    assert.deepEqual(r.maybe.map((x) => x.listing.id), ['vinted:14']);
    assert.ok(r.ebayData.fresh);
    const k = cleanupFromData({ listings, matches, thresholds: T, lastAnalysisAt: ANALYSIS, keep: ['vinted:13'], now: NOW });
    assert.deepEqual(k.items.map((x) => [x.listing.id, x.sure]), [['vinted:11', true]]);
    assert.deepEqual(k.kept.map((l) => l.id), ['vinted:13']);
  });

  it('ultimo file eBay importato', () => {
    assert.equal(lastEbayImportAt([
      { platform: 'ebay', status: 'completata', source: 'csv', date: ago(30) },
      { platform: 'ebay', status: 'completata', source: 'xlsx', date: ago(5) },
      { platform: 'ebay', status: 'completata', source: 'profilo eBay', date: ago(1) },
      { platform: 'ebay', status: 'completata', source: 'manuale', date: ago(1) },
      { platform: 'ebay', status: 'in corso', source: 'csv', date: ago(1) },
      { platform: 'vinted', status: 'completata', source: 'csv', date: ago(1) },
    ]), ago(5));
    assert.equal(lastEbayImportAt([]), null);
  });
});

describe('Da cancellare su Vinted: link ed esportazione', (it) => {
  it('link dell\'annuncio Vinted', () => {
    assert.equal(vintedItemUrl(V(123)), 'https://www.vinted.it/items/123');
    assert.equal(vintedItemUrl({ url: 'https://vinted.fr/items/456-robe?x=1' }), 'https://www.vinted.fr/items/456');
    assert.equal(vintedItemUrl({ url: '', externalId: '789' }), 'https://www.vinted.it/items/789');
    assert.equal(vintedItemUrl({ url: 'https://example.org/items/1', externalId: 'abc' }), '');
  });

  it('CSV per Excel, senza formule', () => {
    const csv = cleanupCsv([
      { listing: V(1, { title: '=SOMMA(A1)', price: 1250 }), reason: 'ebay-sold', sure: true, why: '', ebay: E(1) },
      { listing: V(2, { title: 'Giacca; blu "nuova"' }), reason: 'not-on-ebay', sure: false, why: 'Annuncio non ancora confrontato con quelli eBay', ebay: null },
    ]);
    assert.ok(csv.startsWith('﻿Titolo;Prezzo;Motivo'));
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 3);
    assert.ok(lines[1].startsWith("'=SOMMA(A1);12,50;Venduto su eBay;sì;;https://www.vinted.it/items/1;https://www.ebay.it/itm/1"), lines[1]);
    assert.ok(lines[2].startsWith('"Giacca; blu ""nuova""";9,00;Non è su eBay;da confermare;'), lines[2]);
  });
});
