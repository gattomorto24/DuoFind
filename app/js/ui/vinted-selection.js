import { esc, fmtNum, ICONS } from '../lib/dom.js';
import { state } from '../services/state.js';
import { batchCandidates } from '../services/vinted-batch.js';
import { openVintedPackage } from './vinted-package-ui.js';

const STORAGE_KEY = 'duofind.vintedSelection';
let selection = new Set();

export function selectedForVinted() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) selection = new Set(saved.filter((id) => typeof id === 'string'));
  } catch { /* mantiene la selezione in memoria */ }
  return selection;
}

export function changeVintedSelection(ids, checked) {
  const saved = selectedForVinted();
  for (const id of ids) {
    if (checked) saved.add(id);
    else saved.delete(id);
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify([...saved])); } catch { /* resta disponibile in questa pagina */ }
}

export function vintedEligibleIds() {
  return new Set(batchCandidates(state.listings, {
    matches: state.matches, settings: state.settings,
    inQueue: new Set(Object.keys(state.vintedQueue?.keys || {})),
  }).map((l) => l.id));
}

export function vintedCheckbox(id, selected, eligible) {
  const enabled = eligible.has(id);
  return `<input type="checkbox" data-vinted-select="${esc(id)}" ${!enabled ? 'disabled' : selected.has(id) ? 'checked' : ''} aria-label="Seleziona per Vinted"${enabled ? '' : ' title="Non disponibile per la preparazione su Vinted"'}>`;
}

export const vintedPrepareButton = () => `<button type="button" class="btn primary" data-prepare-selection disabled>${ICONS.send}<span>Prepara per Vinted</span></button>`;

export function updateVintedPrepareButton(main, eligible) {
  const button = main.querySelector('[data-prepare-selection]');
  if (!button) return;
  const count = [...selectedForVinted()].filter((id) => eligible.has(id)).length;
  button.disabled = !state.extension.available || !count;
  button.querySelector('span').textContent = count ? `Prepara per Vinted (${fmtNum(count)})` : 'Prepara per Vinted';
}

export function wireVintedPrepareButton(main) {
  main.querySelector('[data-prepare-selection]')?.addEventListener('click', () => {
    const eligible = vintedEligibleIds();
    const ids = [...selectedForVinted()].filter((id) => eligible.has(id));
    if (ids.length && state.extension.available) openVintedPackage({ ids });
  });
}
