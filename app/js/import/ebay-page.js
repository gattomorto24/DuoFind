// Lettura delle pagine di un annuncio eBay: la descrizione scritta dal
// venditore e la galleria completa delle foto. Solo testo in ingresso (HTML),
// nessun DOM: lo usano il service worker, CronoBridge e i test.
//
// Com'è fatta la pagina (osservata su ebay.it, dicembre 2026):
//  - la descrizione NON è nella pagina dell'annuncio. Lì ci sono solo il
//    titolo del riquadro («Descrizione dell'oggetto fatta dal venditore»), la
//    frase pubblicitaria di eBay nei meta e, nei dati JSON, altre
//    «description» che non c'entrano (blocco annunci, garanzia, community);
//  - il testo del venditore sta in un documento a parte,
//    https://itm.ebaydesc.com/itmdesc/<numero oggetto>, dentro un solo
//    contenitore: <div … data-testid=x-item-description-child> (attributi
//    anche senza virgolette). Lo chiude il commento <!--M_…/-->, più
//    affidabile del </div>: l'HTML dei venditori spesso ha div spaiati;
//  - se il venditore non ha scritto nulla, o l'annuncio non c'è più, quel
//    documento non ha il contenitore: descrizione vuota, non «eBay» (il
//    <title> del documento);
//  - i dati JSON-LD elencano al massimo 5 foto. Tutte stanno nella galleria,
//    in <div class="ux-image-carousel-item"><img … data-zoom-src=…>, ripetuta
//    due volte (miniature e vista grande), col totale nell'alt «Foto 1 di 18».

import { cleanSellerText, isEbayPageText } from '../services/ebay-description.js';

/** eBay accetta fino a 24 foto per annuncio. */
export const EBAY_PHOTO_LIMIT = 24;

export const descriptionPageUrl = (itemId) => `https://itm.ebaydesc.com/itmdesc/${encodeURIComponent(String(itemId))}`;

// ---------------------------------------------------------------- Testo

const NAMED = {
  nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', euro: '€', pound: '£', yen: '¥', cent: '¢', copy: '©', reg: '®', trade: '™',
  hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  lsaquo: '‹', rsaquo: '›', bull: '•', middot: '·', deg: '°', ordm: 'º', ordf: 'ª', sup1: '¹', sup2: '²', sup3: '³', frac12: '½', frac14: '¼', frac34: '¾',
  times: '×', divide: '÷', plusmn: '±', micro: 'µ', para: '¶', sect: '§', iexcl: '¡', iquest: '¿', not: '¬', shy: '', ensp: ' ', emsp: ' ', thinsp: ' ',
  zwnj: '', zwj: '', lrm: '', rlm: '', szlig: 'ß', oelig: 'œ', OElig: 'Œ', aelig: 'æ', AElig: 'Æ', oslash: 'ø', Oslash: 'Ø', aring: 'å', Aring: 'Å',
  eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ', hearts: '♥', star: '☆', starf: '★', phone: '☎', check: '✓', rarr: '→', larr: '←',
};
const ACCENTS = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', caron: '\u030c' };
// Da &#128; a &#159; gli editor vecchi intendono i caratteri di Windows-1252.
const WIN1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

