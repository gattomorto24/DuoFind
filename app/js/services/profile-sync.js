// Sincronizzazione con i profili dell'utente su eBay e Vinted.
//
// Invece di aprire uno per uno migliaia di annunci, DuoFind legge l'elenco
// pubblico degli articoli in vendita dei profili indicati dall'utente
// (eBay: 240 inserzioni per pagina, una pagina alla volta; Vinted: 20 articoli
// per pagina):
//  - gli annunci nuovi vengono aggiunti all'archivio;
//  - quelli presenti risultano attivi (o venduti/riservati, per Vinted);
//  - quelli in archivio che non compaiono più vengono aperti uno per uno
//    (pochi) per sapere se sono venduti, terminati o rimossi;
//  - gli annunci chiusi vengono poi eliminati dall'archivio (vedi
//    closedToDelete), tranne i duplicati ancora in vendita sull'altra
//    piattaforma, che restano finché non chiudi anche l'altro.
// Le assenze contano solo se l'elenco è stato letto per intero.
//
// Ogni pagina letta va subito in archivio, prima di chiedere la successiva, e
// il punto raggiunto si salva con lei: se il giro si interrompe per qualsiasi
// motivo non si perde niente e la volta dopo si riparte da lì.
//
// eBay sposta gli annunci da una pagina all'altra mentre si sfoglia: chi si
// ripete su due pagine ne ha fatto saltare un altro. DuoFind conta i ripetuti,
// rilegge le pagine a cavallo e, se qualcuno manca ancora, prima di dire
// «sparito» aspetta che l'annuncio manchi anche alla lettura dopo.

import * as repo from '../db/repo.js';
import { request as extensionRequest } from './extension-client.js';
import { parseSellerInput, sellerFromStoreHtml, sellerList, SELLER_MAX_PAGES, STORE_CATEGORY_MAX_PAGES } from '../import/ebay-seller.js';
import { parseVintedProfileInput, parseWardrobePage, WARDROBE_MAX_PAGES } from '../import/vinted-profile.js';
import { buildRecord } from '../import/records.js';
import { challengeOf, checkTarget, FINAL_STATES, isDenied } from './listing-status.js';
import { OTHER, accountKey, isOther, otherAccountListings } from './accounts.js';
import { ACCOUNT_STOP, clearReading, clock, nextTry, refusalText, savedReading, saveReading, SHORT_KEEP_MS } from './ebay-reading.js';
import { VINTED_PARALLEL, pageDelay, syncIntervalHours } from '../engine/defaults.js';

const KEYS = ['platform', 'externalId', 'url', 'title', 'price', 'currency', 'condition', 'brand', 'size', 'images'];
const MAPPING = Object.fromEntries(KEYS.map((k) => [k, k]));
const NAME = { ebay: 'eBay', vinted: 'Vinted' };
const SOURCE = { ebay: 'ebay-seller', vinted: 'vinted-profile' };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
// Quota minima dell'elenco letta rispetto al totale dichiarato dal sito
// perché le assenze vengano considerate.
const COMPLETE_RATIO = 0.9;
const MAX_SLOWDOWNS = 3;
const DELETED_LOG_MAX = 2000;
const PAGE_TIMEOUT_MS = 180000;
const LIST_PHOTOS = 4;
const TAIL = 20; // annunci già noti in fondo alla pagina che chiudono una lettura veloce
const MAX_BACK = 10; // pagine di eBay da ricontrollare al massimo

// ---------------------------------------------------------------- Profili

const lines = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/)).map((s) => String(s).trim()).filter(Boolean))];

/** Profili configurati nelle impostazioni (uno o più per piattaforma). */
export function profilesOf(settings) {
  const p = settings?.profiles || {};
  const ebay = lines(p.ebay).map((s) => ({ input: s, ...parseSellerInput(s) }));
  const vinted = lines(p.vinted).map((s) => ({ input: s, ...parseVintedProfileInput(s) }));
  return {
    ebay: ebay.filter((x) => !x.error),
    vinted: vinted.filter((x) => !x.error),
    errors: [...ebay.map((x) => ({ ...x, platform: 'ebay' })), ...vinted.map((x) => ({ ...x, platform: 'vinted' }))].filter((x) => x.error),
  };
}

/** Piattaforme per cui manca il profilo (e l'utente non ha detto di non usarle). */
export function missingProfiles(settings) {
  const p = profilesOf(settings);
  const skip = settings?.profiles?.skip || {};
  return ['ebay', 'vinted'].filter((k) => !p[k].length && !skip[k]);
}

/** Nome breve del profilo, per chi guarda l'avanzamento. */
export const profileName = (platform, who) => (platform === 'ebay' ? who.user || who.store : who.login || who.memberId) || '';
export const profileLabel = (platform, who) => (platform === 'ebay' ? `${who.user || `negozio ${who.store}`} (${who.domain})` : `${who.login || `membro ${who.memberId}`} (${who.domain})`);

/** È ora di risincronizzare? */
export function syncDue(settings, lastSync, now = Date.now()) {
  const p = profilesOf(settings);
  if (!p.ebay.length && !p.vinted.length) return false;
  if (!lastSync?.at) return true;
  return now - Date.parse(lastSync.at) >= syncIntervalHours(settings) * 3600000;
}

