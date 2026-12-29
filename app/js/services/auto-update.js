// Aggiornamento dell'archivio, automatico (mentre DuoFind è aperto) o su
// richiesta ("Verifica stato"). Un giro:
//  1. profili: legge gli elenchi dei profili eBay/Vinted (se è ora o se lo
//     chiede l'utente) e aggiunge/aggiorna gli annunci;
//  2. verifica pagina per pagina solo ciò che serve: gli annunci spariti dai
//     profili, quelli delle piattaforme senza profilo (ogni N ore) e, nei giri
//     automatici, un gruppo di annunci di cui mancano le foto;
//  3. elimina gli annunci chiusi (vedi profile-sync.js, closedToDelete);
//  4. salva sul computer le foto non ancora salvate (un gruppo per giro).
// Tutto quello che impara va in archivio subito, annuncio per annuncio: se il giro
// si interrompe (anche con Chrome chiuso di colpo) il successivo riparte da lì.

import * as repo from '../db/repo.js';
import { notifyChange } from '../db/db.js';
import { request as extensionRequest } from './extension-client.js';
import { startStatusCheck, dueForCheck, readsSlowly, RETRY_AFTER_STOP_MS } from './status-check.js';
import { syncProfiles, syncDue, profilesOf } from './profile-sync.js';
import { needsPhotoVisit, archiveTargets, archivePhotos } from './photo-archive.js';
import { isOther, ownListings } from './accounts.js';
import { resumeTime } from './ebay-reading.js';
import { syncIntervalHours } from '../engine/defaults.js';

const ARCHIVE_BATCH = 400;
// Pagine eBay per le foto in un giro, finché eBay chiede di andare piano.
const SLOW_BATCH = 30;
// Un giro che non dà segni di vita da così tanto si è interrotto di colpo.
const LOST_AFTER_MS = 30 * 60e3;
const BEAT_MS = 5 * 60e3;
// Annunci spariti da aprire in un giro. Il profilo ha già detto che non ci sono
// più: la pagina serve solo a sapere perché, e può aspettare il giro dopo.
export const MISSING_BATCH = { ebay: 120, vinted: 40 };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

let current = null;
export const updateRunning = () => current;

/**
 * Annunci spariti dal profilo da aprire adesso e quanti restano per i giri
 * successivi. Prima quelli mai aperti da quando sono spariti, poi, al massimo
 * una volta ogni N ore, gli altri (es. inserzioni esaurite), dal più vecchio.
 */
export function missingChecks({ missing = [], settings, now = Date.now() }) {
  const hours = Number(settings?.statusCheck?.everyHours) || 24;
  const due = new Set(dueForCheck(missing, hours, now).map((l) => l.id));
  const never = (a) => a?.method === 'profile' || (a?.method === 'profile-missing' && !a.lastCheck && !a.lastError);
  const last = (a) => Math.max(...[a?.checkedAt, a?.lastCheck?.at, a?.lastError?.at].map((t) => Date.parse(t || '') || 0));
  const list = missing.filter((l) => never(l.availability) || due.has(l.id))
    .sort((x, y) => never(y.availability) - never(x.availability) || last(x.availability) - last(y.availability));
  const taken = {};
  const batch = list.filter((l) => { taken[l.platform] = (taken[l.platform] || 0) + 1; return taken[l.platform] <= (MISSING_BATCH[l.platform] ?? 40); });
  return { list: batch, later: list.length - batch.length };
}

/** Spariti che un giro interrotto non ha fatto in tempo ad aprire. */
export const leftUnopened = (listings) => listings.filter((l) => {
  const a = l.availability;
  return a?.state === 'missing' && a.method === 'profile-missing' && !a.lastCheck && !a.lastError && !isOther(l);
});

/** Annunci di cui si verifica lo stato pagina per pagina in questo giro. */
export function pageChecksFor({ listings: all, missing = [], settings, auto, now = Date.now() }) {
  const listings = ownListings(all);
  const out = new Map();
  const hours = Number(settings?.statusCheck?.everyHours) || 24;
  for (const l of missingChecks({ missing, settings, now }).list) out.set(l.id, l);
  // Piattaforme senza profilo: verifica periodica di tutti gli annunci.
  const p = profilesOf(settings);
  const noProfile = ['ebay', 'vinted'].filter((k) => !p[k].length);
  if (noProfile.length && (settings?.statusCheck?.auto !== false || !auto)) {
    for (const l of dueForCheck(listings.filter((x) => noProfile.includes(x.platform)), hours, now)) out.set(l.id, l);
  }
  // Foto mancanti (solo nei giri automatici, a gruppi). Non quelle di eBay:
  // l'aggiornamento non apre le sue pagine, si leggono quando si prepara l'annuncio.
  if (auto && settings?.photos?.collect !== false) {
    const batch = Math.max(10, Number(settings?.photos?.batch) || 120);
    let n = 0;
    for (const l of listings) {
      if (n >= batch) break;
      if (!out.has(l.id) && l.platform !== 'ebay' && needsPhotoVisit(l, now)) { out.set(l.id, l); n++; }
    }
  }
  return [...out.values()];
}

