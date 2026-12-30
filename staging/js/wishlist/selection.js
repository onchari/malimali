// Bulk selection and bulk editing.

import { askYesNo } from "../ui/ask.js?build=b260b2199a62";
import { dbGet, dbPut } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { Input } from "../ui/validation.js?build=b260b2199a62";
import {
  renderStockMonitor,
  renderStockMonitorSummary,
} from "../inventory/stock-monitor.js?build=b260b2199a62";
import {
  _selectedWishlistIds,
  _wishlistAddToSavedListId,
  setActiveWishlistSavedList,
  setActiveWishlistView,
  setSelectedSavedWishlistListId,
} from "./state.js?build=b260b2199a62";
import { normalizeWishlistStatus, wantAgain, wishStatus } from "./wish-model.js?build=b260b2199a62";
import {
  getSavedWishlistLists,
  moveWishlistItemsToGeneralList,
  moveWishlistItemsToSavedList,
  runAtomicWishlistOperation,
} from "./saved-lists.js?build=b260b2199a62";
import { renderWishlistPage } from "./page.js?build=b260b2199a62";
import { deleteWishlistItem, openEditWishlistItem } from "./form.js?build=b260b2199a62";
import { scheduleSync } from "../sync/scheduler.js?build=b260b2199a62";
import { currentUser } from "../auth/session.js?build=b260b2199a62";

export function getSelectedWishlistIds() {
  const checkedIds = [...document.querySelectorAll(".wish-select-item:checked")]
    .map((checkbox) => Number(checkbox.value))
    .filter((id) => Number.isFinite(id));
  return checkedIds.length
    ? checkedIds
    : [..._selectedWishlistIds].filter((id) => Number.isFinite(id));
}

export function updateWishlistSelection() {
  const visible = [...document.querySelectorAll(".wish-select-item")];
  const visibleIds = new Set(
    visible
      .map((checkbox) => Number(checkbox.value))
      .filter((id) => Number.isFinite(id)),
  );
  visible.forEach((checkbox) => {
    const id = Number(checkbox.value);
    if (checkbox.checked) _selectedWishlistIds.add(id);
    else _selectedWishlistIds.delete(id);
  });
  const count = _selectedWishlistIds.size;
  const bar = document.getElementById("wishlist-bulk-actions");
  if (bar) bar.hidden = count === 0;
  const addSelectedButton = document.getElementById(
    "wishlist-add-selected-btn",
  );
  if (addSelectedButton)
    addSelectedButton.hidden = count === 0 || !_wishlistAddToSavedListId;
  const selectedRows = visible
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.closest("tr"));
  const hasUnstockedSelection = selectedRows.some(
    (row) => !row?.classList.contains("is-stocked"),
  );
  const hasStockedSelection = selectedRows.some((row) =>
    row?.classList.contains("is-stocked"),
  );
  const stockedAction = document.querySelector(".wish-bulk-stocked");
  const stockedDestination = document.getElementById(
    "wishlist-stocked-destination",
  );
  if (stockedAction) stockedAction.hidden = !hasUnstockedSelection;
  if (stockedDestination) stockedDestination.hidden = !hasStockedSelection;
  const savedListBulkActions = document.querySelector(
    ".wish-saved-list-bulk-actions",
  );
  if (savedListBulkActions) {
    const savedListSelection = [
      ...document.querySelectorAll(
        ".wish-saved-list-table .wish-select-item:checked",
      ),
    ];
    const savedListSelectionCount = savedListSelection.length;
    const hasUnstocked = savedListSelection.some(
      (checkbox) => !checkbox.closest("tr")?.classList.contains("is-stocked"),
    );
    savedListBulkActions.hidden = savedListSelectionCount === 0;
    const stockButton = savedListBulkActions.querySelector(
      ".wish-saved-list-stock-btn",
    );
    const moveSelect = savedListBulkActions.querySelector(
      ".wish-saved-list-move-select",
    );
    if (stockButton) stockButton.hidden = !hasUnstocked;
    if (moveSelect) moveSelect.hidden = savedListSelectionCount === 0;
  }
  const selectAll = document.getElementById("wish-select-all");
  if (selectAll) {
    selectAll.checked =
      visibleIds.size > 0 && visible.every((checkbox) => checkbox.checked);
    selectAll.indeterminate =
      visible.some((checkbox) => checkbox.checked) && !selectAll.checked;
  }
}

