// Trasferimento dei dati dall'app aperta da http://localhost all'estensione.
// Il database di una pagina dipende dal suo indirizzo: quello di localhost non
// è visibile all'estensione. Una volta copiati, DuoFind si apre dall'icona
// dell'estensione, si aggiorna anche a scheda chiusa e non serve più il server.
// I dati di localhost restano dove sono (copia di sicurezza).

import { getAll } from '../db/db.js';
import * as repo from '../db/repo.js';
import { request } from './extension-client.js';

const CHUNK_CHARS = 3 * 1024 * 1024; // per messaggio
const CHUNK_RECORDS = 800;
// Prima le impostazioni (profili), per ultime le immagini (le più pesanti).
export const MOVE_ORDER = ['settings', 'meta', 'decisions', 'imports', 'listings', 'matches', 'items', 'images'];
const LOCAL_META = new Set(['movedToExtension']);

const blobToDataUrl = (b) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(b);
});

/** Valore trasferibile come JSON: i Blob diventano { __blob: dataURL }. */
export async function encodeValue(v) {
  if (v instanceof Blob) return { __blob: await blobToDataUrl(v) };
  if (Array.isArray(v)) return Promise.all(v.map(encodeValue));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'function' || x === undefined) continue;
      out[k] = await encodeValue(x);
    }
    return out;
  }
  return v;
}

/**
 * Copia tutto il database di questa pagina nell'estensione.
 * @param {{onProgress?: Function, send?: Function}} opts
 * @returns {Promise<object>} quanti record per archivio
 */
export async function moveToExtension({ onProgress = () => {}, send = request } = {}) {
  const data = {};
  for (const store of MOVE_ORDER) data[store] = await getAll(store);
  data.meta = data.meta.filter((m) => !LOCAL_META.has(m.key));
  const total = MOVE_ORDER.reduce((s, k) => s + data[k].length, 0);
  const counts = {};
  let done = 0;
  for (const store of MOVE_ORDER) {
    counts[store] = data[store].length;
    let batch = []; let chars = 0;
    const flush = async () => {
      if (!batch.length) return;
      await send('importRecords', { store, records: batch }, 180000);
      batch = []; chars = 0;
    };
    for (const rec of data[store]) {
      const enc = await encodeValue(rec);
      const size = typeof enc.blob?.__blob === 'string' ? enc.blob.__blob.length + 400 : JSON.stringify(enc).length;
      if (batch.length && (chars + size > CHUNK_CHARS || batch.length >= CHUNK_RECORDS)) await flush();
      batch.push(enc);
      chars += size;
      done++;
      if (done % 50 === 0 || done === total) onProgress({ done, total, store });
    }
    await flush();
    data[store] = null; // memoria
  }
  await send('importDone', { origin: location.origin, counts }, 30000);
  await repo.setMeta('movedToExtension', { at: new Date().toISOString(), counts });
  return counts;
}