// ---------------------------------------------------------------- Lettura degli elenchi

// 403 senza verifica anti-robot: eBay non concede altre pagine per ora.
const refused = (r) => r?.status === 429 || (r?.status === 403 && isDenied(challengeOf(r.status, r.html || '', r.finalUrl || '')));

// Vinted: se chiede di rallentare si aspetta qui, poi si riprova.
async function politely(fn, { sleep, ctl, onWait }) {
  for (let slow = 0; ;) {
    const r = await fn();
    if (r?.status !== 429 || ++slow > MAX_SLOWDOWNS || ctl?.stopped) return r;
    const ms = Math.max(Number(r.retryAfterMs) || 0, 60000 * slow);
    // Attese lunghe a pezzi: così «Ferma» vale subito e chi guarda vede il tempo che manca.
    const step = ms > 60000 ? 20000 : ms;
    for (let left = ms; left > 0 && !ctl?.stopped; left -= step) { onWait?.(left); await sleep(Math.min(step, left)); }
    if (ctl?.stopped) return r;
  }
}

// Vinted: le chiamate si sovrappongono durante il caricamento, con partenze distanziate.
// Le risposte restano nell'ordine delle pagine, anche quando arrivano fuori ordine.
async function pageWindow(first, last, { fetchPage, sleep, delayMs, ctl }) {
  const active = [];
  let stop = false;
  for (let page = first; page <= last && !stop && !ctl.stopped; page++) {
    active.push(fetchPage(page).then((value) => {
      if (!value?.status || value.status >= 400 || challengeOf(value.status, value.html || '', value.finalUrl || '')) stop = true;
      return { value };
    }, (error) => {
      stop = true;
      return { error };
    }));
    if (page < last) await sleep(delayMs);
  }
  return Promise.all(active);
}

const finish = (found, total, natural, extra = {}) => ({
  items: [...found.values()], total,
  complete: natural && !extra.error && (total === null || found.size >= Math.floor(total * COMPLETE_RATIO)),
  ...extra,
});

/**
 * Negozio eBay (ebay.it/str/<nome>) -> nome utente del venditore, letto dalla
 * pagina pubblica del negozio.
 * @returns {Promise<{who: object}|{error: string, blocked?: boolean}>}
 */
export async function resolveEbaySeller(who, { request = extensionRequest } = {}) {
  if (who.user) return { who };
  let r;
  try { r = await request('sellerPage', { store: who.store, domain: who.domain }, PAGE_TIMEOUT_MS); } catch (e) { return { error: e.message }; }
  if (r.account) return { blocked: true, account: true, error: ACCOUNT_STOP };
  if (refused(r)) return { blocked: true, refused: true, retryAfterMs: r.retryAfterMs, error: refusalText(r) };
  const problem = challengeOf(r.status || 0, r.html || '', r.finalUrl || '');
  if (problem) return { blocked: true, error: `eBay: ${problem}. DuoFind non la aggira: apri eBay nel browser, completa l'eventuale verifica e riprova.` };
  if (r.status === 404 || r.status === 410) return { error: `Negozio eBay «${who.store}» non trovato: controlla il link` };
  if (r.status >= 400 || !r.status) return { error: `eBay ha risposto con un errore (HTTP ${r.status || 'nessuna risposta'})` };
  const user = sellerFromStoreHtml(r.html, who.store);
  if (!user) return { error: `Nella pagina del negozio «${who.store}» non trovo il nome utente del venditore: incolla il link del profilo (ebay.it/usr/…)` };
  return { who: { ...who, user } };
}

/**
 * Le inserzioni in vendita di un venditore eBay, una pagina alla volta. Al primo
 * rifiuto ci si ferma (`refused: true`): insistere peggiora le cose.
 * `resume`: riparte da una lettura lasciata a metà (rilegge l'ultima pagina, nel
 * caso l'elenco sia scalato); `onSaved`: riceve il punto raggiunto a ogni pagina;
 * `onItems`: riceve gli annunci nuovi di ogni pagina, prima di chiedere la successiva;
 * `exact`: rilegge le pagine in cui eBay ha fatto saltare qualche annuncio e in
 * `doubts` dice quanti potrebbero mancare ancora;
 * `known(id)`: lettura veloce. L'elenco comincia dai più recenti: ci si ferma
 * (`quick: true`) quando in fondo alla pagina ci sono solo annunci già noti.
 * @returns {Promise<{items: object[], total: number|null, complete: boolean, pages: number, otherSellers: number, doubts?: number, error?: string, blocked?: boolean}>}
 */
