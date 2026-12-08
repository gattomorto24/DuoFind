// «Da cancellare»: in vendita da una parte e non dall'altra, su Vinted e su
// eBay (dalla 2.0.1). Solo dati sintetici.
import { describe, assert } from '../lib/harness.js';
import { toDelete, toDeleteFromData, readFreshness, lastImportAt, itemUrl, toDeleteCsv, isLive, GONE } from '../../app/js/services/to-delete.js';

const NOW = Date.parse('2026-12-08T12:00:00.000Z');
const ago = (h) => new Date(NOW - h * 3600 * 1000).toISOString();

const av = (state, h = 1, extra = {}) => ({ availability: { state, checkedAt: ago(h), ...extra } });
const E = (id, extra = {}) => ({ id: `ebay:${id}`, platform: 'ebay', externalId: String(id), url: `https://www.ebay.it/itm/${id}`, title: `Oggetto eBay ${id}`, price: 1000, ...extra });
const V = (id, extra = {}) => ({ id: `vinted:${id}`, platform: 'vinted', externalId: String(id), url: `https://www.vinted.it/items/${id}-oggetto-finto`, title: `Oggetto Vinted ${id}`, price: 900, ...extra });
const M = (a, b, score = 0.95) => ({ aId: a, bId: b, score });

function view(accepted, review = []) {
  const matchOf = new Map(); const reviewOf = new Map();
  for (const m of accepted) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
  for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
  return { matchOf, reviewOf };
}

