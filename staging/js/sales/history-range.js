// Date ranges and labels for sales history.

import { fmtN, kenyaDate } from "../core/format.js?build=01bb3a137a77";

export function _historyDateOffset(today, offsetDays) {
  const [year, month, day] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function _weekStartDate(dateStr) {
  const daysSinceSunday = new Date(dateStr + "T12:00:00Z").getUTCDay();
  return _historyDateOffset(dateStr, -daysSinceSunday);
}

export function _historyFilterRange(filterVal, today, customFrom, customTo) {
  if (filterVal === "today")
    return {
      from: today,
      to: today,
      label: new Date(today + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  if (filterVal === "yesterday") {
    const yesterday = _historyDateOffset(today, -1);
    return {
      from: yesterday,
      to: yesterday,
      label: new Date(yesterday + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  }
  if (filterVal === "prev_week" || filterVal === "last_week") {
    const to = _historyDateOffset(_weekStartDate(today), -1);
    const from = _historyDateOffset(to, -6);
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "week") {
    const from = _weekStartDate(today);
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "month") {
    const from = today.slice(0, 8) + "01";
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "prev_month") {
    const currentMonthStart = today.slice(0, 8) + "01";
    const to = _historyDateOffset(currentMonthStart, -1);
    const from = to.slice(0, 8) + "01";
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "custom") {
    if (!customFrom || !customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Choose a date range",
        message: "Choose both a start date and an end date.",
      };
    if (customFrom > customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Invalid date range",
        message: "Start date must be on or before the end date.",
      };
    return {
      from: customFrom,
      to: customTo,
      label: customFrom + " – " + customTo,
    };
  }
  return { from: null, to: today, label: "All records" };
}

export function _saleMatchesHistoryRange(sale, range, today) {
  const date = _historySaleDate(sale);
  if (!date || date > today) return false;
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

const checkedDates = new Map(); // thousands of sales share a few hundred dates

/** True for a day that exists, written as 2026-12-28. */
export function isRealDate(text) {
  if (!checkedDates.has(text)) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(text + "T00:00:00Z") : null;
    checkedDates.set(text, !!date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text);
  }
  return checkedDates.get(text);
}

export function _historySaleDate(sale) {
  const businessDate = sale.businessDate || sale.business_date;
  if (businessDate && isRealDate(businessDate)) return businessDate;
  if (!sale.date) return null;
  return kenyaDate(sale.date) || null;
}

export function _histCountLabel(count, singular) {
  return `${fmtN(count)} ${singular}${count === 1 ? "" : "s"}`;
}

/** A total with a short note when some sales have no cost recorded. */
export function _histPartialTotal(amount, unknown) {
  return (
    amount +
    (unknown
      ? `<small class="hist-partial" title="${unknown} ${unknown === 1 ? "sale has" : "sales have"} no cost recorded">+${fmtN(unknown)}?</small>`
      : "")
  );
}

export function _histUnavailableLabel(count) {
  return `Unavailable for ${fmtN(count)} sale${count === 1 ? "" : "s"}`;
}
