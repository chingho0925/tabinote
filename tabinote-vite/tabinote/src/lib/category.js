import { CATEGORY_META } from './constants.js';

export function normalizeCategory(cat) {
  if (cat === "flight") return "transport";
  if (cat === "ticket") return "spot";
  return CATEGORY_META[cat] ? cat : "spot";
}
