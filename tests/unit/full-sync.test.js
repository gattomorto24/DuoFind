// Sincronizzazione completa: cartelle degli annunci (app/js/services/listing-folders.js
// e full-sync.js). La cartella di DuoFind è una cartella temporanea nello spazio
// privato del browser (OPFS). Annunci, foto e pagine sono inventati.
import { describe, assert } from '../lib/harness.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import * as repo from '../../app/js/db/repo.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';
import { classifyListingPage } from '../../app/js/services/listing-status.js';
import { categoryPath } from '../../app/js/import/ebay-page.js';
import { categoryFolders, folderName, folderText, needsReading, openFolders, photoKey, sheetOf, wantedPath } from '../../app/js/services/listing-folders.js';
import { fullSyncEstimate, startFullSync } from '../../app/js/services/full-sync.js';
import { startStatusCheck, SLOW_READS } from '../../app/js/services/status-check.js';
import { kindOf, listFiles, readBytes, removePath, writeBytes } from '../../app/js/services/self-update.js';
import { resultLines } from '../../app/js/ui/full-sync-ui.js';
import { steadySleep } from '../../app/js/lib/steady-sleep.js';
import { ebayItemPage, ebaySellerPage, vintedItemPage } from '../lib/listing-pages.js';

const TMP = 'test-cartelle';
let seq = 0;
async function tempDir() {
  const opfs = await navigator.storage.getDirectory();
  return (await opfs.getDirectoryHandle(TMP, { create: true })).getDirectoryHandle(`d${Date.now()}-${seq++}`, { create: true });
}
async function fresh() {
  const name = `duofind-test-cartelle-${++seq}`;
  await deleteDatabase(name); useDatabase(name);
}
const text = async (root, p) => { const b = await readBytes(root, p); return b ? new TextDecoder().decode(b) : null; };
const tree = async (root) => (await listFiles(root)).sort();

async function image(type = 'image/jpeg', color = '#36c') {
  const c = new OffscreenCanvas(8, 8);
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, 8, 8);
  return c.convertToBlob({ type });
}
const L = (n, extra = {}) => ({
  id: `ebay:${300000000000 + n}`, platform: 'ebay', externalId: String(300000000000 + n), url: `https://www.ebay.it/itm/${300000000000 + n}`,
  title: `Vaso finto ${n}`, price: 1200, photos: [], sheet: { at: 'x', description: `Descrizione ${n}`, photos: [`https://i.ebayimg.com/images/g/F${n}a/s-l1600.jpg`, `https://i.ebayimg.com/images/g/F${n}b/s-l1600.jpg`], category: ['Arte e antiquariato', 'Porcellana', 'Vasi'] }, ...extra,
});
const V = 'Annunci/eBay/Arte e antiquariato/Vasi';

