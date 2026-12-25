// Una singola operazione: annunci, comandi, eventi, scelte fatte.
import { html } from '../scripts/dom.js';
import { S, loadItems, now, sessionOf, sorted, changed } from '../scripts/store.js';
import { describeSource, isActive, jobState, jobTitle, MODES, num, TYPES, when } from '../scripts/format.js';
import { button, empty, itemRow, jobButtons, jobNumbers, pill, readingNow, skeleton, stateOf, strip, ui } from '../scripts/parts.js';
import { eventRow } from './home.js';
import { commandRow } from './live.js';
import { itemActions } from './fix.js';
import { actions as fixActions } from './fix.js';

const job = () => S.jobs.get(ui.arg);
let events = []; let missing = '';
export const title = () => (job() ? jobTitle(job()) : 'Operazione');
export const back = () => '#/queue';
export async function enter(id) {
  ui.items = 'all'; ui.more = 100; events = []; missing = '';
  if (!S.loaded) return;
  try {
    if (!S.jobs.has(id)) { const { rows } = await S.backend.query({ table: 'jobs', eq: { id }, limit: 1 }); if (!rows.length) { missing = id; changed(); return; } S.jobs.set(id, rows[0]); }
    const [e] = await Promise.all([S.backend.query({ table: 'events', eq: { job_id: id }, order: [['at', 'desc']], limit: 60 }), loadItems(id)]);
    events = e.rows; changed();
  } catch { missing = id; changed(); }
}
const FILTERS = [['all', 'Tutti'], ['pending', 'Da fare'], ['completed', 'Fatti'], ['failed', 'Da sistemare'], ['skipped', 'Saltati']];
const inFilter = (i) => ui.items === 'all' || i.status === ui.items || (ui.items === 'failed' && i.status === 'attention') || (ui.items === 'pending' && i.status === 'running');

export function render() {
  const j = job();
  if (!j) return missing ? empty('queue', 'Operazione non trovata', 'Potrebbe essere stata cancellata dallo storico.', html`<a class="btn" href="#/queue">Torna alla coda</a>`) : skeleton();
  const d = S.devices.get(j.device_id); const st = d && stateOf(d); const items = S.items.get(j.id); const p = j.params || {}; const o = p.options || {};
  const list = items ? [...items.values()].filter(inFilter).sort((a, b) => a.ordinal - b.ordinal) : [];
  const n = items ? Object.fromEntries(FILTERS.map(([k]) => [k, [...items.values()].filter((i) => k === 'all' || i.status === k || (k === 'failed' && i.status === 'attention') || (k === 'pending' && i.status === 'running')).length])) : {};
  const log = new Map(events.map((e) => [e.id, e])); for (const e of S.events.values()) if (e.job_id === j.id) log.set(e.id, e);
  const cmds = sorted(S.commands, 'created_at').filter((c) => c.job_id === j.id).slice(0, 5);
  const facts = [['Tipo', TYPES[j.type]], ['Computer', d ? `${d.name}${isActive(j) && !st.fresh ? ' (non risponde)' : ''}` : 'Primo libero'], p.source ? ['Annunci', `${describeSource(p.source, S.catalogs.get(j.device_id)?.meta)}, al massimo ${num(p.limit)}`] : null, o.mode ? ['Cosa fa', MODES[o.mode]] : null,
    o.priceRule === 'percent' ? ['Prezzi', `${o.pricePercent > 0 ? '+' : ''}${o.pricePercent}% sul prezzo eBay`] : null, ['Creata', `${when(j.created_at, now())}${j.origin === 'local' ? ' dal computer' : ' da qui'}`], j.started_at ? ['Avviata', when(j.started_at, now())] : null, j.finished_at ? ['Finita', when(j.finished_at, now())] : null,
    j.result?.prepared ? ['Messi nella coda di Duo AI', num(j.result.prepared)] : null, j.type === 'verify' && j.finished_at && j.result?.scanned ? ['Controllati', `${num(j.result.scanned)}, trovati ${num(j.result.published)}`] : null].filter(Boolean);
  return html`<section class="machine"><header>${pill(jobState(j, now()))}${j.phase ? html`<span class="muted">${j.phase}</span>` : ''}</header>
      ${j.total ? strip(j, items) : ''}<p class="numbers">${jobNumbers(j, sessionOf(d), st?.fresh)}</p>
      ${j.attention ? html`<div class="note warn"><b>${j.attention.title}</b><br>${j.attention.message}${j.attention.local ? html`<br><b>Va risolto davanti al computer.</b>` : ''}</div>` : ''}${j.error ? html`<div class="note bad">${j.error}</div>` : ''}${j.finished_at && j.result?.note ? html`<div class="note">${j.result.note}</div>` : ''}
      ${j.type === 'sync' && isActive(j) && d ? readingNow(sessionOf(d), st, { title: false }) : ''}${jobButtons(j)}${j.origin === 'remote' ? html`<div class="buttons">${button('job-copy', 'copy', 'Duplica', { kind: 'quiet', data: { id: j.id } })}</div>` : ''}</section>
    <div class="home"><div class="home-main"><section><header class="sec"><h2>Annunci</h2></header>
      ${items?.size ? html`<div class="chips">${FILTERS.filter(([k]) => n[k]).map(([k, l]) => html`<button type="button" data-act="set" data-path="items" data-value="${k}" aria-pressed="${String(ui.items === k)}">${l} <em>${num(n[k])}</em></button>`)}</div>
        <ul class="list">${list.slice(0, ui.more).map((i) => itemRow(i, { actions: itemActions(i) }))}</ul>${list.length > ui.more ? button('more-items', '', `Mostra altri ${Math.min(100, list.length - ui.more)}`) : ''}`
      : html`<p class="muted">${j.status === 'queued' ? 'L’elenco preciso si forma quando parte: DuoFind controlla prima cosa è già su Vinted.' : ['sync', 'verify'].includes(j.type) ? 'Questa operazione legge i profili: non lavora annunci uno per uno.' : 'Ancora nessun annuncio.'}</p>`}</section></div>
    <div class="home-side"><dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
      ${cmds.length ? html`<section><header class="sec"><h2>Comandi</h2></header><ul class="list">${cmds.map(commandRow)}</ul></section>` : ''}
      <section><header class="sec"><h2>Eventi</h2></header><ul class="log">${sorted(log, 'at').slice(0, 40).map(eventRow)}</ul></section></div></div>`;
}
export const actions = { ...fixActions, 'more-items': () => { ui.more += 100; } };
