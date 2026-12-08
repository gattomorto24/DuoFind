# Novità

Ogni versione ha una sezione `## <versione>`: `tools/publish-release.ps1` la usa come testo della release su GitHub (lo stesso che DuoFind mostra in «Novità»).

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
