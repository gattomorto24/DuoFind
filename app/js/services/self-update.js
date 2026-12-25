// Aggiornamento di DuoFind dentro il browser, senza programmi esterni.
//
// Un'estensione «non pacchettizzata» non può riscrivere da sola i propri file.
// Con la File System Access API del browser l'utente indica, una volta sola,
// la cartella da cui il browser carica DuoFind e gli permette di modificarla.
// Da lì «Installa aggiornamento»:
//  1. scarica lo zip allegato alla release di GitHub e ne controlla dimensione
//     e impronta SHA-256;
//  2. controlla che contenga DuoFind, nella versione attesa e più nuova di
//     quella in uso, e che ogni file sia integro (CRC);
//  3. conserva nello spazio privato dell'estensione una copia dei file che
//     cambia;
//  4. scrive i file nuovi nella STESSA cartella (manifest.json per ultimo) e
//     toglie quelli non più usati; se qualcosa va storto rimette i file di
//     prima;
//  5. DuoFind si riavvia: stessa cartella = stesso ID = stessi dati.
// DuoFind scrive solo nella sua cartella e solo i propri file.

import { openZip, crc32 } from '../lib/zip.js';
import { compareVersions } from './update-check.js';

// File dei vecchi aggiornamenti con programma esterno (fino alla 1.6.0): non servono più.
export const LEGACY = ['aggiorna.ps1', 'Aggiorna DuoFind.cmd', 'attiva-aggiornamenti.ps1', 'Attiva aggiornamenti con un tasto.cmd', 'updater'];
// Cartelle che non fanno parte dell'estensione (sorgenti, strumenti).
const NOT_EXTENSION = new Set(['tools', 'tests', 'updater', 'dist', 'node_modules', 'remote-web', 'supabase', 'docs']);
// Programmi di Windows: DuoFind non li scrive mai.
const BLOCKED = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|wsf|wsh|lnk|scr|msi|msp|dll|reg|hta|cpl|jar|url)$/i;
const KEEP_BACKUPS = 2;

// ---------------------------------------------------------------- Zip

/** Percorso sicuro dentro la cartella ('' se non lo è). */
export function safePath(name) {
  const s = String(name || '');
  if (!s || s.includes('\\') || s.startsWith('/') || /^[a-z]:/i.test(s)) return '';
  const parts = s.split('/');
  // "_" all'inizio è riservato dal browser (tranne _locales); niente "..", niente caratteri vietati da Windows.
  const bad = (p, i) => !p || p === '.' || p === '..' || (p.startsWith('_') && !(i === 0 && p === '_locales'))
    || /[<>:"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p);
  if (parts.some(bad)) return '';
  return s;
}

/** Contenuto di una voce dello zip, controllato (dimensione e CRC). */
export async function readChecked(entry) {
  const data = await entry.read();
  if (data.length !== entry.size || (entry.crc !== undefined && crc32(data) !== entry.crc)) throw new Error(`File danneggiato nello zip: ${entry.name}`);
  return data;
}

/**
 * Cosa installare da uno zip di DuoFind.
 * @param {object[]} entries voci di openZip()
 * @param {{name: string, version: string}} current manifest in uso
 * @param {string} [expected] versione attesa (quella della release)
 * @returns {Promise<{manifest: object, files: {path: string, entry: object}[], skipped: string[]}>}
 */
export async function planInstall(entries, current, expected = '') {
  const all = entries.filter((e) => !e.dir);
  // manifest.json in cima allo zip (o in un'unica sottocartella).
  let prefix = '';
  if (!all.some((e) => e.name === 'manifest.json')) {
    const subs = all.filter((e) => /^[^/]+\/manifest\.json$/.test(e.name));
    if (subs.length === 1) prefix = subs[0].name.slice(0, -'manifest.json'.length);
  }
  const files = []; const skipped = [];
  for (const e of all) {
    if (prefix && !e.name.startsWith(prefix)) { skipped.push(e.name); continue; }
    const rel = e.name.slice(prefix.length);
    const path = safePath(rel);
    if (!path) throw new Error(`Lo zip contiene un percorso non valido: ${e.name}`);
    if (BLOCKED.test(path) || (path.includes('/') && NOT_EXTENSION.has(path.split('/')[0]))) { skipped.push(path); continue; }
    files.push({ path, entry: e });
  }
  const man = files.find((f) => f.path === 'manifest.json');
  if (!man) throw new Error('Lo zip non contiene DuoFind (manca manifest.json)');
  let manifest;
  try { manifest = JSON.parse(new TextDecoder().decode(await readChecked(man.entry))); } catch { throw new Error('Il manifest.json dello zip non è leggibile'); }
  if (!manifest || manifest.name !== current.name) throw new Error('Lo zip non contiene DuoFind');
  // Una "key" cambierebbe l'ID dell'estensione: i dati non si troverebbero più.
  if (manifest.key) throw new Error('Lo zip cambierebbe l\'identità di DuoFind (campo "key"): non lo installo');
  if (expected && manifest.version !== expected) throw new Error(`Lo zip contiene la versione ${manifest.version}, non la ${expected}`);
  if (compareVersions(manifest.version, current.version) <= 0) throw new Error(`Lo zip contiene la versione ${manifest.version}: non è più nuova di quella in uso (${current.version})`);
  for (const d of ['app', 'extension', 'cronobridge']) {
    if (!files.some((f) => f.path.startsWith(`${d}/`))) throw new Error(`Lo zip è incompleto (manca la cartella ${d})`);
  }
  const sw = manifest.background?.service_worker;
  if (sw && !files.some((f) => f.path === sw)) throw new Error(`Lo zip è incompleto (manca ${sw})`);
  return { manifest, files, skipped };
}

// ---------------------------------------------------------------- Cartella

export const notFound = (e) => e?.name === 'NotFoundError' || e?.name === 'TypeMismatchError';

async function dirAt(root, parts, create = false) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}

