// Pilota automatico: le regole, e il giro completo su un modulo di Vinted
// finto (tests/mock/items/new) con il vero content.js. Solo dati inventati.
import { describe, assert } from '../lib/harness.js';
import '../../cronobridge/autopilot-core.js';
import '../../cronobridge/duo-ai-form.js';
import { excludedKeys } from '../../app/js/ui/autopilot-ui.js';

const core = globalThis.CronoBridgeAutopilotCore;
const RULES = [
  { words: ['libro', 'romanzo'], path: ['Intrattenimento', 'Libri'] },
  { words: ['top', 't-shirt'], path: ['Donna', 'Vestiti', 'Top e t-shirt'], man: ['Uomo', 'Vestiti', 'Camicie e t-shirt'] },
];

// Le regole di CronoBridge da sole, senza il vocabolario di Duo AI (che la
// pagina carica con autopilot-ui.js).
const withoutVocabulary = (fn) => async () => {
  const engine = globalThis.DuoAiCategorie;
  delete globalThis.DuoAiCategorie;
  try { await fn(); } finally { globalThis.DuoAiCategorie = engine; }
};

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
  it('la categoria vale solo se scelta o scritta per intero', withoutVocabulary(() => {
    assert.deepEqual(core.categoryFor({ title: 'Libro antico' }, [], RULES), ['Libri e media', 'Libri', 'Narrativa'], 'un libro: prima la categoria dei libri');
    assert.deepEqual(core.categoryFor({ title: 'Coso antico' }, [], [{ words: ['coso'], path: ['Intrattenimento', 'Libri'] }]), ['Intrattenimento', 'Libri']);
    assert.equal(core.categoryFor({ title: 'Laptop usato' }, [], RULES), null, '«top» dentro «laptop» non conta');
    assert.equal(core.categoryFor({ title: 'Top rosso' }, [], RULES), null, 'uomo o donna non si capisce');
    assert.deepEqual(core.categoryFor({ title: 'Top donna rosso' }, [], RULES)[0], 'Donna');
    assert.deepEqual(core.categoryFor({ title: 'T-shirt uomo' }, [], RULES)[0], 'Uomo');
    assert.deepEqual(core.categoryFor({ title: 'Cosa', parametri: { categoryFinal: 'Casa > Stoviglie' } }, [], RULES), ['Casa', 'Stoviglie']);
    assert.equal(core.categoryFor({ title: 'Cosa', sourceCategory: 'Oggetti vari' }, [], RULES), null);
    // CronoBridge indovina item.categoryPath cercando pezzi di parole («Varie» se niente): non è sicura.
    assert.equal(core.categoryFor({ title: 'Cosa', categoryPath: ['Varie'] }, [], RULES), null);
  }));
  it('Duo AI: la categoria per tutti vince su tutto, poi quella universale di CronoBridge', () => {
    const o = core.normalizeOptions({ category: 'Libri e media > Libri > Narrativa' });
    assert.deepEqual(core.categoryFor({ title: 'Top donna rosso', parametri: { categoryFinal: 'Casa > Stoviglie' } }, ['Casa'], RULES, o), ['Libri e media', 'Libri', 'Narrativa']);
    assert.deepEqual(core.categoryFor({ title: 'Cosa' }, ['Casa', 'Vasi'], RULES, core.normalizeOptions({})), ['Casa', 'Vasi']);
  });
  it('Duo AI: ISBN valido, scritto nel testo o di riserva', () => {
    assert.ok(core.validIsbn('978-88-04-66823-7'));
    assert.ok(core.validIsbn('88-04-66823-7'));
    assert.ok(core.validIsbn('123456789X'));
    assert.ok(!core.validIsbn('9788804668238'), 'cifra di controllo sbagliata');
    assert.equal(core.isbnFromText({ description: 'Romanzo. ISBN: 978-88-04-66823-7, prima edizione' }), '9788804668237');
    assert.equal(core.isbnFromText({ description: 'Codice 9788812345670 in copertina' }), '9788812345670');
    assert.equal(core.isbnFromText({ description: 'Telefono 3331234567890' }), '', 'un numero qualsiasi non è un ISBN');
    const o = core.normalizeOptions({ isbn: '978-8812345670' });
    assert.equal(o.isbn, '9788812345670');
    assert.equal(core.normalizeOptions({ isbn: '12345' }).isbn, '', 'troppo corto: non lo uso');
    assert.equal(core.isbnFor({ title: 'Libro' }, o), '9788812345670', 'quello di riserva');
    assert.equal(core.isbnFor({ title: 'Libro', description: 'ISBN 8804668237' }, o), '8804668237', 'prima quello scritto');
    assert.equal(core.isbnFor({ title: 'Libro', parametri: { isbn: '9788804668237' } }, o), '9788804668237', 'prima quello dell\'annuncio');
    assert.equal(core.isbnFor({ title: 'Libro' }, core.normalizeOptions({}), '8804668237'), '8804668237', 'poi quello di CronoBridge');
  });
  it('Vinted: ripulisce simboli, separatori e riferimenti interni dal titolo', () => {
    assert.equal(core.vintedTitle('✨ IO UCCIDO--GIORGIO FALETTI 2004(codice 225)'), 'IO UCCIDO GIORGIO FALETTI 2004');
    assert.equal(core.vintedTitle('La città-- della!!! Collana', { max: 10 }), 'La città');
    assert.equal(core.vintedTitle('iPhone H&amp;M S20+'), 'iPhone H&M S20+');
    assert.equal(core.vintedTitle('La citt&agrave; e il caff&#232;'), 'La città e il caffè');
    assert.equal(core.vintedTitle('L’ultimo, “libro”', { plain: true }), 'L ultimo libro');
    assert.equal(core.equivalentIsbn13('8804668237'), '9788804668237');
    assert.equal(core.equivalentIsbn13('0000000000'), '');
  });
  it('Duo AI: ISBN forzato ha la precedenza e accetta il segnaposto', () => {
    const book = { title: 'Libro', description: 'ISBN: 9788804668237', isbn: '9788804668237' };
    const forced = core.normalizeOptions({ isbn: '0000000000000', forceIsbn: true });
    assert.equal(core.isbnFor(book, forced, '8804668237'), '0000000000000');
    assert.equal(core.isbnFor(book, { ...forced, forceIsbn: false }), '9788804668237');
    assert.equal(core.isbnFor(book, { ...forced, isbn: '0000000000' }), '0000000000000');
    assert.ok(core.isbnError(core.normalizeOptions({ isbn: '9788804668238', forceIsbn: true })));
  });
  it('Duo AI: prezzo come in coda, di eBay o con la percentuale', () => {
    const it2 = { price: '25', originalPrice: '23,40' };
    assert.equal(core.priceFor(it2, core.normalizeOptions({})), '25');
    assert.equal(core.priceFor(it2, core.normalizeOptions({ priceRule: 'original' })), '23.40');
    assert.equal(core.priceFor(it2, core.normalizeOptions({ priceRule: 'percent', pricePercent: 10, priceRound: '5' })), '25');
    assert.equal(core.priceFor(it2, core.normalizeOptions({ priceRule: 'percent', pricePercent: -20, priceRound: '1' })), '19');
    assert.equal(core.priceFor(it2, core.normalizeOptions({ priceRule: 'percent', pricePercent: 0, priceRound: '0.5' })), '23.50');
    assert.equal(core.priceFor({ originalPrice: '0,80' }, core.normalizeOptions({ priceRule: 'percent', pricePercent: -50, priceRound: '0' })), '1', 'mai sotto 1 €');
    assert.equal(core.priceFor({ originalPrice: '2' }, core.normalizeOptions({ priceRule: 'percent', pricePercent: 0, priceRound: '5' })), '5', 'arrotondato a 5 €: almeno 5');
    assert.equal(core.priceFor({}, core.normalizeOptions({ priceRule: 'original' })), '');
  });
  it('Duo AI: salta per poche foto o prezzo sotto il minimo', () => {
    const urls = (n) => Array.from({ length: n }, (_, i) => `https://i.ebayimg.com/images/g/m${i}/s-l1600.jpg`);
    assert.equal(core.skipByOptions({ imageUrls: urls(1), price: '10' }, core.normalizeOptions({})), '');
    assert.ok(/foto/.test(core.skipByOptions({ imageUrls: urls(1), price: '10' }, core.normalizeOptions({ minPhotos: 2 }))));
    assert.ok(/minimo/.test(core.skipByOptions({ imageUrls: urls(3), price: '4' }, core.normalizeOptions({ minPrice: 5 }))));
    assert.equal(core.skipByOptions({ imageUrls: urls(3), price: '5' }, core.normalizeOptions({ minPrice: 5 })), '');
  });
  it('alcolici sì, bicchieri e libri sul vino no', () => {
    assert.ok(core.isAlcohol('Grappa barricata 70 cl'));
    assert.ok(core.isAlcohol('Bottiglia di vino rosso 1998'));
    assert.ok(!core.isAlcohol('Calici da vino in cristallo'));
    assert.ok(!core.isAlcohol('Bicchieri da birra vintage'));
    assert.ok(!core.isAlcohol('Libro sul vino italiano'));
    assert.ok(!core.isAlcohol('Insegna birra Peroni latta'));
    assert.ok(!core.isAlcohol('Rumore bianco'), 'parole intere');
  });
  it('Duo AI: le esclusioni usano la categoria Vinted del libro', () => {
    const manual = { title: 'Libro di calcio: la storia dei campionati', sourceCategory: 'Sport', isbn: '9788804668237' };
    const comic = { title: 'Fumetti di Topolino', sourceCategory: 'Libri e riviste' };
    const options = core.normalizeOptions({ skipCategories: ['sport', 'riviste'] });
    assert.equal(core.skipByOptions(manual, options), '');
    assert.equal(core.categoryPlan({ title: 'Il grande campione', sourceCategory: 'Sport', bookSource: true }, [], [], options).guesses[0].at(-1), 'Narrativa');
    assert.ok(/Riviste e fumetti/.test(core.skipByOptions(comic, options)));
    assert.deepEqual(core.categoryPlan({ title: 'Enciclopedia storica' }, [], [], {}).guesses.map(p => p.at(-1)), ['Saggistica', 'Narrativa']);
    assert.equal(core.categoryPlan({ title: 'Maglietta uomo manga' }, [], [], {}).publication, undefined);
  });
  it('Duo AI: il menu salva la descrizione personalizzata e mantiene il vecchio testo in fondo', () => {
    const root = document.createElement('div');
    const form = globalThis.DuoAiForm.render(root, { options: { descriptionSuffix: 'Testo già salvato.' } });
    const mode = root.querySelector('[name="descriptionMode"]');
    assert.equal(mode.value, 'append');
    mode.value = 'replace';
    mode.dispatchEvent(new Event('change', { bubbles: true }));
    assert.ok(!root.querySelector('[data-description-mode="replace"]').hidden);
    assert.ok(core.descriptionError(form.read()));
    const field = root.querySelector('[name="descriptionReplacement"]');
    field.value = 'Volume con sovraccoperta.\nGrazie!';
    assert.equal(form.read().descriptionReplacement, field.value);
    assert.equal(form.read().descriptionSuffix, 'Testo già salvato.');
    assert.equal(core.descriptionError(form.read()), '');
  });
  it('titolo pronto per Vinted: maiuscole leggibili, sigle intatte, richiami tolti', () => {
    const cases = {
      'IL FUGGIASCO - DVD': 'Il Fuggiasco - DVD',
      '✨ IO UCCIDO--GIORGIO FALETTI 2004(codice 225)': 'Io Uccido Giorgio Faletti 2004',
      "STORIA D'ITALIA VOL. III EINAUDI 1973": "Storia d'Italia Vol. III Einaudi 1973",
      'I PROMESSI SPOSI A. MANZONI': 'I Promessi Sposi A. Manzoni',
      "VASO IN CERAMICA E/O PORCELLANA DELL'OTTOCENTO": "Vaso in Ceramica E/O Porcellana dell'Ottocento",
      'LOTTO 5 LIBRI GIALLI L@@K SPEDIZIONE GRATIS': 'Lotto 5 Libri Gialli',
      'Giacca H&M tg. XL vedi foto': 'Giacca H&M tg. XL',
      'iPhone 13 Pro 128GB nero': 'iPhone 13 Pro 128GB nero',
      'Il nome della rosa di Umberto Eco': 'Il nome della rosa di Umberto Eco',
      'libro di prova': 'Libro di prova',
    };
    for (const [from, to] of Object.entries(cases)) {
      assert.equal(core.listingTitle(from), to);
      assert.equal(core.listingTitle(to), to, 'rifarlo non cambia nulla');
    }
    const long = core.listingTitle('PAROLA '.repeat(30));
    assert.ok(long.length <= 100 && /Parola$/.test(long), long);
  });
  it('Duo AI: impostazioni nei limiti', () => {
    const o = core.normalizeOptions({ limit: 300, pricePercent: 900, priceRound: '3', maxPhotos: 7, minPhotos: 9, dailyCap: 50, forceCondition: 'Boh', category: ' Casa >  Vasi ', descriptionSuffix: 'x'.repeat(900), brand: '  Royal   Copenhagen ' });
    assert.deepEqual([o.limit, o.pricePercent, o.priceRound, o.maxPhotos, o.minPhotos, o.dailyCap, o.forceCondition, o.category, o.descriptionSuffix.length, o.brand],
      [300, 200, '5', 20, 1, undefined, '', 'Casa > Vasi', 500, 'Royal Copenhagen']);
    assert.equal(core.normalizeOptions({ limit: '1.5' }).limit, core.DEFAULT_OPTIONS.limit);
    const d = core.normalizeOptions({});
    assert.deepEqual([d.categoryAuto, d.brandFromTitle, d.perfumeNew, d.priceRule, d.pricePercent, d.minPrice], [true, true, true, 'queue', 10, 0]);
    assert.equal(core.normalizeOptions({ pricePercent: '' }).pricePercent, 10, 'campo vuoto: il valore consigliato');
    assert.equal(core.normalizeOptions({ pricePercent: '0' }).pricePercent, 0);
    assert.equal(d.textCase, 'smart');
    assert.equal(core.normalizeOptions({ textCase: 'cronobridge' }).textCase, 'cronobridge');
    assert.equal(core.normalizeOptions({ textCase: 'keep' }).textCase, 'keep');
    assert.equal(core.normalizeOptions({ textCase: 'strano' }).textCase, 'smart');
    assert.deepEqual(core.upgradeOptions({ maxPhotos: 10, textCase: 'cronobridge', limit: 5 }), { maxPhotos: 20, textCase: 'smart', limit: 5 });
    assert.deepEqual(core.upgradeOptions({ maxPhotos: 5, textCase: 'keep' }), { maxPhotos: 5, textCase: 'keep' }, 'le scelte diverse restano');
    assert.equal(core.conditionFor({ sourceCondition: 'Usato' }, core.normalizeOptions({ forceCondition: 'Ottime' })), 'Ottime');
  });
  it('le regole vere: uomo/donna e bambini', withoutVocabulary(async () => {
    const src = await (await fetch(new URL('../../cronobridge/category-rules.js', import.meta.url))).text();
    const rules = new Function(`${src}; return EVA_CATEGORY_RULES;`)();
    assert.deepEqual(core.categoryFor({ title: 'Zaino uomo nero' }, [], rules), ['Uomo', 'Borse e zaini', 'Zaini']);
    assert.deepEqual(core.categoryFor({ title: 'Romanzo giallo' }, [], rules), ['Libri e media', 'Libri', 'Narrativa']);
    assert.equal(core.categoryFor({ title: 'Felpa bambino' }, [], rules), null);
    assert.equal(core.categoryFor({ title: 'Lettore DVD' }, [], rules).at(-1), 'Lettori DVD');
  }));
  it('Duo AI: il vocabolario delle categorie di Vinted', () => {
    const cat = globalThis.DuoAiCategorie;
    assert.ok(cat, 'il vocabolario è caricato');
    const st = cat.stats();
    assert.equal(st.unknownPaths.length, 0, 'ogni percorso esiste nel catalogo');
    assert.ok(st.paths / st.leaves > 0.95, 'copre quasi tutte le categorie');
    const at = (title) => (core.categoryFor({ title }, [], RULES) || []).join(' > ');
    assert.equal(at('Controller colore militare PS5'), 'Elettronica > Videogiochi e console > Controller', '«militare» è solo un colore');
    assert.equal(at('Elmetto militare tedesco ww2'), 'Hobby e collezionismo > Cimeli > Altri cimeli');
    assert.equal(at('Barbie anni 90 originale'), 'Bambini > Giocattoli > Bambole e accessori > Bambole');
    assert.equal(at('Trapano avvitatore Bosch'), 'Casa > Attrezzi e bricolage > Elettroutensili > Trapani > Trapani avvitatori');
    assert.equal(at('Profumo Chanel n5 100ml'), 'Donna > Bellezza > Profumi');
    assert.equal(at('Passeggino Bugaboo Fox'), 'Bambini > Passeggini, marsupi e seggiolini per auto > Passeggini e carrozzine');
    assert.equal(at('Scarpe da calcio Nike'), '', 'donna o uomo non è scritto: non tira a indovinare');
    assert.equal(at('Libro antico').split(' > ')[0], 'Libri e media');
  });
  it('Duo AI: categorie da saltare', () => {
    const o = core.normalizeOptions({ skipCategories: ['profumi', 'Casa > Animali', '', 'profumi'] });
    assert.deepEqual(o.skipCategories, ['profumi', 'Casa > Animali']);
    assert.deepEqual(core.normalizeOptions({}).skipCategories, []);
    const it2 = { title: 'Eau de toilette Dior Sauvage 100 ml', imageUrls: ['a'], price: '40' };
    assert.ok(/Profumi/.test(core.skipByOptions(it2, o)));
    assert.ok(/Animali/.test(core.skipByOptions({ title: 'Cuccia per cane taglia media', imageUrls: ['a'], price: '20' }, o)));
    assert.equal(core.skipByOptions({ title: 'Controller colore militare PS5', imageUrls: ['a'], price: '20' }, o), '');
    assert.equal(core.skipByOptions(it2, core.normalizeOptions({})), '', 'senza scelte non salta niente');
    const root = document.createElement('div');
    globalThis.DuoAiForm.render(root, { options: o });
    assert.ok(root.querySelector('input[name=skipCategories][value=profumi]').checked);
    root.querySelector('input[name=skipCategories][value=libri]').checked = true;
    assert.deepEqual(globalThis.DuoAiForm.read(root).skipCategories.sort(), ['Casa > Animali', 'libri', 'profumi']);
  });
  it('Duo AI 2.3.1: funzionamento legacy e categorie di riserva', () => {
    assert.equal(core.normalizeOptions({}).legacy, false);
    assert.equal(core.normalizeOptions({ legacy: true }).legacy, true);
    assert.equal(core.normalizeOptions({ legacy: 'sì' }).legacy, false, 'solo true lo accende');
    const rules = [{ words: ['controller'], path: ['Elettronica', 'Videogiochi', 'Accessori'] }];
    const t = { title: 'Controller colore militare PS5' };
    const plan = core.categoryPlan(t, [], rules, core.normalizeOptions({}));
    assert.equal(plan.chosen, null);
    assert.deepEqual(plan.guesses.map((p) => p.join(' > ')), ['Elettronica > Videogiochi e console > Controller', 'Elettronica > Videogiochi > Accessori'], 'prima il vocabolario, poi le regole');
    const legacy = core.normalizeOptions({ legacy: true });
    assert.deepEqual(core.categoryPlan(t, [], rules, legacy).guesses, [['Elettronica', 'Videogiochi', 'Accessori']], 'legacy: solo le regole');
    assert.deepEqual(core.categoryFor(t, [], rules, legacy), ['Elettronica', 'Videogiochi', 'Accessori']);
    assert.equal(core.categoryFor({ title: 'Controller colore militare PS5' }, [], [], legacy), null, 'legacy senza regole: decide Vinted');
    const mine = core.categoryPlan(t, ['Casa', 'Vasi'], rules, core.normalizeOptions({}));
    assert.deepEqual([mine.chosen, mine.guesses], [['Casa', 'Vasi'], []], 'quella scelta da te non ha riserve');
    assert.equal(core.categoryFor({ title: 'x' }, [], [{ words: ['x'], path: [] }]), null, 'regola rotta: nessuna categoria, niente errori');
    const root = document.createElement('div');
    globalThis.DuoAiForm.render(root, { options: legacy });
    assert.ok(root.querySelector('input[name=legacy]').checked);
    root.querySelector('input[name=legacy]').checked = false;
    assert.equal(globalThis.DuoAiForm.read(root).legacy, false);
    assert.ok(/legacy/.test(globalThis.DuoAiForm.describe(legacy)));
  });
  it('Duo AI 2.3.3: controllo completo e tentativi nelle impostazioni', () => {
    const d = core.normalizeOptions({});
    assert.deepEqual([d.fullControl, d.attempts], [false, 3]);
    assert.deepEqual([core.normalizeOptions({ fullControl: true, attempts: 5 }).fullControl, core.normalizeOptions({ attempts: 5 }).attempts], [true, 5]);
    assert.equal(core.normalizeOptions({ attempts: 99 }).attempts, 3, 'valori strani: quello consigliato');
    assert.equal(core.normalizeOptions({ fullControl: 'sì' }).fullControl, false);
    const root = document.createElement('div');
    globalThis.DuoAiForm.render(root, { options: { attempts: 2 } });
    assert.ok(root.querySelector('input[name=fullControl]'), 'c\'è l\'interruttore');
    assert.equal(globalThis.DuoAiForm.read(root).attempts, 2);
    assert.equal(globalThis.DuoAiForm.read(root).fullControl, false);
  });
  it('Duo AI 2.3.2: libri riconosciuti da editore, edizione, ISBN', () => {
    const books = [
      'I MISTERI DELLA JUNGLA NERA di Emilio Salgari Malipiero 1971(codice 337)',
      'Maja e Michele Irena Jurgielewicz Salani 1984(codice 336)',
      'IL GRAN SOLE DI HIROSHIMA [Paperback] BRUCKNER KARL 1982(codice 335)',
      'ERICH MARIA REMARQUE - LA NOTTE DI LISBONA - 1^ED.1965 MONDADORI(codice 334)',
      "I GRANDI NARRATORI D'OGNI PAESE LA BUONA TERRA PEARL S. BUCK MONDADORI 1947(333)",
      'Kathleen E. Woodiwiss - LA DONNA DEL FIUME - Sonzogno 1a ed. marzo 1( codice 54)',
      'SCHILLER 1960 GUGLIELMO TELL EDIZIONI PAOLINE GRANDI SCRITTORI ( codice 57)',
    ];
    for (const title of books) {
      const path = core.categoryFor({ title }, [], [], core.normalizeOptions({ categoryAuto: false }));
      assert.ok(path && path.slice(0, 2).join(' > ') === 'Libri e media > Libri', `${title} → ${path?.join(' > ')}`);
      assert.ok(core.bookCategory({ title }, core.normalizeOptions({ legacy: true })), `anche in legacy: ${title}`);
    }
    assert.ok(core.bookCategory({ title: 'Cosa qualsiasi', description: 'ISBN 978-88-04-66823-7' }), 'l\'ISBN basta');
    for (const title of ['DVD Il nome della rosa Mondadori video', 'Topolino fumetto Mondadori 1975', 'Puzzle Ravensburger 1000 pezzi', 'Collana di perle', 'Vaso blu di prova', 'Rivista Panorama Mondadori 1980']) {
      assert.equal(core.bookCategory({ title }), null, `non è un libro: ${title}`);
    }
    assert.ok(/Libri/.test(core.skipByOptions({ title: books[0], imageUrls: ['a'], price: '9' }, core.normalizeOptions({ skipCategories: ['libri'] }))), '«salta libri» vale anche per questi');
  });
  it('cosa manca per pubblicare da solo', () => {
    assert.deepEqual(core.missingData(item(1), {}, [], RULES), []);
    assert.deepEqual(core.missingData(item(1, { sourceCondition: '', imageUrls: [], description: '' }), {}, [], RULES), ['descrizione', 'foto', 'condizione']);
  });
  it('salta esclusi, falliti, già provati e pubblicati', () => {
    const q = [item(1, { status: 'published' }), item(2, { autoError: 'x' }), item(3), item(4), item(5)];
    assert.equal(core.nextIndex(q, { exclude: ['duofind:3'], seen: ['duofind:4'] }), 4);
  });
  it('offre il recupero del lotto in pausa soltanto per gli scarti recuperabili del lotto', () => {
    const q = [item(1, { status: 'published' }), item(2, { autoError: 'ISBN richiesto' }),
      item(3, { autoError: core.UNCERTAIN }), item(4, { autoError: 'Prezzo richiesto' }), item(5)];
    const paused = { runId: 'original', paused: true, resumable: true, done: 1, limit: 5, seen: [q[1].key], onlyKeys: q.slice(0, 4).map(row => row.key) };
    assert.deepEqual(core.resumeActions(q, paused, [q[3].key]), { canResume: false, canRecover: true });
    q[1].status = 'published';
    assert.deepEqual(core.resumeActions(q, paused, [q[3].key]), { canResume: false, canRecover: false });
  });
  it('pagina di successo e opzioni nei limiti', () => {
    assert.ok(core.isSessionPath('/session-refresh'));
    assert.ok(!core.isLoginPath('/session-refresh'));
    assert.ok(core.isLoginPath('/member/register/select_type'));
    assert.equal(core.normalizeOptions({}).defaultCondition, 'Buone');
    assert.equal(core.normalizeOptions({ defaultCondition: '' }).defaultCondition, '');
    assert.ok(!core.isSuccessPath('/member/123-nome'));
    assert.ok(core.isSuccessPath('/items/456-libro'));
    assert.ok(!core.isSuccessPath('/items/new'));
    assert.ok(!core.isSuccessPath('/member/register/select_type'));
    assert.ok(!core.isSuccessPath('/items/456/edit'));
    const o = core.normalizeOptions({ mode: 'boh', limit: 999, pauseSec: 1, parcel: 'Enorme' });
    assert.deepEqual([o.mode, o.limit, o.pauseSec, o.parcel], ['check', 999, 10, 'Medio']);
  });
  it('dall\'app: non ripubblica ciò che è già su Vinted o non è più in vendita', () => {
    const byId = new Map([['a', {}], ['b', {}], ['c', { availability: { state: 'sold' } }]]);
    const view = { matchOf: new Map([['a', 'v1']]), reviewOf: new Map() };
    assert.deepEqual(excludedKeys({ 'duofind:a': 'pending', 'duofind:b': 'pending', 'duofind:c': 'pending', altro: 'pending' }, byId, view), ['duofind:a', 'duofind:c']);
  });
});

