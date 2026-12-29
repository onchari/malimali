// Day banner, live cash-flow figures and transaction list.

import {
  escapeHtml,
  fmt,
  fmtFullDate,
  fmtTime,
  todayDateStr,
} from "../core/format.js";
import { dbAll } from "../db/store.js";
import { _historySaleDate } from "../sales/history-range.js";
import {
  businessLedgerAccountEffect,
  businessLedgerStockPurchaseSummary,
} from "../finance/ledger-model.js";
import { buildBusinessLedgerData } from "../finance/ledger-data.js";
import {
  businessLedgerCashMovementTotals,
  businessLedgerCashMovementsForDay,
} from "../finance/day-cash-flow.js";
import {
  _businessDayPaymentTotals,
  _businessDaySalesTotals,
  _saleHasPaymentMethod,
  _unknownSalesLabel,
  _profitLabel,
} from "./day-totals.js";
import { activeDay, clearDayTabLocks, isDayOpen } from "./business-day.js";
import { _getDayRecon } from "./reconciliation.js";

// ── DAY BANNER ───────────────────────────────────────────────────────
export function updateDayBanner() {
  if (!activeDay) return;
  const {
    status,
    opened_at,
    closed_at,
    auto_closed,
    reopened_count,
  } = activeDay;
  const banner = document.getElementById("day-banner");
  const icon = document.getElementById("day-banner-icon");
  const badge = document.getElementById("day-status-badge");
  const title = document.getElementById("day-banner-title");
  const sub = document.getElementById("day-banner-sub");
  const actionArea = document.getElementById("day-action-area");
  if (!banner) return;


  if (status === "OPEN") {
    const mins = opened_at
      ? Math.floor((Date.now() - new Date(opened_at)) / 60000)
      : 0;
    const dur =
      mins < 60 ? mins + "m" : Math.floor(mins / 60) + "h " + (mins % 60) + "m";
    banner.style.cssText =
      "background:var(--primary-container);border:2px solid var(--outline-variant);border-radius:var(--radius-lg);padding:24px 16px;margin-bottom:16px;text-align:center;";
    if (icon) icon.textContent = "Open";
    badge.textContent = "OPEN";
    badge.style.cssText =
      "display:inline-block;font-size:var(--text-xs);font-weight:600;font-family:var(--font);padding:4px 12px;border-radius:var(--radius-full);margin-bottom:8px;letter-spacing:normal;background:var(--primary-container);color:var(--primary);";
    title.textContent = "Business Day Open";
    title.style.color = "var(--primary)";
    if (sub)
      sub.textContent =
        "Opened " +
        fmtTime(opened_at) +
        " - " +
        dur +
        " running" +
        (reopened_count > 0 ? " - Reopened " + reopened_count + "x" : "");
    if (actionArea) actionArea.innerHTML = ""; // Day tab handles its own buttons now
    clearDayTabLocks();
    updateDayLiveStats();
  } else if (status === "CLOSED") {
    banner.style.cssText =
      "background:var(--warning-container);border:2px solid var(--outline-variant);border-radius:var(--radius-lg);padding:24px 16px;margin-bottom:16px;text-align:center;";
    if (icon) icon.textContent = "Closed";
    badge.textContent = "CLOSED";
    badge.style.cssText =
      "display:inline-block;font-size:var(--text-xs);font-weight:600;font-family:var(--font);padding:4px 12px;border-radius:var(--radius-full);margin-bottom:8px;letter-spacing:normal;background:var(--warning-container);color:var(--warning);";
    title.textContent = "Business Day Closed";
    title.style.color = "var(--warning)";
    if (sub)
      sub.textContent = closed_at
        ? "Closed at " +
          fmtTime(closed_at) +
          (auto_closed ? " - auto" : "") +
          (reopened_count > 0
            ? " - Opened " + (reopened_count + 1) + "x today"
            : "") +
          " - Tap to reopen"
        : "Tap Open Day to begin - " + fmtFullDate(todayDateStr());
    if (actionArea) actionArea.innerHTML = "";
    clearDayTabLocks();
    updateDayLiveStats();
  } else if (status === "LOCKED") {
    banner.style.cssText =
      "background:var(--surface-container);border:2px solid var(--outline-variant);border-radius:var(--radius-lg);padding:24px 16px;margin-bottom:16px;text-align:center;";
    if (icon) icon.textContent = "Locked";
    badge.textContent = "LOCKED";
    badge.style.cssText =
      "display:inline-block;font-size:var(--text-xs);font-weight:600;font-family:var(--font);padding:4px 12px;border-radius:var(--radius-full);margin-bottom:8px;letter-spacing:normal;background:var(--surface-container);color:var(--on-surface-variant);";
    title.textContent = "Archived Day";
    title.style.color = "var(--on-surface-variant)";
    if (sub)
      sub.textContent =
        fmtFullDate(activeDay.businessDate || activeDay.business_date) +
        " - archived";
    if (actionArea) actionArea.innerHTML = "";
    clearDayTabLocks();
    updateDayLiveStats();
  }
}

