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
async function politely(fn, { sleep, ctl, onWait, denied = false }) {
  for (let slow = 0; ;) {
    const r = await fn();
    const no = denied && refused(r);
    if (r?.status !== 429 && !no) return r;
    if (++slow > (no ? MAX_REFUSALS : MAX_SLOWDOWNS) || ctl?.stopped) return { ...r, gaveUp: true };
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
  if (problem) return { blocked: true, error: `eBay: ${problem}. DuoFind non la aggira: apri eBay nel browser, completa l'eventuale verifica e riprova.` };
  if (r.status === 404 || r.status === 410) return { error: `Negozio eBay «${who.store}» non trovato: controlla il link` };
  if (r.status >= 400 || !r.status) return { error: `eBay ha risposto con un errore (HTTP ${r.status || 'nessuna risposta'})` };
  const user = sellerFromStoreHtml(r.html, who.store);
  if (!user) return { error: `Nella pagina del negozio «${who.store}» non trovo il nome utente del venditore: incolla il link del profilo (ebay.it/usr/…)` };
  return { who: { ...who, user } };
}

/**
 * Tutte le inserzioni in vendita di un venditore eBay.
 * @returns {Promise<{items: object[], total: number|null, complete: boolean, pages: number, otherSellers: number, error?: string, blocked?: boolean}>}
 */
export async function readEbayProfile(whoIn, { request = extensionRequest, sleep = sleepMs, delayMs = 3000, onProgress = () => {}, ctl = {}, categoryId = "", storeCategory = null, onPage = null, parallel = 1 } = {}) {
  const found = new Map();
  let total = null; let page = 1; let otherSellers = 0;
  const maxPages = storeCategory ? STORE_CATEGORY_MAX_PAGES : SELLER_MAX_PAGES;
  let pageSize = SELLER_PAGE_SIZE;
  let who = whoIn;
  let ahead = [];
  if (!who.user && who.store) {
    onProgress(`eBay: lettura del negozio ${who.store}`);
    const r = await resolveEbaySeller(who, { request });
    if (r.error) return finish(found, total, false, { pages: 0, otherSellers, error: r.error, blocked: !!r.blocked });
    who = r.who;
    await sleep(delayMs);
  }
  const fetchPage = (page) => Promise.resolve().then(() => request('sellerPage', {
    user: who.user, domain: who.domain, page, ...(categoryId ? { categoryId } : {}), ...(storeCategory ? { storeCategory } : {}), ...(parallel > 1 ? { delayMs } : {}),
  }, 120000));
  while (page <= maxPages) {
    if (ctl.stopped) return finish(found, total, false, { pages: page, otherSellers, stopped: true });
    onProgress(`eBay ${who.user}: pagina ${page}${total !== null ? ` · ${found.size} di ${total} inserzioni` : ''}`);
    let r;
    try {
      if (!ahead.length && parallel > 1 && page > 1 && total > 0) {
        const last = Math.min(maxPages, page + parallel - 1, Math.max(page, Math.ceil(total / pageSize)));
        ahead = await pageWindow(page, last, { fetchPage, sleep, delayMs, ctl });
        if (ctl.stopped) return finish(found, total, false, { pages: page - 1, otherSellers, stopped: true });
      }
      if (ahead.length) {
        const response = ahead.shift();
        if (response.error) throw response.error;
        r = response.value;
      }
      // Pagine insieme rifiutate: si riprende da questa, una alla volta.
      const early = r?.status === 429 || refused(r) ? r : null;
      if (early) { ahead = []; parallel = 1; }
      if (!r || early) {
        let first = early;
        r = await politely(() => { const x = first; first = null; return x || fetchPage(page); }, {
          sleep, ctl, denied: true, onWait: (ms) => onProgress(`eBay chiede di rallentare: riprendo fra ${Math.round(ms / 1000)} s`),
        });
      }
    } catch (e) { return finish(found, total, false, { pages: page, otherSellers, error: e.message }); }
    if (r.status === 429) return finish(found, total, false, { pages: page, otherSellers, error: 'eBay continua a chiedere di rallentare' });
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
    if (total === null) total = parsed.total;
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
    if (!fresh) return finish(found, total, false, { pages: page, otherSellers, error: 'eBay ha ripetuto la stessa pagina dell\'elenco' });
    page++;
    if (!ahead.length) await sleep(delayMs);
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
    onProgress(`Vinted ${who.login || who.memberId}: pagina ${page}${totalPages ? ` di ${totalPages}` : ''}${total !== null ? ` · ${found.size} di ${total} articoli` : ''}`);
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
 * Legge i profili configurati e aggiorna l'archivio.
 * @returns {Promise<{at: string, platforms: object, missing: object[], stops: object}>}
 */
export async function syncProfiles({ settings, request = extensionRequest, sleep = sleepMs, onProgress = () => {}, ctl = {}, minDelayMs = 2000, platforms = ['ebay', 'vinted'] } = {}) {
  const profiles = profilesOf(settings);
  const delay = (k) => Math.max(minDelayMs, (Number(settings?.statusCheck?.delaySec?.[k]) || (k === 'ebay' ? 3 : 4)) * 1000);
  const listings = await repo.getAllListings();
  const byId = new Map(listings.map((l) => [l.id, l]));
  const report = { at: new Date().toISOString(), platforms: {}, missing: [], stops: {} };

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
      const read = platform === 'ebay' ? readEbayProfile : readVintedProfile;
      const r = await read(who, {
        request, sleep, delayMs: delay(platform), onProgress: (t) => onProgress({ phase: t }), ctl,
        strictCount: platform === 'vinted', parallel: parallelPages(settings, platform),
      });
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
      // Profilo cambiato: gli annunci dell'account di prima non sono spariti.
      const { aside: others, kept } = otherAccountListings({ platform, listings, seen, profiles: list, imports: await repo.listImports(), readAt: report.at });
      const otherIds = new Set([...others, ...kept].map((l) => l.id));
      res.otherAccount = others.length;
      const aside = others.filter((l) => !isOther(l));
      res.setAside = aside.length;
      await repo.setAvailability(aside.map((l) => [l.id, {
        state: OTHER, detail: `Non è del profilo ${labels.join(', ')}, collegato adesso: DuoFind l'ha messo da parte`,
        checkedAt: now, method: 'profile-other', evidence: ['elenco del profilo letto per intero'],
      }]), { notify: false });
      const missing = listings.filter((l) => l.platform === platform && checkTarget(l) && !seen.has(l.id) && !otherIds.has(l.id) && !FINAL_STATES.has(l.availability?.state));
      res.missing = missing.length;
      report.missing.push(...missing);
      // DuoFind sa che c'erano: ora sono «Forse venduto» finché la pagina
      // dell'annuncio non dice di più. Non quelli che la pagina ha già
      // trovato nascosti o esauriti (nel profilo pubblico non compaiono).
      await repo.setAvailability(missing.filter((l) => !markedMissingBefore(l)).map((l) => [l.id, {
        state: 'missing', detail: `Non c'è più nel profilo ${labels.join(', ')}: probabilmente venduto o mancante`,
        checkedAt: now, method: 'profile-missing', evidence: ['elenco del profilo letto per intero'],
      }]), { notify: false });
    }
    report.platforms[platform] = res;
  }
  // Una lettura della sola Vinted non rende fresco anche l'elenco eBay.
  if (platforms.includes('ebay') && platforms.includes('vinted')) {
    await repo.setMeta('lastProfileSync', { at: report.at, platforms: report.platforms, stops: report.stops, interrupted: !!ctl.stopped || Object.keys(report.stops).length > 0 });
  }
  // Ultima lettura completa per piattaforma: resta anche se un giro
  // successivo si ferma a metà (serve a «Da cancellare»).
  const complete = Object.entries(report.platforms).filter(([, r]) => r.complete).map(([k]) => k);
  if (complete.length) {
    const prev = (await repo.getMeta('lastCompleteRead')) || {};
    await repo.setMeta('lastCompleteRead', { ...prev, ...Object.fromEntries(complete.map((k) => [k, report.at])) });
    // Quanti annunci c'erano in questa lettura e in quella prima («Verifiche»).
    const reads = (await repo.getMeta('profileReads')) || {};
    for (const k of complete) reads[k] = { at: report.at, live: report.platforms[k].live, prev: reads[k] ? { at: reads[k].at, live: reads[k].live } : null };
    await repo.setMeta('profileReads', reads);
  }
  return report;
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
