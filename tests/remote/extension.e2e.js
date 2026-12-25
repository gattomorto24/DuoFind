/*
  L'estensione VERA in un Chrome a parte (profilo temporaneo, senza finestra)
  contro il banco di prova: abbinamento dal pannello, stato, comandi, code,
  computer scollegato e riavvio. La rete è chiusa tranne localhost: eBay e
  Vinted non vengono mai contattati e non si pubblica niente.

    npm run e2e          (serve Chrome o Edge installato; CHROME=percorso per sceglierlo)
*/
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { startServer } from './dev-server.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const until = async (what, fn, ms = 12000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(250); } throw new Error(`${what}: non è successo in ${ms / 1000} s${last ? ` (${last.message})` : ''}`); };

let copy = ''; // l'estensione gira da una copia: la prova dell'aggiornamento cambia i suoi file
async function openChrome(profile) {
  const child = spawn(CHROME, ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  let n = 0; let buffer = ''; const wait = new Map(); const logs = [];
  child.stdio[4].on('data', (d) => {
    buffer += d; let i;
    while ((i = buffer.indexOf('\0')) >= 0) { const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1); if (m.id) { const w = wait.get(m.id); wait.delete(m.id); if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result); } else if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); }
  });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++n; wait.set(id, { ok, no }); child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`); });
  // Come nel Chrome di chi installa DuoFind: senza Modalità sviluppatore, dopo un riavvio l'estensione resta spenta.
  const { targetId } = await send('Target.createTarget', { url: 'chrome://extensions' }); const { sessionId: dev } = await send('Target.attachToTarget', { targetId, flatten: true });
  await until('Modalità sviluppatore', async () => (await send('Runtime.evaluate', { expression: 'chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }).then(() => chrome.developerPrivate.getProfileConfiguration()).then((c) => c.inDeveloperMode)', awaitPromise: true, returnByValue: true }, dev)).result.value === true);
  await send('Target.closeTarget', { targetId });
  const { id } = await send('Extensions.loadUnpacked', { path: copy });
  return {
    id, logs, send,
    async page(path) {
      const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${id}/${path}` });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Runtime.enable', {}, sessionId);
      const page = {
        async eval(expression) { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
        async shot(file, width = 1100, height = 900) { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId); await sleep(300); await writeFile(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' }, sessionId)).data, 'base64')); },
        close: () => send('Target.closeTarget', { targetId }),
      };
      await until('pagina', () => page.eval('document.readyState === "complete"'));
      return page;
    },
    async close() { const gone = new Promise((r) => { child.once('exit', r); }); send('Browser.close').catch(() => {}); if (await Promise.race([gone.then(() => 0), sleep(5000).then(() => 1)])) child.kill(); await sleep(500); },
  };
}

