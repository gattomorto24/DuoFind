// CronoBridge (strumento di DuoFind): parte del service worker.
// Importato come modulo da extension/background.js; ascolta solo i propri
// messaggi (in MAIUSCOLO) e ignora gli altri.
// Modifiche rispetto a CronoBridge 4.2 originale:
//  - il clic sull'icona apre il popup di DuoFind (niente pannello laterale
//    forzato: il pannello si apre da DuoFind › Pubblica su Vinted);
//  - nessun invio di dati a servizi esterni (Supabase rimosso);
//  - la descrizione eBay si chiede senza simulare la pagina di provenienza;
//  - FETCH_IMAGE scarica solo foto dei siti degli annunci.

const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif)(?:\?|$)/i;
const ARCHIVE_DB = "ebay-vinted-archive";
const ARCHIVE_STORE = "images";
const SOURCE_LABELS = { ebay: "eBay", vinted: "Vinted", subito: "Subito", facebook: "Facebook Marketplace" };
const pendingEbayDescriptionFrames = new Map();
const MAX_PARALLEL_EBAY_TABS = 2;
const EBAY_TAB_LOAD_TIMEOUT_MS = 5000;
const EBAY_DOM_MESSAGE_TIMEOUT_MS = 3000;
const EBAY_TAB_CLOSE_SPEEDS = {
  // Lampo limita solo la vita della scheda temporanea. Il motore dati 2.0 non
  // deve annullare l'unica richiesta HTML completa a meta strada, altrimenti
  // restituisce due miniature o campi della card invece dell'annuncio reale.
  lightning: { maxDurationMs: 1000, loadTimeoutMs: 720, domMessageTimeoutMs: 220, frameProbeWaitMs: 0, closeDelayMs: 0, requestTimeoutMs: 0 },
  fast: { maxDurationMs: 2600, loadTimeoutMs: 1900, domMessageTimeoutMs: 650, frameProbeWaitMs: 140, closeDelayMs: 0, requestTimeoutMs: 0 },
  standard: { maxDurationMs: 5600, loadTimeoutMs: EBAY_TAB_LOAD_TIMEOUT_MS, domMessageTimeoutMs: EBAY_DOM_MESSAGE_TIMEOUT_MS, frameProbeWaitMs: 500, closeDelayMs: 100, requestTimeoutMs: 0 },
  careful: { maxDurationMs: 7600, loadTimeoutMs: 6500, domMessageTimeoutMs: 4200, frameProbeWaitMs: 950, closeDelayMs: 380, requestTimeoutMs: 0 }
};
let activeEbayListingTabs = 0;
const ebayListingTabQueue = [];

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "EBAY_DESCRIPTION_FRAME_TEXT") {
    const pending = pendingEbayDescriptionFrames.get(sender.tab?.id);
    const texts = Array.isArray(message.texts) ? message.texts : [message.text];
    if (pending) {
      for (const text of texts) {
        if (text) pending.texts.push(String(text));
      }
    }
    return;
  }
  if (message?.type === "EXTRACT_LISTING") {
    extractListing(message.item).then(sendResponse);
    return true;
  }
  if (message?.type === "REFRESH_EBAY_DESCRIPTION") {
    // Questo percorso usa esclusivamente l'endpoint della descrizione eBay:
    // durante la compilazione Vinted non apre mai una nuova scheda.
    refreshEbayDescription(message.item).then(sendResponse);
    return true;
  }
  if (message?.type === "FETCH_IMAGE") {
    fetchImage(message.url).then(sendResponse);
    return true;
  }
  if (message?.type === "DISCOVER_EBAY_IMAGES") {
    discoverEbayListing(message.url).then(sendResponse);
    return true;
  }
  if (message?.type === "FETCH_ARCHIVE_IMAGE") {
    fetchArchiveImage(message.key).then(sendResponse);
    return true;
  }
  if (message?.type === "OPEN_CRONOBRIDGE_PAGE") {
    // I content script non possono aprire schede: lo fa il service worker,
    // solo per le pagine di CronoBridge.
    const page = String(message.page || "");
    if (!CRONOBRIDGE_PAGES.has(page)) { sendResponse({ ok: false }); return; }
    chrome.tabs.create({ url: chrome.runtime.getURL(`cronobridge/${page}.html`) }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
});

const CRONOBRIDGE_PAGES = new Set(["dashboard", "exporter", "smistatore", "archivio", "settings", "ebay-photo", "sidecar"]);
// Foto che CronoBridge puo scaricare per compilare gli annunci.
const FETCH_IMAGE_HOSTS = /(^|\.)(ebayimg\.com|vinted\.net|fbcdn\.net|fbsbx\.com|subito\.it|sbito\.it)$/i;

