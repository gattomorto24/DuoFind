import { describe, assert } from '../lib/harness.js';
import { decodeText, detectDelimiter, parseCsv, findHeaderRow, rowsToObjects, toCsv, csvCell } from '../../app/js/import/csv.js';
import { autoMap, isKnownHeader } from '../../app/js/import/fields.js';
import { buildRecord, parseDate, splitImages, stripHtml } from '../../app/js/import/records.js';
import { jsonToTable } from '../../app/js/import/json.js';
import { readSourceFile, htmlTables } from '../../app/js/import/sources.js';
import { parseListingUrl, normalizeImageUrl, photoKey } from '../../app/js/import/platforms.js';
import { readZip, writeZip } from '../../app/js/lib/zip.js';
import { parseUrlList } from '../../app/js/services/importer.js';

const table = (text) => { const rows = parseCsv(text); const h = findHeaderRow(rows, isKnownHeader); return rowsToObjects(rows, h); };

describe('Importazione: CSV', (it) => {
  it('riconosce il separatore', () => {
    assert.equal(detectDelimiter('a;b;c\n1;2;3'), ';');
    assert.equal(detectDelimiter('a,b,c\n1,2,3'), ',');
    assert.equal(detectDelimiter('a\tb\tc\n1\t2\t3'), '\t');
    assert.equal(detectDelimiter('"x;y",b,c\n1,2,3'), ',');
  });
  it('campi tra virgolette, a capo e virgolette doppie', () => {
    const rows = parseCsv('Titolo,Descrizione\n"Scarpe, nere","Riga 1\nRiga ""2"""\n');
    assert.equal(rows.length, 2);
    assert.equal(rows[1][0], 'Scarpe, nere');
    assert.equal(rows[1][1], 'Riga 1\nRiga "2"');
  });
  it('codifiche: UTF-8 con BOM, Windows-1252, UTF-16', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('Città')]);
    assert.equal(decodeText(bom), 'Città');
    assert.equal(decodeText(new Uint8Array([0x43, 0x69, 0x74, 0x74, 0xe0])), 'Città');
    const u16 = new Uint8Array([0xff, 0xfe, 0x43, 0x00, 0xe0, 0x00]);
    assert.equal(decodeText(u16), 'Cà');
  });
  it('salta le righe informative prima delle intestazioni (stile report eBay)', () => {
    const t = table('Report generato il 01/12/2026\n\nItem number,Title,Current price\n123456789012,Scarpe Nike,30.00\n');
    assert.deepEqual(t.headers, ['Item number', 'Title', 'Current price']);
    assert.equal(t.records.length, 1);
  });
  it('esportazione CSV protetta dalle formule', () => {
    assert.equal(csvCell('=SOMMA(A1)'), "'=SOMMA(A1)");
    assert.equal(csvCell('-12,5'), '-12,5', 'i numeri negativi restano numeri');
    assert.equal(csvCell('@utente'), "'@utente");
    assert.ok(toCsv([['a', 'b;c']]).includes('"b;c"'));
  });
});

