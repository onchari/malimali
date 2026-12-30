// Wishlist page.

import { askYesNo } from "../ui/ask.js?build=80e509788720";
import { fmt, fmtN } from "../core/format.js?build=80e509788720";
import { db } from "../db/connection.js?build=80e509788720";
import { dbAll, dbGet, dbPut } from "../db/store.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { saveLastView } from "../ui/navigation.js?build=80e509788720";
import { mountWishTypeCascade } from "../inventory/category-picker.js?build=80e509788720";
import { renderStockMonitorSummary } from "../inventory/stock-monitor.js?build=80e509788720";
import {
  _activeWishlistSavedList,
  _activeWishlistSection,
  _activeWishlistView,
  setActiveWishlistSection,
  setWishlistAddToSavedListId,
} from "./state.js?build=80e509788720";
import {
  isWishlistSaleMonitorEntry,
  wantAgain,
  wishStatus,
} from "./wish-model.js?build=80e509788720";
import {
  getSavedWishlistListForAdd,
  getSavedWishlistLists,
  getWishlistListMembership,
  runAtomicWishlistOperation,
} from "./saved-lists.js?build=80e509788720";
import { renderSavedWishlistListsPanel } from "./saved-lists-panel.js?build=80e509788720";
import { updateWishlistSelection } from "./selection.js?build=80e509788720";
import { buildWishTableHtml } from "./table.js?build=80e509788720";
import { deleteWishlistItem, toggleWishAddMore } from "./form.js?build=80e509788720";
import {
  renderWishlistSupplierOptions,
  renderWishlistUnitOptions,
} from "./suppliers.js?build=80e509788720";
import { scheduleSync } from "../sync/scheduler.js?build=80e509788720";

export function showWishlistSection(section) {
  const listPanel = document.getElementById("wishlist-list");
  const addPanel = document.getElementById("wishlist-add-panel");
  const controls = document.getElementById("wishlist-controls");
  const normalizedSection =
    section === "day" || section === "stocked"
      ? "list"
      : section === "add"
        ? "add"
        : "list";
  const isAdd = normalizedSection === "add";
  if (isAdd) {
    const currentList = getSavedWishlistListForAdd();
    setWishlistAddToSavedListId(currentList ? currentList.id : "");
    const context = document.getElementById("wish-add-context");
    if (context) {
      context.hidden = !currentList;
      context.innerHTML = currentList
        ? '<i class="fa-solid fa-list-check"></i> Choose the destination list below. Main list is always the master list.'
        : "";
    }
  }
  setActiveWishlistSection(normalizedSection);
  saveLastView();
  if (listPanel) listPanel.style.display = isAdd ? "none" : "block";
  if (addPanel) addPanel.style.display = isAdd ? "block" : "none";
  if (controls) controls.style.display = isAdd ? "none" : "block";
  if (isAdd) {
    renderWishlistSupplierOptions();
    renderWishlistUnitOptions();
    const typeInput = document.getElementById("wish-type");
    if (typeInput) typeInput.value = typeInput.value || "";
    mountWishTypeCascade();
    toggleWishAddMore(false);
    setTimeout(() => document.getElementById("wish-name")?.focus(), 80);
  } else if (listPanel) {
    listPanel.scrollTop = 0;
    renderWishlistPage();
  }
}

window.showWishlistSection = showWishlistSection;

/** A "Move to..." list: does it for the chosen one, and shows its title again. */
window.moveWithSelect = (action, select) => {
  if (select.value) window[action](select.value);
  select.value = "";
};

