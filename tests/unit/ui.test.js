// Interfaccia 2.0: scelta dell'interfaccia (UI Legacy), menu a tendina,
// ricerca dei comandi, elenco dei comandi e sezioni. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import { ICONS } from '../../app/js/lib/dom.js';
import { uiModeOf, uiParam } from '../../app/js/ui/ui-mode.js';
import { menuHtml, openMenu, closeMenus } from '../../app/js/ui/menu.js';
import { matchScore, paletteResults, norm } from '../../app/js/ui/palette.js';
import { buildActions, ACTION_GROUPS } from '../../app/js/ui/actions.js';
import { SECTIONS, PAGES, sectionOf } from '../../app/js/ui/shell-modern.js';
import { DEFAULT_SETTINGS, mergeSettings } from '../../app/js/engine/defaults.js';
import { state, derive } from '../../app/js/services/state.js';
import { renderListings } from '../../app/js/ui/views/listings.js';
import { renderMatches } from '../../app/js/ui/views/matches.js';
import { renderVinted } from '../../app/js/ui/views/vinted.js';
import { changeVintedSelection, selectedForVinted } from '../../app/js/ui/vinted-selection.js';

describe('Annunci: selezione per Vinted', (it) => {
  it('mantiene la selezione fra schede e pagine e disabilita Vinted e i doppi', () => {
    const before = { ...state };
    const storageKey = 'duofind.vintedSelection';
    const oldSelection = localStorage.getItem(storageKey);
    const main = document.createElement('main');
    const eligible = { id: 'ebay:1', platform: 'ebay', title: 'Libro nuovo' };
    const matched = { id: 'ebay:2', platform: 'ebay', title: 'Libro già presente' };
    const vinted = { id: 'vinted:3', platform: 'vinted', title: 'Libro già presente' };
    const nextPage = { id: 'ebay:4', platform: 'ebay', title: 'Libro nella pagina seguente' };
    const fillers = Array.from({ length: 48 }, (_, index) => ({ id: 'vinted:fill-' + index, platform: 'vinted', title: 'Inserzione Vinted ' + index }));
    const listings = [eligible, matched, vinted, ...fillers, nextPage];
    const pair = { id: 'ebay:2|vinted:3', aId: matched.id, bId: vinted.id, score: 98, status: 'confirmed' };
    document.body.append(main);
    try {
      localStorage.removeItem(storageKey);
      Object.assign(state, {
        listings, byId: new Map(listings.map((l) => [l.id, l])),
        matches: [pair], decisions: new Map(), settings: mergeSettings({}), extension: { available: true },
        vintedQueue: { keys: {} }, imports: [],
      });
      derive();
      const input = (id) => main.querySelector(`[data-vinted-select="${id}"]`);
      const prepare = () => main.querySelector('[data-prepare-selection]');
      renderListings(main, {});
      assert.ok(input(matched.id).disabled);
      assert.ok(input(vinted.id).disabled);
      assert.ok(prepare().disabled);
      main.querySelector('#sel-all').click();
      assert.deepEqual(JSON.parse(localStorage.getItem(storageKey)), [eligible.id]);
      main.querySelector('[data-page="1"]').click();
      assert.ok(input(nextPage.id) && !input(nextPage.id).disabled);
      assert.ok(!prepare().disabled, 'la selezione resta disponibile nella pagina successiva');
      main.querySelector('[data-page="0"]').click();
      assert.ok(input(eligible.id).checked);
      renderMatches(main, {}, { mode: 'dup' });
      assert.ok(!prepare().disabled, 'Doppi espone la selezione già salvata');
      assert.ok(input(matched.id).disabled);
      renderListings(main, {}, { fixedPlatform: 'ebay', onlySingles: true });
      assert.ok(input(eligible.id).checked);
      main.replaceChildren();
      assert.ok(selectedForVinted().has(eligible.id), 'la selezione sopravvive alla chiusura della vista');
      renderListings(main, {}, { fixedPlatform: 'vinted', onlySingles: true });
      assert.equal(prepare(), null);
      let refreshes = 0;
      renderVinted(main, { checkStatus: () => { refreshes++; }, refresh: () => {} });
      main.querySelector('[data-sync-archive]').click();
      assert.equal(refreshes, 1, 'avvia l’aggiornamento dell’archivio dalla sezione Vinted');
      changeVintedSelection([eligible.id], false);
      renderListings(main, {});
      assert.ok(prepare().disabled);
    } finally {
      if (oldSelection === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, oldSelection);
      Object.assign(state, before);
      main.remove();
    }
  });
});

