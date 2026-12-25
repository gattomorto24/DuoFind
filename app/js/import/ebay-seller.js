// Importazione dall'elenco pubblico delle inserzioni di un venditore eBay:
// la pagina di ricerca "Articoli in vendita da <utente>"
// (https://www.ebay.it/sch/i.html?_ssn=<utente>). La pagina la scarica
// l'estensione (una per volta, con pausa); qui la si interpreta.
//
// Struttura verificata su ebay.it (dicembre 2026): risultati in
// ul.srp-results > li.s-card con link /itm/<ID>; titolo in .s-card__title
// (più un testo nascosto «viene aperta una nuova finestra o scheda» in
// .clipped); prezzo in .s-card__price; condizione in .s-card__subtitle;
// foto i.ebayimg.com/images/g/<id>/s-l500.jpg; numero di risultati in
// .srp-controls__count-heading; pagina successiva a.pagination__next.
// La pagina contiene anche schede segnaposto (link ebay.com/itm/123456)
// che vengono scartate.

import { EBAY_DOMAINS } from '../services/listing-status.js';
import { normalizeImageUrl } from './platforms.js';

// Nomi utente eBay: lettere, cifre e . _ - * (niente spazi né @).
const USER_RE = /^[A-Za-z0-9][A-Za-z0-9._*-]{1,63}$/;
const STORE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
// Riga del venditore: percentuale di feedback positivi ("100% positivi",
// "99,5% positive", "100 % d'évaluations positives", "100% positiv").
const FEEDBACK_RE = /\d{1,3}(?:[.,]\d+)?\s?%[^%]{0,40}?(positiv|feedback|valutazion|évaluation|bewertung)/i;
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
 * @returns {{items: object[], total: number|null, hasNext: boolean, otherSellers: number}}
 */
export function parseSellerSearchHtml(html, { user = '', domain = 'ebay.it' } = {}) {
  const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
  const countText = clean(doc.querySelector('.srp-controls__count-heading')?.textContent);
  const totalNum = Number.parseInt(countText.replace(/[^\d]/g, ''), 10);
  const root = doc.querySelector('ul.srp-results') || doc.body || doc;
  const items = []; const seen = new Set();
  let otherSellers = 0;
  const me = String(user).toLowerCase();
  for (const li of root.querySelectorAll('li.s-card, li.s-item')) {
    const href = li.querySelector('a[href*="/itm/"]')?.getAttribute('href') || '';
    const m = href.match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?:[/?#]|$)/);
    if (!m || seen.has(m[1])) continue;
    // Se la scheda indica il venditore, deve essere quello richiesto. La riga
    // del venditore è "utente 100% positivi (1,7K)"; altre righe possono
    // contenere un % (es. "Fino a -20% se ne acquisti di più") e vanno ignorate.
    const sellerRow = [...li.querySelectorAll('.s-item__seller-info-text, .s-item__seller-info')].map((e) => clean(e.textContent)).find(Boolean)
      || [...li.querySelectorAll('.s-card__attribute-row')].map((e) => clean(e.textContent)).find((t) => FEEDBACK_RE.test(t));
    if (me && sellerRow && !sellerRow.toLowerCase().startsWith(me)) { otherSellers++; continue; }
    seen.add(m[1]);
    const titleEl = li.querySelector('.s-card__title, .s-item__title');
    let title = '';
    if (titleEl) {
      const c = titleEl.cloneNode(true);
      c.querySelectorAll('.clipped, [class*="clipped"], .LIGHT_HIGHLIGHT').forEach((x) => x.remove());
      title = clean(c.textContent).replace(/^(Nuova inserzione|New listing|Neues Angebot|Nouvelle annonce)\s*/i, '');
    }
    const price = clean(li.querySelector('.s-card__price, .s-item__price')?.textContent);
    const condition = clean((li.querySelector('.s-card__subtitle, .s-item__subtitle')?.textContent || '').split('|')[0]);
    const img = li.querySelector('img');
    const src = [img?.getAttribute('src'), img?.getAttribute('data-src'), img?.getAttribute('data-defer-load')]
      .find((u) => /^https:\/\/i\.ebayimg\.com\/images\/g\//i.test(u || ''));
    items.push({
      externalId: m[1], title, price, condition,
      image: src ? normalizeImageUrl(src) : null,
      url: `https://www.${EBAY_DOMAINS.includes(domain) ? domain : 'ebay.it'}/itm/${m[1]}`,
    });
  }
  const next = doc.querySelector('a.pagination__next[href]');
  return {
    items,
    total: Number.isFinite(totalNum) ? totalNum : null,
    hasNext: !!next && next.getAttribute('aria-disabled') !== 'true',
    otherSellers,
  };
}
