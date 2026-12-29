# Novità

Ogni versione ha una sezione `## <versione>`: `tools/publish-release.ps1` la usa come testo della release su GitHub (lo stesso che DuoFind mostra in «Novità»).

## 2.8.7

**Cartelle ordinate a parte e ISBN.**

- Le cartelle sistemate secondo le categorie del negozio restano dove sono: la sincronizzazione non le rimette per categoria di eBay.
- In `descrizione.txt` c'è anche l'ISBN, quando l'annuncio lo ha; DuoFind lo riprende dalla cartella.

## 2.8.6

**Nelle cartelle: la nota del venditore.**

- Gli annunci eBay che hanno come descrizione solo il titolo, in `descrizione.txt` hanno sotto anche la tua nota sulle condizioni.

## 2.8.5

**Nelle cartelle: descrizione di Vinted, condizione e prezzo.**

- Le descrizioni degli annunci Vinted si leggono anche quando hai fatto l’accesso: prima `descrizione.txt` restava vuoto. Gli annunci salvati senza testo si rileggono alla prossima «Sincronizzazione completa».
- In fondo a `descrizione.txt` c’è il prezzo; per eBay anche la condizione.

## 2.8.4

**L’aggiornamento guarda solo l’elenco.**

- Le altre foto si chiedono a eBay solo per gli annunci nuovi: per quelli già salvati non parte nessuna richiesta.
- I giri automatici non aprono più le pagine degli annunci eBay per cercare foto: si leggono quando prepari l’annuncio per Vinted.
- Per gli annunci spariti dall’elenco la pagina si controlla ancora, per sapere se sono venduti.

## 2.8.3

**Senza l’accesso a eBay, DuoFind si ferma e te lo chiede.**

- Se non sei collegato a eBay in questo Chrome, DuoFind non legge né l’elenco né gli annunci: ti dice di fare l’accesso. Prima leggeva lo stesso, da visitatore.
- Le descrizioni si scaricano subito dalla pagina della sola descrizione, senza aprire l’annuncio per questo.
- Se eBay ferma le pagine a metà, gli annunci che hanno già le foto partono lo stesso; DuoFind avvisa che su eBay potrebbero essercene altre. Gli altri restano al prossimo lotto.

## 2.8.2

**eBay torna a leggersi come prima: con il tuo account e più annunci insieme.**

- DuoFind apre eBay con il tuo Chrome: se sei collegato, con il tuo account. Non serve più l'incognito.
- Gli annunci si aprono anche molti insieme (fino a 30, si cambia in Impostazioni), con partenze a 3 secondi l'una dall'altra.
- Tolti il tetto di pagine all'ora e il limite ridotto per 24 ore dopo un rifiuto.
- Se eBay rifiuta una pagina, DuoFind non ne apre più per almeno mezz'ora, poi per qualche ora va più piano.

## 2.8.1

**La nota del venditore sotto il titolo.**

- Gli annunci senza descrizione su eBay non hanno più solo il titolo: sotto va la «Nota del venditore» sulle condizioni (per esempio «Ha le pagine leggermente ingiallite causa del tempo»), quando c'è.
- Vale anche per gli annunci già in coda: la nota si legge quando si compila il modulo.

## 2.8.0

**Descrizioni pulite su Vinted e cataloghi dei libri per i portali.**

- La descrizione è solo quella dell'oggetto: DuoFind toglie spedizione, pagamenti, contatti, numeri di telefono, «Note» e i titoli «Descrizione».
- La parola «eBay» non viene mai scritta, neanche quando l'ha scritta il venditore.
- Se il testo del venditore contiene solo condizioni di spedizione e pagamento, al posto della descrizione va il titolo dell'annuncio.
- Legge anche i modelli scritti male, in cui prima restava soltanto «div».
- Le descrizioni più lunghe di 2.000 caratteri, il massimo di Vinted, vengono accorciate a fine frase.
- Nuova sezione **«Cataloghi libri»**: prepara il file con i tuoi libri da caricare tutto insieme su un portale (Comprovendolibri, Maremagnum, AbeBooks e altri), con le regole di ciascuno. Tiene il conto di quelli venduti, da togliere dal portale.

## 2.7.3

**Un motore nuovo per leggere eBay: più calmo, più preciso e senza il tuo account.**

- **Una pagina alla volta.** Prima DuoFind apriva fino a 30 schede di eBay insieme: è la causa più probabile dei blocchi. Adesso usa una scheda sola, in una finestra ridotta a icona, con una pausa di 8 secondi fra una pagina e l'altra. Un elenco di 8.000 annunci sono 34 pagine, meno di dieci minuti.
- **Senza il tuo account.** DuoFind guarda i tuoi annunci da fuori, come un visitatore qualunque. Se in Chrome sei collegato a eBay non legge niente: apri le impostazioni dell'estensione e attiva «Consenti modalità in incognito», una volta sola. Il collegamento è in «Profili».
- **Se eBay dice basta, si ferma davvero.** Al primo rifiuto non apre più nessuna pagina di eBay per mezz'ora, poi un'ora, due, quattro. Se lo ricorda anche se chiudi Chrome. Poi riprende da solo dal punto in cui era.
- **Tutto si salva subito.** Ogni pagina dell'elenco, ogni annuncio aperto e ogni foto vanno in archivio appena letti, prima di passare al successivo. Vale per «Aggiorna», per la «Sincronizzazione completa» e per le categorie del negozio, su eBay e su Vinted. Se premi «Ferma», chiudi Chrome o si spegne il computer, quello già fatto resta.
- **Riparte da dove era.** Dopo un'interruzione DuoFind riprende dalla pagina a cui era arrivato (entro 24 ore per eBay, 6 per Vinted). Se il giro si è interrotto di colpo, quello automatico riparte dopo circa mezz'ora, senza aspettare il giorno dopo.
- **Un tetto di pagine all'ora,** che si abbassa per un giorno dopo un rifiuto. Le verifiche anti-robot fermano sempre la lettura: DuoFind non le aggira.
- **Fino a quattro foto per annuncio direttamente dall'elenco.** Prima doveva aprire gli annunci uno per uno. Adesso li apre solo quando serve: annunci spariti, preparazione per Vinted, sincronizzazione completa.
- **Annunci saltati.** Mentre si sfoglia, eBay a volte sposta un annuncio da una pagina all'altra e ne fa saltare uno. DuoFind se ne accorge e ricontrolla quelle pagine.
- Se resta un dubbio, un annuncio che manca diventa «Forse venduto» solo se manca anche alla lettura dopo.
- **«Aggiorna» è veloce.** Se l'elenco è stato letto tutto da meno di un'ora, guarda solo le novità: di solito basta una pagina.
- La «Sincronizzazione completa» apre ogni annuncio, quindi con molti annunci eBay ora dura di più: circa 240 all'ora. Puoi fermarla e riprenderla quando vuoi.
- Nelle Impostazioni non c'è più «Schede eBay in parallelo». Le pause più corte di 8 secondi vengono portate a 8; poi puoi cambiarle, con un minimo di 5.

