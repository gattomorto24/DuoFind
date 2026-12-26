// Impostazioni predefinite del motore. Tutte modificabili dall'utente
// (sezione Impostazioni) e salvate in IndexedDB.

import { DEFAULT_IMAGE_CALIBRATION } from './imagehash.js';

export const ENGINE_VERSION = 4;

export const DEFAULT_SETTINGS = {
  // Pesi iniziali (in punti, vengono normalizzati sulla somma dei componenti disponibili).
  weights: { photo: 45, title: 25, desc: 20, price: 10 },
  // Soglie di classificazione del punteggio 0-100.
  thresholds: { veryHigh: 95, probable: 80, possible: 60 },
  // Tetti massimi: evitano punteggi alti senza prove fotografiche.
  //  noPhoto: senza foto confrontabili ma con descrizioni simili
  //  textOnly: senza foto e senza descrizioni simili (solo il titolo)
  //  photoWeak: foto solo in parte simili; photoMismatch: foto diverse
  // Senza la prova delle foto due esemplari dello stesso modello sono
  // indistinguibili dal testo (misurato sul dataset di prova: precisione 69%
  // con tetto 89): per questo, senza foto, le coppie restano "da verificare".
  //  photoShared: foto uguali ma usate anche in altri annunci della stessa
  //  piattaforma (lotti, varianti, ripubblicazioni): su un archivio Vinted reale
  //  senza questo tetto oggetti diversi con le stesse foto arrivavano a 88-94.
  caps: { noPhoto: 79, textOnly: 79, photoWeak: 79, photoShared: 79, photoMismatch: 69, weakTitle: 59 },
  // Punteggio minimo garantito quando le foto sono praticamente identiche
  // (solo se non sono foto riutilizzate e se il titolo è compatibile).
  floors: { onePhoto: 80, twoPhotos: 88 },
  // Penalità (punti sottratti) per attributi in conflitto.
  penalties: { brand: 35, size: 30, color: 15, model: 12 },
  image: {
    maxPerListing: 4, // foto analizzate per annuncio
    thumbAll: false, // salva una miniatura per ogni foto (altrimenti solo la copertina)
    calibration: { ...DEFAULT_IMAGE_CALIBRATION },
  },
  candidates: {
    maxText: 25, // candidati testuali per annuncio
    minTextOverlap: 0.18, // quota minima del peso IDF in comune
    imageMaxDistance: 20, // distanza pHash massima per un candidato fotografico
    maxImage: 12, // candidati fotografici per annuncio (i più vicini)
  },
  oneToOne: true, // ogni annuncio corrisponde al massimo a un annuncio dell'altra piattaforma
  // Verifica dello stato online (richiede l'estensione).
  // Vinted risponde "troppe richieste" (HTTP 429) dopo una decina di pagine
  // a un secondo l'una dall'altra: per questo le pause predefinite sono ampie.
  statusCheck: {
    auto: true, // verifica automatica all'apertura dell'app se l'ultima è più vecchia di everyHours
    everyHours: 24,
    delaySec: { ebay: 3, vinted: 4 }, // pausa fra due partenze sullo stesso sito
    ebayTabs: 30, // annunci eBay aperti insieme
    paceVersion: 3,
    fillMissing: true, // completa titolo, prezzo e foto mancanti con i dati della pagina
  },
  // I tuoi profili (link o nome utente, uno per riga): DuoFind ne legge
  // periodicamente l'elenco degli articoli in vendita. È molto più veloce che
  // aprire ogni annuncio: un elenco eBay mostra 240 inserzioni per pagina.
  // skip: l'utente ha dichiarato di non usare quella piattaforma.
  profiles: { ebay: '', vinted: '', skip: { ebay: false, vinted: false } },
  sync: {
    auto: true, // sincronizzazione automatica mentre DuoFind è aperto
    everyHours: 24,
    scheduleVersion: 1,
    deleteClosed: true, // elimina dall'archivio gli annunci venduti/terminati/rimossi (non i duplicati ancora aperti sull'altra piattaforma)
    safetyMax: 20, // oltre questa % di annunci di una piattaforma da eliminare in una volta serve la tua conferma
  },
  photos: {
    collect: true, // apre gli annunci senza foto complete (es. da CSV eBay) e ne legge tutte le foto
    archive: true, // salva una copia delle foto sul computer
    perListing: 4, // foto salvate per annuncio
    maxSide: 800, // lato lungo in pixel delle foto salvate
    batch: 120, // annunci aperti per le foto in ogni giro automatico (eBay: circa 8 s l'uno)
  },
  theme: 'auto',
  uiLegacy: false, // true: interfaccia di prima (fino alla 1.6), «UI Legacy» nelle Impostazioni
  autoAnalysis: true, // rifà da solo il confronto quando arrivano annunci o foto nuove
};