describe('Da cancellare: regole', (it) => {
  const listings = [
    E(1, av('sold')), V(11, av('active')), // venduto su eBay -> da cancellare su Vinted
    E(2, av('ended')), V(12, av('active')), // terminato su eBay -> da cancellare su Vinted
    E(3, av('missing')), V(13), // sparito dal profilo eBay (Vinted mai verificato): da cancellare su Vinted
    E(4, av('active', 2)), V(14, av('active')), // in vendita da entrambe le parti: niente
    E(5, av('active', 30)), V(15, av('active')), // eBay verificato 30 ore fa -> da riverificare
    E(6, av('sold')), V(16, av('sold')), // venduto da entrambe le parti: niente
    V(17, av('active')), // solo su Vinted: non è su eBay
    E(18, av('active')), // solo su eBay: non è su Vinted
    E(21, av('active')), V(31, av('sold')), // venduto su Vinted -> da cancellare su eBay
    E(22), V(32, av('removed', 1, { previous: 'sold' })), // venduto e poi tolto su Vinted
    E(23, av('active')), V(33, av('removed')), // sparito da Vinted senza risultare venduto
    E(25, av('active')), V(35, av('missing')), // sparito dal profilo Vinted
    E(24, av('active')), V(34, av('active', 40)), // Vinted verificato 40 ore fa -> da riverificare
    E(7, av('active')), V(20, av('active')), // solo possibile doppio, entrambi in vendita: niente
    E(8, av('removed')), V(21, av('active')), // possibile doppio eBay rimosso
    E(9, av('sold')), V(22, av('active')), // tenuto su Vinted dall'utente
  ];
  const v = view(
    [M('ebay:1', 'vinted:11'), M('ebay:2', 'vinted:12'), M('vinted:13', 'ebay:3'), M('ebay:4', 'vinted:14'), M('ebay:5', 'vinted:15'), M('ebay:6', 'vinted:16'),
      M('ebay:21', 'vinted:31'), M('vinted:32', 'ebay:22'), M('ebay:23', 'vinted:33'), M('ebay:25', 'vinted:35'), M('ebay:24', 'vinted:34'), M('ebay:9', 'vinted:22')],
    [M('ebay:7', 'vinted:20', 0.7), M('ebay:8', 'vinted:21', 0.68)],
  );
  const r = toDelete({ listings, view: v, keep: new Set(['vinted:22']), now: NOW });
  const by = Object.fromEntries(r.items.map((x) => [x.listing.id, x]));

  it('in vendita da una parte e non dall\'altra: prima Vinted, prima i doppi spariti', () => {
    assert.deepEqual(r.items.map((x) => x.listing.id), ['vinted:11', 'vinted:13', 'vinted:12', 'vinted:21', 'vinted:17', 'ebay:21', 'ebay:22', 'ebay:25', 'ebay:23', 'ebay:18']);
    assert.equal(by['vinted:11'].on, 'vinted');
    assert.equal(by['vinted:11'].reason, 'ebay-sold');
    assert.equal(by['vinted:11'].twin.id, 'ebay:1');
    assert.equal(by['vinted:11'].kind, 'gone');
    assert.ok(by['vinted:11'].sure);
    assert.equal(by['vinted:12'].reason, 'ebay-closed');
    assert.equal(by['ebay:21'].reason, 'vinted-sold');
    assert.ok(by['ebay:22'].sure && by['ebay:22'].reason === 'vinted-sold', 'venduto e poi tolto da Vinted: venduto');
    assert.equal(r.vinted, 5);
    assert.equal(r.ebay, 5);
    assert.equal(r.gone, 8);
    assert.equal(r.only, 2);
  });

  it('sparito dal profilo: «Forse venduto», il doppio va cancellato', () => {
    assert.equal(by['vinted:13'].reason, 'ebay-missing');
    assert.ok(by['vinted:13'].sure && /probabilmente venduto/.test(by['vinted:13'].why));
    assert.equal(by['ebay:25'].reason, 'vinted-missing');
    assert.equal(by['ebay:25'].twin.id, 'vinted:35');
  });

  it('solo da una parte: compaiono, con la nota', () => {
    assert.equal(by['vinted:17'].kind, 'only');
    assert.equal(by['vinted:17'].reason, 'not-on-ebay');
    assert.equal(by['vinted:17'].twin, null);
    assert.ok(!by['vinted:17'].sure && /Tieni/.test(by['vinted:17'].why));
    assert.equal(by['ebay:18'].reason, 'not-on-vinted');
    assert.ok(/Prepara da eBay/.test(by['ebay:18'].why));
  });

  it('presenti da tutte e due le parti: non compaiono', () => {
    for (const id of ['vinted:14', 'ebay:4', 'vinted:16', 'ebay:6', 'vinted:20', 'ebay:7', 'ebay:24', 'vinted:34', 'ebay:5', 'vinted:15']) {
      assert.ok(!by[id], `${id} non va cancellato`);
    }
  });

  it('da confermare: abbinamento solo possibile, o sparito da Vinted senza essere venduto', () => {
    assert.ok(!by['vinted:21'].sure && by['vinted:21'].reason === 'ebay-closed');
    assert.ok(/solo possibile/.test(by['vinted:21'].why));
    assert.ok(!by['ebay:23'].sure && by['ebay:23'].reason === 'vinted-closed');
    assert.ok(/non risulta venduto/.test(by['ebay:23'].why));
  });

  it('doppi da riverificare e annunci tenuti', () => {
    assert.deepEqual(r.verify.map((l) => l.id).sort(), ['ebay:5', 'vinted:34'], 'stato del doppio vecchio di più di 24 ore');
    assert.deepEqual(r.kept.map((x) => [x.listing.id, x.twin.id, x.reason]), [['vinted:22', 'ebay:9', 'ebay-sold']]);
  });

  it('un possibile doppio che ha già il suo doppio certo non conta come doppio', () => {
    const ls = [E(1, av('sold')), V(11, av('sold')), V(12, av('active'))];
    const res = toDelete({ listings: ls, view: view([M('ebay:1', 'vinted:11')], [M('ebay:1', 'vinted:12', 0.7)]), now: NOW });
    assert.deepEqual(res.items.map((x) => [x.listing.id, x.kind]), [['vinted:12', 'only']], 'Vinted 12 non è su eBay');
  });

  it('stato sconosciuto o mai verificato: da riverificare, non da cancellare', () => {
    const ls = [E(1, av('unknown')), V(11, av('active')), E(2), V(12, av('active'))];
    const res = toDelete({ listings: ls, view: view([M('ebay:1', 'vinted:11'), M('ebay:2', 'vinted:12')]), now: NOW });
    assert.equal(res.items.length, 0);
    assert.deepEqual(res.verify.map((l) => l.id), ['ebay:1', 'ebay:2']);
  });

  it('senza annunci dell\'altra piattaforma non si cancella niente', () => {
    const res = toDelete({ listings: [E(1, av('active')), E(2, av('active'))], view: view([]), now: NOW });
    assert.equal(res.items.length, 0);
  });

  it('stati', () => {
    assert.ok(isLive(V(1, av('active'))) && isLive(V(2)) && isLive(V(3, av('hidden'))) && isLive(V(4, av('reserved'))));
    assert.ok(!isLive(V(5, av('sold'))) && !isLive(V(6, av('removed'))) && !isLive(V(7, av('missing'))));
    assert.ok(isLive(E(7, av('active'))) && isLive(E(8)) && !isLive(E(9, av('outofstock'))) && !isLive(E(10, av('ended'))) && !isLive(E(11, av('missing'))));
    assert.ok(!isLive({ id: 'altro:1', platform: 'subito' }));
    assert.ok(GONE.ebay.has('sold') && GONE.vinted.has('sold') && GONE.vinted.has('missing') && !GONE.vinted.has('hidden'));
  });
});