## 2.7.2

**La lettura di eBay riprende da dove si era fermata, e dal telefono vedi a che punto è.**

- Se eBay chiede di rallentare, DuoFind tiene gli annunci già letti e più tardi riparte da quella pagina. Prima ricominciava ogni volta da capo, e con molti annunci non arrivava mai in fondo.
- Riprende da solo dopo mezz'ora, con attese più lunghe se eBay continua a rifiutare. Prima aspettava il giorno dopo. Nel messaggio trovi quanti annunci ha già e a che ora riprova.
- Dopo un rifiuto legge più piano per 12 ore, una pagina alla volta. Le verifiche anti-robot fermano sempre la lettura: DuoFind non le aggira.
- **Se non vuoi aspettare**, scarica da eBay il rapporto delle inserzioni attive (Seller Hub, Rapporti, Download) e caricalo in «Importa». Vale come una lettura completa: aggiunge i nuovi annunci e segna quelli spariti, senza aprire le pagine di eBay.
- **DuoFind Remote:** in «Panoramica» e in «Dal vivo» vedi la lettura dei profili e la sincronizzazione in corso, con quanti annunci ha letto per ogni profilo. Quando il computer è fermo trovi l'ultima lettura e l'ora della prossima.
- Verso il tuo Supabase vanno i nomi pubblici dei profili, i numeri e le frasi di stato, non gli annunci. Non serve rieseguire `supabase/setup.sql`.

## 2.7.1

**Tutti i tuoi annunci in cartelle sul computer, aggiornamento di DuoFind dal telefono, e niente più blocchi se cambi account o se eBay rallenta.**

- Quando colleghi un altro profilo, gli annunci dell'account vecchio vengono riconosciuti e messi da parte in un colpo solo. Prima DuoFind li credeva spariti e li apriva uno per uno, anche per ore.
- Quelli messi da parte restano nell'archivio con lo stato «Altro account», ma non compaiono in «Verifiche», fra i doppi e fra i venduti. Li trovi in «Tutti gli annunci» con il filtro «Di un altro account».
- Vale anche se hai già cambiato account con una versione precedente: si sistema al primo «Aggiorna ora».
- Un oggetto eBay che era in vendita solo sull'account Vinted vecchio torna fra quelli da pubblicare.
- Se ricolleghi l'account di prima, i suoi annunci tornano da soli. Per seguire due account insieme scrivi i profili uno per riga.
- Se spariscono molti annunci tutti insieme, DuoFind ne apre al massimo 40 di Vinted e 120 di eBay per aggiornamento. Gli altri restano «Forse venduto» e vengono controllati nei giri successivi.
- Nuovo tasto «Sincronizzazione completa», in alto accanto ad «Aggiorna». Ogni annuncio online diventa una cartella col suo titolo, con tutte le foto e `descrizione.txt`. Le trovi nella cartella di DuoFind, dentro «Annunci», divise per sito e per categoria. C'è anche `elenco.csv`, da aprire con Excel.
- Prima di partire dice quante pagine deve aprire e quanto ci vuole. La scheda deve restare aperta. Se ti fermi, la volta dopo riparte da dove era e scarica solo le novità.
- I file che modifichi tu non vengono sovrascritti. Le cartelle degli annunci venduti o chiusi si spostano in «Non più in vendita», non si cancellano.
- Le foto eBay arrivano fino a 1600 pixel, quelle Vinted fino a 800: è la misura più grande che Vinted mostra.
- Se eBay rifiuta altre letture (errore 403), DuoFind aspetta qualche minuto e riprende con una pagina alla volta. Prima annullava tutto il lotto, anche dal telefono.
- Se eBay continua a rifiutare, il lotto parte con gli annunci già letti e gli altri restano per la volta dopo. Le verifiche anti-robot fermano sempre la lettura: DuoFind non le aggira.
- **DuoFind Remote:** dalla 2.7.1 in poi puoi aggiornare DuoFind dal telefono, in «Dispositivi». Il computer scarica la versione ufficiale da GitHub, ne controlla l'impronta, la installa e si riavvia. Se c'è un lotto al lavoro, prima lo finisce.
- Per farlo serve un permesso, una volta sola: sul computer apri Impostazioni, DuoFind Remote, premi «Dai il permesso» e scegli «Consenti a ogni visita». Da lì puoi anche spegnere gli aggiornamenti dal telefono.
- Se usavi già DuoFind Remote, riesegui `supabase/setup.sql` nell'SQL Editor di Supabase: aggiunge i comandi nuovi e non cancella niente.

## 2.7.0

**DuoFind Remote: segui e comandi DuoFind dal telefono. E la sezione «Verifiche» per gli annunci scomparsi.**

- **DuoFind Remote** è facoltativo e spento finché non lo attivi. Dal telefono vedi se il computer di casa è online, che cosa sta facendo, a che punto è e che cosa non è riuscito.
- Puoi mettere in pausa, riprendere, saltare o riprovare un annuncio, e creare nuove code: partono da sole dopo quella in corso, oppure all'ora che scegli.
- I dati passano da un progetto Supabase tuo, che crei una volta sola: la guida è in `docs/REMOTE_SETUP.md`. Password, cookie e sessioni di eBay e Vinted restano sul computer.
- Se manca la connessione il lavoro continua e il telefono si aggiorna quando torna. Se l'esito di una pubblicazione è incerto, DuoFind cerca l'annuncio su Vinted prima di riprovare.
- Il computer deve restare acceso, con Chrome aperto e senza sospensione. Si collega da «Impostazioni», «DuoFind Remote».
- **Verifiche** elenca, in due schede, gli annunci spariti da eBay e da Vinted. Se un oggetto è stato venduto o tolto da una parte ed è ancora in vendita dall'altra, DuoFind chiede se toglierlo.
- Un annuncio rinnovato con un altro link non viene scambiato per venduto: DuoFind confronta foto e titolo, non l'indirizzo.

## 2.6.1

**Descrizione, foto e titolo degli annunci eBay letti nel modo giusto.**

