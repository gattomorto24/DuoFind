// Lettura Vinted completa, confronto e scansione eBay per categoria.
// Un lotto parziale non rende mancanti gli altri annunci del venditore.
import * as repo from '../db/repo.js';
import { profilesOf, syncProfiles, readEbayProfile } from './profile-sync.js';
import { buildRecord } from '../import/records.js';
import { matchInWorker, slim } from './analysis.js';
import { packageCandidates, KEY_PREFIX, isClosed, needsEnrichment, queueItemFromListing } from './vinted-package.js';
import { startStatusCheck } from './status-check.js';
import { request as extensionRequest } from './extension-client.js';
import { parallelPages } from '../engine/defaults.js';

export const SOURCE_CATEGORIES = [
  { id: '267', label: 'Libri e riviste' },
  { id: '11450', label: 'Abbigliamento e accessori' },
  { id: '24', label: 'Porcellana e ceramica · arte e antiquariato' },
  { id: '', label: 'Tutte le categorie eBay' },
];
const normalize = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const mapping = Object.fromEntries(['platform', 'externalId', 'url', 'title', 'price', 'currency', 'condition', 'images', 'category'].map((k) => [k, k]));
const checkStopped = (ctl) => { if (ctl?.stopped) throw new Error('Preparazione interrotta. Nessun nuovo lotto aggiunto alla coda.'); };

/** Un titolo identico normalizzato è un ulteriore blocco prudenziale. */
export function batchCandidates(listings, { matches = [], settings, inQueue = new Set(), ids = null } = {}) {
  const view = { matchOf: new Map(), reviewOf: new Map() };
  const possible = settings?.thresholds?.possible ?? 60;
  for (const m of matches) {
    if (m.status === 'rejected') continue;
    if (m.status === 'confirmed' || m.score >= possible) { view.matchOf.set(m.aId, m); view.matchOf.set(m.bId, m); }
  }
  const existingTitles = new Set(listings.filter((l) => l.platform === 'vinted' && !isClosed(l)).map((l) => normalize(l.title)).filter(Boolean));
  const wanted = ids ? new Set(ids) : null;
  return packageCandidates(listings, view, inQueue)
    .filter((l) => (!wanted || wanted.has(l.id)) && !existingTitles.has(normalize(l.title)));
}

export async function compareForBatch(settings, { match = matchInWorker } = {}) {
  const listings = await repo.getAllListings();
  const result = await match(listings.map(slim), settings, await repo.getAllDecisions());
  await repo.replaceMatches(result.matches);
  await repo.replaceItems(repo.buildItems(listings, result.matches, settings.thresholds));
  return { listings, matches: result.matches };
}

/** Non si prepara/pubblica se il guardaroba non è stato letto per intero. */
export async function refreshVintedForBatch({ settings, request, sleep, onProgress = () => {}, ctl = {}, match, maxAgeMs = 0 } = {}) {
  const profiles = profilesOf(settings);
  if (!profiles.vinted.length || profiles.errors.some((p) => p.platform === 'vinted')) {
    throw new Error('Indica il tuo profilo Vinted nelle Impostazioni di DuoFind prima di preparare il lotto.');
  }
  checkStopped(ctl);
  const profileKey = JSON.stringify(profiles.vinted.map(({ memberId, domain }) => `${domain}/${memberId}`).sort());
  if (maxAgeMs > 0) {
    const saved = await repo.getMeta('lastVintedBatchRead');
    const elapsed = Date.now() - Date.parse(saved?.at);
    if (saved?.profileKey === profileKey && elapsed >= 0 && elapsed < maxAgeMs) {
      onProgress({ phase: 'Uso la lettura completa di Vinted appena terminata' });
      return compareForBatch(settings, { match });
    }
  }
  await repo.setMeta('lastVintedBatchRead', null);
  onProgress({ phase: 'Leggo prima tutti gli annunci del profilo Vinted' });
  const report = await syncProfiles({ settings, request, sleep, onProgress, ctl, platforms: ['vinted'], strictVinted: true });
  checkStopped(ctl);
  if (!report.platforms.vinted?.complete || report.stops.vinted) {
    throw new Error(`Lettura Vinted incompleta: ${report.stops.vinted || 'non sono arrivati tutti gli annunci'}. Il lotto non viene preparato per evitare duplicati.`);
  }
  const compared = await compareForBatch(settings, { match });
  checkStopped(ctl);
  await repo.setMeta('lastVintedBatchRead', { at: new Date().toISOString(), profileKey, found: report.platforms.vinted.found });
  return { ...compared, report };
}