async function extractListing(item) {
  const url = item.itemUrl || item.ebayUrl || `https://www.ebay.it/itm/${item.itemNumber || item.itemId}`;
  if (!isEbayUrl(url) || item.sourcePlatform && item.sourcePlatform !== "ebay") return extractGenericListing(item, url);
  const knownItemNumber = item.itemNumber || item.itemId || url.match(/\d{8,15}/)?.[0] || "";
  const tabTiming = await getEbayTabCloseTiming();
  const requestDeadline = tabTiming.requestTimeoutMs ? Date.now() + tabTiming.requestTimeoutMs : 0;
  const withinRequestBudget = request => {
    if (!requestDeadline) return request();
    const remaining = Math.max(0, requestDeadline - Date.now());
    return remaining ? withTimeout(request(), remaining, null) : Promise.resolve(null);
  };
  // Quando eBay lo consente, la descrizione arriva dal suo servizio diretto.
  // La richiesta parte in parallelo alla galleria e non puo rallentare la coda.
  const pagePromise = withinRequestBudget(() => fetchEbayPage(url)).then(
    page => page ? { page } : { error: new Error("Tempo massimo Lampo raggiunto.") },
    error => ({ error })
  );
  const directDescriptionPromise = withinRequestBudget(() => fetchDescription(knownItemNumber, "", url)).then(description => description || "");
  const openedListing = await scrapeEbayListingInOpenedTab(url).catch(() => emptyEbayOpenedListing());
  const directDescription = await directDescriptionPromise;
  try {
    const pageResult = await pagePromise;
    if (pageResult.error) throw pageResult.error;
    const page = pageResult.page;
    const itemNumber = item.itemNumber || item.itemId || page.itemNumber;
    // Le card eBay mostrano spesso il testo promozionale di eBay ("Le migliori
    // offerte…"), non la descrizione del venditore. Se il frame non ha ancora
    // risposto usiamo il suo endpoint solo come secondo tentativo.
    const fetchedDescription = directDescription || await withinRequestBudget(() => fetchDescription(itemNumber, page.html, url)) || "";
    const information = buildEbayInformation2({
      item,
      page,
      openedListing,
      directDescription: fetchedDescription || directDescription
    });
    return {
      ok: true,
      item: {
        ...item,
        itemNumber,
        itemUrl: url,
        title: information.title,
        description: information.description,
        descriptionSource: information.descriptionSource,
        descriptionFetchedAt: information.descriptionFetchedAt,
        startPrice: information.price,
        condition: information.condition,
        category: information.category,
        pictureUrls: information.images,
        informationEngine: "2.0",
        informationQuality: information.quality,
        imageCountFound: information.images.length,
        informationFetchedAt: new Date().toISOString(),
        exportStatus: "complete",
        exportError: ""
      }
    };
  } catch (error) {
    if (directDescription || openedListing.description || item.title || item.description || item.pictureUrls?.length) {
      const sourcePlatform = item.sourcePlatform || detectSourcePlatform(url);
      const information = buildEbayInformation2({
        item,
        openedListing,
        directDescription
      });
      return {
        ok: true,
        item: {
          ...item,
          itemUrl: url,
          title: information.title,
          description: information.description,
          descriptionSource: information.descriptionSource,
          descriptionFetchedAt: information.descriptionFetchedAt,
          startPrice: information.price,
          condition: information.condition,
          category: information.category || cleanText(item.category || SOURCE_LABELS[sourcePlatform] || "Marketplace").slice(0, 200),
          pictureUrls: information.images,
          informationEngine: "2.0",
          informationQuality: information.quality,
          imageCountFound: information.images.length,
          informationFetchedAt: new Date().toISOString(),
          sourcePlatform,
          sourceLabel: SOURCE_LABELS[sourcePlatform] || item.sourceLabel || "Marketplace",
          exportStatus: "complete",
          exportError: ""
        }
      };
    }
    return {
      ok: false,
      error: String(error),
      item: { ...item, itemUrl: url, exportStatus: "error", exportError: String(error) }
    };
  }
}

// Aggiorna la sola descrizione dall'inserzione eBay. E' intenzionalmente
// separata dall'estrazione completa (titolo/foto), che puo richiedere una
// scheda invisibile per leggere la galleria. Qui nessuna scheda viene creata.
async function refreshEbayDescription(item = {}) {
  const url = item.itemUrl || item.ebayUrl || "";
  if (!isEbayUrl(url)) return { ok: false, description: "", source: "" };
  const itemNumber = item.itemNumber || item.itemId || url.match(/\d{8,15}/)?.[0] || "";
  try {
    const description = cleanText(await fetchDescription(itemNumber, "", url)).slice(0, 10000);
    return {
      ok: isUsefulEbayDescription(description),
      description: isUsefulEbayDescription(description) ? description : "",
      source: isUsefulEbayDescription(description) ? "ebay_item" : ""
    };
  } catch {
    return { ok: false, description: "", source: "" };
  }
}

async function extractGenericListing(item, url) {
  try {
    const sourcePlatform = item.sourcePlatform || detectSourcePlatform(url);
    const page = sourcePlatform === "vinted"
      ? await fetchVintedListingPage(url)
      : await fetchGenericMarketplacePage(url);
    const description = page.description || cleanText(item.description);
    const images = page.images.length ? page.images : normalizeImageUrls(item.pictureUrls || []);
    const title = page.title || cleanText(item.title);
    const price = page.price || item.startPrice || item.price;
    return {
      ok: true,
      item: {
        ...item,
        itemUrl: url,
        title: cleanText(title).slice(0, 100),
        description: cleanText(description).slice(0, 10000),
        startPrice: normalizePrice(price),
        condition: cleanText(page.condition || item.condition).slice(0, 100),
        category: cleanText(page.category || item.category || SOURCE_LABELS[sourcePlatform] || "Marketplace").slice(0, 200),
        pictureUrls: keepOnlyListingImages(images),
        vintedPhotoUrls: sourcePlatform === "vinted" ? keepOnlyListingImages(images) : (item.vintedPhotoUrls || []),
        vintedMetadata: sourcePlatform === "vinted" ? (page.metadata || {}) : (item.vintedMetadata || {}),
        sourcePlatform,
        sourceLabel: SOURCE_LABELS[sourcePlatform] || item.sourceLabel || "Marketplace",
        exportStatus: "complete",
        exportError: ""
      }
    };
  } catch (error) {
    return {
      ok: false,
      error: String(error),
      item: { ...item, itemUrl: url, exportStatus: "error", exportError: String(error) }
    };
  }
}

async function discoverEbayListing(url) {
  const knownItemNumber = url.match(/\d{8,15}/)?.[0] || "";
  const tabTiming = await getEbayTabCloseTiming();
  const requestDeadline = tabTiming.requestTimeoutMs ? Date.now() + tabTiming.requestTimeoutMs : 0;
  const withinRequestBudget = request => {
    if (!requestDeadline) return request();
    const remaining = Math.max(0, requestDeadline - Date.now());
    return remaining ? withTimeout(request(), remaining, null) : Promise.resolve(null);
  };
  const pagePromise = withinRequestBudget(() => fetchEbayPage(url)).then(
    page => page ? { page } : { error: new Error("Tempo massimo Lampo raggiunto.") },
    error => ({ error })
  );
  const directDescriptionPromise = withinRequestBudget(() => fetchDescription(knownItemNumber, "", url)).then(description => description || "");
  const openedListing = await scrapeEbayListingInOpenedTab(url).catch(() => emptyEbayOpenedListing());
  const directDescription = await directDescriptionPromise;
  try {
    const pageResult = await pagePromise;
    if (pageResult.error) throw pageResult.error;
    const page = pageResult.page;
    const fallbackDescription = directDescription ? "" : await withinRequestBudget(() => fetchDescription(page.itemNumber, page.html, url)) || "";
    const information = buildEbayInformation2({
      item: {},
      page,
      openedListing,
      directDescription: directDescription || fallbackDescription
    });
    return {
      ok: true,
      urls: information.images,
      title: information.title,
      description: information.description,
      informationEngine: "2.0",
      informationQuality: information.quality
    };
  } catch (error) {
    // Anche con il fetch HTTP bloccato, la descrizione puo essere stata letta
    // correttamente dalla scheda temporanea aperta in Chrome.
    if (directDescription || openedListing.description || openedListing.title || openedListing.images.length) {
      return {
        ok: true,
        ...(() => {
          const information = buildEbayInformation2({ item: {}, openedListing, directDescription });
          return {
            urls: information.images,
            title: information.title,
            description: information.description,
            informationEngine: "2.0",
            informationQuality: information.quality
          };
        })()
      };
    }
    return { ok: false, urls: [], error: String(error) };
  }
}

