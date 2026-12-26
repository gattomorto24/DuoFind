// Elenco pubblico «Articoli in vendita da <utente>» di eBay: lettura delle
// schede. Un solo interprete per tutti:
//  - nella pagina aperta da DuoFind risponde al service worker con i soli dati
//    (la pagina pesa 3-4 MB, l'elenco pochi KB);
//  - l'app e i test lo usano su HTML già scaricato (app/js/import/ebay-seller.js).
// Script classico: definisce globalThis.DuoFindEbayList.
//
// Osservato su ebay.it (dicembre 2026, senza accesso):
//  - risultati in ul.srp-results > li.s-card[data-listingid], 240 per pagina;
//  - «Avanti» è un link (a.pagination__next); sull'ultima pagina è un <button>;
//  - la pagina chiede da sola le altre foto (fino a 3 oltre alla principale)
//    di tutte le schede, con una richiesta: /sch/ajax/multiple_images_expsvc;
//  - ci sono anche schede segnaposto (link ebay.com/itm/123456), da scartare.
(function () {
  'use strict';
  if (globalThis.DuoFindEbayList) return;

  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // Riga del venditore: "utente 100% positivi (1,7K)", "99,5% positive"…
  const FEEDBACK_RE = /\d{1,3}(?:[.,]\d+)?\s?%[^%]{0,40}?(positiv|feedback|valutazion|évaluation|bewertung)/i;
  const PHOTO_RE = /^https:\/\/i\.ebayimg\.com\/(?:thumbs\/)?images\/g\/([^/]+)\//i;
  const photoUrl = (src) => { const m = PHOTO_RE.exec(src || ''); return m ? `https://i.ebayimg.com/images/g/${m[1]}/s-l500.jpg` : null; };

  /** @returns {{items: object[], total: number|null, atLeast: boolean, hasNext: boolean, otherSellers: number}} */
  function read(doc, { user = '', domain = 'ebay.it' } = {}) {
    const count = clean(doc.querySelector('.srp-controls__count-heading')?.textContent);
    const total = Number.parseInt(count.replace(/[^\d]/g, ''), 10);
    const root = doc.querySelector('ul.srp-results') || doc.body || doc;
    const items = []; const seen = new Set(); let otherSellers = 0;
    const me = String(user).toLowerCase();
    for (const li of root.querySelectorAll('li.s-card, li.s-item')) {
      const m = /\/itm\/(?:[^/?#]+\/)?(\d{9,15})(?:[/?#]|$)/.exec(li.querySelector('a[href*="/itm/"]')?.getAttribute('href') || '');
      if (!m || seen.has(m[1])) continue;
      // Se la scheda indica il venditore, deve essere quello richiesto. Altre
      // righe possono contenere un % ("Fino a -20% se ne acquisti di più").
      const seller = [...li.querySelectorAll('.s-item__seller-info-text, .s-item__seller-info')].map((e) => clean(e.textContent)).find(Boolean)
        || [...li.querySelectorAll('.s-card__attribute-row')].map((e) => clean(e.textContent)).find((t) => FEEDBACK_RE.test(t));
      if (me && seller && !seller.toLowerCase().startsWith(me)) { otherSellers++; continue; }
      seen.add(m[1]);
      const titleEl = li.querySelector('.s-card__title, .s-item__title');
      let title = '';
      if (titleEl) {
        const c = titleEl.cloneNode(true);
        c.querySelectorAll('.clipped, [class*="clipped"], .LIGHT_HIGHLIGHT').forEach((x) => x.remove());
        title = clean(c.textContent).replace(/^(Nuova inserzione|New listing|Neues Angebot|Nouvelle annonce)\s*/i, '');
      }
      const img = li.querySelector('img');
      items.push({
        externalId: m[1], title,
        price: clean(li.querySelector('.s-card__price, .s-item__price')?.textContent),
        condition: clean((li.querySelector('.s-card__subtitle, .s-item__subtitle')?.textContent || '').split('|')[0]),
        image: [img?.getAttribute('src'), img?.getAttribute('data-src'), img?.getAttribute('data-defer-load')].map(photoUrl).find(Boolean) || null,
        url: `https://www.${domain}/itm/${m[1]}`,
      });
    }
    const next = doc.querySelector('a.pagination__next[href]');
    return { items, total: Number.isFinite(total) ? total : null, atLeast: /più di|more than|über|mehr als|plus de|más de|meer dan|\d\s*\+/i.test(count), hasNext: !!next && next.getAttribute('aria-disabled') !== 'true', otherSellers };
  }

  /** L'intestazione di eBay mostra un account collegato? null: non c'è l'intestazione. */
  function signedIn(doc) {
    const head = doc.querySelector('.gh-identity') || doc.querySelector('#gh, .gh-header');
    if (!head) return null;
    // Non collegato: l'intestazione offre di accedere E di registrarsi. Si chiedono
    // tutti e due per non fermare chi l'accesso l'ha fatto.
    const links = [...head.querySelectorAll('a[href]')];
    const signIn = links.some((a) => /signin\.ebay\./i.test(a.getAttribute('href')) && !/lgout|logout|signout/i.test(a.getAttribute('href')));
    const register = links.some((a) => /(reg|signup)\.ebay\./i.test(a.getAttribute('href')) || /registrati|register|registrieren|inscri|regístr|registreren/i.test(a.textContent));
    return !(signIn && register);
  }

  const pageOf = (href) => Math.max(1, Number(new URL(href).searchParams.get('_pgn')) || 1);
  const NOTHING = '.srp-save-null-search, .srp-save-null-search__heading';

  globalThis.DuoFindEbayList = { read, signedIn, pageOf };

  // ---------------------------------------------------------------- Nella pagina di eBay

  const inPage = typeof chrome !== 'undefined' && chrome.runtime?.onMessage && /(^|\.)ebay\.[a-z.]+$/.test(globalThis.location?.hostname || '');
  if (!inPage) return;

  function look({ user, domain }) {
    const list = read(document, { user, domain });
    return {
      url: location.href, born: performance.timeOrigin, status: performance.getEntriesByType('navigation')[0]?.responseStatus || 0,
      loaded: document.readyState !== 'loading', signedIn: signedIn(document),
      page: pageOf(location.href), empty: !list.items.length && Boolean(document.querySelector(NOTHING)), list,
    };
  }

  // Le altre foto delle schede: la stessa richiesta che la pagina fa da sola.
  async function photos(ids) {
    const r = await fetch('/sch/ajax/multiple_images_expsvc', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ listingIds: ids }), signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return { status: r.status };
    const out = {};
    for (const it of (await r.json())?.items || []) out[it.listingId] = (it.secondaryImages || []).map((p) => photoUrl(p.URL)).filter(Boolean);
    return { status: 200, photos: out };
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (msg?.type === 'ebayListRead') {
      const r = look(msg);
      if (!r.list.items.length) r.html = document.documentElement.outerHTML.slice(0, 200000);
      reply(r);
    } else if (msg?.type === 'ebayListPhotos') {
      photos(msg.ids).then(reply, (e) => reply({ status: 0, error: e.message }));
      return true;
    }
    return false;
  });
})();
