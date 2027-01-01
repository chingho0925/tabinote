import './styles/main.css';
import { formatAllowedDaysSummary } from './lib/allowed-days.js';
import { normalizeBackupTime, safeJsonForScript } from './lib/backup.js';
import { normalizeCategory } from './lib/category.js';
import { BUDGET_LEVEL_STYLE, EMOJI_TO_ICON, FOCUSABLE_SELECTOR, CATEGORY_META, CUSTOM_CURRENCIES_STORAGE_KEY, DEFAULT_DURATION_MINS, DEFAULT_FAV_CURRENCIES, DEMO_ROOMS_KEY, FAV_CURRENCIES_STORAGE_KEY, ICON_SKIP, ROLE_META, STATUS_META, STATUS_ORDER, SVG_ICONS, TRANSIT_FREE_MINS, TRANSIT_MODE_RULES, TRANSIT_TIGHT_MINS, firebaseConfig } from './lib/constants.js';
import { isValidClock, mapCategoryLabel, mapStatusLabel } from './lib/labels.js';
import { cleanCurrencyText, defaultTripStart, formatRateDisplay, getItemCost, getRoomBaseCurrency, getRoomCurrency } from './lib/room-currency.js';
import { budgetLevel, buildDayRouteUrls, computeTransitSegments, describeTransit, detectScheduleWarnings, detectTimeConflicts, escapeHtml, formatTransitMins, getDayDateInfo, getTripDateRangeText, icsEscape, inferTransitMode, isOfflineWriteError, isSameDayIso, itemEffectiveRange, minutesToTime, timeToMinutes, transitBetween } from './lib/utils.js';

    import { initializeApp } from "firebase/app";
    import {
      getAuth,
      GoogleAuthProvider,
      signInWithPopup,
      signOut,
      onAuthStateChanged
    } from "firebase/auth";
    import {
      getFirestore,
      initializeFirestore,
      runTransaction,
      persistentLocalCache,
      persistentMultipleTabManager,
      collection,
      doc,
      getDoc,
      getDocs,
      setDoc,
      updateDoc,
      deleteDoc,
      query,
      where,
      onSnapshot
    } from "firebase/firestore";

    // =========================================================================
    // 1. EXACT FIREBASE CONFIGURATION
    // =========================================================================

    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    // Firestore 連線設定：
    // - experimentalAutoDetectLongPolling：公司／學校網路、代理伺服器或部分瀏覽器擴充套件會擋掉 WebChannel 串流，
    //   自動偵測後改用 long polling，避免「連不上卻沒有任何提示」造成部分電腦沒同步。
    // - 只有「手機旅伴」模式啟用 IndexedDB 本機快取（離線可開）；電腦端維持記憶體快取，避免顯示過期的快取資料。
    const bootParams = new URLSearchParams(window.location.search);
    const bootAsMobileCompanion =
      bootParams.get("mode")?.toLowerCase() === "mobile" ||
      window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      window.navigator?.standalone === true;
    let db;
    try {
      const fsSettings = { experimentalAutoDetectLongPolling: true };
      if (bootAsMobileCompanion) fsSettings.localCache = persistentLocalCache({ tabManager: persistentMultipleTabManager() });
      db = initializeFirestore(app, fsSettings);
    } catch (err) {
      console.warn("Firestore 進階設定未啟用，改用預設設定：", err);
      db = getFirestore(app);
    }
    const googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: "select_account" });

    // =========================================================================
    // 2. MULTI-COUNTRY CURRENCY REGISTRY, FAVORITES & LIVE EXCHANGE RATE ENGINE
    // =========================================================================
    const CURRENCIES = {
      TWD: { code: "TWD", name: "新台幣",   symbol: "NT$",   defaultToTwd: 1,       decimals: 0, quick: [500, 1000, 3000] },
      JPY: { code: "JPY", name: "日圓",     symbol: "¥",     defaultToTwd: 0.215,   decimals: 0, quick: [1000, 5000, 10000] },
      KRW: { code: "KRW", name: "韓元",     symbol: "₩",     defaultToTwd: 0.0235,  decimals: 0, quick: [10000, 30000, 50000] },
      THB: { code: "THB", name: "泰銖",     symbol: "฿",     defaultToTwd: 0.94,    decimals: 0, quick: [100, 500, 1000] },
      USD: { code: "USD", name: "美元",     symbol: "$",     defaultToTwd: 32.5,    decimals: 2, quick: [10, 50, 100] },
      EUR: { code: "EUR", name: "歐元",     symbol: "€",     defaultToTwd: 34.8,    decimals: 2, quick: [10, 50, 100] },
      GBP: { code: "GBP", name: "英鎊",     symbol: "£",     defaultToTwd: 41.2,    decimals: 2, quick: [10, 50, 100] },
      SGD: { code: "SGD", name: "新幣",     symbol: "S$",    defaultToTwd: 24.2,    decimals: 2, quick: [10, 50, 100] },
      HKD: { code: "HKD", name: "港幣",     symbol: "HK$",   defaultToTwd: 4.18,    decimals: 1, quick: [50, 200, 500] },
      VND: { code: "VND", name: "越南盾",   symbol: "₫",     defaultToTwd: 0.00128, decimals: 0, quick: [50000, 200000, 500000] },
      MYR: { code: "MYR", name: "馬幣",     symbol: "RM",    defaultToTwd: 7.35,    decimals: 2, quick: [20, 100, 300] },
      AUD: { code: "AUD", name: "澳幣",     symbol: "A$",    defaultToTwd: 21.1,    decimals: 2, quick: [10, 50, 100] },
      CAD: { code: "CAD", name: "加幣",     symbol: "CA$",   defaultToTwd: 23.2,    decimals: 2, quick: [10, 50, 100] },
      CHF: { code: "CHF", name: "瑞士法郎", symbol: "CHF ",  defaultToTwd: 36.8,    decimals: 2, quick: [10, 50, 100] },
      CNY: { code: "CNY", name: "人民幣",   symbol: "CN¥",   defaultToTwd: 4.48,    decimals: 2, quick: [50, 200, 500] }
    };
    const CURRENCY_LIST = Object.values(CURRENCIES);

    function getRoomCategoryMeta(room = state.room) {
      const result = { ...CATEGORY_META };
      const saved = room?.categories;
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        Object.entries(saved).forEach(([id, value]) => {
          if (!/^[a-z0-9_-]{1,40}$/.test(id) || !value || typeof value.label !== "string") return;
          const base = CATEGORY_META[id] || CATEGORY_META.spot;
          result[id] = { ...base, label: value.label.trim() || base.label, icon: value.icon || base.icon };
        });
      }
      return result;
    }

    function normalizeRoomCategory(category, room = state.room) {
      return normalizeCategory(category, getRoomCategoryMeta(room));
    }

    function openCategoryManagerModal() {
      if (!isOwner()) return showToast("只有主控者可以管理共用分類", "warn");
      const categories = getRoomCategoryMeta();
      const renderManager = () => {
        const entries = Object.entries(categories);
        openModal(`
          <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
            <div><h3 class="font-serif text-lg font-bold">管理行程分類</h3><p class="text-xs text-stone mt-1">修改名稱或新增分類，會同步給這趟行程的旅伴。</p></div>
            <button aria-label="關閉" id="cat-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
          </div>
          <div class="p-5 sm:p-6 space-y-3 overflow-y-auto">
            <div class="space-y-2">${entries.map(([id, meta]) => `
              <div class="flex items-center gap-2" data-category-row="${escapeHtml(id)}">
                <span class="w-8 text-center">${meta.icon}</span>
                <input aria-label="分類名稱" data-category-label="${escapeHtml(id)}" value="${escapeHtml(meta.label)}" maxlength="24" class="flex-1 min-w-0 px-3 py-2 rounded-lg border border-sand bg-washi/60 text-sm" />
                ${CATEGORY_META[id] ? `<span class="text-[11px] text-stone">預設</span>` : `<button type="button" data-category-remove="${escapeHtml(id)}" class="px-2.5 py-2 rounded-lg text-akane-ink hover:bg-akane/10 text-xs">移除</button>`}
              </div>`).join("")}</div>
            <div class="flex gap-2 pt-2 border-t border-sand">
              <input id="cat-new-name" maxlength="24" placeholder="新增分類名稱" class="flex-1 min-w-0 px-3 py-2 rounded-lg border border-sand bg-washi/60 text-sm" />
              <button type="button" id="cat-add" class="px-3 py-2 rounded-lg border border-sand text-sm font-medium hover:bg-paper">新增</button>
            </div>
            <div class="pt-2 flex justify-end"><button type="button" id="cat-save" class="px-4 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium">儲存分類</button></div>
          </div>
        `);
        document.getElementById("cat-close").onclick = closeModal;
        document.querySelectorAll("[data-category-remove]").forEach(button => button.onclick = () => {
          const id = button.dataset.categoryRemove;
          if ((state.room?.items || []).some(item => normalizeRoomCategory(item.category) === id)) {
            return showToast("此分類仍有行程使用，請先調整那些行程的分類", "warn");
          }
          document.querySelectorAll("[data-category-label]").forEach(input => { if (categories[input.dataset.categoryLabel]) categories[input.dataset.categoryLabel].label = input.value.trim() || categories[input.dataset.categoryLabel].label; });
          delete categories[id];
          renderManager();
        });
        document.getElementById("cat-add").onclick = () => {
          const input = document.getElementById("cat-new-name");
          const label = input.value.trim();
          if (!label) return input.focus();
          document.querySelectorAll("[data-category-label]").forEach(field => { if (categories[field.dataset.categoryLabel]) categories[field.dataset.categoryLabel].label = field.value.trim() || categories[field.dataset.categoryLabel].label; });
          if (Object.values(categories).some(meta => meta.label.trim() === label)) return showToast("這個分類名稱已存在", "warn");
          const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 24) || "custom";
          let id = `custom-${slug}`;
          while (categories[id]) id = `custom-${slug}-${Math.random().toString(36).slice(2, 6)}`;
          categories[id] = { ...CATEGORY_META.spot, label };
          renderManager();
        };
        document.getElementById("cat-save").onclick = async () => {
          const updated = { ...categories };
          document.querySelectorAll("[data-category-label]").forEach(input => {
            const id = input.dataset.categoryLabel;
            if (updated[id]) updated[id] = { ...updated[id], label: input.value.trim() || updated[id].label };
          });
          const saved = Object.fromEntries(Object.entries(updated).map(([id, meta]) => [id, { label: meta.label, icon: meta.icon }]));
          const ok = await safeUpdateRoom({ categories: saved }, "分類已更新並同步給旅伴");
          if (ok) { closeModal(); render(); }
        };
      };
      renderManager();
    }


    // Live rates table: 1 unit of [code] = X TWD
    const ratesToTwd = {};
    let latestWorldRatesFromTwd = {};
    CURRENCY_LIST.forEach(c => { ratesToTwd[c.code] = c.defaultToTwd; });
    let ratesToTwdLoaded = false;


    function loadCustomCurrenciesFromStorage() {
      try {
        const raw = localStorage.getItem(CUSTOM_CURRENCIES_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          Object.values(parsed).forEach(c => {
            if (!c || !c.code) return;
            const code = String(c.code).toUpperCase().trim();
            if (!code) return;
            if (!CURRENCIES[code]) {
              CURRENCIES[code] = {
                code,
                name: cleanCurrencyText(c.name) || code,
                symbol: cleanCurrencyText(c.symbol) || (code + " "),
                defaultToTwd: Number(c.defaultToTwd) > 0 ? Number(c.defaultToTwd) : 1,
                decimals: Number(c.decimals ?? 2),
                quick: [10, 50, 100],
                isCustom: true
              };
            }
            if (Number(c.defaultToTwd) > 0) {
              ratesToTwd[code] = Number(c.defaultToTwd);
            }
          });
        }
      } catch (err) {
        console.warn("讀取自訂幣別失敗:", err);
      }
    }
    loadCustomCurrenciesFromStorage();

    function getFavoriteCurrencies() {
      try {
        const raw = localStorage.getItem(FAV_CURRENCIES_STORAGE_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr) && arr.length > 0) {
            const valid = arr
              .map(c => String(c).toUpperCase())
              .filter((c, i, self) => (CURRENCIES[c] || /^[A-Z]{3}$/.test(c)) && self.indexOf(c) === i);
            const withoutTwd = valid.filter(c => c !== "TWD");
            return ["TWD", ...withoutTwd];
          }
        }
      } catch (err) {
        console.warn("讀取常用幣別失敗:", err);
      }
      return [...DEFAULT_FAV_CURRENCIES];
    }

    function saveFavoriteCurrencies(list) {
      const clean = (list || [])
        .map(c => String(c).toUpperCase())
        .filter((c, i, self) => (CURRENCIES[c] || /^[A-Z]{3}$/.test(c)) && self.indexOf(c) === i);
      const finalList = ["TWD", ...clean.filter(c => c !== "TWD")];
      try {
        localStorage.setItem(FAV_CURRENCIES_STORAGE_KEY, JSON.stringify(finalList));
      } catch (err) {
        console.warn("儲存常用幣別失敗:", err);
      }
      return finalList;
    }

    function addFavoriteCurrency(code) {
      const upper = String(code || "").toUpperCase().trim();
      if (!CURRENCIES[upper] && !/^[A-Z]{3}$/.test(upper)) return getFavoriteCurrencies();
      const current = getFavoriteCurrencies();
      if (!current.includes(upper)) current.push(upper);
      return saveFavoriteCurrencies(current);
    }

    function removeFavoriteCurrency(code) {
      const upper = String(code || "").toUpperCase().trim();
      if (upper === "TWD") return getFavoriteCurrencies();
      const next = getFavoriteCurrencies().filter(c => c !== upper);
      return saveFavoriteCurrencies(next);
    }

    function registerCustomCurrency({ code, name, symbol, rateToTwd }) {
      const upper = String(code || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
      if (upper.length !== 3) return null;
      // 內建幣別不可被覆寫：只加入常用清單
      if (CURRENCIES[upper] && !CURRENCIES[upper].isCustom) {
        addFavoriteCurrency(upper);
        showToast(`${upper} 是內建幣別，已加入常用清單（未覆寫內建設定）`, "info");
        return upper;
      }
      const numericRate = Number(rateToTwd);
      const safeRate = numericRate > 0 ? numericRate : 1;
      const entry = {
        code: upper,
        name: cleanCurrencyText(name) || upper,
        symbol: cleanCurrencyText(symbol) || (upper + " "),
        defaultToTwd: safeRate,
        decimals: safeRate < 0.1 ? 0 : 2,
        quick: [10, 50, 100],
        isCustom: true
      };
      CURRENCIES[upper] = entry;
      ratesToTwd[upper] = safeRate;
      try {
        const raw = localStorage.getItem(CUSTOM_CURRENCIES_STORAGE_KEY);
        const map = raw ? JSON.parse(raw) : {};
        map[upper] = entry;
        localStorage.setItem(CUSTOM_CURRENCIES_STORAGE_KEY, JSON.stringify(map));
      } catch (err) {
        console.warn("儲存自訂幣別失敗:", err);
      }
      addFavoriteCurrency(upper);
      return upper;
    }

    function getCurrencyMeta(code) {
      const upper = String(code || "TWD").toUpperCase().trim();
      if (CURRENCIES[upper]) return CURRENCIES[upper];
      return {
        code: upper,
        name: upper,
        symbol: upper + " ",
        defaultToTwd: getRateToTwd(upper),
        decimals: 2,
        quick: [10, 50, 100]
      };
    }

    function buildFavoriteCurrencyOptionsHtml(selectedCode = "TWD", includeAddOption = true, compact = false) {
      const target = String(selectedCode || "TWD").toUpperCase();
      const favs = getFavoriteCurrencies();
      const options = [];
      favs.forEach(code => {
        const c = getCurrencyMeta(code);
        const suffix = !compact && code === "TWD" ? "（預設）" : "";
        const label = compact
          ? `${code} (${c.symbol.trim()})`
          : `${code} · ${escapeHtml(c.name)} (${escapeHtml(c.symbol.trim())})${suffix}`;
        options.push(`<option value="${code}" ${target === code ? "selected" : ""}>${label}</option>`);
      });
      if (target && !favs.includes(target)) {
        const c = getCurrencyMeta(target);
        const label = compact
          ? `${target} (${c.symbol.trim()})`
          : `${target} · ${escapeHtml(c.name)} (${escapeHtml(c.symbol.trim())}) [目前項目]`;
        options.push(`<option value="${target}" selected>${label}</option>`);
      }
      if (includeAddOption) {
        options.push(`<option value="__ADD_CURRENCY__">${compact ? "＋ 更多幣別..." : "＋ 新增其他常用幣別..."}</option>`);
      }
      return options.join("");
    }

    function refreshAllFavoriteCurrencySelects() {
      document.querySelectorAll('select[data-fav-currency-select="1"]').forEach(sel => {
        const currentVal = sel.value === "__ADD_CURRENCY__"
          ? (sel.dataset.prevVal || "TWD")
          : (sel.value || "TWD");
        const compact = sel.dataset.compact === "1";
        sel.innerHTML = buildFavoriteCurrencyOptionsHtml(currentVal, true, compact);
        sel.value = currentVal;
        sel.dataset.prevVal = currentVal;
      });
    }

    function openFavoriteCurrencyPicker(onSelectCurrency = null) {
      const existing = document.getElementById("fav-currency-overlay");
      if (existing) existing.remove();

      const overlay = document.createElement("div");
      overlay.id = "fav-currency-overlay";
      overlay.className = "fixed inset-0 z-[90] bg-sumi/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-label", "管理常用幣別");
      const prevFocus = document.activeElement;

      function closePicker() {
        overlay.remove();
        // 還原焦點到開啟前的元素（若該元素已被重繪移除就略過）
        if (prevFocus && prevFocus.isConnected) { try { prevFocus.focus({ preventScroll: true }); } catch (_) {} }
      }
      overlay._closePicker = closePicker;   // 供 Esc 鍵共用，確保同樣會還原焦點

      function renderPickerContent() {
        const favs = getFavoriteCurrencies();
        const availableBuiltIn = Object.values(CURRENCIES).filter(c => !favs.includes(c.code));

        overlay.innerHTML = `
          <div class="w-full max-w-lg bg-ivory border border-sand rounded-t-3xl sm:rounded-2xl shadow-float overflow-hidden max-h-[90dvh] sm:max-h-[88vh] flex flex-col animate-fade-up" onclick="event.stopPropagation()">
            <div class="sm:hidden pt-2.5 pb-1 bg-washi/80 flex justify-center shrink-0">
              <div class="w-10 h-1 rounded-full bg-sand"></div>
            </div>
            <div class="p-4 sm:p-5 border-b border-sand bg-washi/80 flex items-center justify-between gap-2 shrink-0">
              <div class="min-w-0">
                <h3 class="font-serif text-base font-bold text-sumi truncate">💱 常用幣別管理</h3>
              </div>
              <button aria-label="關閉" type="button" id="fav-cur-close" class="p-2 rounded-lg hover:bg-paper text-stone shrink-0">✕</button>
            </div>

            <div class="p-4 sm:p-5 space-y-5 overflow-y-auto text-sm">
              <!-- 1. 目前常用幣別 -->
              <div class="space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs font-bold text-sumi">目前已啟用的常用幣別（下拉選單優先顯示）</span>
                  <button type="button" id="fav-cur-reset" class="text-xs text-stone hover:text-akane-ink underline">恢復預設 (TWD/JPY/KRW)</button>
                </div>
                <div class="flex flex-wrap gap-2">
                  ${favs.map(code => {
                    const c = getCurrencyMeta(code);
                    const isDefault = code === "TWD";
                    return `
                      <span class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border ${isDefault ? "bg-indigo/10 border-indigo/30 text-indigo" : "bg-washi border-sand text-sumi"} text-xs font-medium">
                        <span class="font-mono font-bold">${code}</span>
                        <span>${escapeHtml(c.name)}</span>
                        ${isDefault
                          ? `<span class="text-xs opacity-75">預設</span>`
                          : `<button type="button" data-remove-cur="${code}" aria-label="從常用幣別移除 ${code}" class="fav-cur-remove ml-0.5 px-1.5 py-0.5 rounded hover:bg-akane/15 text-stone hover:text-akane-ink" title="從常用移除">✕</button>`}
                      </span>
                    `;
                  }).join("")}
                </div>
              </div>

              <!-- 2. 快速新增其他常用國家幣別 -->
              <div class="space-y-2">
                <div class="text-xs font-bold text-sumi">點擊快速加入其他旅遊幣別（自動支援線上即時匯率）</div>
                ${availableBuiltIn.length === 0 ? `
                  <div class="text-xs text-stone bg-washi/70 border border-dashed border-sand rounded-xl p-3 text-center">內建 15 國幣別皆已加入常用清單！</div>
                ` : `
                  <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    ${availableBuiltIn.map(c => {
                      const rate = getRateToTwd(c.code, state.room);
                      return `
                        <button type="button" data-add-cur="${c.code}" class="fav-cur-add text-left p-2.5 rounded-xl border border-sand bg-washi/60 hover:bg-paper hover:border-indigo/40 transition active:scale-[0.99]">
                          <div class="flex items-center justify-between">
                            <span class="font-mono font-bold text-xs text-indigo">${c.code}</span>
                            <span class="text-xs text-stone">${escapeHtml(c.symbol.trim())}</span>
                          </div>
                          <div class="text-xs font-medium text-sumi mt-0.5">${escapeHtml(c.name)}</div>
                          <div class="text-xs font-mono text-stone mt-0.5">1 ≈ NT$${Number(rate).toPrecision(3)}</div>
                        </button>
                      `;
                    }).join("")}
                  </div>
                `}
              </div>

              <!-- 3. 自訂其他世界幣別 -->
              <div class="p-3.5 rounded-xl bg-washi border border-sand space-y-2.5">
                <div class="text-xs font-bold text-sumi">＋ 自訂幣別</div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <input id="custom-cur-code" maxlength="3" placeholder="代碼 如 PHP" class="min-w-0 px-2.5 py-2 rounded-lg border border-sand bg-ivory text-xs font-mono uppercase" />
                  <input id="custom-cur-name" placeholder="名稱 如 披索" class="min-w-0 px-2.5 py-2 rounded-lg border border-sand bg-ivory text-xs" />
                  <input id="custom-cur-sym" placeholder="符號 如 ₱" class="min-w-0 px-2.5 py-2 rounded-lg border border-sand bg-ivory text-xs font-mono" />
                  <input id="custom-cur-rate" type="number" inputmode="decimal" step="any" min="0.00001" placeholder="1單位≈幾台幣" class="min-w-0 px-2.5 py-2 rounded-lg border border-sand bg-ivory text-xs font-mono" />
                </div>
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <button type="button" id="custom-cur-lookup" class="w-full sm:w-auto px-3 py-2 rounded-lg border border-sand bg-ivory hover:bg-paper text-xs font-medium text-indigo transition">🔍 依代碼自動查詢線上匯率</button>
                  <button type="button" id="custom-cur-submit" class="w-full sm:w-auto px-4 py-2 rounded-lg bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition">新增並加入常用</button>
                </div>
              </div>
            </div>

            <div class="p-3.5 pb-safe border-t border-sand bg-washi/60 flex justify-end shrink-0">
              <button type="button" id="fav-cur-done" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-sumi text-white text-xs font-medium hover:bg-sumi/90">完成</button>
            </div>
          </div>
        `;

        overlay.querySelector("#fav-cur-close").onclick = closePicker;
        overlay.querySelector("#fav-cur-done").onclick = closePicker;

        overlay.querySelector("#fav-cur-reset").onclick = () => {
          saveFavoriteCurrencies(DEFAULT_FAV_CURRENCIES);
          refreshAllFavoriteCurrencySelects();
          if (typeof onSelectCurrency === "function") onSelectCurrency(null, true);
          showToast("已恢復預設常用幣別（台幣、日圓、韓元）", "info");
          renderPickerContent();
        };

        overlay.querySelectorAll(".fav-cur-remove").forEach(btn => {
          btn.onclick = () => {
            const code = btn.dataset.removeCur;
            removeFavoriteCurrency(code);
            refreshAllFavoriteCurrencySelects();
            if (typeof onSelectCurrency === "function") onSelectCurrency(null, true);
            showToast(`已從常用幣別移除 ${code}`, "info");
            renderPickerContent();
          };
        });

        overlay.querySelectorAll(".fav-cur-add").forEach(btn => {
          btn.onclick = () => {
            const code = btn.dataset.addCur;
            addFavoriteCurrency(code);
            refreshAllFavoriteCurrencySelects();
            showToast(`已新增 ${code}（${getCurrencyMeta(code).name}）至常用幣別`, "success");
            if (typeof onSelectCurrency === "function") {
              onSelectCurrency(code, false);
              closePicker();
            } else {
              renderPickerContent();
            }
          };
        });

        overlay.querySelector("#custom-cur-lookup").onclick = async () => {
          const codeInput = overlay.querySelector("#custom-cur-code");
          const rateInput = overlay.querySelector("#custom-cur-rate");
          const code = (codeInput.value || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
          if (code.length !== 3) return showToast("請先輸入 3 碼英文字母幣別代碼（如 PHP）", "warn");
          await loadAllRatesToTwd();
          const r = latestWorldRatesFromTwd[code];
          if (typeof r === "number" && r > 0) {
            const toTwd = Number((1 / r).toPrecision(5));
            rateInput.value = toTwd;
            showToast(`查到即時匯率：1 ${code} ≈ NT$${toTwd}`, "success");
          } else {
            showToast(`查無 ${code} 的即時匯率，請手動輸入約略台幣匯率`, "warn");
          }
        };

        overlay.querySelector("#custom-cur-submit").onclick = async () => {
          const code = (overlay.querySelector("#custom-cur-code").value || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
          const name = overlay.querySelector("#custom-cur-name").value.trim() || code;
          const symbol = overlay.querySelector("#custom-cur-sym").value.trim() || (code + " ");
          let rateVal = Number(overlay.querySelector("#custom-cur-rate").value);
          if (code.length !== 3) return showToast("請輸入正確的 3 碼幣別代碼（例如 PHP、NZD）", "warn");
          if (!(rateVal > 0)) {
            await loadAllRatesToTwd();
            const liveR = latestWorldRatesFromTwd[code];
            if (typeof liveR === "number" && liveR > 0) {
              rateVal = Number((1 / liveR).toPrecision(5));
            } else {
              return showToast("請輸入 1 單位約等於多少台幣（或點自動查匯率）", "warn");
            }
          }
          const added = registerCustomCurrency({ code, name, symbol, rateToTwd: rateVal });
          if (added) {
            refreshAllFavoriteCurrencySelects();
            showToast(`已新增自訂常用幣別 ${added}（${name}）`, "success");
            if (typeof onSelectCurrency === "function") {
              onSelectCurrency(added, false);
              closePicker();
            } else {
              renderPickerContent();
            }
          }
        };

        // 每次（重）繪後把焦點放回浮層內第一個可操作元素，鍵盤與讀屏使用者才不會掉到頁面最上方
        const firstFocusable = overlay.querySelector(FOCUSABLE_SELECTOR);
        if (firstFocusable) { try { firstFocusable.focus({ preventScroll: true }); } catch (_) {} }
      }

      overlay.onclick = closePicker;
      document.body.appendChild(overlay);
      renderPickerContent();
    }
    window.openFavoriteCurrencyPicker = openFavoriteCurrencyPicker;

    async function loadAllRatesToTwd(forceRefresh = false) {
      if (ratesToTwdLoaded && !forceRefresh) return ratesToTwd;
      try {
        const res = await fetch("https://open.er-api.com/v6/latest/TWD");
        if (res.ok) {
          const json = await res.json();
          if (json && json.result === "success" && json.rates) {
            latestWorldRatesFromTwd = json.rates;
            Object.values(CURRENCIES).forEach(c => {
              const r = json.rates[c.code];
              if (typeof r === "number" && r > 0) {
                ratesToTwd[c.code] = c.code === "TWD" ? 1 : Number((1 / r).toPrecision(5));
              }
            });
            ratesToTwdLoaded = true;
            return ratesToTwd;
          }
        }
      } catch (err) {
        console.warn("Primary TWD rates table failed, trying fallback:", err);
      }

      try {
        const res2 = await fetch("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/twd.json");
        if (res2.ok) {
          const json2 = await res2.json();
          if (json2 && json2.twd) {
            Object.entries(json2.twd).forEach(([k, v]) => {
              if (typeof v === "number" && v > 0) latestWorldRatesFromTwd[k.toUpperCase()] = v;
            });
            Object.values(CURRENCIES).forEach(c => {
              const r = json2.twd[c.code.toLowerCase()];
              if (typeof r === "number" && r > 0) {
                ratesToTwd[c.code] = c.code === "TWD" ? 1 : Number((1 / r).toPrecision(5));
              }
            });
            ratesToTwdLoaded = true;
            return ratesToTwd;
          }
        }
      } catch (err2) {
        console.warn("Fallback TWD rates table failed, using defaults:", err2);
      }
      return ratesToTwd;
    }

    const rateCache = {};

    async function fetchLiveExchangeRate(fromCode, toCode = "TWD", forceRefresh = false) {
      const from = (fromCode || "JPY").toUpperCase();
      const to = (toCode || "TWD").toUpperCase();
      if (from === to) {
        return { rate: 1, updatedAt: new Date().toISOString(), source: "同幣別 (1:1)" };
      }

      const cacheKey = `${from}_${to}`;
      if (!forceRefresh && rateCache[cacheKey] && (Date.now() - rateCache[cacheKey].ts < 10 * 60 * 1000)) {
        return rateCache[cacheKey].data;
      }

      try {
        const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`);
        if (res.ok) {
          const json = await res.json();
          if (json && json.result === "success" && json.rates && typeof json.rates[to] === "number") {
            const cleanRate = Number(json.rates[to].toPrecision(5));
            const result = { rate: cleanRate, updatedAt: new Date().toISOString(), source: "open.er-api.com" };
            rateCache[cacheKey] = { ts: Date.now(), data: result };
            return result;
          }
        }
      } catch (err) {
        console.warn("Primary rate API failed, trying fallback:", err);
      }

      try {
        const fLower = from.toLowerCase();
        const tLower = to.toLowerCase();
        const res2 = await fetch(`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(fLower)}.json`);
        if (res2.ok) {
          const json2 = await res2.json();
          if (json2 && json2[fLower] && typeof json2[fLower][tLower] === "number") {
            const cleanRate = Number(json2[fLower][tLower].toPrecision(5));
            const result = { rate: cleanRate, updatedAt: new Date().toISOString(), source: "currency-api (備援)" };
            rateCache[cacheKey] = { ts: Date.now(), data: result };
            return result;
          }
        }
      } catch (err2) {
        console.warn("Fallback rate API failed:", err2);
      }

      throw new Error("無法連線至線上匯率伺服器，請檢查網路或手動輸入匯率");
    }

    function formatMoney(amount, currencyCode = "JPY") {
      const meta = getCurrencyMeta(currencyCode);
      const num = Number.isFinite(Number(amount)) ? Number(amount) : 0;
      const formatted = num.toLocaleString("zh-TW", {
        minimumFractionDigits: 0,
        maximumFractionDigits: meta.decimals
      });
      return `${meta.symbol}${formatted}`;
    }


    function getRoomRate(room) {
      if (!room) return 0.215;
      if (getRoomCurrency(room) === getRoomBaseCurrency(room)) return 1;
      return Number(room.exchangeRate ?? room.jpyRate ?? CURRENCIES[getRoomCurrency(room)]?.defaultToTwd ?? 1);
    }
    function getItemCurrency(item, room = state.room) {
      const c = (item?.costCurrency || "").toUpperCase().trim();
      if (c && (CURRENCIES[c] || /^[A-Z]{3}$/.test(c))) return c;
      return getRoomCurrency(room);
    }

    function getRateToTwd(currencyCode, room = state.room) {
      const c = (currencyCode || "TWD").toUpperCase().trim();
      if (c === "TWD") return 1;
      if (room && c === getRoomCurrency(room) && getRoomBaseCurrency(room) === "TWD") {
        return getRoomRate(room);
      }
      if (typeof ratesToTwd[c] === "number" && ratesToTwd[c] > 0) return ratesToTwd[c];
      if (CURRENCIES[c]?.defaultToTwd) return Number(CURRENCIES[c].defaultToTwd);
      const liveWorldRate = latestWorldRatesFromTwd[c];
      if (typeof liveWorldRate === "number" && liveWorldRate > 0) {
        return Number((1 / liveWorldRate).toPrecision(5));
      }
      return 1;
    }

    function convertAmountToTwd(amount, currencyCode, room = state.room) {
      return Number(amount || 0) * getRateToTwd(currencyCode, room);
    }

    function convertAmountToBase(amount, currencyCode, room = state.room) {
      const base = getRoomBaseCurrency(room);
      const from = (currencyCode || getRoomCurrency(room)).toUpperCase();
      if (from === base) return Number(amount || 0);
      if (room && from === getRoomCurrency(room)) return Number(amount || 0) * getRoomRate(room);
      const twd = convertAmountToTwd(amount, from, room);
      if (base === "TWD") return twd;
      const baseToTwd = getRateToTwd(base, room);
      return baseToTwd > 0 ? twd / baseToTwd : twd;
    }

    function convertAmountToRoomCurrency(amount, currencyCode, room = state.room) {
      const roomCur = getRoomCurrency(room);
      const from = (currencyCode || roomCur).toUpperCase();
      if (from === roomCur) return Number(amount || 0);
      const twd = convertAmountToTwd(amount, from, room);
      const roomToTwd = getRateToTwd(roomCur, room);
      return roomToTwd > 0 ? twd / roomToTwd : twd;
    }

    function getCurrencyBreakdown(items, room = state.room) {
      const map = {};
      (items || []).forEach(it => {
        const amt = getItemCost(it);
        if (amt <= 0) return;
        const c = getItemCurrency(it, room);
        map[c] = (map[c] || 0) + amt;
      });
      return map;
    }

    // =========================================================================
    // 3. CONSTANTS & CATEGORY / STATUS / ROLE DEFINITIONS
    // =========================================================================





    // =========================================================================
    // 4. APPLICATION STATE & RESPONSIVE BREAKPOINT TRACKER
    // =========================================================================
    function getViewportTier() {
      const w = window.innerWidth || 1024;
      if (w < 768) return "mobile";
      if (w < 1024) return "tablet";
      return "desktop";
    }

    const state = {
      view: "loading", // 'loading' | 'login' | 'lobby' | 'workspace'
      viewportTier: getViewportTier(),
      mobileHeaderMenuOpen: false,
      isDemoMode: false,
      demoSimulatedRole: "owner",
      user: null,
      authError: null,
      pendingInviteCode: new URLSearchParams(window.location.search).get("room")?.trim().toUpperCase() || "",
      // 純淨手機旅伴模式：當網址含 ?mode=mobile 或以手機 PWA 獨立 App 開啟時自動啟用
      isCompanionPage: /(?:^|\/)companion\.html$/i.test(window.location.pathname),
      isPublicGuest: false,
      pendingCompanionToken: new URLSearchParams(window.location.search).get("share")?.trim() || "",
      publishedCompanionVersion: "",
      isPureMobileMode:
        /(?:^|\/)companion\.html$/i.test(window.location.pathname) ||
        new URLSearchParams(window.location.search).get("mode")?.toLowerCase() === "mobile" ||
        window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
        window.navigator?.standalone === true,

      // Lobby
      recentRooms: [],
      lobbyLoading: false,

      // Active Workspace
      roomId: null,
      room: null,
      unsubRoom: null,
      activeTab: "dashboard", // 'dashboard' | 'mobile' | 'members' | 'owner'
      checkedAutoRateRoomId: null,
      pendingLiveRateOffer: null,

      // Dashboard Filters & Split-bill state
      selectedDay: 0,
      filterCategory: "all",
      filterStatus: "all",
      searchQuery: "",
      splitCount: null,

      // Mobile Guide State
      syncStatus: "live", // 'live' 已與伺服器同步 | 'pending' 本機修改尚未送出 | 'cache' 尚未連上伺服器（顯示的可能是舊資料）
      mobileDay: 1,
      mobileSubView: "itinerary", // 'itinerary' | 'tickets' | 'converter'
      convCurrency: null,
      convRate: null,
      convRateSource: "",
      convForeign: 10000,
      lastStampedId: null,

      // Owner Console State
      selectedRawDocId: null,
      memberEmails: {},
      unsubMemberEmails: null,
      memberEmailsRoomId: null,
      demoRoomsMap: {},
      checksCollapsed: true,
    };

    // Listen for responsive breakpoint transitions (Mobile <-> Tablet <-> Desktop)
    // 解除飛航模式／斷線時主動刷新，離線橫幅與「同步打卡」按鈕才會跟上
    window.addEventListener("online", () => { if (state.view === "workspace") render(); });
    window.addEventListener("offline", () => { if (state.view === "workspace") render(); });

    let resizeRaf = null;
    window.addEventListener("resize", () => {
      if (resizeRaf) cancelAnimationFrame(resizeRaf);
      resizeRaf = requestAnimationFrame(() => {
        const nextTier = getViewportTier();
        if (nextTier !== state.viewportTier) {
          state.viewportTier = nextTier;
          state.mobileHeaderMenuOpen = false;
          if (nextTier === "desktop" && !state.isPureMobileMode && state.mobileSubView === "converter") state.mobileSubView = "itinerary";
          if (state.view === "workspace") render();
        }
      });
    }, { passive: true });

    // Kick off background fetch for world TWD rates table on load
    loadAllRatesToTwd().then(() => { if (state.view === "workspace") render(); });

    // =========================================================================
    // 5. DATE-SCOPED PERMISSION HELPERS
    // =========================================================================
    function getAllRoomDays(room = state.room) {
      const maxDays = Math.max(1, Number(room?.daysCount || 5));
      return Array.from({ length: maxDays }, (_, i) => i + 1);
    }

    function getMyRole() {
      if (state.isPublicGuest) return "viewer";
      if (!state.room || !state.user) return "viewer";
      if (state.isDemoMode) return state.demoSimulatedRole;
      if (state.room.ownerUid === state.user.uid) return "owner";
      return state.room.members?.[state.user.uid]?.role || "viewer";
    }

    function isOwner() {
      return getMyRole() === "owner";
    }

    function getAllowedDaysForMember(uid, room = state.room) {
      if (!room) return [];
      const allDays = getAllRoomDays(room);
      const maxDays = allDays.length;

      let role = "viewer";
      let memberObj = room.members?.[uid] || null;
      if (state.isDemoMode && uid === state.user?.uid) {
        role = state.demoSimulatedRole;
        if (role === "editor") {
          // 單機模式下 members["demo_owner_uid"] 永遠存在：模擬編輯者時一律改讀「編輯者成員」的權限設定
          memberObj = Object.values(room.members || {}).find(m => m.role === "editor") || null;
        }
      } else if (room.ownerUid === uid) {
        role = "owner";
      } else {
        role = memberObj?.role || "viewer";
      }

      if (role === "owner") return allDays;
      if (role !== "editor") return [];

      if (memberObj && memberObj.customDaysEnabled === true && Array.isArray(memberObj.allowedDays)) {
        return Array.from(new Set(memberObj.allowedDays.map(Number).filter(d => d >= 1 && d <= maxDays))).sort((a, b) => a - b);
      }

      if (room.restrictEditorDays === true) {
        const raw = Array.isArray(room.editorAllowedDays) ? room.editorAllowedDays : [];
        return Array.from(new Set(raw.map(Number).filter(d => d >= 1 && d <= maxDays))).sort((a, b) => a - b);
      }

      return allDays;
    }

    function getMyAllowedDays() {
      if (!state.room || !state.user) return [];
      return getAllowedDaysForMember(state.user.uid, state.room);
    }

    function canEditItems() {
      const r = getMyRole();
      return r === "owner" || r === "editor";
    }

    // 主控校對後台：主控者與共同編輯者可進入，僅限檢視者完全隱藏
    function canAccessOwnerConsole() {
      const r = getMyRole();
      return r === "owner" || r === "editor";
    }

    function canEditDay(dayNum) {
      const r = getMyRole();
      if (r === "owner") return true;
      if (r !== "editor") return false;
      return getMyAllowedDays().includes(Number(dayNum));
    }

    function canEditAnyDay() {
      return getMyAllowedDays().length > 0;
    }


    // =========================================================================
    // 6. GENERAL UTILITIES
    // =========================================================================
    function showToast(message, type = "info") {
      const container = document.getElementById("toast-container");
      const el = document.createElement("div");
      const styles = {
        info: "bg-sumi text-washi border-sumi",
        success: "bg-matcha text-white border-matcha",
        error: "bg-akane-ink text-white border-akane-ink",
        warn: "bg-amber-ink text-white border-amber-ink"
      };
      el.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-float border text-sm font-medium flex items-center justify-between gap-3 animate-fade-up ${styles[type] || styles.info}`;
      el.innerHTML = `<span>${escapeHtml(message)}</span>`;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = "0";
        el.style.transition = "opacity 0.25s ease";
        setTimeout(() => el.remove(), 260);
      }, 3500);
    }


    async function copyToClipboard(text, label = "已複製到剪貼簿") {
      // 優先用現代 Clipboard API（需要 https 或 localhost）；失敗或不支援才退回隱藏 textarea + execCommand
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(String(text));
          showToast(label, "success");
          return;
        }
      } catch (_) { /* 退回舊作法 */ }
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        if (document.execCommand("copy")) showToast(label, "success");
        else showToast("複製失敗，請手動選取複製", "error");
      } catch {
        showToast("複製失敗，請手動選取複製", "error");
      }
      ta.remove();
    }

    // 8 碼、32 字元集（約 1.1 兆種），以 crypto 產生；256 可被 32 整除，故取低 5 位元不會有偏差
    function generateRoomCode() {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, b => chars[b & 31]).join("");
    }

    function newId(prefix = "it_") {
      return prefix + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 16) : Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
    }

    // H4：LINE / Facebook / Instagram 等內嵌瀏覽器不允許 Google OAuth
    function isInAppBrowser() {
      return /Line\/|FBAN|FBAV|Instagram|MicroMessenger|; wv\)/i.test(navigator.userAgent || "");
    }







    // =========================================================================
    // 相鄰行程的「移動區間」：行前檢查（移動緩衝）與手機時間軸共用同一份資料
    // 注意：這裡的分鐘數是「前一站結束 → 下一站開始」的行程間隔，不是路線規劃算出的實際車程。
    // buildOfflineMobileCompanionHtml 會用 toString() 把這幾個函式原封不動帶進離線單檔。
    // =========================================================================








    // =========================================================================
    // 今日路線（Google Maps 多點路線）與行事曆匯出（.ics）
    // 皆為純函式，離線單檔以 toString() 共用同一份實作。
    // =========================================================================


    // RFC 5545：每行最多 75 個 octet（UTF-8），續行以一個空白開頭
    function icsFold(line) {
      const enc = new TextEncoder();
      if (enc.encode(line).length <= 75) return line;
      const out = [];
      let cur = "", bytes = 0;
      for (const ch of line) {
        const b = enc.encode(ch).length;
        if (bytes + b > 75) { out.push(cur); cur = " "; bytes = 1; }
        cur += ch; bytes += b;
      }
      out.push(cur);
      return out.join("\r\n");
    }

    // room: { roomId, title, startDate, items[] }；dayFilter 為 null 代表整趟行程
    // 行程時間不帶時區（floating time），匯入後會顯示成當地時鐘上輸入的時間。
    // 回傳 null 代表缺少有效的出發日期或沒有可匯出的行程。
    function buildIcsCalendar(room, dayFilter = null) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(room.startDate || ""));
      if (!m) return null;
      const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      const p2 = (n) => String(n).padStart(2, "0");
      const dateOf = (dayNum, plusDays = 0) => {
        const d = new Date(base + (Number(dayNum) - 1 + plusDays) * 86400000);
        return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`;
      };
      const stamp = (() => {
        const n = new Date();
        return `${n.getUTCFullYear()}${p2(n.getUTCMonth() + 1)}${p2(n.getUTCDate())}T${p2(n.getUTCHours())}${p2(n.getUTCMinutes())}${p2(n.getUTCSeconds())}Z`;
      })();
      const items = (room.items || [])
        .filter(it => dayFilter === null || Number(it.day) === Number(dayFilter))
        .sort((a, b) => (Number(a.day) - Number(b.day)) || ((timeToMinutes(a.startTime) ?? -1) - (timeToMinutes(b.startTime) ?? -1)));
      if (!items.length) return null;

      const lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TabiNote//Travel Planner//ZH", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
        "X-WR-CALNAME:" + icsEscape(room.title || "旅行手帳")
      ];
      const catLabel = Object.fromEntries(Object.entries(getRoomCategoryMeta(room)).map(([id, meta]) => [id, meta.label]));
      const statusLabel = { confirmed: "已確認", pending: "待預約", onsite: "現場購票" };
      items.forEach(it => {
        const s0 = timeToMinutes(it.startTime);
        const dayNum = Number(it.day) || 1;
        lines.push("BEGIN:VEVENT");
        lines.push(`UID:${String(it.id).replace(/[^\w.-]/g, "")}-${String(room.roomId || "room").replace(/[^\w.-]/g, "")}@tabinote`);
        lines.push("DTSTAMP:" + stamp);
        if (s0 === null) {
          lines.push(`DTSTART;VALUE=DATE:${dateOf(dayNum)}`, `DTEND;VALUE=DATE:${dateOf(dayNum, 1)}`);
        } else {
          let e0 = timeToMinutes(it.endTime);
          if (e0 === null || e0 === s0) e0 = s0 + (DEFAULT_DURATION_MINS[normalizeRoomCategory(it.category)] || 60);
          else if (e0 < s0) e0 += 1440;   // 跨午夜（例如 23:30 → 06:10）
          const fmt = (mins) => `${dateOf(dayNum, Math.floor(mins / 1440))}T${p2(Math.floor((mins % 1440) / 60))}${p2(mins % 60)}00`;
          lines.push("DTSTART:" + fmt(s0), "DTEND:" + fmt(e0));
        }
        lines.push("SUMMARY:" + icsEscape(it.title || "（未命名行程）"));
        const loc = String(it.location || "").trim();
        if (loc) lines.push("LOCATION:" + icsEscape(loc));
        const desc = [];
        desc.push(`Day ${dayNum}・${catLabel[normalizeRoomCategory(it.category)] || "行程"}・${statusLabel[it.status] || "現場購票"}`);
        if (it.bookingRef) desc.push("預約代號：" + it.bookingRef);
        if (Number(it.cost) > 0) desc.push(`預估花費：${it.costCurrency || ""} ${Number(it.cost).toLocaleString("en-US")}`.replace("  ", " "));
        if (it.notes) desc.push("備註：" + it.notes);
        if (loc) desc.push("地圖：https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(loc));
        lines.push("DESCRIPTION:" + icsEscape(desc.join("\n")));
        lines.push("CATEGORIES:" + icsEscape(catLabel[normalizeRoomCategory(it.category)] || "行程"));
        lines.push("STATUS:" + (it.status === "pending" ? "TENTATIVE" : "CONFIRMED"));
        lines.push("END:VEVENT");
      });
      lines.push("END:VCALENDAR");
      return lines.map(icsFold).join("\r\n") + "\r\n";
    }

    // 把房間資料整理成純資料，供離線單檔與 .ics 共用
    function toPlainItems(room) {
      return (room.items || []).map(it => ({
        id: it.id,
        day: Number(it.day || 1),
        startTime: it.startTime || "",
        endTime: it.endTime || "",
        title: it.title || "",
        location: it.location || "",
        category: normalizeRoomCategory(it.category),
        cost: getItemCost(it),
        costCurrency: getItemCurrency(it, room),
        status: it.status || "onsite",
        bookingRef: it.bookingRef || "",
        notes: it.notes || "",
        checked: isItemChecked(it)
      }));
    }

    function buildTripChecks(r, items, conflicts, totalBase, budgetBase) {
      const maxDays = Number(r.daysCount || 5);
      const base = getRoomBaseCurrency(r);
      const warns = detectScheduleWarnings(items);
      const implied = warns.filter(w => w.type === "implied");
      const tight = warns.filter(w => w.type === "tight");
      const emptyDays = [];
      for (let d = 1; d <= maxDays; d++) if (!items.some(it => Number(it.day) === d)) emptyDays.push(d);
      const outOfRange = items.filter(it => !(Number(it.day) >= 1 && Number(it.day) <= maxDays));
      const startOk = Boolean(r.startDate) && !Number.isNaN(new Date(r.startDate).getTime());
      const pending = items.filter(it => it.status === "pending");
      const noRef = items.filter(it => it.status === "confirmed" && !(it.bookingRef || "").trim());
      const noLoc = items.filter(it => !(it.location || "").trim());
      const pct = Math.round((totalBase / Math.max(1, budgetBase)) * 100);
      const overlapCount = conflicts.length + implied.length;
      const checks = [];
      checks.push(!startOk
        ? { level: "bad", label: "日期核對", detail: "尚未設定有效的出發日期" }
        : outOfRange.length > 0
          ? { level: "bad", label: "日期核對", detail: `${outOfRange.length} 項行程的 Day 超出 1–${maxDays} 天範圍` }
          : { level: "ok", label: "日期核對", detail: `${r.startDate} 起共 ${maxDays} 天` });
      checks.push({
        level: budgetLevel(totalBase, budgetBase),
        label: "預算控管",
        detail: `已規劃 ${formatMoney(totalBase, base)} / 預算 ${formatMoney(budgetBase, base)}（${pct}%）`
      });
      checks.push(pending.length > 0
        ? { level: "warn", label: "預約狀態", detail: `${pending.length} 項待預約`, action: "status:pending" }
        : { level: "ok", label: "預約狀態", detail: "沒有待預約項目" });
      if (noRef.length > 0) checks.push({ level: "warn", label: "預約代號", detail: `${noRef.length} 項已確認但未填代號`, action: "status:confirmed" });
      checks.push(overlapCount > 0
        ? { level: "bad", label: "時段衝突", detail: `${conflicts.length} 組明確重疊` + (implied.length ? `、${implied.length} 組依預設時長推算可能重疊` : ""), action: conflicts[0] ? `conflict:${conflicts[0].day}` : `day:${implied[0]?.day || 1}` }
        : { level: "ok", label: "時段衝突", detail: "沒有重疊" });
      if (tight.length > 0) checks.push({ level: "warn", label: "移動緩衝", detail: `${tight.length} 處相鄰行程地點不同且間隔不足 ${TRANSIT_TIGHT_MINS} 分鐘`, action: `day:${tight[0].day}` });
      if (emptyDays.length > 0) checks.push({ level: "warn", label: "空白天數", detail: emptyDays.map(d => `Day ${d}`).join("、") + " 尚無行程", action: `day:${emptyDays[0]}` });
      if (noLoc.length > 0) checks.push({ level: "warn", label: "地點", detail: `${noLoc.length} 項未填地點，無法產生地圖連結` });
      return checks;
    }

    function renderTripChecksPanel(checks) {
      const issues = checks.filter(c => c.level !== "ok").length;
      const icon = { ok: "✓", warn: "⚠️", bad: "✗" };
      const color = { ok: "text-matcha", warn: "text-amber-ink", bad: "text-akane-ink" };
      return `
        <details id="trip-checks" class="p-4 rounded-2xl bg-ivory border border-sand shadow-editorial" ${(!state.checksCollapsed && issues > 0) ? "open" : ""}>
          <summary class="cursor-pointer text-xs font-bold text-sumi flex items-center justify-between gap-2">
            <span>🧭 行前檢查</span>
            <span class="${issues > 0 ? "text-akane-ink" : "text-matcha"} font-medium">${issues > 0 ? `${issues} 項需注意` : "全部通過"}</span>
          </summary>
          <div class="mt-3 space-y-2">
            ${checks.map(c => `
              <div class="flex items-start gap-2 text-xs">
                <span class="${color[c.level]} font-bold w-4 shrink-0">${icon[c.level]}</span>
                <div class="min-w-0 flex-1 break-words"><span class="font-medium text-sumi">${c.label}</span><span class="text-stone">：${escapeHtml(c.detail)}</span></div>
                ${c.action ? `<button type="button" data-check-action="${c.action}" class="btn-check-action shrink-0 px-2 py-1 rounded-lg bg-indigo/10 text-indigo hover:bg-indigo/15 font-medium transition">${c.action.startsWith("conflict:") ? "前往衝突" : c.label === "移動緩衝" ? "查看空檔" : "查看"}</button>` : ""}
              </div>
            `).join("")}
          </div>
        </details>
      `;
    }

    function renderPriorityTasks(items, conflicts) {
      const scheduleWarnings = detectScheduleWarnings(items);
      const implied = scheduleWarnings.filter(w => w.type === "implied");
      const tight = scheduleWarnings.filter(w => w.type === "tight");
      const pending = items.filter(item => item.status === "pending");
      const unnumbered = items.filter(item => item.status === "confirmed" && !(item.bookingRef || "").trim());
      const noLocation = items.filter(item => !(item.location || "").trim());
      const tasks = [];
      if (conflicts.length || implied.length) {
        const first = conflicts[0] || implied[0];
        tasks.push({ icon: "🕒", title: "調整行程時間", detail: `${conflicts.length + implied.length} 組時間重疊或可能重疊 · Day ${first.day}`, action: `conflict:${first.day}`, tone: "border-akane/25 bg-akane/5" });
      }
      if (tight.length) {
        const first = tight[0];
        tasks.push({ icon: "🧭", title: "確認移動時間", detail: `Day ${first.day}：${first.a.title} → ${first.b.title}，只有 ${formatTransitMins(first.gap)} 空檔`, action: `day:${first.day}`, tone: "border-amber/35 bg-amber/5" });
      }
      if (pending.length || unnumbered.length) {
        tasks.push({ icon: "🎫", title: "完成預約資料", detail: `${pending.length ? `${pending.length} 項待預約` : ""}${pending.length && unnumbered.length ? " · " : ""}${unnumbered.length ? `${unnumbered.length} 項已確認但缺代號` : ""}`, action: `status:${pending.length ? "pending" : "confirmed"}`, tone: "border-indigo/20 bg-indigo/5" });
      }
      if (noLocation.length) tasks.push({ icon: "📍", title: "補上行程地點", detail: `${noLocation.length} 項缺少地點，無法開啟地圖或查天氣`, action: `location:${noLocation[0].day}`, tone: "border-sand bg-washi" });
      return `
        <section class="rounded-2xl border border-sand bg-ivory p-4 sm:p-5 shadow-editorial" aria-labelledby="priority-tasks-title">
          <div class="flex items-center justify-between gap-3">
            <div>
              <h2 id="priority-tasks-title" class="font-serif text-base sm:text-lg font-bold text-sumi">先處理這些</h2>
              <p class="mt-0.5 text-xs text-stone">把會影響出發安排的項目集中在這裡。</p>
            </div>
            <span class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${tasks.length ? "bg-amber/15 text-amber-ink" : "bg-matcha/10 text-matcha"}">${tasks.length ? `${tasks.length} 項` : "目前順暢"}</span>
          </div>
          ${tasks.length ? `<ul class="mt-3 space-y-2">${tasks.map(task => `
            <li class="flex items-center gap-3 rounded-xl border ${task.tone} px-3 py-2.5">
              <span aria-hidden="true" class="text-base">${task.icon}</span>
              <div class="min-w-0 flex-1">
                <div class="text-xs font-bold text-sumi">${escapeHtml(task.title)}</div>
                <div class="mt-0.5 text-xs text-stone break-words">${escapeHtml(task.detail)}</div>
              </div>
              <button type="button" data-check-action="${task.action}" class="btn-check-action shrink-0 rounded-lg bg-indigo/10 px-3 py-2 text-xs font-medium text-indigo hover:bg-indigo/15">處理</button>
            </li>`).join("")}</ul>` : `<p class="mt-3 rounded-xl bg-matcha/5 px-3 py-3 text-xs text-matcha">目前沒有時間衝突或待預約項目。</p>`}
        </section>`;
    }

    function getConflictResolution(conflict) {
      const aRange = itemEffectiveRange(conflict?.a);
      const bRange = itemEffectiveRange(conflict?.b);
      if (!conflict || !aRange || !bRange) return null;
      const distinctLocations = conflict.a.location && conflict.b.location && conflict.a.location.trim() !== conflict.b.location.trim();
      const buffer = distinctLocations ? TRANSIT_TIGHT_MINS : 0;
      const start = aRange.e + buffer;
      const duration = Math.max(30, bRange.e - bRange.s);
      if (start + duration > 1440) return null;
      return { start: minutesToTime(start), end: minutesToTime(start + duration), buffer };
    }

    function computeNextStopId(dayItems, room, dayNum) {
      if (!room?.startDate) return null;
      const p = String(room.startDate).split("-").map(Number);
      if (p.length < 3 || p.some(Number.isNaN)) return null;
      const target = new Date(p[0], p[1] - 1, p[2] + Number(dayNum) - 1);
      const now = new Date();
      if (target.getFullYear() !== now.getFullYear() || target.getMonth() !== now.getMonth() || target.getDate() !== now.getDate()) return null;
      const nowMins = now.getHours() * 60 + now.getMinutes();
      const next = dayItems.find(it => {
        if (isItemChecked(it)) return false;
        const rg = itemEffectiveRange(it);
        return rg && rg.e > nowMins;
      });
      return next ? next.id : null;
    }

    function getTripTodayDayNumber(room, maxDays) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(room?.startDate || ""));
      if (!match) return null;
      const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
      const now = new Date();
      const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      const day = Math.floor((today - start) / 86400000) + 1;
      return day >= 1 && day <= Number(maxDays) ? day : null;
    }

    function getMobileNowNext(dayItems, room, dayNum) {
      if (!room?.startDate) return { kind: "upcoming", item: dayItems.find(it => !isItemChecked(it)) || null, following: null };
      const p = String(room.startDate).split("-").map(Number);
      if (p.length < 3 || p.some(Number.isNaN)) return { kind: "upcoming", item: dayItems.find(it => !isItemChecked(it)) || null, following: null };
      const target = new Date(p[0], p[1] - 1, p[2] + Number(dayNum) - 1);
      const now = new Date();
      const isToday = target.getFullYear() === now.getFullYear() && target.getMonth() === now.getMonth() && target.getDate() === now.getDate();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const isPast = target < today;
      const nowMins = now.getHours() * 60 + now.getMinutes();
      const unfinished = dayItems.filter(it => !isItemChecked(it));
      if (!isToday) return { kind: isPast ? "past" : "upcoming", item: unfinished[0] || null, following: unfinished[1] || null };
      const current = unfinished.find(it => {
        const range = itemEffectiveRange(it);
        return range && range.s <= nowMins && range.e > nowMins;
      });
      if (current) {
        const following = unfinished.find(it => it.id !== current.id && (timeToMinutes(it.startTime) ?? 0) > nowMins) || null;
        return { kind: "current", item: current, following };
      }
      const next = unfinished.find(it => {
        const range = itemEffectiveRange(it);
        return range && range.e > nowMins;
      });
      return next
        ? { kind: "next", item: next, following: unfinished.find(it => it.id !== next.id && (timeToMinutes(it.startTime) ?? 0) > (timeToMinutes(next.startTime) ?? 0)) || null }
        : { kind: "done", item: null, following: null };
    }


    function getLocalCheckedMap(roomId) {
      try {
        const raw = localStorage.getItem(`tabinote_local_check_${roomId}`);
        return raw ? JSON.parse(raw) : {};
      } catch { return {}; }
    }
    function saveLocalCheckedMap(roomId, map) {
      try { localStorage.setItem(`tabinote_local_check_${roomId}`, JSON.stringify(map)); } catch (_) {}
    }
    // baseline：本機尚無紀錄時，以房間內目前的打卡狀態為基準再反轉（否則已打卡的項目第一次「取消」會變成「再蓋一次」）
    function toggleLocalChecked(roomId, itemId, baseline = false) {
      const map = getLocalCheckedMap(roomId);
      const cur = itemId in map ? Boolean(map[itemId]) : Boolean(baseline);
      map[itemId] = !cur;
      saveLocalCheckedMap(roomId, map);
      return map[itemId];
    }
    function setLocalChecked(roomId, itemId, value) {
      const map = getLocalCheckedMap(roomId);
      if (value === null) delete map[itemId]; else map[itemId] = Boolean(value);
      saveLocalCheckedMap(roomId, map);
    }
    // 本機打卡紀錄對所有角色一律生效：檢視者、被鎖定的日期，以及主控者／編輯者離線時的暫存打卡
    function isItemChecked(item) {
      const localMap = getLocalCheckedMap(state.roomId);
      return item.id in localMap ? Boolean(localMap[item.id]) : Boolean(item.checked);
    }
    function isOfflineNow() { return state.syncStatus === "cache" || !navigator.onLine; }
    // 已恢復連線且有未同步的本機暫存時，點擊的實際動作是「把本機狀態推上雲端」，按鈕文字必須如實顯示
    function pendingSyncAction(item) {
      if (!hasPendingCheckSync(item) || isOfflineNow()) return null;
      const localMap = getLocalCheckedMap(state.roomId);
      return localMap[item.id] ? "同步「済」打卡" : "同步「取消打卡」";
    }
    // 有編輯權限的角色離線蓋章後，本機暫存與伺服器不同＝尚未同步給旅伴
    function hasPendingCheckSync(item) {
      if (!state.roomId || getMyRole() === "viewer" || !canEditDay(item.day)) return false;
      const localMap = getLocalCheckedMap(state.roomId);
      return item.id in localMap && Boolean(localMap[item.id]) !== Boolean(item.checked);
    }
    // 可編輯的項目上，本機暫存一旦與伺服器一致就清掉，避免之後別人改了狀態卻被本機覆寫蓋住
    function pruneLocalChecked(room) {
      if (!state.roomId || !room) return;
      const map = getLocalCheckedMap(state.roomId);
      let changed = false;
      const canEditAny = getMyRole() !== "viewer";
      (room.items || []).forEach(it => {
        // 檢視者／被鎖定日期的本機打卡是「個人打卡」，要一直保留；只清理可編輯項目上已與伺服器一致的暫存
        if (!canEditAny || !canEditDay(it.day)) return;
        if (it.id in map && Boolean(map[it.id]) === Boolean(it.checked)) { delete map[it.id]; changed = true; }
      });
      if (changed) saveLocalCheckedMap(state.roomId, map);
    }

    function getCachedRooms(uid) {
      try {
        const raw = localStorage.getItem(`tabinote_recent_${uid}`);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch { return []; }
    }
    function upsertCachedRoom(uid, entry) {
      if (!uid || !entry?.roomId) return;
      const list = getCachedRooms(uid).filter(r => r.roomId !== entry.roomId);
      list.unshift(entry);
      localStorage.setItem(`tabinote_recent_${uid}`, JSON.stringify(list.slice(0, 20)));
    }
    function removeCachedRoom(uid, roomId) {
      if (!uid || !roomId) return;
      const list = getCachedRooms(uid).filter(r => r.roomId !== roomId);
      localStorage.setItem(`tabinote_recent_${uid}`, JSON.stringify(list));
    }

    // =========================================================================
    // 7. MULTI-DESTINATION TRIP TEMPLATES (Tokyo / Seoul / Bangkok / Blank)
    // =========================================================================
    function buildTemplateRoom(user, roomId, options = {}, includeMockCompanions = false) {
      const nowIso = new Date().toISOString();
      const tpl = options.template || "tokyo";

      const members = {
        [user.uid]: {
          uid: user.uid,
          name: user.displayName || "旅行主控者",
          email: "",
          photoURL: user.photoURL || "",
          role: "owner",
          customDaysEnabled: false,
          allowedDays: [],
          joinedAt: nowIso
        }
      };

      if (includeMockCompanions) {
        members["mock_editor_01"] = {
          uid: "mock_editor_01",
          name: "林小晴",
          email: "sunny.travel@gmail.com",
          photoURL: "",
          role: "editor",
          customDaysEnabled: false,
          allowedDays: [],
          joinedAt: nowIso
        };
        members["mock_viewer_02"] = {
          uid: "mock_viewer_02",
          name: "陳大明",
          email: "daming.chen@gmail.com",
          photoURL: "",
          role: "viewer",
          customDaysEnabled: false,
          allowedDays: [],
          joinedAt: nowIso
        };
      }

      let preset = {
        title: "東京 5 天 4 夜自由行",
        subtitle: "淺草・晴空塔・澀谷・迪士尼・川越",
        daysCount: 5,
        currency: "JPY",
        baseCurrency: "TWD",
        budgetBase: 45000,
        items: [],
        rawDocs: []
      };

      if (tpl === "tokyo") {
        const d1 = "doc_tky_1", d2 = "doc_tky_2";
        preset.rawDocs = [
          {
            id: d1, title: "星宇航空 JX800 機票與新宿飯店確認信",
            importedBy: user.displayName || "旅行主控者", importedAt: nowIso, verified: true, parsedCount: 3,
            rawText: `Day 1 12:45-13:30 | 去程航班：星宇航空 JX800（台北 → 成田） | 交通 | TWD 12800 | 已確認 | 成田國際機場 第2航廈 | 預約代號: JX800-TPE99；星宇航空 JX800 抵達，前往 B1 搭乘 Skyliner\nDay 1 13:40-14:45 | 京成電鐵 Skyliner 特急前往新宿 | 交通 | JPY 2580 | 已確認 | 成田機場站 → 新宿 | 預約代號: SKY-2026；出示 QR Code 兌換劃位車票\nDay 1 15:30-16:30 | 新宿格拉斯麗飯店 Check-in | 住宿 | JPY 68000 | 已確認 | 東京都新宿區歌舞伎町 1-19-1 | 預約代號: AGD-8849201；連住 4 晚已含稅`
          },
          {
            id: d2, title: "Day 2 淺草與晴空塔預約備忘（含時段重疊提醒）",
            importedBy: user.displayName || "旅行主控者", importedAt: nowIso, verified: false, parsedCount: 4,
            rawText: `Day 2 09:30-11:30 | 淺草寺雷門參拜・仲見世通散步 | 景點 | JPY 1000 | 現場購票 | 東京都台東區淺草 2-3-1 | 預約代號: 無；抽籤、品嚐人形燒與抹茶冰淇淋\nDay 2 11:45-13:00 | 淺草今半 百年壽喜燒午間套餐 | 餐飲 | JPY 5500 | 已確認 | 淺草國際通本店 | 預約代號: IMH-304；已預約 11:45 座位\nDay 2 13:30-14:30 | 隅田川水上巴士 Himiko 號 | 交通 | JPY 1720 | 待預約 | 淺草吾妻橋乘船處 | 預約代號: SUMIDA-77；與晴空塔時間重疊，請在儀表板調整時段\nDay 2 14:00-16:00 | 東京晴空塔 350m + 450m 展望台 | 景點 | JPY 3100 | 已確認 | 東京都墨田區押上 1-1-2 | 預約代號: SKYTREE-511；QR Code 直接掃描入場`
          }
        ];
        preset.items = [
          { id: "it_t1", day: 1, startTime: "12:45", endTime: "13:30", title: "去程航班：星宇航空 JX800（台北 → 成田）", location: "成田國際機場 第2航廈", category: "transport", cost: 12800, costCurrency: "TWD", status: "confirmed", bookingRef: "JX800-TPE99", notes: "星宇航空 JX800 抵達，前往 B1 搭乘 Skyliner。", checked: false, sourceDocId: d1 },
          { id: "it_t2", day: 1, startTime: "13:40", endTime: "14:45", title: "京成電鐵 Skyliner 特急前往新宿", location: "成田機場站 → 日暮里 → 新宿", category: "transport", cost: 2580, costCurrency: "JPY", status: "confirmed", bookingRef: "SKY-2026", notes: "出示 QR Code 兌換劃位車票。", checked: false, sourceDocId: d1 },
          { id: "it_t3", day: 1, startTime: "15:30", endTime: "16:30", title: "新宿格拉斯麗飯店 Check-in", location: "東京都新宿區歌舞伎町 1-19-1", category: "hotel", cost: 68000, costCurrency: "JPY", status: "confirmed", bookingRef: "AGD-8849201", notes: "連住 4 晚已含稅，8 樓可與哥吉拉合照。", checked: false, sourceDocId: d1 },
          { id: "it_t4", day: 2, startTime: "09:30", endTime: "11:30", title: "淺草寺雷門參拜・仲見世通散步", location: "東京都台東區淺草 2-3-1", category: "spot", cost: 1000, costCurrency: "JPY", status: "onsite", bookingRef: "", notes: "抽籤、品嚐人形燒與抹茶冰淇淋。", checked: false, sourceDocId: d2 },
          { id: "it_t5", day: 2, startTime: "11:45", endTime: "13:00", title: "淺草今半 百年壽喜燒午間套餐", location: "淺草國際通本店", category: "food", cost: 5500, costCurrency: "JPY", status: "confirmed", bookingRef: "IMH-304", notes: "已預約 11:45 座位，需準時報到。", checked: false, sourceDocId: d2 },
          { id: "it_t6", day: 2, startTime: "13:30", endTime: "14:30", title: "隅田川水上巴士 Himiko 號", location: "淺草吾妻橋乘船處", category: "transport", cost: 1720, costCurrency: "JPY", status: "pending", bookingRef: "SUMIDA-77", notes: "與晴空塔時間重疊，請在儀表板調整時段。", checked: false, sourceDocId: d2 },
          { id: "it_t7", day: 2, startTime: "14:00", endTime: "16:00", title: "東京晴空塔 350m + 450m 展望台", location: "東京都墨田區押上 1-1-2", category: "spot", cost: 3100, costCurrency: "JPY", status: "confirmed", bookingRef: "SKYTREE-511", notes: "QR Code 直接掃描入場。", checked: false, sourceDocId: d2 },
          { id: "it_t8", day: 3, startTime: "17:20", endTime: "19:30", title: "SHIBUYA SKY 澀谷日落展望台", location: "澀谷 Scramble Square 46F", category: "spot", cost: 2500, costCurrency: "JPY", status: "pending", bookingRef: "SBSKY-2026", notes: "出發前 2 週搶購黃金日落入場時段。", checked: false, sourceDocId: null },
          { id: "it_t9", day: 4, startTime: "08:30", endTime: "20:00", title: "東京迪士尼海洋全日暢遊", location: "千葉縣浦安市舞濱 1-13", category: "spot", cost: 9400, costCurrency: "JPY", status: "confirmed", bookingRef: "TDS-2026", notes: "入園後立刻抽 DPA 與 Standby Pass。", checked: false, sourceDocId: null },
          { id: "it_t10", day: 5, startTime: "10:00", endTime: "13:00", title: "新宿百貨伴手禮最後採購", location: "新宿伊勢丹百貨", category: "shopping", cost: 12000, costCurrency: "JPY", status: "onsite", bookingRef: "", notes: "護照隨身攜帶辦理免稅。", checked: false, sourceDocId: null }
        ];
      } else if (tpl === "seoul") {
        const d1 = "doc_sel_1";
        preset.title = "首爾 4 天 3 夜美食購物行";
        preset.subtitle = "弘大・聖水洞・景福宮・明洞・廣藏市場";
        preset.daysCount = 4;
        preset.currency = "KRW";
        preset.budgetBase = 32000;
        preset.rawDocs = [{
          id: d1, title: "首爾仁川機場交通與弘大飯店預訂紀錄",
          importedBy: user.displayName || "旅行主控者", importedAt: nowIso, verified: true, parsedCount: 3,
          rawText: `Day 1 13:00-14:00 | AREX 機場快線直達列車 | 交通 | KRW 11000 | 已確認 | 仁川國際機場 → 首爾站 | 預約代號: AREX-902；43 分鐘直達首爾站\nDay 1 15:00-16:00 | 弘大 L7 飯店 Check-in | 住宿 | KRW 480000 | 已確認 | 首爾麻浦區楊花路 141 | 預約代號: L7-HD331；連住 3 晚\nDay 2 10:00-12:30 | 景福宮韓服體驗 | 景點 | KRW 25000 | 待預約 | 首爾鐘路區社稷路 161 | 預約代號: HANBOK-12；穿韓服免費入宮`
        }];
        preset.items = [
          { id: "it_s1", day: 1, startTime: "13:00", endTime: "14:00", title: "AREX 機場快線直達列車", location: "仁川國際機場 → 首爾站", category: "transport", cost: 11000, costCurrency: "KRW", status: "confirmed", bookingRef: "AREX-902", notes: "43 分鐘直達首爾站轉地鐵 2 號線至弘大。", checked: false, sourceDocId: d1 },
          { id: "it_s2", day: 1, startTime: "15:00", endTime: "16:00", title: "弘大 L7 飯店 Check-in", location: "首爾麻浦區楊花路 141", category: "hotel", cost: 480000, costCurrency: "KRW", status: "confirmed", bookingRef: "L7-HD331", notes: "弘大入口站 1 號出口步行 2 分鐘。", checked: false, sourceDocId: d1 },
          { id: "it_s3", day: 1, startTime: "18:30", endTime: "20:30", title: "弘大炭火烤五花肉晚餐", location: "弘大商圈", category: "food", cost: 48000, costCurrency: "KRW", status: "onsite", bookingRef: "", notes: "搭配燒啤與冷麵。", checked: false, sourceDocId: null },
          { id: "it_s4", day: 2, startTime: "10:00", endTime: "12:30", title: "景福宮韓服體驗與北村韓屋村", location: "首爾鐘路區社稷路 161", category: "spot", cost: 25000, costCurrency: "KRW", status: "pending", bookingRef: "HANBOK-12", notes: "穿韓服免費進入景福宮。", checked: false, sourceDocId: d1 },
          { id: "it_s5", day: 2, startTime: "14:00", endTime: "18:00", title: "聖水洞文創選物與咖啡廳巡禮", location: "首爾城東區聖水洞", category: "shopping", cost: 120000, costCurrency: "KRW", status: "onsite", bookingRef: "", notes: "逛 Tamburins、Dior 概念店與鹽麵包。", checked: false, sourceDocId: null },
          { id: "it_s6", day: 3, startTime: "11:30", endTime: "13:30", title: "廣藏市場綠豆煎餅與生牛肉", location: "首爾鐘路區昌慶宮路 88", category: "food", cost: 35000, costCurrency: "KRW", status: "onsite", bookingRef: "", notes: "建議避開 12:30 尖峰排隊人潮。", checked: false, sourceDocId: null },
          { id: "it_s7", day: 4, startTime: "10:00", endTime: "12:00", title: "樂天超市首爾站伴手禮採買", location: "首爾站樂天超市", category: "shopping", cost: 85000, costCurrency: "KRW", status: "onsite", bookingRef: "", notes: "現場辦理退稅並寄放行李。", checked: false, sourceDocId: null }
        ];
      } else if (tpl === "bangkok") {
        const d1 = "doc_bkk_1";
        preset.title = "曼谷 5 天 4 夜度假美食行";
        preset.subtitle = "鄭王廟・ICONSIAM・洽圖洽・高空酒吧・泰式按摩";
        preset.daysCount = 5;
        preset.currency = "THB";
        preset.budgetBase = 30000;
        preset.rawDocs = [{
          id: d1, title: "曼谷飯店與昭披耶河夕陽晚餐船預訂",
          importedBy: user.displayName || "旅行主控者", importedAt: nowIso, verified: true, parsedCount: 2,
          rawText: `Day 1 15:00-16:00 | 曼谷河畔精品飯店 Check-in | 住宿 | THB 12800 | 已確認 | 曼谷昭披耶河畔 | 預約代號: BKK-HTL55；含無邊際泳池\nDay 2 18:30-20:30 | 昭披耶河夕陽遊船自助晚餐 | 餐飲 | THB 1200 | 待預約 | ICONSIAM 碼頭登船 | 預約代號: CRUISE-88；提前 30 分鐘報到`
        }];
        preset.items = [
          { id: "it_b1", day: 1, startTime: "15:00", endTime: "16:00", title: "曼谷河畔精品飯店 Check-in", location: "曼谷昭披耶河畔", category: "hotel", cost: 12800, costCurrency: "THB", status: "confirmed", bookingRef: "BKK-HTL55", notes: "含無邊際泳池與免費接駁船。", checked: false, sourceDocId: d1 },
          { id: "it_b2", day: 1, startTime: "18:00", endTime: "20:30", title: "ICONSIAM 室內水上市場美食探索", location: "ICONSIAM 暹羅天地", category: "food", cost: 850, costCurrency: "THB", status: "onsite", bookingRef: "", notes: "品嚐船麵、芒果糯米飯與泰式奶茶。", checked: false, sourceDocId: null },
          { id: "it_b3", day: 2, startTime: "09:30", endTime: "12:00", title: "鄭王廟泰服體驗與大皇宮", location: "Wat Arun 鄭王廟", category: "spot", cost: 600, costCurrency: "THB", status: "onsite", bookingRef: "", notes: "早晨光線柔和且較不炎熱。", checked: false, sourceDocId: null },
          { id: "it_b4", day: 2, startTime: "18:30", endTime: "20:30", title: "昭披耶河夕陽遊船自助晚餐", location: "ICONSIAM 碼頭登船", category: "food", cost: 1200, costCurrency: "THB", status: "pending", bookingRef: "CRUISE-88", notes: "需提前 30 分鐘至碼頭換票。", checked: false, sourceDocId: d1 },
          { id: "it_b5", day: 3, startTime: "10:30", endTime: "15:00", title: "洽圖洽週末市集挖寶購物", location: "Chatuchak Weekend Market", category: "shopping", cost: 2500, costCurrency: "THB", status: "onsite", bookingRef: "", notes: "備妥現金與防曬小物。", checked: false, sourceDocId: null },
          { id: "it_b6", day: 4, startTime: "11:00", endTime: "13:00", title: "頂級泰式精油 SPA 按摩 2 小時", location: "Let's Relax Spa", category: "spot", cost: 1800, costCurrency: "THB", status: "pending", bookingRef: "SPA-2026", notes: "療程結束附贈芒果糯米飯。", checked: false, sourceDocId: null },
          { id: "it_b7", day: 5, startTime: "11:00", endTime: "13:30", title: "Central World 伴手禮採買與前往機場", location: "Central World", category: "shopping", cost: 2200, costCurrency: "THB", status: "onsite", bookingRef: "", notes: "預留 3 小時前往素萬那普機場。", checked: false, sourceDocId: null }
        ];
      } else {
        preset.title = "我的全球自由行";
        preset.subtitle = "自訂行程規劃";
        preset.daysCount = 5;
        preset.currency = "JPY";
        preset.budgetBase = 40000;
      }

      const finalCurrency = (options.currency || preset.currency || "JPY").toUpperCase();
      const finalBase = (options.baseCurrency || preset.baseCurrency || "TWD").toUpperCase();
      const finalRate = options.exchangeRate !== undefined
        ? Number(options.exchangeRate)
        : (finalCurrency === finalBase ? 1 : (CURRENCIES[finalCurrency]?.defaultToTwd || 1));

      const daysCount = Number(options.daysCount || preset.daysCount);
      const defaultAllowed = daysCount >= 3 ? [2, 3] : [1];

      return {
        roomId,
        title: options.title || preset.title,
        subtitle: options.subtitle !== undefined ? options.subtitle : preset.subtitle,
        startDate: options.startDate || defaultTripStart(),
        daysCount,
        currency: finalCurrency,
        baseCurrency: finalBase,
        exchangeRate: finalRate,
        rateSource: options.rateSource || "預設參考匯率",
        rateUpdatedAt: options.rateUpdatedAt || "",
        budgetBase: Number(options.budgetBase || preset.budgetBase),
        defaultRole: options.defaultRole || "viewer",
        restrictEditorDays: includeMockCompanions ? true : false,
        editorAllowedDays: defaultAllowed,
        ownerUid: user.uid,
        ownerName: user.displayName || "旅行主控者",
        ownerEmail: "",
        members,
        bannedUids: [],
        bannedInfo: {},
        items: tpl === "blank" ? [] : preset.items,
        rawDocs: tpl === "blank" ? [] : preset.rawDocs,
        shoppingList: [],
        vouchers: [],
        updatedAt: nowIso,
        updatedBy: user.displayName || "旅行主控者"
      };
    }

    // =========================================================================
    // 8. FIRESTORE OPERATIONS (Strict Security Rules Compliance)
    // =========================================================================
    // L1/L2：動態補上 label 與輸入框的關聯、分頁列語意（模板每次重繪都會重建，故以 MutationObserver 處理）
    let a11yUid = 0;
    function fixA11y() {
      document.querySelectorAll("label:not([for])").forEach(l => {
        if (l.querySelector("input,select,textarea")) return;
        let c = l.nextElementSibling;
        if (c && !c.matches("input,select,textarea")) c = c.querySelector("input,select,textarea");
        if (!c) c = l.parentElement && l.parentElement.querySelector("input:not([type=hidden]),select,textarea");
        if (!c) return;
        if (!c.id) c.id = "f-" + (c.name || "x") + "-" + (++a11yUid);
        l.setAttribute("for", c.id);
      });
      document.querySelectorAll("button[data-tab]").forEach(b => {
        b.setAttribute("role", "tab");
        if (!b.hasAttribute("aria-selected")) b.setAttribute("aria-selected", /font-bold/.test(b.className) ? "true" : "false");
        if (b.parentElement && !b.parentElement.hasAttribute("role")) b.parentElement.setAttribute("role", "tablist");
      });
    }
    let a11yTimer = null;
    new MutationObserver(() => { clearTimeout(a11yTimer); a11yTimer = setTimeout(fixA11y, 50); })
      .observe(document.body, { childList: true, subtree: true });

    async function loadRecentRooms() {
      if (!state.user) return;
      if (state.isDemoMode) {
        // 返回大廳時依 demoRoomsMap 重新同步卡片的標題／天數／行程筆數（保留原本排序，已刪除的房間移除）
        const map = state.demoRoomsMap || {};
        const summarize = (id, rm) => ({
          roomId: id,
          title: rm.title,
          subtitle: rm.subtitle,
          startDate: rm.startDate,
          daysCount: rm.daysCount,
          currency: rm.currency,
          role: "owner",
          membersCount: Object.keys(rm.members || {}).length,
          itemsCount: (rm.items || []).length
        });
        const seen = new Set();
        const next = [];
        (state.recentRooms || []).forEach(r => {
          const rm = map[r.roomId];
          if (rm && !seen.has(r.roomId)) { next.push({ ...r, ...summarize(r.roomId, rm) }); seen.add(r.roomId); }
        });
        Object.keys(map).forEach(id => { if (!seen.has(id)) next.push(summarize(id, map[id])); });
        state.recentRooms = next;
        render();
        return;
      }
      const uid = state.user.uid;
      if (state.recentRooms.length === 0) {
        state.recentRooms = getCachedRooms(uid);
      }
      state.lobbyLoading = true;
      render();

      try {
        // 1. 同時查詢「members.<uid>.role 存在」與「ownerUid == uid」的房間（單欄位查詢，免建複合索引）
        const roomsCol = collection(db, "rooms");
        const memberQuery = query(roomsCol, where(`members.${uid}.role`, "in", ["owner", "editor", "viewer"]));
        const ownerQuery = query(roomsCol, where("ownerUid", "==", uid));
        const [memberSnap, ownerSnap] = await Promise.all([getDocs(memberQuery), getDocs(ownerQuery)]);

        // 2. 合併去重並過濾已遭封鎖的房間
        const roomMap = new Map();
        [...memberSnap.docs, ...ownerSnap.docs].forEach((docSnap) => {
          if (roomMap.has(docSnap.id)) return;
          const data = docSnap.data() || {};
          if (Array.isArray(data.bannedUids) && data.bannedUids.includes(uid)) return;
          const memberInfo = data.members?.[uid];
          const role = data.ownerUid === uid ? "owner" : (memberInfo?.role || "viewer");
          roomMap.set(docSnap.id, {
            roomId: docSnap.id,
            title: data.title || "未命名行程",
            subtitle: data.subtitle || "",
            startDate: data.startDate || "",
            daysCount: Number(data.daysCount || 5),
            currency: getRoomCurrency(data),
            role,
            membersCount: Object.keys(data.members || {}).length,
            itemsCount: Array.isArray(data.items) ? data.items.length : 0,
            updatedAt: data.updatedAt || data.createdAt || ""
          });
        });

        // 3. 依最後更新時間由新到舊排序
        const cloudRooms = Array.from(roomMap.values()).sort((a, b) =>
          String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""))
        );

        // 查詢結果若只是來自 Firestore 本機快取（離線），內容可能不完整：
        // 不能據此清掉本機紀錄，並把尚未出現在結果中的本機紀錄一併列出
        const partial = memberSnap.metadata.fromCache || ownerSnap.metadata.fromCache;
        if (partial) {
          const known = new Set(cloudRooms.map(r => r.roomId));
          state.recentRooms = [...cloudRooms, ...getCachedRooms(uid).filter(r => !known.has(r.roomId))];
        } else {
          state.recentRooms = cloudRooms;
          // 4. 同步更新本機快取（移除已不存在或被移出的舊紀錄，保留離線備援）
          const validIds = new Set(cloudRooms.map((r) => r.roomId));
          getCachedRooms(uid).forEach((cached) => {
            if (!validIds.has(cached.roomId)) removeCachedRoom(uid, cached.roomId);
          });
        }
        [...cloudRooms].reverse().forEach((entry) => upsertCachedRoom(uid, entry));
      } catch (err) {
        console.warn("雲端查詢房間清單失敗，改用本機快取：", err);
        state.recentRooms = getCachedRooms(uid);
        if (err?.code === "permission-denied") {
          showToast("Firestore 權限規則尚未開放查詢房間清單，目前僅顯示本機紀錄", "warn");
        } else if (!navigator.onLine || err?.code === "unavailable") {
          showToast("目前處於離線狀態，已載入本機快取的房間紀錄", "info");
        } else {
          showToast("雲端房間同步失敗，暫時顯示本機快取紀錄", "warn");
        }
      } finally {
        state.lobbyLoading = false;
        render();
      }
    }

    async function createRoom(options = {}) {
      const roomId = generateRoomCode();
      const payload = buildTemplateRoom(state.user, roomId, options, state.isDemoMode);

      if (state.isDemoMode) {
        state.demoSimulatedRole = "owner";
        state.roomId = roomId;
        state.room = payload;
        state.demoRoomsMap[roomId] = payload;
        saveDemoRooms();
        state.recentRooms.unshift({
          roomId,
          title: payload.title,
          subtitle: payload.subtitle,
          startDate: payload.startDate,
          daysCount: payload.daysCount,
          currency: payload.currency,
          role: "owner",
          membersCount: Object.keys(payload.members).length,
          itemsCount: payload.items.length
        });
        state.view = "workspace";
        state.activeTab = state.isPureMobileMode ? "mobile" : "dashboard";
        state.selectedDay = 0;
        state.mobileDay = 1;
        state.convCurrency = payload.currency;
        state.convRate = payload.exchangeRate;
        state.convForeign = CURRENCIES[payload.currency]?.quick?.[1] || 1000;
        state.selectedRawDocId = payload.rawDocs[0]?.id || null;
        updateMobilePwaManifest(roomId, payload.title);
        showToast("已建立單機預覽行程房間", "success");
        render();
        checkAndAutoFetchRoomRate(payload);
        return;
      }

      try {
        await setDoc(doc(db, "rooms", roomId), payload);
        upsertCachedRoom(state.user.uid, {
          roomId,
          title: payload.title,
          subtitle: payload.subtitle,
          startDate: payload.startDate,
          daysCount: payload.daysCount,
          currency: payload.currency,
          role: "owner",
          membersCount: 1,
          itemsCount: payload.items.length
        });
        showToast(`房間建立成功！邀請碼：${roomId}`, "success");
        enterRoom(roomId);
      } catch (err) {
        console.error("Create room error:", err);
        showToast(`建立失敗：${err.code === "permission-denied" ? "權限不足，請確認 Firestore 安全規則已發佈" : err.message}`, "error");
      }
    }

    function fallbackInviteToLobby() {
      if (state.view === "loading") {
        state.view = "lobby";
        loadRecentRooms();
        render();
      }
    }

    async function joinRoomByCode(rawCode) {
      const roomId = (rawCode || "").trim().toUpperCase();
      if (roomId.length < 4 || roomId.length > 20) {
        showToast("請輸入正確的房間邀請碼", "warn");
        return;
      }
      if (state.isDemoMode) {
        showToast("單機預覽模式無法連線雲端房間，請登入 Google 帳號使用", "warn");
        return;
      }

      try {
        const roomRef = doc(db, "rooms", roomId);
        const snap = await getDoc(roomRef);
        if (!snap.exists()) {
          showToast(`找不到邀請碼「${roomId}」的行程房間`, "error");
          fallbackInviteToLobby();
          return;
        }
        const data = snap.data();

        if (Array.isArray(data.bannedUids) && data.bannedUids.includes(state.user.uid)) {
          showToast("您已被主控者移出此行程房間，無法存取", "error");
          removeCachedRoom(state.user.uid, roomId);
          fallbackInviteToLobby();
          return;
        }

        if (!data.members || !data.members[state.user.uid]) {
          const assignedRole = data.defaultRole === "editor" ? "editor" : "viewer";
          await updateDoc(roomRef, {
            [`members.${state.user.uid}`]: {
              uid: state.user.uid,
              name: state.user.displayName || "旅伴",
              email: "",
              photoURL: state.user.photoURL || "",
              role: assignedRole,
              customDaysEnabled: false,
              allowedDays: [],
              joinedAt: new Date().toISOString()
            }
          });
        }

        upsertCachedRoom(state.user.uid, {
          roomId,
          title: data.title || "未命名行程",
          subtitle: data.subtitle || "",
          startDate: data.startDate || "",
          daysCount: data.daysCount || 5,
          currency: getRoomCurrency(data),
          role: data.ownerUid === state.user.uid ? "owner" : (data.members?.[state.user.uid]?.role || data.defaultRole || "viewer"),
          membersCount: Object.keys(data.members || {}).length,
          itemsCount: (data.items || []).length
        });

        showToast(`已進入行程「${data.title}」`, "success");
        enterRoom(roomId);
      } catch (err) {
        console.error("Join room error:", err);
        showToast(`加入失敗：${err.code === "permission-denied" ? "權限不足或您已被移出此房間" : err.message}`, "error");
        fallbackInviteToLobby();
      }
    }

    async function checkAndAutoFetchRoomRate(room) {
      if (!room || state.checkedAutoRateRoomId === state.roomId) return;
      state.checkedAutoRateRoomId = state.roomId;

      const cur = getRoomCurrency(room);
      const base = getRoomBaseCurrency(room);
      if (cur === base) return;
      if (isSameDayIso(room.rateUpdatedAt) && room.rateSource && !room.rateSource.includes("預設")) return;

      try {
        const res = await fetchLiveExchangeRate(cur, base);
        const currentRate = getRoomRate(room);
        const diffRatio = Math.abs(res.rate - currentRate) / Math.max(0.0001, currentRate);
        if (diffRatio > 0.001 || !isSameDayIso(room.rateUpdatedAt)) {
          state.pendingLiveRateOffer = { ...res, from: cur, to: base };
          render();
        }
      } catch (err) {
        console.warn("Background rate check skipped:", err);
      }
    }

    async function syncMyMemberEmail(roomId) {
      if (state.isDemoMode || !state.user?.uid || !state.user?.email || !roomId) return;
      try {
        await setDoc(doc(db, "rooms", roomId, "memberEmails", state.user.uid), {
          email: state.user.email,
          updatedAt: new Date().toISOString()
        });
      } catch (err) {
        console.warn("同步成員信箱略過:", err?.code || err?.message);
      }
    }

    // 清理成員信箱：刪房間前清空整個子集合、移出成員時刪除該成員的信箱（Firestore 不會連同子集合一起刪除）
    async function purgeMemberEmails(roomId) {
      if (state.isDemoMode || !roomId) return;
      try {
        const snap = await getDocs(collection(db, "rooms", roomId, "memberEmails"));
        await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
      } catch (err) {
        console.warn("清理成員信箱失敗:", err?.code || err?.message);
      }
    }

    async function removeMemberEmail(roomId, uid) {
      if (state.isDemoMode || !roomId || !uid) return;
      try {
        await deleteDoc(doc(db, "rooms", roomId, "memberEmails", uid));
      } catch (err) {
        console.warn("刪除成員信箱失敗:", err?.code || err?.message);
      }
    }

    function stopMemberEmailsListener() {
      if (state.unsubMemberEmails) { try { state.unsubMemberEmails(); } catch {} }
      state.unsubMemberEmails = null;
      state.memberEmailsRoomId = null;
      state.memberEmails = {};
    }

    // 主控者專用：即時監聽 /rooms/{roomId}/memberEmails（旅伴開房寫入信箱後會立刻出現在成員分頁）
    function startMemberEmailsListener(roomId) {
      if (state.isDemoMode || !roomId || !isOwner()) {
        stopMemberEmailsListener();
        return;
      }
      if (state.unsubMemberEmails && state.memberEmailsRoomId === roomId) return; // 已在監聽
      stopMemberEmailsListener();
      state.memberEmailsRoomId = roomId;
      state.unsubMemberEmails = onSnapshot(
        collection(db, "rooms", roomId, "memberEmails"),
        (snap) => {
          if (state.roomId !== roomId) return;
          const map = {};
          snap.forEach(d => {
            const email = d.data()?.email;
            if (email) map[d.id] = email;
          });
          state.memberEmails = map;
          if (state.view === "workspace" && state.activeTab === "members") render();
        },
        (err) => {
          console.warn("監聽成員信箱清單失敗:", err?.code || err?.message);
          if (state.memberEmailsRoomId === roomId) {
            state.unsubMemberEmails = null;
            state.memberEmailsRoomId = null;
          }
        }
      );
    }

    function enterRoom(roomId) {
      if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
      state.roomId = roomId;
      state.activeTab = state.isPureMobileMode ? "mobile" : "dashboard";
      state.mobileHeaderMenuOpen = false;
      state.selectedDay = 0;
      state.filterCategory = "all";
      state.filterStatus = "all";
      state.searchQuery = "";
      state.splitCount = null;
      state.mobileDay = 1;
      state.selectedRawDocId = null;
      state.checkedAutoRateRoomId = null;
      state.pendingLiveRateOffer = null;
      state.convCurrency = null;
      state.convRate = null;
      state.convRateSource = "";
      state.ownVersions = new Set();
      stopMemberEmailsListener();

      if (state.isDemoMode) {
        const demoRoom = state.demoRoomsMap[roomId];
        if (!demoRoom) {
          showToast("找不到此單機預覽房間，請重新建立", "warn");
          state.roomId = null;
          state.view = "lobby";
          render();
          return;
        }
        state.room = demoRoom;
        // 切換到不同幣別的單機房間時，重設換算器與 PWA manifest
        const demoCur = getRoomCurrency(demoRoom);
        state.convCurrency = demoCur;
        state.convRate = getRoomRate(demoRoom);
        state.convForeign = CURRENCIES[demoCur]?.quick?.[1] || 1000;
        updateMobilePwaManifest(roomId, demoRoom.title || "旅行手帳");
        state.view = "workspace";
        render();
        checkAndAutoFetchRoomRate(state.room);
        return;
      }

      const roomRef = doc(db, "rooms", roomId);
      state.syncStatus = "cache";
      // 離線進入「未快取」的房間時 onSnapshot 不會有任何回應：逾時後提示並退回大廳
      if (state.enterRoomTimer) clearTimeout(state.enterRoomTimer);
      state.enterRoomTimer = setTimeout(() => {
        state.enterRoomTimer = null;
        if (state.roomId === roomId && !state.room && !state.isDemoMode) {
          if (state.isPublicGuest) {
            state.roomId = null;
            state.view = "companion-link-required";
            render();
            return;
          }
          showToast(navigator.onLine ? "連線逾時，暫時無法載入此房間，請稍後再試" : "目前離線且此房間尚未快取，請連網後開啟一次", "warn");
          leaveWorkspace();
          render();
        }
      }, 8000);
      let myEmailSynced = false; // 每次進房只補寫一次自己的信箱，避免每個即時快照都觸發寫入
      state.unsubRoom = onSnapshot(
        roomRef,
        { includeMetadataChanges: true },
        (snap) => {
          // 來自本機快取的結果可能是舊的：不能據此判斷「房間被刪除／被移出」，要等伺服器回應
          const fromCache = snap.metadata.fromCache;
          state.syncStatus = fromCache ? "cache" : (snap.metadata.hasPendingWrites ? "pending" : "live");
          if (!snap.exists()) {
            if (fromCache) { if (state.room) render(); return; }
            showToast("此行程房間已被主控者刪除", "warn");
            if (state.user?.uid) removeCachedRoom(state.user.uid, roomId);
            if (state.isPublicGuest) {
              state.roomId = null;
              state.view = "companion-link-required";
              render();
              return;
            }
            leaveWorkspace();
            return;
          }
          const data = snap.data();

          const viewerUid = state.user?.uid;
          const isBanned = Boolean(viewerUid && Array.isArray(data.bannedUids) && data.bannedUids.includes(viewerUid));
          const isStillMember = Boolean(viewerUid && (data.ownerUid === viewerUid || data.members?.[viewerUid]));
          if ((isBanned || (!state.isPublicGuest && !isStillMember)) && fromCache) return;
          if (isBanned || (!state.isPublicGuest && !isStillMember)) {
            showToast("您已被主控者移出此行程房間，連線已中斷", "error");
            if (viewerUid) removeCachedRoom(viewerUid, roomId);
            leaveWorkspace();
            return;
          }

          // 我方連續寫入 v1、v2 時，伺服器可能先回送 v1 的快照；若直接套用會把畫面倒退回舊版，
          // 下一次編輯又被誤判為版本衝突、或以舊陣列覆蓋掉 v2。已知是自己較舊的版本就略過。
          if (!fromCache && state.room && data.updatedAt && data.updatedAt !== state.room.updatedAt &&
              state.ownVersions?.has(data.updatedAt)) {
            return;
          }

          if (state.enterRoomTimer) { clearTimeout(state.enterRoomTimer); state.enterRoomTimer = null; }
          state.room = data;
          if (!fromCache && isOwner() && data.companionShareToken) {
            const publishVersion = `${roomId}|${data.updatedAt || "initial"}`;
            if (state.publishedCompanionVersion !== publishVersion) {
              state.publishedCompanionVersion = publishVersion;
              publishPublicCompanion(roomId, data).then(ok => {
                if (!ok && state.roomId === roomId) showToast("手機旅伴公開摘要同步失敗，請重新開啟分享設定", "warn");
              });
            }
          }
          if (!fromCache) {
            pruneLocalChecked(data);
            if (!myEmailSynced) {
              myEmailSynced = true;
              syncMyMemberEmail(roomId);
            }
            startMemberEmailsListener(roomId);
          }
          state.view = "workspace";
          if (state.isPureMobileMode) state.activeTab = "mobile";
          updateMobilePwaManifest(roomId, data.title || "旅行手帳");

          const maxD = Number(data.daysCount || 5);
          if (state.selectedDay > maxD) state.selectedDay = 0;
          if (state.mobileDay > maxD) state.mobileDay = maxD;
          if (!state.selectedRawDocId && data.rawDocs?.length) {
            state.selectedRawDocId = data.rawDocs[0].id;
          }
          if (!state.convCurrency) {
            const cur = getRoomCurrency(data);
            state.convCurrency = cur;
            state.convRate = getRoomRate(data);
            state.convForeign = CURRENCIES[cur]?.quick?.[1] || 1000;
          }

          if (state.user?.uid) upsertCachedRoom(state.user.uid, {
            roomId,
            title: data.title || "未命名行程",
            subtitle: data.subtitle || "",
            startDate: data.startDate || "",
            daysCount: maxD,
            currency: getRoomCurrency(data),
            role: getMyRole(),
            membersCount: Object.keys(data.members || {}).length,
            itemsCount: (data.items || []).length
          });

          render();
          checkAndAutoFetchRoomRate(data);
        },
        (err) => {
          console.error("Snapshot error:", err);
          if (state.isPublicGuest) {
            state.roomId = null;
            state.view = "companion-link-required";
            render();
            return;
          }
          showToast(`即時同步中斷：${err.code === "permission-denied" ? "存取權限已變更" : err.message}`, "error");
          leaveWorkspace();
        }
      );
    }

    function buildPublicCompanionSnapshot(roomId, room) {
      const publicItemFields = ["id", "day", "startTime", "endTime", "title", "location", "category", "status", "description", "price", "currency"];
      return {
        roomId,
        title: String(room.title || "旅行行程").slice(0, 120),
        subtitle: String(room.subtitle || "").slice(0, 200),
        startDate: String(room.startDate || ""),
        daysCount: Math.max(1, Math.min(60, Number(room.daysCount || 5))),
        currency: getRoomCurrency(room),
        baseCurrency: getRoomBaseCurrency(room),
        exchangeRate: Number(getRoomRate(room) || 0),
        items: (Array.isArray(room.items) ? room.items : []).map(item => Object.fromEntries(publicItemFields.filter(key => item[key] !== undefined).map(key => [key, item[key]]))),
        updatedAt: String(room.updatedAt || new Date().toISOString())
      };
    }

    async function publishPublicCompanion(roomId, room) {
      const token = String(room?.companionShareToken || "");
      if (state.isDemoMode || !token || !roomId) return false;
      try {
        await setDoc(doc(db, "publicCompanions", token), buildPublicCompanionSnapshot(roomId, room));
        return true;
      } catch (err) {
        console.warn("公開旅伴頁同步失敗：", err);
        return false;
      }
    }

    function enterPublicCompanion(token) {
      const shareToken = String(token || "").trim();
      if (!/^[a-f0-9]{48}$/i.test(shareToken)) {
        state.view = "companion-link-required";
        render();
        return;
      }
      if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
      if (state.enterRoomTimer) clearTimeout(state.enterRoomTimer);
      state.roomId = null;
      state.room = null;
      state.isPublicGuest = true;
      state.activeTab = "mobile";
      state.mobileDay = 1;
      state.mobileSubView = "itinerary";
      state.view = "loading";
      render();
      state.enterRoomTimer = setTimeout(() => {
        state.enterRoomTimer = null;
        if (!state.room && state.isPublicGuest) { state.view = "companion-link-required"; render(); }
      }, 8000);
      state.unsubRoom = onSnapshot(doc(db, "publicCompanions", shareToken), snap => {
        if (!snap.exists()) {
          state.room = null;
          state.roomId = null;
          state.view = "companion-link-required";
          if (state.enterRoomTimer) { clearTimeout(state.enterRoomTimer); state.enterRoomTimer = null; }
          render();
          return;
        }
        const data = snap.data();
        state.room = { ...data, vouchers: [], shoppingList: [], members: {} };
        state.roomId = data.roomId;
        state.syncStatus = snap.metadata.fromCache ? "cache" : "live";
        state.view = "workspace";
        const days = Math.max(1, Number(data.daysCount || 1));
        if (state.mobileDay > days) state.mobileDay = days;
        if (!state.convCurrency) {
          state.convCurrency = getRoomCurrency(data);
          state.convRate = getRoomRate(data);
          state.convForeign = CURRENCIES[state.convCurrency]?.quick?.[1] || 1000;
        }
        if (state.enterRoomTimer) { clearTimeout(state.enterRoomTimer); state.enterRoomTimer = null; }
        updateMobilePwaManifest(data.roomId, data.title || "旅行手帳", shareToken);
        render();
      }, err => {
        console.error("Public companion error:", err);
        state.room = null;
        state.roomId = null;
        state.view = "companion-link-required";
        if (state.enterRoomTimer) { clearTimeout(state.enterRoomTimer); state.enterRoomTimer = null; }
        render();
      });
    }

    function saveDemoRooms() {
      try { localStorage.setItem(DEMO_ROOMS_KEY, JSON.stringify(state.demoRoomsMap || {})); } catch (err) { console.warn("單機行程儲存失敗:", err); }
    }
    function loadDemoRooms() {
      try {
        const parsed = JSON.parse(localStorage.getItem(DEMO_ROOMS_KEY) || "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch { return {}; }
    }

    function leaveWorkspace() {
      if (state.enterRoomTimer) { clearTimeout(state.enterRoomTimer); state.enterRoomTimer = null; }
      if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
      if (state.isDemoMode && state.roomId && state.room) { state.demoRoomsMap[state.roomId] = state.room; saveDemoRooms(); }
      state.roomId = null;
      state.room = null;
      stopMemberEmailsListener();
      state.mobileHeaderMenuOpen = false;
      state.pendingLiveRateOffer = null;
      state.view = "lobby";
      loadRecentRooms();
    }

    // 寫入佇列：連續快速操作時依序執行，前一筆寫回 state.room 後才送下一筆，避免自己與自己版本衝突。
    // 1) 傳入「函式」(room) => patch 時，輪到執行當下才依最新 state.room 計算（成員／日期權限一律用這種寫法，避免舊快照復活被移出的成員）。
    // 2) 傳入物件時：排隊期間若是「別的裝置」更新了房間就拒絕寫入；若只是自己的前一筆寫入，清單陣列以 id 為單位重新套用到最新資料。
    // 回傳「當次呼叫專屬」的結果物件：{ ok, offline, code }，不再使用跨呼叫共用的旗標。
    let writeQueue = Promise.resolve();
    let pendingWrites = 0;
    function safeUpdateRoomEx(input, successMsg = null, opts = {}) {
      const isFn = typeof input === "function";
      const hadPending = pendingWrites > 0;
      const enqueueRoomId = state.roomId;
      const baseVer = state.room?.updatedAt ?? null;
      const baseSnap = {};
      if (!isFn) {
        ["items", "rawDocs", "shoppingList", "vouchers"].forEach(k => { if (input && Array.isArray(input[k]) && Array.isArray(state.room?.[k])) baseSnap[k] = state.room[k]; });
      }
      pendingWrites++;
      const abort = (code) => ({ ok: false, offline: false, code });
      const run = writeQueue.then(async () => {
        if (state.roomId !== enqueueRoomId || !state.room) return abort("room-changed");
        let data;
        if (isFn) {
          data = input(state.room);
          if (!data) return abort("aborted");
        } else {
          data = input;
          const curVer = state.room.updatedAt ?? null;
          if (hadPending && curVer !== baseVer) {
            if (!state.isDemoMode && !(state.ownVersions && state.ownVersions.has(curVer))) {
              showToast("排隊寫入期間此行程已被其他裝置更新，您的修改未送出，以免蓋掉對方的內容。請確認畫面是最新版後再操作一次。", "warn");
              return abort("stale-base");
            }
            data = { ...input };
            for (const k of Object.keys(baseSnap)) {
              const before = new Map(baseSnap[k].map(x => [x.id, JSON.stringify(x)]));
              const after = new Map(input[k].map(x => [x.id, x]));
              const current = [...(state.room[k] || [])];
              const curIds = new Set(current.map(x => x.id));
              const merged = current
                .filter(x => !(before.has(x.id) && !after.has(x.id)))
                .map(x => (after.has(x.id) && before.get(x.id) !== JSON.stringify(after.get(x.id))) ? after.get(x.id) : x);
              input[k].forEach(x => { if (!curIds.has(x.id) && !before.has(x.id)) merged.push(x); });
              data[k] = merged;
            }
          }
        }
        return safeUpdateRoomImpl(data, successMsg, opts);
      });
      writeQueue = run.catch(() => {}).then(() => { pendingWrites--; });
      return run;
    }
    // 相容舊呼叫端：只關心成功與否時回傳布林值
    function safeUpdateRoom(input, successMsg = null, opts = {}) {
      return safeUpdateRoomEx(input, successMsg, opts).then(r => Boolean(r && r.ok));
    }
    async function safeUpdateRoomImpl(partialData, successMsg = null, { silentOffline = false } = {}) {
      if (!state.room) return { ok: false, offline: false, code: "precheck" };
      const role = getMyRole();
      let sanitized = {
        ...partialData,
        updatedAt: new Date().toISOString(),
        updatedBy: state.user?.displayName || "旅伴"
      };
      delete sanitized.ownerUid;

      if (role !== "owner" && role !== "editor") {
        showToast("您目前沒有編輯此行程的權限", "warn");
        return { ok: false, offline: false, code: "precheck" };
      }

      if (role === "editor") {
        const allowed = ["items", "rawDocs", "shoppingList", "updatedAt", "updatedBy"];
        const filtered = {};
        allowed.forEach(k => { if (k in sanitized) filtered[k] = sanitized[k]; });
        sanitized = filtered;
      }

      if (!state.isDemoMode) {
        try {
          const bytes = new TextEncoder().encode(JSON.stringify({ ...state.room, ...sanitized })).length;
          if (bytes > 1000000) {
            showToast(`房間資料已達 ${(bytes / 1024).toFixed(0)} KB，超過 Firestore 單一文件 1 MiB 上限，無法儲存。請刪除部分原始筆記（rawDocs）或行程。`, "error");
            return { ok: false, offline: false, code: "precheck" };
          }
          if (bytes > 800000) showToast(`房間資料已達 ${(bytes / 1024).toFixed(0)} KB，接近 1 MiB 上限，建議清理原始筆記。`, "warn");
        } catch (_) {}
      }

      if (state.isDemoMode) {
        state.room = { ...state.room, ...sanitized };
        // 縮減天數後，把停在被縮減天數上的選擇夾限回範圍內（與線上版的快照處理一致）
        const demoMaxD = Number(state.room.daysCount || 5);
        if (state.mobileDay > demoMaxD) state.mobileDay = demoMaxD;
        if (state.selectedDay > demoMaxD) state.selectedDay = 0;
        if (state.roomId) { state.demoRoomsMap[state.roomId] = state.room; saveDemoRooms(); }
        if (successMsg) showToast(successMsg, "success");
        render();
        return { ok: true };
      }

      // 行程與清單以「整份陣列」覆寫，若本機畫面不是最新版，直接寫入會把別人的修改蓋掉。
      // 因此用交易先讀伺服器上的版本，與本機編輯時的版本（updatedAt）不同就拒絕寫入。
      // 交易需要連上伺服器；離線時會失敗並提示，而不是默默排隊、之後再覆蓋別人的資料。
      const targetRoomId = state.roomId;
      const baseVersion = state.room?.updatedAt ?? null;
      const prevMembers = state.room?.members || {};
      const roomRef = doc(db, "rooms", targetRoomId);
      try {
        let committed = null;
        await runTransaction(db, async (tx) => {
          const snap = await tx.get(roomRef);
          if (!snap.exists()) throw Object.assign(new Error("房間不存在"), { code: "not-found" });
          if ((snap.data().updatedAt ?? null) !== baseVersion) throw Object.assign(new Error("版本衝突"), { code: "stale-base" });
          let payload = sanitized;
          if (sanitized.members) {
            const merged = { ...(snap.data().members || {}) };
            for (const uid of Object.keys(sanitized.members)) {
              if (JSON.stringify(sanitized.members[uid]) !== JSON.stringify(prevMembers[uid])) merged[uid] = sanitized.members[uid];
            }
            for (const uid of Object.keys(prevMembers)) if (!(uid in sanitized.members)) delete merged[uid];
            payload = { ...sanitized, members: merged };
          }
          tx.update(roomRef, payload);
          committed = payload;
        });
        // 伺服器回傳最新快照前，先把「剛寫入的內容」整份套用到本機（不只版本號）。
        // 否則連續快速編輯時，第二次編輯會以舊的 items 陣列為基礎，把第一次的修改蓋掉。
        // 寫入期間若已切換房間，舊交易結果不能污染新房間的記憶體狀態
        if (state.room && committed && state.roomId === targetRoomId) {
          // 提交後、這段回調執行前，onSnapshot 可能已先套用他人更新的新版資料；
          // 只在畫面仍停留在送出時的版本才合併，避免把記憶體狀態倒退回舊版
          if ((state.room.updatedAt ?? null) === baseVersion) state.room = { ...state.room, ...committed };
          if (!state.ownVersions) state.ownVersions = new Set();
          state.ownVersions.add(sanitized.updatedAt);
          if (state.ownVersions.size > 50) state.ownVersions.delete(state.ownVersions.values().next().value);
        }
        if (committed && state.room?.companionShareToken) {
          const published = await publishPublicCompanion(targetRoomId, state.room);
          if (!published) showToast("行程已儲存，但手機旅伴公開摘要同步失敗", "warn");
        }
        if (successMsg) showToast(successMsg, "success");
        return { ok: true };
      } catch (err) {
        console.error("Update room error:", err);
        const writeOffline = isOfflineWriteError(err);
        if (err.code === "stale-base") {
          showToast("此行程剛被其他裝置更新，您的修改未送出，以免蓋掉對方的內容。請確認畫面是最新版後再操作一次。", "warn");
        } else if (writeOffline) {
          // 離線打卡由呼叫端自己提示「已蓋上本機打卡」，避免同時跳出矛盾的紅色錯誤
          if (!silentOffline) showToast("目前連不上伺服器，修改未儲存。請確認網路後再試。", "error");
        } else {
          showToast(`儲存失敗：${err.code === "permission-denied" ? "您的目前角色或日期沒有修改權限" : err.message}`, "error");
        }
        return { ok: false, offline: writeOffline, code: err.code || "unknown" };
      }
    }

    async function deleteCurrentRoom() {
      const code = state.roomId;
      if (state.isDemoMode) {
        state.recentRooms = state.recentRooms.filter(r => r.roomId !== code);
        delete state.demoRoomsMap[code];
        saveDemoRooms();
        state.room = null;
        showToast(`已刪除單機預覽房間 ${code}`, "info");
        leaveWorkspace();
        return;
      }
      try {
        await purgeMemberEmails(code); // 房間刪除後規則就無法再刪子集合，必須先清
        await deleteDoc(doc(db, "rooms", code));
        removeCachedRoom(state.user.uid, code);
        showToast(`已永久刪除行程房間 ${code}`, "success");
        leaveWorkspace();
      } catch (err) {
        console.error("Delete room error:", err);
        showToast(`刪除失敗（僅限主控者可刪除）：${err.message}`, "error");
      }
    }

    async function refreshRoomLiveRateNow() {
      if (!state.room) return;
      const cur = getRoomCurrency(state.room);
      const base = getRoomBaseCurrency(state.room);
      showToast(`正在查詢最新 ${cur} → ${base} 線上匯率…`, "info");
      try {
        await loadAllRatesToTwd(true);
        const res = await fetchLiveExchangeRate(cur, base, true);
        state.pendingLiveRateOffer = null;
        if (isOwner()) {
          const ok = await safeUpdateRoom({
            exchangeRate: res.rate,
            rateSource: `即時線上匯率 (${res.source})`,
            rateUpdatedAt: res.updatedAt
          }, `已更新即時匯率：1 ${cur} ≈ ${formatRateDisplay(res.rate)} ${base}`);
          // 同步手機換算器，否則切到手機旅伴仍顯示舊匯率
          if (ok && state.convCurrency === cur) {
            state.convRate = res.rate;
            state.convRateSource = "即時線上";
            render();
          }
        } else {
          state.room = { ...state.room, exchangeRate: res.rate, rateSource: `本機預覽 (${res.source})`, rateUpdatedAt: res.updatedAt };
          showToast(`最新線上匯率：1 ${cur} ≈ ${formatRateDisplay(res.rate)} ${base}（僅主控者可同步儲存）`, "success");
          render();
        }
      } catch (err) {
        showToast(err.message, "error");
      }
    }

    // =========================================================================
    // 9. AUTHENTICATION FLOW
    // =========================================================================
    async function handleGoogleLogin() {
      state.authError = null;
      if (isInAppBrowser() && !state.inAppBypass) {
        state.inAppWarn = true;
        try { await navigator.clipboard.writeText(location.href); } catch (_) {}
        state.authError = "偵測到您正在 LINE／Facebook 等內嵌瀏覽器，Google 不允許在此登入。已嘗試複製連結，請改用 Safari 或 Chrome 開啟（可點右上角「⋯」→「以瀏覽器開啟」，或貼上連結）。";
        render();
        return;
      }
      render();
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (err) {
        console.error("Google Login Error:", err);
        let msg = `登入失敗（${err.code || "未知錯誤"}）：${err.message}`;
        if (err.code === "auth/unauthorized-domain") {
          msg = "網域未授權（auth/unauthorized-domain）：請至 Firebase Console → Authentication → Settings → Authorized domains，新增您的 GitHub 網域（例如 帳號.github.io）。";
        } else if (err.code === "auth/popup-blocked") {
          msg = "瀏覽器封鎖了 Google 登入彈窗，請允許彈出視窗後再試一次。";
        } else if (err.code === "auth/popup-closed-by-user") {
          msg = "您已取消 Google 登入，請重新點擊登入。";
        } else if (window.self !== window.top) {
          msg = "目前位於受限預覽框內，瀏覽器已阻擋 Google 登入彈窗。請點擊下方「單機預覽體驗模式」試玩完整功能，或上傳至 GitHub Pages 正式登入。";
        }
        state.authError = msg;
        render();
      }
    }

    function startDemoMode() {
      state.isDemoMode = true;
      state.demoSimulatedRole = "owner";
      state.user = {
        uid: "demo_owner_uid",
        displayName: "旅行體驗者",
        email: "owner@tabinote.demo",
        photoURL: ""
      };
      state.recentRooms = [];
      state.demoRoomsMap = loadDemoRooms();
      const savedIds = Object.keys(state.demoRoomsMap);
      if (savedIds.length > 0) {
        state.recentRooms = savedIds.map(id => {
          const rm = state.demoRoomsMap[id];
          return {
            roomId: id,
            title: rm.title,
            subtitle: rm.subtitle,
            startDate: rm.startDate,
            daysCount: rm.daysCount,
            currency: rm.currency,
            role: "owner",
            membersCount: Object.keys(rm.members || {}).length,
            itemsCount: (rm.items || []).length
          };
        });
        state.view = "lobby";
        render();
        showToast(`已還原 ${savedIds.length} 組單機預覽行程`, "info");
        return;
      }
      createRoom({ template: "tokyo" });
    }

    async function handleSignOut() {
      if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
      stopMemberEmailsListener();
      if (state.isDemoMode) {
        state.demoRoomsMap = {};
        state.isDemoMode = false;
        state.user = null;
        state.room = null;
        state.roomId = null;
        state.view = "login";
        render();
        return;
      }
      await signOut(auth);
      showToast("已安全登出帳號", "info");
    }

    onAuthStateChanged(auth, (user) => {
      if (state.isDemoMode) return;
      if (state.isCompanionPage) {
        state.user = user || null;
        state.isPublicGuest = true;
        const token = state.pendingCompanionToken;
        state.pendingCompanionToken = "";
        if (token) enterPublicCompanion(token);
        else { state.view = "companion-link-required"; render(); }
        return;
      }
      if (user) {
        state.user = user;
        state.authError = null;
        if (state.pendingInviteCode) {
          const code = state.pendingInviteCode;
          state.pendingInviteCode = "";
          const nextUrl = state.isPureMobileMode
            ? `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}&mode=mobile`
            : `${window.location.origin}${window.location.pathname}`;
          window.history.replaceState({}, "", nextUrl);
          // 曾加入過的房間直接開啟（Firestore 本機快取秒開，離線／弱網也不會卡在 getDoc）；
          // 加入、封鎖、被移出的檢查由 enterRoom 的即時監聽在伺服器回應後處理
          const alreadyJoined = getCachedRooms(user.uid).some(r => r.roomId === code);
          // 只有離線時才走捷徑；線上一律走 joinRoomByCode 檢查封鎖並補寫成員資料
          // （否則被解除封鎖的旅伴本機仍有舊快取，會因不在 members 內而被立刻踢回大廳）
          if (!navigator.onLine && alreadyJoined) {
            enterRoom(code);
            // 離線且 Firestore 沒有該房間的本機快取時監聽不會有回應：8 秒後退回大廳，不要一直停在載入畫面
            setTimeout(() => {
              if (state.view === "loading" && state.roomId === code) {
                if (state.unsubRoom) { state.unsubRoom(); state.unsubRoom = null; }
                state.roomId = null;
                fallbackInviteToLobby();
              }
            }, 8000);
          } else {
            joinRoomByCode(code);
          }
        } else {
          state.view = "lobby";
          loadRecentRooms();
        }
      } else {
        state.user = null;
        state.room = null;
        state.roomId = null;
        state.view = state.isCompanionPage ? "companion-link-required" : "login";
        render();
      }
    });

    setTimeout(() => {
      if (state.view === "loading" && !state.user && !state.isDemoMode) {
        state.authError = "連線 Firebase 逾時（可能網路受限），請先登入或改用單機預覽體驗模式。";
        state.view = state.isCompanionPage ? "companion-link-required" : "login";
        render();
      }
    }, 6000);

    // =========================================================================
    // 10. MEMBER & DATE-SCOPED PERMISSION ACTIONS (Owner Only)
    // =========================================================================
    async function changeMemberRole(targetUid, newRole) {
      if (!isOwner()) return showToast("僅限主控者可變更成員權限", "warn");
      if (targetUid === state.room.ownerUid) return;
      const targetName = state.room.members?.[targetUid]?.name;
      if (!targetName && !state.room.members?.[targetUid]) return;
      await safeUpdateRoom((room) => {
        const members = { ...(room.members || {}) };
        if (!members[targetUid]) return null;
        members[targetUid] = { ...members[targetUid], role: newRole };
        return { members };
      }, `已將「${targetName}」權限改為「${ROLE_META[newRole].label}」`);
    }

    async function toggleGlobalDateRestriction(enableRestrict) {
      if (!isOwner()) return showToast("僅限主控者可修改日期編輯權限", "warn");
      await safeUpdateRoom(
        (room) => {
          const allDays = getAllRoomDays(room);
          const existing = Array.isArray(room.editorAllowedDays) && room.editorAllowedDays.length > 0
            ? room.editorAllowedDays
            : (allDays.length >= 3 ? allDays.slice(1, -1) : allDays);
          return { restrictEditorDays: enableRestrict, editorAllowedDays: existing };
        },
        enableRestrict ? "已啟用「共同編輯者日期限制」" : "已改為「全部日期皆可編輯」"
      );
    }

    async function toggleGlobalAllowedDay(dayNum) {
      if (!isOwner()) return showToast("僅限主控者可修改日期編輯權限", "warn");
      await safeUpdateRoom((room) => {
        const current = new Set((room.editorAllowedDays || []).map(Number));
        if (current.has(dayNum)) current.delete(dayNum);
        else current.add(dayNum);
        const sorted = Array.from(current).sort((a, b) => a - b);
        return { restrictEditorDays: true, editorAllowedDays: sorted };
      }, "已更新全體編輯者可編輯日期");
    }

    async function setGlobalAllowedDaysPreset(mode) {
      if (!isOwner()) return showToast("僅限主控者可修改日期編輯權限", "warn");
      await safeUpdateRoom(
        (room) => {
          const allDays = getAllRoomDays(room);
          let next = allDays;
          if (mode === "middle") {
            next = allDays.length >= 3 ? allDays.slice(1, -1) : allDays;
          } else if (mode === "none") {
            next = [];
          }
          return { restrictEditorDays: true, editorAllowedDays: next };
        },
        mode === "all" ? "已設為全部日期開放編輯" : (mode === "middle" ? "已設為僅限自由活動日（排除首尾日）" : "已暫時鎖定所有日期")
      );
    }

    async function toggleMemberCustomDaysMode(targetUid, enableCustom) {
      if (!isOwner()) return showToast("僅限主控者可調整個別成員日期權限", "warn");
      const target = state.room.members?.[targetUid];
      if (!target) return;
      await safeUpdateRoom(
        (room) => {
          const members = { ...(room.members || {}) };
          const cur = members[targetUid];
          if (!cur) return null;
          const fallbackDays = room.restrictEditorDays
            ? [...(room.editorAllowedDays || [])]
            : getAllRoomDays(room);
          members[targetUid] = {
            ...cur,
            customDaysEnabled: enableCustom,
            allowedDays: Array.isArray(cur.allowedDays) && cur.allowedDays.length > 0 ? cur.allowedDays : fallbackDays
          };
          return { members };
        },
        enableCustom ? `已啟用「${target.name}」的專屬可編輯日期` : `「${target.name}」已改為跟隨房間預設日期`
      );
    }

    async function toggleMemberSpecificDay(targetUid, dayNum) {
      if (!isOwner()) return showToast("僅限主控者可調整個別成員日期權限", "warn");
      const target = state.room.members?.[targetUid];
      if (!target) return;
      await safeUpdateRoom((room) => {
        const members = { ...(room.members || {}) };
        const cur = members[targetUid];
        if (!cur) return null;
        const set = new Set((cur.allowedDays || []).map(Number));
        if (set.has(dayNum)) set.delete(dayNum);
        else set.add(dayNum);
        members[targetUid] = {
          ...cur,
          customDaysEnabled: true,
          allowedDays: Array.from(set).sort((a, b) => a - b)
        };
        return { members };
      }, `已更新「${target.name}」的可編輯日期`);
    }

    async function kickMember(targetUid) {
      if (!isOwner()) return showToast("僅限主控者可移出成員", "warn");
      if (targetUid === state.room.ownerUid) return;
      const target = state.room.members?.[targetUid];
      if (!target) return;

      openConfirmModal(
        `確定要移出「${target.name}」嗎？`,
        `移出後，${state.memberEmails?.[targetUid] || target.name} 將立即中斷連線並加入本房間封鎖名單，無法使用同一邀請碼重新進入（您隨時可在封鎖名單中解除封鎖）。`,
        "確認移出並封鎖",
        async () => {
          const kickRes = await safeUpdateRoom((room) => {
            const members = { ...(room.members || {}) };
            delete members[targetUid];
            const bannedUids = Array.from(new Set([...(room.bannedUids || []), targetUid]));
            const bannedInfo = {
              ...(room.bannedInfo || {}),
              [targetUid]: {
                uid: targetUid,
                name: target.name || "旅伴",
                email: "",
                bannedAt: new Date().toISOString()
              }
            };
            return { members, bannedUids, bannedInfo };
          }, `已將「${target.name}」移出房間`);
          if (!kickRes || kickRes.ok !== false) await removeMemberEmail(state.roomId, targetUid);
        }
      );
    }

    async function unbanMember(targetUid) {
      if (!isOwner()) return showToast("僅限主控者可解除封鎖", "warn");
      const info = state.room.bannedInfo?.[targetUid];
      await safeUpdateRoom((room) => {
        const bannedUids = (room.bannedUids || []).filter(u => u !== targetUid);
        const bannedInfo = { ...(room.bannedInfo || {}) };
        delete bannedInfo[targetUid];
        return { bannedUids, bannedInfo };
      }, `已解除「${info?.name || targetUid}」的封鎖`);
    }

    async function updateDefaultRole(newDefaultRole) {
      if (!isOwner()) return showToast("僅限主控者可修改預設加入權限", "warn");
      await safeUpdateRoom({ defaultRole: newDefaultRole }, `新成員預設權限已更新為「${ROLE_META[newDefaultRole].label}」`);
    }

    // =========================================================================
    // 11. AGENTBASE MULTI-CURRENCY AI PARSER (Pipe Format + Messy Notes)
    // =========================================================================
    function extractCostAndCurrency(text, fallbackCurrency = "TWD") {
      if (!text) return { cost: 0, costCurrency: fallbackCurrency };
      const str = String(text).trim();

      const patterns = [
        { code: "TWD", re: /(?:TWD|NTD|NT\$|台幣|新台幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:TWD|NTD|NT\$|台幣|新台幣)/i },
        { code: "HKD", re: /(?:HKD|HK\$|港幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:HKD|港幣)/i },
        { code: "SGD", re: /(?:SGD|S\$|新幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:SGD|新幣)/i },
        { code: "AUD", re: /(?:AUD|A\$|澳幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:AUD|澳幣)/i },
        { code: "CAD", re: /(?:CAD|CA\$|加幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:CAD|加幣)/i },
        { code: "CNY", re: /(?:CNY|RMB|CN¥|人民幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:CNY|RMB|人民幣)/i },
        { code: "CHF", re: /(?:CHF|瑞士法郎)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:CHF|瑞士法郎)/i },
        { code: "MYR", re: /(?:MYR|RM|馬幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:MYR|RM|馬幣)/i },
        { code: "JPY", re: /(?:JPY|¥|￥|日圓|日幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:JPY|円|日圓|日幣)/i },
        { code: "KRW", re: /(?:KRW|₩|韓元|韓幣)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:KRW|韓元|韓幣)/i },
        { code: "THB", re: /(?:THB|฿|泰銖)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:THB|泰銖)/i },
        { code: "EUR", re: /(?:EUR|€|歐元)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:EUR|歐元)/i },
        { code: "GBP", re: /(?:GBP|£|英鎊)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:GBP|英鎊)/i },
        { code: "VND", re: /(?:VND|₫|越南盾)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:VND|越南盾)/i },
        { code: "USD", re: /(?:USD|US\$|\$|美元|美金)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:USD|美元|美金)/i }
      ];

      Object.values(CURRENCIES).forEach(c => {
        if (c.isCustom) {
          patterns.push({
            code: c.code,
            re: new RegExp(`(?:${c.code})\\s*([\\d,]+(?:\\.\\d+)?)|([\\d,]+(?:\\.\\d+)?)\\s*(?:${c.code})`, "i")
          });
        }
      });

      for (const p of patterns) {
        const m = str.match(p.re);
        if (m) {
          const val = Number((m[1] || m[2] || "0").replace(/,/g, ""));
          return { cost: Number.isNaN(val) ? 0 : val, costCurrency: p.code };
        }
      }

      const numOnly = str.match(/^([\d,]+(?:\.\d+)?)\s*(?:元)?$/);
      if (numOnly) {
        return { cost: Number(numOnly[1].replace(/,/g, "")) || 0, costCurrency: fallbackCurrency };
      }
      const fallbackYuan = str.match(/([\d,]+(?:\.\d+)?)\s*元/);
      if (fallbackYuan) {
        return { cost: Number(fallbackYuan[1].replace(/,/g, "")) || 0, costCurrency: fallbackCurrency };
      }

      return { cost: 0, costCurrency: fallbackCurrency };
    }




    function parseMessyNotes(rawText, maxDays = 5, defaultCurrency = "TWD") {
      const lines = rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const parsed = [];
      let currentDay = 1;

      for (const line of lines) {
        const standaloneDay = line.match(/^(?:Day\s*|D|第\s*)(\d{1,2})\s*(?:天|日)?[：:\s]*$/i);
        if (standaloneDay) {
          currentDay = Math.max(1, Math.min(Number(standaloneDay[1]), maxDays));
          continue;
        }

        const dayMatch = line.match(/^\s*[(\[【]?\s*(?:Day\s*|D)(\d{1,2})(?=\s|$|[：:|)\]】\-–])|(?:^|[\s|(\[【])Day\s*(\d{1,2})(?=\s|$|[：:|)\]】\-–])|第\s*(\d{1,2})\s*[天日]/i);
        if (dayMatch) currentDay = Math.max(1, Math.min(Number(dayMatch[1] || dayMatch[2] || dayMatch[3]), maxDays));

        if (line.includes("|")) {
          const cols = line.split("|").map(c => c.trim());
          if (cols.length >= 3) {
            const timeCol = cols[0].replace(/(?:Day\s*|D|第\s*)\d{1,2}\s*(?:天|日)?[：:\s]*/i, "").trim();
            const tm = timeCol.match(/(\d{1,2}:\d{2})\s*(?:[-–~到至]\s*(\d{1,2}:\d{2}))?/);
            const startTime = tm && isValidClock(tm[1]) ? tm[1].padStart(5, "0") : "10:00";
            let endTime = tm && tm[2] && isValidClock(tm[2]) ? tm[2].padStart(5, "0") : "";
            if (!endTime) {
              const mins = (timeToMinutes(startTime) ?? 600) + 90;
              endTime = `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
            }

            const title = cols[1] || "匯入行程項目";
            const category = mapCategoryLabel(cols[2] || title);
            const { cost, costCurrency } = extractCostAndCurrency(cols[3] || "0", defaultCurrency);
            const location = cols[5] || "";
            const notesRaw = cols[6] || "";
            const refMatch = notesRaw.match(/(?:預約代號|訂位代號|代號|編號|訂單|Ref|Code)[：:\s]*([A-Z0-9-]{3,18})/i);
            const bookingRef = refMatch && refMatch[1] !== "無" ? refMatch[1].toUpperCase() : "";
            const status = mapStatusLabel(cols[4], bookingRef);
            const cleanNotes = notesRaw.replace(/(?:預約代號|訂位代號)[：:\s]*(?:無|[A-Z0-9-]{3,18})[；;，,\s]*/i, "").trim();

            parsed.push({
              id: newId("it_"),
              day: currentDay,
              startTime,
              endTime,
              title,
              location,
              category,
              cost,
              costCurrency,
              status,
              bookingRef,
              notes: cleanNotes,
              checked: false
            });
            continue;
          }
        }

        const timeMatch = line.match(/(\d{1,2}:\d{2})\s*(?:[-–~到至]\s*(\d{1,2}:\d{2}))?/);
        const { cost, costCurrency } = extractCostAndCurrency(line, defaultCurrency);
        const refMatch = line.match(/(?:代號|編號|訂單|Ref|Code)[：:\s]*([A-Z0-9-]{4,18})/i);

        if (!timeMatch && cost === 0 && !refMatch && line.length < 10) continue;
        if (/^(?:Day\s*\d|第\d+天)/i.test(line) && !timeMatch && cost === 0) continue;

        const startTime = timeMatch && isValidClock(timeMatch[1]) ? timeMatch[1].padStart(5, "0") : "10:00";
        let endTime = timeMatch && timeMatch[2] && isValidClock(timeMatch[2]) ? timeMatch[2].padStart(5, "0") : "";
        if (!endTime) {
          const mins = (timeToMinutes(startTime) ?? 600) + 90;
          endTime = `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
        }

        const bookingRef = refMatch ? refMatch[1].toUpperCase() : "";
        const category = mapCategoryLabel(line);
        const status = mapStatusLabel(line, bookingRef);

        let title = line
          .replace(/(?:Day\s*|D|第\s*)\d{1,2}\s*(?:天|日)?[：:\s]*/i, "")
          .replace(/\d{1,2}:\d{2}\s*(?:[-–~到至]\s*\d{1,2}:\d{2})?/, "")
          .replace(/(?:TWD|NTD|NT\$|HKD|HK\$|SGD|S\$|AUD|A\$|CAD|CA\$|CNY|RMB|CN¥|CHF|MYR|RM|JPY|¥|￥|KRW|₩|THB|฿|EUR|€|GBP|£|VND|₫|USD|US\$|\$|台幣|新台幣|日圓|日幣|韓元|美元|歐元|泰銖|英鎊|港幣|人民幣)\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?\s*(?:TWD|NTD|JPY|KRW|USD|EUR|THB|GBP|HKD|CNY|RMB|MYR|円|日圓|日幣|台幣|新台幣|韓元|美元|歐元|泰銖|英鎊|港幣|元)/gi, "")
          .replace(/(?:代號|編號|訂單|Ref|Code)[：:\s]*[A-Z0-9-]{4,18}/gi, "")
          .replace(/[（(](?:已確認|待預約|現場購票)[）)]/g, "")
          .replace(/^[\s•\-–—：:,，]+|[\s•\-–—：:,，]+$/g, "")
          .trim();

        if (!title) title = "匯入行程項目";
        if (title.length > 40) title = title.slice(0, 40) + "…";

        parsed.push({
          id: newId("it_"),
          day: currentDay,
          startTime,
          endTime,
          title,
          location: "",
          category,
          cost,
          costCurrency,
          status,
          bookingRef,
          notes: line,
          checked: false
        });
      }
      return parsed;
    }

    // =========================================================================
    // 12. ADAPTIVE MODALS (Bottom Sheet on Mobile, Centered Dialog on Tablet/Desktop)
    // =========================================================================
    // =========================================================================
    // 彈窗無障礙：role="dialog"、焦點移入／循環／還原、背景 inert
    // =========================================================================
    let dialogOpener = null;
    let dialogSeq = 0;

    function setBackgroundInert(on) {
      const app = document.getElementById("app");
      if (!app) return;
      try { app.inert = on; } catch {}
      if (on) app.setAttribute("aria-hidden", "true"); else app.removeAttribute("aria-hidden");
    }

    function activateDialog(panelEl) {
      if (!panelEl) return;
      if (!dialogOpener) dialogOpener = document.activeElement;   // 彈窗內再開彈窗時，不覆蓋最初的觸發元素
      panelEl.setAttribute("role", "dialog");
      panelEl.setAttribute("aria-modal", "true");
      panelEl.setAttribute("tabindex", "-1");
      const heading = panelEl.querySelector("h1,h2,h3");
      if (heading) {
        if (!heading.id) heading.id = `dialog-title-${++dialogSeq}`;
        panelEl.setAttribute("aria-labelledby", heading.id);
      }
      setBackgroundInert(true);
      try { panelEl.focus({ preventScroll: true }); } catch {}
    }

    function deactivateDialogIfNoneOpen() {
      const modalOpen = !document.getElementById("modal-root").classList.contains("hidden");
      const sheetOpen = !document.getElementById("sheet-root").classList.contains("hidden");
      if (modalOpen || sheetOpen) return;
      setBackgroundInert(false);
      const opener = dialogOpener;
      dialogOpener = null;
      if (opener && document.contains(opener) && typeof opener.focus === "function") {
        try { opener.focus({ preventScroll: true }); } catch {}
      }
    }

    function closeModal() {
      const root = document.getElementById("modal-root");
      root.classList.add("hidden");
      root.innerHTML = "";
      deactivateDialogIfNoneOpen();
    }

    function openModal(htmlContent, maxWidthClass = "max-w-2xl") {
      const root = document.getElementById("modal-root");
      root.innerHTML = `
        <div class="fixed inset-0 bg-sumi/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto" id="modal-backdrop">
          <div class="bg-ivory border-t sm:border border-sand rounded-t-3xl sm:rounded-2xl shadow-float w-full ${maxWidthClass} max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden animate-fade-up" onclick="event.stopPropagation()">
            <div class="sheet-grip sm:hidden pt-3 pb-2 bg-washi/70 flex justify-center shrink-0">
              <div class="w-10 h-1 rounded-full bg-sand"></div>
            </div>
            ${htmlContent}
          </div>
        </div>
      `;
      root.classList.remove("hidden");
      document.getElementById("modal-backdrop").addEventListener("click", closeModal);
      const modalPanel = root.querySelector("#modal-backdrop > div");
      activateDialog(modalPanel);
      attachSheetDrag(modalPanel, modalPanel.querySelector(".sheet-grip"), closeModal, false);
    }

    function openConfirmModal(title, message, confirmLabel, onConfirm) {
      openModal(`
        <div class="p-5 sm:p-6 pb-safe">
          <h3 class="font-serif text-lg sm:text-xl font-bold text-sumi">${escapeHtml(title)}</h3>
          <p class="mt-2 text-sm text-stone leading-relaxed">${escapeHtml(message)}</p>
          <div class="mt-6 flex flex-col-reverse sm:flex-row justify-end gap-2.5 sm:gap-3">
            <button id="cm-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper transition">取消</button>
            <button id="cm-ok" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-akane text-white text-sm font-medium hover:bg-akane/90 transition">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      `, "max-w-md");
      document.getElementById("cm-cancel").onclick = closeModal;
      document.getElementById("cm-ok").onclick = () => { closeModal(); onConfirm(); };
    }

    function currencyOptionsHtml(selectedCode) {
      const code = String(selectedCode || "JPY").toUpperCase();
      const opts = Object.values(CURRENCIES).map(c =>
        `<option value="${escapeHtml(c.code)}" ${c.code === code ? "selected" : ""}>${escapeHtml(c.code)} - ${escapeHtml(c.name)} (${escapeHtml(c.symbol.trim())})</option>`
      );
      // 房間使用了本機沒有的自訂幣別時補上保留選項，避免 <select> 退回第一項（TWD）後被儲存覆寫
      if (!CURRENCIES[code]) {
        opts.unshift(`<option value="${escapeHtml(code)}" selected>${escapeHtml(code)} - 自訂幣別（保留目前設定）</option>`);
      }
      return opts.join("");
    }

    // Create Room Modal
    function openCreateRoomModal() {
      let currentRateSource = "預設參考匯率";
      let currentRateUpdatedAt = "";

      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div>
            <h3 class="font-serif text-lg font-bold">建立全新旅行行程房間</h3>
          </div>
          <button aria-label="關閉" id="m-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
        </div>
        <div class="px-5 pt-4 sm:px-6">
          <div class="flex items-center justify-between text-xs text-stone"><span id="cr-step-label">第 1 步，共 2 步</span><span id="cr-step-hint">選目的地與範本</span></div>
          <div class="mt-2 h-1.5 rounded-full bg-paper overflow-hidden"><div id="cr-step-progress" class="h-full w-1/2 rounded-full bg-akane transition-all"></div></div>
        </div>
        <form id="create-room-form" class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto">
          <section data-create-step="1" class="space-y-4" aria-label="選擇目的地與範本">
            <div class="p-3.5 rounded-xl bg-washi border border-sand space-y-2">
              <div class="text-xs font-bold text-sumi">先選一個最接近的範本</div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <label class="cursor-pointer"><input type="radio" name="template" value="tokyo" checked class="peer sr-only" /><div class="p-2.5 rounded-xl border border-sand bg-ivory peer-checked:border-akane peer-checked:bg-akane/5 text-center font-medium transition">🗼 東京 5天4夜<div class="text-xs text-stone font-mono mt-0.5">JPY 日圓</div></div></label>
                <label class="cursor-pointer"><input type="radio" name="template" value="seoul" class="peer sr-only" /><div class="p-2.5 rounded-xl border border-sand bg-ivory peer-checked:border-akane peer-checked:bg-akane/5 text-center font-medium transition">🏯 首爾 4天3夜<div class="text-xs text-stone font-mono mt-0.5">KRW 韓元</div></div></label>
                <label class="cursor-pointer"><input type="radio" name="template" value="bangkok" class="peer sr-only" /><div class="p-2.5 rounded-xl border border-sand bg-ivory peer-checked:border-akane peer-checked:bg-akane/5 text-center font-medium transition">🌴 曼谷 5天4夜<div class="text-xs text-stone font-mono mt-0.5">THB 泰銖</div></div></label>
                <label class="cursor-pointer"><input type="radio" name="template" value="blank" class="peer sr-only" /><div class="p-2.5 rounded-xl border border-sand bg-ivory peer-checked:border-akane peer-checked:bg-akane/5 text-center font-medium transition">🌍 空白自訂<div class="text-xs text-stone font-mono mt-0.5">全球通用</div></div></label>
              </div>
            </div>
            <div>
              <label class="block text-xs font-medium text-stone mb-1" for="cr-title">這趟旅行叫什麼？</label>
              <input id="cr-title" name="title" required value="東京 5 天 4 夜自由行" class="w-full min-w-0 px-3.5 py-3 rounded-xl border border-sand bg-washi/60 text-sm focus:outline-none focus:border-indigo" />
            </div>
            <div>
              <label class="block text-xs font-medium text-stone mb-1" for="cr-sub">想去的地方或旅途重點（可略過）</label>
              <input id="cr-sub" name="subtitle" value="淺草・晴空塔・澀谷・迪士尼・川越" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm focus:outline-none focus:border-indigo" />
            </div>
          </section>

          <section data-create-step="2" class="hidden space-y-4" aria-label="設定日期與預算">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
              <div class="min-w-0"><label class="block text-xs font-medium text-stone mb-1" for="cr-start-date">出發日期</label><input id="cr-start-date" name="startDate" type="date" required value="${defaultTripStart()}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" /></div>
              <div class="min-w-0"><label class="block text-xs font-medium text-stone mb-1" for="cr-days">旅遊天數（1–14 天）</label><input id="cr-days" name="daysCount" type="number" min="1" max="14" required value="5" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" /></div>
              <div class="sm:col-span-2"><label class="block text-xs font-medium text-stone mb-1" for="cr-budget">總預算（可先用範本建議值）</label><input id="cr-budget" name="budgetBase" type="number" min="1" step="any" required value="45000" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" /></div>
            </div>
            <details class="p-3.5 rounded-xl bg-washi border border-sand">
              <summary class="cursor-pointer text-xs font-medium text-indigo">幣別與匯率設定（可稍後調整）</summary>
              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 mt-3">
                <div class="min-w-0"><label class="block text-xs font-medium text-stone mb-1" for="cr-cur">旅遊當地幣別</label><select id="cr-cur" name="currency" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-ivory text-sm">${currencyOptionsHtml("JPY")}</select></div>
                <div class="min-w-0"><label class="block text-xs font-medium text-stone mb-1" for="cr-base">預算顯示幣別</label><select id="cr-base" name="baseCurrency" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-ivory text-sm">${currencyOptionsHtml("TWD")}</select></div>
                <div class="sm:col-span-2 p-3 rounded-xl bg-ivory border border-sand space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2"><label class="text-xs font-medium text-sumi">匯率 (1 <span id="cr-lbl-cur" class="font-mono font-bold">JPY</span> → <span id="cr-lbl-base" class="font-mono font-bold">TWD</span>)</label><span id="cr-rate-badge" class="text-xs px-2 py-0.5 rounded-full bg-paper border border-sand text-stone">查詢線上匯率中…</span></div>
                  <div class="flex flex-col sm:flex-row gap-2"><input id="cr-rate" name="exchangeRate" type="number" inputmode="decimal" step="0.00001" min="0.00001" required value="0.215" class="w-full sm:flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-sand bg-washi text-sm font-mono" /><button type="button" id="cr-fetch-btn" class="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition whitespace-nowrap">🔄 更新匯率</button></div>
                </div>
              </div>
            </details>
            <p class="text-xs text-stone">建立後可以邀請旅伴，再慢慢補上每天的安排。</p>
          </section>

          <div class="pt-3 flex flex-col-reverse sm:flex-row justify-between gap-2.5 sm:gap-3 border-t border-sand">
            <button type="button" id="m-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">取消</button>
            <div class="flex flex-col-reverse sm:flex-row gap-2">
              <button type="button" id="cr-back" class="hidden w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">上一步</button>
              <button type="button" id="cr-next" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium hover:bg-indigo/90">下一步：日期與預算 →</button>
              <button type="submit" id="cr-submit" class="hidden w-full sm:w-auto px-5 py-2.5 rounded-xl bg-akane text-white text-sm font-medium hover:bg-akane/90">建立旅行房間</button>
            </div>
          </div>
        </form>
      `);

      const curEl = document.getElementById("cr-cur");
      const baseEl = document.getElementById("cr-base");
      const rateEl = document.getElementById("cr-rate");
      const badgeEl = document.getElementById("cr-rate-badge");

      let createRateSeq = 0;
      async function doFetchCreateRate(force = false) {
        const seq = ++createRateSeq;
        const f = curEl.value, t = baseEl.value;
        // 先以內建參考匯率填入，避免查詢尚未完成就送出時存進前一個幣別的匯率
        try {
          const fb = f === t ? 1 : Number((getRateToTwd(f, null) / Math.max(0.0001, getRateToTwd(t, null))).toPrecision(5));
          if (Number.isFinite(fb) && fb > 0) rateEl.value = fb;
        } catch (_) {}
        document.getElementById("cr-lbl-cur").textContent = f;
        document.getElementById("cr-lbl-base").textContent = t;
        badgeEl.textContent = "查詢中…";
        badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-amber/15 border border-amber/30 text-amber-ink";
        try {
          const res = await fetchLiveExchangeRate(f, t, force);
          if (seq !== createRateSeq) return;
          rateEl.value = res.rate;
          currentRateSource = `即時線上匯率 (${res.source})`;
          currentRateUpdatedAt = res.updatedAt;
          badgeEl.textContent = `✓ 即時線上匯率 (${new Date(res.updatedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })})`;
          badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-matcha/15 border border-matcha/30 text-matcha font-medium";
        } catch {
          if (seq !== createRateSeq) return;
          // 查詢失敗：用內建參考匯率表換算，不要讓欄位停在寫死的 0.215
          const fallbackRate = f === t ? 1 : Number((getRateToTwd(f, null) / Math.max(0.0001, getRateToTwd(t, null))).toPrecision(5));
          rateEl.value = fallbackRate;
          currentRateSource = "離線參考匯率";
          badgeEl.textContent = "離線參考值（可手動輸入）";
          badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-paper border border-sand text-stone";
        }
      }

      const tplPresets = {
        tokyo:   { title: "東京 5 天 4 夜自由行", sub: "淺草・晴空塔・澀谷・迪士尼・川越", days: 5, cur: "JPY", budget: 45000 },
        seoul:   { title: "首爾 4 天 3 夜美食購物行", sub: "弘大・聖水洞・景福宮・明洞・廣藏市場", days: 4, cur: "KRW", budget: 32000 },
        bangkok: { title: "曼谷 5 天 4 夜度假美食行", sub: "鄭王廟・ICONSIAM・洽圖洽・泰式按摩", days: 5, cur: "THB", budget: 30000 },
        blank:   { title: "我的全球自由行", sub: "自訂探索之旅", days: 5, cur: "USD", budget: 50000 }
      };
      let createStep = 1;
      const setCreateStep = (step) => {
        createStep = step === 2 ? 2 : 1;
        document.querySelectorAll("[data-create-step]").forEach(section => {
          section.classList.toggle("hidden", Number(section.dataset.createStep) !== createStep);
        });
        document.getElementById("cr-step-label").textContent = `第 ${createStep} 步，共 2 步`;
        document.getElementById("cr-step-hint").textContent = createStep === 1 ? "選目的地與範本" : "設定日期與預算";
        document.getElementById("cr-step-progress").style.width = createStep === 1 ? "50%" : "100%";
        document.getElementById("cr-back").classList.toggle("hidden", createStep === 1);
        document.getElementById("cr-next").classList.toggle("hidden", createStep === 2);
        document.getElementById("cr-submit").classList.toggle("hidden", createStep === 1);
      };
      document.getElementById("cr-next").onclick = () => {
        const titleInput = document.getElementById("cr-title");
        if (!titleInput.reportValidity()) return;
        setCreateStep(2);
        document.getElementById("cr-start-date").focus({ preventScroll: true });
      };
      document.getElementById("cr-back").onclick = () => {
        setCreateStep(1);
        document.getElementById("cr-title").focus({ preventScroll: true });
      };
      document.querySelectorAll('input[name="template"]').forEach(radio => {
        radio.onchange = () => {
          const p = tplPresets[radio.value];
          if (!p) return;
          document.getElementById("cr-title").value = p.title;
          document.getElementById("cr-sub").value = p.sub;
          document.getElementById("cr-days").value = p.days;
          curEl.value = p.cur;
          document.getElementById("cr-budget").value = p.budget;
          doFetchCreateRate(false);
        };
      });

      curEl.onchange = () => doFetchCreateRate(false);
      baseEl.onchange = () => doFetchCreateRate(false);
      rateEl.oninput = () => {
        currentRateSource = "手動自訂";
        badgeEl.textContent = "手動自訂匯率";
        badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-indigo/10 border border-indigo/25 text-indigo";
      };
      document.getElementById("cr-fetch-btn").onclick = () => doFetchCreateRate(true);
      document.getElementById("m-close").onclick = closeModal;
      document.getElementById("m-cancel").onclick = closeModal;

      doFetchCreateRate(false);

      document.getElementById("create-room-form").onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        closeModal();
        createRoom({
          template: fd.get("template"),
          title: fd.get("title").trim(),
          subtitle: fd.get("subtitle").trim(),
          startDate: fd.get("startDate"),
          daysCount: Number(fd.get("daysCount")),
          currency: fd.get("currency"),
          baseCurrency: fd.get("baseCurrency"),
          exchangeRate: Number(fd.get("exchangeRate")),
          rateSource: currentRateSource,
          rateUpdatedAt: currentRateUpdatedAt,
          budgetBase: Number(fd.get("budgetBase"))
        });
      };
    }

    // Editable Room Settings Modal
    function openRoomSettingsModal() {
      const r = state.room;
      if (!r) return;
      const owner = isOwner();
      const dis = owner ? "" : "disabled";
      const cur = getRoomCurrency(r);
      const base = getRoomBaseCurrency(r);
      const rate = getRoomRate(r);
      let currentRateSource = r.rateSource || "手動自訂";
      let currentRateUpdatedAt = r.rateUpdatedAt || "";

      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div>
            <div class="flex items-center gap-2">
              <h3 class="font-serif text-lg font-bold">⚙️ 房間設定</h3>
              <span class="font-mono text-xs px-2 py-0.5 rounded bg-paper border border-sand font-bold">${escapeHtml(state.roomId)}</span>
            </div>
            ${!owner ? `<div class="mt-1 text-xs text-amber-ink font-medium">🔒 僅主控者可修改房間設定（目前為檢視狀態）</div>` : ""}
          </div>
          <button aria-label="關閉" id="rs-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
        </div>

        <form id="room-settings-form" class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            <div class="sm:col-span-2">
              <label class="block text-xs font-medium text-stone mb-1">行程房間名稱 *</label>
              <input name="title" ${dis} required value="${escapeHtml(r.title)}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm disabled:opacity-65 focus:outline-none focus:border-indigo" />
            </div>
            <div class="sm:col-span-2">
              <label class="block text-xs font-medium text-stone mb-1">副標題／旅途重點</label>
              <input name="subtitle" ${dis} value="${escapeHtml(r.subtitle || "")}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm disabled:opacity-65 focus:outline-none focus:border-indigo" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">出發日期</label>
              <input name="startDate" type="date" ${dis} required value="${escapeHtml(r.startDate || defaultTripStart())}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono disabled:opacity-65" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">旅遊天數 (1–14 天)</label>
              <input name="daysCount" type="number" min="1" max="14" ${dis} required value="${Number(r.daysCount || 5)}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono disabled:opacity-65" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">旅遊當地幣別</label>
              <select id="rs-cur" name="currency" ${dis} class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm disabled:opacity-65">
                ${currencyOptionsHtml(cur)}
              </select>
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">結算幣別</label>
              <select id="rs-base" name="baseCurrency" ${dis} class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm disabled:opacity-65">
                ${currencyOptionsHtml(base)}
              </select>
            </div>

            <div class="sm:col-span-2 p-3.5 rounded-xl bg-washi border border-sand space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="text-xs font-medium text-sumi">
                  匯率設定 (1 <span id="rs-lbl-cur" class="font-mono font-bold">${cur}</span> → <span id="rs-lbl-base" class="font-mono font-bold">${base}</span>)
                </label>
                <span id="rs-rate-badge" class="text-xs px-2 py-0.5 rounded-full bg-paper border border-sand text-stone">
                  ${escapeHtml(currentRateSource)}${currentRateUpdatedAt ? ` · ${new Date(currentRateUpdatedAt).toLocaleDateString("zh-TW")}` : ""}
                </span>
              </div>
              <div class="flex flex-col sm:flex-row gap-2">
                <input id="rs-rate" name="exchangeRate" type="number" inputmode="decimal" step="0.00001" min="0.00001" ${dis} required value="${rate}" class="w-full sm:flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-sand bg-ivory text-sm font-mono disabled:opacity-65" />
                ${owner ? `<button type="button" id="rs-fetch-btn" class="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition whitespace-nowrap">🔄 立即查詢最新匯率</button>` : ""}
              </div>
            </div>

            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">總預算</label>
              <input name="budgetBase" type="number" min="1" step="any" ${dis} required value="${Number(r.budgetBase ?? r.budgetTwd ?? 45000)}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono disabled:opacity-65" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">新成員預設加入權限</label>
              <select name="defaultRole" ${dis} class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm disabled:opacity-65">
                <option value="viewer" ${r.defaultRole !== "editor" ? "selected" : ""}>👁️ 僅限檢視（推薦）</option>
                <option value="editor" ${r.defaultRole === "editor" ? "selected" : ""}>✏️ 共同編輯</option>
              </select>
            </div>
          </div>

          ${owner ? `
            <div class="pt-3 flex flex-col-reverse sm:flex-row justify-end gap-2.5 sm:gap-3 border-t border-sand">
              <button type="button" id="rs-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">取消</button>
              <button type="submit" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium hover:bg-indigo/90">儲存房間設定</button>
            </div>

            <div class="mt-4 p-4 rounded-xl bg-akane/5 border border-akane/30 space-y-3">
              <div class="text-xs font-bold text-akane-ink">⚠️ 危險區域：刪除整個行程房間</div>
              <p class="text-xs text-stone">刪除後所有行程、原始文件與成員紀錄將永久清除。請輸入房間代碼 <strong class="font-mono text-sumi">${escapeHtml(state.roomId)}</strong> 以確認：</p>
              <div class="flex flex-col sm:flex-row gap-2">
                <input id="rs-del-code" placeholder="輸入 ${escapeHtml(state.roomId)}" class="w-full sm:flex-1 min-w-0 px-3 py-2 rounded-xl border border-akane/35 bg-white text-xs font-mono uppercase" />
                <button type="button" id="rs-del-btn" class="w-full sm:w-auto px-4 py-2 rounded-xl bg-akane text-white text-xs font-medium hover:bg-akane/90 whitespace-nowrap">永久刪除房間</button>
              </div>
            </div>
          ` : `
            <div class="pt-3 flex justify-end border-t border-sand">
              <button type="button" id="rs-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">關閉</button>
            </div>
          `}
        </form>
      `);

      document.getElementById("rs-close").onclick = closeModal;
      document.getElementById("rs-cancel").onclick = closeModal;

      if (owner) {
        const curEl = document.getElementById("rs-cur");
        const baseEl = document.getElementById("rs-base");
        const rateEl = document.getElementById("rs-rate");
        const badgeEl = document.getElementById("rs-rate-badge");

        let settingsRateSeq = 0;
        let lastSettingsPair = curEl.value + ">" + baseEl.value;
        async function doFetchSettingsRate(force = false) {
          const seq = ++settingsRateSeq;
          const f = curEl.value, t = baseEl.value;
          // 幣別組合變更時，先以內建參考匯率填入，避免查詢尚未完成就送出時存進舊幣別的匯率
          if (lastSettingsPair !== f + ">" + t) {
            lastSettingsPair = f + ">" + t;
            try {
              const fb = f === t ? 1 : Number((getRateToTwd(f, null) / Math.max(0.0001, getRateToTwd(t, null))).toPrecision(5));
              if (Number.isFinite(fb) && fb > 0) rateEl.value = fb;
            } catch (_) {}
          }
          document.getElementById("rs-lbl-cur").textContent = f;
          document.getElementById("rs-lbl-base").textContent = t;
          badgeEl.textContent = "查詢最新線上匯率中…";
          badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-amber/15 border border-amber/30 text-amber-ink";
          try {
            const res = await fetchLiveExchangeRate(f, t, force);
            if (seq !== settingsRateSeq) return;
            rateEl.value = res.rate;
            currentRateSource = `即時線上匯率 (${res.source})`;
            currentRateUpdatedAt = res.updatedAt;
            badgeEl.textContent = `✓ 即時線上匯率 (${new Date(res.updatedAt).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" })})`;
            badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-matcha/15 border border-matcha/30 text-matcha font-medium";
          } catch (err) {
            if (seq !== settingsRateSeq) return;
            showToast(err.message, "error");
            badgeEl.textContent = "查詢失敗，請手動輸入";
            badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-akane/10 border border-akane/30 text-akane-ink";
          }
        }

        curEl.onchange = () => doFetchSettingsRate(false);
        baseEl.onchange = () => doFetchSettingsRate(false);
        rateEl.oninput = () => {
          currentRateSource = "手動自訂";
          badgeEl.textContent = "手動自訂匯率";
          badgeEl.className = "text-xs px-2 py-0.5 rounded-full bg-indigo/10 border border-indigo/25 text-indigo";
        };
        document.getElementById("rs-fetch-btn").onclick = () => doFetchSettingsRate(true);

        document.getElementById("room-settings-form").onsubmit = async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          // 彈窗開著的期間可能有新旅伴加入或他人改了行程：一律以「送出當下」的最新房間資料為準，
          // 不能用開啟彈窗時鎖在閉包裡的 r，否則舊的 members 會把新旅伴靜默移出
          const latest = state.room;
          if (!latest) return;
          const prevCurrency = getRoomCurrency(latest);
          const newDays = Math.max(1, Math.min(14, Number(fd.get("daysCount") || 5)));

          const updatePayload = {
            title: fd.get("title").trim() || "未命名行程",
            subtitle: fd.get("subtitle").trim(),
            startDate: fd.get("startDate"),
            daysCount: newDays,
            currency: fd.get("currency"),
            baseCurrency: fd.get("baseCurrency"),
            exchangeRate: Number(fd.get("exchangeRate") || 1),
            rateSource: currentRateSource,
            rateUpdatedAt: currentRateUpdatedAt,
            budgetBase: Number(fd.get("budgetBase") || 45000),
            defaultRole: fd.get("defaultRole") === "editor" ? "editor" : "viewer"
          };

          // 只有天數真的縮減時才需要裁切日期權限（並帶上 members 欄位）；其餘情況完全不碰 members。
          // members 必須在「實際寫入的當下」才從最新房間資料計算：確認彈窗開著期間若有新旅伴加入，
          // 提前快照會讓新旅伴在確認後被靜默移出
          const shrinking = newDays < Number(latest.daysCount || 5);
          const withTrimmedMembers = (payload, room) => {
            const trimmedMembers = { ...(room.members || {}) };
            Object.keys(trimmedMembers).forEach(uid => {
              if (Array.isArray(trimmedMembers[uid].allowedDays)) {
                trimmedMembers[uid] = {
                  ...trimmedMembers[uid],
                  allowedDays: trimmedMembers[uid].allowedDays.filter(d => d >= 1 && d <= newDays)
                };
              }
            });
            return {
              ...payload,
              editorAllowedDays: (room.editorAllowedDays || []).filter(d => d >= 1 && d <= newDays),
              members: trimmedMembers
            };
          };

          const affected = (latest.items || []).filter(it => Number(it.day) > newDays);
          if (affected.length > 0) {
            closeModal();
            openConfirmModal(
              `縮減天數警告（有 ${affected.length} 筆行程位於第 ${newDays} 天之後）`,
              `將旅遊天數改為 ${newDays} 天時，原本排在 Day ${newDays + 1} 之後的 ${affected.length} 筆行程將會自動移至最後一天（Day ${newDays}）保留。確定套用嗎？`,
              `移至 Day ${newDays} 並儲存`,
              async () => {
                const freshRoom = state.room;
                if (!freshRoom) return;
                const movedItems = (freshRoom.items || []).map(it =>
                  Number(it.day) > newDays ? { ...it, day: newDays } : it
                );
                const payload = shrinking ? withTrimmedMembers(updatePayload, freshRoom) : updatePayload;
                const ok = await safeUpdateRoom({ ...payload, items: movedItems }, "已更新房間設定並保留原有行程");
                if (ok) {
                  state.convCurrency = updatePayload.currency;
                  state.convRate = updatePayload.exchangeRate;
                  if (updatePayload.currency !== prevCurrency) state.convForeign = getCurrencyMeta(updatePayload.currency).quick?.[1] || 1000;
                  render();
                }
              }
            );
            return;
          }

          // 寫入成功才關閉彈窗並套用換算器設定；失敗時保留表單內容
          if (e.target.dataset.saving === "1") return;
          e.target.dataset.saving = "1";
          const ok = await safeUpdateRoom(shrinking ? withTrimmedMembers(updatePayload, state.room || latest) : updatePayload, "房間設定已儲存並即時同步！");
          e.target.dataset.saving = "";
          if (ok) {
            state.convCurrency = updatePayload.currency;
            state.convRate = updatePayload.exchangeRate;
            if (updatePayload.currency !== prevCurrency) state.convForeign = getCurrencyMeta(updatePayload.currency).quick?.[1] || 1000;
            closeModal();
            render();
          }
        };

        document.getElementById("rs-del-btn").onclick = async () => {
          const typed = document.getElementById("rs-del-code").value.trim().toUpperCase();
          if (typed !== state.roomId) return showToast(`請正確輸入房間代碼 ${state.roomId} 才能刪除`, "warn");
          closeModal();
          await deleteCurrentRoom();
        };
      }
    }

    // Add / Edit Itinerary Item Modal (Enforces Date-Scoped Permissions + Independent Currency)
    function openItemModal(item = null, options = {}) {
      if (!canEditItems()) return showToast("您目前為「僅限檢視」權限，無法編輯行程", "warn");
      const allowedDays = getMyAllowedDays();
      if (allowedDays.length === 0) {
        return showToast("主控者已鎖定所有日期的編輯權限，目前無法新增或修改行程", "warn");
      }
      if (item && !canEditDay(item.day)) {
        return showToast(`Day ${item.day} 已被主控者鎖定，您沒有此日期的編輯權限`, "warn");
      }

      const isDuplicate = Boolean(item && options.duplicate);
      const isEdit = Boolean(item) && !isDuplicate;
      const maxDays = Number(state.room?.daysCount || 5);

      let defaultDay = state.selectedDay > 0 && canEditDay(state.selectedDay)
        ? state.selectedDay
        : allowedDays[0];

      const data = item
        ? {
            ...item,
            day: canEditDay(item.day) ? Number(item.day) : defaultDay,
            title: isDuplicate ? `${item.title || ""}（複製）` : item.title,
            checked: isDuplicate ? false : Boolean(item.checked),
            category: normalizeRoomCategory(item.category),
            cost: getItemCost(item),
            costCurrency: getItemCurrency(item, state.room)
          }
        : {
            day: defaultDay,
            startTime: "10:00",
            endTime: "11:30",
            title: "",
            location: "",
            category: "spot",
            cost: 0,
            costCurrency: "TWD",
            status: "pending",
            bookingRef: "",
            notes: ""
          };

      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div class="min-w-0">
            <h3 class="font-serif text-lg font-bold">${isEdit ? "編輯行程項目" : isDuplicate ? "複製行程項目" : "快速新增行程"}</h3>
            ${!isOwner() ? `<div class="text-xs text-indigo mt-0.5 truncate">📅 您獲授權可編輯：${escapeHtml(formatAllowedDaysSummary(allowedDays, state.room.startDate))}</div>` : ""}
          </div>
          <button aria-label="關閉" id="m-close" class="p-2 rounded-lg hover:bg-paper text-stone shrink-0">✕</button>
        </div>
        <form id="item-form" class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto">
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div class="col-span-2 sm:col-span-1 min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">天數</label>
              <select name="day" class="w-full min-w-0 px-3 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm">
                ${Array.from({ length: maxDays }, (_, i) => i + 1).map(d => {
                  const di = getDayDateInfo(state.room.startDate, d);
                  const permitted = canEditDay(d);
                  return `<option value="${d}" ${Number(data.day) === d ? "selected" : ""} ${permitted ? "" : "disabled"}>
                    Day ${d} (${di.short})${permitted ? "" : " 🔒 (已鎖定)"}
                  </option>`;
                }).join("")}
              </select>
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">開始時間</label>
              <input name="startTime" type="time" required value="${escapeHtml(data.startTime || "10:00")}" class="w-full min-w-0 px-3 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" />
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">結束時間</label>
              <input name="endTime" type="time" required value="${escapeHtml(data.endTime || "11:30")}" class="w-full min-w-0 px-3 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" />
            </div>
          </div>

          <div>
            <label class="block text-xs font-medium text-stone mb-1">行程標題 *</label>
            <input name="title" required value="${escapeHtml(data.title || "")}" placeholder="例如：樂桃航空 MM922、淺草寺參拜" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-medium" />
          </div>

          <div>
            <label class="block text-xs font-medium text-stone mb-1">地點或地址（可略過）</label>
            <input name="location" value="${escapeHtml(data.location || "")}" placeholder="景點名稱、地址或含座標的 Google 地圖連結" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm" />
          </div>

          <details class="rounded-xl border border-sand bg-washi/60 p-3.5 space-y-3" ${isEdit ? "open" : ""}>
            <summary class="cursor-pointer text-xs font-medium text-indigo">更多安排：分類、費用、預約資訊</summary>
            <div class="pt-3 space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="min-w-0">
              <div class="flex items-center justify-between mb-1"><label class="block text-xs font-medium text-stone">分類</label>${isOwner() ? `<button type="button" id="manage-categories" class="text-[11px] text-indigo hover:underline">管理分類</button>` : ""}</div>
              <select name="category" class="w-full min-w-0 px-3 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm">
                ${Object.entries(getRoomCategoryMeta()).map(([k, v]) => `<option value="${k}" ${normalizeRoomCategory(data.category) === k ? "selected" : ""}>${v.icon} ${escapeHtml(v.label)}</option>`).join("")}
              </select>
            </div>
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">預約狀態</label>
              <select name="status" class="w-full min-w-0 px-3 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm">
                ${STATUS_ORDER.map(s => `<option value="${s}" ${data.status === s ? "selected" : ""}>${STATUS_META[s].label}</option>`).join("")}
              </select>
            </div>
          </div>

          <!-- Independent Cost + Favorite Currency Selector with Live Conversion Preview -->
          <div class="p-3.5 rounded-xl bg-ivory border border-sand space-y-2.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-medium text-sumi">預估花費</label>
              <div id="item-quick-cur-wrap" class="flex flex-wrap items-center gap-1.5 text-xs"></div>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              <select id="item-cur" name="costCurrency" data-fav-currency-select="1" data-prev-val="${escapeHtml(data.costCurrency)}" class="w-full sm:w-48 min-w-0 px-2.5 py-2.5 rounded-xl border border-sand bg-ivory text-xs font-medium">
                ${buildFavoriteCurrencyOptionsHtml(data.costCurrency, true, false)}
              </select>
              <input id="item-cost" name="cost" type="number" inputmode="decimal" min="0" step="any" value="${data.cost}" class="w-full sm:flex-1 min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-ivory text-sm font-mono font-bold" />
            </div>
            <div id="item-twd-preview" class="text-xs font-mono text-indigo text-right"></div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="min-w-0">
              <label class="block text-xs font-medium text-stone mb-1">預約 / 訂房代號</label>
              <input name="bookingRef" value="${escapeHtml(data.bookingRef || "")}" placeholder="例如：REF-202604" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" />
            </div>
          </div>

          <div>
            <label class="block text-xs font-medium text-stone mb-1">備註說明</label>
            <textarea name="notes" rows="2" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm">${escapeHtml(data.notes || "")}</textarea>
          </div>
            </div>
          </details>

          <div class="pt-3 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 sm:gap-3 border-t border-sand">
            ${isEdit ? `<button type="button" id="item-del-btn" class="w-full sm:w-auto px-3.5 py-2.5 rounded-xl text-akane-ink hover:bg-akane/10 text-sm font-medium text-center">刪除此行程</button>` : `<div class="hidden sm:block"></div>`}
            <div class="flex flex-col-reverse sm:flex-row gap-2">
              <button type="button" id="m-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">取消</button>
              <button type="submit" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium hover:bg-indigo/90">${isEdit ? "儲存變更" : isDuplicate ? "建立複本" : "新增行程"}</button>
            </div>
          </div>
        </form>
      `);

      const costInput = document.getElementById("item-cost");
      const curSelect = document.getElementById("item-cur");
      const quickWrap = document.getElementById("item-quick-cur-wrap");
      const previewEl = document.getElementById("item-twd-preview");
      document.getElementById("manage-categories")?.addEventListener("click", openCategoryManagerModal);

      function renderQuickCurrencyChips() {
        const favs = getFavoriteCurrencies();
        const activeCur = curSelect.value;
        quickWrap.innerHTML = favs.map(code => `
          <button type="button" data-qcur="${code}" class="px-2.5 py-1 rounded-md border font-mono transition ${activeCur === code ? "bg-indigo text-white border-indigo font-bold" : "bg-ivory text-stone border-sand hover:bg-paper"}">
            ${code}
          </button>
        `).join("") + `
          <button type="button" id="btn-manage-fav-cur" class="px-2.5 py-1 rounded-md border border-dashed border-sand bg-ivory hover:bg-paper text-indigo font-medium transition">
            ⚙️ 管理幣別
          </button>
        `;

        quickWrap.querySelectorAll("[data-qcur]").forEach(btn => {
          btn.onclick = () => {
            curSelect.value = btn.dataset.qcur;
            curSelect.dataset.prevVal = btn.dataset.qcur;
            renderQuickCurrencyChips();
            updateItemCostPreview();
          };
        });
        quickWrap.querySelector("#btn-manage-fav-cur").onclick = () => {
          openFavoriteCurrencyPicker((selectedCode) => {
            refreshAllFavoriteCurrencySelects();
            if (selectedCode) {
              curSelect.value = selectedCode;
              curSelect.dataset.prevVal = selectedCode;
            }
            renderQuickCurrencyChips();
            updateItemCostPreview();
          });
        };
      }

      function updateItemCostPreview() {
        const amt = Number(costInput.value) || 0;
        const c = curSelect.value || "TWD";
        const base = getRoomBaseCurrency(state.room);
        const roomCur = getRoomCurrency(state.room);
        if (amt <= 0) {
          previewEl.textContent = `目前設定幣別：${c} (${getCurrencyMeta(c).name})`;
          return;
        }
        const inBase = convertAmountToBase(amt, c, state.room);
        const inRoom = convertAmountToRoomCurrency(amt, c, state.room);
        const parts = [];
        if (c !== base) parts.push(`≈ ${formatMoney(inBase, base)}`);
        if (c !== roomCur && roomCur !== base) parts.push(`≈ ${formatMoney(inRoom, roomCur)}`);
        previewEl.textContent = parts.length > 0
          ? `即時折算：${parts.join(" · ")}`
          : `本位幣計價：${formatMoney(amt, c)}`;
      }

      curSelect.onchange = () => {
        if (curSelect.value === "__ADD_CURRENCY__") {
          const prev = curSelect.dataset.prevVal || "TWD";
          curSelect.value = prev;
          openFavoriteCurrencyPicker((selectedCode) => {
            refreshAllFavoriteCurrencySelects();
            if (selectedCode) {
              curSelect.value = selectedCode;
              curSelect.dataset.prevVal = selectedCode;
            }
            renderQuickCurrencyChips();
            updateItemCostPreview();
          });
          return;
        }
        curSelect.dataset.prevVal = curSelect.value;
        renderQuickCurrencyChips();
        updateItemCostPreview();
      };
      costInput.oninput = updateItemCostPreview;

      renderQuickCurrencyChips();
      updateItemCostPreview();

      document.getElementById("m-close").onclick = closeModal;
      document.getElementById("m-cancel").onclick = closeModal;

      if (isEdit) {
        document.getElementById("item-del-btn").onclick = async () => {
          if (!canEditDay(item.day)) return showToast("無權限刪除此日期行程", "warn");
          openConfirmModal(
            "刪除此行程？",
            `確定要刪除「${item.title || "未命名行程"}」嗎？此動作無法復原。`,
            "刪除行程",
            async () => {
              // 以確認當下的最新資料為準
              const nextItems = (state.room.items || []).filter(it => it.id !== item.id);
              await safeUpdateRoom({ items: nextItems }, "已刪除行程項目");
            }
          );
        };
      }

      document.getElementById("item-form").onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const targetDay = Number(fd.get("day"));
        if (!canEditDay(targetDay)) {
          return showToast(`Day ${targetDay} 已被主控者鎖定，請選擇有權限的日期`, "warn");
        }
        const stT = fd.get("startTime"), enT = fd.get("endTime");
        if (stT && enT && enT < stT && e.target.dataset.xmOk !== stT + ">" + enT) {
          e.target.dataset.xmOk = stT + ">" + enT;
          return showToast("結束時間早於開始時間，將視為跨午夜（隔天結束）。若無誤請再按一次儲存；有誤請先修改時間。", "warn");
        }
        const selectedCur = (fd.get("costCurrency") || "TWD").toUpperCase();
        const updated = {
          id: isEdit ? item.id : newId("it_"),
          day: targetDay,
          startTime: fd.get("startTime"),
          endTime: fd.get("endTime"),
          title: fd.get("title").trim(),
          location: fd.get("location").trim(),
          category: fd.get("category"),
          cost: Number(fd.get("cost")) || 0,
          costCurrency: selectedCur === "__ADD_CURRENCY__" ? "TWD" : selectedCur,
          status: fd.get("status"),
          bookingRef: fd.get("bookingRef").trim(),
          notes: fd.get("notes").trim(),
          checked: isEdit ? Boolean(item.checked) : false,
          sourceDocId: isEdit ? (item.sourceDocId || null) : null
        };
        const items = [...(state.room.items || [])];
        if (isEdit) {
          const idx = items.findIndex(it => it.id === item.id);
          if (idx >= 0) items[idx] = updated;
        } else {
          items.push(updated);
        }
        // 寫入成功才關閉彈窗；版本衝突／斷線時保留表單內容，讓使用者可以再按一次儲存
        if (e.target.dataset.saving === "1") return;
        e.target.dataset.saving = "1";
        const ok = await safeUpdateRoom({ items }, isEdit ? "行程已更新並同步" : isDuplicate ? "已複製行程並同步" : "已新增行程並同步");
        e.target.dataset.saving = "";
        if (ok) closeModal();
      };
    }

    // AI Staged Importer Modal (Supports Pipe Format, Inline Currency/Cost Editing & Date Permissions)
    function openAiImportModal() {
      if (!canEditItems()) return showToast("您目前為「僅限檢視」權限，無法匯入行程", "warn");
      const allowedDays = getMyAllowedDays();
      if (allowedDays.length === 0) {
        return showToast("主控者已鎖定所有日期的編輯權限，目前無法匯入行程", "warn");
      }

      const roomCur = getRoomCurrency(state.room);

      const sampleNotes = `Day 1 09:45-12:25 | 去程航班：樂桃航空 MM922（台北 → 沖繩） | 交通 | TWD 3740 | 已確認 | 桃園機場第1航廈 → 那霸機場 | 預約代號: MM922-TW；機型 A320，提前 2 小時報到
Day 2 10:30-12:00 | 當地特色早午餐與手沖咖啡 | 餐飲 | ${roomCur} 1200 | 現場購票 | 市區咖啡廳 | 預約代號: 無；招牌鬆餅與冰滴咖啡
Day 2 14:00-16:00 | 美術館特展門票 | 景點 | ${roomCur} 1800 | 待預約 | 市立美術館 | 預約代號: ART-2026；需先上網預約入場時段`;

      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div>
            <span class="text-xs font-mono uppercase tracking-wider text-akane-ink font-medium">規則式多幣別解析</span>
            <h3 class="font-serif text-lg font-bold">📋 匯入行程</h3>
          </div>
          <button aria-label="關閉" id="imp-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
        </div>
        <div id="imp-body" class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto">
          ${!isOwner() ? `
            <div class="p-3 rounded-xl bg-indigo/10 border border-indigo/25 text-xs text-indigo">
              📅 <strong>日期權限提醒：</strong>您目前僅可匯入 <strong>${escapeHtml(formatAllowedDaysSummary(allowedDays, state.room.startDate))}</strong> 的行程；屬於其他已鎖定日期的項目可在預覽時調整天數或自動略過。
            </div>
          ` : ""}
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <input id="imp-title" value="格式化匯入行前筆記" placeholder="文件標題（將存檔於主控校對後台）" class="w-full sm:flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-sand bg-washi/60 text-sm" />
            <div class="flex items-center justify-between sm:justify-end gap-2">
              <div class="flex items-center gap-1.5">
                <span class="text-xs text-stone whitespace-nowrap">未標幣別預設：</span>
                <select id="imp-default-cur" data-fav-currency-select="1" data-prev-val="TWD" data-compact="1" class="px-2.5 py-2 rounded-xl border border-sand bg-washi text-xs font-medium">
                  ${buildFavoriteCurrencyOptionsHtml("TWD", true, true)}
                </select>
              </div>
              <button id="imp-sample" type="button" class="px-3 py-2 rounded-xl bg-paper hover:bg-sand/70 text-xs font-medium transition whitespace-nowrap">填入多幣別範例</button>
            </div>
          </div>
          <textarea id="imp-text" rows="7" placeholder="貼上行程筆記，或點「填入多幣別範例」" class="w-full min-w-0 p-3.5 sm:p-4 rounded-xl border border-sand bg-washi/50 text-sm leading-relaxed focus:outline-none focus:border-indigo"></textarea>
          <div class="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
            <button id="imp-cancel" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-sm font-medium hover:bg-paper">取消</button>
            <button id="imp-run" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-akane text-white text-sm font-medium hover:bg-akane/90">解析並編輯預覽 →</button>
          </div>
        </div>
      `, "max-w-3xl");

      const defCurSel = document.getElementById("imp-default-cur");
      defCurSel.onchange = () => {
        if (defCurSel.value === "__ADD_CURRENCY__") {
          const prev = defCurSel.dataset.prevVal || "TWD";
          defCurSel.value = prev;
          openFavoriteCurrencyPicker((selectedCode) => {
            refreshAllFavoriteCurrencySelects();
            if (selectedCode) {
              defCurSel.value = selectedCode;
              defCurSel.dataset.prevVal = selectedCode;
            }
          });
          return;
        }
        defCurSel.dataset.prevVal = defCurSel.value;
      };

      document.getElementById("imp-close").onclick = closeModal;
      document.getElementById("imp-cancel").onclick = closeModal;
      document.getElementById("imp-sample").onclick = () => {
        document.getElementById("imp-text").value = sampleNotes;
        document.getElementById("imp-title").value = "機票與當地行程多幣別筆記";
      };

      document.getElementById("imp-run").onclick = async () => {
        const rawText = document.getElementById("imp-text").value.trim();
        const title = document.getElementById("imp-title").value.trim() || "格式化匯入文件";
        const defaultCurrency = defCurSel.value === "__ADD_CURRENCY__" ? "TWD" : (defCurSel.value || "TWD");
        if (!rawText) return showToast("請先貼上文字或點選範例按鈕", "warn");

        const body = document.getElementById("imp-body");
        body.innerHTML = `
          <div class="py-8 space-y-5">
            <div class="text-center font-serif text-lg font-bold text-sumi">正在解析…</div>
            <div class="max-w-sm mx-auto space-y-3 text-sm">
              <div class="flex items-center gap-3 p-3 rounded-xl bg-paper border border-sand">
                <span class="w-5 h-5 rounded-full bg-akane text-white text-xs flex items-center justify-center animate-pulse">1</span>
                <span>萃取日期、時間、獨立幣別（TWD/JPY/KRW 等）與金額…</span>
              </div>
              <div class="flex items-center gap-3 p-3 rounded-xl bg-washi border border-sand opacity-65">
                <span class="w-5 h-5 rounded-full bg-indigo text-white text-xs flex items-center justify-center">2</span>
                <span>載入可單獨修改幣別與預估花費的預覽確認表…</span>
              </div>
            </div>
          </div>
        `;

          const parsed = parseMessyNotes(rawText, Number(state.room.daysCount || 5), defaultCurrency);
        if (!parsed.length) {
          closeModal();
          showToast("未能辨識出有效行程，請確認文字包含時間、管線分隔符或金額", "warn");
          return;
        }

        const maxDays = Number(state.room.daysCount || 5);
        const baseCur = getRoomBaseCurrency(state.room);

        function renderImportPreview() {
          const permittedItems = parsed.filter(it => canEditDay(it.day));
          const skippedItems = parsed.filter(it => !canEditDay(it.day));

          body.innerHTML = `
            <div class="space-y-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="text-sm font-bold text-sumi">
                  解析完成：共 ${parsed.length} 筆（可匯入 <span class="text-matcha">${permittedItems.length}</span> 筆${skippedItems.length ? `，鎖定日期略過 <span class="text-akane-ink">${skippedItems.length}</span> 筆` : ""}）
                </div>
                <button type="button" id="imp-manage-cur" class="px-2.5 py-1 rounded-lg border border-sand bg-washi hover:bg-paper text-xs font-medium text-indigo transition">
                  ⚙️ 管理常用幣別
                </button>
              </div>
              <div class="text-xs text-stone">
                確認前可調整各筆天數與花費：
              </div>

              <div class="space-y-2.5 max-h-[50dvh] sm:max-h-72 overflow-y-auto pr-1">
                ${parsed.map((it, idx) => {
                  const ok = canEditDay(it.day);
                  const inBase = convertAmountToBase(it.cost, it.costCurrency, state.room);
                  return `
                    <div class="p-3 rounded-xl border text-xs space-y-2 ${ok ? "bg-ivory border-sand" : "bg-paper/70 border-akane/30 opacity-80"}">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                          <select data-pidx="${idx}" class="imp-row-day px-2 py-1 rounded-lg border border-sand bg-washi font-mono font-bold text-xs ${ok ? "text-indigo" : "text-stone"}">
                            ${Array.from({ length: maxDays }, (_, dIdx) => dIdx + 1).map(d => {
                              const dOk = canEditDay(d);
                              return `<option value="${d}" ${Number(it.day) === d ? "selected" : ""}>Day ${d} (${getDayDateInfo(state.room.startDate, d).short})${dOk ? "" : " 🔒"}</option>`;
                            }).join("")}
                          </select>
                          <span class="font-mono text-stone shrink-0">${escapeHtml(it.startTime)}–${escapeHtml(it.endTime)}</span>
                          <span class="font-bold text-sumi break-words">${escapeHtml(it.title)}</span>
                        </div>
                        <div class="shrink-0">
                          ${ok
                            ? `<span class="px-2 py-0.5 rounded-full bg-matcha/15 text-matcha border border-matcha/30 font-medium">✓ 可匯入</span>`
                            : `<span class="px-2 py-0.5 rounded-full bg-akane/10 text-akane-ink border border-akane/30 font-medium">🔒 日期已鎖定</span>`
                          }
                        </div>
                      </div>

                      <!-- Inline Currency & Cost Editor for each imported item -->
                      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1.5 border-t border-sand/60">
                        <div class="flex items-center gap-1.5">
                          <span class="text-xs text-stone shrink-0">預估花費：</span>
                          <select data-pidx="${idx}" data-fav-currency-select="1" data-prev-val="${escapeHtml(it.costCurrency)}" data-compact="1" class="imp-row-cur px-2 py-1 rounded-lg border border-sand bg-washi text-xs font-medium">
                            ${buildFavoriteCurrencyOptionsHtml(it.costCurrency, true, true)}
                          </select>
                          <input data-pidx="${idx}" type="number" inputmode="decimal" min="0" step="any" value="${it.cost}" class="imp-row-cost flex-1 sm:w-28 min-w-0 px-2.5 py-1 rounded-lg border border-sand bg-washi font-mono text-xs font-bold" />
                        </div>
                        <div class="imp-row-base-preview font-mono text-xs text-stone text-right">
                          ${it.cost > 0 && it.costCurrency !== baseCur ? `≈ ${formatMoney(inBase, baseCur)}` : (it.cost > 0 ? `本位幣 ${formatMoney(it.cost, baseCur)}` : "")}
                        </div>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>

              <div class="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-3 border-t border-sand">
                <button id="imp-back" class="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-sand text-xs font-medium hover:bg-paper">返回修改原文</button>
                <button id="imp-confirm" ${permittedItems.length === 0 ? "disabled" : ""} class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-akane text-white text-xs font-medium hover:bg-akane/90 disabled:opacity-45 disabled:cursor-not-allowed">
                  確認匯入 ${permittedItems.length} 筆可用行程
                </button>
              </div>
            </div>
          `;

          body.querySelector("#imp-manage-cur").onclick = () => {
            openFavoriteCurrencyPicker(() => {
              renderImportPreview();
            });
          };

          body.querySelectorAll(".imp-row-day").forEach(sel => {
            sel.onchange = () => {
              const i = Number(sel.dataset.pidx);
              parsed[i].day = Number(sel.value);
              renderImportPreview();
            };
          });

          body.querySelectorAll(".imp-row-cur").forEach(sel => {
            sel.onchange = () => {
              const i = Number(sel.dataset.pidx);
              if (sel.value === "__ADD_CURRENCY__") {
                const prev = sel.dataset.prevVal || parsed[i].costCurrency || "TWD";
                sel.value = prev;
                openFavoriteCurrencyPicker((selectedCode) => {
                  if (selectedCode) parsed[i].costCurrency = selectedCode;
                  renderImportPreview();
                });
                return;
              }
              parsed[i].costCurrency = sel.value;
              sel.dataset.prevVal = sel.value;
              renderImportPreview();
            };
          });

          // 只在原地更新該列折算文字，不重建 DOM：否則改完金額直接點「確認匯入」時，
          // 失焦先觸發重繪、銷毀舊按鈕，第一次 click 會被吞掉
          body.querySelectorAll(".imp-row-cost").forEach(inp => {
            inp.oninput = () => {
              const i = Number(inp.dataset.pidx);
              parsed[i].cost = Number(inp.value) || 0;
              const previewNode = inp.closest(".p-3")?.querySelector(".imp-row-base-preview");
              if (previewNode) {
                const inBase = convertAmountToBase(parsed[i].cost, parsed[i].costCurrency, state.room);
                previewNode.textContent = parsed[i].cost > 0
                  ? (parsed[i].costCurrency !== baseCur
                      ? `≈ ${formatMoney(inBase, baseCur)}`
                      : `本位幣 ${formatMoney(parsed[i].cost, baseCur)}`)
                  : "";
              }
            };
          });

          document.getElementById("imp-back").onclick = () => {
            closeModal();
            openAiImportModal();
            const t = document.getElementById("imp-text");
            const ti = document.getElementById("imp-title");
            if (t) t.value = rawText;
            if (ti) ti.value = title;
          };

          document.getElementById("imp-confirm").onclick = async () => {
            const finalPermitted = parsed.filter(it => canEditDay(it.day));
            const finalSkipped = parsed.filter(it => !canEditDay(it.day));
            if (finalPermitted.length === 0) return;

            const docId = newId("doc_");
            const newDoc = {
              id: docId,
              title,
              rawText,
              importedAt: new Date().toISOString(),
              importedBy: state.user.displayName || "旅伴",
              verified: false,
              parsedCount: finalPermitted.length
            };
            const linkedItems = finalPermitted.map(it => ({ ...it, sourceDocId: docId }));

            // 寫入成功才關閉彈窗；失敗時保留預覽內容，不必重貼原文
            const confirmBtn = document.getElementById("imp-confirm");
            if (confirmBtn.dataset.saving === "1") return;
            confirmBtn.dataset.saving = "1";
            const ok = await safeUpdateRoom({
              items: [...(state.room.items || []), ...linkedItems],
              rawDocs: [newDoc, ...(state.room.rawDocs || [])]
            }, `✨ 成功匯入 ${linkedItems.length} 筆行程${finalSkipped.length ? `（已自動略過 ${finalSkipped.length} 筆鎖定日期項目）` : ""}！`);
            confirmBtn.dataset.saving = "";
            if (ok) closeModal();
          };
        }

        renderImportPreview();
      };
    }

    // Mobile Bottom Sheet Detail Drawer (with safe-area & scrollable height)
    let sheetCloseTimer = null;
    function openItemBottomSheet(item) {
      // 260ms 內重新開啟時，取消上一次關閉動畫的清空動作，避免新抽屜被清掉
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = null;
      const itemCur = getItemCurrency(item, state.room);
      const base = getRoomBaseCurrency(state.room);
      const cost = getItemCost(item);
      const inBase = convertAmountToBase(cost, itemCur, state.room);
      const checked = isItemChecked(item);
      const syncAction = pendingSyncAction(item);
      const dayEditable = canEditDay(item.day);
      const cat = getRoomCategoryMeta()[normalizeRoomCategory(item.category)] || CATEGORY_META.spot;
      const st = STATUS_META[item.status] || STATUS_META.onsite;
      const di = getDayDateInfo(state.room?.startDate, item.day);

      const root = document.getElementById("sheet-root");
      root.innerHTML = `
        <div class="bottom-sheet-backdrop fixed inset-0 bg-sumi/50 backdrop-blur-xs opacity-0 flex items-end sm:items-center justify-center p-0 sm:p-4" id="sheet-backdrop">
          <div class="bottom-sheet-panel w-full max-w-lg bg-washi rounded-t-3xl sm:rounded-3xl border-t sm:border border-sand shadow-float p-5 sm:p-6 pb-safe max-h-[88dvh] overflow-y-auto translate-y-full" onclick="event.stopPropagation()">
            <div class="sheet-grip sm:hidden -mt-2 pt-1 pb-3 flex justify-center"><div class="w-10 h-1 rounded-full bg-sand"></div></div>
            <div class="w-10 h-1.5 bg-sand rounded-full mx-auto mb-4 sm:hidden"></div>
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <span class="font-mono font-bold text-indigo bg-indigo/10 px-2 py-0.5 rounded">Day ${item.day} · ${di.short}</span>
                  <span class="font-mono text-stone">${escapeHtml(item.startTime)} – ${escapeHtml(item.endTime)}</span>
                  <span class="px-2 py-0.5 rounded border text-xs ${cat.badge}">${cat.icon} ${cat.label}</span>
                  ${hasPendingCheckSync(item) ? `<span class="px-2 py-0.5 rounded text-xs bg-amber/15 text-amber-ink border border-amber/40 font-medium">⏳ 待同步</span>` : ""}
                </div>
                <h3 class="mt-2 font-serif text-xl font-bold text-sumi leading-snug break-words">${escapeHtml(item.title)}</h3>
              </div>
              <button aria-label="關閉" id="sh-close" class="p-2 rounded-full bg-paper text-stone hover:text-sumi shrink-0">✕</button>
            </div>

            <div class="mt-4 space-y-3 text-sm bg-ivory p-4 rounded-2xl border border-sand">
              ${cost > 0 ? `
                <div class="flex justify-between gap-2">
                  <span class="text-stone shrink-0">預估花費</span>
                  <span class="font-mono font-medium text-right">
                    ${formatMoney(cost, itemCur)}
                    ${itemCur !== base ? `<span class="text-xs text-stone">(≈ ${formatMoney(inBase, base)})</span>` : ""}
                  </span>
                </div>
              ` : ""}
              <div class="flex justify-between items-center gap-2">
                <span class="text-stone shrink-0">預約狀態</span>
                <span class="px-2 py-0.5 rounded border text-xs ${st.badge}">${st.label}</span>
              </div>
              ${item.bookingRef ? `
                <div class="flex justify-between items-center gap-2">
                  <span class="text-stone shrink-0">預約代號</span>
                  <button id="sh-copy-ref" class="font-mono text-xs bg-paper hover:bg-sand/70 px-2.5 py-1 rounded-lg border border-sand flex items-center gap-1.5">
                    <span>${escapeHtml(item.bookingRef)}</span>
                    <span class="text-indigo font-sans font-medium">複製</span>
                  </button>
                </div>
              ` : ""}
              ${item.location ? `
                <div class="pt-2 border-t border-sand/60">
                  <div class="text-xs text-stone mb-1">地點 / 地址</div>
                  <div class="text-sumi break-words">${escapeHtml(item.location)}</div>
                </div>
              ` : ""}
              ${item.notes ? `
                <div class="pt-2 border-t border-sand/60">
                  <div class="text-xs text-stone mb-1">旅伴備註</div>
                  <div class="text-sumi/85 leading-relaxed break-words">${escapeHtml(item.notes)}</div>
                </div>
              ` : ""}
            </div>

            <div class="mt-5 grid grid-cols-2 gap-3">
              <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.location || item.title)}" target="_blank" rel="noopener" class="py-3 px-4 rounded-xl border border-sand bg-ivory hover:bg-paper text-center text-sm font-medium transition">
                🗺️ Google 地圖
              </a>
              <button id="sh-checkin" class="py-3 px-4 rounded-xl ${syncAction ? "bg-akane text-white" : checked ? "bg-paper text-sumi border border-sand" : "bg-akane text-white"} text-sm font-medium transition">
                ${syncAction ? "⬆️ " + syncAction : checked ? "取消「済」打卡" : "蓋上「済」打卡章"}
              </button>
            </div>
            ${syncAction ? `
              <button id="sh-cancel-local" class="mt-2 w-full py-2.5 rounded-xl text-xs text-stone border border-dashed border-sand hover:text-sumi hover:bg-paper transition">
                取消本機打卡（不同步，恢復為房間目前的狀態）
              </button>
            ` : ""}
            ${dayEditable ? `
              <div class="mt-3 mb-2 grid grid-cols-2 gap-2">
                <button id="sh-edit" class="py-2.5 rounded-xl text-xs text-stone hover:text-sumi hover:bg-paper transition border border-sand">✏️ 編輯行程</button>
                <button id="sh-duplicate" class="py-2.5 rounded-xl text-xs text-indigo hover:bg-indigo/10 transition border border-indigo/25">＋ 複製行程</button>
              </div>
            ` : `
              <div class="mt-3 mb-2 text-center text-xs text-stone">🔒 ${getMyRole() === "viewer" ? "僅限檢視模式" : `Day ${item.day} 已被主控者鎖定編輯`}：打卡將安全儲存於本機瀏覽器</div>
            `}
          </div>
        </div>
      `;
      root.classList.remove("hidden");
      requestAnimationFrame(() => {
        const backdrop = document.getElementById("sheet-backdrop");
        const panel = root.querySelector(".bottom-sheet-panel");
        if (backdrop) backdrop.style.opacity = "1";
        if (panel) panel.style.transform = "translateY(0)";
      });
      activateDialog(root.querySelector(".bottom-sheet-panel"));
      attachSheetDrag(root.querySelector(".bottom-sheet-panel"), root.querySelector(".sheet-grip"), closeBottomSheet, true);

      document.getElementById("sheet-backdrop").onclick = closeBottomSheet;
      document.getElementById("sh-close").onclick = closeBottomSheet;
      if (item.bookingRef) {
        document.getElementById("sh-copy-ref").onclick = () => copyToClipboard(item.bookingRef, `已複製預約代號 ${item.bookingRef}`);
      }
      document.getElementById("sh-checkin").onclick = async () => {
        closeBottomSheet();
        await handleCheckOff(item.id);
      };
      const cancelLocalBtn = document.getElementById("sh-cancel-local");
      if (cancelLocalBtn) cancelLocalBtn.onclick = async () => {
        closeBottomSheet();
        await handleCheckOff(item.id, "cancel-local");
      };
      if (dayEditable) {
        document.getElementById("sh-edit").onclick = () => {
          closeBottomSheet();
          openItemModal(item);
        };
        document.getElementById("sh-duplicate").onclick = () => {
          closeBottomSheet();
          openItemModal(item, { duplicate: true });
        };
      }
    }

    // =========================================================================
    // 13. QUICK ITEM ACTIONS & JSON BACKUP / RESTORE
    // =========================================================================
    async function cycleItemStatus(itemId) {
      if (busyItemOps.has(itemId)) return;
      busyItemOps.add(itemId);
      try { return await cycleItemStatusImpl(itemId); }
      finally { busyItemOps.delete(itemId); }
    }
    async function cycleItemStatusImpl(itemId) {
      const target = (state.room.items || []).find(it => it.id === itemId);
      if (!target) return;
      if (!canEditItems()) return showToast("僅限檢視模式無法變更預約狀態", "warn");
      if (!canEditDay(target.day)) return showToast(`Day ${target.day} 已被主控者鎖定，無法變更預約狀態`, "warn");

      const items = (state.room.items || []).map(it => {
        if (it.id !== itemId) return it;
        const next = STATUS_ORDER[(STATUS_ORDER.indexOf(it.status) + 1) % STATUS_ORDER.length];
        return { ...it, status: next };
      });
      await safeUpdateRoom({ items });
    }

    async function autoResolveConflict(conflict) {
      if (!conflict || !canEditDay(conflict.day)) {
        return showToast(`Day ${conflict?.day || ""} 已被鎖定，無法自動調整時間`, "warn");
      }
      const proposed = getConflictResolution(conflict);
      if (!proposed) {
        showToast("前項行程已跨午夜，請手動將後項調整至隔日", "warn");
        return;
      }
      const oldRange = `${conflict.b.startTime || "--:--"}–${conflict.b.endTime || "--:--"}`;
      const bufferText = proposed.buffer ? `，並預留 ${proposed.buffer} 分鐘移動時間` : "";
      openConfirmModal(
        "預覽行程順延",
        `「${conflict.b.title}」將由 ${oldRange} 調整為 ${proposed.start}–${proposed.end}${bufferText}。確認後會同步給旅伴。`,
        "確認順延",
        async () => {
          const items = (state.room.items || []).map(it => it.id === conflict.b.id ? { ...it, startTime: proposed.start, endTime: proposed.end } : it);
          await safeUpdateRoom({ items }, `已將「${conflict.b.title}」調整至 ${proposed.start}–${proposed.end}`);
        }
      );
    }

    // 防連點：同一個項目的寫入還在等伺服器回應時，忽略後續點擊，避免弱網下自己跟自己版本衝突
    const busyItemOps = new Set();
    async function handleCheckOff(itemId, mode = "toggle") {
      if (busyItemOps.has(itemId)) return;
      busyItemOps.add(itemId);
      try { return await handleCheckOffImpl(itemId, mode); }
      finally { busyItemOps.delete(itemId); }
    }
    async function handleCheckOffImpl(itemId, mode) {
      const target = (state.room.items || []).find(it => it.id === itemId);
      if (!target) return;
      if (getMyRole() === "viewer" || !canEditDay(target.day)) {
        const next = toggleLocalChecked(state.roomId, itemId, target.checked);
        if (next) { state.lastStampedId = itemId; try { navigator.vibrate?.(15); } catch {} }
        showToast(next ? "已蓋上「済」章（本機個人打卡）" : "已取消本機個人打卡", "info");
        render();
        return;
      }
      if (mode === "cancel-local") {
        setLocalChecked(state.roomId, itemId, null);
        showToast("已清除本機暫存打卡，恢復為房間目前的狀態", "info");
        render();
        return;
      }
      // 已恢復連線且有尚未同步的本機暫存：點擊直接推送該暫存值，不再反轉；
      // 仍在離線時一律依畫面上目前顯示的狀態反轉，這樣離線蓋章後還能再點一次取消
      const offlineNow = isOfflineNow();
      const localMap = getLocalCheckedMap(state.roomId);
      const hasUnsyncedLocal = !offlineNow && itemId in localMap && Boolean(localMap[itemId]) !== Boolean(target.checked);
      const nextChecked = hasUnsyncedLocal ? Boolean(localMap[itemId]) : !isItemChecked(target);
      const items = (state.room.items || []).map(it => it.id === itemId ? { ...it, checked: nextChecked } : it);
      if (nextChecked) { state.lastStampedId = itemId; try { navigator.vibrate?.(15); } catch {} }
      // 離線暫存：若結果與雲端原狀態相同，等於已抵銷，直接刪除本機覆寫鍵（不寫入 false），
      // 避免日後覆蓋旅伴的新打卡或誤顯示「待同步」
      const saveOfflineCheck = () => {
        if (Boolean(nextChecked) === Boolean(target.checked)) {
          setLocalChecked(state.roomId, itemId, null);
          showToast("已取消本機暫存打卡", "info");
        } else {
          setLocalChecked(state.roomId, itemId, nextChecked);
          showToast(nextChecked ? "離線中：已蓋上本機打卡，連線後再點一次即可同步給旅伴" : "離線中：已取消本機打卡，連線後再點一次即可同步給旅伴", "info");
        }
        render();
      };
      // 已確定離線就快速失敗，不要送出交易等候 10–30 秒逾時
      if (!state.isDemoMode && !navigator.onLine) {
        saveOfflineCheck();
        return;
      }
      const writeRes = await safeUpdateRoomEx({ items }, null, { silentOffline: true });
      if (!writeRes.ok && writeRes.offline) {
        // 離線時仍可蓋「本機個人打卡」；連線後只要再點一次就會寫回房間並同步給旅伴
        saveOfflineCheck();
      } else if (writeRes.ok) {
        // 已成功寫回房間，清掉本機暫存，避免之後別人改了狀態卻被本機覆寫蓋住
        setLocalChecked(state.roomId, itemId, null);
      }
    }

    async function toggleRawDocVerified(docId) {
      if (!isOwner()) return showToast("僅限主控者可標記文件校對狀態", "warn");
      const rawDocs = (state.room.rawDocs || []).map(d =>
        d.id === docId ? { ...d, verified: !d.verified } : d
      );
      await safeUpdateRoom({ rawDocs }, "已更新文件校對狀態");
    }

    function exportRoomJsonBackup(room) {
      if (!room) return;
      const backupPayload = {
        app: "TabiNote",
        exportedAt: new Date().toISOString(),
        title: room.title,
        subtitle: room.subtitle,
        startDate: room.startDate,
        daysCount: room.daysCount,
        currency: getRoomCurrency(room),
        baseCurrency: getRoomBaseCurrency(room),
        exchangeRate: getRoomRate(room),
        budgetBase: room.budgetBase,
        items: room.items || [],
        rawDocs: room.rawDocs || [],
        shoppingList: room.shoppingList || [],
        vouchers: room.vouchers || []
      };
      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeTitle = (room.title || "TabiNote").replace(/[\\/:*?"<>|\s]+/g, "_");
      a.href = url;
      a.download = `TabiNote_Backup_${safeTitle}_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("💾 已匯出完整行程 JSON 備份檔", "success");
    }

    function downloadTextFile(filename, mime, text) {
      const blob = new Blob([text], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // 匯出行事曆（.ics）：dayNum 為 null 代表整趟行程
    function exportRoomIcs(room, dayNum = null) {
      if (!room) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(room.startDate || ""))) {
        return showToast("請先在房間設定填入出發日期，才能匯出行事曆", "warn");
      }
      const ics = buildIcsCalendar({ roomId: state.roomId, title: room.title, startDate: room.startDate, items: toPlainItems(room) }, dayNum);
      if (!ics) return showToast(dayNum === null ? "目前沒有可匯出的行程" : `Day ${dayNum} 沒有可匯出的行程`, "warn");
      const safeTitle = (room.title || "TabiNote").replace(/[\\/:*?"<>|\s]+/g, "_");
      downloadTextFile(`TabiNote_${safeTitle}_${dayNum === null ? "全行程" : "Day" + dayNum}.ics`, "text/calendar;charset=utf-8", ics);
      showToast(`📅 已產生${dayNum === null ? "整趟行程" : ` Day ${dayNum} `}行事曆檔，開啟後即可加入手機行事曆`, "success");
    }

    const canNativeShare = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

    // 系統分享選單（手機）；不支援時退回複製
    async function shareRoomInvite(kind = "collab") {
      const url = kind === "mobile"
        ? `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "companion.html")}?share=${encodeURIComponent(state.room?.companionShareToken || "")}`
        : `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(state.roomId || "")}`;
      const title = state.room?.title || "旅行手帳";
      const text = kind === "mobile"
        ? `「${title}」手機旅伴連結\n邀請碼：${state.roomId}`
        : `邀請你一起規劃「${title}」\n邀請碼：${state.roomId}`;
      if (canNativeShare()) {
        try {
          await navigator.share({ title, text, url });
        } catch (err) {
          if (err && err.name !== "AbortError") copyToClipboard(`${text}\n${url}`, "分享失敗，已改為複製邀請內容");
        }
        return;
      }
      copyToClipboard(`${text}\n${url}`, "此瀏覽器不支援系統分享，已複製邀請內容");
    }


    function triggerImportRoomJsonBackup() {
      if (!canEditItems()) return showToast("僅限檢視模式無法還原行程資料", "warn");
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".json,application/json";
      // iOS Safari 偶發：未掛進 DOM 的 input 不觸發 onchange
      input.style.display = "none";
      document.body.appendChild(input);
      input.onchange = async (e) => {
        const file = e.target.files?.[0];
        setTimeout(() => input.remove(), 0);
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (!parsed || (!Array.isArray(parsed.items) && !Array.isArray(parsed.shoppingList))) {
            return showToast("JSON 檔案格式不正確，缺少可匯入的清單", "error");
          }
          const maxDays = Number(state.room.daysCount || 5);
          const validItems = (Array.isArray(parsed.items) ? parsed.items : [])
            .slice(0, 500)
            .filter(it => it && typeof it === "object")
            .map(it => {
              const str = (v, n) => String(v ?? "").slice(0, n);
              const cost = Number(it.cost ?? it.costJpy ?? 0);
              return {
                id: newId("it_"),
                day: Number.isFinite(Number(it.day)) ? Math.max(1, Math.min(Math.trunc(Number(it.day)), maxDays)) : 1,
                startTime: normalizeBackupTime(it.startTime),
                endTime: normalizeBackupTime(it.endTime),
                title: str(it.title, 200),
                location: str(it.location, 300),
                category: normalizeRoomCategory(it.category),
                status: STATUS_ORDER.includes(it.status) ? it.status : "onsite",
                bookingRef: str(it.bookingRef, 100),
                notes: str(it.notes, 2000),
                cost: Number.isFinite(cost) && cost >= 0 ? cost : 0,
                costCurrency: getItemCurrency(it, state.room),
                checked: false,
                sourceDocId: null
              };
            })
            .filter(it => canEditDay(it.day));
          const validShoppingItems = (Array.isArray(parsed.shoppingList) ? parsed.shoppingList : [])
            .slice(0, 500)
            .filter(item => item && typeof item === "object" && String(item.name || "").trim())
            .map(item => ({
              id: newId("shop_"),
              name: String(item.name || "").trim().slice(0, 120),
              quantity: String(item.quantity || "").trim().slice(0, 40),
              checked: Boolean(item.checked),
              createdBy: String(item.createdBy || "備份匯入").slice(0, 80),
              createdAt: new Date().toISOString()
            }));
          const validVouchers = (Array.isArray(parsed.vouchers) ? parsed.vouchers : [])
            .slice(0, 100)
            .filter(v => v && typeof v === "object" && String(v.title || "").trim())
            .map(v => ({
              id: newId("voucher_"),
              title: String(v.title || "").trim().slice(0, 120),
              code: String(v.code || "").trim().slice(0, 300),
              imageData: typeof v.imageData === "string" && v.imageData.startsWith("data:image/") && v.imageData.length < 180000 ? v.imageData : "",
              linkedItemId: String(v.linkedItemId || "").slice(0, 100),
              createdAt: new Date().toISOString()
            }));

          if (validItems.length === 0 && validShoppingItems.length === 0) {
            return showToast("備份檔內沒有您目前權限可匯入的行程或購物項目", "warn");
          }
          const importCount = validItems.length + validShoppingItems.length;
          openConfirmModal(
            `匯入備份檔「${parsed.title || file.name}」`,
            `偵測到 ${validItems.length} 筆行程與 ${validShoppingItems.length} 項購物清單內容。要將資料附加合併至目前行程嗎？`,
            `確認合併 ${importCount} 筆資料`,
            async () => {
              // id 沿用上方 newId("it_") 產生的值（UUID），不再用 4 碼亂數覆寫以免撞號
              await safeUpdateRoom(room => ({
                items: [...(room.items || []), ...validItems],
                shoppingList: [...(room.shoppingList || []), ...validShoppingItems],
                vouchers: [...(room.vouchers || []), ...validVouchers]
              }), `已成功合併匯入 ${validItems.length} 筆行程與 ${validShoppingItems.length} 項購物內容！`);
            }
          );
        } catch (err) {
          showToast("讀取 JSON 備份檔失敗：" + err.message, "error");
        }
      };
      input.click();
    }

    // =========================================================================
    // 13.5 PDF EXPORT ENGINE (Multi-Currency Aware + A4 Editorial Layout)
    // =========================================================================
    function buildItineraryPdfHtml(room) {
      const items = (room.items || []).slice();
      const maxDays = Math.max(1, Number(room.daysCount || 5));
      const cur = getRoomCurrency(room);
      const base = getRoomBaseCurrency(room);
      const rate = getRoomRate(room);
      const budgetBase = Number(room.budgetBase ?? room.budgetTwd ?? 45000);

      const totalBase = Math.round(items.reduce((s, it) => s + convertAmountToBase(getItemCost(it), getItemCurrency(it, room), room), 0));
      const totalRoomCur = Math.round(items.reduce((s, it) => s + convertAmountToRoomCurrency(getItemCost(it), getItemCurrency(it, room), room), 0));
      const confirmedCount = items.filter(i => i.status === "confirmed").length;
      const confirmPct = items.length ? Math.round((confirmedCount / items.length) * 100) : 0;
      const exportTime = new Date().toLocaleString("zh-TW", { hour12: false });

      const catTotalsBase = {};
      Object.keys(getRoomCategoryMeta()).forEach(k => catTotalsBase[k] = 0);
      items.forEach(it => {
        const c = normalizeRoomCategory(it.category);
        catTotalsBase[c] = (catTotalsBase[c] || 0) + convertAmountToBase(getItemCost(it), getItemCurrency(it, room), room);
      });

      const ticketItems = items
        .filter(it => (it.bookingRef && it.bookingRef.trim()) || ["hotel", "transport", "spot"].includes(normalizeRoomCategory(it.category)))
        .sort((a, b) => (a.day - b.day) || ((timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0)));

      const dayBlocksHtml = Array.from({ length: maxDays }, (_, idx) => idx + 1).map(dayNum => {
        const di = getDayDateInfo(room.startDate, dayNum);
        const dayItems = items
          .filter(it => Number(it.day) === dayNum)
          .sort((a, b) => (timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0));
        const dayTotalBase = Math.round(dayItems.reduce((s, it) => s + convertAmountToBase(getItemCost(it), getItemCurrency(it, room), room), 0));

        return `
          <div style="margin-bottom:20px;">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 14px;background:#3A546D;color:#FAF8F5;border-radius:10px;margin-bottom:10px;page-break-after:avoid;break-after:avoid;">
              <div style="font-family:'Noto Serif TC',serif;font-weight:700;font-size:14px;">
                DAY ${dayNum} · ${escapeHtml(di.full)}
              </div>
              <div style="font-family:'DM Mono',monospace;font-size:11px;opacity:0.9;">
                ${dayItems.length} 項行程 · 折合小計 ${escapeHtml(formatMoney(dayTotalBase, base))}
              </div>
            </div>
            ${dayItems.length === 0 ? `
              <div style="padding:14px;border:1px dashed #D8CEB8;border-radius:10px;text-align:center;font-size:12px;color:#78716C;background:#FFFDF9;">
                本日尚未安排行程
              </div>
            ` : dayItems.map(it => {
              const cat = getRoomCategoryMeta()[normalizeRoomCategory(it.category)] || CATEGORY_META.spot;
              const st = STATUS_META[it.status] || STATUS_META.onsite;
              const cost = getItemCost(it);
              const itemCur = getItemCurrency(it, room);
              const inBase = Math.round(convertAmountToBase(cost, itemCur, room));
              const statusColor = it.status === "confirmed" ? "#3D6B5E" : (it.status === "pending" ? "#C68B3C" : "#78716C");
              const statusBg = it.status === "confirmed" ? "rgba(61,107,94,0.12)" : (it.status === "pending" ? "rgba(198,139,60,0.15)" : "#F3EDE2");
              return `
                <div style="background:#FFFDF9;border:1px solid #E8E1D5;border-radius:10px;padding:10px 14px;margin-bottom:8px;page-break-inside:avoid;break-inside:avoid;">
                  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
                    <div style="flex:1;min-width:0;">
                      <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:4px;">
                        <span style="font-family:'DM Mono',monospace;font-size:12px;font-weight:700;color:#3A546D;">${escapeHtml(it.startTime)} – ${escapeHtml(it.endTime)}</span>
                        <span style="font-size:10px;padding:2px 7px;border-radius:6px;background:#F3EDE2;border:1px solid #E8E1D5;color:#2C2A29;">${cat.icon} ${cat.label}</span>
                        <span style="font-size:10px;padding:2px 7px;border-radius:6px;background:${statusBg};color:${statusColor};font-weight:600;">${st.label}</span>
                        ${it.bookingRef ? `<span style="font-family:'DM Mono',monospace;font-size:10px;padding:2px 7px;border-radius:6px;background:#FAF8F5;border:1px solid #D8CEB8;color:#C85A32;font-weight:700;">代號：${escapeHtml(it.bookingRef)}</span>` : ""}
                      </div>
                      <div style="font-family:'Noto Serif TC',serif;font-weight:700;font-size:13.5px;color:#2C2A29;">${escapeHtml(it.title)}</div>
                      ${it.location ? `<div style="font-size:11px;color:#78716C;margin-top:2px;">📍 ${escapeHtml(it.location)}</div>` : ""}
                      ${it.notes ? `<div style="font-size:11px;color:#57534E;margin-top:4px;padding-top:4px;border-top:1px dashed #E8E1D5;line-height:1.5;">📝 ${escapeHtml(it.notes)}</div>` : ""}
                    </div>
                    ${cost > 0 ? `
                      <div style="text-align:right;white-space:nowrap;">
                        <div style="font-family:'DM Mono',monospace;font-size:12.5px;font-weight:700;color:#2C2A29;">${escapeHtml(formatMoney(cost, itemCur))}</div>
                        ${itemCur !== base ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:#78716C;">≈ ${escapeHtml(formatMoney(inBase, base))}</div>` : ""}
                      </div>
                    ` : ""}
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        `;
      }).join("");

      return `
        <div id="tabinote-pdf-doc" style="font-family:'Noto Sans TC',sans-serif;color:#2C2A29;background:#FAF8F5;padding:22px 24px;box-sizing:border-box;width:100%;">
          <div style="background:#3A546D;color:#FAF8F5;border-radius:14px;padding:20px 24px;margin-bottom:18px;page-break-inside:avoid;break-inside:avoid;">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">
              <div>
                <div style="font-family:'DM Mono',monospace;font-size:10px;letter-spacing:0.12em;opacity:0.8;text-transform:uppercase;">TABINOTE TRAVEL JOURNAL · 完整行程手帳</div>
                <h1 style="font-family:'Noto Serif TC',serif;font-size:22px;font-weight:900;margin:6px 0 4px 0;line-height:1.3;">${escapeHtml(room.title)}</h1>
                ${room.subtitle ? `<div style="font-size:12px;opacity:0.88;">${escapeHtml(room.subtitle)}</div>` : ""}
              </div>
              <div style="text-align:right;font-family:'DM Mono',monospace;font-size:11px;background:rgba(255,255,255,0.12);padding:8px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);">
                <div style="font-size:10px;opacity:0.8;">ROOM CODE</div>
                <div style="font-size:14px;font-weight:700;letter-spacing:0.12em;">${escapeHtml(state.roomId || "")}</div>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:14px;margin-top:14px;padding-top:12px;border-top:1px solid rgba(255,255,255,0.2);font-size:11px;">
              <span>📅 旅遊日期：${escapeHtml(getTripDateRangeText(room.startDate, maxDays))}（共 ${maxDays} 天）</span>
              <span>💱 當地參考匯率：${cur === base ? `${cur} (1:1)` : `1 ${cur} ≈ ${formatRateDisplay(rate)} ${base}`}</span>
              <span>🕒 匯出時間：${escapeHtml(exportTime)}</span>
            </div>
          </div>

          <div style="background:#FFFDF9;border:1px solid #E8E1D5;border-radius:12px;padding:16px 18px;margin-bottom:20px;page-break-inside:avoid;break-inside:avoid;">
            <div style="font-family:'Noto Serif TC',serif;font-weight:700;font-size:14px;margin-bottom:10px;color:#2C2A29;border-left:3px solid #C85A32;padding-left:8px;">行程總覽與多幣別預算摘要</div>
            <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:12px;">
              <div style="background:#FAF8F5;border:1px solid #E8E1D5;border-radius:8px;padding:10px;">
                <div style="font-size:10px;color:#78716C;">總預算 (${base})</div>
                <div style="font-family:'DM Mono',monospace;font-size:14px;font-weight:700;margin-top:2px;">${escapeHtml(formatMoney(budgetBase, base))}</div>
              </div>
              <div style="background:#FAF8F5;border:1px solid #E8E1D5;border-radius:8px;padding:10px;">
                <div style="font-size:10px;color:#78716C;">已排定總花費 (${base})</div>
                <div style="font-family:'DM Mono',monospace;font-size:13px;font-weight:700;color:#C85A32;margin-top:2px;">${escapeHtml(formatMoney(totalBase, base))}</div>
                ${cur !== base ? `<div style="font-family:'DM Mono',monospace;font-size:10px;color:#78716C;">≈ ${escapeHtml(formatMoney(totalRoomCur, cur))}</div>` : ""}
              </div>
              <div style="background:#FAF8F5;border:1px solid #E8E1D5;border-radius:8px;padding:10px;">
                <div style="font-size:10px;color:#78716C;">總行程數</div>
                <div style="font-family:'DM Mono',monospace;font-size:14px;font-weight:700;margin-top:2px;">${items.length} 項</div>
              </div>
              <div style="background:#FAF8F5;border:1px solid #E8E1D5;border-radius:8px;padding:10px;">
                <div style="font-size:10px;color:#78716C;">預約確認進度</div>
                <div style="font-family:'DM Mono',monospace;font-size:14px;font-weight:700;color:#3D6B5E;margin-top:2px;">${confirmedCount}/${items.length} (${confirmPct}%)</div>
              </div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;padding-top:10px;border-top:1px dashed #E8E1D5;font-size:11px;">
              ${Object.entries(getRoomCategoryMeta()).map(([k, meta]) => {
                const val = Math.round(catTotalsBase[k] || 0);
                const pct = totalBase ? Math.round((val / totalBase) * 100) : 0;
                return `<span style="background:#F3EDE2;padding:4px 9px;border-radius:6px;color:#2C2A29;">${meta.icon} ${meta.label}：<strong style="font-family:'DM Mono',monospace;">${escapeHtml(formatMoney(val, base))}</strong> (${pct}%)</span>`;
              }).join("")}
            </div>
          </div>

          <div style="margin-bottom:22px;">
            <div style="font-family:'Noto Serif TC',serif;font-weight:700;font-size:15px;margin-bottom:12px;color:#2C2A29;border-left:3px solid #3A546D;padding-left:8px;">每日完整行程表</div>
            ${dayBlocksHtml}
          </div>

          <div style="background:#FFFDF9;border:1px solid #E8E1D5;border-radius:12px;padding:16px 18px;page-break-inside:avoid;break-inside:avoid;">
            <div style="font-family:'Noto Serif TC',serif;font-weight:700;font-size:14px;margin-bottom:10px;color:#2C2A29;border-left:3px solid #3D6B5E;padding-left:8px;">重要票券與預約憑證彙整表 (${ticketItems.length} 筆)</div>
            ${ticketItems.length === 0 ? `
              <div style="font-size:12px;color:#78716C;text-align:center;padding:12px;">目前尚無票券或預約代號資料</div>
            ` : `
              <table style="width:100%;border-collapse:collapse;font-size:11px;">
                <thead>
                  <tr style="background:#F3EDE2;color:#2C2A29;text-align:left;">
                    <th style="padding:7px 8px;border:1px solid #E8E1D5;">日期 / 時間</th>
                    <th style="padding:7px 8px;border:1px solid #E8E1D5;">類別</th>
                    <th style="padding:7px 8px;border:1px solid #E8E1D5;">項目名稱</th>
                    <th style="padding:7px 8px;border:1px solid #E8E1D5;">預約代號</th>
                    <th style="padding:7px 8px;border:1px solid #E8E1D5;">狀態</th>
                  </tr>
                </thead>
                <tbody>
                  ${ticketItems.map(it => {
                    const cat = getRoomCategoryMeta()[normalizeRoomCategory(it.category)] || CATEGORY_META.spot;
                    const st = STATUS_META[it.status] || STATUS_META.onsite;
                    return `
                      <tr style="page-break-inside:avoid;break-inside:avoid;">
                        <td style="padding:7px 8px;border:1px solid #E8E1D5;font-family:'DM Mono',monospace;white-space:nowrap;">Day ${it.day} · ${escapeHtml(it.startTime)}</td>
                        <td style="padding:7px 8px;border:1px solid #E8E1D5;white-space:nowrap;">${cat.icon} ${cat.label}</td>
                        <td style="padding:7px 8px;border:1px solid #E8E1D5;font-weight:600;">${escapeHtml(it.title)}</td>
                        <td style="padding:7px 8px;border:1px solid #E8E1D5;font-family:'DM Mono',monospace;color:#C85A32;font-weight:700;">${escapeHtml(it.bookingRef || "—")}</td>
                        <td style="padding:7px 8px;border:1px solid #E8E1D5;white-space:nowrap;">${st.label}</td>
                      </tr>
                    `;
                  }).join("")}
                </tbody>
              </table>
            `}
          </div>
        </div>
      `;
    }

    function openPrintFallbackWindow(pdfHtml, docTitle) {
      const win = window.open("", "_blank");
      if (!win) {
        showToast("瀏覽器封鎖了列印預覽視窗，請允許彈出視窗後再試一次", "error");
        return;
      }
      win.document.write(`
        <!DOCTYPE html>
        <html lang="zh-Hant">
        <head>
          <meta charset="UTF-8" />
          <title>${escapeHtml(docTitle)}</title>
          <link href="https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700;900&display=swap" rel="stylesheet" />
          <style>
            @page { size: A4 portrait; margin: 10mm; }
            body { margin: 0; background: #FAF8F5; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            @media print { body { background: #FAF8F5; } }
          </style>
        </head>
        <body>
          ${pdfHtml}
          <script>
            window.onload = function() {
              setTimeout(function() { window.print(); }, 450);
            };
          <\/script>
        </body>
        </html>
      `);
      win.document.close();
      showToast("已開啟列印預覽視窗，請選擇「另存為 PDF」", "info");
    }

    async function exportItineraryToPdf(room) {
      if (!room) return;
      const safeTitle = (room.title || "行程").replace(/[\\/:*?"<>|\s]+/g, "_");
      const todayStr = new Date().toISOString().slice(0, 10);
      const filename = `TabiNote_${safeTitle}_${todayStr}.pdf`;
      const pdfHtml = buildItineraryPdfHtml(room);

      if (typeof window.html2pdf !== "function") { try { await ensureHtml2Pdf(); } catch {} }
      if (typeof window.html2pdf !== "function") {
        showToast("PDF 套件尚未載入完成，自動切換為列印另存 PDF 模式", "warn");
        openPrintFallbackWindow(pdfHtml, filename);
        return;
      }

      showToast("正在排版並產生 PDF 檔案，請稍候…", "info");
      const host = document.createElement("div");
      host.style.cssText = "width:794px;background:#FAF8F5;opacity:1;";
      host.innerHTML = pdfHtml;
      const pdfWrapper = document.createElement("div");
      pdfWrapper.style.cssText = "position:fixed;top:0;left:0;width:794px;height:auto;overflow:visible;pointer-events:none;z-index:-100;";
      pdfWrapper.appendChild(host);
      document.body.appendChild(pdfWrapper);

      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
        const targetEl = host.firstElementChild;
        await window.html2pdf()
          .set({
            margin: [8, 8, 10, 8],
            filename,
            image: { type: "jpeg", quality: 0.96 },
            html2canvas: { scale: 2, useCORS: true, letterRendering: false, backgroundColor: "#FAF8F5", scrollX: 0, scrollY: 0, windowWidth: 794 },
            jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
            pagebreak: { mode: ["css", "legacy"] }
          })
          .from(targetEl)
          .save();
        showToast(`📄 已成功匯出 PDF：${filename}`, "success");
      } catch (err) {
        console.error("PDF export failed, falling back to print:", err);
        showToast("直接下載 PDF 發生異常，自動開啟列印預覽視窗供另存 PDF", "warn");
        openPrintFallbackWindow(pdfHtml, filename);
      } finally {
        pdfWrapper.remove();
      }
    }

    // =========================================================================
    // 13.6 PURE MOBILE COMPANION PWA MANIFEST & OFFLINE SINGLE-FILE DOWNLOAD
    // =========================================================================
    let currentManifestBlobUrl = null;

    let lastManifestKey = "";
    function updateMobilePwaManifest(roomId, roomTitle = "旅行手帳", shareToken = state.room?.companionShareToken || "") {
      try {
        if (!roomId) return;
        // 房號與標題沒變就不重複銷毀、重建 Blob URL
        const manifestKey = `${roomId}|${roomTitle}`;
        if (manifestKey === lastManifestKey && currentManifestBlobUrl) return;
        lastManifestKey = manifestKey;
        const startUrl = shareToken
          ? `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "companion.html")}?share=${encodeURIComponent(shareToken)}`
          : `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(roomId)}&mode=mobile`;
        const baseDir = new URL("./", window.location.href).href;

        const manifest = {
          name: `${roomTitle} · 手機旅伴`,
          short_name: "TabiNote 旅伴",
          description: "純淨手機旅伴：隨身行程、打卡章、電子票券夾與即時匯率換算",
          start_url: startUrl,
          scope: `${window.location.origin}${window.location.pathname}`,
          display: "standalone",
          background_color: "#FAF8F5",
          theme_color: "#FAF8F5",
          icons: [
            { src: `${baseDir}icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
            { src: `${baseDir}icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
            { src: `${baseDir}icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" }
          ]
        };

        if (currentManifestBlobUrl) URL.revokeObjectURL(currentManifestBlobUrl);
        const blob = new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" });
        currentManifestBlobUrl = URL.createObjectURL(blob);

        let link = document.getElementById("dynamic-pwa-manifest");
        if (!link) {
          link = document.createElement("link");
          link.id = "dynamic-pwa-manifest";
          link.rel = "manifest";
          document.head.appendChild(link);
        }
        link.href = currentManifestBlobUrl;
      } catch (err) {
        console.warn("更新 PWA Manifest 略過:", err);
      }
    }


    function buildOfflineMobileCompanionHtml(room) {
      const cur = getRoomCurrency(room);
      const base = getRoomBaseCurrency(room);
      const rate = getRoomRate(room);

      // 除了本機已知的幣別，也要涵蓋房間與每個項目實際用到的幣別（可能是其他裝置新增的自訂幣別），否則離線檔會誤以 1:1 計算
      const snapshotRatesToTwd = {};
      const allCodes = new Set([
        ...Object.keys(CURRENCIES),
        cur,
        base,
        ...(room.items || []).map(it => getItemCurrency(it, room))
      ]);
      allCodes.forEach(code => { snapshotRatesToTwd[code] = getRateToTwd(code, room); });

      const payload = {
        roomId: state.roomId || "OFFLINE",
        title: room.title || "旅行手帳",
        subtitle: room.subtitle || "",
        startDate: room.startDate || "",
        daysCount: Math.max(1, Number(room.daysCount || 5)),
        currency: cur,
        baseCurrency: base,
        exchangeRate: rate,
        rateSource: room.rateSource || "下載時匯率快照",
        exportedAt: new Date().toLocaleString("zh-TW", { hour12: false }),
        items: toPlainItems(room),
        categories: getRoomCategoryMeta(room),
        currencies: CURRENCIES,
        ratesToTwd: snapshotRatesToTwd
      };

      const safeJson = safeJsonForScript(payload);

      // 與線上版共用的純函式（移動區間、今日路線），原封不動帶進離線單檔，避免兩邊邏輯分岔
      const sharedHelpersJs = [
        `const DEFAULT_DURATION_MINS = ${safeJsonForScript(DEFAULT_DURATION_MINS)};`,
        `const TRANSIT_TIGHT_MINS = ${TRANSIT_TIGHT_MINS};`,
        `const TRANSIT_FREE_MINS = ${TRANSIT_FREE_MINS};`,
        `const TRANSIT_MODE_RULES = ${safeJsonForScript(TRANSIT_MODE_RULES)};`,
        `const CATEGORY_META = ${safeJsonForScript(Object.fromEntries(Object.entries(getRoomCategoryMeta(room)).map(([k, v]) => [k, { label: v.label, icon: v.icon }])))};`,
        timeToMinutes, normalizeCategory, itemEffectiveRange, inferTransitMode, transitBetween,
        computeTransitSegments, formatTransitMins, describeTransit, buildDayRouteUrls
      ].map(x => (typeof x === "function" ? x.toString() : x)).join("\n");

      return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Type" content="text/html; charset=UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="${escapeHtml(room.title || "手機旅伴")}" />
  <meta name="theme-color" content="#FAF8F5" />
  <title>${escapeHtml(room.title || "旅行手帳")} · 手機旅伴</title>
  <style>
    :root {
      --washi: #FAF8F5;
      --ivory: #FFFDF9;
      --paper: #F3EDE2;
      --sand: #E8E1D5;
      --sumi: #2C2A29;
      --stone: #5F5852;
      --akane: #C85A32;
      --matcha: #3D6B5E;
      --indigo: #3A546D;
      --amber: #C68B3C;
      --akane-ink: #A8441F;
      --amber-ink: #8F5F12;
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      background-color: var(--washi);
      background-image: radial-gradient(rgba(44,42,41,0.035) 1px, transparent 0);
      background-size: 20px 20px;
      color: var(--sumi);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
      min-height: 100dvh;
      padding-bottom: calc(28px + env(safe-area-inset-bottom, 0px));
    }
    .serif { font-family: "Noto Serif TC", "Songti TC", Georgia, serif; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    header {
      position: sticky; top: 0; z-index: 30;
      background: rgba(255,253,249,0.95);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--sand);
      padding: calc(12px + env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) 12px max(16px, env(safe-area-inset-left, 0px));
    }
    .wrap { max-width: 640px; margin: 0 auto; }
    main { max-width: 640px; margin: 0 auto; padding: 14px max(14px, env(safe-area-inset-right, 0px)) 28px max(14px, env(safe-area-inset-left, 0px)); }
    .hdr-title { font-size: 17px; font-weight: 800; margin: 0; line-height: 1.3; }
    .hdr-meta { font-size: 12px; color: var(--stone); margin-top: 3px; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .pill-offline { background: rgba(61,107,94,0.12); color: var(--matcha); border: 1px solid rgba(61,107,94,0.28); padding: 1px 7px; border-radius: 999px; font-weight: 700; font-size: 12px; }
    .tabs {
      display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
      padding: 6px; background: var(--paper); border: 1px solid var(--sand); border-radius: 16px;
      margin-bottom: 14px;
    }
    .tab-btn {
      border: 0; background: transparent; color: var(--stone); font-size: 13px; font-weight: 700;
      padding: 9px 4px; border-radius: 12px; cursor: pointer; line-height: 1.35;
    }
    .tab-btn.active { background: var(--ivory); color: var(--sumi); box-shadow: 0 2px 8px rgba(44,42,41,0.08); }
    .days-row { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 10px; scrollbar-width: none; }
    .days-row::-webkit-scrollbar { display: none; }
    .day-btn {
      flex-shrink: 0; padding: 9px 14px; border-radius: 14px; border: 1px solid var(--sand);
      background: var(--ivory); color: var(--sumi); font-size: 14px; font-weight: 700; cursor: pointer;
    }
    .day-btn.active { background: var(--akane-ink); color: #fff; border-color: var(--akane-ink); }
    .day-sub { display: flex; justify-content: space-between; align-items: center; font-size: 14px; padding: 0 4px 8px; }
    .card {
      background: var(--ivory); border: 1px solid var(--sand); border-radius: 16px;
      padding: 14px; margin-bottom: 10px; box-shadow: 0 4px 16px -4px rgba(44,42,41,0.06);
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .card.checked { border-color: rgba(200,90,50,0.4); background: rgba(200,90,50,0.03); }
    .card-body { flex: 1; min-width: 0; cursor: pointer; }
    .meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
    .time-txt { font-weight: 700; color: var(--indigo); }
    .badge { padding: 2px 7px; border-radius: 6px; border: 1px solid var(--sand); background: var(--paper); font-size: 12px; }
    .item-title { margin: 6px 0 0; font-size: 17px; font-weight: 800; line-height: 1.35; word-break: break-word; }
    .item-title.done { text-decoration: line-through; color: var(--stone); }
    .item-loc { display: block; margin-top: 3px; font-size: 13.5px; color: var(--indigo); text-decoration: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .stamp-btn {
      flex-shrink: 0; width: 48px; height: 48px; border-radius: 999px; cursor: pointer;
      display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700;
      background: transparent; border: 2px dashed var(--sand); color: var(--stone);
    }
    .stamp-btn.stamped {
      border: 2px solid var(--akane); color: var(--akane); background: rgba(200,90,50,0.08);
      font-size: 16px; font-weight: 900; transform: rotate(-12deg);
      box-shadow: inset 0 0 0 1.5px rgba(200,90,50,0.35);
    }
    .ticket {
      background: var(--ivory); border: 1px solid var(--sand); border-radius: 16px;
      margin-bottom: 12px; overflow: hidden; box-shadow: 0 4px 16px -4px rgba(44,42,41,0.06);
    }
    .ticket-top { padding: 14px; }
    .ticket-bot {
      border-top: 2px dashed var(--sand); padding: 11px 14px; background: rgba(250,248,245,0.75);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
    }
    .btn {
      border: 1px solid var(--sand); background: var(--ivory); color: var(--sumi);
      padding: 9px 12px; border-radius: 10px; font-size: 13px; font-weight: 700; cursor: pointer;
      text-decoration: none; display: inline-flex; align-items: center; justify-content: center;
    }
    .btn-primary { background: var(--indigo); border-color: var(--indigo); color: #fff; }
    .btn-akane { background: var(--akane-ink); border-color: var(--akane-ink); color: #fff; }
    .conv-box { background: var(--ivory); border: 1px solid var(--sand); border-radius: 16px; padding: 16px; }
    .conv-grid { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 12px; }
    @media (min-width: 400px) { .conv-grid { grid-template-columns: 1fr 1fr; } }
    .input, .select {
      width: 100%; min-width: 0; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--sand);
      background: var(--washi); color: var(--sumi); font-size: 16px; font-weight: 700;
    }
    .quick-row { display: flex; gap: 8px; margin-top: 12px; }
    .quick-row button { flex: 1; padding: 10px 6px; border-radius: 10px; border: 1px solid var(--sand); background: var(--washi); font-weight: 700; font-size: 14px; cursor: pointer; }
    .empty { background: var(--ivory); border: 1px dashed var(--sand); border-radius: 18px; padding: 34px 16px; text-align: center; color: var(--stone); font-size: 15px; }
    .sheet-bg {
      position: fixed; inset: 0; z-index: 60; background: rgba(44,42,41,0.52);
      display: none; align-items: flex-end; justify-content: center;
    }
    .sheet-bg.open { display: flex; }
    .sheet {
      width: 100%; max-width: 560px; background: var(--washi); border-top: 1px solid var(--sand);
      border-radius: 24px 24px 0 0; padding: 18px 20px calc(24px + env(safe-area-inset-bottom, 0px)); max-height: 88dvh; overflow-y: auto;
    }
    .sheet-handle { width: 40px; height: 5px; background: var(--sand); border-radius: 999px; margin: 0 auto 14px; }
    .detail-box { background: var(--ivory); border: 1px solid var(--sand); border-radius: 14px; padding: 12px 14px; margin-top: 14px; font-size: 14px; }
    .detail-row { display: flex; justify-content: space-between; gap: 10px; padding: 5px 0; }
    :focus-visible { outline: 2px solid var(--indigo); outline-offset: 2px; }
    button { font-family: inherit; }
    .tools { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
    .tools .btn { flex: 1; min-width: 7.5rem; padding: 11px 12px; font-size: 14px; }
    .tl-list { list-style: none; margin: 0; padding: 0; }
    .tl-row { display: grid; grid-template-columns: 3.1rem 1.25rem minmax(0, 1fr); column-gap: 8px; }
    .tl-time { padding-top: 14px; text-align: right; line-height: 1.15; }
    .tl-time .t1 { font-size: 14px; font-weight: 700; color: var(--indigo); }
    .tl-time .t2 { font-size: 12px; color: var(--stone); margin-top: 2px; }
    .tl-rail { position: relative; }
    .tl-rail::before { content: ''; position: absolute; left: 50%; width: 2px; margin-left: -1px; top: 0; bottom: 0; background: var(--sand); }
    .tl-row.is-first .tl-rail::before { top: 23px; }
    .tl-row.is-last .tl-rail::before { bottom: auto; height: 23px; }
    .tl-row.is-first.is-last .tl-rail::before { display: none; }
    .tl-dot { position: absolute; left: 50%; top: 16px; width: 15px; height: 15px; margin-left: -7.5px; border-radius: 999px; background: var(--ivory); border: 2px solid var(--indigo); z-index: 1; }
    .tl-dot.is-done { background: var(--akane); border-color: var(--akane); }
    .tl-body { padding-bottom: 10px; min-width: 0; }
    .tl-body .card { margin-bottom: 0; padding: 13px; }
    .tr-pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 999px; border: 1px solid var(--sand); font-size: 12px; background: var(--paper); color: var(--stone); }
    .tr-free { background: var(--washi); border-style: dashed; }
    .tr-tight { background: rgba(198,139,60,0.15); border-color: rgba(198,139,60,0.45); color: var(--amber-ink); font-weight: 600; }
    .tr-overlap { background: rgba(200,90,50,0.10); border-color: rgba(200,90,50,0.35); color: var(--akane-ink); font-weight: 600; }
    .toast {
      position: fixed; top: calc(14px + env(safe-area-inset-top, 0px)); left: 50%; transform: translateX(-50%); z-index: 90;
      background: var(--sumi); color: var(--washi); padding: 10px 16px; border-radius: 12px;
      font-size: 14px; font-weight: 600; box-shadow: 0 8px 24px rgba(0,0,0,0.18); display: none;
    }
  </style>
</head>
<body>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <header>
    <div class="wrap">
      <h1 id="hdr-title" class="hdr-title serif"></h1>
      <div id="hdr-meta" class="hdr-meta"></div>
    </div>
  </header>
  <main id="root"></main>
  <div id="sheet-bg" class="sheet-bg"><div id="sheet" class="sheet" role="dialog" aria-modal="true" aria-label="行程詳情" tabindex="-1"></div></div>

  <script>
    const DATA = ${safeJson};
    ${sharedHelpersJs}
    const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
    const CAT_META = DATA.categories || {
      hotel: { label: "住宿", icon: "🏨" },
      transport: { label: "交通", icon: "✈️" },
      food: { label: "餐飲", icon: "🍜" },
      spot: { label: "景點", icon: "🎫" },
      shopping: { label: "購物其他", icon: "🛍️" }
    };
    const STATUS_META = { confirmed: "已確認", pending: "待預約", onsite: "現場購票" };
    const CHECK_KEY = "tabinote_offline_check_" + DATA.roomId;
    function openSheetById(id) {
      const it = DATA.items.find(x => String(x.id) === String(id));
      if (it) openSheet(it);
    }
    function copyRefById(id) {
      const it = DATA.items.find(x => String(x.id) === String(id));
      if (it && it.bookingRef) copyText(it.bookingRef, "已複製預約代號 " + it.bookingRef);
    }

    let subView = "itinerary";
    let activeDay = 1;
    let convCur = DATA.currency || "JPY";
    let convRate = Number(DATA.exchangeRate || 1);
    let convAmount = (DATA.currencies[convCur]?.quick?.[1]) || 1000;
    let convSource = DATA.rateSource || "下載時匯率快照";

    let memChecks = null;
    function loadChecks() {
      if (memChecks) return memChecks;
      try { memChecks = JSON.parse(localStorage.getItem(CHECK_KEY) || "{}"); } catch { memChecks = {}; }
      if (!memChecks || typeof memChecks !== "object") memChecks = {};
      return memChecks;
    }
    function isChecked(item) {
      const m = loadChecks();
      return item.id in m ? Boolean(m[item.id]) : Boolean(item.checked);
    }
    function toggleCheck(id) {
      const m = loadChecks();
      const it = DATA.items.find(x => String(x.id) === String(id));
      const curVal = id in m ? Boolean(m[id]) : Boolean(it?.checked);
      m[id] = !curVal;
      let persisted = true;
      try { localStorage.setItem(CHECK_KEY, JSON.stringify(m)); } catch { persisted = false; }
      showToast((m[id] ? "已蓋上「済」完成章" : "已取消打卡") + (persisted ? "" : "（此瀏覽器不允許本機存檔，關閉後將重置）"));
      render();
    }
    function esc(s) {
      return String(s ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;");
    }
    // 放進「單引號包住的行內事件屬性」的 JS 參數：先 JSON 字串化（處理反斜線、雙引號與換行），
    // 再做 HTML 跳脫（屬性值會先被 HTML 解碼，再當 JS 執行，所以 & 與 ' 都必須先轉成實體）
    function jsAttr(v) {
      return JSON.stringify(String(v)).replace(/&/g,"&amp;").replace(/'/g,"&#39;");
    }
    function showToast(msg) {
      const t = document.getElementById("toast");
      t.textContent = msg;
      t.style.display = "block";
      clearTimeout(window.__tt);
      window.__tt = setTimeout(() => { t.style.display = "none"; }, 2400);
    }
    function legacyCopy(text) {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.left = "-9999px";
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
      return ok;
    }
    function copyText(text, msg) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          () => showToast(msg || "已複製"),
          () => showToast(legacyCopy(text) ? (msg || "已複製") : "複製失敗")
        );
        return;
      }
      showToast(legacyCopy(text) ? (msg || "已複製") : "複製失敗");
    }
    function dayInfo(dayNum) {
      if (!DATA.startDate) return { short: "Day " + dayNum, full: "Day " + dayNum };
      const p = DATA.startDate.split("-").map(Number);
      if (p.length !== 3 || p.some(Number.isNaN)) return { short: "Day " + dayNum, full: "Day " + dayNum };
      const d = new Date(p[0], p[1] - 1, p[2] + (dayNum - 1));
      const m = d.getMonth() + 1, dd = d.getDate(), wd = WEEKDAYS[d.getDay()];
      return { short: m + "/" + dd + " (" + wd + ")", full: d.getFullYear() + "/" + String(m).padStart(2,"0") + "/" + String(dd).padStart(2,"0") + " (" + wd + ")" };
    }
    function toMins(t) {
      if (!t || !t.includes(":")) return 0;
      const [h, m] = t.split(":").map(Number);
      return (h || 0) * 60 + (m || 0);
    }
    function fmtMoney(amount, code) {
      const meta = DATA.currencies[code] || { symbol: code + " ", decimals: 0 };
      return meta.symbol + Number(amount || 0).toLocaleString("zh-TW", { maximumFractionDigits: meta.decimals ?? 0 });
    }
    function toBase(amount, code) {
      const base = DATA.baseCurrency || "TWD";
      if (code === base) return Number(amount || 0);
      if (code === DATA.currency) return Number(amount || 0) * Number(DATA.exchangeRate || 1);
      const fromTwd = DATA.ratesToTwd[code] || 1;
      const baseTwd = DATA.ratesToTwd[base] || 1;
      return (Number(amount || 0) * fromTwd) / baseTwd;
    }
    function openSheet(item) {
      const bg = document.getElementById("sheet-bg");
      const sh = document.getElementById("sheet");
      const cat = CAT_META[item.category] || CAT_META.spot;
      const checked = isChecked(item);
      const di = dayInfo(item.day);
      const base = DATA.baseCurrency || "TWD";
      const inBase = Math.round(toBase(item.cost, item.costCurrency));
      sh.innerHTML = \`
        <div class="sheet-handle"></div>
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
          <div style="min-width:0;flex:1;">
            <div class="meta-row">
              <span class="badge mono" style="color:var(--indigo);font-weight:700;">Day \${item.day} · \${di.short}</span>
              <span class="mono" style="color:var(--stone);">\${esc(item.startTime)} – \${esc(item.endTime)}</span>
              <span class="badge">\${cat.icon} \${cat.label}</span>
            </div>
            <h3 class="serif" style="margin:8px 0 0;font-size:19px;word-break:break-word;">\${esc(item.title)}</h3>
          </div>
          <button class="btn" id="sheet-close" aria-label="關閉" onclick="closeSheet()">✕</button>
        </div>
        <div class="detail-box">
          \${Number(item.cost) > 0 ? \`<div class="detail-row"><span style="color:var(--stone);">預估花費</span><span class="mono" style="font-weight:700;">\${fmtMoney(item.cost, item.costCurrency)} \${item.costCurrency !== base ? "(≈ " + fmtMoney(inBase, base) + ")" : ""}</span></div>\` : ""}
          <div class="detail-row"><span style="color:var(--stone);">預約狀態</span><span style="font-weight:700;">\${STATUS_META[item.status] || "現場購票"}</span></div>
          \${item.bookingRef ? \`<div class="detail-row" style="align-items:center;"><span style="color:var(--stone);">預約代號</span><button class="btn mono" onclick='copyRefById(\${jsAttr(item.id)})'>\${esc(item.bookingRef)} · 複製</button></div>\` : ""}
          \${item.location ? \`<div style="border-top:1px solid var(--sand);margin-top:8px;padding-top:8px;"><div style="font-size:12px;color:var(--stone);">地點 / 地址</div><div style="margin-top:2px;word-break:break-word;">\${esc(item.location)}</div></div>\` : ""}
          \${item.notes ? \`<div style="border-top:1px solid var(--sand);margin-top:8px;padding-top:8px;"><div style="font-size:12px;color:var(--stone);">旅伴備註</div><div style="margin-top:2px;line-height:1.55;word-break:break-word;">\${esc(item.notes)}</div></div>\` : ""}
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px;">
          <a class="btn" style="padding:12px;" href="https://www.google.com/maps/search/?api=1&query=\${encodeURIComponent(item.location || item.title)}" target="_blank" rel="noopener">🗺️ Google 地圖</a>
          <button class="btn \${checked ? "" : "btn-akane"}" style="padding:12px;" onclick='closeSheet();toggleCheck(\${jsAttr(item.id)})'>\${checked ? "取消「済」打卡" : "蓋上「済」打卡章"}</button>
        </div>
      \`;
      sheetOpener = document.activeElement;
      bg.classList.add("open");
      const first = document.getElementById("sheet-close") || sh;
      first.focus();
    }
    let sheetOpener = null;
    function closeSheet() {
      document.getElementById("sheet-bg").classList.remove("open");
      if (sheetOpener && typeof sheetOpener.focus === "function") { try { sheetOpener.focus(); } catch {} }
      sheetOpener = null;
    }
    document.getElementById("sheet-bg").onclick = (e) => { if (e.target.id === "sheet-bg") closeSheet(); };
    document.addEventListener("keydown", (e) => {
      const bg = document.getElementById("sheet-bg");
      if (!bg.classList.contains("open")) return;
      if (e.key === "Escape") { closeSheet(); return; }
      if (e.key !== "Tab") return;
      const f = Array.from(bg.querySelectorAll("a[href],button:not([disabled]),[tabindex]:not([tabindex='-1'])"));
      if (!f.length) return;
      const firstEl = f[0], lastEl = f[f.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
      else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
    });


    async function fetchLiveConvRate() {
      const base = DATA.baseCurrency || "TWD";
      if (convCur === base) { convRate = 1; convSource = "同幣別 (1:1)"; render(); return; }
      showToast("正在連線查詢最新匯率…");
      try {
        const res = await fetch("https://open.er-api.com/v6/latest/" + encodeURIComponent(convCur));
        const json = await res.json();
        if (json?.rates?.[base]) {
          convRate = Number(json.rates[base].toPrecision(5));
          convSource = "即時線上匯率";
          showToast("已更新最新匯率：1 " + convCur + " ≈ " + convRate + " " + base);
          render();
          return;
        }
      } catch {}
      // 備援來源：currency-api（與主程式一致）
      try {
        const res2 = await fetch("https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/" + encodeURIComponent(convCur.toLowerCase()) + ".json");
        const json2 = await res2.json();
        const v = json2 && json2[convCur.toLowerCase()] && json2[convCur.toLowerCase()][base.toLowerCase()];
        if (v) {
          convRate = Number(Number(v).toPrecision(5));
          convSource = "即時線上匯率 (備援)";
          showToast("已更新最新匯率：1 " + convCur + " ≈ " + convRate + " " + base);
          render();
          return;
        }
      } catch {}
      showToast("目前為離線狀態，維持本機儲存匯率");
    }

    function render() {
      document.getElementById("hdr-title").textContent = DATA.title;
      const doneCount = DATA.items.filter(isChecked).length;
      document.getElementById("hdr-meta").innerHTML = \`
        <span class="pill-offline">📲 純淨離線手機旅伴</span>
        <span class="mono">代碼：\${esc(DATA.roomId)}</span>
        <span>· 已打卡 \${doneCount}/\${DATA.items.length}</span>
      \`;

      const root = document.getElementById("root");
      const tabsHtml = \`
        <div class="tabs">
          <button class="tab-btn \${subView === "itinerary" ? "active" : ""}" aria-pressed="\${subView === "itinerary"}" onclick="subView='itinerary';render()">🗓️ 隨身行程<br/>與「済」打卡</button>
          <button class="tab-btn \${subView === "tickets" ? "active" : ""}" aria-pressed="\${subView === "tickets"}" onclick="subView='tickets';render()">🎫 電子票券<br/>與憑證夾</button>
          <button class="tab-btn \${subView === "converter" ? "active" : ""}" aria-pressed="\${subView === "converter"}" onclick="subView='converter';render()">💱 即時多國<br/>匯率換算</button>
        </div>
      \`;

      let contentHtml = "";
      if (subView === "itinerary") {
        const daysRow = Array.from({ length: DATA.daysCount }, (_, i) => i + 1).map(d => {
          const di = dayInfo(d);
          return \`<button class="day-btn \${activeDay === d ? "active" : ""}" aria-pressed="\${activeDay === d}" onclick="activeDay=\${d};render()">Day \${d}<br/><span style="font-size:12px;opacity:0.9;">\${di.short}</span></button>\`;
        }).join("");
        const di = dayInfo(activeDay);
        const dayItems = DATA.items.filter(it => Number(it.day) === activeDay).sort((a, b) => toMins(a.startTime) - toMins(b.startTime));
        const routeUrls = buildDayRouteUrls(dayItems);
        contentHtml = \`
          <div class="days-row">\${daysRow}</div>
          <div class="day-sub">
            <span class="serif" style="font-weight:700;">\${di.full}</span>
            <span class="mono" style="color:var(--stone);">共 \${dayItems.length} 項</span>
          </div>
          \${routeUrls.length ? \`<div class="tools" role="group" aria-label="當日工具">\${routeUrls.map(ru => \`<a class="btn btn-primary" href="\${ru.url}" target="_blank" rel="noopener">🧭 今日路線\${ru.total > 11 ? "（" + ru.from + "–" + ru.to + " / " + ru.total + " 站）" : ""}</a>\`).join("")}</div>\` : ""}
          \${dayItems.length === 0 ? \`<div class="empty">本日尚無行程安排</div>\` : \`<ol class="tl-list" aria-label="本日行程時間軸">\${dayItems.map((it, idx) => {
            const cat = CAT_META[it.category] || CAT_META.spot;
            const checked = isChecked(it);
            const cost = Number(it.cost || 0);
            const isFirst = idx === 0, isLast = idx === dayItems.length - 1;
            const tr = isLast ? null : describeTransit(transitBetween(it, dayItems[idx + 1]));
            return \`
              <li class="tl-row\${isFirst ? " is-first" : ""}\${isLast ? " is-last" : ""}">
                <div class="tl-time mono"><div class="t1">\${esc(it.startTime || "--:--")}</div>\${it.endTime ? \`<div class="t2">\${esc(it.endTime)}</div>\` : ""}</div>
                <div class="tl-rail" aria-hidden="true"><span class="tl-dot \${checked ? "is-done" : ""}"></span></div>
                <div class="tl-body">
                  <div class="card \${checked ? "checked" : ""}">
                    <div class="card-body" style="cursor:default;">
                      <div role="button" tabindex="0" aria-label="查看「\${esc(it.title)}」詳情" style="cursor:pointer;" onclick='openSheetById(\${jsAttr(it.id)})' onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click();}">
                        <div class="meta-row">
                          <span class="badge">\${cat.icon} \${cat.label}</span>
                          \${it.bookingRef ? \`<span class="badge mono" style="color:var(--indigo);font-weight:700;">#\${esc(it.bookingRef)}</span>\` : ""}
                          \${cost > 0 ? \`<span class="badge mono">\${fmtMoney(cost, it.costCurrency)}</span>\` : ""}
                        </div>
                        <div class="item-title serif \${checked ? "done" : ""}">\${esc(it.title)}</div>
                      </div>
                      \${it.location ? \`<a class="item-loc" href="https://www.google.com/maps/search/?api=1&query=\${encodeURIComponent(it.location)}" target="_blank" rel="noopener">📍 \${esc(it.location)} ↗</a>\` : ""}
                    </div>
                    <button type="button" class="stamp-btn \${checked ? "stamped serif" : ""}" aria-pressed="\${checked}" aria-label="\${checked ? "取消打卡" : "打卡"}：\${esc(it.title)}" onclick='toggleCheck(\${jsAttr(it.id)})'>\${checked ? "済" : "打卡"}</button>
                  </div>
                </div>
              </li>
              \${tr ? \`<li class="tl-row"><div></div><div class="tl-rail" aria-hidden="true"></div><div class="tl-body"><span class="tr-pill tr-\${tr.kind}"><span aria-hidden="true">\${tr.icon}</span>\${esc(tr.text)}</span></div></li>\` : ""}
            \`;
          }).join("")}</ol>\`}
        \`;
      } else if (subView === "tickets") {
        const tickets = DATA.items.filter(it => (it.bookingRef && it.bookingRef.trim()) || ["hotel","transport","spot"].includes(it.category))
          .sort((a, b) => (a.day - b.day) || (toMins(a.startTime) - toMins(b.startTime)));
        contentHtml = tickets.length === 0 ? \`<div class="empty">目前尚無票券或預約憑證</div>\` : tickets.map(it => {
          const cat = CAT_META[it.category] || CAT_META.spot;
          const di = dayInfo(it.day);
          return \`
            <div class="ticket">
              <div class="ticket-top">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <span class="badge">\${cat.icon} \${cat.label} · Day \${it.day} (\${di.short})</span>
                  <span class="badge">\${STATUS_META[it.status] || "現場購票"}</span>
                </div>
                <h3 class="serif" style="margin:8px 0 4px;font-size:16px;word-break:break-word;">\${esc(it.title)}</h3>
                <div class="mono" style="font-size:13px;color:var(--stone);">🕒 \${esc(it.startTime)} – \${esc(it.endTime)} \${it.location ? "· 📍 " + esc(it.location) : ""}</div>
              </div>
              <div class="ticket-bot">
                <div>
                  <div style="font-size:12px;color:var(--stone);">BOOKING REF</div>
                  <div class="mono" style="font-size:14px;font-weight:800;color:var(--indigo);">\${esc(it.bookingRef || "現場出示憑證")}</div>
                </div>
                <div style="display:flex;gap:6px;">
                  \${it.bookingRef ? \`<button class="btn" onclick='copyRefById(\${jsAttr(it.id)})'>複製代號</button>\` : ""}
                  <button class="btn btn-primary" onclick='openSheetById(\${jsAttr(it.id)})'>詳情</button>
                </div>
              </div>
            </div>
          \`;
        }).join("");
      } else {
        const base = DATA.baseCurrency || "TWD";
        const curMeta = DATA.currencies[convCur] || { symbol: convCur + " ", quick: [100, 500, 1000] };
        const baseVal = Math.round(Number(convAmount || 0) * convRate);
        const curOpts = (DATA.currencies[convCur] ? "" : \`<option value="\${esc(convCur)}" selected>\${esc(convCur)} · 自訂幣別</option>\`) + Object.values(DATA.currencies).map(c => \`<option value="\${esc(c.code)}" \${c.code === convCur ? "selected" : ""}>\${esc(c.code)} · \${esc(c.name)}</option>\`).join("");
        const quickBtns = (curMeta.quick || [100, 500, 1000]).map(v => \`<button onclick="convAmount=\${v};render()">\${esc(curMeta.symbol)}\${v.toLocaleString()}</button>\`).join("");
        contentHtml = \`
          <div class="conv-box">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div>
                <h3 class="serif" style="margin:0;font-size:17px;">💱 隨身匯率換算器</h3>
                <div class="mono" style="font-size:12px;color:var(--stone);margin-top:2px;">1 \${esc(convCur)} ≈ \${esc(convRate)} \${esc(base)}（\${esc(convSource)}）</div>
              </div>
              <button class="btn" onclick="fetchLiveConvRate()">🔄 更新匯率</button>
            </div>
            <div style="margin-top:12px;">
              <label style="font-size:12px;color:var(--stone);display:block;margin-bottom:4px;">選擇外幣幣別</label>
              <select class="select" onchange="convCur=this.value;convRate=Number(((DATA.ratesToTwd[convCur]||1)/(DATA.ratesToTwd[DATA.baseCurrency||'TWD']||1)).toPrecision(5));convSource='快照匯率';render()">\${curOpts}</select>
            </div>
            <div class="conv-grid">
              <div>
                <label style="font-size:12px;color:var(--stone);display:block;margin-bottom:4px;">外幣金額 (\${esc(convCur)})</label>
                <input class="input mono" type="number" value="\${convAmount}" oninput="convAmount=Number(this.value||0);document.getElementById('conv-out').value=Math.round(convAmount*convRate)" />
              </div>
              <div>
                <label style="font-size:12px;color:var(--stone);display:block;margin-bottom:4px;">折合本位幣 (\${esc(base)})</label>
                <input id="conv-out" class="input mono" type="number" style="color:var(--akane);" value="\${baseVal}" oninput="convAmount=convRate>0?Number((Number(this.value||0)/convRate).toFixed(DATA.currencies[convCur]?.decimals ?? 2)):0;this.parentElement.previousElementSibling.querySelector('input').value=convAmount" />
              </div>
            </div>
            <div class="quick-row">\${quickBtns}</div>
          </div>
        \`;
      }

      root.innerHTML = tabsHtml + contentHtml;
    }
    render();
  <\/script>
</body>
</html>`;
    }

    function downloadOfflineMobileCompanionHtml(room) {
      if (!room) return;
      const htmlStr = buildOfflineMobileCompanionHtml(room);
      const blob = new Blob(["\uFEFF" + htmlStr], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeTitle = (room.title || "TabiNote").replace(/[\\/:*?"<>|\s]+/g, "_");
      a.href = url;
      a.download = `TabiNote_手機旅伴_${safeTitle}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("📲 已下載離線版「純淨手機旅伴」HTML（免網路也能看行程與打卡）", "success");
    }

    async function openPureMobileShareModal() {
      if (state.isDemoMode) return showToast("單機預覽沒有雲端分享連結", "warn");
      if (!isOwner()) return showToast("請由主控者建立手機旅伴分享連結", "warn");
      let token = state.room?.companionShareToken;
      if (!token) {
        const bytes = new Uint8Array(24);
        crypto.getRandomValues(bytes);
        token = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
        const saved = await safeUpdateRoom({ companionShareToken: token }, "已建立手機旅伴分享連結");
        if (!saved) return;
      }
      if (!(await publishPublicCompanion(state.roomId, state.room))) return showToast("分享摘要無法同步，請確認網路後重試", "error");
      const pureUrl = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "companion.html")}?share=${encodeURIComponent(token)}`;
      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div>
            <h3 class="font-serif text-lg font-bold">📲 純淨手機旅伴（無電腦管理功能）</h3>
          </div>
          <button aria-label="關閉" id="pm-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
        </div>
        <div class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto text-sm">
          <div class="p-4 rounded-2xl bg-matcha/10 border border-matcha/25 text-xs text-sumi space-y-1.5 leading-relaxed">
            <p>精簡介面，只保留行程打卡、票券夾與匯率換算。</p>
          </div>

          <div class="p-4 rounded-2xl bg-ivory border border-sand space-y-2.5">
            <div class="text-xs font-bold text-sumi">方式一：手機雲端即時同步版（加入手機主畫面像 App 一樣開啟）</div>
            <div class="flex flex-col sm:flex-row gap-2">
              <input readonly value="${escapeHtml(pureUrl)}" class="w-full sm:flex-1 min-w-0 px-3 py-2 rounded-xl border border-sand bg-washi text-xs font-mono text-stone" />
              <button type="button" id="pm-copy-link" class="w-full sm:w-auto px-3.5 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 whitespace-nowrap">複製專屬連結</button>
              ${canNativeShare() ? `<button type="button" id="pm-share" class="w-full sm:w-auto px-3.5 py-2 rounded-xl border border-indigo/40 text-indigo text-xs font-medium hover:bg-indigo/10 whitespace-nowrap">📤 分享</button>` : ""}
            </div>
            <div class="flex flex-wrap gap-2 pt-1">
              <button type="button" id="pm-enter-now" class="w-full sm:w-auto px-4 py-2 rounded-xl bg-akane text-white text-xs font-medium hover:bg-akane/90 transition">
                📱 立即切換至純淨手機旅伴介面
              </button>
            </div>
            <details class="pt-1 text-xs text-stone">
              <summary class="cursor-pointer font-medium text-sumi select-none">查看手機「加入主畫面」步驟</summary>
              <div class="mt-2 space-y-1 pl-2 leading-relaxed">
                <p>用手機瀏覽器開啟上方連結後：</p>
                <p>• iPhone Safari：點選底部「分享 → 加入主畫面」</p>
                <p>• Android Chrome：點選右上角「⋮ → 加到主畫面」</p>
              </div>
            </details>
          </div>

        </div>
      `, "max-w-lg");

      document.getElementById("pm-close").onclick = closeModal;
      document.getElementById("pm-copy-link").onclick = () => copyToClipboard(pureUrl, "已複製純淨手機旅伴專屬連結！");
      const pmShareBtn = document.getElementById("pm-share");
      if (pmShareBtn) pmShareBtn.onclick = () => shareRoomInvite("mobile");
      document.getElementById("pm-enter-now").onclick = () => {
        closeModal();
        state.isPureMobileMode = true;
        state.activeTab = "mobile";
        // 同步網址參數，重整或「加入主畫面」才不會退回完整版
        // 線上模式：直接重新載入，讓 ?mode=mobile 觸發 Firestore persistentLocalCache 初始化
        if (!state.isDemoMode) {
          window.location.href = pureUrl;
          return;
        }
        try { window.history.replaceState({}, "", pureUrl); } catch (_) {}
        render();
      };
    }

    // =========================================================================
    // 14. RENDER VIEWS (Login, Lobby, Workspace)
    // =========================================================================

    // =========================================================================
    // 美編工具：統一 SVG 圖示、數字滾動、彈窗拖曳關閉
    // =========================================================================
    const ICON_MAP = {};
    Object.keys(EMOJI_TO_ICON).forEach(k => { ICON_MAP[k.replace(/\uFE0F/g, "")] = EMOJI_TO_ICON[k]; });
    const ICON_RE = new RegExp("(" + Object.keys(ICON_MAP).join("|") + ")\\uFE0F?", "g");
    function svgIconEl(name) {
      const span = document.createElement("span");
      span.innerHTML = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG_ICONS[name]}</svg>`;
      return span.firstChild;
    }
    function swapEmojiIcons(root) {
      if (!root) return;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(n) {
          if (!n.nodeValue || n.nodeValue.trim() === "") return NodeFilter.FILTER_REJECT;
          const t = n.parentNode && n.parentNode.nodeName.toUpperCase();
          if (ICON_SKIP.has(t)) return NodeFilter.FILTER_REJECT;
          ICON_RE.lastIndex = 0;
          return ICON_RE.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        }
      });
      const nodes = [];
      while (walker.nextNode()) nodes.push(walker.currentNode);
      nodes.forEach(n => {
        const frag = document.createDocumentFragment();
        const text = n.nodeValue;
        let last = 0, m;
        ICON_RE.lastIndex = 0;
        while ((m = ICON_RE.exec(text))) {
          if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
          frag.appendChild(svgIconEl(ICON_MAP[m[1]]));
          last = m.index + m[0].length;
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        n.parentNode.replaceChild(frag, n);
      });
    }
    (function initIconSwap() {
      let queued = false;
      const run = () => {
        queued = false;
        ["app", "modal-root", "sheet-root", "toast-container"].forEach(id => swapEmojiIcons(document.getElementById(id)));
      };
      new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); } })
        .observe(document.body, { childList: true, subtree: true });
      run();
    })();

    // 金額數字滾動：標記 data-count（數值）與 data-count-cur（幣別），重繪時從上次的值滾到新值
    const countCache = new Map();
    function runCountUps() {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.querySelectorAll("#app [data-count]").forEach(el => {
        const to = Number(el.dataset.count);
        if (!Number.isFinite(to)) return;
        const key = (state.roomId || "") + ":" + (el.dataset.countKey || "");
        const from = countCache.has(key) ? countCache.get(key) : 0;
        countCache.set(key, to);
        if (from === to || reduce) return;
        const cur = el.dataset.countCur || "JPY";
        const t0 = performance.now(), dur = 700;
        const step = (now) => {
          if (!el.isConnected) return;
          const k = Math.min(1, (now - t0) / dur);
          const v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
          el.textContent = formatMoney(k < 1 ? v : to, cur);
          if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }

    // 底部面板／手機彈窗：按住頂部把手向下拖曳超過 90px 即關閉
    function attachSheetDrag(panel, grip, close, selfAnimates) {
      if (!panel || !grip) return;
      let y0 = null, dy = 0;
      grip.addEventListener("pointerdown", (e) => {
        y0 = e.clientY; dy = 0;
        panel.style.animation = "none"; panel.style.opacity = "1"; panel.style.transition = "none";
        try { grip.setPointerCapture(e.pointerId); } catch {}
      });
      grip.addEventListener("pointermove", (e) => {
        if (y0 === null) return;
        dy = Math.max(0, e.clientY - y0);
        panel.style.transform = `translateY(${dy}px)`;
      });
      const end = () => {
        if (y0 === null) return;
        y0 = null;
        panel.style.transition = "transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)";
        if (dy > 90) {
          if (selfAnimates) { close(); return; }
          panel.style.transform = "translateY(100%)";
          setTimeout(close, 200);
        } else {
          panel.style.transform = "translateY(0)";
        }
      };
      grip.addEventListener("pointerup", end);
      grip.addEventListener("pointercancel", end);
    }

    // html2pdf（約 900 KB）改為按下匯出時才載入，加快首頁開啟速度
    let html2pdfPromise = null;
    function ensureHtml2Pdf() {
      if (typeof window.html2pdf === "function") return Promise.resolve();
      if (!html2pdfPromise) {
        html2pdfPromise = new Promise((resolve, reject) => {
          const sc = document.createElement("script");
          sc.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
          sc.onload = () => resolve();
          sc.onerror = () => { html2pdfPromise = null; reject(new Error("html2pdf load failed")); };
          document.head.appendChild(sc);
        });
      }
      return html2pdfPromise;
    }

    // 離線提示：斷線時顯示常駐提醒
    (function initOfflineBanner() {
      const b = document.createElement("div");
      b.id = "offline-banner";
      b.className = "hidden";
      b.setAttribute("role", "status");
      b.setAttribute("aria-live", "polite");
      b.textContent = "目前離線，部分功能暫時無法使用，恢復連線後請確認行程是否已同步";
      document.body.appendChild(b);
      const upd = () => b.classList.toggle("hidden", navigator.onLine);
      window.addEventListener("online", upd);
      window.addEventListener("offline", upd);
      upd();
    })();

    // 只有「換頁／換分頁／換日」時才開啟進場動畫；即時同步造成的重繪直接顯示
    let lastRenderSig = "";
    function render() {
      const sig = [state.view, state.roomId, state.activeTab, state.selectedDay, state.mobileDay, state.mobileSubView].join("|");
      const navigated = sig !== lastRenderSig;
      const appEl = document.getElementById("app");
      appEl.classList.toggle("anim-on", navigated);
      lastRenderSig = sig;
      // 即時同步造成的重繪：保留捲動位置、焦點與正在輸入的文字，避免被旅伴的更新打斷
      const ae = document.activeElement;
      const keep = (!navigated && ae && ae.id && appEl.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName))
        ? { id: ae.id, v: ae.value, s: ae.selectionStart, e: ae.selectionEnd } : null;
      const scrollY = window.scrollY;
      renderNow();
      if (!navigated) {
        if (keep) {
          const el = document.getElementById(keep.id);
          if (el && el !== document.activeElement) {
            if (el.value !== keep.v) el.value = keep.v;
            el.focus({ preventScroll: true });
            try { if (keep.s != null) el.setSelectionRange(keep.s, keep.e); } catch {}
          }
        }
        if (Math.abs(window.scrollY - scrollY) > 1) window.scrollTo(0, scrollY);
      }
      runCountUps();
    }
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.view === "workspace" && state.activeTab === "mobile") render();
    });
    function renderNow() {
      const root = document.getElementById("app");
      if (state.view === "loading") {
        root.innerHTML = `
          <div class="flex-1 flex flex-col items-center justify-center p-6 text-center min-h-[100dvh]">
            <img src="./favicon.svg" alt="" width="48" height="48" class="w-12 h-12 animate-pulse" />
            <p class="mt-4 font-serif text-lg font-bold text-sumi">旅行手帳 TabiNote</p>
            <p class="mt-1 text-xs text-stone">正在建立安全連線…</p>
          </div>
        `;
        return;
      }
      if (state.view === "companion-link-required") {
        root.innerHTML = `<main class="min-h-[100dvh] flex items-center justify-center p-6 text-center"><section class="max-w-sm rounded-3xl border border-sand bg-ivory p-6 shadow-editorial"><img src="./favicon.svg" alt="" width="48" height="48" class="mx-auto w-12 h-12"/><h1 class="mt-4 font-serif text-xl font-bold text-sumi">手機旅伴</h1><p class="mt-2 text-sm text-stone">請使用包含行程代碼的手機旅伴連結開啟行程。</p></section></main>`;
        return;
      }
      if (state.view === "login") { renderLoginView(root); return; }
      if (state.view === "lobby") { renderLobbyView(root); return; }
      if (state.view === "workspace" && state.room) { renderWorkspaceView(root); return; }
    }

    // --- VIEW 1: LOGIN ---
    function renderLoginView(root) {
      root.innerHTML = `
        <div class="flex-1 flex items-center justify-center lg:gap-16 p-4 sm:p-6 md:p-8 min-h-[100dvh] pt-safe pb-safe">
<div class="hidden lg:flex flex-col gap-6 max-w-sm animate-fade-up">
<img src="./favicon.svg" alt="" width="72" height="72" class="w-[72px] h-[72px]" />
<div>
<div class="font-serif font-black text-4xl text-sumi">旅行手帳</div>
<div class="mt-1 font-mono text-sm tracking-widest text-stone">TabiNote</div>
</div>
<ul class="space-y-3 text-sm text-stone leading-relaxed">
<li class="flex gap-3"><span class="text-akane-ink">●</span><span>多人即時協作行程，旅伴改了你馬上看到</span></li>
<li class="flex gap-3"><span class="text-akane-ink">●</span><span>多幣別預算與匯率換算，花費一目了然</span></li>
<li class="flex gap-3"><span class="text-akane-ink">●</span><span>隨身手機旅伴與離線檔，沒網路也能查行程</span></li>
</ul>
</div>
          <div class="w-full max-w-md bg-ivory border border-sand rounded-3xl shadow-editorial p-6 sm:p-8 md:p-10 animate-fade-up">
            <div class="flex items-center gap-2.5 text-akane-ink text-xs font-mono uppercase tracking-widest font-medium">
              <span>TABINOTE</span>
              <span>•</span>
              <span>GLOBAL TRAVEL COMPANION</span>
            </div>
            <h1 class="mt-3 font-serif text-2xl sm:text-3xl font-black text-sumi leading-tight">
              旅行手帳<br/><span class="text-indigo">全球多人協作行程規劃</span>
            </h1>
            <p class="mt-3 text-xs sm:text-sm text-stone leading-relaxed">
              多人即時協作行程、多幣別預算與隨身手機旅伴。
            </p>

            ${state.pendingInviteCode ? `
              <div class="mt-5 p-3.5 rounded-2xl bg-indigo/10 border border-indigo/25 text-xs text-indigo flex items-center justify-between">
                <span>🎟️ 偵測到行程邀請碼：<strong class="font-mono text-sm">${escapeHtml(state.pendingInviteCode)}</strong></span>
                <span>登入後自動加入</span>
              </div>
            ` : ""}

            ${state.authError ? `
              <div class="mt-5 p-4 rounded-2xl bg-akane/10 border border-akane/35 text-xs text-akane-ink leading-relaxed space-y-2">
                <div class="font-bold">⚠️ Google 登入提示</div>
                <p>${escapeHtml(state.authError)}</p>
                ${state.inAppWarn ? `<button id="btn-force-login" type="button" class="mt-1 px-3 py-2 rounded-lg border border-akane/40 bg-ivory text-akane-ink font-medium">仍要嘗試在此登入</button>` : ""}
              </div>
            ` : ""}

            <div class="mt-7 space-y-3">
              <button id="btn-google-login" class="w-full py-3.5 px-5 rounded-2xl bg-sumi hover:bg-sumi/90 active:scale-[0.99] text-washi font-medium text-sm flex items-center justify-center gap-3 shadow-editorial transition cursor-pointer">
                <svg class="w-5 h-5 shrink-0" viewBox="0 0 24 24">
                  <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"/>
                  <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.7-.2-2.5H12v4.8h6.5c-.3 1.5-1.1 2.8-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"/>
                  <path fill="#FBBC05" d="M5.3 14.8c-.2-.7-.4-1.5-.4-2.3s.2-1.6.4-2.3L1.6 7.4C.6 9.4 0 11.6 0 14s.6 4.6 1.6 6.6l3.7-2.8z"/>
                  <path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"/>
                </svg>
                <span>使用 Google 帳號登入開始規劃</span>
              </button>

              <button id="btn-demo-mode" class="w-full py-3 px-4 rounded-2xl border border-sand bg-washi hover:bg-paper active:scale-[0.99] text-stone hover:text-sumi text-xs font-medium transition cursor-pointer">
                🧪 訪客模式
              </button>
            </div>

            <div class="mt-6 pt-5 border-t border-sand text-xs text-stone flex items-center justify-center">
              <span>支援手機・平板・電腦</span>
            </div>
          </div>
        </div>
      `;
      document.getElementById("btn-google-login").onclick = handleGoogleLogin;
      const forceBtn = document.getElementById("btn-force-login");
      if (forceBtn) forceBtn.onclick = () => { state.inAppBypass = true; state.inAppWarn = false; handleGoogleLogin(); };
      document.getElementById("btn-demo-mode").onclick = startDemoMode;
    }

    function openLobbyAddRoomModal() {
      openModal(`
        <div class="px-5 py-4 border-b border-sand flex items-center justify-between bg-washi/70 shrink-0">
          <div>
            <h3 class="font-serif text-lg font-bold">新增或加入旅行房間</h3>
          </div>
          <button aria-label="關閉" id="lobby-add-close" class="p-2 rounded-lg hover:bg-paper text-stone">✕</button>
        </div>
        <div class="p-5 sm:p-6 pb-safe space-y-4 overflow-y-auto">
          <div class="p-4 sm:p-5 rounded-2xl bg-washi border border-sand space-y-3">
            <div>
              <h4 class="mt-1 font-serif text-base sm:text-lg font-bold text-sumi">建立全新旅行房間</h4>
              <p class="mt-1 text-xs text-stone leading-relaxed">內建多國範本，自動帶入即時匯率與邀請碼。</p>
            </div>
            <button type="button" id="modal-btn-open-create" class="w-full py-3 px-5 rounded-2xl bg-akane hover:bg-akane/90 active:scale-[0.99] text-white text-sm font-medium shadow-editorial transition cursor-pointer">
              ＋ 建立行程房間
            </button>
          </div>

          <div class="p-4 sm:p-5 rounded-2xl bg-washi border border-sand space-y-3">
            <div>
              <h4 class="mt-1 font-serif text-base sm:text-lg font-bold text-sumi">輸入邀請碼加入行程</h4>
              <p class="mt-1 text-xs text-stone leading-relaxed">輸入邀請碼即可加入即時同步行程。</p>
            </div>
            <form id="modal-join-room-form" class="flex flex-col sm:flex-row gap-2">
              <input id="modal-join-code-input" maxlength="12" placeholder="輸入邀請碼" class="w-full sm:flex-1 min-w-0 px-4 py-3 rounded-2xl border border-sand bg-ivory font-mono text-sm uppercase tracking-widest focus:outline-none focus:border-indigo" />
              <button type="submit" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-indigo hover:bg-indigo/90 active:scale-[0.99] text-white text-sm font-medium transition cursor-pointer whitespace-nowrap">加入房間</button>
            </form>
          </div>
        </div>
      `, "max-w-lg");

      document.getElementById("lobby-add-close").onclick = closeModal;
      document.getElementById("modal-btn-open-create").onclick = () => {
        closeModal();
        openCreateRoomModal();
      };
      document.getElementById("modal-join-room-form").onsubmit = (e) => {
        e.preventDefault();
        const code = document.getElementById("modal-join-code-input").value;
        closeModal();
        joinRoomByCode(code);
      };
    }

    // --- VIEW 2: LOBBY ---
    function renderLobbyView(root) {
      const u = state.user;
      const hasJoinedRooms = Array.isArray(state.recentRooms) && state.recentRooms.length > 0;

      root.innerHTML = `
        <header class="bg-ivory/90 backdrop-blur-xs border-b border-sand sticky top-0 z-30 pt-safe">
          <div class="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <img src="./favicon.svg" alt="" width="32" height="32" class="w-8 h-8 shrink-0" />
              <span class="font-serif font-bold text-base sm:text-lg tracking-tight truncate">旅行手帳 TabiNote</span>
              ${state.isDemoMode ? `<span class="text-xs px-2 py-0.5 rounded-full bg-amber/15 text-amber-ink border border-amber/30 font-medium shrink-0" title="行程只存在這台裝置的瀏覽器；清除瀏覽資料或換裝置就會消失，請定期匯出 JSON 備份">單機預覽・僅存此裝置</span>` : ""}
            </div>
            <div class="flex items-center gap-2.5 sm:gap-3 shrink-0">
              <div class="hidden sm:flex items-center gap-2 text-xs text-stone">
                ${u.photoURL ? `<img src="${escapeHtml(u.photoURL)}" class="w-7 h-7 rounded-full border border-sand" alt="" />` : `<div class="w-7 h-7 rounded-full bg-indigo/15 text-indigo font-bold flex items-center justify-center">${escapeHtml((u.displayName || "U")[0])}</div>`}
                <span class="font-medium text-sumi max-w-[130px] truncate">${escapeHtml(u.displayName || "旅伴")}</span>
              </div>
              <button id="btn-logout" class="px-3 py-1.5 rounded-xl border border-sand hover:bg-paper text-xs font-medium text-stone hover:text-sumi transition">登出</button>
            </div>
          </div>
        </header>

        <main class="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 md:py-10 ${hasJoinedRooms ? "pb-28 sm:pb-32" : "pb-safe"} space-y-7 sm:space-y-8">
          ${!hasJoinedRooms ? `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
              <div class="bg-ivory border border-sand rounded-3xl p-5 sm:p-6 md:p-7 shadow-editorial flex flex-col justify-between animate-fade-up">
                <div>
                  <h2 class="mt-1.5 font-serif text-xl sm:text-2xl font-bold">建立全新旅行房間</h2>
                  <p class="mt-2 text-xs sm:text-sm text-stone leading-relaxed">
                    內建多國範本，自動帶入即時匯率與邀請碼。
                  </p>
                </div>
                <div class="mt-5 sm:mt-6 flex flex-wrap gap-2.5">
                  <button id="btn-open-create" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-akane hover:bg-akane/90 active:scale-[0.99] text-white text-sm font-medium shadow-editorial transition cursor-pointer">
                    ＋ 建立行程房間
                  </button>
                </div>
              </div>

              <div class="bg-ivory border border-sand rounded-3xl p-5 sm:p-6 md:p-7 shadow-editorial flex flex-col justify-between animate-fade-up" style="animation-delay:0.06s">
                <div>
                  <h2 class="mt-1.5 font-serif text-xl sm:text-2xl font-bold">輸入邀請碼加入行程</h2>
                  <p class="mt-2 text-xs sm:text-sm text-stone leading-relaxed">
                    輸入邀請碼即可加入即時同步行程。
                  </p>
                </div>
                <form id="join-room-form" class="mt-5 sm:mt-6 flex flex-col sm:flex-row gap-2">
                  <input id="join-code-input" maxlength="12" placeholder="輸入邀請碼" class="w-full sm:flex-1 min-w-0 px-4 py-3 rounded-2xl border border-sand bg-washi font-mono text-sm uppercase tracking-widest focus:outline-none focus:border-indigo" />
                  <button type="submit" class="w-full sm:w-auto px-5 py-3 rounded-2xl bg-indigo hover:bg-indigo/90 active:scale-[0.99] text-white text-sm font-medium transition cursor-pointer whitespace-nowrap">加入房間</button>
                </form>
              </div>
            </div>
          ` : ""}

          <section class="space-y-4">
            <div class="flex items-center justify-between">
              <h3 class="font-serif text-lg font-bold">我的旅行房間紀錄</h3>
              ${!state.isDemoMode ? `<button id="btn-refresh-rooms" class="text-xs text-stone hover:text-sumi px-3 py-1.5 rounded-lg hover:bg-paper transition">↻ 重新整理</button>` : ""}
            </div>

            ${state.lobbyLoading && !hasJoinedRooms ? `
              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" role="status" aria-label="正在驗證雲端房間狀態">
                ${[0,1,2].map(() => `<div class="ticket-card rounded-2xl p-5 space-y-3"><div class="skeleton h-4 w-1/3"></div><div class="skeleton h-6 w-3/4"></div><div class="skeleton h-3 w-1/2"></div></div>`).join("")}
              </div>
            ` : !hasJoinedRooms ? `
              <div class="bg-ivory border border-dashed border-sand rounded-2xl p-8 sm:p-10 text-center space-y-2">
                <div class="text-2xl">🗺️</div>
                <div class="font-serif font-bold text-base">尚無已儲存的行程房間</div>
                <p class="text-xs text-stone">點擊上方「建立行程房間」開始規劃，或輸入旅伴分享的邀請碼加入。</p>
              </div>
            ` : `
              <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                ${state.recentRooms.map(r => {
                  const rm = ROLE_META[r.role] || ROLE_META.viewer;
                  const cur = r.currency || "JPY";
                  const band = ({ JPY: "#C85A32", KRW: "#3A546D", TWD: "#3D6B5E", THB: "#C68B3C", USD: "#2C2A29" })[cur] || "#5F5852";
                  return `
                    <div class="ticket-card room-ticket rounded-2xl p-5 pt-6 shadow-editorial flex flex-col justify-between gap-4 overflow-hidden" style="--band:${band}">
                      <div>
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex items-center gap-1.5">
                            <span class="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-paper border border-sand">${escapeHtml(r.roomId)}</span>
                            <span class="font-mono text-xs px-2 py-0.5 rounded-md bg-indigo/10 text-indigo font-bold">${escapeHtml(cur)}</span>
                          </div>
                          <span class="text-xs px-2.5 py-0.5 rounded-full border ${rm.badge}">${rm.icon} ${rm.label}</span>
                        </div>
                        <h4 class="mt-3 font-serif text-lg font-bold text-sumi break-words">${escapeHtml(r.title)}</h4>
                        <p class="mt-1 text-xs text-stone line-clamp-1">${escapeHtml(r.subtitle || getTripDateRangeText(r.startDate, r.daysCount))}</p>
                      </div>
                      <div class="pt-3 border-t-2 border-dashed border-sand flex items-center justify-between text-xs text-stone">
                        <span>${escapeHtml(getTripDateRangeText(r.startDate, r.daysCount))} · ${r.itemsCount || 0} 項</span>
                        <button data-enter-room="${escapeHtml(r.roomId)}" class="btn-enter-room px-3.5 py-2 rounded-xl bg-sumi text-washi font-medium hover:bg-sumi/90 transition">進入 →</button>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </section>
        </main>

        ${hasJoinedRooms ? `
          <button
            id="btn-lobby-fab"
            type="button"
            aria-label="建立或加入旅行房間"
            title="建立或加入旅行房間"
            style="bottom: calc(1.5rem + env(safe-area-inset-bottom, 0px));"
            class="fixed right-5 sm:right-8 z-30 w-14 h-14 rounded-full bg-akane text-white shadow-float flex items-center justify-center hover:scale-105 active:scale-95 transition cursor-pointer"
          >
            <svg class="w-7 h-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="12" y1="5" x2="12" y2="19"></line>
              <line x1="5" y1="12" x2="19" y2="12"></line>
            </svg>
          </button>
        ` : ""}
      `;

      document.getElementById("btn-logout").onclick = handleSignOut;

      const createBtn = document.getElementById("btn-open-create");
      if (createBtn) createBtn.onclick = openCreateRoomModal;

      const joinForm = document.getElementById("join-room-form");
      if (joinForm) {
        joinForm.onsubmit = (e) => {
          e.preventDefault();
          joinRoomByCode(document.getElementById("join-code-input").value);
        };
      }

      const fabBtn = document.getElementById("btn-lobby-fab");
      if (fabBtn) fabBtn.onclick = openLobbyAddRoomModal;

      const refBtn = document.getElementById("btn-refresh-rooms");
      if (refBtn) refBtn.onclick = loadRecentRooms;

      document.querySelectorAll(".btn-enter-room").forEach(btn => {
        btn.onclick = () => enterRoom(btn.dataset.enterRoom);
      });
    }

    // --- VIEW 3: WORKSPACE ---
    function renderWorkspaceView(root) {
      const r = state.room;
      const role = getMyRole();
      const rm = ROLE_META[role] || ROLE_META.viewer;
      const unverifiedCount = (r.rawDocs || []).filter(d => !d.verified).length;
      const maxDays = Number(r.daysCount || 5);
      const cur = getRoomCurrency(r);
      const base = getRoomBaseCurrency(r);
      const rate = getRoomRate(r);
      const myAllowedDays = getMyAllowedDays();
      const ownerMode = isOwner();
      const canSeeOwnerConsole = canAccessOwnerConsole();
      const memberCount = Object.keys(r.members || {}).length;
      const shoppingOpenCount = (Array.isArray(r.shoppingList) ? r.shoppingList : []).filter(item => !item.checked).length;

      // 若成員原本停留在校對後台，被即時降為一般成員（或單機切換視角為 viewer）時自動退回儀表板
      if (state.activeTab === "owner" && !canSeeOwnerConsole) {
        state.activeTab = "dashboard";
      }

      // PURE MOBILE COMPANION VIEW (?mode=mobile or standalone home-screen app)
      if (state.isPureMobileMode) {
        root.innerHTML = `
          <header class="bg-ivory/95 backdrop-blur-xs border-b border-sand sticky top-0 z-30 pt-safe">
            <div class="max-w-xl mx-auto px-4 py-3 flex items-center justify-between gap-2.5">
              <div class="min-w-0 flex-1">
                <h1 class="font-serif font-bold text-base sm:text-lg text-sumi truncate mt-0.5">${escapeHtml(r.title)}</h1>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button id="btn-pm-shopping" class="px-2.5 py-2 rounded-xl border border-indigo/25 bg-indigo/5 text-xs font-medium text-indigo" title="${state.activeTab === "shopping" ? "返回行程" : "開啟共享購物清單"}">${state.activeTab === "shopping" ? "←" : "🛍️"} <span class="hidden sm:inline">${state.activeTab === "shopping" ? "行程" : "清單"}</span></button>
              </div>
            </div>
          </header>

          <main class="flex-1 max-w-xl w-full mx-auto px-4 py-4 pb-safe">
            <div id="tab-content"></div>
          </main>
        `;

        document.getElementById("btn-pm-shopping").onclick = () => {
          state.activeTab = state.activeTab === "shopping" ? "mobile" : "shopping";
          render();
        };

        const container = document.getElementById("tab-content");
        renderTabSafely(container, () => state.activeTab === "shopping" ? renderShoppingTab(container) : renderMobileCompanionTab(container, true));
        return;
      }

      const canAddToday = canEditItems() && canEditAnyDay();

      // FULL ADAPTIVE WORKSPACE (Mobile Bottom Nav + Tablet Balanced Header + Desktop Wide Studio)
      root.innerHTML = `
        <header class="bg-ivory/95 backdrop-blur-xs border-b border-sand sticky top-0 z-30 pt-safe">
          <div class="max-w-7xl mx-auto px-3.5 sm:px-6 py-2.5 sm:py-3 flex items-center justify-between gap-2 sm:gap-3">
            <!-- Left: Back + Title + Compact Meta -->
            <div class="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              <button id="btn-back-lobby" class="p-2 sm:px-3 sm:py-2 rounded-xl border border-sand bg-washi hover:bg-paper text-xs font-medium text-stone hover:text-sumi transition shrink-0" title="返回房間大廳">
                <span class="sm:hidden">←</span>
                <span class="hidden sm:inline">← 大廳</span>
              </button>
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 sm:gap-2 flex-nowrap">
                  <h1 class="font-serif font-bold text-sm sm:text-lg md:text-xl text-sumi truncate max-w-[110px] xs:max-w-[150px] sm:max-w-xs md:max-w-md lg:max-w-lg">${escapeHtml(r.title)}</h1>
                  <button id="btn-copy-code" class="font-mono text-xs font-bold px-2 py-0.5 rounded-md bg-paper hover:bg-sand/70 border border-sand flex items-center gap-1 transition shrink-0" title="點擊複製房間邀請連結" aria-label="複製房間邀請連結，邀請碼 ${escapeHtml(state.roomId)}">
                    <span>${escapeHtml(state.roomId)}</span>
                    <span class="text-indigo text-xs hidden sm:inline">複製</span>
                  </button>
                  ${canNativeShare() ? `<button id="btn-share-invite" type="button" class="text-xs font-medium px-2.5 py-1 rounded-md bg-indigo text-white hover:bg-indigo/90 transition shrink-0" aria-label="分享房間邀請">📤<span class="hidden sm:inline"> 分享</span></button>` : ""}
                  <span class="hidden sm:inline-flex text-xs px-2 py-0.5 rounded-full border ${rm.badge} shrink-0">${rm.icon} ${rm.label}</span>
                  ${renderSyncPill()}
                </div>
                <div class="text-xs text-stone mt-0.5 flex items-center gap-1.5 sm:gap-2 truncate">
                  <span class="truncate">${escapeHtml(getTripDateRangeText(r.startDate, maxDays))}</span>
                  <span class="hidden md:inline">·</span>
                  <span class="hidden md:inline font-mono">1 ${cur} ≈ ${formatRateDisplay(rate)} ${base}</span>
                  <span class="sm:hidden inline-flex text-xs px-1.5 py-0 rounded border ${rm.badge}">${rm.icon} ${rm.shortLabel}</span>
                </div>
              </div>
            </div>

            <!-- Right: Desktop/Tablet Full Actions vs Mobile Primary + Drawer Toggle -->
            <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
              ${state.isDemoMode ? `
                <select id="demo-role-select" class="hidden md:block text-xs px-2.5 py-2 rounded-xl border border-amber/40 bg-amber/10 text-amber-ink font-medium">
                  <option value="owner" ${role === "owner" ? "selected" : ""}>體驗視角：👑 主控者</option>
                  <option value="editor" ${role === "editor" ? "selected" : ""}>體驗視角：✏️ 共同編輯</option>
                  <option value="viewer" ${role === "viewer" ? "selected" : ""}>體驗視角：👁️ 僅限檢視</option>
                </select>
              ` : ""}

              ${canEditItems() ? `
                <button id="btn-open-ai" ${canEditAnyDay() ? "" : "disabled"} class="px-3 py-2 rounded-xl bg-akane hover:bg-akane/90 text-white text-xs font-medium shadow-xs transition cursor-pointer disabled:opacity-45 whitespace-nowrap">
                  📋 <span class="hidden xs:inline sm:inline">匯入筆記</span>
                </button>
              ` : ""}

              <!-- Tablet & Desktop secondary buttons -->
              <button id="btn-open-pure-mobile" class="hidden md:inline-flex px-3 py-2 rounded-xl border border-matcha/35 bg-matcha/10 hover:bg-matcha/15 text-matcha text-xs font-medium transition cursor-pointer whitespace-nowrap" title="開啟專為手機設計的純淨隨身版">
                📲 純淨手機旅伴
              </button>
              <button id="btn-open-settings" class="hidden md:inline-flex px-3 py-2 rounded-xl border border-sand bg-ivory hover:bg-paper text-xs font-medium text-sumi transition cursor-pointer whitespace-nowrap">
                ⚙️ 房間設定
              </button>
              <button id="btn-ws-logout" class="hidden md:inline-flex px-3 py-2 rounded-xl border border-sand hover:bg-paper text-xs text-stone hover:text-sumi transition cursor-pointer whitespace-nowrap">
                登出
              </button>

              <!-- Mobile & Compact Tablet Quick Menu Button -->
              <button id="btn-mobile-more" class="md:hidden p-2 rounded-xl border border-sand bg-washi hover:bg-paper text-xs font-bold text-sumi transition" aria-label="更多功能選單">
                ${state.mobileHeaderMenuOpen ? "✕" : "⋯"}
              </button>
            </div>
          </div>

          <!-- Mobile Collapsible Quick Actions Panel -->
          ${state.mobileHeaderMenuOpen ? `
            <div class="md:hidden border-t border-sand bg-ivory px-4 py-3 space-y-2.5 shadow-editorial animate-fade-up">
              ${state.isDemoMode ? `
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-medium text-amber-ink">🧪 切換體驗視角：</span>
                  <select id="mobile-demo-role-select" class="text-xs px-2.5 py-1.5 rounded-xl border border-amber/40 bg-amber/10 text-amber-ink font-medium">
                    <option value="owner" ${role === "owner" ? "selected" : ""}>👑 主控者</option>
                    <option value="editor" ${role === "editor" ? "selected" : ""}>✏️ 共同編輯</option>
                    <option value="viewer" ${role === "viewer" ? "selected" : ""}>👁️ 僅限檢視</option>
                  </select>
                </div>
              ` : ""}
              <div class="grid grid-cols-2 gap-2">
                <button id="m-menu-pure-mobile" class="py-2.5 px-3 rounded-xl border border-matcha/35 bg-matcha/10 text-matcha text-xs font-medium text-center">
                  📲 純淨手機旅伴
                </button>
                <button id="m-menu-settings" class="py-2.5 px-3 rounded-xl border border-sand bg-washi text-sumi text-xs font-medium text-center">
                  ⚙️ 房間設定
                </button>
                <button id="m-menu-pdf" class="py-2.5 px-3 rounded-xl border border-indigo/30 bg-indigo/10 text-indigo text-xs font-medium text-center">
                  📄 匯出 PDF 手帳
                </button>
                <button id="m-menu-logout" class="py-2.5 px-3 rounded-xl border border-sand bg-ivory text-stone text-xs font-medium text-center">
                  🚪 登出帳號
                </button>
              </div>
            </div>
          ` : ""}

          <!-- Tablet & Desktop Horizontal Tab Navigation (hidden on mobile, replaced by fixed bottom nav) -->
          <div class="hidden md:flex max-w-7xl mx-auto px-6 gap-1 overflow-x-auto no-scrollbar border-t border-sand/60">
            <div class="flex gap-1">
              ${renderTabBtn("dashboard", "📊 行程儀表板")}
              ${renderTabBtn("mobile", "📱 手機旅伴模式")}
              ${renderTabBtn("shopping", `🛍️ 購物清單${shoppingOpenCount ? ` (${shoppingOpenCount})` : ""}`)}
              ${renderTabBtn("vouchers", "🎫 票券與憑證")}
              ${renderTabBtn("members", ownerMode ? `👥 成員與權限 (${memberCount})` : `👥 成員 (${memberCount})`)}
              ${canSeeOwnerConsole ? renderTabBtn("owner", `🛡️ 主控校對後台${unverifiedCount > 0 ? ` (${unverifiedCount})` : ""}`) : ""}
            </div>
          </div>
        </header>

        <main class="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 py-5 sm:py-6 pb-safe-nav space-y-5">
          ${state.pendingLiveRateOffer ? `
            <div class="p-3.5 rounded-2xl bg-indigo/10 border border-indigo/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs animate-fade-up">
              <div class="text-indigo leading-relaxed">
                💱 <strong>最新匯率：</strong><span class="font-mono font-bold">1 ${state.pendingLiveRateOffer.from} ≈ ${formatRateDisplay(state.pendingLiveRateOffer.rate)} ${state.pendingLiveRateOffer.to}</span>（房間設定為 ${formatRateDisplay(rate)}）。
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button id="btn-apply-live-rate" class="px-3 py-1.5 rounded-xl bg-indigo text-white font-medium hover:bg-indigo/90 transition">
                  ${isOwner() ? "套用並同步全房" : "本機套用預覽"}
                </button>
                <button id="btn-dismiss-live-rate" class="px-2.5 py-1.5 rounded-xl border border-indigo/25 text-indigo hover:bg-indigo/10">略過</button>
              </div>
            </div>
          ` : ""}

          ${role === "editor" && myAllowedDays.length < maxDays ? `
            <div class="p-3.5 rounded-2xl ${myAllowedDays.length > 0 ? "bg-indigo/10 border-indigo/25 text-indigo" : "bg-akane/10 border-akane/30 text-akane-ink"} border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                ${myAllowedDays.length > 0
                  ? `📅 <strong>可編輯日期：</strong><strong>${escapeHtml(formatAllowedDaysSummary(myAllowedDays, r.startDate))}</strong>（其餘日期鎖定）`
                  : `🔒 <strong>編輯日期已全數鎖定：</strong>主控者目前尚未開放任何日期給共同編輯者修改，您仍可檢視全部行程與使用手機旅伴打卡。`
                }
              </div>
            </div>
          ` : ""}

          <div id="tab-content"></div>
        ${state.activeTab === "dashboard" ? '<div class="h-16 md:hidden" aria-hidden="true"></div>' : ""}
</main>

        <!-- Mobile Floating Action Button (Quick Add Itinerary on Dashboard) -->
        ${state.activeTab === "dashboard" && canAddToday ? `
          <button id="btn-mobile-fab-add" class="md:hidden fixed right-4 fab-bottom-safe z-20 px-4 py-3 rounded-full bg-indigo text-white text-xs font-bold shadow-float flex items-center gap-1.5 active:scale-95 transition">
            <span class="text-base leading-none">＋</span>
            <span>新增行程</span>
          </button>
        ` : ""}

        <!-- Mobile Fixed Bottom Navigation Bar (< 768px) -->
        <nav class="md:hidden fixed bottom-0 inset-x-0 z-30 bg-ivory/95 backdrop-blur-xs border-t border-sand pb-safe shadow-float" aria-label="主要功能導覽">
          <div class="grid ${canSeeOwnerConsole ? "grid-cols-6" : "grid-cols-5"} h-16">
            ${renderMobileBottomNavBtn("dashboard", "📊", "行程", 0)}
            ${renderMobileBottomNavBtn("mobile", "📱", "旅伴", 0)}
            ${renderMobileBottomNavBtn("shopping", "🛍️", "購物", shoppingOpenCount)}
            ${renderMobileBottomNavBtn("vouchers", "🎫", "票券", 0)}
            ${renderMobileBottomNavBtn("members", "👥", ownerMode ? "成員權限" : "成員", memberCount)}
            ${canSeeOwnerConsole ? renderMobileBottomNavBtn("owner", "🛡️", "後台", unverifiedCount) : ""}
          </div>
        </nav>
      `;

      document.getElementById("btn-back-lobby").onclick = leaveWorkspace;
      const shareInviteBtn = document.getElementById("btn-share-invite");
      if (shareInviteBtn) shareInviteBtn.onclick = () => shareRoomInvite("collab");
      document.getElementById("btn-copy-code").onclick = () => {
        const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${state.roomId}`;
        copyToClipboard(inviteUrl, `已複製邀請連結（代碼：${state.roomId}）`);
      };

      const moreBtn = document.getElementById("btn-mobile-more");
      if (moreBtn) {
        moreBtn.onclick = () => {
          state.mobileHeaderMenuOpen = !state.mobileHeaderMenuOpen;
          render();
        };
      }

      if (state.mobileHeaderMenuOpen) {
        document.getElementById("m-menu-pure-mobile").onclick = () => {
          state.mobileHeaderMenuOpen = false;
          openPureMobileShareModal();
        };
        document.getElementById("m-menu-settings").onclick = () => {
          state.mobileHeaderMenuOpen = false;
          openRoomSettingsModal();
        };
        document.getElementById("m-menu-pdf").onclick = () => {
          state.mobileHeaderMenuOpen = false;
          exportItineraryToPdf(r);
        };
        document.getElementById("m-menu-logout").onclick = () => {
          state.mobileHeaderMenuOpen = false;
          handleSignOut();
        };
        const mDemoSel = document.getElementById("mobile-demo-role-select");
        if (mDemoSel) {
          mDemoSel.onchange = (e) => {
            state.demoSimulatedRole = e.target.value;
            state.mobileHeaderMenuOpen = false;
            showToast(`已切換單機體驗角色為：${ROLE_META[state.demoSimulatedRole].label}`, "info");
            render();
          };
        }
      }

      const pmBtn = document.getElementById("btn-open-pure-mobile");
      if (pmBtn) pmBtn.onclick = openPureMobileShareModal;

      const settingsBtn = document.getElementById("btn-open-settings");
      if (settingsBtn) settingsBtn.onclick = openRoomSettingsModal;

      const wsLogoutBtn = document.getElementById("btn-ws-logout");
      if (wsLogoutBtn) wsLogoutBtn.onclick = handleSignOut;

      const aiBtn = document.getElementById("btn-open-ai");
      if (aiBtn) aiBtn.onclick = openAiImportModal;

      const fabAdd = document.getElementById("btn-mobile-fab-add");
      if (fabAdd) fabAdd.onclick = () => openItemModal(null);

      const demoSel = document.getElementById("demo-role-select");
      if (demoSel) {
        demoSel.onchange = (e) => {
          state.demoSimulatedRole = e.target.value;
          showToast(`已切換單機體驗角色為：${ROLE_META[state.demoSimulatedRole].label}`, "info");
          render();
        };
      }

      const applyRateBtn = document.getElementById("btn-apply-live-rate");
      if (applyRateBtn) {
        applyRateBtn.onclick = async () => {
          const offer = state.pendingLiveRateOffer;
          state.pendingLiveRateOffer = null;
          if (!offer) return;
          if (isOwner()) {
            const ok = await safeUpdateRoom({
              exchangeRate: offer.rate,
              rateSource: `即時線上匯率 (${offer.source})`,
              rateUpdatedAt: offer.updatedAt
            }, `已套用最新匯率：1 ${offer.from} ≈ ${formatRateDisplay(offer.rate)} ${offer.to}`);
            if (ok && state.convCurrency === offer.from) {
              state.convRate = offer.rate;
              state.convRateSource = "即時線上";
              render();
            }
          } else {
            state.room = { ...state.room, exchangeRate: offer.rate, rateSource: `本機預覽 (${offer.source})` };
            showToast(`已於本機套用最新匯率預覽：1 ${offer.from} ≈ ${formatRateDisplay(offer.rate)} ${offer.to}`, "success");
            render();
          }
        };
      }
      const dismissRateBtn = document.getElementById("btn-dismiss-live-rate");
      if (dismissRateBtn) {
        dismissRateBtn.onclick = () => { state.pendingLiveRateOffer = null; render(); };
      }

      document.querySelectorAll("[data-tab]").forEach(btn => {
        btn.onclick = () => {
          state.activeTab = btn.dataset.tab;
          state.mobileHeaderMenuOpen = false;
          render();
        };
      });

      const container = document.getElementById("tab-content");
      // 儀表板的各區塊（KPI、行前檢查、衝突提醒、主版面）是 #tab-content 的直接子元素，需要自己給垂直間距，
      // 否則區塊會上下貼在一起、看起來像互相重疊。其他分頁的根容器自行處理間距，不受影響。
      container.className = state.activeTab === "dashboard" ? "space-y-4 sm:space-y-5" : "";
      renderTabSafely(container, () => {
        if (state.activeTab === "dashboard") renderDashboardTab(container);
        else if (state.activeTab === "mobile") renderMobileCompanionTab(container, false);
        else if (state.activeTab === "shopping") renderShoppingTab(container);
        else if (state.activeTab === "vouchers") renderVouchersTab(container);
        else if (state.activeTab === "members") renderMembersTab(container);
        else if (state.activeTab === "owner" && canSeeOwnerConsole) renderOwnerConsoleTab(container);
        else {
          // 無權限（或未知分頁）時強制落回儀表板
          state.activeTab = "dashboard";
          container.className = "space-y-4 sm:space-y-5";
          renderDashboardTab(container);
        }
      });
    }

    // 分頁渲染的錯誤邊界：某個分頁因資料異常丟出例外時，只在該區顯示提示卡，不讓整頁變空白
    function renderTabSafely(container, renderFn) {
      try {
        renderFn();
      } catch (err) {
        console.error("分頁渲染失敗：", err);
        container.className = "";
        container.innerHTML = `
          <div class="bg-ivory border border-akane/30 rounded-2xl p-6 text-center space-y-3">
            <div class="text-2xl" aria-hidden="true">⚠️</div>
            <div class="font-bold text-sumi">這個分頁暫時無法顯示</div>
            <div class="text-xs text-stone break-words">${escapeHtml(err && err.message ? err.message : String(err))}</div>
            <button type="button" id="btn-tab-reload" class="px-4 py-2 rounded-xl bg-akane text-white text-xs font-medium">重新載入</button>
          </div>`;
        const btn = document.getElementById("btn-tab-reload");
        if (btn) btn.onclick = () => window.location.reload();
      }
    }

    function renderTabBtn(tabId, label) {
      const active = state.activeTab === tabId;
      return `
        <button data-tab="${tabId}" role="tab" aria-selected="${active}" class="px-4 py-3 text-xs sm:text-sm font-medium border-b-2 whitespace-nowrap transition cursor-pointer ${active ? "border-akane text-akane-ink font-bold" : "border-transparent text-stone hover:text-sumi"}">
          ${escapeHtml(label)}
        </button>
      `;
    }

    function renderMobileBottomNavBtn(tabId, icon, label, badgeCount = 0) {
      const active = state.activeTab === tabId;
      return `
        <button data-tab="${tabId}" role="tab" aria-selected="${active}" class="relative flex flex-col items-center justify-center gap-0.5 text-xs font-medium transition active:bg-paper/60 ${active ? "text-akane-ink font-bold" : "text-stone"}">
          <span class="text-base leading-none">${icon}</span>
          <span>${escapeHtml(label)}</span>
          ${badgeCount > 0 ? `<span class="absolute top-1.5 right-[22%] min-w-[16px] h-4 px-1 rounded-full ${tabId === "owner" ? "bg-akane text-white" : "bg-paper text-sumi border border-sand"} text-[11px] font-mono font-bold flex items-center justify-center">${badgeCount}</span>` : ""}
        </button>
      `;
    }

    // =========================================================================
    // TAB 1: DASHBOARD (Mobile -> Tablet 2-Col KPI -> Desktop 12-Col Studio)
    // =========================================================================
    const tripWeatherCache = new Map();
    const tripWeatherGeocodeCache = new Map();
    const tripWeatherRequests = new Map();
    function tripWeatherIsoDate(startDate, dayNum) {
      const match = String(startDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return "";
      const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + Number(dayNum) - 1);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    }
    function tripWeatherCondition(code) {
      if (code === 0) return "晴";
      if (code === 1) return "大致晴朗";
      if (code === 2) return "多雲";
      if (code === 3) return "陰";
      if (code === 45 || code === 48) return "有霧";
      if (code >= 51 && code <= 67) return "降雨";
      if (code >= 71 && code <= 77) return "降雪";
      if (code >= 80 && code <= 82) return "陣雨";
      if (code === 85 || code === 86) return "陣雪";
      if (code >= 95) return "雷雨";
      return "天氣";
    }
    function tripWeatherCoordinatesFromPlace(place) {
      const raw = String(place || "").trim();
      if (!raw) return null;
      let text = raw;
      try { text = decodeURIComponent(raw.replace(/\+/g, "%20")); } catch (_) {}
      const patterns = [
        /@(-?\d{1,3}(?:\.\d+)?),\s*(-?\d{1,3}(?:\.\d+)?)/,
        /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
        /(?:[?&](?:q|query|destination)=|^)(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)(?:&|$)/i,
        /^(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/
      ];
      for (const pattern of patterns) {
        const match = text.match(pattern);
        if (!match) continue;
        const latitude = Number(match[1]);
        const longitude = Number(match[2]);
        if (Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
          return { latitude, longitude, name: "Google 地圖座標" };
        }
      }
      return null;
    }
    function tripWeatherPlaceCandidates(place) {
      const raw = String(place || "").trim();
      const terminalClean = raw
        .replace(/第\s*[0-9一二三四五六七八九十]+\s*航廈/g, " ")
        .replace(/(?:Terminal|航廈|航站樓)\s*[0-9A-Z一二三四五六七八九十]*/gi, " ")
        .replace(/\bT[0-9]\b/gi, " ")
        .replace(/\s+/g, " ").trim();
      const routeParts = terminalClean.split(/\s*(?:→|->|至|／|\/|、|；|;|,|，)\s*/).filter(Boolean).reverse();
      const parenthetical = routeParts.flatMap(part => [...part.matchAll(/[（(]([^）)]+)[）)]/g)].map(match => match[1].trim()));
      const baseWithoutParenthetical = terminalClean.replace(/[（(][^）)]*[）)]/g, " ").replace(/\s+/g, " ").trim();
      const aliases = [
        [/(?:台北|臺北)/, "Taipei City, Taiwan"],
        [/(?:桃園|臺灣桃園)/, "Taoyuan City, Taiwan"],
        [/(?:新北)/, "New Taipei City, Taiwan"],
        [/(?:台中|臺中)/, "Taichung City, Taiwan"],
        [/(?:台南|臺南)/, "Tainan City, Taiwan"],
        [/(?:高雄)/, "Kaohsiung City, Taiwan"],
        [/(?:香港)/, "Hong Kong"],
        [/(?:美麗海|美ら海|海洋博公園|沖繩美麗海水族館|沖縄美ら海水族館)/i, "Motobu, Okinawa, Japan"],
        [/(?:萬座毛|万座毛|恩納村|Onna)/i, "Onna, Okinawa, Japan"],
        [/(?:古宇利|今歸仁|今帰仁|Nakijin)/i, "Nakijin, Okinawa, Japan"],
        [/(?:北谷|美國村|美國海軍村|Chatan)/i, "Chatan, Okinawa, Japan"],
        [/(?:知念岬|新原沙灘|新原ビーチ|南城市|Nanjo)/i, "Nanjo, Okinawa, Japan"],
        [/(?:瀨長島|瀬長島|豐見城|豊見城|Tomigusuku)/i, "Tomigusuku, Okinawa, Japan"],
        [/(?:糸滿|糸満|Itoman)/i, "Itoman, Okinawa, Japan"],
        [/(?:那霸|那覇|縣廳前|県庁前|久茂地|Naha)/i, "Naha, Okinawa, Japan"],
        [/(?:沖繩|沖縄|Okinawa)/i, "Naha, Okinawa, Japan"],
        [/(?:東京)/, "Tokyo, Japan"],
        [/(?:首爾)/, "Seoul, South Korea"],
        [/(?:曼谷)/, "Bangkok, Thailand"],
        [/(?:成田|Narita)/i, "Narita, Chiba, Japan"],
        [/(?:浦安|舞濱|舞浜|千葉|迪士尼海洋|迪士尼樂園|Tokyo Disney)/i, "Urayasu, Chiba, Japan"],
        [/(?:東京|新宿|淺草|浅草|澀谷|渋谷|押上|台東|臺東|墨田|歌舞伎|日暮里|Tokyo|Shinjuku|Asakusa|Shibuya|Oshiage)/i, "Tokyo, Japan"],
        [/(?:大阪|Osaka)/i, "Osaka, Japan"],
        [/(?:京都|Kyoto)/i, "Kyoto, Japan"],
        [/(?:福岡|Fukuoka)/i, "Fukuoka, Japan"],
        [/(?:名古屋|Nagoya)/i, "Nagoya, Japan"],
        [/(?:札幌|Sapporo)/i, "Sapporo, Japan"],
        [/(?:釜山|Busan)/i, "Busan, South Korea"],
        [/(?:濟州|濟州島|Jeju)/i, "Jeju City, South Korea"],
        [/(?:新加坡|Singapore)/i, "Singapore"],
        [/(?:巴黎|Paris)/i, "Paris, France"],
        [/(?:倫敦|London)/i, "London, United Kingdom"],
        [/(?:紐約|New York)/i, "New York City, United States"]
      ];
      const candidates = [
        raw,
        ...routeParts.flatMap(part => [
          ...[...part.matchAll(/[（(]([^）)]+)[）)]/g)].map(match => match[1].trim()),
          part.replace(/[（(][^）)]*[）)]/g, " ").replace(/\s+/g, " ").trim(),
          part
        ]),
        ...parenthetical,
        baseWithoutParenthetical
      ];
      for (const candidate of [...candidates]) {
        const alias = aliases.find(([pattern]) => pattern.test(candidate));
        if (alias) candidates.push(alias[1]);
      }
      // Open-Meteo 的地名庫以城市與行政區為主；地址、航廈、店名和路線文字先轉成可定位的城市。
      const destination = routeParts[0] || raw;
      const knownPlace = aliases.find(([pattern]) => pattern.test(destination)) || aliases.find(([pattern]) => pattern.test(raw));
      if (knownPlace) candidates.unshift(knownPlace[1]);
      const compact = terminalClean
        .replace(/\b(?:第\s*)?\d+(?:[-–]\d+)*(?:\s*樓|F|號|番地|丁目|階)?\b/gi, " ")
        .replace(/(?:機場|國際機場|航廈|航站|車站|乘船處|本店|百貨|飯店|酒店|旅館|展望台|水上巴士|地鐵站|火車站)/g, " ")
        .replace(/[，,、/|｜:：]+/g, " ").replace(/\s+/g, " ").trim();
      if (compact) candidates.push(compact);
      return [...new Set(candidates.map(candidate => String(candidate).trim()).filter(Boolean))];
    }
    async function loadTripWeatherForItems(room, items) {
      const roomId = state.roomId;
      const dateEls = [...document.querySelectorAll("[data-weather-item]")];
      const itemsById = new Map((items || []).map(item => [String(item.id), item]));
      dateEls.forEach(el => { el.textContent = "載入天氣…"; });
      const getGeo = async place => {
        const mapPosition = tripWeatherCoordinatesFromPlace(place);
        if (mapPosition) return mapPosition;
        let lastError = null;
        for (const candidate of tripWeatherPlaceCandidates(place)) {
          for (const language of ["zh", "en"]) {
            const key = `${language}:${candidate.toLocaleLowerCase()}`;
            if (tripWeatherGeocodeCache.has(key)) {
              const cached = tripWeatherGeocodeCache.get(key);
              if (cached) return cached;
              continue;
            }
            const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
            url.search = new URLSearchParams({ name: candidate, count: "5", language, format: "json" });
            try {
              const response = await fetch(url);
              if (!response.ok) throw new Error(`地點查詢服務回應 ${response.status}`);
              const results = (await response.json()).results || [];
              const result = results.find(location => location.feature_code === "PPLC") || results[0] || null;
              tripWeatherGeocodeCache.set(key, result);
              if (result) return result;
            } catch (error) {
              lastError = error;
              // HTTP/網路問題不因候選名稱不同而改善，交給外層顯示可理解的錯誤提示。
              throw error;
            }
          }
        }
        if (lastError) throw lastError;
        return null;
      };
      const getForecast = async geo => {
        const key = `${Number(geo.latitude).toFixed(3)},${Number(geo.longitude).toFixed(3)}`;
        const cached = tripWeatherCache.get(key);
        if (cached && Date.now() - cached.savedAt < 30 * 60 * 1000) return cached.data;
        let request = tripWeatherRequests.get(key);
        if (!request) {
          const url = new URL("https://api.open-meteo.com/v1/forecast");
          url.search = new URLSearchParams({
            latitude: String(geo.latitude), longitude: String(geo.longitude),
            daily: "weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max",
            forecast_days: "16", timezone: "auto"
          });
          request = fetch(url).then(async response => {
            if (!response.ok) throw new Error("天氣預報暫時無法取得");
            return response.json();
          });
          tripWeatherRequests.set(key, request);
        }
        try {
          const data = await request;
          tripWeatherCache.set(key, { data, savedAt: Date.now() });
          return data;
        } finally {
          if (tripWeatherRequests.get(key) === request) tripWeatherRequests.delete(key);
        }
      };
      let cursor = 0;
      const workers = Array.from({ length: Math.min(3, dateEls.length) }, async () => {
        while (cursor < dateEls.length) {
          const el = dateEls[cursor++];
          const item = itemsById.get(el.dataset.weatherItem);
          if (!item?.location) { el.textContent = "無地點"; continue; }
          try {
            const geo = await getGeo(`${String(item.location)} ${String(item.title || "")}`);
            if (!geo) throw new Error("找不到此地點");
            const forecast = await getForecast(geo);
            if (state.roomId !== roomId || !el.isConnected || el.dataset.weatherItem !== String(item.id)) continue;
            const date = tripWeatherIsoDate(room.startDate, item.day);
            const i = (forecast.daily?.time || []).indexOf(date);
            if (i < 0) {
              const lastDate = forecast.daily?.time?.at(-1) || "";
              const isPast = date && date < (forecast.daily?.time?.[0] || "");
              el.textContent = isPast ? "日期已過" : "預報尚未開放";
              el.title = isPast
                ? `此行程日期 ${date} 已過，點擊可查看氣象資訊`
                : `目前僅能查到未來約 16 天的預報${lastDate ? `（至 ${lastDate}）` : ""}；此行程日期 ${date} 尚無預報，點擊可查看氣象資訊`;
              continue;
            }
            const daily = forecast.daily;
            const low = daily.temperature_2m_min?.[i];
            const high = daily.temperature_2m_max?.[i];
            const rain = daily.precipitation_probability_max?.[i];
            const tempText = Number.isFinite(Number(low)) && Number.isFinite(Number(high)) ? `${Math.round(low)}–${Math.round(high)}°C` : "—°C";
            const rainText = Number.isFinite(Number(rain)) ? `${Math.round(rain)}%` : "—%";
            const condition = tripWeatherCondition(Number(daily.weather_code?.[i]));
            el.textContent = `${condition} · ${tempText} · ${rainText}`;
            el.title = `${item.location} · ${date} · ${tempText} · 降雨機率 ${rainText}；點擊查看天氣`;
            el.setAttribute("aria-label", `${item.location} ${date} 天氣：${condition}，${tempText}，降雨機率 ${rainText}；點擊查看天氣`);
          } catch (error) {
            if (state.roomId !== roomId || !el.isConnected) continue;
            el.textContent = error.message === "找不到此地點" ? "請補城市" : "天氣暫不可用";
            el.title = `${error.message || "天氣暫時無法載入"}；點擊仍可查看 Google 天氣搜尋結果`;
          }
        }
      });
      await Promise.all(workers);
    }
    let dayFilterScrollLeft = 0;
    let dayFilterScrollRoomId = null;
    function renderDashboardTab(container) {
      const r = state.room;
      if (dayFilterScrollRoomId !== state.roomId) {
        dayFilterScrollRoomId = state.roomId;
        dayFilterScrollLeft = 0;
      }
      const role = getMyRole();
      const items = (r.items || []).slice();
      const maxDays = Number(r.daysCount || 5);
      const cur = getRoomCurrency(r);
      const base = getRoomBaseCurrency(r);
      const rate = getRoomRate(r);
      const budgetBase = (Number.isFinite(Number(r.budgetBase ?? r.budgetTwd ?? 45000)) ? Number(r.budgetBase ?? r.budgetTwd ?? 45000) : 45000);
      const memberCount = Math.max(1, Object.keys(r.members || {}).length);
      const activeSplit = state.splitCount || memberCount;

      const totalBase = Math.round(items.reduce((s, it) => s + convertAmountToBase(getItemCost(it), getItemCurrency(it, r), r), 0));
      const totalRoomCur = Math.round(items.reduce((s, it) => s + convertAmountToRoomCurrency(getItemCost(it), getItemCurrency(it, r), r), 0));
      const breakdownMap = getCurrencyBreakdown(items, r);
      const breakdownEntries = Object.entries(breakdownMap);

      const budgetPct = Math.round((totalBase / Math.max(1, budgetBase)) * 100);
      const budgetLv = budgetLevel(totalBase, budgetBase);
      const budgetStyle = BUDGET_LEVEL_STYLE[budgetLv];
      const confirmedCount = items.filter(i => i.status === "confirmed").length;
      const pendingCount = items.filter(i => i.status === "pending").length;
      const conflicts = detectTimeConflicts(items);

      const filtered = items
        .filter(it => state.selectedDay === 0 || Number(it.day) === state.selectedDay)
        .filter(it => state.filterCategory === "all" || normalizeRoomCategory(it.category) === state.filterCategory)
        .filter(it => state.filterStatus === "all" || it.status === state.filterStatus)
        .filter(it => {
          if (!state.searchQuery.trim()) return true;
          const q = state.searchQuery.trim().toLowerCase();
          return (it.title || "").toLowerCase().includes(q)
            || (it.location || "").toLowerCase().includes(q)
            || (it.bookingRef || "").toLowerCase().includes(q)
            || (it.notes || "").toLowerCase().includes(q);
        })
        .sort((a, b) => (a.day - b.day) || ((timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0)));

      const catTotalsBase = {};
      Object.keys(getRoomCategoryMeta()).forEach(k => catTotalsBase[k] = 0);
      items.forEach(it => {
        const c = normalizeRoomCategory(it.category);
        catTotalsBase[c] = (catTotalsBase[c] || 0) + convertAmountToBase(getItemCost(it), getItemCurrency(it, r), r);
      });

      const canAddToday = canEditItems() && (state.selectedDay === 0 ? canEditAnyDay() : canEditDay(state.selectedDay));

      container.innerHTML = `
        <!-- KPI Cards: 1 col mobile, 2 col tablet (with 3rd spanning), 3 col desktop -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
          <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial">
            <div class="flex items-center justify-between gap-2 text-xs text-stone">
              <span class="truncate">總預算與多幣別累計 (${base})</span>
              <span class="font-mono shrink-0 ${budgetStyle.text} ${budgetLv === "ok" ? "" : "font-bold"}">${budgetStyle.hint ? `${budgetStyle.hint} ` : ""}${budgetPct}%</span>
            </div>
            <div class="mt-2 font-mono text-xl sm:text-2xl font-bold text-sumi" data-count="${totalBase}" data-count-cur="${base}" data-count-key="dash-total">${formatMoney(totalBase, base)}</div>
            <div class="text-xs text-stone mt-0.5 font-mono">
              預算 ${formatMoney(budgetBase, base)}${cur !== base ? ` · 折合 ${formatMoney(totalRoomCur, cur)}` : ""}
            </div>
            ${breakdownEntries.length > 0 ? `
              <div class="mt-2.5 flex flex-wrap gap-1.5">
                ${breakdownEntries.map(([code, sumAmt]) => `
                  <span class="text-xs font-mono px-2 py-0.5 rounded-md bg-paper border border-sand text-sumi font-medium">
                    ${formatMoney(sumAmt, code)}
                  </span>
                `).join("")}
              </div>
            ` : ""}
            <div class="mt-3 w-full h-2 rounded-full bg-paper overflow-hidden" role="progressbar" aria-label="預算使用率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, budgetPct)}" aria-valuetext="已使用 ${budgetPct}%${budgetStyle.hint ? `，${budgetStyle.hint}` : ""}">
              <div class="h-full ${budgetStyle.bar} transition-all" style="width:${Math.min(100, budgetPct)}%"></div>
            </div>
          </div>

          <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial">
            <div class="flex items-center justify-between text-xs text-stone">
              <span>已排定行程項目</span>
              <span class="font-mono text-indigo">${items.length} 項</span>
            </div>
            <div class="mt-2 flex items-baseline gap-3">
              <span class="font-mono text-xl sm:text-2xl font-bold text-matcha">${confirmedCount}</span>
              <span class="text-xs text-stone">項已確認</span>
              <span class="font-mono text-lg font-bold text-amber-ink">${pendingCount}</span>
              <span class="text-xs text-stone">項待預約</span>
            </div>
            <div class="mt-3 text-xs text-stone">
              旅遊天數共 <strong class="text-sumi">${maxDays} 天</strong>（${escapeHtml(getTripDateRangeText(r.startDate, maxDays))}）
            </div>
          </div>

          <div class="md:col-span-2 lg:col-span-1 bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial flex flex-col justify-between">
            <div>
              <div class="flex items-center justify-between gap-2 text-xs text-stone">
                <span>當地匯率</span>
                <button id="btn-kpi-refresh-rate" class="text-indigo hover:underline font-medium shrink-0">🔄 更新匯率</button>
              </div>
              <div class="mt-2 font-mono text-base sm:text-lg font-bold text-sumi">
                ${cur === base ? `${cur} 本位幣計價 (1:1)` : `1 ${cur} ≈ ${formatRateDisplay(rate)} ${base}`}
              </div>
              <div class="text-xs text-stone mt-0.5 truncate">${escapeHtml(r.rateSource || "參考匯率")}</div>
            </div>
            <div class="mt-3 flex justify-end text-xs">
              <button id="btn-export-pdf" class="px-2.5 py-1.5 rounded-lg bg-indigo/10 hover:bg-indigo/15 text-indigo font-medium transition whitespace-nowrap">📄 匯出 PDF 手帳</button>
            </div>
          </div>
        </div>

        ${renderPriorityTasks(items, conflicts)}
        ${renderTripChecksPanel(buildTripChecks(r, items, conflicts, totalBase, budgetBase))}

        <!-- Time Conflict Banner -->
        ${conflicts.length > 0 ? `
          <details id="time-conflict-banner" class="p-4 rounded-2xl bg-akane/10 border border-akane/35">
            <summary class="cursor-pointer text-xs font-bold text-akane-ink">⚠️ 時段重疊 · ${conflicts.length} 組，展開查看行程與建議</summary>
            <div class="mt-3 space-y-2.5">
            ${conflicts.map((c, idx) => `
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-ivory/80 p-3 rounded-xl border border-akane/20 text-xs">
                <div class="break-words">
                  <span class="font-mono font-bold text-akane-ink">Day ${c.day}</span>：
                  「<strong>${escapeHtml(c.a.title)}</strong>」(${escapeHtml(c.a.startTime)}–${escapeHtml(c.a.endTime)}) 與
                  「<strong>${escapeHtml(c.b.title)}</strong>」(${escapeHtml(c.b.startTime)}–${escapeHtml(c.b.endTime)}) 時段重疊
                </div>
                ${canEditDay(c.day) ? `
                  <div class="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
                    ${getConflictResolution(c) ? `<span class="text-stone">建議 ${getConflictResolution(c).start}–${getConflictResolution(c).end}${getConflictResolution(c).buffer ? `（含 ${getConflictResolution(c).buffer} 分移動緩衝）` : ""}</span>` : ""}
                    <button data-resolve-idx="${idx}" class="btn-resolve-conflict px-3 py-2 rounded-lg bg-akane text-white font-medium hover:bg-akane/90 transition">
                      ⚡ 預覽並順延
                    </button>
                  </div>
                ` : `<span class="text-stone shrink-0">🔒 該日已鎖定</span>`}
              </div>
            `).join("")}
            </div>
          </details>
        ` : ""}

        <!-- Main Studio Split: 12-Col on Desktop (8 Timeline + 4 Sticky Budget Sidebar), Stacked on Mobile/Tablet -->
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
          <div class="lg:col-span-8 space-y-4 min-w-0">
            <!-- Day Filter Pills: one row with desktop arrows and touch scrolling on phones -->
            <div class="flex items-center gap-2 min-w-0 -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
              <button data-day="0" class="day-pill px-3.5 py-2 rounded-xl text-xs font-medium border transition whitespace-nowrap shrink-0 ${state.selectedDay === 0 ? "bg-sumi text-washi border-sumi font-bold" : "bg-ivory text-sumi border-sand hover:bg-paper"}">
                全部天數 (${items.length})
              </button>
              <button type="button" id="day-filter-prev" aria-label="向左移動日期" title="向左移動日期" class="hidden lg:inline-flex shrink-0 w-8 h-8 items-center justify-center rounded-full border border-sand bg-ivory text-stone hover:bg-paper disabled:opacity-35 disabled:cursor-default transition">‹</button>
              <div id="day-filter-scroll" class="flex flex-1 min-w-0 items-center gap-2 overflow-x-auto no-scrollbar scroll-smooth py-1">
                ${Array.from({ length: maxDays }, (_, i) => i + 1).map(d => {
                  const di = getDayDateInfo(r.startDate, d);
                  const cnt = items.filter(it => Number(it.day) === d).length;
                  const lockedForMe = role === "editor" && !canEditDay(d);
                  return `
                    <button data-day="${d}" class="day-pill shrink-0 min-w-[7.5rem] px-3 py-2 rounded-xl text-xs border transition whitespace-nowrap flex flex-col items-center justify-center gap-1 ${state.selectedDay === d ? "bg-indigo text-white border-indigo font-bold" : "bg-ivory text-sumi border-sand hover:bg-paper"}">
                      <span class="flex items-center gap-1.5">Day ${d}<span class="font-mono text-[11px] ${state.selectedDay === d ? "opacity-80" : "text-stone"}">(${cnt})</span>${lockedForMe ? `<span title="此日期已鎖定編輯" aria-label="此日期已鎖定編輯">🔒</span>` : ""}</span>
                      <span class="text-[11px] ${state.selectedDay === d ? "opacity-90" : "text-stone"}">${di.short}</span>
                    </button>
                  `;
                }).join("")}
              </div>
              <button type="button" id="day-filter-next" aria-label="向右移動日期" title="向右移動日期" class="hidden lg:inline-flex shrink-0 w-8 h-8 items-center justify-center rounded-full border border-sand bg-ivory text-stone hover:bg-paper disabled:opacity-35 disabled:cursor-default transition">›</button>
            </div>
            <!-- Search, Category/Status Filters & Desktop/Tablet Add CTA -->
            <div class="bg-ivory border border-sand rounded-2xl p-3 sm:p-3.5 flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5 sm:gap-3">
              <div class="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 flex-1 min-w-0">
                <input id="dash-search" value="${escapeHtml(state.searchQuery)}" placeholder="🔍 搜尋景點、代號、地點…" class="w-full sm:w-52 px-3 py-2 rounded-xl border border-sand bg-washi/70 text-xs focus:outline-none focus:border-indigo" />
                <div class="grid grid-cols-2 sm:flex gap-2">
                  <select id="dash-cat" class="w-full sm:w-auto px-3 py-2 rounded-xl border border-sand bg-washi/70 text-xs">
                    <option value="all" ${state.filterCategory === "all" ? "selected" : ""}>全部分類</option>
                    ${Object.entries(getRoomCategoryMeta()).map(([k, v]) => `<option value="${k}" ${state.filterCategory === k ? "selected" : ""}>${v.icon} ${escapeHtml(v.label)}</option>`).join("")}
                  </select>
                  <select id="dash-status" class="w-full sm:w-auto px-3 py-2 rounded-xl border border-sand bg-washi/70 text-xs">
                    <option value="all" ${state.filterStatus === "all" ? "selected" : ""}>全部狀態</option>
                    ${STATUS_ORDER.map(s => `<option value="${s}" ${state.filterStatus === s ? "selected" : ""}>${STATUS_META[s].label}</option>`).join("")}
                  </select>
                </div>
              </div>
              ${canEditItems() ? `
                <button id="btn-add-item" ${canAddToday ? "" : "disabled"} class="hidden md:inline-flex px-4 py-2.5 rounded-xl bg-indigo hover:bg-indigo/90 text-white text-xs font-medium transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap">
                  ${canAddToday ? "＋ 新增行程" : "🔒 本日已鎖定新增"}
                </button>
              ` : ""}
            </div>

            <!-- Itinerary Cards List -->
            ${filtered.length === 0 ? `
              <div class="bg-ivory border border-dashed border-sand rounded-2xl p-8 sm:p-10 text-center space-y-2">
                <div class="text-2xl">📭</div>
                <div class="font-serif font-bold text-base">沒有符合篩選條件的行程</div>
                <p class="text-xs text-stone">切換上方天數或清除搜尋條件，或點擊「新增行程」開始建立。</p>
              </div>
            ` : `
              <div class="space-y-3">
                ${filtered.map((it, idx) => {
                  const cat = getRoomCategoryMeta()[normalizeRoomCategory(it.category)] || CATEGORY_META.spot;
                  const st = STATUS_META[it.status] || STATUS_META.onsite;
                  const di = getDayDateInfo(r.startDate, it.day);
                  const cost = getItemCost(it);
                  const itemCur = getItemCurrency(it, r);
                  const inBase = Math.round(convertAmountToBase(cost, itemCur, r));
                  const editable = canEditDay(it.day);
                  const isConflict = conflicts.some(c => c.a.id === it.id || c.b.id === it.id);
                  return `
                    <div class="bg-ivory border ${isConflict ? "border-akane/50" : "border-sand"} rounded-2xl p-4 shadow-editorial hover:border-indigo/35 transition animate-fade-up" style="animation-delay:${Math.min(idx * 0.03, 0.25)}s">
                      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div class="space-y-1.5 min-w-0 flex-1">
                          <div class="flex flex-wrap items-center gap-1.5 sm:gap-2 text-xs">
                            <span class="font-mono font-bold text-indigo bg-indigo/10 px-2 py-0.5 rounded">Day ${it.day} · ${di.short}</span>
                            <span class="font-mono font-medium text-sumi">${escapeHtml(it.startTime)} – ${escapeHtml(it.endTime)}</span>
                            <span class="px-2 py-0.5 rounded border text-xs ${cat.badge}">${cat.icon} ${cat.label}</span>
                            <button data-cycle-status="${escapeHtml(it.id)}" class="btn-cycle-status px-2 py-0.5 rounded border text-xs ${st.badge} ${editable ? "hover:opacity-80 cursor-pointer" : "cursor-default"}" title="${editable ? "點擊切換預約狀態" : "唯讀"}">
                              ${st.label}
                            </button>
                            ${it.bookingRef ? `
                              <button data-copy-ref="${escapeHtml(it.bookingRef)}" class="btn-copy-ref font-mono text-xs px-2 py-0.5 rounded bg-paper hover:bg-sand/70 border border-sand text-sumi font-medium" title="點擊複製代號">
                                #${escapeHtml(it.bookingRef)}
                              </button>
                            ` : ""}
                            ${!editable && role === "editor" ? `<span class="text-xs text-stone">🔒 唯讀</span>` : ""}
                          </div>

                          <h4 class="font-serif text-base font-bold text-sumi leading-snug break-words">${escapeHtml(it.title)}</h4>

                          ${it.location ? `<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-stone break-words"><span class="flex items-center gap-1"><span>📍</span><span>${escapeHtml(it.location)}</span></span><a data-weather-item="${escapeHtml(it.id)}" data-weather-location="${escapeHtml(it.location)}" href="https://www.google.com/search?q=${encodeURIComponent(`${it.location} ${it.title || ""} 天氣`)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 font-medium text-sky-800 hover:bg-sky-100 transition" title="點擊查看 ${escapeHtml(it.location)} 的天氣" aria-label="查看 ${escapeHtml(it.location)} 天氣">查詢中</a></div>` : ""}
                          ${it.notes ? `<div class="text-xs text-stone/90 bg-washi/80 px-3 py-1.5 rounded-lg border border-sand/60 leading-relaxed break-words">${escapeHtml(it.notes)}</div>` : ""}
                        </div>

                        <div class="flex sm:flex-col items-center sm:items-end justify-between sm:justify-center gap-2 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-sand/60 shrink-0">
                          ${cost > 0 ? `
                            <div class="text-left sm:text-right">
                              <div class="font-mono text-sm font-bold text-sumi">${formatMoney(cost, itemCur)}</div>
                              ${itemCur !== base ? `<div class="font-mono text-xs text-stone">≈ ${formatMoney(inBase, base)}</div>` : ""}
                            </div>
                          ` : `<div></div>`}
                          <div class="flex items-center gap-1.5">
                            ${it.location ? `
                              <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.location)}" target="_blank" rel="noopener" class="px-2.5 py-1.5 rounded-lg border border-sand bg-washi hover:bg-paper text-xs text-stone hover:text-sumi transition" title="開啟 Google 地圖">
                                🗺️
                              </a>
                            ` : ""}
                            ${editable ? `
                              <button data-duplicate-item="${escapeHtml(it.id)}" class="btn-duplicate-item px-2.5 py-1.5 rounded-lg border border-indigo/25 bg-indigo/5 hover:bg-indigo/10 text-xs font-medium text-indigo transition">複製</button>
                              <button data-edit-item="${escapeHtml(it.id)}" class="btn-edit-item px-3 py-1.5 rounded-lg border border-sand bg-washi hover:bg-paper text-xs font-medium text-sumi transition">編輯</button>
                            ` : ""}
                          </div>
                        </div>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            `}
          </div>

          <!-- Right Sidebar: Category Breakdown, Split-bill Calculator & Tools (Sticky on Desktop) -->
          <aside class="lg:col-span-4 lg:sticky lg:top-28 space-y-4">
            <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-4">
              <div class="flex items-center justify-between">
                <h3 class="font-serif text-base font-bold">分類花費結構（折合 ${base}）</h3>
                <span class="font-mono text-xs text-stone" data-count="${totalBase}" data-count-cur="${base}" data-count-key="bud-total">${formatMoney(totalBase, base)}</span>
              </div>
              <div class="space-y-3">
                ${Object.entries(getRoomCategoryMeta()).map(([k, meta]) => {
                  const val = Math.round(catTotalsBase[k] || 0);
                  const pct = totalBase ? Math.round((val / totalBase) * 100) : 0;
                  return `
                    <div class="space-y-1">
                      <div class="flex justify-between text-xs">
                        <span>${meta.icon} ${meta.label}</span>
                        <span class="font-mono text-stone">${formatMoney(val, base)} (${pct}%)</span>
                      </div>
                      <div class="w-full h-1.5 rounded-full bg-paper overflow-hidden">
                        <div class="h-full ${meta.bar}" style="width:${pct}%"></div>
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>

              <!-- Split-Bill Calculator -->
              <div class="pt-3 border-t border-sand space-y-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold text-sumi">🧮 旅伴人均分攤試算</span>
                  <div class="flex items-center gap-1">
                    <button id="btn-split-dec" class="w-7 h-7 rounded-lg bg-paper hover:bg-sand/70 font-mono font-bold">-</button>
                    <span class="font-mono px-1.5 font-bold">${activeSplit} 人</span>
                    <button id="btn-split-inc" class="w-7 h-7 rounded-lg bg-paper hover:bg-sand/70 font-mono font-bold">+</button>
                  </div>
                </div>
                <div class="p-3 rounded-xl bg-washi border border-sand flex items-center justify-between text-xs">
                  <span class="text-stone">每人平均預估</span>
                  <div class="text-right font-mono">
                    <div class="font-bold text-indigo" data-count="${Math.round(totalBase / activeSplit)}" data-count-cur="${base}" data-count-key="split">${formatMoney(Math.round(totalBase / activeSplit), base)}</div>
                    ${cur !== base ? `<div class="text-xs text-stone">≈ ${formatMoney(Math.round(totalRoomCur / activeSplit), cur)}</div>` : ""}
                  </div>
                </div>
              </div>
            </div>

            <!-- Export & Backup Tools Card -->
            <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-2.5">
              <div class="text-xs font-bold text-sumi">📦 手帳匯出與資料備份</div>
              <button id="btn-sidebar-pdf" class="w-full py-2.5 px-3.5 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition text-left flex items-center justify-between">
                <span>📄 匯出 A4 完整行程 PDF 手帳</span>
                <span>→</span>
              </button>
              <button id="btn-sidebar-pure-mobile" class="w-full py-2.5 px-3.5 rounded-xl bg-matcha/10 border border-matcha/30 text-matcha text-xs font-medium hover:bg-matcha/15 transition text-left flex items-center justify-between">
                <span>📲 純淨手機旅伴 / 離線單檔</span>
                <span>→</span>
              </button>
              <div class="grid grid-cols-2 gap-2 pt-1">
                <button id="btn-export-json" class="py-2 px-3 rounded-xl border border-sand bg-washi hover:bg-paper text-xs font-medium text-sumi transition">
                  💾 匯出備份
                </button>
                <button id="btn-import-json" ${canEditItems() ? "" : "disabled"} class="py-2 px-3 rounded-xl border border-sand bg-washi hover:bg-paper text-xs font-medium text-sumi transition disabled:opacity-45">
                  📂 還原備份
                </button>
                <button id="btn-export-ics" class="col-span-2 py-2 px-3 rounded-xl border border-sand bg-washi hover:bg-paper text-xs font-medium text-sumi transition">
                  📅 匯出行事曆（.ics，整趟行程）
                </button>
              </div>
            </div>
          </aside>
        </div>
      `;

      document.getElementById("btn-kpi-refresh-rate").onclick = refreshRoomLiveRateNow;
      document.getElementById("btn-export-pdf").onclick = () => exportItineraryToPdf(r);
      document.getElementById("btn-sidebar-pdf").onclick = () => exportItineraryToPdf(r);
      document.getElementById("btn-sidebar-pure-mobile").onclick = openPureMobileShareModal;
      document.getElementById("btn-export-json").onclick = () => exportRoomJsonBackup(r);
      document.getElementById("btn-export-ics").onclick = () => exportRoomIcs(r, null);
      document.getElementById("btn-import-json").onclick = triggerImportRoomJsonBackup;

      const dayFilterScroll = document.getElementById("day-filter-scroll");
      const dayFilterPrev = document.getElementById("day-filter-prev");
      const dayFilterNext = document.getElementById("day-filter-next");
      if (dayFilterScroll) {
        dayFilterScroll.scrollLeft = dayFilterScrollLeft;
        dayFilterScrollLeft = dayFilterScroll.scrollLeft;
        const syncDayFilterArrows = () => {
          dayFilterScrollLeft = dayFilterScroll.scrollLeft;
          const atStart = dayFilterScroll.scrollLeft <= 1;
          const atEnd = dayFilterScroll.scrollLeft + dayFilterScroll.clientWidth >= dayFilterScroll.scrollWidth - 2;
          if (dayFilterPrev) dayFilterPrev.disabled = atStart;
          if (dayFilterNext) dayFilterNext.disabled = atEnd;
        };
        if (dayFilterPrev) dayFilterPrev.onclick = () => dayFilterScroll.scrollBy({ left: -Math.max(180, Math.round(dayFilterScroll.clientWidth * 0.7)), behavior: "smooth" });
        if (dayFilterNext) dayFilterNext.onclick = () => dayFilterScroll.scrollBy({ left: Math.max(180, Math.round(dayFilterScroll.clientWidth * 0.7)), behavior: "smooth" });
        dayFilterScroll.addEventListener("scroll", syncDayFilterArrows, { passive: true });
        requestAnimationFrame(syncDayFilterArrows);
      }
      loadTripWeatherForItems(r, filtered);

      document.getElementById("btn-split-dec").onclick = () => {
        state.splitCount = Math.max(1, activeSplit - 1);
        render();
      };
      document.getElementById("btn-split-inc").onclick = () => {
        state.splitCount = Math.min(20, activeSplit + 1);
        render();
      };

      document.querySelectorAll(".btn-resolve-conflict").forEach(btn => {
        btn.onclick = () => autoResolveConflict(conflicts[Number(btn.dataset.resolveIdx)]);
      });

      document.querySelectorAll(".day-pill").forEach(btn => {
        btn.onclick = () => {
          if (dayFilterScroll) dayFilterScrollLeft = dayFilterScroll.scrollLeft;
          state.selectedDay = Number(btn.dataset.day);
          render();
        };
      });

      const searchInput = document.getElementById("dash-search");
      let imeComposing = false;
      const applySearch = (value) => {
        if (state.searchQuery === value) return;
        const oldEl = document.getElementById("dash-search");
        const pos = oldEl?.selectionStart ?? value.length;
        state.searchQuery = value;
        render();
        const el = document.getElementById("dash-search");
        if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} }
      };
      if (searchInput) {
        searchInput.addEventListener("compositionstart", () => { imeComposing = true; });
        searchInput.addEventListener("compositionend", (e) => { imeComposing = false; applySearch(e.target.value); });
        searchInput.oninput = (e) => {
          if (imeComposing || e.isComposing) return;
          applySearch(e.target.value);
        };
      }
      const catSelect = document.getElementById("dash-cat");
      if (catSelect) catSelect.onchange = (e) => { state.filterCategory = e.target.value; render(); };
      const statusSelect = document.getElementById("dash-status");
      if (statusSelect) statusSelect.onchange = (e) => { state.filterStatus = e.target.value; render(); };

      const checksEl = document.getElementById("trip-checks");
      if (checksEl) checksEl.addEventListener("toggle", () => { state.checksCollapsed = !checksEl.open; });
      document.querySelectorAll(".btn-check-action").forEach(btn => {
        btn.onclick = () => {
          const [kind, val] = (btn.dataset.checkAction || "").split(":");
          if (kind === "status") { state.filterStatus = val; state.selectedDay = 0; state.filterCategory = "all"; state.searchQuery = ""; }
          if (kind === "day") { state.selectedDay = Number(val) || 0; state.filterStatus = "all"; state.filterCategory = "all"; state.searchQuery = ""; }
          if (kind === "conflict") { state.selectedDay = Number(val) || 0; state.filterStatus = "all"; state.filterCategory = "all"; state.searchQuery = ""; }
          if (kind === "location") { state.selectedDay = Number(val) || 0; state.filterStatus = "all"; state.filterCategory = "all"; state.searchQuery = ""; }
          render();
          requestAnimationFrame(() => {
            const target = kind === "conflict" ? document.getElementById("time-conflict-banner") : document.querySelector(".tl-list");
            if (kind === "conflict" && target instanceof HTMLDetailsElement) target.open = true;
            target?.scrollIntoView({ behavior: "smooth", block: "start" });
          });
        };
      });

      const addBtn = document.getElementById("btn-add-item");
      if (addBtn) addBtn.onclick = () => openItemModal(null);

      document.querySelectorAll(".btn-cycle-status").forEach(btn => {
        btn.onclick = () => cycleItemStatus(btn.dataset.cycleStatus);
      });
      document.querySelectorAll(".btn-copy-ref").forEach(btn => {
        btn.onclick = () => copyToClipboard(btn.dataset.copyRef, `已複製預約代號 ${btn.dataset.copyRef}`);
      });
      document.querySelectorAll(".btn-edit-item").forEach(btn => {
        btn.onclick = () => {
          const item = (state.room.items || []).find(i => i.id === btn.dataset.editItem);
          if (item) openItemModal(item);
        };
      });
      document.querySelectorAll(".btn-duplicate-item").forEach(btn => {
        btn.onclick = () => {
          const item = (state.room.items || []).find(i => i.id === btn.dataset.duplicateItem);
          if (item) openItemModal(item, { duplicate: true });
        };
      });
    }

    // =========================================================================
    // TAB 2: MOBILE COMPANION (Single-Pane on Phone/Tablet, Dual-Pane on Desktop!)
    // =========================================================================
    // 同步狀態：不再一律顯示「即時同步」，連不上伺服器時明確告知
    function renderSyncPill() {
      if (state.isDemoMode) return "";
      const st = state.syncStatus;
      if (st === "cache") return `<span class="inline-flex items-center gap-1 text-xs font-bold text-amber-ink shrink-0" role="status"><span class="w-1.5 h-1.5 rounded-full bg-amber"></span><span>尚未連上伺服器</span></span>`;
      if (st === "pending") return `<span class="inline-flex items-center gap-1 text-xs font-medium text-stone shrink-0" role="status"><span class="w-1.5 h-1.5 rounded-full bg-stone animate-pulse"></span><span>同步中…</span></span>`;
      return `<span class="inline-flex items-center gap-1 text-xs text-matcha font-medium shrink-0"><span class="w-1.5 h-1.5 rounded-full bg-matcha"></span><span class="hidden lg:inline">已同步</span></span>`;
    }

    function renderSyncBanner() {
      if (state.isDemoMode || state.syncStatus !== "cache") return "";
      return `<div class="max-w-xl mx-auto mb-3 px-4 py-3 rounded-xl border border-amber/40 bg-amber/15 text-sm text-amber-ink font-medium" role="status">⚠️ 尚未連上伺服器，目前顯示的可能不是最新行程。請確認網路連線；若在公司或學校網路，可改用手機行動網路試試。</div>`;
    }

    function renderMobileCompanionTab(container, isPureMode = false) {
      const r = state.room;
      const items = (r.items || []).slice();
      const maxDays = Number(r.daysCount || 5);
      const roomCur = getRoomCurrency(r);
      const base = getRoomBaseCurrency(r);

      const convCur = state.convCurrency || roomCur;
      const convMeta = getCurrencyMeta(convCur);
      const convRate = state.convRate !== null
        ? Number(state.convRate)
        : (convCur === base ? 1 : Number((getRateToTwd(convCur, r) / Math.max(0.0001, getRateToTwd(base, r))).toPrecision(5)));

      const dayItems = items
        .filter(it => Number(it.day) === state.mobileDay)
        .sort((a, b) => (timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0));

      const tripTodayDay = getTripTodayDayNumber(r, maxDays);
      const nextStopId = computeNextStopId(dayItems, r, state.mobileDay);
      const nowNext = getMobileNowNext(dayItems, r, state.mobileDay);
      const dayRouteUrls = buildDayRouteUrls(dayItems);

      const ticketItems = items
        .filter(it => (it.bookingRef && it.bookingRef.trim()) || ["hotel", "transport", "spot"].includes(normalizeRoomCategory(it.category)))
        .sort((a, b) => (a.day - b.day) || ((timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0)));

      const isDesktopSplit = !isPureMode && state.viewportTier === "desktop";

      // Reusable Converter Card Markup
      const renderConverterCard = () => `
        <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-4">
          <div class="flex items-center justify-between gap-2">
            <div>
              <h3 class="font-serif text-lg font-bold">💱 隨身匯率換算器</h3>
              <div class="text-xs font-mono text-stone mt-0.5">
                1 ${convCur} ≈ ${formatRateDisplay(convRate)} ${base}
                ${state.convRateSource ? ` (${escapeHtml(state.convRateSource)})` : ""}
              </div>
            </div>
            <button id="btn-conv-live" class="px-3 py-1.5 rounded-xl bg-indigo/10 hover:bg-indigo/15 text-indigo text-xs font-medium transition shrink-0">
              🔄 查即時匯率
            </button>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs text-stone">選擇換算外幣（常用幣別優先顯示）</label>
              <button type="button" id="btn-conv-manage-cur" class="text-xs text-indigo hover:underline font-medium">⚙️ 管理常用幣別</button>
            </div>
            <select id="conv-currency-select" data-fav-currency-select="1" data-prev-val="${escapeHtml(convCur)}" class="w-full px-3.5 py-2.5 rounded-xl border border-sand bg-washi text-sm font-medium">
              ${buildFavoriteCurrencyOptionsHtml(convCur, true, false)}
            </select>
          </div>

          <div class="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 gap-3">
            <div class="min-w-0">
              <label class="text-xs text-stone block mb-1">外幣金額 (${convCur})</label>
              <input id="conv-foreign" type="number" value="${state.convForeign}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi font-mono text-lg font-bold" />
            </div>
            <div class="min-w-0">
              <label class="text-xs text-stone block mb-1">折合本位幣 (${base})</label>
              <input id="conv-base" type="number" value="${Math.round(state.convForeign * convRate)}" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi font-mono text-lg font-bold text-akane-ink" />
            </div>
          </div>

          <div class="flex gap-2">
            ${(convMeta.quick || [100, 500, 1000]).map(v => `
              <button data-quick-amt="${v}" class="quick-amt flex-1 py-2.5 rounded-xl bg-washi hover:bg-paper border border-sand font-mono text-xs font-medium">
                ${convMeta.symbol}${v.toLocaleString()}
              </button>
            `).join("")}
          </div>
        </div>
      `;

      // Reusable Itinerary & Tickets Column Markup
      const renderPrimaryCompanionColumn = () => `
        <div class="space-y-4">
          <!-- Sub-view Switcher: 3 tabs on mobile/tablet, 2 tabs on desktop (since converter is pinned right) -->
          <div class="grid ${isDesktopSplit || state.isPublicGuest ? "grid-cols-2" : "grid-cols-3"} gap-1.5 p-1.5 rounded-2xl bg-paper border border-sand">
            <button data-msub="itinerary" class="msub-btn py-2.5 px-2 rounded-xl text-xs font-medium transition ${state.mobileSubView === "itinerary" ? "bg-ivory text-sumi shadow-xs font-bold" : "text-stone"}">
              ${state.isPublicGuest ? "📋 行程規劃" : `🗓️ 隨身行程${isDesktopSplit ? "與「済」打卡" : "<br/>與「済」打卡"}`}
            </button>
            ${state.isPublicGuest ? "" : `<button data-tab="vouchers" class="py-2.5 px-2 rounded-xl text-xs font-medium transition text-stone">🎫 票券與憑證</button>`}
            ${!isDesktopSplit ? `
              <button data-msub="converter" class="msub-btn py-2.5 px-2 rounded-xl text-xs font-medium transition ${state.mobileSubView === "converter" ? "bg-ivory text-sumi shadow-xs font-bold" : "text-stone"}">
                💱 即時多國<br/>匯率換算
              </button>
            ` : ""}
          </div>

          ${state.mobileSubView === "itinerary" ? `
            <div class="flex items-center justify-between gap-2 px-1">
              <span class="text-xs font-medium text-stone">行程日期</span>
              ${tripTodayDay ? `<button type="button" id="btn-mobile-today" class="rounded-full border border-indigo/25 bg-indigo/5 px-3 py-1.5 text-xs font-medium text-indigo">回到今天 · Day ${tripTodayDay}</button>` : ""}
            </div>
            <div class="flex gap-2 overflow-x-auto no-scrollbar pb-1 -mx-3.5 px-3.5 sm:mx-0 sm:px-0">
              ${Array.from({ length: maxDays }, (_, i) => i + 1).map(d => {
                const di = getDayDateInfo(r.startDate, d);
                return `
                  <button data-mday="${d}" aria-pressed="${state.mobileDay === d}" class="mday-btn px-4 py-2.5 rounded-2xl text-sm font-medium border shrink-0 transition ${state.mobileDay === d ? "bg-akane text-white border-akane font-bold shadow-xs" : "bg-ivory text-sumi border-sand"}">
                    Day ${d}<br/><span class="text-xs ${state.mobileDay === d ? "opacity-95" : "text-stone"}">${di.short}</span>
                  </button>
                `;
              }).join("")}
            </div>

            <div class="flex items-center justify-between px-1">
              <h3 class="font-serif font-bold text-base text-sumi">${escapeHtml(getDayDateInfo(r.startDate, state.mobileDay).full)}</h3>
              <span class="text-sm text-stone font-mono">共 ${dayItems.length} 項</span>
            </div>

            ${dayItems.length ? `
              <section class="rounded-2xl border border-indigo/25 bg-indigo/5 p-4 shadow-editorial" role="status" aria-live="polite" aria-label="目前與下一個行程">
                <div class="flex items-start justify-between gap-3">
                  <div class="min-w-0">
                    <div class="text-xs font-bold text-indigo">${nowNext.kind === "current" ? "現在進行中" : nowNext.kind === "done" ? "今日安排" : nowNext.kind === "upcoming" ? "這天的第一站" : nowNext.kind === "past" ? "這天的行程" : "下一站"}</div>
                    ${nowNext.item ? `
                      <div class="mt-1 font-serif text-base font-bold text-sumi break-words">${escapeHtml(nowNext.item.title)}</div>
                      <div class="mt-1 text-xs font-mono text-stone">${escapeHtml(nowNext.item.startTime || "--:--")}${nowNext.item.endTime ? `–${escapeHtml(nowNext.item.endTime)}` : ""}${nowNext.item.location ? ` · ${escapeHtml(nowNext.item.location)}` : ""}</div>
                      ${nowNext.item.bookingRef ? `<div class="mt-2 inline-flex items-center gap-2 rounded-lg border border-sand bg-ivory px-2.5 py-1.5 text-xs"><span class="text-stone">憑證</span><strong class="font-mono text-sumi">${escapeHtml(nowNext.item.bookingRef)}</strong><button type="button" data-copy-ticket="${escapeHtml(nowNext.item.bookingRef)}" class="btn-copy-ticket rounded-md bg-paper px-2 py-1 font-medium text-indigo">複製</button></div>` : ""}
                    ` : `<div class="mt-1 font-serif text-base font-bold text-sumi">${dayItems.every(isItemChecked) ? "行程已完成" : "今天的安排已結束"}</div>`}
                    ${nowNext.following ? `<div class="mt-2 text-xs text-stone">接著：${escapeHtml(nowNext.following.startTime || "--:--")} · ${escapeHtml(nowNext.following.title)}${nowNext.following.location ? ` · ${escapeHtml(nowNext.following.location)}` : ""}</div>` : ""}
                  </div>
                  ${nowNext.item ? `<button data-sheet-id="${escapeHtml(nowNext.item.id)}" class="sheet-trigger shrink-0 px-3 py-2 rounded-xl bg-indigo text-white text-xs font-medium">查看</button>` : ""}
                </div>
                <div class="mt-2 text-[11px] text-stone">行程進度依手機所在地時間顯示</div>
                ${nowNext.item?.location ? `<a href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(nowNext.item.location)}" target="_blank" rel="noopener" class="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo underline underline-offset-2">導航至此處 ↗</a>` : ""}
              </section>
            ` : ""}

            ${dayRouteUrls.length > 0 ? `
              <div class="flex flex-wrap gap-2" role="group" aria-label="當日工具">
                ${dayRouteUrls.map((ru) => `
                  <a href="${ru.url}" target="_blank" rel="noopener" class="flex-1 min-w-[7.5rem] px-3 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium text-center hover:bg-indigo/90 transition">
                    🧭 今日路線${dayRouteUrls.length > 1 ? `（${ru.from}–${ru.to} / ${ru.total} 站）` : ""}
                  </a>
                `).join("")}
              </div>
            ` : ""}

            ${dayItems.length === 0 ? `
              <div class="bg-ivory border border-dashed border-sand rounded-2xl p-10 text-center text-base text-stone">
                本日尚無行程安排
              </div>
            ` : `
              <ol class="tl-list" aria-label="本日行程時間軸">
                ${dayItems.map((it, idx) => {
                  const cat = getRoomCategoryMeta()[normalizeRoomCategory(it.category)] || CATEGORY_META.spot;
                  const checked = isItemChecked(it);
                  const justStamped = state.lastStampedId === it.id && checked;
                  const isNext = it.id === nextStopId;
                  const cost = getItemCost(it);
                  const itemCur = getItemCurrency(it, r);
                  const isFirst = idx === 0, isLast = idx === dayItems.length - 1;
                  const nextItem = isLast ? null : dayItems[idx + 1];
                  const transit = nextItem ? describeTransit(transitBetween(it, nextItem)) : null;
                  const transitRouteUrl = it.location && nextItem?.location
                    ? `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(it.location)}&destination=${encodeURIComponent(nextItem.location)}&travelmode=transit`
                    : "";
                  const dotCls = checked ? "is-done" : isNext ? "is-next" : "";
                  const timeStatus = checked ? "已完成" : isNext ? "下一站" : "";
                  const transitCls = {
                    move: "bg-paper text-stone border-sand",
                    free: "bg-washi text-stone border-sand border-dashed",
                    tight: "bg-amber/15 text-amber-ink border-amber/40 font-medium",
                    overlap: "bg-akane/10 text-akane-ink border-akane/30 font-medium"
                  };
                  return `
                    <li class="tl-row${isFirst ? " is-first" : ""}${isLast ? " is-last" : ""}${checked ? " is-done" : ""}">
                      <div class="tl-time">
                        <div class="font-mono text-sm font-bold text-indigo">${escapeHtml(it.startTime || "--:--")}</div>
                        ${it.endTime ? `<div class="font-mono text-xs text-stone mt-0.5">${escapeHtml(it.endTime)}</div>` : ""}
                      </div>
                      <div class="tl-rail" aria-hidden="true"><span class="tl-dot ${dotCls}"></span></div>
                      <div class="tl-body pb-2.5">
                        <div class="bg-ivory border ${checked ? "border-akane/40 bg-akane/[0.02]" : "border-sand"} rounded-2xl p-3.5 shadow-editorial flex items-center justify-between gap-3${isNext ? " next-stop" : ""}">
                          <div class="flex-1 min-w-0">
                            <div data-sheet-id="${escapeHtml(it.id)}" role="button" tabindex="0" aria-label="查看「${escapeHtml(it.title)}」詳情${timeStatus ? `（${timeStatus}）` : ""}" class="sheet-trigger cursor-pointer rounded-lg">
                              <div class="flex flex-wrap items-center gap-1.5 text-xs">
                                ${isNext ? `<span class="px-2 py-0.5 rounded text-xs bg-akane text-white font-bold">下一站</span>` : ""}
                                ${hasPendingCheckSync(it) ? `<span class="px-2 py-0.5 rounded text-xs bg-amber/15 text-amber-ink border border-amber/40 font-medium" title="本機已打卡但尚未同步給旅伴，連線後再點一次即可推送">⏳ 待同步</span>` : ""}
                                <span class="px-2 py-0.5 rounded border text-xs ${cat.badge}">${cat.icon} ${cat.label}</span>
                                ${it.bookingRef ? `<span class="font-mono text-xs text-indigo bg-paper px-1.5 py-0.5 rounded border border-sand">#${escapeHtml(it.bookingRef)}</span>` : ""}
                                ${cost > 0 ? `<span class="font-mono text-xs text-stone bg-washi px-1.5 py-0.5 rounded border border-sand">${formatMoney(cost, itemCur)}</span>` : ""}
                              </div>
                              <h4 class="mt-1.5 font-serif text-base font-bold leading-snug break-words ${checked ? "line-through text-stone" : "text-sumi"}">${escapeHtml(it.title)}</h4>
                            </div>
                            ${it.location ? `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(it.location)}" target="_blank" rel="noopener" class="mt-1 block text-sm text-indigo hover:underline truncate">📍 ${escapeHtml(it.location)} ↗</a>` : ""}
                          </div>

                          <button type="button" data-stamp-id="${escapeHtml(it.id)}" aria-pressed="${checked}" aria-label="${pendingSyncAction(it) || (checked ? "取消打卡" : "打卡")}：${escapeHtml(it.title)}" class="stamp-trigger shrink-0 w-12 h-12 rounded-full flex items-center justify-center transition cursor-pointer ${checked ? `hanko-seal text-base ${justStamped ? "hanko-stamped" : ""}` : "border-2 border-dashed border-sand text-stone hover:border-akane/50 text-xs font-medium"}">
                            ${checked ? "済" : "打卡"}
                          </button>
                        </div>
                      </div>
                    </li>
                    ${transit ? `
                      <li class="tl-row tl-gap">
                        <div></div>
                        <div class="tl-rail" aria-hidden="true"></div>
                        <div class="tl-body pb-2.5">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs ${transitCls[transit.kind]}"><span aria-hidden="true">${transit.icon}</span>${escapeHtml(transit.text)}</span>
                            ${transitRouteUrl ? `<a href="${transitRouteUrl.replace(/&/g, "&amp;")}" target="_blank" rel="noopener" class="text-xs font-medium text-indigo underline underline-offset-2">查看地圖路線與時間 ↗</a>` : ""}
                          </div>
                        </div>
                      </li>
                    ` : ""}
                  `;
                }).join("")}
              </ol>
            `}
          ` : state.mobileSubView === "tickets" ? `
            <div class="space-y-3.5">
              ${ticketItems.length === 0 ? `
                <div class="bg-ivory border border-dashed border-sand rounded-2xl p-10 text-center text-sm text-stone">
                  目前尚無票券或預約憑證
                </div>
              ` : ticketItems.map(it => {
                const cat = getRoomCategoryMeta()[normalizeRoomCategory(it.category)] || CATEGORY_META.spot;
                const st = STATUS_META[it.status] || STATUS_META.onsite;
                const di = getDayDateInfo(r.startDate, it.day);
                return `
                  <div class="ticket-card rounded-2xl shadow-editorial overflow-hidden">
                    <div class="p-4">
                      <div class="flex items-center justify-between gap-2 text-xs">
                        <span class="px-2 py-0.5 rounded border ${cat.badge}">${cat.icon} ${cat.label} · Day ${it.day} (${di.short})</span>
                        <span class="px-2 py-0.5 rounded border text-xs ${st.badge}">${st.label}</span>
                      </div>
                      <h4 class="mt-2.5 font-serif text-base font-bold text-sumi break-words">${escapeHtml(it.title)}</h4>
                      <div class="mt-1 text-xs font-mono text-stone">🕒 ${escapeHtml(it.startTime)} – ${escapeHtml(it.endTime)} ${it.location ? `· 📍 ${escapeHtml(it.location)}` : ""}</div>
                    </div>
                    <div class="ticket-divider px-4 py-3 bg-washi/70 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div class="text-xs text-stone uppercase">Booking Ref</div>
                        <div class="font-mono text-sm font-bold text-indigo">${escapeHtml(it.bookingRef || "現場出示憑證")}</div>
                      </div>
                      <div class="flex items-center gap-1.5">
                        ${it.bookingRef ? `<button data-copy-ticket="${escapeHtml(it.bookingRef)}" class="btn-copy-ticket px-3 py-1.5 rounded-xl bg-ivory hover:bg-paper border border-sand text-xs font-medium">複製代號</button>` : ""}
                        <button data-sheet-id="${escapeHtml(it.id)}" class="sheet-trigger px-3 py-1.5 rounded-xl bg-indigo text-white text-xs font-medium">詳情</button>
                      </div>
                    </div>
                  </div>
                `;
              }).join("")}
            </div>
          ` : renderConverterCard()}
        </div>
      `;

      // Render either Desktop Dual-Pane Studio or Mobile/Tablet Centered Layout
      if (isDesktopSplit) {
        container.innerHTML = `
          <div class="max-w-5xl mx-auto grid grid-cols-12 gap-6 items-start">
            <div class="col-span-7 min-w-0">
              ${renderPrimaryCompanionColumn()}
            </div>
            <div class="col-span-5 sticky top-28 space-y-4">
              ${renderConverterCard()}
            </div>
          </div>
        `;
      } else {
        container.innerHTML = `
          <div class="${isPureMode ? "max-w-xl" : "max-w-xl md:max-w-2xl"} mx-auto">
            ${renderPrimaryCompanionColumn()}
          </div>
        `;
      }
      container.insertAdjacentHTML("afterbegin", renderSyncBanner());

      if (state.lastStampedId) {
        setTimeout(() => { state.lastStampedId = null; }, 500);
      }

      document.querySelectorAll(".msub-btn").forEach(b => {
        b.onclick = () => { state.mobileSubView = b.dataset.msub; render(); };
      });
      document.querySelectorAll(".mday-btn").forEach(b => {
        b.onclick = () => { state.mobileDay = Number(b.dataset.mday); render(); };
      });
      const todayBtn = document.getElementById("btn-mobile-today");
      if (todayBtn && tripTodayDay) todayBtn.onclick = () => { state.mobileDay = tripTodayDay; render(); };
      document.querySelectorAll(".sheet-trigger").forEach(el => {
        el.onclick = () => {
          const item = (state.room.items || []).find(i => i.id === el.dataset.sheetId);
          if (item) openItemBottomSheet(item);
        };
      });
      document.querySelectorAll(".stamp-trigger").forEach(btn => {
        btn.onclick = (e) => { e.stopPropagation(); handleCheckOff(btn.dataset.stampId); };
      });
      document.querySelectorAll(".btn-copy-ticket").forEach(btn => {
        btn.onclick = () => copyToClipboard(btn.dataset.copyTicket, `已複製代號 ${btn.dataset.copyTicket}`);
      });

      const curSelect = document.getElementById("conv-currency-select");
      const convManageBtn = document.getElementById("btn-conv-manage-cur");
      if (convManageBtn) {
        convManageBtn.onclick = () => {
          openFavoriteCurrencyPicker((selectedCode) => {
            if (selectedCode) {
              state.convCurrency = selectedCode;
              const autoRate = selectedCode === base ? 1 : Number((getRateToTwd(selectedCode, r) / Math.max(0.0001, getRateToTwd(base, r))).toPrecision(5));
              state.convRate = autoRate;
              state.convRateSource = "參考匯率";
              state.convForeign = getCurrencyMeta(selectedCode).quick?.[1] || 1000;
            }
            render();
          });
        };
      }
      if (curSelect) {
        curSelect.onchange = async () => {
          const chosen = curSelect.value;
          if (chosen === "__ADD_CURRENCY__") {
            const prev = curSelect.dataset.prevVal || convCur;
            curSelect.value = prev;
            openFavoriteCurrencyPicker((selectedCode) => {
              if (selectedCode) {
                state.convCurrency = selectedCode;
                const autoRate = selectedCode === base ? 1 : Number((getRateToTwd(selectedCode, r) / Math.max(0.0001, getRateToTwd(base, r))).toPrecision(5));
                state.convRate = autoRate;
                state.convRateSource = "參考匯率";
                state.convForeign = getCurrencyMeta(selectedCode).quick?.[1] || 1000;
              }
              render();
            });
            return;
          }
          curSelect.dataset.prevVal = chosen;
          const currentRoomId = state.roomId;
          state.convCurrency = chosen;
          const autoRate = chosen === base ? 1 : Number((getRateToTwd(chosen, r) / Math.max(0.0001, getRateToTwd(base, r))).toPrecision(5));
          state.convRate = autoRate;
          state.convRateSource = "參考匯率";
          state.convForeign = getCurrencyMeta(chosen).quick?.[1] || 1000;
          render();
          try {
            const res = await fetchLiveExchangeRate(chosen, base);
            if (state.view !== "workspace" || state.roomId !== currentRoomId) return;
            if (state.convCurrency === chosen) {
              state.convRate = res.rate;
              state.convRateSource = "即時線上";
              render();
            }
          } catch {}
        };
      }

      const convLiveBtn = document.getElementById("btn-conv-live");
      if (convLiveBtn) {
        convLiveBtn.onclick = async () => {
          showToast(`正在查詢最新 ${convCur} → ${base} 匯率…`, "info");
          const liveRoomId = state.roomId;
          try {
            const res = await fetchLiveExchangeRate(convCur, base, true);
            if (state.view !== "workspace" || state.roomId !== liveRoomId || state.convCurrency !== convCur) return;
            state.convRate = res.rate;
            state.convRateSource = "即時線上";
            showToast(`最新匯率：1 ${convCur} ≈ ${formatRateDisplay(res.rate)} ${base}`, "success");
            render();
          } catch (err) {
            showToast(err.message, "error");
          }
        };
      }

      const fIn = document.getElementById("conv-foreign");
      const bIn = document.getElementById("conv-base");
      if (fIn && bIn) {
        fIn.oninput = () => {
          state.convForeign = Number(fIn.value) || 0;
          bIn.value = Math.round(state.convForeign * convRate);
        };
        bIn.oninput = () => {
          const val = Number(bIn.value) || 0;
          state.convForeign = convRate > 0 ? Number((val / convRate).toFixed(convMeta.decimals ?? 2)) : 0;
          fIn.value = state.convForeign;
        };
        document.querySelectorAll(".quick-amt").forEach(btn => {
          btn.onclick = () => {
            state.convForeign = Number(btn.dataset.quickAmt);
            fIn.value = state.convForeign;
            bIn.value = Math.round(state.convForeign * convRate);
          };
        });
      }
    }

    // =========================================================================
    // TAB: SHARED SHOPPING LIST
    // =========================================================================
    function renderShoppingTab(container) {
      const r = state.room;
      const canEdit = canEditItems();
      const list = Array.isArray(r.shoppingList) ? r.shoppingList : [];
      const pending = list.filter(item => !item.checked);
      const completed = list.filter(item => item.checked);
      const ordered = [...pending, ...completed];
      const donePct = list.length ? Math.round((completed.length / list.length) * 100) : 0;

      container.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-4 sm:space-y-5">
          <section class="bg-ivory border border-sand rounded-2xl p-4 sm:p-6 shadow-editorial">
            <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div>
                <h2 class="font-serif text-xl sm:text-2xl font-bold text-sumi">🛍️ 旅行購物清單</h2>
              </div>
              <div class="shrink-0 rounded-xl bg-matcha/10 border border-matcha/25 px-3.5 py-2 text-xs text-matcha">
                已完成 <strong class="font-mono">${completed.length}</strong> / <strong class="font-mono">${list.length}</strong> 項
              </div>
            </div>
            <div class="mt-4 h-2 rounded-full bg-paper overflow-hidden" role="progressbar" aria-label="購物清單完成度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${donePct}">
              <div class="h-full bg-matcha transition-all" style="width:${donePct}%"></div>
            </div>
          </section>

          ${canEdit ? `
            <form id="shopping-add-form" class="bg-ivory border border-sand rounded-2xl p-3.5 sm:p-4 shadow-editorial grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_8rem_auto] gap-2.5 sm:items-end">
              <div class="min-w-0">
                <label for="shopping-item-name" class="block text-xs font-medium text-stone mb-1">要買什麼？</label>
                <input id="shopping-item-name" name="name" required maxlength="120" placeholder="例如：抹茶餅乾、轉接頭" class="w-full min-w-0 px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm focus:outline-none focus:border-indigo" />
              </div>
              <div>
                <label for="shopping-item-quantity" class="block text-xs font-medium text-stone mb-1">數量</label>
                <input id="shopping-item-quantity" name="quantity" maxlength="40" value="1" placeholder="例如：2 盒" class="w-full px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm focus:outline-none focus:border-indigo" />
              </div>
              <button type="submit" class="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium hover:bg-indigo/90 transition whitespace-nowrap">＋ 加入清單</button>
            </form>
          ` : `
            <div class="rounded-xl border border-indigo/20 bg-indigo/5 px-4 py-3 text-xs text-indigo">目前為檢視權限，可以查看清單與採買進度。</div>
          `}

          <section class="bg-ivory border border-sand rounded-2xl shadow-editorial overflow-hidden">
            <div class="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-sand">
              <div class="text-sm font-bold text-sumi">待購買 <span class="ml-1 rounded-full bg-amber/15 px-2 py-0.5 text-xs font-mono text-amber-ink">${pending.length}</span></div>
              ${canEdit && completed.length ? `<button type="button" id="shopping-clear-completed" class="text-xs text-stone underline underline-offset-2 hover:text-akane-ink">清除已購買項目（${completed.length}）</button>` : ""}
            </div>
            ${ordered.length ? `
              <ul class="divide-y divide-sand/70">
                ${ordered.map(item => `
                  <li class="flex items-center gap-3 px-4 sm:px-5 py-3 ${item.checked ? "bg-washi/50" : ""}">
                    <input type="checkbox" data-shopping-toggle="${escapeHtml(item.id)}" ${item.checked ? "checked" : ""} ${canEdit ? "" : "disabled"} aria-label="${item.checked ? "取消已購買" : "標記已購買"}：${escapeHtml(item.name || "")}" class="h-5 w-5 shrink-0 accent-[#3C6054] disabled:opacity-70" />
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                        <span class="text-sm font-medium ${item.checked ? "text-stone line-through" : "text-sumi"}">${escapeHtml(item.name || "未命名項目")}</span>
                        ${item.quantity ? `<span class="text-xs font-mono text-stone">× ${escapeHtml(item.quantity)}</span>` : ""}
                      </div>
                      ${item.createdBy ? `<div class="mt-0.5 text-[11px] text-stone">由 ${escapeHtml(item.createdBy)} 加入</div>` : ""}
                    </div>
                    ${canEdit ? `<button type="button" data-shopping-delete="${escapeHtml(item.id)}" class="shrink-0 rounded-lg px-2.5 py-2 text-xs text-stone hover:bg-akane/10 hover:text-akane-ink transition" aria-label="刪除 ${escapeHtml(item.name || "項目")}" title="刪除項目">刪除</button>` : ""}
                  </li>
                `).join("")}
              </ul>
            ` : `
              <div class="px-5 py-12 text-center">
                <div class="text-3xl" aria-hidden="true">🧺</div>
                <p class="mt-2 font-medium text-sumi">清單還是空的</p>
                <p class="mt-1 text-xs text-stone">先把想買的伴手禮或旅行用品加進來吧。</p>
              </div>
            `}
          </section>
        </div>
      `;

      const addForm = document.getElementById("shopping-add-form");
      if (addForm) addForm.onsubmit = async event => {
        event.preventDefault();
        const data = new FormData(addForm);
        const name = String(data.get("name") || "").trim().slice(0, 120);
        if (!name) return;
        const item = {
          id: newId("shop_"),
          name,
          quantity: String(data.get("quantity") || "").trim().slice(0, 40),
          checked: false,
          createdBy: state.user?.displayName || "旅伴",
          createdAt: new Date().toISOString()
        };
        await safeUpdateRoom(room => ({ shoppingList: [...(room.shoppingList || []), item] }), `已將「${name}」加入購物清單`);
      };

      document.querySelectorAll("[data-shopping-toggle]").forEach(input => {
        input.onchange = async () => {
          const id = input.dataset.shoppingToggle;
          await safeUpdateRoom(room => ({
            shoppingList: (room.shoppingList || []).map(item => item.id === id ? { ...item, checked: input.checked } : item)
          }), input.checked ? "已標記為買到" : "已取消購買標記");
        };
      });

      document.querySelectorAll("[data-shopping-delete]").forEach(button => {
        button.onclick = async () => {
          const id = button.dataset.shoppingDelete;
          await safeUpdateRoom(room => ({ shoppingList: (room.shoppingList || []).filter(item => item.id !== id) }), "已刪除購物項目");
        };
      });

      const clearBtn = document.getElementById("shopping-clear-completed");
      if (clearBtn) clearBtn.onclick = () => openConfirmModal(
        "清除已購買項目",
        `確定從共享清單刪除 ${completed.length} 個已購買項目嗎？`,
        "清除已購買項目",
        async () => safeUpdateRoom(room => ({ shoppingList: (room.shoppingList || []).filter(item => !item.checked) }), "已清除已購買項目")
      );
    }

    function renderVouchersTab(container) {
      const room = state.room;
      const vouchers = Array.isArray(room.vouchers) ? room.vouchers : [];
      const canEdit = isOwner();
      const items = Array.isArray(room.items) ? room.items : [];
      const itemById = new Map(items.map(item => [item.id, item]));
      const addFormMarkup = formId => `
        <form id="${formId}" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="sm:col-span-2">
            <label for="${formId}-title" class="block text-xs font-medium text-stone mb-1">票券名稱</label>
            <input id="${formId}-title" name="title" required maxlength="120" placeholder="例如：美術館門票、機場接送憑證" class="w-full px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm" />
          </div>
          <div class="sm:col-span-2">
            <label for="${formId}-code" class="block text-xs font-medium text-stone mb-1">序號或憑證文字（選填）</label>
            <input id="${formId}-code" name="code" maxlength="300" placeholder="可貼上訂位代碼、票券序號或核銷碼" class="w-full px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm font-mono" />
          </div>
          <div>
            <label for="${formId}-image" class="block text-xs font-medium text-stone mb-1">票券圖檔（選填）</label>
            <input id="${formId}-image" name="image" type="file" accept="image/*" class="w-full text-xs text-stone file:mr-2 file:rounded-lg file:border-0 file:bg-paper file:px-3 file:py-2 file:text-sumi" />
            <p class="mt-1 text-[11px] text-stone">圖片會縮小保存；每張最多約 120 KB。</p>
          </div>
          <div>
            <label for="${formId}-item" class="block text-xs font-medium text-stone mb-1">連結行程（選填）</label>
            <select id="${formId}-item" name="linkedItemId" class="w-full px-3.5 py-2.5 rounded-xl border border-sand bg-washi/60 text-sm">
              <option value="">不連結行程</option>
              ${items.map(item => `<option value="${escapeHtml(item.id)}">Day ${escapeHtml(String(item.day || "?"))} · ${escapeHtml(item.title || "未命名行程")}</option>`).join("")}
            </select>
          </div>
          <div class="sm:col-span-2 flex flex-wrap items-center gap-3">
            <button type="submit" class="px-4 py-2.5 rounded-xl bg-indigo text-white text-sm font-medium hover:bg-indigo/90 transition">＋ 加入票券</button>
            <span class="text-xs text-stone">可只填序號、只上傳圖片，或同時提供兩者。</span>
          </div>
        </form>`;
      container.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-4 sm:space-y-5">
          <section class="bg-ivory border border-sand rounded-2xl p-4 sm:p-6 shadow-editorial">
            <h2 class="font-serif text-xl sm:text-2xl font-bold text-sumi">票券與憑證</h2>
            <p class="mt-1 text-sm text-stone">集中保存自行加入的電子票券圖片或憑證序號；需要時可選擇連結到行程。</p>
            ${canEdit && vouchers.length === 0 ? `<div class="mt-4">${addFormMarkup("voucher-add-form")}</div>` : canEdit ? "" : `<div class="mt-3 rounded-xl border border-indigo/20 bg-indigo/5 px-4 py-3 text-xs text-indigo">只有行程主控者可以新增或刪除票券；旅伴可以查看與複製憑證。</div>`}
          </section>
          ${vouchers.length ? `<div class="grid grid-cols-1 sm:grid-cols-2 gap-3">${vouchers.map(voucher => {
            const linked = voucher.linkedItemId ? itemById.get(voucher.linkedItemId) : null;
            return `<article class="bg-ivory border border-sand rounded-2xl p-4 shadow-editorial space-y-3">
              <div class="flex items-start justify-between gap-3"><h3 class="font-serif text-base font-bold text-sumi break-words">${escapeHtml(voucher.title || "未命名票券")}</h3>${canEdit ? `<button type="button" data-voucher-delete="${escapeHtml(voucher.id)}" class="shrink-0 rounded-lg px-2.5 py-1.5 text-xs text-stone hover:bg-akane/10 hover:text-akane-ink" aria-label="刪除票券">刪除</button>` : ""}</div>
              ${voucher.code ? `<div class="flex flex-wrap items-center gap-2 rounded-xl border border-sand bg-washi/60 p-3"><span class="min-w-0 flex-1 break-all font-mono text-sm font-bold text-indigo">${escapeHtml(voucher.code)}</span><button type="button" data-voucher-copy="${escapeHtml(voucher.id)}" class="rounded-lg border border-sand bg-ivory px-2.5 py-1.5 text-xs font-medium">複製序號</button></div>` : ""}
              ${voucher.imageData ? `<a href="${escapeHtml(voucher.imageData)}" target="_blank" rel="noopener" class="block"><img src="${escapeHtml(voucher.imageData)}" alt="${escapeHtml(voucher.title || "票券圖檔")}" loading="lazy" class="max-h-72 w-full rounded-xl border border-sand bg-white object-contain" /><span class="mt-1 block text-xs text-indigo">開啟原尺寸圖片 ↗</span></a>` : ""}
              ${linked ? `<div class="border-t border-sand pt-2 text-xs text-stone">連結行程：<span class="font-medium text-sumi">Day ${escapeHtml(String(linked.day || "?"))} · ${escapeHtml(linked.title || "未命名行程")}</span></div>` : ""}
              ${!voucher.code && !voucher.imageData ? `<p class="text-xs text-stone">此票券尚未附上序號或圖片。</p>` : ""}
            </article>`;
          }).join("")}</div>` : `<section class="rounded-2xl border border-dashed border-sand bg-ivory px-5 py-12 text-center"><p class="font-medium text-sumi">目前沒有票券與憑證</p><p class="mt-1 text-xs text-stone">加入後會集中顯示在這裡，並可選擇連結到某個行程。</p></section>`}
        </div>`;

      if (canEdit && vouchers.length > 0) {
        const addButton = document.createElement("button");
        addButton.type = "button";
        addButton.className = "fixed right-5 bottom-20 sm:bottom-8 z-20 h-14 w-14 rounded-full bg-indigo text-white text-3xl leading-none shadow-float hover:bg-indigo/90 active:scale-95 transition";
        addButton.setAttribute("aria-label", "新增票券與憑證");
        addButton.title = "新增票券與憑證";
        addButton.textContent = "+";
        container.appendChild(addButton);
        addButton.onclick = () => {
          openModal(`<div class="p-5 sm:p-6 pb-safe overflow-y-auto"><div class="flex items-center justify-between gap-3 mb-4"><h3 class="font-serif text-lg font-bold text-sumi">新增票券與憑證</h3><button type="button" id="voucher-modal-close" class="rounded-lg px-2 py-1 text-xl text-stone hover:bg-paper" aria-label="關閉">×</button></div>${addFormMarkup("voucher-add-modal-form")}</div>`, "max-w-xl");
          document.getElementById("voucher-modal-close").onclick = closeModal;
          bindAddForm(document.getElementById("voucher-add-modal-form"));
        };
      }

      function bindAddForm(form) {
        if (!form) return;
        form.onsubmit = async event => {
        event.preventDefault();
        const title = String(form.elements.title.value || "").trim().slice(0, 120);
        const code = String(form.elements.code.value || "").trim().slice(0, 300);
        const file = form.elements.image.files?.[0];
        const linkedItemId = String(form.elements.linkedItemId.value || "");
        if (!title) return;
        let imageData = "";
        if (file) {
          if (!file.type.startsWith("image/")) return showToast("請選擇圖片檔", "warn");
          try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            imageData = canvas.toDataURL("image/jpeg", 0.72);
            if (imageData.length > 165000) imageData = canvas.toDataURL("image/jpeg", 0.52);
            if (imageData.length > 165000) return showToast("圖片仍太大，請裁切或縮小後再上傳", "warn");
          } catch (err) {
            console.error("票券圖片處理失敗", err);
            return showToast("無法讀取這張圖片，請換一個圖檔再試", "error");
          }
        }
        if (!code && !imageData) return showToast("請至少輸入序號或選擇一張圖片", "warn");
        const entry = { id: newId("voucher_"), title, code, imageData, linkedItemId, createdAt: new Date().toISOString() };
        const next = [...(state.room.vouchers || []), entry];
        const bytes = new TextEncoder().encode(JSON.stringify({ ...state.room, vouchers: next })).length;
        if (!state.isDemoMode && bytes > 470000) return showToast("票券圖片會讓共享行程接近 Firestore 容量限制，請先刪除舊票券或改用較小的圖片", "error");
        const ok = await safeUpdateRoom(room => ({ vouchers: [...(room.vouchers || []), entry] }), "已加入票券與憑證");
        if (ok) {
          if (form.id === "voucher-add-modal-form") closeModal();
          render();
        }
        };
      }
      bindAddForm(document.getElementById("voucher-add-form"));
      document.querySelectorAll("[data-voucher-delete]").forEach(button => {
        button.onclick = () => openConfirmModal("刪除票券與憑證", "確定刪除此票券資料嗎？", "刪除票券", async () => {
          await safeUpdateRoom(room => ({ vouchers: (room.vouchers || []).filter(v => v.id !== button.dataset.voucherDelete) }), "已刪除票券");
        });
      });
      document.querySelectorAll("[data-voucher-copy]").forEach(button => {
        button.onclick = () => {
          const voucher = vouchers.find(v => v.id === button.dataset.voucherCopy);
          if (voucher?.code) copyToClipboard(voucher.code, "已複製票券序號");
        };
      });
    }

    // =========================================================================
    // TAB 3: MEMBERS & DATE-SCOPED PERMISSIONS (Owner Access Control)
    // =========================================================================
    function renderMembersTab(container) {
      const r = state.room;
      const ownerMode = isOwner();
      const allDays = getAllRoomDays(r);
      const membersList = Object.values(r.members || {}).sort((a, b) => {
        if (a.uid === r.ownerUid) return -1;
        if (b.uid === r.ownerUid) return 1;
        return String(a.joinedAt || "").localeCompare(String(b.joinedAt || ""));
      });
      const bannedUids = Array.isArray(r.bannedUids) ? r.bannedUids : [];
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(state.roomId || "")}`;

      container.innerHTML = `
        <div class="max-w-4xl mx-auto space-y-5">
          <!-- 邀請同行旅伴 -->
          <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 class="font-serif text-base sm:text-lg font-bold">🎟️ 邀請同行旅伴</h3>
                <p class="text-xs text-stone mt-0.5">分享邀請碼或專屬連結，旅伴登入 Google 帳號即可加入同步行程。</p>
              </div>
              <span class="font-mono text-sm font-bold px-3 py-1 rounded-xl bg-paper border border-sand">${escapeHtml(state.roomId)}</span>
            </div>
            <div class="flex flex-col sm:flex-row gap-2">
              <input readonly value="${escapeHtml(inviteUrl)}" class="w-full sm:flex-1 min-w-0 px-3.5 py-2 rounded-xl border border-sand bg-washi text-xs font-mono text-stone" />
              <button type="button" id="mem-copy-link" class="w-full sm:w-auto px-4 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition whitespace-nowrap">複製邀請連結</button>
              ${canNativeShare() ? `<button type="button" id="mem-share-link" class="w-full sm:w-auto px-4 py-2 rounded-xl border border-indigo/35 text-indigo text-xs font-medium hover:bg-indigo/10 transition whitespace-nowrap">📤 分享</button>` : ""}
            </div>
          </div>

          ${ownerMode ? `
            <!-- 主控者專屬：全房權限與編輯日期政策 -->
            <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-4">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 class="font-serif text-base font-bold">👑 主控者權限政策</h3>
                  <p class="text-xs text-stone mt-0.5">設定新成員預設角色，以及共同編輯者可修改的天數範圍。</p>
                </div>
                <select id="mem-default-role" class="w-full sm:w-auto px-3 py-2 rounded-xl border border-sand bg-washi text-xs font-medium">
                  <option value="viewer" ${r.defaultRole !== "editor" ? "selected" : ""}>新成員預設：👁️ 僅限檢視</option>
                  <option value="editor" ${r.defaultRole === "editor" ? "selected" : ""}>新成員預設：✏️ 共同編輯</option>
                </select>
              </div>

              <div class="pt-3 border-t border-sand space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="inline-flex items-center gap-2 text-xs font-medium text-sumi cursor-pointer">
                    <input type="checkbox" id="mem-restrict-days" ${r.restrictEditorDays ? "checked" : ""} class="rounded border-sand text-indigo" />
                    <span>限制「共同編輯者」僅能編輯指定日期</span>
                  </label>
                  ${r.restrictEditorDays ? `
                    <div class="flex flex-wrap gap-1.5 text-xs">
                      <button type="button" data-preset="all" class="btn-day-preset px-2.5 py-1 rounded-lg border border-sand bg-washi hover:bg-paper">全選</button>
                      <button type="button" data-preset="middle" class="btn-day-preset px-2.5 py-1 rounded-lg border border-sand bg-washi hover:bg-paper">僅中間自由日</button>
                      <button type="button" data-preset="none" class="btn-day-preset px-2.5 py-1 rounded-lg border border-sand bg-washi hover:bg-paper text-akane-ink">全數鎖定</button>
                    </div>
                  ` : ""}
                </div>
                ${r.restrictEditorDays ? `
                  <div class="flex flex-wrap gap-1.5">
                    ${allDays.map(d => {
                      const active = (r.editorAllowedDays || []).map(Number).includes(d);
                      const di = getDayDateInfo(r.startDate, d);
                      return `
                        <button type="button" data-global-day="${d}" class="btn-global-day px-3 py-1.5 rounded-xl border text-xs font-medium transition ${active ? "bg-indigo text-white border-indigo" : "bg-washi text-stone border-sand hover:bg-paper"}">
                          Day ${d} (${di.short})
                        </button>
                      `;
                    }).join("")}
                  </div>
                ` : ""}
              </div>
            </div>
          ` : ""}

          <!-- 成員列表（僅主控者可查看成員 Gmail） -->
          <div class="bg-ivory border border-sand rounded-2xl p-4 sm:p-5 shadow-editorial space-y-3">
            <h3 class="font-serif text-lg font-bold">
              ${ownerMode ? `目前房間成員與個別權限 (${membersList.length} 人)` : `目前房間成員 (${membersList.length} 人)`}
            </h3>

            <div class="space-y-2.5">
              ${membersList.map(m => {
                const isRoomOwner = m.uid === r.ownerUid;
                const mRole = isRoomOwner ? "owner" : (m.role || "viewer");
                const rm = ROLE_META[mRole] || ROLE_META.viewer;
                const isSelf = m.uid === state.user?.uid;
                const memberAllowed = getAllowedDaysForMember(m.uid, r);
                const memberEmail = ownerMode ? (state.memberEmails?.[m.uid] || m.email || "") : "";

                return `
                  <div class="p-3.5 rounded-2xl bg-washi/70 border border-sand space-y-3">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div class="flex items-center gap-3 min-w-0">
                        ${m.photoURL
                          ? `<img src="${escapeHtml(m.photoURL)}" class="w-10 h-10 rounded-full border border-sand shrink-0" alt="" />`
                          : `<div class="w-10 h-10 rounded-full bg-indigo/15 text-indigo font-bold flex items-center justify-center shrink-0">${escapeHtml((m.name || "旅")[0])}</div>`
                        }
                        <div class="min-w-0">
                          <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="font-bold text-sm text-sumi truncate">${escapeHtml(m.name || "旅伴")}</span>
                            ${isSelf ? `<span class="text-xs px-1.5 py-0.5 rounded bg-paper border border-sand text-stone">你</span>` : ""}
                            <span class="text-xs px-2 py-0.5 rounded-full border ${rm.badge}">${rm.icon} ${rm.label}</span>
                          </div>
                          ${ownerMode && memberEmail ? `<div class="text-xs font-mono text-stone truncate mt-0.5">${escapeHtml(memberEmail)}</div>` : ""}
                        </div>
                      </div>

                      ${ownerMode && !isRoomOwner ? `
                        <div class="flex items-center gap-2 shrink-0">
                          <select data-member-uid="${escapeHtml(m.uid)}" class="sel-member-role px-3 py-1.5 rounded-xl border border-sand bg-ivory text-xs font-medium">
                            <option value="editor" ${mRole === "editor" ? "selected" : ""}>✏️ 共同編輯</option>
                            <option value="viewer" ${mRole === "viewer" ? "selected" : ""}>👁️ 僅限檢視</option>
                          </select>
                          <button type="button" data-kick-uid="${escapeHtml(m.uid)}" class="btn-kick-member px-3 py-1.5 rounded-xl border border-akane/35 bg-akane/5 hover:bg-akane/15 text-akane-ink text-xs font-medium transition">
                            移出
                          </button>
                        </div>
                      ` : ""}
                    </div>

                    ${ownerMode && mRole === "editor" ? `
                      <div class="pt-2.5 border-t border-sand/70 space-y-2 text-xs">
                        <label class="inline-flex items-center gap-2 text-stone cursor-pointer">
                          <input type="checkbox" data-custom-uid="${escapeHtml(m.uid)}" ${m.customDaysEnabled ? "checked" : ""} class="chk-member-custom rounded border-sand text-indigo" />
                          <span>為此成員單獨指定可編輯日期（目前：${escapeHtml(formatAllowedDaysSummary(memberAllowed, r.startDate))}）</span>
                        </label>
                        ${m.customDaysEnabled ? `
                          <div class="flex flex-wrap gap-1.5 pt-1">
                            ${allDays.map(d => {
                              const active = (m.allowedDays || []).map(Number).includes(d);
                              const di = getDayDateInfo(r.startDate, d);
                              return `
                                <button type="button" data-member-uid="${escapeHtml(m.uid)}" data-day="${d}" class="btn-member-day px-2.5 py-1 rounded-lg border text-xs transition ${active ? "bg-indigo text-white border-indigo font-medium" : "bg-ivory text-stone border-sand hover:bg-paper"}">
                                  Day ${d} (${di.short})
                                </button>
                              `;
                            }).join("")}
                          </div>
                        ` : ""}
                      </div>
                    ` : ""}
                  </div>
                `;
              }).join("")}
            </div>
          </div>

          ${ownerMode && bannedUids.length > 0 ? `
            <!-- 主控者專屬：已移出封鎖名單 -->
            <div class="bg-ivory border border-akane/30 rounded-2xl p-4 sm:p-5 shadow-editorial space-y-3">
              <h3 class="font-serif text-base font-bold text-akane-ink">🚫 封鎖名單 (${bannedUids.length} 人)</h3>
              <div class="space-y-2">
                ${bannedUids.map(bUid => {
                  const info = r.bannedInfo?.[bUid] || { uid: bUid, name: "已移出成員", email: "" };
                  const bEmail = ownerMode ? (state.memberEmails?.[bUid] || info.email || "") : "";
                  return `
                    <div class="p-3 rounded-xl bg-washi border border-sand flex items-center justify-between gap-3 text-xs">
                      <div class="min-w-0">
                        <div class="font-bold text-sumi truncate">${escapeHtml(info.name || bUid)}</div>
                        ${bEmail ? `<div class="font-mono text-stone truncate">${escapeHtml(bEmail)}</div>` : ""}
                      </div>
                      <button type="button" data-unban-uid="${escapeHtml(bUid)}" class="btn-unban-member px-3 py-1.5 rounded-xl border border-sand bg-ivory hover:bg-paper font-medium text-sumi shrink-0">
                        解除封鎖
                      </button>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          ` : ""}
        </div>
      `;

      document.getElementById("mem-copy-link").onclick = () => copyToClipboard(inviteUrl, `已複製邀請連結（代碼：${state.roomId}）`);
      const memShareBtn = document.getElementById("mem-share-link");
      if (memShareBtn) memShareBtn.onclick = () => shareRoomInvite("collab");

      if (ownerMode) {
        const defSel = document.getElementById("mem-default-role");
        if (defSel) defSel.onchange = (e) => updateDefaultRole(e.target.value);

        const restrictChk = document.getElementById("mem-restrict-days");
        if (restrictChk) restrictChk.onchange = (e) => toggleGlobalDateRestriction(e.target.checked);

        document.querySelectorAll(".btn-day-preset").forEach(btn => {
          btn.onclick = () => setGlobalAllowedDaysPreset(btn.dataset.preset);
        });
        document.querySelectorAll(".btn-global-day").forEach(btn => {
          btn.onclick = () => toggleGlobalAllowedDay(Number(btn.dataset.globalDay));
        });
        document.querySelectorAll(".sel-member-role").forEach(sel => {
          sel.onchange = (e) => changeMemberRole(sel.dataset.memberUid, e.target.value);
        });
        document.querySelectorAll(".btn-kick-member").forEach(btn => {
          btn.onclick = () => kickMember(btn.dataset.kickUid);
        });
        document.querySelectorAll(".chk-member-custom").forEach(chk => {
          chk.onchange = (e) => toggleMemberCustomDaysMode(chk.dataset.customUid, e.target.checked);
        });
        document.querySelectorAll(".btn-member-day").forEach(btn => {
          btn.onclick = () => toggleMemberSpecificDay(btn.dataset.memberUid, Number(btn.dataset.day));
        });
        document.querySelectorAll(".btn-unban-member").forEach(btn => {
          btn.onclick = () => unbanMember(btn.dataset.unbanUid);
        });
      }
    }

    // =========================================================================
    // TAB 4: OWNER CONSOLE (Proofreading, Multi-Currency Audit & PDF Export)
    // =========================================================================
    function renderOwnerConsoleTab(container) {
      if (!canAccessOwnerConsole()) {
        state.activeTab = "dashboard";
        renderDashboardTab(container);
        return;
      }
      const r = state.room;
      const docs = r.rawDocs || [];
      const owner = isOwner();
      const base = getRoomBaseCurrency(r);

      if (docs.length === 0) {
        container.innerHTML = `
          <div class="max-w-xl mx-auto bg-ivory border border-dashed border-sand rounded-2xl p-8 sm:p-10 text-center space-y-3">
            <div class="text-2xl">📂</div>
            <h3 class="font-serif text-lg font-bold">尚無匯入的原始文件紀錄</h3>
            <p class="text-xs text-stone">當成員使用「📋 匯入行程」貼上筆記或預訂確認信後，原文將自動保存於此供主控者比對校對。</p>
            <div class="pt-2">
              <button id="btn-empty-pdf" class="px-4 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition">📄 匯出目前行程 PDF 手帳</button>
            </div>
          </div>
        `;
        document.getElementById("btn-empty-pdf").onclick = () => exportItineraryToPdf(r);
        return;
      }

      const activeDoc = docs.find(d => d.id === state.selectedRawDocId) || docs[0];
      const linkedItems = (r.items || []).filter(it => it.sourceDocId === activeDoc.id);

      container.innerHTML = `
        <div class="space-y-4">
          <div class="bg-ivory border border-sand rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="text-xs text-stone">
              比對匯入原文與解析結果，確認無誤後標記已校對。
            </div>
            <button id="btn-console-pdf" class="px-4 py-2 rounded-xl bg-indigo text-white text-xs font-medium hover:bg-indigo/90 transition shrink-0 self-start sm:self-auto">
              📄 匯出完整行程 PDF 手帳
            </button>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
            <!-- Document List: Horizontal pills on mobile/tablet, Sticky Vertical list on Desktop -->
            <div class="lg:col-span-4 lg:sticky lg:top-28 space-y-2.5">
              <div class="text-xs font-mono text-stone uppercase px-1">匯入文件歷史紀錄 (${docs.length})</div>
              <div class="flex lg:flex-col gap-2.5 overflow-x-auto no-scrollbar pb-1 lg:pb-0">
                ${docs.map(d => {
                  const selected = d.id === activeDoc.id;
                  return `
                    <button data-doc-id="${escapeHtml(d.id)}" class="doc-select-btn w-64 sm:w-72 lg:w-full shrink-0 text-left p-4 rounded-2xl border transition ${selected ? "bg-ivory border-indigo shadow-editorial" : "bg-ivory/60 border-sand hover:bg-ivory"}">
                      <div class="flex items-center justify-between gap-2 text-xs">
                        <span class="px-2 py-0.5 rounded-full border ${d.verified ? "bg-matcha/15 text-matcha border-matcha/30" : "bg-amber/15 text-amber-ink border-amber/35"}">
                          ${d.verified ? "✓ 已校對" : "⏳ 待校對"}
                        </span>
                        <span class="font-mono text-stone">${d.parsedCount || 0} 筆</span>
                      </div>
                      <div class="mt-2 font-serif font-bold text-sm text-sumi truncate">${escapeHtml(d.title)}</div>
                      <div class="mt-1 text-xs text-stone truncate">匯入者：${escapeHtml(d.importedBy || "旅伴")}</div>
                    </button>
                  `;
                }).join("")}
              </div>
            </div>

            <!-- Side-by-Side Comparison -->
            <div class="lg:col-span-8 bg-ivory border border-sand rounded-2xl p-4 sm:p-6 shadow-editorial space-y-5">
              <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-sand">
                <div class="min-w-0">
                  <h3 class="font-serif text-lg font-bold break-words">${escapeHtml(activeDoc.title)}</h3>
                  <div class="text-xs text-stone mt-0.5">
                    由 ${escapeHtml(activeDoc.importedBy || "旅伴")} 於 ${activeDoc.importedAt ? new Date(activeDoc.importedAt).toLocaleString("zh-TW") : ""} 匯入
                  </div>
                </div>
                ${owner ? `
                  <div class="flex flex-wrap gap-2 self-start sm:self-auto shrink-0">
                    <button id="btn-toggle-verified" class="px-4 py-2 rounded-xl text-xs font-medium transition ${activeDoc.verified ? "bg-paper text-sumi border border-sand" : "bg-matcha text-white hover:bg-matcha/90"}">
                      ${activeDoc.verified ? "取消已校對標記" : "✓ 標記為已校對無誤"}
                    </button>
                    <button id="btn-delete-rawdoc" class="px-4 py-2 rounded-xl text-xs font-medium transition border border-akane/30 text-akane-ink hover:bg-akane/10">🗑️ 刪除此原文</button>
                  </div>
                ` : `<span class="text-xs text-stone shrink-0">🔒 僅主控者可標記校對</span>`}
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="space-y-2 min-w-0">
                  <div class="text-xs font-bold text-stone">📄 原始貼上文字紀錄</div>
                  <pre class="p-4 rounded-xl bg-washi border border-sand text-xs leading-relaxed whitespace-pre-wrap break-words font-sans text-sumi/90 max-h-96 overflow-y-auto">${escapeHtml(activeDoc.rawText)}</pre>
                </div>

                <div class="space-y-2 min-w-0">
                  <div class="text-xs font-bold text-stone">📋 解析後對應行程 (${linkedItems.length} 筆)</div>
                  <div class="space-y-2 max-h-96 overflow-y-auto pr-1">
                    ${linkedItems.length === 0 ? `
                      <div class="p-6 rounded-xl border border-dashed border-sand text-center text-xs text-stone">此文件對應的行程已被刪除或移除</div>
                    ` : linkedItems.map(it => {
                      const cost = getItemCost(it);
                      const itemCur = getItemCurrency(it, r);
                      const inBase = Math.round(convertAmountToBase(cost, itemCur, r));
                      const editable = canEditDay(it.day);
                      return `
                        <div class="p-3 rounded-xl bg-washi border border-sand text-xs space-y-1">
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-mono font-bold text-indigo">Day ${it.day} · ${escapeHtml(it.startTime)}–${escapeHtml(it.endTime)}</span>
                            ${editable ? `<button data-edit-item="${escapeHtml(it.id)}" class="btn-edit-linked text-indigo hover:underline shrink-0">修正</button>` : `<span class="text-stone shrink-0">🔒</span>`}
                          </div>
                          <div class="font-bold text-sumi break-words">${escapeHtml(it.title)}</div>
                          <div class="text-stone font-mono">
                            ${cost > 0 ? `${formatMoney(cost, itemCur)}${itemCur !== base ? ` (≈ ${formatMoney(inBase, base)})` : ""}` : ""}
                            ${it.bookingRef ? ` · 代號: ${escapeHtml(it.bookingRef)}` : ""}
                          </div>
                        </div>
                      `;
                    }).join("")}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      `;

      document.getElementById("btn-console-pdf").onclick = () => exportItineraryToPdf(r);

      document.querySelectorAll(".doc-select-btn").forEach(btn => {
        btn.onclick = () => { state.selectedRawDocId = btn.dataset.docId; render(); };
      });
      const verBtn = document.getElementById("btn-toggle-verified");
      if (verBtn) verBtn.onclick = () => toggleRawDocVerified(activeDoc.id);
      const delDocBtn = document.getElementById("btn-delete-rawdoc");
      if (delDocBtn) delDocBtn.onclick = () => {
        openConfirmModal(
          "刪除此原始筆記紀錄？",
          "只會移除這份原文紀錄，不會影響已建立的行程項目。此動作無法復原。",
          "刪除原文",
          async () => {
            const ok = await safeUpdateRoom({
              rawDocs: (state.room.rawDocs || []).filter(d => d.id !== activeDoc.id)
            }, "已刪除該份原始筆記紀錄");
            if (ok) { state.selectedRawDocId = null; render(); }
          }
        );
      };

      document.querySelectorAll(".btn-edit-linked").forEach(btn => {
        btn.onclick = () => {
          const item = (state.room.items || []).find(i => i.id === btn.dataset.editItem);
          if (item) openItemModal(item);
        };
      });
    }

    function closeBottomSheet() {
      const root = document.getElementById("sheet-root");
      const backdrop = document.getElementById("sheet-backdrop");
      const panel = root.querySelector(".bottom-sheet-panel");
      if (backdrop) backdrop.style.opacity = "0";
      if (panel) panel.style.transform = "translateY(100%)";
      clearTimeout(sheetCloseTimer);
      sheetCloseTimer = setTimeout(() => {
        sheetCloseTimer = null;
        root.classList.add("hidden");
        root.innerHTML = "";
        deactivateDialogIfNoneOpen();
      }, 260);
    }

    document.addEventListener("keydown", (e) => {
      // 讓 role="button" 的卡片區塊可用 Enter / 空白鍵開啟
      if ((e.key === "Enter" || e.key === " ") && e.target && e.target.matches && e.target.matches('[role="button"][data-sheet-id]')) {
        e.preventDefault();
        e.target.click();
        return;
      }
      // 彈窗內 Tab 循環，避免焦點跑到背後的頁面
      if (e.key === "Tab") {
        // 常用幣別管理浮層掛在 body 上、層級最高，Tab 循環要限制在它裡面
        const panel = document.getElementById("fav-currency-overlay") || document.querySelector('#modal-root:not(.hidden) [role="dialog"]') || document.querySelector('#sheet-root:not(.hidden) [role="dialog"]');
        if (panel) {
          const f = Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => el.offsetParent !== null);
          if (!f.length) { e.preventDefault(); panel.focus(); return; }
          const firstEl = f[0], lastEl = f[f.length - 1];
          if (e.shiftKey && (document.activeElement === firstEl || document.activeElement === panel)) { e.preventDefault(); lastEl.focus(); }
          else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
        }
        return;
      }
      if (e.key !== "Escape") return;
      // 常用幣別管理浮層掛在 body 上、層級最高，優先關閉它
      const favOverlay = document.getElementById("fav-currency-overlay");
      if (favOverlay) { if (favOverlay._closePicker) favOverlay._closePicker(); else favOverlay.remove(); return; }
      const modal = document.getElementById("modal-root");
      const sheet = document.getElementById("sheet-root");
      if (modal && !modal.classList.contains("hidden")) { closeModal(); return; }
      if (sheet && !sheet.classList.contains("hidden")) { closeBottomSheet(); return; }
      if (state.mobileHeaderMenuOpen) { state.mobileHeaderMenuOpen = false; render(); }
    });

    // Initial render
    render();

    // Service worker：快取 app shell 與 CDN 資源，手機旅伴才能在沒網路時開啟。
    // sw.js 需與本檔放在同一個資料夾；找不到或不是 https 時會安靜略過，不影響原本功能。
    // 只在正式打包版註冊（開發模式 npm run dev 不註冊，避免快取干擾熱更新）
    if (import.meta.env.PROD && "serviceWorker" in navigator && /^https?:$/.test(window.location.protocol)) {
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js").catch((err) => console.info("Service worker 未啟用：", err && err.message));
      });
    }

