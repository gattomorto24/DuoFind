// «DuoFind Remote» nelle Impostazioni: collega questo computer al sito con cui
// lo segui e lo comandi dal telefono. Facoltativo: senza, DuoFind non manda
// niente a nessuno e funziona come sempre.
import { confirmDialog, esc, fmtNum, guard, ICONS, relTime, toast } from '../lib/dom.js';
import { folderReady } from './update-ui.js';
import { inExtension, request } from '../services/extension-client.js';

export const PAIR_PREFIX = 'duofind-remote:';

/** Il testo copiato dal sito: indirizzo, chiave pubblica, codice monouso. */
export function readPairText(text) {
  const s = String(text || '').trim();
  if (!s.startsWith(PAIR_PREFIX)) return null;
  try {
    const { u, k, c, s: site } = JSON.parse(atob(s.slice(PAIR_PREFIX.length)));
    return { url: String(u || ''), key: String(k || ''), code: String(c || ''), siteUrl: String(site || '') };
  } catch { return null; }
}

const COLOR = { ok: 'var(--good)', wait: 'var(--warning)', off: 'var(--text-3, var(--text-2))', bad: 'var(--critical)' };
export function connectionText(r) {
  if (r.revoked) return ['bad', 'Scollegato dal sito', 'Dal sito qualcuno ha revocato questo computer. Per usarlo di nuovo serve un codice nuovo.'];
  if (!r.paired) return ['off', 'Non collegato', ''];
  if (!r.enabled) return ['off', 'Spento', 'Il sito non riceve niente finché non lo riaccendi. L’abbinamento resta.'];
  if (r.fails) return ['wait', 'Mi ricollego…', `${r.error || 'Supabase non raggiungibile'}. DuoFind continua a lavorare; ${r.buffered ? `${fmtNum(r.buffered)} aggiornamenti partiranno dopo.` : 'mando tutto appena torna la rete.'}`];
  if (!r.lastSync) return ['wait', 'Mi collego…', ''];
  return ['ok', 'Collegato', r.live ? 'I comandi arrivano subito.' : `I comandi arrivano entro ${r.heartbeat || 30} secondi.`];
}

export const remotePanelHtml = () => '<section class="panel" id="remote-panel"><div class="panel-head"><div><h2>DuoFind Remote</h2></div></div><p class="muted small">Leggo lo stato…</p></section>';

const field = (id, label, value, extra = '', hint = '') => `<label class="field">${label}<input type="text" id="${id}" value="${esc(value || '')}" autocomplete="off" spellcheck="false" ${extra}>${hint ? `<span class="muted tiny">${hint}</span>` : ''}</label>`;
const toggle = (key, on, title, text, disabled = false) => `<label class="switch-row"><span><b>${title}</b><small>${text}</small></span><input type="checkbox" class="switch" role="switch" data-remote-set="${key}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}></label>`;

function setupHtml(r) {
  return `<div class="panel-head"><div><h2>DuoFind Remote</h2><p class="muted small">Segui e comandi DuoFind dal telefono mentre questo computer lavora. È facoltativo e usa un progetto Supabase tuo.</p></div></div>
    ${r.revoked ? `<div class="banner warn">${ICONS.alert}<span class="grow">Questo computer è stato scollegato dal sito. Per ricollegarlo crea un codice nuovo.</span></div>` : ''}
    <ol class="small" style="padding-left:20px;margin:0 0 14px"><li>Sul sito apri <b>Dispositivi</b> e premi <b>Collega un computer</b>.</li><li>Premi <b>Copia per DuoFind</b> e incolla qui sotto. Il codice vale dieci minuti e una volta sola.</li></ol>
    <form id="remote-form">
      ${field('remote-text', 'Testo copiato dal sito', '', 'placeholder="duofind-remote:…"')}
      <details class="more" style="margin-top:10px"><summary>Oppure scrivi i dati a mano</summary><div class="settings-grid">
        ${field('remote-url', 'Project URL di Supabase', r.url, 'placeholder="https://abcd.supabase.co" inputmode="url"')}
        ${field('remote-key', 'Publishable key', r.key, 'placeholder="sb_publishable_…"', 'Mai la chiave segreta o «service_role».')}
        ${field('remote-code', 'Codice di abbinamento', '', 'placeholder="ABCDE-FGH23" autocapitalize="characters"')}
        ${field('remote-site', 'Indirizzo del sito', r.siteUrl, 'placeholder="https://…" inputmode="url"')}
      </div></details>
      <div style="margin-top:12px">${field('remote-name', 'Nome di questo computer', r.name || r.defaultName, 'maxlength="60"')}</div>
      <p class="small" role="alert" id="remote-error" style="color:var(--critical-text)" hidden></p>
      <div class="toolbar" style="margin:14px 0 0"><button class="btn primary" type="submit">${ICONS.link}Collega questo computer</button></div>
    </form>
    <p class="muted small" style="margin-bottom:0">Al sito arrivano stato, titoli, prezzi, categorie e miniature degli annunci eBay. Password, cookie, descrizioni e sessioni di eBay e Vinted restano qui.</p>`;
}

