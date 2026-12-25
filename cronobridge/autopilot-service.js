// Pilota automatico, parte del service worker: avvio, arresto, stato e la
// scheda che può lavorare. Il lavoro sulla pagina è in autopilot.js.
import './autopilot-core.js';
import { heldPublicationKeys, PUBLICATION_REVIEW } from '../app/js/services/vinted-publications.js';
import { ARCHIVE_KEY } from '../app/js/services/wardrobe-link.js';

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
  const next = { ...current, running: false, resumable: true, paused: false, phase: 'idle', reason, finishedAt: new Date().toISOString() };
  // Prima l'annuncio, poi lo stato: chi vede il lotto fermo trova già segnato l'esito incerto.
  if (current.phase === 'submitting' && current.key) {
    const { queue = [] } = await chrome.storage.local.get('queue');
    const item = queue.find((q) => q.key === current.key && q.status === 'pending');
    if (item) {
      item.autoError = core.UNCERTAIN;
      await chrome.storage.local.set({ queue });
    }
  }
  await write(next);
  await releaseControl(current.tabId);
  return next;
}

export async function state() {
  let current = await read();
  // Dopo un riavvio del browser la scheda non c'è più.
  if (current?.running && !await tabExists(current.tabId)) current = await halt(current, 'La scheda di Vinted è stata chiusa.');
  const { queue = [], [core.PAUSE_KEY]: pauseRun, [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } =
    await chrome.storage.local.get(['queue', core.PAUSE_KEY, ARCHIVE_KEY, PUBLICATION_REVIEW]);
  const held = heldPublicationKeys(queue, archive, review);
  return {
    ...(current || {}),
    running: Boolean(current?.running),
    pausing: Boolean(current?.running && pauseRun === current.runId),
    ...core.resumeActions(queue, current, held),
    ready: queue.filter(q => q.status === 'pending' && !q.autoError && !held.has(q.key)).length,
    retryable: queue.filter(q => core.canRetryItem(q) && !held.has(q.key)).length,
    review,
    failed: queue.filter((q) => q.status === 'pending' && q.autoError).map((q) => ({ key: q.key, title: q.title || '', reason: q.autoError })),
  };
}

/**
 * Avvia il giro in una scheda nuova.
 * @param {object} options vedi autopilot-core.js
 * @param {string[]} [exclude] chiavi da non pubblicare (già su Vinted, vendute…)
 * @param {{stopped?: boolean, jobId?: string}} [ctl] jobId: lotto chiesto da DuoFind Remote;
 *   le sue opzioni valgono solo per quel lotto, le tue di Duo AI non cambiano.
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
    ...(ctl.jobId ? { jobId: ctl.jobId } : {}),
    bookSource,
    running: true,
    runId: crypto.randomUUID(),
    tabId: null,
    exclude: Array.isArray(exclude) ? exclude.filter((k) => typeof k === 'string') : [],
    onlyKeys: [...new Set((Array.isArray(onlyKeys) ? onlyKeys : (saved.queue || []).map(q => q.key)).filter(k => typeof k === 'string'))],
    seen: [], blocked: [], done: 0, failures: 0, phase: 'idle', key: '', reason: '', nextAt: 0, fresh: true,
    startedAt: new Date().toISOString(),
  };
  if (core.nextIndex(saved.queue || [], run) < 0) throw new Error('Non c\'è nessun annuncio in coda che il pilota possa fare');
  if (ctl.stopped) throw new Error('Avvio interrotto.');
  await chrome.storage.local.set({ targetPlatform: 'vinted', workflowState: 'idle', ...(ctl.jobId ? {} : { [core.OPTIONS_KEY]: opts }) });
  return openRun(run, ctl);
}

async function openRun(run, ctl, existingTab = null) {
  if (ctl.stopped) throw new Error('Avvio interrotto.');
  const tab = existingTab || await chrome.tabs.create({ url: 'about:blank' });
  try {
    const trusted = run.fullControl ? await takeControl(tab.id) : false;
    if (ctl.stopped) throw new Error('Avvio interrotto.');
    await write({ ...run, tabId: tab.id, trusted, trustedNote: run.fullControl && !trusted ? 'Controllo completo non attivo: lavoro nel modo di prima.' : '' });
    await chrome.tabs.update(tab.id, existingTab ? { active: true } : { url: NEW_LISTING_URL });
    if (existingTab) {
      const ready = await chrome.tabs.sendMessage(tab.id, { type: 'CB_AUTO_READY' }).catch(() => null);
      if (!ready?.ready) await chrome.tabs.reload(tab.id);
    }
    return state();
  } catch (error) {
    const current = await read();
    if (current?.runId === run.runId) await halt(current, 'Impossibile aprire la scheda del pilota.');
    await releaseControl(tab.id);
    if (!existingTab) await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
}

export async function owns(tabId) {
  return tabId != null && (await read())?.tabId === tabId;
}

export async function pause() {
  const current = await read();
  if (current?.running) await chrome.storage.local.set({ [core.PAUSE_KEY]: current.runId });
  return state();
}

export async function advance() {
  const current = await read();
  const pause = (await chrome.storage.local.get(core.PAUSE_KEY))[core.PAUSE_KEY];
  if (current?.running && current.phase === 'waiting' && current.afterSuccess && current.done < current.limit && pause !== current.runId) {
    await chrome.storage.local.set({ [core.ADVANCE_KEY]: { runId: current.runId, nextAt: current.nextAt } });
  }
  return state();
}

export async function resume(exclude, ctl, previousRunId, recover = false) {
  const current = await read();
  const { queue = [], [MOVED_KEY]: moved, [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } =
    await chrome.storage.local.get(['queue', MOVED_KEY, ARCHIVE_KEY, PUBLICATION_REVIEW]);
  if (moved) throw new Error('DuoFind è stato spostato: usa la copia nuova');
  if (!current?.runId || current.runId !== previousRunId || current.running || !(current.resumable ?? Boolean(current.reason)) || !(current.done < current.limit)) {
    throw new Error('Non c’è un lotto interrotto da riprendere.');
  }
  const run = {
    ...current, runId: crypto.randomUUID(), running: true, resumable: false, paused: false, failures: 0,
    reason: '', finishedAt: null, phase: 'waiting', key: '', nextAt: 0, fresh: false, retrying: null,
    exclude: [...new Set([...(current.exclude || []), ...exclude, ...heldPublicationKeys(queue, archive, review)])],
    onlyKeys: core.runKeys(queue, current)
  };
  const reset = recover ? resetFailures(queue, new Set(run.exclude), new Set(run.onlyKeys)) : new Set();
  if (reset.size) Object.assign(run, withoutFailures(run, reset));
  if (core.nextIndex(queue, run) < 0) throw new Error('Nel lotto non restano annunci pronti da pubblicare.');
  if (ctl.stopped) throw new Error('Avvio interrotto.');
  if (reset.size) await chrome.storage.local.set({ queue, [core.STATE_KEY]: withoutFailures(current, reset) });
  const tab = current.tabId == null ? null : await chrome.tabs.get(current.tabId).catch(() => null);
  const existing = /^https:\/\/(?:www\.)?vinted\.(?:it|com)\//i.test(tab?.url || '') ? tab : null;
  return openRun(run, ctl, existing);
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

function resetFailures(queue, held, scope = null) {
  const reset = new Set();
  for (const q of queue) {
    if (!core.canRetryItem(q) || held.has(q.key) || (scope && !scope.has(q.key))) continue;
    reset.add(q.key);
    delete q.autoError;
    delete q.autoCheck;
  }
  return reset;
}

function withoutFailures(current, reset) {
  return {
    ...current, seen: (current.seen || []).filter(key => !reset.has(key)),
    blocked: (current.blocked || []).filter(item => !reset.has(item.key)),
    tries: Object.fromEntries(Object.entries(current.tries || {}).filter(([key]) => !reset.has(key)))
  };
}

/** Rimette in gioco gli annunci saltati (dopo averli sistemati). */
export async function retry() {
  const current = await read();
  if (current?.running) throw new Error('Metti in pausa Duo AI prima di rimettere in coda i saltati.');
  const { queue = [], [ARCHIVE_KEY]: archive, [PUBLICATION_REVIEW]: review } =
    await chrome.storage.local.get(['queue', ARCHIVE_KEY, PUBLICATION_REVIEW]);
  const reset = resetFailures(queue, heldPublicationKeys(queue, archive, review));
  if (reset.size) await chrome.storage.local.set({ queue, ...(current ? { [core.STATE_KEY]: withoutFailures(current, reset) } : {}) });
  return state();
}

/**
 * Come retry(), ma solo per questi annunci. Un esito incerto si rimette in
 * gioco soltanto con `uncertain`: chi lo chiede ha già controllato su Vinted.
 */
export async function retryKeys(keys, { uncertain = false } = {}) {
  const current = await read();
  if (current?.running) throw new Error('Metti in pausa Duo AI prima di rimettere in coda i saltati.');
  const wanted = new Set(keys);
  const { queue = [] } = await chrome.storage.local.get('queue');
  const reset = new Set();
  for (const q of queue) {
    if (!wanted.has(q.key) || q.status !== 'pending' || !(core.canRetryItem(q) || q.autoCheck || (uncertain && q.autoError))) continue;
    delete q.autoError;
    delete q.autoCheck;
    reset.add(q.key);
  }
  if (reset.size) await chrome.storage.local.set({ queue, ...(current ? { [core.STATE_KEY]: withoutFailures(current, reset) } : {}) });
  return reset.size;
}

/** Cambia un annuncio in coda e rilegge: il pilota riscrive la coda mentre lavora. */
export async function editQueue(key, patch) {
  for (let i = 0; i < 4; i++) {
    const { queue = [] } = await chrome.storage.local.get('queue');
    const at = queue.findIndex((q) => q.key === key);
    if (at < 0) throw new Error('L’annuncio non è più nella coda.');
    const same = Object.entries(patch).every(([k, v]) => JSON.stringify(queue[at][k]) === JSON.stringify(v));
    if (same && i) return;
    queue[at] = { ...queue[at], ...patch };
    await chrome.storage.local.set({ queue });
    await new Promise((r) => setTimeout(r, 250));
  }
}

/**
 * Immagine della sola scheda del pilota, e solo mentre mostra il modulo di
 * vendita o un annuncio: mai accesso, messaggi, profilo o altre finestre.
 * @returns {Promise<Blob>} JPEG largo al massimo 1000 px
 */
export async function screenshot() {
  const current = await read();
  const tab = current?.tabId == null ? null : await chrome.tabs.get(current.tabId).catch(() => null);
  if (!tab) throw new Error('La scheda di Vinted usata da Duo AI non è aperta.');
  let url; try { url = new URL(tab.url); } catch { url = null; }
  if (!url || !/(^|\.)vinted\.(it|com)$/i.test(url.hostname) || !(core.isNewListingPath(url.pathname) || core.isSuccessPath(url.pathname))) {
    throw new Error('La scheda mostra una pagina che non si fotografa (accesso, profilo o messaggi).');
  }
  if (!await hasDebugger()) throw new Error('Manca il permesso di Chrome per fotografare la scheda.');
  const borrowed = !attached.has(tab.id);
  if (borrowed) await chrome.debugger.attach({ tabId: tab.id }, '1.3').catch((e) => { if (!/already attached/i.test(String(e?.message || e))) throw e; });
  try {
    const { data } = await cdp(tab.id, 'Page.captureScreenshot', { format: 'jpeg', quality: 70 });
    const full = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
    const scale = Math.min(1, 1000 / full.width);
    const canvas = new OffscreenCanvas(Math.round(full.width * scale), Math.round(full.height * scale));
    canvas.getContext('2d').drawImage(full, 0, 0, canvas.width, canvas.height);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.6 });
  } finally {
    if (borrowed) await chrome.debugger.detach({ tabId: tab.id }).catch(() => {});
  }
}

if (globalThis.chrome?.runtime?.onMessage) {
  chrome.runtime.onInstalled?.addListener(async ({ reason, previousVersion }) => {
    if (reason !== 'update') return;
    const [major, minor, patch] = String(previousVersion || '').split('.').map(Number);
    if ((major * 1e6 + minor * 1e3 + patch) < 2006001) {
      const saved = (await chrome.storage.local.get(core.OPTIONS_KEY))[core.OPTIONS_KEY];
      if (saved) await chrome.storage.local.set({ [core.OPTIONS_KEY]: core.upgradeOptions(saved) });
    }
    const current = await read();
    if (current?.running) await halt(current, 'DuoFind è stato aggiornato. Puoi riprendere il lotto.');
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    const change = changes[core.STATE_KEY];
    if (area === 'local' && change?.oldValue?.running && change.newValue && !change.newValue.running) {
      releaseControl(change.oldValue.tabId).catch(() => {});
    }
  });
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
