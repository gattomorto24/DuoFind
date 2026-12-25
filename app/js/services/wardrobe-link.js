// Collegamento fra i dati di DuoFind e quelli di CronoBridge.
//
//  - L'«armadio» di CronoBridge (I miei annunci Vinted, chiave
//    cronoBridgeVintedSorterListings) viene riempito con gli annunci Vinted
//    che DuoFind conosce; le scelte fatte nell'armadio (stato locale,
//    categoria) restano.
//  - Gli annunci che CronoBridge ha letto dal tuo armadio e che DuoFind non
//    conosce ancora entrano in DuoFind.
//  - Un annuncio eBay pubblicato su Vinted con CronoBridge viene collegato al
//    suo annuncio Vinted in DuoFind (coppia confermata).
//
// Funzioni pure: le usa il service worker dell'estensione.

export const SORTER_KEY = 'cronoBridgeVintedSorterListings';
export const SORTER_META_KEY = 'cronoBridgeVintedSorterMeta';
export const PROFILE_KEY = 'cronoBridgeVintedProfileUrl';
export const ARCHIVE_KEY = 'cronoBridgeArchiveItems';

// Annunci che non sono più in vendita: escono dall'armadio.
const GONE = new Set(['sold', 'ended', 'removed']);
const VINTED_PHOTO = /^https:\/\/[^/]*\.?vinted\.(net|com|it)\//i;
const ITEM_URL = /^https:\/\/(?:www\.)?(vinted\.[a-z.]+)\/items\/(\d+)/i;

const euro = (cents) => (Number.isFinite(cents) && cents > 0 ? `${(cents / 100).toFixed(2).replace('.', ',')} €` : '');

/** ID Vinted di un record dell'armadio, oppure ''. */
export function sorterItemId(rec) {
  if (!rec || typeof rec !== 'object') return '';
  if (/^\d+$/.test(String(rec.itemId || ''))) return String(rec.itemId);
  const m = ITEM_URL.exec(String(rec.itemUrl || '')) || /^url:https:\/\/[^/]+\/items\/(\d+)/.exec(String(rec.id || ''));
  return m ? m[m.length - 1] : '';
}

function itemUrlOf(listing) {
  const m = ITEM_URL.exec(String(listing.url || ''));
  return `https://www.${m ? m[1] : 'vinted.it'}/items/${listing.externalId}`;
}

/** Record dell'armadio per un annuncio Vinted di DuoFind (old = record già presente). */
export function sorterRecordFromListing(listing, old = null, now = new Date().toISOString()) {
  const itemUrl = itemUrlOf(listing);
  const photos = (listing.photos || []).map((p) => p?.url).filter((u) => typeof u === 'string' && VINTED_PHOTO.test(u)).slice(0, 20);
  const meta = Object.fromEntries([
    ['Marca', listing.brand], ['Taglia', listing.size], ['Colore', listing.color], ['Condizioni', listing.condition], ['Categoria', listing.category],
  ].filter(([, v]) => v));
  const base = old && typeof old === 'object' ? old : {};
  return {
    ...base,
    id: base.id || `url:${itemUrl}`,
    itemId: String(listing.externalId),
    itemUrl,
    title: listing.title || base.title || '',
    description: listing.description || base.description || '',
    price: euro(listing.price) || base.price || '',
    priceValue: Number.isFinite(listing.price) && listing.price > 0 ? listing.price / 100 : (base.priceValue || 0),
    imageUrl: photos[0] || base.imageUrl || '',
    photoUrls: photos.length ? photos : (base.photoUrls || []),
    vintedPhotoUrls: photos.length ? photos : (base.vintedPhotoUrls || []),
    vintedMetadata: { ...(base.vintedMetadata || {}), ...meta },
    metadataText: Object.entries({ ...(base.vintedMetadata || {}), ...meta }).map(([k, v]) => `${k}: ${v}`).join('\n'),
    categoryPath: Array.isArray(base.categoryPath) && base.categoryPath.length ? base.categoryPath
      : (listing.category ? String(listing.category).split(/\s*[>/]\s*/).filter(Boolean) : []),
    localStatus: base.localStatus || 'active',
    duofindId: listing.id,
    addedAt: base.addedAt || now,
    lastSeenAt: now,
  };
}

/**
 * Aggiorna l'armadio con gli annunci Vinted di DuoFind.
 * Restano: i record che DuoFind non conosce e le scelte fatte nell'armadio.
 * Escono: gli annunci che DuoFind sa venduti o rimossi, e quelli (ID in
 * `forgotten`) che DuoFind conosceva e ha eliminato.
 */
