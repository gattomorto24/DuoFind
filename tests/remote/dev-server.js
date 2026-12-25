/*
  Banco di prova su questo computer: il sito vero, la libreria ufficiale di
  Supabase, le migrazioni vere in PGlite. È finto solo il contorno (accesso,
  REST, tempo reale, archivio): rifà quello che basta a questo sito.

    npm run dev            il sito con un database vuoto: http://localhost:8787
    npm run dev -- --pc    in più un computer finto già abbinato, che lavora

  Ascolta solo su localhost e tiene tutto in memoria. NON è per la produzione.
*/
import { createServer } from 'node:http';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { createDatabase } from './lib/database.js';

const PORT = Number(process.env.PORT) || 8787;
export const KEY = 'sb_publishable_solo_per_prova_locale';
const SITE = fileURLToPath(new URL('../../remote-web/', import.meta.url));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*', 'Access-Control-Expose-Headers': 'Content-Range' };

export async function startServer({ port = PORT } = {}) {
  const d = await createDatabase();
  const secret = randomBytes(32); const b64 = (x) => Buffer.from(x).toString('base64url');
  const token = (sub, email) => { const body = `${b64('{"alg":"HS256","typ":"JWT"}')}.${b64(JSON.stringify({ sub, email, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }))}`; return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`; };
  const read = (t) => { const [h, p, s] = String(t || '').split('.'); if (!s || createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url') !== s) return null; const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp * 1000 > Date.now() ? c : null; };
  const users = new Map(); const refresh = new Map(); const files = new Map(); const signed = new Map(); const sockets = new Set();
  const down = { on: false };

  // ---------------------------------------------------------- Tempo reale
  await d.db.exec(`create function public.dev_notify() returns trigger language plpgsql security definer as $$
    declare r jsonb := to_jsonb(coalesce(new, old)); begin perform pg_notify('dev', json_build_object('t', tg_table_name, 's', tg_table_schema, 'o', tg_op, 'id', r ->> 'id', 'job', r ->> 'job_id', 'item', r ->> 'item_key', 'owner', r ->> 'owner_id')::text); return null; end $$;
    create trigger dev_wake after insert on realtime.messages for each row execute function public.dev_notify();`);
  for (const { tablename } of await d.sql(`select tablename from pg_publication_tables where pubname = 'supabase_realtime'`)) await d.db.exec(`create trigger dev_changes after insert or update or delete on public.${tablename} for each row execute function public.dev_notify()`);
  await d.db.listen('dev', async (text) => {
    const n = JSON.parse(text);
    if (n.s === 'realtime') { const [m] = await d.sql('select * from realtime.messages where id = $1', [n.id]); for (const s of sockets) if (s.topics.has(m.topic) && !m.private) s.push(m.topic, 'broadcast', { event: m.event, payload: m.payload, type: 'broadcast' }); return; }
    if (![...sockets].some((s) => [...s.topics.values()].some((t) => t.sub === n.owner))) return;
    const [row] = n.o === 'DELETE' ? [{ id: n.id }] : await d.sql(n.t === 'job_items' ? 'select to_jsonb(x) as r from public.job_items x where job_id = $1 and item_key = $2' : `select to_jsonb(x) as r from public.${n.t} x where id = $1`, n.t === 'job_items' ? [n.job, n.item] : [n.id]);
    if (!row) return;
    const record = row.r || row;
    for (const s of sockets) for (const [topic, t] of s.topics) if (t.sub === n.owner) {
      const ids = t.changes.filter((c) => c.table === n.t).map((c) => c.id);
      if (ids.length) s.push(topic, 'postgres_changes', { ids, data: { schema: 'public', table: n.t, commit_timestamp: new Date().toISOString(), type: n.o, columns: Object.keys(record).map((name) => ({ name, type: 'unknown' })), record: n.o === 'DELETE' ? {} : record, old_record: n.o === 'DELETE' ? record : {}, errors: null } });
    }
  });

  // ---------------------------------------------------------- REST
  const ident = (s) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw Object.assign(new Error('identificatore'), { status: 400 }); return `"${s}"`; };
  async function rest(who, table, params, wantCount) {
    const where = []; const args = []; const arg = (v) => `$${args.push(v)}`;
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
      const [, op, value] = v.match(/^(\w+)\.(.*)$/s);
      if (op === 'in') where.push(`${ident(k)}::text in (${value.slice(1, -1).split(',').map((x) => arg(x.replace(/^"|"$/g, ''))).join(',')})`);
      else if (op === 'is') where.push(`${ident(k)} is ${value === 'null' ? 'null' : 'not null'}`);
      else if (op === 'ilike') where.push(`${ident(k)} ilike ${arg(value)}`);
      else { const sign = { eq: '=', neq: '<>', gte: '>=', lte: '<=' }[op]; if (!sign) throw new Error(`operatore ${op}`); where.push(`${ident(k)} ${sign} ${arg(value)}`); }
    }
    const cols = (params.get('select') || '*') === '*' ? '*' : params.get('select').split(',').map(ident).join(',');
    const order = (params.get('order') || '').split(',').filter(Boolean).map((o) => { const [c, dir] = o.split('.'); return `${ident(c)} ${dir === 'desc' ? 'desc' : 'asc'}`; });
    const from = `from public.${ident(table)} ${where.length ? `where ${where.join(' and ')}` : ''}`;
    // Come PostgREST con le impostazioni di partenza: mai più di 1000 righe.
    const limit = Math.min(1000, Number(params.get('limit') ?? 1000)); const offset = Number(params.get('offset') || 0);
    const rows = await d.select(who, `select to_jsonb(q) as r from (select ${cols} ${from} ${order.length ? `order by ${order.join(',')}` : ''} limit ${limit} offset ${offset}) q`, args);
    const count = wantCount ? Number((await d.select(who, `select count(*) as n ${from}`, args))[0].n) : null;
    return { rows: rows.map((r) => r.r), count, offset };
  }

  // ---------------------------------------------------------- Accesso
  function session(u) { const r = randomUUID(); refresh.set(r, u); return { access_token: token(u.id, u.email), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: r, user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } }; }
  async function auth(path, url, body, claims) {
    const bad = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
    if (path === 'signup') { if (users.has(body.email)) bad('User already registered', 422); const u = { email: body.email, password: body.password, id: await d.user(body.email) }; users.set(u.email, u); return session(u); }
    if (path === 'token') { if (url.searchParams.get('grant_type') === 'refresh_token') { const u = refresh.get(body.refresh_token); if (!u) bad('Invalid Refresh Token'); refresh.delete(body.refresh_token); return session(u); } const u = users.get(body.email); if (!u || u.password !== body.password) bad('Invalid login credentials'); return session(u); }
    if (path === 'user') { if (!claims) bad('invalid JWT', 401); const u = [...users.values()].find((x) => x.id === claims.sub); if (body?.password) u.password = body.password; return session(u).user; }
    return {};
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`); const p = url.pathname;
    const send = (status, body, headers = {}) => { const raw = Buffer.isBuffer(body) || typeof body === 'string'; res.writeHead(status, { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(body == null ? '' : raw ? body : JSON.stringify(body)); };
    if (req.method === 'OPTIONS') return send(204, null);
    const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks);
    const json = () => (raw.length ? JSON.parse(raw) : {});
    const claims = read((req.headers.authorization || '').replace(/^Bearer /, ''));
    try {
      const api = /^\/(rest|auth|storage)\/v1\//.test(p);
      if (api && down.on) return res.destroy();
      if (api && req.headers.apikey !== KEY && !p.includes('/object/sign/')) return send(401, { message: 'Invalid API key' });
      if (p.startsWith('/rest/v1/rpc/')) { const v = await d.rpc(claims?.sub || null, p.slice(13), json(), { 'x-forwarded-for': req.headers['x-prova-ip'] || '127.0.0.1' }); return send(200, JSON.stringify(v)); }
      if (p.startsWith('/rest/v1/')) { const r = await rest(claims?.sub || null, p.slice(9), url.searchParams, /count=exact/.test(req.headers.prefer || '')); return send(200, r.rows, { 'Content-Range': `${r.rows.length ? `${r.offset}-${r.offset + r.rows.length - 1}` : '*'}/${r.count ?? '*'}` }); }
      if (p.startsWith('/auth/v1/')) return send(200, await auth(p.slice(9), url, raw.length ? json() : null, claims));
      if (p.startsWith('/storage/v1/object/sign/')) {
        const name = decodeURIComponent(p.slice(24));
        if (req.method === 'GET') { const f = signed.get(url.searchParams.get('token')); return f && f.until > Date.now() ? send(200, files.get(f.name), { 'Content-Type': 'image/jpeg' }) : send(400, { message: 'scaduto' }); }
        const [bucket, ...rest0] = name.split('/'); const ok = await d.select(claims?.sub || null, 'select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, rest0.join('/')]);
        if (!ok.length) return send(400, { message: 'Object not found' });
        const t = randomUUID(); signed.set(t, { name, until: Date.now() + json().expiresIn * 1000 }); return send(200, { signedURL: `/object/sign/${name}?token=${t}` });
      }
      if (p.startsWith('/storage/v1/object/')) {
        const [bucket, ...rest1] = decodeURIComponent(p.slice(19)).split('/');
        if (req.method === 'DELETE') { const gone = await d.select(claims?.sub || null, 'delete from storage.objects where bucket_id = $1 and name = any($2) returning name', [bucket, json().prefixes]); for (const g of gone) files.delete(`${bucket}/${g.name}`); return send(200, gone); }
        await d.select(claims?.sub || null, 'insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, rest1.join('/')]); files.set(`${bucket}/${rest1.join('/')}`, raw); return send(200, { Key: p });
      }
      if (p === '/__prova/rete') { down.on = url.searchParams.get('giu') === '1'; if (down.on) for (const s of sockets) s.close(); return send(200, down); }
      if (p.startsWith('/__prova/') && server.extra) return send(200, await server.extra(p.slice(9), url.searchParams) ?? {});
      // ---------------------------------------------------- Il sito
      const file = normalize(p === '/' ? '/index.html' : decodeURIComponent(p)); if (file.includes('..')) return send(404, {});
      if (file.replaceAll('\\', '/') === '/config.js') return send(200, `window.DUOFIND_REMOTE = ${JSON.stringify({ supabaseUrl: `http://localhost:${port}`, supabaseKey: KEY })};`, { 'Content-Type': MIME['.js'] });
      return send(200, await readFile(SITE + file), { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
    } catch (e) {
      if (e.code === 'ENOENT') return send(404, { message: 'non trovato' });
      return send(e.status || (e.code === '42501' ? (claims ? 403 : 401) : 400), { message: e.message, msg: e.message, code: e.code });
    }
  });

  // Protocollo Phoenix, nelle due forme: oggetto (1.0.0) e lista (2.0.0).
  const wss = new WebSocketServer({ server, path: '/realtime/v1/websocket' });
  wss.on('connection', (ws, req) => {
    const v2 = new URL(req.url, 'http://x').searchParams.get('vsn') === '2.0.0'; ws.topics = new Map(); sockets.add(ws);
    const out = (topic, event, payload, ref = null, join = null) => ws.readyState === 1 && ws.send(JSON.stringify(v2 ? [join, ref, topic, event, payload] : { topic, event, payload, ref, join_ref: join }));
    ws.push = (topic, event, payload) => out(`realtime:${topic}`, event, payload, null, ws.topics.get(topic)?.join);
    ws.on('close', () => sockets.delete(ws));
    ws.on('message', (data) => {
      const m = JSON.parse(data); const [join, ref, topic, event, payload] = v2 ? m : [m.join_ref, m.ref, m.topic, m.event, m.payload];
      const reply = (response = {}) => out(topic, 'phx_reply', { status: 'ok', response }, ref, join);
      const name = topic.replace(/^realtime:/, '');
      if (event === 'phx_join') { const changes = (payload.config?.postgres_changes || []).map((c, i) => ({ ...c, id: i + 1 })); ws.topics.set(name, { join, changes, sub: read(payload.access_token)?.sub }); reply({ postgres_changes: changes }); if (changes.length) out(topic, 'system', { status: 'ok', extension: 'postgres_changes', message: 'Subscribed to PostgreSQL', channel: name }, null, join); } else if (event === 'phx_leave') { ws.topics.delete(name); reply(); } else reply();
    });
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { d, url: `http://localhost:${port}`, key: KEY, users, down, server, close: async () => { for (const s of sockets) s.terminate(); server.closeAllConnections(); await new Promise((ok) => server.close(ok)); await d.close(); } };
}

/** Un computer finto che lavora da solo: agente e motore veri, pagina di Vinted simulata (lib/computer.js). */
async function computer(s) {
  const { createComputer, listing } = await import('./lib/computer.js');
  const words = ['Il giardino dei ciliegi', 'Cucina ligure di mare', 'Atlante stradale 1987', 'Manuale di fotografia', 'Storia della ceramica', 'Guida ai sentieri', 'Dizionario tascabile', 'Poesie scelte', 'Corso di uncinetto', 'Fiabe sonore'];
  const pc = createComputer(s.d, { name: 'PC di prova', archive: Array.from({ length: 60 }, (_, i) => listing(i + 1, { title: `${words[i % 10]}, copia ${Math.floor(i / 10) + 1}`, imageUrls: [], price: String(4 + (i % 12)), originalPrice: String(4 + (i % 12)) })) });
  const auth = { email: 'prova@esempio.test', password: 'prova-locale-1' };
  const u = { ...auth, id: await s.d.user(auth.email) }; s.users.set(u.email, u); await pc.pair(u.id);
  let n = 0; let stopped = false;
  setInterval(async () => { if (stopped) return; stopped = true; try { const st = await pc.state(); if (st.running) { n++; await pc.work(['filling', 'submitting', n % 21 === 14 ? 'Da completare a mano: categoria (scegline una nella coda)' : 'ok'][n % 3]); } await pc.sync(1); } catch (e) { console.error(e); } stopped = false; }, 2500);
  s.server.extra = async (what) => { if (what === 'computer-giu') pc.net.up = false; if (what === 'computer-su') pc.net.up = true; if (what === 'captcha') await pc.work('stop:Vinted chiede una verifica anti-robot. Risolvila tu, poi fai ripartire il pilota.'); return { fatto: what }; };
  return auth;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await startServer();
  console.log(`DuoFind Remote, banco di prova: ${s.url}`);
  if (process.argv.includes('--pc')) { const a = await computer(s); console.log(`Accesso di prova: ${a.email} / ${a.password}`); }
}
