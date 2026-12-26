// Confronto con l’archivio Vinted e scansione eBay per categoria.
// Un lotto parziale non rende mancanti gli altri annunci del venditore.
import * as repo from '../db/repo.js';
import { profilesOf, readEbayProfile } from './profile-sync.js';
import { buildRecord } from '../import/records.js';
import { matchInWorker, matchInput, saveMatchResult } from './analysis.js';
import { packageCandidates, KEY_PREFIX, isClosed, maybeCutPhotos, needsEnrichment, packagePhotos, queueItemFromListing } from './vinted-package.js';
import { startStatusCheck } from './status-check.js';
import { ownMatches } from './accounts.js';
import { request as extensionRequest } from './extension-client.js';
import { pageDelay } from '../engine/defaults.js';
import { repairStoredDescription } from '../import/ebay-page.js';
import '../../../cronobridge/autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;

export const SOURCE_CATEGORIES = [
  { id: '267', label: 'Libri e riviste' },
  { id: '11450', label: 'Abbigliamento e accessori' },
  { id: '24', label: 'Porcellana e ceramica · arte e antiquariato' },
  { id: '', label: 'Tutte le categorie eBay' },
];
const normalize = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Su Vinted il titolo arriva sistemato (listingTitle): si confrontano le parole.
const titleKey = (title) => normalize(core.vintedTitle(title, { plain: true }));
const mapping = Object.fromEntries(['platform', 'externalId', 'url', 'title', 'price', 'currency', 'condition', 'images', 'category'].map((k) => [k, k]));
const checkStopped = (ctl) => { if (ctl?.stopped) throw new Error('Preparazione interrotta. Nessun nuovo lotto aggiunto alla coda.'); };

/** Un titolo identico normalizzato è un ulteriore blocco prudenziale. */
export function batchCandidates(listings, { matches = [], settings, inQueue = new Set(), ids = null } = {}) {
  const view = { matchOf: new Map(), reviewOf: new Map() };
  const possible = settings?.thresholds?.possible ?? 60;
  for (const m of ownMatches(matches, listings)) {
    if (m.status === 'rejected') continue;
    if (m.status === 'confirmed' || m.score >= possible) { view.matchOf.set(m.aId, m); view.matchOf.set(m.bId, m); }
  }
  const existingTitles = new Set(listings.filter((l) => l.platform === 'vinted' && !isClosed(l)).map((l) => titleKey(l.title)).filter(Boolean));
  const wanted = ids ? new Set(ids) : null;
  return packageCandidates(listings, view, inQueue)
    .filter((l) => (!wanted || wanted.has(l.id)) && !existingTitles.has(titleKey(l.title)));
}

export async function compareForBatch(settings, { match = matchInWorker } = {}) {
  const listings = await repo.getAllListings();
  const result = await match(await matchInput(listings, settings), settings, await repo.getAllDecisions());
  await saveMatchResult(listings, result, settings);
  return { listings, matches: result.matches };
}

export async function importBatchPage(items, category) {
  const old = new Map((await repo.getAllListings()).map((l) => [l.id, l]));
  const records = items.map((it) => {
    const b = buildRecord({ ...it, platform: 'ebay', category: category.id ? category.label : '' }, mapping, { platform: 'ebay', source: 'ebay-seller' });
    if (b.error) return null;
    const prev = old.get(b.record.id);
    if (prev) {
      delete b.record.source; delete b.record.status;
      if (prev.category) delete b.record.category;
      if ((prev.photos || []).length >= b.record.photos.length) delete b.record.photos;
    }
    return b.record;
  }).filter(Boolean);
  await repo.upsertListings(records, { source: 'ebay-seller' });
  const now = new Date().toISOString();
  await repo.setAvailability(records.map((l) => [l.id, { state: 'active', detail: 'Presente nell’elenco eBay della categoria scelta', method: 'profile', checkedAt: now }]), { notify: false });
  if (category.id) await repo.patchListings(records.map((l) => [l.id, {
    ebayCategoryIds: [...new Set([...(old.get(l.id)?.ebayCategoryIds || []), category.id])],
  }]));
  return records.map(r => r.id);
}

/**
 * Scansiona pagine eBay finché ha N articoli nuovi, escludendo anche quelli
 * già in coda/pubblicati nei giri precedenti. Riprende da dati persistenti.
 * ids limita una selezione manuale: usa esattamente gli stessi filtri.
 */
