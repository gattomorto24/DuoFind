# DuoFind Remote: come è fatto

```mermaid
flowchart LR
  subgraph PC["Computer di casa · Chrome"]
    UI["DuoFind<br/>(archivio, due interfacce)"] --- BG["background.js"]
    BG --- AP["Duo AI<br/>autopilot-service.js"]
    AG["agent.js"] --- EN["engine.js<br/>adattatore"] --- BG
  end
  subgraph SB["Il tuo progetto Supabase"]
    RPC["Funzioni SQL"] --- DB[("Postgres + RLS")]
    DB --- RT["Realtime"]
    ST["Storage privato"]
    PF["Funzione push<br/>(facoltativa)"]
  end
  WEB["remote-web<br/>sito statico / PWA"]
  AG -- "HTTPS, solo in uscita" --> RPC
  RT -. "segnale «sveglia», senza dati" .-> AG
  WEB -- "accesso + RLS" --> RPC
  RT -- "novità" --> WEB
  DB -.-> PF -.-> WEB
```

## I tre pezzi

| Pezzo | Dove | Cosa fa |
|---|---|---|
| **Core** | `app/`, `cronobridge/`, `extension/background.js` | Il DuoFind di sempre. Non sa niente di Supabase. |
| **Agente** | [`extension/remote/`](../extension/remote) | `agent.js` coda, comandi, sincronizzazione · `engine.js` traduce verso le funzioni che i pulsanti di DuoFind già usano · `client.js` rete · `jobs.js` stato di un lotto · `problems.js` spiega gli errori · `catalog.js` elenco annunci per il sito |
| **Sito** | [`remote-web/`](../remote-web) | HTML, CSS e moduli JS senza compilazione. `backend.js` parla con Supabase, `demo.js` lo sostituisce solo con `?demo`. |

**Il motore non è duplicato.** Un lotto remoto si prepara con `prepareVintedBatch` e parte con `autopilot-service.start`, le stesse funzioni del pulsante di Duo AI. L'agente guarda lo stato che Duo AI già salva e lo racconta. Con Remote spento l'agente non apre connessioni.

L'agente sta in `extension/remote/`, e non in una cartella `remote-agent/` alla radice, perché il pacchetto dell'estensione contiene solo `app/`, `extension/` e `cronobridge/`. `remote-web/`, `supabase/`, `docs/` e `tests/` restano fuori dal pacchetto e dall'aggiornamento automatico.

## Sincronizzazione

Un'unica chiamata, `agent_sync`, porta su stato, operazioni, annunci cambiati ed eventi, e riporta giù comandi e code. Parte:

- a ogni segnale di presenza (15, 30 o 60 secondi);
- quando cambia qualcosa, raggruppando i cambi ravvicinati;
- quando arriva la «sveglia» in tempo reale: un messaggio vuoto su un canale con nome casuale. Se il canale manca, resta il segnale di presenza.

Ogni riga ha un numero di revisione: si manda solo ciò che è cambiato e una risposta persa si ripete senza effetti doppi. Se la rete manca: attese crescenti con un po' di caso, eventi in un buffer locale limitato, invio al ritorno. Un allarme di Chrome risveglia l'agente se il service worker si addormenta.

**Stati.** Il sito distingue *il computer risponde?* (ultimo segnale), *cosa fa la sessione* (`idle`, `processing`, `paused`, `waiting`, `attention`, `error`) e *il motore si muove?* (`idle`, `running`, `stalled`, `blocked`). Oltre due segnali mancati: «Riconnessione»; oltre quattro: «Offline», e il lavoro in corso viene mostrato sbiadito come ultima situazione ricevuta. La fase è quella che Duo AI scrive davvero; se non c'è resta «In lavorazione». La stima del tempo compare dopo tre annunci misurati.

## Code

Stati di un'operazione: `queued → preparing → running ⇄ paused / attention → completed | failed | cancelled`.

1. Il sito crea l'operazione con `create_job`. L'identificativo lo genera il sito, quindi un doppio tocco o una risposta persa danno una sola operazione.
2. Il computer la riceve, la salva in `chrome.storage.local` e conferma (`delivered_at`).
3. Quando è libero la prende con `agent_claim_job`: una sola transazione con blocco della riga e una scadenza (lease) che si rinnova a ogni sincronizzazione. Due computer non possono prendere la stessa operazione.
4. Prepara gli annunci e li **prenota** con `agent_reserve`: un annuncio è di un solo computer e, una volta pubblicato, resta nel registro `publications` anche se cancelli lo storico.
5. Finito il lotto, parte il successivo per priorità, poi posizione.

Un'operazione in pausa o che richiede un intervento tiene il posto: quella dopo non la scavalca. Senza rete, il computer avvia da solo solo le operazioni già consegnate e assegnate a lui; se all'account sono collegati più computer aspetta la rete prima di pubblicare.

**Riavvio.** La coda riparte dallo storage locale. I lotti chiesti dal sito riprendono da soli, al massimo tre volte; si può spegnere.

**Esito incerto.** Se «Carica» è stato premuto ma manca la conferma, l'annuncio diventa `attention`. Un nuovo tentativo cerca prima l'annuncio nel profilo Vinted: se c'è lo segna pubblicato, se non c'è serve la conferma esplicita `confirmed_absent`.

## Comandi

`START_JOB`, `PAUSE_JOB`, `RESUME_JOB`, `CANCEL_JOB`, `SKIP_ITEM`, `RETRY_ITEM`, `RETRY_FAILED_ITEMS`, `UPDATE_ITEM`, `REQUEST_STATUS`, `REQUEST_SCREENSHOT`, `REFRESH_CATALOG`, `CHECK_UPDATE`, `INSTALL_UPDATE` (dalla 2.7.1). La creazione e il riordino delle code passano da funzioni dedicate (`create_job`, `update_job`, `reorder_jobs`), con gli stessi controlli.

