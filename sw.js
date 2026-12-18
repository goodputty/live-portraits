// Network-first: when online, always fetch the newest files (and refresh the cache);
// when offline, fall back to the cached copy.
const CACHE = "pbj-live-v41";
const ASSETS = ["./", "index.html", "styles.css", "app.js", "qrcode.js", "manifest.webmanifest", "icon.svg", "logo.png", "qr.jpg", "portrait.png", "icon-180.png", "icon-192.png", "icon-512.png",
  "fonts/Mulish.ttf", "fonts/Schibsted.ttf", "fonts/Newsreader-Italic.ttf"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: "no-store" }).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html")))
  );
});
