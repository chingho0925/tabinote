import { DEFAULT_DURATION_MINS, TRANSIT_FREE_MINS, TRANSIT_MODE_RULES, TRANSIT_TIGHT_MINS, WEEKDAYS_ZH } from './constants.js';
import { normalizeCategory } from './category.js';

export function escapeHtml(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getDayDateInfo(startDateStr, dayNum) {
  if (!startDateStr) return { short: `Day ${dayNum}`, full: `Day ${dayNum}` };
  const parts = startDateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return { short: `Day ${dayNum}`, full: `Day ${dayNum}` };
  const d = new Date(parts[0], parts[1] - 1, parts[2] + (dayNum - 1));
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const wd = WEEKDAYS_ZH[d.getDay()];
  return {
    short: `${m}/${day} (${wd})`,
    full: `${d.getFullYear()}/${String(m).padStart(2, "0")}/${String(day).padStart(2, "0")} (${wd})`
  };
}

export function getTripDateRangeText(startDateStr, daysCount) {
  if (!startDateStr) return `共 ${daysCount || 5} 天`;
  const parts = startDateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return `共 ${daysCount || 5} 天`;
  const start = new Date(parts[0], parts[1] - 1, parts[2]);
  const end = new Date(parts[0], parts[1] - 1, parts[2] + Math.max(1, Number(daysCount || 5)) - 1);
  const sStr = `${start.getFullYear()}/${String(start.getMonth() + 1).padStart(2, "0")}/${String(start.getDate()).padStart(2, "0")}`;
  const eStr = `${String(end.getMonth() + 1).padStart(2, "0")}/${String(end.getDate()).padStart(2, "0")}`;
  return `${sStr} – ${eStr}`;
}

export function timeToMinutes(t) {
  if (!t || !t.includes(":")) return null;
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

export function minutesToTime(totalMins) {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function detectTimeConflicts(items) {
  const conflicts = [];
  const byDay = {};
  (items || []).forEach(it => {
    if (!byDay[it.day]) byDay[it.day] = [];
    byDay[it.day].push(it);
  });
  Object.keys(byDay).forEach(dayStr => {
    const list = byDay[dayStr].slice().sort((a, b) => (timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0));
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const aS = timeToMinutes(a.startTime);
      let aE = timeToMinutes(a.endTime);
      if (aS === null || aE === null) continue;
      if (aE < aS) aE += 1440;   // 跨午夜
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const bS = timeToMinutes(b.startTime);
        let bE = timeToMinutes(b.endTime);
        if (bS === null || bE === null) continue;
        if (bE < bS) bE += 1440;   // 跨午夜
        if (aS < bE && bS < aE) conflicts.push({ day: Number(dayStr), a, b });
      }
    }
  });
  return conflicts;
}

export function itemEffectiveRange(it) {
  const s = timeToMinutes(it.startTime);
  if (s === null) return null;
  const rawE = timeToMinutes(it.endTime);
  // 結束時間早於開始時間 → 跨午夜（與 openItemModal、.ics 匯出一致）
  const explicit = rawE !== null && rawE !== s;
  const e = explicit
    ? (rawE < s ? rawE + 1440 : rawE)
    : s + (DEFAULT_DURATION_MINS[normalizeCategory(it.category)] || 60);
  return { s, e, explicit };
}

export function inferTransitMode(a, b) {
  const text = [b, a]
    .filter(x => normalizeCategory(x.category) === "transport")
    .map(x => `${x.title || ""} ${x.notes || ""}`)
    .join(" ");
  if (!text.trim()) return null;
  for (const rule of TRANSIT_MODE_RULES) {
    if (new RegExp(rule.re, "i").test(text)) return { icon: rule.icon, label: rule.label };
  }
  return null;
}

export function transitBetween(a, b) {
  const ra = itemEffectiveRange(a), rb = itemEffectiveRange(b);
  if (!ra || !rb) return null;
  const gap = rb.s - ra.e;
  const la = (a.location || "").trim(), lb = (b.location || "").trim();
  const hasBoth = Boolean(la && lb);
  const sameLoc = hasBoth && la === lb;
  const overlap = gap < 0;
  return {
    a, b, gap, hasBoth, sameLoc, overlap,
    implied: !(ra.explicit && rb.explicit),
    tight: !overlap && gap < TRANSIT_TIGHT_MINS && hasBoth && !sameLoc,
    mode: inferTransitMode(a, b)
  };
}

export function computeTransitSegments(dayItems) {
  const list = (dayItems || [])
    .map(it => ({ it, r: itemEffectiveRange(it) }))
    .filter(x => x.r)
    .sort((x, y) => x.r.s - y.r.s)
    .map(x => x.it);
  const segs = [];
  for (let i = 0; i < list.length - 1; i++) {
    const seg = transitBetween(list[i], list[i + 1]);
    if (seg) segs.push(seg);
  }
  return segs;
}

export function formatTransitMins(n) {
  n = Math.max(0, Math.round(n));
  if (n < 60) return `${n} 分`;
  const h = Math.floor(n / 60), m = n % 60;
  return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
}

// 時間軸上兩張卡片之間顯示的文字；回傳 null 代表不需要顯示
export function describeTransit(seg) {
  if (!seg) return null;
  if (seg.overlap) {
    return { kind: "overlap", icon: "⚠️", text: seg.implied ? "可能與下一項重疊（依預設時長推算）" : `與下一項重疊 ${formatTransitMins(-seg.gap)}` };
  }
  if (seg.tight) {
    return { kind: "tight", icon: "⚠️", text: seg.gap === 0 ? "無間隔・移動緩衝不足" : `僅 ${formatTransitMins(seg.gap)}・移動緩衝不足` };
  }
  if (seg.sameLoc || seg.gap === 0) return null;
  if (seg.gap >= TRANSIT_FREE_MINS) return { kind: "free", icon: "☕", text: `空檔 ${formatTransitMins(seg.gap)}` };
  if (!seg.hasBoth) return { kind: "move", icon: "⏱", text: `行程空檔 ${formatTransitMins(seg.gap)}` };
  return { kind: "move", icon: seg.mode ? seg.mode.icon : "🧭", text: `空檔 ${formatTransitMins(seg.gap)}・建議查看交通` };
}

// 補強檢查：缺結束時間的項目以預設時長推算重疊；相鄰行程地點不同且間隔不足 20 分鐘則警示
export function detectScheduleWarnings(items) {
  const warnings = [];
  const byDay = {};
  (items || []).forEach(it => { (byDay[it.day] = byDay[it.day] || []).push(it); });
  Object.keys(byDay).forEach(dayStr => {
    computeTransitSegments(byDay[dayStr]).forEach(seg => {
      const day = Number(dayStr);
      if (seg.overlap) {
        if (seg.implied) warnings.push({ day, a: seg.a, b: seg.b, type: "implied" });
        return;
      }
      if (seg.tight) warnings.push({ day, a: seg.a, b: seg.b, type: "tight", gap: seg.gap });
    });
  });
  return warnings;
}

// 預算狀態：行前檢查、儀表板進度條、百分比文字共用同一套門檻（≥90% 琥珀、>100% 茜紅）
export function budgetLevel(spent, budget) {
  const ratio = Number(spent) / Math.max(1, Number(budget));
  return ratio > 1 ? "bad" : ratio >= 0.9 ? "warn" : "ok";
}

export function buildDayRouteUrls(dayItems) {
  const sorted = (dayItems || []).slice().sort((a, b) => (timeToMinutes(a.startTime) ?? 0) - (timeToMinutes(b.startTime) ?? 0));
  const stops = [];
  sorted.forEach(it => {
    const loc = String(it.location || "").replace(/\|/g, " ").trim();
    if (loc && stops[stops.length - 1] !== loc) stops.push(loc);
  });
  if (!stops.length) return [];
  const MAX_STOPS = 11;   // Google Maps 網址：起點 + 最多 9 個途經點 + 終點
  const q = encodeURIComponent;
  const makeUrl = (chunk) => {
    let url = "https://www.google.com/maps/dir/?api=1&destination=" + q(chunk[chunk.length - 1]);
    if (chunk.length >= 2) {
      url += "&origin=" + q(chunk[0]);
      if (chunk.length > 2) url += "&waypoints=" + chunk.slice(1, -1).map(q).join("%7C");
    }
    return url;
  };
  const urls = [];
  let start = 0;
  while (true) {
    urls.push({ url: makeUrl(stops.slice(start, start + MAX_STOPS)), from: start + 1, to: Math.min(stops.length, start + MAX_STOPS) });
    if (start + MAX_STOPS >= stops.length) break;
    start += MAX_STOPS - 1;
  }
  return urls.map(u => ({ ...u, total: stops.length }));
}

export function icsEscape(t) {
  return String(t ?? "").replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => "\\" + c).replace(/\r?\n/g, "\\n");
}

export function isSameDayIso(isoStr) {
  if (!isoStr) return false;
  const d = new Date(isoStr);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

// 判斷寫入失敗是否為「離線／連不上伺服器」類型
export function isOfflineWriteError(err) {
  const code = err?.code || "";
  return code === "unavailable" || code === "failed-precondition" || code === "deadline-exceeded" ||
    /offline|network|unavailable/i.test(err?.message || "");
}