describe('Da cancellare: calcolo dai dati dell\'archivio (icona dell\'estensione)', (it) => {
  it('stesse regole dell\'app, soglie e coppie rifiutate comprese', () => {
    const T = { possible: 60, probable: 80 };
    const listings = [E(1, av('sold')), V(11, av('active')), E(2, av('active')), V(12, av('sold')), E(3, av('sold')), V(13, av('active')), V(14, av('active')), E(4, av('active')), V(15, av('active'))];
    const matches = [
      { aId: 'ebay:1', bId: 'vinted:11', score: 85 }, // doppio: eBay venduto -> Vinted
      { aId: 'ebay:2', bId: 'vinted:12', score: 50, status: 'confirmed' }, // confermato a mano: Vinted venduto -> eBay
      { aId: 'ebay:3', bId: 'vinted:13', score: 90, status: 'rejected' }, // rifiutato: Vinted 13 non è su eBay
      { aId: 'ebay:99', bId: 'vinted:14', score: 95 }, // annuncio eBay non più in archivio: Vinted 14 non è su eBay
      { aId: 'ebay:4', bId: 'vinted:15', score: 90 }, // in vendita da tutte e due le parti
    ];
    const r = toDeleteFromData({ listings, matches, thresholds: T, keep: [], now: NOW });
    assert.deepEqual(r.items.map((x) => [x.listing.id, x.on, x.reason, x.sure]),
      [['vinted:11', 'vinted', 'ebay-sold', true], ['vinted:13', 'vinted', 'not-on-ebay', false], ['vinted:14', 'vinted', 'not-on-ebay', false], ['ebay:2', 'ebay', 'vinted-sold', true]]);
    const k = toDeleteFromData({ listings, matches, thresholds: T, keep: ['ebay:2', 'vinted:13', 'vinted:14'], now: NOW });
    assert.deepEqual(k.items.map((x) => x.listing.id), ['vinted:11']);
    assert.deepEqual(k.kept.map((x) => x.listing.id), ['ebay:2', 'vinted:13', 'vinted:14']);
  });
});
describe('Da cancellare: dati recenti', (it) => {
  it('lettura completa del profilo o file importato, per piattaforma', () => {
    const f = (o) => readFreshness({ now: NOW, ...o });
    assert.ok(f({ platform: 'ebay', lastCompleteRead: { ebay: ago(3) }, hasProfile: true }).fresh);
    assert.equal(f({ platform: 'ebay', lastCompleteRead: { ebay: ago(3) }, hasProfile: true }).via, 'profile');
    assert.ok(!f({ platform: 'vinted', lastCompleteRead: { ebay: ago(3) }, hasProfile: true }).fresh, 'ogni piattaforma per conto suo');
    assert.ok(f({ platform: 'vinted', lastCompleteRead: { vinted: ago(3) }, hasProfile: true }).fresh);
    assert.ok(!f({ platform: 'ebay', lastCompleteRead: { ebay: ago(30) }, hasProfile: true }).fresh);
    assert.ok(!f({ platform: 'ebay', lastCompleteRead: { ebay: ago(3) }, hasProfile: false }).fresh, 'profilo scollegato: la vecchia lettura non vale');
    const imp = f({ platform: 'ebay', lastCompleteRead: {}, hasProfile: false, lastImportAt: ago(2) });
    assert.ok(imp.fresh && imp.via === 'import');
    const both = f({ platform: 'ebay', lastCompleteRead: { ebay: ago(40) }, hasProfile: true, lastImportAt: ago(1) });
    assert.ok(both.fresh && both.via === 'import' && both.at === ago(1));
    const none = f({ platform: 'ebay', hasProfile: false });
    assert.ok(!none.fresh && none.at === null && none.via === null);
  });

  it('ultimo file importato per piattaforma', () => {
    const imports = [
      { platform: 'ebay', status: 'completata', source: 'csv', date: ago(30) },
      { platform: 'ebay', status: 'completata', source: 'xlsx', date: ago(5) },
      { platform: 'ebay', status: 'completata', source: 'profilo eBay', date: ago(1) },
      { platform: 'ebay', status: 'completata', source: 'manuale', date: ago(1) },
      { platform: 'ebay', status: 'in corso', source: 'csv', date: ago(1) },
      { platform: 'vinted', status: 'completata', source: 'csv', date: ago(2) },
    ];
    assert.equal(lastImportAt(imports, 'ebay'), ago(5));
    assert.equal(lastImportAt(imports, 'vinted'), ago(2));
    assert.equal(lastImportAt([], 'ebay'), null);
  });
});

