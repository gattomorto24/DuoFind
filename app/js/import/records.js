// Da una riga importata (già associata ai campi) a un annuncio DuoFind.

import { parsePrice, detectCurrency } from '../engine/price.js';
import { parseListingUrl, canonicalListingUrl, normalizePlatform, normalizeImageUrl, photoKey } from './platforms.js';

// Hash FNV-1a a 2x32 bit -> stringa base36 (per ID derivati dal contenuto).
export function fingerprint(s) {
  let h1 = 0x811c9dc5; let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return h1.toString(36) + h2.toString(36);
}

const MONTHS = {
  jan: 1, gen: 1, feb: 2, mar: 3, apr: 4, may: 5, mag: 5, jun: 6, giu: 6, jul: 7, lug: 7, aug: 8, ago: 8,
  sep: 9, set: 9, oct: 10, ott: 10, nov: 11, dec: 12, dic: 12,
};
const pad = (n) => String(n).padStart(2, '0');
const fullYear = (y) => (y < 100 ? 2000 + y : y);

// Data senza ora: mezzogiorno UTC, così il giorno resta lo stesso in ogni fuso orario
// (sia mostrandola in ora locale sia leggendo i primi 10 caratteri dell'ISO).
function dayOnly(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d, 12));
  return Number.isNaN(dt.getTime()) || dt.getUTCMonth() !== mo - 1 ? null : dt.toISOString();
}

