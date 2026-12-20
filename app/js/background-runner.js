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

export const LOCK = 'duofind-status-check';
// Nel documento nascosto chrome.runtime è ridotto (niente getManifest).
const EXTENSION = { available: true, mode: 'extension', version: chrome.runtime.getManifest?.().version || '' };
const channel = new BroadcastChannel('duofind');
const post = (m) => { try { channel.postMessage({ ...m, from: 'bg', at: Date.now() }); } catch { /* nessuna scheda in ascolto */ } };

let job = null;
let phase = null;
channel.onmessage = (e) => {
  const d = e.data || {};
  if (d.type === 'bg-stop') { if (job) { job.stop(); post({ type: 'bg-progress', ...phase, stopping: true }); } }
  if (d.type === 'bg-ping' && phase) post({ type: 'bg-progress', ...phase });
};

const progress = (p) => { phase = p; post({ type: 'bg-progress', ...p }); };

// Solo i numeri: il riepilogo passa alle schede aperte.
function brief(sum) {
  return {
    manual: sum.manual, cancelled: sum.cancelled, durationMs: sum.durationMs, stops: sum.stops, deleted: sum.deleted, held: sum.held,
    sync: sum.sync ? { platforms: sum.sync.platforms } : null,
    checks: sum.checks ? { done: sum.checks.done, total: sum.checks.total, counts: sum.checks.counts, filled: sum.checks.filled } : null,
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
  if (work) {
    progress({ step: 'avvio', manual, phase: 'Avvio…' });
    job = startUpdate({ settings, manual, extension: EXTENSION, onProgress: (p) => progress({ ...p, manual }) });
    const sum = await job.done;
    job = null;
    update = brief({ ...sum, manual });
    post({ type: 'bg-update-done', manual, sum: update });
    if (sum.cancelled) return;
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
}

async function main() {
  const manual = new URLSearchParams(location.search).get('manual') === '1';
  try {
    await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) { post({ type: 'bg-busy', manual }); return; }
      await round(manual);
    });
  } catch (e) {
    console.error('[DuoFind] giro in background', e);
    post({ type: 'bg-error', manual, message: e?.message || String(e) });
  } finally {
    phase = null;
    post({ type: 'bg-end', manual });
    chrome.runtime.sendMessage({ type: 'bgDone' }).catch(() => {});
  }
}

main();
