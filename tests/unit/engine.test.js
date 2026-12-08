import { describe, assert } from '../lib/harness.js';
import { mulberry32, productLook, shotOf, renderPhoto, toJpeg, variant } from '../lib/synth.js';
import { imageFeaturesFromBlob } from '../../app/js/engine/image-features.js';
import { runMatching, scoreSingle, buildContext } from '../../app/js/engine/matcher.js';
import { suggestWeights } from '../../app/js/engine/learning.js';
import { mergeSettings, levelOf, pairKey, DEFAULT_SETTINGS } from '../../app/js/engine/defaults.js';
import { textCandidates } from '../../app/js/engine/candidates.js';
import { listingFeatures } from '../../app/js/engine/features.js';
import { buildIdf } from '../../app/js/engine/text.js';

const hashOf = async (blob) => (await imageFeaturesFromBlob(blob, { thumb: false })).hashes;

const L = (id, platform, title, { price = null, desc = '', photos = [], brand, size, color } = {}) => ({
  id, platform, title, description: desc, price, currency: 'EUR', brand, size, color, photos: photos.map((h) => ({ h })),
});

describe('Motore: punteggio di una coppia', async (it) => {
  const r = mulberry32(21);
  const shoe = productLook(r, { kind: 'shoe', color: '#1f1f24', logo: 'NK' });
  const shot = shotOf(r, 0);
  const src = renderPhoto(shoe, shot);
  const hA = await hashOf(await toJpeg(src, 0.9));
  const hA2 = await hashOf(await variant(src, { scale: 0.6, quality: 0.55, brightness: 0.1, crop: [0.03, 0.03, 0.04, 0.02] }));
  const hReshot = await hashOf(await toJpeg(renderPhoto(shoe, shotOf(mulberry32(77), 0)), 0.9));
  const hBag = await hashOf(await toJpeg(renderPhoto(productLook(r, { kind: 'bag', color: '#8d6e63' }), shot), 0.9));

  const filler = [
    L('ebay:9', 'ebay', 'Felpa Adidas grigia taglia M'), L('ebay:8', 'ebay', 'Jeans Levis 501 blu W32'), L('vinted:9', 'vinted', 'Borsa Gucci nera pelle'),
    L('vinted:8', 'vinted', 'Giacca The North Face rossa L'), L('ebay:7', 'ebay', 'Nike Air Force 1 bianche 43'),
  ];
  const descA = 'Scarpe Nike Air Max 270 nere usate pochissimo, nessun difetto. Spedisco con scatola originale.';
  const descB = 'Nike Air Max 270 nere, usate pochissimo e senza difetti. Spedizione con scatola originale.';
  const a = L('ebay:1', 'ebay', 'Air Max Nike 270 nere numero 42', { price: 3800, desc: descA, photos: [hA] });
  const b = L('vinted:1', 'vinted', 'Scarpe Nike nere Air Max 270 taglia 42', { price: 3000, desc: descB, photos: [hA2] });
  const all = [a, b, ...filler];
  const ctx = buildContext(all);

  it('stesso prodotto, foto modificata, titolo e prezzo diversi → duplicato', () => {
    const s = scoreSingle(a, b, ctx);
    assert.atLeast(s.score, 80, `punteggio ${s.score} ${JSON.stringify(s.components)}`);
    assert.equal(s.photoEvidence, 'match');
    assert.ok(s.reasons.some((x) => x.kind === 'plus' && /Foto/.test(x.text)), 'motivazione fotografica presente');
  });

  it('stesso modello di un altro proprietario (foto diversa) → non è un duplicato sicuro', () => {
    const c = L('vinted:2', 'vinted', 'Nike Air Max 270 nere taglia 42', { price: 3500, desc: 'Vendo Nike Air Max 270 nere, taglia 42, buone condizioni.', photos: [hReshot] });
    const s = scoreSingle(a, c, ctx);
    assert.atMost(s.score, 79, `punteggio ${s.score} (${s.photoEvidence})`);
  });

  it('foto completamente diverse → punteggio limitato', () => {
    const c = L('vinted:3', 'vinted', 'Scarpe Nike nere Air Max 270 taglia 42', { price: 3000, desc: descB, photos: [hBag] });
    const s = scoreSingle(a, c, ctx);
    assert.atMost(s.score, DEFAULT_SETTINGS.caps.photoMismatch, `punteggio ${s.score}`);
  });

  it('senza foto il punteggio non supera il tetto previsto', () => {
    const x = { ...a, photos: [] }; const y = { ...b, photos: [], title: a.title, description: a.description, price: a.price };
    const s = scoreSingle(x, y, ctx);
    assert.atMost(s.score, DEFAULT_SETTINGS.caps.noPhoto, `punteggio ${s.score}`);
    assert.atLeast(s.score, 60, `punteggio ${s.score}`);
  });

  it('taglie in conflitto → penalità anche con foto uguali', () => {
    const c = { ...b, id: 'vinted:4', title: 'Scarpe Nike nere Air Max 270 taglia 44' };
    const s = scoreSingle(a, c, ctx);
    const ok = scoreSingle(a, b, ctx);
    assert.ok(s.score < ok.score, `${s.score} < ${ok.score}`);
    assert.ok(s.reasons.some((x) => /Taglie diverse/.test(x.text)));
  });

  it('i pesi sono configurabili', () => {
    const titleOnly = mergeSettings({ weights: { photo: 0, title: 100, desc: 0, price: 0 } });
    const s = scoreSingle(a, b, buildContext(all, titleOnly));
    const t = scoreSingle(a, b, ctx);
    assert.notEqual(s.base, t.base);
  });

  it('livelli e soglie', () => {
    assert.equal(levelOf(97), 'very-high');
    assert.equal(levelOf(85), 'probable');
    assert.equal(levelOf(65), 'possible');
    assert.equal(levelOf(40), 'weak');
    assert.equal(levelOf(85, { veryHigh: 99, probable: 90, possible: 70 }), 'possible');
  });
});

