# CronoBridge 4.2

Assistente marketplace per raccogliere annunci da eBay, Vinted, Subito e Facebook Marketplace, importarli da ZIP e prepararli su Vinted, Subito o Facebook Marketplace.

## Novità 4.2

- Rebrand completo a CronoBridge 4.2.
- Motore **Ottieni informazioni 2.0**: legge l'annuncio eBay singolo, unisce la galleria completa, elimina i duplicati e conserva la descrizione del venditore.
- Compilazione marketplace più affidabile con verifica finale di titolo, descrizione e prezzo; caricamento limitato alle prime 10 foto su Vinted.
- UI Apple Ultra Sobria: vetro leggero, colori neutri, animazioni fluide e controlli piu leggibili.
- Raccolta annunci dalla pagina attuale su eBay, Vinted, Subito e Facebook Marketplace.
- Ultra Scraping ZIP: usa il CSV se presente, altrimenti legge cartelle, TXT, prezzi e immagini.
- Supporto ZIP grandi e strutture diverse tramite lettura progressiva.
- Smistatore Vinted: overlay nel tuo profilo che scorre l'armadio, acquisisce metadati e URL delle foto Vinted, poi crea una lista locale ricercabile, categorizzata e esportabile in CSV.

## Flusso

1. Apri una sorgente con annunci visibili.
2. Premi "Estrai dalla pagina attuale" dal popup o dal sidecar.
3. Apri "Esporta raccolta" per arricchire e scaricare lo ZIP.
4. Vai in dashboard, scegli piattaforma e prepara gli annunci uno alla volta.

## Smistatore Vinted

1. Apri una prima volta su Vinted il tuo profilo/armadio (`/member/...`): compare l'overlay **Smista il tuo armadio**. In alternativa, dalla pagina Smistatore CronoBridge trova automaticamente una scheda profilo Vinted gia aperta.
2. Premi **Apri e importa il mio profilo**. Dopo la prima importazione, CronoBridge riapre direttamente l'ultimo profilo salvato e avvia la lettura completa.
3. Lo strumento scorre fino in fondo, attiva gli eventuali pulsanti “Carica/Mostra altri annunci”, apre gli annunci in lettura e salva titolo, descrizione, prezzo, metadati pubblici e URL diretti delle foto Vinted.
4. Si apre una nuova lista con ricerca a testo completo (anche nei metadati), categorie a keyword, filtri, priorita ed export CSV. Le etichette di lavoro non cambiano l'ordine ne i dati sul tuo account Vinted.
