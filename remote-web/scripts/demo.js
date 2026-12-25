/*
  Modalità demo: dati inventati e un computer finto, tutto dentro la pagina.
  Si carica solo con ?demo nell'indirizzo, non salva niente e non parla con
  nessun server. Il sito la dichiara sempre con la striscia in alto.
*/
import { BackendError } from './backend.js';

const OWNER = '00000000-0000-4000-8000-000000000001';
let n = 0;
const uid = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
const iso = (ms = 0) => new Date(Date.now() + ms).toISOString();
const MIN = 60000; const HOUR = 60 * MIN;

const BOOKS = ['Il nome della rosa, prima edizione economica', 'Cucina ligure di mare e di terra', 'Atlante stradale d’Italia 1987', 'Le città invisibili', 'Manuale di fotografia analogica', 'Storia della ceramica di Faenza', 'Il giardino dei ciliegi, testo a fronte', 'Lessico famigliare',
  'Guida ai sentieri delle Dolomiti', 'Dizionario etimologico tascabile', 'La luna e i falò', 'Enciclopedia del modellismo vol. 3', 'Poesie scelte, edizione numerata', 'Corso di uncinetto in 40 lezioni', 'Il deserto dei Tartari', 'Ricettario della nonna', 'Marcovaldo', 'Fiabe sonore, 12 fascicoli'];
const THINGS = ['Tazzina in porcellana con bordo oro', 'Piatto decorato a mano', 'Giacca di lana verde taglia M', 'Camicia a righe anni ’80', 'Vaso in ceramica blu', 'Foulard in seta stampata', 'Cintura in pelle marrone', 'Teiera smaltata bianca'];
const VINTED = ['Libri e media > Libri > Narrativa', 'Libri e media > Libri > Saggistica', 'Libri e media > Libri > Cucina e cibo', 'Libri e media > Libri > Viaggi', 'Casa > Tavola > Tazze e mug', 'Casa > Tavola > Piatti', 'Casa > Decorazioni > Vasi', 'Uomo > Abbigliamento > Giacche', 'Donna > Abbigliamento > Camicie', 'Donna > Accessori > Foulard e sciarpe'];
const PHASES = [['form', 'Apre il modulo'], ['photos', 'Carica le foto'], ['category', 'Sceglie la categoria'], ['details', 'Compila i dettagli'], ['submitting', 'Aspetta la risposta di Vinted']];
const problem = (code, title, message, actions, extra = {}) => ({ code, title, message, actions, fields: [], local: false, recoverable: true, ...extra });
const P = {
  category: problem('category', 'Categoria da scegliere', 'Da completare a mano: categoria (due possibilità equivalenti)', ['category', 'retry', 'edit', 'skip'], { fields: ['category'] }),
  image: problem('image', 'Foto non accettate o mancanti', 'Non compilati: foto (0 caricate su 4)', ['retry', 'skip']),
  uncertain: problem('uncertain', 'Pubblicazione da verificare', 'Esito incerto: controlla su Vinted se l’annuncio c’è', ['verify', 'confirm_absent'], { recoverable: false }),
  size: problem('missing', 'Manca un dato', 'Da completare a mano: taglia', ['retry', 'edit', 'skip'], { fields: ['size'] }),
  login: problem('login', 'Accesso a Vinted scaduto', 'Vinted chiede di rinnovare l’accesso: entra dal computer, poi riprendi.', ['resume', 'cancel'], { local: true }),
};
const DEFAULTS = { mode: 'publish', limit: 50, pauseSec: 45, parcel: 'Medio', defaultCondition: 'Buone', forceCondition: '', category: '', categoryAuto: true, skipCategories: [], brand: '', brandFromTitle: true, priceRule: 'queue', pricePercent: 0, priceRound: '0', minPrice: 1, descriptionMode: 'original', descriptionSuffix: '', textCase: 'smart', maxPhotos: 20, minPhotos: 1, attempts: 2 };

