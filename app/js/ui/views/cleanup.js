// «Da cancellare su Vinted»: gli annunci ancora online su Vinted che su eBay
// non sono più in vendita (venduti, terminati) o che su eBay non ci sono mai
// stati. La cancellazione la fai tu su Vinted; DuoFind apre la pagina e poi
// ricontrolla che l'annuncio non ci sia più.

import { esc, ICONS, fmtNum, fmtDate, relTime, toast, guard, download, today, confirmDialog } from '../../lib/dom.js';
import { state } from '../../services/state.js';
import * as repo from '../../db/repo.js';
import { FINAL_STATES } from '../../services/listing-status.js';
import { REASONS, vintedItemUrl, cleanupCsv, vintedLive } from '../../services/vinted-cleanup.js';
import { coverHtml, money, hydrateThumbs, listingDetail, availabilityBadge } from '../components.js';
import { manualLink } from './listings.js';

const opened = new Set(); // annunci aperti su Vinted in questa sessione
const ext = ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"');

/** Riquadro in cima alla Home. */
export function cleanupHomeCard() {
  const c = state.view.cleanup;
  if (!c || !state.view.vinted.length) return '';
  const n = c.items.length;
  if (!n) {
    return `<a class="cleanup-hero ok" href="#/da-cancellare">${ICONS.check}<div class="grow"><h2>Niente da cancellare su Vinted</h2>
      <p class="small">${c.maybe.length ? `${fmtNum(c.maybe.length)} da controllare prima: potrebbero essere su eBay.` : 'Ogni annuncio Vinted online ha il suo doppio in vendita su eBay.'}${c.verify.length ? ` ${fmtNum(c.verify.length)} annunci eBay da riverificare.` : ''}</p></div>
      <span class="btn sm">Apri</span></a>`;
  }
  const by = (r) => c.items.filter((x) => x.reason === r).length;
  const part = (k, one, many) => { const m = by(k); return m ? `${fmtNum(m)} ${m === 1 ? one : many}` : ''; };
  const parts = [
    part('ebay-sold', 'venduto su eBay', 'venduti su eBay'),
    part('ebay-closed', 'chiuso su eBay', 'chiusi su eBay'),
    part('not-on-ebay', 'non è su eBay', 'non sono su eBay'),
  ].filter(Boolean).join(' · ');
  const unsure = n - c.sure;
  return `<section class="cleanup-hero">${ICONS.trash}<span class="big num">${fmtNum(n)}</span>
    <div class="grow"><h2>${n === 1 ? 'Annuncio da cancellare' : 'Annunci da cancellare'} su Vinted</h2>
      <p class="small">${parts}${unsure ? ` · <b>${fmtNum(unsure)} da confermare</b>` : ''}</p></div>
    <a class="btn primary" href="#/da-cancellare">${ICONS.trash}Vedi e cancella</a></section>`;}

// ---------------------------------------------------------------- Pagina

function ebayLine(c) {
  const d = c.ebayData;
  const hours = d.hours;
  if (d.fresh) {
    return `<p class="note">${ICONS.check.replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px;color:var(--good-text)"')} Elenco eBay ${d.via === 'import' ? 'importato da file' : 'letto per intero dal tuo profilo'} ${esc(relTime(d.at))}: i dati eBay sono aggiornati.</p>`;
  }
  if (d.hasEbayProfile) {
    return `<p class="note warn">L'elenco eBay non è stato letto per intero nelle ultime ${hours} ore${d.at ? ` (ultima lettura completa: ${esc(relTime(d.at))})` : ''}. Premi <b>Verifica eBay ora</b> prima di cancellare quelli da confermare.</p>`;
  }
  return `<p class="note warn">Nessun profilo eBay collegato${d.at ? ` e l'ultimo elenco eBay importato è di ${esc(relTime(d.at))}` : ''}: collega il profilo eBay (<a href="#/impostazioni">Impostazioni</a>) o <a href="#/importa">importa l'elenco eBay aggiornato</a>, così DuoFind sa con certezza cosa non c'è su eBay.</p>`;
}

