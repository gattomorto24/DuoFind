// Cartelle degli annunci, dentro la cartella di DuoFind:
//
//   Annunci/
//     eBay/Arte e antiquariato/Vasi/<titolo>/01.jpg, 02.jpg…, descrizione.txt
//     Vinted/Libri e media/Narrativa/<titolo>/…
//     Non più in vendita/eBay/…       (spostate qui, mai cancellate)
//     elenco.csv                      (da aprire con Excel)
//     indice.json                     (serve a DuoFind per riconoscerle)
//
// Regole: una cartella per annuncio, col suo titolo; si scarica solo quello che
// manca; un file modificato a mano non viene sovrascritto; nessuna cartella
// viene cancellata. «Annunci» non fa parte del pacchetto: gli aggiornamenti di
// DuoFind non la toccano. Le voci con «pin» in indice.json sono state ordinate a
// parte (categorie del negozio) e restano dove sono; «isbn» vi è conservato.

import * as repo from '../db/repo.js';
import { kindOf, listFiles, readBytes, removePath, writeBytes } from './self-update.js';
import { downloadUrl, shrinkImage } from './photo-archive.js';
import { checkTarget } from './listing-status.js';
import { descriptionWithNote, repairStoredDescription } from '../import/ebay-page.js';

export const ROOT = 'Annunci';
export const GONE = 'Non più in vendita';
const INDEX = 'indice.json';
const LIST = 'elenco.csv';
const TEXT = 'descrizione.txt';
const COPY = 'folderIndex'; // copia dell'indice nel browser
const JOURNAL = 'folderJournal'; // cartelle scritte dopo l'ultimo indice salvato
const FLUSH_EVERY = 20;
const PLATFORMS = { ebay: 'eBay', vinted: 'Vinted' };
const FATAL = new Set(['NotAllowedError', 'SecurityError', 'QuotaExceededError']);

// ---------------------------------------------------------------- Nomi

/** Nome di cartella valido in Windows, leggibile e non troppo lungo. */
export function folderName(text, { max = 80, fallback = 'Senza titolo' } = {}) {
  const clean = String(text || '').normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/gu, ' ').replace(/[\\/:*?"<>|~%]+/g, ' ')
    .replace(/\s+/g, ' ').replace(/^[._\s]+/, '');
  const cut = [...clean].slice(0, max).join('').replace(/[.\s]+$/, '');
  if (!cut) return fallback;
  // Nomi riservati di Windows e finali che il browser rifiuta (collegamenti).
  if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(cut) || /\.(?:lnk|local|scf|url)$/i.test(cut)) return `${cut.replace(/\./g, ' ')} (annuncio)`;
  return cut;
}

/** Cartelle della categoria: la più generale e la più precisa. */
export function categoryFolders(l) {
  const path = l.sheet?.category?.length ? l.sheet.category : String(l.category || '').split(/\s*[>›/|]\s*/).filter(Boolean);
  if (!path.length) return ['Senza categoria'];
  const ends = path.length > 1 ? [path[0], path[path.length - 1]] : [path[0]];
  return [...new Set(ends.map((c) => folderName(c, { max: 40, fallback: 'Senza categoria' })))];
}

export function wantedPath(l, { gone = false } = {}) {
  return [...(gone ? [GONE] : []), PLATFORMS[l.platform] || 'Altri siti', ...categoryFolders(l), folderName(l.title)].join('/');
}

// ---------------------------------------------------------------- Dati dell'annuncio

export function sheetOf(l) {
  const stored = l.platform === 'ebay' ? repairStoredDescription(l.description) : String(l.description || '');
  const urls = l.sheet?.photos?.length ? l.sheet.photos.map((url) => ({ url })) : (l.photos || []).filter((p) => p.url || p.fileId);
  let description = (l.sheet?.description || stored || '').trim();
  // Senza una descrizione sua (c'è solo il titolo): sotto va la nota del venditore.
  if (l.platform === 'ebay') description = descriptionWithNote(description, l.title, l.sellerNote);
  return { description, photos: urls };
}

