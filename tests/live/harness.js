// Prove dal vivo del pilota automatico sul vero modulo di Vinted, senza
// installare l'estensione: si incolla nella console della pagina
// https://www.vinted.it/items/new (con tools/live-server.py acceso)
//
//   await import('http://127.0.0.1:8766/tests/live/harness.js')
//
// oppure lo carica uno strumento di prova. Carica gli stessi file che
// l'estensione mette nella pagina, con un «chrome» finto: la coda sta in
// memoria e le foto si disegnano qui. Usare solo «check» (Prova): con
// «publish» premerebbe davvero «Carica».
const BASE = 'http://127.0.0.1:8766/';
const FILES = [
  'cronobridge/category-rules.js',
  'cronobridge/vinted-catalog.js',
  'cronobridge/vocabolario/moda.js',
  'cronobridge/vocabolario/casa.js',
  'cronobridge/vocabolario/elettronica.js',
  'cronobridge/vocabolario/hobby.js',
  'cronobridge/vocabolario/sport.js',
  'cronobridge/vocabolario/bambini.js',
  'cronobridge/duo-ai-categorie.js',
  'cronobridge/archive-db.js',
  'cronobridge/archive-sync.js',
  'cronobridge/content.js',
  'cronobridge/autopilot-core.js',
  'cronobridge/autopilot.js',
];

const live = window.__live || (window.__live = { log: [], store: {}, listeners: [] });
const copy = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const note = (what, data) => live.log.push({ t: Math.round(performance.now()), what, ...(data || {}) });

// Una foto disegnata: sfondo colorato e il testo dell'annuncio.
async function drawPhoto(text, n) {
  const canvas = document.createElement('canvas');
  canvas.width = 800; canvas.height = 800;
  const g = canvas.getContext('2d');
  g.fillStyle = `hsl(${(n * 67) % 360} 45% 70%)`;
  g.fillRect(0, 0, 800, 800);
  g.fillStyle = '#222';
  g.font = 'bold 44px sans-serif';
  String(text).split(/\s+/).reduce((lines, w) => {
    const last = lines[lines.length - 1];
    if ((last + ' ' + w).length > 22) lines.push(w); else lines[lines.length - 1] = `${last} ${w}`.trim();
    return lines;
  }, ['']).forEach((line, i) => g.fillText(line, 40, 120 + i * 60));
  g.fillText(`foto ${n}`, 40, 740);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function toDataUrl(blob) {
  return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
}

const fakeChrome = {
  storage: {
    local: {
      async get(keys) {
        const list = keys == null ? Object.keys(live.store) : typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in live.store) out[k] = copy(live.store[k]);
        else if (keys && typeof keys === 'object' && !Array.isArray(keys) && k in keys) out[k] = keys[k];
        return out;
      },
      async set(values) {
        const changes = {};
        for (const [k, v] of Object.entries(values)) { changes[k] = { oldValue: live.store[k], newValue: copy(v) }; live.store[k] = copy(v); }
        live.listeners.forEach((fn) => { try { fn(changes, 'local'); } catch (e) { console.warn(e); } });
      },
      async remove(keys) { [].concat(keys).forEach((k) => delete live.store[k]); },
    },
    onChanged: { addListener(fn) { live.listeners.push(fn); }, removeListener() {} },
  },
  runtime: {
    id: 'live-test',
    lastError: undefined,
    getURL: (p) => BASE + p,
    onMessage: { addListener() {} },
    async sendMessage(msg) {
      note('msg', { type: msg?.type, url: msg?.url });
      if (msg?.type === 'CB_AUTO_HELLO') return { owner: true };
      if (msg?.type === 'FETCH_IMAGE') {
        const m = /^gen:(\d+):(.*)$/.exec(msg.url || '');
        if (m) return { ok: true, type: 'image/jpeg', name: `foto-${m[1]}.jpg`, dataUrl: await drawPhoto(decodeURIComponent(m[2]), Number(m[1])) };
        try {
          const r = await fetch(msg.url);
          const blob = await r.blob();
          return { ok: r.ok, type: blob.type, name: 'foto.jpg', dataUrl: await toDataUrl(blob) };
        } catch (e) { return { ok: false, error: String(e) }; }
      }
      return { ok: false };
    },
  },
};
for (const k of ['storage', 'runtime']) Object.defineProperty(window.chrome || (window.chrome = {}), k, { value: fakeChrome[k], configurable: true, writable: true });

// Il pilota non cambia pagina: si annota dove sarebbe andato.
window.__cronoBridgeAutopilotTiming = window.__cronoBridgeAutopilotTiming || {};
window.__cronoBridgeAutopilotGo = (url) => { note('go', { url }); live.went = url; return 'stay'; };

if (!live.loaded) {
  live.loaded = true;
  for (const file of FILES) {
    const code = await (await fetch(BASE + file)).text();
    const s = document.createElement('script');
    s.textContent = `${code}\n//# sourceURL=${BASE}${file}`;
    document.documentElement.append(s);
    s.remove();
  }
  note('loaded');
}

// Un annuncio di prova con n foto disegnate.
live.item = (n, fields = {}) => ({
  key: `live:${n}`, itemId: `live${n}`, status: 'pending', title: `Annuncio di prova ${n}`,
  description: 'Descrizione di prova.', price: '12', originalPrice: '12', sourceCondition: 'Usato',
  ...fields,
  imageUrls: Array.from({ length: fields.photos || 3 }, (_, i) => `gen:${i + 1}:${encodeURIComponent(fields.title || `Annuncio ${n}`)}`),
});

