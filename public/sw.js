// 轻量离线缓存：页面导航与招生项目快照走 network-first（防发版或下架后读到旧内容），校徽走 stale-while-revalidate
const CACHE_NAME = "baoyan-info-v3";
const PRECACHE_URLS = [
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

  const isNav = req.mode === "navigate";
  const isFreshCriticalJson = url.pathname === "/data/curated-programs.json";
  const isDataOrAsset =
    url.pathname.startsWith("/data/") ||
    url.pathname.startsWith("/logos/") ||
    url.pathname.startsWith("/icons/");

  if (isNav || isFreshCriticalJson) {
    // HTML 页面导航：network-first，确保每次发版首屏立即可见最新版本，离线时回退缓存
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        fetch(req)
          .then((res) => {
            if (res.ok && res.type === "basic") {
              cache.put(req, res.clone()).catch(() => undefined);
            }
            return res;
          })
          .catch(() => cache.match(req).then((c) => c || Response.error())),
      ),
    );
    return;
  }

  if (!isDataOrAsset) return;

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
