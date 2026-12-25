// Importazione dall'elenco pubblico delle inserzioni di un venditore eBay:
// la pagina di ricerca "Articoli in vendita da <utente>"
// (https://www.ebay.it/sch/i.html?_ssn=<utente>). La pagina la scarica
// l'estensione (una per volta, con pausa); qui la si interpreta.
//
// Com'è fatta la pagina e come si legge: extension/content/ebay-list.js, lo
// stesso codice che gira nella finestra di DuoFind.

import { EBAY_DOMAINS } from '../services/listing-status.js';
import '../../../extension/content/ebay-list.js';

// Nomi utente eBay: lettere, cifre e . _ - * (niente spazi né @).
const USER_RE = /^[A-Za-z0-9][A-Za-z0-9._*-]{1,63}$/;
const STORE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const SELLER_PAGE_SIZE = 240;
export const SELLER_MAX_PAGES = 50;
export const STORE_CATEGORY_MAX_PAGES = 250;

function ebayDomainOf(host) {
  const h = String(host || '').toLowerCase();
  return EBAY_DOMAINS.find((d) => h === d || h.endsWith(`.${d}`)) || null;
}

/**
 * Dal testo incollato dall'utente (link al profilo, link "Articoli in vendita"
 * o nome utente) a { user, domain }. { error } se non utilizzabile.
 */
