// Pilota automatico: le regole, e il giro completo su un modulo di Vinted
// finto (tests/mock/items/new) con il vero content.js. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import '../../cronobridge/autopilot-core.js';
import { excludedKeys } from '../../app/js/ui/autopilot-ui.js';

const core = globalThis.CronoBridgeAutopilotCore;
const RULES = [
  { words: ['libro', 'romanzo'], path: ['Intrattenimento', 'Libri'] },
  { words: ['top', 't-shirt'], path: ['Donna', 'Vestiti', 'Top e t-shirt'], man: ['Uomo', 'Vestiti', 'Camicie e t-shirt'] },
];

const item = (n, extra = {}) => ({
  key: `duofind:${n}`, title: `Romanzo di prova numero ${n}`, description: 'Un romanzo inventato, in buono stato.',
  price: '12', originalPrice: '12', sourceCondition: 'Usato', imageUrls: [`https://i.ebayimg.com/images/g/x${n}/s-l1600.jpg`], status: 'pending', ...extra,
});

describe('Pilota automatico: regole', (it) => {
  it('la condizione non si indovina', () => {
    assert.equal(core.mapCondition('Usato'), 'Buone');
    assert.equal(core.mapCondition('Nuovo con etichette'), 'Nuovo con cartellino');
    assert.equal(core.mapCondition('Nuovo'), 'Nuovo senza cartellino');
    assert.equal(core.mapCondition('Come nuovo'), 'Ottime');
    assert.equal(core.mapCondition('Condizioni accettabili'), 'Discrete');
    assert.equal(core.mapCondition('https://schema.org/UsedCondition'), 'Buone');
    assert.equal(core.mapCondition('Per parti o non funzionante'), '');
    assert.equal(core.mapCondition('Ricondizionato'), '');
    assert.equal(core.mapCondition(''), '');
    assert.equal(core.conditionFor({ sourceCondition: '' }, { defaultCondition: 'Buone' }), 'Buone');
  });
  it('la categoria vale solo se scelta o scritta per intero', () => {
    assert.deepEqual(core.categoryFor({ title: 'Libro antico' }, [], RULES), ['Intrattenimento', 'Libri']);
    assert.equal(core.categoryFor({ title: 'Laptop usato' }, [], RULES), null, '«top» dentro «laptop» non conta');
    assert.equal(core.categoryFor({ title: 'Top rosso' }, [], RULES), null, 'uomo o donna non si capisce');
    assert.deepEqual(core.categoryFor({ title: 'Top donna rosso' }, [], RULES)[0], 'Donna');
    assert.deepEqual(core.categoryFor({ title: 'T-shirt uomo' }, [], RULES)[0], 'Uomo');
    assert.deepEqual(core.categoryFor({ title: 'Cosa', parametri: { categoryFinal: 'Casa > Stoviglie' } }, [], RULES), ['Casa', 'Stoviglie']);
    assert.equal(core.categoryFor({ title: 'Cosa', sourceCategory: 'Oggetti vari' }, [], RULES), null);
  });
  it('le regole vere: uomo/donna e bambini', async () => {
    const src = await (await fetch(new URL('../../cronobridge/category-rules.js', import.meta.url))).text();
    const rules = new Function(`${src}; return EVA_CATEGORY_RULES;`)();
    assert.deepEqual(core.categoryFor({ title: 'Zaino uomo nero' }, [], rules), ['Uomo', 'Borse e zaini', 'Zaini']);
    assert.deepEqual(core.categoryFor({ title: 'Romanzo giallo' }, [], rules), ['Libri e media', 'Libri', 'Narrativa']);
    assert.equal(core.categoryFor({ title: 'Felpa bambino' }, [], rules), null);
    assert.equal(core.categoryFor({ title: 'Lettore DVD' }, [], rules).at(-1), 'Lettori DVD');
  });
  it('cosa manca per pubblicare da solo', () => {
    assert.deepEqual(core.missingData(item(1), {}, [], RULES), []);
    assert.deepEqual(core.missingData(item(1, { sourceCondition: '', imageUrls: [], description: '' }), {}, [], RULES), ['descrizione', 'foto', 'condizione']);
  });
  it('salta esclusi, falliti, già provati e pubblicati', () => {
    const q = [item(1, { status: 'published' }), item(2, { autoError: 'x' }), item(3), item(4), item(5)];
    assert.equal(core.nextIndex(q, { exclude: ['duofind:3'], seen: ['duofind:4'] }), 4);
  });
  it('pagina di successo e opzioni nei limiti', () => {
    assert.ok(core.isSessionPath('/session-refresh'));
    assert.ok(!core.isLoginPath('/session-refresh'));
    assert.ok(core.isLoginPath('/member/register/select_type'));
    assert.equal(core.normalizeOptions({}).defaultCondition, 'Buone');
    assert.equal(core.normalizeOptions({ defaultCondition: '' }).defaultCondition, '');
    assert.ok(core.isSuccessPath('/member/123-nome'));
    assert.ok(core.isSuccessPath('/items/456-libro'));
    assert.ok(!core.isSuccessPath('/items/new'));
    assert.ok(!core.isSuccessPath('/member/register/select_type'));
    assert.ok(!core.isSuccessPath('/items/456/edit'));
    const o = core.normalizeOptions({ mode: 'boh', limit: 999, pauseSec: 1, parcel: 'Enorme' });
    assert.deepEqual([o.mode, o.limit, o.pauseSec, o.parcel], ['check', 30, 10, 'Medio']);
  });
  it('dall\'app: non ripubblica ciò che è già su Vinted o non è più in vendita', () => {
    const byId = new Map([['a', {}], ['b', {}], ['c', { availability: { state: 'sold' } }]]);
    const view = { matchOf: new Map([['a', 'v1']]), reviewOf: new Map() };
    assert.deepEqual(excludedKeys({ 'duofind:a': 'pending', 'duofind:b': 'pending', 'duofind:c': 'pending', altro: 'pending' }, byId, view), ['duofind:a', 'duofind:c']);
  });
});

