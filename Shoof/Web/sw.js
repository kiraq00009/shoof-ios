/* Keeps the app's own files so it still opens without internet (to watch what was downloaded).
   Always asks the network first; the saved copy is used only when the network does not answer.
   Never touches the provider: /api and /s (streams) pass straight through. */
var CACHE = 'shoof-shell-1';
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var r = e.request;
  if (r.method !== 'GET') return;
  var u = new URL(r.url);
  if (u.origin !== self.location.origin || /^\/(api|s|r)\//.test(u.pathname) || r.headers.get('range')) return;
  e.respondWith(fetch(r).then(function (res) {
    if (res && res.ok && res.type === 'basic') { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(r, cp); }); }
    return res;
  }, function () {
    return caches.match(r).then(function (hit) { return hit || (r.mode === 'navigate' ? caches.match('/') : undefined) || Response.error(); });
  }));
});
