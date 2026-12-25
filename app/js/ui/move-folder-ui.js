// Trasloco di DuoFind in una cartella normale (services/move-folder.js).
//
// Copia vecchia (dentro AppData, dove il browser non lascia scrivere):
// «Sposta DuoFind» copia DuoFind e i dati nella cartella scelta, poi spiega
// come caricarla. Da quel momento la copia vecchia non legge più i profili da
// sola, così le due copie non divergono.
// Copia nuova: all'avvio trova i file del trasloco nella propria cartella e
// propone «Porta qui i miei dati»; dopo il riavvio chiede di disattivare la
// copia vecchia e di indicare la cartella (aggiornamenti con un tasto e
// pulizia dei file del trasloco).

import { esc, ICONS, guard, toast, openModal, closeModal, modalHead, fmtNum, fmtDateTime, relTime, confirmDialog } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { request, inExtension } from '../services/extension-client.js';
import { canPickFolder } from '../services/self-update.js';
import {
  moveTarget, moveTo, NoFileList, readMoveIndex, importData, moveTotals, removeMoveFiles, MOVED_KEY, IMPORTING_KEY, GUIDE_FILE,
} from '../services/move-folder.js';
import { backgroundRunning, stopBackground } from './status-runner.js';
import { statusCheckRunning } from '../services/status-check.js';
import { updateRunning } from '../services/auto-update.js';
import { isRunning } from '../services/analysis.js';
import { chooseFolder } from './update-ui.js';

const move = { moved: null, incoming: null, done: null };
let hooks = { refresh: async () => {} };
let busy = false;

export function setMoveHooks(h) { hooks = { ...hooks, ...h }; }

