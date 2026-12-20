// Pilota automatico, parte del service worker: avvio, arresto, stato e la
// scheda che può lavorare. Il lavoro sulla pagina è in autopilot.js.
import './autopilot-core.js';

const core = globalThis.CronoBridgeAutopilotCore;
const NEW_LISTING_URL = 'https://www.vinted.it/items/new';
// Chiave di «Sposta DuoFind»: la copia vecchia non deve pubblicare.
const MOVED_KEY = 'duofindMoved';

const read = async () => (await chrome.storage.local.get(core.STATE_KEY))[core.STATE_KEY] || null;
const write = (value) => chrome.storage.local.set({ [core.STATE_KEY]: value });

// ------------------------------------------------------------ Controllo completo
// Il permesso «debugger» deve essere dichiarato tra quelli richiesti:
// Chrome non lo supporta tra i facoltativi. L'interruttore in Duo AI
// decide se usarlo, soltanto nella scheda del pilota:
//  - fa i clic veri del mouse che la pagina gli chiede (CB_AUTO_CLICK);
//  - le dice che è in primo piano e attiva, così Chrome non la rallenta
//    quando usi un'altra scheda o finestra.
// Niente altro: non legge la rete, non tocca le altre schede, non aggira le
// verifiche anti-robot (davanti a quelle il pilota si ferma come sempre).
const attached = new Set();

const hasDebugger = async () => {
  try { return Boolean(chrome.debugger) && await chrome.permissions.contains({ permissions: ['debugger'] }); } catch { return false; }
};

async function cdp(tabId, method, params = {}) {
  return chrome.debugger.sendCommand({ tabId }, method, params);
}

/** Collega il debugger alla scheda e la tiene «in primo piano». true se ci riesce. */
async function takeControl(tabId) {
  if (tabId == null || !await hasDebugger()) return false;
  try {
    if (!attached.has(tabId)) {
      try { await chrome.debugger.attach({ tabId }, '1.3'); } catch (error) {
        // Già collegato da una copia precedente del service worker: va bene.
        if (!/already attached/i.test(String(error?.message || error))) throw error;
      }
      attached.add(tabId);
    }
    await cdp(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await cdp(tabId, 'Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
    return true;
  } catch (error) {
    console.warn('Duo AI: controllo completo non disponibile:', error);
    attached.delete(tabId);
    return false;
  }
}

async function releaseControl(tabId) {
  if (tabId == null || !attached.has(tabId)) return;
  attached.delete(tabId);
  try { await chrome.debugger.detach({ tabId }); } catch { /* già staccato */ }
}

/** Clic vero del mouse nel punto (x, y) della pagina (pixel CSS dalla finestra). */
async function trustedClick(tabId, x, y) {
  if (!attached.has(tabId) || !Number.isFinite(x) || !Number.isFinite(y)) return false;
  const at = { x: Math.round(x), y: Math.round(y) };
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 });
  await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 });
  return true;
}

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
  await releaseControl(current.tabId);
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
export async function start(options, exclude = [], onlyKeys = null, ctl = {}, bookSource = false) {
  if ((await state()).running) throw new Error('Il pilota automatico è già al lavoro');
  const saved = await chrome.storage.local.get(['queue', MOVED_KEY]);
  if (saved[MOVED_KEY]) throw new Error('DuoFind è stato spostato: usa la copia nuova');
  const opts = core.normalizeOptions(options);
  const optionError = core.descriptionError(opts) || core.isbnError(opts);
  if (optionError) throw new Error(optionError);
  const run = {
    ...opts,
    bookSource,
    running: true,
    runId: crypto.randomUUID(),
    tabId: null,
    exclude: Array.isArray(exclude) ? exclude.filter((k) => typeof k === 'string') : [],
    onlyKeys: Array.isArray(onlyKeys) ? [...new Set(onlyKeys.filter((k) => typeof k === 'string'))] : null,
    seen: [], blocked: [], done: 0, failures: 0, phase: 'idle', key: '', reason: '', nextAt: 0, fresh: true,
    startedAt: new Date().toISOString(),
  };
  if (core.nextIndex(saved.queue || [], run) < 0) throw new Error('Non c\'è nessun annuncio in coda che il pilota possa fare');
  if (ctl.stopped) throw new Error('Avvio interrotto.');
  await write(run);
  await chrome.storage.local.set({ targetPlatform: 'vinted', workflowState: 'idle', [core.OPTIONS_KEY]: opts });
  if (ctl.stopped) { await stop(); throw new Error('Avvio interrotto.'); }
  const tab = await chrome.tabs.create({ url: NEW_LISTING_URL });
  // Controllo completo: solo se l'hai acceso e hai dato il permesso.
  const trusted = run.fullControl ? await takeControl(tab.id) : false;
  await write({ ...(await read()), tabId: tab.id, trusted, trustedNote: run.fullControl && !trusted ? 'Controllo completo non attivo (permesso non dato o rifiutato): lavoro nel modo di prima.' : '' });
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
  for (const q of queue) {
    if (q.status !== 'pending' || /^Esito incerto\b/i.test(q.autoError || '')) continue;
    delete q.autoError;
    delete q.autoCheck;
  }
  await chrome.storage.local.set({ queue });
  return state();
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'CB_AUTO_HELLO') {
      read().then(async (current) => {
        const owner = Boolean(sender.tab && current?.running && current.tabId === sender.tab.id);
        // A ogni pagina nuova si rimette la scheda «in primo piano» (anche dopo un riavvio del service worker).
        const trusted = owner && current.trusted ? await takeControl(sender.tab.id) : false;
        sendResponse({ owner: Boolean(sender.tab && current?.tabId === sender.tab.id), trusted });
      });
      return true;
    }
    if (message?.type === 'CB_AUTO_CLICK') {
      read().then(async (current) => {
        const tabId = sender.tab?.id;
        if (!current?.running || !current.trusted || tabId == null || current.tabId !== tabId) return sendResponse({ ok: false });
        if (!attached.has(tabId) && !await takeControl(tabId)) return sendResponse({ ok: false });
        sendResponse({ ok: await trustedClick(tabId, Number(message.x), Number(message.y)).catch(() => false) });
      });
      return true;
    }
    return false;
  });
  chrome.tabs?.onRemoved?.addListener(async (tabId) => {
    attached.delete(tabId);
    const current = await read();
    if (current?.running && current.tabId === tabId) await halt(current, 'La scheda di Vinted è stata chiusa.');
  });
  // «Annulla» sull'avviso di Chrome: si continua nel modo di prima, senza fermarsi.
  chrome.debugger?.onDetach?.addListener(async ({ tabId }) => {
    attached.delete(tabId);
    const current = await read();
    if (current?.running && current.tabId === tabId && current.trusted) {
      await write({ ...current, trusted: false, trustedNote: 'Controllo completo tolto (avviso di Chrome chiuso): continuo nel modo di prima.' });
    }
  });
}
