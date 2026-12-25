// Coda: tutte le operazioni per stato, con l'ordine da cambiare a mano.
import { html, ICON } from '../scripts/dom.js';
import { S, call, changed, now, queued, sorted } from '../scripts/store.js';
import { isActive, jobTitle, num } from '../scripts/format.js';
import { empty, iconButton, jobRow, ui } from '../scripts/parts.js';
import { guard } from '../scripts/app.js';

export const title = () => 'Coda';
export const enter = () => { ui.queue ??= 'open'; };
const timed = (j) => j.status === 'queued' && j.auto_start && j.run_at && new Date(j.run_at) > now();
const held = (j) => j.status === 'queued' && !j.auto_start;
const FILTERS = [
  ['open', 'Aperte', (j) => isActive(j) || j.status === 'queued'], ['running', 'In esecuzione', (j) => ['running', 'preparing', 'attention'].includes(j.status)], ['queued', 'In attesa', (j) => j.status === 'queued' && !timed(j) && !held(j)],
  ['timed', 'Programmate', timed], ['paused', 'In pausa', (j) => j.status === 'paused' || held(j)], ['completed', 'Completate', (j) => j.status === 'completed'], ['failed', 'Fallite', (j) => j.status === 'failed'], ['cancelled', 'Annullate', (j) => j.status === 'cancelled'],
];

export function render() {
  const jobs = [...S.jobs.values()];
  if (!jobs.length) return empty('queue', 'La coda è vuota', 'Crea un’operazione: il computer la salva e la esegue da solo, una dopo l’altra.', html`<a class="btn primary" href="#/new">${ICON.plus}<span>Nuova operazione</span></a>`);
  const f = FILTERS.find(([k]) => k === ui.queue) || FILTERS[0];
  const active = sorted(new Map(jobs.filter((j) => isActive(j) && f[2](j)).map((j) => [j.id, j])), 'started_at');
  const waiting = queued().filter(f[2]); const whole = queued();
  const ended = jobs.filter((j) => j.finished_at && f[2](j)).sort((a, b) => (a.finished_at < b.finished_at ? 1 : -1));
  const reorder = ui.queue === 'open' && whole.filter((j) => j.origin === 'remote').length > 1;
  const row = (j, i) => (reorder && j.origin === 'remote' ? jobRow(j, {
    handle: html`<span class="grip" draggable="true" data-drag="${j.id}" title="Trascina per cambiare ordine" aria-hidden="true">${ICON.grip}</span>`,
    move: html`<span class="moves">${iconButton('move', 'up', `Sposta prima: ${jobTitle(j)}`, { id: j.id, to: i - 1 }, i === 0)}${iconButton('move', 'down', `Sposta dopo: ${jobTitle(j)}`, { id: j.id, to: i + 1 }, i === whole.length - 1)}</span>` }) : jobRow(j));
  return html`<div class="chips" role="group" aria-label="Filtra per stato">${FILTERS.map(([k, l, fn]) => { const c = jobs.filter(fn).length; return html`<button type="button" data-act="set" data-path="queue" data-value="${k}" aria-pressed="${String(k === f[0])}">${l}${c ? html` <em>${num(c)}</em>` : ''}</button>`; })}</div>
    ${active.length ? html`<section><header class="sec"><h2>Adesso</h2></header><ul class="list">${active.map((j) => jobRow(j))}</ul></section>` : ''}
    ${waiting.length ? html`<section><header class="sec"><h2>In fila</h2>${reorder ? html`<button type="button" class="btn link only-touch" data-act="reorder">${ui.reorder ? 'Fine' : 'Riordina'}</button>` : ''}</header><ul class="list queue-list ${ui.reorder ? 'moving' : ''}">${waiting.map(row)}</ul></section>` : ''}
    ${ended.length ? html`<section><header class="sec"><h2>Concluse</h2></header><ul class="list">${ended.map((j) => jobRow(j))}</ul></section>` : ''}
    ${active.length + waiting.length + ended.length ? '' : empty('queue', 'Niente qui', 'Nessuna operazione in questo stato.')}`;
}

/** Sposta un'operazione. Se scavalca una priorità diversa la prende, altrimenti il computer la rimetterebbe dov'era. */
export function place(id, to) {
  const list = queued(); const from = list.findIndex((j) => j.id === id); const j = list[from];
  if (!j || to < 0 || to >= list.length || to === from) return undefined;
  list.splice(from, 1); list.splice(to, 0, j);
  const before = list[to - 1]?.priority ?? 2; const after = list[to + 1]?.priority ?? 0;
  const priority = j.priority > before ? before : j.priority < after ? after : j.priority;
  // Si vede subito; se il database rifiuta, il prossimo aggiornamento rimette l'ordine vero.
  const slots = list.map((x) => x.position).sort((a, b) => a - b); const old = list.map((x) => ({ ...x }));
  list.forEach((x, i) => S.jobs.set(x.id, { ...x, position: slots[i], ...(x === j ? { priority } : {}) })); changed();
  return guard('reorder', async () => {
    try { if (priority !== j.priority) await call('update_job', { p_job: id, p_patch: { priority } }); await S.backend.rpc('reorder_jobs', { p_ids: list.map((x) => x.id) }); } catch (e) { for (const x of old) S.jobs.set(x.id, x); throw e; }
  });
}
export const actions = { reorder: () => { ui.reorder = !ui.reorder; }, move: ({ id, to }) => place(id, Number(to)) };

/** Trascinamento col mouse; sul telefono ci sono le frecce. */
export function wireDrag(doc) {
  let dragged = null;
  const row = (e) => e.target.closest?.('.queue-list .row');
  const clear = () => doc.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
  const below = (e, r) => { const b = r.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; };
  doc.addEventListener('dragstart', (e) => { dragged = e.target.dataset?.drag || null; if (dragged) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); const r = e.target.closest('.row'); e.dataTransfer.setDragImage(r, 20, 20); r.classList.add('dragging'); } });
  doc.addEventListener('dragover', (e) => { const r = dragged && row(e); if (!r) return; e.preventDefault(); clear(); r.classList.add(below(e, r) ? 'drop-after' : 'drop-before'); });
  doc.addEventListener('drop', (e) => { const r = dragged && row(e); if (!r) return; e.preventDefault(); const ids = queued().map((j) => j.id); const from = ids.indexOf(dragged); let to = ids.indexOf(r.dataset.job) + (below(e, r) ? 1 : 0); if (from < to) to--; place(dragged, to); });
  doc.addEventListener('dragend', () => { clear(); doc.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging')); dragged = null; });
}
