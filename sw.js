const scope = new URL(self.registration.scope);
const cachePrefix = 'training-ab:' + scope.pathname + ':';
const cacheName = cachePrefix + 'v6';
const index = new URL('index.html', scope);
const assets = new Set(['manifest.webmanifest', 'icon-192.png', 'icon-512.png'].map(file => new URL(file, scope).href));

self.addEventListener('install', event => {
  const requests = [index.href, ...assets].map(url => new Request(url, {cache: 'reload'}));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key === 'training-ab-v1' || (key.startsWith(cachePrefix) && key !== cacheName))
    .map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function openApp(request) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request, {cache: 'no-cache'});
    if (response.ok) {
      await cache.put(index.href, response.clone()).catch(() => {});
      return response;
    }
    return await cache.match(index.href) || response;
  } catch (error) {
    return await cache.match(index.href) || Response.error();
  }
}

self.addEventListener('fetch', event => {
  const {request} = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scope.origin) return;
  if (request.mode === 'navigate' && (url.pathname === scope.pathname || url.pathname === index.pathname)) {
    event.respondWith(openApp(request));
  } else if (assets.has(url.href)) {
    event.respondWith(caches.open(cacheName).then(async cache => await cache.match(request) || fetch(request)));
  }
});