describe('Duo AI: il modulo delle impostazioni', (it) => {
  it('categoria eBay visibile nella stessa finestra e distinta dalla destinazione Vinted', () => {
    const root = document.createElement('div'); document.body.append(root);
    try {
      const form = globalThis.DuoAiForm.render(root, {
        options: { limit: 50, isbn: '0000000000' },
        sourceCategories: [{ id: '267', label: 'Libri e riviste' }, { id: '11450', label: 'Abbigliamento e accessori' }, { id: '', label: 'Tutte' }],
      });
      assert.equal(root.querySelector('[name="sourceCategory"]').value, '267');
      assert.equal(form.readSource().category.id, '267');
      assert.equal(form.read().category, '', 'la scelta eBay non imposta la destinazione Vinted');
      assert.ok(!root.querySelector('[data-source-ebay]').hidden);
      root.querySelector('[name="sourceScan"]').value = 'all';
      assert.ok(form.readSource().scanAll);
      const kind = root.querySelector('[name="sourceKind"]');
      kind.value = 'queue'; kind.dispatchEvent(new Event('change', { bubbles: true }));
      assert.ok(root.querySelector('[data-source-ebay]').hidden);
      assert.equal(form.readSource().kind, 'queue');
      assert.ok(/Segnaposto/.test(root.querySelector('[data-isbn-note]').textContent));
      assert.ok(!/cifra di controllo/.test(root.querySelector('[data-isbn-note]').textContent));
    } finally { root.remove(); }
  });
  it('controllo completo: usa il permesso dichiarato e non chiede debugger come facoltativo', async () => {
    const previous = globalThis.chrome;
    let requests = 0;
    globalThis.chrome = { permissions: { contains: async () => true, request: async () => { requests++; throw new Error('Non va chiamato'); } } };
    const root = document.createElement('div'); document.body.append(root);
    try {
      const form = globalThis.DuoAiForm.render(root);
      const box = root.querySelector('[name="fullControl"]');
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(form.read().fullControl);
      assert.equal(requests, 0);
      assert.ok(/attivo dal prossimo/.test(root.querySelector('[data-control-note]').textContent));
      globalThis.chrome.permissions.contains = async () => false;
      box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 10));
      assert.ok(!form.read().fullControl);
      assert.ok(/Ricarica DuoFind/.test(root.querySelector('[data-control-note]').textContent));
      const manifest = await (await fetch(new URL('../../manifest.json', import.meta.url))).json();
      assert.includes(manifest.permissions, 'debugger');
      assert.ok(!manifest.optional_permissions?.includes('debugger'));
    } finally { root.remove(); if (previous === undefined) delete globalThis.chrome; else globalThis.chrome = previous; }
  });
  it('mostra le scelte salvate e rilegge quelle nuove', () => {
    const root = document.createElement('div');
    document.body.append(root);
    try {
      let changed = null;
      const form = globalThis.DuoAiForm.render(root, {
        options: { mode: 'publish', limit: 10, category: 'Libri e media > Libri > Narrativa', isbn: '9788804668237', priceRule: 'percent', pricePercent: -20 },
        crono: { category: 'Casa > Vasi', isbn: '', priceStrategy: 'adjusted' },
        categories: ['Libri e media > Libri > Narrativa', 'Casa > Vasi'],
        onChange: (o) => { changed = o; },
      });
      assert.equal(root.querySelector('[name="mode"]:checked').value, 'publish');
      assert.equal(root.querySelector('[name="category"]').value, 'Libri e media > Libri > Narrativa');
      assert.equal(root.querySelectorAll('datalist option').length, 2);
      assert.ok(!root.querySelector('[data-when="percent"]').hidden, 'percentuale visibile');
      assert.ok(/✓/.test(root.querySelector('[data-isbn-note]').textContent));
      assert.ok(/Adattato/.test(root.querySelector('[name="priceRule"]').textContent));
      root.querySelector('[name="forceCondition"]').value = 'Ottime';
      root.querySelector('[name="descriptionSuffix"]').value = 'Spedisco subito.';
      root.querySelector('[name="brandFromTitle"]').checked = false;
      root.querySelector('[name="priceRule"]').value = 'queue';
      root.querySelector('[name="isbn"]').value = '123';
      root.querySelector('[name="priceRule"]').dispatchEvent(new Event('change', { bubbles: true }));
      const o = form.read();
      assert.deepEqual([o.mode, o.limit, o.forceCondition, o.descriptionSuffix, o.brandFromTitle, o.priceRule, o.isbn], ['publish', 10, 'Ottime', 'Spedisco subito.', false, 'queue', '']);
      assert.deepEqual(changed, o, 'ogni modifica si salva');
      assert.ok(root.querySelector('[data-when="percent"]').hidden, 'percentuale nascosta');
      assert.ok(/categoria Narrativa/.test(globalThis.DuoAiForm.describe(o)));
    } finally { root.remove(); }
  });
});

