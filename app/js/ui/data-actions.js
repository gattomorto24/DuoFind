// Comandi sui dati (backup, esportazioni, foto, cancellazione), usati dalle
// Impostazioni, dal menu Strumenti e dalla ricerca dei comandi.

import { esc, fmtNum, download, today, confirmDialog, guard, toast, openModal, modalHead, closeModal } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { exportBackup, importBackup, listingsToCsv, listingsToJson } from '../db/backup.js';
import { exportPhotosToFolder } from '../services/photo-archive.js';

const exportCtx = () => ({ matchOf: state.view.matchOf, reviewOf: state.view.reviewOf, byId: state.byId });

/** Backup completo in un file JSON (con o senza miniature). */
export async function backupNow(ctx, { includeImages = true } = {}) {
  const data = await ctx.withProgress('Preparazione backup', () => exportBackup({ includeImages }));
  download(`duofind-backup-${today()}.json`, JSON.stringify(data), 'application/json');
  toast('Backup scaricato', 'ok');
}

/** Sostituisce tutti i dati con quelli di un backup, dopo conferma. */
export async function restoreBackup(file, ctx) {
  if (!file) return;
  const ok = await confirmDialog('Ripristinare il backup?', `Tutti i dati attuali di DuoFind in questo browser verranno <b>sostituiti</b> da quelli di “${esc(file.name)}”.`,
    [{ label: 'Annulla', value: false }, { label: 'Ripristina', value: true, kind: 'bad' }]);
  if (!ok) return;
  await guard(async () => {
    let json;
    try { json = JSON.parse(await file.text()); } catch { throw new Error('Il file non è un JSON valido'); }
    const r = await ctx.withProgress('Ripristino', () => importBackup(json));
    toast(`Ripristinati ${fmtNum(r.listings)} annunci e ${fmtNum(r.images)} miniature`, 'ok');
    await ctx.refresh();
  });
}

/** Esporta gli annunci: 'json', 'csv' o 'dup' (solo i doppi, CSV). */
export function exportListings(kind) {
  if (kind === 'json') { download(`duofind-annunci-${today()}.json`, listingsToJson(state.listings, exportCtx()), 'application/json'); return; }
  if (kind === 'csv') { download(`duofind-annunci-${today()}.csv`, listingsToCsv(state.listings, exportCtx()), 'text/csv;charset=utf-8'); return; }
  const ids = new Set(state.view.accepted.map((m) => m.aId));
  const list = state.listings.filter((l) => ids.has(l.id));
  if (!list.length) { toast('Nessun doppio da esportare'); return; }
  download(`duofind-duplicati-${today()}.csv`, listingsToCsv(list, exportCtx()), 'text/csv;charset=utf-8');
}

/** Copia le foto salvate in una cartella scelta dall'utente. Va chiamata subito dopo un clic. */
export async function copyPhotosToFolder(ctx) {
  if (!('showDirectoryPicker' in window)) { toast('Il browser non permette di scegliere una cartella', 'err'); return; }
  if (!state.listings.some((l) => (l.photos || []).some((p) => p.fileId))) { toast('Nessuna foto salvata sul computer, per ora'); return; }
  let dir;
  try { dir = await window.showDirectoryPicker({ id: 'duofind-foto', mode: 'readwrite', startIn: 'pictures' }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
  const r = await ctx.withProgress('Copia delle foto nella cartella', (p) => exportPhotosToFolder(dir, state.listings, { onProgress: ({ done, total }) => p({ done, total, label: `${fmtNum(done)} di ${fmtNum(total)} annunci` }) }));
  toast(`${fmtNum(r.files)} foto di ${fmtNum(r.listings)} annunci copiate nella cartella «${dir.name}»`, 'ok', 7000);
}

/** Ricalcola l'impronta di tutte le foto e rifà il confronto, dopo conferma. */
export async function rehashAll(ctx) {
  const ok = await confirmDialog('Rianalizzare tutte le foto?', 'Ricalcolo l\'impronta di tutte le foto e rifaccio il confronto. Le foto locali senza miniatura salvata richiedono di reimportare i file.',
    [{ label: 'Annulla', value: false }, { label: 'Rianalizza', value: true, kind: 'primary' }]);
  if (!ok) return;
  await guard(async () => {
    const all = await repo.getAllListings();
    for (const l of all) { l.photos = (l.photos || []).map((p) => ({ ...p, h: null, err: null })); l.hashStatus = repo.hashStatusOf(l.photos); }
    await repo.putMany('listings', all);
    await ctx.refresh();
    ctx.analyze();
  });
}

/** Cancella tutto, dopo aver scritto ELIMINA. */
export function wipeAll(ctx) {
  const m = openModal(`${modalHead('Eliminare tutti i dati?')}<div class="modal-body"><p>Annunci, foto, corrispondenze, decisioni, impostazioni e storico verranno <b>eliminati definitivamente</b> da questo browser. L'operazione non si può annullare.</p>
    <label class="field">Scrivi <code>ELIMINA</code> per confermare<input type="text" id="wipe-txt" autocomplete="off"></label></div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn bad" id="wipe-go" disabled>Elimina tutto</button></div>`);
  const inp = m.querySelector('#wipe-txt');
  inp.addEventListener('input', () => { m.querySelector('#wipe-go').disabled = inp.value.trim() !== 'ELIMINA'; });
  m.querySelector('#wipe-go').addEventListener('click', () => guard(async () => { await repo.clearAll(); closeModal(); toast('Tutti i dati sono stati eliminati'); await ctx.refresh(); }));
}
