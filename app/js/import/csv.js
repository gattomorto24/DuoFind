// Lettura e scrittura di file CSV (RFC 4180), con riconoscimento automatico
// di codifica, separatore e riga di intestazione.

// Byte -> testo: UTF-8 (con o senza BOM), UTF-16 con BOM, altrimenti Windows-1252
// (molti CSV salvati da Excel in Italia usano questa codifica).
export function decodeText(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const CANDIDATE_SEPARATORS = [',', ';', '\t', '|'];

// Conta i separatori fuori dalle virgolette nelle prime righe e sceglie
// quello più costante e frequente.
export function detectDelimiter(text) {
  const lines = [];
  let cur = ''; let q = false;
  for (let i = 0; i < text.length && lines.length < 20; i++) {
    const c = text[i];
    if (c === '"') q = !q;
    if (!q && (c === '\n' || c === '\r')) { if (cur.trim()) lines.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim() && lines.length < 20) lines.push(cur);
  let best = ','; let bestScore = -1;
  for (const sep of CANDIDATE_SEPARATORS) {
    const counts = lines.map((l) => {
      let n = 0; let inQ = false;
      for (const c of l) { if (c === '"') inQ = !inQ; else if (!inQ && c === sep) n++; }
      return n;
    });
    const nonzero = counts.filter((n) => n > 0);
    if (!nonzero.length) continue;
    const mode = nonzero.sort((a, b) => a - b)[Math.floor(nonzero.length / 2)];
    const consistent = counts.filter((n) => n === mode).length;
    const score = consistent * 10 + mode;
    if (score > bestScore) { bestScore = score; best = sep; }
  }
  return best;
}

export function parseCsv(text, delimiter = detectDelimiter(text)) {
  const rows = [];
  let row = []; let field = ''; let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field === '') inQuotes = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => String(v).trim() !== ''));
}

// Individua la riga di intestazione: alcune esportazioni (es. eBay) hanno
// righe informative prima della tabella vera e propria.
export function findHeaderRow(rows, isKnownHeader = () => false) {
  let best = 0; let bestScore = -Infinity;
  const maxCols = Math.max(...rows.slice(0, 30).map((r) => r.length), 1);
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i];
    const nonEmpty = r.filter((v) => String(v).trim()).length;
    if (nonEmpty < Math.min(2, maxCols)) continue;
    const textual = r.filter((v) => /[a-zA-Z]/.test(v) && !/^\s*[\d.,€$£\s-]+\s*$/.test(v)).length;
    const known = r.filter((v) => isKnownHeader(v)).length;
    const score = known * 5 + textual + nonEmpty / maxCols - (String(r[0]).startsWith('#') ? 3 : 0);
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

// Righe -> oggetti {intestazione: valore}. Le intestazioni duplicate o vuote
// vengono rese uniche ("Colonna 3", "Titolo (2)").
export function rowsToObjects(rows, headerIdx = 0) {
  const raw = rows[headerIdx] || [];
  const seen = new Map();
  const headers = raw.map((h, i) => {
    let name = String(h ?? '').replace(/^﻿/, '').trim() || `Colonna ${i + 1}`;
    const n = (seen.get(name) || 0) + 1;
    seen.set(name, n);
    if (n > 1) name = `${name} (${n})`;
    return name;
  });
  const records = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[0] ?? '').trim().startsWith('#')) continue; // righe informative/commenti
    const obj = {};
    headers.forEach((h, k) => { obj[h] = r[k] !== undefined ? String(r[k]).trim() : ''; });
    if (Object.values(obj).some((v) => v)) records.push(obj);
  }
  return { headers, records };
}

// ---------------------------------------------------------------- Scrittura
// Protezione dalla "formula injection" ripresa da Resell Tracker (MIT, © Timo Grohe).

export function csvCell(v, sep = ';') {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return new RegExp(`[${sep === '\t' ? '\\t' : sep}"\\n\\r]`).test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(rows, sep = ';') {
  return '﻿' + rows.map((r) => r.map((v) => csvCell(v, sep)).join(sep)).join('\r\n');
}
