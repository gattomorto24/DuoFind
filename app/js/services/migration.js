import * as repo from '../db/repo.js';
import { parseSellerInput, sellerFromStoreHtml, storeCategoriesFromHtml, storeFromSellerHtml } from '../import/ebay-seller.js';
import { request as extensionRequest } from './extension-client.js';
import { challengeOf } from './listing-status.js';
import { profilesOf, readEbayProfile, syncProfiles } from './profile-sync.js';
import { compareForBatch, importBatchPage } from './vinted-batch.js';
import { isClosed, KEY_PREFIX } from './vinted-package.js';
import { pageDelay } from '../engine/defaults.js';
import { ACCOUNT_STOP, clearReading, savedReading, saveReading, SHORT_KEEP_MS } from './ebay-reading.js';
import '../../../cronobridge/autopilot-core.js';

export const SHOP_CATALOG = 'migrationEbayStore';
const core = globalThis.CronoBridgeAutopilotCore;
const comparisonTitle = (title) => core.normalize(core.vintedTitle(title, { plain: true }));

export async function discoverStore(settings, input, request = extensionRequest) {
  const parsed = input ? parseSellerInput(input) : profilesOf(settings).ebay[0];
  if (!parsed || parsed.error) throw new Error(parsed?.error || 'Inserisci il link alla vetrina del tuo negozio eBay.');
  const read = async (target) => {
    const r = await request('sellerPage', { ...target, domain: parsed.domain, asHtml: true }, 180000);
    if (r.account) throw new Error(`Lettura eBay interrotta: ${ACCOUNT_STOP}`);
    const problem = challengeOf(r.status, r.html || '', r.finalUrl || '');
    if (problem || r.status !== 200 || !r.html) throw new Error(`Lettura eBay interrotta. ${problem || 'Controlla il link del negozio e riprova.'}`);
    return r.html;
  };
  let store = parsed.store;
  if (!store) {
    const publicPage = await read({ user: parsed.user, page: 1 });
    store = storeFromSellerHtml(publicPage, parsed.domain) || parsed.user.replace(/[^a-z0-9]/gi, '').toLowerCase();
  }
  if (!store) throw new Error('Dalla pagina del venditore non trovo il negozio. Incolla il link alla vetrina eBay.');
  const html = await read({ store });
  const user = sellerFromStoreHtml(html, store);
  if (!user || (parsed.user && parsed.user.toLowerCase() !== user.toLowerCase())) {
    throw new Error('Non riesco a collegare la vetrina al venditore eBay configurato.');
  }
  const categories = storeCategoriesFromHtml(html, store, parsed.domain);
  if (!categories.length) throw new Error('La vetrina eBay non ha restituito le categorie. Riprova con il link al negozio.');
  const previous = await repo.getMeta(SHOP_CATALOG);
  const sameStore = previous?.store === store && previous.domain === parsed.domain && previous.user === user;
  const catalog = { store, user, domain: parsed.domain, categories, snapshots: sameStore ? previous.snapshots : {} };
  await repo.setMeta(SHOP_CATALOG, catalog);
  return catalog;
}

/**
 * Un errore a metà della lettura lascia in uso l'ultima categoria completa; gli
 * annunci delle pagine già lette restano in archivio e la volta dopo si riparte da lì.
 */
