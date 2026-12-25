// Annunci di un altro account (dalla 2.7.1). Se cambi il profilo eBay o Vinted
// collegato, gli annunci dell'account di prima non compaiono nel nuovo elenco:
// non sono spariti e non sono venduti, sono di un altro account. DuoFind li
// mette da parte (stato «otheraccount»): restano nell'archivio, ma non li apre
// uno per uno, non li confronta e non li propone in «Verifiche». Se ricolleghi
// quell'account tornano da soli alla lettura successiva.
//
// Dalla 2.7.1 ogni annuncio letto da un profilo porta il segno del suo account
// (`owner`). Per quelli già in archivio il profilo si ricava da ciò che DuoFind
// aveva scritto: lo stato («in vendita nel profilo X») o l'importazione
// («Profilo Vinted: X»).

import { STATES } from './listing-status.js';

export const OTHER = 'otheraccount';

export const isOther = (l) => l?.availability?.state === OTHER;
/** Gli annunci degli account collegati. */
export const ownListings = (listings) => (listings.some(isOther) ? listings.filter((l) => !isOther(l)) : listings);
/** Le coppie in cui nessuno dei due annunci è di un altro account. */
export function ownMatches(matches, listings) {
  const out = new Set(listings.filter(isOther).map((l) => l.id));
  return out.size ? matches.filter((m) => !out.has(m.aId) && !out.has(m.bId)) : matches;
}

const low = (s) => String(s || '').trim().toLowerCase();
const time = (iso) => Date.parse(iso || '') || 0;

/** Segno dell'account: vinted:<numero del membro>, ebay:<nome utente>. */
export const accountKey = (platform, who) => (platform === 'vinted' ? `vinted:${who.memberId}` : `ebay:${low(who.user) || `negozio:${low(who.store)}`}`);

const split = (s) => String(s).split(', ').map(low).filter(Boolean);
/** Nomi dei profili scritti da DuoFind nel registro delle importazioni. */
function importNames(i) {
  const m = /^Profilo (?:eBay|Vinted): (.+)$/.exec(i.fileName || '') || /^Inserzioni di (.+) \([^()]*\)$/.exec(i.fileName || '');
  return m ? split(m[1]) : null;
}
/** Nomi dei profili in cui DuoFind ha visto l'annuncio l'ultima volta. */
function seenNames(l) {
  const a = l.availability || {};
  const m = a.method === 'profile' ? /(?:dal|nel) profilo (.+?)\)?$/.exec(a.detail || '')
    : a.method === 'seller-list' ? /in vendita di (.+)$/.exec(a.detail || '') : null;
  return m ? split(m[1]) : null;
}

/**
 * Annunci dell'archivio che appartengono a un account non più collegato.
 * Si chiama dopo una lettura completa della piattaforma.
 * @param {{platform: string, listings: object[], seen: Set<string>, profiles: object[], imports?: object[], readAt?: string}} p
 *   listings: l'archivio com'era prima della lettura; seen: ID trovati adesso; profiles: i profili collegati
 * @returns {{aside: object[], kept: object[]}} aside: da mettere da parte; kept: venduti, chiusi o spariti
 *   quando quell'account era ancora collegato: tengono il loro stato, ma non si ricontrollano
 */
export function otherAccountListings({ platform, listings, seen, profiles, imports = [], readAt = new Date().toISOString() }) {
  const mine = listings.filter((l) => l.platform === platform);
  const owners = new Set(profiles.map((w) => accountKey(platform, w)));
  const names = new Set(profiles.flatMap((w) => [w.user, w.store, w.login, w.memberId]).map(low).filter(Boolean));
  const history = new Map();
  for (const i of imports) if (i?.platform === platform) { const n = importNames(i); if (n) history.set(i.id, { names: n, at: i.date }); }
  const namesOf = (l) => seenNames(l) || history.get(l.importId)?.names || null;
  const ours = (list) => list.some((n) => names.has(n));

  // Lo stesso account scritto in un altro modo (link con o senza nome, negozio
  // o nome utente): un annuncio trovato adesso dice come si chiamava prima.
  for (const l of mine) {
    if (!seen.has(l.id)) continue;
    if (l.owner) owners.add(l.owner);
    const n = namesOf(l);
    if (n && !ours(n)) n.forEach((x) => names.add(x));
  }
  // true: di un altro account; false: di uno collegato; null: non si sa.
  const verdict = (l) => {
    if (l.owner) return !owners.has(l.owner);
    const n = namesOf(l);
    return n ? !ours(n) : null;
  };
  const absent = mine.filter((l) => !seen.has(l.id)).map((l) => ({ l, other: verdict(l) }));
  const known = absent.filter((x) => x.other);
  if (!known.length && !absent.some((x) => x.other === null && isOther(x.l))) return { aside: [], kept: [] };

  // Da quando DuoFind legge l'account collegato adesso.
  let since = time(readAt);
  const earlier = (iso) => { const t = time(iso); if (t && t < since) since = t; };
  for (const h of history.values()) if (ours(h.names)) earlier(h.at);
  for (const { l } of known) {
    const m = l.availability?.method === 'profile-missing' && /^Non c'è più nel profilo (.+?): /.exec(l.availability.detail || '');
    if (m && ours(split(m[1]))) earlier(l.availability.since || l.availability.checkedAt);
  }
  const aside = []; const kept = [];
  for (const { l, other } of absent) {
    // Senza indicazioni: se c'era già prima di questo account, era dell'altro.
    if (other === false || (other === null && !isOther(l) && !(known.length && time(l.createdAt) < since))) continue;
    const a = l.availability || {};
    const before = (STATES[a.state]?.final || a.state === 'missing') && time(a.since || a.checkedAt) < since;
    (a.state === 'sold' || before ? kept : aside).push(l);
  }
  return { aside, kept };
}
