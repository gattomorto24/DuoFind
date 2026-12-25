const summary = document.querySelector("#summary");
const messageBox = document.querySelector("#message");
const sidecarZipInput = document.querySelector("#sidecarZipInput");
const PLATFORMS = {
  vinted: { label: "Vinted", query: "https://www.vinted.it/*", newItemUrl: "https://www.vinted.it/items/new" },
  subito: { label: "Subito", query: "https://www.subito.it/*", newItemUrl: "https://www.subito.it/vendere/" },
  facebook: { label: "Facebook Marketplace", query: "https://*.facebook.com/*", newItemUrl: "https://www.facebook.com/marketplace/create/item" }
};

refresh();

document.querySelector("#openEbay").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://www.ebay.it/sh/lst/active" });
});

document.querySelector("#exporter").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/exporter.html") });
});

document.querySelector("#dashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
});

document.querySelector("#ebayPhoto").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/ebay-photo.html") });
});

document.querySelector("#sorter").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (/^https:\/\/(?:[^/]+\.)?vinted\.(?:it|com|net)\//i.test(tab?.url || "")) {
    await chrome.storage.local.set({ cronoBridgeVintedSorterSourceTabId: tab.id });
  }
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/smistatore.html") });
});

document.querySelector("#archive").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/archivio.html") });
});

document.querySelector("#settings").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/settings.html") });
});

document.querySelector("#ultraZip").addEventListener("click", () => {
  sidecarZipInput?.click();
});

sidecarZipInput?.addEventListener("change", importZipFromSidecar);

document.querySelector("#restoreWindows").addEventListener("click", async () => {
  showProgress("Ripristino finestre...", "Cerco le pagine marketplace aperte", 18);
  const platform = await getTargetPlatform();
  await chrome.storage.local.set({ cronoBridgeWindowsClosed: false, targetPlatform: platform.key });
  const tabs = await chrome.tabs.query({ url: platform.query });
  setProgress("Ripristino finestre...", `Ripristino pannelli su ${platform.label}`, 62);
  for (const tab of tabs) {
    try { await chrome.tabs.sendMessage(tab.id, { type: "CRONOBRIDGE_RESTORE_WINDOWS" }); } catch {}
  }
  if (!tabs.length) chrome.tabs.create({ url: platform.newItemUrl });
  setProgress("Finestre ripristinate", platform.label, 100);
  hideProgress(500);
  showMessage(`Finestre CronoBridge ripristinate su ${platform.label}.`);
});

document.querySelector("#scan").addEventListener("click", async () => {
  showProgress("Estrazione pagina...", "Controllo la scheda attuale", 10);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const source = sourceFromUrl(tab?.url || "");
  if (!source) {
    setProgress("Estrazione non disponibile", "Apri una pagina supportata", 100);
    hideProgress(700);
    return showMessage("Apri prima eBay, Vinted, Subito o Facebook Marketplace su una pagina con annunci.", true);
  }
  try {
    setProgress("Estrazione pagina...", `Leggo annunci da ${source.label}`, 42);
    const result = await chrome.tabs.sendMessage(tab.id, { type: "SCAN_MARKETPLACE_PAGE" });
    if (!result?.items?.length) {
      setProgress("Ricarica richiesta", `${source.label} non ha restituito annunci`, 100);
      hideProgress(900);
      await showReloadDialogOnSource(tab.id);
      return showMessage(`${source.label} non ha restituito annunci: ricarica la pagina e riprova.`, true);
    }
    setProgress("Estrazione pagina...", "Salvo gli annunci raccolti", 78);
    const saved = await chrome.storage.local.get(["exportItems"]);
    const merged = mergeItems(saved.exportItems || [], result.items);
    await chrome.storage.local.set({ exportItems: merged });
    setProgress("Estrazione completata", `${result.items.length} annunci aggiunti`, 100);
    hideProgress(550);
    showMessage(`Aggiunti ${result.items.length} annunci da ${source.label}. Totale unico: ${merged.length}.`);
    refresh();
  } catch {
    setProgress("Ricarica richiesta", `${source.label} va aggiornato`, 100);
    hideProgress(900);
    await showReloadDialogOnSource(tab.id);
    showMessage(`Ricarica la pagina ${source.label} e riprova.`, true);
  }
});

