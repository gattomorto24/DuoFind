// "Tutti gli annunci", "Solo eBay" e "Solo Vinted": tabella con filtri,
// ordinamento, paginazione, dettaglio e collegamento manuale.

import { esc, ICONS, fmtDate, fmtNum, debounce, openModal, modalHead, closeModal, confirmDialog, guard, toast } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import * as repo from '../../db/repo.js';
import { scoreSingle, buildContext } from '../../engine/matcher.js';
import { slim } from '../../services/analysis.js';
import { coverHtml, platformBadge, statusBadge, photoStatus, money, pagerHtml, hydrateThumbs, listingDetail, emptyState, levelBadge, availabilityBadge } from '../components.js';
import { tokenSetSimilarity, analyzeText } from '../../engine/text.js';
import { STATES, FINAL_STATES } from '../../services/listing-status.js';
import { isOther } from '../../services/accounts.js';
import { statusCheckRunning } from '../../services/status-check.js';
import { queueStatusOf } from '../vinted-package-ui.js';
import { changeVintedSelection, selectedForVinted, vintedEligibleIds, vintedCheckbox, vintedPrepareButton, updateVintedPrepareButton, wireVintedPrepareButton } from '../vinted-selection.js';
import { isModern } from '../ui-mode.js';

const PAGE = 50;
const QUEUE_BADGE = { pending: ['warn', 'In coda per Vinted'], published: ['good', 'Pubblicato su Vinted'], skipped: ['off', 'Saltato su Vinted'] };
const queueBadge = (id) => {
  const b = QUEUE_BADGE[queueStatusOf(id)];
  return b ? ` <span class="av ${b[0]}">${ICONS.send}${b[1]}</span>` : '';
};
const ui = { q: '', platform: '', esito: '', foto: '', stato: '', sort: 'updated', dir: -1, page: 0, selected: new Set() };

const AV_ORDER = ['active', 'reserved', 'hidden', 'outofstock', 'missing', 'unknown', 'sold', 'ended', 'removed', 'otheraccount'];
const avRank = (l) => (l.availability?.state ? AV_ORDER.indexOf(l.availability.state) : 99);

const SORTS = {
  title: (a, b) => (a.title || '').localeCompare(b.title || '', 'it'),
  price: (a, b) => (a.price ?? -1) - (b.price ?? -1),
  date: (a, b) => (a.publishedAt || '').localeCompare(b.publishedAt || ''),
  updated: (a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || ''),
  stato: (a, b) => avRank(a) - avRank(b) || (a.availability?.checkedAt || '').localeCompare(b.availability?.checkedAt || ''),
};

// Filtri sullo stato online.
const STATO_FILTERS = {
  active: { label: 'Online: in vendita', test: (l) => STATES[l.availability?.state]?.live },
  closed: { label: 'Online: non più in vendita', test: (l) => FINAL_STATES.has(l.availability?.state) },
  missing: { label: 'Online: forse venduti (spariti dal profilo)', test: (l) => l.availability?.state === 'missing' },
  attention: { label: 'Online: nascosti o esauriti', test: (l) => ['hidden', 'outofstock'].includes(l.availability?.state) },
  conflict: { label: 'Chiusi sull\'altra piattaforma', test: (l) => state.view.closedOnOneSideIds?.has(l.id) },
  unchecked: { label: 'Online: non verificati', test: (l) => !l.availability?.state },
  other: { label: 'Di un altro account', test: isOther },
  problem: { label: 'Online: verifica non riuscita', test: (l) => l.availability?.state === 'unknown' || !!l.availability?.lastError },
};

