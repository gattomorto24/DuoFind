// Cataloghi libri per i portali dedicati (Comprovendolibri, Maremagnum,
// AbeBooks): dati del libro ricavati dall'annuncio eBay, file da inviare al
// portale e registro di ciò che è stato messo nei file, per sapere cosa
// togliere quando un libro si vende.

import { cleanSellerText, sellerDescription } from './ebay-description.js';
import { isClosed } from './vinted-package.js';

export const CATALOG_KEY = 'bookCatalog';

// Categorie di Comprovendolibri più usate, scritte come nel loro elenco
// (comprovendolibri.it/categorievedi.asp).
export const CVL_CATEGORIES = ['VARIA', 'NARRATIVA', 'NARRATIVA ITALIANA', 'NARRATIVA STRANIERA', 'FUMETTI', 'FUMETTI DA COLLEZIONE', 'MANGA',
  'ROMANZI', 'ROMANZI ROSA', 'ROMANZI STORICI', 'GIALLI', 'THRILLER', 'HORROR', 'FANTASCIENZA', 'FANTASY', 'AVVENTURA', 'WESTERN',
  'BAMBINI E RAGAZZI', 'LIBRI PER RAGAZZI', 'POESIA', 'TEATRO', 'CLASSICI', 'LETTERATURA', 'LETTERATURA ITALIANA', 'LETTERATURA STRANIERA',
  'SAGGISTICA', 'SAGGI', 'STORIA', 'STORIA ANTICA', 'STORIA CONTEMPORANEA', 'STORIA LOCALE', 'BIOGRAFIE', 'FILOSOFIA', 'PSICOLOGIA',
  'PEDAGOGIA', 'SOCIOLOGIA', 'POLITICA', 'ECONOMIA', 'DIRITTO', 'RELIGIONE', 'ESOTERISMO', 'ASTROLOGIA', 'ARTE', 'ARCHITETTURA',
  'FOTOGRAFIA', 'CINEMA', 'MUSICA', 'SPETTACOLO', 'CUCINA', 'SALUTE', 'MEDICINA', 'SPORT', 'HOBBY', 'GIOCHI', 'SCACCHI', 'VIAGGI',
  'GUIDE TURISTICHE', 'GEOGRAFIA', 'NATURA', 'ANIMALI', 'SCIENZE', 'MATEMATICA', 'FISICA', 'INFORMATICA', 'INGEGNERIA', 'TECNICA',
  'MANUALI', 'DIZIONARI', 'ENCICLOPEDIE', 'LINGUE', 'LIBRI SCOLASTICI', 'UNIVERSITÀ', 'MILITARIA', 'AUTOMOBILI MOTO MEZZI DI TRASPORTO',
  'COLLEZIONISMO', 'ANTIQUARIATO', 'LIBRI ANTICHI', 'RIVISTE', 'ATTUALITÀ', 'UMORISMO', 'ALTRO'];

export const PORTALS = {
  comprovendolibri: { label: 'Comprovendolibri', file: 'catalogo-comprovendolibri', ext: 'csv' },
  abebooks: { label: 'AbeBooks', file: 'catalogo-abebooks', ext: 'txt' },
  maremagnum: { label: 'Maremagnum', file: 'catalogo-maremagnum', ext: 'txt' },
};

// ---------------------------------------------------------------- Dati del libro

// «Etichetta: valore» nella scheda tecnica scritta dal venditore.
const FIELDS = {
  author: 'autor[ei](?:\\s*/\\s*(?:disegn[ia]|test[io]))?|testi(?:\\s+e\\s+disegni)?|author',
  publisher: 'casa editrice|editore|publisher',
  year: 'anno(?: di (?:pubblicazione|edizione|stampa))?|data di pubblicazione',
  binding: 'rilegatura|legatura|formato|copertina|binding',
  language: 'lingua|language',
  genre: 'genere|argomento',
  isbn: 'isbn(?:[- ]?1[03])?',
};
const OTHER = 'titolo|personaggio|collana|numero|condizioni|stato|contenuto|dettagli extra|pagine|edizione|dimensioni|illustratore|illustrazioni|disegni|traduttore|traduzione|volume|serie|descrizione|trama';
const ANY_LABEL = new RegExp(`(?<![a-zà-ÿ])(?:${Object.values(FIELDS).join('|')}|${OTHER})\\s*:`, 'i');

function labelled(text, labels) {
  const m = new RegExp(`(?<![a-zà-ÿ])(?:${labels})[ \\t]*:[ \\t]*`, 'i').exec(text);
  if (!m) return '';
  let value = text.slice(m.index + m[0].length).split('\n')[0];
  const next = ANY_LABEL.exec(value);
  if (next) value = value.slice(0, next.index);
  return value.replace(/^[\s•\-–]+|[\s•,;\-–]+$/g, '').slice(0, 200);
}

const yearOf = (value) => /\b(1[4-9]\d\d|20\d\d)\b/.exec(String(value || ''))?.[1] || '';
const isbnOf = (value) => {
  const digits = String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  return /^(?:\d{9}[\dX]|97[89]\d{10})$/.test(digits) ? digits : '';
};

