// «Da cancellare»: quello che adesso c'è da una parte e non dall'altra (regole
// in services/to-delete.js). Due elenchi, Vinted ed eBay: in cima gli annunci
// il cui doppio è sparito o venduto, sotto quelli che dall'altra parte non ci
// sono mai stati. La cancellazione la fai tu; DuoFind apre la pagina e poi
// ricontrolla che l'annuncio non ci sia più.

import { esc, ICONS, fmtNum, fmtDate, relTime, toast, guard, download, today, confirmDialog } from '../../lib/dom.js';
import { state, saveKeep } from '../../services/state.js';
import { REASONS, PLATFORM, itemUrl, toDeleteCsv, isLive } from '../../services/to-delete.js';
import { coverHtml, money, hydrateThumbs, listingDetail, availabilityBadge, platformBadge } from '../components.js';
import { isModern } from '../ui-mode.js';
import { menuHtml } from '../menu.js';

const opened = new Set(); // annunci aperti in questa sessione
// Quale elenco vedere: tutti e due, solo Vinted o solo eBay (resta salvato in questo browser).
const SHOW_KEY = 'duofind.cleanupShow';
const showOf = () => { try { const v = localStorage.getItem(SHOW_KEY); return ['both', 'vinted', 'ebay'].includes(v) ? v : 'both'; } catch { return 'both'; } };
const ext = ICONS.external.replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"');
const many = (n, one, more) => `${fmtNum(n)} ${n === 1 ? one : more}`;

/** Riquadro in cima alla Home. */
export function cleanupHomeCard() {
  const c = state.view.cleanup;
  if (!c || !state.view.vinted.length || !state.view.ebay.length) return '';
  const n = c.items.length;
  if (!n) {
    return `<a class="cleanup-hero ok" href="#/da-cancellare">${ICONS.check}<div class="grow"><h2>Niente da cancellare</h2>
      <p class="small">Quello che è in vendita su eBay è anche su Vinted, e viceversa.${c.verify.length ? ` ${many(c.verify.length, 'annuncio da riverificare', 'annunci da riverificare')}.` : ''}</p></div>
      <span class="btn sm">Apri</span></a>`;
  }
  const where = [c.vinted ? `<b>${fmtNum(c.vinted)}</b> su Vinted` : '', c.ebay ? `<b>${fmtNum(c.ebay)}</b> su eBay` : ''].filter(Boolean).join(' · ');
  return `<section class="cleanup-hero">${ICONS.trash}<span class="big num">${fmtNum(n)}</span>
    <div class="grow"><h2>${n === 1 ? 'Annuncio da cancellare' : 'Annunci da cancellare'}</h2>
      <p class="small">${where}: in vendita da una parte e non dall'altra${c.gone ? ` · <b>${fmtNum(c.gone)} con il doppio sparito o venduto</b>` : ''}</p></div>
    <a class="btn primary" href="#/da-cancellare">${ICONS.trash}Vedi e cancella</a></section>`;
}

// ---------------------------------------------------------------- Pagina

function freshLine(c) {
  const parts = ['ebay', 'vinted'].map((p) => {
    const f = c.fresh[p];
    const how = f.via === 'import' ? 'importato da file' : 'letto per intero';
    if (f.fresh) return `${PLATFORM[p]} ${how} ${esc(relTime(f.at))}`;
    if (f.at) return `<b>${PLATFORM[p]} ${how} ${esc(relTime(f.at))}</b>`;
    return f.hasProfile ? `<b>${PLATFORM[p]} mai letto per intero</b>` : `<b>profilo ${PLATFORM[p]} non collegato</b> (<a href="#/impostazioni">collegalo</a>)`;
  });
  const ok = c.fresh.ebay.fresh && c.fresh.vinted.fresh;
  const icon = ok ? ICONS.check.replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px;color:var(--good-text)"') : '';
  return `<p class="note${ok ? '' : ' warn'}">${icon} ${parts.join(' · ')}${ok ? ': gli stati sono aggiornati.' : `. Premi <b>Verifica ora</b> per sapere cosa è stato venduto nelle ultime ${c.fresh.ebay.hours} ore.`}</p>`;
}

