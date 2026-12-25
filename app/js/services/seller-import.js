// Importazione delle inserzioni in vendita di un venditore eBay dalla sua
// pagina pubblica "Articoli in vendita" (tramite l'estensione, con lo stesso
// lettore dei profili: vedi readEbayProfile).

import * as repo from '../db/repo.js';
import { request as extensionRequest } from './extension-client.js';
import { parseSellerInput } from '../import/ebay-seller.js';
import { buildRecord } from '../import/records.js';
import { readEbayProfile } from './profile-sync.js';
import { pageDelay } from '../engine/defaults.js';

const KEYS = ['platform', 'externalId', 'url', 'title', 'price', 'condition', 'images'];
const MAPPING = Object.fromEntries(KEYS.map((k) => [k, k]));
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {string} input link al profilo eBay o nome utente
 * @param {{settings: object, onProgress?: Function, request?: Function, sleep?: Function}} opts
 */
export async function importFromEbaySeller(input, { settings, onProgress = () => {}, request = extensionRequest, sleep = sleepMs } = {}) {
  const who = parseSellerInput(input);
  if (who.error) throw new Error(who.error);
  // Le pagine eBay vengono aperte dall'estensione in una finestra ridotta a
  // icona: a fine lettura (anche in caso di errore) la si chiude.
  let read;
  try {
    read = await readEbayProfile(who, { request, sleep, delayMs: pageDelay(settings, 'ebay'), onProgress: (label, seen) => onProgress({ label, done: seen?.found || 0, total: seen?.total || 0 }) });
  } finally {
    try { await request('closeChecker', {}, 10000); } catch { /* non critico */ }
  }
  if (read.error) throw new Error(read.error);
  const { total, otherSellers, pages } = read;
  const found = new Map(read.items.map((it) => [it.externalId, it]));
  if (!found.size) {
    throw new Error(`Nessuna inserzione in vendita trovata per «${who.user}» su ${who.domain}. Controlla il nome utente: è quello del link ${who.domain}/usr/…`);
  }

  // Annunci: titolo, prezzo, condizione e foto principale (le altre foto e la
  // descrizione si aggiungono con l'estensione o con la verifica dello stato).
  const records = []; const errors = [];
  for (const it of found.values()) {
    const b = buildRecord({ platform: 'ebay', externalId: it.externalId, url: it.url, title: it.title, price: it.price, condition: it.condition, images: it.images }, MAPPING, { platform: 'ebay', source: 'ebay-seller' });
    if (b.error) errors.push(`${it.externalId}: ${b.error}`); else records.push(b.record);
  }
  const existing = await Promise.all(records.map((r) => repo.getListing(r.id)));
  records.forEach((r, i) => { if (existing[i]?.photos?.length) delete r.photos; }); // non sostituisce foto già note

  const fileName = `Inserzioni di ${who.user} (${who.domain})`;
  const importId = await repo.addImport({ source: 'profilo eBay', platform: 'ebay', fileName, status: 'in corso', counts: { rows: records.length } });
  const res = await repo.upsertListings(records, { importId, source: 'ebay-seller' });
  // Comparire nell'elenco "Articoli in vendita" significa essere in vendita adesso.
  const now = new Date().toISOString();
  await repo.setAvailability(records.map((r) => [r.id, {
    state: 'active', detail: `eBay: fra gli articoli in vendita di ${who.user}`, checkedAt: now, method: 'seller-list', evidence: ['elenco del venditore'],
  }]));

  const inList = new Set(records.map((r) => r.id));
  const notInList = (await repo.getAllListings()).filter((l) => l.platform === 'ebay' && l.externalId && !inList.has(l.id));
  const summary = {
    id: importId, date: now, source: 'profilo eBay', platform: 'ebay', fileName, status: 'completata',
    counts: { rows: found.size, added: res.added, updated: res.updated, unchanged: res.unchanged, errors: errors.length },
    errors: errors.slice(0, 30),
  };
  await repo.updateImport(summary);
  return { ...summary, user: who.user, domain: who.domain, total, pages, otherSellers, notInList: notInList.map((l) => l.id) };
}