/** Autore, editore, anno… dalle specifiche dell'oggetto e, se mancano, dalla descrizione. */
export function bookOf(listing) {
  const description = sellerDescription(listing.description);
  const specs = listing.bookSpecs || {};
  const pick = (k) => cleanSellerText(specs[k] || labelled(description, FIELDS[k])).replace(/\s+/g, ' ');
  return {
    description,
    author: pick('author'),
    publisher: pick('publisher'),
    year: yearOf(pick('year')),
    binding: pick('binding'),
    language: pick('language'),
    genre: pick('genre'),
    isbn: isbnOf(listing.isbn) || isbnOf(pick('isbn')),
  };
}

/** Libri a cui conviene rileggere la pagina eBay per completare i dati. */
export const needsBookData = (l) => {
  if (l.bookDataCheckedAt) return false;
  const b = bookOf(l);
  return !b.description || !b.author || !b.publisher;
};

/** Categorie del negozio lette in «Migrazione», da cui prendere i libri. */
export function bookSources(shop) {
  if (!shop?.categories) return [];
  return shop.categories
    .filter((c) => shop.snapshots?.[c.id]?.ids?.length)
    .map((c) => ({ id: c.id, label: c.label, ids: shop.snapshots[c.id].ids, books: /\blibr[io]\b|fumett/i.test(c.label) }));
}

export const onSale = (l) => !!l && l.platform === 'ebay' && !isClosed(l) && l.availability?.state !== 'outofstock' && !['sold', 'ended', 'removed'].includes(l.status);

/** Gli annunci in vendita della fonte scelta: 'libri', 'tutti' o l'id di una categoria. */
export function booksOf(listings, sources, source) {
  const eBay = listings.filter(onSale);
  if (source === 'tutti') return eBay;
  const picked = sources.filter((s) => (source === 'libri' ? s.books : s.id === source));
  const ids = new Set(picked.flatMap((s) => s.ids));
  return eBay.filter((l) => ids.has(l.id));
}

// ---------------------------------------------------------------- Testi

// I portali non ammettono recapiti né link nei testi.
const CONTACTS = [
  /\b(?:https?:\/\/|www\.)\S+/gi,
  /[\w.+-]+@[\w-]+\.[\w.-]+/g,
  /(?:\+39[\s.]?)?\b3\d{2}[\s./-]?\d{3}[\s./-]?\d{3,4}\b/g,
  /\b0\d{1,3}[\s./-]\d{5,8}\b/g,
];

