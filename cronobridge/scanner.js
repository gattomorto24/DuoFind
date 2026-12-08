chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "SCRAPE_EBAY_LISTING_DOM") {
    if (detectSourcePlatform().key !== "ebay") {
      sendResponse({ ok: false, descriptions: [] });
      return;
    }
    scrapeEbayListingDom()
      .then(details => sendResponse({ ok: true, ...details }))
      .catch(error => sendResponse({ ok: false, title: "", images: [], descriptions: [], error: error.message || String(error) }));
    return true;
  }
  if (message?.type === "COLLECT_VINTED_WARDROBE") {
    if (!isVintedProfilePage()) {
      sendResponse({ ok: false, error: "Questa non e una pagina profilo Vinted. Apri una scheda con indirizzo /member/..." });
      return;
    }
    collectVintedWardrobeListings()
      .then(items => sendResponse({
        ok: true,
        platform: "vinted",
        items,
        url: location.href,
        title: document.title,
        scannedAt: new Date().toISOString()
      }))
      .catch(error => sendResponse({ ok: false, error: error.message || String(error), items: [] }));
    return true;
  }
  if (message?.type === "SCAN_VINTED_WARDROBE") {
    const platform = detectSourcePlatform();
    if (platform.key !== "vinted" || !isVintedProfilePage()) {
      sendResponse({ ok: false, error: "Apri prima una pagina profilo Vinted con indirizzo /member/..." });
      return;
    }
    const items = scanVintedWardrobe();
    sendResponse({
      ok: true,
      platform: platform.key,
      items,
      url: location.href,
      title: document.title,
      scannedAt: new Date().toISOString()
    });
    return;
  }
  if (message?.type === "SCAN_EBAY_PAGE" || message?.type === "SCAN_MARKETPLACE_PAGE") {
    sendResponse({
      ok: true,
      platform: detectSourcePlatform().key,
      items: scanPage(),
      url: location.href,
      title: document.title
    });
  }
  if (message?.type === "CRONOBRIDGE_RELOAD_REQUIRED_DIALOG") {
    showReloadRequiredDialog();
    sendResponse({ ok: true });
  }
});

async function scrapeEbayListingDom() {
  const descriptions = new Set();
  const images = new Set();
  const collect = root => {
    const text = getVisibleText(root);
    if (text && text.length >= 4) descriptions.add(text);
  };
  const selectors = [
    "#vi-desc-maincntr",
    "#desc_div",
    "#ds_div",
    "#itemDescription",
    "#description",
    "[data-testid*='item-description' i]",
    "[data-testid*='description' i]",
    "[class*='item-description' i]",
    "[class*='description-content' i]",
    "[id*='description' i]"
  ];
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) collect(element);
  }
  collectEbayGalleryImages(images);
  // Alcune pagine mostrano il blocco solo dopo "Mostra altro". Lo attiviamo
  // senza toccare acquisti, offerte o dati dell'account.
  for (const button of document.querySelectorAll("button, [role='button']")) {
    const label = cleanText([button.innerText, button.getAttribute("aria-label"), button.getAttribute("title")].filter(Boolean).join(" "));
    if (/^(?:mostra|visualizza|vedi|show|view).{0,32}(?:altro|completa|descrizione|more|description)/i.test(label)) {
      button.click();
    }
  }
  await scannerWait(300);
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) collect(element);
  }
  // Le miniature caricate da eBay possono essere solo le prime sei immagini.
  // Passiamo una volta su ogni miniatura della galleria, senza aprire link o
  // toccare acquisti, cosi il DOM espone tutti gli URL ad alta risoluzione.
  const thumbnails = [...document.querySelectorAll("[data-testid='x-photos-min-view'] button[aria-label], .x-photos-min-view button[aria-label]")]
    .filter(button => /(?:foto|photo)\s+\d+\s+(?:di|of)\s+\d+/i.test(button.getAttribute("aria-label") || ""));
  for (const thumbnail of thumbnails) {
    thumbnail.click();
    await scannerWait(85);
    collectEbayGalleryImages(images);
  }
  return {
    title: readEbayListingTitle(),
    images: [...images],
    descriptions: [...descriptions]
  };
}

