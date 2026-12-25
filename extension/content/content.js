// Content script sulle pagine eBay e Vinted.
// - Sulla pagina di un annuncio mostra un piccolo riquadro DuoFind (si può
//   disattivare dal popup): se l'annuncio è già in archivio e se ha un doppio.
// - Legge i dati dell'annuncio SOLO quando l'utente lo chiede (pulsante
//   "Aggiungi" o popup). Nessuna richiesta alle piattaforme: si usano i dati
//   già presenti nella pagina aperta.
// - Durante la verifica dello stato (avviata dall'utente nell'app) il service
//   worker apre gli annunci eBay in una finestra di DuoFind e chiede qui una
//   copia della pagina caricata ("pageSnapshot").
// - Durante la sincronizzazione del profilo Vinted chiede qui le pagine
//   successive dell'elenco degli articoli ("wardrobePage", vedi sotto).
(function () {
  'use strict';
  if (globalThis.__duofindContent) return;
  globalThis.__duofindContent = true;

  const X = globalThis.DuoFindExtract;
  let host = null; let root = null;
  let lastHref = '';
  let dismissed = new Set();

  const send = (msg) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(res || {});
      });
    } catch (e) {
      // Estensione aggiornata o rimossa: la pagina va ricaricata.
      resolve({ error: 'DuoFind è stata aggiornata: ricarica la pagina' });
    }
  });

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PF = { ebay: 'eBay', vinted: 'Vinted' };

  const CSS = `
  :host { all: initial; }
  .card { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; width: 300px; box-sizing: border-box;
    font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1d2433; background: #fff;
    border: 1px solid #dfe3ea; border-radius: 12px; box-shadow: 0 8px 28px rgba(16,24,40,.16); padding: 12px 12px 10px;
    animation: in .18s ease-out; }
  @keyframes in { from { opacity: 0; transform: translateY(6px); } }
  .head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .head b { font-size: 13px; }
  .head .x { margin-left: auto; border: 0; background: none; color: #6b7385; cursor: pointer; font-size: 18px; line-height: 1; padding: 2px 4px; border-radius: 6px; }
  .head .x:hover { background: #eef1f5; }
  svg { width: 20px; height: 20px; flex: none; }
  .msg { margin: 4px 0 8px; }
  .muted { color: #6b7385; font-size: 12px; }
  .pill { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 999px; }
  .ok { background: #e3f6ef; color: #0d6b4f; } .warn { background: #fff4d6; color: #7a5300; } .info { background: #e8f1fd; color: #1b5fae; } .err { background: #fde7e7; color: #a12222; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
  button.b { font: inherit; font-weight: 600; border-radius: 8px; padding: 6px 10px; cursor: pointer; border: 1px solid #d2d8e2; background: #fff; color: #1d2433; }
  button.b:hover { background: #f3f5f8; }
  button.p { background: #257de0; border-color: #257de0; color: #fff; }
  button.p:hover { background: #1f6cc4; }
  button:disabled { opacity: .6; cursor: default; }
  a { color: #1b5fae; }
  .other { display: block; margin-top: 4px; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @media (prefers-color-scheme: dark) {
    .card { background: #1b2130; color: #e6e9ef; border-color: #2e3546; box-shadow: 0 8px 28px rgba(0,0,0,.5); }
    .muted { color: #9aa3b5; } .head .x { color: #9aa3b5; } .head .x:hover { background: #262e40; }
    button.b { background: #232a3a; color: #e6e9ef; border-color: #39425a; } button.b:hover { background: #2a3245; }
    button.p { background: #3b8cf0; border-color: #3b8cf0; } a { color: #7fb2f5; }
    .ok { background: #143b30; color: #7fe0bd; } .warn { background: #3d3214; color: #f5cf6b; } .info { background: #16294a; color: #9cc4f7; } .err { background: #451c1c; color: #f5a3a3; }
  }`;

  const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="6" width="18" height="18" rx="5" fill="#257de0"/><rect x="12" y="8" width="18" height="18" rx="5" fill="#00a888" fill-opacity=".9"/><path d="M12 13h3a5 5 0 0 1 5 5v1" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round"/><circle cx="20" cy="21.5" r="1.6" fill="#fff"/></svg>';

  function ensureRoot() {
    if (root && host?.isConnected) return root;
    host = document.createElement('duofind-badge');
    root = host.attachShadow({ mode: 'closed' });
    document.documentElement.append(host);
    return root;
  }

  function removeBadge() {
    host?.remove();
    host = null; root = null;
  }

  function show(bodyHtml, actions = []) {
    const r = ensureRoot();
    r.innerHTML = `<style>${CSS}</style><div class="card" role="dialog" aria-label="DuoFind">
      <div class="head">${LOGO}<b>DuoFind</b><button class="x" title="Chiudi" aria-label="Chiudi">×</button></div>
      <div class="msg">${bodyHtml}</div>
      ${actions.length ? `<div class="row">${actions.map((a, i) => `<button class="b ${a.primary ? 'p' : ''}" data-i="${i}">${esc(a.label)}</button>`).join('')}</div>` : ''}
    </div>`;
    r.querySelector('.x').addEventListener('click', () => { dismissed.add(location.href); removeBadge(); });
    r.querySelectorAll('button[data-i]').forEach((b) => b.addEventListener('click', () => actions[Number(b.dataset.i)].run(b)));
  }

  function matchHtml(m) {
    if (!m) return '';
    const cls = m.kind === 'duplicate' ? 'ok' : 'warn';
    const label = m.kind === 'duplicate' ? (m.status === 'confirmed' ? 'Doppio confermato' : 'Doppio') : 'Da verificare';
    return `<span class="pill ${cls}">${label} su ${esc(PF[m.other.platform] || m.other.platform)} · ${m.score}%</span>
      ${m.other.url ? `<a class="other" href="${esc(m.other.url)}" target="_blank" rel="noopener">${esc(m.other.title || m.other.url)}</a>` : `<span class="other">${esc(m.other.title || '')}</span>`}`;
  }

  function previewHtml(list) {
    if (!list || !list.length) return '<div class="muted" style="margin-top:6px">Nessun possibile doppio tra gli annunci già in archivio.</div>';
    const p = list[0];
    return `<div style="margin-top:6px"><span class="pill info">Possibile doppio · ${p.score}%</span>
      ${p.url ? `<a class="other" href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title || p.url)}</a>` : `<span class="other">${esc(p.title || '')}</span>`}
      <div class="muted">Anteprima: avvia «Analizza» nell'app per il risultato definitivo.</div></div>`;
  }

  async function capture(btn) {
    if (btn) btn.disabled = true;
    show('<span class="muted">Lettura dell\'annuncio e analisi delle foto…</span>');
    const record = X.extractItem(document, location.href);
    if (!record || !record.title) {
      show('<span class="pill err">Errore</span> Non riesco a leggere i dati di questo annuncio. Attendi il caricamento completo della pagina e riprova.', [{ label: 'Riprova', primary: true, run: capture }]);
      return;
    }
    const res = await send({ type: 'captureRecord', record });
    if (res.error) {
      show(`<span class="pill err">Errore</span> ${esc(res.error)}`, [{ label: 'Riprova', primary: true, run: capture }]);
      return;
    }
    const photos = res.photos ? `<div class="muted">Foto analizzate: ${res.photos.ok}/${res.photos.total}${res.photos.failed ? ` · ${res.photos.failed} non leggibili` : ''}</div>` : '';
    show(`<span class="pill ok">${res.added ? 'Aggiunto' : 'Aggiornato'}</span> ${esc(record.title)}${photos}${res.match ? `<div style="margin-top:6px">${matchHtml(res.match)}</div>` : previewHtml(res.preview)}`,
      [{ label: 'Apri DuoFind', run: () => send({ type: 'openApp', hash: '#/annunci' }) }]);
  }

  async function refresh() {
    // Pagine non visibili (schede in secondo piano, finestra di verifica): niente riquadro.
    if (document.hidden) return;
    const href = location.href;
    if (href === lastHref) return;
    lastHref = href;
    const info = X.detect(href);
    if (info.kind !== 'item' || dismissed.has(href)) { removeBadge(); return; }
    const prefs = await send({ type: 'prefs' });
    if (prefs.error || prefs.showBadge === false) { removeBadge(); return; }
    const res = await send({ type: 'lookup', platform: info.platform, externalId: info.externalId });
    if (location.href !== href) return;
    if (res.error) { removeBadge(); return; }
    if (!res.known) {
      show(`Questo annuncio ${esc(PF[info.platform])} non è ancora in DuoFind.<div class="muted">Se è tuo, aggiungilo per confrontarlo con gli altri.</div>`,
        [{ label: 'Aggiungi a DuoFind', primary: true, run: capture }]);
      return;
    }
    const status = res.match ? matchHtml(res.match)
      : res.analyzed ? '<span class="pill info">Nessun doppio nell\'ultima analisi</span>' : '<span class="muted">Non ancora analizzato: avvia «Analizza» nell\'app.</span>';
    show(`<div>In archivio${res.incomplete ? ' (dati incompleti)' : ''}</div><div style="margin-top:4px">${status}</div>`,
      [{ label: res.incomplete ? 'Completa i dati' : 'Aggiorna dati', primary: !!res.incomplete, run: capture },
        { label: 'Apri DuoFind', run: () => send({ type: 'openApp', hash: res.match ? '#/duplicati' : '#/annunci' }) }]);
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !msg) return false;
    if (msg.type === 'extract') {
      try {
        const info = X.detect(location.href);
        if (msg.mode === 'list') reply({ info, items: X.extractList(document, location.href), title: document.title });
        else reply({ info, item: X.extractItem(document, location.href) });
      } catch (e) {
        reply({ error: e.message });
      }
      return false;
    }
    if (msg.type === 'pageSnapshot') {
      try {
        const nav = performance.getEntriesByType('navigation')[0];
        const item = msg.readIsbn === false ? null : X?.extractItem(document, location.href);
        reply({
          url: location.href,
          status: (nav && nav.responseStatus) || 0,
          readyState: document.readyState,
          signedIn: globalThis.DuoFindEbayList ? globalThis.DuoFindEbayList.signedIn(document) : null,
          isbn: item?.isbn || '',
          bookSpecs: item?.bookSpecs || null,
          html: document.documentElement.outerHTML.slice(0, 8 * 1024 * 1024),
        });
      } catch (e) {
        reply({ error: e.message });
      }
      return false;
    }
    if (msg.type === 'wardrobePage') {
      wardrobePage(msg).then(reply, (e) => reply({ status: 0, error: e.message }));
      return true;
    }
    if (msg.type === 'refreshBadge') { lastHref = ''; dismissed = new Set(); refresh(); }
    return false;
  });

  // Profilo Vinted aperto nella finestra di DuoFind (sincronizzazione avviata
  // dall'app): la pagina mostra i primi 20 articoli e carica gli altri quando
  // si scorre, con questa stessa richiesta. In una finestra ridotta a icona
  // lo scorrimento non avviene, quindi la si fa da qui, una pagina alla volta
  // (le pause le decide l'app). Solo sul profilo richiesto, solo lettura.
  async function wardrobePage(msg) {
    const m = location.pathname.match(/^\/member\/(\d{1,15})(?:[-/?#]|$)/);
    if (!/(^|\.)vinted\.[a-z.]+$/.test(location.hostname) || !m || m[1] !== String(msg.memberId)) {
      return { status: 0, wrongPage: true, error: 'la pagina aperta non è il profilo Vinted richiesto' };
    }
    const page = Math.max(1, Math.min(400, Number(msg.page) || 1));
    const base = location.hostname.replace(/^www\./, '');
    const path = `/api/v2/wardrobe/${m[1]}/items?page=${page}&per_page=20`;
    let last = { status: 0, error: 'nessuna risposta' };
    for (const origin of [`https://core.${base}`, location.origin]) {
      let r;
      try {
        r = await fetch(origin + path, { credentials: 'include', headers: { accept: 'application/json' } });
      } catch (e) { last = { status: 0, error: `rete non raggiungibile (${e.message})` }; continue; }
      if (r.ok) {
        try { return { status: r.status, json: await r.json() }; } catch { return { status: r.status, error: 'risposta non leggibile' }; }
      }
      const ra = Number(r.headers.get('retry-after'));
      last = { status: r.status, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : 0 };
      if (r.status !== 404) return last;
    }
    return last;
  }

  // Le pagine di Vinted cambiano indirizzo senza ricaricarsi: si controlla l'URL.
  refresh();
  setInterval(refresh, 1200);
})();
