// Stato delle letture raccontato al telefono: chi lo scrive (DuoFind), chi lo
// conserva (service worker) e le righe dei profili. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { ebaySellerPage } from '../lib/listing-pages.js';
import { readingReport, REPORT_EVERY_MS } from '../../app/js/services/reading-report.js';
import { cleanReading, createReading, readingFacts } from '../../extension/remote/reading.js';
import { syncProfiles } from '../../app/js/services/profile-sync.js';
import { deleteDatabase, useDatabase } from '../../app/js/db/db.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';

describe('Stato delle letture', (it) => {
  it('manda subito il passo nuovo, i numeri ogni tanto, e chiude una volta sola', async () => {
    const sent = []; let now = 1000;
    const r = readingReport({ kind: 'update', manual: true, now: () => now, send: async (type, p) => { sent.push([type, p]); } });
    r.update({ step: 'profili', phase: 'a', profiles: [{ site: 'ebay', name: 'x', state: 'reading' }] });
    r.update({ step: 'profili', phase: 'b' }); assert.equal(sent.length, 1, 'troppo presto');
    now += REPORT_EVERY_MS; r.update({ step: 'profili', phase: 'c' }); assert.equal(sent.length, 2);
    r.update({ step: 'pagine', phase: { ebay: 'eBay 1/3', vinted: '' }, done: 1, total: 3 }); assert.equal(sent.length, 3, 'passo nuovo: subito');
    const last = sent[2][1].reading;
    assert.equal(last.phase, 'eBay 1/3'); assert.equal(last.profiles.length, 1, 'i profili restano');
    await r.end(); await r.end(); r.update({ step: 'foto' });
    assert.equal(sent.length, 4); assert.deepEqual(sent[3], ['readingEnd', { id: last.id }]);
    const broken = readingReport({ kind: 'full', send: async () => { throw new Error('chiusa'); } });
    broken.update({ step: 'profili' }); await broken.end(); // non ferma mai la lettura
  });

  it('al telefono vanno solo numeri, nomi dei profili e frasi di stato', () => {
    const c = cleanReading({ id: 'a', kind: 'strano', step: 'boh', phase: 'x'.repeat(900), listings: [{ title: 'segreto' }], profiles: [{ site: 'ebay', name: 'negozio', state: 'reading', found: 3.4, total: null, url: 'https://…' }] });
    assert.ok(!/segreto|https/.test(JSON.stringify(c))); assert.equal(c.kind, 'update'); assert.equal(c.phase.length, 200);
    assert.deepEqual(c.profiles, [{ site: 'ebay', name: 'negozio', state: 'reading', found: 3, total: null }]);
  });

  it('tiene l’ultima situazione; se la pagina che legge si chiude, sparisce', async () => {
    const data = {}; let open = true; let asked = 0; let now = 0;
    const store = { get: async (k) => ({ [k]: data[k] }), set: async (v) => Object.assign(data, v), remove: async (k) => { delete data[k]; } };
    const r = createReading({ store, alive: async () => open, facts: async () => { asked++; return { read_at: 'ieri' }; }, changed: () => {}, now: () => now });
    await r.progress({ id: '1', step: 'profili' }, 'doc'); const start = (await r.view()).now.started_at;
    now = 5000; await r.progress({ id: '1', step: 'pagine' }, 'doc');
    const v = await r.view(); assert.equal(v.now.step, 'pagine'); assert.equal(v.now.started_at, start); assert.equal(v.read_at, 'ieri'); assert.equal(asked, 1, 'l’archivio non si rilegge ogni volta');
    await r.end('altro'); assert.ok((await r.view()).now, 'la fine di un’altra lettura non conta');
    open = false; assert.equal((await r.view()).now, null); assert.deepEqual(data, {});
  });

  it('prossima lettura: anche la ripresa di eBay a metà', () => {
    const profiles = [{ site: 'ebay', name: 'n', label: 'n (ebay.it)' }];
    const lastSync = { at: '2026-12-20T10:00:00.000Z', platforms: { ebay: { profiles: [{ label: 'n (ebay.it)', found: 4, total: 10, complete: false, error: 'eBay non concede altre pagine' }] } } };
    const base = { profiles, lastSync, lastUpdate: { at: '2026-12-20T10:00:00.000Z' }, everyHours: 24 };
    assert.equal(readingFacts(base).next_at, '2026-12-21T10:00:00.000Z');
    const f = readingFacts({ ...base, lastUpdate: { ...base.lastUpdate, resumeAt: '2026-12-20T10:30:00.000Z' } });
    assert.equal(f.next_at, '2026-12-20T10:30:00.000Z'); assert.equal(f.profiles[0].state, 'partial'); assert.ok(/non concede/.test(f.profiles[0].error));
    assert.equal(readingFacts({ ...base, auto: false }).next_at, null);
  });

  it('la lettura dei profili dice a che punto è ognuno', async () => {
    await deleteDatabase('duofind-test-reading'); useDatabase('duofind-test-reading');
    const seen = [];
    const request = async (type, p) => ({ status: 200, finalUrl: '', html: ebaySellerPage([{ id: String(300000000000 + p.page), title: 'Libro' }], { seller: p.user, total: 2, next: p.page < 2 }) });
    await syncProfiles({ settings: mergeSettings({ profiles: { ebay: 'primo_finto\nsecondo_finto', skip: { vinted: true } } }), request, sleep: async () => {}, onProgress: (x) => seen.push(x.profiles) });
    assert.deepEqual(seen[0].map((r) => r.state), ['reading', 'waiting']);
    assert.ok(seen.some((r) => r[0].found === 1 && r[0].total === 2));
    assert.deepEqual(seen.at(-1).map((r) => [r.name, r.state, r.found]), [['primo_finto', 'done', 2], ['secondo_finto', 'done', 2]]);
  });
});
