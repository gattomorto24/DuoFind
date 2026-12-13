// «Pilota automatico»: le scelte prima di partire e lo stato del giro. Il
// lavoro lo fa CronoBridge nella scheda di Vinted (cronobridge/autopilot.js).

import { esc, ICONS, toast, guard, openModal, modalHead, closeModal, fmtNum } from '../lib/dom.js';
import { state } from '../services/state.js';
import { request } from '../services/extension-client.js';
import { isClosed, KEY_PREFIX } from '../services/vinted-package.js';
import '../../../cronobridge/autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;
const OPTIONS_KEY = 'duofind.autopilot.v2';
const MODE_LABELS = {
  check: ['Prova', 'Compila e controlla ogni annuncio, senza pubblicare nulla'],
  draft: ['Salva bozze', 'Salva su Vinted senza mettere in vendita (se il tuo account ha le bozze)'],
  publish: ['Pubblica', 'Mette in vendita davvero, uno dopo l\'altro'],
};
const DONE_LABELS = { check: 'provati', draft: 'in bozza', publish: 'pubblicati' };

const savedOptions = () => {
  try { return core.normalizeOptions(JSON.parse(localStorage.getItem(OPTIONS_KEY) || '{}')); } catch { return core.normalizeOptions(); }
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

const select = (id, values, chosen, label) => `<label class="ap-field"><span>${label}</span>
  <select id="${id}">${values.map(([v, t]) => `<option value="${esc(String(v))}" ${String(v) === String(chosen) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;

export async function openAutopilot(ctx) {
  if (!state.extension.available) { toast('Serve l\'estensione DuoFind attiva in questo browser', 'err'); return; }
  const o = savedOptions();
  const m = openModal(`${modalHead(`${ICONS.sparkle} Pilota automatico`)}
    <div class="modal-body pkg">
      <p class="pkg-lead">Apro Vinted e lavoro la coda, un annuncio dopo l'altro.</p>
      <div class="ap-modes" role="radiogroup" aria-label="Cosa fare">
        ${Object.entries(MODE_LABELS).map(([mode, [title, sub]]) => `<label class="check"><input type="radio" name="ap-mode" value="${mode}" ${o.mode === mode ? 'checked' : ''}> <span><b>${title}</b><small class="muted"> ${sub}</small></span></label>`).join('')}
      </div>
      <div class="ap-fields">
        ${select('ap-limit', core.LIMITS.map((n) => [n, `${n}`]), o.limit, 'Quanti annunci')}
        ${select('ap-pause', core.PAUSES.map((n) => [n, n < 120 ? `${n} secondi` : `${n / 60} minuti`]), o.pauseSec, 'Pausa fra uno e l\'altro')}
        ${select('ap-parcel', core.PARCELS.map((p) => [p, p]), o.parcel, 'Dimensione del pacco')}
        ${select('ap-condition', [['', 'Salta l\'annuncio'], ...core.CONDITIONS.map((c) => [c, c])], o.defaultCondition, 'Se eBay non dice la condizione')}
      </div>
      <p class="tiny muted">Salto gli annunci senza foto, descrizione, prezzo, condizione o una categoria sicura. Mi fermo davanti a una verifica anti-robot, se non sei collegato o se non capisco se un annuncio è stato pubblicato. Al massimo ${core.DAILY_CAP} al giorno.</p>
      <p class="tiny"><b>Attenzione:</b> le regole di Vinted non permettono di pubblicare con strumenti automatici. Vinted può limitare o chiudere l'account: il rischio è tuo. La «Prova» non pubblica nulla.</p>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="ap-go">${ICONS.send}Avvia</button></div>`);
  const go = m.querySelector('#ap-go');
  go.addEventListener('click', () => {
    go.disabled = true;
    const options = core.normalizeOptions({
      mode: m.querySelector('input[name="ap-mode"]:checked')?.value,
      limit: m.querySelector('#ap-limit').value,
      pauseSec: m.querySelector('#ap-pause').value,
      parcel: m.querySelector('#ap-parcel').value,
      defaultCondition: m.querySelector('#ap-condition').value,
    });
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
    guard(async () => {
      const queue = await request('cbQueue', {}, 8000);
      const exclude = excludedKeys(queue.keys, state.byId, state.view);
      await request('cbAutoStart', { options, exclude }, 20000);
      closeModal();
      toast(`Pilota avviato${exclude.length ? `: ${fmtNum(exclude.length)} già su Vinted o non più in vendita li lascio stare` : ''}`, 'ok', 6000);
      await ctx?.refresh?.();
    }).finally(() => { go.disabled = false; });
  });
}

function statusHtml(s) {
  const failed = s.failed || [];
  if (!s.runId && !failed.length) return '';
  const head = s.running
    ? `<b>Pilota al lavoro</b>: ${fmtNum(s.done || 0)} di ${fmtNum(s.limit || 0)} ${DONE_LABELS[s.mode] || ''}`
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
