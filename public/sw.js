// Anke Cloud OS — Standalone Desktop Shell Service Worker
// Caches static shell assets offline while strictly bypassing Google OAuth & Google Drive API traffic.

const CACHE_NAME = 'anke-cloud-os-shell-v2';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/apple-touch-icon.png',
];

/**
 * Returns true if the request targets Google OAuth, Google Identity Services,
 * Google Drive API, or any dynamic backend API that must NEVER be intercepted or cached.
 */
function shouldBypassServiceWorker(url) {
  const host = (url.hostname || '').toLowerCase();
  const path = url.pathname || '';

  // Never interfere with Google OAuth or Google Drive API requests
  if (
    host === 'accounts.google.com' ||
    host.endsWith('.accounts.google.com') ||
    host === 'googleapis.com' ||
    host.endsWith('.googleapis.com') ||
    host === 'oauth2.googleapis.com' ||
    host === 'content.googleapis.com' ||
    host === 'play.google.com' ||
    (host.endsWith('.gstatic.com') && path.includes('/gsi'))
  ) {
    return true;
  }

  // Never cache dynamic API routes or HMR/dev WebSocket endpoints
  if (
    path.startsWith('/api/') ||
    path.startsWith('/@vite') ||
    path.startsWith('/@fs')
  ) {
    return true;
  }

  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(PRECACHE_ASSETS).catch((err) => {
          console.warn('[Anke Cloud OS SW] Pre-cache partial warning:', err);
        })
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key !== CACHE_NAME) {
              return caches.delete(key);
            }
            return Promise.resolve(false);
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (!url.protocol.startsWith('http')) return;
  if (shouldBypassServiceWorker(url)) return;

  // App shell HTML navigations: Network-First with offline fallback to cached shell
  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match('/index.html').then((fallback) => fallback || caches.match('/'))
        )
    );
    return;
  }

  // Same-origin static shell assets (JS, CSS, SVG, PNG, Manifest): Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const fetchPromise = fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
  }
});