export function toggleAllWishlistSelection(checked) {
  document.querySelectorAll(".wish-select-item").forEach((checkbox) => {
    checkbox.checked = checked;
  });
  updateWishlistSelection();
}

async function markSelectedWishlistItemsStocked() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      ids,
      (wish) => {
        wish.status = "stocked";
        wish.stockedAt = now;
      },
      () => {},
    );
  } catch (_) {
    return toast("Could not mark the selected items stocked", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast(
    ids.length + " item" + (ids.length === 1 ? "" : "s") + " marked stocked",
    "ok",
  );
}
window.markSelectedWishlistItemsStocked = markSelectedWishlistItemsStocked;

async function moveSelectedWishlistItemsToGeneral() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  const movable = wishes.filter((wish) => wishStatus(wish) !== "discarded");
  if (!movable.length)
    return toast("Discarded items cannot move to the General List", "info");
  try {
    await runAtomicWishlistOperation(
      movable.map((wish) => wish.id),
      (wish) => {
        if (wishStatus(wish) === "stocked") {
          wantAgain(wish);
        }
      },
      () => moveWishlistItemsToGeneralList(movable.map((wish) => wish.id)),
    );
  } catch (_) {
    return toast("Could not move the selected items to General List", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    movable.length +
      " item" +
      (movable.length === 1 ? "" : "s") +
      " moved to General List",
    "ok",
  );
}
window.moveSelectedWishlistItemsToGeneral = moveSelectedWishlistItemsToGeneral;

function moveSelectedSavedWishlistItemsToList(targetListId) {
  const ids = [
    ...document.querySelectorAll(
      ".wish-saved-list-table .wish-select-item:checked",
    ),
  ]
    .map((checkbox) => Number(checkbox.value))
    .filter((id) => Number.isInteger(id));
  if (!ids.length) return toast("Select wishlist items first", "info");
  const target = getSavedWishlistLists().find(
    (list) => list.id === targetListId,
  );
  if (!target) return toast("Choose another saved list", "info");
  const result = moveWishlistItemsToSavedList(ids, target.id);
  if (!result.ok) return toast(result.reason, "info");
  _selectedWishlistIds.clear();
  setSelectedSavedWishlistListId("");
  setActiveWishlistView("saved");
  setActiveWishlistSavedList(target.name);
  renderWishlistPage();
  toast(
    ids.length +
      " item" +
      (ids.length === 1 ? "" : "s") +
      ' moved to "' +
      target.name +
      '"',
    "ok",
  );
}
window.moveSelectedSavedWishlistItemsToList =
  moveSelectedSavedWishlistItemsToList;

async function moveSelectedStockedItemsToList(targetListId) {
  const ids = getSelectedWishlistIds();
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter((wish) => wish && wishStatus(wish) === "stocked");
  if (!wishes.length) return toast("Select stocked items first", "info");
  const target =
    targetListId === "general"
      ? null
      : getSavedWishlistLists().find((list) => list.id === targetListId);
  if (targetListId !== "general" && !target)
    return toast("Choose an active destination list", "info");
  if (target) {
    const duplicate = wishes.some((wish) =>
      (target.itemIds || []).some((id) => String(id) === String(wish.id)),
    );
    if (duplicate)
      return toast(
        "One or more items already exist in the destination list",
        "info",
      );
  }
  try {
    await runAtomicWishlistOperation(
      wishes.map((wish) => wish.id),
      (wish) => {
        wantAgain(wish);
      },
      () => {
        if (target)
          moveWishlistItemsToSavedList(
            wishes.map((wish) => wish.id),
            target.id,
          );
        else moveWishlistItemsToGeneralList(wishes.map((wish) => wish.id));
      },
    );
  } catch (_) {
    return toast("Could not move the stocked items", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    wishes.length +
      " item" +
      (wishes.length === 1 ? "" : "s") +
      " moved to " +
      (target ? target.name : "General list"),
    "ok",
  );
}
window.moveSelectedStockedItemsToList = moveSelectedStockedItemsToList;

async function discardSelectedWishlistItems() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select stocked items first", "info");
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  const stocked = wishes.filter((wish) => wishStatus(wish) === "stocked");
  if (!stocked.length) return toast("Select stocked items to discard", "info");
  if (
    !(await askYesNo(
      "Discard " +
        stocked.length +
        " stocked item" +
        (stocked.length === 1 ? "" : "s") +
        "?",
    ))
  )
    return;
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      stocked.map((wish) => wish.id),
      (wish) => {
        wish.status = "discarded";
        wish.discardedAt = now;
        wish.updatedAt = now;
      },
      () => moveWishlistItemsToGeneralList(stocked.map((wish) => wish.id)),
    );
  } catch (_) {
    return toast("Could not discard the selected items", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    stocked.length + " item" + (stocked.length === 1 ? "" : "s") + " discarded",
    "ok",
  );
}
window.discardSelectedWishlistItems = discardSelectedWishlistItems;

