const $ = selector => document.querySelector(selector);
const state = { items: [], running: false, stopped: false };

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

const aliases = {
  id: ["item number", "item id", "numero oggetto", "id oggetto"], title: ["title", "titolo"],
  description: ["description", "descrizione"], price: ["start price", "price", "prezzo"],
  condition: ["condition", "condizione"], category: ["ebay category 1 name", "category", "categoria"],
  url: ["item url", "listing url", "url"], images: ["picture url", "image url", "photo url"]
};

init();
async function init() {
  const saved = await chrome.storage.local.get(["exportItems"]);
  state.items = saved.exportItems || [];
  render();
  if (new URLSearchParams(location.search).get("ultraZip")) highlightUltraZipCard();
}

// CronoBridge 4.2: gli annunci arrivano dalla raccolta multi-marketplace tramite Sidecar.

$("#enrich").addEventListener("click", enrichAll);
$("#stop").addEventListener("click", () => { state.stopped = true; });
$("#reset").addEventListener("click", async () => {
  if (!confirm("Eliminare tutti gli annunci raccolti")) return;
  showProgress("Pulizia raccolta...", "Rimuovo gli annunci esportati", 45);
  state.items = [];
  await chrome.storage.local.remove("exportItems");
  setProgress("Raccolta azzerata", "Pulizia completata", 100);
  hideProgress(450);
  render("Dati azzerati.");
});
$("#resetEbay").addEventListener("click", resetEbayListings);
$("#downloadZip").addEventListener("click", async () => {
  markZipClicked();
  try {
    await downloadZip();
  } catch (error) {
    const message = error?.message || String(error);
    $("#zipStatus").textContent = `Errore durante il download ZIP: ${message}`;
  }
});
  $("#downloadPhotosOnly").addEventListener("click", downloadPhotosOnly);
$("#openDashboard").addEventListener("click", () => { markZipClicked(); downloadZipAndOpenDashboard(); });
$("#folderZip").addEventListener("change", importFolderZip);
$("#openFolderZipDashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
});

function highlightUltraZipCard() {
  const card = $("#folderZipCard");
  const input = $("#folderZip");
  card?.classList.add("attentionImport");
  input?.closest(".fileButton")?.classList.add("attentionPulse");
  card?.scrollIntoView({ block: "center", behavior: "smooth" });
  $("#folderZipStatus").textContent = "Carica qui lo ZIP: partira lo stesso Ultra Scraping con caricamento fullscreen.";
}

async function resetEbayListings() {
  const saved = await chrome.storage.local.get(["queue", "cursor", "workflowState"]);
  const queue = saved.queue || [];
  const cleanItems = state.items.filter(item => !isEbayListing(item));
  const cleanQueue = queue.filter(item => !isEbayListing(item));
  const removedFromCollection = state.items.length - cleanItems.length;
  const removedFromQueue = queue.length - cleanQueue.length;
  if (!removedFromCollection && !removedFromQueue) return render("Non ci sono annunci eBay da resettare.");
  if (!confirm(`Rimuovere ${removedFromCollection} annunci dalla raccolta e ${removedFromQueue} dalla coda eBay? Gli altri marketplace resteranno invariati.`)) return;
  const currentKey = queue[saved.cursor || 0]?.key;
  const preservedCursor = cleanQueue.findIndex(item => item.key && item.key === currentKey);
  const cursor = cleanQueue.length ? (preservedCursor >= 0 ? preservedCursor : Math.min(saved.cursor || 0, cleanQueue.length - 1)) : 0;
  showProgress("Reset eBay...", "Rimuovo gli annunci eBay estratti", 55);
  state.items = cleanItems;
  await chrome.storage.local.set({
    exportItems: state.items,
    queue: cleanQueue,
    cursor,
    workflowState: cleanQueue.length ? saved.workflowState || "idle" : "idle"
  });
  setProgress("Reset eBay completato", `${removedFromCollection} raccolti e ${removedFromQueue} in coda rimossi`, 100);
  hideProgress(450);
  render(`Reset eBay completato: rimossi ${removedFromCollection} annunci raccolti e ${removedFromQueue} in coda.`);
}

