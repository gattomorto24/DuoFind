// Lettura di un elenco lasciata a metà: profilo eBay, profilo Vinted, categoria
// del negozio eBay. A ogni pagina si salva il punto raggiunto, così un giro
// interrotto per qualsiasi motivo (anche Chrome chiuso di colpo) riparte da lì.
//
// Se eBay chiede di rallentare (HTTP 429) o rifiuta altre pagine (HTTP 403)
// DuoFind non insiste: conserva ciò che ha già letto, si ferma e riprova più
// tardi da quel punto, non da pagina 1. Quando riprovare lo dice l'estensione
// (extension/reader/pace.js), che fino ad allora non apre più pagine di eBay.

import * as repo from '../db/repo.js';
import { accountKey } from './accounts.js';

/** eBay aperto con l'account dell'utente: DuoFind guarda solo da fuori, quindi non legge. */
export const ACCOUNT_STOP = 'in questo Chrome eBay è aperto con il tuo account e DuoFind non lo usa, quindi non ha letto niente. Apri le impostazioni dell\'estensione, attiva «Consenti modalità in incognito» e premi «Aggiorna»: da lì legge eBay senza account.';

/** Perché eBay non concede altre pagine, in parole. r: la risposta dell'estensione. */
export const refusalText = (r) => (r.own ? 'DuoFind ha già aperto abbastanza pagine di eBay in quest\'ora e si è fermato da solo' : `eBay non concede altre pagine per ora (HTTP ${r.status})`);
export const clock = (at) => new Date(at).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

export const EBAY_READING = 'ebayReading'; // { '<elenco>': { startedAt, page, total, user, items, repeats, tries, retryAt } }
// Più vecchia di così l'elenco può essere cambiato troppo: si ricomincia.
const KEEP_MS = 24 * 3600e3;
export const SHORT_KEEP_MS = 6 * 3600e3; // elenchi brevi, veloci da rileggere
const RETRY_MIN = [30, 60, 120, 240];

const all = async () => (await repo.getMeta(EBAY_READING).catch(() => null)) || {};

/** La lettura a metà di questo elenco (key: accountKey del profilo), se è ancora buona. */
export async function savedReading(key, { keepMs = KEEP_MS, now = Date.now() } = {}) {
  const r = (await all())[key];
  return r && now - Date.parse(r.startedAt) < keepMs ? r : null;
}

export async function saveReading(key, row) {
  await repo.setMeta(EBAY_READING, { ...(await all()), [key]: row });
}

export async function clearReading(key) {
  const { [key]: gone, ...rest } = await all();
  if (gone) await repo.setMeta(EBAY_READING, rest);
}

/**
 * Quando riprovare: quando dice l'estensione (waitMs). Senza indicazioni ogni
 * tentativo a vuoto aspetta di più; se la lettura avanza si riparte dall'attesa breve.
 */
export function nextTry(previousTries, advanced, waitMs = 0, now = Date.now()) {
  const tries = advanced ? 1 : (previousTries || 0) + 1;
  if (waitMs > 0) return { tries, retryAt: new Date(now + waitMs).toISOString() };
  return { tries, retryAt: new Date(now + RETRY_MIN[Math.min(tries, RETRY_MIN.length) - 1] * 60e3).toISOString() };
}

/** Quando riprendere da soli: la prima lettura a metà fra i profili collegati (null: nessuna). */
export async function resumeTime(profiles) {
  const saved = await all();
  return profiles.map((who) => saved[accountKey('ebay', who)]?.retryAt).filter(Boolean).sort()[0] || null;
}