- La descrizione è solo quella scritta dal venditore, con i suoi a capo. DuoFind non prende più «eBay», la pubblicità o altri testi della pagina, e se il venditore non ha scritto niente il campo resta vuoto.
- Legge tutte le foto dell'annuncio, fino alle 24 di eBay. Prima ne trovava spesso solo 5. Su Vinted carica le prime 20, il massimo consentito, e lascia fuori le foto degli altri oggetti mostrati nella pagina.
- Il titolo viene sistemato per Vinted: «IL FUGGIASCO - DVD» diventa «Il Fuggiasco - DVD». Sigle, taglie e modelli restano come sono. Spariscono simboli e richiami come «vedi foto» o «spedizione gratis».
- Gli annunci già salvati con una descrizione sbagliata o con foto forse incomplete vengono riletti quando li prepari per Vinted.
- In Duo AI i valori di partenza diventano «fino a 20 foto» e maiuscole «Automatiche per Vinted». Se avevi quelli vecchi (10 foto, tutto minuscolo) l'aggiornamento li cambia una volta sola: puoi rimetterli dalle opzioni di Duo AI.

## 2.6.0

**Annunci con foto e prezzo nelle categorie del negozio, da scegliere e mandare al pilota automatico.**

- Aprendo una categoria in «Migrazione» vedi una tabella con foto, titolo, numero oggetto e prezzo.
- Puoi ordinare per prezzo o per titolo e cercare nel titolo o nel numero oggetto. L'elenco è a pagine da 100 annunci.
- Seleziona gli annunci uno a uno, tutta la pagina o tutti quelli dell'elenco.
- «Manda al pilota automatico» prepara i selezionati, li mette in coda e apre Duo AI con quella lista. Quelli già in coda vanno direttamente al pilota.
- «Escludi da Vinted», accanto al prezzo, toglie un annuncio da quelli da pubblicare. Resta escluso anche dopo gli aggiornamenti e anche il pilota lo salta.
- Gli esclusi stanno nella cartella «Esclusi da Vinted» e nella scheda «Esclusi» della categoria, da cui puoi ripristinarli.

## 2.5.1

**Categorie compatte e ripresa dei lotti Vinted.**

- Le categorie del negozio sono in righe compatte, con le sottocategorie indentate.
- «Pubblica su Vinted» avvia gli annunci pronti della coda esistente. Gli annunci da sistemare o verificare hanno un contatore dedicato.
- «Riprendi il lotto» conserva l’avanzamento. «Riprova i saltati e riprendi» reinserisce nello stesso lotto gli annunci recuperabili. I possibili doppioni e gli invii con esito incerto restano da verificare.

## 2.5.0

**Migrazione per categorie del negozio eBay e controllo dei venduti.**

- Apri una categoria personale del negozio e aggiorna gli elenchi eBay e Vinted. La vista «Da fare» esclude gli annunci già abbinati, pubblicati o in coda.
- «Venduti» mostra le coppie che richiedono un controllo e prende il posto di «Da cancellare». Gli aggiornamenti conservano anche gli annunci chiusi nell’archivio.
- «Vai avanti» salta la pausa tra due annunci soltanto su richiesta. Se Vinted segnala insieme ISBN e prezzo mancanti, Duo AI prova a riscrivere entrambi e verifica l’esito prima di riprovare l’invio.

## 2.4.4

**Pausa, ripresa e verifica delle pubblicazioni.**

- Metti in pausa e riprendi lo stesso lotto, con l'avanzamento conservato. Se un invio è in corso, Duo AI ne attende l'esito.
- Usa «Verifica pubblicati» per vedere lo storico e controllare gli articoli recenti del profilo Vinted. Duo AI applica il controllo prima di avviare o riprendere una pubblicazione.
- La conferma «Articolo caricato» vale come esito positivo. Un invio incerto resta da controllare.

## 2.4.3

**Quantità del lotto a scelta.**

- In «Quanti annunci» puoi digitare un numero intero anche superiore a 50. La stessa scelta è disponibile in CronoBridge e in «Prepara per Vinted».
- Rimosso il tetto giornaliero interno di Duo AI. Il pilota lavora fino alla quantità scelta e si ferma quando Vinted chiede di rallentare.

## 2.4.2

**Italiano per tutto il lotto di libri.**

- In «Categoria di destinazione Vinted e ISBN», il Pilota automatico salva la scelta «Imposta sempre Italiano per i libri». Quando è attiva, sostituisce anche una lingua già selezionata.
- Duo AI seleziona e verifica la voce Italiano nel menu scorrevole dei libri. La compilazione automatica del campo vuoto vale anche per i libri senza ISBN, con `0000000000000`.

## 2.4.1

**Lingua automatica per i libri quando Vinted la richiede.**

- Se il menu «Lingua» è vuoto, Duo AI seleziona Italiano. Una lingua già compilata resta selezionata.
- Per i libri senza ISBN il segnaposto è `0000000000000`. Anche le impostazioni salvate con dieci zeri usano il nuovo segnaposto.

## 2.4.0

**Titoli Vinted formattati prima dell’invio.**

- Duo AI ripulisce i titoli da simboli ripetuti, spazi anomali e codici interni in coda, rispettando la lunghezza del modulo.
- Dopo un rifiuto esplicito sul formato, prova una volta il titolo semplificato. Un rifiuto di formato non ferma il resto del lotto.
- Un ISBN-10 valido può essere riprovato nel formato ISBN-13 della stessa edizione. Il pilota segnala un segnaposto o un ISBN forzato rifiutato senza sostituirlo con un codice di un altro libro.

## 2.3.9

**Selezioni persistenti, aggiornamento da Vinted e ISBN forzato.**

- «Aggiorna annunci» nella sezione Vinted avvia l’aggiornamento dell’archivio.
- «Prepara per Vinted» è disponibile da Tutti, Doppi e Solo eBay. Le selezioni si conservano tra schede, pagine e riaperture. Solo gli annunci eBay idonei si possono selezionare per Vinted.
- L’opzione «Usa sempre l’ISBN che ho scritto» usa il codice indicato direttamente nel modulo. Quando è disattivata, il codice resta di riserva.

## 2.3.8

**Descrizione personalizzata per il lotto e categorie Vinted per i libri.**

- In «Descrizione e foto» scegli se usare il testo dell’annuncio, aggiungere un testo in fondo o sostituire la descrizione per tutto il giro. La sostituzione conserva maiuscole e a capo. L’ISBN resta legato all’articolo.
- Se attivi la scelta automatica delle categorie, un libro o una pubblicazione senza sottocategoria disponibile può ripiegare su «Libri e media › Libri › Narrativa». Le esclusioni tengono conto del ramo Vinted: un libro sullo sport non è attrezzatura sportiva.
- Le descrizioni importate per Vinted vengono ripulite dai riferimenti a eBay. Le descrizioni originali restano salvate.

