// Pacchetto Vinted: gli annunci che hai su eBay ma non su Vinted, pronti per
// CronoBridge (lo strumento di DuoFind che compila il modulo "Vendi" di
// Vinted: la pubblicazione la confermi sempre tu).
// Titolo, descrizione, prezzo e foto vengono dall'annuncio eBay.
// Nessuna dipendenza dal DOM: lo usa anche il service worker.

import { FINAL_STATES } from './listing-status.js';
import { isOther } from './accounts.js';
import { toCsv } from '../import/csv.js';
import { writeZipAsync } from '../lib/zip.js';
import { repairStoredDescription, listingDescription, descriptionWithNote } from '../import/ebay-page.js';
import '../../../cronobridge/autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;

/** Vinted accetta fino a 20 foto per annuncio (eBay 24). */
export const VINTED_PHOTO_LIMIT = 20;
export const KEY_PREFIX = 'duofind:';
export const PACKAGE_SIZES = [10, 20, 50, 100];
/** Solo foto di eBay: il pacchetto prende le foto dall'annuncio eBay. */
export const EBAY_PHOTO = /^https:\/\/[a-z0-9.-]*ebayimg\.com\//i;

/** Versione grande (1600 px) di una foto eBay. */
export function bigPhotoUrl(url) {
  const s = String(url || '').trim();
  if (/ebayimg\.com\/images\/g\//i.test(s)) return s.replace(/\/s-l\d+\.(jpg|jpeg|webp|png)(\?.*)?$/i, '/s-l1600.jpg');
  return s;
}

/** Prezzo in centesimi -> testo come lo usa CronoBridge ("12.5"). */
export function priceText(cents) {
  if (!Number.isInteger(cents) || cents <= 0) return '';
  const v = Math.round(cents) / 100;
  return Number.isInteger(v) ? String(v) : String(v).replace(/(\.\d)0$/, '$1');
}

/** Prezzo "adattato" di CronoBridge per Vinted: +10% arrotondato a multipli di 5 €. */
export function calibratedPrice(text) {
  const v = Number.parseFloat(String(text || '').replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return '';
  return String(Math.max(5, Math.round((v * 1.1) / 5) * 5));
}

const ebayUrl = (l) => l.url || (l.externalId ? `https://www.ebay.it/itm/${l.externalId}` : '');

/** Foto dell'annuncio eBay per Vinted (al massimo 20, nella versione grande). */
export function packagePhotos(l) {
  const out = [];
  for (const p of l.photos || []) {
    if (!p?.url || !EBAY_PHOTO.test(p.url)) continue;
    const u = bigPhotoUrl(p.url);
    if (!out.includes(u)) out.push(u);
    if (out.length >= VINTED_PHOTO_LIMIT) break;
  }
  return out;
}

/** Voce della coda di CronoBridge per un annuncio eBay di DuoFind. */
export function queueItemFromListing(l, now = new Date().toISOString()) {
  const price = priceText(l.price);
  const title = core.listingTitle(l.title) || String(l.title || '').slice(0, 100);
  // Solo spedizione e pagamenti: al posto della descrizione va il titolo,
  // con sotto la nota del venditore sulle condizioni, se c'è.
  const description = descriptionWithNote(listingDescription(l.description, title), title, l.sellerNote);
  return {
    key: `${KEY_PREFIX}${l.id}`,
    itemId: l.externalId || '',
    itemNumber: l.externalId || '',
    ebayUrl: ebayUrl(l),
    itemUrl: ebayUrl(l),
    title,
    description: description.slice(0, 10000),
    descriptionSource: description ? 'duofind' : '',
    originalPrice: price,
    calibratedPrice: calibratedPrice(price),
    price,
    priceMode: 'original',
    sourceCondition: l.condition || '',
    sourceCategory: l.category || '',
    ...(l.ebayCategoryIds?.includes('267') ? { bookSource: true } : {}),
    isbn: l.isbn || '',
    brand: l.brand || '',
    size: l.size || '',
    color: l.color || '',
    imageUrls: packagePhotos(l),
    archiveImageKeys: [],
    status: 'pending',
    source: 'duofind',
    duofindId: l.id,
    addedAt: now,
  };
}

/** Annuncio non più in vendita (venduto, terminato, rimosso) o di un altro account. */
export const isClosed = (l) => FINAL_STATES.has(l.availability?.state) || isOther(l) || l.availability?.state === 'missing';

/**
 * Annunci che si possono proporre per Vinted: eBay, non abbinati a un annuncio
 * Vinted (né certo né probabile), ancora in vendita, con un titolo.
 * @param {object[]} listings
 * @param {{matchOf: Map, reviewOf: Map}} view
 * @param {Set<string>} [inQueue] chiavi già nella coda di CronoBridge
 */
export function packageCandidates(listings, view, inQueue = new Set()) {
  return listings.filter((l) => l.platform === 'ebay' && l.title
    && !view.matchOf?.has(l.id) && !view.reviewOf?.has(l.id)
    && !l.vintedExcluded && !isClosed(l) && !inQueue.has(`${KEY_PREFIX}${l.id}`));
}

// Prima della 2.6.1 dalla pagina si leggevano solo le foto dei dati
// strutturati di eBay (al massimo cinque) o le prime dodici della galleria:
// chi ne ha proprio cinque o dodici può averne altre, e si riguarda una volta.
// Dalla 2.7.3 l'elenco del profilo ne dà fino a quattro: chi ne ha quattro può
// averne altre, che si leggono prima di preparare l'annuncio per Vinted.
export function maybeCutPhotos(l) {
  const photos = (l.photos || []).filter((p) => p.url).length;
  return l.platform === 'ebay' && (photos === 5 || photos === 12 || (photos === 4 && Boolean(l.photosFromList))) && !l.galleryReadAt && !l.photos.some((p) => p.name);
}

/** Mancano descrizione o foto: prima di prepararlo conviene aprire la pagina eBay. */
export function needsEnrichment(l, { readIsbn = true } = {}) {
  if (l.platform !== 'ebay' || !l.externalId) return false;
  const photos = (l.photos || []).filter((p) => p.url).length;
  const bookWithoutIsbn = /\b(libri?|books?)\b/i.test(l.category || '') && !l.isbn && !l.isbnCheckedAt;
  return !repairStoredDescription(l.description) || (photos < 2 && !l.photosCheckedAt) || maybeCutPhotos(l) || (readIsbn && bookWithoutIsbn);
}

/**
 * Unisce i nuovi annunci alla coda di CronoBridge.
 *  - annuncio già in coda e non ancora pubblicato: dati aggiornati, stato invariato;
 *  - già pubblicato o saltato: lasciato com'è (non si ripropone);
 *  - nuovo: aggiunto in fondo;
 *  - `photosOnly`: solo le foto che mancavano a un annuncio in attesa.
 * @returns {{queue: object[], cursor: number, added: number, updated: number, kept: number}}
 */
export function mergeQueue(queue = [], items = [], cursor = 0) {
  const out = Array.isArray(queue) ? queue.map((q) => ({ ...q })) : [];
  const index = new Map(out.map((q, i) => [q.key, i]));
  let added = 0; let updated = 0; let kept = 0;
  for (const it of items) {
    if (!it?.key) continue;
    const i = index.get(it.key);
    if (it.photosOnly) {
      const q = out[i];
      if (q?.status === 'pending' && !q.archiveImageKeys?.length && it.imageUrls.length > (q.imageUrls || []).length) { q.imageUrls = it.imageUrls; updated++; }
      continue;
    }
    if (i === undefined) { index.set(it.key, out.length); out.push(it); added++; continue; }
    if (out[i].status === 'pending') {
      const { status, addedAt, ...data } = it;
      out[i] = { ...out[i], ...data };
      updated++;
    } else kept++;
  }
  let next = Number.isInteger(cursor) && out[cursor]?.status === 'pending' ? cursor : out.findIndex((q) => q.status === 'pending');
  if (next < 0) next = 0;
  return { queue: out, cursor: next, added, updated, kept };
}

/** Riepilogo della coda per l'interfaccia di DuoFind. */
export function queueSummary(queue = [], held = new Set()) {
  const s = { total: 0, pending: 0, ready: 0, attention: 0, published: 0, skipped: 0, keys: {}, readyKeys: [], failedKeys: [] };
  for (const q of Array.isArray(queue) ? queue : []) {
    s.total++;
    if (q.status === 'published') s.published++;
    else if (q.status === 'skipped') s.skipped++;
    else s.pending++;
    if (q.status === 'pending') {
      if (q.autoError || held.has(q.key)) s.attention++;
      else { s.ready++; s.readyKeys.push(q.key); }
    }
    if (String(q.key || '').startsWith(KEY_PREFIX)) s.keys[q.key] = q.status || 'pending';
    if (q.status === 'pending' && (q.autoError || held.has(q.key))) s.failedKeys.push(q.key);
  }
  return s;
}

// ---------------------------------------------------------------- File ZIP

const safeName = (v) => String(v || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9._ -]+/gi, ' ')
  .replace(/\s+/g, ' ').trim().replace(/[ .]+$/g, '').slice(0, 80) || 'annuncio';
const extOf = (type, url) => (/png/i.test(type) ? 'png' : /webp/i.test(type) ? 'webp' : /gif/i.test(type) ? 'gif' : /\.png(\?|$)/i.test(url) ? 'png' : 'jpg');

/**
 * Pacchetto ZIP nello stesso formato di CronoBridge ("Esporta raccolta"), che
 * si può ricaricare nella sua coda: un CSV con i dati e una cartella di foto
 * per annuncio, più una scheda di testo leggibile.
 * @param {object[]} items voci della coda (queueItemFromListing)
 * @param {{fetchBlob: (url: string) => Promise<Blob>, onProgress?: Function, ctl?: {stopped?: boolean}}} opts
 * @returns {Promise<{blob: Blob, photos: number, failed: number}>}
 */
export async function buildPackageZip(items, { fetchBlob, onProgress = () => {}, ctl = {} }) {
  const files = [];
  const used = new Map();
  const rows = [['Item number', 'Title', 'Description', 'Start price', 'Condition', 'eBay category 1 name', 'Item URL', 'Picture URL', 'Picture Files']];
  const total = items.reduce((s, it) => s + (it.imageUrls || []).length, 0);
  let done = 0; let photos = 0; let failed = 0;
  for (const it of items) {
    if (ctl.stopped) break;
    const base = safeName(it.title || it.itemId);
    const n = (used.get(base) || 0) + 1;
    used.set(base, n);
    const folder = n === 1 ? base : `${base}_${n}`;
    const paths = [];
    for (const [i, url] of (it.imageUrls || []).entries()) {
      if (ctl.stopped) break;
      try {
        const blob = await fetchBlob(url);
        const path = `foto/${folder}/${String(i + 1).padStart(2, '0')}.${extOf(blob.type, url)}`;
        files.push({ name: path, data: blob });
        paths.push(path);
        photos++;
      } catch { failed++; }
      done++;
      onProgress({ done, total });
    }
    files.push({ name: `foto/${folder}/info-annuncio.txt`, data: ['TITOLO', it.title || '', '', 'PREZZO', it.price ? `${it.price} EUR` : '', '', 'DESCRIZIONE', it.description || '', '', 'ANNUNCIO EBAY', it.ebayUrl || ''].join('\n') });
    rows.push([it.itemId, it.title, it.description, it.price, it.sourceCondition, it.sourceCategory, it.ebayUrl, (it.imageUrls || []).join('|'), paths.join('|')]);
  }
  files.unshift({ name: 'duofind-pacchetto-vinted.csv', data: toCsv(rows, ',') });
  return { blob: await writeZipAsync(files), photos, failed };
}
