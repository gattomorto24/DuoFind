// Nuova operazione, in quattro passi. Propone solo quello che il computer
// scelto sa fare e parte dalle scelte che ha già in Duo AI.
import { html, ICON, toast } from '../scripts/dom.js';
import { S, call, changed, devices, loadCatalog, now, uuid } from '../scripts/store.js';
import { describeSource, euro, MODES, num, plural, PRIORITY, TYPES, when } from '../scripts/format.js';
import { area, button, empty, field, segments, select, seenText, stateOf, ui } from '../scripts/parts.js';
import { guard } from '../scripts/app.js';

export const title = () => 'Nuova operazione';
const STEPS = ['Cosa', 'Annunci', 'Opzioni', 'Quando'];
const TEXT = { publish: 'Porta su Vinted gli annunci che hai solo su eBay.', prepare: 'Legge foto e descrizioni e le mette nella coda del computer, senza pubblicare.', sync: 'Rilegge i tuoi profili eBay e Vinted: nuovi, venduti, foto.', verify: 'Controlla che gli annunci pubblicati ci siano davvero.' };
const KEYS = ['mode', 'pauseSec', 'parcel', 'defaultCondition', 'forceCondition', 'category', 'categoryAuto', 'brand', 'brandFromTitle', 'priceRule', 'pricePercent', 'priceRound', 'minPrice', 'descriptionMode', 'descriptionSuffix', 'descriptionReplacement', 'textCase', 'maxPhotos', 'minPhotos', 'attempts'];
const blank = () => ({ step: 0, type: 'publish', device: '', kind: 'filter', category: '', store: '', ebay: '267', text: '', min: '', max: '', limit: '50', picks: new Map(), paste: '', find: '', results: null, options: {}, touched: false, title: '', priority: '1', start: 'auto', at: '', count: null, id: uuid() });

