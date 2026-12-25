// Dal vivo: collegamento, sessione, motore e avanzamento, ognuno per conto suo.
import { html } from '../scripts/dom.js';
import { S, activeJob, devices, now, send, sessionOf, sorted, waitingCommand } from '../scripts/store.js';
import { ago, clock, COMMANDS, COMMAND_STATES, deviceState, jobTitle, lasting, STATES, when } from '../scripts/format.js';
import { button, commandStep, empty, fresh, itemRow, openSheet, pill, readingLast, stateOf, ui } from '../scripts/parts.js';
import { eventRow, machine } from './home.js';
import { guard } from '../scripts/app.js';
import { toast } from '../scripts/dom.js';

export const title = () => 'Dal vivo';
const chosen = () => devices().find((d) => d.id === ui.liveDevice) || devices().find((d) => activeJob(d.id)) || devices().find((d) => stateOf(d).fresh) || devices()[0];

const ENGINE = { idle: ['Fermo', 'off'], running: ['Al lavoro', 'run'], stalled: ['Nessun segnale dal motore', 'warn'], blocked: ['Bloccato, serve un intervento', 'warn'] };
function facts(d) {
  const s = sessionOf(d); const st = stateOf(d); const link = deviceState(d, { status: 'idle' }, now());
  const p = s?.progress || {}; const old = !st.fresh;
  const rows = [
    ['Collegamento', html`${pill(!fresh() ? ['Sconosciuto', 'off'] : link.key === 'idle' ? ['Online', 'good'] : [link.label, link.tone])}<small>ultimo segnale ${ago(d.last_seen_at, now())}</small>`],
    ['Sessione', s ? html`${pill([STATES[s.status]?.[0] || 'Sconosciuta', old ? 'off' : STATES[s.status]?.[1]])}<small>aperta ${when(s.started_at, now())}</small>` : pill(['Nessuna', 'off'])],
    ['Motore di automazione', s ? html`${pill(old ? ['Sconosciuto', 'off'] : ENGINE[s.engine])}${s.engine_event_at ? html`<small>ultimo segnale ${ago(s.engine_event_at, now())}</small>` : ''}` : pill(['Sconosciuto', 'off'])],
    ['Avanzamento', p.total ? html`<b>${p.done + p.failed + p.skipped} di ${p.total}</b><small>${[p.avg_seconds ? `in media ${lasting(p.avg_seconds * 1000)} per annuncio` : '', p.started_at ? `durata ${lasting(now() - new Date(p.started_at))}` : ''].filter(Boolean).join(', ')}</small>` : html`<span class="muted">Nessuna operazione in corso</span>`],
  ];
  if (s?.last_error) rows.push(['Ultimo errore', html`<span>${s.last_error}</span><small>${when(s.last_error_at, now())}</small>`]);
  return html`<dl class="facts ${old ? 'old' : ''}">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

export const commandRow = (c) => html`<li class="row" data-row="${c.id}"><div class="row-main"><span class="row-top"><b>${COMMANDS[c.type] || c.type}</b>${pill(COMMAND_STATES[c.status] || [c.status, 'off'])}</span>
  <span class="steps" aria-hidden="true">${['Inviato', 'Ricevuto', 'In esecuzione', { failed: 'Non riuscito', expired: 'Scaduto', cancelled: 'Annullato' }[c.status] || 'Fatto'].map((l, i) => html`<i class="${i <= commandStep(c) ? (i === 3 && c.status !== 'completed' ? 'bad' : 'on') : ''}" title="${l}"></i>`)}</span>
  <span class="muted">${[c.job_id && S.jobs.has(c.job_id) ? jobTitle(S.jobs.get(c.job_id)) : S.devices.get(c.device_id)?.name, `inviato ${ago(c.created_at, now())}`, c.error || c.result?.note].filter(Boolean).join(' · ')}</span></div>
  ${c.status === 'pending' ? button('command-cancel', '', 'Ritira', { small: true, data: { id: c.id } }) : ''}</li>`;

export function render() {
  const d = chosen();
  if (!d) return empty('computer', 'Nessun computer collegato', 'Collegane uno per vedere cosa fa mentre lo fa.', html`<a class="btn primary" href="#/devices">Collega un computer</a>`);
  const job = activeJob(d.id); const items = job && S.items.get(job.id);
  const recent = items ? [...items.values()].filter((i) => i.finished_at).sort((a, b) => (a.finished_at < b.finished_at ? 1 : -1)).slice(0, 8) : [];
  const commands = sorted(S.commands, 'created_at').filter((c) => c.device_id === d.id).slice(0, 8);
  const shots = sorted(S.artifacts, 'created_at').filter((a) => a.device_id === d.id).slice(0, 6);
  const canShoot = d.capabilities?.screenshots; const shooting = waitingCommand('REQUEST_SCREENSHOT');
  return html`${devices().length > 1 ? html`<div class="segments">${devices().map((x) => html`<button type="button" data-act="set" data-path="liveDevice" data-value="${x.id}" aria-pressed="${String(x.id === d.id)}">${x.name}</button>`)}</div>` : ''}
    <div class="home"><div class="home-main">${machine(d)}
      <section><header class="sec"><h2>Appena lavorati</h2>${job ? html`<a href="#/job/${job.id}">Tutti gli annunci</a>` : ''}</header>${recent.length ? html`<ul class="list">${recent.map((i) => itemRow(i))}</ul>` : html`<p class="muted">Gli annunci finiti compaiono qui.</p>`}</section></div>
    <div class="home-side">${readingLast(sessionOf(d))}${facts(d)}
      <div class="buttons">${button('ask-status', 'retry', waitingCommand('REQUEST_STATUS') ? 'Chiedo…' : 'Chiedi lo stato adesso', { small: true, data: { id: d.id }, disabled: Boolean(waitingCommand('REQUEST_STATUS')) })}
        ${button('ask-shot', 'camera', shooting ? 'Aspetto la schermata…' : 'Schermata', { small: true, data: { id: d.id }, disabled: !canShoot || Boolean(shooting) })}</div>
      ${canShoot ? '' : html`<p class="tiny muted">Le schermate sono spente su questo computer. Si accendono solo da lì: DuoFind, Impostazioni, DuoFind Remote.</p>`}
      ${shots.length ? html`<section><header class="sec"><h2>Schermate</h2></header><ul class="list">${shots.map((a) => html`<li class="row" data-row="${a.id}"><div class="row-main"><b>${a.reason === 'error' ? 'Quando un annuncio non è riuscito' : 'Chiesta da te'}</b><span class="muted">${when(a.captured_at, now())}, si cancella ${when(a.expires_at, now())}</span></div>${button('open-shot', '', 'Apri', { small: true, data: { id: a.id } })}</li>`)}</ul></section>` : ''}
      <section><header class="sec"><h2>Comandi</h2></header>${commands.length ? html`<ul class="list">${commands.map(commandRow)}</ul>` : html`<p class="muted">I comandi che mandi compaiono qui, con la conferma del computer.</p>`}</section>
      <section><header class="sec"><h2>Eventi</h2><a href="#/activity">Registro</a></header><ul class="log">${sorted(S.events, 'at').filter((e) => e.device_id === d.id).slice(0, 10).map(eventRow)}</ul></section></div></div>`;
}
export const actions = {
  'ask-status': ({ id }) => guard('status', () => send(id, 'REQUEST_STATUS')),
  'ask-shot': ({ id }) => guard('shot', async () => { await send(id, 'REQUEST_SCREENSHOT'); toast('Schermata chiesta: arriva fra pochi secondi'); }),
  'open-shot': ({ id }) => guard(`shot${id}`, async () => {
    const a = S.artifacts.get(id); const url = await S.backend.screenshot(a.path);
    openSheet({ title: `Schermata delle ${clock(a.captured_at)}`, body: () => html`<img class="shot" src="${url}" alt="La scheda di Vinted usata da DuoFind">` });
  }),
};
