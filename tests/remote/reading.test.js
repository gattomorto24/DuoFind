/* Letture dei profili e sincronizzazioni viste dal telefono. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from './lib/database.js';
import { createComputer, listing } from './lib/computer.js';
import { readingState } from '../../remote-web/scripts/format.js';

let d;
before(async () => { d = await createDatabase(); });
after(() => d.close());

const PROFILES = [{ site: 'ebay', name: 'negozio_finto', state: 'reading', found: 480, total: 1200 }, { site: 'vinted', name: 'utente_finto', state: 'waiting', found: 0, total: null }];
const row = (extra = {}) => ({ id: 'r1', kind: 'update', manual: false, step: 'profili', phase: 'eBay negozio_finto: pagina 3', profiles: PROFILES, ...extra });
async function setup(n = 3) { const owner = await d.user(); const pc = createComputer(d, { archive: Array.from({ length: n }, (_, i) => listing(i + 1)) }); await pc.pair(owner); return { owner, pc }; }
const session = async (owner) => (await d.select(owner, 'select * from public.sessions where ended_at is null'))[0];
const shown = async (owner) => readingState(await session(owner), Date.now());
const say = async (pc, r) => { await pc.run(() => pc.reading.progress(r, 'pagina')); await pc.sync(); };
const events = async (owner) => (await d.select(owner, 'select kind, message from public.events order by at')).filter((e) => e.kind === 'full_sync').map((e) => e.message);
const job = (owner, pc, type) => d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: type, p_title: 'Prova', p_device: pc.id, p_params: type === 'publish' ? { source: { kind: 'filter' }, limit: 50, options: { mode: 'publish', pauseSec: 60 } } : {} });
const jobRow = async (owner, j) => (await d.select(owner, 'select * from public.jobs where id = $1', [j.id]))[0];

test('lettura automatica: si vede mentre va, avanza e poi sparisce', async () => {
  const { owner, pc } = await setup();
  assert.equal((await shown(owner)).now, null);
  await say(pc, row());
  const s = await session(owner); assert.equal(s.status, 'processing'); assert.equal(s.operation, 'Aggiornamento dell’archivio');
  let r = await shown(owner);
  assert.equal(r.now.auto, true); assert.equal(r.now.profiles[0].share, 0.4); assert.match(r.now.profiles[0].text, /480/); assert.match(r.now.phase, /pagina 3/);
  pc.time.shift += 40e3; await say(pc, row({ profiles: [{ ...PROFILES[0], found: 960 }, PROFILES[1]] }));
  assert.equal((await shown(owner)).now.profiles[0].share, 0.8);
  pc.facts = { profiles: [{ site: 'ebay', name: 'negozio_finto', state: 'partial', found: 960, total: 1200, error: 'eBay non concede altre pagine' }], read_at: new Date().toISOString(), next_at: new Date(Date.now() + 30 * 60e3).toISOString(), auto: true, full: null };
  await pc.run(() => pc.reading.end('r1')); await pc.sync();
  r = await shown(owner); assert.equal(r.now, null); assert.equal((await session(owner)).status, 'idle');
  assert.match(r.profiles[0].error, /non concede/); assert.match(r.when, /prossima lettura/);
});

test('sincronizzazione completa: finita, oppure interrotta perché la scheda si è chiusa', async () => {
  const { owner, pc } = await setup();
  await say(pc, row({ id: 'f1', kind: 'full', manual: true, step: 'annunci', done: 10, total: 50 }));
  assert.equal((await shown(owner)).now.count, '10 di 50');
  pc.facts = { full: { at: new Date().toISOString(), done: 50, total: 50, complete: true } };
  await pc.run(() => pc.reading.end('f1')); await pc.sync();
  assert.match((await events(owner))[0], /finita, 50 di 50/);
  pc.facts = { full: { at: new Date(Date.now() - 3600e3).toISOString(), done: 50, total: 50, complete: true } };
  await say(pc, row({ id: 'f2', kind: 'full' }));
  pc.doc = false; await pc.sync();
  assert.equal((await shown(owner)).now, null); assert.match((await events(owner))[1], /interrotta/);
});

test('mentre Duo AI pubblica si vedono tutti e due', async () => {
  const { owner, pc } = await setup();
  await job(owner, pc, 'publish'); await pc.sync(); await pc.work('filling');
  await say(pc, row());
  const s = await session(owner);
  assert.equal(s.operation, 'Prova'); assert.equal(s.activity.title, 'Libro di prova 1'); assert.ok(readingState(s, Date.now()).now);
});

test('una sincronizzazione chiesta dal telefono e l’aggiornamento di DuoFind aspettano la lettura in corso', async () => {
  const { owner, pc } = await setup();
  await say(pc, row());
  pc.update = { latest: '2.7.1', newer: true, folder: 'ready' };
  const c = await d.rpc(owner, 'send_command', { p_id: randomUUID(), p_device: pc.id, p_type: 'INSTALL_UPDATE', p_payload: {} });
  await pc.sync(); assert.equal(pc.restarts, 0);
  assert.match((await d.select(owner, 'select * from public.commands where id = $1', [c.id]))[0].result.note, /appena finisce/);
  await pc.run(() => pc.reading.end('r1')); await pc.sync(); assert.equal(pc.restarts, 1);
  const b = await setup(); await say(b.pc, row());
  const j = await job(b.owner, b.pc, 'sync'); await b.pc.sync();
  assert.ok(!['running', 'completed', 'failed'].includes((await jobRow(b.owner, j)).status), 'aspetta');
  await b.pc.run(() => b.pc.reading.end('r1'));
  for (let i = 0; i < 4 && (await jobRow(b.owner, j)).status !== 'running'; i++) { b.pc.time.shift += 60e3; await b.pc.sync(); }
  assert.equal((await jobRow(b.owner, j)).status, 'running', 'poi parte');
});

test('nessun annuncio esce, e un DuoFind che non lo racconta non rompe il sito', async () => {
  const { owner, pc } = await setup();
  await say(pc, { ...row(), listings: [{ title: 'Titolo riservato' }], profiles: [{ ...PROFILES[0], url: 'https://privato.example' }] });
  assert.doesNotMatch(JSON.stringify((await session(owner)).activity), /riservato|privato/);
  assert.equal(readingState({ activity: {} }, Date.now()), null); assert.equal(readingState(null, Date.now()), null);
});
