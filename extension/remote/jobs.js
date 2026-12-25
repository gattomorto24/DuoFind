// Le operazioni viste da lontano: come si passa dallo stato del motore
// (cronobridge/autopilot-core.js, STATE_KEY) a righe leggibili sul telefono.
// Funzioni pure: niente rete, niente chrome.*.
import '../../cronobridge/autopilot-core.js';
import { describeProblem, isUncertain } from './problems.js';

const core = globalThis.CronoBridgeAutopilotCore;
export const ENDED = new Set(['completed', 'failed', 'cancelled']);
export const SKIPPED_BY_USER = 'Saltato da te da DuoFind Remote';

const PHASES = {
  form: 'Apre il modulo', photos: 'Carica le foto', category: 'Sceglie la categoria', details: 'Compila i dettagli',
  check: 'Controlla i dati', filling: 'Compila il modulo', submitting: 'Aspetta la risposta di Vinted', waiting: 'Pausa fra due annunci', idle: 'Prepara il prossimo',
};
export const phaseLabel = (phase) => PHASES[phase] || '';

export const cents = (text) => {
  const n = Number.parseFloat(String(text ?? '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
};
const https = (url) => (/^https:\/\//.test(String(url || '')) ? String(url).slice(0, 500) : null);
export const smallPhoto = (url) => https(String(url || '').replace(/\/s-l\d+\.(jpg|jpeg|webp|png)/i, '/s-l225.$1'));
export const itemKey = (queueKey) => String(queueKey || '').replace(/^duofind:/, '');
export const queueKey = (key) => (/^ebay:/.test(key) ? `duofind:${key}` : key);

/** I dati di un annuncio che servono per riconoscerlo, mai descrizioni o foto intere. */
export function itemFacts(q, options = {}) {
  const category = core.splitPath?.(options.category)?.join(' > ') || q.autoCategory || q.parametri?.categoryFinal || q.sourceCategory || '';
  return {
    title: String(q.title || q.itemId || '').slice(0, 200),
    price_cents: cents(core.priceFor(q, options) || q.price),
    category: String(category).slice(0, 200) || null,
    images: core.photoCount(q),
    image_url: smallPhoto((q.imageUrls || [])[0]),
    source_url: https(q.ebayUrl || q.itemUrl),
    target_url: https(q.vintedListingUrl),
  };
}

export function newItem(q, ordinal, options) {
  return { ...itemFacts(q, options), key: itemKey(q.key), ordinal, status: 'pending', attempts: 0, dirty: true };
}

const CHANGES = ['title', 'price_cents', 'category', 'images', 'image_url', 'source_url', 'target_url', 'status', 'phase', 'attempts'];
/** Aggiorna un annuncio; true se è cambiato qualcosa da raccontare. */
export function patchItem(item, patch) {
  let changed = false;
  for (const k of CHANGES) if (k in patch && patch[k] !== undefined && item[k] !== patch[k]) { item[k] = patch[k]; changed = true; }
  if ('problem' in patch && JSON.stringify(item.problem ?? null) !== JSON.stringify(patch.problem ?? null)) { item.problem = patch.problem; changed = true; }
  if (changed) item.dirty = true;
  return changed;
}

/**
 * Porta dentro l'operazione lo stato del motore.
 * @param {object} job operazione (job.items: Map-like {chiave: annuncio})
 * @param {{run: object, queue: object[], stage: object}} snap
 * @returns {{type: 'completed'|'failed'|'uncertain'|'skipped'|'started', item: object}[]} novità sugli annunci
 */
export function followRun(job, { run, queue, stage }, now) {
  const news = [];
  const byKey = new Map(queue.map((q) => [q.key, q]));
  const seen = new Set(run.seen || []);
  const blocked = new Map((run.blocked || []).map((b) => [b.key, b.reason]));
  const excluded = new Set(run.exclude || []);
  const current = run.running && ['filling', 'submitting'].includes(run.phase) ? run.key : '';

  // Un lotto avviato dal computer si conosce strada facendo.
  if (job.origin === 'local') {
    for (const key of [...seen, ...blocked.keys(), current].filter(Boolean)) {
      const k = itemKey(key);
      if (!job.items[k] && byKey.get(key)) job.items[k] = newItem(byKey.get(key), Object.keys(job.items).length, run);
    }
  }
  for (const item of Object.values(job.items)) {
    const key = queueKey(item.key);
    const q = byKey.get(key);
    if (!q) continue;
    const before = item.status;
    const facts = itemFacts(q, run);
    if (key === current) {
      const phase = run.phase === 'submitting' ? 'submitting' : stage?.runId === run.runId && stage.key === key ? stage.stage : 'filling';
      patchItem(item, { ...facts, status: 'running', phase, attempts: (item.base || 0) + (run.tries?.[key] || 1), problem: null });
      if (before !== 'running') { item.started_at = now; item.finished_at = null; news.push({ type: 'started', item }); }
      continue;
    }
    const reason = q.autoError || blocked.get(key) || '';
    let status = before === 'running' ? 'pending' : before;
    let problem = item.problem ?? null;
    if (reason === SKIPPED_BY_USER) { status = 'skipped'; problem = describeProblem(reason); }
    else if (isUncertain(reason)) { status = 'attention'; problem = { ...describeProblem(reason), ...(before === 'attention' ? pick(item.problem, ['found', 'checked_at']) : {}) }; }
    else if (reason && (seen.has(key) || q.autoError)) { status = 'failed'; problem = describeProblem(reason); }
    else if (seen.has(key)) { status = 'completed'; problem = null; }
    else if (q.status === 'published' && before !== 'completed') { status = 'skipped'; problem = describeProblem('Già pubblicato in un lotto precedente'); }
    else if (excluded.has(key) && before === 'pending') { status = 'skipped'; problem = describeProblem('Già su Vinted, oppure somiglia a un annuncio che c’è già'); }
    if (status !== before || problem) patchItem(item, { ...facts, status, phase: null, problem });
    if (status === before) continue;
    if (status === 'pending') continue;
    item.finished_at = now;
    news.push({ type: { completed: 'completed', failed: 'failed', attention: 'uncertain', skipped: 'skipped' }[status], item });
  }
  return news;
}

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

export function counts(job) {
  const c = { total: 0, done: 0, failed: 0, skipped: 0 };
  for (const it of Object.values(job.items)) {
    c.total++;
    if (it.status === 'completed') c.done++;
    else if (it.status === 'failed' || it.status === 'attention') c.failed++;
    else if (it.status === 'skipped') c.skipped++;
  }
  // Un lotto locale sa quanti ne vuole fare prima di sapere quali.
  if (job.origin === 'local') c.total = Math.max(c.total, job.planned || 0);
  return c;
}

/** Com'è finito (o perché si è fermato) un giro che non lavora più. */
export function restOf(run) {
  if (run.paused) return { status: 'paused' };
  const reason = String(run.reason || '');
  if (/^fermato da te/i.test(reason)) return { status: 'stopped' };
  if (!reason || /^prova finita/i.test(reason)) return { status: 'ended' };
  return { status: 'attention', problem: describeProblem(reason, { stop: true }) };
}

/** Secondi che mancano, solo se ci sono almeno tre annunci misurati. */
export function estimate(job, pauseSec = 0) {
  const times = Object.values(job.items).filter((i) => i.started_at && i.finished_at && ['completed', 'failed'].includes(i.status))
    .map((i) => (Date.parse(i.finished_at) - Date.parse(i.started_at)) / 1000).filter((s) => s > 0 && s < 1800).slice(-10);
  const { total, done, failed, skipped } = counts(job);
  const left = Math.max(0, total - done - failed - skipped);
  if (times.length < 3) return { remaining: left, eta_seconds: null, avg_seconds: null };
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  return { remaining: left, eta_seconds: Math.round(left * avg + Math.max(0, left - 1) * pauseSec), avg_seconds: Math.round(avg) };
}

const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
export function summary(job) {
  const c = counts(job);
  const mode = job.params?.options?.mode;
  const parts = [mode === 'check' ? many(c.done, 'provato', 'provati') : mode === 'draft' ? many(c.done, 'salvato in bozza', 'salvati in bozza') : job.type === 'prepare' ? many(c.done, 'preparato', 'preparati') : many(c.done, 'pubblicato', 'pubblicati')];
  if (c.failed) parts.push(`${c.failed} da sistemare`);
  if (c.skipped) parts.push(many(c.skipped, 'saltato', 'saltati'));
  return parts.join(', ');
}
