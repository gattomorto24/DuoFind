// «Verifiche»: gli annunci spariti fra un controllo e l'altro, in due schede
// (eBay e Vinted). Regole in services/disappeared.js. Se il doppio è ancora in
// vendita dall'altra parte DuoFind chiede se toglierlo: la cancellazione la fai
// tu sulla pagina dell'annuncio, poi DuoFind ricontrolla.

import { esc, ICONS, fmtNum, fmtDate, fmtDateTime, relTime, toast, guard } from '../../lib/dom.js';
import { state, saveKeep } from '../../services/state.js';
import { PLATFORM, itemUrl } from '../../services/to-delete.js';
import { confirmRenewal, rejectRenewal } from '../../services/disappeared.js';
import { coverHtml, money, hydrateThumbs, listingDetail, availabilityBadge } from '../components.js';
import { recheck } from './cleanup.js';

const opened = new Set(); // aperti in questa sessione per toglierli
const expanded = new Set(); // elenchi mostrati per intero
const MAX_ROWS = 50;
const TABS = ['ebay', 'vinted'];
const other = (p) => (p === 'ebay' ? 'vinted' : 'ebay');
const many = (n, one, more) => `${fmtNum(n)} ${n === 1 ? one : more}`;
const titleOf = (l) => l.title || '(senza titolo)';

/** Riquadro della Home: solo se c'è qualcosa da decidere. */
export function checksHomeCard() {
  const g = state.view.gone;
  if (!g?.todo) return '';
  const parts = TABS.filter((p) => g[p].todo).map((p) => `<b>${fmtNum(g[p].todo)}</b> da ${PLATFORM[p]}`);
  return `<section class="cleanup-hero">${ICONS.alert}<span class="big num">${fmtNum(g.todo)}</span>
    <div class="grow"><h2>${g.todo === 1 ? 'Annuncio sparito da verificare' : 'Annunci spariti da verificare'}</h2>
      <p class="small">${parts.join(' · ')}${g.ask ? `: ${g.ask === 1 ? 'uno è ancora in vendita' : `${fmtNum(g.ask)} sono ancora in vendita`} dall'altra parte` : ''}</p></div>
    <a class="btn primary" href="#/verifiche">Apri Verifiche</a></section>`;
}

/** Scheda da aprire: quella chiesta, altrimenti la prima con qualcosa da decidere. */
const tabOf = (params, g) => (TABS.includes(params?.tab) ? params.tab : TABS.find((p) => g[p].todo) || TABS.find((p) => g[p].pending.length) || 'ebay');

// ---------------------------------------------------------------- Righe

function side(l, label) {
  const url = itemUrl(l);
  return `<div class="vf-side">${coverHtml(l)}<div class="vf-info">
    <span class="tiny muted">${esc(label)}</span>
    <a href="#" class="vf-title" data-detail="${esc(l.id)}">${esc(titleOf(l))}</a>
    <span class="small num">${money(l)} · ${availabilityBadge(l)}</span>
    ${url ? `<a class="tiny" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Vedi su ${PLATFORM[l.platform]}</a>` : ''}</div></div>`;
}

const goneLabel = (x) => `${x.isNew ? 'Sparito all\'ultimo controllo' : `Sparito${x.since ? ` dal ${fmtDate(x.since)}` : ''}`} · ${PLATFORM[x.listing.platform]}`;
const row = (x, right, ask) => `<li class="vf-row" data-id="${esc(x.listing.id)}"><div class="vf-pair">${side(x.listing, goneLabel(x))}${right ? `<span class="vf-arrow" aria-hidden="true">${ICONS.chevR}</span>${right}` : ''}</div>${ask ? `<div class="vf-ask">${ask}</div>` : ''}</li>`;

function askRow(x) {
  const t = x.twin; const pf = PLATFORM[t.platform];
  const what = x.listing.availability?.state === 'sold' ? 'risulta venduto' : 'è stato venduto o cancellato';
  const url = itemUrl(t);
  return row(x, side(t, `Ancora in vendita · ${pf}`), `<p><b>Su ${PLATFORM[x.listing.platform]} ${what}: vuoi toglierlo anche da ${pf}?</b>${x.twinSure ? '' : ' <span class="muted">Il collegamento fra i due è solo probabile: guarda le foto.</span>'}</p>
    <div class="row-actions">${url ? `<a class="btn sm${opened.has(t.id) ? '' : ' primary'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-open="${esc(t.id)}">${ICONS.external}Sì, apri su ${pf}</a>` : ''}
      <button class="btn sm${opened.has(t.id) ? ' primary' : ''}" data-removed="${esc(t.id)}" title="DuoFind controlla che su ${pf} non ci sia più">${ICONS.check}L'ho tolto</button>
      <button class="btn ghost sm" data-keep="${esc(t.id)}">No, lascialo</button></div>`);
}

function whyText(x) {
  const pf = PLATFORM[x.listing.platform];
  const twinPf = PLATFORM[other(x.listing.platform)];
  return {
    title: 'Le foto sono uguali o molto simili, ma il titolo è cambiato.',
    photo: 'Il titolo è quasi uguale, ma le foto sono diverse.',
    nophoto: 'Il titolo è quasi uguale, ma le foto non si possono confrontare.',
    copy: `Foto e titolo sono uguali, ma quell'annuncio è già collegato a un altro annuncio ${twinPf}: forse avevi due pezzi uguali e uno è stato venduto.`,
    alt: `Quello ${twinPf} assomiglia anche a questo annuncio ancora su ${pf}.`,
  }[x.info?.why] || 'I due annunci si assomigliano.';
}

