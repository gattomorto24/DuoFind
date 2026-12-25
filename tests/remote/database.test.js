import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { createDatabase, migrations } from './lib/database.js';

let d;
const secret = () => randomBytes(32).toString('hex');
const fail = async (promise, re) => { await assert.rejects(promise, (e) => { assert.match(e.message, re); return true; }); };
async function pair(owner, name = 'PC di casa') {
  const { code } = await d.rpc(owner, 'create_pairing_code');
  const s = secret();
  const r = await d.rpc(null, 'agent_pair', { p_code: code.toLowerCase(), p_secret: s, p_info: { name, os: 'Windows', app_version: '2.7.0' } }, { 'x-forwarded-for': randomUUID() });
  assert.equal(r.ok, true, JSON.stringify(r));
  return { id: r.device_id, secret: s, topic: r.wake_topic, code };
}
const sync = (dev, p = {}) => d.rpc(null, 'agent_sync', { p_device: dev.id, p_secret: dev.secret, p });
const PARAMS = { source: { kind: 'filter', category: 'Libri' }, limit: 80, options: { mode: 'publish', pauseSec: 60, parcel: 'Piccolo' } };
const job = (owner, device, extra = {}) => d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: 'publish', p_params: PARAMS, p_title: 'Libri', p_device: device?.id ?? null, ...extra });
const row = async (table, id) => (await d.sql(`select * from public.${table} where id = $1`, [id]))[0];

before(async () => { d = await createDatabase(); });
after(() => d.close());

test('le migrazioni si possono rieseguire senza perdere dati', async () => {
  const u = await d.user(); const dev = await pair(u);
  for (const m of await migrations()) await d.db.exec(m.sql);
  assert.equal((await row('devices', dev.id)).name, 'PC di casa');
});

test('ogni tabella esposta ha RLS e nessuno la scrive direttamente', async () => {
  const tables = await d.sql(`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r'`);
  assert.equal(tables.length, 14);
  assert.ok(tables.every((t) => t.relrowsecurity));
  const grants = await d.sql(`select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated')`);
  assert.ok(grants.every((g) => g.grantee === 'authenticated' && g.privilege_type === 'SELECT'), JSON.stringify(grants.filter((g) => g.privilege_type !== 'SELECT' || g.grantee !== 'authenticated')));
});

