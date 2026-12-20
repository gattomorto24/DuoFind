// Aggiornamento dell'archivio, automatico (mentre DuoFind è aperto) o su
// richiesta ("Verifica stato"). Un giro:
//  1. profili: legge gli elenchi dei profili eBay/Vinted (se è ora o se lo
//     chiede l'utente) e aggiunge/aggiorna gli annunci;
//  2. verifica pagina per pagina solo ciò che serve: gli annunci spariti dai
//     profili, quelli delle piattaforme senza profilo (ogni N ore) e, nei giri
//     automatici, un gruppo di annunci di cui mancano le foto;
//  3. elimina gli annunci chiusi (vedi profile-sync.js, closedToDelete);
//  4. salva sul computer le foto non ancora salvate (un gruppo per giro).
// Tutto quello che impara resta nell'archivio: il giro successivo riparte da lì.

import * as repo from '../db/repo.js';
import { notifyChange } from '../db/db.js';
import { request as extensionRequest } from './extension-client.js';
import { startStatusCheck, dueForCheck, RETRY_AFTER_STOP_MS } from './status-check.js';
import { syncProfiles, syncDue, profilesOf, closedToDelete, deleteClosedListings } from './profile-sync.js';
import { needsPhotoVisit, archiveTargets, archivePhotos } from './photo-archive.js';
import { syncIntervalHours } from '../engine/defaults.js';

const ARCHIVE_BATCH = 400;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

let current = null;
export const updateRunning = () => current;

/** Annunci di cui si verifica lo stato pagina per pagina in questo giro. */
export function pageChecksFor({ listings, missing = [], settings, auto, now = Date.now() }) {
  const out = new Map();
  const hours = Number(settings?.statusCheck?.everyHours) || 24;
  // Spariti dal profilo: subito se l'ultimo stato veniva dal profilo,
  // altrimenti al massimo una volta ogni N ore (es. inserzioni esaurite).
  const dueMissing = new Set(dueForCheck(missing, hours, now).map((l) => l.id));
  for (const l of missing) if (l.availability?.method === 'profile' || dueMissing.has(l.id)) out.set(l.id, l);
  // Piattaforme senza profilo: verifica periodica di tutti gli annunci.
  const p = profilesOf(settings);
  const noProfile = ['ebay', 'vinted'].filter((k) => !p[k].length);
  if (noProfile.length && (settings?.statusCheck?.auto !== false || !auto)) {
    for (const l of dueForCheck(listings.filter((x) => noProfile.includes(x.platform)), hours, now)) out.set(l.id, l);
  }
  // Foto mancanti (solo nei giri automatici, a gruppi).
  if (auto && settings?.photos?.collect !== false) {
    const batch = Math.max(10, Number(settings?.photos?.batch) || 120);
    let n = 0;
    for (const l of listings) {
      if (n >= batch) break;
      if (!out.has(l.id) && needsPhotoVisit(l, now)) { out.set(l.id, l); n++; }
    }
  }
  return [...out.values()];
}

/** C'è lavoro per un giro automatico? */
export function inventoryUpdateDue({ settings, lastUpdate, lastAttempt, now = Date.now() }) {
  if (settings?.sync?.auto === false) return false;
  const updated = Date.parse(lastUpdate?.at) || 0;
  const attempted = Date.parse(lastAttempt) || 0;
  if (lastUpdate?.interrupted && now - updated < RETRY_AFTER_STOP_MS) return false;
  return now - Math.max(updated, attempted) >= syncIntervalHours(settings) * 3600000;
}

export function autoWork({ listings, settings, lastSync, lastUpdate, lastAttempt, now = Date.now() }) {
  if (!inventoryUpdateDue({ settings, lastUpdate, lastAttempt, now })) return null;
  const work = {
    sync: settings?.sync?.auto !== false && syncDue(settings, lastSync, now),
    checks: pageChecksFor({ listings, settings, auto: true, now }).length,
    archive: settings?.photos?.archive !== false ? archiveTargets(listings, settings, now).length : 0,
  };
  return work.sync || work.checks || work.archive ? work : null;
}

