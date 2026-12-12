/* TabiNote service worker
 * - 首次載入後快取 app shell 與 CDN 資源（Tailwind、字型、Firebase SDK、html2pdf）
 * - 導覽請求：網路優先，離線時回退到快取的頁面（忽略 ?room=…&mode=… 查詢字串）
 * - 跨網域靜態資源：stale-while-revalidate
 * - 只快取下列白名單內的靜態資源；Firestore / Auth / 匯率 API 等其他請求一律直接走網路
 *   （Firestore 的離線資料由 SDK 自己的 IndexedDB 快取負責）
 * 安裝時也會預先快取主頁面本身（sw.js 所在資料夾），第一次載入後即使馬上離線也能開啟。
 * 更新 app 後請把 VERSION 加一，舊快取會在 activate 時清掉。
 */
const VERSION = "v11";
const SHELL_CACHE = `tabinote-shell-${VERSION}`;
const ASSET_CACHE = `tabinote-assets-${VERSION}`;

// 必要核心：Firebase ES module。任何一個預載失敗就中止安裝，保留舊版可用的 SW 與快取
const CRITICAL_PRECACHE = [
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"
];

// 選配資源：失敗不影響安裝（之後由 fetch 事件的 stale-while-revalidate 補進快取）
const OPTIONAL_PRECACHE = [
  "https://cdn.tailwindcss.com",
  "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js",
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

// 若回應經過重導向（res.redirected），直接放進快取再回給「導覽請求」會被瀏覽器拒絕
// （Response served by service worker has redirections）。存入前先重建一份不帶旗標的回應。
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

    // 1) 必要核心：<script type="module"> 的 import 一律是 CORS 請求，
    //    快取 no-cors 的 opaque response 會讓模組載入失敗，所以只用 mode: "cors"，失敗就丟錯中止安裝。
    await Promise.all(CRITICAL_PRECACHE.map(async (url) => {
      const res = await fetch(new Request(url, { mode: "cors" }));
      if (!res || !res.ok) throw new Error(`Critical asset failed: ${url}`);
      await assets.put(url, res);
    }));

    // 2) 主頁面：sw.js 與 HTML 放同一資料夾，scope 即該資料夾（網址結尾 /）；
    //    同時嘗試 index.html，涵蓋「直接開 /index.html」的情況。找不到（404）就略過，
    //    之後每次線上導覽成功都會自動寫入 SHELL_CACHE。
    const scope = self.registration.scope;
    await Promise.allSettled([scope, new URL("./index.html", scope).href].map(async (url) => {
      const res = await fetch(new Request(url, { cache: "reload" }));
      if (res && res.ok) await shell.put(url, await stripRedirect(res));
    }));

    // 3) 選配資源：只有非模組資源（Tailwind、字型 CSS、html2pdf）才允許退回 no-cors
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
  // 只處理 http(s)：blob:（動態 PWA manifest）等協定的 origin 會等於網站來源，需先排除
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !STATIC_HOSTS.has(url.hostname)) return;

  // 重要：event.respondWith / event.waitUntil 必須在 fetch 事件的同步階段呼叫。
  // 在 async 回呼 await 之後才呼叫 waitUntil，WebKit（iOS Safari）會視為無效，導致背景寫入被中止。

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
        // 以全新 Request 明確指定 redirect: "follow"，避免導覽請求遇到 /repo → /repo/ 之類的重導向時行為不一
        let res = await fetch(new Request(req.url, { cache: "no-cache", credentials: "same-origin", redirect: "follow" }));
        // 帶有 redirected 旗標的回應直接交給導覽請求會被瀏覽器拒絕，先重建成乾淨回應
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

  // 靜態資源：stale-while-revalidate（同網域與 CDN）
  // 網路請求在同步階段就啟動，並同步交給 waitUntil
  const networkPromise = fetch(req).then(async (res) => {
    // CORS 請求不應快取 opaque 回應（讀取時反正會被丟掉）
    if (res && (res.ok || (res.type === "opaque" && req.mode !== "cors"))) {
      const cache = await caches.open(ASSET_CACHE);
      // 空間不足（QuotaExceededError）等寫入失敗不能讓成功的網路回應變成 504
      await cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  }).catch(() => null);

  event.waitUntil(networkPromise);
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    let cached = await cache.match(req);
    // CORS 請求（例如 ES module）不能使用 opaque 快取，否則會載入失敗；丟掉並改走網路
    if (cached && cached.type === "opaque" && req.mode === "cors") {
      cache.delete(req).catch(() => {});
      cached = undefined;
    }
    return cached || (await networkPromise) || new Response("", { status: 504 });
  })());
});
