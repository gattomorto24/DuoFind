// Crea le chiavi per le notifiche push:  node supabase/functions/push/chiavi.mjs
// La chiave pubblica va in remote-web/config.js; il resto solo nei segreti della funzione.
import { b64 } from './webpush.js';
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
console.log(`VAPID_PUBLIC_KEY=${b64(await crypto.subtle.exportKey('raw', pair.publicKey))}`);
console.log(`VAPID_PRIVATE_KEY=${(await crypto.subtle.exportKey('jwk', pair.privateKey)).d}`);
console.log(`PUSH_TOKEN=${b64(crypto.getRandomValues(new Uint8Array(32)))}`);
