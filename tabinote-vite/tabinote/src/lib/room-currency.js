// 自訂幣別的名稱／符號會被放進多處 HTML（含離線單檔），在來源端一次移除會破壞標記的字元
export function cleanCurrencyText(v) {
  return String(v ?? "").replace(/[<>&"'`\\]/g, "").trim().slice(0, 12);
}

// 預設出發日：30 天後（本地時區）
export function defaultTripStart() {
  const d = new Date(Date.now() + 30 * 86400000);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function formatRateDisplay(rate) {
  const n = Number(rate || 1);
  if (n >= 10) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.01) return n.toFixed(4);
  return n.toFixed(5);
}

export function getRoomCurrency(room) { return (room?.currency || "JPY").toUpperCase(); }

export function getRoomBaseCurrency(room) { return (room?.baseCurrency || "TWD").toUpperCase(); }

export function getItemCost(item) { const v = Number(item?.cost ?? item?.costJpy ?? 0); return Number.isFinite(v) ? v : 0; }
