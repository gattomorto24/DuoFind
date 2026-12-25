// «Da cancellare»: quello che in questo momento c'è da una parte e non
// dall'altra (dalla 2.0.1). Due elenchi:
//  - da cancellare su Vinted: annunci in vendita su Vinted che su eBay non ci
//    sono (più);
//  - da cancellare su eBay: annunci in vendita su eBay che su Vinted non ci
//    sono (più).
// DuoFind non deve trovare i venduti: gli basta sapere cosa c'era. Se un
// annuncio che conosceva non compare più nel profilo, il suo stato diventa
// «Forse venduto» (vedi profile-sync.js) e il suo doppio dall'altra parte
// finisce qui, in cima. Sotto, gli annunci per cui dall'altra parte non c'è
// mai stato un annuncio uguale. «Tieni» li toglie dall'elenco.
// La cancellazione la fai tu; DuoFind apre la pagina e poi ricontrolla.

import { FINAL_STATES } from './listing-status.js';
import { isOther, ownListings } from './accounts.js';

export const FRESH_HOURS = 24;
const HOUR = 3600 * 1000;

// Stati per cui l'oggetto non è più in vendita su quella piattaforma.
// «missing»: era nel profilo e all'ultima lettura completa non c'era più.
export const GONE = {
  ebay: new Set(['sold', 'ended', 'removed', 'outofstock', 'missing']),
  vinted: new Set([...FINAL_STATES, 'missing']), // venduto, chiuso, rimosso, sparito
};

export const PLATFORM = { ebay: 'eBay', vinted: 'Vinted' };
const otherPf = (p) => (p === 'ebay' ? 'vinted' : 'ebay');

export const REASONS = {
  'ebay-sold': { label: 'Venduto su eBay', hint: 'Il doppio su eBay risulta venduto' },
  'ebay-closed': { label: 'Chiuso su eBay', hint: 'Il doppio su eBay risulta terminato, rimosso o esaurito' },
  'ebay-missing': { label: 'Sparito da eBay', hint: 'Il doppio su eBay non c\'è più nel tuo profilo: probabilmente venduto o mancante' },
  'vinted-sold': { label: 'Venduto su Vinted', hint: 'Il doppio su Vinted risulta venduto' },
  'vinted-closed': { label: 'Non più su Vinted', hint: 'Il doppio su Vinted non c\'è più' },
  'vinted-missing': { label: 'Sparito da Vinted', hint: 'Il doppio su Vinted non c\'è più nel tuo profilo: probabilmente venduto o mancante' },
  'not-on-ebay': { label: 'Non è su eBay', hint: 'Su eBay non c\'è un annuncio uguale' },
  'not-on-vinted': { label: 'Non è su Vinted', hint: 'Su Vinted non c\'è un annuncio uguale' },
};

/** Annuncio ancora in vendita (o non ancora verificato) sulla sua piattaforma. */
export const isLive = (l) => !!GONE[l?.platform] && !isOther(l) && !GONE[l.platform].has(l.availability?.state);

const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);
const twinOf = (m, id) => (m.aId === id ? m.bId : m.aId);

function reasonFor(closed) {
  const a = closed.availability || {};
  const p = closed.platform;
  if (a.state === 'missing') return `${p}-missing`;
  const sold = a.state === 'sold' || a.previous === 'sold';
  return sold ? `${p}-sold` : `${p}-closed`;
}

/**
 * Annunci da cancellare, su Vinted e su eBay.
 * @param {{listings: object[], view: {matchOf: Map, reviewOf: Map}, keep?: Set<string>, now?: number, hours?: number}} p
 * @returns {{items: object[], verify: object[], kept: object[], sure: number, vinted: number, ebay: number, gone: number, only: number}}
 *   items: da cancellare ({listing, on, twin, reason, kind, sure, why, since}); «on» è la piattaforma dove cancellarlo,
 *     kind «gone» se il doppio dall'altra parte non c'è più, «only» se dall'altra parte non c'è mai stato;
 *   verify: doppi di annunci ancora in vendita, verificati più di `hours` ore fa (o mai);
 *   kept: annunci che hai deciso di tenere ({listing, twin, reason, kind}).
 */
