// Duo AI («Pilota automatico»): le impostazioni prima di partire e lo stato
// del giro. Il modulo delle impostazioni è lo stesso di CronoBridge
// (cronobridge/duo-ai-form.js); il lavoro lo fa CronoBridge nella scheda di
// Vinted (cronobridge/autopilot.js).

import { esc, ICONS, toast, guard, openModal, modalHead, closeModal, fmtNum } from '../lib/dom.js';
import { state } from '../services/state.js';
import { request } from '../services/extension-client.js';
import { isClosed, KEY_PREFIX } from '../services/vinted-package.js';
import '../../../cronobridge/vinted-catalog.js';
import '../../../cronobridge/vocabolario/moda.js';
import '../../../cronobridge/vocabolario/casa.js';
import '../../../cronobridge/vocabolario/elettronica.js';
import '../../../cronobridge/vocabolario/hobby.js';
import '../../../cronobridge/vocabolario/sport.js';
import '../../../cronobridge/vocabolario/bambini.js';
import '../../../cronobridge/duo-ai-categorie.js';
import '../../../cronobridge/autopilot-core.js';
import '../../../cronobridge/duo-ai-form.js';
import '../../../cronobridge/category-rules.js';

const core = globalThis.CronoBridgeAutopilotCore;
const OPTIONS_KEY = 'duofind.autopilot.v2';
const DONE_LABELS = { check: 'provati', draft: 'in bozza', publish: 'pubblicati' };

// Le impostazioni di prima della 2.2 stavano solo in questa pagina.
const legacyOptions = () => {
  try { return JSON.parse(localStorage.getItem(OPTIONS_KEY) || 'null'); } catch { return null; }
};

/**
 * Chiavi della coda da non pubblicare: DuoFind sa che l'annuncio è già su
 * Vinted (o forse lo è), oppure non è più in vendita su eBay.
 */
export function excludedKeys(queueKeys, listingsById, view) {
  return Object.entries(queueKeys || {})
    .filter(([key, status]) => status === 'pending' && key.startsWith(KEY_PREFIX))
    .map(([key]) => key)
    .filter((key) => {
      const id = key.slice(KEY_PREFIX.length);
      const listing = listingsById?.get(id);
      return view?.matchOf?.has(id) || view?.reviewOf?.has(id) || (listing && isClosed(listing));
    });
}

function loadStyle() {
  if (document.getElementById('duoai-css')) return;
  const link = document.createElement('link');
  link.id = 'duoai-css';
  link.rel = 'stylesheet';
  link.href = new URL('../../../cronobridge/duo-ai.css', import.meta.url).href;
  document.head.append(link);
}

