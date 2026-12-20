// Componenti riutilizzabili dell'interfaccia.

import { esc, ICONS, fmtDate, fmtDateTime, relTime, $$, openModal, modalHead, closeModal, confirmDialog, guard, toast } from '../lib/dom.js';
import { formatCents } from '../engine/price.js';
import { LEVELS, levelOf } from '../engine/defaults.js';
import { platformLabel } from '../import/platforms.js';
import { state, statusOfListing } from '../services/state.js';
import { stateInfo, checkTarget } from '../services/listing-status.js';
import { checkStatusUI } from './status-runner.js';
import * as repo from '../db/repo.js';

// ---------------------------------------------------------------- Miniature

const thumbUrls = new Map();

// Imposta le immagini di <img data-thumb="id" data-url="..."> dentro `root`:
// prima la miniatura salvata in locale, altrimenti l'indirizzo originale.
export async function hydrateThumbs(root) {
  for (const img of $$('img[data-thumb], img[data-url]', root)) {
    const id = img.dataset.thumb;
    let url = id ? thumbUrls.get(id) : null;
    if (id && !url) {
      try {
        const rec = await repo.getImage(id);
        if (rec?.blob) { url = URL.createObjectURL(rec.blob); thumbUrls.set(id, url); }
      } catch { /* ignora */ }
    }
    if (!url && img.dataset.url) url = img.dataset.url;
    if (url) {
      img.src = url;
      img.onerror = () => { img.replaceWith(placeholder()); };
    } else img.replaceWith(placeholder());
  }
}

function placeholder(cls = 'thumb-ph') {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = ICONS.image;
  return d;
}

export function coverHtml(l, cls = 'thumb') {
  const p = (l.photos || [])[0];
  if (!p) return `<div class="thumb-ph" title="Nessuna foto">${ICONS.image}</div>`;
  const local = p.thumbId || p.fileId;
  return `<img class="${cls}" alt="" loading="lazy" referrerpolicy="no-referrer" ${local ? `data-thumb="${esc(local)}"` : ''} ${p.url ? `data-url="${esc(p.url)}"` : ''}>`;
}

// ---------------------------------------------------------------- Badge

export const platformBadge = (p) => `<span class="pf ${esc(p)}">${esc(platformLabel(p))}</span>`;

export function levelBadge(score, status) {
  if (status === 'confirmed') return `<span class="lvl confirmed">${ICONS.check}Confermato</span>`;
  if (status === 'rejected') return `<span class="lvl rejected">${ICONS.x}Rifiutato</span>`;
  const lv = levelOf(score, state.settings.thresholds);
  const icon = lv === 'very-high' ? ICONS.check : lv === 'probable' ? ICONS.copy : lv === 'possible' ? ICONS.review : ICONS.minus;
  return `<span class="lvl ${lv}">${icon}${LEVELS[lv].short}</span>`;
}

export function statusBadge(id) {
  const s = statusOfListing(id);
  if (s === 'duplicate') return `<span class="lvl probable">${ICONS.copy}Duplicato</span>`;
  if (s === 'review') return `<span class="lvl possible">${ICONS.review}Da verificare</span>`;
  return '<span class="lvl weak">Singolo</span>';
}

// Stato online verificato (attivo, venduto…): icona + testo, mai solo colore.
const AV_ICON = { good: ICONS.check, warn: ICONS.alert, off: ICONS.minus, err: ICONS.alert };
export function availabilityTitle(l) {
  const a = l.availability;
  if (!a || !a.state) {
    const base = checkTarget(l) ? 'Stato online non ancora verificato' : 'Stato non verificabile: manca l\'ID dell\'annuncio';
    return a?.lastError ? `${base}. Ultimo tentativo (${fmtDateTime(a.lastError.at)}): ${a.lastError.detail}` : base;
  }
  const st = stateInfo(a.state);
  return [
    `${st.label}: ${a.detail || st.hint}`,
    `Verificato ${fmtDateTime(a.checkedAt)}`,
    a.previous ? `prima: ${stateInfo(a.previous).label.toLowerCase()}` : '',
    a.lastError ? `Ultimo tentativo non riuscito (${fmtDateTime(a.lastError.at)}): ${a.lastError.detail}` : '',
  ].filter(Boolean).join(' · ');
}

