// Archivio dati di Vinted: struttura reale ricostruita con dati inventati.
import { describe, assert } from '../lib/harness.js';
import { vintedListingsHtml, vintedExportZip, writeZipDeflate } from '../lib/vinted-export.js';
import { parseVintedListingsHtml, parseVintedPrice, parseVintedDate } from '../../app/js/import/vinted-export.js';
import { readSourceFile } from '../../app/js/import/sources.js';
import { openZip, readZip, writeZip } from '../../app/js/lib/zip.js';
import { autoMap } from '../../app/js/import/fields.js';
import { buildRecord, parseDate } from '../../app/js/import/records.js';
import { productLook, shotOf, renderPhoto, toJpeg, mulberry32 } from '../lib/synth.js';

const ROWS = [
  { id: '4100000001', title: "Libro L'isola - Autore Finto Nuovo", description: 'Libro nuovo\nancora con cellophane', price: 6.5, brand: 'Senza marca', condition: 'Nuovo con cartellino', publishedAt: '2024-03-05', photos: ['a1.jpg', 'a2.jpg'] },
  { id: '4100000002', title: 'Giacca jeans & pelle "vintage"', description: 'Taglia M, ottime condizioni', price: 22.5, brand: 'Marca Finta', size: 'M', color: 'Blu', condition: 'Ottime', publishedAt: '2024-11-20', photos: ['b1.jpg'] },
  { id: '4100000003', title: 'Annuncio senza foto', description: 'Solo testo', price: 1, publishedAt: '2025-01-02', photos: [] },
];

async function photoBlobs(names) {
  const r = mulberry32(5);
  const m = new Map();
  for (const n of names) m.set(n, await toJpeg(renderPhoto(productLook(r), shotOf(r, 0), 160, 160), 0.85));
  return m;
}

describe('Archivio dati di Vinted', (it) => {
  it('legge prezzo e data nel formato dell\'archivio', () => {
    assert.deepEqual(parseVintedPrice('5.0 EUR'), { amount: '5.00', currency: 'EUR' });
    assert.deepEqual(parseVintedPrice('1234.5 EUR'), { amount: '1234.50', currency: 'EUR' });
    assert.deepEqual(parseVintedPrice('12,50 €'), { amount: '12.50', currency: 'EUR' });
    assert.equal(parseVintedDate('2023-11-14 17:05:33 +0100'), '2023-11-14T17:05:33+01:00');
    assert.equal(parseDate('2023-11-14 17:05:33 +0100'), '2023-11-14T16:05:33.000Z');
  });

  it('pagina degli annunci: campi itemprop, ID dalla cartella delle foto, link', () => {
    const { html } = vintedListingsHtml(ROWS);
    const p = parseVintedListingsHtml(html, { dir: 'listings/' });
    assert.equal(p.records.length, 3);
    const a = p.records[0];
    assert.equal(a['ID annuncio'], '4100000001');
    assert.equal(a.Titolo, "Libro L'isola - Autore Finto Nuovo");
    assert.equal(a.Descrizione, 'Libro nuovo\nancora con cellophane');
    assert.equal(a.Prezzo, '6.50');
    assert.equal(a.Valuta, 'EUR');
    assert.equal(a.Marca, '', '"Senza marca" non è una marca');
    assert.equal(a.Condizione, 'Nuovo con cartellino');
    assert.equal(a['Data di pubblicazione'], '2024-03-05T10:15:00+01:00');
    assert.equal(a.Link, 'https://www.vinted.it/items/4100000001');
    assert.ok(a.Foto.startsWith('listings/photos/4100000001/01_'), a.Foto);
    assert.equal(p.records[1].Titolo, 'Giacca jeans & pelle "vintage"');
    assert.equal(p.records[1].Taglia, 'M');
    assert.equal(p.records[2]['ID annuncio'], '', 'senza foto l\'ID non è noto');
  });

  it('le righe diventano annunci Vinted con ID stabile (come l\'estensione)', () => {
    const { html } = vintedListingsHtml(ROWS);
    const p = parseVintedListingsHtml(html, { dir: 'listings/' });
    const map = autoMap(p.headers, p.records);
    const r = buildRecord(p.records[0], map, { platform: null }).record;
    assert.equal(r.id, 'vinted:4100000001');
    assert.equal(r.platform, 'vinted');
    assert.equal(r.price, 650);
    assert.equal(r.photos.length, 2);
    assert.ok(r.photos[0].name.endsWith('.webp'));
    const r3 = buildRecord(p.records[2], map, { platform: null }).record;
    assert.ok(r3.id.startsWith('vinted:'), r3.id);
  });

  it('ZIP con deflate e data descriptor (come quello di Vinted)', async () => {
    const zip = await writeZipDeflate([{ name: 'a/b.txt', data: 'ciao '.repeat(100) }, { name: 'c.txt', data: 'x' }]);
    const entries = await openZip(zip);
    assert.equal(entries.length, 2);
    assert.equal(new TextDecoder().decode(await entries[0].read()), 'ciao '.repeat(100));
    const sync = readZip(await zip.arrayBuffer());
    assert.equal(new TextDecoder().decode(await sync[1].read()), 'x');
    const stored = await openZip(writeZip([{ name: 'f.bin', data: new Uint8Array([1, 2, 3]) }]));
    assert.equal((await (await stored[0].blob()).arrayBuffer()).byteLength, 3);
  });

  it('archivio completo: legge solo gli annunci e le loro foto', async () => {
    const images = await photoBlobs(['a1.jpg', 'a2.jpg', 'b1.jpg']);
    const zip = await vintedExportZip(ROWS, images);
    const src = await readSourceFile(new File([zip], 'utente-20261207.zip'));
    assert.equal(src.kind, 'vinted-export');
    assert.equal(src.platform, 'vinted');
    assert.equal(src.tables.length, 1, 'messaggi, ordini e indirizzi non diventano tabelle');
    assert.equal(src.tables[0].records.length, 3, 'gli articoli eliminati non sono importati');
    assert.ok(src.notes.some((n) => /non vengono aperte/.test(n)));
    const ref = src.tables[0].records[0].Foto.split(' | ')[0];
    const lazy = src.images.get(ref.split('/').pop().toLowerCase());
    assert.ok(lazy && lazy.lazy, 'foto lette solo quando servono');
    const blob = await lazy.load();
    assert.equal(blob.type, 'image/webp');
    const bmp = await createImageBitmap(blob);
    assert.equal(bmp.width, 160);
  });

  it('la sola pagina listings/index.html (archivio estratto)', async () => {
    const { html } = vintedListingsHtml(ROWS);
    const src = await readSourceFile(new File([html], 'index.html', { type: 'text/html' }));
    assert.equal(src.kind, 'vinted-export');
    assert.equal(src.tables[0].records.length, 3);
    assert.ok(src.tables[0].records[0].Foto.startsWith('photos/4100000001/'));
  });
});
