/**
 * Anke Cloud OS — Network-First Standalone Desktop PWA Service Worker
 *
 * Strictly caches same-origin application shell assets for offline launch
 * using a Network-First strategy for all HTML, JS, and CSS resources so
 * live deployments on ankeapp.in immediately receive fresh UI bundles without
 * mixing stale cached CSS/JS.
 * NEVER intercepts Google OAuth, Google APIs, Google Identity Services,
 * or Google Drive endpoints.
 */

const CACHE_NAME = 'anke-cloud-os-shell-v3';
const SHELL_PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
];

const BYPASS_HOST_PATTERNS = [
  'accounts.google.com',
  'oauth2.googleapis.com',
  'www.googleapis.com',
  'googleapis.com',
  'gstatic.com',
  'googleusercontent.com',
  'google.com',
];

function shouldBypassServiceWorker(url) {
  if (!url || !url.protocol) return true;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Never touch cross-origin Google OAuth / Drive / CDN API traffic
  if (url.origin !== self.location.origin) {
    return true;
  }

  const host = url.hostname.toLowerCase();
  for (const pattern of BYPASS_HOST_PATTERNS) {
    if (host === pattern || host.endsWith('.' + pattern)) {
      return true;
    }
  }

  // Never cache OAuth callback URLs or explicit API routes
  const path = url.pathname.toLowerCase();
  if (path.startsWith('/api/') || path.includes('oauth') || path.includes('auth')) {
    return true;
  }

  return false;
}

function isNetworkFirstAsset(request, url) {
  if (request.mode === 'navigate') return true;
  const dest = (request.destination || '').toLowerCase();
  if (dest === 'document' || dest === 'script' || dest === 'style') return true;

  const path = (url.pathname || '').toLowerCase();
  return (
    path === '/' ||
    path.endsWith('.html') ||
    path.endsWith('.htm') ||
    path.endsWith('.js') ||
    path.endsWith('.mjs') ||
    path.endsWith('.css')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          SHELL_PRECACHE_URLS.map((assetUrl) =>
            cache.add(new Request(assetUrl, { cache: 'reload' }))
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheKeys) =>
        Promise.all(
          cacheKeys
            .filter((key) => key !== CACHE_NAME)
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassServiceWorker(url)) {
    return;
  }

  // Strict Network-First for all HTML navigations, .html, .js, .mjs, and .css files
  // so production deployments always serve matched, up-to-date UI and stylesheets.
  if (isNetworkFirstAsset(request, url)) {
    event.respondWith(
      fetch(request, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return (
              (await caches.match('/index.html')) ||
              (await caches.match('/')) ||
              new Response('Anke Cloud OS is offline.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
              })
            );
          }
          return new Response('', { status: 504, statusText: 'Offline' });
        })
    );
    return;
  }

  // Static non-code assets (icons, manifest, images): network-first with cache fallback
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
        }
        return networkResponse;
      })
      .catch(() => caches.match(request))
  );
});
