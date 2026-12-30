// Dashboard: money, sales and stock at a glance.

import { escapeHtml, fmt, fmtN, fmtTime, todayDateStr } from "../core/format.js?build=f2f2b6aaa7da";
import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { showPage } from "../ui/navigation.js?build=f2f2b6aaa7da";
import { refreshNotices } from "../ui/notice-menu.js?build=f2f2b6aaa7da";
import { stockElsewhere } from "../records/transfers.js?build=f2f2b6aaa7da";
import { loadStockLevels } from "../inventory/stock-levels.js?build=f2f2b6aaa7da";
import { showInventoryTab } from "../inventory/navigation.js?build=f2f2b6aaa7da";
import { showWishlistSection } from "../wishlist/page.js?build=f2f2b6aaa7da";
import { renderPurchaseBudget } from "../wishlist/purchase-budget.js?build=f2f2b6aaa7da";
import { activeDay } from "../day/business-day.js?build=f2f2b6aaa7da";
import { showSalesTab } from "../sales/sell-page.js?build=f2f2b6aaa7da";
import {
  _historyDateOffset,
  _historyFilterRange,
  _historySaleDate,
} from "../sales/history-range.js?build=f2f2b6aaa7da";
import { setHistFocusedDate } from "../sales/history-state.js?build=f2f2b6aaa7da";
import { _saleQuantity, countSales } from "../sales/sale-values.js?build=f2f2b6aaa7da";
import { entriesBetween, loadBooks, profitOf } from "../finance/books.js?build=f2f2b6aaa7da";
import { BUSINESS_LEDGER_ACCOUNTS } from "../finance/ledger-config.js?build=f2f2b6aaa7da";
import {
  _businessDaySalesTotals,
  _unknownSalesLabel,
  _profitLabel,
} from "../day/day-totals.js?build=f2f2b6aaa7da";

// ── Dashboard period state ──────────────────────────────────
let _dashPeriod = "today";

export function dashSetPeriod(p) {
  _dashPeriod = p;
  document
    .querySelectorAll('[id^="dash-period-"]')
    .forEach((b) => b.classList.remove("active"));
  const btn = document.getElementById("dash-period-" + p);
  if (btn) btn.classList.add("active");
  renderDashboard();
}

function _dashDateRange() {
  const today = todayDateStr();
  if (_dashPeriod === "today") return { from: today, to: today };
  if (_dashPeriod === "week") return _historyFilterRange("week", today, "", "");
  if (_dashPeriod === "month")
    return _historyFilterRange("month", today, "", "");
  return { from: null, to: null };
}

function _dashPeriodLabel() {
  return (
    { today: "Today", week: "This week", month: "This month", all: "All time" }[
      _dashPeriod
    ] || "Period"
  );
}

function _dashPrevDateRange() {
  const today = todayDateStr();
  if (_dashPeriod === "today") {
    const yesterday = _historyDateOffset(today, -1);
    return { from: yesterday, to: yesterday };
  }
  if (_dashPeriod === "week")
    return _historyFilterRange("prev_week", today, "", "");
  if (_dashPeriod === "month")
    return _historyFilterRange("prev_month", today, "", "");
  return { from: null, to: null };
}

function _filterSalesByRange(allSales, range) {
  if (!range || !range.from) return allSales;
  return allSales.filter((s) => {
    const date = _historySaleDate(s);
    return date && date >= range.from && date <= range.to;
  });
}

export function goDashNav(target) {
  if (target === "stock") {
    showPage("inventory");
    showInventoryTab("stock");
    return;
  }
  if (target === "alerts") {
    showPage("inventory");
    showInventoryTab("stock-control");
    return;
  }
  if (target === "finances") {
    showPage("operations");
    return;
  }
  if (target === "wishlist") {
    showPage("inventory");
    showInventoryTab("wishlist");
    if (typeof showWishlistSection === "function") showWishlistSection("list");
    return;
  }
  if (target === "itemsSold") {
    const filterEl = document.getElementById("hist-period-filter");
    if (filterEl) filterEl.value = _dashPeriod;
    setHistFocusedDate(null);
    showPage("sell");
    showSalesTab("history");
  }
}
window.goDashNav = goDashNav;

/** Open one day of the sales history, from the sales calendar. */
window.openCalendarDay = (date) => {
  document.getElementById("hist-period-filter").value = "all";
  setHistFocusedDate(date);
  showPage("history");
};