function checkRow(x) {
  const pf = PLATFORM[x.listing.platform];
  return row(x, side(x.candidate, `In vendita adesso · ${pf}`), `<p><b>È lo stesso oggetto, rimesso in vendita con un altro link?</b> <span class="muted">${esc(whyText(x))}</span></p>
    <div class="row-actions"><button class="btn sm primary" data-same="${esc(x.listing.id)}" data-new="${esc(x.candidate.id)}">${ICONS.check}Sì, è lo stesso</button>
      <button class="btn sm" data-not-same="${esc(x.listing.id)}" data-new="${esc(x.candidate.id)}">${ICONS.x}No, è un altro</button></div>`);
}

function renewedRow(x) {
  const i = x.info || {};
  const how = i.by === 'user' ? 'L\'hai confermato tu.' : `Somiglianza: ${[i.photo !== null && i.photo !== undefined ? `foto ${i.photo}%` : '', i.title ? `titolo ${i.title}%` : ''].filter(Boolean).join(', ')}`;
  return row(x, side(x.candidate, `Stesso annuncio, nuovo link · ${PLATFORM[x.listing.platform]}`), `<p class="small muted">${esc(how)}</p>
    <div class="row-actions"><button class="btn ghost sm" data-not-same="${esc(x.listing.id)}" data-new="${esc(i.id || '')}">${ICONS.undo}Non è lo stesso</button></div>`);
}

const aloneRow = (x) => row(x, x.twin ? side(x.twin, `Non più in vendita · ${PLATFORM[x.twin.platform]}`) : '', '');
const keptRow = (x) => row(x, side(x.twin, `Lasciato in vendita · ${PLATFORM[x.twin.platform]}`), `<div class="row-actions"><button class="btn ghost sm" data-unkeep="${esc(x.twin.id)}">${ICONS.undo}Rimetti fra quelli da decidere</button></div>`);

function list(key, rows, html) {
  const all = expanded.has(key) || rows.length <= MAX_ROWS;
  return `<ul class="vf-list">${(all ? rows : rows.slice(0, MAX_ROWS)).map(html).join('')}</ul>${all ? '' : `<button class="btn sm" data-all="${key}">Mostra tutti (${fmtNum(rows.length)})</button>`}`;
}

const group = (key, icon, title, text, rows, html) => (rows.length ? `<section class="panel vf-group" data-group="${key}">
  <div class="panel-head"><div><h2>${ICONS[icon]} ${title} <span class="count-pill">${fmtNum(rows.length)}</span></h2><p class="muted small">${text}</p></div></div>${list(key, rows, html)}</section>` : '');
const more = (key, title, text, rows, html) => (rows.length ? `<details class="more vf-group" data-group="${key}"><summary>${title} (${fmtNum(rows.length)})</summary>
  <section class="panel"><p class="muted small" style="margin-top:0">${text}</p>${list(key, rows, html)}</section></details>` : '');

// ---------------------------------------------------------------- Pagina

/** Confronto fra l'ultima lettura completa del profilo e quella prima. */
function readLine(p, g) {
  const r = g[p].read;
  if (!r) return `${PLATFORM[p]}: il conteggio parte dal prossimo aggiornamento completo.`;
  const now = `${PLATFORM[p]}: <b>${fmtNum(r.live)}</b> in vendita (${esc(relTime(r.at))})`;
  return r.prev ? `${now}, al controllo prima erano <b>${fmtNum(r.prev.live)}</b> (${esc(fmtDateTime(r.prev.at))}).` : `${now}.`;
}