// eBay spesso mette la descrizione del venditore in un iframe caricato dopo la
// pagina principale. Apriamo l'inserzione in una scheda temporanea (non attiva),
// leggiamo DOM e frame una volta renderizzati e la richiudiamo subito dopo.
// Al massimo due schede insieme: abbastanza veloce senza sovraccaricare eBay.
function scrapeEbayListingInOpenedTab(url) {
  return new Promise((resolve, reject) => {
    ebayListingTabQueue.push({ url, resolve, reject });
    runEbayListingTabQueue();
  });
}

function runEbayListingTabQueue() {
  while (activeEbayListingTabs < MAX_PARALLEL_EBAY_TABS && ebayListingTabQueue.length) {
    const task = ebayListingTabQueue.shift();
    activeEbayListingTabs++;
    scrapeEbayListingInTemporaryTab(task.url)
      .then(task.resolve, task.reject)
      .finally(() => {
        activeEbayListingTabs--;
        runEbayListingTabQueue();
      });
  }
}

function emptyEbayOpenedListing() {
  return { title: "", images: [], description: "" };
}

async function scrapeEbayListingInTemporaryTab(url) {
  let tab = null;
  let pending = null;
  const tabTiming = await getEbayTabCloseTiming();
  const deadline = Date.now() + tabTiming.maxDurationMs;
  const remainingMs = () => Math.max(0, deadline - Date.now());
  try {
    tab = await chrome.tabs.create({ url, active: false });
    pending = { texts: [] };
    pendingEbayDescriptionFrames.set(tab.id, pending);
    try {
      await waitForEbayTabComplete(tab.id, Math.min(tabTiming.loadTimeoutMs, remainingMs()));
    } catch {
      // Se eBay non completa il rendering in background, non puo trattenere
      // l'estrazione: descrizione e dati gia disponibili restano utilizzabili.
      return emptyEbayOpenedListing();
    }
    const topPage = remainingMs() > 0
      ? await withTimeout(
        chrome.tabs.sendMessage(tab.id, { type: "SCRAPE_EBAY_LISTING_DOM" }).catch(() => null),
        Math.min(tabTiming.domMessageTimeoutMs, remainingMs()),
        null
      )
      : null;
    let frameDescription = pickEbayDescription([
      ...(topPage?.descriptions || []),
      ...(pending.texts || [])
    ]);
    // La descrizione e spesso nel frame eBay e puo comparire appena dopo la
    // galleria. Attesa breve, sempre entro il timeout e con chiusura garantita.
    if (!frameDescription && remainingMs() > 0 && tabTiming.frameProbeWaitMs > 0) {
      await delay(Math.min(tabTiming.frameProbeWaitMs, remainingMs()));
      frameDescription = pickEbayDescription([
        ...(topPage?.descriptions || []),
        ...(pending.texts || [])
      ]);
    }
    return {
      title: cleanText(topPage?.title || "").replace(/\s*\|\s*eBay.*$/i, "").slice(0, 100),
      images: keepOnlyListingImages(normalizeImageUrls(topPage?.images || [])),
      description: frameDescription
    };
  } finally {
    if (tab?.id != null) {
      pendingEbayDescriptionFrames.delete(tab.id);
      if (tabTiming.closeDelayMs) await delay(tabTiming.closeDelayMs);
      await chrome.tabs.remove(tab.id).catch(() => undefined);
    }
  }
}

async function getEbayTabCloseTiming() {
  try {
    const saved = await chrome.storage.local.get("cronoBridgePreferences");
    const speed = saved.cronoBridgePreferences?.ebayTabCloseSpeed;
    return EBAY_TAB_CLOSE_SPEEDS[speed] || EBAY_TAB_CLOSE_SPEEDS.standard;
  } catch {
    return EBAY_TAB_CLOSE_SPEEDS.standard;
  }
}

async function waitForEbayTabComplete(tabId, timeoutMs = EBAY_TAB_LOAD_TIMEOUT_MS) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.status === "complete") {
    await delay(120);
    return;
  }
  await new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timeout);
    };
    const finish = callback => {
      if (settled) return;
      settled = true;
      cleanup();
      callback();
    };
    const timeout = setTimeout(() => finish(() => reject(new Error("Timeout caricamento eBay."))), timeoutMs);
    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId || changeInfo.status !== "complete") return;
      finish(() => setTimeout(resolve, 120));
    };
    const onRemoved = removedTabId => {
      if (removedTabId === tabId) finish(() => reject(new Error("Scheda eBay chiusa.")));
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

function delay(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function withTimeout(promise, timeoutMs, fallback) {
  let timeout = null;
  return Promise.race([
    promise,
    new Promise(resolve => { timeout = setTimeout(() => resolve(fallback), timeoutMs); })
  ]).finally(() => clearTimeout(timeout));
}

async function fetchEbayPage(url) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`Pagina inserzione: HTTP ${response.status}`);
  const rawHtml = await response.text();
  const html = normalizeHtml(rawHtml);
  const jsonLd = extractJsonLdProducts(html);
  const product = jsonLd[0] || {};
  const itemNumber = url.match(/\d{8,15}/)?.[0] || discoverJsonValue(html, ["itemId", "itemIdStr", "legacyItemId"]);
  const title = cleanText(product.name || metaContent(html, "og:title") || discoverJsonValue(html, ["title", "itemTitle"]));
  const price = product.offers?.price || metaContent(html, "product:price:amount") || discoverJsonValue(html, ["price", "convertedCurrentPrice", "value"]);
  const condition = cleanText(product.itemCondition || discoverJsonValue(html, ["conditionDisplayName", "conditionName", "condition"]));
  const category = cleanText(discoverJsonValue(html, ["categoryName", "leafCategoryName"]));
  const description = pickEbayDescription([
    product.description,
    ...discoverInlineDescriptions(html),
    metaContent(html, "og:description")
  ], title);
  return {
    html,
    itemNumber,
    title,
    price,
    condition,
    category,
    description,
    images: discoverListingImages(html, product)
  };
}

