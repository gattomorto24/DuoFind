import { describe, assert } from '../lib/harness.js';
import { normalizeText, rawTokens, analyzeText, buildIdf, titleSimilarity, descriptionSimilarity, compareAttributes, termFreq, shingles } from '../../app/js/engine/text.js';
import { parsePrice, priceSimilarity, detectCurrency } from '../../app/js/engine/price.js';

const model = (...titles) => buildIdf(titles.map((t) => analyzeText(t).tokens));
const tsim = (a, b, extra = []) => {
  const m = model(a, b, ...extra);
  return titleSimilarity(analyzeText(a).tokens, analyzeText(b).tokens, m).score;
};
const desc = (s) => { const t = analyzeText(s).tokens; return { tokens: t, tf: termFreq(t), shingles: shingles(t) }; };

describe('Testo: normalizzazione e attributi', (it) => {
  it('normalizza accenti, maiuscole e punteggiatura', () => {
    assert.equal(normalizeText('Maglione  VERDE – Taglia M!'), 'maglione verde taglia m');
    assert.equal(normalizeText('Scarpe Città N° 42,5'), normalizeText('scarpe citta n 42.5'));
  });
  it('estrae marca, taglia, colore e modello', () => {
    const a = analyzeText('Air Max Nike 270 nere numero 42');
    assert.includes(a.brands, 'nike');
    assert.includes(a.sizes, 'eu:42');
    assert.includes(a.colors, 'nero');
    assert.includes(a.models, '270');
  });
  it('riconosce taglie in lettere e jeans', () => {
    assert.includes(analyzeText('Felpa Adidas tg XL').sizes, 'letter:XL');
    assert.includes(analyzeText('Nike Air Max 270 nere 42').sizes, 'eu:42', 'numero finale = taglia');
    assert.equal(analyzeText('Obiettivo Canon 50 mm').sizes.length, 0, '50 mm non è una taglia');
    assert.includes(analyzeText('Jeans Levis 501 W32 L34').sizes, 'waist:32');
  });
  it('usa i campi strutturati (marca/taglia/colore) come attributi', () => {
    const a = analyzeText('Giacca invernale', { extraBrand: 'The North Face', extraSize: 'M', extraColor: 'Blu' });
    assert.includes(a.brands, 'the north face');
    assert.includes(a.sizes, 'letter:M');
    assert.includes(a.colors, 'blu');
  });
  it('non scambia gli anni per taglie o modelli', () => {
    const a = analyzeText('Borsa vintage 1998 pelle');
    assert.equal(a.sizes.length, 0);
    assert.ok(!a.models.includes('1998'));
  });
});

describe('Testo: pulizia e varianti (casi di un archivio reale)', (it) => {
  it('ignora il testo dei link di eBay copiato negli annunci, anche troncato', () => {
    const tok = (s) => rawTokens(s).join(' ');
    assert.equal(tok('Gioco viene aperta una nuova finestra o scheda di seconda man'), 'gioco');
    assert.equal(tok('Carte gioco viene aperta una nu'), 'carte gioco');
    assert.equal(tok('Poker viene aperta una nuova finest'), 'poker');
    assert.equal(tok('Item opens in a new window or tab'), 'item');
    assert.equal(tok('Testo. Viene aperta una nuova finestra o scheda. Altro testo lungo con molte parole dopo'), 'testo altro testo lungo con molte parole dopo');
    // frasi vere che contengono le stesse parole restano
    assert.equal(tok('La scatola viene aperta solo per le foto'), 'la scatola viene aperta solo per le foto');
    assert.equal(tok('Zounama viene smascherato'), 'zounama viene smascherato');
  });
  it('unità attaccate ai numeri: 22cm = 22 cm, 128GB = 128 gb', () => {
    assert.equal(normalizeText('Altezza 22cm, 128GB'), 'altezza 22 cm 128 gb');
  });
  it('stessa linea di prodotto ma varianti diverse → conflitto di codice', () => {
    const a = analyzeText('Matita Koh-i-noor Hardmuth 1500 7B nuova');
    const b = analyzeText('Matita Koh-i-noor Hardmuth 1500 5B nuova');
    assert.ok(compareAttributes(a, b).modelConflict, 'codici 7b / 5b');
    const c = analyzeText('iPhone 15 128GB nero'); const d = analyzeText('iPhone 15 256 GB nero');
    assert.ok(compareAttributes(c, d).modelConflict, '128 / 256 GB');
    const e = analyzeText('Lego 75192 Millennium Falcon 7541 pezzi'); const f = analyzeText('Lego Star Wars 75192 UCS');
    assert.equal(compareAttributes(e, f).modelConflict, null, 'un codice in più da una sola parte non è un conflitto');
  });
});

