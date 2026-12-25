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
import { startFullSync, fullSyncRunning } from '../services/full-sync.js';
import { readingReport } from '../services/reading-report.js';
import { steadySleep } from '../lib/steady-sleep.js';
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

const STEP_LABEL = { avvio: 'Aggiornamento', profili: 'Leggo i tuoi profili', pagine: 'Controllo gli annunci', foto: 'Salvo le foto', cartelle: 'Salvo gli annunci in cartelle', analisi: 'Cerco i doppi' };
const fmtMb = (b) => `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0).replace('.', ',')} MB`;

function drawUpdate(card, p, { auto, onStop }) {
  const step = STEP_LABEL[p.step] || 'Aggiornamento';
  const total = p.total || 0;
  const pct = total ? Math.round(((p.done || 0) / total) * 100) : null;
  const phase = typeof p.phase === 'object' ? [p.phase?.ebay, p.phase?.vinted].filter(Boolean).join(' · ') : p.phase;
  card.innerHTML = `<div class="label"><span><span class="spinner"></span> ${esc(step)}${auto ? ' <span class="muted">(automatico)</span>' : ''}</span><span class="muted num">${total ? `${fmtNum(p.done || 0)}/${fmtNum(total)}` : ''}</span></div>
    <div class="progress${pct === null ? ' indet' : ''}"><span style="width:${pct ?? 0}%"></span></div>
    <div class="status-card-foot"><span class="tiny muted">${esc(p.stopping ? 'Mi fermo…' : (phase || ''))}</span><button class="btn sm" data-stop${p.stopping ? ' disabled' : ''} title="Ogni annuncio è già salvato appena letto: puoi fermare quando vuoi">${ICONS.x}Ferma</button></div>`;
  card.querySelector('[data-stop]').addEventListener('click', (e) => { e.currentTarget.disabled = true; onStop(); });
}

/** Riepilogo breve di un giro di aggiornamento. */
export function updateSummary(sum) {
  const parts = [];
  for (const [k, r] of Object.entries(sum.sync?.platforms || {})) {
    if (r.setAside) parts.push(`${fmtNum(r.setAside)} di un altro account ${k === 'ebay' ? 'eBay' : 'Vinted'}, messi da parte`);
    if (r.added || r.missing) parts.push(`${k === 'ebay' ? 'eBay' : 'Vinted'}: ${[r.added ? `${fmtNum(r.added)} nuovi` : '', r.missing ? `${fmtNum(r.missing)} spariti` : ''].filter(Boolean).join(', ')}`);
  }
  if (sum.checks?.done) {
    const c = sum.checks.counts || {};
    const closed = ['sold', 'ended', 'removed'].reduce((s, x) => s + (c[x] || 0), 0);
    if (closed) parts.push(`${fmtNum(closed)} non più in vendita`);
    if (sum.checks.later) parts.push(`altri ${fmtNum(sum.checks.later)} spariti da controllare nei prossimi aggiornamenti`);
    if (sum.checks.filled) parts.push(`${fmtNum(sum.checks.filled)} completati`);
  }
  if (sum.deleted) parts.push(`${fmtNum(sum.deleted)} chiusi tolti`);
  if (sum.archive?.saved) parts.push(`${fmtNum(sum.archive.saved)} foto salvate (${fmtMb(sum.archive.bytes)})`);
  const stops = Object.values(sum.stops || {});
  const held = Object.entries(sum.held || {}).map(([k, n]) => `${fmtNum(n)} annunci ${k === 'ebay' ? 'eBay' : 'Vinted'} chiusi da confermare (Home)`);
  return { parts, stops, held };
}

/** Dopo un giro: annunci spariti che sono ancora in vendita dall'altra parte. */
function toastGone(before) {
  const n = state.view.gone?.todo || 0;
  if (n > before) toast(n === 1 ? 'Un annuncio è sparito da una parte e va verificato: aprilo in Verifiche' : `${fmtNum(n)} annunci spariti da verificare: aprili in Verifiche`, 'err', 12000);
}