async function fileHandle(root, path, create = false) {
  const parts = path.split('/');
  const name = parts.pop();
  return (await dirAt(root, parts, create)).getFileHandle(name, { create });
}

/** Contenuto di un file della cartella (null se non c'è). */
export async function readBytes(root, path) {
  try {
    const f = await (await fileHandle(root, path)).getFile();
    return new Uint8Array(await f.arrayBuffer());
  } catch (e) {
    if (notFound(e)) return null;
    throw e;
  }
}

export async function writeBytes(root, path, data) {
  const w = await (await fileHandle(root, path, true)).createWritable();
  try {
    await w.write(data);
    await w.close();
  } catch (e) {
    try { await w.abort(); } catch { /* già chiuso */ }
    throw e;
  }
}

export async function removePath(root, path, recursive = false) {
  const parts = path.split('/');
  const name = parts.pop();
  try {
    await (await dirAt(root, parts)).removeEntry(name, { recursive });
    return true;
  } catch (e) {
    if (notFound(e)) return false;
    throw e;
  }
}

export async function kindOf(root, path) {
  const parts = path.split('/');
  const name = parts.pop();
  let d;
  try { d = await dirAt(root, parts); } catch (e) { if (notFound(e)) return null; throw e; }
  try { await d.getFileHandle(name); return 'file'; } catch (e) { if (!notFound(e)) throw e; }
  try { await d.getDirectoryHandle(name); return 'directory'; } catch (e) { if (!notFound(e)) throw e; }
  return null;
}

/** Tutti i file sotto una cartella (percorsi con "/"). */
export async function listFiles(dir, prefix = '') {
  const out = [];
  for await (const [name, h] of dir.entries()) {
    const p = prefix ? `${prefix}/${name}` : name;
    if (h.kind === 'file') out.push(p);
    else out.push(...await listFiles(h, p));
  }
  return out;
}

/**
 * È la cartella da cui il browser carica questo DuoFind?
 * @param {FileSystemDirectoryHandle} root
 * @param {{name: string}} current manifest in uso
 * @param {{sameAsLoaded?: (root) => Promise<boolean>}} [opts]
 */
export async function checkFolder(root, current, { sameAsLoaded = loadedFrom } = {}) {
  const bytes = await readBytes(root, 'manifest.json');
  if (!bytes) throw new Error('In questa cartella non c\'è manifest.json: scegli la cartella dove hai estratto DuoFind (quella con app, extension e manifest.json).');
  let m = null;
  try { m = JSON.parse(new TextDecoder().decode(bytes)); } catch { /* sotto */ }
  if (!m || m.name !== current.name) throw new Error('Questa cartella non contiene DuoFind.');
  if (await kindOf(root, 'tools/package-extension.ps1')) throw new Error('Questa è la cartella dei sorgenti di DuoFind (con tools e tests): si aggiorna con git, non da qui.');
  if (!await sameAsLoaded(root)) throw new Error('Questa cartella contiene DuoFind, ma il browser lo carica da un\'altra. Scegli quella indicata nella pagina delle estensioni, sotto DuoFind, alla voce «Caricata da».');
}

