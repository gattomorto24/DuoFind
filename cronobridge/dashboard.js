const PLATFORMS = {
  vinted: { label: "Vinted", newItemUrl: "https://www.vinted.it/items/new" },
  subito: { label: "Subito", newItemUrl: "https://www.subito.it/vendere/" },
  facebook: { label: "Facebook Marketplace", newItemUrl: "https://www.facebook.com/marketplace/create/item" }
};

const SUBITO_CATEGORY_PATHS = [
  ["Motori"],
  ["Immobili"],
  ["Lavoro e servizi"],
  ["Elettronica"],
  ["Tutto per la casa"],
  ["Abbigliamento e accessori"],
  ["Sports e hobby"],
  ["Tutto per i bambini"],
  ["Tutto per gli animali"]
];

const FACEBOOK_CATEGORY_PATHS = [
  ["Elettronica"],
  ["Abbigliamento"],
  ["Articoli per animali"],
  ["Articoli per la casa"],
  ["Articoli sportivi"],
  ["Famiglia"],
  ["Giardino ed esterni"],
  ["Giocattoli e videogiochi"],
  ["Hobby"],
  ["Intrattenimento"],
  ["Piccoli annunci"],
  ["Strumenti musicali"],
  ["Veicoli"],
  ["Altro"]
];

const state = { queue: [], cursor: 0, fixedCategoryPath: [], fixedIsbn: "", targetPlatform: "vinted", priceStrategy: "original", vintedCatalog: [] };
const previewImageCache = new Map();
let previewHydrationRunning = false;

const $ = selector => document.querySelector(selector);

const aliases = {
  id: ["item number", "item id", "numero oggetto", "id oggetto", "custom label", "sku"],
  title: ["title", "titolo", "item title", "nome oggetto"],
  description: ["description", "descrizione", "item description"],
  price: ["price", "start price", "buy it now price", "prezzo", "prezzo iniziale"],
  condition: ["condition", "condition name", "condizione", "stato"],
  category: ["ebay category 1 name", "category", "category name", "categoria", "nome categoria"],
  url: ["item url", "view item url", "listing url", "url", "link inserzione"],
  images: ["picture url", "pictureurl", "picurl", "image url", "image urls", "photo url", "foto", "immagini"],
  imageFiles: ["picture files", "image files", "photo files", "file immagini"]
};

init();

async function init() {
  const saved = await chrome.storage.local.get(["queue", "cursor", "fixedCategoryPath", "fixedIsbn", "targetPlatform", "queuePriceStrategy", "cronoBridgePendingZipImport", "cronoBridgeLastZipName", "duoAiVintedCatalog"]);
  // Gli annunci preparati da DuoFind arrivano senza categoria Vinted e
  // condizione: si calcolano qui con le regole di CronoBridge.
  state.queue = (saved.queue || []).map(item => item && item.status === "pending" && !item.categoryPath?.length
    ? { ...item, categoryPath: evaSuggestCategory(item, "Varie"), vintedCondition: item.vintedCondition || evaMapCondition(item.sourceCondition) }
    : item);
  state.cursor = saved.cursor || 0;
  state.fixedCategoryPath = normalizeCategoryPath(saved.fixedCategoryPath);
  // Il catalogo di Vinted di oggi, salvato da Duo AI dal modulo «Vendi»: ha i
  // nomi giusti, la lista interna di CronoBridge è di una versione vecchia.
  state.vintedCatalog = Array.isArray(saved.duoAiVintedCatalog?.paths) ? saved.duoAiVintedCatalog.paths.map(path => String(path).split(" > ").map(part => part.trim()).filter(Boolean)).filter(path => path.length) : [];
  state.fixedIsbn = cleanIsbn(saved.fixedIsbn);
  state.targetPlatform = PLATFORMS[saved.targetPlatform] ? saved.targetPlatform : "vinted";
  state.priceStrategy = normalizePriceStrategy(saved.queuePriceStrategy);
  state.queue = applyQueuePriceStrategy(state.queue, state.priceStrategy);
  const platformInput = document.querySelector(`input[name="targetPlatform"][value="${state.targetPlatform}"]`);
  if (platformInput) platformInput.checked = true;
  const priceInput = document.querySelector(`input[name="queuePriceStrategy"][value="${state.priceStrategy}"]`);
  if (priceInput) priceInput.checked = true;
  populateFixedCategorySelector(state.fixedCategoryPath);
  $("#fixedCategory").value = state.fixedCategoryPath.join(" > ");
  $("#fixedIsbn").value = state.fixedIsbn;
  await chrome.storage.local.set({ queue: state.queue, queuePriceStrategy: state.priceStrategy });
  render();
  if (saved.cronoBridgePendingZipImport || new URLSearchParams(location.search).get("importZip")) {
    highlightZipImport(saved.cronoBridgeLastZipName);
  }
}

