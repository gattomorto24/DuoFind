// Stato online di un annuncio (attivo, venduto, terminato, rimosso…) letto
// dalla pagina pubblica dell'annuncio. Modulo puro, senza DOM: lo usano il
// service worker dell'estensione (che scarica la pagina), l'app e i test.
//
// Segnali verificati su pagine reali (dicembre 2026):
//  Vinted – attivo: JSON-LD Product con offers.availability "InStock" e, nei
//           dati della pagina, "is_closed":false, "is_reserved":false,
//           "is_hidden":false accanto all'ID dell'annuncio;
//         – eliminato: HTTP 404 con data-testid="page-not-found";
//         – richieste troppo ravvicinate (circa 1 al secondo): HTTP 429.
//  eBay   – attivo: "listingStatus":"ACTIVE" accanto a "listingId" e JSON-LD
//           offers.availability https://schema.org/InStock;
//         – terminato: HTTP 404 ma pagina completa con "listingStatus":"ENDED"
//           e availability OutOfStock (nel browser la pagina poi passa alla
//           scheda prodotto /p/…);
//         – inesistente: HTTP 404 senza dati dell'annuncio.
// Non verificati su una pagina reale (dedotti dagli stessi campi): Vinted
// venduto ("is_closed":true), riservato ("is_reserved":true), nascosto
// ("is_hidden":true); eBay esaurito ("singleSkuOutOfStock":true o
// availability OutOfStock con listingStatus ACTIVE).

import { EBAY_PHOTO_LIMIT, categoryPath, galleryPhotos } from '../import/ebay-page.js';
import { withoutEbay } from './ebay-description.js';

export const STATES = {
  active: { label: 'Attivo', tone: 'good', live: true, final: false, hint: 'In vendita' },
  reserved: { label: 'Riservato', tone: 'warn', live: true, final: false, hint: 'Riservato per un acquirente' },
  hidden: { label: 'Nascosto', tone: 'warn', live: false, final: false, hint: 'Nascosto o in bozza: gli acquirenti non lo vedono' },
  outofstock: { label: 'Esaurito', tone: 'warn', live: false, final: false, hint: 'Inserzione aperta ma con quantità esaurita' },
  sold: { label: 'Venduto', tone: 'off', live: false, final: true, hint: 'Venduto' },
  ended: { label: 'Terminato', tone: 'off', live: false, final: true, hint: 'Inserzione chiusa (venduta, scaduta o terminata dal venditore)' },
  removed: { label: 'Rimosso', tone: 'off', live: false, final: true, hint: 'La pagina dell\'annuncio non esiste più' },
  // Era nel profilo e all'ultima lettura completa non c'era più (dalla 2.0.1).
  missing: { label: 'Forse venduto', tone: 'warn', live: false, final: false, hint: 'Non c\'è più nel tuo profilo: probabilmente venduto o mancante' },
  // Il profilo collegato è cambiato: vedi accounts.js (dalla 2.7.1).
  otheraccount: { label: 'Altro account', tone: 'off', live: false, final: false, hint: 'È di un account che adesso non è collegato: DuoFind non lo controlla' },
  unknown: { label: 'Non determinato', tone: 'err', live: false, final: false, hint: 'Pagina letta, ma lo stato non è riconoscibile' },
  // Esiti temporanei: non sostituiscono l'ultimo stato verificato.
  blocked: { label: 'Verifica richiesta', tone: 'err', transient: true, hint: 'Il sito ha chiesto una verifica anti-robot' },
  ratelimited: { label: 'Troppe richieste', tone: 'err', transient: true, hint: 'Il sito ha chiesto di rallentare' },
  error: { label: 'Errore', tone: 'err', transient: true, hint: 'Pagina non raggiungibile' },
};

export const FINAL_STATES = new Set(Object.keys(STATES).filter((k) => STATES[k].final));
export const isTransient = (s) => !!STATES[s]?.transient;
export const stateInfo = (s) => STATES[s] || STATES.unknown;

/**
 * Nuovo valore di listing.availability dopo una verifica. Un esito
 * temporaneo (verifica anti-robot, 429, rete) non cancella l'ultimo stato
 * verificato: viene solo annotato in lastError.
 */