export async function openAutopilot(ctx) {
  if (!state.extension.available) { toast('Serve l\'estensione DuoFind attiva in questo browser', 'err'); return; }
  loadStyle();
  let saved = { options: {}, crono: {}, catalog: [] };
  try { saved = await request('cbAutoOptions', {}, 8000); } catch { /* valori consigliati */ }
  const legacy = legacyOptions();
  // Chi aveva già scelto qui modalità, pacco e condizione li ritrova.
  if (legacy && !saved.stored) saved.options = legacy;
  const m = openModal(`${modalHead(`${ICONS.sparkle} Duo AI · Pilota automatico`)}
    <div class="modal-body pkg">
      <p class="pkg-lead">Apro Vinted e lavoro la coda, un annuncio dopo l'altro: compilo, controllo e (se vuoi) pubblico. Le stesse impostazioni le trovi in CronoBridge.</p>
      <div id="duoai-form"></div>
      <p class="tiny muted">Salto gli annunci senza foto, descrizione, prezzo o condizione, e gli alcolici (su Vinted non hanno una categoria). Mi fermo davanti a una verifica anti-robot, se non sei collegato o se non capisco se un annuncio è stato pubblicato.</p>
      <p class="tiny"><b>Attenzione:</b> le regole di Vinted non permettono di pubblicare con strumenti automatici. Vinted può limitare o chiudere l'account: il rischio è tuo. La «Prova» non pubblica nulla.</p>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="ap-go">${ICONS.send}<span data-ap-label>Avvia</span></button></div>`, { wide: true });
  const categories = saved.catalog?.length ? saved.catalog : (globalThis.evaRuleCategoryPaths?.() || []);
  let timer = 0;
  const form = globalThis.DuoAiForm.render(m.querySelector('#duoai-form'), {
    options: saved.options, crono: saved.crono, categories,
    // Si salvano subito: valgono anche per CronoBridge.
    onChange: (options) => {
      clearTimeout(timer); timer = setTimeout(() => request('cbAutoOptions', { options }).catch(() => {}), 400);
      label.textContent = globalThis.DuoAiForm.startLabel(options.mode);
    },
  });
  const go = m.querySelector('#ap-go');
  // Il tasto dice se pubblicherà davvero: su un computer nuovo si parte da «Prova».
  const label = go.querySelector('[data-ap-label]');
  label.textContent = globalThis.DuoAiForm.startLabel(form.read().mode);
  go.addEventListener('click', () => {
    go.disabled = true;
    const options = form.read();
    localStorage.removeItem(OPTIONS_KEY);
    guard(async () => {
      const queue = await request('cbQueue', {}, 8000);
      const exclude = excludedKeys(queue.keys, state.byId, state.view);
      await request('cbAutoStart', { options, exclude }, 20000);
      closeModal();
      toast(`Duo AI è partito${exclude.length ? `: ${fmtNum(exclude.length)} già su Vinted o non più in vendita li lascio stare` : ''}`, 'ok', 6000);
      await ctx?.refresh?.();
    }).finally(() => { go.disabled = false; });
  });
}

function statusHtml(s) {
  const failed = s.failed || [];
  if (!s.runId && !failed.length) return '';
  const head = s.running
    ? `<b>Duo AI al lavoro</b>: ${fmtNum(s.done || 0)} di ${fmtNum(s.limit || 0)} ${DONE_LABELS[s.mode] || ''}`
    : s.runId ? `<b>Ultimo giro</b>: ${fmtNum(s.done || 0)} ${DONE_LABELS[s.mode] || ''}. ${esc(s.reason || 'Finito.')}` : '';
  const list = s.mode === 'check' && s.blocked?.length ? s.blocked : failed;
  return `<section class="panel ap-status">
    ${head ? `<p>${head}</p>` : ''}
    ${s.running ? `<p><button class="btn sm" data-ap="stop">Ferma</button></p>` : ''}
    ${list.length ? `<h3>Da sistemare (${fmtNum(list.length)})</h3>
      <ul class="ap-list">${list.slice(0, 30).map((f) => `<li><span>${esc(f.title)}</span><small class="muted">${esc(f.reason)}</small></li>`).join('')}</ul>` : ''}
    ${!s.running && failed.length ? `<p><button class="btn sm ghost" data-ap="retry">Riprova i saltati</button> <span class="tiny muted">Prima controlla sul profilo Vinted quelli con esito incerto.</span></p>` : ''}
  </section>`;
}

/** Riquadro di stato nella pagina Vinted; si aggiorna finché il giro lavora. */
export function wireAutopilotStatus(el, ctx) {
  if (!el) return;
  let last = null;
  const draw = async () => {
    let s;
    try { s = await request('cbAutoState', {}, 8000); } catch { return; }
    if (!el.isConnected) return;
    const html = statusHtml(s);
    if (html !== last) {
      el.innerHTML = last = html;
      el.querySelector('[data-ap="stop"]')?.addEventListener('click', () => guard(async () => { await request('cbAutoStop', {}); await draw(); }));
      el.querySelector('[data-ap="retry"]')?.addEventListener('click', () => guard(async () => { await request('cbAutoRetry', {}); await draw(); }));
    }
    if (s.running) setTimeout(() => { if (el.isConnected) draw(); }, 3000);
  };
  draw();
}
