// Test della lettura delle pagine (estensione). Le pagine sono ricostruite qui
// con la stessa struttura osservata su ebay.it e vinted.it (dati JSON-LD
// schema.org ed elementi principali); i contenuti sono inventati.
import { describe, assert } from '../lib/harness.js';
import { ebayItemPage } from '../lib/listing-pages.js';

async function loadExtractors() {
  if (globalThis.DuoFindExtract) return globalThis.DuoFindExtract;
  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '../extension/content/extractors.js';
    s.onload = resolve; s.onerror = () => reject(new Error('extractors.js non caricato'));
    document.head.append(s);
  });
  return globalThis.DuoFindExtract;
}

const doc = (html) => new DOMParser().parseFromString(html, 'text/html');
const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;

const EBAY_ITEM = `<html><head>${ld({ '@context': 'https://schema.org', '@type': 'ItemPage', url: 'https://www.ebay.it/itm/111122223333' })}
${ld({ '@type': 'Product', '@context': 'https://schema.org', name: 'Scarpe Running Prova 45 blu taglia 43', image: [{ '@type': 'ImageObject', url: 'https://i.ebayimg.com/images/g/AAA1/s-l1600.jpg' }, { '@type': 'ImageObject', url: 'https://i.ebayimg.com/images/g/BBB2/s-l1600.jpg' }],
    offers: { '@type': 'Offer', priceCurrency: 'EUR', price: '59.90', itemCondition: 'https://schema.org/UsedCondition' }, brand: { '@type': 'Brand', name: 'Prova' } })}</head>
<body><h1 class="x-item-title__mainTitle"><span class="ux-textspans ux-textspans--BOLD">Scarpe Running Prova 45 blu taglia 43</span></h1>
<div class="x-price-primary"><span>EUR 59,90</span></div>
<div class="ux-image-carousel-item"><img src="https://i.ebayimg.com/images/g/AAA1/s-l500.webp"></div>
<iframe id="desc_ifr" src="https://itm.ebaydesc.com/itmdesc/111122223333?t=0"></iframe>
<dl class="ux-layout-section-evo__item"><div class="ux-layout-section-evo__col"><dt class="ux-labels-values__labels">Colore</dt><dd class="ux-labels-values__values">Blu</dd></div>
<div class="ux-layout-section-evo__col"><dt class="ux-labels-values__labels">Taglia</dt><dd class="ux-labels-values__values">43</dd></div></dl></body></html>`;

const VINTED_ITEM = `<html><head>${ld({ '@type': 'Product', name: 'Gonna a pieghe', description: 'Gonna corta', image: 'https://images1.vinted.net/t/01_abc/f800/1.webp?s=x', brand: { '@type': 'Brand', name: 'Marca Prova' },
    offers: { '@type': 'Offer', url: 'https://www.vinted.it/items/555-gonna', priceCurrency: 'EUR', price: 12, itemCondition: 'UsedCondition' }, color: 'Verde' })}</head>
<body><div data-testid="item-photo-1"><img data-testid="item-photo-1--img" src="https://images1.vinted.net/t/01_abc/f800/1.webp?s=x"></div>
<div data-testid="item-photo-2"><img src="https://images1.vinted.net/t/02_def/f800/2.webp?s=y"></div>
<div data-testid="item-price"><p>12,00&nbsp;€</p></div>
<div class="details-list__item" data-testid="item-attributes-size"><div class="details-list__item-value"><span>Taglia</span></div><div class="details-list__item-value">S / 36</div></div>
<div class="details-list__item" data-testid="item-attributes-status"><div class="details-list__item-value"><span>Condizioni</span></div><div class="details-list__item-value">Ottime</div></div>
<div itemprop="description">Gonna corta a pieghe, indossata due volte, nessun difetto.</div></body></html>`;

const VINTED_LIST = `<html><body>
<div data-testid="product-item-id-901"><img data-testid="product-item-id-901--image--img" src="https://images1.vinted.net/t/09_x/310x430/a.webp?s=1" alt="Felpa verde, brand: Marca Uno, condizioni: Ottime, taglia: M, 15.00 €, 16.45 €">
<a data-testid="product-item-id-901--overlay-link" href="/items/901-felpa" title="Felpa verde, brand: Marca Uno, condizioni: Ottime, taglia: M, 15.00 €, 16.45 €"></a></div>
<div data-testid="product-item-id-902"><img data-testid="product-item-id-902--image--img" src="https://images1.vinted.net/t/09_y/310x430/b.webp?s=2" alt="">
<a data-testid="product-item-id-902--overlay-link" href="/items/902-borsa" title="Borsa a mano, brand: Marca Due, condizioni: Nuovo con cartellino, 40.00 €, 42.80 €"></a></div>
<div data-testid="product-item-id-902--favourite"></div></body></html>`;

