// "9:30" → "09:30"；"99:99" 或空白 → ""（維持原本「無時間」的處理，不憑空塞預設時間）
export function normalizeBackupTime(t) {
  const v = String(t || "").trim();
  return /^([01]?\d|2[0-3]):[0-5]\d$/.test(v) ? v.padStart(5, "0") : "";
}

export function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
