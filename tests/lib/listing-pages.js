// Pagine di annunci sintetiche (dati inventati) con la stessa struttura delle
// pagine reali di Vinted e eBay osservate a dicembre 2026: JSON-LD Product,
// dati Next.js di Vinted dentro stringhe JavaScript (virgolette con \"),
// dati della pagina eBay con "listingStatus" accanto a "listingId".

const pad = (n) => `<div class="filler">${'x'.repeat(n)}</div>`;
const esc = (s) => s.replace(/"/g, '\\"');

// ---------------------------------------------------------------- Vinted

export function vintedItemPage(id, {
  title = 'Libro finto - Autore inventato', price = '5.00', availability = 'InStock',
  closed = false, reserved = false, hidden = false, draft = undefined, withJsonLd = true, photos = 0,
} = {}) {
  // Elenco completo delle foto nei dati della pagina (il JSON-LD ne ha una sola).
  const photo = (item, n) => ({
    dominant_color_opaque: '#AAAAAA', id: `01_fake${item}_${n}`, is_main: n === 1,
    thumbnails: [{ type: 'thumb70x100', url: `https://images1.vinted.net/t/01_fake${item}_${n}/70x100/${n}.webp?s=t` }],
    url: `https://images1.vinted.net/t/01_fake${item}_${n}/f800/${n}.webp?s=abc${n}`,
    full_size_url: `https://images1.vinted.net/tc/01_fake${item}_${n}/${n}.webp?s=full`,
  });
  const list = Array.from({ length: photos }, (_, k) => photo(id, k + 1));
  const ld = withJsonLd ? `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Product', name: title,
    image: [`https://images1.vinted.net/t/01_fake${id}/f800/1.webp?s=abc`],
    offers: { '@type': 'Offer', price, priceCurrency: 'EUR', availability, url: `https://www.vinted.it/items/${id}-libro-finto` },
  })}</script>` : '';
  const gallery = esc(JSON.stringify({ data: { accessibility_label: title, is_closed: closed, item_id: id, photos: list } }));
  const sidebar = esc(JSON.stringify({ data: { can_buy: !closed, instant_buy: true, is_hidden: hidden, is_reserved: reserved, item_id: id, ...(draft === undefined ? {} : { is_draft: draft }) } }));
  // Altri annunci mostrati nella pagina, con stato diverso: non devono contare.
  const others = esc(JSON.stringify({ items: [{ id: '4199999999', is_closed: true, is_reserved: true, is_hidden: true, photos: [photo('4199999999', 1), photo('4199999999', 2), photo('4199999999', 3), photo('4199999999', 4), photo('4199999999', 5)] }] }));
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>${title} | Vinted</title>${ld}</head><body>
    <div data-testid="item-page-summary-plugin"></div>${closed ? '' : '<button data-testid="item-buy-button">Compra</button>'}
    <script>self.__next_f.push([1,"b2:[\\"$\\",\\"$L13a\\",null,${gallery}]\\n"])</script>
    ${pad(800)}
    <script>self.__next_f.push([1,"c1:${sidebar}\\n"])</script>
    ${pad(4000)}
    <script>self.__next_f.push([1,"d4:${others}\\n"])</script>
  </body></html>`;
}

export const vintedNotFoundPage = () => `<!DOCTYPE html><html><head><title></title></head><body>
  <div data-testid="page-not-found"><h1>Page not found</h1><p>The page you were looking for could not be found.</p></div></body></html>`;

export const vintedTooManyRequests = () => '<html><head><title>429 Too Many Requests</title></head><body><h1>Too Many Requests</h1></body></html>';

export const captchaPage = () => `<html><head><title>vinted.it</title><style>#cmsg{animation: A 1.5s;}</style></head><body>
  <script>var dd={'rt':'c','cid':'AHrlqAAAAAMA','hsh':'0000','t':'fe','s':1,'e':'x','host':'geo.captcha-delivery.com'}</script>
  <script src="https://ct.captcha-delivery.com/c.js"></script></body></html>`;

