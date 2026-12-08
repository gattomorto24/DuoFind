// Backup completo, ripristino ed esportazioni (JSON e CSV).
// L'idea del backup con le foto in base64 viene da Resell Tracker (MIT, © Timo Grohe).

import { tx, STORE_NAMES, notifyChange } from './db.js';
import { toCsv } from '../import/csv.js';
import { stateInfo } from '../services/listing-status.js';

export const BACKUP_APP = 'duofind';
export const BACKUP_VERSION = 1;

const blobToDataUrl = (b) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(b);
});
const dataUrlToBlob = async (u) => (await fetch(u)).blob();

export async function exportBackup({ includeImages = true } = {}) {
  const data = {};
  await tx(STORE_NAMES, 'readonly', (t) => {
    for (const n of STORE_NAMES) {
      const r = t.objectStore(n).getAll();
      r.onsuccess = () => { data[n] = r.result; };
    }
  });
  const images = [];
  if (includeImages) {
    // Solo le miniature: l'archivio delle foto (tipo "photo") può pesare
    // gigabyte; dopo un ripristino DuoFind le riscarica (vedi sotto).
    for (const im of data.images || []) {
      if (im.blob && im.kind !== 'photo') images.push({ ...im, blob: undefined, dataUrl: await blobToDataUrl(im.blob) });
    }
  }
  delete data.images;
  // Le foto salvate sul computer non sono nel backup: si tolgono i riferimenti.
  data.listings = (data.listings || []).map((l) => (l.photos || []).some((p) => p.fileId)
    ? { ...l, photos: l.photos.map(({ fileId, fb, ...p }) => p) } : l);
  return { app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), stores: data, images };
}

export function validateBackup(json) {
  if (!json || json.app !== BACKUP_APP || !json.stores || !Array.isArray(json.stores.listings)) {
    throw new Error('Il file non è un backup di DuoFind');
  }
  if (json.version > BACKUP_VERSION) throw new Error('Backup creato da una versione più recente di DuoFind');
}

// Ripristino: sostituisce tutti i dati attuali con quelli del backup.
export async function importBackup(json) {
  validateBackup(json);
  const images = [];
  for (const im of json.images || []) {
    try { images.push({ ...im, dataUrl: undefined, blob: await dataUrlToBlob(im.dataUrl) }); } catch { /* immagine danneggiata: saltata */ }
  }
  await tx(STORE_NAMES, 'readwrite', (t) => {
    for (const n of STORE_NAMES) t.objectStore(n).clear();
    for (const n of STORE_NAMES) {
      if (n === 'images') continue;
      for (const rec of json.stores[n] || []) t.objectStore(n).put(rec);
    }
    for (const im of images) t.objectStore('images').put(im);
  });
  notifyChange('all');
  return { listings: json.stores.listings.length, images: images.length };
}

// Esportazione CSV leggibile in Excel: un annuncio per riga, con l'esito.
export function listingsToCsv(listings, { matchOf, reviewOf, byId }) {
  const head = ['Piattaforma', 'ID annuncio', 'Titolo', 'Prezzo', 'Valuta', 'Link', 'Data pubblicazione', 'Marca', 'Taglia', 'Colore',
    'Esito', 'Punteggio', 'Annuncio corrispondente', 'Titolo corrispondente', 'Link corrispondente', 'Foto analizzate',
    'Stato online', 'Stato verificato il'];
  const rows = listings.map((l) => {
    const m = matchOf.get(l.id) || reviewOf.get(l.id);
    const other = m ? byId.get(m.aId === l.id ? m.bId : m.aId) : null;
    const esito = matchOf.has(l.id) ? (m.status === 'confirmed' ? 'Duplicato (confermato)' : 'Duplicato') : reviewOf.has(l.id) ? 'Da verificare' : `Solo ${l.platform === 'ebay' ? 'eBay' : l.platform === 'vinted' ? 'Vinted' : l.platform}`;
    return [
      l.platform, l.externalId || '', l.title || '', Number.isInteger(l.price) ? (l.price / 100).toFixed(2).replace('.', ',') : '', l.currency || '',
      l.url || '', l.publishedAt ? l.publishedAt.slice(0, 10) : '', l.brand || '', l.size || '', l.color || '',
      esito, m ? m.score : '', other ? other.id : '', other ? other.title || '' : '', other ? other.url || '' : '',
      `${(l.photos || []).filter((p) => p.h).length}/${(l.photos || []).length}`,
      l.availability?.state ? stateInfo(l.availability.state).label : 'Non verificato',
      l.availability?.checkedAt ? l.availability.checkedAt.slice(0, 16).replace('T', ' ') : '',
    ];
  });
  return toCsv([head, ...rows], ';');
}

// Esportazione JSON "pulita" (senza hash e miniature) per altri programmi.
export function listingsToJson(listings, { matchOf, reviewOf }) {
  return JSON.stringify({
    app: BACKUP_APP,
    exportedAt: new Date().toISOString(),
    listings: listings.map((l) => {
      const m = matchOf.get(l.id) || reviewOf.get(l.id);
      return {
        id: l.id, platform: l.platform, externalId: l.externalId, title: l.title, description: l.description,
        price: Number.isInteger(l.price) ? l.price / 100 : null, currency: l.currency, url: l.url, publishedAt: l.publishedAt,
        brand: l.brand, size: l.size, color: l.color, condition: l.condition,
        images: (l.photos || []).map((p) => p.url || p.name).filter(Boolean),
        match: m ? { with: m.aId === l.id ? m.bId : m.aId, score: m.score, status: m.status, accepted: matchOf.has(l.id) } : null,
        online: l.availability?.state ? { state: l.availability.state, detail: l.availability.detail, checkedAt: l.availability.checkedAt } : null,
      };
    }),
  }, null, 2);
}
