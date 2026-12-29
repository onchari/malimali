// Refreshes screens after remote changes.

import { currentUser } from "../auth/session.js";
import { updateHeader } from "../ui/refresh.js";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js";
import { enrichShoeItems } from "../inventory/shoe-sizes.js";
import { _activeInventoryTab } from "../inventory/navigation.js";
import { renderList } from "../inventory/stock-list.js";
import { renderStockMonitor } from "../inventory/stock-monitor.js";
import { renderWishlistPage } from "../wishlist/page.js";
import { refreshSalesViews } from "../sales/sell-page.js";
import { searchSell } from "../sales/sell-search.js";
import { renderDashboard } from "../reports/dashboard.js";
import { renderDaySessionsList } from "../day/past-sessions.js";
import { renderDayState } from "../day/reconciliation.js";
import { updateSyncDot } from "./status.js";

// Debounce timer — prevents rapid-fire re-renders from multiple listener events
let _refreshTimer = null;
let _refreshPending = false;

/**
 * Debounced refresh — waits 600 ms after the last call, then refreshes
 * only what the user can actually see (active page). This eliminates
 * flickering caused by the heartbeat + multiple listeners firing together.
 */
export function _refreshAllViews() {
  _refreshPending = true;
  clearTimeout(_refreshTimer);
  _refreshTimer = setTimeout(_doRefresh, 600);
}
window._refreshAllViews = _refreshAllViews;

async function _doRefresh() {
  if (!_refreshPending) return;
  _refreshPending = false;
  if (!currentUser) return;
  try {
    // Always refresh data model
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    // Always refresh lightweight always-visible elements
    try {
      updateHeader();
    } catch (_) {}
    try {
      renderDashboard();
    } catch (_) {}
    updateSyncDot();
    // Refresh only the currently visible page to avoid full re-render flicker
    const active = document.querySelector(".page.active");
    const pid = active ? active.id : "";
    if (pid === "page-list" || pid === "page-inventory" || pid === "page-add") {
      try {
        renderList();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "stock-control") {
      try {
        renderStockMonitor();
      } catch (_) {}
    }
    if (pid === "page-sell") {
      try {
        refreshSalesViews();
      } catch (_) {}
      try {
        searchSell();
      } catch (_) {}
    }
    if (pid === "page-operations" || pid === "page-day") {
      try {
        renderDayState();
      } catch (_) {}
      try {
        renderDaySessionsList();
      } catch (_) {}
    }
    if (pid === "page-wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
  } catch (e) {
    console.warn("[SYNC] refresh error:", e.message);
  }
}
