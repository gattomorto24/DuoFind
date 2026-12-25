// Verifica dello stato online degli annunci (attivo, venduto, terminato…).
// Le pagine eBay possono caricarsi in più schede con partenze distanziate.
// Vinted mantiene la propria cadenza per i controlli dei singoli annunci.
// Se un sito risponde "troppe richieste" (HTTP 429) la verifica rallenta;
// se mostra una verifica anti-robot o chiede di accedere, per quel sito si
// ferma e lo dice: DuoFind non tenta di aggirarla.

import * as repo from '../db/repo.js';
import { notifyChange } from '../db/db.js';
import { request as extensionRequest } from './extension-client.js';
import { checkTarget, stateInfo } from './listing-status.js';
import { normalizeImageUrl } from '../import/platforms.js';
import { repairStoredDescription } from '../import/ebay-page.js';
import { parallelPages } from '../engine/defaults.js';

const MIN_DELAY_MS = 2000;
const COOLDOWN_MS = 60000;
const MAX_SLOWDOWNS = 3;
// Dopo una verifica interrotta (blocco o 429) quella automatica aspetta almeno un'ora.
export const RETRY_AFTER_STOP_MS = 60 * 60 * 1000;

let current = null;
export const statusCheckRunning = () => current;

/** Annunci di cui si può verificare lo stato (eBay/Vinted con ID). */
export const checkableListings = (listings) => listings.filter((l) => checkTarget(l));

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
 *          sleep?: Function, minDelayMs?: number, cooldownMs?: number}} p
 *   request e sleep sono sostituibili nei test.
 * @returns {{stop: Function, done: Promise<object>, total: number}}
 */
export function startStatusCheck({
  listings, settings, onProgress = () => {}, request = extensionRequest, sleep = sleepFor,
  minDelayMs = MIN_DELAY_MS, cooldownMs = COOLDOWN_MS, readIsbn = true,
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
    total, done: 0, counts: {}, changed: [], filled: 0, problems: [], stops: {}, cancelled: false,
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
      ...(readIsbn && l.platform === 'ebay' && r.state === 'active' && cfg.fillMissing !== false ? { isbnCheckedAt: at } : {}),
    }]]).catch(() => {});
  }

  async function worker(platform) {
    const q = queues[platform];
    const name = platform === 'ebay' ? 'eBay' : 'Vinted';
    const delay = Math.max(minDelayMs, (Number(cfg.delaySec?.[platform]) || 4) * 1000);
    const parallel = platform === 'ebay' ? parallelPages(settings, platform) : 1;
    const active = new Set();
    const stopped = () => ctl.stopped || Boolean(sum.stops[platform]);
    for (let i = 0; i < q.length && !stopped(); i++) {
      if (active.size >= parallel) await Promise.race(active);
      if (stopped()) break;
      const { l, t } = q[i];
      phase[platform] = `${name} ${i + 1}/${q.length}`;
      emit();
      const task = visit(l, t).catch((error) => { stopAll(error.message || String(error)); }).finally(() => active.delete(task));
      active.add(task);
      if (parallel === 1) await task;
      if (i + 1 < q.length && !stopped()) await wait(delay);
    }
    await Promise.all(active);
    phase[platform] = '';

    async function visit(l, t) {
      for (let slowdowns = 0; !stopped(); slowdowns++) {
        let r;
        try {
          r = await request('checkListing', {
            platform: t.platform, externalId: t.externalId, url: t.url,
            ...(readIsbn ? {} : { readIsbn: false }),
            wantDescription: t.platform === 'ebay' && needsDescription(l) && cfg.fillMissing !== false,
          }, 90000);
          extensionFailures = 0;
        } catch (error) {
          if (++extensionFailures >= 3) {
            stopAll(`L'estensione DuoFind non risponde (${error.message}). Controlla che sia attiva, poi riprova.`);
            return;
          }
          r = { state: 'error', detail: error.message, checkedAt: new Date().toISOString() };
        }
        if (stopped()) return;
        if (r.state === 'ratelimited') {
          if (parallel > 1 || slowdowns >= MAX_SLOWDOWNS) {
            sum.stops[platform] = `${name} chiede di rallentare: verifica sospesa. Riprova più tardi.`;
            return;
          }
          const ms = Math.max(Number(r.retryAfterMs) || 0, cooldownMs * (slowdowns + 1));
          phase[platform] = `${name} chiede di rallentare: pausa di ${Math.round(ms / 1000)} s`;
          emit();
          await wait(ms);
          continue;
        }
        if (r.state === 'blocked') {
          sum.stops[platform] = `${r.detail}. DuoFind non la aggira: apri ${name} nel browser, completa l'eventuale verifica e riavvia il controllo.`;
          await save(l, r);
          return;
        }
        await save(l, r);
        sum.done++;
        emit();
        return;
      }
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
