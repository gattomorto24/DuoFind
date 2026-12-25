// Trasloco di DuoFind in un'altra cartella, con tutti i dati.
//
// Se DuoFind è stato installato trascinando lo zip nella pagina delle
// estensioni, il browser lo tiene dentro AppData, dove non lascia scrivere a
// nessuna pagina: lì «Installa aggiornamento» non può funzionare. Il trasloco
// copia DuoFind in una cartella scelta dall'utente (per esempio
// Documenti\DuoFind) e ci mette, nella sottocartella duofind-trasloco, tutti i
// dati di questa copia:
//  - il database di DuoFind (annunci, foto e miniature, coppie, decisioni,
//    impostazioni e profili, importazioni);
//  - l'archivio delle foto di CronoBridge;
//  - coda, armadio e impostazioni di CronoBridge (chrome.storage.local).
// L'utente carica la cartella nuova come estensione. La copia nuova ha un
// altro ID, quindi parte vuota: con «Porta qui i miei dati» legge i file del
// trasloco dalla propria cartella. Nella copia vecchia non si cancella niente.
//
// Formato: indice.json (scritto per ultimo: senza, il trasloco è incompleto),
// i record in file JSON da qualche centinaio, e il contenuto di foto e
// miniature in file «pacco-NNN.dati» da al massimo 64 MB. Nei JSON un Blob
// diventa { __df: 'blob', p: pacco, o: posizione, s: dimensione, t: tipo }.

import { STORE_NAMES, openDB } from '../db/db.js';
import { openZip } from '../lib/zip.js';
import { compareVersions } from './update-check.js';
import {
  safePath, planInstall, installPackage, writeTree, readBytes, writeBytes, kindOf, removePath, loadedFrom,
} from './self-update.js';

export const MOVE_DIR = 'duofind-trasloco';
export const INDEX_FILE = 'indice.json';
export const STORAGE_FILE = 'storage-local.json';
export const FILES_LIST = 'duofind-files.json';
export const GUIDE_FILE = 'COME FINIRE IL TRASLOCO.txt';
export const SUBFOLDER = 'DuoFind';
export const FORMAT = 1;
export const ARCHIVE_DB = 'ebay-vinted-archive';
const ARCHIVE_STORE = 'images';

// chrome.storage.local: trasloco fatto (copia vecchia) e importazione in corso
// (copia nuova). Finché ci sono, il giro automatico non parte.
export const MOVED_KEY = 'duofindMoved';
export const IMPORTING_KEY = 'duofindImporting';
export const JUST_MOVED_KEY = 'duofindJustMoved';
// Restano alla copia vecchia: stato di questa copia, non dati dell'utente.
export const STORAGE_SKIP = new Set([MOVED_KEY, IMPORTING_KEY, JUST_MOVED_KEY, 'duofindJustUpdated', 'cronoBridgeVintedSorterSourceTabId', 'cronoBridgeAutopilot']);
const META_SKIP = new Set(['trasloco']);
// Nella copia nuova prima i dati, per ultimi impostazioni e profili.
export const IMPORT_ORDER = ['decisions', 'imports', 'listings', 'matches', 'items', 'images', 'meta', 'settings'];

const BATCH = 300;
const PACK_MAX = 64 * 1024 * 1024;
const FLUSH_AT = 4 * 1024 * 1024;
const TAG = '__df';
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------------------------------------------------------- Valori

function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function unb64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const VIEWS = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
  ...(typeof BigInt64Array === 'function' ? { BigInt64Array, BigUint64Array } : {}),
};
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Un valore di IndexedDB o di chrome.storage in forma JSON. I Blob diventano
 * segnaposto, aggiunti a `blobs` ({ blob, ph }) da riempire con la loro posizione nei pacchi.
 */
