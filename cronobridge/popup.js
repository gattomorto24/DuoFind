const summary = document.querySelector("#summary");
const messageBox = document.querySelector("#message");
const PLATFORMS = {
  vinted: { label: "Vinted", query: "https://www.vinted.it/*", newItemUrl: "https://www.vinted.it/items/new" },
  subito: { label: "Subito", query: "https://www.subito.it/*", newItemUrl: "https://www.subito.it/vendere/" },
  facebook: { label: "Facebook Marketplace", query: "https://*.facebook.com/*", newItemUrl: "https://www.facebook.com/marketplace/create/item" }
};

refresh();

const restoreBtn = document.querySelector("#restoreWindows");
if (restoreBtn) restoreBtn.addEventListener("click", async () => {
  showProgress("Ripristino finestre...", "Cerco le pagine marketplace aperte", 18);
  const platform = await getTargetPlatform();
  await chrome.storage.local.set({ cronoBridgeWindowsClosed: false, targetPlatform: platform.key });
  let tabs = await chrome.tabs.query({ url: platform.query });
  if (!tabs.length) {
    setProgress("Ripristino finestre...", `Apro ${platform.label}`, 50);
    const tab = await chrome.tabs.create({ url: `${platform.newItemUrl}?cronobridge_restore=${Date.now()}` });
    tabs = [tab];
  }
  setProgress("Ripristino finestre...", `Ripristino pannelli su ${platform.label}`, 72);
  for (const tab of tabs) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "CRONOBRIDGE_RESTORE_WINDOWS" });
    } catch {
      try { await chrome.tabs.reload(tab.id); } catch {}
    }
  }
  setProgress("Finestre ripristinate", platform.label, 100);
  hideProgress(500);
  showMessage(`Finestre CronoBridge ripristinate su ${platform.label}.`);
});

document.querySelector("#exporter").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/exporter.html") });
});

document.querySelector("#dashboard").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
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

document.querySelector("#next").addEventListener("click", async () => {
  showProgress("Preparo annuncio...", "Controllo la coda", 18);
  const { queue = [], cursor = 0 } = await chrome.storage.local.get(["queue", "cursor"]);
  if (!queue[cursor]) {
    setProgress("Apro dashboard", "Nessun annuncio pronto in coda", 100);
    hideProgress(350);
    chrome.tabs.create({ url: chrome.runtime.getURL("cronobridge/dashboard.html") });
    return;
  }
  const platform = await getTargetPlatform();
  setProgress("Preparo annuncio...", `Apro ${platform.label}`, 72);
  await chrome.storage.local.set({ workflowState: "preparing", targetPlatform: platform.key });
  setProgress("Pagina in apertura", platform.label, 100);
  hideProgress(350);
  chrome.tabs.create({ url: platform.newItemUrl });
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

async function showReloadDialogOnSource(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "CRONOBRIDGE_RELOAD_REQUIRED_DIALOG" });
  } catch {
    try { await chrome.tabs.reload(tabId); } catch {}
  }
}