describe('Motore: abbinamento di un archivio', async (it) => {
  const r = mulberry32(5);
  const looks = ['shoe', 'bag', 'tshirt', 'jeans'].map((k) => productLook(r, { kind: k }));
  const srcs = looks.map((lk) => renderPhoto(lk, shotOf(r, 0)));
  const hs = await Promise.all(srcs.map(async (s) => hashOf(await toJpeg(s, 0.9))));
  const hv = await Promise.all(srcs.map(async (s) => hashOf(await variant(s, { scale: 0.7, quality: 0.6 }))));
  const listings = [
    L('ebay:1', 'ebay', 'Scarpe running Nike Pegasus 40 blu 43', { price: 6000, photos: [hs[0]] }),
    L('ebay:2', 'ebay', 'Borsa a tracolla Furla Metropolis', { price: 9000, photos: [hs[1]] }),
    L('ebay:3', 'ebay', 'T-shirt Champion bianca logo M', { price: 1500, photos: [hs[2]] }),
    L('ebay:4', 'ebay', 'Jeans Levis 511 slim W30 L32', { price: 2500, photos: [hs[3]] }),
    L('vinted:1', 'vinted', 'Nike Pegasus 40 blu numero 43', { price: 5000, photos: [hv[0]] }),
    L('vinted:2', 'vinted', 'Furla Metropolis borsa tracolla', { price: 8000, photos: [hv[1]] }),
    L('vinted:3', 'vinted', 'Maglietta Champion bianca taglia M', { price: 1200, photos: [hv[2]] }),
    L('vinted:5', 'vinted', 'Cappotto lana Zara cammello', { price: 4000 }),
  ];

  it('trova le coppie corrette e solo quelle', () => {
    const res = runMatching(listings, {});
    const keys = res.matches.filter((m) => m.score >= 80).map((m) => m.id).sort();
    assert.deepEqual(keys, [pairKey('ebay:1', 'vinted:1'), pairKey('ebay:2', 'vinted:2'), pairKey('ebay:3', 'vinted:3')].sort());
    assert.ok(res.stats.candidates < res.stats.possiblePairs, 'il blocco evita di confrontare tutte le coppie');
  });

  it('una coppia rifiutata non viene più proposta', () => {
    const k = pairKey('ebay:1', 'vinted:1');
    const res = runMatching(listings, {}, [{ key: k, aId: 'ebay:1', bId: 'vinted:1', decision: 'rejected' }]);
    assert.ok(!res.matches.some((m) => m.id === k));
  });

  it('una coppia confermata a mano vince sempre', () => {
    const k = pairKey('ebay:4', 'vinted:5');
    const res = runMatching(listings, {}, [{ key: k, aId: 'ebay:4', bId: 'vinted:5', decision: 'confirmed' }]);
    const m = res.matches.find((x) => x.id === k);
    assert.ok(m && m.status === 'confirmed');
  });

  it('uno-a-uno: un annuncio non può essere doppio di due annunci', () => {
    const extra = [...listings, L('vinted:6', 'vinted', 'Nike Pegasus 40 blu n 43 come nuove', { price: 5500, photos: [hv[0]] })];
    const res = runMatching(extra, {});
    const withE1 = res.matches.filter((m) => m.aId === 'ebay:1' || m.bId === 'ebay:1');
    assert.equal(withE1.length, 1);
  });

  it('candidati testuali: blocco per parole rare', () => {
    const feats = listings.map((l) => listingFeatures(l));
    const A = feats.filter((f) => f.platform === 'ebay'); const B = feats.filter((f) => f.platform === 'vinted');
    const pairs = textCandidates(A, B, buildIdf(feats.map((f) => f.titleTokens)));
    const has = (i, j) => pairs.some(([x, y]) => x === i && y === j);
    assert.ok(has(0, 0) && has(1, 1) && has(2, 2));
  });
});