export function encodeValue(v, blobs = []) {
  if (v === undefined) return { [TAG]: 'undef' };
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : { [TAG]: 'num', v: String(v) };
  if (typeof v === 'bigint') return { [TAG]: 'bigint', v: String(v) };
  if (typeof v !== 'object') return null;
  if (v instanceof Blob) {
    const ph = { [TAG]: 'blob' };
    if (typeof File === 'function' && v instanceof File) { ph.name = v.name; ph.lm = v.lastModified; }
    blobs.push({ blob: v, ph });
    return ph;
  }
  if (v instanceof Date) return { [TAG]: 'date', v: Number.isNaN(v.getTime()) ? null : v.toISOString() };
  if (v instanceof ArrayBuffer) return { [TAG]: 'buf', v: b64(new Uint8Array(v)) };
  if (ArrayBuffer.isView(v)) return { [TAG]: 'view', c: v instanceof DataView ? 'DataView' : v.constructor.name, v: b64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)) };
  if (v instanceof Map) return { [TAG]: 'map', v: encodeValue([...v], blobs) };
  if (v instanceof Set) return { [TAG]: 'set', v: encodeValue([...v], blobs) };
  if (v instanceof RegExp) return { [TAG]: 're', s: v.source, f: v.flags };
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = encodeValue(v[i], blobs);
    return out;
  }
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === undefined || typeof x === 'function' || typeof x === 'symbol') continue;
    out[k] = encodeValue(x, blobs);
  }
  // Un oggetto vero con una chiave "__df" non va scambiato per un segnaposto.
  return own(out, TAG) ? { [TAG]: 'obj', v: out } : out;
}

function decodeObject(o, blobAt) {
  const out = {};
  for (const [k, x] of Object.entries(o)) out[k] = decodeValue(x, blobAt);
  return out;
}

/** Il contrario di encodeValue; blobAt(segnaposto) restituisce il Blob. */
export function decodeValue(v, blobAt) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, blobAt));
  if (!own(v, TAG)) return decodeObject(v, blobAt);
  switch (v[TAG]) {
    case 'undef': return undefined;
    case 'num': return Number(v.v);
    case 'bigint': return BigInt(v.v);
    case 'blob': return blobAt(v);
    case 'date': return new Date(v.v === null ? NaN : v.v);
    case 'buf': return unb64(v.v).buffer;
    case 'view': {
      const bytes = unb64(v.v);
      if (v.c === 'DataView') return new DataView(bytes.buffer);
      const C = VIEWS[v.c] || Uint8Array;
      return new C(bytes.buffer, 0, bytes.byteLength / C.BYTES_PER_ELEMENT);
    }
    case 'map': return new Map(decodeValue(v.v, blobAt));
    case 'set': return new Set(decodeValue(v.v, blobAt));
    case 're': return new RegExp(v.s, v.f);
    case 'obj': return decodeObject(v.v, blobAt);
    default: throw new Error(`Valore sconosciuto nei file del trasloco (${v[TAG]}): aggiorna questa copia di DuoFind e riprova`);
  }
}

// Pacchi: il contenuto dei Blob, uno dopo l'altro.
class PackWriter {
  constructor(dir, max = PACK_MAX) {
    Object.assign(this, { dir, max, n: 0, name: '', size: 0, w: null, buf: [], bufSize: 0, packs: [], bytes: 0, missing: 0 });
  }

  /** Mette il Blob nel pacco e completa il segnaposto (missing se non si riesce a leggere). */
  async add({ blob, ph }) {
    let data;
    try { data = new Uint8Array(await blob.arrayBuffer()); } catch {
      ph.missing = true;
      ph.t = blob.type || '';
      this.missing += 1;
      return;
    }
    if (!this.w || (this.size > 0 && this.size + data.length > this.max)) await this.next();
    Object.assign(ph, { p: this.name, o: this.size, s: data.length, t: blob.type || '' });
    this.buf.push(data);
    this.size += data.length;
    this.bufSize += data.length;
    this.bytes += data.length;
    if (this.bufSize >= FLUSH_AT) await this.flush();
  }

  async flush() {
    if (!this.buf.length) return;
    const b = new Blob(this.buf);
    this.buf = [];
    this.bufSize = 0;
    await this.w.write(b);
  }

  async next() {
    await this.finish();
    this.n += 1;
    this.name = `pacco-${String(this.n).padStart(3, '0')}.dati`;
    this.size = 0;
    this.w = await (await this.dir.getFileHandle(this.name, { create: true })).createWritable();
  }

