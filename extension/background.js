// Service worker dell'estensione DuoFind (Manifest V3).
// Usa gli stessi moduli dell'app (database, importazione, motore): l'app
// aperta dall'estensione (chrome-extension://…/app/index.html) condivide
// quindi lo stesso database IndexedDB.
//
// Regole rispettate:
//  - nessuna lettura di cookie, password o token;
//  - nessuna scansione delle piattaforme: si leggono le pagine che l'utente ha
//    aperto e, su sua richiesta, le pagine pubbliche dei SUOI annunci già in
//    archivio (verifica dello stato) o l'elenco pubblico delle sue inserzioni
//    eBay: una alla volta, con una pausa vera fra l'una e l'altra (reader/pace.js);
//  - eBay si legge nel Chrome dell'utente, con il suo account collegato (reader/ebay.js);
//  - davanti a una verifica anti-robot o a un "rallenta" (HTTP 429) ci si ferma
//    e lo si dice all'utente, senza tentare di aggirarli;
//  - le altre richieste di rete sono i download delle foto degli annunci che
//    l'utente ha aggiunto (necessari per confrontare le immagini).

import * as repo from '../app/js/db/repo.js';
import { getAll, get } from '../app/js/db/db.js';
import { buildRecord } from '../app/js/import/records.js';
import { parseListingUrl } from '../app/js/import/platforms.js';
import { descriptionFromPage, descriptionPageUrl, sellerNoteFromPage } from '../app/js/import/ebay-page.js';
import { imageFeaturesFromBlob, fetchImageBlob } from '../app/js/engine/image-features.js';
import { listingFeatures } from '../app/js/engine/features.js';
import { buildIdf } from '../app/js/engine/text.js';
import { scorePair } from '../app/js/engine/scoring.js';
import { HASH_VERSION } from '../app/js/engine/imagehash.js';
import { pairKey } from '../app/js/engine/defaults.js';
import { challengeOf, checkTarget, classifyListingPage, VINTED_DOMAINS } from '../app/js/services/listing-status.js';
import { isOther } from '../app/js/services/accounts.js';
import { sellerSearchUrl, storeUrl } from '../app/js/import/ebay-seller.js';
import { vintedProfileUrl } from '../app/js/import/vinted-profile.js';
import * as autopilot from '../cronobridge/autopilot-service.js';
import { mergeQueue, queueSummary, EBAY_PHOTO } from '../app/js/services/vinted-package.js';
import { duplicateQueueKeys } from '../app/js/services/vinted-batch.js';
import { PUBLICATION_REVIEW, heldPublicationKeys, publishedEbayHistory, recentVintedPublications, reviewPublications } from '../app/js/services/vinted-publications.js';
import { STORE_NAMES, putMany, notifyChange } from '../app/js/db/db.js';
import { SORTER_KEY, SORTER_META_KEY, PROFILE_KEY, ARCHIVE_KEY, mergeWardrobe, sorterItemId, listingRowFromSorter, publishedLinks, profileToOpen } from '../app/js/services/wardrobe-link.js';
import { fetchLatestRelease, normalizeRepo, compareVersions, CHECK_EVERY_MS } from '../app/js/services/update-check.js';
import { folderState } from '../app/js/services/remote-update.js';
import { inventoryUpdateDue } from '../app/js/services/auto-update.js';
import { profileLabel, profileName, profilesOf } from '../app/js/services/profile-sync.js';
import { syncIntervalHours } from '../app/js/engine/defaults.js';
import { createReading, readingFacts } from './remote/reading.js';
import { createPace } from './reader/pace.js';
import { createEbayReader } from './reader/ebay.js';
// CronoBridge (compilazione assistita degli annunci): ascolta i propri messaggi.
import { setSellerNoteReader } from '../cronobridge/background.js';
// DuoFind Remote (facoltativo): stato, code e comandi da un sito, tramite il tuo progetto Supabase.
import { createRemote, REMOTE_MESSAGES } from './remote/index.js';
import { buildCatalog, SHOP_CATALOG } from './remote/catalog.js';

const APP_URL = chrome.runtime.getURL('app/index.html');
const EXT_ORIGIN = chrome.runtime.getURL('');
const IMAGE_HOSTS = /^https:\/\/(i\.ebayimg\.com|[a-z0-9-]+\.vinted\.net)\//i;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const FIELDS = ['platform', 'externalId', 'url', 'title', 'description', 'price', 'currency', 'brand', 'size', 'color', 'condition', 'category', 'sku', 'isbn', 'images'];
const MAPPING = Object.fromEntries(FIELDS.map((k) => [k, k]));

// ---------------------------------------------------------------- Utilità

