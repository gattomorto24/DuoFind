// Trasloco di DuoFind in un'altra cartella (app/js/services/move-folder.js).
// Cartelle temporanee nello spazio privato del browser (OPFS) al posto delle
// cartelle vere, database di prova separati, chrome.storage finto. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { writeZip } from '../../app/js/lib/zip.js';
import { deleteDatabase, useDatabase, putMany, getAll, put } from '../../app/js/db/db.js';
import { readBytes, writeBytes, listFiles } from '../../app/js/services/self-update.js';
import {
  encodeValue, decodeValue, exportData, importData, readMoveIndex, moveTarget, copyOwnFiles, installFromZip, NoFileList,
  moveTo, removeMoveFiles, storageSnapshot, moveTotals, guideText, MOVE_DIR, INDEX_FILE, FILES_LIST, GUIDE_FILE,
} from '../../app/js/services/move-folder.js';

const NAME = 'DuoFind prova';
const CURRENT = { name: NAME, version: '1.6.3' };
const te = new TextEncoder();
const td = new TextDecoder();
const DB_A = 'duofind-test-trasloco-a';
const DB_B = 'duofind-test-trasloco-b';
const ARCH_A = 'duofind-test-trasloco-archivio-a';
const ARCH_B = 'duofind-test-trasloco-archivio-b';

let seq = 0;
async function tempDir() {
  const opfs = await navigator.storage.getDirectory();
  const tmp = await opfs.getDirectoryHandle('test-trasloco', { create: true });
  return tmp.getDirectoryHandle(`d${Date.now()}-${seq++}`, { create: true });
}
async function cleanup() {
  try { await (await navigator.storage.getDirectory()).removeEntry('test-trasloco', { recursive: true }); } catch { /* già tolta */ }
}
async function fill(root, files) {
  for (const [p, data] of Object.entries(files)) await writeBytes(root, p, typeof data === 'string' ? te.encode(data) : data);
}
const text = async (root, p) => { const b = await readBytes(root, p); return b ? td.decode(b) : null; };
const blobText = async (b) => td.decode(new Uint8Array(await b.arrayBuffer()));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));

// Come fa l'estensione con i propri file: fetch di un file della cartella.
const fetchFrom = (dir, { fail = '' } = {}) => async (path) => {
  if (fail && path === fail) throw new TypeError('Failed to fetch');
  const parts = path.split('/');
  const name = parts.pop();
  try {
    let d = dir;
    for (const p of parts) d = await d.getDirectoryHandle(p);
    return new Response(await (await d.getFileHandle(name)).getFile());
  } catch { throw new TypeError('Failed to fetch'); }
};

// chrome.storage.local finto.
function fakeStorage(init = {}) {
  const data = JSON.parse(JSON.stringify(init));
  return {
    data,
    async get(keys) {
      if (keys === null) return JSON.parse(JSON.stringify(data));
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(list.filter((k) => k in data).map((k) => [k, data[k]]));
    },
    async set(o) { Object.assign(data, JSON.parse(JSON.stringify(o))); },
  };
}

