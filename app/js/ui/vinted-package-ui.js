// "Prepara per Vinted": dagli annunci che hai solo su eBay a una coda pronta
// in CronoBridge (che compila il modulo di Vinted; pubblichi tu) e, se vuoi,
// a un file ZIP con foto e testi.

import { $, esc, ICONS, toast, guard, openModal, modalHead, closeModal, fmtNum, download, today } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { request, inExtension, fetchImageViaExtension } from '../services/extension-client.js';
import { packageCandidates, needsEnrichment, queueItemFromListing, buildPackageZip, PACKAGE_SIZES, KEY_PREFIX } from '../services/vinted-package.js';
import { startStatusCheck, statusCheckRunning } from '../services/status-check.js';
import { updateRunning } from '../services/auto-update.js';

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

const newestFirst = (a, b) => (b.publishedAt || b.updatedAt || '').localeCompare(a.publishedAt || a.updatedAt || '');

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
export async function openVintedPackage({ ids = null } = {}) {
  if (!state.extension.available) { toast('Serve l\'estensione DuoFind attiva in questo browser', 'err'); return; }
  await loadVintedQueue();
  const inQueue = new Set(Object.keys(state.vintedQueue?.keys || {}));
  const chosen = ids?.length
    ? ids.map((id) => state.byId.get(id)).filter((l) => l && l.platform === 'ebay' && l.title && !state.view.matchOf.has(l.id))
    : null;
  const pool = chosen || packageCandidates(state.listings, state.view, inQueue).sort(newestFirst);
  if (!pool.length) {
    toast(chosen ? 'Gli annunci scelti non sono annunci eBay da portare su Vinted' : 'Nessun annuncio da preparare: quelli solo su eBay sono già in coda o non più in vendita', 'err', 7000);
    return;
  }
  const sizes = PACKAGE_SIZES.filter((n) => n < pool.length);
  const m = openModal(`${modalHead(`${ICONS.send} Prepara per Vinted`)}
    <div class="modal-body pkg">
      <p class="pkg-lead">${chosen ? `<b>${fmtNum(pool.length)}</b> annunci scelti` : `<b>${fmtNum(pool.length)}</b> annunci sono su eBay ma non su Vinted`}</p>
      ${chosen ? '' : `<div class="seg" role="radiogroup" aria-label="Quanti">
        ${[...sizes, pool.length].map((n, i) => `<label><input type="radio" name="pkg-n" value="${n}" ${i === Math.min(1, sizes.length) ? 'checked' : ''}><span>${n === pool.length ? `Tutti (${fmtNum(n)})` : n}</span></label>`).join('')}
      </div>`}
      <label class="check"><input type="checkbox" id="pkg-zip"> Scarica anche un file ZIP con foto e testi</label>
      <p class="tiny muted">Foto, titolo, descrizione e prezzo arrivano da eBay. Su Vinted CronoBridge compila il modulo: controlli e pubblichi tu.</p>
      <div id="pkg-progress"></div>
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="pkg-go">${ICONS.send}Prepara</button></div>`);
  const ctl = { stopped: false };
  let check = null;
  m.querySelector('[data-close]').addEventListener('click', () => { ctl.stopped = true; check?.stop(); });
  const go = m.querySelector('#pkg-go');
  go.addEventListener('click', () => {
    go.disabled = true;
    const n = chosen ? pool.length : Number(m.querySelector('input[name="pkg-n"]:checked')?.value) || pool.length;
    const wantZip = m.querySelector('#pkg-zip').checked;
    guard(() => prepare(pool.slice(0, n), { wantZip, m, ctl, setCheck: (c) => { check = c; } })).finally(() => { go.disabled = false; });
  });
}

function progressHtml(label, done = 0, total = 0) {
  const pct = total ? Math.round((done / total) * 100) : null;
  return `<div class="pkg-step"><div class="label"><span><span class="spinner"></span> ${esc(label)}</span><span class="muted num">${total ? `${fmtNum(done)}/${fmtNum(total)}` : ''}</span></div>
    <div class="progress${pct === null ? ' indet' : ''}"><span style="width:${pct ?? 0}%"></span></div></div>`;
}

async function prepare(picked, { wantZip, m, ctl, setCheck }) {
  const box = m.querySelector('#pkg-progress');
  const show = (html) => { if (box.isConnected) box.innerHTML = html; };

  // 1. Descrizioni e foto mancanti: si apre la pagina eBay di quegli annunci.
  const need = picked.filter(needsEnrichment);
  if (need.length && !statusCheckRunning() && !updateRunning()) {
    const run = async () => {
      const c = startStatusCheck({ listings: need, settings: state.settings, onProgress: (p) => show(progressHtml('Leggo descrizioni e foto da eBay', p.done, p.total)) });
      setCheck(c);
      await c.done;
      setCheck(null);
    };
    show(progressHtml('Leggo descrizioni e foto da eBay', 0, need.length));
    if (navigator.locks?.request) await navigator.locks.request('duofind-status-check', { ifAvailable: true }, async (lock) => { if (lock) await run(); });
    else await run();
  }
  if (ctl.stopped) return;

  // 2. Coda di CronoBridge.
  show(progressHtml('Preparo gli annunci'));
  const fresh = (await Promise.all(picked.map((l) => repo.getListing(l.id)))).filter(Boolean);
  const items = fresh.map((l) => queueItemFromListing(l));
  const r = await request('cbQueueAdd', { items }, 30000);
  state.vintedQueue = { ...(state.vintedQueue || {}), ...r, keys: { ...(state.vintedQueue?.keys || {}), ...Object.fromEntries(items.map((i) => [i.key, 'pending'])) } };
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

  // 4. Fatto.
  const pending = r.pending ?? items.length;
  m.innerHTML = `${modalHead(`${ICONS.check} Pronti per Vinted`)}
    <div class="modal-body pkg">
      <p class="pkg-lead"><b>${fmtNum(r.added + r.updated)}</b> annunci in coda${r.kept ? ` · ${fmtNum(r.kept)} già pubblicati prima` : ''}</p>
      <p>In coda da pubblicare: <b>${fmtNum(pending)}</b></p>
      ${noDesc || noPhoto ? `<p class="tiny muted">${[noDesc ? `${fmtNum(noDesc)} senza descrizione (la cerco su eBay quando compilo)` : '', noPhoto ? `${fmtNum(noPhoto)} senza foto` : ''].filter(Boolean).join(' · ')}</p>` : ''}
      ${zipNote ? `<p class="tiny muted">${esc(zipNote)}</p>` : ''}
      <p class="tiny muted">Si apre Vinted con il primo annuncio già compilato. Controlla, pubblica e premi «Avanti» nel riquadro di CronoBridge: passa da solo al successivo.</p>
    </div>
    <div class="modal-foot"><button class="btn" id="pkg-queue">${ICONS.list}Vedi la coda</button><button class="btn" id="pkg-publish">${ICONS.send}Pubblica a mano</button><button class="btn primary" id="pkg-auto">${ICONS.sparkle}Duo AI · Pilota automatico</button></div>`;
  m.querySelector('#pkg-queue').addEventListener('click', () => { closeModal(); openQueue(); });
  m.querySelector('#pkg-publish').addEventListener('click', () => { closeModal(); publishOnVinted(); });
  m.querySelector('#pkg-auto').addEventListener('click', () => { closeModal(); openAutopilot(); });
  await hooks.refresh();
  if ($('#modal-root')?.innerHTML === '') toast(`${fmtNum(r.added + r.updated)} annunci pronti per Vinted`, 'ok');
}
