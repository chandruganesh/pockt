// Pockt service worker: opens fast and works on a weak connection.
// Caches only the app's own files. Your posts and thumbnails come from the cloud.
const CACHE = "pockt-shell-v4";
// Paths are relative to where the app lives, so it works in a subfolder (e.g. GitHub Pages).
const BASE = self.registration.scope;
const at = (p) => new URL(p, BASE).href;
const INDEX = at("index.html");
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png", "icon-180.png"].map(at);

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL);
    // Also save the built scripts and styles the page uses, so it opens offline.
    const html = await (await c.match(INDEX)).text();
    const assets = [...html.matchAll(/(?:src|href)="((?:\.\/|\/)?assets\/[^"]+)"/g)].map((m) => at(m[1]));
    await c.addAll(assets);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return; // never touch cloud data

  // Pages: try the network first so updates arrive, fall back to the saved copy offline.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(INDEX, copy));
        return res;
      }).catch(() => caches.match(INDEX, { ignoreVary: true })),
    );
    return;
  }

  // App files (scripts, styles, icons): serve the saved copy at once, refresh it in the background.
  e.respondWith(
    caches.open(CACHE).then(async (c) => {
      const cached = await c.match(req, { ignoreVary: true });
      const fresh = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => cached);
      return cached || fresh;
    }),
  );
});
