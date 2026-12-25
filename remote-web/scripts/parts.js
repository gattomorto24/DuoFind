// Pezzi riusati dalle pagine: stato, striscia degli annunci, righe, pulsanti, fogli.
import { html, https, ICON } from './dom.js';
import { S, activeJob, now, sessionOf, waitingCommand } from './store.js';
import { ago, clock, deviceState, etaText, euro, isOpen, itemState, jobState, jobTitle, num, plural, readingState, remaining, TYPES, when } from './format.js';

/** Stato dell'interfaccia (pagina, filtri, foglio aperto, campi). */
export const ui = { route: 'home', arg: '', sheet: null, busy: new Set(), form: {}, w: null };

/** Se i dati in pagina sono abbastanza recenti da raccontarli come attuali. */
export const fresh = () => S.online && !S.error && S.okAt && Date.now() - S.okAt < 150000;

export const pill = ([label, tone], extra = '') => html`<span class="pill ${tone} ${extra}"><i></i>${label}</span>`;
export const button = (act, icon, label, { kind = '', data = {}, disabled = false, small = false } = {}) => html`<button type="button" class="btn ${kind} ${small ? 'sm' : ''}" data-act="${act}" ${attrs(data)} ${disabled ? html`disabled` : ''}>${icon ? ICON[icon] : ''}<span>${label}</span></button>`;
export const iconButton = (act, icon, label, data = {}, disabled = false) => html`<button type="button" class="icon-btn" data-act="${act}" aria-label="${label}" title="${label}" ${attrs(data)} ${disabled ? html`disabled` : ''}>${ICON[icon]}</button>`;
export const attrs = (data) => Object.entries(data).map(([k, v]) => html`data-${k}="${v}" `);
export const empty = (icon, title, text, action = '') => html`<div class="empty">${ICON[icon]}<h3>${title}</h3><p>${text}</p>${action}</div>`;
export const skeleton = (rows = 4) => html`<div class="skeleton" aria-hidden="true">${Array.from({ length: rows }, () => html`<div><i></i><span></span></div>`)}</div>`;
export const thumb = (url) => (https(url) ? html`<img class="thumb" src="${https(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : html`<span class="thumb none">${ICON.image}</span>`);

export function stateOf(device) {
  const s = deviceState(device, sessionOf(device), now());
  return fresh() ? s : { ...s, fresh: false };
}
export const statePill = (st) => pill([st.label, st.fresh ? st.tone : 'off'], st.fresh ? '' : 'stale');
export const seenText = (st) => (st.seen ? (st.fresh ? `aggiornato ${ago(st.seen, now())}` : `ultimo segnale ${ago(st.seen, now())}`) : 'nessun segnale finora');

/** Una tacca per annuncio: si vede a colpo d'occhio dove sono gli errori. */
export function strip(job, items) {
  const list = items && items.size && items.size <= 240 ? [...items.values()].sort((a, b) => a.ordinal - b.ordinal) : null;
  const label = `${job.done} fatti, ${job.failed} da sistemare, ${job.skipped} saltati, ${remaining(job)} da fare su ${job.total}`;
  if (list) return html`<svg class="strip" viewBox="0 0 ${list.length} 1" preserveAspectRatio="none" role="img" aria-label="${label}">${list.map((it, i) => html`<rect class="s-${it.status}" x="${i}" y="0" width="${list.length > 100 ? 1 : 0.8}" height="1"/>`)}</svg>`;
  const total = Math.max(1, job.total); let x = 0;
  const part = (cls, n) => { const r = n ? html`<rect class="s-${cls}" x="${x}" y="0" width="${n}" height="1"/>` : ''; x += n; return r; };
  return html`<svg class="strip thin" viewBox="0 0 ${total} 1" preserveAspectRatio="none" role="img" aria-label="${label}"><rect class="s-pending" x="0" y="0" width="${total}" height="1"/>${part('completed', job.done)}${part('failed', job.failed)}${part('skipped', job.skipped)}</svg>`;
}

const bar = (share, label) => html`<svg class="strip thin" viewBox="0 0 100 1" preserveAspectRatio="none" role="img" aria-label="${label}"><rect class="s-pending" x="0" y="0" width="100" height="1"/><rect class="s-completed" x="0" y="0" width="${Math.round(share * 100)}" height="1"/></svg>`;
const profileRows = (list, isFresh) => (list.length ? html`<ul class="profiles">${list.map((p) => html`<li class="${p.state}"><b>${p.name}</b><span>${p.state === 'reading' && isFresh ? html`<i class="spin" aria-hidden="true"></i>` : ''}${p.text}</span>${p.state === 'reading' && p.share ? bar(p.share, p.text) : ''}${p.error ? html`<small class="warn-text">${p.error}</small>` : ''}</li>`)}</ul>` : '');

/** La lettura in corso su un computer: passo, numeri e un rigo per profilo. */
export function readingNow(session, st, { title = true } = {}) {
  const r = readingState(session, now())?.now;
  if (!r) return '';
  return html`<div class="reading">${title ? html`<h3>${r.title}${r.auto ? html` <span class="muted">in automatico</span>` : ''}</h3>` : ''}
    <p class="numbers">${st.fresh ? html`<i class="spin" aria-hidden="true"></i>` : ''}${[r.step, r.count].filter(Boolean).join(': ')}</p>${r.share != null ? bar(r.share, r.count) : ''}
    ${r.phase ? html`<p class="muted">${r.phase}</p>` : ''}${profileRows(r.profiles, st.fresh)}${r.extra ? html`<p class="tiny muted">${r.extra}</p>` : ''}</div>`;
}
/** Com'è andata l'ultima volta: profili uno per uno e sincronizzazione completa. */
export function readingLast(session) {
  const r = readingState(session, now());
  if (!r) return '';
  return html`<section><header class="sec"><h2>Profili</h2></header><p class="muted">${r.when}</p>${profileRows(r.profiles, false)}
    ${r.full ? html`<div class="row-top full"><b>Sincronizzazione completa</b>${pill([r.full.title, r.full.tone])}</div><p class="muted">${r.full.text}</p>${r.full.stop ? html`<p class="warn-text">${r.full.stop}</p>` : ''}` : ''}</section>`;
}

export function jobNumbers(job, session, isFresh) {
  if (!job.total) return job.phase || (job.status === 'queued' && job.params?.limit ? `fino a ${plural(job.params.limit, 'annuncio', 'annunci')}` : TYPES[job.type]);
  const worked = job.done + job.failed + job.skipped;
  return [`${num(worked)} di ${num(job.total)}`, job.failed ? `${num(job.failed)} da sistemare` : '', job.skipped ? plural(job.skipped, 'saltato', 'saltati') : '', etaText(session, isFresh) && `${etaText(session, isFresh)} alla fine`].filter(Boolean).join(' · ');
}

/** Riga di un'operazione nelle liste. */
export function jobRow(job, { handle = '', move = '' } = {}) {
  const device = S.devices.get(job.device_id);
  const tail = job.finished_at ? when(job.finished_at, now()) : job.started_at ? `da ${clock(job.started_at)}` : `creata ${when(job.created_at, now())}`;
  return html`<li class="row job" data-row="${job.id}" data-job="${job.id}">${handle}
    <a class="row-main" href="#/job/${job.id}"><span class="row-top"><b>${jobTitle(job)}</b>${pill(jobState(job, now()))}</span>
      <span class="muted">${[jobNumbers(job), device?.name || (job.device_id ? 'Computer scollegato' : 'Primo computer libero'), tail, job.priority === 2 ? 'priorità alta' : job.priority === 0 ? 'priorità bassa' : ''].filter(Boolean).join(' · ')}</span>
      ${job.total && isOpen(job) ? strip(job) : ''}${job.cancel_requested_at && isOpen(job) ? html`<span class="warn-text">Annullamento richiesto, aspetto il computer</span>` : ''}</a>${move}
    ${iconButton('job-menu', 'more', `Azioni per ${jobTitle(job)}`, { id: job.id })}</li>`;
}

export function itemRow(it, { actions = '', select = '' } = {}) {
  const url = https(it.target_url) || https(it.source_url);
  return html`<li class="row item" data-row="${it.job_id || ''}-${it.item_key}">${select}${thumb(it.image_url)}
    <div class="row-main"><span class="row-top"><b>${it.title || it.item_key}</b>${it.status ? pill(it.status === 'running' && !fresh() ? ['In lavorazione', 'off'] : itemState(it)) : ''}</span>
      <span class="muted">${[euro(it.price_cents), it.category, it.images != null ? plural(it.images, 'foto', 'foto') : '', it.attempts > 1 ? `${it.attempts} tentativi` : ''].filter(Boolean).join(' · ')}</span>
      ${it.problem ? html`<span class="${it.status === 'skipped' ? 'muted' : 'warn-text'}">${it.problem.message || it.problem.title}</span>` : ''}
      ${url ? html`<a class="tiny" href="${url}" target="_blank" rel="noopener noreferrer">${it.target_url ? 'Apri su Vinted' : 'Apri su eBay'}</a>` : ''}${actions}</div></li>`;
}

/** Pausa, riprendi, annulla: quello che si può fare adesso, con l'attesa della conferma. */
export function jobButtons(job, small = false) {
  const wait = (type) => waitingCommand(type, job.id);
  const st = S.devices.get(job.device_id) && stateOf(S.devices.get(job.device_id));
  const opt = (kind = '') => ({ kind, small, data: { id: job.id } });
  const out = [];
  if (['running', 'preparing'].includes(job.status)) out.push(wait('PAUSE_JOB') ? button('none', 'clock', wait('PAUSE_JOB').status === 'pending' ? 'Pausa inviata…' : 'Finisce l’annuncio, poi si ferma', { small, disabled: true }) : button('job-pause', 'pause', 'Metti in pausa', opt()));
  if (['paused', 'attention'].includes(job.status)) out.push(wait('RESUME_JOB') ? button('none', 'clock', 'Ripresa inviata…', { small, disabled: true }) : button('job-resume', 'play', 'Riprendi', opt('primary')));
  if (job.status === 'queued') out.push(wait('START_JOB') ? button('none', 'clock', 'Avvio inviato…', { small, disabled: true }) : button('job-start', 'play', 'Avvia ora', { ...opt(), disabled: !job.device_id || Boolean(activeJob(job.device_id)) }));
  if (['completed', 'paused', 'attention'].includes(job.status) && job.failed && job.type === 'publish') out.push(wait('RETRY_FAILED_ITEMS') ? button('none', 'clock', 'Riprova inviato…', { small, disabled: true }) : button('job-retry', 'retry', 'Riprova i falliti', opt()));
  if (isOpen(job) && !job.cancel_requested_at) out.push(button('job-cancel', 'x', 'Annulla', opt('quiet')));
  if (isOpen(job) && job.delivered_at && st && ['offline', 'revoked'].includes(st.key)) out.push(button('job-release', 'x', 'Chiudi senza computer', opt('quiet')));
  return html`<div class="buttons">${out}</div>`;
}

export const commandStep = (c) => ({ pending: 0, acknowledged: 1, executing: 2 }[c.status] ?? 3);

// ------------------------------------------------------------ Fogli

/** @param {{title: string, body: () => any, foot?: () => any, wide?: boolean}} sheet */
export function openSheet(sheet) { ui.sheet = sheet; }
export function closeSheet() { ui.sheet = null; ui.form = {}; }

/** Conferma prima di un'azione che non si annulla. */
export function ask(title, text, label, run, kind = 'danger') {
  openSheet({ title, body: () => html`<p>${text}</p>`, foot: () => html`${button('sheet-close', '', 'Lascia stare')}${button('sheet-yes', '', label, { kind })}`, yes: run });
}

const get = (path) => path.split('.').reduce((o, k) => o?.[k], ui);
export function setPath(path, value) { const ks = path.split('.'); const last = ks.pop(); const o = ks.reduce((x, k) => (x[k] ??= {}), ui); o[last] = value; }
export const field = (label, path, { type = 'text', hint = '', ...rest } = {}) => html`<label class="field"><span>${label}</span><input type="${type}" data-bind="${path}" value="${get(path) ?? ''}" ${Object.entries(rest).map(([k, v]) => (v === false || v == null ? '' : v === true ? html`${k} ` : html`${k}="${v}" `))}>${hint ? html`<small>${hint}</small>` : ''}</label>`;
export const area = (label, path, hint = '', max = 2000) => html`<label class="field"><span>${label}</span><textarea data-bind="${path}" maxlength="${max}" rows="3">${get(path) ?? ''}</textarea>${hint ? html`<small>${hint}</small>` : ''}</label>`;
export const select = (label, path, options, hint = '') => html`<label class="field"><span>${label}</span><select data-bind="${path}">${options.map(([v, l]) => html`<option value="${v}" ${String(get(path) ?? '') === String(v) ? html`selected` : ''}>${l}</option>`)}</select>${hint ? html`<small>${hint}</small>` : ''}</label>`;
export const toggle = (title, text, on, act, data = {}, disabled = false) => html`<label class="switch"><span><b>${title}</b>${text ? html`<small>${text}</small>` : ''}</span><input type="checkbox" role="switch" data-toggle="${act}" ${attrs(data)} ${on ? html`checked` : ''} ${disabled ? html`disabled` : ''}></label>`;
export const segments = (path, options) => html`<div class="segments" role="group">${options.map(([v, l]) => html`<button type="button" data-act="set" data-path="${path}" data-value="${v}" aria-pressed="${String(String(get(path)) === String(v))}">${l}</button>`)}</div>`;
