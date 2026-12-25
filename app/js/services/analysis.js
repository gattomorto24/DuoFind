// Analisi completa: foto mancanti -> motore di abbinamento (in un Web Worker)
// -> salvataggio di corrispondenze e articoli.

import * as repo from '../db/repo.js';
import { hashListings } from './hashing.js';
import { goneInfo, isGone, saveRenewals } from './disappeared.js';
import { ownListings } from './accounts.js';

let matchWorker = null;
let seq = 0;

function getMatchWorker() {
  if (!matchWorker) matchWorker = new Worker(new URL('../workers/match-worker.js', import.meta.url), { type: 'module' });
  return matchWorker;
}

// Esegue il motore nel worker. Se i worker non sono disponibili, nella pagina.
export function matchInWorker(listings, settings, decisions, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    let w;
    try { w = getMatchWorker(); } catch (e) {
      import('../engine/matcher.js').then((m) => resolve(m.runMatching(listings, settings, decisions, onProgress))).catch(reject);
      return;
    }
    const id = ++seq;
    const onMsg = (e) => {
      if (e.data.id !== id) return;
      if (e.data.type === 'progress') { onProgress(e.data); return; }
      w.removeEventListener('message', onMsg);
      if (e.data.type === 'done') resolve(e.data.result);
      else reject(new Error(`Errore nel motore di confronto: ${e.data.message}`));
    };
    w.addEventListener('message', onMsg);
    w.onerror = (e) => { reject(new Error(e.message || 'Errore nel worker del motore')); matchWorker = null; };
    w.postMessage({ id, listings, settings, decisions });
  });
}

// Solo i dati necessari al motore (niente miniature, niente campi inutili).
export const slim = (l) => ({
  id: l.id, platform: l.platform, title: l.title || '', description: l.description || '', price: l.price, currency: l.currency,
  brand: l.brand, size: l.size, color: l.color, photos: (l.photos || []).map((p) => ({ h: p.h || null })),
});

/** Annunci pronti per il motore, con ciò che serve a riconoscere quelli rinnovati. */
export async function matchInput(all, settings) {
  const listings = ownListings(all);
  const extra = goneInfo(listings, await repo.getAllMatches(), settings.thresholds);
  return listings.map((l) => ({ ...slim(l), ...extra(l) }));
}

/** Salva doppi, articoli e annunci rinnovati trovati dal motore. */
export async function saveMatchResult(listings, result, settings) {
  await repo.replaceMatches(result.matches);
  await repo.replaceItems(repo.buildItems(ownListings(listings), result.matches, settings.thresholds));
  if (result.renewals) await saveRenewals(listings, result);
}

// ---------------------------------------------------------------- Confronto automatico

/**
 * Impronta dei dati che il confronto usa (titoli, prezzi, descrizioni, foto):
 * se non cambia, rifare il confronto darebbe lo stesso risultato.
 */
export function analysisSignature(all) {
  const listings = ownListings(all);
  let h = 0x811c9dc5;
  const mix = (s) => {
    const str = String(s ?? '');
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    h ^= 124; h = Math.imul(h, 16777619);
  };
  const sorted = [...listings].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const l of sorted) {
    mix(l.id); mix(l.title); mix(l.price); mix(l.brand); mix(l.size); mix(l.color);
    const d = l.description || '';
    mix(d.length); mix(d.slice(0, 300));
    mix((l.photos || []).map((p) => (p.h ? 'h' : p.err ? 'e' : p.url || p.name ? 'u' : '-')).join(''));
    // Sparito: va cercato fra quelli ancora in vendita (rinnovato con un altro link?).
    if (isGone(l)) mix(`-${l.renewal?.by === 'user' ? l.renewal.id : ''}${(l.notRenewal || []).join()}`);
  }
  return `${listings.length}:${(h >>> 0).toString(36)}`;
}

export const AUTO_ANALYSIS_GAP_MS = 30 * 60 * 1000;

/**
 * Il confronto va rifatto? Sì se i dati sono cambiati dall'ultimo; nei giri
 * automatici al massimo ogni 30 minuti, salvo annunci aggiunti, tolti o spariti.
 * @param {object[]} listings
 * @param {object|null} last riepilogo dell'ultima analisi (meta lastAnalysis)
 */
export function analysisDue(all, last, { now = Date.now(), auto = true } = {}) {
  const listings = ownListings(all);
  if (!listings.length) return false;
  if (!last) return true;
  if (last.sig === analysisSignature(listings) && !listings.some((l) => l.hashStatus === 'pending')) return false;
  if (!auto || last.listingCount !== listings.length || listings.some((l) => isGone(l) && !l.renewalAt)) return true;
  return now - Date.parse(last.at || 0) >= AUTO_ANALYSIS_GAP_MS;
}

let running = null;
export const isRunning = () => !!running;

/**
 * @param {{onProgress?: Function, extension?: object, files?: Map}} opts
 */
export function runAnalysis(opts = {}) {
  if (running) return running;
  running = (async () => {
    const onProgress = opts.onProgress || (() => {});
    const t0 = performance.now();
    const settings = await repo.loadSettings();
    let listings = ownListings(await repo.getAllListings());
    if (!listings.length) throw new Error('Non ci sono annunci da analizzare: importa prima i tuoi annunci eBay e Vinted');

    const pending = listings.filter((l) => l.hashStatus === 'pending');
    let hashing = { total: 0, done: 0, ok: 0, failed: 0, errors: [] };
    if (pending.length) {
      hashing = await hashListings(pending, {
        settings, extension: opts.extension, files: opts.files,
        onProgress: (p) => onProgress({ phase: 'foto', label: `Analisi foto ${p.done}/${p.total}`, done: p.done, total: p.total }),
      });
      listings = ownListings(await repo.getAllListings());
    }
    const tHash = performance.now() - t0;

    onProgress({ phase: 'confronto', label: 'Confronto degli annunci…', done: 0, total: 1 });
    const decisions = await repo.getAllDecisions();
    const result = await matchInWorker(await matchInput(listings, settings), settings, decisions, (p) => {
      if (p.phase === 'scoring') onProgress({ phase: 'confronto', label: `Valutazione coppie ${p.done}/${p.total}`, done: p.done, total: p.total });
    });

    onProgress({ phase: 'salvataggio', label: 'Salvataggio risultati…', done: 0, total: 1 });
    await saveMatchResult(listings, result, settings);
    const summary = {
      at: new Date().toISOString(),
      durationMs: Math.round(performance.now() - t0),
      hashMs: Math.round(tHash),
      hashing: { total: hashing.total, ok: hashing.ok, failed: hashing.failed, errors: hashing.errors.slice(0, 20) },
      stats: result.stats,
      matches: result.matches.length,
      listingCount: listings.length,
      sig: analysisSignature(listings),
      auto: !!opts.auto,
    };
    await repo.setMeta('lastAnalysis', summary);
    return summary;
  })();
  return running.finally(() => { running = null; });
}
