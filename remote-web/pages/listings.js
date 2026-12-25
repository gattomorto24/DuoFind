// Annunci: quelli da portare su Vinted e quelli già lavorati.
import { html, https, ICON } from '../scripts/dom.js';
import { S, changed, devices, loadCatalog, now } from '../scripts/store.js';
import { euro, ITEM_STATES, jobTitle, num, plural, when } from '../scripts/format.js';
import { button, empty, field, itemRow, openSheet, pill, segments, select, skeleton, stateOf, thumb, ui } from '../scripts/parts.js';
import { startFrom } from './create.js';
import { actions as fixActions, itemActions } from './fix.js';

const PAGE = 40;
export const title = () => 'Annunci';
const L = () => ui.list;
export function enter() {
  ui.list ??= { tab: 'todo', device: '', text: '', category: '', status: '', sort: 'title', rows: null, count: 0, page: 0, picks: new Map() };
  if (!S.loaded) return;
  if (!S.devices.has(L().device)) L().device = (devices().find((d) => stateOf(d).fresh) || devices()[0])?.id || '';
  if (L().device) loadCatalog(L().device).catch(() => {});
  search(0);
}
let timer = null; let asked = 0;
function search(page = 0, ms = 0) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const l = L(); const mine = ++asked; const like = { title: l.text.trim().split(/\s+/).filter(Boolean) };
    if (!l.device && l.tab === 'todo') return;
    const sort = { title: [['title', 'asc']], cheap: [['price_cents', 'asc']], dear: [['price_cents', 'desc']], recent: [['updated_at', 'desc']] }[l.sort];
    try {
      const r = await S.backend.query(l.tab === 'todo' ? { table: 'catalog_items', eq: { device_id: l.device, ...(l.category ? { category: l.category } : {}), ...(l.status ? { state: l.status } : {}) }, like, order: [...sort, ['item_key', 'asc']], limit: PAGE, offset: page * PAGE, count: true }
        : { table: 'job_items', eq: l.status ? { status: l.status } : {}, like, order: [...sort, ['item_key', 'asc']], limit: PAGE, offset: page * PAGE, count: true });
      if (mine === asked) Object.assign(l, { rows: r.rows, count: r.count, page, error: '' });
    } catch (e) { if (mine === asked) Object.assign(l, { rows: l.rows || [], error: e.message }); }
    changed();
  }, ms);
}
export function bound(path) {
  if (!path.startsWith('list.')) return;
  if (path === 'list.tab') Object.assign(L(), { status: '', category: '', rows: null, sort: L().tab === 'todo' ? 'title' : 'recent' });
  search(0, path === 'list.text' ? 300 : 0);
}
const STATE = { todo: ['Da pubblicare', 'off'], queued: ['Pronto sul computer', 'good'], review: ['Forse già su Vinted', 'warn'] };
const catalogRow = (it) => html`<li class="row item" data-row="${it.item_key}"><label class="check"><input type="checkbox" data-toggle="choose" data-id="${it.item_key}" data-title="${it.title}" aria-label="Scegli ${it.title}" ${L().picks.has(it.item_key) ? html`checked` : ''} ${it.state === 'review' ? html`disabled` : ''}></label>${thumb(it.image_url)}
  <button type="button" class="row-main plain" data-act="details" data-key="${it.item_key}"><span class="row-top"><b>${it.title}</b>${it.state === 'todo' ? '' : pill(STATE[it.state])}</span><span class="muted">${[euro(it.price_cents), it.category].filter(Boolean).join(' · ')}</span></button></li>`;

