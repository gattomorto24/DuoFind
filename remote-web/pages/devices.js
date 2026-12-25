// Dispositivi: abbinare, rinominare, revocare.
import { html, toast } from '../scripts/dom.js';
import { S, changed, devices, load, loadCatalog, now, send, waitingCommand } from '../scripts/store.js';
import { num, updateState, when } from '../scripts/format.js';
import { ask, button, closeSheet, empty, field, openSheet, seenText, stateOf, statePill, ui } from '../scripts/parts.js';
import { guard } from '../scripts/app.js';

export const title = () => 'Dispositivi';
export const enter = () => { for (const d of devices()) loadCatalog(d.id).catch(() => {}); };
/** Novità di DuoFind per un computer: la scheda completa, o solo se c'è qualcosa da fare. */
export function updateNote(d, st) {
  const u = updateState(d, now());
  if (!u || (u.state === 'latest' && !u.text)) return '';
  const sent = [...S.commands.values()].some((c) => c.type === 'INSTALL_UPDATE' && c.device_id === d.id && ['pending', 'acknowledged', 'executing'].includes(c.status) && new Date(c.expires_at) > now());
  return html`<div class="note ${u.failed ? 'warn' : ''}">${u.title ? html`<b>${u.title}</b><br>` : ''}${sent && u.state === 'new' ? (st.fresh ? 'Richiesta inviata…' : 'Richiesta inviata: parte quando il computer si ricollega.') : u.text}
    ${u.state === 'new' && !sent ? html`<div class="buttons">${button('update', 'download', u.failed ? 'Riprova' : `Aggiorna alla ${u.version}`, { small: true, kind: 'primary', data: { id: d.id } })}</div>` : ''}</div>`;
}
/** Il database di prima non conosce i comandi nuovi: si dice come metterlo a posto. */
const sendUpdate = async (id, type) => {
  try { return await send(id, type); } catch (e) {
    if (/Comando non previsto/.test(e.message)) throw new Error('Il database va aggiornato: nell’SQL Editor di Supabase riesegui supabase/setup.sql. I dati restano.');
    throw e;
  }
};

export function render() {
  const list = devices(); const old = [...S.devices.values()].filter((d) => d.revoked_at);
  return html`<div class="buttons">${button('pair', 'plus', 'Collega un computer', { kind: 'primary' })}</div>
    ${list.length ? html`<ul class="list cards">${list.map((d) => { const st = stateOf(d); const m = S.catalogs.get(d.id); const waiting = waitingCommand('REFRESH_CATALOG'); return html`<li class="device" data-row="${d.id}"><header><h2>${d.name}</h2>${statePill(st)}</header><p class="muted">${seenText(st)}</p>
        <dl class="facts"><div><dt>DuoFind</dt><dd>${d.app_version || 'non detto'}</dd></div><div><dt>Sistema</dt><dd>${[d.os, d.browser].filter(Boolean).join(', ')}</dd></div><div><dt>Collegato dal</dt><dd>${when(d.registered_at, now())}</dd></div><div><dt>Annunci da portare</dt><dd>${m?.meta?.counts ? `${num(m.meta.counts.sent)}, elenco ${when(m.at, now())}` : 'elenco non ancora arrivato'}</dd></div><div><dt>Schermate</dt><dd>${d.capabilities?.screenshots ? 'accese' : 'spente'}</dd></div></dl>
        ${updateNote(d, st)}
        <div class="buttons">${button('rename', 'edit', 'Cambia nome', { small: true, data: { id: d.id } })}${button('catalog', 'retry', waiting?.device_id === d.id ? 'Richiesta inviata…' : 'Aggiorna elenco annunci', { small: true, data: { id: d.id }, disabled: !st.fresh || waiting?.device_id === d.id })}${updateState(d, now())?.state === 'latest' ? button('check-update', 'download', waitingCommand('CHECK_UPDATE')?.device_id === d.id ? 'Controllo…' : 'Cerca aggiornamenti', { small: true, data: { id: d.id }, disabled: !st.fresh || waitingCommand('CHECK_UPDATE')?.device_id === d.id }) : ''}${button('revoke', 'x', 'Scollega', { small: true, kind: 'quiet', data: { id: d.id } })}</div></li>`; })}</ul>`
    : empty('computer', 'Nessun computer collegato', 'Serve il computer dove usi DuoFind, con Chrome aperto.')}
    ${old.length ? html`<details class="more"><summary>Scollegati (${old.length})</summary><ul class="list">${old.map((d) => html`<li class="row"><div class="row-main"><b>${d.name}</b><span class="muted">scollegato ${when(d.revoked_at, now())}</span></div></li>`)}</ul></details>` : ''}`;
}