// Scrive un file con un codice a caso e lo rilegge dall'indirizzo
// dell'estensione: se torna uguale, è proprio la cartella in uso.
export async function loadedFrom(root) {
  const token = crypto.randomUUID();
  const name = `duofind-verifica-${token.slice(0, 8)}.txt`;
  await writeBytes(root, name, new TextEncoder().encode(token));
  try {
    // Nel documento nascosto chrome.runtime è ridotto: l'indirizzo è comunque quello della pagina.
    const r = await fetch(chrome.runtime.getURL?.(name) || new URL(`/${name}`, location.href).href, { cache: 'no-store' });
    return r.ok && (await r.text()) === token;
  } catch {
    return false;
  } finally {
    await removePath(root, name).catch(() => {});
  }
}

// ---------------------------------------------------------------- Installazione

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

async function pruneBackups(backupRoot) {
  const names = [];
  for await (const [name, h] of backupRoot.entries()) if (h.kind === 'directory') names.push(name);
  names.sort().reverse();
  for (const n of names.slice(KEEP_BACKUPS)) await backupRoot.removeEntry(n, { recursive: true }).catch(() => {});
}

/**
 * Installa uno zip di DuoFind nella cartella indicata.
 * @param {{root: FileSystemDirectoryHandle, zip: Blob, current: {name: string, version: string}, expected?: string,
 *          backupRoot?: FileSystemDirectoryHandle|null, onProgress?: Function}} p
 * @returns {Promise<{from: string, to: string, written: number, removed: number, skipped: string[], backup: string}>}
 */
export function installPackage(p) {
  // Uno alla volta, anche fra il tasto sul computer e la richiesta dal telefono.
  return navigator.locks.request('duofind-installazione', { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error('Un aggiornamento di DuoFind è già in corso');
    return install(p);
  });
}

async function install({ root, zip, current, expected = '', backupRoot = null, onProgress = () => {} }) {
  onProgress({ phase: 'Controllo il pacchetto…' });
  const plan = await planInstall(await openZip(zip), current, expected);
  // Tutto letto e controllato prima di toccare la cartella.
  const next = new Map();
  for (const f of plan.files) next.set(f.path, await readChecked(f.entry));
  const r = await writeTree({ root, next, current, backupRoot, onProgress });
  return { from: current.version, to: plan.manifest.version, ...r, skipped: plan.skipped };
}

/**
 * Scrive nella cartella i file di una versione di DuoFind (manifest.json per ultimo)
 * e toglie quelli che non ne fanno più parte; se qualcosa va storto rimette i file di prima.
 * @param {{root: FileSystemDirectoryHandle, next: Map<string, Uint8Array>, current?: {version: string},
 *          backupRoot?: FileSystemDirectoryHandle|null, onProgress?: Function}} p
 * @returns {Promise<{written: number, removed: number, backup: string}>}
 */
