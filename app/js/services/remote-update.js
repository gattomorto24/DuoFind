// «Aggiorna DuoFind» chiesto da DuoFind Remote, nel documento nascosto.
// Stessa strada del tasto «Installa aggiornamento» (self-update.js), senza
// domande: funziona se la cartella è già stata indicata e il browser permette
// di modificarla a ogni visita. Dal sito non arrivano né indirizzi né versioni:
// si installa solo l'ultima release del repository di questo DuoFind, e solo
// se l'impronta SHA-256 pubblicata da GitHub corrisponde.
import { request as ask } from './extension-client.js';
import * as self from './self-update.js';

export const NEEDS_FOLDER = 'Serve un permesso dal computer, una volta sola: apri DuoFind, Impostazioni, DuoFind Remote, e premi «Dai il permesso».';

/** A che punto è il permesso: 'ready' | 'ask' (indicata, ma il browser vuole un clic) | 'none'. */
export async function folderState({ saved = self.savedFolder, permission = self.folderPermission } = {}) {
  const h = await saved();
  if (!h) return 'none';
  try { return (await permission(h, false)) ? 'ready' : 'ask'; } catch { return 'ask'; }
}

/**
 * Installa l'ultima versione, se c'è. Il riavvio lo fa il service worker.
 * @returns {Promise<{from: string, to: string}|{latest: string}>} latest: niente di nuovo da installare
 */
export async function installLatest({ onProgress = () => {}, request = ask, io = {} } = {}) {
  const f = { ...self, ...io };
  onProgress('Controlla l’ultima versione su GitHub');
  const u = await request('checkUpdate', {});
  // File nuovi già al loro posto (riavvio mancato, o zip estratto a mano).
  if (u.restartNeeded) return { from: u.current, to: u.disk };
  if (u.lastError) throw new Error(u.lastError);
  if (!u.info?.newer) return { latest: u.current };
  if (!u.info.assetDigest) throw new Error('GitHub non ha pubblicato l’impronta del file: da lontano non lo installo. Usa «Installa aggiornamento» sul computer.');
  const root = await f.savedFolder();
  if (!root || !await f.folderPermission(root, false).catch(() => false)) throw new Error(NEEDS_FOLDER);
  const current = { name: u.name, version: u.current };
  await f.checkFolder(root, current);
  onProgress(`Scarica DuoFind ${u.info.version}`);
  const zip = await f.downloadRelease(u.info);
  const r = await f.installPackage({ root, zip, current, expected: u.info.version, backupRoot: await f.backupFolder(), onProgress: (p) => onProgress(p.phase.replace(/…$/, '')) });
  return { from: r.from, to: r.to };
}
