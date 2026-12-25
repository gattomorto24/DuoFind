// Descrizione delle inserzioni eBay: eBay la mostra in un riquadro separato
// (itm.ebaydesc.com) dentro la pagina dell'annuncio aperta dall'utente.
// Questo script passa quel documento all'estensione, che lo usa solo
// se l'utente aggiunge l'annuncio a DuoFind, e ne tiene solo il testo del
// venditore (app/js/import/ebay-page.js).
(function () {
  'use strict';
  const m = location.pathname.match(/\/itmdesc\/(\d{9,15})/);
  if (!m) return;
  const send = () => {
    const html = document.documentElement.outerHTML.slice(0, 2000000);
    try { chrome.runtime.sendMessage({ type: 'ebayDesc', itemId: m[1], html }); } catch { /* estensione non disponibile */ }
  };
  send();
  // Alcune descrizioni si completano dopo il caricamento.
  setTimeout(send, 2500);
})();
