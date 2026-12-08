// Aggiornamenti di DuoFind: avviso nella Home, riquadro nelle Impostazioni.
// Il controllo lo fa il service worker (release di GitHub). Con
// l'aggiornamento con un tasto attivo, «Installa aggiornamento» scarica la versione
// nuova, la installa nella stessa cartella e riavvia DuoFind: i dati restano
// perché cartella e ID dell'estensione non cambiano.

import { esc, ICONS, guard, toast, openModal, closeModal, modalHead, fmtDateTime } from '../lib/dom.js';
import { state } from '../services/state.js';
import { request, inExtension } from '../services/extension-client.js';

const ACTIVATE_CMD = 'Attiva aggiornamenti con un tasto.cmd';
const HOST_PROBLEMS = new Set(['missing', 'forbidden', 'broken']);
let busy = false;

/** Legge lo stato degli aggiornamenti dal service worker (solo nell'estensione). */
export async function loadUpdateState() {
  if (!inExtension) { state.update = null; return null; }
  try { state.update = await request('updateState', {}); } catch { state.update = null; }
  return state.update;
}

/** Dopo il riavvio dovuto a un aggiornamento: un avviso breve (il riquadro nella Home resta finché non lo chiudi). */
export function announceUpdate() {
  const j = state.update?.justUpdated;
  // Solo alla riapertura subito dopo il riavvio, non ogni volta che apri DuoFind.
  if (j && Date.now() - Date.parse(j.at) < 2 * 60 * 1000) toast(`DuoFind aggiornato alla versione ${j.to}`, 'ok', 5000);
}

const releaseUrl = (u, version) => (u?.repo ? `https://github.com/${u.repo}/releases/tag/v${version}` : '');

