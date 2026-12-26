// Il passo delle letture: un solo ritmo per sito, uguale per tutto DuoFind
// (elenchi, singoli annunci, sincronizzazione completa) e salvato su disco,
// così vale anche se Chrome spegne e riaccende il service worker.
//
//  - fra una partenza e l'altra c'è una pausa; gli annunci possono stare
//    aperti insieme (parallel), le pagine dell'elenco vanno una alla volta;
//  - al primo rifiuto del sito (HTTP 429 o 403) non si insiste: DuoFind non
//    apre più niente su quel sito per mezz'ora, poi un'ora, due, quattro.
// Serve a pesare poco sul sito, non a nascondersi: nessun trucco.

export const PACE = 'duofindPace';
export const MIN_GAP_MS = 2000;
const HOUR = 3600e3;
const REST_MIN = [30, 60, 120, 240];
const CALM_PAGES = 30; // pagine di fila andate bene: i rifiuti di prima non contano più

/** @param {{store: {get: Function, set: Function}, now?: Function, sleep?: Function}} p store: chrome.storage.local */
export function createPace({ store, now = Date.now, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const chain = new Map();
  let writing = Promise.resolve(); // una scrittura alla volta: più pagine finiscono insieme
  const all = async () => (await store.get(PACE))[PACE] || {};
  const row = async (site) => ({ nextAt: 0, until: 0, refusals: 0, calm: 0, ...(await all())[site] });
  const update = (site, change) => {
    const mine = writing.catch(() => {}).then(async () => {
      const s = await row(site); change(s);
      await store.set({ [PACE]: { ...(await all()), [site]: { nextAt: s.nextAt, until: s.until, refusals: s.refusals, calm: s.calm } } });
      return s;
    });
    writing = mine;
    return mine;
  };

  /** Aspetta il momento di partire; restituisce il rifiuto se adesso non si può. */
  async function start(site, gapMs) {
    let s = await row(site);
    const resting = () => (s.until > now() ? { status: 429, resting: true, retryAfterMs: s.until - now() } : null);
    if (resting()) return { no: resting() };
    // L'orologio può essere tornato indietro: mai più della pausa chiesta.
    const wait = Math.min(s.nextAt - now(), gapMs);
    if (wait > 0) await sleep(wait);
    s = await row(site);
    if (resting()) return { no: resting() };
    const at = now();
    await update(site, (x) => { x.nextAt = at + gapMs; });
    return { at };
  }

  async function finish(site, at, r, gapMs, alone) {
    let out = r;
    await update(site, (s) => {
      // Una pagina alla volta: la pausa parte da quando è stata letta.
      if (alone) s.nextAt = now() + gapMs;
      if (r?.refused) {
        // Le pagine già aperte quando è arrivato il primo rifiuto non allungano l'attesa.
        const already = s.until > at;
        if (!already) s.refusals = Math.min(s.refusals + 1, REST_MIN.length);
        s.calm = 0;
        s.until = Math.max(s.until, now() + Math.max(already ? 0 : REST_MIN[s.refusals - 1] * 60e3, Math.min(Number(r.retryAfterMs) || 0, 24 * HOUR)));
        out = { ...r, resting: true, retryAfterMs: s.until - now() };
      } else if (r?.status === 200 && ++s.calm >= CALM_PAGES) s.refusals = 0;
    });
    return out;
  }

  return {
    /**
     * Apre una pagina quando è il suo turno. job() restituisce { status, refused? };
     * se non si può aprire niente risponde subito { status: 429, resting, retryAfterMs }.
     * parallel: la prossima può partire mentre questa è ancora aperta.
     */
    run(site, job, { gapMs = MIN_GAP_MS, parallel = false } = {}) {
      const gap = Math.min(120000, Math.max(MIN_GAP_MS, Number(gapMs) || 0));
      const before = (chain.get(site) || Promise.resolve()).catch(() => {});
      const started = before.then(() => start(site, gap));
      const done = started.then(async ({ no, at }) => {
        if (no) return no;
        let r;
        try { r = await job(); } catch (error) { await finish(site, at, null, gap, !parallel); throw error; }
        return finish(site, at, r, gap, !parallel);
      });
      chain.set(site, parallel ? started : done);
      return done;
    },
    async state(site) { const s = await row(site); return { until: s.until > now() ? s.until : 0 }; },
  };
}