describe('Interfaccia: nuova o UI Legacy', (it) => {
  it('predefinita la nuova; uiLegacy la cambia', () => {
    assert.equal(uiModeOf(mergeSettings({})), 'modern');
    assert.equal(DEFAULT_SETTINGS.uiLegacy, false);
    assert.equal(uiModeOf(mergeSettings({ uiLegacy: true })), 'legacy');
    assert.equal(uiModeOf(null), 'modern');
  });
  it('?ui=legacy / ?ui=nuova vincono sulle impostazioni', () => {
    assert.equal(uiParam('?ui=legacy'), 'legacy');
    assert.equal(uiParam('?ui=Classica'), 'legacy');
    assert.equal(uiParam('?ui=nuova'), 'modern');
    assert.equal(uiParam('?ui=boh'), null);
    assert.equal(uiParam(''), null);
    assert.equal(uiModeOf(mergeSettings({ uiLegacy: false }), '?ui=legacy'), 'legacy');
    assert.equal(uiModeOf(mergeSettings({ uiLegacy: true }), '?x=1&ui=modern'), 'modern');
  });
  it('le impostazioni salvate prima della 2.0 restano valide', () => {
    const s = mergeSettings({ theme: 'dark', weights: { photo: 50, title: 25, desc: 15, price: 10 } });
    assert.equal(s.uiLegacy, false);
    assert.equal(s.theme, 'dark');
  });
});

describe('Menu a tendina', (it) => {
  const host = document.createElement('div');
  document.body.append(host);
  it('voci con icona, attributi, separatori, voci disattivate e file', () => {
    host.innerHTML = menuHtml({ label: 'Altro', items: [
      { icon: 'download', label: 'Esporta', sub: 'CSV', attrs: 'data-csv' },
      '-',
      { heading: 'Gruppo' },
      { icon: 'trash', label: 'Elimina', danger: true, attrs: 'id="x-del"', disabled: true },
      { icon: 'upload', label: 'Carica', file: '<input type="file" hidden id="x-file">' },
      null,
    ] });
    const pop = host.querySelector('.mn-pop');
    assert.ok(pop.hidden, 'chiuso all\'inizio');
    assert.equal(host.querySelectorAll('.mn-item').length, 3);
    assert.ok(host.querySelector('[data-csv] svg'), 'icona presente');
    assert.ok(host.querySelector('#x-del').disabled);
    assert.ok(host.querySelector('#x-del').classList.contains('danger'));
    assert.ok(host.querySelector('label.mn-item #x-file'), 'il file sta dentro l\'etichetta');
    assert.equal(host.querySelectorAll('.mn-sep').length, 1);
    assert.equal(host.querySelector('.mn-head').textContent, 'Gruppo');
  });
  it('si apre e si chiude con i clic; scegliere una voce lo chiude', async () => {
    const toggle = host.querySelector('[data-menu-toggle]');
    const pop = host.querySelector('.mn-pop');
    let clicked = 0;
    host.querySelector('[data-csv]').addEventListener('click', () => { clicked++; });
    toggle.click();
    assert.ok(!pop.hidden, 'aperto');
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    host.querySelector('[data-csv]').click();
    assert.equal(clicked, 1, 'il comando della voce parte');
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(pop.hidden, 'chiuso dopo la scelta');
    openMenu(toggle);
    document.body.click();
    assert.ok(pop.hidden, 'un clic fuori lo chiude');
    openMenu(toggle);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(pop.hidden, 'Esc lo chiude');
    closeMenus();
  });
  it('senza etichetta è un pulsante «⋯» con nome accessibile', () => {
    host.innerHTML = menuHtml({ title: 'Altre azioni', items: [{ icon: 'x', label: 'Uno' }] });
    const t = host.querySelector('[data-menu-toggle]');
    assert.equal(t.getAttribute('aria-label'), 'Altre azioni');
    host.remove();
  });
});

