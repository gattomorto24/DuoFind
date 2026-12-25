// «Sincronizzazione completa»: tutti gli annunci in cartelle sul computer.

import { esc, ICONS, toast, fmtNum, openModal, modalHead, closeModal, relTime } from '../lib/dom.js';
import { state } from '../services/state.js';
import * as repo from '../db/repo.js';
import { inExtension } from '../services/extension-client.js';
import { canPickFolder } from '../services/self-update.js';
import { missingProfiles } from '../services/profile-sync.js';
import { fullSyncEstimate, LAST_FULL_SYNC } from '../services/full-sync.js';
import { ROOT, GONE } from '../services/listing-folders.js';
import { folderReady } from './update-ui.js';
import { openProfilesDialog } from './profiles.js';
import { fmtLeft, fmtMb, fullSyncUI, readsRunning } from './status-runner.js';

const WHY = `DuoFind crea la cartella «${ROOT}» dentro la sua: per scriverci serve il tuo permesso.`;

function blocker() {
  if (!inExtension) return 'Apri DuoFind dall\'icona dell\'estensione: solo lì può scrivere nella sua cartella';
  if (!canPickFolder()) return 'Questo browser non permette di scrivere in una cartella: usa Chrome o Edge aggiornati';
  if (!state.extension.available) return 'Serve l\'estensione DuoFind attiva in questo browser';
  if (readsRunning()) return 'Un aggiornamento è già in corso: riprova quando ha finito';
  return '';
}

const plural = (n, one, many) => `${fmtNum(n)} ${n === 1 ? one : many}`;

function estimateHtml(again) {
  const e = fullSyncEstimate(state.listings, state.settings, { again });
  if (!e.total) return 'Prima leggo i profili: gli annunci trovati diventano cartelle.';
  const n = e.read.ebay + e.read.vinted;
  if (!n) return `${plural(e.total, 'annuncio', 'annunci')} online, già letti per intero: scarico solo quello che manca.`;
  return `${plural(e.total, 'annuncio', 'annunci')} online, ${plural(n, 'pagina', 'pagine')} da aprire (${fmtNum(e.read.ebay)} eBay, ${fmtNum(e.read.vinted)} Vinted): <b>${fmtLeft(e.ms)}</b>, più il tempo delle foto.`;
}

/** Spiega cosa succede, quanto dura e parte. */
export async function openFullSync() {
  const no = blocker();
  if (no) { toast(no, 'err', 8000); return; }
  if (missingProfiles(state.settings).length) { openProfilesDialog({ required: true }); return; }
  const last = await repo.getMeta(LAST_FULL_SYNC).catch(() => null);
  const m = openModal(`${modalHead('Sincronizzazione completa')}
    <div class="modal-body">
      <p style="margin-top:0">Scarico sul computer tutti i tuoi annunci online. Ognuno diventa una cartella col suo titolo, con dentro tutte le foto e <code>descrizione.txt</code>.</p>
      <pre class="folder-tree" aria-label="Esempio di cartelle">DuoFind
└ ${ROOT}
   ├ eBay › Arte e antiquariato › Vasi › <b>Vaso in ceramica blu</b>
   └ Vinted › Libri e media › Narrativa › <b>Il titolo del libro</b></pre>
      <p id="fs-estimate">${estimateHtml(false)}</p>
      <label class="check"><input type="checkbox" id="fs-again"> <span>Riapri anche gli annunci già letti, per prendere le modifiche a foto e descrizioni</span></label>
      <p class="small muted">Tieni aperta questa scheda (puoi usarne altre). Se ti fermi, la volta dopo riparto da dove ero. I file che modifichi tu non li sovrascrivo; le cartelle degli annunci chiusi le sposto in «${GONE}».</p>
      ${last ? `<p class="small muted" style="margin-bottom:0">Ultima volta: ${esc(relTime(last.at))}, ${plural(last.folders || 0, 'cartella', 'cartelle')}${last.complete ? '' : ' (non finita)'}.</p>` : ''}
    </div>
    <div class="modal-foot"><button class="btn" data-close>Annulla</button><button class="btn primary" id="fs-go">${ICONS.download}${last && !last.complete ? 'Riprendi' : 'Avvia'}</button></div>`);
  const again = m.querySelector('#fs-again');
  again.addEventListener('change', () => { m.querySelector('#fs-estimate').innerHTML = estimateHtml(again.checked); });
  m.querySelector('#fs-go').addEventListener('click', async () => {
    const opts = { again: again.checked };
    closeModal();
    try {
      const root = await folderReady({ why: WHY });
      if (!root) return;
      const sum = await fullSyncUI(root, opts);
      if (sum) showResult(sum, root.name);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Sincronizzazione completa non riuscita', 'err', 10000);
    }
  });
}

/** Righe del riepilogo: cosa è stato fatto e cosa è rimasto. */
export function resultLines(sum) {
  const s = sum.stats || {};
  const did = [
    s.created && plural(s.created, 'cartella nuova', 'cartelle nuove'),
    s.updated && plural(s.updated, 'cartella aggiornata', 'cartelle aggiornate'),
    s.moved && `${plural(s.moved, 'cartella spostata', 'cartelle spostate')}: titolo o categoria cambiati`,
    s.gone && `${plural(s.gone, 'annuncio chiuso spostato', 'annunci chiusi spostati')} in «${GONE}»`,
    s.photos && `${plural(s.photos, 'foto scaricata', 'foto scaricate')} (${fmtMb(s.bytes)})`,
  ].filter(Boolean);
  const left = [
    ...Object.values(sum.stops || {}),
    sum.unread && `${plural(sum.unread, 'annuncio non ancora letto', 'annunci non ancora letti')}`,
    sum.incomplete && `${plural(sum.incomplete, 'annuncio con foto non scaricate', 'annunci con foto non scaricate')}`,
    sum.failed && `${plural(sum.failed, 'cartella non scritta', 'cartelle non scritte')}${sum.problems?.[0] ? ` (${sum.problems[0]})` : ''}`,
    sum.list === false && 'elenco.csv è aperto in un altro programma: chiudilo e ripeti per aggiornarlo',
  ].filter(Boolean);
  const kept = s.kept ? `${plural(s.kept, 'descrizione modificata da te lasciata com\'era', 'descrizioni modificate da te lasciate com\'erano')}` : '';
  return { did: did.length ? did : ['Era già tutto aggiornato'], left, kept };
}

function showResult(sum, folder) {
  const { did, left, kept } = resultLines(sum);
  const title = sum.complete ? 'Annunci tutti sul computer' : sum.cancelled ? 'Sincronizzazione fermata' : 'Sincronizzazione non finita';
  openModal(`${modalHead(title)}
    <div class="modal-body">
      <p style="margin-top:0">${plural(sum.folders || 0, 'cartella', 'cartelle')} in <b>${esc(folder)} › ${ROOT}</b>.</p>
      <ul class="small">${[...did, kept].filter(Boolean).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${sum.complete ? '' : `<div class="banner warn">${ICONS.alert}<div class="grow">${left.length ? left.map((x) => `<div>${esc(x)}</div>`).join('') : ''}<div>Quello già scaricato resta. Premi di nuovo <b>Sincronizzazione completa</b> per riprendere.</div></div></div>`}
    </div>
    <div class="modal-foot"><button class="btn primary" data-close>Chiudi</button></div>`);
}
