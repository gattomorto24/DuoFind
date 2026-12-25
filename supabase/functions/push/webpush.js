// Web Push senza librerie: cifratura del messaggio (RFC 8291, aes128gcm) e firma
// VAPID (RFC 8292) con Web Crypto. Gira uguale in Deno e in Node, dove si prova.
const enc = new TextEncoder();
export const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const hkdf = async (salt, key, info, length) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']), length * 8));
const EC = { name: 'ECDH', namedCurve: 'P-256' };
/** Chiave privata (32 byte) e pubblica (65 byte) in base64url → JWK. */
export const jwk = (priv, pub) => { const p = unb64(pub); return { kty: 'EC', crv: 'P-256', d: priv, x: b64(p.slice(1, 33)), y: b64(p.slice(33, 65)), ext: true }; };

/** `fixed` serve solo alla prova con l'esempio della specifica. */
export async function encrypt(text, { p256dh, auth }, fixed = null) {
  const pair = fixed ? null : await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const priv = fixed ? await crypto.subtle.importKey('jwk', jwk(fixed.priv, fixed.pub), EC, false, ['deriveBits']) : pair.privateKey;
  const mine = fixed ? unb64(fixed.pub) : new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const theirs = unb64(p256dh); const salt = fixed ? unb64(fixed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, EC, false, []) }, priv, 256));
  const ikm = await hkdf(unb64(auth), shared, join(enc.encode('WebPush: info\0'), theirs, mine), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}

export async function vapid(endpoint, { publicKey, privateKey, subject }, now = Date.now()) {
  const part = (o) => b64(enc.encode(JSON.stringify(o)));
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', jwk(privateKey, publicKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head)))}, k=${publicKey}`;
}

// Solo i servizi push dei browser: gli indirizzi li scrive chi usa il sito e la
// funzione non deve poter essere usata per chiamare altro.
const SERVICES = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)$/;
export const allowed = (endpoint) => { try { const u = new URL(endpoint); return u.protocol === 'https:' && !u.port && SERVICES.test(u.hostname); } catch { return false; } };

export async function sendPush(sub, message, keys, fetcher = fetch) {
  return fetcher(sub.endpoint, { method: 'POST', redirect: 'manual', headers: { TTL: '3600', Urgency: message.urgent ? 'high' : 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await vapid(sub.endpoint, keys) }, body: await encrypt(JSON.stringify(message), sub) });
}
