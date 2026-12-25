// Un Chrome vero, a parte (profilo temporaneo, senza finestra), con dentro una
// copia dell'estensione. La rete è chiusa tranne localhost.
import { spawn } from 'node:child_process';
import { cp, mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');
export const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && existsSync(p));
export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
export const until = async (what, fn, ms = 12000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(250); } throw new Error(`${what}: non è successo in ${ms / 1000} s${last ? ` (${last.message})` : ''}`); };

/** Copia dell'estensione: le prove possono cambiarne i file. */
export async function copyExtension() {
  const copy = await mkdtemp(join(tmpdir(), 'duofind-e2e-copia-'));
  for (const f of ['app', 'extension', 'cronobridge', 'manifest.json', 'update.json']) await cp(join(ROOT, f), join(copy, f), { recursive: true });
  return copy;
}

/** @param {{copy: string, hosts?: string, args?: string[]}} p hosts: regole di rete in più (MAP …) */
export async function openChrome(profile, { copy, hosts = '', args = [] }) {
  const child = spawn(CHROME, [...(process.env.HEADED ? ['--window-size=700,500'] : ['--headless=new']), '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', `--host-resolver-rules=${hosts}MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1`, ...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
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
    /** «Consenti modalità in incognito», come dalle impostazioni dell'estensione. */
    async allowIncognito() {
      const { targetId } = await send('Target.createTarget', { url: 'chrome://extensions' }); const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await until('incognito', async () => (await send('Runtime.evaluate', { expression: `chrome.developerPrivate.updateExtensionConfiguration({ extensionId: '${id}', incognitoAccess: true }).then(() => true)`, awaitPromise: true, returnByValue: true }, sessionId)).result.value === true);
      await send('Target.closeTarget', { targetId });
    },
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
    /** Come se il computer si spegnesse: nessun saluto alle pagine aperte. */
    kill: () => new Promise((r) => { child.once('exit', () => { setTimeout(r, 1500); }); child.kill('SIGKILL'); }),
    async close() { const gone = new Promise((r) => { child.once('exit', r); }); send('Browser.close').catch(() => {}); if (await Promise.race([gone.then(() => 0), sleep(5000).then(() => 1)])) child.kill(); await sleep(500); },
  };
}
