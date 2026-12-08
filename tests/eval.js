// Valutazione completa di DuoFind su dati sintetici, con la stessa procedura
// che segue l'utente: file -> importazione -> analisi delle foto -> motore.
// Usa database separati ("duofind-eval", "duofind-bench"): i dati dell'app non vengono toccati.

import { buildDataset, ebaySellerHubCsv, universalCsv, vintedJson } from './lib/dataset.js';
import { useDatabase, deleteDatabase } from '../app/js/db/db.js';
import * as repo from '../app/js/db/repo.js';
import { readSourceFile } from '../app/js/import/sources.js';
import { autoMap } from '../app/js/import/fields.js';
import { importRecords } from '../app/js/services/importer.js';
import { runAnalysis } from '../app/js/services/analysis.js';
import { scoreSingle, buildContext } from '../app/js/engine/matcher.js';
import { pairKey } from '../app/js/engine/defaults.js';
import { writeZip } from '../app/js/lib/zip.js';
import { vintedExportZip } from './lib/vinted-export.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x) => (Number.isFinite(x) ? `${(x * 100).toFixed(1)}%` : '–');
const sec = (ms) => `${(ms / 1000).toFixed(1)} s`;
const log = (msg) => { const el = $('#log'); el.textContent += `${new Date().toLocaleTimeString('it-IT')}  ${msg}\n`; el.scrollTop = el.scrollHeight; };

// ---------------------------------------------------------------- Importazione come nell'app

// content: testo (CSV/JSON) oppure Blob (archivio ZIP di Vinted)
async function importText(name, content, platform, files) {
  const f = new File([content], name);
  const src = await readSourceFile(f);
  const t = src.tables[0];
  const mapping = autoMap(t.headers, t.records);
  const t0 = performance.now();
  const all = new Map([...(files || new Map()), ...src.images]);
  const res = await importRecords({ records: t.records, mapping, platform: src.platform || platform, source: 'file', fileName: name, files: all });
  return { ...res, mapping, kind: src.kind || null, ms: performance.now() - t0 };
}

const filesMap = (images) => new Map([...images].map(([k, v]) => [k.toLowerCase(), v]));

// ---------------------------------------------------------------- Metriche

function metrics(matches, ds, thresholds) {
  const T = new Map(ds.truth.map((t) => [pairKey(t.ebay, t.vinted), t]));
  const D = new Set(ds.distractors.map((d) => pairKey(d.ebay, d.vinted)));
  const live = matches.filter((m) => m.status !== 'rejected');
  const at = (min) => {
    const det = live.filter((m) => m.score >= min);
    const tp = det.filter((m) => T.has(m.id));
    const fp = det.filter((m) => !T.has(m.id));
    const byKind = {};
    for (const t of ds.truth) {
      const k = t.kind;
      byKind[k] ||= { total: 0, found: 0 };
      byKind[k].total++;
      if (tp.some((m) => m.id === pairKey(t.ebay, t.vinted))) byKind[k].found++;
    }
    return {
      min, detected: det.length, tp: tp.length, fp: fp.length, fn: T.size - tp.length,
      precision: det.length ? tp.length / det.length : 1, recall: tp.length / T.size,
      distractorsFlagged: fp.filter((m) => D.has(m.id)).length, byKind, fpList: fp,
    };
  };
  return { duplicates: at(thresholds.probable), withReview: at(thresholds.possible), T, D };
}

async function pairDetails(ds, keys) {
  const listings = await repo.getAllListings();
  const byId = new Map(listings.map((l) => [l.id, l]));
  const settings = await repo.loadSettings();
  const ctx = buildContext(listings, settings);
  return keys.map(([a, b]) => {
    const A = byId.get(a); const B = byId.get(b);
    if (!A || !B) return { a, b, missing: true };
    const s = scoreSingle(A, B, ctx);
    return { a, b, ta: A.title, tb: B.title, score: s.score, components: s.components, reasons: s.reasons.map((x) => x.text) };
  });
}

