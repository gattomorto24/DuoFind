// Gira prima della pagina di Vinted (document_start). Quando il pilota
// automatico passa all'annuncio dopo, il modulo compilato ma non caricato fa
// chiedere a Chrome «Lasciare il sito?» (solo se nella scheda c'è stato un
// clic dell'utente): la richiesta resterebbe aperta e il pilota fermo.
// Questo ascoltatore è il primo a ricevere l'evento e, solo quando il pilota
// sta cambiando pagina, impedisce agli altri di far comparire la richiesta.
(() => {
  if (window.__cronoBridgeLeaveGuard) return;
  window.__cronoBridgeLeaveGuard = true;
  window.__cronoBridgeAllowLeave = false;
  window.addEventListener("beforeunload", event => {
    if (window.__cronoBridgeAllowLeave) event.stopImmediatePropagation();
  }, true);
})();
