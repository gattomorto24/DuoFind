(() => {
  const STORAGE_KEY = "cronoBridgePreferences";
  const DEFAULTS = Object.freeze({
    loaderStyle: "classic",
    designStyle: "modern",
    theme: "light",
    boldText: false,
    textSize: "normal",
    ebayTabCloseSpeed: "standard",
    showVintedQueue: true,
    startVintedPanelsReduced: false
  });
  const allowed = {
    loaderStyle: ["classic", "modern"],
    designStyle: ["modern", "legacy"],
    theme: ["light", "dark"],
    textSize: ["small", "normal", "large"],
    ebayTabCloseSpeed: ["lightning", "fast", "standard", "careful"]
  };

  function normalize(value = {}) {
    const next = { ...DEFAULTS, ...(value || {}) };
    for (const [key, values] of Object.entries(allowed)) {
      if (!values.includes(next[key])) next[key] = DEFAULTS[key];
    }
    next.boldText = Boolean(next.boldText);
    next.showVintedQueue = next.showVintedQueue !== false;
    next.startVintedPanelsReduced = Boolean(next.startVintedPanelsReduced);
    return next;
  }

  function apply(value = {}) {
    const preferences = normalize(value);
    const root = document.documentElement;
    root.dataset.cbLoader = preferences.loaderStyle;
    root.dataset.cbDesign = preferences.designStyle;
    root.dataset.cbTheme = preferences.theme;
    root.dataset.cbTextSize = preferences.textSize;
    root.dataset.cbBoldText = String(preferences.boldText);
    return preferences;
  }

  window.CronoBridgePreferences = { STORAGE_KEY, DEFAULTS, normalize, apply };

  if (!globalThis.chrome?.storage?.local) {
    apply(DEFAULTS);
    return;
  }
  chrome.storage.local.get(STORAGE_KEY).then(saved => apply(saved[STORAGE_KEY])).catch(() => apply(DEFAULTS));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEY]) apply(changes[STORAGE_KEY].newValue);
  });
})();
