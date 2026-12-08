// Dataset sintetico realistico per misurare DuoFind (nessun dato reale).
// - prodotti presenti su entrambe le piattaforme con titoli, descrizioni e
//   prezzi diversi e foto modificate (ridimensionate, compresse, schiarite, ritagliate);
// - alcuni prodotti ripubblicati con foto NUOVE (caso difficile: conta il testo);
// - annunci solo eBay e solo Vinted;
// - "distrattori": stesso modello, stesso colore (spesso stessa taglia) ma
//   oggetto diverso di un altro venditore: NON devono risultare duplicati.

import { mulberry32, pickOf, between, productLook, shotOf, renderPhoto, toJpeg, variant, randomTransform } from './synth.js';

const COLORS = {
  nero: { hex: '#1f1f24', f: ['nero', 'nera', 'neri', 'nere'], en: 'black' },
  bianco: { hex: '#f3f3f0', f: ['bianco', 'bianca', 'bianchi', 'bianche'], en: 'white' },
  blu: { hex: '#1565c0', f: ['blu', 'blu', 'blu', 'blu'], en: 'navy' },
  rosso: { hex: '#c62828', f: ['rosso', 'rossa', 'rossi', 'rosse'], en: 'red' },
  verde: { hex: '#2e7d32', f: ['verde', 'verde', 'verdi', 'verdi'], en: 'green' },
  grigio: { hex: '#90a4ae', f: ['grigio', 'grigia', 'grigi', 'grigie'], en: 'grey' },
  marrone: { hex: '#8d6e63', f: ['marrone', 'marrone', 'marroni', 'marroni'], en: 'brown' },
  rosa: { hex: '#e48aa8', f: ['rosa', 'rosa', 'rosa', 'rosa'], en: 'pink' },
  giallo: { hex: '#f9a825', f: ['giallo', 'gialla', 'gialli', 'gialle'], en: 'yellow' },
  beige: { hex: '#d7c4a3', f: ['beige', 'beige', 'beige', 'beige'], en: 'beige' },
};
const COLOR_KEYS = Object.keys(COLORS);
// genere: 0 maschile singolare, 1 femminile singolare, 2 maschile plurale, 3 femminile plurale
const CATALOG = [
  { kind: 'shoe', cat: 'Scarpe da ginnastica', nouns: [['scarpe', 3], ['sneakers', 3], ['scarpe da ginnastica', 3]], base: [40, 140],
    brands: { Nike: ['Air Max 270', 'Air Force 1', 'Pegasus 39', 'Blazer Mid 77', 'Dunk Low'], Adidas: ['Ultraboost 22', 'Superstar', 'Stan Smith', 'Gazelle', 'Samba OG'],
      'New Balance': ['574', '990v5', '327', '530'], Asics: ['Gel Kayano 29', 'Gel Lyte III'], Converse: ['Chuck Taylor All Star', 'Run Star Hike'], Vans: ['Old Skool', 'Sk8 Hi'] },
    sizes: ['38', '39', '40', '41', '42', '43', '44', '45', '42.5', '44.5'], sizeWords: ['taglia', 'numero', 'n.', 'EU'] },
  { kind: 'tshirt', cat: 'Magliette', nouns: [['t-shirt', 1], ['maglietta', 1], ['tee', 1]], base: [10, 45],
    brands: { Champion: ['Reverse Weave', 'logo classico'], "Levi's": ['Housemark', 'Batwing'], Carhartt: ['Pocket', 'Script'], 'Tommy Hilfiger': ['Flag', 'Essential'], 'Ralph Lauren': ['Custom Fit', 'Big Pony'] },
    sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'], sizeWords: ['taglia', 'tg', 'size'] },
  { kind: 'hoodie', cat: 'Felpe', nouns: [['felpa', 1], ['felpa con cappuccio', 1], ['hoodie', 1]], base: [25, 90],
    brands: { Nike: ['Club Fleece', 'Tech Fleece'], Adidas: ['Trefoil', 'Essentials'], Champion: ['Heritage', 'College'], 'The North Face': ['Drew Peak', 'Simple Dome'], Carhartt: ['Chase', 'Hooded American Script'] },
    sizes: ['S', 'M', 'L', 'XL'], sizeWords: ['taglia', 'tg'] },
  { kind: 'jeans', cat: 'Jeans', nouns: [['jeans', 2], ['pantaloni jeans', 2], ['denim', 0]], base: [20, 80],
    brands: { "Levi's": ['501', '511 slim', '512', '505 regular'], Diesel: ['Sleenker', 'Krooley', 'D Strukt'], Wrangler: ['Texas', 'Greensboro'], Lee: ['Rider', 'Daren'], 'Pepe Jeans': ['Cash', 'Hatch'] },
    sizes: ['W28 L32', 'W30 L32', 'W31 L32', 'W32 L32', 'W32 L34', 'W33 L32', 'W34 L34', 'W36 L32'], sizeWords: [''] },
  { kind: 'bag', cat: 'Borse', nouns: [['borsa', 1], ['borsa a tracolla', 1], ['borsa a mano', 1]], base: [45, 260],
    brands: { Furla: ['Metropolis', '1927', 'Bella'], 'Michael Kors': ['Jet Set', 'Mercer'], Guess: ['Noelle', 'Vikky'], 'Liu Jo': ['Aurora', 'Manhattan'], Coccinelle: ['Arlettis', 'Beat Soft'] },
    sizes: [''], sizeWords: [''] },
  { kind: 'jacket', cat: 'Giacche', nouns: [['giacca', 1], ['giubbotto', 0], ['piumino', 0]], base: [40, 320],
    brands: { 'The North Face': ['Nuptse 1996', 'Resolve 2'], Moncler: ['Maya', 'Giroux'], Colmar: ['Originals', 'Frida'], Napapijri: ['Rainforest', 'Skidoo'], Columbia: ['Watertight', 'Powder Lite'] },
    sizes: ['S', 'M', 'L', 'XL', '48', '50', '52'], sizeWords: ['taglia', 'tg'] },
  { kind: 'dress', cat: 'Vestiti', nouns: [['vestito', 0], ['abito', 0], ['vestitino', 0]], base: [15, 120],
    brands: { Zara: ['midi plissettato', 'a portafoglio'], Mango: ['satinato', 'in lino'], 'Liu Jo': ['con cintura', 'longuette'], Pinko: ['Love Birds', 'a pois'], 'H&M': ['in jersey', 'smanicato'] },
    sizes: ['XS', 'S', 'M', 'L', '40', '42', '44'], sizeWords: ['taglia', 'tg'] },
  { kind: 'cap', cat: 'Cappelli', nouns: [['cappello', 0], ['cappellino', 0], ['berretto', 0]], base: [12, 45],
    brands: { 'New Era': ['9FORTY NY Yankees', '59FIFTY LA'], Nike: ['Heritage86', 'Club Cap'], Carhartt: ['Canvas Cap', 'Madison Logo'] },
    sizes: [''], sizeWords: [''] },
  { kind: 'box', cat: 'Console e tablet', nouns: [['console', 1], ['tablet', 0], ['ereader', 0]], base: [60, 420],
    brands: { Nintendo: ['Switch OLED', 'Switch Lite'], Sony: ['PS4 Slim 500GB', 'PS5 Digital'], Apple: ['iPad Air 4', 'iPad mini 6'], Kobo: ['Clara HD', 'Libra 2'] },
    sizes: [''], sizeWords: [''] },
  { kind: 'watch', cat: 'Orologi', nouns: [['orologio', 0], ['orologio da polso', 0], ['smartwatch', 0]], base: [25, 300],
    brands: { Casio: ['G Shock GA 2100', 'F91W', 'Edifice EFR 556'], Swatch: ['Big Bold', 'Skin Classic'], Seiko: ['5 Sports SRPD', 'Presage Cocktail'], Garmin: ['Forerunner 255', 'Venu 2'], Fossil: ['Grant Chrono', 'Gen 6'] },
    sizes: [''], sizeWords: [''] },
];

const CONDITIONS = [
  { ebay: 'Nuovo con cartellino', vinted: 'Nuovo con cartellino', d: ['mai usato, ancora con cartellino', 'nuovo con etichette'] },
  { ebay: 'Nuovo senza cartellino', vinted: 'Nuovo senza cartellino', d: ['mai indossato, senza cartellino', 'nuovo, provato solo in casa'] },
  { ebay: 'Usato', vinted: 'Ottime', d: ['usato pochissimo', 'usato poche volte, in ottime condizioni'] },
  { ebay: 'Usato', vinted: 'Buone', d: ['usato con normali segni di usura', 'qualche segno del tempo ma ancora in buono stato'] },
];
const EXTRAS = ['originale', 'come nuovo', 'vintage', 'ottime condizioni', 'introvabile', 'edizione limitata', 'unisex', ''];
const FLAWS = ['nessun difetto', 'piccolo segno sul lato visibile in foto', 'leggera usura sulla parte inferiore', 'una macchiolina appena visibile', 'perfetto, senza difetti'];
const SHIPS = ['Spedisco in 24 ore con imballo curato.', 'Spedizione tracciata in 1-2 giorni.', 'Invio con corriere, ben imballato.', 'Spedisco anche il giorno stesso.'];
const EXTRA_INFO = ['Ricevuto in regalo e usato poco.', 'Acquistato in negozio ufficiale.', 'Non fumatore, ambiente senza animali.', 'Chiedete pure altre foto.', 'Valuto scambi.', 'Prezzo poco trattabile.'];

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const titleCase = (s) => s.split(' ').map(cap).join(' ');

function sizeText(r, cat, size, platform) {
  if (!size) return '';
  if (/^W\d/.test(size)) return platform === 'vinted' && r() < 0.5 ? size.split(' ')[0] : size;
  const w = pickOf(r, cat.sizeWords);
  if (w === 'EU') return r() < 0.5 ? `EU ${size}` : `${size} EU`;
  return w ? `${w} ${size}` : size;
}

// Titolo nello stile del venditore eBay (lungo, ricco di parole chiave).
function ebayTitle(r, p) {
  const col = COLORS[p.color].f[p.gender];
  const sz = sizeText(r, p.cat, p.size, 'ebay');
  const t = pickOf(r, [
    () => `${p.brand} ${p.model} ${p.noun} ${col} ${sz}`,
    () => `${cap(p.noun)} ${p.brand} ${p.model} ${col} ${sz} ${p.extra}`,
    () => `${p.brand.toUpperCase()} ${p.model.toUpperCase()} ${col.toUpperCase()} ${sz.toUpperCase()}`,
    () => `${p.brand} ${p.model} ${COLORS[p.color].en} ${sz} ${p.noun} ${p.extra}`,
    () => `${cap(p.noun)} ${p.brand} ${col} ${p.model} ${sz} ${p.cond.ebay.toLowerCase()}`,
  ])();
  return t.replace(/\s+/g, ' ').trim().slice(0, 80);
}

// Titolo nello stile Vinted (più corto e colloquiale; marca e taglia spesso solo nei campi).
function vintedTitle(r, p) {
  const col = COLORS[p.color].f[p.gender];
  const sz = sizeText(r, p.cat, p.size, 'vinted');
  const t = pickOf(r, [
    () => `${p.model} ${p.brand.toLowerCase()} ${col}`,
    () => `${cap(p.noun)} ${p.brand} ${col}`,
    () => `${cap(p.noun)} ${p.brand} ${p.model} ${sz}`,
    () => `${p.brand} ${p.model} ${col} ${sz}`,
    () => `${cap(p.noun)} ${col} ${p.model}`,
  ])();
  return cap(t.replace(/\s+/g, ' ').trim()).slice(0, 60);
}

function description(r, p, platform) {
  const col = COLORS[p.color].f[p.gender];
  const parts = [];
  if (platform === 'ebay') {
    parts.push(pickOf(r, [`Vendo ${p.noun} ${p.brand} ${p.model} colore ${col}`, `${titleCase(p.noun)} ${p.brand} modello ${p.model}, colore ${col}`, `In vendita ${p.noun} ${p.brand} ${p.model} ${col}`]) + (p.size ? `, ${sizeText(r, p.cat, p.size, 'ebay')}.` : '.'));
    parts.push(`Condizioni: ${pickOf(r, p.cond.d)}, ${p.flaw}.`);
    if (r() < 0.6) parts.push(p.info);
    parts.push(pickOf(r, SHIPS));
    if (r() < 0.5) parts.push('Pagamento con PayPal o carta. Per qualsiasi domanda scrivetemi.');
  } else {
    parts.push(pickOf(r, [`${cap(p.noun)} ${p.brand} ${p.model}`, `${p.brand} ${p.model}`, `Bellissim${p.gender % 2 ? 'a' : 'o'} ${p.noun} ${p.brand}`]) + (r() < 0.6 ? ` ${col}` : '') + '.');
    parts.push(`${cap(pickOf(r, p.cond.d))}, ${p.flaw}.`);
    if (r() < 0.5) parts.push(p.info);
    if (r() < 0.5) parts.push(pickOf(r, ['Possibile acquisto in blocco.', 'Spedisco velocemente.', 'Accetto offerte ragionevoli.']));
  }
  return parts.join(' ');
}

function newProduct(r, catIdx) {
  const cat = catIdx === undefined ? pickOf(r, CATALOG) : CATALOG[catIdx];
  const brand = pickOf(r, Object.keys(cat.brands));
  const model = pickOf(r, cat.brands[brand]);
  const [noun, gender] = pickOf(r, cat.nouns);
  const color = pickOf(r, COLOR_KEYS);
  const p = {
    cat, kind: cat.kind, brand, model, noun, gender, color, size: pickOf(r, cat.sizes), extra: pickOf(r, EXTRAS),
    cond: pickOf(r, CONDITIONS), flaw: pickOf(r, FLAWS), info: pickOf(r, EXTRA_INFO),
    price: Math.round(between(r, cat.base[0], cat.base[1])),
  };
  p.look = productLook(r, { kind: cat.kind, color: COLORS[color].hex, logo: brand.split(' ')[0].toUpperCase().slice(0, 8) });
  p.look.sizeLabel = p.size ? `SIZE ${p.size}` : '';
  return p;
}

// Copia "stesso modello, altro oggetto": stesso design, altro venditore.
function sameModelOther(r, p) {
  const q = { ...p, cond: pickOf(r, CONDITIONS), flaw: pickOf(r, FLAWS), info: pickOf(r, EXTRA_INFO), extra: pickOf(r, EXTRAS) };
  if (r() < 0.45 && p.cat.sizes.length > 1) q.size = pickOf(r, p.cat.sizes.filter((s) => s !== p.size)); // a volte taglia diversa
  q.price = Math.round(p.price * between(r, 0.7, 1.2));
  return q;
}

const ebayPrice = (r, base) => (r() < 0.5 ? base - 0.01 : r() < 0.5 ? base + 0.9 : base);
const isoDay = (base, days) => new Date(base + days * 86400000).toISOString().slice(0, 10);

/**
 * @param {{seed?: number, shared?: number, ebayOnly?: number, vintedOnly?: number, distractors?: number,
 *          reshot?: number, noDesc?: number, photoSize?: number, onProgress?: Function}} o
 */
export async function buildDataset(o = {}) {
  const seed = o.seed ?? 2026;
  const S = o.shared ?? 50; const EO = o.ebayOnly ?? 50; const VO = o.vintedOnly ?? 50;
  const D = Math.min(o.distractors ?? 20, VO); const RESHOT = o.reshot ?? 8; const NODESC = o.noDesc ?? 5;
  const W = o.photoSize ?? 480;
  const photosPer = o.photosPer ?? 3;
  const onProgress = o.onProgress || (() => {});
  const r = mulberry32(seed);
  const baseDate = Date.UTC(2026, 9, 1);
  const images = new Map();
  const ebay = []; const vinted = []; const truth = []; const distractorPairs = [];
  let nE = 0; let nV = 0;
  const ebayId = () => String(300000000000 + Math.floor(r() * 1e9) * 10 + (nE++ % 10));
  const vintedId = () => String(5000000000 + Math.floor(r() * 1e9) + nV++);

  const totalPhotos = (S * 2 + EO + VO) * photosPer;
  let made = 0;
  const tick = () => { made++; if (made % 10 === 0) onProgress({ label: `Foto ${made}/${totalPhotos}`, done: made, total: totalPhotos }); };

  // foto originali di un prodotto (uno "scatto" con 3-4 viste)
  const shootOriginals = (p, rr) => {
    const shot = shotOf(rr, 0);
    return Array.from({ length: photosPer }, (_, k) => renderPhoto(p.look, { ...shot, view: k, rot: shot.rot + between(rr, -0.05, 0.05) }, W, W));
  };
  const savePhotos = async (prefix, canvases, transforms) => {
    const names = [];
    for (let k = 0; k < canvases.length; k++) {
      const name = `${prefix}-${k + 1}.jpg`;
      const blob = transforms ? await variant(canvases[k], transforms[k]) : await toJpeg(canvases[k], 0.9);
      images.set(name, blob);
      names.push(name);
      tick();
    }
    return names;
  };

  const ebayRow = (p, id, photos, day) => ({
    platform: 'ebay', id, title: ebayTitle(r, p), description: description(r, p, 'ebay'), price: ebayPrice(r, p.price), currency: 'EUR',
    photos, brand: p.brand, size: p.size, color: cap(p.color), condition: p.cond.ebay, category: p.cat.cat, publishedAt: isoDay(baseDate, day),
    sku: `MAG-${id.slice(-4)}`, url: `https://www.ebay.it/itm/${id}`,
  });
  const vintedRow = (p, id, photos, day, noDesc = false) => ({
    platform: 'vinted', id, title: vintedTitle(r, p), description: noDesc ? '' : description(r, p, 'vinted'), price: p.vPrice ?? p.price, currency: 'EUR',
    photos, brand: p.brand, size: p.size, color: cap(p.color), condition: p.cond.vinted, category: p.cat.cat, publishedAt: isoDay(baseDate, day),
    url: `https://www.vinted.it/items/${id}`,
  });

  const products = [];
  // 1) Prodotti in vendita su entrambe le piattaforme
  for (let i = 0; i < S; i++) {
    const p = newProduct(r, i % CATALOG.length);
    p.vPrice = Math.max(5, Math.round(p.price * between(r, 0.68, 1.0)));
    const eId = ebayId(); const vId = vintedId();
    const originals = shootOriginals(p, r);
    const ePhotos = await savePhotos(`ebay-${eId}`, originals);
    const kind = i < RESHOT ? 'foto-nuove' : i < RESHOT + NODESC ? 'senza-descrizione' : 'foto-modificate';
    let vPhotos;
    if (kind === 'foto-nuove') {
      // ripubblicato con foto nuove: stesso oggetto, altro scatto
      vPhotos = await savePhotos(`vinted-${vId}`, shootOriginals(p, mulberry32(seed * 31 + i)));
    } else {
      // stesse foto, modificate e in ordine diverso; a volte una foto in meno
      const order = originals.map((_, k) => k).sort(() => r() - 0.5);
      const keep = r() < 0.3 ? order.slice(0, Math.max(1, order.length - 1)) : order;
      vPhotos = await savePhotos(`vinted-${vId}`, keep.map((k) => originals[k]), keep.map(() => randomTransform(r)));
    }
    const day = Math.floor(r() * 50);
    ebay.push(ebayRow(p, eId, ePhotos, day));
    vinted.push(vintedRow(p, vId, vPhotos, day + Math.floor(r() * 5), kind === 'senza-descrizione'));
    truth.push({ ebay: `ebay:${eId}`, vinted: `vinted:${vId}`, kind });
    products.push({ p, eId });
  }
  // 2) Solo eBay
  for (let i = 0; i < EO; i++) {
    const p = newProduct(r);
    const eId = ebayId();
    ebay.push(ebayRow(p, eId, await savePhotos(`ebay-${eId}`, shootOriginals(p, r)), Math.floor(r() * 60)));
    products.push({ p, eId });
  }
  // 3) Solo Vinted: i primi D sono "stesso modello" di un annuncio eBay (altro oggetto)
  for (let i = 0; i < VO; i++) {
    let p; let twinOf = null;
    if (i < D) {
      const src = products[Math.floor(r() * products.length)];
      p = sameModelOther(r, src.p);
      twinOf = `ebay:${src.eId}`;
    } else p = newProduct(r);
    p.vPrice = Math.max(5, Math.round(p.price * between(r, 0.7, 1.0)));
    const vId = vintedId();
    vinted.push(vintedRow(p, vId, await savePhotos(`vinted-${vId}`, shootOriginals(p, r)), Math.floor(r() * 60)));
    if (twinOf) distractorPairs.push({ ebay: twinOf, vinted: `vinted:${vId}` });
  }
  onProgress({ label: 'Dataset pronto', done: totalPhotos, total: totalPhotos });
  return { seed, ebay, vinted, images, truth, distractors: distractorPairs };
}

// ---------------------------------------------------------------- File nei formati di importazione

const q = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (rows, sep = ',') => rows.map((r) => r.map(q).join(sep)).join('\r\n') + '\r\n';
const money = (n) => n.toFixed(2);

// Ricostruzione del report "Tutte le inserzioni attive" di Seller Hub
// (colonne descritte pubblicamente; il report reale non contiene foto né descrizioni).
export function ebaySellerHubCsv(rows) {
  const head = ['Item number', 'Title', 'Variation details', 'Custom label (SKU)', 'Available quantity', 'Format', 'Currency', 'Start price',
    'Auction Buy It Now price', 'Reserve price', 'Current price', 'Sold quantity', 'Watchers', 'Bids', 'Start date', 'End date',
    'eBay category 1 name', 'eBay category 1 number', 'eBay category 2 name', 'eBay category 2 number', 'Condition', 'eBay Product ID(ePID)', 'Listing site', 'P:UPC', 'P:EAN', 'P:ISBN'];
  const fmt = (d) => { const [y, m, dd] = d.split('-'); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1]}-${dd}-${y.slice(2)} 10:00:00 CET`; };
  return csv([head, ...rows.map((x) => [x.id, x.title, '', x.sku, 1, 'FIXED_PRICE', 'EUR', money(x.price), '', '', money(x.price), 0, 0, 0, fmt(x.publishedAt), '', x.category, '', '', '', x.condition, '', 'Italy', '', '', ''])]);
}

// File "universale" (modello documentato di DuoFind), con descrizioni e nomi delle foto.
export function universalCsv(rows) {
  const head = ['Piattaforma', 'ID annuncio', 'Titolo', 'Descrizione', 'Prezzo', 'Valuta', 'Foto', 'Marca', 'Taglia', 'Colore', 'Condizione', 'Categoria', 'Data di pubblicazione', 'Link'];
  return '﻿' + csv([head, ...rows.map((x) => [x.platform === 'ebay' ? 'eBay' : 'Vinted', x.id, x.title, x.description, money(x.price).replace('.', ','), x.currency,
    x.photos.join(' | '), x.brand, x.size, x.color, x.condition, x.category, x.publishedAt.split('-').reverse().join('/'), x.url])], ';');
}

// JSON in stile Vinted (struttura generica: elenco di oggetti con foto come nomi di file).
export function vintedJson(rows) {
  return JSON.stringify({ items: rows.map((x) => ({
    id: Number(x.id), title: x.title, description: x.description, price: { amount: money(x.price), currency_code: x.currency },
    brand_title: x.brand, size_title: x.size, color: x.color, status: x.condition, created_at: `${x.publishedAt}T09:30:00+01:00`, url: x.url, photos: x.photos,
  })) }, null, 2);
}
