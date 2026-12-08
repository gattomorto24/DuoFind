// Archivio "dati personali" di Vinted (Impostazioni › Privacy › Scarica i dati).
//
// Formato verificato su un archivio reale (dicembre 2026, interfaccia italiana):
// uno ZIP con una cartella per sezione (profile, listings, messages, orders,
// invoices, addresses, sessions, ...), ognuna con un index.html. Gli annunci
// sono in listings/index.html: un blocco <div class="cell" itemscope> per
// annuncio, con i campi marcati da itemprop:
//   title, description, brand, size, status (condizioni), color, material,
//   parcel_size, views_count, favourite_count,
//   created_at ("2023-11-14 17:05:33 +0100"), order_value ("5.0 EUR")
// e le foto in <img itemprop="item_photo" src="photos/<ID annuncio>/<nn>_<...>.webp">.
// L'ID dell'annuncio non compare come testo: è il nome della cartella delle foto.
// Le etichette visibili ("Prezzo:", "Brand:") cambiano con la lingua, gli
// itemprop no: DuoFind usa solo gli itemprop.
//
// Privacy: DuoFind apre SOLO listings/index.html e le foto degli annunci.
// Messaggi, ordini, fatture, indirizzi, pagamenti, sessioni e il resto non
// vengono letti.

const LISTINGS_RE = /(^|\/)listings\/index\.html?$/i;
const NO_BRAND = /^(senza marca|no brand|sans marque|ohne marke|sin marca|sem marca|geen merk|bez marki|unbranded)$/i;

// Dominio Vinted dalla lingua delle etichette (serve solo per il link all'annuncio).
const PRICE_LABEL_DOMAIN = [
  [/^prezzo$/i, 'www.vinted.it'], [/^prix$/i, 'www.vinted.fr'], [/^preis$/i, 'www.vinted.de'],
  [/^precio$/i, 'www.vinted.es'], [/^prijs$/i, 'www.vinted.nl'], [/^preço$/i, 'www.vinted.pt'],
];

export const VINTED_EXPORT_HEADERS = ['Piattaforma', 'ID annuncio', 'Titolo', 'Descrizione', 'Prezzo', 'Valuta', 'Marca', 'Taglia', 'Colore', 'Condizione', 'Data di pubblicazione', 'Foto', 'Link'];

export const findListingsEntry = (entries) => entries.find((e) => !e.dir && LISTINGS_RE.test(e.name)) || null;

