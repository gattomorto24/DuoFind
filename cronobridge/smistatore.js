const SORTER_STORAGE_KEY = "cronoBridgeVintedSorterListings";
const SORTER_META_KEY = "cronoBridgeVintedSorterMeta";
const SORTER_SOURCE_TAB_KEY = "cronoBridgeVintedSorterSourceTabId";
const SORTER_PROFILE_URL_KEY = "cronoBridgeVintedProfileUrl";
const VINTED_TAB_PATTERNS = [
  "https://www.vinted.it/*",
  "https://*.vinted.it/*",
  "https://www.vinted.com/*",
  "https://*.vinted.com/*",
  "https://*.vinted.net/*"
];

const LOCAL_STATUSES = {
  active: "In vetrina",
  priority: "Priorità",
  review: "Da rivedere",
  archive: "Da archiviare"
};

const state = { listings: [], meta: { lastScanAt: "", sourceUrl: "" }, sourceTab: null };
const $ = selector => document.querySelector(selector);

initSorter();

async function initSorter() {
  const saved = await chrome.storage.local.get([SORTER_STORAGE_KEY, SORTER_META_KEY]);
  state.listings = Array.isArray(saved[SORTER_STORAGE_KEY])
    ? saved[SORTER_STORAGE_KEY].map(normalizeStoredListing).filter(Boolean)
    : [];
  state.meta = { ...state.meta, ...(saved[SORTER_META_KEY] || {}) };
  state.sourceTab = await resolveVintedSourceTab();
  bindSorterEvents();
  renderSorter();
}