export function decodeEntities(text) {
  return String(text || '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]{1,8}));?/gi, (all, dec, hex, name) => {
    if (name) {
      if (Object.hasOwn(NAMED, name)) return NAMED[name];
      const lower = name.toLowerCase();
      if (all.endsWith(';') && Object.hasOwn(NAMED, lower)) return NAMED[lower];
      const accent = name.match(/^([a-z])(grave|acute|circ|tilde|uml|cedil|caron)$/i);
      return accent && all.endsWith(';') ? (accent[1] + ACCENTS[accent[2].toLowerCase()]).normalize('NFC') : all;
    }
    const n = dec ? Number(dec) : Number.parseInt(hex, 16);
    if (n >= 128 && n <= 159) return WIN1252[n - 128];
    if (n === 9 || n === 10 || n === 13) return ' ';
    return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
// Contenuto che nella pagina non si legge.
const SKIP = new Set(['head', 'title', 'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'audio', 'video', 'select', 'textarea', 'button', 'map']);
const RAW = new Set(['script', 'style', 'title', 'textarea', 'noscript', 'iframe']);
const PARAGRAPH = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'table', 'blockquote', 'pre']);
const LINE = new Set(['div', 'li', 'dt', 'dd', 'tr', 'section', 'article', 'header', 'footer', 'main', 'aside', 'nav', 'center', 'address', 'form', 'fieldset', 'figure', 'figcaption', 'caption', 'hr', 'body', 'marquee']);
const CELL = new Set(['td', 'th']);

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[|\]\]>|<[!?][^>]*>|<(\/?)([a-z][a-z\d:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<\/?[a-z][^>]*>/gi;

const isHidden = (attrs) => {
  if (!attrs) return false;
  if (/(?:^|\s)hidden(?=[\s=/]|$)/i.test(attrs.replace(/"[^"]*"|'[^']*'/g, '""'))) return true;
  const style = attrs.match(/(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return Boolean(style) && /(?:^|[;\s])(?:display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?:px|pt|em|%)?\s*(?:;|!|$))/i.test(style[1] || style[2] || style[3] || '');
};

function readText(html, honourHidden) {
  let out = '';
  let skip = null; // { tag, depth }: elemento da saltare, coi suoi annidati
  let last = 0;
  const text = (raw) => { if (!skip && raw) out += decodeEntities(raw.replace(/\s+/g, ' ')).replace(/[\u00a0\u2000-\u200a\u202f\u3000]/g, ' '); };
  const re = new RegExp(TOKEN.source, 'gi');
  for (let m = re.exec(html); m; m = re.exec(html)) {
    text(html.slice(last, m.index));
    last = re.lastIndex;
    const tag = m[2]?.toLowerCase();
    if (!tag) continue;
    const closing = m[1] === '/';
    if (skip) {
      if (tag === skip.tag && !/\/$/.test(m[3])) skip.depth += closing ? -1 : 1;
      if (skip.depth <= 0) skip = null;
      continue;
    }
    if (!closing && RAW.has(tag)) {
      // Dentro script e style il testo non è HTML: si salta fino alla chiusura.
      const end = html.slice(last).search(new RegExp(`</${tag}\\s*>`, 'i'));
      if (end < 0) { if (tag === 'script' || tag === 'style') last = html.length; } else last = html.indexOf('>', last + end) + 1;
      re.lastIndex = last;
      continue;
    }
    if (!closing && !VOID.has(tag) && (SKIP.has(tag) || (honourHidden && isHidden(m[3])))) { skip = { tag, depth: 1 }; continue; }
    if (tag === 'br') out += '\n';
    else if (PARAGRAPH.has(tag)) out += '\n\n';
    else if (LINE.has(tag)) out += '\v';
    else if (CELL.has(tag)) out += ' ';
  }
  text(html.slice(last));
  return { out, unclosed: Boolean(skip) };
}

/**
 * Il testo di un frammento HTML come si legge nella pagina: righe e paragrafi
 * al loro posto, accenti decodificati, niente script, stili o parti nascoste.
 */
export function htmlToText(html) {
  const source = String(html || '');
  let r = readText(source, true);
  // Un elemento nascosto mai chiuso si porterebbe via il resto del testo.
  if (r.unclosed) r = readText(source, false);
  return r.out
    .replace(/[\u00ad\u200b-\u200f\u2028-\u202e\u2060\ufeff]/g, (c) => (c === '\u200d' ? c : ''))
    .replace(/ *\v[ \v]*/g, '\v').replace(/\v\n\v/g, '\n\n') // <div><br></div>: riga vuota
    .replace(/\v*\n\v*/g, '\n').replace(/\v/g, '\n') // «inizio riga» vale un solo a capo
    .replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------- Descrizione

const TAG_REST = '(?:[^>"\']|"[^"]*"|\'[^\']*\')*';
// Il contenitore di oggi, poi quelli che eBay ha usato in passato.
const CONTAINERS = [
  new RegExp(`<div\\b(?=${TAG_REST}\\bdata-testid\\s*=\\s*["']?x-item-description-child\\b)${TAG_REST}>`, 'i'),
  new RegExp(`<div\\b(?=${TAG_REST}\\bclass\\s*=\\s*["']?[^"'>]*\\bx-item-description-child\\b)${TAG_REST}>`, 'i'),
  new RegExp(`<div\\b(?=${TAG_REST}\\bid\\s*=\\s*["']?(?:ds_div|desc_div)\\b)${TAG_REST}>`, 'i'),
];

/** HTML dal primo carattere dopo il <div> alla sua chiusura (o alla fine). */
function balancedDiv(html, start) {
  const re = /<!--[\s\S]*?-->|<(\/?)div\b[^>]*>/gi;
  re.lastIndex = start;
  let depth = 1;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (m[1] === undefined) continue;
    depth += m[1] ? -1 : 1;
    if (!depth) return html.slice(start, m.index);
  }
  return html.slice(start).replace(/<\/body>[\s\S]*$/i, '');
}

/** Solo l'HTML scritto dal venditore, oppure null se il contenitore non c'è. */
export function sellerDescriptionHtml(page) {
  const html = String(page || '');
  for (const re of CONTAINERS) {
    const m = html.match(re);
    if (!m) continue;
    const start = m.index + m[0].length;
    const end = html.slice(start).search(/<!--M_\w+\/-->/);
    return end >= 0 ? html.slice(start, start + end) : balancedDiv(html, start);
  }
  return null;
}

/** Frasi di eBay (pubblicità, riquadri della pagina), mai del venditore. */
export function isEbayBoilerplate(value) {
  const t = String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t || t === 'ebay') return true;
  return /^(?:le )?migliori offerte per .+ (?:sono )?su ebay\b/.test(t)
    || /^(?:get|find|the) (?:the )?best deals (?:for|on) .+ ebay\b/.test(t)
    || /^some sellers use ads to promote unique inventory\b/.test(t)
    || /^alcuni venditori usano gli annunci per promuovere\b/.test(t)
    || /turn off your ad blocker so you don.?t miss a thing/.test(t)
    || /^(?:descrizione dell.oggetto (?:fatta dal|del) venditore|item description from (?:the )?seller)\.?$/.test(t)
    || /^conversations are a space to talk about this listing\b/.test(t)
    || /^il produttore offre una garanzia commerciale di durabilità\b/.test(t);
}

/**
 * La descrizione del venditore dal documento di itm.ebaydesc.com, oppure ''.
 * Se eBay cambiasse il nome del contenitore vale il corpo di quel documento,
 * che contiene solo la descrizione: mai il titolo, gli script o i dati JSON.
 * Con il titolo dell'annuncio: se il venditore ha scritto solo spedizione e
 * pagamenti, la descrizione è il titolo.
 */
export function descriptionFromPage(page, title = '') {
  const own = sellerDescriptionHtml(page);
  const body = String(page || '').match(/<body\b[^>]*>([\s\S]*)$/i);
  const whole = body ? htmlToText(body[1].replace(/<\/body>[\s\S]*$/i, '')) : '';
  let raw = own !== null ? htmlToText(own) : whole;
  // Certi modelli sono scritti male: il riquadro si chiude subito (resta solo
  // «---div>-») e il testo del venditore continua sotto.
  if (own !== null && !cleanSellerText(raw) && whole) raw = whole;
  // Una pagina di controllo del browser non è una descrizione.
  if (CHALLENGE.test(raw)) return '';
  return listingDescription(raw, title).slice(0, 10000);
}

const CHALLENGE = /javascript is disabled|enable javascript|pardon our interruption|access denied|checking your browser|controlla(?:ndo)? il (?:tuo )?browser/i;

/** Il testo del venditore ripulito; se non ne resta nulla, il titolo. */
export function listingDescription(raw, title) {
  const text = String(raw || '').trim();
  // Il testo delle pagine di eBay non è una descrizione: va riletta, non sostituita.
  if (isEbayBoilerplate(text) || isEbayPageText(text)) return '';
  return cleanSellerText(text) || cleanSellerText(title);
}

/**
 * Descrizioni salvate dalle versioni precedenti: potevano cominciare con «eBay»
 * (il titolo del documento, anche con un pezzo di tag) o essere una frase di
 * eBay. Restituisce il testo del venditore, oppure ''.
 */
export function repairStoredDescription(value) {
  return listingDescription(value, '');
}

/**
 * La «Nota del venditore» sulle condizioni, dalla pagina dell'annuncio (non
 * dalla pagina della descrizione). Quella che si vede può essere troncata:
 * si prende il testo intero dai dati della pagina. "" se non c'è.
 */
export function sellerNoteFromPage(page) {
  const html = String(page || '');
  const at = html.indexOf('"sellerNotes":{"_type":"LabelsValues"');
  if (at < 0) return '';
  const values = html.indexOf('"values":[', at);
  if (values < 0 || values - at > 2000) return '';
  const text = html.slice(values, values + 8000).match(/"text":"((?:\\.|[^"\\])*)"/)?.[1];
  if (!text) return '';
  let note;
  try { note = JSON.parse(`"${text}"`); } catch { return ''; }
  return note.replace(/[“”«»"]/g, '').replace(/\s+/g, ' ').replace(/ +([,.;:!?])/g, '$1').replace(/([,;:])(?=\p{L})/gu, '$1 ').replace(/[\s,;:-]+$/, '').trim().slice(0, 1000);
}

/**
 * Annuncio senza descrizione (al suo posto c'è il titolo): sotto il titolo va
 * la nota del venditore. Una descrizione vera resta com'è.
 */
export function descriptionWithNote(description, title, note) {
  const own = String(description || '');
  if (!own || own !== cleanSellerText(title)) return own;
  const text = cleanSellerText(note);
  if (!text) return own;
  return `${own}\n${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?…]$/.test(text) ? '' : '.'}`;
}

/** La descrizione salvata è il titolo con sotto la nota, o il solo titolo? */
export const isTitleOnly = (description, title) => Boolean(description) && description === cleanSellerText(title);
export const hasTitleAndNote = (description, title) => String(description || '').startsWith(`${cleanSellerText(title)}\n`);

// ---------------------------------------------------------------- Categoria

/**
 * Percorso della categoria mostrato nella pagina («Casa › Vasi»), dal generale
 * al particolare. Vinted aggiunge in fondo la marca: non è una categoria.
 * @param {string} page HTML
 * @param {'ebay'|'vinted'} platform
 */
export function categoryPath(page, platform) {
  const mark = platform === 'vinted' ? /data-testid="?breadcrumb\b(?!s)/i : /\bseo-breadcrumb-text\b/i;
  const link = new RegExp(`<a\\b(${TAG_REST})>([\\s\\S]{0,600}?)</a>`, 'gi');
  const out = [];
  for (const m of String(page || '').matchAll(link)) {
    if (!mark.test(m[1]) || (platform === 'vinted' && /\/brand\//.test(m[1]))) continue;
    const name = decodeEntities(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out.slice(0, 6);
}

// ---------------------------------------------------------------- Foto

const ATTR = (name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
const attr = (tag, name) => { const m = tag.match(ATTR(name)); return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : ''; };

/** Versione grande (1600 px, JPEG) di una foto eBay, oppure ''. */
export function largePhotoUrl(url) {
  const s = String(url || '').trim();
  const id = s.match(/^https:\/\/i\.ebayimg\.com\/(?:thumbs\/)?images\/g\/([^/?#]+)\//i)?.[1];
  if (id) return `https://i.ebayimg.com/images/g/${id}/s-l1600.jpg`;
  return /^https:\/\/i\.ebayimg\.com\/\d\d\/s\//i.test(s) ? s : ''; // indirizzi del vecchio archivio foto
}

/**
 * Tutte le foto della galleria dell'annuncio, nell'ordine del venditore e
 * nella versione grande. Le foto di altri oggetti mostrati nella pagina
 * («Articoli simili») non sono nella galleria e non entrano.
 */
export function galleryPhotos(page) {
  const html = String(page || '');
  const out = [];
  let total = 0;
  const img = new RegExp(`<img\\b${TAG_REST}>`, 'iy');
  for (const m of html.matchAll(/ux-image-carousel-item\b/g)) {
    const at = html.indexOf('<img', m.index);
    if (at < 0 || at - m.index > 400) continue;
    img.lastIndex = at;
    const tag = img.exec(html)?.[0];
    if (!tag) continue;
    const count = attr(tag, 'alt').match(/(?:foto|photo|picture|image|bild|imagen|afbeelding)\D{0,6}(\d+)\D{1,6}(\d+)\s*$/i);
    if (count && !total) total = Number(count[2]);
    const url = largePhotoUrl(attr(tag, 'data-zoom-src')) || largePhotoUrl(attr(tag, 'src')) || largePhotoUrl(attr(tag, 'data-src'));
    if (url && !out.includes(url)) out.push(url);
  }
  return out.slice(0, Math.min(EBAY_PHOTO_LIMIT, total || EBAY_PHOTO_LIMIT));
}
