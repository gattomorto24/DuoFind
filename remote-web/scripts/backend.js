/*
  Da dove arrivano i dati. Due realizzazioni con le stesse funzioni:
  questa (Supabase, dati veri) e demo.js (dati inventati, solo con ?demo).
  Le pagine non sanno quale stanno usando.
*/
const LOCAL = /^(localhost|127\.0\.0\.1)$/;

/** Indirizzo e chiave pubblica: una chiave segreta qui dentro è un errore, non un'opzione. */
export function checkProject(url, key) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { throw new Error('Scrivi il Project URL di Supabase, per esempio https://abcd.supabase.co'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.test(u.hostname))) throw new Error('Il Project URL deve iniziare con https://');
  const k = String(key || '').trim();
  if (/^sb_secret_/.test(k)) throw new Error('Questa è una chiave segreta: non metterla qui. Usa la «Publishable key».');
  if (/^sb_publishable_[\w-]{10,}$/.test(k)) return { url: u.origin, key: k };
  let role = '';
  try { role = JSON.parse(atob(k.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).role; } catch { /* non è una chiave */ }
  if (role === 'service_role') throw new Error('Questa è la chiave «service_role»: non metterla qui. Usa la «Publishable key».');
  if (role !== 'anon') throw new Error('Chiave non riconosciuta: copia la «Publishable key», inizia con sb_publishable_');
  return { url: u.origin, key: k };
}

const SAVED = 'duofind-remote-progetto';
export function savedProject() {
  const c = window.DUOFIND_REMOTE || {};
  if (c.supabaseUrl || c.supabaseKey) return { ...checkProject(c.supabaseUrl, c.supabaseKey), fixed: true };
  try { const s = JSON.parse(localStorage.getItem(SAVED)); return s ? checkProject(s.url, s.key) : null; } catch { return null; }
}
export const saveProject = (p) => (p ? localStorage.setItem(SAVED, JSON.stringify({ url: p.url, key: p.key })) : localStorage.removeItem(SAVED));

/** Un errore che si può mostrare. `network`: il server non ha risposto. */
export class BackendError extends Error { constructor(message, network = false) { super(message); this.network = network; } }
const AUTH = [[/invalid login credentials/i, 'Email o password non corrette.'], [/email not confirmed/i, 'Conferma prima l’indirizzo: ti è arrivata un’email.'], [/already registered/i, 'C’è già un account con questa email: accedi.'],
  [/signups? not allowed|signup.*disabled/i, 'Le nuove iscrizioni sono chiuse su questo progetto.'], [/password should|weak password/i, 'Password troppo debole: usa almeno 8 caratteri, con lettere e numeri.'], [/rate limit|too many/i, 'Troppi tentativi: aspetta qualche minuto.'],
  [/should be different|same.*password/i, 'La password nuova deve essere diversa da quella di prima.'], [/jwt expired|refresh token/i, 'Accesso scaduto: entra di nuovo.']];
export function readable(e) {
  const m = String(e?.message || e || '');
  if (/failed to fetch|networkerror|load failed|fetch failed|timeout|aborted/i.test(m)) return new BackendError('Supabase non raggiungibile: controlla la connessione.', true);
  if (/could not find the (function|table)|relation .* does not exist|schema cache/i.test(m)) return new BackendError('Nel progetto mancano le tabelle di DuoFind: esegui le migrazioni SQL.');
  return new BackendError(AUTH.find(([re]) => re.test(m))?.[1] || m || 'Qualcosa non ha funzionato');
}

const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error(`Non trovo ${src}`)); document.head.append(s); });
const LIVE = ['devices', 'sessions', 'jobs', 'job_items', 'commands', 'events', 'notifications', 'artifacts'];

export async function supabaseBackend({ url, key }) {
  if (!window.supabase) await script('assets/vendor/supabase.js');
  const sb = window.supabase.createClient(url, key, { auth: { storageKey: 'duofind-remote-accesso', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }, realtime: { params: { eventsPerSecond: 10 } } });
  // Accesso non più valido (scaduto, chiuso da un altro dispositivo, account tolto): si prova a rinnovarlo una volta, altrimenti si torna alla porta.
  let renewing = null;
  const renew = () => { renewing ||= (async () => { const { error } = await sb.auth.refreshSession(); if (error && !readable(error).network) await sb.auth.signOut({ scope: 'local' }); return !error; })().catch(() => false).finally(() => { renewing = null; }); return renewing; };
  const ok = async (p) => {
    let r;
    try { r = await p; if (r.error && r.status === 401 && await renew()) r = await p; } catch (e) { throw readable(e); }
    if (r.error) throw readable(r.status === 401 ? 'jwt expired' : r.error);
    return r;
  };
  const here = () => location.origin + location.pathname;
  const user = (s) => (s?.user ? { id: s.user.id, email: s.user.email } : null);
  return {
    kind: 'supabase', project: { url, key },
    auth: {
      user: async () => user((await ok(sb.auth.getSession())).data.session),
      onChange: (cb) => sb.auth.onAuthStateChange((event, session) => setTimeout(() => cb(event, user(session)), 0)),
      signIn: async (email, password) => user((await ok(sb.auth.signInWithPassword({ email, password }))).data.session),
      signUp: async (email, password) => user((await ok(sb.auth.signUp({ email, password, options: { emailRedirectTo: here() } }))).data.session),
      reset: (email) => ok(sb.auth.resetPasswordForEmail(email, { redirectTo: here() })),
      setPassword: (password) => ok(sb.auth.updateUser({ password })),
      signOut: (scope = 'local') => ok(sb.auth.signOut({ scope })),
    },
    /** Legge righe proprie: le altre non arrivano, lo decide il database (RLS). */
    async query({ table, columns = '*', eq = {}, neq = {}, in: any = {}, gte = {}, lte = {}, like = {}, is = {}, order = [], limit = 100, offset = 0, count = false }) {
      let q = sb.from(table).select(columns, count ? { count: 'exact' } : undefined);
      for (const [k, v] of Object.entries(eq)) q = q.eq(k, v);
      for (const [k, v] of Object.entries(neq)) q = q.neq(k, v);
      for (const [k, v] of Object.entries(any)) q = q.in(k, v);
      for (const [k, v] of Object.entries(gte)) q = q.gte(k, v);
      for (const [k, v] of Object.entries(lte)) q = q.lte(k, v);
      for (const [k, v] of Object.entries(is)) q = q.is(k, v);
      for (const [k, words] of Object.entries(like)) for (const w of words) q = q.ilike(k, `%${w.replace(/[\\%_]/g, '\\$&')}%`);
      for (const [k, dir] of order) q = q.order(k, { ascending: dir !== 'desc' });
      const r = await ok(q.range(offset, offset + limit - 1));
      return { rows: r.data, count: r.count ?? null };
    },
    rpc: async (name, args = {}) => (await ok(sb.rpc(name, args))).data,
    /** Novità in tempo reale. @returns funzione per smettere */
    subscribe(owner, onRow, onStatus) {
      let channel = sb.channel(`duofind-${owner}`);
      for (const table of LIVE) channel = channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `owner_id=eq.${owner}` }, (p) => onRow(table, p.eventType, p.eventType === 'DELETE' ? p.old : p.new));
      channel.subscribe((s) => onStatus(s === 'SUBSCRIBED'));
      return () => sb.removeChannel(channel);
    },
    screenshot: async (path) => (await ok(sb.storage.from('duofind-schermate').createSignedUrl(path, 120))).data.signedUrl,
    removeFiles: (paths) => ok(sb.storage.from('duofind-schermate').remove(paths)),
  };
}
