// «Da cancellare su Vinted»: gli annunci ancora online su Vinted che non
// hanno più senso perché su eBay l'oggetto non c'è più (venduto, terminato,
// rimosso, esaurito) oppure non c'è mai stato.
//
// eBay è il riferimento: un annuncio Vinted resta solo se il suo doppio su
// eBay è ancora in vendita. Per non far cancellare annunci che su eBay ci
// sono, ogni voce dice quanto è sicura:
//  - sicura: il doppio eBay è stato verificato chiuso, oppure l'elenco
//    completo del tuo profilo eBay è stato letto da poco e l'annuncio non
//    somiglia a nessuno di quelli eBay;
//  - da confermare: eBay non è stato letto per intero di recente, o
//    l'annuncio non è ancora stato confrontato;
//  - «forse è su eBay»: c'è un annuncio eBay simile da controllare prima.
// La cancellazione la fai tu su Vinted: DuoFind apre la pagina e poi
// ricontrolla che l'annuncio non ci sia più.

import { FINAL_STATES } from './listing-status.js';

export const EBAY_FRESH_HOURS = 24;
const HOUR = 3600 * 1000;

// Stati eBay per cui l'oggetto non è più in vendita.
export const EBAY_GONE = new Set(['sold', 'ended', 'removed', 'outofstock']);

export const REASONS = {
  'ebay-sold': { label: 'Venduto su eBay', hint: 'Il doppio su eBay risulta venduto' },
  'ebay-closed': { label: 'Chiuso su eBay', hint: 'Il doppio su eBay risulta terminato, rimosso o esaurito' },
  'not-on-ebay': { label: 'Non è su eBay', hint: 'Nessun annuncio eBay corrisponde a questo annuncio Vinted' },
};

/** Annuncio Vinted ancora online (o non ancora verificato): candidato alla pulizia. */
export const vintedLive = (l) => l?.platform === 'vinted' && !FINAL_STATES.has(l.availability?.state);

const time = (iso) => (iso ? Date.parse(iso) || 0 : 0);
const twinOf = (m, id) => (m.aId === id ? m.bId : m.aId);

/**
 * Stato dei dati eBay: l'elenco completo degli annunci eBay è stato letto di
 * recente (dal profilo, per intero, o importando il file di eBay)?
 * @param {{lastCompleteRead?: object, hasEbayProfile: boolean, lastEbayImportAt?: string, now?: number, hours?: number}} p
 * @returns {{hasEbayProfile: boolean, at: string|null, via: 'profile'|'import'|null, fresh: boolean, hours: number}}
 */
export function ebayFreshness({ lastCompleteRead, hasEbayProfile, lastEbayImportAt = null, now = Date.now(), hours = EBAY_FRESH_HOURS }) {
  const prof = hasEbayProfile ? (lastCompleteRead?.ebay || null) : null;
  const imp = lastEbayImportAt || null;
  const via = prof && (!imp || time(prof) >= time(imp)) ? 'profile' : (imp ? 'import' : null);
  const at = via === 'profile' ? prof : imp;
  const fresh = !!(at && now - time(at) < hours * HOUR);
  return { hasEbayProfile, at, via, fresh, hours };
}

/**
 * Classifica gli annunci Vinted.
 * @param {{listings: object[], view: {matchOf: Map, reviewOf: Map}, lastAnalysisAt?: string,
 *          ebayFresh: boolean, keep?: Set<string>, now?: number, hours?: number}} p
 * @returns {{items: object[], maybe: object[], verify: object[], kept: object[], sure: number}}
 *   items: da cancellare ({listing, reason, ebay, sure, why, since});
 *   maybe: con un possibile doppio eBay da controllare prima ({listing, other, score});
 *   verify: annunci eBay (doppi di annunci Vinted online) da riverificare perché il loro stato è vecchio;
 *   kept: annunci che hai deciso di tenere su Vinted.
 */