  async finish() {
    if (!this.w) return;
    await this.flush();
    await this.w.close();
    this.packs.push({ name: this.name, size: this.size });
    this.w = null;
  }

  async abort() {
    try { await this.w?.abort(); } catch { /* già chiuso */ }
    this.w = null;
  }
}

class PackReader {
  constructor(fetchFile, packs = []) {
    this.fetchFile = fetchFile;
    this.sizes = new Map(packs.map((p) => [p.name, p.size]));
    this.cache = new Map();
    this.blobAt = (ph) => {
      if (ph.missing) return null;
      const b = this.cache.get(ph.p);
      if (!b) throw new Error(`File del trasloco non caricato: ${ph.p}`);
      const part = b.slice(ph.o, ph.o + ph.s, ph.t || '');
      return ph.name !== undefined ? new File([part], ph.name, { type: ph.t || '', lastModified: ph.lm }) : part;
    };
  }

  static refs(v, out) {
    if (!v || typeof v !== 'object') return out;
    if (Array.isArray(v)) { for (const x of v) PackReader.refs(x, out); return out; }
    if (v[TAG] === 'blob') { if (!v.missing) out.add(v.p); return out; }
    for (const x of Object.values(v)) PackReader.refs(x, out);
    return out;
  }

  /** Carica i pacchi citati da questi record (e lascia andare gli altri). */
  async load(rows) {
    const need = PackReader.refs(rows, new Set());
    for (const name of [...this.cache.keys()]) if (!need.has(name)) this.cache.delete(name);
    for (const name of need) {
      if (this.cache.has(name)) continue;
      if (!this.sizes.has(name)) throw new Error(`I file del trasloco citano un pacco che non c'è: ${name}`);
      const r = await this.fetchFile(name).catch(() => null);
      if (!r?.ok) throw new Error(`Manca un file del trasloco: ${name}. Rifai il trasloco dalla copia vecchia di DuoFind.`);
      const b = await r.blob();
      if (b.size !== this.sizes.get(name)) throw new Error(`Un file del trasloco è incompleto: ${name}. Rifai il trasloco dalla copia vecchia di DuoFind.`);
      this.cache.set(name, b);
    }
  }
}

// ---------------------------------------------------------------- Basi di dati

function done(t) {
  return new Promise((resolve, reject) => {
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error || new Error('Errore del database'));
    t.onabort = () => reject(t.error || new Error('Operazione sul database annullata'));
  });
}

async function countIn(db, store) {
  const t = db.transaction(store, 'readonly');
  const q = t.objectStore(store).count();
  await done(t);
  return q.result;
}

/** Tutti i record di un archivio, a gruppi: fn(chiavi, valori). */
async function eachBatch(db, store, fn, size = BATCH) {
  let after;
  for (;;) {
    const t = db.transaction(store, 'readonly');
    const s = t.objectStore(store);
    const range = after === undefined ? null : IDBKeyRange.lowerBound(after, true);
    const qk = s.getAllKeys(range, size);
    const qv = s.getAll(range, size);
    await done(t);
    const keys = qk.result;
    if (!keys.length) return;
    await fn(keys, qv.result);
    if (keys.length < size) return;
    after = keys[keys.length - 1];
  }
}

async function clearStore(db, store) {
  const t = db.transaction(store, 'readwrite');
  t.objectStore(store).clear();
  await done(t);
}

async function putRows(db, store, values, keys = null) {
  if (!values.length) return;
  const t = db.transaction(store, 'readwrite');
  const s = t.objectStore(store);
  values.forEach((v, i) => (keys ? s.put(v, keys[i]) : s.put(v)));
  await done(t);
}

async function archiveExists(name) {
  try { return (await indexedDB.databases()).some((d) => d.name === name); } catch { return null; }
}