// Mantiene attivo il service worker durante le operazioni lunghe.
async function keepAlive(fn) {
  const t = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  try { return await fn(); } finally { clearInterval(t); }
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'application/octet-stream'};base64,${btoa(bin)}`;
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

// Una voce nello storico importazioni per ogni giorno di acquisizioni.
async function extensionImport() {
  const day = new Date().toISOString().slice(0, 10);
  const all = await repo.listImports();
  let rec = all.find((i) => i.source === 'extension' && (i.date || '').slice(0, 10) === day);
  if (!rec) {
    const id = await repo.addImport({
      source: 'extension', platform: 'da estensione', fileName: 'Annunci acquisiti dalle pagine', status: 'completata',
      counts: { rows: 0, added: 0, updated: 0, unchanged: 0, errors: 0, photos: 0, photosOk: 0, photosFailed: 0 }, errors: [],
    });
    rec = await get('imports', id);
  }
  return rec;
}

// ---------------------------------------------------------------- Foto

async function hashPhotos(listingId) {
  const settings = await repo.loadSettings();
  const l = await repo.getListing(listingId);
  const stats = { total: 0, ok: 0, failed: 0, errors: [] };
  if (!l) return stats;
  const jobs = (l.photos || []).map((p, i) => ({ p, i })).filter(({ p, i }) => i < settings.image.maxPerListing && !(p.h && p.h.v === HASH_VERSION) && p.url);
  stats.total = jobs.length;
  for (const { p, i } of jobs) {
    try {
      if (!IMAGE_HOSTS.test(p.url)) throw new Error('Indirizzo della foto non riconosciuto');
      const blob = await fetchImageBlob(p.url);
      const r = await imageFeaturesFromBlob(blob, { thumb: i === 0 || settings.image.thumbAll ? 240 : false });
      await repo.setPhotoResult(listingId, i, { h: r.hashes, err: null, w: r.width, hgt: r.height }, r.thumb);
      stats.ok++;
    } catch (e) {
      stats.failed++;
      stats.errors.push(e.message);
      await repo.setPhotoResult(listingId, i, { err: e.message || 'Errore' });
    }
  }
  return stats;
}

// ---------------------------------------------------------------- Corrispondenze

async function storedMatch(id) {
  const [a, b] = await Promise.all([getAll('matches', 'aId', id), getAll('matches', 'bId', id)]);
  const settings = await repo.loadSettings();
  const t = settings.thresholds;
  const list = [...a, ...b].filter((m) => m.status !== 'rejected' && (m.status === 'confirmed' || m.score >= t.possible));
  if (!list.length) return null;
  list.sort((x, y) => (y.status === 'confirmed') - (x.status === 'confirmed') || y.score - x.score);
  const m = list[0];
  const other = await repo.getListing(m.aId === id ? m.bId : m.aId);
  if (!other) return null;
  return {
    kind: m.status === 'confirmed' || m.score >= t.probable ? 'duplicate' : 'review',
    status: m.status, score: m.score,
    other: { platform: other.platform, title: other.title, url: other.url },
  };
}

// Anteprima: confronta un annuncio con quelli dell'altra piattaforma già in
// archivio (il risultato definitivo arriva con «Analizza» nell'app).
async function previewMatches(id) {
  const [settings, stored, decisions] = await Promise.all([repo.loadSettings(), repo.getAllListings(), repo.getAllDecisions()]);
  const all = stored.filter((l) => l.id === id || !isOther(l));
  const me = all.find((l) => l.id === id);
  if (!me) return [];
  const rejected = new Set(decisions.filter((d) => d.decision === 'rejected').map((d) => d.key));
  const max = settings.image.maxPerListing;
  const feats = all.map((l) => listingFeatures(l, { maxImages: max }));
  const ctx = {
    settings,
    titleModel: buildIdf(feats.map((f) => f.titleTokens)),
    descModel: buildIdf(feats.filter((f) => f.desc).map((f) => f.desc.tokens)),
  };
  const mine = feats.find((f) => f.id === id);
  const out = [];
  feats.forEach((f, i) => {
    if (f.platform === me.platform || rejected.has(pairKey(id, f.id))) return;
    const r = scorePair(mine, f, ctx);
    if (r.score >= settings.thresholds.possible) out.push({ id: f.id, platform: f.platform, title: all[i].title, url: all[i].url, score: r.score });
  });
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

// ---------------------------------------------------------------- Acquisizione

/**
 * Salva un annuncio letto dalla pagina e ne analizza le foto.
 * @param {object} raw dati estratti dalla pagina (extractors.js)
 * @param {{partial?: boolean, withPreview?: boolean}} opts
 */
async function saveCaptured(raw, { partial = false, withPreview = true } = {}) {
  if (!raw || !['ebay', 'vinted'].includes(raw.platform) || !/^\d+$/.test(String(raw.externalId || ''))) throw new Error('Dati dell\'annuncio non validi');
  const row = { ...raw };
  let descriptionMissing = false;
  if (row.platform === 'ebay' && !partial) {
    row.description = await ebayDescription(row.externalId, 1, row.title);
    if (!row.description) descriptionMissing = true;
  }
  const built = buildRecord(row, MAPPING, { platform: row.platform, source: 'extension' });
  if (built.error) throw new Error(built.error);
  const record = built.record;
  const existing = await repo.getListing(record.id);
  // Le schede degli elenchi mostrano una sola foto piccola: non sostituisce le foto già note.
  if (partial && existing && existing.photos?.length) delete record.photos;
  if (partial) record.incomplete = existing ? existing.incomplete : true;
  else record.incomplete = false;

  const imp = await extensionImport();
  const res = await repo.upsertListings([record], { importId: imp.id, source: 'extension' });
  const photos = await hashPhotos(record.id);
  imp.counts.rows++; imp.counts.added += res.added; imp.counts.updated += res.updated; imp.counts.unchanged += res.unchanged;
  imp.counts.photos += photos.total; imp.counts.photosOk += photos.ok; imp.counts.photosFailed += photos.failed;
  imp.errors = [...(imp.errors || []), ...photos.errors.map((e) => `${record.title || record.id}: ${e}`)].slice(-30);
  imp.date = new Date().toISOString();
  await repo.updateImport(imp);

  const out = { id: record.id, added: res.added, updated: res.updated, unchanged: res.unchanged, photos, descriptionMissing };
  if (withPreview) {
    out.match = await storedMatch(record.id);
    if (!out.match) out.preview = await previewMatches(record.id);
  }
  return out;
}

async function setProgress(text) {
  if (!text) return refreshActionBadge();
  try { await chrome.action.setBadgeText({ text }); await chrome.action.setBadgeBackgroundColor({ color: '#257de0' }); } catch { /* non critico */ }
}

async function refreshActionBadge() {
  try {
    await chrome.action.setBadgeText({ text: '' });
    await chrome.action.setTitle({ title: 'DuoFind' });
  } catch { /* non critico */ }
}

// Acquisisce l'annuncio (o gli annunci visibili) della scheda indicata.
async function captureTab(tabId, mode) {
  let page;
  try {
    page = await chrome.tabs.sendMessage(tabId, { type: 'extract', mode });
  } catch {
    throw new Error('Pagina non pronta: ricaricala (le pagine aperte prima dell\'installazione di DuoFind vanno ricaricate) e riprova');
  }
  if (!page || page.error) throw new Error(page?.error || 'Nessun dato letto dalla pagina');
  if (mode !== 'list') {
    if (!page.item || !page.item.title) throw new Error('Non riesco a leggere questo annuncio: attendi il caricamento completo della pagina e riprova');
    return { mode: 'item', ...(await saveCaptured(page.item)) };
  }
  const items = page.items || [];
  if (!items.length) throw new Error('Nessun annuncio trovato in questa pagina. Apri il tuo profilo/guardaroba Vinted o l\'elenco delle tue inserzioni eBay e scorri per mostrarle.');
  return keepAlive(async () => {
    const res = { mode: 'list', found: items.length, added: 0, updated: 0, unchanged: 0, photosOk: 0, photosFailed: 0, errors: [] };
    let n = 0;
    for (const it of items) {
      n++;
      await setProgress(`${n}`);
      try {
        const r = await saveCaptured(it, { partial: true, withPreview: false });
        res.added += r.added; res.updated += r.updated; res.unchanged += r.unchanged;
        res.photosOk += r.photos.ok; res.photosFailed += r.photos.failed;
      } catch (e) {
        res.errors.push(`${it.title || it.externalId}: ${e.message}`);
      }
    }
    await setProgress('');
    return res;
  });
}

async function status() {
  const [ebay, vinted, matches, settings, last, lastUpdate, cb] = await Promise.all([
    repo.countListings('ebay'), repo.countListings('vinted'), repo.getAllMatches(), repo.loadSettings(), repo.getMeta('lastAnalysis'),
    repo.getMeta('lastUpdate'), chrome.storage.local.get({ queue: [] }),
  ]);
  const up = await updateState().catch(() => null);
  const t = settings.thresholds;
  const live = matches.filter((m) => m.status !== 'rejected');
  const far = await remote.handle({ type: 'remoteState' }).catch(() => null);
  return {
    remote: far?.enabled ? far.name : null,
    ebay, vinted,
    duplicates: live.filter((m) => m.status === 'confirmed' || m.score >= t.probable).length,
    review: live.filter((m) => m.status !== 'confirmed' && m.score >= t.possible && m.score < t.probable).length,
    lastAnalysis: last?.at || null,
    lastUpdate: lastUpdate?.at || null,
    vintedPending: (Array.isArray(cb.queue) ? cb.queue : []).filter((q) => q?.status === 'pending').length,
    version: chrome.runtime.getManifest().version,
    newVersion: up?.info?.newer ? up.info.version : null,
    restartNeeded: !!up?.restartNeeded,
  };
}

async function lookup(platform, externalId) {
  const id = `${platform}:${externalId}`;
  const l = await repo.getListing(id);
  if (!l) return { known: false };
  const last = await repo.getMeta('lastAnalysis');
  return {
    known: true, id, title: l.title, incomplete: !!l.incomplete,
    analyzed: !!(last && last.at >= (l.updatedAt || '')),
    match: await storedMatch(id),
  };
}

// Copia degli annunci per l'app aperta da http://localhost (modalità ponte).
async function exportListings(offset = 0, limit = 40) {
  const all = (await repo.getAllListings()).sort((a, b) => (a.id < b.id ? -1 : 1));
  const page = all.slice(offset, offset + Math.min(100, limit));
  const thumbs = {};
  for (const l of page) {
    for (const p of l.photos || []) {
      if (!p.thumbId) continue;
      const img = await repo.getImage(p.thumbId);
      if (img?.blob) thumbs[p.thumbId] = await blobToDataUrl(img.blob);
    }
  }
  return { total: all.length, listings: page, thumbs };
}

async function fetchImage(url) {
  if (!IMAGE_HOSTS.test(String(url || ''))) throw new Error('Sono consentite solo le foto di eBay e Vinted');
  const blob = await fetchImageBlob(url, { timeoutMs: 25000 });
  if (blob.size > MAX_IMAGE_BYTES) throw new Error('Foto troppo grande');
  return { dataUrl: await blobToDataUrl(blob) };
}

// ---------------------------------------------------------------- Pagine pubbliche

// Pausa minima fra due richieste allo stesso sito, anche se l'app chiedesse
// più in fretta, e pausa obbligata dopo un HTTP 429.
const MIN_GAP_MS = 1500;
const COOLDOWN_MS = 60000;
const MAX_PAGE_CHARS = 8 * 1024 * 1024;
const nextSlot = new Map();
const cooldownUntil = new Map();
const blockedHosts = new Map();

function pausedPage(host, url) {
  const until = cooldownUntil.get(host) || 0;
  if (until > Date.now()) return { status: 429, html: '', finalUrl: url, retryAfterMs: until - Date.now() };
  const blocked = blockedHosts.get(host);
  if (blocked?.until > Date.now()) return { status: 403, html: blocked.html, finalUrl: blocked.finalUrl };
  return null;
}

function rememberPageStop(host, page) {
  if (page.status === 429) cooldownUntil.set(host, Math.max(cooldownUntil.get(host) || 0, Date.now() + Math.max(COOLDOWN_MS, page.retryAfterMs || 0)));
  else if (challengeOf(page.status, page.html || '', page.finalUrl || '')) {
    blockedHosts.set(host, { until: Date.now() + COOLDOWN_MS, html: (page.html || '').slice(0, 30000), finalUrl: page.finalUrl });
  }
}

async function politeSlot(host, delayMs = MIN_GAP_MS) {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(host) || 0);
  const gap = Math.min(120000, Math.max(MIN_GAP_MS, Number(delayMs) || MIN_GAP_MS));
  nextSlot.set(host, at + gap);
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

// Scarica una pagina pubblica con il browser dell'utente (i cookie del sito li
// aggiunge il browser come per una normale visita: DuoFind non li legge).
async function fetchPage(url, host) {
  const paused = pausedPage(host, url);
  if (paused) return paused;
  await politeSlot(host);
  const deferred = pausedPage(host, url);
  if (deferred) return deferred;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store', signal: ctrl.signal });
    let html = await res.text();
    if (html.length > MAX_PAGE_CHARS) html = html.slice(0, MAX_PAGE_CHARS);
    let retryAfterMs = 0;
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after'));
      retryAfterMs = Math.max(COOLDOWN_MS, Number.isFinite(ra) ? ra * 1000 : 0);
    }
    const page = { status: res.status, html, finalUrl: res.url || url, retryAfterMs };
    rememberPageStop(host, page);
    return page;
  } catch (e) {
    return { status: 0, html: '', finalUrl: url, error: e.name === 'AbortError' ? 'la pagina non ha risposto entro 30 secondi' : `rete non raggiungibile (${e.message})` };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- Pagine aperte in una finestra

// eBay rifiuta (HTTP 403, verificato a dicembre 2026) le richieste che partono
// dall'estensione. Le sue pagine, e il profilo Vinted, vengono quindi aperte
// davvero in una finestra di DuoFind ridotta a icona; il content script
// restituisce la pagina caricata. Nessuna intestazione viene modificata.
const TAB_LOAD_TIMEOUT_MS = 45000;
const CHECKER_IDLE_MS = 120000;
let checkerIdle = null;
let checkerOpening = null;
let checkerActive = 0;
const checkerWindows = new Set(); // finestre aperte da questo service worker

function getChecker() {
  if (!checkerOpening) checkerOpening = findOrOpenChecker().finally(() => { checkerOpening = null; });
  return checkerOpening;
}

async function findOrOpenChecker() {
  const { checker } = await chrome.storage.session.get('checker');
  if (checker) {
    try { await chrome.tabs.get(checker.tabId); return { ...checker, fresh: false }; } catch { /* finestra chiusa */ }
  }
  const w = await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized' });
  const c = { windowId: w.id, tabId: w.tabs[0].id };
  checkerWindows.add(w.id);
  await chrome.storage.session.set({ checker: c });
  return { ...c, fresh: true };
}

async function closeChecker() {
  clearTimeout(checkerIdle);
  if (checkerActive) {
    checkerIdle = setTimeout(() => { closeChecker().catch(() => {}); }, CHECKER_IDLE_MS);
    return { ok: true, closed: await ebay.close() };
  }
  const { checker } = await chrome.storage.session.get('checker');
  await chrome.storage.session.remove('checker');
  const ids = new Set(checkerWindows);
  if (checker) ids.add(checker.windowId);
  let closed = await ebay.close();
  for (const id of ids) {
    try { await chrome.windows.remove(id); closed++; } catch { /* già chiusa */ }
    checkerWindows.delete(id);
  }
  return { ok: true, closed };
}

function navigateAndWait(tabId, url, timeoutMs) {
  return new Promise((resolve, reject) => {
    let started = false;
    const done = (fn, v) => { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(onUpd); chrome.tabs.onRemoved.removeListener(onRem); fn(v); };
    const onUpd = (id, info) => {
      if (id !== tabId) return;
      if (info.status === 'loading') started = true;
      else if (info.status === 'complete' && started) done(resolve);
    };
    const onRem = (id) => { if (id === tabId) done(reject, new Error('la finestra di verifica è stata chiusa')); };
    const timer = setTimeout(() => done(reject, new Error(`la pagina non si è caricata entro ${Math.round(timeoutMs / 1000)} secondi`)), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.onRemoved.addListener(onRem);
    chrome.tabs.update(tabId, { url }).catch((e) => done(reject, e));
  });
}

async function snapshot(tabId, readIsbn = false) {
  for (let i = 0; i < 16; i++) {
    try {
      const s = await chrome.tabs.sendMessage(tabId, { type: 'pageSnapshot', readIsbn });
      if (s && !s.error && s.readyState !== 'loading' && /^https:/.test(s.url || '')) return s;
    } catch { /* content script non ancora pronto */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

// eBay si apre in una finestra a parte, una pagina alla volta (reader/ebay.js).
const pace = createPace({ store: chrome.storage.local });
const ebay = createEbayReader({ chrome, pace, navigate: navigateAndWait, snapshot });

// Per la compilazione del modulo Vinted: la nota del venditore di un annuncio
// senza descrizione, se non era già stata salvata quando è stato letto.
setSellerNoteReader(async (externalId, url) => {
  const t = checkTarget({ platform: 'ebay', externalId, url });
  if (!t) return '';
  const page = await keepAlive(() => ebay.page(t.url));
  return page.status === 200 && parseListingUrl(page.finalUrl)?.externalId === t.externalId ? sellerNoteFromPage(page.html) : '';
});

async function ebayItemPage(t, { description = false, readIsbn = true } = {}) {
  let listing = null;
  const page = await keepAlive(() => ebay.page(t.url, {
    readIsbn,
    async after(p) {
      if (!description || parseListingUrl(p.finalUrl)?.externalId !== t.externalId) return;
      listing = classifyListingPage({ platform: 'ebay', externalId: t.externalId, ...p });
      // Il riquadro della descrizione può finire di caricarsi dopo la pagina.
      const text = listing.data && await ebayDescription(t.externalId, 8, listing.data.title);
      if (text) listing.data.description = text;
    },
  }));
  return { ...page, listing };
}

/**
 * Stato online di un annuncio: legge la pagina pubblica dell'annuncio
 * (solo l'indirizzo canonico ricavato da piattaforma + ID) e la interpreta.
 * Vinted risponde normalmente alle richieste dell'estensione (verificato):
 * basta scaricare l'HTML. eBay va aperto in una finestra.
 */
async function checkListing(msg) {
  const t = checkTarget({ platform: msg.platform, externalId: msg.externalId, url: msg.url });
  if (!t) throw new Error('Annuncio non verificabile: manca un ID eBay/Vinted valido');
  const onEbay = t.platform === 'ebay';
  const page = onEbay
    ? await ebayItemPage(t, { description: !!msg.wantDescription, readIsbn: msg.readIsbn !== false })
    : await fetchPage(t.url, t.host);
  // Non collegato a eBay: non è lo stato dell'annuncio, si ferma tutta la lettura.
  if (page.signedOut) return { state: 'blocked', signedOut: true, detail: `eBay: ${page.error}`, evidence: [], data: null, url: t.url, checkedAt: new Date().toISOString() };
  const r = page.listing || (page.error
    ? { state: 'error', detail: `${onEbay ? 'eBay' : 'Vinted'}: ${page.error}`, evidence: [], data: null }
    : classifyListingPage({ platform: t.platform, externalId: t.externalId, status: page.status, html: page.html, finalUrl: page.finalUrl }));
  if (onEbay && r.state === 'active' && page.isbn && parseListingUrl(page.finalUrl)?.externalId === t.externalId) {
    r.data = { ...(r.data || {}), isbn: page.isbn };
  }
  if (onEbay && r.state === 'active' && page.bookSpecs && parseListingUrl(page.finalUrl)?.externalId === t.externalId) {
    r.data = { ...(r.data || {}), bookSpecs: page.bookSpecs };
  }
  const sellerNote = onEbay && r.state === 'active' && parseListingUrl(page.finalUrl)?.externalId === t.externalId ? sellerNoteFromPage(page.html) : '';
  if (sellerNote) r.data = { ...(r.data || {}), sellerNote };
  return {
    ...r, method: onEbay ? 'tab' : 'fetch', url: t.url, finalUrl: page.finalUrl, httpStatus: page.status, retryAfterMs: page.retryAfterMs || 0, checkedAt: new Date().toISOString(),
    ...(page.resting ? { resting: true } : {}),
  };
}

/**
 * Descrizione del venditore di un annuncio eBay: quella letta dal riquadro
 * della pagina appena aperta (fino a 4 s di attesa); altrimenti la pagina
 * pubblica della descrizione (itm.ebaydesc.com), una richiesta normale.
 */
async function ebayDescription(itemId, tries = 8, title = '') {
  if (!/^\d{9,15}$/.test(String(itemId))) return '';
  const key = `desc:${itemId}`;
  for (let i = 0; i < tries; i++) {
    const s = await chrome.storage.session.get(key);
    if (s[key]) return s[key];
    if (i + 1 < tries) await new Promise((res) => setTimeout(res, 500));
  }
  const page = await fetchPage(descriptionPageUrl(itemId), 'itm.ebaydesc.com');
  if (page.status !== 200 || !page.html) return '';
  return descriptionFromPage(page.html, title);
}

// Le altre foto dell'elenco si chiedono solo per gli annunci che non le hanno
// già: in un aggiornamento sono pochi, i nuovi.
async function lackPhotos(ids) {
  const saved = await Promise.all(ids.map((id) => repo.getListing(`ebay:${id}`)));
  return ids.filter((_, i) => !saved[i] || ((saved[i].photos || []).length < 2 && !saved[i].photosCheckedAt));
}

// Elenco pubblico delle inserzioni di un venditore eBay (una pagina dei
// risultati di ricerca "_ssn"): i dati delle schede, già interpretati.
async function sellerPage(msg) {
  // Con `store`: la pagina del negozio, per leggerne il nome utente del venditore.
  // Con `asHtml`: la pagina com'è, per trovarci il link al negozio.
  const page = Math.max(1, Math.floor(Number(msg.page)) || 1);
  const url = msg.store ? storeUrl(msg.store, msg.domain) : sellerSearchUrl(msg.user, msg.domain, page, msg.categoryId, msg.storeCategory);
  if (!url) throw new Error(msg.store ? 'Nome del negozio eBay non valido' : 'Nome utente eBay non valido');
  const r = await keepAlive(() => (msg.store || msg.asHtml
    ? ebay.page(url)
    : ebay.listPage({ url, page, user: msg.user, domain: new URL(url).hostname.replace(/^www\./, ''), photos: msg.photos !== false, needPhotos: lackPhotos })));
  if (r.error) throw new Error(`eBay: ${r.error}`);
  return { url, retryAfterMs: 0, ...r };
}

// Elenco degli articoli del profilo Vinted indicato dall'utente: la pagina del
// profilo viene aperta nella finestra di DuoFind (una volta, alla pagina 1);
// le pagine successive dell'elenco le chiede il content script, con la stessa
// richiesta che la pagina fa quando si scorre. Restituisce il JSON all'app.
async function vintedProfilePage(msg) {
  const memberId = String(msg.memberId || '');
  if (!/^\d{1,15}$/.test(memberId)) throw new Error('Profilo Vinted non valido');
  const domain = VINTED_DOMAINS.includes(msg.domain) ? msg.domain : 'vinted.it';
  const host = `www.${domain}`;
  const url = vintedProfileUrl(memberId, domain);
  const page = Math.max(1, Math.min(400, Number(msg.page) || 1));
  const paused = pausedPage(host, url);
  if (paused) return { url, ...paused };
  await politeSlot(host, msg.delayMs);
  const deferred = pausedPage(host, url);
  if (deferred) return { url, ...deferred };
  clearTimeout(checkerIdle);
  checkerActive++;
  try {
    const c = await getChecker();
    const ask = () => chrome.tabs.sendMessage(c.tabId, { type: 'wardrobePage', memberId, page }).catch((e) => ({ status: 0, wrongPage: true, error: e.message }));
    let r = page > 1 ? await ask() : { wrongPage: true };
    if (r?.wrongPage) {
      if (!c.fresh) await navigateAndWait(c.tabId, 'about:blank', 5000).catch(() => {});
      await navigateAndWait(c.tabId, url, TAB_LOAD_TIMEOUT_MS);
      await new Promise((res) => setTimeout(res, 800));
      const s = await snapshot(c.tabId);
      if (!s) return { url, status: 0, error: 'impossibile leggere la pagina del profilo' };
      if ((s.status && s.status !== 200) || !new RegExp(`/member/${memberId}(?:[-/?#]|$)`).test(s.url)) {
        // Profilo inesistente, verifica anti-robot o pagina diversa: l'app lo segnala.
        const pageResult = { url, status: s.status || 0, finalUrl: s.url, html: (s.html || '').slice(0, 200000) };
        rememberPageStop(host, pageResult);
        return pageResult;
      }
      r = await ask();
    }
    if (r) rememberPageStop(host, r);
    return { url, ...r };
  } catch (e) {
    return { url, status: 0, error: e.message };
  } finally {
    checkerActive--;
    clearTimeout(checkerIdle);
    checkerIdle = setTimeout(() => { closeChecker().catch(() => {}); }, CHECKER_IDLE_MS);
  }
}

