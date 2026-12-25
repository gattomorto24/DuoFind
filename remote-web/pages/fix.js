// Centro interventi: cosa è andato storto, cosa si può fare da qui e cosa no.
import { html, toast } from '../scripts/dom.js';
import { S, devices, loadCatalog, now, openJobs, send, waitingCommand } from '../scripts/store.js';
import { ago, jobTitle, plural } from '../scripts/format.js';
import { ask, button, empty, field, itemRow, jobButtons, openSheet, pill, select, stateOf, ui } from '../scripts/parts.js';
import { guard } from '../scripts/app.js';

export const title = () => 'Interventi';
export const enter = () => { ui.fixMore = 50; };

const LABEL = { title: 'Titolo', price: 'Prezzo in euro', condition: 'Condizioni', category: 'Categoria Vinted', brand: 'Marca', size: 'Taglia', color: 'Colore', isbn: 'ISBN' };

/** I pulsanti che hanno senso per il problema di un annuncio. */
export function itemActions(it) {
  if (!['failed', 'attention', 'pending', 'skipped'].includes(it.status)) return '';
  const j = S.jobs.get(it.job_id); const d = S.devices.get(it.device_id || j?.device_id);
  if (!j || !d || d.revoked_at) return '';
  const data = { job: it.job_id, key: it.item_key }; const o = (kind = '') => ({ small: true, kind, data });
  const waiting = ['RETRY_ITEM', 'UPDATE_ITEM', 'SKIP_ITEM'].map((t) => waitingCommand(t, it.job_id, it.item_key)).find(Boolean);
  if (waiting) return html`<div class="buttons"><span class="muted">${waiting.status === 'pending' ? 'Inviato, aspetto il computer…' : 'Ricevuto, ci pensa il computer…'}</span></div>`;
  if (it.status === 'pending') return j.status === 'running' || j.status === 'paused' ? html`<div class="buttons">${button('item-skip', 'skip', 'Salta', o('quiet'))}</div>` : '';
  if (it.status === 'skipped') return it.problem?.code === 'skipped' ? html`<div class="buttons">${button('item-retry', 'retry', 'Rimetti in coda', o())}</div>` : '';
  const can = it.problem?.actions || ['retry', 'skip'];
  return html`<div class="buttons">${can.includes('verify') ? button('item-verify', 'search', 'Cercalo su Vinted', o('primary')) : ''}${can.includes('confirm_absent') ? button('item-absent', 'retry', 'Non c’è: pubblicalo', o()) : ''}
    ${can.includes('category') ? button('item-category', 'tag', 'Scegli la categoria', o('primary')) : ''}${can.includes('edit') ? button('item-edit', 'edit', 'Correggi', o()) : ''}${can.includes('retry') ? button('item-retry', 'retry', 'Riprova', o()) : ''}${can.includes('skip') && it.status === 'failed' ? button('item-skip', 'skip', 'Lascia stare', o('quiet')) : ''}</div>`;
}

export function render() {
  const stopped = openJobs().filter((j) => j.status === 'attention');
  const silent = devices().filter((d) => ['offline'].includes(stateOf(d).key) && openJobs().some((j) => j.device_id === d.id));
  const list = [...S.problems.values()].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1));
  if (!stopped.length && !list.length && !silent.length) return empty('check', 'Tutto a posto', 'Se un annuncio non riesce o il computer si ferma, lo trovi qui con quello che puoi fare.');
  const groups = Map.groupBy ? Map.groupBy(list.slice(0, ui.fixMore), (i) => i.job_id) : list.slice(0, ui.fixMore).reduce((m, i) => m.set(i.job_id, [...(m.get(i.job_id) || []), i]), new Map());
  return html`${silent.map((d) => html`<div class="note warn" data-row="s-${d.id}"><b>${d.name} non risponde da ${ago(d.last_seen_at, now()).replace(' fa', '')}</b><br>Controlla che sia acceso, connesso e con Chrome aperto. Il lavoro già avviato può continuare anche senza rete.</div>`)}
    ${stopped.map((j) => html`<section class="machine" data-row="j-${j.id}"><header>${pill(['Operazione ferma', 'warn'])}<span class="muted">${S.devices.get(j.device_id)?.name || ''}</span></header><h2><a href="#/job/${j.id}">${jobTitle(j)}</a></h2><p><b>${j.attention?.title || 'Si è fermata'}</b><br>${j.attention?.message || ''}</p>
      <p class="muted">${j.attention?.local ? 'Va risolto davanti al computer: da qui non si può, e DuoFind non prova ad aggirarlo. Dopo, premi Riprendi.' : 'Puoi riprendere da qui.'}${j.total ? ` Gli altri annunci restano in attesa.` : ''}</p>${jobButtons(j)}</section>`)}
    ${[...groups].map(([id, items]) => html`<section data-row="g-${id}"><header class="sec"><h2>${S.jobs.has(id) ? html`<a href="#/job/${id}">${jobTitle(S.jobs.get(id))}</a>` : 'Operazione precedente'}</h2><span class="muted">${plural(items.length, 'annuncio', 'annunci')}</span></header>
      <ul class="list">${items.map((i) => itemRow(i, { actions: itemActions(i) }))}</ul></section>`)}${list.length > ui.fixMore ? button('fix-more', '', 'Mostra altri') : ''}`;
}