async function deleteSelectedWishlistItems() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  if (
    !(await askYesNo(
      "Delete " +
        ids.length +
        " selected wishlist item" +
        (ids.length === 1 ? "" : "s") +
        "?",
    ))
  )
    return;
  for (const id of ids) await deleteWishlistItem(id, true);
  _selectedWishlistIds.clear();
  await renderWishlistPage();
  await renderStockMonitor();
  await renderStockMonitorSummary();
  toast(
    ids.length + " item" + (ids.length === 1 ? "" : "s") + " deleted",
    "ok",
  );
}
window.deleteSelectedWishlistItems = deleteSelectedWishlistItems;

async function editSelectedWishlistItem() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  if (ids.length === 1) return openEditWishlistItem(ids[0]);
  await openWishlistBulkEdit(ids);
}
window.editSelectedWishlistItem = editSelectedWishlistItem;

async function openWishlistBulkEdit(ids) {
  const records = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  if (!records.length)
    return toast("Selected wishlist items were not found", "err");
  const fields = {
    name: records.map((wish) => String(wish.name || "")),
    unit: records.map((wish) => String(wish.unit || "Pcs")),
    qty: records.map((wish) => String(Number(wish.qty || 0))),
    estimatedCost: records.map((wish) =>
      String(Number(wish.estimatedCost || 0)),
    ),
    status: records.map((wish) => normalizeWishlistStatus(wish.status)),
    category: records.map((wish) => String(wish.type || wish.category || "")),
    supplierId: records.map((wish) =>
      String(wish.supplierId || wish.supplier || ""),
    ),
    note: records.map((wish) => String(wish.note || "")),
  };
  const values = {
    name: document.getElementById("wish-bulk-name"),
    unit: document.getElementById("wish-bulk-unit"),
    qty: document.getElementById("wish-bulk-qty"),
    estimatedCost: document.getElementById("wish-bulk-cost"),
    status: document.getElementById("wish-bulk-status"),
    category: document.getElementById("wish-bulk-category"),
    supplierId: document.getElementById("wish-bulk-supplier"),
    note: document.getElementById("wish-bulk-note"),
  };
  Object.entries(values).forEach(([field, input]) => {
    if (!input) return;
    const first = fields[field][0];
    const common = fields[field].every((value) => value === first);
    input.value = common ? first : "";
    input.placeholder = common ? "" : "Mixed values";
  });
  document.querySelectorAll("[data-bulk-edit-field]").forEach((checkbox) => {
    checkbox.checked = false;
    const input = values[checkbox.dataset.bulkEditField];
    if (input) input.disabled = false;
  });
  const sheet = document.getElementById("wishlist-bulk-edit-sheet");
  if (sheet) sheet.classList.add("open");
}
window.openWishlistBulkEdit = openWishlistBulkEdit;