async function openApp(hash = '') {
  await chrome.tabs.create({ url: APP_URL + (String(hash).startsWith('#/') ? hash : '') });
  return { ok: true };
}

// ---------------------------------------------------------------- Messaggi

// Chi può chiedere cosa.
const FROM_EXTENSION = new Set(['ebayDescription', 'status', 'captureTab', 'lookup', 'openApp', 'prefs', 'setPrefs', 'exportListings', 'fetchImage', 'ping', 'checkListing', 'sellerPage', 'vintedProfilePage', 'closeChecker',
  'cbQueue', 'cbQueueAdd', 'openTool', 'cbAutoState', 'cbAutoStart', 'cbAutoStop', 'cbAutoRetry', 'cbAutoOptions', 'bgRunNow', 'bgDone', 'bgState', 'readingProgress', 'readingEnd',
  'updateState', 'checkUpdate', 'setUpdateRepo', 'reloadExtension', 'restartAfterMove', 'cbSyncWardrobe', 'updateSeen', 'folderChanged']);
const PILOT_ACTIONS = new Set(['cbAutoPause', 'cbAutoResume', 'cbAutoStop', 'cbAutoAdvance']);
for (const type of [...PILOT_ACTIONS, 'cbAutoVerify', ...REMOTE_MESSAGES]) FROM_EXTENSION.add(type);
const FROM_PLATFORM_PAGE = new Set(['prefs', 'lookup', 'captureRecord', 'openApp']);
const FROM_BRIDGE = new Set(['ebayDescription', 'ping', 'fetchImage', 'exportListings', 'checkListing', 'sellerPage', 'vintedProfilePage', 'closeChecker',
  'extInfo', 'importRecords', 'importDone', 'openApp', 'cbQueue', 'cbQueueAdd', 'openTool', 'cbAutoState', 'cbAutoStart', 'cbAutoStop', 'cbAutoRetry', 'cbAutoOptions']);
