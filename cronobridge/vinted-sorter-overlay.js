(() => {
  if (window.__cronoBridgeVintedSorterOverlayLoaded) return;
  window.__cronoBridgeVintedSorterOverlayLoaded = true;

  const LISTINGS_KEY = "cronoBridgeVintedSorterListings";
  const META_KEY = "cronoBridgeVintedSorterMeta";
  const STATUS = { active: "In vetrina", priority: "Priorità", review: "Da rivedere", archive: "Da archiviare" };
  let panel = null;
  let running = false;
  let lastPath = location.pathname;

  boot();

  function boot() {
    updateOverlay();
    new MutationObserver(() => {
      if (location.pathname === lastPath) return;
      lastPath = location.pathname;
      updateOverlay();
    }).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(updateOverlay, 1200);
  }

  function updateOverlay() {
    if (!isVintedProfilePath()) {
      panel?.remove();
      panel = null;
      return;
    }
    if (panel?.isConnected) return;
    panel = document.createElement("aside");
    panel.id = "crb-vinted-sorter-overlay";
    panel.innerHTML = `
      <div class="crb-vso-topline"><span>CRONOBRIDGE 4.2</span><button type="button" data-vso-collapse aria-label="Riduci smistatore">−</button></div>
      <div class="crb-vso-body">
        <strong>Smista il tuo armadio</strong>
        <p>Scorre il profilo, legge gli annunci, i metadati pubblici e gli URL delle foto Vinted.</p>
        <p class="crb-vso-status" data-vso-status>Avvia l’analisi: CronoBridge percorre il tuo armadio e prepara la lista ordinata.</p>
        <div class="crb-vso-progress" aria-hidden="true"><span data-vso-progress></span></div>
        <button type="button" class="crb-vso-primary" data-vso-capture>Analizza e organizza</button>
        <button type="button" class="crb-vso-secondary" data-vso-open>Apri lista salvata</button>
      </div>`;
    document.documentElement.appendChild(panel);
    panel.querySelector("[data-vso-capture]").addEventListener("click", captureProfileListings);
    panel.querySelector("[data-vso-open]").addEventListener("click", () => chrome.runtime.sendMessage({ type: "OPEN_CRONOBRIDGE_PAGE", page: "smistatore" }).catch(() => undefined));
    panel.querySelector("[data-vso-collapse]").addEventListener("click", toggleOverlay);
  }

  function isVintedProfilePath() {
    return /(^|\/)member(?:\/|$)/i.test(location.pathname) && !/\/member\/(?:general|settings|privacy|notifications)/i.test(location.pathname);
  }

  function toggleOverlay() {
    if (!panel) return;
    const collapsed = panel.classList.toggle("is-collapsed");
    panel.querySelector("[data-vso-collapse]").textContent = collapsed ? "+" : "−";
    panel.querySelector("[data-vso-collapse]").setAttribute("aria-label", collapsed ? "Espandi smistatore" : "Riduci smistatore");
  }

  async function captureProfileListings() {
    if (running) return;
    running = true;
    setOverlayBusy(true);
    setOverlayStatus("Cerco gli annunci visibili nel tuo profilo…");
    try {
      if (typeof scanVintedWardrobe !== "function") throw new Error("Il lettore annunci non e pronto: ricarica il profilo Vinted e riprova.");
      const items = await collectAllProfileListings(count => {
        setOverlayStatus(`Leggo l’armadio Vinted: ${count} annunci rilevati…`);
      });
      const scan = { ok: true, items, url: location.href, scannedAt: new Date().toISOString() };
      if (!scan.items.length) throw new Error("Non ho trovato annunci visibili. Scorri il profilo e riprova.");
      const details = await collectListingDetails(scan.items, (done, total) => {
        setOverlayStatus(`Raccolgo metadati e foto Vinted: ${done}/${total}`);
        setOverlayProgress(done / total * 100);
      });
      const result = await saveOrganizedListings(details, scan);
      setOverlayProgress(100);
      setOverlayStatus(`${result.added} annunci aggiunti, ${result.updated} aggiornati. Apro la lista ordinata…`);
      setTimeout(() => chrome.runtime.sendMessage({ type: "OPEN_CRONOBRIDGE_PAGE", page: "smistatore" }).catch(() => undefined), 350);
    } catch (error) {
      setOverlayStatus(error.message || String(error), true);
      setOverlayProgress(0);
    } finally {
      running = false;
      setOverlayBusy(false);
    }
  }

  async function collectAllProfileListings(onUpdate = () => {}) {
    const collected = new Map();
    const initialY = window.scrollY;
    let staleRounds = 0;
    let previousHeight = 0;
    try {
      window.scrollTo({ top: 0, behavior: "auto" });
      await wait(450);
      for (let round = 0; round < 70; round++) {
        const before = collected.size;
        for (const item of scanVintedWardrobe()) {
          const key = vsoListingId(item);
          if (key) collected.set(key, item);
        }
        onUpdate(collected.size);
        const pageHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
        const atBottom = window.scrollY + window.innerHeight >= pageHeight - 24;
        if (collected.size === before && atBottom && pageHeight === previousHeight) staleRounds++;
        else staleRounds = 0;
        if (staleRounds >= 3) break;
        previousHeight = pageHeight;
        const nextY = Math.min(pageHeight, window.scrollY + Math.max(window.innerHeight * .82, 620));
        window.scrollTo({ top: nextY, behavior: "auto" });
        await wait(atBottom ? 800 : 520);
      }
      for (const item of scanVintedWardrobe()) {
        const key = vsoListingId(item);
        if (key) collected.set(key, item);
      }
      return [...collected.values()];
    } finally {
      window.scrollTo({ top: initialY, behavior: "auto" });
    }
  }

  async function collectListingDetails(items, onProgress) {
    const results = new Array(items.length);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < items.length) {
        const index = next++;
        const source = items[index];
        try {
          const response = await chrome.runtime.sendMessage({ type: "EXTRACT_LISTING", item: source });
          results[index] = response?.ok && response.item ? response.item : source;
        } catch {
          results[index] = source;
        } finally {
          done++;
          onProgress(done, items.length);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
    return results;
  }

  async function saveOrganizedListings(items, scan) {
    const saved = await chrome.storage.local.get(LISTINGS_KEY);
    const listings = Array.isArray(saved[LISTINGS_KEY]) ? saved[LISTINGS_KEY] : [];
    const map = new Map(listings.map(item => [item.id || vsoListingId(item), item]));
    let added = 0;
    let updated = 0;
    for (const source of items) {
      const id = vsoListingId(source);
      if (!id) continue;
      const previous = map.get(id);
      map.set(id, vsoNormalizeListing(source, previous));
      previous ? updated++ : added++;
    }
    const meta = {
      lastScanAt: scan.scannedAt || new Date().toISOString(),
      sourceUrl: scan.url || location.href,
      detailedMetadata: true,
      itemCount: map.size
    };
    await chrome.storage.local.set({ [LISTINGS_KEY]: [...map.values()], [META_KEY]: meta });
    return { added, updated };
  }

  function vsoNormalizeListing(source = {}, previous = null) {
    const title = vsoClean(source.title) || previous?.title || "Annuncio senza titolo";
    const description = vsoClean(source.description) || previous?.description || "";
    const photoUrls = vsoUnique([
      ...(Array.isArray(source.vintedPhotoUrls) ? source.vintedPhotoUrls : []),
      ...(Array.isArray(source.pictureUrls) ? source.pictureUrls : []),
      ...(Array.isArray(previous?.photoUrls) ? previous.photoUrls : [])
    ].map(vsoPhotoUrl).filter(Boolean)).slice(0, 20);
    const vintedMetadata = { ...(previous?.vintedMetadata || {}), ...(vsoObject(source.vintedMetadata)) };
    const categoryPath = previous?.categoryPath?.length && previous.categoryPath[0] !== "Da classificare"
      ? previous.categoryPath
      : vsoSuggestCategory({ title, description, sourceCategory: source.category || "", sourceCondition: source.condition || "", vintedMetadata });
    const now = new Date().toISOString();
    const price = vsoPrice(source.startPrice || source.price || previous?.price);
    return {
      id: vsoListingId(source),
      itemId: source.itemId || source.itemNumber || previous?.itemId || "",
      itemUrl: vsoItemUrl(source.itemUrl || previous?.itemUrl || ""),
      title,
      description,
      price,
      priceValue: vsoPriceNumber(price),
      imageUrl: photoUrls[0] || previous?.imageUrl || "",
      photoUrls,
      vintedPhotoUrls: photoUrls,
      vintedMetadata,
      metadataText: vsoMetadataText(vintedMetadata),
      categoryPath,
      localStatus: STATUS[previous?.localStatus] ? previous.localStatus : "active",
      addedAt: previous?.addedAt || now,
      lastSeenAt: now
    };
  }

  function vsoSuggestCategory(item) {
    const keywordContext = `${item.title || ""} ${item.description || ""} ${item.sourceCategory || ""} ${item.sourceCondition || ""} ${vsoMetadataText(item.vintedMetadata)}`;
    try {
      if (typeof evaSuggestCategory === "function") {
        const path = evaSuggestCategory({ ...item, description: keywordContext }, "Da classificare");
        if (Array.isArray(path) && path.length && path[0] !== "Da classificare") return path;
      }
    } catch { /* usa il fallback locale */ }
    return vsoKeywordCategory(keywordContext);
  }

  function vsoKeywordCategory(text) {
    const value = vsoClean(text).toLocaleLowerCase("it-IT");
    const rules = [
      [/\b(?:iphone|smartphone|tablet|ipad|macbook|pc|computer|cuffie|airpods)\b/, ["Elettronica"]],
      [/\b(?:ps[345]|playstation|xbox|nintendo|switch|videogioco|controller)\b/, ["Intrattenimento", "Videogiochi e console"]],
      [/\b(?:libro|manga|fumetto|romanzo|dvd|blu.?ray|vinile)\b/, ["Intrattenimento", "Libri e media"]],
      [/\b(?:scarpe|sneaker|stivali|sandali)\b/, ["Moda", "Scarpe"]],
      [/\b(?:borsa|zaino|portafoglio|cintura)\b/, ["Moda", "Accessori"]],
      [/\b(?:maglia|felpa|jeans|pantaloni|giacca|vestito|abito)\b/, ["Moda", "Abbigliamento"]],
      [/\b(?:lampada|vaso|quadro|tavolo|sedia|arredo)\b/, ["Casa"]],
      [/\b(?:bambin[oa]|neonato|kids|junior)\b/, ["Bambini"]]
    ];
    return rules.find(([pattern]) => pattern.test(value))?.[1] || ["Da classificare"];
  }

  function vsoListingId(item = {}) { const url = vsoItemUrl(item.itemUrl || item.url || ""); return url ? `url:${url}` : (item.itemId || item.itemNumber ? `id:${item.itemId || item.itemNumber}` : ""); }
  function vsoItemUrl(value = "") { try { const url = new URL(value); return /\/items\/\d+/i.test(url.pathname) ? `${url.origin}${url.pathname}`.replace(/\/+$/, "") : ""; } catch { return ""; } }
  function vsoPhotoUrl(value = "") { try { const url = new URL(value); return /vinted\.(?:net|com|it)$/i.test(url.hostname) ? url.href : ""; } catch { return ""; } }
  function vsoObject(value) { return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  function vsoUnique(values) { return [...new Set(values.filter(Boolean))]; }
  function vsoClean(value = "") { return String(value || "").replace(/\s+/g, " ").trim(); }
  function vsoPrice(value = "") { const number = vsoPriceNumber(value); return Number.isFinite(number) ? String(Math.round(number * 100) / 100).replace(/\.0$/, "") : ""; }
  function vsoPriceNumber(value = "") { let text = String(value || "").replace(/[^\d,.-]/g, ""); const comma = text.lastIndexOf(","); const dot = text.lastIndexOf("."); if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, ""); else if (comma >= 0) text = text.replace(",", "."); const result = Number.parseFloat(text); return Number.isFinite(result) && result > 0 ? result : NaN; }
  function vsoMetadataText(metadata = {}) { return Object.entries(vsoObject(metadata)).map(([key, value]) => `${key} ${value}`).join(" ").slice(0, 24000); }
  function wait(milliseconds) { return new Promise(resolve => setTimeout(resolve, milliseconds)); }

  function setOverlayBusy(busy) {
    panel?.classList.toggle("is-busy", busy);
    const button = panel?.querySelector("[data-vso-capture]");
    if (button) button.disabled = busy;
  }
  function setOverlayStatus(text, error = false) { const node = panel?.querySelector("[data-vso-status]"); if (!node) return; node.textContent = text; node.classList.toggle("is-error", error); }
  function setOverlayProgress(percent) { const fill = panel?.querySelector("[data-vso-progress]"); if (fill) fill.style.width = `${Math.max(0, Math.min(100, percent || 0))}%`; }
})();
