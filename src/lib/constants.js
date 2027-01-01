export const firebaseConfig = {
  apiKey: "AIzaSyBzdHiRot2yl0fK0rmGDfT5gM7uKA8D1-4",
  authDomain: "tabinote-trip.firebaseapp.com",
  projectId: "tabinote-trip",
  storageBucket: "tabinote-trip.firebasestorage.app",
  messagingSenderId: "943105648448",
  appId: "1:943105648448:web:8d8b86ff57de6243203ca5"
};

// Favorite & Custom Currencies Registry (Default: TWD + JPY + KRW)
export const FAV_CURRENCIES_STORAGE_KEY = "tabinote_fav_currencies_v1";

export const CUSTOM_CURRENCIES_STORAGE_KEY = "tabinote_custom_currencies_v1";

export const DEFAULT_FAV_CURRENCIES = ["TWD", "JPY", "KRW"];

export const CATEGORY_META = {
  hotel:     { label: "住宿", icon: "🏨", badge: "bg-amber/15 text-amber-ink border-amber/30", bar: "bg-amber" },
  transport: { label: "交通", icon: "✈️", badge: "bg-indigo/10 text-indigo border-indigo/25", bar: "bg-indigo" },
  food:      { label: "餐飲", icon: "🍜", badge: "bg-akane/10 text-akane-ink border-akane/25", bar: "bg-akane" },
  spot:      { label: "景點門票", icon: "🎫", badge: "bg-matcha/15 text-matcha border-matcha/25", bar: "bg-matcha" },
  shopping:  { label: "購物其他", icon: "🛍️", badge: "bg-purple-700/10 text-purple-800 border-purple-700/20", bar: "bg-purple-700" }
};

export const STATUS_META = {
  confirmed: { label: "已確認", badge: "bg-matcha/15 text-matcha border-matcha/30" },
  pending:   { label: "待預約", badge: "bg-amber/15 text-amber-ink border-amber/35" },
  onsite:    { label: "現場購票", badge: "bg-paper text-stone border-sand" }
};

export const STATUS_ORDER = ["confirmed", "pending", "onsite"];

export const ROLE_META = {
  owner:  { label: "主控者", shortLabel: "主控", icon: "👑", badge: "bg-amber/15 text-amber-ink border-amber/35" },
  editor: { label: "共同編輯", shortLabel: "編輯", icon: "✏️", badge: "bg-indigo/10 text-indigo border-indigo/25" },
  viewer: { label: "僅限檢視", shortLabel: "檢視", icon: "👁️", badge: "bg-paper text-stone border-sand" }
};

export const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"];

export const DEFAULT_DURATION_MINS = { hotel: 30, transport: 45, food: 60, spot: 90, shopping: 60 };

export const TRANSIT_TIGHT_MINS = 20;

// 間隔低於此值且地點不同 → 移動緩衝不足
export const TRANSIT_FREE_MINS = 90;

// 間隔達此值 → 視為空檔，不標示為移動
export const TRANSIT_MODE_RULES = [
  { re: "新幹線|特急|電車|電鐵|地鐵|捷運|\\bJR\\b|\\bMRT\\b|\\bmetro\\b|\\bsubway\\b|\\btrain\\b|火車|高鐵|列車", icon: "🚆", label: "電車" },
  { re: "巴士|公車|\\bbus\\b|客運", icon: "🚌", label: "巴士" },
  { re: "計程車|\\btaxi\\b|\\buber\\b|叫車", icon: "🚕", label: "計程車" },
  { re: "租車|自駕|開車", icon: "🚗", label: "開車" },
  { re: "渡輪|\\bferry\\b|郵輪|搭船", icon: "⛴️", label: "渡輪" },
  { re: "步行|走路|\\bwalk\\b", icon: "🚶", label: "步行" },
  { re: "航班|飛機|\\bflight\\b|機場", icon: "✈️", label: "航班" }
];

export const BUDGET_LEVEL_STYLE = {
  ok:   { bar: "bg-matcha", text: "text-matcha",     hint: "" },
  warn: { bar: "bg-amber",  text: "text-amber-ink",  hint: "接近上限" },
  bad:  { bar: "bg-akane",  text: "text-akane-ink",  hint: "已超出預算" }
};

