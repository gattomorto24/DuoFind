// Aggiornamento di DuoFind dentro il browser (app/js/services/self-update.js).
// Usa una cartella temporanea nello spazio privato del browser (OPFS) al posto
// della cartella vera dell'estensione. Solo file inventati.
import { describe, assert } from '../lib/harness.js';
import { writeZip, openZip } from '../../app/js/lib/zip.js';
import {
  LEGACY, safePath, readChecked, planInstall, readBytes, writeBytes, listFiles,
  checkFolder, installPackage, downloadRelease,
} from '../../app/js/services/self-update.js';
import { folderState, installLatest, NEEDS_FOLDER } from '../../app/js/services/remote-update.js';
import { releaseInfo } from '../../app/js/services/update-check.js';

const NAME = 'DuoFind prova';
const CURRENT = { name: NAME, version: '1.0.0' };
const man = (version, extra = {}) => JSON.stringify({ manifest_version: 3, name: NAME, version, background: { service_worker: 'extension/background.js', type: 'module' }, ...extra });
const td = new TextDecoder();
const text = async (root, p) => { const b = await readBytes(root, p); return b ? td.decode(b) : null; };

// Zip di una versione: manifest + le tre cartelle dell'estensione.
const pkg = (version, files = {}, extra = {}) => writeZip([
  { name: 'manifest.json', data: man(version, extra) },
  { name: 'extension/background.js', data: `// sw ${version}` },
  { name: 'cronobridge/x.js', data: `// cb ${version}` },
  { name: 'app/a.js', data: `// a ${version}` },
  ...Object.entries(files).map(([name, data]) => ({ name, data })),
]);

let seq = 0;
async function tempDir() {
  const opfs = await navigator.storage.getDirectory();
  const tmp = await opfs.getDirectoryHandle('test-aggiornamento', { create: true });
  return tmp.getDirectoryHandle(`d${Date.now()}-${seq++}`, { create: true });
}
async function cleanup() {
  try { await (await navigator.storage.getDirectory()).removeEntry('test-aggiornamento', { recursive: true }); } catch { /* già tolta */ }
}
async function fill(root, files) {
  for (const [p, data] of Object.entries(files)) await writeBytes(root, p, new TextEncoder().encode(data));
}
const installed = () => ({
  'manifest.json': man('1.0.0'),
  'extension/background.js': '// sw 1.0.0',
  'cronobridge/x.js': '// cb 1.0.0',
  'app/a.js': '// a 1.0.0',
  'app/vecchio.js': '// non c\'è più nella 1.1.0',
  'Aggiorna DuoFind.cmd': '@echo vecchio',
  'updater/host.ps1': '# vecchio',
  'mio-appunto.txt': 'file dell\'utente',
});

// Cartella che non riesce a scrivere un certo file (disco pieno, file bloccato…).
function failingOn(dir, failName) {
  return {
    kind: 'directory',
    name: dir.name,
    async getDirectoryHandle(n, o) { return failingOn(await dir.getDirectoryHandle(n, o), failName); },
    async getFileHandle(n, o) {
      const h = await dir.getFileHandle(n, o);
      if (n !== failName) return h;
      return { kind: 'file', name: n, getFile: () => h.getFile(), createWritable: async () => { throw new DOMException('Disco pieno', 'QuotaExceededError'); } };
    },
    removeEntry: (n, o) => dir.removeEntry(n, o),
    entries: () => dir.entries(),
  };
}