document.querySelector("#clearExport").addEventListener("click", async () => {
  if (!confirm("Svuotare tutti gli annunci raccolti?")) return;
  showProgress("Svuoto raccolta...", "Rimuovo annunci raccolti", 45);
  await chrome.storage.local.remove("exportItems");
  setProgress("Raccolta svuotata", "Completato", 100);
  hideProgress(450);
  showMessage("Raccolta svuotata.");
  refresh();
});

document.querySelector("#clearEbay").addEventListener("click", resetEbayListings);

async function resetEbayListings() {
  const saved = await chrome.storage.local.get(["exportItems", "queue", "cursor", "workflowState"]);
  const exportItems = saved.exportItems || [];
  const queue = saved.queue || [];
  const cleanExportItems = exportItems.filter(item => !isEbayStoredItem(item));
  const cleanQueue = queue.filter(item => !isEbayStoredItem(item));
  const removedFromCollection = exportItems.length - cleanExportItems.length;
  const removedFromQueue = queue.length - cleanQueue.length;
  if (!removedFromCollection && !removedFromQueue) return showMessage("Non ci sono annunci eBay da resettare.");
  if (!confirm(`Rimuovere ${removedFromCollection} annunci dalla raccolta e ${removedFromQueue} dalla coda eBay? Gli altri marketplace resteranno invariati.`)) return;
  const currentKey = queue[saved.cursor || 0]?.key;
  const preservedCursor = cleanQueue.findIndex(item => item.key && item.key === currentKey);
  const cursor = cleanQueue.length ? (preservedCursor >= 0 ? preservedCursor : Math.min(saved.cursor || 0, cleanQueue.length - 1)) : 0;
  showProgress("Reset eBay...", "Rimuovo gli annunci eBay estratti", 55);
  await chrome.storage.local.set({
    exportItems: cleanExportItems,
    queue: cleanQueue,
    cursor,
    workflowState: cleanQueue.length ? saved.workflowState || "idle" : "idle"
  });
  setProgress("Reset eBay completato", `${removedFromCollection} raccolti e ${removedFromQueue} in coda rimossi`, 100);
  hideProgress(450);
  showMessage(`Reset completato: rimossi ${removedFromCollection} annunci raccolti e ${removedFromQueue} in coda.`);
  refresh();
}

function isEbayStoredItem(item = {}) {
  if (item.sourcePlatform === "ebay") return true;
  return /(?:^|\.)ebay\./i.test(String(item.itemUrl || item.ebayUrl || ""));
}

async function refresh() {
  const { queue = [], cursor = 0, exportItems = [], targetPlatform = "vinted" } = await chrome.storage.local.get(["queue", "cursor", "exportItems", "targetPlatform"]);
  const done = queue.filter(item => item.status === "published").length;
  const platform = PLATFORMS[targetPlatform] || PLATFORMS.vinted;
  const progress = queue.length ? `${done} pubblicati - ${Math.max(queue.length - cursor, 0)} rimanenti su ${platform.label}` : "nessuna coda";
  summary.textContent = `${exportItems.length} annunci raccolti - ${progress}`;
}

async function getTargetPlatform() {
  const { targetPlatform = "vinted" } = await chrome.storage.local.get("targetPlatform");
  const key = PLATFORMS[targetPlatform] ? targetPlatform : "vinted";
  return { key, ...PLATFORMS[key] };
}

function mergeItems(oldItems, newItems) {
  const map = new Map(oldItems.map(item => [item.itemNumber || item.itemId || item.itemUrl, item]));
  for (const item of newItems) {
    const key = item.itemNumber || item.itemId || item.itemUrl;
    map.set(key, { ...(map.get(key) || {}), ...item });
  }
  return [...map.values()];
}

function sourceFromUrl(url) {
  if (/ebay\./i.test(url)) return { key: "ebay", label: "eBay" };
  if (/vinted\./i.test(url)) return { key: "vinted", label: "Vinted" };
  if (/subito\./i.test(url)) return { key: "subito", label: "Subito" };
  if (/facebook\./i.test(url) && /marketplace/i.test(url)) return { key: "facebook", label: "Facebook Marketplace" };
  return null;
}