export function mergeWardrobe(sorter, listings, now = new Date().toISOString(), forgotten = new Set()) {
  const list = Array.isArray(sorter) ? sorter.filter((r) => r && typeof r === 'object') : [];
  const vinted = (listings || []).filter((l) => l?.platform === 'vinted' && /^\d+$/.test(String(l.externalId || '')));
  const byItem = new Map(vinted.map((l) => [String(l.externalId), l]));
  const out = [];
  const seen = new Set();
  let updated = 0; let removed = 0; let added = 0;
  for (const rec of list) {
    const id = sorterItemId(rec);
    const l = id ? byItem.get(id) : null;
    if (id && seen.has(id)) { removed++; continue; } // doppione
    if (id) seen.add(id);
    if (!l) {
      // DuoFind lo conosceva e l'ha tolto (venduto o chiuso): esce anche dall'armadio.
      if (id && forgotten.has(id)) { removed++; continue; }
      out.push(rec);
      continue;
    }
    if (GONE.has(l.availability?.state)) { removed++; continue; }
    const next = sorterRecordFromListing(l, rec, now);
    if (JSON.stringify({ ...next, lastSeenAt: 0 }) !== JSON.stringify({ ...rec, lastSeenAt: 0 })) updated++;
    out.push(next);
  }
  for (const l of vinted) {
    const id = String(l.externalId);
    // Quelli di un altro account non si aggiungono; chi c'è già resta.
    if (seen.has(id) || GONE.has(l.availability?.state) || l.availability?.state === 'otheraccount') continue;
    seen.add(id);
    out.push(sorterRecordFromListing(l, null, now));
    added++;
  }
  return { list: out, added, updated, removed, changed: added + updated + removed > 0 };
}

/** Riga da importare in DuoFind per un record dell'armadio che DuoFind non conosce. */
export function listingRowFromSorter(rec) {
  const externalId = sorterItemId(rec);
  if (!externalId || !rec.title) return null;
  const m = ITEM_URL.exec(String(rec.itemUrl || ''));
  const meta = rec.vintedMetadata && typeof rec.vintedMetadata === 'object' ? rec.vintedMetadata : {};
  const pick = (...keys) => keys.map((k) => meta[k]).find((v) => typeof v === 'string' && v.trim()) || '';
  const photos = (Array.isArray(rec.vintedPhotoUrls) && rec.vintedPhotoUrls.length ? rec.vintedPhotoUrls : rec.photoUrls || [])
    .filter((u) => typeof u === 'string' && VINTED_PHOTO.test(u)).slice(0, 20);
  return {
    platform: 'vinted',
    externalId,
    url: `https://www.${m ? m[1] : 'vinted.it'}/items/${externalId}`,
    title: String(rec.title).slice(0, 300),
    description: String(rec.description || '').slice(0, 20000),
    price: rec.priceValue > 0 ? String(rec.priceValue) : String(rec.price || ''),
    currency: 'EUR',
    brand: pick('Marca', 'Brand', 'brand'),
    size: pick('Taglia', 'Size', 'size'),
    color: pick('Colore', 'Color', 'color'),
    condition: pick('Condizioni', 'Condition', 'condition'),
    category: Array.isArray(rec.categoryPath) ? rec.categoryPath.join(' > ') : '',
    sku: '',
    images: photos.join('\n'),
  };
}

/**
 * Coppie eBay ↔ Vinted nate da una pubblicazione con CronoBridge: annunci in
 * archivio preparati da DuoFind (chiave duofind:<id eBay>) e pubblicati su
 * una pagina Vinted /items/<n>.
 */
export function publishedLinks(archive) {
  const out = [];
  for (const a of Array.isArray(archive) ? archive : []) {
    const key = String(a?.metadata?.key || '');
    if (!key.startsWith('duofind:ebay:')) continue;
    const m = ITEM_URL.exec(String(a.listing_url || ''));
    if (!m) continue;
    out.push({ ebayId: key.slice('duofind:'.length), vintedId: `vinted:${m[2]}` });
  }
  return out;
}

/** Primo indirizzo di profilo Vinted indicato nelle impostazioni di DuoFind. */
export function firstVintedProfile(text) {
  const m = /https:\/\/(?:www\.)?vinted\.[a-z.]+\/member\/\d+[^\s,;]*/i.exec(String(text || ''));
  return m ? m[0] : '';
}

/**
 * Profilo Vinted che CronoBridge deve aprire: quello salvato, se è ancora fra
 * i collegati (o se DuoFind non ne ha), altrimenti il primo collegato.
 */
export function profileToOpen(saved, configured) {
  const first = firstVintedProfile(configured);
  const member = /\/member\/(\d+)/.exec(String(saved || ''))?.[1];
  if (!first || (member && new RegExp(`(?:^|\\D)${member}(?:\\D|$)`).test(String(configured)))) return saved || '';
  return first;
}
