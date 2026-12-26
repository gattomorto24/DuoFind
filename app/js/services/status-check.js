// Verifica dello stato online degli annunci (attivo, venduto, terminato…).
// Gli annunci eBay si aprono anche molti insieme, con partenze distanziate;
// Vinted va una pagina alla volta.
// Se Vinted chiede di rallentare (HTTP 429) o rifiuta altre pagine (HTTP 403)
// DuoFind aspetta qualche minuto e riprende più piano; se continua, si ferma.
// Se lo fa eBay, l'estensione non apre più le sue pagine per almeno mezz'ora
// (extension/reader/pace.js): ci si ferma subito, oppure si aspetta lì chi ha
// tempo (`patient`, la sincronizzazione completa). Se un sito mostra una verifica anti-robot o chiede di
// accedere si ferma subito e lo dice: DuoFind non tenta di aggirarla.

import * as repo from '../db/repo.js';
import { notifyChange } from '../db/db.js';
import { request as extensionRequest } from './extension-client.js';
import { checkTarget, stateInfo } from './listing-status.js';
import { isOther } from './accounts.js';
import { normalizeImageUrl } from '../import/platforms.js';
import { repairStoredDescription } from '../import/ebay-page.js';
import { pageDelay, parallelPages } from '../engine/defaults.js';
import { clock, refusalText } from './ebay-reading.js';

const MIN_DELAY_MS = 2000;
const COOLDOWN_MS = 60000;
const MAX_SLOWDOWNS = 3;
// Dopo un 403: pause lunghe, poche, e letture lente anche nei giri successivi.
const DENIED_PAUSE_MS = 3 * 60000;
const MAX_DENIED = 2;
const SLOW_FOR_MS = 12 * 3600 * 1000;
export const SLOW_READS = 'slowReadsAccount'; // { ebay: '<fino a quando>' }
export const readsSlowly = async (platform) => Date.parse((await repo.getMeta(SLOW_READS).catch(() => null))?.[platform] || 0) > Date.now();
export const rememberSlow = async (platform) => repo.setMeta(SLOW_READS, { ...(await repo.getMeta(SLOW_READS)), [platform]: new Date(Date.now() + SLOW_FOR_MS).toISOString() }).catch(() => {});
// Dopo una verifica interrotta (blocco o 429) quella automatica aspetta almeno un'ora.
export const RETRY_AFTER_STOP_MS = 60 * 60 * 1000;

let current = null;
export const statusCheckRunning = () => current;

/** Annunci di cui si può verificare lo stato (eBay/Vinted con ID). */
export const checkableListings = (listings) => listings.filter((l) => checkTarget(l) && !isOther(l));

/**
 * Annunci da verificare: mai verificati o verificati (o tentati senza
 * successo) da più di `hours` ore.
 */
export function dueForCheck(listings, hours, now = Date.now()) {
  const maxAge = Math.max(1, Number(hours) || 24) * 3600 * 1000;
  return checkableListings(listings).filter((l) => {
    const a = l.availability;
    const last = Math.max(a?.checkedAt ? Date.parse(a.checkedAt) : 0, a?.lastError?.at ? Date.parse(a.lastError.at) : 0);
    return !last || now - last >= maxAge;
  });
}

function sleepFor(ms, ctl) {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); ctl.wake.delete(done); resolve(); };
    const timer = setTimeout(done, ms);
    ctl.wake.add(done);
  });
}