export const DEMO_ROOMS_KEY = "tabinote_demo_rooms_v1";

export const FOCUSABLE_SELECTOR = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export const SVG_ICONS = {
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  swap: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  pencil: '<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
  phone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-15-6.7L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 15 6.7L21 16"/><path d="M16 16h5v5"/>',
  ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M13 5v2M13 17v2M13 11v2"/>',
  crown: '<path d="m2 7 5 5 5-8 5 8 5-5-2 12H4z"/>',
  compass: '<circle cx="12" cy="12" r="10"/><path d="m16 8-2 6-6 2 2-6z"/>',
  clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5a2.1 2.1 0 0 0-3-3L13 8 4.8 6.2 3 8l6 3-3 3-3-.5L2 15l4 1 1 4 1.5-1-.5-3 3-3 3 6z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  chart: '<path d="M18 20V10M12 20V4M6 20v-6"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z"/>',
  building: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 21V9h6v12M7 7h.01M12 7h.01M17 7h.01M7 11h.01M17 11h.01M7 15h.01M17 15h.01"/>',
  utensils: '<path d="M3 2v7a4 4 0 0 0 4 4v9M7 2v11M11 2v7a4 4 0 0 1-4 4M16 2v20M16 2c3 2 5 5 5 9h-5"/>',
  bag: '<path d="M5 8h14l1 13H4L5 8zM9 8V6a3 3 0 0 1 6 0v2"/>',
  calculator: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15h.01M8 19h.01M12 19h.01M16 19h.01"/>',
  package: '<path d="m12 3 9 5-9 5-9-5 9-5zM3 8v9l9 5 9-5V8M12 13v9M7.5 5.5l9 5"/>',
  zap: '<path d="m13 2-3 8h7l-6 12 1-9H5l8-11z"/>',
  train: '<rect x="4" y="2" width="16" height="17" rx="4"/><path d="M8 19l-2 3M16 19l2 3M4 11h16M8 6h.01M16 6h.01M8 15h.01M16 15h.01"/>',
  bus: '<path d="M5 17V5a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v12M5 10h14M7 17v3M17 17v3M5 17h14"/><circle cx="8" cy="14" r="1"/><circle cx="16" cy="14" r="1"/>',
  car: '<path d="m5 11 1.5-5h11L19 11M3 11h18v7H3zM6 18v2M18 18v2"/><circle cx="7" cy="14" r="1"/><circle cx="17" cy="14" r="1"/>',
  walk: '<circle cx="13" cy="4" r="2"/><path d="m12 7-2 5 4 2 2 6M10 12l-4 4-3 1M12 8l4 2 3 3"/>',
  ship: '<path d="M3 17h18l-3 4H6zM5 17V9l7-4 7 4v8M12 5V2M8 11h.01M12 11h.01M16 11h.01"/>',
  hourglass: '<path d="M6 2h12M6 22h12M7 2c0 5 2 7 5 10-3 3-5 5-5 10M17 2c0 5-2 7-5 10 3 3 5 5 5 10"/>'
};

// 介面用 emoji → 圖示（行程分類／交通方式的 emoji 與品牌 ⛩️ 保留原樣）
export const EMOJI_TO_ICON = {
  "🔒":"lock","✕":"x","✗":"x","⚠️":"alert","💱":"swap","✏️":"pencil","✓":"check","📄":"file","📲":"phone","📱":"phone",
  "👁️":"eye","⚙️":"sliders","📅":"calendar","🗓️":"calendar","📍":"pin","🔄":"refresh","🎫":"ticket","🎟️":"ticket",
  "👑":"crown","🧭":"compass","📋":"clipboard","🗺️":"map","✈️":"plane","🕒":"clock","📤":"upload","📥":"download",
  "👥":"users","🔍":"search","💾":"save","📊":"chart","🛡️":"shield","📂":"folder",
  "🏨":"building","🍜":"utensils","🛍️":"bag","🧮":"calculator","📦":"package","⚡":"zap",
  "🚆":"train","🚌":"bus","🚕":"car","🚗":"car","🚶":"walk","⛴️":"ship","⏳":"hourglass"
};

export const ICON_SKIP = new Set(["OPTION", "TEXTAREA", "SCRIPT", "STYLE", "SVG", "TITLE", "INPUT", "SELECT"]);
