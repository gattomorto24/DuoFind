// Mini framework di test per il browser (nessuna dipendenza).
// I risultati finiscono nella pagina e in window.__DUOFIND_TESTS__ (letti
// anche dallo script tools/run-tests.ps1 tramite il titolo della pagina).

const suites = [];
// `split`: i test della suite non dipendono l'uno dall'altro e si possono
// dividere fra più pagine (?parte=2/6). Le altre suite restano intere, nella prima.
export function describe(name, fn, { split = false } = {}) { suites.push({ name, fn, split }); }

export class AssertionError extends Error {}
const fmt = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };
const fail = (msg) => { throw new AssertionError(msg); };

export const assert = {
  ok(v, msg = 'atteso valore vero') { if (!v) fail(msg); },
  equal(a, b, msg) { if (a !== b) fail(msg || `atteso ${fmt(b)}, ottenuto ${fmt(a)}`); },
  notEqual(a, b, msg) { if (a === b) fail(msg || `atteso diverso da ${fmt(b)}`); },
  deepEqual(a, b, msg) { if (fmt(a) !== fmt(b)) fail(msg || `atteso ${fmt(b)}, ottenuto ${fmt(a)}`); },
  close(a, b, eps = 1e-6, msg) { if (!(Math.abs(a - b) <= eps)) fail(msg || `atteso ${b} ± ${eps}, ottenuto ${a}`); },
  atLeast(a, b, msg) { if (!(a >= b)) fail(msg || `atteso ≥ ${b}, ottenuto ${a}`); },
  atMost(a, b, msg) { if (!(a <= b)) fail(msg || `atteso ≤ ${b}, ottenuto ${a}`); },
  includes(arr, v, msg) { if (!arr || !arr.includes(v)) fail(msg || `${fmt(arr)} non contiene ${fmt(v)}`); },
  throws(fn, re, msg) {
    try { fn(); } catch (e) { if (re && !re.test(e.message)) fail(msg || `errore inatteso: ${e.message}`); return; }
    fail(msg || 'attesa un\'eccezione');
  },
  async rejects(p, re, msg) {
    try { await p; } catch (e) { if (re && !re.test(e.message)) fail(msg || `errore inatteso: ${e.message}`); return; }
    fail(msg || 'atteso un errore');
  },
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function run(root, { filter = '' } = {}) {
  const testFilter = new URLSearchParams(location.search).get('test') || '';
  const [part, parts] = (new URLSearchParams(location.search).get('parte') || '1/1').split('/').map(Number);
  const results = { passed: 0, failed: 0, total: 0, failures: [], suites: [], ms: 0 };
  const t0 = performance.now();
  root.innerHTML = '';
  document.title = 'Test in corso…';
  for (const s of suites) {
    if (filter && !s.name.toLowerCase().includes(filter.toLowerCase())) continue;
    if (!s.split && part !== 1) continue;
    const tests = [];
    const it = (name, fn) => tests.push({ name, fn });
    const sec = document.createElement('section');
    sec.innerHTML = `<h2>${esc(s.name)}</h2><ul></ul>`;
    root.append(sec);
    const ul = sec.querySelector('ul');
    const sr = { name: s.name, passed: 0, failed: 0 };
    try { await s.fn(it); } catch (e) { tests.push({ name: '(preparazione)', fn: () => { throw e; } }); }
    for (const [index, t] of tests.entries()) {
      if (s.split && index % parts !== part - 1) continue;
      if (testFilter && !t.name.toLowerCase().includes(testFilter.toLowerCase())) continue;
      const ts = performance.now();
      const li = document.createElement('li');
      try {
        await t.fn();
        results.passed++; sr.passed++;
        li.className = 'pass';
        li.innerHTML = `<span class="mark">✓</span> ${esc(t.name)} <small>${Math.round(performance.now() - ts)} ms</small>`;
      } catch (e) {
        results.failed++; sr.failed++;
        results.failures.push({ suite: s.name, test: t.name, message: e.message });
        li.className = 'fail';
        li.innerHTML = `<span class="mark">✗</span> ${esc(t.name)}<pre>${esc(e.message)}${e instanceof AssertionError ? '' : `\n${esc(e.stack || '')}`}</pre>`;
        console.error(`[${s.name}] ${t.name}:`, e);
      }
      results.total++;
      ul.append(li);
    }
    results.suites.push(sr);
  }
  results.ms = Math.round(performance.now() - t0);
  window.__DUOFIND_TESTS__ = results;
  document.title = `${results.failed ? 'FAIL' : 'PASS'} ${results.passed}/${results.total}`;
  return results;
}
