// Caratteristiche di un annuncio usate dal motore di confronto.

import { analyzeText, termFreq, shingles, trigramMap } from './text.js';
import { compileHashes, HASH_VERSION } from './imagehash.js';

// `l` è un annuncio come salvato nel database (vedi db/repo.js).
export function listingFeatures(l, { maxImages = 4 } = {}) {
  const t = analyzeText(l.title || '', { extraBrand: l.brand, extraSize: l.size, extraColor: l.color });
  const desc = l.description ? analyzeText(l.description, { trailingSize: false }) : null;
  const attrs = { brands: t.brands, sizes: t.sizes, colors: t.colors, models: t.models };
  // Gli attributi della descrizione servono solo se il titolo non li dichiara.
  if (desc) {
    if (!attrs.brands.length) attrs.brands = desc.brands.slice(0, 2);
    if (!attrs.sizes.length && desc.sizes.length <= 2) attrs.sizes = desc.sizes;
    if (!attrs.colors.length && desc.colors.length <= 2) attrs.colors = desc.colors;
  }
  const images = [];
  for (const ph of l.photos || []) {
    if (images.length >= maxImages) break;
    if (ph && ph.h && ph.h.v === HASH_VERSION) images.push(compileHashes(ph.h));
  }
  return {
    id: l.id,
    platform: l.platform,
    titleTokens: t.tokens,
    titleGrams: trigramMap(t.tokens),
    desc: desc && desc.tokens.length >= 3 ? { tokens: desc.tokens, tf: termFreq(desc.tokens), shingles: shingles(desc.tokens) } : null,
    attrs,
    price: Number.isInteger(l.price) ? l.price : null,
    currency: l.currency || 'EUR',
    images,
  };
}
