// Parameterized Service Worker template shared by the hosted player ("/") and
// phone remote PWA ("/remote/"). Scopes caches to the installation and never
// caches ignored prefixes, cross-origin requests, decks, or notes.
const prefix = "__CACHE_PREFIX__" + self.registration.scope + "/";
const cacheName = prefix + "__VERSION__";
const files = __PRECACHE__;
const ignorePrefixes = __IGNORE_PREFIXES__;

self.addEventListener("install", event => event.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  // Strip `redirected: true` (e.g. Cloudflare Static Assets 307 /index.html -> /),
  // which Safari/WebKit rejects for Service Worker navigation responses.
  await Promise.all(files.map(async name => {
    const url = new URL(name, self.registration.scope);
    const res = await fetch(new Request(url, { cache: "reload" }));
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    const clean = res.redirected
      ? new Response(await res.arrayBuffer(), { status: res.status, statusText: res.statusText, headers: res.headers })
      : res;
    await cache.put(url, clean);
  }));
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
