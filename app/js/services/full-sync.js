// Sincronizzazione completa: ogni annuncio online diventa una cartella sul
// computer (vedi listing-folders.js).
//  1. si leggono i profili, come con «Aggiorna»;
//  2. si aprono, con le solite pause, le pagine degli annunci mai letti per
//     intero (descrizione, tutte le foto, categoria);
//  3. intanto si scaricano le foto grandi e si scrivono le cartelle.
// Si può fermare quando si vuole: la volta dopo si riparte da dove si era.

import * as repo from '../db/repo.js';
import { notifyChange } from '../db/db.js';
import { request as extensionRequest } from './extension-client.js';
import { startUpdate } from './auto-update.js';
import { startStatusCheck } from './status-check.js';
import { FINAL_STATES } from './listing-status.js';
import { isOther } from './accounts.js';
import { isClosed } from './vinted-package.js';
import { defaultFetch } from './photo-archive.js';
import { parallelPages } from '../engine/defaults.js';
import { folderProblem, needsReading, openFolders } from './listing-folders.js';

export const LAST_FULL_SYNC = 'lastFullSync';
export const FULL_SYNC_HINT = 'Scarica tutti i tuoi annunci in cartelle sul computer: foto e descrizione, divisi per categoria';
const WRITERS = 2;
const MAX_BAD_IN_A_ROW = 8;

let current = null;
export const fullSyncRunning = () => current;

/** Annunci da tenere in cartella: tuoi e ancora online. */
export const folderListings = (listings) => listings.filter((l) => !isClosed(l));

/** Quante pagine vanno aperte e quanto ci vuole, più o meno (in millisecondi). */
export function fullSyncEstimate(listings, settings, { again = false } = {}) {
  const online = folderListings(listings);
  const read = { ebay: 0, vinted: 0 };
  for (const l of online) if (needsReading(l, { again })) read[l.platform]++;
  const delay = (p) => Math.max(2, Number(settings?.statusCheck?.delaySec?.[p]) || 4) * 1000;
  // eBay si apre in più schede; una alla volta, ogni pagina prende circa 6 secondi in più.
  const each = { ebay: delay('ebay') + (parallelPages(settings, 'ebay') > 2 ? 0 : 6000), vinted: delay('vinted') + 1500 };
  const reading = Math.max(read.ebay * each.ebay, read.vinted * each.vinted);
  return { total: online.length, read, ms: reading };
}

/**
 * @param {{root: FileSystemDirectoryHandle, settings: object, again?: boolean, extension?: object,
 *          onProgress?: Function, request?: Function, sleep?: Function, fetchBlob?: Function, minDelayMs?: number}} p
 *   again: riapre anche gli annunci già letti, per prendere le modifiche
 * @returns {{stop: Function, done: Promise<object>}}
 */
