import { getDayDateInfo } from './utils.js';

export function formatAllowedDaysSummary(daysArr, startDate) {
  if (!daysArr || daysArr.length === 0) return "無可編輯日期（全數已鎖定）";
  return daysArr.map(d => `Day ${d} (${getDayDateInfo(startDate, d).short})`).join("、");
}
