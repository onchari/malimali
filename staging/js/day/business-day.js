// The active business day: load, open, close and lock.

import { requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import {
  fmt,
  fmtFullDate,
  fmtTime,
  todayDateStr,
  money,
} from "../core/format.js";
import { dbAdd, dbAll, dbGet, dbPut } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { _historySaleDate } from "../sales/history-range.js";
import {
  businessLedgerStockPurchaseSummary,
  businessLedgerStockRetailValue,
  businessLedgerStockValue,
} from "../finance/ledger-model.js";
import { renderDashboard } from "../reports/dashboard.js";
import {
  _businessDaySalesTotals,
  _unknownSalesLabel,
  _profitLabel,
} from "./day-totals.js";
import { updateDayBanner, updateDayLiveStats } from "./day-view.js";
import { renderDaySessionsList } from "./past-sessions.js";
import {
  _getDayRecon,
  _saveDayRecon,
  renderDayState,
} from "./reconciliation.js";
import { scheduleSync } from "../sync/scheduler.js";

// Firebase sync engine is provided by Sync_Core_plugin/src/sync-engine.js.

export function clearDayTabLocks() {
  document
    .querySelectorAll(".nav-btn")
    .forEach((btn) => btn.classList.remove("disabled"));
  const overlay = document.getElementById("day-closed-overlay");
  if (overlay) overlay.classList.remove("show");
}

// ===================================================================
// BUSINESS DAY MANAGEMENT (Finances > Day Activities)
// ===================================================================

export let activeDay = null;

export function isDayOpen() {
  return !!activeDay && activeDay.status === "OPEN";
}
export async function requireCurrentOpenDay() {
  const today = todayDateStr();
  const activeDate = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : null;
  if (activeDate !== today) await loadActiveDay();
  if (
    !activeDay ||
    (activeDay.businessDate || activeDay.business_date) !== today ||
    activeDay.status !== "OPEN"
  ) {
    toast("Today is closed. Open it again in Finances to keep selling", "err");
    return null;
  }
  return today;
}

// ── LOAD ACTIVE DAY ON APP START ─────────────────────────────────────
// Called once at startup. Finds or creates today's day record.
// Also locks any past days that were left OPEN or CLOSED overnight.
export async function loadActiveDay() {
  // Replaced by automatic date-based tracking
  // activeDay kept for backward-compat but not required
  try {
    const today = todayDateStr();
    let bday = await getBusinessDay(today);
    if (!bday) bday = await createDayRecord(today);
    await closeForgottenDays(today);
    activeDay = bday;
    clearDayTabLocks();
    updateDayBanner();
  } catch (e) {
    console.warn("[DAY]", e.message);
  }
}

/** The app often stays open overnight: move to the new day when the date changes. */
export async function rollOverDay() {
  if (!activeDay || (activeDay.businessDate || activeDay.business_date) === todayDateStr()) return;
  await loadActiveDay();
  renderDayState();
  updateDayLiveStats();
  renderDaySessionsList();
  renderDashboard();
}

export async function refreshDayTab() {
  const today = todayDateStr();
  const bday = await getBusinessDay(today);
  activeDay = bday;
  if (bday) {
    updateDayBanner();
    if (isDayOpen()) updateDayLiveStats();
  } else {
    clearDayTabLocks();
  }
  renderDayState();
  renderDaySessionsList();
}

// Days open automatically, so the opening stock value is captured on creation.
async function _openingStockSnapshot() {
  try {
    const [items, shoeSizes] = await Promise.all([
      dbAll("items"),
      dbAll("shoe_sizes"),
    ]);
    const stock = businessLedgerStockValue(items, shoeSizes);
    return {
      openingStockCost: stock.value,
      openingStockUnknownCostCount: stock.unknownCostCount,
      openingStockRetail: businessLedgerStockRetailValue(items, shoeSizes),
    };
  } catch (error) {
    // A valuation problem must not stop the shop from trading.
    console.error("[DAY] opening stock could not be valued:", error);
    return {};
  }
}

/** Sales figures stored on a day's record. */
export function _daySalesFigures(date, allSales) {
  const sales = allSales.filter((sale) => _historySaleDate(sale) === date);
  const totals = _businessDaySalesTotals(sales);
  return {
    salesCount: sales.length,
    revenue: money(totals.revenue),
    profit: money(totals.profit),
    itemsSold: totals.itemsSold,
    unknownRevenueCount: totals.unknownRevenue,
    unknownProfitCount: totals.unknownProfit,
  };
}

/** Earlier days nobody closed are closed here, so they appear in Past Sessions. */
async function closeForgottenDays(today) {
  const open = (await dbAll("business_days")).filter(
    (day) => day.status === "OPEN" && (day.businessDate || day.business_date) < today,
  );
  if (!open.length) return;
  const sales = await dbAll("sales");
  for (const day of open) {
    Object.assign(day, _daySalesFigures(day.businessDate || day.business_date, sales), {
      status: "CLOSED",
      auto_closed: true,
      closed_at: new Date().toISOString(),
    });
    await dbPut("business_days", day);
  }
}

// ── CREATE A NEW DAY RECORD ──────────────────────────────────────────
export async function createDayRecord(dateStr) {
  const openedAt = new Date().toISOString();
  const openingStock = await _openingStockSnapshot();
  // Another caller may have created the day while the stock was being valued.
  const existing = await getBusinessDay(dateStr);
  if (existing) return existing;
  const id = await dbAdd("business_days", {
    businessDate: dateStr,
    business_date: dateStr, // keep for legacy index
    status: "OPEN",
    openedAt,
    opened_at: openedAt,
    last_opened_at: openedAt,
    ...openingStock,
    closedAt: null,
    reopenedCount: 0,
    salesCount: 0,
    revenue: 0,
    profit: 0,
    itemsSold: 0,
    notes: "",
    createdAt: new Date().toISOString(),
  });
  return await dbGet("business_days", id);
}

// ── GET BUSINESS DAY ─────────────────────────────────────────────────
export async function getBusinessDay(dateStr) {
  const all = await dbAll("business_days");
  return (
    all.find((d) => (d.businessDate || d.business_date) === dateStr) || null
  );
}

// ── OPEN DAY ─────────────────────────────────────────────────────────
async function openDay() {
  const today = todayDateStr();
  let bday = await getBusinessDay(today);
  if (!bday) bday = await createDayRecord(today);

  if (bday.status === "OPEN") {
    toast("Day is already open!", "err");
    return;
  }
  if (bday.status === "LOCKED") {
    toast("This day is archived.", "err");
    return;
  }

  const isReopen = bday.status === "CLOSED" && !!bday.opened_at;

  if (!bday.opened_at) {
    // First open of the day - snapshot opening stock value
    Object.assign(bday, await _openingStockSnapshot());
  }

  bday.status = "OPEN";
  bday.opened_at = bday.opened_at || new Date().toISOString();
  bday.last_opened_at = new Date().toISOString();
  if (isReopen) bday.reopened_count = (bday.reopened_count || 0) + 1;

  await dbPut("business_days", bday);
  activeDay = bday;
  clearDayTabLocks();
  updateDayBanner();
  updateDayLiveStats();
  renderDaySessionsList();
  toast(
    isReopen ? "Day reopened. Continue recording." : "Business day opened.",
    "ok",
  );
}

// ── CLOSE DAY ────────────────────────────────────────────────────────
async function closeDay() {
  if (!requirePermission("money")) return;
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("No open day to close.", "err");
    return;
  }

  const sales = await dbAll("sales");
  const _dayDate = activeDay.businessDate || activeDay.business_date;
  const daySales = sales.filter((s) => _historySaleDate(s) === _dayDate);
  const totals = _businessDaySalesTotals(daySales);
  const revenue = totals.revenue;
  const profit = totals.profit;
  const itemsSold = totals.itemsSold;
  const [items, shoeSizes, finances] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const closingStock = businessLedgerStockValue(items, shoeSizes);
  const closingStockCost = closingStock.value;
  if (todayDateStr() !== _dayDate) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  const totalsUnavailable =
    totals.unknownRevenue > 0 || totals.unknownProfit > 0;
  const margin = totalsUnavailable
    ? "N/A"
    : revenue > 0
      ? ((profit / revenue) * 100).toFixed(1)
      : "0";
  const avgSale =
    totals.unknownRevenue > 0
      ? null
      : daySales.length > 0
        ? revenue / daySales.length
        : 0;
  const openT = activeDay.opened_at ? fmtTime(activeDay.opened_at) : "?";
  const nowT = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
  });

  // Populate summary sheet
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  set(
    "ds-date",
    fmtFullDate(activeDay.businessDate || activeDay.business_date),
  );
  set("ds-time-range", openT + " to " + nowT);
  set(
    "ds-revenue",
    totals.unknownRevenue
      ? _unknownSalesLabel(totals.unknownRevenue)
      : fmt(revenue),
  );
  set(
    "ds-profit",
    _profitLabel(totals, fmt),
  );
  set("ds-margin", totalsUnavailable ? "N/A" : margin + "%");
  set("ds-avg-sale", avgSale == null ? "N/A" : fmt(avgSale));
  set("ds-sales", daySales.length);
  set("ds-items-sold", itemsSold);
  set("ds-custom-price", daySales.filter((s) => s.overridden).length);
  set(
    "ds-opening-stock",
    activeDay.openingStockUnknownCostCount
      ? "N/A"
      : fmt(activeDay.openingStockCost || 0),
  );
  set(
    "ds-closing-stock",
    closingStock.unknownCostCount ? "N/A" : fmt(closingStockCost),
  );
  set("ds-purchases", purchases.count);
  set("ds-purchases-val", fmt(purchases.value));

  // Stock movement bar
  const opening = activeDay.openingStockCost || 0;
  const pct =
    activeDay.openingStockUnknownCostCount || closingStock.unknownCostCount
      ? null
      : opening > 0
        ? Math.round(((opening - closingStockCost) / opening) * 100)
        : 0;
  const bar = document.getElementById("ds-stock-bar");
  const lbl = document.getElementById("ds-stock-pct-label");
  if (bar) bar.style.width = Math.max(0, Math.min(100, pct || 0)) + "%";
  if (lbl) lbl.textContent = pct == null ? "N/A" : pct + "%";

  // Verdict
  const verdictEl = document.getElementById("ds-verdict");
  if (verdictEl) {
    let verdict = totalsUnavailable
      ? "Profit margin unavailable because some sales lack cost or price data."
      : "Quiet day. " + daySales.length + " sales.";
    let vBg = "var(--surface-container)",
      vColor = "var(--on-surface-variant)";
    if (!totalsUnavailable && daySales.length > 0) {
      const m = parseFloat(margin);
      if (m >= 30) {
        verdict = "Excellent! " + margin + "% margin.";
        vBg = "var(--primary-container)";
        vColor = "var(--primary)";
      } else if (m >= 15) {
        verdict = "Good day! " + margin + "% margin.";
        vBg = "var(--primary-container)";
        vColor = "var(--primary)";
      } else {
        verdict = "Decent. " + margin + "% margin.";
        vBg = "var(--warning-container)";
        vColor = "var(--warning)";
      }
    }
    verdictEl.style.cssText =
      "background:" +
      vBg +
      ";color:" +
      vColor +
      ";border:1px solid " +
      vColor +
      ";border-radius:var(--radius-md);padding:14px 16px;margin-bottom:14px;text-align:center;";
    verdictEl.innerHTML =
      '<div style="font-size:var(--text-lg);font-weight:600;">' + verdict + "</div>";
  }

  // Notes reset
  const notes = document.getElementById("ds-notes");
  if (notes) notes.value = "";

  // Show confirm button, hide pause button
  const confirmBtn = document.getElementById("ds-confirm-btn");
  const pauseBtn = document.getElementById("ds-pause-btn");
  if (confirmBtn) {
    confirmBtn.style.display = "block";
    confirmBtn.textContent = "Confirm Close Day";
  }
  if (pauseBtn) pauseBtn.style.display = "none";

  document.getElementById("day-summary-sheet").classList.add("open");
}

