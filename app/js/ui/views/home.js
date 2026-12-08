// Home dell'interfaccia 2.0: prima le cose da fare (ognuna con un solo
// pulsante), poi i numeri dei tuoi annunci, lo stato dell'aggiornamento e di
// Vinted, e in fondo statistiche e dettagli. I comandi sono gli stessi della
// Home della UI Legacy (dashboard.js), che li collega.

import { ICONS, fmtNum, relTime } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { inExtension } from '../../services/extension-client.js';
import { updateBanner } from '../update-ui.js';
import { moveFolderBanner } from '../move-folder-ui.js';
import { missingProfilesBanner, heldDeletionsBanner, profilesBrief } from '../profiles.js';
import { missingProfiles } from '../../services/profile-sync.js';
import { archiveStats } from '../../services/photo-archive.js';
import { packageCandidates } from '../../services/vinted-package.js';
import { detailsHtml, photoNote, wire } from './dashboard.js';

const many = (n, one, more) => (n === 1 ? one : more);

function task({ tone, icon, count, title, text, action }) {
  return `<article class="task ${tone}">
    <div class="task-ico">${ICONS[icon]}</div>
    <div class="task-body">${count === null ? '' : `<div class="task-count num">${fmtNum(count)}</div>`}<h3>${title}</h3><p>${text}</p>
      <div class="task-act">${action}</div></div>
  </article>`;
}

/** Le cose da fare, dalla più urgente. */
function tasksHtml() {
  const v = state.view;
  const c = v.cleanup;
  const q = state.vintedQueue;
  const inQueue = new Set(Object.keys(q?.keys || {}));
  const todo = state.extension.available ? packageCandidates(state.listings, v, inQueue).length : 0;
  const out = [];
  if (c && v.ebay.length && v.vinted.length && c.items.length) {
    const n = c.items.length;
    const where = [c.vinted ? `${fmtNum(c.vinted)} su Vinted` : '', c.ebay ? `${fmtNum(c.ebay)} su eBay` : ''].filter(Boolean).join(' e ');
    const unsure = n - c.sure;
    out.push(task({ tone: 'crit', icon: 'trash', count: n, title: many(n, 'Annuncio da cancellare', 'Annunci da cancellare'),
      text: `${where}: venduti dall'altra parte, ancora in vendita qui.${unsure ? ` ${fmtNum(unsure)} da confermare.` : ''}`,
      action: `<a class="btn primary" href="#/da-cancellare">${ICONS.trash}Vedi e cancella</a>` }));
  }
  if (v.review.length) {
    out.push(task({ tone: 'warn', icon: 'review', count: v.review.length, title: many(v.review.length, 'Coppia da controllare', 'Coppie da controllare'),
      text: 'Potrebbero essere lo stesso oggetto: guarda le foto e decidi tu.',
      action: `<a class="btn" href="#/verificare">${ICONS.review}Controlla</a>` }));
  }
  if (q?.pending) {
    out.push(task({ tone: 'accent', icon: 'send', count: q.pending, title: many(q.pending, 'Pronto per Vinted', 'Pronti per Vinted'),
      text: 'Il modulo di Vinted si compila da solo: controlli e pubblichi tu.',
      action: `<button class="btn primary" data-publish>${ICONS.send}Pubblica su Vinted</button><button class="btn ghost" data-queue>Vedi la coda</button>` }));
  }
  if (todo) {
    out.push(task({ tone: 'info', icon: 'plus', count: todo, title: `Solo su eBay, ${many(todo, 'manca', 'mancano')} su Vinted`,
      text: 'Prendo foto e testi da eBay e li metto in coda per Vinted.',
      action: `<button class="btn" data-prepare>${ICONS.plus}Prepara per Vinted</button>` }));
  }
  if (state.settings.autoAnalysis === false && v.notAnalyzed) {
    out.push(task({ tone: 'info', icon: 'copy', count: v.notAnalyzed, title: 'Annunci nuovi da confrontare', text: 'Arrivati dopo l\'ultimo confronto dei doppi.',
      action: `<button class="btn" data-analyze>${ICONS.play}Confronta ora</button>` }));
  }
  if (!out.length) {
    out.push(task({ tone: 'ok', icon: 'check', count: null, title: 'Tutto in ordine',
      text: `Niente da cancellare, niente da decidere.${state.settings.sync?.auto !== false && state.extension.available ? ' DuoFind continua a controllare da solo.' : ''}`,
      action: '<a class="btn ghost" href="#/annunci">Vedi gli annunci</a>' }));
  }
  return `<section class="tasks" aria-label="Da fare">${out.join('')}</section>`;
}

