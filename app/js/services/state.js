// Stato in memoria dell'interfaccia, ricaricato dal database quando i dati cambiano.

import * as repo from '../db/repo.js';
import { FINAL_STATES } from './listing-status.js';
import { profilesOf } from './profile-sync.js';
import { toDelete, readFreshness, lastImportAt } from './to-delete.js';
import { disappeared } from './disappeared.js';
import { isOther, ownListings, ownMatches } from './accounts.js';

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
  lastAutomaticAttempt: null,
  lastCompleteRead: null,
  profileReads: null,
  keep: new Set(), // annunci da tenere anche se il doppio è venduto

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
  const [listings, matches, decisions, settings, imports, lastAnalysis, lastStatusCheck, lastProfileSync, lastUpdate, deletedLog, movedToExtension, lastCompleteRead, keep, lastAutomaticAttempt, profileReads] = await Promise.all([
    repo.getAllListings(), repo.getAllMatches(), repo.getAllDecisions(), repo.loadSettings(), repo.listImports(), repo.getMeta('lastAnalysis'),
    repo.getMeta('lastStatusCheck'), repo.getMeta('lastProfileSync'), repo.getMeta('lastUpdate'), repo.getMeta('deletedLog'), repo.getMeta('movedToExtension'),
    repo.getMeta('lastCompleteRead'), loadKeep(), repo.getMeta('lastAutomaticAttempt'), repo.getMeta('profileReads'),
  ]);
  state.movedToExtension = movedToExtension;
  state.lastCompleteRead = lastCompleteRead || {};
  state.profileReads = profileReads || {};
  state.keep = new Set(keep);
  state.lastStatusCheck = lastStatusCheck;
  state.lastProfileSync = lastProfileSync;
  state.lastUpdate = lastUpdate;
  state.lastAutomaticAttempt = lastAutomaticAttempt;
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
  // Gli annunci di un altro account restano in archivio, fuori da tutti gli elenchi.
  const own = ownListings(state.listings);
  for (const m of ownMatches(state.matches, state.listings)) {
    if (m.status === 'rejected') continue;
    if (m.status === 'confirmed' || m.score >= t.probable) accepted.push(m);
    else if (m.score >= t.possible) review.push(m);
  }
  accepted.sort((a, b) => (b.status === 'confirmed') - (a.status === 'confirmed') || b.score - a.score);
  review.sort((a, b) => b.score - a.score);
  const matchOf = new Map(); const reviewOf = new Map();
  for (const m of accepted) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
  for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
  const ebay = own.filter((l) => l.platform === 'ebay');
  const vinted = own.filter((l) => l.platform === 'vinted');
  const others = own.filter((l) => l.platform !== 'ebay' && l.platform !== 'vinted');
  const analyzedAt = state.lastAnalysis?.at || '';
  const notAnalyzed = own.filter((l) => !analyzedAt || (l.updatedAt || '') > analyzedAt).length;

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

  // In vendita da una parte e non dall'altra: da cancellare (to-delete.js).
  const profiles = profilesOf(state.settings);
  const fresh = Object.fromEntries(['ebay', 'vinted'].map((p) => [p, readFreshness({
    platform: p, lastCompleteRead: state.lastCompleteRead, hasProfile: profiles[p].length > 0, lastImportAt: lastImportAt(state.imports, p),
  })]));
  const cleanup = { ...toDelete({ listings: own, view: { matchOf, reviewOf }, keep: state.keep }), fresh };

  // Spariti dall'ultimo controllo («Verifiche», disappeared.js).
  const gone = disappeared({ listings: own, view: { matchOf, reviewOf }, keep: state.keep, lastCompleteRead: state.lastCompleteRead, reads: state.profileReads });

  state.view = {
    cleanup, gone,
    availability, closedOnOneSide, closedOnOneSideIds,
    accepted, review, matchOf, reviewOf,
    ebay, vinted, others,
    soloEbay: ebay.filter((l) => !matchOf.has(l.id)),
    soloVinted: vinted.filter((l) => !matchOf.has(l.id)),
    rejected: [...state.decisions.values()].filter((d) => d.decision === 'rejected'),
    items: own.length - accepted.length,
    own: own.length, otherAccount: state.listings.filter(isOther).length,
    notAnalyzed,
    hashPending: own.filter((l) => l.hashStatus === 'pending').length,
    hashErrors: own.filter((l) => l.hashStatus === 'error' || l.hashStatus === 'partial').length,
  };
}

// Annunci da tenere (meta «keep»); fino alla 1.6.1 c'erano solo quelli Vinted, in «vintedKeep».
export async function loadKeep() {
  const [keep, legacy] = await Promise.all([repo.getMeta('keep'), repo.getMeta('vintedKeep')]);
  return [...new Set([...(Array.isArray(keep) ? keep : []), ...(Array.isArray(legacy) ? legacy : [])])];
}

export async function saveKeep(ids) {
  await repo.setMeta('keep', [...ids]);
  await repo.setMeta('vintedKeep', []);
}

export const statusOfListing = (id) => {
  if (state.view.matchOf.has(id)) return 'duplicate';
  if (state.view.reviewOf.has(id)) return 'review';
  return 'single';
};
