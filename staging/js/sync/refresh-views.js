// Refreshes screens after remote changes.

import { currentUser } from "../auth/session.js?build=3d98d81207b7";
import { updateHeader } from "../ui/refresh.js?build=3d98d81207b7";
import {
  allItems,
  setAllItems,
  activeItems,
} from "../inventory/catalog-state.js?build=3d98d81207b7";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=3d98d81207b7";
import { _activeInventoryTab } from "../inventory/navigation.js?build=3d98d81207b7";
import { renderList } from "../inventory/stock-list.js?build=3d98d81207b7";
import { renderStockMonitor } from "../inventory/stock-monitor.js?build=3d98d81207b7";
import { renderWishlistPage } from "../wishlist/page.js?build=3d98d81207b7";
import { refreshSalesViews } from "../sales/sell-page.js?build=3d98d81207b7";
import { renderDashboard } from "../reports/dashboard.js?build=3d98d81207b7";
import { renderDaySessionsList } from "../day/past-sessions.js?build=3d98d81207b7";
import { renderDayState } from "../day/reconciliation.js?build=3d98d81207b7";
import { updateSyncDot } from "./status.js?build=3d98d81207b7";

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

function viewsOf(page) {
  if (page === "page-dash") return [renderDashboard];
  if (page === "page-sell") return [refreshSalesViews];
  if (page === "page-operations" || page === "page-day") return [renderDayState, renderDaySessionsList];
  if (page === "page-wishlist") return [renderWishlistPage];
  if (page === "page-inventory" && _activeInventoryTab === "wishlist") return [renderList, renderWishlistPage];
  if (page === "page-inventory" && _activeInventoryTab === "stock-control") return [renderList, renderStockMonitor];
  if (["page-list", "page-inventory", "page-add"].includes(page)) return [renderList];
  return [];
}

async function _doRefresh() {
  if (!_refreshPending) return;
  _refreshPending = false;
  if (!currentUser) return;
  try {
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    updateHeader();
    updateSyncDot();
    // Only what is on the screen: every other page is drawn when it is opened.
    for (const draw of viewsOf(document.querySelector(".page.active")?.id)) {
      try {
        await draw();
      } catch (error) {
        // One view that fails must not stop the others.
        console.error("[SYNC] a view did not refresh:", error);
      }
    }
  } catch (e) {
    console.warn("[SYNC] refresh error:", e.message);
  }
}
