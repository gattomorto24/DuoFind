// Regole locali e modificabili. La prima regola col punteggio migliore vince.
const EVA_CATEGORY_RULES = [
  // Voci controllate sul catalogo di Vinted Italia il 2026-12-13.
  { words: ["console playstation", "console xbox", "console nintendo", "console switch", "console"], path: ["Elettronica", "Videogiochi e console", "Console"], priority: 2 },
  { words: ["videogioco", "videogame", "video game", "gioco ps4", "gioco ps5", "gioco xbox", "gioco nintendo", "gioco switch"], path: ["Elettronica", "Videogiochi e console", "Giochi"], priority: 2 },
  { words: ["controller", "joypad", "gamepad"], path: ["Elettronica", "Videogiochi e console", "Controller"], priority: 3 },
  { words: ["cuffie gaming", "cuffie da gaming"], path: ["Elettronica", "Videogiochi e console", "Cuffie da gaming"], priority: 4 },
  { words: ["cuffie", "auricolari", "airpods", "headphones", "earbuds"], path: ["Elettronica", "Audio, cuffie e hi-fi", "Cuffie e auricolari"] },
  { words: ["smartphone", "cellulare", "iphone"], path: ["Elettronica", "Telefoni cellulari e comunicazione", "Telefoni cellulari"] },
  { words: ["cover iphone", "cover samsung", "cover telefono", "cover cellulare", "custodia iphone", "custodia cellulare"], path: ["Elettronica", "Telefoni cellulari e comunicazione", "Parti e accessori per telefoni cellulari", "Custodie per telefoni cellulari"], priority: 4 },
  { words: ["tablet", "ipad"], path: ["Elettronica", "Tablet, e-reader e accessori", "Tablet"] },
  { words: ["e-reader", "ereader", "kindle"], path: ["Elettronica", "Tablet, e-reader e accessori", "e-Reader"], priority: 2 },
  { words: ["computer portatile", "laptop", "macbook"], path: ["Elettronica", "Computer e accessori", "Computer portatili"], priority: 2 },
  { words: ["computer desktop", "pc fisso", "desktop pc"], path: ["Elettronica", "Computer e accessori", "Computer desktop"], priority: 2 },
  { words: ["fotocamera digitale"], path: ["Elettronica", "Fotocamere e accessori", "Fotocamere", "Fotocamere digitali"], priority: 2 },
  { words: ["fotocamera istantanea", "polaroid"], path: ["Elettronica", "Fotocamere e accessori", "Fotocamere", "Fotocamere istantanee"], priority: 2 },
  { words: ["smartwatch"], path: ["Elettronica", "Dispositivi indossabili", "Smartwatch"], priority: 2 },
  { words: ["romanzo", "romanzi"], path: ["Libri e media", "Libri", "Narrativa"] },
  { words: ["saggio", "saggistica"], path: ["Libri e media", "Libri", "Saggistica"] },
  { words: ["fumetto", "fumetti", "manga", "graphic novel"], path: ["Libri e media", "Libri", "Fumetti, manga e graphic novel"], priority: 2 },
  { words: ["vinile", "33 giri", "lp 33"], path: ["Libri e media", "Musica", "Dischi in vinile"], priority: 2 },
  { words: ["cd musicale", "cd audio"], path: ["Libri e media", "Musica", "CD"], priority: 2 },
  { words: ["dvd"], path: ["Libri e media", "Video", "DVD"] },
  { words: ["lettore dvd"], path: ["Elettronica", "TV e home cinema", "Lettori DVD"], priority: 4 },
  { words: ["lampada da tavolo", "abat jour"], path: ["Casa", "Accessori per la casa", "Illuminazione", "Lampade da tavolo"], priority: 2 },
  { words: ["lampada da terra", "piantana"], path: ["Casa", "Accessori per la casa", "Illuminazione", "Lampade da terra"], priority: 2 },
  { words: ["lampadario"], path: ["Casa", "Accessori per la casa", "Illuminazione", "Lampadari"], priority: 2 },
  { words: ["applique", "lampada da parete"], path: ["Casa", "Accessori per la casa", "Illuminazione", "Illuminazione da parete"], priority: 2 },
  { words: ["vaso"], path: ["Casa", "Accessori per la casa", "Vasi"] },
  { words: ["cornice", "portafoto"], path: ["Casa", "Accessori per la casa", "Cornici per foto e quadri"] },
  { words: ["poster", "stampa artistica"], path: ["Casa", "Accessori per la casa", "Decorazioni da parete", "Poster e stampe"] },
  { words: ["orologio da parete"], path: ["Casa", "Accessori per la casa", "Orologi", "Orologi da parete"], priority: 3 },
  { words: ["piatto", "piatti"], path: ["Casa", "Stoviglie", "Stoviglie", "Piatti"] },
  { words: ["tazza", "tazze", "tazzina", "tazzine"], path: ["Casa", "Stoviglie", "Bicchieri", "Tazze e tazzine"] },
  { words: ["set di bicchieri", "set bicchieri"], path: ["Casa", "Stoviglie", "Bicchieri", "Set di bicchieri"], priority: 2 },
  { words: ["set di posate", "set posate"], path: ["Casa", "Stoviglie", "Posate", "Set di posate"], priority: 2 },
  { words: ["carta collezionabile", "carta pokemon"], path: ["Hobby e collezionismo", "Carte collezionabili", "Carte collezionabili singole"], priority: 2 },
  { words: ["lotto carte"], path: ["Hobby e collezionismo", "Carte collezionabili", "Lotti di carte collezionabili"], priority: 3 },
  { words: ["moneta"], path: ["Hobby e collezionismo", "Monete e banconote", "Monete"] },
  { words: ["banconota"], path: ["Hobby e collezionismo", "Monete e banconote", "Banconote"] },
  { words: ["puzzle"], path: ["Hobby e collezionismo", "Puzzle"] },
  { words: ["gioco da tavolo", "board game"], path: ["Hobby e collezionismo", "Giochi da tavolo"], priority: 2 },
  { words: ["peluche"], path: ["Bambini", "Giocattoli", "Peluche"] },
  { words: ["racchetta padel", "racchetta da padel"], path: ["Sport", "Sport con racchette", "Padel", "Racchette da padel"], priority: 2 },
  { words: ["pallone da calcio"], path: ["Sport", "Sport di squadra", "Calcio", "Palloni da calcio"], priority: 2 },
  { words: ["sneaker", "sneakers", "scarpe da ginnastica"], path: ["Donna", "Scarpe", "Scarpe da ginnastica"], man: ["Uomo", "Scarpe", "Scarpe da ginnastica"], priority: 2 },
  { words: ["sandali"], path: ["Donna", "Scarpe", "Sandali"], man: ["Uomo", "Scarpe", "Sandali"] },
  { words: ["zaino"], path: ["Donna", "Borse", "Zaini"], man: ["Uomo", "Borse e zaini", "Zaini"] },
  { words: ["portafoglio"], path: ["Donna", "Borse", "Portafogli"], man: ["Uomo", "Borse e zaini", "Portafogli"] },
  { words: ["pochette"], path: ["Donna", "Borse", "Pochette"] },
  { words: ["t shirt", "tshirt", "maglietta"], path: ["Donna", "Vestiti", "Top e t-shirt", "T-shirt"], man: ["Uomo", "Vestiti", "Camicie e t-shirt", "T-shirt"] },
  { words: ["camicia"], path: ["Donna", "Vestiti", "Top e t-shirt", "Camicie"], man: ["Uomo", "Vestiti", "Camicie e t-shirt", "Camicie"] },
  { words: ["felpa"], path: ["Donna", "Vestiti", "Maglioni e pullover", "Felpe e felpe con cappuccio"], man: ["Uomo", "Vestiti", "Maglioni e pullover", "Felpe e felpe con cappuccio"] },
  { words: ["collana"], path: ["Accessori", "Gioielli", "Collane"] },
  { words: ["orecchini"], path: ["Accessori", "Gioielli", "Orecchini"] },
  { words: ["anello"], path: ["Accessori", "Gioielli", "Anelli"] },
  { words: ["bracciale", "braccialetto"], path: ["Accessori", "Gioielli", "Braccialetti"] },
  { words: ["orologio da polso"], path: ["Accessori", "Orologi"], priority: 2 },
  // Oggetti d'epoca e da collezione (voci controllate il 2026-12-14).
  { words: ["quadro", "quadretto", "dipinto", "olio su tela", "acquerello", "olio su tavola"], path: ["Casa", "Accessori per la casa", "Decorazioni da parete", "Dipinti"], priority: 2 },
  { words: ["stampa", "litografia", "incisione", "riproduzione", "serigrafia", "acquaforte"], path: ["Casa", "Accessori per la casa", "Decorazioni da parete", "Poster e stampe"] },
  { words: ["scultura", "statua", "statuetta", "statuina", "soprammobile", "bassorilievo", "busto"], path: ["Casa", "Accessori per la casa", "Sculture e statuette"] },
  { words: ["posacenere", "portacenere"], path: ["Casa", "Accessori per la casa", "Accessori decorativi", "Posacenere"], priority: 3 },
  { words: ["rivista", "riviste", "fascicolo", "fascicoli", "enciclopedia"], path: ["Libri e media", "Riviste"], priority: 2 },
  { words: ["cartolina", "cartoline"], path: ["Hobby e collezionismo", "Cartoline"], priority: 2 },
  { words: ["francobollo"], path: ["Hobby e collezionismo", "Francobolli", "Francobolli singoli"], priority: 2 },
  { words: ["francobolli"], path: ["Hobby e collezionismo", "Francobolli", "Lotti e set di francobolli"], priority: 2 },
  { words: ["telefono fisso"], path: ["Elettronica", "Telefoni cellulari e comunicazione", "Telefoni fissi"], priority: 3 },
  { words: ["tombola"], path: ["Hobby e collezionismo", "Giochi da tavolo"], priority: 2 },
];