// distribuzione dei punteggi: coppie vere, distrattori, altre coppie proposte
async function distributions(ds, matches) {
  const listings = await repo.getAllListings();
  const byId = new Map(listings.map((l) => [l.id, l]));
  const ctx = buildContext(listings, await repo.loadSettings());
  const sc = (a, b) => (byId.get(a) && byId.get(b) ? scoreSingle(byId.get(a), byId.get(b), ctx).score : null);
  return {
    truth: ds.truth.map((t) => sc(t.ebay, t.vinted)).filter((x) => x !== null),
    distractors: ds.distractors.map((d) => sc(d.ebay, d.vinted)).filter((x) => x !== null),
    otherProposed: matches.filter((m) => !ds.truth.some((t) => pairKey(t.ebay, t.vinted) === m.id)).map((m) => m.score),
  };
}

const bins = (arr) => { const b = new Array(10).fill(0); for (const x of arr) b[Math.min(9, Math.floor(x / 10))]++; return b; };

// ---------------------------------------------------------------- Scenari

async function scenario(name, ds, { ebayFile, vintedFile }) {
  const dbName = `duofind-eval-${name}`;
  await deleteDatabase(dbName);
  useDatabase(dbName);
  const files = filesMap(ds.images);
  log(`[${name}] importazione ${ebayFile.name}…`);
  const iE = await importText(ebayFile.name, ebayFile.content, 'ebay', files);
  log(`[${name}] importazione ${vintedFile.name}…`);
  const iV = await importText(vintedFile.name, vintedFile.content, 'vinted', files);
  log(`[${name}] analisi…`);
  const longTasks = [];
  let obs = null;
  try { obs = new PerformanceObserver((l) => longTasks.push(...l.getEntries().map((e) => e.duration))); obs.observe({ type: 'longtask', buffered: false }); } catch { /* non supportato */ }
  const t0 = performance.now();
  const summary = await runAnalysis({});
  const analysisMs = performance.now() - t0;
  obs?.disconnect();
  const settings = await repo.loadSettings();
  const matches = await repo.getAllMatches();
  const m = metrics(matches, ds, settings.thresholds);
  const missed = ds.truth.filter((t) => !matches.some((x) => x.id === pairKey(t.ebay, t.vinted) && x.status !== 'rejected' && x.score >= settings.thresholds.probable));
  const fnDetails = await pairDetails(ds, missed.map((t) => [t.ebay, t.vinted]));
  const fpDetails = await pairDetails(ds, m.withReview.fpList.map((x) => [x.aId, x.bId]));
  const dist = await distributions(ds, matches);
  return {
    name, import: { ebay: { added: iE.counts.added, errors: iE.counts.errors, photosOk: iE.counts.photosOk, photosFailed: iE.counts.photosFailed, ms: Math.round(iE.ms), mapping: iE.mapping },
      vinted: { added: iV.counts.added, errors: iV.counts.errors, photosOk: iV.counts.photosOk, photosFailed: iV.counts.photosFailed, ms: Math.round(iV.ms), mapping: iV.mapping } },
    analysisMs: Math.round(analysisMs), stats: summary.stats, longTasks: { count: longTasks.length, maxMs: Math.round(Math.max(0, ...longTasks)) },
    duplicates: { ...m.duplicates, fpList: undefined }, withReview: { ...m.withReview, fpList: undefined },
    missed: fnDetails, falsePositives: fpDetails, dist: { truth: bins(dist.truth), distractors: bins(dist.distractors), otherProposed: bins(dist.otherProposed), truthMin: Math.min(...dist.truth), distractorMax: Math.max(...dist.distractors) },
  };
}