/** Una lettura eBay lasciata a metà va ripresa adesso? */
export const resumeDue = (lastUpdate, now = Date.now()) => Boolean(lastUpdate?.resumeAt) && Date.parse(lastUpdate.resumeAt) <= now;

/** C'è lavoro per un giro automatico? */
export function inventoryUpdateDue({ settings, lastUpdate, lastAttempt, now = Date.now() }) {
  if (settings?.sync?.auto === false) return false;
  const updated = Date.parse(lastUpdate?.at) || 0;
  const attempted = Date.parse(lastAttempt) || 0;
  if (resumeDue(lastUpdate, now) && now - attempted >= 20 * 60e3) return true;
  if (lastUpdate?.interrupted && now - updated < RETRY_AFTER_STOP_MS) return false;
  return now - Math.max(updated, attempted) >= syncIntervalHours(settings) * 3600000;
}

export function autoWork({ listings, settings, lastSync, lastUpdate, lastAttempt, now = Date.now() }) {
  if (!inventoryUpdateDue({ settings, lastUpdate, lastAttempt, now })) return null;
  const work = {
    sync: settings?.sync?.auto !== false && (syncDue(settings, lastSync, now) || resumeDue(lastUpdate, now)),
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
  // Segno di vita: se il giro muore senza poterlo dire, quello automatico
  // riprende da solo dopo mezz'ora e non il giorno dopo.
  let beatAt = 0; let beating = Promise.resolve();
  const beat = (previous) => {
    beatAt = Date.now();
    beating = beating.then(async () => repo.setMeta('lastUpdate', { ...(previous || await repo.getMeta('lastUpdate')), unfinished: { at: sum.at, manual }, resumeAt: new Date(Date.now() + LOST_AFTER_MS).toISOString() })).catch(() => {});
    return beating;
  };
  const emit = (p) => { if (Date.now() - beatAt > BEAT_MS) beat(); onProgress(p); };

  const done = (async () => {
    const started = Date.now();
    try {
      if (!manual) await repo.setMeta('lastAutomaticAttempt', sum.at);
      // 1. Profili
      const [lastSync, last] = await Promise.all([repo.getMeta('lastProfileSync'), repo.getMeta('lastUpdate')]);
      // Ripresa: si finisce il profilo eBay, senza rileggere Vinted (a meno che il giro sia morto a metà).
      const resuming = !manual && settings?.sync?.auto !== false && !syncDue(settings, lastSync, now) && resumeDue(last, now);
      await beat(last || {});
      if (manual ? profilesOf(settings).ebay.length + profilesOf(settings).vinted.length > 0 : resuming || (settings?.sync?.auto !== false && syncDue(settings, lastSync, now))) {
        emit({ step: 'profili', phase: 'Lettura dei profili…' });
        sum.sync = await syncProfiles({ settings, request, sleep, ctl, minDelayMs, quickHours: manual ? 1 : 20, ...(resuming && !last.unfinished ? { platforms: ['ebay'] } : {}), onProgress: (p) => emit({ step: 'profili', ...p }) });
        Object.assign(sum.stops, sum.sync.stops);
        notifyChange('listings');
      }
      // 2. Verifiche pagina per pagina
      if (!ctl.stopped) {
        const listings = await repo.getAllListings();
        const missing = sum.sync?.missing || [];
        if (last?.unfinished || last?.interrupted) {
          const have = new Set(missing.map((l) => l.id));
          missing.push(...leftUnopened(listings).filter((l) => !have.has(l.id)));
        }
        const gentle = !manual && await readsSlowly('ebay') ? { ...settings, photos: { ...settings.photos, batch: Math.min(SLOW_BATCH, Number(settings.photos?.batch) || SLOW_BATCH) } } : settings;
        const list = pageChecksFor({ listings, missing, settings: gentle, auto: !manual, now });
        if (list.length) {
          check = startStatusCheck({
            listings: list.filter((l) => !sum.stops[l.platform]), settings, request,
            sleep: sleep === sleepMs ? undefined : sleep, minDelayMs, cooldownMs,
            onProgress: (p) => emit({ step: 'pagine', ...p }),
          });
          sum.checks = await check.done;
          sum.checks.later = missingChecks({ missing, settings, now }).later;
          check = null;
          for (const [k, v] of Object.entries(sum.checks.stops || {})) sum.stops[k] = [sum.stops[k], v].filter(Boolean).join(' · ');
        }
      }
      // I record chiusi restano disponibili per confrontare i venduti.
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
      if (sum.sync) request('closeChecker', {}, 10000).catch(() => {}); // la finestra ridotta a icona
      try {
        await beating;
        await repo.setMeta('lastUpdate', {
          at: sum.at, durationMs: sum.durationMs, manual, interrupted: sum.interrupted, cancelled: sum.cancelled, stops: sum.stops,
          deleted: sum.deleted, kept: sum.kept, held: sum.held, resumeAt: await resumeTime(profilesOf(settings).ebay),
          sync: sum.sync ? { platforms: sum.sync.platforms, missing: sum.sync.missing.length } : null,
          checks: sum.checks ? { done: sum.checks.done, total: sum.checks.total, counts: sum.checks.counts, filled: sum.checks.filled, later: sum.checks.later || 0 } : null,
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