export async function readEbayProfile(whoIn, { request = extensionRequest, sleep = sleepMs, delayMs = 8000, onProgress = () => {}, ctl = {}, categoryId = '', storeCategory = null, onPage = null, resume = null, onSaved = null, onItems = null, exact = false, known = null } = {}) {
  const found = new Map((resume?.items || []).map((it) => [it.externalId, it]));
  const repeats = new Map(resume?.repeats || []); // pagina -> annunci già visti in quella prima
  const from = Math.max(1, resume?.page || 1);
  let total = resume?.total ?? null; let page = from; let otherSellers = 0;
  const maxPages = storeCategory ? STORE_CATEGORY_MAX_PAGES : SELLER_MAX_PAGES;
  let who = resume?.user ? { ...whoIn, user: resume.user } : whoIn;
  const end = (natural, extra = {}) => finish(found, total, natural, { pages: page, otherSellers, ...extra });
  if (!who.user && who.store) {
    onProgress(`eBay: lettura del negozio ${who.store}`);
    const r = await resolveEbaySeller(who, { request });
    if (r.error) return end(false, { ...r, pages: 0, blocked: !!r.blocked, refused: !!r.refused });
    who = r.who;
    await sleep(delayMs);
  }

  /** Apre la pagina n. { list } oppure { stop }: perché non si va avanti. */
  async function open(n) {
    let r;
    try {
      r = await request('sellerPage', { user: who.user, domain: who.domain, page: n, ...(categoryId ? { categoryId } : {}), ...(storeCategory ? { storeCategory } : {}) }, PAGE_TIMEOUT_MS);
    } catch (e) { return { stop: { error: e.message } }; }
    if (r.account) return { stop: { blocked: true, account: true, error: ACCOUNT_STOP } };
    if (refused(r)) return { stop: { refused: true, retryAfterMs: r.retryAfterMs, error: refusalText(r) } };
    const problem = challengeOf(r.status, r.html || '', r.finalUrl || '');
    if (problem) return { stop: { blocked: true, error: `eBay: ${problem}. DuoFind non la aggira: apri eBay nel browser, completa l'eventuale verifica e riprova.` } };
    if (r.status >= 400 || !r.status) return { stop: { error: `eBay ha risposto con un errore (HTTP ${r.status || 'nessuna risposta'})` } };
    if (storeCategory) {
      let actual = '';
      try { actual = new URL(r.finalUrl || r.url).searchParams.get('store_cat'); } catch { /* manca la URL verificabile */ }
      if (actual !== String(storeCategory.id)) return { stop: { error: 'eBay ha aperto una pagina senza il filtro della categoria del negozio.' } };
    }
    return { list: sellerList(r, who) };
  }

  /** Aggiunge gli annunci della pagina n; restituisce quelli nuovi. */
  function take(list, n) {
    const fresh = []; let again = 0;
    for (const it of list.items) {
      const seen = found.get(it.externalId);
      if (seen) { if (seen.page !== n) again++; continue; }
      const images = [...new Set([it.image, ...(it.more || [])].filter(Boolean))];
      const item = { externalId: it.externalId, title: it.title, price: it.price, condition: it.condition, url: it.url, images, ...(it.more ? { gallery: true } : {}), page: n, state: 'active' };
      found.set(it.externalId, item);
      fresh.push(item);
    }
    return { fresh, again };
  }

  for (; page <= maxPages; page++) {
    if (ctl.stopped) return end(false, { stopped: true });
    onProgress(`eBay ${who.user}: pagina ${page}${total !== null ? ` · ${found.size} di ${total} inserzioni` : ''}`, { found: found.size, total });
    const { list, stop } = await open(page);
    if (ctl.stopped && stop) return end(false, { stopped: true });
    if (stop) return end(false, stop);
    if (total === null || (resume && page === from && list.total !== null)) total = list.total;
    otherSellers += list.otherSellers;
    const last = list.items.slice(-TAIL);
    const enough = known && list.hasNext && last.length === TAIL && last.every((it) => known(it.externalId));
    const { fresh, again } = take(list, page);
    if (again) repeats.set(page, again); else repeats.delete(page);
    const stuck = !fresh.length && !(resume && page === from);
    // Prima il punto raggiunto, poi l'archivio: chi si ferma fra i due riprende
    // da qui e gli annunci del punto salvato vanno in archivio alla ripresa.
    if (onSaved && list.hasNext && !enough && !stuck) await onSaved({ user: who.user, page, total, items: [...found.values()], repeats: [...repeats] });
    if (onItems && fresh.length) await onItems(fresh);
    if (onPage && await onPage([...found.values()], { page, total, hasNext: list.hasNext }) === false) return end(false, { limited: true });
    if (enough) return end(false, { quick: true });
    if (!list.hasNext) break;
    if (stuck) return end(false, { error: 'eBay ha ripetuto la stessa pagina dell\'elenco' });
    if (ctl.stopped) return end(false, { stopped: true });
    await sleep(delayMs);
  }
  if (page > maxPages) { page = maxPages; return end(false, { error: `elenco troppo lungo (oltre ${maxPages} pagine)` }); }
  if (!exact) return end(true);

  // Un annuncio ripetuto a pagina N ne ha fatto saltare uno: di solito è finito
  // in fondo alla pagina prima, che quindi si rilegge (una volta sola).
  let doubts = [...repeats.values()].reduce((a, n) => a + n, 0);
  const back = [...repeats].sort((a, b) => b[1] - a[1]).slice(0, MAX_BACK).map(([n]) => n - 1).filter((n) => n > 0).sort((a, b) => a - b);
  for (const n of back) {
    if (doubts <= 0 || ctl.stopped) break;
    await sleep(delayMs);
    if (ctl.stopped) break;
    onProgress(`eBay ${who.user}: ricontrollo la pagina ${n} · ${found.size} inserzioni`, { found: found.size, total });
    const { list } = await open(n);
    if (!list) break; // l'elenco è già stato letto tutto: restano i dubbi
    const { fresh } = take(list, n);
    if (onItems && fresh.length) await onItems(fresh);
    doubts -= fresh.length;
  }
  // Il totale di eBay è spesso arrotondato per difetto («Più di 8.100»): se è più alto, manca di sicuro qualcuno.
  return end(true, { doubts: Math.max(0, doubts, (total || 0) - found.size) });
}

