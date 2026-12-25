// Archivio locale delle foto degli annunci.
//
// 1. Foto mancanti: gli annunci importati senza foto (es. report CSV di eBay)
//    o con la sola foto principale (elenco del profilo eBay) vengono aperti
//    durante la verifica dello stato, che legge dalla pagina l'elenco completo
//    delle foto (vedi status-check.js). needsPhotoVisit li individua.
// 2. Copia sul computer: ogni foto viene scaricata (dai server delle foto di
//    eBay e Vinted, tramite l'estensione se serve), ridotta e salvata in
//    IndexedDB (negozio "images", tipo "photo"). L'analisi delle foto usa poi
//    la copia locale. Si può anche salvare tutto in una cartella del PC.

import * as repo from '../db/repo.js';
import { fetchImageBlob } from '../engine/image-features.js';
import { fetchImageViaExtension } from './extension-client.js';
import { checkTarget, FINAL_STATES } from './listing-status.js';
import { isOther } from './accounts.js';

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRY_AFTER_MS = 24 * 3600 * 1000; // un download non riuscito si ritenta il giorno dopo
const VISIT_RETRY_MS = 6 * 3600 * 1000;

/** L'annuncio va aperto per leggerne tutte le foto? */
export function needsPhotoVisit(l, now = Date.now()) {
  if (!checkTarget(l) || l.photosCheckedAt || isOther(l)) return false;
  if (FINAL_STATES.has(l.availability?.state)) return false;
  const photos = l.photos || [];
  if (photos.some((p) => p.name)) return false; // foto dai file dell'utente (es. archivio Vinted)
  if (l.source === 'extension') return false; // acquisito dalla pagina: ha già tutte le foto
  const err = l.availability?.lastError?.at ? Date.parse(l.availability.lastError.at) : 0;
  if (err && now - err < VISIT_RETRY_MS) return false;
  if (l.photosTriedAt && now - Date.parse(l.photosTriedAt) < RETRY_AFTER_MS) return false; // pagina non interpretata
  return photos.length < 2;
}

/** Foto da scaricare nell'archivio locale. */
export function archiveTargets(listings, settings, now = Date.now()) {
  const max = Math.max(1, Number(settings?.photos?.perListing) || 4);
  const out = [];
  for (const l of listings) {
    if (FINAL_STATES.has(l.availability?.state) || isOther(l)) continue;
    (l.photos || []).slice(0, max).forEach((p, i) => {
      if (!p.url || p.fileId) return;
      if (p.ferr && p.fat && now - Date.parse(p.fat) < RETRY_AFTER_MS) return;
      out.push({ l, p, i });
    });
  }
  return out;
}

/** Indirizzo da scaricare: per eBay la versione grande della foto. */
export function downloadUrl(url, maxSide = 800) {
  const s = String(url || '');
  if (/ebayimg\.com\/images\/g\//i.test(s) && maxSide > 500) return s.replace(/\/s-l\d+\.(jpg|jpeg|webp|png)(\?.*)?$/i, '/s-l1600.jpg');
  return s;
}

/** Riduce la foto (lato lungo massimo `maxSide`) e la salva in JPEG. */
export async function shrinkImage(blob, maxSide = 800, quality = 0.82) {
  const bmp = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, h);
    g.drawImage(bmp, 0, 0, w, h);
    return { blob: await canvas.convertToBlob({ type: 'image/jpeg', quality }), w, h };
  } finally { bmp.close(); }
}

export async function defaultFetch(url, extension) {
  try {
    return await fetchImageBlob(url);
  } catch (err) {
    if (extension?.available && (err.code === 'network' || err.code === 'http')) return fetchImageViaExtension(url);
    throw err;
  }
}

/**
 * Scarica e salva le foto indicate. Due download alla volta.
 * @param {{l: object, p: object}[]} targets
 * @returns {Promise<{total: number, saved: number, failed: number, bytes: number, errors: string[]}>}
 */
