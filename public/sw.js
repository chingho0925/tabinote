/* TabiNote service worker（Vite 打包版）
 * - 安裝時預先快取：主頁面 + 它引用的 /assets/ 打包檔（檔名含雜湊，內容不變，之後一律快取優先）
 * - 導覽請求：網路優先，離線時回退到快取的頁面（忽略 ?room=…&mode=… 查詢字串）
 * - 跨網域靜態資源（Google 字型、html2pdf）：stale-while-revalidate
 * - Firebase SDK 與 Tailwind 已打包進 /assets/，不再從 CDN 載入，因此不需預載 CDN
 * - Firestore / Auth / 匯率 API 等其他請求一律直接走網路
 *   （Firestore 的離線資料由 SDK 自己的 IndexedDB 快取負責）
 * 部署新版後請把 VERSION 加一，舊快取會在 activate 時清掉。
 */
const VERSION = "v13";
const SHELL_CACHE = `tabinote-shell-${VERSION}`;
const ASSET_CACHE = `tabinote-assets-${VERSION}`;

// 選配資源：失敗不影響安裝（之後由 fetch 事件的 stale-while-revalidate 補進快取）
const OPTIONAL_PRECACHE = [
  "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js",
  "https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700;900&display=swap"
];

// 只有這些網域的靜態資源會被快取（同網域一律允許）
const STATIC_HOSTS = new Set([
  "cdnjs.cloudflare.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);

const isBuiltAsset = (url) => url.origin === self.location.origin && url.pathname.includes("/assets/");

// 若回應經過重導向（res.redirected），直接回給「導覽請求」會被瀏覽器拒絕，存入前先重建一份不帶旗標的回應。
async function stripRedirect(res) {
  if (!res || !res.redirected) return res;
  return new Response(await res.clone().arrayBuffer(), {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const assets = await caches.open(ASSET_CACHE);
    const shell = await caches.open(SHELL_CACHE);
    const scope = self.registration.scope;

    // 1) 必要核心：主頁面與它引用的打包檔。任何一個失敗就丟錯中止安裝，保留舊版可用的 SW 與快取。
    const pageRes = await stripRedirect(await fetch(new Request(scope, { cache: "reload" })));
    if (!pageRes || !pageRes.ok) throw new Error("App shell failed to load");
    const html = await pageRes.clone().text();
    await shell.put(scope, pageRes);

    const builtAssets = [...new Set(
      [...html.matchAll(/(?:src|href)=["']([^"']+)["']/g)]
        .map((m) => { try { return new URL(m[1], scope); } catch (e) { return null; } })
        .filter((u) => u && isBuiltAsset(u))
        .map((u) => u.href)
    )];
    await Promise.all(builtAssets.map(async (url) => {
      const res = await fetch(new Request(url));
      if (!res || !res.ok) throw new Error(`Critical asset failed: ${url}`);
      await assets.put(url, res);
    }));

    // 2) 同時嘗試 index.html（涵蓋「直接開 /index.html」）；找不到就略過
    await Promise.allSettled([new URL("./index.html", scope).href].map(async (url) => {
      const res = await fetch(new Request(url, { cache: "reload" }));
      if (res && res.ok) await shell.put(url, await stripRedirect(res));
    }));

    // 3) 選配資源：非模組資源允許退回 no-cors
    await Promise.allSettled(OPTIONAL_PRECACHE.map(async (url) => {
      let res;
      try {
        res = await fetch(new Request(url, { mode: "cors" }));
      } catch (err) {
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
  // 只處理 http(s)：blob:（動態 PWA manifest）等協定需先排除
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !STATIC_HOSTS.has(url.hostname)) return;

  // 重要：event.respondWith / event.waitUntil 必須在 fetch 事件的同步階段呼叫（WebKit / iOS Safari 的限制）。

  // 頁面導覽：網路優先，失敗時用快取
  if (req.mode === "navigate") {
    let bgCacheTask = Promise.resolve();
    // 快取鍵正規化：只用 origin + pathname（忽略 ?room=…&mode=… 與 #hash）
    const navUrl = new URL(req.url);
    const navKey = navUrl.origin + navUrl.pathname;
    const navResponse = (async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        // no-cache：每次都向伺服器驗證，避免 GitHub Pages 的 HTTP 快取讓部分裝置長時間停在舊版程式
        let res = await fetch(new Request(req.url, { cache: "no-cache", credentials: "same-origin", redirect: "follow" }));
        if (res && res.redirected) res = await stripRedirect(res);
        if (res && res.ok) {
          bgCacheTask = stripRedirect(res.clone())
            .then((clean) => cache.put(navKey, clean))
            .catch(() => {});
        }
        return res;
      } catch (err) {
        const cached = (await cache.match(navKey)) ||
          (await cache.match(req, { ignoreSearch: true })) ||
          (await cache.match(self.registration.scope)) ||
          (await cache.match(new URL("./index.html", self.registration.scope).href));
        if (cached) return cached;
        return new Response("目前離線，且尚未快取此頁面。請先在有網路時開啟一次。", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
    })();
    event.respondWith(navResponse);
    event.waitUntil(navResponse.then(() => bgCacheTask).catch(() => {}));
    return;
  }

  // 打包檔（/assets/，檔名含雜湊）：快取優先，沒有才走網路並寫入快取
  if (isBuiltAsset(url)) {
    let writeTask = Promise.resolve();
    const assetResponse = (async () => {
      const cache = await caches.open(ASSET_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res && res.ok) writeTask = cache.put(req, res.clone()).catch(() => {});
      return res;
    })();
    event.respondWith(assetResponse);
    event.waitUntil(assetResponse.then(() => writeTask).catch(() => {}));
    return;
  }

  // 跨網域靜態資源（字型、html2pdf）：stale-while-revalidate
  const networkPromise = fetch(req).then(async (res) => {
    if (res && (res.ok || (res.type === "opaque" && req.mode !== "cors"))) {
      const cache = await caches.open(ASSET_CACHE);
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  }).catch(() => null);

  event.waitUntil(networkPromise);
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    let cached = await cache.match(req);
    // CORS 請求不能使用 opaque 快取，否則會載入失敗；丟掉並改走網路
    if (cached && cached.type === "opaque" && req.mode === "cors") {
      cache.delete(req).catch(() => {});
      cached = undefined;
    }
    return cached || (await networkPromise) || new Response("", { status: 504 });
  })());
});
