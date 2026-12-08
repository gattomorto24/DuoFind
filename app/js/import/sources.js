// Lettura dei file da importare: CSV, TSV, JSON, HTML e archivi ZIP
// (per esempio l'archivio dei dati personali di Vinted, che contiene file HTML
// e foto). Ogni file produce una o più "tabelle" {headers, records}.

import { decodeText, parseCsv, findHeaderRow, rowsToObjects } from './csv.js';
import { jsonToTable } from './json.js';
import { isKnownHeader } from './fields.js';
import { openZip } from '../lib/zip.js';
import { readVintedExport, readVintedListingsPage, looksLikeVintedListings, lazyEntry } from './vinted-export.js';

const IMG_RE = /\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i;
const base = (p) => String(p).split(/[\\/]/).pop();
const ext = (p) => (base(p).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';

export const SUPPORTED_EXTENSIONS = '.csv,.tsv,.txt,.json,.zip,.html,.htm';

function csvTable(text, label) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const h = findHeaderRow(rows, isKnownHeader);
  const t = rowsToObjects(rows, h);
  return t.records.length ? [{ label, ...t, skippedRows: h }] : [];
}

// Tabelle HTML -> tabelle di dati. Per ogni riga raccoglie anche le immagini e i link.
export function htmlTables(html, label) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  [...doc.querySelectorAll('table')].forEach((table, ti) => {
    const trs = [...table.querySelectorAll('tr')];
    if (trs.length < 2) return;
    const headRow = trs.find((tr) => tr.querySelector('th')) || trs[0];
    const headers = [...headRow.children].map((c, i) => c.textContent.trim().replace(/\s+/g, ' ') || `Colonna ${i + 1}`);
    const records = [];
    let anyImg = false; let anyLink = false;
    for (const tr of trs) {
      if (tr === headRow) continue;
      const cells = [...tr.children];
      if (!cells.length) continue;
      const rec = {};
      headers.forEach((h, i) => { rec[h] = cells[i] ? cells[i].textContent.trim().replace(/\s+/g, ' ') : ''; });
      const imgs = [...tr.querySelectorAll('img')].map((i) => i.getAttribute('src')).filter(Boolean);
      const links = [...tr.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')).filter((h) => !h.startsWith('#'));
      if (imgs.length) { anyImg = true; rec['Foto (HTML)'] = imgs.join(' | '); }
      if (links.length) { anyLink = true; rec['Link (HTML)'] = links.join(' | '); }
      if (Object.values(rec).some((v) => v)) records.push(rec);
    }
    if (anyImg) headers.push('Foto (HTML)');
    if (anyLink) headers.push('Link (HTML)');
    for (const r of records) for (const h of headers) if (!(h in r)) r[h] = '';
    if (records.length) out.push({ label: `${label} › tabella ${ti + 1}`, headers, records });
  });
  if (out.length) return out;

  // Nessuna tabella: prova con blocchi "Etichetta: valore" separati da titoli
  // o con elenchi di definizioni (dl/dt/dd).
  const blocks = [];
  const dls = [...doc.querySelectorAll('dl')];
  if (dls.length >= 2) {
    for (const dl of dls) {
      const rec = {};
      dl.querySelectorAll('dt').forEach((dt) => { const dd = dt.nextElementSibling; if (dd) rec[dt.textContent.trim()] = dd.textContent.trim(); });
      const imgs = [...(dl.parentElement || dl).querySelectorAll('img')].map((i) => i.getAttribute('src')).filter(Boolean);
      if (imgs.length) rec['Foto (HTML)'] = imgs.join(' | ');
      if (Object.keys(rec).length >= 2) blocks.push(rec);
    }
  } else {
    let cur = null;
    const walker = doc.body ? doc.body.querySelectorAll('h1,h2,h3,h4,p,li,div,span,img') : [];
    for (const el of walker) {
      if (/^H[1-4]$/.test(el.tagName)) { cur = { Titolo: el.textContent.trim() }; blocks.push(cur); continue; }
      if (!cur) continue;
      if (el.tagName === 'IMG') { const s = el.getAttribute('src'); if (s) cur['Foto (HTML)'] = cur['Foto (HTML)'] ? `${cur['Foto (HTML)']} | ${s}` : s; continue; }
      if (el.children.length) continue;
      const m = el.textContent.trim().match(/^([^:]{2,40}):\s*(.+)$/);
      if (m && !(m[1] in cur)) cur[m[1].trim()] = m[2].trim();
    }
  }
  const good = blocks.filter((b) => Object.keys(b).length >= 2);
  if (good.length >= 1) {
    const headers = [...new Set(good.flatMap((b) => Object.keys(b)))];
    for (const r of good) for (const h of headers) if (!(h in r)) r[h] = '';
    out.push({ label: `${label} › blocchi`, headers, records: good });
  }
  return out;
}

