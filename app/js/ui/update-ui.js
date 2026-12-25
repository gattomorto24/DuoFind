// Aggiornamenti di DuoFind: avviso nella Home, riquadro nelle Impostazioni.
// Il controllo lo fa il service worker (release di GitHub). «Installa
// aggiornamento» scarica la versione nuova e la scrive nella cartella di
// DuoFind direttamente dal browser (self-update.js), senza programmi esterni;
// poi DuoFind si riavvia. I dati restano perché cartella e ID non cambiano.
// La prima volta l'utente indica la cartella e dà al browser il permesso di
// modificarla.

import { esc, ICONS, guard, toast, openModal, closeModal, modalHead, fmtDateTime, fmtNum } from '../lib/dom.js';
import { state } from '../services/state.js';
import { request, inExtension } from '../services/extension-client.js';
import {
  savedFolder, saveFolder, folderPermission, pickFolder, canPickFolder, checkFolder, downloadRelease, installPackage, backupFolder,
} from '../services/self-update.js';
import { openMoveWizard } from './move-folder-ui.js';
import { isModern } from './ui-mode.js';
import { menuHtml } from './menu.js';

let busy = false;
const extPage = () => (/\bEdg\//.test(navigator.userAgent) ? 'edge://extensions' : 'chrome://extensions');
const manifest = () => chrome.runtime.getManifest();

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
export function openWhatsNew() {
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

function manualSteps(u) {
  return `<ol class="small" style="padding-left:18px;margin:8px 0 0">
    <li>Scarica lo zip${u.info?.assetUrl ? ` <a href="${esc(u.info.assetUrl)}" target="_blank" rel="noopener noreferrer">${esc(u.info.assetName)}</a>` : ' della release'} ed estrailo <b>sopra</b> la cartella di DuoFind, sostituendo i file.</li>
    <li>Torna qui e premi <b>Riavvia</b>.</li></ol>`;
}

/** Come funziona l'aggiornamento (e come farlo a mano). */
export function openUpdateHelp(problem = '') {
  const u = state.update || {};
  const m = openModal(`${modalHead(u.info?.newer ? `DuoFind ${esc(u.info.version)} è disponibile` : 'Aggiornare DuoFind')}
    <div class="modal-body">
      ${problem ? `<div class="banner warn" style="margin-bottom:12px">${ICONS.alert}<div class="grow">${esc(problem)}</div></div>` : ''}
      <p class="small" style="margin-top:0">Premi <b>Installa aggiornamento</b>: DuoFind scarica la versione nuova da GitHub, controlla che sia integra, la scrive nella sua cartella e si riavvia da solo. Non serve nessun programma.</p>
      <p class="small">La prima volta ti chiede di indicare la cartella di DuoFind (quella con <code>manifest.json</code>) e il browser ti chiede il permesso di modificarla. Se il browser offre «Consenti sempre» o «a ogni visita», sceglilo: dalle volte dopo basta il tasto.</p>
      <p class="small">Se il browser dice che la cartella «contiene file di sistema», DuoFind è dentro <code>AppData</code> e lì non può aggiornarsi: usa <b>Sposta DuoFind</b> (nelle Impostazioni, riquadro Aggiornamenti) per portarlo, con tutti i dati, in una cartella normale.</p>
      <details class="more" style="margin-top:10px"><summary>Aggiornare a mano</summary>${manualSteps(u)}</details>
      ${dataNote}
      ${notesHtml(u)}
    </div>
    <div class="modal-foot">${u.info?.pageUrl ? `<a class="btn" href="${esc(u.info.pageUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.link}Pagina della release</a>` : ''}
      <button class="btn" data-close>Chiudi</button>
      <button class="btn" id="upd-restart">${ICONS.undo}Riavvia</button>
      <button class="btn primary" id="upd-run" ${u.info?.newer ? '' : 'disabled'}>${ICONS.download}Installa aggiornamento</button></div>`);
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

// ---------------------------------------------------------------- Cartella di DuoFind

// Il browser non lascia modificare le cartelle dentro AppData, dove finisce DuoFind se
// lo installi trascinando lo zip nella pagina delle estensioni: da lì si esce col trasloco.
const blockedHint = 'Se il browser dice che la cartella «contiene file di sistema», DuoFind è dentro <code>AppData</code> (succede se l\'hai installato trascinando lo zip nella pagina delle estensioni): lì il browser non permette di scrivere. Premi <b>Sposta DuoFind</b>: lo copio, con tutti i dati, in una cartella normale, da dove si aggiorna con un tasto. Oppure aggiorna a mano, estraendo lo zip in quella cartella, e premi Riavvia.';

/**
 * Una volta sola: l'utente indica la cartella da cui il browser carica DuoFind.
 * @param {string} [reason] avviso in cima
 * @param {{offerMove?: boolean, why?: string}} [opts] offerMove: proporre «Sposta DuoFind» se la cartella è dentro AppData;
 *   why: a cosa serve la cartella (di solito, agli aggiornamenti)
 */
export function chooseFolder(reason = '', { offerMove = true, why = 'Per aggiornarsi da solo DuoFind deve poter scrivere i file nuovi nella cartella da cui il browser lo carica.' } = {}) {
  return new Promise((resolve) => {
    const m = openModal(`${modalHead('Una volta sola: la cartella di DuoFind')}
      <div class="modal-body">
        ${reason ? `<div class="banner warn" style="margin-bottom:12px">${ICONS.alert}<div class="grow">${esc(reason)}</div></div>` : ''}
        <p style="margin-top:0">${esc(why)}</p>
        <ol class="small" style="padding-left:18px">
          <li>Premi <b>Scegli la cartella</b> e seleziona la cartella dove hai estratto DuoFind (quella con <code>manifest.json</code>, <code>app</code> ed <code>extension</code>).</li>
          <li>Il browser chiede se DuoFind può modificare i file della cartella: rispondi di sì.</li>
        </ol>
        <p class="small muted">Non sai qual è? Apri <code>${extPage()}</code>: sotto DuoFind la voce «Caricata da» mostra il percorso.</p>
        ${offerMove ? `<p class="small muted">${blockedHint}</p>` : ''}
        <p class="small muted" style="margin-bottom:0">DuoFind scrive solo i propri file, solo in quella cartella. I tuoi dati restano nel browser.</p>
        <div id="fold-err"></div>
      </div>
      <div class="modal-foot">${offerMove ? `<button class="btn ghost" id="fold-move">${ICONS.folder}Sposta DuoFind</button>` : ''}<button class="btn" data-close>Annulla</button><button class="btn primary" id="fold-pick">${ICONS.folder}Scegli la cartella</button></div>`, { onClose: () => resolve(null) });
    const err = m.querySelector('#fold-err');
    const btn = m.querySelector('#fold-pick');
    m.querySelector('#fold-move')?.addEventListener('click', () => { closeModal(); openMoveWizard(); });
    btn.addEventListener('click', async () => {
      err.innerHTML = '';
      btn.disabled = true;
      try {
        const h = await pickFolder();
        if (!h) {
          // Annullato, oppure il browser ha rifiutato la cartella (file di sistema) e l'utente ha chiuso.
          err.innerHTML = `<p class="note warn" style="margin-top:10px">${ICONS.info} Nessuna cartella scelta.${offerMove ? ` ${blockedHint}` : ''}</p>`;
          return;
        }
        await checkFolder(h, manifest());
        await saveFolder(h);
        request('folderChanged', {}).catch(() => {});
        resolve(h);
        closeModal();
      } catch (e) {
        err.innerHTML = `<p class="note err" style="margin-top:10px">${ICONS.alert} ${esc(e.message || String(e))}</p>`;
      } finally { btn.disabled = false; }
    });
  });
}

/** La cartella con il permesso di modificarla; la chiede se serve. Va chiamata subito dopo un clic. */
export async function folderReady(opts) {
  let h = await savedFolder();
  if (h) {
    let ok = false;
    try { ok = await folderPermission(h, true); } catch { ok = false; }
    if (ok) return h;
    return chooseFolder('Il browser non ha dato il permesso di modificare la cartella di DuoFind. Sceglila di nuovo e rispondi di sì alla domanda del browser.', opts);
  }
  return chooseFolder('', opts);
}

// ---------------------------------------------------------------- Installazione

function progressModal(to) {
  openModal(`${modalHead(to ? `Aggiornamento a DuoFind ${esc(to)}` : 'Aggiornamento di DuoFind')}
    <div class="modal-body"><p id="upd-step">Controllo l'ultima versione su GitHub…</p>
      <div class="progress indet" id="upd-bar"><span></span></div>
      <p class="small muted" style="margin:10px 0 0">Non chiudere questa pagina: ci vuole meno di un minuto. Alla fine DuoFind si riavvia e si riapre da solo; i tuoi dati restano.</p></div>`);
  return ({ phase, done, total }) => {
    const step = document.querySelector('#upd-step');
    const bar = document.querySelector('#upd-bar');
    if (step && phase) step.textContent = phase;
    if (bar) {
      const pct = total ? Math.min(100, Math.round((done / total) * 100)) : null;
      bar.className = `progress${pct === null ? ' indet' : ''}`;
      bar.firstElementChild.style.width = `${pct ?? 0}%`;
    }
  };
}

/** «Installa aggiornamento»: scarica, scrive nella cartella di DuoFind, riavvia. */
export async function runUpdate() {
  if (busy) return;
  if (!inExtension) { toast('Apri DuoFind dall\'icona dell\'estensione per aggiornarlo', 'err', 7000); return; }
  busy = true;
  try {
    if (state.update?.restartNeeded) { await restart(); return; }
    if (!canPickFolder()) { openUpdateHelp('Questo browser non permette a DuoFind di scrivere nella sua cartella: aggiorna a mano.'); return; }
    // Prima la cartella e il permesso: il browser li chiede solo subito dopo il clic.
    const folder = await folderReady();
    if (!folder) return;
    const show = progressModal(state.update?.info?.version || '');
    state.update = await request('checkUpdate', {});
    const u = state.update;
    if (u.restartNeeded) { closeModal(); await restart(); return; }
    if (!u.info?.newer) { closeModal(); toast(u.lastError || `Hai già l'ultima versione (${u.current})`, u.lastError ? 'err' : 'ok', 7000); return; }
    show({ phase: 'Controllo la cartella di DuoFind…' });
    try {
      await checkFolder(folder, manifest());
    } catch (e) {
      closeModal();
      await saveFolder(null);
      const again = await chooseFolder(e.message);
      if (!again) return;
      busy = false;
      return runUpdate();
    }
    show({ phase: `Scarico DuoFind ${u.info.version} da GitHub…` });
    const zip = await downloadRelease(u.info, {
      onProgress: ({ done, total }) => show({ phase: `Scarico DuoFind ${u.info.version} da GitHub… ${total ? `${fmtNum(Math.round(done / 1024))} di ${fmtNum(Math.round(total / 1024))} KB` : ''}`, done, total }),
    });
    const r = await installPackage({ root: folder, zip, current: manifest(), expected: u.info.version, backupRoot: await backupFolder(), onProgress: show });
    show({ phase: `Fatto: DuoFind ${r.to} è installato. Riavvio…`, done: 1, total: 1 });
    await request('reloadExtension', {});
    setTimeout(() => location.reload(), 5000);
  } catch (e) {
    closeModal();
    toast(e.message || 'Aggiornamento non riuscito', 'err', 12000);
    await loadUpdateState();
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
      <p class="muted small">Controllo le nuove versioni su GitHub una volta al giorno. Puoi usare «Controlla ora» quando vuoi. Installo nella stessa cartella e mantengo i dati del browser.</p></div></div>
      <div id="upd-body"><p class="muted small">Lettura…</p></div></section>`;
}

async function folderLine() {
  if (!canPickFolder()) return `${ICONS.alert} Questo browser non permette a DuoFind di scrivere nella sua cartella: aggiorna a mano (vedi Aiuto).`;
  const h = await savedFolder();
  if (!h) return 'Cartella di DuoFind: <b>non ancora indicata</b>. Te la chiedo al primo aggiornamento (una volta sola).';
  let ok = false;
  try { ok = await folderPermission(h, false); } catch { ok = false; }
  return `${ICONS.check} Cartella di DuoFind: <b>${esc(h.name)}</b>${ok ? ' · permesso di aggiornarla attivo' : ' · il browser chiederà conferma al prossimo aggiornamento'}.`;
}

export async function wireUpdatePanel(root) {
  const box = root.querySelector('#upd-body');
  if (!box) return;
  const draw = async () => {
    const u = state.update;
    if (!u) { box.innerHTML = '<p class="small">Stato degli aggiornamenti non disponibile.</p>'; return; }
    let line;
    if (u.restartNeeded) line = `<b>La versione ${esc(u.disk)} è già nella cartella</b>: premi Riavvia.`;
    else if (u.info?.newer) line = `<b>Disponibile la versione ${esc(u.info.version)}</b> (hai la ${esc(u.current)}).`;
    else if (u.info) line = `Hai l'ultima versione (${esc(u.current)}).`;
    else line = `Versione installata: ${esc(u.current)}.`;
    const folder = await folderLine();
    if (!box.isConnected) return;
    if (isModern()) {
      // 2.0: il comando principale in vista, il resto in «Altro»; il repository fra le opzioni avanzate.
      if (!u.restartNeeded && !u.info) line = 'Le versioni nuove non sono ancora state controllate: premi Controlla ora.';
      box.innerHTML = `
      <div class="upd-status"><div class="upd-ver"><span class="muted small">Versione installata</span><b>${esc(u.current || '')}</b></div>
        <div class="grow"><p class="small" style="margin:0">${line}${u.checkedAt ? ` <span class="muted">Ultimo controllo: ${esc(fmtDateTime(u.checkedAt))}.</span>` : ''}</p>
        ${u.lastError ? `<p class="small upd-err" style="color:var(--critical-text);margin:4px 0 0">${ICONS.alert}${esc(u.lastError)}</p>` : ''}
        <p class="small muted" id="upd-folder" style="margin:4px 0 0">${folder}</p></div></div>
      <div class="toolbar" style="margin:14px 0 0">
        ${u.restartNeeded ? `<button class="btn primary" id="upd-restart-now">${ICONS.undo}Riavvia</button>` : `<button class="btn ${u.info?.newer ? 'primary' : ''}" id="upd-run-now" ${u.info?.newer ? '' : 'disabled'}>${ICONS.download}${u.info?.newer ? `Installa ${esc(u.info.version)}` : 'Installa aggiornamento'}</button>`}
        <button class="btn" id="upd-check" ${u.repo ? '' : 'disabled'}>${ICONS.play}Controlla ora</button>
        ${menuHtml({ label: 'Altro', icon: 'more', items: [
    canPickFolder() && { icon: 'folder', label: 'Cartella di DuoFind', sub: 'Indica dove si trova, per aggiornarla con un tasto', attrs: 'id="upd-folder-pick"' },
    canPickFolder() && { icon: 'box', label: 'Sposta DuoFind', sub: 'Copialo con i dati in una cartella normale', attrs: 'id="upd-move"' },
    '-',
    { icon: 'info', label: 'Aiuto', sub: 'Come funziona e come aggiornare a mano', attrs: 'id="upd-how"' },
  ] })}
      </div>
      <details class="more" style="margin-top:12px"><summary>Repository GitHub</summary>
        <label class="field">Proprietario/nome
          <input type="text" id="upd-repo" value="${esc(u.repo || '')}" placeholder="es. mario/duofind" autocomplete="off" spellcheck="false">
          <span class="muted tiny">${u.repoFromFile ? 'Preso da update.json nella cartella dell\'estensione.' : 'Il repository deve essere pubblico; ogni release deve avere allegato lo zip DuoFind-estensione-&lt;versione&gt;.zip.'}</span></label>
        <div class="toolbar" style="margin:10px 0 0"><button class="btn" id="upd-save">${ICONS.check}Salva repository</button></div>
      </details>`;
    } else box.innerHTML = `
      <p class="small" style="margin-top:0">${line}${u.checkedAt ? ` <span class="muted">Ultimo controllo: ${esc(fmtDateTime(u.checkedAt))}.</span>` : ''}</p>
      ${u.lastError ? `<p class="small upd-err" style="color:var(--critical-text)">${ICONS.alert}${esc(u.lastError)}</p>` : ''}
      <p class="small" id="upd-folder">${folder}</p>
      <label class="field">Repository GitHub (proprietario/nome)
        <input type="text" id="upd-repo" value="${esc(u.repo || '')}" placeholder="es. mario/duofind" autocomplete="off" spellcheck="false">
        <span class="muted tiny">${u.repoFromFile ? 'Preso da update.json nella cartella dell\'estensione.' : 'Il repository deve essere pubblico; ogni release deve avere allegato lo zip DuoFind-estensione-&lt;versione&gt;.zip.'}</span></label>
      <div class="toolbar" style="margin:10px 0 0">
        ${u.restartNeeded ? `<button class="btn primary" id="upd-restart-now">${ICONS.undo}Riavvia</button>` : `<button class="btn ${u.info?.newer ? 'primary' : ''}" id="upd-run-now" ${u.info?.newer ? '' : 'disabled'}>${ICONS.download}Installa aggiornamento</button>`}
        <button class="btn" id="upd-check" ${u.repo ? '' : 'disabled'}>${ICONS.play}Controlla ora</button>
        ${canPickFolder() ? `<button class="btn" id="upd-folder-pick">${ICONS.folder}Cartella di DuoFind</button><button class="btn" id="upd-move" title="Copia DuoFind con tutti i dati in una cartella normale (se il browser non lascia aggiornare quella attuale)">${ICONS.folder}Sposta DuoFind</button>` : ''}
        <button class="btn" id="upd-save">${ICONS.check}Salva repository</button>
        <button class="btn ghost" id="upd-how">${ICONS.info}Aiuto</button>
      </div>`;
    box.querySelector('#upd-save').addEventListener('click', () => guard(async () => {
      state.update = await request('setUpdateRepo', { repo: box.querySelector('#upd-repo').value.trim() });
      toast(state.update.lastError ? `Repository salvato. ${state.update.lastError}` : 'Repository salvato', state.update.lastError ? 'err' : 'ok', 6000);
      await draw();
    }));
    box.querySelector('#upd-check').addEventListener('click', () => guard(async () => {
      state.update = await request('checkUpdate', {});
      toast(state.update.lastError || (state.update.info?.newer ? `Disponibile la versione ${state.update.info.version}` : 'Hai l\'ultima versione'), state.update.lastError ? 'err' : 'ok', 6000);
      await draw();
    }));
    box.querySelector('#upd-run-now')?.addEventListener('click', () => runUpdate().then(draw));
    box.querySelector('#upd-restart-now')?.addEventListener('click', () => guard(restart));
    box.querySelector('#upd-folder-pick')?.addEventListener('click', () => guard(async () => {
      const h = await chooseFolder();
      if (h) toast(`Cartella di DuoFind: ${h.name}`, 'ok');
      await draw();
    }));
    box.querySelector('#upd-move')?.addEventListener('click', () => guard(openMoveWizard));
    box.querySelector('#upd-how').addEventListener('click', () => openUpdateHelp());
  };
  await loadUpdateState();
  await draw();
}