function reasonHtml(x) {
  const r = REASONS[x.reason];
  const e = x.ebay;
  const when = x.since ? ` <span class="tiny muted">dal ${esc(fmtDate(x.since))}</span>` : '';
  return `<span class="av ${x.reason === 'not-on-ebay' ? 'warn' : 'err'}" title="${esc(r.hint)}">${x.reason === 'not-on-ebay' ? ICONS.minus : ICONS.alert}${esc(r.label)}</span>${when}
    ${x.why ? `<small class="cleanup-why">${ICONS.info}${esc(x.why)}</small>` : ''}
    ${e?.url ? `<small><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" data-stop>Vedi l'annuncio eBay ${ext}</a></small>` : ''}
    ${x.reason === 'not-on-ebay' ? `<small><a href="#" data-link="${esc(x.listing.id)}" title="Se DuoFind non l'ha abbinato, scegli tu l'annuncio eBay corrispondente">È su eBay? Collegalo</a></small>` : ''}`;
}

function rowHtml(x) {
  const l = x.listing;
  const url = vintedItemUrl(l);
  return `<tr data-id="${esc(l.id)}" class="${opened.has(l.id) ? 'opened' : ''}">
    <td>${coverHtml(l)}</td>
    <td class="t-title"><a href="#" data-detail="${esc(l.id)}">${esc(l.title || '(senza titolo)')}</a><small class="num">${money(l)} · ${availabilityBadge(l)}</small></td>
    <td class="cleanup-reason">${reasonHtml(x)}</td>
    <td class="nowrap r">
      ${url ? `<a class="btn sm${opened.has(l.id) ? '' : ' primary'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-open="${esc(l.id)}">${ICONS.external}Apri su Vinted</a>` : '<span class="small muted">link mancante</span>'}
      <button class="btn sm" data-recheck="${esc(l.id)}" title="Controlla su Vinted che l'annuncio non ci sia più">${ICONS.check}Ho cancellato</button>
      <button class="btn ghost sm" data-keep="${esc(l.id)}" title="Resta su Vinted: non mostrarlo più qui">Tieni</button></td>
  </tr>`;
}

const table = (rows) => `<div class="table-wrap"><table class="data cleanup-table"><tbody>${rows}</tbody></table></div>`;

function maybeRow(x) {
  const l = x.listing; const e = x.other;
  return `<tr data-id="${esc(l.id)}">
    <td>${coverHtml(l)}</td>
    <td class="t-title"><a href="#" data-detail="${esc(l.id)}">${esc(l.title || '(senza titolo)')}</a><small class="num">${money(l)}</small></td>
    <td class="cleanup-reason"><span class="small">Simile a eBay: <a href="#" data-detail="${esc(e.id)}">${esc(e.title || e.id)}</a> ${availabilityBadge(e)}</span><small class="num muted">punteggio ${esc(x.score)}</small></td>
    <td class="nowrap r"><a class="btn sm" href="#/verificare">${ICONS.review}Decidi</a></td></tr>`;
}

function keptRow(l) {
  return `<tr data-id="${esc(l.id)}"><td>${coverHtml(l)}</td>
    <td class="t-title"><a href="#" data-detail="${esc(l.id)}">${esc(l.title || '(senza titolo)')}</a><small class="num">${money(l)} · ${availabilityBadge(l)}</small></td>
    <td class="nowrap r"><button class="btn ghost sm" data-unkeep="${esc(l.id)}">${ICONS.undo}Rimetti nell'elenco</button></td></tr>`;
}

async function setKeep(id, on, ctx) {
  const keep = new Set(state.vintedKeep);
  if (on) keep.add(id); else keep.delete(id);
  await repo.setMeta('vintedKeep', [...keep]);
  await ctx.refresh();
}

/** «Ho cancellato»: controlla su Vinted che l'annuncio non ci sia più. */
async function recheck(ids, ctx) {
  const list = ids.map((id) => state.byId.get(id)).filter(Boolean);
  if (!list.length) return;
  const sum = await ctx.checkStatus(list);
  if (!sum) return;
  const still = list.map((l) => state.byId.get(l.id)).filter((l) => l && vintedLive(l) && !l.availability?.lastError);
  if (list.length === 1 && still.length) toast(`«${still[0].title || still[0].id}» risulta ancora online su Vinted: cancellalo dalla pagina dell'annuncio`, 'err', 9000);
  else if (still.length) toast(`${fmtNum(still.length)} risultano ancora online su Vinted`, 'err', 9000);
  else if (list.every((l) => FINAL_STATES.has(state.byId.get(l.id)?.availability?.state) || !state.byId.has(l.id))) toast(list.length === 1 ? 'Cancellato da Vinted: tolto dall\'elenco' : `${fmtNum(list.length)} cancellati da Vinted: tolti dall'elenco`, 'ok', 6000);
}

