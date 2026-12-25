// Operazioni sui dati di DuoFind (annunci, foto, corrispondenze, decisioni,
// articoli, impostazioni, storico importazioni). Usato dall'app e dall'estensione.

import { tx, get, getAll, put, putMany, del, delMany, clear, count, STORE_NAMES, notifyChange } from './db.js';
import { mergeSettings, pairKey, levelOf } from '../engine/defaults.js';
import { photoKey } from '../import/platforms.js';
import { nextAvailability } from '../services/listing-status.js';

const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------- Annunci

const LISTING_FIELDS = ['platform', 'externalId', 'url', 'title', 'description', 'price', 'currency', 'brand', 'size', 'color',
  'condition', 'category', 'sku', 'status', 'publishedAt', 'quantity', 'isbn'];

export function hashStatusOf(photos) {
  if (!photos || !photos.length) return 'none';
  const done = photos.filter((p) => p.h).length;
  const failed = photos.filter((p) => !p.h && p.err).length;
  if (done === photos.length) return 'done';
  if (done + failed === photos.length) return done ? 'partial' : 'error';
  return 'pending';
}

// Unisce le foto nuove con quelle già note, conservando hash, miniature e la
// copia salvata nell'archivio locale.
function mergePhotos(oldPhotos = [], newPhotos = []) {
  if (!newPhotos.length) return oldPhotos;
  const byKey = new Map(oldPhotos.map((p) => [photoKey(p), p]));
  return newPhotos.map((p) => {
    const old = byKey.get(photoKey(p));
    const file = old?.fileId ? { fileId: old.fileId, fb: old.fb || 0 } : (p.fileId ? { fileId: p.fileId, fb: p.fb || 0 } : {});
    if (old && (old.h || old.thumbId)) return { ...p, h: old.h || null, thumbId: old.thumbId || null, err: old.h ? null : (p.err || null), w: old.w, hgt: old.hgt, ...file };
    return { url: p.url || null, name: p.name || null, h: p.h || null, thumbId: p.thumbId || null, err: p.err || null, ...file };
  });
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Inserisce o aggiorna annunci. I campi vuoti del nuovo record non
 * cancellano quelli esistenti. Restituisce i conteggi e gli ID toccati.
 * extra: Map id -> { availability, patch }, lo stato online e i campi di
 * servizio da scrivere insieme all'annuncio (o tutto o niente).
 */
export async function upsertListings(records, { importId = null, source = null, extra = null } = {}) {
  const res = { added: 0, updated: 0, unchanged: 0, ids: [], addedIds: [], changedIds: [] };
  if (!records.length) return res;
  await tx(['listings'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    for (const rec of records) {
      const r = s.get(rec.id);
      r.onsuccess = () => {
        const old = r.result;
        const time = nowIso();
        const more = extra?.get(rec.id);
        const complete = (l) => (more ? Object.assign(l, more.patch, more.availability ? { availability: nextAvailability(old?.availability, more.availability) } : {}) : l);
        if (!old) {
          const photos = mergePhotos([], rec.photos || []);
          const item = {
            id: rec.id, ...Object.fromEntries(LISTING_FIELDS.map((k) => [k, rec[k] ?? null])),
            currency: rec.currency || 'EUR', status: rec.status || 'active', photos, hashStatus: hashStatusOf(photos),
            source: rec.source || source, importId: rec.importId ?? importId, incomplete: !!rec.incomplete,
            createdAt: time, updatedAt: time,
          };
          s.put(complete(item));
          res.added++; res.addedIds.push(rec.id); res.ids.push(rec.id);
          return;
        }
        const next = { ...old };
        for (const k of LISTING_FIELDS) {
          const v = rec[k];
          if (v !== undefined && v !== null && v !== '') next[k] = v;
        }
        if (rec.photos && rec.photos.length) next.photos = mergePhotos(old.photos, rec.photos);
        next.hashStatus = hashStatusOf(next.photos);
        if (rec.incomplete === false || (old.incomplete && next.title && rec.title)) next.incomplete = false;
        const changed = !sameJson({ ...old, updatedAt: 0, importId: 0, source: 0 }, { ...next, updatedAt: 0, importId: 0, source: 0 });
        res.ids.push(rec.id);
        if (changed) {
          next.updatedAt = time;
          if (importId !== null) next.importId = importId;
          s.put(complete(next));
          res.updated++; res.changedIds.push(rec.id);
        } else { if (more) s.put(complete(next)); res.unchanged++; }
      };
    }
  });
  notifyChange('listings');
  return res;
}

export const getListing = (id) => get('listings', id);
export const getAllListings = () => getAll('listings');
export const countListings = (platform) => (platform ? count('listings', 'platform', platform) : count('listings'));
export const putListing = (l) => put('listings', { ...l, updatedAt: nowIso() });

// Aggiorna il risultato dell'analisi di una foto.
export async function setPhotoResult(listingId, index, patch, thumbBlob) {
  let thumbId = null;
  await tx(['listings', 'images'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    const r = s.get(listingId);
    r.onsuccess = () => {
      const l = r.result;
      if (!l || !l.photos[index]) return;
      if (thumbBlob) {
        thumbId = `thumb:${listingId}:${index}`;
        t.objectStore('images').put({ id: thumbId, listingId, kind: 'thumb', blob: thumbBlob, createdAt: nowIso() });
      }
      l.photos[index] = { ...l.photos[index], ...patch, ...(thumbId ? { thumbId } : {}) };
      l.hashStatus = hashStatusOf(l.photos);
      s.put(l);
    };
  });
}

/**
 * Salva l'esito della verifica dello stato online (attivo, venduto…).
 * Non modifica updatedAt: lo stato non cambia il confronto fra annunci e non
 * deve far risultare l'annuncio "da analizzare".
 * @param {Array<[string, object]>} entries coppie [id annuncio, esito]
 */
export async function setAvailability(entries, { notify = true } = {}) {
  if (!entries?.length) return new Map();
  const list = Array.isArray(entries[0]) ? entries : [entries];
  const out = new Map();
  await tx(['listings'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    for (const [id, res] of list) {
      const r = s.get(id);
      r.onsuccess = () => {
        const l = r.result;
        if (!l) return;
        l.availability = nextAvailability(l.availability, res);
        out.set(id, l.availability);
        s.put(l);
      };
    }
  });
  if (notify) notifyChange('listings');
  return out;
}

/**
 * Aggiorna campi di servizio (es. photosCheckedAt) senza toccare updatedAt.
 * @param {Array<[string, object]>} entries coppie [id annuncio, campi]
 */
export async function patchListings(entries, { notify = false } = {}) {
  if (!entries.length) return;
  await tx(['listings'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    for (const [id, patch] of entries) {
      const r = s.get(id);
      r.onsuccess = () => { if (r.result) s.put({ ...r.result, ...patch }); };
    }
  });
  if (notify) notifyChange('listings');
}

/**
 * Salva nell'archivio locale la copia di una foto dell'annuncio (negozio
 * "images", tipo "photo") e la collega alla foto con lo stesso indirizzo.
 * Restituisce false se la foto non fa più parte dell'annuncio.
 */
export async function setPhotoFile(listingId, url, { blob, w, h }) {
  const key = photoKey({ url });
  const fileId = `photo:${listingId}:${key}`;
  let saved = false;
  await tx(['listings', 'images'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    const r = s.get(listingId);
    r.onsuccess = () => {
      const l = r.result;
      const i = (l?.photos || []).findIndex((p) => photoKey(p) === key);
      if (i < 0) return;
      t.objectStore('images').put({ id: fileId, listingId, kind: 'photo', url, blob, w, h, bytes: blob.size, createdAt: nowIso() });
      l.photos[i] = { ...l.photos[i], fileId, fb: blob.size, ferr: null };
      s.put(l);
      saved = true;
    };
  });
  return saved;
}

// Annota che il download di una foto per l'archivio non è riuscito.
export async function setPhotoFileError(listingId, url, message) {
  const key = photoKey({ url });
  await tx(['listings'], 'readwrite', (t) => {
    const s = t.objectStore('listings');
    const r = s.get(listingId);
    r.onsuccess = () => {
      const l = r.result;
      const i = (l?.photos || []).findIndex((p) => photoKey(p) === key);
      if (i < 0) return;
      l.photos[i] = { ...l.photos[i], ferr: String(message || 'errore').slice(0, 200), fat: nowIso() };
      s.put(l);
    };
  });
}

export async function deleteListings(ids) {
  if (!ids.length) return;
  const idSet = new Set(ids);
  await tx(['listings', 'images', 'matches', 'items'], 'readwrite', (t) => {
    const ls = t.objectStore('listings');
    const im = t.objectStore('images');
    for (const id of ids) {
      ls.delete(id);
      const r = im.index('listingId').getAllKeys(id);
      r.onsuccess = () => r.result.forEach((k) => im.delete(k));
    }
    const ms = t.objectStore('matches');
    const all = ms.getAll();
    all.onsuccess = () => all.result.forEach((m) => { if (idSet.has(m.aId) || idSet.has(m.bId)) ms.delete(m.id); });
  });
  notifyChange('listings');
}

// ---------------------------------------------------------------- Immagini

export const getImage = (id) => get('images', id);
export const putImage = (rec) => put('images', rec);

// ---------------------------------------------------------------- Corrispondenze

export const getAllMatches = () => getAll('matches');

export async function replaceMatches(matches) {
  await tx(['matches'], 'readwrite', (t) => {
    const s = t.objectStore('matches');
    s.clear();
    for (const m of matches) s.put(m);
  });
  notifyChange('matches');
}

// ---------------------------------------------------------------- Decisioni manuali

export const getAllDecisions = () => getAll('decisions');

/**
 * Conferma o rifiuta una coppia. La decisione resta valida anche dopo nuove
 * analisi e nuove importazioni (le chiavi degli annunci sono stabili).
 */
export async function setDecision(aId, bId, decision, snapshot = {}) {
  const key = pairKey(aId, bId);
  const rec = { key, aId, bId, decision, decidedAt: nowIso(), score: snapshot.score ?? null, components: snapshot.components || null };
  await tx(['decisions', 'matches'], 'readwrite', (t) => {
    t.objectStore('decisions').put(rec);
    const ms = t.objectStore('matches');
    const r = ms.get(key);
    r.onsuccess = () => {
      if (r.result) {
        if (decision === 'rejected') ms.put({ ...r.result, status: 'rejected' });
        else ms.put({ ...r.result, status: 'confirmed' });
      } else if (decision === 'confirmed') {
        // Collegamento manuale di due annunci non proposti dal motore.
        ms.put({ id: key, aId, bId, score: snapshot.score ?? 100, level: snapshot.level || 'very-high', status: 'confirmed', manual: true,
          components: snapshot.components || {}, reasons: snapshot.reasons || [{ kind: 'info', text: 'Collegati manualmente' }], computedAt: nowIso() });
      }
    };
  });
  notifyChange('decisions');
  return rec;
}

export async function removeDecision(aId, bId) {
  const key = pairKey(aId, bId);
  await tx(['decisions', 'matches'], 'readwrite', (t) => {
    t.objectStore('decisions').delete(key);
    const ms = t.objectStore('matches');
    const r = ms.get(key);
    r.onsuccess = () => {
      if (!r.result) return;
      if (r.result.manual) ms.delete(key);
      else ms.put({ ...r.result, status: 'auto' });
    };
  });
  notifyChange('decisions');
}

// ---------------------------------------------------------------- Articoli
// Un articolo è un oggetto fisico: uno o più annunci collegati.

export function buildItems(listings, matches, thresholds) {
  const accepted = matches.filter((m) => m.status === 'confirmed' || (m.status === 'auto' && m.score >= thresholds.probable));
  const linkOf = new Map();
  for (const m of accepted) { linkOf.set(m.aId, m); linkOf.set(m.bId, m); }
  const items = [];
  const seen = new Set();
  for (const l of listings) {
    if (seen.has(l.id)) continue;
    const m = linkOf.get(l.id);
    if (m) {
      seen.add(m.aId); seen.add(m.bId);
      items.push({ id: `item:${m.id}`, listingIds: [m.aId, m.bId], matchId: m.id, score: m.score, status: m.status, level: levelOf(m.score, thresholds) });
    } else {
      seen.add(l.id);
      items.push({ id: `item:${l.id}`, listingIds: [l.id], matchId: null, platform: l.platform });
    }
  }
  return items;
}

export async function replaceItems(items) {
  await tx(['items'], 'readwrite', (t) => {
    const s = t.objectStore('items');
    s.clear();
    for (const i of items) s.put(i);
  });
}

export const getAllItems = () => getAll('items');

// ---------------------------------------------------------------- Impostazioni

export async function loadSettings() {
  const rec = await get('settings', 'engine');
  return mergeSettings(rec?.value);
}

export async function saveSettings(settings) {
  await put('settings', { key: 'engine', value: settings, updatedAt: nowIso() });
  notifyChange('settings');
}

export async function getSetting(key, fallback = null) {
  const rec = await get('settings', key);
  return rec ? rec.value : fallback;
}

export const setSetting = (key, value) => put('settings', { key, value, updatedAt: nowIso() });

// ---------------------------------------------------------------- Importazioni

export async function addImport(rec) {
  return put('imports', { date: nowIso(), ...rec });
}
export const updateImport = (rec) => put('imports', rec);
export const listImports = () => getAll('imports');

// ---------------------------------------------------------------- Meta

export async function getMeta(key) { return (await get('meta', key))?.value ?? null; }
export const setMeta = (key, value) => put('meta', { key, value });

// ---------------------------------------------------------------- Pulizia

export async function clearAll() {
  await tx(STORE_NAMES, 'readwrite', (t) => { for (const n of STORE_NAMES) t.objectStore(n).clear(); });
  notifyChange('all');
}

export { putMany, delMany, del, clear };