const manifest = () => chrome.runtime.getManifest();
const extPage = () => (/\bEdg\//.test(navigator.userAgent) ? 'edge://extensions' : 'chrome://extensions');
const fmtBytes = (n) => (n >= 1e9 ? `${(n / 1e9).toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(n / 1e6)).toLocaleString('it-IT')} MB`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pageJob = () => statusCheckRunning() || updateRunning() || isRunning();

/** DuoFind sta lavorando (lettura dei profili, confronto)? Il giro in background lo dice il service worker. */
async function jobRunning() {
  if (pageJob()) return true;
  try { return !!(await request('bgState', {}))?.running; } catch { return backgroundRunning(); }
}

/** Aspetta che finisca il lavoro in corso: durante il trasloco i dati non devono cambiare. */
async function waitIdle(show, maxMs = 15 * 60 * 1000) {
  const t0 = Date.now();
  while (await jobRunning()) {
    if (Date.now() - t0 > maxMs) throw new Error('DuoFind sta ancora leggendo i profili o confrontando gli annunci: riprova fra qualche minuto.');
    show({ phase: 'Aspetto che DuoFind finisca il lavoro in corso (lettura dei profili o confronto)…' });
    // Il riquadro del lavoro in corso resta sotto questa finestra: il suo «Ferma» è qui.
    const step = document.querySelector('#mv-step');
    if (step && !document.querySelector('#mv-stop')) {
      step.insertAdjacentHTML('afterend', `<button class="btn sm" id="mv-stop" style="margin:0 0 10px">${ICONS.x}Ferma il lavoro in corso</button>`);
      document.querySelector('#mv-stop').addEventListener('click', (e) => { e.currentTarget.disabled = true; stopBackground(); });
    }
    await sleep(2000);
  }
  document.querySelector('#mv-stop')?.remove();
}

/** Stato del trasloco (solo nell'estensione). */
export async function loadMoveState() {
  if (!inExtension) return;
  try {
    const s = await chrome.storage.local.get(MOVED_KEY);
    move.moved = s[MOVED_KEY] || null;
    move.done = await repo.getMeta('trasloco');
  } catch { /* non critico */ }
}

async function openExtensionsPage(id = '') {
  const url = id ? `${extPage()}/?id=${id}` : extPage();
  try { await chrome.tabs.create({ url }); } catch { toast(`Apri ${url} in una scheda nuova`, 'err', 8000); }
}

function progressModal(title) {
  openModal(`${modalHead(esc(title))}
    <div class="modal-body"><p id="mv-step">Preparo…</p>
      <div class="progress indet" id="mv-bar"><span></span></div>
      <p class="small muted" style="margin:10px 0 0">Non chiudere questa pagina: con molte foto ci vuole qualche minuto.</p></div>`);
  return ({ phase, done, total }) => {
    const step = document.querySelector('#mv-step');
    const bar = document.querySelector('#mv-bar');
    if (step && phase) step.textContent = total ? `${phase} ${fmtNum(Math.min(done, total))} di ${fmtNum(total)}` : phase;
    if (bar) {
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : null;
      bar.className = `progress${pct === null ? ' indet' : ''}`;
      bar.firstElementChild.style.width = `${pct ?? 0}%`;
    }
  };
}

function errorModal(title, message, extra = '') {
  openModal(`${modalHead(esc(title))}
    <div class="modal-body"><div class="banner err" style="margin:0">${ICONS.alert}<div class="grow">${esc(message)}</div></div>${extra}</div>
    <div class="modal-foot"><button class="btn primary" data-close>Chiudi</button></div>`);
}

// ---------------------------------------------------------------- Copia vecchia

async function pickMoveFolder() {
  try {
    return await window.showDirectoryPicker({ id: 'duofind-trasloco', mode: 'readwrite', startIn: 'documents' });
  } catch (e) {
    if (e?.name === 'AbortError') return null;
    if (e?.name === 'SecurityError' || e?.name === 'NotAllowedError') throw new Error('Il browser non permette di scrivere in questa cartella: scegline un\'altra, per esempio Documenti.');
    throw e;
  }
}

/** «Sposta DuoFind»: spiegazione e scelta della cartella nuova. */
export async function openMoveWizard() {
  if (!inExtension) { toast('Apri DuoFind dall\'icona dell\'estensione', 'err'); return; }
  if (!canPickFolder()) { toast('Questo browser non permette di scegliere una cartella: usa Chrome o Edge aggiornati', 'err', 8000); return; }
  let usage = 0;
  try { usage = (await navigator.storage.estimate()).usage || 0; } catch { /* stima non disponibile */ }
  const working = await jobRunning();
  const m = openModal(`${modalHead('Sposta DuoFind in una cartella normale')}
    <div class="modal-body">
      <p style="margin-top:0">Se il browser non lascia aggiornare DuoFind («la cartella contiene file di sistema»), DuoFind è in una cartella del browser dentro <code>AppData</code>. Lo copio, con tutti i tuoi dati, in una cartella che scegli tu: da lì si aggiorna con un tasto.</p>
      <p class="small"><b>Cosa copio:</b> ${fmtNum(state.listings.length)} annunci con foto e miniature, coppie, decisioni, profili collegati e impostazioni; coda, armadio, archivio delle foto e impostazioni di CronoBridge.</p>
      <ol class="small" style="padding-left:18px">
        <li>Premi <b>Scegli dove metterlo</b> e indica una cartella, per esempio <b>Documenti</b>: ci creo dentro la cartella <b>DuoFind</b>. Quando il browser chiede il permesso di modificarla, rispondi di sì.</li>
        <li>Copio DuoFind e i dati${usage ? ` (servono circa ${fmtBytes(usage)} liberi sul disco)` : ''}.</li>
        <li>Ti spiego come caricare la cartella nuova nel browser e portarci i dati: tre passi.</li>
      </ol>
      <p class="small muted" style="margin-bottom:0">Qui non cancello niente: questa copia resta com'è finché non la rimuovi tu.</p>
      ${working ? `<div class="banner info" style="margin:12px 0 0">${ICONS.info}<div class="grow">DuoFind sta leggendo i profili o confrontando gli annunci: il trasloco parte appena finisce.</div></div>` : ''}
      <div id="mv-err"></div>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="mv-pick">${ICONS.folder}Scegli dove metterlo</button></div>`);
  const err = m.querySelector('#mv-err');
  const btn = m.querySelector('#mv-pick');
  btn.addEventListener('click', async () => {
    err.innerHTML = '';
    btn.disabled = true;
    try {
      const picked = await pickMoveFolder();
      if (!picked) return;
      const target = await moveTarget(picked, manifest());
      await runMove(target);
    } catch (e) {
      if (err.isConnected) err.innerHTML = `<p class="note err" style="margin-top:10px">${ICONS.alert} ${esc(e.message || String(e))}</p>`;
      else errorModal('Trasloco non riuscito', e.message || String(e));
    } finally { btn.disabled = false; }
  });
}

/** Lo zip di DuoFind, se questa copia non può copiare i propri file. */
function askZip(reason) {
  const v = manifest().version;
  return new Promise((resolve) => {
    const m = openModal(`${modalHead('Serve lo zip di DuoFind')}
      <div class="modal-body"><p style="margin-top:0">${esc(reason)}.</p>
        <p class="small">Scegli lo zip di DuoFind ${esc(v)} (per esempio <code>DuoFind-estensione-${esc(v)}.zip</code>, scaricato dalla pagina delle release): lo estraggo io nella cartella nuova. Va bene anche una versione più nuova.</p>
        <input type="file" id="mv-zip" accept=".zip,application/zip" hidden>
      </div>
      <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="mv-zip-pick">${ICONS.upload}Scegli lo zip</button></div>`, { onClose: () => resolve(null) });
    const input = m.querySelector('#mv-zip');
    m.querySelector('#mv-zip-pick').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) return;
      resolve(f);
      closeModal();
    });
  });
}