export function startFullSync({
  root, settings, again = false, extension = { available: true }, onProgress = () => {},
  request = extensionRequest, sleep, fetchBlob = (url) => defaultFetch(url, extension), minDelayMs,
}) {
  if (current) throw new Error('Sincronizzazione completa già in corso');
  const ctl = { stopped: false };
  const started = Date.now();
  const sum = { at: new Date(started).toISOString(), total: 0, done: 0, read: 0, toRead: 0, failed: 0, incomplete: 0, unread: 0, stops: {}, problems: [], cancelled: false, stats: {} };
  let job = null; let folders = null; let readPhase = ''; let readFrom = 0;
  let wakeWriters = () => {};

  const stopAll = (why) => {
    if (why && !sum.stops.cartella) sum.stops.cartella = why;
    ctl.stopped = true;
    job?.stop();
    wakeWriters();
  };
  let profiles = [];
  const emit = (step, phase) => {
    const left = sum.toRead - sum.read;
    const pace = sum.read >= 5 ? (Date.now() - readFrom) / sum.read : 0;
    onProgress({ step, phase, profiles, done: sum.done, total: sum.total, read: sum.read, toRead: sum.toRead, leftMs: left > 0 && pace ? left * pace : 0, photos: folders?.stats.photos || 0, bytes: folders?.stats.bytes || 0, stopping: ctl.stopped });
  };
  const emitFolders = () => emit('annunci', readPhase);

  async function work() {
    folders = await openFolders({ root, fetchBlob, ctl });

    // 1. Profili (e controllo degli annunci spariti), senza le foto dell'archivio.
    emit('profili', 'Leggo i tuoi profili eBay e Vinted…');
    job = startUpdate({
      settings: { ...settings, photos: { ...settings?.photos, collect: false, archive: false } }, manual: true, extension, request, minDelayMs,
      ...(sleep ? { sleep } : {}),
      onProgress: (p) => { profiles = p.profiles || profiles; emit('profili', typeof p.phase === 'string' ? p.phase : [p.phase?.ebay, p.phase?.vinted].filter(Boolean).join(' · ')); },
    });
    const update = await job.done;
    job = null;
    Object.assign(sum.stops, update.stops);
    if (ctl.stopped) return;

    // 2. Cosa c'è da fare.
    const all = await repo.getAllListings();
    const online = folderListings(all);
    const reading = online.filter((l) => !sum.stops[l.platform] && needsReading(l, { again }));
    const waiting = new Set(reading.map((l) => l.id));
    const queue = online.filter((l) => !waiting.has(l.id)).map((l) => l.id);
    const skipped = new Set(online.filter((l) => sum.stops[l.platform] && needsReading(l)).map((l) => l.id));
    sum.total = online.length; sum.toRead = reading.length;
    emitFolders();

    // Venduti e chiusi: le loro cartelle si spostano, non si cancellano.
    const byId = new Map(all.map((l) => [l.id, l]));
    const readWell = (id) => update.sync?.platforms?.[id.split(':')[0]]?.complete && !sum.stops[id.split(':')[0]];
    for (const [id, e] of Object.entries(folders.index)) {
      if (ctl.stopped) return;
      const l = byId.get(id);
      if (e.gone || (l && (isOther(l) || !FINAL_STATES.has(l.availability?.state))) || (!l && !readWell(id))) continue;
      await one(id, () => folders.retire(id, l));
    }

    // 3. Scritture, mentre le pagine si leggono.
    let readingOver = !reading.length;
    let sleepers = [];
    wakeWriters = () => { const s = sleepers; sleepers = []; s.forEach((f) => f()); };
    let bad = 0;
    const writer = async () => {
      while (!ctl.stopped) {
        const id = queue.shift();
        if (id === undefined) {
          if (readingOver) return;
          await new Promise((resolve) => { sleepers.push(resolve); });
          continue;
        }
        await one(id, async () => {
          const l = await repo.getListing(id);
          if (!l) return;
          if (isClosed(l)) { if (FINAL_STATES.has(l.availability?.state)) await folders.retire(id, l); return; }
          // Mai letto per intero e senza niente da salvare: alla prossima.
          if (skipped.has(id) && !folders.index[id]) { sum.unread++; return; }
          const before = folders.stats.photos;
          const r = await folders.write(l);
          if (r.failed && !ctl.stopped) sum.incomplete++;
          bad = r.failed && folders.stats.photos === before ? bad + 1 : 0;
          if (bad >= MAX_BAD_IN_A_ROW) stopAll('Le foto non si scaricano più: controlla la connessione e riprendi.');
        });
        sum.done++;
        emitFolders();
      }
    };
    const writers = Array.from({ length: WRITERS }, writer);
    if (reading.length && !ctl.stopped) {
      readFrom = Date.now();
      job = startStatusCheck({
        listings: reading, settings: { ...settings, statusCheck: { ...settings?.statusCheck, fillMissing: true }, photos: { ...settings?.photos, collect: true } },
        request, sleep, minDelayMs, sheet: true,
        onRead: (id) => { sum.read++; waiting.delete(id); queue.push(id); wakeWriters(); },
        onProgress: (p) => { readPhase = [p.phase?.ebay, p.phase?.vinted].filter(Boolean).join(' · '); emitFolders(); },
      });
      try {
        const report = await job.done;
        for (const [k, v] of Object.entries(report.stops)) sum.stops[k] = [sum.stops[k], v].filter(Boolean).join(' · ');
      } finally {
        job = null; readPhase = ''; readingOver = true;
        wakeWriters();
      }
      sum.unread += waiting.size;
    }
    emitFolders();
    await Promise.all(writers);
  }

  // Un annuncio che non si riesce a scrivere non ferma gli altri; un problema della cartella sì.
  async function one(id, fn) {
    try { await fn(); } catch (e) {
      const why = folderProblem(e);
      if (why) { stopAll(why); return; }
      sum.failed++;
      if (sum.problems.length < 40) sum.problems.push(`${id}: ${e.message || e}`);
      console.warn('Cartella non scritta', id, e);
    }
  }

  const done = (async () => {
    try {
      await work();
    } catch (e) {
      const why = folderProblem(e);
      if (!why) throw e;
      sum.stops.cartella = sum.stops.cartella || why;
    } finally {
      if (folders) {
        try { sum.list = (await folders.finish()).list; } catch (e) { sum.stops.cartella = sum.stops.cartella || folderProblem(e) || `Indice non salvato: ${e.message}`; }
        sum.stats = { ...folders.stats };
        sum.folders = Object.values(folders.index).filter((e) => !e.gone).length;
      }
      sum.durationMs = Date.now() - started;
      sum.complete = !ctl.stopped && !Object.keys(sum.stops).length && !sum.failed && !sum.incomplete && !sum.unread;
      current = null;
      const { problems, ...brief } = sum;
      await repo.setMeta(LAST_FULL_SYNC, brief).catch(() => {});
      notifyChange('listings');
    }
    return sum;
  })();

  current = { done, stop: () => { sum.cancelled = true; stopAll(null); } };
  return current;
}
