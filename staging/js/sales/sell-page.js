// Sales page tabs, success message and refresh.

import { fmt, todayDateStr } from "../core/format.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { topSheet } from "../ui/sheets.js?build=f2f2b6aaa7da";
import { can } from "../auth/access.js?build=f2f2b6aaa7da";
import { updateHeader } from "../ui/refresh.js?build=f2f2b6aaa7da";
import {
  _activeSalesTab,
  saveLastView,
  setActiveSalesTab,
  showPage,
} from "../ui/navigation.js?build=f2f2b6aaa7da";
import { showSplash } from "../ui/splash.js?build=f2f2b6aaa7da";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js?build=f2f2b6aaa7da";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=f2f2b6aaa7da";
import { renderList } from "../inventory/stock-list.js?build=f2f2b6aaa7da";
import { renderStockMonitor } from "../inventory/stock-monitor.js?build=f2f2b6aaa7da";
import { searchSell } from "./sell-search.js?build=f2f2b6aaa7da";
import { renderHistoryPage } from "./history-page.js?build=f2f2b6aaa7da";
import { renderDashboard } from "../reports/dashboard.js?build=f2f2b6aaa7da";
import { activeDay } from "../day/business-day.js?build=f2f2b6aaa7da";
import { updateDayLiveStats } from "../day/day-view.js?build=f2f2b6aaa7da";
import { renderDaySessionsList } from "../day/past-sessions.js?build=f2f2b6aaa7da";
import { scheduleSync } from "../sync/scheduler.js?build=f2f2b6aaa7da";
import {
  MOTIVATION_STATE_KEY,
  getMotivationMessages,
} from "../settings/motivation.js?build=f2f2b6aaa7da";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=f2f2b6aaa7da";

export function showSalesTab(tab) {
  setActiveSalesTab(tab === "history" ? "history" : "sell");
  ["sell", "history"].forEach((name) => {
    const btn = document.getElementById("sales-tab-" + name);
    const slot = document.getElementById("sales-slot-" + name);
    if (btn) btn.classList.toggle("active", name === _activeSalesTab);
    if (slot) slot.classList.toggle("active", name === _activeSalesTab);
  });
  const sub = document.getElementById("sales-sub");
  if (sub) {
    sub.textContent =
      _activeSalesTab === "history"
        ? "Today and past sales records"
        : "Search inventory to sell an item";
  }
  if (_activeSalesTab === "sell") {
    renderSellPage();
    setTimeout(() => {
      const el = document.getElementById("sell-search");
      // A receipt that opened meanwhile keeps the focus.
      if (el && !topSheet()) el.focus();
    }, 150);
  } else {
    renderHistoryPage();
  }
  saveLastView();
}

function openSalesPage() {
  showSalesTab("sell");
  showPage("sell");
}
window.openSalesPage = openSalesPage;

function getSaleMotivation() {
  const messages = getMotivationMessages();
  if (!messages.length) return "";
  const today = todayDateStr();
  const year = today.slice(0, 4);
  let state = {};
  try {
    state = JSON.parse(localStorage.getItem(MOTIVATION_STATE_KEY) || "{}");
  } catch (_) {
    // Nothing usable is saved, so the default is used.
  }
  if (state.year !== year)
    state = { year, used: [], categoryCounts: {}, lastUsed: {} };
  if (!Array.isArray(state.used)) state.used = [];
  if (!state.categoryCounts || typeof state.categoryCounts !== "object")
    state.categoryCounts = {};
  if (!state.lastUsed || typeof state.lastUsed !== "object")
    state.lastUsed = {};
  const available = messages.filter((m) => !state.used.includes(m.id));
  const pool = available.length ? available : messages;
  if (!available.length) {
    state.used = [];
    state.categoryCounts = {};
  }
  const notToday = pool.filter((m) => state.lastUsed[m.id] !== today);
  const candidates = notToday.length ? notToday : pool;
  const minCount = Math.min(
    ...candidates.map((m) => state.categoryCounts[m.category] || 0),
  );
  const balanced = candidates.filter(
    (m) => (state.categoryCounts[m.category] || 0) === minCount,
  );
  const chosen =
    balanced[Math.floor(Math.random() * balanced.length)] || candidates[0];
  state.used.push(chosen.id);
  state.categoryCounts[chosen.category] =
    (state.categoryCounts[chosen.category] || 0) + 1;
  state.lastUsed[chosen.id] = today;
  localStorage.setItem(MOTIVATION_STATE_KEY, JSON.stringify(state));
  return chosen.category + ": " + chosen.text;
}

export function showSaleSuccess(profit) {
  const mayKnow = can("seeCost");
  const hasProfit = mayKnow && profit != null && Number.isFinite(Number(profit));
  showSplash("", hasProfit ? Number(profit) : 0, hasProfit ? Number(profit) : null, true);
  const msg = document.getElementById("splash-msg");
  const sub = document.getElementById("splash-sub");
  const label = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  const motivation = document.getElementById("splash-motivation");
  const lost = hasProfit && Number(profit) < 0;
  if (msg) msg.textContent = lost || !mayKnow ? "Sale saved" : "Congratulations!";
  if (label) label.textContent = lost ? "Lost" : hasProfit ? "Profit earned" : "Profit";
  if (sub) {
    sub.textContent = lost
      ? "This sale lost " + fmt(-Number(profit)) + ": it was sold below its cost."
      : hasProfit
      ? "You earned " + fmt(Number(profit)) + " from this sale."
      : !mayKnow
      ? ""
      : "Sale recorded. Profit is unavailable because the item cost is unknown.";
  }
  const profitWrap = document.getElementById("splash-profit-wrap");
  if (profitWrap) profitWrap.style.display = hasProfit ? "block" : "none";
  if (motivation) {
    motivation.textContent = getSaleMotivation();
    motivation.style.display = "block";
  }
}

/**
 * Run what follows a saved sale. If the screen fails here the sale is still
 * safe, so nobody may be told to enter it again.
 */
export async function afterSaleSaved(show) {
  try {
    await show();
  } catch (error) {
    console.error("[afterSaleSaved]", error);
    toast("The sale was saved, but the screen did not refresh. Reload the app.", "err");
  }
}

export async function refreshSalesAfterSave(refreshDaySessions = false) {
  try {
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    await renderDashboard();
    await renderStockMonitor();
    await refreshSalesViews();
    if (refreshDaySessions) await renderDaySessionsList();
    if (activeDay) updateDayLiveStats();
    updateHeader();
    scheduleSync();
  } catch (error) {
    console.error("[refreshSalesAfterSave] sale saved but refresh failed", error);
    toast(
      "Sale saved, but some views could not refresh. Reload to see the latest data.",
      "err",
    );
  }
}

export async function renderSellPage() {
  try {
    await renderList();
    await searchSell();
  } catch (e) {
    console.error("[renderSellPage]", e);
    toast("Error: " + e.message, "err");
  }
}

export async function refreshSalesViews() {
  try {
    await renderSellPage();
  } catch (_) {
    /* intentionally ignored */
  }
  try {
    await renderHistoryPage();
  } catch (_) {
    /* intentionally ignored */
  }
}

window.showSalesTab = showSalesTab;
