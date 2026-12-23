import { esc, fmtNum, fmtDateTime, guard, ICONS, debounce, toast } from '../../lib/dom.js';
import { coverHtml, hydrateThumbs, money } from '../components.js';
import { getMeta } from '../../db/repo.js';
import { state } from '../../services/state.js';
import { storeUrl } from '../../import/ebay-seller.js';
import { KEY_PREFIX } from '../../services/vinted-package.js';
import { SHOP_CATALOG, discoverStore, migrationIndex, refreshMigrationCategory, setVintedExcluded } from '../../services/migration.js';
import { profilesOf } from '../../services/profile-sync.js';
import { statusCheckRunning } from '../../services/status-check.js';
import { updateRunning } from '../../services/auto-update.js';
import { backgroundRunning } from '../status-runner.js';
import { openVintedPackage, loadVintedQueue } from '../vinted-package-ui.js';
import { openAutopilot } from '../autopilot-ui.js';
import { openProfilesDialog } from '../profiles.js';

const LABELS = { todo: 'Da fare', done: 'Già su Vinted', queued: 'In coda', review: 'Da verificare', excluded: 'Esclusi' };
const PAGE_SIZE = 100;
// Si può scegliere solo ciò che non è già su Vinted e non richiede verifica.
const SELECTABLE = new Set(['todo', 'queued']);
const selections = new Map(); // categoria -> Set di id annuncio scelti
const ui = { scope: '', q: '', sort: 'ebay', dir: 1, page: 0 };
let busy = false;
let attemptedDiscovery = false;

const route = (id, tab = 'todo', page = 1) => `#/migrazione?${new URLSearchParams({ categoria: id, stato: tab, pagina: page })}`;

function categoryTree(categories, parent = '', seen = new Set()) {
  const ids = new Set(categories.map(category => category.id));
  const entries = categories.filter(category => (ids.has(category.parentId) ? category.parentId : '') === parent && !seen.has(category.id));
  return entries;
}

function categoryList(categories, snapshots, counts, parent = '', seen = new Set()) {
  return categoryTree(categories, parent, seen).map(category => {
    seen.add(category.id);
    const sub = categoryList(categories, snapshots, counts, category.id, seen);
    return `<li><a href="${esc(route(category.id))}">${ICONS.folder}<span>${esc(category.label)}</span>
      <small>${snapshots[category.id] ? `${fmtNum(counts.get(category.id)?.todo || 0)} da fare` : 'Da aggiornare'}</small></a>
      ${sub ? `<ul>${sub}</ul>` : ''}</li>`;
  }).join('');
}

function storeForm(catalog, settings) {
  const profile = profilesOf(settings).ebay[0];
  const suggested = catalog ? storeUrl(catalog.store, catalog.domain) : profile?.store ? storeUrl(profile.store, profile.domain) : '';
  return `<form data-shop class="row-actions">
    <label>Link alla vetrina eBay <input name="store" type="url" placeholder="https://www.ebay.it/str/…" value="${esc(suggested || '')}"></label>
    <button class="btn" type="submit">${catalog ? 'Rileggi categorie' : 'Carica categorie'}</button>
  </form>`;
}

const SORTS = {
  title: (a, b) => (a.title || '').localeCompare(b.title || '', 'it'),
  price: (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity),
};

/**
 * Elenco della categoria come su eBay: foto, titolo, prezzo, casella di scelta.
 * I selezionati vanno al pilota automatico dalla barra in fondo.
 */