/** L'archivio delle foto di CronoBridge (stessa struttura che crea CronoBridge). */
async function openArchive(name, create = false) {
  const exists = await archiveExists(name);
  if (exists === false && !create) return null;
  return new Promise((resolve, reject) => {
    // Se c'è già si apre com'è; se no si crea come la crea CronoBridge (versione 1, archivio "images").
    const r = exists ? indexedDB.open(name) : indexedDB.open(name, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(ARCHIVE_STORE)) r.result.createObjectStore(ARCHIVE_STORE); };
    r.onsuccess = () => {
      const db = r.result;
      if (db.objectStoreNames.contains(ARCHIVE_STORE)) resolve(db);
      else { db.close(); resolve(null); }
    };
    r.onerror = () => reject(r.error || new Error('Archivio delle foto di CronoBridge non apribile'));
    r.onblocked = () => reject(new Error('L\'archivio delle foto di CronoBridge è aperto in un\'altra scheda: chiudila e riprova.'));
  });
}

/** Cosa c'è in chrome.storage.local da portare nella copia nuova. */
export async function storageSnapshot(storage) {
  const all = (await storage.get(null)) || {};
  const out = {};
  for (const [k, v] of Object.entries(all)) {
    // Il segreto di DuoFind Remote non si copia: due cartelle non devono avere la stessa identità.
    if (STORAGE_SKIP.has(k) || k.startsWith('duofindRemote')) continue;
    // Degli aggiornamenti si porta solo il repository scelto (lo stato lo rifà la copia nuova).
    if (k === 'duofindUpdate') { if (v?.repo) out[k] = { repo: v.repo }; continue; }
    out[k] = v;
  }
  return out;
}

const writeJson = (dir, name, value) => writeBytes(dir, name, enc.encode(JSON.stringify(value)));

const STORE_LABEL = {
  listings: 'annunci', images: 'foto e miniature', matches: 'coppie', decisions: 'decisioni', items: 'oggetti',
  settings: 'impostazioni', imports: 'importazioni', meta: 'stato di DuoFind',
};
const label = (store) => STORE_LABEL[store] || store;
const partName = (prefix, n) => `${prefix}-${String(n).padStart(4, '0')}.json`;

// ---------------------------------------------------------------- Esportazione

/**
 * Scrive tutti i dati di questa copia di DuoFind in `dir` (la cartella duofind-trasloco).
 * @param {FileSystemDirectoryHandle} dir
 * @param {{archiveName?: string, storage?: object|null, info?: {version?: string, from?: object},
 *          packMax?: number, batch?: number, onProgress?: Function}} [opts]
 * @returns {Promise<object>} l'indice (indice.json)
 */