/** Novità della versione appena installata (dalla release di GitHub). */
function openWhatsNew() {
  const u = state.update || {};
  const j = u.justUpdated || {};
  const notes = u.info && u.info.version === j.to ? u.info.notes : '';
  const url = releaseUrl(u, j.to);
  openModal(`${modalHead(`Novità di DuoFind ${esc(j.to || u.current)}`)}
    <div class="modal-body">${notes
    ? `<pre class="small" style="white-space:pre-wrap;margin:0">${esc(notes)}</pre>`
    : '<p class="small muted">Le novità sono sulla pagina della release.</p>'}</div>
    <div class="modal-foot">${url ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ICONS.link}Pagina della release</a>` : ''}<button class="btn primary" data-close>Chiudi</button></div>`);
}

function notesHtml(u) {
  return u.info?.notes
    ? `<details class="more" style="margin-top:10px"><summary>Novità della versione ${esc(u.info.version)}</summary><pre class="small" style="white-space:pre-wrap;margin:8px 0 0">${esc(u.info.notes)}</pre></details>`
    : '';
}

const dataNote = '<p class="small muted" style="margin:10px 0 0">Annunci, coppie, coda Vinted e armadio di CronoBridge restano: sono salvati nel browser e l\'estensione mantiene lo stesso indirizzo perché la cartella non cambia. Non rimuovere l\'estensione e non caricarla da un\'altra cartella.</p>';

/** Spiegazione: attivare l'aggiornamento con un tasto (una volta sola) o aggiornare a mano. */
export function openUpdateHelp(problem = '') {
  const u = state.update || {};
  const m = openModal(`${modalHead(u.info?.newer ? `DuoFind ${esc(u.info.version)} è disponibile` : 'Aggiornare DuoFind')}
    <div class="modal-body">
      ${problem ? `<div class="banner warn" style="margin-bottom:12px">${ICONS.alert}<div class="grow">${esc(problem)}</div></div>` : ''}
      <h3 style="margin:0 0 6px">Aggiornamento con un tasto (da attivare una volta)</h3>
      <ol class="small" style="padding-left:18px;margin:0">
        <li>Apri la cartella dove hai estratto DuoFind (quella con <code>manifest.json</code>).</li>
        <li>Fai doppio clic su <b>${ACTIVATE_CMD}</b>. Registra per il tuo utente Windows un piccolo programma che solo DuoFind può usare, per scaricare la release da GitHub e copiarla in quella cartella.</li>
        <li>Torna qui e premi <b>Installa aggiornamento</b>: da quel momento fa tutto da solo, riavvio compreso.</li>
      </ol>
      <p class="small muted" style="margin:6px 0 0">ID di questa estensione: <code>${esc(u.extensionId || '?')}</code> (lo script lo calcola dalla cartella e lo mostra: devono coincidere).</p>
      <details class="more" style="margin-top:10px"><summary>Aggiornare a mano</summary>
        <ol class="small" style="padding-left:18px;margin:8px 0 0">
          <li>Doppio clic su <b>Aggiorna DuoFind.cmd</b> nella cartella di DuoFind (oppure estrai lo zip${u.info?.assetUrl ? ` <a href="${esc(u.info.assetUrl)}" target="_blank" rel="noopener noreferrer">${esc(u.info.assetName)}</a>` : ''} <b>sopra</b> la cartella, sostituendo i file).</li>
          <li>Torna qui e premi <b>Riavvia</b>.</li>
        </ol>
      </details>
      ${dataNote}
      ${notesHtml(u)}
    </div>
    <div class="modal-foot">${u.info?.pageUrl ? `<a class="btn" href="${esc(u.info.pageUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.link}Pagina della release</a>` : ''}
      <button class="btn" data-close>Chiudi</button>
      <button class="btn" id="upd-restart">${ICONS.undo}Riavvia</button>
      <button class="btn primary" id="upd-run">${ICONS.download}Installa aggiornamento</button></div>`);
  m.querySelector('#upd-restart').addEventListener('click', () => guard(async () => {
    await loadUpdateState();
    if (!state.update?.restartNeeded) { toast('I file nella cartella sono ancora quelli della versione in uso', 'err', 7000); return; }
    await restart();
  }));
  m.querySelector('#upd-run').addEventListener('click', () => { closeModal(); runUpdate(); });
}

async function restart() {
  toast('Riavvio DuoFind…');
  await request('reloadExtension', {});
  // Col riavvio le pagine di DuoFind si chiudono e il service worker la riapre;
  // se questa resta aperta, si ricarica.
  setTimeout(() => location.reload(), 4000);
}

/** «Installa aggiornamento»: scarica, installa nella stessa cartella, riavvia. */
export async function runUpdate() {
  if (busy) return;
  busy = true;
  const to = state.update?.info?.newer ? state.update.info.version : '';
  openModal(`${modalHead(to ? `Aggiornamento a DuoFind ${esc(to)}` : 'Aggiornamento di DuoFind')}
    <div class="modal-body"><p id="upd-step">Scarico la versione nuova da GitHub e la installo nella cartella di DuoFind…</p>
      <div class="progress indet"><span></span></div>
      <p class="small muted" style="margin:10px 0 0">Ci vuole meno di un minuto. Alla fine DuoFind si riavvia e si riapre da solo; i tuoi dati restano.</p></div>`);
  try {
    const r = await request('installUpdate', {});
    if (r.restarting) {
      const step = document.querySelector('#upd-step');
      if (step) step.innerHTML = `<b>Fatto: DuoFind ${esc(r.to)} è installato.</b> Riavvio…`;
      setTimeout(() => location.reload(), 5000);
      return;
    }
    closeModal();
    toast(r.message || 'Hai già l\'ultima versione', 'ok', 6000);
    await loadUpdateState();
  } catch (e) {
    closeModal();
    await loadUpdateState();
    if (HOST_PROBLEMS.has(state.update?.oneClick?.code)) openUpdateHelp(state.update.oneClick.message);
    else toast(e.message || 'Aggiornamento non riuscito', 'err', 9000);
  } finally {
    busy = false;
  }
}

/** Avviso per la Home: versione nuova su GitHub, o file nuovi già nella cartella. */
export function updateBanner() {
  const u = state.update;
  if (!u) return '';
  if (u.restartNeeded) {
    return `<div class="banner info" data-update-banner>${ICONS.info}<div class="grow"><b>DuoFind ${esc(u.disk)} è nella cartella.</b> Riavvia per usarla: i dati restano.</div><button class="btn primary sm" data-upd-restart>Riavvia</button></div>`;
  }
  if (u.justUpdated) {
    const j = u.justUpdated;
    return `<div class="banner ok" data-update-banner>${ICONS.check}<div class="grow"><b>DuoFind aggiornato alla versione ${esc(j.to)}</b>${j.from ? ` (dalla ${esc(j.from)})` : ''}. I tuoi dati sono al loro posto.</div>
      <button class="btn sm" data-upd-notes>Novità</button><button class="icon-btn" data-upd-dismiss title="Chiudi" aria-label="Chiudi l'avviso">${ICONS.x}</button></div>`;
  }
  if (u.info?.newer) {
    return `<div class="banner info" data-update-banner>${ICONS.info}<div class="grow"><b>Nuova versione: DuoFind ${esc(u.info.version)}</b> (hai la ${esc(u.current)}). Si aggiorna senza perdere i dati.</div>
      <button class="btn ghost sm" data-upd-help>Novità</button><button class="btn primary sm" data-upd-run>${ICONS.download}Installa ${esc(u.info.version)}</button></div>`;
  }
  return '';
}

export function wireUpdateBanner(root) {
  root.querySelector('[data-upd-help]')?.addEventListener('click', () => openUpdateHelp());
  root.querySelector('[data-upd-run]')?.addEventListener('click', () => runUpdate());
  root.querySelector('[data-upd-restart]')?.addEventListener('click', () => guard(restart));
  root.querySelector('[data-upd-notes]')?.addEventListener('click', openWhatsNew);
  root.querySelector('[data-upd-dismiss]')?.addEventListener('click', (e) => {
    e.currentTarget.closest('[data-update-banner]')?.remove();
    if (state.update) state.update.justUpdated = null;
    request('updateSeen', {}).catch(() => {});
  });
}

/** Riquadro «Aggiornamenti» delle Impostazioni. */
export function updatePanelHtml() {
  if (!inExtension) return '';
  return `<section class="panel" id="upd-panel"><div class="panel-head"><div><h2>Aggiornamenti</h2>
      <p class="muted small">Controllo le nuove versioni pubblicate come «release» su GitHub, al massimo due volte al giorno. L'aggiornamento avviene nella stessa cartella: i dati restano.</p></div></div>
      <div id="upd-body"><p class="muted small">Lettura…</p></div></section>`;
}

function oneClickLine(u) {
  const h = u.oneClick;
  if (!h) return '<span class="muted">Aggiornamento con un tasto: controllo…</span>';
  if (h.ok) return `${ICONS.check} Aggiornamento con un tasto <b>attivo</b>.`;
  if (h.code === 'missing') return `Aggiornamento con un tasto <b>non attivo</b>: <a href="#" data-upd-howto>come attivarlo</a> (una volta sola).`;
  return `<span style="color:var(--critical-text)">${ICONS.alert}${esc(h.message)}</span> <a href="#" data-upd-howto>Aiuto</a>`;
}

export async function wireUpdatePanel(root) {
  const box = root.querySelector('#upd-body');
  if (!box) return;
  const draw = () => {
    const u = state.update;
    if (!u) { box.innerHTML = '<p class="small">Stato degli aggiornamenti non disponibile.</p>'; return; }
    let line;
    if (u.restartNeeded) line = `<b>La versione ${esc(u.disk)} è già nella cartella</b>: premi Riavvia.`;
    else if (u.info?.newer) line = `<b>Disponibile la versione ${esc(u.info.version)}</b> (hai la ${esc(u.current)}).`;
    else if (u.info) line = `Hai l'ultima versione (${esc(u.current)}).`;
    else line = `Versione installata: ${esc(u.current)}.`;
    box.innerHTML = `
      <p class="small" style="margin-top:0">${line}${u.checkedAt ? ` <span class="muted">Ultimo controllo: ${esc(fmtDateTime(u.checkedAt))}.</span>` : ''}</p>
      ${u.lastError ? `<p class="small" style="color:var(--critical-text)">${ICONS.alert}${esc(u.lastError)}</p>` : ''}
      <p class="small" id="upd-oneclick">${oneClickLine(u)}</p>
      <label class="field">Repository GitHub (proprietario/nome)
        <input type="text" id="upd-repo" value="${esc(u.repo || '')}" placeholder="es. mario/duofind" autocomplete="off" spellcheck="false">
        <span class="muted tiny">${u.repoFromFile ? 'Preso da update.json nella cartella dell\'estensione.' : 'Il repository deve essere pubblico; ogni release deve avere allegato lo zip DuoFind-estensione-&lt;versione&gt;.zip.'}</span></label>
      <div class="toolbar" style="margin:10px 0 0">
        ${u.restartNeeded ? `<button class="btn primary" id="upd-restart-now">${ICONS.undo}Riavvia</button>` : `<button class="btn ${u.info?.newer ? 'primary' : ''}" id="upd-run-now" ${u.info?.newer ? '' : 'disabled'}>${ICONS.download}Installa aggiornamento</button>`}
        <button class="btn" id="upd-check" ${u.repo ? '' : 'disabled'}>${ICONS.play}Controlla ora</button>
        <button class="btn" id="upd-save">${ICONS.check}Salva repository</button>
        <button class="btn ghost" id="upd-how">${ICONS.info}Aiuto</button>
      </div>`;
    box.querySelector('#upd-save').addEventListener('click', () => guard(async () => {
      state.update = await request('setUpdateRepo', { repo: box.querySelector('#upd-repo').value.trim() });
      toast(state.update.lastError ? `Repository salvato. ${state.update.lastError}` : 'Repository salvato', state.update.lastError ? 'err' : 'ok', 6000);
      draw();
    }));
    box.querySelector('#upd-check').addEventListener('click', () => guard(async () => {
      state.update = await request('checkUpdate', {});
      toast(state.update.lastError || (state.update.info?.newer ? `Disponibile la versione ${state.update.info.version}` : 'Hai l\'ultima versione'), state.update.lastError ? 'err' : 'ok', 6000);
      draw();
    }));
    box.querySelector('#upd-run-now')?.addEventListener('click', () => runUpdate().then(draw));
    box.querySelector('#upd-restart-now')?.addEventListener('click', () => guard(restart));
    box.querySelector('#upd-how').addEventListener('click', () => openUpdateHelp());
    box.querySelectorAll('[data-upd-howto]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); openUpdateHelp(state.update?.oneClick?.ok ? '' : state.update?.oneClick?.message || ''); }));
  };
  await loadUpdateState();
  draw();
  // Il programma di aggiornamento è registrato? (avvia un attimo il programma, se c'è)
  try { await request('updaterPing', {}); } catch { /* lo stato lo dice */ }
  await loadUpdateState();
  if (box.isConnected) draw();
}
