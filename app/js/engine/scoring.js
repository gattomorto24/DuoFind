// Punteggio di corrispondenza 0-100 fra due annunci, con le motivazioni.

import { titleSimilarity, descriptionSimilarity, compareAttributes } from './text.js';
import { compareImages } from './imagehash.js';
import { priceSimilarity, formatCents } from './price.js';
import { levelOf } from './defaults.js';

const pct = (x) => `${Math.round(x * 100)}%`;

// Similarità minima perché due foto contino come "la stessa foto".
// Foto diverse dello stesso modello arrivano in genere fino a 0,6-0,7.
const MATCH_SIM = 0.75;

// Confronto fotografico fra due annunci: la coppia di foto migliore, quante
// foto di A hanno una gemella in B, ed esito:
//  "match"    foto uguali o quasi;
//  "shared"   foto uguali, ma solo foto riutilizzate in altri annunci della
//             stessa piattaforma (photo-reuse.js): non identificano l'oggetto;
//  "weak"     somiglianza parziale; "mismatch" foto diverse; "none" senza foto.
export function comparePhotos(A, B, cal) {
  if (!A.images.length || !B.images.length) return { score: null, evidence: 'none' };
  let best = null; let bestUnique = null;
  let matched = 0; let matchedUnique = 0;
  for (const x of A.images) {
    let bestForX = null; let bestForXUnique = null;
    for (const y of B.images) {
      const r = compareImages(x, y, cal);
      if (!bestForX || r.sim > bestForX.sim) bestForX = r;
      if (!x.shared && !y.shared && (!bestForXUnique || r.sim > bestForXUnique.sim)) bestForXUnique = r;
    }
    if (bestForX.sim >= MATCH_SIM) matched++;
    if (bestForXUnique && bestForXUnique.sim >= MATCH_SIM) matchedUnique++;
    if (!best || bestForX.sim > best.sim) best = bestForX;
    if (bestForXUnique && (!bestUnique || bestForXUnique.sim > bestUnique.sim)) bestUnique = bestForXUnique;
  }
  const total = Math.min(A.images.length, B.images.length);
  let evidence = best.sim >= MATCH_SIM ? 'match' : best.sim <= 0.25 ? 'mismatch' : 'weak';
  if (evidence === 'match' && !(bestUnique && bestUnique.sim >= MATCH_SIM)) evidence = 'shared';
  // Una sola foto "simile ma non uguale" su 3 o più per parte: due oggetti dello
  // stesso tipo fotografati allo stesso modo (es. due custodie di videogiochi).
  if (evidence === 'match' && matchedUnique === 1 && total >= 3 && bestUnique.sim < 0.9) evidence = 'weak';
  // Il punteggio fotografico conta solo le foto non riutilizzate, se ci sono.
  const ref = evidence === 'shared' || !bestUnique ? best : bestUnique;
  const n = evidence === 'shared' || !bestUnique ? matched : matchedUnique;
  const score = Math.min(1, ref.sim + 0.03 * Math.max(0, n - 1));
  return { score, evidence, matched, matchedUnique, best, bestUnique, total };
}

/**
 * @param {object} A caratteristiche annuncio A (features.js)
 * @param {object} B caratteristiche annuncio B
 * @param {{titleModel: object, descModel: object, settings: object}} ctx
 */
