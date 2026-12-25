// Preparazione di un lotto chiesto da DuoFind Remote, nel documento nascosto:
// stessa strada del tasto di Duo AI (prepareVintedBatch), scelta degli annunci
// compresa. Qui non si parla con Supabase.
import * as repo from '../db/repo.js';
import { prepareVintedBatch, SOURCE_CATEGORIES } from './vinted-batch.js';
import { request } from './extension-client.js';
import { filterListings, SHOP_CATALOG } from '../../../extension/remote/catalog.js';

/** @returns {Promise<{keys: string[], added: number, warning?: string}>} warning: lotto più piccolo del previsto e perché */
export async function runRemoteTask({ source, limit }, { onProgress = () => {}, ctl = {} } = {}) {
  const settings = await repo.loadSettings();
  const common = { settings, limit, ctl, onProgress: (p) => onProgress(p.phase || '') };
  let result;
  if (source.kind === 'ebay_category') {
    const id = source.category_id || '';
    const category = SOURCE_CATEGORIES.find((c) => c.id === id) || { id, label: `Categoria eBay ${id}` };
    result = await prepareVintedBatch({ ...common, category });
  } else {
    let ids = source.ids;
    if (source.kind === 'filter') {
      const [listings, matches, shop, queue] = await Promise.all([repo.getAllListings(), repo.getAllMatches(), repo.getMeta(SHOP_CATALOG), request('cbQueue', {}, 8000)]);
      ids = filterListings({ listings, matches, settings, queue, shop }, source);
    }
    if (!ids?.length) throw new Error('Nessun annuncio in archivio con queste scelte.');
    result = await prepareVintedBatch({ ...common, ids });
  }
  return { keys: result.keys, added: result.result?.added || 0, ...(result.warning ? { warning: result.warning } : {}) };
}
