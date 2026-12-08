// Importazione: dalla tabella letta dal file agli annunci nel database,
// con controllo dei duplicati, storico e analisi delle foto locali.

import * as repo from '../db/repo.js';
import { buildRecord } from '../import/records.js';
import { parseListingUrl, canonicalListingUrl } from '../import/platforms.js';
import { hashListings } from './hashing.js';

/**
 * Converte le righe in annunci (senza salvarli): usato anche per l'anteprima.
 */
export function buildRecords(records, mapping, { platform, source }) {
  const out = []; const errors = []; let warnings = 0; let dupInFile = 0;
  const seen = new Set();
  records.forEach((row, i) => {
    const r = buildRecord(row, mapping, { platform, source });
    warnings += r.warnings.length;
    if (r.error) { errors.push({ row: i + 1, message: r.error }); return; }
    if (seen.has(r.record.id)) { dupInFile++; return; }
    seen.add(r.record.id);
    out.push({ record: r.record, warnings: r.warnings, row: i + 1 });
  });
  return { items: out, errors, warnings, dupInFile };
}

/**
 * @param {{records: object[], mapping: object, platform: string|null, source: string, fileName: string,
 *          files?: Map<string, Blob>, extension?: object, onProgress?: Function}} p
 */
export async function importRecords(p) {
  const onProgress = p.onProgress || (() => {});
  const built = buildRecords(p.records, p.mapping, { platform: p.platform, source: p.source });
  if (!built.items.length) {
    const first = built.errors[0]?.message || 'nessuna riga valida';
    throw new Error(`Nessun annuncio importato: ${first}`);
  }
  const importId = await repo.addImport({
    source: p.source, platform: p.platform || 'da file', fileName: p.fileName, status: 'in corso', counts: { rows: p.records.length },
  });
  onProgress({ label: 'Salvataggio annunci…', done: 0, total: 1 });
  const res = await repo.upsertListings(built.items.map((x) => x.record), { importId, source: p.source });

  // Le foto locali vanno analizzate subito, finché i file sono disponibili.
  let hashing = null;
  const settings = await repo.loadSettings();
  const touched = new Set([...res.addedIds, ...res.changedIds]);
  if (touched.size && p.analyzePhotos !== false) {
    const all = await Promise.all([...touched].map((id) => repo.getListing(id)));
    hashing = await hashListings(all.filter(Boolean), {
      settings, files: p.files || new Map(), extension: p.extension,
      onProgress: (s) => onProgress({ label: `Analisi foto ${s.done}/${s.total}`, done: s.done, total: s.total }),
    });
  }
  const summary = {
    id: importId, date: new Date().toISOString(), source: p.source, platform: p.platform || 'da file', fileName: p.fileName, status: 'completata',
    counts: {
      rows: p.records.length, added: res.added, updated: res.updated, unchanged: res.unchanged,
      errors: built.errors.length, warnings: built.warnings, duplicatesInFile: built.dupInFile,
      photos: hashing ? hashing.total : 0, photosOk: hashing ? hashing.ok : 0, photosFailed: hashing ? hashing.failed : 0,
    },
    errors: [...built.errors.slice(0, 30).map((e) => `Riga ${e.row}: ${e.message}`), ...(hashing ? hashing.errors.slice(0, 20) : [])],
  };
  await repo.updateImport(summary);
  return summary;
}

// Elenco di link -> annunci "da completare" (titolo e foto si aggiungono
// aprendo il link e usando l'estensione, oppure con un'importazione successiva).
export function parseUrlList(text) {
  const records = []; const invalid = [];
  const seen = new Set();
  for (const line of String(text).split(/[\s,;]+/)) {
    const s = line.trim();
    if (!s) continue;
    const p = parseListingUrl(s);
    if (!p || !p.externalId) { invalid.push(s); continue; }
    const id = `${p.platform}:${p.externalId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    records.push({ id, platform: p.platform, externalId: p.externalId, url: canonicalListingUrl(p.platform, p.externalId, p.domain), title: null, photos: [], incomplete: true, source: 'url' });
  }
  return { records, invalid };
}

export async function importUrlList(text) {
  const { records, invalid } = parseUrlList(text);
  if (!records.length) throw new Error('Nessun link valido di eBay o Vinted (servono link a singoli annunci, es. https://www.ebay.it/itm/123456789012)');
  const importId = await repo.addImport({ source: 'url', platform: 'da link', fileName: `${records.length} link`, status: 'in corso', counts: { rows: records.length } });
  const res = await repo.upsertListings(records, { importId, source: 'url' });
  const summary = {
    id: importId, date: new Date().toISOString(), source: 'url', platform: 'da link', fileName: `${records.length} link`, status: 'completata',
    counts: { rows: records.length + invalid.length, added: res.added, updated: res.updated, unchanged: res.unchanged, errors: invalid.length },
    errors: invalid.slice(0, 30).map((s) => `Link non riconosciuto: ${s}`),
  };
  await repo.updateImport(summary);
  return summary;
}
