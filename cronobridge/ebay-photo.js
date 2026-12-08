const $ = selector => document.querySelector(selector);
const state = { ids: [], results: [], descriptionResults: [], running: false, stopped: false, zipBlob: null, descriptionCsvBlob: null };

const csvInput = $("#csvInput");
const startButton = $("#start");
const stopButton = $("#stop");
const stopNowButton = $("#stopNow");
const downloadButton = $("#downloadZip");
const startDescriptionsButton = $("#startDescriptions");
const downloadDescriptionsButton = $("#downloadDescriptions");

csvInput.addEventListener("change", handleCsvSelected);
startButton.addEventListener("click", collectPhotoLinks);
startDescriptionsButton.addEventListener("click", collectDescriptions);
stopButton.addEventListener("click", requestStop);
stopNowButton.addEventListener("click", requestStop);
downloadButton.addEventListener("click", downloadZip);
downloadDescriptionsButton.addEventListener("click", downloadDescriptions);

function requestStop() {
  if (!state.running) return;
  state.stopped = true;
  stopButton.disabled = true;
  if (stopNowButton) { stopNowButton.disabled = true; stopNowButton.textContent = "Fermo la raccolta..."; }
  setProgress("Fermo la raccolta...", "Conservo i risultati raccolti finora", 100);
}

async function handleCsvSelected(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const ids = extractItemIds(text);
    if (!ids.length) {
      state.ids = [];
      startButton.disabled = true;
      startDescriptionsButton.disabled = true;
      return setStatus("csvStatus", "Nel CSV non trovo la colonna \"Item number\" con ID validi.", true);
    }
    state.ids = ids;
    state.results = [];
    state.descriptionResults = [];
    state.zipBlob = null;
    state.descriptionCsvBlob = null;
    downloadButton.disabled = true;
    downloadDescriptionsButton.disabled = true;
    startButton.disabled = false;
    startDescriptionsButton.disabled = false;
    renderCounter(0);
    renderList();
    renderDescriptionList();
    setStatus("csvStatus", `${ids.length} inserzioni uniche trovate nel CSV. Premi "Raccogli i link foto".`);
  } catch (error) {
    setStatus("csvStatus", `Errore lettura CSV: ${error.message || error}`, true);
  }
}

async function collectDescriptions() {
  if (state.running || !state.ids.length) return;
  state.running = true;
  state.stopped = false;
  state.descriptionResults = [];
  state.descriptionCsvBlob = null;
  downloadDescriptionsButton.disabled = true;
  startButton.disabled = true;
  startDescriptionsButton.disabled = true;
  stopButton.disabled = false;
  if (stopNowButton) { stopNowButton.disabled = false; stopNowButton.textContent = "FERMA ORA"; }
  const total = state.ids.length;
  let processed = 0;
  showProgress("Ottengo le descrizioni...", `0/${total} inserzioni`, 0);
  renderCounter(0);

  let cursor = 0;
  const workers = Array.from({ length: 2 }, async () => {
    while (!state.stopped) {
      const index = cursor++;
      if (index >= total) break;
      const id = state.ids[index];
      const result = { id, description: "", status: "working", error: "" };
      state.descriptionResults[index] = result;
      renderDescriptionList();
      try {
        const response = await chrome.runtime.sendMessage({
          type: "REFRESH_EBAY_DESCRIPTION",
          item: { itemNumber: id, itemUrl: `https://www.ebay.it/itm/${id}` }
        });
        if (!response?.ok) throw new Error(response?.error || "Descrizione non trovata.");
        result.description = String(response.description || "").trim();
        result.status = result.description ? "done" : "empty";
      } catch (error) {
        result.status = "error";
        result.error = error.message || String(error);
      }
      processed++;
      renderCounter(processed);
      setProgress("Ottengo le descrizioni...", `${processed}/${total} inserzioni`, processed / total * 100);
      renderDescriptionList();
    }
  });
  await Promise.all(workers);

  state.running = false;
  stopButton.disabled = true;
  startButton.disabled = false;
  startDescriptionsButton.disabled = false;
  const filled = state.descriptionResults.filter(item => item && item.status !== "working");
  const withDescription = filled.filter(item => item.description).length;
  setProgress(state.stopped ? "Raccolta fermata" : "Raccolta completata", `${withDescription}/${filled.length} descrizioni trovate`, 100);
  hideProgress();
  if (!filled.length) {
    setStatus("descriptionStatus", "Nessuna inserzione elaborata: non c'è nulla da scaricare.", true);
    return;
  }
  state.descriptionCsvBlob = new Blob([buildDescriptionCsv(filled)], { type: "text/csv;charset=utf-8" });
  downloadDescriptionsButton.disabled = false;
  setStatus("descriptionStatus", `CSV pronto: ${filled.length} inserzioni, ${withDescription} descrizioni trovate. Premi "Scarica CSV descrizioni".`);
}

