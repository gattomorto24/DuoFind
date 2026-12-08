// Profilo Vinted dell'utente: https://www.vinted.it/member/<id>-<nome>.
//
// La pagina del profilo mostra i primi 20 articoli e carica gli altri mentre
// si scorre, con la richiesta
//   https://core.vinted.<dominio>/api/v2/wardrobe/<id>/items?page=N&per_page=20
// (verificato a dicembre 2026). In una finestra ridotta a icona il browser
// non disegna la pagina e lo scorrimento non carica nulla: l'estensione fa
// quindi, dalla pagina del profilo aperta, la stessa richiesta che la pagina
// farebbe scorrendo, una pagina per volta e con pausa. Qui si interpreta la
// risposta.

import { VINTED_DOMAINS } from '../services/listing-status.js';

export const WARDROBE_PAGE_SIZE = 20;
export const WARDROBE_MAX_PAGES = 400; // 8.000 articoli

function vintedDomainOf(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '');
  return VINTED_DOMAINS.find((d) => h === d || h.endsWith(`.${d}`)) || null;
}

/**
 * Link del profilo (o ID numerico del membro) -> { memberId, domain, login? }.
 * @returns {{memberId: string, domain: string, login: string|null}|{error: string}}
 */
export function parseVintedProfileInput(input) {
  const s = String(input || '').trim();
  if (!s) return { error: 'Incolla il link del tuo profilo Vinted' };
  if (/^\d{3,15}$/.test(s)) return { memberId: s, domain: 'vinted.it', login: null };
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return { error: 'Link del profilo Vinted non valido' }; }
  const domain = vintedDomainOf(u.hostname);
  if (!domain) return { error: 'Non è un link di Vinted. Apri il tuo profilo su Vinted e copia l\'indirizzo dalla barra del browser.' };
  if (/^\/items\//.test(u.pathname)) return { error: 'Questo è il link di un annuncio. Apri il tuo profilo (clicca sul tuo nome) e copia quell\'indirizzo: …/member/123456-nome' };
  const m = u.pathname.match(/^\/member\/(\d{3,15})(?:-([^/?#]+))?/);
  if (!m) return { error: 'Il link deve essere quello del profilo: https://www.vinted.it/member/123456-nome' };
  return { memberId: m[1], domain, login: m[2] ? decodeURIComponent(m[2]) : null };
}

export const vintedProfileUrl = (memberId, domain = 'vinted.it') => `https://www.${domain}/member/${memberId}`;

const priceText = (p) => {
  if (p === null || p === undefined) return '';
  if (typeof p === 'object') return String(p.amount ?? '');
  return String(p);
};
const text = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? (v.title || v.name || '') : '');

/**
 * Stato dell'articolo secondo il profilo. Gli articoli venduti restano
 * visibili nel profilo per un po' (is_closed); quelli riservati o nascosti
 * hanno i rispettivi indicatori.
 */
function wardrobeState(it) {
  if (it.is_closed === true || /sold/i.test(String(it.item_closing_action || ''))) return 'sold';
  if (it.is_hidden === true || it.is_draft === true) return 'hidden';
  if (it.is_reserved === true) return 'reserved';
  return 'active';
}

/**
 * Risposta di una pagina del guardaroba -> articoli.
 * @returns {{items: object[], total: number|null, totalPages: number|null}}
 */
export function parseWardrobePage(json, { domain = 'vinted.it' } = {}) {
  const list = Array.isArray(json?.items) ? json.items : [];
  const items = [];
  for (const it of list) {
    const id = String(it?.id ?? '');
    if (!/^\d{1,15}$/.test(id)) continue;
    const photos = Array.isArray(it.photos) && it.photos.length ? it.photos : it.photo ? [it.photo] : [];
    items.push({
      externalId: id,
      title: String(it.title || '').trim(),
      price: priceText(it.price),
      currency: (typeof it.price === 'object' && it.price?.currency_code) || it.currency || 'EUR',
      url: /^https:\/\//.test(it.url || '') ? String(it.url) : `https://www.${domain}/items/${id}`,
      brand: text(it.brand_title || it.brand) || null,
      size: text(it.size_title || it.size) || null,
      condition: typeof it.status === 'string' ? it.status : null,
      images: photos.map((p) => p?.url || p?.full_size_url).filter((u) => /^https:\/\//.test(u || '')),
      state: wardrobeState(it),
    });
  }
  const p = json?.pagination || {};
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
  return { items, total: num(p.total_entries), totalPages: num(p.total_pages) };
}