## 2.3.7

**Duo AI parte usando l’archivio Vinted già salvato.**

- «Prova», «Salva bozze» e «Pubblica» aprono il modulo senza avviare una lettura del guardaroba. La preparazione dei lotti per categoria eBay e l’avvio da CronoBridge usano lo stesso archivio.
- Il filtro dei duplicati usa i dati salvati, i titoli noti e la coda. Il guardaroba si aggiorna con il giro programmato o con «Aggiorna» dalla Home.
- Una sincronizzazione Vinted parziale conserva l’ultima lettura completa e non segna come mancanti gli annunci che non ha visto.

## 2.3.6

**Aggiornamenti giornalieri e lettura eBay in più schede.**

- L’archivio si aggiorna automaticamente ogni 24 ore per impostazione iniziale. DuoFind ricorda l’ultimo tentativo anche dopo il riavvio del browser. Da Impostazioni puoi scegliere un intervallo da 1 a 24 ore, oppure usare «Aggiorna» in qualsiasi momento.
- Anche il controllo di nuove versioni su GitHub avviene ogni 24 ore. Puoi usare «Controlla ora» per anticiparlo.
- La scansione di tutta una categoria e le verifiche di eBay usano fino a 30 schede in una finestra ridotta a icona. Le aperture sono distanziate e si fermano se il sito chiede di rallentare o mostra una verifica anti-robot. In Impostazioni puoi ridurre il numero di schede.
- Per l’avvio immediatamente dopo la preparazione di un lotto, Duo AI può riusare l’ultima lettura completa dello stesso guardaroba Vinted. La preparazione di un nuovo lotto verifica di nuovo il guardaroba.
- Duo AI pubblica un annuncio alla volta e rispetta il limite giornaliero impostato, fino a 50 annunci.

## 2.3.5

**Categoria eBay direttamente in Duo AI e controllo completo della scheda attivabile.**

- In alto nella stessa finestra del pilota: «Da quali annunci eBay partire», categoria, scansione del primo lotto o di tutta la categoria. La quantità limita sia la preparazione sia le pubblicazioni.
- Esempio: Libri e riviste, 50 annunci. Il programma legge prima Vinted, poi soltanto la categoria eBay scelta e avvia il pilota sulle chiavi di quel lotto. La coda mista rimane fuori. Può riusare i libri già in coda, ancora da pubblicare, senza riscriverli.
- «Tutta la categoria» può leggere anche 4.000 articoli e preparare soltanto il numero scelto, con il limite già previsto di 50 al giorno.
- La categoria di destinazione Vinted è distinta e nominata esplicitamente.
- Corretto il permesso debugger: Chrome non lo supporta tra optional_permissions. È dichiarato in permissions; Chrome può chiedere di accettarlo al caricamento dell’aggiornamento. L’interruttore rimane spento di default e abilita l’uso solo sulla scheda del pilota.
- Il segnaposto ISBN 0000000000 viene indicato come tale e non genera l’avviso di cifra di controllo errata.

## 2.3.4

**Moduli Vinted compatibili con INPUT e BUTTON, libri senza ISBN e lotti per categoria eBay.**

- Categoria, condizioni, marca e taglia funzionano anche quando Vinted usa campi INPUT in sola lettura. Le scelte cliccano la riga interattiva radio/checkbox. La lettura considera il valore del campo.
- Le ricerche aspettano i risultati nuovi e i dettagli della categoria, anche su risposte lente.
- Per i libri si usa l’ISBN dell’annuncio; se manca si inserisce il segnaposto 0000000000. Il segnaposto non è considerato un ISBN reale. Dopo l’ISBN si ricontrollano i testi per evitare sostituzioni del catalogo Vinted.
- «Prepara da eBay per categoria»: libri e riviste, abbigliamento, porcellana/ceramica, tutte le categorie o ID eBay personalizzato. Quantità da 1 a 50.
- Prima si legge tutto il profilo Vinted. Se la lettura è incompleta il lotto non viene preparato. Poi eBay viene letto una pagina alla volta finché si raggiunge la quantità richiesta di annunci nuovi.
- Esclusi duplicati certi e possibili, titoli identici normalizzati, annunci chiusi e articoli già in coda, saltati o pubblicati. Gli stessi filtri valgono per la selezione manuale. I lotti parziali non dichiarano mancanti gli altri annunci eBay.
- Il pilota ricontrolla Vinted prima di partire, anche da CronoBridge. Avviato da un lotto, lavora solo le chiavi di quel lotto e si ferma al limite scelto.
- Nessun nuovo permesso del browser. Conservati gli arresti per accesso mancante, verifiche anti-robot ed esito di pubblicazione incerto.

## 2.3.3

**Duo AI salta molto meno annunci.**

- **Controllo completo della scheda, con il tuo consenso.** Nelle impostazioni di Duo AI, nel nuovo gruppo «Controllo della scheda», c'è l'interruttore «Controllo completo della scheda di Vinted». Quando lo accendi Chrome ti chiede il permesso, una volta sola. Da quel momento Duo AI clicca sui menu di Vinted (categoria, condizioni, marca, taglia, colore, pacco) come un clic vero del mouse, e tiene la scheda attiva anche se stai usando un'altra scheda o finestra: Chrome non la rallenta più. Mentre lavora, in cima alla scheda compare l'avviso «DuoFind ha avviato il debug di questo browser»: è normale. Se premi «Annulla» Duo AI non si ferma, continua nel modo di prima. Lavora solo sulla scheda che apre lui e non aggira mai le verifiche anti-robot: davanti a quelle si ferma come sempre.
- **Prima di saltare un annuncio lo riprova.** Se un annuncio non si compila (un menu che non si apre, la pagina lenta, una categoria che non entra) Duo AI riapre il modulo pulito e lo rifà da capo, fino a 3 volte (si cambia in «Tentativi per annuncio»: 1, 2, 3 o 5). Nel riquadro su Vinted vedi «Riprovo … (tentativo 2 di 3)». Se alla fine lo salta, il motivo dice «dopo 3 tentativi». I nuovi tentativi non contano fra i «tre annunci di fila non riusciti».
- I dati che mancano nell'annuncio (per esempio la taglia di un vestito o una condizione sconosciuta) non si riprovano: riprovando non arriverebbero.
## 2.3.2

**I libri prendono la categoria da soli, il pilota non resta più fermo, e le note di rilascio sono dentro DuoFind.**

