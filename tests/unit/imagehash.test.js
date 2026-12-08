import { describe, assert } from '../lib/harness.js';
import { mulberry32, productLook, shotOf, renderPhoto, toJpeg, variant } from '../lib/synth.js';
import { imageFeaturesFromBlob } from '../../app/js/engine/image-features.js';
import { compileHashes, compareImages, hamming, hexToU32, bitsToHex, popcount32 } from '../../app/js/engine/imagehash.js';

const feat = async (blob) => compileHashes((await imageFeaturesFromBlob(blob, { thumb: false })).hashes);

describe('Foto: hash percettivi', async (it) => {
  const r = mulberry32(7);
  const lookA = productLook(r, { kind: 'shoe', color: '#1f1f24', logo: 'NIKA' });
  const lookB = productLook(r, { kind: 'bag', color: '#8d6e63' });
  const shot = shotOf(r, 0);
  const srcA = renderPhoto(lookA, shot);
  const A = await feat(await toJpeg(srcA, 0.9));

  it('utilità sui bit: popcount, hamming, esadecimale', () => {
    assert.equal(popcount32(0xffffffff), 32);
    assert.equal(popcount32(0), 0);
    const h = bitsToHex(Array.from({ length: 64 }, (_, i) => (i % 3 === 0 ? 1 : 0)));
    assert.equal(h.length, 16);
    assert.equal(hamming(hexToU32(h), hexToU32(h)), 0);
    assert.equal(hamming(hexToU32('0000000000000000'), hexToU32('ffffffffffffffff')), 64);
  });

  const cases = [
    ['ridimensionata al 50%', { scale: 0.5 }],
    ['compressione JPEG forte (qualità 0.4)', { quality: 0.4 }],
    ['più luminosa (+14%)', { brightness: 0.14 }],
    ['più scura (−14%)', { brightness: -0.14 }],
    ['contrasto +15%', { contrast: 1.15 }],
    ['ritaglio leggero (5% per lato)', { crop: [0.05, 0.05, 0.05, 0.05] }],
    ['ritaglio asimmetrico (8% a sinistra)', { crop: [0.08, 0, 0, 0.02] }],
    ['modifiche combinate', { scale: 0.6, quality: 0.55, brightness: 0.08, crop: [0.03, 0.02, 0.04, 0.03] }],
  ];
  for (const [name, t] of cases) {
    it(`stessa foto ${name} → riconosciuta`, async () => {
      const B = await feat(await variant(srcA, t));
      const c = compareImages(A, B);
      assert.atLeast(c.sim, 0.75, `similarità ${c.sim.toFixed(2)} (pHash ${c.dp}, dHash ${c.dd}, aHash ${c.da})`);
    });
  }

  it('prodotto diverso → non riconosciuto', async () => {
    const B = await feat(await toJpeg(renderPhoto(lookB, shot), 0.9));
    const c = compareImages(A, B);
    assert.atMost(c.sim, 0.3, `similarità ${c.sim.toFixed(2)} (pHash ${c.dp})`);
  });

  it('stesso modello e colore, foto scattata altrove → non è la stessa foto', async () => {
    const other = shotOf(mulberry32(999), 0);
    const B = await feat(await toJpeg(renderPhoto({ ...lookA }, other), 0.9));
    const c = compareImages(A, B);
    assert.atMost(c.sim, 0.75, `similarità ${c.sim.toFixed(2)} (pHash ${c.dp})`);
  });

  it('il nome del file non conta: due file uguali con nomi diversi danno lo stesso hash', async () => {
    const blob = await toJpeg(srcA, 0.9);
    const f1 = new File([blob], 'IMG_0001.jpg', { type: 'image/jpeg' });
    const f2 = new File([blob], 'scarpe-nike.jpg', { type: 'image/jpeg' });
    const c = compareImages(await feat(f1), await feat(f2));
    assert.equal(c.dp, 0);
  });

  it('miniatura JPEG generata e dimensioni lette', async () => {
    const r2 = await imageFeaturesFromBlob(await toJpeg(srcA, 0.9), { thumb: 120 });
    assert.ok(r2.thumb && r2.thumb.size > 500);
    assert.equal(r2.width, 480);
  });

  it('file non immagine → errore chiaro', async () => {
    await assert.rejects(imageFeaturesFromBlob(new Blob(['ciao'], { type: 'text/plain' })), /non leggibile/i);
  });
});