for (const type of [...PILOT_ACTIONS, 'cbAutoVerify']) FROM_BRIDGE.add(type);
// Tutte le richieste di DuoFind; le altre (per esempio quelle di CronoBridge,
// in maiuscolo) non ricevono risposta da qui: le gestisce il loro ascoltatore.
const KNOWN = new Set([...FROM_EXTENSION, ...FROM_PLATFORM_PAGE, ...FROM_BRIDGE, 'ebayDesc']);

function allowed(msg, sender) {
  if (sender.id !== chrome.runtime.id) return false;
  const url = sender.url || '';
  if (url.startsWith(EXT_ORIGIN)) return FROM_EXTENSION.has(msg.type);
  const host = hostOf(url);
  if (host === 'itm.ebaydesc.com') return msg.type === 'ebayDesc';
  if (host === 'localhost' || host === '127.0.0.1') return FROM_BRIDGE.has(msg.type);
  if (/(^|\.)vinted\.[a-z.]+$/.test(host) && PILOT_ACTIONS.has(msg.type)) return true;
  if (/(^|\.)(ebay|vinted)\.[a-z.]+$/.test(host)) return FROM_PLATFORM_PAGE.has(msg.type);
  return false;
}

async function handle(msg, sender) {
  if (PILOT_ACTIONS.has(msg.type) && !sender.url?.startsWith(EXT_ORIGIN) && !['localhost', '127.0.0.1'].includes(hostOf(sender.url))
    && !await autopilot.owns(sender.tab?.id)) throw new Error('Questa scheda non appartiene al lotto di Duo AI.');
  if (REMOTE_MESSAGES.includes(msg.type)) return remote.handle(msg);
  switch (msg.type) {
    case 'ping': return { version: chrome.runtime.getManifest().version };
    case 'status': return status();
    case 'prefs': return chrome.storage.local.get({ showBadge: true });
    case 'setPrefs': await chrome.storage.local.set({ showBadge: !!msg.showBadge }); return { ok: true };
    case 'lookup': return lookup(msg.platform, msg.externalId);
    case 'openApp': return openApp(msg.hash);
    case 'captureTab': return captureTab(msg.tabId, msg.mode);
    case 'captureRecord': {
      // Il riquadro nella pagina può salvare solo l'annuncio della pagina stessa.
      const page = parseListingUrl(sender.url);
      if (!page || page.externalId !== String(msg.record?.externalId) || page.platform !== msg.record?.platform) throw new Error('L\'annuncio non corrisponde alla pagina aperta');
      return saveCaptured(msg.record);
    }
    case 'ebayDesc': {
      if (!/^\d{9,15}$/.test(String(msg.itemId)) || typeof msg.html !== 'string') return { ok: false };
      const key = `desc:${msg.itemId}`;
      const text = descriptionFromPage(msg.html).slice(0, 20000);
      if (!text) return { ok: false };
      try {
        await chrome.storage.session.set({ [key]: text });
      } catch {
        // Spazio esaurito: si eliminano le descrizioni salvate in precedenza.
        const all = await chrome.storage.session.get(null);
        await chrome.storage.session.remove(Object.keys(all).filter((k) => k.startsWith('desc:')));
        await chrome.storage.session.set({ [key]: text });
      }
      return { ok: true };
    }
    case 'exportListings': return exportListings(Number(msg.offset) || 0, Number(msg.limit) || 40);
    case 'fetchImage': return fetchImage(msg.url);
    case 'checkListing': return checkListing(msg);
    // Solo la descrizione, senza aprire la pagina dell'annuncio.
    case 'ebayDescription': return { description: await ebayDescription(String(msg.externalId || ''), 1, String(msg.title || '')) };
    case 'sellerPage': return sellerPage(msg);
    case 'vintedProfilePage': return vintedProfilePage(msg);
    case 'closeChecker': return closeChecker();
    case 'cbQueue': return cbQueue();
    case 'cbQueueAdd': return cbQueueAdd(msg.items);
    case 'openTool': return openTool(msg.page);
    case 'cbAutoState': return autoStartCtl
      ? { ...(await autopilot.state()), running: true, preparing: true, preparation: autoStartCtl?.phase }
      : autopilot.state();
    case 'cbAutoStart': return startCheckedAutopilot(msg);
    case 'cbAutoResume': return startCheckedAutopilot(msg, true);
    case 'cbAutoPause': return autopilot.pause();
    case 'cbAutoAdvance': return autopilot.advance();
    case 'cbAutoVerify': return checkAutopilotPublications();
    case 'cbAutoOptions': return autopilot.options(msg.options);
    case 'cbAutoStop':
      if (autoStartCtl) autoStartCtl.stopped = true;
      return autopilot.stop();
    case 'cbAutoRetry':
      if (autoStartCtl) throw new Error('Duo AI sta già avviando o verificando il lotto.');
      return autopilot.retry();
    case 'bgRunNow': return startBackground({ manual: !!msg.manual });
    case 'bgDone': return finishBackground(msg.report);
    case 'bgState': return backgroundState();
    case 'readingProgress': return reading.progress(msg.reading, sender.documentId);
    case 'readingEnd': return reading.end(msg.id);
    case 'updateState': return updateState();
    case 'checkUpdate': return checkUpdate({ force: true });
    case 'setUpdateRepo': return setUpdateRepo(msg.repo);
    case 'reloadExtension': {
      const s = await updateState();
      if (s.restartNeeded) return restartAfterUpdate(s.current, s.disk);
      setTimeout(() => chrome.runtime.reload(), 300);
      return { ok: true };
    }
    case 'restartAfterMove': {
      // Dopo «Porta qui i miei dati»: si riparte con i dati nuovi (anche CronoBridge) e DuoFind si riapre.
      await chrome.storage.local.set({ [JUST_MOVED_KEY]: { at: new Date().toISOString() } });
      setTimeout(() => chrome.runtime.reload(), 800);
      return { ok: true, restarting: true };
    }
    case 'cbSyncWardrobe': return syncWardrobe();
    case 'folderChanged': updateSeen = null; return { ok: true };
    case 'updateSeen': await chrome.storage.local.remove(JUST_UPDATED_KEY); return { ok: true };
    case 'extInfo': return { version: chrome.runtime.getManifest().version, listings: await repo.countListings(), moved: await repo.getMeta('movedFrom') };
    case 'importRecords': return importRecords(msg.store, msg.records);
    case 'importDone': return importDone(msg);
    default: throw new Error(`Richiesta sconosciuta: ${msg.type}`);
  }
}

