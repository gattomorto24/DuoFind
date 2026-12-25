// Struttura dell'interfaccia 2.0: barra delle sezioni a sinistra (in basso sui
// telefoni), barra in alto con ricerca, stato dell'aggiornamento, «Aggiorna» e
// menu «Strumenti», intestazione della pagina con le schede della sezione.
// Gli indirizzi (#/da-cancellare, #/annunci…) sono gli stessi della UI Legacy.

import { $, $$, esc, ICONS, LOGO, fmtNum, relTime, fmtDateTime, guard, openModal, closeModal, modalHead } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { inExtension } from '../services/extension-client.js';
import { statusCheckRunning } from '../services/status-check.js';
import { updateRunning } from '../services/auto-update.js';
import { fullSyncRunning, FULL_SYNC_HINT } from '../services/full-sync.js';
import { isRunning } from '../services/analysis.js';
import { backgroundRunning } from './status-runner.js';
import { menuItemsHtml, closeMenus } from './menu.js';
import { buildActions, runAction, ACTION_GROUPS } from './actions.js';
import { openPalette } from './palette.js';
import { setUiLegacy } from './ui-mode.js';

/** Sezioni (barra a sinistra) e le pagine che contengono, come schede. */
export const SECTIONS = [
  { key: 'home', title: 'Home', icon: 'home', routes: ['dashboard'] },
  { key: 'migration', title: 'Migrazione', icon: 'folder', routes: ['migrazione'] },
  { key: 'checks', title: 'Verifiche', icon: 'inbox', routes: ['verifiche'] },
  { key: 'sales', title: 'Venduti', icon: 'review', routes: ['venduti'] },
  { key: 'vinted', title: 'Vinted', icon: 'send', routes: ['vinted'] },
  { key: 'books', title: 'Libri', icon: 'list', routes: ['cataloghi'] },
  { key: 'import', title: 'Importa', icon: 'upload', routes: ['importa'], bottom: true },
  { key: 'settings', title: 'Impostazioni', icon: 'settings', routes: ['impostazioni', 'novita'], bottom: true },
];

/** Titolo della scheda e riga sotto il titolo, per ogni pagina. */
export const PAGES = {
  dashboard: { tab: 'Home', sub: 'Cosa fare adesso e come stanno i tuoi annunci' },
  migrazione: { tab: 'Migrazione eBay → Vinted', sub: 'Categorie del negozio e annunci ancora da pubblicare' },
  verifiche: { tab: 'Verifiche', sub: 'Annunci spariti da eBay o da Vinted: controlla se toglierli anche dall\'altra parte' },
  venduti: { tab: 'Venduti', sub: 'Disponibilità degli articoli collegati fra eBay e Vinted' },
  cataloghi: { tab: 'Cataloghi libri', sub: 'Il file dei tuoi libri per Comprovendolibri, AbeBooks e Maremagnum' },
  verificare: { tab: 'Da controllare', sub: 'Potrebbero essere lo stesso oggetto: guarda le foto e decidi tu' },
  annunci: { tab: 'Tutti', sub: 'Tutti i tuoi annunci eBay e Vinted, con filtri e ricerca' },
  duplicati: { tab: 'Doppi', sub: 'Lo stesso oggetto su eBay e su Vinted' },
  'solo-ebay': { tab: 'Solo eBay', sub: 'Non ancora su Vinted: preparali e pubblicali' },
  vinted: { tab: 'Vinted', sub: 'Prepara gli annunci da eBay e pubblicali con CronoBridge' },
  importa: { tab: 'Importa', sub: 'Aggiungi annunci da file, link o dai tuoi profili' },
  impostazioni: { tab: 'Impostazioni', sub: 'Aggiornamento automatico, foto, dati, aspetto e versione' },
  novita: { tab: 'Note di rilascio', sub: 'Le novità di ogni versione, con giorno e ora di pubblicazione' },
};

export const sectionOf = (route) => SECTIONS.find((s) => s.routes.includes(route)) || SECTIONS[0];

let routesRef = {};
let ctxRef = null;

/** Conteggio di una pagina ('' se non ne ha). */
const countOf = (route) => {
  const r = routesRef[route];
  return r?.count ? r.count() : '';
};

/** Sezioni per la ricerca (Ctrl+K). */
function paletteSections() {
  return Object.entries(PAGES).map(([route, p]) => {
    const sec = sectionOf(route);
    const n = countOf(route);
    return { title: sec.routes.length > 1 ? `${sec.title} › ${p.tab}` : p.tab, sub: p.sub, icon: routesRef[route]?.icon || sec.icon, hash: `#/${route}`, count: n === '' ? '' : fmtNum(n), keywords: route.replace('-', ' ') };
  });
}

export function openSearch() {
  if (!ctxRef) return;
  if ($('#modal-root')?.innerHTML) closeModal();
  openPalette(ctxRef, paletteSections());
}

