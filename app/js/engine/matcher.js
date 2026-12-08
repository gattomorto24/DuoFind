// Motore di abbinamento: dalle caratteristiche degli annunci alle coppie
// di duplicati, nel rispetto delle decisioni manuali dell'utente.

import { listingFeatures } from './features.js';
import { buildIdf } from './text.js';
import { textCandidates, imageCandidates } from './candidates.js';
import { scorePair } from './scoring.js';
import { mergeSettings, pairKey, ENGINE_VERSION } from './defaults.js';
import { findSharedPhotos, applySharedPhotos } from './photo-reuse.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @param {object[]} listings annunci (formato del database)
 * @param {object} settingsIn impostazioni (unite ai valori predefiniti)
 * @param {object[]} decisions decisioni manuali [{key, aId, bId, decision}]
 * @param {(p: {phase: string, done: number, total: number}) => void} [onProgress]
 */
export function runMatching(listings, settingsIn = {}, decisions = [], onProgress = () => {}) {
  const settings = mergeSettings(settingsIn);
  const t0 = now();
  const timings = {};

  // 1) Caratteristiche e modelli IDF
  const feats = listings.map((l) => listingFeatures(l, { maxImages: settings.image.maxPerListing }));
  const byId = new Map(feats.map((f) => [f.id, f]));
  const titleModel = buildIdf(feats.map((f) => f.titleTokens));
  const descModel = buildIdf(feats.filter((f) => f.desc).map((f) => f.desc.tokens));
  const shared = findSharedPhotos(feats, { calibration: settings.image.calibration });
  for (const f of feats) applySharedPhotos(f, shared);
  timings.features = now() - t0;
  onProgress({ phase: 'features', done: 1, total: 1 });

  const confirmed = new Set(); const rejected = new Set();
  for (const d of decisions) (d.decision === 'confirmed' ? confirmed : rejected).add(d.key);

  // 2) Candidati per ogni coppia di piattaforme diverse
  const t1 = now();
  const platforms = [...new Set(feats.map((f) => f.platform))].sort();
  const candidateKeys = new Map(); // key -> [featA, featB]
  let possiblePairs = 0;
  for (let p = 0; p < platforms.length; p++) {
    for (let q = p + 1; q < platforms.length; q++) {
      const A = feats.filter((f) => f.platform === platforms[p]);
      const B = feats.filter((f) => f.platform === platforms[q]);
      possiblePairs += A.length * B.length;
      const pairs = [...textCandidates(A, B, titleModel, settings.candidates), ...imageCandidates(A, B, settings.candidates)];
      for (const [i, j] of pairs) {
        const key = pairKey(A[i].id, B[j].id);
        if (!candidateKeys.has(key)) candidateKeys.set(key, [A[i], B[j]]);
      }
    }
  }
  // Le coppie confermate a mano vengono sempre valutate.
  for (const d of decisions) {
    if (d.decision !== 'confirmed' || candidateKeys.has(d.key)) continue;
    const a = byId.get(d.aId); const b = byId.get(d.bId);
    if (a && b) candidateKeys.set(d.key, [a, b]);
  }
  timings.candidates = now() - t1;

  // 3) Punteggio completo delle coppie candidate
  const t2 = now();
  const ctx = { titleModel, descModel, settings };
  const scored = [];
  let k = 0;
  const total = candidateKeys.size;
  for (const [key, [a, b]] of candidateKeys) {
    k++;
    if (k % 500 === 0) onProgress({ phase: 'scoring', done: k, total });
    if (rejected.has(key)) continue;
    const r = scorePair(a, b, ctx);
    const isConfirmed = confirmed.has(key);
    if (!isConfirmed && r.score < settings.thresholds.possible) continue;
    // Ordine stabile: aId è l'annuncio della prima piattaforma in ordine alfabetico (ebay < vinted).
    const [aId, bId] = a.platform <= b.platform ? [a.id, b.id] : [b.id, a.id];
    scored.push({ id: key, aId, bId, ...r, status: isConfirmed ? 'confirmed' : 'auto' });
  }
  timings.scoring = now() - t2;

  // 4) Assegnazione uno-a-uno: prima le conferme manuali, poi i punteggi più alti.
  const t3 = now();
  scored.sort((x, y) => (y.status === 'confirmed') - (x.status === 'confirmed') || y.score - x.score || (x.id < y.id ? -1 : 1));
  const used = new Set();
  const matches = [];
  const alternatives = [];
  for (const m of scored) {
    if (settings.oneToOne && m.status !== 'confirmed' && (used.has(m.aId) || used.has(m.bId))) { alternatives.push(m); continue; }
    used.add(m.aId); used.add(m.bId);
    matches.push(m);
  }
  timings.assignment = now() - t3;
  timings.total = now() - t0;

  const computedAt = new Date().toISOString();
  for (const m of matches) { m.computedAt = computedAt; m.engineVersion = ENGINE_VERSION; }

  return {
    matches,
    alternatives: alternatives.length,
    stats: {
      listings: listings.length,
      sharedPhotos: [...shared.values()].reduce((s, x) => s + x.size, 0),
      possiblePairs,
      candidates: candidateKeys.size,
      scored: scored.length,
      avoided: Math.max(0, possiblePairs - candidateKeys.size),
      timings: Object.fromEntries(Object.entries(timings).map(([kk, v]) => [kk, Math.round(v)])),
    },
  };
}

// Contesto di confronto (modelli IDF) costruito una volta su tutti gli annunci.
export function buildContext(allListings, settingsIn = {}) {
  const settings = mergeSettings(settingsIn);
  const feats = allListings.map((l) => listingFeatures(l, { maxImages: settings.image.maxPerListing }));
  return {
    settings,
    titleModel: buildIdf(feats.map((f) => f.titleTokens)),
    descModel: buildIdf(feats.filter((f) => f.desc).map((f) => f.desc.tokens)),
    shared: findSharedPhotos(feats, { calibration: settings.image.calibration }),
  };
}

// Valuta una singola coppia (collegamento manuale, dettaglio, test).
// `ctxOrListings`: un contesto di buildContext oppure l'elenco di tutti gli annunci.
export function scoreSingle(a, b, ctxOrListings, settingsIn = {}) {
  const ctx = Array.isArray(ctxOrListings) ? buildContext(ctxOrListings, settingsIn) : ctxOrListings;
  const max = ctx.settings.image.maxPerListing;
  const fa = applySharedPhotos(listingFeatures(a, { maxImages: max }), ctx.shared);
  const fb = applySharedPhotos(listingFeatures(b, { maxImages: max }), ctx.shared);
  return scorePair(fa, fb, ctx);
}