const EBAY_LIST = `<html><body><ul>
<li class="s-item"><a href="https://www.ebay.it/itm/123456789012?hash=a"><img src="https://i.ebayimg.com/images/g/X1/s-l225.jpg"></a><div class="s-item__title">Nuova inserzione Giacca jeans uomo L</div><span class="s-item__price">EUR 25,00</span></li>
<li class="s-item"><a href="https://www.ebay.it/itm/giacca/223456789012"><img src="https://i.ebayimg.com/images/g/X2/s-l225.jpg"></a><div class="s-item__title">Camicia lino bianca</div><span class="s-item__price">EUR 18,00</span></li>
<li class="s-item"><a href="https://www.ebay.it/itm/123456789012">doppio</a></li></ul></body></html>`;

describe('Estensione: lettura delle pagine', async (it) => {
  const X = await loadExtractors();

  it('riconosce piattaforma e tipo di pagina', () => {
    assert.deepEqual(X.detect('https://www.ebay.it/itm/111122223333?x=1').externalId, '111122223333');
    assert.equal(X.detect('https://www.vinted.it/items/555-gonna').kind, 'item');
    assert.equal(X.detect('https://www.vinted.it/member/1-utente').kind, 'list');
    assert.equal(X.detect('https://example.com').platform, null);
  });

  it('annuncio eBay: dati strutturati, foto, caratteristiche, descrizione separata', () => {
    const r = X.extractItem(doc(EBAY_ITEM), 'https://www.ebay.it/itm/111122223333');
    assert.equal(r.platform, 'ebay');
    assert.equal(r.externalId, '111122223333');
    assert.equal(r.title, 'Scarpe Running Prova 45 blu taglia 43');
    assert.equal(r.price, '59.90');
    assert.equal(r.currency, 'EUR');
    assert.equal(r.brand, 'Prova');
    assert.equal(r.color, 'Blu');
    assert.equal(r.size, '43');
    assert.equal(r.condition, 'Usato');
    assert.ok(r.images.length >= 2);
    assert.equal(new Set(r.images).size, r.images.length, 'la stessa foto in due dimensioni conta una volta');
    assert.equal(r.images.length, 2);
    assert.ok(r.descriptionUrl.includes('itm.ebaydesc.com'));
    assert.equal(r.description, '');
  });
  it('annuncio eBay: tutte le foto della galleria, non solo quelle dei dati strutturati', () => {
    const r = X.extractItem(doc(ebayItemPage('111122223333', { gallery: 18 })), 'https://www.ebay.it/itm/111122223333');
    const own = r.images.filter((u) => /FAKEfoto/.test(u));
    assert.equal(own.length, 18);
    assert.ok(!r.images.some((u) => /ALTRO/.test(u)));
  });
  it('ISBN eBay: letto dalle specifiche del libro, senza usare codici EAN di altri prodotti', () => {
    const page = EBAY_ITEM.replace('</dl>', '<div class="ux-layout-section-evo__col"><dt>ISBN</dt><dd>978-88-04-66823-7</dd></div></dl>');
    assert.equal(X.extractItem(doc(page), 'https://www.ebay.it/itm/111122223333').isbn, '978-88-04-66823-7');
    assert.equal(X.extractItem(doc(EBAY_ITEM), 'https://www.ebay.it/itm/111122223333').isbn, '');
  });

  it('annuncio Vinted: titolo, prezzo, taglia, condizioni, descrizione, foto', () => {
    const r = X.extractItem(doc(VINTED_ITEM), 'https://www.vinted.it/items/555-gonna');
    assert.equal(r.externalId, '555');
    assert.equal(r.title, 'Gonna a pieghe');
    assert.equal(r.price, 12);
    assert.equal(r.size, 'S / 36');
    assert.equal(r.condition, 'Ottime');
    assert.equal(r.color, 'Verde');
    assert.ok(r.description.startsWith('Gonna corta a pieghe'));
    assert.equal(r.images.length, 2);
  });

  it('pagina che non è un annuncio → nessun dato', () => {
    assert.equal(X.extractItem(doc('<html></html>'), 'https://www.vinted.it/catalog'), null);
  });

  it('elenco Vinted (guardaroba): schede visibili', () => {
    const items = X.extractList(doc(VINTED_LIST), 'https://www.vinted.it/member/123-utente');
    assert.equal(items.length, 2);
    assert.equal(items[0].title, 'Felpa verde');
    assert.equal(items[0].brand, 'Marca Uno');
    assert.equal(items[0].size, 'M');
    assert.equal(items[0].price, '15.00 €');
    assert.equal(items[1].condition, 'Nuovo con cartellino');
    assert.ok(items[0].images[0].includes('vinted.net'));
  });

  it('elenco eBay: schede visibili, senza doppioni', () => {
    const items = X.extractList(doc(EBAY_LIST), 'https://www.ebay.it/sch/i.html?_ssn=prova');
    assert.equal(items.length, 2);
    assert.equal(items[0].title, 'Giacca jeans uomo L');
    assert.equal(items[0].price, 'EUR 25,00');
    assert.equal(items[1].externalId, '223456789012');
  });
});