export async function writeTree({ root, next, current = { version: '' }, backupRoot = null, onProgress = () => {}, phase = 'Installo i file nuovi…' }) {
  if (!next.has('manifest.json')) throw new Error('Manca manifest.json');
  // File da togliere: quelli delle stesse cartelle che la versione nuova non ha più,
  // e i programmi dei vecchi aggiornamenti.
  const tops = new Set([...next.keys()].filter((p) => p.includes('/')).map((p) => p.split('/')[0]));
  const remove = [];
  for (const t of tops) {
    let d;
    try { d = await root.getDirectoryHandle(t); } catch (e) { if (notFound(e)) continue; throw e; }
    for (const p of await listFiles(d, t)) if (!next.has(p)) remove.push(p);
  }
  const legacyDirs = [];
  for (const name of LEGACY) {
    const k = await kindOf(root, name);
    if (k === 'file') remove.push(name);
    else if (k === 'directory') { legacyDirs.push(name); remove.push(...await listFiles(await root.getDirectoryHandle(name), name)); }
  }

  // Copia dei file attuali (in memoria e nello spazio privato dell'estensione).
  onProgress({ phase: 'Copia di sicurezza dei file attuali…' });
  const before = new Map();
  for (const p of [...next.keys(), ...remove]) before.set(p, await readBytes(root, p));
  let backupName = '';
  if (backupRoot) {
    backupName = `${stamp()}-${current.version}`;
    const b = await backupRoot.getDirectoryHandle(backupName, { create: true });
    for (const [p, bytes] of before) if (bytes) await writeBytes(b, p, bytes);
    await pruneBackups(backupRoot);
  }

  // Scrittura: manifest.json per ultimo (finché non cambia, il browser vede la versione in uso).
  const order = [...next.keys()].filter((p) => p !== 'manifest.json').sort();
  const touched = [];
  const total = order.length + remove.length + 1;
  try {
    for (const p of order) {
      await writeBytes(root, p, next.get(p));
      touched.push(p);
      onProgress({ phase, done: touched.length, total });
    }
    for (const p of remove) {
      await removePath(root, p);
      touched.push(p);
    }
    await writeBytes(root, 'manifest.json', next.get('manifest.json'));
    touched.push('manifest.json');
    onProgress({ phase, done: total, total });
  } catch (e) {
    // Si rimettono i file di prima.
    const failed = [];
    for (const p of touched.reverse()) {
      try {
        const old = before.get(p);
        if (old) await writeBytes(root, p, old); else await removePath(root, p);
      } catch { failed.push(p); }
    }
    const why = e?.message || String(e);
    throw new Error(failed.length
      ? `Installazione non riuscita (${why}) e ${failed.length} file non ripristinati: estrai lo zip della release sopra la cartella di DuoFind.`
      : `Installazione non riuscita: ${why}. I file di prima sono stati rimessi al loro posto.`);
  }

  // Cartelle rimaste vuote.
  for (const d of legacyDirs) await removePath(root, d, true).catch(() => {});
  const newDirs = new Set([...next.keys()].flatMap((p) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
  const oldDirs = [...new Set(remove.flatMap((p) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))]
    .filter((d) => !newDirs.has(d) && !legacyDirs.some((l) => d === l || d.startsWith(`${l}/`)))
    .sort((a, b) => b.length - a.length);
  for (const d of oldDirs) await removePath(root, d).catch(() => {});

  return { written: next.size, removed: remove.length, backup: backupName };
}

// ---------------------------------------------------------------- Download

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Scarica lo zip della release e ne controlla dimensione e impronta.
 * @param {{assetUrl: string, assetSize?: number, assetDigest?: string}} info
 */
export async function downloadRelease(info, { onProgress = () => {}, fetchImpl = fetch } = {}) {
  if (!/^https:\/\/github\.com\//i.test(String(info?.assetUrl || ''))) throw new Error('La release non ha lo zip di DuoFind allegato');
  let res;
  try { res = await fetchImpl(info.assetUrl, { credentials: 'omit', cache: 'no-store' }); } catch { throw new Error('GitHub non raggiungibile: controlla la connessione e riprova'); }
  if (!res.ok) throw new Error(`Download non riuscito (GitHub ha risposto ${res.status})`);
  const total = Number(res.headers.get('content-length')) || Number(info.assetSize) || 0;
  const chunks = [];
  let got = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress({ done: got, total });
  }
  const blob = new Blob(chunks, { type: 'application/zip' });
  if (info.assetSize && blob.size !== Number(info.assetSize)) throw new Error('Download incompleto: riprova');
  if (info.assetDigest) {
    const got256 = hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    if (got256 !== String(info.assetDigest).toLowerCase()) throw new Error('L\'impronta SHA-256 del file scaricato non corrisponde a quella pubblicata su GitHub: non lo installo');
  }
  return blob;
}

// ---------------------------------------------------------------- Cartella ricordata

const DB = 'duofind-updater';

function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function kv(mode, fn) {
  const db = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction('kv', mode);
      const q = fn(t.objectStore('kv'));
      t.oncomplete = () => resolve(q?.result ?? null);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}

/** La cartella di DuoFind indicata dall'utente (o null). */
export const savedFolder = () => kv('readonly', (s) => s.get('folder')).catch(() => null);
export const saveFolder = (handle) => kv('readwrite', (s) => (handle ? s.put(handle, 'folder') : s.delete('folder')));

/** Permesso di modificare la cartella; ask: chiederlo (serve un clic dell'utente). */
export async function folderPermission(handle, ask = false) {
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  if (!ask) return false;
  return (await handle.requestPermission(opts)) === 'granted';
}

export const canPickFolder = () => typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';

/** Finestra del browser per scegliere la cartella (null se annulli). */
export async function pickFolder() {
  if (!canPickFolder()) throw new Error('Questo browser non permette di scegliere una cartella: usa Chrome o Edge aggiornati.');
  try {
    return await window.showDirectoryPicker({ id: 'duofind-cartella', mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    if (e?.name === 'SecurityError' || e?.name === 'NotAllowedError') throw new Error('Il browser non permette a DuoFind di modificare questa cartella (per esempio perché è una cartella di sistema). Aggiorna a mano: estrai lo zip della release sopra la cartella di DuoFind e premi Riavvia.');
    throw e;
  }
}

/** Spazio privato dell'estensione per le copie di sicurezza. */
export async function backupFolder() {
  try { return await (await navigator.storage.getDirectory()).getDirectoryHandle('aggiornamenti', { create: true }); } catch { return null; }
}
