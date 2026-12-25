// «Cataloghi libri»: i libri in vendita su eBay, i dati che mancano e il file
// da mandare a Comprovendolibri, AbeBooks o Maremagnum. DuoFind prepara il
// file: iscrizione e invio li fa l'utente sul portale.

import { esc, fmtNum, fmtDateTime, guard, ICONS, debounce, toast, download } from '../../lib/dom.js';
import { coverHtml, hydrateThumbs, money } from '../components.js';
import { getMeta, setMeta, patchListings } from '../../db/repo.js';
import { state } from '../../services/state.js';
import { SHOP_CATALOG } from '../../services/migration.js';
import {
  CATALOG_KEY, CVL_CATEGORIES, PORTALS, bookOf, bookSources, booksOf, needsBookData, buildCatalog,
  recordExport, soldFromCatalog, forgetBooks, removalFile,
} from '../../services/book-catalog.js';

const PAGE_SIZE = 100;
const ui = { source: 'libri', q: '', page: 0, batch: 200, category: 'VARIA', incomplete: true, binding: 'Softcover', condition: 'buono', photos: false };

const today = () => new Date().toISOString().slice(0, 10);
const option = (value, label, current) => `<option value="${esc(value)}"${String(value) === String(current) ? ' selected' : ''}>${esc(label)}</option>`;

export async function renderCatalogs(main, ctx) {
  const root = document.createElement('div');
  root.className = 'migration catalogs';
  main.replaceChildren(root);
  root.textContent = 'Apro i tuoi libri…';
  try {
    const [shop, saved] = await Promise.all([getMeta(SHOP_CATALOG), getMeta(CATALOG_KEY)]);
    if (!root.isConnected) return;
    draw(root, ctx, bookSources(shop), saved || {});
  } catch (error) {
    root.textContent = error.message || 'Impossibile aprire i cataloghi.';
  }
}

