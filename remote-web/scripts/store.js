/*
  Lo stato del sito: una copia locale delle righe che servono, aggiornata dal
  tempo reale e, se quello manca, richiesta ogni tanto. Le pagine leggono da S.
*/
import { isActive, isOpen, commandOpen } from './format.js';

export const S = {
  phase: 'boot', backend: null, user: null, message: '',
  devices: new Map(), sessions: new Map(), jobs: new Map(), commands: new Map(), notifications: new Map(), events: new Map(), problems: new Map(), items: new Map(), catalogs: new Map(), artifacts: new Map(),
  totals: null, settings: null, loaded: false, live: false, online: navigator.onLine !== false, okAt: 0, error: '', skew: 0,
};
export const now = () => Date.now() + S.skew;
let listener = () => {};
export const onChange = (fn) => { listener = fn; };
export const changed = () => listener();

const TABLES = { devices: S.devices, sessions: S.sessions, jobs: S.jobs, commands: S.commands, notifications: S.notifications, events: S.events, artifacts: S.artifacts };
const byId = (map, rows) => { map.clear(); for (const r of rows) map.set(r.id, r); };
export const itemId = (it) => `${it.job_id} ${it.item_key}`;

let loading = null; let again = false;
/** Rilegge tutto quello che la pagina tiene in memoria. */
export function load() {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    const q = S.backend.query;
    const newest = [['created_at', 'desc']];
    try {
      const [totals, devices, sessions, open, ended, commands, notifications, events, problems, artifacts, settings] = await Promise.all([
        S.backend.rpc('overview', { p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome' }),
        q({ table: 'devices', order: [['registered_at', 'asc']] }),
        q({ table: 'sessions', is: { ended_at: null }, order: [['updated_at', 'desc']], limit: 50 }),
        q({ table: 'jobs', in: { status: ['queued', 'preparing', 'running', 'paused', 'attention'] }, limit: 200, order: newest }),
        q({ table: 'jobs', in: { status: ['completed', 'failed', 'cancelled'] }, limit: 60, order: [['finished_at', 'desc']] }),
        q({ table: 'commands', limit: 40, order: newest }), q({ table: 'notifications', limit: 60, order: newest }),
        q({ table: 'events', limit: 40, order: [['at', 'desc']] }), q({ table: 'job_items', in: { status: ['failed', 'attention'] }, limit: 200, order: [['updated_at', 'desc']] }),
        q({ table: 'artifacts', eq: { status: 'ready' }, limit: 20, order: newest }), q({ table: 'user_settings', limit: 1 }),
      ]);
      S.skew = new Date(totals.server_time).getTime() - Date.now();
      S.totals = totals; S.settings = settings.rows[0] || { retention_days: 30, artifact_hours: 24, notify: {} };
      byId(S.devices, devices.rows); byId(S.sessions, sessions.rows); byId(S.jobs, [...open.rows, ...ended.rows]); byId(S.commands, commands.rows);
      byId(S.notifications, notifications.rows); byId(S.events, events.rows); byId(S.artifacts, artifacts.rows);
      S.problems.clear(); for (const it of problems.rows) S.problems.set(itemId(it), it);
      S.loaded = true; S.okAt = Date.now(); S.error = '';
      const watched = [...S.items.keys()]; S.items.clear();
      await Promise.all(watched.filter((id) => S.jobs.has(id)).map(loadItems));
      expireShots();
    } catch (e) { S.error = e.message; if (!e.network) console.warn(e); }
    finally { loading = null; changed(); if (again) { again = false; setTimeout(load, 1000); } }
  })();
  return loading;
}

/** Gli annunci di un'operazione, a pagine di mille. */
export async function loadItems(jobId) {
  const map = S.items.get(jobId) || new Map(); S.items.set(jobId, map);
  for (let offset = 0; offset < 3000; offset += 1000) {
    const { rows } = await S.backend.query({ table: 'job_items', eq: { job_id: jobId }, order: [['ordinal', 'asc'], ['item_key', 'asc']], limit: 1000, offset });
    for (const it of rows) map.set(it.item_key, it);
    if (rows.length < 1000) break;
  }
  if (S.items.size > 6) S.items.delete(S.items.keys().next().value);
  changed();
}
export async function loadCatalog(deviceId) {
  const had = S.catalogs.get(deviceId);
  if (had) { // già qui: si mostra subito e si riscarica solo se il computer l'ha rifatto
    S.backend.query({ table: 'device_catalogs', columns: 'updated_at', eq: { device_id: deviceId }, limit: 1 }).then(({ rows }) => (rows[0] && rows[0].updated_at !== had.at ? fetchCatalog(deviceId) : null)).catch(() => {});
    return had;
  }
  return fetchCatalog(deviceId);
}
async function fetchCatalog(deviceId) {
  const { rows } = await S.backend.query({ table: 'device_catalogs', eq: { device_id: deviceId }, limit: 1 });
  const c = { meta: rows[0]?.meta || {}, at: rows[0]?.updated_at || null };
  S.catalogs.set(deviceId, c); changed();
  return c;
}

