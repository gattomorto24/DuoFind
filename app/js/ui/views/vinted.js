// "Pubblica su Vinted": la coda di CronoBridge (annunci pronti, presi da
// eBay) e gli strumenti di CronoBridge, ora parte di DuoFind.

import { ICONS, fmtNum, guard, toast, fmtDateTime } from '../../lib/dom.js';
import * as repo from '../../db/repo.js';
import { state } from '../../services/state.js';
import { request, inExtension } from '../../services/extension-client.js';
import { packageCandidates } from '../../services/vinted-package.js';
import { publishOnVinted, openQueue, loadVintedQueue } from '../vinted-package-ui.js';
import { openAutopilot, wireAutopilotStatus } from '../autopilot-ui.js';

const TOOLS = [
  ['dashboard', 'list', 'Coda', 'Controlla e modifica gli annunci prima di pubblicarli'],
  ['archivio', 'archive', 'Pubblicati', 'Gli annunci che hai già pubblicato con CronoBridge'],
  ['smistatore', 'folder', 'I miei annunci Vinted', 'Il tuo armadio, collegato agli annunci Vinted di DuoFind'],
  ['exporter', 'download', 'Ottieni informazioni', 'Raccogli i dati degli annunci aperti in un file ZIP'],
  ['ebay-photo', 'image', 'Foto da eBay', 'Dal CSV di eBay: foto e descrizioni in file pronti'],
  ['settings', 'settings', 'Impostazioni CronoBridge', 'Aspetto e lettura da eBay'],
];

// Il pannello laterale si apre solo dentro il gesto del clic: la finestra va letta prima.
let windowId = null;
if (inExtension) chrome.windows?.getCurrent?.().then((w) => { windowId = w.id; }).catch(() => {});

export async function openSidePanel() {
  if (inExtension && chrome.sidePanel?.open && windowId != null) {
    try { await chrome.sidePanel.open({ windowId }); return; } catch { /* apro la pagina in una scheda */ }
  }
  await guard(() => request('openTool', { page: 'sidecar' }));
}