// ---------------------------------------------------------------- eBay

export const ebayPhoto = (n) => `https://i.ebayimg.com/images/g/FAKEfoto${String(n).padStart(4, '0')}/s-l1600.jpg`;

// Galleria com'è nell'HTML di eBay: attributi senza virgolette, ogni foto due
// volte (miniature e vista grande), totale nell'alt. Sotto, foto di altri oggetti.
function ebayGallery(total) {
  if (!total) return '';
  const item = (n, small) => `<${small ? 'button' : 'div'} class="ux-image-carousel-item ${small ? 'image-treatment' : 'active image'}" data-idx=${n - 1}><img alt="Lampada > finta - Foto ${n} di ${total}" data-zoom-src=${ebayPhoto(n)} src=https://i.ebayimg.com/images/g/FAKEfoto${String(n).padStart(4, '0')}/s-l${small ? 140 : 500}.jpg loading=lazy></${small ? 'button' : 'div'}>`;
  const list = (small) => Array.from({ length: total }, (_, k) => item(k + 1, small)).join('');
  return `<div data-testid=x-photos>${list(true)}${list(false)}</div>
    <div class="simili"><img alt="Altro oggetto" src=https://i.ebayimg.com/images/g/ALTROOGGETTO1/s-l500.jpg><img alt="Altro oggetto" data-zoom-src=https://i.ebayimg.com/images/g/ALTROOGGETTO2/s-l1600.jpg></div>`;
}

/** Documento di itm.ebaydesc.com: `body` è l'HTML del venditore, null = nessuna descrizione. */
export function ebayDescriptionPage(body) {
  const box = body === null ? '' : `<div data-marko-key="@container s0-2-12" class=x-item-description-child data-testid=x-item-description-child>${body}</div>`;
  return `<!DOCTYPE html><html lang=it><head><meta charset=utf-8><title>eBay</title><style>body{margin:0}</style></head><body><!--M_12345678#s0-0-0-->
    <div class=ds>${box}<!--M_12345678/--></div><!--M_99999999/-->
    <script>$MC=(window.$MC||[]).concat({"title":"Item Description from Seller","subTitle":"Seller provided item description","content":"copia nei dati"})</script></body></html>`;
}

