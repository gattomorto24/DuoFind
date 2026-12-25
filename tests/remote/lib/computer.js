/*
  Un computer con DuoFind, senza browser: agente, adattatore e servizio di
  Duo AI sono quelli veri; di finto c'è Chrome (memoria, schede), la rete (le
  funzioni SQL vere si chiamano in PGlite) e la pagina di Vinted: «work()» fa
  quello che fa cronobridge/autopilot.js sullo stato e sulla coda. La pagina
  vera è provata a parte in tests/unit/autopilot.test.js.
*/
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';

const als = new AsyncLocalStorage();
Object.defineProperty(globalThis, 'chrome', { configurable: true, get: () => als.getStore()?.chrome });

const { createAgent } = await import('../../../extension/remote/agent.js');
const { createEngine } = await import('../../../extension/remote/engine.js');
const { createReading } = await import('../../../extension/remote/reading.js');
const { RemoteError } = await import('../../../extension/remote/client.js');
const autopilot = await import('../../../cronobridge/autopilot-service.js');
const core = globalThis.CronoBridgeAutopilotCore;

function area(data = {}) {
  return {
    data,
    async get(keys) { const out = {}; for (const k of keys == null ? Object.keys(data) : [].concat(typeof keys === 'string' ? keys : keys)) if (k in data) out[k] = structuredClone(data[k]); return out; },
    async set(values) { for (const [k, v] of Object.entries(values)) data[k] = structuredClone(v); },
    async remove(keys) { for (const k of [].concat(keys)) delete data[k]; },
  };
}

export const listing = (n, extra = {}) => ({ key: `duofind:ebay:${100000 + n}`, title: `Libro di prova ${n}`, price: '10', originalPrice: '10', sourceCategory: 'Libri e riviste', imageUrls: ['https://i.ebayimg.com/images/g/a/s-l1600.jpg'], ebayUrl: `https://www.ebay.it/itm/${100000 + n}`, status: 'pending', description: 'Descrizione privata che non deve uscire', ...extra });
export const id = (n) => `ebay:${100000 + n}`;

