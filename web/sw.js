// Parameterized Service Worker template shared by the hosted player ("/") and
// phone remote PWA ("/remote/"). Scopes caches to the installation and never
// caches ignored prefixes, cross-origin requests, decks, or notes.
const prefix = "__CACHE_PREFIX__" + self.registration.scope + "/";
const cacheName = prefix + "__VERSION__";
const files = __PRECACHE__;
const ignorePrefixes = __IGNORE_PREFIXES__;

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
  const scopeUrl = new URL(scope);
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== scopeUrl.origin) return;
  if (!reqUrl.pathname.startsWith(scopeUrl.pathname)) return;
  const relPath = reqUrl.pathname.slice(scopeUrl.pathname.length);
  if (ignorePrefixes.some(path => relPath.startsWith(path))) return;
  const clean = reqUrl.origin + reqUrl.pathname;
  const name = clean === scope ? "index.html" : files.find(file => clean === scope + file);
  if (name) {
    event.respondWith(caches.open(cacheName).then(cache => cache.match(scope + name)));
  }
});