export async function exportData(dir, { archiveName = ARCHIVE_DB, storage = globalThis.chrome?.storage?.local || null, info = {}, packMax = PACK_MAX, batch = BATCH, onProgress = () => {} } = {}) {
  const db = await openDB();
  const archive = await openArchive(archiveName, false);
  const pack = new PackWriter(dir, packMax);
  const index = {
    app: 'DuoFind', kind: 'trasloco', format: FORMAT, version: info.version || '', createdAt: new Date().toISOString(),
    from: info.from || null, stores: {}, archive: null, storage: null, packs: [], skipped: {}, bytes: 0,
  };
  try {
    let total = 0;
    for (const s of STORE_NAMES) total += await countIn(db, s);
    if (archive) total += await countIn(archive, ARCHIVE_STORE);
    let n = 0;
    const tick = (what) => onProgress({ phase: `Copio ${what}…`, done: n, total });

    for (const store of STORE_NAMES) {
      const entry = { count: 0, parts: [] };
      let skipped = 0;
      tick(label(store));
      await eachBatch(db, store, async (_, values) => {
        const rows = [];
        for (const v of values) {
          if (store === 'meta' && META_SKIP.has(v?.key)) continue;
          const blobs = [];
          const e = encodeValue(v, blobs);
          for (const b of blobs) await pack.add(b);
          // Una foto illeggibile non si porta: DuoFind la riscarica quando serve.
          if (store === 'images' && blobs.some((b) => b.ph.missing)) { skipped += 1; continue; }
          rows.push(e);
        }
        if (rows.length) {
          const name = partName(store, entry.parts.length + 1);
          await writeJson(dir, name, rows);
          entry.parts.push(name);
          entry.count += rows.length;
        }
        n += values.length;
        tick(label(store));
      }, batch);
      index.stores[store] = entry;
      if (skipped) index.skipped[store] = skipped;
    }

    if (archive) {
      const entry = { count: 0, parts: [] };
      let skipped = 0;
      await eachBatch(archive, ARCHIVE_STORE, async (keys, values) => {
        const rows = [];
        for (let i = 0; i < keys.length; i++) {
          const blobs = [];
          const e = encodeValue([keys[i], values[i]], blobs);
          for (const b of blobs) await pack.add(b);
          if (blobs.some((b) => b.ph.missing)) { skipped += 1; continue; }
          rows.push(e);
        }
        if (rows.length) {
          const name = partName('archivio-cronobridge', entry.parts.length + 1);
          await writeJson(dir, name, rows);
          entry.parts.push(name);
          entry.count += rows.length;
        }
        n += keys.length;
        tick('l\'archivio delle foto di CronoBridge');
      }, batch);
      index.archive = entry;
      if (skipped) index.skipped.archive = skipped;
    }

    if (storage) {
      onProgress({ phase: 'Copio coda, armadio e impostazioni di CronoBridge…', done: n, total });
      const snap = await storageSnapshot(storage);
      const blobs = [];
      const e = encodeValue(snap, blobs);
      for (const b of blobs) await pack.add(b);
      await writeJson(dir, STORAGE_FILE, e);
      index.storage = { file: STORAGE_FILE, keys: Object.keys(snap).length };
    }

    await pack.finish();
    index.packs = pack.packs;
    index.bytes = pack.bytes;
    // Per ultimo: senza indice la copia nuova non vede il trasloco.
    await writeJson(dir, INDEX_FILE, index);
    onProgress({ phase: 'Dati copiati', done: total, total });
    return index;
  } catch (e) {
    await pack.abort();
    throw e;
  } finally {
    archive?.close();
  }
}

// ---------------------------------------------------------------- Importazione

const ownFile = (name) => fetch(chrome.runtime.getURL(`${MOVE_DIR}/${name}`), { cache: 'no-store' });

function checkIndex(i) {
  if (!i || i.app !== 'DuoFind' || i.kind !== 'trasloco' || !i.stores) throw new Error('Il file indice.json del trasloco non è di DuoFind');
  if (Number(i.format) > FORMAT) throw new Error('Questo trasloco è stato fatto da una versione più nuova di DuoFind: aggiorna questa copia e riprova');
  return i;
}

/** Il trasloco nella cartella di questa copia di DuoFind (null se non c'è). */
export async function readMoveIndex(fetchFile = ownFile) {
  let r;
  try { r = await fetchFile(INDEX_FILE); } catch { return null; }
  if (!r?.ok) return null;
  let index;
  try { index = await r.json(); } catch { throw new Error('Il file indice.json del trasloco è danneggiato: rifai il trasloco dalla copia vecchia di DuoFind'); }
  return checkIndex(index);
}

async function readJson(fetchFile, name) {
  const r = await fetchFile(name).catch(() => null);
  if (!r?.ok) throw new Error(`Manca un file del trasloco: ${name}. Rifai il trasloco dalla copia vecchia di DuoFind.`);
  try { return await r.json(); } catch { throw new Error(`Un file del trasloco è danneggiato: ${name}`); }
}

/** Quanti record porta il trasloco (per l'avviso e la barra). */
export function moveTotals(index) {
  const stores = Object.fromEntries(Object.entries(index.stores || {}).map(([k, v]) => [k, v.count || 0]));
  return { ...stores, archive: index.archive?.count || 0, storage: index.storage?.keys || 0 };
}

/**
 * Porta in questa copia i dati del trasloco: sostituisce quelli che ci sono.
 * @param {object} index indice.json
 * @param {{fetchFile?: Function, archiveName?: string, storage?: object|null, onProgress?: Function}} [opts]
 */
