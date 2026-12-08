// Comunicazione fra l'app e l'estensione Chrome DuoFind.
//  - App aperta dall'estensione (chrome-extension://...): stesso database,
//    nessuna sincronizzazione necessaria; i messaggi vanno al service worker.
//  - App aperta da http://localhost: un content script dell'estensione
//    ("ponte") inoltra le richieste tramite window.postMessage.

export const inExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id && location.protocol === 'chrome-extension:';

let seq = 0;
const pending = new Map();
let bridgeInfo = null;

if (!inExtension && typeof window !== 'undefined') {
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== 'duofind-ext') return;
    const { id, type } = e.data;
    if (type === 'hello') { bridgeInfo = { version: e.data.version }; return; }
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data.result);
  });
}

function viaBridge(type, payload = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const id = `r${++seq}`;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('L\'estensione non risponde')); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    window.postMessage({ source: 'duofind-app', id, type, payload }, location.origin);
  });
}

function viaRuntime(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...payload }, (res) => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else if (res && res.error) reject(new Error(res.error));
      else resolve(res);
    });
  });
}

export function request(type, payload, timeoutMs) {
  return inExtension ? viaRuntime(type, payload) : viaBridge(type, payload, timeoutMs);
}

// Verifica la presenza dell'estensione.
export async function detectExtension() {
  if (inExtension) return { available: true, mode: 'extension', version: chrome.runtime.getManifest().version };
  try {
    const r = await viaBridge('ping', {}, 1200);
    return { available: true, mode: 'bridge', version: r?.version || bridgeInfo?.version || '?' };
  } catch {
    return { available: false, mode: 'none' };
  }
}

const dataUrlToBlob = async (u) => (await fetch(u)).blob();

// Chiede all'estensione di scaricare una foto (serve quando il sito non
// consente il download diretto, per esempio le foto di Vinted).
export async function fetchImageViaExtension(url) {
  const r = await request('fetchImage', { url }, 30000);
  if (!r || !r.dataUrl) throw new Error('Foto non disponibile tramite l\'estensione');
  return dataUrlToBlob(r.dataUrl);
}

// Modalità ponte: copia nel database di questa pagina gli annunci acquisiti
// con l'estensione (con hash e miniature già calcolati).
export async function pullFromExtension(repo, { onProgress = () => {} } = {}) {
  let offset = 0; const limit = 40;
  let total = null;
  const res = { added: 0, updated: 0, unchanged: 0 };
  for (;;) {
    const page = await request('exportListings', { offset, limit }, 60000);
    if (total === null) total = page.total;
    const records = page.listings || [];
    for (const [id, dataUrl] of Object.entries(page.thumbs || {})) {
      const l = records.find((x) => id.startsWith(`thumb:${x.id}:`));
      await repo.putImage({ id, listingId: l ? l.id : null, kind: 'thumb', blob: await dataUrlToBlob(dataUrl), createdAt: new Date().toISOString() });
    }
    const r = await repo.upsertListings(records.map((l) => ({ ...l, source: 'extension' })), { source: 'extension' });
    res.added += r.added; res.updated += r.updated; res.unchanged += r.unchanged;
    offset += records.length;
    onProgress({ done: offset, total });
    if (!records.length || offset >= total) break;
  }
  return { ...res, total: total || 0 };
}