// Completa i dati mancanti (titolo, prezzo) con quelli della pagina, senza
// sostituire quelli già presenti. Le foto: se la pagina ne mostra più di
// quante ne sono note (es. report CSV di eBay senza foto, o la sola foto
// principale dell'elenco del profilo), si prende l'elenco completo; hash e
// copie già salvate delle foto note restano.
const needsDescription = (l) => !(l.platform === 'ebay' ? repairStoredDescription(l.description) : l.description);
async function fillMissing(l, data, { fields = true, photos = true } = {}) {
  const rec = { id: l.id, platform: l.platform, externalId: l.externalId };
  let filled = false;
  if (fields && !l.title && data.title) { rec.title = data.title; filled = true; }
  if (fields && !l.isbn && data.isbn) { rec.isbn = data.isbn; filled = true; }
  if (fields && !Number.isInteger(l.price) && Number.isInteger(data.price)) { rec.price = data.price; rec.currency = data.currency || l.currency || 'EUR'; filled = true; }
  if (fields && needsDescription(l) && typeof data.description === 'string' && data.description.trim()) { rec.description = data.description.trim().slice(0, 20000); filled = true; }
  const known = l.photos || [];
  const ownFiles = known.some((p) => p.name);
  if (photos && !ownFiles && (data.images?.length || 0) > known.length) {
    rec.photos = data.images.map((url) => ({ url: normalizeImageUrl(url) }));
    filled = true;
  }
  if (!filled) return false;
  await repo.upsertListings([rec], { source: l.source || null });
  return true;
}

/**
 * Avvia la verifica.
 * @param {{listings: object[], settings: object, onProgress?: Function, request?: Function,
 *          sleep?: Function, minDelayMs?: number, cooldownMs?: number, sheet?: boolean, onRead?: Function}} p
 *   patient: se eBay chiede una lunga pausa si aspetta, invece di fermarsi;
 *   sheet: conserva la scheda completa (descrizione, foto grandi, categoria) per la cartella dell'annuncio;
 *   onRead(id): l'annuncio è stato letto e salvato.
 *   request e sleep sono sostituibili nei test.
 * @returns {{stop: Function, done: Promise<object>, total: number}}
 */
