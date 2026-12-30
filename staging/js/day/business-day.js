// The active business day: load, open, close and lock.

import { requirePermission } from "../auth/access.js?build=51b86018488d";
import { once } from "../ui/once.js?build=51b86018488d";
import {
  fmt,
  fmtFullDate,
  fmtTime,
  todayDateStr,
  money,
} from "../core/format.js?build=51b86018488d";
import { dbAdd, dbAll, dbGet, dbPut } from "../db/store.js?build=51b86018488d";
import { toast } from "../ui/dom.js?build=51b86018488d";
import { _historySaleDate } from "../sales/history-range.js?build=51b86018488d";
import { businessLedgerStockPurchaseSummary, businessLedgerStockRetailValue } from "../finance/ledger-model.js?build=51b86018488d";
import { loadBooks } from "../finance/books.js?build=51b86018488d";
import { commit } from "../db/commit.js?build=51b86018488d";
import { renderDashboard } from "../reports/dashboard.js?build=51b86018488d";
import {
  _businessDaySalesTotals,
  _unknownSalesLabel,
  _profitLabel,
} from "./day-totals.js?build=51b86018488d";
import { updateDayBanner, updateDayLiveStats } from "./day-view.js?build=51b86018488d";
import { renderDaySessionsList } from "./past-sessions.js?build=51b86018488d";
import { closeMoneyForms, dayProfitText, renderDayState, sinceClosingCount } from "./reconciliation.js?build=51b86018488d";
import { showUnfinished } from "./close-checks.js?build=51b86018488d";
import { countSales } from "../sales/sale-values.js?build=51b86018488d";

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
    const books = await loadBooks();
    return {
      openingStockCost: books.stockValue,
      openingStockUnknownCostCount: books.unknownStockCostCount,
      openingStockRetail: businessLedgerStockRetailValue(books.items, books.sizes),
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
    salesCount: countSales(sales),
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
async function reopenDay() {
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
/** The line at the top of the close-day page. `margin` is null when it cannot be known. */
function showVerdict(margin, daySales) {
  const box = document.getElementById("ds-verdict");
  if (!box) return;
  let text = "Quiet day. " + countSales(daySales) + " sales.";
  let tone = ["var(--surface-container)", "var(--on-surface-variant)"];
  if (margin === null) text = "Profit margin unavailable because some sales lack cost or price data.";
  else if (daySales.length) {
    const percent = parseFloat(margin);
    if (percent >= 15) {
      text = (percent >= 30 ? "Excellent! " : "Good day! ") + margin + "% margin.";
      tone = ["var(--primary-container)", "var(--primary)"];
    } else if (percent >= 0) {
      text = "Small margin today: " + margin + "%.";
      tone = ["var(--warning-container)", "var(--warning)"];
    } else {
      text = "Goods were sold for less than they cost. " + margin + "% margin.";
      tone = ["var(--error-container)", "var(--error)"];
    }
  }
  Object.assign(box.style, { background: tone[0], color: tone[1], border: "1px solid " + tone[1], borderRadius: "var(--radius-md)", padding: "14px 16px", marginBottom: "14px", textAlign: "center", fontSize: "var(--text-lg)", fontWeight: "600" });
  box.textContent = text.replace("-", "−");
}

/** How much of the opening stock is gone. */
function showStockMoved(closingStock) {
  const opening = activeDay.openingStockCost || 0;
  const unknown = activeDay.openingStockUnknownCostCount || closingStock.unknownCostCount;
  const percent = unknown ? null : opening > 0 ? Math.round(((opening - closingStock.value) / opening) * 100) : 0;
  const bar = document.getElementById("ds-stock-bar");
  const label = document.getElementById("ds-stock-pct-label");
  if (bar) bar.style.width = Math.max(0, Math.min(100, percent || 0)) + "%";
  if (label) label.textContent = percent == null ? "N/A" : percent + "%";
}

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
  const books = await loadBooks();
  const purchases = businessLedgerStockPurchaseSummary(books.entries, _dayDate);
  const closingStock = { value: books.stockValue, unknownCostCount: books.unknownStockCostCount };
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
      : countSales(daySales) > 0
        ? revenue / countSales(daySales)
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
  set("ds-margin", totalsUnavailable ? "N/A" : margin.replace("-", "−") + "%");
  set("ds-avg-sale", avgSale == null ? "N/A" : fmt(avgSale));
  set("ds-sales", countSales(daySales));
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

  showStockMoved(closingStock);
  showVerdict(totalsUnavailable ? null : margin, daySales);

  // Notes reset
  const notes = document.getElementById("ds-notes");
  if (notes) notes.value = "";

  // Show confirm button, hide pause button
  const confirmBtn = document.getElementById("ds-confirm-btn");
  const pauseBtn = document.getElementById("ds-pause-btn");
  if (confirmBtn) {
    confirmBtn.style.display = "block";
    confirmBtn.textContent = "Confirm close day";
  }
  if (pauseBtn) pauseBtn.style.display = "none";

  const { onSales, afterCosts } = dayProfitText(books, _dayDate);
  set("ds-profit-net", afterCosts);
  for (const [id, text] of [["ds-profit", onSales], ["ds-profit-net", afterCosts]]) {
    const box = document.getElementById(id);
    box.classList.toggle("green", !/^−/.test(text));
    box.classList.toggle("is-loss", /^−/.test(text));
  }
  await askAboutCount(_dayDate);
  await showUnfinished();
  document.getElementById("day-summary-sheet").classList.add("open");
}

/** The money was not counted, or not after the last sale: say so, and ask why it closes anyway. */
async function askAboutCount(date) {
  const { counted, since } = await sinceClosingCount(date);
  const box = document.getElementById("ds-uncounted");
  const text = !counted
    ? "The closing money was not counted today."
    : since != null
      ? fmt(Math.abs(since)) + (since < 0 ? " went out" : " came in") + " after the money was counted."
      : "";
  box.hidden = !text;
  document.getElementById("ds-uncounted-text").textContent = text;
  document.getElementById("ds-uncounted-reason").value = "";
}

window.countBeforeClosing = () => {
  window.cancelCloseDay();
  document.getElementById("day-financial-summary")?.setAttribute("open", "");
  window.dayStartOver();
};

/** Leave the summary without closing the day. */
export function cancelCloseDay() {
  document.getElementById("day-summary-sheet").classList.remove("open");
  renderDayState();
}
window.cancelCloseDay = cancelCloseDay;

// ── CONFIRM CLOSE ────────────────────────────────────────────────────
export const confirmCloseDay = once(async function () {
  if (!requirePermission("money")) return;
  if (activeDay?.status !== "OPEN") return toast("No open day to close", "err");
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
  // Looked at again: a sale may have come in while the summary was open.
  const { counted, since } = await sinceClosingCount(_dayDate);
  const uncounted = !counted || since != null;
  const reasonBox = document.getElementById("ds-uncounted-reason");
  const reason = reasonBox.value.trim();
  if (uncounted && !reason) {
    if (document.getElementById("ds-uncounted").hidden) await askAboutCount(_dayDate);
    reasonBox.focus();
    return toast("Count the money first, or say why the day closes without it", "err");
  }
  const books = await loadBooks();
  const purchases = businessLedgerStockPurchaseSummary(books.entries, _dayDate);

  if (todayDateStr() !== _dayDate) {
    await loadActiveDay();
    document.getElementById("day-summary-sheet")?.classList.remove("open");
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  try {
    const day = await commit(["business_days"], async (t) => {
      // The saved day, not this screen's copy: another phone may have counted.
      const record = await t.get("business_days", activeDay.id);
      if (record?.status !== "OPEN") throw new Error("This day was already closed");
      const closedAt = new Date().toISOString();
      Object.assign(record, _daySalesFigures(_dayDate, books.sales), {
        status: "CLOSED",
        closed_at: closedAt,
        notes,
        purchasesCount: purchases.count,
        purchaseCost: purchases.value,
        closingStockCost: books.stockValue,
        closingStockUnknownCostCount: books.unknownStockCostCount,
        uncountedReason: uncounted ? reason : "",
      });
      return t.put("business_days", record);
    });
    activeDay = day;
  } catch (error) {
    toast("The day was not closed: " + error.message, "err");
    return;
  }
  closeMoneyForms();
  document.getElementById("day-summary-sheet").classList.remove("open");
  clearDayTabLocks();
  updateDayBanner();
  renderDaySessionsList();
  renderDashboard();
  renderDayState();
  toast("Day closed. You can open it again from Finances.", "ok");
});

window.closeDay = closeDay;

/** Open today again after it was closed, starting with the opening balances. */
async function openDay() {
  if (!requirePermission("money")) return;
  await reopenDay();
  renderDayState();
}
window.openDay = openDay;

// Imported variables are read-only, so other modules change these through setters.
export function setActiveDay(value) {
  activeDay = value;
  return value;
}
