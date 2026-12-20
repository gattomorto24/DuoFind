// Aggiornamento dell'archivio dall'interfaccia.
//  - DuoFind aperto dall'estensione: i giri li fa l'estensione stessa, in un
//    documento nascosto (background-runner.js), anche a scheda chiusa. Qui si
//    mostra l'avanzamento e si può interrompere.
//  - DuoFind aperto da localhost (vecchia modalità): i giri si fanno qui.

import { esc, ICONS, toast, fmtNum, fmtMs } from '../lib/dom.js';
import { state } from '../services/state.js';
import { startStatusCheck, statusCheckRunning, checkableListings } from '../services/status-check.js';
import { stateInfo } from '../services/listing-status.js';
import { startUpdate, updateRunning, autoWork } from '../services/auto-update.js';
import { missingProfiles } from '../services/profile-sync.js';
import { inExtension, request } from '../services/extension-client.js';

let refresh = async () => {};
let onChange = () => {};
export const setStatusHooks = (hooks) => { refresh = hooks.refresh || refresh; onChange = hooks.onChange || onChange; };

const LOCK = 'duofind-status-check';

function countsText(counts) {
  const order = ['active', 'reserved', 'hidden', 'outofstock', 'missing', 'sold', 'ended', 'removed', 'unknown', 'blocked', 'ratelimited', 'error'];
  return order.filter((k) => counts[k]).map((k) => `${stateInfo(k).label} ${fmtNum(counts[k])}`).join(' · ');
}

function progressCard() {
  const card = document.createElement('div');
  card.id = 'status-progress';
  card.className = 'progress-card status-card';
  card.setAttribute('role', 'status');
  document.body.append(card);
  return card;
}

const STEP_LABEL = { avvio: 'Aggiornamento', profili: 'Leggo i tuoi profili', pagine: 'Controllo gli annunci', foto: 'Salvo le foto', analisi: 'Cerco i doppi' };
const fmtMb = (b) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',')} MB`;

function drawUpdate(card, p, { auto, onStop }) {
  const step = STEP_LABEL[p.step] || 'Aggiornamento';
  const total = p.total || 0;
  const pct = total ? Math.round(((p.done || 0) / total) * 100) : null;
  const phase = typeof p.phase === 'object' ? [p.phase?.ebay, p.phase?.vinted].filter(Boolean).join(' · ') : p.phase;
  card.innerHTML = `<div class="label"><span><span class="spinner"></span> ${esc(step)}${auto ? ' <span class="muted">(automatico)</span>' : ''}</span><span class="muted num">${total ? `${fmtNum(p.done || 0)}/${fmtNum(total)}` : ''}</span></div>
    <div class="progress${pct === null ? ' indet' : ''}"><span style="width:${pct ?? 0}%"></span></div>
    <div class="status-card-foot"><span class="tiny muted">${esc(p.stopping ? 'Mi fermo…' : (phase || ''))}</span><button class="btn sm" data-stop${p.stopping ? ' disabled' : ''}>${ICONS.x}Ferma</button></div>`;
  card.querySelector('[data-stop]').addEventListener('click', (e) => { e.currentTarget.disabled = true; onStop(); });
}

/** Riepilogo breve di un giro di aggiornamento. */
export function updateSummary(sum) {
  const parts = [];
  for (const [k, r] of Object.entries(sum.sync?.platforms || {})) {
    if (r.added || r.missing) parts.push(`${k === 'ebay' ? 'eBay' : 'Vinted'}: ${[r.added ? `${fmtNum(r.added)} nuovi` : '', r.missing ? `${fmtNum(r.missing)} spariti` : ''].filter(Boolean).join(', ')}`);
  }
  if (sum.checks?.done) {
    const c = sum.checks.counts || {};
    const closed = ['sold', 'ended', 'removed'].reduce((s, x) => s + (c[x] || 0), 0);
    if (closed) parts.push(`${fmtNum(closed)} non più in vendita`);
    if (sum.checks.filled) parts.push(`${fmtNum(sum.checks.filled)} completati`);
  }
  if (sum.deleted) parts.push(`${fmtNum(sum.deleted)} chiusi tolti`);
  if (sum.archive?.saved) parts.push(`${fmtNum(sum.archive.saved)} foto salvate (${fmtMb(sum.archive.bytes)})`);
  const stops = Object.values(sum.stops || {});
  const held = Object.entries(sum.held || {}).map(([k, n]) => `${fmtNum(n)} annunci ${k === 'ebay' ? 'eBay' : 'Vinted'} chiusi da confermare (Home)`);
  return { parts, stops, held };
}

const cleanupCount = () => state.view.cleanup?.items.length || 0;

function toastUpdate(sum, { auto, cleanupBefore = 0 }) {
  const { parts, stops, held } = updateSummary(sum);
  const text = parts.length ? parts.join(' · ') : 'Tutto già aggiornato';
  if (sum.cancelled) toast(`Aggiornamento fermato. ${text}`, '', 7000);
  else if (stops.length) toast(`${text}. ${stops.join(' ')}`, 'err', 14000);
  else if (!auto || parts.length) toast(text, 'ok', 7000);
  if (held.length) toast(held.join(' · '), 'err', 12000);
  if (!sum.checks?.done && !sum.sync) return;
  // Venduti da una parte e ancora in vendita dall'altra: avviso quando aumentano (o a ogni aggiornamento chiesto da te).
  const toDelete = cleanupCount();
  if (toDelete && (!auto || toDelete > cleanupBefore)) {
    const c = state.view.cleanup;
    const where = [c.vinted ? `${fmtNum(c.vinted)} su Vinted` : '', c.ebay ? `${fmtNum(c.ebay)} su eBay` : ''].filter(Boolean).join(' e ');
    toast(`${toDelete === 1 ? 'Un annuncio da cancellare' : `${fmtNum(toDelete)} annunci da cancellare`} (${where}): in vendita da una parte e non dall'altra. Guarda «Da cancellare»`, 'err', 10000);
  }
}

