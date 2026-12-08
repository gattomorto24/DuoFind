// Hash percettivi delle immagini: aHash, dHash, pHash (DCT) e una firma
// cromatica. Funzioni pure che lavorano su array di pixel RGBA: nessuna
// dipendenza dal DOM, quindi utilizzabili in Web Worker, service worker e test.
//
// Ogni hash è a 64 bit, rappresentato come stringa esadecimale di 16 caratteri
// (comoda da salvare) e convertito in due Uint32 per la distanza di Hamming.

export const HASH_VERSION = 2;

// Luminanza (BT.601) da RGBA.
export function toGray(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return g;
}

// Ridimensionamento per media d'area (box filter esatto) di una regione
// [x0,x1) x [y0,y1) della matrice `src` (larghezza `w`) in una griglia W x H.
// È deterministico e indipendente dal browser, a differenza di drawImage.
export function resizeArea(src, w, h, W, H, x0 = 0, y0 = 0, x1 = w, y1 = h) {
  const out = new Float32Array(W * H);
  const sx = (x1 - x0) / W; const sy = (y1 - y0) / H;
  for (let Y = 0; Y < H; Y++) {
    const fy0 = y0 + Y * sy; const fy1 = fy0 + sy;
    const iy0 = Math.floor(fy0); const iy1 = Math.min(h, Math.ceil(fy1));
    for (let X = 0; X < W; X++) {
      const fx0 = x0 + X * sx; const fx1 = fx0 + sx;
      const ix0 = Math.floor(fx0); const ix1 = Math.min(w, Math.ceil(fx1));
      let sum = 0; let area = 0;
      for (let y = iy0; y < iy1; y++) {
        const wy = Math.min(fy1, y + 1) - Math.max(fy0, y);
        if (wy <= 0) continue;
        const row = y * w;
        for (let x = ix0; x < ix1; x++) {
          const wx = Math.min(fx1, x + 1) - Math.max(fx0, x);
          if (wx <= 0) continue;
          const a = wx * wy;
          sum += src[row + x] * a;
          area += a;
        }
      }
      out[Y * W + X] = area ? sum / area : 0;
    }
  }
  return out;
}

// 64 bit (array di 0/1) -> stringa esadecimale di 16 caratteri.
export function bitsToHex(bits) {
  let s = '';
  for (let i = 0; i < 64; i += 4) s += ((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]).toString(16);
  return s;
}

export function hexToU32(hex) {
  return [parseInt(hex.slice(0, 8), 16) >>> 0, parseInt(hex.slice(8, 16), 16) >>> 0];
}

export function popcount32(x) {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export function hamming(a, b) {
  const A = typeof a === 'string' ? hexToU32(a) : a;
  const B = typeof b === 'string' ? hexToU32(b) : b;
  return popcount32((A[0] ^ B[0]) >>> 0) + popcount32((A[1] ^ B[1]) >>> 0);
}

// aHash: 8x8, bit = pixel > media.
export function aHashFromGray(gray, w, h, r) {
  const s = resizeArea(gray, w, h, 8, 8, r.x0, r.y0, r.x1, r.y1);
  let mean = 0;
  for (const v of s) mean += v;
  mean /= 64;
  return bitsToHex(Array.from(s, (v) => (v > mean ? 1 : 0)));
}

// dHash: 9x8, bit = pixel più luminoso del vicino a destra.
export function dHashFromGray(gray, w, h, r) {
  const s = resizeArea(gray, w, h, 9, 8, r.x0, r.y0, r.x1, r.y1);
  const bits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits.push(s[y * 9 + x] > s[y * 9 + x + 1] ? 1 : 0);
  return bitsToHex(bits);
}

// Tabella dei coseni per la DCT-II 32 punti (solo le prime 8 frequenze).
const N = 32;
const COS = (() => {
  const t = new Float64Array(8 * N);
  for (let u = 0; u < 8; u++) for (let x = 0; x < N; x++) t[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
  return t;
})();

// pHash: immagine 32x32 -> DCT 2D -> blocco 8x8 delle basse frequenze ->
// bit = coefficiente > mediana (DC esclusa dal calcolo della mediana).
export function pHashFromGray(gray, w, h, r) {
  const s = resizeArea(gray, w, h, N, N, r.x0, r.y0, r.x1, r.y1);
  // Righe: T[y][u] = sum_x s[y][x] * cos(u, x)
  const T = new Float64Array(N * 8);
  for (let y = 0; y < N; y++) {
    for (let u = 0; u < 8; u++) {
      let acc = 0;
      const cu = u * N;
      for (let x = 0; x < N; x++) acc += s[y * N + x] * COS[cu + x];
      T[y * 8 + u] = acc;
    }
  }
  // Colonne: C[v][u] = sum_y T[y][u] * cos(v, y)
  const C = new Float64Array(64);
  for (let v = 0; v < 8; v++) {
    const cv = v * N;
    for (let u = 0; u < 8; u++) {
      let acc = 0;
      for (let y = 0; y < N; y++) acc += T[y * 8 + u] * COS[cv + y];
      C[v * 8 + u] = acc;
    }
  }
  const ac = Array.from(C).slice(1).sort((a, b) => a - b);
  const median = (ac[31] + ac[32]) / 2;
  const bits = Array.from(C, (c, i) => (i === 0 ? 1 : c > median ? 1 : 0));
  return bitsToHex(bits);
}

// Firma cromatica: griglia 4x4 di cromaticità (r, g normalizzati sulla somma),
// quindi insensibile alla luminosità. 32 valori in 0..255.
export function chromaSignature(rgba, w, h) {
  const out = new Array(32);
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const x0 = Math.floor((gx * w) / 4); const x1 = Math.floor(((gx + 1) * w) / 4);
      const y0 = Math.floor((gy * h) / 4); const y1 = Math.floor(((gy + 1) * h) / 4);
      let R = 0; let G = 0; let B = 0;
      const step = Math.max(1, Math.floor((x1 - x0) / 24));
      for (let y = y0; y < y1; y += step) {
        for (let x = x0; x < x1; x += step) {
          const p = (y * w + x) * 4;
          R += rgba[p]; G += rgba[p + 1]; B += rgba[p + 2];
        }
      }
      const S = R + G + B || 1;
      const k = (gy * 4 + gx) * 2;
      out[k] = Math.round((R / S) * 255);
      out[k + 1] = Math.round((G / S) * 255);
    }
  }
  return out;
}