export function scorePair(A, B, ctx) {
  const { settings } = ctx;
  const reasons = [];
  const photo = comparePhotos(A, B, settings.image.calibration);
  const title = titleSimilarity(A.titleTokens, B.titleTokens, ctx.titleModel, A.titleGrams, B.titleGrams);
  const desc = descriptionSimilarity(A.desc, B.desc, ctx.descModel);
  const price = priceSimilarity(A.price, B.price, A.currency, B.currency);
  const attrs = compareAttributes(A.attrs, B.attrs);

  const components = {
    photo: photo.score,
    title: title ? title.score : null,
    desc: desc ? desc.score : null,
    price,
  };

  // Media pesata sui soli componenti disponibili.
  let num = 0; let den = 0;
  for (const [k, v] of Object.entries(components)) {
    if (v === null || v === undefined) continue;
    const w = Number(settings.weights[k]) || 0;
    num += w * v; den += w;
  }
  let score = den ? (100 * num) / den : 0;
  const base = score;

  // ---- Motivazioni
  if (photo.evidence === 'none') reasons.push({ kind: 'info', text: 'Foto non disponibili per il confronto' });
  else if (photo.evidence === 'match') {
    const d = photo.bestUnique;
    reasons.push({
      kind: 'plus',
      text: d.sim >= 0.95
        ? `Foto praticamente identiche (${photo.matchedUnique} di ${photo.total}, distanza pHash ${d.dp}/64)`
        : `Foto molto simili (${photo.matchedUnique} di ${photo.total}, distanza pHash ${d.dp}/64)`,
    });
  } else if (photo.evidence === 'shared') {
    reasons.push({ kind: 'info', text: `Foto uguali (distanza pHash ${photo.best.dp}/64), ma la stessa foto è usata anche in altri annunci della stessa piattaforma (lotto, varianti o annuncio ripubblicato): da sola non dice quale oggetto è` });
  } else if (photo.evidence === 'weak') reasons.push({ kind: 'info', text: `Foto con qualche somiglianza (${pct(photo.score)})` });
  else reasons.push({ kind: 'minus', text: 'Le foto sono diverse' });

  if (title) {
    const words = title.common.slice(0, 6).join(', ');
    reasons.push({ kind: title.score >= 0.55 ? 'plus' : title.score >= 0.3 ? 'info' : 'minus', text: `Titoli simili al ${pct(title.score)}${words ? ` (in comune: ${words})` : ''}` });
  }
  if (desc) reasons.push({ kind: desc.score >= 0.5 ? 'plus' : 'info', text: `Descrizioni simili al ${pct(desc.score)}` });
  else reasons.push({ kind: 'info', text: 'Descrizione mancante in almeno un annuncio' });
  if (price !== null) {
    const diff = Math.round((Math.abs(A.price - B.price) / Math.max(A.price, B.price)) * 100);
    reasons.push({ kind: price >= 0.6 ? 'plus' : 'info', text: `Prezzi ${formatCents(A.price, A.currency)} e ${formatCents(B.price, B.currency)} (differenza ${diff}%)` });
  }
  if (attrs.sameBrand.length) reasons.push({ kind: 'plus', text: `Stessa marca: ${attrs.sameBrand.join(', ')}` });
  if (attrs.sameModel.length) reasons.push({ kind: 'plus', text: `Stesso codice/modello: ${attrs.sameModel.slice(0, 3).join(', ')}` });
  if (attrs.sameSize.length) reasons.push({ kind: 'plus', text: `Stessa taglia: ${[...new Set(attrs.sameSize)].join(', ')}` });
  if (attrs.sameColor.length) reasons.push({ kind: 'plus', text: `Stesso colore: ${attrs.sameColor.join(', ')}` });

  // ---- Pavimento fotografico: foto identiche (e non riutilizzate altrove) sono
  // una prova forte di stesso oggetto, se anche il titolo è compatibile.
  const conflicts = [attrs.brandConflict, attrs.sizeConflict, attrs.colorConflict].some(Boolean);
  if (photo.evidence === 'match' && photo.bestUnique.sim >= 0.92 && !conflicts && !attrs.modelConflict
    && (!title || title.score >= 0.5)) {
    const floor = photo.matchedUnique >= 2 ? settings.floors.twoPhotos : settings.floors.onePhoto;
    if (score < floor) score = floor;
  }

  // ---- Foto diverse ma testo quasi identico: può essere lo stesso oggetto
  // fotografato di nuovo, oppure un altro esemplare dello stesso modello.
  // Le foto non bastano a decidere: la coppia va almeno "da verificare"
  // (il tetto più sotto impedisce comunque che diventi un duplicato automatico).
  if (photo.evidence !== 'match' && photo.evidence !== 'none' && title && title.score >= 0.7 && !conflicts
    && (attrs.sameBrand.length || attrs.sameModel.length)) {
    let tn = 0; let td = 0;
    for (const k of ['title', 'desc', 'price']) {
      const v = components[k];
      if (v === null || v === undefined) continue;
      tn += (Number(settings.weights[k]) || 0) * v; td += Number(settings.weights[k]) || 0;
    }
    const textScore = td ? (100 * tn) / td : 0;
    if (textScore > score) {
      score = textScore;
      reasons.push({ kind: 'info', text: 'Testo quasi identico ma foto diverse: potrebbe essere lo stesso oggetto fotografato di nuovo oppure un altro esemplare dello stesso modello' });
    }
  }

  // ---- Penalità per attributi in conflitto
  const penalties = [];
  const P = settings.penalties;
  if (attrs.brandConflict) penalties.push({ points: P.brand, text: `Marche diverse: ${attrs.brandConflict[0]} / ${attrs.brandConflict[1]}` });
  if (attrs.sizeConflict) penalties.push({ points: P.size, text: `Taglie diverse: ${attrs.sizeConflict[0]} / ${attrs.sizeConflict[1]}` });
  if (attrs.colorConflict) penalties.push({ points: P.color, text: `Colori diversi: ${attrs.colorConflict[0]} / ${attrs.colorConflict[1]}` });
  if (attrs.modelConflict) penalties.push({ points: P.model, text: `Codici modello diversi: ${attrs.modelConflict[0]} / ${attrs.modelConflict[1]}` });
  for (const p of penalties) {
    score -= p.points;
    reasons.push({ kind: 'minus', text: `${p.text} (−${p.points})` });
  }

  // ---- Tetti massimi
  const C = settings.caps;
  const caps = [];
  const descStrong = desc && desc.score >= 0.5;
  if (photo.evidence === 'none' && descStrong && score > C.noPhoto) caps.push({ cap: C.noPhoto, text: `Senza foto confrontabili il punteggio è limitato a ${C.noPhoto}` });
  if (photo.evidence === 'none' && !descStrong && score > C.textOnly) caps.push({ cap: C.textOnly, text: `Solo il titolo è confrontabile (niente foto né descrizioni simili): punteggio limitato a ${C.textOnly}, da verificare` });
  if (photo.evidence === 'weak' && score > C.photoWeak) caps.push({ cap: C.photoWeak, text: `Foto solo in parte simili: punteggio limitato a ${C.photoWeak}` });
  // Foto riutilizzate: decide il titolo. Solo con un titolo quasi identico e
  // senza conflitti la coppia può superare il tetto (è lo stesso oggetto,
  // magari pubblicato due volte); altrimenti resta da verificare.
  const strongTitle = title && title.score >= 0.9 && !conflicts && !attrs.modelConflict;
  if (photo.evidence === 'shared' && !strongTitle && score > C.photoShared) caps.push({ cap: C.photoShared, text: `Foto usate anche in altri annunci e titoli non abbastanza simili: punteggio limitato a ${C.photoShared}, da verificare` });
  if (photo.evidence === 'mismatch' && score > C.photoMismatch) caps.push({ cap: C.photoMismatch, text: `Foto diverse: punteggio limitato a ${C.photoMismatch}` });
  const identicalPhotos = photo.evidence === 'match' && photo.bestUnique.sim >= 0.92;
  if (title && title.score < 0.3 && !identicalPhotos && score > C.weakTitle) {
    caps.push({ cap: C.weakTitle, text: photo.evidence === 'match'
      ? `Titoli molto diversi e foto solo simili (non uguali): punteggio limitato a ${C.weakTitle}`
      : `Titoli poco simili e nessuna foto in comune: punteggio limitato a ${C.weakTitle}` });
  }
  for (const c of caps) { score = Math.min(score, c.cap); reasons.push({ kind: 'info', text: c.text }); }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score,
    base: Math.round(base),
    level: levelOf(score, settings.thresholds),
    components: Object.fromEntries(Object.entries(components).map(([k, v]) => [k, v === null || v === undefined ? null : Math.round(v * 1000) / 1000])),
    photoEvidence: photo.evidence,
    photoDistance: photo.best ? (photo.evidence === 'match' ? photo.bestUnique : photo.best).dp : null,
    photosMatched: photo.matched || 0,
    photosShared: photo.evidence === 'shared',
    conflicts: penalties.length,
    reasons,
  };
}