async function mockPage(params = '') {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:900px;height:900px';
  frame.src = new URL(`../mock/items/new/index.html${params}`, import.meta.url).href;
  document.body.append(frame);
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  return { win: frame.contentWindow, close: () => frame.remove() };
}

async function finished(win, timeoutMs = 45000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const s = win.mock.store.cronoBridgeAutopilot;
    if (s && !s.running) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`il giro non è finito: ${JSON.stringify(win.mock.store.cronoBridgeAutopilot)}`);
}

async function withPage(params, fn) {
  const page = await mockPage(params);
  try { await fn(page.win); } finally { page.close(); }
}

describe('Pilota automatico: modulo di Vinted finto', (it) => {
  it('pubblica in fila e salta quello senza condizione', () => withPage('', async (win) => {
    win.start([item(1), item(2, { sourceCondition: '' }), item(3)]);
    const s = await finished(win);
    assert.equal(s.done, 2, JSON.stringify(s.blocked));
    assert.equal(s.blocked.length, 1);
    assert.ok(/condizion/.test(s.blocked[0].reason), s.blocked[0].reason);
    assert.equal(win.mock.clicks, 2);
    const [first] = win.mock.published;
    assert.equal(first.condition, 'Buone');
    assert.equal(first.category, 'Libri e media > Libri > Narrativa');
    assert.equal(first.price, '12');
    assert.equal(first.photos, 1);
    assert.ok(first.parcel, 'pacco medio scelto');
    assert.deepEqual(win.mock.store.queue.map((q) => q.status), ['published', 'pending', 'published']);
    assert.equal(win.mock.store.cronoBridgeArchiveItems.length, 2);
    assert.equal(win.mock.store.cronoBridgeAutopilotDay.count, 2);
  }));
  it('un errore di Vinted: l\'annuncio non risulta pubblicato e non si riprova da solo', () => withPage('?esito=errore', async (win) => {
    win.start([item(1)]);
    const s = await finished(win);
    assert.equal(s.done, 0);
    assert.ok(/marca è obbligatoria/.test(s.blocked[0].reason), s.blocked[0].reason);
    assert.equal(win.mock.store.queue[0].status, 'pending');
    assert.ok(win.mock.store.queue[0].autoError);
    assert.equal(win.mock.clicks, 1);
  }));
  it('esito incerto: si ferma e non ripubblica', () => withPage('?esito=silenzio', async (win) => {
    win.start([item(1), item(2)]);
    const s = await finished(win);
    assert.ok(/incerto/.test(s.reason), s.reason);
    assert.equal(win.mock.clicks, 1);
    assert.ok(/incerto/i.test(win.mock.store.queue[0].autoError));
  }));
  it('verifica anti-robot: si ferma senza toccare niente', () => withPage('?captcha=1', async (win) => {
    win.start([item(1)]);
    const s = await finished(win);
    assert.ok(/anti-robot/.test(s.reason), s.reason);
    assert.equal(win.mock.clicks, 0);
  }));
  it('abbigliamento: reparto giusto, marca, taglia e condizione', () => withPage('', async (win) => {
    win.start([item(1, { title: 'T-shirt uomo di prova', brand: 'Marcainventata', size: 'M', color: 'nero' }), item(2, { title: 'Maglietta donna di prova' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    const [shirt] = win.mock.published;
    assert.equal(shirt.category, 'Uomo > Vestiti > Camicie e t-shirt > T-shirt');
    assert.equal(shirt.brand, 'Utilizza "Marcainventata" come brand');
    assert.equal(shirt.size, 'M');
    assert.equal(shirt.condition, 'Buone');
    assert.ok(/taglia/.test(s.blocked[0].reason), 'senza taglia non si pubblica: ' + s.blocked[0].reason);
  }));
  it('il rinnovo della sessione non è una disconnessione', () => withPage('?via=/session-refresh', async (win) => {
    win.start([item(1)]);
    const s = await finished(win);
    assert.equal(s.done, 1, s.reason);
  }));
  it('sulla pagina di accesso invece si ferma', () => withPage('?via=/member/register/select_type', async (win) => {
    win.start([item(1)]);
    const s = await finished(win);
    assert.ok(/accesso/.test(s.reason), s.reason);
    assert.equal(win.mock.clicks, 0);
  }));
  it('senza categoria sicura compila lo stesso titolo e prezzo, ma non pubblica', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Oggetto misterioso di prova' })]);
    const s = await finished(win);
    assert.ok(/categoria/.test(s.blocked[0]?.reason), JSON.stringify(s.blocked));
    const report = win.mock.store.queue[0].lastReport;
    assert.ok(report.titleFixed && report.priceFixed, 'titolo e prezzo compilati: ' + JSON.stringify(report));
    assert.equal(win.mock.clicks, 0);
  }));
  it('foto lente: aspetta che arrivino tutte, poi pubblica', () => withPage('?lente=1', async (win) => {
    const urls = [1, 2, 3, 4, 5].map((n) => `https://i.ebayimg.com/images/g/p${n}/s-l1600.jpg`);
    win.start([item(1, { imageUrls: urls })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].photos, 5);
  }));
  it('una foto scartata da Vinted non blocca la pubblicazione', () => withPage('?lente=1&scarta=1', async (win) => {
    const urls = [1, 2, 3].map((n) => `https://i.ebayimg.com/images/g/q${n}/s-l1600.jpg`);
    win.start([item(1, { imageUrls: urls })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].photos, 2);
  }));
  it('categoria proposta da Vinted: la tiene e compila le condizioni', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Telefono fisso anni 90 di prova' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Elettronica > Telefoni fissi');
    assert.equal(win.mock.published[0].condition, 'Buone');
  }));
  it('profumi: sempre «Nuovo con cartellino»', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Profumo di prova 100 ml' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Donna > Bellezza > Profumi');
    assert.equal(win.mock.published[0].condition, 'Nuovo con cartellino');
  }));
  it('prezzo perso dal modulo: lo riscrive prima di «Carica»', () => withPage('?prezzo=perso', async (win) => {
    win.start([item(1)]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published.length, 1);
  }));
  it('passando al prossimo non fa chiedere «Lasciare il sito?»', () => withPage('', async (win) => {
    const ask = () => { const e = new win.Event('beforeunload', { cancelable: true }); win.dispatchEvent(e); return e.defaultPrevented; };
    assert.equal(ask(), true, 'senza il pilota la richiesta resta');
    win.start([item(1), item(2)], { limit: 2 });
    const s = await finished(win);
    assert.equal(s.done, 2, JSON.stringify(s.blocked));
    const before = win.leaveAsked;
    assert.equal(ask(), false, 'col pilota che cambia pagina non si chiede');
    assert.equal(win.leaveAsked, before);
  }));
  it('categoria cercata nel catalogo con le parole del titolo', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Vaso blu di prova', description: 'Un vaso blu.' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Casa > Accessori per la casa > Vasi');
  }));
  it('«Prova»: compila ma non preme «Carica»', () => withPage('', async (win) => {
    win.start([item(1)], { mode: 'check' });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 0);
    assert.equal(win.mock.store.queue[0].status, 'pending');
  }));
});