const CLOSE_WELCOME = `new Promise((ok) => setTimeout(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Più tardi')?.click(); setTimeout(ok, 500); }, 900))`;
let passed = 0;
const step = async (name, fn) => { const t = Date.now(); await fn(); passed++; console.log(`  ok  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); };

if (!CHROME) { console.log('Chrome non trovato: prova non eseguita.'); process.exit(2); }
const s = await startServer({ port: Number(process.env.PORT) || 8791 });
const profile = await mkdtemp(join(tmpdir(), 'duofind-e2e-'));
copy = await mkdtemp(join(tmpdir(), 'duofind-e2e-copia-'));
for (const f of ['app', 'extension', 'cronobridge', 'manifest.json', 'update.json']) await cp(join(ROOT, f), join(copy, f), { recursive: true });
const shots = process.env.SHOTS;
let chrome;
try {
  const owner = await s.d.user('e2e@esempio.test');
  const { code } = await s.d.rpc(owner, 'create_pairing_code');
  const text = `duofind-remote:${Buffer.from(JSON.stringify({ u: s.url, k: s.key, c: code, s: `${s.url}/` })).toString('base64')}`;
  const row = async (table, where = '', args = []) => (await s.d.select(owner, `select * from public.${table} ${where}`, args))[0];
  chrome = await openChrome(profile);
  let app = await chrome.page('app/index.html#/impostazioni?tab=remote');
  const msg = (m) => app.eval(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);

  await step('spento all’inizio: nessun contatto', async () => {
    await until('pannello', () => app.eval('!!document.querySelector("#remote-form")')).catch(async (e) => { console.log(await app.eval('location.href + " " + document.body.innerText.slice(0, 400)')); throw e; });
    await app.eval(CLOSE_WELCOME); if (shots) await app.shot(join(shots, 'pannello-spento.png'));
    assert.equal(await row('devices'), undefined);
  });
  await step('1 · abbinamento incollando il testo del sito', async () => {
    await until('campo', () => app.eval('!!document.querySelector("#remote-text, [name=remote-text], textarea")'));
    await app.eval(`(() => { const t = document.querySelector('#remote-text') || document.querySelector('textarea'); t.value = ${JSON.stringify(text)}; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await app.eval(`(() => { const f = (document.querySelector('#remote-text') || document.querySelector('textarea')).closest('form'); if (f) f.requestSubmit(); else document.querySelector('#remote-pair, [data-remote=pair]').click(); })()`);
    const d = await until('dispositivo', () => row('devices')); assert.ok(d.id);
    await until('segnale', async () => (await row('devices')).last_seen_at);
  });
  const device = await row('devices');
  await step('2-3 · stato vero sul database e nel pannello', async () => {
    const x = await until('sessione', () => row('sessions', 'where ended_at is null')); assert.equal(x.engine, 'idle');
    // Appena aperto DuoFind può star già aggiornando l'archivio per conto suo: poi è libero.
    await until('libero', async () => (await row('sessions', 'where ended_at is null')).status === 'idle', 40000);
    await sleep(800); if (shots) await app.shot(join(shots, 'pannello-collegato.png'));
    // La stessa sezione nell'interfaccia Legacy.
    const old = await chrome.page('app/index.html?ui=legacy#/impostazioni?tab=remote'); await until('pannello Legacy', () => old.eval('!!document.querySelector("#remote-status")'));
    await old.eval(CLOSE_WELCOME); if (shots) await old.shot(join(shots, 'pannello-legacy.png')); await old.close();
  });
  await step('il segreto non esce e nel database c’è solo l’impronta', async () => {
    const saved = await app.eval('chrome.storage.local.get("duofindRemote").then((r) => r.duofindRemote.secret)'); assert.match(saved, /^[0-9a-f]{64}$/);
    const all = JSON.stringify(await s.d.sql('select * from private.device_secrets')); assert.ok(!all.includes(saved));
  });
  await step('comando dal sito: sveglia in tempo reale e risposta', async () => {
    await sleep(1500); const t = Date.now();
    const c = await s.d.rpc(owner, 'send_command', { p_id: randomUUID(), p_device: device.id, p_type: 'REQUEST_STATUS', p_job: null, p_payload: {} });
    await until('completato', async () => (await row('commands', 'where id = $1', [c.id])).status === 'completed'); console.log(`      in ${Date.now() - t} ms`);
  });
  await step('lettura dei profili in corso: si vede dal telefono, avanza, e sparisce se la scheda si chiude', async () => {
    const now = async () => (await row('sessions', 'where ended_at is null')).activity?.reading?.now;
    const other = await chrome.page('app/index.html');
    const say = (step, found) => other.eval(`chrome.runtime.sendMessage(${JSON.stringify({ type: 'readingProgress', reading: { id: 'prova', kind: 'full', manual: true, step, phase: 'eBay negozio_finto: pagina 2', profiles: [{ site: 'ebay', name: 'negozio_finto', state: 'reading', found, total: 960 }] } })})`);
    await say('profili', 240);
    await until('sul telefono', async () => (await now())?.id === 'prova'); assert.equal((await now()).profiles[0].found, 240);
    await say('annunci', 480); await until('avanza', async () => (await now())?.profiles[0].found === 480);
    await other.close();
    await until('scheda chiusa', async () => { await msg({ type: 'remoteSync' }); return (await now()) === null; }, 20000);
    assert.match((await row('events', "where kind = 'full_sync'")).message, /interrotta/);
  });
  await step('operazione su un archivio vuoto: finisce e lo spiega', async () => {
    const j = await s.d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: 'publish', p_title: 'Archivio vuoto', p_device: device.id, p_params: { source: { kind: 'filter' }, limit: 5, options: { mode: 'check' } } });
    const done = await until('conclusa', async () => { const x = await row('jobs', 'where id = $1', [j.id]); return ['completed', 'failed', 'attention'].includes(x.status) && x; }, 30000);
    assert.match(String(done.result?.note), /nessun annuncio/i); console.log(`      ${done.status}: ${done.result?.note || done.error}`);
  });
  await step('6 · una coda programmata resta salvata sul computer', async () => {
    const j = await s.d.rpc(owner, 'create_job', { p_id: randomUUID(), p_type: 'prepare', p_title: 'Più tardi', p_device: device.id, p_params: { source: { kind: 'filter' }, limit: 5, options: {} }, p_run_at: new Date(Date.now() + 3600e3).toISOString() });
    await until('salvata', () => app.eval(`chrome.storage.local.get(null).then((r) => JSON.stringify(Object.entries(r).filter(([k]) => k.startsWith('duofindRemote'))).includes(${JSON.stringify(j.id)}))`));
  });
  await step('13-14 · rete giù e di nuovo su', async () => {
    s.down.on = true; for (const c of [1, 2]) { await msg({ type: 'remoteSync' }).catch(() => {}); await sleep(300 * c); }
    const st = await msg({ type: 'remoteState' }); assert.ok(st.error || st.fails > 0, JSON.stringify(st));
    s.down.on = false; const before = (await row('devices')).last_seen_at; await msg({ type: 'remoteSync' });
    await until('di nuovo online', async () => String((await row('devices')).last_seen_at) !== String(before), 20000);
  });
  await step('15-16 · Chrome chiuso e riaperto: stesso computer, coda ancora lì', async () => {
    await chrome.close(); const before = (await row('devices')).last_seen_at;
    chrome = await openChrome(profile); app = await chrome.page('app/index.html');
    await until('torna online', async () => String((await row('devices')).last_seen_at) !== String(before), 30000);
    assert.equal((await s.d.select(owner, 'select id from public.devices')).length, 1);
    assert.ok(await app.eval('chrome.storage.local.get(null).then((r) => JSON.stringify(r).includes("Più tardi"))'));
  });
  await step('aggiornamento chiesto dal telefono: si riavvia davvero sulla versione nuova', async () => {
    // I file nuovi sono già nella cartella: qui si prova tutto tranne la scrittura, che vuole il permesso dell'utente.
    const file = join(copy, 'manifest.json'); const m = JSON.parse(await readFile(file, 'utf8')); const from = m.version; const to = `${from}.1`;
    assert.ok((await row('devices')).capabilities.commands.includes('INSTALL_UPDATE'));
    await writeFile(file, JSON.stringify({ ...m, version: to }));
    const c = await s.d.rpc(owner, 'send_command', { p_id: randomUUID(), p_device: device.id, p_type: 'INSTALL_UPDATE', p_job: null, p_payload: {} });
    const d = await until('versione nuova', async () => { const x = await row('devices'); return x.app_version === to && x.capabilities.update?.job?.status === 'done' && x; }, 40000);
    assert.match(d.capabilities.update.job.message, new RegExp(`dalla versione ${from} alla ${to}`)); assert.equal((await row('commands', 'where id = $1', [c.id])).status, 'completed');
    app = await chrome.page('app/index.html'); assert.ok(await app.eval('chrome.storage.local.get(null).then((r) => JSON.stringify(r).includes("Più tardi"))'), 'la coda resta');
    console.log(`      ${d.capabilities.update.job.message}`);
  });
  await step('19 · revocato dal sito: il computer dimentica il segreto', async () => {
    await s.d.rpc(owner, 'revoke_device', { p_device: device.id }); await msg({ type: 'remoteSync' }).catch(() => {});
    await until('dimenticato', () => app.eval('chrome.storage.local.get("duofindRemote").then((r) => !r.duofindRemote.secret)'), 20000);
  });
  assert.deepEqual(chrome.logs, [], 'errori nelle pagine');
  console.log(`\n${passed} prove con l’estensione vera: passate.`);
} catch (e) { console.error(`\nNON passata: ${e.stack}`); if (chrome?.logs.length) console.error(chrome.logs); process.exitCode = 1; } finally {
  await chrome?.close().catch(() => {}); await s.close(); await rm(copy, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {}); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
}