export function demoBackend() {
  const T = { devices: [], sessions: [], jobs: [], job_items: [], commands: [], events: [], notifications: [], artifacts: [], catalog_items: [], device_catalogs: [], user_settings: [{ owner_id: OWNER, retention_days: 30, artifact_hours: 24, notify: {} }] };
  let emit = () => {};
  const put = (table, row, isNew) => { const r = { owner_id: OWNER, ...row }; if (isNew) T[table].push(r); emit(table, isNew ? 'INSERT' : 'UPDATE', structuredClone(r)); return r; };
  const edit = (table, row, patch) => { Object.assign(row, patch, 'updated_at' in row ? { updated_at: iso() } : {}); emit(table, 'UPDATE', structuredClone(row)); return row; };
  const event = (kind, level, message, more = {}, at = 0) => put('events', { id: uid(), device_id: pc.id, session_id: session.id, job_id: null, item_key: null, level, kind, message, marketplace: 'vinted', at: iso(at), ...more }, true);
  const notify = (kind, level, title, body, more = {}, at = 0) => put('notifications', { id: uid(), kind, level, title, body, device_id: pc.id, job_id: null, created_at: iso(at), read_at: null, ...more }, true);

  const caps = { protocol: 1, commands: ['START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG', 'CHECK_UPDATE', 'INSTALL_UPDATE'], jobs: ['publish', 'prepare', 'sync', 'verify'], screenshots: true };
  const device = (name, os, seen, connection) => put('devices', { id: uid(), name, os, browser: 'Chrome 141', app_version: '2.7.1', capabilities: { ...caps, update: { latest: '2.7.2', newer: true, folder: 'ready', job: null } }, connection, heartbeat_seconds: 30, current_session_id: null, last_seen_at: iso(-seen), registered_at: iso(-40 * 24 * HOUR), revoked_at: null }, true);
  const pc = device('PC di casa', 'Windows', 4000, 'online'); const laptop = device('Portatile', 'Windows', 5 * HOUR, 'offline');
  const session = put('sessions', { id: uid(), device_id: pc.id, status: 'processing', engine: 'running', operation: null, job_id: null, marketplaces: ['ebay', 'vinted'], activity: {}, progress: {}, attention: null, last_error: null, last_error_at: null, engine_event_at: iso(), started_at: iso(-3 * HOUR), ended_at: null, updated_at: iso() }, true);
  pc.current_session_id = session.id;

  const goods = [...BOOKS.map((t) => [t, 'Libri e riviste', VINTED[0]]), ...THINGS.map((t, i) => [t, i < 2 || i === 4 || i === 7 ? 'Porcellana e ceramica' : 'Abbigliamento e accessori', VINTED[[4, 5, 7, 8, 6, 9, 7, 4][i]]])];
  const all = Array.from({ length: 140 }, (_, i) => { const [t, cat, to] = goods[i % goods.length]; return { key: `ebay:9000000${String(i).padStart(5, '0')}`, title: i < goods.length ? t : `${t} (copia ${Math.floor(i / goods.length) + 1})`, cat, to, price: 350 + ((i * 370) % 4200) }; });
  for (const a of all.slice(44)) T.catalog_items.push({ owner_id: OWNER, device_id: pc.id, item_key: a.key, title: a.title, price_cents: a.price, category: a.cat, store_categories: a.cat.startsWith('Libri') ? ['1'] : ['2'], image_url: null, source_url: null, state: 'todo', updated_at: iso(-HOUR) });
  const count = (c) => T.catalog_items.filter((x) => x.category === c).length;
  T.device_catalogs.push({ device_id: pc.id, owner_id: OWNER, updated_at: iso(-HOUR), meta: { counts: { todo: T.catalog_items.length, sent: T.catalog_items.length, ready: 0 }, categories: ['Libri e riviste', 'Porcellana e ceramica', 'Abbigliamento e accessori'].map((name) => ({ name, count: count(name) })),
    ebay_categories: [{ id: '267', label: 'Libri e riviste' }, { id: '11450', label: 'Abbigliamento e accessori' }, { id: '', label: 'Tutte le categorie eBay' }], store: { name: 'negozio-demo', categories: [{ id: '1', label: 'Libri usati', depth: 0, count: count('Libri e riviste') }, { id: '2', label: 'Casa e moda', depth: 0, count: 28 }] },
    vinted_categories: VINTED, conditions: ['Nuovo con cartellino', 'Nuovo senza cartellino', 'Ottime', 'Buone', 'Discrete'], parcels: ['Piccolo', 'Medio', 'Grande'], photo_max: [5, 10, 20], photo_min: [1, 2, 3, 5], attempts: [1, 2, 3, 5], price_rounds: ['0', '0.5', '1', '5'], defaults: DEFAULTS } });

  const job = (title, status, goodsList, more = {}) => {
    const j = put('jobs', { id: uid(), device_id: pc.id, session_id: session.id, origin: 'remote', type: 'publish', title, status, priority: 1, position: Date.now() / 1000 + n, auto_start: true, run_at: null, params: { source: { kind: 'filter' }, limit: goodsList.length || 50, options: { ...DEFAULTS } }, phase: null, total: goodsList.length, done: 0, failed: 0, skipped: 0, attempts: 1, result: null, error: null, attention: null, delivered_at: iso(-HOUR), cancel_requested_at: null, created_at: iso(-2 * HOUR), started_at: null, finished_at: null, updated_at: iso(), ...more }, true);
    goodsList.forEach((a, i) => T.job_items.push({ owner_id: OWNER, job_id: j.id, item_key: a.key, device_id: pc.id, ordinal: i, title: a.title, price_cents: a.price, category: a.to, image_url: null, images: 1 + (i % 6), source: 'ebay', target: 'vinted', mode: j.params.options.mode, status: 'pending', phase: null, problem: null, attempts: 0, source_url: null, target_url: null, started_at: null, finished_at: null, updated_at: iso() }));
    return j;
  };
  const itemsOf = (j) => T.job_items.filter((i) => i.job_id === j.id);
  const tally = (j) => { const c = { total: 0, done: 0, failed: 0, skipped: 0 }; for (const i of itemsOf(j)) { c.total++; if (i.status === 'completed') c.done++; if (['failed', 'attention'].includes(i.status)) c.failed++; if (i.status === 'skipped') c.skipped++; } return c; };
  const finish = (i, status, at, p = null) => Object.assign(i, { status, problem: p, attempts: 1, phase: null, started_at: iso(at - 50000), finished_at: iso(at), updated_at: iso(at) });

  const old = job('Ceramiche del negozio', 'completed', all.slice(0, 14), { started_at: iso(-5 * HOUR), finished_at: iso(-4 * HOUR), created_at: iso(-6 * HOUR) });
  itemsOf(old).forEach((i, k) => finish(i, k === 5 ? 'failed' : 'completed', -5 * HOUR + k * 4 * MIN, k === 5 ? P.size : null)); Object.assign(old, tally(old), { result: { summary: '13 pubblicati, 1 da sistemare' } });
  const main = job('Libri, primo giro', 'running', all.slice(14, 44), { started_at: iso(-40 * MIN) });
  itemsOf(main).slice(0, 13).forEach((i, k) => finish(i, k === 3 || k === 10 ? 'failed' : k === 8 ? 'attention' : 'completed', -38 * MIN + k * 2.6 * MIN, k === 3 ? P.category : k === 10 ? P.image : k === 8 ? P.uncertain : null)); Object.assign(main, tally(main));
  job('80 libri da pubblicare', 'queued', [], { params: { source: { kind: 'filter', category: 'Libri e riviste' }, limit: 80, options: { ...DEFAULTS } }, created_at: iso(-9 * MIN) });
  job('Moda, prezzi ribassati', 'queued', [], { params: { source: { kind: 'filter', category: 'Abbigliamento e accessori' }, limit: 25, options: { ...DEFAULTS, priceRule: 'percent', pricePercent: -10 } }, run_at: iso(5 * HOUR), created_at: iso(-7 * MIN) });
  job('Aggiornamento serale', 'queued', [], { type: 'sync', params: {}, auto_start: false, created_at: iso(-5 * MIN) });
  for (const [k, l, m, at] of [['job_completed', 'warning', 'Ceramiche del negozio: conclusa. 13 pubblicati, 1 da sistemare', -4 * HOUR], ['job_started', 'info', 'Libri, primo giro: avviata', -40 * MIN], ['item_failed', 'error', `${itemsOf(main)[3].title}: ${P.category.message}`, -30 * MIN], ['item_completed', 'success', `Pubblicato: ${itemsOf(main)[12].title}`, -6 * MIN]]) event(k, l, m, { job_id: k === 'job_completed' ? old.id : main.id }, at);
  notify('job_completed', 'warning', 'Ceramiche del negozio: conclusa', '13 pubblicati, 1 da sistemare', { job_id: old.id }, -4 * HOUR); notify('device_offline', 'warning', 'Portatile non risponde', 'Ultimo segnale 5 ore fa', { device_id: laptop.id }, -5 * HOUR);

  // ---------------------------------------------------------- Il computer finto
  let step = 1; let rest = 0;
  const active = () => T.jobs.find((j) => ['preparing', 'running', 'paused', 'attention'].includes(j.status));
  const after = (ms, fn) => setTimeout(fn, ms);
  // Letture dei profili: una automatica è in corso quando si apre la demo.
  const SHOPS = [{ site: 'ebay', name: 'negozio-demo', total: 412 }, { site: 'vinted', name: 'mercatino.demo', total: 268 }];
  const facts = { profiles: SHOPS.map((p) => ({ ...p, state: 'done', found: p.total })), read_at: iso(-6 * HOUR), next_at: iso(-MIN), auto: true, full: { at: iso(-26 * HOUR), done: 655, total: 680, unread: 25, complete: false, cancelled: true, stop: null } };
  let look = null; let lookAt = 0;
  const read = (manual, over = () => {}) => { look = { id: uid(), kind: 'update', manual, started_at: iso(), over }; lookAt = 0; };
  function reading() {
    if (!look) return { ...facts, now: null };
    const at = lookAt; const seen = [at * 90, (at - 5) * 80].map((x, i) => Math.max(0, Math.min(SHOPS[i].total, x))); const page = Math.max(0, at - 9) * 6;
    const profiles = SHOPS.map((p, i) => ({ ...p, found: seen[i], total: seen[i] ? p.total : null, state: seen[i] >= p.total ? 'done' : (i ? at >= 5 : true) ? 'reading' : 'waiting' }));
    const step = at < 9 ? 'profili' : 'pagine';
    return { ...facts, now: { id: look.id, kind: look.kind, manual: look.manual, started_at: look.started_at, step, phase: step === 'profili' ? `${at < 5 ? 'eBay negozio-demo' : 'Vinted mercatino.demo'}: pagina ${(at % 5) + 1}` : `eBay ${page}/40`, done: step === 'pagine' ? page : 0, total: step === 'pagine' ? 40 : 0, stopping: false, profiles } };
  }
  function readOn() {
    if (!look || ++lookAt <= 15) return;
    const { over } = look; look = null; Object.assign(facts, { read_at: iso(), next_at: iso(6 * HOUR) }); over();
  }
  read(false);
  function saySession() {
    const j = active(); const it = j && itemsOf(j).find((i) => i.status === 'running'); const left = j ? itemsOf(j).filter((i) => ['pending', 'running'].includes(i.status)).length : 0;
    const status = !j ? look ? 'processing' : (T.jobs.some((x) => x.status === 'queued') ? 'waiting' : 'idle') : { running: 'processing', preparing: 'processing', paused: 'paused', attention: 'attention' }[j.status];
    edit('sessions', session, { status, engine: j?.status === 'running' ? 'running' : j?.status === 'attention' ? 'blocked' : 'idle', operation: j?.title || (look ? 'Aggiornamento dell’archivio' : null), job_id: j?.id || null, attention: j?.attention || null, engine_event_at: iso(),
      activity: { reading: reading(), ...(it ? { key: it.item_key, title: it.title, price_cents: it.price_cents, category: it.category, images: it.images, images_done: step === 1 ? Math.min(it.images, 2) : step > 1 ? it.images : null, phase: PHASES[step]?.[0], phase_label: PHASES[step]?.[1], since: it.started_at, source: 'ebay', target: 'vinted', mode: it.mode } : { phase_label: j?.status === 'running' ? 'Pausa fra due annunci' : j?.phase || '' }) },
      progress: j ? { ...tally(j), remaining: left, eta_seconds: j.status === 'running' ? left * 95 : null, avg_seconds: 50, started_at: j.started_at } : {} });
  }
  function begin(j) {
    if (j.type === 'sync') { edit('jobs', j, { status: 'running', started_at: iso(), phase: 'Legge i profili e controlla gli annunci' }); read(true, () => { if (j.status === 'running') closeJob(j); }); return; }
    if (j.type === 'verify') { edit('jobs', j, { status: 'running', started_at: iso(), phase: 'Legge i profili' }); after(9000, () => { if (j.status === 'running') closeJob(j); }); return; }
    const used = new Set(T.job_items.map((i) => i.item_key)); const s = j.params.source;
    const pick = all.filter((a) => (s.kind === 'selection' ? s.ids.includes(a.key) : !used.has(a.key) && (!s.category || a.cat === s.category) && (s.price_min == null || a.price >= s.price_min) && (s.price_max == null || a.price <= s.price_max) && (!s.text || a.title.toLowerCase().includes(s.text.toLowerCase())))).slice(0, j.params.limit);
    pick.forEach((a, i) => T.job_items.push({ owner_id: OWNER, job_id: j.id, item_key: a.key, device_id: pc.id, ordinal: i, title: a.title, price_cents: a.price, category: a.to, image_url: null, images: 1 + (i % 6), source: 'ebay', target: 'vinted', mode: j.params.options.mode, status: 'pending', phase: null, problem: null, attempts: 0, source_url: null, target_url: null, started_at: null, finished_at: null, updated_at: iso() }));
    edit('jobs', j, { status: 'preparing', phase: `Legge descrizioni e foto da eBay: 0/${pick.length}`, started_at: iso(), attempts: 1 }); event('job_started', 'info', `${j.title}: avviata`, { job_id: j.id }); notify('job_started', 'info', `${j.title}: avviata`, '', { job_id: j.id });
    after(4500, () => { if (j.status === 'preparing') { edit('jobs', j, { status: 'running', phase: null, ...tally(j) }); for (const i of itemsOf(j)) emit('job_items', 'INSERT', structuredClone(i)); } });
  }
  function closeJob(j) { edit('jobs', j, { status: 'completed', phase: null, finished_at: iso(), ...tally(j) }); event('job_completed', j.failed ? 'warning' : 'success', `${j.title}: conclusa`, { job_id: j.id }); notify('job_completed', j.failed ? 'warning' : 'success', `${j.title}: conclusa`, j.total ? `${j.done} fatti, ${j.failed} da sistemare` : '', { job_id: j.id }); }
  function tick() {
    edit('devices', pc, { last_seen_at: iso() }); readOn();
    const j = active();
    if (!j) { const next = T.jobs.filter((x) => x.status === 'queued' && x.device_id !== laptop.id && x.auto_start && !(x.run_at && x.run_at > iso())).sort((a, b) => b.priority - a.priority || a.position - b.position)[0]; if (next) begin(next); }
    else if (j.status === 'running' && !['sync', 'verify'].includes(j.type)) {
      const it = itemsOf(j).find((i) => i.status === 'running');
      if (it && ++step >= PHASES.length) {
        const bad = it.attempts === 1 && Number(it.item_key.slice(-2)) % 9 === 4;
        edit('job_items', it, { status: bad ? 'failed' : 'completed', problem: bad ? P.size : null, phase: null, finished_at: iso() }); edit('jobs', j, tally(j)); rest = 1;
        event(bad ? 'item_failed' : 'item_completed', bad ? 'error' : 'success', bad ? `${it.title}: ${P.size.message}` : `Pubblicato: ${it.title}`, { job_id: j.id, item_key: it.item_key });
        if (j.wantPause) { delete j.wantPause; edit('jobs', j, { status: 'paused' }); event('job_paused', 'info', `${j.title}: in pausa`, { job_id: j.id }); }
      } else if (!it && rest-- <= 0) { const nx = itemsOf(j).find((i) => i.status === 'pending'); step = 0; if (nx) edit('job_items', nx, { status: 'running', attempts: nx.attempts + 1, started_at: iso(), problem: null }); else closeJob(j); }
    }
    saySession();
  }
  saySession(); const timer = setInterval(tick, 3000);

  // ---------------------------------------------------------- Comandi e funzioni
  function run(c) {
    const j = T.jobs.find((x) => x.id === c.job_id); const it = j && T.job_items.find((i) => i.job_id === j.id && i.item_key === c.payload.item_key);
    const done = (result = null) => edit('commands', c, { status: 'completed', result, finished_at: iso() }); const fail = (error) => edit('commands', c, { status: 'failed', error, finished_at: iso() });
    const again = (list) => { for (const i of list) edit('job_items', i, { status: 'pending', problem: null }); if (!['running', 'preparing'].includes(j.status)) { if (active() && active() !== j) return fail('C’è un’altra operazione in corso'); edit('jobs', j, { status: 'running', finished_at: null, attention: null }); } edit('jobs', j, tally(j)); return done(); };
    switch (c.type) {
      case 'START_JOB': if (active()) return fail('C’è un’altra operazione in corso'); begin(j); return done();
      case 'PAUSE_JOB': if (j.status !== 'running') return fail('Non è in corso'); j.wantPause = true; edit('commands', c, { status: 'executing' }); { const w = setInterval(() => { if (j.status !== 'running') { clearInterval(w); done({ paused: true }); } }, 500); } return undefined;
      case 'RESUME_JOB': delete j.wantPause; if (c.payload.retry_failed) for (const i of itemsOf(j).filter((x) => x.status === 'failed')) edit('job_items', i, { status: 'pending', problem: null }); edit('jobs', j, { status: 'running', attention: null }); event('job_resumed', 'info', `${j.title}: ripresa`, { job_id: j.id }); return done();
      case 'CANCEL_JOB': if (j.type === 'sync') look = null; edit('jobs', j, { status: 'cancelled', finished_at: iso() }); event('job_cancelled', 'warning', `${j.title}: annullata`, { job_id: j.id }); return done();
      case 'SKIP_ITEM': edit('job_items', it, { status: 'skipped', problem: null }); edit('jobs', j, tally(j)); return done();
      case 'RETRY_ITEM': if (it.status === 'attention' && !c.payload.confirmed_absent) { edit('job_items', it, { problem: { ...P.uncertain, found: false } }); return fail('Non l’ho trovato su Vinted: conferma che non c’è, poi riprova.'); } return again([it]);
      case 'RETRY_FAILED_ITEMS': return again(itemsOf(j).filter((i) => i.status === 'failed'));
      case 'UPDATE_ITEM': edit('job_items', it, { ...(c.payload.patch.title ? { title: c.payload.patch.title } : {}), ...(c.payload.patch.price ? { price_cents: Math.round(c.payload.patch.price * 100) } : {}), ...(c.payload.patch.category ? { category: c.payload.patch.category } : {}) }); return c.payload.retry ? again([it]) : done();
      case 'REQUEST_SCREENSHOT': put('artifacts', { id: uid(), device_id: pc.id, job_id: active()?.id || null, command_id: c.id, item_key: null, kind: 'screenshot', reason: 'request', path: 'demo', status: 'ready', bytes: 40000, captured_at: iso(), created_at: iso(), expires_at: iso(24 * HOUR) }, true); return done();
      case 'INSTALL_UPDATE': {
        const say = (jobInfo, more = {}) => edit('devices', pc, { ...more, capabilities: { ...pc.capabilities, update: { ...pc.capabilities.update, ...(jobInfo.status === 'done' ? { newer: false } : {}), job: { from: '2.7.1', to: '2.7.2', at: iso(), ...jobInfo } } } });
        ['Scarica DuoFind 2.7.2', 'Installo i file nuovi', 'Si riavvia'].forEach((phase, i) => after(i * 1800, () => say({ status: i < 2 ? 'running' : 'restarting', phase })));
        after(5600, () => { say({ status: 'done', message: 'DuoFind è passato dalla versione 2.7.1 alla 2.7.2' }, { app_version: '2.7.2' }); event('update_done', 'success', 'DuoFind è passato dalla versione 2.7.1 alla 2.7.2'); });
        return done();
      }
      default: return done();
    }
  }
  const fail = (m) => { throw new BackendError(m); };
  const find = (table, id) => T[table].find((x) => x.id === id) || fail('Non trovato');
  const rpc = {
    overview: () => { const d0 = new Date(); d0.setHours(0, 0, 0, 0); const today = (x) => x && new Date(x) >= d0; const open = T.jobs.filter((j) => !['completed', 'failed', 'cancelled'].includes(j.status));
      return { server_time: iso(), day_start: d0.toISOString(), published_today: T.job_items.filter((i) => i.status === 'completed' && today(i.finished_at)).length, tried_today: 0, failed_open: T.job_items.filter((i) => ['failed', 'attention'].includes(i.status)).length, waiting: open.reduce((s, j) => s + (['sync', 'verify'].includes(j.type) ? 0 : j.total ? j.total - j.done - j.failed - j.skipped : j.params.limit), 0), jobs_completed_today: T.jobs.filter((j) => j.status === 'completed' && today(j.finished_at)).length, jobs_open: open.length, jobs_attention: open.filter((j) => j.status === 'attention').length, unread: T.notifications.filter((x) => !x.read_at).length }; },
    create_pairing_code: () => ({ code: 'DEMO2-DEMO2', expires_at: iso(10 * MIN) }),
    rename_device: ({ p_device, p_name }) => { edit('devices', find('devices', p_device), { name: p_name }); },
    revoke_device: ({ p_device }) => { edit('devices', find('devices', p_device), { revoked_at: iso(), connection: 'offline' }); },
    create_job: (a) => { const j = job(a.p_title, 'queued', [], { id: a.p_id, type: a.p_type, params: a.p_params, device_id: a.p_device, priority: a.p_priority, auto_start: a.p_auto_start, run_at: a.p_run_at, created_at: iso(), delivered_at: null, position: Date.now() / 1000 + 1000 }); after(1200, () => edit('jobs', j, { delivered_at: iso() })); return structuredClone(j); },
    update_job: ({ p_job, p_patch }) => { const { clear_run_at: clear, ...p } = p_patch; return structuredClone(edit('jobs', find('jobs', p_job), { ...p, ...(clear ? { run_at: null } : {}) })); },
    reorder_jobs: ({ p_ids }) => { const slots = p_ids.map((id) => find('jobs', id).position).sort((a, b) => a - b); p_ids.forEach((id, i) => edit('jobs', find('jobs', id), { position: slots[i] })); },
    send_command: (a) => { const c = put('commands', { id: a.p_id, device_id: a.p_device, job_id: a.p_job, type: a.p_type, payload: a.p_payload, status: 'pending', result: null, error: null, created_at: iso(), expires_at: iso(15 * MIN), acknowledged_at: null, started_at: null, finished_at: null }, true); if (a.p_device === pc.id) { after(700, () => edit('commands', c, { status: 'acknowledged', acknowledged_at: iso() })); after(1500, () => { run(c); saySession(); }); } return structuredClone(c); },
    cancel_job: ({ p_job, p_command }) => { const j = find('jobs', p_job); if (j.status === 'queued') { edit('jobs', j, { status: 'cancelled', finished_at: iso() }); return { state: 'cancelled' }; } rpc.send_command({ p_id: p_command, p_device: j.device_id, p_type: 'CANCEL_JOB', p_payload: {}, p_job }); return { state: 'requested' }; },
    release_job: ({ p_job }) => { edit('jobs', find('jobs', p_job), { status: 'cancelled', finished_at: iso() }); },
    cancel_command: ({ p_id }) => { edit('commands', find('commands', p_id), { status: 'cancelled', finished_at: iso() }); },
    mark_notifications_read: ({ p_ids }) => { for (const x of T.notifications) if (!x.read_at && (!p_ids || p_ids.includes(x.id))) edit('notifications', x, { read_at: iso() }); },
    save_settings: ({ p_patch }) => { const s = T.user_settings[0]; Object.assign(s, p_patch, { notify: { ...s.notify, ...p_patch.notify } }); return structuredClone(s); },
    clear_history: () => { const gone = new Set(T.jobs.filter((j) => ['completed', 'failed', 'cancelled'].includes(j.status)).map((j) => j.id)); T.jobs = T.jobs.filter((j) => !gone.has(j.id)); T.job_items = T.job_items.filter((i) => !gone.has(i.job_id)); T.events = []; T.notifications = []; return { jobs: gone.size, events: 0 }; },
    artifacts_deleted: () => null,
  };
  const wait = () => new Promise((ok) => after(180, ok));
  const me = { id: OWNER, email: 'demo@esempio.test' };
  return {
    kind: 'demo', project: { url: 'https://demo.invalid', key: 'demo' },
    auth: { user: async () => me, onChange() {}, signIn: async () => me, signUp: async () => me, reset: async () => {}, setPassword: async () => {}, signOut: async () => {} },
    async query({ table, eq = {}, neq = {}, in: any = {}, gte = {}, lte = {}, like = {}, is = {}, order = [], limit = 100, offset = 0 }) {
      await wait();
      let rows = (T[table] || []).filter((r) => Object.entries(eq).every(([k, v]) => r[k] === v) && Object.entries(neq).every(([k, v]) => r[k] !== v) && Object.entries(any).every(([k, v]) => v.includes(r[k])) && Object.entries(is).every(([k, v]) => (r[k] ?? null) === v)
        && Object.entries(gte).every(([k, v]) => r[k] != null && r[k] >= v) && Object.entries(lte).every(([k, v]) => r[k] != null && r[k] <= v) && Object.entries(like).every(([k, ws]) => ws.every((w) => String(r[k] || '').toLowerCase().includes(w.toLowerCase()))));
      rows = rows.slice().sort((a, b) => { for (const [k, dir] of order) { if (a[k] === b[k]) continue; return (a[k] < b[k] || a[k] == null ? -1 : 1) * (dir === 'desc' ? -1 : 1); } return 0; });
      return { rows: structuredClone(rows.slice(offset, offset + limit)), count: rows.length };
    },
    rpc: async (name, args = {}) => { await wait(); if (!rpc[name]) fail('Nella demo questa funzione non c’è.'); return rpc[name](args) ?? null; },
    subscribe(_owner, onRow, onStatus) { emit = onRow; after(50, () => onStatus(true)); return () => { emit = () => {}; }; },
    screenshot: async () => 'assets/schermata-demo.svg', removeFiles: async () => {},
    /** Per provare gli stati brutti dalle Impostazioni della demo. */
    demo: {
      stop: () => { const j = active(); if (j) { edit('jobs', j, { status: 'attention', attention: P.login }); const it = itemsOf(j).find((i) => i.status === 'running'); if (it) edit('job_items', it, { status: 'pending' }); notify('intervention', 'warning', `${j.title}: serve un intervento`, P.login.message, { job_id: j.id }); event('job_attention', 'warning', `${j.title}: ${P.login.message}`, { job_id: j.id }); saySession(); } },
      offline: () => { clearInterval(timer); edit('devices', pc, { last_seen_at: iso(-12 * MIN), connection: 'offline' }); notify('device_offline', 'warning', 'PC di casa non risponde', 'Ultimo segnale 12 minuti fa'); },
    },
  };
}