// La condizione letta dall'elenco eBay a volte è un'altra cosa (il tipo di
// venditore, la marca): si scrive solo se è davvero una condizione.
const CONDITION = /^(nuovo|usato|di seconda mano|come nuovo|ricondizionato|ottim|buon|discret|accettabil|per parti|per ricambi|non funzionante|new\b|brand new|used|pre-owned|refurbished|for parts)/i;
function conditionOf(l) {
  const c = String(l.condition || '').split(/[|·•]/)[0].trim();
  return CONDITION.test(c) ? c : '';
}

function priceOf(l) {
  if (!Number.isInteger(l.price) || l.price <= 0) return '';
  const unit = !l.currency || l.currency === 'EUR' ? '€' : l.currency;
  return `${(l.price / 100).toFixed(2).replace('.', ',')} ${unit}`;
}

/** Il codice ISBN, se è davvero un ISBN (13 cifre, anche da edicola, o 10), altrimenti ''. */
export function isbnOf(value) {
  const code = String(value || '').replace(/[\s-]/g, '').toUpperCase();
  return /^(?:\d{13}|\d{9}[\dX])$/.test(code) ? code : '';
}

/** Il testo di descrizione.txt: la descrizione e, in fondo, ISBN, condizione (eBay) e prezzo. */
export function folderText(l, description = sheetOf(l).description) {
  const condition = l.platform === 'ebay' ? conditionOf(l) : '';
  const price = priceOf(l);
  const isbn = isbnOf(l.isbn);
  const footer = [isbn && `ISBN: ${isbn}`, condition && `Condizione: ${condition}`, price && `Prezzo: ${price}`].filter(Boolean).join('\n');
  return [description, footer].filter(Boolean).join('\n\n\n');
}

/** La pagina dell'annuncio va aperta (descrizione, tutte le foto, categoria)? */
export function needsReading(l, { again = false } = {}) {
  if (!checkTarget(l)) return false;
  // Su Vinted la descrizione è obbligatoria: una scheda senza testo è stata letta male.
  if (l.sheet?.at) return again || (l.platform === 'vinted' && !l.sheet.description);
  if (again || l.platform !== 'ebay') return true;
  return !(repairStoredDescription(l.description) && l.galleryReadAt && l.photos?.length && l.category);
}

