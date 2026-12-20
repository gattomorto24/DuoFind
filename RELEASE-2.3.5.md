# DuoFind 2.3.5

Scarica **DuoFind-estensione-2.3.5.zip** tra gli allegati della release. È il pacchetto pronto per Chrome ed Edge; gli archivi “Source code” sono destinati allo sviluppo.

## Novità

- Categoria eBay direttamente nella finestra Duo AI: libri e riviste, abbigliamento, ceramica/porcellana o categoria personalizzata.
- Scansione del primo lotto oppure dell’intera categoria. Anche leggendo 4.000 articoli, il lotto e le pubblicazioni rispettano il numero scelto, fino a 50 al giorno.
- Controllo preventivo del profilo Vinted ed esclusione degli annunci già presenti, dubbi o già lavorati; il pilota usa soltanto gli articoli del lotto.
- Gestione dei moduli Vinted con INPUT e BUTTON e attesa di ricerche/dettagli lenti.
- ISBN dalle specifiche eBay e dai testi; per i libri senza ISBN viene usato il segnaposto 0000000000.
- Corretto il permesso del controllo completo della scheda. Chrome può richiedere l’accettazione del permesso debugger; l’opzione resta spenta di default.

## Primo utilizzo su un altro PC

1. Estrai lo ZIP in una cartella stabile.
2. Apri chrome://extensions oppure edge://extensions, attiva Modalità sviluppatore e scegli **Carica estensione non pacchettizzata** indicando la cartella con manifest.json.
3. Apri DuoFind dalla sua icona e imposta i tuoi profili eBay e Vinted. Accedi ai due siti nello stesso browser quando richiesto.
4. In Duo AI scegli categoria e quantità. Con **Prova** compila senza pubblicare; con **Pubblica** avvia la messa in vendita.

Lo ZIP include tutti i file necessari: non richiede Python, Node.js, Git o file di altri PC. Il caricamento nel browser, i permessi e la configurazione dei propri profili rimangono necessari.

Per aggiornare un’installazione esistente, mantieni la stessa cartella e ricarica DuoFind dopo aver sostituito i file. Non rimuovere l’estensione per aggiornare: i dati sono conservati nel profilo del browser.

## Verifiche

**276 test automatici superati**, su dati e moduli simulati, compreso un catalogo di 4.000 articoli. Integrità dello ZIP verificata tramite inventario SHA-256 e controllo dei riferimenti.

La pubblicazione reale su un account Vinted e il funzionamento su ogni configurazione di PC non sono certificati. Usa Prova per controllare il modulo prima dell’invio. Restano gli arresti per accesso mancante, verifiche anti-robot ed esito incerto.
