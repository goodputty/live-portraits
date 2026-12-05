const CACHE = "pbj-live-v21";
const ASSETS = ["./", "index.html", "styles.css", "app.js", "qrcode.js", "manifest.webmanifest", "icon.svg", "logo.png", "qr.jpg", "portrait.png", "icon-180.png", "icon-192.png", "icon-512.png",
  "fonts/Mulish.ttf", "fonts/Schibsted.ttf", "fonts/Newsreader-Italic.ttf"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => {
    if (r.ok && new URL(e.request.url).origin === location.origin) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match("index.html"))));
});