export function parseSellerInput(input) {
  const s = String(input || '').trim();
  if (!s) return { error: 'Incolla il link del tuo profilo eBay o il tuo nome utente' };
  const looksUrl = /^https?:\/\//i.test(s) || /^(www\.|m\.)?ebay\.[a-z.]+\//i.test(s);
  if (looksUrl) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return { error: 'Link non valido' }; }
    const domain = ebayDomainOf(u.hostname);
    if (!domain) return { error: 'Il link non è di eBay' };
    let user = null;
    const m = u.pathname.match(/^\/usr\/([^/?#]+)/);
    const st = u.pathname.match(/^\/str\/([^/?#]+)/);
    if (m) user = decodeURIComponent(m[1]);
    else if (u.searchParams.get('_ssn')) user = u.searchParams.get('_ssn');
    else if (st) {
      // Negozio eBay (ebay.it/str/<nome>): il nome del negozio può essere
      // diverso dal nome utente, che si legge poi dalla pagina del negozio.
      const store = decodeURIComponent(st[1]);
      if (!STORE_RE.test(store)) return { error: 'Nel link non trovo un nome di negozio eBay valido' };
      return { user: null, store, domain };
    } else if (/\/itm\//.test(u.pathname)) return { error: 'Questo è il link di un singolo annuncio: incolla il link del profilo (ebay.it/usr/…) o il nome utente' };
    if (!user || !USER_RE.test(user)) return { error: 'Nel link non trovo un nome utente eBay valido' };
    return { user, domain };
  }
  const user = s.replace(/^@/, '');
  if (!USER_RE.test(user)) return { error: 'Nome utente eBay non valido (sono ammessi lettere, cifre e . _ - *)' };
  return { user, domain: 'ebay.it' };
}

/** Pagina del negozio eBay (ebay.it/str/<nome>). */
export function storeUrl(store, domain = 'ebay.it') {
  if (!STORE_RE.test(String(store || ''))) return null;
  const d = EBAY_DOMAINS.includes(domain) ? domain : 'ebay.it';
  return `https://www.${d}/str/${encodeURIComponent(store)}`;
}

export function storeCategoryFromUrl(href, base) {
  try {
    const url = new URL(href, base);
    const domain = ebayDomainOf(url.hostname);
    const [, store] = /^\/str\/([a-z0-9._-]+)(?:\/|$)/i.exec(url.pathname) || [];
    const id = url.searchParams.get('store_cat');
    return domain && store && /^\d{1,15}$/.test(id || '') ? { domain, store, id } : null;
  } catch { return null; }
}

/** Reparti personalizzati visibili nella vetrina eBay, con la loro gerarchia. */
export function storeCategoriesFromHtml(html, store, domain) {
  const base = storeUrl(store, domain);
  if (!base) return [];
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const categories = new Map();
  const categoryOf = (anchor) => {
    const data = storeCategoryFromUrl(anchor?.getAttribute('href'), base);
    return data?.store.toLowerCase() === store.toLowerCase() && data.domain === domain ? data : null;
  };
  for (const anchor of doc.querySelectorAll('a[href*="store_cat="]')) {
    const data = categoryOf(anchor);
    const label = clean(anchor.textContent);
    if (!data || !label || /^\d+$/.test(label)) continue;
    const row = anchor.closest('li');
    let parentId = '';
    for (let parent = row?.parentElement?.closest('li'); parent && !parentId; parent = parent.parentElement?.closest('li')) {
      const owner = [...parent.querySelectorAll('a[href*="store_cat="]')].find(a => a.closest('li') === parent && categoryOf(a));
      const id = categoryOf(owner)?.id;
      if (id && id !== data.id) parentId = id;
    }
    if (!categories.has(data.id) || (parentId && !categories.get(data.id).parentId)) {
      categories.set(data.id, { id: data.id, label, parentId, url: new URL(anchor.getAttribute('href'), base).href });
    }
  }
  return [...categories.values()];
}

export function storeFromSellerHtml(html, domain = 'ebay.it') {
  const base = `https://www.${domain}`;
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  for (const anchor of doc.querySelectorAll('h1 a[href*="/str/"], a[href*="/str/"]')) {
    if (!anchor.closest('h1') && !/visita (?:il )?negozio|visit (?:the )?store/i.test(anchor.textContent)) continue;
    try {
      const url = new URL(anchor.getAttribute('href'), base);
      if (ebayDomainOf(url.hostname) !== domain) continue;
      const found = /^\/str\/([a-z0-9._-]+)\/?$/i.exec(url.pathname);
      if (found) return found[1];
    } catch { /* Link senza indirizzo valido. */ }
  }
  return '';
}

/**
 * Nome utente del venditore dalla pagina del suo negozio. La pagina contiene
 * il link "Articoli in vendita" del negozio:
 * /sch/i.html?…&_ssn=<utente>&store_name=<negozio> (verificato a dicembre 2026),
 * e i dati {"params":{"username":"<utente>"}} del pulsante di contatto.
 */
export function sellerFromStoreHtml(html, store = '') {
  const h = String(html || '').replace(/&amp;/g, '&');
  const ok = (u) => (u && USER_RE.test(u) ? u : null);
  const dec = (u) => { try { return decodeURIComponent(u); } catch { return u; } };
  const pairs = [...h.matchAll(/[?&]_ssn=([^&"'\s<>]+)[^"'\s<>]*?[?&]store_name=([^&"'\s<>]+)/g)];
  const same = pairs.find((p) => dec(p[2]).toLowerCase() === String(store).toLowerCase()) || pairs[0];
  if (same && ok(dec(same[1]))) return dec(same[1]);
  const named = h.match(/"params"\s*:\s*\{[^{}]*?"username"\s*:\s*"([^"]+)"/);
  if (named && ok(named[1])) return named[1];
  const counts = new Map();
  for (const x of h.matchAll(/[?&]_ssn=([^&"'\s<>]+)/g)) { const u = dec(x[1]); if (ok(u)) counts.set(u, (counts.get(u) || 0) + 1); }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

/** Indirizzo della pagina N degli articoli in vendita del venditore. */
export function sellerSearchUrl(user, domain = 'ebay.it', page = 1, categoryId = '', storeCategory = null) {
  if (!USER_RE.test(String(user || ''))) return null;
  const d = EBAY_DOMAINS.includes(domain) ? domain : 'ebay.it';
  const p = Math.max(1, Math.min(storeCategory ? STORE_CATEGORY_MAX_PAGES : SELLER_MAX_PAGES, Math.floor(Number(page)) || 1));
  if (storeCategory) {
    const { store, id } = storeCategory;
    if (!STORE_RE.test(String(store || '')) || !/^\d{1,15}$/.test(String(id || ''))) return null;
    const query = new URLSearchParams({ _blrs: 'recall_filtering', _dkr: '1', _oac: '1', _ssn: user, iconV2Request: 'true', store_cat: id, store_name: store, _ipg: String(SELLER_PAGE_SIZE), _pgn: String(p) });
    return `https://www.${d}/sch/i.html?${query}`;
  }
  // _sop=10: dal più recente. Un ordine fisso serve a riprendere da metà senza saltare annunci.
  const category = /^\d{1,10}$/.test(String(categoryId)) ? `&_sacat=${categoryId}` : '';
  return `https://www.${d}/sch/i.html?_ssn=${encodeURIComponent(user)}&_ipg=${SELLER_PAGE_SIZE}&_pgn=${p}&rt=nc&_sop=10${category}`;
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/**
 * Interpreta una pagina "Articoli in vendita da <utente>".
 * @returns {{items: object[], total: number|null, atLeast: boolean, hasNext: boolean, otherSellers: number}}
 *   atLeast: eBay dice «Più di N risultati», il numero è arrotondato per difetto
 */
export function parseSellerSearchHtml(html, { user = '', domain = 'ebay.it' } = {}) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  return globalThis.DuoFindEbayList.read(doc, { user, domain: EBAY_DOMAINS.includes(domain) ? domain : 'ebay.it' });
}

/** L'elenco di una pagina: già letto dall'estensione, oppure da interpretare. */
export const sellerList = (r, who) => r.list || parseSellerSearchHtml(r.html, who);