$("#csv").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  clearZipImportHighlight(file.name);
  let fallbackEntries = null;
  let csvWasTried = false;
  try {
    showProgress("Importazione ZIP...", `Apro ${file.name}`, 6);
    let csvText, archiveMap = new Map();
    if (isZipLikeFile(file)) {
      render("Ultra Scraping ZIP: leggo cartelle, CSV e fotografie...");
      setProgress("Ultra Scraping ZIP...", "Lettura struttura ZIP", 14);
      const entries = await evaReadZip(file);
      fallbackEntries = entries;
      const csvEntry = [...entries.entries()].find(([name]) => /\.csv$/i.test(name));
      if (!csvEntry) {
        setProgress("Ultra Scraping ZIP...", "Nessun CSV: leggo cartelle e TXT", 36);
        await importFolderZipEntries(entries, file.name);
        setProgress("Ultra Scraping completato", "Coda pronta", 100);
        hideProgress(650);
        return;
      }
      csvWasTried = true;
      setProgress("Importazione ZIP...", "CSV trovato: preparo dati e foto", 34);
      csvText = await csvEntry[1].text();
      archiveMap = await evaStoreArchiveImages(entries, `zip-${Date.now()}`);
    } else {
      setProgress("Importazione CSV...", "Lettura file", 22);
      csvText = await file.text();
    }

    setProgress("Importazione catalogo...", "Creo la coda annunci", 68);
    const rows = parseCSV(csvText);
    if (rows.length < 2) throw new Error("Il CSV non contiene righe dati.");
    const headerIndex = rows.findIndex(row => {
      const cells = row.map(normalizeHeader);
      return cells.some(cell => aliases.id.includes(cell)) && cells.some(cell => aliases.title.includes(cell));
    });
    if (headerIndex < 0) throw new Error("Non trovo le colonne Item number e Title.");
    const headers = rows[headerIndex].map(normalizeHeader);
    const queue = rows.slice(headerIndex + 1)
      .filter(row => row.some(cell => String(cell).trim()))
      .map((row, index) => normalizeListing(headers, row, index, archiveMap))
      .filter(item => item.title || item.itemId || item.ebayUrl);
    if (!queue.length) throw new Error("Non riconosco titolo, ID o link delle inserzioni.");
    state.queue = applyQueuePriceStrategy(await applyArchiveDuplicateSkips(queue, state.targetPlatform), state.priceStrategy);
    state.cursor = firstPendingIndex(state.queue);
    await chrome.storage.local.set({ queue: state.queue, cursor: state.cursor, queuePriceStrategy: state.priceStrategy, workflowState: "idle", cronoBridgePendingZipImport: false });
    await chrome.storage.local.remove(["cronoBridgeLastZipName"]);
    clearZipImportHighlight(file.name);
    const archived = state.queue.reduce((sum, item) => sum + item.archiveImageKeys.length, 0);
    const duplicates = state.queue.filter(item => item.status === "skipped" && item.skipReason === "archive_duplicate").length;
    setProgress("Importazione completata", `${queue.length} annunci pronti`, 100);
    hideProgress(650);
    render(`Importati ${queue.length} annunci da ${file.name}${archived ? ` con ${archived} fotografie locali` : ""}${duplicates ? `. Saltati ${duplicates} doppioni gia in archivio su ${PLATFORMS[state.targetPlatform].label}` : ""}.`);
  } catch (error) {
    if (fallbackEntries && csvWasTried) {
      try {
        render("CSV non valido: passo a Ultra Scraping cartelle...");
        setProgress("Ultra Scraping ZIP...", "CSV non valido: leggo cartelle e TXT", 44);
        await importFolderZipEntries(fallbackEntries, file.name);
        setProgress("Ultra Scraping completato", "Coda pronta", 100);
        hideProgress(650);
        return;
      } catch (fallbackError) {
        setProgress("Errore Ultra Scraping", fallbackError.message || String(fallbackError), 100);
        hideProgress(900);
        render(`Errore Ultra Scraping: ${fallbackError.message || fallbackError}`);
        return;
      }
    }
    setProgress("Errore importazione", error.message || String(error), 100);
    hideProgress(900);
    render(`Errore: ${error.message}`);
  }
});

$("#saveFixedCategory").addEventListener("click", async () => {
  const path = normalizeCategoryPath($("#fixedCategory").value);
  if (!path.length) {
    $("#fixedCategoryStatus").textContent = "Seleziona una categoria dal menu prima di salvarla.";
    return;
  }
  state.fixedCategoryPath = path;
  state.fixedIsbn = cleanIsbn($("#fixedIsbn").value);
  $("#fixedCategory").value = path.join(" > ");
  $("#fixedIsbn").value = state.fixedIsbn;
  await chrome.storage.local.set({ fixedCategoryPath: path, fixedIsbn: state.fixedIsbn });
  render(`Categoria universale salvata: ${path.join(" -> ")}.`);
});

$("#clearFixedCategory").addEventListener("click", async () => {
  state.fixedCategoryPath = [];
  state.fixedIsbn = "";
  $("#fixedCategory").value = "";
  $("#fixedIsbn").value = "";
  await chrome.storage.local.remove(["fixedCategoryPath", "fixedIsbn"]);
  render("Categoria universale disattivata.");
});

$("#fixedCategory").addEventListener("change", () => {
  state.fixedCategoryPath = normalizeCategoryPath($("#fixedCategory").value);
  renderFixedIsbnState();
});

$("#fixedIsbn").addEventListener("input", () => {
  state.fixedIsbn = cleanIsbn($("#fixedIsbn").value);
  renderFixedIsbnState();
});

$("#openArchive").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/archivio.html") });
});

$("#openSorter").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/smistatore.html") });
});

document.addEventListener("change", async event => {
  const platformInput = event.target.closest('input[name="targetPlatform"]');
  if (platformInput && PLATFORMS[platformInput.value]) {
    state.targetPlatform = platformInput.value;
    populateFixedCategorySelector(state.fixedCategoryPath);
    $("#fixedCategory").value = state.fixedCategoryPath.join(" > ");
    state.queue = applyQueuePriceStrategy(await applyArchiveDuplicateSkips(state.queue, state.targetPlatform), state.priceStrategy);
    state.cursor = firstPendingIndex(state.queue);
    await chrome.storage.local.set({ targetPlatform: state.targetPlatform, queue: state.queue, cursor: state.cursor, queuePriceStrategy: state.priceStrategy });
    const duplicates = state.queue.filter(item => item.status === "skipped" && item.skipReason === "archive_duplicate").length;
    render(`Piattaforma selezionata: ${PLATFORMS[state.targetPlatform].label}${duplicates ? `. ${duplicates} doppioni saltati per questa piattaforma.` : "."}`);
    return;
  }
  const strategyInput = event.target.closest('input[name="queuePriceStrategy"]');
  if (!strategyInput) return;
  await setQueuePriceStrategy(strategyInput.value);
});

