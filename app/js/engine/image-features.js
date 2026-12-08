// Decodifica di un'immagine (Blob) e calcolo di hash + miniatura.
// Usa createImageBitmap e OffscreenCanvas: funziona nella pagina, nei Web
// Worker e nel service worker dell'estensione.

import { computeImageHashes } from './imagehash.js';

const HASH_SIDE = 256; // lato massimo dell'immagine usata per gli hash

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

async function toBlob(c, type, quality) {
  if (c.convertToBlob) return c.convertToBlob({ type, quality });
  return new Promise((resolve) => c.toBlob(resolve, type, quality));
}

function fit(w, h, max) {
  const s = Math.min(1, max / Math.max(w, h));
  return [Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s))];
}

// Disegna in passi successivi (al massimo dimezzando) per una riduzione pulita.
function drawScaled(bitmap, w, h) {
  let srcW = bitmap.width; let srcH = bitmap.height;
  let source = bitmap;
  while (srcW / 2 > w && srcH / 2 > h) {
    const nw = Math.round(srcW / 2); const nh = Math.round(srcH / 2);
    const c = canvas(nw, nh);
    const cx = c.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(source, 0, 0, nw, nh);
    source = c; srcW = nw; srcH = nh;
  }
  const c = canvas(w, h);
  const cx = c.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(source, 0, 0, w, h);
  return c;
}

/**
 * @param {Blob} blob
 * @param {{thumb?: number|false, quality?: number}} opts
 * @returns {Promise<{hashes: object, thumb: Blob|null, width: number, height: number}>}
 */
export async function imageFeaturesFromBlob(blob, { thumb = 240, quality = 0.78 } = {}) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch (e) {
    throw new Error(`Immagine non leggibile (${blob.type || 'formato sconosciuto'})`);
  }
  try {
    const width = bitmap.width; const height = bitmap.height;
    if (width < 8 || height < 8) throw new Error('Immagine troppo piccola');
    const [hw, hh] = fit(width, height, HASH_SIDE);
    const hc = drawScaled(bitmap, hw, hh);
    const data = hc.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, hw, hh).data;
    const hashes = computeImageHashes(data, hw, hh);
    let thumbBlob = null;
    if (thumb) {
      const [tw, th] = fit(width, height, thumb);
      const tc = drawScaled(bitmap, tw, th);
      thumbBlob = await toBlob(tc, 'image/jpeg', quality);
    }
    return { hashes, thumb: thumbBlob, width, height };
  } finally {
    bitmap.close?.();
  }
}

// Scarica un'immagine e ne restituisce il Blob. Gli errori di rete o CORS
// vengono segnalati con un codice, così il chiamante può usare un'alternativa
// (per esempio chiedere all'estensione di scaricarla).
export async function fetchImageBlob(url, { timeoutMs = 20000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.code = 'http'; throw e; }
    const blob = await res.blob();
    if (blob.type && !blob.type.startsWith('image/')) { const e = new Error(`Non è un'immagine (${blob.type})`); e.code = 'type'; throw e; }
    return blob;
  } catch (e) {
    if (e.code) throw e;
    const err = new Error(e.name === 'AbortError' ? 'Tempo scaduto' : 'Download bloccato (rete o CORS)');
    err.code = e.name === 'AbortError' ? 'timeout' : 'network';
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
