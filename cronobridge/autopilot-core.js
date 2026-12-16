// Pilota automatico di CronoBridge: regole e decisioni, senza pagina né
// estensione. Script classico (lo caricano le pagine di Vinted); il service
// worker e i test lo importano per l'effetto: tutto sta in
// globalThis.CronoBridgeAutopilotCore.
(() => {
  const STATE_KEY = "cronoBridgeAutopilot";
  const DAY_KEY = "cronoBridgeAutopilotDay";
  const DAILY_CAP = 50;
  const DAILY_CAPS = [10, 20, 30, 50];
  const PRICE_RULES = ["queue", "original", "percent"];
  const PRICE_ROUNDS = ["0", "0.5", "1", "5"];
  const PHOTO_MAX = [5, 10, 20];
  const PHOTO_MIN = [1, 2, 3, 5];
  const OPTIONS_KEY = "duoAiOptions";
  const MODES = ["check", "draft", "publish"];
  const PARCELS = ["Piccolo", "Medio", "Grande"];
  const CONDITIONS = ["Nuovo con cartellino", "Nuovo senza cartellino", "Ottime", "Buone", "Discrete"];
  const LIMITS = [1, 3, 5, 10, 20, 30, 50];
  const PAUSES = [10, 20, 30, 45, 90, 180, 300];
  // Dopo tanti annunci di fila non riusciti ci si ferma: di solito vuol dire
  // che Vinted ha cambiato la pagina.
  const MAX_FAILURES_IN_A_ROW = 3;

  // Le impostazioni di Duo AI (il motore del pilota automatico). Le stesse
  // nella pagina Vinted di DuoFind e in CronoBridge.
  const DEFAULT_OPTIONS = Object.freeze({
    mode: "check",
    limit: 5,
    pauseSec: 90,
    parcel: "Medio",
    // Se eBay non la dice: la stessa di CronoBridge. "" = salta l'annuncio.
    defaultCondition: "Buone",
    // Condizione per tutti gli annunci ("" = quella di eBay).
    forceCondition: "",
    // Profumi sempre «Nuovo con cartellino».
    perfumeNew: true,
    // Categoria per tutti ("" = per ogni annuncio la sua).
    category: "",
    // Senza una categoria sicura Duo AI la cerca nel catalogo di Vinted;
    // false = l'annuncio si salta.
    categoryAuto: true,
    // Funzionamento legacy: la categoria come prima della 2.3 (regole di
    // CronoBridge e consigli di Vinted), senza il vocabolario di Duo AI.
    legacy: false,
    // Categorie da saltare: gruppi di DuoAiCategorie.SKIP_GROUPS («profumi»…)
    // o percorsi scritti per intero («Casa > Animali»).
    skipCategories: [],
    // ISBN di riserva per i libri che non ne hanno uno.
    isbn: "",
    // Marca per tutti ("" = quella dell'annuncio) e ricerca nel titolo.
    brand: "",
    brandFromTitle: true,
    // Prezzo: come in coda, quello di eBay, o quello di eBay ± una percentuale.
    priceRule: "queue",
    pricePercent: 10,
    priceRound: "5",
    // Sotto questo prezzo (euro) l'annuncio si salta. 0 = nessun minimo.
    minPrice: 0,
    // Testo da aggiungere in fondo a ogni descrizione.
    descriptionSuffix: "",
    // Maiuscole: «cronobridge» = tutto minuscolo tranne la prima lettera;
    // «keep» = com'è scritto (si sistema solo il testo TUTTO MAIUSCOLO).
    textCase: "cronobridge",
    maxPhotos: 10,
    minPhotos: 1,
    dailyCap: DAILY_CAP
  });

  const pick = (list, value, fallback) => (list.includes(value) ? value : fallback);
  const number = (value, fallback, min, max) => {
    if (value === undefined || value === null || String(value).trim() === "") return fallback;
    const n = Number(String(value).replace(",", "."));
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback;
  };
  const oneLine = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  function normalizeOptions(value = {}) {
    const v = value || {};
    const d = DEFAULT_OPTIONS;
    const limit = Math.round(Number(v.limit));
    const pause = Math.round(Number(v.pauseSec));
    return {
      mode: pick(MODES, v.mode, d.mode),
      limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, 50) : d.limit,
      pauseSec: Number.isFinite(pause) && pause > 0 ? Math.min(Math.max(pause, 10), 900) : d.pauseSec,
      parcel: pick(PARCELS, v.parcel, d.parcel),
      defaultCondition: v.defaultCondition === undefined ? d.defaultCondition
        : CONDITIONS.includes(v.defaultCondition) ? v.defaultCondition : "",
      forceCondition: CONDITIONS.includes(v.forceCondition) ? v.forceCondition : "",
      perfumeNew: v.perfumeNew !== false,
      category: splitPath(v.category).join(" > ").slice(0, 200),
      categoryAuto: v.categoryAuto !== false,
      legacy: v.legacy === true,
      skipCategories: [...new Set((Array.isArray(v.skipCategories) ? v.skipCategories : [])
        .map(x => splitPath(x).join(" > ").slice(0, 200)).filter(Boolean))].slice(0, 60),
      isbn: isbnShape(v.isbn) ? cleanIsbn(v.isbn) : "",
      brand: oneLine(v.brand, 60),
      brandFromTitle: v.brandFromTitle !== false,
      priceRule: pick(PRICE_RULES, v.priceRule, d.priceRule),
      pricePercent: Math.round(number(v.pricePercent, d.pricePercent, -50, 200)),
      priceRound: pick(PRICE_ROUNDS, String(v.priceRound ?? ""), d.priceRound),
      minPrice: Math.round(number(v.minPrice, 0, 0, 10000) * 100) / 100,
      descriptionSuffix: String(v.descriptionSuffix ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 500),
      textCase: v.textCase === "keep" ? "keep" : "cronobridge",
      maxPhotos: pick(PHOTO_MAX, Number(v.maxPhotos), d.maxPhotos),
      minPhotos: pick(PHOTO_MIN, Number(v.minPhotos), d.minPhotos),
      dailyCap: pick(DAILY_CAPS, Number(v.dailyCap), d.dailyCap)
    };
  }

  // ------------------------------------------------------------ ISBN

  const cleanIsbn = (value = "") => String(value || "").toUpperCase().replace(/[^0-9X]/g, "");

  // Dieci o tredici cifre (l'ultima dell'ISBN-10 può essere X).
  const isbnShape = (value = "") => /^(\d{9}[\dX]|\d{13})$/.test(cleanIsbn(value));

  /** ISBN-10 o ISBN-13 con la cifra di controllo giusta. */
  function validIsbn(value = "") {
    const s = cleanIsbn(value);
    if (/^\d{9}[\dX]$/.test(s)) {
      const sum = [...s].reduce((acc, c, i) => acc + (c === "X" ? 10 : Number(c)) * (10 - i), 0);
      return sum % 11 === 0;
    }
    if (/^97[89]\d{10}$/.test(s)) {
      const sum = [...s].reduce((acc, c, i) => acc + Number(c) * (i % 2 ? 3 : 1), 0);
      return sum % 10 === 0;
    }
    return false;
  }

  /** ISBN scritto nel titolo o nella descrizione («ISBN 978-88-…»), se valido. */
  function isbnFromText(item = {}) {
    const text = `${item.title || ""} ${String(item.description || "").replace(/<[^>]*>/g, " ")}`;
    const found = [
      ...[...text.matchAll(/ISBN(?:[- ]?1[03])?\s*[:.]?\s*([0-9][0-9\- ]{8,16}[0-9Xx])/gi)].map(m => m[1]),
      ...(text.match(/\b97[89][- ]?(?:\d[- ]?){9}\d\b/g) || [])
    ];
    return found.map(cleanIsbn).find(validIsbn) || "";
  }

  /**
   * L'ISBN da scrivere: quello dell'annuncio, quello scritto nel testo, poi
   * quello di riserva (di Duo AI, poi quello di CronoBridge).
   */
  function isbnFor(item = {}, options = {}, fallback = "") {
    const own = [item.parametri?.isbn, item.isbn].find(isbnShape);
    return cleanIsbn(own || isbnFromText(item) || [options.isbn, fallback].find(isbnShape) || "");
  }

  // ------------------------------------------------------------ Prezzo

  function parsePrice(value) {
    let text = String(value ?? "").replace(/[^\d,.-]/g, "");
    const comma = text.lastIndexOf(",");
    const dot = text.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
    else if (comma >= 0) text = text.replace(",", ".");
    const n = Number.parseFloat(text);
    return Number.isFinite(n) ? n : NaN;
  }

  const formatPrice = n => {
    const r = Math.round(n * 100) / 100;
    return Number.isInteger(r) ? String(r) : r.toFixed(2);
  };

  /**
   * Il prezzo da mettere su Vinted, in euro come testo, oppure "" se non c'è.
   * «queue»: quello della coda (Originale o Adattato di CronoBridge);
   * «original»: quello di eBay; «percent»: quello di eBay ± la percentuale,
   * arrotondato (mai sotto 1 €).
   */
  function priceFor(item = {}, options = {}) {
    const queuePrice = parsePrice(item.parametri?.price || item.price || item.originalPrice);
    const original = parsePrice(item.originalPrice || item.price || item.parametri?.price);
    const rule = options.priceRule || "queue";
    if (rule === "queue") return queuePrice > 0 ? formatPrice(queuePrice) : "";
    if (!(original > 0)) return "";
    if (rule === "original") return formatPrice(original);
    const raw = original * (1 + (Number(options.pricePercent) || 0) / 100);
    const step = Number(options.priceRound) || 0;
    const rounded = step ? Math.round(raw / step) * step : raw;
    return formatPrice(Math.max(1, step ? Math.max(step, rounded) : rounded));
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
    if (CONDITIONS.includes(options.forceCondition)) return options.forceCondition;
    return mapCondition(item.parametri?.condition) || mapCondition(item.vintedCondition)
      || mapCondition(item.sourceCondition) || mapCondition(options.defaultCondition);
  }

  // «A > B > C»; «/» e «|» separano solo se non c'è «>» (alcuni nomi di Vinted hanno «/»).
  const splitPath = value => (Array.isArray(value) ? value : String(value || "").split(/[>→]/.test(String(value || "")) ? /\s*(?:->|>|→)\s*/ : /\s*[/|]\s*/))
    .map(part => String(part || "").trim()).filter(Boolean);

  /**
   * Categoria Vinted di cui fidarsi senza nessuno che controlla: quella per
   * tutti di Duo AI, quella scelta da te (nei dati dell'annuncio o universale
   * in CronoBridge), oppure una regola che trova parole intere nel titolo o
   * nella categoria eBay. Altrimenti null.
   * (item.categoryPath no: CronoBridge ce la indovina cercando pezzi di parole.)
   */
  function categoryFor(item = {}, fixedPath = [], rules = [], options = {}) {
    const plan = categoryPlan(item, fixedPath, rules, options);
    return plan.chosen || plan.guesses[0] || null;
  }

  /**
   * Le categorie da provare, in ordine. «chosen»: scelta da te (per tutti,
   * nei dati dell'annuncio, universale): se Vinted non la trova non se ne
   * prova un'altra. «guesses»: indovinate, la prima che Vinted accetta vince:
   * il vocabolario di Duo AI (solo risposte «sicure», mai in legacy), poi le
   * regole di CronoBridge.
   */
  function categoryPlan(item = {}, fixedPath = [], rules = [], options = {}) {
    for (const chosen of [options.category, item.parametri?.categoryFinal, item.parametri?.categoryPath, fixedPath]) {
      const path = splitPath(chosen);
      if (path.length) return { chosen: path, guesses: [] };
    }
    const guesses = [];
    const add = path => {
      if (path?.length && !guesses.some(g => normalize(g.join(" ")) === normalize(path.join(" ")))) guesses.push(path);
    };
    if (!options.legacy) {
      const guess = vocabularyGuess(item);
      if (guess?.path && guess.confidence === "sicura") add(splitPath(guess.path));
    }
    add(ruleCategory(item, rules));
    return { chosen: null, guesses };
  }

  /** La categoria delle regole di CronoBridge (parole intere nel titolo), oppure null. */
  function ruleCategory(item = {}, rules = []) {
    const text = normalize(`${item.title || ""} ${item.sourceCategory || ""}`);
    const best = rules
      .map((rule, index) => ({ rule, index, score: rule.words.filter(w => hasWords(text, w)).length * (rule.priority || 1) }))
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)[0];
    if (!best) return null;
    const rule = best.rule;
    if (!Array.isArray(rule.path) || !rule.path.length) return null;
    if (rule.path[0] === "Donna") {
      // Uomo o donna deve essere scritto: le regole da sole direbbero «Donna».
      // Le taglie da bambino hanno un altro ramo: si scelgono a mano.
      if (/\b(bambin[oaie]|neonat[oaie]|kids|junior)\b/.test(text)) return null;
      if (/\b(uomo|uomini|men|mens|man|maschile)\b/.test(text)) return rule.man ? [...rule.man] : null;
      if (!/\b(donna|donne|women|womens|woman|femminile|ragazza)\b/.test(text)) return null;
    }
    return [...rule.path];
  }

  function vocabularyGuess(item = {}) {
    const engine = globalThis.DuoAiCategorie;
    if (!engine?.classify) return null;
    try { return engine.classify({ title: item.title, description: item.description, sourceCategory: item.sourceCategory }); } catch { return null; }
  }

  /** Le categorie possibili dell'annuncio, per decidere se saltarlo. */
  function categoryCandidates(item = {}, options = {}) {
    for (const chosen of [options.category, item.parametri?.categoryFinal, item.parametri?.categoryPath]) {
      const path = splitPath(chosen);
      if (path.length) return [path.join(" > ")];
    }
    const guess = vocabularyGuess(item);
    if (!guess) return [];
    if (guess.path) return [guess.path];
    return guess.candidates?.[0]?.ambiguous || [];
  }

  /** «Categoria da saltare: Profumi» se l'annuncio è fra quelle da saltare, oppure "". */
  function skipByCategory(item = {}, options = {}) {
    const list = options.skipCategories || [];
    const engine = globalThis.DuoAiCategorie;
    if (!list.length || !engine?.skipReason) return "";
    return engine.skipReason(categoryCandidates(item, options), list, item.title || "");
  }

  const photoCount = (item = {}) => new Set([...(item.imageUrls || []), ...(item.archiveImageKeys || [])]).size;

  /** Cosa manca, nei dati, per pubblicare senza nessuno che controlla. */
  function missingData(item = {}, options = {}, fixedPath = [], rules = []) {
    const missing = [];
    if (String(item.title || "").trim().length < 5) missing.push("titolo");
    if (String(item.description || "").trim().length < 5) missing.push("descrizione");
    if (!(parsePrice(priceFor(item, options)) >= 1)) missing.push("prezzo");
    if (!photoCount(item)) missing.push("foto");
    if (!conditionFor(item, options)) missing.push("condizione");
    if (!categoryFor(item, fixedPath, rules, options) && options.categoryAuto === false) missing.push("categoria");
    return missing;
  }

  /**
   * Motivo per cui le impostazioni dicono di saltare l'annuncio, oppure "".
   * (I dati mancanti sono un'altra cosa: li dice il modulo di Vinted.)
   */
  function skipByOptions(item = {}, options = {}) {
    const category = skipByCategory(item, options);
    if (category) return category;
    const min = Number(options.minPhotos) || 1;
    const photos = photoCount(item);
    if (photos && photos < min) return `Solo ${photos} foto: ne vuoi almeno ${min}`;
    const price = parsePrice(priceFor(item, options));
    if (options.minPrice > 0 && price > 0 && price < options.minPrice) return `Prezzo ${formatPrice(price)} € sotto il minimo di ${formatPrice(options.minPrice)} €`;
    return "";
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
  // Alcolici: su Vinted non c'è una categoria. Ma bicchieri, calici, libri
  // sul vino, insegne della birra… sono oggetti come gli altri.
  const ALCOHOL = /\b(grappa|brandy|liquore|liquori|whisky|whiskey|vodka|rum|cognac|amaro|vino|vini|spumante|champagne|birra|limoncello|sambuca|gin|alcolic[oi])\b/;
  const NOT_A_DRINK = /\b(bicchier\w*|calic[ei]|cavatappi|decanter|caraff\w*|apribottigli\w*|portabottigli\w*|cantinett\w*|boccal[ei]|flute|secchiell\w*|tapp[oi]|sottobicchier\w*|libr[oi]|guida|manuale|ricettari\w*|poster|insegn[ae]|targ[ah]e?|vassoi\w*|cestin\w*|portachiavi|magliett\w*|t shirt|felp[ae]|cappellin\w*|grembiul\w*|orologi\w*)\b/;
  const isAlcohol = text => { const t = normalize(text); return ALCOHOL.test(t) && !NOT_A_DRINK.test(t); };
  const isLoginPath = path => /^\/(?:member\/(?:register|signup|login|general\/login)|auth\/)/i.test(path);
  // «/session-refresh»: Vinted rinnova l'accesso e torna da solo. Si aspetta.
  const isSessionPath = path => /^\/session/i.test(path);

  const dayOf = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const usedToday = (record, now = new Date()) => (record?.date === dayOf(now) ? record.count || 0 : 0);

  globalThis.CronoBridgeAutopilotCore = {
    STATE_KEY, DAY_KEY, OPTIONS_KEY, DAILY_CAP, DAILY_CAPS, MODES, PARCELS, CONDITIONS, LIMITS, PAUSES, MAX_FAILURES_IN_A_ROW,
    PRICE_RULES, PRICE_ROUNDS, PHOTO_MAX, PHOTO_MIN,
    DEFAULT_OPTIONS, normalizeOptions, normalize, mapCondition, conditionFor, categoryFor, categoryPlan, missingData, skipByOptions, skipByCategory, categoryCandidates,
    cleanIsbn, isbnShape, validIsbn, isbnFromText, isbnFor, parsePrice, priceFor, photoCount, splitPath,
    nextIndex, isNewListingPath, isSuccessPath, isLoginPath, isSessionPath, isPerfume, PERFUME_CONDITION, isAlcohol, dayOf, usedToday
  };
})();