describe('Importazione: colonne e annunci', (it) => {
  it('associa automaticamente le colonne del report eBay (inglese)', () => {
    const h = ['Item number', 'Title', 'Variation details', 'Custom label (SKU)', 'Available quantity', 'Format', 'Currency', 'Start price', 'Current price', 'Start date', 'eBay category 1 name', 'Condition'];
    const m = autoMap(h);
    assert.equal(m.externalId, 'Item number');
    assert.equal(m.title, 'Title');
    assert.equal(m.price, 'Current price');
    assert.equal(m.sku, 'Custom label (SKU)');
    assert.equal(m.publishedAt, 'Start date');
    assert.equal(m.category, 'eBay category 1 name');
  });
  it('associa colonne italiane e indovina dal contenuto', () => {
    const h = ['Nome articolo', 'Prezzo di vendita (€)', 'Colonna X', 'Colonna Y'];
    const recs = [
      { 'Nome articolo': 'A', 'Prezzo di vendita (€)': '10', 'Colonna X': 'https://www.vinted.it/items/123-abc', 'Colonna Y': 'https://images1.vinted.net/t/01_aa/f800/1.webp' },
      { 'Nome articolo': 'B', 'Prezzo di vendita (€)': '12', 'Colonna X': 'https://www.vinted.it/items/456-def', 'Colonna Y': 'https://images1.vinted.net/t/02_bb/f800/2.webp' },
    ];
    const m = autoMap(h, recs);
    assert.equal(m.title, 'Nome articolo');
    assert.equal(m.price, 'Prezzo di vendita (€)');
    assert.equal(m.url, 'Colonna X');
    assert.equal(m.images, 'Colonna Y');
  });
  it('costruisce l\'annuncio: ID dal link, prezzo, foto, piattaforma', () => {
    const { record, warnings } = buildRecord(
      { t: 'Felpa Adidas M', p: '25,00 €', u: 'https://www.vinted.it/items/4455667788-felpa?referrer=catalog', f: 'a.jpg | b.jpg' },
      { title: 't', price: 'p', url: 'u', images: 'f' }, {});
    assert.equal(warnings.length, 0);
    assert.equal(record.id, 'vinted:4455667788');
    assert.equal(record.platform, 'vinted');
    assert.equal(record.price, 2500);
    assert.equal(record.photos.length, 2);
    assert.equal(record.photos[0].name, 'a.jpg');
  });
  it('ID in notazione scientifica di Excel: avviso e ID dal link', () => {
    const { record, warnings } = buildRecord({ id: '1.23457E+11', t: 'X', u: 'https://www.ebay.it/itm/123456789012' }, { externalId: 'id', title: 't', url: 'u' }, { platform: 'ebay' });
    assert.equal(record.id, 'ebay:123456789012');
    assert.ok(warnings.some((w) => /scientifica/.test(w)));
  });
  it('senza piattaforma né link: errore chiaro', () => {
    const r = buildRecord({ t: 'X' }, { title: 't' }, {});
    assert.ok(/Piattaforma/.test(r.error));
  });
  it('ID stabile senza link: stesso annuncio reimportato → stesso ID', () => {
    const a = buildRecord({ t: 'Borsa Gucci', p: '100' }, { title: 't', price: 'p' }, { platform: 'vinted' }).record;
    const b = buildRecord({ t: 'Borsa Gucci', p: '100' }, { title: 't', price: 'p' }, { platform: 'vinted' }).record;
    assert.equal(a.id, b.id);
  });
  it('date in più formati', () => {
    assert.equal(parseDate('2026-03-21')?.slice(0, 10), '2026-03-21');
    assert.equal(new Date(parseDate('21/03/2026')).getDate(), 21);
    assert.equal(new Date(parseDate('Mar-21-24 13:45:10 PDT')).getFullYear(), 2024);
    assert.equal(new Date(parseDate('21 marzo 2026')).getMonth(), 2);
    assert.equal(parseDate('domani'), null);
  });
  it('elenchi di foto e testo HTML', () => {
    assert.equal(splitImages('https://a/1.jpg https://a/2.jpg').length, 2);
    assert.equal(splitImages('x.jpg|y.jpg').length, 2);
    assert.equal(stripHtml('<p>Ciao&nbsp;<b>mondo</b></p><script>alert(1)</script>'), 'Ciao mondo');
  });
  it('link agli annunci e foto eBay in dimensioni diverse', () => {
    assert.deepEqual(parseListingUrl('https://www.ebay.it/itm/scarpe-nike/123456789012?hash=x'), { platform: 'ebay', externalId: '123456789012', domain: 'www.ebay.it' });
    assert.equal(parseListingUrl('https://www.vinted.fr/items/987-robe').externalId, '987');
    assert.equal(parseListingUrl('https://example.com/x'), null);
    assert.equal(normalizeImageUrl('https://i.ebayimg.com/images/g/AbC/s-l1600.webp'), 'https://i.ebayimg.com/images/g/AbC/s-l500.jpg');
    assert.equal(photoKey({ url: 'https://i.ebayimg.com/images/g/AbC/s-l140.jpg' }), photoKey({ url: 'https://i.ebayimg.com/images/g/AbC/s-l1600.jpg' }));
  });
  it('elenco di link: validi, doppi e non riconosciuti', () => {
    const r = parseUrlList('https://www.ebay.it/itm/123456789012\nhttps://www.ebay.it/itm/123456789012\nhttps://www.vinted.it/items/55\nciao');
    assert.equal(r.records.length, 2);
    assert.equal(r.invalid.length, 1);
  });
});