/**
 * Tutti gli articoli del profilo Vinted (compresi quelli venduti che il
 * profilo mostra ancora, con il loro stato). `resume`, `onSaved` e `onItems`
 * come per eBay; `restart: true` nel risultato: riprendere da qui non serve.
 */
export async function readVintedProfile(who, { request = extensionRequest, sleep = sleepMs, delayMs = 4000, onProgress = () => {}, ctl = {}, strictCount = false, parallel = 1, resume = null, onSaved = null, onItems = null } = {}) {
  const found = new Map((resume?.items || []).map((it) => [it.externalId, it]));
  const from = Math.max(1, resume?.page || 1);
  let total = null; let totalPages = null; let page = from;
  let ahead = [];
  const fetchPage = (page) => Promise.resolve().then(() => request('vintedProfilePage', {
    memberId: who.memberId, domain: who.domain, page, ...(parallel > 1 ? { delayMs } : {}),
  }, 120000));
  while (page <= WARDROBE_MAX_PAGES) {
    // «Ferma»: le pagine già arrivate si tengono, altre non se ne chiedono.
    if (ctl.stopped && !ahead.length) return finish(found, total, false, { pages: page, stopped: true });
    onProgress(`Vinted ${who.login || who.memberId}: pagina ${page}${totalPages ? ` di ${totalPages}` : ''}${total !== null ? ` · ${found.size} di ${total} articoli` : ''}`, { found: found.size, total });
    let r;
    try {
      if (!ahead.length && parallel > 1 && page > from && totalPages >= page) {
        const last = Math.min(WARDROBE_MAX_PAGES, page + parallel - 1, totalPages);
        ahead = await pageWindow(page, last, { fetchPage, sleep, delayMs, ctl });
        if (!ahead.length) return finish(found, total, false, { pages: page - 1, stopped: true });
      }
      if (ahead.length) {
        const response = ahead.shift();
        if (response.error) throw response.error;
        r = response.value;
      } else {
        r = await politely(() => fetchPage(page), {
          sleep, ctl, onWait: (ms) => onProgress(`Vinted chiede di rallentare: pausa di ${Math.round(ms / 1000)} s`),
        });
      }
    } catch (e) { return finish(found, total, false, { pages: page, error: e.message }); }
    if (r.status === 429) return finish(found, total, false, { pages: page, error: 'Vinted continua a chiedere di rallentare' });
    if (!r.json) {
      const problem = challengeOf(r.status || 0, r.html || '', r.finalUrl || '');
      if (problem) return finish(found, total, false, { pages: page, blocked: true, error: `Vinted: ${problem}. DuoFind non la aggira: apri Vinted nel browser, completa l'eventuale verifica e riprova.` });
      if (r.status === 404) return finish(found, total, false, { pages: page, error: `Profilo Vinted ${who.memberId} non trovato: controlla il link` });
      if (r.status === 401) return finish(found, total, false, { pages: page, error: 'Vinted non ha mostrato l\'elenco degli articoli (HTTP 401): apri Vinted nel browser e riprova' });
      return finish(found, total, false, { pages: page, error: `Vinted: ${r.error || `errore HTTP ${r.status || 'nessuna risposta'}`}` });
    }
    if (!Array.isArray(r.json.items)) return finish(found, total, false, { pages: page, error: 'Vinted ha restituito una risposta senza elenco degli articoli' });
    const parsed = parseWardrobePage(r.json, who);
    if (total === null) total = parsed.total;
    if (totalPages === null) totalPages = parsed.totalPages;
    const fresh = parsed.items.filter((it) => !found.has(it.externalId));
    for (const it of fresh) found.set(it.externalId, it);
    const last = !parsed.items.length || (totalPages !== null ? page >= totalPages : parsed.items.length < 20);
    const stuck = !fresh.length && !(resume && page === from);
    if (onSaved && !last && !stuck) await onSaved({ page, items: [...found.values()] });
    if (onItems && fresh.length) await onItems(fresh);
    if (last) {
      if (strictCount && total !== null && found.size < total) {
        return finish(found, total, false, { pages: page, restart: true, error: 'Il guardaroba Vinted è stato letto solo in parte' });
      }
      return finish(found, total, true, { pages: page });
    }
    if (stuck) return finish(found, total, false, { pages: page, restart: true, error: 'Vinted ha ripetuto la stessa pagina dell\'elenco' });
    page++;
    if (!ahead.length) await sleep(delayMs);
  }
  return finish(found, total, false, { pages: page - 1, restart: true, error: `elenco troppo lungo (oltre ${WARDROBE_MAX_PAGES} pagine)` });
}

// ---------------------------------------------------------------- Sincronizzazione

const detailFor = (platform, state, labels) => {
  const where = labels.join(', ');
  if (state === 'sold') return `${NAME[platform]}: venduto (dal profilo ${where})`;
  if (state === 'reserved') return `${NAME[platform]}: riservato (dal profilo ${where})`;
  if (state === 'hidden') return `${NAME[platform]}: nascosto (dal profilo ${where})`;
  return `${NAME[platform]}: in vendita nel profilo ${where}`;
};

