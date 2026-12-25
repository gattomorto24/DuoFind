// I tuoi profili eBay e Vinted: finestra di collegamento (obbligatoria finché
// non è compilata), riquadro di stato per la dashboard, registro degli
// annunci eliminati e conferma delle eliminazioni trattenute.

import { $, esc, ICONS, toast, guard, openModal, modalHead, closeModal, confirmDialog, fmtNum, fmtDateTime, relTime } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { request, inExtension } from '../services/extension-client.js';
import { parseSellerInput, sellerList } from '../import/ebay-seller.js';
import { parseVintedProfileInput, parseWardrobePage } from '../import/vinted-profile.js';
import { profilesOf, missingProfiles, closedToDelete, deleteClosedListings, resolveEbaySeller } from '../services/profile-sync.js';
import { ACCOUNT_STOP, refusalText } from '../services/ebay-reading.js';
import { archiveStats } from '../services/photo-archive.js';
import { challengeOf, stateInfo } from '../services/listing-status.js';
import { updateRunning } from '../services/auto-update.js';
import { statusCheckRunning } from '../services/status-check.js';
import { platformBadge } from './components.js';

let hooks = { refresh: async () => {}, update: () => {} };
export const setProfileHooks = (h) => { hooks = { ...hooks, ...h }; };

const NAME = { ebay: 'eBay', vinted: 'Vinted' };
const fmtMb = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1).replace('.', ',')} GB` : `${Math.round(b / 1048576)} MB`);
const busy = () => !!(updateRunning() || statusCheckRunning());
const plural = (n, one, many) => `${fmtNum(n)} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- Prova di un profilo

async function testProfile(platform, line) {
  if (platform === 'ebay') {
    const parsed = parseSellerInput(line);
    if (parsed.error) return { ok: false, text: parsed.error };
    const res = await resolveEbaySeller(parsed, { request });
    if (res.error) return { ok: false, text: res.error };
    const who = res.who;
    const r = await request('sellerPage', { user: who.user, domain: who.domain, page: 1, photos: false }, 180000);
    if (r.account) return { ok: false, text: `eBay: ${ACCOUNT_STOP}` };
    if (r.status === 429) return { ok: false, text: refusalText(r) };
    const problem = challengeOf(r.status, r.html || '', r.finalUrl || '');
    if (problem) return { ok: false, text: `eBay: ${problem}. Apri eBay nel browser, completa la verifica e riprova.` };
    if (r.status >= 400 || !r.status) return { ok: false, text: `eBay ha risposto con un errore (HTTP ${r.status || '–'})` };
    const p = sellerList(r, who);
    if (!p.items.length) return { ok: false, text: `Nessuna inserzione in vendita per «${who.user}» su ${who.domain}: controlla il nome utente` };
    return { ok: true, text: `${parsed.store ? `negozio ${parsed.store} (venditore ${who.user})` : who.user} su ${who.domain}: ${fmtNum(p.total ?? p.items.length)} inserzioni in vendita` };
  }
  const who = parseVintedProfileInput(line);
  if (who.error) return { ok: false, text: who.error };
  const r = await request('vintedProfilePage', { memberId: who.memberId, domain: who.domain, page: 1 }, 120000);
  if (!r.json) {
    const problem = challengeOf(r.status || 0, r.html || '', r.finalUrl || '');
    if (problem) return { ok: false, text: `Vinted: ${problem}. Apri Vinted nel browser, completa la verifica e riprova.` };
    return { ok: false, text: r.status === 404 ? 'Profilo Vinted non trovato: controlla il link' : `Vinted: ${r.error || `errore HTTP ${r.status || '–'}`}` };
  }
  const p = parseWardrobePage(r.json, who);
  return { ok: true, text: `${who.login || `membro ${who.memberId}`} su ${who.domain}: ${fmtNum(p.total ?? p.items.length)} articoli nel profilo` };
}

// ---------------------------------------------------------------- eBay senza account

/**
 * DuoFind guarda eBay da fuori: con il permesso per l'incognito la sua finestra
 * non ha nessun accesso; senza, legge solo se in Chrome non c'è un account eBay.
 */