export async function importData(index, { fetchFile = ownFile, archiveName = ARCHIVE_DB, storage = globalThis.chrome?.storage?.local || null, onProgress = () => {} } = {}) {
  checkIndex(index);
  const unknown = Object.keys(index.stores).filter((s) => !STORE_NAMES.includes(s));
  if (unknown.length) throw new Error(`Il trasloco contiene dati che questa versione di DuoFind non conosce (${unknown.join(', ')}): aggiornala e riprova`);
  const order = [...IMPORT_ORDER, ...STORE_NAMES.filter((s) => !IMPORT_ORDER.includes(s))].filter((s) => index.stores[s]);
  const packs = new PackReader(fetchFile, index.packs);
  const total = order.reduce((s, k) => s + (index.stores[k].count || 0), 0) + (index.archive?.count || 0);
  let n = 0;
  const db = await openDB();

  for (const store of order) {
    onProgress({ phase: `Porto qui ${label(store)}…`, done: n, total });
    await clearStore(db, store);
    for (const part of index.stores[store].parts) {
      const rows = await readJson(fetchFile, part);
      await packs.load(rows);
      const values = rows.map((r) => decodeValue(r, packs.blobAt));
      await putRows(db, store, values);
      n += values.length;
      onProgress({ phase: `Porto qui ${label(store)}…`, done: n, total });
    }
  }

  let archiveCount = 0;
  if (index.archive) {
    onProgress({ phase: 'Porto qui l\'archivio delle foto di CronoBridge…', done: n, total });
    const adb = await openArchive(archiveName, true);
    if (!adb) throw new Error('L\'archivio delle foto di CronoBridge non si può creare');
    try {
      await clearStore(adb, ARCHIVE_STORE);
      for (const part of index.archive.parts) {
        const rows = await readJson(fetchFile, part);
        await packs.load(rows);
        const pairs = rows.map((r) => decodeValue(r, packs.blobAt));
        await putRows(adb, ARCHIVE_STORE, pairs.map((p) => p[1]), pairs.map((p) => p[0]));
        n += pairs.length;
        onProgress({ phase: 'Porto qui l\'archivio delle foto di CronoBridge…', done: n, total });
      }
      archiveCount = await countIn(adb, ARCHIVE_STORE);
    } finally { adb.close(); }
  }

  let storageKeys = 0;
  if (index.storage && storage) {
    onProgress({ phase: 'Porto qui coda, armadio e impostazioni di CronoBridge…', done: n, total });
    const raw = await readJson(fetchFile, index.storage.file);
    await packs.load(raw);
    const snap = decodeValue(raw, packs.blobAt) || {};
    await storage.set(snap);
    storageKeys = Object.keys(snap).length;
  }

  // Controllo: ogni archivio ha tutti i record del trasloco.
  onProgress({ phase: 'Controllo…', done: total, total });
  const counts = {};
  for (const store of order) {
    counts[store] = await countIn(db, store);
    if (counts[store] !== index.stores[store].count) throw new Error(`Trasloco incompleto: ${label(store)} ${counts[store]} su ${index.stores[store].count}`);
  }
  if (index.archive && archiveCount !== index.archive.count) throw new Error(`Trasloco incompleto: archivio delle foto di CronoBridge ${archiveCount} su ${index.archive.count}`);
  return { counts, archive: archiveCount, storageKeys };
}

// ---------------------------------------------------------------- Cartella nuova

async function folderKind(dir, current) {
  let any = false;
  for await (const [name] of dir.entries()) {
    if (name.endsWith('.crswap')) continue; // file temporanei del browser
    any = true;
    break;
  }
  if (!any) return 'empty';
  const bytes = await readBytes(dir, 'manifest.json');
  if (bytes) {
    let m = null;
    try { m = JSON.parse(dec.decode(bytes)); } catch { /* non è un manifest */ }
    if (m?.name === current.name) return (await kindOf(dir, 'tools/package-extension.ps1')) ? 'dev' : 'duofind';
  }
  return 'other';
}

/**
 * La cartella dove mettere DuoFind: quella scelta se è vuota (o contiene già un
 * DuoFind, per rifare il trasloco), altrimenti la sua sottocartella «DuoFind».
 * @returns {Promise<{dir: FileSystemDirectoryHandle, label: string, fresh: boolean}>}
 */