async function enrichAll() {
  if (state.running) return;
  // Questo tasto e anche una rigenerazione: un annuncio eBay puo risultare
  // "completo" ma avere foto/card salvate da una versione precedente. Non lo
  // lasciamo disabilitato in quel caso e non fingiamo che non ci sia nulla da
  // fare.
  const targets = state.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => canRunInformationEngine(item))
    .map(({ index }) => index);
  if (!targets.length) {
    render("Non ci sono annunci da analizzare. Prima raccogli almeno un annuncio eBay.");
    return;
  }
  state.running = true; state.stopped = false; sessionStorage.removeItem("cronoBridgeZipClicked"); render("Ottengo le informazioni dagli annunci singoli...");
  const total = targets.length;
  let processed = 0;
  let failed = 0;
  let targetCursor = 0;
  showProgress("Ottieni informazioni 2.0...", `0/${total} annunci da analizzare`, 0);
  const workers = Array.from({ length: 3 }, async () => {
    while (!state.stopped) {
      const index = targets[targetCursor++];
      if (index == null) break;
      state.items[index].exportStatus = "working"; render();
      setProgress("Ottieni informazioni 2.0...", `${processed}/${total} annunci elaborati`, total ? processed / total * 100 : 0);
      try {
        const result = await chrome.runtime.sendMessage({ type: "EXTRACT_LISTING", item: state.items[index] });
        if (!result?.ok || !result.item) throw new Error(result?.error || "L'estensione non ha ricevuto i dati dell'annuncio.");
        state.items[index] = result.item;
      } catch (error) {
        failed++;
        state.items[index].exportStatus = "error";
        state.items[index].exportError = error.message || String(error);
      }
      processed++;
      await save(); render();
      setProgress("Ottieni informazioni 2.0...", `${processed}/${total} annunci elaborati`, total ? processed / total * 100 : 100);
    }
  });
  await Promise.all(workers);
  state.running = false;
  const completedText = failed
    ? `${processed - failed}/${total} completati, ${failed} da riprovare.`
    : `${processed}/${total} annunci elaborati e verificati.`;
  setProgress(state.stopped ? "Estrazione fermata" : "Informazioni aggiornate", state.stopped ? "Puoi riprenderla quando vuoi." : completedText, 100);
  hideProgress();
  render(state.stopped ? "Estrazione fermata: puoi riprenderla." : failed ? `Completata con ${failed} errori: ripremi Ottieni informazioni per rieseguire gli annunci eBay.` : "Informazioni 2.0 completate.");
}