async function drawOutside(root) {
  const box = root?.querySelector('[data-outside]');
  if (!box || !inExtension) return;
  let ok = false;
  try { ok = await chrome.extension.isAllowedIncognitoAccess(); } catch { return; }
  box.innerHTML = ok
    ? 'eBay si legge da fuori, in una finestra in incognito: il tuo account non c\'entra.'
    : 'DuoFind legge eBay da fuori, mai con il tuo account. Se in questo Chrome sei collegato a eBay, attiva «Consenti modalità in incognito» nelle impostazioni dell\'estensione (basta una volta; Chrome riavvia DuoFind). <button class="btn sm" type="button" data-incognito>Apri le impostazioni dell\'estensione</button>';
  box.querySelector('[data-incognito]')?.addEventListener('click', () => guard(() => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` })));
}

// ---------------------------------------------------------------- Finestra

/**
 * Collegamento dei profili. required: aperta da DuoFind perché manca un profilo.
 */
export async function openProfilesDialog({ required = false } = {}) {
  const s = state.settings;
  const p = s.profiles || {};
  const legacy = await repo.getSetting('ebaySeller', '');
  const ebayVal = p.ebay || legacy || '';
  const skip = p.skip || {};
  const ext = state.extension.available;
  const block = (k, val, ph, help) => `<div class="profile-field">
      <label class="field"><span>${platformBadge(k)} Il tuo profilo ${NAME[k]}</span><textarea rows="2" id="pf-${k}" placeholder="${esc(ph)}" spellcheck="false" ${skip[k] ? 'disabled' : ''}>${esc(val)}</textarea></label>
      <p class="tiny muted" style="margin:4px 0 6px">${help}</p>
      <div class="row-actions"><button class="btn sm" data-test="${k}" ${ext ? '' : 'disabled title="Richiede l\'estensione DuoFind"'}>${ICONS.search}Prova</button>
        <label class="check small"><input type="checkbox" id="pf-skip-${k}" ${skip[k] ? 'checked' : ''}> Non vendo su ${NAME[k]}</label>
        <span class="small" data-result="${k}"></span></div></div>`;
  const m = openModal(`${modalHead('Collega i tuoi profili', required ? 'Serve per tenere tutto aggiornato da solo.' : '')}
    <div class="modal-body">
      <p class="small">Leggo l'elenco pubblico dei tuoi annunci: aggiungo i nuovi, segno i venduti e tolgo quelli che non esistono più. Nessuna password.</p>
      ${block('ebay', ebayVal, 'https://www.ebay.it/usr/tuonome   oppure   https://www.ebay.it/str/tuonegozio', 'Link del profilo (ebay.it/usr/…) o del negozio (ebay.it/str/…), oppure il nome utente. Più account: uno per riga.')}
      ${inExtension ? '<p class="tiny muted" data-outside></p>' : ''}
      ${block('vinted', p.vinted || '', 'https://www.vinted.it/member/123456789-tuonome', 'Apri il tuo profilo Vinted e copia l\'indirizzo dalla barra del browser. Se cambi account, DuoFind mette da parte gli annunci di quello vecchio; per seguirli tutti e due scrivili uno per riga.')}
      ${ext ? '' : '<p class="note warn">Estensione DuoFind non attiva: puoi salvare, ma la lettura parte solo con l\'estensione.</p>'}
      <p class="note err" id="pf-err" hidden></p>
    </div>
    <div class="modal-foot"><span style="flex:1"></span><button class="btn" data-close>${required ? 'Più tardi' : 'Annulla'}</button><button class="btn primary" id="pf-save">${ICONS.check}Salva${ext ? ' e sincronizza' : ''}</button></div>`, { wide: true });

  drawOutside(m);
  for (const k of ['ebay', 'vinted']) {
    const ta = $(`#pf-${k}`, m);
    $(`#pf-skip-${k}`, m).addEventListener('change', (e) => { ta.disabled = e.target.checked; });
  }
  m.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.test;
    const out = $(`[data-result="${k}"]`, m);
    const first = $(`#pf-${k}`, m).value.split(/\n/).map((x) => x.trim()).find(Boolean);
    if (!first) { out.textContent = 'Scrivi prima il link o il nome'; return; }
    if (busy()) { out.textContent = 'Aspetta la fine dell\'aggiornamento in corso'; return; }
    b.disabled = true;
    out.innerHTML = '<span class="spinner"></span> Lettura…';
    try {
      const r = await testProfile(k, first);
      out.innerHTML = `<span style="color:var(${r.ok ? '--good-text' : '--critical-text'})">${r.ok ? '✓' : '✕'} ${esc(r.text)}</span>`;
    } catch (e) {
      out.innerHTML = `<span style="color:var(--critical-text)">✕ ${esc(e.message)}</span>`;
    } finally {
      b.disabled = false;
      request('closeChecker', {}, 10000).catch(() => {});
    }
  }));
  $('#pf-save', m).addEventListener('click', () => guard(async () => {
    const next = { ebay: '', vinted: '', skip: {} };
    const errors = [];
    for (const k of ['ebay', 'vinted']) {
      next.skip[k] = $(`#pf-skip-${k}`, m).checked;
      const linesIn = $(`#pf-${k}`, m).value.split(/\n/).map((x) => x.trim()).filter(Boolean);
      for (const line of linesIn) {
        const who = k === 'ebay' ? parseSellerInput(line) : parseVintedProfileInput(line);
        if (who.error) errors.push(`${NAME[k]}: ${who.error}`);
      }
      next[k] = next.skip[k] ? '' : linesIn.join('\n');
      if (!next.skip[k] && !linesIn.length) errors.push(`${NAME[k]}: indica il tuo profilo oppure spunta «Non vendo su ${NAME[k]}»`);
    }
    const err = $('#pf-err', m);
    if (errors.length) { err.textContent = errors.join(' · '); err.hidden = false; return; }
    const settings = { ...state.settings, profiles: next };
    await repo.saveSettings(settings);
    state.settings = settings;
    closeModal();
    toast('Profili salvati', 'ok');
    await hooks.refresh();
    if (ext && (next.ebay || next.vinted)) hooks.update();
  }));
  return m;
}