// ---------------------------------------------------------------- Giri dell'estensione (in background)

let bg = null; // giro in background in corso: { card, manual }
let bgUpdate = null; let bgAnalysis = null;
export const backgroundRunning = () => !!bg;
let channel = null;

function showBackground(d) {
  if (!bg) {
    bg = { card: progressCard(), manual: !!d.manual };
    onChange();
  }
  bg.manual = bg.manual || !!d.manual;
  drawUpdate(bg.card, d, { auto: !bg.manual, onStop: () => channel?.postMessage({ type: 'bg-stop' }) });
}

async function endBackground() {
  const was = bg;
  if (!was && !bgUpdate && !bgAnalysis) return; // giro senza lavoro: niente da mostrare
  const before = { dup: state.view.accepted?.length || 0, review: state.view.review?.length || 0, cleanup: cleanupCount() };
  bg?.card.remove();
  bg = null;
  onChange();
  await refresh();
  const manual = !!was?.manual;
  if (bgUpdate) toastUpdate(bgUpdate, { auto: !manual, cleanupBefore: before.cleanup });
  if (bgAnalysis) {
    const dup = state.view.accepted.length; const review = state.view.review.length;
    if (manual || dup !== before.dup || review !== before.review) toast(`Doppi aggiornati: ${fmtNum(dup)} doppi, ${fmtNum(review)} da controllare`, 'ok', 6000);
  }
  bgUpdate = null; bgAnalysis = null;
}

function listenBackground() {
  if (channel) return;
  channel = new BroadcastChannel('duofind');
  channel.onmessage = (e) => {
    const d = e.data;
    if (!d || d.from !== 'bg') return;
    if (d.type === 'bg-progress') showBackground(d);
    else if (d.type === 'bg-update-done') bgUpdate = d.sum;
    else if (d.type === 'bg-analysis-done') bgAnalysis = d.summary;
    else if (d.type === 'bg-end') endBackground();
    else if (d.type === 'bg-busy' && d.manual) toast('Un aggiornamento è già in corso');
    else if (d.type === 'bg-error') toast(`Aggiornamento non riuscito: ${d.message}`, 'err', 8000);
  };
  // Un giro già in corso (per esempio automatico) si mostra subito.
  channel.postMessage({ type: 'bg-ping' });
}

/** Ferma il giro in background in corso (come il tasto «Ferma» del riquadro). */
export function stopBackground() {
  listenBackground();
  channel.postMessage({ type: 'bg-stop' });
}

async function updateInBackground({ auto }) {
  listenBackground();
  const r = await request('bgRunNow', { manual: !auto });
  if (!auto && !bg) showBackground({ step: 'avvio', manual: true, phase: r?.running ? 'Un aggiornamento è già in corso…' : 'Avvio…' });
  return r;
}

// ---------------------------------------------------------------- Verifica di annunci scelti (nella pagina)

async function run(listings, { auto }) {
  const card = progressCard();
  let job;
  const draw = (p = { done: 0, total: listings.length, counts: {}, phase: {} }) => {
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    const phase = [p.phase?.ebay, p.phase?.vinted].filter(Boolean).join(' · ');
    card.innerHTML = `<div class="label"><span><span class="spinner"></span> Controllo online</span><span class="muted num">${fmtNum(p.done)}/${fmtNum(p.total)}</span></div>
      <div class="progress"><span style="width:${pct}%"></span></div>
      <div class="status-card-foot"><span class="tiny muted">${esc(phase || countsText(p.counts || {}))}</span><button class="btn sm" data-stop>${ICONS.x}Ferma</button></div>`;
    card.querySelector('[data-stop]').addEventListener('click', () => { job?.stop(); card.querySelector('[data-stop]').disabled = true; });
  };
  draw();
  let sum;
  try {
    job = startStatusCheck({ listings, settings: state.settings, onProgress: draw });
    onChange();
    sum = await job.done;
  } finally {
    card.remove();
    onChange();
  }
  await refresh();
  const final = ['sold', 'ended', 'removed'].reduce((s, k) => s + (sum.counts[k] || 0), 0);
  const parts = [`${fmtNum(sum.done)} controllati in ${fmtMs(sum.durationMs)}`];
  if (sum.counts.active) parts.push(`${fmtNum(sum.counts.active)} in vendita`);
  if (final) parts.push(`${fmtNum(final)} non più in vendita`);
  if (sum.filled) parts.push(`${fmtNum(sum.filled)} completati`);
  const stops = Object.values(sum.stops);
  if (sum.cancelled) toast(`Controllo fermato: ${parts.join(', ')}`, '', 7000);
  else if (stops.length) toast(`${parts.join(', ')}. ${stops.join(' ')}`, 'err', 12000);
  else if (sum.done || !auto) toast(parts.join(', '), 'ok', 7000);
  return sum;
}

