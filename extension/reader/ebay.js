// Il lettore di eBay: DuoFind apre una finestra sua, ridotta a icona, con il
// tuo Chrome e quindi con il tuo account eBay, se sei collegato. L'elenco si
// sfoglia in una scheda, una pagina dopo l'altra, ognuna dal suo indirizzo
// («Avanti» non va bene: eBay cambia l'elenco solo quando il browser ridisegna
// la pagina, e una finestra ridotta a icona può non farlo). Ogni annuncio si
// apre in una scheda sua, anche molti insieme, che si chiude dopo la lettura.
// Il ritmo lo decide pace.js. Senza l'accesso a eBay non si legge: lo dice e si
// ferma. Una verifica anti-robot non viene toccata: la lettura si ferma e lo dice.
import { challengeOf, isDenied } from '../../app/js/services/listing-status.js';

const ROOM = 'ebayRoom';
const LOAD_MS = 45000;
const SETTLE_MS = 30000;
const CHECKPOINT_MS = 25000;
const IDLE_MS = 120000;
const INTERSTITIAL = /\/splashui\/(challenge|captcha)/i;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const SIGNED_OUT = { status: 0, html: '', signedOut: true, error: 'non sei collegato: apri eBay in questo Chrome, fai l’accesso con il tuo account e riprova' };

/** @param {{chrome: object, pace: object, navigate: Function, snapshot: Function}} p */
export function createEbayReader({ chrome, pace, navigate, snapshot }) {
  let idle = null; let busy = 0;

  // ---------------------------------------------------------------- Finestra

  let making = null; // più annunci insieme: la finestra si apre una volta sola
  function room() {
    making ||= (async () => {
      const { [ROOM]: saved } = await chrome.storage.session.get(ROOM);
      if (saved) { try { await chrome.tabs.get(saved.tabId); return saved; } catch { /* finestra chiusa */ } }
      const w = await chrome.windows.create({ url: 'about:blank', focused: false, state: 'minimized' });
      const made = { windowId: w.id, tabId: (w.tabs?.[0] || (await chrome.tabs.query({ windowId: w.id }))[0]).id };
      await chrome.storage.session.set({ [ROOM]: made });
      return made;
    })().finally(() => { making = null; });
    return making;
  }

  async function close() {
    clearTimeout(idle);
    if (busy) { idle = setTimeout(() => { close().catch(() => {}); }, IDLE_MS); return 0; }
    const { [ROOM]: r } = await chrome.storage.session.get(ROOM);
    if (!r) return 0;
    await chrome.storage.session.remove(ROOM);
    try { await chrome.windows.remove(r.windowId); return 1; } catch { return 0; }
  }

  /** Una pagina quando è il suo turno; la finestra si chiude dopo due minuti di niente. */
  async function visit(gapMs, job, parallel = false) {
    clearTimeout(idle); busy++;
    try {
      return await pace.run('ebay', async () => {
        try {
          const r = await job(await room());
          return { ...r, refused: r.status === 429 || (r.status === 403 && isDenied(challengeOf(403, r.html || '', r.finalUrl || ''))) };
        } catch (e) { return { status: 0, html: '', error: e.message }; }
      }, { gapMs, parallel });
    } finally {
      busy--; clearTimeout(idle);
      idle = setTimeout(() => { close().catch(() => {}); }, IDLE_MS);
    }
  }

  const ask = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg).catch(() => null); // pagina non ancora pronta

  // ---------------------------------------------------------------- Elenco

  /** Aspetta che l'elenco della pagina voluta sia pronto; altrimenti l'ultima cosa vista. */
  async function settled(tabId, { user, domain, page, old }) {
    const end = Date.now() + SETTLE_MS; let seen = null; let checkpoint = 0;
    while (Date.now() < end) {
      const s = await ask(tabId, { type: 'ebayListRead', user, domain });
      if (s && !(old && s.born === old)) { // non la pagina di prima, se la nuova tarda
        seen = s;
        if (INTERSTITIAL.test(s.url)) {
          // Pagina di controllo che di solito si completa da sola: si aspetta e basta.
          checkpoint ||= Date.now();
          if (Date.now() - checkpoint > CHECKPOINT_MS) return s;
        } else if (s.page === page && (s.list.items.length || s.empty)) return s;
        else if (s.loaded && s.status >= 400) return s;
      }
      await sleep(400);
    }
    return seen;
  }

  /**
   * Una pagina dell'elenco del venditore, già interpretata.
   * @param {{url: string, page: number, user: string, domain: string, delayMs?: number, photos?: boolean}} p
   * @returns {Promise<{status: number, finalUrl: string, list?: object, html?: string}>}
   */
  const listPage = ({ url, page, user, domain, delayMs, photos = true, needPhotos = null }) => visit(delayMs, async (r) => {
    // Conta l'elenco, non che la pagina abbia finito di caricare ogni riquadro.
    const old = (await ask(r.tabId, { type: 'ebayListRead', user, domain }))?.born;
    await navigate(r.tabId, url, LOAD_MS).catch(() => {});
    const s = await settled(r.tabId, { user, domain, page, old });
    if (!s) return { status: 0, html: '', finalUrl: url, error: 'impossibile leggere la pagina aperta' };
    if (s.signedIn === false && !(s.status >= 400)) return SIGNED_OUT;
    const ok = s.list.items.length && s.page === page && !INTERSTITIAL.test(s.url);
    if (!ok && !s.empty) return { status: s.status || 200, html: s.html || '', finalUrl: s.url };
    if (photos && s.list.items.length) {
      // Se le altre foto non arrivano l'elenco vale lo stesso.
      const all = s.list.items.map((it) => it.externalId);
      const ids = needPhotos ? await needPhotos(all).catch(() => all) : all;
      const more = ids.length ? await ask(r.tabId, { type: 'ebayListPhotos', ids }) : null;
      for (const it of s.list.items) if (more?.photos?.[it.externalId]) it.more = more.photos[it.externalId];
    }
    return { status: 200, finalUrl: s.url, list: s.list };
  });

  // ---------------------------------------------------------------- Altre pagine

  /**
   * Una pagina qualsiasi di eBay (annuncio, negozio), com'è.
   * after(page): lavoro da fare prima di lasciare il posto alla prossima.
   */
  const page = (url, { delayMs, readIsbn = false, after = null } = {}) => visit(delayMs, async (room) => {
    const tab = await chrome.tabs.create({ windowId: room.windowId, url: 'about:blank', active: false });
    try { return await read({ tabId: tab.id }); } finally { await chrome.tabs.remove(tab.id).catch(() => {}); }

    async function read(r) {
      await navigate(r.tabId, url, LOAD_MS);
      await sleep(800); // eventuale reindirizzamento della pagina
      let s = await snapshot(r.tabId, readIsbn);
      for (const end = Date.now() + CHECKPOINT_MS; s && INTERSTITIAL.test(s.url) && Date.now() < end;) {
        await sleep(1500);
        s = (await snapshot(r.tabId, readIsbn)) || s;
      }
      if (s) { await sleep(500); s = (await snapshot(r.tabId, readIsbn)) || s; } // la pagina di un annuncio chiuso cambia ancora
      if (!s) return { status: 0, html: '', finalUrl: url, error: 'impossibile leggere la pagina aperta' };
      if (s.signedIn === false && !(s.status >= 400)) return SIGNED_OUT;
      const out = { status: s.status || 200, html: s.html || '', finalUrl: s.url || url, isbn: s.isbn || '', bookSpecs: s.bookSpecs || null };
      if (after) await after(out);
      return out;
    }
  }, true);

  return { listPage, page, close };
}
