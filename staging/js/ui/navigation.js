// Page routing, access guard and last-view memory.

import { showSettingsTab, _activeSettingsTab } from "../settings/tabs.js?build=bd037c5a621a";
import { KEY_LAST_PAGE, KEY_LAST_VIEW } from "../core/config.js?build=bd037c5a621a";
import { toast } from "./dom.js?build=bd037c5a621a";
import { renderCategorySettings } from "../inventory/category-settings.js?build=bd037c5a621a";
import {
  _activeInventoryTab,
  setActiveInventoryTab,
  showInventoryTab,
} from "../inventory/navigation.js?build=bd037c5a621a";
import { _addFormIsRecord } from "../inventory/form-state.js?build=bd037c5a621a";
import { setItemMode } from "../inventory/item-form.js?build=bd037c5a621a";
import {
  _activeWishlistSection,
  setActiveWishlistSection,
} from "../wishlist/state.js?build=bd037c5a621a";
import { renderWishlistSuppliers } from "../wishlist/suppliers.js?build=bd037c5a621a";
import { showSalesTab } from "../sales/sell-page.js?build=bd037c5a621a";
import { renderBusinessLedger } from "../finance/ledger-page.js?build=bd037c5a621a";
import { renderDashboard } from "../reports/dashboard.js?build=bd037c5a621a";
import { clearDayTabLocks } from "../day/business-day.js?build=bd037c5a621a";
import { updateDayLiveStats } from "../day/day-view.js?build=bd037c5a621a";
import { renderDaySessionsList } from "../day/past-sessions.js?build=bd037c5a621a";
import { renderDayState } from "../day/reconciliation.js?build=bd037c5a621a";
import { renderMotivationSettings } from "../settings/motivation.js?build=bd037c5a621a";
import { renderUnitsSettings } from "../settings/units.js?build=bd037c5a621a";
import { navAccessKey, userCanAccessNav } from "../auth/access.js?build=bd037c5a621a";
import { showModule } from "../records/pages.js?build=bd037c5a621a";
import { currentUser } from "../auth/session.js?build=bd037c5a621a";
import { businessDetails } from "../settings/business.js?build=bd037c5a621a";
import { notePage } from "./back-button.js?build=bd037c5a621a";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=bd037c5a621a";

// ===== PAGES =====
let _operationsMounted = false;
let shownPageId = "";
let leftAt = 0;
/** How far down the page before this one was. */
export const placeBefore = () => leftAt;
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
  } catch (_) {
    // Nothing usable is saved, so the default is used.
  }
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
  } catch (_) {
    // Nothing usable is saved, so the default is used.
  }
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

const PAGE_TITLES = { dash: "Dashboard", inventory: "Inventory", sell: "Sales", operations: "Finances", settings: "Settings", "item-detail": "Product" };
/** The name of the page in the browser tab, and for people who hear the screen. */
export function setPageTitle(name) {
  document.title = [name, businessDetails().name].filter(Boolean).join(" · ");
}

/** Draw a page without asking who is signed in. Only the app itself uses this. */
export function _origShowPage(id) {
  id = resolvePageRoute(id);
  // A new page starts at its top; the same page keeps its place.
  if (id !== shownPageId) {
    leftAt = window.scrollY;
    window.scrollTo(0, 0);
  }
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
  if (id !== "more") setPageTitle(PAGE_TITLES[id]);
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

window.skipToContent = (event) => {
  event.preventDefault();
  const heading = document.querySelector(".page.active :is(h1, h2)") || document.querySelector(".page.active");
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
};

/** Open a page, if this person may. */
export function showPage(id) {
  if (!currentUser) return;
  if (!userCanAccessNav(id, currentUser)) {
    toast("Access denied", "err");
    return;
  }
  if (currentUser) localStorage.setItem(KEY_LAST_PAGE, navAccessKey(id));
  clearDayTabLocks();
  _origShowPage(id);
  if (id !== "more") notePage(id === "list" || id === "wishlist" || id === "add" || id === "monitor" || id === "history" ? id : resolvePageRoute(id));
}

// Imported variables are read-only, so other modules change these through setters.
export function setActiveSalesTab(value) {
  _activeSalesTab = value;
  return value;
}