export function render() {
  const l = L(); if (!l) return skeleton();
  if (!devices().length && l.tab === 'todo') return empty('tag', 'Nessun annuncio', 'Collega un computer: i titoli degli annunci eBay arrivano da lì.', html`<a class="btn primary" href="#/devices">Collega un computer</a>`);
  const m = S.catalogs.get(l.device)?.meta || {}; const pages = Math.ceil((l.count || 0) / PAGE);
  return html`${segments('list.tab', [['todo', 'Da portare su Vinted'], ['worked', 'Già lavorati']])}
    <div class="grid filters">${field('Cerca nel titolo', 'list.text', { type: 'search' })}
      ${l.tab === 'todo' ? html`${devices().length > 1 ? select('Computer', 'list.device', devices().map((d) => [d.id, d.name])) : ''}${select('Categoria eBay', 'list.category', [['', 'Tutte'], ...(m.categories || []).map((c) => [c.name, `${c.name} (${num(c.count)})`])])}${select('Stato', 'list.status', [['', 'Tutti'], ...Object.entries(STATE).map(([k, [n]]) => [k, n])])}${select('Ordina per', 'list.sort', [['title', 'Titolo'], ['cheap', 'Prezzo più basso'], ['dear', 'Prezzo più alto']])}`
      : html`${select('Stato', 'list.status', [['', 'Tutti'], ...Object.entries(ITEM_STATES).map(([k, [n]]) => [k, n])])}${select('Ordina per', 'list.sort', [['recent', 'Più recenti'], ['title', 'Titolo'], ['cheap', 'Prezzo più basso'], ['dear', 'Prezzo più alto']])}`}</div>
    ${l.error ? html`<p class="note bad">${l.error}</p>` : ''}
    ${!l.rows ? skeleton(6) : !l.rows.length ? empty('tag', 'Nessun annuncio trovato', l.text || l.category || l.status ? 'Prova a togliere un filtro.' : l.tab === 'todo' ? 'Tutto quello che hai su eBay è già su Vinted, oppure il computer non ha ancora mandato l’elenco.' : 'Qui arrivano gli annunci lavorati da DuoFind.')
      : html`<p class="muted">${plural(l.count, 'annuncio', 'annunci')}${l.tab === 'todo' && m.counts?.cut ? `. Il computer ne ha altri ${num(m.counts.cut)}: usa una categoria per lavorarli.` : ''}</p><ul class="list">${l.rows.map((it) => (l.tab === 'todo' ? catalogRow(it) : itemRow(it, { actions: itemActions(it) })))}</ul>
        ${pages > 1 ? html`<div class="pager">${button('page', 'left', 'Prima', { small: true, data: { to: l.page - 1 }, disabled: l.page === 0 })}<span class="muted">${l.page + 1} di ${pages}</span>${button('page', 'right', 'Dopo', { small: true, data: { to: l.page + 1 }, disabled: l.page + 1 >= pages })}</div>` : ''}`}
    ${l.picks.size && l.tab === 'todo' ? html`<div class="selection"><b>${plural(l.picks.size, 'scelto', 'scelti')}</b>${button('choose-none', '', 'Togli', { kind: 'quiet' })}${button('use', '', 'Crea operazione', { kind: 'primary' })}</div>` : ''}`;
}
export const actions = {
  ...fixActions,
  page: ({ to }) => { search(Number(to)); scrollTo(0, 0); },
  choose: ({ id, title: name }, el) => { if (el.checked) L().picks.set(id, name); else L().picks.delete(id); },
  'choose-none': () => L().picks.clear(),
  use: () => { const l = L(); startFrom({ type: 'publish', device_id: l.device, step: 1, params: { source: { kind: 'selection', ids: [...l.picks.keys()] } }, names: l.picks }); l.picks = new Map(); location.hash = '#/new'; },
  details: async ({ key }) => {
    const it = L().rows.find((x) => x.item_key === key); let past = null;
    S.backend.query({ table: 'job_items', eq: { item_key: key }, order: [['updated_at', 'desc']], limit: 10 }).then((r) => { past = r.rows; changed(); }, () => { past = []; changed(); });
    openSheet({ title: 'Annuncio', body: () => html`<div class="current">${thumb(it.image_url)}<div><b>${it.title}</b><span class="muted">${[euro(it.price_cents), it.category].filter(Boolean).join(' · ')}</span></div></div>
      <p>${pill(STATE[it.state])} <span class="muted">elenco del ${when(it.updated_at, now())}</span></p>${https(it.source_url) ? html`<p><a href="${https(it.source_url)}" target="_blank" rel="noopener noreferrer">Apri su eBay ${ICON.external}</a></p>` : ''}
      <h3>Operazioni</h3>${past == null ? html`<p class="muted">Cerco…</p>` : past.length ? html`<ul class="log">${past.map((p) => html`<li><i class="dot ${{ completed: 'success', failed: 'error', attention: 'warning' }[p.status] || 'info'}"></i><time>${when(p.updated_at, now())}</time><span><a href="#/job/${p.job_id}">${S.jobs.has(p.job_id) ? jobTitle(S.jobs.get(p.job_id)) : 'Operazione'}</a>: ${(ITEM_STATES[p.status]?.[0] || p.status).toLowerCase()}</span></li>`)}</ul>` : html`<p class="muted">DuoFind Remote non l’ha ancora lavorato.</p>`}` });
  },
};
