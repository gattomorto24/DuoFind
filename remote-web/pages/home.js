// Panoramica: cosa sta succedendo adesso e se serve qualcosa.
import { html, ICON } from '../scripts/dom.js';
import { S, activeJob, devices, loadItems, now, queued, sessionOf, sorted } from '../scripts/store.js';
import { clock, euro, jobState, jobTitle, lasting, num, plural, readingState, updateState } from '../scripts/format.js';
import { empty, jobButtons, jobNumbers, jobRow, readingNow, seenText, stateOf, statePill, strip, thumb } from '../scripts/parts.js';

export const title = () => 'Panoramica';
export const enter = () => { for (const d of devices()) { const j = activeJob(d.id); if (j && !S.items.has(j.id)) loadItems(j.id).catch(() => {}); } };

/** L'annuncio in lavorazione, con quello che il computer sa davvero. */
export function current(session, st) {
  const a = session?.activity || {};
  if (!a.title) return a.phase_label ? html`<p class="muted">${a.phase_label}${a.next_at && st.fresh ? `, riparte alle ${clock(a.next_at)}` : ''}</p>` : '';
  return html`<div class="current">${thumb(a.image_url)}<div><b>${a.title}</b><span class="muted">${[euro(a.price_cents), a.category].filter(Boolean).join(' · ')}</span>
    <span class="phase">${st.fresh ? html`<i class="spin" aria-hidden="true"></i>` : ''}${a.phase_label || 'In lavorazione'}${a.images_done != null && a.images ? ` · foto ${a.images_done} di ${a.images}` : ''}${st.fresh && a.since ? html`<span class="muted"> da ${lasting(Math.max(1000, now() - new Date(a.since)))}</span>` : ''}</span></div></div>`;
}

export function machine(device) {
  const st = stateOf(device); const session = sessionOf(device); const job = activeJob(device.id);
  if (job && !S.items.has(job.id) && !S.asked?.has(job.id)) { (S.asked ??= new Set()).add(job.id); loadItems(job.id).catch(() => {}); }
  const problem = job?.attention;
  const reading = readingState(session, now()); const busy = reading?.now;
  const next = queued().find((j) => (!j.device_id || j.device_id === device.id) && j.auto_start);
  return html`<section class="machine ${st.fresh ? '' : 'old'}" data-row="m-${device.id}">
    <header>${statePill(st)}<span class="muted">${device.name}, ${seenText(st)}</span></header>
    ${job ? html`<h2><a href="#/job/${job.id}">${jobTitle(job)}</a></h2>
        ${st.fresh ? '' : html`<p class="warn-text">Non so se il lavoro sta andando avanti: qui sotto c’è l’ultima situazione ricevuta.</p>`}
        ${job.total ? strip(job, S.items.get(job.id)) : ''}<p class="numbers">${jobNumbers(job, session, st.fresh)}</p>
        ${problem ? html`<div class="note warn"><b>${problem.title}</b><br>${problem.message}${problem.local ? html`<br><b>Va risolto davanti al computer.</b>` : ''}</div>` : job.type === 'sync' && busy ? readingNow(session, st, { title: false }) : current(session, st)}
        ${jobButtons(job)}${job.type !== 'sync' && busy ? html`<div class="also">${readingNow(session, st)}</div>` : ''}`
      : busy ? html`<h2>${busy.title}</h2>${st.fresh ? '' : html`<p class="warn-text">Non so se sta andando avanti: qui sotto c’è l’ultima situazione ricevuta.</p>`}
        ${readingNow(session, st, { title: false })}${next ? html`<p class="muted">Dopo: <b>${jobTitle(next)}</b>, ${jobState(next, now())[0].toLowerCase()}.</p>` : ''}`
      : html`<h2>${st.fresh ? 'Pronto a lavorare' : 'Nessuna notizia recente'}</h2><p class="muted">${next ? html`Prossima: <b>${jobTitle(next)}</b>, ${jobState(next, now())[0].toLowerCase()}.` : st.fresh ? 'La coda è vuota.' : 'Quando il computer si ricollega, la coda riparte da sola.'}</p>${reading?.when ? html`<p class="muted"><a href="#/live">Profili</a>: ${reading.when.replace(/^./, (x) => x.toLowerCase())}.</p>` : ''}
        <div class="buttons"><a class="btn primary" href="#/new">${ICON.plus}<span>Nuova operazione</span></a></div>`}
  </section>`;
}

export function render() {
  const list = devices();
  if (!list.length) return empty('computer', 'Collega il computer con DuoFind', 'Da lì in poi lo segui e lo comandi da qui, anche da fuori casa.', html`<a class="btn primary" href="#/devices">Collega un computer</a>`);
  const order = list.slice().sort((a, b) => Number(Boolean(activeJob(b.id))) - Number(Boolean(activeJob(a.id))) || Number(stateOf(b).fresh) - Number(stateOf(a).fresh));
  const t = S.totals || {}; const wait = queued(); const troubles = S.problems.size;
  const events = sorted(S.events, 'at').slice(0, 6);
  const news = list.map((d) => [d, updateState(d, now())]).filter(([, u]) => ['new', 'busy'].includes(u?.state));
  return html`<div class="home"><div class="home-main">${order.slice(0, 1).map(machine)}
      ${troubles ? html`<a class="note warn go" href="#/fix">${ICON.fix}<span><b>${plural(troubles, 'annuncio da sistemare', 'annunci da sistemare')}</b><br>Vedi cosa è successo e riprova da qui.</span>${ICON.right}</a>` : ''}
      ${news.map(([d, u]) => html`<a class="note go" href="#/devices">${ICON.download}<span><b>${u.title}</b><br>${d.name}. ${u.state === 'new' ? 'Lo aggiorni da qui.' : u.text}</span>${ICON.right}</a>`)}
      <dl class="figures"><div><dt>Pubblicati oggi</dt><dd>${num(t.published_today)}</dd></div><div><dt>Ancora da fare</dt><dd>${num(t.waiting)}</dd></div><div><dt>Da sistemare</dt><dd>${num(t.failed_open)}</dd></div><div><dt>Lavori finiti oggi</dt><dd>${num(t.jobs_completed_today)}</dd></div></dl>
      <section><header class="sec"><h2>Dopo questa</h2><a href="#/queue">Tutta la coda</a></header>${wait.length ? html`<ul class="list">${wait.slice(0, 3).map((j) => jobRow(j))}</ul>` : html`<p class="muted">Niente in attesa. Le operazioni che crei adesso partono appena il computer è libero.</p>`}</section></div>
    <div class="home-side">${order.length > 1 ? html`<section><header class="sec"><h2>Altri computer</h2></header><ul class="list">${order.slice(1).map((d) => { const st = stateOf(d); return html`<li class="row" data-row="${d.id}"><a class="row-main" href="#/devices"><span class="row-top"><b>${d.name}</b>${statePill(st)}</span><span class="muted">${seenText(st)}</span></a></li>`; })}</ul></section>` : ''}
      <section><header class="sec"><h2>Ultimi eventi</h2><a href="#/activity">Registro</a></header>${events.length ? html`<ul class="log">${events.map(eventRow)}</ul>` : html`<p class="muted">Qui compare quello che fa il computer.</p>`}</section></div></div>`;
}
export const eventRow = (e) => html`<li data-row="${e.id}"><i class="dot ${e.level}"></i><time datetime="${e.at}">${clock(e.at)}</time><span>${e.job_id && S.jobs.has(e.job_id) ? html`<a href="#/job/${e.job_id}">${e.message}</a>` : e.message}</span></li>`;
