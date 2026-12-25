// Pilota automatico di CronoBridge, nella pagina di Vinted: compila il
// modulo, controlla che sia tutto a posto, preme «Carica» (o «Salva bozza»),
// aspetta l'esito e passa al successivo.
//
// Regole fisse:
//  - davanti a una verifica anti-robot, a «troppe richieste» o alla pagina di
//    accesso si ferma; non le risolve e non le aggira;
//  - se l'esito di una pubblicazione non è chiaro si ferma, e quell'annuncio
//    non viene più ripubblicato da solo (niente doppioni);
//  - un annuncio a cui manca qualcosa si salta, con il motivo;
//  - lavora solo nella scheda che ha aperto DuoFind.
//
// Il modulo di Vinted si compila con le funzioni di content.js
// (window.CronoBridgeForm).
(() => {
  if (window.__cronoBridgeAutopilotLoaded) return;
  window.__cronoBridgeAutopilotLoaded = true;
  const core = globalThis.CronoBridgeAutopilotCore;
  if (!core || (!window.__cronoBridgeAutopilotTiming && !/(^|\.)vinted\.(it|com)$/i.test(location.hostname))) return;

  const PANEL_ID = "cbap-panel";
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.type === "CB_AUTO_READY" && sender.id === chrome.runtime.id) reply({ ready: true });
  });
  // I test usano tempi brevi.
  const timing = Object.assign({ tick: 1000, afterSubmit: 60000, errorGrace: 4000, settle: 1500, buttonWait: 30000, loginGrace: 8000, sessionWait: 60000, categoryWait: 2500, fillTimeout: 180000 }, window.__cronoBridgeAutopilotTiming || {});
  // Il giro di cui questa scheda è la scheda del pilota ("" = nessuno).
  let ownerRun = "";
  let activeRun = "";
  let working = false;
  let leaving = false;
  // Da quando la scheda è sulla pagina di accesso o di rinnovo sessione.
  let loginSince = 0;
  let sessionSince = 0;
  let dismissedRun = "";

  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const path = () => window.__cronoBridgeAutopilotPath?.() ?? location.pathname;
  // Dopo un cambio pagina questa copia dello script non deve più fare nulla.
  const go = url => {
    leaving = true;
    // Niente «Lasciare il sito?» quando è il pilota a cambiare pagina (leave-guard.js).
    window.__cronoBridgeAllowLeave = true;
    if (window.__cronoBridgeAutopilotGo) leaving = window.__cronoBridgeAutopilotGo(url) !== "stay";
    else location.assign(url);
  };
  const visible = el => Boolean(el && el.getClientRects().length);
  const ours = el => Boolean(el.closest(`#${PANEL_ID},#eva-panel,#eva-queue-panel`));
  const escapeHtml = value => { const d = document.createElement("div"); d.textContent = value ?? ""; return d.innerHTML; };

  const readState = async () => (await chrome.storage.local.get(core.STATE_KEY))[core.STATE_KEY] || null;
  async function writeState(patch) {
    const current = await readState();
    if (activeRun && (current?.runId !== activeRun || !current.running)) return current || {};
    const state = { ...current, ...patch };
    await chrome.storage.local.set({ [core.STATE_KEY]: state });
    return state;
  }
  const stop = (reason, patch = {}) => writeState({ running: false, resumable: true, reason, phase: "idle", finishedAt: new Date().toISOString(), ...patch });
  const pauseRequested = async state => (await chrome.storage.local.get(core.PAUSE_KEY))[core.PAUSE_KEY] === state.runId;
  const pauseRun = () => stop("Lotto in pausa.", { paused: true, key: "", trusted: false });
  const endMessage = mode => mode === "check" ? "Prova finita: non ho pubblicato niente. Per pubblicare davvero scegli «Pubblica» nelle impostazioni di Duo AI." : "";

  // Il passaggio in corso, in una chiave sua: non tocca lo stato del lotto.
  const stage = (state, name, extra = {}) => {
    chrome.storage.local.set({ [core.STAGE_KEY]: { runId: state.runId, key: state.key, stage: name, at: Date.now(), ...extra } })?.catch?.(() => {});
  };

  // ------------------------------------------------------------ La pagina

  /** Verifica anti-robot o blocco per troppe richieste: ci si ferma. */
  function blockedByVinted() {
    const frame = [...document.querySelectorAll('iframe[src*="captcha" i], iframe[src*="datadome" i], iframe[title*="captcha" i], #px-captcha, [class*="captcha" i]')].find(visible);
    if (frame) return "Vinted chiede una verifica anti-robot. Risolvila tu, poi fai ripartire il pilota.";
    const title = `${document.title} ${document.querySelector("h1")?.textContent || ""}`;
    if (/too many requests|troppe richieste|access denied|accesso negato|verifica di essere|are you a (human|robot)/i.test(title)) {
      return "Vinted ha chiesto di rallentare o ha bloccato la pagina. Riprova più tardi.";
    }
    return "";
  }

  function errorTexts() {
    return [...document.querySelectorAll('[data-testid$="--validation-error"], [data-testid$="-error"], .c-input__validation, [class*="validation--warning" i], [class*="validation--error" i], [role="alert"]')]
      .filter(el => visible(el) && !ours(el))
      .map(el => el.textContent.replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }

  const openDialog = () => [...document.querySelectorAll('[role="dialog"], [data-testid*="modal" i]')].find(el => visible(el) && !ours(el) && el.textContent.trim());

  function confirmation(mode) {
    if (mode === "publish" && core.isSuccessPath(path())) return true;
    const labels = mode === "draft" ? ["bozza salvata", "draft saved"] : ["articolo caricato", "item uploaded", "item published"];
    if ([...document.querySelectorAll('h1,h2,h3,[role="heading"]')].some(el => visible(el) && !ours(el) && labels.includes(core.normalize(el.textContent)))) return true;
    if (mode !== "publish") return false;
    // Il riepilogo di conferma sul profilo può avere un titolo non semantico.
    const another = [...document.querySelectorAll('button,[role="button"],a')].find(el => visible(el) && !ours(el)
      && /^(carica un altro articolo|upload another item)$/.test(core.normalize(el.textContent)));
    return Boolean(another && labels.some(label => core.normalize(document.body.innerText).includes(label)));
  }

  function submitButton(mode) {
    const testId = mode === "draft" ? "upload-form-save-draft-button" : "upload-form-save-button";
    const direct = document.querySelector(`[data-testid="${testId}"]`);
    if (visible(direct)) return direct;
    const texts = mode === "draft" ? ["salva bozza", "salva come bozza", "save draft"] : ["carica", "upload", "pubblica"];
    return [...document.querySelectorAll("main button, form button")]
      .find(b => visible(b) && !ours(b) && texts.includes(core.normalize(b.textContent))) || null;
  }

  async function waitForButton(mode) {
    const until = Date.now() + timing.buttonWait;
    for (;;) {
      const button = submitButton(mode);
      if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") return button;
      if (Date.now() > until) return null;
      await wait(Math.min(500, timing.tick));
    }
  }

  // ------------------------------------------------------------ Un annuncio

  /**
   * Compila il modulo appena c'è, con le stesse funzioni del tasto «Compila»,
   * poi completa i campi che compaiono dopo la categoria e controlla tutto.
   * Torna null se si può pubblicare; altrimenti il motivo, con
   * technical = true se è la pagina a non aver risposto (non i dati).
   */
  async function fill(item, state, index) {
    const form = window.CronoBridgeForm;
    // Categoria universale e ISBN di CronoBridge valgono anche qui, se Duo AI non ne ha.
    const { queue = [], fixedCategoryPath = [], fixedIsbn = "" } = await chrome.storage.local.get(["queue", "fixedCategoryPath", "fixedIsbn"]);
    const skip = core.descriptionError(state) || core.isbnError(state) || core.skipByOptions(item, state, fixedCategoryPath);
    if (skip) return { reason: skip, technical: false, retry: false };
    const rules = typeof EVA_CATEGORY_RULES === "undefined" ? [] : EVA_CATEGORY_RULES;
    // Le categorie da provare: quella scelta da te, oppure quelle indovinate
    // (vocabolario, regole), una dopo l'altra finché Vinted ne accetta una.
    const plan = core.categoryPlan(item, fixedCategoryPath, rules, state);
    let category = plan.chosen || plan.guesses[0] || null;
    let condition = core.conditionFor(item, state);
    const price = core.priceFor(item, state);
    const prepared = {
      ...item,
      categoryPath: category || [],
      // La categoria di eBay non è una categoria di Vinted.
      sourceCategory: category ? item.sourceCategory : "",
      parametri: {
        ...(item.parametri || {}),
        categoryPath: category || [],
        categoryFinal: category ? category.join(" > ") : "",
        brand: state.brand || item.parametri?.brand || item.brand || "",
        size: item.parametri?.size || item.size || "",
        color: item.parametri?.color || item.color || "",
        isbn: core.isbnFor(item, state, fixedIsbn),
        // «Come in coda» lascia il prezzo come CronoBridge l'ha preparato.
        price: state.priceRule && state.priceRule !== "queue" ? price : (item.parametri?.price || "")
      }
    };
    queue[index] = { ...queue[index], lastPrepareSignature: "" };
    await chrome.storage.local.set({ queue, cursor: index });

    stage(state, "form");
    // Senza una categoria sicura si tiene quella che Vinted propone da sé.
    const report = await form.prepare(prepared, {
      keepCategory: !category,
      strictCategory: true,
      descriptionSuffix: state.descriptionMode === "append" || !state.descriptionMode ? state.descriptionSuffix || "" : "",
      descriptionReplacement: state.descriptionMode === "replace" ? state.descriptionReplacement : undefined,
      photoLimit: state.maxPhotos || 20,
      textCase: state.textCase
    });
    if (!report) return { reason: "Il modulo di Vinted non è comparso", technical: true };
    if (report.titleMin) return { reason: `Il titolo ha meno di ${report.titleMin} caratteri dopo la pulizia.`, technical: false, retry: false };
    if (report.descriptionMax) return { reason: `La descrizione personalizzata supera i ${report.descriptionMax} caratteri del modulo Vinted.`, technical: false, retry: false };

    // Foto: si ricontrolla finché il numero non smette di cambiare.
    const hasPhotos = Boolean(item.imageUrls?.length || item.archiveImageKeys?.length);
    const sent = report.imagesAttached || report.imagesUploaded || 0;
    if (hasPhotos && form.photoCount() < sent) {
      stage(state, "photos", { photos: form.photoCount() });
      await form.waitPhotos(sent);
    }
    stage(state, "category", { photos: form.photoCount() });

    // La categoria indovinata non è entrata (nome un po' diverso su Vinted,
    // modulo lento): si provano le altre, poi la scelta col catalogo di
    // Vinted qui sotto. Quella scelta da te invece non si cambia mai.
    const sameLeaf = path => {
      const now = core.normalize(form.currentCategory());
      const want = core.normalize(path.at(-1));
      return Boolean(now && want) && (now === want || now.startsWith(`${want} `) || want.startsWith(`${now} `));
    };
    if (category && !plan.chosen && (!sameLeaf(category) || (plan.publication && !report.categorySelected))) {
      const tried = [category.join(" > ")];
      category = null;
      for (const path of plan.guesses.slice(1)) {
        if (core.skipByCategory(item, { ...state, category: path })) continue;
        tried.push(path.join(" > "));
        if (form.selectCategory && await form.selectCategory(path).catch(() => false) && sameLeaf(path)) { category = path; break; }
      }
      // Una seconda volta la prima: a volte il menu di Vinted non risponde al primo colpo.
      if (!category && !plan.publication && form.selectCategory && await form.selectCategory(plan.guesses[0]).catch(() => false) && sameLeaf(plan.guesses[0])) category = plan.guesses[0];
      if (!category && plan.publication) {
        return { reason: "Categoria libri da completare su Vinted: " + tried.join(" / "), technical: false, retry: true };
      }
      if (!category) console.info("Duo AI: categorie non entrate, uso il catalogo di Vinted:", tried);
      prepared.categoryPath = category || [];
      prepared.parametri.categoryPath = category || [];
      prepared.parametri.categoryFinal = category ? category.join(" > ") : "";
      if (!category) prepared.sourceCategory = "";
    }

    // Senza una categoria sicura: se Vinted non l'ha già messa da sé, la si
    // sceglie col suo catalogo (parole del titolo e «Consigliato»).
    let chosenCategory = "";
    // Impostazione «Salta l'annuncio»: niente categoria scelta da Duo AI o da Vinted.
    if (!category && state.categoryAuto === false) {
      return { reason: "Da completare a mano: categoria (Duo AI non la sceglie da solo: lo hai impostato tu)", technical: false, retry: false };
    }
    if (!category && !form.currentCategory()) {
      const until = Date.now() + timing.categoryWait;
      while (!form.currentCategory() && Date.now() < until) await wait(Math.min(500, timing.tick));
      if (!form.currentCategory()) chosenCategory = await form.pickCategory(prepared);
    }
    if (chosenCategory) await markItem(item.key, { autoCategory: chosenCategory });

    // I dettagli, compresa la lingua del libro, possono comparire dopo la categoria:
    // si compilano, si controlla il modulo e, se manca qualcosa, si ripassa.
    let missing = [];
    stage(state, "details", { photos: form.photoCount() });
    for (let pass = 0; pass < 3; pass++) {
      let detailMissing = [];
      await wait(timing.settle);
      // Profumi (categoria scelta da noi o proposta da Vinted): sempre nuovi.
      const perfume = state.perfumeNew !== false && (core.isPerfume(form.currentCategory()) || core.isPerfume((category || []).join(" ")));
      if (perfume) condition = core.PERFUME_CONDITION;
      const categoryText = (category || []).join(" > ") || chosenCategory || form.currentCategory();
      if (form.currentCategory()) {
        detailMissing = await form.details(prepared, {
          condition, parcel: state.parcel, categoryText,
          forceCondition: perfume || Boolean(state.forceCondition),
          brandFromTitle: state.brandFromTitle !== false,
          forceItalian: state.forceItalian === true
        });
      }
      if (hasPhotos && !form.photoCount()) await form.waitPhotos(sent);
      const restored = await form.restoreTexts?.();
      if (restored === false) detailMissing = [...(detailMissing || []), "testo del modulo"];
      missing = [...form.verify({ forceItalian: state.forceItalian === true }), ...(detailMissing || [])];
      const actualIsbn = state.forceIsbn && form.isbn?.();
      if (actualIsbn && actualIsbn !== prepared.parametri.isbn) missing.push("ISBN richiesto");
      if ((state.descriptionMode === "replace" || item.description) && !report.descriptionFixed) missing.push("descrizione");
      if (!missing.length) {
        await form.parcel?.(state.parcel);
        return null;
      }
    }
    const technical = missing.some(m => ["titolo", "prezzo", "foto", "descrizione", "testo del modulo"].includes(m));
    // Si riprova con un modulo nuovo solo se è la pagina a non aver risposto:
    // una taglia o una condizione che l'annuncio non ha non arriva riprovando.
    const fromData = m => (m === "taglia" && !prepared.parametri.size) || (m === "condizioni" && !condition);
    const retry = missing.some(m => !fromData(m));
    if (missing.includes("foto")) missing[missing.indexOf("foto")] = `foto (${form.photoCount()} caricate)`;
    if (missing.includes("categoria")) {
      missing[missing.indexOf("categoria")] = category ? `categoria («${category.at(-1)}» non trovata su Vinted)` : "categoria (scegline una nella coda)";
    }
    return { reason: `${technical ? "Non compilati" : "Da completare a mano"}: ${[...new Set(missing)].join(", ")}`, technical, retry };
  }

  /**
   * Un altro tentativo con un modulo nuovo, invece di saltare l'annuncio.
   * Non conta fra i «non riusciti di fila». false se i tentativi sono finiti.
   */
  async function again(state, item, reason) {
    const max = core.ATTEMPTS.includes(Number(state.attempts)) ? Number(state.attempts) : 3;
    const tries = { ...(state.tries || {}) };
    const done = (tries[item.key] || 1);
    if (done >= max) return false;
    tries[item.key] = done + 1;
    await writeState({
      tries,
      retrying: { key: item.key, title: item.title || item.itemId || "", reason, attempt: done + 1, of: max },
      phase: "waiting",
      afterSuccess: false,
      key: "",
      nextAt: Date.now() + (window.__cronoBridgeAutopilotTiming ? 0 : 4000)
    });
    return true;
  }

  async function markItem(key, patch) {
    const { queue = [], [core.STATE_KEY]: current } = await chrome.storage.local.get(["queue", core.STATE_KEY]);
    if (activeRun && (current?.runId !== activeRun || !current.running)) return null;
    const i = queue.findIndex(q => q.key === key);
    if (i < 0) return null;
    queue[i] = { ...queue[i], ...patch };
    await chrome.storage.local.set({ queue });
    return { item: queue[i], index: i };
  }

  async function block(state, item, reason, { fail = true } = {}) {
    // «Prova»: si annota solo l'esito, l'annuncio resta da pubblicare.
    await markItem(item.key, state.mode === "check" ? { autoCheck: reason } : { autoError: reason });
    const failures = fail ? (state.failures || 0) + 1 : 0;
    const patch = {
      failures,
      seen: [...(state.seen || []), item.key],
      blocked: [...(state.blocked || []), { key: item.key, title: item.title || item.itemId || "", reason }],
      retrying: null,
      phase: "waiting",
      afterSuccess: false,
      key: "",
      nextAt: Date.now() + (window.__cronoBridgeAutopilotTiming ? 0 : 5000)
    };
    if (failures >= core.MAX_FAILURES_IN_A_ROW) {
      return stop(`${failures} annunci di fila non riusciti: mi fermo. L'ultimo motivo: ${reason}`, { ...patch, phase: "idle" });
    }
    return writeState(patch);
  }

  async function succeed(state, key) {
    const completedAt = new Date().toISOString();
    if (state.mode !== "check") {
      const status = state.mode === "draft" ? "skipped" : "published";
      const listingUrl = core.isSuccessPath(path()) ? location.href : "";
      const marked = await markItem(key, { status, completedAt, autoError: "", autoCheck: "", draft: state.mode === "draft", vintedListingUrl: listingUrl });
      if (marked && state.mode === "publish" && window.CronoBridgeArchive?.saveArchiveRecord) {
        await window.CronoBridgeArchive.saveArchiveRecord(marked.item, { platform: "vinted", status, index: marked.index, completedAt, listingUrl }).catch(error => console.warn("Archivio Duo AI:", error));
      }
    }
    return writeState({
      done: (state.done || 0) + 1,
      failures: 0,
      seen: [...(state.seen || []), key],
      retrying: null,
      phase: "waiting",
      afterSuccess: true,
      key: "",
      nextAt: Date.now() + (state.mode === "check" ? 5 : state.pauseSec) * (window.__cronoBridgeAutopilotTiming?.pauseMultiplier ?? (window.__cronoBridgeAutopilotTiming ? 0 : 1000))
    });
  }

  const UNCERTAIN = core.UNCERTAIN;

  async function interrupt(state, reason) {
    if (state.phase === "submitting" && state.key) await markItem(state.key, { autoError: UNCERTAIN });
    return stop(reason);
  }

  function rejectedByForm(state, item, errors) {
    const reason = [...new Set(errors)].slice(0, 3).join(" · ").slice(0, 240);
    const invalidIsbn = errors.some(text => core.formattingError(text) === "isbn");
    const isbnNote = invalidIsbn
      ? state.forceIsbn ? " · ISBN forzato rifiutato dal modulo." : " · Controlla l’ISBN di questa edizione."
      : "";
    return block(state, item, `Vinted dice: ${reason}${isbnNote}`, { fail: !errors.every(core.formattingError) });
  }

  async function repairValidation(errors, state, tried) {
    if (!core.isNewListingPath(path()) || openDialog() || blockedByVinted()) return false;
    const fields = new Set(errors.map(text => core.formattingError(text) || (/\bprezzo\b/i.test(text) ? "price" : "")));
    if (fields.has("") || [...fields].some(field => tried.has(field))) return false;
    const combined = fields.size === 2 && fields.has("isbn-required") && fields.has("price");
    if (fields.size !== 1 && !combined) return false;
    const form = window.CronoBridgeForm;
    for (const field of fields) tried.add(field);
    if (fields.has("isbn-required")) {
      if (!await form?.repairIsbn?.(state.forceItalian, true)) return false;
      if (!combined) return true;
    }
    const field = combined ? "price" : [...fields][0];
    if (field === "title") return Boolean(await form?.repairTitle?.());
    if (field === "isbn") return !state.forceIsbn && Boolean(await form?.repairIsbn?.(state.forceItalian));
    if (field === "language") return Boolean(await form?.completeBookLanguage?.({ forceItalian: state.forceItalian, waitForField: true }));
    if (!form?.refreshPrice) return false;
    const repaired = await form.refreshPrice();
    await wait(Math.min(1500, timing.settle));
    return repaired;
  }

  async function submit(state, item) {
    stage(state, "check");
    // «Ferma» può essere stato premuto nel frattempo.
    const current = await readState();
    if (!current?.running || current.runId !== state.runId) return null;
    if (await pauseRequested(current)) return pauseRun();
    // Prezzo e pacco si rimettono subito prima di «Carica»: Vinted può averli
    // cambiati ridisegnando il modulo (succedeva col pacco dei vasi).
    if (window.CronoBridgeForm?.refreshPrice) {
      await window.CronoBridgeForm.parcel?.(state.parcel);
      await window.CronoBridgeForm.refreshPrice();
      await wait(Math.min(800, timing.settle));
    }
    // Promozioni a pagamento («Vendi prima con un boost»): Duo AI non le compra mai.
    for (const paid of document.querySelectorAll('[data-testid="bump-checkbox--input"], input[type="checkbox"][name*="bump" i]')) {
      if (paid.checked) { paid.click(); await wait(300); }
    }
    if ([...document.querySelectorAll('[data-testid="bump-checkbox--input"], input[type="checkbox"][name*="bump" i]')].some(paid => paid.checked)) {
      return block(state, item, "Il boost a pagamento resta selezionato: non pubblico");
    }
    if (await window.CronoBridgeForm?.restoreTexts?.() === false) {
      return block(state, item, "Vinted ha cambiato il titolo o la descrizione prima dell’invio.");
    }
    const triedFields = new Set();
    const localErrors = errorTexts().filter(text => core.formattingError(text) || /\bprezzo\b/i.test(text));
    if (localErrors.length && !await repairValidation(localErrors, state, triedFields)) {
      return rejectedByForm(state, item, localErrors);
    }
    let previousRejection = null;
    for (;;) {
      const siteBlock = blockedByVinted();
      if (siteBlock) return stop(siteBlock);
      const selectedLanguage = await window.CronoBridgeForm?.completeBookLanguage?.({ forceItalian: state.forceItalian });
      if (selectedLanguage === false) return block(state, item, "Da completare a mano: lingua del libro", { fail: false });
      if (selectedLanguage && await window.CronoBridgeForm?.restoreTexts?.() === false) {
        return block(state, item, "Vinted ha cambiato il titolo o la descrizione prima dell’invio.");
      }
      const button = await waitForButton(state.mode);
      if (!button) {
        if (previousRejection) return rejectedByForm(state, item, previousRejection);
        if (state.mode === "draft") return stop("Su questo modulo Vinted non c'è «Salva bozza». Usa «Prova» o «Pubblica».");
        return block(state, item, "Il tasto «Carica» non c'è o resta spento");
      }
      const before = new Set(errorTexts());
      if (previousRejection && previousRejection.some(text => before.has(text))) {
        return rejectedByForm(state, item, previousRejection);
      }
      const current = await readState();
      if (!current?.running || current.runId !== state.runId) return null;
      if (previousRejection && confirmation(current.mode)) return succeed(current, item.key);
      if (await pauseRequested(current)) return previousRejection ? rejectedByForm(current, item, previousRejection) : pauseRun();
      const siteBlockBeforeClick = blockedByVinted();
      if (siteBlockBeforeClick) return stop(siteBlockBeforeClick);
      if (!core.isNewListingPath(path())) break;
      const submittedAt = Date.now();
      const submitting = await writeState({ phase: "submitting", key: item.key, submittedAt });
      if (!submitting.running || submitting.runId !== state.runId) return null;
      if (await pauseRequested(submitting)) return previousRejection ? rejectedByForm(submitting, item, previousRejection) : pauseRun();
      button.click();
      const started = Date.now();
      let corrected = false;
      while (Date.now() - started < timing.afterSubmit) {
        await wait(Math.min(500, timing.tick));
        const now = await readState();
        if (!now?.running || now.runId !== state.runId) return null;
        if (confirmation(now.mode)) return succeed(now, item.key);
        const blocked = blockedByVinted();
        if (blocked) {
          await markItem(item.key, { autoError: UNCERTAIN });
          return stop(blocked);
        }
        const errors = errorTexts().filter(text => !before.has(text));
        const grace = errors.length > 1 ? timing.errorGrace * 3 : timing.errorGrace;
        if (!errors.length || !core.isNewListingPath(path()) || openDialog() || Date.now() - started < grace) continue;
        if (await pauseRequested(now)) return rejectedByForm(now, item, errors);
        corrected = await repairValidation(errors, now, triedFields);
        if (confirmation(now.mode)) return succeed(now, item.key);
        if (!corrected) return rejectedByForm(now, item, errors);
        previousRejection = errors;
        break;
      }
      if (!corrected) break;
    }
    await markItem(item.key, { autoError: UNCERTAIN });
    const dialog = openDialog();
    return stop(`${UNCERTAIN}${dialog ? " (Vinted ha aperto una finestra)" : ""}.`, { seen: [...(state.seen || []), item.key] });
  }

  async function step(state) {
    if (state.phase === "submitting" && confirmation(state.mode)) return succeed(state, state.key);
    if (state.phase !== "submitting" && await pauseRequested(state)) return pauseRun();
    const blocked = blockedByVinted();
    if (blocked) return interrupt(state, blocked);
    // Rinnovo della sessione: Vinted torna da solo al modulo.
    if (core.isSessionPath(path())) {
      sessionSince ||= Date.now();
      if (Date.now() - sessionSince < timing.sessionWait) return null;
      return interrupt(state, "Vinted non riesce a rinnovare l'accesso. Ricarica la pagina, accedi se te lo chiede e fai ripartire il pilota.");
    }
    sessionSince = 0;
    if (core.isLoginPath(path())) {
      loginSince ||= Date.now();
      if (Date.now() - loginSince < timing.loginGrace) return null;
      return interrupt(state, "Non hai effettuato l'accesso a Vinted. Accedi, poi fai ripartire il pilota.");
    }
    loginSince = 0;

    if (state.phase === "submitting") {
      // La pagina è stata ricaricata dopo «Carica».
      if (state.submittedAt && Date.now() - state.submittedAt < timing.afterSubmit) return null;
      await markItem(state.key, { autoError: UNCERTAIN });
      return stop(`${UNCERTAIN}.`);
    }
    if (state.phase === "waiting") {
      if (state.done >= state.limit) return stop(endMessage(state.mode), { resumable: false, paused: false });
      if (Date.now() < (state.nextAt || 0)) {
        const advance = (await chrome.storage.local.get(core.ADVANCE_KEY))[core.ADVANCE_KEY];
        if (!state.afterSuccess || advance?.runId !== state.runId || advance.nextAt !== state.nextAt) return null;
      }
      // Modulo nuovo e pulito per il prossimo annuncio.
      await writeState({ phase: "idle", fresh: true, afterSuccess: false });
      return go("https://www.vinted.it/items/new");
    }

    const { queue = [] } = await chrome.storage.local.get("queue");
    const index = core.nextIndex(queue, state);
    // «Prova» finita: che sia chiaro che non è stato pubblicato niente.
    if (state.done >= state.limit || index < 0) {
      return stop(endMessage(state.mode), { resumable: state.done < state.limit && Boolean(state.blocked?.length), paused: false });
    }
    if (!core.isNewListingPath(path())) return go("https://www.vinted.it/items/new");
    // Un modulo già usato (pagina non ricaricata, o ricaricata a metà) si riapre pulito.
    if (state.phase === "filling" || (!state.fresh && state.seen?.length)) {
      await writeState({ phase: "idle", fresh: true });
      return go("https://www.vinted.it/items/new");
    }

    const item = queue[index];
    const filling = await writeState({ phase: "filling", key: item.key, fresh: false });
    let problem;
    try {
      // Tempo massimo per compilare un annuncio: se la pagina di Vinted non
      // risponde più (menu che non si apre, foto che non arrivano) si salta
      // quell'annuncio e si passa al prossimo, invece di restare fermi.
      const minutes = Math.round(timing.fillTimeout / 60000) || 1;
      problem = await Promise.race([
        fill(item, filling, index),
        wait(timing.fillTimeout).then(() => ({ reason: `Il modulo di Vinted non ha finito di compilarsi in ${minutes} minut${minutes === 1 ? "o" : "i"}: lo salto e passo al prossimo`, technical: true }))
      ]);
    } catch (error) {
      console.warn("Pilota automatico:", error);
      problem = { reason: `Errore: ${error?.message || error}`, technical: true };
    }
    const now = await readState();
    if (!now?.running || now.runId !== state.runId) return null;
    if (await pauseRequested(now)) return pauseRun();
    const stillBlocked = blockedByVinted();
    if (stillBlocked) return stop(stillBlocked);
    // Dati mancanti nell'annuncio non dicono nulla sulla pagina di Vinted.
    if (problem) {
      // Prima di saltarlo, un altro tentativo da capo (se il problema non è nei dati).
      if (problem.retry !== false && await again(now, item, problem.reason)) return null;
      const tries = now.tries?.[item.key] || 1;
      return block(now, item, tries > 1 ? `${problem.reason} (dopo ${tries} tentativi)` : problem.reason, { fail: problem.technical });
    }
    if (now.mode === "check") {
      const errors = errorTexts().filter(core.formattingError);
      if (errors.length) {
        if (!await repairValidation(errors, now, new Set())) return rejectedByForm(now, item, errors);
        const remaining = errorTexts().filter(core.formattingError);
        if (remaining.length) return rejectedByForm(now, item, remaining);
      }
      return succeed(now, item.key);
    }
    return submit(now, item);
  }

  // ------------------------------------------------------------ Riquadro

  const MODE_TEXT = { check: "Prova (non pubblica)", draft: "Salva bozze", publish: "Pubblica" };
  let lastHtml = "";

  async function render(state) {
    let panel = document.getElementById(PANEL_ID);
    if (!state || ownerRun !== state.runId || (!state.running && dismissedRun === state.runId)) { panel?.remove(); lastHtml = ""; return; }
    let actions = {};
    if (!state.running && (state.resumable ?? Boolean(state.reason))) {
      const { queue = [], duofindVintedPublicationReview: review } = await chrome.storage.local.get(["queue", "duofindVintedPublicationReview"]);
      actions = core.resumeActions(queue, state, (review?.possible || []).map(item => item.key));
    }
    if (!panel) {
      panel = document.createElement("aside");
      panel.id = PANEL_ID;
      document.documentElement.append(panel);
      lastHtml = "";
      panel.addEventListener("click", async event => {
        const button = event.target.closest("[data-cbap]");
        const action = button?.dataset.cbap;
        if (action === "close") { dismissedRun = (await readState())?.runId || ""; panel.remove(); }
        const type = { pause: "cbAutoPause", resume: "cbAutoResume", recover: "cbAutoResume", stop: "cbAutoStop", advance: "cbAutoAdvance" }[action];
        if (!type) return;
        button.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({ type, ...(action === "recover" ? { retryFailed: true } : {}) });
          if (result?.error) throw new Error(result.error);
        } catch (error) {
          panel.querySelector("[data-cbap-feedback]").textContent = error.message || "Comando non riuscito.";
        } finally { button.disabled = false; }
      });
    }
    const seconds = Math.max(0, Math.ceil(((state.nextAt || 0) - Date.now()) / 1000));
    const doing = state.pausing ? "Metto in pausa dopo aver verificato l’annuncio in corso."
      : !state.running ? (state.paused && !actions.canResume && !actions.canRecover ? "Nel lotto non restano annunci pronti. Controlla gli scarti nella coda." : state.reason || "Finito.")
      : state.phase === "waiting" ? `Prossimo annuncio fra ${seconds} s`
        : state.phase === "submitting" ? "Aspetto la risposta di Vinted…"
          : state.phase === "filling" ? "Compilo il modulo…" : "Preparo il prossimo…";
    const blocked = state.blocked || [];
    const html = `
      <b>Duo AI · ${MODE_TEXT[state.mode] || ""}</b>
      <p class="cbap-count">${state.done || 0} di ${state.limit} ${state.mode === "check" ? "provati" : state.mode === "draft" ? "in bozza" : "pubblicati"}${blocked.length ? ` · ${blocked.length} saltati` : ""}</p>
      <p>${escapeHtml(doing)}</p>
      ${state.running && state.retrying ? `<p class="cbap-note">Riprovo «${escapeHtml(String(state.retrying.title).slice(0, 40))}» (tentativo ${state.retrying.attempt} di ${state.retrying.of}): ${escapeHtml(state.retrying.reason)}</p>` : ""}
      ${state.running && state.trusted ? `<p class="cbap-note">Controllo completo della scheda attivo.</p>` : ""}
      ${state.running && state.trustedNote ? `<p class="cbap-note">${escapeHtml(state.trustedNote)}</p>` : ""}
      ${state.running && state.mode === "check" ?`<p class="cbap-note"><b>Modalità Prova:</b> compilo e controllo ogni annuncio, ma non premo «Carica». Per pubblicare scegli «Pubblica» in Duo AI.</p>` : ""}
      ${blocked.length ? `<ul>${blocked.slice(-4).map(b => `<li><span>${escapeHtml(b.title.slice(0, 50))}</span><small>${escapeHtml(b.reason)}</small></li>`).join("")}</ul>` : ""}
      <p data-cbap-feedback role="status"></p>
      ${state.running ? `${state.phase === "waiting" && state.afterSuccess && !state.pausing && seconds > 0 && state.done < state.limit ? `<button type="button" data-cbap="advance">Vai avanti</button>` : ""}<button type="button" data-cbap="pause"${state.pausing ? " disabled" : ""}>Metti in pausa</button><button type="button" data-cbap="stop">Ferma</button>`
        : `${actions.canResume ? `<button type="button" data-cbap="resume">Riprendi il lotto</button>` : ""}${actions.canRecover ? `<button type="button" data-cbap="recover">Riprova i saltati e riprendi</button>` : ""}<button type="button" data-cbap="close">Chiudi</button>`}`;
    if (html !== lastHtml) { panel.innerHTML = html; lastHtml = html; }
  }

  // ------------------------------------------------------------ Giro

  async function tick() {
    if (!globalThis.chrome?.runtime?.id) return clearInterval(timer);
    const state = await readState();
    if (state?.running) state.pausing = await pauseRequested(state);
    if (state?.running && ownerRun !== state.runId) await hello(state);
    await render(state);
    if (!state?.running || ownerRun !== state.runId || working || leaving) return null;
    working = true;
    activeRun = state.runId;
    try {
      await step(state);
    } catch (error) {
      console.warn("Pilota automatico:", error);
      const current = await readState();
      if (current?.runId === activeRun && current.running) await interrupt(current, `Errore del pilota: ${error?.message || error}`);
    } finally {
      working = false;
      activeRun = "";
      await render(await readState());
    }
    return null;
  }

  async function hello(state) {
    const answer = await chrome.runtime.sendMessage({ type: "CB_AUTO_HELLO" }).catch(() => null);
    if (answer?.owner) ownerRun = state.runId;
    // Controllo completo: i clic sui menu li fa il service worker (content.js, pressReal).
    window.__cronoBridgeTrusted = Boolean(answer?.owner && answer?.trusted);
  }

  // Dopo la pubblicazione la scheda è su un'altra pagina: serve sapere se è
  // ancora la scheda del pilota per mostrare il riepilogo.
  readState().then(state => state && hello(state)).catch(() => {});
  const timer = setInterval(() => tick().catch(error => console.warn("Pilota automatico:", error)), timing.tick);
})();