function reasonHtml(x) {
  const r = REASONS[x.reason];
  const t = x.twin;
  const when = x.since ? ` <span class="tiny muted">dal ${esc(fmtDate(x.since))}</span>` : '';
  const tUrl = t ? itemUrl(t) || t.url : '';
  return `<span class="av ${x.kind === 'gone' ? 'err' : 'warn'}" title="${esc(r.hint)}">${ICONS.alert}${esc(r.label)}</span>${when}
    ${x.why && x.kind === 'gone' ? `<small class="cleanup-why">${ICONS.info}${esc(x.why)}</small>` : ''}
    ${tUrl ? `<small><a href="${esc(tUrl)}" target="_blank" rel="noopener noreferrer" data-stop>Vedi l'annuncio ${esc(PLATFORM[t.platform])} ${ext}</a></small>` : ''}`;
}

function rowHtml(x) {
  const l = x.listing;
  const url = itemUrl(l);
  const pf = PLATFORM[l.platform];
  return `<tr data-id="${esc(l.id)}" class="${opened.has(l.id) ? 'opened' : ''}">
    <td class="cl-pick">${x.kind === 'only' ? `<input type="checkbox" data-pick="${esc(l.id)}" data-pick-on="${esc(x.on)}" aria-label="Seleziona «${esc(l.title || l.id)}»" title="Seleziona per escluderlo: resta solo su ${pf}">` : ''}</td>
    <td>${coverHtml(l)}</td>
    <td class="t-title"><a href="#" data-detail="${esc(l.id)}">${esc(l.title || '(senza titolo)')}</a><small class="num">${platformBadge(l.platform)} ${money(l)} · ${availabilityBadge(l)}</small></td>
    <td class="cleanup-reason">${reasonHtml(x)}</td>
    <td class="nowrap r">
      ${url ? `<a class="btn sm${opened.has(l.id) ? '' : ' primary'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-open="${esc(l.id)}">${ICONS.external}Apri su ${pf}</a>` : '<span class="small muted">link mancante</span>'}
      <button class="btn sm" data-recheck="${esc(l.id)}" title="Controlla su ${pf} che l'annuncio non ci sia più">${ICONS.check}Ho cancellato</button>
      <button class="btn ghost sm" data-keep="${esc(l.id)}" title="Resta su ${pf}: non mostrarlo più qui">Tieni</button></td>
  </tr>`;
}

const table = (rows) => `<div class="table-wrap"><table class="data cleanup-table"><tbody>${rows}</tbody></table></div>`;

function keptRow(x) {
  const l = x.listing;
  return `<tr data-id="${esc(l.id)}"><td>${coverHtml(l)}</td>
    <td class="t-title"><a href="#" data-detail="${esc(l.id)}">${esc(l.title || '(senza titolo)')}</a><small class="num">${platformBadge(l.platform)} ${money(l)} · ${availabilityBadge(l)}</small></td>
    <td class="small muted">${esc(REASONS[x.reason]?.label || '')}</td>
    <td class="nowrap r"><button class="btn ghost sm" data-unkeep="${esc(l.id)}">${ICONS.undo}Rimetti nell'elenco</button></td></tr>`;
}

