// «Da cancellare»: oggetti venduti (o chiusi) da una parte e ancora in vendita
// dall'altra, perché tu possa cancellarli e non vendere due volte la stessa
// cosa.
//
// Contano solo gli annunci che DuoFind ha abbinato fra eBay e Vinted:
//  - su Vinted: il doppio eBay è venduto, terminato, rimosso o esaurito e
//    l'annuncio Vinted è ancora online -> da cancellare su Vinted;
//  - su eBay: il doppio Vinted è venduto (o non c'è più) e l'inserzione eBay
//    è ancora in vendita -> da cancellare su eBay.
// Gli annunci che hai solo su Vinted o solo su eBay non compaiono mai: possono
// stare su una sola piattaforma per tua scelta.
//
// «Da confermare»: l'abbinamento è solo possibile, oppure il doppio Vinted è
// sparito senza risultare venduto. La cancellazione la fai tu; DuoFind apre la
// pagina e poi ricontrolla che l'annuncio non ci sia più.

import { FINAL_STATES } from './listing-status.js';

export const FRESH_HOURS = 24;
const HOUR = 3600 * 1000;

// Stati per cui l'oggetto non è più in vendita su quella piattaforma.
export const GONE = {
  ebay: new Set(['sold', 'ended', 'removed', 'outofstock']),
  vinted: FINAL_STATES, // venduto, chiuso, rimosso
};

export const PLATFORM = { ebay: 'eBay', vinted: 'Vinted' };
const otherPf = (p) => (p === 'ebay' ? 'vinted' : 'ebay');

export const REASONS = {
  'ebay-sold': { label: 'Venduto su eBay', hint: 'Il doppio su eBay risulta venduto' },
  'ebay-closed': { label: 'Chiuso su eBay', hint: 'Il doppio su eBay risulta terminato, rimosso o esaurito' },
  'vinted-sold': { label: 'Venduto su Vinted', hint: 'Il doppio su Vinted risulta venduto' },
  'vinted-closed': { label: 'Non più su Vinted', hint: 'Il doppio su Vinted non c\'è più' },
};

/** Annuncio ancora in vendita (o non ancora verificato) sulla sua piattaforma. */
export const isLive = (l) => !!GONE[l?.platform] && !GONE[l.platform].has(l.availability?.state);

const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);
const twinOf = (m, id) => (m.aId === id ? m.bId : m.aId);

function reasonFor(closed) {
  const a = closed.availability || {};
  const sold = a.state === 'sold' || a.previous === 'sold';
  if (closed.platform === 'ebay') return sold ? 'ebay-sold' : 'ebay-closed';
  return sold ? 'vinted-sold' : 'vinted-closed';
}

/**
 * Annunci da cancellare, su Vinted e su eBay.
 * @param {{listings: object[], view: {matchOf: Map, reviewOf: Map}, keep?: Set<string>, now?: number, hours?: number}} p
 * @returns {{items: object[], verify: object[], kept: object[], sure: number, vinted: number, ebay: number}}
 *   items: da cancellare ({listing, on, twin, reason, sure, why, since}), «on» è la piattaforma dove cancellarlo;
 *   verify: doppi di annunci ancora in vendita, verificati più di `hours` ore fa (o mai);
 *   kept: annunci che hai deciso di tenere ({listing, twin, reason}).
 */
export function toDelete({ listings, view, keep = new Set(), now = Date.now(), hours = FRESH_HOURS }) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const stale = (x) => {
    const a = x.availability || {};
    return !a.checkedAt || now - time(a.checkedAt) >= hours * HOUR || a.state === 'unknown';
  };
  const items = []; const verify = []; const kept = [];
  const seenVerify = new Set();
  for (const l of listings) {
    if (!isLive(l)) continue;
    const accepted = view.matchOf?.get(l.id);
    const m = accepted || view.reviewOf?.get(l.id);
    if (!m) continue; // solo su una piattaforma: non riguarda questo elenco
    const twin = byId.get(twinOf(m, l.id));
    if (!twin || twin.platform !== otherPf(l.platform)) continue;
    // Un possibile doppio che ha già un suo doppio certo non c'entra.
    if (!accepted && view.matchOf?.has(twin.id)) continue;
    if (!GONE[twin.platform].has(twin.availability?.state)) {
      if (accepted && stale(twin) && !seenVerify.has(twin.id)) { seenVerify.add(twin.id); verify.push(twin); }
      continue;
    }
    const reason = reasonFor(twin);
    if (keep.has(l.id)) { kept.push({ listing: l, twin, reason }); continue; }
    const why = !accepted ? `Abbinamento con ${PLATFORM[twin.platform]} solo possibile: conferma in «Da controllare» che sia lo stesso oggetto`
      : reason === 'vinted-closed' ? 'Su Vinted non c\'è più ma non risulta venduto: controlla prima di cancellarlo da eBay' : '';
    items.push({ listing: l, on: l.platform, twin, reason, sure: !why, why, since: twin.availability?.since || twin.availability?.checkedAt || null });
  }
  // Prima i sicuri, poi Vinted, poi i venduti, poi per titolo.
  const rank = { 'ebay-sold': 0, 'ebay-closed': 1, 'vinted-sold': 0, 'vinted-closed': 1 };
  items.sort((a, b) => (b.sure - a.sure) || ((a.on === 'ebay') - (b.on === 'ebay')) || (rank[a.reason] - rank[b.reason])
    || String(a.listing.title || '').localeCompare(String(b.listing.title || ''), 'it'));
  return {
    items, verify, kept,
    sure: items.filter((x) => x.sure).length,
    vinted: items.filter((x) => x.on === 'vinted').length,
    ebay: items.filter((x) => x.on === 'ebay').length,
  };
}