export function startStatusCheck({
  listings, settings, onProgress = () => {}, request = extensionRequest, sleep = sleepFor,
  minDelayMs = MIN_DELAY_MS, cooldownMs = COOLDOWN_MS, readIsbn = true, patient = false, sheet = false, onRead = () => {},
}) {
  if (current) throw new Error('Verifica dello stato già in corso');
  const cfg = settings?.statusCheck || {};
  const started = Date.now();
  const queues = { ebay: [], vinted: [] };
  for (const l of listings) {
    const t = checkTarget(l);
    if (t && queues[t.platform]) queues[t.platform].push({ l, t });
  }
  const total = queues.ebay.length + queues.vinted.length;
  const sum = {
    total, done: 0, counts: {}, changed: [], read: [], filled: 0, problems: [], stops: {}, cancelled: false,
    startedAt: new Date(started).toISOString(),
  };
  const ctl = { stopped: false, wake: new Set() };
  const phase = { ebay: '', vinted: '' };
  const emit = () => onProgress({ done: sum.done, total, counts: { ...sum.counts }, phase: { ...phase } });
  const wait = (ms) => sleep(ms, ctl);
  let extensionFailures = 0;

  const stopAll = (why) => {
    ctl.stopped = true;
    if (why) sum.stops.all = why;
    [...ctl.wake].forEach((f) => f());
  };

  async function save(l, r) {
    const before = l.availability?.state || null;
    const saved = (await repo.setAvailability([[l.id, { ...r, method: r.method || 'page' }]], { notify: false })).get(l.id);
    sum.counts[r.state] = (sum.counts[r.state] || 0) + 1;
    if (stateInfo(r.state).transient) {
      if (sum.problems.length < 40) sum.problems.push(`${l.title || l.id}: ${r.detail}`);
      return;
    }
    if (before && saved && before !== saved.state) sum.changed.push({ id: l.id, from: before, to: saved.state });
    const collect = settings?.photos?.collect !== false;
    if ((cfg.fillMissing !== false || collect) && r.data) {
      try { if (await fillMissing(l, r.data, { fields: cfg.fillMissing !== false, photos: collect })) sum.filled++; } catch (e) { sum.problems.push(`${l.title || l.id}: dati non aggiornati (${e.message})`); }
    }
    // La pagina è stata letta: le foto di questo annuncio sono complete
    // (anche se non ne ha, o se è chiuso), non serve riaprirlo per le foto.
    // Pagina non interpretata: si riprova più avanti, senza bloccare gli altri.
    const at = new Date().toISOString();
    await repo.patchListings([[l.id, {
      ...(r.state === 'unknown' && !r.data?.images?.length ? { photosTriedAt: at } : { photosCheckedAt: at, ...(l.platform === 'ebay' ? { galleryReadAt: at } : {}) }),
      ...(readIsbn && l.platform === 'ebay' && r.state === 'active' && cfg.fillMissing !== false ? { isbnCheckedAt: at, bookDataCheckedAt: at } : {}),
      ...(sheet && r.data ? { sheet: { at, description: String(r.data.description || '').trim().slice(0, 20000), photos: r.data.fullImages || r.data.images || [], category: r.data.category || [] } } : {}),
      ...(l.platform === 'ebay' && r.data?.bookSpecs ? { bookSpecs: r.data.bookSpecs } : {}),
      ...(l.platform === 'ebay' && r.data?.sellerNote ? { sellerNote: r.data.sellerNote } : {}),
    }]]).catch(() => {});
    sum.read.push(l.id);
    onRead(l.id);
  }

  async function worker(platform) {
    const q = queues[platform];
    if (!q.length) return;
    const name = platform === 'ebay' ? 'eBay' : 'Vinted';
    let delay = pageDelay(settings, platform, minDelayMs);
    let parallel = parallelPages(settings, platform);
    let slowed = false;
    const slowDown = () => { if (!slowed) { slowed = true; parallel = 1; delay *= 2; } };
    if (await readsSlowly(platform)) slowDown();
    const active = new Set();
    const stopped = () => ctl.stopped || Boolean(sum.stops[platform]);
    const pending = [...q];
    let hold = null; // pausa chiesta dal sito, uguale per tutte le pagine
    let incidents = 0; let inARow = 0; let denials = 0; let opened = 0;
    while (!stopped() && (pending.length || active.size)) {
      if (hold) { await hold; continue; }
      if (!pending.length || active.size >= parallel) { await Promise.race(active); continue; }
      const next = pending.shift();
      phase[platform] = `${name} ${Math.min(++opened, q.length)}/${q.length}`;
      emit();
      const task = visit(next.l, next.t)
        .then((read) => { if (!read) { pending.unshift(next); opened--; } }) // si rilegge dopo la pausa
        .catch((error) => { stopAll(error.message || String(error)); })
        .finally(() => active.delete(task));
      active.add(task);
      if (parallel === 1) await task;
      if (pending.length && !stopped() && !hold) await wait(delay);
    }
    await Promise.all(active);
    phase[platform] = '';

    // Il conto alla rovescia tiene informato chi guarda (e sveglio il service worker).
    async function pause(ms, why) {
      const step = ms > 60000 ? 20000 : ms;
      for (let left = ms; left > 0 && !stopped(); left -= step) {
        phase[platform] = `${why}: riprendo fra ${left > 90000 ? `${Math.ceil(left / 60000)} min` : `${Math.round(left / 1000)} s`}`;
        emit();
        await wait(Math.min(step, left));
      }
    }

    // Il sito vuole meno pagine: pausa e poi più piano, oppure ci si ferma.
    async function giveRoom(r, seen) {
      if (seen !== incidents) return undefined; // pagina partita prima della pausa già decisa
      incidents++;
      const text = refusalText({ ...r, status: r.httpStatus || 429 });
      inARow++;
      if (r.resting) {
        await rememberSlow(platform);
        if (patient && inARow <= MAX_SLOWDOWNS) { slowDown(); return waitThen(Number(r.retryAfterMs) || cooldownMs, text); }
        sum.stops[platform] = `${text}: riprova dopo le ${clock(Date.now() + (Number(r.retryAfterMs) || 0))}. È un limite temporaneo del sito e DuoFind non lo aggira.`;
        return undefined;
      }
      if (r.denied) denials++;
      if (inARow > (r.denied ? MAX_DENIED : MAX_SLOWDOWNS) || denials > MAX_DENIED * 2) {
        sum.stops[platform] = r.denied
          ? `${name} rifiuta altre letture (HTTP 403) anche dopo le pause: è un limite temporaneo del sito e DuoFind non lo aggira. Riprova fra un'ora; se continua, apri ${name} nel browser e completa l'eventuale verifica.`
          : `${name} chiede di rallentare: verifica sospesa. Riprova più tardi.`;
        if (r.denied) await save({ id: r.id }, r);
        return undefined;
      }
      slowDown();
      if (r.denied) await rememberSlow(platform);
      return waitThen(r.denied ? DENIED_PAUSE_MS * inARow : Math.max(Number(r.retryAfterMs) || 0, cooldownMs * inARow), `${name} ${r.denied ? 'rifiuta altre letture' : 'chiede di rallentare'}`);
    }

    function waitThen(ms, why) {
      hold = pause(ms, why).finally(() => { hold = null; });
      return hold;
    }

    /** Legge un annuncio; false se va riletto dopo la pausa. */
    async function visit(l, t) {
      const seen = incidents;
      let r;
      try {
        r = await request('checkListing', {
          platform: t.platform, externalId: t.externalId, url: t.url,
          ...(readIsbn ? {} : { readIsbn: false }),
          wantDescription: t.platform === 'ebay' && (sheet || (needsDescription(l) && cfg.fillMissing !== false)),
        }, 180000);
        extensionFailures = 0;
      } catch (error) {
        if (++extensionFailures >= 3) {
          stopAll(`L'estensione DuoFind non risponde (${error.message}). Controlla che sia attiva, poi riprova.`);
          return true;
        }
        r = { state: 'error', detail: error.message, checkedAt: new Date().toISOString() };
      }
      // «Ferma» mentre la pagina si apriva: se è stata letta si tiene, il resto no.
      if (stopped() && (r.denied || r.state === 'blocked' || stateInfo(r.state).transient)) return true;
      if (r.state === 'ratelimited' || r.denied) {
        await giveRoom({ ...r, id: l.id }, seen);
        return false;
      }
      if (r.signedOut) {
        sum.signedOut = true;
        sum.stops[platform] = `${r.detail}.`;
        return true;
      }
      if (r.state === 'blocked') {
        sum.stops[platform] = `${r.detail}. DuoFind non la aggira: apri ${name} nel browser, completa l'eventuale verifica e riavvia il controllo.`;
        await save(l, r);
        return true;
      }
      if (seen === incidents) inARow = 0; // una pagina partita prima della pausa non vale come ripresa
      await save(l, r);
      sum.done++;
      emit();
      return true;
    }
  }

  const done = (async () => {
    try {
      await Promise.all(['ebay', 'vinted'].map(worker));
    } finally {
      sum.durationMs = Date.now() - started;
      sum.at = new Date().toISOString();
      sum.interrupted = ctl.stopped || Object.keys(sum.stops).length > 0;
      current = null;
      // Chiude la finestra ridotta a icona usata per aprire le pagine eBay.
      if (queues.ebay.length) { try { await request('closeChecker', {}, 10000); } catch { /* non critico */ } }
      try {
        await repo.setMeta('lastStatusCheck', {
          at: sum.at, durationMs: sum.durationMs, total, done: sum.done, counts: sum.counts,
          changed: sum.changed.length, filled: sum.filled, interrupted: sum.interrupted, cancelled: sum.cancelled, stops: sum.stops,
        });
      } catch { /* non critico */ }
      notifyChange('listings');
    }
    return sum;
  })();

  current = {
    total,
    done,
    stop: () => { sum.cancelled = true; stopAll(null); },
  };
  return current;
}
