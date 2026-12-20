// Campi di un annuncio e associazione automatica delle colonne dei file importati.
// Gli alias coprono le intestazioni dei report eBay (inglese e italiano),
// i modelli di caricamento eBay, nomi comuni in italiano/inglese e i nostri export.

import { parsePrice } from '../engine/price.js';

export const FIELDS = [
  { key: 'title', label: 'Titolo', required: true, aliases: ['title', 'titolo', 'titolo oggetto', 'titolo annuncio', 'titolo inserzione', 'item title', 'listing title', 'nome', 'name', 'nome articolo', 'product name', 'oggetto', 'articolo'] },
  { key: 'price', label: 'Prezzo', aliases: ['price', 'prezzo', 'current price', 'prezzo corrente', 'prezzo attuale', 'start price', 'prezzo di partenza', 'prezzo iniziale', 'buy it now price', 'auction buy it now price', 'prezzo compralo subito', 'prezzo compralo subito asta', 'importo', 'amount', 'prezzo (eur)', 'prezzo €', 'price eur', 'listing price', 'sale price', 'prezzo di vendita', 'item price'] },
  { key: 'currency', label: 'Valuta', aliases: ['currency', 'valuta', 'moneta', 'divisa', 'price currency'] },
  { key: 'description', label: 'Descrizione', aliases: ['description', 'descrizione', 'descrizione oggetto', 'item description', 'dettagli', 'testo', 'body'] },
  { key: 'url', label: 'Link annuncio', aliases: ['url', 'link', 'listing url', 'item url', 'url annuncio', 'link annuncio', 'url oggetto', 'indirizzo', 'permalink', 'view item url', 'item link'] },
  { key: 'images', label: 'Foto (URL o nomi file)', aliases: ['images', 'image', 'immagini', 'immagine', 'foto', 'photos', 'photo', 'pictures', 'picture', 'picurl', 'pic url', 'item photo url', 'image url', 'image urls', 'url immagine', 'url immagini', 'url foto', 'gallery url', 'picture url', 'photo urls', 'file foto'] },
  { key: 'publishedAt', label: 'Data di pubblicazione', aliases: ['start date', 'data di inizio', 'data inizio', 'data di pubblicazione', 'data pubblicazione', 'published', 'published at', 'publication date', 'listed', 'listed at', 'listing date', 'created', 'created at', 'created_at', 'data creazione', 'date', 'data', 'caricato', 'uploaded'] },
  { key: 'externalId', label: 'ID annuncio', aliases: ['item number', 'item id', 'itemid', 'numero oggetto', 'numero dell oggetto', 'n oggetto', 'id oggetto', 'listing id', 'id annuncio', 'id inserzione', 'codice annuncio', 'id', 'item_id', 'listing_id', 'ebay item number'] },
  { key: 'platform', label: 'Piattaforma', aliases: ['platform', 'piattaforma', 'marketplace', 'canale', 'channel', 'sito vendita'] },
  { key: 'brand', label: 'Marca', aliases: ['brand', 'marca', 'marchio', 'c:brand', 'c:marca', 'designer'] },
  { key: 'size', label: 'Taglia', aliases: ['size', 'taglia', 'misura', 'c:size', 'c:taglia', 'numero di scarpa eu', 'us shoe size', 'eu shoe size', 'shoe size'] },
  { key: 'color', label: 'Colore', aliases: ['color', 'colour', 'colore', 'c:color', 'c:colore'] },
  { key: 'condition', label: 'Condizione', aliases: ['condition', 'condizione', 'condizioni', 'stato', 'stato oggetto', 'condition id', 'item condition'] },
  { key: 'category', label: 'Categoria', aliases: ['category', 'categoria', 'ebay category 1 name', 'nome categoria 1 di ebay', 'categoria ebay', 'catalogo', 'category name'] },
  { key: 'sku', label: 'Codice interno (SKU)', aliases: ['custom label (sku)', 'custom label', 'sku', 'etichetta personalizzata (sku)', 'etichetta personalizzata', 'codice', 'codice articolo'] },
  { key: 'quantity', label: 'Quantità', aliases: ['available quantity', 'quantita disponibile', 'quantity', 'quantita', 'qty'] },
  { key: 'isbn', label: 'ISBN del libro', aliases: ['isbn', 'isbn-10', 'isbn-13', 'isbn 10', 'isbn 13', 'c:isbn', 'codice isbn'] },
];