// Archivio delle foto di CronoBridge di prova (stessa struttura: versione 1, archivio "images", chiavi esterne).
function openArchive(name) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function archivePut(name, entries) {
  const db = await openArchive(name);
  await new Promise((resolve, reject) => {
    const t = db.transaction('images', 'readwrite');
    for (const [k, v] of entries) t.objectStore('images').put(v, k);
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
  db.close();
}
async function archiveAll(name) {
  const db = await openArchive(name);
  const out = await new Promise((resolve, reject) => {
    const t = db.transaction('images', 'readonly');
    const s = t.objectStore('images');
    const k = s.getAllKeys(); const v = s.getAll();
    t.oncomplete = () => resolve(k.result.map((key, i) => [key, v.result[i]]));
    t.onerror = () => reject(t.error);
  });
  db.close();
  return out;
}
const dropDb = (name) => new Promise((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });

// Dati inventati di una copia di DuoFind.
const listing = (id, extra = {}) => ({ id, platform: id.split(':')[0], externalId: id.split(':')[1], title: `Oggetto di prova ${id}`, price: 1250, photos: [{ url: `https://example.invalid/${id}.jpg` }], ...extra });
async function seedA() {
  await deleteDatabase(DB_A);
  useDatabase(DB_A);
  const listings = [];
  for (let i = 1; i <= 7; i++) listings.push(listing(`ebay:10000000000${i}`, { status: { state: i === 3 ? 'sold' : 'active', checkedAt: '2026-11-30T10:00:00.000Z' } }));
  listings.push(listing('vinted:555', { firstSeen: new Date('2026-10-01T08:00:00Z'), tags: new Set(['libro', 'usato']) }));
  await putMany('listings', listings);
  await putMany('images', [
    { id: 'thumb:ebay:100000000001', listingId: 'ebay:100000000001', kind: 'thumb', blob: new Blob(['miniatura-1'], { type: 'image/jpeg' }), hash: new Uint8Array([1, 2, 3, 250]) },
    { id: 'thumb:vinted:555', listingId: 'vinted:555', kind: 'thumb', blob: new Blob(['miniatura-vinted'], { type: 'image/webp' }) },
    { id: 'photo:vinted:555:0', listingId: 'vinted:555', kind: 'photo', blob: new Blob(['foto grande '.repeat(20)], { type: 'image/jpeg' }) },
  ]);
  await putMany('matches', [{ id: 'ebay:100000000001|vinted:555', aId: 'ebay:100000000001', bId: 'vinted:555', status: 'accepted', level: 'certain', score: 0.97 }]);
  await putMany('decisions', [{ key: 'ebay:100000000002|vinted:555', decision: 'rejected', at: '2026-11-01T00:00:00.000Z' }]);
  await putMany('settings', [{ key: 'profiles', value: { ebay: 'venditore-prova', vinted: 'utente-prova' } }, { key: 'theme', value: 'dark' }]);
  await putMany('imports', [{ id: 4, at: '2026-09-01T00:00:00.000Z', platform: 'ebay', file: new File(['a;b'], 'prova.csv', { type: 'text/csv', lastModified: 1700000000000 }) }]);
  await putMany('meta', [{ key: 'lastAnalysis', value: { at: '2026-11-30T10:00:00.000Z' } }, { key: 'trasloco', value: { cleaned: 'x' } }, { key: 'keep', value: ['vinted:555'] }]);
  await dropDb(ARCH_A);
  await archivePut(ARCH_A, [['20261130-zip:foto/1.jpg', new Blob(['archivio-1'], { type: 'image/jpeg' })], ['20261130-zip:foto/2.png', new Blob(['archivio-2'], { type: 'image/png' })]]);
  return listings;
}
const storageA = () => fakeStorage({
  queue: [{ id: 'q1', title: 'Oggetto in coda' }], cronoBridgePreferences: { lingua: 'it' }, cronoBridgeVintedSorterListings: [{ id: 555 }],
  duofindUpdate: { repo: 'prova/duofind', checkedAt: '2026-12-01T00:00:00.000Z', info: { version: '9.9.9' } },
  duofindJustUpdated: { from: '1.6.2', to: '1.6.3' }, cronoBridgeVintedSorterSourceTabId: 42, duofindMoved: { at: 'x' }, showBadge: false,
});
const INFO = { version: '1.6.3', from: { id: 'abcdefghijklmnopabcdefghijklmnop', version: '1.6.3' } };

describe('Trasloco: valori nei file', (it) => {
  it('Blob, date, numeri speciali, array tipizzati, Map e Set tornano uguali', async () => {
    const v = {
      s: 'testo', n: 1.5, nan: NaN, inf: -Infinity, nul: null, t: true, big: 10n,
      d: new Date('2026-01-02T03:04:05Z'), bad: new Date(NaN), arr: [1, undefined, 'x'],
      u8: new Uint8Array([1, 2, 255]), f32: new Float32Array([1.5, -2]), buf: new Uint8Array([9, 8]).buffer,
      map: new Map([['a', 1]]), set: new Set([1, 2]), re: /ab+c/gi,
      nested: { __df: 'non è un segnaposto', b: new Blob(['ciao'], { type: 'text/plain' }) },
      skip: undefined, fn: () => 1,
    };
    const blobs = [];
    const e = encodeValue(v, blobs);
    assert.equal(blobs.length, 1);
    Object.assign(blobs[0].ph, { p: 'pacco', o: 0, s: blobs[0].blob.size, t: blobs[0].blob.type });
    const pack = new Blob([blobs[0].blob]);
    const back = decodeValue(JSON.parse(JSON.stringify(e)), (ph) => pack.slice(ph.o, ph.o + ph.s, ph.t));
    assert.equal(back.s, 'testo'); assert.equal(back.n, 1.5); assert.ok(Number.isNaN(back.nan)); assert.equal(back.inf, -Infinity);
    assert.equal(back.nul, null); assert.equal(back.t, true); assert.equal(back.big, 10n);
    assert.equal(back.d.toISOString(), '2026-01-02T03:04:05.000Z'); assert.ok(Number.isNaN(back.bad.getTime()));
    assert.equal(back.arr.length, 3); assert.equal(back.arr[1], undefined); assert.equal(back.arr[2], 'x');
    assert.ok(back.u8 instanceof Uint8Array); assert.deepEqual([...back.u8], [1, 2, 255]);
    assert.ok(back.f32 instanceof Float32Array); assert.deepEqual([...back.f32], [1.5, -2]);
    assert.ok(back.buf instanceof ArrayBuffer); assert.deepEqual([...new Uint8Array(back.buf)], [9, 8]);
    assert.equal(back.map.get('a'), 1); assert.ok(back.set.has(2)); assert.equal(back.re.source, 'ab+c'); assert.equal(back.re.flags, 'gi');
    assert.equal(back.nested.__df, 'non è un segnaposto');
    assert.equal(await blobText(back.nested.b), 'ciao'); assert.equal(back.nested.b.type, 'text/plain');
    assert.ok(!('skip' in back) && !('fn' in back));
  });

  it('chrome.storage: restano fuori lo stato della copia vecchia e quello degli aggiornamenti', async () => {
    const snap = await storageSnapshot(storageA());
    assert.deepEqual(Object.keys(snap).sort(), ['cronoBridgePreferences', 'cronoBridgeVintedSorterListings', 'duofindUpdate', 'queue', 'showBadge']);
    assert.deepEqual(snap.duofindUpdate, { repo: 'prova/duofind' });
    const none = await storageSnapshot(fakeStorage({ duofindUpdate: { checkedAt: 'x' } }));
    assert.deepEqual(none, {});
  });
});

describe('Trasloco: dati da una copia all\'altra', (it) => {
  it('esporta e reimporta tutto: database, foto, archivio di CronoBridge, chrome.storage', async () => {
    const listings = await seedA();
    const dir = await tempDir();
    const steps = [];
    const index = await exportData(dir, { archiveName: ARCH_A, storage: storageA(), info: INFO, packMax: 40, batch: 3, onProgress: (p) => steps.push(p) });
    assert.equal(index.app, 'DuoFind'); assert.equal(index.kind, 'trasloco'); assert.equal(index.version, '1.6.3');
    assert.equal(index.from.id, INFO.from.id);
    assert.equal(index.stores.listings.count, 8); assert.equal(index.stores.listings.parts.length, 3, 'a gruppi di 3');
    assert.equal(index.stores.images.count, 3); assert.equal(index.stores.meta.count, 2, 'il trasloco precedente resta fuori');
    assert.equal(index.archive.count, 2); assert.equal(index.storage.keys, 5);
    assert.atLeast(index.packs.length, 2, 'più pacchi');
    assert.equal(index.bytes, index.packs.reduce((s, p) => s + p.size, 0));
    assert.ok(steps.length > 3 && steps.at(-1).done === steps.at(-1).total);
    // L'indice c'è ed è leggibile come lo legge la copia nuova.
    const read = await readMoveIndex(fetchFrom(dir));
    assert.equal(read.createdAt, index.createdAt);
    assert.deepEqual(moveTotals(read), { listings: 8, images: 3, matches: 1, decisions: 1, items: 0, settings: 2, imports: 1, meta: 2, archive: 2, storage: 5 });

    // Copia nuova con qualcosa dentro: viene sostituito.
    await deleteDatabase(DB_B);
    useDatabase(DB_B);
    await putMany('listings', [listing('ebay:999999999999')]);
    await dropDb(ARCH_B);
    await archivePut(ARCH_B, [['vecchio', new Blob(['x'])]]);
    const storageB = fakeStorage({ duofindUpdate: { checkedAt: 'nuovo' }, propria: 1 });
    const r = await importData(read, { fetchFile: fetchFrom(dir), archiveName: ARCH_B, storage: storageB });
    assert.equal(r.counts.listings, 8); assert.equal(r.archive, 2); assert.equal(r.storageKeys, 5);

    const got = await getAll('listings');
    assert.equal(got.length, 8);
    assert.ok(!got.some((l) => l.id === 'ebay:999999999999'), 'i dati di prima della copia nuova sono sostituiti');
    const v = got.find((l) => l.id === 'vinted:555');
    assert.ok(v.firstSeen instanceof Date && v.firstSeen.toISOString() === '2026-10-01T08:00:00.000Z');
    assert.ok(v.tags instanceof Set && v.tags.has('libro'));
    assert.deepEqual(got.find((l) => l.id === 'ebay:100000000003').status, listings[2].status);
    const imgs = await getAll('images');
    const thumb = imgs.find((i) => i.id === 'thumb:ebay:100000000001');
    assert.ok(thumb.blob instanceof Blob); assert.equal(thumb.blob.type, 'image/jpeg'); assert.equal(await blobText(thumb.blob), 'miniatura-1');
    assert.deepEqual([...thumb.hash], [1, 2, 3, 250]);
    assert.equal(await blobText(imgs.find((i) => i.kind === 'photo').blob), 'foto grande '.repeat(20));
    const imp = (await getAll('imports'))[0];
    assert.ok(imp.file instanceof File); assert.equal(imp.file.name, 'prova.csv'); assert.equal(imp.file.lastModified, 1700000000000); assert.equal(await blobText(imp.file), 'a;b');
    const meta = await getAll('meta');
    assert.deepEqual(meta.map((m) => m.key).sort(), ['keep', 'lastAnalysis']);
    assert.equal((await getAll('settings')).find((s) => s.key === 'profiles').value.vinted, 'utente-prova');
    // Le importazioni continuano a numerarsi dopo quelle portate.
    assert.atLeast(await put('imports', { at: 'adesso' }), 5);

    const arch = await archiveAll(ARCH_B);
    assert.deepEqual(arch.map(([k]) => k), ['20261130-zip:foto/1.jpg', '20261130-zip:foto/2.png']);
    assert.equal(await blobText(arch[1][1]), 'archivio-2'); assert.equal(arch[1][1].type, 'image/png');

    assert.deepEqual(storageB.data.queue, [{ id: 'q1', title: 'Oggetto in coda' }]);
    assert.deepEqual(storageB.data.duofindUpdate, { repo: 'prova/duofind' });
    assert.equal(storageB.data.propria, 1);
    assert.ok(!('duofindJustUpdated' in storageB.data) && !('duofindMoved' in storageB.data) && !('cronoBridgeVintedSorterSourceTabId' in storageB.data));
  });

  it('una foto illeggibile non blocca il trasloco', async () => {
    await seedA();
    const orig = Blob.prototype.arrayBuffer;
    // La miniatura Vinted (16 byte) non si legge più dal database.
    Blob.prototype.arrayBuffer = function arrayBuffer() { return this.size === 16 ? Promise.reject(new DOMException('illeggibile', 'NotReadableError')) : orig.call(this); };
    let index;
    try {
      index = await exportData(await tempDir(), { archiveName: ARCH_A, storage: null, info: INFO });
    } finally { Blob.prototype.arrayBuffer = orig; }
    assert.equal(index.stores.images.count, 2);
    assert.equal(index.skipped.images, 1);
    assert.equal(index.storage, null);
  });

  it('senza archivio di CronoBridge non ne crea uno vuoto', async () => {
    await seedA();
    await dropDb('duofind-test-trasloco-non-esiste');
    const index = await exportData(await tempDir(), { archiveName: 'duofind-test-trasloco-non-esiste', storage: null, info: INFO });
    assert.equal(index.archive, null);
    const dbs = await indexedDB.databases();
    assert.ok(!dbs.some((d) => d.name === 'duofind-test-trasloco-non-esiste'));
  });

  it('file mancanti o di una versione più nuova: errore chiaro', async () => {
    await seedA();
    const dir = await tempDir();
    const index = await exportData(dir, { archiveName: ARCH_A, storage: null, info: INFO, packMax: 40 });
    await deleteDatabase(DB_B);
    useDatabase(DB_B);
    await assert.rejects(importData(index, { fetchFile: fetchFrom(dir, { fail: index.packs[0].name }), archiveName: ARCH_B, storage: null }), /Manca un file del trasloco/);
    await assert.rejects(importData(index, { fetchFile: fetchFrom(dir, { fail: index.stores.matches.parts[0] }), archiveName: ARCH_B, storage: null }), /Manca un file del trasloco/);
    await assert.rejects(importData({ ...index, format: 99 }, { fetchFile: fetchFrom(dir), storage: null }), /più nuova/);
    await assert.rejects(importData({ ...index, stores: { ...index.stores, sconosciuto: { count: 1, parts: [] } } }, { fetchFile: fetchFrom(dir), storage: null }), /non conosce/);
    assert.equal(await readMoveIndex(fetchFrom(await tempDir())), null, 'nessun trasloco');
    const broken = await tempDir();
    await fill(broken, { [INDEX_FILE]: '{"app":"Altro"}' });
    await assert.rejects(readMoveIndex(fetchFrom(broken)), /non è di DuoFind/);
  });
});

// Una cartella con DuoFind «installato» e l'elenco dei suoi file.
const man = (version, extra = {}) => JSON.stringify({ manifest_version: 3, name: NAME, version, background: { service_worker: 'extension/background.js', type: 'module' }, ...extra });
async function extensionDir(version = '1.6.3', { withList = true, listVersion = version } = {}) {
  const files = {
    'manifest.json': man(version), 'extension/background.js': `// sw ${version}`, 'cronobridge/x.js': `// cb ${version}`,
    'app/a.js': `// a ${version}`, 'app/css/b.css': 'body{}', 'LICENSE': 'licenza di prova',
  };
  const dir = await tempDir();
  await fill(dir, files);
  if (withList) {
    const list = { app: 'DuoFind', version: listVersion, files: [] };
    for (const [path, data] of Object.entries(files)) {
      const bytes = te.encode(data);
      list.files.push({ path, size: bytes.length, sha256: await sha256(bytes), ...(path === 'LICENSE' ? { optional: true } : {}) });
    }
    list.files.push({ path: 'LEGGIMI.txt', size: 5, sha256: '0'.repeat(64), optional: true });
    await fill(dir, { [FILES_LIST]: JSON.stringify(list) });
  }
  return dir;
}

describe('Trasloco: cartella nuova e file di DuoFind', (it) => {
  const notLoaded = { sameAsLoaded: async () => false };

  it('sceglie la cartella giusta', async () => {
    const empty = await tempDir();
    const a = await moveTarget(empty, CURRENT, notLoaded);
    assert.ok(a.dir === empty && a.fresh && a.label === empty.name);

    const docs = await tempDir();
    await fill(docs, { 'lettera.txt': 'documento dell\'utente' });
    const b = await moveTarget(docs, CURRENT, notLoaded);
    assert.equal(b.label, `${docs.name}\\DuoFind`); assert.ok(b.fresh);
    assert.equal(await text(docs, 'lettera.txt'), 'documento dell\'utente', 'i file dell\'utente restano');
    assert.equal(b.dir.name, 'DuoFind');

    const again = await extensionDir();
    const c = await moveTarget(again, CURRENT, notLoaded);
    assert.ok(!c.fresh, 'una cartella con DuoFind si può riusare');
    await assert.rejects(moveTarget(again, CURRENT, { sameAsLoaded: async () => true }), /carica già/);

    const dev = await extensionDir();
    await fill(dev, { 'tools/package-extension.ps1': '# script' });
    await assert.rejects(moveTarget(dev, CURRENT, notLoaded), /sorgenti/);

    const busyDocs = await tempDir();
    await fill(busyDocs, { 'a.txt': 'x', 'DuoFind/altro.txt': 'y' });
    await assert.rejects(moveTarget(busyDocs, CURRENT, notLoaded), /altri file/);
  });

  it('copia i propri file secondo l\'elenco, controllando dimensioni e impronte', async () => {
    const src = await extensionDir();
    const dst = await tempDir();
    const steps = [];
    await copyOwnFiles(dst, { current: CURRENT, fetchOwn: fetchFrom(src), onProgress: (p) => steps.push(p.phase) });
    const files = (await listFiles(dst)).sort();
    assert.deepEqual(files, ['LICENSE', 'app/a.js', 'app/css/b.css', 'cronobridge/x.js', FILES_LIST, 'extension/background.js', 'manifest.json'].sort());
    assert.equal(await text(dst, 'manifest.json'), man('1.6.3'));
    assert.includes(steps, 'Scrivo i file di DuoFind…');

    const broken = await extensionDir();
    await fill(broken, { 'app/a.js': '// cambiato' });
    await assert.rejects(copyOwnFiles(await tempDir(), { current: CURRENT, fetchOwn: fetchFrom(broken) }), /non è quello di DuoFind/);
    const missing = await extensionDir();
    await assert.rejects(copyOwnFiles(await tempDir(), { current: CURRENT, fetchOwn: fetchFrom(missing, { fail: 'cronobridge/x.js' }) }), /Manca un file di DuoFind/);
  });

  it('senza elenco (o di un\'altra versione) chiede lo zip', async () => {
    for (const opts of [{ withList: false }, { listVersion: '1.6.2' }]) {
      try {
        await copyOwnFiles(await tempDir(), { current: CURRENT, fetchOwn: fetchFrom(await extensionDir('1.6.3', opts)) });
        assert.ok(false, 'atteso un errore');
      } catch (e) { assert.ok(e instanceof NoFileList, e.message); }
    }
  });

  it('dallo zip: stessa versione o più nuova', async () => {
    const zip = (v) => writeZip([
      { name: 'manifest.json', data: man(v) }, { name: 'extension/background.js', data: '// sw' },
      { name: 'cronobridge/x.js', data: '// cb' }, { name: 'app/a.js', data: '// a' },
    ]);
    const dst = await tempDir();
    await installFromZip(dst, await zip('1.6.3'), CURRENT);
    assert.equal(JSON.parse(await text(dst, 'manifest.json')).version, '1.6.3');
    await installFromZip(await tempDir(), await zip('1.7.0'), CURRENT);
    await assert.rejects(installFromZip(await tempDir(), await zip('1.6.2'), CURRENT), /più vecchio/);
  });

  it('trasloco completo, rifatto nella stessa cartella, e pulizia finale', async () => {
    await seedA();
    const src = await extensionDir();
    const target = await moveTarget(await tempDir(), CURRENT, notLoaded);
    const first = await moveTo(target, { current: CURRENT, info: INFO, fetchOwn: fetchFrom(src), exportOpts: { archiveName: ARCH_A, storage: storageA() } });
    const root = target.dir;
    assert.ok(await readBytes(root, 'manifest.json'));
    assert.equal((await readMoveIndex(fetchFrom(await root.getDirectoryHandle(MOVE_DIR)))).createdAt, first.createdAt);
    const guide = await text(root, GUIDE_FILE);
    assert.ok(guide.includes('Porta qui i miei dati') && guide.includes(INFO.from.id) && guide.includes('8 annunci'));
    assert.equal(guide, guideText(first));

    // Rifatto: la cartella ora contiene DuoFind (non è quella caricata) e il trasloco vecchio sparisce.
    await new Promise((r) => setTimeout(r, 5));
    const t2 = await moveTarget(root, CURRENT, notLoaded);
    await fill(root, { [`${MOVE_DIR}/avanzo.json`]: '[]' });
    const second = await moveTo(t2, { current: CURRENT, info: INFO, fetchOwn: fetchFrom(src), exportOpts: { archiveName: ARCH_A, storage: null } });
    assert.notEqual(second.createdAt, first.createdAt);
    assert.equal(await readBytes(root, `${MOVE_DIR}/avanzo.json`), null);

    assert.equal(await removeMoveFiles(root), true);
    assert.equal(await readBytes(root, `${MOVE_DIR}/${INDEX_FILE}`), null);
    assert.equal(await readBytes(root, GUIDE_FILE), null);
    assert.ok(await readBytes(root, 'manifest.json'), 'DuoFind resta');
    assert.equal(await removeMoveFiles(root), false);
  });

  it('pulizia dei dati di prova', async () => {
    await cleanup();
    await deleteDatabase(DB_A);
    await deleteDatabase(DB_B);
    await dropDb(ARCH_A);
    await dropDb(ARCH_B);
    const left = (await indexedDB.databases()).filter((d) => d.name.startsWith('duofind-test-trasloco'));
    assert.deepEqual(left.map((d) => d.name), []);
  });
});
