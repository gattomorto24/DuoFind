// Archivio "dati personali" di Vinted ricostruito con dati inventati, con la
// stessa struttura dell'archivio reale (verificata a dicembre 2026):
//  - ZIP con compressione deflate e "data descriptor" (flag 8), come l'originale;
//  - una cartella per sezione con index.html; gli annunci in listings/index.html
//    (blocchi <div class="cell" itemscope> con campi itemprop) e le foto in
//    listings/photos/<ID annuncio>/<nn>_<codice>.webp (qui JPEG con estensione .webp:
//    il browser riconosce il contenuto, non l'estensione);
//  - altre sezioni (messaggi, ordini, indirizzi) con dati finti: DuoFind non deve leggerle.
// Nessun dato reale: titoli, prezzi e foto sono generati.

import { crc32 } from '../../app/js/lib/zip.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const PAGE = (title, body) => `<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Esportazione dati personali da Vinted</title>
  </head>
  <body>
    <div class="content-wrapper">
      <div class="cell">
  <div class="cell-header cell-header--large">
    ${title}
  </div>
</div>

<div class="spacer"></div>
${body}
    </div>
  </body>
</html>
`;

const field = (label, prop, value) => `
    <div class="cell-description">
      ${label}:
      <span itemprop="${prop}">
        ${esc(value)}
      </span>
    </div>
`;

// Prezzi come nell'archivio: 5 -> "5.0", 3.5 -> "3.5", 12.99 -> "12.99"
const rubyDecimal = (euro) => (Number.isInteger(euro) ? euro.toFixed(1) : String(Math.round(euro * 100) / 100));

/**
 * @param {{id: string, title: string, description?: string, price: number (euro), brand?: string,
 *          size?: string, color?: string, condition?: string, publishedAt: string (AAAA-MM-GG), photos: string[]}[]} rows
 * @returns {{html: string, files: {path: string, source: string}[]}} files = foto da copiare nell'archivio
 */
export function vintedListingsHtml(rows) {
  const files = [];
  const cells = rows.map((x, n) => {
    const photos = x.photos.map((name, i) => {
      const file = `${String(i + 1).padStart(2, '0')}_${(n * 7 + i).toString(16).padStart(5, '0')}_${name.replace(/\.[a-z]+$/i, '')}.webp`;
      const path = `photos/${x.id}/${file}`;
      files.push({ path: `listings/${path}`, source: name });
      return `
          <div class="cell-images__item">
            <a href="${path}">
              <img src="${path}" itemprop="item_photo">
            </a>
          </div>
        `;
    }).join('');
    return `
  <div class="cell" itemscope>
    <div class="cell-header" itemprop="title">
      ${esc(x.title)}
    </div>
${field('Articoli caricati', 'description', x.description || '')}${field('Brand', 'brand', x.brand || '')}${field('Taglia', 'size', x.size || '')}${field('Condizioni', 'status', x.condition || 'Buone')}${field('Colore', 'color', x.color || '')}${field('Dimensione del pacco', 'parcel_size', 'Piccola')}${field('Visualizzazioni', 'views_count', 3)}${field('Mi piace ricevuti', 'favourite_count', 0)}${field('Data di caricamento', 'created_at', `${x.publishedAt} 10:15:00 +0100`)}${field('Prezzo', 'order_value', `${rubyDecimal(x.price)} EUR`)}
    ${photos ? `
      <div class="spacer"></div>

      <div class="cell-images" itemscope>
        ${photos}
      </div>
    ` : ''}
  </div>

  <div class="spacer"></div>
`;
  }).join('');
  return { html: PAGE('Annunci', `<div class="cell-description">I tuoi annunci</div>${cells}`), files };
}

// ZIP come quello di Vinted: deflate + data descriptor dopo ogni file.
export async function writeZipDeflate(files) {
  const te = new TextEncoder();
  const parts = []; const central = [];
  let offset = 0;
  for (const f of files) {
    const name = te.encode(f.name);
    const data = typeof f.data === 'string' ? te.encode(f.data) : f.data;
    const comp = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0808, true); h.setUint16(8, 8, true);
    h.setUint16(26, name.length, true); // crc e dimensioni a zero: sono nel data descriptor
    const dd = new DataView(new ArrayBuffer(16));
    dd.setUint32(0, 0x08074b50, true); dd.setUint32(4, crc, true); dd.setUint32(8, comp.length, true); dd.setUint32(12, data.length, true);
    parts.push(new Uint8Array(h.buffer), name, comp, new Uint8Array(dd.buffer));
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0808, true); c.setUint16(10, 8, true);
    c.setUint32(16, crc, true); c.setUint32(20, comp.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + comp.length + 16;
  }
  const csize = central.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

/**
 * Archivio Vinted completo (finto) dagli annunci del dataset.
 * @param {object[]} rows annunci Vinted del dataset
 * @param {Map<string, Blob>} images foto del dataset per nome
 */
export async function vintedExportZip(rows, images) {
  const { html, files } = vintedListingsHtml(rows);
  const out = [
    { name: 'index.html', data: PAGE('Esportazione dati', '<a href="listings/index.html">Annunci</a> <a href="messages/index.html">Messaggi</a>') },
    { name: 'profile/index.html', data: PAGE('Profilo', field('Nome utente', 'login', 'utente_di_prova')) },
    { name: 'listings/index.html', data: html },
    // Sezioni private (dati finti): DuoFind non deve aprirle. Contengono anche tabelle
    // e campi "title", che un lettore generico scambierebbe per annunci.
    { name: 'messages/index.html', data: PAGE('Messaggi', '<table><tr><th>Titolo</th><th>Prezzo</th></tr><tr><td>Messaggio finto</td><td>1 €</td></tr></table>') },
    { name: 'orders/index.html', data: PAGE('Ordini', `<div class="cell" itemscope>${field('Articolo', 'item_title', 'Ordine finto')}${field('Acquirente', 'buyer', 'acquirente_finto')}</div>`) },
    { name: 'addresses/index.html', data: PAGE('Indirizzi', field('Via', 'line1', 'Via Inventata 1')) },
    { name: 'deleted_items/index.html', data: PAGE('Articoli eliminati', '<div class="cell" itemscope><div class="cell-header" itemprop="title">Articolo eliminato finto</div></div>') },
  ];
  for (const f of files) {
    const blob = images.get(f.source);
    if (blob) out.push({ name: f.path, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  return writeZipDeflate(out);
}
