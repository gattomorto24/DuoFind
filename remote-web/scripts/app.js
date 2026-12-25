/* Avvio, navigazione, azioni comuni. Le pagine stanno in ../pages. */
import { $, html, ICON, LOGO, render, toast } from './dom.js';
import { checkProject, readable, saveProject, savedProject, supabaseBackend } from './backend.js';
import { S, apply, call, changed, follow, forget, load, now, onChange, openJobs, send, uuid } from './store.js';
import { ago, clock, isOpen, jobTitle } from './format.js';
import { ask, button, closeSheet, field, fresh, openSheet, setPath, skeleton, ui } from './parts.js';
import * as access from '../pages/access.js';
import * as home from '../pages/home.js';
import * as live from '../pages/live.js';
import * as queue from '../pages/queue.js';
import * as create from '../pages/create.js';
import * as listings from '../pages/listings.js';
import * as devicesPage from '../pages/devices.js';
import * as activity from '../pages/activity.js';
import * as fix from '../pages/fix.js';
import * as settings from '../pages/settings.js';
import * as job from '../pages/job.js';

const PAGES = { home, live, queue, new: create, listings, devices: devicesPage, activity, fix, settings, job };
const NAV = [['home', 'home', 'Panoramica'], ['live', 'live', 'Dal vivo'], ['queue', 'queue', 'Coda'], ['listings', 'tag', 'Annunci'], ['fix', 'fix', 'Interventi'], ['devices', 'computer', 'Dispositivi'], ['activity', 'log', 'Registro'], ['settings', 'settings', 'Impostazioni']];
export const DEMO = new URLSearchParams(location.search).has('demo');

const badge = (route) => (route === 'fix' ? S.problems.size + openJobs().filter((j) => j.status === 'attention').length : route === 'queue' ? openJobs().length : 0);
const unread = () => S.totals?.unread || 0;

// ------------------------------------------------------------ Disegno

function banners() {
  return html`${DEMO ? html`<div class="demo" role="note"><b>Modalità demo</b> Computer, annunci e comandi sono inventati. <a href="${location.pathname}">Esci</a></div>` : ''}
    ${S.update ? html`<div class="note">C’è una versione nuova del sito. <button type="button" data-act="reload">Aggiorna</button></div>` : ''}
    ${S.loaded && !fresh() ? html`<div class="note stale" role="status">${S.online ? 'Non riesco ad aggiornare.' : 'Sei senza connessione.'} Vedi i dati delle ${clock(S.okAt)}: potrebbero essere cambiati. <button type="button" data-act="refresh">Riprova</button></div>` : ''}`;
}
function shell(page) {
  const link = ([route, icon, label]) => html`<a href="#/${route}" class="nav-item" ${ui.route === route || (ui.route === 'job' && route === 'queue') ? html`aria-current="page"` : ''}>${ICON[icon]}<span>${label}</span>${badge(route) ? html`<em class="${route === 'fix' ? 'warn' : ''}">${badge(route)}</em>` : ''}</a>`;
  const content = S.loaded ? page.render() : S.error ? html`<div class="empty">${ICON.fix}<h3>Non riesco a leggere i dati</h3><p>${S.error}</p>${button('refresh', 'retry', 'Riprova', { kind: 'primary' })}</div>` : skeleton(6);
  return html`<a class="skip" href="#main">Vai al contenuto</a>
    <aside class="side"><a class="brand" href="#/home">${LOGO}<span>DuoFind <b>Remote</b></span></a><a class="btn primary" href="#/new">${ICON.plus}<span>Nuova operazione</span></a><nav aria-label="Pagine">${NAV.map(link)}</nav></aside>
    <div class="page">${banners()}
      <header class="top">${page.back ? html`<a class="icon-btn" href="${page.back()}" aria-label="Indietro">${ICON.left}</a>` : ''}<h1 tabindex="-1">${page.title()}</h1>
        <button type="button" class="icon-btn" data-act="notifications" aria-label="Notifiche${unread() ? `, ${unread()} da leggere` : ''}">${ICON.bell}${unread() ? html`<em>${unread() > 99 ? '99+' : unread()}</em>` : ''}</button></header>
      <main id="main">${content}</main></div>
    <nav class="tabs" aria-label="Pagine principali">${[NAV[0], NAV[2]].map(link)}<a href="#/new" class="nav-item add" aria-label="Nuova operazione">${ICON.plus}</a>${link(NAV[4])}<button type="button" class="nav-item" data-act="more" ${['live', 'listings', 'devices', 'activity', 'settings'].includes(ui.route) ? html`aria-current="page"` : ''}>${ICON.more}<span>Altro</span></button></nav>`;
}
function sheetHtml() {
  const s = ui.sheet;
  return s ? html`<form method="dialog" data-submit="sheet"><header><h2>${s.title}</h2><button type="button" class="icon-btn" data-act="sheet-close" aria-label="Chiudi">${ICON.x}</button></header><div class="sheet-body">${s.body()}</div>${s.foot ? html`<footer>${s.foot()}</footer>` : ''}</form>` : '';
}