// ---------------------------------------------------------------- Riquadro della dashboard

function syncRow(k) {
  const p = profilesOf(state.settings)[k];
  const skip = state.settings.profiles?.skip?.[k];
  const last = state.lastProfileSync?.platforms?.[k];
  const stop = state.lastProfileSync?.stops?.[k];
  if (!p.length) {
    return `<tr><td>${platformBadge(k)}</td><td colspan="2" class="small">${skip ? '<span class="muted">Non usato</span>' : '<span style="color:var(--critical-text)">Profilo non collegato</span>'}</td></tr>`;
  }
  const who = p.map((x) => esc(k === 'ebay' ? (x.user || `negozio ${x.store}`) : (x.login || x.memberId))).join(', ');
  const info = last
    ? `${fmtNum(last.found)} nel profilo${last.total > last.found ? ` (il sito ne indica ${fmtNum(last.total)})` : ''}${last.added ? ` · ${plural(last.added, 'nuovo', 'nuovi')}` : ''}${last.missing ? ` · ${plural(last.missing, 'sparito', 'spariti')}` : ''}${last.unsure ? ` · ${plural(last.unsure, 'assente', 'assenti')} da confermare alla prossima lettura` : ''}${last.otherAccount ? ` · <a href="#/annunci?stato=other">${fmtNum(last.otherAccount)} di un altro account</a>, messi da parte` : ''}${last.complete ? '' : ' · <span style="color:var(--warning-text, var(--critical-text))">elenco letto solo in parte</span>'}`
    : '<span class="muted">Non ancora letto</span>';
  return `<tr><td>${platformBadge(k)}</td><td class="small"><b>${who}</b><br><span class="muted">${info}</span>${stop ? `<br><span class="tiny" style="color:var(--critical-text)">${esc(stop)}</span>` : ''}</td></tr>`;
}