/** «Verifica eBay ora»: legge il profilo eBay (o controlla i doppi eBay uno per uno). */
function verifyEbay(ctx) {
  const c = state.view.cleanup;
  if (c.ebayData.hasEbayProfile) return ctx.checkStatus();
  if (c.verify.length) return ctx.checkStatus(c.verify);
  toast('Collega il tuo profilo eBay (Impostazioni) o importa il file aggiornato dei tuoi annunci eBay', 'err', 9000);
  return null;
}

export function renderCleanup(main, ctx) {
  const v = state.view;
  const c = v.cleanup;
  const liveVinted = v.vinted.filter(vintedLive).length;
  if (!v.vinted.length) {
    main.innerHTML = `<div class="panel"><div class="empty">${ICONS.trash}<h3>Nessun annuncio Vinted</h3><p>Collega il tuo profilo Vinted o importa i tuoi annunci: qui vedrai quelli da cancellare perché su eBay non sono più in vendita.</p>
      <div class="row-actions" style="justify-content:center"><a class="btn primary" href="#/impostazioni">Profili</a><a class="btn ghost" href="#/importa">Importa file</a></div></div></div>`;
    return;
  }
  const sure = c.items.filter((x) => x.sure);
  const unsure = c.items.filter((x) => !x.sure);
  main.innerHTML = `<div class="cleanup-page">
    <section class="panel cleanup-intro">
      <p style="margin:0 0 10px">Annunci <b>ancora online su Vinted</b> che su eBay <b>non sono più in vendita</b> (venduti, terminati, rimossi) o che su eBay <b>non ci sono mai stati</b>. Cancellali su Vinted: apri l'annuncio, cancellalo, poi premi <b>Ho cancellato</b> e DuoFind controlla che non ci sia più.</p>
      ${ebayLine(c)}
      ${v.notAnalyzed ? `<p class="note warn" style="margin-top:8px">${fmtNum(v.notAnalyzed)} ${v.notAnalyzed === 1 ? 'annuncio non ancora confrontato' : 'annunci non ancora confrontati'}: il confronto dei doppi si rifà da solo, oppure <a href="#" data-analyze>confronta ora</a>.</p>` : ''}
      ${c.verify.length ? `<p class="note" style="margin-top:8px">${fmtNum(c.verify.length)} ${c.verify.length === 1 ? 'annuncio eBay collegato a un annuncio Vinted non viene verificato' : 'annunci eBay collegati ad annunci Vinted non vengono verificati'} da più di ${c.ebayData.hours} ore: verificali, se risultano chiusi il loro doppio Vinted comparirà qui.</p>` : ''}
      <div class="row-actions" style="margin-top:12px">
        <button class="btn${c.ebayData.fresh && !c.verify.length ? '' : ' primary'}" data-verify ${state.extension.available ? '' : 'disabled title="Serve l\'estensione DuoFind"'}>${ICONS.play}Verifica eBay ora</button>
        ${c.items.length ? `<button class="btn" data-recheck-all ${state.extension.available ? '' : 'disabled'}>${ICONS.check}Ricontrolla su Vinted (${fmtNum(c.items.length)})</button>
        <button class="btn ghost" data-csv>${ICONS.download}Esporta elenco</button>` : ''}
        <span class="small muted">${fmtNum(liveVinted)} annunci online su Vinted in archivio</span>
      </div>
    </section>

    ${!c.items.length ? `<section class="panel"><div class="empty">${ICONS.check}<h3>Niente da cancellare su Vinted</h3><p>${c.maybe.length ? 'Controlla prima gli annunci qui sotto: potrebbero essere su eBay.' : 'Ogni annuncio Vinted online ha il suo doppio in vendita su eBay.'}</p></div></section>` : ''}

    ${sure.length ? `<section class="panel cleanup-group">
      <div class="panel-head"><div><h2>${ICONS.trash} Da cancellare <span class="count-pill">${fmtNum(sure.length)}</span></h2><p class="muted small">Su eBay non sono in vendita: cancellali su Vinted.</p></div></div>
      ${table(sure.map(rowHtml).join(''))}</section>` : ''}

    ${unsure.length ? `<section class="panel cleanup-group">
      <div class="panel-head"><div><h2>${ICONS.review} Da confermare <span class="count-pill warn">${fmtNum(unsure.length)}</span></h2><p class="muted small">Probabilmente da cancellare, ma i dati non bastano per esserne certi: leggi la nota su ciascuno${c.ebayData.fresh ? '' : ' o premi <b>Verifica eBay ora</b>'}.</p></div></div>
      ${table(unsure.map(rowHtml).join(''))}</section>` : ''}

    ${c.maybe.length ? `<section class="panel cleanup-group">
      <div class="panel-head"><div><h2>${ICONS.copy} Forse sono su eBay <span class="count-pill off">${fmtNum(c.maybe.length)}</span></h2><p class="muted small">C'è un annuncio eBay in vendita che gli somiglia: decidi in <a href="#/verificare">Da controllare</a> se è lo stesso oggetto. Se non lo è, l'annuncio Vinted passa qui sopra.</p></div></div>
      ${table(c.maybe.map(maybeRow).join(''))}</section>` : ''}

    ${c.kept.length ? `<details class="more"><summary>Tenuti su Vinted (${fmtNum(c.kept.length)})</summary>
      <section class="panel"><p class="muted small" style="margin-top:0">Hai scelto di tenerli su Vinted anche senza un annuncio eBay: non compaiono nell'elenco.</p>
      ${table(c.kept.map(keptRow).join(''))}</section></details>` : ''}
  </div>`;

  hydrateThumbs(main);
  wire(main.querySelector('.cleanup-page'), ctx);
}

