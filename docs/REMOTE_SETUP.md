# DuoFind Remote: prima configurazione

DuoFind Remote ti fa seguire e comandare DuoFind dal telefono mentre il computer di casa lavora. È facoltativo: senza, DuoFind funziona come sempre.

Servono circa 20 minuti e tre cose: un progetto Supabase (basta il piano gratuito), un posto dove pubblicare il sito e il computer con DuoFind. Nessuna porta del router da aprire e nessun server.

> **Vuoi solo guardare?** Apri il sito con `?demo` in fondo all'indirizzo: computer e annunci sono inventati e una striscia viola lo ricorda sempre.

## 1. Crea il progetto Supabase

1. Entra su [supabase.com](https://supabase.com), premi **New project**, scegli un nome e una regione europea. La password del database non serve a DuoFind: conservala.
2. Quando il progetto è pronto premi **Connect** e copia:
   - il **Project URL**, per esempio `https://abcd.supabase.co`;
   - la **Publishable key**, che inizia con `sb_publishable_` (va bene anche la vecchia chiave `anon`).

**Mai la chiave segreta** (`sb_secret_…` o `service_role`): scavalca ogni protezione. Il sito e DuoFind la rifiutano.

## 2. Crea le tabelle

1. In Supabase apri **SQL Editor**, poi **New query**.
2. Copia tutto il contenuto di [`supabase/setup.sql`](../supabase/setup.sql), incollalo e premi **Run**.

Supabase avvisa di «destructive operations» e di tabelle senza RLS: scegli **Run without RLS**. Il file attiva da sé la protezione su ogni tabella, ma in un modo che l'avviso non riconosce; i `drop` riguardano solo regole di DuoFind subito ricreate.

Deve finire con «Success». Si può rieseguire quando esce una versione nuova: non cancella dati. Chi usa la CLI può fare `npx supabase link` e `npx supabase db push`, che applica gli stessi file da [`supabase/migrations`](../supabase/migrations).

## 3. Controlla due impostazioni

- **Authentication › URL Configuration**: in *Site URL* metti l'indirizzo del sito (lo ottieni al passo 4) e aggiungilo anche fra i *Redirect URLs*. Serve ai collegamenti nelle email.
- **Realtime › Settings**: lascia attivo **Allow public access**. Il computer lo usa per ricevere il segnale «c'è qualcosa di nuovo», che non contiene dati. Senza funziona lo stesso, ma i comandi arrivano entro 30 secondi invece che in un paio.

## 4. Pubblica il sito

Il sito è la cartella [`remote-web`](../remote-web): file statici, niente da compilare.

**Cloudflare Pages (il più semplice)**: *Workers & Pages › Create › Pages › Upload assets*, trascina la cartella `remote-web` e pubblica.

**GitHub Pages**: crea un repository nuovo, carica il *contenuto* di `remote-web` e in *Settings › Pages* scegli il ramo `main`, cartella `/ (root)`.

Indirizzo e chiave li chiede il sito alla prima apertura e li ricorda su quel dispositivo. Per non doverli scrivere, inseriscili prima in [`remote-web/config.js`](../remote-web/config.js): sono dati pubblici per natura, a proteggere i tuoi ci pensano l'accesso e le regole del database.

Quando pubblichi una versione nuova del sito aumenta `VERSION` in [`service-worker.js`](../remote-web/service-worker.js): chi lo ha aperto vede l'invito ad aggiornare.

## 5. Crea il tuo account

1. Apri il sito. Se te li chiede, inserisci Project URL e Publishable key.
2. Premi **Crea un account**. Usa l'email del tuo account Supabase: il servizio di posta incluso scrive solo ai membri del progetto. Usa una password nuova, non quella di eBay o Vinted.
3. Se Supabase chiede la conferma, apri il collegamento nell'email e poi accedi.
4. **Chiudi la porta**: in Supabase, *Authentication › Sign In / Providers*, spegni **Allow new users to sign up**. Un estraneo non vedrebbe comunque i tuoi dati, ma così non può nemmeno iscriversi al tuo progetto.

## 6. Collega il computer

1. Sul sito apri **Dispositivi** e premi **Collega un computer**, poi **Copia per DuoFind**.
2. Sul computer apri DuoFind, **Impostazioni › DuoFind Remote**, incolla il testo, dai un nome al computer e premi **Collega questo computer**.

Il codice vale dieci minuti e una volta sola. Se hai aperto il sito dal telefono, è più comodo aprirlo un momento anche dal computer per copiare il testo; in alternativa scrivi a mano indirizzo, chiave e codice in *Oppure scrivi i dati a mano*. Puoi collegare più computer allo stesso account.

Il computer deve restare **acceso, con Chrome aperto e senza sospensione**. In Windows: *Impostazioni › Sistema › Alimentazione*, sospensione su «Mai» quando è collegato alla corrente. Lo schermo può spegnersi.

## 7. Metti il sito sull'iPhone

Apri il sito in **Safari**, tocca **Condividi**, poi **Aggiungi alla schermata Home**. Si apre come un'app. Su Android: menu di Chrome, **Installa app**.

## 8. Crea la prima coda

1. Tocca **+**.
2. **Cosa**: *Pubblica su Vinted*. **Annunci**: una categoria, un filtro, annunci singoli o un elenco incollato; imposta il massimo, per la prima volta 2 o 3.
3. **Opzioni**: per la prima volta scegli **Solo prova**, che compila il modulo e non manda niente a Vinted. Il sito parte dalle scelte di Duo AI su quel computer.
4. **Quando**: appena tocca a lei, a un orario, oppure la avvii tu. Controlla il riepilogo e premi **Metti in coda**.

Se il computer sta già lavorando, la nuova coda viene salvata sul computer e parte da sola dopo quella in corso, anche se nel frattempo chiudi il sito.

Le regole di Vinted non permettono gli strumenti automatici: l'account può essere limitato e il rischio resta tuo, da vicino come da lontano.

## 9. Notifiche push (facoltative)

La campanella dentro il sito funziona già. Le push, che arrivano anche a sito chiuso, richiedono qualche passo in più, [Node.js](https://nodejs.org) e, su iPhone, il sito già aggiunto alla schermata Home.

**Finché non fai questi passi le push non sono attive**, e il sito lo dice in Impostazioni.

1. Crea le chiavi. Il comando ne stampa tre: tienile da parte.

   ```powershell
   node supabase/functions/push/chiavi.mjs
   ```

2. In Supabase, *Edge Functions › Secrets*, aggiungi `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `PUSH_TOKEN` e `VAPID_SUBJECT` (`mailto:` seguito dalla tua email).
3. Pubblica la funzione. Al posto di `abcd` metti il codice del tuo progetto, cioè la prima parte del Project URL.

   ```powershell
   npx supabase functions deploy push --project-ref abcd --no-verify-jwt
   ```

4. Nell'SQL Editor esegui, con il tuo codice e il tuo `PUSH_TOKEN`:

   ```sql
   select private.configure_push('https://abcd.supabase.co/functions/v1/push', 'IL-TUO-PUSH_TOKEN');
   ```

5. Scrivi `VAPID_PUBLIC_KEY` in `vapidPublicKey` dentro `remote-web/config.js` e ripubblica il sito.
6. Sul telefono: **Impostazioni › Attiva su questo dispositivo**. Per provare, metti in coda un'operazione *Aggiorna l'archivio*: la notifica arriva quando finisce.

## Scollegare

- Dal sito: **Dispositivi › Scollega**. Il computer dimentica le credenziali al primo contatto; il lavoro in corso continua.
- Dal computer: **Impostazioni › DuoFind Remote › Scollega e revoca**, oppure spegni solo **Collegamento attivo** per una pausa.

Dopo aver spostato la cartella di DuoFind Chrome la considera un'estensione diversa: ricollega il computer con un codice nuovo e scollega quello vecchio.

Se qualcosa non va: [REMOTE_TROUBLESHOOTING.md](REMOTE_TROUBLESHOOTING.md). Come è fatto: [REMOTE_ARCHITECTURE.md](REMOTE_ARCHITECTURE.md).
