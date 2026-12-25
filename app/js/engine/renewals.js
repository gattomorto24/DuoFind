// Annunci rinnovati: un annuncio che non si trova più, ma di cui sulla stessa
// piattaforma c'è un altro annuncio con le stesse foto e lo stesso titolo.
// Succede quando un'inserzione viene rimessa in vendita: cambia il link, non
// l'oggetto. Il link e il numero dell'annuncio qui non contano: contano foto,
// titolo, marca, taglia, colore e numeri scritti nel titolo.
//
// Esiti per ogni annuncio sparito:
//  - sure: true   è ancora in vendita con un altro link;
//  - sure: false  gli assomiglia, ma decide l'utente (why dice perché);
//  - nessuna voce: non c'è niente di uguale.

import { titleSimilarity, compareAttributes, normalizeText, tokenSetSimilarity } from './text.js';
import { comparePhotos } from './scoring.js';
import { textCandidates, imageCandidates } from './candidates.js';

const DAY = 86400000;
// Il nuovo annuncio può comparire qualche giorno prima che il vecchio sparisca.
const RELIST_WINDOW = 7 * DAY;

export const RENEWAL = { sameTitle: 0.8, similarTitle: 0.4, samePhoto: 0.85, strongPhoto: 0.95, swappedTitle: 0.85 };

