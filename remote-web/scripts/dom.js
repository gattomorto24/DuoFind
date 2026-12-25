// HTML sicuro e aggiornamento senza rifare la pagina.
// html`...` protegge ogni valore inserito: i titoli degli annunci arrivano da
// fuori e non devono poter diventare codice.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const show = (v) => (v == null || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(show).join('') : esc(v));
export const html = (parts, ...values) => new Safe(parts.reduce((out, p, i) => out + show(values[i - 1]) + p));
/** Solo per testo scritto in questo progetto (icone). */
export const raw = (s) => new Safe(s);
/** Un indirizzo esterno da mettere in href o src: solo https. */
export const https = (url) => (/^https:\/\//i.test(String(url || '')) ? String(url) : '');

export const $ = (sel, root = document) => root.querySelector(sel);

/** Porta `el` a contenere `content` toccando solo quello che cambia: chi scrive, scorre o ha il fuoco non se ne accorge. */
export function render(el, content) {
  const t = document.createElement('template');
  t.innerHTML = String(content);
  children(el, t.content);
}
const keyOf = (n) => (n.nodeType === 1 ? n.getAttribute('data-row') : null);
const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && !keyOf(a) && !keyOf(b) && (a.id || '') === (b.id || '');
function children(from, to) {
  const keyed = new Map();
  for (const c of from.children) if (keyOf(c)) keyed.set(keyOf(c), c);
  let at = from.firstChild;
  for (const next of [...to.childNodes]) {
    const k = keyOf(next);
    let match = k ? keyed.get(k) : at && same(at, next) ? at : null;
    if (k) keyed.delete(k); // due righe con lo stesso nome restano due righe
    if (match && match.nodeName !== next.nodeName) match = null;
    if (!match) { from.insertBefore(next, at); continue; }
    if (match === at) at = at.nextSibling; else from.insertBefore(match, at);
    patch(match, next);
  }
  while (at) { const n = at.nextSibling; at.remove(); at = n; }
}
function patch(el, next) {
  if (el.nodeType !== 1) { if (el.nodeValue !== next.nodeValue) el.nodeValue = next.nodeValue; return; }
  const busy = el === document.activeElement;
  const keep = el.localName === 'details' || el.localName === 'dialog' ? 'open' : '';
  for (const { name } of [...el.attributes]) if (!next.hasAttribute(name) && name !== keep) { el.removeAttribute(name); if (name === 'checked') el.checked = false; }
  for (const { name, value } of next.attributes) {
    if (el.getAttribute(name) === value || name === keep) continue;
    el.setAttribute(name, value);
    if (name === 'value' && !busy) el.value = value;
    if (name === 'checked') el.checked = true;
  }
  if (el.localName === 'textarea') { if (!busy && el.defaultValue !== next.defaultValue) { el.defaultValue = next.defaultValue; el.value = next.defaultValue; } return; }
  children(el, next);
  if (el.localName === 'select' && !busy) { const s = el.querySelector('option[selected]'); if (s) el.value = s.value; }
}

const svg = (d) => raw(`<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`);
export const ICON = {
  home: svg('<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>'),
  live: svg('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
  queue: svg('<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  tag: svg('<path d="M12.6 2.6 21 11a2 2 0 0 1 0 2.8L13.8 21a2 2 0 0 1-2.8 0l-8.4-8.4A2 2 0 0 1 2 11.2V4a2 2 0 0 1 2-2h7.2a2 2 0 0 1 1.4.6z"/><circle cx="7.5" cy="7.5" r="1"/>'),
  computer: svg('<rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  log: svg('<path d="M12 8v5l3 2"/><path d="M3.1 11a9 9 0 1 1 .4 4M3 4v7h7"/>'),
  fix: svg('<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>'),
  settings: svg('<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>'),
  bell: svg('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>'),
  more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  play: svg('<path d="m7 4 13 8-13 8z"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  download: svg('<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>'),
  retry: svg('<path d="M12 3a9 9 0 1 0 9 9"/><path d="M21 3v6h-6"/>'),
  skip: svg('<path d="m5 4 10 8-10 8zM19 5v14"/>'),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  copy: svg('<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>'),
  up: svg('<path d="m6 15 6-6 6 6"/>'), down: svg('<path d="m6 9 6 6 6-6"/>'), right: svg('<path d="m9 6 6 6-6 6"/>'), left: svg('<path d="m15 6-6 6 6 6"/>'),
  grip: svg('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  camera: svg('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>'),
  external: svg('<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14 21 3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
};
export const LOGO = raw('<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="6" width="18" height="18" rx="5" fill="#257de0"/><rect x="12" y="9" width="18" height="18" rx="5" fill="#00a888" fill-opacity=".92"/></svg>');

export function toast(message, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el.textContent = message;
  const box = $('#toasts'); box.append(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), kind === 'bad' ? 7000 : 3500);
}