describe('Duo AI in CronoBridge (coda di pubblicazione)', (it) => {
  it('impostazioni salvate, anteprima e avvio', async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:-2000px;top:0;width:1000px;height:900px';
    frame.src = new URL('../mock/dashboard/index.html', import.meta.url).href;
    document.body.append(frame);
    try {
      const win = frame.contentWindow;
      const until = Date.now() + 15000;
      while (!(win.mock?.ready && win.document.querySelector('#duoAiForm [name="mode"]')) && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
      const doc = win.document;
      assert.ok(doc.querySelector('#duoAiForm [name="mode"]'), 'modulo di Duo AI disegnato');
      // Anteprima: la grappa si salta, il romanzo prende l'ISBN scritto nella descrizione.
      doc.querySelector('#duoAiPreviewBox').open = true;
      doc.querySelector('#duoAiPreviewBox').dispatchEvent(new Event('toggle'));
      const rows = [...doc.querySelectorAll('#duoAiPreview tbody tr')];
      assert.equal(rows.length, 5);
      assert.ok(/Alcolici/.test(rows[2].textContent), rows[2].textContent);
      assert.ok(!/Salta/.test(rows[3].textContent), 'i calici da vino non sono alcolici: ' + rows[3].textContent);
      assert.ok(/9788804668237/.test(rows[0].textContent));
      assert.ok(/Nuovo con cartellino/.test(rows[1].textContent), 'profumo');
      // Una modifica si salva per DuoFind e CronoBridge insieme.
      const cond = doc.querySelector('[name="forceCondition"]');
      cond.value = 'Ottime';
      cond.dispatchEvent(new Event('change', { bubbles: true }));
      const italian = doc.querySelector('[name="forceItalian"]');
      assert.equal(italian.checked, false);
      italian.click();
      const count = doc.querySelector('[name="limit"]');
      count.value = '200';
      count.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(win.mock.store.duoAiOptions?.forceCondition, 'Ottime');
      assert.equal(win.mock.store.duoAiOptions?.forceItalian, true);
      assert.equal(win.mock.store.duoAiOptions?.limit, 200);
      doc.querySelector('#duoAiStart').click();
      await new Promise((r) => setTimeout(r, 300));
      const startMsg = win.mock.sent.find((m) => m.type === 'cbAutoStart');
      assert.ok(startMsg, 'avvio chiesto al service worker');
      assert.equal(startMsg.options.forceCondition, 'Ottime');
      assert.equal(startMsg.options.forceItalian, true);
      assert.equal(startMsg.options.limit, 200);
      assert.ok(/al lavoro/.test(doc.querySelector('#duoAiStatus').textContent), doc.querySelector('#duoAiStatus').textContent);
      assert.ok(doc.querySelector('#duoAiStart').disabled, 'non si avvia due volte');
    } finally { frame.remove(); }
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
  it('modulo INPUT: libro antico senza ISBN, categoria radio, condizioni e testi conservati', () => withPage('?layout=input&isbnAutofill=1', async (win) => {
    win.start([item(1, { title: 'Romanzo antico edizione 1890', description: 'Volume antico senza codice ISBN.' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    const book = win.mock.published[0];
    assert.equal(book.category, 'Libri e media > Libri > Narrativa');
    assert.equal(book.condition, 'Buone');
    assert.equal(book.isbn, '0000000000000');
    assert.equal(book.title, 'Romanzo antico edizione 1890');
    assert.ok(book.description.toLowerCase().includes('volume antico senza codice isbn.'), book.description);
  }));
  it('Duo AI: seleziona Italiano nel menu reale della lingua dopo i tredici zeri', () => withPage('?layout=input&lingua=tardi&menuLingua=vinted', async (win) => {
    win.start([item(1, { title: 'Romanzo antico edizione 1890' })], { isbn: '0000000000' });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 1, 'compilazione completata prima del primo invio');
    assert.equal(win.mock.published[0].isbn, '0000000000000');
    assert.equal(win.mock.published[0].language, 'Italiano');
    assert.equal(win.mock.languageChanges, 1);
  }));
  it('Duo AI: conserva la lingua del libro già compilata dal catalogo', () => withPage('?lingua=catalogo', async (win) => {
    win.start([item(1, { title: 'Romanzo in francese', isbn: '9788804668237' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].isbn, '9788804668237');
    assert.equal(win.mock.published[0].language, 'Francese');
  }));
  it('Duo AI: forza Italiano anche quando la lingua è già selezionata e il libro ha un ISBN', () => withPage('?lingua=catalogo&menuLingua=vinted', async (win) => {
    win.start([item(1, { title: 'Romanzo di esempio', isbn: '9788804668237' })], { forceItalian: true });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 1);
    assert.equal(win.mock.published[0].isbn, '9788804668237');
    assert.equal(win.mock.published[0].language, 'Italiano');
  }));
  it('Duo AI: seleziona Italiano dopo il rifiuto esplicito per la lingua e riprova una sola volta', () => withPage('?lingua=errore&menuLingua=vinted', async (win) => {
    win.start([item(1, { title: 'Romanzo antico edizione 1890' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.published.length, 1);
    assert.equal(win.mock.published[0].language, 'Italiano');
  }));
  it('modulo INPUT: ISBN reale prioritario, ricerche e dettagli lenti', () => withPage('?layout=input&searchDelay=1900&detailDelay=1700', async (win) => {
    win.start([item(1, { description: 'ISBN 978-88-04-66823-7. Un romanzo.' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].isbn, '9788804668237');
    assert.equal(win.mock.published[0].condition, 'Buone');
  }));
  it('modulo INPUT: taglia e marca funzionano anche senza pulsanti', () => withPage('?layout=input', async (win) => {
    win.start([item(1, { title: 'T-shirt uomo di prova', brand: 'Nike', size: 'M', color: 'nero' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].size, 'M');
    assert.equal(win.mock.published[0].brand, 'Nike');
  }));
  it('si ferma al numero di pubblicazioni richiesto', () => withPage('?layout=input', async (win) => {
    win.start([item(1), item(2), item(3)], { limit: 2 });
    const s = await finished(win);
    assert.equal(s.done, 2, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.store.queue[2].status, 'pending');
  }));
  it('Duo AI: mette in pausa dopo il risultato dell’annuncio in corso e riprende dallo stesso lotto', () => withPage('?esito=conferma', async (win) => {
    const queue = [item(1), item(2), item(3)];
    win.start(queue, { limit: 2, onlyKeys: queue.slice(0, 2).map(item => item.key) });
    const until = Date.now() + 15000;
    while (!win.mock.clicks && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(win.mock.clicks, 1);
    win.mock.store[core.PAUSE_KEY] = 'test';
    const paused = await finished(win);
    assert.ok(paused.paused, paused.reason);
    assert.equal(paused.done, 1);
    assert.equal(win.mock.store.queue[0].status, 'published');
    assert.equal(win.mock.store.queue[1].status, 'pending');
    win.mock.store.cronoBridgeAutopilot = { ...paused, runId: 'resumed', running: true, paused: false, phase: 'waiting', nextAt: 0 };
    const resumed = await finished(win);
    assert.equal(resumed.done, 2);
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.store.queue[2].status, 'pending');
  }));
  it('Duo AI: senza conferma, il profilo non basta per segnare pubblicato', () => withPage('?esito=solo-profilo', async win => {
    win.start([item(1)]);
    const result = await finished(win);
    assert.equal(result.done, 0);
    assert.ok(/incerto/i.test(win.mock.store.queue[0].autoError));
  }));
  it('Duo AI: Vai avanti salta soltanto il conto alla rovescia fra due pubblicazioni', () => withPage('?pausa=1', async win => {
    win.start([item(1), item(2)], { limit: 2, pauseSec: 90 });
    const until = Date.now() + 15000;
    let advance;
    while (!(advance = win.document.querySelector('[data-cbap="advance"]')) && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(advance, 'il tasto appare durante la pausa dopo il primo risultato');
    assert.equal(win.mock.clicks, 1);
    advance.click();
    const result = await finished(win, 15000);
    assert.equal(result.done, 2);
    assert.equal(win.mock.clicks, 2);
    assert.ok(!win.document.querySelector('[data-cbap="advance"]'));
  }));
  it('Duo AI: ricompila prezzo e ISBN insieme e riprova dopo la scomparsa degli errori', () => withPage('?esito=ricompila-campi', async win => {
    win.start([item(1)], { isbn: '0000000000000', forceIsbn: true });
    const result = await finished(win);
    assert.equal(result.done, 1, JSON.stringify(result.blocked));
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.published[0].isbn, '0000000000000');
    assert.equal(win.mock.published[0].price, '12');
  }));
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
  it('Duo AI: semplifica una volta il titolo dopo un rifiuto esplicito', () => withPage('?esito=formato-titolo&maxtitle=65', async (win) => {
    win.start([item(1, { title: "L’ultimo libro, Romanzo di prova --- titolo con troppe informazioni (codice 225)" })]);
    const state = await finished(win);
    assert.equal(state.done, 1, JSON.stringify(state.blocked));
    assert.equal(win.mock.clicks, 2);
    assert.ok(win.mock.published[0].title.toLowerCase().startsWith('l ultimo libro romanzo'));
    assert.ok(win.mock.published[0].title.length <= 65);
    assert.ok(!/225/.test(win.mock.published[0].title));
  }));
  it('Duo AI: ISBN rifiutato si converte solo se identifica la stessa edizione', () => withPage('?esito=formato-isbn&isbnAutofill=1', async (win) => {
    win.start([item(1, { title: 'Libro di esempio da conservare', isbn: '8804668237' })]);
    const state = await finished(win);
    assert.equal(state.done, 1, JSON.stringify(state.blocked));
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.published[0].isbn, '9788804668237');
    assert.equal(win.mock.published[0].title, 'Libro di esempio da conservare');
  }));
  it('Duo AI: tre rifiuti sul titolo non fermano gli altri annunci', () => withPage('?esito=formato-titolo-fisso', async (win) => {
    win.start([1, 2, 3].map(n => item(n, { title: 'libro incompatibile ' + n })).concat(item(4)));
    const state = await finished(win);
    assert.equal(state.blocked.length, 3);
    assert.equal(state.done, 1);
    assert.equal(win.mock.clicks, 4);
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
    assert.ok(!/tentativi/.test(s.blocked[0].reason), 'la taglia che manca nei dati non si riprova: ' + s.blocked[0].reason);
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
  it('Duo AI: categoria per tutti, ISBN di riserva, condizione per tutti, testo in fondo', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Vaso blu di prova' }), item(2, { description: 'Un romanzo. ISBN 978-88-04-66823-7.' })], {
      category: 'Libri e media > Libri > Narrativa', isbn: '9788812345670', forceCondition: 'Ottime', descriptionSuffix: 'Spedisco entro 24 ore.',
    });
    const s = await finished(win);
    assert.equal(s.done, 2, JSON.stringify(s.blocked));
    const [vase, novel] = win.mock.published;
    assert.equal(vase.category, 'Libri e media > Libri > Narrativa', 'la categoria per tutti vince sul titolo');
    assert.equal(vase.isbn, '9788812345670', 'ISBN di riserva');
    assert.equal(novel.isbn, '9788804668237', 'prima quello scritto nella descrizione');
    assert.equal(vase.condition, 'Ottime');
    assert.ok(vase.description.endsWith('Spedisco entro 24 ore.'), vase.description);
    assert.ok(/romanzo inventato/i.test(vase.description), vase.description);
  }));
  it('Duo AI: scrive l’ISBN forzato anche quando il libro ne ha già uno', () => withPage('?layout=input&isbnAutofill=1', async (win) => {
    win.start([item(1, { isbn: '9788804668237', description: 'Volume con ISBN 9788804668237.' })],
      { forceIsbn: true, isbn: '0000000000' });
    const state = await finished(win);
    assert.equal(state.done, 1, JSON.stringify(state.blocked));
    assert.equal(win.mock.published[0].isbn, '0000000000000');
    assert.equal(win.mock.store.queue[0].isbn, '9788804668237');
  }));
  it('Duo AI: descrizione sostitutiva esatta dopo l’ISBN e senza consultare la descrizione eBay', () => withPage('?layout=input&isbnAutofill=1', async (win) => {
    const replacement = 'Volume con copertina rigida.\nLe foto mostrano la copia in vendita.';
    win.start([item(1, { description: 'eBay div> - Vecchia spedizione.', isbn: '9788804668237', ebayUrl: 'https://www.ebay.it/itm/300000000001' })],
      { descriptionMode: 'replace', descriptionReplacement: replacement, descriptionSuffix: 'Testo in fondo inattivo' });
    const state = await finished(win);
    assert.equal(state.done, 1, JSON.stringify(state.blocked));
    assert.equal(win.mock.published[0].description, replacement);
    assert.equal(win.mock.published[0].isbn, '9788804668237');
    assert.equal(win.mock.descriptionRequests || 0, 0);
  }));
  it('Duo AI: ripiega su Narrativa per i libri e pulisce la descrizione copiata', () => withPage('?layout=input', async (win) => {
    win.start([item(1, { title: 'Enciclopedia di storia dello sport', sourceCategory: 'Sport', description: 'eBay div> - Volume completo.\nVedi su eBay. Buono stato.' })],
      { skipCategories: ['sport'] });
    const state = await finished(win);
    assert.equal(state.done, 1, JSON.stringify(state.blocked));
    assert.equal(win.mock.published[0].category, 'Libri e media > Libri > Narrativa');
    assert.ok(/Volume completo/i.test(win.mock.published[0].description));
    assert.ok(!/ebay|div>/i.test(win.mock.published[0].description));
  }));
  it('Duo AI: la descrizione resta com’è scritta, con gli a capo e senza «eBay»', () => withPage('', async (win) => {
    win.start([item(1, { description: 'Volume di Mario Rossi.\n\nScheda Tecnica\n- Autore: Mario Rossi\nVenduto su eBay.', ebayUrl: 'https://www.ebay.it/itm/300000000001' })],
      { category: 'Narrativa', isbn: '9788812345670' });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].description, 'Volume di Mario Rossi.\n\nScheda Tecnica\n- Autore: Mario Rossi\nVenduto.');
  }));
  it('Duo AI: testo in fondo anche con una descrizione troppo lunga', () => withPage('?maxdesc=80', async (win) => {
    win.start([item(1, { description: 'Un romanzo inventato '.repeat(20) })], { descriptionSuffix: 'Spedisco entro 24 ore.' });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    const { description } = win.mock.published[0];
    assert.ok(description.length <= 80, description);
    assert.ok(description.endsWith('Spedisco entro 24 ore.'), description);
  }));
  it('Duo AI: maiuscole come sono scritte, boost a pagamento mai', () => withPage('?boost=1', async (win) => {
    win.start([
      item(1, { title: 'Il nome della rosa di Umberto Eco', description: 'Edizione Bompiani.\nISBN 9788804668237' }),
      item(2, { title: 'VASO IN CERAMICA DIPINTO', description: 'BELLISSIMO VASO' }),
    ], { mode: 'publish', textCase: 'keep', category: 'Narrativa' });
    const s = await finished(win);
    assert.equal(s.done, 2, JSON.stringify(s.blocked));
    const [book, vase] = win.mock.published;
    assert.equal(book.title, 'Il nome della rosa di Umberto Eco');
    assert.ok(book.description.startsWith('Edizione Bompiani.'), book.description);
    assert.equal(vase.title, 'Vaso in ceramica dipinto', 'il testo tutto maiuscolo si sistema');
    assert.ok(!book.boost && !vase.boost, 'il boost a pagamento va tolto');
  }));
  it('Duo AI: marca per tutti, prezzo +10% arrotondato, foto al massimo', () => withPage('', async (win) => {
    const urls = [1, 2, 3, 4, 5, 6, 7].map((n) => `https://i.ebayimg.com/images/g/z${n}/s-l1600.jpg`);
    win.start([item(1, { title: 'T-shirt uomo di prova', size: 'M', imageUrls: urls, price: '12', originalPrice: '12' })], {
      brand: 'Marcainventata', priceRule: 'percent', pricePercent: 10, priceRound: '5', maxPhotos: 5,
    });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    const [shirt] = win.mock.published;
    assert.equal(shirt.brand, 'Utilizza "Marcainventata" come brand');
    assert.equal(shirt.price, '15');
    assert.equal(shirt.photos, 5);
  }));
  it('Duo AI: senza categoria sicura e «salta» impostato, non la indovina', () => withPage('', async (win) => {
    // «T-shirt» senza uomo o donna: nessuna regola sicura, il catalogo ne avrebbe due.
    win.start([item(1, { title: 'T-shirt di prova', description: 'Una maglietta.' })], { categoryAuto: false });
    const s = await finished(win);
    assert.equal(s.done, 0);
    assert.ok(/categoria/.test(s.blocked[0]?.reason), JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 0);
  }));
  it('Duo AI: categoria per tutti che Vinted non ha: salta, non ne sceglie un\'altra', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Vaso blu di prova' })], { category: 'Casa > Lampadari di cristallo' });
    const s = await finished(win);
    assert.equal(s.done, 0);
    assert.ok(/Lampadari di cristallo/.test(s.blocked[0]?.reason), JSON.stringify(s.blocked));
    assert.ok(/dopo 3 tentativi/.test(s.blocked[0]?.reason), 'prima di saltarlo lo riprova da capo: ' + s.blocked[0]?.reason);
    assert.equal(s.blocked.length, 1, 'un solo annuncio saltato, non tre');
    assert.equal(s.failures || 0, 0, 'i nuovi tentativi non contano come «non riusciti di fila»');
    assert.equal(win.mock.clicks, 0);
  }));
  it('Duo AI 2.3.3: con «1 tentativo» salta subito; i dati mancanti non si riprovano', () => withPage('', async (win) => {
    win.start([item(1, { title: 'Vaso blu di prova' }), item(2, { title: 'Maglietta donna di prova' })], { category: 'Casa > Lampadari di cristallo', attempts: 1 });
    const s = await finished(win);
    assert.equal(s.blocked.length, 2, JSON.stringify(s.blocked));
    assert.ok(!/tentativi/.test(s.blocked[0].reason), s.blocked[0].reason);
  }));
  it('Duo AI 2.3.1: categoria del vocabolario che Vinted non ha: prova le altre e pubblica', () => withPage('', async (win) => {
    win.DuoAiCategorie.classify = () => ({ path: 'Casa > Oggetti inventati > Cose di prova', confidence: 'sicura', candidates: [] });
    win.start([item(1, { title: 'Vaso blu di prova', description: 'Un vaso blu.' })]);
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Casa > Accessori per la casa > Vasi');
  }));
  it('Duo AI 2.3.1: funzionamento legacy, il vocabolario non conta', () => withPage('', async (win) => {
    win.DuoAiCategorie.classify = () => ({ path: 'Libri e media > Libri > Narrativa', confidence: 'sicura', candidates: [] });
    win.start([item(1, { title: 'Vaso blu di prova', description: 'Un vaso blu.' })], { legacy: true });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Casa > Accessori per la casa > Vasi');
  }));
  it('Duo AI: poche foto o prezzo basso, salta senza toccare il modulo', () => withPage('', async (win) => {
    win.start([item(1), item(2, { price: '3', originalPrice: '3' })], { minPhotos: 2 });
    const s = await finished(win);
    assert.equal(s.done, 0);
    assert.equal(s.blocked.length, 2);
    assert.ok(/foto/.test(s.blocked[0].reason), s.blocked[0].reason);
    assert.equal(win.mock.clicks, 0);
  }));
  it('Duo AI: supera il vecchio limite di 50 e si ferma alla quantità del lotto', () => withPage('', async (win) => {
    const now = new Date();
    const date = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    win.mock.store.cronoBridgeAutopilotDay = { date, count: 50 };
    win.start([item(1), item(2), item(3)], { dailyCap: 50, limit: 51, done: 49 });
    const s = await finished(win);
    assert.equal(s.done, 51, s.reason);
    assert.equal(win.mock.clicks, 2);
    assert.equal(win.mock.store.queue[2].status, 'pending');
  }));
  it('«Prova»: compila ma non preme «Carica»', () => withPage('', async (win) => {
    win.start([item(1)], { mode: 'check' });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.clicks, 0);
    assert.equal(win.mock.store.queue[0].status, 'pending');
    assert.ok(/Prova finita: non ho pubblicato niente/.test(s.reason), s.reason);
    assert.equal(globalThis.DuoAiForm.startLabel('check'), 'Avvia la prova (non pubblica)');
    assert.equal(globalThis.DuoAiForm.startLabel('publish'), 'Avvia e pubblica');
  }));
  it('Duo AI 2.3.2: un libro senza la parola «libro» prende la categoria e si pubblica', () => withPage('', async (win) => {
    win.start([item(1, { title: 'ERICH MARIA REMARQUE - LA NOTTE DI LISBONA - 1^ED.1965 MONDADORI', description: 'Prima edizione, buone condizioni.' })], { categoryAuto: false });
    const s = await finished(win);
    assert.equal(s.done, 1, JSON.stringify(s.blocked));
    assert.equal(win.mock.published[0].category, 'Libri e media > Libri > Narrativa');
  }));
}, { split: true });
