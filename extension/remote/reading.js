/*
  A che punto sono le letture dell'archivio: profili, controllo degli annunci,
  foto, «Sincronizzazione completa». Le raccontano il documento nascosto o la
  scheda di DuoFind (app/js/services/reading-report.js); qui si tiene l'ultima
  situazione e la si prepara per il telefono. Verso Supabase vanno solo numeri,
  nomi pubblici dei profili e frasi di stato: nessun annuncio.
*/
const KEY = 'duofindReading'; // in chrome.storage.session: vive quanto il browser
const SITES = ['ebay', 'vinted'];
const STEPS = ['avvio', 'profili', 'pagine', 'foto', 'annunci', 'analisi'];
const n = (v) => Math.max(0, Math.round(Number(v) || 0));
const line = (v, max = 200) => String(v ?? '').slice(0, max);

const profileRow = (p) => ({ site: SITES.includes(p.site) ? p.site : 'ebay', name: line(p.name, 80), state: ['waiting', 'reading', 'done', 'partial'].includes(p.state) ? p.state : 'waiting', found: n(p.found), total: p.total == null ? null : n(p.total) });

export function cleanReading(r = {}) {
  return {
    id: line(r.id, 60), kind: ['update', 'full', 'check'].includes(r.kind) ? r.kind : 'update', manual: Boolean(r.manual), step: STEPS.includes(r.step) ? r.step : 'avvio', phase: line(r.phase),
    done: n(r.done), total: n(r.total), stopping: Boolean(r.stopping), profiles: (Array.isArray(r.profiles) ? r.profiles : []).slice(0, 12).map(profileRow),
    ...(r.to_read ? { read: n(r.read), to_read: n(r.to_read) } : {}), ...(r.left_ms ? { left_ms: n(r.left_ms) } : {}), ...(r.photos ? { photos: n(r.photos), bytes: n(r.bytes) } : {}),
  };
}

/**
 * Com'è andata l'ultima volta, dai riepiloghi che DuoFind salva già.
 * @param {{profiles: {site: string, name: string, label: string}[], lastSync: object, lastUpdate: object, lastAttempt: string, lastFull: object, auto: boolean, everyHours: number}} p
 */
export function readingFacts({ profiles = [], lastSync, lastUpdate, lastAttempt, lastFull, auto = true, everyHours = 24 }) {
  const last = Math.max(Date.parse(lastUpdate?.at) || 0, Date.parse(lastAttempt) || 0);
  return {
    profiles: profiles.slice(0, 12).map(({ site, name, label }) => {
      const r = lastSync?.platforms?.[site]?.profiles?.find((x) => x.label === label);
      return { site, name: line(name, 80), state: !r ? 'waiting' : r.complete ? 'done' : 'partial', found: n(r?.found), total: r?.total ?? null, ...(r?.error ? { error: line(r.error, 300) } : {}) };
    }),
    read_at: lastSync?.at || null,
    next_at: auto && profiles.length && last ? new Date(Math.min(last + everyHours * 3600e3, Date.parse(lastUpdate?.resumeAt) || Infinity)).toISOString() : null,
    auto: Boolean(auto),
    full: lastFull ? { at: lastFull.at, done: n(lastFull.done), total: n(lastFull.total), unread: n(lastFull.unread), complete: Boolean(lastFull.complete), cancelled: Boolean(lastFull.cancelled), stop: line(Object.values(lastFull.stops || {})[0], 300) || null } : null,
  };
}

/**
 * @param {{store: object, alive: (doc: string) => Promise<boolean>, facts: () => Promise<object>, changed: () => void, now?: () => number}} p
 *  - store: chrome.storage.session; alive: se la pagina che racconta è ancora aperta
 */
export function createReading({ store, alive, facts, changed, now = () => Date.now() }) {
  let seen = null; // riepiloghi già letti dall'archivio
  const current = async () => (await store.get(KEY))[KEY] || null;
  return {
    async progress(reading, doc) {
      const old = await current(); const row = cleanReading(reading);
      await store.set({ [KEY]: { doc, row: { ...row, started_at: old?.row.id === row.id ? old.row.started_at : new Date(now()).toISOString() } } });
      changed();
      return { ok: true };
    },
    async end(id) {
      if ((await current())?.row.id === id) await store.remove(KEY);
      seen = null; changed();
      return { ok: true };
    },
    async view() {
      const saved = await current();
      // Scheda chiusa a metà: non c'è più nessuno che legge.
      const open = saved && await alive(saved.doc);
      if (saved && !open) { await store.remove(KEY); seen = null; }
      if (!seen || seen.until < now()) seen = { value: await facts().catch(() => ({})), until: now() + 60e3 };
      return { ...seen.value, now: open ? saved.row : null };
    },
  };
}
