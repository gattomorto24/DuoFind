/*
  DuoFind Remote, la parte sul computer.

  Fa tre cose, in quest'ordine e sempre con lo stesso giro (tick):
   1. guarda il motore e aggiorna la copia locale delle operazioni;
   2. esegue i comandi ricevuti e fa partire la prossima operazione in coda;
   3. racconta a Supabase cosa è cambiato e ritira quello che è arrivato.

  Regole:
   - il motore resta Duo AI: qui lo si avvia, si mette in pausa e si osserva;
   - quello che è già arrivato è salvato sul computer: senza rete la coda va
     avanti e i risultati partono dopo;
   - un errore di qui non ferma mai un lavoro sul computer;
   - niente cookie, password, descrizioni o foto degli annunci verso Supabase.

  Tutto ciò che tocca Chrome o la rete arriva da fuori (store, api, engine):
  le prove in tests/remote usano questo stesso file.
*/
import { ENDED, SKIPPED_BY_USER, counts, estimate, followRun, itemKey, newItem, patchItem, phaseLabel, queueKey, restOf, summary } from './jobs.js';
import { describeProblem, isUncertain } from './problems.js';

export const CONFIG_KEY = 'duofindRemote';
export const STATE_KEY = 'duofindRemoteState';
const ITEMS_PREFIX = 'duofindRemoteItems:';
const CATALOG_KEY = 'duofindRemoteCatalog';

export const COMMANDS = ['START_JOB', 'PAUSE_JOB', 'RESUME_JOB', 'CANCEL_JOB', 'SKIP_ITEM', 'RETRY_ITEM', 'RETRY_FAILED_ITEMS', 'UPDATE_ITEM', 'REQUEST_STATUS', 'REQUEST_SCREENSHOT', 'REFRESH_CATALOG', 'CHECK_UPDATE', 'INSTALL_UPDATE'];
export const UPDATE_COMMANDS = ['CHECK_UPDATE', 'INSTALL_UPDATE'];
export const JOB_TYPES = ['publish', 'prepare', 'sync', 'verify'];

const MAX_EVENTS = 500;
const KEEP_JOBS = 40;
const SESSION_EVERY = 5 * 60e3;
const CATALOG_EVERY = 6 * 3600e3;
const EXECUTING_LIMIT = 8 * 60e3; // il pilota finisce l'annuncio in corso prima di fermarsi
const TITLES = { publish: 'Pubblicazione su Vinted', prepare: 'Preparazione di un lotto', sync: 'Aggiornamento dell’archivio', verify: 'Verifica dei pubblicati' };

const uuid = () => crypto.randomUUID();
const hash = (value) => { let h = 5381; const s = JSON.stringify(value); for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return h.toString(36); };
const err = (e) => String(e?.message || e || 'Errore').slice(0, 400);

