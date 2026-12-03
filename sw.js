// Offline režim: najprv sieť (vždy najnovšia verzia), bez signálu uložená kópia.
// Pri pridaní nového súboru ho doplň do FILES a zvýš číslo v CACHE.
const CACHE = "spevnik-v2";
const FILES = [
  "./", "index.html", "ucenie.html", "tvorba.html", "ladicka.html",
  "style.css", "app.js", "chords.js", "learn.js", "tuner.js", "pwa.js", "editor.js",
  "lessons/kruh.js", "songs/tancuj-tancuj.js",
  "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png",
  "icons/icon-maskable-512.png", "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/songs-private/") || req.headers.has("range")) return; // súkromné a nahrávky necachovať
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 200) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