export function toDelete({ listings, view, keep = new Set(), now = Date.now(), hours = FRESH_HOURS }) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  // Solo se dell'altra piattaforma DuoFind conosce almeno un annuncio.
  const known = { ebay: false, vinted: false };
  for (const l of listings) if (l.platform in known) known[l.platform] = true;
  const stale = (x) => {
    const a = x.availability || {};
    return !a.checkedAt || now - time(a.checkedAt) >= hours * HOUR || a.state === 'unknown';
  };
  const items = []; const verify = []; const kept = [];
  const seenVerify = new Set();
  for (const l of listings) {
    if (!isLive(l)) continue;
    const other = otherPf(l.platform);
    if (!known[other]) continue;
    const accepted = view.matchOf?.get(l.id);
    const m = accepted || view.reviewOf?.get(l.id);
    let twin = m ? byId.get(twinOf(m, l.id)) : null;
    if (twin && twin.platform !== other) twin = null;
    // Un possibile doppio che ha già un suo doppio certo non c'entra.
    if (twin && !accepted && view.matchOf?.has(twin.id)) twin = null;
    if (twin && isLive(twin)) {
      if (accepted && stale(twin) && !seenVerify.has(twin.id)) { seenVerify.add(twin.id); verify.push(twin); }
      continue; // c'è da tutte e due le parti
    }
    const kind = twin ? 'gone' : 'only';
    const reason = twin ? reasonFor(twin) : `not-on-${other}`;
    if (keep.has(l.id)) { kept.push({ listing: l, twin, reason, kind }); continue; }
    let why = '';
    if (!twin) {
      why = l.platform === 'ebay'
        ? 'Su Vinted non c\'è un annuncio uguale: se l\'hai venduto su Vinted cancellalo da eBay; se vuoi venderlo anche su Vinted usa «Prepara da eBay»; se deve restare solo su eBay premi «Tieni».'
        : 'Su eBay non c\'è un annuncio uguale: se l\'hai venduto su eBay cancellalo da Vinted; se deve restare solo su Vinted premi «Tieni».';
    } else if (!accepted) {
      why = `Abbinamento con ${PLATFORM[twin.platform]} solo possibile: conferma in «Da controllare» che sia lo stesso oggetto`;
    } else if (reason.endsWith('-missing')) {
      why = `Su ${PLATFORM[twin.platform]} non c'è più: probabilmente venduto. Se invece è un errore di lettura, controlla il tuo profilo ${PLATFORM[twin.platform]}.`;
    } else if (reason === 'vinted-closed') {
      why = 'Su Vinted non c\'è più ma non risulta venduto: controlla prima di cancellarlo da eBay';
    }
    const since = twin ? (twin.availability?.since || twin.availability?.checkedAt || null) : null;
    items.push({ listing: l, on: l.platform, twin, reason, kind, sure: !!twin && !!accepted && (!why || reason.endsWith('-missing')), why, since });
  }
  // Prima Vinted, prima i doppi spariti, prima i venduti, poi per titolo.
  const rank = (r) => (r.endsWith('-sold') ? 0 : r.endsWith('-missing') ? 1 : r.endsWith('-closed') ? 2 : 3);
  items.sort((a, b) => ((a.on === 'ebay') - (b.on === 'ebay')) || ((a.kind === 'only') - (b.kind === 'only')) || (b.sure - a.sure)
    || (rank(a.reason) - rank(b.reason)) || String(a.listing.title || '').localeCompare(String(b.listing.title || ''), 'it'));
  return {
    items, verify, kept,
    sure: items.filter((x) => x.sure).length,
    vinted: items.filter((x) => x.on === 'vinted').length,
    ebay: items.filter((x) => x.on === 'ebay').length,
    gone: items.filter((x) => x.kind === 'gone').length,
    only: items.filter((x) => x.kind === 'only').length,
  };
}
/** Lo stesso calcolo dell'app (state.js), partendo dai dati dell'archivio: serve all'estensione. */
export function toDeleteFromData({ listings: all, matches, thresholds, keep = [], now = Date.now() }) {
  const listings = ownListings(all);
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
