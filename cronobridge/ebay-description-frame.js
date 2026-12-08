(() => {
  if (window.__cronoBridgeEbayDescriptionFrameLoaded) return;
  window.__cronoBridgeEbayDescriptionFrameLoaded = true;

  let lastSignature = "";
  const report = () => {
    const nodes = [...document.querySelectorAll(
      "#ds_div, #desc_div, #itemDescription, #description, [data-testid*='description' i], [class*='description' i], [id*='description' i]"
    )];
    // Nel frame della descrizione il body e spesso l'unico contenitore utile;
    // se esistono nodi mirati evitiamo invece di inviare tutta la UI di eBay.
    const candidates = nodes.length ? nodes : [document.body];
    const texts = [...new Set(candidates
      .map(node => String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim())
      .filter(text => text.length >= 4))];
    const signature = texts.join("\n---\n");
    if (!signature || signature === lastSignature) return;
    lastSignature = signature;
    chrome.runtime.sendMessage({ type: "EBAY_DESCRIPTION_FRAME_TEXT", texts, url: location.href }).catch(() => undefined);
  };

  report();
  setTimeout(report, 450);
  setTimeout(report, 1300);
  setTimeout(report, 2200);
  new MutationObserver(report).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
})();
