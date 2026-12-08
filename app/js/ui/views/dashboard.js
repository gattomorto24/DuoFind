// Home: i quattro numeri che contano, cosa fare adesso, e i dettagli
// (grafici, stato delle pagine, ultimo confronto) in un riquadro richiudibile.

import { esc, ICONS, fmtNum, fmtDateTime, fmtMs, relTime } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { segmentedBar, histogram } from '../charts.js';
import { STATES } from '../../services/listing-status.js';
import { inExtension } from '../../services/extension-client.js';
import { availabilityBadge, platformBadge, listingDetail } from '../components.js';
import { updateBanner, wireUpdateBanner } from '../update-ui.js';
import { profilesPanelHtml, wireProfilesPanel, missingProfilesBanner, openProfilesDialog, heldDeletionsBanner, profilesBrief } from '../profiles.js';
import { missingProfiles } from '../../services/profile-sync.js';
import { archiveStats } from '../../services/photo-archive.js';
import { packageCandidates } from '../../services/vinted-package.js';
import { openVintedPackage, publishOnVinted, openQueue } from '../vinted-package-ui.js';
import { cleanupHomeCard } from './cleanup.js';

const AV_ROWS = ['active', 'reserved', 'hidden', 'outofstock', 'sold', 'ended', 'removed', 'unknown', 'unchecked'];
let detailsOpen = false; // il riquadro "Dettagli" resta aperto tra un aggiornamento e l'altro

const tile = (href, label, value, sub = '', dot = '') => `<a class="tile big" href="${href}">
  <span class="label">${dot ? `<i class="dot" style="background:var(${dot})"></i>` : ''}${label}</span>
  <span class="value">${fmtNum(value)}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</a>`;

// ---------------------------------------------------------------- Riquadri principali

// Foto ancora da leggere o da salvare: solo se l'aggiornamento automatico le porterà.
function photoNote(a, auto) {
  const p = state.settings.photos || {};
  if (!state.extension.available || !auto) return '';
  const parts = [p.collect !== false && a.toVisit ? `${fmtNum(a.toVisit)} annunci senza tutte le foto` : '', p.archive !== false && a.pending ? `${fmtNum(a.pending)} foto da salvare` : ''].filter(Boolean);
  return parts.length ? `<p class="small muted" style="margin:8px 0 0">${parts.join(' · ')}: arrivano un po' alla volta.</p>` : '';
}

function updateCard() {
  const a = archiveStats(state.listings, state.settings);
  const at = state.lastUpdate?.at;
  const auto = state.settings.sync?.auto !== false;
  const how = !state.extension.available ? '<span style="color:var(--critical-text)">Estensione non attiva</span>'
    : !auto ? 'Aggiornamento automatico spento'
      : inExtension ? 'Si aggiorna da solo, anche a DuoFind chiuso' : 'Si aggiorna da solo mentre questa pagina è aperta';
  return `<section class="panel home-card">
    <div class="panel-head"><div><h2>${ICONS.play} Aggiornamento</h2><p class="muted small">${at ? `Ultimo ${relTime(at)}` : 'Mai fatto'} · ${how}</p></div></div>
    ${profilesBrief()}
    ${photoNote(a, auto)}
    <div class="row-actions" style="margin-top:12px"><button class="btn" data-check ${state.extension.available ? '' : 'disabled'}>${ICONS.play}Aggiorna ora</button><button class="btn ghost" data-profiles>${ICONS.edit}Profili</button></div>
  </section>`;
}

