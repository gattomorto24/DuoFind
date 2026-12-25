// Lettura dei dati di un annuncio dalla pagina che l'utente ha aperto.
// Nessuna richiesta di rete: si leggono solo i dati già presenti nella pagina
// (prima i dati strutturati JSON-LD schema.org, poi gli elementi visibili).
// Script classico (non modulo): definisce globalThis.DuoFindExtract, usato
// dal content script e dai test automatici.
(function () {
  'use strict';

  const text = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');
  const uniq = (arr) => [...new Set(arr.filter(Boolean))];

  function detect(href) {
    let u;
    try { u = new URL(href); } catch { return { platform: null, kind: null }; }
    const host = u.hostname.toLowerCase();
    if (/(^|\.)ebay\.[a-z.]+$/.test(host)) {
      const m = u.pathname.match(/\/itm\/(?:[^/]+\/)?(\d{9,15})(?:[/?#]|$)/);
      return m ? { platform: 'ebay', kind: 'item', externalId: m[1], domain: host } : { platform: 'ebay', kind: 'list', domain: host };
    }
    if (/(^|\.)vinted\.[a-z.]+$/.test(host)) {
      const m = u.pathname.match(/\/items\/(\d+)/);
      return m ? { platform: 'vinted', kind: 'item', externalId: m[1], domain: host } : { platform: 'vinted', kind: 'list', domain: host };
    }
    return { platform: null, kind: null };
  }

  // ------------------------------------------------------------------ JSON-LD

  function jsonLdProducts(doc) {
    const out = [];
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(visit); return; }
      const type = node['@type'];
      if (type === 'Product' || (Array.isArray(type) && type.includes('Product'))) out.push(node);
      if (node['@graph']) visit(node['@graph']);
    };
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { visit(JSON.parse(s.textContent)); } catch { /* blocco non valido: ignorato */ }
    }
    return out;
  }

  const ldImages = (img) => {
    if (!img) return [];
    if (typeof img === 'string') return [img];
    if (Array.isArray(img)) return img.flatMap(ldImages);
    return [img.url || img.contentUrl || ''];
  };

  const ldOffer = (offers) => (Array.isArray(offers) ? offers[0] : offers) || {};
  const ldName = (v) => (v && typeof v === 'object' ? v.name || '' : v || '');
  const CONDITIONS = {
    NewCondition: 'Nuovo', UsedCondition: 'Usato', RefurbishedCondition: 'Ricondizionato', DamagedCondition: 'Danneggiato',
  };
  const ldCondition = (c) => {
    const k = String(c || '').split('/').pop();
    return CONDITIONS[k] || '';
  };

  // ------------------------------------------------------------------ eBay

  function ebaySpecifics(doc) {
    const out = {};
    for (const col of doc.querySelectorAll('.ux-layout-section-evo__col, .ux-labels-values')) {
      const k = text(col.querySelector('.ux-labels-values__labels, dt'));
      const v = text(col.querySelector('.ux-labels-values__values, dd'));
      if (k && v && !(k in out)) out[k.replace(/:$/, '')] = v;
    }
    return out;
  }

  const pick = (obj, keys) => {
    for (const k of Object.keys(obj)) if (keys.some((x) => k.toLowerCase() === x)) return obj[k];
    return '';
  };

  // Dati del libro dalle specifiche dell'oggetto, per i cataloghi libri.
  function bookSpecsOf(spec) {
    const out = {
      author: pick(spec, ['autore', 'autori', 'author']),
      publisher: pick(spec, ['editore', 'casa editrice', 'publisher']),
      year: pick(spec, ['anno di pubblicazione', 'anno', 'publication year', 'anno di stampa']),
      binding: pick(spec, ['formato', 'rilegatura', 'format']),
      language: pick(spec, ['lingua', 'language']),
      genre: pick(spec, ['genere', 'argomento', 'genre', 'topic']),
    };
    const found = Object.entries(out).filter(([, v]) => v).map(([k, v]) => [k, String(v).slice(0, 200)]);
    return found.length ? Object.fromEntries(found) : null;
  }

  function ebayItem(doc, info) {
    const ld = jsonLdProducts(doc)[0] || {};
    const offer = ldOffer(ld.offers);
    const spec = ebaySpecifics(doc);
    // Tutte le foto sono nella galleria; i dati JSON-LD di eBay ne elencano al
    // massimo cinque. La galleria è ripetuta (miniature e vista grande) e ogni
    // foto può comparire in più dimensioni: conta il suo codice.
    const big = (s) => String(s || '').replace(/^(https:\/\/i\.ebayimg\.com\/)(?:thumbs\/)?(images\/g\/[^/]+\/)s-l\d+\.\w+.*$/i, '$1$2s-l1600.jpg');
    const domImgs = [...doc.querySelectorAll('.ux-image-carousel-item img, [data-testid="ux-image-carousel"] img')]
      .map((i) => i.getAttribute('data-zoom-src') || i.getAttribute('src') || i.getAttribute('data-src'))
      .filter((s) => s && /ebayimg\.com/.test(s));
    const images = uniq([...ldImages(ld.image), ...domImgs].map(big));
    const title = ld.name || text(doc.querySelector('.x-item-title__mainTitle .ux-textspans--BOLD')) || text(doc.querySelector('.x-item-title__mainTitle, h1'));
    const price = offer.price ?? text(doc.querySelector('.x-price-primary, [data-testid="x-price-primary"]'));
    const descFrame = doc.querySelector('#desc_ifr');
    return {
      platform: 'ebay',
      externalId: info.externalId,
      url: `https://${info.domain}/itm/${info.externalId}`,
      title,
      // La descrizione non si prende da qui (i dati strutturati hanno testo di
      // eBay): arriva dal riquadro del venditore, vedi ebaydesc.js.
      description: '',
      descriptionUrl: descFrame ? descFrame.getAttribute('src') : null,
      price: price === '' ? null : price,
      currency: offer.priceCurrency || '',
      brand: ldName(ld.brand) || pick(spec, ['marca', 'brand', 'marke', 'marque']),
      size: pick(spec, ['taglia', 'size', 'taglia eu', 'eu shoe size', 'us shoe size', 'numero di scarpa eu', 'taglia scarpe eu', 'größe']),
      color: ld.color || pick(spec, ['colore', 'color', 'colour', 'farbe', 'couleur']),
      condition: ldCondition(offer.itemCondition) || text(doc.querySelector('.x-item-condition-text .ux-textspans')) || pick(spec, ['condizione', 'condition']),
      category: [...doc.querySelectorAll('.seo-breadcrumb-text, nav.breadcrumbs li')].map(text).filter(Boolean).slice(-1)[0] || '',
      sku: pick(spec, ['mpn', 'codice prodotto', 'style code', 'codice modello']),
      isbn: pick(spec, ['isbn', 'isbn-10', 'isbn-13', 'isbn 10', 'isbn 13']) || ld.isbn || (/^97[89]\d{10}$/.test(String(ld.gtin13 || '')) ? ld.gtin13 : ''),
      images,
      bookSpecs: bookSpecsOf(spec),
    };
  }

  // ------------------------------------------------------------------ Vinted

  function vintedAttr(doc, key) {
    const row = doc.querySelector(`[data-testid="item-attributes-${key}"]`);
    if (!row) return '';
    const vals = row.querySelectorAll('.details-list__item-value');
    return text(vals[vals.length - 1]);
  }

  function vintedItem(doc, info) {
    const ld = jsonLdProducts(doc)[0] || {};
    const offer = ldOffer(ld.offers);
    const domImgs = [...doc.querySelectorAll('[data-testid^="item-photo-"] img')]
      .map((i) => i.getAttribute('src') || i.getAttribute('data-src'))
      .filter((s) => s && /vinted\.net/.test(s));
    const title = ld.name || text(doc.querySelector('[data-testid="item-page-summary-plugin"] h1, h1'));
    const desc = text(doc.querySelector('[itemprop="description"], [data-testid="item-description"], [data-testid="description"]'));
    return {
      platform: 'vinted',
      externalId: info.externalId,
      url: `https://${info.domain}/items/${info.externalId}`,
      title,
      description: desc.length > (ld.description || '').length ? desc : ld.description || desc,
      price: offer.price ?? text(doc.querySelector('[data-testid="item-price"]')),
      currency: offer.priceCurrency || '',
      brand: ldName(ld.brand) || vintedAttr(doc, 'brand'),
      size: vintedAttr(doc, 'size'),
      color: ld.color || vintedAttr(doc, 'color'),
      condition: vintedAttr(doc, 'status') || ldCondition(offer.itemCondition),
      category: ld.category || '',
      sku: '',
      images: uniq([...domImgs, ...ldImages(ld.image)]),
    };
  }

  function extractItem(doc, href) {
    const info = detect(href);
    if (info.kind !== 'item') return null;
    const r = info.platform === 'ebay' ? ebayItem(doc, info) : vintedItem(doc, info);
    r.images = r.images.filter((s) => /^https:\/\//.test(s)).slice(0, 24);
    return r;
  }

  // ------------------------------------------------------------------ Elenchi
  // Annunci mostrati nella pagina aperta (profilo/guardaroba Vinted, pagine
  // eBay con elenchi di inserzioni). Si leggono solo le schede visibili.

  // "Air max 270, brand: Nike, condizioni: Ottime, taglia: 41, 15.00 €, 16.45 €"
  function parseVintedLabel(label) {
    const out = { title: '', brand: '', size: '', condition: '', price: '' };
    const parts = String(label || '').split(/,\s+(?=[^,]*:|\d)/);
    out.title = parts.shift() || '';
    for (const p of parts) {
      const m = p.match(/^([^:]+):\s*(.+)$/);
      if (m) {
        const k = m[1].toLowerCase();
        if (/brand|marca|marque|marke/.test(k)) out.brand = m[2];
        else if (/taglia|size|taille|größe/.test(k)) out.size = m[2];
        else if (/condizion|condition|état|zustand/.test(k)) out.condition = m[2];
      } else if (!out.price && /\d/.test(p)) out.price = p;
    }
    return out;
  }

  function vintedList(doc, info) {
    const out = [];
    for (const box of doc.querySelectorAll('[data-testid^="product-item-id-"]')) {
      const m = (box.getAttribute('data-testid') || '').match(/^product-item-id-(\d+)$/);
      if (!m) continue;
      const id = m[1];
      const link = box.querySelector(`[data-testid="product-item-id-${id}--overlay-link"]`) || box.querySelector('a[href*="/items/"]');
      const img = box.querySelector(`[data-testid="product-item-id-${id}--image--img"]`) || box.querySelector('img');
      const label = parseVintedLabel(link?.getAttribute('title') || img?.getAttribute('alt') || text(link));
      const title = text(box.querySelector(`[data-testid="product-item-id-${id}--description-title"]`)) || label.title;
      const price = text(box.querySelector(`[data-testid="product-item-id-${id}--price-text"]`)) || label.price;
      out.push({
        platform: 'vinted', externalId: id, url: `https://${info.domain}/items/${id}`,
        title: label.title || title, brand: label.brand, size: label.size, condition: label.condition, price,
        images: img && /vinted\.net/.test(img.getAttribute('src') || '') ? [img.getAttribute('src')] : [],
        partial: true,
      });
    }
    return out;
  }

  const PRICE_RE = /(?:EUR|€|£|\$)\s?\d[\d.,]*|\d[\d.,]*\s?(?:EUR|€)/;

  function ebayList(doc, info) {
    const out = new Map();
    for (const a of doc.querySelectorAll('a[href*="/itm/"]')) {
      const m = (a.getAttribute('href') || '').match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})/);
      if (!m || out.has(m[1])) continue;
      const box = a.closest('li, tr, article, .s-item, .s-card, [data-listingid], [class*="card"], [class*="item"]') || a.parentElement;
      const titleEl = box.querySelector('.s-item__title, .s-card__title, [role="heading"], h3, h2') || a;
      const title = text(titleEl).replace(/^(Nuova inserzione|Nuovo annuncio|New listing)\s*/i, '');
      if (!title || /^(Acquista|Shop on eBay)/i.test(title)) continue;
      const img = [...box.querySelectorAll('img')].map((i) => i.getAttribute('src') || i.getAttribute('data-src') || '').find((s) => /ebayimg\.com/.test(s));
      const priceEl = box.querySelector('.s-item__price, .s-card__price, [class*="price"]');
      const price = text(priceEl) || ((box.textContent || '').match(PRICE_RE) || [''])[0];
      out.set(m[1], {
        platform: 'ebay', externalId: m[1], url: `https://${info.domain}/itm/${m[1]}`,
        title, price, images: img ? [img] : [], partial: true,
      });
    }
    return [...out.values()];
  }

  function extractList(doc, href) {
    const info = detect(href);
    if (!info.platform) return [];
    return info.platform === 'vinted' ? vintedList(doc, info) : ebayList(doc, info);
  }

  globalThis.DuoFindExtract = { detect, extractItem, extractList, jsonLdProducts, parseVintedLabel };
})();