/** One summary figure. Every figure on the dashboard uses this. */
function statTile({ icon, label, value, note, tone, target }) {
  const tag = target ? "button" : "div";
  return `<${tag} class="stat${tone ? " is-" + tone : ""}"${target ? ` type="button" data-click="goDashNav('${target}')"` : ""}>
    <span class="stat-label"><i class="fa-solid fa-${icon}" aria-hidden="true"></i>${escapeHtml(label)}</span>
    <span class="stat-value">${escapeHtml(value)}</span>
    ${note ? `<span class="stat-note">${escapeHtml(note)}</span>` : ""}
  </${tag}>`;
}

function setHtml(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function emptyRow(icon, title, note) {
  return `<div class="empty-state"><i class="fa-solid fa-${icon}" aria-hidden="true"></i><strong>${title}</strong><span>${note}</span></div>`;
}

const ACCOUNT_LOOK = {
  cash: ["money-bill-wave", "Cash at hand"],
  mpesa: ["mobile-screen", "M-Pesa"],
  till: ["cash-register", "Till"],
  bank: ["building-columns", "Bank"],
};

function renderMoney(ledger) {
  const tiles = [
    statTile({
      icon: "wallet",
      label: "Available funds",
      value: fmt(ledger.currentBalance),
      note: "Cash + M-Pesa + Till. Not profit.",
      tone: "lead",
      target: "finances",
    }),
  ];
  for (const account of Object.keys(BUSINESS_LEDGER_ACCOUNTS)) {
    const look = ACCOUNT_LOOK[account];
    if (!look) continue;
    const amount = ledger.accountBalances[account];
    tiles.push(
      statTile({
        icon: look[0],
        label: look[1],
        value: fmt(amount),
        note: account === "bank" ? "Counted separately" : "",
        tone: amount < 0 ? "error" : "",
      }),
    );
  }
  setHtml("dash-money", tiles.join(""));
}

function salesTrend(allSales, totals) {
  if (_dashPeriod === "all" || totals.unknownRevenue) return "";
  const previous = _businessDaySalesTotals(
    _filterSalesByRange(allSales, _dashPrevDateRange()),
  );
  if (previous.unknownRevenue || !(previous.revenue > 0)) return "";
  const change = ((totals.revenue - previous.revenue) / previous.revenue) * 100;
  return (
    (change >= 0 ? "↑ " : "↓ ") + Math.abs(change).toFixed(0) + "% on the period before"
  );
}

function renderSales(allSales, sales, today, profit) {
  const totals = _businessDaySalesTotals(sales);
  const todaySales = allSales.filter((sale) => _historySaleDate(sale) === today);
  const todayTotals = _businessDaySalesTotals(todaySales);
  const revenue = (group) =>
    group.unknownRevenue ? _unknownSalesLabel(group.unknownRevenue) : fmt(group.revenue);
  const margin =
    totals.unknownRevenue || totals.unknownProfit || !(totals.revenue > 0)
      ? ""
      : ((totals.profit / totals.revenue) * 100).toFixed(1).replace("-", "−") + "% margin";
  const period = _dashPeriodLabel();
  setHtml(
    "dash-sales",
    [
      statTile({
        icon: "chart-line",
        label: "Total sales · " + period.toLowerCase(),
        value: revenue(totals),
        note: [salesTrend(allSales, totals), fmtN(countSales(sales)) + " sales"].filter(Boolean).join(" · "),
        target: "itemsSold",
      }),
      _dashPeriod === "today" ? "" : statTile({
        icon: "calendar-day",
        label: "Today's sales",
        value: revenue(todayTotals),
        note:
          fmtN(countSales(todaySales)) + " sales" +
          (todaySales.length ? " · " + _profitLabel(todayTotals, fmt) + " on sales" : ""),
      }),
      statTile({
        icon: "arrow-trend-up",
        label: "Profit on sales · " + period.toLowerCase(),
        value: _profitLabel(totals, fmt),
        note: margin,
      }),
      statTile({
        icon: "scale-balanced",
        label: "Profit after costs · " + period.toLowerCase(),
        value: _profitLabel({ ...totals, profit: profit.afterCosts }, fmt),
        note: "Less expenses, lost stock and money short",
        target: "finances",
      }),
      statTile({
        icon: "bag-shopping",
        label: "Items sold",
        value: fmtN(totals.itemsSold),
        note: !sales.length
          ? period
          : totals.unknownRevenue
            ? "Average unavailable"
            : "Average " + fmt(totals.revenue / sales.length) + " per sale",
      }),
    ].join(""),
  );
}

function renderStock(levels, ledger, elsewhere, wishes) {
  setHtml(
    "dash-stock",
    [
      statTile({
        icon: "coins",
        label: "Stock cost",
        value: fmt(ledger.stockValue),
        note: ledger.unknownStockCostCount
          ? fmtN(ledger.unknownStockCostCount) + " pieces without a buying price"
          : elsewhere
            ? "Includes " + fmt(elsewhere) + " at other stores"
            : "Buying cost of stock on hand",
      }),
      statTile({
        icon: "boxes-stacked",
        label: "Total products",
        value: fmtN(levels.items.length),
        target: "stock",
      }),
      statTile({
        icon: "triangle-exclamation",
        label: "Low stock",
        value: fmtN(levels.low.length),
        tone: levels.low.length ? "warning" : "",
        target: "stock",
      }),
      statTile({
        icon: "box-open",
        label: "Out of stock",
        value: fmtN(levels.out.length),
        note: levels.sizesOut ? "+ " + fmtN(levels.sizesOut) + (levels.sizesOut === 1 ? " shoe size" : " shoe sizes") : "",
        tone: levels.out.length ? "error" : "",
        target: "alerts",
      }),
      statTile({
        icon: "calendar-check",
        label: "Business day",
        value: !activeDay ? "Not opened" : String(activeDay.status || "OPEN").toLowerCase().replace(/^./, (letter) => letter.toUpperCase()),
        note: activeDay ? "" : "Count your opening money",
        tone: activeDay ? "" : "warning",
        target: "finances",
      }),
      statTile({
        icon: "heart",
        label: "Wishlist",
        value: fmtN(wishes),
        note: "Items to buy",
        target: "wishlist",
      }),
    ].join(""),
  );
}

/** Bars for the chart: 7 days, 30 days, or 12 months for "All time". */
function chartBuckets(today) {
  if (_dashPeriod === "all") {
    const [year, month] = today.split("-").map(Number);
    return Array.from({ length: 12 }, (_, i) => {
      const date = new Date(Date.UTC(year, month - 12 + i, 1));
      return {
        key: date.toISOString().slice(0, 7),
        label: date.toLocaleDateString("en-GB", { timeZone: "UTC", month: "short" }),
      };
    });
  }
  const days = _dashPeriod === "month" ? 30 : 7;
  return Array.from({ length: days }, (_, i) => {
    const key = _historyDateOffset(today, i - days + 1);
    const date = new Date(key + "T12:00:00Z");
    return {
      key,
      label: date.toLocaleDateString("en-GB", days === 7 ? { timeZone: "UTC", weekday: "short" } : { timeZone: "UTC", day: "numeric", month: "short" }),
    };
  });
}

function renderSalesChart(allSales, today) {
  const buckets = chartBuckets(today);
  const groups = new Map(buckets.map((bucket) => [bucket.key, []]));
  for (const sale of allSales) {
    const date = String(_historySaleDate(sale) || "");
    (groups.get(date) || groups.get(date.slice(0, 7)))?.push(sale);
  }
  const totals = buckets.map((bucket) => _businessDaySalesTotals(groups.get(bucket.key)));
  const values = totals.map((total) => Math.max(0, total.revenue));
  const highest = Math.max(...values);
  const title = document.getElementById("dash-chart-title");
  if (title)
    title.textContent =
      "Sales, last " + (buckets.length === 12 ? "12 months" : buckets.length + " days");
  const total = document.getElementById("dash-chart-total");
  if (total)
    total.textContent = highest
      ? fmt(values.reduce((sum, value) => sum + value, 0)) +
        (totals.some((entry) => entry.unknownRevenue) ? " (partial)" : "")
      : "";
  if (!highest) {
    setHtml("dash-chart", emptyRow("chart-column", "No sales yet", "Sales will show here as you record them."));
    return;
  }
  const labelEvery = buckets.length > 12 ? 7 : 1;
  setHtml(
    "dash-chart",
    `<div class="bar-chart${buckets.length > 12 ? " is-dense" : ""}" role="list">${buckets
      .map((bucket, i) => {
        const text = bucket.label + ": " + fmt(values[i]);
        const labelled = (buckets.length - 1 - i) % labelEvery === 0;
        return `<div class="bar" role="listitem" tabindex="0" aria-label="${escapeHtml(text)}" data-tip="${escapeHtml(text)}">
          <span class="bar-track"><span class="bar-fill" style="height:${((values[i] / highest) * 100).toFixed(1)}%"></span></span>
          <span class="bar-label">${labelled ? escapeHtml(bucket.label) : ""}</span></div>`;
      })
      .join("")}</div>`,
  );
}

function renderTopSellers(sales) {
  const totals = new Map();
  for (const sale of sales) {
    const name = sale.itemName || sale.itemCode || "Item";
    totals.set(name, (totals.get(name) || 0) + _saleQuantity(sale));
  }
  const top = [...totals].filter((entry) => entry[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 5);
  setHtml(
    "dash-top",
    top.length
      ? top
          .map(
            ([name, qty]) => `<div class="rank-row"><span class="rank-name">${escapeHtml(name)}</span><span class="rank-value">${fmtN(qty)}</span>
          <span class="rank-track"><span style="width:${((qty / top[0][1]) * 100).toFixed(1)}%"></span></span></div>`,
          )
          .join("")
      : emptyRow("ranking-star", "Nothing sold in this period", "Choose another period above."),
  );
}

const shortDate = (value) => {
  const date = new Date(value || 0);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", day: "numeric", month: "short" });
};

function listRow({ title, note, amount, tone, action }) {
  const tag = action ? "button" : "div";
  return `<${tag} class="list-row"${action ? ` type="button" data-click="${action}"` : ""}>
    <span class="list-main"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(note)}</small></span>
    <span class="list-amount${tone ? " is-" + tone : ""}">${escapeHtml(amount)}</span></${tag}>`;
}

function renderRecent(allSales, ledger) {
  const newest = (a, b) => b.at - a.at || (b.sale.id || 0) - (a.sale.id || 0);
  const sales = allSales.map((sale) => ({ sale, at: Date.parse(sale.date) || 0 })).sort(newest).slice(0, 6).map(({ sale }) => sale);
  setHtml(
    "dash-recent-sales",
    sales.length
      ? sales
          .map((sale) =>
            listRow({
              title: (sale.itemName || sale.itemCode || "Item") + (sale.itemSize ? " · Size " + sale.itemSize : ""),
              note: `${shortDate(sale.date)}, ${fmtTime(sale.date)} · ${fmtN(_saleQuantity(sale))} pcs`,
              amount: fmt(sale.revenue || 0),
              action: `openSaleDetail(${Number(sale.id)})`,
            }),
          )
          .join("")
      : emptyRow("receipt", "No sales yet", "Record your first sale to see it here."),
  );
  const moves = ledger.entries.filter((entry) => Number(entry.cashEffect)).slice(0, 6);
  setHtml(
    "dash-recent-moves",
    moves.length
      ? moves
          .map((entry) => {
            const effect = Number(entry.cashEffect);
            return listRow({
              title: entry.label || "Money movement",
              note: [shortDate(entry.date), BUSINESS_LEDGER_ACCOUNTS[entry.account], entry.description].filter(Boolean).join(" · "),
              amount: (effect > 0 ? "+ " : "− ") + fmt(Math.abs(effect)),
              tone: effect > 0 ? "in" : "out",
            });
          })
          .join("")
      : emptyRow("right-left", "No money movements yet", "Sales, expenses and deposits show here."),
  );
}

export async function renderDashboard() {
  await renderPurchaseBudget();
  try {
    const [ledger, levels, elsewhere, wishlist] = await Promise.all([loadBooks(), loadStockLevels(), stockElsewhere(), dbAll("wishlist")]);
    const allSales = ledger.sales;
    const today = todayDateStr();
    const range = _dashDateRange();
    const sales = _filterSalesByRange(allSales, range);
    const profit = profitOf(entriesBetween(ledger.entries, range));
    renderMoney(ledger);
    renderSales(allSales, sales, today, profit);
    renderStock(levels, ledger, elsewhere, wishlist.filter((wish) => wish.status !== "stocked").length);
    renderSalesChart(allSales, today);
    renderTopSellers(sales);
    renderRecent(allSales, ledger);
    refreshNotices();
  } catch (error) {
    console.error("[dashboard]", error);
    setHtml(
      "dash-money",
      `<div class="error-state" role="alert"><strong>The dashboard could not load</strong><span>${escapeHtml(error.message || "Unknown error")}</span><button type="button" class="btn" data-click="showPage('dash')">Try again</button></div>`,
    );
  }
}

// renderSummary removed - content merged into renderDashboard
export function renderSummary() {
  renderDashboard();
}