function toastUpdate(sum, { auto }) {
  const { parts, stops, held } = updateSummary(sum);
  const text = parts.length ? parts.join(' · ') : 'Tutto già aggiornato';
  if (sum.cancelled) toast(`Aggiornamento fermato. ${parts.length ? `${text}. ` : ''}Quello già letto è salvato: la prossima volta riparto da lì.`, '', 8000);
  else if (stops.length) toast(`${text}. ${stops.join(' ')}`, 'err', 14000);
  else if (!auto || parts.length) toast(text, 'ok', 7000);
  if (held.length) toast(held.join(' · '), 'err', 12000);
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
  const before = { dup: state.view.accepted?.length || 0, review: state.view.review?.length || 0, gone: state.view.gone?.todo || 0 };
  bg?.card.remove();
  bg = null;
  onChange();
  await refresh();
  const manual = !!was?.manual;
  if (bgUpdate) toastUpdate(bgUpdate, { auto: !manual });
  if (bgAnalysis) {
    const dup = state.view.accepted.length; const review = state.view.review.length;
    if (manual || dup !== before.dup || review !== before.review) toast(`Doppi aggiornati: ${fmtNum(dup)} doppi, ${fmtNum(review)} da controllare`, 'ok', 6000);
  }
  toastGone(before.gone);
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
  const report = readingReport({ kind: 'check', manual: true });
  let sum;
  try {
    job = startStatusCheck({ listings, settings: state.settings, onProgress: (p) => { draw(p); report.update({ step: 'pagine', ...p }); } });
    onChange();
    sum = await job.done;
  } finally {
    report.end();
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

const busy = () => statusCheckRunning() || updateRunning() || backgroundRunning() || fullSyncRunning();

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
  toastUpdate(sum, { auto });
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

// ---------------------------------------------------------------- Sincronizzazione completa

const fmtLeft = (ms) => { const min = Math.max(1, Math.round(ms / 60000)); return min < 60 ? `circa ${min} min` : `circa ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`; };
export { busy as readsRunning, fmtLeft, fmtMb };

/**
 * Tutti gli annunci nelle cartelle sul computer. Lavora in questa pagina: solo
 * qui il browser permette di scrivere nella cartella scelta dall'utente.
 * @param {FileSystemDirectoryHandle} root la cartella di DuoFind, col permesso di scriverci
 * @returns {Promise<object|null>} riepilogo (vedi full-sync.js), null se non è partita
 */
export async function fullSyncUI(root, { again = false } = {}) {
  if (busy()) { toast('Un aggiornamento è già in corso: riprova quando ha finito'); return null; }
  const go = async () => {
    const card = progressCard();
    let job;
    const draw = (p = { step: 'profili' }) => {
      const reading = p.step === 'annunci' && p.toRead > p.read;
      const facts = [
        p.phase,
        reading ? `letti ${fmtNum(p.read)} di ${fmtNum(p.toRead)}` : '',
        p.photos ? `${fmtNum(p.photos)} foto, ${fmtMb(p.bytes)}` : '',
        reading && p.leftMs ? `mancano ${fmtLeft(p.leftMs)}` : '',
      ].filter(Boolean);
      drawUpdate(card, { ...p, step: p.step === 'annunci' ? 'cartelle' : p.step, phase: facts.join(' · ') }, { auto: false, onStop: () => job?.stop() });
    };
    draw();
    const report = readingReport({ kind: 'full', manual: true });
    // Chiudere la scheda ferma il lavoro: il browser lo chiede prima.
    const leaving = (e) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', leaving);
    try {
      job = startFullSync({ root, settings: state.settings, again, extension: state.extension, sleep: steadySleep, onProgress: (p) => { draw(p); report.update(p); } });
      onChange();
      return await job.done;
    } finally {
      removeEventListener('beforeunload', leaving);
      report.end();
      card.remove();
      onChange();
    }
  };
  const sum = navigator.locks?.request
    ? await navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? go() : null))
    : await go();
  if (!sum) { toast('Un aggiornamento è già in corso: riprova fra poco'); return null; }
  await refresh({ analyze: true });
  return sum;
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