// La stessa foto cambia indirizzo (firma, dimensione): conta il suo codice.
export function photoKey(p) {
  if (!p.url) return `file:${p.fileId}`;
  const m = p.url.match(/ebayimg\.com\/(?:thumbs\/)?images\/g\/([^/?#]+)/i) || p.url.match(/vinted\.net\/tc?\/([^/?#]+)/i);
  return m ? m[1] : p.url.split('?')[0].slice(-120);
}

function textHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.length}.${(h >>> 0).toString(36)}`;
}

const isType = (bytes, ...sig) => sig.every((b, i) => bytes[i] === b);
/** JPEG e PNG restano com'erano; gli altri formati (WebP) diventano JPEG, che ogni sito accetta. */
export async function photoFile(blob) {
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (isType(head, 0xff, 0xd8, 0xff)) return { blob, ext: 'jpg' };
  if (isType(head, 0x89, 0x50, 0x4e, 0x47)) return { blob, ext: 'png' };
  return { blob: (await shrinkImage(blob, 6000, 0.92)).blob, ext: 'jpg' };
}

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

// ---------------------------------------------------------------- Archivio di cartelle

/**
 * @param {{root: FileSystemDirectoryHandle, fetchBlob: (url: string) => Promise<Blob>}} p
 *   root: la cartella di DuoFind
 */
export async function openFolders({ root, fetchBlob, ctl = {} }) {
  const dir = await root.getDirectoryHandle(ROOT, { create: true });
  const index = await loadIndex();
  const taken = new Set(Object.values(index).map((e) => e.path.toLowerCase()));
  const stats = { created: 0, updated: 0, same: 0, moved: 0, gone: 0, kept: 0, photos: 0, photosFailed: 0, bytes: 0 };
  let journal = {}; let unsaved = 0; let saving = Promise.resolve();

  async function loadIndex() {
    let saved = null;
    try {
      const bytes = await readBytes(dir, INDEX);
      saved = bytes && JSON.parse(new TextDecoder().decode(bytes)).annunci;
    } catch (e) { if (FATAL.has(e?.name)) throw e; /* indice rovinato: vale la copia nel browser */ }
    if (!saved || typeof saved !== 'object') saved = await repo.getMeta(COPY).catch(() => null);
    const all = { ...(saved || {}), ...((await repo.getMeta(JOURNAL).catch(() => null)) || {}) };
    return Object.fromEntries(Object.entries(all).filter(([, e]) => e && typeof e.path === 'string'));
  }

  /** Salva l'indice (in fila: mai due scritture insieme). */
  function flush() {
    saving = saving.catch(() => {}).then(async () => {
      unsaved = 0;
      const snap = JSON.stringify({ app: 'DuoFind', versione: 1, aggiornato: new Date().toISOString(), annunci: index });
      await writeBytes(dir, INDEX, new TextEncoder().encode(snap));
      await repo.setMeta(COPY, JSON.parse(snap).annunci);
      journal = {};
      await repo.setMeta(JOURNAL, journal);
    });
    return saving;
  }

  /** Annota la cartella a lavoro in corso: se tutto si ferma, si riparte dalla foto dopo. */
  async function jot(id, entry) {
    index[id] = entry;
    journal[id] = entry;
    await repo.setMeta(JOURNAL, journal);
  }

  async function record(id, entry) {
    await jot(id, entry);
    if (++unsaved >= FLUSH_EVERY) await flush();
  }

  /** Un percorso libero: il titolo e, se c'è già, il titolo con l'ID. */
  async function reserve(want, l) {
    for (let n = 0; n < 50; n++) {
      const path = n ? `${want} (${l.externalId || String(l.id).split(':').pop()})${n > 1 ? ` ${n}` : ''}` : want;
      const key = path.toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key); // prenotato prima di aspettare il disco: due annunci insieme non si pestano
      if (!await kindOf(dir, path)) return path;
      taken.delete(key);
    }
    throw new Error('Non trovo un nome libero per la cartella');
  }

  const makeDir = async (path) => { let d = dir; for (const p of path.split('/')) d = await d.getDirectoryHandle(p, { create: true }); return d; };

  async function move(from, to) {
    const files = await listFiles(await makeDir(from));
    try {
      await makeDir(to);
      for (const f of files) await writeBytes(dir, `${to}/${f}`, await readBytes(dir, `${from}/${f}`));
    } catch (e) {
      await removePath(dir, to, true).catch(() => {});
      throw e;
    }
    await removePath(dir, from, true);
    // Categoria rimasta vuota: si toglie (con file dentro il browser rifiuta).
    for (let up = from.split('/').slice(0, -1); up.length > 1; up = up.slice(0, -1)) {
      try { await removePath(dir, up.join('/')); } catch { break; }
    }
  }

  /** Cartella dell'annuncio: quella che c'è, spostata se titolo o categoria sono cambiati, o nuova. */
  async function locate(l, entry, gone) {
    // Ordinata a parte: il suo posto resta quello (se era fra le vendute, ci torna).
    const want = entry?.pin && !gone ? entry.want.replace(`${GONE}/`, '') : wantedPath(l, { gone });
    const here = entry && await kindOf(dir, entry.path) === 'directory';
    if (here && entry.want === want) return { path: entry.path, want };
    if (entry && !here) taken.delete(entry.path.toLowerCase());
    const path = await reserve(want, l);
    if (!here) return { path, want, fresh: true };
    try { await move(entry.path, path); } catch (e) { taken.delete(path.toLowerCase()); throw e; }
    taken.delete(entry.path.toLowerCase());
    stats.moved++;
    return { path, want, moved: true };
  }

  async function filesIn(folder) {
    const out = new Map();
    for await (const [name, h] of folder.entries()) if (h.kind === 'file') out.set(name, (await h.getFile()).size);
    return out;
  }

  async function writeText(path, description, entry, disk) {
    const next = description.replace(/\r\n?/g, '\n');
    const hash = textHash(next);
    if (disk.has(TEXT)) {
      if (entry?.text === hash || (!next && entry)) return { hash: entry.text };
      const now = new TextDecoder().decode(await readBytes(dir, `${path}/${TEXT}`)).replace(/\r\n?/g, '\n');
      // Modificata a mano: resta com'è, anche se online è cambiata.
      if (now !== next && textHash(now) !== entry?.text) { stats.kept++; return { hash: entry?.text || '' }; }
    }
    await writeBytes(dir, `${path}/${TEXT}`, new TextEncoder().encode(next.replace(/\n/g, '\r\n')));
    return { hash, wrote: true };
  }

  async function sameFile(path, blob) {
    const [a, b] = [await readBytes(dir, path), new Uint8Array(await blob.arrayBuffer())];
    return a?.length === b.length && a.every((x, i) => x === b[i]);
  }

  async function writePhotos(path, photos, entry, disk, onPhoto = async () => {}) {
    const old = new Map((entry?.photos || []).map((p) => [p.k, p]));
    const number = (n) => parseInt(n, 10);
    const keep = new Map();
    photos.forEach((p, i) => { const o = old.get(photoKey(p)); if (o && disk.has(o.n) && number(o.n) === i + 1) keep.set(i, o); });
    const kept = new Set([...keep.values()].map((o) => o.n));
    const saved = []; let wrote = 0; let failed = 0;
    for (let i = 0; i < photos.length; i++) {
      if (keep.has(i)) { saved.push(keep.get(i)); continue; }
      if (ctl.stopped) { failed++; continue; }
      const p = photos[i];
      let file;
      try {
        const blob = p.url ? await fetchBlob(downloadUrl(p.url, 1600)) : (await repo.getImage(p.fileId))?.blob;
        if (!blob) throw new Error('foto non disponibile');
        file = await photoFile(blob);
      } catch { failed++; stats.photosFailed++; continue; }
      const base = String(i + 1).padStart(2, '0');
      // Il posto è di una foto tolta dall'annuncio: si sostituisce solo se è ancora quella salvata da DuoFind.
      for (const o of old.values()) {
        if (number(o.n) === i + 1 && !kept.has(o.n) && disk.get(o.n) === o.s) { await removePath(dir, `${path}/${o.n}`); disk.delete(o.n); }
      }
      let name = `${base}.${file.ext}`;
      // Scritta un attimo prima di un'interruzione, senza fare in tempo ad annotarla: è lei.
      const mine = disk.has(name) && !kept.has(name) && await sameFile(`${path}/${name}`, file.blob);
      if (!mine) {
        for (let n = 2; disk.has(name); n++) name = `${base}-${n}.${file.ext}`;
        await writeBytes(dir, `${path}/${name}`, file.blob);
      }
      disk.set(name, file.blob.size);
      saved.push({ k: photoKey(p), n: name, s: file.blob.size });
      const names = new Set(saved.map((x) => x.n));
      await onPhoto([...saved, ...[...old.values()].filter((o) => !names.has(o.n) && disk.has(o.n))]);
      wrote++; stats.photos++; stats.bytes += file.blob.size;
    }
    // Foto tolte dall'annuncio (solo con l'elenco nuovo completo e solo se intatte).
    if (!failed && photos.length) {
      const now = new Set(saved.map((p) => p.n));
      for (const o of old.values()) if (!now.has(o.n) && disk.get(o.n) === o.s) { await removePath(dir, `${path}/${o.n}`); wrote++; }
    }
    return { saved: photos.length ? saved : entry?.photos || [], wrote, failed };
  }

  /**
   * Scrive o aggiorna la cartella di un annuncio.
   * @returns {Promise<{path: string, failed: number}>}
   */
  async function write(l) {
    const entry = index[l.id];
    // L'ISBN scritto nella cartella torna anche nell'archivio di DuoFind, che lo usa per pubblicare.
    if (!isbnOf(l.isbn) && isbnOf(entry?.isbn)) {
      l = { ...l, isbn: entry.isbn };
      await repo.patchListings([[l.id, { isbn: entry.isbn }]]);
    }
    const { description, photos } = sheetOf(l);
    const at = await locate(l, entry, false);
    const kept = { ...(entry?.pin ? { pin: true } : {}), ...(entry?.isbn ? { isbn: entry.isbn } : {}) };
    const base = { ...(at.fresh ? kept : entry), path: at.path, want: at.want, title: l.title || '', price: l.price ?? null, url: l.url || '', gone: false };
    // Annotata prima dei file: se il lavoro si ferma a metà, la prossima volta si riconosce.
    if (at.fresh || at.moved) await record(l.id, base);
    const folder = await makeDir(at.path);
    const disk = await filesIn(folder);
    const known = at.fresh ? null : entry;
    const text = await writeText(at.path, folderText(l, description), known, disk);
    const pics = await writePhotos(at.path, photos, known, disk, (done) => jot(l.id, { ...base, text: text.hash, photos: done }));
    if (at.fresh) stats.created++; else if (text.wrote || pics.wrote) stats.updated++; else if (!at.moved) stats.same++;
    const next = { ...base, text: text.hash, photos: pics.saved, at: new Date().toISOString() };
    if (at.fresh || at.moved || text.wrote || pics.wrote || entry?.title !== next.title || entry?.price !== next.price || entry?.text !== next.text || entry?.gone) await record(l.id, next);
    return { path: at.path, failed: pics.failed };
  }

  /** Annuncio venduto o chiuso: la cartella si sposta fra quelle non più in vendita. */
  async function retire(id, l) {
    const entry = index[id];
    if (!entry || entry.gone) return false;
    if (await kindOf(dir, entry.path) !== 'directory') { taken.delete(entry.path.toLowerCase()); delete index[id]; unsaved++; return false; }
    const want = `${GONE}/${entry.want}`;
    const path = await reserve(want, l || { id });
    try { await move(entry.path, path); } catch (e) { taken.delete(path.toLowerCase()); throw e; }
    taken.delete(entry.path.toLowerCase());
    stats.gone++;
    await record(id, { ...entry, path, want, gone: true });
    return true;
  }

  /** Indice ed elenco per Excel. */
  async function finish() {
    await flush();
    const rows = [['Sito', 'ID', 'Titolo', 'Prezzo', 'Stato', 'Foto', 'Cartella', 'Link']];
    for (const [id, e] of Object.entries(index).sort((a, b) => a[1].path.localeCompare(b[1].path, 'it'))) {
      const [platform, ...rest] = id.split(':');
      rows.push([PLATFORMS[platform] || platform, rest.join(':'), e.title, Number.isInteger(e.price) ? (e.price / 100).toFixed(2).replace('.', ',') : '', e.gone ? GONE : 'Online', e.photos?.length || 0, e.path.replace(/\//g, '\\'), e.url]);
    }
    try {
      await writeBytes(dir, LIST, new TextEncoder().encode(`\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}\r\n`));
      return { list: true };
    } catch (e) {
      if (FATAL.has(e?.name)) throw e;
      return { list: false }; // aperto in Excel: resta quello di prima
    }
  }

  return { write, retire, finish, flush, stats, index };
}

/** Messaggio per gli errori che riguardano tutta la cartella, o null se riguarda un solo annuncio. */
export function folderProblem(e) {
  if (e?.name === 'QuotaExceededError') return 'Lo spazio sul disco è finito: libera spazio e riprendi, le cartelle già fatte restano.';
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') return 'Il browser non permette più a DuoFind di scrivere nella sua cartella: premi di nuovo Sincronizzazione completa e rispondi di sì.';
  return null;
}
