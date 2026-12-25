// DuoFind Remote, le parti che girano nel browser: scelta degli annunci, spiegazione
// dei problemi, abbinamento e pagine del sito. L'agente e il database sono provati
// in tests/remote (npm test).
import { describe, assert } from '../lib/harness.js';
import { mergeSettings } from '../../app/js/engine/defaults.js';
import { buildCatalog, filterListings } from '../../extension/remote/catalog.js';
import { describeProblem, isUncertain } from '../../extension/remote/problems.js';
import { PAIR_PREFIX, readPairText } from '../../app/js/ui/remote-ui.js';
import { html, https, render } from '../../remote-web/scripts/dom.js';
import { readIds } from '../../remote-web/pages/create.js';
import { deviceState } from '../../remote-web/scripts/format.js';

const settings = mergeSettings({});
const ebay = (n, title, extra = {}) => ({ id: `ebay:${n}`, platform: 'ebay', externalId: String(n), title, price: 1000 + n, currency: 'EUR', photos: [], url: `https://www.ebay.it/itm/${n}`, availability: { state: 'active' }, ...extra });
const listings = [ebay(1, 'Dante, la Divina Commedia', { category: 'Libri e riviste' }), ebay(2, 'Tazza blu', { category: 'Ceramica' }), ebay(3, 'Dante illustrato', { category: 'Libri e riviste' }), ebay(4, 'Libro già pubblicato', { category: 'Libri e riviste' }), ebay(5, 'Venduto', { category: 'Libri e riviste', availability: { state: 'sold' } }), { ...ebay(6, 'Su Vinted'), id: 'vinted:6', platform: 'vinted' }];
const data = { listings, matches: [], settings, queue: { keys: { 'duofind:ebay:4': 'published' }, history: [] }, shop: null, options: { mode: 'check' } };

describe('Remote: annunci e problemi', (it) => {
  it('i filtri scartano già pubblicati, venduti e annunci Vinted', () => {
    assert.equal(filterListings(data, { kind: 'filter' }).join(), 'ebay:1,ebay:2,ebay:3');
    assert.equal(filterListings(data, { kind: 'filter', category: 'Libri e riviste', text: 'dante' }).join(), 'ebay:1,ebay:3');
    assert.equal(filterListings(data, { kind: 'filter', price_min: 1002, price_max: 1002 }).join(), 'ebay:2');
  });
  it('al sito vanno solo i dati che servono', () => {
    const { items, meta } = buildCatalog({ ...data, listings: [{ ...listings[0], description: 'privata', notes: 'x' }, ...listings.slice(1)] });
    assert.equal(items.length, 3); assert.ok(!JSON.stringify(items).includes('privata'));
    assert.equal(Object.keys(items[0]).sort().join(), 'category,image_url,item_key,price_cents,source_url,state,store_categories,title');
    assert.equal(meta.counts.sent, 3); assert.equal(meta.defaults.mode, 'check');
  });
  it('un esito incerto non offre un «riprova» alla cieca', () => {
    const p = describeProblem('Esito incerto: controlla su Vinted se l’annuncio c’è'); assert.ok(isUncertain('Esito incerto: x')); assert.ok(!p.actions.includes('retry')); assert.ok(p.actions.includes('verify'));
    const c = describeProblem('Vinted chiede una verifica anti-robot. Risolvila tu, poi fai ripartire il pilota.', { stop: true }); assert.equal(c.local, true);
  });
});

describe('Remote: abbinamento e pagine del sito', (it) => {
  it('il testo copiato dal sito si legge, uno rovinato no', () => {
    const text = PAIR_PREFIX + btoa(JSON.stringify({ u: 'https://abcd.supabase.co', k: 'sb_publishable_x', c: 'ABCDE-FGH23', s: 'https://esempio.test/' }));
    const r = readPairText(`  ${text}\n`); assert.equal(r.url, 'https://abcd.supabase.co'); assert.equal(r.code, 'ABCDE-FGH23');
    let failed = false; try { failed = !readPairText('duofind-remote:%%%'); } catch { failed = true; } assert.ok(failed);
  });
  it('i titoli non diventano codice', () => {
    const el = document.createElement('div'); render(el, html`<b title="${'"><img src=x onerror=alert(1)>'}">${'<script>1</script>'}</b>`);
    assert.equal(el.children.length, 1); assert.equal(el.textContent, '<script>1</script>'); assert.equal(https('javascript:alert(1)'), '');
  });
  it('ridisegnare non perde i pulsanti e tiene quello che si sta scrivendo', () => {
    const page = (n) => html`<ul>${[1, 2].map((i) => html`<li data-row="${i}"><button data-key="k">A${n}</button><button data-key="k">B</button><button data-key="k">C</button></li>`)}</ul><input value="${n}">`;
    const el = document.body.appendChild(document.createElement('div')); render(el, page(1)); const input = el.querySelector('input'); input.focus(); input.value = 'scrivo'; render(el, page(2)); render(el, page(3));
    assert.equal(el.querySelectorAll('button').length, 6); assert.equal(el.querySelector('button').textContent, 'A3'); assert.equal(input.value, 'scrivo'); assert.ok(input.isConnected); el.remove();
  });
  it('righe spostate restano le stesse', () => {
    const page = (ids) => html`<ul>${ids.map((i) => html`<li data-row="${i}">${i}</li>`)}</ul>`; const el = document.createElement('div'); render(el, page(['a', 'b', 'c'])); const c = el.querySelector('[data-row=c]'); render(el, page(['c', 'a']));
    assert.equal(el.textContent, 'ca'); assert.ok(el.querySelector('li') === c);
  });
  it('indirizzi incollati: solo i numeri degli annunci', () => assert.equal(readIds('https://www.ebay.it/itm/titolo/256789012345?x=1\n256789012346, https://www.ebay.it/itm/256789012345').join(), 'ebay:256789012345,ebay:256789012346'));
  it('un computer che non risponde non sembra mai al lavoro', () => {
    const now = Date.now(); const d = { last_seen_at: new Date(now - 10 * 60000).toISOString(), heartbeat_seconds: 30 };
    const old = deviceState(d, { status: 'processing', engine: 'running' }, now); assert.equal(old.fresh, false); assert.ok(old.key !== 'processing', old.key);
    assert.equal(deviceState({ ...d, last_seen_at: new Date(now - 5000).toISOString() }, { status: 'processing', engine: 'running' }, now).fresh, true);
  });
});
