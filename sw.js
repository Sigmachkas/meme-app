const CACHE_NAME = 'meme-cache-v1';
const urlsToCache = [
  '/meme-app/index.html',
  '/meme-app/manifest.json',
  '/meme-app/icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(urlsToCache))
  );
});

self.addEventListener('fetch', event => {
  event.respondWith(
    caches.match(event.request)
      .then(response => response || fetch(event.request))
  );
});