// ---------------------------------------------------------------- CronoBridge: coda Vinted

const QUEUE_KEYS = ['queue', 'cursor'];

async function cbQueue() {
  const { queue = [], [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } =
    await chrome.storage.local.get(['queue', ARCHIVE_KEY, PUBLICATION_REVIEW]);
  return { ...queueSummary(queue, heldPublicationKeys(queue, archive, review)), history: publishedEbayHistory(archive) };
}

// Aggiunge alla coda di CronoBridge gli annunci preparati da DuoFind.
async function cbQueueAdd(items) {
  if (!Array.isArray(items) || !items.length) throw new Error('Nessun annuncio da aggiungere');
  for (const it of items) {
    if (!it || typeof it.key !== 'string' || !it.key.startsWith('duofind:') || typeof it.title !== 'string') throw new Error('Dati dell\'annuncio non validi');
    if (!Array.isArray(it.imageUrls) || it.imageUrls.some((u) => !EBAY_PHOTO.test(String(u)))) throw new Error('Sono consentite solo foto di eBay');
  }
  const saved = await chrome.storage.local.get(QUEUE_KEYS);
  const r = mergeQueue(saved.queue || [], items.map((it) => ({ ...it, status: 'pending' })), saved.cursor);
  await chrome.storage.local.set({ queue: r.queue, cursor: r.cursor, targetPlatform: 'vinted', cronoBridgeWindowsClosed: false });
  return { added: r.added, updated: r.updated, kept: r.kept, ...await cbQueue() };
}

// L'avvio usa solo l'archivio locale. La sincronizzazione aggiorna Vinted
// a parte, su richiesta o alla scadenza programmata.
let autoStartCtl = null;
async function checkAutopilotPublications() {
  if (autoStartCtl) throw new Error('Duo AI sta già avviando o verificando il lotto.');
  const ctl = { stopped: false, phase: 'Verifico gli annunci già pubblicati…' };
  autoStartCtl = ctl;
  try {
    if ((await autopilot.state()).running) throw new Error('Metti in pausa Duo AI per verificare i pubblicati.');
    return (await verifyPublications(await repo.loadSettings(), ctl, { manual: true })).review;
  } finally { autoStartCtl = null; }
}

async function verifyPublications(settings, ctl, { manual = false, online = true } = {}) {
  const stored = await chrome.storage.local.get([ARCHIVE_KEY, PROFILE_KEY, PUBLICATION_REVIEW]);
  let recent = { items: [], pages: 0 };
  let warning = '';
  if (online) {
    try { recent = await recentVintedPublications(settings, stored[PROFILE_KEY], vintedProfilePage, ctl); }
    catch (error) { warning = error.message; }
  }
  if (ctl.stopped) throw new Error('Verifica interrotta.');
  const { queue = [] } = await chrome.storage.local.get('queue');
  const result = reviewPublications(queue, stored[ARCHIVE_KEY] || [], recent.items);
  const updated = result.changes.size ? queue.map(item => result.changes.has(item.key) ? { ...item, ...result.changes.get(item.key) } : item) : queue;
  const pending = new Set(updated.filter(item => item.status === 'pending').map(item => item.key));
  const possible = new Map((stored[PUBLICATION_REVIEW]?.possible || []).filter(item => pending.has(item.key)).map(item => [item.key, item]));
  for (const item of result.possible) possible.set(item.key, item);
  const review = {
    at: new Date().toISOString(), scanned: recent.items.length, pages: recent.pages, warning,
    count: result.published.length, published: result.published.slice(0, 100),
    possible: [...possible.values()]
  };
  await chrome.storage.local.set({ [PUBLICATION_REVIEW]: review, ...(result.changes.size ? { queue: updated } : {}) });
  if (warning && !manual) throw new Error(warning);
  return { queue: updated, review };
}

async function startCheckedAutopilot(msg, resume = false) {
  if (autoStartCtl) throw new Error('Duo AI sta già avviando o verificando il lotto.');
  const ctl = { stopped: false, phase: 'Leggo la coda…', jobId: msg.jobId };
  autoStartCtl = ctl;
  try {
    const state = await autopilot.state();
    if (state.running) throw new Error('Duo AI sta già lavorando.');
    const recover = resume && msg.retryFailed === true;
    if (resume && !state.canResume && !(recover && state.canRecover)) throw new Error('Nel lotto non restano annunci pronti da riprendere.');
    if (!resume && !state.ready) throw new Error('La coda non ha annunci pronti. Controlla la sezione «Da sistemare».');
    const [listings, matches, settings] = await Promise.all([
      repo.getAllListings(), repo.getAllMatches(), repo.loadSettings(),
    ]);
    const mode = resume ? state.mode : globalThis.CronoBridgeAutopilotCore.normalizeOptions(msg.options).mode;
    ctl.phase = 'Verifico gli annunci già pubblicati…';
    const { queue, review } = await verifyPublications(settings, ctl, { online: mode === 'publish' });
    const exclude = [...new Set([...(Array.isArray(msg.exclude) ? msg.exclude : []),
      ...duplicateQueueKeys(queue, { listings, matches }, settings), ...review.possible.map(item => item.key)])];
    if (ctl.stopped) throw new Error('Avvio interrotto.');
    ctl.phase = 'Apro il modulo Vinted…';
    const bookSource = msg.sourceCategoryId === '267' && Array.isArray(msg.onlyKeys);
    const run = resume ? await autopilot.resume(exclude, ctl, state.runId, recover) : await autopilot.start(msg.options, exclude, msg.onlyKeys, ctl, bookSource);
    if (ctl.stopped) { await autopilot.stop(); throw new Error('Avvio interrotto.'); }
    return run;
  } finally { autoStartCtl = null; }
}

const TOOL_PAGES = new Set(['dashboard', 'sidecar', 'exporter', 'smistatore', 'archivio', 'settings', 'ebay-photo']);

// Apre una pagina di CronoBridge, oppure ("vinted") il modulo "Vendi" di
// Vinted con il primo annuncio in coda: CronoBridge lo compila, tu pubblichi.
async function openTool(page) {
  if (page === 'vinted') {
    if (autoStartCtl || (await autopilot.state()).running) throw new Error('Il pilota automatico sta lavorando: mettilo in pausa prima.');
    const { queue = [], cursor = 0, [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } =
      await chrome.storage.local.get(['queue', 'cursor', ARCHIVE_KEY, PUBLICATION_REVIEW]);
    const held = heldPublicationKeys(queue, archive, review);
    const ready = q => q?.status === 'pending' && !q.autoError && !held.has(q.key);
    // Senza questo, un annuncio già compilato una volta non si ricompila da solo.
    const at = ready(queue[cursor]) ? cursor : queue.findIndex(ready);
    if (at < 0) throw new Error('Nessun annuncio pronto in coda. Controlla la sezione «Da sistemare».');
    queue[at] = { ...queue[at], lastPrepareSignature: '', lastPrepareStartedAt: '', lastPrepareCompletedAt: '' };
    await chrome.storage.local.set({ queue, cursor: at, targetPlatform: 'vinted', workflowState: 'preparing', cronoBridgeWindowsClosed: false });
    await chrome.tabs.create({ url: 'https://www.vinted.it/items/new' });
    return { ok: true };
  }
  if (!TOOL_PAGES.has(page)) throw new Error('Pagina non disponibile');
  await chrome.tabs.create({ url: chrome.runtime.getURL(`cronobridge/${page}.html`) });
  return { ok: true };
}

// ---------------------------------------------------------------- Trasferimento dall'app su localhost

// Valori codificati dall'app: i Blob arrivano come { __blob: dataURL }.
async function decodeValue(v) {
  if (Array.isArray(v)) return Promise.all(v.map(decodeValue));
  if (v && typeof v === 'object') {
    if (typeof v.__blob === 'string') return (await fetch(v.__blob)).blob();
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = await decodeValue(x);
    return out;
  }
  return v;
}

// Copia nel database dell'estensione i dati dell'app aperta da localhost.
// Gli annunci già presenti e più recenti restano; il resto si sovrascrive.
async function importRecords(store, records) {
  if (!STORE_NAMES.includes(store)) throw new Error('Archivio sconosciuto');
  if (!Array.isArray(records) || records.length > 5000) throw new Error('Dati non validi');
  let list = await Promise.all(records.map(decodeValue));
  if (store === 'listings') {
    list = list.filter((l) => l && typeof l.id === 'string' && typeof l.platform === 'string');
    const kept = await Promise.all(list.map((l) => repo.getListing(l.id)));
    list = list.filter((l, i) => !kept[i] || (kept[i].updatedAt || '') <= (l.updatedAt || ''));
  }
  await putMany(store, list);
  return { saved: list.length };
}

async function importDone(msg) {
  await repo.setMeta('movedFrom', { origin: String(msg.origin || '').slice(0, 100), at: new Date().toISOString(), counts: msg.counts || null });
  notifyChange('all');
  startBackground({ manual: false }).catch(() => {});
  return { ok: true, listings: await repo.countListings() };
}

// ---------------------------------------------------------------- Lavoro in background

// I giri automatici (profili, verifiche, foto, confronto) si svolgono in un
// documento nascosto dell'estensione (app/worker.html), anche con DuoFind
// chiuso, finché Chrome è aperto. Una sveglia ogni 10 minuti controlla se c'è
// lavoro; il documento si chiude da solo quando ha finito.
const ALARM = 'duofind-auto';
const WORKER_URL = 'app/worker.html';
const WORKER_MAX_MS = 2 * 60 * 60 * 1000; // un giro dura minuti: oltre, il documento è bloccato
let creatingWorker = null;

async function ensureAlarm() {
  try {
    if (!(await chrome.alarms.get(ALARM))) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 10 });
  } catch (e) { console.warn('[DuoFind] sveglia non impostata', e); }
}

