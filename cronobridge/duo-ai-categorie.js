// Duo AI · categorie: dal titolo (e un po' dalla descrizione) alla categoria
// di Vinted, senza aprire Vinted.
//
// Come ragiona:
// - conosce tutte le categorie di Vinted (vinted-catalog.js) e un vocabolario
//   di parole e frasi per ognuna (cronobridge/vocabolario/*.js), più le parole
//   ricavate dai nomi stessi delle categorie;
// - cerca l'OGGETTO del titolo: in italiano di solito è il primo nome
//   («Controller colore militare» → controller). Le parole dopo «colore»,
//   «stile», «fantasia»… descrivono, non dicono cos'è; quelle dopo «per»,
//   «con», «di», «da» contano meno («Custodia per iPhone» è una custodia);
// - le frasi più lunghe battono le parole singole («piatti per batteria»
//   batte «piatti»); alcune parole valgono solo con altre vicino (need) o mai
//   con altre (not): «tastiera» con «pianoforte» è uno strumento;
// - vestiti e scarpe: donna, uomo, bambina o bambino si capiscono da parole e
//   taglie; se non è scritto da nessuna parte non si indovina;
// - dice quanto è sicuro: «sicura», «probabile» o «incerta».
(function (root) {
  "use strict";

  const STOP = new Set(("il lo la i gli le l un uno una un' di a da in con su per tra fra e ed o od del dello della dei degli delle " +
    "al allo alla ai agli alle dal dallo dalla dai dagli dalle nel nello nella nei negli nelle sul sullo sulla sui sugli sulle " +
    "col coi the of and for with an d").split(" "));
  // Dopo queste, la parola conta meno: «custodia per iphone», «vaso con fiori».
  const PREP = new Set("per da con in di senza su sopra sotto contro tipo come of for with del dello della dei degli delle".split(" "));
  // Dopo queste, la parola descrive soltanto: «controller colore militare».
  const ATTR = new Set(("colore colori color colour colorazione tinta tinte tonalita stile style tema temi motivo motivi fantasia fantasie " +
    "effetto look ispirato ispirata ispirati ispirate finitura decoro decori disegno disegni stampa stampe trama gusto aroma profumazione " +
    "fragranza variante versione edizione serie linea collezione").split(" "));
  // Parole che non sono l'oggetto e non spostano «la prima parola».
  const FILLER = new Set(("lotto lotti stock set kit coppia paio pezzi pezzo pz nuovo nuova nuovi nuove usato usata usati usate originale " +
    "originali vintage antico antica antichi antiche raro rara rari rare rarissimo rarissima bellissimo bellissima bellissimi bellissime splendido " +
    "splendida ottimo ottima ottime ottimi perfetto perfetta perfette perfetti condizioni stato vendo vendesi offerta occasione introvabile " +
    "collezione collezionismo da collezione epoca d epoca anni old retro marca marchio firmato firmata griffato griffata autentico autentica " +
    "genuino genuina unico unica esclusivo esclusiva grande grandi piccolo piccola piccoli piccole medio media mini maxi super top " +
    "bello bella belli belle magnifico magnifica elegante eleganti nuovissimo nuovissima sigillato sigillata imballato imballata " +
    "scatola scatolato boxed completo completa completi complete funzionante funzionanti originale nr n numero").split(" "));
  // Contenitori di quantità: «set di bicchieri» = bicchieri.
  const QUANTITY = new Set("set kit lotto lotti stock coppia paio serie collezione confezione insieme gruppo pacco blocco servizio assortimento".split(" "));

  // Genere, dal testo.
  const WOMAN = /\b(donna|donne|femminile|femminili|signora|lady|ladies|woman|women|womens|ragazza|ragazze)\b/;
  const MAN = /\b(uomo|uomini|maschile|maschili|man|men|mens|gentleman)\b/;
  const GIRL = /\b(bambina|bambine|bimba|bimbe|neonata|neonate|ragazzina|ragazzine|fanciulla)\b/;
  const BOY = /\b(bambino|bimbo|bimbi maschio|neonato|ragazzino|ragazzini|fanciullo)\b/;
  const KID = /\b(bambini|bimbi|neonati|neonato|neonata|bebe|baby|kids|kid|junior|infant|toddler|prima infanzia|cameretta)\b/;
  const KID_SIZE = /\b(\d{1,2})\s*(?:-\s*\d{1,2}\s*)?(anni|anno|mesi|mese|months|years|yrs)\b/;
  const KID_SIZE_SHORT = /\b(?:taglia|tg|tg\.)\s*(?:\d{1,2}\s*(?:a|m)|62|68|74|80|86|92|98|104|110|116|122|128|134|140|146|152)\b/;
  const UNISEX = /\b(unisex)\b/;

  const normalize = (value = "") => String(value || "")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'`´]/g, " ")
    .replace(/&/g, " e ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  /** Radice semplice: singolare e plurale, maschile e femminile insieme. */
  function stem(word) {
    let s = word;
    if (/^\d+$/.test(s) || s.length <= 3) return s;
    if (s.length > 4 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
    if (/[aeiou]$/.test(s)) s = s.length > 5 && /i[aeiou]$/.test(s) ? s.slice(0, -2) : s.slice(0, -1);
    s = s.replace(/ch$/, "c").replace(/gh$/, "g");
    return s;
  }

  // Il testo diviso in parole: per ognuna la radice, se conta e cosa c'è prima.
  function tokens(text) {
    const raw = normalize(text).split(" ").filter(Boolean);
    const out = [];
    let content = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = raw[i];
      if (STOP.has(w) && !PREP.has(w)) continue;
      if (PREP.has(w)) continue;
      const prev = raw[i - 1] || "";
      const before = raw[i - 2] || "";
      out.push({
        word: w,
        stem: stem(w),
        at: i,
        // Posizione fra le parole che contano (numeri e riempitivi esclusi).
        rank: content,
        afterAttr: ATTR.has(prev),
        // «set di bicchieri», «coppia di vasi»: la preposizione non pesa.
        afterPrep: PREP.has(prev) && !(QUANTITY.has(before) || !before),
      });
      if (!/^\d+$/.test(w) && !FILLER.has(w) && !ATTR.has(w)) content++;
    }
    return out;
  }

  const stems = text => tokens(text).map(t => t.stem);

  // ---------------------------------------------------------------- Catalogo

  let catalogPaths = [];
  let catalogSet = new Set();
  let catalogNorm = new Map();
  let byLeaf = new Map();

  function setCatalog(paths) {
    const list = (paths || []).map(p => (Array.isArray(p) ? p[1] : p)).map(p => String(p || "").split(/\s*>\s*/).filter(Boolean).join(" > ")).filter(Boolean);
    if (list.length < 50) return false;
    catalogPaths = [...new Set(list)];
    catalogSet = new Set(catalogPaths);
    catalogNorm = new Map(catalogPaths.map(p => [normalize(p), p]));
    byLeaf = new Map();
    for (const path of catalogPaths) {
      const leaf = normalize(path.split(" > ").at(-1));
      if (!byLeaf.has(leaf)) byLeaf.set(leaf, []);
      byLeaf.get(leaf).push(path);
    }
    index = null;
    return true;
  }

  const exists = path => catalogSet.has(Array.isArray(path) ? path.join(" > ") : String(path || ""));
  // Il nome esatto del catalogo anche se scritto con ' invece di ’ o maiuscole diverse.
  const canon = path => (catalogSet.has(path) ? path : catalogNorm.get(normalize(path)) || "");

  /** Le categorie possibili per un testo come «Profumi» o «Donna > Bellezza > Profumi». */
  function resolve(text) {
    const parts = String(Array.isArray(text) ? text.join(" > ") : text || "").split(/\s*(?:>|->|→)\s*/).filter(Boolean);
    if (!parts.length) return [];
    const full = parts.join(" > ");
    if (catalogSet.has(full)) return [full];
    const options = byLeaf.get(normalize(parts.at(-1))) || [];
    if (parts.length === 1) return options;
    const parents = normalize(parts.slice(0, -1).join(" "));
    const exact = options.filter(p => normalize(p.split(" > ").slice(0, -1).join(" ")) === parents);
    if (exact.length) return exact;
    const near = options.filter(p => normalize(p).includes(parents) || parents.includes(normalize(p.split(" > ").slice(0, -1).join(" "))));
    return near.length ? near : options;
  }

  // ---------------------------------------------------------------- Vocabolario

  let index = null;
  let stats = { terms: 0, entries: 0, derived: 0, paths: 0, unknownPaths: [], collapsed: [], selfNot: [] };

  const GENERIC_HEADS = new Set(stems(("accessori accessorio altri altre altro altra parti parte componenti componente set kit custodie custodia borse borsa supporti supporto " +
    "coperture copertura strumenti strumento attrezzatura attrezzature articoli articolo prodotti prodotto materiali materiale dispositivi dispositivo " +
    "utensili utensile apparecchiature ricambi ricambio pezzi pezzo abbigliamento decorazioni decorazione giochi gioco cura vestiti vestito " +
    "lame lama dischi disco cavi cavo tubi tubo filtri filtro protezioni protezione sistemi sistema basi base cinghie cinghia contenitori " +
    "accessoristica elementi elemento oggetti oggetto speciali speciale vari varie mobili").split(" ").join(" ")));

  // Una voce del vocabolario: target è un percorso o un oggetto per genere.
  function addTerm(map, phrase, entry) {
    const st = stems(phrase);
    if (!st.length) return;
    const key = st[0];
    if (!map.has(key)) map.set(key, []);
    map.get(key).push({ ...entry, stems: st, phrase });
    stats.terms++;
    // «sony e» diventa solo «sony»: da rivedere nel vocabolario.
    if (entry.src === "vocabolario" && st.length === 1 && normalize(phrase).split(" ").length > 1) stats.collapsed.push(phrase);
  }

  const splitTerms = text => String(text || "").split(/\s*[,;\n]\s*/).map(t => t.trim()).filter(Boolean);
  const stemSet = text => new Set(splitTerms(text).flatMap(t => stems(t)));
  const phraseList = text => splitTerms(text).map(t => stems(t)).filter(s => s.length);

  function targetPaths(target) {
    if (typeof target === "string") return [target];
    return Object.values(target || {}).filter(Boolean);
  }

  function build() {
    const map = new Map();
    const ctx = new Map();
    stats = { terms: 0, entries: 0, derived: 0, paths: 0, unknownPaths: [], collapsed: [], selfNot: [] };
    const covered = new Set();
    const vocab = root.DUO_AI_VOCABOLARIO || [];
    for (const raw of vocab) {
      if (!Array.isArray(raw)) continue;
      if (raw[0] === "ctx") {
        const [, prefix, words, w = 1] = raw;
        for (const phrase of splitTerms(words)) addTerm(ctx, phrase, { prefix, w });
        continue;
      }
      const [rawTarget, words, opts = {}] = raw;
      const target = typeof rawTarget === "string" ? canon(rawTarget) || rawTarget
        : Object.fromEntries(Object.entries(rawTarget || {}).filter(([, v]) => v).map(([k, v]) => [k, canon(v) || v]));
      const paths = targetPaths(target);
      const bad = paths.filter(p => catalogSet.size && !catalogSet.has(p));
      if (bad.length) { stats.unknownPaths.push(...bad); continue; }
      paths.forEach(p => covered.add(p));
      stats.entries++;
      // Un «not» che è dentro una frase della voce stessa la spegnerebbe sempre
      // («a quadri» → «quadri» per la voce «quadro»): si ignora.
      const own = splitTerms(words).map(t => stems(t));
      const inside = (big, ph) => big.some((_, i) => ph.every((x, j) => big[i + j] === x));
      const not = opts.not ? phraseList(opts.not).filter(ph => {
        const self = own.some(o => inside(o, ph));
        if (self) stats.selfNot.push(`${ph.join(" ")} (${paths[0]})`);
        return !self;
      }) : null;
      const entry = {
        target,
        w: opts.w ?? 1,
        need: opts.need ? phraseList(opts.need) : null,
        not: not && not.length ? not : null,
        prefer: opts.prefer || "",
        src: "vocabolario",
      };
      for (const phrase of splitTerms(words)) addTerm(map, phrase, entry);
    }
    // Parole ricavate dai nomi delle categorie, per tutte quelle del catalogo:
    // «Lampade da tavolo» → «lampada da tavolo»; vestiti con lo stesso nome per
    // donna, uomo e bambini diventano una voce sola per genere.
    const gendered = new Map();
    const genderOf = path => (path.startsWith("Donna > ") ? "d" : path.startsWith("Uomo > ") ? "u"
      : path.startsWith("Bambini > Abbigliamento bambina") ? "bf" : path.startsWith("Bambini > Abbigliamento bambino") ? "bm" : "");
    for (const path of catalogPaths) {
      const g = genderOf(path);
      const leaf = path.split(" > ").at(-1);
      if (/^(altr[oie]|altri|altre)\b/i.test(leaf) || /^altro$/i.test(leaf)) continue;
      if (g) {
        // Lo stesso nome nello stesso reparto (es. «Guanti» sportivi e no): si tiene il più corto.
        const key = `${normalize(leaf)}|${path.split(" > ").length > 4 ? "deep" : ""}`;
        if (!gendered.has(key)) gendered.set(key, { leaf, target: {} });
        const t = gendered.get(key).target;
        if (!t[g] || t[g].length > path.length) t[g] = path;
      } else {
        derive(map, path, leaf, path);
      }
    }
    for (const { leaf, target } of gendered.values()) derive(map, Object.values(target)[0], leaf, target);
    stats.paths = covered.size;
    index = { map, ctx };
  }

  function derive(map, anyPath, leaf, target) {
    for (const part of leaf.split(/\s*(?:,|\be\b|\bed\b|\bo\b)\s*/i).map(p => p.trim()).filter(Boolean)) {
      const st = stems(part);
      if (!st.length) continue;
      if (st.length === 1 && GENERIC_HEADS.has(st[0])) continue;
      addTerm(map, part, { target, w: st.length > 1 ? 0.8 : 0.6, need: null, not: null, src: "catalogo" });
      stats.derived++;
    }
  }

  // ---------------------------------------------------------------- Genere

  function genderFrom(text) {
    const t = normalize(text);
    const kidSize = (() => {
      const m = KID_SIZE.exec(t);
      return (m && Number(m[1]) <= 16) || KID_SIZE_SHORT.test(t);
    })();
    if (GIRL.test(t)) return "bf";
    if (BOY.test(t)) return "bm";
    const woman = WOMAN.test(t);
    const man = MAN.test(t);
    if (KID.test(t) || kidSize) return woman && !man ? "bf" : man && !woman ? "bm" : "b";
    if (UNISEX.test(t) || (woman && man)) return "x";
    if (woman) return "d";
    if (man) return "u";
    return "";
  }

  // Il percorso giusto per il genere; altrimenti le possibilità.
  function pickGender(target, gender, fallback, prefer = "") {
    if (typeof target === "string") return { path: target };
    const has = k => Boolean(target[k]);
    const take = k => ({ path: target[k] });
    const unique = list => [...new Set(list)];
    const choose = (keys, why) => {
      const paths = unique(keys.map(k => target[k]));
      return paths.length === 1 ? { path: paths[0] } : { ambiguous: paths, why };
    };
    if (gender && gender !== "b" && gender !== "x" && has(gender)) return take(gender);
    if (gender === "b") {
      const kids = ["bf", "bm"].filter(has);
      if (kids.length === 1) return take(kids[0]);
      if (fallback === "donna" && has("bf")) return take("bf");
      if (fallback === "uomo" && has("bm")) return take("bm");
      if (kids.length) return choose(kids, "bambina o bambino non è scritto");
    }
    // Adulti: se il capo esiste per uno solo (gonna, reggiseno…) è quello.
    const adults = ["d", "u"].filter(has);
    if (gender === "bf" || gender === "bm") {
      // Il capo non c'è per bambini: quello da adulto.
      if (adults.length === 1) return take(adults[0]);
    }
    if (adults.length === 1) return take(adults[0]);
    if (fallback === "donna" && has("d")) return take("d");
    if (fallback === "uomo" && has("u")) return take("u");
    // Oggetti di tutti (valigie, portafogli…): quello che la voce preferisce.
    if (prefer && has(prefer)) return take(prefer);
    if (!adults.length) return choose(["bf", "bm"].filter(has), "bambina o bambino non è scritto");
    return choose(adults, gender === "x" ? "è unisex: donna o uomo?" : "donna o uomo non è scritto");
  }

  // ---------------------------------------------------------------- Ricerca

  function hasPhrase(list, phrases) {
    if (!phrases) return false;
    return phrases.some(ph => {
      for (let i = 0; i + ph.length <= list.length; i++) {
        let ok = true;
        for (let j = 0; j < ph.length && ok; j++) ok = list[i + j] === ph[j];
        if (ok) return true;
      }
      return false;
    });
  }

  function matches(map, toks) {
    const found = [];
    for (let i = 0; i < toks.length; i++) {
      for (const term of map.get(toks[i].stem) || []) {
        if (i + term.stems.length > toks.length) continue;
        let ok = true;
        for (let j = 1; j < term.stems.length && ok; j++) ok = toks[i + j].stem === term.stems[j];
        if (ok) found.push({ term, start: toks[i], end: i + term.stems.length - 1 });
      }
    }
    return found;
  }

  /**
   * La categoria di un annuncio.
   * item: { title, description, sourceCategory }
   * options.gender: "" | "donna" | "uomo" — da usare quando non è scritto.
   */
  function classify(item = {}, options = {}) {
    if (!index) build();
    const title = String(item.title || "");
    const description = String(item.description || "").replace(/<[^>]*>/g, " ").slice(0, 600);
    const source = String(item.sourceCategory || "");
    const sets = [
      { toks: tokens(title), weight: 1, kind: "titolo" },
      { toks: tokens(source), weight: 0.55, kind: "categoria eBay", flat: true },
      { toks: tokens(description), weight: 0.3, kind: "descrizione", flat: true },
    ];
    const allStems = sets.flatMap(s => s.toks.map(t => t.stem));
    const titleGender = genderFrom(title);
    const gender = titleGender || (() => {
      const g = genderFrom(`${source} ${description}`);
      return g === "x" ? "" : g;
    })();

    const scores = new Map();
    const add = (key, data, score, why) => {
      const cur = scores.get(key) || { ...data, score: 0, best: 0, why: "" };
      if (score > cur.best) { cur.score = cur.score - cur.best * 0.25 + score; cur.best = score; cur.why = why; }
      else cur.score += score * 0.25;
      scores.set(key, cur);
    };
    for (const set of sets) {
      if (!set.toks.length) continue;
      for (const m of matches(index.map, set.toks)) {
        const { term, start } = m;
        if (term.need && !hasPhrase(allStems, term.need)) continue;
        if (term.not && hasPhrase(allStems, term.not)) continue;
        // La prima parola che conta è quasi sempre l'oggetto.
        const pos = set.flat ? 0.7 : Math.max(0.35, 1 - 0.16 * start.rank);
        const ctx = start.afterAttr ? 0.12 : start.afterPrep ? 0.45 : 1;
        const spec = 1 + 0.55 * (term.stems.length - 1);
        const score = term.w * spec * pos * ctx * set.weight;
        const why = `${set.kind}: «${term.phrase}»`;
        const choice = pickGender(term.target, gender, options.gender, term.prefer);
        if (choice.path) add(choice.path, { path: choice.path }, score, why);
        else add(`?${choice.ambiguous.join("|")}`, { ambiguous: choice.ambiguous, whyGender: choice.why }, score, why);
      }
    }
    // Parole di contesto: «per cani» spinge Animali, «cucina» spinge Casa…
    for (const set of sets) {
      for (const m of matches(index.ctx, set.toks)) {
        const bonus = 0.3 * m.term.w * set.weight;
        for (const cur of scores.values()) {
          const paths = cur.path ? [cur.path] : cur.ambiguous;
          if (paths.some(p => p.startsWith(m.term.prefix))) cur.score += bonus;
        }
      }
    }
    const ranked = [...scores.values()].sort((a, b) => b.score - a.score);
    // Varianti dello stesso capo (donna/uomo) non sono «concorrenti».
    const best = ranked[0];
    if (!best) return { path: null, confidence: "", score: 0, why: "nessuna parola conosciuta", candidates: [], gender };
    const sameThing = c => {
      const a = best.path ? [best.path] : best.ambiguous;
      const b = c.path ? [c.path] : c.ambiguous;
      return a.some(p => b.includes(p));
    };
    const second = ranked.find(c => c !== best && !sameThing(c));
    const s1 = best.score;
    const s2 = second ? second.score : 0;
    let confidence = "incerta";
    if (s1 >= 0.85 && s1 >= s2 * 1.6) confidence = "sicura";
    else if (s1 >= 0.45 && s1 >= s2 * 1.2) confidence = "probabile";
    const candidates = ranked.slice(0, 6).map(c => ({ path: c.path || null, ambiguous: c.ambiguous || null, score: Math.round(c.score * 100) / 100, why: c.why }));
    if (best.ambiguous) {
      return { path: null, ambiguous: best.ambiguous, confidence, score: s1, why: `${best.why} — ${best.whyGender}`, candidates, gender };
    }
    return { path: best.path, parts: best.path.split(" > "), confidence, score: s1, why: best.why, candidates, gender };
  }

  // ---------------------------------------------------------------- Categorie da saltare

  // Gruppi pronti per «Categorie da saltare». words: parole che bastano anche
  // se la categoria non si capisce (un profumo è un profumo).
  const SKIP_GROUPS = [
    { id: "profumi", label: "Profumi", prefixes: ["Donna > Bellezza > Profumi", "Uomo > Cura del corpo > Dopobarba e colonia"],
      words: /\b(profum[oi]|fragranz[ae]|eau de (parfum|toilette|cologne)|edp|edt|colonia|parfum|cologne|dopobarba|after ?shave)\b/ },
    { id: "bellezza", label: "Trucchi e cura del corpo", prefixes: ["Donna > Bellezza", "Uomo > Cura del corpo", "Elettronica > Elettronica per la bellezza e cura personale"] },
    { id: "libri", label: "Libri", prefixes: ["Libri e media > Libri"] },
    { id: "riviste", label: "Riviste e fumetti", prefixes: ["Libri e media > Riviste", "Libri e media > Libri > Fumetti, manga e graphic novel"] },
    { id: "media", label: "Musica e film (CD, vinili, DVD)", prefixes: ["Libri e media > Musica", "Libri e media > Video"] },
    { id: "donna", label: "Vestiti, scarpe e borse da donna", prefixes: ["Donna"] },
    { id: "uomo", label: "Vestiti, scarpe e borse da uomo", prefixes: ["Uomo"] },
    { id: "bambini-vestiti", label: "Abbigliamento per bambini", prefixes: ["Bambini > Abbigliamento bambina", "Bambini > Abbigliamento bambino"] },
    { id: "infanzia", label: "Prima infanzia (passeggini, seggiolini, biberon…)", prefixes: ["Bambini > Passeggini, marsupi e seggiolini per auto", "Bambini > Allattamento e alimentazione", "Bambini > Bagnetto e cambio", "Bambini > Sonno e biancheria da letto", "Bambini > Salute e gravidanza", "Bambini > Attrezzature di sicurezza per bambini", "Bambini > Arredamento e decorazioni"] },
    { id: "giocattoli", label: "Giocattoli", prefixes: ["Bambini > Giocattoli"] },
    { id: "gioielli", label: "Gioielli e orologi", prefixes: ["Accessori > Gioielli", "Accessori > Orologi"] },
    { id: "accessori", label: "Accessori (cinture, sciarpe, occhiali…)", prefixes: ["Accessori"] },
    { id: "videogiochi", label: "Videogiochi e console", prefixes: ["Elettronica > Videogiochi e console"] },
    { id: "telefoni", label: "Telefoni, tablet e computer", prefixes: ["Elettronica > Telefoni cellulari e comunicazione", "Elettronica > Tablet, e-reader e accessori", "Elettronica > Computer e accessori"] },
    { id: "elettronica", label: "Tutta l'elettronica", prefixes: ["Elettronica"] },
    { id: "cucina", label: "Cucina e tavola", prefixes: ["Casa > Stoviglie", "Casa > Utensili da cucina", "Casa > Utensili per cucina e forno", "Casa > Piccoli elettrodomestici da cucina"] },
    { id: "arredo", label: "Oggetti per la casa (vasi, quadri, lampade…)", prefixes: ["Casa > Accessori per la casa", "Casa > Tessili", "Casa > Festeggiamenti e feste"] },
    { id: "bricolage", label: "Attrezzi, bricolage e giardino", prefixes: ["Casa > Attrezzi e bricolage", "Casa > Esterni e giardino"] },
    { id: "animali", label: "Animali", prefixes: ["Casa > Animali"] },
    { id: "sport", label: "Sport", prefixes: ["Sport"] },
    { id: "musica", label: "Strumenti musicali", prefixes: ["Hobby e collezionismo > Strumenti e attrezzature musicali"] },
    { id: "collezionismo", label: "Monete, francobolli, cartoline e cimeli", prefixes: ["Hobby e collezionismo > Monete e banconote", "Hobby e collezionismo > Francobolli", "Hobby e collezionismo > Cartoline", "Hobby e collezionismo > Cimeli"] },
    { id: "carte", label: "Carte collezionabili", prefixes: ["Hobby e collezionismo > Carte collezionabili"] },
    { id: "creativita", label: "Arte, cucito e fai da te", prefixes: ["Hobby e collezionismo > Arte e creatività"] },
  ];

  /** Le regole «salta» come prefissi di percorso: id di gruppo o percorsi scritti a mano. */
  function skipPrefixes(list = []) {
    const out = [];
    for (const value of list || []) {
      const group = SKIP_GROUPS.find(g => g.id === value);
      if (group) out.push(...group.prefixes.map(p => ({ prefix: p, label: group.label, group })));
      else if (String(value || "").trim()) out.push({ prefix: String(value).split(/\s*(?:>|->|→)\s*/).filter(Boolean).join(" > "), label: String(value).split(/\s*>\s*/).at(-1) });
    }
    return out;
  }

  /**
   * Motivo per saltare l'annuncio («Categoria da saltare: Profumi»), oppure "".
   * paths: le categorie possibili (una se sicura); text: titolo, per le parole.
   */
  function skipReason(paths = [], list = [], text = "") {
    const rules = skipPrefixes(list);
    if (!rules.length) return "";
    const under = (path, prefix) => path === prefix || path.startsWith(`${prefix} > `);
    const resolved = (paths || []).filter(Boolean);
    if (resolved.length) {
      const hit = rules.find(r => resolved.every(p => under(p, r.prefix)));
      if (hit) return `Categoria da saltare: ${hit.label}`;
    }
    const t = normalize(text);
    const byWords = rules.find(r => r.group?.words && r.group.words.test(t));
    return byWords ? `Categoria da saltare: ${byWords.label}` : "";
  }

  function vocabularyStats() {
    if (!index) build();
    const leaves = catalogPaths.length;
    return { ...stats, leaves };
  }

  setCatalog(root.DUO_AI_VINTED_CATALOG?.paths || []);

  root.DuoAiCategorie = {
    classify, normalize, stem, stems, tokens, genderFrom,
    setCatalog, exists, resolve, catalogPaths: () => catalogPaths.slice(),
    SKIP_GROUPS, skipPrefixes, skipReason,
    stats: vocabularyStats, rebuild: () => { index = null; build(); },
  };
})(globalThis);