describe('Cartelle degli annunci', (it) => {
  it('nomi validi in Windows, leggibili e corti', () => {
    assert.equal(folderName('Vaso 50% "blu": a/b\\c?*<x>|.. '), 'Vaso 50 blu a b c x');
    assert.equal(folderName('  '), 'Senza titolo');
    assert.equal(folderName('CON'), 'CON (annuncio)');
    assert.equal(folderName('libro.lnk'), 'libro lnk (annuncio)');
    assert.equal(folderName('_segreto.'), 'segreto');
    assert.equal([...folderName('😀'.repeat(200))].length, 80, 'non spezza le emoji');
    assert.equal(folderName(`${'a'.repeat(79)} fine`).length, 79);
  });

  it('categoria: la più generale e la più precisa; senza categoria ha la sua cartella', () => {
    assert.deepEqual(categoryFolders(L(1)), ['Arte e antiquariato', 'Vasi']);
    assert.deepEqual(categoryFolders({ category: 'Libri > Narrativa' }), ['Libri', 'Narrativa']);
    assert.deepEqual(categoryFolders({ category: 'Libri' }), ['Libri']);
    assert.deepEqual(categoryFolders({}), ['Senza categoria']);
    assert.equal(wantedPath(L(1)), 'eBay/Arte e antiquariato/Vasi/Vaso finto 1');
  });

  it('legge il percorso della categoria dalle pagine; la marca di Vinted non è una categoria', () => {
    const ebay = '<nav><ul><li><a class="seo-breadcrumb-text" href="https://www.ebay.it/b/1" data-track="{&quot;a&quot;:&quot;x>y&quot;}"><span>Arte &amp; antiquariato</span></a></li><li><a aria-current="page" class="seo-breadcrumb-text" href="/b/2">Vasi</a></li></ul></nav><a href="/altro">Altro</a>';
    assert.deepEqual(categoryPath(ebay, 'ebay'), ['Arte & antiquariato', 'Vasi']);
    const crumb = (href, t) => `<li><a href="${href}" itemProp="url" data-testid="breadcrumb"><span itemProp="title">${t}</span></a></li>`;
    const vinted = `<ul class="x_breadcrumbs">${crumb('/catalog/1918-home', 'Casa')}${crumb('/catalog/1940-vases', 'Vasi')}${crumb('/catalog/1940-vases/brand/1-ikea', 'IKEA Vasi')}</ul>`;
    assert.deepEqual(categoryPath(vinted, 'vinted'), ['Casa', 'Vasi']);
    const page = vintedItemPage('7000001', { photos: 3 }).replace('"@type":"Product",', '"@type":"Product","description":"Prima riga\\nSeconda &amp; ultima",').replace('</body>', `${vinted}</body>`);
    const r = classifyListingPage({ platform: 'vinted', externalId: '7000001', status: 200, html: page, finalUrl: 'https://www.vinted.it/items/7000001-libro' });
    assert.equal(r.data.description, 'Prima riga\nSeconda & ultima');
    assert.deepEqual(r.data.category, ['Casa', 'Vasi']);
    assert.equal(r.data.images.length, 3);
    assert.ok(r.data.fullImages.every((u) => u.includes('/tc/')), 'foto a grandezza piena');
    assert.equal(photoKey({ url: r.data.images[0] }), photoKey({ url: r.data.fullImages[0] }), 'stessa foto, indirizzo diverso');
  });

  it('Vinted con l’accesso fatto: senza JSON-LD la descrizione si legge dai dati della pagina o dal riquadro', () => {
    const id = '7000002';
    const read = (body) => classifyListingPage({ platform: 'vinted', externalId: id, status: 200, html: `<html><body>${body}</body></html>`, finalUrl: `https://www.vinted.it/items/${id}-libro` }).data?.description;
    const push = (s) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
    const plugin = (value, item = id) => `{"name":"description","data":{"section_title":"Descrizione","description":${JSON.stringify(value)},"item_id":${item}}}`;
    const full = 'Prima riga "tra virgolette"\nSeconda, trovata su eBay.';
    const data = plugin('di un altro', '99') + plugin(full);
    assert.equal(read(push(data.slice(0, 90)) + push(data.slice(90))), 'Prima riga "tra virgolette"\nSeconda, trovata.', 'dati spezzati in due, via «eBay»');
    const long = 'Testo lungo però già pronto. '.repeat(50).trim();
    assert.equal(read(push(`2f:T${new TextEncoder().encode(long).length.toString(16)},${long}30:${plugin('$2f')}`)), long, 'testo lungo in una riga a parte');
    assert.equal(read('<div class="u-text-wrap" itemprop="description"><div><span><span>Solo nel riquadro &amp; basta</span></span></div></div><div>altro</div>'), 'Solo nel riquadro & basta');
  });

  it('una cartella per annuncio con tutte le foto e descrizione.txt; la seconda volta non riscarica', async () => {
    await fresh();
    const root = await tempDir(); const got = [];
    const fetchBlob = async (u) => { got.push(u); return image(u.includes('F2b') ? 'image/png' : u.includes('F1b') ? 'image/webp' : 'image/jpeg'); };
    const f = await openFolders({ root, fetchBlob });
    await f.write(L(1, { sheet: { ...L(1).sheet, description: 'Riga uno\nRiga due' } })); await f.write(L(2)); await f.finish();
    assert.deepEqual(await tree(root), ['Annunci/elenco.csv', `${V}/Vaso finto 1/01.jpg`, `${V}/Vaso finto 1/02.jpg`, `${V}/Vaso finto 1/descrizione.txt`, `${V}/Vaso finto 2/01.jpg`, `${V}/Vaso finto 2/02.png`, `${V}/Vaso finto 2/descrizione.txt`, 'Annunci/indice.json'].sort());
    assert.equal(await text(root, `${V}/Vaso finto 1/descrizione.txt`), 'Riga uno\r\nRiga due\r\n\r\n\r\nPrezzo: 12,00 €');
    assert.deepEqual([...(await readBytes(root, `${V}/Vaso finto 1/02.jpg`)).slice(0, 2)], [0xff, 0xd8], 'il WebP diventa un vero JPEG');
    assert.includes(await text(root, 'Annunci/elenco.csv'), '"eBay";"300000000001";"Vaso finto 1";"12,00";"Online";"2"');
    assert.equal(got.length, 4);
    const again = await openFolders({ root, fetchBlob });
    await again.write(L(1, { sheet: { ...L(1).sheet, description: 'Riga uno\nRiga due' } })); await again.write(L(2));
    assert.equal(got.length, 4, 'niente da riscaricare');
    assert.equal(again.stats.same, 2);
  });

  it('titoli uguali, anche scritti insieme, e cartelle dell\'utente: nessuna si sovrascrive', async () => {
    await fresh();
    const root = await tempDir();
    await writeBytes(root, `${V}/Doppione/mio.txt`, new TextEncoder().encode('mio'));
    const f = await openFolders({ root, fetchBlob: () => image() });
    const [a, b] = await Promise.all([f.write(L(1, { title: 'Doppione' })), f.write(L(2, { title: 'DOPPIONE' }))]);
    assert.deepEqual([a.path, b.path].map((p) => p.split('/').pop()).sort(), ['DOPPIONE (300000000002)', 'Doppione (300000000001)']);
    assert.equal(await text(root, `${V}/Doppione/mio.txt`), 'mio');
    assert.deepEqual((await listFiles(await (await root.getDirectoryHandle('Annunci')).getDirectoryHandle('eBay'))).filter((x) => x.includes('/Doppione/')).length, 1);
  });

  it('modifiche: online si aggiornano, quelle fatte a mano restano, una foto cancellata torna', async () => {
    await fresh();
    const root = await tempDir(); const colors = ['#111', '#222', '#333', '#444', '#555'];
    const fetchBlob = () => image('image/jpeg', colors[0]);
    const f = await openFolders({ root, fetchBlob });
    await f.write(L(1)); await f.write(L(2));
    await writeBytes(root, `${V}/Vaso finto 1/descrizione.txt`, new TextEncoder().encode('Testo mio'));
    await writeBytes(root, `${V}/Vaso finto 1/01.jpg`, new Uint8Array([1, 2, 3]));
    await removePath(root, `${V}/Vaso finto 2/01.jpg`);
    const s = (n, description, photos) => L(n, { sheet: { ...L(n).sheet, description, photos } });
    const url = (k) => `https://i.ebayimg.com/images/g/${k}/s-l1600.jpg`;
    await f.write(s(1, 'Nuova online', [url('F1a'), url('F1b')]));
    assert.equal(await text(root, `${V}/Vaso finto 1/descrizione.txt`), 'Testo mio');
    assert.equal(f.stats.kept, 1);
    assert.equal((await readBytes(root, `${V}/Vaso finto 1/01.jpg`)).length, 3, 'foto ritoccata a mano: resta');
    await f.write(s(2, 'Nuova online', [url('F2a'), url('F2c')]));
    assert.equal(await text(root, `${V}/Vaso finto 2/descrizione.txt`), 'Nuova online\r\n\r\n\r\nPrezzo: 12,00 €');
    assert.equal(await kindOf(root, `${V}/Vaso finto 2/01.jpg`), 'file');
    assert.deepEqual(f.index[L(2).id].photos.map((p) => `${p.k} ${p.n}`), ['F2a 01.jpg', 'F2c 02.jpg']);
    // Tolta dall'annuncio: via anche la copia; la modificata no.
    await f.write(s(2, 'Nuova online', [url('F2a')]));
    assert.equal(await kindOf(root, `${V}/Vaso finto 2/02.jpg`), null);
    await f.write(s(1, 'Nuova online', [url('F1z'), url('F1b')]));
    assert.equal((await readBytes(root, `${V}/Vaso finto 1/01.jpg`)).length, 3);
    assert.equal(f.index[L(1).id].photos[0].n, '01-2.jpg');
  });

  it('titolo o categoria cambiati: la cartella si sposta con i file aggiunti a mano; chiuso: va fra i non più in vendita e torna', async () => {
    await fresh();
    const root = await tempDir(); let got = 0;
    const f = await openFolders({ root, fetchBlob: () => { got++; return image(); } });
    await f.write(L(1));
    await writeBytes(root, `${V}/Vaso finto 1/appunti.txt`, new TextEncoder().encode('misure'));
    const moved = L(1, { title: 'Vaso rosso', sheet: { ...L(1).sheet, category: ['Casa', 'Vasi'] } });
    await f.write(moved);
    assert.equal(await text(root, 'Annunci/eBay/Casa/Vasi/Vaso rosso/appunti.txt'), 'misure');
    assert.equal(await kindOf(root, 'Annunci/eBay/Arte e antiquariato'), null, 'categoria vuota tolta');
    assert.equal(got, 2, 'le foto non si riscaricano');
    assert.ok(await f.retire(moved.id, moved));
    const gone = 'Annunci/Non più in vendita/eBay/Casa/Vasi/Vaso rosso';
    assert.equal(await text(root, `${gone}/appunti.txt`), 'misure');
    assert.ok(!await f.retire(moved.id, moved), 'una volta sola');
    await f.write(moved);
    assert.equal(await text(root, 'Annunci/eBay/Casa/Vasi/Vaso rosso/appunti.txt'), 'misure');
    assert.equal(await kindOf(root, gone), null);
    assert.equal(got, 2);
  });

  it('ordinata a parte (pin): resta al suo posto, tiene l\'ISBN, venduta va via e torna', async () => {
    await fresh();
    const root = await tempDir();
    const f = await openFolders({ root, fetchBlob: () => image() });
    const home = (await f.write(L(1))).path;
    Object.assign(f.index[L(1).id], { pin: true, isbn: '9788804000001' });
    const changed = L(1, { title: 'Altro titolo', sheet: { ...L(1).sheet, category: ['Casa'] } });
    assert.equal((await f.write(changed)).path, home);
    assert.includes(await text(root, `Annunci/${home}/descrizione.txt`), 'ISBN: 9788804000001');
    assert.ok(await f.retire(changed.id, changed));
    assert.equal(await kindOf(root, `Annunci/Non pi\u00f9 in vendita/${home}`), 'directory');
    assert.equal((await f.write(changed)).path, home);
    assert.ok(f.index[L(1).id].pin);
  });

  it('fermata a metà senza indice: la volta dopo riconosce le cartelle e non fa doppioni', async () => {
    await fresh();
    const root = await tempDir();
    const f = await openFolders({ root, fetchBlob: () => image() });
    await f.write(L(1)); // niente finish(): scheda chiusa
    assert.equal(await kindOf(root, 'Annunci/indice.json'), null);
    const g = await openFolders({ root, fetchBlob: () => image() });
    const r = await g.write(L(1));
    assert.equal(r.path, `${V.slice('Annunci/'.length)}/Vaso finto 1`);
    await g.finish();
    await writeBytes(root, 'Annunci/indice.json', new TextEncoder().encode('{rotto'));
    const h = await openFolders({ root, fetchBlob: () => image() });
    assert.equal((await h.write(L(1))).path, r.path, 'indice rovinato: vale la copia nel browser');
  });

  it('in fondo al testo: condizione (solo eBay, solo se lo è davvero) e prezzo', () => {
    assert.equal(folderText(L(1, { condition: 'Di seconda mano · Privato', price: 35050 })), 'Descrizione 1\n\n\nCondizione: Di seconda mano\nPrezzo: 350,50 €');
    assert.equal(folderText(L(1, { condition: 'Venditore professionale' })), 'Descrizione 1\n\n\nPrezzo: 12,00 €');
    assert.equal(folderText(L(1, { platform: 'vinted', condition: 'Buone' }), 'Testo'), 'Testo\n\n\nPrezzo: 12,00 €');
    assert.equal(folderText(L(1, { price: null }), 'Testo'), 'Testo');
    assert.equal(folderText(L(1), ''), 'Prezzo: 12,00 €');
    const solo = L(1, { sellerNote: 'usato in buone condizioni', sheet: { at: 'x', description: 'Vaso finto 1' } });
    assert.equal(folderText(solo), 'Vaso finto 1\nUsato in buone condizioni.\n\n\nPrezzo: 12,00 €', 'solo il titolo: sotto la nota del venditore');
    assert.equal(folderText(L(1, { isbn: '978-88-04-00000-1' }), 'Libro'), 'Libro\n\n\nISBN: 9788804000001\nPrezzo: 12,00 €');
    assert.equal(folderText(L(1, { isbn: 'Non applicabile' }), 'Libro'), 'Libro\n\n\nPrezzo: 12,00 €');
  });

  it('un annuncio Vinted salvato senza descrizione si rilegge', () => {
    const v = (description) => ({ id: 'vinted:7000001', platform: 'vinted', externalId: '7000001', url: 'https://www.vinted.it/items/7000001', sheet: { at: 'x', description } });
    assert.ok(needsReading(v('')));
    assert.ok(!needsReading(v('Testo')));
    assert.ok(!needsReading(L(1, { sheet: { at: 'x', description: '' } })), 'eBay senza descrizione: no');
  });

  it('attesa puntuale: scade da sola e si interrompe subito', async () => {
    const t = Date.now(); await steadySleep(40); assert.ok(Date.now() - t >= 35);
    const ctl = { wake: new Set() }; const p = steadySleep(60000, ctl);
    [...ctl.wake].forEach((f) => f()); await p; assert.ok(Date.now() - t < 5000); assert.equal(ctl.wake.size, 0);
  });
});

