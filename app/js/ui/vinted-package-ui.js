// "Prepara per Vinted": dagli annunci che hai solo su eBay a una coda pronta
// in CronoBridge (che compila il modulo di Vinted; pubblichi tu) e, se vuoi,
// a un file ZIP con foto e testi.

import { $, esc, ICONS, toast, guard, openModal, modalHead, closeModal, fmtNum, download, today } from '../lib/dom.js';
import { state, loadState } from '../services/state.js';
import { request, inExtension, fetchImageViaExtension } from '../services/extension-client.js';
import { buildPackageZip, KEY_PREFIX } from '../services/vinted-package.js';
import { statusCheckRunning } from '../services/status-check.js';
import { updateRunning } from '../services/auto-update.js';
import { SOURCE_CATEGORIES, collectVintedBatch, enqueueVintedBatch } from '../services/vinted-batch.js';

import { openAutopilot } from './autopilot-ui.js';

let hooks = { refresh: async () => {} };
export const setPackageHooks = (h) => { hooks = { ...hooks, ...h }; };

/** Stato della coda di CronoBridge (quanti da pubblicare, quali annunci ci sono). */
export async function loadVintedQueue() {
  if (!state.extension.available) { state.vintedQueue = null; return null; }
  try { state.vintedQueue = await request('cbQueue', {}, 8000); } catch { state.vintedQueue = null; }
  return state.vintedQueue;
}

/** In coda per Vinted? 'pending' | 'published' | 'skipped' | undefined */
export const queueStatusOf = (id) => state.vintedQueue?.keys?.[`${KEY_PREFIX}${id}`];

/** Apri il modulo "Vendi" di Vinted con il primo annuncio in coda. */
export async function publishOnVinted() {
  await guard(async () => { await request('openTool', { page: 'vinted' }); });
}

export async function openQueue() {
  await guard(async () => { await request('openTool', { page: 'dashboard' }); });
}

/**
 * Finestra "Prepara per Vinted".
 * @param {{ids?: string[]}} opts ids: annunci scelti nella tabella (altrimenti i più recenti)
 */
export async function openVintedPackage({ ids = null, bookSource = false, initialCount, auto = null } = {}) {
  if (!state.extension.available) { toast('Serve l\'estensione DuoFind attiva in questo browser', 'err'); return; }
  await loadVintedQueue();
  const chosen = ids?.length ? ids : null;
  const ctl = { stopped: false };
  let check = null;
  const m = openModal(`${modalHead(`${ICONS.send} Prepara per Vinted`)}
    <div class="modal-body pkg">
      <p class="pkg-lead">Uso gli annunci Vinted già salvati e cerco annunci eBay ancora da pubblicare${chosen ? ` fra i ${fmtNum(chosen.length)} selezionati` : ' nella categoria scelta'}.</p>
      ${chosen ? '' : `<label>Categoria di partenza su eBay
        <select id="pkg-category">${SOURCE_CATEGORIES.map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}<option value="custom">Altra categoria eBay (ID)</option></select>
      </label>
      <label id="pkg-custom-wrap" hidden>ID categoria eBay <input id="pkg-custom" inputmode="numeric" placeholder="Numero presente nell'indirizzo della categoria eBay"></label>`}
      <label${auto ? ' hidden' : ''}>Numero massimo di nuovi annunci nel lotto
        <input id="pkg-count" type="number" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" required value="${initialCount || chosen?.length || 50}">
      </label>
      <label class="check"${auto ? ' hidden' : ''}><input type="checkbox" id="pkg-zip"> Scarica anche un file ZIP con foto e testi</label>
      <p class="tiny muted">Escludo annunci già presenti su Vinted, possibili duplicati e articoli già in coda o pubblicati. Apro gli annunci eBay anche molti insieme e mi fermo alla quantità che hai scelto. Foto, testi e prezzo arrivano da eBay.</p>
      <div id="pkg-progress"></div>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="pkg-go">${ICONS.send}Prepara</button></div>`,
    { onClose: () => { ctl.stopped = true; check?.stop(); } });
  const go = m.querySelector('#pkg-go');
  m.querySelector('#pkg-category')?.addEventListener('change', (e) => { m.querySelector('#pkg-custom-wrap').hidden = e.target.value !== 'custom'; });
  go.addEventListener('click', () => {
    const count = m.querySelector('#pkg-count');
    if (!count.reportValidity()) return;
    go.disabled = true;
    const n = count.valueAsNumber;
    const wantZip = m.querySelector('#pkg-zip').checked;
    const prepareBatch = async () => {
      if (statusCheckRunning() || updateRunning()) throw new Error('È già in corso una lettura degli annunci: attendi che finisca.');
      const selected = m.querySelector('#pkg-category')?.value ?? '';
      const category = selected === 'custom'
        ? { id: m.querySelector('#pkg-custom').value.trim(), label: 'Categoria eBay scelta' }
        : SOURCE_CATEGORIES.find((c) => c.id === selected);
      if (selected === 'custom' && !/^\d{1,10}$/.test(category.id)) throw new Error('Inserisci l’ID numerico della categoria eBay.');
      const run = async () => {
        await loadVintedQueue();
        if (!state.vintedQueue) throw new Error('Non riesco a leggere la coda: riprova dopo aver ricaricato l’estensione.');
        const batch = await collectVintedBatch({
          settings: state.settings, limit: n, category, ids: chosen,
          inQueue: new Set(Object.keys(state.vintedQueue.keys || {})), ctl,
          onProgress: (p) => { m.querySelector('#pkg-progress').innerHTML = progressHtml(p.phase); },
        });
        if (ctl.stopped) return;
        await loadState();
        if (!batch.picked.length) throw new Error('Nessun nuovo annuncio: gli articoli letti sono già presenti, dubbi, chiusi o già lavorati.');
        await prepare(batch.picked, { wantZip, m, ctl, bookSource, auto, setCheck: (c) => { check = c; } });
      };
      if (navigator.locks?.request) await navigator.locks.request('duofind-status-check', { ifAvailable: true }, async (lock) => {
        if (!lock) throw new Error('Una lettura degli annunci è già in corso in un’altra scheda di DuoFind.');
        await run();
      });
      else await run();
    };
    guard(async () => {
      try { await prepareBatch(); }
      catch (error) {
        if (m.isConnected) m.querySelector('#pkg-progress').innerHTML = `<p class="tiny">${esc(error.message || 'Preparazione non riuscita')}</p>`;
        throw error;
      }
    }).finally(() => { go.disabled = false; });
  });
  // Dalla lista della categoria: si parte subito, senza chiedere altro.
  if (auto) go.click();
}