// ── LIVE STATS - full cash flow summary ─────────────────────────────
export async function updateDayLiveStats() {
  // Always the real calendar date - same as the Dashboard's "Today" filter -
  // so these live figures never drift out of sync with it. (activeDay.businessDate
  // can lag behind if the app stays open across midnight without a reload.)
  const today = todayDateStr();
  const [sales, fins, customerTransactions] = await Promise.all([
    dbAll("sales"),
    dbAll("finances"),
    dbAll("customer_txns"),
  ]);
  const ledgerEntries = buildBusinessLedgerData(
    fins,
    sales,
    customerTransactions,
  ).entries;
  const dayLedgerEntries = ledgerEntries.filter(
    (entry) => (entry.date || "").slice(0, 10) === today,
  );
  const cashFlows = businessLedgerCashMovementTotals(
    businessLedgerCashMovementsForDay(ledgerEntries, today),
  );

  // Filter to today
  const daySales = sales.filter((s) => _historySaleDate(s) === today);
  const dayFins = fins.filter(
    (e) => (e.date || (e.createdAt || "").split("T")[0]).slice(0, 10) === today,
  );

  // ── Sales split by payment method ──────────────────────────
  const cashSales = daySales.filter((s) => _saleHasPaymentMethod(s, "cash"));
  const mpesaSales = daySales.filter((s) => _saleHasPaymentMethod(s, "mpesa"));
  const dayTotals = _businessDaySalesTotals(daySales);
  const cashTotals = _businessDayPaymentTotals(daySales, "cash");
  const mpesaTotals = _businessDayPaymentTotals(daySales, "mpesa");
  const tillTotals = _businessDayPaymentTotals(daySales, "till");
  const tillSales = daySales.filter((s) => _saleHasPaymentMethod(s, "till"));
  const cashRev = cashTotals.revenue;
  const mpesaRev = mpesaTotals.revenue;
  const tillRev = tillTotals.revenue;
  const totalRev = dayTotals.revenue;
  const totalProf = dayTotals.profit;
  const revenueUnavailable = dayTotals.unknownRevenue > 0;
  const profitUnavailable = dayTotals.unknownProfit > 0;
  const margin =
    revenueUnavailable || profitUnavailable
      ? null
      : totalRev > 0
        ? (totalProf / totalRev) * 100
        : 0;
  const salesCount = daySales.length;

  // ── Finance entries today ──────────────────────────────────
  const sumDayTypes = (types) =>
    dayLedgerEntries
      .filter((entry) => types.includes(entry.ledgerType))
      .reduce((total, entry) => total + (entry.reversalOf ? -1 : 1) * Math.abs(entry.amount || 0), 0);
  const injected = sumDayTypes(["injection", "investment"]);
  const purchases = businessLedgerStockPurchaseSummary(fins, today);
  const stockBought = purchases.value;
  const expenses = sumDayTypes(["expense", "wages", "rent", "damages"]);
  const withdrawn = sumDayTypes(["withdrawal", "personal_usage"]);

  // ── Cash position ──────────────────────────────────────────
  const opening = _getDayRecon(today)?.opening;
  const cashAtHand =
    opening == null
      ? null
      : Number(opening.cash || 0) +
        dayLedgerEntries.reduce(
          (total, entry) => total + businessLedgerAccountEffect(entry, "cash"),
          0,
        );
  const mpesaBal =
    opening == null
      ? null
      : Number(opening.mpesa || 0) +
        dayLedgerEntries.reduce(
          (total, entry) => total + businessLedgerAccountEffect(entry, "mpesa"),
          0,
        );
  const netFlow = cashFlows.net;
  const totalIn = cashFlows.moneyIn;
  const totalOut = cashFlows.moneyOut;

  // ── Populate UI ────────────────────────────────────────────
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  const setColor = (id, c) => {
    const el = document.getElementById(id);
    if (el) el.style.color = c;
  };

  // Money In
  set(
    "day-cash-sales",
    cashTotals.unknownRevenue
      ? _unknownSalesLabel(cashTotals.unknownRevenue)
      : fmt(cashRev),
  );
  set(
    "day-cash-sales-count",
    cashSales.length + " sale" + (cashSales.length !== 1 ? "s" : ""),
  );
  set(
    "day-mpesa-sales",
    mpesaTotals.unknownRevenue
      ? _unknownSalesLabel(mpesaTotals.unknownRevenue)
      : fmt(mpesaRev),
  );
  set(
    "day-mpesa-sales-count",
    mpesaSales.length + " sale" + (mpesaSales.length !== 1 ? "s" : ""),
  );
  set(
    "day-till-sales",
    tillTotals.unknownRevenue
      ? _unknownSalesLabel(tillTotals.unknownRevenue)
      : fmt(tillRev),
  );
  set(
    "day-till-sales-count",
    tillSales.length + " sale" + (tillSales.length !== 1 ? "s" : ""),
  );
  set("day-injected", fmt(injected));
  const injEntries = dayFins.filter(
    (e) => e.type === "injection" || e.type === "investment",
  );
  set(
    "day-injected-desc",
    injEntries.length
      ? injEntries
          .map((e) => e.description || "Injection")
          .slice(0, 2)
          .join(", ")
      : "no injections today",
  );
  set("day-total-in", fmt(totalIn) + (revenueUnavailable ? " (incomplete)" : ""));
  set("day-money-in", fmt(totalIn) + (revenueUnavailable ? " (incomplete)" : ""));
  set("day-money-out", fmt(totalOut));
  // Money Out
  set("day-stock-purchased", fmt(stockBought));
  set(
    "day-stock-purchased-desc",
    purchases.count
      ? purchases.count +
          " purchase" +
          (purchases.count !== 1 ? "s" : "")
      : "no purchases today",
  );
  set("day-expenses", fmt(expenses));
  const expEntries = dayLedgerEntries.filter((entry) =>
    ["expense", "wages", "rent", "damages"].includes(entry.ledgerType),
  );
  set(
    "day-expenses-desc",
    expEntries.length
      ? expEntries.length + " expense" + (expEntries.length !== 1 ? "s" : "")
      : "no expenses today",
  );
  set("day-withdrawn", fmt(withdrawn));
  const wdEntries = dayLedgerEntries.filter((entry) =>
    ["withdrawal", "personal_usage"].includes(entry.ledgerType),
  );
  set(
    "day-withdrawn-desc",
    wdEntries.length
      ? wdEntries.length + " withdrawal" + (wdEntries.length !== 1 ? "s" : "")
      : "none today",
  );
  set("day-total-out", fmt(totalOut));

  // Cash position
  set(
    "day-cash-at-hand",
    cashAtHand == null
      ? "Record opening balance"
      : (cashAtHand >= 0 ? "" : "-") + fmt(Math.abs(cashAtHand)),
  );
  set(
    "day-mpesa-balance",
    mpesaBal == null ? "Record opening balance" : fmt(mpesaBal),
  );
  set(
    "day-net-flow",
    (netFlow >= 0 ? "+" : "") +
      fmt(netFlow) +
      (revenueUnavailable ? " (incomplete)" : ""),
  );
  setColor(
    "day-cash-at-hand",
    cashAtHand == null
      ? "var(--on-surface-variant)"
      : cashAtHand >= 0
        ? "var(--primary)"
        : "var(--error)",
  );
  setColor("day-net-flow", netFlow >= 0 ? "var(--primary)" : "var(--error)");
  const netEl = document.getElementById("day-net-flow");
  if (netEl && netEl.closest) {
    const wrap = netEl.closest('div[style*="green-light"]');
    if (wrap)
      wrap.style.background =
        netFlow >= 0 ? "var(--primary-container)" : "var(--error-container)";
  }

  // Sales breakdown
  set("day-sales-count", salesCount);
  set(
    "day-revenue",
    revenueUnavailable
      ? _unknownSalesLabel(dayTotals.unknownRevenue)
      : fmt(totalRev),
  );
  set(
    "day-profit",
    _profitLabel(dayTotals, fmt),
  );
  set("day-margin-pct", margin == null ? "N/A" : margin.toFixed(1) + "%");
  setColor(
    "day-margin-pct",
    margin == null
      ? "var(--on-surface-variant)"
      : margin >= 20
        ? "var(--primary)"
        : margin >= 10
          ? "var(--warning)"
          : "var(--error)",
  );

  // ── Sales + Finance transactions list ─────────────────────
  const sl = document.getElementById("day-sales-list");
  if (sl) {
    // Merge sales and finance entries into one timeline
    const txns = [
      ...daySales.map((s) => ({
        time: s.date || s.createdAt,
        type: "sale",
        label:
          (s.itemName || s.itemCode || "Sale") +
          (s.itemSize ? "  - " + s.itemSize : ""),
        sub: (s.refundOf ? "Refund, " : "") + Math.abs(s.qty || 1) + " pc" + (Math.abs(s.qty || 1) !== 1 ? "s" : ""),
        amt: s.revenue || 0,
        color: "var(--primary)",
        sign: "+",
        id: s.id,
        canVoid: true,
      })),
      ...dayFins.map((e) => {
        const isMinus =
          e.type === "expense" ||
          e.type === "withdrawal" ||
          e.type === "stock_purchase";
        const icons = {
          injection: "Inject",
          investment: "Invest",
          stock_purchase: "Stock",
          expense: "Expense",
          withdrawal: "Withdraw",
          other: "Other",
        };
        return {
          time: e.date ? e.date + "T12:00:00" : e.createdAt,
          type: "finance",
          label: (icons[e.type] || "Entry") + ": " + (e.description || e.type),
          sub: e.type.replace("_", " "),
          amt: e.amount || 0,
          color: isMinus ? "var(--error)" : "var(--primary)",
          sign: isMinus ? "-" : "+",
          id: e.id,
          canVoid: false,
        };
      }),
    ].sort((a, b) => new Date(b.time) - new Date(a.time));

    if (!txns.length) {
      sl.innerHTML = '<div class="day-empty">No transactions yet today</div>';
    } else {
      sl.innerHTML = txns
        .map(
          (t) =>
            `<div class="day-txn-row">
          <div style="flex:1;min-width:0;">
            <div class="day-txn-label">${escapeHtml(t.label)}</div>
            <div class="day-txn-sub">${t.time ? fmtTime(t.time) : ""} - ${escapeHtml(t.sub)}</div>
          </div>
          <div class="day-txn-amt" style="color:${t.color};">${t.sign}${fmt(t.amt)}</div>
          ${t.canVoid && isDayOpen() ? `<button onclick="voidSale(${t.id})" style="font-size:var(--text-xs);padding:4px 8px;background:var(--error-container);color:var(--error);border:1px solid var(--error);border-radius:var(--radius-xs);cursor:pointer;font-weight:600;flex-shrink:0;">Void</button>` : ""}
        </div>`,
        )
        .join("");
    }
  }
}
