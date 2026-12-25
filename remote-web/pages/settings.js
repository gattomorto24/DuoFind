// Impostazioni del sito. Quelle del computer si cambiano sul computer.
import { html, toast } from '../scripts/dom.js';
import { S, changed, load, now } from '../scripts/store.js';
import { ago, plural, when } from '../scripts/format.js';
import { ask, button, field, fresh, openSheet, pill, segments, select, toggle, ui } from '../scripts/parts.js';
import { forgetProject, guard } from '../scripts/app.js';
import * as push from '../scripts/push.js';

export const title = () => 'Impostazioni';
const KINDS = [['intervention', 'Serve un intervento'], ['job_failed', 'Operazione fallita'], ['job_completed', 'Operazione finita'], ['job_started', 'Operazione avviata'], ['device_offline', 'Computer offline'], ['device_online', 'Computer di nuovo online'], ['error', 'Errori importanti']];
const AUDIT = { pairing_code_created: 'Creato un codice di abbinamento', device_paired: 'Computer collegato', device_revoked: 'Computer scollegato', device_unpaired: 'Computer scollegato da DuoFind', job_created: 'Operazione creata', job_cancelled: 'Operazione annullata', job_released: 'Operazione chiusa senza computer', command: 'Comando inviato', history_cleared: 'Storico cancellato' };
let phone = { state: 'checking' };
export async function enter() {
  ui.theme = document.documentElement.dataset.theme || 'auto'; ui.keep = { days: String(S.settings?.retention_days || 30), hours: String(S.settings?.artifact_hours || 24) };
  phone = await push.status(); changed();
}
export function bound(path) {
  if (path === 'theme') { document.documentElement.dataset.theme = ui.theme; try { localStorage.setItem('duofind-remote-tema', ui.theme); } catch { /* memoria negata */ } }
  if (path.startsWith('keep.')) guard('keep', async () => { S.settings = await S.backend.rpc('save_settings', { p_patch: { retention_days: Number(ui.keep.days), artifact_hours: Number(ui.keep.hours) } }); toast('Salvato'); });
}
const PUSH = { checking: 'Controllo…', demo: 'Nella demo non ci sono.', unset: 'Non configurate: manca la chiave VAPID in config.js. La guida spiega come fare. Le notifiche qui dentro funzionano comunque.', unsupported: 'Questo browser non le permette. Su iPhone aggiungi prima il sito alla schermata Home e aprilo da lì.', denied: 'Le hai bloccate: riattivale nelle impostazioni del telefono per questo sito.', off: 'Spente su questo dispositivo.', on: 'Iscritto su questo dispositivo. Arrivano solo se la funzione «push» è attiva nel progetto.' };