`pending → acknowledged → executing → completed | failed`, oppure `expired` e `cancelled`.

- È un elenco chiuso, controllato dal database e di nuovo dal computer. Non esiste un comando che esegua codice mandato dal sito, apra indirizzi o lanci programmi. `INSTALL_UPDATE` installa solo la release ufficiale (vedi sotto).
- Il contenuto è validato campo per campo; i campi in più sono rifiutati.
- Ogni comando ha un identificativo unico, un destinatario, una scadenza. Il computer ricorda quelli già eseguiti: ripeterli non ha effetto.
- `PAUSE_JOB` finisce l'annuncio in corso, poi si ferma: il sito mostra «in pausa» solo quando il motore lo è davvero.

## Sicurezza

| Rischio | Protezione |
|---|---|
| Un utente legge i dati di un altro | RLS su ogni tabella (`owner_id = auth.uid()`), solo lettura; ogni modifica passa da funzioni che ricontrollano il proprietario. |
| Qualcuno si finge il computer | Segreto casuale di 256 bit creato sul computer. Nel database c'è solo l'impronta. L'identificativo del dispositivo non autentica niente. |
| Codice di abbinamento rubato | Vale dieci minuti e una volta, con limite ai tentativi. |
| Chiave pubblica nota a tutti | Prevista: senza accesso o segreto non dà nessun dato. Le chiavi segrete sono rifiutate da sito ed estensione. |
| Computer perso o venduto | Revoca immediata dal sito; il segreto smette di valere. |
| Titoli ostili (XSS) | Ogni valore è protetto prima di entrare nella pagina; la CSP vieta script e stili estranei. |
| Schermate | Spente di partenza. Solo la scheda di Vinted, archivio privato, collegamento firmato di due minuti. Alla scadenza le cancella il sito, la prima volta che lo apri. |
| Abusi | Limiti per minuto, dimensioni massime, registro degli accessi e dei comandi. |

**Non lasciano mai il computer**: password, cookie e sessioni di eBay e Vinted, descrizioni e foto originali. Al sito arrivano titoli, prezzi, categorie, stato, e l'indirizzo pubblico della miniatura eBay.

La cache del service worker contiene solo i file del sito. Il token di accesso è nel `localStorage` del sito, come fa la libreria di Supabase: per questo la CSP non ammette script esterni.

## Costi

Niente interrogazioni continue: il computer scrive a ogni segnale una sola riga se non è cambiato niente. Lo storico si cancella dopo 30 giorni (7–365), le schermate dopo un giorno (alla prima apertura del sito). L'elenco annunci è limitato a 5000 righe e se ne inviano solo le differenze.

## Limiti noti

- Chrome deve restare aperto e il computer sveglio.
- La sorgente è eBay e la destinazione Vinted, perché è ciò che sa fare Duo AI.
- «Pausa» e «Annulla» agiscono fra un annuncio e l'altro.
- Verifiche anti-robot e accessi scaduti si risolvono solo davanti al computer.

## Prove

```powershell
npm --prefix tests/remote install
```

```powershell
npm --prefix tests/remote test
```

- `test`: migrazioni e permessi su un PostgreSQL vero (PGlite), 27 scenari con agente e motore veri e una pagina di Vinted simulata, push contro l'esempio della RFC 8291.
- `run e2e`: l'estensione vera in un Chrome separato, con la rete chiusa tranne `localhost`.
- `run dev -- --pc`: il sito con un Supabase locale e un computer finto che lavora, su `http://localhost:8787`.
- `run setup-sql`: rigenera `supabase/setup.sql` dopo aver aggiunto una migrazione. Le migrazioni già pubblicate non si modificano: se ne aggiunge una nuova.

Le parti del browser sono in `tests/unit/remote.test.js`, eseguito da `tools\run-tests.ps1`.

## Aggiornare DuoFind da lontano

`INSTALL_UPDATE` non porta dati: né indirizzo né versione. Il computer installa solo l'ultima release del repository che usa già, e solo se l'impronta SHA-256 pubblicata da GitHub corrisponde.

1. L'agente aspetta che non ci sia un lotto al lavoro. Un lotto in pausa o fermo non blocca. Intanto non comincia altre operazioni.
2. Il documento nascosto (`app/js/services/remote-update.js`) scarica e scrive i file con le stesse funzioni del tasto «Installa aggiornamento». Non chiede mai permessi: se manca quello per la cartella, l'esito lo dice.
3. L'agente racconta che sta per riavviarsi, poi riavvia DuoFind. Al ritorno confronta la versione e chiude l'aggiornamento.

Versione disponibile, permesso e avanzamento viaggiano in `devices.capabilities.update`. Il comando si spegne dal computer (Impostazioni, DuoFind Remote).

## Letture dell'archivio

Chi legge (documento nascosto o scheda di DuoFind) manda al service worker `readingProgress` e `readingEnd` (`app/js/services/reading-report.js`). `extension/remote/reading.js` tiene l'ultima situazione in `chrome.storage.session` e la scarta se la pagina che la raccontava è stata chiusa. L'agente la mette in `sessions.activity.reading`: `now` è la lettura in corso (o `null`), il resto è l'ultima lettura e l'ora della prossima. Escono solo nomi pubblici dei profili, numeri e frasi di stato. È una vista: non ci sono comandi nuovi né modifiche al database.
