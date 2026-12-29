// Page routing, access guard and last-view memory.

import { showSettingsTab, _activeSettingsTab } from "../settings/tabs.js";
import { KEY_LAST_PAGE, KEY_LAST_VIEW } from "../core/config.js";
import { toast } from "./dom.js";
import { renderCategorySettings } from "../inventory/category-settings.js";
import {
  _activeInventoryTab,
  setActiveInventoryTab,
  showInventoryTab,
} from "../inventory/navigation.js";
import { _addFormIsRecord } from "../inventory/form-state.js";
import { setItemMode } from "../inventory/item-form.js";
import {
  _activeWishlistSection,
  setActiveWishlistSection,
} from "../wishlist/state.js";
import { renderWishlistSuppliers } from "../wishlist/suppliers.js";
import { showSalesTab } from "../sales/sell-page.js";
import { renderBusinessLedger } from "../finance/ledger-page.js";
import { renderDashboard } from "../reports/dashboard.js";
import { clearDayTabLocks } from "../day/business-day.js";
import { updateDayLiveStats } from "../day/day-view.js";
import { renderDaySessionsList } from "../day/past-sessions.js";
import { renderDayState } from "../day/reconciliation.js";
import { renderMotivationSettings } from "../settings/motivation.js";
import { renderUnitsSettings } from "../settings/units.js";
import { navAccessKey, userCanAccessNav } from "../auth/access.js";
import { showModule } from "../records/pages.js";
import { currentUser } from "../auth/session.js";

// ===== PAGES =====
let _operationsMounted = false;
let shownPageId = "";
export let _activeSalesTab = "sell";

export function saveLastView() {
  try {
    localStorage.setItem(
      KEY_LAST_VIEW,
      JSON.stringify({
        inventoryTab: _activeInventoryTab,
        wishlistSection:
          typeof _activeWishlistSection === "string"
            ? _activeWishlistSection
            : "list",
        salesTab: _activeSalesTab,
      }),
    );
  } catch (_) {}
}

export function restoreLastView() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_LAST_VIEW) || "{}");
    if (
      ["stock", "stock-control", "wishlist", "add"].includes(saved.inventoryTab)
    )
      setActiveInventoryTab(saved.inventoryTab);
    if (saved.inventoryTab === "monitor") setActiveInventoryTab("stock-control");
    if (
      saved.inventoryTab === "stock-control" &&
      saved.stockControlTab === "monitor"
    )
      setActiveInventoryTab("stock-control");
    else if (
      saved.inventoryTab === "stock-control" &&
      saved.stockControlTab === "wishlist"
    )
      setActiveInventoryTab("wishlist");
    if (saved.wishlistSection === "list") setActiveWishlistSection("list");
    if (["sell", "history"].includes(saved.salesTab))
      _activeSalesTab = saved.salesTab;
  } catch (_) {}
}

function mountOperationsPage() {
  if (_operationsMounted) return;
  const financesSlot = document.getElementById("ops-finances-slot");
  const dayPage = document.getElementById("page-day");
  const ledgerPage = document.getElementById("page-business-ledger");
  if (!financesSlot || !dayPage || !ledgerPage) return;

  dayPage.classList.remove("active");
  ledgerPage.classList.remove("active");
  dayPage.classList.add("op-module");
  ledgerPage.classList.add("op-module");
  financesSlot.appendChild(ledgerPage);
  financesSlot.appendChild(dayPage);
  const ledgerEntryPanel = document.getElementById("ledger-entry-panel");
  const cashFlowFormSlot = document.getElementById("day-cash-flow-form-slot");
  if (ledgerEntryPanel && cashFlowFormSlot)
    cashFlowFormSlot.appendChild(ledgerEntryPanel);
  _operationsMounted = true;
}

function showOperationsTab() {
  mountOperationsPage();
  updateDayLiveStats();
  renderDaySessionsList();
  renderDayState();
  renderBusinessLedger();
  saveLastView();
}

function resolvePageRoute(id) {
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor") {
    setActiveInventoryTab(
      id === "list" ? "stock" : id === "monitor" ? "stock-control" : id,
    );
    return "inventory";
  }
  if (id === "day" || id === "finance" || id === "business-ledger") {
    return "operations";
  }
  if (id === "history") {
    _activeSalesTab = "history";
    return "sell";
  }
  return id;
}

export function showPage(id) {
  id = resolvePageRoute(id);
  // A new page starts at its top; the same page keeps its place.
  if (id !== shownPageId) window.scrollTo(0, 0);
  shownPageId = id;
  document
    .querySelectorAll(".page")
    .forEach((p) => p.classList.remove("active"));
  document
    .querySelectorAll(".nav-btn")
    .forEach((b) => b.classList.remove("active"));
  const pageEl = document.getElementById(
    id === "item-detail"
      ? "detail-sheet"
      : "page-" + id,
  );
  if (pageEl) pageEl.classList.add("active");
  const tabId =
    id === "item-detail"
      ? navAccessKey(window._detailReturnPage || "inventory")
      : id === "sell-form"
        ? "sell"
        : id;
  const tabEl = document.getElementById("tab-" + tabId);
  if (tabEl) tabEl.classList.add("active");
  if (id === "dash") renderDashboard();
  if (id === "inventory") showInventoryTab(_activeInventoryTab);
  if (id === "operations") showOperationsTab();
  if (id === "day") {
    updateDayLiveStats();
    renderDaySessionsList();
    renderDayState();
  }
  if (id === "sell") showSalesTab(_activeSalesTab);
  if (id === "more") showModule();
  else document.querySelectorAll("[data-module-link]").forEach((b) => b.classList.remove("active"));
  if (id === "settings") {
    renderCategorySettings();
    renderUnitsSettings();
    renderMotivationSettings();
    renderWishlistSuppliers();
    showSettingsTab(_activeSettingsTab);
  }
  if (id === "add") setTimeout(() => setItemMode(_addFormIsRecord), 0);
}

// Guard: wrap showPage to enforce tab access by role
// Defined immediately after showPage so _origShowPage is available at startup
export const _origShowPage = showPage;
showPage = function (id) {
  if (!currentUser) return;
  if (!userCanAccessNav(id, currentUser)) {
    toast("Access denied", "err");
    return;
  }
  if (currentUser) localStorage.setItem(KEY_LAST_PAGE, navAccessKey(id));
  clearDayTabLocks();
  _origShowPage(id);
};

// Imported variables are read-only, so other modules change these through setters.
export function setActiveSalesTab(value) {
  _activeSalesTab = value;
  return value;
}