export async function renderWishlistPage() {
  const list = document.getElementById("wishlist-list");
  if (!list) return;
  list.style.display = _activeWishlistView === "saved" ? "none" : "";
  const allWishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const showList = _activeWishlistSection === "list";
  const showAdd = _activeWishlistSection === "add";
  const controls = document.getElementById("wishlist-controls");
  const savedLists = getSavedWishlistLists();
  if (controls) {
    if (showList) {
      controls.innerHTML =
        '<div class="wish-view-tabs" role="tablist" aria-label="Wishlist views">' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "saved" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "saved") +
        '" data-click="chooseWishlistSavedList()"><i class="fa-solid fa-list-ul"></i> Wish lists</button>' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "main" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "main") +
        '" data-click="setWishlistView(\'main\')"><i class="fa-solid fa-layer-group"></i> Main list</button>' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "stocked" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "stocked") +
        '" data-click="setWishlistView(\'stocked\')">Stocked</button>' +
        "</div>" +
        (_activeWishlistView === "saved"
          ? renderSavedWishlistListsPanel(savedLists, allWishes)
          : "") +
        '<div id="wish-list-summary" class="wish-list-summary" aria-live="polite"></div>';
    } else {
      controls.innerHTML = "";
    }
  }
  const filteredWishes = allWishes
    .filter((wish) => !isWishlistSaleMonitorEntry(wish))
    .filter((wish) => {
      if (_activeWishlistView === "stocked")
        return wishStatus(wish) === "stocked";
      if (_activeWishlistView === "saved") {
        const savedList = savedLists.find(
          (list) => list.name === _activeWishlistSavedList,
        );
        return Boolean(
          savedList &&
          savedList.itemIds.includes(wish.id) &&
          wishStatus(wish) !== "stocked" &&
          wishStatus(wish) !== "discarded",
        );
      }
      return (
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "discarded" &&
        !getWishlistListMembership(wish.id, savedLists)
      );
    })
    .sort((a, b) => {
      const aStocked = wishStatus(a) === "stocked" ? 1 : 0;
      const bStocked = wishStatus(b) === "stocked" ? 1 : 0;
      if (aStocked !== bStocked) return aStocked - bStocked;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  const wishlistRecords = allWishes.filter(
    (wish) =>
      !isWishlistSaleMonitorEntry(wish) && wishStatus(wish) !== "discarded",
  );
  const activeCount = wishlistRecords.filter(
    (wish) => wishStatus(wish) !== "stocked",
  ).length;
  const stockedCount = wishlistRecords.filter(
    (wish) => wishStatus(wish) === "stocked",
  ).length;
  const visibleActiveWishes = filteredWishes.filter(
    (wish) => wishStatus(wish) !== "stocked",
  );
  const visibleQty = visibleActiveWishes.reduce(
    (sum, wish) => sum + Number(wish.qty || 0),
    0,
  );
  const visibleValue = visibleActiveWishes.reduce(
    (sum, wish) =>
      sum + Number(wish.qty || 0) * Number(wish.estimatedCost || 0),
    0,
  );
  const summary = document.getElementById("wish-list-summary");
  if (summary) {
    summary.style.display = _activeWishlistView === "saved" ? "none" : "";
    if (_activeWishlistView !== "saved") {
      summary.innerHTML =
        "<span><strong>" +
        filteredWishes.length +
        "</strong> shown</span>" +
        "<span><strong>" +
        activeCount +
        "</strong> to buy</span>" +
        "<span><strong>" +
        stockedCount +
        "</strong> stocked</span>" +
        "<span><strong>" +
        fmtN(visibleQty) +
        "</strong> units</span>" +
        "<span><strong>" +
        fmt(visibleValue) +
        "</strong> estimated</span>";
    }
  }
  const rows = filteredWishes.map((wish) => ({
    kind: "prospective",
    wishId: wish.id,
    name: wish.name || "Prospective item",
    type: wish.type || "",
    qty: wish.qty || 0,
  }));
  const wishSub = document.getElementById("wishlist-sub");
  if (wishSub)
    wishSub.textContent = rows.length
      ? rows.length + " item" + (rows.length === 1 ? "" : "s")
      : "Nothing yet";

  if (!rows.length) {
    list.innerHTML =
      '<div class="wish-empty"><div class="wish-empty-icon">+</div><p class="wish-empty-title">No item to display.</p>' +
      (!showAdd
        ? '<button type="button" class="wish-empty-btn" data-click="showWishlistSection(\'add\')">Add item</button>'
        : "") +
      "</div>";
    return;
  }

  const wishById = new Map();
  if (db.objectStoreNames.contains("wishlist")) {
    (await dbAll("wishlist")).forEach((w) => wishById.set(w.id, w));
  }
  list.innerHTML = buildWishTableHtml(rows, wishById);
  updateWishlistSelection();
}

async function toggleWishlistStockedState(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const isStocked = wishStatus(wish) === "stocked";
  if (isStocked) {
    const label = wish.name || "this wishlist item";
    if (await askYesNo('Revert "' + label + '" to the wishlist?')) {
      const latest = (await dbGet("wishlist", wishId)) || wish; // A sync may have changed it during the question.
      wantAgain(latest);
      await dbPut("wishlist", latest);
      scheduleSync();
      await renderWishlistPage();
      await renderStockMonitorSummary();
      toast("Moved back to wishlist", "ok");
      return;
    }
    if (
      await askYesNo(
        'Delete "' + label + '" from the wishlist? This cannot be undone.',
      )
    ) {
      await deleteWishlistItem(wishId);
      toast("Wishlist item deleted", "ok");
      return;
    }
    await renderWishlistPage();
    return;
  }
  wish.status = "stocked";
  wish.stockedAt = new Date().toISOString();
  wish.stockedItemId = null;
  wish.dayPurchaseDate = null;
  try {
    await runAtomicWishlistOperation(
      [wishId],
      (record) => {
        record.status = wish.status;
        record.stockedAt = wish.stockedAt;
        record.stockedItemId = null;
        record.dayPurchaseDate = null;
      },
      () => {},
    );
  } catch (_) {
    return toast("Could not mark the item stocked", "err");
  }
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Marked as stocked", "ok");
}
window.toggleWishlistStockedState = toggleWishlistStockedState;