// Già «Forse venduto» (resta la data di quando è sparito), oppure trovato
// nascosto o esaurito dalla pagina dell'annuncio.
const markedMissingBefore = (l) => {
  const a = l.availability || {};
  if (a.state === 'missing') return true;
  if ((a.state === 'hidden' || a.state === 'outofstock') && a.method !== 'profile') return true;
  // La pagina dell'annuncio l'ha trovato in vendita nelle ultime 24 ore.
  return a.state === 'active' && a.method === 'page' && Date.now() - (Date.parse(a.checkedAt || '') || 0) < 24 * 3600 * 1000;
};

/**
 * Il profilo eBay un pezzo per volta: riparte dal punto salvato, conserva ogni
 * pagina letta e, se eBay non ne concede altre, dice quando riprende da solo.
 * keep(annunci, da): li mette in archivio; `da`: vengono da una lettura
 * cominciata allora, quindi di solito ci sono già.
 */
async function readEbayInSteps(who, options, settings, known, keep) {
  const key = accountKey('ebay', who);
  const saved = await savedReading(key);
  const halfway = saved?.items?.length ? saved : null;
  const startedAt = saved?.startedAt || new Date().toISOString();
  let point = saved;
  if (halfway) await keep(halfway.items, startedAt);
  const r = await readEbayProfile(who, {
    ...options, exact: true, resume: halfway, known: halfway ? null : known, onItems: keep,
    onSaved: async (p) => { point = { ...p, startedAt, tries: 0, retryAt: null }; await saveReading(key, point); },
  });
  if (r.complete) return r; // il punto si toglie quando è registrata anche la lettura (syncProfiles)
  if (!r.error && !r.stopped) { await clearReading(key); return r; }
  // Una verifica da completare a mano o «Ferma» non fanno ripartire niente da soli.
  const advanced = r.items.length > (saved?.items?.length || 0);
  const again = r.stopped || (r.blocked && !r.refused) ? { tries: 0, retryAt: null } : nextTry(saved?.tries, advanced, r.retryAfterMs);
  await saveReading(key, { page: 1, total: null, items: [], ...point, startedAt, ...again });
  if (r.refused) {
    const kept = r.items.length ? ` Ho tenuto ${r.total ? `${r.items.length} inserzioni su ${r.total}` : `${r.items.length} inserzioni`}` : ' Non ho ancora potuto leggere niente';
    r.error += `.${kept}: ${settings?.sync?.auto === false ? 'quando premi «Aggiorna» riparto da lì' : `riprendo da solo verso le ${clock(again.retryAt)}, dal punto in cui sono arrivato`}. Se non vuoi aspettare, carica il rapporto di eBay da «Importa».`;
  }
  return r;
}

/** Il profilo Vinted, allo stesso modo. Ripreso a metà può averne saltato qualcuno: chi manca resta in dubbio. */
async function readVintedInSteps(who, options, keep) {
  const key = accountKey('vinted', who);
  const saved = await savedReading(key, { keepMs: SHORT_KEEP_MS });
  const startedAt = saved?.startedAt || new Date().toISOString();
  if (saved) await keep(saved.items, startedAt);
  const r = await readVintedProfile(who, { ...options, resume: saved, onItems: keep, onSaved: (p) => saveReading(key, { ...p, startedAt, retryAt: null }) });
  if (r.restart || (!r.complete && !r.error && !r.stopped)) await clearReading(key);
  return saved ? { ...r, doubts: 1 } : r;
}

/**
 * Legge i profili configurati e aggiorna l'archivio, una pagina alla volta.
 * quickHours: se l'ultima lettura intera di eBay è più recente di così, si
 * guardano solo le novità (una o due pagine): niente si considera sparito.
 * @returns {Promise<{at: string, platforms: object, missing: object[], stops: object}>}
 */
