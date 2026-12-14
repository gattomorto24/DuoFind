// Pilota automatico, parte del service worker: avvio, arresto, stato e la
// scheda che può lavorare. Il lavoro sulla pagina è in autopilot.js.
import './autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;
const NEW_LISTING_URL = 'https://www.vinted.it/items/new';
// Chiave di «Sposta DuoFind»: la copia vecchia non deve pubblicare.
const MOVED_KEY = 'duofindMoved';

const read = async () => (await chrome.storage.local.get(core.STATE_KEY))[core.STATE_KEY] || null;
const write = (value) => chrome.storage.local.set({ [core.STATE_KEY]: value });

async function tabExists(tabId) {
  if (tabId == null) return false;
  try { await chrome.tabs.get(tabId); return true; } catch { return false; }
}

/** Ferma il giro. Se era a metà di «Carica», quell'annuncio non si ripete da solo. */
async function halt(current, reason) {
  if (current.phase === 'submitting' && current.key) {
    const { queue = [] } = await chrome.storage.local.get('queue');
    const item = queue.find((q) => q.key === current.key && q.status === 'pending');
    if (item) {
      item.autoError = 'Esito incerto: controlla sul tuo profilo Vinted se è stato pubblicato';
      await chrome.storage.local.set({ queue });
    }
  }
  const next = { ...current, running: false, phase: 'idle', reason, finishedAt: new Date().toISOString() };
  await write(next);
  return next;
}

export async function state() {
  let current = await read();
  // Dopo un riavvio del browser la scheda non c'è più.
  if (current?.running && !await tabExists(current.tabId)) current = await halt(current, 'La scheda di Vinted è stata chiusa.');
  const { queue = [], [core.DAY_KEY]: day } = await chrome.storage.local.get(['queue', core.DAY_KEY]);
  return {
    ...(current || {}),
    running: Boolean(current?.running),
    failed: queue.filter((q) => q.status === 'pending' && q.autoError).map((q) => ({ key: q.key, title: q.title || '', reason: q.autoError })),
    today: core.usedToday(day),
    dailyCap: core.DAILY_CAP,
  };
}

/**
 * Avvia il giro in una scheda nuova.
 * @param {object} options vedi autopilot-core.js
 * @param {string[]} [exclude] chiavi da non pubblicare (già su Vinted, vendute…)
 */
export async function start(options, exclude = []) {
  if ((await state()).running) throw new Error('Il pilota automatico è già al lavoro');
  const saved = await chrome.storage.local.get(['queue', MOVED_KEY]);
  if (saved[MOVED_KEY]) throw new Error('DuoFind è stato spostato: usa la copia nuova');
  const run = {
    ...core.normalizeOptions(options),
    running: true,
    runId: crypto.randomUUID(),
    tabId: null,
    exclude: Array.isArray(exclude) ? exclude.filter((k) => typeof k === 'string').slice(0, 2000) : [],
    seen: [], blocked: [], done: 0, failures: 0, phase: 'idle', key: '', reason: '', nextAt: 0, fresh: true,
    startedAt: new Date().toISOString(),
  };
  if (core.nextIndex(saved.queue || [], run) < 0) throw new Error('Non c\'è nessun annuncio in coda che il pilota possa fare');
  await write(run);
  await chrome.storage.local.set({ targetPlatform: 'vinted', workflowState: 'idle', [core.OPTIONS_KEY]: core.normalizeOptions(options) });
  const tab = await chrome.tabs.create({ url: NEW_LISTING_URL });
  await write({ ...(await read()), tabId: tab.id });
  return state();
}

/**
 * Le impostazioni di Duo AI (le stesse in DuoFind e in CronoBridge), più
 * quelle di CronoBridge che il pilota usa anche lui.
 * @param {object} [patch] se c'è, si salvano
 */
export async function options(patch) {
  const key = core.OPTIONS_KEY;
  if (patch && typeof patch === 'object') {
    const saved = (await chrome.storage.local.get(key))[key] || {};
    await chrome.storage.local.set({ [key]: core.normalizeOptions({ ...saved, ...patch }) });
  }
  const s = await chrome.storage.local.get([key, 'fixedCategoryPath', 'fixedIsbn', 'queuePriceStrategy', 'queue', 'duoAiVintedCatalog']);
  const queue = Array.isArray(s.queue) ? s.queue : [];
  return {
    options: core.normalizeOptions(s[key] || {}),
    stored: Boolean(s[key]),
    crono: {
      category: core.splitPath(s.fixedCategoryPath).join(' > '),
      isbn: core.isbnShape(s.fixedIsbn) ? core.cleanIsbn(s.fixedIsbn) : '',
      priceStrategy: s.queuePriceStrategy === 'adjusted' ? 'adjusted' : 'original',
    },
    pending: queue.filter((q) => q?.status === 'pending').length,
    // Il catalogo di Vinted letto dal modulo «Vendi» (vuoto finché non lo si apre).
    catalog: Array.isArray(s.duoAiVintedCatalog?.paths) ? s.duoAiVintedCatalog.paths : [],
  };
}

export async function stop() {
  const current = await read();
  if (current?.running) await halt(current, 'Fermato da te.');
  return state();
}

/** Rimette in gioco gli annunci saltati (dopo averli sistemati). */
export async function retry() {
  const { queue = [] } = await chrome.storage.local.get('queue');
  for (const q of queue) { delete q.autoError; delete q.autoCheck; }
  await chrome.storage.local.set({ queue });
  return state();
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== 'CB_AUTO_HELLO') return false;
    read().then((current) => sendResponse({ owner: Boolean(sender.tab && current?.tabId === sender.tab.id) }));
    return true;
  });
  chrome.tabs?.onRemoved?.addListener(async (tabId) => {
    const current = await read();
    if (current?.running && current.tabId === tabId) await halt(current, 'La scheda di Vinted è stata chiusa.');
  });
}