export function availabilityBadge(l, { when = false } = {}) {
  const a = l.availability;
  if (!a || !a.state) return `<span class="av none" title="${esc(availabilityTitle(l))}">${a?.lastError ? ICONS.alert : ''}${checkTarget(l) ? 'Non verificato' : 'n.d.'}</span>`;
  const st = stateInfo(a.state);
  return `<span class="av ${st.tone}" title="${esc(availabilityTitle(l))}">${AV_ICON[st.tone] || ''}${esc(st.label)}${a.lastError ? ' <span aria-label="ultimo tentativo non riuscito">⚠</span>' : ''}</span>${when ? ` <span class="tiny muted">${esc(relTime(a.checkedAt))}</span>` : ''}`;
}

export function photoStatus(l) {
  const n = (l.photos || []).length;
  const ok = (l.photos || []).filter((p) => p.h).length;
  const err = (l.photos || []).filter((p) => !p.h && p.err).length;
  if (!n) return '<span class="muted small">nessuna</span>';
  const title = err ? esc((l.photos.find((p) => p.err) || {}).err) : '';
  return `<span class="small num" title="${title}">${ok}/${n}${err ? ` <span style="color:var(--critical-text)">⚠</span>` : l.hashStatus === 'pending' ? ' <span class="muted">…</span>' : ''}</span>`;
}

export const money = (l) => formatCents(l.price, l.currency);

// ---------------------------------------------------------------- Paginazione

export function pagerHtml(page, pageSize, total) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? page * pageSize + 1 : 0;
  const to = Math.min(total, (page + 1) * pageSize);
  return `<div class="pager"><span class="num">${from}–${to} di ${total}</span><div class="btns">
    <button class="btn sm" data-page="${page - 1}" ${page <= 0 ? 'disabled' : ''} aria-label="Pagina precedente">${ICONS.chevL}</button>
    <span class="num" style="align-self:center">${page + 1} / ${pages}</span>
    <button class="btn sm" data-page="${page + 1}" ${page >= pages - 1 ? 'disabled' : ''} aria-label="Pagina successiva">${ICONS.chevR}</button></div></div>`;
}

export function emptyState(icon, title, text, action = '') {
  return `<div class="empty">${ICONS[icon] || ''}<h3>${title}</h3><p>${text}</p>${action}</div>`;
}

// ---------------------------------------------------------------- Scheda corrispondenza

