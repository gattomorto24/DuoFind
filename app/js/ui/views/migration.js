import { esc, fmtNum, fmtDateTime, guard, ICONS } from '../../lib/dom.js';
import { getMeta } from '../../db/repo.js';
import { state } from '../../services/state.js';
import { storeUrl } from '../../import/ebay-seller.js';
import { KEY_PREFIX } from '../../services/vinted-package.js';
import { SHOP_CATALOG, discoverStore, migrationIndex, refreshMigrationCategory } from '../../services/migration.js';
import { profilesOf } from '../../services/profile-sync.js';
import { statusCheckRunning } from '../../services/status-check.js';
import { updateRunning } from '../../services/auto-update.js';
import { backgroundRunning } from '../status-runner.js';
import { openVintedPackage, loadVintedQueue } from '../vinted-package-ui.js';
import { openAutopilot } from '../autopilot-ui.js';
import { openProfilesDialog } from '../profiles.js';

const LABELS = { todo: 'Da fare', done: 'Già su Vinted', queued: 'In coda', review: 'Da verificare' };
const PAGE_SIZE = 50;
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

function countSnapshot(snapshot, classify) {
  const counts = { todo: 0, done: 0, queued: 0, review: 0 };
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
    if (!category) {
      const counts = new Map(Object.entries(snapshots).map(([id, snapshot]) => [id, countSnapshot(snapshot, classify)]));
      root.innerHTML = `<section class="panel migration-panel"><div class="panel-head"><div><h2>Categorie del negozio eBay</h2>
        <p>Apri una categoria per aggiornare e preparare gli annunci che mancano su Vinted.</p></div></div>
        ${catalog ? `<ul class="migration-categories">${categoryList(catalog.categories, snapshots, counts)}</ul><details><summary>Negozio eBay</summary>${storeForm(catalog, state.settings)}</details>` : storeForm(null, state.settings)}
      </section>`;
    } else {
      const snapshot = snapshots[category.id];
      const ids = snapshot?.ids || [];
      const counts = snapshot ? countSnapshot(snapshot, classify) : null;
      const tab = Object.hasOwn(LABELS, params.stato) ? params.stato : 'todo';
      const items = ids.map(id => state.byId.get(id)).filter(item => item && classify(item) === tab);
      const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
      const page = Math.min(pages, Math.max(1, Number.parseInt(params.pagina, 10) || 1));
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
          ${items.length ? `<ul class="migration-items">${items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(item => `<li><a href="https://www.${esc(catalog.domain)}/itm/${esc(item.externalId)}" target="_blank" rel="noopener">${esc(item.title)}</a></li>`).join('')}</ul>` : '<p class="muted">Nessun annuncio in questo elenco.</p>'}
          ${pages > 1 ? `<nav class="row-actions" aria-label="Pagine annunci">${page > 1 ? `<a class="btn sm" href="${esc(route(category.id, tab, page - 1))}">Precedente</a>` : ''}<span>${page} di ${pages}</span>${page < pages ? `<a class="btn sm" href="${esc(route(category.id, tab, page + 1))}">Successiva</a>` : ''}</nav>` : ''}` : ''}
      </section>`;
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
