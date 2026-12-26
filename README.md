# DuoFind

Trova i tuoi annunci presenti sia su **eBay** sia su **Vinted**, controlla se sono ancora in vendita e prepara su Vinted quelli che hai solo su eBay (con **CronoBridge**, incluso).

**Verifiche** elenca, in due schede, gli annunci spariti da eBay e da Vinted fra un controllo e l’altro. Prima di dire che un annuncio è stato venduto DuoFind cerca sulla stessa piattaforma un annuncio con le stesse foto e lo stesso titolo: se c’è, è stato rinnovato con un altro link. Se è sparito davvero e dall’altra parte è ancora in vendita, chiede se toglierlo ([`renewals.js`](app/js/engine/renewals.js), [`disappeared.js`](app/js/services/disappeared.js)).

**Venduti** mostra le inserzioni collegate che risultano ancora online su un portale quando l’articolo è venduto o manca dall’altro. DuoFind conserva gli annunci chiusi nell’archivio per controllare questi casi.

Tutto resta sul tuo computer: nessun account, nessun server, nessuna password (a meno che tu non accenda [DuoFind Remote](docs/REMOTE_SETUP.md), facoltativo). DuoFind legge solo le pagine pubbliche dei tuoi annunci e dei tuoi profili; davanti a una verifica anti-robot o a un «troppe richieste» si ferma e te lo dice.

## Duo AI · Pilota automatico