function wireItemList(root, { items, tab, category, domain, ready, classify, books, ctx, onChange = () => {} }) {
  const holder = root.querySelector('[data-list]');
  if (!holder) return;
  const scope = `${category.id}|${tab}`;
  if (ui.scope !== scope) { ui.scope = scope; ui.q = ''; ui.page = 0; }
  if (!selections.has(category.id)) selections.set(category.id, new Set());
  const selected = selections.get(category.id);
  const selectable = SELECTABLE.has(tab);
  const action = item => tab === 'done' ? ''
    : tab === 'excluded' ? `<button class="btn sm" data-restore aria-label="Ripristina ${esc(item.title)}">Ripristina</button>`
      : `<button class="btn sm ghost" data-exclude title="Non proporlo più per Vinted" aria-label="Escludi da Vinted ${esc(item.title)}">${ICONS.x}Escludi da Vinted</button>`;
  const view = () => {
    const q = ui.q.trim().toLowerCase();
    const list = q ? items.filter(item => `${item.title || ''} ${item.externalId || ''}`.toLowerCase().includes(q)) : items.slice();
    if (ui.sort !== 'ebay') list.sort((a, b) => ui.dir * SORTS[ui.sort](a, b));
    return list;
  };
  const chosen = () => [...selected].filter(id => SELECTABLE.has(classify(state.byId.get(id))));

  holder.innerHTML = `
    <div class="mig-tools">
      <div class="search">${ICONS.search}<input type="search" data-q placeholder="Cerca nel titolo o nel numero oggetto…" value="${esc(ui.q)}" aria-label="Cerca negli annunci"></div>
      <label class="mig-sort">Ordina per
        <select data-sort aria-label="Ordina gli annunci">
          <option value="ebay">Ordine eBay</option>
          <option value="price:1">Prezzo: dal più basso</option>
          <option value="price:-1">Prezzo: dal più alto</option>
          <option value="title:1">Titolo A–Z</option>
          <option value="title:-1">Titolo Z–A</option>
        </select></label>
      ${selectable ? '<span class="mig-all"><button class="btn sm" data-all></button> <button class="btn sm ghost" data-none>Deseleziona tutti</button></span>' : ''}
    </div>
    <div data-table></div>`;
  const sortSelect = holder.querySelector('[data-sort]');
  sortSelect.value = ui.sort === 'ebay' ? 'ebay' : `${ui.sort}:${ui.dir}`;

  const bar = root.querySelector('[data-bar]');
  const updateBar = () => {
    const count = chosen().length;
    if (bar) {
      bar.hidden = !count;
      bar.querySelector('[data-bar-n]').textContent = `${fmtNum(count)} ${count === 1 ? 'selezionato' : 'selezionati'}`;
      bar.querySelector('[data-send]').disabled = !ready || !state.extension.available;
    }
    const all = holder.querySelector('[data-all]');
    if (all) {
      const total = view().filter(item => SELECTABLE.has(classify(item))).length;
      all.textContent = `Seleziona tutti (${fmtNum(total)})`;
      all.disabled = !total;
    }
  };

  const draw = () => {
    const list = view();
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (ui.page >= pages) ui.page = pages - 1;
    const slice = list.slice(ui.page * PAGE_SIZE, (ui.page + 1) * PAGE_SIZE);
    const onPage = selectable ? slice.filter(item => selected.has(item.id)).length : 0;
    const arrow = key => ui.sort === key ? (ui.dir > 0 ? ' ↑' : ' ↓') : '';
    const table = holder.querySelector('[data-table]');
    table.innerHTML = !list.length ? '<p class="muted">Nessun annuncio in questo elenco.</p>' : `
      <div class="table-wrap"><table class="data mig-table">
        <thead><tr>
          <th class="mig-check">${selectable ? `<input type="checkbox" data-page-all aria-label="Seleziona gli annunci di questa pagina" ${onPage === slice.length ? 'checked' : ''}>` : ''}</th>
          <th class="mig-photo"></th>
          <th><button data-th="title">Oggetto${arrow('title')}</button></th>
          <th class="r"><button data-th="price">Prezzo${arrow('price')}</button></th>
          <th class="mig-act"></th>
        </tr></thead>
        <tbody>${slice.map(item => `<tr data-id="${esc(item.id)}"${selectable ? ' class="click"' : ''}>
          <td class="mig-check">${selectable ? `<input type="checkbox" data-pick="${esc(item.id)}" ${selected.has(item.id) ? 'checked' : ''} aria-label="Seleziona">` : ''}</td>
          <td class="mig-photo">${coverHtml(item)}</td>
          <td class="t-title"><a href="https://www.${esc(domain)}/itm/${esc(item.externalId)}" target="_blank" rel="noopener" data-stop>${esc(item.title)}</a>
            <small class="num">#${esc(item.externalId)}${classify(item) === 'queued' ? ' · in coda' : ''}</small></td>
          <td class="r num nowrap">${money(item)}</td>
          <td class="mig-act">${action(item)}</td>
        </tr>`).join('')}</tbody></table></div>
      ${pages > 1 ? `<nav class="row-actions mig-pages" aria-label="Pagine annunci">
        <button class="btn sm" data-go="${ui.page - 1}" ${ui.page <= 0 ? 'disabled' : ''}>Precedente</button>
        <span>${ui.page + 1} di ${pages} · ${fmtNum(list.length)} annunci</span>
        <button class="btn sm" data-go="${ui.page + 1}" ${ui.page >= pages - 1 ? 'disabled' : ''}>Successiva</button></nav>` : `<p class="small muted">${fmtNum(list.length)} annunci</p>`}`;
    const pageAll = table.querySelector('[data-page-all]');
    if (pageAll) pageAll.indeterminate = onPage > 0 && onPage < slice.length;
    hydrateThumbs(table);
    updateBar();
  };

  const toggle = (ids, on) => { for (const id of ids) { if (on) selected.add(id); else selected.delete(id); } };
  holder.addEventListener('click', event => {
    if (event.target.closest('[data-stop]')) return;
    const button = event.target.closest('[data-exclude], [data-restore]');
    if (button) {
      const id = button.closest('tr').dataset.id;
      const exclude = button.hasAttribute('data-exclude');
      button.disabled = true;
      // Si ridisegna solo l'elenco: la pagina resta dove stavi lavorando.
      guard(async () => {
        await setVintedExcluded(state.byId.get(id), exclude);
        selected.delete(id);
        const index = items.findIndex(item => item.id === id);
        if (index >= 0) items.splice(index, 1);
        draw();
        onChange();
        toast(exclude ? 'Escluso da Vinted: lo trovi in «Esclusi»' : 'Ripristinato: torna fra quelli da fare', 'ok');
      }).finally(() => { button.disabled = false; });
      return;
    }
    const th = event.target.closest('[data-th]');
    if (th) {
      const key = th.dataset.th;
      if (ui.sort === key) ui.dir *= -1; else { ui.sort = key; ui.dir = 1; }
      sortSelect.value = `${ui.sort}:${ui.dir}`;
      ui.page = 0; draw(); return;
    }
    const go = event.target.closest('[data-go]');
    if (go) { ui.page = Number(go.dataset.go); draw(); holder.scrollIntoView({ block: 'start' }); return; }
    if (event.target.closest('[data-all]')) { toggle(view().filter(item => SELECTABLE.has(classify(item))).map(item => item.id), true); draw(); return; }
    if (event.target.closest('[data-none]')) { selected.clear(); draw(); return; }
    if (event.target.matches('[data-page-all]')) {
      const ids = view().slice(ui.page * PAGE_SIZE, (ui.page + 1) * PAGE_SIZE).map(item => item.id);
      toggle(ids, event.target.checked); draw(); return;
    }
    const pick = event.target.matches('[data-pick]') ? event.target : null;
    const row = event.target.closest('tr[data-id]');
    if (pick) { toggle([pick.dataset.pick], pick.checked); updateBar(); return; }
    if (row && selectable) {
      toggle([row.dataset.id], !selected.has(row.dataset.id));
      const box = row.querySelector('[data-pick]');
      if (box) box.checked = selected.has(row.dataset.id);
      updateBar();
    }
  });
  holder.querySelector('[data-q]').addEventListener('input', debounce(event => { ui.q = event.target.value; ui.page = 0; draw(); }, 180));
  sortSelect.addEventListener('change', event => {
    if (event.target.value === 'ebay') { ui.sort = 'ebay'; ui.dir = 1; }
    else { const [key, dir] = event.target.value.split(':'); ui.sort = key; ui.dir = Number(dir); }
    ui.page = 0; draw();
  });

  bar?.querySelector('[data-clear]').addEventListener('click', () => { selected.clear(); draw(); });
  bar?.querySelector('[data-send]').addEventListener('click', () => {
    const ids = chosen();
    const todo = ids.filter(id => classify(state.byId.get(id)) === 'todo');
    const queuedKeys = ids.filter(id => classify(state.byId.get(id)) === 'queued').map(id => `${KEY_PREFIX}${id}`);
    if (!todo.length && !queuedKeys.length) return;
    // Già in coda: subito al pilota. Da fare: prima li preparo, poi si apre il pilota.
    if (!todo.length) return openAutopilot({ ...ctx, keys: queuedKeys, limit: queuedKeys.length, bookSource: books });
    return openVintedPackage({ ids: todo, bookSource: books, initialCount: todo.length, auto: { extraKeys: queuedKeys } });
  });
  draw();
}

