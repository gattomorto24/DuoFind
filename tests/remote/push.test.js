// Notifiche push: cifratura contro l'esempio della RFC 8291, firma, funzione.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, b64, encrypt, unb64, vapid } from '../../supabase/functions/push/webpush.js';
import { createHandler } from '../../supabase/functions/push/handler.js';

test('push: stesso risultato dell’esempio della RFC 8291', async () => {
  const out = await encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
    { priv: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', pub: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(b64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

const EC = { name: 'ECDSA', namedCurve: 'P-256' };
async function keys() { const p = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']); return { pair: p, publicKey: b64(await crypto.subtle.exportKey('raw', p.publicKey)), privateKey: (await crypto.subtle.exportKey('jwk', p.privateKey)).d, subject: 'mailto:prova@esempio.test' }; }
test('push: firma VAPID valida e per il server giusto', async () => {
  const k = await keys(); const [, t] = (await vapid('https://web.push.apple.com/abc', k)).match(/^vapid t=([^,]+), k=/); const [h, p, s] = t.split('.');
  assert.ok(await crypto.subtle.verify({ ...EC, hash: 'SHA-256' }, k.pair.publicKey, unb64(s), new TextEncoder().encode(`${h}.${p}`)));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
});
test('push: solo i servizi dei browser', () => {
  for (const u of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/x', 'https://wns2-par02p.notify.windows.com/x']) assert.ok(allowed(u), u);
  for (const u of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://push.apple.com.esempio.test/x', 'https://fcm.googleapis.com:8443/x', 'https://esempio.test/fcm.googleapis.com']) assert.ok(!allowed(u), u);
});
test('push: token richiesto, iscrizioni morte tolte, niente dati di altri', async () => {
  const k = await keys(); const token = 'x'.repeat(32); const calls = []; const id = crypto.randomUUID(); const owner = crypto.randomUUID();
  const sub = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']); const p256dh = b64(await crypto.subtle.exportKey('raw', sub.publicKey)); const auth = b64(crypto.getRandomValues(new Uint8Array(16)));
  const fake = async (url, init = {}) => {
    calls.push([init.method || 'GET', url]);
    if (url.includes('/notifications?')) return Response.json([{ id, owner_id: owner, kind: 'intervention', level: 'warning', title: 'Serve un intervento', body: '…' }]);
    if (url.includes('/push_subscriptions?owner_id')) return Response.json(['buona', 'morta'].map((n) => ({ id: n, endpoint: `https://web.push.apple.com/${n}`, p256dh, auth })));
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return new Response(null, { status: url.endsWith('morta') ? 410 : 201 });
  };
  const run = createHandler({ url: 'https://abcd.supabase.co', key: 'sb_secret_prova', token, ...k }, fake);
  const ask = (t) => run(new Request('https://abcd.supabase.co/functions/v1/push', { method: 'POST', headers: { 'x-duofind-token': t }, body: JSON.stringify({ notification_id: id }) }));
  assert.equal((await ask('sbagliato')).status, 401); assert.equal(calls.length, 0);
  assert.deepEqual(await (await ask(token)).json(), { sent: 1, removed: 1, failed: 0 });
  assert.ok(calls.some(([m, u]) => m === 'DELETE' && u.includes('id=eq.morta'))); assert.ok(calls.every(([, u]) => !u.includes('/push_subscriptions?owner_id') || u.includes(owner)));
});
