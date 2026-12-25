/* I 22 scenari chiesti (più qualche caso scomodo), dal sito al motore e ritorno. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from './lib/database.js';
import { createComputer, core, id, listing } from './lib/computer.js';

let d;
before(async () => { d = await createDatabase(); });
after(() => d.close());

const archive = (n, extra) => Array.from({ length: n }, (_, i) => listing(i + 1, extra?.(i + 1)));
async function setup(n = 5, opts = {}) { const owner = await d.user(); const pc = createComputer(d, { archive: archive(n, opts.extra), name: opts.name }); await pc.pair(owner); return { owner, pc }; }
const ask = (owner, pc, { limit = 80, mode = 'publish', source = { kind: 'filter' }, options = {}, ...extra } = {}) => d.rpc(owner, 'create_job', {
  p_id: randomUUID(), p_type: 'publish', p_title: 'Libri', p_device: pc?.id ?? null, p_params: { source, limit, options: { mode, pauseSec: 60, ...options } }, ...extra });
const command = (owner, pc, type, job, payload = {}) => d.rpc(owner, 'send_command', { p_id: randomUUID(), p_device: pc.id, p_type: type, p_job: job?.id, p_payload: payload });
const one = async (owner, table, key) => (await d.select(owner, `select * from public.${table} where id = $1`, [key]))[0];
const items = async (owner, job) => Object.fromEntries((await d.select(owner, 'select * from public.job_items where job_id = $1 order by ordinal', [job.id])).map((i) => [i.item_key, i]));
const session = async (owner) => (await d.select(owner, 'select * from public.sessions where ended_at is null'))[0];
const kinds = async (owner) => (await d.select(owner, 'select kind from public.events order by at')).map((e) => e.kind);

test('1-3 · computer registrato, collegato e con uno stato vero', async () => {
  const { owner, pc } = await setup();
  const dev = await one(owner, 'devices', pc.id);
  assert.equal(dev.connection, 'online'); assert.equal(dev.app_version, '2.7.0');
  assert.equal((await session(owner)).status, 'idle');
  assert.equal((await d.select(owner, 'select * from public.catalog_items')).length, 5);
});

test('4-5 · lotto avviato dal computer: si vede dal sito senza averlo chiesto', async () => {
  const { owner, pc } = await setup();
  await pc.local.set({ queue: archive(3) });
  await pc.run(async () => { const a = await import('../../cronobridge/autopilot-service.js'); await a.start({ mode: 'publish', limit: 3, pauseSec: 60 }, [], null, {}); });
  await pc.work('filling'); await pc.sync();
  const s = await session(owner);
  assert.equal(s.status, 'processing'); assert.equal(s.engine, 'running');
  assert.equal(s.activity.title, 'Libro di prova 1'); assert.equal(s.activity.phase, 'photos'); assert.equal(s.activity.price_cents, 1000); assert.equal(s.activity.images_done, 1);
  const [j] = await d.select(owner, 'select * from public.jobs');
  assert.equal(j.origin, 'local'); assert.equal(j.status, 'running'); assert.equal(j.total, 3);
  await pc.workAll();
  const end = await one(owner, 'jobs', j.id);
  assert.equal(end.status, 'completed'); assert.equal(end.done, 3);
});

test('6-7 · seconda coda creata mentre lavora la prima: parte da sola dopo', async () => {
  const { owner, pc } = await setup(6);
  const a = await ask(owner, pc, { source: { kind: 'selection', ids: [1, 2, 3].map(id) }, p_title: 'Prima' });
  await pc.sync(); assert.equal((await one(owner, 'jobs', a.id)).status, 'running');
  await pc.work();
  const b = await ask(owner, pc, { source: { kind: 'selection', ids: [4, 5].map(id) }, p_title: 'Libri' });
  await pc.sync();
  assert.equal((await one(owner, 'jobs', b.id)).status, 'queued'); assert.ok((await one(owner, 'jobs', b.id)).delivered_at, 'salvata sul computer');
  assert.equal((await one(owner, 'jobs', a.id)).status, 'running', 'la prima non si ferma');
  await pc.work(); await pc.work(); await pc.work(); await pc.sync();
  assert.equal((await one(owner, 'jobs', a.id)).status, 'completed');
  assert.equal((await one(owner, 'jobs', b.id)).status, 'running', 'parte senza aprire il sito');
  await pc.workAll();
  const end = await one(owner, 'jobs', b.id); assert.equal(end.status, 'completed'); assert.equal(end.done, 2);
  const it = await items(owner, b); assert.equal(it[id(4)].target_url, 'https://www.vinted.it/items/100004');
  assert.equal((await d.select(owner, `select * from public.notifications where kind = 'job_completed'`)).length, 2);
});

test('8-10 · pausa, conferma della pausa, ripresa', async () => {
  const { owner, pc } = await setup(4);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('submitting');
  const c = await command(owner, pc, 'PAUSE_JOB', j); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'executing', 'ricevuta, ma l’annuncio in corso deve finire');
  assert.equal((await one(owner, 'jobs', j.id)).status, 'running');
  await pc.work('ok'); assert.equal(await pc.work(), null); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'completed');
  assert.equal((await items(owner, j))[id(1)].status, 'completed', 'l’annuncio in corso è finito');
  assert.equal((await one(owner, 'jobs', j.id)).status, 'paused'); assert.equal((await session(owner)).status, 'paused');
  const r = await command(owner, pc, 'RESUME_JOB', j); await pc.sync();
  assert.equal((await one(owner, 'commands', r.id)).status, 'completed'); assert.equal((await one(owner, 'jobs', j.id)).status, 'running');
  await pc.workAll(); const end = await one(owner, 'jobs', j.id); assert.equal(end.status, 'completed'); assert.equal(end.done, 4);
  assert.equal((await d.select(owner, 'select * from public.jobs')).length, 1, 'la ripresa non crea un’altra operazione');
});

test('11-12 · errore su un annuncio, categoria corretta dal telefono, riprovato da solo', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync();
  await pc.work('Da completare a mano: categoria (scegline una nella coda)'); await pc.sync();
  let it = (await items(owner, j))[id(1)];
  assert.equal(it.status, 'failed'); assert.equal(it.problem.code, 'category'); assert.ok(it.problem.actions.includes('category'));
  await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).failed, 1);
  const c = await command(owner, pc, 'UPDATE_ITEM', j, { item_key: id(1), patch: { category: 'Libri e media > Libri > Narrativa', price: 7.5 }, retry: true }); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'completed');
  const q = (await pc.local.get('queue')).queue[0]; assert.equal(q.parametri.categoryFinal, 'Libri e media > Libri > Narrativa'); assert.equal(core.priceFor(q, { priceRule: 'percent', pricePercent: 50 }), '7.50');
  assert.deepEqual((await pc.state()).onlyKeys, [`duofind:${id(1)}`], 'riparte solo quello');
  await pc.workAll();
  it = (await items(owner, j))[id(1)]; assert.equal(it.status, 'completed'); assert.equal(it.attempts, 2); assert.equal(it.price_cents, 750);
  const end = await one(owner, 'jobs', j.id); assert.equal(end.status, 'completed'); assert.equal(end.done, 3); assert.equal(end.failed, 0);
});

test('riprova chiesta mentre il lotto lavora: alla fine, senza toccare lo stato del pilota', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('Non compilati: foto (0 caricate)'); await pc.sync();
  const c = await command(owner, pc, 'RETRY_ITEM', j, { item_key: id(1) }); await pc.sync();
  assert.match((await one(owner, 'commands', c.id)).result.note, /fine del lotto/);
  await pc.work(); await pc.work(); await pc.work(); await pc.sync();
  assert.equal((await one(owner, 'jobs', j.id)).status, 'running'); await pc.workAll();
  assert.equal((await one(owner, 'jobs', j.id)).done, 3);
});

test('salta un annuncio in attesa; quello in lavorazione no', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('filling');
  const no = await command(owner, pc, 'SKIP_ITEM', j, { item_key: id(1) }); const yes = await command(owner, pc, 'SKIP_ITEM', j, { item_key: id(2) }); await pc.sync();
  assert.match((await one(owner, 'commands', no.id)).error, /proprio adesso/); assert.equal((await one(owner, 'commands', yes.id)).status, 'completed');
  await pc.workAll(); const it = await items(owner, j);
  assert.equal(it[id(2)].status, 'skipped'); assert.equal(it[id(3)].status, 'completed'); assert.equal((await one(owner, 'jobs', j.id)).skipped, 1);
});

test('13-14 · senza rete il lavoro continua, parte anche la coda già ricevuta; al ritorno si riallinea', async () => {
  const { owner, pc } = await setup(4);
  const a = await ask(owner, pc, { source: { kind: 'selection', ids: [1, 2].map(id) } }); const b = await ask(owner, pc, { source: { kind: 'selection', ids: [3, 4].map(id) } });
  await pc.sync(); await pc.work();
  pc.net.up = false;
  await pc.workAll(); assert.equal((await one(owner, 'jobs', b.id)).status, 'queued', 'il sito non lo sa ancora');
  assert.equal((await pc.state()).jobId, b.id, 'ma sul computer la seconda è partita'); await pc.workAll();
  const buffered = (await pc.agent.view()).buffered; assert.ok(buffered >= 4); assert.ok((await pc.agent.view()).fails > 0);
  pc.net.up = true; await pc.sync(3);
  for (const j of [a, b]) { const r = await one(owner, 'jobs', j.id); assert.equal(r.status, 'completed'); assert.equal(r.done, 2); }
  assert.equal((await pc.agent.view()).buffered, 0); assert.equal((await kinds(owner)).filter((k) => k === 'item_completed').length, 4);
});

test('senza rete e con due computer: non si pubblica finché non si può controllare', async () => {
  const { owner, pc } = await setup(2); const other = createComputer(d, { name: 'Portatile' }); await other.pair(owner);
  const a = await ask(owner, pc, { source: { kind: 'selection', ids: [id(1)] } }); const b = await ask(owner, pc, { source: { kind: 'selection', ids: [id(2)] } });
  await pc.sync(); pc.net.up = false; await pc.workAll(); await pc.sync();
  assert.notEqual((await pc.state()).jobId, b.id);
  assert.match((await pc.local.get('duofindRemoteState')).duofindRemoteState.jobs[b.id].phase, /Aspetta la connessione/);
  pc.net.up = true; pc.time.shift += 20000; await pc.sync(); assert.equal((await pc.state()).jobId, b.id);
  await pc.workAll(); for (const j of [a, b]) assert.equal((await one(owner, 'jobs', j.id)).done, 1);
});

test('risposta persa: niente operazioni, eventi o pubblicazioni doppie', async () => {
  const { owner, pc } = await setup(2);
  pc.net.lose = 'agent_claim_job'; const j = await ask(owner, pc); await pc.sync(); pc.time.shift += 20000; await pc.sync();
  assert.equal((await one(owner, 'jobs', j.id)).status, 'running');
  await pc.work(); pc.net.lose = 'agent_sync'; await pc.sync(); await pc.workAll();
  assert.equal((await one(owner, 'jobs', j.id)).done, 2); assert.equal((await kinds(owner)).filter((k) => k === 'item_completed').length, 2);
});

test('15-16 · riavvio di Chrome a metà: riprende e la coda c’è ancora', async () => {
  const { owner, pc } = await setup(5);
  const a = await ask(owner, pc, { source: { kind: 'selection', ids: [1, 2, 3].map(id) } }); const b = await ask(owner, pc, { source: { kind: 'selection', ids: [4, 5].map(id) } });
  await pc.sync(); await pc.work(); await pc.work('filling'); const first = (await session(owner)).id;
  await pc.restart();
  assert.notEqual((await session(owner)).id, first, 'sessione nuova'); assert.equal((await one(owner, 'jobs', a.id)).status, 'running', 'ha ripreso da solo');
  assert.ok((await kinds(owner)).includes('job_restarting'));
  await pc.workAll(); await pc.workAll();
  assert.equal((await one(owner, 'jobs', a.id)).done, 3); assert.equal((await one(owner, 'jobs', b.id)).done, 2);
});

test('riavvio a metà di «Carica»: quell’annuncio non si ripubblica da solo', async () => {
  const { owner, pc } = await setup(2);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('submitting'); await pc.restart(); await pc.workAll();
  let it = await items(owner, j); assert.equal(it[id(1)].status, 'attention'); assert.equal(it[id(1)].problem.code, 'uncertain'); assert.equal(it[id(2)].status, 'completed');
  assert.equal((await d.select(owner, `select status from public.publications where item_key = $1`, [id(1)]))[0].status, 'uncertain');
  // Riprova: prima si guarda su Vinted, poi serve la conferma.
  let c = await command(owner, pc, 'RETRY_ITEM', j, { item_key: id(1) }); await pc.sync();
  assert.match((await one(owner, 'commands', c.id)).error, /conferma/); assert.equal((await items(owner, j))[id(1)].problem.found, false);
  c = await command(owner, pc, 'RETRY_ITEM', j, { item_key: id(1), confirmed_absent: true }); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'completed'); await pc.workAll();
  it = await items(owner, j); assert.equal(it[id(1)].status, 'completed');
});

test('esito incerto ma l’annuncio c’è: non si ripubblica', async () => {
  const { owner, pc } = await setup(2);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('uncertain'); await pc.sync();
  assert.equal((await one(owner, 'jobs', j.id)).status, 'attention');
  pc.verify = { count: 0, possible: [{ key: `duofind:${id(1)}`, url: 'https://www.vinted.it/items/777' }] };
  await command(owner, pc, 'RETRY_ITEM', j, { item_key: id(1), confirmed_absent: true }); await pc.sync();
  const it = (await items(owner, j))[id(1)]; assert.equal(it.status, 'completed'); assert.equal(it.target_url, 'https://www.vinted.it/items/777');
  await command(owner, pc, 'RESUME_JOB', j); await pc.sync(); await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).done, 2);
});

test('il service worker si addormenta: niente si perde e niente riparte due volte', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync(); await pc.work(); const run = (await pc.state()).runId;
  const c = await command(owner, pc, 'REQUEST_STATUS'); await pc.sleep(); await pc.sleep();
  assert.equal((await one(owner, 'commands', c.id)).status, 'completed'); assert.equal((await pc.state()).runId, run); await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).done, 3);
});

test('17 · lo stesso annuncio in due code: si pubblica una volta', async () => {
  const { owner, pc } = await setup(2);
  // Scelti a mano tutte e due le volte: la seconda li riceve e deve saltarli.
  const source = { kind: 'selection', ids: [id(1), id(2)] };
  const a = await ask(owner, pc, { source }); const b = await ask(owner, pc, { source }); await pc.sync(); await pc.workAll(); await pc.workAll();
  assert.equal((await one(owner, 'jobs', a.id)).done, 2); const r = await one(owner, 'jobs', b.id);
  assert.equal(r.status, 'completed'); assert.equal(r.done, 0); assert.equal(r.skipped, 2);
});

test('19 · revocato mentre lavora: il computer dimentica il segreto, il lavoro locale continua', async () => {
  const { owner, pc } = await setup(3);
  await ask(owner, pc); await pc.sync(); await pc.work(); await d.rpc(owner, 'revoke_device', { p_device: pc.id }); await pc.sync();
  const saved = (await pc.local.get('duofindRemote')).duofindRemote; assert.equal(saved.secret, undefined); assert.equal(saved.revoked, true);
  assert.equal((await pc.state()).running, true); const n = pc.net.calls.length; await pc.work(); await pc.sync(); assert.equal(pc.net.calls.length, n, 'nessun’altra richiesta');
});

test('21 · comando arrivato tardi: non si esegue', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync(); await pc.work();
  const c = await command(owner, pc, 'PAUSE_JOB', j); await d.sql(`update public.commands set expires_at = now() - interval '1 minute' where id = $1`, [c.id]); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'expired'); assert.equal((await pc.state()).pausing, false);
});

test('22 · due computer, un’operazione senza destinazione: la fa uno solo', async () => {
  const { owner, pc } = await setup(2, { name: 'A' }); const other = createComputer(d, { name: 'B', archive: archive(2) }); await other.pair(owner);
  const j = await ask(owner, null); await Promise.all([pc.sync(), other.sync()]);
  const runs = [(await pc.state()).running, (await other.state()).running]; assert.equal(runs.filter(Boolean).length, 1, JSON.stringify(runs));
  await (runs[0] ? pc : other).workAll(); assert.equal((await one(owner, 'jobs', j.id)).done, 2);
});

test('due computer, stesso annuncio in due operazioni diverse: uno pubblica, l’altro salta', async () => {
  const { owner, pc } = await setup(2, { name: 'A' }); const other = createComputer(d, { name: 'B', archive: archive(2) }); await other.pair(owner);
  const a = await ask(owner, pc); const b = await ask(owner, other); await pc.sync(); await other.sync();
  await pc.workAll(); await other.workAll(); assert.equal((await one(owner, 'jobs', a.id)).done, 2); assert.equal((await one(owner, 'jobs', b.id)).skipped, 2);
});

test('priorità, ordine, avvio manuale e programmato', async () => {
  const { owner, pc } = await setup(4); const src = (n) => ({ source: { kind: 'selection', ids: [id(n)] } });
  const busy = await ask(owner, pc, src(1)); await pc.sync();
  const normal = await ask(owner, pc, src(2)); const manual = await ask(owner, pc, { ...src(3), p_auto_start: false, p_priority: 2 }); const timed = await ask(owner, pc, { ...src(4), p_run_at: new Date(Date.now() + 3600e3).toISOString(), p_priority: 2 });
  await pc.sync(); await pc.workAll(); assert.equal((await one(owner, 'jobs', busy.id)).status, 'completed');
  assert.equal((await one(owner, 'jobs', normal.id)).status, 'running', 'manuale e programmata aspettano'); await pc.workAll();
  assert.equal((await one(owner, 'jobs', manual.id)).status, 'queued'); assert.equal((await session(owner)).status, 'waiting');
  await command(owner, pc, 'START_JOB', manual); await pc.sync(); assert.equal((await one(owner, 'jobs', manual.id)).status, 'running'); await pc.workAll();
  assert.equal((await one(owner, 'jobs', timed.id)).status, 'queued'); pc.time.shift = 3601e3; await pc.tick(); assert.equal((await pc.state()).jobId, timed.id);
});

test('annullare: in coda, in preparazione, durante «Carica»', async () => {
  const { owner, pc } = await setup(4); const src = (...n) => ({ source: { kind: 'selection', ids: n.map(id) } });
  const a = await ask(owner, pc, src(1, 2)); const b = await ask(owner, pc, src(3)); await pc.sync(); await pc.work('submitting');
  for (const j of [a, b]) await d.rpc(owner, 'cancel_job', { p_job: j.id, p_command: randomUUID() });
  await pc.sync(); assert.equal((await one(owner, 'jobs', b.id)).status, 'cancelled'); assert.equal((await one(owner, 'jobs', a.id)).status, 'running', 'aspetta l’esito dell’annuncio in corso');
  await pc.work('ok'); await pc.sync(); assert.equal((await one(owner, 'jobs', a.id)).status, 'cancelled');
  const it = await items(owner, a); assert.equal(it[id(1)].status, 'completed', 'quello pubblicato resta pubblicato');
});

test('verifica di sicurezza di Vinted: si ferma, lo dice, non prova ad aggirarla', async () => {
  const { owner, pc } = await setup(3);
  const j = await ask(owner, pc); await pc.sync(); await pc.work('stop:Vinted chiede una verifica anti-robot. Risolvila tu, poi fai ripartire il pilota.'); await pc.sync();
  const r = await one(owner, 'jobs', j.id); assert.equal(r.status, 'attention'); assert.equal(r.attention.code, 'captcha'); assert.equal(r.attention.local, true);
  const n = await d.select(owner, `select * from public.notifications where kind = 'intervention'`); assert.equal(n.length, 1);
  assert.equal((await pc.state()).running, false); await command(owner, pc, 'RESUME_JOB', j); await pc.sync(); await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).status, 'completed');
});

test('motore fermo senza segnali: lo si dice, non si finge che lavori', async () => {
  const { owner, pc } = await setup(2); const j = await ask(owner, pc); await pc.sync(); await pc.work('filling'); pc.time.shift = 10 * 60e3; await pc.tick(); await pc.sync();
  assert.equal((await one(owner, 'jobs', j.id)).attention.code, 'stalled'); assert.equal((await session(owner)).engine, 'stalled');
  pc.time.shift = 0; await pc.work('ok'); await pc.sync(); assert.equal((await one(owner, 'jobs', j.id)).status, 'running');
});

test('preparazione interrotta da eBay: intervento, poi si riprende', async () => {
  const { owner, pc } = await setup(2); pc.prepareError = 'Scansione eBay incompleta: HTTP 429. Nessun lotto aggiunto alla coda.';
  const j = await ask(owner, pc); await pc.sync(); assert.equal((await one(owner, 'jobs', j.id)).attention.code, 'rate_limit');
  pc.prepareError = null; await command(owner, pc, 'RESUME_JOB', j); await pc.sync(); await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).done, 2);
});

test('eBay limita le letture (403): il motivo è di eBay, non di Vinted, e si riprende', async () => {
  const { owner, pc } = await setup(2); pc.prepareError = 'eBay rifiuta altre letture (HTTP 403) anche dopo le pause: è un limite temporaneo del sito e DuoFind non lo aggira.';
  const j = await ask(owner, pc); await pc.sync(); const r = await one(owner, 'jobs', j.id);
  assert.equal(r.attention.code, 'rate_limit'); assert.match(r.attention.title, /^eBay/); assert.equal(r.status, 'attention');
  pc.prepareError = null; await command(owner, pc, 'RESUME_JOB', j); await pc.sync(); await pc.workAll(); assert.equal((await one(owner, 'jobs', j.id)).done, 2);
});

test('schermata: privata, collegata al comando; spenta si rifiuta', async () => {
  const { owner, pc } = await setup(1); let c = await command(owner, pc, 'REQUEST_SCREENSHOT'); await pc.sync(); await pc.sync();
  const [a] = await d.select(owner, 'select * from public.artifacts'); assert.equal(a.status, 'ready'); assert.equal(a.command_id, c.id); assert.equal(pc.net.uploads[0].path, a.path);
  await pc.run(() => pc.agent.configure({ screenshots: false })); c = await command(owner, pc, 'REQUEST_SCREENSHOT'); await pc.sync(); assert.match((await one(owner, 'commands', c.id)).error, /spente/);
});

test('verso Supabase non partono descrizioni, segreti nei dati o cookie; le opzioni locali restano', async () => {
  const { owner, pc } = await setup(2); await pc.local.set({ duoAiOptions: { mode: 'check', limit: 7, fullControl: true } });
  await ask(owner, pc, { options: { priceRule: 'original' } }); await pc.sync(); assert.equal((await pc.state()).fullControl, true, 'il controllo completo si decide solo sul computer');
  assert.deepEqual((await pc.local.get('duoAiOptions')).duoAiOptions, { mode: 'check', limit: 7, fullControl: true }); await pc.workAll();
  const bodies = JSON.stringify(pc.net.calls.map(({ args: { p_secret, ...rest } }) => rest)); assert.ok(!/Descrizione privata|cookie|password/i.test(bodies));
  const secret = (await pc.local.get('duofindRemote')).duofindRemote.secret; assert.ok(!bodies.includes(secret));
});

test('a riposo: una richiesta per battito e la sessione non si riscrive ogni volta', async () => {
  const { pc } = await setup(1); await pc.sync(3); const from = pc.net.calls.length;
  for (let i = 0; i < 10; i++) { pc.time.shift += 31000; await pc.tick(); }
  const calls = pc.net.calls.slice(from); assert.ok(calls.length <= 11, `${calls.length}`); assert.ok(calls.filter((x) => x.args.p?.session).length <= 2);
  assert.ok(calls.every((x) => JSON.stringify(x.args.p).length < 1500));
});
