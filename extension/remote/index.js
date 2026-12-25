/*
  DuoFind Remote nel service worker: mette insieme agente, motore e rete.
  Facoltativo e spento finché non si collega un progetto Supabase: senza
  configurazione non parte nessuna richiesta e nessuna sveglia.
*/
import '../../cronobridge/autopilot-core.js';
import { COMMANDS, CONFIG_KEY, JOB_TYPES, UPDATE_COMMANDS, createAgent } from './agent.js';
import { checkProject, createClient, createDoorbell } from './client.js';
import { createEngine } from './engine.js';

const core = globalThis.CronoBridgeAutopilotCore;
const ALARM = 'duofind-remote';
export const PROTOCOL = 1;
export const REMOTE_MESSAGES = ['remoteState', 'remotePair', 'remoteSet', 'remoteUnpair', 'remoteSync', 'remoteTask', 'remoteTaskProgress', 'remoteTaskDone'];

async function describeComputer(config, update = null) {
  const [platform, version] = [await chrome.runtime.getPlatformInfo().catch(() => ({})), chrome.runtime.getManifest().version];
  const brand = (navigator.userAgentData?.brands || []).find((b) => !/not.?a.?brand|chromium/i.test(b.brand));
  return {
    name: config.name, os: { win: 'Windows', mac: 'macOS', linux: 'Linux', cros: 'ChromeOS' }[platform.os] || platform.os || '', browser: brand ? `${brand.brand} ${brand.version}` : 'Chrome', app_version: version,
    capabilities: { protocol: PROTOCOL, commands: COMMANDS.filter((c) => config.updates !== false || !UPDATE_COMMANDS.includes(c)), jobs: JOB_TYPES, screenshots: Boolean(config.screenshots), sources: ['selection', 'filter', 'ebay_category', 'queue'], marketplaces: { from: ['ebay'], to: ['vinted'] }, ...(update ? { update } : {}) },
  };
}

export function createRemote(hooks) {
  const engine = createEngine(hooks);
  let doorbell = null; let bellFor = ''; let live = false; let timer = null;
  const clients = new Map();
  const api = (c) => { const k = `${c.url} ${c.key}`; if (!clients.has(k)) { clients.clear(); clients.set(k, createClient({ url: c.url, key: c.key })); } return clients.get(k); };

  const agent = createAgent({
    store: { get: (k) => chrome.storage.local.get(k), set: (v) => chrome.storage.local.set(v), remove: (k) => chrome.storage.local.remove(k) },
    api, engine,
    info: async () => describeComputer(await agent.config(), await hooks.updateInfo()),
    schedule(ms) { clearTimeout(timer); timer = setTimeout(() => agent.tick(), ms); },
    log: (...a) => console.warn('[DuoFind Remote]', ...a),
  });
  engine.connection = () => connect(null);

  function connect(config) {
    const id = config?.enabled && config.wake_topic ? config.wake_topic : '';
    if (id === bellFor) return;
    doorbell?.close(); doorbell = null; live = false; bellFor = id;
    if (id) doorbell = createDoorbell({ url: config.url, key: config.key, topic: id, onRing: () => agent.ring(), onState: (ok) => { live = ok; } });
  }

  // Il service worker può essere fermato: la sveglia lo riporta su comunque.
  async function resume() {
    const config = await agent.config();
    connect(config);
    if (config.enabled && config.secret) {
      if (!await chrome.alarms.get(ALARM)) await chrome.alarms.create(ALARM, { periodInMinutes: 0.5 });
      return agent.tick();
    }
    clearTimeout(timer);
    return chrome.alarms.clear(ALARM);
  }
  const safely = (fn) => (...a) => Promise.resolve().then(() => fn(...a)).catch((e) => console.warn('[DuoFind Remote]', e));
  const wake = safely(resume);

  chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) wake(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(changes[core.STATE_KEY] || changes[core.STAGE_KEY] || changes[core.PAUSE_KEY])) return;
    safely(async () => { const c = await agent.config(); if (c.enabled) await agent.tick(); })();
  });
  chrome.runtime.onStartup.addListener(() => wake());
  wake();

  return {
    /** È cambiata una lettura: la si racconta al prossimo giro. */
    changed: safely(async () => { const c = await agent.config(); if (c.enabled) await agent.tick(); }),
    backgroundDone: safely(async (report) => { engine.workerClosed(); await agent.backgroundDone(report); }),
    async handle(msg) {
      switch (msg.type) {
        case 'remoteState': return { ...await agent.view(), live, defaultName: await suggestedName(), update: await hooks.updateInfo() };
        case 'remotePair': {
          const project = checkProject(msg.url, msg.key);
          const name = String(msg.name || '').trim().slice(0, 60) || await suggestedName();
          const bytes = crypto.getRandomValues(new Uint8Array(32));
          const secret = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
          const base = { ...project, siteUrl: siteUrl(msg.siteUrl), name, heartbeat: 30, screenshots: false, screenshotOnError: false, autoResume: true };
          const r = await createClient(project).rpc('agent_pair', { p_code: String(msg.code || ''), p_secret: secret, p_info: await describeComputer(base) }).catch((e) => {
            throw new Error(e.status === 404 ? 'Il progetto risponde, ma mancano le tabelle di DuoFind: esegui prima le migrazioni SQL.' : e.status === 401 ? 'Supabase non riconosce la chiave: ricopiala.' : e.message);
          });
          if (!r?.ok) throw new Error(r?.message || 'Abbinamento non riuscito');
          await agent.reset({ ...base, enabled: true, device_id: r.device_id, secret, wake_topic: r.wake_topic, pairedAt: new Date().toISOString() });
          await resume();
          return this.handle({ type: 'remoteState' });
        }
        case 'remoteSet': {
          const p = {};
          if ('enabled' in msg) p.enabled = Boolean(msg.enabled);
          if ('heartbeat' in msg) p.heartbeat = Math.min(60, Math.max(15, Number(msg.heartbeat) || 30));
          for (const k of ['screenshots', 'screenshotOnError', 'autoResume', 'updates']) if (k in msg) p[k] = Boolean(msg[k]);
          if ('siteUrl' in msg) p.siteUrl = siteUrl(msg.siteUrl);
          await agent.configure(p); await resume();
          return this.handle({ type: 'remoteState' });
        }
        case 'remoteUnpair': {
          const c = await agent.config();
          let told = false;
          if (c.secret) told = await createClient(c).rpc('agent_unpair', { p_device: c.device_id, p_secret: c.secret }).then((r) => Boolean(r?.ok), () => false);
          await agent.reset({ url: c.url, key: c.key, siteUrl: c.siteUrl, name: c.name, enabled: false });
          await resume();
          return { ...await this.handle({ type: 'remoteState' }), told };
        }
        case 'remoteSync': await agent.ring(); return this.handle({ type: 'remoteState' });
        case 'remoteTask': return { task: await engine.taskSpec() };
        case 'remoteTaskProgress': engine.taskProgress(msg); return { ok: true };
        case 'remoteTaskDone': await engine.taskDone(msg); return { ok: true };
        default: throw new Error('Richiesta sconosciuta');
      }
    },
  };
}

function siteUrl(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  let u; try { u = new URL(s); } catch { throw new Error('L’indirizzo del sito non è valido.'); }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('L’indirizzo del sito deve iniziare con https://');
  return u.href;
}
async function suggestedName() {
  const { os } = await chrome.runtime.getPlatformInfo().catch(() => ({}));
  return `PC ${{ win: 'Windows', mac: 'Mac', linux: 'Linux' }[os] || ''}`.trim();
}
export { CONFIG_KEY };
