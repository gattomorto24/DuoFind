// Notifiche push: preparate, attive solo con chiave VAPID e funzione «push» nel progetto.
import { S } from './store.js';
const key = () => window.DUOFIND_REMOTE?.vapidPublicKey || '';
const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export async function status() {
  if (S.backend?.kind === 'demo') return { state: 'demo' };
  if (!key()) return { state: 'unset' };
  if (!able()) return { state: 'unsupported' };
  if (Notification.permission === 'denied') return { state: 'denied' };
  const reg = await navigator.serviceWorker.getRegistration();
  return { state: await reg?.pushManager.getSubscription() ? 'on' : 'off' };
}
/** Va chiamata da un tocco: il permesso si può chiedere solo così. */
export async function enable() {
  if (await Notification.requestPermission() !== 'granted') return status();
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key()) });
  const { endpoint, keys } = sub.toJSON();
  try { await S.backend.rpc('save_push_subscription', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_label: /iPhone|iPad|Android/.exec(navigator.userAgent)?.[0] || 'Computer' }); } catch (e) { await sub.unsubscribe(); throw e; }
  return status();
}
export async function disable() {
  const sub = able() ? await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() : null;
  if (sub) { await S.backend.rpc('delete_push_subscription', { p_endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
  return status();
}
