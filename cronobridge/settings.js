const $ = selector => document.querySelector(selector);
const preferencesApi = window.CronoBridgePreferences;
const STORAGE_KEY = preferencesApi.STORAGE_KEY;
let preferences = { ...preferencesApi.DEFAULTS };

initSettings();

async function initSettings() {
  const saved = await chrome.storage.local.get(STORAGE_KEY);
  preferences = preferencesApi.normalize(saved[STORAGE_KEY]);
  renderSettings();
  $("#settingsForm").addEventListener("change", saveFromForm);
  $("#resetPreferences").addEventListener("click", resetPreferences);
}

function renderSettings() {
  setRadio("loaderStyle", preferences.loaderStyle);
  setRadio("designStyle", preferences.designStyle);
  setRadio("theme", preferences.theme);
  $("#boldText").checked = preferences.boldText;
  $("#textSize").value = preferences.textSize;
  $("#ebayTabCloseSpeed").value = preferences.ebayTabCloseSpeed;
  $("#showVintedQueue").checked = preferences.showVintedQueue;
  $("#startVintedPanelsReduced").checked = preferences.startVintedPanelsReduced;
  preferencesApi.apply(preferences);
  setStatus("Le modifiche vengono salvate automaticamente.");
}

function setRadio(name, value) {
  const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
}

async function saveFromForm() {
  preferences = preferencesApi.normalize({
    loaderStyle: document.querySelector('input[name="loaderStyle"]:checked')?.value,
    designStyle: document.querySelector('input[name="designStyle"]:checked')?.value,
    theme: document.querySelector('input[name="theme"]:checked')?.value,
    boldText: $("#boldText").checked,
    textSize: $("#textSize").value,
    ebayTabCloseSpeed: $("#ebayTabCloseSpeed").value,
    showVintedQueue: $("#showVintedQueue").checked,
    startVintedPanelsReduced: $("#startVintedPanelsReduced").checked
  });
  preferencesApi.apply(preferences);
  await chrome.storage.local.set({ [STORAGE_KEY]: preferences });
  setStatus("Preferenze salvate.");
}

async function resetPreferences() {
  preferences = { ...preferencesApi.DEFAULTS };
  preferencesApi.apply(preferences);
  await chrome.storage.local.set({ [STORAGE_KEY]: preferences });
  renderSettings();
  setStatus("Ripristinati i valori consigliati.");
}

function setStatus(text) { $("#settingsStatus").textContent = text; }
