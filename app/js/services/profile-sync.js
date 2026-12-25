// Sincronizzazione con i profili dell'utente su eBay e Vinted.
//
// Invece di aprire uno per uno migliaia di annunci, DuoFind legge l'elenco
// pubblico degli articoli in vendita dei profili indicati dall'utente
// (eBay: 240 inserzioni per pagina; Vinted: 20 articoli per pagina):
//  - gli annunci nuovi vengono aggiunti all'archivio;
//  - quelli presenti risultano attivi (o venduti/riservati, per Vinted);
//  - quelli in archivio che non compaiono più vengono aperti uno per uno
//    (pochi) per sapere se sono venduti, terminati o rimossi;
//  - gli annunci chiusi vengono poi eliminati dall'archivio (vedi
//    closedToDelete), tranne i duplicati ancora in vendita sull'altra
//    piattaforma, che restano finché non chiudi anche l'altro.
// Le assenze contano solo se l'elenco è stato letto per intero.

import * as repo from '../db/repo.js';
import { request as extensionRequest } from './extension-client.js';
import { parseSellerInput, parseSellerSearchHtml, sellerFromStoreHtml, SELLER_MAX_PAGES, SELLER_PAGE_SIZE, STORE_CATEGORY_MAX_PAGES } from '../import/ebay-seller.js';
import { parseVintedProfileInput, parseWardrobePage, WARDROBE_MAX_PAGES } from '../import/vinted-profile.js';
import { buildRecord } from '../import/records.js';
import { challengeOf, checkTarget, FINAL_STATES, isDenied } from './listing-status.js';
import { OTHER, accountKey, isOther, otherAccountListings } from './accounts.js';
import { clearReading, nextTry, savedReading, saveReading } from './ebay-reading.js';
import { readsSlowly, rememberSlow } from './status-check.js';
import { parallelPages, syncIntervalHours } from '../engine/defaults.js';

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

// eBay risponde anche 403 quando riceve troppe pagine: due pause più lunghe,
// poi ci si ferma. Una verifica anti-robot o un accesso da fare non si ritentano.
const refused = (r) => r?.status === 403 && isDenied(challengeOf(r.status, r.html || '', r.finalUrl || ''));
const MAX_REFUSALS = 2;
async function politely(fn, { sleep, ctl, onWait, denied = false, pauses = 0 }) {
  for (let slow = 0; ;) {
    const r = await fn();
    const no = denied && refused(r);
    if (r?.status !== 429 && !no) return r;
    if (++slow > (pauses || (no ? MAX_REFUSALS : MAX_SLOWDOWNS)) || ctl?.stopped) return { ...r, gaveUp: true };
    const ms = Math.max(Number(r.retryAfterMs) || 0, (no ? 180000 : 60000) * slow);
    // Attese lunghe a pezzi: così «Ferma» vale subito e chi guarda vede il tempo che manca.
    const step = ms > 60000 ? 20000 : ms;
    for (let left = ms; left > 0 && !ctl?.stopped; left -= step) { onWait?.(left); await sleep(Math.min(step, left)); }
    if (ctl?.stopped) return { ...r, gaveUp: true };
  }
}

// Le chiamate si sovrappongono durante il caricamento, con partenze distanziate.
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
  try { r = await request('sellerPage', { store: who.store, domain: who.domain }, 120000); } catch (e) { return { error: e.message }; }
  const problem = challengeOf(r.status || 0, r.html || '', r.finalUrl || '');
  if (r.status === 429 || refused(r)) return { blocked: true, refused: true, error: `eBay non concede altre pagine per ora (HTTP ${r.status})` };
  if (problem) return { blocked: true, error: `eBay: ${problem}. DuoFind non la aggira: apri eBay nel browser, completa l'eventuale verifica e riprova.` };
  if (r.status === 404 || r.status === 410) return { error: `Negozio eBay «${who.store}» non trovato: controlla il link` };
  if (r.status >= 400 || !r.status) return { error: `eBay ha risposto con un errore (HTTP ${r.status || 'nessuna risposta'})` };
  const user = sellerFromStoreHtml(r.html, who.store);
  if (!user) return { error: `Nella pagina del negozio «${who.store}» non trovo il nome utente del venditore: incolla il link del profilo (ebay.it/usr/…)` };
  return { who: { ...who, user } };
}

