// Wishlist table markup.

import { escapeHtml, fmt, fmtN } from "../core/format.js?build=bd037c5a621a";
import { _activeWishlistView, _selectedWishlistIds } from "./state.js?build=bd037c5a621a";
import { labelWishlistStatus, wishStatus } from "./wish-model.js?build=bd037c5a621a";
import { getSavedWishlistLists } from "./saved-lists.js?build=bd037c5a621a";

export function buildWishTableHtml(rows, wishById) {
  const activeRows = rows.filter(
    (row) => wishStatus(wishById.get(row.wishId) || {}) !== "stocked",
  );
  const totalQty = activeRows.reduce(
    (sum, row) =>
      sum + Number((wishById.get(row.wishId) || {}).qty || row.qty || 0),
    0,
  );
  const totalAmount = activeRows.reduce((sum, row) => {
    const wish = wishById.get(row.wishId) || {};
    return (
      sum + Number(wish.qty || row.qty || 0) * Number(wish.estimatedCost || 0)
    );
  }, 0);
  const stockedMoveOptions = getSavedWishlistLists()
    .map(
      (list) =>
        '<option value="' +
        escapeHtml(list.id) +
        '">' +
        escapeHtml(list.name) +
        "</option>",
    )
    .join("");
  const bulkActions =
    '<div id="wishlist-bulk-actions" class="wishlist-bulk-actions" hidden>' +
    '<button type="button" id="wishlist-add-selected-btn" class="wish-bulk-btn" data-click="addSelectedItemsToPendingWishlistList()" hidden><i class="fa-solid fa-arrow-right"></i> Add to current list</button>' +
    '<button type="button" class="wish-bulk-btn wish-bulk-stocked" data-click="markSelectedWishlistItemsStocked()"><i class="fa-solid fa-check"></i> Mark Stocked</button>' +
    '<button type="button" class="wish-bulk-btn" data-click="moveSelectedWishlistItemsToGeneral()"><i class="fa-solid fa-arrow-left"></i> General List</button>' +
    '<select id="wishlist-stocked-destination" class="wish-bulk-destination" aria-label="Move stocked items to active list" data-change="moveWithSelect(\'moveSelectedStockedItemsToList\', this)"><option value="">Move stocked to...</option><option value="general">General list</option>' +
    stockedMoveOptions +
    "</select>" +
    '<button type="button" class="wish-bulk-btn" data-click="editSelectedWishlistItem()"><i class="fa-solid fa-pen"></i> Edit</button>' +
    '<button type="button" class="wish-bulk-btn" data-click="deleteSelectedWishlistItems()"><i class="fa-solid fa-trash"></i> Delete</button>' +
    "</div>";
  return (
    bulkActions +
    '<div class="wish-table-wrap"><table class="wish-table"><thead><tr><th scope="col" style="width:8%;"><span class="wish-column-label">Sel.</span><input type="checkbox" id="wish-select-all" aria-label="Select all visible wishlist items" data-change="toggleAllWishlistSelection(this.checked)"></th><th scope="col">Item</th><th scope="col">Supplier</th><th scope="col">Qty</th><th scope="col">Est. amount</th></tr></thead><tbody>' +
    rows
      .map((row) => {
        const wish = wishById.get(row.wishId) || {};
        const stocked = wishStatus(wish) === "stocked";
        const itemName = String(row.name || row.code || "").trim();
        const supply = String(wish.supplierId || wish.supplier || "").trim();
        const qty = Number(wish.qty || row.qty || 0);
        const estimatedPrice = Number(wish.estimatedCost || 0);
        const amount =
          qty > 0 && estimatedPrice > 0 ? fmt(qty * estimatedPrice) : "";
        const unit = String(wish.unit || "").trim();
        const statusLabel = labelWishlistStatus(wishStatus(wish));
        const statusClass =
          wishStatus(wish) === "in_progress"
            ? "wish-status-indicator in-progress"
            : wishStatus(wish) === "stocked"
              ? "wish-status-indicator stocked"
              : wishStatus(wish) === "cancelled"
                ? "wish-status-indicator cancelled"
                : "wish-status-indicator planned";
        const statusMarkup =
          wishStatus(wish) === "stocked" || _activeWishlistView === "stocked"
            ? ""
            : '<div class="wish-row-status"><span class="' +
              statusClass +
              '">' +
              escapeHtml(statusLabel) +
              "</span></div>";
        const isSelected = _selectedWishlistIds.has(Number(row.wishId));
        return (
          '<tr class="wish-row' +
          (stocked ? " is-stocked" : "") +
          '" data-wish-id="' +
          row.wishId +
          '" data-click="openWishlistDetail(' +
          row.wishId +
          ')">' +
          '<td class="wish-table-check-cell"><input type="checkbox" class="wish-select-item" value="' +
          row.wishId +
          '" aria-label="Select ' +
          escapeHtml(itemName) +
          '"' +
          (isSelected ? " checked" : "") +
          ' data-change="event.stopPropagation();updateWishlistSelection()"></td>' +
          '<td class="wish-table-name"><div class="wish-table-name-main">' +
          escapeHtml(itemName) +
          "</div>" +
          statusMarkup +
          "</td>" +
          "<td>" +
          escapeHtml(supply) +
          "</td>" +
          "<td>" +
          (qty > 0 ? qty + (unit ? " " + escapeHtml(unit) : "") : "") +
          "</td>" +
          '<td class="wish-table-amount">' +
          escapeHtml(amount) +
          "</td>" +
          "</tr>"
        );
      })
      .join("") +
    '</tbody><tfoot><tr><th colspan="3">Visible totals</th><th>' +
    fmtN(totalQty) +
    "</th><th>" +
    escapeHtml(fmt(totalAmount)) +
    "</th></tr></tfoot></table></div>"
  );
}