function draw(root, ctx, sources, record) {
  const hasBooks = sources.some((s) => s.books);
  if (ui.source !== 'libri' && ui.source !== 'tutti' && !sources.some((s) => s.id === ui.source)) ui.source = 'libri';
  const books = booksOf(state.listings, sources, ui.source);
  const data = new Map(books.map((l) => [l.id, bookOf(l)]));
  const chosen = () => books.filter((l) => !l.catalogExcluded);
  const missing = () => chosen().filter(needsBookData);

  root.innerHTML = `<section class="panel migration-panel">
    <div class="panel-head"><div><h2>Libri da mettere in catalogo</h2>
      <p>Sono i libri in vendita su eBay. Togli la spunta a quelli che non vuoi nei file: la scelta resta salvata.</p></div></div>
    <div class="row-actions">
      <label class="mig-sort">Prendi i libri da
        <select data-source>
          ${option('libri', 'Categorie Libri e Fumetti del negozio', ui.source)}
          ${sources.map((s) => option(s.id, s.label, ui.source)).join('')}
          ${option('tutti', 'Tutti gli annunci eBay (anche non libri)', ui.source)}
        </select></label>
    </div>
    ${!hasBooks && ui.source === 'libri' ? `<div class="banner warn">${ICONS.info}<div class="grow">Non ho ancora letto la categoria dei libri del tuo negozio. Apri <a href="#/migrazione">Migrazione</a>, entra nella categoria Libri e premi «Aggiorna categoria e Vinted», poi torna qui.</div></div>` : ''}
    <p data-counts></p>
    <div class="row-actions">
      <label class="mig-sort">Quanti completare
        <select data-batch>${[50, 200, 500, 0].map((n) => option(n, n ? `${fmtNum(n)} libri` : 'Tutti', ui.batch)).join('')}</select></label>
      <button class="btn" data-fill>${ICONS.play}Completa autore, editore e descrizione</button>
      <span class="small muted" data-fill-note></span>
    </div>
  </section>

  <section class="panel migration-panel">
    <div class="panel-head"><div><h2>Crea i file</h2><p>Prima iscriviti sul portale: DuoFind prepara il file, l'invio lo fai tu.</p></div></div>
    <div class="row-actions">
      <button class="btn primary" data-make="comprovendolibri">${ICONS.upload}File per Comprovendolibri</button>
      <label class="mig-sort">Categoria
        <input data-opt="category" list="cvl-categories" value="${esc(ui.category)}" aria-label="Categoria di Comprovendolibri">
        <datalist id="cvl-categories">${CVL_CATEGORIES.map((c) => `<option value="${esc(c)}">`).join('')}</datalist></label>
      <label class="mig-sort"><input type="checkbox" data-opt="incomplete"${ui.incomplete ? ' checked' : ''}> Anche senza autore o editore (scrivo «N.D.»)</label>
    </div>
    <p class="small muted">File .csv. Si manda per email ad assistenza@comprovendolibri.it, indicando l'email con cui sei registrato. Pubblicazione a pagamento (10 € fino a 10.000 titoli) e solo con più di 100 titoli.</p>
    <div class="row-actions">
      <button class="btn" data-make="abebooks">${ICONS.upload}File per AbeBooks</button>
      <label class="mig-sort">Se manca la rilegatura
        <select data-opt="binding">${option('Softcover', 'Brossura', ui.binding)}${option('Hardcover', 'Copertina rigida', ui.binding)}</select></label>
      <label class="mig-sort">Se mancano le condizioni
        <select data-opt="condition">${option('buono', 'Buone', ui.condition)}${option('accettabile', 'Accettabili', ui.condition)}${option('ottimo', 'Ottime', ui.condition)}</select></label>
      <label class="mig-sort"><input type="checkbox" data-opt="photos"${ui.photos ? ' checked' : ''}> Link alle foto (l'indirizzo contiene «ebay»)</label>
    </div>
    <p class="small muted">File .txt a colonne. La prima volta manda il formato all'assistenza AbeBooks, poi caricalo dalla tua area venditore.</p>
    <div class="row-actions"><button class="btn" data-make="maremagnum">${ICONS.upload}File per Maremagnum</button></div>
    <p class="small muted">File .txt a colonne. Il formato va concordato con Maremagnum quando ti iscrivi.</p>
  </section>

  <section class="panel migration-panel" data-sold></section>

  <section class="panel migration-panel">
    <div class="mig-tools">
      <div class="search">${ICONS.search}<input type="search" data-q placeholder="Cerca per titolo, autore o editore…" value="${esc(ui.q)}" aria-label="Cerca nei libri"></div>
    </div>
    <div data-table></div>
  </section>`;

  const counts = () => {
    const list = chosen();
    const full = list.filter((l) => data.get(l.id).author && data.get(l.id).publisher).length;
    const excluded = books.length - list.length;
    root.querySelector('[data-counts]').innerHTML = `<b>${fmtNum(list.length)}</b> libri nel catalogo · <b>${fmtNum(full)}</b> con autore ed editore · <b>${fmtNum(list.length - full)}</b> senza${excluded ? ` · ${fmtNum(excluded)} esclusi` : ''}`;
    const todo = missing().length;
    const button = root.querySelector('[data-fill]');
    button.disabled = !todo || !state.extension.available;
    // Una pagina ogni 5 secondi circa, per non far bloccare eBay.
    const n = ui.batch ? Math.min(ui.batch, todo) : todo;
    root.querySelector('[data-fill-note]').textContent = !state.extension.available ? 'Apri DuoFind dall’estensione per leggere le pagine.'
      : todo ? `${fmtNum(todo)} da leggere. Per ${fmtNum(n)} servono circa ${fmtNum(Math.max(1, Math.round((n * 5) / 60)))} minuti, con DuoFind aperto.` : 'Le pagine sono già state lette.';
    root.querySelectorAll('[data-make]').forEach((b) => { b.disabled = !list.length; });
  };

  const table = () => {
    const q = ui.q.trim().toLowerCase();
    const list = q ? books.filter((l) => { const b = data.get(l.id); return `${l.title || ''} ${b.author} ${b.publisher}`.toLowerCase().includes(q); }) : books;
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (ui.page >= pages) ui.page = pages - 1;
    const slice = list.slice(ui.page * PAGE_SIZE, (ui.page + 1) * PAGE_SIZE);
    const holder = root.querySelector('[data-table]');
    holder.innerHTML = !list.length ? '<p class="muted">Nessun libro in questo elenco.</p>' : `
      <div class="table-wrap"><table class="data mig-table">
        <thead><tr><th class="mig-check">Sì</th><th class="mig-photo"></th><th>Libro</th><th>Autore</th><th>Editore</th><th>Anno</th><th class="r">Prezzo</th></tr></thead>
        <tbody>${slice.map((l) => { const b = data.get(l.id); return `<tr>
          <td class="mig-check"><input type="checkbox" data-pick="${esc(l.id)}"${l.catalogExcluded ? '' : ' checked'} aria-label="Nel catalogo: ${esc(l.title)}"></td>
          <td class="mig-photo">${coverHtml(l)}</td>
          <td class="t-title">${esc(l.title)}</td>
          <td>${esc(b.author) || '<span class="muted">—</span>'}</td>
          <td>${esc(b.publisher) || '<span class="muted">—</span>'}</td>
          <td class="num">${esc(b.year)}</td>
          <td class="r num nowrap">${money(l)}</td></tr>`; }).join('')}</tbody></table></div>
      ${pages > 1 ? `<nav class="row-actions mig-pages" aria-label="Pagine libri">
        <button class="btn sm" data-go="${ui.page - 1}" ${ui.page <= 0 ? 'disabled' : ''}>Precedente</button>
        <span>${ui.page + 1} di ${pages} · ${fmtNum(list.length)} libri</span>
        <button class="btn sm" data-go="${ui.page + 1}" ${ui.page >= pages - 1 ? 'disabled' : ''}>Successiva</button></nav>` : `<p class="small muted">${fmtNum(list.length)} libri</p>`}`;
    hydrateThumbs(holder);
  };

  const sold = () => {
    const holder = root.querySelector('[data-sold]');
    const lists = Object.keys(PORTALS).map((portal) => [portal, soldFromCatalog(record, portal, state.byId)]).filter(([, list]) => list.length);
    const made = Object.entries(PORTALS).filter(([portal]) => record[portal]?.at)
      .map(([portal, p]) => `${p.label}: ${fmtNum(Object.keys(record[portal].books).length)} libri, ${fmtDateTime(record[portal].at)}`);
    holder.innerHTML = `<div class="panel-head"><div><h2>Venduti da togliere dai portali</h2>
      <p>Libri finiti in un tuo file che su eBay non sono più in vendita. ${made.length ? `Ultimi file — ${esc(made.join(' · '))}.` : 'Non hai ancora creato file.'}</p></div></div>
      ${lists.map(([portal, list]) => `<div class="row-actions"><b>${esc(PORTALS[portal].label)}: ${fmtNum(list.length)} da togliere</b>
        ${portal === 'abebooks' ? `<button class="btn sm" data-removal>${ICONS.upload}File per toglierli</button>` : ''}
        <button class="btn sm ghost" data-done="${portal}">Li ho tolti</button></div>
        <ul class="small">${list.slice(0, 200).map((b) => `<li>${esc(b.title)}</li>`).join('')}</ul>`).join('') || '<p class="small muted">Nessun libro da togliere.</p>'}`;
  };

  root.addEventListener('change', (event) => {
    const t = event.target;
    if (t.matches('[data-source]')) { ui.source = t.value; ui.page = 0; draw(freshRoot(root), ctx, sources, record); return; }
    if (t.matches('[data-batch]')) { ui.batch = Number(t.value); counts(); return; }
    if (t.matches('[data-opt]')) {
      const key = t.dataset.opt;
      // Le categorie di Comprovendolibri sono scritte in maiuscolo.
      ui[key] = t.type === 'checkbox' ? t.checked : key === 'category' ? t.value.trim().toUpperCase() : t.value;
      return;
    }
    if (t.matches('[data-pick]')) {
      const listing = state.byId.get(t.dataset.pick);
      const catalogExcluded = t.checked ? null : new Date().toISOString();
      guard(async () => {
        await patchListings([[listing.id, { catalogExcluded }]]);
        listing.catalogExcluded = catalogExcluded;
        counts();
      });
    }
  });

  root.addEventListener('click', (event) => {
    const go = event.target.closest('[data-go]');
    if (go) { ui.page = Number(go.dataset.go); table(); return; }
    if (event.target.closest('[data-fill]')) {
      const todo = missing();
      guard(() => ctx.checkStatus(ui.batch ? todo.slice(0, ui.batch) : todo));
      return;
    }
    const make = event.target.closest('[data-make]');
    if (make) {
      const portal = make.dataset.make;
      guard(async () => {
        const r = buildCatalog(portal, chosen(), { category: ui.category || 'VARIA', incomplete: ui.incomplete, binding: ui.binding, condition: ui.condition, photos: ui.photos });
        if (!r.rows.length) throw new Error('Nessun libro da mettere nel file: servono titolo e prezzo.');
        const info = PORTALS[portal];
        download(`${info.file}-${today()}.${info.ext}`, r.text, portal === 'comprovendolibri' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8');
        record = recordExport(record, portal, r.included);
        await setMeta(CATALOG_KEY, record);
        sold();
        const left = [r.skipped.duplicates ? `${fmtNum(r.skipped.duplicates)} doppi lasciati fuori` : '', r.skipped.noData ? `${fmtNum(r.skipped.noData)} senza titolo o prezzo` : '',
          r.skipped.incomplete ? `${fmtNum(r.skipped.incomplete)} senza autore o editore` : ''].filter(Boolean);
        const few = portal === 'comprovendolibri' && r.rows.length <= 100 ? ' Attenzione: Comprovendolibri pubblica solo file con più di 100 titoli.' : '';
        toast(`File per ${info.label}: ${fmtNum(r.rows.length)} libri${left.length ? ` · ${left.join(' · ')}` : ''}.${few}`, 'ok', 9000);
      });
      return;
    }
    if (event.target.closest('[data-removal]')) {
      download(`abebooks-da-togliere-${today()}.txt`, removalFile(soldFromCatalog(record, 'abebooks', state.byId)), 'text/plain;charset=utf-8');
      return;
    }
    const done = event.target.closest('[data-done]');
    if (done) {
      const portal = done.dataset.done;
      guard(async () => {
        record = forgetBooks(record, portal, soldFromCatalog(record, portal, state.byId).map((b) => b.id));
        await setMeta(CATALOG_KEY, record);
        sold();
      });
    }
  });

  root.querySelector('[data-q]').addEventListener('input', debounce((event) => { ui.q = event.target.value; ui.page = 0; table(); }, 180));
  counts();
  sold();
  table();
}

// Cambiando fonte la pagina si ridisegna da capo, senza i vecchi ascoltatori.
function freshRoot(old) {
  const root = old.cloneNode(false);
  old.replaceWith(root);
  return root;
}
