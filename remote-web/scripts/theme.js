// Prima del disegno, così la pagina non lampeggia nel tema sbagliato.
(function () {
  try { document.documentElement.dataset.theme = localStorage.getItem('duofind-remote-tema') || 'auto'; } catch { /* memoria negata: resta automatico */ }
})();
