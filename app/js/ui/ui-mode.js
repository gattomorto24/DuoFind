// Interfaccia di DuoFind: quella nuova (dalla 2.0) oppure «UI Legacy», quella
// fino alla 1.6. La scelta è nelle impostazioni (uiLegacy); l'indirizzo
// index.html?ui=legacy (o ?ui=nuova) la cambia anche senza aprire le
// Impostazioni, per esempio se la nuova interfaccia non si vedesse bene.

const PARAM = 'ui';
const LEGACY = new Set(['legacy', 'classica', 'vecchia']);
const MODERN = new Set(['modern', 'nuova']);

/** Richiesta dall'indirizzo: 'legacy', 'modern' o null. */
export function uiParam(search = '') {
  const v = new URLSearchParams(search).get(PARAM);
  if (v && LEGACY.has(v.toLowerCase())) return 'legacy';
  if (v && MODERN.has(v.toLowerCase())) return 'modern';
  return null;
}

/** Interfaccia da usare: l'indirizzo vince sulle impostazioni. */
export function uiModeOf(settings, search = '') {
  return uiParam(search) || (settings?.uiLegacy ? 'legacy' : 'modern');
}

export const isModern = () => document.documentElement.dataset.ui === 'modern';

export function applyUiMode(mode) {
  document.documentElement.dataset.ui = mode === 'legacy' ? 'legacy' : 'modern';
}

/** Toglie ?ui=… dall'indirizzo (la scelta ormai è salvata). */
export function dropUiParam() {
  const url = new URL(location.href);
  if (!url.searchParams.has(PARAM)) return;
  url.searchParams.delete(PARAM);
  history.replaceState(null, '', url.href);
}

/** Salva la scelta e ricarica la pagina con l'altra interfaccia. */
export async function setUiLegacy(on) {
  const [repo, { state }] = await Promise.all([import('../db/repo.js'), import('../services/state.js')]);
  const next = { ...state.settings, uiLegacy: !!on };
  await repo.saveSettings(next);
  state.settings = next;
  dropUiParam();
  location.reload();
}