let frame = 0;
function draw() {
  frame = 0;
  const app = $('#app');
  const page = PAGES[ui.route];
  render(app, S.phase === 'ready' ? shell(page) : access.render());
  app.className = S.phase === 'ready' ? '' : 'gate';
  document.title = S.phase === 'ready' ? `${badge('fix') ? `(${badge('fix')}) ` : ''}${page.title()} · DuoFind Remote` : 'DuoFind Remote';
  const sheet = $('#sheet') || document.body.appendChild(Object.assign(document.createElement('dialog'), { id: 'sheet' }));
  sheet.setAttribute('aria-label', ui.sheet?.title || '');
  render(sheet, sheetHtml());
  if (ui.sheet && !sheet.open) { sheet.showModal(); sheet.querySelector('input:not([type=checkbox]),textarea')?.focus({ preventScroll: true }); }
  if (!ui.sheet && sheet.open) sheet.close();
}
// Con la pagina nascosta il browser ferma i fotogrammi: il titolo della scheda (interventi da fare) si aggiorna lo stesso.
const redraw = () => { frame ||= document.hidden ? setTimeout(draw, 200) : requestAnimationFrame(draw); };
onChange(redraw);

function go() {
  const [, route = '', arg = ''] = location.hash.match(/^#\/([a-z]+)(?:\/([\w:.-]+))?/) || [];
  if (location.hash && !location.hash.startsWith('#/')) return; // indirizzi di Supabase (recupero password)
  const moved = ui.route !== (PAGES[route] ? route : 'home') || ui.arg !== arg;
  ui.route = PAGES[route] ? route : 'home'; ui.arg = arg;
  if (ui.sheet) closeSheet();
  PAGES[ui.route].enter?.(arg);
  redraw();
  if (moved) { scrollTo(0, 0); requestAnimationFrame(() => $('h1')?.focus({ preventScroll: true })); }
}

// ------------------------------------------------------------ Azioni

/** Esegue un'azione una volta sola per volta e racconta l'errore. */
export async function guard(key, fn) {
  if (ui.busy.has(key)) return undefined;
  ui.busy.add(key); changed();
  try { return await fn(); } catch (e) { const r = readable(e); toast(r.message, 'bad'); return undefined; } finally { ui.busy.delete(key); changed(); }
}
const theJob = (d) => S.jobs.get(d.id);
const command = (type, done) => (d) => guard(`${type}${d.id}`, async () => {
  const j = theJob(d);
  if (!j.device_id) throw new Error('Nessun computer ha ancora preso questa operazione.');
  await send(j.device_id, type, { job: j.id }); toast(done);
});
const patchJob = (id, patch, message) => guard(`patch${id}`, async () => { await call('update_job', { p_job: id, p_patch: patch }, 'jobs'); if (message) toast(message); });

function jobMenu({ id }) {
  openSheet({ title: jobTitle(theJob({ id })), body: () => {
    const j = theJob({ id }); if (!j) return '';
    const queued = j.status === 'queued' && j.origin === 'remote';
    const line = (act, icon, label, extra = {}) => html`<li><button type="button" class="menu-item" data-act="${act}" data-id="${id}" ${Object.entries(extra).map(([k, v]) => html`data-${k}="${v}" `)}>${ICON[icon]}<span>${label}</span></button></li>`;
    return html`<ul class="menu">
      ${queued ? html`${line('job-start', 'play', 'Avvia ora')}${j.auto_start ? line('job-hold', 'pause', 'Metti in pausa: non parte da sola') : line('job-auto', 'clock', 'Fai partire da sola')}${line('job-time', 'clock', j.run_at ? 'Cambia orario' : 'Programma un orario')}
        ${j.priority < 2 ? line('job-priority', 'up', 'Priorità alta', { value: 2 }) : line('job-priority', 'down', 'Priorità normale', { value: 1 })}${line('job-rename', 'edit', 'Cambia nome')}` : ''}
      ${j.status === 'running' || j.status === 'preparing' ? line('job-pause', 'pause', 'Metti in pausa') : ''}${['paused', 'attention'].includes(j.status) ? line('job-resume', 'play', 'Riprendi') : ''}
      ${j.origin === 'remote' ? line('job-copy', 'copy', 'Duplica in una nuova operazione') : ''}<li><a class="menu-item" href="#/job/${id}">${ICON.right}<span>Vedi i dettagli</span></a></li>
      ${isOpen(j) ? line('job-cancel', 'x', 'Annulla') : ''}</ul>`; } });
}
const toLocal = (v) => { const d = new Date(v); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

const actions = {
  none() {},
  reload: () => location.reload(),
  refresh: () => load(),
  set: (d) => { setPath(d.path, d.value); PAGES[ui.route].bound?.(d.path); },
  more: () => openSheet({ title: 'Altro', body: () => html`<ul class="menu">${NAV.filter(([r]) => !['home', 'queue', 'fix'].includes(r)).map(([r, icon, label]) => html`<li><a class="menu-item" href="#/${r}">${ICON[icon]}<span>${label}</span></a></li>`)}</ul>` }),
  'sheet-close': closeSheet,
  'sheet-yes': async () => { const run = ui.sheet?.yes; const keep = await run?.(); if (!keep) closeSheet(); },
  notifications: () => {
    const seen = [...S.notifications.values()].filter((n) => !n.read_at).map((n) => n.id);
    openSheet({ title: 'Notifiche', body: () => { const list = [...S.notifications.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)); return list.length ? html`<ul class="list">${list.map((n) => html`<li class="row note-row ${seen.includes(n.id) ? 'new' : ''}" data-row="${n.id}"><i class="dot ${n.level}"></i><a class="row-main" href="#/${n.kind === 'intervention' || n.kind === 'job_failed' ? 'fix' : n.job_id ? `job/${n.job_id}` : 'devices'}"><b>${n.title}</b>${n.body ? html`<span class="muted">${n.body}</span>` : ''}<span class="tiny muted">${ago(n.created_at, now())}</span></a></li>`)}</ul>` : html`<p class="muted">Nessuna notifica. Qui arrivano le operazioni finite, gli errori e i computer che non rispondono.</p>`; } });
    if (seen.length) S.backend.rpc('mark_notifications_read', { p_ids: null }).then(() => { if (S.totals) S.totals.unread = 0; for (const n of S.notifications.values()) n.read_at ||= new Date(now()).toISOString(); changed(); }, () => {});
  },
  'job-menu': jobMenu,
  'job-pause': command('PAUSE_JOB', 'Pausa inviata: finisce l’annuncio in corso, poi si ferma'),
  'job-resume': command('RESUME_JOB', 'Ripresa inviata'),
  'job-start': command('START_JOB', 'Avvio inviato'),
  'job-retry': command('RETRY_FAILED_ITEMS', 'Riprova inviato'),
  'job-hold': ({ id }) => patchJob(id, { auto_start: false }, 'Non partirà da sola'),
  'job-auto': ({ id }) => patchJob(id, { auto_start: true, clear_run_at: true }, 'Partirà appena il computer è libero'),
  'job-priority': ({ id, value }) => patchJob(id, { priority: Number(value) }, 'Priorità cambiata'),
  'job-rename': ({ id }) => { ui.form = { title: S.jobs.get(id).title }; openSheet({ title: 'Cambia nome', body: () => field('Nome', 'form.title', { maxlength: 120 }), foot: () => button('sheet-yes', '', 'Salva', { kind: 'primary' }), yes: () => patchJob(id, { title: ui.form.title.trim() }) }); },
  'job-time': ({ id }) => {
    const j = S.jobs.get(id); ui.form = { at: toLocal(j.run_at || now() + 3600e3) };
    openSheet({ title: 'Quando parte', body: () => html`${field('Non prima di', 'form.at', { type: 'datetime-local' })}<p class="muted">A quell’ora parte se il computer è acceso e libero; altrimenti appena può.</p>`, foot: () => button('sheet-yes', '', 'Salva', { kind: 'primary' }), yes: () => patchJob(id, { run_at: new Date(ui.form.at).toISOString(), auto_start: true }, 'Orario salvato') });
  },
  'job-copy': ({ id }) => { create.startFrom(S.jobs.get(id)); location.hash = '#/new'; },
  'job-cancel': ({ id }) => { const j = S.jobs.get(id); ask('Annullare l’operazione?', html`<b>${jobTitle(j)}</b> si ferma dopo l’annuncio in corso. Quelli già pubblicati restano su Vinted.`, 'Annulla operazione', () => guard(`cancel${id}`, async () => { const r = await S.backend.rpc('cancel_job', { p_job: id, p_command: uuid() }); toast(r.state === 'requested' ? 'Annullamento inviato al computer' : 'Operazione annullata'); if (r.state === 'cancelled') apply('jobs', 'UPDATE', { ...S.jobs.get(id), status: 'cancelled', updated_at: new Date(now()).toISOString() }); })); },
  'job-release': ({ id }) => ask('Chiudere senza il computer?', 'Usalo solo se quel computer non tornerà. Un annuncio lasciato a metà resta «da verificare», così non finisce due volte su Vinted.', 'Chiudi operazione', () => guard(`release${id}`, async () => { await S.backend.rpc('release_job', { p_job: id }); await load(); })),
  'command-cancel': ({ id }) => guard(`cc${id}`, async () => { await S.backend.rpc('cancel_command', { p_id: id }); await load(); }),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (e.target.id === 'sheet') { closeSheet(); redraw(); return; }
  if (e.target.closest('#sheet a[href^="#/"]')) { closeSheet(); redraw(); }
  if (!el || el.disabled) return;
  const { act, ...data } = el.dataset;
  const run = PAGES[ui.route]?.actions?.[act] || access.actions[act] || actions[act];
  if (!run) return;
  const fromMenu = el.closest('.menu');
  if (fromMenu) closeSheet();
  Promise.resolve(run(data, el)).catch((x) => toast(readable(x).message, 'bad'));
  redraw();
});
document.addEventListener('input', (e) => { const p = e.target.dataset?.bind; if (!p) return; setPath(p, e.target.value); PAGES[ui.route]?.bound?.(p); redraw(); });
document.addEventListener('change', (e) => {
  const { toggle, ...data } = e.target.dataset || {}; if (!toggle) return;
  const run = PAGES[ui.route]?.actions?.[toggle] || access.actions[toggle];
  Promise.resolve(run?.(data, e.target)).catch((x) => { e.target.checked = !e.target.checked; toast(readable(x).message, 'bad'); });
  redraw();
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = e.target.dataset.submit;
  if (name === 'sheet') { if (ui.sheet?.yes) actions['sheet-yes'](); return; }
  (PAGES[ui.route]?.actions?.[name] || access.actions[name])?.({}, e.target); redraw();
});
document.addEventListener('cancel', (e) => { if (e.target.id === 'sheet') { e.preventDefault(); closeSheet(); redraw(); } }, true);
// Un'immagine che non arriva diventa il segnaposto, senza icona rotta.
document.addEventListener('error', (e) => { if (e.target.classList?.contains('thumb')) e.target.classList.add('none'); }, true);
queue.wireDrag(document);