// ---------------------------------------------------------------- Giro intero

const settings = () => mergeSettings({ profiles: { ebay: 'venditore_finto', vinted: 'https://www.vinted.it/member/7000001' }, statusCheck: { delaySec: { ebay: 3, vinted: 4 } } });
const crumbs = '<a class="seo-breadcrumb-text" href="/b/1">Casa</a><a class="seo-breadcrumb-text" href="/b/2">Lampade</a>';
const vcrumbs = '<a href="/catalog/1" data-testid="breadcrumb"><span>Libri e media</span></a><a href="/catalog/2" data-testid="breadcrumb"><span>Narrativa</span></a>';

/** Estensione finta: un profilo per sito e le pagine degli annunci. */
function site({ ebay = [], vinted = [], page = null } = {}) {
  const opened = [];
  const request = async (type, p) => {
    if (type === 'sellerPage') return { status: 200, finalUrl: '', html: ebaySellerPage(ebay.map((id) => ({ id, title: `Lampada finta ${id.slice(-2)}` })), { total: ebay.length }) };
    if (type === 'vintedProfilePage') return { status: 200, json: { items: vinted.map((id) => ({ id: Number(id), title: `Libro finto ${id.slice(-2)}`, price: { amount: '5', currency_code: 'EUR' }, url: `https://www.vinted.it/items/${id}`, photos: [] })), pagination: { current_page: 1, total_pages: 1, total_entries: vinted.length } } };
    if (type !== 'checkListing') return { ok: true };
    opened.push(p.externalId);
    const special = page?.(p, opened);
    if (special) return { checkedAt: new Date().toISOString(), evidence: [], ...special };
    const isE = p.platform === 'ebay';
    const html = (isE ? ebayItemPage(p.externalId, { gallery: 3 }) : vintedItemPage(p.externalId, { photos: 2 }).replace('"@type":"Product",', '"@type":"Product","description":"Descrizione Vinted",')).replace('</body>', `${isE ? crumbs : vcrumbs}</body>`);
    const r = classifyListingPage({ platform: p.platform, externalId: p.externalId, status: 200, html, finalUrl: p.url });
    if (isE && p.wantDescription) r.data.description = 'Descrizione del venditore';
    return { ...r, checkedAt: new Date().toISOString() };
  };
  return { request, opened };
}
const E1 = '300000000011'; const E2 = '300000000012'; const V1 = '7000011';
const noSleep = async () => {};

