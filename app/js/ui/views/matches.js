// "Duplicati" e "Da verificare": schede di corrispondenza con conferma/rifiuto.

import { esc, ICONS, debounce, fmtNum } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { matchCardHtml, wireMatchCards, hydrateThumbs, pagerHtml, emptyState, platformBadge, coverHtml, money } from '../components.js';
import { levelOf } from '../../engine/defaults.js';
import { isModern } from '../ui-mode.js';
import { selectedForVinted, changeVintedSelection, vintedEligibleIds, vintedCheckbox, vintedPrepareButton, updateVintedPrepareButton, wireVintedPrepareButton } from '../vinted-selection.js';

const PAGE = 20;
const ui = { dup: { q: '', filter: 'all', sort: 'score', page: 0 }, review: { q: '', filter: 'all', sort: 'score', page: 0 } };

const text = (m) => {
  const a = state.byId.get(m.aId); const b = state.byId.get(m.bId);
  return `${a?.title || ''} ${b?.title || ''} ${a?.externalId || ''} ${b?.externalId || ''}`.toLowerCase();
};
const priceGap = (m) => {
  const a = state.byId.get(m.aId); const b = state.byId.get(m.bId);
  return Number.isInteger(a?.price) && Number.isInteger(b?.price) ? Math.abs(a.price - b.price) : -1;
};