async function importFolderZip(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const status = $("#folderZipStatus");
  try {
    if (status) status.textContent = "Ultra Scraping ZIP in corso...";
    showProgress("Ultra Scraping ZIP...", "Analisi cartelle, TXT e fotografie", 8);
    const entries = await evaReadZip(file);
    const csvEntry = [...entries.entries()].find(([name]) => /\.csv$/i.test(name));
    if (csvEntry) {
      try {
        await importCatalogZipEntries(entries, csvEntry, file.name);
        return;
      } catch (csvError) {
        if (status) status.textContent = "CSV non valido: passo a Ultra Scraping cartelle...";
        setProgress("Ultra Scraping ZIP...", "CSV non valido: leggo cartelle e TXT", 42);
      }
    }
    const listings = await Promise.all(buildListingsFromFolderZip(entries).map(hydrateFolderZipText));
    if (!listings.length) throw new Error("Non ho trovato cartelle con TXT o immagini.");
    const wantedImages = new Set(listings.flatMap(listing => listing.images));
    const imageEntries = new Map([...entries.entries()].filter(([path]) => wantedImages.has(path) && isZipImage(path)));
    const archiveMap = await evaStoreArchiveImages(imageEntries, `folderzip-${Date.now()}`);
    const queue = listings.map((listing, index) => folderZipListingToQueueItem(listing, archiveMap, index));
    state.items = listings.map((listing, index) => ({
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
    await chrome.storage.local.set({
      queue,
      cursor: 0,
      workflowState: "idle",
      exportItems: state.items,
      cronoBridgePendingZipImport: false,
      cronoBridgeLastZipName: file.name,
      cronoBridgeFolderZipImportedAt: Date.now()
    });
    render(`Ultra Scraping completato: ${queue.length} annunci dallo ZIP. Apro la dashboard...`);
    if (status) status.textContent = `Ultra Scraping completato: ${queue.length} annunci pronti. Apro la dashboard.`;
    setProgress("Ultra Scraping completato", `${queue.length} annunci pronti`, 100);
    hideProgress(650);
    setTimeout(() => {
      chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
    }, 700);
  } catch (error) {
    if (status) status.textContent = `Errore import ZIP: ${error.message || error}`;
    setProgress("Errore import ZIP", error.message || String(error), 100);
    hideProgress(900);
  } finally {
    event.target.value = "";
  }
}

async function importCatalogZipEntries(entries, csvEntry, fileName) {
  const status = $("#folderZipStatus");
  if (status) status.textContent = "CSV trovato nello ZIP: importo catalogo e fotografie...";
  setProgress("Import ZIP...", "CSV trovato: preparo la coda", 35);
  const csvText = await csvEntry[1].text();
  const archiveMap = await evaStoreArchiveImages(entries, `zip-${Date.now()}`);
  const rows = parseCSV(csvText);
  if (rows.length < 2) throw new Error("Il CSV non contiene righe dati.");
  const headerIndex = rows.findIndex(row => {
    const cells = row.map(normalizeHeader);
    return cells.some(cell => aliases.id.includes(cell)) && cells.some(cell => aliases.title.includes(cell));
  });
  if (headerIndex < 0) throw new Error("Nel CSV non trovo le colonne Item number e Title.");
  const headers = rows[headerIndex].map(normalizeHeader);
  const queue = rows.slice(headerIndex + 1)
    .filter(row => row.some(cell => String(cell).trim()))
    .map((row, index) => normalizeQueueListing(headers, row, index, archiveMap))
    .filter(item => item.title || item.itemId || item.ebayUrl);
  if (!queue.length) throw new Error("Non riconosco annunci validi nel CSV.");
  state.items = queue.map((item, index) => ({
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
  await chrome.storage.local.set({
    queue,
    cursor: 0,
    workflowState: "idle",
    exportItems: state.items,
    cronoBridgePendingZipImport: false,
    cronoBridgeLastZipName: fileName,
    cronoBridgeZipImportedAt: Date.now()
  });
  render(`Importati ${queue.length} annunci dal CSV nello ZIP. Apro la dashboard...`);
  if (status) status.textContent = `ZIP caricato: ${queue.length} annunci dal CSV pronti. Apro la dashboard.`;
  setProgress("ZIP importato", `${queue.length} annunci pronti`, 100);
  hideProgress(650);
  setTimeout(() => {
    chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
  }, 700);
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
    for (const alias of aliases[field]) {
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

function findNext(start) { for (let i=start;i<state.items.length;i++) if (state.items[i].exportStatus !== "working" && needsEnrichment(state.items[i])) return i; return -1; }
function needsEnrichment(item = {}) {
  if (item.exportStatus !== "complete") return true;
  // Gli annunci estratti con una versione precedente vengono passati una sola
  // volta nel motore 2.0: cosi galleria, titolo e dettagli non restano quelli
  // parziali gia salvati prima dell'aggiornamento.
  return isEbayListing(item) && (
    item.informationEngine !== "2.0"
    || isEbayPlaceholderDescription(item.description)
  );
}
function canRunInformationEngine(item = {}) {
  // Per eBay il comando e volutamente ripetibile: serve a correggere gallerie
  // e dettagli errati senza obbligare l'utente a resettare tutta la raccolta.
  return isEbayListing(item) || needsEnrichment(item);
}
function isEbayListing(item = {}) { return item.sourcePlatform === "ebay" || /(?:^|\.)ebay\./i.test(String(item.itemUrl || item.ebayUrl || "")); }
function isEbayPlaceholderDescription(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("it-IT");
  return /^(?:le\s+)?migliori offerte\b|^the best deals\b|^best offers\b|^great deals\b|^scopri (?:le )?migliori offerte\b|^find (?:great|the best) deals\b|^shop (?:with confidence|for deals)\b/.test(text)
    || /^some sellers use ads to promote unique inventory\b|^alcuni venditori usano gli annunci per promuovere/i.test(text)
    || /turn off your ad blocker so you don'?t miss a thing|disattiva il blocco (?:degli )?annunci per non perderti nulla/i.test(text)
    || /\b(?:le\s+)?migliori offerte per .{0,140}\b(?:su )?ebay\b/.test(text)
    || /\bthe best deals for .{0,140}\bon ebay\b/.test(text);
}

function render(message) {
  const complete=state.items.filter(i=>i.exportStatus==="complete").length, errors=state.items.filter(i=>i.exportStatus==="error").length;
  $("#counter").textContent=`${complete} / ${state.items.length}`;
  $("#status").textContent=message || `${complete} completi - ${errors} errori - ${state.items.length-complete-errors} in attesa`;
  $("#bar").style.width=`${state.items.length ? complete/state.items.length*100 : 0}%`;
  $("#enrich").disabled=state.running || !state.items.some(canRunInformationEngine);
  $("#stop").disabled=!state.running;
  $("#downloadZip").disabled=!state.items.length || state.running;
  $("#downloadPhotosOnly").disabled=!state.items.length || state.running;
  $("#list").innerHTML=state.items.slice(0,500).map((item,index)=>`<div class="listItem"><span>${index+1}</span><div><strong>${escapeHtml(item.title||item.itemNumber)}</strong><br><span class="muted">${(item.pictureUrls?.length||item.archiveImageKeys?.length||0)} foto - ${escapeHtml(item.category||"categoria da recuperare")}</span></div><span class="badge ${item.exportStatus}">${label(item.exportStatus)}</span></div>`).join("");
  updateGuideFocus();
}

function updateGuideFocus() {
  const extractCard = $("#extractCard");
  const zipCard = $("#zipCard");
  if (!extractCard || !zipCard) return;
  const anyItems = state.items.length > 0;
  const allComplete = anyItems && state.items.every(item => !needsEnrichment(item));
  const zipClicked = sessionStorage.getItem("cronoBridgeZipClicked") === "1";
  extractCard.classList.toggle("guideFocus", !allComplete);
  extractCard.classList.toggle("guideFocusExtract", !allComplete);
  zipCard.classList.toggle("guideFocus", allComplete && !zipClicked);
  zipCard.classList.toggle("guideFocusZip", allComplete && !zipClicked);
  const zipHelp = $("#zipHelp");
  if (zipHelp) zipHelp.textContent = allComplete && !zipClicked
    ? "Estrazione finita. Ora scarica lo ZIP: ti consiglio il tasto \"Scarica ZIP e vai alla dashboard\", cosi scegli Vinted, Subito o Facebook Marketplace."
    : "Quando l'estrazione e finita, scarica lo ZIP. Consigliato: usa \"Scarica ZIP e vai alla dashboard\", cosi scegli Vinted, Subito o Facebook Marketplace.";
}

function markZipClicked() {
  sessionStorage.setItem("cronoBridgeZipClicked", "1");
  updateGuideFocus();
}

function fromRow(headers,row) {
  const record=Object.fromEntries(headers.map((h,i)=>[h,String(row[i] ?? "").trim()]));
  const read=field=>{for(const alias of aliases[field]){const key=headers.find(h=>h===alias||h.includes(alias));if(key&&record[key])return record[key];}return"";};
  const itemNumber=read("id").replace(/\.0$/,"").match(/\d{8,15}/)?.[0]||"";
  return {itemNumber,title:listingTitle(clean(read("title"))),description:sentenceCaseDescription(clean(read("description"))),startPrice:price(read("price")),condition:read("condition"),category:read("category"),itemUrl:read("url")||(itemNumber ? `https://www.ebay.it/itm/${itemNumber}`:""),pictureUrls:urls(read("images")),exportStatus:"pending",exportError:""};
}

async function downloadPhotosOnly() {
  const button = $("#downloadPhotosOnly");
  if (!button || state.running || !state.items.length) return;
  button.disabled = true;
  state.running = true;
  const entries = [];
  const usedFolders = new Map();
  let done = 0;
  let total = 0;
  $("#zipStatus").textContent = "Apro ogni annuncio e cerco tutte le fotografie...";
  showProgress("Scrape Solo Foto", `0/${state.items.length} annunci analizzati`, 0);
  try {
  // Le card della pagina eBay contengono spesso una sola miniatura. Prima di
  // creare lo ZIP apriamo quindi ogni annuncio e usiamo la galleria completa.
  for (const [itemIndex, item] of state.items.entries()) {
  if (isEbayListing(item) && (item.itemUrl || item.ebayUrl)) {
  const result = await chrome.runtime.sendMessage({
  type: "DISCOVER_EBAY_IMAGES",
  url: item.itemUrl || item.ebayUrl
  });
  if (result?.ok && Array.isArray(result.urls) && result.urls.length) {
  item.pictureUrls = [...new Set(result.urls)].slice(0, 24);
  if (result.title) item.title = result.title;
  }
  }
  total += (item.pictureUrls || []).slice(0, 24).length;
  setProgress("Scrape Solo Foto", `${itemIndex + 1}/${state.items.length} annunci analizzati`, (itemIndex + 1) / state.items.length * 35);
  }
  await save();
  $("#zipStatus").textContent = `Preparazione di ${total} fotografie...`;
  for (const [itemIndex, item] of state.items.entries()) {
  const folder = listingFolderName(item, usedFolders, itemIndex);
  const titleBase = safeName(item.title || item.itemNumber || `articolo-${itemIndex + 1}`);
  const pictureUrls = (item.pictureUrls || []).slice(0, 24);
      for (let index = 0; index < pictureUrls.length; index++) {
        const url = pictureUrls[index];
        try {
          const response = await fetch(url, { credentials: "omit" });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const blob = await response.blob();
          if (!blob.type.startsWith("image/")) throw new Error("Formato non immagine");
          const path = `foto/${folder}/${titleBase}-${index + 1}.${imageExtension(blob.type, url)}`;
          entries.push(await zipPrepareEntry(path, blob));
        } catch {
          // Continua con le foto successive se una risorsa non risponde.
        }
        done++;
        $("#zipStatus").textContent = `Foto scaricate: ${done}/${total}`;
        setProgress("Scrape Solo Foto", `${done}/${total} fotografie scaricate`, total ? done / total * 88 : 88);
      }
    }
    setProgress("Creazione ZIP...", "Compressione delle sole fotografie", 92);
    const zip = zipCreateBlob(entries);
    const filename = `cronobridge-4-2-solo-foto-${new Date().toISOString().slice(0, 10)}.zip`;
    await triggerDownload(zip, filename);
    setProgress("ZIP foto scaricato", "Pacchetto pronto nella cartella Download", 100);
    $("#zipStatus").textContent = `ZIP foto scaricato: ${done} fotografie. Nessun file TXT aggiunto.`;
    hideProgress(650);
    return { filename, photos: done };
  } catch (error) {
    setProgress("Errore", error.message || String(error), 100);
    $("#zipStatus").textContent = `Errore durante lo scrape foto: ${error.message || error}`;
    hideProgress(900);
    throw error;
  } finally {
    state.running = false;
    button.disabled = false;
  }
}

async function downloadZip() {
  const button=$("#downloadZip"); button.disabled=true;
  const entries=[], packaged=[];
  const usedFolders=new Map();
  let done=0, total=state.items.reduce((sum,item)=>sum+(item.pictureUrls||[]).slice(0,24).length,0);
  $("#zipStatus").textContent=`Preparazione di ${total} fotografie...`;
  showProgress("Download fotografie...", `0/${total} fotografie scaricate`, 0);
  for (const item of state.items) {
    const paths=[];
    const folder=listingFolderName(item, usedFolders, packaged.length);
    const pictureUrls=(item.pictureUrls||[]).slice(0,24);
    entries.push(await zipPrepareEntry(`foto/${folder}/info-annuncio.txt`, listingInfoBlob(item)));
    for (let index=0;index<pictureUrls.length;index++) {
      const url=pictureUrls[index];
      try {
        const response=await fetch(url,{credentials:"omit"});
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const blob=await response.blob();
        if(!blob.type.startsWith("image/"))throw new Error("Formato non immagine");
        const path=`foto/${folder}/${String(index+1).padStart(2,"0")}.${imageExtension(blob.type,url)}`;
        entries.push(await zipPrepareEntry(path,blob)); paths.push(path);
      } catch { /* mantiene il pacchetto utilizzabile anche se una foto non risponde */ }
      done++; $("#zipStatus").textContent=`Foto scaricate: ${done}/${total}`;
      setProgress("Download fotografie...", `${done}/${total} fotografie scaricate`, total ? done / total * 82 : 82);
    }
    packaged.push({...item,pictureUrls,pictureFiles:paths});
  }
  const csvBlob=new Blob([buildCSV(packaged,true)],{type:"text/csv;charset=utf-8"});
  entries.unshift(await zipPrepareEntry("cronobridge-4-2-catalogo.csv",csvBlob));
  $("#zipStatus").textContent="Creazione ZIP...";
  setProgress("Creazione ZIP...", "Compressione del pacchetto in corso", 92);
  const zip=zipCreateBlob(entries);
  const filename = `cronobridge-4-2-raccolta-${new Date().toISOString().slice(0,10)}.zip`;
  await triggerDownload(zip, filename);
  setProgress("ZIP scaricato", "Pacchetto pronto nella cartella Download", 100);
  hideProgress(650);
  const photoCount=packaged.reduce((sum,item)=>sum+(item.pictureFiles||[]).length,0);
  $("#zipStatus").textContent=`ZIP scaricato: ${packaged.length} annunci, ${photoCount} fotografie e schede TXT.`;
  button.disabled=false;
  return { filename, items: packaged.length, photos: photoCount };
}

async function downloadZipAndOpenDashboard() {
  if (state.running) return;
  const goButton = $("#openDashboard");
  goButton.disabled = true;
  const oldText = goButton.textContent;
  goButton.textContent = "Scarico ZIP...";
  try {
    const result = await downloadZip();
    await chrome.storage.local.set({
      cronoBridgePendingZipImport: true,
      cronoBridgeLastZipName: result.filename || "cronobridge-4-2-raccolta.zip",
      cronoBridgeZipDownloadedAt: Date.now()
    });
    $("#zipStatus").textContent = "ZIP scaricato. Apro la dashboard: carica qui il file appena scaricato.";
    setTimeout(() => {
      chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html?importZip=1") });
    }, 700);
  } catch (error) {
    setProgress("Errore", error.message || String(error), 100);
    hideProgress(900);
    $("#zipStatus").textContent = `Errore durante ZIP/dashboard: ${error.message || error}`;
  } finally {
    setTimeout(() => { goButton.disabled = false; goButton.textContent = oldText; }, 1200);
  }
}

function buildCSV(items,includeFiles=false) {
  const headers=["Item number","Title","Description","Start price","Condition","eBay category 1 name","Item URL","Picture URL"];
  if(includeFiles)headers.push("Picture Files");
  const rows=items.map(i=>{const row=[i.itemNumber,i.title,i.description,i.startPrice,i.condition,i.category,i.itemUrl,(i.pictureUrls||[]).join("|")];if(includeFiles)row.push((i.pictureFiles||[]).join("|"));return row;});
  return "\uFEFF"+[headers,...rows].map(row=>row.map(csvCell).join(",")).join("\r\n");
}

function listingFolderName(item, usedFolders, index){
  const base=safeName(item.title||item.itemNumber||`articolo-${index+1}`);
  const count=(usedFolders.get(base)||0)+1;
  usedFolders.set(base,count);
  return count === 1 ? base : `${base}_${count}`;
}
function listingInfoBlob(item){
  const text=[
    "TITOLO",
    item.title||"",
    "",
    "PREZZO",
    item.startPrice ? `${item.startPrice} EUR` : "",
    "",
    "DESCRIZIONE",
    item.description||""
  ].join("\n");
  return new Blob([text],{type:"text/plain;charset=utf-8"});
}
function safeName(value){return String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9._ -]+/gi," ").replace(/\s+/g," ").trim().replace(/[ .]+$/g,"").slice(0,90)||"articolo";}
function imageExtension(type,url){if(type.includes("png"))return"png";if(type.includes("webp"))return"webp";if(type.includes("gif"))return"gif";return /\.png(?:\?|$)/i.test(url) ? "png" : /\.webp(?:\?|$)/i.test(url) ? "webp" : "jpg";}
async function triggerDownload(blob, filename) {
  if (!(blob instanceof Blob) || !blob.size) throw new Error("Il pacchetto ZIP è vuoto.");
  const url = URL.createObjectURL(blob);
  try {
    const downloadId = await new Promise((resolve, reject) => {
      chrome.downloads.download({ url, filename, saveAs: false }, id => {
        const runtimeError = chrome.runtime.lastError;
        if (runtimeError) {
          reject(new Error(runtimeError.message || "Chrome non ha avviato il download."));
          return;
        }
        if (id == null) {
          reject(new Error("Chrome non ha restituito un ID di download."));
          return;
        }
        resolve(id);
      });
    });
    return downloadId;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}

function normalizeZipPath(path) { return String(path || "").replace(/\\/g, "/").replace(/^\/+/, ""); }
function isZipImage(path) { return /\.(?:jpe?g|png|webp|gif)$/i.test(path); }
function isZipText(path) { return /\.(?:txt|md|text)$/i.test(path); }
function isUsefulZipFile(path) {
  return Boolean(path && !path.endsWith("/") && !path.startsWith("__MACOSX/") && !/(^|\/)\.(?:DS_Store|_.*|Thumbs\.db)$/i.test(path));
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
  return String(path).split("/").at(-1).replace(/\.(?:jpe?g|png|webp|gif)$/i, "");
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
    if (/^\s*(?:titolo|title|oggetto|nome|prezzo|price|importo|valore|sku|id|categoria|category|condizione|condition)\s*[:=\-]/i.test(line)) {
      while (lines[i + 1] != null && !String(lines[i + 1]).trim()) i++;
      if (/^\s*(?:titolo|title|oggetto|nome|prezzo|price|importo|valore|sku|id|categoria|category|condizione|condition)\s*$/i.test(line) && lines[i + 1]) i++;
      continue;
    }
    if (/^\s*(?:descrizione|description)\s*[:=\-]\s*$/i.test(line)) continue;
    kept.push(line);
  }
  return kept.join("\n").replace(/^\s*(?:descrizione|description)\s*[:=\-]\s*/i, "").trim();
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
function normalizeCategoryPath(value) {
  const parts = Array.isArray(value) ? value : String(value || "").split(/\s*(?:>|->|\/|\|)\s*/);
  return parts.map(part => clean(part)).filter(Boolean);
}

function normalizeQueuePrice(value) {
  const parsed = Number.parseFloat(price(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return formatQueuePrice(parsed);
}
function calibrateQueueVintedPrice(value) {
  const parsed = Number.parseFloat(price(value));
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return formatQueuePrice(Math.max(5, Math.round((parsed * 1.10) / 5) * 5));
}
function formatQueuePrice(value) {
  const rounded = Math.round(Number(value) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

async function save(){await chrome.storage.local.set({exportItems:state.items});}
function mergeItems(oldItems,newItems){const map=new Map(oldItems.map(i=>[i.itemNumber,i]));for(const item of newItems)map.set(item.itemNumber,{...(map.get(item.itemNumber)||{}),...item});return[...map.values()];}
function parseCSV(text){const d=delimiter(text),rows=[];let row=[],field="",q=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(q&&text[i+1]==='"'){field+='"';i++;}else q=!q;}else if(c===d&&!q){row.push(field);field="";}else if((c==='\n'||c==='\r')&&!q){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field="";}else field+=c;}if(field||row.length){row.push(field);rows.push(row);}return rows;}
function delimiter(text){const line=text.split(/\r\n/,1)[0],options=[",",";","\t"];return options.sort((a,b)=>line.split(b).length-line.split(a).length)[0];}
function normalizeHeader(v){return String(v).replace(/^\uFEFF/,"").trim().toLowerCase().replace(/[_-]+/g," ").replace(/\s+/g," ");}
function clean(v){return String(v).replace(/<br\s*\/\s*>/gi,"\n").replace(/<[^>]+>/g," ").replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/\s+/g," ").trim();}
function sentenceCaseOnly(value=""){const text=clean(value).toLocaleLowerCase("it-IT");return text.replace(/(\p{L})/u,c=>c.toLocaleUpperCase("it-IT"));}
function sentenceCaseDescription(value=""){const text=String(value||"").replace(/\r\n/g,"\n").replace(/\r/g,"\n").split("\n").map(line=>clean(line).toLocaleLowerCase("it-IT")).join("\n").replace(/\n{3,}/g,"\n\n").trim();return text.replace(/(\p{L})/u,c=>c.toLocaleUpperCase("it-IT"));}
function price(v){
  let text = String(v || "").replace(/[^\d,.-]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  else if (comma >= 0) text = text.replace(",", ".");
  const parsed = Number.parseFloat(text);
  return Number.isFinite(parsed) && parsed > 0 ? String(parsed) : "";
}
function urls(v){return[...new Set(String(v).match(/https:\/\/[^\s|;,"']+/g)||[])].slice(0,24);}
function csvCell(v){const s=String(v||"");return /[",\r\n]/.test(s) ? `"${s.replaceAll('"','""')}"` : s;}
function escapeHtml(v){const d=document.createElement("div");d.textContent=v||"";return d.innerHTML;}
function label(s){return({pending:"In attesa",working:"In corso",complete:"Completo",error:"Errore"})[s]||"In attesa";}

// Titolo pronto per Vinted: le stesse regole di Duo AI (autopilot-core.js).
function listingTitle(value = "") { return globalThis.CronoBridgeAutopilotCore?.listingTitle(value) || sentenceCaseOnly(value).slice(0, 100); }
