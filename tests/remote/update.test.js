/* «Aggiorna DuoFind» dal telefono: dal sito al computer, riavvio compreso. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from './lib/database.js';
import { createComputer, listing } from './lib/computer.js';
import { updateState } from '../../remote-web/scripts/format.js';

let d;
before(async () => { d = await createDatabase(); });
after(() => d.close());

async function setup(n = 3) {
  const owner = await d.user(); const pc = createComputer(d, { archive: Array.from({ length: n }, (_, i) => listing(i + 1)) });
  await pc.pair(owner); return { owner, pc };
}
const news = (pc) => { pc.update = { latest: '2.7.1', newer: true, folder: 'ready' }; };
const command = (owner, pc, type, job) => d.rpc(owner, 'send_command', { p_id: randomUUID(), p_device: pc.id, p_type: type, p_job: job?.id, p_payload: {} });
const one = async (owner, table, key) => (await d.select(owner, `select * from public.${table} where id = $1`, [key]))[0];
const publish = (owner, pc) => d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: 'publish', p_title: 'Libri', p_device: pc.id, p_params: { source: { kind: 'filter' }, limit: 50, options: { mode: 'publish', pauseSec: 60 } } });
const shown = async (owner, pc) => updateState(await one(owner, 'devices', pc.id), Date.now());
const kinds = async (owner) => (await d.select(owner, 'select kind from public.events order by at')).map((e) => e.kind);
/** Il riavvio vero: DuoFind riparte con la versione nuova. */
const reborn = async (pc) => { pc.version = '2.7.1'; pc.update = { latest: '2.7.1', newer: false, folder: 'ready' }; await pc.restart(); };

test('controlla, installa, si riavvia e lo racconta', async () => {
  const { owner, pc } = await setup();
  assert.equal((await shown(owner, pc)).state, 'latest');
  news(pc);
  const check = await command(owner, pc, 'CHECK_UPDATE'); await pc.sync();
  assert.match((await one(owner, 'commands', check.id)).result.note, /2\.7\.1/);
  assert.deepEqual([(await shown(owner, pc)).state, (await shown(owner, pc)).version], ['new', '2.7.1']);
  const c = await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'completed');
  assert.equal(pc.restarts, 1, 'un riavvio solo');
  const during = await shown(owner, pc);
  assert.equal(during.state, 'busy'); assert.match(during.text, /Si riavvia/, 'il telefono lo sa prima del riavvio');
  await pc.sync(); assert.equal(pc.restarts, 1);
  await reborn(pc);
  assert.equal((await one(owner, 'devices', pc.id)).app_version, '2.7.1');
  assert.match((await shown(owner, pc)).text, /dalla versione 2\.7\.0 alla 2\.7\.1/);
  assert.ok((await kinds(owner)).includes('update_done'));
  await pc.restart(); assert.equal(pc.restarts, 1, 'dopo non ci riprova');
});

test('con un lotto al lavoro aspetta la fine; la coda riparte dopo il riavvio', async () => {
  const { owner, pc } = await setup(); news(pc);
  const first = await publish(owner, pc); await pc.sync(); await pc.work();
  const c = await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync();
  assert.match((await one(owner, 'commands', c.id)).result.note, /appena finisce/);
  assert.equal(pc.restarts, 0); assert.match((await shown(owner, pc)).title, /in attesa/);
  const second = await d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: 'verify', p_title: 'Controllo', p_device: pc.id, p_params: {} });
  await pc.workAll(); await pc.sync();
  assert.equal((await one(owner, 'jobs', first.id)).done, 3, 'il lotto finisce intero');
  assert.equal(pc.restarts, 1);
  assert.equal((await one(owner, 'jobs', second.id)).status, 'queued', 'niente di nuovo prima del riavvio');
  await reborn(pc); await pc.sync();
  assert.equal((await one(owner, 'jobs', second.id)).status, 'completed');
});

test('un lotto in pausa non lo blocca e si riprende dopo', async () => {
  const { owner, pc } = await setup(); news(pc);
  const j = await publish(owner, pc); await pc.sync(); await pc.work();
  await command(owner, pc, 'PAUSE_JOB', j); await pc.sync(); await pc.work(); await pc.sync();
  assert.equal((await one(owner, 'jobs', j.id)).status, 'paused');
  await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync(); assert.equal(pc.restarts, 1);
  await reborn(pc); assert.equal((await one(owner, 'jobs', j.id)).status, 'paused');
  await command(owner, pc, 'RESUME_JOB', j); await pc.sync(); await pc.workAll();
  const end = await one(owner, 'jobs', j.id); assert.equal(end.status, 'completed'); assert.equal(end.done, 3);
});

test('senza permesso o già aggiornato: lo dice, non riavvia e si può riprovare', async () => {
  const { owner, pc } = await setup(); news(pc);
  pc.updateResult = { error: 'Serve un permesso dal computer' };
  await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync();
  const bad = await shown(owner, pc);
  assert.ok(bad.failed); assert.equal(bad.text, 'Serve un permesso dal computer'); assert.equal(pc.restarts, 0);
  assert.ok((await kinds(owner)).includes('update_failed'));
  pc.updateResult = null; await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync(); assert.equal(pc.restarts, 1);
  const same = await setup(); await command(same.owner, same.pc, 'INSTALL_UPDATE'); await same.pc.sync();
  assert.equal(same.pc.restarts, 0); assert.match((await shown(same.owner, same.pc)).text, /già l’ultima/);
});

test('il riavvio che non riesce non resta appeso; la rete che manca non lo blocca', async () => {
  const a = await setup(); news(a.pc);
  await command(a.owner, a.pc, 'INSTALL_UPDATE'); await a.pc.sync(); a.pc.time.shift = 4 * 60e3; await a.pc.sync();
  assert.match((await shown(a.owner, a.pc)).text, /non è ripartito/);
  const b = await setup(); news(b.pc);
  b.pc.onUpdate = () => { b.pc.net.up = false; };
  const c = await command(b.owner, b.pc, 'INSTALL_UPDATE'); await b.pc.sync(); for (let i = 0; i < 4; i++) await b.pc.tick();
  assert.equal(b.pc.restarts, 1); b.pc.net.up = true; b.pc.time.shift = 60e3; await reborn(b.pc);
  assert.equal((await one(b.owner, 'commands', c.id)).status, 'completed');
  assert.equal((await one(b.owner, 'devices', b.pc.id)).app_version, '2.7.1');
});

test('spento dal computer, o DuoFind vecchio: il comando non passa', async () => {
  const { owner, pc } = await setup(); news(pc);
  await pc.run(() => pc.agent.configure({ updates: false }));
  const c = await command(owner, pc, 'INSTALL_UPDATE'); await pc.sync();
  assert.equal((await one(owner, 'commands', c.id)).status, 'failed'); assert.equal(pc.restarts, 0);
  const other = await d.user(); await assert.rejects(command(other, pc, 'INSTALL_UPDATE'), /non trovato/);
  assert.equal(updateState({ capabilities: { commands: ['START_JOB'] } }, Date.now()), null);
  assert.match(updateState({ capabilities: { commands: ['INSTALL_UPDATE'], update: { latest: '3.0', newer: true, folder: 'ask' } } }, Date.now()).text, /permesso/);
});