async function workerOpen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  return ctx.length > 0;
}

// Trasloco in un'altra cartella (app/js/services/move-folder.js): la copia
// vecchia non legge più i profili da sola (i dati nuovi andrebbero persi), la
// copia nuova aspetta la fine dell'importazione.
const MOVED_KEY = 'duofindMoved';
const IMPORTING_KEY = 'duofindImporting';
const JUST_MOVED_KEY = 'duofindJustMoved';

async function autoPaused() {
  const { [MOVED_KEY]: moved, [IMPORTING_KEY]: importing } = await chrome.storage.local.get([MOVED_KEY, IMPORTING_KEY]);
  return !!moved || (!!importing && Date.now() - Date.parse(importing.at) < 2 * 60 * 60 * 1000);
}

async function startBackground({ manual = false } = {}) {
  if (!manual) {
    if (await autoPaused()) return { paused: true };
    const [settings, lastUpdate, lastAttempt] = await Promise.all([
      repo.loadSettings(), repo.getMeta('lastUpdate'), repo.getMeta('lastAutomaticAttempt'),
    ]);
    if (!inventoryUpdateDue({ settings, lastUpdate, lastAttempt })) return { waiting: true };
  }
  const opened = await openWorker(`manual=${manual ? 1 : 0}`, { manual });
  return opened ? { started: true, manual } : { running: true, manual: !!(await backgroundState()).manual };
}