/** Menu «Strumenti»: i comandi raggruppati in colonne, rifatto a ogni apertura. */
function toolsMenuHtml() {
  const actions = buildActions(ctxRef).filter((a) => a.menu);
  return ACTION_GROUPS.map(([g, title]) => {
    const list = actions.filter((a) => a.group === g);
    if (!list.length) return '';
    return `<div class="mn-group">${menuItemsHtml([{ heading: title }, ...list.map((a) => ({ icon: a.icon, label: a.label, sub: a.disabled || a.sub, disabled: !!a.disabled, attrs: `data-action="${esc(a.id)}"` }))])}</div>`;
  }).join('') + `<div class="mn-foot"><span>${ICONS.search} Tutti i comandi e gli annunci: <kbd>Ctrl</kbd> <kbd>K</kbd></span></div>`;
}

export function renderModernShell({ routes, ctx }) {
  routesRef = routes;
  ctxRef = ctx;
  const railItem = (s) => `<a class="rail-item" href="#/${s.routes[0]}" data-section="${s.key}" title="${esc(s.title)}">${ICONS[s.icon]}<span>${esc(s.title)}</span><i class="rail-badge" data-badge hidden></i></a>`;
  $('#app').innerHTML = `<div class="app2">
    <nav class="rail" aria-label="Sezioni">
      <a class="rail-brand" href="#/dashboard" title="DuoFind · Home" aria-label="DuoFind, Home">${LOGO}</a>
      ${SECTIONS.filter((s) => !s.bottom).map(railItem).join('')}
      <span class="rail-spacer"></span>
      ${SECTIONS.filter((s) => s.bottom).map(railItem).join('')}
      <span class="rail-ext" id="ext-chip" title=""><i class="dot"></i><span></span></span>
    </nav>
    <div class="main2">
      <header class="topbar2">
        <button type="button" class="cmdk" id="open-search" aria-label="Cerca annunci, sezioni e comandi (Ctrl+K)">${ICONS.search}<span>Cerca annunci, sezioni e comandi…</span><kbd>Ctrl K</kbd></button>
        <span class="spacer"></span>
        <span class="sync-pill" id="sync-pill" role="status"><i class="dot"></i><span></span></span>
        <button type="button" class="btn primary" id="check-status">${ICONS.play}<span>Aggiorna</span></button>
        <button type="button" class="btn" id="full-sync">${ICONS.folder}<span>Sincronizzazione completa</span></button>
        <div class="mn tools-mn" data-align="end"><button type="button" class="btn" id="tools-toggle" data-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-controls="tools-pop">${ICONS.grid}<span>Strumenti</span>${ICONS.chevD}</button>
          <div class="mn-pop tools-pop" id="tools-pop" role="menu" hidden></div></div>
        <button type="button" class="icon-btn" id="theme-toggle" title="Tema chiaro o scuro" aria-label="Tema chiaro o scuro">${ICONS.moon}</button>
      </header>
      <div id="global-banner"></div>
      <div class="page-head" id="page-head"></div>
      <main class="content" id="view" tabindex="-1"></main>
    </div></div>`;
  $('#check-status').addEventListener('click', () => ctx.checkStatus());
  $('#full-sync').addEventListener('click', () => runAction(ctx, 'full-sync'));
  $('#open-search').addEventListener('click', () => openSearch());
  $('#theme-toggle').addEventListener('click', () => {
    runAction(ctx, 'theme');
    $('#theme-toggle').innerHTML = document.documentElement.dataset.theme === 'dark' ? ICONS.sun : ICONS.moon;
  });
  // Il menu si riempie un attimo prima di aprirsi (fase di cattura: prima del gestore dei menu).
  $('#tools-toggle').addEventListener('click', () => { $('#tools-pop').innerHTML = toolsMenuHtml(); }, true);
  $('#tools-pop').addEventListener('click', (e) => {
    const b = e.target.closest('[data-action]');
    if (!b || b.disabled) return;
    closeMenus();
    runAction(ctx, b.dataset.action);
  });
}

// Ctrl+K (o Cmd+K): ricerca, da qualunque punto.
document.addEventListener('keydown', (e) => {
  if (!ctxRef || document.documentElement.dataset.ui !== 'modern') return;
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openSearch();
  }
});

function syncText() {
  if (fullSyncRunning()) return { cls: 'run', text: 'Sincronizzazione completa…' };
  const running = statusCheckRunning() || updateRunning() || backgroundRunning() || isRunning();
  if (running) return { cls: 'run', text: 'Aggiornamento in corso…' };
  const at = state.lastUpdate?.at;
  if (!state.extension.available) return { cls: 'off', text: 'Estensione non attiva' };
  if (!at) return { cls: 'warn', text: 'Mai aggiornato' };
  const old = Date.now() - Date.parse(at) > 36 * 3600 * 1000;
  return { cls: old ? 'warn' : 'ok', text: `Aggiornato ${relTime(at)}` };
}

