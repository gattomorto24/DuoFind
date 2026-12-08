// Ricerca rapida dell'interfaccia 2.0 (Ctrl+K, o il campo in alto): sezioni,
// comandi e annunci in un solo posto. Frecce per scegliere, Invio per aprire.

import { esc, ICONS, openModal, closeModal, fmtNum, debounce } from '../lib/dom.js';
import { state } from '../services/state.js';
import { coverHtml, platformBadge, money, hydrateThumbs, listingDetail } from './components.js';
import { buildActions, runAction, ACTION_GROUPS } from './actions.js';

/** Testo senza maiuscole né accenti. */
export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Quanto `text` corrisponde alla ricerca (0: per niente). Tutte le parole devono esserci. */
export function matchScore(query, text) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const t = norm(text);
  let score = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    score += i === 0 ? 3 : /[\s\-/(·]/.test(t[i - 1]) ? 2 : 1;
  }
  return score;
}

/** Risultati raggruppati: sezioni, comandi, annunci (questi solo da 2 lettere in su). */
export function paletteResults(query, { sections = [], actions = [], listings = [], maxListings = 8 } = {}) {
  const q = query.trim();
  const rank = (arr, text) => arr.map((x) => ({ x, s: matchScore(q, text(x)) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s).map((r) => r.x);
  const out = {
    sections: rank(sections, (s) => `${s.title} ${s.keywords || ''}`),
    actions: rank(actions, (a) => `${a.label} ${a.sub || ''} ${a.keywords || ''}`),
    listings: [],
    moreListings: 0,
  };
  if (!q) out.actions = actions.filter((a) => a.menu).slice(0, 8);
  if (q.length >= 2) {
    const hits = [];
    for (const l of listings) {
      const s = matchScore(q, `${l.title || ''} ${l.externalId || ''} ${l.brand || ''} ${l.sku || ''}`);
      if (s) hits.push({ l, s });
    }
    hits.sort((a, b) => b.s - a.s);
    out.listings = hits.slice(0, maxListings).map((h) => h.l);
    out.moreListings = Math.max(0, hits.length - maxListings);
  }
  return out;
}

/**
 * Apre la ricerca. `sections`: [{ title, icon, hash, keywords }].
 * `ctx`: i comandi dell'app (aggiorna, confronta…).
 */
export function openPalette(ctx, sections) {
  const m = openModal(`<div class="pal-search">${ICONS.search}<input type="text" id="pal-q" placeholder="Cerca annunci, sezioni e comandi…" autocomplete="off" spellcheck="false" aria-label="Cerca" role="combobox" aria-expanded="true" aria-controls="pal-list"><kbd>Esc</kbd></div>
    <div class="pal-list" id="pal-list" role="listbox"></div>
    <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> scegli</span><span><kbd>Invio</kbd> apri</span><span><kbd>Esc</kbd> chiudi</span></div>`);
  m.classList.add('palette');
  const input = m.querySelector('#pal-q');
  const listEl = m.querySelector('#pal-list');
  setTimeout(() => input.focus(), 0);
  const actions = buildActions(ctx);
  let items = [];
  let active = 0;

  const row = (icon, label, sub, extra = '') => `${icon}<span class="grow"><span class="ellipsis">${esc(label)}</span>${sub ? `<small class="ellipsis">${sub}</small>` : ''}</span>${extra}`;
  const draw = () => {
    const r = paletteResults(input.value, { sections, actions, listings: state.listings });
    items = [];
    const groups = [];
    if (r.sections.length) groups.push(['Vai a', r.sections.map((s) => ({ run: () => { location.hash = s.hash; }, html: row(ICONS[s.icon] || '', s.title, esc(s.sub || ''), s.count ? `<span class="pal-count num">${esc(s.count)}</span>` : '') }))]);
    for (const [g, title] of ACTION_GROUPS) {
      const list = r.actions.filter((a) => a.group === g);
      if (list.length) groups.push([input.value.trim() ? title : (groups.some(([t]) => t === 'Comandi') ? '' : 'Comandi'), list.map((a) => ({ run: () => runAction(ctx, a.id), disabled: !!a.disabled, html: row(ICONS[a.icon] || '', a.label, esc(a.disabled || a.sub || '')) }))]);
    }
    if (r.listings.length) {
      groups.push([`Annunci${r.moreListings ? ` (altri ${fmtNum(r.moreListings)}: scrivi di più)` : ''}`, r.listings.map((l) => ({
        run: () => listingDetail(l.id, { onChange: ctx.refresh }),
        html: `${coverHtml(l)}<span class="grow"><span class="ellipsis">${esc(l.title || '(senza titolo)')}</span><small>${platformBadge(l.platform)} ${money(l)}${l.externalId ? ` · #${esc(l.externalId)}` : ''}</small></span>`,
      }))]);
    }
    if (active >= groups.reduce((n, [, l]) => n + l.length, 0)) active = 0;
    let i = 0;
    listEl.innerHTML = groups.length ? groups.map(([title, list]) => `${title ? `<div class="pal-group">${esc(title)}</div>` : ''}${list.map((it) => {
      items.push(it);
      const k = i++;
      return `<button type="button" class="pal-item${k === active ? ' on' : ''}${it.disabled ? ' off' : ''}" role="option" aria-selected="${k === active}" data-i="${k}">${it.html}</button>`;
    }).join('')}`).join('')
      : `<div class="pal-empty">${ICONS.search}<p>Nessun risultato per «${esc(input.value)}».</p><p class="small muted">Prova con un'altra parola, oppure apri <a href="#/annunci">Tutti gli annunci</a>.</p></div>`;
    hydrateThumbs(listEl);
  };
  const pick = (k) => {
    const it = items[k];
    if (!it) return;
    closeModal();
    it.run();
  };
  const move = (d) => {
    if (!items.length) return;
    active = (active + d + items.length) % items.length;
    listEl.querySelectorAll('.pal-item').forEach((b) => { const on = Number(b.dataset.i) === active; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); if (on) b.scrollIntoView({ block: 'nearest' }); });
  };
  input.addEventListener('input', debounce(() => { active = 0; draw(); }, 60));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    if (e.key === 'Enter') { e.preventDefault(); pick(active); }
  });
  listEl.addEventListener('click', (e) => {
    const b = e.target.closest('.pal-item');
    if (b) pick(Number(b.dataset.i));
  });
  draw();
}