// Il telefono può solo chiedere: per scrivere i file nuovi serve il permesso dato qui.
function updateHtml(r) {
  const on = r.updates !== false; const ready = r.update?.folder === 'ready';
  return `${toggle('updates', on, 'Aggiorna DuoFind dal telefono', 'Dal sito puoi installare l’ultima versione pubblicata su GitHub. Se c’è un lotto al lavoro, aspetta che finisca.')}
    ${on ? `<div class="banner ${ready ? '' : 'warn'}" id="remote-folder" style="margin-top:8px">${ready ? ICONS.check : ICONS.alert}<span class="grow">${ready
    ? 'DuoFind può scrivere nella sua cartella. <span class="muted small">Se dal telefono risulta di nuovo «serve un permesso», torna qui e scegli «Consenti a ogni visita».</span>'
    : `<b>Serve un permesso, una volta sola.</b><br><span class="small">Premi il tasto${r.update?.folder === 'none' ? ', indica la cartella di DuoFind' : ''} e rispondi al browser <b>«Consenti a ogni visita»</b>. Se propone solo «Consenti», accetta, chiudi le schede di DuoFind, riaprilo e premi di nuovo qui.</span>`}</span>
      ${ready ? '' : '<button class="btn sm primary" type="button" data-remote="folder">Dai il permesso</button>'}</div>` : ''}`;
}

function pairedHtml(r) {
  const [kind, title, text] = connectionText(r);
  const a = r.active;
  return `<div class="panel-head"><div><h2>DuoFind Remote</h2><p class="muted small">Questo computer si chiama <b>${esc(r.name)}</b>.</p></div>
      ${r.siteUrl ? `<a class="btn primary" href="${esc(r.siteUrl)}" target="_blank" rel="noopener noreferrer">${ICONS.external}Apri il sito</a>` : ''}</div>
    <div class="banner" role="status" id="remote-status"><i class="dot" style="width:10px;height:10px;border-radius:50%;background:${COLOR[kind]};flex:none"></i>
      <span class="grow"><b>${esc(title)}</b>${text ? `<br><span class="small">${esc(text)}</span>` : ''}<br><span class="muted small">Ultimo aggiornamento: ${r.lastSync ? relTime(new Date(r.lastSync).toISOString()) : 'mai'}${a ? ` · ${esc(a.title)}: ${a.done} di ${a.total}` : ''}${r.waiting ? ` · ${fmtNum(r.waiting)} in coda` : ''}</span></span>
      <button class="btn sm" type="button" data-remote="sync" ${r.enabled ? '' : 'disabled'}>${ICONS.play}Aggiorna</button></div>
    ${toggle('enabled', r.enabled, 'Collegamento attivo', 'Spento, il computer non manda niente e non riceve comandi. Il lavoro in corso continua.')}
    ${toggle('autoResume', r.autoResume !== false, 'Riprendi dopo un riavvio', 'Se Chrome o DuoFind ripartono a metà, i lotti chiesti dal sito riprendono da soli.')}
    ${toggle('screenshots', r.screenshots, 'Schermate su richiesta', 'Dal sito puoi chiedere un’immagine della sola scheda di Vinted usata da Duo AI, mai del desktop. Si cancella da sola dopo la scadenza.')}
    ${toggle('screenshotOnError', r.screenshotOnError, 'Schermata quando un annuncio non riesce', 'Solo se le schermate sono accese.', !r.screenshots)}
    ${updateHtml(r)}
    <div class="settings-grid" style="margin-top:16px"><label class="field">Segnale di presenza<select data-remote-heartbeat>${[15, 30, 60].map((s) => `<option value="${s}" ${Number(r.heartbeat || 30) === s ? 'selected' : ''}>ogni ${s} secondi</option>`).join('')}</select></label>
      ${field('remote-site', 'Indirizzo del sito', r.siteUrl, 'placeholder="https://…" inputmode="url"')}</div>
    <p class="muted small">Chrome deve restare aperto e il computer non deve andare in sospensione.</p>
    <div class="toolbar" style="margin:14px 0 0"><button class="btn bad" type="button" data-remote="unpair">${ICONS.x}Scollega e revoca</button></div>`;
}

