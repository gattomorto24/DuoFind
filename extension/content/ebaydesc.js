// Descrizione delle inserzioni eBay: eBay la mostra in un riquadro separato
// (itm.ebaydesc.com) dentro la pagina dell'annuncio aperta dall'utente.
// Questo script ne legge il testo e lo passa all'estensione, che lo usa solo
// se l'utente aggiunge l'annuncio a DuoFind.
(function () {
  'use strict';
  const m = location.pathname.match(/\/itmdesc\/(\d{9,15})/);
  if (!m) return;
  const send = () => {
    const txt = (document.body?.innerText || '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 20000);
    if (!txt) return;
    try { chrome.runtime.sendMessage({ type: 'ebayDesc', itemId: m[1], text: txt }); } catch { /* estensione non disponibile */ }
  };
  send();
  // Alcune descrizioni si completano dopo il caricamento.
  setTimeout(send, 2500);
})();
