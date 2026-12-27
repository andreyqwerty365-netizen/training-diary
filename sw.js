const scope = new URL(self.registration.scope);
const cachePrefix = 'training-ab:' + scope.pathname + ':';
const cacheName = cachePrefix + 'v11';
const index = new URL('index.html', scope);
const assets = new Set([
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'styles.css', 'catalog.js', 'offline.js', 'ratings.js', 'app.js'
].map(file => new URL(file, scope).href));

self.addEventListener('install', event => {
  const requests = [index.href, ...assets].map(url => new Request(url, {cache:'reload'}));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key === 'training-ab-v1' || (key.startsWith(cachePrefix) && key !== cacheName))
    .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

// Serve one complete release, even if a new one is still downloading.
self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  const page = request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === index.pathname);
  if (!page && !assets.has(url.href)) return;
  event.respondWith(caches.open(cacheName).then(async cache =>
    await cache.match(page ? index.href : request) || fetch(request)));
});
