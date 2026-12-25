// Comandi di DuoFind in un solo elenco: li usano il menu «Strumenti» e la
// ricerca dei comandi (Ctrl+K) dell'interfaccia 2.0. Ogni comando fa
// esattamente quello che fa il pulsante corrispondente nelle pagine.

import { guard, toast } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { request, inExtension } from '../services/extension-client.js';
import { canPickFolder } from '../services/self-update.js';
import { openProfilesDialog } from './profiles.js';
import { publishOnVinted, openVintedPackage, openQueue } from './vinted-package-ui.js';
import { openAutopilot } from './autopilot-ui.js';
import { openSidePanel } from './views/vinted.js';
import { backupNow, exportListings, copyPhotosToFolder, rehashAll } from './data-actions.js';
import { openFullSync } from './full-sync-ui.js';
import { openMoveWizard } from './move-folder-ui.js';
import { runUpdate, openWhatsNew, openUpdateHelp } from './update-ui.js';
import { setUiLegacy } from './ui-mode.js';

export const ACTION_GROUPS = [
  ['sync', 'Annunci e doppi'],
  ['vinted', 'Vinted · CronoBridge'],
  ['data', 'Dati e backup'],
  ['app', 'DuoFind'],
];

const go = (hash) => () => { location.hash = hash; };
const tool = (page) => () => guard(() => request('openTool', { page }));

async function toggleTheme(ctx) {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  ctx.applyTheme(next);
  await repo.saveSettings({ ...state.settings, theme: next });
  state.settings.theme = next;
}

/**
 * Elenco dei comandi, calcolato ogni volta (dipende dallo stato).
 * Campi: id, group, icon, label, sub, keywords, run(), disabled, hidden, menu (anche nel menu Strumenti).
 */