export async function syncProfiles({ settings, request = extensionRequest, sleep = sleepMs, onProgress = () => {}, ctl = {}, minDelayMs = 2000, platforms = ['ebay', 'vinted'], quickHours = 0 } = {}) {
  const profiles = profilesOf(settings);
  const listings = await repo.getAllListings();
  const byId = new Map(listings.map((l) => [l.id, l]));
  const report = { at: new Date().toISOString(), platforms: {}, missing: [], stops: {} };
  const before = (await repo.getMeta('lastProfileSync'))?.platforms?.ebay;
  const lastWhole = Date.parse((await repo.getMeta('lastCompleteRead'))?.ebay || '') || 0;
  const quickly = Boolean(before?.complete) && Date.now() - lastWhole < quickHours * 3600e3;
  // Un rigo per profilo: chi guarda vede a che punto è ognuno.
  const rows = new Map(['ebay', 'vinted'].filter((k) => platforms.includes(k)).flatMap((site) => profiles[site].map((who) => [who, { site, name: profileName(site, who), state: 'waiting', found: 0, total: null }])));
  const say = (phase, who, patch) => { if (who) Object.assign(rows.get(who), patch); onProgress({ phase, profiles: [...rows.values()].map((r) => ({ ...r })) }); };

  for (const platform of ['ebay', 'vinted']) {
    if (!platforms.includes(platform)) continue;
    const list = profiles[platform];
    if (!list.length || ctl.stopped) continue;
    const res = { profiles: [], found: 0, total: 0, added: 0, updated: 0, unchanged: 0, complete: true, missing: 0 };
    let doubts = 0;
    const labels = list.map((who) => (platform === 'ebay' ? (who.user || who.store) : (who.login || who.memberId)));
    const kept = new Map(); // ID dell'annuncio -> stato: già al sicuro in archivio
    let importId = null;
    const note = (counts) => ({ date: report.at, source: `profilo ${NAME[platform]}`, platform, fileName: `Profilo ${NAME[platform]}: ${labels.join(', ')}`, status: 'completata', counts });

    /** Mette in archivio gli annunci appena letti: dati, stato e account insieme. */
    const keep = async (items, owner, since = '') => {
      const now = new Date().toISOString();
      const records = []; const extra = new Map();
      for (const it of items) {
        const b = buildRecord({ ...it, platform }, MAPPING, { platform, source: SOURCE[platform] });
        if (b.error || kept.has(b.record.id)) continue;
        const { record } = b; const old = byId.get(record.id); const state = it.state || 'active';
        kept.set(record.id, state);
        // Ripresa: già salvato quando la pagina è stata letta (e magari cambiato dopo).
        if (since && old?.owner === owner && (old.availability?.checkedAt || '') >= since) continue;
        // Le foto già note (es. tutte quelle lette dalla pagina dell'annuncio)
        // non vengono sostituite dalla sola foto principale dell'elenco.
        if (old && (old.photos || []).length >= record.photos.length) delete record.photos;
        if (old) { delete record.source; delete record.status; }
        records.push(record);
        extra.set(record.id, {
          availability: { state, detail: detailFor(platform, state, labels), checkedAt: now, method: 'profile', evidence: ['elenco del profilo'] },
          patch: {
            owner, ...(old?.absentAt ? { absentAt: null } : {}),
            // L'elenco di eBay dà fino a quattro foto: se sono meno, sono tutte.
            ...(it.gallery ? (it.images.length < LIST_PHOTOS ? { photosCheckedAt: now } : { photosFromList: true }) : {}),
            // Il profilo Vinted indica tutte le foto dell'articolo: non serve aprirlo.
            ...(platform === 'vinted' && it.images.length ? { photosCheckedAt: now } : {}),
          },
        });
      }
      if (!records.length) return;
      if (importId === null && records.some((r) => !byId.has(r.id))) importId = await repo.addImport(note({ rows: kept.size, added: 0 }));
      const up = await repo.upsertListings(records, { importId, source: SOURCE[platform], extra });
      for (const k of ['added', 'updated', 'unchanged']) res[k] += up[k];
      if (importId !== null) await repo.updateImport({ id: importId, ...note({ rows: kept.size, added: res.added, updated: res.updated, unchanged: res.unchanged, errors: 0 }) });
    };

    for (const who of list) {
      const label = profileLabel(platform, who);
      const mine = accountKey(platform, who);
      const options = { request, sleep, delayMs: pageDelay(settings, platform, minDelayMs), onProgress: (t, seen) => say(t, who, { state: 'reading', ...seen }), ctl };
      const known = (id) => { const l = byId.get(`ebay:${id}`); return l?.owner === mine && l.availability?.state === 'active'; };
      const save = (items, since) => keep(items, mine, since);
      const r = platform === 'ebay' ? await readEbayInSteps(who, options, settings, quickly ? known : null, save) : await readVintedInSteps(who, { ...options, parallel: VINTED_PARALLEL, strictCount: true }, save);
      if (r.quick) res.quick = true;
      doubts += r.doubts || 0;
      say(`${NAME[platform]}: annunci letti e salvati`, who, r.quick ? { state: 'done', found: before.found || r.items.length, total: r.total } : { state: r.complete ? 'done' : 'partial', found: r.items.length, total: r.total });
      res.profiles.push({ label, found: r.items.length, total: r.total, complete: r.complete, pages: r.pages, error: r.error || null });
      if (r.error) report.stops[platform] = [report.stops[platform], `${label}: ${r.error}`].filter(Boolean).join(' · ');
      if (!r.complete && !r.quick) res.complete = false;
      res.total += r.total || 0;
      if (ctl.stopped || r.error) { res.complete = false; break; }
    }
    const now = new Date().toISOString();
    res.found = kept.size;
    res.live = [...kept.values()].filter((state) => state !== 'sold').length;
    if (res.quick) {
      // Lette solo le novità: i numeri dell'ultima lettura intera restano validi.
      Object.assign(res, { found: (before.found || 0) + res.added, live: (before.live || 0) + res.added, total: res.total || before.total, profiles: before.profiles || res.profiles, otherAccount: before.otherAccount });
    } else if (res.complete) {
      const seen = new Set(kept.keys());
      const gone = await settleAbsent({ platform, listings, seen, profiles: list, labels, at: report.at, now, unsure: doubts > 0 });
      Object.assign(res, { otherAccount: gone.others, setAside: gone.aside, missing: gone.missing.length, unsure: gone.unsure });
      report.missing.push(...gone.missing);
    }
    report.platforms[platform] = res;
    // Questo sito è finito: si registra subito, senza aspettare l'altro.
    // `lastCompleteRead` resta anche se un giro successivo si ferma a metà (serve a «Da cancellare»).
    if (res.complete && !res.quick) await noteComplete({ [platform]: res.live }, report.at);
    if (platforms.includes('ebay')) await noteRead(platform, res, report.stops[platform], platforms.includes('vinted') ? null : report.at);
    if (res.complete) for (const who of list) await clearReading(accountKey(platform, who));
  }
  // Una lettura della sola Vinted non rende fresco anche l'elenco eBay.
  if (platforms.includes('ebay') && platforms.includes('vinted')) {
    await repo.setMeta('lastProfileSync', { at: report.at, platforms: report.platforms, stops: report.stops, interrupted: !!ctl.stopped || Object.keys(report.stops).length > 0 });
  }
  return report;
}

