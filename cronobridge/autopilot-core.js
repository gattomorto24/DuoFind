// Pilota automatico di CronoBridge: regole e decisioni, senza pagina né
// estensione. Script classico (lo caricano le pagine di Vinted); il service
// worker e i test lo importano per l'effetto: tutto sta in
// globalThis.CronoBridgeAutopilotCore.
(() => {
  const STATE_KEY = "cronoBridgeAutopilot";
  const PAUSE_KEY = "cronoBridgeAutopilotPause";
  const ADVANCE_KEY = "cronoBridgeAutopilotAdvance";
  // A che punto è l'annuncio in corso: solo da mostrare, il pilota non lo rilegge mai.
  const STAGE_KEY = "cronoBridgeAutopilotStage";
  const UNCERTAIN = "Esito incerto: controlla sul tuo profilo Vinted se è stato pubblicato";
  const PRICE_RULES = ["queue", "original", "percent"];
  const PRICE_ROUNDS = ["0", "0.5", "1", "5"];
  const PHOTO_MAX = [5, 10, 20];
  const PHOTO_MIN = [1, 2, 3, 5];
  const TEXT_CASES = ["smart", "keep", "cronobridge"];
  const OPTIONS_KEY = "duoAiOptions";
  const MODES = ["check", "draft", "publish"];
  const PARCELS = ["Piccolo", "Medio", "Grande"];
  const CONDITIONS = ["Nuovo con cartellino", "Nuovo senza cartellino", "Ottime", "Buone", "Discrete"];
  const PAUSES = [10, 20, 30, 45, 90, 180, 300];
  const ATTEMPTS = [1, 2, 3, 5];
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
    // Controllo completo della scheda (2.3.3): col tuo consenso (permesso
    // «debugger» di Chrome) i clic sui menu di Vinted sono clic veri del mouse
    // e la scheda resta attiva anche se ne usi un'altra.
    fullControl: false,
    // Tentativi per annuncio prima di saltarlo (pagina che non risponde,
    // menu che non si aprono): ogni volta con un modulo nuovo.
    attempts: 3,
    // Categorie da saltare: gruppi di DuoAiCategorie.SKIP_GROUPS («profumi»…)
    // o percorsi scritti per intero («Casa > Animali»).
    skipCategories: [],
    // ISBN di riserva per i libri che non ne hanno uno.
    isbn: "",
    forceIsbn: false,
    forceItalian: false,
    // Marca per tutti ("" = quella dell'annuncio) e ricerca nel titolo.
    brand: "",
    brandFromTitle: true,
    // Prezzo: come in coda, quello di eBay, o quello di eBay ± una percentuale.
    priceRule: "queue",
    pricePercent: 10,
    priceRound: "5",
    // Sotto questo prezzo (euro) l'annuncio si salta. 0 = nessun minimo.
    minPrice: 0,
    descriptionMode: "original",
    descriptionSuffix: "",
    descriptionReplacement: "",
    // Maiuscole: «smart» = titolo sistemato per Vinted (nomi e sigle con la
    // maiuscola) e descrizione com'è scritta; «cronobridge» = tutto minuscolo
    // tranne la prima lettera; «keep» = com'è scritto (si sistema solo il
    // testo TUTTO MAIUSCOLO).
    textCase: "smart",
    maxPhotos: 20,
    minPhotos: 1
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
    const limit = Number(v.limit);
    const pause = Math.round(Number(v.pauseSec));
    const descriptionSuffix = String(v.descriptionSuffix ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 500);
    return {
      mode: pick(MODES, v.mode, d.mode),
      limit: Number.isSafeInteger(limit) && limit > 0 ? limit : d.limit,
      pauseSec: Number.isFinite(pause) && pause > 0 ? Math.min(Math.max(pause, 10), 900) : d.pauseSec,
      parcel: pick(PARCELS, v.parcel, d.parcel),
      defaultCondition: v.defaultCondition === undefined ? d.defaultCondition
        : CONDITIONS.includes(v.defaultCondition) ? v.defaultCondition : "",
      forceCondition: CONDITIONS.includes(v.forceCondition) ? v.forceCondition : "",
      perfumeNew: v.perfumeNew !== false,
      category: splitPath(v.category).join(" > ").slice(0, 200),
      categoryAuto: v.categoryAuto !== false,
      legacy: v.legacy === true,
      fullControl: v.fullControl === true,
      attempts: pick(ATTEMPTS, Number(v.attempts), d.attempts),
      skipCategories: [...new Set((Array.isArray(v.skipCategories) ? v.skipCategories : [])
        .map(x => splitPath(x).join(" > ").slice(0, 200)).filter(Boolean))].slice(0, 60),
      isbn: isbnShape(v.isbn) ? vintedIsbn(v.isbn) : "",
      forceIsbn: v.forceIsbn === true,
      forceItalian: v.forceItalian === true,
      brand: oneLine(v.brand, 60),
      brandFromTitle: v.brandFromTitle !== false,
      priceRule: pick(PRICE_RULES, v.priceRule, d.priceRule),
      pricePercent: Math.round(number(v.pricePercent, d.pricePercent, -50, 200)),
      priceRound: pick(PRICE_ROUNDS, String(v.priceRound ?? ""), d.priceRound),
      minPrice: Math.round(number(v.minPrice, 0, 0, 10000) * 100) / 100,
      descriptionMode: pick(["original", "append", "replace"], v.descriptionMode, descriptionSuffix ? "append" : d.descriptionMode),
      descriptionSuffix,
      descriptionReplacement: String(v.descriptionReplacement ?? "").replace(/\r\n?/g, "\n").trim().slice(0, 2000),
      textCase: pick(TEXT_CASES, v.textCase, d.textCase),
      maxPhotos: pick(PHOTO_MAX, Number(v.maxPhotos), d.maxPhotos),
      minPhotos: pick(PHOTO_MIN, Number(v.minPhotos), d.minPhotos)
    };
  }

  function descriptionError(options = {}) {
    return options.descriptionMode === "replace" && !String(options.descriptionReplacement || "").trim()
      ? "Scrivi la descrizione personalizzata in «Descrizione e foto»."
      : "";
  }

  // ------------------------------------------------------------ ISBN

  const cleanIsbn = (value = "") => String(value || "").toUpperCase().replace(/[^0-9X]/g, "");
  const NO_ISBN = "0000000000000";
  const isNoIsbn = (value) => /^0{10}(?:0{3})?$/.test(cleanIsbn(value));
  const vintedIsbn = (value) => isNoIsbn(value) ? NO_ISBN : cleanIsbn(value);

  // Dieci o tredici cifre (l'ultima dell'ISBN-10 può essere X).
  const isbnShape = (value = "") => /^(\d{9}[\dX]|\d{13})$/.test(cleanIsbn(value));

  /** ISBN-10 o ISBN-13 con la cifra di controllo giusta. */
  function validIsbn(value = "") {
    const s = cleanIsbn(value);
    if (/^0+$/.test(s)) return false; // segnaposto, non identificativo reale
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

  function isbnError(options = {}) {
    if (!options.forceIsbn || validIsbn(options.isbn) || isNoIsbn(options.isbn)) return "";
    return "Per usare sempre lo stesso ISBN, inserisci un codice valido di 10 o 13 cifre oppure tredici zeri per i libri senza ISBN.";
  }

  function equivalentIsbn13(value) {
    const original = cleanIsbn(value);
    if (original.length !== 10 || !validIsbn(original)) return "";
    const digits = "978" + original.slice(0, 9);
    const sum = [...digits].reduce((acc, digit, index) => acc + Number(digit) * (index % 2 ? 3 : 1), 0);
    return digits + (10 - sum % 10) % 10;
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
    if (options.forceIsbn) return isbnError(options) ? "" : vintedIsbn(options.isbn);
    const values = [item.parametri?.isbn, item.isbn, isbnFromText(item), options.isbn, fallback];
    const real = values.find(validIsbn);
    if (real) return cleanIsbn(real);
    const marker = values.some(isNoIsbn);
    const bookPath = [options.category, item.parametri?.categoryPath, item.parametri?.categoryFinal, item.categoryPath]
      .some(value => /\b(libri|books)\b/.test(normalize(splitPath(value).join(" "))));
    return marker || bookPath || bookCategory(item, options) ? NO_ISBN : "";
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
    // Prezzo corretto a mano per questo annuncio: vale più della regola del lotto.
    const fixed = parsePrice(item.parametri?.priceFixed);
    if (fixed > 0) return formatPrice(fixed);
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

  /**
   * Impostazioni salvate prima della 2.6.1: erano i valori di partenza di
   * allora (10 foto, tutto minuscolo). Una volta sola, all'aggiornamento.
   */
  function upgradeOptions(saved = {}) {
    return {
      ...saved,
      ...(Number(saved.maxPhotos) === 10 ? { maxPhotos: 20 } : {}),
      ...(saved.textCase === "cronobridge" ? { textCase: "smart" } : {})
    };
  }

  const normalize = (value = "") => String(value).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Richiami da eBay che su Vinted non servono a chi cerca.
  const TITLE_NOISE = /(?:^|[\s([*!-]+)(?:l@@k|(?:sped(?:\.|izione)?|consegna)\s+(?:gratis|gratuita|inclusa)|free\s+(?:shipping|postage)|(?:leggi(?:ere|ete)?|vedi|vedere|guarda)\s+(?:bene\s+)?(?:la\s+|le\s+|in\s+)?(?:descr(?:\.|izione)?|foto|inserzione)(?:\s+e\s+(?:la\s+|le\s+)?(?:descr(?:\.|izione)?|foto))?|come\s+da\s+foto|(?:su\s+)?ebay(?:\.it)?)(?=$|[\s)\]*!.,-])/giu;
  // Il modulo può indicare un limite più stretto. In assenza del limite
  // si usa quello pubblicato nella documentazione Vinted Pro.
  function vintedTitle(value, { min = 5, max = 100, plain = false } = {}) {
    const source = String(value || "");
    const useful = source.replace(TITLE_NOISE, " ");
    let title = (normalize(useful).length >= min ? useful : source)
      .replace(/<\/?[a-z][^>]*>/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#(x[\da-f]+|\d+);/gi, (_, code) => {
        const point = /^x/i.test(code) ? Number.parseInt(code.slice(1), 16) : Number(code);
        return point > 31 && point <= 0x10ffff ? String.fromCodePoint(point) : " ";
      })
      .replace(/&(agrave|egrave|eacute|igrave|ograve|ugrave);/gi, (_, name) => {
        const letters = { agrave: "à", egrave: "è", eacute: "é", igrave: "ì", ograve: "ò", ugrave: "ù" };
        const letter = letters[name.toLowerCase()];
        return /^[A-Z]/.test(name) ? letter.toUpperCase() : letter;
      })
      .replace(/&apos;/gi, "'").replace(/&(?:nbsp|quot|lt|gt);/gi, " ")
      .normalize("NFC")
      .replace(/[\p{Cf}\uFE0E\uFE0F]/gu, "")
      .replace(/[’‘ʼ]/g, "'").replace(/\p{Pd}/gu, "-")
      .replace(/\(\s*(?:cod(?:ice)?\.?|sku|rif(?:erimento)?\.?)\s*[:#-]?\s*[\p{L}\p{N}]+(?:[-._/][\p{L}\p{N}]+)*\s*\)\s*$/iu, " ");
    title = title.replace(/\b([Cc])\+\+(?!\+)/g, "$1 plus plus");
    title = (plain
      ? title.replace(/(?<=[\p{L}\p{N}])\+(?=\s|$)/gu, " Plus").replace(/[^\p{L}\p{N}\p{M}\s]/gu, " ")
      : title.replace(/[^\p{L}\p{N}\p{M}\s'.,/&+-]/gu, " ")
        .replace(/(?:[^\p{L}\p{N}\p{M}\s]\s*){2,}/gu, " ")
        .replace(/(?<=\p{L})-(?=\p{L})/gu, " ")
        .replace(/\s+([,.])/g, "$1"))
      .replace(/\s+/g, " ").trim();
    if (title.length > max) {
      const prefix = title.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
      const boundary = prefix.lastIndexOf(" ");
      title = title[max] !== " " && boundary >= min ? prefix.slice(0, boundary) : prefix;
    }
    const modelPlus = /[\p{L}\p{N}]\+$/u.test(title);
    return title.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}]+$/gu, "") + (modelPlus ? "+" : "");
  }

  const SMALL_WORDS = new Set("a ad ai al alla alle allo agli e ed o od i il lo la le gli l un uno una di del dello della dei degli delle da dal dallo dalla dai dagli dalle in nel nello nella nei negli nelle su sul sullo sulla sui sugli sulle con col per tra fra che non è and of the to for with by de du des et und der die das von".split(" "));
  // Sigle da non scrivere come parole anche nei titoli tutti maiuscoli.
  const ACRONYMS = new Set("DVD CD VHS LP EP BD PC TV HD UHD SD USB LED LCD HDMI GPS RAM SSD GB TB MB ISBN NBA NFL FIFA UEFA FC AC XS XL XXL XXXL PVC RPG DC BUR UTET RAI HP LG JVC AEG TDK BMW VW KTM IBM NASA USA UK EU UE DDR WWF NATO ONU CNR ENI BTS ABBA AC/DC DJ MC UFO SOS OK KO MP3 MP4 VR 3D 2D".split(" "));
  const ROMAN = /^(?:I{2,3}|IV|VI{0,3}|IX|X{1,3}(?:I{1,3}|IV|VI{0,3}|IX)?)$/;
  const VOLUME = /^(?:vol|volume|volumi|parte|tomo|libro|capitolo|episodio|serie|n|numero|atto)$/i;
  const capital = word => word.toLocaleLowerCase("it-IT").replace(/\p{L}/u, c => c.toLocaleUpperCase("it-IT"));

  /** Titoli TUTTI MAIUSCOLI: più di sette lettere su dieci. */
  function isShouty(text = "") {
    const letters = String(text).match(/\p{L}/gu) || [];
    return letters.length >= 4 && letters.filter(c => c !== c.toLocaleLowerCase("it-IT")).length / letters.length > 0.7;
  }

  /**
   * Maiuscole leggibili: le parole scritte TUTTE MAIUSCOLE diventano normali
   * («IL FUGGIASCO» → «Il Fuggiasco»), sigle, taglie, modelli e numeri romani
   * restano. Le parole già scritte bene non si toccano.
   */
  function smartTitleCase(value = "") {
    const text = String(value).trim();
    const shouty = isShouty(text);
    const words = text.split(" ");
    const out = words.map((word, index) => {
      const letters = word.replace(/[^\p{L}]/gu, "");
      if (!letters || word !== word.toLocaleUpperCase("it-IT")) return word;
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+]+$/gu, "");
      const before = (words[index - 1] || "").replace(/[^\p{L}]/gu, "");
      const starts = index === 0 || words[index - 1] === "-";
      if (/^E'$/.test(word)) return starts ? "È" : "è";
      if (/^(?:\p{L}\.)+$/u.test(word)) return word; // iniziali: «A. Manzoni»
      if (SMALL_WORDS.has(bare.toLocaleLowerCase("it-IT")) && !VOLUME.test(before) && (shouty || bare.length > 1)) return starts ? capital(word) : word.toLocaleLowerCase("it-IT");
      if (/\d/.test(bare) || ACRONYMS.has(bare) || ROMAN.test(bare)) return word;
      if (!shouty && letters.length <= 3) return word;
      return word.replace(/[\p{L}\p{M}']+/gu, part => {
        if (part.replace(/'/g, "").length < 2) return part; // E/O, H&M, S.A.
        const elided = part.match(/^(L|D|DELL|NELL|ALL|DALL|SULL|UN|QUELL|QUEST|COM|DOV|C|S|O)'(\p{L}{2,}.*)$/u);
        if (!elided) return capital(part);
        const first = starts || elided[1] === "O" ? capital(elided[1]) : elided[1].toLocaleLowerCase("it-IT");
        return `${first}'${capital(elided[2])}`;
      });
    });
    // Tutto minuscolo: almeno la prima lettera è maiuscola («iPhone» resta).
    if (/^[\p{Ll}\p{M}]+$/u.test(out[0].replace(/[^\p{L}\p{M}]/gu, ""))) out[0] = capital(out[0]);
    return out.join(" ");
  }

  /** Il titolo eBay pronto per Vinted: pulito, leggibile, nei limiti del modulo. */
  function listingTitle(value, { min = 5, max = 100 } = {}) {
    return smartTitleCase(vintedTitle(value, { min, max }));
  }

  function formattingError(text) {
    const words = normalize(text);
    if (/\bisbn\b/.test(words) && /\b(inserisc\w*|obbligatori\w*|richiest\w*|enter|required)\b/.test(words)) return "isbn-required";
    if (/\bisbn\b/.test(words) && /\b(format[oa]?|invalid\w*|non (?:valid\w*|corrett\w*)|cifr\w*|digits?)\b/.test(words)) return "isbn";
    if (/\b(titolo|title)\b/.test(words) && /\b(simbol\w*|symbols?|caratter\w*|characters?|maiuscol\w*|uppercase|capital\w*|cort[oa]|short|lunghezza|length|lung[oa]|long|punteggiatur\w*|punctuation|emoj\w*)\b/.test(words)) return "title";
    if (/\b(lingua|language)\b/.test(words) && /\b(selezion\w*|scegli\w*|specific\w*|obbligatori\w*|richiest\w*|select|choose|required)\b/.test(words)) return "language";
    return "";
  }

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
    const publication = publicationCategory(item, options);
    if (publication) {
      add(publication);
      if (options.categoryAuto !== false) add([...BOOKS_PATH, "Narrativa"]);
      return { chosen: null, guesses, publication: true };
    }
    if (!options.legacy) {
      const guess = vocabularyGuess(item);
      if (guess?.path && guess.confidence === "sicura") add(splitPath(guess.path));
    }
    add(ruleCategory(item, rules));
    return { chosen: null, guesses };
  }

  // ------------------------------------------------------------ Libri
  // Molti titoli di libri non dicono «libro»: «I misteri della jungla nera di
  // Emilio Salgari Malipiero 1971». Li riconoscono l'editore, l'edizione
  // («1^ ed. 1965», «prima edizione»), la rilegatura o l'ISBN.
  const BOOKS_PATH = ["Libri e media", "Libri"];
  const COMICS = "Fumetti, manga e graphic novel";
  const BOOK_PUBLISHER = /\b(mondadori|einaudi|feltrinelli|adelphi|rizzoli|garzanti|bompiani|sellerio|longanesi|giunti|salani|piemme|sonzogno|mursia|fabbri editori|sansoni|vallardi|utet|laterza|zanichelli|hoepli|marsilio|neri pozza|newton compton|curcio|bietti|corbaccio|dall oglio|malipiero|paoline|san paolo|club degli editori|euroclub|mondolibri|urania|fanucci|baldini|guanda|sperling|frassinelli|vallecchi|le monnier|treves|carabba|bur rizzoli|oscar mondadori|edizioni|editore|editori|editrice)\b/;
  const BOOK_WORDS = /\b(libro|libri|romanzo|romanzi|racconti|racconto|poesie|novelle|paperback|hardcover|brossura|rilegato|rilegatura|tascabile|copertina rigida|copertina flessibile|isbn|prima edizione|i edizione|1a edizione|1 edizione|(?:1|i)\s?(?:a\s)?ed(?:iz)?\s\d{4}|grandi narratori|grandi scrittori)\b/;
  // Libri «per finta» o con una categoria loro.
  const NOT_A_BOOK = /\b(rivist\w*|giornal\w*|fascicol\w*|dvd|vhs|blu ray|cd|vinile|vinili|lp|45 giri|33 giri|fumett\w*|manga|puzzle|gioco|giochi|poster|cartolin\w*|francobolli|figurine|album|calendario|agenda|quaderno|segnalibro|portalibri|libreria|scaffale|lampada|t shirt|maglietta)\b/;

  /** Riviste e fumetti mantengono la loro categoria quando il catalogo la offre. */
  function publicationCategory(item = {}, options = {}) {
    const title = normalize(item.title || "");
    const source = splitPath(item.sourceCategory).map(normalize);
    // Una maglietta di un manga o un poster di una rivista non sono una pubblicazione.
    if (!/\b(poster|cartolin\w*|figurine|dvd|vhs|peluche|statuett\w*|maglietta|t shirt|gioco|videogioco)\b/.test(title)) {
      if (/\b(fumett\w*|manga|graphic novel)\b/.test(title) || source.some(part => /^(fumett\w*|manga|graphic novel)\b/.test(part))) {
        return [...BOOKS_PATH, COMICS];
      }
      if (/\b(rivist\w*|periodico|periodici)\b/.test(title) || source.some(part => /^rivist\w*$/.test(part))) {
        return ["Libri e media", "Riviste"];
      }
    }
    return bookCategory(item, options);
  }

  /** «Libri e media > Libri > …» se l'annuncio è un libro, oppure null. */
  function bookCategory(item = {}, options = {}) {
    // Solo il titolo (e la categoria di eBay): nella descrizione «romanzo» o
    // «Mondadori» possono comparire anche per un telefono. Dalla descrizione
    // conta solo un ISBN valido.
    const title = normalize(item.title || "");
    const text = normalize(`${item.title || ""} ${item.sourceCategory || ""}`);
    if (NOT_A_BOOK.test(title)) return null;
    const isbn = [item.parametri?.isbn, item.isbn].some(isbnShape) || (!options.forceIsbn && Boolean(isbnFromText(item)));
    const nonfiction = /\b(saggio|saggi|saggistica|biografia|biografie|autobiografia|manuale|enciclopedi[ae]|dizionario|atlante|trattato)\b/.test(title);
    if (!isbn && !nonfiction && !item.bookSource && !options.bookSource && !BOOK_PUBLISHER.test(text) && !BOOK_WORDS.test(text)) return null;
    if (nonfiction) return [...BOOKS_PATH, "Saggistica"];
    // Il vocabolario sa distinguere narrativa, saggistica, ragazzi… se ha un'idea.
    if (!options.legacy) {
      const guess = vocabularyGuess(item);
      const inBooks = [guess?.path, ...(guess?.candidates || []).map(c => c.path)]
        .find(p => p?.startsWith("Libri e media > Libri > ") && !p.endsWith(COMICS));
      if (inBooks) return splitPath(inBooks);
    }
    if (/\b(fiab\w*|favol\w*|per bambini|per ragazzi|libro per l infanzia)\b/.test(text)) return ["Libri e media", "Libri", "Bambini e ragazzi", "Ragazzi"];
    return [...BOOKS_PATH, "Narrativa"];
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
  function categoryCandidates(item = {}, options = {}, fixedPath = []) {
    for (const chosen of [options.category, item.parametri?.categoryFinal, item.parametri?.categoryPath, fixedPath]) {
      const path = splitPath(chosen);
      if (path.length) return [path.join(" > ")];
    }
    const publication = publicationCategory(item, options);
    if (publication) return [publication.join(" > ")];
    const guess = vocabularyGuess(item);
    if (guess?.path) return [guess.path];
    return guess?.candidates?.[0]?.ambiguous || [];
  }

  /** «Categoria da saltare: Profumi» se l'annuncio è fra quelle da saltare, oppure "". */
  function skipByCategory(item = {}, options = {}, fixedPath = []) {
    const list = options.skipCategories || [];
    const engine = globalThis.DuoAiCategorie;
    if (!list.length || !engine?.skipReason) return "";
    return engine.skipReason(categoryCandidates(item, options, fixedPath), list, item.title || "");
  }

  const photoCount = (item = {}) => new Set([...(item.imageUrls || []), ...(item.archiveImageKeys || [])]).size;

  /** Cosa manca, nei dati, per pubblicare senza nessuno che controlla. */
  function missingData(item = {}, options = {}, fixedPath = [], rules = []) {
    const missing = [];
    if (String(item.title || "").trim().length < 5) missing.push("titolo");
    if (options.descriptionMode === "replace" ? descriptionError(options) : String(item.description || "").trim().length < 5) missing.push("descrizione");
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
  function skipByOptions(item = {}, options = {}, fixedPath = []) {
    const category = skipByCategory(item, options, fixedPath);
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
    const only = Array.isArray(state.onlyKeys) ? new Set(state.onlyKeys) : null;
    return queue.findIndex(q => q.status === "pending" && !q.autoError && !skip.has(q.key) && (!only || only.has(q.key)));
  }

  const canRetryItem = item => item.status === "pending" && Boolean(item.autoError) && !/^Esito incerto\b/i.test(item.autoError);

  function runKeys(queue, state) {
    return state.onlyKeys ?? queue.filter(item => {
      const added = item.addedAt || item.createdAt;
      return !added || !state.startedAt || added <= state.startedAt;
    }).map(item => item.key);
  }

  function resumeActions(queue, state, held = []) {
    if (!state?.runId || state.running || !(state.resumable ?? Boolean(state.reason)) || !(state.done < state.limit)) {
      return { canResume: false, canRecover: false };
    }
    const onlyKeys = runKeys(queue, state);
    const exclude = [...(state.exclude || []), ...held];
    const scope = new Set(onlyKeys);
    const blocked = new Set(exclude);
    return {
      canResume: nextIndex(queue, { ...state, onlyKeys, exclude }) >= 0,
      canRecover: queue.some(item => scope.has(item.key) && !blocked.has(item.key) && canRetryItem(item)),
    };
  }

  const isNewListingPath = path => /^\/items\/new\/?$/i.test(path);
  /** Un profilo, da solo, non conferma che Vinted abbia caricato l'annuncio. */
  const isSuccessPath = path => /^\/items\/\d+(?:-[^/]*)?\/?$/i.test(path);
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

  globalThis.CronoBridgeAutopilotCore = {
    STATE_KEY, PAUSE_KEY, ADVANCE_KEY, STAGE_KEY, UNCERTAIN, OPTIONS_KEY, MODES, PARCELS, CONDITIONS, PAUSES, ATTEMPTS, MAX_FAILURES_IN_A_ROW,
    upgradeOptions, PRICE_RULES, PRICE_ROUNDS, PHOTO_MAX, PHOTO_MIN,
    DEFAULT_OPTIONS, normalizeOptions, normalize, mapCondition, conditionFor, categoryFor, categoryPlan, bookCategory, missingData, skipByOptions, skipByCategory, categoryCandidates,
    vintedTitle, smartTitleCase, isShouty, listingTitle, formattingError, equivalentIsbn13, descriptionError, isbnError, cleanIsbn, isbnShape, validIsbn, isbnFromText, isbnFor, isNoIsbn, vintedIsbn, NO_ISBN, parsePrice, priceFor, photoCount, splitPath,
    nextIndex, canRetryItem, runKeys, resumeActions, isNewListingPath, isSuccessPath, isLoginPath, isSessionPath, isPerfume, PERFUME_CONDITION, isAlcohol
  };
})();
