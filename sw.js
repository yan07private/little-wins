const CACHE = "little-wins-pwa-v19";
const CORE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/add.js",
  "./js/backup.js",
  "./js/app.js",
  "./js/book.js",
  "./js/cloud-config.js",
  "./js/cloud.js",
  "./js/hello.js",
  "./js/look.js",
  "./js/pages.js",
  "./js/stats.js",
  "./js/storage.js",
  "./js/turn.js",
  "./js/util.js",
  "./js/zoom.js",
  "./art/cover-detail.svg",
  "./art/cover-pink.svg",
  "./art/example.png",
  "./art/example-2.png",
  "./art/frame-flowers.svg",
  "./art/frame-hearts.svg",
  "./art/frame-stars.svg",
  "./art/frame-lace.svg",
  "./art/icon-180.png",
  "./art/icon-192.png",
  "./art/icon-512.png",
  "./art/out/red.json",
  "./art/out/red-open.webp",
  "./art/out/red-cover.webp",
  "./art/out/red-open-plain.webp",
  ...Array.from({ length: 20 }, (_, i) => `./art/out/red-lift-${String(i).padStart(2, "0")}.webp`),
];

const FONT_CSS = "https://fonts.googleapis.com/css2?family=Caveat:wght@400;500;600;700&family=Dancing+Script:wght@400;500;600;700&family=Indie+Flower&family=Mansalva&family=Pacifico&family=Patrick+Hand&display=swap";
const FONT_HOSTS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];
const CDN_HOSTS = ["https://cdn.jsdelivr.net"];

// The handwriting is saved for offline use. If Google Fonts cannot be reached, the diary still installs.
async function saveFont(cache) {
  try {
    const res = await fetch(FONT_CSS);
    if (!res.ok) return;
    await cache.put(FONT_CSS, res.clone());
    const urls = [...(await res.text()).matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]);
    await cache.addAll(urls);
  } catch { /* the next online visit will try again */ }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(async (cache) => { await cache.addAll(CORE); await saveFont(cache); })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("little-wins-pwa-") && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" && request.method !== "HEAD") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin && !FONT_HOSTS.includes(url.origin) && !CDN_HOSTS.includes(url.origin)) return;

  if (url.origin === self.location.origin && url.pathname.endsWith("/js/cloud-config.js")) {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put(request, response.clone());
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) || Response.error()),
    );
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put("./index.html", response.clone());
          }
          return response;
        })
        .catch(async () => (await caches.match("./index.html")) || Response.error()),
    );
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request.method === "HEAD" ? new Request(request.url) : request);
    if (cached) {
      if (request.method === "HEAD") {
        return new Response(null, { status: cached.status, statusText: cached.statusText, headers: cached.headers });
      }
      return cached;
    }
    const response = await fetch(request);
    if (request.method === "GET" && response.ok && (response.type === "basic" || response.type === "cors")) {
      const cache = await caches.open(CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