export function nextAvailability(prev, r) {
  const at = r.checkedAt || new Date().toISOString();
  if (isTransient(r.state)) return { ...(prev || { state: null }), lastError: { state: r.state, detail: r.detail || '', at } };
  // Sparito dal profilo e pagina che non dice nulla: resta «Forse venduto».
  if (r.state === 'unknown' && prev?.state === 'missing') return { ...prev, lastCheck: { state: 'unknown', detail: r.detail || '', at } };
  // Di un altro account: la sua pagina non lo riporta fra i tuoi, solo il profilo.
  if (prev?.state === 'otheraccount' && (r.method || 'page') === 'page') return { ...prev, lastCheck: { state: r.state, detail: r.detail || '', at } };
  const changed = !prev || prev.state !== r.state;
  return {
    state: r.state,
    detail: r.detail || '',
    checkedAt: at,
    httpStatus: r.httpStatus ?? null,
    method: r.method || 'page',
    evidence: (r.evidence || []).slice(0, 8),
    since: changed ? at : (prev.since || prev.checkedAt || at),
    previous: changed ? (prev?.state || null) : (prev.previous || null),
  };
}

// Solo questi domini (gli stessi dei permessi dell'estensione).
export const EBAY_DOMAINS = ['ebay.it', 'ebay.com', 'ebay.de', 'ebay.fr', 'ebay.es', 'ebay.co.uk', 'ebay.at', 'ebay.be', 'ebay.nl', 'ebay.ie', 'ebay.ch'];
export const VINTED_DOMAINS = ['vinted.it', 'vinted.fr', 'vinted.de', 'vinted.es', 'vinted.com', 'vinted.co.uk', 'vinted.be', 'vinted.nl', 'vinted.at', 'vinted.pt', 'vinted.pl', 'vinted.lu', 'vinted.ie'];

function baseDomain(host, list) {
  const h = String(host || '').toLowerCase();
  return list.find((d) => h === d || h.endsWith(`.${d}`)) || null;
}

/**
 * Indirizzo da controllare per un annuncio: sempre la pagina pubblica
 * canonica dell'annuncio (www.<dominio>/itm/ID o /items/ID), mai un indirizzo
 * qualsiasi. null se l'annuncio non è verificabile.
 * @param {{platform?: string, externalId?: string, url?: string}} l
 */
export function checkTarget(l) {
  if (!l) return null;
  let host = '';
  let platform = l.platform;
  let id = l.externalId ? String(l.externalId) : '';
  if (l.url) {
    try {
      const u = new URL(String(l.url));
      if (!/^https?:$/.test(u.protocol)) return null;
      host = u.hostname;
      if (!platform || platform === 'altro') platform = baseDomain(host, EBAY_DOMAINS) ? 'ebay' : baseDomain(host, VINTED_DOMAINS) ? 'vinted' : platform;
      if (!id) {
        const m = platform === 'ebay' ? u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?:[/?#]|$)/) : u.pathname.match(/\/items\/(\d+)/);
        if (m) id = m[1];
      }
    } catch { /* indirizzo non valido: si usa il dominio predefinito */ }
  }
  if (platform === 'ebay') {
    if (!/^\d{9,15}$/.test(id)) return null;
    const d = baseDomain(host, EBAY_DOMAINS) || 'ebay.it';
    return { platform, externalId: id, host: `www.${d}`, url: `https://www.${d}/itm/${id}` };
  }
  if (platform === 'vinted') {
    if (!/^\d{1,15}$/.test(id)) return null;
    const d = baseDomain(host, VINTED_DOMAINS) || 'vinted.it';
    return { platform, externalId: id, host: `www.${d}`, url: `https://www.${d}/items/${id}` };
  }
  return null;
}

// ---------------------------------------------------------------- Lettura della pagina

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const decodeEntities = (s) => String(s ?? '').replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, k) => ENTITIES[k]);