export function ebayItemPage(id, {
  title = 'Lampada da tavolo finta in ottone', price = '12.5', availability = 'https://schema.org/InStock',
  listingStatus = 'ACTIVE', outOfStock = false, seller = 'venditore_finto', withJsonLd = true, gallery = 0,
} = {}) {
  const ld = withJsonLd ? `<div class="vim x-seo-structured-data" data-testid=x-seo-structured-data><script type=application/ld+json>
      ${JSON.stringify({
    '@type': 'Product', '@context': 'https://schema.org', name: title,
    image: [{ '@type': 'ImageObject', url: 'https://i.ebayimg.com/images/g/FAKEaaaaBBBBcccc/s-l1600.jpg', height: '1600px', width: '1600px' },
      { '@type': 'ImageObject', url: 'https://i.ebayimg.com/images/g/FAKEddddEEEEffff/s-l1600.jpg' }],
    offers: { '@type': 'Offer', url: `https://www.ebay.it/itm/${id}`, itemCondition: 'https://schema.org/UsedCondition', availability, priceCurrency: 'EUR', price },
  })}</script></div>` : '';
  const model = JSON.stringify({ enableAuctionRefresh: false, isHighBidder: false, marketplaceListedOn: 'EBAY_IT', listingLocale: 'it_IT', listingStatus, productId: '44387382', singleSkuOutOfStock: outOfStock, immediatePay: false, sellerUserName: seller, listingId: id, bidCount: 0 });
  return `<!DOCTYPE html><html lang="it"><head><meta charset="utf-8"><title>${title} | eBay</title></head><body>
    ${ld}${ebayGallery(gallery)}${pad(500)}<script>$MC=(window.$MC||[]).concat(${model})</script>
    <a href="https://www.ebay.it/itm/${id}">link</a>${pad(1000)}
    <script>var other={"listingStatus":"ENDED","listingId":"999999999999"}</script></body></html>`;
}

export const ebayNotFoundPage = () => `<!DOCTYPE html><html><head><title> | eBay</title></head><body>
  <div data-testid="dp-error-banner-container-undefined"><h2>Abbiamo cercato ovunque!</h2><p>Sembra che la pagina che stai cercando non è disponibile.</p></div></body></html>`;

export const ebayProductPage = () => '<!DOCTYPE html><html><head><title>Pinza freno finta | Acquisti Online su eBay</title></head><body><h1>Pinza freno finta</h1></body></html>';

// ---------------------------------------------------------------- Elenco del venditore eBay

function sellerCard(id, { title, price = 'EUR 10,00', condition = 'Di seconda mano', seller = 'venditore_finto', img = true, newListing = false, promo = '' }) {
  return `<li class="s-card s-card--horizontal" data-listingid="${id}">
    <div class="su-card-container"><div class="su-image"><a class="s-card__link image-treatment" href="https://www.ebay.it/itm/${id}?itmmeta=01ABC&hash=item${id}:g:FAKE">
      ${img ? `<img src="https://i.ebayimg.com/images/g/IMG${id}/s-l500.webp" alt="">` : '<img src="https://ir.ebaystatic.com/rs/v/placeholder.png" alt="">'}</a></div>
    <div class="su-card-container__content"><a class="s-card__link" href="https://www.ebay.it/itm/${id}?itmmeta=01ABC">
      <div role="heading" aria-level="3" class="s-card__title">${newListing ? '<span class="LIGHT_HIGHLIGHT">Nuova inserzione</span>' : ''}<span class="su-styled-text primary default">${title}</span><span class="clipped">viene aperta una nuova finestra o scheda</span></div></a>
      <div class="s-card__subtitle">${condition} | Venditore privato</div>
      <div class="s-card__attribute-row"><span class="s-card__price">${price}</span></div>
      <div class="s-card__attribute-row">+EUR 5,00 per la consegna</div>
      ${promo ? `<div class="s-card__attribute-row">${promo}</div>` : ''}
      <div class="s-card__attribute-row">${seller} 100% positivi (1,2K)</div></div></div></li>`;
}

/**
 * Pagina "Articoli in vendita da <venditore>".
 * @param {Array<object>} cards {id, title, price?, condition?, seller?, img?, newListing?}
 */
export function ebaySellerPage(cards, { seller = 'venditore_finto', total = cards.length, next = false } = {}) {
  const placeholder = `<li class="s-card s-card--horizontal" data-listingid="2500219655424533"><a class="s-card__link" href="https://ebay.com/itm/123456?itmmeta=X">
    <img src="https://ir.ebaystatic.com/rs/v/fxxj.png"></a><div class="s-card__title">Shop on eBay</div><span class="s-card__price">$20.00</span></li>`;
  return `<!DOCTYPE html><html lang="it"><head><title>Articoli in vendita da ${seller} | eBay</title></head><body>
    <h1>${seller}</h1><h2 class="srp-controls__count-heading">${total.toLocaleString('it-IT')} risultati</h2>
    <ul class="hidden-template">${placeholder}</ul>
    <ul class="srp-results srp-list clearfix">${cards.map((c) => sellerCard(c.id, { seller, ...c })).join('')}
      <li class="srp-river-answer"><script>var metrics = window && window.SRP && window.SRP.metrics;</script></li></ul>
    <nav class="pagination">${next ? '<a class="pagination__next" href="https://www.ebay.it/sch/i.html?_ssn=x&_pgn=2">Successiva</a>' : '<button class="pagination__next" aria-disabled="true">Successiva</button>'}</nav>
  </body></html>`;
}