// Catalogo Vinted Italia: generato da teddy-vltn/vinted-dataset it/groups.json e completato con le macro-categorie ufficiali mostrate da Vinted nel 2026.
const EVA_VINTED_CATEGORY_PATHS = [
  [
    "Animali",
    "Cani",
    "Accessori per l'addestramento",
    "Borse"
  ],
  [
    "Animali",
    "Cani",
    "Accessori per l'addestramento",
    "Fischietti"
  ],
  [
    "Animali",
    "Cani",
    "Ciotole e distributori",
    "Ciotole"
  ],
  [
    "Animali",
    "Cani",
    "Ciotole e distributori",
    "Distributori"
  ],
  [
    "Animali",
    "Cani",
    "Collari e guinzagli",
    "Collari"
  ],
  [
    "Animali",
    "Cani",
    "Collari e guinzagli",
    "Guinzagli"
  ],
  [
    "Animali",
    "Cani",
    "Collari e guinzagli",
    "Museruole"
  ],
  [
    "Animali",
    "Cani",
    "Collari e guinzagli",
    "Pettorine"
  ],
  [
    "Animali",
    "Cani",
    "Giochi",
    "Giochi morbidi"
  ],
  [
    "Animali",
    "Cani",
    "Giochi",
    "Giochi solidi e resistenti"
  ],
  [
    "Animali",
    "Cani",
    "Giochi",
    "Palle e giochi da lancio e riporto"
  ],
  [
    "Animali",
    "Cani",
    "Letti e coperte",
    "Coperte"
  ],
  [
    "Animali",
    "Cani",
    "Letti e coperte",
    "Letti"
  ],
  [
    "Animali",
    "Cani",
    "Toelettatura",
    "Cura delle unghie"
  ],
  [
    "Animali",
    "Cani",
    "Toelettatura",
    "Spazzole e pettini"
  ],
  [
    "Animali",
    "Cani",
    "Trasportini e gabbie",
    "Gabbie"
  ],
  [
    "Animali",
    "Cani",
    "Trasportini e gabbie",
    "Trasportini da viaggio"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "Accessori"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "Costumi"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "Giacche e cappotti"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "Maglioni"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "Scarpe e stivali"
  ],
  [
    "Animali",
    "Cani",
    "Vestiti e accessori",
    "T-shirt"
  ],
  [
    "Animali",
    "Gatti",
    "Ciotole e distributori",
    "Ciotole"
  ],
  [
    "Animali",
    "Gatti",
    "Ciotole e distributori",
    "Distributori"
  ],
  [
    "Animali",
    "Gatti",
    "Collari e guinzagli",
    "Collari"
  ],
  [
    "Animali",
    "Gatti",
    "Collari e guinzagli",
    "Pettorine e guinzagli"
  ],
  [
    "Animali",
    "Gatti",
    "Giochi",
    "Canne da pesca e bacchette"
  ],
  [
    "Animali",
    "Gatti",
    "Giochi",
    "Giochi interattivi"
  ],
  [
    "Animali",
    "Gatti",
    "Giochi",
    "Giochi morbidi"
  ],
  [
    "Animali",
    "Gatti",
    "Giochi",
    "Palle"
  ],
  [
    "Animali",
    "Gatti",
    "Giochi",
    "Tiragraffi"
  ],
  [
    "Animali",
    "Gatti",
    "Letti"
  ],
  [
    "Animali",
    "Gatti",
    "Lettiere"
  ],
  [
    "Animali",
    "Gatti",
    "Toelettatura",
    "Cura delle unghie"
  ],
  [
    "Animali",
    "Gatti",
    "Toelettatura",
    "Spazzole e pettini"
  ],
  [
    "Animali",
    "Gatti",
    "Trasportini da viaggio",
    "Trasportini morbidi e zaini per il trasporto"
  ],
  [
    "Animali",
    "Gatti",
    "Trasportini da viaggio",
    "Trasportini rigidi"
  ],
  [
    "Animali",
    "Gatti",
    "Vestiti e accessori",
    "Accessori"
  ],
  [
    "Animali",
    "Gatti",
    "Vestiti e accessori",
    "Costumi"
  ],
  [
    "Animali",
    "Gatti",
    "Vestiti e accessori",
    "Vestiti"
  ],
  [
    "Animali",
    "Pesci",
    "Attrezzatura per l'acquario"
  ],
  [
    "Animali",
    "Pesci",
    "Decorazioni e accessori"
  ],
  [
    "Animali",
    "Piccoli animali",
    "Giochi"
  ],
  [
    "Animali",
    "Piccoli animali",
    "Habitat, gabbie e accessori"
  ],
  [
    "Animali",
    "Rettili",
    "Attrezzatura per il terrario"
  ],
  [
    "Animali",
    "Rettili",
    "Decorazioni e accessori"
  ],
  [
    "Animali",
    "Uccelli",
    "Gabbie e accessori"
  ],
  [
    "Animali",
    "Uccelli",
    "Giochi"
  ],
  [
    "Articoli griffati"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Completi e tute da neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Giacche e cappotti per la neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Pantaloni per la neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Completi e tute per la pioggia"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Impermeabili"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Pantaloni per la pioggia"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Poncho"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Cappotti",
    "Caban"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Cappotti",
    "Montgomery"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Cappotti",
    "Parka"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Cappotti",
    "Trench"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Blazer"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Bomber"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche a vento"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in denim"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in pile"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Giacche",
    "Piumini"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento da esterno",
    "Gilet"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento neonate",
    "Altri"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento neonate",
    "Body"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento neonate",
    "Pagliaccetti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento neonate",
    "Salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento neonate",
    "Set"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento per gemelli"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abbigliamento sportivo"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abiti",
    "Abiti corti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abiti",
    "Abiti lunghi"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Abiti eleganti e costumi"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Altri accessori"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Cappelli e berretti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Cerchietti e fermagli per capelli"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Cinture"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Gioielli"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Guanti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Portafogli e borse"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Accessori",
    "Sciarpe e scialli"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Altro abbigliamento bambina"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Borse e zaini"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Costumi da bagno",
    "Accappatoi"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Costumi da bagno",
    "Bikini e tankini"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Costumi da bagno",
    "Costumi da bagno interi"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Costumi per occasioni speciali"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Gonne"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Indumenti da notte",
    "Pigiami spezzati"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Indumenti da notte",
    "Pigiamoni"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Indumenti da notte",
    "Vestaglie"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Intimo e calzini",
    "Altri indumenti intimi e calze"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Intimo e calzini",
    "Calzini"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Intimo e calzini",
    "Collant e leggings"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Intimo e calzini",
    "Mutandine"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Altri pullover e felpe con cappuccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Bolero"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Felpe e felpe con cappuccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Maglioni"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Maglioni con chiusura a zip"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Maglioni con scollo a V"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Maglioni dolcevita"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Maglioni e felpe cappuccio",
    "Maglioni senza maniche"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Altri pantaloni e salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Jeans"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Leggings"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Pantaloncini e pantaloni corti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Pantaloni a gamba ampia"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Pantaloni alla turca"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Pantaloni skinny"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Pantaloni e salopette",
    "Tute e salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Ciabatte"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Infradito"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Sandali"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Pantofole"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe basse",
    "Espadrillas"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe basse",
    "Scarpe ballerine, Mary Jane e a T"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe basse",
    "Scarpe con i lacci"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe col tacco"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica con chiusura a strappo"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica con i lacci"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica senza lacci"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe formali e per occasioni speciali"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe per bambine piccole"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Pattini a rotelle e pattini in linea"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Pattini da ghiaccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ballo"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da basket"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da calcio"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da corsa"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da nuoto"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe e scarponi da trekking"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da sci"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da snowboard"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Stivali",
    "Stivaletti"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Stivali",
    "Stivali a metà polpaccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Stivali",
    "Stivali da neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Stivali",
    "Stivali Wellington"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Scarpe",
    "Zoccoli e sabot"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Set di abbigliamento"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Altri top e t-shirt"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Camicie"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Polo"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "T-shirt"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Top a maniche corte"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Top a maniche lunghe"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Top senza maniche"
  ],
  [
    "Bambini",
    "Abbigliamento bambina",
    "Top e t-shirt",
    "Tuniche"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Completi e tute da neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Giacche e cappotti per la neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la neve",
    "Pantaloni per la neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Completi e tute per la pioggia"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Impermeabili"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Pantaloni per la pioggia"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Attrezzatura per la pioggia",
    "Poncho"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Cappotti",
    "Caban"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Cappotti",
    "Montgomery"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Cappotti",
    "Parka"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Cappotti",
    "Trench"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Blazer"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Bomber"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche a vento"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in denim"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in pile"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Giacche",
    "Piumini"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento da esterno",
    "Gilet"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento neonati",
    "Altri capi di abbigliamento per neonati"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento neonati",
    "Body"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento neonati",
    "Pagliaccetti"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento neonati",
    "Salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento neonati",
    "Set"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento per gemelli"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abbigliamento sportivo"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Abiti eleganti e costumi"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Altri accessori"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Cappelli e berretti"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Cinture"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Cravattini e papillon"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Guanti"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Portafogli e borse"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Accessori",
    "Sciarpe e scialli"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Altro abbigliamento bambino"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Borse e zaini"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Costumi da bagno",
    "Accappatoi"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Costumi da bagno",
    "Calzoncini da bagno"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Indumenti da notte",
    "Pigiami spezzati"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Indumenti da notte",
    "Pigiamoni"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Intimo e calzini",
    "Altri indumenti intimi e calze"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Intimo e calzini",
    "Calzini"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Intimo e calzini",
    "Collant e leggings"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Intimo e calzini",
    "Slip e boxer"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Altri pullover e felpe con cappuccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Felpe e felpe con cappuccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Maglioni"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Maglioni con chiusura a zip"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Maglioni con scollo a V"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Maglioni dolcevita"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Maglioni e felpe cappuccio",
    "Maglioni senza maniche"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Altri pantaloni e salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Jeans"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Leggings"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Pantaloncini e pantaloni corti"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Pantaloni a gamba ampia"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Pantaloni alla turca"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Pantaloni skinny"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Pantaloni e salopette",
    "Tute e salopette"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Per occasioni speciali"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Espadrillas"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Ciabatte"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Infradito"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Sandali"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Infradito, sandali e ciabatte",
    "Zoccoli e sabot"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Pantofole"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe da barca, loafer e mocassini"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica con chiusura a strappo"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica con i lacci"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe da ginnastica",
    "Scarpe da ginnastica senza lacci"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe formali e per occasioni speciali"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe per bambini piccoli"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Pattini a rotelle e pattini in linea"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Pattini da ghiaccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ballo"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da basket"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da calcio"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da corsa"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da nuoto"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe e scarponi da trekking"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da sci"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da snowboard"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Stivali",
    "Stivaletti"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Stivali",
    "Stivali a metà polpaccio"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Stivali",
    "Stivali da neve"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Scarpe",
    "Stivali",
    "Stivali Wellington"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Set di abbigliamento"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Altri top e t-shirt"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Camicie"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Polo"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "T-shirt"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Top a maniche corte"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Top a maniche lunghe"
  ],
  [
    "Bambini",
    "Abbigliamento bambino",
    "Top e t-shirt",
    "Top senza maniche"
  ],
  [
    "Bambini",
    "Altri articoli per bambini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori e tecnologia per la cura dei bambini",
    "Baby monitor"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori e tecnologia per la cura dei bambini",
    "Scaldavivande"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori e tecnologia per la cura dei bambini",
    "Sterilizzatori"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori e tecnologia per la cura dei bambini",
    "Termometri e bilance"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori e tecnologia per la cura dei bambini",
    "Tiralatte e accessori correlati"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Biancheria da letto"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Coperte"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Cuscinetti riscaldanti e coperte elettriche"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Cuscini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Plaid"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Accessori per dormire",
    "Sacco nanna"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Allattamento e alimentazione"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Altri articoli per l'allattamento e l'alimentazione"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Biberon"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Ciucci e tettarelle"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Cuscini per l'allattamento"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Posate"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Allattamento e alimentazione",
    "Thermos e scalda biberon"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Attrezzature per il nuoto"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Bavaglini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Marsupi e fasce per trasporto bambini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Pannolini e prodotti per pelle",
    "Borse fasciatoio"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Pannolini e prodotti per pelle",
    "Contenitori per pannolini usati"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Pannolini e prodotti per pelle",
    "Igiene del bambino"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Pannolini e prodotti per pelle",
    "Pannolini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sdraiette e altalene",
    "Altalene"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sdraiette e altalene",
    "Sdraiette"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sicurezza e protezione per bambini",
    "Altri prodotti per la sicurezza dei bambini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sicurezza e protezione per bambini",
    "Cancelli e protezioni a prova di bambini"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sicurezza e protezione per bambini",
    "Ginocchiere e paragomiti"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Sicurezza e protezione per bambini",
    "Parasole e tendine da sole"
  ],
  [
    "Bambini",
    "Cura dei bambini",
    "Vasini"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Biciclette"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Giocattoli a spinta"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Girelli"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Scooter"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Seggiolini per bambini e rimorchi per biciclette"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Slitte, sci e snowboard"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Tricicli"
  ],
  [
    "Bambini",
    "Giocattoli da cavalcare",
    "Veicoli per esterni"
  ],
  [
    "Bambini",
    "Giochi",
    "Action figure"
  ],
  [
    "Bambini",
    "Giochi",
    "Bambole"
  ],
  [
    "Bambini",
    "Giochi",
    "Cucine giocattolo"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli da esterni"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli di costruzioni"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli didattici"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli in legno"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli morbidi e peluche"
  ],
  [
    "Bambini",
    "Giochi",
    "Giocattoli musicali"
  ],
  [
    "Bambini",
    "Giochi",
    "Giochi d'acqua"
  ],
  [
    "Bambini",
    "Giochi",
    "Giochi elettronici"
  ],
  [
    "Bambini",
    "Giochi",
    "Peluche per la nanna"
  ],
  [
    "Bambini",
    "Giochi",
    "Scacciasogni"
  ],
  [
    "Bambini",
    "Giochi",
    "Sonagli e giocattoli da mordere"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Armadi"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Mobili da gioco"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Ripiani"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Sedie"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Tappeti"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Altri mobili per bambini",
    "Tavoli"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Box"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Fasciatoi e materassini"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Letti per bimbi più piccoli"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Lettini"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Lettini e culle"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Materassi",
    "Per letti da bambino"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Materassi",
    "Per lettini"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Materassi",
    "Per lettini e culle"
  ],
  [
    "Bambini",
    "Mobili per bambini",
    "Tappetini"
  ],
  [
    "Bambini",
    "Occorrente per la scuola",
    "Occorrente per la scuola"
  ],
  [
    "Bambini",
    "Occorrente per la scuola",
    "Zaini per la scuola"
  ],
  [
    "Bambini",
    "Passeggino",
    "Accessori per passeggini"
  ],
  [
    "Bambini",
    "Passeggino",
    "Passeggini coperti"
  ],
  [
    "Bambini",
    "Passeggino",
    "Passeggini da corsa"
  ],
  [
    "Bambini",
    "Passeggino",
    "Passeggini universali"
  ],
  [
    "Bambini",
    "Passeggino",
    "Passeggino gemellare"
  ],
  [
    "Bambini",
    "Sedute e seggiolini per auto",
    "Seggiolini per auto"
  ],
  [
    "Bambini",
    "Sedute e seggiolini per auto",
    "Seggioloni"
  ],
  [
    "Casa",
    "Accessori per la casa"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Candele/portacandele",
    "Candele"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Candele/portacandele",
    "Portacandele"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Cornici per foto e quadri"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Espositori"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Organizzatori",
    "Cesti"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Organizzatori",
    "Copriabiti e appendiabiti"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Organizzatori",
    "Organizer per il make-up"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Organizzatori",
    "Portagioie"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Organizzatori",
    "Scatole"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Orologi",
    "Orologi da parete"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Orologi",
    "Orologi del tavolo"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Specchi",
    "Specchi da parete"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Specchi",
    "Specchi da tavolino"
  ],
  [
    "Casa",
    "Accessori per la casa",
    "Vasi"
  ],
  [
    "Casa",
    "Decorazioni per la casa"
  ],
  [
    "Casa",
    "Fai da te"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Biglietti e buste"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Carte e buste regalo"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Decorazioni da tavola"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Decorazioni festive"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Decorazioni per feste"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Decorazioni per l'albero"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Ghirlande"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Luci decorative"
  ],
  [
    "Casa",
    "Festeggiamenti e feste",
    "Striscioni, bandiere e bandierine"
  ],
  [
    "Casa",
    "Giardino"
  ],
  [
    "Casa",
    "Materiale per ufficio"
  ],
  [
    "Casa",
    "Piccoli elettrodomestici da cucina"
  ],
  [
    "Casa",
    "Stoviglie"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Bicchieri da cocktail"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Caffettiere e teiere"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Calici"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Caraffe"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Set di bicchieri"
  ],
  [
    "Casa",
    "Stoviglie",
    "Bicchieri",
    "Tazze e tazzine"
  ],
  [
    "Casa",
    "Stoviglie",
    "Posate",
    "Coltelli da tavola"
  ],
  [
    "Casa",
    "Stoviglie",
    "Posate",
    "Cucchiai"
  ],
  [
    "Casa",
    "Stoviglie",
    "Posate",
    "Forchette"
  ],
  [
    "Casa",
    "Stoviglie",
    "Posate",
    "Set di posate"
  ],
  [
    "Casa",
    "Stoviglie",
    "Stoviglie",
    "Ciotole"
  ],
  [
    "Casa",
    "Stoviglie",
    "Stoviglie",
    "Piatti"
  ],
  [
    "Casa",
    "Stoviglie",
    "Stoviglie",
    "Set di piatti"
  ],
  [
    "Casa",
    "Stoviglie",
    "Stoviglie",
    "Vassoi"
  ],
  [
    "Casa",
    "Tessili",
    "Arazzi e teli da parete"
  ],
  [
    "Casa",
    "Tessili",
    "Asciugamani",
    "Asciugamani"
  ],
  [
    "Casa",
    "Tessili",
    "Asciugamani",
    "Asciugamani da bagno"
  ],
  [
    "Casa",
    "Tessili",
    "Asciugamani",
    "Asciugamani da spiaggia"
  ],
  [
    "Casa",
    "Tessili",
    "Biancheria da letto",
    "Completi letto"
  ],
  [
    "Casa",
    "Tessili",
    "Biancheria da letto",
    "Copripiumoni"
  ],
  [
    "Casa",
    "Tessili",
    "Biancheria da letto",
    "Federe"
  ],
  [
    "Casa",
    "Tessili",
    "Biancheria da letto",
    "Lenzuola"
  ],
  [
    "Casa",
    "Tessili",
    "Coperte"
  ],
  [
    "Casa",
    "Tessili",
    "Cuscini"
  ],
  [
    "Casa",
    "Tessili per la casa"
  ],
  [
    "Casa",
    "Tessili",
    "Tappeti e tappetini",
    "Tappeti"
  ],
  [
    "Casa",
    "Tessili",
    "Tappeti e tappetini",
    "Zerbini e tappetini"
  ],
  [
    "Casa",
    "Tessili",
    "Tende e drappi",
    "Tende opache e drappi"
  ],
  [
    "Casa",
    "Tessili",
    "Tende e drappi",
    "Tende velate e drappi"
  ],
  [
    "Casa",
    "Tessili",
    "Tovagliato"
  ],
  [
    "Donna",
    "Accessori",
    "Accessori per capelli"
  ],
  [
    "Donna",
    "Accessori",
    "Accessori tecnologici"
  ],
  [
    "Donna",
    "Accessori",
    "Altri accessori"
  ],
  [
    "Donna",
    "Accessori",
    "Bandana e fazzoletti per la testa"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Berretti"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Berretti di lana"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Cappelli"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Fasce per capelli"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Fascinator"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Paraorecchi"
  ],
  [
    "Donna",
    "Accessori",
    "Cappelli e berretti",
    "Passamontagna"
  ],
  [
    "Donna",
    "Accessori",
    "Cinture"
  ],
  [
    "Donna",
    "Accessori",
    "Fazzoletti"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Altri gioielli"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Anelli"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Braccialetti"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Cavigliere"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Charm e ciondoli"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Collane"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Gioielli per il corpo"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Orecchini"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Set di gioielli"
  ],
  [
    "Donna",
    "Accessori",
    "Gioielli",
    "Spille"
  ],
  [
    "Donna",
    "Accessori",
    "Guanti"
  ],
  [
    "Donna",
    "Accessori",
    "Occhiali da sole"
  ],
  [
    "Donna",
    "Accessori",
    "Ombrelli"
  ],
  [
    "Donna",
    "Accessori",
    "Orologi"
  ],
  [
    "Donna",
    "Accessori",
    "Portachiavi"
  ],
  [
    "Donna",
    "Accessori",
    "Sciarpe e scialli"
  ],
  [
    "Donna",
    "Bellezza",
    "Accessori di bellezza",
    "Accessori per capelli"
  ],
  [
    "Donna",
    "Bellezza",
    "Accessori di bellezza",
    "Accessori per il make-up"
  ],
  [
    "Donna",
    "Bellezza",
    "Accessori di bellezza",
    "Accessori per la cura del corpo"
  ],
  [
    "Donna",
    "Bellezza",
    "Accessori di bellezza",
    "Accessori per la cura del viso"
  ],
  [
    "Donna",
    "Bellezza",
    "Accessori di bellezza",
    "Accessori per la cura delle unghie"
  ],
  [
    "Donna",
    "Bellezza",
    "Altri prodotti di bellezza"
  ],
  [
    "Donna",
    "Bellezza",
    "Cura dei capelli"
  ],
  [
    "Donna",
    "Bellezza",
    "Cura del corpo"
  ],
  [
    "Donna",
    "Bellezza",
    "Cura del viso"
  ],
  [
    "Donna",
    "Bellezza",
    "Cura delle mani"
  ],
  [
    "Donna",
    "Bellezza",
    "Cura delle unghie"
  ],
  [
    "Donna",
    "Bellezza",
    "Make-up"
  ],
  [
    "Donna",
    "Bellezza",
    "Profumi"
  ],
  [
    "Donna",
    "Borse",
    "Bagagli e valigie"
  ],
  [
    "Donna",
    "Borse",
    "Borse a cartella e messenger"
  ],
  [
    "Donna",
    "Borse",
    "Borse a secchiello"
  ],
  [
    "Donna",
    "Borse",
    "Borse a spalla"
  ],
  [
    "Donna",
    "Borse",
    "Borse da palestra"
  ],
  [
    "Donna",
    "Borse",
    "Borse da spiaggia"
  ],
  [
    "Donna",
    "Borse",
    "Borse hobo"
  ],
  [
    "Donna",
    "Borse",
    "Borse tote"
  ],
  [
    "Donna",
    "Borse",
    "Borsette"
  ],
  [
    "Donna",
    "Borse",
    "Borsoni e sacche da viaggio"
  ],
  [
    "Donna",
    "Borse",
    "Marsupio"
  ],
  [
    "Donna",
    "Borse",
    "Pochette"
  ],
  [
    "Donna",
    "Borse",
    "Pochette da polso"
  ],
  [
    "Donna",
    "Borse",
    "Pochette per il make-up"
  ],
  [
    "Donna",
    "Borse",
    "Porta abiti"
  ],
  [
    "Donna",
    "Borse",
    "Portafogli"
  ],
  [
    "Donna",
    "Borse",
    "Valigette"
  ],
  [
    "Donna",
    "Borse",
    "Zaini"
  ],
  [
    "Donna",
    "Scarpe",
    "Ballerine"
  ],
  [
    "Donna",
    "Scarpe",
    "Espadrillas"
  ],
  [
    "Donna",
    "Scarpe",
    "Infradito e ciabatte"
  ],
  [
    "Donna",
    "Scarpe",
    "Mary Jane e scarpe a T"
  ],
  [
    "Donna",
    "Scarpe",
    "Pantofole"
  ],
  [
    "Donna",
    "Scarpe",
    "Sandali"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe con i lacci"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe con tacchi alti"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe da barca, loafer e mocassini"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe da ginnastica"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Pattini a rotelle e pattini in linea"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Pattini da ghiaccio"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da arrampicata"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ballo"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da basket"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da calcio"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ciclismo"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da corsa"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da golf"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da nuoto"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da tennis"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe e scarponi da trekking"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe per allenamento indoor"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe per calcio indoor"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da sci"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da snowboard"
  ],
  [
    "Donna",
    "Scarpe",
    "Scarpe sportive",
    "Stivali da moto"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivaletti"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali a metà polpaccio"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali al ginocchio"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali da lavoro"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali da neve"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali sopra il ginocchio"
  ],
  [
    "Donna",
    "Scarpe",
    "Stivali",
    "Stivali Wellington"
  ],
  [
    "Donna",
    "Scarpe",
    "Zoccoli e sabot"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappe e poncho"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Caban"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Cappotti in pelliccia sintetica"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Impermeabili"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Montgomery"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Parka"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Soprabiti e cappotti lunghi"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Trench"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Bomber"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacca-camicia"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche a vento"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da college"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da motociclista e da pilota"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da sci e snowboard"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in denim"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in pile"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche militari e field jacket"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche trapuntate"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Piumini"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento da esterno",
    "Gilet"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Abiti"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Altri accessori"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Cappelli"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Guanti"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Occhiali"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Orologi e braccialetti"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Protezione/imbottitura"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Sciarpe"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Altri indumenti sportivi"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Capispalla"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Felpe e felpe con cappuccio"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Gonne"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Pantaloncini"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Pantaloni"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Reggiseni sportivi"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Top e t-shirt"
  ],
  [
    "Donna",
    "Vestiti",
    "Abbigliamento sportivo",
    "Tute"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti casual"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti da lavoro e formali"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti estivi"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti in denim"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti invernali"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti longuette"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti lunghi"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti per occasioni speciali",
    "Abiti da ballo"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti per occasioni speciali",
    "Abiti da matrimonio"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti per occasioni speciali",
    "Abiti da sera"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti per occasioni speciali",
    "Abiti senza spalle"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti per occasioni speciali",
    "Festa e cocktail"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Abiti senza spalline"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Altri abiti"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Mini abiti"
  ],
  [
    "Donna",
    "Vestiti",
    "Abiti",
    "Tubini neri"
  ],
  [
    "Donna",
    "Vestiti",
    "Altri capi di abbigliamento"
  ],
  [
    "Donna",
    "Vestiti",
    "Completi e blazer",
    "Altri completi e blazer"
  ],
  [
    "Donna",
    "Vestiti",
    "Completi e blazer",
    "Blazer"
  ],
  [
    "Donna",
    "Vestiti",
    "Completi e blazer",
    "Completi con gonna"
  ],
  [
    "Donna",
    "Vestiti",
    "Completi e blazer",
    "Completi con pantaloni"
  ],
  [
    "Donna",
    "Vestiti",
    "Completi e blazer",
    "Completi spezzati"
  ],
  [
    "Donna",
    "Vestiti",
    "Costumi da bagno",
    "Altri costumi da bagno e da spiaggia"
  ],
  [
    "Donna",
    "Vestiti",
    "Costumi da bagno",
    "Bikini e tankini"
  ],
  [
    "Donna",
    "Vestiti",
    "Costumi da bagno",
    "Copricostume e sarong"
  ],
  [
    "Donna",
    "Vestiti",
    "Costumi da bagno",
    "Un pezzo"
  ],
  [
    "Donna",
    "Vestiti",
    "Costumi e vestiti speciali"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Gonne al ginocchio"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Gonne asimmetriche"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Gonne midi"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Maxigonne"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Minigonne"
  ],
  [
    "Donna",
    "Vestiti",
    "Gonne",
    "Skort"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Altro"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans a vita alta"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans boyfriend"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans corti"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans dritti"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans skinny"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans strappati"
  ],
  [
    "Donna",
    "Vestiti",
    "Jeans",
    "Jeans svasati"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Accessori lingerie"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Altro"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Calzini"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Collant e calze"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Guaine modellanti"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Indumenti da notte"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Mutandine"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Reggiseni"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Set"
  ],
  [
    "Donna",
    "Vestiti",
    "Lingerie e indumenti da notte",
    "Vestaglie"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Altri maglioni e pullover"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Bolero"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Cardigan"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Felpe e felpe con cappuccio"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Kimono"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Altri pullover"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Maglioni a maglia"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Maglioni con maniche 3/4"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Maglioni lunghi"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Pullover con scollo a V"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni",
    "Pullover dolcevita"
  ],
  [
    "Donna",
    "Vestiti",
    "Maglioni e pullover",
    "Panciotti"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Altri pantaloncini e pantaloni corti"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini a vita alta"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini a vita bassa"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini al ginocchio"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini cargo"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini in denim"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini in pelle"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloncini in pizzo"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloncini e pantaloni corti",
    "Pantaloni corti"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Altri pantaloni"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Leggings"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni a gamba ampia"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni alla turca"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni corti e pantaloni in chino"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni dritti"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni in pelle"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni sartoriali"
  ],
  [
    "Donna",
    "Vestiti",
    "Pantaloni e leggings",
    "Pantaloni skinny"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Altri top e t-shirt"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Bluse"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Body"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Camicie"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Canotte"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Canottiere"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Dolcevita"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "T-shirt"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top a maniche corte"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top a maniche lunghe"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top allacciati al collo"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top con manica ¾"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top con peplo"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top con spalle scoperte"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Top corti"
  ],
  [
    "Donna",
    "Vestiti",
    "Top e t-shirt",
    "Tuniche"
  ],
  [
    "Donna",
    "Vestiti",
    "Tute jumpsuit e playsuit",
    "Altre tute jumpsuit e playsuit"
  ],
  [
    "Donna",
    "Vestiti",
    "Tute jumpsuit e playsuit",
    "Tute jumpsuit"
  ],
  [
    "Donna",
    "Vestiti",
    "Tute jumpsuit e playsuit",
    "Tute playsuit"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Abiti premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Cappotti e giacche premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Costumi da bagno e abbigliamento da spiaggia premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Gonne premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Intimo premaman",
    "Guaina gravidanza e post partum"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Intimo premaman",
    "Intimo premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Intimo premaman",
    "Pigiami"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Intimo premaman",
    "Reggiseni gravidanza e allattamento"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Pantaloncini premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Pantaloni premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Pullover e maglioni premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Top premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Tute jumpsuit e playsuit premaman"
  ],
  [
    "Donna",
    "Vestiti",
    "Vestiti premaman",
    "Vestiti sportivi"
  ],
  [
    "Elettronica"
  ],
  [
    "Elettronica",
    "Accessori per telefoni"
  ],
  [
    "Elettronica",
    "Cuffie e auricolari"
  ],
  [
    "Elettronica",
    "Custodie e cover"
  ],
  [
    "Elettronica",
    "Smartwatch"
  ],
  [
    "Hobby e collezionismo"
  ],
  [
    "Hobby e collezionismo",
    "Carte collezionabili"
  ],
  [
    "Hobby e collezionismo",
    "Oggetti da collezione"
  ],
  [
    "Intrattenimento",
    "Film e TV"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi con le carte"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi con tessere"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi da impilare e di equilibrio"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi da pavimento"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi da tavolo"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi da viaggio e tascabili"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Giochi di miniature e da tavolo"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Puzzle"
  ],
  [
    "Intrattenimento",
    "Giochi e rompicapo",
    "Rompicapo e giochi di logica"
  ],
  [
    "Intrattenimento",
    "Libri"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Bambini e ragazzi",
    "Bambini"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Bambini e ragazzi",
    "Neonati e bimbi piccoli"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Bambini e ragazzi",
    "Ragazzi"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Altra letteratura e narrativa"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Crimine e thriller"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Fantascienza e fantasy"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Fumetti e graphic novel"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Letteratura classica"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Narrativa contemporanea"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Poesia e dramma"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Romantico"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Letteratura e narrativa",
    "Umorismo"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Altra saggistica"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Arte e intrattenimento"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Biografie"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Business e finanza"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Cibo e bevande"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Computer e tecnologia"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Genitori e famiglia"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Hobby, artigianato e fai da te"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Materiali di studio e libri di testo"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Politica e società"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Professionale e tecnico"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Religione e spiritualità"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Riferimento"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Salute e benessere"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Scienza e natura"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Sport"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Storia"
  ],
  [
    "Intrattenimento",
    "Libri",
    "Saggistica",
    "Viaggi"
  ],
  [
    "Intrattenimento",
    "Musica"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Musica",
    "Cassette"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Musica",
    "CD"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Musica",
    "Formati audio precedenti"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Musica",
    "Vinili"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Video",
    "Blu-ray"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Video",
    "DVD"
  ],
  [
    "Intrattenimento",
    "Musica e video",
    "Video",
    "VHS"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Giochi per PC"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo 3DS e 2DS",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo 3DS e 2DS",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo 3DS e 2DS",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Game Boy",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Game Boy",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Game Boy",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo precedenti",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo precedenti",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo precedenti",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Switch",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Switch",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Switch",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Wii e Wii U",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Wii e Wii U",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Nintendo Wii e Wii U",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 4",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 4",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 4",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 5",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 5",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation 5",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation precedenti",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation precedenti",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "PlayStation precedenti",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Realtà virtuale",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Realtà virtuale",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Realtà virtuale",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "3DO"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "Atari"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "ColecoVision"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "Commodore"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "Intellivision"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Retrogaming",
    "Steam"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Sega",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Sega",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Sega",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox One",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox One",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox One",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox precedenti",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox precedenti",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox precedenti",
    "Giochi"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox Series X e S",
    "Accessori"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox Series X e S",
    "Console"
  ],
  [
    "Intrattenimento",
    "Videogiochi e console",
    "Xbox Series X e S",
    "Giochi"
  ],
  [
    "Sport"
  ],
  [
    "Sport",
    "Abbigliamento sportivo"
  ],
  [
    "Sport",
    "Attrezzatura sportiva"
  ],
  [
    "Uomo",
    "Accessori",
    "Altro"
  ],
  [
    "Uomo",
    "Accessori",
    "Bandana e fazzoletti per la testa"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Borse a cartella e messenger"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Borse a tracolla"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Borse da palestra"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Borsoni e sacche da viaggio"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Marsupio"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Porta abiti"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Portafogli"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Valigette"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Valigie e bagagli"
  ],
  [
    "Uomo",
    "Accessori",
    "Borse e zaini",
    "Zaini"
  ],
  [
    "Uomo",
    "Accessori",
    "Bretelle"
  ],
  [
    "Uomo",
    "Accessori",
    "Cappelli e berretti",
    "Berretti"
  ],
  [
    "Uomo",
    "Accessori",
    "Cappelli e berretti",
    "Berretti di lana"
  ],
  [
    "Uomo",
    "Accessori",
    "Cappelli e berretti",
    "Cappelli"
  ],
  [
    "Uomo",
    "Accessori",
    "Cappelli e berretti",
    "Passamontagna"
  ],
  [
    "Uomo",
    "Accessori",
    "Cinture"
  ],
  [
    "Uomo",
    "Accessori",
    "Cravatte e papillon"
  ],
  [
    "Uomo",
    "Accessori",
    "Fazzoletti"
  ],
  [
    "Uomo",
    "Accessori",
    "Fazzoletto da taschino"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Altro"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Anelli"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Braccialetti"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Charm e ciondoli"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Collane"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Gemelli"
  ],
  [
    "Uomo",
    "Accessori",
    "Gioielli",
    "Orecchini"
  ],
  [
    "Uomo",
    "Accessori",
    "Guanti"
  ],
  [
    "Uomo",
    "Accessori",
    "Occhiali da sole"
  ],
  [
    "Uomo",
    "Accessori",
    "Orologi"
  ],
  [
    "Uomo",
    "Accessori",
    "Sciarpe e scialli"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Altri articoli per la cura del corpo"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Cura dei capelli"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Cura del corpo"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Cura del viso"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Cura delle mani e delle unghie"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Dopobarba e colonia"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Kit per la rasatura"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Make-up"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Strumenti e accessori",
    "Accessori per la cura del corpo"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Strumenti e accessori",
    "Altri accessori"
  ],
  [
    "Uomo",
    "Cura del corpo",
    "Strumenti e accessori",
    "Strumenti per la rasatura"
  ],
  [
    "Uomo",
    "Scarpe",
    "Espadrillas"
  ],
  [
    "Uomo",
    "Scarpe",
    "Infradito e ciabatte"
  ],
  [
    "Uomo",
    "Scarpe",
    "Pantofole"
  ],
  [
    "Uomo",
    "Scarpe",
    "Sandali"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe da barca, loafer e mocassini"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe da ginnastica"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe formali"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Pattini a rotelle e pattini in linea"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Pattini da ghiaccio"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da arrampicata"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ballo"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da basket"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da calcio"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da ciclismo"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da corsa"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da golf"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da nuoto"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe da tennis"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe e scarponi da trekking"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe per allenamento indoor"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarpe per calcio indoor"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da sci"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Scarponi da snowboard"
  ],
  [
    "Uomo",
    "Scarpe",
    "Scarpe sportive",
    "Stivali da moto"
  ],
  [
    "Uomo",
    "Scarpe",
    "Stivali",
    "Stivaletti Chelsea e senza lacci"
  ],
  [
    "Uomo",
    "Scarpe",
    "Stivali",
    "Stivaletti con i lacci e desert boot"
  ],
  [
    "Uomo",
    "Scarpe",
    "Stivali",
    "Stivali da lavoro"
  ],
  [
    "Uomo",
    "Scarpe",
    "Stivali",
    "Stivali da neve"
  ],
  [
    "Uomo",
    "Scarpe",
    "Stivali",
    "Stivali Wellington"
  ],
  [
    "Uomo",
    "Scarpe",
    "Zoccoli e sabot"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Caban"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Impermeabili"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Montgomery"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Parka"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Soprabiti e cappotti lunghi"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Cappotti",
    "Trench"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Bomber"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacca-camicia"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche a vento"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da college"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da motociclista e da pilota"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche da sci e snowboard"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche Harrington"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in denim"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche in pile"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche militari e field jacket"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Giacche trapuntate"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Giacche",
    "Piumini"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Gilet"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento da esterno",
    "Poncho"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Altri accessori"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Articoli protettivi"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Cappelli"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Guanti"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Occhiali"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Orologi e braccialetti"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Accessori sportivi",
    "Sciarpe"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Altri indumenti sportivi"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Capispalla"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Felpe con cappuccio e pullover"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Maglie e t-shirt"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Pantaloncini"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Pantaloni"
  ],
  [
    "Uomo",
    "Vestiti",
    "Abbigliamento sportivo",
    "Tute"
  ],
  [
    "Uomo",
    "Vestiti",
    "Altri capi da uomo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Calzini e intimo",
    "Altre calze e intimo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Calzini e intimo",
    "Calzini"
  ],
  [
    "Uomo",
    "Vestiti",
    "Calzini e intimo",
    "Slip e boxer"
  ],
  [
    "Uomo",
    "Vestiti",
    "Calzini e intimo",
    "Vestaglie"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Altre camicie"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Camicie a quadri"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Camicie a righe"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Camicie in denim"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Camicie semplici"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Camicie",
    "Maglie con stampa"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "Canottiere e t-shirt senza maniche"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "Altre t-shirt"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "Polo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "T-shirt a maniche lunghe"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "T-shirt a righe"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "T-shirt con stampe"
  ],
  [
    "Uomo",
    "Vestiti",
    "Camicie e t-shirt",
    "T-shirt",
    "T-shirt semplici"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Abiti da sposo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Altri completi e blazer"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Completi pantalone"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Giacche e blazer"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Panciotti"
  ],
  [
    "Uomo",
    "Vestiti",
    "Completi e blazer",
    "Pantaloni da completo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Costumi da bagno"
  ],
  [
    "Uomo",
    "Vestiti",
    "Costumi e vestiti speciali"
  ],
  [
    "Uomo",
    "Vestiti",
    "Jeans",
    "Jeans skinny"
  ],
  [
    "Uomo",
    "Vestiti",
    "Jeans",
    "Jeans slim fit"
  ],
  [
    "Uomo",
    "Vestiti",
    "Jeans",
    "Jeans straight fit"
  ],
  [
    "Uomo",
    "Vestiti",
    "Jeans",
    "Jeans strappati"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Altro"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Cardigan"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Felpe con zip"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Felpe e felpe con cappuccio"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni con scollo a V"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni dolcevita"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni lunghi"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Maglioni senza maniche"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Pullover"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Pullover a maglia spessa"
  ],
  [
    "Uomo",
    "Vestiti",
    "Maglioni e pullover",
    "Pullover girocollo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloncini",
    "Altri pantaloncini"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloncini",
    "Pantaloncini cargo"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloncini",
    "Pantaloncini chino"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloncini",
    "Pantaloncini in denim"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Altro"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni a gamba larga"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni capri"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni chino"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni della tuta"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni sartoriali"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pantaloni",
    "Pantaloni skinny"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pigiama",
    "Completi pigiama"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pigiama",
    "Maglia del pigiama"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pigiama",
    "Pantaloni del pigiama"
  ],
  [
    "Uomo",
    "Vestiti",
    "Pigiama",
    "Pigiama intero"
  ]
];

