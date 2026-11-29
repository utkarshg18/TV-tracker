/* ============================================================
   sw.js – Service Worker
   Caches the app shell for offline use.
   Network-only for TMDB API calls; stale-while-revalidate for
   shell assets (serve cached copy instantly, refresh it in the
   background so the next load gets the new version).
   ============================================================ */

const CACHE = 'tvtracker-v5';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/tmdb.js',
  './js/progress.js',
  './js/library.js',
  './js/sync.js',
  './js/utils.js',
  './js/ui/icons.js',
  './js/ui/components.js',
  './js/ui/shows.js',
  './js/ui/movies.js',
  './js/ui/explore.js',
  './js/ui/profile.js',
  './js/ui/show.js',
  './js/ui/movie.js',
  './js/ui/lists.js',
  './js/ui/stats.js',
  './js/ui/settings.js',
  './js/ui/tvtime.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      // bypass the HTTP cache so a new install never stores stale files
      .then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // Network-only for TMDB API (needs fresh data). The offline reply must be
  // an error status, otherwise tmdb.js treats it as real data and caches it.
  if (url.hostname === 'api.themoviedb.org') {
    e.respondWith(
      fetch(e.request).catch(() => new Response('{"error":"offline"}', {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      }))
    );
    return;
  }

  // Network-first for TMDB image CDN (let browser cache handle it)
  if (url.hostname === 'image.tmdb.org') {
    e.respondWith(fetch(e.request).catch(() => new Response('', { status: 408 })));
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Stale-while-revalidate for shell assets
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(e.request);
    const network = fetch(e.request, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      })
      .catch(() => null);

    if (cached) {
      e.waitUntil(network);
      return cached;
    }
    const res = await network;
    return res || (await cache.match('./index.html')) || Response.error();
  })());
});