$("#start").addEventListener("click", async () => {
  const platform = PLATFORMS[state.targetPlatform] || PLATFORMS.vinted;
  // Ultima garanzia: il prezzo scelto qui vale per ogni annuncio ancora in
  // coda, anche se la pagina e stata ricaricata dopo la selezione.
  state.queue = applyQueuePriceStrategy(state.queue, state.priceStrategy);
  showProgress("Preparo annuncio...", `Apro ${platform.label}`, 45);
  await chrome.storage.local.set({
    fixedCategoryPath: state.fixedCategoryPath,
    fixedIsbn: cleanIsbn($("#fixedIsbn").value || state.fixedIsbn),
    targetPlatform: state.targetPlatform,
    queue: state.queue,
    queuePriceStrategy: state.priceStrategy,
    workflowState: "preparing"
  });
  setProgress("Preparo annuncio...", "Apertura pagina di vendita", 100);
  setTimeout(() => hideProgress(250), 350);
  chrome.tabs.create({ url: platform.newItemUrl });
});

$("#reset").addEventListener("click", async () => {
  if (!confirm("Vuoi eliminare tutta la coda e lo stato di avanzamento")) return;
  showProgress("Pulizia coda...", "Rimuovo annunci e fotografie locali", 28);
  state.queue = [];
  state.cursor = 0;
  state.priceStrategy = "original";
  await evaClearArchiveImages();
  await chrome.storage.local.remove(["queue", "cursor", "workflowState", "queuePriceStrategy"]);
  setProgress("Coda azzerata", "Pulizia completata", 100);
  hideProgress(450);
  render("Coda azzerata.");
});