export async function collectVintedBatch({
  settings, limit = 50, category = SOURCE_CATEGORIES[0], inQueue = new Set(), ids = null,
  request, sleep, onProgress = () => {}, ctl = {}, match, scanAll = false,
} = {}) {
  limit = Number(limit);
  if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Scegli un numero intero di annunci maggiore di zero.');
  if (category.id && !/^\d{1,10}$/.test(category.id)) throw new Error('ID della categoria eBay non valido.');
  checkStopped(ctl);
  const eligible = (compared, allowed) => batchCandidates(compared.listings, { ...compared, settings, inQueue, ids: allowed }).slice(0, limit);
  if (ids) {
    onProgress({ phase: 'Confronto con gli annunci Vinted salvati' });
    const compared = await compareForBatch(settings, { match });
    checkStopped(ctl);
    return { picked: eligible(compared, ids), scanned: ids.length };
  }
  const profiles = profilesOf(settings);
  if (!profiles.ebay.length || profiles.errors.some((p) => p.platform === 'ebay')) throw new Error('Indica il tuo profilo eBay nelle Impostazioni di DuoFind.');
  const scanned = new Set();
  let picked = []; let warning = '';
  for (const who of profiles.ebay) {
    const r = await readEbayProfile(who, {
      request, sleep, ctl, categoryId: category.id, delayMs: pageDelay(settings, 'ebay'),
      onProgress: (phase) => onProgress({ phase }),
      onPage: scanAll ? null : async (items) => {
        checkStopped(ctl);
        await importBatchPage(items, category);
        for (const it of items) scanned.add(`ebay:${it.externalId}`);
        const compared = await compareForBatch(settings, { match });
        picked = eligible(compared, [...scanned]);
        onProgress({ phase: `Letti ${scanned.size} annunci eBay · ${picked.length} nuovi per il lotto di ${limit}` });
        return picked.length < limit;
      },
    });
    checkStopped(ctl);
    if (r.error || (!r.complete && !r.limited)) {
      // Quello che è già stato letto e confrontato vale: si prepara, il resto alla prossima.
      if (!scanAll ? !picked.length : !r.items.length) throw new Error(`Scansione eBay incompleta: ${r.error || 'elenco parziale'}. Nessun lotto aggiunto alla coda.`);
      warning = `Scansione eBay incompleta: ${r.error || 'elenco parziale'}`;
    }
    if (scanAll) {
      await importBatchPage(r.items, category);
      for (const it of r.items) scanned.add(`ebay:${it.externalId}`);
    }
    if (warning || (!scanAll && picked.length >= limit)) break;
  }
  if (scanAll) {
    checkStopped(ctl);
    onProgress({ phase: `Confronto ${scanned.size} annunci della categoria eBay con l’elenco Vinted` });
    const compared = await compareForBatch(settings, { match });
    picked = eligible(compared, [...scanned]);
    if (warning && !picked.length) throw new Error(`${warning}. Nessun lotto aggiunto alla coda.`);
  }
  return { picked, scanned: scanned.size, ...(warning ? { warning } : {}) };
}

/** Foto sufficienti per preparare l'annuncio anche senza aprire la sua pagina. */
const hasUsablePhotos = (l) => {
  const photos = packagePhotos(l).length;
  return photos >= 2 || (photos === 1 && Boolean(l.photosCheckedAt));
};

/**
 * Le descrizioni che mancano si scaricano prima dalla pagina della sola
 * descrizione (itm.ebaydesc.com): restano anche se eBay ferma le pagine.
 */
async function readDescriptions(listings, { request, onProgress, ctl }) {
  const todo = listings.filter((l) => l.platform === 'ebay' && l.externalId && !repairStoredDescription(l.description));
  for (const [i, l] of todo.entries()) {
    checkStopped(ctl);
    onProgress({ phase: `Scarico le descrizioni: ${i + 1}/${todo.length}` });
    const r = await request('ebayDescription', { externalId: l.externalId, title: core.listingTitle(l.title) || l.title }, 30000).catch(() => null);
    if (!r?.description) continue; // la si leggerà dalla pagina, o compilando il modulo
    l.description = r.description;
    await repo.patchListings([[l.id, { description: r.description }]]);
  }
}