async function runMove(target, zip = null) {
  if (busy) return;
  busy = true;
  const before = move.moved;
  const show = progressModal('Trasloco di DuoFind');
  try {
    // Da subito: niente letture automatiche dei profili mentre copio (e dopo).
    await chrome.storage.local.set({ [MOVED_KEY]: { pending: true, at: new Date().toISOString(), folder: target.label } });
    // Un giro partito prima deve finire, se no scriverebbe mentre copio.
    await waitIdle(show);
    const m = manifest();
    const index = await moveTo(target, {
      current: m, zip, extPage: extPage(), onProgress: show,
      info: { version: m.version, from: { id: chrome.runtime.id, version: m.version } },
    });
    move.moved = { at: index.createdAt, folder: target.label, version: index.version, counts: moveTotals(index), skipped: index.skipped, bytes: index.bytes };
    await chrome.storage.local.set({ [MOVED_KEY]: move.moved });
    busy = false;
    closeModal();
    openMovedSteps(true);
    hooks.refresh().catch(() => {});
  } catch (e) {
    busy = false;
    if (before) await chrome.storage.local.set({ [MOVED_KEY]: before }).catch(() => {});
    else await chrome.storage.local.remove(MOVED_KEY).catch(() => {});
    move.moved = before;
    closeModal();
    if (e instanceof NoFileList && !zip) {
      const file = await askZip(e.message);
      if (file) await runMove(target, file);
      return;
    }
    errorModal('Trasloco non riuscito', e.message || String(e), '<p class="small muted" style="margin:10px 0 0">Questa copia di DuoFind e i suoi dati non sono cambiati. Puoi riprovare.</p>');
  }
}