export function updateModernChrome(current) {
  const sec = sectionOf(current.name);
  // Barra a sinistra: sezione attiva, numeri.
  $$('.rail-item').forEach((a) => {
    const s = SECTIONS.find((x) => x.key === a.dataset.section);
    a.classList.toggle('active', s === sec);
    a.setAttribute('aria-current', s === sec ? 'page' : 'false');
    const badge = $('[data-badge]', a);
    const n = ['vinted', 'checks'].includes(s.key) ? Number(countOf(s.routes[0])) || 0 : 0;
    badge.hidden = !n;
    badge.textContent = n > 999 ? '999+' : fmtNum(n);
  });
  // Intestazione della pagina e schede della sezione.
  const page = PAGES[current.name] || { tab: routesRef[current.name]?.title || '', sub: '' };
  const title = sec.routes.length > 1 ? sec.title : page.tab;
  const tabs = sec.routes.length > 1 ? `<nav class="tabs" aria-label="${esc(sec.title)}">${sec.routes.map((r) => {
    const n = countOf(r);
    const alert = !!routesRef[r]?.alert && n > 0;
    return `<a class="tab${r === current.name ? ' on' : ''}" href="#/${r}" ${r === current.name ? 'aria-current="page"' : ''}>${ICONS[routesRef[r]?.icon] || ''}<span>${esc(PAGES[r]?.tab || r)}</span>${n === '' ? '' : `<b class="tab-count${alert ? ' alert' : ''}">${fmtNum(n)}</b>`}</a>`;
  }).join('')}</nav>` : '';
  $('#page-head').innerHTML = `<div class="ph-row"><div><h1 id="page-title">${esc(title)}</h1><p class="ph-sub">${esc(page.sub)}</p></div></div>${tabs}`;
  document.title = `${page.tab} · DuoFind`;
  // Barra in alto.
  const s = syncText();
  const pill = $('#sync-pill');
  pill.className = `sync-pill ${s.cls}`;
  pill.querySelector('span').textContent = s.text;
  pill.title = state.lastUpdate?.at ? `Ultimo aggiornamento ${fmtDateTime(state.lastUpdate.at)}${inExtension && state.settings?.sync?.auto ? ` · Aggiornamento automatico ogni ${state.settings.sync.everyHours} ore` : ''}` : '';
  const cs = $('#check-status');
  cs.disabled = !!(statusCheckRunning() || updateRunning() || backgroundRunning() || fullSyncRunning());
  const fs = $('#full-sync');
  fs.disabled = cs.disabled;
  fs.title = FULL_SYNC_HINT;
  cs.title = state.extension.available ? 'Legge i tuoi profili eBay e Vinted: annunci nuovi, venduti, eliminati e foto' : 'Richiede l\'estensione DuoFind';
  const chip = $('#ext-chip');
  const ext = state.extension;
  chip.classList.toggle('on', ext.available);
  chip.querySelector('span').textContent = ext.available ? `v${ext.version}` : 'off';
  chip.title = ext.available ? `Estensione DuoFind ${ext.version} attiva` : 'Estensione non attiva: serve per leggere i profili e aggiornare l\'archivio';
  $('#theme-toggle').innerHTML = document.documentElement.dataset.theme === 'dark' ? ICONS.sun : ICONS.moon;
}

// ---------------------------------------------------------------- Benvenuto nella 2.0

/** Una volta sola: com'è fatta la nuova interfaccia e dove si torna a quella di prima. */
export async function maybeShowIntro() {
  if (!state.listings.length || $('#modal-root')?.innerHTML) return;
  const seen = await repo.getMeta('uiIntro').catch(() => null);
  if (seen) return;
  await repo.setMeta('uiIntro', { at: new Date().toISOString(), version: '2' }).catch(() => {});
  const point = (icon, title, text) => `<li>${ICONS[icon]}<span><b>${title}</b><small>${text}</small></span></li>`;
  const m = openModal(`${modalHead('Benvenuto nella nuova DuoFind')}
    <div class="modal-body">
      <p style="margin-top:0">Stessi dati e stesse funzioni, organizzati meglio:</p>
      <ul class="intro-list">
        ${point('folder', 'Migrazione', 'Scegli una categoria del negozio eBay e prepara gli annunci che mancano su Vinted.')}
        ${point('inbox', 'Verifiche', 'Gli annunci spariti da una parte e ancora in vendita dall\'altra: decidi se toglierli.')}
        ${point('review', 'Venduti', 'Controlla gli articoli collegati che risultano ancora online su un altro portale.')}
        ${point('tool', 'Strumenti', 'In alto a destra: tutti i comandi (Vinted, backup, esportazioni, versione) raggruppati.')}
        ${point('search', 'Ctrl + K', 'Cerca un annuncio, una pagina o un comando e premi Invio.')}
        ${point('layout', 'UI Legacy', 'Preferisci quella di prima? Impostazioni › Aspetto › UI Legacy.')}
      </ul>
    </div>
    <div class="modal-foot"><button class="btn ghost" id="intro-legacy">Usa quella di prima</button><button class="btn primary" data-close>Inizia</button></div>`);
  m.querySelector('#intro-legacy').addEventListener('click', () => guard(() => setUiLegacy(true)));
}