const time = (iso) => Date.parse(iso || '') || 0;
const words = (title) => normalizeText(title || '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const numbers = (list) => [...new Set(list.filter((w) => /\d/.test(w)))].sort().join(' ');

/** Confronto di due annunci della stessa piattaforma. null: sono oggetti diversi. */
export function compareSamePlatform(A, B, a, b, { titleModel, settings }) {
  const title = titleSimilarity(A.titleTokens, B.titleTokens, titleModel, A.titleGrams, B.titleGrams);
  if (!title) return null;
  const photo = comparePhotos(A, B, settings.image.calibration);
  const attrs = compareAttributes(A.attrs, B.attrs);
  const wa = words(a.title); const wb = words(b.title);
  const exact = [...wa].sort().join(' ') === [...wb].sort().join(' ');
  const conflict = !!(attrs.brandConflict || attrs.sizeConflict || attrs.colorConflict || attrs.modelConflict) || numbers(wa) !== numbers(wb);
  // Parole diverse da entrambe le parti («Pikachu» / «Charizard»), non solo aggiunte.
  const common = tokenSetSimilarity(A.titleTokens, B.titleTokens, titleModel).common;
  const left = (x) => new Set(x.titleTokens.filter((t) => !common.includes(t))).size;
  const swapped = !exact && left(A) > 0 && left(B) > 0;
  const fresh = time(b.createdAt) >= time(a.goneSince) - RELIST_WINDOW;
  const sim = photo.evidence === 'none' ? null : photo.best.sim;
  const photoMatch = photo.evidence === 'match';
  const base = { photo: sim === null ? null : Math.round(sim * 100), title: Math.round((exact ? 1 : title.score) * 100) };
  const out = (sure, why) => ({ ...base, sure, why, rank: (sim ?? 0.5) + (exact ? 1 : title.score) });
  const R = RENEWAL;

  if (exact && photoMatch) return out(true, 'same');
  if (photoMatch && sim >= R.samePhoto && !conflict) {
    if (!swapped && title.score >= R.sameTitle) return out(true, 'same');
    if (swapped && fresh && sim >= R.strongPhoto && title.score >= R.swappedTitle) return out(true, 'same');
  }
  // C'erano tutti e due nello stesso momento, con titoli diversi: due oggetti.
  if (!fresh) return !conflict && !swapped && (exact || title.score >= R.sameTitle) && photo.evidence === 'none' ? out(false, 'nophoto') : null;
  // Comparso quando l'altro spariva, con la stessa foto: vale la pena chiedere.
  if (photoMatch && (title.score >= R.similarTitle || sim >= R.strongPhoto)) return out(false, 'title');
  if (!conflict && (exact || title.score >= R.sameTitle)) return out(false, photo.evidence === 'none' ? 'nophoto' : 'photo');
  return null;
}

/**
 * @param {object[]} feats caratteristiche (features.js), prima di segnare le foto riutilizzate
 * @param {Map<string, object>} info dati ridotti per id: title, createdAt, gone, goneSince, twin, renewal, notRenewal
 * @returns {{oldId: string, id: string, sure: boolean, why: string, photo: number|null, title: number|null, by: string, twin: string|null}[]}
 */
export function findRenewals(feats, info, ctx) {
  const out = [];
  const byPlatform = new Map();
  for (const f of feats) {
    if (!byPlatform.has(f.platform)) byPlatform.set(f.platform, []);
    byPlatform.get(f.platform).push(f);
  }
  for (const list of byPlatform.values()) {
    const live = list.filter((f) => !info.get(f.id).gone);
    const open = [];
    for (const f of list) {
      const l = info.get(f.id);
      if (!l.gone) continue;
      // Già riconosciuto (da DuoFind o da te): resta così finché l'altro annuncio è in archivio.
      const r = l.renewal;
      const target = r?.sure && !(l.notRenewal || []).includes(r.id) ? info.get(r.id) : null;
      if (target && target.platform === l.platform && target.id !== l.id) out.push({ ...r, oldId: l.id, twin: r.twin || l.twin || null });
      else open.push(f);
    }
    if (!open.length || !live.length) continue;

    const pairs = new Set();
    const add = ([i, j]) => pairs.add(i * live.length + j);
    textCandidates(open, live, ctx.titleModel, ctx.settings.candidates).forEach(add);
    imageCandidates(open, live, ctx.settings.candidates).forEach(add);
    const byTitle = new Map();
    const key = (f) => words(info.get(f.id).title).sort().join(' ');
    live.forEach((f, j) => { const k = key(f); if (k) byTitle.set(k, [...(byTitle.get(k) || []), j]); });
    open.forEach((f, i) => (byTitle.get(key(f)) || []).forEach((j) => add([i, j])));

    const scored = [];
    for (const p of pairs) {
      const A = open[Math.floor(p / live.length)]; const B = live[p % live.length];
      const a = info.get(A.id); const b = info.get(B.id);
      if ((a.notRenewal || []).includes(B.id)) continue;
      const r = compareSamePlatform(A, B, a, b, ctx);
      if (r) scored.push({ a, b, r });
    }
    scored.sort((x, y) => (y.r.sure - x.r.sure) || (y.r.rank - x.r.rank) || (time(y.b.createdAt) - time(x.b.createdAt)) || (x.b.id < y.b.id ? -1 : 1));

    // Un annuncio in vendita vale per un solo oggetto collegato all'altra
    // piattaforma: con due pezzi uguali, se uno sparisce l'altro non lo copre.
    const covers = new Map(live.map((f) => [f.id, info.get(f.id).twin || null]));
    const best = new Map();
    for (const { a, b, r } of scored) {
      if (best.get(a.id)?.sure) continue;
      const busy = r.sure && a.twin && covers.get(b.id) && covers.get(b.id) !== a.twin;
      if (r.sure && !busy) {
        if (a.twin) covers.set(b.id, a.twin);
        best.set(a.id, { ...r, id: b.id });
      } else if (!best.has(a.id)) best.set(a.id, { ...r, id: b.id, sure: false, why: busy ? 'copy' : r.why });
    }
    for (const [oldId, { rank, ...r }] of best) out.push({ ...r, oldId, by: 'auto', twin: info.get(oldId).twin || null });
  }
  return out;
}

/** Ultimo annuncio della catena (rinnovato più volte). */
export function renewalEnd(id, renewalOf) {
  const seen = new Set();
  let at = id;
  while (renewalOf.has(at) && !seen.has(at)) { seen.add(at); at = renewalOf.get(at); }
  return at;
}