/** Avviso in cima alla dashboard quando manca un profilo. */
export function missingProfilesBanner() {
  const missing = missingProfiles(state.settings);
  if (!missing.length) return '';
  return `<div class="banner info">${ICONS.info}<div class="grow"><b>Collega ${missing.map((k) => `il tuo profilo ${NAME[k]}`).join(' e ')}</b> per aggiornare gli annunci e rilevare le vendite.</div><button class="btn primary sm" data-profiles>${ICONS.link}Collega</button></div>`;
}

export function profilesPanelHtml() {
  const s = state.settings;
  const last = state.lastProfileSync;
  const a = archiveStats(state.listings, s);
  // Stima: ogni pagina richiede la pausa più ~5 s di caricamento.
  const hoursLeft = a.toVisit ? (a.toVisit * (Number(s.statusCheck.delaySec.ebay) + 4)) / 3600 : 0;
  const eta = hoursLeft < 1 ? 'meno di un\'ora' : `circa ${plural(Math.round(hoursLeft), 'ora', 'ore')}`;
  const deleted = state.deletedLog.length;
  return `<section class="panel" id="profiles-panel">
    <div class="panel-head"><div><h2>I tuoi profili e l'archivio</h2>
      <p class="muted small">${last?.at ? `Ultima lettura dei profili ${fmtDateTime(last.at)} · ${relTime(last.at)}` : 'Profili non ancora letti'} · ${s.sync.auto ? `ogni ${s.sync.everyHours} ore${inExtension ? ', anche a DuoFind chiuso' : ' mentre DuoFind è aperto'}` : 'lettura automatica disattivata'}</p></div>
      <div class="row-actions"><button class="btn" data-profiles>${ICONS.edit}Profili</button><button class="btn" data-sync ${busy() || !state.extension.available ? 'disabled' : ''}>${ICONS.play}Aggiorna ora</button></div></div>
    <table class="data"><tbody>${syncRow('ebay')}${syncRow('vinted')}</tbody></table>
    ${inExtension && profilesOf(s).ebay.length ? '<p class="tiny muted" style="margin:6px 0 0" data-outside></p>' : ''}
    <h3 style="margin:14px 0 6px">Foto</h3>
    <p class="small" style="margin:0">${fmtNum(a.complete)} annunci su ${fmtNum(a.eligible)} hanno l'elenco completo delle foto${a.toVisit ? ` · <b>${fmtNum(a.toVisit)}</b> da leggere dalle pagine (${eta} di aggiornamenti automatici, a gruppi di ${fmtNum(s.photos.batch)})` : ''}.<br>
      ${fmtNum(a.saved)} foto salvate sul computer (${fmtMb(a.bytes)})${a.pending ? ` · ${fmtNum(a.pending)} da scaricare` : ''}${a.failed ? ` · <span style="color:var(--critical-text)">${fmtNum(a.failed)} non scaricabili</span>` : ''}.</p>
    ${!s.photos.collect || !s.photos.archive ? `<p class="tiny muted">${!s.photos.collect ? 'Lettura delle foto dalle pagine disattivata. ' : ''}${!s.photos.archive ? 'Copia delle foto sul computer disattivata.' : ''} (Impostazioni)</p>` : ''}
    ${deleted ? `<p class="small"><a href="#" data-deleted-log>Storico delle rimozioni dall’archivio delle versioni precedenti</a></p>` : ''}
  </section>`;
}

/** Eliminazioni trattenute (troppi annunci chiusi in una volta): serve la tua conferma. */
export function heldDeletionsBanner() {
  const held = Object.entries(state.lastUpdate?.held || {}).filter(([, n]) => n);
  if (!held.length) return '';
  return `<div class="banner warn">${ICONS.alert}<div class="grow">${held.map(([k, n]) => `<b>${fmtNum(n)} annunci ${NAME[k]}</b>`).join(' e ')} risultano chiusi. Sono tanti, quindi aspetto la tua conferma prima di toglierli. <a href="#/annunci?stato=closed">Vedi quali</a></div><button class="btn sm bad" data-delete-held>${ICONS.trash}Togli</button></div>`;
}

