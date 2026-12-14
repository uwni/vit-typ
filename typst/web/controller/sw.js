// Scope caches to this installation. Never cache a deck, a QR code or a note.
const prefix = "vit-remote/" + self.registration.scope + "/";
const cacheName = prefix + "4882669dbe17";
const files = ["app.js","index.html","manifest.webmanifest","icon.svg"];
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
  const scope = self.registration.scope, url = event.request.url.split("#")[0];
  const name = url === scope ? "index.html" : files.find(file => url === scope + file);
  if (name) event.respondWith(caches.open(cacheName).then(cache => cache.match(scope + name)));
});