export async function moveTarget(picked, current, { sameAsLoaded = loadedFrom } = {}) {
  const use = async (dir, name) => {
    const k = await folderKind(dir, current);
    if (k === 'dev') throw new Error('Questa è la cartella dei sorgenti di DuoFind: scegline un\'altra (per esempio Documenti).');
    if (k === 'duofind' && await sameAsLoaded(dir)) throw new Error('È la cartella da cui il browser carica già questo DuoFind: scegline un\'altra (per esempio Documenti).');
    return k === 'other' ? null : { dir, label: name, fresh: k === 'empty' };
  };
  const direct = await use(picked, picked.name);
  if (direct) return direct;
  let sub;
  try { sub = await picked.getDirectoryHandle(SUBFOLDER, { create: true }); } catch {
    throw new Error(`In «${picked.name}» c'è già un file chiamato «${SUBFOLDER}»: crea una cartella vuota e sceglila.`);
  }
  const inside = await use(sub, `${picked.name}\\${SUBFOLDER}`);
  if (inside) return inside;
  throw new Error(`In «${picked.name}» c'è già una cartella «${SUBFOLDER}» con altri file: crea una cartella vuota e sceglila.`);
}

// ---------------------------------------------------------------- File di DuoFind

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
const ownPackageFile = (path) => fetch(chrome.runtime.getURL(path), { cache: 'no-store' });

/** Errore «non c'è l'elenco dei file»: si chiede lo zip. */
export class NoFileList extends Error {}

/**
 * Copia nella cartella nuova i file di questo DuoFind, leggendoli dall'estensione
 * stessa secondo l'elenco duofind-files.json (dimensione e SHA-256 di ogni file).
 * @param {FileSystemDirectoryHandle} root
 * @param {{current: {name: string, version: string}, fetchOwn?: Function, onProgress?: Function}} p
 */
export async function copyOwnFiles(root, { current, fetchOwn = ownPackageFile, onProgress = () => {} }) {
  let listBytes; let list;
  try {
    const r = await fetchOwn(FILES_LIST);
    if (!r?.ok) throw new Error('assente');
    listBytes = new Uint8Array(await r.arrayBuffer());
    list = JSON.parse(dec.decode(listBytes));
  } catch {
    throw new NoFileList('In questa cartella di DuoFind manca l\'elenco dei file (duofind-files.json)');
  }
  if (!list || !Array.isArray(list.files) || list.version !== current.version) {
    throw new NoFileList(`L'elenco dei file di DuoFind è di un'altra versione (${list?.version || '?'}, in uso ${current.version})`);
  }
  const next = new Map();
  let i = 0;
  for (const f of list.files) {
    const path = safePath(f?.path);
    if (!path || path === FILES_LIST) throw new Error(`Percorso non valido nell'elenco dei file: ${f?.path}`);
    let bytes = null;
    try {
      const r = await fetchOwn(path);
      if (r?.ok) bytes = new Uint8Array(await r.arrayBuffer());
    } catch { /* sotto */ }
    const intact = bytes && bytes.length === f.size && (!f.sha256 || (await sha256(bytes)) === String(f.sha256).toLowerCase());
    onProgress({ phase: 'Copio i file di DuoFind…', done: ++i, total: list.files.length });
    // Documenti (LEGGIMI, licenze): se l'utente li ha tolti o cambiati, si va avanti senza.
    if (!intact && f.optional) continue;
    if (!bytes) throw new Error(`Manca un file di DuoFind: ${path}. Estrai di nuovo lo zip di DuoFind ${current.version} nella sua cartella e riprova.`);
    if (!intact) throw new Error(`Il file ${path} non è quello di DuoFind ${current.version}: estrai di nuovo lo zip nella sua cartella e riprova.`);
    next.set(path, bytes);
  }
  const man = next.get('manifest.json');
  let m = null;
  try { m = JSON.parse(dec.decode(man)); } catch { /* sotto */ }
  if (!m || m.name !== current.name || m.version !== current.version) throw new Error('L\'elenco dei file non corrisponde a questo DuoFind');
  if (m.key) throw new Error('Il manifest.json ha il campo "key": non lo copio');
  // Anche l'elenco: così pure la copia nuova potrà traslocare.
  next.set(FILES_LIST, listBytes);
  return writeTree({ root, next, onProgress, phase: 'Scrivo i file di DuoFind…' });
}

