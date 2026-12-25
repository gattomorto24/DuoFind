import { ICONS, fmtNum, relTime } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import { updateBanner } from '../update-ui.js';
import { moveFolderBanner } from '../move-folder-ui.js';
import { missingProfilesBanner, profilesBrief } from '../profiles.js';
import { wire } from './dashboard.js';
import { checksHomeCard } from './checks.js';

export function renderHome(main, ctx) {
  const pending = state.vintedQueue?.ready || 0;
  const last = state.lastUpdate?.at;
  main.innerHTML = `${moveFolderBanner()}${updateBanner()}${missingProfilesBanner()}${checksHomeCard()}
    <div class="grid two migration-home">
      <section class="panel migration-panel">
        <h2>${ICONS.folder} Migrazione eBay → Vinted</h2>
        <p>Apri una categoria del negozio, aggiorna gli elenchi e prepara solo gli annunci ancora da fare.</p>
        <div class="row-actions"><a class="btn primary" href="#/migrazione">Apri le categorie</a>
          <a class="btn" href="#/vinted">Coda Vinted${pending ? ` · ${fmtNum(pending)}` : ''}</a></div>
      </section>
      <section class="panel migration-panel">
        <h2>${ICONS.review} Venduti e disponibilità</h2>
        <p>Controlla gli articoli collegati che sono venduti o mancanti da una parte e ancora online dall’altra.</p>
        <a class="btn primary" href="#/venduti">Controlla i venduti</a>
      </section>
    </div>
    <section class="panel migration-panel">
      <div class="panel-head"><div><h2>Aggiornamento degli annunci</h2><p>${last ? `Ultimo aggiornamento ${relTime(last)}` : 'Archivio da aggiornare'}</p></div>
      <div class="row-actions"><button class="btn" data-check ${state.extension.available ? '' : 'disabled'}>Aggiorna ora</button><button class="btn ghost" data-profiles>Profili</button></div></div>
      ${profilesBrief()}
    </section>`;
  wire(main, ctx);
}
