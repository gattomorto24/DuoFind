// Avvio dell'app: struttura (menu + barra in alto), navigazione, confronto
// automatico, tema, aggiornamento quando i dati cambiano.

import { $, $$, esc, ICONS, LOGO, toast, guard, debounce, relTime, closeModal, openModal, modalHead, fmtNum, fmtDateTime } from './lib/dom.js';
import { state, loadState } from './services/state.js';
import { detectExtension, inExtension, request } from './services/extension-client.js';
import { runAnalysis, isRunning, analysisDue } from './services/analysis.js';
import { CONTEXT_ID } from './db/db.js';
import { renderListings } from './ui/views/listings.js';
import { renderMatches } from './ui/views/matches.js';
import { renderImport } from './ui/views/import.js';
import { renderSettings } from './ui/views/settings.js';
import { renderReleaseNotes } from './ui/views/release-notes.js';
import { renderVinted } from './ui/views/vinted.js';
import { renderMigration } from './ui/views/migration.js';
import { renderCatalogs } from './ui/views/catalogs.js';
import { renderSales } from './ui/views/sales.js';
import { renderChecks } from './ui/views/checks.js';
import { checkStatusUI, scheduleAutoStatusCheck, setStatusHooks, backgroundRunning } from './ui/status-runner.js';
import { statusCheckRunning } from './services/status-check.js';
import { updateRunning } from './services/auto-update.js';
import { fullSyncRunning, FULL_SYNC_HINT } from './services/full-sync.js';
import { missingProfiles } from './services/profile-sync.js';
import { openProfilesDialog, setProfileHooks } from './ui/profiles.js';
import { loadVintedQueue, setPackageHooks } from './ui/vinted-package-ui.js';
import { loadUpdateState, announceUpdate } from './ui/update-ui.js';
import { loadMoveState, checkIncomingMove, setMoveHooks } from './ui/move-folder-ui.js';
import { moveToExtension } from './services/move-to-extension.js';
import { uiModeOf, uiParam, applyUiMode, dropUiParam, isModern } from './ui/ui-mode.js';
import { renderModernShell, updateModernChrome, maybeShowIntro } from './ui/shell-modern.js';
import { runAction } from './ui/actions.js';
import { renderHome } from './ui/views/home.js';

const ROUTES = {
  dashboard: { title: 'Home', icon: 'home', render: renderHome },
  migrazione: { title: 'Migrazione eBay → Vinted', icon: 'folder', render: renderMigration },
  verifiche: { title: 'Verifiche', icon: 'inbox', render: (m, c, p) => renderChecks(m, c, p), count: () => state.view.gone?.todo || 0, alert: true },
  venduti: { title: 'Venduti', icon: 'review', render: renderSales },
  cataloghi: { title: 'Cataloghi libri', icon: 'list', render: renderCatalogs },
  duplicati: { title: 'Doppi', icon: 'copy', render: (m, c) => renderMatches(m, c, { mode: 'dup' }), count: () => state.view.accepted.length },
  verificare: { title: 'Da controllare', icon: 'review', render: (m, c) => renderMatches(m, c, { mode: 'review' }), count: () => state.view.review.length },
  'solo-ebay': { title: 'Solo eBay', icon: 'single', render: (m, c, p) => renderListings(m, c, { fixedPlatform: 'ebay', onlySingles: true, params: p }), count: () => state.view.soloEbay.length },
  'solo-vinted': { title: 'Solo Vinted', icon: 'single', render: (m, c, p) => renderListings(m, c, { fixedPlatform: 'vinted', onlySingles: true, params: p }), count: () => state.view.soloVinted.length },
  annunci: { title: 'Tutti gli annunci', icon: 'list', render: (m, c, p) => renderListings(m, c, { params: p }), count: () => state.view.own },
  vinted: { title: 'Pubblica su Vinted', icon: 'send', render: (m, c) => renderVinted(m, c), count: () => state.vintedQueue?.ready || '' },
  importa: { title: 'Importa file', icon: 'upload', render: (m, c) => renderImport(m, c) },
  impostazioni: { title: 'Impostazioni', icon: 'settings', render: (m, c, p) => renderSettings(m, c, p) },
  novita: { title: 'Note di rilascio', icon: 'sparkle', render: (m) => renderReleaseNotes(m) },
};
const NAV = [['', ['dashboard', 'migrazione', 'verifiche', 'venduti', 'cataloghi']], ['Strumenti', ['vinted', 'importa', 'impostazioni', 'novita']]];