export function renderMatches(main, ctx, { mode }) {
  const s = ui[mode];
  const t = state.settings.thresholds;
  const isDup = mode === 'dup';
  const source = isDup ? state.view.accepted : state.view.review;

  if (!state.lastAnalysis && !state.matches.length) {
    main.innerHTML = `<div class="panel">${emptyState('play', 'Nessun confronto ancora', 'Parte da solo quando ci sono annunci di entrambe le piattaforme.', `<button class="btn primary" data-analyze>${ICONS.play}Cerca i doppi ora</button>`)}</div>`;
    main.querySelector('[data-analyze]').addEventListener('click', () => ctx.analyze());
    return;
  }

  const filters = isDup
    ? [['all', 'Tutti'], ['very-high', `Molto alta (≥ ${t.veryHigh})`], ['probable', `Probabile (${t.probable}–${t.veryHigh - 1})`], ['confirmed', 'Confermati'], ['rejected', 'Rifiutati']]
    : [['all', 'Tutti'], ['photo', 'Con foto simili'], ['nophoto', 'Senza foto']];

  // Nella 2.0 la spiegazione è sotto il titolo della pagina: qui resta solo il consiglio utile.
  const lead = isDup
    ? (isModern() ? 'Se una coppia è sbagliata, premi Rifiuta: me lo ricordo.' : 'Lo stesso oggetto su eBay e su Vinted. Se una coppia è sbagliata, premi Rifiuta: me lo ricordo.')
    : (isModern() ? '' : 'Potrebbero essere lo stesso oggetto. Guarda le foto e scegli tu.');
  main.innerHTML = `
    ${lead ? `<p class="lead-line small muted">${lead}</p>` : ''}
    <div class="toolbar">
      <div class="search">${ICONS.search}<input type="search" id="q" placeholder="Cerca nei titoli…" value="${esc(s.q)}" aria-label="Cerca"></div>
      <div class="seg" role="tablist">${filters.map(([k, l]) => `<button data-f="${k}" class="${s.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <span class="spacer"></span>
      ${isDup ? vintedPrepareButton() : ''}
      <label class="small muted">Ordina <select id="sort"><option value="score"${s.sort === 'score' ? ' selected' : ''}>Punteggio</option><option value="gap"${s.sort === 'gap' ? ' selected' : ''}>Differenza di prezzo</option></select></label>
    </div>
    <div id="list"></div>`;

  const draw = () => {
    const eligible = isDup ? vintedEligibleIds() : new Set();
    const selected = isDup ? selectedForVinted() : new Set();
    const selection = (m) => {
      const ebay = [m.aId, m.bId].find((id) => state.byId.get(id)?.platform === 'ebay');
      return isDup && ebay ? vintedCheckbox(ebay, selected, eligible) : '';
    };
    updateVintedPrepareButton(main, eligible);
    let list;
    if (s.filter === 'rejected') {
      list = state.view.rejected.map((d) => {
        const m = state.matches.find((x) => x.id === d.key);
        return m ? { ...m, status: 'rejected' } : { id: d.key, aId: d.aId, bId: d.bId, score: d.score ?? 0, status: 'rejected', components: d.components || {}, reasons: [{ kind: 'info', text: `Rifiutata il ${new Date(d.decidedAt).toLocaleDateString('it-IT')}` }] };
      }).filter((m) => state.byId.has(m.aId) || state.byId.has(m.bId));
    } else {
      list = source.filter((m) => {
        if (s.filter === 'confirmed') return m.status === 'confirmed';
        if (s.filter === 'very-high' || s.filter === 'probable') return m.status !== 'confirmed' && levelOf(m.score, t) === s.filter;
        if (s.filter === 'photo') return m.photoEvidence === 'match';
        if (s.filter === 'nophoto') return m.photoEvidence === 'none';
        return true;
      });
    }
    const q = s.q.trim().toLowerCase();
    if (q) list = list.filter((m) => text(m).includes(q));
    if (s.sort === 'gap') list = [...list].sort((a, b) => priceGap(b) - priceGap(a));
    const el = main.querySelector('#list');
    if (!list.length) {
      el.innerHTML = `<div class="panel">${emptyState(isDup ? 'copy' : 'review', isDup ? 'Nessun duplicato in questa vista' : 'Niente da verificare', isDup ? 'Prova un altro filtro o esegui di nuovo l\'analisi.' : 'Tutte le possibili corrispondenze sono state decise.')}</div>`;
      return;
    }
    const pages = Math.ceil(list.length / PAGE);
    if (s.page >= pages) s.page = pages - 1;
    el.innerHTML = `<p class="muted small" style="margin:0 0 10px">${fmtNum(list.length)} ${list.length === 1 ? 'coppia' : 'coppie'}</p>
      <div class="match-list">${list.slice(s.page * PAGE, (s.page + 1) * PAGE).map((m) => (state.byId.has(m.aId) && state.byId.has(m.bId)
    ? matchCardHtml(m, selection(m))
    : `<article class="match rejected" data-match="${esc(m.id)}" data-a="${esc(m.aId)}" data-b="${esc(m.bId)}"><div class="match-head"><span class="muted">Uno dei due annunci non è più nel database.</span><div class="spacer"></div>${selection(m)}<button class="btn sm ghost" data-act="undo">${ICONS.undo}Annulla decisione</button></div></article>`)).join('')}</div>
      ${pagerHtml(s.page, PAGE, list.length)}`;
    hydrateThumbs(el);
  };
  draw();
  wireVintedPrepareButton(main);
  main.querySelector('#list').addEventListener('change', (event) => {
    const input = event.target.closest('[data-vinted-select]:enabled');
    if (!input) return;
    changeVintedSelection([input.dataset.vintedSelect], input.checked);
    draw();
  });

  main.querySelector('#q').addEventListener('input', debounce((e) => { s.q = e.target.value; s.page = 0; draw(); }, 180));
  main.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
    s.filter = b.dataset.f; s.page = 0;
    main.querySelectorAll('[data-f]').forEach((x) => x.classList.toggle('on', x === b));
    draw();
  }));
  main.querySelector('#sort').addEventListener('change', (e) => { s.sort = e.target.value; draw(); });
  main.querySelector('#list').addEventListener('click', (e) => {
    const pg = e.target.closest('[data-page]');
    if (pg) { s.page = Number(pg.dataset.page); draw(); window.scrollTo({ top: 0 }); }
  });
  wireMatchCards(main.querySelector('#list'), ctx.refresh);
}

export { platformBadge, coverHtml, money };