// ── CONFIRM CLOSE ────────────────────────────────────────────────────
export const confirmCloseDay = once(async function () {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    document.getElementById("day-summary-sheet")?.classList.remove("open");
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  const notes = (document.getElementById("ds-notes") || {}).value || "";
  const _dayDate = activeDay.businessDate || activeDay.business_date;
  const [items, shoeSizes, finances, sales] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
    dbAll("sales"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const closingStock = businessLedgerStockValue(items, shoeSizes);

  if (todayDateStr() !== _dayDate) {
    await loadActiveDay();
    document.getElementById("day-summary-sheet")?.classList.remove("open");
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  activeDay.status = "CLOSED";
  activeDay.closed_at = new Date().toISOString();
  activeDay.notes = notes;
  Object.assign(activeDay, _daySalesFigures(_dayDate, sales));
  activeDay.purchasesCount = purchases.count;
  activeDay.purchaseCost = purchases.value;
  activeDay.closingStockCost = closingStock.value;
  activeDay.closingStockUnknownCostCount = closingStock.unknownCostCount;

  await dbPut("business_days", activeDay);
  document.getElementById("day-summary-sheet").classList.remove("open");
  clearDayTabLocks();
  updateDayBanner();
  renderDaySessionsList();
  renderDashboard();
  renderDayState();
  toast("Day closed. You can open it again from Finances.", "ok");
  scheduleSync();
});

// cancelCloseDay: handled by day reconciliation flow below

window.closeDay = closeDay;

// ── openDay: existing logic + advance to opening form ────────────
// Wrap the existing openDay to also advance the state
const _origOpenDay = openDay;
openDay = async function () {
  await _origOpenDay();
  const today = todayDateStr();
  const data = _getDayRecon(today);
  if (!data) {
    _saveDayRecon(today, { step: "opening_form", date: today });
  }
  renderDayState(); // resets the opening form to 0 as part of showing it
};
window.openDay = openDay;

// Imported variables are read-only, so other modules change these through setters.
export function setActiveDay(value) {
  activeDay = value;
  return value;
}