function showMessage(text, error = false) {
  messageBox.textContent = text;
  messageBox.classList.toggle("error", error);
}

async function showReloadDialogOnSource(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "CRONOBRIDGE_RELOAD_REQUIRED_DIALOG" });
  } catch {
    try { await chrome.tabs.reload(tabId); } catch {}
  }
}

const ZIP_ALIASES = {
  id: ["item number", "item id", "numero oggetto", "id oggetto"],
  title: ["title", "titolo"],
  description: ["description", "descrizione"],
  price: ["start price", "price", "prezzo"],
  condition: ["condition", "condizione"],
  category: ["ebay category 1 name", "category", "categoria"],
  url: ["item url", "listing url", "url"],
  images: ["picture url", "image url", "photo url"]
};

async function importZipFromSidecar(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    showProgress("Ultra Scraping ZIP...", "Analisi cartelle, TXT e fotografie", 8);
    showMessage(`Carico ${file.name}...`);
    const entries = await evaReadZip(file);
    const csvEntry = [...entries.entries()].find(([name]) => /\.csv$/i.test(name));
    if (csvEntry) {
      try {
        await importCatalogZipFromSidecar(entries, csvEntry, file.name);
        return;
      } catch {
        setProgress("Ultra Scraping ZIP...", "CSV non valido: leggo cartelle e TXT", 42);
      }
    }
    const listings = await Promise.all(buildListingsFromFolderZip(entries).map(hydrateFolderZipText));
    if (!listings.length) throw new Error("Non ho trovato cartelle con TXT o immagini.");
    setProgress("Ultra Scraping ZIP...", `${listings.length} annunci trovati: preparo foto`, 62);
    const wantedImages = new Set(listings.flatMap(listing => listing.images));
    const imageEntries = new Map([...entries.entries()].filter(([path]) => wantedImages.has(path) && isZipImage(path)));
    const archiveMap = await evaStoreArchiveImages(imageEntries, `folderzip-${Date.now()}`);
    const queue = listings.map((listing, index) => folderZipListingToQueueItem(listing, archiveMap, index));
    const exportItems = listings.map((listing, index) => ({
      itemNumber: `zip-${index + 1}`,
      title: listing.title,
      description: listing.description,
      startPrice: listing.price,
      condition: "",
      category: "",
      itemUrl: "",
      pictureUrls: [],
      archiveImageKeys: listing.images.map(path => archiveMap.get(path)).filter(Boolean).slice(0, 20),
      exportStatus: "complete",
      exportError: ""
    }));
    await finishSidecarZipImport(queue, exportItems, file.name, "cronoBridgeFolderZipImportedAt");
  } catch (error) {
    showMessage(`Errore import ZIP: ${error.message || error}`, true);
    setProgress("Errore import ZIP", error.message || String(error), 100);
    hideProgress(900);
  } finally {
    event.target.value = "";
  }
}

async function importCatalogZipFromSidecar(entries, csvEntry, fileName) {
  setProgress("Import ZIP...", "CSV trovato: preparo la coda", 35);
  const csvText = await csvEntry[1].text();
  const archiveMap = await evaStoreArchiveImages(entries, `zip-${Date.now()}`);
  const rows = parseCSV(csvText);
  if (rows.length < 2) throw new Error("Il CSV non contiene righe dati.");
  const headerIndex = rows.findIndex(row => {
    const cells = row.map(normalizeHeader);
    return cells.some(cell => ZIP_ALIASES.id.includes(cell)) && cells.some(cell => ZIP_ALIASES.title.includes(cell));
  });
  if (headerIndex < 0) throw new Error("Nel CSV non trovo le colonne Item number e Title.");
  const headers = rows[headerIndex].map(normalizeHeader);
  const queue = rows.slice(headerIndex + 1)
    .filter(row => row.some(cell => String(cell).trim()))
    .map((row, index) => normalizeQueueListing(headers, row, index, archiveMap))
    .filter(item => item.title || item.itemId || item.ebayUrl);
  if (!queue.length) throw new Error("Non riconosco annunci validi nel CSV.");
  const exportItems = queue.map((item, index) => ({
    itemNumber: item.itemId || `zip-${index + 1}`,
    title: item.title,
    description: item.description,
    startPrice: item.originalPrice || item.price,
    condition: item.sourceCondition || "",
    category: item.sourceCategory || "",
    itemUrl: item.ebayUrl || "",
    pictureUrls: item.imageUrls || [],
    archiveImageKeys: item.archiveImageKeys || [],
    exportStatus: "complete",
    exportError: ""
  }));
  await finishSidecarZipImport(queue, exportItems, fileName, "cronoBridgeZipImportedAt");
}

