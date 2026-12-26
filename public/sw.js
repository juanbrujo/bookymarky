// Only the interface is cached. Bookmarks (/api) never are.
const CACHE = "shell-v6";
const SHELL = [
  "/",
  "/save",
  "/ds/fonts.css",
  "/ds/georg.css",
  "/ds/components.css",
  "/ds/georg-theme.js",
  "/ds/georg-toast.js",
  "/ds/motion.js",
  "/app/motion.js",
  "/ds/geist.woff2",
  "/ds/geist-mono.woff2",
  "/ds/stack-sans-notch.woff2",
  "/app/start.js",
  "/app/styles.css",
  "/app/core.js",
  "/app/version.js",
  "/app/icons.js",
  "/app/form.js",
  "/app/index.js",
  "/app/save.js",
  "/manifest.webmanifest",
  "/icons/192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  // Network first; the copy is stored by path, without the query (it may carry a shared link).
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(url.pathname, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(url.pathname)) ?? Response.error()),
  );
});
