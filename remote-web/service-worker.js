/*
  Tiene in memoria SOLO i file del sito (pagine, stile, icone), mai i dati:
  quello che arriva da Supabase non passa di qui. Senza rete il sito si apre e
  dice che i dati non sono aggiornati.
  Cambia VERSION quando pubblichi una versione nuova: chi ha il sito aperto
  vede l'invito ad aggiornare.
*/
const VERSION = '1';
const CACHE = `duofind-remote-${VERSION}`;
const FILES = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'styles/app.css', 'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/icon-maskable-512.png', 'assets/vendor/supabase.js',
  ...['theme', 'app', 'dom', 'format', 'backend', 'store', 'parts', 'push'].map((n) => `scripts/${n}.js`),
  ...['access', 'home', 'live', 'queue', 'create', 'listings', 'devices', 'activity', 'fix', 'settings', 'job'].map((n) => `pages/${n}.js`)];
const urls = new Set(FILES.map((f) => new URL(f, self.registration.scope).href));

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('duofind-remote-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url); url.search = ''; url.hash = '';
  if (e.request.method !== 'GET' || !urls.has(url.href)) return; // tutto il resto va dritto in rete
  // Prima la rete, così il sito è sempre l'ultimo pubblicato; se tarda o manca, la copia.
  e.respondWith((async () => {
    const saved = await caches.match(url.href, { cacheName: CACHE });
    const net = fetch(e.request).then(async (res) => { if (res.ok && !res.redirected) await (await caches.open(CACHE)).put(url.href, res.clone()); return res; });
    if (!saved) return net;
    net.catch(() => {});
    return Promise.race([net, new Promise((_, no) => { setTimeout(() => no(new Error('lento')), 3000); })]).catch(() => saved);
  })());
});

// Notifiche push (facoltative): il testo lo prepara la funzione «push».
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* messaggio vuoto */ }
  e.waitUntil(self.registration.showNotification(String(d.title || 'DuoFind Remote').slice(0, 160), { body: String(d.body || '').slice(0, 500), tag: d.tag || undefined, icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', data: { page: /^#\/[a-z]+(\/[\w-]+)?$/.test(d.page) ? d.page : '#/home' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.page || '#/home', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async (list) => { if (list[0]) { await list[0].navigate(url).catch(() => {}); return list[0].focus(); } return self.clients.openWindow(url); }));
});
