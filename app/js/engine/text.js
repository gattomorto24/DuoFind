// Motore testuale: normalizzazione, estrazione di attributi (marca, taglia,
// colore, modello) e misure di similarità per titoli e descrizioni.
// Funzioni pure, senza DOM: girano nella pagina, nei Web Worker e nei test.

import {
  STOPWORDS, SIZE_MARKERS, COLORS, SYNONYMS, BRAND_INDEX, brandKey, LETTER_SIZES, STANDALONE_LETTER_SIZES,
} from './lexicon.js';

const SIZE_MARKER_SET = new Set(SIZE_MARKERS);
const EU_MARKERS = new Set(['eu', 'eur', 'it', 'fr']);

// ---------------------------------------------------------------- Normalizzazione

export function normalizeText(input) {
  if (input === null || input === undefined) return '';
  let s = String(input).toLowerCase();
  s = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/<[^>]*>/g, ' ') // eventuali tag HTML
    .replace(/&[a-z]+;/g, ' ')
    .replace(/(\w)['’`](\w)/g, '$1$2') // levi's -> levis
    .replace(/(\d)[,](\d)/g, '$1.$2') // 42,5 -> 42.5
    .replace(/(\d)\s*½/g, '$1.5')
    .replace(/n[°º]/g, 'n ')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ') // tiene solo i punti decimali
    .replace(/(\d)(cm|mm|ml|cl|gb|tb|kg|gr|mah|mhz|ghz)(?![a-z])/g, '$1 $2') // 22cm = 22 cm
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

// Testo di servizio di eBay finito negli annunci con il copia-incolla
// (il testo nascosto dei link "si apre in una nuova finestra"), anche troncato.
// Prima le code troncate in fondo al testo (al massimo poche parole dopo
// l'inizio della frase), poi la frase intera ovunque.
const BOILERPLATE = [
  /\bviene aperta una nuova(?: \S+){0,6}$/,
  /\bviene ap[a-z]{0,4}(?: una?(?: n[a-z]{0,4})?)?$/,
  /\bviene aperta una nuova finestra o scheda\b/g,
  /\bopens in a new(?: \S+){0,4}$/,
  /\bopens in a new window or tab\b/g,
  /\bwird in einem neuen fenster oder tab geoffnet\b/g,
  /\bs ouvre dans une nouvelle fenetre ou un nouvel onglet\b/g,
  /\bse abre en una nueva ventana o pestana\b/g,
];
export function stripBoilerplate(normalized) {
  let s = normalized;
  for (const re of BOILERPLATE) s = s.replace(re, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

export const rawTokens = (s) => (s ? stripBoilerplate(normalizeText(s)).split(' ').filter(Boolean) : []);

// Stemming leggero per l'italiano: scarpe/scarpa -> scarp, giacche/giacca -> giacc.
export function stem(t) {
  if (t.length < 5 || !/^[a-z]+$/.test(t)) return t;
  let s = t.replace(/[aeiou]$/, '');
  if (s.endsWith('ch')) s = s.slice(0, -1);
  else if (s.endsWith('gh')) s = s.slice(0, -1);
  return s;
}

// Forma canonica di una parola: colore -> colore canonico, sinonimo -> forma
// comune, altrimenti stemming.
export function canonical(t) {
  const c = COLORS.get(t);
  if (c) return c;
  const syn = SYNONYMS.get(t);
  if (syn) return syn;
  return stem(t);
}

const isNumber = (t) => /^\d+(\.\d+)?$/.test(t);
const isYear = (t) => /^(19[5-9]\d|20[0-4]\d)$/.test(t);

function sizeValue(t) {
  if (isNumber(t)) {
    const v = Number(t);
    if (v >= 0 && v <= 64) return { kind: 'num', value: v };
    return null;
  }
  const l = LETTER_SIZES.get(t);
  if (l) return { kind: 'letter', value: l };
  return null;
}

// Classifica una taglia numerica: <20 = taglie US/UK delle scarpe o taglie
// bambino; >=20 = taglie europee (scarpe 35-48, abbigliamento 38-60).
function numericType(v, marker) {
  if (marker === 'us') return 'us';
  if (marker === 'uk') return 'uk';
  if (EU_MARKERS.has(marker)) return 'eu';
  return v < 20 ? 'small' : 'eu';
}

// ---------------------------------------------------------------- Attributi

// Estrae marca, taglie, colori e codici modello da un testo.
// Restituisce anche i token "puliti" per il confronto (senza parole vuote
// e senza le espressioni di taglia già interpretate).
export function analyzeText(input, { extraBrand = '', extraSize = '', extraColor = '', trailingSize = true } = {}) {
  const toks = rawTokens(input);
  const consumed = new Array(toks.length).fill(false);
  const sizes = [];
  const addSize = (type, value) => {
    const key = `${type}:${value}`;
    if (!sizes.includes(key)) sizes.push(key);
  };

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    // "taglia 42", "tg m", "n 42.5", "eu 42", "us 10.5"
    if (SIZE_MARKER_SET.has(t) && i + 1 < toks.length) {
      let j = i + 1;
      if (SIZE_MARKER_SET.has(toks[j]) && j + 1 < toks.length && ['eu', 'eur', 'it', 'us', 'uk', 'fr'].includes(toks[j])) j++; // "taglia eu 42"
      const sv = sizeValue(toks[j]);
      if (sv && !(sv.kind === 'num' && isYear(toks[j]))) {
        const marker = ['eu', 'eur', 'it', 'us', 'uk', 'fr'].includes(toks[j - 1]) ? toks[j - 1] : t;
        if (sv.kind === 'num') addSize(numericType(sv.value, marker), sv.value);
        else addSize('letter', sv.value);
        for (let k = i; k <= j; k++) consumed[k] = true;
        i = j;
        continue;
      }
    }
    // "42 eu", "10.5 us"
    if (isNumber(t) && i + 1 < toks.length && ['eu', 'eur', 'us', 'uk'].includes(toks[i + 1])) {
      const v = Number(t);
      if (v > 0 && v <= 64) {
        addSize(numericType(v, toks[i + 1]), v);
        consumed[i] = consumed[i + 1] = true;
        i++;
        continue;
      }
    }
    // Taglie in lettere senza indicatore: xs, xl, xxl ...
    if (STANDALONE_LETTER_SIZES.has(t)) {
      addSize('letter', LETTER_SIZES.get(t));
      consumed[i] = true;
      continue;
    }
    // Jeans: w32 (vita), l34 (lunghezza)
    let m = t.match(/^w(\d{2})$/);
    if (m) { addSize('waist', Number(m[1])); consumed[i] = true; continue; }
    m = t.match(/^l(\d{2})$/);
    if (m && /^w\d{2}$/.test(toks[i - 1] || '')) { consumed[i] = true; continue; }
    // Bambini: "10 anni", "18 mesi"
    if (isNumber(t) && ['anni', 'anno', 'years', 'yrs', 'y', 'mesi', 'months'].includes(toks[i + 1])) {
      const unit = ['mesi', 'months'].includes(toks[i + 1]) ? 'm' : 'y';
      addSize('age', `${Number(t)}${unit}`);
      consumed[i] = consumed[i + 1] = true;
      i++;
      continue;
    }
    // Mezze taglie scritte da sole (42.5): sono quasi sempre taglie di scarpe.
    if (/^\d{2}\.5$/.test(t)) {
      const v = Number(t);
      if (v >= 30 && v <= 50) { addSize('eu', v); consumed[i] = true; continue; }
    }
  }

  // Numero "nudo" in fondo al titolo ("Nike Air Max 270 nere 42"): se è
  // nell'intervallo delle taglie europee e non c'è un'altra taglia, è una taglia.
  // (Solo per i titoli: nelle descrizioni sarebbe troppo ambiguo.)
  if (trailingSize && !sizes.length && toks.length >= 3) {
    let i = toks.length - 1;
    if (COLORS.has(toks[i]) || STOPWORDS.has(toks[i])) i--;
    const t = toks[i];
    if (i > 0 && !consumed[i] && /^\d{2}(\.5)?$/.test(t) && !isNumber(toks[i - 1])) {
      const v = Number(t);
      if (v >= 34 && v <= 50) { addSize('eu', v); consumed[i] = true; }
    }
  }

  // Marche (anche composte, es. "the north face").
  const brands = new Set();
  for (let i = 0; i < toks.length; i++) {
    const cands = BRAND_INDEX.get(toks[i]);
    if (!cands) continue;
    for (const parts of cands) {
      let ok = true;
      for (let k = 1; k < parts.length; k++) if (toks[i + k] !== parts[k]) { ok = false; break; }
      if (ok) { brands.add(parts.join(' ')); i += parts.length - 1; break; }
    }
  }

  const colors = new Set();
  const models = new Set();
  const tokens = [];
  for (let i = 0; i < toks.length; i++) {
    if (consumed[i]) continue;
    const t = toks[i];
    if (COLORS.has(t)) colors.add(COLORS.get(t));
    if (/\d/.test(t) && t.length >= 2 && !isYear(t) && !/^\d+\.\d+$/.test(t)) {
      // Codici modello: 270, 501, ah8050, ps5 ... (esclusi i prezzi seguiti da "euro")
      const next = toks[i + 1];
      if (next !== 'euro' && next !== 'eur') models.add(t);
    }
    if (t.length < 2 && !/\d/.test(t)) continue;
    if (STOPWORDS.has(t)) continue;
    if (SIZE_MARKER_SET.has(t)) continue;
    tokens.push(canonical(t));
  }

  // Valori strutturati forniti a parte (colonne "Marca", "Taglia", "Colore").
  if (extraBrand) {
    const b = normalizeText(extraBrand);
    if (b) {
      const inner = analyzeText(b).brands;
      if (inner.length) inner.forEach((x) => brands.add(x)); else brands.add(b);
    }
  }
  if (extraSize) {
    const sz = analyzeText(`taglia ${extraSize}`).sizes;
    sz.forEach((x) => { if (!sizes.includes(x)) sizes.push(x); });
  }
  if (extraColor) rawTokens(extraColor).forEach((t) => { if (COLORS.has(t)) colors.add(COLORS.get(t)); });

  return { tokens, brands: [...brands], sizes, colors: [...colors], models: [...models] };
}

// ---------------------------------------------------------------- Similarità

// Frequenze dei documenti -> pesi IDF. `docs` è un array di array di token.
export function buildIdf(docs) {
  const df = new Map();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
  const N = Math.max(1, docs.length);
  const idf = new Map();
  for (const [t, n] of df) idf.set(t, Math.log(1 + N / n));
  return { idf, df, N, unknown: Math.log(1 + N) };
}

const weightOf = (t, model) => (model ? (model.idf.get(t) ?? model.unknown) : 1);

// Distanza di edit <= 1 (con trasposizione): tollera piccoli errori di battitura.
export function within1Edit(a, b) {
  if (a === b) return true;
  const la = a.length; const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i++;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // sostituzione
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // trasposizione
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

// Similarità pesata fra due insiemi di token, con corrispondenza "morbida"
// per gli errori di battitura e per le parole incollate (airmax = air + max).
export function tokenSetSimilarity(aTokens, bTokens, model) {
  const A = [...new Set(aTokens)];
  const B = [...new Set(bTokens)];
  if (!A.length || !B.length) return { score: 0, common: [] };
  const bSet = new Set(B);
  const usedB = new Set();
  const common = [];
  let wCommon = 0;
  const unmatchedA = [];
  for (const t of A) {
    if (bSet.has(t)) { usedB.add(t); common.push(t); wCommon += weightOf(t, model); } else unmatchedA.push(t);
  }
  const leftB = B.filter((t) => !usedB.has(t));
  for (const t of unmatchedA) {
    if (t.length < 4 || /^\d+$/.test(t)) continue;
    const hit = leftB.find((u) => !usedB.has(u) && u.length >= 4 && !/^\d+$/.test(u) && within1Edit(t, u));
    if (hit) { usedB.add(hit); common.push(t); wCommon += 0.9 * Math.min(weightOf(t, model), weightOf(hit, model)); }
  }
  // Parole incollate: "airmax" in A corrisponde a "air"+"max" in B e viceversa.
  const glue = (X, Yset) => {
    for (const t of X) {
      if (t.length < 5) continue;
      for (let k = 2; k <= t.length - 2; k++) {
        const p = t.slice(0, k); const q = t.slice(k);
        if (Yset.has(p) && Yset.has(q)) { common.push(t); wCommon += 0.8 * weightOf(t, model); break; }
      }
    }
  };
  const restA = unmatchedA.filter((t) => !common.includes(t));
  const restB = B.filter((t) => !usedB.has(t));
  glue(restA, new Set(restB));
  glue(restB, new Set(restA));
  const wA = A.reduce((s, t) => s + weightOf(t, model), 0);
  const wB = B.reduce((s, t) => s + weightOf(t, model), 0);
  const union = wA + wB - wCommon;
  const jaccard = union > 0 ? wCommon / union : 0;
  const containment = Math.min(wA, wB) > 0 ? wCommon / Math.min(wA, wB) : 0;
  return { score: Math.min(1, 0.5 * jaccard + 0.5 * containment), common, jaccard, containment };
}

// Trigrammi di carattere (con bordi) delle parole di un titolo.
export function trigramMap(tokens) {
  const m = new Map();
  for (const t of new Set(tokens)) {
    const s = ` ${t} `;
    for (let i = 0; i + 3 <= s.length; i++) {
      const g = s.slice(i, i + 3);
      m.set(g, (m.get(g) || 0) + 1);
    }
  }
  return m;
}

// Dice sui trigrammi: robusto a parole spezzate o incollate.
// Accetta i token oppure le mappe di trigrammi già calcolate (più veloce).
export function trigramDice(aTokens, bTokens, aGrams = null, bGrams = null) {
  const A = aGrams || trigramMap(aTokens);
  const B = bGrams || trigramMap(bTokens);
  let inter = 0; let na = 0; let nb = 0;
  for (const [g, c] of A) { na += c; const cb = B.get(g); if (cb) inter += Math.min(c, cb); }
  for (const c of B.values()) nb += c;
  return na + nb ? (2 * inter) / (na + nb) : 0;
}

export function titleSimilarity(aTokens, bTokens, model, aGrams = null, bGrams = null) {
  if (!aTokens.length || !bTokens.length) return null;
  const tok = tokenSetSimilarity(aTokens, bTokens, model);
  const tri = trigramDice(aTokens, bTokens, aGrams, bGrams);
  return { score: Math.min(1, 0.75 * tok.score + 0.25 * tri), common: tok.common, token: tok.score, trigram: tri };
}

// Vettore TF per una descrizione.
export function termFreq(tokens) {
  const m = new Map();
  for (const t of tokens) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

// Insieme di "shingle" (sequenze di 3 parole) per riconoscere testi copiati.
export function shingles(tokens, k = 3) {
  const out = new Set();
  for (let i = 0; i + k <= tokens.length; i++) out.add(tokens.slice(i, i + k).join(' '));
  return out;
}

export function cosineTfIdf(tfA, tfB, model) {
  let dot = 0; let na = 0; let nb = 0;
  for (const [t, c] of tfA) {
    const w = c * weightOf(t, model);
    na += w * w;
    if (tfB.has(t)) dot += w * tfB.get(t) * weightOf(t, model);
  }
  for (const [t, c] of tfB) { const w = c * weightOf(t, model); nb += w * w; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function jaccard(A, B) {
  if (!A.size || !B.size) return 0;
  let inter = 0;
  const [small, big] = A.size < B.size ? [A, B] : [B, A];
  for (const x of small) if (big.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

// Similarità fra descrizioni. null se una delle due è vuota o troppo corta
// (in quel caso il peso della descrizione viene ridistribuito).
export function descriptionSimilarity(a, b, model) {
  if (!a || !b || a.tokens.length < 3 || b.tokens.length < 3) return null;
  const cos = cosineTfIdf(a.tf, b.tf, model);
  const sh = jaccard(a.shingles, b.shingles);
  return { score: Math.min(1, Math.max(cos, Math.min(1, sh * 1.25))), cosine: cos, shingle: sh };
}

// ---------------------------------------------------------------- Conflitti di attributi

const sizeTypes = (sizes) => {
  const m = new Map();
  for (const s of sizes) {
    const i = s.indexOf(':');
    const type = s.slice(0, i);
    if (!m.has(type)) m.set(type, new Set());
    m.get(type).add(s.slice(i + 1));
  }
  return m;
};

// Confronta gli attributi estratti. Un conflitto c'è solo quando entrambi gli
// annunci dichiarano esplicitamente un valore e i valori non si sovrappongono.
export function compareAttributes(a, b) {
  const out = { sameBrand: [], brandConflict: null, sameSize: [], sizeConflict: null, sameColor: [], colorConflict: null, modelConflict: null, sameModel: [] };
  if (a.brands.length && b.brands.length) {
    const kb = new Set(b.brands.map(brandKey));
    const common = a.brands.filter((x) => kb.has(brandKey(x)));
    if (common.length) out.sameBrand = common;
    else out.brandConflict = [a.brands.join(', '), b.brands.join(', ')];
  }
  if (a.sizes.length && b.sizes.length) {
    const ta = sizeTypes(a.sizes); const tb = sizeTypes(b.sizes);
    let compared = false; let match = false;
    const conflicts = [];
    for (const [type, va] of ta) {
      const vb = tb.get(type);
      if (!vb) continue;
      compared = true;
      const inter = [...va].filter((v) => vb.has(v));
      if (inter.length) { match = true; out.sameSize.push(...inter.map((v) => `${v}`)); } else conflicts.push([[...va].join('/'), [...vb].join('/')]);
    }
    if (compared && !match && conflicts.length) out.sizeConflict = conflicts[0];
  }
  if (a.colors.length && b.colors.length) {
    const common = a.colors.filter((c) => b.colors.includes(c) || c === 'multicolore');
    const multi = a.colors.includes('multicolore') || b.colors.includes('multicolore');
    if (common.length) out.sameColor = common;
    else if (!multi) out.colorConflict = [a.colors.join(', '), b.colors.join(', ')];
  }
  if (a.models.length && b.models.length) {
    const common = a.models.filter((x) => b.models.includes(x));
    const onlyA = a.models.filter((x) => !b.models.includes(x));
    const onlyB = b.models.filter((x) => !a.models.includes(x));
    if (common.length) {
      out.sameModel = common;
      // Stessa linea di prodotto ma varianti diverse: "1500 7b" / "1500 5b", "iphone 15 128gb" / "256gb".
      if (onlyA.length && onlyB.length) out.modelConflict = [onlyA.join(', '), onlyB.join(', ')];
    } else if (out.sameBrand.length) out.modelConflict = [a.models.join(', '), b.models.join(', ')];
  }
  return out;
}