export const FIELD_KEYS = FIELDS.map((f) => f.key);

export const normHeader = (h) => String(h ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[_\-./]+/g, ' ').replace(/[^a-z0-9:()€ ]/g, '').replace(/\s+/g, ' ').trim();

const ALIAS_INDEX = new Map();
for (const f of FIELDS) for (const a of f.aliases) ALIAS_INDEX.set(normHeader(a), f.key);

export const isKnownHeader = (h) => ALIAS_INDEX.has(normHeader(h));

// Analizza i valori di una colonna per indovinarne il significato.
function sniff(values) {
  const v = values.filter((x) => x && String(x).trim()).slice(0, 40).map(String);
  if (!v.length) return {};
  const share = (re) => v.filter((x) => re.test(x)).length / v.length;
  return {
    listingUrl: share(/https?:\/\/[^\s]*(ebay\.[a-z.]+\/itm\/|vinted\.[a-z.]+\/items\/)/i),
    imageUrl: share(/(https?:\/\/\S+\.(jpe?g|png|webp|gif)(\?\S*)?(\s|$|[|,;]))|ebayimg\.com|vinted\.net|\.(jpe?g|png|webp)$/i),
    price: share(/^\s*(€|eur|us\s?\$|\$|£)?\s*\d{1,6}([.,]\d{3})*([.,]\d{1,2})?\s*(€|eur)?\s*$/i),
    date: share(/^\d{4}-\d{2}-\d{2}|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|^[a-z]{3}-\d{2}-\d{2}/i),
    ebayId: share(/^\d{12}$/),
    longText: v.filter((x) => x.length > 80).length / v.length,
    platform: share(/^(ebay|vinted)$/i),
  };
}

/**
 * Propone un'associazione campo -> colonna. Prima gli alias esatti, poi le
 * corrispondenze parziali, infine il contenuto delle colonne.
 * @returns {Object<string, string|null>}
 */
export function autoMap(headers, records = []) {
  const map = Object.fromEntries(FIELD_KEYS.map((k) => [k, null]));
  const used = new Set();
  const take = (key, h) => { if (!map[key] && h && !used.has(h)) { map[key] = h; used.add(h); } };
  // 1) alias esatti, nell'ordine di priorità degli alias
  for (const f of FIELDS) {
    for (const a of f.aliases) {
      const h = headers.find((x) => normHeader(x) === normHeader(a));
      if (h) { take(f.key, h); break; }
    }
  }
  // 2) contenimento (es. "Prezzo di vendita (€)")
  for (const f of FIELDS) {
    if (map[f.key]) continue;
    const h = headers.find((x) => !used.has(x) && f.aliases.some((a) => a.length >= 4 && normHeader(x).includes(normHeader(a))));
    if (h) take(f.key, h);
  }
  // 3) contenuto
  if (records.length) {
    const stats = Object.fromEntries(headers.filter((h) => !used.has(h)).map((h) => [h, sniff(records.map((r) => r[h]))]));
    const pick = (key, metric, min) => {
      if (map[key]) return;
      const best = Object.entries(stats).filter(([h]) => !used.has(h)).sort((a, b) => (b[1][metric] || 0) - (a[1][metric] || 0))[0];
      if (best && (best[1][metric] || 0) >= min) take(key, best[0]);
    };
    pick('url', 'listingUrl', 0.5);
    pick('images', 'imageUrl', 0.5);
    pick('externalId', 'ebayId', 0.8);
    pick('platform', 'platform', 0.8);
    pick('price', 'price', 0.8);
    pick('publishedAt', 'date', 0.8);
    pick('description', 'longText', 0.5);
  }
  return map;
}

// Firma delle intestazioni: serve a ricordare le associazioni corrette a mano.
export const headerSignature = (headers) => headers.map(normHeader).sort().join('|');

export { parsePrice };
