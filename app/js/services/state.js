// Stato in memoria dell'interfaccia, ricaricato dal database quando i dati cambiano.

import * as repo from '../db/repo.js';
import { FINAL_STATES } from './listing-status.js';

export const state = {
  loaded: false,
  listings: [],
  byId: new Map(),
  matches: [],
  decisions: new Map(),
  settings: null,
  imports: [],
  lastAnalysis: null,
  lastStatusCheck: null,
  lastProfileSync: null,
  lastUpdate: null,
  movedToExtension: null,
  vintedQueue: null,
  deletedLog: [],
  extension: { available: false, mode: 'none' },
  view: {},
};

const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const emit = () => listeners.forEach((fn) => { try { fn(state); } catch (e) { console.error(e); } });

export async function loadState() {
  const [listings, matches, decisions, settings, imports, lastAnalysis, lastStatusCheck, lastProfileSync, lastUpdate, deletedLog, movedToExtension] = await Promise.all([
    repo.getAllListings(), repo.getAllMatches(), repo.getAllDecisions(), repo.loadSettings(), repo.listImports(), repo.getMeta('lastAnalysis'),
    repo.getMeta('lastStatusCheck'), repo.getMeta('lastProfileSync'), repo.getMeta('lastUpdate'), repo.getMeta('deletedLog'), repo.getMeta('movedToExtension'),
  ]);
  state.movedToExtension = movedToExtension;
  state.lastStatusCheck = lastStatusCheck;
  state.lastProfileSync = lastProfileSync;
  state.lastUpdate = lastUpdate;
  state.deletedLog = deletedLog || [];
  state.listings = listings;
  state.byId = new Map(listings.map((l) => [l.id, l]));
  state.matches = matches.filter((m) => state.byId.has(m.aId) && state.byId.has(m.bId));
  state.decisions = new Map(decisions.map((d) => [d.key, d]));
  state.settings = settings;
  state.imports = imports.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  state.lastAnalysis = lastAnalysis;
  state.loaded = true;
  derive();
  emit();
}

// Classificazione: duplicati, da verificare, solo eBay, solo Vinted.
export function derive() {
  const t = state.settings.thresholds;
  const accepted = []; const review = [];
  for (const m of state.matches) {
    if (m.status === 'rejected') continue;
    if (m.status === 'confirmed' || m.score >= t.probable) accepted.push(m);
    else if (m.score >= t.possible) review.push(m);
  }
  accepted.sort((a, b) => (b.status === 'confirmed') - (a.status === 'confirmed') || b.score - a.score);
  review.sort((a, b) => b.score - a.score);
  const matchOf = new Map(); const reviewOf = new Map();
  for (const m of accepted) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
  for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
  const ebay = state.listings.filter((l) => l.platform === 'ebay');
  const vinted = state.listings.filter((l) => l.platform === 'vinted');
  const others = state.listings.filter((l) => l.platform !== 'ebay' && l.platform !== 'vinted');
  const analyzedAt = state.lastAnalysis?.at || '';
  const notAnalyzed = state.listings.filter((l) => !analyzedAt || (l.updatedAt || '') > analyzedAt).length;

  // Stato online: conteggi e duplicati in cui un annuncio è chiuso (venduto,
  // terminato, rimosso) mentre l'altro risulta ancora in vendita.
  const availability = { ebay: {}, vinted: {} };
  for (const l of state.listings) {
    if (!availability[l.platform]) continue;
    const k = l.availability?.state || 'unchecked';
    availability[l.platform][k] = (availability[l.platform][k] || 0) + 1;
  }
  const closedOnOneSide = [];
  for (const m of accepted) {
    const a = state.byId.get(m.aId); const b = state.byId.get(m.bId);
    const fa = FINAL_STATES.has(a?.availability?.state); const fb = FINAL_STATES.has(b?.availability?.state);
    if (fa !== fb) closedOnOneSide.push({ match: m, closed: fa ? a : b, open: fa ? b : a });
  }
  const closedOnOneSideIds = new Set(closedOnOneSide.map((x) => x.open.id));

  state.view = {
    availability, closedOnOneSide, closedOnOneSideIds,
    accepted, review, matchOf, reviewOf,
    ebay, vinted, others,
    soloEbay: ebay.filter((l) => !matchOf.has(l.id)),
    soloVinted: vinted.filter((l) => !matchOf.has(l.id)),
    rejected: [...state.decisions.values()].filter((d) => d.decision === 'rejected'),
    items: state.listings.length - accepted.length,
    notAnalyzed,
    hashPending: state.listings.filter((l) => l.hashStatus === 'pending').length,
    hashErrors: state.listings.filter((l) => l.hashStatus === 'error' || l.hashStatus === 'partial').length,
  };
}

export const statusOfListing = (id) => {
  if (state.view.matchOf.has(id)) return 'duplicate';
  if (state.view.reviewOf.has(id)) return 'review';
  return 'single';
};
