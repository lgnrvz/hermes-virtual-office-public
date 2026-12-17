/* Hermes Pixel Office service worker
 * - Precaches the app shell, manifest, icons and the hashed Vite bundle.
 * - Network-first for navigations (falls back to cached index.html offline).
 * - Cache-first for hashed /assets/* (immutable build artifacts).
 * - Stale-while-revalidate for manifest/icons.
 * - /api/* and /ws are NEVER intercepted or cached.
 */
const VERSION = 'v1';
const CACHE_PREFIX = 'hermes-office-';
const CACHE = `${CACHE_PREFIX}shell-${VERSION}`;
const OFFLINE_URL = '/index.html';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
  '/icons/favicon-48.png',
];

async function precache() {
  const cache = await caches.open(CACHE);
  await Promise.all(
    PRECACHE_URLS.map(async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (res.ok) await cache.put(url, res);
      } catch (err) {
        // A single missing asset must not abort the whole install.
        console.warn('[sw] precache failed for', url, err);
      }
    })
  );

  // Discover the current hashed Vite bundle from index.html and precache it,
  // so the first offline launch has the JS/CSS it needs even if the page
  // hasn't loaded them yet.
  try {
    const indexRes = await cache.match('/index.html');
    const html = indexRes ? await indexRes.text() : '';
    const assets = new Set();
    const re = /(?:src|href)="(\/assets\/[^"?#]+)"/g;
    let match;
    while ((match = re.exec(html))) assets.add(match[1]);
    await Promise.all(
      Array.from(assets).map(async (url) => {
        try {
          const res = await fetch(new Request(url, { cache: 'reload' }));
          if (res.ok) await cache.put(url, res);
        } catch (err) {
          console.warn('[sw] asset precache failed for', url, err);
        }
      })
    );
  } catch (err) {
    console.warn('[sw] failed to scan index.html for assets', err);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

function isBypassed(url) {
  return (
    url.pathname.startsWith('/api/') ||
    url.pathname === '/api' ||
    url.pathname.startsWith('/ws') ||
    url.pathname === '/sw.js'
  );
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(CACHE);
      // Keep both the request URL and the canonical shell path fresh.
      cache.put('/index.html', response.clone());
      cache.put('/', response.clone());
    }
    return response;
  } catch (err) {
    const cache = await caches.open(CACHE);
    const cached =
      (await cache.match(OFFLINE_URL)) ||
      (await cache.match('/')) ||
      (await caches.match(OFFLINE_URL));
    if (cached) return cached;
    return new Response(
      '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hermes Pixel Office</title></head><body style="background:#1f1916;color:#f3e9dc;font-family:sans-serif;padding:24px">Hermes Pixel Office is offline. Reconnect to the server and reload.</body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

async function handleStaleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response && response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => undefined);
  return cached || (await network) || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (err) {
    return;
  }
  // Only handle same-origin requests. Cross-origin (fonts, etc.) and all
  // WebSocket/task/API traffic pass straight through to the network.
  if (url.origin !== self.location.origin) return;
  if (isBypassed(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(handleAsset(request));
    return;
  }

  if (
    url.pathname === '/manifest.webmanifest' ||
    url.pathname.startsWith('/icons/')
  ) {
    event.respondWith(handleStaleWhileRevalidate(request));
    return;
  }

  // Everything else same-origin: prefer cache, fall back to network.
  event.respondWith(
    handleAsset(request).catch(() => handleStaleWhileRevalidate(request))
  );
});
