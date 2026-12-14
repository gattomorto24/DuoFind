// Annunci di prova con titoli come quelli veri dell'utente (descrizioni
// inventate). `expect`: l'ultima voce della categoria attesa, oppure "" se
// il pilota deve saltarlo e farla scegliere a mano.
export default [
  { title: 'Royal COPENHAGEN Lotus LOTOS cristallo posacenere', description: 'Posacenere in cristallo Royal Copenhagen, serie Lotus.', price: '25', expectBrand: 'Royal Copenhagen', expect: 'Posacenere' },
  { title: 'italtel spillo telefono anni 90 design modernariato vintage rosa', description: 'Telefono fisso Italtel modello Spillo, colore rosa.', price: '30', expectBrand: 'Annuncio senza brand', expect: 'Telefoni fissi' },
  { title: 'lampada fiorentina ceramica vintage', description: 'Lampada fiorentina in ceramica dipinta a mano, anni 70.', price: '40', expectBrand: 'Annuncio senza brand', expect: 'Lampadari|Lampade da tavolo|Illuminazione da parete' },
  { title: 'tre rose roberto moroni brandy bottiglia antica sigillata', description: 'Bottiglia di brandy sigillata, da collezione.', price: '35', expect: '' },
  { title: 'alexander aqva di vita jaguar xj grappa 500ml 38%', description: 'Grappa in bottiglia a forma di auto.', price: '45', expect: '' },
  { title: 'MARIO SCHIFANO (1934-1998) Piatto in ceramica policroma', description: 'Piatto decorativo in ceramica, firmato.', price: '120', expect: 'Piatti' },
  { title: "OTTAVIANI quadro sacro bassorilievo su lastra d'argento 925 Madonna con Bambino", description: 'Quadretto sacro in argento 925 con cornice in legno.', price: '60', expectBrand: 'OTTAVIANI', expect: 'Dipinti|Sculture e statuette' },
  { title: 'Peter De Wint SICILIAN SCENERY Riproduzione', description: 'Riproduzione a stampa di un acquerello.', price: '15', expect: 'Poster e stampe' },
  { title: 'ENCICLOPEDIA I MAESTRI DEL COLORE circa 170 FASCICOLI', description: 'Collana completa di fascicoli Fabbri editori.', price: '50', expect: 'Riviste' },
  { title: 'statuina capodimonte porcellana pastorella', description: 'Statuina in porcellana di Capodimonte, perfetta.', price: '45', expectBrand: 'Capodimonte', expect: 'Sculture e statuette' },
  { title: 'vaso murano vetro soffiato blu', description: 'Vaso in vetro di Murano soffiato a mano.', price: '70', expectBrand: 'Murano', expect: 'Vasi' },
  { title: 'servizio 6 tazzine caffè porcellana richard ginori', description: 'Sei tazzine da caffè con piattini.', price: '40', expectBrand: 'Richard Ginori', expect: 'Tazze e tazzine' },
  { title: 'Felpa Nike uomo con cappuccio grigia taglia L', description: 'Felpa Nike con cappuccio, usata poche volte.', price: '20', expectBrand: 'Nike', expect: 'Felpe e felpe con cappuccio|Felpe con cappuccio' },
  { title: 'LEGO Star Wars 75192 Millennium Falcon completo', description: 'Set LEGO completo di istruzioni.', price: '400', expectBrand: 'LEGO', expect: 'Costruzioni e blocchetti|Lego|LEGO' },
  { title: 'Cuffie Sony WH-1000XM4 nere wireless', description: 'Cuffie Sony con cancellazione del rumore.', price: '150', expectBrand: 'Sony', expect: 'Cuffie e auricolari|Cuffie' },
  { title: 'Romanzo Il nome della rosa Umberto Eco Bompiani', description: 'Romanzo in buone condizioni.', price: '8', expect: 'Narrativa|Letteratura e narrativa' },
  { title: 'Orologio da polso Casio vintage digitale', description: 'Orologio Casio funzionante.', price: '25', expectBrand: 'Casio', expect: 'Orologi' },
  { title: 'Carte Pokemon lotto 50 carte', description: 'Lotto di carte Pokemon assortite.', price: '15', expect: 'Lotti di carte collezionabili|Carte collezionabili singole' },
];