async function finishSidecarZipImport(queue, exportItems, fileName, stampKey) {
  setProgress("Finalizzo import ZIP...", `${queue.length} annunci pronti`, 88);
  await chrome.storage.local.set({
    queue,
    cursor: 0,
    workflowState: "idle",
    exportItems,
    cronoBridgePendingZipImport: false,
    cronoBridgeLastZipName: fileName,
    [stampKey]: Date.now()
  });
  await refresh();
  showMessage(`Ultra Scraping completato: ${queue.length} annunci pronti. Apro la dashboard...`);
  setProgress("Ultra Scraping completato", `${queue.length} annunci pronti`, 100);
  hideProgress(650);
  setTimeout(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
  }, 700);
}

function showProgress(title, text = "", percent = 0) {
  const overlay = document.querySelector("#progressOverlay");
  if (!overlay) return;
  overlay.classList.add("is-visible");
  overlay.setAttribute("aria-hidden", "false");
  setProgress(title, text, percent);
}

function setProgress(title, text = "", percent = 0) {
  const value = Math.max(0, Math.min(100, Number(percent) || 0));
  const titleNode = document.querySelector("#progressTitle");
  const textNode = document.querySelector("#progressText");
  const fillNode = document.querySelector("#progressFill");
  const percentNode = document.querySelector("#progressPercent");
  if (titleNode) titleNode.textContent = title;
  if (textNode) textNode.textContent = text;
  if (fillNode) fillNode.style.width = `${value}%`;
  if (percentNode) percentNode.textContent = `${Math.round(value)}%`;
}

function hideProgress(delay = 450) {
  const overlay = document.querySelector("#progressOverlay");
  if (!overlay) return;
  setTimeout(() => {
    overlay.classList.remove("is-visible");
    overlay.setAttribute("aria-hidden", "true");
  }, delay);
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
  const originalPrice = normalizeQueuePrice(listing.price);
  const calibratedPrice = calibrateQueueVintedPrice(originalPrice);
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
  item.categoryPath = normalizeCategoryPath(listing.params?.categoryFinal).length ? normalizeCategoryPath(listing.params.categoryFinal) : (typeof evaSuggestCategory === "function" ? evaSuggestCategory(item, "Varie") : ["Varie"]);
  item.vintedCondition = listing.params?.condition || (typeof evaMapCondition === "function" ? evaMapCondition(item.sourceCondition) : "Buone");
  return item;
}

