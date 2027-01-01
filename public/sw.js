// Service worker: caches the app shell (not financial data) and shows pushes.

const VERSION = 'mb-shell-v27';
const SHELL = [
  '/', '/index.html', '/app.css', '/fonts/manrope-latin.woff2', '/fonts/manrope-latin-ext.woff2', '/fonts/sora-latin.woff2', '/fonts/sora-latin-ext.woff2', '/config.js', '/manifest.webmanifest',
  '/js/app.js', '/js/ui.js', '/js/auth.js', '/js/push.js',
  '/js/core/util.js', '/js/core/fuel.js', '/js/core/model.js', '/js/core/merge.js', '/js/core/money.js', '/js/core/notify.js', '/js/core/merchants.js', '/js/core/sync.js', '/js/core/insights.js', '/js/core/pdf.js', '/js/core/report.js',
  '/js/storage/cache.js', '/js/storage/demo.js', '/js/storage/drive.js', '/js/storage/cloud.js',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/badge-96.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // Google APIs: never cached here
  if (url.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('/index.html')));
    return;
  }
  // Static files: always try the network first so updates show at once;
  // use the saved copy only when offline.
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request)) || Response.error();
    }
  }));
});

self.addEventListener('push', (e) => {
  let p = {};
  try { p = e.data ? e.data.json() : {}; } catch { p = { title: 'Money Buddies', body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    clients.forEach((c) => c.postMessage({ type: 'push', tag: p.tag }));
    await self.registration.showNotification(p.title || 'Money Buddies', {
      body: p.body || '',
      tag: p.tag || undefined,        // same tag = replaces, never duplicates
      renotify: false,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      data: { url: p.url || '/#/notifications' },
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/#/notifications';
  e.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clients) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        c.postMessage({ type: 'open', url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