function kpis() {
  const v = state.view;
  const k = (href, label, value, sub, dot = '') => `<a class="kpi" href="${href}"><span class="kpi-label">${dot ? `<i class="pfdot ${dot}"></i>` : ''}${label}</span><b>${fmtNum(value)}</b><small>${sub}</small></a>`;
  return `<section class="kpis" aria-label="I tuoi annunci">
    ${k('#/duplicati', `${ICONS.copy}Doppi`, v.accepted.length, 'stesso oggetto su eBay e Vinted')}
    ${k('#/solo-ebay', 'Solo eBay', v.soloEbay.length, 'mancano su Vinted', 'ebay')}
    ${k('#/solo-vinted', 'Solo Vinted', v.soloVinted.length, 'mancano su eBay', 'vinted')}
    ${k('#/annunci', `${ICONS.list}Annunci`, state.listings.length, `${fmtNum(v.ebay.length)} eBay · ${fmtNum(v.vinted.length)} Vinted`)}
  </section>`;
}

function syncCard() {
  const a = archiveStats(state.listings, state.settings);
  const at = state.lastUpdate?.at;
  const auto = state.settings.sync?.auto !== false;
  const how = !state.extension.available ? '<span style="color:var(--critical-text)">Estensione non attiva</span>'
    : !auto ? 'Aggiornamento automatico spento'
      : inExtension ? 'Si aggiorna da solo, anche a DuoFind chiuso' : 'Si aggiorna da solo mentre questa pagina è aperta';
  return `<section class="panel home-card">
    <div class="panel-head"><div><h2>${ICONS.zap} Aggiornamento</h2><p class="muted small">${at ? `Ultimo ${relTime(at)}` : 'Mai fatto'} · ${how}</p></div>
      <button class="btn sm" data-profiles>${ICONS.link}Profili</button></div>
    ${profilesBrief()}
    ${photoNote(a, auto)}
  </section>`;
}

function vintedCard() {
  const q = state.vintedQueue;
  let body;
  if (!state.extension.available) body = '<p class="small muted">Serve l\'estensione DuoFind attiva in questo browser.</p>';
  else body = `<div class="mini-stats"><div><b class="num">${fmtNum(q?.pending || 0)}</b><span>in coda</span></div><div><b class="num">${fmtNum(q?.published || 0)}</b><span>pubblicati con DuoFind</span></div></div>`;
  return `<section class="panel home-card">
    <div class="panel-head"><div><h2>${ICONS.send} Vinted</h2><p class="muted small">CronoBridge compila il modulo, pubblichi tu</p></div>
      <a class="btn sm" href="#/vinted">Apri</a></div>
    ${body}
  </section>`;
}

export function renderHome(main, ctx) {
  const v = state.view;
  if (!state.listings.length) {
    const linked = !missingProfiles(state.settings).length;
    const step = (n, title, text, action) => `<li><span class="step-n">${n}</span><div><b>${title}</b><p class="small muted">${text}</p>${action}</div></li>`;
    main.innerHTML = `${moveFolderBanner()}${updateBanner()}
      <section class="welcome">
        <div class="welcome-head">${ICONS.sparkle}<div><h2>Benvenuto in DuoFind</h2><p class="muted">Trova gli annunci che hai sia su eBay sia su Vinted, e cancella quelli venduti dall'altra parte. Tutto resta su questo computer.</p></div></div>
        <ol class="welcome-steps">
          ${step(1, 'Collega i tuoi profili', 'Il nome del negozio eBay e il profilo Vinted: niente password.', `<button class="btn ${linked ? '' : 'primary'}" data-profiles>${ICONS.link}${linked ? 'I tuoi profili' : 'Collega i profili'}</button>`)}
          ${step(2, 'Leggi i profili', 'DuoFind legge gli annunci in vendita, una pagina alla volta.', linked && state.extension.available ? `<button class="btn primary" data-check>${ICONS.play}Leggi ora</button>` : '<span class="small muted">Dopo aver collegato i profili.</span>')}
          ${step(3, 'Oppure importa un file', 'Il CSV di eBay o l\'archivio dei dati di Vinted.', `<a class="btn ghost" href="#/importa">${ICONS.upload}Importa file</a>`)}
        </ol>
      </section>`;
    wire(main, ctx);
    return;
  }
  main.innerHTML = `
    ${moveFolderBanner()}
    ${updateBanner()}
    ${missingProfilesBanner()}
    ${heldDeletionsBanner()}
    <h2 class="h-sec">Da fare adesso</h2>
    ${tasksHtml()}
    <h2 class="h-sec">I tuoi annunci</h2>
    ${kpis()}
    <div class="grid two">${syncCard()}${vintedCard()}</div>
    ${v.hashErrors ? `<p class="small muted" style="margin-top:12px">${fmtNum(v.hashErrors)} annunci hanno foto non leggibili: per quelle confronto solo i testi. <a href="#/annunci?foto=errore">Quali</a></p>` : ''}
    <div class="home-details">${detailsHtml(`${ICONS.chart} Statistiche e dettagli`)}</div>`;
  wire(main, ctx);
}