// Un elenco per piattaforma: prima i doppi spariti o venduti, poi gli annunci
// che dall'altra parte non ci sono mai stati.
function platformGroup(on, list) {
  const pf = PLATFORM[on]; const other = PLATFORM[on === 'ebay' ? 'vinted' : 'ebay'];
  const gone = list.filter((x) => x.kind === 'gone');
  const only = list.filter((x) => x.kind === 'only');
  const sub = (title, text, n, extra = '') => `<tr class="cleanup-sub"><td colspan="5"><div class="cleanup-sub-in"><div><b>${title}</b> <span class="count-pill${n.warn ? ' warn' : ''}">${fmtNum(n.count)}</span><br><span class="small muted">${text}</span></div>${extra}</div></td></tr>`;
  const rows = [
    gone.length ? sub(`Spariti o venduti su ${other}`, `Erano anche su ${other} e lì non ci sono più: probabilmente venduti. Cancellali da ${pf}.`, { count: gone.length }) : '',
    gone.map(rowHtml).join(''),
    only.length ? sub(`Non sono su ${other}`, `Su ${other} non c'è un annuncio uguale. Se li hai venduti lì, cancellali da ${pf}. Se li vendi solo su ${pf}, spuntali (o «Seleziona tutti») e premi «Escludi»: non compariranno più qui.`,
      { count: only.length, warn: true }, `<div class="row-actions cl-bulk"><label class="small"><input type="checkbox" data-pick-all="${on}"> Seleziona tutti</label>
        <button class="btn sm" data-exclude="${on}" disabled title="Restano solo su ${pf} e non compaiono più qui">${ICONS.check}Escludi, solo su ${pf} <span data-exclude-n></span></button></div>`) : '',
    only.map(rowHtml).join(''),
  ].join('');
  return `<section class="panel cleanup-group" data-on="${on}">
    <div class="panel-head"><div><h2>${ICONS.trash} Da cancellare su ${pf} <span class="count-pill">${fmtNum(list.length)}</span></h2>
      <p class="muted small">In vendita su ${pf}, ma non su ${other}.</p></div></div>
    ${list.length ? table(rows) : `<p class="muted small" style="margin:0">Niente: tutto quello che è in vendita su ${pf} è anche su ${other}.</p>`}</section>`;
}

async function setKeep(id, on, ctx) {
  const keep = new Set(state.keep);
  if (on) keep.add(id); else keep.delete(id);
  await saveKeep(keep);
  await ctx.refresh();
}

/** «Ho cancellato»: controlla che l'annuncio non sia più in vendita. */
async function recheck(ids, ctx) {
  const list = ids.map((id) => state.byId.get(id)).filter(Boolean);
  if (!list.length) return;
  const sum = await ctx.checkStatus(list);
  if (!sum) return;
  const still = list.map((l) => state.byId.get(l.id)).filter((l) => l && isLive(l) && !l.availability?.lastError);
  if (list.length === 1 && still.length) {
    toast(`«${still[0].title || still[0].id}» risulta ancora in vendita su ${PLATFORM[still[0].platform]}: cancellalo dalla pagina dell'annuncio`, 'err', 9000);
  } else if (still.length) {
    toast(`${many(still.length, 'risulta ancora in vendita', 'risultano ancora in vendita')}`, 'err', 9000);
  } else if (list.every((l) => { const now = state.byId.get(l.id); return !now || !isLive(now); })) {
    toast(list.length === 1 ? `Cancellato da ${PLATFORM[list[0].platform]}: tolto dall'elenco` : `${fmtNum(list.length)} cancellati: tolti dall'elenco`, 'ok', 6000);
  }
}

/** «Verifica ora»: legge i profili (o controlla uno per uno i doppi da riverificare). */
function verifyNow(ctx) {
  const c = state.view.cleanup;
  if (c.fresh.ebay.hasProfile || c.fresh.vinted.hasProfile) return ctx.checkStatus();
  if (c.verify.length) return ctx.checkStatus(c.verify);
  toast('Collega i tuoi profili eBay e Vinted (Impostazioni) o importa i file aggiornati dei tuoi annunci', 'err', 9000);
  return null;
}

