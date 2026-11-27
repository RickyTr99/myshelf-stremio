// Service worker of the editor: makes it installable and lets it open offline on the last version seen.
// Network first, so the editor never runs stale code while the server is reachable.
// The editor lives at the root, next to the addon (/<token>/manifest.json…) and the API: only the editor's own
// files and pages are handled here, everything else goes straight to the network.
const CACHE = 'myshelf-shell-v2';
const SHELL = '/';
const FILES = new Set(['/manifest.webmanifest', '/icon.svg']);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([SHELL, '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)))),
  );
  self.clients.claim();
});

/** A page of the editor: a navigation to a path without a file extension, outside the API. */
const isPage = (req, path) => req.mode === 'navigate' && !path.startsWith('/api/') && !/\.[a-z0-9]+$/i.test(path);
const isFile = (path) => path.startsWith('/assets/') || path.startsWith('/icons/') || FILES.has(path);

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const page = isPage(req, url.pathname);
  // version.json answers "is there a new version?": a cached copy would always say no.
  if (!page && !isFile(url.pathname)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        // Every page of the editor is index.html: one cached copy is enough.
        if (res.ok && (!page || (res.headers.get('content-type') ?? '').startsWith('text/html'))) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(page ? SHELL : req, copy));
        }
        return res;
      })
      .catch(async () => (await caches.match(page ? SHELL : req)) ?? Response.error()),
  );
});