let timer = null;
export function wireRemotePanel(main) {
  const panel = main.querySelector('#remote-panel');
  clearInterval(timer);
  if (!panel) return;
  if (!inExtension) {
    panel.innerHTML = '<div class="panel-head"><div><h2>DuoFind Remote</h2><p class="muted small">Si configura da DuoFind aperto dall’estensione, non da questa pagina.</p></div></div>';
    return;
  }
  let shown = '';
  const draw = (r, force = false) => {
    if (!panel.isConnected) { clearInterval(timer); return; }
    const html = r.paired ? pairedHtml(r) : setupHtml(r);
    // Mentre scrivi, il pannello non si ridisegna sotto le dita.
    if (html === shown || (!force && panel.contains(document.activeElement) && document.activeElement.matches('input:not([type=checkbox]),select'))) return;
    shown = html; panel.innerHTML = html;
  };
  const refresh = () => request('remoteState').then(draw, () => {});
  const ask = (type, payload) => guard(async () => { const r = await request(type, payload); draw(r, true); return r; });

  panel.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = (id) => panel.querySelector(`#${id}`).value.trim();
    const box = panel.querySelector('#remote-error');
    const button = panel.querySelector('button[type=submit]');
    box.hidden = true; button.disabled = true;
    try {
      const pasted = readPairText(v('remote-text'));
      if (v('remote-text') && !pasted) throw new Error('Il testo incollato non è quello del sito: premi di nuovo «Copia per DuoFind».');
      const r = await request('remotePair', { ...(pasted || { url: v('remote-url'), key: v('remote-key'), code: v('remote-code'), siteUrl: v('remote-site') }), name: v('remote-name') });
      draw(r, true); toast('Computer collegato', 'ok');
    } catch (error) { box.textContent = error.message; box.hidden = false; button.disabled = false; }
  });
  panel.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.remoteSet) ask('remoteSet', { [t.dataset.remoteSet]: t.checked });
    else if (t.matches('[data-remote-heartbeat]')) ask('remoteSet', { heartbeat: Number(t.value) });
    else if (t.id === 'remote-site' && !panel.querySelector('#remote-form')) ask('remoteSet', { siteUrl: t.value });
  });
  panel.addEventListener('click', async (e) => {
    const action = e.target.closest('[data-remote]')?.dataset.remote;
    if (action === 'sync') { await ask('remoteSync'); toast('Aggiornato'); }
    if (action === 'folder') { if (await folderReady({ why: 'Per aggiornarsi quando lo chiedi dal telefono, DuoFind deve poter scrivere i file nuovi nella cartella da cui il browser lo carica.' })) { await request('folderChanged', {}); toast('Permesso ricevuto', 'ok'); } await ask('remoteSync'); }
    if (action === 'unpair') {
      const ok = await confirmDialog('Scollegare questo computer?', 'Il sito non potrà più vederlo né comandarlo e le operazioni in coda dal sito vengono annullate. Il lavoro già avviato su questo computer continua.',
        [{ label: 'Annulla', value: false }, { label: 'Scollega', value: true, kind: 'bad' }]);
      if (!ok) return;
      const r = await ask('remoteUnpair');
      if (r) toast(r.told ? 'Computer scollegato' : 'Scollegato qui. Il sito non rispondeva: revocalo anche da Dispositivi', r.told ? 'ok' : '');
    }
  });
  refresh();
  timer = setInterval(refresh, 5000);
}
