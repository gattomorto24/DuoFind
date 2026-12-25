(() => {
  if (window.__ebayVintedAssistantLoaded) return;
  window.__ebayVintedAssistantLoaded = true;

  let busy = false;
  let panelsSuppressed = false;
  let lastPath = location.pathname;
  const queueThumbnailCache = new Map();
  let thumbnailHydrationRunning = false;
  const PLATFORM_CONFIG = {
    vinted: {
      label: "Vinted",
      photoLimit: 20,
      hostPattern: /(^|\.)vinted\.it$/i,
      newItemUrl: "https://www.vinted.it/items/new",
      newItemPath: /\/items\/(new|add|create)/i,
      nextText: "Compila i dettagli manuali su Vinted, poi pubblica tu.",
      preparingText: "Sto compilando foto, titolo, descrizione, prezzo e categoria...",
      warning: "Compilo solo foto, titolo, descrizione, prezzo e categoria. Condizione, brand, colori e spedizione restano manuali.",
      doneText: "Foto, titolo, descrizione, prezzo e categoria compilati. Controlla il resto e pubblica da Vinted."
    },
    subito: {
      label: "Subito",
      photoLimit: 6,
      hostPattern: /(^|\.)subito\.it$/i,
      newItemUrl: "https://www.subito.it/vendere/",
      newItemPath: /(\/vendere|\/ai\/form|\/inserisci-annuncio|\/vendi|\/sell|\/annunci\/nuovo|\/nuovo-annuncio)/i,
      nextText: "Controlla i dettagli richiesti da Subito, poi pubblica tu.",
      preparingText: "Sto compilando titolo, descrizione, prezzo e foto su Subito...",
      warning: "Subito puo chiedere categoria, localita, spedizione o altri dettagli: controllali prima di pubblicare.",
      doneText: "Campi base compilati su Subito. Controlla categoria, localita, spedizione e pubblica tu."
    },
    facebook: {
      label: "Facebook Marketplace",
      photoLimit: 10,
      hostPattern: /(^|\.)facebook\.com$|(^|\.)web\.facebook\.com$/i,
      newItemUrl: "https://www.facebook.com/marketplace/create/item",
      newItemPath: /\/marketplace\/create/i,
      nextText: "Controlla i dettagli richiesti da Facebook Marketplace, poi pubblica tu.",
      preparingText: "Sto compilando titolo, descrizione, prezzo e foto su Facebook Marketplace...",
      warning: "Facebook puo chiedere categoria, luogo, disponibilita e altri dettagli: controllali prima di pubblicare.",
      doneText: "Campi base compilati su Facebook Marketplace. Controlla categoria, luogo e pubblica tu."
    }
  };
  const currentPlatform = detectPlatform();
  let extensionContextAlive = true;
  const VINTED_DETAIL_FIELDS = {
    brand: {
      labels: ["brand", "marca"],
      inputs: [
        'input[data-testid="category-brand-input"]',
        'input[data-testid^="category-brand-"][data-testid$="-input"]',
        'input#brand',
        'input[name="brand"]'
      ],
      contents: [
        '[data-testid="category-brand-content"]',
        '[data-testid="category-brand-dropdown-content"]',
        '[data-testid^="category-brand-"][data-testid$="-content"]'
      ]
    },
    condition: {
      labels: ["condizioni", "condizione", "condition"],
      inputs: [
        'input[data-testid="category-condition-single-list-input"]',
        'input[data-testid^="category-condition-"][data-testid$="-input"]',
        'input#condition',
        'input[name="condition"]'
      ],
      contents: [
        '[data-testid="category-condition-single-list-content"]',
        '[data-testid^="category-condition-"][data-testid$="-content"]'
      ]
    },
    colors: {
      labels: ["colori", "colore", "colors", "colour"],
      inputs: [
        'input[data-testid="category-color-multi-list-input"]',
        'input[data-testid="category-colors-multi-list-input"]',
        'input[data-testid^="category-color-"][data-testid$="-input"]',
        'input[data-testid*="color" i]',
        'input#color',
        'input#colors',
        'input[name="color"]',
        'input[name="colors"]'
      ],
      contents: [
        '[data-testid="category-color-multi-list-content"]',
        '[data-testid="category-colors-multi-list-content"]',
        '[data-testid^="category-color-"][data-testid$="-content"]'
      ]
    },
    size: {
      labels: ["taglia", "misura", "size"],
      inputs: [
        'input[data-testid*="size"][data-testid$="-input"]',
        'input#size',
        'input[name="size"]'
      ],
      contents: [
        '[data-testid*="size"][data-testid$="-content"]'
      ]
    },
    material: {
      labels: ["materiale", "materiali", "material"],
      inputs: [
        'input[data-testid*="material"][data-testid$="-input"]',
        'input#material',
        'input[name="material"]'
      ],
      contents: [
        '[data-testid*="material"][data-testid$="-content"]'
      ]
    },
    packageSize: {
      labels: ["dimensione pacco", "dimensione del pacco", "dimensioni pacco", "dimensioni del pacco", "pacco", "package size", "parcel size"],
      inputs: [
        'input[data-testid*="package-size" i]',
        'button[data-testid*="package-size" i]',
        '[role="combobox"][data-testid*="package-size" i]',
        'input[data-testid*="parcel-size" i]',
        'button[data-testid*="parcel-size" i]',
        '[role="combobox"][data-testid*="parcel-size" i]',
        'input[data-testid*="package"][data-testid$="-input"]',
        'input[data-testid*="shipment"][data-testid$="-input"]',
        'input[data-testid*="shipping"][data-testid$="-input"]',
        'input[name*="package" i]',
        'input[name*="parcel" i]'
      ],
      contents: [
        '[data-testid*="package-size" i][data-testid*="content" i]',
        '[data-testid*="parcel-size" i][data-testid*="content" i]',
        '[data-testid*="package"][data-testid$="-content"]',
        '[data-testid*="shipment"][data-testid$="-content"]',
        '[data-testid*="shipping"][data-testid$="-content"]'
      ]
    },
    bookLanguage: {
      labels: ["lingua", "lingua del libro", "language", "book language"],
      exactLabel: true,
      inputs: [
        '#language_book',
        ':is(input, button, select, [role="combobox"])[data-testid*="language" i]:not([data-testid*="search" i])',
        ':is(input, button, select, [role="combobox"]):is([name="language"], [name="language_id"], [id="language"], [id="book_language"])',
        ':is(input, button, select, [role="combobox"]):is([placeholder="Seleziona una lingua" i], [aria-label="Seleziona una lingua" i], [placeholder="Select a language" i], [aria-label="Select a language" i])'
      ],
      contents: ['[data-testid*="language" i][data-testid*="content" i]']
    },
    isbn: {
      labels: ["isbn", "codice isbn"],
      textOnly: true,
      inputs: [
        'input[name*="isbn" i]',
        'input[id*="isbn" i]',
        'input[placeholder*="isbn" i]',
        'input[aria-label*="isbn" i]',
        'input[data-testid*="isbn" i]'
      ],
      contents: []
    }
  };
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "CRONOBRIDGE_RESTORE_WINDOWS") {
      try {
        panelsSuppressed = false;
        safeAsync(chrome.storage.local.set({ cronoBridgeWindowsClosed: false, cronoBridgeWindowState: {} }).then(() => boot()));
      } catch (error) {
        handleExtensionContextError(error);
      }
      sendResponse?.({ ok: true });
      return true;
    }
  });
  chrome.storage.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.cronoBridgePreferences || changes.cronoBridgeWindowsClosed || changes.cronoBridgeWindowState) safeBoot();
  });

  safeBoot();
  setInterval(() => {
    if (!hasExtensionContext()) return;
    try {
      if (location.pathname !== lastPath) { lastPath = location.pathname; safeBoot(); }
      else ensurePanel();
    } catch (error) {
      handleExtensionContextError(error);
    }
  }, 1200);

  async function boot() {
    if (!hasExtensionContext()) return;
    const data = await chrome.storage.local.get(["queue", "cursor", "workflowState", "fixedCategoryPath", "fixedIsbn", "targetPlatform", "cronoBridgeWindowsClosed", "cronoBridgeWindowState", "cronoBridgePreferences", "cronoBridgeAutopilot"]);
    if (panelsSuppressed || data.cronoBridgeWindowsClosed) return removePanels();
    // Con il pilota automatico i riquadri manuali («Avanti») si nascondono.
    if (data.cronoBridgeAutopilot?.running) return removePanels();
    if (data.targetPlatform && data.targetPlatform !== currentPlatform.key) return removePanels();
    const queue = data.queue || [];
    if (!queue.length) return removePanels();
    let cursor = Number.isInteger(data.cursor) && queue[data.cursor] ? data.cursor : Math.max(0, queue.findIndex(entry => entry.status === "pending"));
    const item = queue[cursor];
    if (!item) return removePanels();
    if (cursor !== data.cursor) await chrome.storage.local.set({ cursor });
    const fixedCategoryPath = normalizeCategoryPath(data.fixedCategoryPath);
    const preferences = data.cronoBridgePreferences || {};
    renderPanel(item, cursor, queue.length, data.workflowState || "idle", fixedCategoryPath, cleanIsbn(data.fixedIsbn || item.parametri?.isbn));
    if (preferences.showVintedQueue !== false) renderQueuePanel(queue, cursor);
    else document.querySelector("#eva-queue-panel")?.remove();
    applySavedWindowState(data.cronoBridgeWindowState || {}, preferences);
    applyOverlayPreferences(preferences);
    ensurePriceCalculatorButton();
    ensureFieldRefillButtons();
    // CronoBridge 4.2: modalita assistita; pannelli ripristinabili e ridimensionabili.
    if (isNewItemPage() && data.workflowState === "preparing" && !busy && !subitoLandingAlreadyPrepared(item)) {
      if (shouldSkipAutoPrepare(item, cursor)) {
        await chrome.storage.local.set({ workflowState: "awaiting_human" });
        showPanelNotice("Compilazione gia eseguita per questo annuncio. Premi Compila solo se vuoi rifarla.");
        return;
      }
      prepare(item, "Varie", fixedCategoryPath);
    }
  }

  function detectPlatform() {
    const hostname = location.hostname;
    const key = Object.keys(PLATFORM_CONFIG).find(name => PLATFORM_CONFIG[name].hostPattern.test(hostname)) || "vinted";
    return { key, ...PLATFORM_CONFIG[key] };
  }

  function newItemUrl(extra = {}) {
    const url = new URL(currentPlatform.newItemUrl);
    for (const [key, value] of Object.entries(extra)) url.searchParams.set(key, value);
    return url.toString();
  }

  function isNewItemPage() { return currentPlatform.newItemPath.test(location.pathname); }
  // Duo AI può chiedere più o meno foto (Vinted ne accetta fino a 20).
  let photoLimitOverride = 0;
  function platformPhotoLimit() { return photoLimitOverride || currentPlatform.photoLimit || 10; }
  function marketplaceFormReady() {
    if (currentPlatform.key === "subito" && isSubitoSellLandingPage()) return Boolean(findSubitoLandingTitleInput());
    const selectors = currentPlatform.key === "vinted"
      ? [
          'input[data-testid*="title" i]',
          'input[data-testid="catalog-select-dropdown-input"]',
          'input[data-testid="add-photos-input"][type="file"]'
        ]
      : currentPlatform.key === "facebook"
        ? [
            'input[aria-label*="titolo" i]',
            'input[aria-label*="title" i]',
            'input[aria-label*="prezzo" i]',
            'input[aria-label*="price" i]',
            'input[type="file"][accept*="image" i]'
          ]
        : [
            'input[name="ad_name"]',
            'input[name*="title" i]',
            'input[name*="subject" i]',
            'textarea[name*="description" i]',
            'input[type="file"][accept*="image" i]'
          ];
    return selectors.some(selector => [...document.querySelectorAll(selector)]
      .some(element => !element.disabled && !element.closest("#eva-panel,#eva-queue-panel")));
  }
  async function waitForMarketplaceForm(timeout = 10000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (marketplaceFormReady()) return true;
      await wait(200);
    }
    return marketplaceFormReady();
  }
  function subitoLandingSessionKey(item) { return `cronoBridgeSubitoLandingDone:${item.key || item.itemId || ""}`; }
  function subitoLandingAlreadyPrepared(item) {
    return currentPlatform.key === "subito" && isSubitoSellLandingPage() && sessionStorage.getItem(subitoLandingSessionKey(item)) === "1";
  }
  function prepareSignature(item, cursor) {
    return [
      currentPlatform.key,
      cursor,
      item.key || item.itemId || item.itemNumber || item.title || "annuncio",
      location.pathname
    ].join("|");
  }
  function shouldSkipAutoPrepare(item, cursor) {
    const signature = prepareSignature(item, cursor);
    if (item.lastPrepareSignature !== signature) return false;
    if (item.lastPrepareCompletedAt) return true;
    const started = Date.parse(item.lastPrepareStartedAt || "");
    return Number.isFinite(started) && Date.now() - started < 90000;
  }
  function hasExtensionContext() {
    return Boolean(extensionContextAlive && globalThis.chrome.runtime.id && globalThis.chrome.storage.local);
  }

  function handleExtensionContextError(error) {
    const text = String(error.message || error || "");
    if (/Extension context invalidated|context invalidated|Receiving end does not exist/i.test(text)) {
      extensionContextAlive = false;
      removePanels();
      return true;
    }
    return false;
  }

  function safeAsync(promise) {
    Promise.resolve(promise).catch(error => {
      if (!handleExtensionContextError(error)) console.warn("CronoBridge 4.2:", error);
    });
  }

  function safeBoot() {
    safeAsync(boot());
  }

  function ensurePanel() {
    if (!hasExtensionContext()) return;
    if (panelsSuppressed) return removePanels();
    chrome.storage.local.get(["cronoBridgeWindowsClosed", "cronoBridgePreferences"])
      .then(data => {
        if (data.cronoBridgeWindowsClosed) return removePanels();
        const needsQueue = data.cronoBridgePreferences?.showVintedQueue !== false;
        if (!document.querySelector("#eva-panel") || (needsQueue && !document.querySelector("#eva-queue-panel"))) return safeBoot();
        ensurePriceCalculatorButton();
        ensureFieldRefillButtons();
      })
      .catch(handleExtensionContextError);
  }
  function removePanels() {
    document.querySelector("#eva-panel")?.remove();
    document.querySelector("#eva-queue-panel")?.remove();
    document.querySelector("#eva-dock")?.remove();
  }


  function bindWindowChrome(el) {
    if (!el || el.dataset.chromeBound === "1") return;
    el.dataset.chromeBound = "1";
    ensureResizeRails(el);
    el.addEventListener("click", event => {
      if (el.classList.contains("is-minimized") && !event.target.closest("button")) {
        restoreDockWindow(el.id);
        return;
      }
      const btn = event.target.closest("[data-window-action]");
      if (!btn || !el.contains(btn)) return;
      const action = btn.dataset.windowAction;
      if (action === "close") {
        try {
          safeAsync(chrome.storage.local.set({ cronoBridgeWindowsClosed: true }));
        } catch (error) {
          handleExtensionContextError(error);
        }
        closePanelsLikeMac(btn);
        return;
      }
      if (action === "minimize") {
        const rect = el.getBoundingClientRect();
        el.style.left = `${rect.left}px`;
        el.style.top = `${rect.top}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        minimizeToDock(el);
        return;
      }
      if (action === "expand") {
        el.classList.toggle("is-compact");
        el.classList.remove("is-minimized");
        saveWindowState(el.id, { minimized: false });
        updateDock();
      }
    });
    let drag = null;
    let resize = null;
    el.addEventListener("pointerdown", event => {
      const resizeState = startWindowResize(el, event);
      if (resizeState) {
        resize = resizeState;
        return;
      }
      drag = startWindowDrag(el, event);
    });
    el.addEventListener("pointermove", event => {
      if (resize) {
        runWindowResize(el, event, resize);
        return;
      }
      if (!drag) return;
      const rawX = drag.left + event.clientX - drag.x;
      const rawY = drag.top + event.clientY - drag.y;
      const nx = Math.max(4, Math.min(window.innerWidth - 60, rawX));
      const ny = Math.max(4, Math.min(window.innerHeight - 40, rawY));
      const dx = nx - drag.lastX;
      const dy = ny - drag.lastY;
      drag.lastX = nx;
      drag.lastY = ny;
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      el.style.setProperty("--eva-liquid-x", `${Math.max(-14, Math.min(14, dx * .32))}deg`);
      el.style.setProperty("--eva-liquid-y", `${Math.max(-10, Math.min(10, dy * .22))}px`);
      el.style.setProperty("--eva-liquid-scale-x", String(1 + Math.min(.035, Math.abs(dx) / 700)));
      el.style.setProperty("--eva-liquid-scale-y", String(1 - Math.min(.025, Math.abs(dy) / 900)));
    });
    const finishPointer = event => {
      if (resize) {
        resize = null;
        el.classList.remove("is-resizing");
        settleLiquidWindow(el);
        el.releasePointerCapture?.(event.pointerId);
        return;
      }
      if (!drag) return;
      drag = null;
      el.classList.remove("is-dragging");
      settleLiquidWindow(el);
      el.releasePointerCapture?.(event.pointerId);
    };
    el.addEventListener("pointerup", finishPointer);
    el.addEventListener("pointercancel", finishPointer);
  }

  function ensureResizeRails(el) {
    if (!el || el.querySelector(".eva-resize-zone")) return;
    const edges = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];
    el.insertAdjacentHTML("beforeend", edges.map(edge =>
      `<div class="eva-resize-zone eva-r-${edge}" data-resize-edge="${edge}" aria-hidden="true"></div>`
    ).join(""));
  }

  function startWindowResize(el, event) {
    if (!el || el.classList.contains("is-minimized")) return null;
    const handle = event.target.closest("[data-resize-edge], .eva-resize-handle");
    if (!handle || !el.contains(handle)) return null;
    const edge = handle.dataset.resizeEdge || "se";
    const rect = el.getBoundingClientRect();
    el.classList.remove("is-liquid-settling");
    el.classList.add("is-resizing");
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.maxWidth = "none";
    el.style.maxHeight = "none";
    el.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    return { edge, x: event.clientX, y: event.clientY, w: rect.width, h: rect.height, left: rect.left, top: rect.top };
  }

  function runWindowResize(el, event, resize) {
    const minW = 240;
    const minH = 180;
    const dx = event.clientX - resize.x;
    const dy = event.clientY - resize.y;
    let left = resize.left;
    let top = resize.top;
    let width = resize.w;
    let height = resize.h;
    if (resize.edge.includes("e")) width = resize.w + dx;
    if (resize.edge.includes("s")) height = resize.h + dy;
    if (resize.edge.includes("w")) {
      width = resize.w - dx;
      left = resize.left + dx;
    }
    if (resize.edge.includes("n")) {
      height = resize.h - dy;
      top = resize.top + dy;
    }
    if (width < minW) {
      if (resize.edge.includes("w")) left -= minW - width;
      width = minW;
    }
    if (height < minH) {
      if (resize.edge.includes("n")) top -= minH - height;
      height = minH;
    }
    left = Math.max(4, Math.min(window.innerWidth - minW - 4, left));
    top = Math.max(4, Math.min(window.innerHeight - minH - 4, top));
    width = Math.max(minW, Math.min(window.innerWidth - left - 4, width));
    height = Math.max(minH, Math.min(window.innerHeight - top - 4, height));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.setProperty("--eva-liquid-x", `${Math.max(-10, Math.min(10, dx * .12))}deg`);
    el.style.setProperty("--eva-liquid-y", `${Math.max(-8, Math.min(8, dy * .08))}px`);
    el.style.setProperty("--eva-liquid-scale-x", String(1 + Math.min(.045, Math.abs(dx) / 1100)));
    el.style.setProperty("--eva-liquid-scale-y", String(1 + Math.min(.03, Math.abs(dy) / 1300)));
  }

  function startWindowDrag(el, event) {
    if (!el || el.classList.contains("is-minimized")) return null;
    const bar = event.target.closest(".eva-titlebar");
    if (!bar || event.target.closest("button")) return null;
    const rect = el.getBoundingClientRect();
    el.classList.remove("is-liquid-settling");
    el.classList.add("is-dragging");
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.setPointerCapture?.(event.pointerId);
    event.preventDefault();
    return { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top, lastX: rect.left, lastY: rect.top };
  }

  function settleLiquidWindow(el) {
    el.classList.add("is-liquid-settling");
    setTimeout(() => {
      el.classList.remove("is-liquid-settling");
      el.style.removeProperty("--eva-liquid-x");
      el.style.removeProperty("--eva-liquid-y");
      el.style.removeProperty("--eva-liquid-scale-x");
      el.style.removeProperty("--eva-liquid-scale-y");
    }, 280);
  }

  function minimizeToDock(el) {
    if (!el) return;
    el.dataset.dockTitle = el.id === "eva-queue-panel" ? "Coda" : "Assistente";
    el.dataset.dockSubtitle = el.id === "eva-queue-panel" ? "Lista annunci" : "Compilazione";
    const dock = ensureDock();
    setDockAnimationTarget(el);
    el.classList.remove("is-minimized", "is-genie-restoring");
    el.classList.add("is-genie-minimizing");
    dock.classList.add("is-visible");
    saveWindowState(el.id, { minimized: true });
    setTimeout(() => {
      el.classList.add("is-minimized");
      el.classList.remove("is-genie-minimizing");
      updateDock();
    }, 620);
    setTimeout(() => document.querySelector("#eva-dock")?.classList.remove("is-visible"), 880);
  }

  function ensureDock() {
    let dock = document.querySelector("#eva-dock");
    if (!dock) {
      dock = document.createElement("div");
      dock.id = "eva-dock";
      dock.innerHTML = `
        <div class="eva-dock-shelf" aria-label="CronoBridge Dock">
          <div class="eva-dock-lights"></div>
          <div class="eva-dock-items"></div>
        </div>`;
      document.documentElement.append(dock);
      dock.addEventListener("click", event => {
        const button = event.target.closest("[data-dock-window]");
        if (button) restoreDockWindow(button.dataset.dockWindow);
      });
      document.addEventListener("mousemove", handleDockReveal, { passive: true });
      document.addEventListener("mouseleave", () => dock.classList.remove("is-visible"), { passive: true });
    }
    return dock;
  }

  function handleDockReveal(event) {
    const dock = document.querySelector("#eva-dock");
    if (!dock || !dock.querySelector("[data-dock-window]")) return;
    dock.classList.toggle("is-visible", event.clientY > window.innerHeight - 84);
  }

  function updateDock() {
    const dock = ensureDock();
    const items = dock.querySelector(".eva-dock-items");
    const minimized = ["eva-queue-panel", "eva-panel"]
      .map(id => document.getElementById(id))
      .filter(el => el?.classList.contains("is-minimized"));
    items.innerHTML = minimized.map(el => {
      const title = el.dataset.dockTitle || (el.id === "eva-queue-panel" ? "Coda" : "Assistente");
      const subtitle = el.dataset.dockSubtitle || "";
      const icon = el.id === "eva-queue-panel" ? "≡" : "CB";
      return `<button type="button" class="eva-dock-item" data-dock-window="${escapeAttr(el.id)}" title="${escapeAttr(title)}">
        <span class="eva-dock-icon">${escapeHtml(icon)}</span>
        <span class="eva-dock-label"><strong>${escapeHtml(title)}</strong><em>${escapeHtml(subtitle)}</em></span>
      </button>`;
    }).join("");
    dock.classList.toggle("has-items", minimized.length > 0);
    if (!minimized.length) dock.classList.remove("is-visible");
  }

  function restoreDockWindow(id) {
    const el = document.getElementById(id);
    if (!el) return;
    setDockAnimationTarget(el, id);
    el.classList.remove("is-minimized", "is-genie-minimizing");
    el.classList.add("is-genie-restoring");
    saveWindowState(id, { minimized: false });
    setTimeout(() => el.classList.remove("is-genie-restoring"), 520);
    updateDock();
  }

  function applySavedWindowState(state = {}) {
    for (const id of ["eva-queue-panel", "eva-panel"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (state[id]?.minimized) {
        el.dataset.dockTitle = id === "eva-queue-panel" ? "Coda" : "Assistente";
        el.dataset.dockSubtitle = id === "eva-queue-panel" ? "Lista annunci" : "Compilazione";
        ensureDock();
        setDockAnimationTarget(el, id);
        el.classList.add("is-minimized");
      } else {
        el.classList.remove("is-minimized", "is-genie-minimizing");
      }
    }
    updateDock();
  }

  function saveWindowState(id, patch) {
    if (!id || !hasExtensionContext()) return;
    safeAsync(chrome.storage.local.get("cronoBridgeWindowState").then(data => {
      const state = data.cronoBridgeWindowState || {};
      state[id] = { ...(state[id] || {}), ...patch };
      return chrome.storage.local.set({ cronoBridgeWindowState: state });
    }));
  }

  function setDockAnimationTarget(el, id = el?.id) {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dockButton = document.querySelector(`#eva-dock [data-dock-window="${cssEscape(id)}"]`);
    const target = dockButton?.getBoundingClientRect();
    const targetX = target ? target.left + target.width / 2 : window.innerWidth / 2;
    const targetY = target ? target.top + target.height / 2 : window.innerHeight - 34;
    el.style.setProperty("--eva-genie-x", `${Math.round(targetX - (rect.left + rect.width / 2))}px`);
    el.style.setProperty("--eva-genie-y", `${Math.round(targetY - (rect.top + rect.height / 2))}px`);
    el.style.setProperty("--eva-genie-origin-x", `${Math.max(0, Math.min(100, ((targetX - rect.left) / Math.max(rect.width, 1)) * 100))}%`);
    el.style.setProperty("--eva-genie-origin-y", `${Math.max(0, Math.min(100, ((targetY - rect.top) / Math.max(rect.height, 1)) * 100))}%`);
  }

  function closePanelsLikeMac(sourceButton) {
    const panels = [document.querySelector("#eva-panel"), document.querySelector("#eva-queue-panel")].filter(Boolean);
    if (!panels.length) return removePanels();
    for (const panel of panels) {
      const rect = panel.getBoundingClientRect();
      const buttonRect = sourceButton?.getBoundingClientRect?.();
      const targetX = buttonRect ? buttonRect.left + buttonRect.width / 2 : rect.left + 18;
      const targetY = buttonRect ? buttonRect.top + buttonRect.height / 2 : rect.top + 18;
      panel.style.setProperty("--eva-close-x", `${Math.round(targetX - (rect.left + rect.width / 2))}px`);
      panel.style.setProperty("--eva-close-y", `${Math.round(targetY - (rect.top + rect.height / 2))}px`);
      panel.style.setProperty("--eva-close-origin-x", `${Math.max(0, Math.min(100, ((targetX - rect.left) / Math.max(rect.width, 1)) * 100))}%`);
      panel.style.setProperty("--eva-close-origin-y", `${Math.max(0, Math.min(100, ((targetY - rect.top) / Math.max(rect.height, 1)) * 100))}%`);
      panel.classList.add("is-mac-closing");
    }
    document.querySelector("#eva-dock")?.classList.add("is-closing");
    setTimeout(removePanels, 420);
  }

  function cssEscape(value = "") {
    return String(value).replace(/["\\]/g, "\\$&");
  }

  function windowChrome(title, subtitle = "") {
    return `<div class="eva-titlebar">
      <div class="eva-traffic" aria-label="Controlli finestra">
        <button type="button" class="eva-dot eva-close" data-window-action="close" title="Chiudi"></button>
        <button type="button" class="eva-dot eva-min" data-window-action="minimize" title="Riduci"></button>
        <button type="button" class="eva-dot eva-max" data-window-action="expand" title="Compatta/espandi"></button>
      </div>
      <div class="eva-window-title"><strong>${escapeHtml(title)}</strong>${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ""}</div>
      <div class="eva-resize-handle" title="Ridimensiona"></div>
    </div>`;
  }

  function showPanelNotice(text) {
    const panel = document.querySelector("#eva-panel");
    if (!panel) return;
    let notice = panel.querySelector(".eva-notice");
    if (!notice) {
      notice = document.createElement("div");
      notice.className = "eva-notice";
      const warning = panel.querySelector(".eva-warning");
      warning.insertAdjacentElement("afterend", notice);
    }
    notice.textContent = text;
  }

  function renderPanel(item, cursor, total, workflowState, fixedCategoryPath = [], fixedIsbn = "") {
    let panel = document.querySelector("#eva-panel");
    if (!panel) { panel = document.createElement("aside"); panel.id = "eva-panel"; document.documentElement.append(panel); }
    bindWindowChrome(panel);
    const preparing = workflowState === "preparing";
    const report = item.lastReport || {};
    const hasConditionReport = Object.prototype.hasOwnProperty.call(report, "conditionSelected");
    const reportText = [
      report.finished ? `Foto: ${report.imagesUploaded || 0}/${report.imagesFound || 0}` : "",
      report.finished ? `Categoria: ${report.categorySelected ? "selezionata" : "non trovata"}` : "",
      report.finished ? `Prezzo: ${report.priceFixed ? "corretto" : "da controllare"}` : "",
      report.finished && hasConditionReport ? `Condizione: ${report.conditionSelected ? "selezionata" : "da controllare"}` : "",
      report.finished && report.missingFields?.length ? `Da controllare: ${report.missingFields.join(", ")}` : ""
    ].filter(Boolean).join(" - ");
    panel.innerHTML = `
      ${windowChrome("CronoBridge 4.2", `Articolo ${cursor + 1}/${total}`)}
      <div class="eva-window-body">
      <div class="eva-progress">Articolo ${cursor + 1} di ${total}</div>
      <h3>${escapeHtml(item.title || item.itemId || "Annuncio")}</h3>
      <p>${escapeHtml(preparing ? currentPlatform.preparingText : currentPlatform.nextText)}</p>
      ${reportText ? `<p><strong>${escapeHtml(reportText)}</strong></p>` : ""}
      <div class="eva-warning">Categoria: ${escapeHtml((fixedCategoryPath.length ? fixedCategoryPath : (item.categoryPath?.length ? item.categoryPath : evaSuggestCategory(item, "Varie"))).join(" -> "))}. ${escapeHtml(currentPlatform.warning)}</div>
      <button class="eva-danger" data-action="clear">Pulisci</button>
      <button class="eva-primary" data-action="fill">Compila</button>
      ${currentPlatform.key === "vinted" && fixedIsbn ? `<button class="eva-blue" data-action="isbn">Scrivi ISBN ${escapeHtml(fixedIsbn)}</button>` : ""}
      <button class="eva-secondary" data-action="confirm" title="Dopo la pubblicazione manuale, passa al prossimo annuncio">Avanti</button>
      </div>`;
    ensureResizeRails(panel);
    panel.onclick = event => {
      const action = event.target.dataset.action;
      if (action === "clear") clearPlatformForm();
      if (action === "fill") forcePrepareCurrentItem();
      if (action === "isbn") fillFixedIsbn();
      if (action === "confirm") confirmAndContinue("published");
    };
  }

  function renderQueuePanel(queue, cursor) {
    let picker = document.querySelector("#eva-queue-panel");
    if (!picker) {
      picker = document.createElement("aside");
      picker.id = "eva-queue-panel";
      document.documentElement.append(picker);
    }
    bindWindowChrome(picker);
    const completed = queue.filter(entry => entry.status === "published").length;
    picker.innerHTML = `
      ${windowChrome("Coda", `${completed}/${queue.length} pubblicati`)}
      <div class="eva-window-body">
      <div class="eva-queue-header">
        <strong>Scegli annuncio</strong>
        <span>${completed}/${queue.length} pubblicati</span>
      </div>
      <div class="eva-queue-list">
        ${queue.map((entry, index) => {
          const title = entry.title || entry.itemId || `Annuncio ${index + 1}`;
          const thumbnail = queueThumbnailCache.get(entry.key) || entry.imageUrls?.[0] || "";
          const statusClass = entry.status === "published" ? " is-published" : entry.status === "skipped" ? " is-skipped" : "";
          return `<button type="button" class="eva-queue-item${index === cursor ? " is-current" : ""}${statusClass}" data-queue-index="${index}" title="Carica e compila questo annuncio">
            ${thumbnail
              ? `<img src="${escapeAttr(thumbnail)}" alt="">`
              : `<span class="eva-queue-placeholder">${index + 1}</span>`}
            <span class="eva-queue-title">${escapeHtml(title)}</span>
          </button>`;
        }).join("")}
      </div>
      </div>`;
    ensureResizeRails(picker);
    picker.onclick = event => {
      const row = event.target.closest("[data-queue-index]");
      if (row) selectQueueItem(Number(row.dataset.queueIndex));
    };
    hydrateQueueThumbnails(queue);
  }

  async function hydrateQueueThumbnails(queue) {
    if (thumbnailHydrationRunning) return;
    thumbnailHydrationRunning = true;
    try {
      for (const entry of queue) {
        if (entry.imageUrls?.[0] || queueThumbnailCache.has(entry.key) || !entry.archiveImageKeys?.[0]) continue;
        const result = await chrome.runtime.sendMessage({ type: "FETCH_ARCHIVE_IMAGE", key: entry.archiveImageKeys[0] });
        if (!result.ok || !result.dataUrl) continue;
        queueThumbnailCache.set(entry.key, result.dataUrl);
        const row = document.querySelector(`#eva-queue-panel [data-queue-index="${queue.indexOf(entry)}"]`);
        const placeholder = row?.querySelector(".eva-queue-placeholder");
        if (row && placeholder) {
          const image = document.createElement("img");
          image.src = result.dataUrl;
          image.alt = "";
          placeholder.replaceWith(image);
        }
      }
    } finally {
      thumbnailHydrationRunning = false;
    }
  }

  async function selectQueueItem(index) {
    const { queue = [] } = await chrome.storage.local.get("queue");
    if (!Number.isInteger(index) || !queue[index]) return;
    queue[index].lastPrepareSignature = "";
    queue[index].lastPrepareStartedAt = "";
    queue[index].lastPrepareCompletedAt = "";
    await chrome.storage.local.set({ queue, cursor: index, workflowState: "preparing" });
    location.href = newItemUrl({ cronobridge: Date.now() });
  }

  async function forcePrepareCurrentItem() {
    const { queue = [], cursor = 0 } = await chrome.storage.local.get(["queue", "cursor"]);
    if (queue[cursor]) {
      queue[cursor].lastPrepareSignature = "";
      queue[cursor].lastPrepareStartedAt = "";
      queue[cursor].lastPrepareCompletedAt = "";
    }
    await chrome.storage.local.set({ queue, workflowState: "preparing" });
    boot();
  }

  async function fillFixedIsbn() {
    const { fixedIsbn = "", queue = [], cursor = 0 } = await chrome.storage.local.get(["fixedIsbn", "queue", "cursor"]);
    const itemIsbn = queue[cursor]?.parametri?.isbn || "";
    const isbn = globalThis.CronoBridgeAutopilotCore.vintedIsbn(fixedIsbn || itemIsbn);
    if (!isbn) {
      showPanelNotice("Nessun ISBN preimpostato. Inseriscilo nella dashboard e salva la categoria.");
      return false;
    }
    const target = findDetailTrigger(VINTED_DETAIL_FIELDS.isbn) || bestFormControl(["isbn", "codice isbn"], {
      selectors: 'main input, [role="dialog"] input, form input, input',
      prefer: /isbn|codice isbn/i,
      reject: /prezzo|price|categoria|category|descrizione|description|titolo|title|cerca|search|email|password/
    });
    if (!target) {
      showPanelNotice("Campo ISBN non trovato. Scegli prima una categoria Libri, poi premi di nuovo.");
      return false;
    }
    const ok = setElementValue(target, isbn);
    const language = ok && await completeBookLanguage({ waitForField: true });
    showPanelNotice(ok ? language === false ? `ISBN inserito: ${isbn}. Scegli la lingua del libro.` : `ISBN inserito: ${isbn}.`
      : "Non sono riuscito a scrivere l'ISBN in questo campo.");
    return ok;
  }

  function ensurePriceCalculatorButton() {
    if (currentPlatform.key !== "vinted") return;
    if (!isNewItemPage()) return;
    const input = document.querySelector('input[data-testid="price-input--input"]');
    if (!input) return;
    const content = input.closest(".c-input__content") || input.parentElement;
    if (!content) return;
    content.classList.add("eva-price-content");
    if (document.querySelector("#eva-price-calc-button")) return;
    const button = document.createElement("button");
    button.id = "eva-price-calc-button";
    button.type = "button";
    button.textContent = "Ricalcola";
    button.title = "Ricalcola il prezzo Vinted con +10% e arrotonda al multiplo di 5 piu vicino";
    button.addEventListener("click", () => calculateVintedPrice(input, { manual: true }));
    const restore = document.createElement("button");
    restore.id = "eva-price-restore-button";
    restore.type = "button";
    restore.textContent = "Originale";
    restore.title = "Riporta al prezzo originale";
    restore.addEventListener("click", () => restoreOriginalPrice(input));
    const badge = document.createElement("span");
    badge.id = "eva-price-discount-badge";
    badge.textContent = "+10%";
    badge.title = "Prezzo Vinted calcolato con maggiorazione automatica del 10%";
    input.insertAdjacentElement("afterend", button);
    button.insertAdjacentElement("afterend", restore);
    restore.insertAdjacentElement("afterend", badge);
  }

  function calculateVintedPrice(input, options = {}) {
    const originalPrice = parseLocalizedPrice(input.dataset.evaOriginalPrice || input.value);
    if (!Number.isFinite(originalPrice) || originalPrice <= 0) {
      showPanelNotice("Non trovo un prezzo valido da cui calcolare +10%.");
      return;
    }
    input.dataset.evaOriginalPrice = String(originalPrice);
    const rounded = calibrateVintedPrice(originalPrice);
    setPriceInputValue(input, rounded);
    input.dataset.evaDiscountedPrice = String(rounded);
    updatePriceDiscountBadge("vinted");
    showPanelNotice(`Prezzo Vinted: ${formatEuro(rounded)} (+10% da ${formatEuro(originalPrice)}, arrotondato al multiplo di 5 piu vicino).`);
  }

  function applyAutomaticVintedPrice(originalValue) {
    const input = document.querySelector('input[data-testid="price-input--input"]');
    if (!input) return;
    ensurePriceCalculatorButton();
    const originalPrice = parseLocalizedPrice(originalValue || input.value);
    if (!Number.isFinite(originalPrice) || originalPrice <= 0) return;
    input.dataset.evaOriginalPrice = String(originalPrice);
    calculateVintedPrice(input);
  }

  function restoreOriginalPrice(input) {
    const originalPrice = parseLocalizedPrice(input.dataset.evaOriginalPrice);
    if (!Number.isFinite(originalPrice) || originalPrice <= 0) {
      showPanelNotice("Non ho un prezzo originale salvato per questo annuncio.");
      return;
    }
    setPriceInputValue(input, originalPrice);
    updatePriceDiscountBadge("original");
    showPanelNotice(`Prezzo originale ripristinato: ${formatEuro(originalPrice)}.`);
  }

  function setPriceInputValue(input, value) {
    const parsed = parseLocalizedPrice(value);
    const displayValue = Number.isFinite(parsed) ? String(Math.max(1, Math.round(parsed))) : String(value || "").replace(/[.,]00$/, "");
    writeInputLikeUser(input, displayValue);
  }

  function findPriceInput() {
    const direct = document.querySelector('input[data-testid="price-input--input"]');
    if (isUsableControl(direct)) return direct;
    return bestFormControl(["prezzo", "price"], {
      selectors: 'main input, [role="dialog"] input, form input, input',
      prefer: /prezzo|price|importo|amount|\beur\b|€|\$|gratuito|free/,
      reject: /spedizione|shipping|search|cerca|min|max|telefono|phone|cap|zip|localita|luogo|location|indirizzo|address/
    });
  }

  function writeInputLikeUser(input, value) {
    const clean = String(value ?? "").trim();
    input.focus();
    try { input.select?.(); } catch {}
    setNativeValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }));
    setNativeValue(input, clean);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: clean }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "0" }));
    setTimeout(() => input.dispatchEvent(new Event("blur", { bubbles: true })), 80);
  }

  function setCleanPrice(value, originalValue) {
    const input = findPriceInput();
    if (!input) return false;
    const original = parseLocalizedPrice(originalValue || value || input.value);
    const current = parseLocalizedPrice(value || originalValue || input.value);
    if (!Number.isFinite(current) || current <= 0) return false;
    if (Number.isFinite(original) && original > 0) input.dataset.evaOriginalPrice = String(original);
    const clean = formatVintedPrice(current);
    writeInputLikeUser(input, clean);
    setTimeout(() => {
      const again = findPriceInput();
      if (again) writeInputLikeUser(again, clean);
    }, 350);
    const calibrated = calibrateVintedPrice(original);
    updatePriceDiscountBadge(Number.isFinite(calibrated) && Math.abs(current - calibrated) < 0.01 ? "vinted" : "original");
    return true;
  }

  function priceContainsValue(expected) {
    const input = findPriceInput();
    const actual = parseLocalizedPrice(input?.value || "");
    const wanted = parseLocalizedPrice(expected);
    return Number.isFinite(actual) && Number.isFinite(wanted) && Math.abs(actual - wanted) < 0.01;
  }

  let lastPrice = null;

  // Il modulo di Vinted può perdere il prezzo quando si ridisegna (dopo
  // categoria e condizioni) pur lasciandolo scritto nel campo: riscrivere lo
  // stesso valore non basta, React non se ne accorgerebbe. Prima si svuota.
  async function refreshPrice() {
    const input = findPriceInput();
    if (!input || !lastPrice) return false;
    input.focus();
    setNativeValue(input, "");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
    await wait(120);
    const ok = await setPriceVerified(...lastPrice);
    input.dispatchEvent(new Event("blur", { bubbles: true }));
    input.blur();
    return ok;
  }

  async function setPriceVerified(value, originalValue) {
    const wanted = parseLocalizedPrice(value || originalValue);
    if (!Number.isFinite(wanted) || wanted <= 0) return false;
    for (let attempt = 0; attempt < 3; attempt++) {
      setCleanPrice(value, originalValue);
      await wait(190 + attempt * 110);
      if (!priceContainsValue(wanted)) continue;
      await wait(230);
      if (priceContainsValue(wanted)) return true;
    }
    return priceContainsValue(wanted);
  }

  function clearPlatformForm() {
    if (currentPlatform.key === "subito") return clearSubitoForm();
    if (currentPlatform.key === "facebook") return clearGenericMarketplaceForm();
    return clearVintedForm();
  }

  function clearVintedForm() {
    const selectors = [
      'input[data-testid*="title" i]',
      'textarea[data-testid*="description" i]',
      'textarea[data-testid*="descr" i]',
      'input[data-testid="price-input--input"]',
      'input[data-testid="catalog-select-dropdown-input"]'
    ];
    for (const el of [...document.querySelectorAll(selectors.join(","))]) {
      setNativeValue(el, "");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    const desc = findDescriptionInput(["description", "descrizione", "descrivi"]);
    if (desc) setElementValue(desc, "");
    showPanelNotice("Campi base svuotati. Foto gia caricate potrebbero dover essere rimosse a mano da Vinted.");
  }

  function clearSubitoForm() {
    const selectors = [
      'input[name*="title" i]',
      'input[id*="title" i]',
      'input[placeholder*="titolo" i]',
      'textarea[name*="description" i]',
      'textarea[id*="description" i]',
      'textarea[placeholder*="descr" i]',
      'input[name*="price" i]',
      'input[id*="price" i]',
      'input[placeholder*="prezzo" i]'
    ];
    for (const el of [...document.querySelectorAll(selectors.join(","))]) {
      if (el.closest("#eva-panel,#eva-queue-panel")) continue;
      setNativeValue(el, "");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    showPanelNotice("Campi base svuotati. Foto gia caricate potrebbero dover essere rimosse a mano da Subito.");
  }

  function clearGenericMarketplaceForm() {
    const selectors = [
      'input[name*="title" i]',
      'input[id*="title" i]',
      'input[aria-label*="titolo" i]',
      'input[aria-label*="title" i]',
      'textarea[name*="description" i]',
      'textarea[id*="description" i]',
      'textarea[aria-label*="descr" i]',
      'textarea[aria-label*="description" i]',
      'input[name*="price" i]',
      'input[id*="price" i]',
      'input[aria-label*="prezzo" i]',
      'input[aria-label*="price" i]'
    ];
    for (const el of [...document.querySelectorAll(selectors.join(","))]) {
      if (el.closest("#eva-panel,#eva-queue-panel")) continue;
      setNativeValue(el, "");
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    }
    showPanelNotice("Campi base svuotati. Foto gia caricate potrebbero dover essere rimosse a mano.");
  }

  function updatePriceDiscountBadge(mode) {
    const badge = document.querySelector("#eva-price-discount-badge");
    if (!badge) return;
    const active = mode === true || mode === "vinted";
    badge.classList.toggle("is-muted", !active);
    badge.textContent = active ? "+10%" : "originale";
  }

  function parseLocalizedPrice(value) {
    let text = String(value || "").replace(/[^\d,.-]/g, "");
    const comma = text.lastIndexOf(",");
    const dot = text.lastIndexOf(".");
    if (comma >= 0 && dot >= 0) {
      text = comma > dot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
    } else if (comma >= 0) {
      text = text.replace(",", ".");
    }
    return Number.parseFloat(text);
  }

  function calibrateVintedPrice(value) {
    const original = parseLocalizedPrice(value);
    if (!Number.isFinite(original) || original <= 0) return "";
    return Math.max(5, Math.round((original * 1.10) / 5) * 5);
  }

  function formatVintedPrice(value) {
    const parsed = parseLocalizedPrice(value);
    if (!Number.isFinite(parsed) || parsed <= 0) return "";
    const rounded = Math.round(parsed * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
  }

  function formatEuro(value) {
    return new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(value);
  }

  function ensureFieldRefillButtons() {
    if (!isNewItemPage()) return;
    const wantedFields = new Set(["title", "description", "category"]);
    dedupeRefillButtons(wantedFields);
    const targets = [
      { field: "title", element: findRefillInput(["title", "titolo"], ['input[data-testid*="title" i]', 'input[name*="title" i]', 'input[id*="title" i]', 'input[placeholder*="titolo" i]', 'input[aria-label*="titolo" i]']) },
      { field: "description", element: findDescriptionInput(["description", "descrizione", "descrivi", "descrizione articolo"]) || document.querySelector('[contenteditable="true"], [role="textbox"], .ProseMirror') },
      { field: "category", element: currentPlatform.key === "vinted" ? findVintedCategoryTrigger() : null }
    ];
    for (const target of targets) addRefillButton(target.element, target.field);
  }

  function dedupeRefillButtons(wantedFields) {
    const seen = new Set();
    for (const button of [...document.querySelectorAll(".eva-refill-button")]) {
      const field = button.dataset.refillField || "";
      if (!wantedFields.has(field) || seen.has(field)) button.remove();
      else seen.add(field);
    }
  }

  function findRefillInput(keys, selectors = []) {
    const direct = selectors.length ? document.querySelector(selectors.join(",")) : null;
    if (direct && direct.closest("#eva-panel,#eva-queue-panel") == null) return direct;
    return [...document.querySelectorAll("main input, main textarea")]
      .find(el => {
        if (!el.getClientRects().length || el.closest("#eva-panel,#eva-queue-panel")) return false;
        const text = [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("data-testid"), labelText(el)].filter(Boolean).join(" -> ").toLowerCase();
        return keys.some(key => text.includes(key));
      }) || null;
  }

  function findFirstVisibleDetailControl() {
    for (const field of Object.values(VINTED_DETAIL_FIELDS)) {
      const selector = [...(field.inputs || [])].join(",");
      if (!selector) continue;
      const element = [...document.querySelectorAll(selector)]
        .find(el => el.getClientRects().length && !el.disabled && el.closest("#eva-panel,#eva-queue-panel") == null);
      if (element) return element;
    }
    return null;
  }

  function addRefillButton(element, field) {
    if (!element || element.closest("#eva-panel,#eva-queue-panel")) return;
    if (document.querySelector(`.eva-refill-button[data-refill-field="${field}"]`)) return;
    const anchor = element.closest(".c-input, .web_ui__Cell__cell, [data-testid]") || element.parentElement;
    if (anchor.querySelector(`.eva-refill-button[data-refill-field="${field}"]`)) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "eva-refill-button";
    button.dataset.refillField = field;
    button.textContent = "Ricompila";
    button.title = "Ricompila solo questo campo con i dati dell'annuncio";
    button.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      refillCurrentField(field);
    });
    const label = anchor.querySelector(".c-input__title, label, [data-testid$='--title']");
    if (label) label.insertAdjacentElement("beforeend", button);
    else element.insertAdjacentElement("afterend", button);
  }

  async function refillCurrentField(field) {
    if (busy) return;
    busy = true;
    try {
      const { queue = [], cursor = 0, fixedCategoryPath } = await chrome.storage.local.get(["queue", "cursor", "fixedCategoryPath"]);
      const item = queue[cursor];
      if (!item) return;
      if (field === "title") {
        await setTitleVerified(vintedTitleValue(item.parametri?.title || item.title).value);
        showPanelNotice("Titolo ricompilato.");
      } else if (field === "description") {
        // Prima di scrivere, chiediamo la descrizione ufficiale dell'inserzione
        // eBay. Il worker la scarica direttamente e non apre alcuna scheda.
        if (lastListingTexts?.exactDescription && lastListingTexts.key === item.key) {
          const applied = await setDescriptionVerified(lastListingTexts.description, true);
          showPanelNotice(applied ? "Descrizione personalizzata ricompilata." : "Vinted non ha ancora accettato la descrizione personalizzata.");
          return;
        }
        const refreshedItem = await refreshOfficialEbayDescription(item);
        const description = refreshedItem.description;
        if (description) {
          const applied = await setDescriptionVerified(fitDescription(formatListingDescription(description)));
          showPanelNotice(applied ? "Descrizione ufficiale ricompilata." : "Descrizione trovata, ma Vinted non l'ha ancora accettata: premi Ricompila una volta che il campo e visibile.");
        } else {
          clearAutomaticEbayPlaceholder();
          showPanelNotice("Descrizione del venditore non trovata: non inserisco il testo promozionale di eBay.");
        }
      } else if (field === "category") {
        const path = normalizeCategoryPath(fixedCategoryPath).length
          ? normalizeCategoryPath(fixedCategoryPath)
          : (item.categoryPath?.length ? item.categoryPath : evaSuggestCategory(item, "Varie"));
        const ok = await trySelectCategory(path, { force: true, attempts: 3 });
        showPanelNotice(ok ? `Categoria ricompilata: ${path.join(" -> ")}.` : `Non sono riuscito a confermare "${path.at(-1)}".`);
      } else if (field === "condition" || field === "details") {
        showPanelNotice("Questo campo resta manuale su Vinted.");
      }
    } finally {
      busy = false;
      setTimeout(ensureFieldRefillButtons, 300);
    }
  }

  async function prepare(item, category, fixedCategoryPath = [], options = {}) {
    if (currentPlatform.key === "subito") return prepareGenericMarketplace(item, fixedCategoryPath);
    if (currentPlatform.key === "facebook") return prepareGenericMarketplace(item, fixedCategoryPath);
    busy = true;
    let retryWhenReady = false;
    const currentSignature = prepareSignature(item, await currentCursor());
    photoLimitOverride = Math.min(20, Math.max(0, Number(options.photoLimit) || 0));
    textCaseMode = options.textCase === "cronobridge" ? "" : options.textCase || defaultTextCase();
    try {
      if (!await waitForMarketplaceForm()) {
        retryWhenReady = true;
        showPanelNotice(`Il modulo ${currentPlatform.label} non e ancora pronto. Accedi se richiesto: riprovo automaticamente.`);
        return;
      }
      await markPrepareStarted(currentSignature);
      await chrome.storage.local.set({ workflowState: "awaiting_human" });
      await wait(window.__cronoBridgeAutopilotTiming?.prepareSettle ?? 1200);
      let images = item.imageUrls || [];
      const archiveKeys = item.archiveImageKeys || [];
      let workingItem = { ...item };
      // Titolo e foto restano quelli gia salvati. Per la descrizione, invece,
      // facciamo un ultimo controllo direttamente all'endpoint eBay: e sempre
      // la descrizione del singolo annuncio e non richiede schede eBay.
      const replacement = typeof options.descriptionReplacement === "string";
      if (!replacement) workingItem = await refreshOfficialEbayDescription(workingItem);
      const params = getItemParametri(workingItem);
      const titleValue = params.title || workingItem.title;
      const rawDescriptionValue = isEbayItem(workingItem)
        ? workingItem.description
        : (params.description || workingItem.description);
      const descriptionValue = replacement ? options.descriptionReplacement
        : isEbayItem(workingItem) && workingItem.descriptionSource !== "ebay_item" && isEbayPlaceholderDescription(rawDescriptionValue) ? "" : rawDescriptionValue;
      // La dashboard ha gia applicato la scelta globale "Originale" oppure
      // "Adattato" a `workingItem.price`. Non usiamo `calibratedPrice` come
      // prima scelta, altrimenti l'opzione Originale verrebbe trasformata di
      // nuovo in +10% proprio prima di compilare Vinted.
      const priceValue = params.price || workingItem.price || workingItem.calibratedPrice || calibrateVintedPrice(workingItem.originalPrice);
      const title = vintedTitleValue(titleValue);
      if (title.value.length < title.min) return { titleMin: title.min };
      let titleFixed = await setTitleVerified(title.value);
      if (!descriptionValue && isEbayItem(workingItem)) clearAutomaticEbayPlaceholder();
      // Testo fisso di Duo AI in fondo (spedizione, saluti…), così com'è scritto.
      const max = findDescriptionInput(["description", "descrizione"])?.maxLength;
      if (replacement && max > 0 && descriptionValue.length > max) return { descriptionMax: max };
      // Il testo fisso in fondo resta intero: si accorcia solo la descrizione.
      const room = (max > 0 ? max : DESCRIPTION_LIMIT) - (options.descriptionSuffix ? String(options.descriptionSuffix).trim().length + 2 : 0);
      const expectedDescription = replacement ? descriptionValue : withDescriptionSuffix(fitDescription(formatListingDescription(descriptionValue), room), options.descriptionSuffix);
      let descriptionFixed = expectedDescription ? await setDescriptionVerified(expectedDescription, replacement) : false;
      await setPriceVerified(priceValue, params.price || workingItem.originalPrice || workingItem.price);
      const imageSources = dedupeImageSources([
        ...archiveKeys.map(archiveKey => ({ archiveKey })),
        ...images.map(url => ({ url }))
      ], platformPhotoLimit());
      const imageResult = imageSources.length ? await attachImages(imageSources, { signature: currentSignature }) : { found: 0, uploaded: 0 };
      const paramCategoryPath = params.categoryPath?.length ? params.categoryPath : normalizeCategoryPath(params.categoryFinal);
      const categoryPath = paramCategoryPath.length
        ? paramCategoryPath
        : fixedCategoryPath.length
          ? fixedCategoryPath
        : (workingItem.categoryPath?.length ? workingItem.categoryPath : evaSuggestCategory(workingItem, category));
      let categorySelected = options.keepCategory
        ? Boolean(isModernVinted() && currentCategory())
        : await trySelectCategory(categoryPath, {
          force: Boolean(paramCategoryPath.length || fixedCategoryPath.length),
          attempts: paramCategoryPath.length || fixedCategoryPath.length ? 3 : 1
        });
      // Categoria scelta da te: se Vinted non la trova non se ne indovina un'altra.
      const chosenByUser = Boolean(paramCategoryPath.length || fixedCategoryPath.length);
      if (!categorySelected && !options.keepCategory && !(options.strictCategory && chosenByUser) && isModernVinted() && !currentCategory()) {
        categorySelected = Boolean(await pickVintedCategory(workingItem));
      }
      // Categoria e caricamento fotografie possono far ridisegnare il modulo.
      // Controlliamo la descrizione anche alla fine e la ripristiniamo solo se
      // Vinted l'ha svuotata o sostituita nel frattempo.
      if (expectedDescription) {
        await wait(220);
        descriptionFixed = descriptionContainsValue(expectedDescription, replacement)
          || await setDescriptionVerified(expectedDescription, replacement);
      }
      // Categoria e caricamento fotografie possono far ricreare il form React.
      // Verifichiamo di nuovo anche titolo e prezzo, come per la descrizione,
      // prima di dichiarare completa la compilazione.
      titleFixed = titleContainsValue(title.value) || await setTitleVerified(title.value);
      lastPrice = [priceValue, params.price || workingItem.originalPrice || workingItem.price];
      const priceFixed = await setPriceVerified(...lastPrice);
      // L'ISBN può riscrivere i testi anche dopo la scelta della categoria.
      lastListingTexts = {
        key: item.key,
        title: title.value,
        description: replacement ? expectedDescription : findDescriptionInput(["description", "descrizione"])?.value || "",
        exactDescription: replacement
      };
      const missingFields = collectCompletionMissing({
        title: titleFixed,
        description: descriptionFixed,
        photos: imageResult.uploaded > 0 || existingUploadedImageCount() > 0,
        category: categorySelected,
        price: priceFixed
      }, {
        includeVisibleRequired: false
      });
      const report = {
        finished: true,
        titleFixed,
        descriptionFixed,
        imagesFound: imageResult.found,
        imagesAttached: imageResult.attached || 0,
        imagesUploaded: imageResult.uploaded,
        categorySelected,
        priceFixed,
        missingFields
      };
      await updateCurrentItem({
        lastReport: report,
        lastCategoryDetailsReport: null,
        lastPrepareCompletedAt: new Date().toISOString()
      });
      showPanelNotice(currentPlatform.doneText);
      return report;
    } finally {
      busy = false;
      photoLimitOverride = 0;
      textCaseMode = defaultTextCase();
      if (retryWhenReady) setTimeout(safeBoot, 1400);
      else boot();
    }
  }

  // Aggiunge il testo fisso in fondo alla descrizione, senza superare il
  // limite di caratteri del campo di Vinted (si accorcia la descrizione, mai
  // il testo fisso).
  function withDescriptionSuffix(text = "", suffix = "") {
    const extra = String(suffix || "").trim();
    if (!extra) return text;
    const field = findDescriptionInput(["description", "descrizione"]);
    const max = Number(field?.maxLength) > 0 ? field.maxLength : 0;
    const gap = "\n\n";
    let body = String(text || "").trim();
    if (max && body.length + gap.length + extra.length > max) body = body.slice(0, Math.max(0, max - gap.length - extra.length - 1)).trimEnd() + "…";
    return body ? `${body}${gap}${extra}` : extra;
  }

  async function prepareGenericMarketplace(item, fixedCategoryPath = []) {
    busy = true;
    let retryWhenReady = false;
    const currentSignature = prepareSignature(item, await currentCursor());
    try {
      if (!await waitForMarketplaceForm()) {
        retryWhenReady = true;
        showPanelNotice(`Il modulo ${currentPlatform.label} non e ancora pronto. Accedi se richiesto: riprovo automaticamente.`);
        return;
      }
      await markPrepareStarted(currentSignature);
      await chrome.storage.local.set({ workflowState: "awaiting_human" });
      await wait(1200);
      if (currentPlatform.key === "subito" && isSubitoSellLandingPage()) {
        const categoryPath = normalizeCategoryPath(fixedCategoryPath).length
          ? normalizeCategoryPath(fixedCategoryPath)
          : suggestGenericMarketplaceCategoryPath(item);
        const titleFixed = setSubitoLandingTitle(sentenceCaseOnly(item.title));
        const categorySelected = await selectSubitoLandingCategory(categoryPath);
        if (categorySelected) sessionStorage.setItem(subitoLandingSessionKey(item), "1");
        await updateCurrentItem({
          lastPrepareCompletedAt: new Date().toISOString(),
          lastReport: {
            finished: true,
            imagesFound: 0,
            imagesUploaded: 0,
            categorySelected,
            conditionSelected: false,
            priceFixed: false
          }
        });
        if (categorySelected) {
          await updateCurrentItem({
            lastPrepareSignature: "",
            lastPrepareStartedAt: "",
            lastPrepareCompletedAt: ""
          });
          await chrome.storage.local.set({ workflowState: "preparing" });
          showPanelNotice("Prima fase Subito completata. Continuo automaticamente nel modulo dei dettagli...");
        } else {
          showPanelNotice(`${titleFixed ? "Titolo inserito" : "Titolo da controllare"}. Seleziona la categoria Subito, poi premi Compila.`);
        }
        return;
      }
      let images = item.imageUrls || [];
      const archiveKeys = item.archiveImageKeys || [];
      let workingItem = { ...item };
      // Nessuna nuova scheda eBay durante la pubblicazione: la coda contiene
      // gia le informazioni estratte e le usa direttamente.

      const titleFixed = setField(["title", "titolo", "nome"], sentenceCaseOnly(workingItem.title));
      const descriptionValue = item.ebayUrl && isEbayPlaceholderDescription(workingItem.description) ? "" : workingItem.description;
      if (!descriptionValue && item.ebayUrl) clearAutomaticEbayPlaceholder();
      const descriptionFixed = descriptionValue ? setDescription(sentenceCaseDescription(descriptionValue)) : false;
      const priceFixed = setGenericMarketplacePrice(workingItem.price || workingItem.originalPrice);
      const imageSources = dedupeImageSources([
        ...archiveKeys.map(archiveKey => ({ archiveKey })),
        ...images.map(url => ({ url }))
      ], platformPhotoLimit());
      const imageResult = imageSources.length ? await attachImages(imageSources, { platform: currentPlatform.key, signature: currentSignature }) : { found: 0, uploaded: 0 };
      const categoryPath = normalizeCategoryPath(fixedCategoryPath).length
        ? normalizeCategoryPath(fixedCategoryPath)
        : suggestGenericMarketplaceCategoryPath(workingItem);
      const categorySelected = currentPlatform.key === "facebook"
        ? await trySelectFacebookCategory(categoryPath, { attempts: 2 })
        : await trySelectSubitoCategory(categoryPath, { attempts: 2 });
      const conditionSelected = await trySelectGenericCondition(workingItem);
      const missingFields = collectCompletionMissing({
        title: titleFixed,
        description: descriptionFixed,
        photos: imageResult.uploaded > 0 || existingUploadedImageCount() > 0,
        category: categorySelected,
        condition: conditionSelected,
        price: Boolean(priceFixed)
      });

      await updateCurrentItem({
        lastReport: {
          finished: true,
          titleFixed,
          descriptionFixed,
          imagesFound: imageResult.found,
          imagesUploaded: imageResult.uploaded,
          categorySelected,
          conditionSelected,
          priceFixed: Boolean(priceFixed),
          missingFields
        },
        lastPrepareCompletedAt: new Date().toISOString()
      });
      showPanelNotice(currentPlatform.doneText);
    } finally {
      busy = false;
      if (retryWhenReady) setTimeout(safeBoot, 1400);
      else boot();
    }
  }

  function collectCompletionMissing(result = {}, options = {}) {
    const labels = {
      title: "titolo",
      description: "descrizione",
      photos: "foto",
      category: "categoria",
      condition: "condizione",
      price: "prezzo"
    };
    const missing = Object.entries(labels)
      .filter(([key]) => Object.prototype.hasOwnProperty.call(result, key) && !result[key])
      .map(([, label]) => label);
    if (options.includeVisibleRequired !== false) missing.push(...visibleUnfilledRequiredFields());
    return [...new Set(missing.map(cleanText).filter(Boolean))].slice(0, 12);
  }

  function visibleUnfilledRequiredFields() {
    return [...document.querySelectorAll('main [required], main [aria-required="true"], form [required], form [aria-required="true"], [role="dialog"] [required], [role="dialog"] [aria-required="true"]')]
      .filter(element => isUsableControl(element) && !controlIsComplete(element))
      .map(requiredControlLabel)
      .filter(label => label && !/(cerca|search|email|password|accesso|login)/i.test(label));
  }

  function controlIsComplete(element) {
    if (element.matches('input[type="checkbox"], input[type="radio"]')) return element.checked;
    if (element.matches('input[type="file"]')) return existingUploadedImageCount() > 0;
    if (element.matches("select")) return Boolean(element.value && element.selectedIndex >= 0);
    const value = cleanText([
      element.value,
      element.getAttribute("aria-valuetext"),
      element.getAttribute("data-value")
    ].filter(Boolean).join(" "));
    if (value) return true;
    if (element.matches('button, [role="button"], [role="combobox"]')) {
      const text = evaNormalize(element.textContent);
      return Boolean(text && !/^(scegli|seleziona|select|choose|aggiungi|add)$/.test(text));
    }
    return false;
  }

  function requiredControlLabel(element) {
    const label = cleanText([
      labelText(element),
      element.getAttribute("aria-label"),
      element.placeholder,
      element.name,
      element.id
    ].filter(Boolean).join(" "));
    return label.slice(0, 80) || "campo obbligatorio";
  }

  function isSubitoSellLandingPage() {
    if (currentPlatform.key !== "subito") return false;
    if (!/\/vendere\/$/i.test(location.pathname)) return false;
    return Boolean(findSubitoLandingTitleInput() || [...document.querySelectorAll("button, a, div, span, p")].some(el => {
      if (!el.getClientRects().length || el.closest("#eva-panel,#eva-queue-panel")) return false;
      return /^(motori|immobili|lavoro e servizi|elettronica|tutto per la casa|abbigliamento e accessori|sports e hobby|tutto per i bambini|tutto per gli animali)$/i.test(cleanText(el.textContent));
    }));
  }

  function setSubitoLandingTitle(value) {
    const input = findSubitoLandingTitleInput();
    if (!input || !value) return false;
    writeInputLikeUser(input, value);
    return true;
  }

  function findSubitoLandingTitleInput() {
    const exact = document.querySelector('input#ad_name[name="ad_name"], input[name="ad_name"], input#ad_name');
    if (exact && exact.getClientRects().length && !exact.disabled && !exact.readOnly) return exact;
    const inputs = [...document.querySelectorAll('input:not([type="hidden"]), textarea')]
      .filter(el => el.getClientRects().length && !el.disabled && !el.readOnly && !el.closest("#eva-panel,#eva-queue-panel"));
    const scored = inputs
      .map(el => {
        const text = evaNormalize([
          el.placeholder,
          el.getAttribute("aria-label"),
          el.name,
          el.id,
          labelText(el),
          el.closest("section, form, main")?.textContent?.slice(0, 500)
        ].filter(Boolean).join(" -> "));
        let score = 0;
        if (/(scrivi l oggetto|oggetto del tuo annuncio|titolo|title)/.test(text)) score += 80;
        if (/(casa vacanze|sardegna|olbia|vis)/.test(text)) score += 30;
        if (/(cerca|search|franco|email|password)/.test(text)) score -= 80;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    return scored[0]?.el || null;
  }

  async function selectSubitoLandingCategory(categoryPath) {
    const wanted = subitoLandingCategoryName(categoryPath);
    if (!wanted) return false;
    const candidates = [...document.querySelectorAll('button, a, [role="button"], li, article, div, span, p')]
      .filter(el => el.getClientRects().length && !el.closest("#eva-panel,#eva-queue-panel"))
      .map(el => {
        const text = cleanText(el.textContent);
        const normalized = evaNormalize(text);
        const target = evaNormalize(wanted);
        let score = 0;
        if (normalized === target) score += 100;
        else if (normalized.includes(target) || target.includes(normalized)) score += 60;
        if (el.closest("button, a, [role='button']")) score += 30;
        if (el.querySelector?.("img, svg")) score += 10;
        if (text.length > 80) score -= 40;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    const element = findSubitoLandingCategoryClickTarget(candidates[0]?.el, wanted);
    if (!element) return false;
    element.scrollIntoView({ block: "center", behavior: "instant" });
    await wait(250);
    clickLikeHuman(element);
    return waitForSubitoLandingProgress();
  }

  async function waitForSubitoLandingProgress(timeout = 5000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (!/\/vendere\/$/i.test(location.pathname)) return true;
      if (!isSubitoSellLandingPage()) return true;
      await wait(200);
    }
    return false;
  }

  function findSubitoLandingCategoryClickTarget(element, wanted) {
    if (!element) return null;
    const clickable = element.closest("button, a, [role='button']");
    if (clickable) return clickable;
    const target = evaNormalize(wanted);
    let current = element;
    for (let depth = 0; current && depth < 5; depth++, current = current.parentElement) {
      if (current.closest("#eva-panel,#eva-queue-panel")) return null;
      const text = evaNormalize(current.textContent);
      if (!text.includes(target) || text.length > 120) continue;
      if (current.querySelector("img, svg, button, [role='button']") || current.onclick || current.tabIndex >= 0) return current;
    }
    return element;
  }

  function subitoLandingCategoryName(categoryPath) {
    const text = evaNormalize(normalizeCategoryPath(categoryPath).join(" -> "));
    if (!text) return "";
    if (/(auto|moto|motori|veicoli|ricambi)/.test(text)) return "Motori";
    if (/(immobili|casa vacanze|appartamento|villa|terreno|garage)/.test(text)) return "Immobili";
    if (/(lavoro|servizi|attrezzature)/.test(text)) return "Lavoro e servizi";
    if (/(elettronica|telefono|computer|tablet|console|videogioco|fotocamera|audio)/.test(text)) return "Elettronica";
    if (/(casa|arredo|mobile|mobili|cucina|lampada|decorazioni)/.test(text)) return "Tutto per la casa";
    if (/(abbigliamento|scarpe|borsa|accessori|gioielli|vestiti)/.test(text)) return "Abbigliamento e accessori";
    if (/(sport|hobby|collezion|libri|musica|film|giochi)/.test(text)) return "Sports e hobby";
    if (/(bambin|neonato|passeggino|giocattol)/.test(text)) return "Tutto per i bambini";
    if (/(animali|cane|gatto|uccelli|acquario)/.test(text)) return "Tutto per gli animali";
    return normalizeCategoryPath(categoryPath)[0] || "";
  }

  function setGenericMarketplacePrice(value) {
    const input = findPriceInput();
    if (!input) return false;
    const parsed = parseLocalizedPrice(value || input.value);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    writeInputLikeUser(input, formatVintedPrice(parsed));
    setTimeout(() => {
      const again = findPriceInput();
      if (again) writeInputLikeUser(again, formatVintedPrice(parsed));
    }, 350);
    return true;
  }

  function suggestGenericMarketplaceCategoryPath(item = {}) {
    const haystack = evaNormalize([item.title, item.description, item.sourceCategory].filter(Boolean).join(" -> "));
    const facebookRules = [
      { match: /(auto|moto|veicol|ricambi)/, path: ["Veicoli"] },
      { match: /(telefono|smartphone|iphone|samsung|xiaomi|cellulare|tablet|ipad|computer|notebook|pc|monitor|stampante|fotocamera)/, path: ["Elettronica"] },
      { match: /(scarpe|sneaker|borsa|abbigliamento|giacca|vestito|maglia|pantalon|gioiell)/, path: ["Abbigliamento"] },
      { match: /(mobile|tavolo|sedia|divano|armadio|lampada|arredo|casa|cucina)/, path: ["Articoli per la casa"] },
      { match: /(giardino|esterno|barbecue|tagliaerba|vaso|piante)/, path: ["Giardino ed esterni"] },
      { match: /(console|playstation|xbox|nintendo|videogioc|giocattolo|lego)/, path: ["Giocattoli e videogiochi"] },
      { match: /(libro|fumetto|dvd|vinile|cd|disco|film|musica)/, path: ["Intrattenimento"] },
      { match: /(chitarra|pianoforte|batteria|strumento musicale)/, path: ["Strumenti musicali"] },
      { match: /(bici|bicicletta|palestra|sport|fitness|sci|tennis)/, path: ["Articoli sportivi"] },
      { match: /(cane|gatto|animali|cuccia|acquario)/, path: ["Articoli per animali"] },
      { match: /(collezion|modellismo|hobby)/, path: ["Hobby"] }
    ];
    if (currentPlatform.key === "facebook") {
      return facebookRules.find(rule => rule.match.test(haystack))?.path || ["Piccoli annunci"];
    }
    const subitoRules = [
      { match: /(auto|moto|veicol|ricambi)/, path: ["Motori"] },
      { match: /(immobil|appartamento|villa|terreno|garage)/, path: ["Immobili"] },
      { match: /(telefono|smartphone|iphone|cellulare|tablet|computer|notebook|pc|monitor|stampante|console|fotocamera)/, path: ["Elettronica"] },
      { match: /(scarpe|sneaker|borsa|abbigliamento|giacca|vestito|maglia|pantalon|gioiell)/, path: ["Abbigliamento e accessori"] },
      { match: /(mobile|tavolo|sedia|divano|armadio|lampada|arredo|casa|cucina)/, path: ["Tutto per la casa"] },
      { match: /(bambin|neonato|passeggino|giocattol)/, path: ["Tutto per i bambini"] },
      { match: /(cane|gatto|animali|cuccia|acquario)/, path: ["Tutto per gli animali"] },
      { match: /(libro|fumetto|dvd|vinile|cd|musica|gioco|lego|collezion|bici|sport)/, path: ["Sports e hobby"] }
    ];
    return subitoRules.find(rule => rule.match.test(haystack))?.path || ["Tutto per la casa"];
  }

  async function trySelectSubitoCategory(categoryPath, options = {}) {
    const path = normalizeCategoryPath(categoryPath);
    if (!path.length) return false;
    const attempts = Math.max(1, Number(options.attempts) || 1);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const control = findSubitoCategoryControl();
      if (!control) return false;
      const wanted = path.at(-1);
      if (evaNormalize(control.value || control.textContent).includes(evaNormalize(wanted))) return true;
      control.scrollIntoView({ block: "center", behavior: "instant" });
      control.click();
      await wait(250);
      if (control.tagName === "INPUT" || control.tagName === "TEXTAREA") {
        setNativeValue(control, wanted);
        control.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: wanted }));
        control.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(700);
      }
      const root = findOpenChoiceRoot();
      const choice = root ? bestOption(root, wanted) : findVisibleButtonByText(wanted);
      if (choice) {
        choice.scrollIntoView({ block: "center", behavior: "instant" });
        choice.click();
        await wait(800);
        if (evaNormalize(control.value || control.textContent || labelText(control)).includes(evaNormalize(wanted))) return true;
      }
      pressEscape();
      await wait(250);
    }
    return false;
  }

  async function trySelectFacebookCategory(categoryPath, options = {}) {
    const path = normalizeCategoryPath(categoryPath);
    if (!path.length) return false;
    const wanted = path.at(-1);
    const attempts = Math.max(1, Number(options.attempts) || 1);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const control = findFacebookCategoryControl();
      if (!control) return false;
      if (evaNormalize(control.value || control.textContent || labelText(control)).includes(evaNormalize(wanted))) return true;
      control.scrollIntoView({ block: "center", behavior: "instant" });
      clickLikeHuman(control);
      await wait(400);
      let root = findOpenChoiceRoot();
      const activeInput = findActiveSearchInput(root);
      if (activeInput) {
        setNativeValue(activeInput, wanted);
        activeInput.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: wanted }));
        activeInput.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(900);
      }
      root = findOpenChoiceRoot();
      const choice = (root ? bestOption(root, wanted) : null) || findVisibleButtonByText(wanted, root || document);
      if (choice) {
        choice.scrollIntoView({ block: "center", behavior: "instant" });
        clickLikeHuman(choice);
        await wait(900);
        if (evaNormalize(control.value || control.textContent || labelText(control)).includes(evaNormalize(wanted))) return true;
        return true;
      }
      pressEscape();
      await wait(250);
    }
    return false;
  }

  async function trySelectGenericCondition(item = {}) {
    const values = genericConditionValues(item);
    const control = findGenericChoiceControl(["condizione", "condition", "stato dell'articolo", "item condition"], {
      reject: /categoria|category|prezzo|price|titolo|title|descrizione|description|luogo|location|spedizione|shipping/
    });
    if (!control) return false;
    const current = evaNormalize(control.value || control.textContent || labelText(control));
    if (values.some(value => current.includes(evaNormalize(value)))) return true;
    for (const value of values) {
      const ok = await selectGenericChoice(control, value);
      if (ok) return true;
    }
    return false;
  }

  function genericConditionValues(item = {}) {
    const text = evaNormalize([item.sourceCondition, item.title, item.description].filter(Boolean).join(" -> "));
    const isNew = /(nuovo|new|mai usato|sigillato|sealed)/.test(text);
    const isLikeNew = /(ottim|perfett|like new|come nuovo)/.test(text);
    const isDamaged = /(danneggiat|rotto|non funzion|broken|damaged|for parts)/.test(text);
    const isFair = /(discret|accettabil|fair|acceptable|segni di usura)/.test(text);
    if (currentPlatform.key === "subito") {
      if (isDamaged) return ["Danneggiato"];
      if (isNew) return ["Nuovo", "Come nuovo"];
      if (isLikeNew) return ["Come nuovo", "Ottimo"];
      return ["Buono", "Ottimo"];
    }
    if (currentPlatform.key === "facebook") {
      if (isDamaged || isFair) return ["Usato - condizioni accettabili", "Used - fair", "Usato (condizioni accettabili)"];
      if (isNew) return ["Nuovo", "New"];
      if (isLikeNew) return ["Usato - come nuovo", "Used - like new", "Usato (come nuovo)"];
      if (/(ricondizionat|refurbished|rigenerat)/.test(text)) return ["Ricondizionato", "Refurbished"];
      return ["Usato - buono", "Used - good", "Usato (buono)"];
    }
    if (isNew) return ["Nuovo", "New", "Come nuovo"];
    if (isLikeNew) return ["Come nuovo", "Ottime", "Like new"];
    return ["Buono", "Buone", "Good"];
  }

  async function selectGenericChoice(control, wanted) {
    const target = evaNormalize(wanted);
    if (!target) return false;
    control.scrollIntoView({ block: "center", behavior: "instant" });
    clickLikeHuman(control);
    await wait(350);
    let root = findOpenChoiceRoot();
    const activeInput = findActiveSearchInput(root);
    if (activeInput && !/(prezzo|price|titolo|title)/i.test(labelText(activeInput))) {
      setNativeValue(activeInput, wanted);
      activeInput.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: wanted }));
      activeInput.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(650);
    }
    root = findOpenChoiceRoot();
    const choice = (root ? bestOption(root, wanted) : null) || findVisibleButtonByText(wanted, root || document);
    if (!choice) {
      pressEscape();
      return false;
    }
    choice.scrollIntoView({ block: "center", behavior: "instant" });
    clickLikeHuman(choice);
    await wait(700);
    return true;
  }

  function findSubitoCategoryControl() {
    const selectors = [
      'input[name*="category" i]',
      'input[id*="category" i]',
      'input[placeholder*="categoria" i]',
      'button[name*="category" i]',
      'button[id*="category" i]',
      '[role="combobox"][aria-label*="categoria" i]',
      '[data-testid*="category" i]',
      '[data-cy*="category" i]'
    ];
    return [...document.querySelectorAll(selectors.join(","))]
      .find(el => isUsableControl(el) && !el.closest("#eva-panel,#eva-queue-panel")) ||
      findGenericChoiceControl(["categoria", "category"], { reject: /prezzo|price|titolo|title|descrizione|description/ });
  }

  function findFacebookCategoryControl() {
    const controls = [...document.querySelectorAll('input, button, [role="button"], [role="combobox"]')]
      .filter(el => isUsableControl(el) && !el.closest("#eva-panel,#eva-queue-panel"));
    return controls
      .map(el => {
        const text = evaNormalize([
          el.textContent,
          el.value,
          el.getAttribute("aria-label"),
          el.getAttribute("placeholder"),
          el.getAttribute("data-testid"),
          labelText(el),
          el.closest('[role="dialog"], form, main')?.textContent?.slice(0, 300)
        ].filter(Boolean).join(" -> "));
        let score = 0;
        if (/(categoria|category)/.test(text)) score += 80;
        if (/(scegli|seleziona|select|choose)/.test(text)) score += 20;
        if (/(prezzo|price|titolo|title|descrizione|description)/.test(text)) score -= 60;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.el ||
      findGenericChoiceControl(["categoria", "category"], { reject: /prezzo|price|titolo|title|descrizione|description/ });
  }

  function findGenericChoiceControl(keys, options = {}) {
    return bestFormControl(keys, {
      selectors: 'main input, main button, main [role="button"], main [role="combobox"], [role="dialog"] input, [role="dialog"] button, [role="dialog"] [role="button"], [role="dialog"] [role="combobox"], form input, form button, form [role="button"], form [role="combobox"]',
      prefer: options.prefer || /(scegli|seleziona|select|choose|categoria|category|condizione|condition|stato)/,
      reject: options.reject
    });
  }

  function findActiveSearchInput(root = findOpenChoiceRoot()) {
    const candidates = [
      document.activeElement,
      ...(root ? root.querySelectorAll('input[type="search"], input[role="combobox"], input[placeholder*="cerca" i], input[placeholder*="search" i], input:not([readonly])') : [])
    ];
    return candidates.find(el => {
      if (el?.tagName !== "INPUT" || !el.getClientRects().length || el.disabled || el.readOnly || el.closest("#eva-panel,#eva-queue-panel")) return false;
      if (root && el !== document.activeElement && !root.contains(el)) return false;
      if (root && el === document.activeElement && !root.contains(el) && !el.matches('[type="search"], [role="combobox"]')) return false;
      const text = evaNormalize(controlText(el));
      return !/(titolo|title|prezzo|price|descrizione|description|email|password|telefono|phone|localita|luogo|location)/.test(text);
    }) || null;
  }

  function findOpenChoiceRoot() {
    const selectors = [
      '[role="listbox"]',
      '[role="menu"]',
      '[data-testid*="dropdown" i]',
      '[data-cy*="dropdown" i]',
      '[class*="dropdown" i]',
      '[class*="popover" i]',
      'dialog[open]',
      '[role="dialog"]'
    ];
    return [...document.querySelectorAll(selectors.join(","))]
      .filter(el => el.getClientRects().length && !el.closest("#eva-panel,#eva-queue-panel") && el.querySelector('button, [role="option"], li'))
      .sort((a, b) => choiceRootScore(b) - choiceRootScore(a))[0] || null;
  }

  function choiceRootScore(element) {
    let score = 0;
    if (element.matches('[role="listbox"]')) score += 100;
    if (element.matches('[data-testid*="dropdown" i], [data-cy*="dropdown" i]')) score += 80;
    if (element.matches('[role="menu"], dialog[open], [role="dialog"]')) score += 55;
    const style = getComputedStyle(element);
    if (style.position === "fixed" || style.position === "absolute") score += 20;
    return score;
  }

  function findVisibleButtonByText(wanted, root = document) {
    const wantedText = evaNormalize(wanted);
    return [...root.querySelectorAll('button, [role="button"], [role="option"], li')]
      .filter(el => el.getClientRects().length && !el.closest("#eva-panel,#eva-queue-panel"))
      .map(el => {
        const text = evaNormalize(el.textContent);
        const score = text === wantedText ? 100 : text.startsWith(wantedText) ? 75 : text.includes(wantedText) ? 45 : 0;
        return { el, score, length: text.length };
      })
      .filter(entry => entry.score > 0 && entry.length < 180)
      .sort((a, b) => b.score - a.score || a.length - b.length)[0]?.el || null;
  }

  async function forceCurrentFixedCategory() {
    if (busy) return;
    busy = true;
    try {
      const data = await chrome.storage.local.get(["fixedCategoryPath", "queue", "cursor"]);
      const fixedCategoryPath = normalizeCategoryPath(data.fixedCategoryPath);
      if (!fixedCategoryPath.length) {
        showPanelNotice("Non hai ancora impostato una categoria universale.");
        return;
      }
      showPanelNotice("Forzatura della categoria in corso…");
      const selected = await trySelectCategory(fixedCategoryPath, { force: true, attempts: 3 });
      const item = (data.queue || [])[data.cursor || 0];
      const details = { filled: 0, total: 0 };
      if (item) await updateCurrentItem({ lastCategoryDetailsReport: details });
      showPanelNotice(selected
        ? `Categoria confermata.`
        : `Vinted non ha confermato ?${fixedCategoryPath.at(-1)}?. Selezionala manualmente, salvala di nuovo e riprova.`);
    } finally {
      busy = false;
    }
  }

  async function fillCurrentCategoryDetails() {
    if (busy) return;
    busy = true;
    try {
      const { queue = [], cursor = 0 } = await chrome.storage.local.get(["queue", "cursor"]);
      const item = queue[cursor];
      if (!item) return;
      const details = { filled: 0, total: 0 };
      await updateCurrentItem({ lastCategoryDetailsReport: details });
      showPanelNotice(details.total
        ? `Voci categoria: ${details.filled}/${details.total} compilate.`
        : "Non ho trovato voci categoria compilabili in questa pagina.");
    } finally {
      busy = false;
    }
  }

  async function fillCategoryDetails(item, options = {}) {
    const suggestions = suggestCategoryDetails(item);
    const brandValues = sanitizeBrandValues(options.fixedBrand ? [options.fixedBrand] : suggestions.brand);
    const colorValues = sanitizeColorValues(options.fixedColor ? [options.fixedColor] : suggestions.colors);
    const tasks = [
      { key: "brand", values: brandValues },
      { key: "condition", values: suggestions.condition },
      { key: "colors", values: colorValues, multi: true }
    ];
    let filled = 0;
    const attempted = [];
    for (const task of tasks) {
      if (options.skipBrand && task.key === "brand") continue;
      const field = VINTED_DETAIL_FIELDS[task.key];
      const ok = await trySelectDetailField(field, task.values, { multi: task.multi, attempts: options.attempts });
      if (ok == null) continue;
      attempted.push({ key: task.key, ok, values: task.values });
      if (ok) filled++;
      await wait(250);
    }
    return { filled, total: attempted.length, attempted };
  }

  async function fillVintedParametriDetails(item, params = getItemParametri(item), signature = "") {
    const suggested = suggestCategoryDetails(item);
    const tasks = [
      { key: "brand", values: paramValues(params.brand).length ? paramValues(params.brand) : suggested.brand, sanitize: sanitizeBrandValues },
      { key: "size", values: paramValues(params.size) },
      { key: "colors", values: paramValues(params.color || params.colorIds).length ? paramValues(params.color || params.colorIds) : suggested.colors, sanitize: sanitizeColorValues, multi: true },
      { key: "material", values: paramValues(params.material), multi: true },
      // Vinted usa normalmente "Medio"; le alternative coprono varianti di
      // etichetta senza mai lasciare vuota la dimensione del pacco.
      { key: "packageSize", values: paramValues(params.packageSize || params.packageSizeId).length ? paramValues(params.packageSize || params.packageSizeId) : ["Medio", "Media", "Pacco medio", "Medium"], force: true }
    ];
    let filled = 0;
    let total = 0;
    for (const task of tasks) {
      let values = task.values;
      if (task.sanitize) values = task.sanitize(values);
      if (!values.length) continue;
      const field = VINTED_DETAIL_FIELDS[task.key];
      const ok = await trySelectDetailField(field, values, { multi: task.multi, force: task.force, attempts: 2 });
      if (ok == null) continue;
      total++;
      if (ok) filled++;
    }
    await updateCurrentItem({ parametriAppliedSignature: signature });
    return { filled, total };
  }

  function getItemParametri(item = {}) {
    const params = item.parametri && typeof item.parametri === "object" ? item.parametri : {};
    const categorySource = params.categoryFinal || params.categoryPath || item.sourceCategory || "";
    return {
      ...params,
      title: cleanText(params.title || ""),
      description: cleanText(params.description || ""),
      price: cleanText(params.price || ""),
      condition: cleanText(params.condition || ""),
      categoryFinal: cleanText(params.categoryFinal || item.sourceCategory || ""),
      categoryPath: normalizeCategoryPath(categorySource),
      brand: cleanText(params.brand || ""),
      size: cleanText(params.size || params.sizeId || ""),
      color: cleanText(params.color || params.colorIds || ""),
      material: cleanText(params.material || ""),
      packageSize: cleanText(params.packageSize || params.packageSizeId || ""),
      isbn: cleanIsbn(params.isbn || "")
    };
  }

  function paramValues(value) {
    return [...new Set(String(value || "")
      .split(/\s*(?:,|;|\||\/|->|>)\s*/)
      .map(cleanText)
      .filter(Boolean))];
  }

  function suggestCategoryDetails(item) {
    const haystack = evaNormalize([item.title, item.description, item.sourceCategory, normalizeCategoryPath(item.categoryPath).join(" -> ")].filter(Boolean).join(" -> "));
    return {
      brand: suggestBrand(haystack),
      condition: [item.vintedCondition || evaMapCondition(item.sourceCondition)],
      colors: suggestColors(haystack)
    };
  }

  function suggestBrand(haystack) {
    const brands = [
      "Apple", "Samsung", "Sony", "Nintendo", "Microsoft", "Xiaomi", "Huawei", "Nike", "Adidas", "Puma",
      "Lego", "Disney", "Ikea", "Zara", "H&M", "Gucci", "Prada", "Louis Vuitton", "Canon", "Nikon"
    ];
    const found = brands.find(brand => haystack.includes(evaNormalize(brand)));
    return sanitizeBrandValues(found ? [found] : ["Senza marca", "No brand", "Nessun brand", "Unbranded", "Altro"]);
  }

  const NON_BRAND_VALUES = new Set([
    "multicolore", "multi colore", "multicolor", "multi color", "colorato", "colorata",
    "nero", "black", "bianco", "white", "avorio", "ivory", "blu", "blue", "azzurro",
    "rosso", "red", "verde", "green", "giallo", "yellow", "rosa", "pink",
    "grigio", "grey", "gray", "marrone", "brown", "beige", "crema", "cream",
    "arancione", "orange", "viola", "purple", "oro", "dorato", "gold",
    "argento", "silver", "trasparente", "transparent"
  ]);

  function isInvalidBrandValue(value) {
    const normalized = evaNormalize(value);
    return !normalized || NON_BRAND_VALUES.has(normalized) || /^(colore|colori|colour|colors)$/.test(normalized);
  }

  function sanitizeBrandValues(values) {
    const cleaned = [...new Set((values || []).map(cleanText).filter(Boolean))]
      .filter(value => !isInvalidBrandValue(value));
    return cleaned.length ? cleaned : ["Senza marca", "No brand", "Nessun brand", "Unbranded", "Altro"];
  }

  function sanitizeColorValues(values) {
    const allowed = new Set(["multicolore", "nero", "bianco", "blu", "rosso", "verde", "giallo", "rosa", "grigio", "marrone", "beige", "arancione", "viola", "oro", "argento"]);
    const cleaned = [...new Set((values || []).map(value => cleanText(value).toLowerCase()).filter(value => allowed.has(value)))];
    return cleaned.length ? cleaned : ["multicolore"];
  }

  function suggestColors(haystack) {
    const rules = [
      ["nero", ["nero", "black"]], ["bianco", ["bianco", "white", "avorio", "ivory"]],
      ["blu", ["blu", "blue", "azzurro"]], ["rosso", ["rosso", "red"]],
      ["verde", ["verde", "green"]], ["giallo", ["giallo", "yellow"]],
      ["rosa", ["rosa", "pink"]], ["grigio", ["grigio", "grey", "gray"]],
      ["marrone", ["marrone", "brown"]], ["beige", ["beige", "crema", "cream"]],
      ["arancione", ["arancione", "orange"]], ["viola", ["viola", "purple"]],
      ["oro", ["oro", "dorato", "gold"]], ["argento", ["argento", "silver"]]
    ];
    const colors = rules
      .filter(([, words]) => words.some(word => haystack.includes(evaNormalize(word))))
      .map(([color]) => color);
    if (colors.length) return colors.slice(0, 2);
    if (/(decorativ|porcellana|ceramica|statua|statuetta|quadro|dipinto|soprammobile)/.test(haystack)) return ["multicolore", "bianco"];
    return ["multicolore"];
  }

  // Maiuscole: CronoBridge mette tutto minuscolo tranne la prima lettera.
  // Duo AI può chiedere di lasciare il testo com'è (textCaseMode "keep"):
  // allora si sistemano solo i testi scritti TUTTI IN MAIUSCOLO.
  // «smart» (di norma su Vinted) sistema il titolo e lascia la descrizione
  // com'è scritta.
  const defaultTextCase = () => currentPlatform.key === "vinted" ? "smart" : "";
  let textCaseMode = defaultTextCase();
  function shouty(text = "") {
    const letters = text.match(/\p{L}/gu) || [];
    const upper = letters.filter(c => c !== c.toLocaleLowerCase("it-IT")).length;
    return letters.length >= 4 && upper / letters.length > 0.7;
  }
  function lowerUnlessKept(text = "") {
    return textCaseMode && !shouty(text) ? text : text.toLocaleLowerCase("it-IT");
  }

  function sentenceCaseOnly(value = "") {
    const text = lowerUnlessKept(cleanText(value));
    return text.replace(/(\p{L})/u, char => char.toLocaleUpperCase("it-IT"));
  }

  function sentenceCaseDescription(value = "") {
    const text = String(value || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .map(line => cleanText(line))
      // Riga TUTTA MAIUSCOLA riportata in minuscolo: maiuscola a inizio frase.
      .map(line => textCaseMode && shouty(line)
        ? lowerUnlessKept(line).replace(/(^\P{L}*|[.!?]\s+)(\p{L})/gu, (_, before, char) => before + char.toLocaleUpperCase("it-IT"))
        : lowerUnlessKept(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text.replace(/(\p{L})/u, char => char.toLocaleUpperCase("it-IT"));
  }

  // Vinted accetta al massimo 2000 caratteri: si taglia a fine frase o riga.
  const DESCRIPTION_LIMIT = 2000;
  function fitDescription(text = "", limit = DESCRIPTION_LIMIT) {
    if (text.length <= limit) return text;
    const cut = text.slice(0, limit + 1);
    const end = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". ") + 1);
    return text.slice(0, end > limit / 2 ? end : cut.lastIndexOf(" ")).trim();
  }

  function formatListingDescription(value = "") {
    let text = cleanMarketplaceDescription(value);
    if (currentPlatform.key === "vinted") {
      text = text.split("\n").map(line => line
        .replace(/^(?:ebay\b\s*)?(?:div|p)\s*>+\s*[-:–—\s]*/i, "")
        .replace(/\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)*ebay\.[a-z]{2,}(?:\.[a-z]{2,})?(?:\/[^\s<>()]*)?/gi, "")
        .replace(/\b(?:(?:su|sul|sulla|da|di|in|tramite|via|on)\s+)?e-?bay\b/gi, "")
        .replace(/^\s*[:–—|>.,;]+\s*/, "")
        .replace(/\s+([,.!?;:])/g, "$1")
        .trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    }
    return sentenceCaseDescription(text);
  }

  function cleanMarketplaceDescription(value = "") {
    const text = String(value || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(?:p|div|li|section|article)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&euro;/gi, "euro");
    return text
      .split("\n")
      .map(cleanDescriptionLine)
      // Le righe vuote separano le parti del testo: si tengono.
      .filter(line => !line || !isMarketplaceDescriptionNoise(line))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function cleanDescriptionLine(value = "") {
    return cleanText(value)
      .replace(/^(?:descrizione|description)\s*[:=\-]\s*/i, "")
      // Il trattino singolo di un elenco («- Autore») si tiene.
      .replace(/^(?:(?:[>+*#_=|/\\]|-(?=\s*[-:>]))\s*)+/, "")
      .replace(/(?:\s*[+=_*#|]{2,}\s*)+/g, " ")
      .replace(/(?:\s*-{3,}\s*)+/g, " ")
      .replace(/\s*(?:\|\s*|-+\s*)eBay(?:\.[a-z.]+)?\s*$/i, "")
      .replace(/\s+([,.!?;:])/g, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function isMarketplaceDescriptionNoise(value = "") {
    const text = cleanText(value).toLocaleLowerCase("it-IT");
    if (!text || /^(?:[-_=+*#|/\\]\s*){2,}$/.test(text)) return true;
    return /^(?:ebay|vinted)$/.test(text)
      || /^(?:descrizione|description)\s*[:=\-]?$/.test(text)
      || /^(?:oggetto|item)\s+(?:n\.?|number|id)\b/.test(text)
      || /^seller assumes all responsibility\b/.test(text)
      || /^(?:postage, returns and payments|spedizione, restituzioni e pagamenti)\b/.test(text)
      || /^some sellers use ads to promote unique inventory\b/.test(text)
      || /^alcuni venditori usano gli annunci per promuovere\b/.test(text)
      || /^(?:le\s+)?migliori offerte\b/.test(text)
      || /^the best deals\b/.test(text)
      || /^shop (?:with confidence|for deals)\b/.test(text)
      || (/\bebay\b/.test(text) && /\b(?:offerte|deals|annunci|promuovere|ads|advertising)\b/.test(text) && text.length < 220);
  }

  function hasUsableEbayDescription(value = "") {
    return Boolean(cleanText(value)) && !isEbayPlaceholderDescription(value);
  }

  function chooseEbayDescription(savedDescription = "", discoveredDescription = "") {
    if (hasUsableEbayDescription(savedDescription)) return cleanText(savedDescription);
    return hasUsableEbayDescription(discoveredDescription) ? cleanText(discoveredDescription) : "";
  }

  function isEbayItem(item = {}) {
    const url = String(item.ebayUrl || item.itemUrl || "");
    try { return new URL(url).hostname.toLowerCase().includes("ebay."); } catch {}
    return /(?:^|\.)ebay\.[a-z.]+(?:\/|$)/i.test(url);
  }

  // Il refresh e deliberatamente limitato alla descrizione: non richiama
  // DISCOVER_EBAY_IMAGES e quindi non genera finestre/schede eBay durante la
  // compilazione del modulo Vinted.
  async function refreshOfficialEbayDescription(item = {}) {
    if (!isEbayItem(item)) return item;
    try {
      const result = await chrome.runtime.sendMessage({
        type: "REFRESH_EBAY_DESCRIPTION",
        item: {
          itemUrl: item.itemUrl || item.ebayUrl,
          ebayUrl: item.ebayUrl || item.itemUrl,
          itemNumber: item.itemNumber || item.itemId || "",
          itemId: item.itemId || item.itemNumber || "",
          title: item.title || "",
          description: item.description || ""
        }
      });
      // È già solo il testo del venditore: niente filtri, e gli a capo restano.
      const officialDescription = String(result?.description || "").trim();
      // La copia salvata ripulita dal service worker: "" se era testo di eBay.
      const saved = typeof result?.savedDescription === "string" ? result.savedDescription : String(item.description || "");
      // Una risposta valida dell'endpoint ha sempre priorita sulla copia
      // memorizzata: evita di riproporre testi promozionali o vecchi.
      const description = officialDescription || (hasUsableEbayDescription(saved) ? saved.trim() : "");
      if (!officialDescription && description === String(item.description || "")) return item;
      const nextItem = {
        ...item,
        description,
        descriptionSource: officialDescription ? "ebay_item" : (item.descriptionSource || ""),
        descriptionFetchedAt: officialDescription ? new Date().toISOString() : (item.descriptionFetchedAt || "")
      };
      await updateCurrentItem({
        description: nextItem.description,
        descriptionSource: nextItem.descriptionSource,
        descriptionFetchedAt: nextItem.descriptionFetchedAt
      });
      return nextItem;
    } catch {
      // Se eBay non risponde, manteniamo la descrizione verificata gia salvata
      // invece di svuotare il campo Vinted.
      return item;
    }
  }

  function isEbayPlaceholderDescription(value = "") {
    const text = cleanText(value).toLocaleLowerCase("it-IT");
    if (!text) return true;
    return /^(?:le\s+)?migliori offerte\b|^the best deals\b|^best offers\b|^great deals\b|^scopri (?:le )?migliori offerte\b|^find (?:great|the best) deals\b|^shop (?:with confidence|for deals)\b/.test(text)
      || /^some sellers use ads to promote unique inventory\b|^alcuni venditori usano gli annunci per promuovere/i.test(text)
      || /turn off your ad blocker so you don'?t miss a thing|disattiva il blocco (?:degli )?annunci per non perderti nulla/i.test(text)
      || /\b(?:le\s+)?migliori offerte per .{0,140}\b(?:su )?ebay\b/.test(text)
      || /\bthe best deals for .{0,140}\bon ebay\b/.test(text)
      || (/\bebay\b/.test(text) && /\b(?:scopri|trova|risparmia|offerte|deals|best offers)\b/.test(text) && text.length < 420);
  }

  function clearAutomaticEbayPlaceholder() {
    const input = findDescriptionInput(["description", "descrizione", "descrivi"]);
    const current = cleanText(input?.value || input?.textContent || "");
    if (!input || !isEbayPlaceholderDescription(current)) return false;
    setElementValue(input, "");
    return true;
  }

  function setField(keys, value) {
    if (!value) return false;
    const target = bestFormControl(keys, {
      selectors: "main input, main textarea, [role='dialog'] input, [role='dialog'] textarea, form input, form textarea, input, textarea",
      prefer: new RegExp(keys.map(escapeRegExp).join("|"), "i"),
      reject: /prezzo|price|categoria|category|descrizione|description|cerca|search|email|password|telefono|phone|cap|zip|localita|luogo|location|indirizzo|address/
    });
    if (!target) return false;
    if (target.matches("input, textarea")) writeInputLikeUser(target, value);
    else setElementValue(target, value);
    return controlContainsValue(target, value);
  }

  function findTitleInput() {
    const selectors = [
      'input[data-testid*="title" i]',
      'input[name*="title" i]',
      'input[id*="title" i]',
      'input[placeholder*="titolo" i]',
      'input[placeholder*="title" i]',
      'input[aria-label*="titolo" i]',
      'input[aria-label*="title" i]'
    ];
    const direct = [...document.querySelectorAll(selectors.join(","))]
      .find(el => isUsableControl(el) && !el.closest("#eva-panel,#eva-queue-panel"));
    return direct || bestFormControl(["title", "titolo", "nome"], {
      selectors: "main input, [role='dialog'] input, form input, input",
      prefer: /titolo|title|nome articolo|nome dell'articolo/,
      reject: /prezzo|price|categoria|category|descrizione|description|cerca|search|email|password|telefono|phone/
    });
  }

  function vintedTitleValue(value, plain = false) {
    const field = findTitleInput();
    const min = field?.minLength > 0 ? field.minLength : 5;
    const max = field?.maxLength > 0 ? field.maxLength : 100;
    const core = globalThis.CronoBridgeAutopilotCore;
    if (core && !plain && textCaseMode === "smart") return { min, value: core.listingTitle(value, { min, max }) };
    const formatted = core?.vintedTitle(value, { min, max, plain }) ?? cleanText(value);
    return { min, value: sentenceCaseOnly(plain ? formatted.toLocaleLowerCase("it-IT") : formatted) };
  }

  async function repairVintedTitle() {
    if (!lastListingTexts) return false;
    const title = vintedTitleValue(lastListingTexts.title, true);
    if (title.value.length < title.min || titleContainsValue(title.value)) return false;
    if (!await setTitleVerified(title.value)) return false;
    lastListingTexts.title = title.value;
    return true;
  }

  let lastBookIsbn = "";
  async function repairVintedIsbn(forceItalian, reenter = false) {
    const input = isbnInput();
    const value = input && (reenter ? lastBookIsbn : globalThis.CronoBridgeAutopilotCore?.equivalentIsbn13(input.value));
    if (!value) return false;
    writeInputLikeUser(input, value);
    await wait(window.__cronoBridgeAutopilotTiming?.isbnSettle ?? 1200);
    const language = await completeBookLanguage({ forceItalian, waitForField: true });
    const ok = language !== false && cleanIsbn(isbnInput()?.value || "").toUpperCase() === value && await restoreListingTexts() !== false;
    if (ok) lastBookIsbn = value;
    return ok;
  }

  function titleContainsValue(expected) {
    const input = findTitleInput();
    return Boolean(input) && input.value.trim() === String(expected).trim();
  }

  async function setTitleVerified(value) {
    const text = String(value || "").trim();
    if (!text) return false;
    for (let attempt = 0; attempt < 3; attempt++) {
      const target = findTitleInput();
      if (!target) return false;
      writeInputLikeUser(target, text);
      await wait(150 + attempt * 100);
      if (!titleContainsValue(text)) continue;
      await wait(220);
      if (titleContainsValue(text)) return true;
    }
    return titleContainsValue(text);
  }

  function setDescription(value) {
    if (!value) return false;
    const descriptionKeys = ["description", "descrizione", "descrivi", "descrizione dell'articolo", "descrizione articolo"];
    const direct = findDescriptionInput(descriptionKeys);
    // Vinted e un modulo React: la sequenza nativa input/change e piu
    // affidabile della semplice assegnazione di .value, che puo essere
    // sostituita dal rendering successivo del sito.
    if (direct?.matches("input, textarea")) {
      writeInputLikeUser(direct, value);
      return controlContainsValue(direct, value);
    }
    if (direct && setElementValue(direct, value)) return true;
    if (setField(descriptionKeys, value)) return true;
    const editable = [...document.querySelectorAll('[contenteditable="true"], [role="textbox"], .ProseMirror, [data-testid*="description"], [data-testid*="descr"], [data-testid*="description"] [contenteditable], [data-testid*="descr"] [contenteditable]')]
      .find(el => {
        const text = [
          el.getAttribute("aria-label"),
          el.getAttribute("placeholder"),
          el.getAttribute("data-testid"),
          el.getAttribute("name"),
          el.getAttribute("id"),
          labelText(el),
          el.closest("[data-testid]")?.getAttribute("data-testid"),
          el.closest("label")?.textContent
        ].filter(Boolean).join(" -> ").toLowerCase();
        return /descri|description|descrivi/.test(text) || el.matches('.ProseMirror, [contenteditable="true"][role="textbox"]');
      });
    if (!editable) return false;
    editable.focus();
    if (editable.isContentEditable) {
      document.execCommand?.("selectAll", false, null);
      document.execCommand?.("insertText", false, value);
      if (cleanText(editable.textContent).length < Math.min(cleanText(value).length, 20)) editable.textContent = value;
    } else {
      editable.textContent = value;
    }
    editable.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    editable.dispatchEvent(new Event("change", { bubbles: true }));
    editable.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  }

  async function setDescriptionVerified(value, exact = false) {
    const text = String(value || "").trim();
    if (!text) return false;
    const descriptionKeys = ["description", "descrizione", "descrivi", "descrizione dell'articolo", "descrizione articolo"];
    // Facciamo anche una verifica ritardata: Vinted puo ridisegnare il campo
    // subito dopo la selezione di categoria o il caricamento delle foto.
    for (let attempt = 0; attempt < 3; attempt++) {
      const direct = findDescriptionInput(descriptionKeys);
      if (direct?.matches("input, textarea")) writeInputLikeUser(direct, text);
      else setDescription(text);
      await wait(180 + attempt * 110);
      if (!descriptionContainsValue(text, exact)) continue;
      await wait(260);
      if (descriptionContainsValue(text, exact)) return true;
    }
    return descriptionContainsValue(text, exact);
  }

  function descriptionContainsValue(expected, exact = false) {
    const direct = findDescriptionInput(["description", "descrizione", "descrivi", "descrizione dell'articolo", "descrizione articolo"]);
    if (exact) return Boolean(direct) && String("value" in direct ? direct.value : direct.innerText).trim() === expected.trim();
    if (direct) return controlContainsValue(direct, expected);
    const editable = [...document.querySelectorAll('[contenteditable="true"], [role="textbox"], .ProseMirror')]
      .find(el => !el.closest("#eva-panel,#eva-queue-panel") && el.getClientRects().length);
    return Boolean(editable) && evaNormalize(cleanText(editable.textContent)).includes(evaNormalize(expected).slice(0, 40));
  }

  function bestFormControl(keys, options = {}) {
    const normalizedKeys = keys.map(evaNormalize).filter(Boolean);
    const selector = options.selectors || "input, textarea, button, [role='button'], [role='combobox'], [contenteditable='true']";
    const candidates = [...document.querySelectorAll(selector)]
      .filter(el => isUsableControl(el) && !el.closest("#eva-panel,#eva-queue-panel"));
    return candidates
      .map(el => {
        const text = controlText(el);
        const normalized = evaNormalize(text);
        const context = controlContextText(el);
        const normalizedContext = evaNormalize(context);
        let score = 0;
        for (const key of normalizedKeys) {
          if (normalized === key) score += 180;
          else if (new RegExp(`\\b${escapeRegExp(key)}\\b`).test(normalized)) score += 130;
          else if (normalized.includes(key)) score += 95;
          else if (normalizedContext.includes(key)) score += 22;
        }
        if (options.prefer?.test?.(text)) score += 35;
        else if (options.prefer?.test?.(context)) score += 10;
        if (el.matches("textarea")) score += /descri|description/.test(normalized) ? 30 : 0;
        if (el.matches("input, textarea")) score += 10;
        if (el.matches('[role="combobox"], button, [role="button"]')) score += /(categoria|category|condizione|condition|scegli|seleziona|select|choose)/.test(normalized) ? 20 : 0;
        if (options.reject?.test?.(text)) score -= 180;
        if (/password|email|login|accesso|cerca|search/.test(normalized)) score -= 80;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.el || null;
  }

  function controlText(el) {
    const labelledBy = (el.getAttribute("aria-labelledby") || "")
      .split(/\s+/)
      .map(id => document.getElementById(id)?.textContent)
      .filter(Boolean)
      .join(" -> ");
    return [
      el.name,
      el.id,
      el.placeholder,
      el.value,
      el.textContent,
      el.getAttribute("aria-label"),
      labelledBy,
      el.getAttribute("data-testid"),
      el.getAttribute("data-cy"),
      labelText(el),
      el.closest("label")?.textContent,
      el.closest("[data-testid]")?.getAttribute("data-testid"),
      el.closest("[aria-label]")?.getAttribute("aria-label")
    ].filter(Boolean).join(" -> ");
  }

  function controlContextText(el) {
    return [
      el.parentElement?.textContent?.slice(0, 220),
      el.closest("fieldset, section, [role='group'], [data-testid]")?.textContent?.slice(0, 320)
    ].filter(Boolean).join(" -> ");
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+^${}()|[\]\\]/g, "\\$&");
  }

  function findDescriptionInput(keys) {
    const selectors = [
      'textarea[name*="description" i]',
      'textarea[id*="description" i]',
      'textarea[placeholder*="descr" i]',
      'textarea[aria-label*="descr" i]',
      'textarea[data-testid*="description" i]',
      'textarea[data-testid*="descr" i]',
      'input[name*="description" i]',
      'input[id*="description" i]',
      'input[data-testid*="description" i]'
    ];
    const direct = [...document.querySelectorAll(selectors.join(","))]
      .find(el => isUsableControl(el) && !el.closest("#eva-panel,#eva-queue-panel"));
    if (direct) return direct;
    const scored = bestFormControl(keys, {
      selectors: "main textarea, [role='dialog'] textarea, form textarea, textarea, main input, [role='dialog'] input, form input",
      prefer: /descrizione|description|descrivi|details|dettagli/,
      reject: /prezzo|price|categoria|category|titolo|title|cerca|search|email|password/
    });
    if (scored) return scored;
    return [...document.querySelectorAll("textarea, input")]
      .find(el => {
        const text = [
          el.name,
          el.id,
          el.placeholder,
          el.getAttribute("aria-label"),
          el.getAttribute("data-testid"),
          labelText(el),
          el.closest("label")?.textContent,
          el.closest("[data-testid]")?.getAttribute("data-testid")
        ].filter(Boolean).join(" -> ").toLowerCase();
        return keys.some(key => text.includes(key));
      }) || null;
  }

  function setElementValue(element, value) {
    if (!element) return false;
    element.focus();
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");
    if (descriptor?.set) descriptor.set.call(element, value);
    else if ("value" in element) element.value = value;
    else element.textContent = value;
    element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    element.dispatchEvent(new Event("blur", { bubbles: true }));
    return controlContainsValue(element, value);
  }

  function controlContainsValue(element, expected) {
    const actual = cleanText("value" in element ? element.value : element.textContent);
    const wanted = cleanText(expected);
    if (!wanted) return Boolean(actual);
    const a = evaNormalize(actual);
    const w = evaNormalize(wanted);
    // Inizio e fine: la fine conta per il testo fisso di Duo AI in fondo.
    return a === w || (a.includes(w.slice(0, 40)) && a.includes(w.slice(-30)));
  }

  async function attachImages(sources, options = {}) {
    const uniqueSources = dedupeImageSources(sources, platformPhotoLimit());
    const input = findFileInput();
    if (!input) return { found: uniqueSources.length, uploaded: 0 };
    const alreadyUploaded = existingUploadedImageCount();
    if (alreadyUploaded >= uniqueSources.length) return { found: uniqueSources.length, uploaded: alreadyUploaded, skipped: true };
    const remainingSources = alreadyUploaded > 0 ? uniqueSources.slice(alreadyUploaded) : uniqueSources;
    const transfer = new DataTransfer();
    const fingerprints = new Set();
    for (const source of remainingSources) {
      const result = source.archiveKey
        ? await chrome.runtime.sendMessage({ type: "FETCH_ARCHIVE_IMAGE", key: source.archiveKey })
        : await chrome.runtime.sendMessage({ type: "FETCH_IMAGE", url: source.url });
      if (!result.ok || !result.dataUrl) continue;
      try {
        const blob = await (await fetch(result.dataUrl)).blob();
        const type = result.type || blob.type || "image/jpeg";
        if (!isAcceptedImageBlob(blob, type)) continue;
        const fingerprint = await imageBlobFingerprint(blob);
        if (fingerprints.has(fingerprint)) continue;
        fingerprints.add(fingerprint);
        transfer.items.add(new File([blob], result.name || `foto-${transfer.files.length + 1}.jpg`, { type }));
      } catch { /* una foto non valida non blocca le altre */ }
    }
    if (!transfer.files.length) return { found: uniqueSources.length, uploaded: 0 };
    // Il numero si legge prima: Vinted svuota il campo appena riceve i file, e
    // con lui la stessa lista di file (prima risultavano 0 foto inviate).
    const sent = transfer.files.length;
    const filesSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set;
    if (filesSetter) filesSetter.call(input, transfer.files);
    else input.files = transfer.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const uploaded = await waitForUploadedImages(sent, input, alreadyUploaded);
    return { found: uniqueSources.length, attached: sent, uploaded };
  }

  function dedupeImageSources(sources = [], limit = 10) {
    const seen = new Set();
    const output = [];
    for (const source of sources) {
      const archiveKey = String(source?.archiveKey || "").trim();
      const url = String(source?.url || "").trim();
      if (!archiveKey && !url) continue;
      const ebayId = url.match(/\/images\/g\/([^/?#]+)/i)?.[1];
      const key = archiveKey
        ? `archive:${archiveKey}`
        : ebayId
          ? `ebay:${ebayId.toLowerCase()}`
          : `url:${url.replace(/([?&](?:width|height|w|h|size|quality)=[^&]*)/gi, "").replace(/s-l\d+/gi, "s-l")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      output.push(archiveKey ? { archiveKey } : { url });
      if (output.length >= limit) break;
    }
    return output;
  }

  async function imageBlobFingerprint(blob) {
    const bytes = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    let hash = 2166136261;
    for (const byte of bytes) {
      hash ^= byte;
      hash = Math.imul(hash, 16777619);
    }
    return `${blob.size}:${hash >>> 0}`;
  }

  function isAcceptedImageBlob(blob, type = "") {
    if (!(blob instanceof Blob) || !blob.size || blob.size > 16 * 1024 * 1024) return false;
    const mime = String(type || blob.type).toLowerCase();
    const allowed = currentPlatform.key === "subito"
      ? ["image/jpeg", "image/jpg", "image/png", "image/gif"]
      : ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"];
    return allowed.includes(mime);
  }

  function existingUploadedImageCount() {
    if (currentPlatform.key === "vinted") {
      const grid = document.querySelector('[data-testid="media-upload-grid"]');
      if (!grid) return 0;
      return Math.max(
        grid.querySelectorAll('img[data-testid^="media-select-photo-"]').length,
        grid.querySelectorAll('img[src^="blob:"], img[src^="data:image"], [data-testid*="media-preview"], [data-testid*="uploaded"]').length,
        grid.querySelectorAll('button[aria-label*="rimuovi" i], button[aria-label*="remove" i]').length
      );
    }
    const previewSelectors = [
      'main img[src^="blob:"]',
      'main img[src^="data:image"]',
      '[data-testid*="photo-preview" i]',
      '[data-testid*="image-preview" i]',
      '[data-testid*="media-preview" i]',
      '[data-cy*="photo-preview" i]',
      '[data-cy*="image-preview" i]',
      'button[aria-label*="rimuovi" i][aria-label*="foto" i]',
      'button[aria-label*="remove" i][aria-label*="photo" i]'
    ];
    return Math.max(0, ...previewSelectors.map(selector => [...document.querySelectorAll(selector)]
      .filter(el => el.getClientRects().length && !el.closest("#eva-panel,#eva-queue-panel")).length));
  }

  function findFileInput() {
    return [...document.querySelectorAll('input[type="file"]')]
      .filter(el => !el.disabled && !el.closest("#eva-panel,#eva-queue-panel"))
      .map(el => {
        const text = evaNormalize([
          el.accept,
          el.name,
          el.id,
          el.getAttribute("aria-label"),
          el.getAttribute("data-testid"),
          el.getAttribute("data-cy"),
          labelText(el),
          el.parentElement?.textContent?.slice(0, 160)
        ].filter(Boolean).join(" -> "));
        let score = 0;
        if (/image|foto|photo|media|immagin/.test(text)) score += 100;
        if (el.multiple) score += 30;
        if (el.closest("main, form, [role='dialog']")) score += 20;
        if (/avatar|profil|document/.test(text)) score -= 100;
        if (/video/.test(text) && !/image|foto|photo/.test(text)) score -= 80;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.el || null;
  }

  async function trySelectCategory(categoryPath, options = {}) {
    const path = normalizeCategoryPath(categoryPath);
    if (!path.length) return false;
    if (isModernVinted()) return pickCategory(path);
    const trigger = await waitForVintedCategoryTrigger(4500);
    if (!trigger) return false;
    if (!options.force && categorySelectionMatches(trigger, path)) return true;

    const attempts = Math.max(1, Number(options.attempts) || 1);
    for (let attempt = 0; attempt < attempts; attempt++) {
      pressEscape();
      await wait(120);
      trigger.scrollIntoView({ block: "center", behavior: "instant" });
      trigger.click();

      let root = await waitForVintedCategoryRoot(3000);
      if (!root) continue;
      const search = [...root.querySelectorAll('#catalog-search-input, input[type="search"], input[role="combobox"], input[placeholder*="cerca" i], input[placeholder*="search" i]')]
        .find(element => element.getClientRects().length && element !== trigger) || null;

      // Cerca direttamente la sottocategoria finale. Nei risultati Vinted mostra
      // anche il percorso, così possiamo preferire quello con gli antenati giusti.
      if (search) {
        setNativeValue(search, path.at(-1));
        search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: path.at(-1) }));
        search.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(900 + attempt * 250);
        root = findVisibleCategoryRoot() || root;
        const result = bestCategoryResult(root, path);
        if (result) {
          result.scrollIntoView({ block: "center", behavior: "instant" });
          result.click();
          if (await waitForCategorySelection(trigger, path, 1800)) return true;
        }
      }

      // Se la ricerca non finalizza la scelta, riparte dalla radice e percorre
      // ogni livello. Continua anche quando un clic apre una sottocategoria.
      pressEscape();
      await wait(120);
      trigger.click();
      root = await waitForVintedCategoryRoot(2500);
      if (!root) continue;
      for (const category of path) {
        root = findVisibleCategoryRoot() || root;
        const choice = bestCategoryStep(root, category);
        if (!choice) break;
        choice.scrollIntoView({ block: "center", behavior: "instant" });
        choice.click();
        await wait(650);
        if (categorySelectionMatches(trigger, path)) return true;
      }

      if (await waitForCategorySelection(trigger, path, 900)) return true;
    }
    pressEscape();
    return categorySelectionMatches(trigger, path);
  }

  function findVisibleCategoryRoot() {
    return [...document.querySelectorAll('[data-testid="catalog-select-dropdown-content"], [role="listbox"], [data-testid*="catalog" i][data-testid*="content" i]')]
      .find(element => element.getClientRects().length && !element.closest("#eva-panel,#eva-queue-panel") && element.querySelector('[role="button"], [role="option"], button, li'))
      || findOpenChoiceRoot();
  }

  function findVintedCategoryTrigger() {
    const exact = [...document.querySelectorAll([
      'input[data-testid="catalog-select-dropdown-input"]',
      'input[data-testid*="catalog" i][data-testid$="input" i]',
      'input[name*="category" i]',
      'input[id*="category" i]',
      '[role="combobox"][aria-label*="categoria" i]',
      '[role="combobox"][aria-label*="category" i]'
    ].join(","))].find(isUsableControl);
    return exact || bestFormControl(["categoria", "category", "catalogo", "catalog"], {
      selectors: 'main input, main button, main [role="button"], main [role="combobox"]',
      prefer: /categoria|category|catalogo|catalog/,
      reject: /condizion|condition|prezzo|price|titolo|title|descrizione|description/
    });
  }

  async function waitForVintedCategoryTrigger(timeout = 3500) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const trigger = findVintedCategoryTrigger();
      if (trigger) return trigger;
      await wait(120);
    }
    return null;
  }

  async function waitForVintedCategoryRoot(timeout = 3000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const root = findVisibleCategoryRoot();
      if (root) return root;
      await wait(100);
    }
    return null;
  }

  function bestCategoryStep(root, wanted) {
    const target = evaNormalize(wanted);
    return [...root.querySelectorAll('[role="button"], [role="option"], button, li')]
      .filter(element => element.tagName !== "A" && element.getClientRects().length)
      .map(element => {
        const title = element.querySelector('[data-testid$="--title"]')?.textContent || element.textContent;
        const text = evaNormalize(title);
        const score = text === target ? 100 : text.startsWith(target) ? 70 : text.includes(target) ? 40 : 0;
        return { element, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.element || null;
  }

  function categorySelectionMatches(trigger, path) {
    const currentTrigger = trigger.isConnected
      ? trigger
      : findVintedCategoryTrigger();
    if (!currentTrigger) return false;
    const selected = evaNormalize([
      currentTrigger.value,
      currentTrigger.getAttribute("aria-valuetext"),
      currentTrigger.getAttribute("data-value"),
      labelText(currentTrigger),
      currentTrigger.closest(".c-input, [data-testid]")?.textContent
    ].filter(Boolean).join(" -> "));
    const leaf = evaNormalize(path.at(-1));
    return Boolean(selected && leaf && (selected === leaf || selected.includes(leaf)));
  }

  async function waitForCategorySelection(trigger, path, timeout) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      if (categorySelectionMatches(trigger, path)) return true;
      await wait(100);
    }
    return false;
  }

  async function trySelectCondition(value, options = {}) {
    if (!value) return false;
    if (isModernVinted()) return pickCondition(vintedConditionCandidates(value)[0]);
    const attempts = options.attempts || 1;
    const wantedValues = vintedConditionCandidates(value);
    for (let attempt = 0; attempt < attempts; attempt++) {
      const trigger = await waitForDetailTrigger(VINTED_DETAIL_FIELDS.condition, 4500);
      if (!trigger) { await wait(500); continue; }
      const current = evaNormalize([trigger.value, trigger.getAttribute("aria-valuetext"), labelText(trigger)].filter(Boolean).join(" -> "));
      if (wantedValues.some(wanted => current.includes(evaNormalize(wanted)))) return true;
      trigger.scrollIntoView({ block: "center", behavior: "instant" });
      trigger.click();
      await wait(250);
      const root = await waitForOpenDropdown(VINTED_DETAIL_FIELDS.condition, 3500);
      if (!root) { await wait(500); continue; }
      const choice = wantedValues.map(wanted => bestOption(root, wanted)).find(Boolean);
      if (!choice) { document.body.click(); await wait(500); continue; }
      choice.click();
      if (await waitForDetailSelection(trigger, wantedValues[0], current, 1400)) return true;
      const updated = evaNormalize([trigger.value, trigger.getAttribute("aria-valuetext"), labelText(trigger)].filter(Boolean).join(" -> "));
      if (wantedValues.some(wanted => updated.includes(evaNormalize(wanted)))) return true;
    }
    return false;
  }

  function vintedConditionCandidates(value = "") {
    const normalized = evaNormalize(value);
    const candidates = [cleanText(value)];
    if (/(nuovo con cartell|new with tag|sigillat)/.test(normalized)) candidates.push("Nuovo con cartellino", "Nuovo");
    else if (/(nuovo|new|mai usato)/.test(normalized)) candidates.push("Nuovo senza cartellino", "Nuovo con cartellino", "Nuovo");
    else if (/(ottim|come nuovo|like new|perfett)/.test(normalized)) candidates.push("Ottime", "Come nuovo");
    else if (/(discret|accettabil|fair|danneggiat)/.test(normalized)) candidates.push("Discrete", "Discreto");
    else candidates.push("Buone", "Buono", "Good");
    return [...new Set(candidates.filter(Boolean))];
  }

  async function trySelectDetailField(field, values, options = {}) {
    const normalizedValues = [...new Set((values || []).filter(Boolean).map(value => String(value).trim()).filter(Boolean))];
    if (!normalizedValues.length) return null;
    const trigger = findDetailTrigger(field);
    if (!trigger) return null;
    if (field.textOnly) {
      if (detailFieldHasValue(trigger)) return true;
      return setElementValue(trigger, normalizedValues[0]);
    }
    if (detailFieldHasValue(trigger) && !options.force) return true;
    let selected = 0;
    const valuesToTry = options.multi ? normalizedValues.slice(0, 2) : normalizedValues;
    const attempts = Math.max(1, Number(options.attempts) || 1);
    for (const value of valuesToTry) {
      let ok = false;
      for (let attempt = 0; attempt < attempts && !ok; attempt++) {
        ok = await selectDetailValue(trigger, value, field);
        if (!ok) {
          pressEscape();
          await wait(180 + attempt * 120);
        }
      }
      if (ok) selected++;
      if (!options.multi && ok) break;
      await wait(250);
    }
    return selected > 0;
  }

  function findDetailTrigger(field) {
    for (const selector of field.inputs || []) {
      const direct = [...document.querySelectorAll(`main ${selector}, ${selector}`)]
        .find(el => isUsableControl(el));
      if (direct) return direct;
    }

    const normalizedLabels = field.labels.map(evaNormalize);
    const labelled = [...document.querySelectorAll("main label[for]")]
      .find(label => normalizedLabels.includes(evaNormalize(label.textContent)));
    if (labelled) {
      const control = document.getElementById(labelled.htmlFor);
      if (isUsableControl(control)) return control;
    }

    const titledBox = [...document.querySelectorAll("main .c-input")]
      .find(box => {
        const title = box.querySelector(".c-input__title, label[for]");
        return title && normalizedLabels.includes(evaNormalize(title.textContent));
      });
    const titledControl = titledBox?.querySelector('input, button, select, [role="button"], [role="combobox"]');
    if (isUsableControl(titledControl)) return titledControl;
    if (field.exactLabel) return null;

    const controls = [...document.querySelectorAll('main input, main button, main [role="button"]')]
      .filter(el => isUsableControl(el));
    return controls
      .map(el => {
        const box = detailBox(el);
        const text = evaNormalize([
          el.getAttribute("data-testid"),
          el.getAttribute("aria-label"),
          el.placeholder,
          el.name,
          el.id,
          labelText(el),
          box.textContent
        ].filter(Boolean).join(" -> "));
        const score = normalizedLabels.reduce((sum, label) => sum + (text.includes(label) ? label.length : 0), 0);
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score)[0]?.el || null;
  }

  function isUsableControl(element) {
    return Boolean(element && element.getClientRects().length && !element.disabled && element.closest("#eva-panel") == null);
  }

  function detailFieldHasValue(trigger) {
    if (trigger.tagName === "INPUT" || trigger.tagName === "TEXTAREA") return Boolean(cleanText(trigger.value));
    const text = cleanText(trigger.getAttribute("aria-valuetext") || trigger.getAttribute("data-value") || "");
    return Boolean(text);
  }

  function detailBox(element) {
    let current = element;
    for (let depth = 0; current && depth < 5; depth++, current = current.parentElement) {
      const text = evaNormalize(current.textContent || "");
      if (/(brand|marca|condizion|condition|color|colore|taglia|size|material|pacco|package|isbn)/.test(text)) return current;
    }
    return element.parentElement;
  }

  async function selectDetailValue(trigger, value, field) {
    const previousValue = cleanText(trigger.value || trigger.getAttribute("aria-valuetext") || trigger.getAttribute("data-value") || "");
    trigger.scrollIntoView({ block: "center", behavior: "instant" });
    trigger.click();
    await wait(250);
    const root = await waitForOpenDropdown(field, 2500);
    if (!root) return inputAlreadyContains(trigger, value);
    await typeIntoActiveDropdownSearch(trigger, root, value);
    const choice = bestOption(root, value);
    if (!choice) {
      pressEscape();
      return inputAlreadyContains(trigger, value);
    }
    choice.click();
    return waitForDetailSelection(trigger, value, previousValue, 1200);
  }

  async function waitForDetailSelection(trigger, wanted, previousValue, timeout) {
    const until = Date.now() + timeout;
    const wantedText = evaNormalize(wanted);
    while (Date.now() < until) {
      const currentValue = cleanText(trigger.value || trigger.getAttribute("aria-valuetext") || trigger.getAttribute("data-value") || "");
      const normalized = evaNormalize(currentValue);
      if (normalized && (normalized.includes(wantedText) || currentValue !== previousValue)) return true;
      await wait(100);
    }
    return false;
  }

  function inputAlreadyContains(input, value) {
    if (input.tagName !== "INPUT") return false;
    const ok = evaNormalize(input.value).includes(evaNormalize(value));
    if (ok) input.dispatchEvent(new Event("blur", { bubbles: true }));
    return ok;
  }

  async function typeIntoActiveDropdownSearch(trigger, root, value) {
    const candidates = [
      document.activeElement,
      ...root.querySelectorAll('input[type="search"], input[role="combobox"], input:not([readonly])'),
      ...document.querySelectorAll('main input[type="search"], main input[role="combobox"], main [data-testid*="dropdown"] input')
    ].filter(el => el.tagName === "INPUT" && el !== trigger && el.getClientRects().length && !el.readOnly && !el.disabled);
    const input = candidates[0];
    if (!input) return;
    setNativeValue(input, value);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await wait(650);
  }

  async function waitForOpenDropdown(field, timeout = 2000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      for (const selector of field.contents) {
        const exact = [...document.querySelectorAll(selector)]
          .find(el => el.getClientRects().length && !el.closest("#eva-panel"));
        if (exact) return exact;
      }
      const roots = [...document.querySelectorAll(
        'main [data-testid$="-content"], main [data-testid*="dropdown-content"], main [role="listbox"], main [role="menu"], [data-testid$="-content"], [role="listbox"], [role="menu"]'
      )].filter(el => el.getClientRects().length && !el.closest("#eva-panel"));
      const root = roots.find(el => el.querySelector('[role="button"], [role="option"], button, li'));
      if (root) return root;
      await wait(100);
    }
    return null;
  }

  function bestOption(root, wanted) {
    const wantedText = evaNormalize(wanted);
    const options = [...root.querySelectorAll('[role="button"], [role="option"], button, li')]
      .filter(el => el.getClientRects().length && el.tagName !== "A")
      .map(el => {
        const title = el.querySelector('[data-testid$="--title"]')?.textContent || "";
        const text = evaNormalize(title || el.textContent || "");
        let score = 0;
        if (text === wantedText) score = 100;
        else if (text.startsWith(wantedText)) score = 80;
        else if (text.includes(wantedText)) score = 60;
        else if (wantedText.includes(text) && text.length > 2) score = 45;
        if (/^(scegli|seleziona|cerca|annulla|cancel|search)$/.test(text)) score = 0;
        return { el, score };
      })
      .filter(entry => entry.score > 0)
      .sort((a, b) => b.score - a.score);
    return options[0]?.el || null;
  }

  function pressEscape() {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
  }

  function bestCategoryResult(root, path) {
    const leaf = evaNormalize(path.at(-1));
    const ancestors = path.slice(0, -1).map(evaNormalize);
    return [...root.querySelectorAll('[role="button"], [role="option"], button, li')]
      .filter(el => el.tagName !== "A" && el.getClientRects().length)
      .map(el => {
        const text = evaNormalize(el.textContent);
        let score = text.startsWith(leaf) ? 20 : text.includes(leaf) ? 8 : 0;
        for (const ancestor of ancestors) if (text.includes(ancestor)) score += 3;
        return { el, score };
      })
      .filter(entry => entry.score >= 20)
      .sort((a, b) => b.score - a.score)[0]?.el || null;
  }

  // Più controlli nel tempo: si finisce quando ci sono tutte, oppure quando
  // il numero non cambia più per qualche secondo (Vinted può scartarne una).
  async function waitForUploadedImages(expected, input = null, previousCount = 0) {
    const t = window.__cronoBridgeAutopilotTiming || {};
    const until = Date.now() + (t.uploadWait || Math.max(60000, expected * 6000));
    const tick = t.photoTick || 500;
    const stableFor = t.photoStable || 8;
    let last = -1;
    let stable = 0;
    for (;;) {
      const count = existingUploadedImageCount();
      const added = Math.max(0, count - previousCount);
      if (added >= expected) return expected;
      stable = count === last ? stable + 1 : 0;
      last = count;
      if (added > 0 && stable >= stableFor) return added;
      if (Date.now() > until) return added;
      await wait(tick);
    }
  }

  function setNativeValue(element, value) {
    const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value");
    if (descriptor?.set) descriptor.set.call(element, value);
    else element.value = value;
  }

  async function fillUniversalBrand(brand) {
    const values = sanitizeBrandValues([brand]);
    const value = values[0];
    if (!value || isInvalidBrandValue(value)) return false;
    const trigger = await waitForDetailTrigger(VINTED_DETAIL_FIELDS.brand, 5000);
    if (!trigger) return false;
    trigger.scrollIntoView({ block: "center", behavior: "instant" });
    if (trigger.tagName === "INPUT" || trigger.tagName === "TEXTAREA") {
      trigger.focus();
      setNativeValue(trigger, "");
      trigger.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: "" }));
      await wait(150);
      setNativeValue(trigger, value);
      trigger.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      trigger.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(900);
      const root = await waitForOpenDropdown(VINTED_DETAIL_FIELDS.brand, 900);
      const choice = root ? bestOption(root, value) : null;
      if (choice) {
        choice.click();
        await waitForDetailSelection(trigger, value, "", 1400);
      }
      trigger.dispatchEvent(new Event("blur", { bubbles: true }));
      showPanelNotice(`Brand universale inserito: ${value}.`);
      return inputAlreadyContains(trigger, value) || cleanText(trigger.value).length > 0;
    }
    const ok = await trySelectDetailField(VINTED_DETAIL_FIELDS.brand, sanitizeBrandValues([value]), { attempts: 3 });
    if (ok) showPanelNotice(`Brand universale inserito: ${value}.`);
    return Boolean(ok);
  }

  async function fillItemColors(item, fixedColor = "") {
    const colors = sanitizeColorValues(fixedColor ? [fixedColor] : suggestCategoryDetails(item).colors);
    const ok = await trySelectDetailField(VINTED_DETAIL_FIELDS.colors, colors, { multi: true, attempts: 2 });
    if (ok) showPanelNotice(`Colore inserito: ${colors.slice(0, 2).join(" -> ")}.`);
    else showPanelNotice("Non sono riuscito a inserire il colore; continuo senza toccare Materiale/Stile/Tema.");
    return Boolean(ok);
  }

  async function waitForDetailTrigger(field, timeout = 3000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const trigger = findDetailTrigger(field);
      if (trigger) return trigger;
      await wait(150);
    }
    return null;
  }

  function clickLikeHuman(element) {
    const rect = element.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
      element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window, clientX: x, clientY: y }));
    }
  }

  function cleanText(value = "") {
    return String(value).replace(/\s+/g, " ").trim();
  }

  function normalizeCategoryPath(value) {
    // «A > B > C»; «/» e «|» separano solo se non c'è «>» (alcuni nomi di Vinted hanno «/»).
    const text = String(value || "");
    const parts = Array.isArray(value) ? value : text.split(/[>→]/.test(text) ? /\s*(?:->|>|→)\s*/ : /\s*[/|]\s*/);
    return parts.map(part => cleanText(part)).filter(Boolean);
  }

  function isBookCategory(path = []) {
    const text = evaNormalize(normalizeCategoryPath(path).join(" > "));
    return /\blibri?\b/.test(text) || text.includes("intrattenimento libri");
  }

  function cleanIsbn(value = "") {
    return String(value || "").replace(/[^\dXx]/g, "").slice(0, 13);
  }

  async function waitForVisibleElement(selector, timeout = 2000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const element = [...document.querySelectorAll(selector)].find(candidate => candidate.getClientRects().length);
      if (element) return element;
      await wait(100);
    }
    return null;
  }

  async function waitForElement(selector, timeout = 2000) {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const element = document.querySelector(selector);
      if (element) return element;
      await wait(100);
    }
    return null;
  }

  async function confirmAndContinue(status) {
    const { queue = [], cursor = 0 } = await chrome.storage.local.get(["queue", "cursor"]);
    if (!queue[cursor]) return;
    queue[cursor].status = status;
    queue[cursor].completedAt = new Date().toISOString();
    if (status === "published" && window.CronoBridgeArchive?.saveArchiveRecord) {
      await window.CronoBridgeArchive.saveArchiveRecord(queue[cursor], {
        platform: currentPlatform.key,
        status,
        index: cursor,
        completedAt: queue[cursor].completedAt,
        listingUrl: location.href
      });
    }
    const next = findNextPending(queue, cursor);
    await chrome.storage.local.set({
      queue,
      cursor: next >= 0 ? next : cursor,
      workflowState: next >= 0 ? "preparing" : "complete",
      publicationDetected: false
    });
    if (next >= 0) location.href = newItemUrl({ cronobridge: Date.now() });
    else {
      alert("Coda completata.");
      boot();
    }
  }

  function findNextPending(queue, current) {
    for (let offset = 1; offset <= queue.length; offset++) {
      const index = (current + offset) % queue.length;
      if (queue[index].status === "pending") return index;
    }
    return -1;
  }

  async function updateCurrentItem(patch) {
    const { queue = [], cursor = 0 } = await chrome.storage.local.get(["queue", "cursor"]);
    if (!queue[cursor]) return;
    Object.assign(queue[cursor], patch);
    await chrome.storage.local.set({ queue });
  }

  async function currentCursor() {
    const { cursor = 0 } = await chrome.storage.local.get("cursor");
    return cursor;
  }

  async function markPrepareStarted(signature) {
    await updateCurrentItem({
      lastPrepareSignature: signature,
      lastPrepareStartedAt: new Date().toISOString(),
      lastPrepareCompletedAt: ""
    });
  }

  // Finestre Vinted leggere: niente dock a scomparsa o animazioni pesanti.
  // Ogni bordo e angolo resta ridimensionabile come una finestra normale.
  function bindWindowChrome(el) {
    if (!el || el.dataset.simpleChromeBound === "1") return;
    el.dataset.simpleChromeBound = "1";
    el.addEventListener("click", event => {
      const button = event.target.closest("[data-window-action]");
      if (!button || !el.contains(button)) return;
      if (button.dataset.windowAction === "close") {
        closePanelsImmediately();
        return;
      }
      if (button.dataset.windowAction === "minimize") togglePanelReduced(el);
    });

    let drag = null;
    let resize = null;
    el.addEventListener("pointerdown", event => {
      const resizeHandle = event.target.closest("[data-resize-edge]");
      if (resizeHandle && el.contains(resizeHandle) && !el.classList.contains("is-minimized")) {
        const rect = el.getBoundingClientRect();
        resize = {
          edge: resizeHandle.dataset.resizeEdge,
          x: event.clientX,
          y: event.clientY,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height
        };
        el.classList.add("is-resizing");
        el.style.left = `${rect.left}px`;
        el.style.top = `${rect.top}px`;
        el.style.width = `${rect.width}px`;
        el.style.height = `${rect.height}px`;
        el.style.right = "auto";
        el.style.bottom = "auto";
        el.style.maxWidth = "none";
        el.style.maxHeight = "none";
        el.setPointerCapture?.(event.pointerId);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const titlebar = event.target.closest(".eva-titlebar");
      if (!titlebar || event.target.closest("button") || el.classList.contains("is-minimized")) return;
      const rect = el.getBoundingClientRect();
      drag = { x: event.clientX, y: event.clientY, left: rect.left, top: rect.top };
      el.classList.add("is-dragging");
      el.style.left = `${rect.left}px`;
      el.style.top = `${rect.top}px`;
      el.style.right = "auto";
      el.style.bottom = "auto";
      el.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    el.addEventListener("pointermove", event => {
      if (resize) {
        resizeOverlayWindow(el, event, resize);
        return;
      }
      if (!drag) return;
      const left = Math.max(8, Math.min(window.innerWidth - 110, drag.left + event.clientX - drag.x));
      const top = Math.max(8, Math.min(window.innerHeight - 42, drag.top + event.clientY - drag.y));
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
    });
    const stopDrag = event => {
      if (resize) {
        resize = null;
        el.classList.remove("is-resizing");
        saveOverlayGeometry(el);
        el.releasePointerCapture?.(event.pointerId);
        return;
      }
      if (!drag) return;
      drag = null;
      el.classList.remove("is-dragging");
      saveOverlayGeometry(el);
      el.releasePointerCapture?.(event.pointerId);
    };
    el.addEventListener("pointerup", stopDrag);
    el.addEventListener("pointercancel", stopDrag);
  }

  function ensureResizeRails(el) {
    if (!el || el.querySelector(".eva-resize-zone")) return;
    const edges = ["n", "e", "s", "w", "ne", "se", "sw", "nw"];
    el.insertAdjacentHTML("beforeend", edges.map(edge =>
      `<div class="eva-resize-zone eva-r-${edge}" data-resize-edge="${edge}" aria-hidden="true"></div>`
    ).join(""));
  }

  function resizeOverlayWindow(el, event, resize) {
    const margin = 8;
    const minWidth = el.id === "eva-queue-panel" ? 230 : 245;
    const minHeight = 180;
    const dx = event.clientX - resize.x;
    const dy = event.clientY - resize.y;
    const right = resize.left + resize.width;
    const bottom = resize.top + resize.height;
    let left = resize.left;
    let top = resize.top;
    let width = resize.width;
    let height = resize.height;

    if (resize.edge.includes("e")) width = resize.width + dx;
    if (resize.edge.includes("s")) height = resize.height + dy;
    if (resize.edge.includes("w")) {
      width = resize.width - dx;
      left = right - width;
    }
    if (resize.edge.includes("n")) {
      height = resize.height - dy;
      top = bottom - height;
    }

    const maxWidth = Math.max(minWidth, window.innerWidth - margin * 2);
    const maxHeight = Math.max(minHeight, window.innerHeight - margin * 2);
    width = Math.max(minWidth, Math.min(maxWidth, width));
    height = Math.max(minHeight, Math.min(maxHeight, height));
    if (resize.edge.includes("w")) left = right - width;
    if (resize.edge.includes("n")) top = bottom - height;
    left = Math.max(margin, Math.min(window.innerWidth - width - margin, left));
    top = Math.max(margin, Math.min(window.innerHeight - height - margin, top));

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.width = `${Math.round(width)}px`;
    el.style.height = `${Math.round(height)}px`;
  }

  function saveOverlayGeometry(el) {
    if (!el || el.classList.contains("is-minimized")) return;
    const rect = el.getBoundingClientRect();
    saveWindowState(el.id, {
      minimized: false,
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    });
  }

  function restoreOverlayGeometry(el, geometry = {}) {
    const hasPosition = Number.isFinite(geometry.left) || Number.isFinite(geometry.top);
    const hasSize = Number.isFinite(geometry.width) || Number.isFinite(geometry.height);
    if (!hasPosition && !hasSize) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    const minWidth = el.id === "eva-queue-panel" ? 230 : 245;
    const minHeight = 180;
    const width = Math.max(minWidth, Math.min(window.innerWidth - margin * 2, Number.isFinite(geometry.width) ? geometry.width : rect.width));
    const height = Math.max(minHeight, Math.min(window.innerHeight - margin * 2, Number.isFinite(geometry.height) ? geometry.height : rect.height));
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, Number.isFinite(geometry.left) ? geometry.left : rect.left));
    const top = Math.max(margin, Math.min(window.innerHeight - height - margin, Number.isFinite(geometry.top) ? geometry.top : rect.top));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.width = `${Math.round(width)}px`;
    el.style.height = `${Math.round(height)}px`;
    el.style.right = "auto";
    el.style.bottom = "auto";
    el.style.maxWidth = "none";
    el.style.maxHeight = "none";
  }

  function togglePanelReduced(el) {
    if (!el) return;
    const reduced = !el.classList.contains("is-minimized");
    el.classList.toggle("is-minimized", reduced);
    el.classList.remove("is-genie-minimizing", "is-genie-restoring", "is-mac-closing", "is-compact");
    const button = el.querySelector('[data-window-action="minimize"]');
    if (button) {
      button.title = reduced ? "Riapri pannello" : "Riduci pannello";
      button.setAttribute("aria-label", button.title);
    }
    saveWindowState(el.id, { minimized: reduced });
  }

  function applySavedWindowState(state = {}, preferences = {}) {
    for (const id of ["eva-queue-panel", "eva-panel"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      restoreOverlayGeometry(el, state[id] || {});
      const reduced = preferences.startVintedPanelsReduced === true || state[id]?.minimized === true;
      el.classList.toggle("is-minimized", reduced);
      el.classList.remove("is-genie-minimizing", "is-genie-restoring", "is-mac-closing", "is-compact", "is-dragging", "is-resizing", "is-liquid-settling");
      const button = el.querySelector('[data-window-action="minimize"]');
      if (button) {
        button.title = reduced ? "Riapri pannello" : "Riduci pannello";
        button.setAttribute("aria-label", button.title);
      }
    }
    document.querySelector("#eva-dock")?.remove();
  }

  function applyOverlayPreferences(preferences = {}) {
    for (const id of ["eva-queue-panel", "eva-panel"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.dataset.evaTheme = preferences.theme === "dark" ? "dark" : "light";
      el.dataset.evaTextSize = ["small", "large"].includes(preferences.textSize) ? preferences.textSize : "normal";
      el.dataset.evaBoldText = String(preferences.boldText === true);
    }
  }

  function saveWindowState(id, patch) {
    if (!id || !hasExtensionContext()) return;
    safeAsync(chrome.storage.local.get("cronoBridgeWindowState").then(data => {
      const state = data.cronoBridgeWindowState || {};
      state[id] = { ...(state[id] || {}), ...patch };
      return chrome.storage.local.set({ cronoBridgeWindowState: state });
    }));
  }

  function closePanelsImmediately() {
    panelsSuppressed = true;
    removePanels();
    if (!hasExtensionContext()) return;
    safeAsync(chrome.storage.local.set({ cronoBridgeWindowsClosed: true, cronoBridgeWindowState: {} }));
  }

  function windowChrome(title, subtitle = "") {
    return `<div class="eva-titlebar">
      <div class="eva-traffic" aria-label="Controlli finestra">
        <button type="button" class="eva-dot eva-close" data-window-action="close" title="Chiudi pannelli" aria-label="Chiudi pannelli"></button>
        <button type="button" class="eva-dot eva-min" data-window-action="minimize" title="Riduci pannello" aria-label="Riduci pannello"></button>
      </div>
      <div class="eva-window-title"><strong>${escapeHtml(title)}</strong>${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ""}</div>
    </div>`;
  }

  function labelText(el) {
    const explicit = el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    return explicit?.textContent || el.closest("label")?.textContent || "";
  }
  function wait(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  // ---------------------------------------------- Modulo di Vinted di oggi
  // Visto sul sito il 2026-12-13: ogni menu è un <button data-testid="X-input">
  // che si apre solo con la sequenza completa del clic (un .click() da solo
  // non basta) e mostra "X-content"; la scelta va fatta sull'elemento con
  // role="radio"/"checkbox" dentro la riga, non sulla riga.

  const byTestId = id => document.querySelector(`[data-testid="${id}"]`);
  // Vinted serve entrambi i moduli: INPUT readonly e BUTTON.
  const isModernVinted = () => Boolean(byTestId("catalog-select-dropdown-input"));
  const menuContent = id => { const el = byTestId(`${id}-content`); return el?.getClientRects().length ? el : null; };
  const menuRawValue = id => {
    const el = byTestId(id + "-input");
    return cleanText(el && "value" in el && el.tagName !== "BUTTON" ? el.value : el?.textContent || "");
  };
  const menuValue = id => evaNormalize(menuRawValue(id));
  const rowTitle = row => evaNormalize(row.querySelector('[class*="Cell__title"], [data-testid$="--title"]')?.textContent || row.innerText.split("\n")[0]);
  const rowBody = row => evaNormalize(row.querySelector('[class*="Cell__body"]')?.textContent || "");
  const menuRows = content => [...content.querySelectorAll('[role="radio"], [role="checkbox"]')];

  // Clic vero del mouse (Duo AI › Controllo completo della scheda, col tuo
  // consenso): lo fa il service worker nel punto dell'elemento. Solo se quel
  // punto è davvero l'elemento (niente finestre sopra); altrimenti false e si
  // usa il clic simulato di sempre.
  async function pressReal(element) {
    if (!window.__cronoBridgeTrusted || !element?.isConnected || !globalThis.chrome?.runtime?.id) return false;
    element.scrollIntoView({ block: "center", behavior: "instant" });
    await wait(80);
    const r = element.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === element || element.contains(hit) || hit.contains(element))) return false;
    const answer = await chrome.runtime.sendMessage({ type: "CB_AUTO_CLICK", x, y }).catch(() => null);
    return Boolean(answer?.ok);
  }

  /** Clic su una voce dei menu di Vinted: vero se si può, simulato se no. */
  async function tap(element, simulated = el => el.click()) {
    if (!element) return;
    if (!await pressReal(element)) simulated(element);
  }

  async function waitFor(read, timeout = 3000) {
    const until = Date.now() + timeout;
    for (;;) {
      const value = read();
      if (value || Date.now() > until) return value || null;
      await wait(100);
    }
  }

  async function openMenu(id) {
    if (menuContent(id)) return menuContent(id);
    const button = byTestId(`${id}-input`);
    if (!button) return null;
    button.scrollIntoView({ block: "center", behavior: "instant" });
    await tap(button, clickLikeHuman);
    const opened = await waitFor(() => menuContent(id));
    if (opened || !window.__cronoBridgeTrusted) return opened;
    // Il clic vero non l'ha aperto: una volta col clic simulato.
    if (byTestId(`${id}-input`)) clickLikeHuman(byTestId(`${id}-input`));
    return waitFor(() => menuContent(id));
  }

  async function closeMenu(id) {
    if (!menuContent(id)) return;
    await tap(byTestId(`${id}-input`), clickLikeHuman);
    await waitFor(() => !menuContent(id), 1500);
  }

  function searchMenu(selector, text) {
    const input = document.querySelector(selector);
    if (!input) return;
    setNativeValue(input, text);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  // ------------------------------------------- Categoria scelta con Vinted
  // Quando le regole non bastano: ogni parola del titolo si cerca nel catalogo
  // di Vinted; vale una voce il cui nome comincia con quella parola (anche al
  // plurale: «posacenere» → Posacenere, «vaso» → Vasi). Fra più voci vince
  // quella con più parole in comune col titolo, poi quella che Vinted stesso
  // consiglia guardando le foto. Se nessuna parola trova niente, si prende il
  // primo «Consigliato» di Vinted.
  const CATEGORY_STOPWORDS = new Set(("anni anno vintage design modernariato originale originali raro rara rari rare vecchio vecchia antico antica " +
    "nuovo nuova nuovi usato usata perfetto perfetta ottimo ottima ottime ottimi buono buone stato condizioni colore colori lotto pezzi pezzo " +
    "della dello delle degli dell nella nelle con per senza circa come tipo misura misure marca modello serie edizione collezione completo completa " +
    "grande grandi piccolo piccola mini maxi alto alta cm mm ml litri anni70 anni80 anni90 old style made italy italia italiano italiana").split(" "));

  const sameRoot = (word, other) => {
    if (other.length > word.length + 2) return false;
    let i = 0;
    while (i < word.length && i < other.length && word[i] === other[i]) i++;
    // Stessa radice: differiscono solo le ultime lettere («vaso»/«vasi»,
    // «lampada»/«lampadari»), non «leggenda»/«leggii».
    return i >= Math.max(3, word.length - 2, Math.min(word.length, other.length) - 2);
  };

  function titleWords(title) {
    return [...new Set(evaNormalize(title).split(" ").filter(w => w.length >= 4 && !/\d/.test(w) && !CATEGORY_STOPWORDS.has(w)))];
  }

  // Cerca nel catalogo. Vinted svuota subito l'elenco e mostra i risultati
  // dopo circa 0,7 secondi (misurato il 2026-12-14): si aspetta che compaiano
  // e restino fermi; se dopo 1,6 secondi non c'è niente, la ricerca è vuota.
  async function searchCatalog(text) {
    const id = "catalog-select-dropdown";
    const raw = (row, part) => cleanText(row.querySelector(`[class*="Cell__${part}"]`)?.textContent || "");
    const read = () => menuContent(id) ? menuRows(menuContent(id)).map(row => ({ row, title: rowTitle(row), body: rowBody(row), path: [raw(row, "body"), raw(row, "title")].filter(Boolean).join(" > ") })) : [];
    const signature = () => read().map(r => `${r.title}|${r.body}`).join(";");
    const previousQuery = document.querySelector("#catalog-search-input")?.value || "";
    const previousSignature = signature();
    searchMenu("#catalog-search-input", text);
    const t = window.__cronoBridgeAutopilotTiming || {};
    const started = Date.now();
    await wait(t.searchMin ?? 700);
    const until = Date.now() + (t.searchWait || 5000);
    let last = null;
    let since = 0;
    while (Date.now() < until) {
      const now = signature();
      // I risultati precedenti possono restare visibili durante la richiesta.
      const current = previousQuery === text || now !== previousSignature;
      if (current && now && now === last && Date.now() - since >= 200) break;
      if (!now && Date.now() - started >= (t.searchEmptyWait ?? 2500)) break;
      if (now !== last) { last = now; since = Date.now(); }
      await wait(80);
    }
    return read();
  }

  async function chooseCatalogRow(search, title, body) {
    let row = null;
    for (let attempt = 0; attempt < 3 && !row; attempt++) {
      // Una ricerca diversa in mezzo, se la stessa non cambia i risultati.
      if (attempt) await searchCatalog(attempt === 1 ? "" : `${search} `);
      row = (await searchCatalog(search)).find(r => r.title === title && r.body === body);
    }
    if (!row) return false;
    await tap(row.row);
    return Boolean(await waitFor(() => menuValue("catalog-select-dropdown") === title, 3000));
  }

  async function pickVintedCategory(item) {
    const id = "catalog-select-dropdown";
    const words = titleWords(item.title || "");
    // Alcolici: Vinted non ha una categoria e i suoi consigli sbagliano (grappa → Profumi).
    // Bicchieri, calici, libri sul vino… invece sì.
    if (globalThis.CronoBridgeAutopilotCore?.isAlcohol(item.title || "")) {
      window.__cronoBridgeCategoryDebug = { words, choice: "", reason: "alcolici" };
      return "";
    }
    if (!isModernVinted() || !await openMenu(id)) return "";
    // La descrizione aiuta a scegliere fra voci simili («telefono fisso» → Telefoni fissi).
    const context = evaNormalize(`${item.title || ""} ${String(item.description || "").replace(/<[^>]*>/g, " ").slice(0, 1500)}`).split(" ").filter(w => w.length >= 4);
    const inContext = w => context.filter(c => sameRoot(c, w) || sameRoot(w, c)).length;
    const oldThings = context.some(w => /^(vintage|antic|modernariato|epoca|collezion|retro|d.epoca)/.test(w));
    // «Consigliato»: con la ricerca vuota le sole righe sceglibili sono quelle.
    const suggested = await searchCatalog("");
    const isSuggested = c => suggested.some(s => s.title === c.title && s.body === c.body);
    const candidates = [];
    for (const word of words.slice(0, 5)) {
      for (const r of await searchCatalog(word)) {
        const leaf = r.title.split(" ").filter(w => w.length >= 3);
        if (!leaf.length || !sameRoot(word, leaf[0])) continue;
        if (candidates.some(c => c.title === r.title && c.body === r.body)) continue;
        const others = leaf.slice(1).filter(w => w.length >= 4);
        const matched = others.filter(w => inContext(w)).length;
        const score = 10 + matched * 2 - (others.length - matched) * 0.5
          + Math.min(3, inContext(leaf[0]) - 1)
          // Il reparto conta se c'entra col testo per altre parole (non quella cercata).
          + (r.body.split(" ").some(w => w.length >= 4 && !sameRoot(leaf[0], w) && !sameRoot(w, leaf[0]) && inContext(w)) ? 1 : 0)
          // Oggetti d'epoca e da collezione: prima casa, collezionismo e libri.
          + (oldThings && /^(casa|hobby e collezionismo|libri e media)\b/.test(r.body) ? 0.75 : 0);
        candidates.push({ ...r, word, score });
      }
    }
    candidates.forEach(c => { if (isSuggested(c)) c.score += 5; });
    let choice = null;
    if (candidates.length) {
      choice = candidates.reduce((best, c) => (c.score > best.score ? c : best));
    } else if (suggested.length) {
      // Nessuna parola nel catalogo: il consiglio di Vinted, preferendo uno che c'entri col titolo.
      choice = suggested.find(s => `${s.title} ${s.body}`.split(" ").some(w => w.length >= 4 && words.some(t => sameRoot(t, w)))) || suggested[0];
      choice = { ...choice, word: "" };
    }
    // Per capire le scelte (anche dalla console): parole, consigli e candidati.
    window.__cronoBridgeCategoryDebug = { words, suggested: suggested.map(s => s.path), candidates: candidates.map(c => `${c.path} (${c.score}, «${c.word}»)`), choice: choice?.path || "" };
    if (!choice || !await chooseCatalogRow(choice.word, choice.title, choice.body)) {
      await closeMenu(id);
      return "";
    }
    return choice.path || choice.title;
  }

  // Categoria: si cerca l'ultima voce e si prende quella col percorso giusto.
  // Prima il percorso identico; se Vinted lo scrive un po' diverso, la voce
  // con lo stesso nome (o un nome che comincia uguale, «Controller» →
  // «Controller e gamepad») nello stesso reparto, con più parole del percorso
  // in comune. Mai a caso: con due voci alla pari non sceglie. Il menu di
  // Vinted a volte non risponde al primo colpo: fino a tre tentativi.
  async function pickCategory(path) {
    const id = "catalog-select-dropdown";
    const leaf = evaNormalize(path.at(-1));
    const parents = evaNormalize(path.slice(0, -1).join(" "));
    const dept = evaNormalize(path[0]);
    const parentWords = parents.split(" ").filter(w => w.length >= 3);
    const score = r => {
      const close = r.title === leaf ? 100 : (r.title.startsWith(`${leaf} `) || leaf.startsWith(`${r.title} `)) ? 40 : 0;
      if (!close) return 0;
      if (r.body === parents) return close + 1000;
      // Solo il nome («Narrativa»): nessun reparto da controllare.
      if (path.length > 1 && !r.body.startsWith(dept)) return 0;
      return close + r.body.split(" ").filter(w => parentWords.includes(w)).length * 3;
    };
    if (!leaf) return false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!await openMenu(id)) { await wait(400); continue; }
      // Una ricerca diversa in mezzo, se la stessa non cambia i risultati.
      if (attempt) await searchCatalog("");
      const rows = (await searchCatalog(path.at(-1))).map(r => ({ ...r, score: score(r) })).filter(r => r.score > 0).sort((a, b) => b.score - a.score);
      if (!rows.length) continue;
      const [best, second] = rows;
      const sure = best.score >= 1000 || (!second || second.score < best.score) && (path.length > 1 || rows.length === 1);
      if (!sure) break;
      await tap(best.row);
      if (await waitFor(() => menuValue(id) === best.title, 3000)) return true;
    }
    await closeMenu(id);
    return false;
  }

  async function pickCondition(value) {
    const id = "category-condition-single-list";
    const content = await openMenu(id);
    const wanted = evaNormalize(value);
    const row = content && menuRows(content).find(r => rowTitle(r) === wanted);
    if (!row) { await closeMenu(id); return false; }
    await tap(row);
    return Boolean(await waitFor(() => menuValue(id) === wanted, 2000));
  }

  // Marca: quella in elenco, altrimenti «Utilizza … come brand»; senza marca,
  // «Annuncio senza brand».
  async function pickBrand(brand) {
    const id = "brand-select-dropdown";
    if (!await openMenu(id)) return false;
    const wanted = evaNormalize(brand);
    const none = !wanted || /^(senza marca|no brand|nessun brand|unbranded|altro)$/.test(wanted);
    searchMenu("#brand-search-input", none ? "Senza marca" : brand);
    const find = () => {
      const content = menuContent(id);
      if (!content) return null;
      if (none) return content.querySelector("#empty-brand");
      const custom = content.querySelector("#custom-select-brand");
      return menuRows(content).find(r => rowTitle(r) === wanted)
        || (custom && evaNormalize(custom.textContent).includes(wanted) ? custom : null);
    };
    const row = await waitFor(find, 5000);
    if (!row) { await closeMenu(id); return false; }
    await tap(row);
    await wait(400);
    await closeMenu(id);
    return Boolean(menuValue(id)) && !menuValue(id).startsWith("seleziona");
  }

  const BRAND_GENERIC = new Set(("lampada lampadario vaso vasi piatto piatti quadro quadretto dipinto stampa statua statuina statuetta scultura telefono " +
    "servizio tazza tazze tazzina tazzine bicchiere bicchieri porcellana ceramica vetro cristallo argento oro legno ferro ottone bronzo rame " +
    "bottiglia scatola libro libri rivista riviste enciclopedia fascicoli cornice orologio collana anello bracciale borsa zaino scarpe maglia " +
    "felpa giacca gioco tombola puzzle carte moneta posacenere madonna bambino sacro rosa rosso rossa blu nero nera bianco bianca verde giallo " +
    "argentato dorato smaltato dipinta dipinto mano fatto fatta fiorentina fiorentino veneziana veneziano napoletana napoletano " +
    "romana romano siciliana siciliano toscana toscano sarda sardo inglese francese tedesco tedesca italiano italiana danese " +
    "giapponese cinese spagnolo spagnola russo russa americano americana olandese svedese").split(" "));

  // Una parola sola vale come marca solo se è scritta da nome proprio:
  // maiuscola in mezzo a una frase, o tutta maiuscola in un titolo che non lo è.
  function writtenAsName(word, item) {
    const title = String(item.title || "");
    const text = `${title} . ${String(item.description || "").replace(/<[^>]*>/g, " ")}`;
    const titleAllCaps = title === title.toUpperCase();
    const re = /[\p{L}\p{N}']+/gu;
    let match;
    let previous = ".";
    while ((match = re.exec(text))) {
      const original = match[0];
      if (evaNormalize(original) === word) {
        const sentenceStart = /[.!?:;]$/.test(previous.trim()) || previous === ".";
        if (/^\p{Lu}/u.test(original) && !sentenceStart && original !== original.toUpperCase()) return true;
        if (original.length > 2 && original === original.toUpperCase() && !titleAllCaps && match.index < title.length) return true;
      }
      previous = text.slice(Math.max(0, match.index - 2), match.index);
    }
    return false;
  }

  async function searchBrandMenu(text) {
    const id = "brand-select-dropdown";
    const read = () => menuContent(id) ? menuRows(menuContent(id)).map(row => rowTitle(row)) : [];
    searchMenu("#brand-search-input", text);
    await wait(300);
    const until = Date.now() + 2500;
    let last = null;
    let since = 0;
    while (Date.now() < until) {
      const now = read().join(";");
      if (now === last && Date.now() - since >= 400) break;
      if (now !== last) { last = now; since = Date.now(); }
      await wait(100);
    }
    return read();
  }

  async function findBrandInTitle(item) {
    const id = "brand-select-dropdown";
    const all = evaNormalize(item.title || "").split(" ").filter(Boolean);
    const usable = w => w.length >= 3 && !/\d/.test(w) && !CATEGORY_STOPWORDS.has(w) && !BRAND_GENERIC.has(w);
    const phrases = [];
    all.forEach((w, i) => {
      if (!usable(w) || phrases.length >= 8) return;
      if (all[i + 1] && all[i + 1].length >= 3 && !/\d/.test(all[i + 1])) phrases.push(`${w} ${all[i + 1]}`);
      phrases.push(w);
    });
    if (!phrases.length || !await openMenu(id)) return "";
    let found = "";
    for (const phrase of phrases.slice(0, 6)) {
      const rows = await searchBrandMenu(phrase);
      const hit = rows.find(r => r === phrase);
      if (hit && (phrase.includes(" ") || writtenAsName(phrase, item))) { found = phrase; break; }
    }
    await closeMenu(id);
    window.__cronoBridgeBrandDebug = { phrases, found };
    return found;
  }

  // Taglia scritta nel titolo o nella descrizione: «taglia M», «tg. 42», «size XL».
  function sizeFromText(item) {
    const text = `${item.title || ""} ${String(item.description || "").replace(/<[^>]*>/g, " ")}`;
    const match = /\b(?:taglia|tg\.?|size|misura)\s*[:.]?\s*(XXXL|XXL|XL|XXS|XS|S|M|L|\d{2}(?:[.,]5)?)\b/i.exec(text);
    return match ? match[1].toUpperCase().replace(",", ".") : "";
  }

  const sizeMenuId = () => document.querySelector('[data-testid^="category-size-"][data-testid$="-input"]')?.dataset.testid.replace(/-input$/, "") || "";

  async function pickSize(size) {
    const id = sizeMenuId();
    const content = await openMenu(id);
    const wanted = evaNormalize(size);
    const row = content && wanted && menuRows(content).find(r => {
      const title = r.querySelector('[class*="Cell__title"]')?.textContent || r.innerText.split("\n")[0];
      return [title, ...title.split("/")].some(part => evaNormalize(part) === wanted);
    });
    if (!row) { await closeMenu(id); return false; }
    await tap(row);
    await wait(400);
    await closeMenu(id);
    return !menuValue(id).startsWith("seleziona");
  }

  async function pickColors(colors) {
    const id = "color-select-dropdown";
    const content = await openMenu(id);
    if (!content) return false;
    let chosen = 0;
    for (const color of colors.slice(0, 2)) {
      const row = menuContent(id) && menuRows(menuContent(id)).find(r => rowTitle(r) === evaNormalize(color));
      if (!row) continue;
      if (row.getAttribute("aria-checked") !== "true") await tap(row);
      chosen++;
      await wait(300);
    }
    await closeMenu(id);
    return chosen > 0;
  }

  // Il pacco si sceglie per nome: le misure cambiano con la categoria (per
  // vasi, piatti e quadri Vinted offre solo 5/10/20/30 kg e consiglia 5 kg:
  // lì resta la sua scelta).
  function parcelOptions() {
    return [...document.querySelectorAll('input[type="radio"][data-testid^="package_type_selector_"]')].map(input => {
      let el = input;
      let name = "";
      for (let k = 0; k < 6 && el && !name; k++) {
        el = el.parentElement;
        name = (el?.innerText || "").split("\n").map(l => l.trim()).filter(l => l && !/^consigliat/i.test(l))[0] || "";
      }
      return { input, name: evaNormalize(name) };
    });
  }

  async function selectParcel(parcel) {
    const options = parcelOptions();
    if (!options.length) return null;
    const wanted = { Piccolo: /^piccol/, Medio: /^medi/, Grande: /^grand/ }[parcel] || /^medi/;
    const option = options.find(o => wanted.test(o.name));
    if (!option) return null;
    if (!option.input.checked) await tap(option.input);
    await wait(300);
    return option.input.checked;
  }

  // Condizione, marca, taglia, colore, lingua del libro e pacco. Torna i nomi di quelli che non
  // è riuscito a scegliere: in quel caso l'annuncio non va pubblicato.
  let lastListingTexts = null;
  async function restoreListingTexts() {
    if (!lastListingTexts) return;
    const { title, description, exactDescription } = lastListingTexts;
    const titleOk = titleContainsValue(title) || await setTitleVerified(title);
    const descriptionOk = !description || descriptionContainsValue(description, exactDescription)
      || await setDescriptionVerified(description, exactDescription);
    return titleOk && descriptionOk;
  }

  async function fillAutomaticDetails(item, { condition, parcel, forceCondition = false, categoryText = "", brandFromTitle = true, forceItalian = false }) {
    const params = getItemParametri(item);
    const failed = [];
    // I campi dipendenti dalla categoria arrivano con una richiesta separata.
    const ready = await waitFor(() => byTestId("category-condition-single-list-input"), window.__cronoBridgeAutopilotTiming?.detailWait ?? 8000);
    if (!ready) return ["dettagli della categoria non caricati"];
    const conditionId = "category-condition-single-list";
    const conditionWrong = forceCondition && menuValue(conditionId) !== evaNormalize(condition);
    if (byTestId(`${conditionId}-input`) && (isEmptyMenu(conditionId) || conditionWrong) && !await pickCondition(condition)) failed.push(`condizione (${condition})`);
    if (byTestId("brand-select-dropdown-input") && isEmptyMenu("brand-select-dropdown")) {
      let [brand] = sanitizeBrandValues(paramValues(params.brand).length ? paramValues(params.brand) : suggestCategoryDetails(item).brand);
      // «Senza marca» è il valore di riserva: prima si cerca la marca nel titolo.
      const noBrand = !brand || /^(senza marca|no brand|nessun brand|unbranded|altro)$/i.test(brand);
      if (noBrand && brandFromTitle && isModernVinted()) brand = await findBrandInTitle(item) || brand;
      if (!await pickBrand(brand)) failed.push(`marca (${brand})`);
    }
    if (sizeMenuId() && isEmptyMenu(sizeMenuId())) {
      // Vinted chiede la taglia anche per giochi e oggetti: lì va «Taglia unica».
      // Per vestiti e scarpe la taglia non si inventa mai.
      const clothes = /\b(vestiti|scarpe|abbigliamento|intimo|costumi|pigiami|calzini|cappotti|giacche|maglie|maglioni|felpe|pantaloni|gonne|jeans|t shirt|camicie|abiti|tute|stivali|sandali)\b/.test(evaNormalize(`${categoryText} ${currentCategory()}`));
      const size = paramValues(params.size)[0] || sizeFromText(item) || (clothes ? "" : "Taglia unica");
      if (!await pickSize(size)) failed.push("taglia");
    }
    if (byTestId("color-select-dropdown-input") && isEmptyMenu("color-select-dropdown")) {
      // Se il colore è obbligatorio e non entra, lo dirà Vinted al momento di caricare.
      await pickColors(sanitizeColorValues(paramValues(params.color).length ? paramValues(params.color) : suggestCategoryDetails(item).colors));
    }
    const isbn = isbnInput();
    const core = globalThis.CronoBridgeAutopilotCore;
    const bookIsbn = isbn && (core.vintedIsbn(params.isbn) || core.isbnFor(item, { category: categoryText }) || core.NO_ISBN);
    lastBookIsbn = bookIsbn || "";
    const isNewIsbn = bookIsbn && cleanIsbn(isbn.value).toUpperCase() !== bookIsbn;
    if (isNewIsbn) {
      writeInputLikeUser(isbn, bookIsbn);
      await wait(window.__cronoBridgeAutopilotTiming?.isbnSettle ?? 1200);
    }
    const language = await completeBookLanguage({ forceItalian, waitForField: Boolean(isNewIsbn && core.isNoIsbn(bookIsbn)) });
    if (language === false) failed.push("lingua del libro");
    if (await selectParcel(parcel) === false) failed.push("dimensione del pacco");
    return failed;
  }

  // Campo ISBN (compare solo nelle categorie dei libri).
  function isbnInput() {
    return [...document.querySelectorAll('[data-testid="isbn--input"], input[name*="isbn" i], input[id*="isbn" i], input[placeholder*="isbn" i], input[aria-label*="isbn" i]')]
      .find(el => el.getClientRects().length && !el.closest("#eva-panel,#eva-queue-panel,#cbap-panel")) || null;
  }

  function bookLanguageControl() {
    const control = findDetailTrigger(VINTED_DETAIL_FIELDS.bookLanguage);
    return control?.id === "language_book" || isbnInput() ? control : null;
  }

  function bookLanguageValue(control) {
    if (!control) return "";
    const value = evaNormalize(control.getAttribute("aria-valuetext") || (control.tagName === "SELECT"
      ? control.value && control.selectedOptions[0]?.textContent
      : control.value || control.getAttribute("data-value") || control.textContent || ""));
    return /^(?:lingua|language)$|^(?:selezion|scegli|select|choose)/.test(value) ? "" : value;
  }

  const isItalian = (value) => /^(?:italiano|italian)$/.test(value);

  // Il menu language_book usa radio dentro righe di una lista scorrevole.
  // Le opzioni sono presenti anche sotto la piega, senza aprire la ricerca.
  function italianBookLanguageRow() {
    const options = document.querySelectorAll('input[type="radio"][id^="language_book-"], [role="radio"][id^="language_book-"]');
    for (const option of options) {
      if (option.disabled || option.getAttribute("aria-disabled") === "true") continue;
      const row = option.closest("li") || option.closest("label") || option;
      const label = option.getAttribute("aria-label") || option.labels?.[0]?.textContent || rowTitle(row);
      if (isItalian(evaNormalize(label))) {
        return [...(option.labels || []), option, row].find(isUsableControl);
      }
    }
    return null;
  }

  async function completeBookLanguage({ forceItalian = false, waitForField = false } = {}) {
    if (!isbnInput() && !bookLanguageControl()) return null;
    const control = waitForField
      ? await waitFor(bookLanguageControl, window.__cronoBridgeAutopilotTiming?.bookLanguageWait ?? 3000)
      : bookLanguageControl();
    const current = bookLanguageValue(control);
    if (!control || isItalian(current) || (current && !forceItalian)) return null;
    if (control.tagName === "SELECT") {
      const option = [...control.options].find(el => !el.disabled && isItalian(evaNormalize(el.textContent)));
      if (!option) return false;
      setElementValue(control, option.value);
    } else {
      const field = VINTED_DETAIL_FIELDS.bookLanguage;
      const lists = () => [...document.querySelectorAll('[role="listbox"], [role="menu"]')].filter(isUsableControl);
      const existingLists = lists();
      const menu = () => {
        const id = control.getAttribute("aria-controls") || control.getAttribute("aria-owns");
        const owned = id && document.getElementById(id);
        if (isUsableControl(owned)) return owned;
        const named = [...document.querySelectorAll(field.contents.join(","))].find(isUsableControl);
        return named || lists().find(el => !existingLists.includes(el));
      };
      const exactMenu = control.id === "language_book";
      const liveMenuOpen = () => exactMenu && isUsableControl(document.getElementById("language_book-search-input"));
      if (!liveMenuOpen() && !menu()) {
        control.scrollIntoView({ block: "center", behavior: "instant" });
        await tap(control, clickLikeHuman);
      }
      const option = await waitFor(() => (exactMenu && italianBookLanguageRow())
        || [...(menu()?.querySelectorAll('[role="radio"], [role="option"], [role="checkbox"], [role="button"], button, li') || [])]
          .filter(el => isUsableControl(el) && el.getAttribute("aria-disabled") !== "true")
          .find(el => isItalian(rowTitle(el))), 2500);
      if (!option) {
        if (liveMenuOpen() || menu()) await tap(control, clickLikeHuman);
        return false;
      }
      const target = exactMenu ? option : option.querySelector('[role="radio"], [role="option"], [role="checkbox"], [role="button"], button') || option;
      target.scrollIntoView({ block: "nearest", behavior: "instant" });
      await tap(target);
    }
    return Boolean(await waitFor(() => isItalian(bookLanguageValue(bookLanguageControl())), 1200));
  }

  function isEmptyMenu(id) {
    const value = menuValue(id);
    return !value || value.startsWith("seleziona");
  }

  function currentCategory() {
    return isEmptyMenu("catalog-select-dropdown") ? "" : menuRawValue("catalog-select-dropdown");
  }

  // Controllo finale: legge il modulo così com'è adesso.
  function verifyForm({ forceItalian = false } = {}) {
    const missing = [];
    if (!cleanText(findTitleInput()?.value || "")) missing.push("titolo");
    if (!(parseLocalizedPrice(findPriceInput()?.value || "") > 0)) missing.push("prezzo");
    if (!existingUploadedImageCount()) missing.push("foto");
    if (!currentCategory()) missing.push("categoria");
    if (byTestId("category-condition-single-list-input") && isEmptyMenu("category-condition-single-list")) missing.push("condizioni");
    if (byTestId("brand-select-dropdown-input") && isEmptyMenu("brand-select-dropdown")) missing.push("brand");
    if (sizeMenuId() && isEmptyMenu(sizeMenuId())) missing.push("taglia");
    const isbn = isbnInput();
    if (isbn && !/^(?:\d{9}[\dXx]|\d{13})$/.test(cleanIsbn(isbn.value))) missing.push("ISBN");
    const language = bookLanguageControl();
    const selectedLanguage = bookLanguageValue(language);
    if (language && (!selectedLanguage || (forceItalian && !isItalian(selectedLanguage)))) missing.push("lingua del libro");
    const parcels = [...document.querySelectorAll('input[type="radio"][data-testid^="package_type_selector_"]')];
    if (parcels.length && !parcels.some(r => r.checked)) missing.push("dimensione del pacco");
    return missing;
  }

  // Il catalogo di Vinted di oggi, per la scelta «Categoria per tutti» di
  // Duo AI. Si legge al massimo una volta a settimana, dal modulo «Vendi».
  async function cacheVintedCatalog() {
    const key = "duoAiVintedCatalog";
    try {
      const saved = (await chrome.storage.local.get(key))[key];
      if (saved?.paths?.length && Date.now() - Date.parse(saved.at || 0) < 7 * 86400000) return;
      const response = await fetch(new URL("/api/v2/item_upload/catalogs", location.origin), { credentials: "include", headers: { accept: "application/json" } });
      if (!response.ok) return;
      const data = await response.json();
      const paths = [];
      const walk = (nodes, trail) => {
        for (const node of Array.isArray(nodes) ? nodes : []) {
          const title = cleanText(node?.title || "");
          if (!title) continue;
          const path = [...trail, title];
          if (Array.isArray(node.catalogs) && node.catalogs.length) walk(node.catalogs, path);
          else if (path.length > 1) paths.push(path.join(" > "));
        }
      };
      walk(data?.catalogs, []);
      if (paths.length >= 50) await chrome.storage.local.set({ [key]: { at: new Date().toISOString(), paths: paths.slice(0, 5000) } });
    } catch (error) {
      console.debug("Catalogo Vinted non letto:", error);
    }
  }

  if (currentPlatform.key === "vinted" && /^\/items\/new\/?$/.test(location.pathname) && !window.__cronoBridgeAutopilotTiming) {
    setTimeout(cacheVintedCatalog, 5000);
  }

  if (currentPlatform.key === "vinted") {
    window.CronoBridgeForm = {
      prepare: (item, options = {}) => prepare(item, "Varie", [], options),
      details: fillAutomaticDetails,
      photoCount: () => existingUploadedImageCount(),
      waitPhotos: (expected, previous = 0) => waitForUploadedImages(expected, null, previous),
      currentCategory,
      refreshPrice,
      repairTitle: repairVintedTitle,
      repairIsbn: repairVintedIsbn,
      completeBookLanguage,
      restoreTexts: restoreListingTexts,
      parcel: selectParcel,
      pickCategory: pickVintedCategory,
      selectCategory: path => trySelectCategory(path, { force: true, attempts: 2 }),
      verify: verifyForm,
      isbn: () => cleanIsbn(isbnInput()?.value || "")
    };
  }
  function escapeHtml(value) { const div = document.createElement("div"); div.textContent = value || ""; return div.innerHTML; }
  function escapeAttr(value) { return escapeHtml(value).replaceAll('"', "&quot;"); }
})();