/**
 * Legge un file scelto dall'utente.
 * Le foto degli archivi ZIP non vengono estratte subito: la mappa contiene
 * oggetti {lazy: true, load()} che le leggono dal file solo quando servono.
 * @returns {Promise<{tables: object[], images: Map<string, Blob|{load: Function}>, notes: string[], platform?: string, kind?: string}>}
 */
export async function readSourceFile(file) {
  const name = file.name || 'file';
  const e = ext(name);
  const images = new Map();
  const notes = [];
  const tables = [];
  if (e === 'zip') {
    const entries = await openZip(file);
    // Archivio dei dati personali di Vinted: si leggono solo gli annunci.
    const vinted = await readVintedExport(entries);
    if (vinted) return vinted;
    let skipped = 0;
    for (const en of entries) {
      if (en.dir || /(^|\/)(__MACOSX|\.)/.test(en.name)) continue;
      const x = ext(en.name);
      try {
        if (IMG_RE.test(en.name)) {
          const lazy = lazyEntry(en);
          images.set(base(en.name).toLowerCase(), lazy);
          images.set(en.name.toLowerCase(), lazy);
        } else if (['csv', 'tsv', 'txt'].includes(x)) tables.push(...csvTable(decodeText(await en.read()), en.name));
        else if (x === 'json') tables.push({ label: en.name, ...jsonToTable(JSON.parse(decodeText(await en.read()))) });
        else if (['html', 'htm'].includes(x)) tables.push(...htmlTables(decodeText(await en.read()), en.name));
        else skipped++;
      } catch (err) {
        notes.push(`${en.name}: ${err.message}`);
      }
    }
    if (skipped) notes.push(`${skipped} file ignorati (formato non supportato, es. PDF)`);
    const nImg = new Set([...images.values()]).size;
    if (nImg) notes.push(`${nImg} foto trovate nell'archivio`);
  } else if (['csv', 'tsv', 'txt'].includes(e)) {
    tables.push(...csvTable(decodeText(await file.arrayBuffer()), name));
  } else if (e === 'json') {
    let data;
    try { data = JSON.parse(decodeText(await file.arrayBuffer())); } catch (err) { throw new Error(`JSON non valido: ${err.message}`); }
    tables.push({ label: name, ...jsonToTable(data) });
  } else if (e === 'html' || e === 'htm') {
    const html = decodeText(await file.arrayBuffer());
    if (looksLikeVintedListings(html)) {
      const v = readVintedListingsPage(html, name);
      if (v) return v;
    }
    tables.push(...htmlTables(html, name));
  } else if (e === 'xlsx' || e === 'xls') {
    throw new Error('I file Excel non sono letti direttamente: in Excel usa "Salva con nome" > "CSV UTF-8" e importa il CSV');
  } else {
    throw new Error(`Formato non supportato: .${e || '?'} (usa CSV, JSON, HTML o ZIP)`);
  }
  if (!tables.length) throw new Error('Nessuna tabella di annunci trovata nel file');
  return { tables, images, notes };
}

// Indicizza i file foto scelti dall'utente (anche un'intera cartella) per nome.
export function indexImageFiles(files, into = new Map()) {
  for (const f of files) {
    if (!IMG_RE.test(f.name)) continue;
    into.set(f.name.toLowerCase(), f);
    if (f.webkitRelativePath) into.set(f.webkitRelativePath.toLowerCase().replace(/\\/g, '/'), f);
  }
  return into;
}