export function renderChecks(main, ctx, params = {}) {
  const g = state.view.gone;
  const tab = tabOf(params, g);
  const s = g[tab];
  const pf = PLATFORM[tab]; const twinPf = PLATFORM[other(tab)];
  const nothing = !s.ask.length && !s.check.length && !s.pending.length;
  const total = s.ask.length + s.check.length + s.pending.length + s.renewed.length + s.alone.length + s.kept.length;
  main.innerHTML = `<div class="checks-page">
    <section class="panel">
      <div class="panel-head"><div><p style="margin:0">${readLine('ebay', g)}<br>${readLine('vinted', g)}</p></div>
        <button class="btn primary" data-update ${state.extension.available ? '' : 'disabled title="Serve l\'estensione DuoFind"'}>${ICONS.play}Controlla adesso</button></div>
      <div class="seg" role="tablist" aria-label="Dove sono spariti">${TABS.map((p) => `<button type="button" role="tab" aria-selected="${p === tab}" data-tab="${p}" class="${p === tab ? 'on' : ''}">Spariti da ${PLATFORM[p]}${g[p].todo ? ` (${fmtNum(g[p].todo)})` : ''}</button>`).join('')}</div>
    </section>
    ${s.pending.length ? `<div class="banner info">${ICONS.info}<div class="grow"><b>${many(s.pending.length, 'annuncio sparito da confrontare', 'annunci spariti da confrontare')}.</b> Prima di dire che ${s.pending.length === 1 ? 'è stato venduto' : 'sono stati venduti'}, DuoFind cerca su ${pf} annunci con le stesse foto e lo stesso titolo.</div><button class="btn sm" data-compare>Confronta ora</button></div>` : ''}
    ${nothing ? `<section class="panel"><div class="empty">${ICONS.check}<h3>${total ? 'Niente da decidere' : `Nessun annuncio sparito da ${pf}`}</h3>
      <p>${total ? `Gli annunci spariti da ${pf} non hanno niente da togliere su ${twinPf}.` : `Se al prossimo controllo ne manca uno, lo trovi qui.`}</p></div></section>` : ''}
    ${group('ask', 'alert', `Vuoi toglierli da ${twinPf}?`, `Su ${pf} non ci sono più, e non c'è un altro annuncio uguale. Su ${twinPf} sono ancora in vendita.`, s.ask, askRow)}
    ${group('check', 'review', 'Forse sono stati rinnovati', `Su ${pf} c'è un annuncio che assomiglia a quello sparito: dimmi tu se è lo stesso.`, s.check, checkRow)}
    ${more('renewed', 'Rinnovati: ci sono ancora', `Il vecchio link non funziona più, ma su ${pf} c'è un annuncio con le stesse foto e lo stesso titolo.`, s.renewed, renewedRow)}
    ${more('alone', 'Altri annunci spariti', `Su ${twinPf} non c'è un annuncio collegato ancora in vendita: non devi fare niente.`, s.alone, aloneRow)}
    ${more('kept', `Lasciati su ${twinPf}`, 'Hai scelto di tenerli in vendita.', s.kept, keptRow)}
  </div>`;
  hydrateThumbs(main);
  wire(main.querySelector('.checks-page'), ctx, tab);
  compareWhenNeeded(ctx, g);
}

// Spariti non ancora confrontati (o risposte appena date): il confronto parte da solo.
let lastTry = '';
function compareWhenNeeded(ctx, g) {
  if (state.settings.autoAnalysis === false) return;
  const key = `${state.lastAnalysis?.at || ''}|${TABS.map((p) => g[p].pendingIds.join()).join('|')}`;
  if (key === lastTry) return;
  lastTry = key;
  setTimeout(() => ctx.autoAnalyze?.(), 300);
}

function wire(page, ctx, tab) {
  page.querySelector('[data-update]').addEventListener('click', () => ctx.checkStatus());
  page.addEventListener('click', (e) => {
    const hit = (name) => e.target.closest(`[data-${name}]`);
    let b = hit('tab');
    if (b) { if (b.dataset.tab !== tab) location.hash = `#/verifiche?tab=${b.dataset.tab}`; return; }
    if (hit('compare')) { ctx.analyze(); return; }
    b = hit('all');
    if (b) { expanded.add(b.dataset.all); const ul = page.querySelector(`[data-group="${b.dataset.all}"]`); const top = window.scrollY; const open = ul?.open; renderChecks(page.parentElement, ctx, { tab }); if (open) document.querySelector(`[data-group="${b.dataset.all}"]`).open = true; window.scrollTo({ top }); return; }
    b = hit('detail');
    if (b) { e.preventDefault(); listingDetail(b.dataset.detail, { onChange: ctx.refresh }); return; }
    b = hit('open');
    if (b) {
      opened.add(b.dataset.open);
      b.classList.remove('primary');
      b.parentElement.querySelector('[data-removed]')?.classList.add('primary');
      return;
    }
    b = hit('removed');
    if (b) { guard(() => recheck([b.dataset.removed], ctx)); return; }
    b = hit('keep') || hit('unkeep');
    if (b) {
      const keep = new Set(state.keep);
      if (b.dataset.keep) keep.add(b.dataset.keep); else keep.delete(b.dataset.unkeep);
      guard(async () => { await saveKeep(keep); await ctx.refresh(); if (b.dataset.keep) toast('Resta in vendita: lo ritrovi in fondo alla pagina', 'ok'); });
      return;
    }
    b = hit('same') || hit('not-same');
    if (b) {
      const same = !!b.dataset.same;
      guard(async () => {
        if (same) await confirmRenewal(b.dataset.same, b.dataset.new); else await rejectRenewal(b.dataset.notSame, b.dataset.new);
        await ctx.refresh();
        toast(same ? 'Segnato come rinnovato: è ancora in vendita' : 'Segnato come annuncio diverso', 'ok');
        await ctx.autoAnalyze?.();
      });
    }
  });
}
