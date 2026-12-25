// Lettura del profilo eBay lasciata a metà.
//
// eBay concede un certo numero di pagine, poi chiede di rallentare (HTTP 429)
// o ne rifiuta altre (HTTP 403). DuoFind non insiste: conserva ciò che ha già
// letto, si ferma e riprova più tardi da quel punto, non da pagina 1. Così ogni
// ripresa fa un pezzo in più, anche se eBay ne concede poche per volta.

import * as repo from '../db/repo.js';
import { accountKey } from './accounts.js';

export const EBAY_READING = 'ebayReading'; // { '<account>': { startedAt, page, total, user, items, tries, retryAt } }
// Più vecchia di così l'elenco può essere cambiato troppo: si ricomincia.
const KEEP_MS = 24 * 3600e3;
const RETRY_MIN = [30, 60, 120, 240];

const all = async () => (await repo.getMeta(EBAY_READING).catch(() => null)) || {};

/** La lettura a metà di questo profilo, se è ancora buona. */
export async function savedReading(who, now = Date.now()) {
  const r = (await all())[accountKey('ebay', who)];
  return r && now - Date.parse(r.startedAt) < KEEP_MS ? r : null;
}

export async function saveReading(who, row) {
  await repo.setMeta(EBAY_READING, { ...(await all()), [accountKey('ebay', who)]: row });
}

export async function clearReading(who) {
  const { [accountKey('ebay', who)]: gone, ...rest } = await all();
  if (gone) await repo.setMeta(EBAY_READING, rest);
}

/** Ogni tentativo andato a vuoto aspetta di più; se la lettura avanza si riparte dall'attesa breve. */
export function nextTry(previousTries, advanced, now = Date.now()) {
  const tries = advanced ? 1 : (previousTries || 0) + 1;
  return { tries, retryAt: new Date(now + RETRY_MIN[Math.min(tries, RETRY_MIN.length) - 1] * 60e3).toISOString() };
}

/** Quando riprendere da soli: la prima lettura a metà fra i profili collegati (null: nessuna). */
export async function resumeTime(profiles) {
  const saved = await all();
  return profiles.map((who) => saved[accountKey('ebay', who)]?.retryAt).filter(Boolean).sort()[0] || null;
}