function closeWishlistBulkEdit() {
  const sheet = document.getElementById("wishlist-bulk-edit-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeWishlistBulkEdit = closeWishlistBulkEdit;

async function saveWishlistBulkEdit() {
  const ids = getSelectedWishlistIds();
  const selectedFields = [
    ...document.querySelectorAll("[data-bulk-edit-field]:checked"),
  ].map((checkbox) => checkbox.dataset.bulkEditField);
  if (!ids.length) return closeWishlistBulkEdit();
  if (!selectedFields.length)
    return toast("Choose at least one field to update", "info");
  const statusRaw = document.getElementById("wish-bulk-status")?.value || "";
  if (selectedFields.includes("status") && !statusRaw)
    return toast("Choose a status before applying it", "info");
  const values = {
    name: Input.text("wish-bulk-name"),
    unit: Input.text("wish-bulk-unit") || "Pcs",
    qty: Number(document.getElementById("wish-bulk-qty")?.value || 0),
    estimatedCost: Number(
      document.getElementById("wish-bulk-cost")?.value || 0,
    ),
    status: normalizeWishlistStatus(statusRaw),
    category: Input.text("wish-bulk-category"),
    supplierId: Input.text("wish-bulk-supplier"),
    note: Input.text("wish-bulk-note"),
  };
  const now = new Date().toISOString();
  let updated = 0;
  for (const id of ids) {
    const wish = await dbGet("wishlist", id);
    if (!wish) continue;
    selectedFields.forEach((field) => {
      if (field === "category") {
        wish.category = values.category;
        wish.type = values.category;
      } else if (field === "supplierId") {
        wish.supplierId = values.supplierId;
      } else if (field === "qty") {
        wish.qty = Math.max(0, values.qty);
      } else if (field === "estimatedCost") {
        wish.estimatedCost = Math.max(0, values.estimatedCost);
      } else {
        wish[field] = values[field];
      }
    });
    wish.updatedAt = now;
    wish.updatedBy = currentUser ? currentUser.username : "system";
    await dbPut("wishlist", wish);
    updated++;
  }
  if (selectedFields.includes("status") && values.status === "stocked") {
    moveWishlistItemsToGeneralList(ids);
  }
  closeWishlistBulkEdit();
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast(
    updated + " wishlist item" + (updated === 1 ? "" : "s") + " updated",
    "ok",
  );
}
window.saveWishlistBulkEdit = saveWishlistBulkEdit;

function addSelectedWishlistItemsToSavedList(selectedListName) {
  const listName = String(selectedListName || "").trim();
  const selectedIds = getSelectedWishlistIds();
  if (!listName) return toast("Choose a saved list first", "info");
  if (!selectedIds.length) return toast("Select wishlist items first", "info");
  const list = getSavedWishlistLists().find((entry) => entry.name === listName);
  if (!list) return toast("Saved list not found", "err");
  const result = moveWishlistItemsToSavedList(selectedIds, list.id);
  if (!result.ok) return toast(result.reason, "info");
  _selectedWishlistIds.clear();
  renderWishlistPage();
  toast(
    selectedIds.length +
      " item" +
      (selectedIds.length === 1 ? "" : "s") +
      ' moved to "' +
      listName +
      '"',
    "ok",
  );
}
window.addSelectedWishlistItemsToSavedList =
  addSelectedWishlistItemsToSavedList;
