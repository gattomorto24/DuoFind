// Prima di entrare: progetto Supabase, accesso, password nuova.
import { html, LOGO, toast } from '../scripts/dom.js';
import { S, changed } from '../scripts/store.js';
import { button, field, ui } from '../scripts/parts.js';
import { checkProject, readable, saveProject } from '../scripts/backend.js';
import { connect, enter, forgetProject } from '../scripts/app.js';

ui.access = { mode: 'in', email: '', password: '', url: '', key: '' };
const F = ui.access;
let busy = false;
const attempt = async (fn) => {
  if (busy) return; busy = true; S.message = ''; changed();
  try { await fn(); } catch (e) { S.message = readable(e).message; } finally { busy = false; changed(); }
};
const submit = (label) => html`<button class="btn primary wide" type="submit" ${busy ? html`disabled` : ''}>${busy ? 'Un momento…' : label}</button>`;
const email = () => field('Email', 'access.email', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' });

export function render() {
  const frame = (title, text, body) => html`<main class="gate-box"><div class="brand big">${LOGO}<span>DuoFind <b>Remote</b></span></div><h1>${title}</h1>${text ? html`<p class="muted">${text}</p>` : ''}
    ${S.message ? html`<p class="note bad" role="alert">${S.message}</p>` : ''}${body}</main>`;
  if (S.phase === 'boot') return html`<p class="boot" role="status">Apro DuoFind Remote…</p>`;
  if (S.phase === 'setup') return frame('Collega il tuo progetto', 'I dati passano solo dal progetto Supabase che crei tu. Trovi indirizzo e chiave in Supabase, pulsante «Connect».', html`<form data-submit="project">
      ${field('Project URL', 'access.url', { placeholder: 'https://abcd.supabase.co', inputmode: 'url', required: true, autocapitalize: 'off' })}
      ${field('Publishable key', 'access.key', { placeholder: 'sb_publishable_…', required: true, autocapitalize: 'off', autocomplete: 'off', hint: 'Mai la chiave segreta o «service_role».' })}${submit('Continua')}</form>
    <p class="center"><a href="?demo">Guarda una demo con dati inventati</a></p>`);
  if (S.phase === 'recovery') return frame('Scegli una password nuova', '', html`<form data-submit="new-password">${field('Password nuova', 'access.password', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true })}${submit('Salva e accedi')}</form>`);
  const project = S.backend?.fixed ? '' : html`<p class="center tiny muted">${S.backend ? new URL(S.backend.project.url).host : ''} ${button('project-forget', '', 'Cambia progetto', { kind: 'link' })}</p>`;
  if (F.mode === 'reset') return frame('Password dimenticata', 'Ti mando un’email con il collegamento per sceglierne una nuova.', html`<form data-submit="reset">${email()}${submit('Manda l’email')}</form><p class="center">${button('mode', '', 'Torna all’accesso', { kind: 'link', data: { mode: 'in' } })}</p>`);
  const up = F.mode === 'up';
  return frame(up ? 'Crea il tuo account' : 'Accedi', up ? 'Serve solo per questo sito: non è la password di eBay o di Vinted.' : '', html`<form data-submit="${up ? 'sign-up' : 'sign-in'}">${email()}
      ${field('Password', 'access.password', { type: 'password', autocomplete: up ? 'new-password' : 'current-password', minlength: up ? 8 : null, required: true, hint: up ? 'Almeno 8 caratteri.' : '' })}${submit(up ? 'Crea account' : 'Accedi')}</form>
    <p class="center">${button('mode', '', up ? 'Ho già un account' : 'Crea un account', { kind: 'link', data: { mode: up ? 'in' : 'up' } })}${up ? '' : button('mode', '', 'Password dimenticata', { kind: 'link', data: { mode: 'reset' } })}</p>${project}`);
}

export const actions = {
  mode: ({ mode }) => { F.mode = mode; S.message = ''; },
  project: () => attempt(async () => { const p = checkProject(F.url, F.key); await connect(p); saveProject(p); if (S.phase === 'setup') { S.phase = 'login'; changed(); } }),
  'project-forget': () => forgetProject(),
  'sign-in': () => attempt(async () => { const user = await S.backend.auth.signIn(F.email.trim(), F.password); F.password = ''; await enter(user); }),
  'sign-up': () => attempt(async () => { const user = await S.backend.auth.signUp(F.email.trim(), F.password); F.password = ''; if (user) await enter(user); else { F.mode = 'in'; S.message = 'Controlla la posta: apri il collegamento nell’email, poi accedi.'; } }),
  reset: () => attempt(async () => { await S.backend.auth.reset(F.email.trim()); F.mode = 'in'; S.message = 'Se l’indirizzo ha un account, l’email è in arrivo.'; }),
  'new-password': () => attempt(async () => { await S.backend.auth.setPassword(F.password); F.password = ''; toast('Password salvata'); history.replaceState(null, '', location.pathname); const u = S.user; S.user = null; await enter(u); }),
};