export function renderCleanup(main, ctx) {
  const v = state.view;
  const c = v.cleanup;
  if (!v.vinted.length || !v.ebay.length) {
    main.innerHTML = `<div class="panel"><div class="empty">${ICONS.trash}<h3>Servono gli annunci di eBay e di Vinted</h3><p>Qui compaiono gli annunci in vendita da una parte e non dall'altra: collega i tuoi profili o importa i tuoi annunci di entrambe le piattaforme.</p>
      <div class="row-actions" style="justify-content:center"><a class="btn primary" href="#/impostazioni">Profili</a><a class="btn ghost" href="#/importa">Importa file</a></div></div></div>`;
    return;
  }
  const show = showOf();
  main.innerHTML = `<div class="cleanup-page">
    <section class="panel cleanup-intro">
      <p style="margin:0 0 10px">Annunci che <b>adesso sono in vendita da una parte e non dall'altra</b>. In cima a ogni elenco quelli che c'erano anche dall'altra parte e sono spariti (<b>Forse venduto</b>): cancellali, così non vendi due volte la stessa cosa. Apri l'annuncio, cancellalo, poi premi <b>Ho cancellato</b>: DuoFind controlla che non ci sia più.</p>
      <p class="small muted" style="margin:0 0 10px">DuoFind ricorda gli annunci che ha visto nei tuoi profili: se all'aggiornamento uno non c'è più, diventa «Forse venduto». Se non è stato venduto (per esempio l'hai solo nascosto), premi «Tieni» sull'altro annuncio.</p>
      ${freshLine(c)}
      ${v.notAnalyzed ? `<p class="note warn" style="margin-top:8px">${many(v.notAnalyzed, 'annuncio non ancora confrontato', 'annunci non ancora confrontati')}: il confronto dei doppi si rifà da solo, oppure <a href="#" data-analyze>confronta ora</a>.</p>` : ''}
      ${c.verify.length ? `<p class="note" style="margin-top:8px">${many(c.verify.length, 'annuncio abbinato non viene verificato', 'annunci abbinati non vengono verificati')} da più di ${c.fresh.ebay.hours} ore: se ${c.verify.length === 1 ? 'risulta venduto, il suo doppio comparirà' : 'risultano venduti, i loro doppi compariranno'} qui.</p>` : ''}
      <div class="row-actions" style="margin-top:12px">
        <button class="btn${c.fresh.ebay.fresh && c.fresh.vinted.fresh && !c.verify.length ? '' : ' primary'}" data-verify ${state.extension.available ? '' : 'disabled title="Serve l\'estensione DuoFind"'}>${ICONS.play}Verifica ora</button>
        ${c.items.length && isModern() ? menuHtml({ label: 'Altro', icon: 'more', align: 'start', items: [
    { icon: 'check', label: `Ricontrolla tutti (${fmtNum(c.items.length)})`, sub: 'Apre una alla volta le pagine degli annunci in elenco', attrs: 'data-recheck-all', disabled: !state.extension.available },
    { icon: 'download', label: 'Esporta elenco', sub: 'File CSV per Excel', attrs: 'data-csv' },
  ] }) : ''}
        ${c.items.length && !isModern() ? `<button class="btn" data-recheck-all ${state.extension.available ? '' : 'disabled'}>${ICONS.check}Ricontrolla tutti (${fmtNum(c.items.length)})</button>
        <button class="btn ghost" data-csv>${ICONS.download}Esporta elenco</button>` : ''}
        <span class="small muted">${fmtNum(v.accepted.length)} oggetti abbinati fra eBay e Vinted</span>
      </div>
    </section>

    <div class="row-actions cleanup-show"><span class="small muted">Mostra:</span>
      <div class="seg" role="tablist">${[['both', `Tutti e due (${fmtNum(c.items.length)})`], ['vinted', `Da cancellare su Vinted (${fmtNum(c.vinted)})`], ['ebay', `Da cancellare su eBay (${fmtNum(c.ebay)})`]]
    .map(([k, l]) => `<button data-show="${k}" class="${show === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    ${show !== 'ebay' ? platformGroup('vinted', c.items.filter((x) => x.on === 'vinted')) : ''}
    ${show !== 'vinted' ? platformGroup('ebay', c.items.filter((x) => x.on === 'ebay')) : ''}

    ${c.kept.length ? `<details class="more"><summary>Tenuti (${fmtNum(c.kept.length)})</summary>
      <section class="panel"><p class="muted small" style="margin-top:0">Hai scelto di tenerli in vendita anche se dall'altra parte non ci sono: non compaiono negli elenchi.</p>
      ${table(c.kept.map(keptRow).join(''))}</section></details>` : ''}
  </div>`;

  hydrateThumbs(main);
  wire(main.querySelector('.cleanup-page'), ctx);
}

function wire(main, ctx) {
  main.querySelector('[data-verify]')?.addEventListener('click', () => guard(() => verifyNow(ctx)));
  main.querySelector('[data-analyze]')?.addEventListener('click', (e) => { e.preventDefault(); ctx.analyze(); });
  main.querySelector('[data-recheck-all]')?.addEventListener('click', async () => {
    const items = state.view.cleanup.items;
    if (items.length > 30) {
      const delay = state.settings.statusCheck?.delaySec || {};
      const secs = items.reduce((s, x) => s + (delay[x.on] || 4), 0);
      const ok = await confirmDialog('Ricontrollare tutti?', `Apro una alla volta le pagine di ${fmtNum(items.length)} annunci, con una pausa fra l'una e l'altra (circa ${Math.ceil(secs / 60)} minuti). Se un sito chiede una verifica anti-robot mi fermo.`,
        [{ label: 'Annulla', value: false }, { label: 'Ricontrolla', value: true, kind: 'primary' }]);
      if (!ok) return;
    }
    guard(() => recheck(items.map((x) => x.listing.id), ctx));
  });
  main.querySelector('[data-csv]')?.addEventListener('click', () => {
    download(`duofind-da-cancellare-${today()}.csv`, toDeleteCsv(state.view.cleanup.items), 'text/csv;charset=utf-8');
  });
  main.addEventListener('click', (e) => {
    const t = e.target;
    const open = t.closest('[data-open]');
    if (open) { opened.add(open.dataset.open); open.classList.remove('primary'); open.closest('tr')?.classList.add('opened'); return; }
    if (t.closest('[data-stop]')) return;
    const det = t.closest('[data-detail]');
    if (det) { e.preventDefault(); listingDetail(det.dataset.detail, { onChange: ctx.refresh }); return; }
    const rc = t.closest('[data-recheck]');
    if (rc) { guard(() => recheck([rc.dataset.recheck], ctx)); return; }
    const keep = t.closest('[data-keep]');
    if (keep) {
      const l = state.byId.get(keep.dataset.keep);
      guard(async () => { await setKeep(keep.dataset.keep, true, ctx); toast(`«${l?.title || 'Annuncio'}» resta su ${PLATFORM[l?.platform] || 'questa piattaforma'}: lo trovi in fondo, in «Tenuti»`, 'ok', 6000); });
      return;
    }
    const sh = t.closest('[data-show]');
    if (sh) { try { localStorage.setItem(SHOW_KEY, sh.dataset.show); } catch { /* niente */ } renderCleanup(main.parentElement, ctx); return; }
    const ex = t.closest('[data-exclude]');
    if (ex) {
      const on = ex.dataset.exclude;
      const ids = [...main.querySelectorAll(`[data-pick-on="${on}"]:checked`)].map((c) => c.dataset.pick);
      if (!ids.length) return;
      guard(async () => {
        await saveKeep(new Set([...state.keep, ...ids]));
        await ctx.refresh();
        toast(`${many(ids.length, 'annuncio escluso', 'annunci esclusi')}: ${ids.length === 1 ? 'resta' : 'restano'} solo su ${PLATFORM[on]}. Li ritrovi in fondo, in «Tenuti»`, 'ok', 6000);
      });
    }
  });
  // Spunte: «Seleziona tutti» e numero sul tasto «Escludi».
  main.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-pick-all]')) {
      main.querySelectorAll(`[data-pick-on="${t.dataset.pickAll}"]`).forEach((c) => { c.checked = t.checked; });
    }
    if (!t.matches('[data-pick-all], [data-pick]')) return;
    for (const btn of main.querySelectorAll('[data-exclude]')) {
      const on = btn.dataset.exclude;
      const all = main.querySelectorAll(`[data-pick-on="${on}"]`);
      const n = main.querySelectorAll(`[data-pick-on="${on}"]:checked`).length;
      btn.disabled = !n;
      btn.querySelector('[data-exclude-n]').textContent = n ? `(${fmtNum(n)})` : '';
      const head = main.querySelector(`[data-pick-all="${on}"]`);
      if (head) { head.checked = n > 0 && n === all.length; head.indeterminate = n > 0 && n < all.length; }
    }
  });
  main.addEventListener('click', (e) => {
    const t = e.target;
    const unkeep = t.closest('[data-unkeep]');
    if (unkeep) guard(() => setKeep(unkeep.dataset.unkeep, false, ctx));
  });
}
