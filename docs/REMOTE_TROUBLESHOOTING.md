# DuoFind Remote: se qualcosa non va

## Sul sito

| Cosa vedi | Perché e cosa fare |
|---|---|
| «Il database va aggiornato» quando aggiorni DuoFind dal telefono | Riesegui tutto `setup.sql` nell'SQL Editor: aggiunge i comandi nuovi, i dati restano. |
| Aggiornamento: «Serve un permesso dal computer» | Sul computer: Impostazioni, DuoFind Remote, «Dai il permesso», poi «Consenti a ogni visita». Se il browser propone solo «Consenti», accetta, chiudi tutte le schede di DuoFind, riaprilo e ripeti. |
| «Nel progetto mancano le tabelle di DuoFind» | `setup.sql` non è stato eseguito, o si è fermato a metà. Rieseguilo tutto nell'SQL Editor. |
| «Supabase non raggiungibile» | Rete assente, oppure progetto in pausa: il piano gratuito ferma i progetti inattivi. Riattivalo dal sito di Supabase. |
| «Accesso scaduto: entra di nuovo» | La sessione è scaduta o è stata chiusa da un altro dispositivo. |
| L'email di conferma o di recupero apre una pagina sbagliata | Metti l'indirizzo del sito in *Authentication › URL Configuration*. |
| «Tempo reale: non attivo» in Impostazioni | Il sito controlla ogni 15 secondi: funziona, è solo meno immediato. Se dura, ricarica e verifica che `setup.sql` sia stato eseguito. |
| Il computer resta **Offline** | Vedi sotto. |
| Striscia gialla «potrebbero essere cambiati» | Il telefono non riceve dati nuovi. L'ora indicata è quella dell'ultimo dato vero. |
| Un comando resta «Inviato» | Il computer non l'ha ancora ricevuto. Se non risponde entro la scadenza il comando muore e non viene eseguito in ritardo. |

## Il computer risulta offline

1. È acceso e non sospeso? È la causa più comune.
2. Chrome è aperto? Con Chrome chiuso DuoFind non gira.
3. In DuoFind, **Impostazioni › DuoFind Remote**: guarda lo stato e l'errore, poi premi **Aggiorna**.
4. «Questo computer è stato scollegato dal sito»: serve un codice nuovo.
5. Hai spostato la cartella di DuoFind o reinstallato l'estensione? Ricollega il computer.

**Offline non vuol dire fermo.** Se manca solo la connessione a Supabase, il lotto in corso continua e gli eventi vengono mandati appena torna la rete.

## Le code

- **Non parte**: l'operazione prima è in pausa o richiede un intervento (tiene il posto), l'orario non è arrivato, l'avvio è «manuale», oppure con più computer collegati manca la rete: in quel caso il computer aspetta, per non pubblicare due volte lo stesso annuncio.
- **«0 pubblicati, N saltati»**: quegli annunci risultano già su Vinted, già pubblicati o venduti.
- **«Nessun annuncio in archivio con queste scelte»**: allarga i filtri, oppure lancia prima *Aggiorna l'archivio*.
- **«Da verificare»**: DuoFind ha premuto «Carica» ma non ha visto la conferma. Usa **Cercalo su Vinted**. **Non c'è: pubblicalo** solo se hai guardato di persona.
- **«Va risolto davanti al computer»**: verifica anti-robot, accesso scaduto o limiti del portale. DuoFind non prova ad aggirarli. Risolvi e premi **Riprendi**.
- **Il computer non tornerà più**: apri l'operazione e usa **Chiudi senza computer**. L'annuncio lasciato a metà resta «da verificare».

## Letture dei profili

- **Non vedo la lettura in corso**: serve DuoFind 2.7.2 o successivo sul computer.
- **«eBay non concede altre pagine per ora»**: DuoFind tiene quello che ha letto e riprende da solo all'ora indicata, da quel punto. Per non aspettare, sul computer carica in *Importa* il rapporto delle inserzioni attive di Seller Hub.
- **«Interrotta, la scheda di DuoFind è stata chiusa»**: la *Sincronizzazione completa* lavora nella scheda aperta. Rilanciala dal computer: riparte da dove era.

## Schermate

Sono spente di partenza: si accendono solo dal computer, in **Impostazioni › DuoFind Remote**. Mostrano la sola scheda di Vinted usata da Duo AI. Durante la cattura Chrome può mostrare l'avviso «DuoFind sta eseguendo il debug»: è normale. Se la scheda non è aperta non c'è niente da fotografare.

## Notifiche push

- «Manca la chiave VAPID»: il passo 9 della [guida](REMOTE_SETUP.md) non è completo.
- iPhone: solo dal sito aggiunto alla schermata Home, e dopo aver toccato **Attiva su questo dispositivo**.
- Non arrivano: in Supabase guarda *Edge Functions › push › Logs*. `401`: `PUSH_TOKEN` diverso da quello dato a `configure_push`. `500`: mancano le chiavi VAPID.
- Per spegnerle dal progetto: `delete from private.config where key in ('push_url', 'push_token');`

## «Computer offline» arriva solo quando apro il sito

L'avviso automatico usa `pg_cron`. Abilitalo in *Database › Extensions* e riesegui `setup.sql`.

## Consumi

Un computer acceso manda un segnale ogni 30 secondi (regolabile: 15, 30 o 60) e scrive il resto solo quando cambia qualcosa. Se ti avvicini ai limiti del piano gratuito: segnale a 60 secondi, storico a 7 giorni, schermate spente. I consumi sono in *Usage* su Supabase.