let totalsTimer = null;
function refreshTotals(ms = 4000) {
  if (totalsTimer) return;
  totalsTimer = setTimeout(async () => {
    totalsTimer = null;
    try { S.totals = await S.backend.rpc('overview', { p_tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome' }); S.okAt = Date.now(); S.error = ''; } catch (e) { S.error = e.message; }
    changed();
  }, ms);
}

/** Una riga arrivata dal tempo reale (o la risposta di una funzione). */
export function apply(table, type, row) {
  S.okAt = Date.now();
  if (table === 'job_items') {
    const id = itemId(row);
    if (type === 'DELETE') { S.problems.delete(id); S.items.get(row.job_id)?.delete(row.item_key); } else {
      const old = S.items.get(row.job_id)?.get(row.item_key) || S.problems.get(id) || {};
      const next = { ...old, ...row };
      S.items.get(row.job_id)?.set(row.item_key, next);
      if (['failed', 'attention'].includes(next.status)) S.problems.set(id, next); else S.problems.delete(id);
    }
    refreshTotals();
  } else {
    const map = TABLES[table];
    if (!map) return;
    if (type === 'DELETE' || (table === 'sessions' && row.ended_at) || (table === 'artifacts' && row.status !== 'ready')) map.delete(row.id);
    // Una versione più vecchia arrivata in ritardo non copre quella nuova.
    else if (!(map.get(row.id)?.updated_at > row.updated_at)) map.set(row.id, { ...map.get(row.id), ...row });
    if (['jobs', 'notifications'].includes(table)) refreshTotals();
    if (table === 'events' && map.size > 120) for (const e of sorted(map, 'at').slice(80)) map.delete(e.id);
  }
  changed();
}

let stop = null; let slow = null;
/** Avvia il tempo reale e il controllo di riserva. */
export function follow() {
  unfollow();
  stop = S.backend.subscribe(S.user.id, apply, (ok) => { const back = ok && !S.live; S.live = ok; if (back) load(); else changed(); });
  let ticks = 0;
  // Ogni 15 s: senza tempo reale si rilegge; con, basta un controllo ogni due minuti.
  slow = setInterval(() => { if (document.hidden || !S.online) return; ticks++; if (!S.live) load(); else if (ticks % 8 === 0) refreshTotals(0); }, 15000);
}
export function unfollow() { stop?.(); stop = null; clearInterval(slow); S.live = false; }
export function forget() {
  unfollow();
  for (const m of [...Object.values(TABLES), S.problems, S.items, S.catalogs]) m.clear();
  Object.assign(S, { user: null, totals: null, settings: null, loaded: false, okAt: 0, error: '' });
}

/** Le schermate scadute si tolgono dall'archivio appena il sito si apre. */
async function expireShots() {
  try {
    const { rows } = await S.backend.query({ table: 'artifacts', eq: { status: 'ready' }, lte: { expires_at: new Date(now()).toISOString() }, limit: 100 });
    if (!rows.length) return;
    await S.backend.removeFiles(rows.map((r) => r.path));
    await S.backend.rpc('artifacts_deleted', { p_ids: rows.map((r) => r.id) });
    for (const r of rows) S.artifacts.delete(r.id);
  } catch (e) { console.warn('Schermate scadute:', e.message); }
}

// ------------------------------------------------------------ Letture comode

export const sorted = (map, key, dir = -1) => [...map.values()].sort((a, b) => (a[key] < b[key] ? -dir : a[key] > b[key] ? dir : 0));
export const devices = () => sorted(S.devices, 'registered_at', 1).filter((d) => !d.revoked_at);
export const sessionOf = (device) => S.sessions.get(device?.current_session_id) || sorted(S.sessions, 'updated_at').find((s) => s.device_id === device?.id) || null;
export const activeJob = (deviceId) => [...S.jobs.values()].find((j) => j.device_id === deviceId && isActive(j)) || null;
/** L'ordine in cui le prende il computer: priorità, poi posizione. */
export const queued = () => [...S.jobs.values()].filter((j) => j.status === 'queued').sort((a, b) => b.priority - a.priority || a.position - b.position);
export const openJobs = () => [...S.jobs.values()].filter(isOpen);
/** Un comando dello stesso tipo ancora senza risposta: il pulsante lo racconta invece di rimandarlo. */
export const waitingCommand = (type, jobId, key) => [...S.commands.values()].find((c) => c.type === type && commandOpen(c) && (jobId === undefined || c.job_id === jobId) && (key === undefined || c.payload?.item_key === key) && new Date(c.expires_at).getTime() > now() - 5000);
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));

/** Chiama una funzione del database e mette subito in pagina la riga che torna. */
export async function call(name, args, table) {
  const row = await S.backend.rpc(name, args);
  if (table && row?.id) apply(table, 'UPDATE', row);
  return row;
}
export const send = (deviceId, type, { job = null, payload = {} } = {}) => call('send_command', { p_id: uuid(), p_device: deviceId, p_type: type, p_job: job, p_payload: payload }, 'commands');
