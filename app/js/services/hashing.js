// Analisi delle foto: download (nella pagina, con eventuale aiuto
// dell'estensione) e calcolo degli hash in un gruppo di Web Worker.

import * as repo from '../db/repo.js';
import { fetchImageBlob } from '../engine/image-features.js';
import { fetchImageViaExtension } from './extension-client.js';

const POOL_SIZE = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
let pool = null;

class WorkerPool {
  constructor(size) {
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.jobs = new Map();
    this.seq = 0;
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('../workers/hash-worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.done(w, e.data);
      w.onerror = (e) => { e.preventDefault(); this.fail(w, e.message || 'Errore nel worker'); };
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  run(msg) {
    return new Promise((resolve, reject) => {
      this.queue.push({ msg: { ...msg, jobId: ++this.seq }, resolve, reject });
      this.pump();
    });
  }

  pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop();
      const job = this.queue.shift();
      this.jobs.set(w, job);
      w.postMessage(job.msg);
    }
  }

  done(w, data) {
    const job = this.jobs.get(w);
    this.jobs.delete(w);
    this.idle.push(w);
    if (job) job.resolve(data);
    this.pump();
  }

  fail(w, message) {
    const job = this.jobs.get(w);
    this.jobs.delete(w);
    this.idle.push(w);
    if (job) job.resolve({ ok: false, error: message, code: 'worker' });
    this.pump();
  }
}

export function getPool() {
  if (!pool) pool = new WorkerPool(POOL_SIZE);
  return pool;
}

// Analizza una singola foto (Blob) e restituisce hash + miniatura.
export function hashBlob(blob, thumb = 240) {
  return getPool().run({ blob, thumb });
}

/**
 * Calcola gli hash delle foto non ancora analizzate.
 * @param {object[]} listings
 * @param {{files?: Map<string, Blob>, settings: object, extension?: {available: boolean}, onProgress?: Function, retryErrors?: boolean}} opts
 */
export async function hashListings(listings, { files = new Map(), settings, extension = { available: false }, onProgress = () => {}, retryErrors = false, signal } = {}) {
  const max = settings.image.maxPerListing;
  const jobs = [];
  for (const l of listings) {
    (l.photos || []).forEach((p, i) => {
      if (i >= max) return;
      if (p.h && p.h.v) return;
      if (p.err && !retryErrors) return;
      jobs.push({ l, p, i });
    });
  }
  const stats = { total: jobs.length, done: 0, ok: 0, failed: 0, errors: [] };
  if (!jobs.length) return stats;
  onProgress({ ...stats });

  const getSource = async ({ l, p }) => {
    if (p.name) {
      const f = files.get(String(p.name).toLowerCase());
      if (f) return typeof f.load === 'function' ? f.load() : f; // foto dentro uno ZIP: letta ora
      if (p.thumbId) { const img = await repo.getImage(p.thumbId); if (img?.blob) return img.blob; }
      throw Object.assign(new Error(`File "${p.name}" non disponibile: reimporta selezionando anche le foto`), { code: 'missing' });
    }
    if (p.fileId) { const img = await repo.getImage(p.fileId); if (img?.blob) return img.blob; } // copia già salvata sul computer
    if (!p.url) throw Object.assign(new Error('Foto senza indirizzo'), { code: 'missing' });
    try {
      return await fetchImageBlob(p.url);
    } catch (err) {
      if (extension.available && (err.code === 'network' || err.code === 'http')) return fetchImageViaExtension(p.url);
      throw err;
    }
  };

  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      if (signal?.aborted) return;
      const job = jobs[next++];
      const thumb = job.i === 0 || settings.image.thumbAll ? 240 : false;
      try {
        const blob = await getSource(job);
        const r = await getPool().run({ blob, thumb });
        if (!r.ok) throw new Error(r.error);
        await repo.setPhotoResult(job.l.id, job.i, { h: r.hashes, err: null, w: r.width, hgt: r.height }, r.thumb);
        stats.ok++;
      } catch (err) {
        stats.failed++;
        if (stats.errors.length < 50) stats.errors.push(`${job.l.title || job.l.id}: ${err.message}`);
        await repo.setPhotoResult(job.l.id, job.i, { err: err.message || 'Errore' });
      }
      stats.done++;
      onProgress({ ...stats });
    }
  };
  await Promise.all(Array.from({ length: POOL_SIZE * 2 }, worker));
  return stats;
}