function bindSorterEvents() {
  ["#sorterSearch", "#categoryFilter", "#statusFilter", "#sortOrder"].forEach(selector => {
    $(selector).addEventListener("input", renderSorter);
    $(selector).addEventListener("change", renderSorter);
  });
  $("#captureVinted").addEventListener("click", captureVintedListings);
  $("#openVinted").addEventListener("click", openAndImportOwnVintedProfile);
  $("#exportSorter").addEventListener("click", exportSorterCsv);
  $("#clearSorter").addEventListener("click", clearSorter);
  $("#sorterList").addEventListener("change", updateListingStatus);
  $("#sorterList").addEventListener("click", handleListingAction);
  $("#categorySummary").addEventListener("click", event => {
    const button = event.target.closest("[data-category-filter]");
    if (!button) return;
    $("#categoryFilter").value = button.dataset.categoryFilter || "";
    renderSorter();
    $(".sorterControls")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
}

async function resolveVintedSourceTab() {
  const saved = await chrome.storage.local.get(SORTER_SOURCE_TAB_KEY);
  const savedId = saved[SORTER_SOURCE_TAB_KEY];
  if (Number.isInteger(savedId)) {
    try {
      const tab = await chrome.tabs.get(savedId);
      if (isVintedProfileUrl(tab.url)) return tab;
    } catch { /* la scheda non e piu disponibile */ }
  }
  const tabs = await chrome.tabs.query({ url: VINTED_TAB_PATTERNS });
  const profiles = tabs.filter(tab => isVintedProfileUrl(tab.url));
  return profiles.sort((a, b) => {
    const activeDelta = Number(Boolean(b.active)) - Number(Boolean(a.active));
    return activeDelta || (b.lastAccessed || 0) - (a.lastAccessed || 0);
  })[0] || null;
}

async function openAndImportOwnVintedProfile() {
  $("#openVinted").disabled = true;
  try {
    let tab = await resolveVintedSourceTab();
    if (!tab) {
      const saved = await chrome.storage.local.get(SORTER_PROFILE_URL_KEY);
      const profileUrl = saved[SORTER_PROFILE_URL_KEY];
      if (isVintedProfileUrl(profileUrl)) {
        tab = await chrome.tabs.create({ url: profileUrl, active: true });
        await waitForTabComplete(tab.id);
      }
    }
    if (!tab) {
      showSorterMessage("Non ho ancora un profilo Vinted da aprire. Apri una volta il tuo armadio (/member/…), poi questo tasto lo riaprirà e importerà automaticamente.", true);
      return;
    }
    state.sourceTab = tab;
    await chrome.storage.local.set({
      [SORTER_SOURCE_TAB_KEY]: tab.id,
      [SORTER_PROFILE_URL_KEY]: tab.url
    });
    await chrome.tabs.update(tab.id, { active: true });
    if (Number.isInteger(tab.windowId)) await chrome.windows.update(tab.windowId, { focused: true });
    showSorterMessage("Profilo Vinted aperto: avvio l’importazione completa fino in fondo.");
    await captureVintedListings();
  } catch (error) {
    showSorterMessage(`Non riesco ad aprire il profilo Vinted: ${error.message || error}`, true);
  } finally {
    $("#openVinted").disabled = false;
  }
}

async function captureVintedListings() {
  state.sourceTab = await resolveVintedSourceTab();
  if (!state.sourceTab?.id || !isVintedProfileUrl(state.sourceTab.url)) {
    showSorterMessage("Non trovo una scheda del profilo Vinted aperta. Apri il tuo armadio (indirizzo /member/...) e riprova.", true);
    return;
  }
  await chrome.storage.local.set({ [SORTER_SOURCE_TAB_KEY]: state.sourceTab.id });
  showProgress("Cerco l’armadio Vinted…", "Scorro il profilo aperto e raccolgo tutti gli annunci", 10);
  try {
    const result = await collectOpenVintedProfile(state.sourceTab);
    if (!result?.ok) throw new Error(result?.error || "Non riesco a leggere gli annunci dalla pagina aperta.");
    if (!result.items?.length) throw new Error("Non ho trovato annunci nel profilo aperto. Controlla che l’URL sia del tuo armadio Vinted (/member/...).");
    setProgress("Metadati e foto Vinted…", "Apro gli annunci per leggere dati completi", 35);
    const enrichedItems = await enrichVintedListings(result.items, (done, total) => {
      setProgress("Metadati e foto Vinted…", `${done}/${total} annunci approfonditi`, 35 + done / total * 45);
    });
    setProgress("Smistamento automatico…", "Raggruppo categorie e aggiorno l’elenco locale", 86);
    const resultMerge = mergeScannedListings(state.listings, enrichedItems);
    state.listings = resultMerge.listings;
    state.meta = {
      lastScanAt: result.scannedAt || new Date().toISOString(),
      sourceUrl: result.url || state.sourceTab.url || ""
    };
    await chrome.storage.local.set({ [SORTER_PROFILE_URL_KEY]: state.meta.sourceUrl });
    await persistSorter();
    setProgress("Annunci importati", `${resultMerge.added} nuovi, ${resultMerge.updated} aggiornati`, 100);
    hideProgress(550);
    showSorterMessage(`${enrichedItems.length} annunci analizzati con metadati e URL foto Vinted: ${resultMerge.added} aggiunti, ${resultMerge.updated} aggiornati. Lo smistamento e solo locale.`);
    renderSorter();
  } catch (error) {
    setProgress("Analisi non riuscita", error.message || String(error), 100);
    hideProgress(900);
    showSorterMessage(`${error.message || error} Se la pagina era gia aperta prima dell’aggiornamento, ricaricala e riprova.`, true);
  }
}

async function collectOpenVintedProfile(tab) {
  const message = { type: "COLLECT_VINTED_WARDROBE" };
  try {
    return await chrome.tabs.sendMessage(tab.id, message);
  } catch (error) {
    if (!isMissingReceiverError(error)) throw error;
    setProgress("Aggiorno il profilo Vinted…", "Attivo il lettore nella scheda gia aperta", 16);
    await reloadTabAndWait(tab.id);
    setProgress("Cerco l’armadio Vinted…", "Profilo aggiornato: raccolgo gli annunci", 24);
    return chrome.tabs.sendMessage(tab.id, message);
  }
}

function isMissingReceiverError(error) {
  return /receiving end does not exist|could not establish connection|message port closed/i.test(String(error?.message || error));
}

async function reloadTabAndWait(tabId) {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Il profilo Vinted impiega troppo a ricaricarsi. Riprova quando la pagina e pronta."));
    }, 25000);
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      setTimeout(resolve, 450);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.reload(tabId).catch(error => {
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(error);
    });
  });
}