// eBay elenca una riga per ogni variante, quindi lo stesso ID compare piu volte:
// teniamo solo la prima occorrenza mantenendo l'ordine del CSV.
function extractItemIds(text) {
  const rows = parseCSV(text);
  if (!rows.length) return [];
  const headerIndex = rows.findIndex(row => row.some(cell => isItemNumberHeader(cell)));
  if (headerIndex < 0) return [];
  const column = rows[headerIndex].findIndex(cell => isItemNumberHeader(cell));
  const seen = new Set();
  const ids = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const id = String(row[column] ?? "").replace(/["']/g, "").match(/\d{8,15}/)?.[0];
    if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
  }
  return ids;
}

function isItemNumberHeader(cell) {
  return /^item\s*number$|^item\s*id$|^numero\s*oggetto$|^id\s*oggetto$/i.test(String(cell || "").replace(/^\uFEFF/, "").trim());
}

async function collectPhotoLinks() {
  if (state.running || !state.ids.length) return;
  state.running = true;
  state.stopped = false;
  state.results = [];
  state.zipBlob = null;
  downloadButton.disabled = true;
  downloadDescriptionsButton.disabled = true;
  startButton.disabled = true;
  startDescriptionsButton.disabled = true;
  stopButton.disabled = false;
  if (stopNowButton) { stopNowButton.disabled = false; stopNowButton.textContent = "FERMA ORA"; }
  const total = state.ids.length;
  let processed = 0;
  showProgress("Raccolgo i link foto...", `0/${total} inserzioni`, 0);
  renderCounter(0);

  // Il motore eBay apre schede temporanee (max 2 in parallelo): usiamo la stessa
  // concorrenza cosi non sovraccarichiamo eBay e la coda scorre in modo stabile.
  let cursor = 0;
  const workers = Array.from({ length: 2 }, async () => {
    while (!state.stopped) {
      const index = cursor++;
      if (index >= total) break;
      const id = state.ids[index];
      const result = { id, urls: [], status: "working", error: "" };
      state.results[index] = result;
      renderList();
      try {
        const response = await chrome.runtime.sendMessage({
          type: "DISCOVER_EBAY_IMAGES",
          url: `https://www.ebay.it/itm/${id}`
        });
        if (!response?.ok) throw new Error(response?.error || "Nessun dato ricevuto da eBay.");
        result.urls = cleanLinks(response.urls || []);
        result.status = result.urls.length ? "done" : "empty";
      } catch (error) {
        result.status = "error";
        result.error = error.message || String(error);
      }
      processed++;
      renderCounter(processed);
      setProgress("Raccolgo i link foto...", `${processed}/${total} inserzioni`, processed / total * 100);
      renderList();
    }
  });
  await Promise.all(workers);

  state.running = false;
  stopButton.disabled = true;
  startButton.disabled = false;
  startDescriptionsButton.disabled = false;
  const withPhotos = state.results.filter(item => item?.urls?.length).length;
  setProgress(state.stopped ? "Raccolta fermata" : "Raccolta completata", `${withPhotos}/${total} inserzioni con foto`, 100);
  hideProgress();
  await buildZip();
}

function cleanLinks(urls) {
  return [...new Set(
    urls
      .map(url => String(url || "").trim())
      .filter(url => /^https?:\/\//i.test(url))
  )];
}

async function buildZip() {
  // Se l'utente ferma la raccolta, alcune inserzioni restano in stato "working":
  // le escludiamo e teniamo solo quelle davvero completate finora.
  const filled = state.results.filter(item => item && item.status !== "working");
  if (!filled.length) {
    setStatus("zipStatus", "Nessuna inserzione elaborata: non c'è nulla da scaricare.", true);
    return;
  }
  const entries = [];
  for (const item of filled) {
    const lines = item.urls.length ? item.urls.join("\n") : "Nessuna foto trovata per questa inserzione.";
    const blob = new Blob([lines + "\n"], { type: "text/plain" });
    entries.push(await zipPrepareEntry(`${item.id}/link-immagini.txt`, blob));
  }
  state.zipBlob = zipCreateBlob(entries);
  downloadButton.disabled = false;
  const totalPhotos = filled.reduce((sum, item) => sum + item.urls.length, 0);
  setStatus("zipStatus", `ZIP pronto: ${filled.length} cartelle, ${totalPhotos} link foto in totale. Premi "Scarica ZIP".`);
}

function downloadZip() {
  if (!state.zipBlob) return;
  const url = URL.createObjectURL(state.zipBlob);
  const anchor = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `ebay-link-foto-${stamp}.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function buildDescriptionCsv(results) {
  const rows = [["ID", "Description"], ...results.map(item => [item.id, item.description || ""] )];
  return "\uFEFF" + rows.map(row => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function downloadDescriptions() {
  if (!state.descriptionCsvBlob) return;
  const url = URL.createObjectURL(state.descriptionCsvBlob);
  const anchor = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `ebay-descriptions-${stamp}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function renderCounter(processed) {
  $("#counter").textContent = `${processed} / ${state.ids.length}`;
}

function renderList() {
  const list = $("#list");
  if (!list) return;
  list.innerHTML = "";
  for (let index = 0; index < state.ids.length; index++) {
    const id = state.ids[index];
    const result = state.results[index];
    const row = document.createElement("div");
    row.className = "listRow";
    const label = statusLabel(result);
    row.textContent = `${id} — ${label}`;
    list.appendChild(row);
  }
}

function renderDescriptionList() {
  const list = $("#descriptionList");
  if (!list) return;
  list.innerHTML = "";
  for (let index = 0; index < state.ids.length; index++) {
    const id = state.ids[index];
    const result = state.descriptionResults[index];
    const row = document.createElement("div");
    row.className = "listRow";
    row.textContent = `${id} — ${descriptionStatusLabel(result)}`;
    list.appendChild(row);
  }
}

function descriptionStatusLabel(result) {
  if (!result) return "in attesa";
  if (result.status === "working") return "in corso...";
  if (result.status === "error") return `errore: ${result.error}`;
  if (result.status === "empty") return "nessuna descrizione trovata";
  return `${result.description.length} caratteri`;
}

function statusLabel(result) {
  if (!result) return "in attesa";
  if (result.status === "working") return "in corso...";
  if (result.status === "error") return `errore: ${result.error}`;
  if (result.status === "empty") return "nessuna foto trovata";
  return `${result.urls.length} foto`;
}

function setStatus(id, text, error = false) {
  const node = $(`#${id}`);
  if (!node) return;
  node.textContent = text;
  node.classList.toggle("error", error);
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
  const line = text.split(/\r\n|\n|\r/, 1)[0], options = [";", ",", "\t"];
  return options.sort((a, b) => line.split(b).length - line.split(a).length)[0];
}
