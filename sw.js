// BrosMemos service worker (v29.1): игра и конфиг — всегда свежие из сети,
// картинки/иконки — из кэша. Старые кэши чистятся при активации.
var CACHE = 'brosmemos-v29-1';
var CORE = ['./', 'index.html', 'config.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', function (e) {
    e.waitUntil(
        caches.open(CACHE).then(function (c) {
            return Promise.all(CORE.map(function (u) {
                return c.add(u).catch(function () { /* один отсутствующий файл не ломает установку */ });
            }));
        }).then(function () { return self.skipWaiting(); })
    );
});
self.addEventListener('activate', function (e) {
    e.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
        }).then(function () { return self.clients.claim(); })
    );
});
self.addEventListener('fetch', function (e) {
    var req = e.request;
    if (req.method !== 'GET') return;
    var url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    var path = url.pathname;
    var alwaysFresh = (req.mode === 'navigate') || /index\.html$|config\.js$|manifest\.webmanifest$|\/$/.test(path);
    if (alwaysFresh) {
        e.respondWith(
            fetch(req).then(function (res) {
                var copy = res.clone();
                caches.open(CACHE).then(function (c) { c.put(req, copy); });
                return res;
            }).catch(function () { return caches.match(req); })
        );
        return;
    }
    e.respondWith(
        caches.match(req).then(function (hit) {
            var net = fetch(req).then(function (res) {
                var copy = res.clone();
                caches.open(CACHE).then(function (c) { c.put(req, copy); });
                return res;
            }).catch(function () { return hit; });
            return hit || net;
        })
    );
});