/** Apre il documento nascosto; false se sta già lavorando. */
async function openWorker(query, info) {
  if (await workerOpen()) {
    const { bg } = await chrome.storage.session.get('bg');
    // Documento rimasto aperto troppo a lungo: si chiude e si riparte.
    if (bg?.startedAt && Date.now() - bg.startedAt > WORKER_MAX_MS) await finishBackground();
    else return false;
  }
  if (creatingWorker) { await creatingWorker; return false; }
  creatingWorker = chrome.offscreen.createDocument({
    url: `${WORKER_URL}?${query}`,
    reasons: ['DOM_PARSER', 'BLOBS'],
    justification: 'Aggiornamento automatico dei tuoi annunci eBay e Vinted e confronto dei duplicati, anche con DuoFind chiuso',
  }).then(() => chrome.storage.session.set({ bg: { startedAt: Date.now(), ...info } }))
    .finally(() => { creatingWorker = null; });
  await creatingWorker;
  return true;
}

async function finishBackground(report) {
  await remote.backgroundDone(report);
  await chrome.storage.session.remove('bg');
  try { if (await workerOpen()) await chrome.offscreen.closeDocument(); } catch { /* già chiuso */ }
  // Gli annunci Vinted possono essere cambiati: si aggiorna l'armadio di CronoBridge.
  syncWardrobe().catch((e) => console.warn('[DuoFind] armadio non aggiornato', e));
  refreshActionBadge();
  return { ok: true };
}

// ---------------------------------------------------------------- Armadio di CronoBridge

const SEEN_KEY = 'duofindWardrobeSeen'; // ID Vinted che DuoFind conosceva all'ultimo collegamento
let wardrobeBusy = null;
let wardrobeTimer = null;

/**
 * Collega i dati di DuoFind e di CronoBridge (vedi wardrobe-link.js):
 * armadio ← annunci Vinted di DuoFind; DuoFind ← annunci letti nell'armadio
 * che non conosce; coppie confermate per gli annunci pubblicati con CronoBridge.
 */
function syncWardrobe() {
  if (!wardrobeBusy) wardrobeBusy = doSyncWardrobe().finally(() => { wardrobeBusy = null; });
  return wardrobeBusy;
}

async function doSyncWardrobe() {
  const keys = [SORTER_KEY, SORTER_META_KEY, PROFILE_KEY, ARCHIVE_KEY, SEEN_KEY];
  const saved = await chrome.storage.local.get(keys);
  const sorter = Array.isArray(saved[SORTER_KEY]) ? saved[SORTER_KEY] : [];
  const seen = new Set(Array.isArray(saved[SEEN_KEY]) ? saved[SEEN_KEY] : []);
  const res = { imported: 0, added: 0, updated: 0, removed: 0, linked: 0, items: 0 };

  // 1. Annunci dell'armadio che DuoFind non ha mai visto → in DuoFind.
  let listings = await repo.getAllListings();
  const known = new Set(listings.filter((l) => l.platform === 'vinted').map((l) => String(l.externalId)));
  const rows = sorter.filter((r) => { const id = sorterItemId(r); return id && !known.has(id) && !seen.has(id); })
    .map(listingRowFromSorter).filter(Boolean);
  const records = rows.map((row) => buildRecord(row, MAPPING, { platform: 'vinted', source: 'cronobridge' })).filter((b) => !b.error).map((b) => b.record);
  if (records.length) {
    const r = await repo.upsertListings(records, { source: 'cronobridge' });
    res.imported = r.added;
    listings = await repo.getAllListings();
  }

  // 2. Armadio ← annunci Vinted di DuoFind.
  const now = new Set(listings.filter((l) => l.platform === 'vinted').map((l) => String(l.externalId)));
  const forgotten = new Set([...seen].filter((id) => !now.has(id)));
  const m = mergeWardrobe(sorter, listings, new Date().toISOString(), forgotten);
  res.added = m.added; res.updated = m.updated; res.removed = m.removed; res.items = m.list.length;
  const write = { [SEEN_KEY]: [...now] };
  if (m.changed) {
    write[SORTER_KEY] = m.list;
    write[SORTER_META_KEY] = { ...(saved[SORTER_META_KEY] || {}), itemCount: m.list.length, linkedAt: new Date().toISOString() };
  }
  // Il profilo che apre CronoBridge è uno di quelli collegati in DuoFind.
  const profile = profileToOpen(saved[PROFILE_KEY], (await repo.loadSettings()).profiles?.vinted);
  if (profile !== (saved[PROFILE_KEY] || '')) write[PROFILE_KEY] = profile;
  await chrome.storage.local.set(write);

  // 3. Annunci eBay pubblicati su Vinted con CronoBridge → coppia confermata.
  const links = publishedLinks(saved[ARCHIVE_KEY]);
  if (links.length) {
    const ids = new Set(listings.map((l) => l.id));
    const decided = new Set((await repo.getAllDecisions()).map((d) => d.key));
    for (const { ebayId, vintedId } of links) {
      if (!ids.has(ebayId) || !ids.has(vintedId) || decided.has(pairKey(ebayId, vintedId))) continue;
      await repo.setDecision(ebayId, vintedId, 'confirmed', { reasons: [{ kind: 'info', text: 'Pubblicato su Vinted con CronoBridge' }] });
      res.linked++;
    }
  }
  await repo.setMeta('wardrobeLink', { at: new Date().toISOString(), ...res });
  return res;
}

// L'armadio o l'archivio di CronoBridge sono cambiati (una lettura del tuo
// armadio, una pubblicazione): si ricollega dopo qualche secondo.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !(changes[SORTER_KEY] || changes[ARCHIVE_KEY])) return;
  clearTimeout(wardrobeTimer);
  wardrobeTimer = setTimeout(() => { syncWardrobe().catch((e) => console.warn('[DuoFind] armadio non aggiornato', e)); }, 3000);
});

// ---------------------------------------------------------------- Aggiornamenti (GitHub)

const UPDATE_KEY = 'duofindUpdate';

// Repository predefinito: update.json nella cartella dell'estensione.
async function defaultRepo() {
  try {
    const r = await fetch(chrome.runtime.getURL('update.json'), { cache: 'no-store' });
    return normalizeRepo((await r.json()).repo);
  } catch { return ''; }
}

// Versione dei file su disco: diversa da quella in uso subito dopo l'installazione
// dei file nuovi (o se estrai a mano lo zip sopra la cartella).
async function diskVersion() {
  try {
    const r = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' });
    return String((await r.json()).version || '');
  } catch { return ''; }
}

async function updateState() {
  const current = chrome.runtime.getManifest().version;
  const [{ [UPDATE_KEY]: u = {}, [JUST_UPDATED_KEY]: just = null }, disk, fallback] = await Promise.all([
    chrome.storage.local.get([UPDATE_KEY, JUST_UPDATED_KEY]), diskVersion(), defaultRepo()]);
  const info = u.info && compareVersions(u.info.version, current) > 0 ? u.info : (u.info ? { ...u.info, newer: false } : null);
  return {
    current,
    name: chrome.runtime.getManifest().name, // nel documento nascosto getManifest non c'è
    disk,
    restartNeeded: !!disk && compareVersions(disk, current) > 0,
    repo: u.repo || fallback,
    repoFromFile: !u.repo && !!fallback,
    checkedAt: u.checkedAt || null,
    lastError: u.error || null,
    info,
    extensionId: chrome.runtime.id,
    justUpdated: just && just.to === current ? just : null,
  };
}

// ---------------------------------------------------------------- Riavvio dopo l'aggiornamento

