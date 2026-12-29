// 轻量离线缓存：仅缓存静态页面壳与院校快照 JSON（stale-while-revalidate），不拦截外部 .edu.cn 链接
const CACHE_NAME = "baoyan-info-v1";
const PRECACHE_URLS = [
  "/",
  "/saved",
  "/data/coverage-index.json",
  "/icons/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  const isDataOrAsset =
    url.pathname.startsWith("/data/") ||
    url.pathname.startsWith("/logos/") ||
    url.pathname.startsWith("/icons/");
  const isNav = req.mode === "navigate";
  if (!isDataOrAsset && !isNav) return;

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req);
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            cache.put(req, res.clone()).catch(() => undefined);
          }
          return res;
        })
        .catch(() => cached || Response.error());
      return cached ? (fetchPromise.catch(() => undefined), cached) : fetchPromise;
    }),
  );
});