function renderScenario(r, title) {
  const row = (lab, x) => `<tr><td>${lab}</td><td class="num">${x.detected}</td><td class="num">${x.tp}</td><td class="num">${x.fp}</td><td class="num">${x.fn}</td><td class="num">${pct(x.precision)}</td><td class="num">${pct(x.recall)}</td><td class="num">${x.distractorsFlagged}</td></tr>`;
  const kinds = Object.entries(r.duplicates.byKind).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.total}</td><td class="num">${v.found}</td><td class="num">${r.withReview.byKind[k].found}</td></tr>`).join('');
  const hist = (lab, b) => `<tr><td>${lab}</td>${b.map((n) => `<td class="num">${n || ''}</td>`).join('')}</tr>`;
  $('#results').insertAdjacentHTML('beforeend', `<section><h2>${esc(title)}</h2>
    <p class="muted">Importazione eBay: ${r.import.ebay.added} annunci, foto ${r.import.ebay.photosOk} ok / ${r.import.ebay.photosFailed} errori, ${sec(r.import.ebay.ms)} ·
      Vinted: ${r.import.vinted.added} annunci, foto ${r.import.vinted.photosOk} ok / ${r.import.vinted.photosFailed} errori, ${sec(r.import.vinted.ms)} ·
      Analisi: ${sec(r.analysisMs)} (coppie possibili ${r.stats.possiblePairs}, valutate ${r.stats.candidates}) · Blocchi dell'interfaccia &gt;50 ms durante l'analisi: ${r.longTasks.count} (max ${r.longTasks.maxMs} ms)</p>
    <table><tr><th>Soglia</th><th class="num">Proposti</th><th class="num">Corretti</th><th class="num">Falsi positivi</th><th class="num">Mancati</th><th class="num">Precisione</th><th class="num">Rilevamento</th><th class="num">Distrattori segnalati</th></tr>
      ${row(`Duplicati (≥ ${r.duplicates.min})`, r.duplicates)}${row(`Duplicati + da verificare (≥ ${r.withReview.min})`, r.withReview)}</table>
    <table><tr><th>Tipo di coppia</th><th class="num">Coppie</th><th class="num">Trovate come duplicati</th><th class="num">Trovate (anche da verificare)</th></tr>${kinds}</table>
    <table><tr><th>Punteggi</th>${Array.from({ length: 10 }, (_, i) => `<th class="num">${i * 10}–${i * 10 + 9}</th>`).join('')}</tr>
      ${hist('Coppie vere', r.dist.truth)}${hist('Distrattori (stesso modello)', r.dist.distractors)}${hist('Altre coppie proposte', r.dist.otherProposed)}</table>
    ${r.missed.length ? `<details><summary>Coppie vere non classificate come duplicati (${r.missed.length})</summary><div class="log">${r.missed.map((x) => `${x.score} · ${esc(x.ta)}  ⇄  ${esc(x.tb)}\n   ${esc(JSON.stringify(x.components))}\n   ${esc((x.reasons || []).join(' | '))}`).join('\n')}</div></details>` : ''}
    ${r.falsePositives.length ? `<details><summary>Coppie proposte che non sono duplicati (${r.falsePositives.length})</summary><div class="log">${r.falsePositives.map((x) => `${x.score} · ${esc(x.ta)}  ⇄  ${esc(x.tb)}\n   ${esc((x.reasons || []).join(' | '))}`).join('\n')}</div></details>` : ''}
  </section>`);
}

let lastDataset = null;
async function getDataset(opts = {}) {
  const key = JSON.stringify(opts);
  if (lastDataset && lastDataset.key === key) return lastDataset.ds;
  const t0 = performance.now();
  const ds = await buildDataset({ ...opts, onProgress: (p) => { $('#status').textContent = p.label; } });
  log(`Dataset generato in ${sec(performance.now() - t0)}: ${ds.ebay.length} eBay, ${ds.vinted.length} Vinted, ${ds.truth.length} coppie vere, ${ds.distractors.length} distrattori, ${ds.images.size} foto`);
  lastDataset = { key, ds };
  return ds;
}

export async function runEvaluation({ seed = 2026 } = {}) {
  const out = { seed, at: new Date().toISOString(), userAgent: navigator.userAgent, scenarios: [] };
  const ds = await getDataset({ seed });
  showSample(ds);
  // Vinted come archivio dei dati personali (stessa struttura dell'archivio reale).
  const vintedZip = await vintedExportZip(ds.vinted, ds.images);
  const full = await scenario('completo', ds, {
    ebayFile: { name: 'ebay-annunci-con-foto.csv', content: universalCsv(ds.ebay) },
    vintedFile: { name: 'vinted-archivio-dati.zip', content: vintedZip },
  });
  renderScenario(full, 'Scenario A — eBay (CSV con foto) e Vinted (archivio dati ZIP)');
  out.scenarios.push(full);
  const hub = await scenario('sellerhub', ds, {
    ebayFile: { name: 'ebay-seller-hub-attive.csv', content: ebaySellerHubCsv(ds.ebay) },
    vintedFile: { name: 'vinted-archivio-dati.zip', content: vintedZip },
  });
  renderScenario(hub, 'Scenario B — eBay solo dal report Seller Hub (senza foto né descrizioni)');
  out.scenarios.push(hub);
  const noPhotos = (rows) => rows.map((x) => ({ ...x, photos: [] }));
  // Senza foto l'archivio Vinted non contiene gli ID: qui si usa il JSON universale.
  const text = await scenario('senzafoto', ds, {
    ebayFile: { name: 'ebay-senza-foto.csv', content: universalCsv(noPhotos(ds.ebay)) },
    vintedFile: { name: 'vinted-senza-foto.json', content: vintedJson(noPhotos(ds.vinted)) },
  });
  renderScenario(text, 'Scenario C — entrambe le piattaforme senza foto (titoli e descrizioni)');
  out.scenarios.push(text);
  out.checks = acceptance(out.scenarios);
  renderChecks(out.checks);
  window.__EVAL__ = out;
  const failed = out.checks.filter((c) => !c.ok).length;
  document.title = `${failed ? 'FAIL' : 'PASS'} ${out.checks.length - failed}/${out.checks.length}`;
  return out;
}

// Criteri minimi di accettazione (usati anche da tools/run-tests.ps1 -Eval).
// Senza foto il motore non può distinguere due copie dello stesso modello, quindi
// in quei casi le coppie devono finire "da verificare", mai tra i duplicati certi.
function acceptance(scenarios) {
  const by = Object.fromEntries(scenarios.map((s) => [s.name, s]));
  const A = by.completo; const B = by.sellerhub; const C = by.senzafoto;
  const c = (label, value, ok) => ({ label, value, ok });
  return [
    c('A · foto importate senza errori', `${A.import.ebay.photosFailed + A.import.vinted.photosFailed} errori`, A.import.ebay.photosFailed + A.import.vinted.photosFailed === 0),
    c('A · precisione dei duplicati ≥ 95%', pct(A.duplicates.precision), A.duplicates.precision >= 0.95),
    c('A · rilevamento come duplicati ≥ 80%', pct(A.duplicates.recall), A.duplicates.recall >= 0.8),
    c('A · rilevamento con "da verificare" ≥ 95%', pct(A.withReview.recall), A.withReview.recall >= 0.95),
    c('A · nessun distrattore (stesso modello) tra i duplicati', String(A.duplicates.distractorsFlagged), A.duplicates.distractorsFlagged === 0),
    c('B · senza foto eBay nessun falso duplicato', `${B.duplicates.fp} falsi positivi`, B.duplicates.fp === 0),
    c('B · rilevamento con "da verificare" ≥ 80%', pct(B.withReview.recall), B.withReview.recall >= 0.8),
    c('C · senza foto nessun falso duplicato', `${C.duplicates.fp} falsi positivi`, C.duplicates.fp === 0),
    c('C · rilevamento con "da verificare" ≥ 90%', pct(C.withReview.recall), C.withReview.recall >= 0.9),
  ];
}

function renderChecks(checks) {
  $('#results').insertAdjacentHTML('afterbegin', `<section><h2>Criteri di accettazione</h2><table>
    ${checks.map((x) => `<tr><td>${x.ok ? '✓' : '✗'}</td><td>${esc(x.label)}</td><td class="num">${esc(x.value)}</td></tr>`).join('')}</table></section>`);
}

// ---------------------------------------------------------------- Prestazioni su archivi grandi

export async function runBenchmark(sizes = [500, 1000, 5000]) {
  const results = [];
  for (const N of sizes) {
    const q = Math.round(N / 4);
    const photosPer = N >= 3000 ? 1 : 2;
    log(`[${N}] generazione di ${N} annunci (${photosPer} foto ciascuno, 256 px)…`);
    const t0 = performance.now();
    const ds = await buildDataset({ seed: 7000 + N, shared: q, ebayOnly: q, vintedOnly: q, distractors: Math.round(q / 5), reshot: Math.round(q / 8), noDesc: Math.round(q / 10), photoSize: 256, photosPer, onProgress: (p) => { $('#status').textContent = `[${N}] ${p.label}`; } });
    const genMs = performance.now() - t0;
    const dbName = `duofind-bench-${N}`;
    await deleteDatabase(dbName);
    useDatabase(dbName);
    const files = filesMap(ds.images);
    const t1 = performance.now();
    await importText('ebay.csv', universalCsv(ds.ebay), 'ebay', files);
    await importText('vinted.json', vintedJson(ds.vinted), 'vinted', files);
    const importMs = performance.now() - t1;
    const longTasks = [];
    let obs = null;
    try { obs = new PerformanceObserver((l) => longTasks.push(...l.getEntries().map((e) => e.duration))); obs.observe({ type: 'longtask', buffered: false }); } catch { /* */ }
    // misura la reattività: un timer da 50 ms deve continuare a scattare durante l'analisi
    let maxGap = 0; let last = performance.now();
    const timer = setInterval(() => { const n = performance.now(); maxGap = Math.max(maxGap, n - last - 50); last = n; }, 50);
    const t2 = performance.now();
    const summary = await runAnalysis({});
    const analysisMs = performance.now() - t2;
    clearInterval(timer); obs?.disconnect();
    const settings = await repo.loadSettings();
    const m = metrics(await repo.getAllMatches(), ds, settings.thresholds);
    const r = {
      listings: ds.ebay.length + ds.vinted.length, photos: ds.images.size, genMs: Math.round(genMs), importAndHashMs: Math.round(importMs),
      analysisMs: Math.round(analysisMs), timings: summary.stats.timings, possiblePairs: summary.stats.possiblePairs, candidates: summary.stats.candidates,
      precision: m.duplicates.precision, recall: m.duplicates.recall, recallWithReview: m.withReview.recall, fp: m.duplicates.fp,
      longTasks: longTasks.length, longTaskMax: Math.round(Math.max(0, ...longTasks)), maxTimerDelayMs: Math.round(maxGap),
      memoryMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null,
    };
    results.push(r);
    log(`[${N}] import+foto ${sec(r.importAndHashMs)}, analisi ${sec(r.analysisMs)}, precisione ${pct(r.precision)}, rilevamento ${pct(r.recall)}`);
    renderBench(results);
    ds.images.clear();
    await deleteDatabase(dbName);
  }
  window.__BENCH__ = results;
  return results;
}

function renderBench(rows) {
  $('#bench').innerHTML = `<h2>Prestazioni su archivi grandi</h2>
  <table><tr><th class="num">Annunci</th><th class="num">Foto</th><th class="num">Import + analisi foto</th><th class="num">Confronto (motore)</th><th class="num">Coppie possibili</th><th class="num">Coppie valutate</th><th class="num">Precisione</th><th class="num">Rilevamento</th><th class="num">Ritardo max interfaccia</th><th class="num">Memoria JS</th></tr>
  ${rows.map((r) => `<tr><td class="num">${r.listings}</td><td class="num">${r.photos}</td><td class="num">${sec(r.importAndHashMs)}</td><td class="num">${sec(r.analysisMs)}</td><td class="num">${r.possiblePairs.toLocaleString('it-IT')}</td><td class="num">${r.candidates.toLocaleString('it-IT')}</td><td class="num">${pct(r.precision)}</td><td class="num">${pct(r.recall)}</td><td class="num">${r.maxTimerDelayMs} ms</td><td class="num">${r.memoryMB ?? '–'} MB</td></tr>`).join('')}</table>`;
}

// ---------------------------------------------------------------- Dataset da scaricare

export async function datasetZip({ seed = 2026 } = {}) {
  const ds = await getDataset({ seed });
  const enc = new TextEncoder();
  const files = [
    { name: 'ebay-seller-hub-attive.csv', data: ebaySellerHubCsv(ds.ebay) },
    { name: 'ebay-annunci-con-foto.csv', data: universalCsv(ds.ebay) },
    { name: 'vinted-archivio-dati.zip', data: new Uint8Array(await (await vintedExportZip(ds.vinted, ds.images)).arrayBuffer()) },
    { name: 'vinted-annunci.json', data: vintedJson(ds.vinted) },
    { name: 'tutti-gli-annunci.csv', data: universalCsv([...ds.ebay, ...ds.vinted]) },
    { name: 'verita.json', data: JSON.stringify({ seed: ds.seed, note: 'Coppie vere (stesso oggetto su eBay e Vinted) e distrattori (stesso modello, oggetto diverso). Dati inventati.', pairs: ds.truth, distractors: ds.distractors }, null, 2) },
  ];
  for (const [name, blob] of ds.images) files.push({ name: `foto/${name}`, data: new Uint8Array(await blob.arrayBuffer()) });
  void enc;
  return writeZip(files);
}

function showSample(ds) {
  const t = ds.truth.slice(0, 4).concat(ds.truth.filter((x) => x.kind === 'foto-nuove').slice(0, 2));
  const e = new Map(ds.ebay.map((x) => [`ebay:${x.id}`, x]));
  const v = new Map(ds.vinted.map((x) => [`vinted:${x.id}`, x]));
  const url = (n) => URL.createObjectURL(ds.images.get(n));
  $('#sample').innerHTML = `<h2>Esempi di coppie vere</h2>${t.map((p) => {
    const a = e.get(p.ebay); const b = v.get(p.vinted);
    return `<div class="card" style="margin-bottom:8px"><div class="thumbs">${a.photos.map((n) => `<img src="${url(n)}" alt="">`).join('')} ⇄ ${b.photos.map((n) => `<img src="${url(n)}" alt="">`).join('')}</div>
      <div><b style="font-size:14px">${esc(a.title)}</b> — ${a.price.toFixed(2)} €</div><div><b style="font-size:14px">${esc(b.title)}</b> — ${b.price.toFixed(2)} € <span class="muted">(${esc(p.kind)})</span></div></div>`;
  }).join('')}`;
}

// ---------------------------------------------------------------- Pagina

const busy = async (fn) => {
  document.querySelectorAll('button').forEach((b) => { b.disabled = true; });
  try { await fn(); $('#status').textContent = 'Completato'; } catch (e) { console.error(e); log(`ERRORE: ${e.message}`); $('#status').textContent = `Errore: ${e.message}`; } finally {
    document.querySelectorAll('button').forEach((b) => { b.disabled = false; });
  }
};

$('#run-eval').addEventListener('click', () => busy(() => runEvaluation({ seed: Number($('#seed').value) || 2026 })));
$('#run-bench').addEventListener('click', () => busy(() => runBenchmark($('#sizes').value.split(/[ ,;]+/).map(Number).filter((n) => n >= 20))));
$('#download').addEventListener('click', () => busy(async () => {
  const blob = await datasetZip({ seed: Number($('#seed').value) || 2026 });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'duofind-dataset-sintetico.zip'; a.click();
}));
window.DuoFindEval = { runEvaluation, runBenchmark, datasetZip };
const auto = new URLSearchParams(location.search).get('run');
if (auto === 'eval') busy(() => runEvaluation());
if (auto === 'bench') busy(() => runBenchmark());
