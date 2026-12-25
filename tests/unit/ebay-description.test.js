// La descrizione eBay: solo quella del venditore. Le pagine sono ricostruite con
// la struttura di itm.ebaydesc.com; i contenuti sono inventati.
import { describe, assert } from '../lib/harness.js';
import { sellerDescription } from '../../app/js/services/ebay-description.js';
import { descriptionFromPage as descriptionPageText, listingDescription, sellerNoteFromPage, descriptionWithNote } from '../../app/js/import/ebay-page.js';
import { queueItemFromListing, needsEnrichment } from '../../app/js/services/vinted-package.js';

const PAGE = `<!DOCTYPE html><html><head><title>eBay</title><style>p{color:red}</style></head>
<body><script>var t = "Item Description from Seller";</script><!--m--><div data-testid=x-item-description-child class=x-item-description-child>
<h3><b>Descrizione</b></h3><h3><p>Volume di prova della collana "Tex".</p></h3>
<h3><b>Scheda Tecnica</b></h3><ul><li><p><b>Autore:</b> Mario Rossi</p></li><li><p><b>Numero:</b> N&deg; 17</p></li></ul>
<div>Disponibile anche su eBay.</div><p>.</p><hr>
<h2><strong>ℹ️ NOTE</strong></h2><p>Le foto si riferiscono al libro in vendita.</p></div><!--/m--><script>x()</script></body></html>`;

const EXPECTED = 'Volume di prova della collana "Tex".\n\nScheda Tecnica\n\nAutore: Mario Rossi\n\nNumero: N° 17\n\nDisponibile anche.';

describe('Descrizione eBay: solo quella del venditore', (it) => {
  it('dalla pagina della descrizione: senza «eBay», titolo «Descrizione» e Note', () => {
    assert.equal(descriptionPageText(PAGE), EXPECTED);
  });

  it('modello classico (ds_div) e pagina senza riquadro', () => {
    assert.equal(descriptionPageText('<html><head><title>eBay</title></head><body><div id="ds_div"><div>Vaso blu<br>alto 30 cm</div></div><div>Altro</div></body></html>'), 'Vaso blu\nalto 30 cm');
    assert.equal(descriptionPageText('<html><head><title>eBay</title></head><body><p>Vaso blu</p></body></html>'), 'Vaso blu');
  });

  it('riquadro vuoto o pagina di controllo: niente descrizione', () => {
    assert.equal(descriptionPageText('<html><head><title>eBay</title></head><body><div class="x-item-description-child"> </div></body></html>'), '');
    assert.equal(descriptionPageText('<html><body>Pardon Our Interruption</body></html>'), '');
  });

  it('copie già salvate: quella buona si ripulisce, il testo di eBay si scarta', () => {
    assert.equal(sellerDescription('eBay\nDescrizione\nBuon volume.\n\nℹ️ NOTE\nFoto reali.'), 'Buon volume.');
    assert.equal(sellerDescription('eBay div> - Volume completo.'), 'Volume completo.');
    assert.equal(sellerDescription('eBay Informazioni sull\'oggetto Numero oggetto eBay: 1 Piego di libri'), '');
    assert.equal(sellerDescription('Le migliori offerte per Libro sono su eBay ✓ Confronta prezzi e caratteristiche di prodotti nuovi e usati'), '');
    assert.equal(sellerDescription('Note: dedica a penna.\nBuono stato.'), 'Note: dedica a penna.\nBuono stato.', 'una frase che inizia con «Note» resta');
  });

  it('nella coda per Vinted la descrizione è pulita; il testo di eBay si rilegge', () => {
    const l = { id: 'ebay:111122223333', platform: 'ebay', externalId: '111122223333', title: 'Vaso blu', description: 'eBay\nDescrizione\nVaso blu.', photos: [{ url: 'a' }, { url: 'b' }] };
    assert.equal(queueItemFromListing(l).description, 'Vaso blu.');
    assert.ok(!needsEnrichment(l));
    const junk = { ...l, description: 'Le migliori offerte per Vaso sono su eBay' };
    assert.equal(queueItemFromListing(junk).description, '');
    assert.ok(needsEnrichment(junk));
  });
});