describe('Motore: foto riutilizzate in più annunci (lotti, varianti)', async (it) => {
  const r = mulberry32(9);
  const src = renderPhoto(productLook(r, { kind: 'box' }), shotOf(r, 0));
  const hLot = await hashOf(await toJpeg(src, 0.9));
  const hLotEbay = await hashOf(await variant(src, { scale: 0.7, quality: 0.7 }));
  const other = await hashOf(await toJpeg(renderPhoto(productLook(r, { kind: 'bag' }), shotOf(r, 1)), 0.9));
  const desc = 'Carta da gioco originale anni 90, conservata in bustina protettiva. Spedizione in busta rigida.';
  const listings = [
    // Su Vinted la stessa foto (un raccoglitore) è usata per tre carte diverse.
    L('vinted:1', 'vinted', 'Carta Dragon Ball GT Zounama viene smascherato', { price: 1500, desc, photos: [hLot] }),
    L('vinted:2', 'vinted', 'Carta Dragon Ball GT Trunks si sposa', { price: 1500, desc, photos: [hLot] }),
    L('vinted:3', 'vinted', 'Carta Dragon Ball GT la guardia del corpo', { price: 1500, desc, photos: [hLot] }),
    L('vinted:4', 'vinted', 'Borsa pelle marrone', { price: 3000, photos: [other] }),
    L('ebay:1', 'ebay', 'Carta Dragon Ball GT Trunks si sposa', { price: 1800, desc, photos: [hLotEbay] }),
    L('ebay:2', 'ebay', 'Lotto carte collezionabili anime', { price: 1800, photos: [hLotEbay] }),
  ];
  const ctx = buildContext(listings);
  const byId = new Map(listings.map((l) => [l.id, l]));
  const sc = (a, b) => scoreSingle(byId.get(a), byId.get(b), ctx);

  it('la foto del lotto viene riconosciuta come riutilizzata', () => {
    assert.equal(sc('ebay:1', 'vinted:1').photoEvidence, 'shared');
  });
  it('foto uguale ma carta diversa → al massimo "da verificare"', () => {
    const s = sc('ebay:1', 'vinted:1');
    assert.atMost(s.score, DEFAULT_SETTINGS.caps.photoShared, `punteggio ${s.score}`);
    assert.ok(s.reasons.some((x) => /altri annunci/.test(x.text)));
  });
  it('foto uguale e stesso titolo → duplicato', () => {
    const s = sc('ebay:1', 'vinted:2');
    assert.atLeast(s.score, 80, `punteggio ${s.score} ${JSON.stringify(s.components)}`);
  });
  it('l\'abbinamento sceglie la carta giusta', () => {
    const res = runMatching(listings, {});
    const m = res.matches.find((x) => x.aId === 'ebay:1');
    assert.equal(m && m.bId, 'vinted:2');
    assert.atLeast(res.stats.sharedPhotos, 3);
  });
  it('titolo generico con la foto del lotto → non è un duplicato certo', () => {
    for (const v of ['vinted:1', 'vinted:2', 'vinted:3']) assert.atMost(sc('ebay:2', v).score, 79);
  });
});

describe('Apprendimento dalle decisioni', (it) => {
  it('servono almeno 10 decisioni di entrambi i tipi', () => {
    assert.equal(suggestWeights([{ decision: 'confirmed', components: { photo: 1, title: 1, desc: 1, price: 1 } }]).ok, false);
  });
  it('suggerisce pesi che privilegiano il componente che separa le decisioni', () => {
    const r = mulberry32(3);
    const ds = [];
    for (let i = 0; i < 30; i++) {
      const yes = i % 2 === 0;
      ds.push({ decision: yes ? 'confirmed' : 'rejected', components: { photo: yes ? 0.85 + r() * 0.15 : r() * 0.3, title: 0.5 + r() * 0.5, desc: 0.5 + r() * 0.5, price: r() } });
    }
    const s = suggestWeights(ds);
    assert.ok(s.ok);
    const total = Object.values(s.weights).reduce((x, y) => x + y, 0);
    assert.atLeast(total, 98); assert.atMost(total, 102);
    assert.ok(s.weights.photo > s.weights.title, JSON.stringify(s.weights));
    assert.atLeast(s.accuracy, 0.9);
  });
});