describe('Testo: similarità dei titoli', (it) => {
  it('esempio della specifica: stesso prodotto con parole in ordine diverso', () => {
    const s = tsim('Air Max Nike 270 nere numero 42', 'Scarpe Nike nere Air Max 270 taglia 42',
      ['Felpa Adidas grigia M', 'Jeans Levis 501 blu', 'Borsa Gucci nera', 'Nike Air Force 1 bianche 43']);
    assert.atLeast(s, 0.75, `similarità ${s}`);
  });
  it('sinonimi e plurali italiani', () => {
    const s = tsim('Maglione lana rosso donna', 'Pullover di lana rossa da donna', ['Giacca pelle nera', 'Scarpe Nike 42']);
    assert.atLeast(s, 0.6, `similarità ${s}`);
  });
  it('titoli di prodotti diversi restano lontani', () => {
    const s = tsim('Air Max Nike 270 nere numero 42', 'Borsa Michael Kors in pelle marrone', ['Felpa Adidas grigia M']);
    assert.atMost(s, 0.2, `similarità ${s}`);
  });
  it('confronto attributi: taglia e marca in conflitto', () => {
    const a = analyzeText('Nike Air Max 270 nere 42');
    const b = analyzeText('Nike Air Max 270 nere 44.5');
    const c = analyzeText('Adidas Ultraboost nere 42');
    assert.ok(compareAttributes(a, analyzeText('Nike Air Max 270 nere taglia 44')).sizeConflict, 'taglia 42 vs 44');
    assert.ok(compareAttributes(a, b).sizeConflict, 'taglia 42 vs 44.5');
    assert.ok(compareAttributes(a, c).brandConflict, 'nike vs adidas');
    assert.ok(!compareAttributes(a, analyzeText('Scarpe Jordan nere n 42')).brandConflict, 'nike e jordan sono compatibili');
  });
  it('descrizioni riformulate ma simili', () => {
    const m = buildIdf([analyzeText('scarpe usate poco').tokens]);
    const r = descriptionSimilarity(
      desc('Scarpe Nike Air Max 270 usate pochissimo, nessun difetto, spedisco con scatola originale. Suola perfetta.'),
      desc('Nike Air Max 270, usate pochissimo e senza difetti. Spedizione con la scatola originale, suola in perfette condizioni.'), m);
    assert.atLeast(r.score, 0.45, `similarità ${r.score}`);
  });
});

describe('Prezzi', (it) => {
  it('legge formati italiani e internazionali', () => {
    assert.equal(parsePrice('38,00 €'), 3800);
    assert.equal(parsePrice('EUR 1.250,50'), 125050);
    assert.equal(parsePrice('1,250.50'), 125050);
    assert.equal(parsePrice('30'), 3000);
    assert.equal(parsePrice(12.5), 1250);
    assert.equal(parsePrice('€ 1.250'), 125000);
    assert.equal(parsePrice(''), null);
    assert.equal(parsePrice('gratis'), null);
  });
  it('riconosce la valuta', () => {
    assert.equal(detectCurrency('12,00 €'), 'EUR');
    assert.equal(detectCurrency('£ 10'), 'GBP');
    assert.equal(detectCurrency('10'), null);
  });
  it('30 € e 38 € restano compatibili (il prezzo non è decisivo)', () => {
    const s = priceSimilarity(3000, 3800);
    assert.atLeast(s, 0.5, `similarità ${s}`);
    assert.equal(priceSimilarity(3000, 3200), 1);
    assert.equal(priceSimilarity(3000, null), null);
    assert.equal(priceSimilarity(3000, 3000, 'EUR', 'GBP'), null);
  });
});
