const $ = selector => document.querySelector(selector);
let archiveRecords = [];
const archiveThumbCache = new Map();
let archiveThumbHydrationRunning = false;
const PLATFORMS = {
  vinted: { label: "Vinted", newItemUrl: "https://www.vinted.it/items/new" },
  subito: { label: "Subito", newItemUrl: "https://www.subito.it/vendere/" },
  facebook: { label: "Facebook Marketplace", newItemUrl: "https://www.facebook.com/marketplace/create/item" }
};

initArchive();

async function initArchive() {
  archiveRecords = await CronoBridgeArchive.getArchiveRecords();
  renderArchive();
}

$("#exportArchive").addEventListener("click", async () => {
  const blob = new Blob([JSON.stringify(await CronoBridgeArchive.getArchiveRecords(), null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `cronobridge-4-2-archivio-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
});

$("#importPublishedQueue").addEventListener("click", async () => {
  showProgress("Importo dalla coda...", "Cerco annunci pubblicati", 15);
  const { queue = [], targetPlatform = "marketplace" } = await chrome.storage.local.get(["queue", "targetPlatform"]);
  const published = queue
    .map((item, index) => ({ item, index }))
    .filter(entry => entry.item?.status === "published");
  for (let i = 0; i < published.length; i++) {
    const entry = published[i];
    setProgress("Importo dalla coda...", `${i + 1}/${published.length}`, published.length ? (i + 1) / published.length * 100 : 100);
    await CronoBridgeArchive.saveArchiveRecord(entry.item, {
      platform: targetPlatform,
      status: "published",
      index: entry.index,
      completedAt: entry.item.completedAt || new Date().toISOString()
    });
  }
  archiveRecords = await CronoBridgeArchive.getArchiveRecords();
  renderArchive();
  hideProgress(550);
  setStatus(`Importati ${published.length} annunci pubblicati dalla coda.`);
});

$("#clearArchive").addEventListener("click", async () => {
  if (!confirm("Vuoi svuotare l'archivio dei pubblicati? Gli annunci su Vinted non vengono toccati.")) return;
  showProgress("Pulizia archivio...", "Rimuovo record locali", 50);
  await chrome.storage.local.set({ [CronoBridgeArchive.ARCHIVE_KEY]: [] });
  archiveRecords = [];
  setProgress("Archivio svuotato", "Completato", 100);
  hideProgress(450);
  renderArchive();
});

["archiveSearch", "platformFilter", "sortArchive", "archiveLimit", "archiveDensity"].forEach(id => {
  $(`#${id}`).addEventListener("input", renderArchive);
});

document.addEventListener("click", async event => {
  const optionsMenu = $("#archiveOptionsMenu");
  if (optionsMenu?.open && !event.target.closest("#archiveOptionsMenu")) optionsMenu.open = false;
  const button = event.target.closest("[data-publish-archive]");
  if (!button) return;
  const record = archiveRecords.find(entry => entry.external_key === button.dataset.publishArchive);
  if (!record) return;
  const card = button.closest(".archiveItem");
  const platform = card?.querySelector("[data-publish-platform]")?.value || record.platform || "vinted";
  await publishArchiveRecord(record, platform);
});

function renderArchive() {
  const query = $("#archiveSearch").value.trim().toLowerCase();
  const platform = $("#platformFilter").value;
  const sort = $("#sortArchive").value;
  const limit = $("#archiveLimit").value;
  const density = $("#archiveDensity").value || "dense";
  let records = archiveRecords.filter(record => {
    if (platform && record.platform !== platform) return false;
    const haystack = [
      record.title,
      record.description,
      record.brand,
      record.category_final,
      record.condition,
      record.platform
    ].join(" ").toLowerCase();
    return !query || haystack.includes(query);
  });
  records = sortRecords(records, sort);
  const total = records.length;
  const visibleRecords = limit === "all" ? records : records.slice(0, Number(limit) || 24);
  $("#archiveCounter").textContent = String(total);
  $("#archiveVisibleCounter").textContent = `${visibleRecords.length} di ${total} visibili`;
  const list = $("#archiveList");
  list.className = `archiveList is-${density}`;
  list.innerHTML = visibleRecords.length ? visibleRecords.map(renderRecord).join("") : `
    <section class="card archiveEmpty">
      <h2>Nessun annuncio archiviato</h2>
      <p class="muted">Quando un annuncio viene segnato come pubblicato, CronoBridge lo salva qui automaticamente.</p>
    </section>`;
  hydrateArchiveThumbnails(visibleRecords);
}

function renderRecord(record) {
  const image = firstArchiveImageUrl(record);
  const archiveImageKey = firstArchiveImageKey(record);
  const metadata = record.metadata || {};
  const params = record.parametri || {};
  const fields = [
    ["Piattaforma", platformLabel(record.platform)],
    ["Stato", record.status],
    ["Prezzo", formatPrice(record.price, record.currency)],
    ["Categoria", record.category_final || (record.category_path || []).join(" > ")],
    ["Condizione", record.condition],
    ["Brand", record.brand],
    ["Taglia", record.size],
    ["Colore", record.color],
    ["Materiale", record.material],
    ["Pacco", record.package_size],
    ["ISBN", metadata.isbn || params.isbn],
    ["Pubblicato", formatDate(record.published_at)]
  ].filter(([, value]) => value);
  return `
    <article class="card archiveItem">
      <div class="archiveItemMain">
        <div class="archiveThumb"${archiveImageKey ? ` data-archive-thumb-key="${escapeAttr(archiveImageKey)}"` : ""}>
          ${renderArchiveThumbContent(image || archiveThumbCache.get(archiveImageKey), archiveImageKey, record.platform)}
        </div>
        <div>
          <div class="eyebrow">${escapeHtml(platformLabel(record.platform))}</div>
          <h2>${escapeHtml(record.title || "Senza titolo")}</h2>
          <p class="muted">${escapeHtml((record.description || "").slice(0, 260))}</p>
        </div>
      </div>
      <div class="archiveMetaGrid">
        ${fields.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}
      </div>
      <div class="row archivePublishRow">
        <select data-publish-platform>
          ${Object.entries(PLATFORMS).map(([key, platform]) => `<option value="${key}"${key === record.platform ? " selected" : ""}>${escapeHtml(platform.label)}</option>`).join("")}
        </select>
        <button class="primary" data-publish-archive="${escapeAttr(record.external_key)}">Pubblica qui</button>
      </div>
      <details class="archiveDetails">
        <summary>Metadati completi</summary>
        <pre>${escapeHtml(JSON.stringify(record, null, 2))}</pre>
      </details>
    </article>`;
}

function renderArchiveThumbContent(image, archiveImageKey, platform) {
  if (image) return `<img src="${escapeAttr(image)}" alt="">`;
  return `<span>${escapeHtml(archiveImageKey ? "Carico foto" : platform || "CB")}</span>`;
}

async function hydrateArchiveThumbnails(records) {
  if (archiveThumbHydrationRunning) return;
  const keys = [...new Set(records.map(firstArchiveImageKey).filter(key => key && !archiveThumbCache.has(key)))];
  if (!keys.length) return;
  archiveThumbHydrationRunning = true;
  try {
    for (const key of keys) {
      const dataUrl = await readArchiveImageDataUrl(key);
      if (!dataUrl) continue;
      archiveThumbCache.set(key, dataUrl);
      document.querySelectorAll("[data-archive-thumb-key]").forEach(node => {
        if (node.dataset.archiveThumbKey !== key) return;
        node.innerHTML = `<img src="${escapeAttr(dataUrl)}" alt="">`;
      });
    }
  } finally {
    archiveThumbHydrationRunning = false;
  }
}

async function readArchiveImageDataUrl(key) {
  if (!key) return "";
  if (archiveThumbCache.has(key)) return archiveThumbCache.get(key);
  try {
    if (typeof evaOpenArchiveDB === "function") {
      const db = await evaOpenArchiveDB();
      const blob = await new Promise((resolve, reject) => {
        const tx = db.transaction(EVA_ARCHIVE_STORE, "readonly");
        const request = tx.objectStore(EVA_ARCHIVE_STORE).get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
      db.close();
      if (blob) return blobToDataUrl(blob);
    }
    const result = await chrome.runtime.sendMessage({ type: "FETCH_ARCHIVE_IMAGE", key });
    return result?.ok ? result.dataUrl || "" : "";
  } catch (error) {
    console.warn("CronoBridge: preview foto archivio non disponibile", error);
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

async function publishArchiveRecord(record, platformKey) {
  const platform = PLATFORMS[platformKey] || PLATFORMS.vinted;
  showProgress("Preparo pubblicazione...", `Apro ${platform.label}`, 35);
  const { queue = [] } = await chrome.storage.local.get("queue");
  const item = archiveRecordToQueueItem(record, platformKey);
  const nextQueue = [item, ...queue.filter(entry => entry.key !== item.key)];
  await chrome.storage.local.set({
    queue: nextQueue,
    cursor: 0,
    targetPlatform: platformKey,
    workflowState: "preparing"
  });
  setProgress("Pagina in apertura", platform.label, 100);
  hideProgress(400);
  chrome.tabs.create({ url: platform.newItemUrl });
}

function archiveRecordToQueueItem(record, platformKey) {
  const params = record.parametri || {};
  const imageUrls = firstArchiveImageUrl(record) ? recordImageUrls(record) : [];
  return {
    key: `archive-${Date.now()}-${safeKey(record.external_key)}`,
    itemId: record.metadata?.itemId || record.external_key,
    ebayUrl: record.source_url || "",
    title: record.title || params.title || "Annuncio archivio",
    description: record.description || params.description || "",
    originalPrice: String(record.original_price || record.price || ""),
    calibratedPrice: "",
    price: String(record.price || record.original_price || ""),
    priceMode: "original",
    sourceCondition: record.condition || params.condition || "",
    sourceCategory: record.category_final || "",
    imageUrls,
    archiveImageKeys: recordArchiveImageKeys(record),
    parametri: params,
    categoryPath: normalizeCategoryPath(record.category_path?.length ? record.category_path : record.category_final),
    vintedCondition: record.condition || params.condition || "Buone",
    targetPlatform: platformKey,
    status: "pending",
    restoredFromArchiveAt: new Date().toISOString()
  };
}

function sortRecords(records, sort) {
  const copy = [...records];
  if (sort === "oldest") return copy.sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)));
  if (sort === "priceDesc") return copy.sort((a, b) => Number(b.price || 0) - Number(a.price || 0));
  if (sort === "priceAsc") return copy.sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
  if (sort === "platform") return copy.sort((a, b) => String(a.platform).localeCompare(String(b.platform)) || String(b.published_at).localeCompare(String(a.published_at)));
  return copy.sort((a, b) => String(b.published_at || b.updated_at).localeCompare(String(a.published_at || a.updated_at)));
}

function setStatus(text) { $("#archiveStatus").textContent = text; }
function platformLabel(value) {
  return ({ vinted: "Vinted", subito: "Subito", facebook: "Facebook Marketplace" })[value] || value || "Marketplace";
}
function normalizeCategoryPath(value) {
  if (Array.isArray(value)) return value.map(part => String(part || "").trim()).filter(Boolean);
  return String(value || "").split(/\s*(?:>|->|\/|\|)\s*/).map(part => part.trim()).filter(Boolean);
}
function mergeUnique(values) {
  return [...new Set((values || []).filter(Boolean))];
}
function firstArchiveImageUrl(record) {
  return recordImageUrls(record)[0] || "";
}
function recordImageUrls(record) {
  const metadata = record.metadata || {};
  const params = record.parametri || {};
  return mergeUnique([
    ...arrayValue(record.uploaded_image_urls),
    ...arrayValue(record.uploadedImageUrls),
    ...arrayValue(record.image_urls),
    ...arrayValue(record.imageUrls),
    ...arrayValue(metadata.uploaded_image_urls),
    ...arrayValue(metadata.uploadedImageUrls),
    ...arrayValue(metadata.image_urls),
    ...arrayValue(metadata.imageUrls),
    ...arrayValue(params.uploaded_image_urls),
    ...arrayValue(params.uploadedImageUrls),
    ...arrayValue(params.image_urls),
    ...arrayValue(params.imageUrls),
    ...arrayValue(params.foto),
    ...arrayValue(params.photo)
  ]).filter(value => /^(?:https?:|data:|blob:|chrome-extension:)/i.test(value));
}
function firstArchiveImageKey(record) {
  return recordArchiveImageKeys(record)[0] || "";
}
function recordArchiveImageKeys(record) {
  const metadata = record.metadata || {};
  const params = record.parametri || {};
  return mergeUnique([
    ...arrayValue(record.archive_image_keys),
    ...arrayValue(record.archiveImageKeys),
    ...arrayValue(metadata.archive_image_keys),
    ...arrayValue(metadata.archiveImageKeys),
    ...arrayValue(params.archive_image_keys),
    ...arrayValue(params.archiveImageKeys)
  ]);
}
function arrayValue(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value.map(item => String(item || "").trim()).filter(Boolean);
  if (typeof value === "string") return value.split(/\s*(?:\n|,|\|)\s*/).map(item => item.trim()).filter(Boolean);
  return [];
}
function safeKey(value) {
  return String(value || "annuncio").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "annuncio";
}
function formatPrice(value, currency = "EUR") {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return "";
  const clean = Number.isInteger(parsed) ? String(parsed) : String(Math.round(parsed * 100) / 100).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
  return `${clean} ${currency || "EUR"}`;
}
function formatDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("it-IT");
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
function escapeHtml(value) { const div = document.createElement("div"); div.textContent = value || ""; return div.innerHTML; }
function escapeAttr(value) { return escapeHtml(value).replaceAll('"', "&quot;"); }