async function fetchVintedListingPage(url) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`Pagina annuncio Vinted: HTTP ${response.status}`);
  const rawHtml = await response.text();
  const html = normalizeHtml(rawHtml);
  const wantedId = new URL(url).pathname.match(/\/items\/(\d+)/i)?.[1] || "";
  const item = findVintedItemPayload(html, wantedId);
  const fallback = parseGenericMarketplaceHtml(html);
  const metadata = item ? compactVintedMetadata(item) : {};
  const images = item ? collectVintedPhotoUrls(item) : [];
  return {
    html,
    title: cleanText(vintedValue(item, ["title", "name"]) || fallback.title),
    price: vintedValue(item, ["price_numeric", "price", "total_item_price", "price_amount", "price.amount"]) || fallback.price,
    condition: cleanText(vintedValue(item, ["status.title", "status", "condition.title", "condition"]) || fallback.condition),
    category: cleanText(vintedValue(item, ["catalog_path", "catalog.title", "catalog.name", "category.title", "category.name"]) || fallback.category),
    description: cleanText(vintedValue(item, ["description", "description_text"]) || fallback.description),
    images: images.length ? images : fallback.images,
    metadata
  };
}

function parseGenericMarketplaceHtml(html) {
  const jsonLd = extractJsonLdProducts(html);
  const product = jsonLd[0] || {};
  const title = cleanText(product.name || metaContent(html, "og:title") || metaContent(html, "twitter:title") || discoverJsonValue(html, ["title", "name", "marketplace_listing_title"]));
  const price = product.offers?.price
    || product.offers?.lowPrice
    || metaContent(html, "product:price:amount")
    || discoverJsonValue(html, ["price", "amount", "formatted_price", "listing_price"])
    || extractInlinePrice(html);
  const condition = cleanText(product.itemCondition || discoverJsonValue(html, ["condition", "conditionName", "itemCondition"]));
  const category = cleanText(discoverJsonValue(html, ["category", "categoryName", "category_name"]));
  const description = cleanText(product.description || metaContent(html, "og:description") || metaContent(html, "description") || discoverJsonValue(html, ["description", "body", "description_text"]));
  return { title: stripPlatformSuffix(title), price, condition, category, description, images: discoverGenericImages(html, product) };
}

async function fetchGenericMarketplacePage(url) {
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`Pagina annuncio: HTTP ${response.status}`);
  const rawHtml = await response.text();
  const html = normalizeHtml(rawHtml);
  return { html, ...parseGenericMarketplaceHtml(html) };
}

function findVintedItemPayload(html, wantedId = "") {
  const candidates = [];
  for (const root of extractEmbeddedJsonRoots(html)) {
    walkEmbeddedJson(root, value => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return;
      const score = scoreVintedItemPayload(value, wantedId);
      if (score > 0) candidates.push({ value, score });
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.value || null;
}

function extractEmbeddedJsonRoots(html) {
  const roots = [];
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = decodeHtml(script[1]).trim();
    if (!body || body.length > 5_000_000) continue;
    if (/^[{\[]/.test(body)) {
      try { roots.push(JSON.parse(body)); } catch { /* JSON parziale o non valido */ }
    }
    const marker = body.search(/(?:__INITIAL_STATE__|__NEXT_DATA__|initialState|initial_state)\s*=/i);
    if (marker < 0) continue;
    const encodedState = body.slice(marker).match(/JSON\.parse\(\s*("(?:\\.|[^"\\])*")\s*\)/);
    if (encodedState?.[1]) {
      try { roots.push(JSON.parse(JSON.parse(encodedState[1]))); } catch { /* stato serializzato non leggibile */ }
      continue;
    }
    const start = body.slice(marker).search(/[\[{]/);
    if (start < 0) continue;
    const json = readBalancedJson(body, marker + start);
    if (!json) continue;
    try { roots.push(JSON.parse(json)); } catch { /* stato iniziale non in JSON puro */ }
  }
  return roots;
}

function readBalancedJson(source, start) {
  const opening = source[start];
  if (opening !== "{" && opening !== "[") return "";
  const closing = opening === "{" ? "}" : "]";
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = start; index < Math.min(source.length, start + 4_000_000); index++) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === opening) depth++;
    if (char === closing && --depth === 0) return source.slice(start, index + 1);
  }
  return "";
}

function walkEmbeddedJson(root, visit) {
  const seen = new Set();
  const queue = [{ value: root, depth: 0 }];
  let visited = 0;
  while (queue.length && visited++ < 60_000) {
    const { value, depth } = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value) || depth > 12) continue;
    seen.add(value);
    visit(value);
    for (const child of Array.isArray(value) ? value : Object.values(value)) {
      if (child && typeof child === "object") queue.push({ value: child, depth: depth + 1 });
    }
  }
}

function scoreVintedItemPayload(value, wantedId) {
  const id = String(value.id || value.item_id || value.itemId || "");
  const title = vintedValue(value, ["title", "name"]);
  const photos = collectVintedPhotoUrls(value);
  let score = 0;
  if (wantedId && id === wantedId) score += 100;
  if (title) score += 12;
  if (photos.length) score += 14;
  if (vintedValue(value, ["description", "description_text"])) score += 5;
  if (vintedValue(value, ["price", "price_numeric", "total_item_price"])) score += 4;
  if (vintedValue(value, ["catalog", "catalog_path", "category"])) score += 3;
  return score >= 18 || (wantedId && id === wantedId) ? score : 0;
}

function vintedValue(value, paths) {
  for (const path of paths) {
    const result = String(path).split(".").reduce((current, key) => current && typeof current === "object" ? current[key] : undefined, value);
    const text = vintedText(result);
    if (text) return text;
  }
  return "";
}

function vintedText(value) {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value !== "object") return "";
  for (const key of ["title", "name", "value", "label", "text", "amount", "id"]) {
    if (value[key] != null && typeof value[key] !== "object") return String(value[key]);
  }
  return "";
}

