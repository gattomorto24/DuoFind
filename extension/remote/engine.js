// Il ponte fra l'agente e Duo AI: niente motore nuovo, solo le funzioni che
// usano già i tasti dell'app. Gli «appigli» (hooks) li dà extension/background.js.
import '../../cronobridge/autopilot-core.js';
import * as autopilot from '../../cronobridge/autopilot-service.js';

const core = globalThis.CronoBridgeAutopilotCore;
const TASK = 'duofindRemoteTask'; // in chrome.storage.session: vive quanto il browser
const FRESH = 'duofindRemoteFresh';

/**
 * @param {object} hooks
 *  - startChecked(msg, resume): avvio con tutti i controlli di Duo AI
 *  - starting(): fase dell'avvio in corso, o null
 *  - abortStart(): interrompe un avvio in corso
 *  - verify(): verifica dei pubblicati
 *  - openWorker(query, info): apre il documento nascosto; false se è occupato
 *  - workerInfo(): { open, ... }
 *  - reading(): letture in corso e ultime letture dei profili (reading.js)
 *  - stopWorker(): chiede al documento nascosto di fermarsi
 *  - catalog(): { items, meta }
 *  - checkUpdate(), restart(): ultima release di GitHub; riavvio sui file nuovi
 */
export function createEngine(hooks) {
  const waitingTasks = new Map();

  const engine = {
    async fresh() {
      const { [FRESH]: seen } = await chrome.storage.session.get(FRESH);
      if (seen) return false;
      await chrome.storage.session.set({ [FRESH]: Date.now() });
      return true;
    },

    async snapshot() {
      const run = await autopilot.state();
      const s = await chrome.storage.local.get(['queue', core.STAGE_KEY, 'duofindMoved']);
      return { run: run.runId ? run : null, queue: s.queue || [], stage: s[core.STAGE_KEY] || null, moved: Boolean(s.duofindMoved), starting: hooks.starting(), background: await hooks.workerInfo(), reading: await hooks.reading() };
    },

    // Le opzioni scelte da lontano si appoggiano a quelle di Duo AI su questo
    // computer: controllo completo, ISBN e simili restano come li hai messi tu.
    async start({ jobId, options, keys, books }) {
      const saved = (await chrome.storage.local.get(core.OPTIONS_KEY))[core.OPTIONS_KEY] || {};
      return hooks.startChecked({ options: { ...saved, ...options }, onlyKeys: keys, jobId, sourceCategoryId: books ? '267' : undefined }, false);
    },
    resume: ({ retryFailed }) => hooks.startChecked({ retryFailed }, true),
    pause: () => autopilot.pause(),
    async stop() { hooks.abortStart(); return autopilot.stop(); },
    abort() { hooks.abortStart(); if (waitingTasks.size) hooks.stopWorker(); },
    retryKeys: (keys, o) => autopilot.retryKeys(keys, o),
    editQueue: (key, patch) => autopilot.editQueue(key, patch),
    screenshot: () => autopilot.screenshot(),
    verify: () => hooks.verify(),
    catalog: () => hooks.catalog(),

    async readyKeys() {
      const { queue } = await engine.snapshot();
      const held = await hooks.heldKeys();
      return queue.filter((q) => q.status === 'pending' && !q.autoError && !held.has(q.key)).map((q) => q.key);
    },

    /** Aggiornamento dell'archivio, come «Aggiorna ora». */
    async sync() { return (await hooks.openWorker('manual=1', { manual: true })) ? {} : { busy: true }; },

    checkUpdate: () => hooks.checkUpdate(),
    restart: () => hooks.restart(),
    /** Scarica e scrive la versione nuova (app/js/services/remote-update.js). */
    update: (id, onProgress) => engine.prepare({ id, kind: 'update' }, onProgress),

    /** Scelta e preparazione degli annunci nel documento nascosto (serve il DOM). */
    async prepare(task, onProgress) {
      const saved = (await chrome.storage.session.get(TASK))[TASK];
      if (saved?.id === task.id && saved.result) { await chrome.storage.session.remove(TASK); return saved.result; }
      const same = saved?.id === task.id && (await hooks.workerInfo()).open;
      if (!same) {
        if ((await hooks.workerInfo()).open) return { busy: true };
        await chrome.storage.session.set({ [TASK]: task });
        if (!await hooks.openWorker('task=1', { task: task.id })) return { busy: true };
      }
      return new Promise((resolve) => waitingTasks.set(task.id, { resolve, onProgress }));
    },

    // Messaggi del documento nascosto.
    async taskSpec() {
      const task = (await chrome.storage.session.get(TASK))[TASK];
      return task && !task.result ? task : null;
    },
    taskProgress({ id, phase }) { waitingTasks.get(id)?.onProgress(phase); },
    async taskDone({ id, result }) {
      const w = waitingTasks.get(id);
      waitingTasks.delete(id);
      if (w) { await chrome.storage.session.remove(TASK); w.resolve(result); } else {
        // Il service worker si era addormentato: l'agente lo ritira al prossimo giro.
        const task = (await chrome.storage.session.get(TASK))[TASK];
        if (task?.id === id) await chrome.storage.session.set({ [TASK]: { ...task, result } });
      }
    },
    /** Il documento si è chiuso: chi aspettava non resta appeso. */
    workerClosed() {
      for (const [id, w] of waitingTasks) { waitingTasks.delete(id); w.resolve({ error: 'Preparazione interrotta prima della fine' }); }
    },
  };
  return engine;
}