**Vinted › Duo AI · Pilota automatico** (e la sezione Duo AI nella coda di CronoBridge, che si apre con «Apri CronoBridge» dal riquadro dell'estensione) lavora la coda di CronoBridge in una scheda di Vinted: compila, controlla, pubblica (o salva la bozza, o solo «Prova») e passa al successivo, con una pausa fra uno e l'altro. Salta gli annunci a cui manca qualcosa e si ferma davanti a una verifica anti-robot, alla pagina di accesso o a un esito non chiaro; non aggira nessun controllo. Le regole di Vinted non permettono gli strumenti automatici: l'account può essere limitato, il rischio è di chi lo usa. Codice: [`cronobridge/autopilot.js`](cronobridge/autopilot.js), [`autopilot-core.js`](cronobridge/autopilot-core.js), [`autopilot-service.js`](cronobridge/autopilot-service.js); impostazioni (le stesse in DuoFind e CronoBridge): [`duo-ai-form.js`](cronobridge/duo-ai-form.js), in CronoBridge [`duo-ai-panel.js`](cronobridge/duo-ai-panel.js).

## DuoFind Remote (facoltativo)

Segui e comandi DuoFind dal telefono mentre il computer di casa lavora: stato vero, avanzamento, annunci non riusciti, nuove code che partono dopo quella in corso, pausa, ripresa, riprova. Il computer apre solo connessioni in uscita verso un progetto Supabase tuo; password, cookie e sessioni di eBay e Vinted restano sul computer. Se la rete manca il lavoro continua.

- [Prima configurazione](docs/REMOTE_SETUP.md) · [Se qualcosa non va](docs/REMOTE_TROUBLESHOOTING.md) · [Come è fatto](docs/REMOTE_ARCHITECTURE.md)
- Agente: [`extension/remote/`](extension/remote); sito: [`remote-web/`](remote-web); database: [`supabase/`](supabase); prove: [`tests/remote/`](tests/remote).

## Interfaccia

Dalla 2.0 DuoFind ha un'interfaccia nuova:

- **barra delle sezioni** a sinistra (in fondo allo schermo sulle finestre strette) con Migrazione, Verifiche, Venduti, Vinted, Importa e Impostazioni;
- **Home** con accesso alla migrazione per categorie, ai venduti e all’aggiornamento;
- **menu Strumenti** in alto: i comandi meno frequenti, divisi in gruppi con icona e spiegazione;
- **Ctrl+K**: cerca annunci, sezioni e comandi;
- **barra della selezione** con il numero dei selezionati e le azioni possibili.

L'organizzazione si ispira agli strumenti di crosslisting e ad alcune regole di design per le app gestionali. I gestori di inventario multi-piattaforma, come Vendoo e List Perfectly, tengono un'unica vista degli annunci e tolgono l'annuncio quando l'oggetto si vende. Per le app gestionali: azioni di massa contestuali, menu per le azioni poco frequenti e una palette dei comandi.

**UI Legacy**: Impostazioni › Aspetto › «UI Legacy» (anche dal menu Strumenti) riporta l'interfaccia della 1.6; i dati sono gli stessi. Per scegliere dall'indirizzo: `app/index.html?ui=legacy` o `?ui=nuova`. Il codice è in [`app/js/ui/shell-modern.js`](app/js/ui/shell-modern.js), [`app/js/ui/actions.js`](app/js/ui/actions.js) e [`app/css/modern.css`](app/css/modern.css). Lo stile nuovo vale solo con `<html data-ui="modern">`, quindi quello di prima resta intatto.

## Installazione

Lo ZIP della release è completo: non servono Python, Node.js, Git o file provenienti da altri computer.
Si usa con Chrome o Edge aggiornati. Non è un programma da eseguire facendo doppio clic sullo ZIP: va estratto e caricato come estensione una volta per ogni browser.

1. Scarica `DuoFind-estensione-<versione>.zip` dall'ultima [release](../../releases/latest).
2. Estrailo in una cartella che non sposterai più, per esempio `Documenti\DuoFind-estensione`.
3. Apri `chrome://extensions` (o `edge://extensions`), attiva **Modalità sviluppatore** e premi **Carica estensione non pacchettizzata**, scegliendo la cartella estratta.

4. Apri DuoFind dalla sua icona e configura **Impostazioni › I tuoi profili** con i tuoi collegamenti eBay e Vinted. Accedi ai due siti nello stesso browser quando richiesto.
5. In **Duo AI** scegli **Origine degli annunci › Scegli una categoria dal mio eBay**, la categoria (per esempio Libri e riviste) e la quantità. Per il primo controllo usa **Prova**, che compila senza pubblicare; **Pubblica** avvia invece la messa in vendita.

Puoi leggere il primo lotto oppure tutta la categoria, anche 4.000 articoli. La quantità scelta limita la preparazione e le pubblicazioni del lotto. In **Duo AI › Descrizione e foto** puoi scegliere **Sostituisci la descrizione con questa** e scrivere il testo da usare per tutti gli articoli del giro.

Da **Migrazione eBay → Vinted** carica le categorie pubbliche del tuo negozio. Apri una categoria e scegli **Aggiorna categoria e Vinted** per confrontare gli elenchi. **Da fare** propone gli articoli ancora da preparare. Con **Venduti** controlli gli articoli collegati che risultano ancora online su un altro portale.

Duo AI normalizza automaticamente i titoli destinati a Vinted e rispetta la lunghezza esposta dal modulo. Un rifiuto esplicito di formato permette un solo tentativo con un titolo più semplice. L’ISBN-10 si può riprovare come ISBN-13 della stessa edizione quando il codice è valido.

**Metti in pausa** e **Riprendi il lotto** conservano l’avanzamento. **Verifica pubblicati** mostra lo storico locale e controlla le prime tre pagine del profilo Vinted configurato. La verifica si applica anche prima di avviare o riprendere la pubblicazione.

Per i libri senza ISBN, Duo AI usa `0000000000000`. Se il campo «Lingua» compare vuoto nel modulo, seleziona Italiano. Attiva **Imposta sempre Italiano per i libri** nel Pilota automatico per impostarlo anche quando Vinted ha già selezionato un’altra lingua.

Il pilota lavora solo sulle chiavi del lotto e confronta gli annunci Vinted già salvati. Puoi provare subito il modulo. Per aggiornare gli annunci da questa sezione, premi **Aggiorna annunci** in **Vinted**.

Nella sezione **Annunci**, la selezione degli articoli eBay idonei si conserva tra pagine, schede e riaperture. Il pulsante **Prepara per Vinted** è disponibile da **Tutti**, **Doppi** e **Solo eBay**. Nelle impostazioni di Duo AI, **Usa sempre l’ISBN che ho scritto** applica il codice inserito ai moduli che richiedono l’ISBN.

L’archivio si aggiorna ogni 24 ore circa quando il browser è aperto. Da **Impostazioni** puoi cambiare l’intervallo (1–24 ore) e le pause. Il pulsante **Aggiorna** avvia un giro a richiesta.

La sezione **Cataloghi libri** crea i file da caricare sui portali dei libri ([`app/js/services/book-catalog.js`](app/js/services/book-catalog.js)). Le regole sul testo delle descrizioni (niente «eBay», spedizione, pagamenti o contatti) stanno in [`app/js/services/ebay-description.js`](app/js/services/ebay-description.js).

eBay si apre in una finestra di DuoFind ridotta a icona, con il Chrome dell’utente e quindi con il suo account ([`extension/reader/ebay.js`](extension/reader/ebay.js)): l’elenco una pagina alla volta, gli annunci anche in molte schede insieme. Le partenze distanziate e le soste dopo un rifiuto stanno in [`extension/reader/pace.js`](extension/reader/pace.js) e restano salvate anche se Chrome spegne il service worker. L’elenco si interpreta con [`extension/content/ebay-list.js`](extension/content/ebay-list.js), lo stesso codice nella pagina, nell’app e nei test. La prova nell’estensione vera contro un eBay finto locale è `npm run e2e:ebay` in `tests/remote`.

Il permesso **debugger** è dichiarato perché Chrome non lo supporta come facoltativo. Il controllo completo resta spento per impostazione iniziale e si usa soltanto nella scheda del pilota, quando viene attivato dall’utente.

**Collaudo 2.3.7.** Superati 276 test automatici. In un profilo Edge di prova, Duo AI ha aperto il modulo simulato due volte senza rileggere il guardaroba. [Dettagli della verifica](Verification/2.3.7.md)

Le istruzioni complete sono in `LEGGIMI.txt`, dentro lo zip (sorgente: [`tools/LEGGIMI-estensione.txt`](tools/LEGGIMI-estensione.txt)).

## Aggiornamenti

DuoFind controlla ogni 24 ore circa l'ultima release di questo repository mentre il browser è aperto. Puoi anticipare il controllo con **Impostazioni › Aggiornamenti di DuoFind › Controlla ora**. Quando ce n'è una nuova, la Home mostra **Installa &lt;versione&gt;**. DuoFind fa tutto dal browser, senza programmi esterni ([`app/js/services/self-update.js`](app/js/services/self-update.js)):

1. scarica lo zip della release e ne controlla dimensione e impronta SHA-256;
2. controlla che sia DuoFind e che ogni file sia integro;
3. tiene una copia dei file che cambia;
4. scrive i file nuovi **nella stessa cartella** e si riavvia da solo. Se qualcosa va storto, rimette i file di prima.

Le estensioni «non pacchettizzate» non possono riscrivere da sole i propri file. Per questo, la prima volta, DuoFind chiede di indicare la sua cartella (File System Access API) e il browser chiede il permesso di modificarla. DuoFind verifica che sia proprio la cartella da cui il browser lo carica e non scrive altrove.

I dati non si perdono, perché il browser li lega all'ID dell'estensione e l'ID di un'estensione non pacchettizzata dipende dalla cartella, che non cambia.

### DuoFind dentro AppData: «Sposta DuoFind»

Se DuoFind è stato installato trascinando lo zip nella pagina delle estensioni, il browser lo tiene dentro `AppData`, dove non lascia scrivere a nessuna pagina («la cartella contiene file di sistema»). **Impostazioni › Aggiornamenti di DuoFind › Altro › Sposta DuoFind** (con la UI Legacy: Impostazioni › Aggiornamenti › Sposta DuoFind) lo porta in una cartella normale con tutti i dati ([`app/js/services/move-folder.js`](app/js/services/move-folder.js)):

1. la copia attuale scrive nella cartella scelta i propri file (secondo `duofind-files.json`, con dimensione e SHA-256 di ogni file; in mancanza chiede lo zip della release) e, in `duofind-trasloco/`, tutti i dati: database di DuoFind, foto, archivio foto e `chrome.storage` di CronoBridge;
2. l'utente carica la cartella nuova come estensione: ha un altro ID, quindi parte vuota, e con **Porta qui i miei dati** legge i file del trasloco dalla propria cartella e controlla di avere tutti i record;
3. la copia vecchia smette di leggere i profili da sola e resta intatta finché l'utente non la rimuove; la nuova, una volta indicata la sua cartella, si aggiorna con un tasto e cancella `duofind-trasloco/`.

## Sviluppo

| Comando | Cosa fa |
|---|---|
| `Avvia-DuoFind.cmd` | DuoFind nel browser da `http://localhost` (server locale, [`tools/serve.ps1`](tools/serve.ps1)) |
| `powershell -ExecutionPolicy Bypass -File tools\run-tests.ps1` | test automatici (Edge o Chrome senza finestra) |
| `powershell -ExecutionPolicy Bypass -File tools\package-extension.ps1` | crea `dist\DuoFind-estensione-<versione>.zip` |
| `powershell -ExecutionPolicy Bypass -File tools\publish-release.ps1` | test, zip, tag e release su GitHub |

Nessuna dipendenza da installare: JavaScript puro (moduli ES), PowerShell 5.1 di Windows per gli strumenti. Per pubblicare servono [Git](https://git-scm.com) e [GitHub CLI](https://cli.github.com) (`gh auth login`).

### Pubblicare una versione nuova

1. Alza `"version"` in `manifest.json` (per esempio `1.5.1`).
2. Aggiungi la sezione `## 1.5.1` in [`CHANGELOG.md`](CHANGELOG.md): diventa il testo della release, che DuoFind mostra in «Novità».
3. Fai il commit.
4. Esegui `tools\publish-release.ps1`.

## Struttura

| Percorso | Contenuto |
|---|---|
| `app/` | l'applicazione (interfaccia, motore di confronto, archivio IndexedDB) |
| `extension/` | service worker, popup e script delle pagine eBay/Vinted |
| `cronobridge/` | CronoBridge: compilazione degli annunci su Vinted, a mano o con il pilota automatico |
| `tests/` | test automatici, solo con dati inventati |
| `remote-web/`, `supabase/`, `docs/` | sito, database e guide di DuoFind Remote (fuori dal pacchetto dell'estensione) |
| `tools/` | test, pacchetto, release, aggiornamento |

## Licenza

MIT: vedi [`LICENSE`](LICENSE). Contiene codice adattato da Resell Tracker (MIT): vedi [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