export function mergeSettings(saved) {
  const out = structuredClone(DEFAULT_SETTINGS);
  const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
  const merge = (dst, src) => {
    if (!isObj(src)) return;
    for (const [k, v] of Object.entries(src)) {
      if (isObj(v) && isObj(dst[k])) merge(dst[k], v);
      else if (v !== undefined) dst[k] = v;
    }
  };
  merge(out, saved);
  if (!isObj(out.sync)) out.sync = structuredClone(DEFAULT_SETTINGS.sync);
  if (!isObj(out.statusCheck)) out.statusCheck = structuredClone(DEFAULT_SETTINGS.statusCheck);
  // Sei ore era il valore predefinito delle versioni precedenti.
  if (!saved?.sync?.scheduleVersion && saved?.sync?.everyHours === 6) out.sync.everyHours = 24;
  out.sync.everyHours = syncIntervalHours(out);
  // Dalla 2.7.3 alla 2.8.1 eBay si leggeva piano, una pagina alla volta.
  if (saved?.statusCheck?.paceVersion !== 3) { out.statusCheck.delaySec.ebay = DEFAULT_SETTINGS.statusCheck.delaySec.ebay; out.statusCheck.ebayTabs = DEFAULT_SETTINGS.statusCheck.ebayTabs; }
  out.statusCheck.paceVersion = 3;
  out.statusCheck.ebayTabs = parallelPages(out, 'ebay');
  return out;
}

export function syncIntervalHours(settings) {
  return Math.min(24, Math.max(1, Number(settings?.sync?.everyHours) || 24));
}

/** Annunci aperti insieme durante i controlli. L'elenco va una pagina alla volta. */
export function parallelPages(settings, platform) {
  return platform === 'ebay' ? Math.min(30, Math.max(1, Math.round(Number(settings?.statusCheck?.ebayTabs) || 30))) : 1;
}

/** Pagine dell'elenco Vinted chieste insieme. */
export const VINTED_PARALLEL = 3;

/** Pausa fra due pagine dello stesso sito, in millisecondi. */
export function pageDelay(settings, platform, minMs = 2000) {
  return Math.max(minMs, (Number(settings?.statusCheck?.delaySec?.[platform]) || DEFAULT_SETTINGS.statusCheck.delaySec[platform]) * 1000);
}

export const LEVELS = {
  'very-high': { label: 'Corrispondenza molto alta', short: 'Molto alta' },
  probable: { label: 'Probabile duplicato', short: 'Probabile' },
  possible: { label: 'Possibile corrispondenza', short: 'Possibile' },
  weak: { label: 'Corrispondenza debole', short: 'Debole' },
};

export function levelOf(score, t = DEFAULT_SETTINGS.thresholds) {
  if (score >= t.veryHigh) return 'very-high';
  if (score >= t.probable) return 'probable';
  if (score >= t.possible) return 'possible';
  return 'weak';
}

// Chiave stabile di una coppia di annunci (indipendente dall'ordine).
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