function evaSuggestCategory(listing, fallback = "Varie") {
  const haystack = evaNormalize([listing.title, listing.description, listing.sourceCategory, listing.sourceCondition].filter(Boolean).join(" "));
  const ranked = EVA_CATEGORY_RULES
    .map((rule, index) => ({ rule, index, score: rule.words.reduce((score, word) => score + (haystack.includes(evaNormalize(word)) ? 1 : 0), 0) * (rule.priority || 1) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const path = [...(ranked[0]?.rule.path || [fallback])];
  if (path[0] === "Donna" && /\b(uomo|uomini|men|mens|man|maschile)\b/.test(haystack)) return [...(ranked[0].rule.man || path)];
  return path;
}

function evaMapCondition(value = "") {
  const text = evaNormalize(value);
  if (/new with tags|nuovo con cartellino|new in box|brand new/.test(text)) return "Nuovo con cartellino";
  if (/new|nuovo|unopened|open box/.test(text)) return "Nuovo senza cartellino";
  if (/like new|very good|come nuovo|ottim/.test(text)) return "Ottime";
  if (/acceptable|fair|discret/.test(text)) return "Discrete";
  if (/good|used|pre owned|usato|buon/.test(text)) return "Buone";
  return "Buone";
}

const EVA_SUBITO_CATEGORY_CODE_RULES = [
  {
    code: 14,
    path: ["Tutto per la casa", "Arredamento e Casalinghi"],
    words: ["tutto per la casa", "arredamento", "casalinghi", "casa", "arredo", "mobile", "mobili", "divano", "tavolo", "sedia", "lampada", "cucina", "quadro", "decorazione"]
  }
];

function evaSubitoCategoryCode(categoryPath = [], item = {}) {
  const haystack = evaNormalize([
    ...(Array.isArray(categoryPath) ? categoryPath : [categoryPath]),
    item.title,
    item.description,
    item.sourceCategory
  ].filter(Boolean).join(" "));
  return EVA_SUBITO_CATEGORY_CODE_RULES.find(rule =>
    rule.words.some(word => haystack.includes(evaNormalize(word)))
  )?.code || "";
}

function evaSubitoInsertUrl(categoryPath = [], item = {}, extra = {}) {
  const code = evaSubitoCategoryCode(categoryPath, item);
  const url = new URL(code ? "https://inserimento.subito.it/" : "https://www.subito.it/vendere/");
  if (code) {
    url.searchParams.set("category", code);
    url.searchParams.set("from", "vendere");
  }
  for (const [key, value] of Object.entries(extra || {})) url.searchParams.set(key, value);
  return url.toString();
}

function evaVintedCategoryPaths() {
  const unique = new Map();
  for (const path of EVA_VINTED_CATEGORY_PATHS) unique.set(path.join(" > "), [...path]);
  return [...unique.values()].sort((a, b) => a.join(" ").localeCompare(b.join(" "), "it"));
}

function evaNormalize(value = "") {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Categorie usate dalle regole (nomi del catalogo Vinted di oggi): servono
// alla scelta «Categoria per tutti» di Duo AI. Anche per chi importa questo
// file come modulo (l'app di DuoFind).
function evaRuleCategoryPaths() {
  const unique = new Map();
  for (const rule of EVA_CATEGORY_RULES) {
    for (const path of [rule.path, rule.man]) if (Array.isArray(path) && path.length) unique.set(path.join(" > "), true);
  }
  return [...unique.keys()].sort((a, b) => a.localeCompare(b, "it"));
}
globalThis.evaRuleCategoryPaths = evaRuleCategoryPaths;