function readEbayListingTitle() {
  const candidates = [
    "h1.x-item-title__mainTitle",
    ".x-item-title h1",
    "#itemTitle",
    "h1[itemprop='name']",
    "h1"
  ];
  for (const selector of candidates) {
    const title = getVisibleText(document.querySelector(selector));
    if (title && !/^(?:risultati|cerca|ebay)$/i.test(title)) return title.replace(/^\s*detagli dell['’]oggetto\s*/i, "");
  }
  return "";
}

function collectEbayGalleryImages(target) {
  const gallerySelector = "[data-testid='x-photos'], .x-photos, #vi_main_img_fs, #vi_main_img, #icImg, [data-testid*='photo' i], [class*='photo' i]";
  const galleryAttributeSelector = gallerySelector.split(",").map(selector => `${selector.trim()} [data-zoom-src], ${selector.trim()} [data-zoom-image], ${selector.trim()} [data-original], ${selector.trim()} a[href*='ebayimg.com']`).join(", ");
  const add = value => {
    for (const url of ebayImageUrls(value)) target.add(upgradeEbayImageUrl(url));
  };
  for (const image of document.images) {
    const alt = image.alt || "";
    const inGallery = image.closest(gallerySelector);
    if (!inGallery && !/(?:foto|photo)\s+\d+\s+(?:di|of)\s+\d+/i.test(alt)) continue;
    add([
      image.dataset.zoomSrc,
      image.dataset.zoomImage,
      image.dataset.original,
      image.getAttribute("data-zoom-src"),
      image.getAttribute("data-zoom-image"),
      image.getAttribute("data-original"),
      image.getAttribute("data-src"),
      image.currentSrc,
      image.src,
      image.getAttribute("srcset")
    ].filter(Boolean).join(" "));
  }
  // Alcuni layout nuovi rendono le miniature come pulsanti/ancore invece di
  // <img>: cerchiamo anche gli attributi che eBay usa per l'immagine zoom.
  for (const node of document.querySelectorAll(galleryAttributeSelector)) {
    add([
      node.dataset.zoomSrc,
      node.dataset.zoomImage,
      node.dataset.original,
      node.getAttribute("data-zoom-src"),
      node.getAttribute("data-zoom-image"),
      node.getAttribute("data-original"),
      node.getAttribute("href")
    ].filter(Boolean).join(" "));
  }
}

function ebayImageUrls(value = "") {
  const text = String(value)
    .replace(/\\u002f/gi, "/")
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&");
  return [...text.matchAll(/https?:\/\/[^"'\s<>,)\\]+/gi)]
    .map(match => match[0].replace(/[),;]+$/, ""))
    .filter(url => /(?:^|\.)ebayimg\.com\/images\/g\//i.test(url));
}

function upgradeEbayImageUrl(url = "") {
  return String(url).replace(/s-l\d{2,5}/gi, "s-l1600");
}

// Legge soltanto le inserzioni gia visibili nel profilo/armadio aperto. Non prova
// a riconoscere l'identita dell'account e non modifica mai l'ordine su Vinted.
function scanVintedWardrobe() {
  return scanGenericMarketplacePage({ key: "vinted", label: "Vinted" }, 1000)
    .map(item => ({ ...item, sourceContext: "vinted_wardrobe" }));
}

function isVintedProfilePage() {
  return /(^|\/)member\/\d+(?:[-/]|$)/i.test(location.pathname);
}

async function collectVintedWardrobeListings() {
  const listings = new Map();
  const startY = window.scrollY;
  let previousHeight = 0;
  let stableAtBottomRounds = 0;
  try {
    window.scrollTo({ top: 0, behavior: "auto" });
    await scannerWait(500);
    for (let round = 0; round < 70; round++) {
      const before = listings.size;
      for (const item of scanVintedWardrobe()) listings.set(item.itemUrl || item.itemId, item);
      const pageHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
      const atBottom = window.scrollY + window.innerHeight >= pageHeight - 24;
      const requestedMore = atBottom && requestMoreVintedWardrobeItems();
      stableAtBottomRounds = listings.size === before && atBottom && pageHeight === previousHeight
        ? stableAtBottomRounds + 1
        : 0;
      if (requestedMore) stableAtBottomRounds = 0;
      if (stableAtBottomRounds >= 4) break;
      previousHeight = pageHeight;
      bringLastVintedListingIntoView();
      window.scrollTo({ top: Math.min(pageHeight, window.scrollY + Math.max(window.innerHeight * .82, 620)), behavior: "auto" });
      await scannerWait(requestedMore || atBottom ? 1050 : 560);
    }
    for (const item of scanVintedWardrobe()) listings.set(item.itemUrl || item.itemId, item);
    return [...listings.values()];
  } finally {
    window.scrollTo({ top: startY, behavior: "auto" });
  }
}

function bringLastVintedListingIntoView() {
  const links = [...document.querySelectorAll('a[href*="/items/"]')]
    .filter(link => isListingUrl(link.href, "vinted"));
  links.at(-1)?.scrollIntoView?.({ block: "end", behavior: "auto" });
}

function requestMoreVintedWardrobeItems() {
  const candidates = [...document.querySelectorAll('button, [role="button"], a')]
    .filter(element => isVisibleElement(element))
    .map(element => ({
      element,
      text: cleanText([element.innerText, element.getAttribute("aria-label"), element.getAttribute("title")].filter(Boolean).join(" "))
    }))
    .filter(({ text }) => /(?:carica|mostra|vedi|visualizza|load|show).{0,28}(?:altro|altri|more|items|articoli|annunci)/i.test(text));
  const candidate = candidates.at(-1)?.element;
  if (!candidate) return false;
  candidate.click();
  return true;
}

function isVisibleElement(element) {
  const style = getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
}

function scannerWait(milliseconds) {
  return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function scanPage() {
  const platform = detectSourcePlatform();
  return platform.key === "ebay" ? scanEbayPage(platform) : scanGenericMarketplacePage(platform);
}

function detectSourcePlatform() {
  const host = location.hostname.toLowerCase();
  if (host.includes("ebay.")) return { key: "ebay", label: "eBay" };
  if (host.includes("vinted.")) return { key: "vinted", label: "Vinted" };
  if (host.includes("subito.")) return { key: "subito", label: "Subito" };
  if (host.includes("facebook.")) return { key: "facebook", label: "Facebook Marketplace" };
  return { key: "web", label: "Marketplace" };
}

function scanEbayPage(platform) {
  const candidates = new Map();
  const add = (itemNumber, source) => {
    if (!/^\d{8,15}$/.test(itemNumber || "")) return;
    const link = source.closest("a[href]") || source.querySelector?.("a[href]") || source;
    const row = source.closest("tr, [role=row], li, article, [data-testid*=listing], [class*=listing]") || source.parentElement;
    const text = getVisibleText(row || source);
    const href = absoluteUrl(link?.href) || `https://www.ebay.it/itm/${itemNumber}`;
    const title = cleanTitle(link?.getAttribute?.("title") || link?.getAttribute?.("aria-label") || link?.innerText || text.split("\n")[0] || "");
    const priceValue = extractPrice(text);
    const images = collectImages(row || source, 20);
    const existing = candidates.get(itemNumber) || {};
    candidates.set(itemNumber, normalizeScannedItem({
      ...existing,
      itemNumber,
      itemId: itemNumber,
      title: bestText(existing.title, title),
      description: existing.description || "",
      startPrice: existing.startPrice || priceValue,
      condition: existing.condition || "",
      category: existing.category || "",
      itemUrl: /\/itm\//i.test(href) ? href.split("?")[0] : `https://www.ebay.it/itm/${itemNumber}`,
      pictureUrls: existing.pictureUrls?.length ? existing.pictureUrls : images,
      sourcePlatform: platform.key,
      sourceLabel: platform.label
    }));
  };

  for (const anchor of document.querySelectorAll('a[href*="/itm/"]')) {
    const id = anchor.href.match(/\/itm\/(?:[^/]+\/)?(\d{8,15})/)?.[1];
    if (id) add(id, anchor);
  }
  for (const element of document.querySelectorAll("[data-item-id], [data-itemid], [data-listing-id], [data-id]")) {
    const values = [element.dataset.itemId, element.dataset.itemid, element.dataset.listingId, element.dataset.id];
    for (const value of values) if (/^\d{8,15}$/.test(value || "")) add(value, element);
  }
  for (const anchor of document.querySelectorAll('a[href*="itemId="], a[href*="item_id="]')) {
    const id = anchor.href.match(/(?:itemId|item_id)=(\d{8,15})/i)?.[1];
    if (id) add(id, anchor);
  }
  return [...candidates.values()];
}

function scanGenericMarketplacePage(platform, limit = 300) {
  const anchors = [...document.querySelectorAll("a[href]")]
    .filter(anchor => isListingUrl(anchor.href, platform.key));
  const candidates = new Map();
  for (const anchor of anchors) {
    const href = cleanListingUrl(anchor.href, platform.key);
    const card = findListingCard(anchor);
    const text = getVisibleText(card || anchor);
    const title = cleanTitle(
      anchor.getAttribute("aria-label")
      || anchor.getAttribute("title")
      || findLikelyTitle(card || anchor)
      || anchor.innerText
      || text.split("\n").find(Boolean)
      || ""
    );
    if (!title || isNavigationTitle(title)) continue;
    const images = collectImages(card || anchor);
    const priceValue = extractPrice(text);
    const itemNumber = stableId(`${platform.key}:${href}`);
    const existing = candidates.get(itemNumber) || {};
    candidates.set(itemNumber, normalizeScannedItem({
      ...existing,
      itemNumber,
      itemId: itemNumber,
      title: bestText(existing.title, title),
      description: summarizeDescription(text, title),
      startPrice: existing.startPrice || priceValue,
      condition: existing.condition || "",
      category: platform.label,
      itemUrl: href,
      pictureUrls: existing.pictureUrls?.length ? existing.pictureUrls : images,
      sourcePlatform: platform.key,
      sourceLabel: platform.label
    }));
  }
  return [...candidates.values()]
    .filter(item => item.title || item.pictureUrls.length)
    .slice(0, limit);
}

function isListingUrl(url, platform) {
  try {
    const parsed = new URL(url, location.href);
    if (parsed.hostname !== location.hostname && !parsed.hostname.endsWith(location.hostname.split(".").slice(-2).join("."))) return false;
    if (platform === "vinted") return /\/items\/\d+/i.test(parsed.pathname);
    if (platform === "subito") return /\/(?:annunci|vi\/|[^/]+-\d+\.htm)/i.test(parsed.pathname);
    if (platform === "facebook") return /\/marketplace\/item\/\d+/i.test(parsed.pathname);
    return false;
  } catch {
    return false;
  }
}

function cleanListingUrl(url, platform) {
  const parsed = new URL(url, location.href);
  const keep = new URL(parsed.origin + parsed.pathname);
  if (platform === "facebook" && parsed.searchParams.get("ref")) keep.searchParams.set("ref", parsed.searchParams.get("ref"));
  return keep.href;
}

function findListingCard(anchor) {
  return anchor.closest("article, li, [role=listitem], [data-testid*=item], [data-testid*=listing], [class*=item], [class*=listing], [class*=feed], [class*=card]")
    || anchor.closest("div")
    || anchor;
}

function findLikelyTitle(root) {
  const nodes = [...root.querySelectorAll("h1,h2,h3,h4,[data-testid*=title],[class*=title],span,div")]
    .map(el => getVisibleText(el))
    .filter(text => text.length >= 4 && text.length <= 120 && !extractPrice(text));
  return nodes.sort((a, b) => scoreTitle(b) - scoreTitle(a))[0] || "";
}

function scoreTitle(text) {
  let score = Math.min(text.length, 70);
  if (/\d/.test(text)) score += 5;
  if (/(spedizione|visualizza|salva|preferiti|condividi|messaggio|marketplace)/i.test(text)) score -= 80;
  return score;
}

function collectImages(root, limit = 10) {
  const urls = [];
  for (const img of root.querySelectorAll?.("img") || []) {
    const value = img.currentSrc || img.src || img.getAttribute("data-src") || img.getAttribute("srcset")?.split(/\s+/)[0];
    const url = absoluteUrl(value);
    if (!url || urls.includes(url)) continue;
    if (/(sprite|icon|logo|avatar|profile|emoji|static)/i.test(url)) continue;
    const width = img.naturalWidth || img.width || Number(img.getAttribute("width")) || 0;
    const height = img.naturalHeight || img.height || Number(img.getAttribute("height")) || 0;
    if ((width && width < 90) || (height && height < 90)) continue;
    urls.push(url);
  }
  return urls.slice(0, limit);
}

function extractPrice(text) {
  const source = String(text || "");
  const amount = "([0-9]{1,3}(?:[., ]?[0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]{1,7}(?:[.,][0-9]{1,2})?)";
  const patterns = [
    new RegExp(`(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)\\s*${amount}`, "i"),
    new RegExp(`${amount}\\s*(?:\\u20ac|eur|euro|\\$|usd|dollari?|\\u00a3|gbp)`, "i"),
    new RegExp(`\\b(?:prezzo|price|costo|cost|valore)\\b[^0-9]{0,24}${amount}`, "i")
  ];
  for (const pattern of patterns) {
    const match = source.match(pattern);
    if (match?.[1]) return normalizePrice(match[1]);
  }
  return "";
}

function normalizePrice(value) {
  let text = String(value || "").replace(/[^\d,.-]/g, "");
  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  else if (comma >= 0) text = text.replace(",", ".");
  const parsed = Number.parseFloat(text);
  if (!Number.isFinite(parsed) || parsed <= 0) return "";
  return Number.isInteger(parsed) ? String(parsed) : String(parsed).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function normalizeScannedItem(item) {
  return {
    itemNumber: item.itemNumber,
    itemId: item.itemId || item.itemNumber,
    title: cleanTitle(item.title),
    description: cleanText(item.description || "").slice(0, 10000),
    startPrice: item.startPrice || "",
    condition: cleanText(item.condition || ""),
    category: cleanText(item.category || ""),
    itemUrl: item.itemUrl || "",
    pictureUrls: item.pictureUrls || [],
    sourcePlatform: item.sourcePlatform || "",
    sourceLabel: item.sourceLabel || "",
    exportStatus: "pending",
    exportError: ""
  };
}

function summarizeDescription(text, title) {
  return cleanText(String(text || "")
    .split("\n")
    .filter(line => line && line !== title && !extractPrice(line) && !isNavigationTitle(line))
    .slice(0, 8)
    .join("\n"));
}

function isNavigationTitle(text) {
  return /^(home|accedi|registrati|messaggi|notifiche|salva|condividi|vedi dettagli|visualizza|apri|modifica|elimina)$/i.test(cleanText(text));
}

function bestText(current = "", next = "") {
  return cleanText(current).length >= cleanText(next).length ? cleanText(current) : cleanText(next);
}

function getVisibleText(element) {
  return cleanText(element?.innerText || element?.textContent || "");
}

function cleanText(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function cleanTitle(value) {
  return cleanText(value).replace(/^(modifica|edit|visualizza|view|apri|open)\s+/i, "").slice(0, 100);
}

function absoluteUrl(value) {
  try {
    if (!value) return "";
    return new URL(value, location.href).href;
  } catch {
    return "";
  }
}

function stableId(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `src-${(hash >>> 0).toString(36)}`;
}

function showReloadRequiredDialog() {
  document.getElementById("crb-reload-required-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "crb-reload-required-overlay";
  overlay.innerHTML = `
    <div class="crb-ios-alert" role="dialog" aria-modal="true" aria-labelledby="crb-reload-title">
      <div class="crb-ios-title" id="crb-reload-title">Ricarica la pagina e riprova</div>
      <div class="crb-ios-text">Dopo un aggiornamento di CronoBridge, la pagina aperta deve essere ricaricata prima dell'estrazione.</div>
      <div class="crb-ios-actions">
        <button class="crb-ios-primary" id="crbReloadNow">Ricarica</button>
        <button class="crb-ios-secondary" id="crbReloadCancel">Annulla</button>
      </div>
    </div>`;
  const style = document.createElement("style");
  style.textContent = `
    #crb-reload-required-overlay{position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(246,246,247,.42);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;color:#111214;}
    #crb-reload-required-overlay .crb-ios-alert{width:min(420px,calc(100vw - 44px));background:rgba(255,255,255,.88);border:1px solid rgba(0,0,0,.08);border-radius:26px;box-shadow:0 22px 70px rgba(0,0,0,.16),inset 0 1px 0 rgba(255,255,255,.72);padding:26px 24px 18px;text-align:center;animation:crbAlertIn .18s ease-out;}
    #crb-reload-required-overlay .crb-ios-title{font-size:18px;font-weight:800;line-height:1.22;margin-bottom:8px;letter-spacing:-.02em;}
    #crb-reload-required-overlay .crb-ios-text{font-size:14px;line-height:1.35;color:#555b63;margin-bottom:20px;}
    #crb-reload-required-overlay .crb-ios-actions{display:flex;gap:10px;justify-content:center;}
    #crb-reload-required-overlay button{appearance:none;border:0;border-radius:999px;padding:12px 24px;min-width:126px;font-weight:750;cursor:pointer;transition:transform .12s ease,filter .12s ease,background .12s ease;}
    #crb-reload-required-overlay button:hover{transform:translateY(-1px);filter:brightness(1.03);}
    #crb-reload-required-overlay .crb-ios-primary{background:#007aff;color:white;}
    #crb-reload-required-overlay .crb-ios-secondary{background:#f2f2f7;color:#ff3b30;}
    @keyframes crbAlertIn{from{opacity:0;transform:scale(.96) translateY(8px)}to{opacity:1;transform:scale(1) translateY(0)}}`;
  overlay.appendChild(style);
  document.documentElement.appendChild(overlay);
  overlay.querySelector("#crbReloadNow").addEventListener("click", () => location.reload());
  overlay.querySelector("#crbReloadCancel").addEventListener("click", () => overlay.remove());
}