export function createAgent({ store, api, engine, now = () => Date.now(), schedule = () => {}, info = async () => ({}), log = () => {}, random = Math.random }) {
  let C = null; // configurazione
  let S = null; // stato
  let ticking = null; let again = false;
  const ops = new Map(); // lavori in corso in questa sessione del service worker
  const savedItems = new Map();
  const iso = (t = now()) => new Date(t).toISOString();
  const serverNow = () => now() + (S.clock || 0);

  // ---------------------------------------------------------- Memoria locale

  async function load() {
    if (S) return;
    const saved = await store.get([CONFIG_KEY, STATE_KEY]);
    C = saved[CONFIG_KEY] || {};
    const s = saved[STATE_KEY] || {};
    S = {
      session: null, jobs: {}, queue: [], queueRev: '', startNow: [], commands: {}, events: [], dropped: 0, clock: 0, devices: 1,
      lastSync: 0, lastOk: 0, fails: 0, nextTry: 0, urgency: 2, engineAt: 0, engineSig: '', sessionHash: '', sessionAt: 0, rejects: 0, catalogAt: 0, ...s,
    };
    for (const job of Object.values(S.jobs)) {
      job.items = (await store.get([ITEMS_PREFIX + job.id]))[ITEMS_PREFIX + job.id] || {};
      savedItems.set(job.id, hash(job.items));
    }
    if (!S.session) S.session = { id: uuid(), started_at: iso() };
  }

  function newSession() {
    S.session = { id: uuid(), started_at: iso() };
    S.sessionHash = '';
    event('session', 'info', 'DuoFind è pronto su questo computer');
  }

  async function save() {
    const jobs = {}; const write = {};
    for (const [id, job] of Object.entries(S.jobs)) {
      const { items, ...rest } = job;
      jobs[id] = rest;
      const h = hash(items);
      if (savedItems.get(id) !== h) { write[ITEMS_PREFIX + id] = items; savedItems.set(id, h); }
    }
    await store.set({ ...write, [STATE_KEY]: { ...S, jobs } });
  }
  const saveConfig = () => store.set({ [CONFIG_KEY]: C });

  // ---------------------------------------------------------- Racconto

  // urgenza 2 = si manda subito; 1 = può aspettare qualche secondo.
  const dirty = (level = 2) => { S.urgency = Math.max(S.urgency, level); };
  function event(kind, level, message, { job, item, data } = {}) {
    S.events.push({ id: uuid(), kind, level, message: String(message).slice(0, 500), at: iso(serverNow()), job_id: job?.id, item_key: item?.key, marketplace: item || job?.type === 'publish' ? 'vinted' : undefined, data });
    if (S.events.length > MAX_EVENTS) {
      const i = S.events.findIndex((e) => e.level === 'info');
      S.events.splice(i < 0 ? 0 : i, 1); S.dropped++;
    }
    dirty();
  }

  function setJob(job, patch, level = 2) {
    let changed = false;
    for (const [k, v] of Object.entries(patch)) if (JSON.stringify(job[k] ?? null) !== JSON.stringify(v ?? null)) { job[k] = v; changed = true; }
    if (changed) { job.rev = (job.rev || 0) + 1; dirty(level); }
    return changed;
  }

  function finish(job, status, extra = {}) {
    if (ENDED.has(job.status)) return;
    if (status === 'completed') for (const it of Object.values(job.items)) if (['pending', 'running'].includes(it.status)) patchItem(it, { status: 'skipped', phase: null, problem: describeProblem('Non lavorato: il lotto è finito prima') });
    setJob(job, { status, finished_at: iso(serverNow()), attention: null, phase: null, stage: null, cancelling: false, relaunch: null, retryLater: null, ...extra });
    S.startNow = S.startNow.filter((id) => id !== job.id);
    const c = counts(job);
    if (status === 'completed') event('job_completed', c.failed ? 'warning' : 'success', `${job.title}: conclusa${c.total ? `. ${summary(job)}` : ''}`, { job });
    if (status === 'failed') event('job_failed', 'error', `${job.title}: non riuscita. ${job.error || ''}`, { job });
    if (status === 'cancelled') event('job_cancelled', 'warning', `${job.title}: annullata`, { job });
    if (status !== 'cancelled') S.catalogAt = Math.min(S.catalogAt, now() - CATALOG_EVERY + 60e3);
  }

  function needHelp(job, problem) {
    const changed = setJob(job, { status: 'attention', attention: { ...problem, id: hash([problem.code, problem.message, job.attempts]), since: iso(serverNow()) }, phase: problem.title });
    S.lastError = { message: problem.message || problem.title, at: iso(serverNow()) };
    if (changed) event('job_attention', 'warning', `${job.title}: ${problem.message || problem.title}`, { job, data: { code: problem.code } });
  }

  // ---------------------------------------------------------- Letture dei profili e sincronizzazioni

  const READING = { update: TITLES.sync, full: 'Sincronizzazione completa', check: 'Controllo degli annunci' };
  /** Un passo nuovo si racconta subito, i numeri che scorrono ogni qualche secondo. */
  function observeReading(reading) {
    const r = reading?.now; const was = S.reading;
    const step = r ? hash([r.id, r.step, r.stopping, r.profiles.map((p) => p.state)]) : '';
    const numbers = r ? hash(r) : '';
    if (step !== (was?.step || '')) dirty(); else if (numbers !== (was?.numbers || '')) dirty(1);
    if (was?.kind === 'full' && was.id !== r?.id) fullSyncOver(was, reading?.full);
    S.reading = r ? { id: r.id, kind: r.kind, started_at: r.started_at, step, numbers } : null;
  }
  function fullSyncOver(was, full) {
    // Il riepilogo è di questa volta? Se la scheda è stata chiusa a metà, è ancora quello vecchio.
    if (!full || Date.parse(full.at) < Date.parse(was.started_at) - 60e3) return event('full_sync', 'warning', `${READING.full}: interrotta, la scheda di DuoFind è stata chiusa`);
    const count = `${full.done} di ${full.total} annunci controllati`;
    if (full.complete) return event('full_sync', 'success', `${READING.full}: finita, ${count}`);
    return event('full_sync', full.cancelled && !full.stop ? 'info' : 'warning', `${READING.full}: ${full.cancelled ? 'fermata' : 'finita solo in parte'}, ${count}${full.stop ? `. ${full.stop}` : ''}`);
  }

  // ---------------------------------------------------------- 1. Osservare il motore

  function observe(snap) {
    const run = snap.run;
    const sig = hash([run?.runId, run?.running, run?.phase, run?.key, run?.seen?.length, run?.nextAt, snap.stage?.at]);
    if (sig !== S.engineSig) { S.engineSig = sig; S.engineAt = now(); }
    observeReading(snap.reading);
    if (!run?.runId) return;
    const mine = Object.values(S.jobs).filter((j) => j.type === 'publish' && j.status !== 'cancelled');
    let job = mine.find((j) => j.batch === run.startedAt) || mine.find((j) => j.id === run.jobId);
    if (job && job.origin === 'local' && ENDED.has(job.status) && run.running) job = null;
    if (!job) {
      // Un lotto avviato dal computer: si mostra, ma non è stato chiesto da qui.
      if (!run.running && !(run.paused && run.canResume)) return;
      job = {
        id: uuid(), origin: 'local', type: 'publish', title: `Duo AI · ${{ check: 'prova', draft: 'bozze' }[run.mode] || 'pubblicazione'}`, planned: Math.min(run.limit || 0, run.onlyKeys?.length || run.limit || 0),
        params: { options: { mode: run.mode, pauseSec: run.pauseSec }, limit: run.limit }, status: 'running', attempts: 1, items: {}, started_at: run.startedAt, rev: 1,
      };
      S.jobs[job.id] = job;
      event('job_started', 'info', `${job.title}: avviata dal computer`, { job });
    }
    // Un giro vecchio della stessa operazione non dice niente di quello in partenza.
    if (!run.running && (job.batch !== run.startedAt || job.status === 'preparing' || ENDED.has(job.status))) return;
    job.batch = run.startedAt;

    for (const { type, item } of followRun(job, snap, iso(serverNow()))) {
      if (type === 'completed') event('item_completed', 'success', `${{ check: 'Provato', draft: 'Bozza salvata' }[run.mode] || 'Pubblicato'}: ${item.title}`, { job, item });
      if (type === 'failed') { event('item_failed', 'error', `${item.title}: ${item.problem.message}`, { job, item, data: { code: item.problem.code } }); if (C.screenshots && C.screenshotOnError) shoot({ job, item, reason: 'error' }); }
      if (type === 'uncertain') event('item_uncertain', 'warning', `${item.title}: ${item.problem.message}`, { job, item, data: { code: 'uncertain' } });
      if (type === 'skipped') event('item_skipped', 'info', `Saltato: ${item.title}`, { job, item });
      dirty(type === 'started' ? 1 : 2);
    }
    if (Object.values(job.items).some((i) => i.dirty)) dirty(1);

    if (run.running) {
      const was = job.status;
      const stalled = isStalled(run);
      setJob(job, {
        status: stalled ? 'attention' : 'running', stage: 'run', error: null, finished_at: null, relaunch: null, started_at: job.started_at || iso(serverNow()),
        attention: stalled ? { ...STALLED, id: `stalled:${S.engineAt}` } : null,
        phase: run.pausing ? 'Si ferma dopo l’annuncio in corso' : null,
      });
      if (stalled && was !== 'attention') event('job_stalled', 'warning', `${job.title}: ${STALLED.message}`, { job, data: { code: 'stalled' } });
      else if (was !== 'running' && was !== 'attention') event(was === 'paused' ? 'job_resumed' : 'job_running', 'info', `${job.title}: ${was === 'paused' ? 'ripresa' : 'in corso'}`, { job });
      return;
    }
    if (job.status !== 'running' && !(job.status === 'attention' && job.attention?.code === 'stalled')) return;
    const rest = restOf(run);
    if (job.cancelling || (rest.status === 'stopped' && job.origin === 'local')) return finish(job, 'cancelled');
    if (rest.status === 'ended') {
      if (job.retryLater?.length) return relaunch(job, job.retryLater);
      return finish(job, 'completed');
    }
    if (rest.status === 'paused' || rest.status === 'stopped') {
      setJob(job, { status: 'paused', phase: null, attention: null });
      return event('job_paused', 'info', `${job.title}: in pausa`, { job });
    }
    // Chrome o DuoFind sono ripartiti: non è stato nessuno a fermarlo.
    if (C.autoResume !== false && job.origin === 'remote' && (rest.problem.code === 'updated' || (rest.problem.code === 'tab_closed' && now() - (S.restarted || 0) < 3 * 60e3)) && (job.restarts || 0) < 3) {
      setJob(job, { status: 'preparing', stage: 'resume', restarts: (job.restarts || 0) + 1, phase: 'Riprende dopo il riavvio' });
      return event('job_restarting', 'info', `${job.title}: riprende dopo il riavvio`, { job });
    }
    return needHelp(job, rest.problem);
  }

  const STALLED = { ...describeProblem(''), code: 'stalled', title: 'Il motore non dà segnali', message: 'Il lotto risulta avviato ma da qualche minuto il motore non cambia stato. Può essere la pagina di Vinted o il computer in sospensione.', actions: ['pause', 'cancel'], fields: [], local: false };
  const isStalled = (run) => now() - S.engineAt > Math.max(5 * 60e3, ((run.pauseSec || 0) + 180) * 1000);

  function relaunch(job, keys) {
    for (const k of keys) if (job.items[k]) patchItem(job.items[k], { status: 'pending', phase: null, problem: null });
    for (const k of keys) if (job.items[k]) job.items[k].base = job.items[k].attempts || 0;
    setJob(job, { status: 'preparing', stage: 'relaunch', relaunch: keys, retryLater: null, attempts: (job.attempts || 1) + 1, finished_at: null, attention: null, error: null, phase: 'In attesa di ripartire' });
  }

  // ---------------------------------------------------------- 2. Far partire le operazioni

  const active = () => {
    const open = Object.values(S.jobs).filter((j) => !ENDED.has(j.status));
    return open.find((j) => ['running', 'paused', 'attention'].includes(j.status)) || open.find((j) => j.stage !== 'relaunch') || open[0] || null;
  };
  const due = (j) => S.startNow.includes(j.id) || (j.auto_start && (!j.run_at || Date.parse(j.run_at) <= serverNow()));
  const waiting = () => S.queue.filter((j) => !S.jobs[j.id]).sort((a, b) => S.startNow.includes(b.id) - S.startNow.includes(a.id) || b.priority - a.priority || a.position - b.position);

  /** Un lavoro lungo che non blocca il giro. Dopo un riavvio si ripete dal punto salvato. */
  function op(id, fn) {
    if (ops.has(id)) return;
    ops.set(id, Promise.resolve().then(fn).catch((e) => log('operazione', id, e)).finally(async () => { ops.delete(id); await save().catch(() => {}); tick(); }));
  }

  async function advance(snap) {
    const job = active();
    if (updating()) {
      if (S.update.status !== 'waiting') return driveUpdate();
      // Un lotto in pausa o fermo resta salvato: si può aggiornare. Uno al lavoro si lascia finire.
      const busy = snap.run?.running || snap.starting || snap.background?.open || snap.reading?.now || ops.size || ['preparing', 'running'].includes(job?.status);
      if (!busy) return driveUpdate();
      if (!job) return; // finisce quello che c'è, ma non comincia altro
    }
    if (job) return drive(job, snap);
    if (snap.moved || snap.run?.running || snap.starting) return;
    const entry = waiting().find(due);
    if (!entry || ops.has(entry.id) || now() < (S.claimAfter || 0)) return;
    op(entry.id, () => claim(entry));
  }

  // Prenotazione atomica: due computer non prendono la stessa operazione.
  async function claim(entry) {
    let lease = null;
    try {
      const r = await rpc('agent_claim_job', { p_job: entry.id });
      if (!r.ok) {
        if (r.error === 'unauthorized') return revoked();
        S.queue = S.queue.filter((j) => j.id !== entry.id);
        return;
      }
      lease = r.lease_token;
    } catch (e) {
      // Senza rete parte solo ciò che è già di questo computer e il server lo sa.
      if (!(e.network && entry.assigned && entry.delivered)) { S.claimAfter = now() + 15e3; log('presa in carico', e); return; }
    }
    if (S.jobs[entry.id]) return;
    const job = {
      id: entry.id, origin: 'remote', type: entry.type, title: entry.title || TITLES[entry.type], params: entry.params || {}, status: 'preparing', lease_token: lease,
      stage: ['publish', 'prepare'].includes(entry.type) ? 'prepare' : 'launch', attempts: 1, items: {}, started_at: iso(serverNow()), rev: 1, phase: 'Prepara l’operazione',
    };
    S.jobs[job.id] = job;
    S.startNow = S.startNow.filter((id) => id !== job.id);
    event('job_started', 'info', `${job.title}: avviata`, { job });
    await save();
  }

  function drive(job, snap) {
    if (ops.has(job.id)) return;
    if (job.cancelling) return cancelNow(job, snap);
    if (job.status !== 'preparing') {
      if (job.type === 'sync' && job.status === 'running' && !snap.background?.open) finish(job, 'failed', { error: 'L’aggiornamento si è interrotto prima della fine' });
      if (job.type === 'verify' && job.status === 'running') op(job.id, () => runVerify(job));
      return;
    }
    if (snap.run?.running && snap.run.jobId !== job.id) return void setJob(job, { phase: 'Aspetta che finisca il lotto in corso sul computer' }, 1);
    if (snap.starting || now() < (job.notBefore || 0)) return;
    if (job.stage === 'prepare') op(job.id, () => prepare(job));
    else if (job.stage === 'reserve') op(job.id, () => reserve(job));
    else if (job.stage === 'launch') op(job.id, () => launch(job));
    else if (job.stage === 'resume') op(job.id, () => resumeRun(job, false));
    else if (job.stage === 'relaunch') op(job.id, async () => { await engine.retryKeys(job.relaunch.map(queueKey)); setJob(job, { stage: 'reserve' }); });
  }

  const fromQueue = (queue, keys, options) => Object.fromEntries(keys.map((k) => queue.find((q) => q.key === k)).filter(Boolean).map((q, i) => [itemKey(q.key), newItem(q, i, options)]));

  async function prepare(job) {
    const { source = {}, limit, options = {} } = job.params;
    let keys;
    if (source.kind === 'queue') keys = (await engine.readyKeys()).slice(0, limit);
    else {
      const r = await engine.prepare({ id: job.id, source, limit }, (phase) => { if (setJob(job, { phase: String(phase).slice(0, 200) }, 1)) tick(); });
      if (!alive(job)) return;
      if (r.busy) return later(job, 'Aspetta la fine dell’aggiornamento dell’archivio');
      if (r.error) {
        const problem = describeProblem(r.error, { stop: true });
        if (/nessun nuovo annuncio|non rimangono nuovi annunci|nessun annuncio/i.test(r.error)) return finish(job, 'completed', { result: { note: r.error } });
        if (/ID della categoria|numero intero/i.test(r.error)) return finish(job, 'failed', { error: r.error });
        return needHelp(job, { ...problem, actions: ['resume', 'cancel'] });
      }
      keys = r.keys;
      if (r.warning && keys.length) event('job_partial', 'warning', `${job.title}: preparo ${keys.length} annunci. ${String(r.warning).slice(0, 300)}`, { job });
    }
    if (!keys.length) return finish(job, 'completed', { result: { note: 'Non c’era nessun annuncio pronto con queste scelte' } });
    job.items = fromQueue((await engine.snapshot()).queue, keys, options);
    dirty();
    if (job.type === 'prepare') {
      for (const it of Object.values(job.items)) patchItem(it, { status: 'completed' });
      return finish(job, 'completed', { result: { prepared: keys.length } });
    }
    setJob(job, { stage: 'reserve', phase: 'Controlla che non siano già pubblicati' });
  }

  // Non è il momento: si riprova fra poco, senza girare a vuoto.
  const later = (job, phase) => { job.notBefore = now() + 15e3; setJob(job, { phase }, 1); };
  // Mentre si aspettava, l'operazione può essere stata annullata o messa in pausa.
  const alive = (job) => job.status === 'preparing' && !job.cancelling;
  const pendingKeys = (job) => Object.values(job.items).filter((i) => i.status === 'pending').sort((a, b) => a.ordinal - b.ordinal).map((i) => i.key);

  // Il registro condiviso evita che un altro computer dello stesso account
  // pubblichi gli stessi annunci. Con un computer solo, senza rete, si va avanti.
  async function reserve(job) {
    if (job.params.options?.mode === 'publish') {
      try {
        const r = await rpc('agent_reserve', { p_job: job.id, p_keys: pendingKeys(job) });
        if (!r.ok) {
          if (r.error === 'unauthorized') return revoked();
          return finish(job, 'cancelled', { error: 'L’operazione non è più di questo computer' });
        }
        if (!alive(job)) return;
        for (const b of r.blocked) if (job.items[b.item_key]) patchItem(job.items[b.item_key], { status: 'skipped', problem: describeProblem(b.status === 'published' ? 'Già pubblicato in un’altra operazione' : 'Già pubblicato o in lavorazione su un altro computer') });
      } catch (e) {
        if (!e.network) throw e;
        if (S.devices > 1) return later(job, 'Aspetta la connessione, per non pubblicare due volte lo stesso annuncio');
      }
    }
    if (!pendingKeys(job).length) return finish(job, 'completed');
    setJob(job, { stage: 'launch' });
  }

  async function launch(job) {
    if (job.type === 'sync') {
      // Una scheda di DuoFind può star già leggendo per conto suo.
      const r = (await engine.snapshot()).reading?.now ? { busy: true } : await engine.sync();
      if (r.busy) return later(job, 'Aspetta la fine dell’aggiornamento già in corso');
      return void setJob(job, { status: 'running', stage: 'run', phase: 'Legge i profili e controlla gli annunci' });
    }
    if (job.type === 'verify') return void setJob(job, { status: 'running', stage: 'run', phase: 'Legge gli annunci recenti del profilo Vinted' });
    setJob(job, { phase: 'Avvia Duo AI' });
    const keys = pendingKeys(job);
    try {
      await engine.start({ jobId: job.id, options: { ...job.params.options, limit: keys.length }, keys: keys.map(queueKey), books: job.params.source?.category_id === '267' });
      S.engineAt = now();
      if (ENDED.has(job.status)) await engine.stop();
    } catch (e) { launchFailed(job, e); }
  }

  async function resumeRun(job, retryFailed) {
    setJob(job, { status: 'preparing', stage: 'resume', phase: 'Riprende il lotto', attention: null });
    try { await engine.resume({ retryFailed }); S.engineAt = now(); if (ENDED.has(job.status)) await engine.stop(); } catch (e) {
      if (ENDED.has(job.status)) return;
      // Il lotto del motore non c'è più (o è di un'altra operazione): si riparte dagli annunci rimasti.
      if (/non restano annunci|lotto interrotto/i.test(err(e))) return void setJob(job, { stage: 'reserve' });
      launchFailed(job, e);
    }
  }

  function launchFailed(job, e) {
    const message = err(e);
    if (ENDED.has(job.status)) return;
    if (/già (?:al lavoro|lavorando|avviando)/i.test(message)) return later(job, 'Aspetta che Duo AI sia libero');
    if (/avvio interrotto|verifica interrotta/i.test(message)) return void setJob(job, { status: 'paused', phase: null });
    if (/nessun annuncio in coda|non ha annunci pronti|non restano annunci/i.test(message)) {
      for (const it of Object.values(job.items)) if (it.status === 'pending') patchItem(it, { status: 'skipped', problem: describeProblem('Già su Vinted, oppure somiglia a un annuncio che c’è già') });
      return finish(job, 'completed', { result: { note: message } });
    }
    needHelp(job, { ...describeProblem(message, { stop: true }), actions: ['resume', 'cancel'] });
  }

  async function runVerify(job) {
    try {
      const r = await engine.verify();
      finish(job, 'completed', { result: { published: r.count || 0, to_check: r.possible?.length || 0, scanned: r.scanned || 0, note: r.warning || null } });
    } catch (e) { finish(job, 'failed', { error: err(e) }); }
  }

  /** Chiamata quando il documento nascosto ha finito un giro di aggiornamento. */
  async function backgroundDone(report = {}) {
    await load();
    const job = Object.values(S.jobs).find((j) => j.type === 'sync' && j.status === 'running');
    if (!job) return;
    if (report.error || report.cancelled) finish(job, report.cancelled ? 'cancelled' : 'failed', { error: report.error || 'Interrotto dal computer' });
    else finish(job, 'completed', { result: report.result || {} });
    await save(); tick();
  }

  function cancelNow(job, snap) {
    const run = snap.run;
    if (job.type === 'publish' && run?.running && (run.jobId === job.id || run.startedAt === job.batch)) {
      if (ops.has(job.id)) return;
      // A metà di «Carica» si aspetta l'esito: così non resta un annuncio incerto.
      if (run.phase === 'submitting' && now() - job.cancelAt < 3 * 60e3) { if (!run.pausing) op(job.id, () => engine.pause()); return; }
      op(job.id, () => engine.stop());
      return;
    }
    if (job.status === 'preparing' || job.type === 'sync') engine.abort();
    finish(job, 'cancelled');
  }

  // ---------------------------------------------------------- Aggiornare DuoFind

  const updating = () => ['waiting', 'running', 'restarting'].includes(S.update?.status);
  const setUpdate = (patch) => { S.update = { ...S.update, ...patch }; dirty(); };
  function endUpdate(status, level, message) {
    setUpdate({ status, phase: null, message, at: iso(serverNow()) });
    event(status === 'done' ? 'update_done' : 'update_failed', level, message);
  }

  async function driveUpdate() {
    if (ops.has('update')) return;
    const u = S.update;
    if (u.status === 'restarting') {
      // Dopo il riavvio risponde la versione nuova.
      if ((await info()).app_version === u.to) return endUpdate('done', 'success', `DuoFind è passato dalla versione ${u.from} alla ${u.to}`);
      if (now() - u.since > 3 * 60e3) endUpdate('failed', 'error', `DuoFind ${u.to} è sul computer ma non è ripartito: aprilo e premi «Riavvia»`);
      return;
    }
    if (now() < (u.notBefore || 0)) return;
    if (u.status === 'waiting') setUpdate({ status: 'running', phase: 'Si prepara' });
    op('update', async () => {
      const r = await engine.update(u.id, (phase) => { if (S.update.phase !== phase) { setUpdate({ phase: String(phase).slice(0, 200) }); tick(); } });
      if (r.busy) return setUpdate({ status: 'waiting', phase: null, notBefore: now() + 30e3 });
      if (r.error) return endUpdate('failed', 'error', `Aggiornamento non riuscito: ${r.error}`);
      if (r.latest) return endUpdate('done', 'info', `DuoFind ha già l’ultima versione (${r.latest})`);
      setUpdate({ status: 'restarting', from: r.from, to: r.to, since: now(), phase: 'Si riavvia' });
    });
  }

  // ---------------------------------------------------------- Comandi

  function receive(list) {
    for (const c of list) {
      const known = S.commands[c.id];
      if (known) { if (!['acknowledged', 'executing'].includes(known.status)) known.sent = null; continue; } // già visto: si rimanda solo l'esito
      const expired = Date.parse(c.expires_at) < serverNow();
      S.commands[c.id] = { ...c, at: now(), status: expired ? 'expired' : COMMANDS.includes(c.type) ? 'acknowledged' : 'failed', error: expired ? 'Arrivato troppo tardi' : COMMANDS.includes(c.type) ? null : 'Comando non previsto da questa versione di DuoFind' };
      dirty();
    }
  }

  const done = (result = null) => ({ status: 'completed', result });
  const failed = (error) => ({ status: 'failed', error });
  const wait = { status: 'executing' };
  const UPDATES_OFF = 'Su questo computer gli aggiornamenti dal telefono sono spenti';

  async function runCommands(snap) {
    for (const c of Object.values(S.commands).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
      if (!['acknowledged', 'executing'].includes(c.status)) continue;
      let r;
      try { r = now() - c.at > EXECUTING_LIMIT ? failed('Il computer non è riuscito a completarlo in tempo') : await execute(c, snap); } catch (e) { r = failed(err(e)); }
      if (r.status !== c.status) { Object.assign(c, r, { sent: null }); dirty(); }
      if (c.status !== 'executing') snap = Object.assign(snap, await engine.snapshot());
    }
  }

  async function execute(c, snap) {
    const p = c.payload || {};
    const job = S.jobs[c.job_id];
    const entry = S.queue.find((j) => j.id === c.job_id);
    switch (c.type) {
      case 'REQUEST_STATUS': S.sessionHash = ''; for (const j of Object.values(S.jobs)) if (!ENDED.has(j.status)) j.rev++; return done();
      case 'REFRESH_CATALOG': return once(c, () => pushCatalog(true));
      case 'REQUEST_SCREENSHOT':
        if (!C.screenshots) return failed('Le schermate sono spente su questo computer');
        return once(c, () => screenshot({ command: c, job: active(), reason: 'request' }));
      case 'CHECK_UPDATE':
        if (C.updates === false) return failed(UPDATES_OFF);
        return once(c, async () => { const u = await engine.checkUpdate(); return { note: u.info?.newer || u.restartNeeded ? `C’è DuoFind ${u.restartNeeded ? u.disk : u.info.version}` : `DuoFind ha già l’ultima versione (${u.current})` }; });
      case 'INSTALL_UPDATE':
        if (C.updates === false) return failed(UPDATES_OFF);
        if (!updating()) { S.update = { id: `update:${c.id}`, status: 'waiting', at: iso(serverNow()) }; event('update_requested', 'info', 'Aggiornamento di DuoFind chiesto dal telefono'); }
        return done({ note: snap.run?.running || snap.background?.open || snap.reading?.now || ['preparing', 'running'].includes(active()?.status) ? 'Parte appena finisce il lavoro in corso' : null });
      case 'START_JOB':
        if (job) return done({ note: 'Già avviata' });
        if (!entry) return failed('L’operazione non è più in coda');
        if (!S.startNow.includes(entry.id)) S.startNow.push(entry.id);
        return done({ note: active() ? 'Parte appena finisce quella in corso' : null });
      case 'CANCEL_JOB':
        if (!job) { closeUnknown(c.job_id, 'cancelled'); return done(); }
        if (ENDED.has(job.status)) return job.status === 'cancelled' ? done() : failed('Era già finita');
        if (!job.cancelling) { setJob(job, { cancelling: true, cancelAt: now(), phase: 'Si ferma' }); }
        cancelNow(job, snap);
        return ENDED.has(job.status) ? done() : wait;
      case 'PAUSE_JOB':
        if (!job || ENDED.has(job.status)) return failed('L’operazione non è in corso');
        if (job.status === 'paused') return done({ paused: true });
        if (job.status === 'preparing') { engine.abort(); setJob(job, { status: 'paused', phase: null }); event('job_paused', 'info', `${job.title}: in pausa`, { job }); return done({ paused: true }); }
        if (!snap.run?.running) return failed(job.type === 'publish' ? 'Il lotto è già fermo' : 'Questa operazione non si può mettere in pausa');
        if (!snap.run.pausing) await engine.pause();
        return wait;
      case 'RESUME_JOB':
        if (!job) return failed('L’operazione non è su questo computer');
        if (job.status === 'running') return done();
        if (ENDED.has(job.status)) return failed('L’operazione è già finita');
        if (job.status === 'preparing') return done({ note: job.phase });
        if (job.stage && job.stage !== 'run') setJob(job, { status: 'preparing', attention: null, phase: 'Riprende' });
        else if (job.batch !== snap.run?.startedAt || !(snap.run.canResume || p.retry_failed && snap.run.canRecover)) {
          const keys = p.retry_failed ? retryable(job) : [];
          if (!pendingKeys(job).length && !keys.length) return failed('Non restano annunci da fare. Correggi quelli saltati e usa «Riprova».');
          if (keys.length) relaunch(job, keys); else setJob(job, { status: 'preparing', stage: 'reserve', attention: null });
        } else {
          if (p.retry_failed) for (const k of retryable(job)) patchItem(job.items[k], { status: 'pending', problem: null });
          setJob(job, { status: 'preparing', stage: 'resume', attention: null });
          op(job.id, () => resumeRun(job, p.retry_failed === true));
        }
        return done();
      case 'SKIP_ITEM': return skipItem(job, p.item_key, snap);
      case 'UPDATE_ITEM': return updateItem(job, p, snap);
      case 'RETRY_ITEM': return retryItem(c, job, p, snap);
      case 'RETRY_FAILED_ITEMS': {
        if (!job) return failed('L’operazione non è più su questo computer');
        const keys = retryable(job);
        if (!keys.length) return failed('Non ci sono annunci da riprovare');
        return retryKeys(job, keys, snap);
      }
      default: return failed('Comando non previsto');
    }
  }

  // Operazione di cui qui non c'è (più) niente: si dice com'è finita, e basta.
  function closeUnknown(id, status, error) {
    const entry = S.queue.find((j) => j.id === id);
    S.queue = S.queue.filter((j) => j.id !== id);
    S.jobs[id] = { id, origin: 'remote', type: entry?.type || 'publish', title: entry?.title || TITLES.publish, params: {}, items: {}, status, error, finished_at: iso(serverNow()), rev: 1 };
    dirty();
  }

  // Un lavoro lungo legato a un comando: si avvia una volta e si aspetta.
  function once(c, fn) {
    if (c.outcome) return c.outcome;
    const id = `cmd:${c.id}`;
    if (!ops.has(id)) {
      if (c.begun) return failed('Interrotto dal riavvio di DuoFind: rimandalo');
      c.begun = true;
      op(id, async () => { try { c.outcome = done(await fn() ?? null); } catch (e) { c.outcome = failed(err(e)); } });
    }
    return wait;
  }

  const busyWith = (snap, key) => snap.run?.running && snap.run.key === queueKey(key) && ['filling', 'submitting'].includes(snap.run.phase);
  const retryable = (job) => Object.values(job.items).filter((i) => i.status === 'failed').map((i) => i.key);

  async function skipItem(job, key, snap) {
    const item = job?.items[key];
    if (!item) return failed('L’annuncio non è in questa operazione');
    if (item.status === 'completed') return failed('È già stato pubblicato');
    if (item.status === 'attention') return failed('Prima va chiarito se è stato pubblicato');
    if (busyWith(snap, key)) return failed('DuoFind lo sta compilando proprio adesso: riprova fra un momento');
    await engine.editQueue(queueKey(key), { autoError: SKIPPED_BY_USER });
    if (patchItem(item, { status: 'skipped', phase: null, problem: describeProblem(SKIPPED_BY_USER) })) event('item_skipped', 'info', `Saltato da te: ${item.title}`, { job, item });
    return done();
  }

  async function updateItem(job, p, snap) {
    const item = job?.items[p.item_key];
    if (!item) return failed('L’annuncio non è in questa operazione');
    if (item.status === 'completed') return failed('È già stato pubblicato');
    if (item.status === 'attention') return failed('Prima va chiarito se è stato pubblicato');
    if (busyWith(snap, item.key)) return failed('DuoFind lo sta compilando proprio adesso: riprova fra un momento');
    if (p.patch.category && job.params?.options?.category) return failed('Questa operazione usa una categoria uguale per tutti gli annunci');
    const q = snap.queue.find((x) => x.key === queueKey(item.key));
    if (!q || q.status !== 'pending') return failed('L’annuncio non è più nella coda del computer');
    const { title, price, category, ...rest } = p.patch;
    const params = { ...(q.parametri || {}), ...rest };
    if (price) params.price = params.priceFixed = String(price);
    if (category) { params.categoryFinal = category; params.categoryPath = category.split(/\s*>\s*/); }
    await engine.editQueue(q.key, { parametri: params, ...(title ? { title: title.trim() } : {}), lastPrepareSignature: '' });
    patchItem(item, { ...(title ? { title: title.trim() } : {}), ...(price ? { price_cents: Math.round(price * 100) } : {}), ...(category ? { category } : {}) });
    event('item_updated', 'info', `Dati corretti da te: ${item.title}`, { job, item, data: { fields: Object.keys(p.patch) } });
    return p.retry && ['failed', 'skipped'].includes(item.status) ? retryKeys(job, [item.key], snap) : done();
  }

  async function retryItem(c, job, p, snap) {
    const item = job?.items[p.item_key];
    if (!item) return failed('L’annuncio non è in questa operazione');
    if (item.status === 'completed') return failed('È già stato pubblicato');
    if (item.status === 'pending' || item.status === 'running') return done({ note: 'È già in lavorazione' });
    if (item.status === 'attention') {
      if (snap.run?.running) return failed('Metti prima in pausa il lotto: per verificarlo serve la pagina di Vinted');
      // Prima si guarda sul profilo: la risposta persa può nascondere una pubblicazione riuscita.
      if (!c.checked) {
        const r = once(c, async () => {
          const review = await engine.verify();
          const q = (await engine.snapshot()).queue.find((x) => x.key === queueKey(item.key));
          const hit = q?.status === 'published' ? { url: q.vintedListingUrl } : (review.possible || []).find((x) => x.key === queueKey(item.key));
          return { found: Boolean(hit), url: hit?.url || null, warning: review.warning || null };
        });
        if (r.status === 'executing' || r.status === 'failed') return r;
        c.checked = r.result; c.outcome = null;
      }
      if (c.checked.found) {
        patchItem(item, { status: 'completed', phase: null, target_url: c.checked.url || undefined, problem: null });
        await engine.editQueue(queueKey(item.key), { status: 'published', autoError: '', ...(c.checked.url ? { vintedListingUrl: c.checked.url } : {}) });
        event('item_completed', 'success', `Trovato su Vinted, non lo ripubblico: ${item.title}`, { job, item });
        return done({ found: true, url: c.checked.url });
      }
      if (c.checked.warning) return failed(`Non sono riuscito a verificare: ${c.checked.warning}`);
      if (p.confirmed_absent !== true) {
        patchItem(item, { problem: { ...item.problem, checked_at: iso(serverNow()), found: false } });
        return failed('Non lo trovo fra gli ultimi annunci del profilo. Guarda anche tu su Vinted e, se non c’è, conferma per ripubblicarlo');
      }
    }
    return retryKeys(job, [item.key], snap, item.status === 'attention');
  }

  async function retryKeys(job, keys, snap, uncertain = false) {
    if (snap.run?.running && job.batch === snap.run.startedAt) {
      // Il pilota scrive il proprio stato mentre lavora: si riprova a fine lotto.
      if (uncertain) return failed('Metti prima in pausa il lotto');
      setJob(job, { retryLater: [...new Set([...(job.retryLater || []), ...keys])] });
      return done({ note: 'Lo riprovo alla fine del lotto in corso' });
    }
    if (job.status === 'preparing') return done({ note: job.phase });
    await engine.retryKeys(keys.map(queueKey), { uncertain });
    const rest = ENDED.has(job.status) ? [] : pendingKeys(job);
    relaunch(job, [...new Set([...rest, ...keys])]);
    event('job_retry', 'info', `${job.title}: riprova ${keys.length === 1 ? `«${job.items[keys[0]].title}»` : `${keys.length} annunci`}`, { job });
    return done({ note: active() === job ? null : 'Riparte appena finisce l’operazione in corso' });
  }

  // ---------------------------------------------------------- Schermate e catalogo

  function shoot(what) { op('shot', () => screenshot(what)); }
  async function screenshot({ command, job, item, reason }) {
    const at = iso(serverNow());
    const blob = await engine.screenshot();
    const slot = await rpc('agent_artifact', { p_info: { command_id: command?.id, job_id: job?.id, item_key: item?.key, reason, captured_at: at } });
    if (!slot.ok) throw new Error(slot.message || 'Schermata rifiutata');
    await api(C).upload(slot.bucket, slot.path, blob);
    await rpc('agent_artifact_done', { p_id: slot.id, p_bytes: blob.size });
    return { artifact_id: slot.id };
  }

  async function pushCatalog(force = false) {
    const { items, meta } = await engine.catalog();
    const saved = (await store.get([CATALOG_KEY]))[CATALOG_KEY] || {};
    const old = saved.device === C.device_id && !(force && now() - (saved.full || 0) > 24 * 3600e3) ? saved.items : null;
    const next = {}; const changed = [];
    for (const it of items) { next[it.item_key] = hash(it); if (old?.[it.item_key] !== next[it.item_key]) changed.push(it); }
    const removed = Object.keys(old || {}).filter((k) => !(k in next));
    const metaHash = hash(meta);
    for (let i = 0; i === 0 || i < changed.length || i < removed.length; i += 400) {
      const part = changed.slice(i, i + 400); const gone = removed.slice(i, i + 400);
      const withMeta = i === 0 && (!old || saved.meta !== metaHash || force);
      if (!part.length && !gone.length && !withMeta && old) break;
      const r = await rpc('agent_catalog', { p_items: part, p_removed: gone, ...(withMeta ? { p_meta: { ...meta, at: iso(serverNow()) } } : {}), p_reset: i === 0 && !old });
      if (r.error === 'unauthorized') return revoked();
    }
    await store.set({ [CATALOG_KEY]: { device: C.device_id, items: next, meta: metaHash, full: old ? saved.full : now() } });
    S.catalogAt = now();
    return { items: items.length, changed: changed.length + removed.length };
  }

  // ---------------------------------------------------------- 3. Sincronizzare

  const rpc = (name, args) => api(C).rpc(name, { p_device: C.device_id, p_secret: C.secret, ...args });

  function sessionRow(snap) {
    const job = active();
    const run = snap.run?.running ? snap.run : null;
    const current = job && Object.values(job.items).find((i) => i.status === 'running');
    const est = job ? estimate(job, job.params?.options?.pauseSec) : null;
    const c = job ? counts(job) : null;
    const phase = !job ? null : job.status === 'preparing' ? 'preparing' : current ? current.phase : run?.phase || null;
    const reading = snap.reading?.now;
    const local = !job && (snap.background?.open || reading);
    const status = !job ? (local ? 'processing' : waiting().length ? 'waiting' : 'idle')
      : { attention: 'attention', paused: 'paused', running: 'processing', preparing: 'processing' }[job.status];
    return {
      id: S.session.id, started_at: S.session.started_at, status,
      engine: job?.attention?.code === 'stalled' ? 'stalled' : run ? 'running' : job?.status === 'attention' ? 'blocked' : 'idle',
      operation: job ? job.title : local ? READING[reading?.kind] || TITLES.sync : null, job_id: job?.id ?? null,
      marketplaces: job ? (job.type === 'publish' ? ['ebay', 'vinted'] : job.type === 'verify' ? ['vinted'] : job.type === 'prepare' ? ['ebay'] : ['ebay', 'vinted']) : [],
      activity: { ...(snap.reading ? { reading: snap.reading } : {}), ...(current ? { key: current.key, title: current.title, price_cents: current.price_cents, category: current.category, image_url: current.image_url, images: current.images, images_done: snap.stage?.key === queueKey(current.key) ? snap.stage.photos ?? null : null, phase, phase_label: phaseLabel(phase), since: current.started_at, source: 'ebay', target: 'vinted', mode: job.params?.options?.mode || null }
        : { phase, phase_label: job?.phase || phaseLabel(phase), next_at: run?.phase === 'waiting' && run.nextAt > now() ? iso(run.nextAt + (S.clock || 0)) : null }) },
      progress: job ? { ...c, ...est, started_at: job.started_at } : {},
      attention: job?.attention || null, last_error: S.lastError?.message || null, last_error_at: S.lastError?.at || null,
      engine_event_at: S.engineAt ? iso(S.engineAt + (S.clock || 0)) : null,
    };
  }

  function jobRow(job) {
    const c = counts(job);
    return {
      id: job.id, origin: job.origin, type: job.type, title: job.title, ...(job.origin === 'local' ? { params: job.params } : {}), status: job.status, phase: job.phase || null,
      ...c, attempts: job.attempts || 0, result: job.result ?? null, error: job.error || null, attention: job.attention || null, started_at: job.started_at, finished_at: job.finished_at || null,
      ...(job.lease_token ? { lease_token: job.lease_token } : {}), summary: summary(job),
    };
  }
  const itemRow = (job, i) => ({
    job_id: job.id, item_key: i.key, ordinal: i.ordinal, title: i.title, price_cents: i.price_cents, category: i.category, image_url: i.image_url, images: i.images, mode: job.type === 'publish' ? job.params?.options?.mode : undefined,
    status: i.status, phase: i.phase, problem: i.problem, attempts: i.attempts, source_url: i.source_url, target_url: i.target_url, started_at: i.started_at, finished_at: i.finished_at,
  });

  function payload(snap, device) {
    const session = sessionRow(snap);
    const h = hash({ ...session, engine_event_at: null });
    const withSession = h !== S.sessionHash || now() - S.sessionAt > SESSION_EVERY;
    // Degli annunci ancora da fare si mandano i primi 300: i conteggi li coprono tutti.
    const items = [];
    for (const job of Object.values(S.jobs)) for (const i of Object.values(job.items)) if (i.dirty && items.length < 300 && !(i.status === 'pending' && i.ordinal >= 300)) items.push([job, i]);
    const events = S.events.slice(0, 200);
    const commands = Object.values(S.commands).filter((c) => c.sent !== c.status).slice(0, 100);
    // Con un annuncio cambiano anche i conteggi della sua operazione.
    const jobs = Object.values(S.jobs).filter((j) => j.rev !== j.sentRev || items.some(([job]) => job === j)).slice(0, 50);
    const deviceHash = hash(device);
    return {
      body: {
        heartbeat: C.heartbeat || 30, ...(deviceHash !== S.deviceHash ? { device } : {}), ...(withSession ? { session } : {}), jobs: jobs.map(jobRow), items: items.map(([j, i]) => itemRow(j, i)), events,
        commands: commands.map((c) => ({ id: c.id, status: c.status, result: c.result ?? null, error: c.error || null })), known: S.queue.filter((j) => j.assigned && !j.delivered).map((j) => j.id), queue_rev: S.queueRev,
      },
      sent() {
        if (withSession) { S.sessionHash = h; S.sessionAt = now(); }
        S.deviceHash = deviceHash;
      },
      marks: [
        ...jobs.map((j) => { const rev = j.rev; return () => { j.sentRev = rev; }; }),
        // «sending» torna true se l'annuncio cambia mentre la richiesta è in viaggio.
        ...items.map(([, i]) => { i.dirty = 'sending'; return () => { if (i.dirty === 'sending') i.dirty = false; }; }),
        () => { const ids = new Set(events.map((e) => e.id)); S.events = S.events.filter((e) => !ids.has(e.id)); },
        ...commands.map((c) => { const status = c.status; return () => { c.sent = status; }; }),
      ],
    };
  }

  function apply(r) {
    S.clock = Math.abs(Date.parse(r.server_time) - now()) > 2000 ? Date.parse(r.server_time) - now() : 0;
    S.devices = r.devices || 1;
    if (r.queue) { S.queue = r.queue; S.queueRev = r.queue_rev; }
    const commandIds = new Set(r.commands.map((c) => c.id));
    receive(r.commands);
    for (const [id, c] of Object.entries(S.commands)) if (!commandIds.has(id) && c.sent === c.status && !['acknowledged', 'executing'].includes(c.status) && now() - c.at > 864e5) delete S.commands[id];
    for (const id of [...(r.lost || []), ...(r.cancelled || [])]) {
      const job = S.jobs[id];
      if (!job) continue;
      if (ENDED.has(job.status)) { job.sentRev = job.rev; for (const i of Object.values(job.items)) i.dirty = false; continue; }
      setJob(job, { cancelling: true, cancelAt: now() });
      event('job_lost', 'warning', `${job.title}: chiusa dal sito, la fermo anche qui`);
    }
    for (const id of r.open || []) if (!S.jobs[id] && !ops.has(id)) closeUnknown(id, 'failed', 'Questo computer non ha più i dati dell’operazione');
    prune();
  }

  function prune() {
    const ended = Object.values(S.jobs).filter((j) => ENDED.has(j.status) && j.sentRev === j.rev).sort((a, b) => String(b.finished_at).localeCompare(String(a.finished_at)));
    for (const j of ended.slice(KEEP_JOBS)) { delete S.jobs[j.id]; savedItems.delete(j.id); store.remove?.([ITEMS_PREFIX + j.id]); }
  }

  const isDirty = () => S.events.length > 0 || Object.values(S.jobs).some((j) => j.rev !== j.sentRev) || Object.values(S.commands).some((c) => c.sent !== c.status);
  function nextSync() {
    if (S.nextTry > now()) return S.nextTry;
    const gap = S.urgency >= 2 ? 2000 : S.urgency === 1 ? 10000 : (C.heartbeat || 30) * 1000;
    return S.lastSync + Math.min(gap, (C.heartbeat || 30) * 1000);
  }

  async function sync(snap) {
    const device = await info();
    if (S.update && device.capabilities) {
      const { status, from, to, phase, message, at } = S.update;
      device.capabilities = { ...device.capabilities, update: { ...device.capabilities.update, job: { status, from, to, phase, message, at } } };
    }
    const p = payload(snap, device);
    const level = S.urgency; S.urgency = 0; S.lastSync = now();
    let r;
    try { r = await rpc('agent_sync', { p: p.body }); } catch (e) {
      S.urgency = level; S.fails++;
      if (!e.network) {
        // Una richiesta che il server rifiuta non deve bloccare per sempre le altre.
        log('sincronizzazione rifiutata', e);
        if (++S.rejects >= 3) { p.marks.forEach((m) => m()); p.sent(); S.rejects = 0; event('sync_rejected', 'warning', `Un aggiornamento non è stato accettato dal server: ${err(e)}`); }
      }
      S.error = err(e);
      S.nextTry = now() + Math.min(5 * 60e3, 5000 * 2 ** Math.min(6, S.fails - 1)) * (0.8 + random() * 0.4);
      return false;
    }
    if (!r.ok) { if (r.error === 'unauthorized') revoked(); return false; }
    p.marks.forEach((m) => m()); p.sent();
    const gap = S.lastOk ? now() - S.lastOk : 0;
    Object.assign(S, { fails: 0, nextTry: 0, rejects: 0, error: null, lastOk: now() });
    if (gap > 3 * 60e3) event('reconnected', 'info', `Collegamento ripristinato dopo ${Math.round(gap / 60e3)} minuti${S.dropped ? `; ${S.dropped} eventi minori non sono stati conservati` : ''}`);
    S.dropped = 0;
    apply(r);
    if (Object.values(S.jobs).some((j) => Object.values(j.items).some((i) => i.dirty && !(i.status === 'pending' && i.ordinal >= 300)))) dirty(2);
    return true;
  }

  // Revocato dal sito: si dimentica il segreto. Il lavoro in corso continua.
  function revoked() {
    C = { url: C.url, key: C.key, siteUrl: C.siteUrl, name: C.name, enabled: false, revoked: true };
    S.queue = []; S.queueRev = ''; S.startNow = [];
    saveConfig(); engine.connection?.(null);
  }

  // ---------------------------------------------------------- Il giro

  async function cycle() {
    await load();
    if (!C.enabled || !C.secret) return;
    // Chrome o l'estensione sono ripartiti: sessione nuova, il motore ha tempo per farsi vivo.
    if (await engine.fresh()) { newSession(); S.restarted = now(); S.engineAt = now(); S.nextTry = 0; }
    for (let i = 0; i < 6; i++) {
      const snap = await engine.snapshot();
      if (snap.moved) return;
      observe(snap);
      await runCommands(snap);
      observe(snap);
      await advance(snap);
      await save();
      const restart = S.update?.status === 'restarting' && !S.update.launched;
      if (now() < nextSync() && !(restart && S.nextTry > now())) break;
      const ok = await sync(await engine.snapshot());
      // Il riavvio arriva dopo averlo raccontato al telefono; senza rete si riparte lo stesso.
      if (restart) { S.update.launched = true; await save(); await engine.restart(); return; }
      await save();
      if (!ok || !(S.urgency >= 2 || Object.values(S.commands).some((c) => c.status === 'acknowledged'))) break;
    }
    if (S.fails === 0 && S.lastOk && now() - S.catalogAt > CATALOG_EVERY && !ops.has('catalog')) { S.catalogAt = now(); op('catalog', () => pushCatalog()); }
    if (C.enabled) {
      const timed = waiting().map((j) => Date.parse(j.run_at)).filter((t) => t > serverNow()).map((t) => t - (S.clock || 0));
      const later = [active()?.notBefore, S.claimAfter].filter((t) => t > now());
      schedule(Math.max(500, Math.min(nextSync(), ...timed, ...later) - now()));
    }
  }

  function tick() {
    if (ticking) { again = true; return ticking; }
    ticking = (async () => {
      do { again = false; try { await cycle(); } catch (e) { log('giro', e); } } while (again);
    })().finally(() => { ticking = null; });
    return ticking;
  }

  return {
    tick,
    backgroundDone,
    idle: async () => { while (ticking || ops.size) { await (ticking || Promise.all([...ops.values()])); } },
    async ring() { await load(); S.lastSync = 0; S.nextTry = 0; S.claimAfter = 0; dirty(); return tick(); },
    async configure(patch) { await load(); C = { ...C, ...patch }; await saveConfig(); dirty(); },
    async reset(config) { await load(); C = config; S = null; await saveConfig(); await store.set({ [STATE_KEY]: null, [CATALOG_KEY]: null }); await load(); },
    async config() { await load(); return C; },
    async view() {
      await load();
      const { secret, wake_topic, ...config } = C;
      const job = active();
      return { ...config, paired: Boolean(secret), lastSync: S.lastOk || null, fails: S.fails, error: S.error || null, buffered: S.events.length, waiting: waiting().length, active: job ? { title: job.title, status: job.status, ...counts(job) } : null };
    },
    debug: () => ({ C, S }),
    dirty: isDirty,
  };
}
