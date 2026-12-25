// Duo AI («Pilota automatico»): le impostazioni prima di partire e lo stato
// del giro. Il modulo delle impostazioni è lo stesso di CronoBridge
// (cronobridge/duo-ai-form.js); il lavoro lo fa CronoBridge nella scheda di
// Vinted (cronobridge/autopilot.js).

import { esc, ICONS, toast, guard, openModal, modalHead, closeModal, fmtNum } from '../lib/dom.js';
import { state, loadState } from '../services/state.js';
import { request } from '../services/extension-client.js';
import { isClosed, KEY_PREFIX } from '../services/vinted-package.js';
import { SOURCE_CATEGORIES, prepareVintedBatch } from '../services/vinted-batch.js';
import { statusCheckRunning } from '../services/status-check.js';
import { updateRunning } from '../services/auto-update.js';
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
 * Vinted (o forse lo è), l'utente l'ha escluso, oppure non è più in vendita su eBay.
 */
export function excludedKeys(queueKeys, listingsById, view) {
  return Object.entries(queueKeys || {})
    .filter(([key, status]) => status === 'pending' && key.startsWith(KEY_PREFIX))
    .map(([key]) => key)
    .filter((key) => {
      const id = key.slice(KEY_PREFIX.length);
      const listing = listingsById?.get(id);
      return view?.matchOf?.has(id) || view?.reviewOf?.has(id) || !!listing?.vintedExcluded || (listing && isClosed(listing));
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
  let starting = false;
  const ctl = { stopped: false };
  let check = null;
  const m = openModal(`${modalHead(`${ICONS.sparkle} Duo AI · Pilota automatico`)}
    <div class="modal-body pkg">
      <p class="pkg-lead">${ctx?.queueOnly ? `Annunci pronti nella coda Vinted: ${fmtNum(ctx.limit)}. Scegli quanti lavorarne.` : 'Scegli gli annunci da lavorare e quanti prepararne. Uso gli annunci Vinted già salvati per evitare duplicati.'}</p>
      <div id="duoai-form"></div>
      <p class="tiny muted">Salto gli annunci senza foto, descrizione, prezzo o condizione, e gli alcolici (su Vinted non hanno una categoria). Mi fermo davanti a una verifica anti-robot, se non sei collegato o se non capisco se un annuncio è stato pubblicato.</p>
      <p class="tiny"><b>Attenzione:</b> le regole di Vinted non permettono di pubblicare con strumenti automatici. Vinted può limitare o chiudere l'account: il rischio è tuo. La «Prova» non pubblica nulla.</p>
    </div>
    <div class="modal-foot ap-modal-foot"><p class="tiny" id="ap-progress" role="status" aria-live="polite"></p><button class="btn" data-close>Annulla</button><button class="btn primary" id="ap-go">${ICONS.send}<span data-ap-label>Avvia</span></button></div>`, {
      wide: true, onClose: () => { ctl.stopped = true; check?.stop(); if (starting) request('cbAutoStop', {}).catch(() => {}); }
    });
  const categories = saved.catalog?.length ? saved.catalog : (globalThis.evaRuleCategoryPaths?.() || []);
  let timer = 0;
  const limit = ctx?.queueOnly ? Math.min(ctx.limit, core.normalizeOptions(saved.options).limit) : ctx?.limit;
  const form = globalThis.DuoAiForm.render(m.querySelector('#duoai-form'), {
    options: limit ? { ...saved.options, limit } : saved.options, crono: saved.crono, categories,
    sourceCategories: ctx?.queueOnly ? [] : SOURCE_CATEGORIES,
    source: { kind: ctx?.keys ? 'queue' : 'ebay', scoped: !!ctx?.keys },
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
    if (!form.checkLimit()) return;
    clearTimeout(timer);
    go.disabled = true;
    starting = true;
    label.textContent = 'Avvio Duo AI…';
    const options = form.read();
    localStorage.removeItem(OPTIONS_KEY);
    guard(async () => {
      try {
        if (!m.isConnected) return;
        const optionError = core.descriptionError(options) || core.isbnError(options);
        if (optionError) throw new Error(optionError);
        let onlyKeys = ctx?.keys || null;
        const source = form.readSource();
        const progress = (p) => { if (m.isConnected) m.querySelector('#ap-progress').textContent = p.phase; };
        if (source?.kind === 'ebay') {
          if (source.custom && !/^\d{1,10}$/.test(source.category.id)) throw new Error('Inserisci l’ID numerico della categoria eBay.');
          if (statusCheckRunning() || updateRunning()) throw new Error('Una lettura degli annunci è già in corso: attendi che finisca.');
          const prepare = () => prepareVintedBatch({
            settings: state.settings, category: source.category, scanAll: source.scanAll, limit: options.limit, ctl,
            readIsbn: !options.forceIsbn,
            onProgress: progress, setCheck: (c) => { check = c; },
          });
          const batch = navigator.locks?.request
            ? await navigator.locks.request('duofind-status-check', { ifAvailable: true }, async (lock) => {
              if (!lock) throw new Error('Una lettura degli annunci è già in corso in un’altra scheda.');
              return prepare();
            }) : await prepare();
          onlyKeys = batch.keys;
          if (batch.warning) toast(batch.warning, 'err', 14000);
          progress({ phase: `Lotto: ${onlyKeys.length} annunci della categoria eBay «${source.category.label}».${batch.reused ? ` ${batch.reused} già in coda, ancora da pubblicare.` : ''}` });
          await loadState();
        }
        if (ctl.stopped || !m.isConnected) return;
        progress({ phase: 'Verifico gli annunci già pubblicati…' });
        const currentQueue = await request('cbQueue', {}, 8000);
        const exclude = excludedKeys(currentQueue.keys, state.byId, state.view);
        const sourceCategoryId = source?.kind === 'ebay' ? source.category.id : ctx?.bookSource ? '267' : '';
        await request('cbAutoStart', { options, exclude, onlyKeys, sourceCategoryId }, 120000);
        starting = false;
        closeModal();
        toast(`Duo AI è partito${exclude.length ? `: ${fmtNum(exclude.length)} già su Vinted o non più in vendita li lascio stare` : ''}`, 'ok', 6000);
        await ctx?.refresh?.();
        } catch (error) {
        if (m.isConnected) m.querySelector('#ap-progress').textContent = error.message || 'Avvio non riuscito';
        throw error;
      }
    }).finally(() => { starting = false; go.disabled = false; label.textContent = globalThis.DuoAiForm.startLabel(form.read().mode); });
  });
}

function statusHtml(s) {
  if (s.preparing) return `<section class="panel ap-status"><p><b>${esc(s.preparation || 'Avvio Duo AI…')}</b></p><button class="btn sm" data-ap="stop">Ferma</button></section>`;
  const failed = s.failed || [];
  const stranded = s.paused && !s.canResume && !s.canRecover;
  const head = s.running
    ? `<b>${s.pausing ? 'Pausa richiesta' : 'Duo AI al lavoro'}</b> · ${fmtNum(s.done || 0)} di ${fmtNum(s.limit || 0)} ${DONE_LABELS[s.mode] || ''}`
    : s.runId ? `<b>${stranded ? 'Lotto da verificare' : s.paused ? 'Lotto in pausa' : 'Ultimo lotto'}</b> · ${fmtNum(s.done || 0)} di ${fmtNum(s.limit || 0)} ${DONE_LABELS[s.mode] || ''}. ${esc(stranded ? 'Nel lotto non restano annunci pronti.' : s.reason || 'Finito.')}` : '';
  const list = s.mode === 'check' && s.blocked?.length ? s.blocked : failed;
  return `<section class="panel ap-status">
    ${head ? `<p>${head}</p>` : ''}
    <p>
      ${s.running ? `<button class="btn sm" data-ap="pause"${s.pausing ? ' disabled' : ''}>Metti in pausa</button> <button class="btn sm" data-ap="stop">Ferma</button>` : ''}
      ${s.canResume ? '<button class="btn sm primary" data-ap="resume">Riprendi il lotto</button> ' : ''}
      ${s.canRecover ? '<button class="btn sm primary" data-ap="recover">Riprova i saltati e riprendi</button> ' : ''}
      <button class="btn sm" data-ap="verify"${s.running ? ' disabled' : ''}>Verifica pubblicati</button>
      ${!s.running && !s.canRecover && s.retryable ? '<button class="btn sm" data-ap="retry">Rimetti in coda i saltati</button>' : ''}
    </p>
    ${globalThis.DuoAiForm.publicationReviewHtml(s.review)}
    ${list.length ? `<h3>Da sistemare (${fmtNum(list.length)})</h3>
      <ul class="ap-list">${list.slice(0, 30).map((f) => `<li><span>${esc(f.title)}</span><small class="muted">${esc(f.reason)}</small></li>`).join('')}</ul>` : ''}
    ${!s.running && failed.length ? '<p class="tiny muted">Gli annunci con esito incerto restano da verificare sul profilo Vinted.</p>' : ''}
  </section>`;
}

/** Riquadro di stato nella pagina Vinted; si aggiorna finché il giro lavora. */
export function wireAutopilotStatus(el) {
  if (!el) return;
  let last = null;
  let timer = 0;
  let actionPending = false;
  const actions = { stop: 'cbAutoStop', pause: 'cbAutoPause', resume: 'cbAutoResume', recover: 'cbAutoResume', verify: 'cbAutoVerify', retry: 'cbAutoRetry' };
  el.addEventListener('click', event => {
    const button = event.target.closest('[data-ap]');
    const type = actions[button?.dataset.ap];
    if (!type || (actionPending && type !== 'cbAutoStop')) return;
    if (type !== 'cbAutoStop') actionPending = true;
    button.disabled = true;
    const payload = button.dataset.ap === 'recover' ? { retryFailed: true } : {};
    guard(async () => { await request(type, payload, 120000); }).finally(() => {
      if (type !== 'cbAutoStop') actionPending = false;
      button.disabled = false;
      draw();
    });
  });
  const draw = async () => {
    clearTimeout(timer);
    let s;
    try { s = await request('cbAutoState', {}, 8000); }
    catch { if (el.isConnected) timer = setTimeout(draw, 5000); return; }
    if (!el.isConnected) return;
    const html = statusHtml(s);
    if (html !== last) {
      el.innerHTML = last = html;
    }
    timer = setTimeout(() => { if (el.isConnected) draw(); }, s.running || actionPending ? 2500 : 5000);
  };
  draw();
}