async function importBatchPage(items, category) {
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
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Scegli da 1 a 50 annunci per lotto.');
  if (category.id && !/^\d{1,10}$/.test(category.id)) throw new Error('ID della categoria eBay non valido.');
  let compared = await refreshVintedForBatch({ settings, request, sleep, onProgress, ctl, match });
  const eligible = (allowed) => batchCandidates(compared.listings, { ...compared, settings, inQueue, ids: allowed });
  if (ids) return { picked: eligible(ids).slice(0, limit), scanned: ids.length, inventory: compared.report?.platforms?.vinted?.found || 0 };
  const profiles = profilesOf(settings);
  if (!profiles.ebay.length || profiles.errors.some((p) => p.platform === 'ebay')) throw new Error('Indica il tuo profilo eBay nelle Impostazioni di DuoFind.');
  const scanned = new Set();
  let picked = [];
  for (const who of profiles.ebay) {
    const r = await readEbayProfile(who, {
      request, sleep, ctl, categoryId: category.id, parallel: scanAll ? parallelPages(settings, 'ebay') : 1,
      delayMs: Math.max(2000, (settings.statusCheck?.delaySec?.ebay || 3) * 1000),
      onProgress: (phase) => onProgress({ phase }),
      onPage: scanAll ? null : async (items) => {
        checkStopped(ctl);
        await importBatchPage(items, category);
        for (const it of items) scanned.add(`ebay:${it.externalId}`);
        compared = await compareForBatch(settings, { match });
        picked = eligible([...scanned]).slice(0, limit);
        onProgress({ phase: `Letti ${scanned.size} annunci eBay · ${picked.length} nuovi per il lotto di ${limit}` });
        return picked.length < limit;
      },
    });
    checkStopped(ctl);
    if (r.error || (!r.complete && !r.limited)) throw new Error(`Scansione eBay incompleta: ${r.error || 'elenco parziale'}. Nessun lotto aggiunto alla coda.`);
    if (scanAll) {
      await importBatchPage(r.items, category);
      for (const it of r.items) scanned.add(`ebay:${it.externalId}`);
    }
    if (!scanAll && picked.length >= limit) break;
  }
  if (scanAll) {
    checkStopped(ctl);
    onProgress({ phase: `Confronto ${scanned.size} annunci della categoria eBay con l’elenco Vinted` });
    compared = await compareForBatch(settings, { match });
    picked = eligible([...scanned]).slice(0, limit);
  }
  return { picked, scanned: scanned.size };
}

/** Completa e accoda soltanto i candidati scelti, ricontrollando i duplicati. */
export async function enqueueVintedBatch(picked, {
  settings, request = extensionRequest, sleep, onProgress = () => {}, ctl = {}, match, setCheck = () => {}, reusePending = false,
} = {}) {
  checkStopped(ctl);
  const initialQueue = reusePending ? await request('cbQueue', {}, 8000) : null;
  const need = picked.filter((l) => needsEnrichment(l) && initialQueue?.keys?.[`${KEY_PREFIX}${l.id}`] !== 'pending');
  if (need.length) {
    const enrichSettings = { ...settings, statusCheck: { ...settings.statusCheck, fillMissing: true }, photos: { ...settings.photos, collect: true } };
    const check = startStatusCheck({
      listings: need, settings: enrichSettings, request, sleep,
      onProgress: (p) => onProgress({ phase: `Leggo descrizioni, foto e ISBN da eBay: ${p.done}/${p.total}` }),
    });
    setCheck(check);
    let report;
    try { report = await check.done; } finally { setCheck(null); }
    if (report.interrupted) throw new Error(Object.values(report.stops || {}).join(' · ') || 'Lettura dei dettagli interrotta: nessun lotto aggiunto.');
  }
  checkStopped(ctl);
  const compared = await compareForBatch(settings, { match });
  const queue = await request('cbQueue', {}, 8000);
  if (!queue?.keys) throw new Error('Coda non disponibile: nessun annuncio aggiunto.');
  const fresh = batchCandidates(compared.listings, {
    ...compared, settings, ids: picked.map((l) => l.id),
    inQueue: new Set([...Object.entries(queue.keys).filter(([, status]) => !reusePending || status !== 'pending').map(([key]) => key), ...(queue.failedKeys || [])]),
  });
  if (!fresh.length) throw new Error('Dopo il controllo non rimangono nuovi annunci da preparare.');
  checkStopped(ctl);
  const keys = fresh.map((l) => `${KEY_PREFIX}${l.id}`);
  const items = fresh.filter((l) => queue.keys[`${KEY_PREFIX}${l.id}`] !== 'pending').map((l) => queueItemFromListing(l));
  const result = items.length ? await request('cbQueueAdd', { items }, 30000) : { ...queue, added: 0, updated: 0, kept: 0 };
  return { items, keys, result, reused: fresh.length - items.length };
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
  const titles = new Set(compared.listings.filter((l) => l.platform === 'vinted' && !isClosed(l)).map((l) => normalize(l.title)).filter(Boolean));
  return queue.filter((q) => q?.status === 'pending' && (
    (q.key?.startsWith(KEY_PREFIX) && !allowed.has(q.key)) || titles.has(normalize(q.title))
  )).map((q) => q.key);
}
