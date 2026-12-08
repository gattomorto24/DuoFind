// Apprendimento dalle decisioni manuali: una regressione logistica sui
// componenti del punteggio (foto, titolo, descrizione, prezzo) suggerisce
// nuovi pesi. L'utente vede il suggerimento e decide se applicarlo.

const KEYS = ['photo', 'title', 'desc', 'price'];
const sigmoid = (z) => 1 / (1 + Math.exp(-z));

export const MIN_DECISIONS = 10;

/**
 * @param {{decision: 'confirmed'|'rejected', components: object}[]} decisions
 * @returns {{ok: boolean, message?: string, weights?: object, accuracy?: number, n?: number}}
 */
export function suggestWeights(decisions) {
  const data = decisions.filter((d) => d.components && (d.decision === 'confirmed' || d.decision === 'rejected'));
  const pos = data.filter((d) => d.decision === 'confirmed').length;
  const neg = data.length - pos;
  if (data.length < MIN_DECISIONS || !pos || !neg) {
    return { ok: false, message: `Servono almeno ${MIN_DECISIONS} decisioni, sia conferme sia rifiuti (ora: ${pos} confermate, ${neg} rifiutate).` };
  }
  const X = data.map((d) => KEYS.map((k) => (d.components[k] === null || d.components[k] === undefined ? 0.5 : d.components[k])));
  const Y = data.map((d) => (d.decision === 'confirmed' ? 1 : 0));
  // Pesi delle classi bilanciati: evita che la classe più numerosa domini.
  const cw = [data.length / (2 * neg), data.length / (2 * pos)];
  let w = [1, 1, 1, 1]; let b = -2;
  const lr = 0.5; const l2 = 0.01;
  for (let it = 0; it < 3000; it++) {
    const g = [0, 0, 0, 0]; let gb = 0;
    for (let n = 0; n < X.length; n++) {
      const z = b + w.reduce((s, wi, i) => s + wi * X[n][i], 0);
      const err = (sigmoid(z) - Y[n]) * cw[Y[n]];
      for (let i = 0; i < 4; i++) g[i] += err * X[n][i];
      gb += err;
    }
    w = w.map((wi, i) => wi - lr * (g[i] / X.length + l2 * wi));
    b -= lr * (gb / X.length);
  }
  let correct = 0;
  for (let n = 0; n < X.length; n++) {
    const p = sigmoid(b + w.reduce((s, wi, i) => s + wi * X[n][i], 0));
    if ((p >= 0.5 ? 1 : 0) === Y[n]) correct++;
  }
  const positive = w.map((x) => Math.max(0, x));
  const sum = positive.reduce((s, x) => s + x, 0);
  if (!sum) return { ok: false, message: 'Le decisioni non indicano un componente utile: pesi invariati.' };
  const weights = Object.fromEntries(KEYS.map((k, i) => [k, Math.round((positive[i] / sum) * 100)]));
  return { ok: true, weights, accuracy: correct / X.length, n: data.length, raw: { w, b } };
}