- **Libri riconosciuti anche senza la parola «libro».** Titoli come «La notte di Lisbona – 1^ ed. 1965 Mondadori» o «I misteri della jungla nera di Emilio Salgari Malipiero 1971» prima restavano senza categoria. Ora Duo AI riconosce un libro dall'editore (Mondadori, Salani, Sonzogno, Edizioni Paoline, Malipiero, Einaudi, Rizzoli…), dall'edizione («1^ ed.», «prima edizione»), dalla rilegatura («paperback», «brossura») o dall'ISBN, e lo mette in Libri › Narrativa (Saggistica o Ragazzi quando il titolo lo dice). Riviste, fumetti, DVD e dischi no. Vale anche con «Funzionamento legacy» e con «Salta l'annuncio» acceso, e «Categorie da saltare › Libri» li salta.
- **Il pilota non resta più fermo su un annuncio.** Se la pagina di Vinted smette di rispondere mentre compila (un menu che non si apre, foto che non arrivano), dopo 3 minuti salta quell'annuncio, dice perché e passa al prossimo. Dopo tre di fila si ferma, come sempre.
- **«Prova» o «Pubblica» si capisce subito.** Il tasto di avvio dice cosa farà: «Avvia la prova (non pubblica)», «Avvia: salva bozze» o «Avvia e pubblica». Durante la prova il riquadro su Vinted lo ricorda, e alla fine dice «Prova finita: non ho pubblicato niente». Su un computer nuovo Duo AI parte sempre da «Prova»: per pubblicare scegli «Pubblica».
- **Nuova pagina «Note di rilascio».** In Impostazioni › Informazioni c'è il tasto «Note di rilascio»: apre una pagina con tutte le versioni dalla 2.0 in poi, con le novità di ognuna e il giorno e l'ora in cui è stata pubblicata. La versione che stai usando è segnata con «Installata». Nell'interfaccia 2.0 la trovi anche come scheda accanto a «Impostazioni», e con la ricerca (Ctrl+K).
- Le note sono dentro DuoFind e si leggono anche senza internet. Se GitHub è raggiungibile, la pagina aggiunge da sola le versioni uscite dopo e l'ora esatta di pubblicazione.
## 2.3.1

**Le categorie entrano di nuovo**, e c'è il tasto «Funzionamento legacy».

- **Categorie di riserva.** Con la 2.3.0, se Vinted scriveva la categoria del vocabolario anche solo un po' diversa, la categoria non entrava e l'annuncio si fermava. Ora Duo AI prova una dopo l'altra: la categoria del vocabolario, poi quella delle regole di CronoBridge, poi la cerca nel catalogo di Vinted con le parole del titolo. Se il menu di Vinted non risponde al primo colpo, riprova (fino a tre volte).
- **Ricerca più tollerante.** Se Vinted chiama la voce in un modo leggermente diverso (per esempio «Controller e gamepad» invece di «Controller»), Duo AI la trova lo stesso, ma solo nello stesso reparto. Con due voci alla pari non sceglie a caso.
- **Funzionamento legacy.** Nelle impostazioni di Duo AI, in «Categoria e libri», c'è un nuovo interruttore: la categoria si sceglie come prima della 2.3 (regole di CronoBridge e consigli di Vinted), senza il vocabolario. Anche così valgono le categorie di riserva.
- La categoria scelta da te («Categoria per tutti» o quella universale di CronoBridge) non si cambia mai: se Vinted non la trova, l'annuncio si salta come prima.

## 2.3.0

**Duo AI conosce tutte le categorie di Vinted** e puoi dirgli quali saltare.

- **Vocabolario delle categorie.** Duo AI ha tutto il catalogo di Vinted (2442 categorie) e un vocabolario di circa 45.000 parole: abbigliamento, casa, elettronica, libri e media, collezionismo, strumenti musicali, sport, giocattoli e prima infanzia. Dal titolo capisce la categoria esatta: «Barbie anni 90» → Bambole, «Trapano avvitatore Bosch» → Trapani avvitatori, «Passeggino Bugaboo Fox» → Passeggini e carrozzine.
- **Niente falsi amici.** Conta il senso, non la singola parola: «Controller colore militare» resta un controller, non un cimelio di guerra; «Lego Star Wars» sono costruzioni, non un videogioco.
- **Solo se è sicuro.** Se le parole portano a più categorie, o se in un vestito non è scritto se è da donna o da uomo, Duo AI non tira a indovinare: fa come prima (cerca nel catalogo di Vinted o salta, come hai impostato).
- **Categorie da saltare.** Nelle impostazioni di Duo AI, nel nuovo gruppo «Categorie da saltare», spunti quelle che non vuoi pubblicare (profumi, libri, giocattoli, elettronica…): quegli annunci si saltano da soli. L'anteprima in CronoBridge mostra quali salterà e perché.

## 2.2.0

**Duo AI**: il pilota automatico ha un nome, molte più impostazioni ed è anche dentro CronoBridge.