describe('Aggiornamento dal browser: pacchetto', (it) => {
  it('percorsi sicuri', () => {
    assert.equal(safePath('app/js/main.js'), 'app/js/main.js');
    assert.equal(safePath('_locales/it/messages.json'), '_locales/it/messages.json');
    for (const bad of ['../fuori.js', 'app/../../x', '/assoluto', 'C:/Windows/x', 'app\\x.js', '_metadata/x', 'app/_x/y.js', 'app/a<b.js', 'app/punto.', 'app/spazio ', '', 'app//x.js', 'app/./x.js']) {
      assert.equal(safePath(bad), '', `rifiutato: ${bad}`);
    }
  });
  it('controlla che lo zip sia DuoFind, più nuovo e completo', async () => {
    const plan = await planInstall(await openZip(pkg('1.1.0', { 'tools/x.ps1': '#', 'tests/t.js': '//', 'avvia.cmd': '@echo', 'app/b.exe': 'MZ' })), CURRENT, '1.1.0');
    assert.equal(plan.manifest.version, '1.1.0');
    assert.deepEqual(plan.files.map((f) => f.path).sort(), ['app/a.js', 'cronobridge/x.js', 'extension/background.js', 'manifest.json']);
    assert.deepEqual(plan.skipped.sort(), ['app/b.exe', 'avvia.cmd', 'tests/t.js', 'tools/x.ps1'], 'niente programmi né sorgenti');
    // Zip con tutto dentro una sottocartella.
    const nested = writeZip([
      { name: 'DuoFind-1.1.0/manifest.json', data: man('1.1.0') },
      { name: 'DuoFind-1.1.0/app/a.js', data: '//' },
      { name: 'DuoFind-1.1.0/extension/background.js', data: '//' },
      { name: 'DuoFind-1.1.0/cronobridge/x.js', data: '//' },
    ]);
    assert.equal((await planInstall(await openZip(nested), CURRENT)).files.length, 4);
  });
  it('rifiuta gli zip sbagliati', async () => {
    const rej = async (zip, re, exp = '') => assert.rejects(planInstall(await openZip(zip), CURRENT, exp), re);
    await rej(pkg('1.1.0', {}, { key: 'MIIB' }), /identità/);
    await rej(pkg('1.0.0'), /non è più nuova/);
    await rej(pkg('0.9.0'), /non è più nuova/);
    await rej(pkg('1.2.0'), /non la 1\.1\.0/, '1.1.0');
    await rej(pkg('1.1.0', {}, { name: 'Un\'altra estensione' }), /non contiene DuoFind/);
    await rej(writeZip([{ name: 'leggimi.txt', data: 'x' }]), /manca manifest\.json/);
    await rej(writeZip([{ name: 'manifest.json', data: man('1.1.0') }, { name: 'app/a.js', data: '' }, { name: 'extension/background.js', data: '' }]), /manca la cartella cronobridge/);
    await rej(writeZip([{ name: 'manifest.json', data: man('1.1.0') }, { name: 'app/a.js', data: '' }, { name: 'extension/altro.js', data: '' }, { name: 'cronobridge/x.js', data: '' }]), /manca extension\/background\.js/);
    await rej(pkg('1.1.0', { '../fuori.js': 'x' }), /percorso non valido/);
  });
  it('si accorge dei file danneggiati', async () => {
    const good = (await openZip(pkg('1.1.0'))).find((e) => e.name === 'app/a.js');
    assert.equal(td.decode(await readChecked(good)), '// a 1.1.0');
    await assert.rejects(readChecked({ ...good, crc: (good.crc + 1) >>> 0 }), /danneggiato/);
    await assert.rejects(readChecked({ ...good, size: good.size + 1 }), /danneggiato/);
  });
});