let current = { name: 'dashboard', params: {} };

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, query = ''] = raw.split('?');
  const params = Object.fromEntries(new URLSearchParams(query));
  return { name: name === 'da-cancellare' ? 'venduti' : ROUTES[name] ? name : 'dashboard', params };
}

// ---------------------------------------------------------------- Tema

const media = window.matchMedia('(prefers-color-scheme: dark)');
export function applyTheme(theme = state.settings?.theme || 'auto') {
  const dark = theme === 'dark' || (theme === 'auto' && media.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
media.addEventListener('change', () => applyTheme());

// ---------------------------------------------------------------- Avanzamento

let progressDepth = 0;
async function withProgress(title, fn) {
  let card = $('#progress');
  if (!card) {
    card = document.createElement('div');
    card.id = 'progress';
    card.className = 'progress-card';
    card.setAttribute('role', 'status');
    document.body.append(card);
  }
  progressDepth++;
  const set = ({ label = '', done = 0, total = 0 } = {}) => {
    const pct = total ? Math.min(100, Math.round((done / total) * 100)) : null;
    card.innerHTML = `<div class="label"><span><span class="spinner"></span> ${esc(title)}</span><span class="muted num">${pct === null ? '' : `${pct}%`}</span></div>
      <div class="progress${pct === null ? ' indet' : ''}"><span style="width:${pct ?? 0}%"></span></div>
      ${label ? `<div class="tiny muted" style="margin-top:6px">${esc(label)}</div>` : ''}`;
  };
  set({});
  try {
    return await fn(set);
  } finally {
    progressDepth--;
    if (!progressDepth) card.remove();
  }
}

// ---------------------------------------------------------------- Confronto dei doppi

/** Rifà il confronto. quiet: avviato da DuoFind (avviso breve, solo se cambia qualcosa). */
async function analyze({ quiet = false } = {}) {
  if (isRunning()) { if (!quiet) toast('Confronto già in corso'); return; }
  const before = { dup: state.view.accepted?.length || 0, review: state.view.review?.length || 0 };
  try {
    const r = await withProgress('Cerco i doppi', (p) => runAnalysis({ onProgress: p, extension: state.extension, auto: quiet }));
    await loadState();
    render();
    const v = state.view;
    if (!quiet || v.accepted.length !== before.dup || v.review.length !== before.review) {
      toast(`${fmtNum(v.accepted.length)} doppi, ${fmtNum(v.review.length)} da controllare${r.hashing.failed ? ` · ${fmtNum(r.hashing.failed)} foto non leggibili` : ''}`, 'ok', 6000);
    }
  } catch (e) {
    console.error(e);
    toast(e.message, 'err');
  }
}

/** Confronto automatico quando i dati sono cambiati (import, aggiornamento, modifiche). */
async function autoAnalyze() {
  if (isRunning() || backgroundRunning() || !state.loaded || !state.listings.length) return;
  if (!analysisDue(state.listings, state.lastAnalysis, { auto: false })) return;
  await analyze({ quiet: true });
}

async function refresh() {
  await loadState();
  render();
}

const checkStatus = (listings, opts) => checkStatusUI(listings, opts);
const ctx = { refresh, analyze, autoAnalyze, withProgress, applyTheme, checkStatus };
setStatusHooks({
  refresh: async (opts) => { await refresh(); if (!inExtension || opts?.analyze) autoAnalyze(); },
  onChange: () => { updateChrome(); if (current.name === 'dashboard' && !$('#modal-root')?.innerHTML) render(); },
});
setProfileHooks({ refresh, update: () => checkStatus() });
setPackageHooks({ refresh });
setMoveHooks({ refresh: async () => { await loadMoveState(); await refresh(); } });

// ---------------------------------------------------------------- Dati nella vecchia pagina (localhost)

/** Avviso in cima alla pagina quando DuoFind è aperto da localhost. */
function moveBanner() {
  if (inExtension || !state.extension.available) return '';
  if (state.movedToExtension) {
    return `<div class="banner info">${ICONS.info}<div class="grow"><b>DuoFind ora è nell'estensione</b> (dati copiati ${relTime(state.movedToExtension.at)}). Aprilo dall'icona di DuoFind nella barra di Chrome: questa pagina resta solo come copia.</div>
      <button class="btn primary sm" data-open-ext>${ICONS.external}Apri DuoFind</button><button class="btn sm" data-move>Copia di nuovo</button></div>`;
  }
  if (!state.listings.length) return '';
  return `<div class="banner warn">${ICONS.bulb}<div class="grow"><b>Sposta DuoFind nell'estensione</b>: si aggiornerà da solo anche a scheda chiusa e non servirà più avviare il server.</div>
    <button class="btn primary sm" data-move>Sposta ora</button></div>`;
}

async function moveFlow() {
  const total = state.listings.length;
  const ok = await new Promise((resolve) => {
    const m = openModal(`${modalHead('Sposta DuoFind nell\'estensione')}
      <div class="modal-body"><p>Copio nell'estensione <b>${fmtNum(total)} annunci</b>, con foto, profili, doppi e impostazioni.</p>
      <p class="small muted">Poi apri DuoFind dall'icona dell'estensione. Qui non si cancella niente.</p></div>
      <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="mv-go">Sposta</button></div>`, { onClose: () => resolve(false) });
    m.querySelector('#mv-go').addEventListener('click', () => { resolve(true); closeModal(); });
  });
  if (!ok) return;
  const counts = await guard(() => withProgress('Copio i dati nell\'estensione', (p) => moveToExtension({
    onProgress: ({ done, total: t }) => p({ label: `${fmtNum(done)} di ${fmtNum(t)}`, done, total: t }),
  })));
  if (!counts) return;
  await refresh();
  const m = openModal(`${modalHead(`${ICONS.check} Fatto`)}
    <div class="modal-body"><p><b>${fmtNum(counts.listings)} annunci</b> e ${fmtNum(counts.images)} immagini sono nell'estensione.</p>
    <p class="small muted">Da ora apri DuoFind dall'icona dell'estensione: si aggiorna da solo, anche con la scheda chiusa.</p></div>
    <div class="modal-foot"><button class="btn primary" id="mv-open">${ICONS.external}Apri DuoFind</button></div>`);
  m.querySelector('#mv-open').addEventListener('click', () => { closeModal(); openExtensionApp(); });
}

const openExtensionApp = () => guard(() => request('openApp', { hash: '#/dashboard' }));

// ---------------------------------------------------------------- Struttura

function renderShell() {
  $('#app').innerHTML = `<div class="app">
    <aside class="sidebar">
      <div class="brand">${LOGO}<div><b>DuoFind</b><small>eBay ↔ Vinted</small></div></div>
      <nav class="nav" aria-label="Sezioni">${NAV.map(([label, keys]) => `${label ? `<div class="nav-label">${label}</div>` : ''}${keys.map((k) => `<a href="#/${k}" data-route="${k}">${ICONS[ROUTES[k].icon]}<span>${ROUTES[k].title}</span>${ROUTES[k].count ? '<span class="count" data-count></span>' : ''}</a>`).join('')}`).join('')}</nav>
      <div class="sidebar-foot">
        <span class="status-chip" id="ext-chip" title=""><i class="dot"></i><span>Estensione…</span></span>
        <button class="btn ghost sm" id="theme-toggle" style="justify-content:flex-start">${ICONS.moon}<span>Tema</span></button>
      </div>
    </aside>
    <div class="main">
      <header class="topbar"><h1 id="page-title"></h1><span class="spacer"></span>
        <span class="small muted" id="last-run"></span>
        <button class="btn primary" id="check-status">${ICONS.play}Aggiorna</button>
        <button type="button" class="btn" id="full-sync">${ICONS.folder}<span>Sincronizzazione completa</span></button></header>
      <div id="global-banner"></div>
      <main class="content" id="view" tabindex="-1"></main>
    </div></div>`;
  $('#check-status').addEventListener('click', () => checkStatus());
  $('#full-sync').addEventListener('click', () => runAction(ctx, 'full-sync'));
  $('#theme-toggle').addEventListener('click', () => guard(async () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    const repo = await import('./db/repo.js');
    await repo.saveSettings({ ...state.settings, theme: next });
    state.settings.theme = next;
  }));
  $('#global-banner').addEventListener('click', (e) => {
    if (e.target.closest('[data-move]')) moveFlow();
    if (e.target.closest('[data-open-ext]')) openExtensionApp();
  });
}

function lastRunText() {
  const at = state.lastUpdate?.at;
  return at ? `Aggiornato ${relTime(at)}` : '';
}

function updateChrome() {
  if (isModern()) { updateModernChrome(current); $('#global-banner').innerHTML = moveBanner(); return; }
  $$('[data-route]').forEach((a) => {
    a.classList.toggle('active', a.dataset.route === current.name);
    const c = $('[data-count]', a);
    if (c) {
      const r = ROUTES[a.dataset.route];
      const n = r.count();
      c.textContent = n === '' ? '' : fmtNum(n);
      c.hidden = n === '' || (n === 0 && (a.dataset.route === 'vinted' || r.alert));
      c.classList.toggle('alert', !!r.alert && n > 0);
    }
    a.classList.toggle('nav-alert', !!ROUTES[a.dataset.route].alert);
  });
  $('#page-title').textContent = ROUTES[current.name].title;
  document.title = `${ROUTES[current.name].title} · DuoFind`;
  const lr = $('#last-run');
  lr.textContent = lastRunText();
  lr.title = state.lastUpdate?.at ? `Ultimo aggiornamento ${fmtDateTime(state.lastUpdate.at)}${inExtension ? ' · DuoFind si aggiorna da solo ogni 10 minuti, anche chiuso' : ''}` : '';
  const cs = $('#check-status');
  if (cs) {
    cs.disabled = !!(statusCheckRunning() || updateRunning() || backgroundRunning() || fullSyncRunning());
    const fs = $('#full-sync');
    fs.disabled = cs.disabled;
    fs.title = FULL_SYNC_HINT;
    cs.title = state.extension.available ? 'Legge i tuoi profili eBay e Vinted: annunci nuovi, venduti, eliminati e foto' : 'Richiede l\'estensione DuoFind';
  }
  const chip = $('#ext-chip');
  const ext = state.extension;
  chip.classList.toggle('on', ext.available);
  chip.querySelector('span').textContent = ext.available ? `Estensione v${ext.version}` : 'Estensione non attiva';
  chip.title = ext.available ? (ext.mode === 'extension' ? 'DuoFind aperto dall\'estensione' : 'Estensione collegata a questa pagina') : 'Serve per leggere i profili e aggiornare l\'archivio';
  $('#global-banner').innerHTML = moveBanner();
}

/** Struttura della pagina: quella nuova, o la UI Legacy. Se la nuova non si disegna, uso l'altra. */
function renderAnyShell() {
  if (!isModern()) { renderShell(); return; }
  try {
    renderModernShell({ routes: ROUTES, ctx });
    updateModernChrome(current);
  } catch (e) {
    console.error(e);
    applyUiMode('legacy');
    renderShell();
    toast('La nuova interfaccia non si è aperta: uso quella di prima (UI Legacy) per questa volta', 'err', 10000);
  }
}

function render() {
  if (!$('#view')) renderAnyShell();
  updateChrome();
  const view = $('#view');
  try {
    ROUTES[current.name].render(view, ctx, current.params);
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="banner err">${ICONS.alert}<div class="grow"><b>Errore nella visualizzazione:</b> ${esc(e.message)}</div></div>`;
  }
}

window.addEventListener('hashchange', () => {
  closeModal();
  current = parseHash();
  render();
  $('#view')?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
  if (['vinted', 'migrazione', 'solo-ebay', 'dashboard'].includes(current.name)) loadVintedQueue().then(() => updateChrome());});

// Aggiorna quando altri contesti (es. l'estensione) modificano i dati.
const reloadFromOutside = debounce(() => { if (!isRunning()) refresh(); }, 600);
try {
  const ch = new BroadcastChannel('duofind');
  ch.onmessage = (e) => { if (e.data?.type === 'changed' && e.data.origin !== CONTEXT_ID) reloadFromOutside(); };
} catch { /* BroadcastChannel non disponibile */ }

// La coda di CronoBridge cambia quando pubblichi su Vinted.
if (inExtension && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.queue || changes.cronoBridgeArchiveItems || changes.duofindVintedPublicationReview)) loadVintedQueue().then(() => { updateChrome(); if (['vinted', 'migrazione', 'dashboard'].includes(current.name) && !$('#modal-root')?.innerHTML) render(); });
    // Nuova versione trovata su GitHub: l'avviso nella Home si aggiorna.
    if (area === 'local' && changes.duofindUpdate) loadUpdateState().then(() => { if (current.name === 'dashboard' && !$('#modal-root')?.innerHTML) render(); });
  });
}

// ---------------------------------------------------------------- Avvio

// Versione 1.1: il profilo eBay importato dalla scheda Importazione era
// salvato a parte; ora fa parte dei profili collegati.
async function migrateSellerSetting() {
  if (state.settings.profiles?.ebay) return;
  const repo = await import('./db/repo.js');
  const legacy = await repo.getSetting('ebaySeller', '');
  if (!legacy) return;
  const settings = { ...state.settings, profiles: { ...state.settings.profiles, ebay: legacy, skip: { ...state.settings.profiles?.skip, ebay: false } } };
  await repo.saveSettings(settings);
  state.settings = settings;
}

async function boot() {
  try {
    await loadState();
  } catch (e) {
    console.error(e);
    $('#app').innerHTML = `<div class="content"><div class="banner err">${ICONS.alert}<div class="grow"><b>DuoFind non riesce ad aprire il database locale.</b><br>${esc(e.message)}<br><span class="small">Se stai usando la navigazione in incognito o hai bloccato i dati dei siti, riprova in una finestra normale.</span></div></div></div>`;
    return;
  }
  applyTheme();
  // Interfaccia: ?ui=legacy / ?ui=nuova nell'indirizzo cambia la scelta e la salva.
  const asked = uiParam(location.search);
  if (asked && (asked === 'legacy') !== !!state.settings.uiLegacy) {
    const repo = await import('./db/repo.js');
    state.settings = { ...state.settings, uiLegacy: asked === 'legacy' };
    await repo.saveSettings(state.settings).catch((e) => console.warn(e));
  }
  dropUiParam();
  applyUiMode(uiModeOf(state.settings));
  current = parseHash();
  render();
  state.extension = await detectExtension();
  await Promise.all([loadVintedQueue(), loadUpdateState(), loadMoveState()]);
  render();
  announceUpdate();
  await guard(migrateSellerSetting);
  // Archivio e foto non devono essere cancellati dal browser quando lo spazio scarseggia.
  navigator.storage?.persist?.().catch(() => {});
  // Copia nuova dopo un trasloco: i dati (profili compresi) arrivano dai file del trasloco.
  const incoming = await guard(checkIncomingMove);
  if (incoming) render();
  // Collegamento dei profili obbligatorio: la finestra si riapre a ogni avvio
  // finché manca un profilo (o non indichi che non usi quella piattaforma).
  const moved = !inExtension && state.movedToExtension;
  if (!moved && !incoming && missingProfiles(state.settings).length && !$('#modal-root')?.innerHTML) openProfilesDialog({ required: true }).catch((e) => console.warn(e));
  // Prima apertura della nuova interfaccia: com'è fatta (una volta sola).
  if (isModern() && !incoming) maybeShowIntro().catch((e) => console.warn(e));
  scheduleAutoStatusCheck();
  // Nella vecchia pagina (localhost) il confronto si rifà qui; nell'estensione lo fa il giro in background.
  if (!inExtension && !moved) setTimeout(() => autoAnalyze(), 1500);
  if (!inExtension && 'serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker non registrato:', e.message));
  }
}

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  toast(e.reason?.message || 'Errore inatteso', 'err');
});

boot();