// Distanza media fra due firme cromatiche, in [0,1] circa (0 = identiche).
export function chromaDistance(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / (a.length * 255);
}

// Calcola tutti gli hash di un'immagine: sull'immagine intera e su un ritaglio
// centrale (80%), così un leggero ritaglio non impedisce il riconoscimento.
export function computeImageHashes(rgba, w, h) {
  const gray = toGray(rgba, w, h);
  const full = { x0: 0, y0: 0, x1: w, y1: h };
  const mx = w * 0.1; const my = h * 0.1;
  const crop = { x0: mx, y0: my, x1: w - mx, y1: h - my };
  return {
    v: HASH_VERSION,
    p: pHashFromGray(gray, w, h, full),
    d: dHashFromGray(gray, w, h, full),
    a: aHashFromGray(gray, w, h, full),
    pc: pHashFromGray(gray, w, h, crop),
    dc: dHashFromGray(gray, w, h, crop),
    ac: aHashFromGray(gray, w, h, crop),
    c: chromaSignature(rgba, w, h),
  };
}

// Variante "compilata" di un record di hash per confronti veloci.
export function compileHashes(hs) {
  return {
    p: hexToU32(hs.p), d: hexToU32(hs.d), a: hexToU32(hs.a),
    pc: hexToU32(hs.pc), dc: hexToU32(hs.dc), ac: hexToU32(hs.ac),
    c: hs.c,
  };
}

const ham = (A, B) => popcount32((A[0] ^ B[0]) >>> 0) + popcount32((A[1] ^ B[1]) >>> 0);

// Confronta due immagini (hash compilati). Prova le combinazioni
// intero/ritaglio e tiene la migliore. Restituisce le distanze e una
// similarità in [0,1].
export function compareImages(x, y, cal = DEFAULT_IMAGE_CALIBRATION) {
  const combos = [['p', 'd', 'a', 'p', 'd', 'a'], ['pc', 'dc', 'ac', 'p', 'd', 'a'], ['p', 'd', 'a', 'pc', 'dc', 'ac'], ['pc', 'dc', 'ac', 'pc', 'dc', 'ac']];
  let best = null;
  for (const [p1, d1, a1, p2, d2, a2] of combos) {
    const dp = ham(x[p1], y[p2]);
    const dd = ham(x[d1], y[d2]);
    const da = ham(x[a1], y[a2]);
    const comb = cal.wp * dp + cal.wd * dd + cal.wa * da;
    if (!best || comb < best.comb) best = { dp, dd, da, comb };
  }
  const cd = chromaDistance(x.c, y.c);
  let sim = hashDistanceToSimilarity(best.comb, cal);
  // Colori molto diversi abbassano la similarità quando gli hash non sono già
  // quasi identici (stessa forma, colore diverso = probabilmente altro oggetto).
  if (cd !== null && sim < 0.95 && cd > cal.chromaMax) sim *= 0.6;
  return { ...best, chroma: cd, sim };
}

export const DEFAULT_IMAGE_CALIBRATION = { wp: 0.55, wd: 0.3, wa: 0.15, dSame: 5, dDiff: 20, chromaMax: 0.06 };

// Distanza combinata (in bit) -> similarità: 1 sotto dSame, 0 sopra dDiff.
export function hashDistanceToSimilarity(d, cal = DEFAULT_IMAGE_CALIBRATION) {
  if (d <= cal.dSame) return 1;
  if (d >= cal.dDiff) return 0;
  return 1 - (d - cal.dSame) / (cal.dDiff - cal.dSame);
}