export function render() {
  const s = S.settings || {}; const notify = s.notify || {}; ui.keep ??= { days: '30', hours: '24' }; const demo = S.backend.kind === 'demo';
  const section = (name, body) => html`<section class="set"><h2>${name}</h2>${body}</section>`;
  return html`${section('Aspetto', segments('theme', [['auto', 'Come il dispositivo'], ['light', 'Chiaro'], ['dark', 'Scuro']]))}
    ${section('Notifiche', html`<p class="muted">Cosa finisce nell’elenco della campanella.</p>${KINDS.map(([k, l]) => toggle(l, '', notify[k] !== false, 'notify', { kind: k }))}
      <h3>Sul telefono, anche a sito chiuso</h3><p class="muted">${PUSH[phone.state] || phone.state}</p>${phone.state === 'off' ? button('push-on', 'bell', 'Attiva su questo dispositivo') : phone.state === 'on' ? button('push-off', '', 'Spegni su questo dispositivo') : ''}`)}
    ${section('Conservazione', html`<div class="grid">${select('Tieni lo storico per', 'keep.days', [[7, '7 giorni'], [30, '30 giorni'], [90, '90 giorni'], [365, 'un anno']])}${select('Cancella le schermate dopo', 'keep.hours', [[1, '1 ora'], [6, '6 ore'], [24, '1 giorno'], [72, '3 giorni'], [168, '7 giorni']])}</div>
      ${button('clear', 'x', 'Cancella lo storico adesso', { kind: 'quiet' })}<p class="tiny muted">L’elenco di cosa è già stato pubblicato resta: serve a non pubblicare due volte.</p>`)}
    ${section('Collegamento', html`<dl class="facts"><div><dt>Progetto</dt><dd>${demo ? 'Demo, nessun server' : new URL(S.backend.project.url).host}</dd></div><div><dt>Tempo reale</dt><dd>${pill(S.live ? ['Attivo', 'good'] : ['Non attivo, controllo ogni 15 secondi', 'wait'])}</dd></div><div><dt>Ultimi dati</dt><dd>${S.okAt ? ago(S.okAt, Date.now()) : 'mai'}${fresh() ? '' : ', non aggiornati'}</dd></div></dl>
      ${S.backend.fixed || demo ? '' : button('project-change', '', 'Usa un altro progetto', { kind: 'quiet' })}`)}
    ${demo ? section('Prove della demo', html`<div class="buttons">${button('demo-stop', '', 'Simula accesso scaduto')}${button('demo-offline', '', 'Simula computer spento')}</div>`) : ''}
    ${section('Account e sicurezza', html`<p>${S.user?.email || ''}</p><div class="buttons">${button('password', '', 'Cambia password')}${button('audit', 'log', 'Registro degli accessi e dei comandi')}</div>
      <div class="buttons">${button('sign-out', '', 'Esci')}${button('sign-out-all', '', 'Esci da tutti i dispositivi', { kind: 'quiet' })}</div>
      <p class="tiny muted">Per togliere l’accesso a un computer vai in <a href="#/devices">Dispositivi</a>. Password e sessioni di eBay e Vinted restano sul computer: questo sito non le vede.</p>`)}`;
}
export const actions = {
  notify: ({ kind }, el) => guard(`notify${kind}`, async () => { S.settings = await S.backend.rpc('save_settings', { p_patch: { notify: { [kind]: el.checked } } }); }),
  'push-on': () => guard('push', async () => { phone = await push.enable(); if (phone.state === 'on') toast('Dispositivo iscritto'); }),
  'push-off': () => guard('push', async () => { phone = await push.disable(); }),
  clear: () => ask('Cancellare lo storico?', 'Operazioni concluse, eventi e notifiche spariscono da qui. Gli annunci su Vinted e quelli sul computer restano. Non si può annullare.', 'Cancella lo storico', () => guard('clear', async () => { const r = await S.backend.rpc('clear_history'); toast(`Cancellate ${plural(r.jobs, 'operazione', 'operazioni')}`); await load(); })),
  'project-change': () => ask('Usare un altro progetto?', 'Esci da questo e dimentico indirizzo e chiave su questo dispositivo. I dati nel progetto restano.', 'Cambia progetto', async () => { S.leaving = true; await S.backend.auth.signOut().catch(() => {}); forgetProject(); }, 'primary'),
  password: () => { ui.form = { password: '' }; openSheet({ title: 'Cambia password', body: () => field('Password nuova', 'form.password', { type: 'password', autocomplete: 'new-password', minlength: 8, hint: 'Almeno 8 caratteri.' }), foot: () => button('sheet-yes', '', 'Salva', { kind: 'primary' }),
    yes: async () => { if (ui.form.password.length < 8) { toast('Usa almeno 8 caratteri', 'bad'); return true; } return !await guard('password', async () => { await S.backend.auth.setPassword(ui.form.password); toast('Password cambiata'); return true; }); } }); },
  audit: () => guard('audit', async () => { const { rows } = await S.backend.query({ table: 'audit_log', order: [['at', 'desc']], limit: 100 }); openSheet({ title: 'Accessi e comandi', body: () => (rows.length ? html`<ul class="log">${rows.map((r) => html`<li><i class="dot info"></i><time>${when(r.at, now())}</time><span>${AUDIT[r.action] || r.action}<small>${S.devices.get(r.device_id)?.name || (r.actor === 'user' ? 'dal sito' : 'dal computer')}</small></span></li>`)}</ul>` : html`<p class="muted">Ancora niente.</p>`) }); }),
  'sign-out': () => guard('out', async () => { await push.disable().catch(() => {}); S.leaving = true; await S.backend.auth.signOut(); if (S.backend.kind === 'demo') location.href = location.pathname; }),
  'sign-out-all': () => ask('Uscire ovunque?', 'Telefoni, tablet e browser dovranno accedere di nuovo. I computer con DuoFind restano collegati.', 'Esci ovunque', () => guard('out', () => { S.leaving = true; return S.backend.auth.signOut('global'); })),
  'demo-stop': () => S.backend.demo?.stop(), 'demo-offline': () => S.backend.demo?.offline(),
};