function collectVintedPhotoUrls(item) {
  const urls = [];
  const seen = new Set();
  const visit = (value, depth = 0) => {
    if (depth > 8 || value == null) return;
    if (typeof value === "string") {
      const url = normalizeVintedPhotoUrl(value);
      if (url && !seen.has(url)) { seen.add(url); urls.push(url); }
      return;
    }
    if (Array.isArray(value)) { value.forEach(child => visit(child, depth + 1)); return; }
    if (typeof value !== "object") return;
    for (const [key, child] of Object.entries(value)) {
      if (/(?:photo|image|picture|url)/i.test(key)) visit(child, depth + 1);
    }
  };
  visit(item.photos || item.photo || item.images || item.image || item.pictures || item.picture);
  return urls.slice(0, 20);
}

function normalizeVintedPhotoUrl(value) {
  const url = normalizeImageUrls([value]).find(candidate => /vinted\.(?:net|com|it)/i.test(candidate));
  return url || "";
}

function compactVintedMetadata(item) {
  const metadata = {};
  const excluded = /(?:^|\.)(?:photos?|images?|pictures?|description|user|seller|owner|profile|avatar|email|phone)(?:\.|$)/i;
  const queue = [{ value: item, path: "", depth: 0 }];
  while (queue.length && Object.keys(metadata).length < 220) {
    const { value, path, depth } = queue.shift();
    if (depth > 4 || value == null) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      if (path && !excluded.test(path)) metadata[path] = String(value).slice(0, 1200);
      continue;
    }
    if (Array.isArray(value)) {
      value.slice(0, 20).forEach((child, index) => queue.push({ value: child, path: `${path}[${index}]`, depth: depth + 1 }));
      continue;
    }
    if (typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        const nextPath = path ? `${path}.${key}` : key;
        if (!excluded.test(nextPath)) queue.push({ value: child, path: nextPath, depth: depth + 1 });
      }
    }
  }
  return metadata;
}

function discoverGenericImages(html, product = {}) {
  const structured = [];
  const imageValue = product.image || product.images || product.photo || product.photos;
  if (Array.isArray(imageValue)) structured.push(...imageValue);
  else if (typeof imageValue === "string") structured.push(imageValue);
  for (const property of ["og:image", "og:image:url", "twitter:image", "twitter:image:src"]) {
    const url = metaContent(html, property);
    if (url) structured.push(url);
  }
  const blocks = [];
  for (const marker of html.matchAll(/(?:image|photo|picture|thumbnail|gallery|attachments|media)/gi)) {
    const start = Math.max(0, marker.index - 1600);
    const end = Math.min(html.length, marker.index + 18000);
    blocks.push(html.slice(start, end));
  }
  return keepOnlyListingImages(normalizeImageUrls([...structured, ...blocks.flatMap(extractUrlsFromText)]));
}

function extractInlinePrice(html) {
  const text = cleanText(html).slice(0, 20000);
  const amount = "([0-9]{1,3}(?:[., ]?[0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]{1,7}(?:[.,][0-9]{1,2})?)";
  const patterns = [
    new RegExp(`(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)\\s*${amount}`, "i"),
    new RegExp(`${amount}\\s*(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)`, "i"),
    new RegExp(`\\b(?:prezzo|price|costo|cost|valore)\\b[^0-9]{0,24}${amount}`, "i")
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1];
  }
  return "";
}

function stripPlatformSuffix(title) {
  return cleanText(title).replace(/\s*[\-|]\s*(?:eBay|Vinted|Subito|Facebook Marketplace|Marketplace).*$/i, "");
}

// Information Engine 2.0
// Ogni fonte eBay e parziale in alcuni layout: il JSON/HTML conosce di solito
// tutta la sequenza, mentre il DOM ha gli URL realmente caricati. Non si deve
// mai scegliere l'una *al posto* dell'altra: le uniamo, conservando una sola
// versione grande per ciascuna fotografia.
function buildEbayInformation2({ item = {}, page = null, openedListing = null, directDescription = "" } = {}) {
  const opened = openedListing || emptyEbayOpenedListing();
  // L'H1 letto dalla pagina dell'annuncio e la fonte piu fedele; l'HTML
  // strutturato e la card iniziale sono rispettivamente secondo e terzo
  // ripiego. Non scegliamo semplicemente la stringa piu lunga.
  const title = selectBestEbayTitle([opened.title, page?.title, item.title]);
  const description = pickEbayDescription([
    directDescription,
    opened.description,
    page?.description,
    item.description
  ], title);
  const images = mergeEbayListingImages(
    page?.images || [],
    opened.images || [],
    item.pictureUrls || [],
    item.imageUrls || []
  );
  const price = normalizePrice(page?.price || item.startPrice || item.price);
  const condition = cleanText(page?.condition || item.condition).slice(0, 100);
  const category = cleanText(page?.category || item.category).slice(0, 200);
  const hasOfficialDescription = isUsefulEbayDescription(description);
  const quality = hasOfficialDescription && title && images.length
    ? "verified"
    : title || images.length || hasOfficialDescription
      ? "partial"
      : "fallback";
  return {
    title,
    description: cleanText(description).slice(0, 10000),
    descriptionSource: hasOfficialDescription ? "ebay_item" : (item.descriptionSource || ""),
    descriptionFetchedAt: hasOfficialDescription ? new Date().toISOString() : (item.descriptionFetchedAt || ""),
    images,
    price,
    condition,
    category,
    quality
  };
}