function sideHtml(l) {
  if (!l) return '<div class="side"><div class="photo"></div><div class="info muted">Annuncio non più presente</div></div>';
  return `<div class="side">
    <div class="photo">${coverHtml(l, 'thumb lg')}</div>
    <div class="info">
      <div>${platformBadge(l.platform)} ${l.externalId ? `<span class="muted tiny num">#${esc(l.externalId)}</span>` : ''}</div>
      <div class="title" title="${esc(l.title || '')}">${esc(l.title || '(senza titolo)')}</div>
      <div class="price num">${money(l)} ${availabilityBadge(l)}</div>
      <div class="meta">${l.publishedAt ? `Pubblicato ${fmtDate(l.publishedAt)} · ` : ''}${(l.photos || []).length} foto</div>
      <div class="meta">${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Apri su ${esc(platformLabel(l.platform))} ${ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')}</a> · ` : ''}<a href="#" data-detail="${esc(l.id)}">Dettagli</a></div>
    </div></div>`;
}

const COMPONENT_LABELS = { photo: 'Foto', title: 'Titolo', desc: 'Descrizione', price: 'Prezzo' };
const reasonIcon = { plus: ICONS.plus, minus: ICONS.minus, info: ICONS.info };

export function matchCardHtml(m, selection = '') {
  const a = state.byId.get(m.aId); const b = state.byId.get(m.bId);
  const comps = m.components || {};
  const decided = m.status === 'confirmed' || m.status === 'rejected';
  return `<article class="match ${esc(m.status)}" data-match="${esc(m.id)}">
    <div class="match-head">
      <div class="score num" style="--p:${Math.max(0, Math.min(100, Number(m.score) || 0))}" title="Punteggio ${m.score} su 100">${m.score}<small>/100</small></div>
      ${levelBadge(m.score, m.status)}
      ${m.status === 'auto' ? '<span class="badge">automatico</span>' : ''}
      ${m.manual ? '<span class="badge">collegato a mano</span>' : ''}
      <div class="spacer"></div>
      <div class="actions">
        ${selection}
        ${m.status !== 'confirmed' ? `<button class="btn sm good" data-act="confirm">${ICONS.check}Conferma</button>` : ''}
        ${m.status !== 'rejected' ? `<button class="btn sm bad" data-act="reject">${ICONS.x}Rifiuta</button>` : ''}
        ${decided ? `<button class="btn sm ghost" data-act="undo">${ICONS.undo}Annulla decisione</button>` : ''}
      </div>
    </div>
    <div class="match-body">${sideHtml(a)}${sideHtml(b)}</div>
    <div class="match-foot">
      <ul class="reasons">${(m.reasons || []).map((r) => `<li class="${esc(r.kind)}">${reasonIcon[r.kind] || ''}<span>${esc(r.text)}</span></li>`).join('')}</ul>
      <div class="bars">${Object.entries(COMPONENT_LABELS).map(([k, label]) => {
    const v = comps[k];
    const na = v === null || v === undefined;
    return `<div class="bar-row"><span class="muted">${label}</span><div class="meter${na ? ' na' : ''}" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${na ? 0 : Math.round(v * 100)}">${na ? '' : `<span style="width:${Math.round(v * 100)}%"></span>`}</div><span class="num small">${na ? 'n.d.' : `${Math.round(v * 100)}%`}</span></div>`;
  }).join('')}<p class="tiny muted" style="margin:4px 0 0">Pesi: foto ${state.settings.weights.photo} · titolo ${state.settings.weights.title} · descrizione ${state.settings.weights.desc} · prezzo ${state.settings.weights.price}${m.base !== undefined && m.base !== m.score ? ` · punteggio di base ${m.base}` : ''}</p></div>
    </div>
  </article>`;
}

// Collega i pulsanti delle schede di corrispondenza.
export function wireMatchCards(root, onChange) {
  root.addEventListener('click', async (e) => {
    const det = e.target.closest('[data-detail]');
    if (det) { e.preventDefault(); listingDetail(det.dataset.detail); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const card = btn.closest('[data-match]');
    const [ka, kb] = card.dataset.match.split('|');
    const m = state.matches.find((x) => x.id === card.dataset.match) || { aId: card.dataset.a || ka, bId: card.dataset.b || kb };
    if (!m.aId || !m.bId) return;
    btn.disabled = true;
    await guard(async () => {
      if (btn.dataset.act === 'confirm') { await repo.setDecision(m.aId, m.bId, 'confirmed', m); toast('Corrispondenza confermata: verrà mantenuta nelle prossime analisi', 'ok'); }
      if (btn.dataset.act === 'reject') { await repo.setDecision(m.aId, m.bId, 'rejected', m); toast('Corrispondenza rifiutata: non verrà più proposta'); }
      if (btn.dataset.act === 'undo') { await repo.removeDecision(m.aId, m.bId); toast('Decisione annullata'); }
      await onChange();
    });
    btn.disabled = false;
  });
}

// ---------------------------------------------------------------- Dettaglio annuncio

export function listingDetail(id, { onChange } = {}) {
  const l = state.byId.get(id);
  if (!l) { toast('Annuncio non trovato', 'err'); return; }
  const m = state.view.matchOf.get(id) || state.view.reviewOf.get(id);
  const other = m ? state.byId.get(m.aId === id ? m.bId : m.aId) : null;
  const rows = [
    ['Piattaforma', platformBadge(l.platform)], ['ID annuncio', esc(l.externalId || '–')], ['Prezzo', money(l)],
    ['Pubblicato', fmtDate(l.publishedAt)], ['Marca', esc(l.brand || '–')], ['Taglia', esc(l.size || '–')], ['Colore', esc(l.color || '–')],
    ['Condizione', esc(l.condition || '–')], ['Categoria', esc(l.category || '–')], ['SKU', esc(l.sku || '–')],
    ['Origine', esc(l.source || '–')], ['Aggiornato', fmtDate(l.updatedAt)],
    ['Link', l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.url)}</a>` : '–'],
    ['Esito', `${statusBadge(id)}${other ? ` con <a href="#" data-detail="${esc(other.id)}">${esc(other.title || other.id)}</a> (${m.score}/100)` : ''}`],
    ['Stato online', `${availabilityBadge(l)} <span class="small muted">${esc(availabilityTitle(l))}</span>${checkTarget(l) ? ` <button class="btn sm" id="d-check">${ICONS.review}Verifica ora</button>` : ''}`],
  ];
  const modal = openModal(`${modalHead(esc(l.title || '(senza titolo)'), l.incomplete ? 'Annuncio da completare: apri il link e acquisiscilo con l\'estensione, oppure reimportalo da file.' : '')}
    <div class="modal-body">
      <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      <h3 style="margin:18px 0 8px">Foto (${(l.photos || []).length})</h3>
      ${(l.photos || []).length ? `<div class="photos-grid">${l.photos.map((p, i) => `<figure>
        <img alt="" referrerpolicy="no-referrer" ${p.fileId || p.thumbId ? `data-thumb="${esc(p.fileId || p.thumbId)}"` : ''} ${p.url ? `data-url="${esc(p.url)}"` : ''}>
        <figcaption title="${esc(p.err || p.ferr || '')}">${p.h ? 'analizzata' : p.err ? 'errore' : i >= state.settings.image.maxPerListing ? 'non analizzata' : 'in attesa'}${p.fileId ? ' · sul PC' : ''}</figcaption></figure>`).join('')}</div>`
    : `<p class="muted">Nessuna foto${checkTarget(l) && !l.photosCheckedAt ? ': DuoFind le leggerà dalla pagina dell\'annuncio durante i prossimi aggiornamenti automatici' : '. Per confrontare le immagini, importa un file con le foto o acquisisci l\'annuncio con l\'estensione'}.</p>`}
      ${(l.photos || []).some((p) => p.err) ? `<div class="note warn" style="margin-top:10px">${esc(l.photos.filter((p) => p.err).map((p) => p.err).slice(0, 3).join(' · '))}</div>` : ''}
      ${l.description ? `<h3 style="margin:18px 0 8px">Descrizione</h3><p class="small" style="white-space:pre-wrap">${esc(l.description)}</p>` : ''}
    </div>
    <div class="modal-foot">
      <button class="btn bad" id="d-del">${ICONS.trash}Elimina annuncio</button>
      ${(l.photos || []).some((p) => p.err) ? `<button class="btn" id="d-retry">${ICONS.play}Riprova le foto</button>` : ''}
      <span style="flex:1"></span>
      <button class="btn primary" data-close>Chiudi</button>
    </div>`, { wide: true });
  hydrateThumbs(modal);
  modal.addEventListener('click', (e) => {
    const det = e.target.closest('[data-detail]');
    if (det) { e.preventDefault(); listingDetail(det.dataset.detail, { onChange }); }
  });
  modal.querySelector('#d-check')?.addEventListener('click', async (e) => {
    e.target.closest('button').disabled = true;
    const r = await checkStatusUI([l]);
    if (r) { closeModal(); listingDetail(id, { onChange }); }
    else e.target.closest('button').disabled = false;
  });
  modal.querySelector('#d-del').addEventListener('click', async () => {
    const ok = await confirmDialog('Eliminare l\'annuncio?', `“${esc(l.title || l.id)}” verrà rimosso dal database locale di DuoFind (non dalla piattaforma). Le decisioni manuali restano salvate.`,
      [{ label: 'Annulla', value: false }, { label: 'Elimina', value: true, kind: 'bad' }]);
    if (!ok) return;
    await guard(async () => { await repo.deleteListings([l.id]); toast('Annuncio eliminato'); closeModal(); if (onChange) await onChange(); });
  });
  modal.querySelector('#d-retry')?.addEventListener('click', async () => {
    await guard(async () => {
      const fresh = await repo.getListing(l.id);
      fresh.photos = fresh.photos.map((p) => (p.h ? p : { ...p, err: null }));
      fresh.hashStatus = repo.hashStatusOf(fresh.photos);
      await repo.putListing(fresh);
      toast('Le foto verranno rianalizzate alla prossima analisi');
      closeModal();
      if (onChange) await onChange();
    });
  });
}