/** Cosa fare dopo il trasloco (copia vecchia). */
export function openMovedSteps(justDone = false) {
  const mv = move.moved;
  if (!mv || mv.pending) return;
  const c = mv.counts || {};
  const lost = Object.values(mv.skipped || {}).reduce((s, n) => s + n, 0);
  const m = openModal(`${modalHead(justDone ? 'DuoFind è nella cartella nuova' : 'Come finire il trasloco')}
    <div class="modal-body">
      ${justDone ? `<div class="banner ok" style="margin:0 0 12px">${ICONS.check}<div class="grow">Copia fatta.</div></div>` : ''}
      <p style="margin-top:0">In <b>${esc(mv.folder)}</b> ci sono DuoFind ${esc(mv.version)} e una copia dei tuoi dati: ${fmtNum(c.listings || 0)} annunci, ${fmtNum(c.images || 0)} foto e miniature, ${fmtNum(c.matches || 0)} coppie${mv.bytes ? ` (${fmtBytes(mv.bytes)} di foto)` : ''}.</p>
      ${lost ? `<p class="note warn">${ICONS.info} ${fmtNum(lost)} foto non erano leggibili e non sono state copiate: DuoFind le riscarica quando servono.</p>` : ''}
      <ol style="padding-left:18px">
        <li>Apri la pagina delle estensioni (<code>${extPage()}</code>) e attiva <b>Modalità sviluppatore</b>.</li>
        <li>Premi <b>Carica estensione non pacchettizzata</b> e scegli la cartella <b>${esc(mv.folder)}</b>.</li>
        <li>Si apre il nuovo DuoFind: premi <b>Porta qui i miei dati</b>. Poi ti dice lui come finire.</li>
      </ol>
      <p class="small muted" style="margin-bottom:0">Da ora questa copia non legge più i profili da sola, così non nascono differenze con quella nuova. I passi sono anche nel file «${esc(GUIDE_FILE)}» nella cartella nuova.</p>
    </div>
    <div class="modal-foot"><button class="btn ghost" id="mv-cancel">Annulla il trasloco</button><button class="btn" data-close>Chiudi</button><button class="btn primary" id="mv-ext">${ICONS.external}Apri la pagina delle estensioni</button></div>`);
  m.querySelector('#mv-ext').addEventListener('click', () => openExtensionsPage());
  m.querySelector('#mv-cancel').addEventListener('click', () => cancelMove());
}

async function cancelMove() {
  const ok = await confirmDialog('Annullare il trasloco?', 'Questa copia di DuoFind torna a leggere i profili da sola. La cartella nuova resta dove l\'hai messa: se non la usi puoi cancellarla.', [
    { label: 'No', value: false }, { label: 'Annulla il trasloco', value: true, kind: 'primary' },
  ]);
  if (!ok) return;
  await chrome.storage.local.remove(MOVED_KEY);
  move.moved = null;
  toast('Trasloco annullato: DuoFind torna ad aggiornarsi da solo', 'ok', 6000);
  hooks.refresh().catch(() => {});
}

// ---------------------------------------------------------------- Copia nuova

/** All'avvio: ci sono i file di un trasloco nella cartella? true se c'è qualcosa da fare. */
export async function checkIncomingMove() {
  if (!inExtension) return false;
  move.done = await repo.getMeta('trasloco').catch(() => null);
  if (move.done?.cleaned) return false;
  // Una copia già in uso non va a cercare traslochi.
  if (!move.done && state.listings.length) return false;
  let index = null;
  try { index = await readMoveIndex(); } catch (e) {
    toast(e.message, 'err', 10000);
    return false;
  }
  move.incoming = index;
  if (!index) {
    if (move.done) {
      // I file del trasloco li ha tolti l'utente.
      move.done = { ...move.done, cleaned: new Date().toISOString() };
      await repo.setMeta('trasloco', move.done).catch(() => {});
    }
    return false;
  }
  if (move.done?.createdAt === index.createdAt) {
    // Dati già portati qui: subito dopo il riavvio, gli ultimi passi.
    if (!move.done.stepsShown) {
      move.done = { ...move.done, stepsShown: true };
      await repo.setMeta('trasloco', move.done).catch(() => {});
      openFinishSteps();
    }
    return true;
  }
  if (!$modalOpen()) openImportPrompt(index);
  return true;
}

const $modalOpen = () => !!document.querySelector('#modal-root')?.innerHTML;