/**
 * Elenco letto per intero: cosa fare degli annunci che non ci sono.
 * unsure: eBay può averne saltato qualcuno. Chi manca per la prima volta si
 * annota soltanto (absentAt) e conta come sparito se manca anche la prossima.
 * @param {{platform: string, listings: object[], seen: Set<string>, profiles: object[], labels: string[], at: string, now: string}} p
 */
async function settleAbsent({ platform, listings, seen, profiles, labels, at, now, evidence = 'elenco del profilo letto per intero', unsure = false }) {
  // Profilo cambiato: gli annunci dell'account di prima non sono spariti.
  const { aside: others, kept } = otherAccountListings({ platform, listings, seen, profiles, imports: await repo.listImports(), readAt: at });
  const otherIds = new Set([...others, ...kept].map((l) => l.id));
  const aside = others.filter((l) => !isOther(l));
  await repo.setAvailability(aside.map((l) => [l.id, {
    state: OTHER, detail: `Non è del profilo ${labels.join(', ')}, collegato adesso: DuoFind l'ha messo da parte`,
    checkedAt: now, method: 'profile-other', evidence: [evidence],
  }]), { notify: false });
  const absent = listings.filter((l) => l.platform === platform && checkTarget(l) && !seen.has(l.id) && !otherIds.has(l.id) && !FINAL_STATES.has(l.availability?.state));
  const first = unsure ? absent.filter((l) => !l.absentAt && !markedMissingBefore(l)) : [];
  await repo.patchListings(first.map((l) => [l.id, { absentAt: at }]));
  const waiting = new Set(first);
  const missing = absent.filter((l) => !waiting.has(l));
  // DuoFind sa che c'erano: ora sono «Forse venduto» finché la pagina
  // dell'annuncio non dice di più. Non quelli che la pagina ha già
  // trovato nascosti o esauriti (nel profilo pubblico non compaiono).
  await repo.setAvailability(missing.filter((l) => !markedMissingBefore(l)).map((l) => [l.id, {
    state: 'missing', detail: `Non c'è più nel profilo ${labels.join(', ')}: probabilmente venduto o mancante`,
    checkedAt: now, method: 'profile-missing', evidence: [evidence],
  }]), { notify: false });
  return { others: others.length, aside: aside.length, missing, unsure: first.length };
}

async function noteComplete(live, at) {
  await repo.setMeta('lastCompleteRead', { ...((await repo.getMeta('lastCompleteRead')) || {}), ...Object.fromEntries(Object.keys(live).map((k) => [k, at])) });
  // Quanti annunci c'erano in questa lettura e in quella prima («Verifiche»).
  const reads = (await repo.getMeta('profileReads')) || {};
  for (const [k, n] of Object.entries(live)) reads[k] = { at, live: n, prev: reads[k] ? { at: reads[k].at, live: reads[k].live } : null };
  await repo.setMeta('profileReads', reads);
}

// Un sito solo: il resto dell'ultima lettura resta com'era. firstAt: la data da
// scrivere se non se n'è mai finita una (null: la lettura dei profili è ancora da finire).
async function noteRead(platform, res, stop, firstAt) {
  const last = await repo.getMeta('lastProfileSync');
  const { [platform]: before, ...stops } = last?.stops || {};
  if (stop) stops[platform] = stop;
  await repo.setMeta('lastProfileSync', { at: last?.at || firstAt, platforms: { ...last?.platforms, [platform]: res }, stops, interrupted: Object.keys(stops).length > 0 });
}

// ---------------------------------------------------------------- Rapporto ufficiale di eBay

const REPORT_MAX_AGE_MS = 24 * 3600e3;
/** È il rapporto delle inserzioni attive di Seller Hub (e non quello degli ordini)? */
export const isActiveReport = (headers) => headers.some((h) => /available quantity|quantit\S* disponibil/i.test(h))
  && !headers.some((h) => /order number|numero (?:dell.)?ordine|buyer|acquirente/i.test(h));

/**
 * Il rapporto può valere come lettura completa del profilo eBay? Restituisce il
 * motivo per cui no, oppure null. ids: gli annunci del file (ebay:<numero>).
 */
