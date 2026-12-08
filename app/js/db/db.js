// Accesso a IndexedDB. Nessuna dipendenza dal DOM: lo stesso modulo è usato
// dalla pagina, dai Web Worker e dal service worker dell'estensione.

export const DB_NAME = 'duofind';
export const DB_VERSION = 1;

// Struttura del database (versione 1).
const SCHEMA = {
  listings: { keyPath: 'id', indexes: { platform: 'platform', importId: 'importId', hashStatus: 'hashStatus', source: 'source' } },
  images: { keyPath: 'id', indexes: { listingId: 'listingId' } },
  matches: { keyPath: 'id', indexes: { aId: 'aId', bId: 'bId', status: 'status', level: 'level' } },
  decisions: { keyPath: 'key' },
  items: { keyPath: 'id' },
  settings: { keyPath: 'key' },
  imports: { keyPath: 'id', autoIncrement: true },
  meta: { keyPath: 'key' },
};
export const STORE_NAMES = Object.keys(SCHEMA);

let currentName = DB_NAME;
let dbPromise = null;

// Permette ai test di lavorare su un database separato.
export function useDatabase(name) {
  if (dbPromise) dbPromise.then((d) => d.close()).catch(() => {});
  dbPromise = null;
  currentName = name;
}

export function databaseName() { return currentName; }

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB non disponibile in questo browser')); return; }
    const req = indexedDB.open(currentName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const [name, def] of Object.entries(SCHEMA)) {
        const store = db.objectStoreNames.contains(name)
          ? req.transaction.objectStore(name)
          : db.createObjectStore(name, { keyPath: def.keyPath, autoIncrement: !!def.autoIncrement });
        for (const [idx, path] of Object.entries(def.indexes || {})) {
          if (!store.indexNames.contains(idx)) store.createIndex(idx, path, { unique: false });
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(new Error(`Impossibile aprire il database locale: ${req.error?.message || 'errore sconosciuto'} (modalità privata?)`)); };
    req.onblocked = () => reject(new Error('Database bloccato da un\'altra scheda di DuoFind: chiudila e riprova.'));
  });
  return dbPromise;
}

// Esegue `fn(transaction)` e risolve quando la transazione è completata.
// Se `fn` restituisce una richiesta IDB, la promessa risolve con il suo risultato.
export async function tx(stores, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(stores, mode); } catch (e) { reject(e); return; }
    let out;
    t.oncomplete = () => resolve(out && typeof out === 'object' && 'readyState' in out && 'result' in out ? out.result : out);
    t.onerror = () => reject(t.error || new Error('Errore del database'));
    t.onabort = () => reject(t.error || new Error('Operazione sul database annullata'));
    try { out = fn(t); } catch (e) { try { t.abort(); } catch { /* già chiusa */ } reject(e); }
  });
}

const one = (store, mode, fn) => tx([store], mode, (t) => fn(t.objectStore(store)));

export const get = (store, key) => one(store, 'readonly', (s) => s.get(key));
export const getAll = (store, index, query) => one(store, 'readonly', (s) => (index ? s.index(index).getAll(query) : s.getAll(query)));
export const getAllKeys = (store, index, query) => one(store, 'readonly', (s) => (index ? s.index(index).getAllKeys(query) : s.getAllKeys(query)));
export const count = (store, index, query) => one(store, 'readonly', (s) => (index ? s.index(index).count(query) : s.count(query)));
export const put = (store, value) => one(store, 'readwrite', (s) => s.put(value));
export const del = (store, key) => one(store, 'readwrite', (s) => s.delete(key));
export const clear = (store) => one(store, 'readwrite', (s) => s.clear());

export function putMany(store, values) {
  if (!values.length) return Promise.resolve();
  return one(store, 'readwrite', (s) => { for (const v of values) s.put(v); });
}

export function delMany(store, keys) {
  if (!keys.length) return Promise.resolve();
  return one(store, 'readwrite', (s) => { for (const k of keys) s.delete(k); });
}

// Elimina completamente il database (usato dai test).
export function deleteDatabase(name = currentName) {
  useDatabase(name);
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

// Notifica alle altre pagine dello stesso sito/estensione che i dati sono cambiati.
// CONTEXT_ID permette a chi ascolta di ignorare le proprie modifiche.
export const CONTEXT_ID = Math.random().toString(36).slice(2);
let channel = null;
export function notifyChange(kind = 'data', extra = {}) {
  try {
    if (!channel && typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('duofind');
    channel?.postMessage({ type: 'changed', kind, origin: CONTEXT_ID, ...extra, at: Date.now() });
  } catch { /* non critico */ }
}