function openImportPrompt(index) {
  const t = moveTotals(index);
  const here = state.listings.length;
  const m = openModal(`${modalHead('Porta qui i tuoi dati')}
    <div class="modal-body">
      <p style="margin-top:0">In questa cartella ci sono i dati del DuoFind di prima${index.from?.version ? ` (versione ${esc(index.from.version)})` : ''}, copiati ${esc(fmtDateTime(index.createdAt))}:</p>
      <ul class="small" style="padding-left:18px;margin:0">
        <li><b>${fmtNum(t.listings || 0)}</b> annunci, <b>${fmtNum(t.images || 0)}</b> foto e miniature</li>
        <li><b>${fmtNum(t.matches || 0)}</b> coppie, <b>${fmtNum(t.decisions || 0)}</b> decisioni, profili collegati e impostazioni</li>
        <li>CronoBridge: coda, armadio e impostazioni${t.archive ? `, ${fmtNum(t.archive)} foto nell'archivio` : ''}</li>
      </ul>
      ${here ? `<div class="banner warn" style="margin:12px 0 0">${ICONS.alert}<div class="grow">Questo DuoFind ha già ${fmtNum(here)} annunci: verranno sostituiti da quelli del trasloco.</div></div>` : ''}
      <p class="small muted" style="margin:12px 0 0">Il DuoFind di prima non viene toccato. Alla fine questo DuoFind si riavvia.</p>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Più tardi</button><button class="btn primary" id="mv-import">${ICONS.download}Porta qui i miei dati</button></div>`);
  m.querySelector('#mv-import').addEventListener('click', () => runImport(index));
}

async function runImport(index) {
  if (busy) return;
  busy = true;
  const show = progressModal('Trasloco: porto qui i tuoi dati');
  try {
    await chrome.storage.local.set({ [IMPORTING_KEY]: { at: new Date().toISOString() } });
    // Un giro automatico partito prima non deve scrivere mentre importo.
    await waitIdle(show);
    const r = await importData(index, { onProgress: show });
    move.done = { createdAt: index.createdAt, at: new Date().toISOString(), from: index.from, version: index.version, counts: r.counts, archive: r.archive, bytes: index.bytes || 0 };
    await repo.setMeta('trasloco', move.done);
    await chrome.storage.local.remove(IMPORTING_KEY);
    show({ phase: 'Fatto. Riavvio DuoFind…', done: 1, total: 1 });
    await request('restartAfterMove', {});
    // Col riavvio questa pagina si chiude e DuoFind si riapre; se resta aperta, si ricarica.
    setTimeout(() => location.reload(), 5000);
  } catch (e) {
    busy = false;
    await chrome.storage.local.remove(IMPORTING_KEY).catch(() => {});
    closeModal();
    errorModal('Trasloco non riuscito', e.message || String(e), '<p class="small muted" style="margin:10px 0 0">Il DuoFind di prima e i suoi dati sono intatti: puoi riprovare da qui, oppure riattivare quello e rifare il trasloco.</p>');
  }
}

/** Dopo l'importazione: disattivare la copia vecchia e indicare la cartella. */
export function openFinishSteps() {
  const d = move.done;
  if (!d) return;
  const c = d.counts || {};
  const oldId = d.from?.id || '';
  const m = openModal(`${modalHead('I tuoi dati sono qui')}
    <div class="modal-body">
      <div class="banner ok" style="margin:0 0 12px">${ICONS.check}<div class="grow"><b>${fmtNum(c.listings || 0)}</b> annunci, ${fmtNum(c.images || 0)} foto e miniature e ${fmtNum(c.matches || 0)} coppie sono in questo DuoFind.</div></div>
      <p style="margin-top:0">Ultimi due passi:</p>
      <ol style="padding-left:18px">
        <li><b>Disattiva il DuoFind vecchio</b>${oldId ? ` (ID <code>${esc(oldId)}</code>)` : ''} nella pagina delle estensioni. Rimuovilo solo fra qualche giorno, quando hai visto che è tutto a posto: rimuovendolo il browser cancella i dati che contiene. Se nella cartella vecchia c'è «Annunci» (Sincronizzazione completa), spostala in quella nuova.</li>
        <li><b>Indica la cartella di questo DuoFind</b> e rispondi di sì al browser: serve per gli aggiornamenti con un tasto e per togliere i file del trasloco${d.bytes ? ` (circa ${fmtBytes(d.bytes)})` : ''}.</li>
      </ol>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Più tardi</button>
      <button class="btn" id="mv-old">${ICONS.external}Disattiva il vecchio</button>
      <button class="btn primary" id="mv-folder">${ICONS.folder}Indica la cartella</button></div>`);
  m.querySelector('#mv-old').addEventListener('click', () => openExtensionsPage(oldId));
  m.querySelector('#mv-folder').addEventListener('click', () => { closeModal(); finishFolder(); });
}

async function finishFolder() {
  const h = await chooseFolder('Ultimo passo del trasloco: indica la cartella dove hai messo questo DuoFind (quella che hai caricato nel browser).', { offerMove: false });
  if (!h) return;
  try {
    await removeMoveFiles(h);
  } catch (e) {
    toast(`Cartella indicata, ma i file del trasloco non sono stati tolti: ${e.message}`, 'err', 10000);
    return;
  }
  move.done = { ...move.done, cleaned: new Date().toISOString() };
  move.incoming = null;
  await repo.setMeta('trasloco', move.done);
  toast('Fatto: DuoFind si aggiorna con un tasto e i file del trasloco sono stati tolti', 'ok', 7000);
  hooks.refresh().catch(() => {});
}

// ---------------------------------------------------------------- Avviso nella Home

export function moveFolderBanner() {
  if (!inExtension) return '';
  const mv = move.moved;
  if (mv?.pending) {
    return `<div class="banner warn" data-move-banner>${ICONS.alert}<div class="grow"><b>Trasloco non finito</b>: la copia in «${esc(mv.folder || 'cartella nuova')}» si è interrotta. Rifallo, oppure annullalo e questa copia torna ad aggiornarsi da sola.</div>
      <button class="btn sm" data-mv-cancel>Annulla</button><button class="btn primary sm" data-mv-wizard>Rifai il trasloco</button></div>`;
  }
  if (mv) {
    return `<div class="banner warn" data-move-banner>${ICONS.info}<div class="grow"><b>Trasloco da finire</b>: DuoFind e i tuoi dati sono in «${esc(mv.folder)}» (${esc(relTime(mv.at))}). Carica quella cartella come estensione e premi «Porta qui i miei dati». Intanto questa copia non legge i profili da sola.</div>
      <button class="btn primary sm" data-mv-steps>Come finire</button></div>`;
  }
  const inc = move.incoming;
  if (inc && move.done?.createdAt === inc.createdAt && !move.done.cleaned) {
    return `<div class="banner info" data-move-banner>${ICONS.info}<div class="grow"><b>Trasloco quasi finito</b>: disattiva il DuoFind vecchio e indica la cartella di questo, così si aggiorna con un tasto e tolgo i file del trasloco.</div>
      <button class="btn primary sm" data-mv-finish>Come finire</button></div>`;
  }
  if (inc && move.done?.createdAt !== inc.createdAt) {
    return `<div class="banner info" data-move-banner>${ICONS.info}<div class="grow"><b>I dati del DuoFind di prima sono pronti</b> in questa cartella (copiati ${esc(relTime(inc.createdAt))}).</div>
      <button class="btn primary sm" data-mv-import>Porta qui i miei dati</button></div>`;
  }
  return '';
}

export function wireMoveBanner(root) {
  root.querySelector('[data-mv-steps]')?.addEventListener('click', () => openMovedSteps());
  root.querySelector('[data-mv-wizard]')?.addEventListener('click', () => guard(openMoveWizard));
  root.querySelector('[data-mv-cancel]')?.addEventListener('click', () => guard(cancelMove));
  root.querySelector('[data-mv-finish]')?.addEventListener('click', () => openFinishSteps());
  root.querySelector('[data-mv-import]')?.addEventListener('click', () => { if (move.incoming) openImportPrompt(move.incoming); });
}
