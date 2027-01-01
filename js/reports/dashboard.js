// Dashboard: money, sales and stock at a glance.

import { escapeHtml, fmt, fmtN, fmtTime, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { showPage } from "../ui/navigation.js";
import { refreshNotices } from "../ui/notice-menu.js";
import { stockElsewhere } from "../records/transfers.js";
import { loadStockLevels } from "../inventory/stock-levels.js";
import { showInventoryTab } from "../inventory/navigation.js";
import { showWishlistSection } from "../wishlist/page.js";
import { renderPurchaseBudget } from "../wishlist/purchase-budget.js";
import { activeDay } from "../day/business-day.js";
import { syncStatusNow } from "../settings/sync-status.js";
import { showSalesTab } from "../sales/sell-page.js";
import {
  _historyDateOffset,
  _historyFilterRange,
  _historySaleDate,
} from "../sales/history-range.js";
import { setHistFocusedDate } from "../sales/history-state.js";
import { _saleQuantity, countSales } from "../sales/sale-values.js";
import { entriesBetween, loadBooks, profitOf } from "../finance/books.js";
import { BUSINESS_LEDGER_ACCOUNTS } from "../finance/ledger-config.js";
import {
  _businessDaySalesTotals,
  _unknownSalesLabel,
  _profitLabel,
} from "../day/day-totals.js";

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

function dashPeriodScopeText() {
  const chartRange =
    _dashPeriod === "all"
      ? "the last 12 months"
      : _dashPeriod === "month"
        ? "the last 30 days"
        : "the last 7 days";
  return `Sales, profit and best sellers use ${_dashPeriodLabel().toLowerCase()}. The chart shows ${chartRange}. Money and stock are current.`;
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
  if (target === "customers") {
    window.openModule("customers");
    return;
  }
  if (target === "stockValue") {
    window.openModule("report-stock");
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
function statTile({ icon, label, value, note, tone, target, ledgerBalanced, stockTracking }) {
  const tag = target ? "button" : "div";
  const ledgerStatus =
    typeof ledgerBalanced === "boolean"
      ? `<span class="stat-ledger-status ${ledgerBalanced ? "is-balanced" : "is-unbalanced"}" role="img" aria-label="Ledger ${ledgerBalanced ? "balanced" : "not balanced"}" title="Ledger ${ledgerBalanced ? "balanced" : "not balanced"}"><i class="fa-solid fa-${ledgerBalanced ? "circle-check" : "circle-xmark"}" aria-hidden="true"></i></span>`
      : "";
  const stockTrackingBadge = stockTracking
    ? `<span class="stat-stock-tracking" aria-label="${stockTracking.tracked} of ${stockTracking.total} products set to Track Stock" title="${stockTracking.tracked} of ${stockTracking.total} products set to Track Stock">${stockTracking.percent}% tracked</span>`
    : "";
  return `<${tag} class="stat${tone ? " is-" + tone : ""}"${target ? ` type="button" data-click="goDashNav('${target}')"` : ""}>
    <span class="stat-label"><i class="fa-solid fa-${icon}" aria-hidden="true"></i>${escapeHtml(label)}${ledgerStatus}${stockTrackingBadge}</span>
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

function renderMoney(ledger, elsewhere, stockTracking) {
  const tiles = [
    statTile({
      icon: "scale-balanced",
      label: "Business Worth",
      value: fmt(ledger.netBusinessPosition),
      note: ledger.unknownStockCostCount
        ? "Estimate · excludes stock without a cost"
        : "Estimate · not profit",
      tone: "lead",
      target: "finances",
      ledgerBalanced: ledger.sides.difference === 0,
    }),
    statTile({
      icon: "coins",
      label: "Stock worth",
      value: fmt(ledger.stockValue),
      note: ledger.unknownStockCostCount
        ? fmtN(ledger.unknownStockCostCount) + " pieces without a cost"
        : elsewhere
          ? "Includes " + fmt(elsewhere) + " at other stores"
          : "Recorded buying cost",
      target: "stockValue",
      stockTracking,
    }),
    statTile({
      icon: "wallet",
      label: "Available funds",
      value: fmt(ledger.currentBalance),
      note: "Current cash, M-Pesa and Till",
      target: "finances",
    }),
    statTile({
      icon: "hand-holding-dollar",
      label: "Debts owed to us",
      value: fmt(ledger.customerReceivables),
      note: "Already included in Assets worth",
      target: "customers",
    }),
    statTile({
      icon: "building-columns",
      label: "Assets worth",
      value: fmt(ledger.sides.has),
      note: "Includes customer balances",
      target: "finances",
    }),
  ];
  setHtml("dash-money", tiles.join(""));

  const accounts = [];
  for (const account of Object.keys(BUSINESS_LEDGER_ACCOUNTS)) {
    const look = ACCOUNT_LOOK[account];
    if (!look) continue;
    const amount = ledger.accountBalances[account];
    accounts.push(
      statTile({
        icon: look[0],
        label: look[1],
        value: fmt(amount),
        note: account === "bank" ? "Counted separately" : "",
        tone: amount < 0 ? "error" : "",
      }),
    );
  }
  setHtml("dash-accounts", accounts.join(""));
}

function dashboardAlerts(levels, ledger, day, sync) {
  const alerts = [];
  if (
    sync?.connected &&
    ["error", "offline", "paused", "pending"].includes(sync.state)
  )
    alerts.push({
      icon: "cloud-arrow-up",
      title: sync.title || "Sync needs attention",
      note: sync.detail || "Check the connection and waiting changes.",
      action: "openSyncPanel()",
      tone: sync.state === "pending" || sync.state === "offline" ? "warning" : "error",
    });
  if (!day || day.status !== "OPEN")
    alerts.push({
      icon: "calendar-xmark",
      title: !day ? "Business day not opened" : "Business day is " + String(day.status || "closed").toLowerCase(),
      note: "Review today's business-day session.",
      action: "goDashNav('finances')",
      tone: "warning",
    });
  if (levels.out.length)
    alerts.push({
      icon: "box-open",
      title: fmtN(levels.out.length) + " product" + (levels.out.length === 1 ? "" : "s") + " out of stock",
      note: levels.sizesOut ? fmtN(levels.sizesOut) + " additional shoe sizes are empty." : "Check the stock list.",
      action: "goDashNav('alerts')",
      tone: "error",
    });
  if (levels.low.length)
    alerts.push({
      icon: "triangle-exclamation",
      title: fmtN(levels.low.length) + " product" + (levels.low.length === 1 ? "" : "s") + " low on stock",
      note: "Review products at or below their minimum quantity.",
      action: "goDashNav('alerts')",
      tone: "warning",
    });
  if (ledger.unknownStockCostCount)
    alerts.push({
      icon: "circle-question",
      title: fmtN(ledger.unknownStockCostCount) + " pieces have no buying cost",
      note: "Stock worth and Business Worth are estimates until costs are recorded.",
      action: "goDashNav('stockValue')",
      tone: "warning",
    });
  return alerts;
}

function renderDashboardAlerts(levels, ledger, day, sync) {
  const alerts = dashboardAlerts(levels, ledger, day, sync);
  const section = document.getElementById("dash-alerts-section");
  if (section) section.hidden = alerts.length === 0;
  setHtml(
    "dash-alerts",
    alerts
      .map(
        (alert) => `<button type="button" class="dash-alert-row is-${alert.tone}" data-click="${alert.action}">
          <i class="fa-solid fa-${alert.icon}" aria-hidden="true"></i>
          <span><strong>${escapeHtml(alert.title)}</strong><small>${escapeHtml(alert.note)}</small></span>
          <span class="dash-alert-action">Review <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
        </button>`,
      )
      .join(""),
  );
}

function renderDashboardFreshness(sync) {
  const element = document.getElementById("dash-updated");
  if (!element) return;
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());
  const syncNote = !sync.connected
    ? "Local-only data"
    : sync.lastSync
      ? "Last cloud sync " + sync.lastSyncWords
      : "No successful cloud sync yet";
  element.textContent = "Dashboard refreshed at " + time + " · " + syncNote + ".";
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

function profitTrend(current, previous, currentUnknown, previousUnknown, previousSalesCount) {
  if (
    _dashPeriod === "all" ||
    !previousSalesCount ||
    currentUnknown ||
    previousUnknown
  )
    return "";
  const difference = current.afterCosts - previous.afterCosts;
  if (!difference) return "No change after costs from the previous period";
  return (difference > 0 ? "Up " : "Down ") + fmt(Math.abs(difference)) + " after costs vs previous period";
}

function renderSales(allSales, sales, today, profit, profitTrendNote) {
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
        note: [profitTrendNote, "Includes recorded expenses and stock adjustments"].filter(Boolean).join(" · "),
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

function renderStock(levels, wishes) {
  setHtml(
    "dash-stock",
    [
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
        icon: "heart",
        label: "Wishlist",
        value: fmtN(wishes),
        note: "Items to buy",
        target: "wishlist",
      }),
    ].join(""),
  );
}

function renderBusinessDay(day) {
  const open = !!day && day.status === "OPEN";
  setHtml(
    "dash-day",
    statTile({
      icon: open ? "calendar-check" : "calendar-xmark",
      label: "Business day",
      value: !day ? "Not opened" : String(day.status || "OPEN").toLowerCase().replace(/^./, (letter) => letter.toUpperCase()),
      note: open ? "Today's session is open" : "Review today's session",
      tone: open ? "" : "warning",
      target: "finances",
    }),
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
    const previousRange = _dashPrevDateRange();
    const sales = _filterSalesByRange(allSales, range);
    const profit = profitOf(entriesBetween(ledger.entries, range));
    const previousSales = _filterSalesByRange(allSales, previousRange);
    const previousTotals = _businessDaySalesTotals(previousSales);
    const previousProfit = profitOf(entriesBetween(ledger.entries, previousRange));
    const profitTrendNote = profitTrend(
      profit,
      previousProfit,
      _businessDaySalesTotals(sales).unknownProfit,
      previousTotals.unknownProfit,
      countSales(previousSales),
    );
    const sync = syncStatusNow();
    const trackedProducts = levels.items.filter((item) => !item.isRecord).length;
    const totalProducts = levels.items.length;
    const stockTracking = {
      tracked: trackedProducts,
      total: totalProducts,
      percent: totalProducts ? Math.round((trackedProducts / totalProducts) * 100) : 0,
    };
    const scope = document.getElementById("dash-period-scope");
    if (scope) scope.textContent = dashPeriodScopeText();
    renderMoney(ledger, elsewhere, stockTracking);
    renderDashboardAlerts(levels, ledger, activeDay, sync);
    renderSales(allSales, sales, today, profit, profitTrendNote);
    renderStock(levels, wishlist.filter((wish) => wish.status !== "stocked").length);
    renderBusinessDay(activeDay);
    renderSalesChart(allSales, today);
    renderTopSellers(sales);
    renderRecent(allSales, ledger);
    renderDashboardFreshness(sync);
    refreshNotices();
  } catch (error) {
    console.error("[dashboard]", error);
    const refreshed = document.getElementById("dash-updated");
    if (refreshed) refreshed.textContent = "Dashboard could not refresh.";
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
