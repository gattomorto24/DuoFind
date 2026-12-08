// Piattaforme supportate e riconoscimento degli indirizzi degli annunci.

export const PLATFORMS = {
  ebay: { label: 'eBay', short: 'eBay' },
  vinted: { label: 'Vinted', short: 'Vinted' },
  altro: { label: 'Altra piattaforma', short: 'Altro' },
};

export const platformLabel = (p) => PLATFORMS[p]?.label || p || '–';

export function normalizePlatform(value) {
  const s = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return null;
  if (s.startsWith('ebay') || s === 'eb') return 'ebay';
  if (s.startsWith('vinted') || s === 'vt') return 'vinted';
  return 'altro';
}

function safeUrl(u) {
  try { return new URL(String(u).trim()); } catch { return null; }
}

// Da un indirizzo di annuncio a piattaforma + ID. null se non riconosciuto.
export function parseListingUrl(url) {
  const u = safeUrl(url);
  if (!u || !/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (/(^|\.)ebay\.[a-z.]+$/.test(host)) {
    const m = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?:[/?#]|$)/) || [null, u.searchParams.get('item')];
    if (m[1] && /^\d{9,15}$/.test(m[1])) return { platform: 'ebay', externalId: m[1], domain: host };
    return { platform: 'ebay', externalId: null, domain: host };
  }
  if (/(^|\.)vinted\.[a-z.]+$/.test(host)) {
    const m = u.pathname.match(/\/items\/(\d+)/);
    return { platform: 'vinted', externalId: m ? m[1] : null, domain: host };
  }
  return null;
}

export function detectPlatformFromUrl(url) {
  return parseListingUrl(url)?.platform || null;
}

export function canonicalListingUrl(platform, externalId, domain) {
  if (!externalId) return null;
  if (platform === 'ebay' && /^\d{9,15}$/.test(externalId)) return `https://${domain && /ebay\./.test(domain) ? domain : 'www.ebay.it'}/itm/${externalId}`;
  if (platform === 'vinted' && /^\d+$/.test(externalId)) return `https://${domain && /vinted\./.test(domain) ? domain : 'www.vinted.it'}/items/${externalId}`;
  return null;
}

// Le foto eBay esistono in più dimensioni (s-l140 ... s-l1600) con lo stesso
// identificativo: per gli hash basta la versione da 500 px.
export function normalizeImageUrl(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\//i.test(s)) return s;
  if (/ebayimg\.com\/images\/g\//i.test(s)) return s.replace(/\/s-l\d+\.(jpg|jpeg|webp|png)(\?.*)?$/i, '/s-l500.jpg');
  return s;
}

// Identità di una foto, indipendente dalla dimensione richiesta.
export function photoKey(p) {
  if (!p) return '';
  if (p.url) {
    const s = String(p.url);
    let m = s.match(/ebayimg\.com\/images\/g\/([^/]+)\//i);
    if (m) return `ebay:${m[1]}`;
    m = s.match(/vinted\.net\/t\/([^/]+)\//i);
    if (m) return `vinted:${m[1]}`;
    return s.split('?')[0];
  }
  return p.name ? `file:${String(p.name).toLowerCase()}` : '';
}

export const isImageUrl = (s) => /^https?:\/\/\S+$/i.test(String(s || '').trim());
