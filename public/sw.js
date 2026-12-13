/**
 * Anke Cloud OS — Self-Cleaning Cache-Busting Service Worker (v4)
 *
 * Automatically clears all old Cache Storage entries and unregisters stale
 * Service Worker registrations when browsers fetch `/sw.js` on ankeapp.in,
 * guaranteeing zero stale CSS/JS mixing across production deployments.
 * NEVER intercepts Google OAuth, Google APIs, Google Identity Services,
 * or Google Drive endpoints.
 */

const CACHE_NAME = 'anke-cloud-os-shell-v4-cleanup';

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
  if (url.origin !== self.location.origin) return true;

  const host = url.hostname.toLowerCase();
  for (const pattern of BYPASS_HOST_PATTERNS) {
    if (host === pattern || host.endsWith('.' + pattern)) {
      return true;
    }
  }

  const path = url.pathname.toLowerCase();
  if (path.startsWith('/api/') || path.includes('oauth') || path.includes('auth')) {
    return true;
  }

  return false;
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheKeys) => Promise.all(cacheKeys.map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
      .then(() => self.registration.unregister())
      .catch(() => undefined)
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

  // Strict network pass-through (zero stale cache serving)
  event.respondWith(fetch(request));
});