- **Apri CronoBridge.** Nel riquadro di DuoFind (l'icona in alto in Chrome), accanto ad «Apri DuoFind», c'è «Apri CronoBridge»: la coda di pubblicazione classica, dove puoi fare le solite cose. In fondo c'è la nuova sezione **Duo AI · Pubblica in automatico**, con le stesse modalità di DuoFind («Prova» non pubblica nulla). Mentre Duo AI lavora, il riquadro di DuoFind mostra a che punto è e il tasto «Ferma».
- **Impostazioni nuove**, le stesse in DuoFind e in CronoBridge (cambiandole in un posto cambiano anche nell'altro):
  - **Categoria per tutti**: per esempio «Narrativa» se stai pubblicando solo libri. Duo AI la mette a tutti e non ne indovina altre: è più veloce e non sbaglia. Se Vinted non la trova, l'annuncio si salta. Se la lasci vuota vale la «Categoria universale» di CronoBridge, se l'hai impostata.
  - **ISBN di riserva** per i libri che non ne hanno uno. Prima Duo AI cerca quello scritto nel titolo o nella descrizione («ISBN 978-88-…»), controllando la cifra di controllo. Attenzione: Vinted riempie da solo autore e titolo del libro in base all'ISBN, e non si possono cambiare. Con quello di riserva, l'annuncio mostra autore e titolo di quel libro.
  - **Se la categoria non è sicura**: Duo AI la cerca nel catalogo di Vinted (come nella 2.1.4), oppure salta l'annuncio.
  - **Condizione per tutti** (per esempio tutti «Ottime») e, a parte, quella da usare quando eBay non la dice. **Profumi sempre «Nuovo con cartellino»** resta, e si può spegnere.
  - **Marca per tutti** e «Cerca la marca nel titolo» (si può spegnere).
  - **Prezzo**: come in coda (Originale o Adattato di CronoBridge), quello di eBay, oppure quello di eBay più o meno una percentuale con l'arrotondamento che vuoi (a 0,50 €, all'euro, a 5 €). **Prezzo minimo**: sotto, l'annuncio si salta.
  - **Maiuscole**: come CronoBridge (tutto minuscolo tranne la prima lettera) oppure come sono scritte, così «Il nome della rosa di Umberto Eco» resta così. I testi scritti TUTTI IN MAIUSCOLO si sistemano comunque.
  - **Testo in fondo a ogni descrizione** (spedizione, saluti, «guarda gli altri miei annunci»). Se la descrizione è troppo lunga per Vinted si accorcia lei, mai il tuo testo.
  - **Foto**: quante caricarne (fino a 5, 10 o 20) e quante almeno averne per pubblicare.
  - **Al massimo al giorno**: 10, 20, 30 o 50 annunci.
  - **Quanti annunci per giro**: ora anche 50.
- **Anteprima in CronoBridge**: prima di partire vedi, annuncio per annuncio, categoria, condizione, prezzo e ISBN che userà Duo AI, e quali salterà e perché. Si aggiorna appena cambi un'impostazione.
- **Categorie con i nomi di oggi.** Quando apri il modulo «Vendi», Duo AI salva il catalogo di Vinted (al massimo una volta a settimana): la «Categoria per tutti» e la «Categoria universale» di CronoBridge lo usano, al posto della vecchia lista con nomi che Vinted non usa più («Intrattenimento > Libri…»).
- **Più sicuro anche partendo da CronoBridge**: gli annunci che DuoFind sa già su Vinted, o non più in vendita su eBay, non si pubblicano.
- **Mai il boost a pagamento.** Il modulo di Vinted ha «Vendi prima con un boost» (da 1,15 €): se fosse selezionato, Duo AI lo toglie prima di «Carica», e se non ci riesce non pubblica.
- **Calici da vino, bicchieri da birra, libri sul vino** non vengono più scambiati per alcolici e saltati.
- Corretto: una categoria che CronoBridge aveva solo indovinato (anche «Varie», che su Vinted non esiste) veniva presa per sicura.

## 2.1.4

Provata a lungo sul vero modulo di Vinted (18 annunci di prova, in «Prova», senza pubblicare).

- **Categoria scelta sempre.** Prima, se DuoFind non aveva una regola per l'oggetto, la categoria restava vuota e l'annuncio veniva saltato. Ora il pilota (e anche «Compila») cerca le parole del titolo nel catalogo di Vinted («posacenere» → Posacenere, «telefono fisso» → Telefoni fissi, «vaso» → Vasi) e, fra più voci, sceglie quella che c'entra di più con titolo e descrizione o che Vinted stesso consiglia guardando le foto.
- **Nuove categorie per oggetti d'epoca e da collezione**: quadri → Dipinti, stampe e riproduzioni → Poster e stampe, statuine e sculture → Sculture e statuette, riviste e fascicoli → Riviste, cartoline, francobolli, posacenere, tombola.
- **Alcolici** (grappa, brandy, liquori…): su Vinted non c'è una categoria e i suoi consigli sbagliano (la grappa finiva in «Profumi»), quindi il pilota li salta e te li lascia.
- **Marca dal titolo.** Se l'annuncio non ha la marca, il pilota la cerca nel titolo e la mette solo se Vinted la conosce con lo stesso nome (Royal Copenhagen, Richard Ginori, Capodimonte, Murano, LEGO, Sony…). Altrimenti «Annuncio senza brand».
- **Taglia**: la legge dal titolo («taglia L», «tg 42»). Per giochi e oggetti, dove Vinted la chiede lo stesso, mette «Taglia unica»; per vestiti e scarpe non la inventa mai.
- **Pacco scelto per nome** (Piccola/Media/Grande) e rimesso subito prima di «Carica». Per vasi, piatti e quadri Vinted offre solo pacchi a peso (5–30 kg): lì resta il suo consiglio, 5 kg.
- **Non resta più fermo su «Lasciare il sito?».** Se avevi cliccato nella scheda di Vinted, passando all'annuncio dopo Chrome chiedeva conferma e il pilota restava fermo lì. Ora, quando è il pilota a cambiare pagina, la richiesta non compare.

## 2.1.3

- **Pilota automatico: pausa da 10 secondi.** Fra un annuncio e l'altro ora si può scegliere 10, 20 o 30 secondi (prima il minimo era 45).
- **Profumi sempre «Nuovo con cartellino».** Quando la categoria è di profumi (scelta da DuoFind o proposta da Vinted), la condizione è sempre «Nuovo con cartellino», anche se eBay dice altro.
- **Prezzo riscritto prima di «Carica».** Vinted poteva perdere il prezzo mentre si compilavano gli altri campi («Il campo prezzo deve essere maggiore o uguale a 1.0») pur mostrandolo nel campo. Ora il pilota lo riscrive subito prima di caricare e, se Vinted lo rifiuta lo stesso, lo riscrive e riprova una volta.

## 2.1.2

- **Pilota automatico: foto.** Corretto l'errore che faceva risultare «0 foto inviate» (Vinted svuota il campo delle foto appena le riceve). Non dice più «Non compilati: foto» mentre le foto stanno ancora caricando: le ricontrolla finché il numero non smette di cambiare (fino a un minuto). Se Vinted ne scarta una, pubblica con le altre.
- **Categoria proposta da Vinted.** Quando CronoBridge non ha una categoria sicura, tiene quella che Vinted propone dal titolo e dalle foto.
- **Brand, condizioni, taglia, colori e pacco** si compilano dopo la categoria, solo se sono ancora vuoti. Poi il pilota rilegge tutto il modulo e, se manca qualcosa, ripassa fino a tre volte prima di saltare l'annuncio.
- Anche il tasto «Compila» aspetta tutte le foto.

## 2.1.1

- **Pilota automatico: non si ferma più dicendo che non hai fatto l'accesso** quando Vinted sta solo rinnovando la sessione.
- **Compila appena arriva sul modulo**, ogni annuncio, anche se poi manca qualcosa; pubblica solo quando è tutto a posto.
- Se eBay non dice la condizione, ora la scelta predefinita è «Buone» (si cambia nella finestra del pilota).
- «Pubblica a mano» compila da solo anche gli annunci già compilati una volta.

## 2.1.0

- **Pilota automatico** (Vinted › Pilota automatico): CronoBridge compila il modulo, controlla che sia tutto a posto, preme «Carica» e passa da solo all'annuncio successivo. Tre modi: **Prova** (non pubblica nulla), **Salva bozze**, **Pubblica**.
- Sceglie anche condizione, marca, taglia, colore e dimensione del pacco.
- Salta, dicendo perché, gli annunci senza foto, descrizione, prezzo, condizione o una categoria sicura. Non ripubblica quelli già su Vinted né quelli non più in vendita.
- Si ferma davanti a una verifica anti-robot, se non sei collegato a Vinted, se l'esito di una pubblicazione non è chiaro o dopo tre annunci di fila non riusciti. Al massimo 50 al giorno.
- **Modulo di Vinted aggiornato**: categoria, condizione, marca, taglia, colore e pacco si compilano di nuovo (anche con «Pubblica a mano»), e le categorie suggerite usano i nomi attuali di Vinted.
- **Inizia da «Prova»**: la compilazione è controllata sul modulo di Vinted, ma la pubblicazione automatica non è ancora stata verificata con un annuncio vero. La prima volta fai un solo annuncio.
- Attenzione: le regole di Vinted non permettono gli strumenti automatici; l'account può essere limitato.

## 2.0.3

- Aggiunto il pulsante con cestino «CANCELLA» nella sezione «Da cancellare» per avviare l'eliminazione di un annuncio Vinted.
- Ripristinato e reso esplicito il filtro: Tutti, Solo Vinted e Solo eBay; la scelta viene ricordata.
- Migliorati i messaggi diagnostici e la gestione delle finestre di conferma.
## 2.0.2

- **Da cancellare: scegli cosa vedere.** In cima alla pagina, «Mostra»: tutti e due gli elenchi, solo «Da cancellare su Vinted» (quelli che mancano su eBay) o solo «Da cancellare su eBay» (quelli che mancano su Vinted). Ogni scelta mostra quanti sono e resta salvata.

## 2.0.1

- **«Da cancellare» ora guarda cosa c'è adesso da una parte e non dall'altra**, invece di cercare i venduti. Prima l'elenco poteva restare vuoto anche quando non doveva.
- Due elenchi: **Da cancellare su Vinted** (in vendita su Vinted ma non su eBay) e **Da cancellare su eBay** (in vendita su eBay ma non su Vinted).
- In cima a ogni elenco ci sono gli annunci che c'erano anche dall'altra parte e lì sono spariti o venduti. Sotto ci sono quelli che dall'altra parte non ci sono mai stati.
- **Spunte per escludere**: gli annunci che vendi solo su Vinted (o solo su eBay) si spuntano uno per uno, o tutti insieme con «Seleziona tutti». Poi premi «Escludi, solo su Vinted»: non compaiono più. Li ritrovi in «Tenuti» e puoi rimetterli nell'elenco quando vuoi.
- **DuoFind ricorda gli annunci che ha visto nei tuoi profili.** Se a un aggiornamento un annuncio non c'è più, il suo stato passa da «Attivo» a **«Forse venduto»** (probabilmente venduto o mancante). Se poi la pagina dell'annuncio dice di più (venduto, rimosso, ancora in vendita), DuoFind lo aggiorna. Se non dice nulla, resta «Forse venduto».
- Gli annunci «Forse venduto» restano in memoria per 30 giorni, o finché il loro doppio è in vendita. In Annunci c'è il filtro «Online: forse venduti».
- Un annuncio eBay «Forse venduto» non viene proposto per Vinted.
- Impostazioni › Aggiornamenti: l'icona del messaggio d'errore ha di nuovo la sua misura.

## 2.0.0

- **Interfaccia tutta nuova.** A sinistra una barra scura con le sezioni principali: Home, Da fare, Annunci, Vinted, e in basso Importa e Impostazioni. Sulla finestra stretta la barra va in fondo allo schermo.
- **Home**: in cima «Da fare adesso», con una scheda per ogni cosa da sistemare e un tasto per farla: annunci da cancellare, coppie da controllare, annunci da pubblicare su Vinted, annunci solo su eBay da preparare. Sotto, i numeri dei tuoi annunci, l'ultimo aggiornamento e Vinted. Statistiche e grafici restano in «Statistiche e dettagli».
- **Da fare** raccoglie «Da cancellare» e «Da controllare» in due schede; il numero rosso sulla barra dice quante cose ci sono. **Annunci** raccoglie «Tutti», «Doppi», «Solo eBay» e «Solo Vinted».
- **In alto** ci sono la ricerca, lo stato dell'aggiornamento, «Aggiorna» e il menu **Strumenti**. I pulsanti che prima erano sparsi sono tutti lì, divisi in quattro gruppi con un'icona e una riga di spiegazione: annunci e doppi, Vinted e CronoBridge, dati e backup, DuoFind. Nessun pulsante è stato tolto.
- **Cerca (Ctrl+K)**: scrivi qualche lettera e trovi un annuncio (Invio apre la scheda), una sezione o un comando, per esempio «backup» o «esporta».
- **Selezione multipla**: quando selezioni degli annunci compare una barra con il numero dei selezionati e le azioni (Controlla, Elimina, Deseleziona).
- **Impostazioni** divise in schede (Aggiornamento automatico, Foto, Aspetto, Dati e backup, Aggiornamenti di DuoFind, Punteggio dei doppi, Informazioni). Dati e backup ha un riquadro per ogni azione.
- La prima volta una finestra spiega dove si trova ogni cosa.
- **UI Legacy**: se preferisci l'interfaccia di prima, vai in Impostazioni › Aspetto e accendi «UI Legacy». La trovi anche nel menu Strumenti. Torna tutto com'era nella 1.6, con il menu a sinistra e i pulsanti di sempre. I dati non cambiano e puoi tornare alla nuova quando vuoi. Se la pagina non si vedesse bene, aggiungi `?ui=legacy` all'indirizzo di DuoFind (`?ui=nuova` per tornare indietro).
- Spostamento di DuoFind: mentre aspetta che finisca la lettura dei profili, la finestra ha il tasto «Ferma il lavoro in corso». Il riquadro di avanzamento resta visibile anche sopra le finestre.
- Pagina Vinted: l'icona dell'armadio collegato ha di nuovo la sua misura (prima poteva comparire enorme in fondo alla pagina).

## 1.6.3

- **Sposta DuoFind in una cartella normale, con tutti i dati.** Se il browser non lascia aggiornare DuoFind («la cartella contiene file di sistema», succede quando lo installi trascinando lo zip nella pagina delle estensioni), vai in Impostazioni › Aggiornamenti › «Sposta DuoFind». Scegli per esempio Documenti: DuoFind ci crea la cartella DuoFind e ci copia se stesso e tutti i tuoi dati (annunci, foto e miniature, coppie, decisioni, profili, impostazioni; coda, armadio, archivio foto e impostazioni di CronoBridge).
- Poi carichi la cartella nuova come estensione e premi «Porta qui i miei dati». DuoFind controlla di aver portato tutto e ti dice come finire: disattivare il DuoFind vecchio (ti mostra il suo ID) e indicare la cartella nuova, da dove si aggiorna con un tasto.
- Nella copia di prima non si cancella niente: smette solo di leggere i profili da sola, così le due copie non si separano. La rimuovi tu quando hai visto che è tutto a posto.
- Prima di copiare (e di importare) DuoFind aspetta che finisca la lettura dei profili o il confronto in corso, così i dati non cambiano a metà.
- Lo zip contiene l'elenco dei suoi file con dimensione e impronta SHA-256 (`duofind-files.json`): serve a copiare DuoFind senza scaricarlo di nuovo.

## 1.6.2

- **«Da cancellare» ora guarda tutte e due le parti**: elenca gli oggetti venduti da una parte e ancora in vendita dall'altra, così non vendi due volte la stessa cosa.
  - «Da cancellare su Vinted»: venduti (o terminati, rimossi, esauriti) su eBay e ancora online su Vinted.
  - «Da cancellare su eBay»: venduti su Vinted e ancora in vendita su eBay.
- Gli annunci che hai solo su Vinted (o solo su eBay) non compaiono più: possono stare su una sola piattaforma per tua scelta. Contano solo gli annunci abbinati fra eBay e Vinted.
- «Da confermare»: abbinamento solo possibile, oppure annuncio sparito da Vinted senza risultare venduto.
- «Apri su eBay», «Ho cancellato» (DuoFind controlla che l'inserzione non ci sia più) e «Tieni» anche per gli annunci eBay. Gli annunci che avevi scelto di tenere restano tenuti.
- La Home, il menu, l'icona dell'estensione e il suo riquadro contano tutte e due le parti; tolto l'avviso rosso separato «chiusi su Vinted», ora compreso nella pagina.
- Aggiornamento: se il browser rifiuta la cartella scelta perché è dentro AppData (DuoFind installato trascinando lo zip nella pagina delle estensioni), DuoFind spiega cosa fare.

## 1.6.1

- **«Installa aggiornamento» fa tutto da solo, senza programmi esterni.** DuoFind scarica la versione nuova da GitHub, controlla dimensione, impronta SHA-256 e ogni file, la scrive nella sua cartella e si riavvia. I dati restano.
- La prima volta ti chiede di scegliere la cartella di DuoFind e il browser chiede il permesso di modificarla (scegli «Consenti sempre», se c'è). DuoFind controlla che sia proprio la cartella da cui è caricato.
- Prima di scrivere tiene nel browser una copia dei file che cambia (le ultime due) e, se qualcosa va storto, rimette quelli di prima.
- Tolti dal pacchetto «Attiva aggiornamenti con un tasto.cmd», «Aggiorna DuoFind.cmd» e il programma di aggiornamento; DuoFind non chiede più il permesso «nativeMessaging». Se li avevi nella cartella, li cancella al primo aggiornamento. Se avevi attivato il vecchio aggiornamento, la cartella `%LOCALAPPDATA%\DuoFind\updater` non serve più e puoi cancellarla.
- Per passare da una versione precedente alla 1.6.1 serve l'ultima volta il metodo a mano: estrai lo zip nella stessa cartella e premi «Riavvia».

## 1.6.0

- **Da cancellare su Vinted**: nuova voce subito sotto Home, con un riquadro rosso in cima alla Home, il numero sull'icona dell'estensione e nel suo riquadro. Elenca gli annunci ancora online su Vinted che su eBay non sono più in vendita (venduti, terminati, rimossi, esauriti) o che su eBay non ci sono mai stati.
- Prima di segnarli DuoFind guarda lo stato dell'annuncio eBay: conta solo se è verificato come chiuso. Se l'ultima verifica eBay ha più di 24 ore, l'annuncio resta fuori finché non premi «Verifica eBay ora».
- Ogni annuncio è «Da cancellare» (sicuro) oppure «Da confermare», con il motivo: per esempio l'elenco eBay non letto per intero di recente o l'annuncio non ancora confrontato. Quelli con un annuncio eBay simile sono in «Forse sono su eBay».
- Per ogni annuncio: «Apri su Vinted», «Ho cancellato» (DuoFind controlla che su Vinted non ci sia più) e «Tieni» (resta su Vinted e non compare più). Puoi anche collegarlo a mano a un annuncio eBay ed esportare l'elenco in CSV.
- La cancellazione su Vinted la fai tu: DuoFind non tocca il tuo account.
- L'avviso «venduti da una parte» della Home ora riguarda solo gli annunci chiusi su Vinted e ancora in vendita su eBay. Il caso opposto è nella nuova pagina.

## 1.5.1

Versione di prova dell'aggiornamento con un tasto, con tre ritocchi:

- Dopo un aggiornamento la Home mostra «DuoFind aggiornato alla versione …» con il pulsante «Novità», finché non chiudi l'avviso.
- Impostazioni › Informazioni: versione installata e link al codice e alle versioni su GitHub.
- Il tasto che installa la versione nuova ora si chiama «Installa aggiornamento» (nella Home: «Installa <versione>»), per non confonderlo con «Aggiorna ora», che rilegge i tuoi annunci.

## 1.5.0

- **Aggiornamento con un tasto**: dopo averlo attivato una volta («Attiva aggiornamenti con un tasto.cmd»), «Aggiorna ora» scarica la versione nuova da GitHub, la installa nella stessa cartella e riavvia DuoFind da solo. I dati restano.
- Controllo dell'impronta SHA-256 del pacchetto scaricato, quando GitHub la pubblica.
- Dopo l'aggiornamento DuoFind si riapre e dice a quale versione è arrivato.

## 1.4.0

- Controllo delle nuove versioni sulle release di GitHub (Impostazioni > Aggiornamenti) e avviso nella Home.
- «Aggiorna DuoFind.cmd»: aggiorna nella stessa cartella, con copia di sicurezza dei file precedenti; poi «Riavvia».
- Armadio di CronoBridge collegato a DuoFind: gli annunci Vinted di DuoFind entrano nell'armadio, gli annunci letti nell'armadio entrano in DuoFind, gli annunci pubblicati con CronoBridge diventano coppie confermate.

## 1.3.0

- CronoBridge dentro DuoFind: pacchetto per Vinted dagli annunci che hai solo su eBay.
- Aggiornamento in background anche con DuoFind chiuso e confronto automatico quando cambiano i dati.
- Interfaccia più semplice.