/**
 * Avvia un giro.
 * @param {{settings: object, manual?: boolean, extension?: object, request?: Function, sleep?: Function,
 *          onProgress?: Function, now?: number, minDelayMs?: number, cooldownMs?: number, fetchBlob?: Function}} opts
 * @returns {{done: Promise<object>, stop: Function}}
 */
export function startUpdate({
  settings, manual = false, extension = { available: true }, request = extensionRequest, sleep = sleepMs,
  onProgress = () => {}, now = Date.now(), minDelayMs, cooldownMs, fetchBlob,
}) {
  if (current) throw new Error('Aggiornamento già in corso');
  const ctl = { stopped: false };
  let check = null;
  const sum = { at: new Date(now).toISOString(), manual, sync: null, checks: null, deleted: 0, kept: 0, held: {}, archive: null, stops: {}, cancelled: false };
  const emit = (p) => onProgress(p);

  const done = (async () => {
    const started = Date.now();
    try {
      if (!manual) await repo.setMeta('lastAutomaticAttempt', sum.at);
      // 1. Profili
      const lastSync = await repo.getMeta('lastProfileSync');
      if (manual ? profilesOf(settings).ebay.length + profilesOf(settings).vinted.length > 0 : (settings?.sync?.auto !== false && syncDue(settings, lastSync, now))) {
        emit({ step: 'profili', phase: 'Lettura dei profili…' });
        sum.sync = await syncProfiles({ settings, request, sleep, ctl, minDelayMs, onProgress: (p) => emit({ step: 'profili', ...p }) });
        Object.assign(sum.stops, sum.sync.stops);
        notifyChange('listings');
      }
      // 2. Verifiche pagina per pagina
      if (!ctl.stopped) {
        const listings = await repo.getAllListings();
        const list = pageChecksFor({ listings, missing: sum.sync?.missing || [], settings, auto: !manual, now });
        if (list.length) {
          check = startStatusCheck({
            listings: list.filter((l) => !sum.stops[l.platform]), settings, request,
            sleep: sleep === sleepMs ? undefined : sleep, minDelayMs, cooldownMs,
            onProgress: (p) => emit({ step: 'pagine', ...p }),
          });
          sum.checks = await check.done;
          check = null;
          for (const [k, v] of Object.entries(sum.checks.stops || {})) sum.stops[k] = [sum.stops[k], v].filter(Boolean).join(' · ');
        }
      }
      // 3. Pulizia degli annunci chiusi
      if (!ctl.stopped && settings?.sync?.deleteClosed !== false) {
        const [listings, matches] = await Promise.all([repo.getAllListings(), repo.getAllMatches()]);
        const c = closedToDelete({ listings, matches, settings });
        sum.deleted = await deleteClosedListings(c.del);
        sum.kept = c.kept.length;
        sum.held = c.held;
      }
      // 4. Foto sul computer
      if (!ctl.stopped && settings?.photos?.archive !== false) {
        const targets = archiveTargets(await repo.getAllListings(), settings).slice(0, ARCHIVE_BATCH);
        if (targets.length) {
          sum.archive = await archivePhotos(targets, { settings, extension, fetchBlob, ctl, onProgress: (p) => emit({ step: 'foto', phase: `Foto salvate sul computer: ${p.done} di ${p.total}`, done: p.done, total: p.total }) });
        }
      }
    } finally {
      sum.durationMs = Date.now() - started;
      sum.interrupted = ctl.stopped || Object.keys(sum.stops).length > 0;
      current = null;
      try {
        await repo.setMeta('lastUpdate', {
          at: sum.at, durationMs: sum.durationMs, manual, interrupted: sum.interrupted, cancelled: sum.cancelled, stops: sum.stops,
          deleted: sum.deleted, kept: sum.kept, held: sum.held,
          sync: sum.sync ? { platforms: sum.sync.platforms, missing: sum.sync.missing.length } : null,
          checks: sum.checks ? { done: sum.checks.done, total: sum.checks.total, counts: sum.checks.counts, filled: sum.checks.filled } : null,
          archive: sum.archive ? { saved: sum.archive.saved, failed: sum.archive.failed, bytes: sum.archive.bytes } : null,
        });
      } catch { /* non critico */ }
      notifyChange('listings');
    }
    return sum;
  })();

  current = {
    done,
    stop: () => { sum.cancelled = true; ctl.stopped = true; check?.stop(); },
  };
  return current;
}