/** Completa e accoda soltanto i candidati scelti, ricontrollando i duplicati. */
export async function enqueueVintedBatch(picked, {
  settings, request = extensionRequest, sleep, onProgress = () => {}, ctl = {}, match, setCheck = () => {}, reusePending = false, readIsbn = true,
} = {}) {
  checkStopped(ctl);
  const initialQueue = reusePending ? await request('cbQueue', {}, 8000) : null;
  const waiting = (l) => initialQueue?.keys?.[`${KEY_PREFIX}${l.id}`] === 'pending';
  const morePhotos = new Set(picked.filter((l) => waiting(l) && maybeCutPhotos(l)).map((l) => l.id));
  await readDescriptions(picked.filter((l) => !waiting(l)), { request, onProgress, ctl });
  const need = picked.filter((l) => (waiting(l) ? morePhotos.has(l.id) : needsEnrichment(l, { readIsbn })));
  const unread = new Set(); let warning = '';
  if (need.length) {
    const enrichSettings = { ...settings, statusCheck: { ...settings.statusCheck, fillMissing: true }, photos: { ...settings.photos, collect: true } };
    const check = startStatusCheck({
      listings: need, settings: enrichSettings, request, sleep, readIsbn,
      onProgress: (p) => onProgress({ phase: /riprendo/.test(p.phase?.ebay || '') ? `${p.phase.ebay} (letti ${p.done} di ${p.total})` : `Leggo descrizioni e foto${readIsbn ? " e l’ISBN" : ""} da eBay: ${p.done}/${p.total}` }),
    });
    setCheck(check);
    let report;
    try { report = await check.done; } finally { setCheck(null); }
    if (report.interrupted) {
      const why = Object.values(report.stops || {}).join(' · ');
      const read = new Set(report.read);
      const stopped = need.filter((l) => !read.has(l.id));
      // Fermato da eBay: chi ha già le sue foto parte lo stesso, gli altri alla prossima.
      for (const l of stopped) if (!hasUsablePhotos(l)) unread.add(l.id);
      if (report.cancelled || report.signedOut || !why || unread.size >= picked.length) throw new Error(why || 'Lettura dei dettagli interrotta: nessun lotto aggiunto.');
      const short = stopped.length - unread.size;
      warning = [
        unread.size ? `${unread.size} ${unread.size === 1 ? 'annuncio rimandato' : 'annunci rimandati'} al prossimo lotto.` : '',
        short ? `${short} ${short === 1 ? 'annuncio parte' : 'annunci partono'} con le foto già salvate (su eBay potrebbero essercene altre).` : '',
        why,
      ].filter(Boolean).join(' ');
      onProgress({ phase: `Preparo ${picked.length - unread.size} annunci` });
    }
  }
  checkStopped(ctl);
  const compared = await compareForBatch(settings, { match });
  const queue = await request('cbQueue', {}, 8000);
  if (!queue?.keys) throw new Error('Coda non disponibile: nessun annuncio aggiunto.');
  const fresh = batchCandidates(compared.listings, {
    ...compared, settings, ids: picked.filter((l) => !unread.has(l.id)).map((l) => l.id),
    inQueue: new Set([...Object.entries(queue.keys).filter(([, status]) => !reusePending || status !== 'pending').map(([key]) => key), ...(queue.failedKeys || [])]),
  });
  if (!fresh.length) throw new Error('Dopo il controllo non rimangono nuovi annunci da preparare.');
  checkStopped(ctl);
  const keys = fresh.map((l) => `${KEY_PREFIX}${l.id}`);
  const items = fresh.filter((l) => queue.keys[`${KEY_PREFIX}${l.id}`] !== 'pending').map((l) => queueItemFromListing(l));
  // Agli annunci già in attesa si aggiungono solo le foto che mancavano.
  const photos = fresh.filter((l) => morePhotos.has(l.id)).map((l) => ({ key: `${KEY_PREFIX}${l.id}`, title: '', photosOnly: true, imageUrls: packagePhotos(l) }));
  if (photos.length) await request('cbQueueAdd', { items: photos }, 30000);
  const result = items.length ? await request('cbQueueAdd', { items }, 30000) : { ...queue, added: 0, updated: 0, kept: 0 };
  return { items, keys, result, reused: fresh.length - items.length, ...(warning ? { warning } : {}) };
}

/** Flusso del tasto unico in Duo AI: categoria eBay → lotto → coda dedicata. */
export async function prepareVintedBatch({
  settings, request = extensionRequest, onProgress = () => {}, ctl = {}, ...options
} = {}) {
  const queue = await request('cbQueue', {}, 8000);
  if (!queue?.keys) throw new Error('Non riesco a leggere la coda Vinted.');
  const batch = await collectVintedBatch({
    ...options, settings, request, onProgress, ctl,
    inQueue: new Set([...Object.entries(queue.keys).filter(([, status]) => status !== 'pending').map(([key]) => key), ...(queue.failedKeys || [])]),
  });
  if (!batch.picked.length) throw new Error('Nessun nuovo annuncio nella categoria scelta: gli articoli sono già presenti, dubbi o già lavorati.');
  return { ...batch, ...await enqueueVintedBatch(batch.picked, { ...options, settings, request, onProgress, ctl, reusePending: true }) };
}

/** Filtra qualsiasi coda, anche avviata direttamente da CronoBridge. */
export function duplicateQueueKeys(queue, compared, settings) {
  const allowed = new Set(batchCandidates(compared.listings, { ...compared, settings }).map((l) => `${KEY_PREFIX}${l.id}`));
  const titles = new Set(compared.listings.filter((l) => l.platform === 'vinted' && !isClosed(l)).map((l) => titleKey(l.title)).filter(Boolean));
  return queue.filter((q) => q?.status === 'pending' && (
    (q.key?.startsWith(KEY_PREFIX) && !allowed.has(q.key)) || titles.has(titleKey(q.title))
  )).map((q) => q.key);
}
