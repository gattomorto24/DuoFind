// Pilota automatico di CronoBridge: regole e decisioni, senza pagina né
// estensione. Script classico (lo caricano le pagine di Vinted); il service
// worker e i test lo importano per l'effetto: tutto sta in
// globalThis.CronoBridgeAutopilotCore.
(() => {
  const STATE_KEY = "cronoBridgeAutopilot";
  const DAY_KEY = "cronoBridgeAutopilotDay";
  const DAILY_CAP = 50;
  const MODES = ["check", "draft", "publish"];
  const PARCELS = ["Piccolo", "Medio", "Grande"];
  const CONDITIONS = ["Nuovo con cartellino", "Nuovo senza cartellino", "Ottime", "Buone", "Discrete"];
  const LIMITS = [1, 3, 5, 10, 20, 30];
  const PAUSES = [10, 20, 30, 45, 90, 180, 300];
  // Dopo tanti annunci di fila non riusciti ci si ferma: di solito vuol dire
  // che Vinted ha cambiato la pagina.
  const MAX_FAILURES_IN_A_ROW = 3;

  const DEFAULT_OPTIONS = Object.freeze({
    mode: "check",
    limit: 5,
    pauseSec: 90,
    parcel: "Medio",
    // Se eBay non la dice: la stessa di CronoBridge. "" = salta l'annuncio.
    defaultCondition: "Buone"
  });

  function normalizeOptions(value = {}) {
    const v = value || {};
    const limit = Math.round(Number(v.limit));
    const pause = Math.round(Number(v.pauseSec));
    return {
      mode: MODES.includes(v.mode) ? v.mode : DEFAULT_OPTIONS.mode,
      limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 30) : DEFAULT_OPTIONS.limit,
      pauseSec: Number.isFinite(pause) && pause > 0 ? Math.min(Math.max(pause, 10), 900) : DEFAULT_OPTIONS.pauseSec,
      parcel: PARCELS.includes(v.parcel) ? v.parcel : DEFAULT_OPTIONS.parcel,
      defaultCondition: v.defaultCondition === undefined ? DEFAULT_OPTIONS.defaultCondition
        : CONDITIONS.includes(v.defaultCondition) ? v.defaultCondition : ""
    };
  }

  const normalize = (value = "") => String(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const hasWords = (haystack, words) => ` ${haystack} `.includes(` ${normalize(words)} `);

  /** Condizione di Vinted, oppure "" se non si capisce: non si indovina. */
  function mapCondition(value = "") {
    const exact = CONDITIONS.find(c => normalize(c) === normalize(value));
    if (exact) return exact;
    const t = normalize(value);
    if (!t) return "";
    if (/per parti|ricambi|non funzionante|for parts|not working|difettos|ricondizionat|refurbished|rigenerat/.test(t)) return "";
    if (/con (etichett|cartellin|scatola)|with (tags|box)|new in box|sigillat/.test(t)) return "Nuovo con cartellino";
    if (/come nuovo|like new|ottim|very good|excellent/.test(t)) return "Ottime";
    if (/accettabil|discret|acceptable|\bfair\b/.test(t)) return "Discrete";
    if (/buon|good|usat|used|seconda mano|pre owned/.test(t)) return "Buone";
    if (/nuov|\bnew|newcondition/.test(t)) return "Nuovo senza cartellino";
    return "";
  }

  function conditionFor(item = {}, options = {}) {
    return mapCondition(item.parametri?.condition) || mapCondition(item.vintedCondition)
      || mapCondition(item.sourceCondition) || mapCondition(options.defaultCondition);
  }

  const splitPath = value => (Array.isArray(value) ? value : String(value || "").split(/\s*(?:>|->|\/|\|)\s*/))
    .map(part => String(part || "").trim()).filter(Boolean);

  /**
   * Categoria Vinted di cui fidarsi senza nessuno che controlla: quella scelta
   * da te (nella coda o universale), oppure una regola che trova parole intere
   * nel titolo o nella categoria eBay. Altrimenti null: l'annuncio si salta.
   */
  function categoryFor(item = {}, fixedPath = [], rules = []) {
    for (const chosen of [item.parametri?.categoryFinal, item.parametri?.categoryPath, fixedPath, item.categoryPath]) {
      const path = splitPath(chosen);
      if (path.length) return path;
    }
    const text = normalize(`${item.title || ""} ${item.sourceCategory || ""}`);
    const best = rules
      .map((rule, index) => ({ rule, index, score: rule.words.filter(w => hasWords(text, w)).length * (rule.priority || 1) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)[0];
    if (!best) return null;
    const rule = best.rule;
    if (rule.path[0] === "Donna") {
      // Uomo o donna deve essere scritto: le regole da sole direbbero «Donna».
      // Le taglie da bambino hanno un altro ramo: si scelgono a mano.
      if (/\b(bambin[oaie]|neonat[oaie]|kids|junior)\b/.test(text)) return null;
      if (/\b(uomo|uomini|men|mens|man|maschile)\b/.test(text)) return rule.man ? [...rule.man] : null;
      if (!/\b(donna|donne|women|womens|woman|femminile|ragazza)\b/.test(text)) return null;
    }
    return [...rule.path];
  }

  /** Cosa manca, nei dati, per pubblicare senza nessuno che controlla. */
  function missingData(item = {}, options = {}, fixedPath = [], rules = []) {
    const missing = [];
    if (String(item.title || "").trim().length < 5) missing.push("titolo");
    if (String(item.description || "").trim().length < 5) missing.push("descrizione");
    const price = Number.parseFloat(String(item.price || item.originalPrice || "").replace(",", "."));
    if (!(price >= 1)) missing.push("prezzo");
    if (!item.imageUrls?.length && !item.archiveImageKeys?.length) missing.push("foto");
    if (!conditionFor(item, options)) missing.push("condizione");
    if (!categoryFor(item, fixedPath, rules)) missing.push("categoria");
    return missing;
  }

  /** Il prossimo da fare: in coda, mai fallito, non escluso, non già provato. */
  function nextIndex(queue = [], state = {}) {
    const skip = new Set([...(state.exclude || []), ...(state.seen || [])]);
    return queue.findIndex(q => q.status === "pending" && !q.autoError && !skip.has(q.key));
  }

  const isNewListingPath = path => /^\/items\/new\/?$/i.test(path);
  /** Dopo «Carica» Vinted porta all'annuncio o al tuo profilo. */
  const isSuccessPath = path => /^\/items\/\d+(?:-[^/]*)?\/?$/i.test(path) || /^\/member\/\d+/i.test(path);
  // Profumi: l'utente vende solo profumi nuovi e sigillati.
  const isPerfume = text => /\b(profum[oi]|fragranz[ae]|eau de (parfum|toilette|cologne))\b/i.test(String(text || ""));
  const PERFUME_CONDITION = "Nuovo con cartellino";
  const isLoginPath = path => /^\/(?:member\/(?:register|signup|login|general\/login)|auth\/)/i.test(path);
  // «/session-refresh»: Vinted rinnova l'accesso e torna da solo. Si aspetta.
  const isSessionPath = path => /^\/session/i.test(path);

  const dayOf = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const usedToday = (record, now = new Date()) => (record?.date === dayOf(now) ? record.count || 0 : 0);

  globalThis.CronoBridgeAutopilotCore = {
    STATE_KEY, DAY_KEY, DAILY_CAP, MODES, PARCELS, CONDITIONS, LIMITS, PAUSES, MAX_FAILURES_IN_A_ROW,
    DEFAULT_OPTIONS, normalizeOptions, normalize, mapCondition, conditionFor, categoryFor, missingData,
    nextIndex, isNewListingPath, isSuccessPath, isLoginPath, isSessionPath, isPerfume, PERFUME_CONDITION, dayOf, usedToday
  };
})();
