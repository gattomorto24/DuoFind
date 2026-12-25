// Riquadro della descrizione di eBay (itm.ebaydesc.com), dentro la pagina
// dell'annuncio. Ne manda il documento a CronoBridge, che ne prende solo il
// testo del venditore (app/js/import/ebay-page.js).
(() => {
  if (window.__cronoBridgeEbayDescriptionFrameLoaded) return;
  window.__cronoBridgeEbayDescriptionFrameLoaded = true;

  let last = "";
  const report = () => {
    const html = document.documentElement.outerHTML.slice(0, 2000000);
    if (html === last) return;
    last = html;
    chrome.runtime.sendMessage({ type: "EBAY_DESCRIPTION_FRAME_TEXT", html, url: location.href }).catch(() => undefined);
  };

  report();
  setTimeout(report, 450);
  setTimeout(report, 1300);
  setTimeout(report, 2200);
})();