describe('Sincronizzazione completa', (it) => {
  it('dai profili alle cartelle, poi solo le novità; il venduto si sposta', async () => {
    await fresh();
    const root = await tempDir(); const steps = new Set(); let photos = 0;
    const fetchBlob = async () => { photos++; return image(); };
    const go = (s, extra) => startFullSync({ root, settings: settings(), request: s.request, sleep: noSleep, fetchBlob, onProgress: (p) => steps.add(p.step), ...extra }).done;
    const s1 = site({ ebay: [E1, E2], vinted: [V1] });
    const a = await go(s1);
    assert.ok(a.complete, JSON.stringify(a));
    assert.deepEqual([a.total, a.toRead, a.read, a.folders, a.stats.created], [3, 3, 3, 3, 3]);
    assert.deepEqual([...steps], ['profili', 'annunci']);
    const eb = 'Annunci/eBay/Casa/Lampade';
    const files = await tree(root);
    for (const f of [`${eb}/Lampada finta 11/03.jpg`, `${eb}/Lampada finta 12/descrizione.txt`, 'Annunci/Vinted/Libri e media/Narrativa/Libro finto 11/02.jpg']) assert.includes(files, f);
    assert.ok(/^Descrizione del venditore\r\n\r\n\r\n(Condizione: [^\r]+\r\n)?Prezzo: \d+,\d\d €$/.test(await text(root, `${eb}/Lampada finta 11/descrizione.txt`)), 'eBay: descrizione, poi condizione e prezzo');
    assert.equal(await text(root, 'Annunci/Vinted/Libri e media/Narrativa/Libro finto 11/descrizione.txt'), 'Descrizione Vinted\r\n\r\n\r\nPrezzo: 5,00 €');
    assert.equal(photos, 8);
    assert.equal(fullSyncEstimate(await repo.getAllListings(), settings()).read.ebay, 0);
    assert.equal(fullSyncEstimate(await repo.getAllListings(), settings(), { again: true }).read.ebay, 2);
    // Secondo giro: E2 venduto, un annuncio nuovo.
    const E3 = '300000000013';
    await repo.patchListings([[`ebay:${E2}`, { availability: { state: 'active', method: 'profile', checkedAt: '2026-12-01T10:00:00Z' } }]]);
    const s2 = site({ ebay: [E1, E3], vinted: [V1], page: (p) => (p.externalId === E2 ? { state: 'sold', detail: 'venduto' } : null) });
    const b = await go(s2);
    assert.deepEqual(s2.opened.sort(), [E2, E3], `si apre solo lo sparito e il nuovo: ${s2.opened}`);
    assert.equal(photos, 11);
    assert.deepEqual([b.stats.gone, b.stats.created, b.stats.same], [1, 1, 2]);
    assert.equal(await kindOf(root, 'Annunci/Non più in vendita/eBay/Casa/Lampade/Lampada finta 12'), 'directory');
    assert.equal((await repo.getMeta('lastFullSync')).folders, 3);
  });

  it('fermata e ripresa: riparte dagli annunci rimasti', async () => {
    await fresh();
    const root = await tempDir(); let job;
    const ids = Array.from({ length: 5 }, (_, i) => String(7000021 + i));
    const s = site({ vinted: ids, page: (p, opened) => { if (opened.length === 3) job.stop(); return null; } });
    const only = mergeSettings({ profiles: { ebay: '', vinted: 'https://www.vinted.it/member/7000001', skip: { ebay: true } } });
    const opts = { root, settings: only, request: s.request, sleep: noSleep, fetchBlob: () => image() };
    job = startFullSync(opts);
    assert.throws(() => startFullSync(opts), /già in corso/);
    const a = await job.done;
    assert.ok(a.cancelled && !a.complete);
    const before = s.opened.length;
    const s2 = site({ vinted: ids });
    const b = await startFullSync({ ...opts, request: s2.request }).done;
    assert.ok(b.complete, JSON.stringify(b));
    assert.equal(b.folders, 5);
    assert.ok(s2.opened.length < 5 && before + s2.opened.length <= 6, `${before} + ${s2.opened.length}`);
  });

  it('foto non scaricate: si riprovano; disco pieno: si ferma e lo dice', async () => {
    await fresh();
    const root = await tempDir(); let broken = true;
    const s = site({ ebay: [E1], vinted: [V1] });
    const fetchBlob = async (u) => { if (broken && u.includes('foto0002')) throw new Error('rete'); return image(); };
    const opts = { root, settings: settings(), request: s.request, sleep: noSleep, fetchBlob };
    const a = await startFullSync(opts).done;
    assert.equal(a.incomplete, 1); assert.ok(!a.complete);
    assert.ok(resultLines(a).left.some((x) => /foto non scaricate/.test(x)));
    broken = false;
    const b = await startFullSync(opts).done;
    assert.ok(b.complete, JSON.stringify(b)); assert.equal(b.stats.photos, 1);
    const full = { kind: 'directory', name: 'piena', getDirectoryHandle: async () => { throw new DOMException('pieno', 'QuotaExceededError'); } };
    const c = await startFullSync({ ...opts, root: full }).done;
    assert.ok(/spazio sul disco/.test(c.stops.cartella));
  });
});