/** Riepilogo corto dei profili per la Home. */
export function profilesBrief() {
  const p = profilesOf(state.settings);
  return ['ebay', 'vinted'].map((k) => {
    const skip = state.settings.profiles?.skip?.[k];
    const last = state.lastProfileSync?.platforms?.[k];
    const stop = state.lastProfileSync?.stops?.[k];
    const who = p[k].map((x) => esc(k === 'ebay' ? (x.user || x.store) : (x.login || x.memberId))).join(', ');
    const info = !p[k].length
      ? (skip ? '<span class="muted">non usato</span>' : '<span style="color:var(--critical-text)">non collegato</span>')
      : `<b>${who}</b>${last ? ` <span class="muted">· ${fmtNum(last.found)} in vendita</span>` : ''}${stop ? ` <span class="tiny" style="color:var(--critical-text)" title="${esc(stop)}">· fermo</span>${k === 'ebay' ? ' <a class="tiny" href="#/importa">Carica il rapporto</a>' : ''}` : ''}`;
    return `<div class="brief-row">${platformBadge(k)}<span class="small">${info}</span></div>`;
  }).join('');
}

export function wireProfilesPanel(root) {
  drawOutside(root);
  root.querySelectorAll('[data-profiles]').forEach((b) => b.addEventListener('click', () => openProfilesDialog()));
  root.querySelector('[data-sync]')?.addEventListener('click', () => hooks.update());
  root.querySelector('[data-deleted-log]')?.addEventListener('click', (e) => { e.preventDefault(); deletedLogDialog(); });
  root.querySelector('[data-delete-held]')?.addEventListener('click', () => guard(async () => {
    const [listings, matches] = await Promise.all([repo.getAllListings(), repo.getAllMatches()]);
    const c = closedToDelete({ listings, matches, settings: state.settings, force: true });
    const clearHeld = async () => { const lu = (await repo.getMeta('lastUpdate')) || {}; await repo.setMeta('lastUpdate', { ...lu, held: {} }); };
    if (!c.del.length) { await clearHeld(); toast('Nessun annuncio chiuso da eliminare'); await hooks.refresh(); return; }
    const ok = await confirmDialog('Eliminare gli annunci chiusi?', `${fmtNum(c.del.length)} annunci risultano venduti, terminati o rimossi e verranno eliminati dall'archivio di DuoFind (non dalle piattaforme). Restano registrati nell'elenco degli annunci eliminati.${c.kept.length ? ` ${fmtNum(c.kept.length)} duplicati ancora in vendita sull'altra piattaforma restano.` : ''}`,
      [{ label: 'Annulla', value: false }, { label: `Elimina ${fmtNum(c.del.length)}`, value: true, kind: 'bad' }]);
    if (!ok) return;
    const n = await deleteClosedListings(c.del, 'confermato dall\'utente');
    await clearHeld();
    toast(`${fmtNum(n)} annunci chiusi eliminati`, 'ok');
    await hooks.refresh();
  }));
}

function deletedLogDialog() {
  const log = state.deletedLog;
  openModal(`${modalHead('Annunci eliminati dall\'archivio', `${plural(log.length, 'annuncio', 'annunci')} che risultavano non più in vendita (si conservano gli ultimi 2.000)`)}
    <div class="modal-body"><div class="table-wrap" style="box-shadow:none;max-height:60vh;overflow:auto"><table class="data"><thead><tr><th>Data</th><th>Piattaforma</th><th>Annuncio</th><th>Stato</th></tr></thead><tbody>
      ${log.slice(0, 500).map((e) => `<tr><td class="nowrap small">${fmtDateTime(e.at)}</td><td>${platformBadge(e.platform)}</td><td class="small">${esc(e.title || e.externalId || e.id)}<br><span class="tiny muted">${esc(e.externalId || '')}</span></td><td class="small">${esc(e.state ? stateInfo(e.state).label : '')}</td></tr>`).join('')}
    </tbody></table></div></div>
    <div class="modal-foot"><span style="flex:1"></span><button class="btn primary" data-close>Chiudi</button></div>`, { wide: true });
}