describe('Aggiornamento dal browser: cartella e installazione', (it) => {
  it('riconosce la cartella giusta', async () => {
    const yes = { sameAsLoaded: async () => true };
    const empty = await tempDir();
    await assert.rejects(checkFolder(empty, CURRENT, yes), /non c'è manifest\.json/);
    const other = await tempDir();
    await fill(other, { 'manifest.json': JSON.stringify({ name: 'Altro', version: '1.0.0' }) });
    await assert.rejects(checkFolder(other, CURRENT, yes), /non contiene DuoFind/);
    const dev = await tempDir();
    await fill(dev, { 'manifest.json': man('1.0.0'), 'tools/package-extension.ps1': '#' });
    await assert.rejects(checkFolder(dev, CURRENT, yes), /sorgenti/);
    const ok = await tempDir();
    await fill(ok, installed());
    await assert.rejects(checkFolder(ok, CURRENT, { sameAsLoaded: async () => false }), /Caricata da/);
    await checkFolder(ok, CURRENT, yes);
  });
  it('installa, toglie i file vecchi e i programmi, tiene i file dell\'utente', async () => {
    const root = await tempDir();
    const backupRoot = await tempDir();
    await fill(root, installed());
    const phases = [];
    const r = await installPackage({
      root, backupRoot, current: CURRENT, expected: '1.1.0',
      zip: pkg('1.1.0', { 'app/nuova/b.js': '// b' }),
      onProgress: (p) => phases.push(p),
    });
    assert.equal(r.from, '1.0.0');
    assert.equal(r.to, '1.1.0');
    assert.equal(r.written, 5);
    assert.equal(JSON.parse(await text(root, 'manifest.json')).version, '1.1.0');
    assert.equal(await text(root, 'app/a.js'), '// a 1.1.0');
    assert.equal(await text(root, 'app/nuova/b.js'), '// b');
    assert.equal(await text(root, 'app/vecchio.js'), null, 'tolto il file che la versione nuova non ha');
    for (const l of LEGACY) assert.equal(await readBytes(root, l).catch(() => null), null, `tolto ${l}`);
    assert.deepEqual((await listFiles(root)).sort(), ['app/a.js', 'app/nuova/b.js', 'cronobridge/x.js', 'extension/background.js', 'manifest.json', 'mio-appunto.txt']);
    let hasUpdaterDir = true;
    try { await root.getDirectoryHandle('updater'); } catch { hasUpdaterDir = false; }
    assert.equal(hasUpdaterDir, false, 'cartella del vecchio programma tolta');
    assert.ok(phases.some((p) => p.done === p.total && p.total > 0), 'avanzamento fino in fondo');
    // Copia di sicurezza con i file di prima.
    const b = await backupRoot.getDirectoryHandle(r.backup);
    assert.equal(await text(b, 'app/a.js'), '// a 1.0.0');
    assert.equal(await text(b, 'app/vecchio.js'), '// non c\'è più nella 1.1.0');
    assert.equal(JSON.parse(await text(b, 'manifest.json')).version, '1.0.0');
    assert.equal(await text(b, 'mio-appunto.txt'), null, 'i file dell\'utente non servono nella copia');
  });
  it('tiene solo le ultime due copie di sicurezza', async () => {
    const root = await tempDir();
    const backupRoot = await tempDir();
    await fill(root, installed());
    let version = '1.0.0';
    for (const next of ['1.1.0', '1.2.0', '1.3.0']) {
      await installPackage({ root, backupRoot, current: { name: NAME, version }, zip: pkg(next) });
      version = next;
      await new Promise((res) => setTimeout(res, 5));
    }
    const names = [];
    for await (const [n] of backupRoot.entries()) names.push(n);
    assert.equal(names.length, 2);
    assert.ok(names.some((n) => n.endsWith('-1.2.0')) && names.some((n) => n.endsWith('-1.1.0')), names.join(', '));
  });
  it('se la scrittura si blocca rimette i file di prima', async () => {
    const real = await tempDir();
    await fill(real, installed());
    const root = failingOn(real, 'x.js');
    await assert.rejects(
      installPackage({ root, current: CURRENT, zip: pkg('1.1.0', { 'app/nuova/b.js': '// b' }) }),
      /Disco pieno\. I file di prima sono stati rimessi/,
    );
    assert.equal(JSON.parse(await text(real, 'manifest.json')).version, '1.0.0');
    assert.equal(await text(real, 'app/a.js'), '// a 1.0.0', 'file riscritto e poi rimesso');
    assert.equal(await text(real, 'app/nuova/b.js'), null, 'file nuovo tolto');
    assert.equal(await text(real, 'app/vecchio.js'), '// non c\'è più nella 1.1.0');
    assert.equal(await text(real, 'Aggiorna DuoFind.cmd'), '@echo vecchio', 'nulla tolto');
  });
  it('fine dei test sulla cartella', cleanup);
});

describe('Aggiornamento dal browser: download', (it) => {
  const zip = pkg('1.1.0');
  const sha = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const fetchOk = async () => new Response(zip, { headers: { 'content-length': String(zip.size) } });
  const URL_OK = 'https://github.com/mario/duofind/releases/download/v1.1.0/DuoFind-estensione-1.1.0.zip';
  it('scarica e controlla dimensione e impronta', async () => {
    const digest = await sha(zip);
    const seen = [];
    const got = await downloadRelease({ assetUrl: URL_OK, assetSize: zip.size, assetDigest: digest.toUpperCase() }, { fetchImpl: fetchOk, onProgress: (p) => seen.push(p) });
    assert.equal(got.size, zip.size);
    assert.equal(seen.at(-1).done, zip.size);
    await assert.rejects(downloadRelease({ assetUrl: URL_OK, assetDigest: '0'.repeat(64) }, { fetchImpl: fetchOk }), /SHA-256/);
    await assert.rejects(downloadRelease({ assetUrl: URL_OK, assetSize: zip.size + 10 }, { fetchImpl: fetchOk }), /incompleto/);
  });
  it('solo da github.com e con errori chiari', async () => {
    await assert.rejects(downloadRelease({ assetUrl: 'https://evil.example/DuoFind.zip' }, { fetchImpl: fetchOk }), /zip di DuoFind/);
    await assert.rejects(downloadRelease({ assetUrl: '' }, { fetchImpl: fetchOk }), /zip di DuoFind/);
    await assert.rejects(downloadRelease({ assetUrl: URL_OK }, { fetchImpl: async () => new Response('no', { status: 404 }) }), /404/);
    await assert.rejects(downloadRelease({ assetUrl: URL_OK }, { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), /non raggiungibile/);
  });
  it('dimensione e impronta lette dalla release', () => {
    const asset = { name: 'DuoFind-estensione-1.1.0.zip', browser_download_url: URL_OK, size: 1234, digest: `sha256:${'AB'.repeat(32)}` };
    const r = releaseInfo({ tag_name: 'v1.1.0', assets: [asset] }, '1.0.0');
    assert.equal(r.assetSize, 1234);
    assert.equal(r.assetDigest, 'ab'.repeat(32));
    const none = releaseInfo({ tag_name: 'v1.1.0', assets: [{ ...asset, digest: null, size: undefined }] }, '1.0.0');
    assert.equal(none.assetDigest, '');
    assert.equal(none.assetSize, 0);
  });
});

// ---------------------------------------------------------------- Chiesto dal telefono

describe('Aggiornamento chiesto dal telefono', (it) => {
  const zip = () => writeZip([{ name: 'manifest.json', data: man('1.1.0') }, { name: 'extension/background.js', data: '// sw 1.1.0' }, { name: 'cronobridge/x.js', data: '//' }, { name: 'app/a.js', data: '// a 1.1.0' }]);
  const info = { version: '1.1.0', newer: true, assetUrl: 'https://github.com/x/y.zip', assetDigest: 'a'.repeat(64) };
  const setup = async (update = {}, io = {}) => {
    const root = await tempDir(); const asked = []; const phases = [];
    await fill(root, { ...installed(), 'Annunci/eBay/Vasi/Vaso/descrizione.txt': 'mia' });
    return {
      root, asked, phases,
      run: () => installLatest({
        onProgress: (p) => phases.push(p), request: async (type) => { asked.push(type); return { name: NAME, current: '1.0.0', disk: '1.0.0', restartNeeded: false, lastError: null, info, ...update }; },
        io: { savedFolder: async () => root, folderPermission: async (h, ask) => { assert.equal(ask, false, 'da solo non chiede mai permessi'); return true; }, checkFolder: async () => {}, downloadRelease: async () => zip(), backupFolder: async () => null, ...io },
      }),
    };
  };

  it('installa l\'ultima release senza chiedere niente e senza toccare gli annunci salvati', async () => {
    const t = await setup();
    assert.deepEqual(await t.run(), { from: '1.0.0', to: '1.1.0' });
    assert.equal(await text(t.root, 'app/a.js'), '// a 1.1.0');
    assert.equal(await text(t.root, 'Annunci/eBay/Vasi/Vaso/descrizione.txt'), 'mia');
    assert.deepEqual(t.asked, ['checkUpdate'], 'il riavvio lo decide il service worker');
    assert.ok(t.phases.some((p) => /Scarica DuoFind 1\.1\.0/.test(p)));
  });

  it('non tocca niente senza permesso, impronta, rete o novità', async () => {
    const same = async (t, re) => { await assert.rejects(t.run(), re); assert.equal(await text(t.root, 'app/a.js'), '// a 1.0.0'); };
    await same(await setup({}, { savedFolder: async () => null }), /Dai il permesso/);
    await same(await setup({}, { folderPermission: async () => false }), /Dai il permesso/);
    await same(await setup({ info: { ...info, assetDigest: '' } }), /impronta/);
    await same(await setup({ lastError: 'GitHub non raggiungibile' }), /non raggiungibile/);
    await same(await setup({}, { checkFolder: async () => { throw new Error('un\'altra cartella'); } }), /altra cartella/);
    assert.deepEqual(await (await setup({ info: { ...info, newer: false } })).run(), { latest: '1.0.0' });
    assert.deepEqual(await (await setup({ restartNeeded: true, disk: '1.1.0' })).run(), { from: '1.0.0', to: '1.1.0' }, 'file già al loro posto: basta il riavvio');
    assert.includes(NEEDS_FOLDER, 'una volta sola');
  });

  it('due installazioni insieme: la seconda si ferma', async () => {
    let open; const gate = new Promise((r) => { open = r; });
    const held = navigator.locks.request('duofind-installazione', () => gate);
    await new Promise((r) => setTimeout(r));
    await assert.rejects((await setup()).run(), /già in corso/);
    open(); await held;
    assert.equal((await (await setup()).run()).to, '1.1.0');
  });

  it('stato del permesso', async () => {
    const of = (saved, permission) => folderState({ saved: async () => saved, permission });
    assert.equal(await of(null), 'none');
    assert.equal(await of({}, async () => true), 'ready');
    assert.equal(await of({}, async () => false), 'ask');
    assert.equal(await of({}, async () => { throw new Error('x'); }), 'ask');
    await cleanup();
  });
});