/**
 * Tutte le inserzioni in vendita di un venditore eBay.
 * `resume`: riparte da una lettura lasciata a metà (rilegge l'ultima pagina, nel
 * caso l'elenco sia scalato); `onSaved`: riceve il punto raggiunto a ogni pagina;
 * `pauses`: quante attese fare prima di rinunciare (0: quelle normali).
 * Con `refused: true` eBay non concede altre pagine per ora.
 * @returns {Promise<{items: object[], total: number|null, complete: boolean, pages: number, otherSellers: number, error?: string, blocked?: boolean}>}
 */
export async function readEbayProfile(whoIn, { request = extensionRequest, sleep = sleepMs, delayMs = 3000, onProgress = () => {}, ctl = {}, categoryId = "", storeCategory = null, onPage = null, parallel = 1, resume = null, onSaved = null, pauses = 0 } = {}) {
  const found = new Map((resume?.items || []).map((it) => [it.externalId, it]));
  const from = Math.max(1, resume?.page || 1);
  let total = resume?.total ?? null; let page = from; let otherSellers = 0;
  const maxPages = storeCategory ? STORE_CATEGORY_MAX_PAGES : SELLER_MAX_PAGES;
  let pageSize = SELLER_PAGE_SIZE;
  let who = resume?.user ? { ...whoIn, user: resume.user } : whoIn;
  let ahead = [];
  if (!who.user && who.store) {
    onProgress(`eBay: lettura del negozio ${who.store}`);
    const r = await resolveEbaySeller(who, { request });
    if (r.error) return finish(found, total, false, { pages: 0, otherSellers, error: r.error, blocked: !!r.blocked, refused: !!r.refused });
    who = r.who;
    await sleep(delayMs);
  }
  const fetchPage = (page) => Promise.resolve().then(() => request('sellerPage', {
    user: who.user, domain: who.domain, page, ...(categoryId ? { categoryId } : {}), ...(storeCategory ? { storeCategory } : {}), ...(parallel > 1 ? { delayMs } : {}),
  }, 120000));
  while (page <= maxPages) {
    if (ctl.stopped) return finish(found, total, false, { pages: page, otherSellers, stopped: true });
    onProgress(`eBay ${who.user}: pagina ${page}${total !== null ? ` · ${found.size} di ${total} inserzioni` : ''}`, { found: found.size, total });
    let r;
    try {
      if (!ahead.length && parallel > 1 && page > 1 && total > 0) {
        const last = Math.min(maxPages, page + parallel - 1, Math.max(page, Math.ceil(total / pageSize)));
        ahead = await pageWindow(page, last, { fetchPage, sleep, delayMs, ctl });
        if (ctl.stopped) return finish(found, total, false, { pages: page - 1, otherSellers, stopped: true });
      }
      if (ahead.length) {
        const response = ahead.shift();
        if (response?.error) throw response.error;
        r = response?.value;
      }
      // Pagine insieme rifiutate: si riprende da questa, una alla volta. Quelle
      // arrivate bene restano valide: chiederle di nuovo consumerebbe altre letture.
      const slowed = (x) => x?.status === 429 || refused(x);
      const early = slowed(r) ? r : null;
      if (early) { ahead = ahead.map((x) => (x?.value?.status === 200 && !slowed(x.value) ? x : null)); while (ahead.length && !ahead.at(-1)) ahead.pop(); parallel = 1; }
      if (!r || early) {
        let first = early;
        r = await politely(() => { const x = first; first = null; return x || fetchPage(page); }, {
          sleep, ctl, denied: true, pauses, onWait: (ms) => onProgress(`eBay chiede di rallentare: riprendo fra ${Math.round(ms / 1000)} s`),
        });
      }
    } catch (e) { return finish(found, total, false, { pages: page, otherSellers, error: e.message }); }
    if (ctl.stopped && r.gaveUp) return finish(found, total, false, { pages: page, otherSellers, stopped: true });
    if (r.status === 429 || refused(r)) return finish(found, total, false, { pages: page, otherSellers, refused: true, error: `eBay non concede altre pagine per ora (HTTP ${r.status})` });
    const problem = challengeOf(r.status, r.html || '', r.finalUrl || '');
    if (problem) return finish(found, total, false, { pages: page, otherSellers, blocked: true, error: `eBay: ${problem}. DuoFind non la aggira: apri eBay nel browser, completa l'eventuale verifica e riprova.` });
    if (r.status >= 400 || !r.status) return finish(found, total, false, { pages: page, otherSellers, error: `eBay ha risposto con un errore (HTTP ${r.status || 'nessuna risposta'})` });
    if (storeCategory) {
      let actual = '';
      try { actual = new URL(r.finalUrl || r.url).searchParams.get('store_cat'); } catch { /* manca la URL verificabile */ }
      if (actual !== String(storeCategory.id)) {
        return finish(found, total, false, { pages: page, otherSellers, error: 'eBay ha aperto una pagina senza il filtro della categoria del negozio.' });
      }
    }
    const parsed = parseSellerSearchHtml(r.html, who);
    if (storeCategory && page === 1 && parsed.hasNext && parsed.items.length) pageSize = parsed.items.length;
    if (total === null || (resume && page === from && parsed.total !== null)) total = parsed.total;
    otherSellers += parsed.otherSellers;
    let fresh = 0;
    for (const it of parsed.items) {
      if (found.has(it.externalId)) continue;
      found.set(it.externalId, { externalId: it.externalId, title: it.title, price: it.price, condition: it.condition, url: it.url, images: it.image ? [it.image] : [], state: 'active' });
      fresh++;
    }
    if (onPage && await onPage([...found.values()], { page, total, hasNext: parsed.hasNext }) === false) {
      return finish(found, total, false, { pages: page, otherSellers, limited: true });
    }
    if (!parsed.hasNext) return finish(found, total, true, { pages: page, otherSellers });
    if (!fresh && !(resume && page === from)) return finish(found, total, false, { pages: page, otherSellers, error: 'eBay ha ripetuto la stessa pagina dell\'elenco' });
    if (onSaved) await onSaved({ user: who.user, page, total, items: [...found.values()] });
    page++;
    if (!ahead[0]) await sleep(delayMs);
  }
  return finish(found, total, false, { pages: page - 1, otherSellers, error: `elenco troppo lungo (oltre ${maxPages} pagine)` });
}