// I file nuovi li scrive la pagina di DuoFind nella cartella dell'estensione
// (app/js/services/self-update.js, con il permesso dato dall'utente); qui si
// riavvia DuoFind, che poi si riapre da solo.
const JUST_UPDATED_KEY = 'duofindJustUpdated';

async function restartAfterUpdate(from, to, backup = '') {
  await chrome.storage.local.set({ [JUST_UPDATED_KEY]: { from, to, at: new Date().toISOString(), backup } });
  // La risposta arriva alla pagina prima del riavvio.
  setTimeout(() => chrome.runtime.reload(), 800);
  return { ok: true, updated: true, from, to, restarting: true };
}

// Dopo il riavvio: DuoFind si riapre (le sue schede si chiudono col riavvio).
async function reopenAfterUpdate() {
  const { [JUST_UPDATED_KEY]: updated, [JUST_MOVED_KEY]: moved } = await chrome.storage.local.get([JUST_UPDATED_KEY, JUST_MOVED_KEY]);
  const recent = (j) => j && Date.now() - Date.parse(j.at) < 10 * 60 * 1000;
  if (!recent(updated) && !recent(moved)) return;
  if (recent(moved)) await chrome.storage.local.remove(JUST_MOVED_KEY);
  const tabs = await chrome.tabs.query({ url: `${APP_URL}*` });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.tabs.reload(tabs[0].id);
  } else await openApp('#/dashboard');
}

async function setUpdateRepo(value) {
  const repo = value ? normalizeRepo(value) : '';
  if (value && !repo) throw new Error('Repository GitHub non valido: scrivilo come proprietario/nome');
  if (releaseCheck) await releaseCheck.catch(() => {});
  await chrome.storage.local.set({ [UPDATE_KEY]: { repo } });
  return repo ? checkUpdate({ force: true }) : updateState();
}

let releaseCheck = null;
function checkUpdate({ force = false } = {}) {
  if (!releaseCheck) releaseCheck = runReleaseCheck(force).finally(() => { releaseCheck = null; });
  return releaseCheck;
}

async function runReleaseCheck(force) {
  const { [UPDATE_KEY]: u = {} } = await chrome.storage.local.get(UPDATE_KEY);
  const repo = u.repo || (await defaultRepo());
  if (!repo) return updateState();
  if (!force && u.checkedAt && Date.now() - Date.parse(u.checkedAt) < CHECK_EVERY_MS) return updateState();
  const next = { ...u, checkedAt: new Date().toISOString() };
  await chrome.storage.local.set({ [UPDATE_KEY]: next });
  try {
    next.info = await fetchLatestRelease(repo, chrome.runtime.getManifest().version);
    next.error = null;
  } catch (e) {
    next.error = e.message;
  }
  await chrome.storage.local.set({ [UPDATE_KEY]: next });
  return updateState();
}

async function backgroundState() {
  const { bg } = await chrome.storage.session.get('bg');
  const open = await workerOpen();
  return { running: open, open, ...(bg || {}) };
}

// ---------------------------------------------------------------- DuoFind Remote

async function remoteCatalog() {
  const saved = await chrome.storage.local.get(['queue', ARCHIVE_KEY, PUBLICATION_REVIEW]);
  const [listings, matches, settings, shop, duo] = await Promise.all([
    repo.getAllListings(), repo.getAllMatches(), repo.loadSettings(), repo.getMeta(SHOP_CATALOG), autopilot.options(),
  ]);
  const held = heldPublicationKeys(saved.queue || [], saved[ARCHIVE_KEY], saved[PUBLICATION_REVIEW]);
  const queue = { ...queueSummary(saved.queue || [], held), history: publishedEbayHistory(saved[ARCHIVE_KEY]) };
  const result = buildCatalog({ listings, matches, settings, queue, shop, options: duo.options, vintedCatalog: duo.catalog });
  result.meta.counts.ready = queue.ready;
  return result;
}

// Quello che il telefono deve sapere sugli aggiornamenti. Si chiede a ogni
// battito: la risposta vale un minuto, o finché cambia qualcosa.
let updateSeen = null;
async function updateInfo() {
  if (updateSeen?.until > Date.now()) return updateSeen.value;
  const u = await updateState();
  const value = { latest: u.restartNeeded ? u.disk : u.info?.version || null, newer: u.restartNeeded || !!u.info?.newer, checked_at: u.checkedAt, error: u.lastError, folder: await folderState() };
  updateSeen = { value, until: Date.now() + 60e3 };
  return value;
}

// Letture in corso e ultime letture dei profili, per il telefono.
const reading = createReading({
  store: chrome.storage.session,
  alive: async (doc) => (doc ? (await chrome.runtime.getContexts({ documentIds: [doc] })).length > 0 : workerOpen()),
  async facts() {
    // La chiave dell'ultima «Sincronizzazione completa» è LAST_FULL_SYNC in app/js/services/full-sync.js.
    const [settings, lastSync, lastUpdate, lastAttempt, lastFull] = await Promise.all([repo.loadSettings(), ...['lastProfileSync', 'lastUpdate', 'lastAutomaticAttempt', 'lastFullSync'].map((k) => repo.getMeta(k))]);
    const p = profilesOf(settings);
    return readingFacts({
      profiles: ['ebay', 'vinted'].flatMap((site) => p[site].map((who) => ({ site, name: profileName(site, who), label: profileLabel(site, who) }))),
      lastSync, lastUpdate, lastAttempt, lastFull, auto: settings?.sync?.auto !== false, everyHours: syncIntervalHours(settings),
    });
  },
  changed: () => remote.changed(),
});

const remote = createRemote({
  updateInfo,
  reading: () => reading.view(),
  checkUpdate: async () => { const u = await checkUpdate({ force: true }); updateSeen = null; if (u.lastError) throw new Error(u.lastError); return u; },
  restart: async () => { const u = await updateState(); return restartAfterUpdate(u.current, u.disk); },
  startChecked: startCheckedAutopilot,
  starting: () => autoStartCtl?.phase || null,
  abortStart: () => { if (autoStartCtl) autoStartCtl.stopped = true; },
  verify: checkAutopilotPublications,
  openWorker,
  workerInfo: backgroundState,
  stopWorker: () => { const ch = new BroadcastChannel('duofind'); ch.postMessage({ type: 'bg-stop', from: 'remote' }); setTimeout(() => ch.close(), 500); },
  heldKeys: async () => {
    const { queue = [], [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } = await chrome.storage.local.get(['queue', ARCHIVE_KEY, PUBLICATION_REVIEW]);
    return heldPublicationKeys(queue, archive, review);
  },
  catalog: remoteCatalog,
});

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== ALARM) return;
  startBackground({ manual: false }).catch((e) => console.warn('[DuoFind] giro automatico non avviato', e));
  // La verifica GitHub è giornaliera anche se la sveglia locale è più frequente.
  checkUpdate().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  startBackground().catch(() => {});
  checkUpdate().catch(() => {});
});
chrome.runtime.onStartup.addListener(() => refreshActionBadge());
chrome.runtime.onInstalled.addListener(() => refreshActionBadge());
ensureAlarm();

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || typeof msg.type !== 'string' || !KNOWN.has(msg.type)) return false;
  if (!allowed(msg, sender)) { reply({ error: 'Richiesta non consentita' }); return false; }
  handle(msg, sender).then((r) => reply(r ?? {}), (e) => {
    console.error('[DuoFind]', msg.type, e);
    reply({ error: e?.message || String(e) });
  });
  return true;
});

chrome.runtime.onInstalled.addListener((d) => {
  if (d.reason === 'install') openApp('#/importa');
  // Dopo un aggiornamento (o un «Ricarica»): armadio ricollegato e stato aggiornato.
  if (d.reason === 'update') {
    chrome.storage.local.get(UPDATE_KEY).then(({ [UPDATE_KEY]: u }) => {
      if (u?.info && compareVersions(u.info.version, chrome.runtime.getManifest().version) <= 0) chrome.storage.local.set({ [UPDATE_KEY]: { ...u, info: { ...u.info, newer: false } } });
    }).catch(() => {});
    syncWardrobe().catch(() => {});
    reopenAfterUpdate().catch((e) => console.warn('[DuoFind] DuoFind non riaperto dopo l\'aggiornamento', e));
  }
});
