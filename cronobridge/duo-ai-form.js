// Duo AI: il modulo con le impostazioni del pilota automatico. Lo stesso
// nella pagina Vinted di DuoFind e nella coda di CronoBridge. Script classico
// (CronoBridge) che l'app importa per l'effetto: tutto sta in
// globalThis.DuoAiForm. Le regole e i valori ammessi sono in autopilot-core.js.
(() => {
  const core = globalThis.CronoBridgeAutopilotCore;
  if (!core) throw new Error("Duo AI: manca autopilot-core.js");

  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MODES = {
    check: ["Prova", "Compila e controlla ogni annuncio, senza pubblicare nulla"],
    draft: ["Salva bozze", "Salva su Vinted senza mettere in vendita (se il tuo account ha le bozze)"],
    publish: ["Pubblica", "Mette in vendita davvero, uno dopo l'altro"]
  };
  const ROUND_LABELS = { 0: "non arrotondare", 0.5: "a 0,50 €", 1: "all'euro", 5: "a 5 €" };
  const euro = n => `${String(n).replace(".", ",")} €`;

  const select = (name, values, chosen) => `<select name="${name}">${values.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(chosen) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
  const field = (label, control, note = "") => `<label class="duoai-field"><span>${label}</span>${control}${note ? `<small>${note}</small>` : ""}</label>`;
  const toggle = (name, checked, title, note = "") => `<label class="duoai-toggle"><input type="checkbox" name="${name}" ${checked ? "checked" : ""}><span><b>${title}</b>${note ? `<small>${note}</small>` : ""}</span></label>`;
  const group = (id, title, body, open = false) => `<details class="duoai-group" data-group="${id}" ${open ? "open" : ""}><summary><b>${title}</b><span class="duoai-sum" data-sum="${id}"></span></summary><div class="duoai-body">${body}</div></details>`;

  // Le categorie da saltare: i gruppi del vocabolario di Duo AI
  // (duo-ai-categorie.js). Senza vocabolario il gruppo non c'è.
  const skipGroups = () => globalThis.DuoAiCategorie?.SKIP_GROUPS || [];
  function skipGroup(o) {
    const groups = skipGroups();
    if (!groups.length) return "";
    const chosen = new Set(o.skipCategories || []);
    const other = (o.skipCategories || []).filter(v => !groups.some(g => g.id === v));
    return group("skip", "Categorie da saltare", `
      <small class="duoai-note">Gli annunci di queste categorie Duo AI non li tocca: li salta e passa al prossimo. Li riconosce dalle parole del titolo (per esempio «profumo», «eau de toilette»).</small>
      <div class="duoai-skip">${groups.map(g => `<label class="duoai-toggle"><input type="checkbox" name="skipCategories" value="${esc(g.id)}" ${chosen.has(g.id) ? "checked" : ""}><span><b>${esc(g.label)}</b></span></label>`).join("")}</div>
      ${other.map(v => `<input type="hidden" name="skipCategories" value="${esc(v)}">`).join("")}
    `);
  }

  /**
   * @param {HTMLElement} root dove disegnare il modulo
   * @param {{options?: object, crono?: {category?: string, isbn?: string, priceStrategy?: string}, categories?: string[], onChange?: (options: object) => void}} ctx
   */
  function render(root, ctx = {}) {
    const o = core.normalizeOptions(ctx.options || {});
    const crono = ctx.crono || {};
    const categories = [...new Set(ctx.categories || [])];
    const listId = `duoai-cats-${Math.random().toString(36).slice(2, 8)}`;
    const queueLabel = crono.priceStrategy === "adjusted" ? "Come in coda (CronoBridge: Adattato, +10%)" : "Come in coda (CronoBridge: Originale)";
    root.classList.add("duoai");
    root.innerHTML = `
      <div class="duoai-modes" role="radiogroup" aria-label="Cosa fare">
        ${Object.entries(MODES).map(([mode, [title, sub]]) => `<label class="duoai-mode"><input type="radio" name="mode" value="${mode}" ${o.mode === mode ? "checked" : ""}><span><b>${title}</b><small>${sub}</small></span></label>`).join("")}
      </div>
      ${ctx.sourceCategories?.length ? `<section class="duoai-source">
        <h3>Da quali annunci eBay partire</h3>
        ${field("Origine degli annunci", select("sourceKind", [["ebay", "Scegli una categoria dal mio eBay"], ["queue", ctx.source?.scoped ? "Lotto appena preparato" : "Coda già preparata"]], ctx.source?.kind || "ebay"))}
        <div data-source-ebay>
          ${field("Categoria di partenza su eBay", select("sourceCategory", [...ctx.sourceCategories.map(c => [c.id, c.label]), ["custom", "Altra categoria eBay (ID)"]], ctx.source?.categoryId ?? "267"))}
          <div data-source-custom hidden>${field("ID categoria eBay", '<input name="sourceCategoryId" inputmode="numeric" maxlength="10" placeholder="ID numerico della categoria eBay">')}</div>
          ${field("Quanto scansionare su eBay", select("sourceScan", [["batch", "Fermati quando trovi abbastanza annunci da pubblicare"], ["all", "Leggi tutta la categoria, poi prepara il lotto"]], ctx.source?.scanAll ? "all" : "batch"))}
          <small class="duoai-note">Uso l’archivio Vinted già salvato e prendo soltanto articoli della categoria eBay scelta, compresi quelli già in coda ancora da pubblicare. «Quanti annunci» imposta la dimensione del lotto anche se scansioni tutta la categoria.</small>
        </div>
        <small class="duoai-note" data-source-queue hidden>Uso la coda esistente${ctx.source?.scoped ? ', limitata al lotto appena preparato' : ', che può contenere categorie diverse'}. Per scegliere soltanto i libri seleziona l’origine eBay qui sopra.</small>
      </section>` : ""}
      <div class="duoai-row">
        ${field("Quanti annunci", `<input name="limit" type="number" inputmode="numeric" min="1" max="${Number.MAX_SAFE_INTEGER}" step="1" required value="${esc(o.limit)}">`)}
        ${field("Pausa fra uno e l'altro", select("pauseSec", core.PAUSES.map(n => [n, n < 120 ? `${n} secondi` : `${n / 60} minuti`]), o.pauseSec))}
      </div>
      ${group("category", "Categoria di destinazione Vinted e ISBN", `
        ${field("Categoria Vinted per tutti", `<input name="category" list="${listId}" value="${esc(o.category)}" placeholder="Automatica: per ogni annuncio la sua" autocomplete="off"><datalist id="${listId}">${categories.map(c => `<option value="${esc(c)}"></option>`).join("")}</datalist>`,
          `Questa è la categoria di destinazione su Vinted; non filtra gli annunci di partenza su eBay. Scrivi per cercare (per esempio «Narrativa»). Se la imposti, Duo AI la mette a tutti.${crono.category ? ` Se la lasci vuota vale la categoria universale di CronoBridge: <b>${esc(crono.category)}</b>.` : ""}`)}
        ${toggle("categoryAuto", o.categoryAuto, "Se la categoria non è sicura, Duo AI la cerca nel catalogo di Vinted", "Con le parole del titolo e i consigli di Vinted. Se lo spegni, quegli annunci si saltano.")}
        ${toggle("legacy", o.legacy, "Funzionamento legacy", "La categoria come prima della 2.3: regole di CronoBridge e consigli di Vinted, senza il vocabolario di Duo AI. Accendilo se le categorie non entrano.")}
        ${field("ISBN", `<input name="isbn" value="${esc(o.isbn)}" inputmode="numeric" placeholder="${crono.isbn ? `Quello di CronoBridge: ${esc(crono.isbn)}` : "Per esempio 9788804668237"}" autocomplete="off">`,
          `Se l’annuncio è senza ISBN e lasci il campo vuoto, Duo AI usa ${core.NO_ISBN}. Se Vinted chiede la lingua del libro e il campo è vuoto, seleziona Italiano. <span data-isbn-note></span>`)}
        ${toggle("forceIsbn", o.forceIsbn, "Usa sempre l’ISBN che ho scritto", "Duo AI inserisce questo codice nei moduli con il campo ISBN. Vinted può usarlo per associare un libro del suo catalogo.")}
        ${toggle("forceItalian", o.forceItalian, "Imposta sempre Italiano per i libri", "Vale per tutto il lotto, anche se Vinted ha già selezionato un’altra lingua. Si salva per i prossimi lotti.")}
      `, true)}
      ${skipGroup(o)}
      ${group("condition", "Condizione e marca", `
        <div class="duoai-row">
          ${field("Condizione per tutti", select("forceCondition", [["", "Quella dell'annuncio"], ...core.CONDITIONS.map(c => [c, c])], o.forceCondition))}
          ${field("Se eBay non la dice", select("defaultCondition", [["", "Salta l'annuncio"], ...core.CONDITIONS.map(c => [c, c])], o.defaultCondition))}
        </div>
        ${toggle("perfumeNew", o.perfumeNew, "Profumi sempre «Nuovo con cartellino»", "Vale anche se sopra scegli un'altra condizione per tutti.")}
        ${field("Marca per tutti", `<input name="brand" value="${esc(o.brand)}" placeholder="Quella dell'annuncio" autocomplete="off">`, "Per esempio se pubblichi tutti oggetti della stessa marca.")}
        ${toggle("brandFromTitle", o.brandFromTitle, "Cerca la marca nel titolo", "La mette solo se Vinted la conosce con lo stesso nome; se no «Annuncio senza brand».")}
      `)}
      ${group("price", "Prezzo", `
        ${field("Prezzo su Vinted", select("priceRule", [["queue", queueLabel], ["original", "Prezzo di eBay"], ["percent", "Prezzo di eBay più o meno una percentuale"]], o.priceRule))}
        <div class="duoai-row" data-when="percent">
          ${field("Percentuale", `<input name="pricePercent" type="number" min="-50" max="200" step="1" value="${esc(o.pricePercent)}">`, "Per esempio 10 = +10%, −20 = sconto del 20%.")}
          ${field("Arrotonda", select("priceRound", core.PRICE_ROUNDS.map(v => [v, ROUND_LABELS[v]]), o.priceRound))}
        </div>
        ${field("Prezzo minimo", `<input name="minPrice" type="number" min="0" step="0.5" value="${esc(o.minPrice || "")}" placeholder="Nessuno">`, "Gli annunci che costerebbero meno li salta. <span data-price-example></span>")}
      `)}
      ${group("text", "Descrizione e foto", `
        ${field("Maiuscole in titolo e descrizione", select("textCase", [["smart", "Automatiche per Vinted (consigliato)"], ["keep", "Come sono scritte (sistema solo i testi TUTTI MAIUSCOLI)"], ["cronobridge", "Come CronoBridge: minuscolo, tranne la prima lettera"]], o.textCase), "«Automatiche» toglie dal titolo simboli e richiami come «vedi foto» e scrive bene le parole TUTTE MAIUSCOLE: «IL FUGGIASCO - DVD» diventa «Il Fuggiasco - DVD». La descrizione resta com’è scritta.")}
        ${field("Descrizione su Vinted", select("descriptionMode", [
          ["original", "Usa la descrizione dell’annuncio"],
          ["append", "Aggiungi un testo in fondo"],
          ["replace", "Sostituisci la descrizione con questa"]
        ], o.descriptionMode))}
        <div data-description-mode="append">
          ${field("Testo in fondo a ogni descrizione", `<textarea name="descriptionSuffix" rows="3" maxlength="500">${esc(o.descriptionSuffix)}</textarea>`)}
        </div>
        <div data-description-mode="replace">
          ${field("Descrizione personalizzata", `<textarea name="descriptionReplacement" rows="5" maxlength="2000">${esc(o.descriptionReplacement)}</textarea>`, "Userò questo testo per ogni annuncio del giro, rispettando maiuscole e a capo.")}
        </div>
        <div class="duoai-row">
          ${field("Foto da caricare", select("maxPhotos", core.PHOTO_MAX.map(n => [n, `fino a ${n}`]), o.maxPhotos))}
          ${field("Foto almeno", select("minPhotos", core.PHOTO_MIN.map(n => [n, n === 1 ? "1 (sempre)" : `${n}, se no salta`]), o.minPhotos))}
        </div>
      `)}
      ${group("control", "Controllo della scheda", `
        ${toggle("fullControl", o.fullControl, "Controllo completo della scheda di Vinted", "Duo AI usa clic reali soltanto nella scheda Vinted aperta dal pilota. Il permesso è dichiarato nell’estensione: Chrome può chiedere di accettarlo al caricamento dell’aggiornamento. L’interruttore decide se usarlo. Durante il giro compare l’avviso di debug di Chrome; se lo annulli il pilota continua con i clic normali.")}
        <small class="duoai-note" data-control-note></small>
        ${field("Tentativi per annuncio", select("attempts", core.ATTEMPTS.map(n => [n, n === 1 ? "1 (salta subito)" : `${n}, poi salta`]), o.attempts), "Se un annuncio non si compila (menu che non si apre, pagina lenta), Duo AI riapre il modulo e lo rifà da capo. I dati che mancano nell'annuncio (per esempio la taglia) non si riprovano.")}
      `, true)}
      ${group("safety", "Spedizione", `
          ${field("Dimensione del pacco", select("parcel", core.PARCELS.map(p => [p, p]), o.parcel), "Per vasi, piatti e quadri Vinted offre solo pacchi a peso: lì resta il suo consiglio.")}
      `)}`;
    const update = () => {
      const now = read(root);
      summaries(root, now, crono);
      const source = readSource(root, ctx);
      const fromEbay = source?.kind === "ebay";
      if (root.querySelector("[data-source-ebay]")) root.querySelector("[data-source-ebay]").hidden = !fromEbay;
      if (root.querySelector("[data-source-queue]")) root.querySelector("[data-source-queue]").hidden = fromEbay;
      if (root.querySelector("[data-source-custom]")) root.querySelector("[data-source-custom]").hidden = root.querySelector('[name="sourceCategory"]')?.value !== "custom";
      ctx.onChange?.(now);
    };
    root.addEventListener("change", update);
    // Debugger non è un permesso facoltativo: qui verifichiamo il manifest caricato.
    root.addEventListener("change", event => {
      if (event.target.name !== "fullControl") return;
      const box = event.target;
      const note = root.querySelector("[data-control-note]");
      if (!box.checked) { if (note) note.textContent = ""; return; }
      const perms = globalThis.chrome?.permissions;
      if (!perms?.contains) { if (note) note.textContent = "Apri DuoFind dalla sua icona nel browser per usare il controllo completo."; box.checked = false; update(); return; }
      perms.contains({ permissions: ["debugger"] }).then(granted => {
        if (note) note.textContent = granted ? "✓ Controllo completo attivo dal prossimo giro." : "Il browser non ha ancora caricato il permesso. Ricarica DuoFind dalla pagina delle estensioni e accetta l’eventuale richiesta di Chrome.";
        if (!granted) { box.checked = false; update(); }
      }).catch(() => {
        if (note) note.textContent = "Non riesco a verificare il permesso: ricarica DuoFind dalla pagina delle estensioni.";
        box.checked = false; update();
      });
    });
    // Una scheda rimasta sulla vecchia versione deve ricaricare l'estensione.
    globalThis.chrome?.permissions?.contains?.({ permissions: ["debugger"] }).then(has => {
      const note = root.querySelector("[data-control-note]");
      if (note && o.fullControl && !has) note.textContent = "Ricarica DuoFind nella pagina delle estensioni per caricare il permesso del controllo completo.";
    }).catch(() => {});
    root.addEventListener("input", event => { if (event.target.matches("input[type=number], input[name=isbn]")) summaries(root, read(root), crono); });
    summaries(root, o, crono);
    const source = readSource(root, ctx);
    if (source && source.kind !== "ebay") { root.querySelector("[data-source-ebay]").hidden = true; root.querySelector("[data-source-queue]").hidden = false; }
    return { read: () => read(root), readSource: () => readSource(root, ctx), checkLimit: () => root.querySelector('[name="limit"]').reportValidity() };
  }

  function readSource(root, ctx) {
    const kind = root.querySelector('[name="sourceKind"]')?.value;
    if (!kind) return null;
    const selected = root.querySelector('[name="sourceCategory"]')?.value;
    const category = selected === "custom"
      ? { id: root.querySelector('[name="sourceCategoryId"]').value.trim(), label: "Categoria eBay scelta" }
      : ctx.sourceCategories.find(c => c.id === selected);
    return { kind, category, custom: selected === "custom", scanAll: root.querySelector('[name="sourceScan"]')?.value === "all" };
  }

  /** Le impostazioni scritte nel modulo, nei limiti ammessi. */
  function read(root) {
    const value = name => root.querySelector(`[name="${name}"]`);
    const raw = { skipCategories: [] };
    for (const el of root.querySelectorAll("[name]")) {
      if (el.name === "skipCategories") { if (el.type === "hidden" || el.checked) raw.skipCategories.push(el.value); } else if (el.type === "radio") { if (el.checked) raw[el.name] = el.value; } else if (el.type === "checkbox") raw[el.name] = el.checked;
      else raw[el.name] = el.value;
    }
    if (!value("mode")) delete raw.mode;
    return core.normalizeOptions(raw);
  }

  function summaries(root, o, crono = {}) {
    const set = (id, text) => { const el = root.querySelector(`[data-sum="${id}"]`); if (el) el.textContent = text; };
    const cat = o.category || crono.category;
    set("category", [cat ? cat.split(" > ").at(-1) : o.categoryAuto ? "automatica" : "solo se sicura", o.legacy ? "legacy" : "", o.forceIsbn ? "ISBN forzato" : o.isbn || crono.isbn ? "ISBN di riserva" : "", o.forceItalian ? "Italiano per i libri" : ""].filter(Boolean).join(" · "));
    const skip = (o.skipCategories || []).map(v => skipGroups().find(g => g.id === v)?.label || v.split(" > ").at(-1));
    set("skip", !skip.length ? "nessuna" : skip.length <= 2 ? skip.join(", ") : `${skip.length} categorie`);
    set("condition", [o.forceCondition || (o.defaultCondition ? `di riserva: ${o.defaultCondition}` : "senza condizione: salta"), o.brand ? `marca ${o.brand}` : ""].filter(Boolean).join(" · "));
    set("price", [o.priceRule === "queue" ? "come in coda" : o.priceRule === "original" ? "eBay" : `eBay ${o.pricePercent >= 0 ? "+" : "−"}${Math.abs(o.pricePercent)}%`, o.minPrice ? `minimo ${euro(o.minPrice)}` : ""].filter(Boolean).join(" · "));
    root.querySelectorAll("[data-description-mode]").forEach(el => { el.hidden = el.dataset.descriptionMode !== o.descriptionMode; });
    set("text", [o.descriptionMode === "replace" ? "descrizione personalizzata" : o.descriptionMode === "append" ? "testo in fondo" : "", `fino a ${o.maxPhotos} foto`].filter(Boolean).join(" · "));
    set("control", `${o.fullControl ? "controllo completo" : "normale"} · ${o.attempts} tentativ${o.attempts === 1 ? "o" : "i"}`);
    set("safety", `pacco ${o.parcel.toLowerCase()}`);
    const percent = root.querySelector('[data-when="percent"]');
    if (percent) percent.hidden = o.priceRule !== "percent";
    const example = root.querySelector("[data-price-example]");
    if (example) example.textContent = o.priceRule === "percent" ? `Esempio: 23 € su eBay → ${euro(core.priceFor({ originalPrice: "23" }, o))} su Vinted.` : "";
    const isbnNote = root.querySelector("[data-isbn-note]");
    const typed = root.querySelector('[name="isbn"]')?.value || "";
    if (isbnNote) {
      isbnNote.textContent = !typed.trim() ? "" : core.isNoIsbn(typed) ? `Segnaposto per un libro senza ISBN. Duo AI scrive ${core.NO_ISBN}.`
        : !core.isbnShape(typed) ? "⚠ Servono 10 o 13 cifre: così non lo uso."
        : core.validIsbn(typed) ? "✓ ISBN valido." : "⚠ La cifra di controllo non torna: controlla di averlo copiato bene.";
    }
  }

  /** Riassunto di una riga, per il riquadro di stato. */
  function describe(o = {}, crono = {}) {
    const parts = [MODES[o.mode]?.[0] || "", `${o.limit} annunci`];
    const cat = o.category || crono.category;
    if (cat) parts.push(`categoria ${cat.split(" > ").at(-1)}`);
    if (o.legacy) parts.push("legacy");
    if (o.forceCondition) parts.push(o.forceCondition);
    if (o.skipCategories?.length) parts.push(`salta ${o.skipCategories.length} categori${o.skipCategories.length === 1 ? "a" : "e"}`);
    if (o.priceRule === "percent") parts.push(`prezzo ${o.pricePercent >= 0 ? "+" : "−"}${Math.abs(o.pricePercent)}%`);
    return parts.filter(Boolean).join(" · ");
  }

  /** Il testo del tasto di avvio: dice subito se pubblicherà davvero. */
  const startLabel = mode => ({ check: "Avvia la prova (non pubblica)", draft: "Avvia: salva bozze", publish: "Avvia e pubblica" }[mode] || "Avvia la prova (non pubblica)");

  function publicationReviewHtml(review) {
    if (!review) return "";
    const row = item => {
      const text = esc(item.title || "Annuncio");
      const url = /^https:\/\/(?:www\.)?vinted\.[a-z.]+\/items\/\d+(?:[-/][^\s]*)?$/i.test(item.url || "") ? item.url : "";
      return `<li>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${text}</a>` : text}</li>`;
    };
    const published = review.published || [];
    const possible = review.possible || [];
    return `
      <p>${review.pages ? `Verifica su Vinted · ${review.scanned} articoli recenti letti.` : "Verifica locale dello storico."} ${esc(review.warning || "")}</p>
      ${published.length ? `<details><summary>Pubblicati nello storico (${review.count})</summary>
        ${review.count > published.length ? `<p>Ultimi ${published.length}. Lo storico completo è nell’Archivio di CronoBridge.</p>` : ""}
        <ul class="duoai-publication-list">${published.map(row).join("")}</ul></details>` : "<p>Nessun annuncio nello storico delle pubblicazioni.</p>"}
      ${possible.length ? `<details open><summary>Possibili duplicati trovati su Vinted (${possible.length})</summary>
        <p>Duo AI li esclude dal lotto. Apri i link per controllarli.</p>
        <ul class="duoai-publication-list">${possible.map(row).join("")}</ul></details>` : ""}`;
  }

  globalThis.DuoAiForm = { render, read, describe, startLabel, publicationReviewHtml, MODES };
})();