/**
 * Tutti gli articoli del profilo Vinted (compresi quelli venduti che il
 * profilo mostra ancora, con il loro stato).
 */
export async function readVintedProfile(who, { request = extensionRequest, sleep = sleepMs, delayMs = 4000, onProgress = () => {}, ctl = {}, strictCount = false, parallel = 1 } = {}) {
  const found = new Map();
  let total = null; let totalPages = null; let page = 1;
  let ahead = [];
  const fetchPage = (page) => Promise.resolve().then(() => request('vintedProfilePage', {
    memberId: who.memberId, domain: who.domain, page, ...(parallel > 1 ? { delayMs } : {}),
  }, 120000));
  while (page <= WARDROBE_MAX_PAGES) {
    if (ctl.stopped) return finish(found, total, false, { pages: page, stopped: true });
    onProgress(`Vinted ${who.login || who.memberId}: pagina ${page}${totalPages ? ` di ${totalPages}` : ''}${total !== null ? ` · ${found.size} di ${total} articoli` : ''}`, { found: found.size, total });
    let r;
    try {
      if (!ahead.length && parallel > 1 && page > 1 && totalPages >= page) {
        const last = Math.min(WARDROBE_MAX_PAGES, page + parallel - 1, totalPages);
        ahead = await pageWindow(page, last, { fetchPage, sleep, delayMs, ctl });
        if (ctl.stopped) return finish(found, total, false, { pages: page - 1, stopped: true });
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
    let fresh = 0;
    for (const it of parsed.items) if (!found.has(it.externalId)) { found.set(it.externalId, it); fresh++; }
    const last = !parsed.items.length || (totalPages !== null ? page >= totalPages : parsed.items.length < 20);
    if (last) {
      if (strictCount && total !== null && found.size < total) {
        return finish(found, total, false, { pages: page, error: 'Il guardaroba Vinted è stato letto solo in parte' });
      }
      return finish(found, total, true, { pages: page });
    }
    if (!fresh) return finish(found, total, false, { pages: page, error: 'Vinted ha ripetuto la stessa pagina dell\'elenco' });
    page++;
    if (!ahead.length) await sleep(delayMs);
  }
  return finish(found, total, false, { pages: page - 1, error: `elenco troppo lungo (oltre ${WARDROBE_MAX_PAGES} pagine)` });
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
 */
async function readEbayInSteps(who, options, settings) {
  const saved = await savedReading(who);
  const startedAt = saved?.startedAt || new Date().toISOString();
  const slow = await readsSlowly('ebay');
  let point = saved;
  const r = await readEbayProfile(who, {
    ...options, pauses: 1, resume: saved?.items?.length ? saved : null,
    ...(slow ? { parallel: 1, delayMs: options.delayMs * 2 } : {}),
    onSaved: async (p) => { point = { ...p, startedAt, tries: 0, retryAt: null }; await saveReading(who, point); },
  });
  if (r.refused) await rememberSlow('ebay');
  if (r.complete || (!r.error && !r.stopped)) { await clearReading(who); return r; }
  // Una verifica da completare a mano o «Ferma» non fanno ripartire niente da soli.
  const advanced = r.items.length > (saved?.items?.length || 0);
  const again = r.stopped || (r.blocked && !r.refused) ? { tries: 0, retryAt: null } : nextTry(saved?.tries, advanced);
  await saveReading(who, { page: 1, total: null, items: [], ...point, startedAt, ...again });
  if (r.refused) {
    const kept = r.items.length ? ` Ho tenuto ${r.total ? `${r.items.length} inserzioni su ${r.total}` : `${r.items.length} inserzioni`}` : ' Non ho ancora potuto leggere niente';
    const at = new Date(again.retryAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
    r.error += `.${kept}: ${settings?.sync?.auto === false ? 'quando premi «Aggiorna» riparto da lì' : `riprendo da solo verso le ${at}, dal punto in cui sono arrivato`}. Se non vuoi aspettare, carica il rapporto di eBay da «Importa».`;
  }
  return r;
}

/**
 * Legge i profili configurati e aggiorna l'archivio.
 * @returns {Promise<{at: string, platforms: object, missing: object[], stops: object}>}
 */
export async function syncProfiles({ settings, request = extensionRequest, sleep = sleepMs, onProgress = () => {}, ctl = {}, minDelayMs = 2000, platforms = ['ebay', 'vinted'] } = {}) {
  const profiles = profilesOf(settings);
  const delay = (k) => Math.max(minDelayMs, (Number(settings?.statusCheck?.delaySec?.[k]) || (k === 'ebay' ? 3 : 4)) * 1000);
  const listings = await repo.getAllListings();
  const byId = new Map(listings.map((l) => [l.id, l]));
  const report = { at: new Date().toISOString(), platforms: {}, missing: [], stops: {} };
  // Un rigo per profilo: chi guarda vede a che punto è ognuno.
  const rows = new Map(['ebay', 'vinted'].filter((k) => platforms.includes(k)).flatMap((site) => profiles[site].map((who) => [who, { site, name: profileName(site, who), state: 'waiting', found: 0, total: null }])));
  const say = (phase, who, patch) => { if (who) Object.assign(rows.get(who), patch); onProgress({ phase, profiles: [...rows.values()].map((r) => ({ ...r })) }); };

  for (const platform of ['ebay', 'vinted']) {
    if (!platforms.includes(platform)) continue;
    const list = profiles[platform];
    if (!list.length || ctl.stopped) continue;
    const res = { profiles: [], found: 0, total: 0, added: 0, updated: 0, complete: true, missing: 0 };
    const found = new Map();
    const ownerOf = new Map();
    const labels = [];
    for (const who of list) {
      const label = profileLabel(platform, who);
      labels.push(platform === 'ebay' ? (who.user || who.store) : (who.login || who.memberId));
      const options = { request, sleep, delayMs: delay(platform), onProgress: (t, seen) => say(t, who, { state: 'reading', ...seen }), ctl, parallel: parallelPages(settings, platform) };
      const r = platform === 'ebay' ? await readEbayInSteps(who, options, settings) : await readVintedProfile(who, { ...options, strictCount: true });
      say(`${NAME[platform]}: salvo gli annunci letti`, who, { state: r.complete ? 'done' : 'partial', found: r.items.length, total: r.total });
      res.profiles.push({ label, found: r.items.length, total: r.total, complete: r.complete, pages: r.pages, error: r.error || null });
      if (r.error) report.stops[platform] = [report.stops[platform], `${label}: ${r.error}`].filter(Boolean).join(' · ');
      if (!r.complete) res.complete = false;
      for (const it of r.items) if (!found.has(it.externalId)) { found.set(it.externalId, it); ownerOf.set(it.externalId, accountKey(platform, who)); }
      res.total += r.total || 0;
      if (ctl.stopped || r.error) { res.complete = false; break; }
    }

    const records = [];
    for (const it of found.values()) {
      const b = buildRecord({ ...it, platform }, MAPPING, { platform, source: SOURCE[platform] });
      if (b.error) continue;
      const old = byId.get(b.record.id);
      // Le foto già note (es. tutte quelle lette dalla pagina dell'annuncio)
      // non vengono sostituite dalla sola foto principale dell'elenco.
      if (old && (old.photos || []).length >= b.record.photos.length) delete b.record.photos;
      if (old) { delete b.record.source; delete b.record.status; }
      records.push(b.record);
    }
    res.found = records.length;
    res.live = records.filter((r) => found.get(r.externalId).state !== 'sold').length;
    const newCount = records.filter((r) => !byId.has(r.id)).length;
    let importId = null;
    if (newCount) {
      importId = await repo.addImport({ source: `profilo ${NAME[platform]}`, platform, fileName: `Profilo ${NAME[platform]}: ${labels.join(', ')}`, status: 'completata', counts: { rows: records.length, added: newCount } });
    }
    const up = await repo.upsertListings(records, { importId, source: SOURCE[platform] });
    res.added = up.added; res.updated = up.updated;
    if (importId) await repo.updateImport({ id: importId, date: report.at, source: `profilo ${NAME[platform]}`, platform, fileName: `Profilo ${NAME[platform]}: ${labels.join(', ')}`, status: 'completata', counts: { rows: records.length, added: up.added, updated: up.updated, unchanged: up.unchanged, errors: 0 } });

    const now = new Date().toISOString();
    await repo.setAvailability(records.map((r) => {
      const st = found.get(r.externalId).state || 'active';
      return [r.id, { state: st, detail: detailFor(platform, st, labels), checkedAt: now, method: 'profile', evidence: ['elenco del profilo'] }];
    }), { notify: false });
    await repo.patchListings(records.map((r) => [r.id, { owner: ownerOf.get(r.externalId) }]));
    // Il profilo Vinted indica tutte le foto dell'articolo: non serve aprirlo.
    if (platform === 'vinted') {
      await repo.patchListings(records.filter((r) => found.get(r.externalId).images.length).map((r) => [r.id, { photosCheckedAt: now }]));
    }
    if (res.complete) {
      const seen = new Set(records.map((r) => r.id));
      const gone = await settleAbsent({ platform, listings, seen, profiles: list, labels, at: report.at, now });
      Object.assign(res, { otherAccount: gone.others, setAside: gone.aside, missing: gone.missing.length });
      report.missing.push(...gone.missing);
    }
    report.platforms[platform] = res;
  }
  // Una lettura della sola Vinted non rende fresco anche l'elenco eBay.
  if (platforms.includes('ebay') && platforms.includes('vinted')) {
    await repo.setMeta('lastProfileSync', { at: report.at, platforms: report.platforms, stops: report.stops, interrupted: !!ctl.stopped || Object.keys(report.stops).length > 0 });
  } else if (platforms.includes('ebay')) await noteEbayRead(report.platforms.ebay, report.stops.ebay);
  // Ultima lettura completa per piattaforma: resta anche se un giro
  // successivo si ferma a metà (serve a «Da cancellare»).
  const complete = Object.entries(report.platforms).filter(([, r]) => r.complete).map(([k]) => k);
  if (complete.length) await noteComplete(Object.fromEntries(complete.map((k) => [k, report.platforms[k].live])), report.at);
  return report;
}

/**
 * Elenco letto per intero: cosa fare degli annunci che non ci sono.
 * @param {{platform: string, listings: object[], seen: Set<string>, profiles: object[], labels: string[], at: string, now: string}} p
 */
async function settleAbsent({ platform, listings, seen, profiles, labels, at, now, evidence = 'elenco del profilo letto per intero' }) {
  // Profilo cambiato: gli annunci dell'account di prima non sono spariti.
  const { aside: others, kept } = otherAccountListings({ platform, listings, seen, profiles, imports: await repo.listImports(), readAt: at });
  const otherIds = new Set([...others, ...kept].map((l) => l.id));
  const aside = others.filter((l) => !isOther(l));
  await repo.setAvailability(aside.map((l) => [l.id, {
    state: OTHER, detail: `Non è del profilo ${labels.join(', ')}, collegato adesso: DuoFind l'ha messo da parte`,
    checkedAt: now, method: 'profile-other', evidence: [evidence],
  }]), { notify: false });
  const missing = listings.filter((l) => l.platform === platform && checkTarget(l) && !seen.has(l.id) && !otherIds.has(l.id) && !FINAL_STATES.has(l.availability?.state));
  // DuoFind sa che c'erano: ora sono «Forse venduto» finché la pagina
  // dell'annuncio non dice di più. Non quelli che la pagina ha già
  // trovato nascosti o esauriti (nel profilo pubblico non compaiono).
  await repo.setAvailability(missing.filter((l) => !markedMissingBefore(l)).map((l) => [l.id, {
    state: 'missing', detail: `Non c'è più nel profilo ${labels.join(', ')}: probabilmente venduto o mancante`,
    checkedAt: now, method: 'profile-missing', evidence: [evidence],
  }]), { notify: false });
  return { others: others.length, aside: aside.length, missing };
}

async function noteComplete(live, at) {
  await repo.setMeta('lastCompleteRead', { ...((await repo.getMeta('lastCompleteRead')) || {}), ...Object.fromEntries(Object.keys(live).map((k) => [k, at])) });
  // Quanti annunci c'erano in questa lettura e in quella prima («Verifiche»).
  const reads = (await repo.getMeta('profileReads')) || {};
  for (const [k, n] of Object.entries(live)) reads[k] = { at, live: n, prev: reads[k] ? { at: reads[k].at, live: reads[k].live } : null };
  await repo.setMeta('profileReads', reads);
}

// Solo eBay (ripresa o rapporto): il resto dell'ultima lettura resta com'era.
async function noteEbayRead(res, stop) {
  const last = await repo.getMeta('lastProfileSync');
  const { ebay: before, ...stops } = last?.stops || {};
  if (stop) stops.ebay = stop;
  await repo.setMeta('lastProfileSync', { at: last?.at || new Date().toISOString(), platforms: { ...last?.platforms, ...(res ? { ebay: res } : {}) }, stops, interrupted: Object.keys(stops).length > 0 });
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
  await repo.patchListings(ids.map((id) => [id, { owner }]));
  const gone = await settleAbsent({ platform: 'ebay', listings, seen, profiles: [who], labels, at, now: at, evidence: 'rapporto delle inserzioni attive di eBay' });
  await noteComplete({ ebay: ids.length }, at);
  await clearReading(who);
  const known = new Set(listings.map((l) => l.id));
  await noteEbayRead({
    profiles: [{ label: profileLabel('ebay', who), found: ids.length, total: ids.length, complete: true, pages: 0, error: null }],
    found: ids.length, live: ids.length, total: ids.length, added: ids.filter((id) => !known.has(id)).length, updated: 0, complete: true,
    missing: gone.missing.length, otherAccount: gone.others, setAside: gone.aside,
  }, null);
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