export function renderVinted(main, ctx) {
  const q = state.vintedQueue;
  if (!state.extension.available) {
    main.innerHTML = `<div class="panel"><div class="empty">${ICONS.puzzle}<h3>Serve l'estensione DuoFind</h3><p>CronoBridge compila il modulo di Vinted dall'estensione.</p></div></div>`;
    return;
  }
  const inQueue = new Set(Object.keys(q?.keys || {}));
  const todo = packageCandidates(state.listings, state.view, inQueue).length;
  const ready = q?.ready || 0;
  main.innerHTML = `
    <section class="panel vinted-hero">
      <div class="vinted-stats">
        <div><span class="value">${fmtNum(ready)}</span><span class="label">pronti da pubblicare</span></div>
        <div><span class="value">${fmtNum(q?.attention || 0)}</span><span class="label">da sistemare o verificare</span></div>
        <div><span class="value">${fmtNum(q?.published || 0)}</span><span class="label">pubblicati</span></div>
        <div><span class="value">${fmtNum(todo)}</span><span class="label">solo su eBay</span></div>
      </div>
      <div class="row-actions">
        <button class="btn primary" data-auto ${ready || q?.attention ? '' : 'disabled'}>${ICONS.sparkle}${ready ? 'Pilota automatico' : 'Gestisci il lotto'}</button>
        <button class="btn" data-publish ${ready ? '' : 'disabled'}>${ICONS.send}Pubblica a mano</button>
        <button class="btn" data-sync-archive>${ICONS.play}Aggiorna annunci</button>
        <a class="btn" href="#/migrazione">${ICONS.folder}Categorie del negozio eBay</a>
        <button class="btn ghost" data-queue>${ICONS.list}Vedi la coda</button>
      </div>
      <ol class="steps">
        <li><b>Prepara</b>: scelgo categoria eBay e quantità, uso l’archivio Vinted e preparo soltanto gli annunci nuovi.</li>
        <li><b>Duo AI · Pilota automatico</b>: compilo e pubblico gli annunci uno dopo l'altro, con le tue impostazioni (categoria per tutti, ISBN di riserva, prezzo, testo in fondo…); quelli a cui manca qualcosa li salto e ti dico perché. Lo trovi anche in CronoBridge.</li>
        <li><b>Pubblica a mano</b>: apro il modulo compilato, controlli, pubblichi e premi <b>Avanti</b>.</li>
      </ol>
    </section>
    <div id="autopilot-status"></div>
    <h2 class="section-title">${ICONS.tool} Strumenti CronoBridge</h2>
    <section class="tool-grid">
      ${TOOLS.map(([page, icon, title, sub]) => `<button class="tool" data-tool="${page}">${ICONS[icon]}<span><b>${title}</b><small>${sub}</small></span></button>`).join('')}
      <button class="tool" data-side>${ICONS.dashboard}<span><b>Pannello laterale</b><small>Il flusso di lavoro accanto alla pagina</small></span></button>
    </section>
    <p class="small muted wardrobe-link" id="wardrobe-link"></p>`;
  wireWardrobe(main, ctx);
  const autopilotStatus = main.querySelector('#autopilot-status');
  wireAutopilotStatus(autopilotStatus);
  main.querySelector('[data-auto]').addEventListener('click', () => guard(async () => {
    const pilot = await request('cbAutoState', {}, 8000);
    if (pilot.running || pilot.canResume || pilot.canRecover || !ready) {
      autopilotStatus.scrollIntoView({ block: 'center' });
      autopilotStatus.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
      return;
    }
    await openAutopilot({ ...ctx, keys: q.readyKeys, limit: ready, queueOnly: true });
  }));
  main.querySelector('[data-publish]').addEventListener('click', () => publishOnVinted());
  main.querySelector('[data-sync-archive]').addEventListener('click', () => guard(() => ctx.checkStatus()));
  main.querySelector('[data-queue]').addEventListener('click', () => openQueue());
  main.querySelector('[data-side]').addEventListener('click', () => openSidePanel());
  main.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => guard(() => request('openTool', { page: b.dataset.tool }))));
  if (q == null) loadVintedQueue().then((r) => { if (r) ctx.refresh(); });
}

// Armadio di CronoBridge e annunci Vinted di DuoFind sono collegati dal
// service worker (dopo ogni aggiornamento e quando l'armadio cambia).
async function wireWardrobe(main, ctx) {
  const el = main.querySelector('#wardrobe-link');
  if (!el) return;
  const draw = (r) => {
    el.innerHTML = r
      ? `${ICONS.link} Armadio collegato a DuoFind: ${fmtNum(r.items || 0)} annunci${r.at ? ` · ultimo collegamento ${fmtDateTime(r.at)}` : ''}. <button class="btn sm ghost" data-relink>Ricollega ora</button>`
      : `${ICONS.link} Armadio non ancora collegato. <button class="btn sm ghost" data-relink>Collega ora</button>`;
    el.querySelector('[data-relink]').addEventListener('click', () => guard(async () => {
      const res = await request('cbSyncWardrobe', {});
      const parts = [
        res.added && `${fmtNum(res.added)} aggiunti all'armadio`,
        res.updated && `${fmtNum(res.updated)} aggiornati`,
        res.removed && `${fmtNum(res.removed)} tolti (venduti o chiusi)`,
        res.imported && `${fmtNum(res.imported)} portati in DuoFind`,
        res.linked && `${fmtNum(res.linked)} coppie confermate`,
      ].filter(Boolean);
      toast(parts.length ? `Armadio: ${parts.join(', ')}` : 'Armadio già allineato', 'ok', 6000);
      if (res.imported || res.linked) await ctx.refresh();
      draw({ ...res, at: new Date().toISOString() });
    }));
  };
  draw(await repo.getMeta('wardrobeLink').catch(() => null));
}