export function buildActions(ctx) {
  const ext = state.extension.available;
  const noExt = ext ? '' : 'Serve l\'estensione DuoFind attiva';
  const q = state.vintedQueue;
  const u = state.update;
  const list = [
    // Annunci e doppi
    { id: 'sync-now', group: 'sync', icon: 'play', label: 'Aggiorna ora', sub: 'Legge i profili: nuovi, venduti, foto', keywords: 'sincronizza leggi profili aggiorna', run: () => ctx.checkStatus(), disabled: noExt, menu: true },
    { id: 'full-sync', group: 'sync', icon: 'folder', label: 'Sincronizzazione completa', sub: 'Tutti gli annunci in cartelle, con foto e descrizione', keywords: 'scarica tutti annunci cartella annuncio foto descrizione locale offline', run: () => guard(openFullSync), disabled: noExt, menu: true },
    { id: 'analyze', group: 'sync', icon: 'copy', label: 'Rifai il confronto', sub: 'Cerca di nuovo i doppi', keywords: 'analisi confronta doppi duplicati', run: () => ctx.analyze(), menu: true },
    { id: 'profiles', group: 'sync', icon: 'link', label: 'I tuoi profili', sub: 'Collega o cambia i profili eBay e Vinted', keywords: 'profilo collega account negozio', run: () => openProfilesDialog(), menu: true },
    { id: 'import', group: 'sync', icon: 'upload', label: 'Importa file', sub: 'CSV di eBay, archivio Vinted, link', keywords: 'importa csv zip file link manuale', run: go('#/importa'), menu: true },
    // Vinted · CronoBridge
    { id: 'autopilot', group: 'vinted', icon: 'sparkle', label: 'Duo AI · Pilota automatico', sub: 'Pubblica la coda un annuncio dopo l\'altro', keywords: 'duo ai pilota automatico pubblica tutti vinted coda', run: () => openAutopilot(ctx), disabled: noExt || (q?.pending ? '' : 'La coda è vuota'), menu: true },
    { id: 'publish', group: 'vinted', icon: 'send', label: 'Pubblica su Vinted', sub: q?.pending ? `${q.pending} pronti nella coda` : 'Nessun annuncio in coda', keywords: 'pubblica vinted cronobridge coda', run: () => publishOnVinted(), disabled: noExt || (q?.pending ? '' : 'La coda è vuota'), menu: true },
    { id: 'prepare', group: 'vinted', icon: 'plus', label: 'Prepara da eBay', sub: 'Foto e testi dagli annunci solo su eBay', keywords: 'prepara pacchetto vinted ebay', run: () => openVintedPackage(), disabled: noExt, menu: true },
    { id: 'queue', group: 'vinted', icon: 'list', label: 'Coda di pubblicazione', sub: 'Controlla e modifica prima di pubblicare', keywords: 'coda cronobridge', run: () => openQueue(), disabled: noExt, menu: true },
    { id: 'cb-archive', group: 'vinted', icon: 'archive', label: 'Pubblicati', sub: 'Gli annunci già pubblicati con CronoBridge', keywords: 'archivio pubblicati cronobridge', run: tool('archivio'), disabled: noExt, menu: true },
    { id: 'cb-wardrobe', group: 'vinted', icon: 'folder', label: 'I miei annunci Vinted', sub: 'L\'armadio di CronoBridge', keywords: 'armadio smistatore cronobridge', run: tool('smistatore'), disabled: noExt, menu: true },
    { id: 'cb-export', group: 'vinted', icon: 'download', label: 'Ottieni informazioni', sub: 'Dati degli annunci aperti in uno ZIP', keywords: 'exporter zip cronobridge informazioni', run: tool('exporter'), disabled: noExt },
    { id: 'cb-photos', group: 'vinted', icon: 'image', label: 'Foto da eBay', sub: 'Dal CSV di eBay: foto e descrizioni', keywords: 'foto ebay csv cronobridge', run: tool('ebay-photo'), disabled: noExt },
    { id: 'cb-side', group: 'vinted', icon: 'panel', label: 'Pannello laterale', sub: 'Il flusso di lavoro accanto alla pagina', keywords: 'pannello laterale sidecar cronobridge', run: () => openSidePanel(), disabled: noExt },
    { id: 'cb-settings', group: 'vinted', icon: 'settings', label: 'Impostazioni CronoBridge', sub: 'Aspetto e lettura da eBay', keywords: 'impostazioni cronobridge', run: tool('settings'), disabled: noExt },
    // Dati e backup
    { id: 'backup', group: 'data', icon: 'download', label: 'Backup completo', sub: 'Scarica un file con tutti i dati', keywords: 'backup salva copia json', run: () => guard(() => backupNow(ctx, { includeImages: true })), menu: true },
    { id: 'restore', group: 'data', icon: 'upload', label: 'Ripristina backup', sub: 'Dalla scheda Dati e backup', keywords: 'ripristina backup carica', run: go('#/impostazioni?tab=dati'), menu: true },
    { id: 'export-csv', group: 'data', icon: 'file', label: 'Esporta per Excel', sub: 'Tutti gli annunci in CSV', keywords: 'esporta csv excel', run: () => exportListings('csv'), menu: true },
    { id: 'export-json', group: 'data', icon: 'file', label: 'Esporta in JSON', sub: 'Tutti gli annunci', keywords: 'esporta json', run: () => exportListings('json') },
    { id: 'export-dup', group: 'data', icon: 'copy', label: 'Esporta solo i doppi', sub: 'CSV degli oggetti su eBay e Vinted', keywords: 'esporta doppi duplicati csv', run: () => exportListings('dup'), menu: true },
    { id: 'photos-folder', group: 'data', icon: 'folder', label: 'Copia le foto in una cartella', sub: 'Le foto salvate da DuoFind', keywords: 'foto cartella copia esporta', run: () => guard(() => copyPhotosToFolder(ctx)), disabled: 'showDirectoryPicker' in window ? '' : 'Il browser non permette di scegliere una cartella' },
    { id: 'rehash', group: 'data', icon: 'image', label: 'Rianalizza tutte le foto', sub: 'Ricalcola le impronte', keywords: 'rianalizza foto impronte hash', run: () => rehashAll(ctx) },
    // DuoFind
    u?.info?.newer && { id: 'install', group: 'app', icon: 'sparkle', label: `Installa DuoFind ${u.info.version}`, sub: 'I dati restano', keywords: 'aggiorna versione installa', run: () => runUpdate(), menu: true },
    { id: 'updates', group: 'app', icon: 'download', label: 'Aggiornamenti di DuoFind', sub: u?.current ? `Versione ${u.current}` : 'Versione e nuove release', keywords: 'aggiornamenti versione release github', run: go('#/impostazioni?tab=aggiornamenti'), hidden: !inExtension, menu: true },
    u?.justUpdated && { id: 'news', group: 'app', icon: 'sparkle', label: 'Novità di questa versione', keywords: 'novità changelog', run: () => openWhatsNew() },
    { id: 'remote', group: 'app', icon: 'send', label: 'DuoFind Remote', sub: 'Segui e comandi DuoFind dal telefono', keywords: 'remote telefono iphone supabase distanza collega computer', run: go('#/impostazioni?tab=remote'), hidden: !inExtension, menu: true },
    { id: 'move', group: 'app', icon: 'box', label: 'Sposta DuoFind', sub: 'In una cartella normale, con i dati', keywords: 'sposta trasloco cartella appdata', run: () => guard(openMoveWizard), hidden: !inExtension || !canPickFolder(), menu: true },
    { id: 'update-help', group: 'app', icon: 'info', label: 'Aiuto sugli aggiornamenti', keywords: 'aiuto aggiornamento manuale', run: () => openUpdateHelp(), hidden: !inExtension },
    { id: 'theme', group: 'app', icon: 'moon', label: 'Tema chiaro o scuro', keywords: 'tema scuro chiaro dark aspetto', run: () => guard(() => toggleTheme(ctx)), menu: true },
    { id: 'settings', group: 'app', icon: 'settings', label: 'Impostazioni', keywords: 'impostazioni opzioni preferenze', run: go('#/impostazioni') },
    { id: 'legacy', group: 'app', icon: 'layout', label: 'UI Legacy', sub: 'Torna all\'interfaccia di prima', keywords: 'legacy classica vecchia interfaccia', run: () => guard(() => setUiLegacy(true)), menu: true },
  ];
  return list.filter((a) => a && !a.hidden);
}

/** Esegue un comando per id (dal menu o dalla ricerca). */
export function runAction(ctx, id) {
  const a = buildActions(ctx).find((x) => x.id === id);
  if (!a) return;
  if (a.disabled) { toast(a.disabled, 'err'); return; }
  try {
    const r = a.run();
    if (r?.catch) r.catch((e) => { console.error(e); toast(e.message || 'Errore', 'err'); });
  } catch (e) {
    console.error(e);
    toast(e.message || 'Errore', 'err');
  }
}