// ---------------------------------------------------------------- eBay risponde 403

describe('eBay rifiuta altre letture (HTTP 403)', (it) => {
  const denied = () => classifyListingPage({ platform: 'ebay', externalId: E1, status: 403, html: '<html><title>Error Page | eBay</title></html>', finalUrl: '' });
  const list = (n) => Array.from({ length: n }, (_, i) => L(40 + i, { sheet: undefined }));

  it('fa una pausa, riprende una pagina alla volta e finisce; il giro dopo parte già piano', async () => {
    await fresh();
    const items = list(8); await repo.upsertListings(items);
    let bad = 2; let active = 0; let peakAfter = 0; let paused = false; const waits = []; const phases = new Set();
    const request = async (type) => {
      if (type !== 'checkListing') return {};
      active++; if (paused) peakAfter = Math.max(peakAfter, active);
      await new Promise((r) => setTimeout(r)); active--;
      if (bad > 0) { bad--; return denied(); }
      return { state: 'active', detail: '', evidence: [], checkedAt: new Date().toISOString() };
    };
    const run = () => startStatusCheck({ listings: items, settings: settings(), request, sleep: async (ms) => { waits.push(ms); if (ms === 20000) paused = true; }, onProgress: (p) => phases.add(p.phase.ebay) }).done;
    const sum = await run();
    assert.ok(!sum.interrupted, JSON.stringify(sum.stops));
    assert.equal(sum.done, 8); assert.equal(sum.read.length, 8);
    assert.equal(peakAfter, 1, `dopo la pausa una pagina alla volta: ${peakAfter} ${waits}`);
    assert.ok(waits.filter((ms) => ms === 20000).length >= 9, 'almeno tre minuti');
    assert.ok([...phases].some((p) => /rifiuta altre letture: riprendo fra/.test(p)));
    assert.ok(Date.parse((await repo.getMeta(SLOW_READS)).ebay) > Date.now());
    waits.length = 0; await run();
    assert.ok(waits.every((ms) => ms === 6000), String(waits));
  });

  it('se continua si ferma, senza insistere e senza perdere quello già letto', async () => {
    await fresh();
    const items = list(5); await repo.upsertListings(items); let calls = 0;
    const one = mergeSettings({});
    const sum = await startStatusCheck({
      listings: items, settings: one, sleep: noSleep,
      request: async (type) => { if (type !== 'checkListing') return {}; return ++calls <= 2 ? { state: 'active', evidence: [] } : denied(); },
    }).done;
    assert.equal(sum.done, 2); assert.equal(sum.read.length, 2);
    assert.equal(calls, 5, 'una lettura e due nuovi tentativi, poi basta');
    assert.ok(/HTTP 403/.test(sum.stops.ebay) && /non lo aggira/.test(sum.stops.ebay), sum.stops.ebay);
  });

  it('se l’estensione tiene ferma eBay: ci si ferma subito; la sincronizzazione completa aspetta e finisce', async () => {
    await fresh();
    const items = list(3); await repo.upsertListings(items);
    const go = async (patient, answers) => {
      const waits = []; let calls = 0;
      const sum = await startStatusCheck({
        listings: items, settings: { ...settings(), statusCheck: { ...settings().statusCheck, ebayTabs: 1 } }, patient, sleep: async (ms) => { waits.push(ms); },
        request: async (type) => (type === 'checkListing' ? (calls++, answers.shift() || { state: 'active', evidence: [] }) : {}),
      }).done;
      return { sum, calls, waited: waits.reduce((x, y) => x + y, 0) / 60e3 };
    };
    const rest = () => ({ ...denied(), httpStatus: 403, resting: true, retryAfterMs: 30 * 60e3 });
    const a = await go(false, [rest()]);
    assert.equal(a.calls, 1); assert.equal(a.sum.done, 0); assert.ok(/HTTP 403.*riprova dopo le \d\d:\d\d/.test(a.sum.stops.ebay), a.sum.stops.ebay);
    const b = await go(true, [rest()]);
    assert.equal(b.sum.done, 3); assert.deepEqual(b.sum.stops, {}); assert.ok(b.waited >= 30, `${b.waited} minuti`);
  });

  it('un captcha non si ritenta', () => {
    const r = classifyListingPage({ platform: 'ebay', externalId: E1, status: 403, html: '<title>Pardon Our Interruption</title>', finalUrl: '' });
    assert.equal(r.state, 'blocked'); assert.ok(!r.denied);
    assert.ok(denied().denied);
  });
});

describe('Cartelle di prova', (it) => {
  it('pulizia', async () => { await (await navigator.storage.getDirectory()).removeEntry(TMP, { recursive: true }).catch(() => {}); assert.ok(sheetOf(L(1)).photos.length); });
});
