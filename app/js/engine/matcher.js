// Motore di abbinamento: dalle caratteristiche degli annunci alle coppie
// di duplicati, nel rispetto delle decisioni manuali dell'utente.

import { listingFeatures } from './features.js';
import { buildIdf } from './text.js';
import { textCandidates, imageCandidates } from './candidates.js';
import { scorePair } from './scoring.js';
import { mergeSettings, pairKey, levelOf, ENGINE_VERSION } from './defaults.js';
import { findSharedPhotos, applySharedPhotos } from './photo-reuse.js';
import { findRenewals, renewalEnd } from './renewals.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * @param {object[]} listings annunci (formato del database; per riconoscere i
 *   rinnovati servono anche gone, goneSince, twin, renewal: analysis.js, matchInput)
 * @param {object} settingsIn impostazioni (unite ai valori predefiniti)
 * @param {object[]} decisions decisioni manuali [{key, aId, bId, decision}]
 * @param {(p: {phase: string, done: number, total: number}) => void} [onProgress]
 */
export function runMatching(listings, settingsIn = {}, decisions = [], onProgress = () => {}) {
  const settings = mergeSettings(settingsIn);
  const t0 = now();
  const timings = {};

  // 1) Caratteristiche e modelli IDF
  const all = listings.map((l) => listingFeatures(l, { maxImages: settings.image.maxPerListing }));
  const titleModel = buildIdf(all.map((f) => f.titleTokens));
  const descModel = buildIdf(all.filter((f) => f.desc).map((f) => f.desc.tokens));

  // Gli annunci rinnovati (stesso oggetto, link nuovo) lasciano il posto a
  // quello nuovo: abbinamento e decisioni manuali passano a lui.
  const info = new Map(listings.map((l) => [l.id, l]));
  const renewals = listings.some((l) => l.gone) ? findRenewals(all, info, { titleModel, settings }) : [];
  const renewalOf = new Map(renewals.filter((r) => r.sure).map((r) => [r.oldId, r.id]));
  const feats = renewalOf.size ? all.filter((f) => !renewalOf.has(f.id)) : all;
  const byId = new Map(feats.map((f) => [f.id, f]));
  const { decisions: allDecisions, carried } = carryDecisions(decisions, renewalOf, info);
  decisions = allDecisions;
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
  const inherited = new Set();
  for (const r of renewals) {
    if (!r.sure || !r.twin) continue;
    const a = byId.get(renewalEnd(r.oldId, renewalOf)); const b = byId.get(renewalEnd(r.twin, renewalOf));
    if (!a || !b || a.platform === b.platform) continue;
    const key = pairKey(a.id, b.id);
    inherited.add(key);
    if (!candidateKeys.has(key)) candidateKeys.set(key, [a, b]);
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
    if (inherited.has(key) && r.score < settings.thresholds.probable) {
      r.score = settings.thresholds.probable;
      r.level = levelOf(r.score, settings.thresholds);
      r.reasons.push({ kind: 'plus', text: 'Era già collegato all\'annuncio di prima, poi rinnovato con un altro link' });
    }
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
  // Il doppio di un annuncio sparito assomiglia anche a un annuncio ancora in
  // vendita e senza doppio: va guardato prima di dire che è stato venduto.
  const isGone = (id) => !!info.get(id)?.gone;
  const goneMatch = new Map();
  for (const m of matches) if (isGone(m.aId) !== isGone(m.bId)) goneMatch.set(isGone(m.aId) ? m.bId : m.aId, m);
  for (const x of goneMatch.size ? alternatives : []) {
    if (x.score < settings.thresholds.probable) break;
    for (const [open, alt] of [[x.aId, x.bId], [x.bId, x.aId]]) {
      const m = goneMatch.get(open);
      if (m && !m.alt && !isGone(alt) && !used.has(alt)) m.alt = { id: alt, score: x.score };
    }
  }
  timings.assignment = now() - t3;
  timings.total = now() - t0;

  const computedAt = new Date().toISOString();
  for (const m of matches) { m.computedAt = computedAt; m.engineVersion = ENGINE_VERSION; }

  return {
    matches,
    renewals,
    carried,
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

// Le decisioni prese su un annuncio poi rinnovato valgono per quello nuovo.
// `carried`: quelle da salvare, perché per il nuovo non ce n'erano.
function carryDecisions(decisions, renewalOf, info) {
  if (!renewalOf.size) return { decisions, carried: [] };
  const known = new Set(decisions.map((d) => d.key));
  const carried = [];
  for (const d of decisions) {
    const aId = renewalEnd(d.aId, renewalOf); const bId = renewalEnd(d.bId, renewalOf);
    const key = pairKey(aId, bId);
    if (known.has(key) || !info.has(aId) || !info.has(bId)) continue;
    known.add(key);
    carried.push({ ...d, key, aId, bId });
  }
  return { decisions: [...decisions, ...carried], carried };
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