// Date in formati diversi -> ISO 8601. Le date numeriche ambigue sono
// interpretate all'italiana (giorno/mese/anno). null se non riconosciuta.
export function parseDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value > 1e9 ? value * 1000 : null;
    return ms ? new Date(ms).toISOString() : null;
  }
  const s = String(value).trim();
  // ISO e varianti: "2023-11-14 17:05:33 +0100" (archivio Vinted), "...Z", "...+01:00"
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s?(Z|UTC|[+-]\d{2}:?\d{2})?)?$/i);
  if (m) {
    if (!m[4]) return dayOnly(Number(m[1]), Number(m[2]), Number(m[3]));
    const zone = !m[7] ? '' : /^(z|utc)$/i.test(m[7]) ? 'Z' : `${m[7].slice(0, 3)}:${m[7].slice(-2)}`;
    const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || '00'}${zone}`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[ ,T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?/);
  if (m) {
    let d = Number(m[1]); let mo = Number(m[2]);
    if (mo > 12 && d <= 12) [d, mo] = [mo, d]; // formato americano evidente
    if (mo > 12) return null;
    const y = fullYear(Number(m[3]));
    if (!m[4]) return dayOnly(y, mo, d);
    const dt = new Date(`${y}-${pad(mo)}-${pad(d)}T${pad(m[4])}:${m[5]}:${m[6] || '00'}`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  // eBay in inglese: "Mar-21-24 13:45:10 PDT"
  m = s.match(/^([a-z]{3})[a-z]*[- ](\d{1,2})[- ,]+(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i);
  if (m && MONTHS[m[1].toLowerCase()]) {
    const y = fullYear(Number(m[3])); const mo = MONTHS[m[1].toLowerCase()];
    if (!m[4]) return dayOnly(y, mo, Number(m[2]));
    const dt = new Date(`${y}-${pad(mo)}-${pad(m[2])}T${pad(m[4])}:${m[5]}:${m[6] || '00'}`);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }
  // "21 mar 2024", "21 marzo 2024"
  m = s.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{2,4})/i);
  if (m && MONTHS[m[2].toLowerCase()]) return dayOnly(fullYear(Number(m[3])), MONTHS[m[2].toLowerCase()], Number(m[1]));
  if (/^\d{10}$|^\d{13}$/.test(s)) return parseDate(Number(s));
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', egrave: 'è', eacute: 'é', agrave: 'à', ograve: 'ò', ugrave: 'ù', igrave: 'ì' };
export function stripHtml(s) {
  return String(s ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|[a-z]+);/gi, (x, e) => (e[0] === '#' ? String.fromCharCode(Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? x))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

// Separa un elenco di foto: "a.jpg | b.jpg", "url1, url2", array JSON ...
export function splitImages(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap((v) => (typeof v === 'object' && v ? [v.url || v.src || v.full_size_url || v.href || ''] : splitImages(v)));
  const s = String(value).trim();
  if (!s) return [];
  return s.split(/\s*\|\s*|\s*\n\s*|\s*;\s*|\s*,\s*(?=https?:)|\s+(?=https?:)/).map((x) => x.trim()).filter(Boolean);
}

export function toPhotos(values) {
  const out = [];
  const seen = new Set();
  for (const v of splitImages(values)) {
    const p = /^https?:\/\//i.test(v) ? { url: normalizeImageUrl(v) } : { name: v.split(/[\\/]/).pop() };
    const k = photoKey(p);
    if (k && !seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out;
}

const str = (v) => {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') return v.name || v.title || v.value || '';
  return String(v).trim();
};

/**
 * @param {object} row riga con le colonne originali
 * @param {object} mapping campo -> nome colonna
 * @param {{platform?: string, source?: string}} opts
 * @returns {{record?: object, error?: string, warnings: string[]}}
 */
export function buildRecord(row, mapping, { platform: defaultPlatform = null, source = 'csv' } = {}) {
  const warnings = [];
  const val = (k) => (mapping[k] ? row[mapping[k]] : undefined);
  const title = str(val('title')).replace(/\s+/g, ' ');
  const url = str(val('url'));
  const fromUrl = url ? parseListingUrl(url) : null;

  let platform = normalizePlatform(str(val('platform'))) || fromUrl?.platform || defaultPlatform;
  if (!platform) return { error: 'Piattaforma sconosciuta: scegli eBay o Vinted nelle opzioni di importazione', warnings };
  if (fromUrl && fromUrl.platform !== platform && !str(val('platform'))) platform = fromUrl.platform;

  let externalId = str(val('externalId')).replace(/\s+/g, '');
  if (/^\d+(\.\d+)?e\+\d+$/i.test(externalId)) {
    warnings.push(`ID "${externalId}" in notazione scientifica (Excel): ignorato`);
    externalId = '';
  }
  if (platform === 'ebay') externalId = externalId.replace(/[^\d]/g, '') || externalId;
  if (!externalId && fromUrl?.externalId) externalId = fromUrl.externalId;
  if (externalId && fromUrl?.externalId && fromUrl.externalId !== externalId) warnings.push('ID e link non coincidono: uso l\'ID della colonna');

  if (!title && !url && !externalId) return { error: 'Riga senza titolo, link o ID', warnings };

  const priceRaw = val('price');
  const price = parsePrice(priceRaw);
  if (priceRaw !== undefined && str(priceRaw) && price === null) warnings.push(`Prezzo non riconosciuto: "${str(priceRaw)}"`);
  const currency = (str(val('currency')).toUpperCase().match(/^[A-Z]{3}$/) || [])[0] || detectCurrency(str(priceRaw)) || 'EUR';

  const rawDate = val('publishedAt');
  const publishedAt = parseDate(typeof rawDate === 'number' ? rawDate : str(rawDate));
  if (str(rawDate) && !publishedAt) warnings.push(`Data non riconosciuta: "${str(rawDate)}"`);

  const photos = toPhotos(val('images'));
  const description = stripHtml(str(val('description'))).slice(0, 20000);
  const finalUrl = url || canonicalListingUrl(platform, externalId, fromUrl?.domain) || null;

  let id;
  if (externalId) id = `${platform}:${externalId}`;
  else if (finalUrl) id = `${platform}:u:${fingerprint(finalUrl.split('?')[0])}`;
  else id = `${platform}:f:${fingerprint(`${title.toLowerCase()}|${price}|${photos[0] ? photoKey(photos[0]) : ''}`)}`;

  const quantity = Number.parseInt(str(val('quantity')), 10);
  return {
    record: {
      id, platform, externalId: externalId || null, url: finalUrl, title: title || null, description: description || null,
      price, currency, photos, publishedAt,
      brand: str(val('brand')) || null, size: str(val('size')) || null, color: str(val('color')) || null,
      condition: str(val('condition')) || null, category: str(val('category')) || null, sku: str(val('sku')) || null,
      isbn: str(val('isbn')) || null,
      quantity: Number.isFinite(quantity) ? quantity : null,
      status: 'active', source, incomplete: !title,
    },
    warnings,
  };
}
