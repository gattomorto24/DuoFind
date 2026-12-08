// Menu a tendina dell'interfaccia 2.0: un pulsante che apre un elenco di
// comandi, ciascuno con la sua icona. Le voci sono pulsanti normali con i
// loro attributi (id, data-…): la pagina collega i clic come ha sempre fatto,
// il menu si apre, si chiude e si usa da tastiera da solo.

import { esc, ICONS } from '../lib/dom.js';

let seq = 0;

/**
 * Voci: { icon, label, sub, attrs, danger, disabled, title, href, file, kbd }
 * oppure '-' (separatore) oppure { heading }. `file`: un <input type=file>
 * dentro la voce (la voce diventa la sua etichetta).
 */
export function menuItemsHtml(items) {
  return items.filter(Boolean).map((it) => {
    if (it === '-') return '<div class="mn-sep" role="separator"></div>';
    if (it.heading) return `<div class="mn-head">${esc(it.heading)}</div>`;
    const inner = `${ICONS[it.icon] || '<span class="mn-noicon"></span>'}<span class="mn-text"><span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}`;
    const cls = `mn-item${it.danger ? ' danger' : ''}`;
    const title = it.title ? ` title="${esc(it.title)}"` : '';
    if (it.href) return `<a class="${cls}" role="menuitem" href="${esc(it.href)}"${title} ${it.attrs || ''}>${inner}</a>`;
    if (it.file) return `<label class="${cls}" role="menuitem" tabindex="0"${title} ${it.attrs || ''}>${inner}${it.file}</label>`;
    return `<button type="button" class="${cls}" role="menuitem"${it.disabled ? ' disabled' : ''}${title} ${it.attrs || ''}>${inner}</button>`;
  }).join('');
}

/**
 * Pulsante con menu. Senza `label` è un'icona (per esempio «⋯ Altro»):
 * in quel caso `title` dice cosa contiene.
 */
export function menuHtml({ label = '', icon = 'more', kind = '', title = '', items = [], align = 'end', cls = '' } = {}) {
  const id = `mn-${++seq}`;
  const toggle = label
    ? `<button type="button" class="btn ${kind}" data-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-controls="${id}"${title ? ` title="${esc(title)}"` : ''}>${ICONS[icon] || ''}<span>${esc(label)}</span>${ICONS.chevD}</button>`
    : `<button type="button" class="icon-btn mn-dots" data-menu-toggle aria-haspopup="menu" aria-expanded="false" aria-controls="${id}" title="${esc(title || 'Altro')}" aria-label="${esc(title || 'Altro')}">${ICONS[icon] || ICONS.more}</button>`;
  return `<div class="mn ${cls}" data-align="${align === 'start' ? 'start' : 'end'}">${toggle}<div class="mn-pop" id="${id}" role="menu" hidden>${menuItemsHtml(items)}</div></div>`;
}

// ---------------------------------------------------------------- Comportamento (uno per tutta la pagina)

const items = (pop) => [...pop.querySelectorAll('.mn-item:not([disabled]):not([aria-disabled="true"])')];

export function closeMenus(except = null) {
  document.querySelectorAll('.mn-pop:not([hidden])').forEach((pop) => {
    if (pop === except) return;
    pop.hidden = true;
    pop.parentElement?.querySelector('[data-menu-toggle]')?.setAttribute('aria-expanded', 'false');
  });
}

export function openMenu(toggle, { focus = true } = {}) {
  const pop = toggle.parentElement.querySelector('.mn-pop');
  if (!pop) return;
  closeMenus(pop);
  pop.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  // Sopra il pulsante se sotto non c'è spazio.
  pop.classList.remove('up');
  const r = pop.getBoundingClientRect();
  if (r.bottom > window.innerHeight - 8 && toggle.getBoundingClientRect().top > r.height + 16) pop.classList.add('up');
  // Da tastiera il fuoco va sulla prima voce; col mouse resta sul pulsante (frecce per scendere).
  if (focus) items(pop)[0]?.focus({ preventScroll: true });
}

if (typeof document !== 'undefined' && !window.__duofindMenus) {
  window.__duofindMenus = true;
  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('[data-menu-toggle]');
    if (toggle) {
      e.preventDefault();
      const pop = toggle.parentElement.querySelector('.mn-pop');
      if (pop?.hidden) openMenu(toggle, { focus: e.detail === 0 }); else closeMenus();
      return;
    }
    // Una voce scelta: il suo comando è già partito (o parte adesso, per le etichette dei file).
    if (e.target.closest('.mn-item')) { setTimeout(() => closeMenus(), 0); return; }
    if (!e.target.closest('.mn-pop')) closeMenus();
  });
  document.addEventListener('keydown', (e) => {
    const pop = document.querySelector('.mn-pop:not([hidden])');
    if (!pop) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      const toggle = pop.parentElement.querySelector('[data-menu-toggle]');
      closeMenus();
      toggle?.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const list = items(pop);
      const i = list.indexOf(document.activeElement);
      const next = e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
      list[next]?.focus();
    }
    if ((e.key === 'Enter' || e.key === ' ') && document.activeElement?.matches?.('label.mn-item')) {
      e.preventDefault();
      document.activeElement.click();
    }
  }, true);
  window.addEventListener('hashchange', () => closeMenus());
}
