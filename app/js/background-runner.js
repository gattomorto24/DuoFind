// Giro in background (documento nascosto dell'estensione, app/worker.html).
// Lo apre il service worker: ogni 10 minuti, quando si apre DuoFind o quando
// premi "Aggiorna ora". Fa un giro di aggiornamento se c'è lavoro (profili,
// verifiche, foto) e poi, se i dati sono cambiati, rifà il confronto dei
// duplicati. Avanzamento e risultato passano alle schede di DuoFind aperte
// sul canale "duofind"; "Interrompi" arriva dallo stesso canale.

import * as repo from './db/repo.js';
import { notifyChange } from './db/db.js';
import { startUpdate, autoWork, inventoryUpdateDue } from './services/auto-update.js';
import { runAnalysis, analysisDue } from './services/analysis.js';
import { missingProfiles } from './services/profile-sync.js';
import { readingReport } from './services/reading-report.js';

export const LOCK = 'duofind-status-check';
// Nel documento nascosto chrome.runtime è ridotto (niente getManifest).
const EXTENSION = { available: true, mode: 'extension', version: chrome.runtime.getManifest?.().version || '' };
const channel = new BroadcastChannel('duofind');
const post = (m) => { try { channel.postMessage({ ...m, from: 'bg', at: Date.now() }); } catch { /* nessuna scheda in ascolto */ } };

let job = null;
let report = null; // racconto per DuoFind Remote: solo i giri di aggiornamento
let phase = null;
channel.onmessage = (e) => {
  const d = e.data || {};
  if (d.type === 'bg-stop') { if (job) { job.stop(); progress({ ...phase, stopping: true }); } }
  if (d.type === 'bg-ping' && phase) post({ type: 'bg-progress', ...phase });
};

const progress = (p) => { phase = p; post({ type: 'bg-progress', ...p }); report?.update(p); };

// Solo i numeri: il riepilogo passa alle schede aperte.
function brief(sum) {
  return {
    manual: sum.manual, cancelled: sum.cancelled, durationMs: sum.durationMs, stops: sum.stops, deleted: sum.deleted, held: sum.held,
    sync: sum.sync ? { platforms: sum.sync.platforms } : null,
    checks: sum.checks ? { done: sum.checks.done, total: sum.checks.total, counts: sum.checks.counts, filled: sum.checks.filled, later: sum.checks.later || 0 } : null,
    archive: sum.archive ? { saved: sum.archive.saved, failed: sum.archive.failed, bytes: sum.archive.bytes } : null,
  };
}

async function round(manual) {
  const [settings, listings, lastSync, lastUpdate, lastAnalysis, lastAttempt] = await Promise.all([
    repo.loadSettings(), repo.getAllListings(), repo.getMeta('lastProfileSync'), repo.getMeta('lastUpdate'), repo.getMeta('lastAnalysis'), repo.getMeta('lastAutomaticAttempt'),
  ]);
  if (!manual && !inventoryUpdateDue({ settings, lastUpdate, lastAttempt })) return;
  const nothingYet = missingProfiles(settings).length === 2 && !listings.length;
  const work = manual || (!nothingYet && !!autoWork({ listings, settings, lastSync, lastUpdate, lastAttempt }));
  let update = null;
  report = readingReport({ kind: 'update', manual });
  if (work) {
    progress({ step: 'avvio', manual, phase: 'Avvio…' });
    job = startUpdate({ settings, manual, extension: EXTENSION, onProgress: (p) => progress({ ...p, manual }) });
    const sum = await job.done;
    job = null;
    update = brief({ ...sum, manual });
    post({ type: 'bg-update-done', manual, sum: update });
    if (sum.cancelled) return { cancelled: true };
  }
  // Confronto automatico quando arrivano annunci, foto o descrizioni nuove.
  const fresh = work ? await repo.getAllListings() : listings;
  if (settings.autoAnalysis !== false && analysisDue(fresh, work ? await repo.getMeta('lastAnalysis') : lastAnalysis, { auto: !manual })) {
    progress({ step: 'analisi', manual, phase: 'Confronto degli annunci…' });
    const r = await runAnalysis({
      auto: true, extension: EXTENSION,
      onProgress: (p) => progress({ step: 'analisi', manual, phase: p.label || 'Confronto…', done: p.done, total: p.total }),
    });
    notifyChange('all');
    post({ type: 'bg-analysis-done', manual, summary: { at: r.at, durationMs: r.durationMs, matches: r.matches, listingCount: r.listingCount } });
  }
  return { result: { checked: update?.checks?.done || 0, stops: update?.stops || null, durationMs: update?.durationMs || 0 } };
}

// Lotto chiesto da DuoFind Remote: scelta degli annunci, confronto, lettura
// delle pagine eBay e aggiunta alla coda, come col tasto di Duo AI.
async function remoteTask() {
  const { task } = await chrome.runtime.sendMessage({ type: 'remoteTask' });
  if (!task) return;
  const done = (result) => chrome.runtime.sendMessage({ type: 'remoteTaskDone', id: task.id, result });
  try {
    await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) return done({ busy: true });
      const say = (step, text) => { progress({ step, manual: false, phase: text }); chrome.runtime.sendMessage({ type: 'remoteTaskProgress', id: task.id, phase: text }).catch(() => {}); };
      // «Aggiorna DuoFind» dal telefono. Un'installazione cominciata non si interrompe.
      if (task.kind === 'update') return done(await (await import('./services/remote-update.js')).installLatest({ onProgress: (text) => say('installazione', text) }));
      const { runRemoteTask } = await import('./services/remote-task.js');
      const ctl = {};
      job = { stop: () => { ctl.stopped = true; } };
      return done(await runRemoteTask(task, {
        ctl,
        onProgress: (text) => say('lotto', text),
      }));
    });
  } catch (e) { await done({ error: e?.message || String(e) }); }
  notifyChange('all');
}

async function main() {
  const query = new URLSearchParams(location.search);
  const manual = query.get('manual') === '1';
  let outcome = null;
  try {
    if (query.get('task') === '1') { await remoteTask(); return; }
    await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) { post({ type: 'bg-busy', manual }); outcome = { error: 'Un’altra scheda di DuoFind sta già aggiornando l’archivio' }; return; }
      outcome = await round(manual);
    });
  } catch (e) {
    console.error('[DuoFind] giro in background', e);
    post({ type: 'bg-error', manual, message: e?.message || String(e) });
    outcome = { error: e?.message || String(e) };
  } finally {
    phase = null;
    post({ type: 'bg-end', manual });
    await report?.end();
    chrome.runtime.sendMessage({ type: 'bgDone', report: outcome }).catch(() => {});
  }
}

main();
