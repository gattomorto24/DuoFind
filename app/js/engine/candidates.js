// Generazione dei candidati: evita di valutare in modo completo tutte le
// coppie possibili (con 2.500 + 2.500 annunci sarebbero 6,25 milioni).
//  - testo: indice invertito sulle parole del titolo, pesate con IDF;
//  - foto di copertina: confronto diretto dei pHash (operazioni bit a bit,
//    milioni al secondo) con le varianti intero/ritaglio;
//  - tutte le altre foto: indice LSH a 4 bande da 16 bit sui pHash.
// Solo le coppie candidate vengono poi valutate dal punteggio completo.

import { popcount32 } from './imagehash.js';

const ham = (A, B) => popcount32((A[0] ^ B[0]) >>> 0) + popcount32((A[1] ^ B[1]) >>> 0);
const band16 = (h, band) => (band < 2 ? h[0] >>> (16 - band * 16) : h[1] >>> (16 - (band - 2) * 16)) & 0xffff;

// Candidati testuali: per ogni annuncio di A, gli annunci di B con più peso IDF in comune.
export function textCandidates(A, B, titleModel, { maxText = 25, minTextOverlap = 0.18 } = {}) {
  const N = titleModel.N;
  const maxDf = Math.max(40, Math.floor(N * 0.08)); // parole troppo comuni non generano candidati
  const index = new Map();
  B.forEach((f, j) => {
    for (const t of new Set(f.titleTokens)) {
      if ((titleModel.df.get(t) || 0) > maxDf) continue;
      if (!index.has(t)) index.set(t, []);
      index.get(t).push(j);
    }
  });
  const out = [];
  A.forEach((f, i) => {
    const toks = [...new Set(f.titleTokens)];
    const total = toks.reduce((s, t) => s + (titleModel.idf.get(t) ?? titleModel.unknown), 0);
    if (!total) return;
    const acc = new Map();
    for (const t of toks) {
      const post = index.get(t);
      if (!post) continue;
      const w = titleModel.idf.get(t) ?? titleModel.unknown;
      for (const j of post) acc.set(j, (acc.get(j) || 0) + w);
    }
    const list = [...acc].filter(([, w]) => w / total >= minTextOverlap).sort((x, y) => y[1] - x[1]).slice(0, maxText);
    for (const [j] of list) out.push([i, j]);
  });
  return out;
}

function minImageDistance(fa, fb) {
  let min = 64;
  for (const x of fa.images) {
    for (const y of fb.images) {
      const d = Math.min(ham(x.p, y.p), ham(x.pc, y.p), ham(x.p, y.pc), ham(x.pc, y.pc));
      if (d < min) min = d;
    }
  }
  return min;
}

// Tiene solo i K vicini più prossimi: con molte foto simili fra loro (stesso
// sfondo, prodotti dello stesso tipo) le coppie sotto soglia crescerebbero
// con il quadrato del numero di annunci.
class TopK {
  constructor(k) { this.k = k; this.items = []; }
  push(idx, d) {
    const it = this.items;
    if (it.length === this.k && d >= it[it.length - 1][1]) return;
    let p = it.length;
    while (p > 0 && it[p - 1][1] > d) p--;
    it.splice(p, 0, [idx, d]);
    if (it.length > this.k) it.pop();
  }
}

export function imageCandidates(A, B, { imageMaxDistance = 20, maxImage = 12 } = {}) {
  const out = [];
  const found = new Set();
  const add = (i, j) => { const k = i * B.length + j; if (!found.has(k)) { found.add(k); out.push([i, j]); } };
  const nearA = A.map(() => new TopK(maxImage));
  const nearB = B.map(() => new TopK(maxImage));

  // 1) Copertine: confronto diretto, con array tipizzati.
  const pack = (F) => {
    const arr = new Uint32Array(F.length * 4);
    const has = new Uint8Array(F.length);
    F.forEach((f, i) => {
      const c = f.images[0];
      if (!c) return;
      has[i] = 1;
      arr[i * 4] = c.p[0]; arr[i * 4 + 1] = c.p[1]; arr[i * 4 + 2] = c.pc[0]; arr[i * 4 + 3] = c.pc[1];
    });
    return { arr, has };
  };
  const PA = pack(A); const PB = pack(B);
  const max = imageMaxDistance;
  for (let i = 0; i < A.length; i++) {
    if (!PA.has[i]) continue;
    const a0 = PA.arr[i * 4]; const a1 = PA.arr[i * 4 + 1]; const c0 = PA.arr[i * 4 + 2]; const c1 = PA.arr[i * 4 + 3];
    for (let j = 0; j < B.length; j++) {
      if (!PB.has[j]) continue;
      const b0 = PB.arr[j * 4]; const b1 = PB.arr[j * 4 + 1]; const d0 = PB.arr[j * 4 + 2]; const d1 = PB.arr[j * 4 + 3];
      const d = Math.min(
        popcount32((a0 ^ b0) >>> 0) + popcount32((a1 ^ b1) >>> 0),
        popcount32((c0 ^ b0) >>> 0) + popcount32((c1 ^ b1) >>> 0),
        popcount32((a0 ^ d0) >>> 0) + popcount32((a1 ^ d1) >>> 0),
        popcount32((c0 ^ d0) >>> 0) + popcount32((c1 ^ d1) >>> 0),
      );
      if (d <= max) { nearA[i].push(j, d); nearB[j].push(i, d); }
    }
  }

  // 2) Tutte le foto: LSH a 4 bande da 16 bit (distanza <= 3 sempre trovata,
  //    distanze 4-10 trovate con buona probabilità), poi verifica esatta.
  const buckets = new Map();
  B.forEach((f, j) => {
    for (const img of f.images) {
      for (const h of [img.p, img.pc]) {
        for (let band = 0; band < 4; band++) {
          const key = band * 65536 + band16(h, band);
          let arr = buckets.get(key);
          if (!arr) { arr = []; buckets.set(key, arr); }
          if (arr[arr.length - 1] !== j) arr.push(j);
        }
      }
    }
  });
  A.forEach((f, i) => {
    if (!f.images.length) return;
    const seen = new Set();
    for (const img of f.images) {
      for (const h of [img.p, img.pc]) {
        for (let band = 0; band < 4; band++) {
          const arr = buckets.get(band * 65536 + band16(h, band));
          if (arr) for (const j of arr) seen.add(j);
        }
      }
    }
    for (const j of seen) {
      const d = minImageDistance(f, B[j]);
      if (d <= max) { nearA[i].push(j, d); nearB[j].push(i, d); }
    }
  });
  nearA.forEach((t, i) => t.items.forEach(([j]) => add(i, j)));
  nearB.forEach((t, j) => t.items.forEach(([i]) => add(i, j)));
  return out;
}