export function plainText(value, max = 4000) {
  let text = cleanSellerText(value);
  for (const re of CONTACTS) text = text.replace(re, ' ');
  text = text.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/** Condizione dichiarata: nel campo dell'annuncio o nella descrizione. '' se non c'è. */
export function conditionOf(listing, description = sellerDescription(listing.description)) {
  for (const text of [listing.condition, listing.bookSpecs?.condition, description]) {
    const t = String(text || '').toLowerCase();
    if (/come nuov|like new/.test(t)) return 'comenuovo';
    if (/ottim[eoa] (?:condizion|stato)|condizion[ei] ottim|very good/.test(t)) return 'ottimo';
    if (/buon[eoa] (?:condizion|stato)|condizion[ei] buon|^buon|\bgood\b/.test(t)) return 'buono';
    if (/(?:condizion[ei]|stato) accettabil|accettabil[ei] condizion|^accettabil|acceptable/.test(t)) return 'accettabile';
    if (/(?:condizion[ei]|stato) (?:scadent|pessim)|\bpoor\b/.test(t)) return 'scadente';
    if (/^(?:nuovo|new|brand new|nuovo con)\b/.test(t)) return 'nuovo';
  }
  return '';
}

const CONDITION_IT = { nuovo: 'Nuovo', comenuovo: 'Come nuovo', ottimo: 'Ottime condizioni', buono: 'Buone condizioni', accettabile: 'Condizioni accettabili', scadente: 'Condizioni scadenti' };
const CONDITION_EN = { nuovo: 'New', comenuovo: 'As New', ottimo: 'Very Good', buono: 'Good', accettabile: 'Fair', scadente: 'Poor' };

export function bindingOf(value, fallback = 'Softcover') {
  if (/rigid|cartonat|hardcover|hardback|tela\b|pelle\b/i.test(value)) return 'Hardcover';
  if (/bross|flessibil|morbid|paperback|softcover|tascabil|spillat/i.test(value)) return 'Softcover';
  return fallback;
}

const LANGUAGES = { italiano: 'ITA', inglese: 'ENG', francese: 'FRE', tedesco: 'GER', spagnolo: 'SPA', latino: 'LAT' };
const amount = (cents, sep) => (cents / 100).toFixed(2).replace('.', sep);
const normal = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, ' ').trim();
const cell = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').replace(/^[=+@]+/, '').trim();
const csvCell = (v) => { const s = cell(v); return /[;"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

// ---------------------------------------------------------------- File per i portali

const HEADERS = {
  comprovendolibri: ['categoria', 'titolo', 'autore', 'editore', 'anno', 'prezzo', 'note', 'isbn', 'scuola', 'copertina'],
  abebooks: ['listingid', 'title', 'author', 'price', 'quantity', 'description', 'bindingtext', 'bookcondition', 'publishername', 'yearpublished', 'isbn', 'language', 'imgurl'],
  maremagnum: ['ID', 'Autore', 'Titolo', 'Editore', 'Anno', 'Legatura', 'Condizioni', 'Descrizione', 'Prezzo', 'ISBN', 'Lingua'],
};

const codeOf = (l) => String(l.externalId || l.id).slice(0, 40);
const categoryFor = (genre, fallback) => CVL_CATEGORIES.find((c) => normal(c) === normal(genre)) || fallback;

/**
 * @param {string} portal chiave di PORTALS
 * @param {object[]} listings libri scelti
 * @param {{category?: string, incomplete?: boolean, binding?: string, condition?: string, photos?: boolean}} [opts]
 * @returns {{text: string, rows: string[][], included: object[], skipped: {noData: number, duplicates: number, incomplete: number}}}
 */
export function buildCatalog(portal, listings, { category = 'VARIA', incomplete = true, binding = 'Softcover', condition = 'buono', photos = false } = {}) {
  if (!PORTALS[portal]) throw new Error('Portale sconosciuto');
  const rows = [];
  const included = [];
  const skipped = { noData: 0, duplicates: 0, incomplete: 0 };
  const seen = new Set();
  for (const l of listings) {
    const title = plainText(l.title, 750);
    if (!title || !Number.isInteger(l.price) || l.price <= 0) { skipped.noData++; continue; }
    const b = bookOf(l);
    if (!incomplete && (!b.author || !b.publisher)) { skipped.incomplete++; continue; }
    const state = conditionOf(l, b.description);
    let row;
    if (portal === 'comprovendolibri') {
      // Niente annunci doppi: stessa opera, stesso editore e anno.
      const key = [title, b.author, b.publisher, b.year].map(normal).join('|');
      if (seen.has(key)) { skipped.duplicates++; continue; }
      seen.add(key);
      const note = plainText([state ? `${CONDITION_IT[state]}.` : '', b.description].filter(Boolean).join('\n'), 1000);
      row = [categoryFor(b.genre, category), title, b.author || 'N.D.', b.publisher || 'N.D.', b.year, amount(l.price, ','), note, b.isbn, '', ''];
    } else if (portal === 'abebooks') {
      const images = photos ? (l.photos || []).map((p) => p.url).filter((u) => /^https:/.test(u || '')).slice(0, 20).join(' ') : '';
      row = [codeOf(l), title, b.author, amount(l.price, '.'), String(l.quantity > 0 ? Math.min(l.quantity, 999) : 1), plainText(b.description, 4000) || title,
        bindingOf(b.binding, binding), CONDITION_EN[state || condition], b.publisher, b.year, b.isbn, LANGUAGES[normal(b.language)] || '', images.length <= 2000 ? images : images.slice(0, images.lastIndexOf(' ', 2000))];
    } else {
      row = [codeOf(l), b.author, title, b.publisher, b.year, b.binding, state ? CONDITION_IT[state] : '', plainText(b.description, 4000), amount(l.price, ','), b.isbn, b.language];
    }
    rows.push(row);
    included.push({ id: l.id, code: codeOf(l), title, price: l.price });
  }
  const table = [HEADERS[portal], ...rows];
  const text = portal === 'comprovendolibri'
    ? `\uFEFF${table.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`
    : `${table.map((r) => r.map(cell).join('\t')).join('\r\n')}\r\n`;
  return { text, rows, included, skipped };
}

// ---------------------------------------------------------------- Libri messi nei file e poi venduti

/** Aggiunge al registro i libri appena messi nel file di un portale. */
export function recordExport(record, portal, included, at = new Date().toISOString()) {
  const books = { ...(record?.[portal]?.books || {}) };
  for (const b of included) books[b.id] = { code: b.code, title: b.title, price: b.price };
  return { ...(record || {}), [portal]: { at, books } };
}

/** Libri finiti in un file e non più in vendita (o spariti dall'archivio). */
export function soldFromCatalog(record, portal, byId) {
  return Object.entries(record?.[portal]?.books || {})
    .filter(([id]) => !onSale(byId.get(id)))
    .map(([id, b]) => ({ id, ...b }));
}

export function forgetBooks(record, portal, ids) {
  const books = { ...(record?.[portal]?.books || {}) };
  for (const id of ids) delete books[id];
  return { ...(record || {}), [portal]: { ...record?.[portal], books } };
}

/** File per AbeBooks che toglie i libri venduti (quantità 0). */
export function removalFile(sold) {
  const head = ['listingid', 'title', 'price', 'quantity', 'description', 'bindingtext', 'bookcondition'];
  const rows = sold.map((b) => [b.code, b.title, amount(b.price, '.'), '0', b.title, 'Softcover', 'Good']);
  return `${[head, ...rows].map((r) => r.map(cell).join('\t')).join('\r\n')}\r\n`;
}