// Casi presi da annunci veri: modello scritto male, solo condizioni di vendita.
describe('Descrizione eBay: modelli del venditore', (it) => {
  const page = (body) => `<html><head><title>eBay</title></head><body><div class=x-item-description-child>----------------div>-</div><div>-</div>${body}</body></html>`;
  it('legge il testo uscito dal riquadro e toglie il residuo «div»', () => {
    assert.equal(descriptionPageText(page('<div>Romanzo del 1965, copertina flessibile.</div>')), 'Romanzo del 1965, copertina flessibile.');
    assert.equal(sellerDescription('-div>-'), '');
  });
  it('solo spedizione e pagamenti: niente descrizione, si usa il titolo', () => {
    const terms = "L'OGGETTO IN FOTO E' CIO' CHE RICEVERETE\nSPEDIZIONE COME DA ANNUNCIO\nPAGAMENTO SICURO TRAMITE PAYPAL";
    assert.equal(sellerDescription(terms), '');
    assert.equal(listingDescription(terms, "L'oro di Napoli - Bompiani"), "L'oro di Napoli - Bompiani");
    assert.equal(listingDescription('', 'Titolo'), '');
  });
  it('toglie intestazioni e tutto ciò che segue «Spedizione»', () => {
    const text = '📚 DESCRIZIONE GENERALE DEL LIBRO\nDescrizione\nBel romanzo.\nDescrizione: rilegato.\n📦 SPEDIZIONE\nCorriere 6,50\nℹ️ NOTE\nFoto reali.';
    assert.equal(sellerDescription(text), 'Bel romanzo.\nrilegato.');
    assert.equal(sellerDescription('Condizioni\nBuone, spedizione curata.'), 'Condizioni\nBuone, spedizione curata.');
  });
});

describe('Descrizione eBay: spedizione e contatti scritti in altri modi', (it) => {
  it('il modello con le sole condizioni non diventa la descrizione', () => {
    const terms = 'Sono disponibile ad ogni tipo di spedizione a carico del compratore\nPosta Prioritaria 4 o piego di libri: Sconsigliato';
    assert.equal(sellerDescription(terms), '');
    assert.equal(listingDescription(terms, 'Domani sul secondo canale'), 'Domani sul secondo canale');
  });
  it('toglie la sola frase di spedizione, pagamento o contatto', () => {
    assert.equal(sellerDescription('Carte in buono stato. Per informazioni contattatemi al 3330000000 anche whatsapp.\nLe spese di spedizione sono a carico vostro.\nOriginali.'), 'Carte in buono stato.\n\nOriginali.');
    assert.equal(sellerDescription('Moneta del 1997.\nREGOLAMENTO\n- effettuo le spedizioni entro 3 giorni.'), 'Moneta del 1997.');
  });
  it('lascia i libri che parlano di spedizioni o del Corriere', () => {
    const text = 'La spedizione di Scott al Polo Sud.\nIl meglio del Corriere dei Piccoli.\nArticoli usciti con il Corriere della Sera. ISBN 9788804668237';
    assert.equal(sellerDescription(text), text);
  });
});

const pageWithNote = (values) => `<script>{"sellerNotes":{"_type":"LabelsValues","labels":[{"textSpans":[{"text":"Note del venditore"}]}],"values":${values}}}</script>`;

describe('Nota del venditore sotto il titolo', (it) => {
  it('legge la nota intera, anche se sulla pagina è troncata', () => {
    const long = pageWithNote('[{"_type":"ExpandableTextualDisplayBlock","textualDisplays":[{"_type":"TextualDisplay","textSpans":[{"_type":"TextSpan","text":"“ha le pagine leggermente  ingiallite causa del tempo ,la copertina presenta segni di usura come da foto”"}]}]}]');
    assert.equal(sellerNoteFromPage(long), 'ha le pagine leggermente ingiallite causa del tempo, la copertina presenta segni di usura come da foto');
    const short = pageWithNote('[{"_type":"TextualDisplay","textSpans":[{"_type":"TextSpan","text":"\\u201ctutto in ottimo stato come da foto\\u201d"}]}]');
    assert.equal(sellerNoteFromPage(short), 'tutto in ottimo stato come da foto');
    assert.equal(sellerNoteFromPage('<p>nessuna nota</p>'), '');
  });

  it('la aggiunge solo agli annunci senza descrizione', () => {
    const title = 'Segretissimo N 243 - Operazione Sole Nero - Jansen';
    const full = descriptionWithNote(title, title, 'ha le pagine leggermente ingiallite causa del tempo');
    assert.equal(full, `${title}\nHa le pagine leggermente ingiallite causa del tempo.`);
    assert.equal(descriptionWithNote('Romanzo in ottimo stato.', title, 'pagine ingiallite'), 'Romanzo in ottimo stato.');
    assert.equal(descriptionWithNote(title, title, ''), title);
    assert.equal(descriptionWithNote(title, title, 'spedizione con corriere o piego di libri'), title);
    assert.equal(descriptionWithNote('', title, 'pagine ingiallite'), '');
    // La copia già completa resta così anche quando il modulo la rilegge.
    assert.equal(listingDescription(full, title), full);
  });
});