export function reportProblem({ ids, listings, settings, fileAt, now = Date.now() }) {
  const profiles = profilesOf(settings).ebay;
  if (profiles.length !== 1) return profiles.length ? 'Hai collegato più profili eBay e il rapporto ne riguarda uno solo.' : 'Collega prima il tuo profilo eBay.';
  if (now - fileAt > REPORT_MAX_AGE_MS) return 'Il file ha più di un giorno: scaricane uno nuovo.';
  const inFile = new Set(ids);
  const known = listings.filter((l) => l.platform === 'ebay' && l.externalId && l.availability?.state === 'active');
  if (known.length >= 10 && known.filter((l) => inFile.has(l.id)).length < known.length / 2) return 'Manca più di metà degli annunci eBay che conosco: forse è di un altro account o non è completo.';
  return null;
}

/**
 * Rapporto delle inserzioni attive appena importato: vale come una lettura
 * completa del profilo, senza chiedere pagine a eBay.
 * @param {{ids: string[], listings: object[], settings: object}} p listings: l'archivio prima dell'importazione
 */
export async function applyEbayReport({ ids, listings, settings }) {
  const [who] = profilesOf(settings).ebay;
  const at = new Date().toISOString();
  const labels = [profileName('ebay', who)];
  const seen = new Set(ids);
  await repo.setAvailability(ids.map((id) => [id, { state: 'active', detail: detailFor('ebay', 'active', labels), checkedAt: at, method: 'profile', evidence: ['rapporto delle inserzioni attive di eBay'] }]), { notify: false });
  const owner = accountKey('ebay', who);
  await repo.patchListings(ids.map((id) => [id, { owner, absentAt: null }]));
  const gone = await settleAbsent({ platform: 'ebay', listings, seen, profiles: [who], labels, at, now: at, evidence: 'rapporto delle inserzioni attive di eBay' });
  await noteComplete({ ebay: ids.length }, at);
  await clearReading(owner);
  const known = new Set(listings.map((l) => l.id));
  await noteRead('ebay', {
    profiles: [{ label: profileLabel('ebay', who), found: ids.length, total: ids.length, complete: true, pages: 0, error: null }],
    found: ids.length, live: ids.length, total: ids.length, added: ids.filter((id) => !known.has(id)).length, updated: 0, complete: true,
    missing: gone.missing.length, otherAccount: gone.others, setAside: gone.aside,
  }, null, at);
  const update = await repo.getMeta('lastUpdate');
  if (update?.stops?.ebay || update?.resumeAt) {
    const { ebay: before, ...stops } = update.stops || {};
    await repo.setMeta('lastUpdate', { ...update, stops, resumeAt: null, interrupted: Boolean(update.cancelled) || Object.keys(stops).length > 0 });
  }
  return { active: ids.length, missing: gone.missing.length };
}

// ---------------------------------------------------------------- Pulizia

/**
 * Annunci chiusi (venduti, terminati, rimossi) da eliminare dall'archivio.
 * Restano quelli che fanno parte di un duplicato ancora in vendita
 * sull'altra piattaforma (DuoFind li segnala: chiudi anche l'altro).
 * Controllo di sicurezza: se per una piattaforma gli annunci da eliminare
 * superano la quota impostata, l'eliminazione aspetta una conferma.
 */
const MISSING_KEEP_DAYS = 30;

export function closedToDelete({ listings, matches, settings, force = false }) {
  const t = settings.thresholds;
  const twin = new Map();
  for (const m of matches) {
    if (m.status === 'rejected') continue;
    if (m.status === 'confirmed' || m.score >= t.probable) { twin.set(m.aId, m.bId); twin.set(m.bId, m.aId); }
  }
  const byId = new Map(listings.map((l) => [l.id, l]));
  const candidates = []; const kept = [];
  const old = (l) => Date.now() - (Date.parse(l.availability?.since || l.availability?.checkedAt || '') || Date.now()) > MISSING_KEEP_DAYS * 86400000;
  const gone = (x) => FINAL_STATES.has(x?.availability?.state) || x?.availability?.state === 'missing' || isOther(x);
  for (const l of listings) {
    const st = l.availability?.state;
    // «Forse venduto»: resta in memoria per un po' (serve a «Da cancellare»).
    if (!FINAL_STATES.has(st) && !(st === 'missing' && old(l))) continue;
    const other = byId.get(twin.get(l.id));
    if (other && !gone(other)) kept.push(l);
    else candidates.push(l);
  }
  const pct = Math.max(1, Number(settings?.sync?.safetyMax) || 20);
  const held = {};
  const del = [];
  for (const platform of new Set(candidates.map((l) => l.platform))) {
    const mine = candidates.filter((l) => l.platform === platform);
    const total = listings.filter((l) => l.platform === platform).length;
    if (!force && mine.length > Math.max(25, Math.floor((total * pct) / 100))) held[platform] = mine.length;
    else del.push(...mine);
  }
  return { del, kept, held };
}

/** Elimina gli annunci indicati e ne tiene traccia nel registro. */
export async function deleteClosedListings(list, reason = 'non più in vendita') {
  if (!list.length) return 0;
  await repo.deleteListings(list.map((l) => l.id));
  const at = new Date().toISOString();
  const log = (await repo.getMeta('deletedLog')) || [];
  const entries = list.map((l) => ({ at, id: l.id, platform: l.platform, externalId: l.externalId, title: l.title || null, state: l.availability?.state || null, reason }));
  await repo.setMeta('deletedLog', [...entries, ...log].slice(0, DELETED_LOG_MAX));
  return list.length;
}
