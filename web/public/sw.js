// Service worker of the editor: makes it installable and lets it open offline on the last version seen.
// Network first, so the editor never runs stale code while the server is reachable.

// The editor's mount path ("/ui/"), read from the scope instead of written here.
const BASE = new URL(self.registration.scope).pathname;
const CACHE = 'myshelf-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([BASE, BASE + 'manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Only the editor's own files. The API (profiles, tokens, keys) and covers stay out of the cache; version.json
  // answers "is there a new version?" and a cached copy would always say no.
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  if (url.pathname === BASE + 'version.json') return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          // Every page of the editor is index.html: one cached copy is enough.
          const key = req.mode === 'navigate' ? BASE : req;
          caches.open(CACHE).then((cache) => cache.put(key, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(req.mode === 'navigate' ? BASE : req)) ?? Response.error()),
  );
});
