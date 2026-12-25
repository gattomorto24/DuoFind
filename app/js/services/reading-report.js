// Racconta all'estensione a che punto è una lettura (profili, controllo degli
// annunci, foto, cartelle): da lì lo stato arriva a DuoFind Remote.
// Vale sia per il documento nascosto sia per la scheda di DuoFind. Parte un
// messaggio ogni pochi secondi, subito quando cambia il passo.
import { inExtension, request } from './extension-client.js';

export const REPORT_EVERY_MS = 2500;
const text = (phase) => (typeof phase === 'object' ? [phase?.ebay, phase?.vinted].filter(Boolean).join(' · ') : phase || '');

/**
 * @param {{kind: 'update'|'full'|'check', manual?: boolean, send?: Function, now?: Function}} p
 * @returns {{update: Function, end: Function}} end() va chiamata sempre, anche dopo un errore
 */
export function readingReport({ kind, manual = false, send = inExtension ? request : null, now = Date.now }) {
  const id = crypto.randomUUID();
  let row = null; let sentAt = 0; let timer = null; let over = false;
  const flush = () => {
    clearTimeout(timer); timer = null;
    sentAt = now();
    Promise.resolve(send('readingProgress', { reading: row })).catch(() => {}); // solo un racconto: non ferma mai la lettura
  };
  return {
    update(p = {}) {
      if (!send || over) return;
      const step = p.step || row?.step || 'avvio';
      const turned = !row || row.step !== step || row.stopping !== !!p.stopping;
      row = {
        id, kind, manual, step, phase: text(p.phase), done: p.done || 0, total: p.total || 0, stopping: !!p.stopping,
        profiles: p.profiles || row?.profiles || [], // dopo la lettura dei profili resta com'è finita
        ...(p.toRead ? { read: p.read || 0, to_read: p.toRead } : {}), ...(p.leftMs ? { left_ms: Math.round(p.leftMs) } : {}), ...(p.photos ? { photos: p.photos, bytes: p.bytes || 0 } : {}),
      };
      if (turned || now() - sentAt >= REPORT_EVERY_MS) flush();
      else timer ??= setTimeout(flush, REPORT_EVERY_MS - (now() - sentAt));
    },
    async end() {
      if (over) return;
      over = true; clearTimeout(timer);
      if (row) await Promise.resolve(send('readingEnd', { id })).catch(() => {});
    },
  };
}
