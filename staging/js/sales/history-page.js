// Sales history page and filters.

import { escapeHtml, fmtN, todayDateStr } from "../core/format.js?build=8a9d7e993974";
import { dbAll } from "../db/store.js?build=8a9d7e993974";
import { UI } from "../ui/dom.js?build=8a9d7e993974";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js?build=8a9d7e993974";
import { _saleQuantity, countSales } from "./sale-values.js?build=8a9d7e993974";
import {
  _captureHistoryState,
  _histFocusedDate,
  _histLastRenderedState,
  _histNavigationStack,
  _histRenderGeneration,
  _rememberRenderedHistoryState,
  _restoreHistoryScroll,
  _updateHistoryNavigation,
  setHistFocusedDate,
  setHistNavigationStack,
  setHistRenderGeneration,
  setHistScrollToRestore,
} from "./history-state.js?build=8a9d7e993974";
import {
  _histUnavailableLabel,
  _historyFilterRange,
  _historySaleDate,
  _saleMatchesHistoryRange,
  _histPartialTotal,
} from "./history-range.js?build=8a9d7e993974";
import {
  _fmtNum,
  _histSalesTotals,
  _histTable,
  setHistSort,
} from "./history-table.js?build=8a9d7e993974";

/** What earned and sold most in the chosen period. */
function historyInsights(byDate, unknownProfit) {
  const itemTotals = {};
  Object.values(byDate).forEach((day) =>
    day.sales.forEach((s) => {
      const key = s.itemCode || s.itemName || "Item";
      if (!itemTotals[key])
        itemTotals[key] = {
          name: s.itemName || s.itemCode || "Item",
          qty: 0,
          profit: 0,
        };
      itemTotals[key].qty += _saleQuantity(s);
      itemTotals[key].profit += s.profit || 0;
    }),
  );
  const itemStats = Object.values(itemTotals);
  const bestEarning = itemStats.reduce(
    (best, item) => (item.profit > (best?.profit || -Infinity) ? item : best),
    null,
  );
  const completeBestEarning =
    unknownProfit === 0 ? bestEarning : null;
  const bestSold = itemStats.reduce(
    (best, item) => (item.qty > (best?.qty || 0) ? item : best),
    null,
  );
  const earningInsight =
    unknownProfit > 0
      ? `<div class="pr-insight-line pr-insight-earning cost-only"><span class="pr-insight-label">Top earning</span><strong>Unavailable</strong><span>${_histUnavailableLabel(unknownProfit)}</span></div>`
      : completeBestEarning
        ? `<div class="pr-insight-line pr-insight-earning cost-only"><span class="pr-insight-label">Top earning</span><strong>${escapeHtml(completeBestEarning.name)}</strong><span>${_fmtNum(completeBestEarning.profit)}</span></div>`
        : '<div class="pr-insight-line pr-insight-earning cost-only">No item earnings in this period.</div>';
  const bestSoldInsight = bestSold
    ? `<div class="pr-insight-line pr-insight-sold"><span class="pr-insight-label">Best seller</span><strong>${escapeHtml(bestSold.name)}</strong><span>${fmtN(bestSold.qty)} sold</span></div>`
    : '<div class="pr-insight-line pr-insight-sold">No item sales in this period.</div>';
  return earningInsight + bestSoldInsight;
}

