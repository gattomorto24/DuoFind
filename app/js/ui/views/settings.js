// Impostazioni: aggiornamento automatico, foto, tema, dati (backup,
// esportazioni, cancellazione) e, in "Avanzate", pesi, soglie e regole del
// punteggio con l'apprendimento dalle decisioni.

import { esc, ICONS, fmtNum, confirmDialog, guard, toast } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import * as repo from '../../db/repo.js';
import { DEFAULT_SETTINGS, mergeSettings } from '../../engine/defaults.js';
import { suggestWeights, MIN_DECISIONS } from '../../engine/learning.js';
import { profilesOf, missingProfiles } from '../../services/profile-sync.js';
import { archiveStats } from '../../services/photo-archive.js';
import { inExtension } from '../../services/extension-client.js';
import { openProfilesDialog } from '../profiles.js';
import { updatePanelHtml, wireUpdatePanel } from '../update-ui.js';
import { backupNow, restoreBackup, exportListings, copyPhotosToFolder, rehashAll, wipeAll } from '../data-actions.js';
import { isModern, setUiLegacy } from '../ui-mode.js';

const fmtMb = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1).replace('.', ',')} GB` : `${Math.max(0, Math.round(b / 1048576))} MB`);
const ENGINE_KEYS = ['weights', 'thresholds', 'penalties', 'caps', 'floors', 'image', 'candidates', 'oneToOne'];
let advancedOpen = false;

// Schede delle Impostazioni nell'interfaccia 2.0 (nella UI Legacy tutto in una pagina).
export const SETTINGS_TABS = [
  ['sync', 'zap', 'Aggiornamento automatico', true],
  ['foto', 'image', 'Foto', true],
  ['aspetto', 'layout', 'Aspetto', false],
  ['dati', 'database', 'Dati e backup', false],
  ['aggiornamenti', 'download', 'Aggiornamenti di DuoFind', false],
  ['punteggio', 'sliders', 'Punteggio dei doppi', true],
  ['info', 'info', 'Informazioni', false],
];
let tab = 'sync';

/** Interruttore «UI Legacy» (c'è in tutte e due le interfacce). */
function legacySwitch() {
  const on = !!state.settings.uiLegacy;
  return `<label class="switch-row" for="ui-legacy"><span><b>UI Legacy</b><small>${on ? 'Stai usando l\'interfaccia di prima (fino alla versione 1.6). Spegni per tornare a quella nuova.' : 'Torna all\'interfaccia di prima (fino alla versione 1.6), con il menu a sinistra e i pulsanti di sempre. I dati non cambiano.'}</small></span>
    <input type="checkbox" class="switch" id="ui-legacy" role="switch" ${on ? 'checked' : ''}></label>`;
}

/** Comandi dei dati: riquadri con icona (2.0) o file di pulsanti (Legacy). */
function dataHtml(decisions) {
  const head = `<div class="panel-head"><div><h2>Dati</h2><p class="muted small">Tutto è in questo browser: ${fmtNum(state.listings.length)} annunci, ${fmtNum(state.matches.length)} coppie, ${fmtNum(decisions.length)} decisioni. Fai un backup ogni tanto.</p></div></div>`;
  if (!isModern()) {
    return `<section class="panel">${head}
      <div class="toolbar" style="margin-bottom:8px">
        <button class="btn" id="backup">${ICONS.download}Backup completo (JSON)</button>
        <label class="check small"><input type="checkbox" id="backup-img" checked> con miniature</label>
        <label class="btn">${ICONS.upload}Ripristina backup<input type="file" accept=".json,application/json" hidden id="restore"></label>
      </div>
      <div class="toolbar" style="margin-bottom:8px">
        <button class="btn" id="exp-json">${ICONS.file}Esporta annunci (JSON)</button>
        <button class="btn" id="exp-csv">${ICONS.file}Esporta annunci (CSV per Excel)</button>
        <button class="btn" id="exp-dup">${ICONS.copy}Esporta solo i doppi (CSV)</button>
      </div>
      <div class="toolbar" style="margin-bottom:0">
        <button class="btn" id="rehash">${ICONS.image}Rianalizza tutte le foto</button>
        <button class="btn bad" id="wipe">${ICONS.trash}Elimina tutti i dati</button>
      </div>
    </section>`;
  }
  const tile = (id, icon, title, sub, extra = '') => `<button class="action-tile${extra}" id="${id}">${ICONS[icon]}<span><b>${title}</b><small>${sub}</small></span></button>`;
  return `<section class="panel">${head}
      <h3 class="h-sec">Backup</h3>
      <div class="action-grid">
        ${tile('backup', 'download', 'Backup completo', 'Un file JSON con annunci, coppie, decisioni e impostazioni')}
        <label class="action-tile">${ICONS.upload}<span><b>Ripristina backup</b><small>Sostituisce i dati di questo browser con quelli del file</small></span><input type="file" accept=".json,application/json" hidden id="restore"></label>
      </div>
      <label class="check small" style="margin-top:10px"><input type="checkbox" id="backup-img" checked> Nel backup metti anche le miniature delle foto</label>
      <h3 class="h-sec" style="margin-top:22px">Esporta</h3>
      <div class="action-grid">
        ${tile('exp-csv', 'file', 'Annunci per Excel', 'Tutti gli annunci in un file CSV')}
        ${tile('exp-json', 'file', 'Annunci in JSON', 'Tutti gli annunci, per altri programmi')}
        ${tile('exp-dup', 'copy', 'Solo i doppi', 'Gli oggetti che hai su eBay e su Vinted (CSV)')}
      </div>
      <h3 class="h-sec" style="margin-top:22px">Manutenzione</h3>
      <div class="action-grid">
        ${tile('rehash', 'image', 'Rianalizza tutte le foto', 'Ricalcola le impronte e rifà il confronto')}
        ${tile('wipe', 'trash', 'Elimina tutti i dati', 'Cancella tutto da questo browser: non si può annullare', ' danger')}
      </div>
    </section>`;
}

function profilesSummary() {
  const p = profilesOf(state.settings);
  const skip = state.settings.profiles?.skip || {};
  const missing = new Set(missingProfiles(state.settings));
  const one = (k, name) => (p[k].length
    ? `${name}: <b>${p[k].map((x) => esc(k === 'ebay' ? (x.user || `negozio ${x.store}`) : (x.login || x.memberId))).join(', ')}</b>`
    : `${name}: ${skip[k] ? '<span class="muted">non usato</span>' : missing.has(k) ? '<span style="color:var(--critical-text)">profilo non collegato</span>' : '–'}`);
  return `${one('ebay', 'eBay')} · ${one('vinted', 'Vinted')}`;
}

const num = (id, label, value, min, max, hint = '') => `<label class="field">${label}<input type="number" id="${id}" value="${value}" min="${min}" max="${max}" step="1">${hint ? `<span class="muted tiny">${hint}</span>` : ''}</label>`;

export function renderSettings(main, ctx, params = {}) {
  const s = state.settings;
  const w = s.weights;
  const decisions = [...state.decisions.values()];
  const modern = isModern();
  const tabs = SETTINGS_TABS.filter(([k]) => k !== 'aggiornamenti' || inExtension);
  if (params.tab && tabs.some(([k]) => k === params.tab)) tab = params.tab;
  // Nella 2.0 ogni gruppo è una scheda; nella UI Legacy resta tutto in fila come prima.
  const sec = (key, html) => (modern ? `<div class="set-sec" data-sec="${key}" ${tab === key ? '' : 'hidden'}>${html}</div>` : html);
  const body = `
    ${sec('sync', `<section class="panel">
      <div class="panel-head"><div><h2>Aggiornamento automatico</h2><p class="muted small">Leggo i tuoi profili pubblici e apro la pagina di un annuncio solo quando serve. Nessuna password.</p></div>
        <button class="btn" id="edit-profiles">${ICONS.link}I tuoi profili</button></div>
      <p class="small" style="margin-top:0">${profilesSummary()}</p>
      <div class="check-list">
        <label class="check"><input type="checkbox" id="sync-auto" ${s.sync.auto ? 'checked' : ''}> Aggiorna da solo${inExtension ? ', anche con DuoFind chiuso (finché Chrome è aperto)' : ' mentre DuoFind è aperto'}</label>
        <label class="check"><input type="checkbox" id="auto-analysis" ${s.autoAnalysis !== false ? 'checked' : ''}> Cerca i doppi da solo quando arrivano annunci o foto nuove</label>
        <label class="check"><input type="checkbox" id="sync-delete" ${s.sync.deleteClosed ? 'checked' : ''}> Togli dall'archivio gli annunci venduti, terminati o rimossi</label>
        <label class="check"><input type="checkbox" id="sc-fill" ${s.statusCheck.fillMissing ? 'checked' : ''}> Completa titolo, prezzo e descrizione mancanti con i dati della pagina</label>
      </div>
      <details class="more" style="margin-top:10px"><summary>Tempi e pause</summary>
        <div class="settings-grid">
          ${num('sync-every', 'Aggiorna gli annunci ogni (ore)', s.sync.everyHours, 1, 24, '24 = una volta al giorno. «Aggiorna ora» è sempre disponibile.')}
          ${num('sc-tabs', 'Schede eBay in parallelo', s.statusCheck.ebayTabs, 1, 30, 'Le schede si aprono secondo la pausa impostata e si chiudono dopo la lettura.')}
          ${num('sc-every', 'Ricontrolla gli annunci senza profilo ogni (ore)', s.statusCheck.everyHours, 1, 720)}
          ${num('sc-ebay', 'Pausa fra due pagine eBay (secondi)', s.statusCheck.delaySec.ebay, 2, 120)}
          ${num('sc-vinted', 'Pausa fra due pagine Vinted (secondi)', s.statusCheck.delaySec.vinted, 2, 120, 'Vinted risponde «troppe richieste» già con una pagina al secondo')}
          ${num('sync-safety', 'Chiedi conferma se da togliere più del (%)', s.sync.safetyMax, 1, 100)}
        </div>
      </details>
    </section>`)}
    ${sec('foto', `<section class="panel">
      <div class="panel-head"><div><h2>Foto</h2><p class="muted small">Le foto mancanti (per esempio degli annunci dal CSV di eBay) le leggo dalle pagine e ne salvo una copia piccola sul computer.</p></div></div>
      <div class="check-list">
        <label class="check"><input type="checkbox" id="ph-collect" ${s.photos.collect ? 'checked' : ''}> Leggi le foto mancanti dalle pagine degli annunci</label>
        <label class="check"><input type="checkbox" id="ph-archive" ${s.photos.archive ? 'checked' : ''}> Salva una copia delle foto sul computer</label>
      </div>
      <p class="small" id="ph-space" style="margin:12px 0 0"></p>
      <details class="more" style="margin-top:10px"><summary>Quantità e dimensioni</summary>
        <div class="settings-grid">
          ${num('ph-batch', 'Annunci da aprire per ogni giro', s.photos.batch, 10, 1000)}
          ${num('ph-per', 'Foto salvate per annuncio', s.photos.perListing, 1, 12)}
          ${num('ph-side', 'Lato massimo delle foto salvate (pixel)', s.photos.maxSide, 400, 1600, '800 = circa 60–90 KB per foto')}
        </div>
      </details>
      <div class="toolbar" style="margin-top:10px;margin-bottom:0">
        <button class="btn" id="ph-folder" ${'showDirectoryPicker' in window ? '' : 'disabled title="Il browser non permette di scegliere una cartella"'}>${ICONS.folder}Copia le foto in una cartella…</button>
      </div>
    </section>`)}
    ${sec('punteggio', `<details class="more" id="adv" ${advancedOpen || modern ? 'open' : ''}><summary>Avanzate: come calcolo il punteggio</summary>
    <section class="panel">
      <div class="panel-head"><div><h2>Pesi del punteggio</h2><p class="muted small">Importanza di ogni elemento nel punteggio 0–100. Se un elemento manca (es. descrizione), il suo peso viene ridistribuito sugli altri.</p></div></div>
      ${['photo', 'title', 'desc', 'price'].map((k) => `<div class="slider-row" style="margin-bottom:8px"><label for="w-${k}">${{ photo: 'Fotografie', title: 'Titolo', desc: 'Descrizione', price: 'Prezzo' }[k]}</label>
        <input type="range" id="w-${k}" min="0" max="100" value="${w[k]}"><span class="num" id="w-${k}-v">${w[k]}</span></div>`).join('')}
      <p class="muted small" id="w-sum"></p>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Soglie</h2><p class="muted small">Da "Probabile" in su sono doppi; fra "Possibile" e "Probabile" finiscono in "Da controllare".</p></div></div>
      <div class="settings-grid">
        ${num('t-veryHigh', 'Molto alta (da)', s.thresholds.veryHigh, 1, 100)}
        ${num('t-probable', 'Probabile doppio (da)', s.thresholds.probable, 1, 100)}
        ${num('t-possible', 'Possibile (da)', s.thresholds.possible, 1, 100)}
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Regole contro i falsi doppi</h2><p class="muted small">Stesso modello ma oggetti diversi (altra taglia, altro colore, altre foto) non devono risultare doppi.</p></div></div>
      <div class="settings-grid">
        ${num('p-brand', 'Penalità marca diversa', s.penalties.brand, 0, 100)}
        ${num('p-size', 'Penalità taglia diversa', s.penalties.size, 0, 100)}
        ${num('p-color', 'Penalità colore diverso', s.penalties.color, 0, 100)}
        ${num('p-model', 'Penalità codice modello diverso', s.penalties.model, 0, 100)}
        ${num('c-photoMismatch', 'Tetto con foto diverse', s.caps.photoMismatch, 0, 100)}
        ${num('c-photoWeak', 'Tetto con foto solo in parte simili', s.caps.photoWeak, 0, 100)}
        ${num('c-photoShared', 'Tetto con foto usate anche in altri annunci (lotti, varianti)', s.caps.photoShared, 0, 100)}
        ${num('c-noPhoto', 'Tetto senza foto (descrizioni simili)', s.caps.noPhoto, 0, 100)}
        ${num('c-textOnly', 'Tetto con il solo titolo', s.caps.textOnly, 0, 100, 'Senza foto né descrizioni simili')}
        ${num('c-weakTitle', 'Tetto con titoli poco simili', s.caps.weakTitle, 0, 100)}
        ${num('f-onePhoto', 'Minimo con 1 foto identica', s.floors.onePhoto, 0, 100)}
        ${num('f-twoPhotos', 'Minimo con 2+ foto identiche', s.floors.twoPhotos, 0, 100)}
      </div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="oneToOne" ${s.oneToOne ? 'checked' : ''}> Ogni annuncio può avere un solo doppio sull'altra piattaforma (consigliato)</label>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Confronto delle foto</h2></div></div>
      <div class="settings-grid">
        ${num('i-max', 'Foto confrontate per annuncio', s.image.maxPerListing, 1, 12, 'Più foto = più precisione, più tempo')}
        ${num('k-maxText', 'Candidati testuali per annuncio', s.candidates.maxText, 5, 200)}
        ${num('k-img', 'Distanza pHash massima dei candidati', s.candidates.imageMaxDistance, 4, 32, 'Su 64 bit')}
      </div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="thumbAll" ${s.image.thumbAll ? 'checked' : ''}> Salva una miniatura per ogni foto (altrimenti solo per la copertina: meno spazio)</label>
    </section>
    <section class="panel">
      <div class="panel-head"><div><h2>Impara dalle tue decisioni</h2><p class="muted small">${fmtNum(decisions.filter((d) => d.decision === 'confirmed').length)} conferme e ${fmtNum(decisions.filter((d) => d.decision === 'rejected').length)} rifiuti. Con almeno ${MIN_DECISIONS} decisioni (di entrambi i tipi) posso suggerire pesi più adatti.</p></div>
        <button class="btn" id="learn">${ICONS.bulb}Suggerisci pesi</button></div>
      <div id="learn-out"></div>
    </section>
    <div class="toolbar" style="margin:14px 0 0"><button class="btn" id="reset">${ICONS.undo}Valori predefiniti del punteggio</button></div>
    </details>`)}
    <div class="save-bar" ${modern && !tabs.find(([k]) => k === tab)?.[3] ? 'hidden' : ''}><button class="btn primary" id="save">${ICONS.check}Salva impostazioni</button><span class="muted small">${modern ? 'Vale per le schede Aggiornamento automatico, Foto e Punteggio.' : 'Il tema si salva da solo.'}</span></div>
    ${sec('aspetto', `<section class="panel">
      <div class="panel-head"><div><h2>Aspetto</h2>${modern ? '<p class="muted small">Si salva da solo.</p>' : ''}</div></div>
      <div class="seg" id="theme">${[['auto', 'Automatico'], ['light', 'Chiaro'], ['dark', 'Scuro']].map(([k, l]) => `<button data-theme-opt="${k}" class="${(s.theme || 'auto') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${legacySwitch()}
    </section>`)}
    ${sec('dati', dataHtml(decisions))}
    ${sec('aggiornamenti', updatePanelHtml())}
    ${sec('info', `<section class="panel">
      <div class="panel-head"><div><h2>Informazioni</h2></div>
        <a class="btn primary" href="#/novita" id="open-release-notes">${ICONS.sparkle || ''}Note di rilascio</a></div>
      <p class="small">Nelle <a href="#/novita">note di rilascio</a> trovi tutte le versioni dalla 2.0 in poi, con le novità e il giorno e l'ora di pubblicazione.</p>
      <p class="small">DuoFind — confronto locale degli annunci eBay e Vinted, con CronoBridge per pubblicare su Vinted. Nessun account, nessun server, nessun servizio a pagamento. Licenza MIT.</p>
      ${state.update?.repo ? `<p class="small">Versione <b>${esc(state.update.current)}</b> · <a href="https://github.com/${esc(state.update.repo)}" target="_blank" rel="noopener noreferrer">codice su GitHub</a> · <a href="https://github.com/${esc(state.update.repo)}/releases" target="_blank" rel="noopener noreferrer">tutte le versioni e le novità</a></p>` : ''}
      <p class="small muted">Contiene codice adattato da <a href="https://github.com/timithegamer/Resell-tracker" target="_blank" rel="noopener noreferrer">Resell Tracker</a> (MIT, © 2026 Timo Grohe). Dettagli in THIRD_PARTY_NOTICES.md.</p>
      <p class="small muted">Estensione: ${state.extension.available ? `collegata (${esc(state.extension.mode)}, v${esc(state.extension.version || '?')})` : 'non rilevata'}.</p>
      <p class="small muted">Interfaccia: ${s.uiLegacy ? 'UI Legacy (quella di prima)' : 'nuova'} · si cambia in Aspetto. Se la pagina non si vedesse bene, apri DuoFind con <code>?ui=legacy</code> alla fine dell'indirizzo.</p>
    </section>`)}`;

  main.innerHTML = modern
    ? `<div class="set-layout"><nav class="set-nav" aria-label="Gruppi di impostazioni">${tabs.map(([k, icon, label]) => `<button type="button" data-set-tab="${k}" class="${tab === k ? 'on' : ''}" aria-current="${tab === k ? 'page' : 'false'}">${ICONS[icon]}<span>${label}</span></button>`).join('')}</nav><div class="set-body">${body}</div></div>`
    : body;
  main.querySelectorAll('[data-set-tab]').forEach((b) => b.addEventListener('click', () => {
    tab = b.dataset.setTab;
    main.querySelectorAll('[data-set-tab]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-current', x === b ? 'page' : 'false'); });
    main.querySelectorAll('[data-sec]').forEach((x) => { x.hidden = x.dataset.sec !== tab; });
    main.querySelector('.save-bar').hidden = !tabs.find(([k]) => k === tab)?.[3];
    history.replaceState(null, '', `#/impostazioni?tab=${tab}`);
  }));
  main.querySelector('#ui-legacy').addEventListener('change', (e) => guard(() => setUiLegacy(e.target.checked)));

  wireUpdatePanel(main);
  const adv = main.querySelector('#adv');
  adv.addEventListener('toggle', () => { advancedOpen = adv.open; });

  const sumEl = main.querySelector('#w-sum');
  const updSum = () => {
    const vals = ['photo', 'title', 'desc', 'price'].map((k) => Number(main.querySelector(`#w-${k}`).value));
    const tot = vals.reduce((a, b) => a + b, 0) || 1;
    sumEl.textContent = `Quota effettiva: foto ${Math.round((vals[0] / tot) * 100)}% · titolo ${Math.round((vals[1] / tot) * 100)}% · descrizione ${Math.round((vals[2] / tot) * 100)}% · prezzo ${Math.round((vals[3] / tot) * 100)}%`;
  };
  ['photo', 'title', 'desc', 'price'].forEach((k) => main.querySelector(`#w-${k}`).addEventListener('input', (e) => { main.querySelector(`#w-${k}-v`).textContent = e.target.value; updSum(); }));
  updSum();

  const read = () => {
    const n = (id) => Number(main.querySelector(`#${id}`).value);
    const next = mergeSettings(structuredClone(state.settings));
    next.weights = { photo: n('w-photo'), title: n('w-title'), desc: n('w-desc'), price: n('w-price') };
    next.thresholds = { veryHigh: n('t-veryHigh'), probable: n('t-probable'), possible: n('t-possible') };
    next.penalties = { brand: n('p-brand'), size: n('p-size'), color: n('p-color'), model: n('p-model') };
    next.caps = { photoMismatch: n('c-photoMismatch'), photoWeak: n('c-photoWeak'), photoShared: n('c-photoShared'), noPhoto: n('c-noPhoto'), textOnly: n('c-textOnly'), weakTitle: n('c-weakTitle') };
    next.floors = { onePhoto: n('f-onePhoto'), twoPhotos: n('f-twoPhotos') };
    next.image.maxPerListing = Math.max(1, Math.min(12, n('i-max')));
    next.image.thumbAll = main.querySelector('#thumbAll').checked;
    next.candidates.maxText = n('k-maxText');
    next.candidates.imageMaxDistance = n('k-img');
    next.oneToOne = main.querySelector('#oneToOne').checked;
    const on = (id) => main.querySelector(`#${id}`).checked;
    const clamp = (v, lo, hi, d) => Math.max(lo, Math.min(hi, Math.round(v) || d));
    next.statusCheck = {
      auto: on('sync-auto'),
      everyHours: clamp(n('sc-every'), 1, 720, 24),
      delaySec: { ebay: clamp(n('sc-ebay'), 2, 120, 3), vinted: clamp(n('sc-vinted'), 2, 120, 4) },
      ebayTabs: clamp(n('sc-tabs'), 1, 30, 30),
      fillMissing: on('sc-fill'),
    };
    next.sync = { ...next.sync, auto: on('sync-auto'), everyHours: clamp(n('sync-every'), 1, 24, 24), scheduleVersion: 1, deleteClosed: on('sync-delete'), safetyMax: clamp(n('sync-safety'), 1, 100, 20) };
    next.photos = { ...next.photos, collect: on('ph-collect'), archive: on('ph-archive'), batch: clamp(n('ph-batch'), 10, 1000, 120), perListing: clamp(n('ph-per'), 1, 12, 4), maxSide: clamp(n('ph-side'), 400, 1600, 800) };
    next.autoAnalysis = on('auto-analysis');
    return next;
  };
  const validate = (x) => {
    const t = x.thresholds;
    if (!(t.possible < t.probable && t.probable <= t.veryHigh && t.veryHigh <= 100 && t.possible >= 1)) throw new Error('Le soglie devono essere crescenti: Possibile < Probabile ≤ Molto alta ≤ 100');
    if (!Object.values(x.weights).some((v) => v > 0)) throw new Error('Almeno un peso deve essere maggiore di zero');
    for (const [k, v] of Object.entries({ ...x.penalties, ...x.caps, ...x.floors })) if (!(v >= 0 && v <= 100)) throw new Error(`Valore non valido: ${k}`);
  };
  const engineChanged = (a, b) => ENGINE_KEYS.some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  main.querySelector('#save').addEventListener('click', () => guard(async () => {
    const next = read(); validate(next);
    const redo = engineChanged(state.settings, next) && state.lastAnalysis;
    await repo.saveSettings(next);
    toast(redo ? 'Impostazioni salvate: rifaccio il confronto' : 'Impostazioni salvate', 'ok');
    await ctx.refresh();
    if (redo) ctx.analyze();
  }));
  main.querySelector('#reset').addEventListener('click', async () => {
    const ok = await confirmDialog('Ripristinare i valori predefiniti?', 'Pesi, soglie e regole tornano ai valori iniziali. I dati non vengono toccati.',
      [{ label: 'Annulla', value: false }, { label: 'Ripristina', value: true, kind: 'primary' }]);
    if (!ok) return;
    await guard(async () => {
      const keep = ['theme', 'uiLegacy', 'statusCheck', 'profiles', 'sync', 'photos', 'autoAnalysis'];
      await repo.saveSettings({ ...structuredClone(DEFAULT_SETTINGS), ...Object.fromEntries(keep.map((k) => [k, state.settings[k]])) });
      await ctx.refresh();
      toast('Valori predefiniti ripristinati: rifaccio il confronto');
      if (state.lastAnalysis) ctx.analyze();
    });
  });
  main.querySelector('#edit-profiles').addEventListener('click', () => openProfilesDialog());

  // Spazio occupato dalle foto
  const space = main.querySelector('#ph-space');
  const a = archiveStats(state.listings, s);
  space.textContent = `${fmtNum(a.saved)} foto salvate (${fmtMb(a.bytes)})${a.pending ? ` · ${fmtNum(a.pending)} da scaricare` : ''}${a.toVisit ? ` · ${fmtNum(a.toVisit)} annunci di cui leggere le foto` : ''}.`;
  navigator.storage?.estimate?.().then((e) => {
    if (e?.quota) space.textContent += ` Spazio usato da DuoFind in questo browser: ${fmtMb(e.usage || 0)} (disponibile fino a ${fmtMb(e.quota)}).`;
  }).catch(() => {});
  main.querySelector('#ph-folder').addEventListener('click', () => guard(() => copyPhotosToFolder(ctx)));
  main.querySelector('#learn').addEventListener('click', () => {
    const r = suggestWeights(decisions);
    const out = main.querySelector('#learn-out');
    if (!r.ok) { out.innerHTML = `<p class="note">${esc(r.message)}</p>`; return; }
    out.innerHTML = `<div class="note">Pesi suggeriti da ${r.n} decisioni (accuratezza sulle tue decisioni: ${Math.round(r.accuracy * 100)}%):
      <b>foto ${r.weights.photo}</b> · <b>titolo ${r.weights.title}</b> · <b>descrizione ${r.weights.desc}</b> · <b>prezzo ${r.weights.price}</b>
      <div style="margin-top:8px"><button class="btn sm primary" id="apply-w">Applica questi pesi</button></div></div>`;
    out.querySelector('#apply-w').addEventListener('click', () => guard(async () => {
      await repo.saveSettings({ ...state.settings, weights: r.weights });
      toast('Pesi aggiornati: rifaccio il confronto', 'ok');
      await ctx.refresh();
      ctx.analyze();
    }));
  });
  main.querySelectorAll('[data-theme-opt]').forEach((b) => b.addEventListener('click', () => guard(async () => {
    await repo.saveSettings({ ...state.settings, theme: b.dataset.themeOpt });
    ctx.applyTheme(b.dataset.themeOpt);
    await ctx.refresh();
  })));

  main.querySelector('#backup').addEventListener('click', () => guard(() => backupNow(ctx, { includeImages: main.querySelector('#backup-img').checked })));
  main.querySelector('#restore').addEventListener('change', async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    await restoreBackup(file, ctx);
  });
  main.querySelector('#exp-json').addEventListener('click', () => exportListings('json'));
  main.querySelector('#exp-csv').addEventListener('click', () => exportListings('csv'));
  main.querySelector('#exp-dup').addEventListener('click', () => exportListings('dup'));
  main.querySelector('#rehash').addEventListener('click', () => rehashAll(ctx));
  main.querySelector('#wipe').addEventListener('click', () => wipeAll(ctx));
}