export async function archivePhotos(targets, { settings, extension = { available: false }, fetchBlob, onProgress = () => {}, ctl = {}, sleep = sleepMs, pauseMs = 150 } = {}) {
  const maxSide = Math.max(200, Number(settings?.photos?.maxSide) || 800);
  const get = fetchBlob || ((u) => defaultFetch(u, extension));
  const stats = { total: targets.length, done: 0, saved: 0, failed: 0, bytes: 0, errors: [] };
  let next = 0;
  const worker = async () => {
    while (next < targets.length && !ctl.stopped) {
      const { l, p } = targets[next++];
      try {
        const src = await get(downloadUrl(p.url, maxSide));
        const out = await shrinkImage(src, maxSide);
        if (await repo.setPhotoFile(l.id, p.url, out)) { stats.saved++; stats.bytes += out.blob.size; }
      } catch (e) {
        stats.failed++;
        if (stats.errors.length < 20) stats.errors.push(`${l.title || l.id}: ${e.message}`);
        await repo.setPhotoFileError(l.id, p.url, e.message).catch(() => {});
      }
      stats.done++;
      onProgress({ ...stats });
      if (pauseMs) await sleep(pauseMs);
    }
  };
  await Promise.all([worker(), worker()]);
  return stats;
}

/** Conteggi per la dashboard. */
export function archiveStats(listings, settings) {
  const max = Math.max(1, Number(settings?.photos?.perListing) || 4);
  let saved = 0; let bytes = 0; let pending = 0; let failed = 0; let toVisit = 0; let complete = 0;
  const eligible = listings.filter((l) => checkTarget(l) && !isOther(l) && !FINAL_STATES.has(l.availability?.state));
  for (const l of eligible) {
    if (needsPhotoVisit(l)) toVisit++; else complete++;
    (l.photos || []).slice(0, max).forEach((p) => {
      if (p.fileId) { saved++; bytes += p.fb || 0; } else if (p.url) { if (p.ferr) failed++; else pending++; }
    });
  }
  return { eligible: eligible.length, toVisit, complete, saved, bytes, pending, failed };
}

// ---------------------------------------------------------------- Cartella sul PC

// Nomi validi anche su Windows: niente caratteri riservati né punti/spazi finali.
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '') || 'annuncio';
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * Salva le foto dell'archivio in una cartella scelta dall'utente
 * (File System Access API): <Piattaforma>/<ID> - <titolo>/1.jpg, 2.jpg…
 * più un elenco.csv con ID, titolo, link e cartella.
 */
export async function exportPhotosToFolder(dir, listings, { onProgress = () => {}, ctl = {} } = {}) {
  const rows = [['Piattaforma', 'ID', 'Titolo', 'Link', 'Cartella', 'Foto'].map(csvCell).join(';')];
  const withFiles = listings.filter((l) => (l.photos || []).some((p) => p.fileId));
  let files = 0;
  for (let k = 0; k < withFiles.length && !ctl.stopped; k++) {
    const l = withFiles[k];
    const pdir = await dir.getDirectoryHandle(l.platform === 'ebay' ? 'eBay' : l.platform === 'vinted' ? 'Vinted' : safeName(l.platform), { create: true });
    const folder = safeName(`${l.externalId || l.id} - ${l.title || ''}`);
    const ldir = await pdir.getDirectoryHandle(folder, { create: true });
    let n = 0;
    for (const p of l.photos) {
      if (!p.fileId) continue;
      const img = await repo.getImage(p.fileId);
      if (!img?.blob) continue;
      const fh = await ldir.getFileHandle(`${++n}.jpg`, { create: true });
      const w = await fh.createWritable();
      await w.write(img.blob);
      await w.close();
      files++;
    }
    rows.push([l.platform, l.externalId || '', l.title || '', l.url || '', `${pdir.name}/${folder}`, n].map(csvCell).join(';'));
    onProgress({ done: k + 1, total: withFiles.length, files });
  }
  const fh = await dir.getFileHandle('elenco.csv', { create: true });
  const w = await fh.createWritable();
  await w.write(new Blob([`﻿${rows.join('\r\n')}\r\n`], { type: 'text/csv' }));
  await w.close();
  return { listings: withFiles.length, files };
}
