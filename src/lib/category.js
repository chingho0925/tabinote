import { CATEGORY_META } from './constants.js';

export function normalizeCategory(cat, categoryMeta = CATEGORY_META) {
  if (cat === "flight") return "transport";
  if (cat === "ticket") return "spot";
  return categoryMeta[cat] ? cat : "spot";
}

