// Foto riutilizzate: la stessa foto (o quasi) in più annunci della STESSA
// piattaforma. Succede con oggetti fotografati insieme (lotti, carte, libri),
// con le varianti (una foto per più misure o colori) e con gli annunci
// ripubblicati. Una corrispondenza trovata solo con foto di questo tipo non
// identifica un oggetto preciso: il punteggio la tratta come prova debole.
// (Calibrato su un archivio Vinted reale: matite di gradazioni diverse e carte
// da gioco diverse con le stesse foto risultavano "duplicati" all'88-94%.)

import { compareImages, popcount32 } from './imagehash.js';

export const SHARED_MIN_SIM = 0.92;

const band16 = (h, band) => (band < 2 ? h[0] >>> (16 - band * 16) : h[1] >>> (16 - (band - 2) * 16)) & 0xffff;
const ham = (A, B) => popcount32((A[0] ^ B[0]) >>> 0) + popcount32((A[1] ^ B[1]) >>> 0);

/**
 * @param {object[]} feats caratteristiche degli annunci (features.js)
 * @returns {Map<string, Set<number>>} id annuncio -> indici delle foto riutilizzate
 */
export function findSharedPhotos(feats, { minSim = SHARED_MIN_SIM, calibration, maxBucket = 400 } = {}) {
  const shared = new Map();
  const mark = (f, i) => { let s = shared.get(f.id); if (!s) { s = new Set(); shared.set(f.id, s); } s.add(i); };
  const groups = new Map();
  for (const f of feats) {
    if (!f.images.length) continue;
    if (!groups.has(f.platform)) groups.set(f.platform, []);
    groups.get(f.platform).push(f);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const buckets = new Map();
    group.forEach((f, li) => f.images.forEach((img, ii) => {
      for (let band = 0; band < 4; band++) {
        const key = band * 65536 + band16(img.p, band);
        let arr = buckets.get(key);
        if (!arr) { arr = []; buckets.set(key, arr); }
        arr.push(li, ii);
      }
    }));
    const checked = new Set();
    for (const arr of buckets.values()) {
      const n = arr.length / 2;
      if (n < 2 || n > maxBucket) continue;
      for (let x = 0; x < n; x++) {
        const la = arr[2 * x]; const ia = arr[2 * x + 1];
        for (let y = x + 1; y < n; y++) {
          const lb = arr[2 * y]; const ib = arr[2 * y + 1];
          if (la === lb) continue;
          const key = la < lb ? `${la}.${ia}|${lb}.${ib}` : `${lb}.${ib}|${la}.${ia}`;
          if (checked.has(key)) continue;
          checked.add(key);
          const A = group[la].images[ia]; const B = group[lb].images[ib];
          if (ham(A.p, B.p) > 16) continue;
          if (compareImages(A, B, calibration).sim >= minSim) { mark(group[la], ia); mark(group[lb], ib); }
        }
      }
    }
  }
  return shared;
}

// Segna sulle foto di un annuncio quelle riutilizzate in altri annunci.
export function applySharedPhotos(f, shared) {
  const s = shared && shared.get(f.id);
  f.images.forEach((img, i) => { img.shared = !!(s && s.has(i)); });
  return f;
}