test('le funzioni: anon solo quelle del computer, nessuna funzione interna', async () => {
  const rows = await d.sql(`select n.nspname, p.proname, has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') u
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')`);
  assert.deepEqual(rows.filter((r) => r.a).map((r) => r.proname).sort(), ['agent_artifact', 'agent_artifact_done', 'agent_catalog', 'agent_claim_job', 'agent_pair', 'agent_reserve', 'agent_sync', 'agent_unpair', 'upload_allowed']);
  assert.ok(rows.filter((r) => r.u).every((r) => r.nspname === 'public' && !r.proname.startsWith('agent_')));
  const definers = await d.sql(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.prosecdef and not coalesce(p.proconfig::text, '') like '%search_path=%'`);
  assert.deepEqual(definers, []);
});

test('1 · registrazione: codice monouso, segreto solo come impronta', async () => {
  const u = await d.user(); const dev = await pair(u);
  const again = await d.rpc(null, 'agent_pair', { p_code: dev.code, p_secret: secret(), p_info: {} }, { 'x-forwarded-for': 'a' });
  assert.equal(again.error, 'bad_code');
  const s = (await d.sql('select * from private.device_secrets where device_id = $1', [dev.id]))[0];
  assert.ok(!JSON.stringify(s).includes(dev.secret));
  const { code } = await d.rpc(u, 'create_pairing_code');
  await d.sql(`update private.pairing_codes set expires_at = now() - interval '1 second' where owner_id = $1 and used_at is null`, [u]);
  assert.equal((await d.rpc(null, 'agent_pair', { p_code: code, p_secret: secret(), p_info: {} }, { 'x-forwarded-for': 'b' })).error, 'bad_code');
});

test('abbinamento: i tentativi sbagliati vengono contati e fermati', async () => {
  let last;
  for (let i = 0; i < 11; i++) last = await d.rpc(null, 'agent_pair', { p_code: 'AAAAA-AAAAA', p_secret: secret(), p_info: {} }, { 'x-forwarded-for': '9.9.9.9' });
  assert.equal(last.error, 'rate_limited');
});

test('l\'identificativo del computer da solo non basta', async () => {
  const u = await d.user(); const dev = await pair(u);
  for (const s of ['', dev.id, secret(), null]) assert.equal((await d.rpc(null, 'agent_sync', { p_device: dev.id, p_secret: s, p: {} })).error, 'unauthorized');
});

test('3 · stato, eventi e battito; ripetere la richiesta non duplica', async () => {
  const u = await d.user(); const dev = await pair(u); const session = randomUUID(); const event = randomUUID();
  const p = { heartbeat: 30, device: { app_version: '2.8.0' }, session: { id: session, status: 'processing', engine: 'running', marketplaces: ['ebay', 'vinted'], activity: { title: 'Libro' } },
    events: [{ id: event, kind: 'x', message: 'Avviato', at: new Date().toISOString() }] };
  await sync(dev, p); await sync(dev, p);
  const [s] = await d.select(u, 'select * from public.sessions where id = $1', [session]);
  assert.equal(s.status, 'processing'); assert.deepEqual(s.marketplaces, ['ebay', 'vinted']);
  assert.equal((await d.select(u, 'select * from public.events')).length, 1);
  assert.equal((await row('devices', dev.id)).app_version, '2.8.0');
  const next = randomUUID();
  await sync(dev, { session: { id: next, status: 'idle' } });
  assert.equal((await row('sessions', session)).status, 'ended');
});

test('6 · coda dal sito: consegna, ordine, priorità, stessa richiesta due volte', async () => {
  const u = await d.user(); const dev = await pair(u); const id = randomUUID();
  const a = await job(u, dev, { p_id: id }); const b = await job(u, dev, { p_id: id, p_title: 'altro' });
  assert.equal(a.id, b.id); assert.equal(b.title, 'Libri');
  const second = await job(u, dev, { p_title: 'Vestiti' }); const urgent = await job(u, dev, { p_title: 'Urgente', p_priority: 2 });
  let r = await sync(dev);
  assert.deepEqual(r.queue.map((j) => j.title), ['Urgente', 'Libri', 'Vestiti']);
  assert.equal((await sync(dev, { queue_rev: r.queue_rev })).queue, undefined, 'niente coda se non è cambiata');
  await d.rpc(u, 'reorder_jobs', { p_ids: [second.id, a.id] });
  r = await sync(dev, { known: [a.id, second.id, urgent.id] });
  assert.deepEqual(r.queue.map((j) => j.title), ['Urgente', 'Vestiti', 'Libri']);
  assert.ok((await row('jobs', a.id)).delivered_at);
  await fail(d.rpc(u, 'reorder_jobs', { p_ids: [a.id, a.id] }), /non valido/);
});

test('dati dei comandi e delle operazioni controllati', async () => {
  const u = await d.user(); const dev = await pair(u);
  await fail(job(u, dev, { p_type: 'shell' }), /non prevista/);
  await fail(job(u, dev, { p_params: { ...PARAMS, code: 'alert(1)' } }), /campo non previsto/);
  await fail(job(u, dev, { p_params: { ...PARAMS, options: { ...PARAMS.options, trusted: true } } }), /campo non previsto/);
  await fail(job(u, dev, { p_params: { ...PARAMS, options: { ...PARAMS.options, pauseSec: 1 } } }), /limiti/);
  await fail(job(u, dev, { p_params: { ...PARAMS, limit: 5000 } }), /limiti/);
  await fail(job(u, dev, { p_params: { ...PARAMS, source: { kind: 'selection', ids: ['ebay:1; drop'] } } }), /non è valido/);
  await fail(job(u, dev, { p_params: { ...PARAMS, options: {} } }), /provare/);
  const cmd = (type, payload, j) => d.rpc(u, 'send_command', { p_id: randomUUID(), p_device: dev.id, p_type: type, p_payload: payload, p_job: j });
  await fail(cmd('EVAL', {}), /non previsto/);
  await fail(cmd('PAUSE_JOB', {}), /Manca l'operazione/);
  const j = await job(u, dev);
  await fail(cmd('SKIP_ITEM', {}, j.id), /Manca l'annuncio/);
  await fail(cmd('UPDATE_ITEM', { item_key: 'ebay:1', patch: { status: 'published' } }, j.id), /campo non previsto/);
  const ok = await cmd('UPDATE_ITEM', { item_key: 'ebay:1', patch: { category: 'Libri', price: 12.5 }, retry: true }, j.id);
  assert.equal(ok.payload.patch.price, 12.5);
});

test('8-9 · comando: inviato, ricevuto, eseguito; l\'esito finale non cambia più', async () => {
  const u = await d.user(); const dev = await pair(u); const j = await job(u, dev);
  const c = await d.rpc(u, 'send_command', { p_id: randomUUID(), p_device: dev.id, p_type: 'PAUSE_JOB', p_job: j.id });
  assert.equal(c.status, 'pending');
  assert.ok((await d.sql('select * from realtime.messages where topic = $1 and private = false and payload = \'{}\'', [dev.topic])).length >= 1, 'campanello');
  assert.deepEqual((await sync(dev)).commands.map((x) => x.type), ['PAUSE_JOB']);
  await sync(dev, { commands: [{ id: c.id, status: 'acknowledged' }] }); assert.equal((await row('commands', c.id)).status, 'acknowledged');
  await sync(dev, { commands: [{ id: c.id, status: 'completed', result: { paused: true } }] });
  const r = await sync(dev, { commands: [{ id: c.id, status: 'failed', error: 'tardi' }] });
  const end = await row('commands', c.id);
  assert.equal(end.status, 'completed'); assert.ok(end.acknowledged_at && end.started_at && end.finished_at); assert.deepEqual(r.commands, []);
  const same = await d.rpc(u, 'send_command', { p_id: c.id, p_device: dev.id, p_type: 'CANCEL_JOB', p_job: j.id });
  assert.equal(same.type, 'PAUSE_JOB', 'lo stesso identificativo non crea un altro comando');
});

test('21 · comando scaduto: non viene consegnato', async () => {
  const u = await d.user(); const dev = await pair(u); const j = await job(u, dev);
  const c = await d.rpc(u, 'send_command', { p_id: randomUUID(), p_device: dev.id, p_type: 'PAUSE_JOB', p_job: j.id });
  await d.sql(`update public.commands set expires_at = now() - interval '1 second' where id = $1`, [c.id]);
  assert.deepEqual((await sync(dev)).commands, []);
  assert.equal((await row('commands', c.id)).status, 'expired');
});

test('22 · due computer sulla stessa operazione: uno solo la prende', async () => {
  const u = await d.user(); const a = await pair(u, 'A'); const b = await pair(u, 'B'); const j = await job(u, null);
  const claim = (x) => d.rpc(null, 'agent_claim_job', { p_device: x.id, p_secret: x.secret, p_job: j.id });
  const [ra, rb] = await Promise.all([claim(a), claim(b)]);
  assert.equal([ra, rb].filter((r) => r.ok).length, 1); assert.equal([ra, rb].find((r) => !r.ok).error, 'taken');
  const win = ra.ok ? a : b; const lose = ra.ok ? b : a;
  assert.equal((await claim(win)).lease_token, (ra.ok ? ra : rb).lease_token, 'ripetere dà la stessa presa');
  const r = await sync(lose, { jobs: [{ id: j.id, status: 'running', done: 9 }] });
  assert.deepEqual(r.lost, [j.id]); assert.equal((await row('jobs', j.id)).done, 0);
});

test('17 · lo stesso annuncio non si prenota da due computer e non si ripubblica', async () => {
  const u = await d.user(); const a = await pair(u, 'A'); const b = await pair(u, 'B');
  const ja = await job(u, a); const jb = await job(u, b);
  const claim = (x, j) => d.rpc(null, 'agent_claim_job', { p_device: x.id, p_secret: x.secret, p_job: j.id });
  const reserve = (x, j, keys) => d.rpc(null, 'agent_reserve', { p_device: x.id, p_secret: x.secret, p_job: j.id, p_keys: keys });
  await claim(a, ja); await claim(b, jb);
  assert.deepEqual((await reserve(a, ja, ['ebay:1', 'ebay:2'])).blocked, []);
  assert.deepEqual((await reserve(b, jb, ['ebay:2', 'ebay:3'])).blocked.map((x) => x.item_key), ['ebay:2']);
  await sync(a, { jobs: [{ id: ja.id, status: 'completed', done: 1 }], items: [{ job_id: ja.id, item_key: 'ebay:1', title: 'x', mode: 'publish', status: 'completed', target_url: 'https://www.vinted.it/items/1' }] });
  const r = await reserve(b, jb, ['ebay:1', 'ebay:2']);
  assert.deepEqual(r.blocked, [{ item_key: 'ebay:1', status: 'published' }], 'la prenotazione finita si libera, la pubblicazione resta');
});

test('18 · un altro utente non vede e non tocca niente', async () => {
  const u = await d.user(); const x = await d.user(); const dev = await pair(u); const j = await job(u, dev);
  await sync(dev, { session: { id: randomUUID(), status: 'idle' }, events: [{ id: randomUUID(), kind: 'x', message: 'x' }] });
  for (const t of ['devices', 'sessions', 'jobs', 'job_items', 'publications', 'commands', 'events', 'notifications', 'artifacts', 'catalog_items', 'device_catalogs', 'push_subscriptions', 'audit_log', 'user_settings']) {
    assert.deepEqual(await d.select(x, `select * from public.${t}`), [], t);
    await fail(d.select(null, `select * from public.${t}`), /permission denied/);
    await fail(d.select(x, `delete from public.${t}`), /permission denied/);
  }
  await fail(d.select(x, `update public.jobs set title = 'mio'`), /permission denied/);
  await fail(d.select(x, 'select * from private.device_secrets'), /permission denied/);
  await fail(d.rpc(x, 'send_command', { p_id: randomUUID(), p_device: dev.id, p_type: 'REQUEST_STATUS' }), /non trovato/);
  await fail(d.rpc(x, 'cancel_job', { p_job: j.id, p_command: randomUUID() }), /non trovata/);
  await fail(d.rpc(x, 'update_job', { p_job: j.id, p_patch: { title: 'mio' } }), /non trovata/);
  await fail(d.rpc(x, 'revoke_device', { p_device: dev.id }), /non trovato/);
  await fail(d.rpc(x, 'rename_device', { p_device: dev.id, p_name: 'mio' }), /non trovato/);
  await fail(job(x, dev), /non trovato/);
  await fail(d.rpc(x, 'reorder_jobs', { p_ids: [j.id] }), /partita/);
  await fail(d.rpc(null, 'create_pairing_code'), /permission denied/);
  await fail(d.rpc(u, 'agent_sync', { p_device: dev.id, p_secret: dev.secret, p: {} }), /permission denied/);
  // Un computer di un altro utente non scrive nelle operazioni di questo.
  const other = await pair(x);
  const r = await sync(other, { jobs: [{ id: j.id, status: 'completed' }], items: [{ job_id: j.id, item_key: 'ebay:1', title: 'x' }] });
  assert.deepEqual(r.lost, [j.id]); assert.equal((await d.sql('select * from public.job_items where job_id = $1', [j.id])).length, 0);
  assert.equal((await d.rpc(null, 'agent_claim_job', { p_device: other.id, p_secret: other.secret, p_job: j.id })).error, 'missing');
});

test('19 · computer revocato: rifiutato subito, comandi e operazioni chiusi', async () => {
  const u = await d.user(); const dev = await pair(u); const j = await job(u, dev);
  await d.rpc(u, 'revoke_device', { p_device: dev.id });
  assert.equal((await sync(dev)).error, 'unauthorized');
  assert.equal((await row('jobs', j.id)).status, 'cancelled');
  await fail(job(u, dev), /scollegato/);
});

test('11-12 · operazione con errori: righe, notifiche una volta sola, riapertura', async () => {
  const u = await d.user(); const dev = await pair(u); const j = await job(u, dev);
  const lease = (await d.rpc(null, 'agent_claim_job', { p_device: dev.id, p_secret: dev.secret, p_job: j.id })).lease_token;
  const base = { id: j.id, lease_token: lease, title: 'Libri', attempts: 1 };
  await sync(dev, { jobs: [{ ...base, status: 'running', total: 2 }] });
  const end = { jobs: [{ ...base, status: 'completed', total: 2, done: 1, failed: 1, summary: '1 pubblicato, 1 non riuscito' }],
    items: [{ job_id: j.id, item_key: 'ebay:7', title: 'x', status: 'failed', problem: { code: 'category', message: 'Categoria non riconosciuta' }, image_url: 'javascript:alert(1)' }] };
  await sync(dev, end); await sync(dev, end);
  const n = await d.select(u, `select * from public.notifications where kind = 'job_completed'`);
  assert.equal(n.length, 1); assert.equal(n[0].level, 'warning');
  const [item] = await d.select(u, 'select * from public.job_items');
  assert.equal(item.problem.code, 'category'); assert.equal(item.image_url, null, 'solo https');
  await sync(dev, { jobs: [{ ...base, status: 'running', attempts: 2 }] });
  const again = await row('jobs', j.id); assert.equal(again.status, 'running'); assert.equal(again.finished_at, null);
  assert.deepEqual((await sync(dev, { jobs: [{ ...base, lease_token: randomUUID(), status: 'completed' }] })).lost, [j.id], 'presa vecchia rifiutata');
});

test('annullare: subito se non consegnata, altrimenti lo conferma il computer', async () => {
  const u = await d.user(); const dev = await pair(u); const a = await job(u, dev); const b = await job(u, dev);
  assert.equal((await d.rpc(u, 'cancel_job', { p_job: a.id, p_command: randomUUID() })).state, 'cancelled');
  await sync(dev, { known: [b.id] });
  assert.equal((await d.rpc(u, 'cancel_job', { p_job: b.id, p_command: randomUUID() })).state, 'requested');
  assert.equal((await row('jobs', b.id)).status, 'queued');
  await sync(dev, { jobs: [{ id: b.id, status: 'cancelled' }] });
  assert.equal((await row('jobs', b.id)).status, 'cancelled');
  assert.deepEqual((await sync(dev, { jobs: [{ id: a.id, status: 'running' }] })).cancelled, [a.id]);
});

test('offline e ritorno: una notifica per volta', async () => {
  const u = await d.user(); const dev = await pair(u);
  await d.sql(`update public.devices set last_seen_at = now() - interval '5 minutes' where id = $1`, [dev.id]);
  await d.rpc(u, 'overview'); const o = await d.rpc(u, 'overview'); assert.equal(o.unread, 1);
  assert.equal((await row('devices', dev.id)).connection, 'offline');
  await sync(dev);
  assert.deepEqual((await d.select(u, 'select kind from public.notifications order by created_at, kind')).map((n) => n.kind).sort(), ['device_offline', 'device_online']);
});

test('schermate: solo nel posto assegnato, visibili solo al proprietario', async () => {
  const u = await d.user(); const x = await d.user(); const dev = await pair(u);
  const a = await d.rpc(null, 'agent_artifact', { p_device: dev.id, p_secret: dev.secret, p_info: {} });
  const put = (name) => d.select(null, `insert into storage.objects (bucket_id, name) values ('duofind-schermate', $1)`, [name]);
  await fail(put(`${u}/altro.jpg`), /row-level security/);
  await put(a.path);
  await d.rpc(null, 'agent_artifact_done', { p_device: dev.id, p_secret: dev.secret, p_id: a.id, p_bytes: 1000 });
  await fail(put(a.path + 'x'), /row-level security/);
  assert.equal((await d.select(u, 'select * from storage.objects')).length, 1);
  assert.equal((await d.select(x, 'select * from storage.objects')).length, 0);
  assert.equal((await d.select(null, 'select * from storage.objects')).length, 0);
  assert.equal((await d.select(x, 'delete from storage.objects returning id')).length, 0);
});

test('catalogo, preferenze, conservazione', async () => {
  const u = await d.user(); const dev = await pair(u);
  const cat = (items, extra = {}) => d.rpc(null, 'agent_catalog', { p_device: dev.id, p_secret: dev.secret, p_items: items, ...extra });
  await cat([{ item_key: 'ebay:1', title: 'Uno', price_cents: 500, store_categories: ['11'] }, { item_key: 'ebay:2', title: 'Due' }], { p_meta: { store: 'x' } });
  await cat([{ item_key: 'ebay:1', title: 'Uno bis' }], { p_removed: ['ebay:2'] });
  assert.deepEqual((await d.select(u, 'select title from public.catalog_items')).map((r) => r.title), ['Uno bis']);
  assert.equal((await d.rpc(u, 'save_settings', { p_patch: { retention_days: 7, notify: { job_started: true } } })).notify.job_started, true);
  await fail(d.rpc(u, 'save_settings', { p_patch: { retention_days: 1 } }), /limiti/);
  await sync(dev, { events: [{ id: randomUUID(), kind: 'x', message: 'vecchio', at: new Date(Date.now() - 9 * 864e5).toISOString() }, { id: randomUUID(), kind: 'x', message: 'nuovo' }] });
  await d.sql('select private.cleanup($1, true)', [u]);
  assert.deepEqual((await d.select(u, 'select message from public.events')).map((r) => r.message), ['nuovo']);
});

test('limite di richieste: sito e computer', async () => {
  const u = await d.user(); const dev = await pair(u);
  await assert.rejects(async () => { for (let i = 0; i < 40; i++) await job(u, dev); }, /Troppe richieste/);
  await assert.rejects(async () => { for (let i = 0; i < 130; i++) await sync(dev); }, /Troppe richieste/);
});

test('push: senza configurazione non succede niente', async () => {
  const u = await d.user(); const dev = await pair(u);
  await d.rpc(u, 'save_push_subscription', { p_endpoint: 'https://push.esempio.test/1', p_p256dh: 'a', p_auth: 'b' });
  await d.sql(`insert into private.config values ('push_url', 'https://x.test') on conflict do nothing`);
  await sync(dev, { jobs: [{ id: randomUUID(), origin: 'local', type: 'publish', title: 'Locale', status: 'attention', attention: { id: 'a', message: 'Accedi a Vinted' } }] });
  const [n] = await d.select(u, 'select * from public.notifications'); assert.equal(n.kind, 'intervention'); assert.equal(n.body, 'Accedi a Vinted');
  await d.sql(`delete from private.config where key = 'push_url'`);
});
