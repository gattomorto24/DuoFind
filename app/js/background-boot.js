// Avvio del giro in background (app/worker.html). Se un modulo non si carica,
// l'errore arriva alle schede di DuoFind e il documento nascosto si chiude
// comunque: non resta aperto a vuoto.

import('./background-runner.js').catch((e) => {
  console.error('[DuoFind] giro in background non avviato', e);
  try {
    const ch = new BroadcastChannel('duofind');
    ch.postMessage({ type: 'bg-error', from: 'bg', message: `Giro in background non avviato: ${e?.message || e}` });
    ch.postMessage({ type: 'bg-end', from: 'bg' });
  } catch { /* nessuna scheda in ascolto */ }
  chrome.runtime.sendMessage({ type: 'bgDone' }).catch(() => {});
});