function highlightZipImport(fileName = "") {
  const card = $("#importCard");
  const fileButton = document.querySelector(".fileButton");
  const name = fileName || "il file ZIP appena scaricato";
  if (card) card.classList.add("attentionImport");
  if (fileButton) fileButton.classList.add("attentionPulse");
  $("#fileName").textContent = `Carica qui ${name}.`;
  render("ZIP pronto: carica qui il file appena scaricato, poi scegli la piattaforma e apri il prossimo annuncio.");
  setTimeout(() => {
    if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 250);
}

function clearZipImportHighlight(fileName = "") {
  const card = $("#importCard");
  const fileButton = document.querySelector(".fileButton");
  if (card) card.classList.remove("attentionImport");
  if (fileButton) fileButton.classList.remove("attentionPulse");
  $("#fileName").textContent = fileName ? `ZIP caricato: ${fileName}` : "ZIP caricato correttamente.";
}

async function applyArchiveDuplicateSkips(queue = [], platform = state.targetPlatform) {
  if (!Array.isArray(queue) || !queue.length || !window.CronoBridgeArchive?.getArchiveRecords) return queue;
  const records = await window.CronoBridgeArchive.getArchiveRecords();
  const archivedForPlatform = records.filter(record => record.platform === platform && record.status === "published");
  const signatures = new Set(archivedForPlatform.map(archiveDuplicateSignature).filter(Boolean));
  const sourceUrls = new Set(archivedForPlatform.map(record => normalizeUrl(record.source_url || record.listing_url)).filter(Boolean));
  return queue.map(item => {
    if (item.status === "published") return item;
    const duplicate = signatures.has(itemDuplicateSignature(item)) || sourceUrls.has(normalizeUrl(item.ebayUrl || item.itemUrl || item.source_url));
    if (duplicate) {
      return {
        ...item,
        status: "skipped",
        skipReason: "archive_duplicate",
        skipPlatform: platform,
        skippedAt: new Date().toISOString()
      };
    }
    if (item.status === "skipped" && item.skipReason === "archive_duplicate") {
      const { skipReason, skipPlatform, skippedAt, ...rest } = item;
      return { ...rest, status: "pending" };
    }
    return item;
  });
}

function firstPendingIndex(queue = []) {
  const index = queue.findIndex(item => item.status === "pending");
  return index >= 0 ? index : 0;
}

function itemDuplicateSignature(item = {}) {
  return duplicateSignatureParts(item.title, item.description, item.price || item.originalPrice);
}

function archiveDuplicateSignature(record = {}) {
  return duplicateSignatureParts(record.title, record.description, record.price || record.original_price);
}

function duplicateSignatureParts(title = "", description = "", price = "") {
  const cleanTitle = normalizeDuplicateText(title);
  const cleanDescription = normalizeDuplicateText(description);
  const cleanPrice = normalizeDuplicatePrice(price);
  if (!cleanTitle || !cleanDescription || !cleanPrice) return "";
  return `${cleanTitle}|${cleanDescription}|${cleanPrice}`;
}

function normalizeDuplicateText(value = "") {
  return cleanText(value)
    .toLocaleLowerCase("it-IT")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizeDuplicatePrice(value = "") {
  const parsed = parseLocalizedPrice(value);
  return Number.isFinite(parsed) && parsed > 0 ? formatVintedPrice(parsed) : "";
}

function normalizeUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    url.hash = "";
    [...url.searchParams.keys()].forEach(key => {
      if (/^(?:utm_|fbclid|gclid|cronobridge)/i.test(key)) url.searchParams.delete(key);
    });
    return url.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function platformLabel(value = "") {
  return PLATFORMS[value]?.label || value || "Marketplace";
}

function render(message) {
  const done = state.queue.filter(item => item.status === "published").length;
  const platform = PLATFORMS[state.targetPlatform] || PLATFORMS.vinted;
  $("#counter").textContent = `${done} / ${state.queue.length}`;
  $("#start").disabled = !state.queue[state.cursor] || state.queue[state.cursor]?.status !== "pending";
  $("#start").textContent = `Apri prossimo su ${platform.label}`;
  const priceInput = document.querySelector(`input[name="queuePriceStrategy"][value="${state.priceStrategy}"]`);
  if (priceInput) priceInput.checked = true;
  const priceStrategyNote = $("#priceStrategyNote");
  if (priceStrategyNote) priceStrategyNote.textContent = priceStrategyDetail();
  $("#status").textContent = message || (state.queue.length
    ? `Prossimo: ${state.cursor + 1} di ${state.queue.length}`
    : "Importa un file per iniziare.");
  $("#fixedCategoryStatus").textContent = state.fixedCategoryPath.length
    ? `Attiva per tutti: ${state.fixedCategoryPath.join(" → ")}`
    : state.targetPlatform !== "vinted"
      ? `${PLATFORMS[state.targetPlatform].label} potrebbe chiederti di scegliere la categoria manualmente.`
      : "Non impostata: userò la categoria migliore per ogni singolo annuncio.";
  renderFixedIsbnState();

  const item = state.queue[state.cursor];
  $("#preview").classList.toggle("empty", !item);
  $("#preview").innerHTML = item ? `
    <div class="previewGrid">
      ${renderListingPreviewImage(item, "preview")}
      <div><h3>${escapeHtml(item.title || "Titolo non trovato")}</h3>
      ${renderPriceBlock(item, state.cursor)}
      <p><strong>Categoria:</strong> ${escapeHtml((state.fixedCategoryPath.length ? state.fixedCategoryPath : (item.categoryPath || ["Varie"])).join(" → "))}${state.fixedCategoryPath.length ? " (universale)" : ""}</p>
      <p>${escapeHtml((item.description || "Nessuna descrizione").slice(0, 380))}</p></div>
    </div>` : "Qui apparirà il prossimo annuncio.";

  $("#list").innerHTML = state.queue.map((entry, index) => `
    <div class="listItem ${entry.status === "skipped" ? "skipped" : ""}">
      ${renderListingPreviewImage(entry, "list")}
      <div><strong>${index + 1}. ${escapeHtml(entry.title || entry.itemId || "Senza titolo")}</strong><br><span class="muted">${escapeHtml(entry.price || "—")} €</span> ${renderPriceBadge(entry)}${entry.skipReason === "archive_duplicate" ? `<br><span class="muted">Gia in archivio su ${escapeHtml(platformLabel(entry.skipPlatform))}</span>` : ""}</div>
      <span class="badge ${entry.status}">${entry.status === "published" ? "Pubblicato" : entry.status === "skipped" ? "Saltato" : index === state.cursor ? "Prossimo" : "In attesa"}</span>
    </div>`).join("");
  hydratePreviewImages();
}

function renderListingPreviewImage(item, scope = "list") {
  const directUrl = Array.isArray(item?.imageUrls) ? item.imageUrls[0] : "";
  const archiveKey = Array.isArray(item?.archiveImageKeys) ? item.archiveImageKeys[0] : "";
  const cachedUrl = archiveKey ? previewImageCache.get(archiveKey) : "";
  const src = directUrl || cachedUrl;
  if (src) return `<img src="${escapeAttr(src)}" alt="">`;
  const label = archiveKey ? "Carico foto" : "No foto";
  return `<div class="imagePlaceholder ${scope === "preview" ? "large" : ""}" aria-label="${escapeAttr(label)}">${escapeHtml(label)}</div>`;
}

async function hydratePreviewImages() {
  if (previewHydrationRunning) return;
  const keys = [...new Set(state.queue
    .map(item => Array.isArray(item.archiveImageKeys) ? item.archiveImageKeys[0] : "")
    .filter(key => key && !previewImageCache.has(key)))];
  if (!keys.length) return;
  previewHydrationRunning = true;
  let loaded = 0;
  try {
    for (const key of keys) {
      const dataUrl = await readArchiveImageDataUrl(key);
      if (dataUrl) loaded++;
    }
  } finally {
    previewHydrationRunning = false;
  }
  if (loaded) render();
}

async function readArchiveImageDataUrl(key) {
  if (!key) return "";
  if (previewImageCache.has(key)) return previewImageCache.get(key);
  try {
    const db = await evaOpenArchiveDB();
    const blob = await new Promise((resolve, reject) => {
      const tx = db.transaction(EVA_ARCHIVE_STORE, "readonly");
      const request = tx.objectStore(EVA_ARCHIVE_STORE).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!blob) return "";
    const dataUrl = await blobToDataUrl(blob);
    previewImageCache.set(key, dataUrl);
    return dataUrl;
  } catch (error) {
    console.warn("CronoBridge: anteprima foto non disponibile", error);
    return "";
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function normalizeListing(headers, row, index, archiveMap = new Map()) {
  const record = Object.fromEntries(headers.map((header, i) => [header, String(row[i] ?? "").trim()]));
  const read = field => {
    for (const alias of aliases[field]) {
      const key = headers.find(header => header === alias || header.includes(alias));
      if (key && record[key]) return record[key];
    }
    return "";
  };
  const itemId = read("id").replace(/\.0$/, "").match(/\d{8,}/)?.[0] || "";
  const ebayUrl = read("url") || (itemId ? `https://www.ebay.it/itm/${itemId}` : "");
  const imageUrls = extractUrls([read("images"), ...Object.values(record).filter(value => /ebayimg\.com/i.test(value))]);
  const archivePaths = read("imageFiles").split("|").map(value => value.trim()).filter(Boolean);
  const originalPrice = normalizePrice(read("price"));
  const calibratedPrice = calibrateVintedPrice(originalPrice);
  const listing = {
    key: `${Date.now()}-${index}`,
    itemId,
    ebayUrl,
    title: listingTitle(cleanText(read("title"))),
    description: sentenceCaseDescription(cleanDescription(read("description"))),
    originalPrice,
    calibratedPrice,
    price: originalPrice,
    priceMode: "original",
    sourceCondition: read("condition"),
    sourceCategory: read("category"),
    imageUrls,
    archiveImageKeys: archivePaths.map(path => archiveMap.get(path)).filter(Boolean).slice(0, 20),
    status: "pending"
  };
  listing.categoryPath = evaSuggestCategory(listing, "Varie");
  listing.vintedCondition = evaMapCondition(listing.sourceCondition);
  return listing;
}

async function importFolderZipEntries(entries, fileName = "ZIP") {
  setProgress("Ultra Scraping ZIP...", "Analisi cartelle e file TXT", 48);
  const listings = await Promise.all(buildListingsFromFolderZip(entries).map(hydrateFolderZipText));
  if (!listings.length) throw new Error("Nello ZIP non trovo cartelle con TXT o immagini.");
  setProgress("Ultra Scraping ZIP...", `${listings.length} annunci trovati: preparo foto`, 66);
  const wantedImages = new Set(listings.flatMap(listing => listing.images));
  const imageEntries = new Map([...entries.entries()].filter(([path]) => wantedImages.has(path) && isZipImage(path)));
  const archiveMap = await evaStoreArchiveImages(imageEntries, `folderzip-${Date.now()}`);
  setProgress("Ultra Scraping ZIP...", "Creo la coda marketplace", 86);
  const queue = listings.map((listing, index) => folderZipListingToQueueItem(listing, archiveMap, index));
  state.queue = applyQueuePriceStrategy(await applyArchiveDuplicateSkips(queue, state.targetPlatform), state.priceStrategy);
  state.cursor = firstPendingIndex(state.queue);
  await chrome.storage.local.set({ queue: state.queue, cursor: state.cursor, queuePriceStrategy: state.priceStrategy, workflowState: "idle", cronoBridgePendingZipImport: false });
  await chrome.storage.local.remove(["cronoBridgeLastZipName"]);
  clearZipImportHighlight(fileName);
  const archived = state.queue.reduce((sum, item) => sum + item.archiveImageKeys.length, 0);
  const duplicates = state.queue.filter(item => item.status === "skipped" && item.skipReason === "archive_duplicate").length;
  render(`Ultra Scraping completato: ${queue.length} annunci da ${fileName}${archived ? ` con ${archived} fotografie locali` : ""}${duplicates ? `. Saltati ${duplicates} doppioni gia in archivio su ${PLATFORMS[state.targetPlatform].label}` : ""}.`);
}

function buildListingsFromFolderZip(entries) {
  const normalizedEntries = [...entries.entries()]
    .map(([rawPath, blob]) => ({ path: normalizeZipPath(rawPath), blob }))
    .filter(entry => isUsefulZipFile(entry.path));
  const paths = normalizedEntries.map(entry => entry.path);
  const strippedPaths = stripZipWrapper(paths);
  const folders = new Map();
  for (let i = 0; i < normalizedEntries.length; i++) {
    const { path, blob } = normalizedEntries[i];
    const displayPath = strippedPaths[i] || path;
    const parts = displayPath.split("/").filter(Boolean);
    const filename = parts.at(-1) || "";
    const folder = inferListingFolder(parts, path);
    if (!folders.has(folder)) folders.set(folder, { folder, title: titleFromFolder(folder), txt: [], images: [], score: 0 });
    const listing = folders.get(folder);
    if (isZipText(filename)) {
      const textEntry = { path, blob, filename };
      if (/^parametri\.txt$/i.test(filename)) {
        listing.params = textEntry;
        listing.score += 10;
      } else {
        listing.txt.push(textEntry);
        listing.score += /(?:info|annuncio|descrizione|description|scheda|listing)/i.test(filename) ? 4 : 2;
      }
    }
    if (isZipImage(path)) {
      listing.images.push(path);
      listing.score += 1;
    }
  }
  return [...folders.values()]
    .filter(listing => listing.txt.length || listing.images.length)
    .map(listing => ({ ...listing, images: sortZipImages(listing.images).slice(0, 20) }))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "it"));
}

async function hydrateFolderZipText(listing) {
  const texts = [];
  for (const entry of listing.txt.sort((a, b) => txtPriority(a.filename) - txtPriority(b.filename))) texts.push(await readZipTextBlob(entry.blob));
  const parametriText = listing.params ? await readZipTextBlob(listing.params.blob) : "";
  const params = parseParametriTxt(parametriText);
  const raw = texts.join("\n\n").trim();
  const extractedTitle = params.title || extractTxtField(raw, ["titolo", "title", "oggetto", "nome"]);
  const priceValue = params.price || extractTxtPrice(raw);
  const description = stripTxtMetadata(raw).trim();
  return {
    ...listing,
    params,
    images: reorderImagesByParametri(listing.images, params),
    title: extractedTitle || listing.title,
    description: params.description || sentenceCaseDescription(description || raw || listing.title),
    price: priceValue
  };
}

function folderZipListingToQueueItem(listing, archiveMap, index) {
  const originalPrice = normalizePrice(listing.price);
  const calibratedPrice = calibrateVintedPrice(originalPrice);
  const item = {
    key: `folderzip-${Date.now()}-${index}`,
    itemId: `zip-${index + 1}`,
    ebayUrl: "",
    title: listingTitle(listing.title),
    description: listing.description,
    originalPrice,
    calibratedPrice,
    price: originalPrice,
    priceMode: "original",
    sourceCondition: "",
    sourceCategory: listing.params?.categoryFinal || "",
    imageUrls: [],
    archiveImageKeys: listing.images.map(path => archiveMap.get(path)).filter(Boolean).slice(0, 20),
    parametri: listing.params || {},
    status: "pending"
  };
  item.categoryPath = normalizeCategoryPath(listing.params?.categoryFinal).length ? normalizeCategoryPath(listing.params.categoryFinal) : evaSuggestCategory(item, "Varie");
  item.vintedCondition = listing.params?.condition || evaMapCondition(item.sourceCondition);
  return item;
}

function parseCSV(text) {
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(field); field = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function detectDelimiter(text) {
  const line = text.split(/\r\n/, 1)[0];
  const counts = [[",", 0], [";", 0], ["\t", 0]];
  let quoted = false;
  for (const char of line) {
    if (char === '"') quoted = !quoted;
    if (!quoted) counts.forEach(entry => { if (char === entry[0]) entry[1]++; });
  }
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][0];
}

function normalizeHeader(value) { return value.replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "); }
function populateFixedCategorySelector(savedPath = []) {
  const select = $("#fixedCategory");
  const paths = platformCategoryPaths();
  const savedValue = normalizeCategoryPath(savedPath).join(" > ");
  if (savedValue && !paths.some(path => path.join(" > ") === savedValue)) paths.push(normalizeCategoryPath(savedPath));
  const groups = new Map();
  for (const path of paths) {
    const group = path[0] || "Altre";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(path);
  }
  select.innerHTML = `<option value="">Seleziona una categoria ${PLATFORMS[state.targetPlatform].label || ""}...</option>`;
  for (const [group, entries] of groups) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group;
    for (const path of entries.sort((a, b) => a.join(" ").localeCompare(b.join(" "), "it"))) {
      const option = document.createElement("option");
      option.value = path.join(" > ");
      option.textContent = path.join(" -> ");
      optgroup.append(option);
    }
    select.append(optgroup);
  }
}

function platformCategoryPaths() {
  if (state.targetPlatform === "subito") return SUBITO_CATEGORY_PATHS.map(path => [...path]);
  if (state.targetPlatform === "facebook") return FACEBOOK_CATEGORY_PATHS.map(path => [...path]);
  return state.vintedCatalog.length ? state.vintedCatalog.map(path => [...path]) : evaVintedCategoryPaths();
}
function isZipLikeFile(file) {
  return /\.(?:zip|cbz)$/i.test(file?.name || "") || /(?:application\/zip|application\/x-zip-compressed|multipart\/x-zip)/i.test(file?.type || "");
}
function normalizeCategoryPath(value) {
  const parts = Array.isArray(value) ? value : String(value || "").split(/\s*(?:>|->|→|\/|\|)\s*/);
  return parts.map(part => String(part).trim()).filter(Boolean);
}
function cleanText(value) { return String(value || "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim(); }
function sentenceCaseOnly(value = "") { const text = cleanText(value).toLocaleLowerCase("it-IT"); return text.replace(/(\p{L})/u, c => c.toLocaleUpperCase("it-IT")); }
function sentenceCaseDescription(value = "") { const text = String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map(line => cleanText(line).toLocaleLowerCase("it-IT")).join("\n").replace(/\n{3,}/g, "\n\n").trim(); return text.replace(/(\p{L})/u, c => c.toLocaleUpperCase("it-IT")); }
function cleanDescription(value) { return value.replace(/<br\s*\/\s*>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\n{3,}/g, "\n\n").trim(); }
function normalizePrice(value) {
  const parsed = parseLocalizedPrice(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return formatVintedPrice(parsed);
}
function parseLocalizedPrice(value) {
  let text = String(value || "").replace(/[^\d,.-]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  else if (comma >= 0) text = text.replace(",", ".");
  return Number.parseFloat(text);
}
function formatVintedPrice(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  const rounded = Math.round(parsed * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}
function calibrateVintedPrice(value) {
  const original = parseLocalizedPrice(value);
  if (!Number.isFinite(original) || original <= 0) return "";
  return formatVintedPrice(Math.max(5, Math.round((original * 1.10) / 5) * 5));
}
function getPriceMeta(item = {}) {
  const original = parseLocalizedPrice(item.originalPrice || item.price);
  const current = parseLocalizedPrice(item.price);
  const calibrated = parseLocalizedPrice(item.calibratedPrice || calibrateVintedPrice(original));
  if (!Number.isFinite(original) || !Number.isFinite(current)) return { label: "prezzo da controllare", tone: "muted" };
  if (Math.abs(current - original) < 0.01) return { label: "originale", tone: "muted" };
  if (Number.isFinite(calibrated) && Math.abs(current - calibrated) < 0.01) return { label: "+10%", tone: "green" };
  const delta = Math.round((current / original - 1) * 100);
  return { label: `${delta >= 0 ? "+" : "−"}${Math.abs(delta)}%`, tone: "yellow" };
}
function renderPriceBadge(item) {
  const meta = getPriceMeta(item);
  return `<span class="priceStatus ${meta.tone}">${escapeHtml(meta.label)}</span>`;
}
function renderPriceBlock(item) {
  const platform = PLATFORMS[state.targetPlatform] || PLATFORMS.vinted;
  const original = normalizePrice(item.originalPrice || item.price);
  const adjusted = platformAdjustedPrice(original);
  const adjustedNote = state.targetPlatform === "vinted" ? "+10% e multiplo di 5" : "prezzo originale";
  return `<div class="priceRow"><span class="price">${escapeHtml(item.price || "Prezzo da controllare")} EUR</span>${renderPriceBadge(item)}</div>
  <div class="priceSource">Originale: ${escapeHtml(original || "-")} EUR - ${escapeHtml(platform.label)}: ${escapeHtml(adjusted || "-")} EUR (${escapeHtml(adjustedNote)})</div>
  <div class="priceStrategyApplied">Scelta coda: <strong>${state.priceStrategy === "adjusted" ? "prezzo adattato" : "prezzo originale"}</strong>.</div>`;
}

function normalizePriceStrategy(value = "") {
  return value === "adjusted" ? "adjusted" : "original";
}

function applyQueuePriceStrategy(queue = [], strategy = state.priceStrategy) {
  const selected = normalizePriceStrategy(strategy);
  return (queue || []).map(item => {
    if (!item || item.status === "published") return item;
    const original = normalizePrice(item.originalPrice || item.price);
    if (!original) return { ...item, priceMode: selected };
    const calibrated = calibrateVintedPrice(original);
    const adjusted = platformAdjustedPrice(original);
    return {
      ...item,
      originalPrice: original,
      calibratedPrice: calibrated,
      price: selected === "adjusted" ? (adjusted || original) : original,
      priceMode: selected === "adjusted" ? platformPriceMode() : "original"
    };
  });
}

async function setQueuePriceStrategy(strategy) {
  state.priceStrategy = normalizePriceStrategy(strategy);
  state.queue = applyQueuePriceStrategy(state.queue, state.priceStrategy);
  await chrome.storage.local.set({ queue: state.queue, queuePriceStrategy: state.priceStrategy });
  render(state.priceStrategy === "adjusted" ? platformPriceMessage() : "Prezzo originale impostato per tutta la coda.");
}

function priceStrategyDetail() {
  const platform = PLATFORMS[state.targetPlatform] || PLATFORMS.vinted;
  if (state.targetPlatform === "vinted") return "Per Vinted: +10% e arrotondamento al multiplo di €5.";
  return `Per ${platform.label}: il prezzo adattato coincide con l’originale.`;
}
function platformPriceMode() {
  return state.targetPlatform === "vinted" ? "vinted" : state.targetPlatform;
}
function platformAdjustedPrice(original) {
  const clean = normalizePrice(original);
  if (state.targetPlatform === "vinted") return calibrateVintedPrice(clean) || clean;
  return clean;
}
function platformPriceMessage() {
  const platform = PLATFORMS[state.targetPlatform] || PLATFORMS.vinted;
  if (state.targetPlatform === "vinted") return "Prezzo adattato per Vinted: +10% e multiplo di 5 piu vicino.";
  return `Prezzo adattato per ${platform.label}: prezzo originale mantenuto.`;
}
function renderFixedIsbnState() {
  const path = normalizeCategoryPath($("#fixedCategory")?.value || state.fixedCategoryPath);
  const isbn = cleanIsbn($("#fixedIsbn")?.value || state.fixedIsbn);
  const active = isBookCategory(path);
  $("#fixedIsbnSetting")?.classList.toggle("is-active", active);
  const status = $("#fixedIsbnStatus");
  if (!status) return;
  status.textContent = active
    ? isbn
      ? `ISBN attivo per Libri: ${isbn}.`
      : "Categoria Libri selezionata: inserisci un ISBN se vuoi precompilarlo su Vinted."
    : "Disponibile quando la categoria universale e dentro Intrattenimento > Libri.";
}
function isBookCategory(path = []) {
  const text = normalizeCategoryPath(path).join(" > ").toLowerCase();
  return /\blibri?\b/.test(text) || text.includes("intrattenimento > libri");
}
function cleanIsbn(value = "") {
  return String(value || "").replace(/[^\dXx]/g, "").slice(0, 13);
}
function extractUrls(values) { const urls = new Set(); for (const value of values) for (const match of String(value).matchAll(/https:\/\/[^\s|;,"']+/gi)) if (/ebayimg\.com|\.(?:jpe?g|png|webp)(?:\?|$)/i.test(match[0])) urls.add(match[0].replace(/s-l\d+/gi, "s-l1600")); return [...urls].slice(0, 24); }
function normalizeZipPath(path) { return String(path || "").replace(/\\/g, "/").replace(/^\/+/, ""); }
function isZipImage(path) { return /\.(?:jpe?g|png|webp|gif)$/i.test(path); }
function isZipText(path) { return /\.(?:txt|md|text)$/i.test(path); }
function isUsefulZipFile(path) {
  return Boolean(path && !path.endsWith("/") && !path.startsWith("__MACOSX/") && !/(^|\/)\.(?:DS_Store|_.*|Thumbs\.db)$/i.test(path));
}
function stripZipWrapper(paths) {
  const split = paths.map(path => path.split("/").filter(Boolean));
  const first = split[0]?.[0];
  if (!first || !split.every(parts => parts[0] === first && parts.length > 1)) return paths;
  const secondFolders = new Set(split.filter(parts => parts.length > 2).map(parts => parts[1]));
  const directUsefulCount = split.filter(parts => parts.length === 2 && (isZipImage(parts[1]) || isZipText(parts[1])) && !/rapporto|report|finale|summary|readme/i.test(parts[1])).length;
  if ((directUsefulCount && directUsefulCount >= secondFolders.size) || secondFolders.size < 2) return paths;
  return split.map(parts => parts.slice(1).join("/"));
}
function inferListingFolder(parts, originalPath) {
  if (!parts.length) return "annuncio";
  if (parts.length === 1) return titleFromFolder(originalPath.replace(/\.[^.]+$/, ""));
  return parts[0] || "annuncio";
}
function sortZipImages(images) {
  return [...images].sort((a, b) => imageSortKey(a).localeCompare(imageSortKey(b), "it", { numeric: true, sensitivity: "base" }));
}
function imageSortKey(path) {
  const filename = String(path).split("/").pop() || path;
  const coverBoost = /(?:cover|copertina|main|principale|front|prima|1)\b/i.test(filename) ? "0-" : "1-";
  return coverBoost + filename;
}
function txtPriority(filename = "") {
  if (/(?:info|annuncio|listing|scheda)/i.test(filename)) return 0;
  if (/(?:descrizione|description)/i.test(filename)) return 1;
  return 2;
}
async function readZipTextBlob(blob) {
  const text = await blob.text();
  return text.replace(/^\uFEFF/, "");
}
function titleFromFolder(folder) {
  return safeDecodeZipName(String(folder || "annuncio").split("/").filter(Boolean).at(-1) || "annuncio")
    .replace(/[_-]+/g, " ")
    .replace(/^\d+[\s.)_-]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}
function safeDecodeZipName(value) {
  try { return decodeURIComponent(value); } catch { return String(value || ""); }
}
function extractTxtField(text, labels) {
  const names = labels.map(label => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const inline = String(text || "").match(new RegExp(`(?:^|\n)\s*(?:${names})\s*[:=\-]?\s*(.+)`, "i"));
  if (inline?.[1]) return cleanText(inline[1]).slice(0, 120);
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (new RegExp(`^\s*(?:${names})\s*$`, "i").test(lines[i])) return cleanText(lines[i + 1]).slice(0, 120);
  }
  return "";
}
function extractTxtPrice(text) {
  const money = findMoneyAmount(text);
  if (money) return normalizePrice(money);
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/\b(?:prezzo|price|importo|valore|costo|cost|vendita|sale)\b/i.test(line)) {
      const inline = firstUsefulNumber(line);
      if (inline) return normalizePrice(inline);
      for (let nextIndex = i + 1; nextIndex < Math.min(lines.length, i + 5); nextIndex++) {
        const next = firstUsefulNumber(lines[nextIndex]);
        if (next) return normalizePrice(next);
      }
    }
  }
  return "";
}
function findMoneyAmount(text) {
  const source = String(text || "");
  const amount = "([0-9]{1,3}(?:[., ]?[0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]{1,7}(?:[.,][0-9]{1,2})?)";
  const patterns = [
    new RegExp(`(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)\\s*${amount}`, "i"),
    new RegExp(`${amount}\\s*(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)`, "i")
  ];
  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (match?.[1]) return match[1];
  }
  return "";
}
function firstUsefulNumber(text) {
  const matches = String(text || "").match(/[0-9]{1,3}(?:[., ]?[0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]{1,7}(?:[.,][0-9]{1,2})?/g) || [];
  return matches.find(value => {
    const parsed = parseLocalizedPrice(value);
    return Number.isFinite(parsed) && parsed > 0 && parsed < 100000;
  }) || "";
}
function stripTxtMetadata(text) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const descriptionSection = normalized.match(/(?:^|\n)\s*(?:descrizione|description)\s*[:=\-]?\s*\n([\s\S]*)/i);
  const source = descriptionSection ? descriptionSection[1] : normalized;
  const lines = source.split(/\n/);
  const kept = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(?:titolo|title|oggetto|nome|prezzo|price|importo|valore|costo|cost|sku|id|categoria|category|condizione|condition)\s*[:=\-]?/i.test(line)) {
      while (lines[i + 1] != null && !String(lines[i + 1]).trim()) i++;
      if (/^\s*(?:titolo|title|oggetto|nome|prezzo|price|importo|valore|costo|cost|sku|id|categoria|category|condizione|condition)\s*$/i.test(line) && lines[i + 1]) i++;
      continue;
    }
    if (/^\s*(?:descrizione|description)\s*[:=\-]?\s*$/i.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/^\s*(?:descrizione|description)\s*[:=\-]?\s*/i, "").trim();
}
function stripTxtPrice(text) { return stripTxtMetadata(text); }
const PARAMETRI_FIELDS = {
  foto: "photos",
  foto_principale: "mainPhoto",
  numero_foto: "photoCount",
  titolo: "title",
  descrizione: "description",
  categoria_finale: "categoryFinal",
  catalog_id: "catalogId",
  condizione: "condition",
  status_id: "statusId",
  prezzo: "price",
  valuta: "currency",
  dimensione_pacco: "packageSize",
  package_size_id: "packageSizeId",
  brand: "brand",
  taglia: "size",
  size_id: "sizeId",
  colore: "color",
  color_ids: "colorIds",
  materiale: "material",
  genere: "gender",
  is_unisex: "isUnisex",
  misura_lunghezza: "measurementLength",
  misura_larghezza: "measurementWidth",
  produttore: "manufacturer",
  etichettatura_produttore: "manufacturerLabelling",
  classificazione_eta_videogiochi: "videoGameRating",
  video_game_rating_id: "videoGameRatingId",
  isbn: "isbn",
  attributi_categoria: "categoryAttributes"
};
function parseParametriTxt(text = "") {
  const params = {};
  const lines = String(text || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let current = "";
  for (const line of lines) {
    const match = line.match(/^\s*([A-Z0-9_À-Ý]+)\s*:\s*(.*)$/i);
    const field = match ? PARAMETRI_FIELDS[normalizeParametriKey(match[1])] : "";
    if (field) {
      current = field;
      params[current] = match[2] ? cleanParametriValue(match[2]) : "";
    } else if (current && line.trim()) {
      params[current] = `${params[current] ? `${params[current]}\n` : ""}${cleanParametriValue(line)}`;
    }
  }
  params.categoryPath = normalizeCategoryPath(params.categoryFinal);
  return params;
}
function normalizeParametriKey(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}
function cleanParametriValue(value) {
  return String(value || "").replace(/\u0000/g, "").trim();
}
function reorderImagesByParametri(images = [], params = {}) {
  let ordered = [...images];
  const wanted = cleanParametriValue(params.mainPhoto || "").toLowerCase();
  if (wanted) {
    const index = ordered.findIndex(path => String(path).toLowerCase().includes(wanted));
    if (index > 0) ordered = [ordered[index], ...ordered.slice(0, index), ...ordered.slice(index + 1)];
  }
  const limit = Number.parseInt(params.photoCount, 10);
  return Number.isFinite(limit) && limit > 0 ? ordered.slice(0, limit) : ordered;
}
function showProgress(title, text = "", percent = 0) {
  const overlay = $("#progressOverlay");
  if (!overlay) return;
  overlay.classList.add("is-visible");
  overlay.setAttribute("aria-hidden", "false");
  setProgress(title, text, percent);
}
function setProgress(title, text = "", percent = 0) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  if ($("#progressTitle")) $("#progressTitle").textContent = title;
  if ($("#progressText")) $("#progressText").textContent = text;
  if ($("#progressFill")) $("#progressFill").style.width = `${value}%`;
  if ($("#progressPercent")) $("#progressPercent").textContent = `${Math.round(value)}%`;
}
function hideProgress(delay = 450) {
  const overlay = $("#progressOverlay");
  if (!overlay) return;
  setTimeout(() => {
    overlay.classList.remove("is-visible");
    overlay.setAttribute("aria-hidden", "true");
  }, delay);
}
function escapeHtml(value) { const div = document.createElement("div"); div.textContent = value; return div.innerHTML; }
function escapeAttr(value) { return escapeHtml(value).replaceAll('"', "&quot;"); }

// Titolo pronto per Vinted: le stesse regole di Duo AI (autopilot-core.js).
function listingTitle(value = "") { return globalThis.CronoBridgeAutopilotCore?.listingTitle(value) || sentenceCaseOnly(value).slice(0, 100); }
