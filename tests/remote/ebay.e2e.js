/*
  Il lettore di eBay nell'estensione VERA, in un Chrome a parte, contro un eBay
  finto su questo computer (ebay-mock.js). Il sito vero non viene contattato.

    npm run e2e:ebay
*/
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { CHROME, copyExtension, openChrome, sleep, until } from './chrome.js';
import { startEbay } from './ebay-mock.js';

const span = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
let passed = 0;
const step = async (name, fn) => { const t = Date.now(); await fn(); passed++; console.log(`  ok  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`); };

if (!CHROME) { console.log('Chrome non trovato: prova non eseguita.'); process.exit(2); }
// Il 40 compare a cavallo fra due pagine: il 41 è stato saltato.
const ebay = await startEbay({ pages: [span(1, 40), [40, ...span(42, 80)], span(81, 100)] });
if (!ebay) { console.log('openssl non trovato: prova non eseguita.'); process.exit(2); }
const profile = await mkdtemp(join(tmpdir(), 'duofind-ebay-'));
const copy = await copyExtension();
// Solo qui la pausa minima è più corta, per non aspettare minuti.
const file = join(copy, 'extension/reader/pace.js');
const source = await readFile(file, 'utf8'); assert.ok(source.includes('MIN_GAP_MS = 5000'));
await writeFile(file, source.replace('MIN_GAP_MS = 5000', 'MIN_GAP_MS = 700'));
let chrome;
try {
  chrome = await openChrome(profile, { copy, hosts: ebay.hosts, args: ['--ignore-certificate-errors'] });
  let app = await chrome.page('app/index.html');
  const msg = (m) => app.eval(`chrome.runtime.sendMessage(${JSON.stringify(m)})`);
  const reply = async (m) => { const r = await msg(m); assert.ok(r, 'nessuna risposta'); return r; };
  const list = (page) => reply({ type: 'sellerPage', user: 'venditore_finto', domain: 'ebay.it', page });
  const pages = () => ebay.log.filter((x) => x.what !== 'foto');
  const db = (code) => app.eval(`import('/app/js/db/repo.js').then(async (repo) => { ${code} })`);

  await step('elenco: una pagina dopo l’altra, nella stessa scheda', async () => {
    const a = await list(1); assert.equal(a.status, 200, JSON.stringify(a).slice(0, 400)); assert.equal(a.list.items.length, 40); assert.equal(a.list.total, 99); assert.ok(!a.html, 'solo i dati, non la pagina');
    const b = await list(2); assert.equal(b.list.items[1].externalId, ebay.id(42)); assert.ok(b.list.hasNext);
    const c = await list(3); assert.equal(c.list.items.length, 20); assert.ok(!c.list.hasNext);
    assert.deepEqual(pages().map((x) => x.what), ['elenco 1', 'elenco 2', 'elenco 3']);
    assert.equal(a.list.items[2].more.length, Number(a.list.items[2].externalId) % 4, 'le altre foto, con una sola richiesta per pagina');
    assert.equal(ebay.log.filter((x) => x.what === 'foto').length, 3);
  });
  await step('le due interfacce dicono che eBay si legge senza account', async () => {
    for (const q of ['', '?ui=legacy']) {
      const p = await chrome.page(`app/index.html${q}`); await sleep(1500);
      await until('finestra dei profili', () => p.eval(`(() => { if (document.querySelector('.modal [data-outside] [data-incognito], dialog [data-outside] [data-incognito]')) return true; document.querySelector('[data-profiles], #edit-profiles')?.click(); return false; })()`)).catch(() => {});
      const text = await p.eval(`document.querySelector('[data-outside]')?.textContent || ''`);
      if (process.env.SHOTS) await p.shot(join(process.env.SHOTS, `profili${q ? '-legacy' : ''}.png`));
      assert.match(text, /mai con il tuo account/, q || 'moderna'); await p.close();
      const set = await chrome.page(`app/index.html${q}#/impostazioni?tab=sync`); await until('impostazioni', () => set.eval('!!document.querySelector("#sc-ebay")'));
      assert.equal(await set.eval('document.querySelector("#sc-ebay").value'), '8'); assert.equal(await set.eval('!!document.querySelector("#sc-tabs")'), false); await set.close();
    }
  });
  await step('negozio e singolo annuncio, con descrizione e tutte le foto', async () => {
    const s = await reply({ type: 'sellerPage', store: 'negoziofinto', domain: 'ebay.it' }); assert.match(s.html, /_ssn=venditore_finto/);
    const i = await reply({ type: 'checkListing', platform: 'ebay', externalId: ebay.id(7), wantDescription: true });
    assert.equal(i.state, 'active', JSON.stringify(i).slice(0, 300)); assert.equal(i.data.images.length, 6); assert.match(i.data.description, /Descrizione inventata/);
  });
  await step('Chrome ucciso a metà lettura: resta tutto e riparte da lì', async () => {
    const setup = `const s = await repo.loadSettings(); s.profiles = { ebay: 'venditore_finto', vinted: '', skip: { ebay: false, vinted: true } }; s.statusCheck.delaySec.ebay = 1; s.photos.archive = false; await repo.saveSettings(s);`;
    await db(setup); ebay.log.length = 0;
    await reply({ type: 'bgRunNow', manual: true });
    await until('seconda pagina in archivio', async () => (await db('return repo.countListings("ebay")')) >= 79, 30000);
    await chrome.kill();
    const seen = pages().map((x) => x.what); assert.ok(!seen.includes('elenco 1', 1), seen.join());
    chrome = await openChrome(profile, { copy, hosts: ebay.hosts, args: ['--ignore-certificate-errors'] }); app = await chrome.page('app/index.html');
    assert.ok((await db('return repo.countListings("ebay")')) >= 79, 'gli annunci letti ci sono ancora');
    assert.ok((await db('return (await repo.getMeta("lastUpdate")).unfinished')), 'DuoFind sa che il giro non è finito');
    ebay.log.length = 0;
    await reply({ type: 'bgRunNow', manual: true });
    await until('finito', async () => (await db('return (await repo.getMeta("lastCompleteRead"))?.ebay')), 40000);
    assert.equal(pages()[0].what, 'elenco 2', 'riparte dalla pagina a cui era arrivato');
    await until('giro finito', async () => !(await msg({ type: 'bgState' })).running, 40000);
    await db('await repo.clearAll();'); await app.eval('chrome.storage.local.remove("duofindPace")');
  });
  await step('aggiornamento intero da DuoFind: trova anche l’annuncio saltato', async () => {
    await reply({ type: 'closeChecker' });
    await db(`const s = await repo.loadSettings(); s.profiles = { ebay: 'venditore_finto', vinted: '', skip: { ebay: false, vinted: true } }; s.statusCheck.delaySec.ebay = 1; s.photos.archive = false; await repo.saveSettings(s);`);
    ebay.log.length = 0; ebay.peak = 0;
    // Alla rilettura di pagina 1 il 41 è al suo posto.
    const first = ebay.pages[0]; const timer = setInterval(() => { if (pages().some((x) => x.what === 'elenco 3')) ebay.pages[0] = [...first.slice(0, 39), 41]; }, 50);
    await reply({ type: 'bgRunNow', manual: true });
    await until('finito', async () => (await db('return (await repo.getMeta("lastUpdate"))?.at')), 60000); clearInterval(timer);
    const r = await db('return { n: await repo.countListings("ebay"), sync: await repo.getMeta("lastProfileSync"), whole: await repo.getMeta("lastCompleteRead"), l: await repo.getListing("ebay:' + ebay.id(3) + '") }');
    assert.equal(r.n, 100, JSON.stringify(r.sync)); assert.ok(r.sync.platforms.ebay.complete); assert.ok(r.whole.ebay); assert.deepEqual(r.sync.stops, {});
    assert.equal(r.l.photos.length, 1 + Number(ebay.id(3)) % 4);
    assert.deepEqual(pages().map((x) => x.what), ['elenco 1', 'elenco 2', 'elenco 3', 'elenco 1'], 'quattro pagine in tutto, nessun annuncio aperto');
    assert.equal(ebay.peak, 1, 'mai due pagine insieme');
    await until('finestra chiusa', async () => (await app.eval('chrome.windows.getAll().then((w) => w.length)')) <= 1, 8000).catch(() => {});
  });
  const idle = () => until('giro finito', async () => !(await msg({ type: 'bgState' })).running, 40000);
  await step('subito dopo, «Aggiorna» guarda solo le novità', async () => {
    ebay.log.length = 0; ebay.pages[0] = [201, ...ebay.pages[0].slice(0, 39)];
    await idle();
    const before = await db('return (await repo.getMeta("lastUpdate")).at');
    await reply({ type: 'bgRunNow', manual: true });
    await until('finito', async () => (await db('return (await repo.getMeta("lastUpdate")).at')) !== before, 40000);
    assert.deepEqual(pages().map((x) => x.what), ['elenco 1']);
    assert.equal(await db('return repo.countListings("ebay")'), 101);
  });
  await step('rifiuto: si ferma, non insiste e lo ricorda anche dopo il riavvio', async () => {
    await idle();
    ebay.mode = 'refuse'; ebay.log.length = 0;
    const r = await list(1); assert.equal(r.status, 429); assert.ok(r.resting && r.retryAfterMs > 29 * 60e3, JSON.stringify(r).slice(0, 300));
    const n = pages().length; assert.ok(n <= 1, `pagine chieste: ${n}`);
    ebay.mode = 'ok';
    assert.ok((await list(1)).resting); assert.equal(pages().length, n, 'nessuna altra richiesta');
    await chrome.close(); chrome = await openChrome(profile, { copy, hosts: ebay.hosts, args: ['--ignore-certificate-errors'] }); app = await chrome.page('app/index.html'); await sleep(500);
    assert.ok((await list(1)).resting); assert.equal(pages().length, n);
    await app.eval('chrome.storage.local.remove("duofindPace")');
  });
  await step('verifica anti-robot: restituita com’è, senza toccarla', async () => {
    ebay.mode = 'challenge'; ebay.log.length = 0;
    const r = await list(1); assert.match(r.html, /Pardon Our Interruption/); assert.ok(!r.list && !r.resting); assert.equal(pages().length, 1); ebay.mode = 'ok';
  });
  await step('con l’account aperto non legge; con il permesso per l’incognito legge da fuori', async () => {
    const { targetId } = await chrome.send('Target.createTarget', { url: 'https://www.ebay.it/accedi' }); await sleep(1500); await chrome.send('Target.closeTarget', { targetId });
    ebay.log.length = 0;
    const r = await list(1); assert.ok(r.account && !r.list && !r.html, JSON.stringify(r).slice(0, 300)); assert.ok(pages().every((x) => x.signed));
    const i = await reply({ type: 'checkListing', platform: 'ebay', externalId: ebay.id(7) }); assert.ok(i.account && i.state === 'blocked');
    await chrome.allowIncognito(); await sleep(1500);
    app = await chrome.page('app/index.html'); ebay.log.length = 0;
    assert.ok(await app.eval('chrome.extension.isAllowedIncognitoAccess()'));
    const out = await list(1); assert.equal(out.list?.items.length, 40, JSON.stringify(out).slice(0, 300));
    assert.ok(pages().length && pages().every((x) => !x.signed), 'nessuna richiesta porta l’accesso');
    const b = await list(2); assert.ok(b.list.items.length); assert.ok(ebay.log.every((x) => !x.signed));
  });
  assert.deepEqual(chrome.logs, []);
  console.log(`\nPASS ${passed}/9`);
} catch (e) { console.error(`\nFAIL dopo ${passed} passaggi:`, e, '\n', ebay.log.slice(-8), chrome?.logs); process.exitCode = 1; } finally {
  await chrome?.close().catch(() => {}); await ebay.close();
  for (const d of [copy, profile]) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }).catch(() => {});
}
