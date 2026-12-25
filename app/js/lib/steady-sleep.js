// Attese che restano puntuali anche se la scheda è in secondo piano
// (serve ai lavori lunghi, come la Sincronizzazione completa).

let worker = null;
let next = 1;
const waiting = new Map();

function timer() {
  if (!worker) {
    worker = new Worker(new URL('../workers/timer-worker.js', import.meta.url));
    worker.onmessage = ({ data }) => { const f = waiting.get(data); waiting.delete(data); f?.(); };
    // Worker non disponibile: chi aspetta non resta appeso, si torna ai timer normali.
    worker.onerror = () => { worker = false; const all = [...waiting.values()]; waiting.clear(); all.forEach((f) => f()); };
  }
  return worker;
}

/** @param {{wake?: Set<Function>}} [ctl] chi ferma il lavoro chiama le funzioni in `wake` per interrompere l'attesa */
export function steadySleep(ms, ctl) {
  return new Promise((resolve) => {
    let w = false;
    try { w = worker === false ? false : timer(); } catch { worker = false; }
    if (!w) { setTimeout(resolve, ms); return; }
    const id = next++;
    const done = () => { ctl?.wake?.delete(done); if (waiting.delete(id)) w.postMessage({ id }); resolve(); };
    waiting.set(id, done);
    ctl?.wake?.add(done);
    w.postMessage({ id, ms });
  });
}
