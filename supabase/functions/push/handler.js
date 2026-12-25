// Una notifica nuova nel database → un avviso sui telefoni di quell'utente.
import { allowed, sendPush } from './webpush.js';

const same = async (a, b) => { const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)))); const [x, y] = await Promise.all([h(a), h(b)]); return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0; };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const page = (n) => (n.kind === 'intervention' ? '#/fix' : n.job_id ? `#/job/${n.job_id}` : n.device_id ? '#/devices' : '#/home');

/** @param env {url, key, token, publicKey, privateKey, subject} */
export function createHandler(env, fetcher = fetch) {
  const headers = { apikey: env.key, 'Content-Type': 'application/json', ...(String(env.key).startsWith('eyJ') ? { Authorization: `Bearer ${env.key}` } : {}) };
  const rest = async (path, init) => { const r = await fetcher(`${env.url}/rest/v1/${path}`, { headers, ...init }); if (!r.ok) throw new Error(`Database: ${r.status}`); return r.status === 204 ? null : r.json(); };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (req) => {
    if (req.method !== 'POST') return reply(405, { error: 'metodo' });
    // La chiama solo il database, con il token scelto in private.configure_push.
    if (!env.token || env.token.length < 24 || !await same(req.headers.get('x-duofind-token') || '', env.token)) return reply(401, { error: 'non autorizzato' });
    if (!env.publicKey || !env.privateKey || !env.subject) return reply(500, { error: 'mancano le chiavi VAPID' });
    const id = (await req.json().catch(() => ({}))).notification_id;
    if (!UUID.test(String(id))) return reply(400, { error: 'notifica' });
    const [n] = await rest(`notifications?id=eq.${id}&select=id,owner_id,kind,level,title,body,job_id,device_id`);
    if (!n) return reply(404, { error: 'notifica' });
    const subs = await rest(`push_subscriptions?owner_id=eq.${n.owner_id}&select=id,endpoint,p256dh,auth`);
    const message = { title: n.title, body: n.body, tag: `${n.kind}-${n.job_id || n.device_id || ''}`, page: page(n), urgent: ['warning', 'error'].includes(n.level) };
    let sent = 0; let removed = 0; let failed = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        const res = allowed(s.endpoint) ? await sendPush(s, message, env, fetcher) : { status: 410 };
        if (res.status === 404 || res.status === 410) { await rest(`push_subscriptions?id=eq.${s.id}`, { method: 'DELETE' }); removed++; } else if (res.status >= 200 && res.status < 300) sent++; else failed++;
      } catch { failed++; }
    }));
    return reply(200, { sent, removed, failed });
  };
}