addEventListener('hashchange', go);
addEventListener('online', () => { S.online = true; if (S.phase === 'ready') load(); redraw(); });
addEventListener('offline', () => { S.online = false; redraw(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.phase === 'ready') load(); });
setInterval(() => { if (!document.hidden) redraw(); }, 10000);

// ------------------------------------------------------------ Avvio

export async function enter(user) {
  if (!user) { forget(); S.phase = 'login'; redraw(); return; }
  if (S.user?.id === user.id && S.phase === 'ready') return;
  forget(); S.user = user; S.phase = 'ready'; redraw();
  follow(); await load();
  PAGES[ui.route].enter?.(ui.arg);
}
export async function connect(project) {
  const p = checkProject(project.url, project.key);
  S.backend = await supabaseBackend(p);
  S.backend.fixed = project.fixed;
  S.backend.auth.onChange((event, user) => {
    if (event === 'PASSWORD_RECOVERY') { S.user = user; S.phase = 'recovery'; redraw(); } else if (event === 'SIGNED_OUT') { if (S.phase === 'ready' && !S.leaving) S.message = 'Accesso scaduto: entra di nuovo.'; S.leaving = false; enter(null); } else if (event === 'SIGNED_IN' && S.phase === 'login') enter(user);
  });
  const recovering = /type=recovery/.test(location.hash);
  const user = await S.backend.auth.user();
  if (!recovering && S.phase !== 'recovery') await enter(user);
}
export const forgetProject = () => { saveProject(null); S.backend = null; forget(); S.phase = 'setup'; redraw(); };

async function start() {
  go();
  if (DEMO) { S.backend = (await import('./demo.js')).demoBackend(); await enter(await S.backend.auth.user()); return; }
  let project = null;
  try { project = savedProject(); } catch (e) { S.message = e.message; }
  if (!project) { S.phase = 'setup'; redraw(); return; }
  try { await connect(project); } catch (e) { S.message = readable(e).message; S.phase = 'login'; redraw(); }
}
if ('serviceWorker' in navigator && !DEMO && isSecureContext) {
  navigator.serviceWorker.register('service-worker.js').then((reg) => {
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) { S.update = true; redraw(); } }); });
  }, (e) => console.warn('Service worker:', e.message));
}
start();
