// Duo AI nella coda di CronoBridge (dashboard.html): impostazioni, avvio,
// stato del giro. Il pilota è lo stesso di DuoFind (autopilot-service.js nel
// service worker, autopilot.js nella scheda di Vinted). Usa `state` e
// `render` di dashboard.js per tenere la coda aggiornata mentre lavora.
(() => {
  const el = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DONE = { check: "provati", draft: "in bozza", publish: "pubblicati" };
  let form = null;
  let lastStatus = "";
  let saveTimer = 0;
  let pollTimer = 0;

  function send(type, payload = {}) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, ...payload }, response => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else if (response?.error) reject(new Error(response.error));
        else resolve(response || {});
      });
    });
  }

  function platformOk() {
    return (typeof state === "undefined" ? "vinted" : state.targetPlatform) === "vinted";
  }

  async function init() {
    let saved = { options: {}, crono: {}, catalog: [] };
    try { saved = await send("cbAutoOptions"); } catch (error) { console.warn("Duo AI:", error); }
    const categories = saved.catalog?.length ? saved.catalog : (typeof evaRuleCategoryPaths === "function" ? evaRuleCategoryPaths() : []);
    form = globalThis.DuoAiForm.render(el("#duoAiForm"), {
      options: saved.options,
      crono: saved.crono,
      categories,
      onChange: options => {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => send("cbAutoOptions", { options }).catch(() => {}), 400);
        drawPreview(options);
        const button = el("#duoAiStart");
        if (button && !button.disabled) button.textContent = globalThis.DuoAiForm.startLabel(options.mode);
      }
    });
    el("#duoAiPreviewBox").addEventListener("toggle", () => drawPreview(form.read()));
    el("#duoAiStart").addEventListener("click", start);
    el("#duoAiStatus").addEventListener("click", async event => {
      const action = event.target.closest("[data-duoai]")?.dataset.duoai;
      if (!action) return;
      event.target.disabled = true;
      try {
        const type = { stop: "cbAutoStop", retry: "cbAutoRetry", pause: "cbAutoPause", resume: "cbAutoResume", recover: "cbAutoResume", verify: "cbAutoVerify" }[action];
        if (type) await send(type, action === "recover" ? { retryFailed: true } : {});
        refresh();
      } catch (error) { showError(error); }
    });
    // La piattaforma si cambia nel passo 1: Duo AI lavora solo su Vinted.
    document.addEventListener("change", event => { if (event.target.name === "targetPlatform") setTimeout(refresh, 50); });
    // Mentre Duo AI lavora la coda cambia: la pagina la rilegge, così non
    // riscrive mai una coda vecchia.
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.queue || typeof state === "undefined") return;
      state.queue = Array.isArray(changes.queue.newValue) ? changes.queue.newValue : [];
      if (typeof render === "function") render();
      drawPreview(form.read());
    });
    refresh();
  }

  async function start() {
    if (!form.checkLimit()) return;
    const button = el("#duoAiStart");
    button.disabled = true;
    button.textContent = "Avvio Duo AI…";
    try {
      const options = form.read();
      const core = globalThis.CronoBridgeAutopilotCore;
      const optionError = core.descriptionError(options) || core.isbnError(options);
      if (optionError) throw new Error(optionError);
      await send("cbAutoOptions", { options });
      await send("cbAutoStart", { options, exclude: [] });
    } catch (error) {
      showError(error);
    }
    refresh();
  }

  /**
   * Cosa farà Duo AI con ogni annuncio ancora da pubblicare, con queste
   * impostazioni: le stesse regole del pilota (autopilot-core.js).
   */
  function previewRows(options, queue = [], fixed = {}) {
    const core = globalThis.CronoBridgeAutopilotCore;
    const rules = typeof EVA_CATEGORY_RULES === "undefined" ? [] : EVA_CATEGORY_RULES;
    return queue.filter(item => item?.status === "pending").map(item => {
      const category = core.categoryFor(item, fixed.category || [], rules, options);
      const text = `${(category || []).join(" ")} ${item.title || ""}`;
      const perfume = options.perfumeNew !== false && core.isPerfume(text);
      const condition = perfume ? core.PERFUME_CONDITION : core.conditionFor(item, options);
      const price = core.priceFor(item, options);
      const isbn = core.isbnFor(item, options, fixed.isbn);
      const book = /\blibr[io]\b/i.test((category || []).join(" "));
      let skip = core.skipByOptions(item, options, fixed.category || []) || item.autoError || "";
      if (!skip && !category && options.categoryAuto === false) skip = "Categoria non sicura (lo hai impostato tu)";
      if (!skip && !category && core.isAlcohol(item.title || "")) skip = "Alcolici: su Vinted non c'è una categoria";
      if (!skip && !condition) skip = "Condizione sconosciuta";
      if (!skip && !(core.parsePrice(price) >= 1)) skip = "Prezzo mancante";
      if (!skip && !core.photoCount(item)) skip = "Senza foto";
      return {
        title: item.title || item.itemId || "",
        category: category ? category.at(-1) : "la cerca su Vinted",
        condition: condition || "—",
        price: price ? `${price.replace(".", ",")} €` : "—",
        // L'ISBN conta solo per i libri (il campo c'è solo lì).
        isbn: book ? isbn || "—" : "",
        skip
      };
    });
  }

  function drawPreview(options) {
    const box = el("#duoAiPreview");
    if (!box || !el("#duoAiPreviewBox").open || typeof state === "undefined") return;
    const rows = previewRows(options, state.queue, { category: state.fixedCategoryPath, isbn: state.fixedIsbn });
    if (!rows.length) { box.innerHTML = `<p class="muted">Nessun annuncio da pubblicare in coda.</p>`; return; }
    const skipped = rows.filter(r => r.skip).length;
    box.innerHTML = `<p><strong>${rows.length - skipped}</strong> da fare${skipped ? ` · <strong>${skipped}</strong> da saltare` : ""}${rows.length > 100 ? " · mostro i primi 100" : ""}</p>
      <div class="duoAiTable"><table>
        <thead><tr><th>Annuncio</th><th>Categoria</th><th>Condizione</th><th>Prezzo</th><th>ISBN</th></tr></thead>
        <tbody>${rows.slice(0, 100).map(r => `<tr class="${r.skip ? "is-skip" : ""}"><td>${esc(r.title)}${r.skip ? `<small>Salta: ${esc(r.skip)}</small>` : ""}</td><td>${esc(r.category)}</td><td>${esc(r.condition)}</td><td>${esc(r.price)}</td><td>${esc(r.isbn)}</td></tr>`).join("")}</tbody>
      </table></div>`;
  }

  function showError(error) {
    el("#duoAiStatus").innerHTML = `<p><strong>Non sono partito:</strong> ${esc(error?.message || error)}</p>`;
    lastStatus = "";
  }

  function statusHtml(s) {
    if (s.preparing) return `<p><strong>${esc(s.preparation || "Avvio Duo AI…")}</strong></p><button class="secondary" type="button" data-duoai="stop">Ferma Duo AI</button>`;
    const failed = s.failed || [];
    const stranded = s.paused && !s.canResume && !s.canRecover;
    const head = s.running
      ? `<strong>${s.pausing ? "Pausa richiesta" : "Duo AI al lavoro"}</strong> · ${s.done || 0} di ${s.limit || 0} ${DONE[s.mode] || ""}. Lascia aperta la scheda di Vinted.`
      : s.runId ? `<strong>${stranded ? "Lotto da verificare" : s.paused ? "Lotto in pausa" : "Ultimo lotto"}</strong> · ${s.done || 0} di ${s.limit || 0} ${DONE[s.mode] || ""}. ${esc(stranded ? "Nel lotto non restano annunci pronti." : s.reason || "Finito.")}` : "";
    const list = s.mode === "check" && s.blocked?.length ? s.blocked : failed;
    return `${head ? `<p>${head}</p>` : ""}
      <div class="row">
        ${s.running ? `<button class="secondary" type="button" data-duoai="pause"${s.pausing ? " disabled" : ""}>Metti in pausa</button><button class="secondary" type="button" data-duoai="stop">Ferma Duo AI</button>` : ""}
        ${s.canResume ? `<button type="button" data-duoai="resume">Riprendi il lotto</button>` : ""}
        ${s.canRecover ? `<button type="button" data-duoai="recover">Riprova i saltati e riprendi</button>` : ""}
        <button class="secondary" type="button" data-duoai="verify"${s.running ? " disabled" : ""}>Verifica pubblicati</button>
        ${!s.running && !s.canRecover && s.retryable ? `<button class="quietButton" type="button" data-duoai="retry">Rimetti in coda i saltati</button>` : ""}
      </div>
      ${list.length ? `<p><strong>Da sistemare (${list.length})</strong></p><ul>${list.slice(0, 40).map(f => `<li>${esc(f.title)}<small>${esc(f.reason)}</small></li>`).join("")}</ul>` : ""}
      ${globalThis.DuoAiForm.publicationReviewHtml(s.review)}`;
  }

  async function refresh() {
    clearTimeout(pollTimer);
    let s = {};
    try { s = await send("cbAutoState"); } catch { /* estensione in riavvio */ }
    const html = statusHtml(s);
    if (html !== lastStatus) { el("#duoAiStatus").innerHTML = html; lastStatus = html; }
    const pending = s.ready || 0;
    const resumable = s.canResume || s.canRecover;
    const button = el("#duoAiStart");
    button.disabled = Boolean(s.running) || Boolean(resumable) || !pending || !platformOk();
    button.textContent = s.running ? "Duo AI è al lavoro" : resumable ? "Lotto da riprendere" : globalThis.DuoAiForm.startLabel(form?.read().mode);
    el("#duoAiLead").textContent = !platformOk()
      ? "Duo AI lavora solo su Vinted: sceglilo nel passo 1."
      : resumable ? "Riprendi il lotto dai comandi qui sotto."
        : !pending ? "Nessun annuncio pronto. Controlla gli scarti o prepara un nuovo lotto."
          : `${pending} annunci pronti in coda.`;
    pollTimer = setTimeout(refresh, s.running ? 2500 : 8000);
  }

  init().catch(error => console.warn("Duo AI:", error));
})();