describe('Da cancellare: link ed esportazione', (it) => {
  it('link dell\'annuncio su Vinted e su eBay', () => {
    assert.equal(itemUrl(V(123)), 'https://www.vinted.it/items/123');
    assert.equal(itemUrl({ platform: 'vinted', url: 'https://vinted.fr/items/456-robe?x=1' }), 'https://www.vinted.fr/items/456');
    assert.equal(itemUrl({ platform: 'vinted', url: '', externalId: '789' }), 'https://www.vinted.it/items/789');
    assert.equal(itemUrl({ platform: 'vinted', url: 'https://example.org/items/1', externalId: 'abc' }), '');
    assert.equal(itemUrl(E(111)), 'https://www.ebay.it/itm/111');
    assert.equal(itemUrl({ platform: 'ebay', url: 'https://www.ebay.de/itm/jacke-blau/222?hash=x' }), 'https://www.ebay.de/itm/222');
    assert.equal(itemUrl({ platform: 'ebay', url: '', externalId: '333' }), 'https://www.ebay.it/itm/333');
    assert.equal(itemUrl({ platform: 'ebay', url: 'https://evil.example/itm/1', externalId: 'x' }), '');
  });

  it('CSV per Excel, senza formule', () => {
    const csv = toDeleteCsv([
      { listing: V(1, { title: '=SOMMA(A1)', price: 1250 }), on: 'vinted', reason: 'ebay-sold', sure: true, why: '', twin: E(1) },
      { listing: E(2, { title: 'Giacca; blu "nuova"' }), on: 'ebay', reason: 'vinted-closed', sure: false, why: 'Su Vinted non c\'è più ma non risulta venduto', twin: V(2) },
    ]);
    assert.ok(csv.startsWith('﻿Cancellare su;Titolo;Prezzo;Motivo'));
    const lines = csv.trim().split('\r\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[1], "Vinted;'=SOMMA(A1);12,50;Venduto su eBay;sì;;https://www.vinted.it/items/1;https://www.ebay.it/itm/1");
    assert.ok(lines[2].startsWith('eBay;"Giacca; blu ""nuova""";10,00;Non più su Vinted;da confermare;'), lines[2]);
    assert.ok(lines[2].endsWith(';https://www.ebay.it/itm/2;https://www.vinted.it/items/2'), lines[2]);
  });
});