export function vintedCleanup({ listings, view, lastAnalysisAt = '', ebayFresh, keep = new Set(), now = Date.now(), hours = EBAY_FRESH_HOURS }) {
  const byId = new Map(listings.map((l) => [l.id, l]));
  const items = []; const maybe = []; const verify = []; const kept = [];
  const seenVerify = new Set();
  for (const v of listings) {
    if (!vintedLive(v)) continue;
    if (keep.has(v.id)) { kept.push(v); continue; }
    const m = view.matchOf?.get(v.id);
    if (m) {
      const e = byId.get(twinOf(m, v.id));
      if (!e || e.platform !== 'ebay') continue;
      const a = e.availability || {};
      if (EBAY_GONE.has(a.state)) {
        items.push({ listing: v, ebay: e, reason: a.state === 'sold' ? 'ebay-sold' : 'ebay-closed', sure: true, why: '', since: a.since || a.checkedAt || null });
      } else if (!a.checkedAt || now - time(a.checkedAt) >= hours * HOUR || a.state === 'unknown') {
        // Doppio eBay in vendita secondo l'ultima verifica, ma verificato troppo tempo fa.
        if (!seenVerify.has(e.id)) { seenVerify.add(e.id); verify.push(e); }
      }
      continue;
    }
    const r = view.reviewOf?.get(v.id);
    if (r) {
      const other = byId.get(twinOf(r, v.id));
      if (other?.platform === 'ebay') {
        const a = other.availability || {};
        // Il possibile doppio eBay è chiuso: in ogni caso su eBay non è più in vendita.
        if (EBAY_GONE.has(a.state)) {
          items.push({ listing: v, ebay: other, reason: a.state === 'sold' ? 'ebay-sold' : 'ebay-closed', sure: false, why: 'Abbinamento con eBay solo possibile, non confermato', since: a.since || a.checkedAt || null });
        } else {
          maybe.push({ listing: v, other, score: r.score });
        }
        continue;
      }
    }
    const analyzed = !!lastAnalysisAt && (v.updatedAt || '') <= lastAnalysisAt;
    const why = !analyzed ? 'Annuncio non ancora confrontato con quelli eBay'
      : !ebayFresh ? 'L\'elenco eBay non è stato letto per intero nelle ultime ore' : '';
    items.push({ listing: v, ebay: null, reason: 'not-on-ebay', sure: !why, why, since: null });
  }
  // Prima i sicuri, poi i venduti su eBay, poi per titolo.
  const rank = { 'ebay-sold': 0, 'ebay-closed': 1, 'not-on-ebay': 2 };
  items.sort((a, b) => (b.sure - a.sure) || (rank[a.reason] - rank[b.reason]) || String(a.listing.title || '').localeCompare(String(b.listing.title || ''), 'it'));
  maybe.sort((a, b) => b.score - a.score);
  return { items, maybe, verify, kept, sure: items.filter((x) => x.sure).length };
}

/** Data dell'ultimo file di annunci eBay importato (non le letture dei profili, non gli annunci aggiunti a mano). */
export function lastEbayImportAt(imports = []) {
  let at = null;
  for (const i of imports) {
    if (i?.platform !== 'ebay' || i.status !== 'completata' || /^(profilo|manuale$)/i.test(i.source || '')) continue;
    if (i.date && (!at || i.date > at)) at = i.date;
  }
  return at;
}

/**
 * Lo stesso calcolo dell'app (state.js), partendo dai dati dell'archivio:
 * serve al riquadro dell'estensione.
 */
export function cleanupFromData({ listings, matches, thresholds, lastAnalysisAt = '', lastCompleteRead = null, hasEbayProfile = false, imports = [], keep = [], now = Date.now() }) {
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
  const ebayData = ebayFreshness({ lastCompleteRead, hasEbayProfile, lastEbayImportAt: lastEbayImportAt(imports), now });
  return { ...vintedCleanup({ listings, view: { matchOf, reviewOf }, lastAnalysisAt, ebayFresh: ebayData.fresh, keep: new Set(keep), now }), ebayData };
}

/** Indirizzo dell'annuncio su Vinted (dove lo cancelli). */
export function vintedItemUrl(l) {
  const m = /^https:\/\/(?:www\.)?(vinted\.[a-z.]+)\/items\/(\d+)/i.exec(String(l?.url || ''));
  if (m) return `https://www.${m[1]}/items/${m[2]}`;
  return /^\d+$/.test(String(l?.externalId || '')) ? `https://www.vinted.it/items/${l.externalId}` : '';
}

/** CSV dell'elenco (per Excel: separatore «;»). */
export function cleanupCsv(items) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // niente formule
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['Titolo', 'Prezzo', 'Motivo', 'Sicuro', 'Nota', 'Annuncio Vinted', 'Annuncio eBay']];
  for (const x of items) {
    rows.push([x.listing.title || '', Number.isInteger(x.listing.price) ? (x.listing.price / 100).toFixed(2).replace('.', ',') : '',
      REASONS[x.reason]?.label || x.reason, x.sure ? 'sì' : 'da confermare', x.why || '', vintedItemUrl(x.listing), x.ebay?.url || '']);
  }
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}\r\n`;
}