// La pagina ha la struttura dell'archivio Vinted?
export const looksLikeVintedListings = (html) => /itemprop=["']?title/.test(html) && /itemprop=["']?(order_value|item_photo|created_at)/.test(html);

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const multiLine = (s) => String(s ?? '').split('\n').map((l) => l.replace(/[ \t\r\f\v]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

// "5.0 EUR", "1234.5 EUR", "12,50 €" -> { amount: "5.00", currency: "EUR" }
export function parseVintedPrice(s) {
  const t = oneLine(s);
  const m = t.match(/(-?\d[\d.,]*)\s*([A-Z]{3}|€|£)?/);
  if (!m) return { amount: '', currency: '' };
  let num = m[1];
  if (num.includes(',') && !num.includes('.')) num = num.replace(',', '.');
  else num = num.replace(/,/g, '');
  const v = Number(num);
  const cur = m[2] === '€' ? 'EUR' : m[2] === '£' ? 'GBP' : (m[2] || '');
  return Number.isFinite(v) ? { amount: v.toFixed(2), currency: cur } : { amount: '', currency: cur };
}

// "2023-11-14 17:05:33 +0100" -> "2023-11-14T17:05:33+01:00"
export function parseVintedDate(s) {
  const t = oneLine(s);
  const m = t.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*(?:([+-])(\d{2}):?(\d{2})|(Z|UTC))?$/i);
  if (!m) return t;
  const zone = m[3] ? `${m[3]}${m[4]}:${m[5]}` : m[6] ? 'Z' : '';
  return `${m[1]}T${m[2]}${zone}`;
}

const joinPath = (dir, rel) => {
  const parts = `${dir}${rel}`.split('/');
  const out = [];
  for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
  return out.join('/');
};

/**
 * Legge la pagina degli annunci dell'archivio Vinted.
 * @param {string} html
 * @param {{dir?: string}} opts dir = cartella della pagina nell'archivio (es. "listings/")
 * @returns {{headers: string[], records: object[], photoPaths: string[], domain: string|null}}
 */
export function parseVintedListingsHtml(html, { dir = '' } = {}) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const cells = [...new Set([...doc.querySelectorAll('[itemprop="title"]')].map((t) => t.closest('[itemscope]')).filter(Boolean))];
  let domain = null;
  const priceEl = doc.querySelector('[itemprop="order_value"]');
  if (priceEl) {
    const label = oneLine(priceEl.parentElement?.firstChild?.textContent || '').replace(/:$/, '');
    domain = PRICE_LABEL_DOMAIN.find(([re]) => re.test(label))?.[1] || null;
  }
  const records = [];
  const photoPaths = [];
  for (const cell of cells) {
    const el = (name) => cell.querySelector(`[itemprop="${name}"]`);
    const text = (name) => oneLine(el(name)?.textContent);
    const photos = [...cell.querySelectorAll('[itemprop="item_photo"]')]
      .map((img) => img.getAttribute('src') || img.closest('a')?.getAttribute('href') || '')
      .filter((src) => src && !/^(https?:|data:)/i.test(src))
      .map((src) => joinPath(dir, decodeURIComponent(src)));
    const id = photos.map((p) => (p.match(/(?:^|\/)photos\/(\d{3,})\//) || [])[1]).find(Boolean) || '';
    const price = parseVintedPrice(text('order_value'));
    const brand = text('brand');
    const title = text('title');
    if (!title && !id) continue;
    photoPaths.push(...photos);
    records.push({
      Piattaforma: 'vinted',
      'ID annuncio': id,
      Titolo: title,
      Descrizione: multiLine(el('description')?.textContent),
      Prezzo: price.amount,
      Valuta: price.currency,
      Marca: NO_BRAND.test(brand) ? '' : brand,
      Taglia: text('size'),
      Colore: text('color'),
      Condizione: text('status'),
      'Data di pubblicazione': parseVintedDate(text('created_at')),
      Foto: photos.join(' | '),
      Link: id && domain ? `https://${domain}/items/${id}` : '',
    });
  }
  return { headers: VINTED_EXPORT_HEADERS, records, photoPaths, domain };
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const mimeOf = (name) => MIME[(name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase()] || '';
const baseName = (p) => String(p).split('/').pop();

// Foto lette dall'archivio solo quando servono (al momento dell'analisi).
export function lazyEntry(entry) {
  return { name: entry.name, size: entry.size, lazy: true, load: () => entry.blob(mimeOf(entry.name)) };
}

/**
 * Archivio Vinted già aperto (voci di openZip) -> tabella degli annunci + foto.
 * @returns {Promise<{tables: object[], images: Map<string, object>, notes: string[], platform: string, kind: string}|null>}
 *          null se l'archivio non è quello di Vinted.
 */
export async function readVintedExport(entries) {
  const listings = findListingsEntry(entries);
  if (!listings) return null;
  const html = new TextDecoder('utf-8').decode(await listings.read());
  if (!looksLikeVintedListings(html)) return null;
  const dir = listings.name.replace(/[^/]*$/, '');
  const parsed = parseVintedListingsHtml(html, { dir });
  if (!parsed.records.length) throw new Error('Archivio di Vinted riconosciuto, ma la pagina degli annunci (listings) è vuota');

  const byName = new Map(entries.map((e) => [e.name.toLowerCase(), e]));
  const images = new Map();
  let missing = 0;
  for (const p of parsed.photoPaths) {
    const e = byName.get(p.toLowerCase());
    if (!e) { missing++; continue; }
    const lazy = lazyEntry(e);
    images.set(p.toLowerCase(), lazy);
    images.set(baseName(p).toLowerCase(), lazy);
  }
  const withoutId = parsed.records.filter((r) => !r['ID annuncio']).length;
  const otherSections = new Set(entries.filter((e) => !e.name.toLowerCase().startsWith(dir.toLowerCase())).map((e) => e.name.split('/').slice(0, -1).join('/').split('/')[0]).filter(Boolean)).size;
  const notes = [
    `Archivio dati di Vinted riconosciuto: ${parsed.records.length} annunci e ${parsed.photoPaths.length - missing} foto in ${listings.name}`,
    `Le altre ${otherSections} sezioni dell'archivio (messaggi, ordini, fatture, indirizzi, pagamenti…) non vengono aperte`,
    'L\'archivio non indica quali annunci sono ancora in vendita: dopo l\'analisi controlla i duplicati di oggetti già venduti',
  ];
  if (missing) notes.push(`${missing} foto citate nella pagina non sono nell'archivio`);
  if (withoutId) notes.push(`${withoutId} annunci senza foto né ID: verranno riconosciuti da titolo e prezzo`);
  return {
    tables: [{ label: `Vinted › I tuoi annunci (${listings.name})`, headers: parsed.headers, records: parsed.records, platform: 'vinted', kind: 'vinted-export' }],
    images, notes, platform: 'vinted', kind: 'vinted-export',
  };
}

// La sola pagina listings/index.html (archivio già estratto): le foto si
// aggiungono scegliendo la cartella "photos" nella procedura di importazione.
export function readVintedListingsPage(html, label) {
  const parsed = parseVintedListingsHtml(html, { dir: '' });
  if (!parsed.records.length) return null;
  return {
    tables: [{ label: `Vinted › I tuoi annunci (${label})`, headers: parsed.headers, records: parsed.records, platform: 'vinted', kind: 'vinted-export' }],
    images: new Map(),
    notes: [`Pagina degli annunci di Vinted riconosciuta: ${parsed.records.length} annunci. Per le foto scegli la cartella "listings/photos" dell'archivio estratto (o importa direttamente lo ZIP)`],
    platform: 'vinted', kind: 'vinted-export',
  };
}
