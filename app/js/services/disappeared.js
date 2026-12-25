// «Verifiche»: gli annunci che c'erano e all'ultimo controllo non ci sono più,
// divisi fra Vinted ed eBay (dalla 2.7). Per ognuno DuoFind guarda che cosa
// era, non solo il link:
//  - renewed: sulla stessa piattaforma c'è un annuncio con le stesse foto e lo
//    stesso titolo (engine/renewals.js): è stato rinnovato, non è sparito;
//  - check: c'è un annuncio che gli assomiglia, ma non abbastanza: decidi tu;
//  - pending: sparito dopo l'ultimo confronto, prima va confrontato;
//  - ask: non c'è più, ma sull'altra piattaforma è ancora in vendita: vuoi
//    toglierlo anche da lì?
//  - alone: non c'è più e dall'altra parte non c'è niente da togliere;
//  - kept: hai deciso di tenere in vendita il doppio.

import * as repo from '../db/repo.js';
import { GONE, isLive } from './to-delete.js';
import { renewalEnd } from '../engine/renewals.js';

export const GROUPS = ['ask', 'check', 'pending', 'renewed', 'alone', 'kept'];

/** Era in vendita e non lo è più (venduto, chiuso, rimosso o sparito dal profilo). */
export const isGone = (l) => !!GONE[l?.platform] && GONE[l.platform].has(l.availability?.state);

const time = (iso) => Date.parse(iso || '') || 0;
const sinceOf = (l) => l.availability?.since || l.availability?.checkedAt || null;
const twinId = (m, id) => (m.aId === id ? m.bId : m.aId);

/** Dati per il motore: quelli di `slim` più ciò che serve a riconoscere i rinnovati. */
export function goneInfo(listings, matches, thresholds) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const twin = new Map();
  for (const m of matches) {
    if (m.status !== 'confirmed' && !(m.status !== 'rejected' && m.score >= thresholds.probable)) continue;
    if (isLive(byId.get(m.bId))) twin.set(m.aId, m.bId);
    if (isLive(byId.get(m.aId))) twin.set(m.bId, m.aId);
  }
  return (l) => ({
    gone: isGone(l), goneSince: isGone(l) ? sinceOf(l) : null, createdAt: l.createdAt || null, twin: twin.get(l.id) || null,
    renewal: l.renewal || null, notRenewal: l.notRenewal || [],
  });
}

/** Salva sugli annunci spariti l'esito del confronto (e lo toglie da quelli tornati in vendita). */
export async function saveRenewals(listings, { renewals = [], carried = [] }) {
  const found = new Map(renewals.map((r) => [r.oldId, r]));
  const at = new Date().toISOString();
  const patches = [];
  for (const l of listings) {
    if (!isGone(l)) {
      if (l.renewal || l.renewalAt) patches.push([l.id, { renewal: null, renewalAt: null }]);
      continue;
    }
    const { oldId, ...r } = found.get(l.id) || {};
    const next = r.id ? { ...r, at: l.renewal?.id === r.id ? l.renewal.at || at : at } : null;
    if (!l.renewalAt || JSON.stringify(next) !== JSON.stringify(l.renewal || null)) patches.push([l.id, { renewal: next, renewalAt: at }]);
  }
  await repo.patchListings(patches);
  if (carried.length) await repo.putMany('decisions', carried);
  return patches.length;
}

/** «È lo stesso annuncio»: ha solo cambiato link. */
export const confirmRenewal = (id, newId) => repo.patchListings([[id, { renewal: { id: newId, sure: true, why: 'user', by: 'user', at: new Date().toISOString() } }]]);

/** «No, è un altro»: non proporre più quell'annuncio come rinnovo di questo. */
export async function rejectRenewal(id, otherId) {
  const l = await repo.getListing(id);
  if (!l) return;
  await repo.patchListings([[id, { renewal: null, notRenewal: [...new Set([...(l.notRenewal || []), otherId])] }]]);
}

/**
 * @param {{listings: object[], view: {matchOf: Map, reviewOf: Map}, keep?: Set<string>, lastCompleteRead?: object, reads?: object}} p
 * @returns {{ebay: object, vinted: object, todo: number, ask: number}} per piattaforma dove l'annuncio è sparito:
 *   un elenco per ogni gruppo ({listing, twin, twinSure, candidate, info, since, isNew}), `todo` e `live` (in vendita adesso)
 */
export function disappeared({ listings, view, keep = new Set(), lastCompleteRead = {}, reads = {} }) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const out = { todo: 0, ask: 0 };
  for (const p of ['ebay', 'vinted']) out[p] = { ...Object.fromEntries(GROUPS.map((g) => [g, []])), live: 0, read: reads?.[p] || null };
  const renewalOf = new Map(listings.filter((l) => isGone(l) && l.renewal?.sure && byId.has(l.renewal.id)).map((l) => [l.id, l.renewal.id]));

  for (const l of listings) {
    const side = out[l.platform];
    if (!GONE[l.platform]) continue;
    if (!isGone(l)) { if (isLive(l)) side.live++; continue; }
    const since = sinceOf(l);
    const row = { listing: l, twin: null, twinSure: false, candidate: null, info: null, since, isNew: !!lastCompleteRead?.[l.platform] && time(since) >= time(lastCompleteRead[l.platform]) };

    if (renewalOf.has(l.id)) {
      const now = byId.get(renewalEnd(l.id, renewalOf));
      // Sparito anche quello nuovo: si parla solo di lui.
      if (now && !isGone(now)) side.renewed.push({ ...row, candidate: now, info: l.renewal });
      continue;
    }
    const accepted = view.matchOf?.get(l.id);
    const m = accepted || view.reviewOf?.get(l.id);
    let twin = m ? byId.get(twinId(m, l.id)) : null;
    if (twin && (twin.platform === l.platform || (!accepted && view.matchOf?.has(twin.id)))) twin = null;
    row.twin = twin; row.twinSure = !!accepted;

    const no = new Set(l.notRenewal || []);
    const near = l.renewal && !l.renewal.sure && !no.has(l.renewal.id) ? { id: l.renewal.id, info: l.renewal }
      : m?.alt && !no.has(m.alt.id) ? { id: m.alt.id, info: { why: 'alt', score: m.alt.score } } : null;
    const candidate = near && byId.get(near.id);
    if (!l.renewalAt) side.pending.push(row);
    else if (candidate && isLive(candidate)) side.check.push({ ...row, candidate, info: near.info });
    else if (twin && isLive(twin)) side[keep.has(twin.id) ? 'kept' : 'ask'].push(row);
    else side.alone.push(row);
  }
  const order = (a, b) => (b.isNew - a.isNew) || (b.twinSure - a.twinSure) || (time(b.since) - time(a.since)) || String(a.listing.title || '').localeCompare(String(b.listing.title || ''), 'it');
  for (const p of ['ebay', 'vinted']) {
    for (const g of GROUPS) out[p][g].sort(order);
    out[p].todo = out[p].ask.length + out[p].check.length;
    out[p].pendingIds = out[p].pending.map((x) => x.listing.id);
    out.todo += out[p].todo; out.ask += out[p].ask.length;
  }
  return out;
}
