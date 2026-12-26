// Ponte fra l'app DuoFind aperta da http://localhost e l'estensione.
// Attivo solo sulle pagine dell'app (attributo data-app="duofind").
// Inoltra al service worker un elenco chiuso di richieste:
//  - ping:            l'estensione è installata?
//  - fetchImage:      scarica una foto di eBay/Vinted (per l'analisi delle foto)
//  - exportListings:  copia nell'app gli annunci acquisiti con l'estensione
//  - checkListing:    stato online di un annuncio (pagina pubblica dell'annuncio)
//  - sellerPage:      elenco pubblico delle inserzioni di un venditore eBay
//  - vintedProfilePage: elenco degli articoli del profilo Vinted indicato
//  - closeChecker:    chiude la finestra usata per aprire le pagine eBay/Vinted
//  - extInfo, importRecords, importDone: trasferimento dei dati nell'estensione
//  - openApp:         apre DuoFind dall'estensione
//  - cbQueue, cbQueueAdd, openTool: coda Vinted di CronoBridge
(function () {
  'use strict';
  if (document.documentElement.dataset.app !== 'duofind') return;
  const ALLOWED = new Set(['ebayDescription', 'ping', 'fetchImage', 'exportListings', 'checkListing', 'sellerPage', 'vintedProfilePage', 'closeChecker',
    'extInfo', 'importRecords', 'importDone', 'openApp', 'cbQueue', 'cbQueueAdd', 'openTool',
    'cbAutoState', 'cbAutoStart', 'cbAutoStop', 'cbAutoRetry', 'cbAutoOptions', 'cbAutoPause', 'cbAutoResume', 'cbAutoVerify', 'cbAutoAdvance']);
  const version = chrome.runtime.getManifest().version;

  const reply = (id, payload) => window.postMessage({ source: 'duofind-ext', id, ...payload }, location.origin);

  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const d = e.data;
    if (!d || d.source !== 'duofind-app' || !d.id) return;
    if (!ALLOWED.has(d.type)) { reply(d.id, { error: `Richiesta non consentita: ${d.type}` }); return; }
    if (d.type === 'ping') { reply(d.id, { result: { version } }); return; }
    try {
      chrome.runtime.sendMessage({ type: d.type, ...(d.payload || {}), viaBridge: true }, (res) => {
        const err = chrome.runtime.lastError;
        if (err) reply(d.id, { error: err.message });
        else if (res && res.error) reply(d.id, { error: res.error });
        else reply(d.id, { result: res });
      });
    } catch (err) {
      reply(d.id, { error: 'Estensione DuoFind aggiornata: ricarica la pagina' });
    }
  });

  reply(null, { type: 'hello', version });
})();