/** One day in the list of days. */
function historyDayRow(date, day, { isBest, isToday }) {
  const safeId = date.replace(/\D/g, "");
  const dt = new Date(date + "T12:00:00Z");
  const label = dt.toLocaleDateString("en-GB", {
    timeZone: "Africa/Nairobi",
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const earningColor = day.unknownProfit
    ? "var(--on-surface-variant)"
    : day.profit >= 0
      ? "var(--success)"
      : "var(--error)";
  const costTotal = _histPartialTotal(_fmtNum(day.cost), day.unknownCost);
  const profitTotal = _histPartialTotal(_fmtNum(day.profit), day.unknownProfit);
  const rowCls = isToday
    ? " hist-row-today"
    : isBest
      ? " hist-row-best"
      : "";
  return `<tr class="hist-day-tr${rowCls}" data-click="expandHistDay('${safeId}')" role="button" tabindex="0" data-enter="expandHistDay('${safeId}')" style="cursor:pointer;">
  <td class="hdt-date">${label}${isBest ? " ★" : ""}</td>
  <td class="hdt-num">${countSales(day.sales)}</td>
  <td class="hdt-num">${fmtN(day.qty)}</td>
  <td class="hdt-num cost-only">${costTotal}</td>
  <td class="hdt-num">${_fmtNum(day.revenue)}</td>
  <td class="hdt-num cost-only" style="color:${earningColor};font-weight:600;">${profitTotal}</td>
  <td class="hdt-chev"><i class="fa-solid fa-chevron-right"></i></td>
</tr>`;
}

function periodTotalsRow(periodTotals) {
  const periodCost = _histPartialTotal(_fmtNum(periodTotals.buy), periodTotals.unknownCost);
  const periodProfit = _histPartialTotal(_fmtNum(periodTotals.profit), periodTotals.unknownProfit);
  return `<tr class="hist-totals-top hist-days-total-row">
      <td><strong class="hist-total-label">Totals</strong></td>
      <td>${fmtN(periodTotals.transactions)}</td>
      <td><span class="hist-total-meta">${fmtN(periodTotals.qty)} items sold</span></td>
      <td class="cost-only">${periodCost}</td>
      <td>${_fmtNum(periodTotals.sale)}</td>
      <td class="cost-only ${periodTotals.unknownProfit ? "" : periodTotals.profit >= 0 ? "hp-pos" : "hp-neg"}">${periodProfit}</td>
      <td></td>
    </tr>`;
}

async function _renderHistoryPage(generation) {
  const today = todayDateStr();
  // Ensure allItems is fresh for inventory status badges
  if (!allItems.length) setAllItems(await activeItems());

  const allSales = await dbAll("sales");
  if (generation !== _histRenderGeneration) return;

  const filterEl = UI.el("hist-period-filter");
  const filterVal = filterEl ? filterEl.value : "today";

  const customRangeEl = document.getElementById("hist-custom-range");
  const customFromEl = document.getElementById("hist-custom-from");
  const customToEl = document.getElementById("hist-custom-to");
  const historyRange = _historyFilterRange(
    filterVal,
    today,
    customFromEl?.value || "",
    customToEl?.value || "",
  );

  const byDate = {};
  allSales.forEach((s) => {
    const d = _historySaleDate(s);
    if (!_saleMatchesHistoryRange(s, historyRange, today)) return;
    if (!byDate[d]) byDate[d] = { sales: [] };
    byDate[d].sales.push(s);
  });
  Object.values(byDate).forEach((day) => {
    const totals = _histSalesTotals(day.sales);
    day.revenue = totals.sale;
    day.profit = totals.profit;
    day.cost = totals.buy;
    day.qty = totals.qty;
    day.unknownCost = totals.unknownCost;
    day.unknownProfit = totals.unknownProfit;
  });

  if (_histFocusedDate && !byDate[_histFocusedDate]) setHistFocusedDate(null);
  const isDayFocused = Boolean(_histFocusedDate);
  document
    .getElementById("sales-slot-history")
    ?.classList.toggle("hist-day-focused", isDayFocused);
  if (customRangeEl)
    customRangeEl.style.display =
      filterVal === "custom" ? "flex" : "none";

  const rangeEl = document.getElementById("hist-range-label");
  if (rangeEl) {
    rangeEl.textContent = isDayFocused
      ? new Date(_histFocusedDate + "T12:00:00Z").toLocaleDateString("en-GB", {
          timeZone: "Africa/Nairobi",
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : historyRange.label;
  }

  const datesSorted = Object.keys(byDate).sort((a, b) => b.localeCompare(a));
  const isSingleDateFilter =
    filterVal === "today" ||
    filterVal === "yesterday" ||
    (filterVal === "custom" && historyRange.from === historyRange.to);
  const recList = UI.el("hist-records-list");
  if (!recList) return;
  _updateHistoryNavigation(filterVal, isDayFocused);

  if (isDayFocused) {
    recList.innerHTML = `
      <div class="hist-focused-context">${escapeHtml(filterEl?.selectedOptions[0]?.textContent.trim() || "Selected period")}</div>
      ${_histTable(byDate[_histFocusedDate].sales)}`;
    window._histByDate = byDate;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }

  if (!datesSorted.length) {
    recList.innerHTML = `
      <div class="hist-empty-state">${escapeHtml(historyRange.message || "No sales recorded for this period.")}</div>
      ${_histTable([])}`;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  if (isSingleDateFilter) {
    recList.innerHTML = _histTable(byDate[datesSorted[0]].sales);
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  const periodTotals =
    _histSalesTotals(datesSorted.flatMap((date) => byDate[date].sales));

  // Insights are calculated from the records currently included by the filter.
  const bestRevDay = datesSorted.reduce(
    (best, d) => (byDate[d].revenue > (byDate[best]?.revenue || 0) ? d : best),
    datesSorted[0],
  );
  const insightText = historyInsights(byDate, periodTotals.unknownProfit);

  // Store byDate for click access
  window._histByDate = byDate;

  // Day table rows, newest first
  const dayRows = datesSorted
    .map((date) => historyDayRow(date, byDate[date], { isBest: date === bestRevDay && datesSorted.length > 1, isToday: date === today }))
    .join("");
  const dayCards = `<div class="hist-days-table-wrap"><table class="hist-days-table">
    <thead><tr>
      <th class="hdt-date">Date</th>
      <th class="hdt-num">Sales</th>
      <th class="hdt-num">Items</th>
      <th class="hdt-num cost-only">Buy</th>
      <th class="hdt-num">Sale</th>
      <th class="hdt-num cost-only">Profit</th>
      <th class="hdt-chev"><span class="is-screen-reader-only">Open</span></th>
    </tr></thead>
    <tbody>${periodTotalsRow(periodTotals)}${dayRows}</tbody>
  </table></div>`;
  recList.innerHTML = `
  <!-- Day list rows -->
  <div class="pr-days-list">${dayCards}</div>

  <!-- Expanded detail area -->
    <div id="hist-expanded-area" class="hist-expanded-area" style="display:none;"></div>

    <!-- Insights + export -->
    <div class="pr-insights">
      <div class="pr-insights-icon"><i class="fa-solid fa-lightbulb"></i></div>
      <div class="pr-insights-body">
        <div class="pr-insights-title">Insights</div>
        <div class="pr-insights-text">${insightText}</div>
      </div>
      <button class="pr-export-btn" data-click="exportSalesReport()">
        <i class="fa-solid fa-download"></i> Export Report
      </button>
    </div>

    </div>`;

  _rememberRenderedHistoryState();
  _restoreHistoryScroll();
}

export async function renderHistoryPage() {
  const generation = setHistRenderGeneration(_histRenderGeneration + 1);
  const recList = UI.el("hist-records-list");
  const filterVal =
    document.getElementById("hist-period-filter")?.value || "today";
  _updateHistoryNavigation(filterVal, Boolean(_histFocusedDate));
  window._histByDate = {};
  if (recList)
    recList.innerHTML =
      '<div class="hist-loading-state" role="status">Loading sales…</div>';
  try {
    await _renderHistoryPage(generation);
  } catch (error) {
    if (generation !== _histRenderGeneration) return;
    console.error("[renderHistoryPage]", error);
    if (recList)
      recList.innerHTML = `
        <div class="hist-error-state" role="alert">
          <span>Sales could not be loaded. Check your connection and try again.</span>
          <button type="button" data-click="renderHistoryPage()">Retry</button>
        </div>`;
  }
}

window.renderHistoryPage = renderHistoryPage;

function expandHistDay(safeId) {
  const date = safeId.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
  focusHistoryDay(date);
}
window.expandHistDay = expandHistDay;

function focusHistoryDay(date) {
  if (!(window._histByDate || {})[date]) return;
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.focusedDate !== date)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  setHistFocusedDate(date);
  setHistScrollToRestore(null);
  renderHistoryPage();
}
window.focusHistoryDay = focusHistoryDay;

function historyBack() {
  const previous = _histNavigationStack.pop();
  if (!previous) {
    setHistFocusedDate(null);
    renderHistoryPage();
    return;
  }
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = previous.filter;
  if (customFrom) customFrom.value = previous.customFrom;
  if (customTo) customTo.value = previous.customTo;
  setHistFocusedDate(previous.focusedDate);
  setHistSort({ ...previous.sort });
  setHistScrollToRestore(previous.scrollY);
  renderHistoryPage();
}
window.historyBack = historyBack;
window.returnToHistoryFilter = historyBack;

function showTodaySalesHistory() {
  setHistNavigationStack([]);
  setHistFocusedDate(null);
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = "today";
  if (customFrom) customFrom.value = "";
  if (customTo) customTo.value = "";
  setHistSort({ key: "date", dir: -1 });
  setHistScrollToRestore(0);
  renderHistoryPage();
}
window.showTodaySalesHistory = showTodaySalesHistory;

function changeSalesHistoryFilter(filterValue) {
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.filter !== filterValue)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  setHistFocusedDate(null);
  const filter = document.getElementById("hist-period-filter");
  if (filter) filter.value = filterValue;
  setHistScrollToRestore(0);
  renderHistoryPage();
}
window.changeSalesHistoryFilter = changeSalesHistoryFilter;

function changeSalesCustomRange() {
  const previous = _histLastRenderedState || _captureHistoryState();
  const customFrom = document.getElementById("hist-custom-from")?.value || "";
  const customTo = document.getElementById("hist-custom-to")?.value || "";
  if (
    previous.customFrom !== customFrom ||
    previous.customTo !== customTo
  )
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  setHistFocusedDate(null);
  setHistScrollToRestore(0);
  renderHistoryPage();
}
window.changeSalesCustomRange = changeSalesCustomRange;

function collapseHistDay() {
  historyBack();
}
window.collapseHistDay = collapseHistDay;

function toggleHistDay(safeId) {
  expandHistDay(safeId);
}
window.toggleHistDay = toggleHistDay;