/** In alternativa: DuoFind dallo zip della release (della stessa versione o più nuovo). */
export async function installFromZip(root, zip, current, { onProgress = () => {} } = {}) {
  const base = { name: current.name, version: '0.0.0' };
  const plan = await planInstall(await openZip(zip), base);
  if (compareVersions(plan.manifest.version, current.version) < 0) {
    throw new Error(`Lo zip contiene DuoFind ${plan.manifest.version}, più vecchio di questo (${current.version}): scegli lo zip della ${current.version} o di una versione più nuova.`);
  }
  return installPackage({ root, zip, current: base, onProgress });
}

// ---------------------------------------------------------------- Trasloco completo

const PLURAL = (n, one, many) => `${n.toLocaleString('it-IT')} ${n === 1 ? one : many}`;

/** Istruzioni nella cartella nuova, per chi chiude la pagina prima di finire. */
export function guideText(index, { extPage = 'chrome://extensions' } = {}) {
  const t = moveTotals(index);
  const when = new Date(index.createdAt).toLocaleString('it-IT');
  return [
    'COME FINIRE IL TRASLOCO DI DUOFIND',
    '==================================',
    '',
    `Questa cartella contiene DuoFind ${index.version} e, nella cartella «${MOVE_DIR}», una copia dei tuoi dati`,
    `(${PLURAL(t.listings || 0, 'annuncio', 'annunci')}, ${PLURAL(t.images || 0, 'foto o miniatura', 'foto e miniature')}, ${PLURAL(t.matches || 0, 'coppia', 'coppie')}) fatta il ${when}.`,
    '',
    `1. Apri ${extPage} e attiva «Modalità sviluppatore».`,
    '2. Premi «Carica estensione non pacchettizzata» e scegli QUESTA cartella.',
    '3. Si apre il nuovo DuoFind: premi «Porta qui i miei dati».',
    `4. Disattiva il DuoFind vecchio${index.from?.id ? ` (ID ${index.from.id})` : ''} nella pagina delle estensioni.`,
    '   Rimuovilo solo fra qualche giorno, quando hai visto che è tutto a posto:',
    '   rimuovendolo il browser cancella i dati che contiene.',
    '5. Il nuovo DuoFind ti chiede di indicare questa cartella: serve per gli aggiornamenti',
    `   con un tasto e per togliere «${MOVE_DIR}», che dopo non serve più.`,
    '',
    'Non spostare e non rinominare questa cartella: il browser carica DuoFind da qui.',
    '',
  ].join('\r\n');
}

/**
 * Trasloco: DuoFind e i suoi dati nella cartella scelta.
 * @param {{dir: FileSystemDirectoryHandle}} target da moveTarget()
 * @param {{current: object, info: object, zip?: Blob|null, fetchOwn?: Function, extPage?: string,
 *          exportOpts?: object, onProgress?: Function}} p
 * @returns {Promise<object>} l'indice
 */
export async function moveTo(target, { current, info, zip = null, fetchOwn, extPage, exportOpts = {}, onProgress = () => {} }) {
  const root = target.dir;
  // Un trasloco precedente nella stessa cartella non deve sembrare valido se questo si interrompe.
  await removePath(root, MOVE_DIR, true);
  await removePath(root, GUIDE_FILE);
  if (zip) await installFromZip(root, zip, current, { onProgress });
  else await copyOwnFiles(root, { current, fetchOwn, onProgress });
  const dir = await root.getDirectoryHandle(MOVE_DIR, { create: true });
  const index = await exportData(dir, { ...exportOpts, info, onProgress });
  await writeBytes(root, GUIDE_FILE, enc.encode(guideText(index, { extPage })));
  return index;
}

/** Dopo l'importazione: via i file del trasloco dalla cartella di DuoFind. */
export async function removeMoveFiles(root) {
  const a = await removePath(root, MOVE_DIR, true);
  const b = await removePath(root, GUIDE_FILE);
  return a || b;
}
