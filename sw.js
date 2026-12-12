/* TabiNote service worker
 * - 首次載入後快取 app shell 與 CDN 資源（Tailwind、字型、Firebase SDK、html2pdf）
 * - 導覽請求：網路優先，離線時回退到快取的頁面（忽略 ?room=…&mode=… 查詢字串）
 * - 跨網域靜態資源：stale-while-revalidate
 * - 只快取下列白名單內的靜態資源；Firestore / Auth / 匯率 API 等其他請求一律直接走網路
 *   （Firestore 的離線資料由 SDK 自己的 IndexedDB 快取負責）
 * 更新 app 後請把 VERSION 加一，舊快取會在 activate 時清掉。
 */
const VERSION = "v2";
const SHELL_CACHE = `tabinote-shell-${VERSION}`;
const ASSET_CACHE = `tabinote-assets-${VERSION}`;

const PRECACHE_ASSETS = [
  "https://cdn.tailwindcss.com/",
  "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js",
  "https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700;900&display=swap"
];

// 只有這些網域的靜態資源會被快取（同網域一律允許）
const STATIC_HOSTS = new Set([
  "cdn.tailwindcss.com",
  "cdnjs.cloudflare.com",
  "www.gstatic.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const assets = await caches.open(ASSET_CACHE);
    // 先用 cors 預載：<script type="module"> 的 import 一律是 CORS 請求，
    // 若快取的是 no-cors 的 opaque response，模組會載入失敗（Firebase 整個壞掉，無法同步）。
    // 只有非模組資源（Tailwind、字型 CSS）才允許退回 no-cors。
    await Promise.allSettled(PRECACHE_ASSETS.map(async (url) => {
      let res;
      try {
        res = await fetch(new Request(url, { mode: "cors" }));
      } catch (err) {
        if (url.includes("/firebasejs/")) throw err;
        res = await fetch(new Request(url, { mode: "no-cors" }));
      }
      if (res && (res.ok || res.type === "opaque")) await assets.put(url, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, ASSET_CACHE]);
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith("tabinote-") && !keep.has(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !STATIC_HOSTS.has(url.hostname)) return;

  // 頁面導覽：網路優先，失敗時用快取
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        // no-cache：每次都向伺服器驗證，避免 GitHub Pages 的 HTTP 快取讓部分裝置長時間停在舊版程式
        const res = await fetch(req, { cache: "no-cache" });
        if (res && res.ok) cache.put(req.url.split("?")[0], res.clone());
        return res;
      } catch (err) {
        const cached = (await cache.match(req.url.split("?")[0])) || (await cache.match(req, { ignoreSearch: true }));
        if (cached) return cached;
        return new Response("目前離線，且尚未快取此頁面。請先在有網路時開啟一次。", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })());
    return;
  }

  // 靜態資源：stale-while-revalidate（同網域與 CDN）
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    let cached = await cache.match(req);
    // CORS 請求（例如 ES module）不能使用 opaque 快取，否則會載入失敗；丟掉並改走網路
    if (cached && cached.type === "opaque" && req.mode === "cors") {
      cache.delete(req);
      cached = undefined;
    }
    const network = fetch(req).then((res) => {
      if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    return cached || (await network) || new Response("", { status: 504 });
  })());
});
