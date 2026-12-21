import { esc, fmtNum, fmtDateTime, ICONS } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { crossPlatformSales } from '../../services/migration.js';

const PF = { ebay: 'eBay', vinted: 'Vinted' };
const safeUrl = (url) => /^https:\/\/(?:[a-z0-9-]+\.)?(?:ebay|vinted)\.[a-z.]+\/(?:itm|items)\//i.test(url || '') ? url : '';

export function renderSales(main, ctx) {
  const rows = crossPlatformSales(state.byId, state.view.accepted || []);
  main.innerHTML = `<section class="panel migration-panel">
    <div class="panel-head"><div><h2>Venduti e disponibilità</h2>
      <p>Articoli collegati che risultano ancora online su un portale e venduti o mancanti sull’altro.</p></div>
      <button class="btn primary" data-sales-update>${ICONS.play}Aggiorna stati</button></div>
    ${state.lastUpdate?.at ? `<p class="small muted">Ultimo aggiornamento ${fmtDateTime(state.lastUpdate.at)}</p>` : ''}
    ${rows.length ? `<p>${fmtNum(rows.length)} articoli da controllare</p><div class="table-wrap">
      <table class="data"><thead><tr><th>Articolo</th><th>Esito rilevato</th><th>Ancora visibile</th></tr></thead><tbody>
      ${rows.map(({ source, other, confirmed, pairConfirmed }) => {
        const url = safeUrl(other.url);
        return `<tr><td>${esc(source.title)}</td><td>${confirmed ? 'Venduto' : 'Manca dal profilo'} su ${PF[source.platform]}${pairConfirmed ? '' : ' · abbinamento da confermare'}</td>
          <td>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">Apri su ${PF[other.platform]}</a>` : PF[other.platform]}</td></tr>`;
      }).join('')}
      </tbody></table></div>` : '<p class="muted">Nessun articolo collegato richiede un controllo.</p>'}
    <p class="small muted">DuoFind aggiorna lo stato degli annunci e conserva lo storico delle vendite.</p>
  </section>`;
  main.querySelector('[data-sales-update]').addEventListener('click', () => ctx.checkStatus());
}
