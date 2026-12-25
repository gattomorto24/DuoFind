// Il solo punto che parla con Supabase. Richieste https in uscita con la
// chiave pubblica del progetto; l'identità è il segreto di questo computer,
// che viaggia nel corpo della richiesta e sul database esiste solo come impronta.

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/** Indirizzo e chiave del progetto. Lancia un errore leggibile se non vanno bene. */
export function checkProject(url, key) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { throw new Error('Scrivi il Project URL di Supabase (per esempio https://abcd.supabase.co).'); }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.test(u.hostname))) throw new Error('Il Project URL deve iniziare con https://');
  const k = String(key || '').trim();
  if (/^sb_secret_/.test(k)) throw new Error('Questa è una chiave segreta: non va mai messa qui. Usa la «Publishable key».');
  if (/^sb_publishable_[\w-]{10,}$/.test(k)) return { url: u.origin, key: k };
  const role = jwtRole(k);
  if (role === 'service_role') throw new Error('Questa è la chiave «service_role»: non va mai messa qui. Usa la «Publishable key» o la chiave «anon».');
  if (role !== 'anon') throw new Error('Chiave non riconosciuta: copia la «Publishable key» (inizia con sb_publishable_) dalle impostazioni di Supabase.');
  return { url: u.origin, key: k };
}

function jwtRole(token) {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part)).role || '';
  } catch { return ''; }
}

export class RemoteError extends Error {
  constructor(message, { network = false, status = 0 } = {}) { super(message); this.network = network; this.status = status; }
}

export function createClient({ url, key, fetch: doFetch = globalThis.fetch.bind(globalThis), timeoutMs = 20000 }) {
  // Le chiavi nuove non sono un JWT: vanno solo in «apikey».
  const headers = { apikey: key, ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }) };

  async function call(path, init) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await doFetch(url + path, { ...init, headers: { ...headers, ...init.headers }, signal: ctrl.signal, credentials: 'omit', cache: 'no-store' });
      const text = await res.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { /* non è JSON */ }
      if (res.ok) return body;
      // 5xx, 429 e progetto in pausa: si riprova più tardi come se mancasse la rete.
      throw new RemoteError(body?.message || `Supabase ha risposto ${res.status}`, { status: res.status, network: res.status >= 500 || res.status === 429 || res.status === 408 });
    } catch (e) {
      if (e instanceof RemoteError) throw e;
      throw new RemoteError(e?.name === 'AbortError' ? 'Supabase non ha risposto in tempo' : 'Supabase non raggiungibile', { network: true });
    } finally { clearTimeout(timer); }
  }

  return {
    rpc: (name, args) => call(`/rest/v1/rpc/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) }),
    upload: (bucket, path, blob) => call(`/storage/v1/object/${bucket}/${path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: blob }),
  };
}

/*
  Il «campanello»: un collegamento Realtime su un canale dal nome casuale.
  Arriva solo un messaggio vuoto che vuol dire «c'è qualcosa da ritirare». Un
  segnale ogni 20 secondi tiene sveglio il service worker (Chrome 116 o più).
  Se cade, i comandi arrivano comunque col battito.
*/
export function createDoorbell({ url, key, topic, onRing, onState = () => {}, WebSocket: WS = globalThis.WebSocket, pingMs = 20000 }) {
  let ws = null; let timer = null; let retry = null; let closed = false; let ref = 0; let fails = 0; let alive = true;
  const send = (event, t, payload) => ws?.readyState === 1 && ws.send(JSON.stringify({ topic: t, event, payload, ref: String(++ref), join_ref: '1' }));
  function open() {
    if (closed) return;
    try { ws = new WS(`${url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`); } catch { return again(); }
    const mine = ws;
    mine.onopen = () => {
      alive = true;
      send('phx_join', `realtime:${topic}`, { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: false } });
      timer = setInterval(() => {
        if (!alive) { mine.close(); return; }
        alive = false;
        send('heartbeat', 'phoenix', {});
      }, pingMs);
    };
    mine.onmessage = (e) => {
      alive = true;
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.event === 'phx_reply' && m.topic === `realtime:${topic}`) {
        if (m.payload?.status === 'ok') { fails = 0; onState(true); } else mine.close();
      } else if (m.event === 'broadcast' && m.payload?.event === 'wake') onRing();
      else if (m.event === 'phx_error' || m.event === 'phx_close') mine.close();
    };
    mine.onclose = () => { if (mine === ws) { clearInterval(timer); onState(false); again(); } };
    mine.onerror = () => { try { mine.close(); } catch { /* già chiuso */ } };
  }
  function again() {
    if (closed) return;
    clearTimeout(retry);
    retry = setTimeout(open, Math.min(300000, 3000 * 2 ** Math.min(7, fails++)) * (0.7 + Math.random() * 0.6));
  }
  open();
  return { close() { closed = true; clearInterval(timer); clearTimeout(retry); try { ws?.close(); } catch { /* già chiuso */ } } };
}
