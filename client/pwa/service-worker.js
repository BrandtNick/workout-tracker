/* Filled by scripts/build-pwa.mjs after the Vite build. */
const CACHE_NAME = /* CACHE_NAME */ '';
const PRECACHE_URLS = /* PRECACHE_URLS */ [];
const PREFIX = 'workout-tracker-static-';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(PRECACHE_URLS)));
  // Updates wait until the user chooses to apply them.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    // Retain the previous release for lazy chunks in other open tabs.
    const releases = (await caches.keys()).filter(name => name.startsWith(PREFIX) && name !== CACHE_NAME);
    await Promise.all(releases.slice(0, -1).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'ACTIVATE_UPDATE') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  // Account data and writes always go to the server. Never cache or queue them.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname === '/api' || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match('/offline.html') || Response.error();
    }));
    return;
  }
  // Only emitted public files and previous builds' chunks are eligible.
  if (!PRECACHE_URLS.includes(url.pathname) && !url.pathname.startsWith('/assets/')) return;
  event.respondWith((async () => {
    const current = await caches.open(CACHE_NAME);
    const cached = await current.match(url.pathname);
    if (cached) return cached;
    const releases = (await caches.keys()).filter(name => name.startsWith(PREFIX) && name !== CACHE_NAME);
    for (const name of releases.reverse()) {
      const previous = await (await caches.open(name)).match(url.pathname);
      if (previous) return previous;
    }
    return fetch(request);
  })());
});
