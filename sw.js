const APP_CACHE = 'bump-radar-app-v1';
const TILE_CACHE = 'bump-radar-tiles-v1';
const MAX_TILES = 350;

const APP_SHELL = ['./', './index.html'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key !== APP_CACHE && key !== TILE_CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map(key => cache.delete(key)));
}

function isTileUrl(url) {
  return (
    url.hostname === 'mt1.google.com' ||
    url.hostname === 'mt0.google.com' ||
    url.hostname === 'mt2.google.com' ||
    url.hostname === 'mt3.google.com' ||
    url.hostname === 'tile.openstreetmap.org'
  );
}

function isStaticAsset(url) {
  return (
    url.origin === self.location.origin ||
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'cdn.tailwindcss.com' ||
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never cache live search/routing APIs
  if (url.hostname === 'nominatim.openstreetmap.org' || url.hostname === 'router.project-osrm.org') {
    return;
  }

  // App navigation: network-first, fall back to cached shell offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(response => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(APP_CACHE).then(cache => cache.put('./index.html', copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => caches.match('./index.html').then(res => res || caches.match('./')))
    );
    return;
  }

  // Map tiles: cache-first with bounded LRU-ish trimming
  if (isTileUrl(url)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async cache => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const response = await fetch(request);
          if (response && (response.ok || response.type === 'opaque')) {
            cache.put(request, response.clone()).then(() => trimCache(TILE_CACHE, MAX_TILES)).catch(() => {});
          }
          return response;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // App shell & CDN libraries/fonts: cache-first, update cache on miss
  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
          if (response && (response.ok || response.type === 'opaque')) {
            const copy = response.clone();
            caches.open(APP_CACHE).then(cache => cache.put(request, copy)).catch(() => {});
          }
          return response;
        });
      })
    );
  }
});