/** Oggetti schema.org Product nei blocchi JSON-LD della pagina. */
export function jsonLdProducts(html) {
  const out = [];
  const re = /<script\b[^>]*\btype\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of String(html || '').matchAll(re)) {
    let j;
    try { j = JSON.parse(m[1].trim()); } catch { continue; }
    const visit = (x, depth = 0) => {
      if (!x || typeof x !== 'object' || depth > 4) return;
      if (Array.isArray(x)) { x.forEach((y) => visit(y, depth + 1)); return; }
      const t = x['@type'];
      if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) out.push(x);
      if (x['@graph']) visit(x['@graph'], depth + 1);
    };
    visit(j);
  }
  return out;
}

const lastSegment = (s) => (s ? String(s).split(/[/#]/).filter(Boolean).pop() : null);
const firstOffer = (p) => (Array.isArray(p?.offers) ? p.offers[0] : p?.offers) || null;

function productFor(products, id) {
  if (!products.length) return null;
  const mine = products.find((p) => {
    const o = firstOffer(p);
    return [p.url, p.sku, p.productID, o?.url, o?.sku].some((v) => v && new RegExp(`(^|\\D)${id}(\\D|$)`).test(String(v)));
  });
  return mine || (products.length === 1 ? products[0] : null);
}

function imagesOf(p) {
  const list = Array.isArray(p?.image) ? p.image : p?.image ? [p.image] : [];
  return [...new Set(list.map((x) => (typeof x === 'string' ? x : x?.url || x?.contentUrl)).filter((u) => /^https:\/\//.test(u || '')))].slice(0, EBAY_PHOTO_LIMIT);
}

/**
 * Valori dei campi indicati più vicini all'ID dell'annuncio nei dati della
 * pagina (così non si leggono per errore i dati di altri annunci mostrati
 * nella stessa pagina). Restituisce { campo: valore }.
 */
export function fieldsNearId(text, id, names, window = 1500) {
  const idRe = new RegExp(`"(?:item_id|itemId|listingId|id)"\\s*:\\s*"?${id}(?![0-9])`, 'g');
  const pos = [...text.matchAll(idRe)].map((m) => m.index);
  const out = {};
  if (!pos.length) return out;
  for (const name of names) {
    const re = new RegExp(`"${name}"\\s*:\\s*(?:"([^"\\\\]{0,60})"|(true|false|null|-?\\d+(?:\\.\\d+)?))`, 'g');
    let best = null;
    for (const m of text.matchAll(re)) {
      let d = Infinity;
      for (const p of pos) d = Math.min(d, Math.abs(p - m.index));
      if (d > window || (best && best.d <= d)) continue;
      const v = m[1] !== undefined ? m[1] : JSON.parse(m[2]);
      best = { d, v };
    }
    if (best) out[name] = best.v;
  }
  return out;
}

// Trova la fine di un array/oggetto JSON che inizia in `start` (ignorando le
// parentesi dentro le stringhe). Restituisce l'indice della parentesi di chiusura.
function closingBracket(text, start, maxLen = 200000) {
  let depth = 0; let inStr = false;
  for (let i = start; i < text.length && i < start + maxLen; i++) {
    const c = text[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if ((c === ']' || c === '}') && --depth === 0) return i;
  }
  return -1;
}

/**
 * Foto di un annuncio Vinted. Il JSON-LD della pagina ne indica una sola;
 * l'elenco completo è nei dati della pagina:
 * "photos":[{"id":"01_…","url":"https://images1.vinted.net/t/01_…/f800/….webp?s=…",
 * "full_size_url":…, "thumbnails":[…]}, …] (verificato a dicembre 2026).
 * Si usa l'elenco più vicino all'ID dell'annuncio (la pagina può contenere
 * anche le foto di altri annunci).
 * @param {string} text dati della pagina con le virgolette già "sbloccate"
 */
export const vintedPhotosFromPage = (text, id) => vintedPhotoList(text, id).map((p) => p.url);
function vintedPhotoList(text, id) {
  // ID di annunci (anche di altri) presenti nella pagina, con la posizione.
  const ids = [...text.matchAll(/"(?:id|item_id)"\s*:\s*"?(\d{5,15})(?![0-9])/g)].map((m) => ({ pos: m.index, id: m[1] }));
  const idPos = ids.filter((x) => x.id === String(id)).map((x) => x.pos);
  let best = null;
  for (const m of text.matchAll(/"photos"\s*:\s*\[/g)) {
    const start = m.index + m[0].length - 1;
    const end = closingBracket(text, start);
    if (end < 0) continue;
    // Le foto appartengono all'annuncio il cui ID è più vicino: se è un
    // altro annuncio (es. "articoli simili"), l'elenco non è di questo.
    let nearest = null;
    for (const x of ids) {
      if (x.pos > start && x.pos < end) continue;
      const d = Math.min(Math.abs(x.pos - start), Math.abs(x.pos - end));
      if (!nearest || d < nearest.d) nearest = { d, id: x.id };
    }
    if (nearest && nearest.id !== String(id)) continue;
    const block = text.slice(start, end + 1);
    const urls = [];
    const seen = new Set();
    const clean = (u) => String(u || '').replace(/\\u0026/g, '&');
    const add = (u, big) => {
      const url = clean(u);
      const k = (url.match(/vinted\.net\/t\/([^/]+)\//) || [])[1];
      if (k && !seen.has(k) && /^https:\/\//.test(url)) { seen.add(k); urls.push({ url, full: /^https:\/\/images\d*\.vinted\.net\//.test(clean(big)) ? clean(big) : url }); }
    };
    let arr = null;
    try { arr = JSON.parse(block); } catch { /* dati non interpretabili come JSON: lettura con espressioni regolari */ }
    if (Array.isArray(arr)) arr.forEach((p) => add(p?.url || p?.full_size_url, p?.full_size_url));
    else for (const u of block.matchAll(/https:\/\/images\d*\.vinted\.net\/t\/[^"\s]+?\/f800\/[^"\s]+/g)) add(u[0]);
    if (!urls.length) continue;
    const dist = idPos.length ? Math.min(...idPos.map((p) => Math.abs(p - start))) : Infinity;
    if (!best || dist < best.dist) best = { dist, urls };
  }
  if (!best || (idPos.length && best.dist > 60000)) return [];
  return best.urls.slice(0, 20);
}

// ---------------------------------------------------------------- Descrizione Vinted

// Chi ha fatto l'accesso riceve la pagina senza il JSON-LD: la descrizione sta
// nei dati Next.js e nel riquadro itemprop="description" (verificato a dicembre 2026).
const JSON_STRING = '"[^"\\\\]*(?:\\\\.[^"\\\\]*)*"';

/** I dati Next.js della pagina: self.__next_f.push([1,"…"]), pezzi di un testo unico. */
function nextData(html) {
  let out = '';
  for (const m of html.matchAll(new RegExp(`self\\.__next_f\\.push\\(\\[1,(${JSON_STRING})\\]\\)`, 'g'))) {
    try { out += JSON.parse(m[1]); } catch { /* pezzo illeggibile */ }
  }
  return out;
}

/** Un testo lungo sta in una riga a parte, «id:T<byte in esadecimale>,testo». */
function textRow(data, ref) {
  const m = data.match(new RegExp(`(?<![0-9a-f])${ref}:T([0-9a-f]+),`)) || data.match(new RegExp(`${ref}:T([0-9a-f]+),`));
  if (!m) return '';
  const length = parseInt(m[1], 16);
  const start = m.index + m[0].length;
  const bytes = new TextEncoder().encode(data.slice(start, start + length));
  return new TextDecoder().decode(bytes.subarray(0, length));
}

function descriptionFromData(data, id) {
  const m = data.match(new RegExp(`"description":(${JSON_STRING}),"item_id":${id}(?![0-9])`));
  if (!m) return '';
  const value = JSON.parse(m[1]);
  if (value.startsWith('$$')) return value.slice(1);
  return /^\$[0-9a-f]+$/.test(value) ? textRow(data, value.slice(1)) : value;
}

/** Il testo dentro l'elemento itemprop="description". */
function descriptionFromElement(html) {
  const open = html.match(/<(div|span|p|section)\b[^<>]*\sitemprop\s*=\s*["']description["'][^<>]*>/i);
  if (!open) return '';
  const start = open.index + open[0].length;
  const tags = new RegExp(`<(/?)${open[1]}\\b[^<>]*>`, 'gi');
  tags.lastIndex = start;
  let depth = 1; let m;
  while (depth && (m = tags.exec(html))) depth += m[1] ? -1 : 1;
  if (depth) return '';
  return decodeEntities(html.slice(start, m.index).replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^<>]*>/g, ''));
}

/** La descrizione scritta dal venditore nella pagina di un annuncio Vinted. */
export function vintedDescription(html, id, fromJsonLd = '') {
  const page = String(html || '');
  const text = descriptionFromData(nextData(page), String(id)) || decodeEntities(fromJsonLd || '') || descriptionFromElement(page);
  return withoutEbay(text).replace(/\r\n?/g, '\n').trim();
}

// Un 403 senza altra spiegazione: il sito rifiuta altre pagine per un po'.
const DENIED = 'accesso negato dal sito (HTTP 403)';
/** Il problema è solo un limite temporaneo (non un captcha né un accesso da fare)? */
export const isDenied = (problem) => problem === DENIED;

// Pagine di verifica anti-robot o di accesso: DuoFind si ferma e lo dice,
// senza tentare di superarle. Restituisce la descrizione del problema o null.
export function challengeOf(status, html, finalUrl) {
  const head = html.slice(0, 30000);
  let host = '';
  try { host = new URL(finalUrl).hostname; } catch { /* nessun indirizzo finale */ }
  if (/^signin\./i.test(host) || /\/signin[/?]/i.test(finalUrl)) return 'il sito chiede di accedere';
  if (/\/splashui\/(challenge|captcha)/i.test(finalUrl) || /splashui\/(challenge|captcha)/i.test(head)) return 'eBay ha mostrato una verifica anti-robot';
  if (/captcha-delivery\.com/i.test(head) && (status === 403 || html.length < 60000)) return 'il sito ha mostrato una verifica anti-robot (captcha)';
  if (/<title>\s*(Pardon Our Interruption|Access Denied|Attention Required|Just a moment)/i.test(head)) return 'il sito ha mostrato una verifica anti-robot';
  if (status === 403) return DENIED;
  return null;
}

const toCents = (v) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};

/**
 * Stato dell'annuncio a partire dalla risposta HTTP della sua pagina.
 * @param {{platform: string, externalId: string, status: number, html: string, finalUrl?: string}} page
 * @returns {{state: string, detail: string, evidence: string[], data: object|null}}
 */
export function classifyListingPage({ platform, externalId, status = 0, html = '', finalUrl = '' }) {
  const id = String(externalId || '');
  const evidence = [`HTTP ${status || '?'}`];
  const result = (state, detail, data = null) => ({ state, detail, evidence, data });
  const name = platform === 'ebay' ? 'eBay' : 'Vinted';

  if (status === 429) return result('ratelimited', `${name} chiede di rallentare (HTTP 429)`);
  const ch = challengeOf(status, String(html || ''), String(finalUrl || ''));
  if (ch) return { ...result('blocked', `${name}: ${ch}`), ...(isDenied(ch) ? { denied: true } : {}) };
  if (status >= 500 || !status) return result('error', `${name} non ha risposto correttamente (HTTP ${status || 'nessuna risposta'})`);

  // I dati delle pagine Next.js (Vinted) sono JSON dentro stringhe JavaScript.
  const text = String(html || '').replace(/\\"/g, '"');
  const product = productFor(jsonLdProducts(html), id);
  const offer = firstOffer(product);
  const availability = lastSegment(offer?.availability);
  if (availability) evidence.push(`availability=${availability}`);
  let data = product ? {
    title: decodeEntities(product.name || '') || null,
    images: imagesOf(product),
    price: toCents(offer?.price),
    currency: offer?.priceCurrency || null,
    brand: decodeEntities(typeof product.brand === 'string' ? product.brand : product.brand?.name || '') || null,
  } : null;

  const category = categoryPath(html, platform);

  if (platform === 'vinted') {
    if (status === 404 || status === 410 || /data-testid=\\?"?page-not-found/.test(html)) return result('removed', 'Vinted: annuncio non trovato (eliminato)');
    const photos = vintedPhotoList(text, id);
    if (photos.length >= (data?.images?.length || 0) && photos.length) {
      data = { title: null, price: null, currency: null, brand: null, ...(data || {}), images: photos.map((p) => p.url), fullImages: photos.map((p) => p.full) };
      evidence.push(`foto=${photos.length}`);
    }
    const description = vintedDescription(html, id, product?.description);
    if (!data && description) data = { title: null, images: [], price: null, currency: null, brand: null };
    if (data) Object.assign(data, { category, description });
    if (finalUrl && !new RegExp(`/items/${id}(?:[-/?#]|$)`).test(finalUrl)) {
      evidence.push(`reindirizzato a ${finalUrl}`);
      return result('unknown', 'Vinted ha aperto un\'altra pagina al posto dell\'annuncio');
    }
    const f = fieldsNearId(text, id, ['is_closed', 'is_reserved', 'is_hidden', 'is_draft', 'item_closing_action']);
    for (const [k, v] of Object.entries(f)) evidence.push(`${k}=${v}`);
    if (f.is_closed === true || /sold/i.test(f.item_closing_action || '') || ['SoldOut', 'OutOfStock', 'Discontinued'].includes(availability)) return result('sold', 'Vinted: annuncio chiuso (venduto)', data);
    if (f.is_hidden === true || f.is_draft === true) return result('hidden', f.is_draft ? 'Vinted: bozza non pubblicata' : 'Vinted: annuncio nascosto dal venditore', data);
    if (f.is_reserved === true) return result('reserved', 'Vinted: riservato per un acquirente', data);
    if (availability === 'InStock' || f.is_closed === false) return result('active', 'Vinted: in vendita', data);
    return result('unknown', 'Vinted: la pagina non indica lo stato dell\'annuncio', data);
  }

  if (platform === 'ebay') {
    // Il JSON-LD di eBay elenca al massimo cinque foto: tutte stanno nella galleria.
    const photos = galleryPhotos(html);
    if (data) data.category = category;
    if (data && photos.length) {
      data.images = photos;
      evidence.push(`foto=${photos.length}`);
    }
    const f = fieldsNearId(text, id, ['listingStatus', 'singleSkuOutOfStock']);
    let ls = f.listingStatus;
    if (!ls) {
      const all = [...new Set([...text.matchAll(/"listingStatus"\s*:\s*"([A-Z_]+)"/g)].map((m) => m[1]))];
      if (all.length === 1 && new RegExp(`/itm/(?:[^/"]+/)?${id}(?![0-9])`).test(text)) ls = all[0];
    }
    if (ls) evidence.push(`listingStatus=${ls}`);
    if (f.singleSkuOutOfStock !== undefined) evidence.push(`singleSkuOutOfStock=${f.singleSkuOutOfStock}`);
    if (ls === 'ENDED' || ls === 'COMPLETED' || ls === 'CLOSED') {
      return availability === 'SoldOut' ? result('sold', 'eBay: oggetto venduto', data) : result('ended', 'eBay: inserzione terminata', data);
    }
    if (ls === 'ACTIVE') {
      if (f.singleSkuOutOfStock === true || availability === 'OutOfStock' || availability === 'SoldOut') return result('outofstock', 'eBay: inserzione aperta ma esaurita', data);
      return result('active', 'eBay: in vendita', data);
    }
    if (ls) return result('unknown', `eBay: stato dell'inserzione «${ls}»`, data);
    if (status === 404 || status === 410) return result('removed', 'eBay: inserzione inesistente o rimossa');
    if (/\/p\/\d+/.test(finalUrl || '')) { evidence.push(`reindirizzato a ${finalUrl}`); return result('ended', 'eBay: inserzione chiusa, il sito mostra la scheda del prodotto', data); }
    if (availability === 'InStock') return result('active', 'eBay: in vendita', data);
    return result('unknown', 'eBay: la pagina non indica lo stato dell\'inserzione', data);
  }

  return result('unknown', 'Piattaforma non verificabile');
}