export function createComputer(d, { name = 'PC di casa', archive = [] } = {}) {
  const local = area({ queue: [] });
  let session = area();
  const tabs = new Map(); let nextTab = 1;
  const net = { up: true, calls: [], uploads: [] };
  const time = { shift: 0 };
  let worker = null; let agent; let engine;
  const chrome = {
    runtime: {}, permissions: { contains: async () => false },
    storage: { local, get session() { return session; } },
    tabs: {
      get: async (t) => { if (!tabs.has(t)) throw new Error('No tab'); return tabs.get(t); },
      create: async ({ url }) => { const t = { id: nextTab++, url }; tabs.set(t.id, t); return t; },
      update: async (t, p) => Object.assign(tabs.get(t), p), reload: async () => {}, remove: async (t) => { tabs.delete(t); }, sendMessage: async () => ({ ready: true }),
    },
  };
  let reading;
  const run = (fn) => als.run({ chrome }, fn);
  const c = {
    name, local, net, tabs, time, version: '2.7.0', update: { latest: '2.7.0', newer: false, folder: 'ready' }, updateResult: null, restarts: 0, verify: { count: 0, possible: [] }, startError: null, prepareError: null, holdStart: null,
    get agent() { return agent; },
    /** Le letture dell'archivio: `doc` è la pagina che le racconta, `facts` quello che l'archivio ricorda. */
    get reading() { return reading; }, doc: true, facts: {},
  };

  function boot() {
    const hooks = {
      starting: () => null, abortStart() {}, stopWorker() {}, heldKeys: async () => new Set(), workerInfo: async () => ({ open: Boolean(worker) }), reading: () => reading.view(),
      async startChecked(msg, resume) {
        if (c.startError) { const e = c.startError; c.startError = null; throw new Error(e); }
        const st = await autopilot.state();
        return resume ? autopilot.resume([], {}, st.runId, msg.retryFailed === true) : autopilot.start(msg.options, c.duplicates || [], msg.onlyKeys, { jobId: msg.jobId }, false);
      },
      async verify() { return c.verify; },
      checkUpdate: async () => ({ current: c.version, info: { version: c.update.latest, newer: c.update.newer } }),
      async restart() { c.restarts++; },
      async openWorker(query) {
        if (worker) return false;
        worker = query;
        if (query === 'task=1') setTimeout(() => run(async () => {
          const task = await engine.taskSpec();
          if (task.kind === 'update') {
            engine.taskProgress({ id: task.id, phase: `Scarica DuoFind ${c.update.latest}` });
            worker = null; c.onUpdate?.();
            return engine.taskDone({ id: task.id, result: c.updateResult || (c.update.newer ? { from: c.version, to: c.update.latest } : { latest: c.version }) });
          }
          engine.taskProgress({ id: task.id, phase: 'Leggo descrizioni e foto da eBay: 1/2' });
          // La scelta vera la fa app/js/services/remote-task.js: qui basta l'archivio finto.
          const done = new Set((await local.get('queue')).queue.filter((q) => q.status === 'published').map((q) => q.key));
          const picked = archive.filter((q) => !(task.source.kind === 'filter' && done.has(q.key))).filter((q) => (task.source.kind === 'selection' ? task.source.ids.includes(q.key.replace('duofind:', '')) : !task.source.category || q.sourceCategory === task.source.category)).slice(0, task.limit);
          const { queue } = await local.get('queue');
          const known = new Set(queue.map((q) => q.key));
          if (!c.prepareError) await local.set({ queue: [...queue, ...picked.filter((q) => !known.has(q.key)).map((q) => ({ ...q }))] });
          worker = null;
          await engine.taskDone({ id: task.id, result: c.prepareError ? { error: c.prepareError } : { keys: picked.map((q) => q.key) } });
        }), 1);
        return true;
      },
      catalog: async () => ({ items: archive.filter((q) => !(local.data.queue || []).some((x) => x.key === q.key && x.status === 'published')).map((q) => ({ item_key: q.key.replace('duofind:', ''), title: q.title, price_cents: 1000, category: q.sourceCategory, store_categories: [], image_url: null, source_url: q.ebayUrl, state: 'todo' })), meta: { counts: { todo: archive.length, sent: archive.length, cut: 0 }, categories: [{ name: 'Libri e riviste', count: archive.length }], conditions: core.CONDITIONS, parcels: core.PARCELS, photo_max: core.PHOTO_MAX, photo_min: core.PHOTO_MIN, attempts: core.ATTEMPTS, price_rounds: core.PRICE_ROUNDS, vinted_categories: ['Libri e media > Libri > Narrativa', 'Libri e media > Libri > Saggistica'], defaults: core.normalizeOptions({}) } }),
    };
    reading = createReading({ store: { get: (k) => session.get(k), set: (v) => session.set(v), remove: (k) => session.remove(k) }, alive: async () => c.doc, facts: async () => structuredClone(c.facts), changed: () => {}, now: () => Date.now() + time.shift });
    engine = createEngine(hooks);
    engine.screenshot = async () => new Blob([randomBytes(2000)], { type: 'image/jpeg' });
    agent = createAgent({
      store: { get: (k) => local.get(k), set: (v) => local.set(v), remove: (k) => local.remove(k) }, engine, now: () => Date.now() + time.shift, random: () => 0.5,
      api: () => ({
        async rpc(fn, args) {
          net.calls.push({ fn, args: structuredClone(args) });
          if (!net.up) throw new RemoteError('Supabase non raggiungibile', { network: true });
          let r;
          try { r = await d.rpc(null, fn, args, { 'x-forwarded-for': name }); } catch (e) { throw new RemoteError(e.message, { status: 400 }); }
          if (net.lose === fn) { net.lose = null; throw new RemoteError('risposta persa', { network: true }); }
          return r;
        },
        async upload(bucket, path, blob) { await d.select(null, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, path]); net.uploads.push({ path, size: blob.size }); },
      }),
      info: async () => ({ name, os: 'Windows', browser: 'Chrome', app_version: c.version, capabilities: { update: c.update, commands: ['START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG', 'CHECK_UPDATE', 'INSTALL_UPDATE'], jobs: ['publish', 'prepare', 'sync', 'verify'], screenshots: true } }),
      log: (...a) => { if (process.env.LOG) console.log(name, ...a); },
    });
  }

  Object.assign(c, {
    run,
    async pair(owner) {
      const { code } = await d.rpc(owner, 'create_pairing_code');
      const secret = randomBytes(32).toString('hex');
      const r = await d.rpc(null, 'agent_pair', { p_code: code, p_secret: secret, p_info: { name } }, { 'x-forwarded-for': randomUUID() });
      if (!r.ok) throw new Error(r.message);
      c.id = r.device_id;
      await run(async () => { await agent.reset({ enabled: true, device_id: r.device_id, secret, name, heartbeat: 30, autoResume: true, screenshots: true }); });
      return c.sync();
    },
    /** Un campanello: sincronizza e porta avanti tutto quello che si può adesso. */
    sync: (times = 4) => run(async () => { for (let i = 0; i < times; i++) { await agent.ring(); await agent.idle(); } }),
    tick: () => run(async () => { await agent.tick(); await agent.idle(); }),
    state: () => run(() => autopilot.state()),
    /** La pagina di Vinted lavora un annuncio. @returns la chiave, o null se il lotto si è chiuso */
    work: (outcome = 'ok') => run(async () => {
      const read = async () => (await local.get(core.STATE_KEY))[core.STATE_KEY];
      const write = async (p) => local.set({ [core.STATE_KEY]: { ...await read(), ...p } });
      const stop = async (reason, p = {}) => { await write({ running: false, resumable: true, reason, phase: 'idle', finishedAt: new Date().toISOString(), ...p }); return null; };
      const s = await read();
      if (!s?.running) return null;
      const paused = async () => (await local.get(core.PAUSE_KEY))[core.PAUSE_KEY] === s.runId;
      if (s.phase !== 'submitting' && await paused()) return stop('Lotto in pausa.', { paused: true, key: '' });
      const { queue } = await local.get('queue');
      const at = core.nextIndex(queue, s);
      if (s.phase !== 'submitting' && (s.done >= s.limit || at < 0)) return stop('', { resumable: s.done < s.limit && s.blocked.length > 0, paused: false });
      const q = queue[at];
      if (s.phase !== 'submitting') {
        await write({ phase: 'filling', key: q.key, fresh: false });
        await local.set({ [core.STAGE_KEY]: { runId: s.runId, key: q.key, stage: 'photos', at: Date.now(), photos: 1 } });
        await agent.tick();
        if (outcome === 'filling') return q.key;
        await write({ phase: 'submitting' });
        await agent.tick();
        if (outcome === 'submitting') return q.key;
      }
      const mark = async (p) => { const x = (await local.get('queue')).queue; Object.assign(x.find((i) => i.key === q.key), p); await local.set({ queue: x }); };
      const now = await read();
      if (outcome === 'ok') {
        if (s.mode === 'publish') await mark({ status: 'published', vintedListingUrl: `https://www.vinted.it/items/${q.key.split(':')[2]}` });
        await write({ done: now.done + 1, failures: 0, seen: [...now.seen, q.key], phase: 'waiting', key: '', nextAt: Date.now() + 60000 });
      } else if (outcome === 'uncertain') { await mark({ autoError: core.UNCERTAIN }); await stop(`${core.UNCERTAIN}.`, { seen: [...now.seen, q.key] }); } else if (outcome.startsWith('stop:')) await stop(outcome.slice(5));
      else { await mark({ autoError: outcome }); await write({ failures: now.failures + 1, seen: [...now.seen, q.key], blocked: [...now.blocked, { key: q.key, title: q.title, reason: outcome }], phase: 'waiting', key: '', nextAt: Date.now() + 5000 }); }
      await agent.tick();
      return q.key;
    }),
    /** Finisce il lotto: tutti gli annunci rimasti vanno a buon fine. */
    async workAll() { let n = 0; while (await c.work()) n++; await c.sync(); return n; },
    /** Chrome si chiude e si riapre: resta solo ciò che è salvato. */
    async restart() { await run(() => agent.idle()); tabs.clear(); session = area(); worker = null; boot(); await c.sync(); },
    /** Il service worker si ferma e riparte, la scheda di Vinted resta. */
    async sleep() { await run(() => agent.idle()); boot(); await c.sync(); },
  });
  boot();
  return c;
}
export { core };