function vintedCard() {
  const q = state.vintedQueue;
  const inQueue = new Set(Object.keys(q?.keys || {}));
  const todo = packageCandidates(state.listings, state.view, inQueue).length;
  let body;
  if (!state.extension.available) body = '<p class="small muted">Serve l\'estensione DuoFind attiva in questo browser.</p>';
  else if (q?.pending) {
    body = `<p class="home-big"><b>${fmtNum(q.pending)}</b> pronti da pubblicare</p>
      <div class="row-actions"><button class="btn primary" data-publish>${ICONS.send}Pubblica su Vinted</button><button class="btn ghost" data-queue>Vedi la coda</button></div>
      ${todo ? `<p class="small muted" style="margin:10px 0 0">Altri ${fmtNum(todo)} solo su eBay. <a href="#" data-prepare>Aggiungi</a></p>` : ''}`;
  } else if (todo) {
    body = `<p class="home-big"><b>${fmtNum(todo)}</b> annunci sono su eBay ma non su Vinted</p>
      <div class="row-actions"><button class="btn primary" data-prepare>${ICONS.send}Prepara per Vinted</button></div>
      <p class="small muted" style="margin:10px 0 0">Prendo foto e testi da eBay; su Vinted il modulo si compila da solo e pubblichi tu.</p>`;
  } else body = `<p class="small muted">Niente da portare su Vinted.${q?.published ? ` ${fmtNum(q.published)} pubblicati con DuoFind.` : ''}</p>`;
  return `<section class="panel home-card">
    <div class="panel-head"><div><h2>${ICONS.send} Vinted</h2>${q?.published ? `<p class="muted small">${fmtNum(q.published)} pubblicati finora</p>` : ''}</div></div>
    ${body}
  </section>`;
}

// ---------------------------------------------------------------- Dettagli

