// DuoFind Remote · notifiche push (facoltative). Guida: docs/REMOTE_SETUP.md
// @ts-nocheck
import { createHandler } from './handler.js';

const get = (k: string) => Deno.env.get(k) || '';
// Le chiavi segrete le mette Supabase nell'ambiente della funzione: non escono da qui.
const secret = () => { try { const k = JSON.parse(get('SUPABASE_SECRET_KEYS')); if (k.default) return k.default; } catch { /* progetto con le chiavi vecchie */ } return get('SUPABASE_SERVICE_ROLE_KEY'); };

Deno.serve(createHandler({ url: get('SUPABASE_URL'), key: secret(), token: get('PUSH_TOKEN'), publicKey: get('VAPID_PUBLIC_KEY'), privateKey: get('VAPID_PRIVATE_KEY'), subject: get('VAPID_SUBJECT') }));
