export function mapCategoryLabel(text) {
  if (!text) return "spot";
  if (/住宿|飯店|酒店|旅館|Check-in|Hotel|民宿|Resort/i.test(text)) return "hotel";
  if (/交通|航空|班機|航班|機票|機場|Skyliner|AREX|電車|地鐵|巴士|新幹線|計程車|水上巴士|JR|列車|接駁/i.test(text)) return "transport";
  if (/餐飲|拉麵|壽喜燒|燒肉|壽司|海鮮|咖啡|早餐|午餐|晚餐|居酒屋|餐廳|鬆餅|鰻魚|烤肉|市場|美食|酒吧|早午餐/i.test(text)) return "food";
  if (/購物|百貨|超市|市集|伴手禮|免稅|選物|逛街|採買/i.test(text)) return "shopping";
  return "spot";
}

export function mapStatusLabel(text, bookingRef = "") {
  if (/待預約|還沒訂|需預約|搶票/i.test(text || "")) return "pending";
  if (/已確認|已預訂|已預約|已付款|確認信/i.test(text || "")) return "confirmed";
  if (/現場購票/i.test(text || "")) return "onsite";
  if (bookingRef && bookingRef !== "無") return "confirmed";
  return "onsite";
}

// 合法的 24 小時制時間（"25:99" 不算）
export function isValidClock(t) { return /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(t || "")); }
