// Pagina «Note di rilascio» (#/novita): tutte le versioni dalla 2.0 in poi,
// con le novità e il giorno e l'ora di pubblicazione. Si apre da
// Impostazioni › Informazioni (e, nell'interfaccia 2.0, dalla scheda accanto
// a «Impostazioni»). Funziona anche senza internet: GitHub aggiunge solo le
// date mancanti e le versioni uscite dopo.

import { esc, ICONS, relTime } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { bundledReleases, fetchReleases, notesToHtml } from '../../services/release-notes.js';
import { compareVersions } from '../../services/update-check.js';

const OPEN_FIRST = 3;
const fullDate = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
let live = null;
let liveError = '';

async function repoOf() {
  if (state.update?.repo) return state.update.repo;
  try { return (await (await fetch(new URL('../../../../update.json', import.meta.url))).json()).repo || ''; } catch { return ''; }
}

const currentVersion = () => state.update?.current || state.extension?.version || '';

function releaseHtml(r, i, current, newest) {
  const installed = current && compareVersions(r.version, current) === 0;
  const notYet = current && compareVersions(r.version, current) > 0;
  const when = r.publishedAt
    ? `Pubblicata ${esc(fullDate.format(new Date(r.publishedAt)))} <span class="muted">· ${esc(relTime(r.publishedAt))}</span>`
    : '<span class="muted">Data di pubblicazione non ancora disponibile</span>';
  const badges = [
    r.version === newest ? '<span class="badge rel-new">Ultima</span>' : '',
    installed ? '<span class="badge rel-installed">Installata</span>' : '',
    notYet ? '<span class="badge">Da installare</span>' : '',
  ].join('');
  return `<details class="panel rel-note" data-version="${esc(r.version)}" ${i < OPEN_FIRST || installed ? 'open' : ''}>
    <summary><span class="rel-title"><b>DuoFind ${esc(r.version)}</b>${badges}</span><span class="rel-when small">${when}</span></summary>
    <div class="rel-body small">${notesToHtml(r.notes) || '<p class="muted">Nessuna nota per questa versione.</p>'}</div>
  </details>`;
}

function draw(main, releases) {
  const current = currentVersion();
  const newest = releases[0]?.version || '';
  const status = live ? 'Date e ore lette da GitHub.' : liveError ? `Note salvate in DuoFind (GitHub: ${esc(liveError)}).` : 'Controllo le date su GitHub…';
  main.innerHTML = `<div class="rel-page" data-page="novita">
    <section class="panel">
      <div class="panel-head"><div><h2>Note di rilascio</h2>
        <p class="muted small">Le novità di ogni versione di DuoFind dalla 2.0, con il giorno e l'ora in cui è stata pubblicata (ora italiana).${current ? ` Stai usando la <b>${esc(current)}</b>.` : ''}</p></div>
        <a class="btn" href="#/impostazioni?tab=info">${ICONS.info || ''}Informazioni</a></div>
      <p class="tiny muted" data-rel-status style="margin:0">${status}</p>
    </section>
    ${releases.map((r, i) => releaseHtml(r, i, current, newest)).join('')}
  </div>`;
}

export function renderReleaseNotes(main) {
  draw(main, live || bundledReleases());
  if (live || liveError) return;
  repoOf().then((repo) => fetchReleases(repo)).then((releases) => { live = releases; }).catch((e) => { liveError = e.message || 'non raggiungibile'; })
    .finally(() => { if (main.isConnected && main.querySelector('[data-page="novita"]')) draw(main, live || bundledReleases()); });
}