const busy = () => statusCheckRunning() || updateRunning() || backgroundRunning();

/**
 * Controlla online gli annunci indicati (aprendone le pagine).
 * Senza elenco: aggiornamento completo (profili, annunci spariti, foto).
 * @param {object[]} [listings]
 * @param {{auto?: boolean}} [opts] auto: avviato da DuoFind, senza avvisi se non può partire
 */
export async function checkStatusUI(listings, { auto = false } = {}) {
  if (!listings) return updateUI({ auto });
  if (busy()) { if (!auto) toast('Un aggiornamento è già in corso'); return null; }
  if (!state.extension.available) {
    if (!auto) toast('Serve l\'estensione DuoFind attiva in questo browser', 'err', 8000);
    return null;
  }
  const list = checkableListings(listings);
  if (!list.length) { if (!auto) toast('Nessun annuncio controllabile: servono annunci eBay o Vinted con ID o link'); return null; }
  if (navigator.locks?.request) {
    return navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) { if (!auto) toast('Un aggiornamento è già in corso: riprova fra poco'); return null; }
      return run(list, { auto });
    });
  }
  return run(list, { auto });
}

// ---------------------------------------------------------------- Aggiornamento nella pagina (localhost)

async function runUpdate({ auto }) {
  const cleanupBefore = cleanupCount();
  const card = progressCard();
  let job;
  const draw = (p = {}) => drawUpdate(card, p, { auto, onStop: () => job?.stop() });
  draw();
  let sum;
  try {
    job = startUpdate({ settings: state.settings, manual: !auto, extension: state.extension, onProgress: draw });
    onChange();
    sum = await job.done;
  } finally {
    card.remove();
    onChange();
  }
  await refresh();
  toastUpdate(sum, { auto, cleanupBefore });
  return sum;
}

/**
 * Aggiornamento dell'archivio: profili, annunci spariti, foto, pulizia
 * (e, nell'estensione, il confronto dei doppi quando servono).
 * @param {{auto?: boolean}} opts auto: avviato da DuoFind, senza avvisi se non può partire
 */
export async function updateUI({ auto = false } = {}) {
  if (busy()) { if (!auto) toast('Un aggiornamento è già in corso'); return null; }
  if (!state.extension.available) {
    if (!auto) toast('Serve l\'estensione DuoFind attiva in questo browser', 'err', 8000);
    return null;
  }
  if (!auto && missingProfiles(state.settings).length) {
    const { openProfilesDialog } = await import('./profiles.js');
    openProfilesDialog({ required: true });
    return null;
  }
  if (inExtension) return updateInBackground({ auto });
  if (state.movedToExtension) {
    if (!auto) toast('I tuoi dati ora sono nell\'estensione: apri DuoFind dall\'icona dell\'estensione', 'err', 8000);
    return null;
  }
  if (navigator.locks?.request) {
    return navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (!lock) { if (!auto) toast('Un aggiornamento è già in corso in un\'altra scheda'); return null; }
      return runUpdate({ auto });
    });
  }
  return runUpdate({ auto });
}

/**
 * Giri automatici.
 *  - Estensione: li fa l'estensione da sola ogni 10 minuti; qui si segue
 *    l'avanzamento e, all'apertura, si chiede un giro se c'è lavoro.
 *  - localhost: un controllo ogni 2 minuti finché la pagina è aperta.
 */
export function scheduleAutoStatusCheck() {
  if (inExtension) {
    listenBackground();
    setTimeout(() => { if (state.extension.available && !bg) request('bgRunNow', { manual: false }).catch(() => {}); }, 2500);
    return;
  }
  const tick = () => {
    if (!state.loaded || state.movedToExtension || !state.extension.available || busy()) return;
    if (missingProfiles(state.settings).length === 2 && !state.listings.length) return;
    const work = autoWork({ listings: state.listings, settings: state.settings, lastSync: state.lastProfileSync, lastUpdate: state.lastUpdate, lastAttempt: state.lastAutomaticAttempt });
    if (work) updateUI({ auto: true }).catch((e) => console.warn('Aggiornamento automatico:', e));
  };
  setTimeout(tick, 5000);
  setInterval(tick, 2 * 60 * 1000);
}
