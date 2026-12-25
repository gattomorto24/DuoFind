import { describe, assert } from '../lib/harness.js';
import { bookOf, needsBookData, bookSources, booksOf, buildCatalog, recordExport, soldFromCatalog, removalFile, conditionOf, plainText } from '../../app/js/services/book-catalog.js';

const DESC = `Volume della collana.

Scheda Tecnica

Autore/Disegni: Manfred Sommer

Titolo: Mercanti di schiavi

Editore: Sergio Bonelli Editore

Formato: Brossura di grandi dimensioni (240 pagine)

Condizioni

Usato in buone condizioni come da foto.`;

const book = (over = {}) => ({ id: 'ebay:1', platform: 'ebay', externalId: '327100813001', title: 'Tex Speciale N°17 Mercanti di schiavi', price: 1250, description: DESC, photos: [{ url: 'https://i.ebayimg.com/a.jpg' }], ...over });

describe('Cataloghi libri', (it) => {
  it('legge autore, editore e rilegatura dalla scheda tecnica', () => {
    const b = bookOf(book());
    assert.equal(b.author, 'Manfred Sommer');
    assert.equal(b.publisher, 'Sergio Bonelli Editore');
    assert.equal(b.binding, 'Brossura di grandi dimensioni (240 pagine)');
    assert.equal(b.year, '');
  });
  it('legge le etichette anche su una riga sola e preferisce le specifiche', () => {
    const l = book({ description: 'Autore: Mario Rossi Editore: Einaudi Anno: 1987 Pagine: 200', bookSpecs: { publisher: 'Mondadori' } });
    const b = bookOf(l);
    assert.equal(b.author, 'Mario Rossi');
    assert.equal(b.publisher, 'Mondadori');
    assert.equal(b.year, '1987');
  });
  it('chiede di rileggere solo i libri con dati mancanti e non ancora letti', () => {
    assert.ok(!needsBookData(book()));
    assert.ok(needsBookData(book({ description: '' })));
    assert.ok(!needsBookData(book({ description: '', bookDataCheckedAt: '2026-01-01' })));
  });
  it('prende i libri dalle categorie Libri e scarta quelli chiusi', () => {
    const shop = { categories: [{ id: 'a', label: 'Libri' }, { id: 'b', label: 'Abbigliamento' }], snapshots: { a: { ids: ['ebay:1', 'ebay:2'] }, b: { ids: ['ebay:3'] } } };
    const all = [book(), book({ id: 'ebay:2', status: 'sold' }), book({ id: 'ebay:3' })];
    const sources = bookSources(shop);
    assert.deepEqual(booksOf(all, sources, 'libri').map((l) => l.id), ['ebay:1']);
    assert.deepEqual(booksOf(all, sources, 'b').map((l) => l.id), ['ebay:3']);
  });
  it('Comprovendolibri: colonne richieste, una riga per libro, senza doppi', () => {
    const r = buildCatalog('comprovendolibri', [book(), book({ id: 'ebay:2' }), book({ id: 'ebay:3', price: null })], { category: 'FUMETTI' });
    const lines = r.text.replace('\uFEFF', '').trim().split('\r\n');
    assert.equal(lines[0], 'categoria;titolo;autore;editore;anno;prezzo;note;isbn;scuola;copertina');
    assert.equal(lines.length, 2);
    assert.ok(lines[1].startsWith('FUMETTI;Tex Speciale N°17 Mercanti di schiavi;Manfred Sommer;Sergio Bonelli Editore;;12,50;'));
    assert.equal(r.skipped.duplicates, 1);
    assert.equal(r.skipped.noData, 1);
  });
  it('nei testi non finiscono «eBay», link e recapiti', () => {
    const out = plainText('Visto su eBay. Scrivi a me@posta.it o al 333 1234567, www.sito.it. ISBN 9788804668237');
    assert.ok(!/ebay|@|1234567|www/i.test(out), out);
    assert.ok(out.includes('9788804668237'), out);
  });
  it('AbeBooks: campi obbligatori compilati e foto solo se richieste', () => {
    const r = buildCatalog('abebooks', [book()]);
    const [head, row] = r.text.trim().split('\r\n').map((l) => l.split('\t'));
    const get = (k) => row[head.indexOf(k)] ?? '';
    assert.equal(get('listingid'), '327100813001');
    assert.equal(get('price'), '12.50');
    assert.equal(get('bindingtext'), 'Softcover');
    assert.equal(get('bookcondition'), 'Good');
    assert.equal(get('imgurl'), '');
    assert.ok(!/ebay/i.test(r.text));
    assert.ok(buildCatalog('abebooks', [book()], { photos: true }).text.includes('https://i.ebayimg.com/a.jpg'));
  });
  it('riconosce le condizioni scritte dal venditore', () => {
    assert.equal(conditionOf({ description: 'Libro come nuovo' }), 'comenuovo');
    assert.equal(conditionOf({ condition: 'Nuovo', description: '' }), 'nuovo');
    assert.equal(conditionOf({ description: 'Un romanzo sulla nuova frontiera' }), '');
  });
  it('segnala i libri venduti dopo averli messi nel file', () => {
    const r = buildCatalog('abebooks', [book(), book({ id: 'ebay:2', externalId: '2' })]);
    const record = recordExport({}, 'abebooks', r.included);
    const byId = new Map([['ebay:1', book()]]);
    const sold = soldFromCatalog(record, 'abebooks', byId);
    assert.deepEqual(sold.map((b) => b.id), ['ebay:2']);
    assert.ok(removalFile(sold).split('\r\n')[1].startsWith('2\tTex Speciale N°17 Mercanti di schiavi\t12.50\t0\t'));
  });
});