function selectBestEbayTitle(candidates = []) {
  for (const candidate of candidates) {
    const title = stripPlatformSuffix(cleanText(candidate))
      .replace(/^\s*(?:dettagli|details)\s+(?:dell['’]|of the )?oggetto\s*/i, "")
      .trim();
    if (!title || /^(?:error page|something went wrong|ebay|risultati|search results)$/i.test(title)) continue;
    return title.slice(0, 100);
  }
  return "";
}

function mergeEbayListingImages(...sources) {
  const entries = new Map();
  let order = 0;
  for (const source of sources) {
    for (const url of normalizeImageUrls(source)) {
      if (!looksLikeEbayListingImage(url)) continue;
      const key = ebayImageIdentity(url);
      const candidate = { url: upgradeEbayImageUrl(url), order: order++, resolution: ebayImageResolution(url) };
      const existing = entries.get(key);
      if (!existing) entries.set(key, candidate);
      else if (candidate.resolution > existing.resolution) entries.set(key, { ...candidate, order: existing.order });
    }
  }
  return [...entries.values()]
    .sort((a, b) => a.order - b.order)
    .map(entry => entry.url)
    .slice(0, 10);
}

function looksLikeEbayListingImage(url = "") {
  return /(?:^|\.)ebayimg\.com\/images\/g\//i.test(String(url))
    && !/\/(?:thumbs?|logos?|sprite|avatar)\//i.test(String(url));
}

function ebayImageIdentity(url = "") {
  const value = String(url);
  const group = value.match(/\/images\/g\/([^/?#]+)/i)?.[1];
  if (group) return `ebay:${group.toLowerCase()}`;
  try {
    const parsed = new URL(value);
    parsed.searchParams.delete("_trkparms");
    return `${parsed.hostname}${parsed.pathname.replace(/s-l\d+/i, "s-l")}`.toLowerCase();
  } catch {
    return value.replace(/s-l\d+/i, "s-l").toLowerCase();
  }
}

function ebayImageResolution(url = "") {
  return Number(url.match(/s-l(\d{2,5})/i)?.[1] || url.match(/[?&](?:width|w)=(\d{2,5})/i)?.[1] || 0);
}

function upgradeEbayImageUrl(url = "") {
  return String(url)
    .replace(/s-l\d{2,5}/gi, "s-l1600")
    .replace(/[?&](?:width|height|w|h)=\d{1,5}/gi, "");
}

function discoverListingImages(html, product = {}) {
  const structured = [];
  const imageValue = product.image || product.images;
  if (Array.isArray(imageValue)) structured.push(...imageValue);
  else if (typeof imageValue === "string") structured.push(imageValue);

  const metaImages = [];
  for (const property of ["og:image", "twitter:image", "twitter:image:src"]) {
    const url = metaContent(html, property);
    if (url) metaImages.push(url);
  }

  // Le pagine eBay contengono anche consigli e miniature di altri annunci. I
  // blocchi galleria sono la sorgente primaria, ma JSON-LD e meta possono
  // contenere le immagini che una variante di layout omette: le fondiamo.
  const galleryImages = normalizeImageUrls(extractListingGalleryBlocks(html).flatMap(extractUrlsFromText));
  const productImages = normalizeImageUrls(structured);
  const fallbackImages = normalizeImageUrls(metaImages);
  return mergeEbayListingImages(galleryImages, productImages, fallbackImages);
}

function extractListingGalleryBlocks(html) {
  const blocks = [];
  const markerPattern = /(?:ux-image-carousel|image-treatment|vi_main_img|mainImg|thumbnailImages|imageGallery|pictureURL(?:Large|SuperSize)?|galleryURL|zoomImg|originalImg|imageURLs|itemPhotos|photoGallery)/gi;
  for (const match of html.matchAll(markerPattern)) {
    const start = Math.max(0, match.index - 2500);
    const end = Math.min(html.length, match.index + 55000);
    blocks.push(html.slice(start, end));
  }

  for (const pattern of [
    /"(?:imageGallery|thumbnailImages|pictureURLLarge|pictureURLSuperSize|galleryURL|imageURLs|itemPhotos|photoGallery)"\s*:\s*(\[[\s\S]{1,70000}?\])/gi,
    /"(?:mainImgHREF|originalImg|originalImage|originalImageUrl|zoomImg|zoomImage|zoomImageUrl)"\s*:\s*"([^"]+)"/gi
  ]) {
    for (const match of html.matchAll(pattern)) blocks.push(match[1]);
  }
  return blocks;
}

function keepOnlyListingImages(urls) {
  const normalized = normalizeImageUrls(urls);
  if (normalized.some(looksLikeEbayListingImage)) return mergeEbayListingImages(normalized);
  const seenGroups = new Set();
  const cleaned = [];
  for (const url of normalized) {
    if (!looksLikeMarketplaceImage(url)) continue;
    if (/\/thumbs\/|\/logo|sprite|avatar|store|shop|tracking|rover/i.test(url)) continue;
    const group = url.replace(/([?&](?:width|height|w|h|size|format|quality)=[^&]+)/gi, "");
    if (seenGroups.has(group)) continue;
    seenGroups.add(group);
    cleaned.push(url);
  }
  return cleaned.slice(0, 10);
}

function looksLikeMarketplaceImage(url) {
  return /i\.ebayimg\.com|\.ebayimg\.com|vinted\.(?:net|com)|subito\.it|fbcdn\.net|fbsbx\.com|scontent|cdn/i.test(url)
    || IMAGE_EXT.test(url)
    || /[?&](?:format|mime|type)=image/i.test(url);
}

function isEbayUrl(url = "") {
  try { return new URL(url).hostname.includes("ebay."); } catch { return false; }
}

function detectSourcePlatform(url = "") {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.includes("ebay.")) return "ebay";
    if (host.includes("vinted.")) return "vinted";
    if (host.includes("subito.")) return "subito";
    if (host.includes("facebook.")) return "facebook";
  } catch {}
  return "";
}

async function fetchDescription(itemNumber, html = "", sourceUrl = "") {
  const frameUrl = discoverDescriptionFrameUrl(html);
  for (const url of [
    frameUrl,
    // Endpoint pubblico della descrizione: non richiede di aprire l'annuncio
    // e consente alla coda di continuare anche se una scheda eBay e lenta.
    itemNumber ? `https://itm.ebaydesc.com/itmdesc/${encodeURIComponent(itemNumber)}` : "",
    itemNumber ? `https://vi.vipr.ebaydesc.com/ws/eBayISAPI.dll?ViewItemDescV4&item=${encodeURIComponent(itemNumber)}` : "",
    itemNumber ? `https://vi.vipr.ebaydesc.com/ws/eBayISAPI.dll?ViewItemDescV4&item=${encodeURIComponent(itemNumber)}&secureDesc=1` : ""
  ].filter(Boolean)) {
    try {
      // Richiesta normale, senza intestazioni modificate.
      const response = await fetch(url, { credentials: "omit" });
      if (!response.ok) continue;
      const raw = await response.text();
      const text = pickEbayDescription(discoverEbayFrameDescriptions(raw));
      if (isUsefulEbayDescription(text)) return text;
    } catch { /* prova il prossimo metodo */ }
  }
  return "";
}

function discoverEbayFrameDescriptions(html = "") {
  const candidates = [html, ...discoverInlineDescriptions(html)];
  const patterns = [
    /<(?:div|section|article)[^>]+(?:id|class)=["'][^"']*(?:ds_div|desc_div|item[-_]?description|description[-_]?content|vi[-_]?desc)[^"']*["'][^>]*>([\s\S]{1,60000}?)<\/(?:div|section|article)>/gi,
    /<(?:div|section|article)[^>]+data-testid=["'][^"']*(?:description|item-description)[^"']*["'][^>]*>([\s\S]{1,60000}?)<\/(?:div|section|article)>/gi
  ];
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) candidates.push(match[1]);
  }
  return candidates;
}

function discoverDescriptionFrameUrl(html) {
  for (const iframe of html.matchAll(/<iframe\b[^>]*>/gi)) {
    if (!/(desc|description|dsc|ViewItemDescV4)/i.test(iframe[0])) continue;
    const src = getAttribute(iframe[0], "src") || getAttribute(iframe[0], "data-src");
    if (src) return normalizeDiscoveredUrl(src);
  }
  const match = html.match(/"(https?:\\?\/\\?\/vi\.vipr\.ebaydesc\.com\/ws\/eBayISAPI\.dll\?ViewItemDescV4[^"]+)"/i)
    || html.match(/(https?:\\?\/\\?\/vi\.vipr\.ebaydesc\.com\/ws\/eBayISAPI\.dll\?ViewItemDescV4[^"'<>\s]+)/i);
  return match?.[1] ? normalizeDiscoveredUrl(match[1]) : "";
}

function discoverInlineDescriptions(html) {
  const values = [];
  for (const key of ["description", "shortDescription", "itemDescription", "subtitle", "sellerProvidedDescription"]) {
    const value = discoverJsonValue(html, [key]);
    if (value) values.push(value);
  }
  for (const value of discoverJsonStringValues(html, ["description", "shortDescription", "itemDescription", "sellerProvidedDescription"])) {
    const cleaned = cleanEbayDescription(value);
    if (cleaned) values.push(cleaned);
  }
  const section = html.match(/<section[^>]+(?:id|class)=["'][^"']*(?:description|about-this-item)[^"']*["'][^>]*>([\s\S]{1,20000}?)<\/section>/i);
  if (section?.[1]) values.push(section[1]);
  return values;
}

function discoverInlineDescription(html) {
  return pickEbayDescription(discoverInlineDescriptions(html));
}

async function fetchImage(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol !== "https:" || !FETCH_IMAGE_HOSTS.test(parsed.hostname)) throw new Error("Sono consentite solo le foto dei siti degli annunci");
    const response = await fetch(parsed.href, { credentials: "omit" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.type.startsWith("image/")) throw new Error(`Formato non immagine: ${blob.type || "sconosciuto"}`);
    return {
      ok: true,
      dataUrl: await blobToDataUrl(blob, guessMime(url)),
      type: blob.type || guessMime(url),
      name: imageName(url)
    };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

async function fetchArchiveImage(key) {
  try {
    const db = await openArchiveDB();
    const blob = await new Promise((resolve, reject) => {
      const request = db.transaction(ARCHIVE_STORE, "readonly").objectStore(ARCHIVE_STORE).get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    if (!(blob instanceof Blob)) throw new Error("Immagine non trovata nello ZIP");
    const path = String(key).split(":").slice(1).join(":");
    return { ok: true, dataUrl: await blobToDataUrl(blob, guessMime(path)), type: blob.type || guessMime(path), name: path.split("/").pop() || `foto-${Date.now()}.jpg` };
  } catch (error) {
    return { ok: false, error: String(error) };
  }
}

function openArchiveDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ARCHIVE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(ARCHIVE_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function blobToDataUrl(blob, fallbackType = "image/jpeg") {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:${blob.type || fallbackType};base64,${btoa(binary)}`;
}

function extractJsonLdProducts(html) {
  const products = [];
  for (const match of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(decodeHtml(match[1]).trim());
      const items = Array.isArray(parsed) ? parsed : [parsed, ...(parsed["@graph"] || [])];
      for (const item of items) {
        if (String(item?.["@type"] || "").toLowerCase().includes("product")) products.push(item);
      }
    } catch { /* script JSON-LD non valido */ }
  }
  return products;
}

function extractUrlsFromText(text = "") {
  // eBay serializza spesso gli URL dentro JSON (`https:\\/\\/...`). La
  // normalizzazione deve avvenire *prima* della regex, altrimenti la galleria
  // completa resta invisibile e rimane solo la prima miniatura nel DOM.
  const decoded = decodeEscapes(decodeHtml(String(text)))
    .replace(/\\u0026/gi, "&")
    .replace(/\\u002f/gi, "/")
    .replace(/\\x2f/gi, "/")
    .replace(/\\\//g, "/");
  const urls = [];
  for (const match of decoded.matchAll(/https?:\/\/[^"'\s<>,)\\]+/gi)) urls.push(match[0]);
  return urls;
}

function normalizeImageUrls(values = []) {
  return unique(values.flatMap(value => Array.isArray(value) ? value : [value])
    .flatMap(value => extractUrlsFromText(String(value)))
    .map(url => url.replace(/[),;]+$/, "").replace(/\\u002F/gi, "/").replace(/\\\//g, "/").replace(/&amp;/gi, "&"))
    .map(url => url.replace(/s-l\d+/gi, "s-l1600"))
    .filter(looksLikeMarketplaceImage));
}

function metaContent(html, property) {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return decodeHtml((html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)`, "i"))
    || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, "i")))?.[1] || "");
}

function discoverJsonValue(html, keys) {
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = html.match(new RegExp(`["']${escaped}["']\\s*:\\s*(?:\\{[^{}]{0,500}?["']value["']\\s*:\\s*)?["']([^"']{1,5000})["']`, "i"));
    if (match?.[1]) return decodeEscapes(match[1]);
  }
  return "";
}

function discoverJsonStringValues(html, keys) {
  const values = [];
  for (const key of keys) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const doubleQuoted = new RegExp(`"${escaped}"\\s*:\\s*"((?:\\\\.|[^"\\\\]){1,20000})"`, "gi");
    const singleQuoted = new RegExp(`'${escaped}'\\s*:\\s*'((?:\\\\.|[^'\\\\]){1,20000})'`, "gi");
    for (const match of html.matchAll(doubleQuoted)) values.push(decodeEscapes(match[1]));
    for (const match of html.matchAll(singleQuoted)) values.push(decodeEscapes(match[1]));
  }
  return values;
}

function normalizeHtml(html) {
  return html.replace(/\\u002F/gi, "/").replace(/\\\//g, "/").replace(/&amp;/gi, "&");
}

function cleanText(value = "") {
  return decodeHtml(String(value))
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?\s*>/gi, "\n")
    .replace(/<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanEbayDescription(value = "") {
  const text = cleanText(value)
    .replace(/some sellers use ads to promote unique inventory you might like\.?\s*turn off your ad blocker so you don'?t miss a thing\.?/gi, "")
    .replace(/alcuni venditori usano gli annunci per promuovere articoli unici che potrebbero piacerti\.?\s*disattiva il blocco (?:degli )?annunci per non perderti nulla\.?/gi, "")
    .replace(/\b(?:Aggiungi a Oggetti che osservi|Guarda questo oggetto|Visita il Negozio|Seller assumes all responsibility).*$/gis, "")
    .replace(/\b(?:Postage, returns and payments|Spedizione, restituzioni e pagamenti)\b[\s\S]*$/i, "")
    .trim();
  return isEbayPlaceholderDescription(text) ? "" : text;
}

function pickEbayDescription(candidates = [], title = "") {
  const valid = candidates
    .map(candidate => cleanEbayDescription(candidate))
    .filter(isUsefulEbayDescription)
    .map(text => ({ text, score: scoreEbayDescription(text, title) }))
    .sort((a, b) => b.score - a.score || b.text.length - a.text.length);
  return valid[0]?.text || "";
}

function isUsefulEbayDescription(value = "") {
  const text = cleanText(value);
  if (text.length < 4 || isEbayPlaceholderDescription(text)) return false;
  const normalized = text.toLocaleLowerCase("it-IT");
  if (/javascript is disabled|enable javascript|sign in to check out|accedi per completare/i.test(normalized)) return false;
  if (/^(?:spedizione|shipping|restituzioni|returns|pagamenti|payments)\b/i.test(normalized) && text.length < 260) return false;
  return true;
}

function isEbayPlaceholderDescription(value = "") {
  const text = cleanText(value).toLocaleLowerCase("it-IT");
  if (!text) return true;
  return /^(?:le\s+)?migliori offerte\b|^the best deals\b|^best offers\b|^great deals\b|^scopri (?:le )?migliori offerte\b|^find (?:great|the best) deals\b|^shop (?:with confidence|for deals)\b|^acquista (?:convenientemente )?(?:su )?ebay\b/.test(text)
    || /^some sellers use ads to promote unique inventory\b|^alcuni venditori usano gli annunci per promuovere/i.test(text)
    || /turn off your ad blocker so you don'?t miss a thing|disattiva il blocco (?:degli )?annunci per non perderti nulla/i.test(text)
    || /\b(?:le\s+)?migliori offerte per .{0,140}\b(?:su )?ebay\b/.test(text)
    || /\bthe best deals for .{0,140}\bon ebay\b/.test(text)
    || (/\bebay\b/.test(text) && /\b(?:scopri|trova|risparmia|offerte|deals|best offers)\b/.test(text) && text.length < 420);
}

function scoreEbayDescription(value = "", title = "") {
  const text = cleanText(value);
  const normalized = text.toLocaleLowerCase("it-IT");
  const titleText = cleanText(title).toLocaleLowerCase("it-IT");
  let score = Math.min(text.length, 1200) / 20;
  if (/\b(?:condizioni|condizione|dimensioni|misure|materiale|colore|spedizione|ritiro|usato|nuovo|vedi foto)\b/i.test(normalized)) score += 28;
  if (/\n|[.!?]{2,}/.test(text)) score += 8;
  if (titleText && normalized === titleText) score -= 80;
  if (/\b(?:venditore|seller|feedback|spedizione gratuita|free shipping)\b/i.test(normalized) && text.length < 180) score -= 28;
  return score;
}

function decodeHtml(value) {
  return String(value)
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", "\"")
    .replaceAll("&#34;", "\"")
    .replaceAll("&#39;", "'")
    .replaceAll("\\/", "/")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function getAttribute(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return decodeHtml((tag.match(new RegExp(`\\s${escaped}\\s*=\\s*["']([^"']+)`, "i")) || [])[1] || "");
}

function normalizeDiscoveredUrl(value) {
  const decoded = decodeEscapes(decodeHtml(String(value))).replace(/\\u0026/gi, "&").replace(/\\\//g, "/");
  if (decoded.startsWith("//")) return `https:${decoded}`;
  return decoded;
}

function decodeEscapes(value) {
  return String(value)
    .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/\\\//g, "/")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function normalizePrice(value = "") {
  const match = String(value).replace(/\s/g, "").match(/[\d.,]+/);
  if (!match) return "";
  return match[0].replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", ".");
}

function imageName(url) {
  try {
    const name = new URL(url).pathname.split("/").pop();
    return IMAGE_EXT.test(name) ? name.split("?")[0] : `ebay-${Date.now()}.jpg`;
  } catch {
    return `ebay-${Date.now()}.jpg`;
  }
}

function guessMime(url) {
  if (/\.png(?:\?|$)/i.test(url)) return "image/png";
  if (/\.webp(?:\?|$)/i.test(url)) return "image/webp";
  if (/\.gif(?:\?|$)/i.test(url)) return "image/gif";
  return "image/jpeg";
}

function unique(values) { return [...new Set(values.filter(Boolean))]; }