/** Lo stesso calcolo dell'app (state.js), partendo dai dati dell'archivio: serve all'estensione. */
export function toDeleteFromData({ listings, matches, thresholds, keep = [], now = Date.now() }) {
  const ids = new Set(listings.map((l) => l.id));
  const accepted = []; const review = [];
  for (const m of matches) {
    if (m.status === 'rejected' || !ids.has(m.aId) || !ids.has(m.bId)) continue;
    if (m.status === 'confirmed' || m.score >= thresholds.probable) accepted.push(m);
    else if (m.score >= thresholds.possible) review.push(m);
  }
  accepted.sort((a, b) => (b.status === 'confirmed') - (a.status === 'confirmed') || b.score - a.score);
  review.sort((a, b) => b.score - a.score);
  const matchOf = new Map(); const reviewOf = new Map();
  for (const m of accepted) { matchOf.set(m.aId, m); matchOf.set(m.bId, m); }
  for (const m of review) { reviewOf.set(m.aId, m); reviewOf.set(m.bId, m); }
  return toDelete({ listings, view: { matchOf, reviewOf }, keep: new Set(keep), now });
}

/**
 * Quanto sono recenti i dati di una piattaforma: ultima lettura completa del
 * profilo o ultimo file di annunci importato.
 * @returns {{platform: string, hasProfile: boolean, at: string|null, via: 'profile'|'import'|null, fresh: boolean, hours: number}}
 */
export function readFreshness({ platform, lastCompleteRead, hasProfile, lastImportAt = null, now = Date.now(), hours = FRESH_HOURS }) {
  const prof = hasProfile ? (lastCompleteRead?.[platform] || null) : null;
  const imp = lastImportAt || null;
  const via = prof && (!imp || time(prof) >= time(imp)) ? 'profile' : (imp ? 'import' : null);
  const at = via === 'profile' ? prof : imp;
  return { platform, hasProfile, at, via, fresh: !!(at && now - time(at) < hours * HOUR), hours };
}

/** Data dell'ultimo file di annunci importato per una piattaforma (non le letture dei profili, non gli annunci aggiunti a mano). */
export function lastImportAt(imports = [], platform = 'ebay') {
  let at = null;
  for (const i of imports) {
    if (i?.platform !== platform || i.status !== 'completata' || /^(profilo|manuale$)/i.test(i.source || '')) continue;
    if (i.date && (!at || i.date > at)) at = i.date;
  }
  return at;
}

/** Indirizzo dell'annuncio sulla sua piattaforma (dove lo cancelli). */
export function itemUrl(l) {
  const u = String(l?.url || '');
  const id = String(l?.externalId || '');
  if (l?.platform === 'ebay') {
    const m = /^https:\/\/(?:www\.)?(ebay\.[a-z.]+)\/itm\/(?:[^/?#]+\/)?(\d+)/i.exec(u);
    if (m) return `https://www.${m[1].toLowerCase()}/itm/${m[2]}`;
    return /^\d+$/.test(id) ? `https://www.ebay.it/itm/${id}` : '';
  }
  const m = /^https:\/\/(?:www\.)?(vinted\.[a-z.]+)\/items\/(\d+)/i.exec(u);
  if (m) return `https://www.${m[1].toLowerCase()}/items/${m[2]}`;
  return /^\d+$/.test(id) ? `https://www.vinted.it/items/${id}` : '';
}

/** CSV dell'elenco (per Excel: separatore «;»). */
export function toDeleteCsv(items) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // niente formule
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Cancellare su', 'Titolo', 'Prezzo', 'Motivo', 'Sicuro', 'Nota', 'Annuncio da cancellare', 'Annuncio venduto o chiuso']];
  for (const x of items) {
    rows.push([PLATFORM[x.on] || x.on, x.listing.title || '', Number.isInteger(x.listing.price) ? (x.listing.price / 100).toFixed(2).replace('.', ',') : '',
      REASONS[x.reason]?.label || x.reason, x.sure ? 'sì' : 'da confermare', x.why || '', itemUrl(x.listing), x.twin ? itemUrl(x.twin) || x.twin.url || '' : '']);
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