async function waitForTabComplete(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === "complete") {
    await wait(450);
    return;
  }
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Il profilo Vinted impiega troppo a caricarsi."));
    }, 25000);
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      clearTimeout(timeout);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      setTimeout(resolve, 450);
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

async function enrichVintedListings(items, onProgress = () => {}) {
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

function mergeScannedListings(current, scanned) {
  const existing = new Map(current.map(item => [item.id, item]));
  let added = 0;
  let updated = 0;
  for (const raw of scanned) {
    const id = listingId(raw);
    if (!id) continue;
    const previous = existing.get(id);
    existing.set(id, normalizeScannedListing(raw, previous));
    previous ? updated++ : added++;
  }
  return { listings: [...existing.values()], added, updated };
}

function normalizeScannedListing(raw = {}, previous = null) {
  const title = cleanText(raw.title) || previous?.title || "Annuncio senza titolo";
  const description = cleanText(raw.description) || previous?.description || "";
  const price = normalizePrice(raw.startPrice || raw.price || previous?.price);
  const photoUrls = uniquePhotoUrls([
    ...(Array.isArray(raw.vintedPhotoUrls) ? raw.vintedPhotoUrls : []),
    ...(Array.isArray(raw.pictureUrls) ? raw.pictureUrls : []),
    ...(Array.isArray(raw.photoUrls) ? raw.photoUrls : []),
    ...(Array.isArray(previous?.photoUrls) ? previous.photoUrls : [])
  ]).slice(0, 20);
  const vintedMetadata = { ...(safeMetadata(previous?.vintedMetadata)), ...(safeMetadata(raw.vintedMetadata)) };
  const categoryPath = previous?.categoryPath?.length && previous.categoryPath[0] !== "Da classificare"
    ? previous.categoryPath
    : suggestCategoryPath({ title, description, sourceCategory: raw.category || "", sourceCondition: raw.condition || "", vintedMetadata });
  const now = new Date().toISOString();
  return {
    id: listingId(raw),
    itemId: raw.itemId || raw.itemNumber || previous?.itemId || "",
    itemUrl: cleanVintedUrl(raw.itemUrl || previous?.itemUrl || ""),
    title,
    description,
    price,
    priceValue: parsePrice(price),
    imageUrl: photoUrls[0] || firstImage(raw.pictureUrls) || previous?.imageUrl || "",
    photoUrls,
    vintedPhotoUrls: photoUrls,
    vintedMetadata,
    metadataText: metadataText(vintedMetadata),
    categoryPath,
    localStatus: LOCAL_STATUSES[previous?.localStatus] ? previous.localStatus : "active",
    addedAt: previous?.addedAt || now,
    lastSeenAt: now
  };
}

function normalizeStoredListing(item = {}) {
  const id = item.id || listingId(item);
  if (!id) return null;
  const title = cleanText(item.title) || "Annuncio senza titolo";
  const price = normalizePrice(item.price);
  const photoUrls = uniquePhotoUrls([...arrayValue(item.photoUrls), ...arrayValue(item.vintedPhotoUrls), item.imageUrl]).slice(0, 20);
  return {
    id,
    itemId: item.itemId || "",
    itemUrl: cleanVintedUrl(item.itemUrl || ""),
    title,
    description: cleanText(item.description || ""),
    price,
    priceValue: Number.isFinite(Number(item.priceValue)) ? Number(item.priceValue) : parsePrice(price),
    imageUrl: firstImage(photoUrls),
    photoUrls,
    vintedPhotoUrls: photoUrls,
    vintedMetadata: safeMetadata(item.vintedMetadata),
    metadataText: metadataText(safeMetadata(item.vintedMetadata)),
    categoryPath: normalizeCategoryPath(item.categoryPath).length
      ? normalizeCategoryPath(item.categoryPath)
      : suggestCategoryPath({ ...item, vintedMetadata: safeMetadata(item.vintedMetadata) }),
    localStatus: LOCAL_STATUSES[item.localStatus] ? item.localStatus : "active",
    addedAt: item.addedAt || new Date().toISOString(),
    lastSeenAt: item.lastSeenAt || item.addedAt || new Date().toISOString()
  };
}

function listingId(item = {}) {
  const url = cleanVintedUrl(item.itemUrl || item.url || "");
  if (url) return `url:${url}`;
  const itemId = cleanText(item.itemId || item.itemNumber || "");
  return itemId ? `id:${itemId}` : "";
}

function suggestCategoryPath(item = {}) {
  const keywordContext = `${item.title || ""} ${item.description || ""} ${item.sourceCategory || ""} ${item.sourceCondition || ""} ${metadataText(item.vintedMetadata)}`;
  try {
    if (typeof evaSuggestCategory === "function") {
      const path = normalizeCategoryPath(evaSuggestCategory({ ...item, description: keywordContext }, "Da classificare"));
      if (path.length && path[0] !== "Da classificare") return path;
    }
  } catch (error) {
    console.warn("CronoBridge: categoria non suggerita", error);
  }
  return keywordCategoryPath(keywordContext);
}

function keywordCategoryPath(value = "") {
  const text = cleanText(value).toLocaleLowerCase("it-IT");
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
  return rules.find(([pattern]) => pattern.test(text))?.[1] || ["Da classificare"];
}

function renderSorter() {
  updateSourceDescription();
  updateCategoryFilter();
  const visible = sortListings(filterListings(state.listings));
  renderMetrics();
  renderCategorySummary();
  renderListings(visible);
  $("#sorterCounter").textContent = String(state.listings.length);
  $("#exportSorter").disabled = !state.listings.length;
  $("#clearSorter").disabled = !state.listings.length;
}

function updateSourceDescription() {
  const source = $("#sorterSource");
  const path = state.sourceTab?.url ? shortVintedPath(state.sourceTab.url) : "nessun profilo Vinted aperto";
  const lastScan = state.meta.lastScanAt ? ` Ultima lettura: ${formatDate(state.meta.lastScanAt)}.` : "";
  source.textContent = state.sourceTab
    ? `Profilo trovato: ${path}. L’analisi scorre automaticamente l’armadio e raccoglie gli annunci.${lastScan}`
    : `Apri una scheda del tuo profilo Vinted (/member/…), poi premi Analizza.${lastScan}`;
}

function updateCategoryFilter() {
  const select = $("#categoryFilter");
  const selected = select.value;
  const categories = [...new Set(state.listings.map(categoryLabel).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it"));
  select.innerHTML = `<option value="">Tutte le categorie</option>${categories.map(category => `<option value="${escapeAttr(category)}">${escapeHtml(category)}</option>`).join("")}`;
  select.value = categories.includes(selected) ? selected : "";
}

function renderMetrics() {
  const categories = new Set(state.listings.map(categoryLabel).filter(Boolean));
  const review = state.listings.filter(item => item.localStatus === "review").length;
  const totalValue = state.listings.reduce((sum, item) => sum + (Number.isFinite(item.priceValue) ? item.priceValue : 0), 0);
  $("#metricTotal").textContent = String(state.listings.length);
  $("#metricReview").textContent = String(review);
  $("#metricCategories").textContent = String(categories.size);
  $("#metricValue").textContent = totalValue ? formatEuro(totalValue) : "—";
}

function renderCategorySummary() {
  const counts = new Map();
  for (const item of state.listings) {
    const category = categoryLabel(item);
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "it"));
  $("#categorySummary").innerHTML = entries.length ? entries.map(([category, count]) => `
    <button type="button" class="card sorterCategoryChip" data-category-filter="${escapeAttr(category)}">
      <span>${escapeHtml(category)}</span><strong>${count}</strong>
    </button>`).join("") : "";
}

function renderListings(listings) {
  const list = $("#sorterList");
  if (!state.listings.length) {
    list.innerHTML = `<section class="card sorterEmpty"><h2>Il tuo smistatore e pronto</h2><p class="muted">Apri il tuo profilo Vinted in un’altra scheda, scorri fino a mostrare gli annunci da catalogare e premi “Analizza pagina Vinted aperta”.</p></section>`;
    return;
  }
  if (!listings.length) {
    list.innerHTML = `<section class="card sorterEmpty"><h2>Nessun annuncio corrisponde ai filtri</h2><p class="muted">Prova a cambiare ricerca, categoria o etichetta locale.</p></section>`;
    return;
  }
  list.innerHTML = listings.map(renderListing).join("");
}

function renderListing(item) {
  const category = categoryLabel(item);
  const highlights = metadataHighlights(item);
  const photoCount = Array.isArray(item.photoUrls) ? item.photoUrls.length : 0;
  const thumb = item.imageUrl
    ? `<img src="${escapeAttr(item.imageUrl)}" alt="">`
    : `<span>${escapeHtml(category.split(" → ")[0] || "Vinted")}</span>`;
  return `<article class="card sorterItem" data-listing-id="${escapeAttr(item.id)}">
    <div class="sorterItemMain">
      <div class="sorterThumb">${thumb}</div>
      <div class="sorterItemContent">
        <div class="sorterItemTopline"><span class="sorterCategory">${escapeHtml(category)}</span><strong class="sorterPrice">${escapeHtml(item.price ? `${item.price} €` : "Prezzo n/d")}</strong></div>
        <h2>${escapeHtml(item.title)}</h2>
        ${item.description ? `<p class="muted">${escapeHtml(item.description.slice(0, 180))}</p>` : ""}
        <div class="sorterMetadataChips"><span>${photoCount} ${photoCount === 1 ? "foto Vinted" : "foto Vinted"}</span>${highlights.map(value => `<span>${escapeHtml(value)}</span>`).join("")}</div>
      </div>
    </div>
    <div class="sorterItemFooter">
      <label>Etichetta locale
        <select data-status-listing="${escapeAttr(item.id)}">
          ${Object.entries(LOCAL_STATUSES).map(([value, label]) => `<option value="${value}"${item.localStatus === value ? " selected" : ""}>${label}</option>`).join("")}
        </select>
      </label>
      <div class="row">
        <button type="button" class="secondary" data-copy-title="${escapeAttr(item.id)}">Copia titolo</button>
        <button type="button" class="primary" data-open-listing="${escapeAttr(item.id)}"${item.itemUrl ? "" : " disabled"}>Apri su Vinted</button>
      </div>
    </div>
    ${renderListingDetails(item)}
  </article>`;
}

function metadataHighlights(item = {}) {
  const entries = Object.entries(safeMetadata(item.vintedMetadata));
  const keys = [/(?:^|\.)(?:brand|marca)(?:\.|$)/i, /(?:^|\.)(?:size|taglia)(?:\.|$)/i, /(?:^|\.)(?:status|condition|condizione)(?:\.|$)/i];
  const values = [];
  for (const pattern of keys) {
    const found = entries.find(([key, value]) => pattern.test(key) && value && String(value).length < 90)?.[1];
    if (found && !values.includes(String(found))) values.push(String(found));
  }
  return values.slice(0, 3);
}

function renderListingDetails(item = {}) {
  const photos = uniquePhotoUrls(item.photoUrls || []);
  const metadata = Object.entries(safeMetadata(item.vintedMetadata)).slice(0, 80);
  if (!photos.length && !metadata.length) return "";
  return `<details class="sorterDetails">
    <summary>Metadati e collegamenti foto${photos.length ? ` · ${photos.length} foto` : ""}</summary>
    ${photos.length ? `<div class="sorterPhotoLinks">${photos.map((url, index) => `<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">Foto Vinted ${index + 1}</a>`).join("")}</div>` : ""}
    ${metadata.length ? `<dl class="sorterMetadataList">${metadata.map(([key, value]) => `<div><dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>` : ""}
  </details>`;
}

function filterListings(listings) {
  const query = cleanText($("#sorterSearch").value).toLocaleLowerCase("it-IT");
  const category = $("#categoryFilter").value;
  const status = $("#statusFilter").value;
  return listings.filter(item => {
    if (category && categoryLabel(item) !== category) return false;
    if (status && item.localStatus !== status) return false;
    const haystack = [item.title, item.description, item.price, categoryLabel(item), item.metadataText || metadataText(item.vintedMetadata), LOCAL_STATUSES[item.localStatus]].join(" ").toLocaleLowerCase("it-IT");
    return !query || haystack.includes(query);
  });
}

function sortListings(listings) {
  const order = $("#sortOrder").value;
  const statusPriority = { priority: 0, review: 1, active: 2, archive: 3 };
  return [...listings].sort((a, b) => {
    if (order === "priceDesc") return (b.priceValue || -1) - (a.priceValue || -1) || a.title.localeCompare(b.title, "it");
    if (order === "priceAsc") return (a.priceValue ?? Infinity) - (b.priceValue ?? Infinity) || a.title.localeCompare(b.title, "it");
    if (order === "title") return a.title.localeCompare(b.title, "it");
    if (order === "recent") return String(b.addedAt).localeCompare(String(a.addedAt));
    if (order === "priority") return (statusPriority[a.localStatus] ?? 9) - (statusPriority[b.localStatus] ?? 9) || categoryLabel(a).localeCompare(categoryLabel(b), "it") || a.title.localeCompare(b.title, "it");
    return categoryLabel(a).localeCompare(categoryLabel(b), "it") || a.title.localeCompare(b.title, "it");
  });
}

async function updateListingStatus(event) {
  const select = event.target.closest("[data-status-listing]");
  if (!select || !LOCAL_STATUSES[select.value]) return;
  const item = state.listings.find(entry => entry.id === select.dataset.statusListing);
  if (!item) return;
  item.localStatus = select.value;
  await persistSorter();
  showSorterMessage(`Etichetta locale aggiornata: ${LOCAL_STATUSES[item.localStatus]}.`);
  renderSorter();
}

async function handleListingAction(event) {
  const openButton = event.target.closest("[data-open-listing]");
  const copyButton = event.target.closest("[data-copy-title]");
  if (openButton) {
    const item = state.listings.find(entry => entry.id === openButton.dataset.openListing);
    if (item?.itemUrl) chrome.tabs.create({ url: item.itemUrl });
    return;
  }
  if (!copyButton) return;
  const item = state.listings.find(entry => entry.id === copyButton.dataset.copyTitle);
  if (!item) return;
  try {
    await navigator.clipboard.writeText(item.title);
    showSorterMessage("Titolo copiato negli appunti.");
  } catch {
    showSorterMessage("Non riesco a copiare il titolo in questa pagina.", true);
  }
}

async function exportSorterCsv() {
  if (!state.listings.length) return;
  const headers = ["Titolo", "Prezzo", "Categoria suggerita", "Etichetta locale", "URL Vinted", "URL foto Vinted", "Metadati Vinted", "Importato il", "Ultima lettura"];
  const rows = state.listings.map(item => [item.title, item.price, categoryLabel(item), LOCAL_STATUSES[item.localStatus], item.itemUrl, uniquePhotoUrls(item.photoUrls || []).join(" | "), JSON.stringify(safeMetadata(item.vintedMetadata)), item.addedAt, item.lastSeenAt]);
  const content = `\uFEFF${[headers, ...rows].map(row => row.map(csvCell).join(";")).join("\r\n")}`;
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `crono-bridge-smistatore-vinted-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  showSorterMessage("CSV esportato con categorie ed etichette locali.");
}

async function clearSorter() {
  if (!state.listings.length || !confirm("Vuoi svuotare lo smistatore locale? Gli annunci sul tuo account Vinted non verranno modificati.")) return;
  state.listings = [];
  state.meta = { lastScanAt: "", sourceUrl: "" };
  await persistSorter();
  showSorterMessage("Smistatore locale svuotato.");
  renderSorter();
}

function persistSorter() {
  return chrome.storage.local.set({ [SORTER_STORAGE_KEY]: state.listings, [SORTER_META_KEY]: state.meta });
}

function categoryLabel(item = {}) {
  return normalizeCategoryPath(item.categoryPath).join(" → ") || "Da classificare";
}

function normalizeCategoryPath(value) {
  const parts = Array.isArray(value) ? value : String(value || "").split(/\s*(?:>|->|→|\/|\|)\s*/);
  return parts.map(part => cleanText(part)).filter(Boolean);
}

function cleanVintedUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    if (!isVintedUrl(url.href) || !/\/items\/\d+/i.test(url.pathname)) return "";
    return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
  } catch {
    return "";
  }
}

function isVintedUrl(value = "") {
  try {
    return /(^|\.)vinted\.(?:it|com|net)$/i.test(new URL(value).hostname);
  } catch {
    return false;
  }
}

function isVintedProfileUrl(value = "") {
  try {
    const url = new URL(value);
    return isVintedUrl(url.href) && /(^|\/)member\/\d+(?:[-/]|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

function shortVintedPath(value = "") {
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname.length > 42 ? `${url.pathname.slice(0, 41)}…` : url.pathname}`;
  } catch {
    return "pagina Vinted";
  }
}

function firstImage(values) {
  const value = Array.isArray(values) ? values.find(Boolean) : values;
  const url = String(value || "").trim();
  return /^(?:https?:|data:)/i.test(url) ? url : "";
}

function uniquePhotoUrls(values = []) {
  const input = Array.isArray(values) ? values : [values];
  return [...new Set(input
    .map(value => String(value || "").trim())
    .filter(value => /^https:\/\/[\w.-]*vinted\.(?:net|com|it)\//i.test(value) || /^data:image\//i.test(value)))];
}

function arrayValue(value) { return Array.isArray(value) ? value : value ? [value] : []; }

function safeMetadata(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function metadataText(metadata = {}) {
  return Object.entries(safeMetadata(metadata))
    .map(([key, value]) => `${key} ${value}`)
    .join(" ")
    .slice(0, 24000);
}

function cleanText(value = "") { return String(value || "").replace(/\s+/g, " ").trim(); }
function normalizePrice(value = "") {
  const parsed = parsePrice(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return Number.isInteger(parsed) ? String(parsed) : String(Math.round(parsed * 100) / 100).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}
function parsePrice(value = "") {
  let text = String(value || "").replace(/[^\d,.-]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  else if (comma >= 0) text = text.replace(",", ".");
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : NaN;
}
function formatEuro(value) { return new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(value); }
function formatDate(value) { const date = new Date(value); return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("it-IT"); }
function csvCell(value) { return `"${String(value || "").replaceAll('"', '""')}"`; }
function escapeHtml(value) { const div = document.createElement("div"); div.textContent = String(value || ""); return div.innerHTML; }
function escapeAttr(value) { return escapeHtml(value).replaceAll('"', "&quot;"); }

function showSorterMessage(message, error = false) {
  const node = $("#sorterMessage");
  node.textContent = message;
  node.classList.toggle("error", error);
}

function showProgress(title, text = "", percent = 0) {
  $("#progressOverlay").classList.add("is-visible");
  $("#progressOverlay").setAttribute("aria-hidden", "false");
  setProgress(title, text, percent);
}
function setProgress(title, text = "", percent = 0) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  $("#progressTitle").textContent = title;
  $("#progressText").textContent = text;
  $("#progressFill").style.width = `${value}%`;
  $("#progressPercent").textContent = `${Math.round(value)}%`;
}
function hideProgress(delay = 450) {
  setTimeout(() => {
    $("#progressOverlay").classList.remove("is-visible");
    $("#progressOverlay").setAttribute("aria-hidden", "true");
  }, delay);
}
function wait(milliseconds) { return new Promise(resolve => setTimeout(resolve, milliseconds)); }
