const CACHE_VERSION = 'shiftmatch-v2.2.0';
const APP_SHELL_CACHE = `${CACHE_VERSION}-shell`;
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/manifest.json?v=2',
  '/offline.html',
  '/icons/icon-192.png?v=2',
  '/icons/icon-512.png?v=2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP_SHELL_CACHE).then((cache) => cache.addAll(APP_SHELL_URLS)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key.startsWith('shiftmatch-') && key !== APP_SHELL_CACHE).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' || url.pathname === '/manifest.json' || url.pathname === '/sw.js') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (request.mode === 'navigate') {
            const clone = response.clone();
            caches.open(APP_SHELL_CACHE).then((cache) => cache.put('/index.html', clone));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || caches.match('/index.html') || caches.match('/offline.html')))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(APP_SHELL_CACHE).then((cache) => cache.put(request, clone));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener('push', (event) => {
  let payload = {
    title: 'ShiftMatch',
    body: 'You have a new update.',
    url: '/notifications',
    tag: 'shiftmatch-update',
    kind: 'update',
  };
  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch {
      payload.body = event.data.text();
    }
  }

  const isCall = payload.kind === 'incoming_call';
  const options = {
    body: payload.body,
    icon: '/icons/icon-192.png?v=2',
    badge: '/icons/icon-192.png?v=2',
    tag: payload.tag || 'shiftmatch-update',
    renotify: true,
    // Keep alerts visible and request an audible/vibrating presentation.
    // Android heads-up banners are ultimately controlled by the browser/app notification channel.
    requireInteraction: true,
    silent: false,
    timestamp: Date.now(),
    vibrate: isCall ? [500, 200, 500, 200, 500] : [250, 120, 250, 120, 250],
    data: {
      url: payload.url || '/notifications',
      kind: payload.kind || 'update',
      callId: payload.callId || null,
    },
  };
  if (isCall) options.actions = [{ action: 'open-call', title: 'Open call' }];

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const targetUrl = data.url || '/notifications';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(targetUrl) : undefined;
    })
  );
});