const device = () => S.devices.get(ui.w.device);
const catalog = () => S.catalogs.get(ui.w.device);
const meta = () => catalog()?.meta || {};
const lists = () => ['publish', 'prepare'].includes(ui.w.type);
const cents = (v) => { const n = Number(String(v).replace(',', '.')); return String(v).trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
/** Numeri di annuncio eBay da un testo incollato: indirizzi o numeri. */
export const readIds = (text) => [...new Set([...String(text).matchAll(/(?:\/itm\/(?:[^/\s]*\/)?|^|[\s,;])(\d{9,15})(?=$|[\s,;?/#])/gm)].map((m) => `ebay:${m[1]}`))];

export function enter() {
  ui.w ??= blank();
  const w = ui.w;
  if (!devices().some((d) => d.id === w.device)) w.device = (devices().find((d) => stateOf(d).fresh) || devices()[0])?.id || '';
  if (w.device) loadCatalog(w.device).then(defaults, () => {}); else defaults();
  estimate();
}
function defaults() {
  const w = ui.w; if (!w || w.touched) return;
  const d = meta().defaults || {}; w.options = { ...Object.fromEntries(KEYS.filter((k) => d[k] != null).map((k) => [k, d[k]])), ...w.options };
  w.options.mode ||= 'publish'; w.touched = true; changed();
}
/** Riparte dalle scelte di un'operazione già fatta (o dagli annunci scelti in un'altra pagina). */
export function startFrom(job) {
  const w = ui.w = blank(); const p = job.params || {}; const s = p.source || {};
  Object.assign(w, { type: job.type, device: job.device_id || '', title: job.title ? `${job.title} (copia)`.slice(0, 120) : '', priority: String(job.priority ?? 1), kind: s.kind || 'filter', category: s.category || '', store: s.store_category || '', ebay: s.category_id ?? '267', text: s.text || '', min: s.price_min != null ? String(s.price_min / 100) : '', max: s.price_max != null ? String(s.price_max / 100) : '', limit: String(p.limit || 50), options: { ...p.options }, touched: Boolean(p.options), step: job.step ?? (p.source ? 1 : 0) });
  for (const id of s.ids || []) w.picks.set(id, job.names?.get(id) || id);
}

let timer = null; let asked = 0;
const filters = () => { const w = ui.w; const q = { table: 'catalog_items', eq: { device_id: w.device, ...(w.category ? { category: w.category } : {}) }, in: { state: ['todo', 'queued'] }, like: { title: w.text.trim().split(/\s+/).filter(Boolean) }, gte: {}, lte: {} }; if (cents(w.min) != null) q.gte.price_cents = cents(w.min); if (cents(w.max) != null) q.lte.price_cents = cents(w.max); return q; };
/** Quanti annunci corrispondono, contati dal database dopo che si smette di scrivere. */
function estimate() {
  clearTimeout(timer); const w = ui.w; if (!w?.device || !lists()) return;
  timer = setTimeout(async () => {
    const mine = ++asked;
    try {
      if (w.kind === 'filter') { const r = w.store ? { count: meta().store?.categories?.find((c) => c.id === w.store)?.count ?? null } : await S.backend.query({ ...filters(), columns: 'item_key', limit: 1, count: true }); if (mine === asked) w.count = r.count; }
      if (w.kind === 'selection') { const r = await S.backend.query({ table: 'catalog_items', eq: { device_id: w.device }, in: { state: ['todo', 'queued'] }, like: { title: w.find.trim().split(/\s+/).filter(Boolean) }, order: [['title', 'asc']], limit: 60, count: true }); if (mine === asked) w.results = r; }
      changed();
    } catch { /* la stima è un aiuto: senza, si va avanti */ }
  }, 300);
}
export function bound(path) {
  const w = ui.w; if (!w) return;
  if (path === 'w.device') { w.touched = false; w.options = {}; w.count = null; w.results = null; loadCatalog(w.device).then(defaults, () => {}); }
  if (path === 'w.paste') { const ids = readIds(w.paste); for (const id of ids) if (!w.picks.has(id)) w.picks.set(id, id.replace('ebay:', 'Annuncio ')); }
  if (/^w\.(device|kind|category|store|text|min|max|find|type)$/.test(path)) estimate();
}

function params() {
  const w = ui.w; if (!lists()) return {};
  const s = { kind: w.kind };
  if (w.kind === 'selection') s.ids = [...w.picks.keys()];
  if (w.kind === 'ebay_category') s.category_id = w.ebay;
  if (w.kind === 'filter') { if (w.category) s.category = w.category; if (w.store) s.store_category = w.store; if (w.text.trim()) s.text = w.text.trim(); if (cents(w.min) != null) s.price_min = cents(w.min); if (cents(w.max) != null) s.price_max = cents(w.max); }
  const o = {}; for (const k of KEYS) if (w.options[k] !== '' && w.options[k] != null) o[k] = ['pauseSec', 'pricePercent', 'minPrice', 'maxPhotos', 'minPhotos', 'attempts'].includes(k) ? Number(String(w.options[k]).replace(',', '.')) : ['categoryAuto', 'brandFromTitle'].includes(k) ? String(w.options[k]) === 'true' : w.options[k];
  if (w.options.category) o.categoryAuto = false;
  return { source: s, limit: w.kind === 'selection' ? Math.max(1, w.picks.size) : Number(w.limit), options: o };
}
function check(step) {
  const w = ui.w;
  if (step === 0 && !w.device) return 'Scegli il computer.';
  if (step === 1 && lists()) {
    if (w.kind === 'selection' && !w.picks.size) return 'Scegli almeno un annuncio.';
    if (w.kind !== 'selection' && !(Number.isInteger(Number(w.limit)) && w.limit >= 1 && w.limit <= 2000)) return 'Il numero massimo va da 1 a 2000.';
    if (cents(w.min) != null && cents(w.max) != null && cents(w.min) > cents(w.max)) return 'Il prezzo minimo supera il massimo.';
  }
  if (step === 2 && w.type === 'publish') {
    if (w.options.priceRule === 'percent' && !(Number(w.options.pricePercent) >= -50 && Number(w.options.pricePercent) <= 200)) return 'La percentuale va da −50 a 200.';
    if (w.options.descriptionMode === 'replace' && !String(w.options.descriptionReplacement || '').trim()) return 'Scrivi la descrizione da usare.';
  }
  if (step === 3 && w.start === 'at' && !(new Date(w.at) > now())) return 'Scegli un orario futuro.';
  return '';
}

const what = (w, d) => html`${devices().length > 1 ? select('Computer', 'w.device', devices().map((x) => [x.id, x.name])) : ''}<p class="muted">${d.name}: ${stateOf(d).label.toLowerCase()}, ${seenText(stateOf(d))}. ${stateOf(d).fresh ? '' : 'L’operazione resta salva e parte quando si ricollega.'}</p>
  <div class="choices">${Object.entries(TYPES).filter(([k]) => !d.capabilities?.jobs || d.capabilities.jobs.includes(k)).map(([k, l]) => html`<button type="button" data-act="set" data-path="w.type" data-value="${k}" aria-pressed="${String(w.type === k)}"><b>${l}</b><span>${TEXT[k]}</span></button>`)}</div>`;
function which(w) {
  if (!lists()) return html`<p>Questa operazione riguarda tutto l’archivio: non c’è niente da scegliere.</p>`;
  const m = meta(); const kinds = [['filter', 'Con dei filtri'], ['selection', 'Uno per uno'], ['ebay_category', 'Cerca ora su eBay'], ...(w.type === 'publish' ? [['queue', 'Già pronti']] : [])];
  return html`${segments('w.kind', kinds)}
    ${w.kind === 'filter' ? html`<div class="grid">${select('Categoria eBay', 'w.category', [['', 'Tutte'], ...(m.categories || []).map((c) => [c.name, `${c.name} (${num(c.count)})`])])}
        ${m.store?.categories?.length ? select('Categoria del negozio', 'w.store', [['', 'Tutte'], ...m.store.categories.map((c) => [c.id, `${'– '.repeat(c.depth)}${c.label} (${num(c.count)})`])]) : ''}
        ${field('Parole nel titolo', 'w.text', { type: 'search', maxlength: 100 })}${field('Prezzo da (€)', 'w.min', { inputmode: 'decimal' })}${field('Prezzo fino a (€)', 'w.max', { inputmode: 'decimal' })}${field('Quanti al massimo', 'w.limit', { type: 'number', min: 1, max: 2000 })}</div>
        <p class="count">${w.count == null ? 'Conto gli annunci…' : html`<b>${plural(w.count, 'annuncio corrisponde', 'annunci corrispondono')}</b>${w.store && (w.text || w.min || w.max || w.category) ? ' alla categoria del negozio, prima degli altri filtri' : ''}`}</p>` : ''}
    ${w.kind === 'selection' ? html`<p class="count"><b>${plural(w.picks.size, 'annuncio scelto', 'annunci scelti')}</b> ${w.picks.size ? button('pick-none', '', 'Togli tutti', { kind: 'link' }) : ''}</p>${field('Cerca fra quelli non ancora su Vinted', 'w.find', { type: 'search' })}
        ${w.results ? html`<ul class="list picks">${w.results.rows.map((it) => html`<li class="row" data-row="${it.item_key}"><label class="check"><input type="checkbox" data-toggle="pick" data-id="${it.item_key}" data-title="${it.title}" ${w.picks.has(it.item_key) ? html`checked` : ''}><span class="row-main"><b>${it.title}</b><span class="muted">${[euro(it.price_cents), it.category].filter(Boolean).join(' · ')}</span></span></label></li>`)}</ul>${w.results.count > w.results.rows.length ? html`<p class="muted">Ne vedi ${w.results.rows.length} su ${num(w.results.count)}: scrivi qualche parola per restringere.</p>` : ''}` : html`<p class="muted">Leggo l’elenco…</p>`}
        ${area('Oppure incolla un elenco', 'w.paste', 'Indirizzi o numeri degli annunci eBay, uno per riga.', 60000)}` : ''}
    ${w.kind === 'ebay_category' ? html`${select('Categoria eBay', 'w.ebay', (m.ebay_categories || []).map((c) => [c.id, c.label]))}${field('Quanti al massimo', 'w.limit', { type: 'number', min: 1, max: 2000 })}<p class="muted">Il computer legge il profilo eBay prima di cominciare: ci mette di più, ma trova anche gli annunci messi oggi.</p>` : ''}
    ${w.kind === 'queue' ? html`${field('Quanti al massimo', 'w.limit', { type: 'number', min: 1, max: 2000 })}<p class="muted">${m.counts?.ready != null ? `Nella coda del computer ce n’erano ${num(m.counts.ready)} pronti.` : 'Usa quelli già preparati sul computer.'}</p>` : ''}
    <p class="tiny muted">Quelli già su Vinted, o già pubblicati da un altro computer, si saltano sempre.${catalog()?.at ? ` Elenco aggiornato ${when(catalog().at, now())}.` : ''}</p>`;
}
function how(w) {
  if (w.type !== 'publish') return html`<p>Nessuna opzione da scegliere.</p>`;
  const m = meta(); const o = w.options; const opts = (list, name = (x) => x) => (list || []).map((x) => [x, name(x)]); const cats = m.vinted_categories || [];
  return html`${segments('w.options.mode', Object.entries(MODES))}<p class="muted">${{ publish: 'Preme «Carica»: gli annunci vanno online.', draft: 'Li lascia fra le tue bozze di Vinted.', check: 'Compila il modulo e si ferma: su Vinted non arriva niente.' }[o.mode]}</p>
    <div class="grid">${select('Prezzo', 'w.options.priceRule', [['queue', 'Quello preparato da DuoFind'], ['original', 'Uguale a eBay'], ['percent', 'eBay più o meno una percentuale']])}
      ${o.priceRule === 'percent' ? html`${field('Percentuale', 'w.options.pricePercent', { type: 'number', min: -50, max: 200, hint: 'Per esempio −10 per abbassare.' })}${select('Arrotonda', 'w.options.priceRound', opts(m.price_rounds, (x) => (x === '0' ? 'No' : `A ${x.replace('.', ',')} €`)))}` : ''}
      ${select('Condizioni, se eBay non le dice', 'w.options.defaultCondition', [['', 'Chiedimelo'], ...opts(m.conditions)])}${select('Pacco', 'w.options.parcel', opts(m.parcels))}</div>
    <details class="more"><summary>Categoria, descrizione, foto e ritmo</summary><div class="grid">
      ${cats.length ? html`<label class="field"><span>Categoria Vinted</span><input list="cats" data-bind="w.options.category" value="${o.category || ''}" placeholder="La trova Duo AI"><small>Vuota: la sceglie Duo AI per ogni annuncio.</small><datalist id="cats">${cats.map((c) => html`<option value="${c}"></option>`)}</datalist></label>` : ''}
      ${field('Marca per tutti', 'w.options.brand', { maxlength: 60 })}${select('Descrizione', 'w.options.descriptionMode', [['original', 'Quella di eBay'], ['append', 'Quella di eBay più una frase'], ['replace', 'Una uguale per tutti']])}
      ${o.descriptionMode === 'append' ? area('Frase da aggiungere', 'w.options.descriptionSuffix', '', 500) : ''}${o.descriptionMode === 'replace' ? area('Descrizione', 'w.options.descriptionReplacement') : ''}
      ${select('Foto al massimo', 'w.options.maxPhotos', opts(m.photo_max))}${select('Foto almeno', 'w.options.minPhotos', opts(m.photo_min))}${field('Pausa fra due annunci (secondi)', 'w.options.pauseSec', { type: 'number', min: 10, max: 900 })}${select('Tentativi per annuncio', 'w.options.attempts', opts(m.attempts))}</div></details>
    <p class="tiny muted">Si parte dalle scelte di Duo AI su ${device()?.name}. Quelle del computer non cambiano.</p>`;
}
function summaryOf(w) {
  const p = params(); const rows = [['Cosa', w.type === 'publish' ? `${TYPES.publish}: ${MODES[w.options.mode].toLowerCase()}` : TYPES[w.type]], ['Computer', device()?.name]];
  if (lists()) { rows.push(['Annunci', describeSource(p.source, meta())]); if (w.kind !== 'selection') rows.push(['Quanti', `al massimo ${num(p.limit)}${w.kind === 'filter' && w.count != null ? `, adesso ne corrispondono ${num(w.count)}` : ''}`]); }
  if (w.type === 'publish') rows.push(['Prezzo', { queue: 'quello preparato da DuoFind', original: 'uguale a eBay', percent: `eBay ${Number(w.options.pricePercent) >= 0 ? '+' : ''}${w.options.pricePercent}%` }[w.options.priceRule || 'queue']], ['Categoria', w.options.category || 'la sceglie Duo AI']);
  return rows;
}
const time = (w) => html`${segments('w.start', [['auto', 'Appena tocca a lei'], ['at', 'A un orario'], ['manual', 'La avvio io']])}
  ${w.start === 'at' ? field('Non prima di', 'w.at', { type: 'datetime-local' }) : ''}${field('Nome', 'w.title', { maxlength: 120, placeholder: 'Per esempio «80 libri»' })}<div>${html`<span class="label">Priorità</span>`}${segments('w.priority', PRIORITY.map((l, i) => [i, l]))}</div>
  <section class="summary"><h2>Riepilogo</h2><dl class="facts">${summaryOf(w).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>
  ${w.type === 'publish' && w.options.mode === 'publish' ? html`<p class="note warn">Gli annunci andranno online su Vinted senza un’altra conferma.</p>` : ''}</section>`;

export function render() {
  const w = ui.w;
  if (!devices().length) return empty('computer', 'Prima collega un computer', 'Le operazioni le esegue DuoFind sul tuo computer.', html`<a class="btn primary" href="#/devices">Collega un computer</a>`);
  if (!w?.device || !device()) { enter(); return ''; }
  const problem = check(w.step);
  return html`<div class="wizard"><ol class="progress">${STEPS.map((l, i) => html`<li ${i === w.step ? html`aria-current="step"` : ''} class="${i < w.step ? 'done' : ''}"><button type="button" data-act="step" data-to="${i}" ${i > w.step ? html`disabled` : ''}>${i < w.step ? ICON.check : i + 1}<span>${l}</span></button></li>`)}</ol>
    <div class="wizard-body" data-row="step-${w.step}">${[what, which, how, time][w.step](w, device())}</div>
    ${ui.tried && problem ? html`<p class="note bad" role="alert">${problem}</p>` : ''}
    <div class="wizard-foot">${w.step ? button('step', '', 'Indietro', { data: { to: w.step - 1 } }) : html`<span></span>`}${w.step < 3 ? button('next', '', 'Avanti', { kind: 'primary', data: { from: w.step } }) : button('create', '', ui.busy.has('create') ? 'Salvo…' : 'Metti in coda', { kind: 'primary', disabled: ui.busy.has('create') })}</div></div>`;
}
const jump = (to) => { ui.w.step = Math.max(0, Math.min(3, to)); ui.tried = false; scrollTo(0, 0); };
export const actions = {
  step: ({ to }) => jump(Number(to)),
  next: ({ from }) => { if (Number(from) !== ui.w.step) return; if (check(ui.w.step)) { ui.tried = true; return; } jump(ui.w.step + (ui.w.step === 0 && !lists() ? 3 : ui.w.step === 1 && ui.w.type !== 'publish' ? 2 : 1)); },
  pick: ({ id, title: name }, el) => { if (el.checked) ui.w.picks.set(id, name); else ui.w.picks.delete(id); },
  'pick-none': () => { ui.w.picks.clear(); ui.w.paste = ''; },
  create: () => guard('create', async () => {
    const w = ui.w; const bad = [0, 1, 2, 3].map(check).find(Boolean); if (bad) { ui.tried = true; throw new Error(bad); }
    // Lo stesso identificativo se si preme due volte o la risposta si perde: l'operazione resta una.
    const j = await call('create_job', { p_id: w.id, p_type: w.type, p_params: params(), p_title: w.title.trim() || TYPES[w.type], p_device: w.device, p_priority: Number(w.priority), p_auto_start: w.start !== 'manual', p_run_at: w.start === 'at' ? new Date(w.at).toISOString() : null }, 'jobs');
    ui.w = null; ui.tried = false; toast('Operazione in coda'); location.hash = `#/job/${j.id}`;
  }),
};
