// Registro: tutti gli eventi, con i filtri.
import { html } from '../scripts/dom.js';
import { S, changed, devices } from '../scripts/store.js';
import { clock, day, jobTitle, when } from '../scripts/format.js';
import { button, empty, field, select, skeleton, ui } from '../scripts/parts.js';

const PAGE = 60;
export const title = () => 'Registro';
const LEVELS = [['', 'Tutte'], ['info', 'Informazioni'], ['success', 'Riusciti'], ['warning', 'Avvisi'], ['error', 'Errori']];
let sessions = [];
export function enter() { ui.log ??= { device: '', session: '', job: '', level: '', marketplace: '', from: '', to: '', rows: null }; if (!S.loaded) return; search(); S.backend.query({ table: 'sessions', order: [['started_at', 'desc']], limit: 30 }).then((r) => { sessions = r.rows; changed(); }, () => {}); }
export function bound(path) { if (path.startsWith('log.')) search(); }
let asked = 0;
async function search(more = false) {
  const l = ui.log; const mine = ++asked; const eq = {};
  for (const [k, c] of [['device', 'device_id'], ['session', 'session_id'], ['job', 'job_id'], ['level', 'level'], ['marketplace', 'marketplace']]) if (l[k]) eq[c] = l[k];
  const at = (v, end) => new Date(`${v}T${end ? '23:59:59' : '00:00:00'}`).toISOString();
  try {
    const { rows } = await S.backend.query({ table: 'events', eq, gte: l.from ? { at: at(l.from) } : {}, lte: l.to ? { at: at(l.to, true) } : {}, order: [['at', 'desc'], ['id', 'desc']], limit: PAGE, offset: more ? l.rows.length : 0 });
    if (mine !== asked) return;
    l.rows = more ? [...l.rows, ...rows] : rows; l.more = rows.length === PAGE; l.error = '';
  } catch (e) { l.error = e.message; l.rows ||= []; }
  changed();
}
export function render() {
  const l = ui.log; if (!l) return skeleton();
  const days = []; for (const e of l.rows || []) { const d = day(e.at); if (days.at(-1)?.[0] !== d) days.push([d, []]); days.at(-1)[1].push(e); }
  const jobs = [...S.jobs.values()].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 60); const active = ['device', 'session', 'job', 'level', 'marketplace', 'from', 'to'].filter((k) => l[k]).length;
  return html`<details class="more" ${active ? html`open` : ''}><summary>Filtri${active ? ` (${active})` : ''}</summary><div class="grid filters">${select('Gravità', 'log.level', LEVELS)}${select('Computer', 'log.device', [['', 'Tutti'], ...devices().map((d) => [d.id, d.name])])}${select('Operazione', 'log.job', [['', 'Tutte'], ...jobs.map((j) => [j.id, jobTitle(j)])])}
      ${select('Sessione', 'log.session', [['', 'Tutte'], ...sessions.map((s) => [s.id, `${S.devices.get(s.device_id)?.name || 'Computer'}, ${when(s.started_at)}`])])}${select('Sito', 'log.marketplace', [['', 'Tutti'], ['ebay', 'eBay'], ['vinted', 'Vinted']])}${field('Dal giorno', 'log.from', { type: 'date' })}${field('Al giorno', 'log.to', { type: 'date' })}</div>${active ? button('log-clear', '', 'Togli i filtri', { small: true }) : ''}</details>
    ${l.error ? html`<p class="note bad">${l.error}</p>` : ''}
    ${!l.rows ? skeleton(8) : !days.length ? empty('log', 'Nessun evento', active ? 'Con questi filtri non c’è niente.' : 'Qui resta traccia di tutto quello che fa DuoFind.') : days.map(([d, list]) => html`<section data-row="${d}"><header class="sec"><h2>${d}</h2></header><ul class="log full">${list.map((e) => html`<li data-row="${e.id}"><i class="dot ${e.level}"></i><time datetime="${e.at}">${clock(e.at)}</time><span>${e.job_id && S.jobs.has(e.job_id) ? html`<a href="#/job/${e.job_id}">${e.message}</a>` : e.message}<small>${S.devices.get(e.device_id)?.name || ''}</small></span></li>`)}</ul></section>`)}
    ${l.more ? button('log-more', '', 'Mostra eventi precedenti') : ''}`;
}
export const actions = { 'log-more': () => search(true), 'log-clear': () => { Object.assign(ui.log, { device: '', session: '', job: '', level: '', marketplace: '', from: '', to: '' }); search(); } };
