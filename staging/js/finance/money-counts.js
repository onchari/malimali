// The money counts of each day, in the order they were made.
//
// A count is a record of its own: who counted what, on which phone, and when.
// For one day the last opening count and the last closing count are used; the
// earlier ones stay on record. Before version 2.5 a day had one opening count
// without a trustworthy time, so it stands for the start of that day.

import { kenyaDayStart } from "../core/format.js?build=8a9d7e993974";

const FIELDS = ["cash", "mpesa", "till"];
const amounts = (source) => {
  const values = FIELDS.map((field) => (source?.[field] == null || source[field] === "" ? NaN : Number(source[field])));
  return values.every((value) => Number.isFinite(value) && value >= 0) ? Object.fromEntries(FIELDS.map((field, i) => [field, values[i]])) : null;
};

export function moneyCounts(businessDays, saved) {
  const chosen = new Map();
  const byAge = [...saved].sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
  for (const count of byAge) {
    const values = amounts(count);
    if (values && count.date) chosen.set(count.date + "|" + count.step, { ...count, ...values, at: Date.parse(count.at) });
  }
  const started = Math.min(...[...chosen.values()].map((count) => count.at));
  for (const day of businessDays) {
    const date = String(day.businessDate || day.business_date || "").slice(0, 10);
    const opening = amounts(day.reconciliation?.opening);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !opening || day.reconciliation.countId) continue;
    const known = chosen.get(date + "|opening");
    const savedAt = day.reconciliationUpdatedAt || "";
    // A phone with an older version changed the opening of a day counted here.
    if (known) {
      if (savedAt > String(known.createdAt)) Object.assign(known, opening, { reason: "Changed on a phone with an older version" });
      continue;
    }
    const at = kenyaDayStart(date);
    chosen.set(date + "|opening", {
      id: "day_" + date,
      date,
      step: "opening",
      ...opening,
      at,
      createdAt: savedAt,
      old: !(at > started),
      ...(at > started && { reason: "Counted on a phone with an older version" }),
    });
  }
  return [...chosen.values()].filter((count) => Number.isFinite(count.at)).sort((a, b) => a.at - b.at);
}