export async function refreshMigrationCategory(catalog, category, {
  settings, onProgress = () => {}, ctl = {}, request = extensionRequest, sleep, match
} = {}) {
  const key = `categoria:${catalog.domain}:${catalog.store}:${category.id}`;
  const resume = await savedReading(key, { keepMs: SHORT_KEEP_MS });
  const startedAt = resume?.startedAt || new Date().toISOString();
  const report = await readEbayProfile(catalog, {
    request, sleep, ctl, onProgress, resume,
    onSaved: (point) => saveReading(key, { ...point, startedAt, retryAt: null }),
    onItems: (items) => importBatchPage(items, { label: category.label, id: '' }),
    delayMs: pageDelay(settings, 'ebay'), storeCategory: { store: catalog.store, id: category.id }
  });
  if (ctl.stopped) return { compared: false };
  if (report.complete) await clearReading(key);
  if (!report.complete || (report.total != null && report.items.length < report.total)) {
    throw new Error(report.error || 'eBay ha restituito un elenco incompleto. Mantengo l’ultima lettura completa della categoria.');
  }
  const latest = await repo.getMeta(SHOP_CATALOG);
  if (latest?.store !== catalog.store || latest.domain !== catalog.domain) throw new Error('Il negozio selezionato è cambiato durante la lettura.');
  const ids = await importBatchPage(report.items, { label: category.label, id: '' });
  if (ids.length !== report.items.length) throw new Error('Non tutti gli annunci della categoria sono leggibili.');
  const snapshot = { ids, at: new Date().toISOString() };
  await repo.setMeta(SHOP_CATALOG, { ...latest, snapshots: { ...latest.snapshots, [category.id]: snapshot } });
  if (ctl.stopped) return { compared: false };
  if (!profilesOf(settings).vinted.length) throw new Error('Collega il profilo Vinted per confrontare la categoria appena letta.');
  const vinted = await syncProfiles({ settings, platforms: ['vinted'], request, sleep, ctl, onProgress: p => onProgress(p.phase) });
  if (ctl.stopped) return { compared: false };
  if (!vinted.platforms.vinted?.complete) throw new Error(vinted.stops.vinted || 'La lettura di Vinted è incompleta. Aggiorna di nuovo prima di preparare il lotto.');
  onProgress('Confronto gli annunci e aggiorno la coda della categoria…');
  await compareForBatch(settings, { match });
  const after = await repo.getMeta(SHOP_CATALOG);
  await repo.setMeta(SHOP_CATALOG, { ...after, snapshots: { ...after.snapshots, [category.id]: { ...snapshot, comparedAt: vinted.at } } });
  return { compared: true };
}

/**
 * Annuncio da non portare mai su Vinted (o da rimetterci). Il segno resta
 * sull'annuncio: gli aggiornamenti da eBay non lo cancellano.
 */
export async function setVintedExcluded(listing, excluded) {
  const vintedExcluded = excluded ? new Date().toISOString() : null;
  await repo.patchListings([[listing.id, { vintedExcluded }]]);
  listing.vintedExcluded = vintedExcluded;
}

export function migrationIndex(listings, view, queue = {}) {
  const targets = new Set(listings.filter(l => l.platform === 'vinted' && !isClosed(l)).map(l => comparisonTitle(l.title)).filter(Boolean));
  const historical = new Set(queue.history || []);
  const pendingErrors = new Set(queue.failedKeys || []);
  return (listing) => {
    if (!listing || isClosed(listing) || listing.availability?.state === 'outofstock') return 'unavailable';
    const key = `${KEY_PREFIX}${listing.id}`;
    const status = queue.keys?.[key];
    if (status === 'published' || historical.has(listing.id) || view.matchOf?.has(listing.id)) return 'done';
    if (listing.vintedExcluded) return 'excluded';
    if (pendingErrors.has(key) || status === 'skipped' || view.reviewOf?.has(listing.id) || targets.has(comparisonTitle(listing.title))) return 'review';
    return status === 'pending' ? 'queued' : 'todo';
  };
}

/** Solo coppie collegate. Una sparizione dal profilo non è una vendita confermata. */
export function crossPlatformSales(listingsById, matches) {
  const seen = new Set();
  const rows = [];
  for (const match of matches) {
    const first = listingsById.get(match.aId);
    const second = listingsById.get(match.bId);
    if (!first || !second || first.platform === second.platform) continue;
    for (const [source, other] of [[first, second], [second, first]]) {
      const state = source.availability?.state;
      if (!['sold', 'missing'].includes(state) || !['active', 'reserved'].includes(other.availability?.state) || seen.has(other.id)) continue;
      seen.add(other.id);
      rows.push({ source, other, confirmed: state === 'sold', pairConfirmed: match.status === 'confirmed' });
    }
  }
  return rows.sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || String(b.source.availability?.checkedAt || '').localeCompare(String(a.source.availability?.checkedAt || '')));
}
