// Quello che il sito deve sapere per far scegliere: titolo, prezzo, categoria,
// una miniatura (l'indirizzo pubblico di eBay, non la foto). Niente descrizioni.
import { migrationIndex, SHOP_CATALOG } from '../../app/js/services/migration.js';
import { SOURCE_CATEGORIES } from '../../app/js/services/vinted-batch.js';
import { ownMatches } from '../../app/js/services/accounts.js';
import { smallPhoto } from './jobs.js';
import '../../cronobridge/autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;
export const MAX_ITEMS = 5000;
export { SHOP_CATALOG };

/** Le coppie già abbinate (certe o probabili) e quelle dubbie. */
export function matchView(matches, settings) {
  const view = { matchOf: new Map(), reviewOf: new Map() };
  const { possible = 60, probable = 80 } = settings?.thresholds || {};
  for (const m of matches) {
    if (m.status === 'rejected' || (m.status !== 'confirmed' && m.score < possible)) continue;
    const to = m.status === 'confirmed' || m.score >= probable ? view.matchOf : view.reviewOf;
    to.set(m.aId, m); to.set(m.bId, m);
  }
  return view;
}

/** Categorie del negozio, i figli sotto il padre, con la profondità. */
function storeTree(list = []) {
  const kids = new Map();
  const ids = new Set(list.map((c) => c.id));
  for (const c of list) { const p = ids.has(c.parentId) ? c.parentId : ''; if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c); }
  const walk = (parent, depth) => (depth > 5 ? [] : (kids.get(parent) || []).flatMap((c) => [{ id: String(c.id), label: String(c.label).slice(0, 120), depth }, ...walk(c.id, depth + 1)]));
  return walk('', 0);
}

/** Le categorie del negozio che contengono ciascun annuncio, dalle letture complete già fatte. */
export function storeIndex(shop) {
  const of = new Map();
  for (const [id, snap] of Object.entries(shop?.snapshots || {})) for (const listing of snap.ids || []) { if (!of.has(listing)) of.set(listing, []); of.get(listing).push(id); }
  return of;
}

/** @returns {{items: object[], meta: object}} */
export function buildCatalog({ listings, matches, settings, queue, shop, options, vintedCatalog = [] }) {
  const stateOf = migrationIndex(listings, matchView(ownMatches(matches, listings), settings), queue);
  const stores = storeIndex(shop);
  const items = []; const tally = {};
  for (const l of listings) {
    if (l.platform !== 'ebay' || !l.title) continue;
    const state = stateOf(l);
    tally[state] = (tally[state] || 0) + 1;
    if (!['todo', 'queued', 'review'].includes(state)) continue;
    items.push({
      item_key: l.id, title: String(l.title).slice(0, 200), price_cents: Number.isInteger(l.price) && l.price >= 0 ? l.price : null, category: l.category ? String(l.category).slice(0, 200) : null,
      store_categories: (stores.get(l.id) || []).slice(0, 20), image_url: smallPhoto(l.photos?.find((p) => p.url)?.url), source_url: l.url || null, state,
    });
  }
  items.sort((a, b) => a.title.localeCompare(b.title));
  const kept = items.slice(0, MAX_ITEMS);
  const categories = {};
  for (const it of kept) if (it.category) categories[it.category] = (categories[it.category] || 0) + 1;
  return {
    items: kept,
    meta: {
      counts: { ...tally, sent: kept.length, cut: items.length - kept.length },
      categories: Object.entries(categories).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 200),
      ebay_categories: SOURCE_CATEGORIES,
      store: shop ? { name: shop.store, categories: storeTree(shop.categories).filter((c) => shop.snapshots?.[c.id]).map((c) => ({ ...c, count: shop.snapshots[c.id].ids.length })) } : null,
      vinted_categories: vintedCatalog.slice(0, 4000),
      conditions: core.CONDITIONS, parcels: core.PARCELS, photo_max: core.PHOTO_MAX, photo_min: core.PHOTO_MIN, attempts: core.ATTEMPTS, price_rounds: core.PRICE_ROUNDS,
      // Le scelte di Duo AI su questo computer: il sito parte da qui.
      defaults: Object.fromEntries(['mode', 'limit', 'pauseSec', 'parcel', 'defaultCondition', 'forceCondition', 'category', 'categoryAuto', 'skipCategories', 'brand', 'brandFromTitle', 'priceRule', 'pricePercent', 'priceRound', 'minPrice', 'descriptionMode', 'descriptionSuffix', 'textCase', 'maxPhotos', 'minPhotos', 'attempts'].map((k) => [k, options[k]])),
    },
  };
}

/** Gli annunci che corrispondono ai filtri scelti sul sito (stesse regole del sito). */
export function filterListings({ listings, matches, settings, queue, shop }, source) {
  const stateOf = migrationIndex(listings, matchView(ownMatches(matches, listings), settings), queue);
  const stores = source.store_category ? storeIndex(shop) : null;
  const words = core.normalize(source.text || '').split(' ').filter(Boolean);
  return listings.filter((l) => {
    if (l.platform !== 'ebay' || !l.title || !['todo', 'queued'].includes(stateOf(l))) return false;
    if (source.category && l.category !== source.category) return false;
    if (stores && !(stores.get(l.id) || []).includes(source.store_category)) return false;
    if (source.price_min != null && !(l.price >= source.price_min)) return false;
    if (source.price_max != null && !(l.price <= source.price_max)) return false;
    const title = ` ${core.normalize(l.title)}`;
    return words.every((w) => title.includes(` ${w}`));
  }).map((l) => l.id);
}