function progressHtml(label, done = 0, total = 0) {
  const pct = total ? Math.round((done / total) * 100) : null;
  return `<div class="pkg-step"><div class="label"><span><span class="spinner"></span> ${esc(label)}</span><span class="muted num">${total ? `${fmtNum(done)}/${fmtNum(total)}` : ''}</span></div>
    <div class="progress${pct === null ? ' indet' : ''}"><span style="width:${pct ?? 0}%"></span></div></div>`;
}

async function prepare(picked, { wantZip, m, ctl, setCheck, bookSource, auto = null }) {
  const box = m.querySelector('#pkg-progress');
  const show = (html) => { if (box.isConnected) box.innerHTML = html; };

  // Il chiamante mantiene il lock dei lettori per l'intero lotto.
  const { items, keys: batchKeys, result: r, warning } = await enqueueVintedBatch(picked, {
    settings: state.settings, ctl, setCheck, onProgress: (p) => show(progressHtml(p.phase)),
  });
  state.vintedQueue = { ...(state.vintedQueue || {}), ...r, keys: { ...(state.vintedQueue?.keys || {}), ...Object.fromEntries(items.map((i) => [i.key, 'pending'])) } };
  if (warning) toast(warning, 'err', 14000);
  const noDesc = items.filter((i) => !i.description).length;
  const noPhoto = items.filter((i) => !i.imageUrls.length).length;

  // 3. ZIP (facoltativo).
  let zipNote = '';
  if (wantZip && !ctl.stopped) {
    const fetchBlob = inExtension
      ? async (u) => { const res = await fetch(u, { credentials: 'omit' }); if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.blob(); }
      : (u) => fetchImageViaExtension(u);
    const z = await buildPackageZip(items, { fetchBlob, ctl, onProgress: (p) => show(progressHtml('Scarico le foto per lo ZIP', p.done, p.total)) });
    if (!ctl.stopped) {
      download(`duofind-vinted-${today()}.zip`, z.blob);
      zipNote = `ZIP scaricato: ${fmtNum(z.photos)} foto${z.failed ? `, ${fmtNum(z.failed)} non scaricate` : ''}.`;
    }
  }
  if (ctl.stopped || !m.isConnected) return;

  // Dalla lista della categoria: i selezionati vanno dritti al pilota automatico.
  if (auto) {
    await hooks.refresh();
    const keys = [...new Set([...batchKeys, ...(auto.extraKeys || [])])];
    closeModal();
    await openAutopilot({ refresh: hooks.refresh, keys, limit: keys.length, bookSource });
    return;
  }

  // 4. Fatto.
  const pending = r.pending ?? items.length;
  m.innerHTML = `${modalHead(`${ICONS.check} Pronti per Vinted`)}
    <div class="modal-body pkg">
      <p class="pkg-lead"><b>${fmtNum(r.added + r.updated)}</b> annunci in coda${r.kept ? ` · ${fmtNum(r.kept)} già pubblicati prima` : ''}</p>
      <p>In coda da pubblicare: <b>${fmtNum(pending)}</b></p>
      ${noDesc || noPhoto ? `<p class="tiny muted">${[noDesc ? `${fmtNum(noDesc)} senza descrizione (la cerco su eBay quando compilo)` : '', noPhoto ? `${fmtNum(noPhoto)} senza foto` : ''].filter(Boolean).join(' · ')}</p>` : ''}
      ${zipNote ? `<p class="tiny muted">${esc(zipNote)}</p>` : ''}
      <p class="tiny muted">Puoi compilare e pubblicare a mano, oppure avviare Duo AI su questo lotto. Il pilota usa l’archivio già salvato e si ferma al numero scelto.</p>
    </div>
    <div class="modal-foot"><button class="btn" id="pkg-queue">${ICONS.list}Vedi la coda</button><button class="btn" id="pkg-publish">${ICONS.send}Pubblica a mano</button><button class="btn primary" id="pkg-auto">${ICONS.sparkle}Duo AI · Pilota automatico</button></div>`;
  m.querySelector('#pkg-queue').addEventListener('click', () => { closeModal(); openQueue(); });
  m.querySelector('#pkg-publish').addEventListener('click', () => { closeModal(); publishOnVinted(); });
  m.querySelector('#pkg-auto').addEventListener('click', () => { closeModal(); openAutopilot({ keys: items.map((i) => i.key), limit: items.length, bookSource }); });
  await hooks.refresh();
  if ($('#modal-root')?.innerHTML === '') toast(`${fmtNum(r.added + r.updated)} annunci pronti per Vinted`, 'ok');
}
