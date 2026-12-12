// birdframe service worker — offline shell so the app opens even when the
// Mac or Pi running it is briefly unreachable. Live data still needs the server.
const CACHE = 'birdframe-v16';
const SHELL = ['/', '/icon-192.png', '/manifest.webmanifest',
  '/static/live.css?v=14', '/static/instrument.css?v=14', '/static/v14/js/updates.js',
  '/static/almanac.css?v=14', '/static/duet.css?v=14',
  '/static/observatory.css?v=14', '/static/flock.css?v=14', '/static/spectrum.css?v=14',
  '/static/window.css?v=14', '/static/trends.css?v=14', '/static/library.css?v=14', '/static/studio.css?v=14', '/static/player.css?v=14',
  '/static/app.css?v=14', '/static/listening.css?v=14', '/static/atlas.css?v=14', '/static/js/app.js?v=14'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k.startsWith('birdframe-') && k !== CACHE).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const {request} = e;
  const url = new URL(request.url);
  // Neither the build check nor live /api data can come from an offline cache.
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      url.searchParams.has('bf-check')) return;
  const home = url.pathname === '/' && request.mode === 'navigate';
  if (!home && !url.pathname.startsWith('/static/') &&
      !['/manifest.webmanifest', '/icon-192.png', '/apple-touch-icon.png'].includes(url.pathname)) return;

  // Keep one copy of the shell for versioned navigations. Never substitute
  // HTML for an unavailable JS module, or overwrite good assets with errors.
  const key = home ? '/' : request;
  const network = fetch(request, {cache: 'no-cache'});
  const cache = caches.open(CACHE).catch(() => null);
  e.waitUntil(network.then(response => {
    if (response.ok && !response.redirected) {
      const copy = response.clone();
      return cache.then(c => c?.put(key, copy));
    }
  }).catch(() => {}));
  e.respondWith(network.catch(async () => {
    const store = await cache;
    return await store?.match(key) || Response.error();
  }));
});