describe('Ricerca dei comandi (Ctrl+K)', (it) => {
  it('senza accenti e maiuscole, tutte le parole', () => {
    assert.equal(norm('Novità ÀB'), 'novita ab');
    assert.ok(matchScore('novita', 'Novità di questa versione') > 0);
    assert.ok(matchScore('giacca blu', 'Giacca di prova BLU') > 0);
    assert.equal(matchScore('giacca rossa', 'Giacca di prova blu'), 0);
    assert.ok(matchScore('gia', 'Giacca') > matchScore('acca', 'Giacca'), 'l\'inizio della parola conta di più');
    assert.equal(matchScore('', 'qualsiasi'), 1);
  });
  it('sezioni, comandi e annunci (da 2 lettere)', () => {
    const sections = [{ title: 'Da cancellare' }, { title: 'Impostazioni', keywords: 'opzioni' }];
    const actions = [{ id: 'a', label: 'Backup completo', group: 'data', menu: true }, { id: 'b', label: 'Esporta per Excel', keywords: 'csv', group: 'data' }];
    const listings = Array.from({ length: 12 }, (_, i) => ({ id: `ebay:${i}`, title: `Lampada finta ${i}`, externalId: String(9000 + i) }));
    let r = paletteResults('', { sections, actions, listings });
    assert.equal(r.sections.length, 2);
    assert.deepEqual(r.actions.map((a) => a.id), ['a'], 'senza ricerca: i comandi principali');
    assert.equal(r.listings.length, 0);
    r = paletteResults('csv', { sections, actions, listings });
    assert.deepEqual(r.actions.map((a) => a.id), ['b'], 'cerca anche nelle parole chiave');
    r = paletteResults('opzioni', { sections, actions, listings });
    assert.equal(r.sections[0].title, 'Impostazioni');
    r = paletteResults('lampada', { sections, actions, listings, maxListings: 8 });
    assert.equal(r.listings.length, 8);
    assert.equal(r.moreListings, 4);
    r = paletteResults('9003', { sections, actions, listings });
    assert.deepEqual(r.listings.map((l) => l.id), ['ebay:3'], 'anche per numero dell\'annuncio');
    r = paletteResults('l', { sections, actions, listings });
    assert.equal(r.listings.length, 0, 'una lettera sola non cerca negli annunci');
  });
});

describe('Comandi e sezioni della 2.0', (it) => {
  const ctx = { checkStatus() {}, analyze() {}, refresh: async () => {}, withProgress: (t, fn) => fn(() => {}), applyTheme() {} };
  it('ogni comando ha id unico, icona esistente, gruppo e azione', () => {
    const list = buildActions(ctx);
    assert.atLeast(list.length, 15);
    const ids = new Set();
    const groups = new Set(ACTION_GROUPS.map(([g]) => g));
    for (const a of list) {
      assert.ok(!ids.has(a.id), `id ripetuto: ${a.id}`);
      ids.add(a.id);
      assert.ok(ICONS[a.icon], `icona mancante: ${a.id} (${a.icon})`);
      assert.ok(groups.has(a.group), `gruppo sconosciuto: ${a.id}`);
      assert.equal(typeof a.run, 'function');
      assert.ok(a.label);
    }
    assert.ok(ids.has('legacy'), 'c\'è sempre il ritorno alla UI Legacy');
    assert.ok(ids.has('backup') && ids.has('export-csv') && ids.has('publish'));
  });
  it('il menu Strumenti resta corto (al massimo 20 voci)', () => {
    assert.atMost(buildActions(ctx).filter((a) => a.menu).length, 20);
  });
  it('senza estensione i comandi che la richiedono sono spenti, con il motivo', () => {
    const pub = buildActions(ctx).find((a) => a.id === 'publish');
    assert.ok(pub.disabled && /estensione/i.test(pub.disabled));
  });
  it('ogni pagina sta in una sola sezione e ha titolo e descrizione', () => {
    const routes = ['dashboard', 'migrazione', 'verifiche', 'venduti', 'cataloghi', 'vinted', 'importa', 'impostazioni', 'novita'];
    for (const r of routes) {
      assert.equal(SECTIONS.filter((s) => s.routes.includes(r)).length, 1, `pagina ${r}`);
      assert.ok(PAGES[r]?.tab && PAGES[r]?.sub, `titolo di ${r}`);
      assert.ok(ICONS[sectionOf(r).icon]);
    }
    assert.equal(sectionOf('migrazione').key, 'migration');
    assert.equal(sectionOf('venduti').key, 'sales');
    assert.equal(sectionOf('verifiche').key, 'checks');
    assert.ok(!PAGES['da-cancellare'] && !PAGES['solo-vinted']);
    assert.equal(sectionOf('sconosciuta').key, 'home');
  });
});