const target = ({ job, key }) => { const j = S.jobs.get(job); const it = S.items.get(job)?.get(key) || S.problems.get(`${job} ${key}`); if (!j || !it) throw new Error('Questo annuncio non è più in elenco: aggiorna la pagina.'); return { j, it, device: it.device_id || j.device_id }; };
const act = (d, type, payload, done) => guard(`${type}${d.job}${d.key}`, async () => { const { device } = target(d); await send(device, type, { job: d.job, payload: { item_key: d.key, ...payload } }); toast(done); return true; });

function editSheet(d, only) {
  const { it, device } = target(d);
  const fields = only || [...new Set([...(it.problem?.fields || []), 'title', 'price', 'condition', 'category'])];
  ui.form = { title: it.title, price: it.price_cents ? (it.price_cents / 100).toFixed(2) : '', condition: '', category: '', find: '', brand: '', size: '', color: '', isbn: '' };
  const start = { ...ui.form };
  loadCatalog(device).catch(() => {});
  openSheet({
    title: only ? 'Scegli la categoria' : 'Correggi l’annuncio',
    body: () => { const meta = S.catalogs.get(device)?.meta || {}; const f = ui.form;
      const words = f.find.toLowerCase().split(/\s+/).filter(Boolean); const cats = (meta.vinted_categories || []).filter((c) => words.every((w) => c.toLowerCase().includes(w))).slice(0, 40);
      return html`<p class="muted">${it.title}${it.problem ? html`<br><span class="warn-text">${it.problem.message}</span>` : ''}</p>${fields.filter((k) => k !== 'category').map((k) => (k === 'condition' ? select(LABEL[k], 'form.condition', [['', 'Lascia com’è'], ...(meta.conditions || []).map((c) => [c, c])]) : field(LABEL[k], `form.${k}`, k === 'price' ? { inputmode: 'decimal' } : { maxlength: k === 'title' ? 100 : 60 })))}
        ${fields.includes('category') ? html`${field(LABEL.category, 'form.find', { type: 'search', placeholder: 'Cerca, per esempio «narrativa»' })}${f.category ? html`<p>Scelta: <b>${f.category}</b></p>` : ''}
          ${meta.vinted_categories?.length ? html`<ul class="picker">${cats.map((c) => html`<li><button type="button" data-act="set" data-path="form.category" data-value="${c}" aria-pressed="${String(f.category === c)}">${c}</button></li>`)}</ul>${cats.length ? '' : html`<p class="muted">Nessuna categoria con queste parole.</p>`}` : html`<p class="muted">Il computer non ha ancora letto le categorie di Vinted: succede la prima volta che Duo AI apre il modulo di vendita.</p>`}` : ''}`; },
    foot: () => button('sheet-yes', 'retry', 'Salva e riprova', { kind: 'primary' }),
    yes: async () => {
      const patch = {}; for (const k of fields) if (String(ui.form[k] || '').trim() && ui.form[k] !== start[k]) patch[k] = k === 'price' ? Number(String(ui.form[k]).replace(',', '.')) : String(ui.form[k]).trim();
      if ('price' in patch && !(patch.price > 0)) { toast('Scrivi un prezzo valido', 'bad'); return true; }
      if (!Object.keys(patch).length) { toast('Non hai cambiato niente', 'bad'); return true; }
      return !await act(d, 'UPDATE_ITEM', { patch, retry: true }, 'Correzione inviata: il computer riprova');
    },
  });
}
export const actions = {
  'fix-more': () => { ui.fixMore += 50; },
  'item-retry': (d) => act(d, 'RETRY_ITEM', {}, 'Riprova inviato'),
  'item-verify': (d) => act(d, 'RETRY_ITEM', {}, 'Il computer lo cerca fra i tuoi annunci su Vinted'),
  'item-absent': (d) => ask('Sei sicuro che su Vinted non c’è?', html`Guarda prima fra i tuoi annunci su Vinted. Se c’è e lo ripubblichi, ne avrai due uguali.<br><b>${target(d).it.title}</b>`, 'Non c’è, pubblicalo', async () => { await act(d, 'RETRY_ITEM', { confirmed_absent: true }, 'Il computer controlla ancora, poi pubblica'); }),
  'item-skip': (d) => act(d, 'SKIP_ITEM', {}, 'Annuncio da saltare: inviato'),
  'item-edit': (d) => editSheet(d),
  'item-category': (d) => editSheet(d, ['category']),
};
