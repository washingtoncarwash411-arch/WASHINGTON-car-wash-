/* WASHINGTON CAR WASH — Safe iOS & Android PWA Service Worker
 * - Safe offline caching for app shell, icons, manifest & static CDN assets
 * - Strictly bypasses Google Apps Script (Code.gs) & Drive API calls so live sync is never cached or delayed
 * - Supports in-app update banner (SKIP_WAITING) and daily unpaid reminder notification clicks
 */

const CACHE_NAME = 'wcw-pwa-shell-v32-ios-2';
const RUNTIME_CACHE = 'wcw-pwa-runtime-v32-ios-2';

const PRECACHE_URLS = [
  './',
  './Index1.html',
  './manifest.json',
  './logo.png'
];

const SAFE_CDN_HOSTS = new Set([
  'cdn.tailwindcss.com',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

function isBypassHost(hostname) {
  return (
    hostname === 'script.google.com' ||
    hostname.endsWith('.script.google.com') ||
    hostname === 'script.googleusercontent.com' ||
    hostname.endsWith('.googleusercontent.com') ||
    hostname === 'drive.google.com' ||
    hostname === 'www.googleapis.com'
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.allSettled(
      PRECACHE_URLS.map((url) =>
        cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
      )
    );
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME && key !== RUNTIME_CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // NEVER intercept or cache Google Apps Script / Drive backend endpoints
  if (isBypassHost(url.hostname)) return;

  const isSameOrigin = url.origin === self.location.origin;
  const isNavigation =
    req.mode === 'navigate' ||
    (req.destination === 'document') ||
    ((req.headers.get('accept') || '').includes('text/html') && isSameOrigin);

  // 1. HTML Navigation: Network-first with safe offline fallback to cached Index1.html
  if (isNavigation) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const netRes = await fetch(req);
        if (netRes && netRes.ok) {
          cache.put(req, netRes.clone()).catch(() => {});
        }
        return netRes;
      } catch (_) {
        return (
          (await cache.match(req)) ||
          (await cache.match('./Index1.html')) ||
          (await cache.match('./')) ||
          new Response('Offline — please reconnect to load WASHINGTON CAR WASH.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          })
        );
      }
    })());
    return;
  }

  // 2. Same-origin static files & whitelisted CDN libraries: Stale-while-revalidate
  if (isSameOrigin || SAFE_CDN_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const targetCacheName = isSameOrigin ? CACHE_NAME : RUNTIME_CACHE;
      const cache = await caches.open(targetCacheName);
      const cached = await cache.match(req);

      const networkPromise = fetch(req)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone()).catch(() => {});
          }
          return res;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const fresh = await networkPromise;
      if (fresh) return fresh;
      return new Response('', { status: 504, statusText: 'Offline' });
    })());
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });
    for (const client of windowClients) {
      if ('focus' in client) {
        await client.focus();
        client.postMessage({ type: 'WCW_OPEN_UNPAID' });
        return;
      }
    }
    if (self.clients.openWindow) {
      const opened = await self.clients.openWindow('./Index1.html');
      if (opened) {
        setTimeout(() => {
          try { opened.postMessage({ type: 'WCW_OPEN_UNPAID' }); } catch (_) {}
        }, 800);
      }
    }
  })());
});