function countSnapshot(snapshot, classify) {
  const counts = { todo: 0, done: 0, queued: 0, review: 0, excluded: 0 };
  for (const id of snapshot.ids) {
    const status = classify(state.byId.get(id));
    if (status in counts) counts[status]++;
  }
  return counts;
}

export async function renderMigration(main, ctx, params = {}) {
  const root = document.createElement('div');
  root.className = 'migration';
  main.replaceChildren(root);
  root.textContent = 'Apro le categorie del negozio…';
  try {
    if (!state.extension.available) { root.textContent = 'Apri DuoFind dall’estensione per aggiornare le categorie e preparare i lotti.'; return; }
    let catalog = await getMeta(SHOP_CATALOG);
    if (!root.isConnected) return;
    if (!catalog && !busy && !attemptedDiscovery && profilesOf(state.settings).ebay.length) {
      attemptedDiscovery = true;
      busy = true;
      try { catalog = await discoverStore(state.settings); }
      catch { /* Il form permette di indicare direttamente la vetrina. */ }
      finally { busy = false; }
    }
    if (!root.isConnected) return;
    const category = catalog?.categories.find(item => item.id === params.categoria);
    const snapshots = catalog?.snapshots || {};
    const queue = state.vintedQueue || await loadVintedQueue();
    if (!root.isConnected) return;
    const classify = migrationIndex(state.listings, state.view, queue || {});
    if (params.categoria === 'esclusi') {
      // La cartella di tutti gli esclusi, di qualunque categoria.
      const items = state.listings.filter(item => classify(item) === 'excluded');
      root.innerHTML = `<section class="panel migration-panel">
        <a href="#/migrazione">Tutte le categorie</a>
        <div class="panel-head"><div><h2>Esclusi da Vinted</h2><p>Annunci che vendi solo su eBay: non vengono più proposti. «Ripristina» li rimette fra quelli da fare.</p></div></div>
        <div data-list></div>
      </section>`;
      wireItemList(root, { items, tab: 'excluded', category: { id: 'esclusi' }, domain: catalog?.domain || 'ebay.it', classify, ctx });
    } else if (!category) {
      const excluded = state.listings.filter(item => classify(item) === 'excluded').length;
      const counts = new Map(Object.entries(snapshots).map(([id, snapshot]) => [id, countSnapshot(snapshot, classify)]));
      root.innerHTML = `<section class="panel migration-panel"><div class="panel-head"><div><h2>Categorie del negozio eBay</h2>
        <p>Apri una categoria per aggiornare e preparare gli annunci che mancano su Vinted.</p></div></div>
        ${catalog ? `<ul class="migration-categories">${categoryList(catalog.categories, snapshots, counts)}
          <li><a href="${esc(route('esclusi', 'excluded'))}">${ICONS.folder}<span>Esclusi da Vinted</span><small>${fmtNum(excluded)}</small></a></li></ul><details><summary>Negozio eBay</summary>${storeForm(catalog, state.settings)}</details>` : storeForm(null, state.settings)}
      </section>`;
    } else {
      const snapshot = snapshots[category.id];
      const ids = snapshot?.ids || [];
      const counts = snapshot ? countSnapshot(snapshot, classify) : null;
      const tab = Object.hasOwn(LABELS, params.stato) ? params.stato : 'todo';
      const items = ids.map(id => state.byId.get(id)).filter(item => item && classify(item) === tab);
      const ready = Boolean(snapshot?.comparedAt && snapshot.comparedAt >= snapshot.at && queue);
      const title = esc(category.label);
      const books = /^libr[io]\b/i.test(category.label);
      root.innerHTML = `<section class="panel migration-panel">
        <a href="#/migrazione">Tutte le categorie</a>
        <div class="panel-head"><div><h2>${title}</h2><p>${snapshot ? `eBay · ${fmtNum(ids.length)} annunci letti il ${fmtDateTime(snapshot.at)}${snapshot.comparedAt ? ` · Vinted confrontato il ${fmtDateTime(snapshot.comparedAt)}` : ''}` : 'Aggiorna questa categoria per vedere gli annunci che mancano.'}</p></div>
        <button class="btn" data-refresh>${ICONS.play}Aggiorna categoria e Vinted</button></div>
        <div class="row-actions"><button class="btn primary" data-prepare ${!ready || !counts?.todo ? 'disabled' : ''}>${ICONS.plus}Prepara da fare</button>
          <button class="btn" data-run ${!ready || !counts?.queued ? 'disabled' : ''}>${ICONS.sparkle}Pilota sulla coda della categoria</button>
          <button class="btn ghost" data-profiles>${ICONS.link}Profili</button></div>
        <p class="small muted" role="status" data-progress>${snapshot && !ready ? 'Aggiorna entrambi i cataloghi per preparare il lotto.' : ''}</p>
        ${snapshot ? `<nav class="seg migration-tabs" aria-label="Stato degli annunci">${Object.entries(LABELS).map(([key, label]) => `<a href="${esc(route(category.id, key))}" ${key === tab ? 'aria-current="page"' : ''}>${label} <b>${fmtNum(counts[key])}</b></a>`).join('')}</nav>
          <div data-list></div>` : ''}
        <div class="mig-bar" data-bar hidden role="toolbar" aria-label="Annunci selezionati">
          <span class="mig-bar-n" data-bar-n></span>
          <button class="btn primary" data-send title="${ready ? 'Prepara i selezionati e apri il pilota automatico' : 'Aggiorna prima la categoria e Vinted'}">${ICONS.sparkle}Manda al pilota automatico</button>
          <button class="icon-btn" data-clear title="Deseleziona tutti" aria-label="Deseleziona tutti">${ICONS.x}</button>
        </div>
      </section>`;
      const onChange = () => {
        const now = countSnapshot(snapshot, classify);
        const links = root.querySelectorAll('.migration-tabs a b');
        Object.keys(LABELS).forEach((key, i) => { links[i].textContent = fmtNum(now[key]); });
        root.querySelector('[data-prepare]').disabled = !ready || !now.todo;
        root.querySelector('[data-run]').disabled = !ready || !now.queued;
      };
      wireItemList(root, { items, tab, category, domain: catalog.domain, ready, classify, books, ctx, onChange });
      root.querySelector('[data-profiles]').addEventListener('click', () => openProfilesDialog());
      root.querySelector('[data-prepare]').addEventListener('click', () => {
        const remaining = ids.filter(id => classify(state.byId.get(id)) === 'todo');
        return openVintedPackage({ ids: remaining, bookSource: books, initialCount: Math.min(100, remaining.length) });
      });
      root.querySelector('[data-run]').addEventListener('click', () => {
        const keys = ids.filter(id => classify(state.byId.get(id)) === 'queued').map(id => `${KEY_PREFIX}${id}`);
        return openAutopilot({ ...ctx, keys, limit: keys.length, bookSource: books });
      });
      root.querySelector('[data-refresh]').addEventListener('click', event => {
        const button = event.currentTarget;
        const progress = root.querySelector('[data-progress]');
        guard(async () => {
          if (busy || statusCheckRunning() || updateRunning() || backgroundRunning()) throw new Error('È già in corso una lettura degli annunci.');
          const ctl = { stopped: false };
          busy = true;
          button.disabled = true;
          try {
            const refresh = () => ctx.withProgress('Aggiorno la categoria', set => refreshMigrationCategory(catalog, category, {
              settings: state.settings, ctl, onProgress(label) { set({ label }); progress.textContent = label; }
            }));
            if (navigator.locks?.request) {
              await navigator.locks.request('duofind-status-check', { ifAvailable: true }, lock => {
                if (!lock) throw new Error('È in corso un aggiornamento in un’altra scheda.');
                return refresh();
              });
            } else await refresh();
            await loadVintedQueue();
            await ctx.refresh();
          } catch (error) {
            progress.textContent = error.message;
            throw error;
          } finally {
            busy = false;
            button.disabled = false;
          }
        });
      });
    }
    root.querySelector('[data-shop]')?.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button');
      guard(async () => {
        if (busy) throw new Error('Attendi la lettura del negozio.');
        busy = true;
        button.disabled = true;
        try {
          await ctx.withProgress('Leggo le categorie del negozio eBay', () => discoverStore(state.settings, form.elements.store.value));
          await ctx.refresh();
        } finally { busy = false; button.disabled = false; }
      });
    });
  } catch (error) { if (root.isConnected) root.textContent = error.message; }
}