describe('Importazione: JSON, HTML e ZIP', (it) => {
  it('JSON annidato con foto come oggetti', () => {
    const t = jsonToTable({ data: { items: [{ id: 1, title: 'A', photos: [{ url: 'https://x/1.jpg' }, { url: 'https://x/2.jpg' }], price: { amount: '10.00', currency_code: 'EUR' } }] } });
    assert.equal(t.records.length, 1);
    assert.equal(t.records[0].photos, 'https://x/1.jpg | https://x/2.jpg');
    assert.equal(t.records[0]['price.amount'], '10.00');
  });
  it('JSON senza elenco → errore chiaro', () => {
    assert.throws(() => jsonToTable({ a: 1 }), /elenco di annunci/);
  });
  it('tabelle HTML con foto e link', () => {
    const t = htmlTables('<table><tr><th>Titolo</th><th>Prezzo</th></tr><tr><td><a href="https://www.vinted.it/items/1">Gonna</a></td><td>10 €</td><td><img src="foto/1.jpg"></td></tr></table>', 'x.html');
    assert.equal(t.length, 1);
    assert.equal(t[0].records[0].Titolo, 'Gonna');
    assert.equal(t[0].records[0]['Foto (HTML)'], 'foto/1.jpg');
  });
  it('ZIP: scrittura e lettura con foto e CSV', async () => {
    const zip = writeZip([{ name: 'dati/annunci.csv', data: 'Titolo;Foto;Piattaforma\nGonna;1.jpg;vinted\n' }, { name: 'dati/foto/1.jpg', data: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]) }]);
    const entries = readZip(await zip.arrayBuffer());
    assert.equal(entries.length, 2);
    assert.equal(new TextDecoder().decode(await entries[1].read()).length, 4);
    const res = await readSourceFile(new File([zip], 'export.zip'));
    assert.equal(res.tables.length, 1);
    assert.equal(res.tables[0].records[0].Titolo, 'Gonna');
    assert.ok(res.images.has('1.jpg'));
  });
  it('ZIP compresso (deflate)', async () => {
    const data = new TextEncoder().encode('Titolo,Piattaforma\nGiacca,ebay\n'.repeat(20));
    const comp = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    // archivio scritto a mano con metodo 8
    const plain = writeZip([{ name: 'a.csv', data }]);
    const buf = new Uint8Array(await plain.arrayBuffer());
    const v = new DataView(buf.buffer);
    const nameLen = 5;
    const local = new Uint8Array(30 + nameLen + comp.length);
    local.set(buf.subarray(0, 30 + nameLen));
    local.set(comp, 30 + nameLen);
    const lv = new DataView(local.buffer); lv.setUint16(8, 8, true); lv.setUint32(18, comp.length, true);
    const cenStart = 30 + nameLen + data.length;
    const cen = buf.slice(cenStart, cenStart + 46 + nameLen);
    const cv = new DataView(cen.buffer); cv.setUint16(10, 8, true); cv.setUint32(20, comp.length, true);
    const eocd = buf.slice(buf.length - 22);
    const ev = new DataView(eocd.buffer); ev.setUint32(16, local.length, true);
    void v;
    const entries = readZip(new Uint8Array([...local, ...cen, ...eocd]).buffer);
    const out = await entries[0].read();
    assert.equal(new TextDecoder().decode(out), new TextDecoder().decode(data));
  });
  it('file non supportati: messaggio chiaro', async () => {
    await assert.rejects(readSourceFile(new File(['x'], 'a.xlsx')), /CSV UTF-8/);
    await assert.rejects(readSourceFile(new File(['x'], 'a.pdf')), /non supportato/);
  });
});