// Avvia il pilota (di base in «Prova») su una coda.
live.start = (queue, options = {}) => {
  live.went = '';
  live.store.queue = copy(queue);
  live.store.cursor = 0;
  live.store.cronoBridgeAutopilot = {
    // Le impostazioni di Duo AI come le salva l'estensione, ma sempre «Prova».
    ...globalThis.CronoBridgeAutopilotCore.normalizeOptions({ limit: queue.length, pauseSec: 10, ...options }),
    mode: 'check', running: true, runId: `live-${Date.now()}`,
    exclude: [], seen: [], blocked: [], done: 0, failures: 0, phase: 'idle', fresh: true,
  };
  note('start', { n: queue.length });
};

// Cosa c'è nel modulo adesso.
live.form = () => {
  const val = (id) => document.querySelector(`[data-testid="${id}-input"]`)?.textContent.trim() || '';
  const parcel = [...document.querySelectorAll('input[data-testid^="package_type_selector_"]')].find((r) => r.checked)?.dataset.testid || '';
  return {
    title: document.querySelector('[data-testid="title--input"]')?.value,
    description: document.querySelector('[data-testid="description--input"], textarea[name*="description" i]')?.value,
    isbn: window.CronoBridgeForm?.isbn?.() || '',
    price: document.querySelector('[data-testid="price-input--input"]')?.value,
    photos: document.querySelectorAll('[data-testid="media-upload-grid"] img[data-testid^="media-select-photo-"]').length,
    category: val('catalog-select-dropdown'),
    brand: val('brand-select-dropdown'),
    condition: val('category-condition-single-list'),
    size: document.querySelector('button[data-testid^="category-size-"][data-testid$="-input"]')?.textContent.trim() || '',
    color: val('color-select-dropdown'),
    parcel,
  };
};

live.status = () => {
  const s = live.store.cronoBridgeAutopilot || {};
  return { running: s.running, phase: s.phase, done: s.done, failures: s.failures, reason: s.reason, blocked: s.blocked, queue: (live.store.queue || []).map((q) => ({ key: q.key, autoCheck: q.autoCheck, autoError: q.autoError, report: q.lastReport })) };
};

// Aspetta (al massimo ms) che il pilota finisca; torna stato, modulo e passaggi.
live.wait = async (ms = 38000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms && live.store.cronoBridgeAutopilot?.running) {
    await new Promise((r) => setTimeout(r, 700));
    const f = live.form();
    const line = [live.store.cronoBridgeAutopilot?.phase, f.photos, f.category, f.condition, f.brand, f.price].join('|');
    if (line !== live.lastLine) { live.trace.push(`${Math.round((Date.now() - live.t0) / 1000)}s ${line}`); live.lastLine = line; }
  }
  const s = live.status();
  return { done: !s.running, trace: live.trace, form: live.form(), blocked: s.blocked, reason: s.reason, item: s.queue[0] };
};

// Una prova: un annuncio, in «Prova».
live.run = (fields = {}, options = {}) => {
  live.trace = []; live.lastLine = ''; live.t0 = Date.now();
  live.start([live.item(1, fields)], options);
  return 'avviato';
};

// Prova n della lista cases.js: compila in «Prova», annota il risultato in
// localStorage («liveResults») e ricarica la pagina per la prossima.
live.case = async (n, ms = 38000) => {
  const cases = (await import(`${BASE}tests/live/cases.js?${Date.now()}`)).default;
  const c = cases[n];
  if (!c) return 'finite';
  live.run(c);
  const r = await live.wait(ms);
  const got = r.form.category === 'Seleziona una categoria' ? '' : r.form.category;
  const ok = c.expect === '' ? !got || !r.done || r.blocked?.length > 0 : new RegExp(`^(${c.expect})$`).test(got);
  const brandOk = !c.expectBrand || r.form.brand === c.expectBrand;
  const result = { n, ok: ok && brandOk, brandOk, title: c.title.slice(0, 40), expect: c.expect, got, cond: r.form.condition, brand: r.form.brand, photos: r.form.photos, price: r.form.price, parcel: r.form.parcel, done: r.done, blocked: r.blocked?.[0]?.reason || '', debug: window.__cronoBridgeCategoryDebug?.choice || '' };
  const all = JSON.parse(localStorage.getItem('liveResults') || '[]').filter((x) => x.n !== n);
  localStorage.setItem('liveResults', JSON.stringify([...all, result]));
  return result;
};

export default live;

// Solo la scelta della categoria, per tanti titoli di fila (senza foto).
window.__live.categories = async (list) => {
  const out = [];
  for (const [title, description = ''] of list) {
    const t0 = Date.now();
    const path = await window.CronoBridgeForm.pickCategory({ title, description });
    out.push({ title: title.slice(0, 50), path, s: Math.round((Date.now() - t0) / 1000), top: (window.__cronoBridgeCategoryDebug?.candidates || []).sort((a, b) => parseFloat(b.split('(').pop()) - parseFloat(a.split('(').pop())).slice(0, 2) });
  }
  return out;
};