function filtered({ fixedPlatform, onlySingles }) {
  const q = ui.q.trim().toLowerCase();
  const v = state.view;
  return state.listings.filter((l) => {
    if (isOther(l) && ui.stato !== 'other') return false;
    if (fixedPlatform && l.platform !== fixedPlatform) return false;
    if (onlySingles && v.matchOf.has(l.id)) return false;
    if (!fixedPlatform && ui.platform && l.platform !== ui.platform) return false;
    if (ui.esito === 'duplicate' && !v.matchOf.has(l.id)) return false;
    if (ui.esito === 'review' && !v.reviewOf.has(l.id)) return false;
    if (ui.esito === 'single' && (v.matchOf.has(l.id) || v.reviewOf.has(l.id))) return false;
    if (ui.esito === 'incomplete' && !l.incomplete) return false;
    if (ui.foto === 'none' && (l.photos || []).length) return false;
    if (ui.foto === 'errore' && !['error', 'partial'].includes(l.hashStatus)) return false;
    if (ui.foto === 'pending' && l.hashStatus !== 'pending') return false;
    if (ui.stato && STATO_FILTERS[ui.stato] && !STATO_FILTERS[ui.stato].test(l)) return false;
    if (q && !`${l.title || ''} ${l.externalId || ''} ${l.brand || ''} ${l.sku || ''}`.toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => ui.dir * SORTS[ui.sort](a, b));
}

export function renderListings(main, ctx, opts = {}) {
  const { fixedPlatform = null, onlySingles = false, params = {} } = opts;
  if (params.piattaforma !== undefined) ui.platform = params.piattaforma;
  if (params.foto !== undefined) ui.foto = params.foto;
  if (params.esito !== undefined) ui.esito = params.esito;
  if (params.stato !== undefined) ui.stato = STATO_FILTERS[params.stato] ? params.stato : '';
  const scopeKey = `${fixedPlatform}|${onlySingles}`;
  if (ui.scope !== scopeKey) { ui.scope = scopeKey; ui.page = 0; }

  if (!state.listings.length) {
    main.innerHTML = `<div class="panel">${emptyState('upload', 'Nessun annuncio', 'Importa i tuoi annunci per iniziare.', '<a class="btn primary" href="#/importa">Importa annunci</a>')}</div>`;
    return;
  }
  const other = fixedPlatform === 'ebay' ? 'Vinted' : 'eBay';
  const toVinted = fixedPlatform !== 'vinted';
  const modern = isModern();
  const eligible = toVinted ? vintedEligibleIds() : new Set();
  const selected = () => toVinted ? selectedForVinted() : ui.selected;
  const selectedIn = (list, ids = selected()) => list
    .filter((l) => ids.has(l.id) && (!toVinted || eligible.has(l.id))).map((l) => l.id);
  const inView = () => selectedIn(filtered({ fixedPlatform, onlySingles }));
  const changeSelection = (ids, checked) => {
    if (toVinted) changeVintedSelection(ids, checked);
    else for (const id of ids) {
      if (checked) ui.selected.add(id);
      else ui.selected.delete(id);
    }
  };
  main.innerHTML = `
    ${onlySingles ? `<p class="lead-line small muted">${toVinted ? 'Mancano su Vinted. ' : ''}Se uno di questi è anche su ${other}, premi <b>Collega</b>.</p>` : ''}
    <div class="toolbar">
      <div class="search">${ICONS.search}<input type="search" id="q" placeholder="Cerca titolo, ID, marca…" value="${esc(ui.q)}" aria-label="Cerca"></div>
      ${fixedPlatform ? '' : `<select id="f-platform" aria-label="Piattaforma"><option value="">Tutte le piattaforme</option><option value="ebay"${ui.platform === 'ebay' ? ' selected' : ''}>eBay</option><option value="vinted"${ui.platform === 'vinted' ? ' selected' : ''}>Vinted</option></select>`}
      ${onlySingles ? '' : `<select id="f-esito" aria-label="Esito"><option value="">Tutti gli esiti</option>
        <option value="duplicate"${ui.esito === 'duplicate' ? ' selected' : ''}>Doppi</option>
        <option value="review"${ui.esito === 'review' ? ' selected' : ''}>Da controllare</option>
        <option value="single"${ui.esito === 'single' ? ' selected' : ''}>Singoli</option>
        <option value="incomplete"${ui.esito === 'incomplete' ? ' selected' : ''}>Da completare (solo link)</option></select>`}
      <select id="f-foto" aria-label="Foto"><option value="">Foto: tutte</option>
        <option value="none"${ui.foto === 'none' ? ' selected' : ''}>Senza foto</option>
        <option value="pending"${ui.foto === 'pending' ? ' selected' : ''}>Foto da analizzare</option>
        <option value="errore"${ui.foto === 'errore' ? ' selected' : ''}>Foto con errori</option></select>
      <select id="f-stato" aria-label="Stato online"><option value="">Stato online: tutti</option>
        ${Object.entries(STATO_FILTERS).map(([k, f]) => `<option value="${k}"${ui.stato === k ? ' selected' : ''}>${f.label}</option>`).join('')}</select>
      <span class="spacer"></span>
      ${modern ? '' : `<button class="btn" id="check-sel" hidden title="Controlla online se sono ancora in vendita">${ICONS.review}<span>Controlla</span></button>
      <button class="btn bad" id="del-sel" hidden>${ICONS.trash}Elimina selezionati</button>`}
      ${toVinted ? vintedPrepareButton() : ''}
    </div>
    <div id="tbl"></div>
    ${modern ? `<div class="bulk-bar" id="bulk" hidden role="toolbar" aria-label="Annunci selezionati">
      <span class="bulk-n" id="bulk-n"></span>
      <button class="btn" id="check-sel" title="Controlla online se sono ancora in vendita">${ICONS.review}<span>Controlla</span></button>
      <button class="btn bad" id="del-sel">${ICONS.trash}Elimina selezionati</button>
      <button class="icon-btn" id="sel-clear" title="Deseleziona tutti" aria-label="Deseleziona tutti">${ICONS.x}</button></div>` : ''}`;

  const draw = () => {
    const list = filtered({ fixedPlatform, onlySingles });
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (ui.page >= pages) ui.page = pages - 1;
    const slice = list.slice(ui.page * PAGE, (ui.page + 1) * PAGE);
    const th = (key, label, cls = '') => `<th class="${cls}"><button data-sort="${key}">${label}${ui.sort === key ? (ui.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
    const tbl = main.querySelector('#tbl');
    const selectedIds = selected();
    const selectable = slice.filter((l) => !toVinted || eligible.has(l.id));
    const onPage = selectable.filter((l) => selectedIds.has(l.id)).length;
    tbl.innerHTML = !list.length
      ? `<div class="panel">${emptyState('search', 'Nessun annuncio corrisponde ai filtri', 'Modifica la ricerca o i filtri.')}</div>`
      : `<div class="table-wrap"><table class="data">
      <thead><tr><th style="width:32px"><input type="checkbox" id="sel-all" aria-label="Seleziona tutti gli annunci disponibili nella pagina" ${!selectable.length ? 'disabled' : onPage === selectable.length ? 'checked' : ''}></th><th></th>
        ${th('title', 'Titolo')}<th>Piattaforma</th>${th('price', 'Prezzo', 'r')}${th('date', 'Pubblicato')}<th>Foto</th><th>Esito</th>${th('stato', 'Online')}<th></th></tr></thead>
      <tbody>${slice.map((l) => {
    const m = state.view.matchOf.get(l.id) || state.view.reviewOf.get(l.id);
    return `<tr class="click" data-id="${esc(l.id)}">
          <td>${toVinted ? vintedCheckbox(l.id, selectedIds, eligible) : `<input type="checkbox" data-sel="${esc(l.id)}" ${selectedIds.has(l.id) ? 'checked' : ''} aria-label="Seleziona">`}</td>
          <td>${coverHtml(l)}</td>
          <td class="t-title">${esc(l.title || '(da completare)')}<small class="num">${esc(l.externalId ? `#${l.externalId}` : l.id)}${l.incomplete ? ' · da completare' : ''}</small></td>
          <td>${platformBadge(l.platform)}</td>
          <td class="r num nowrap">${money(l)}</td>
          <td class="nowrap small">${fmtDate(l.publishedAt)}</td>
          <td>${photoStatus(l)}</td>
          <td>${onlySingles && m ? levelBadge(m.score, m.status) : statusBadge(l.id)}${m ? ` <span class="small muted num">${m.score}</span>` : ''}${l.platform === 'ebay' ? queueBadge(l.id) : ''}</td>
          <td class="nowrap">${availabilityBadge(l)}${state.view.closedOnOneSideIds?.has(l.id) ? ` <span class="av err" title="Il duplicato sull'altra piattaforma risulta venduto, terminato o rimosso: questo annuncio è ancora online">${ICONS.alert}Chiuso altrove</span>` : ''}</td>
          <td class="nowrap">${onlySingles ? `<button class="btn sm" data-link="${esc(l.id)}">${ICONS.link}Collega</button> ` : ''}${l.url ? `<a class="icon-btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="Apri l'annuncio" data-stop>${ICONS.external}</a>` : ''}</td>
        </tr>`;
  }).join('')}</tbody></table></div>${pagerHtml(ui.page, PAGE, list.length)}`;
    hydrateThumbs(tbl);
    const selectAll = tbl.querySelector('#sel-all');
    if (selectAll) selectAll.indeterminate = onPage > 0 && onPage < selectable.length;
    const count = selectedIn(list, selectedIds).length;
    main.querySelector('#del-sel').hidden = !count;
    main.querySelector('#del-sel').textContent = '';
    main.querySelector('#del-sel').insertAdjacentHTML('beforeend', `${ICONS.trash}Elimina selezionati (${count})`);
    const chk = main.querySelector('#check-sel');
    chk.hidden = !count;
    chk.disabled = !!statusCheckRunning();
    chk.querySelector('span').textContent = `Controlla (${count})`;
    updateVintedPrepareButton(main, eligible);
    const bulk = main.querySelector('#bulk');
    if (bulk) {
      bulk.hidden = !selectedIds.size;
      bulk.querySelector('#bulk-n').textContent = `${fmtNum(selectedIds.size)} ${selectedIds.size === 1 ? 'selezionato' : 'selezionati'}`;
      main.querySelector('#del-sel').disabled = !count;
      main.querySelector('#del-sel').lastChild.textContent = 'Elimina';
    }
  };
  draw();
  wireVintedPrepareButton(main);
  main.querySelector('#sel-clear')?.addEventListener('click', () => { changeSelection([...selected()], false); draw(); });

  main.querySelector('#q').addEventListener('input', debounce((e) => { ui.q = e.target.value; ui.page = 0; draw(); }, 180));
  main.querySelector('#f-platform')?.addEventListener('change', (e) => { ui.platform = e.target.value; ui.page = 0; draw(); });
  main.querySelector('#f-esito')?.addEventListener('change', (e) => { ui.esito = e.target.value; ui.page = 0; draw(); });
  main.querySelector('#f-foto').addEventListener('change', (e) => { ui.foto = e.target.value; ui.page = 0; draw(); });
  main.querySelector('#f-stato').addEventListener('change', (e) => { ui.stato = e.target.value; ui.page = 0; draw(); });
  main.querySelector('#check-sel').addEventListener('click', () => {
    const list = inView().map((id) => state.byId.get(id)).filter(Boolean);
    if (list.length) ctx.checkStatus(list);
  });
  main.querySelector('#del-sel').addEventListener('click', async () => {
    const ids = inView();
    if (!ids.length) return;
    const ok = await confirmDialog('Eliminare gli annunci selezionati?', `${ids.length} annunci verranno rimossi dal database locale (non dalle piattaforme).`,
      [{ label: 'Annulla', value: false }, { label: `Elimina ${ids.length}`, value: true, kind: 'bad' }]);
    if (!ok) return;
    await guard(async () => { await repo.deleteListings(ids); changeSelection(ids, false); toast(`${ids.length} annunci eliminati`); await ctx.refresh(); });
  });
  main.querySelector('#tbl').addEventListener('click', (e) => {
    if (e.target.closest('[data-stop]')) return;
    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      const k = sortBtn.dataset.sort;
      if (ui.sort === k) ui.dir *= -1; else { ui.sort = k; ui.dir = k === 'title' ? 1 : -1; }
      draw(); return;
    }
    const pg = e.target.closest('[data-page]');
    if (pg) { ui.page = Number(pg.dataset.page); draw(); main.scrollIntoView({ block: 'start' }); return; }
    if (e.target.id === 'sel-all') {
      const ids = [...main.querySelectorAll('[data-sel]:enabled, [data-vinted-select]:enabled')]
        .map((c) => c.dataset.vintedSelect || c.dataset.sel);
      changeSelection(ids, e.target.checked);
      draw(); return;
    }
    const sel = e.target.closest('[data-sel], [data-vinted-select]');
    if (sel) {
      if (!sel.disabled) changeSelection([sel.dataset.vintedSelect || sel.dataset.sel], sel.checked);
      draw(); return;
    }
    const link = e.target.closest('[data-link]');
    if (link) { manualLink(link.dataset.link, ctx); return; }
    const row = e.target.closest('tr[data-id]');
    if (row) listingDetail(row.dataset.id, { onChange: ctx.refresh });
  });
}

// Collegamento manuale: l'utente sceglie l'annuncio corrispondente sull'altra piattaforma.
export function manualLink(id, ctx) {
  const l = state.byId.get(id);
  const otherPlatform = l.platform === 'ebay' ? 'vinted' : 'ebay';
  const pool = state.listings.filter((x) => x.platform === otherPlatform && !isOther(x) && !state.view.matchOf.has(x.id));
  const base = analyzeText(l.title || '').tokens;
  const ranked = pool.map((x) => ({ x, s: tokenSetSimilarity(base, analyzeText(x.title || '').tokens).score }))
    .sort((a, b) => b.s - a.s);
  const m = openModal(`${modalHead('Collega a un annuncio ' + (otherPlatform === 'ebay' ? 'eBay' : 'Vinted'), esc(l.title || l.id))}
    <div class="modal-body">
      <div class="search" style="margin-bottom:10px">${ICONS.search}<input type="search" id="lq" placeholder="Cerca fra ${fmtNum(pool.length)} annunci non abbinati" style="width:100%"></div>
      <div id="lres"></div>
    </div>`, { wide: true });
  const sctx = buildContext(state.listings.map(slim), state.settings);
  const drawRes = (q) => {
    const qq = q.trim().toLowerCase();
    const list = (qq ? ranked.filter((r) => `${r.x.title || ''} ${r.x.externalId || ''}`.toLowerCase().includes(qq)) : ranked).slice(0, 12);
    m.querySelector('#lres').innerHTML = list.length ? `<table class="data"><tbody>${list.map((r) => {
      const sc = scoreSingle(slim(l), slim(r.x), sctx);
      return `<tr><td>${coverHtml(r.x)}</td><td class="t-title">${esc(r.x.title || r.x.id)}<small>${money(r.x)} · ${fmtDate(r.x.publishedAt)}</small></td>
        <td>${levelBadge(sc.score)} <span class="num small">${sc.score}</span></td>
        <td><button class="btn sm good" data-pick="${esc(r.x.id)}">${ICONS.check}Collega</button></td></tr>`;
    }).join('')}</tbody></table>` : '<p class="muted">Nessun annuncio trovato.</p>';
    hydrateThumbs(m);
  };
  drawRes('');
  m.querySelector('#lq').addEventListener('input', debounce((e) => drawRes(e.target.value), 200));
  m.querySelector('#lres').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const other = state.byId.get(b.dataset.pick);
    await guard(async () => {
      const sc = scoreSingle(slim(l), slim(other), sctx);
      const [aId, bId] = l.platform <= other.platform ? [l.id, other.id] : [other.id, l.id];
      await repo.setDecision(aId, bId, 'confirmed', { ...sc, reasons: [{ kind: 'info', text: 'Collegati manualmente' }, ...sc.reasons] });
      closeModal();
      toast('Annunci collegati e confermati', 'ok');
      await ctx.refresh();
    });
  });
}
