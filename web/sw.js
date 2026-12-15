// Hosted online player Service Worker (scope: "/").
// Precaches only the player shell and desktop pairing script so local folders
// can be dropped and presented offline after the first visit. Never caches
// /api/*, /remote/* (which owns its own SW), or third-party ?src= decks.
const prefix = "vit-player/" + self.registration.scope + "/";
const cacheName = prefix + "__VERSION__";
const files = __PRECACHE__;

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll(files.map(name => new Request(new URL(name, self.registration.scope), { cache: "reload" })));
  await self.skipWaiting();
})()));

self.addEventListener("activate", event => event.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if (key.startsWith(prefix) && key !== cacheName) await caches.delete(key);
  }
  await self.clients.claim();
})()));

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const scope = self.registration.scope;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== new URL(scope).origin) return;
  if (reqUrl.pathname.startsWith("/api/") || reqUrl.pathname.startsWith("/remote/")) return;
  const clean = reqUrl.origin + reqUrl.pathname;
  const name = clean === scope ? "index.html" : files.find(file => clean === scope + file);
  if (name) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(scope + name)));
  }
});