function wire(main, ctx) {
  main.querySelector('[data-verify]')?.addEventListener('click', () => guard(() => verifyEbay(ctx)));
  main.querySelector('[data-analyze]')?.addEventListener('click', (e) => { e.preventDefault(); ctx.analyze(); });
  main.querySelector('[data-recheck-all]')?.addEventListener('click', async () => {
    const ids = state.view.cleanup.items.map((x) => x.listing.id);
    if (ids.length > 30) {
      const ok = await confirmDialog('Ricontrollare tutti su Vinted?', `Apro una alla volta le pagine di ${fmtNum(ids.length)} annunci Vinted, con una pausa fra l'una e l'altra (circa ${Math.ceil((ids.length * (state.settings.statusCheck?.delaySec?.vinted || 4)) / 60)} minuti). Se Vinted chiede una verifica anti-robot mi fermo.`,
        [{ label: 'Annulla', value: false }, { label: 'Ricontrolla', value: true, kind: 'primary' }]);
      if (!ok) return;
    }
    guard(() => recheck(ids, ctx));
  });
  main.querySelector('[data-csv]')?.addEventListener('click', () => {
    download(`duofind-da-cancellare-su-vinted-${today()}.csv`, cleanupCsv(state.view.cleanup.items), 'text/csv;charset=utf-8');
  });
  main.addEventListener('click', (e) => {
    const t = e.target;
    const open = t.closest('[data-open]');
    if (open) { opened.add(open.dataset.open); open.classList.remove('primary'); open.closest('tr')?.classList.add('opened'); return; }
    if (t.closest('[data-stop]')) return;
    const det = t.closest('[data-detail]');
    if (det) { e.preventDefault(); listingDetail(det.dataset.detail, { onChange: ctx.refresh }); return; }
    const link = t.closest('[data-link]');
    if (link) { e.preventDefault(); manualLink(link.dataset.link, ctx); return; }
    const rc = t.closest('[data-recheck]');
    if (rc) { guard(() => recheck([rc.dataset.recheck], ctx)); return; }
    const keep = t.closest('[data-keep]');
    if (keep) {
      const l = state.byId.get(keep.dataset.keep);
      guard(async () => { await setKeep(keep.dataset.keep, true, ctx); toast(`«${l?.title || 'Annuncio'}» resta su Vinted: lo trovi in fondo, in «Tenuti su Vinted»`, 'ok', 6000); });
      return;
    }
    const unkeep = t.closest('[data-unkeep]');
    if (unkeep) guard(() => setKeep(unkeep.dataset.unkeep, false, ctx));
  });
}
