// Web Worker: esegue il motore di abbinamento senza bloccare l'interfaccia.
import { runMatching } from '../engine/matcher.js';

self.onmessage = (e) => {
  const { id, listings, settings, decisions } = e.data;
  try {
    let last = 0;
    const result = runMatching(listings, settings, decisions, (p) => {
      const t = Date.now();
      if (t - last > 120) { last = t; self.postMessage({ id, type: 'progress', ...p }); }
    });
    self.postMessage({ id, type: 'done', result });
  } catch (err) {
    self.postMessage({ id, type: 'error', message: err.message || String(err), stack: err.stack });
  }
};
