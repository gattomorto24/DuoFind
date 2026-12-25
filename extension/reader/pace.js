// Il passo delle letture: un solo ritmo per sito, uguale per tutto DuoFind
// (elenchi, singoli annunci, sincronizzazione completa) e salvato su disco,
// così vale anche se Chrome spegne e riaccende il service worker.
//
//  - una pagina alla volta, con una pausa vera fra l'una e l'altra;
//  - un tetto di pagine all'ora: arrivati lì ci si ferma da soli;
//  - al primo rifiuto del sito (HTTP 429 o 403) non si insiste: DuoFind non
//    apre più niente su quel sito per mezz'ora, poi un'ora, due, quattro;
//  - dopo un rifiuto si ricorda quante pagine il sito aveva concesso e per un
//    giorno sta sotto quella misura.
// Serve a pesare poco sul sito, non a nascondersi: nessun trucco.

export const PACE = 'duofindPace';
export const MIN_GAP_MS = 5000;
export const HOUR_MAX = 240;
const HOUR = 3600e3;
const REST_MIN = [30, 60, 120, 240];
const CALM_PAGES = 30; // pagine di fila andate bene: i rifiuti di prima non contano più

/** @param {{store: {get: Function, set: Function}, now?: Function, sleep?: Function}} p store: chrome.storage.local */
export function createPace({ store, now = Date.now, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) }) {
  const chain = new Map();
  const all = async () => (await store.get(PACE))[PACE] || {};
  const save = async (site, row) => store.set({ [PACE]: { ...(await all()), [site]: row } });
  const row = async (site) => ({ opened: [], nextAt: 0, until: 0, refusals: 0, calm: 0, limit: null, ...(await all())[site] });
  const recent = (s) => s.opened.filter((t) => t > now() - HOUR && t <= now());
  const hourly = (s) => (s.limit && s.limit.until > now() ? Math.min(HOUR_MAX, s.limit.pages) : HOUR_MAX);

  /** Perché adesso non si può aprire niente, oppure null. */
  function hold(s) {
    if (s.until > now()) return { status: 429, resting: true, retryAfterMs: s.until - now() };
    const last = recent(s);
    if (last.length >= hourly(s)) return { status: 429, own: true, retryAfterMs: Math.max(1000, last[last.length - hourly(s)] + HOUR - now()) };
    return null;
  }

  async function turn(site, job, gapMs) {
    let s = await row(site);
    const no = hold(s);
    if (no) return no;
    // L'orologio può essere tornato indietro: mai più della pausa chiesta.
    const wait = Math.min(s.nextAt - now(), gapMs);
    if (wait > 0) await sleep(wait);
    s = await row(site);
    const at = now();
    await save(site, { ...s, opened: [...recent(s), at], nextAt: at + gapMs });
    let r;
    try { r = await job(); } finally {
      s = await row(site);
      s.nextAt = now() + gapMs; // la pausa parte da quando la pagina è stata letta
      if (r?.refused) {
        const got = recent(s).length;
        s.refusals = Math.min(s.refusals + 1, REST_MIN.length); s.calm = 0;
        s.until = now() + Math.max(REST_MIN[s.refusals - 1] * 60e3, Math.min(Number(r.retryAfterMs) || 0, 24 * HOUR));
        s.limit = { pages: Math.max(20, Math.floor(got * 0.7)), until: now() + 24 * HOUR };
        r = { ...r, resting: true, retryAfterMs: s.until - now() };
      } else if (r?.status === 200 && ++s.calm >= CALM_PAGES) s.refusals = 0;
      await save(site, s);
    }
    return r;
  }

  return {
    /**
     * Apre una pagina quando è il suo turno. job() restituisce { status, refused? };
     * se non si può aprire niente risponde subito { status: 429, resting|own, retryAfterMs }.
     */
    run(site, job, { gapMs = MIN_GAP_MS } = {}) {
      const gap = Math.min(120000, Math.max(MIN_GAP_MS, Number(gapMs) || 0));
      const mine = (chain.get(site) || Promise.resolve()).catch(() => {}).then(() => turn(site, job, gap));
      chain.set(site, mine);
      return mine;
    },
    async state(site) { const s = await row(site); return { hour: recent(s).length, max: hourly(s), until: s.until > now() ? s.until : 0 }; },
  };
}