function statusPanel() {
  const v = state.view;
  const cfg = state.settings.statusCheck;
  const last = state.lastStatusCheck;
  const av = v.availability || { ebay: {}, vinted: {} };
  const rows = AV_ROWS.filter((k) => av.ebay[k] || av.vinted[k]);
  const label = (k) => (k === 'unchecked' ? '<span class="av none">Non verificato</span>' : availabilityBadge({ availability: { state: k, checkedAt: null } }).replace(/ title="[^"]*"/, ` title="${esc(STATES[k].hint)}"`));
  const stops = last?.stops ? Object.values(last.stops) : [];
  return `<section class="panel">
    <div class="panel-head"><div><h2>Stato degli annunci</h2>
      <p class="muted small">${last ? `Pagine lette ${relTime(last.at)}` : 'Pagine non ancora lette'}</p></div></div>
    ${rows.length ? `<table class="data av-table"><thead><tr><th>Stato</th><th class="r">eBay</th><th class="r">Vinted</th></tr></thead><tbody>
      ${rows.map((k) => `<tr><td>${label(k)}</td><td class="r num">${fmtNum(av.ebay[k] || 0)}</td><td class="r num">${fmtNum(av.vinted[k] || 0)}</td></tr>`).join('')}</tbody></table>` : ''}
    ${stops.length && last?.interrupted ? `<p class="note warn" style="margin-top:10px">${stops.map(esc).join(' ')}</p>` : ''}
    <p class="muted small" style="margin-top:10px">Apro la pagina di un annuncio solo se è sparito dal profilo o gli mancano le foto: una alla volta, con una pausa (${cfg.delaySec.ebay} s eBay, ${cfg.delaySec.vinted} s Vinted). Se un sito chiede una verifica anti-robot mi fermo.
      <a href="#/annunci?stato=closed">Non più in vendita</a> · <a href="#/annunci?stato=unchecked">Non verificati</a></p>
  </section>`;
}

function conflictsPanel() {
  const list = state.view.closedOnOneSide || [];
  if (!list.length) return '';
  return `<section class="panel">
    <div class="panel-head"><div><h2>Venduti da una parte, ancora online dall'altra</h2></div></div>
    <table class="data"><tbody>${list.slice(0, 8).map((x) => `<tr class="click" data-detail="${esc(x.open.id)}">
      <td class="t-title">${esc(x.open.title || x.open.id)}<small>${platformBadge(x.closed.platform)} ${availabilityBadge(x.closed)} → ${platformBadge(x.open.platform)} ${availabilityBadge(x.open)}</small></td></tr>`).join('')}</tbody></table>
    ${list.length > 8 ? `<p class="small"><a href="#/annunci?stato=conflict">Vedi tutti (${fmtNum(list.length)})</a></p>` : ''}
  </section>`;
}

function analysisPanel() {
  const la = state.lastAnalysis;
  const auto = state.settings.autoAnalysis !== false;
  return `<section class="panel">
    <div class="panel-head"><div><h2>Ultimo confronto</h2><p class="muted small">${la ? `${fmtDateTime(la.at)}${la.auto ? ' · automatico' : ''}` : 'Non ancora fatto'}${auto ? ' · si rifà da solo quando arrivano annunci o foto nuove' : ''}</p></div>
      <button class="btn sm" data-analyze>${ICONS.play}Rifai il confronto</button></div>
    ${la ? `<dl class="kv">
      <dt>Durata</dt><dd class="num">${fmtMs(la.durationMs)}</dd>
      <dt>Coppie valutate</dt><dd class="num">${fmtNum(la.stats.candidates)} <span class="muted">su ${fmtNum(la.stats.possiblePairs)} possibili</span></dd>
      <dt>Foto nuove analizzate</dt><dd class="num">${fmtNum(la.hashing.ok)}${la.hashing.failed ? `, <span style="color:var(--critical-text)">${fmtNum(la.hashing.failed)} non leggibili</span>` : ''}</dd>
    </dl>` : ''}
    <h3 style="margin:14px 0 6px">Ultime importazioni</h3>
    ${state.imports.length ? `<table class="data"><tbody>${state.imports.slice(0, 4).map((i) => `<tr><td class="small">${fmtDateTime(i.date)}</td><td class="small ellipsis" style="max-width:220px">${esc(i.fileName || i.source)}</td><td class="small num r">+${fmtNum(i.counts?.added || 0)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Nessuna.</p>'}
  </section>`;
}

function detailsHtml() {
  const v = state.view;
  const t = state.settings.thresholds;
  const inReview = new Set(v.review.flatMap((m) => [m.aId, m.bId]));
  const reviewOnly = [...inReview].filter((id) => !v.matchOf.has(id)).length;
  return `<details class="more" ${detailsOpen ? 'open' : ''}><summary>Dettagli</summary>
    <div class="grid two">
      <section class="panel">
        <div class="panel-head"><div><h2>Dove sono i tuoi annunci</h2><p class="muted small">${fmtNum(v.ebay.length)} eBay · ${fmtNum(v.vinted.length)} Vinted · ${fmtNum(v.items)} oggetti diversi</p></div></div>
        ${segmentedBar([
    { label: 'In un doppio', value: v.accepted.length * 2, color: '--series-1', ink: 'light' },
    { label: 'Solo eBay', value: v.soloEbay.filter((l) => !inReview.has(l.id)).length, color: '--series-2', ink: 'light' },
    { label: 'Solo Vinted', value: v.soloVinted.filter((l) => !inReview.has(l.id)).length, color: '--series-3', ink: 'light' },
    { label: 'Da controllare', value: reviewOnly, color: '--series-4', ink: 'dark' },
  ], { ariaLabel: 'Composizione degli annunci' })}
      </section>
      <section class="panel">
        <div class="panel-head"><div><h2>Punteggi delle coppie</h2><p class="muted small">Da ${t.possible} in su</p></div></div>
        <div id="hist"></div>
      </section>
      ${analysisPanel()}
      ${statusPanel()}
    </div>
    <div style="margin-top:16px">${profilesPanelHtml()}</div>
    ${conflictsPanel() ? `<div style="margin-top:16px">${conflictsPanel()}</div>` : ''}
  </details>`;
}

function drawHistogram(main) {
  const v = state.view;
  const t = state.settings.thresholds;
  const hist = main.querySelector('#hist');
  if (!hist) return;
  const all = [...v.accepted.filter((m) => m.status !== 'confirmed' || m.score >= t.possible), ...v.review];
  const bins = [];
  for (let from = t.possible - (t.possible % 5); from < 100; from += 5) {
    const to = from + 4 === 99 ? 100 : from + 4;
    bins.push({ from, to, label: `${from}–${to}`, short: String(from), value: all.filter((m) => m.score >= from && m.score <= to).length });
  }
  if (all.length) {
    histogram(hist, bins, {
      domain: [bins[0].from, bins[0].from + 5 * bins.length],
      thresholds: [{ value: t.probable, label: `Probabile ${t.probable}` }, { value: t.veryHigh, label: `Molto alta ${t.veryHigh}` }],
    });
  } else hist.innerHTML = `<p class="muted small">${state.lastAnalysis ? 'Nessuna coppia trovata.' : 'Compariranno dopo il primo confronto.'}</p>`;
}

// ---------------------------------------------------------------- Pagina

function wire(main, ctx) {
  wireUpdateBanner(main);
  main.querySelectorAll('[data-profiles]').forEach((b) => b.addEventListener('click', () => openProfilesDialog()));
  main.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('click', () => ctx.checkStatus()));
  main.querySelectorAll('[data-analyze]').forEach((b) => b.addEventListener('click', () => ctx.analyze()));
  main.querySelectorAll('[data-prepare]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); openVintedPackage(); }));
  main.querySelector('[data-publish]')?.addEventListener('click', () => publishOnVinted());
  main.querySelector('[data-queue]')?.addEventListener('click', () => openQueue());
  main.querySelectorAll('[data-detail]').forEach((r) => r.addEventListener('click', () => listingDetail(r.dataset.detail, { onChange: ctx.refresh })));
  const more = main.querySelector('details.more');
  more?.addEventListener('toggle', () => { detailsOpen = more.open; if (more.open) drawHistogram(main); });
  if (detailsOpen) drawHistogram(main);
  wireProfilesPanel(main);
}

export function renderDashboard(main, ctx) {
  const v = state.view;
  if (!state.listings.length) {
    const linked = !missingProfiles(state.settings).length;
    main.innerHTML = `${updateBanner()}<div class="panel"><div class="empty">${ICONS.link}
      <h3>Benvenuto in DuoFind</h3>
      <p>Trova gli annunci che hai sia su eBay sia su Vinted.<br>Tutto resta su questo computer.</p>
      <div class="row-actions" style="justify-content:center">
        <button class="btn primary" data-profiles>${ICONS.link}${linked ? 'I tuoi profili' : 'Collega i tuoi profili'}</button>
        ${linked && state.extension.available ? `<button class="btn" data-check>${ICONS.play}Leggi i profili ora</button>` : ''}
        <a class="btn ghost" href="#/importa">${ICONS.upload}Importa file</a></div></div></div>`;
    wire(main, ctx);
    return;
  }

  // Chiusi su Vinted ma ancora in vendita su eBay (il caso opposto è in «Da cancellare su Vinted»).
  const closed = v.closedOnOneSide.filter((x) => x.open.platform === 'ebay').length;
  main.innerHTML = `
    ${updateBanner()}
    ${cleanupHomeCard()}
    ${missingProfilesBanner()}
    ${heldDeletionsBanner()}
    ${closed ? `<div class="banner err">${ICONS.alert}<div class="grow"><b>${fmtNum(closed)} ${closed === 1 ? 'chiuso' : 'chiusi'} su Vinted</b> ma ancora in vendita su eBay: chiudi ${closed === 1 ? 'quello' : 'quelli'} su eBay per non vendere due volte.</div><a class="btn sm" href="#/annunci?stato=conflict&piattaforma=ebay">Vedi</a></div>` : ''}
    ${state.settings.autoAnalysis === false && v.notAnalyzed ? `<div class="banner info">${ICONS.info}<div class="grow"><b>${fmtNum(v.notAnalyzed)} annunci nuovi</b> dall'ultimo confronto.</div><button class="btn primary sm" data-analyze>Confronta</button></div>` : ''}
    <section class="tiles home-tiles">
      ${tile('#/duplicati', 'Doppi', v.accepted.length, 'su eBay e su Vinted')}
      ${tile('#/verificare', 'Da controllare', v.review.length, v.review.length ? 'decidi tu se sono doppi' : 'niente in sospeso')}
      ${tile('#/solo-ebay', 'Solo eBay', v.soloEbay.length, 'mancano su Vinted', '--ebay')}
      ${tile('#/solo-vinted', 'Solo Vinted', v.soloVinted.length, 'mancano su eBay', '--vinted')}
    </section>
    <div class="grid two">${vintedCard()}${updateCard()}</div>
    ${v.hashErrors ? `<p class="small muted" style="margin-top:12px">${fmtNum(v.hashErrors)} annunci hanno foto non leggibili: per quelle confronto solo i testi. <a href="#/annunci?foto=errore">Quali</a></p>` : ''}
    <div style="margin-top:20px">${detailsHtml()}</div>`;
  wire(main, ctx);
}