/** Tutto quello che serve al computer in un solo testo da copiare. Il codice vale una volta. */
export const pairText = (code) => `duofind-remote:${btoa(JSON.stringify({ u: S.backend.project.url, k: S.backend.project.key, c: code, s: location.origin + location.pathname }))}`;

export const actions = {
  pair: () => guard('pair', async () => {
    const before = new Set(S.devices.keys()); const r = await S.backend.rpc('create_pairing_code'); const text = pairText(r.code);
    openSheet({ title: 'Collega un computer', body: () => {
      const got = [...S.devices.values()].find((d) => !before.has(d.id));
      if (got) return html`<div class="empty"><h3>${got.name} è collegato</h3><p>Da adesso lo vedi qui e puoi mandargli operazioni.</p>${button('sheet-close', 'check', 'Fatto', { kind: 'primary' })}</div>`;
      const left = Math.max(0, new Date(r.expires_at) - now());
      return html`<ol class="how"><li>Sul computer apri DuoFind, poi <b>Impostazioni</b> e <b>DuoFind Remote</b>.</li><li>Copia questo testo e incollalo lì.</li></ol>
        <textarea class="code" readonly rows="4" aria-label="Testo per DuoFind">${text}</textarea><div class="buttons">${button('copy-pair', 'copy', 'Copia per DuoFind', { kind: 'primary', data: { text } })}</div>
        <p>Se usi il telefono e non puoi copiare, scrivi a mano il codice <b class="big-code">${r.code}</b> insieme a indirizzo e chiave del progetto.</p>
        <p class="muted">${left ? `Vale ancora ${Math.min(10, Math.max(1, Math.ceil(left / 60000)))} minuti e una volta sola.` : 'Il codice è scaduto: chiudi e creane un altro.'}</p>`; } });
    // Se il tempo reale non c'è, si guarda ogni tanto se il computer è arrivato.
    const t = setInterval(() => { if (ui.sheet?.title !== 'Collega un computer') clearInterval(t); else if (!S.live) load(); else changed(); }, 5000);
  }),
  'copy-pair': async ({ text }) => { try { await navigator.clipboard.writeText(text); toast('Copiato'); } catch { document.querySelector('textarea.code')?.select(); toast('Seleziona il testo e copialo'); } },
  rename: ({ id }) => { ui.form = { name: S.devices.get(id).name }; openSheet({ title: 'Cambia nome', body: () => field('Nome del computer', 'form.name', { maxlength: 60 }), foot: () => button('sheet-yes', '', 'Salva', { kind: 'primary' }), yes: () => guard('rename', async () => { await S.backend.rpc('rename_device', { p_device: id, p_name: ui.form.name }); S.devices.get(id).name = ui.form.name.trim(); }) }); },
  catalog: ({ id }) => guard('catalog', async () => { await send(id, 'REFRESH_CATALOG'); toast('Richiesta inviata: l’elenco arriva fra poco'); setTimeout(() => loadCatalog(id).catch(() => {}), 8000); }),
  'check-update': ({ id }) => guard('check-update', async () => { await sendUpdate(id, 'CHECK_UPDATE'); toast('Il computer controlla su GitHub'); }),
  update: ({ id }) => ask(`Aggiornare DuoFind su ${S.devices.get(id).name}?`, 'Scarica la versione ufficiale da GitHub, la controlla e si riavvia. Un lotto al lavoro finisce prima; le schede di DuoFind aperte sul computer si ricaricano.', 'Aggiorna', () => guard('update', async () => { await sendUpdate(id, 'INSTALL_UPDATE'); closeSheet(); toast('Richiesta inviata'); }), 'primary'),
  revoke: ({ id }) => ask(`Scollegare ${S.devices.get(id).name}?`, 'Perde subito l’accesso e le operazioni in coda per lui si annullano. Un lotto già avviato su quel computer continua finché non lo fermi lì.', 'Scollega', () => guard('revoke', async () => { await S.backend.rpc('revoke_device', { p_device: id }); closeSheet(); toast('Computer scollegato'); await load(); })),
};