function normalizeQueueListing(headers, row, index, archiveMap = new Map()) {
  const record = Object.fromEntries(headers.map((header, i) => [header, String(row[i] ?? "").trim()]));
  const read = field => {
    for (const alias of ZIP_ALIASES[field]) {
      const key = headers.find(header => header === alias || header.includes(alias));
      if (key && record[key]) return record[key];
    }
    return "";
  };
  const itemId = read("id").replace(/\.0$/, "").match(/\d{8,}/)?.[0] || "";
  const ebayUrl = read("url") || (itemId ? `https://www.ebay.it/itm/${itemId}` : "");
  const imageUrls = urls(read("images"));
  const archivePaths = readArchiveImageFiles(record, headers);
  const originalPrice = normalizeQueuePrice(read("price"));
  const calibratedPrice = calibrateQueueVintedPrice(originalPrice);
  const item = {
    key: `zipcsv-${Date.now()}-${index}`,
    itemId,
    ebayUrl,
    title: listingTitle(clean(read("title"))),
    description: sentenceCaseDescription(clean(read("description"))),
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
  item.categoryPath = typeof evaSuggestCategory === "function" ? evaSuggestCategory(item, "Varie") : ["Varie"];
  item.vintedCondition = typeof evaMapCondition === "function" ? evaMapCondition(item.sourceCondition) : "Buone";
  return item;
}

function readArchiveImageFiles(record, headers) {
  const key = headers.find(header => header === "picture files" || header.includes("picture files") || header.includes("image files") || header.includes("photo files"));
  return key ? String(record[key] || "").split("|").map(value => value.trim()).filter(Boolean) : [];
}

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
  const name = filename.toLowerCase();
  if (/^(info|annuncio|listing|descrizione|description|scheda)\./.test(name)) return 0;
  if (/descrizione|description|annuncio|listing|scheda|info/.test(name)) return 1;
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
  const inline = String(text || "").match(new RegExp(`(?:^|\n)\\s*(?:${names})\\s*[:=\\-]?\\s*(.+)`, "i"));
  if (inline?.[1]) return clean(inline[1]).slice(0, 120);
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length - 1; i++) {
    if (new RegExp(`^\\s*(?:${names})\\s*$`, "i").test(lines[i])) return clean(lines[i + 1]).slice(0, 120);
  }
  return "";
}
function extractTxtPrice(text) {
  const money = findMoneyAmount(text);
  if (money) return price(money);
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/\b(?:prezzo|price|importo|valore|costo|cost|vendita|sale)\b/i.test(line)) {
      const inline = firstUsefulNumber(line);
      if (inline) return price(inline);
      for (let nextIndex = i + 1; nextIndex < Math.min(lines.length, i + 5); nextIndex++) {
        const next = firstUsefulNumber(lines[nextIndex]);
        if (next) return price(next);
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
    const parsed = Number.parseFloat(price(value));
    return Number.isFinite(parsed) && parsed > 0 && parsed < 100000;
  }) || "";
}
function stripTxtMetadata(text) {
  const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const descriptionSection = normalized.match(/(?:^|\n)\s*(?:descrizione|description)\s*[:=\-]\s*\n([\s\S]*)/i);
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
function normalizeCategoryPath(value) {
  const parts = Array.isArray(value) ? value : String(value || "").split(/\s*(?:>|->|\/|\|)\s*/);
  return parts.map(part => clean(part)).filter(Boolean);
}
function parseCSV(text) {
  const d = delimiter(text), rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (q && text[i + 1] === '"') { field += '"'; i++; } else q = !q;
    } else if (c === d && !q) {
      row.push(field); field = "";
    } else if ((c === "\n" || c === "\r") && !q) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}
function delimiter(text) {
  const line = text.split(/\r\n/, 1)[0], options = [",", ";", "\t"];
  return options.sort((a, b) => line.split(b).length - line.split(a).length)[0];
}
function normalizeHeader(value) { return String(value).replace(/^\uFEFF/, "").trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " "); }
function clean(value) { return String(value || "").replace(/<br\s*\/\s*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim(); }
function sentenceCaseOnly(value = "") { const text = clean(value).toLocaleLowerCase("it-IT"); return text.replace(/(\p{L})/u, c => c.toLocaleUpperCase("it-IT")); }
function sentenceCaseDescription(value = "") { const text = String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").map(line => clean(line).toLocaleLowerCase("it-IT")).join("\n").replace(/\n{3,}/g, "\n\n").trim(); return text.replace(/(\p{L})/u, c => c.toLocaleUpperCase("it-IT")); }
function normalizeQueuePrice(value) {
  const parsed = Number.parseFloat(price(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return formatQueuePrice(parsed);
}
function calibrateQueueVintedPrice(value) {
  const parsed = Number.parseFloat(price(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return formatQueuePrice(Math.max(5, Math.round((parsed * 0.90) / 5) * 5));
}
function formatQueuePrice(value) {
  const rounded = Math.round(Number(value) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}
function price(value) {
  let text = String(value || "").replace(/[^\d,.-]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  else if (comma >= 0) text = text.replace(",", ".");
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : "";
}
function urls(value) { return [...new Set(String(value).match(/https:\/\/[^\s|;,"']+/g) || [])].slice(0, 24); }

// Titolo pronto per Vinted: le stesse regole di Duo AI (autopilot-core.js).
function listingTitle(value = "") { return globalThis.CronoBridgeAutopilotCore?.listingTitle(value) || sentenceCaseOnly(value).slice(0, 100); }
