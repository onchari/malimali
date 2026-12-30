// Saved list panel and adding items to lists.

import { escapeHtml, fmtN, jsArg } from "../core/format.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import {
  _activeWishlistSavedList,
  _selectedSavedWishlistListId,
  _selectedWishlistIds,
  _wishlistAddToSavedListId,
  setActiveWishlistSavedList,
  setActiveWishlistSection,
  setActiveWishlistView,
  setWishlistAddToSavedListId,
} from "./state.js?build=b260b2199a62";
import { wishStatus } from "./wish-model.js?build=b260b2199a62";
import {
  getSavedWishlistLists,
  getWishlistListMetrics,
  moveWishlistItemsToSavedList,
} from "./saved-lists.js?build=b260b2199a62";
import { getSelectedWishlistIds } from "./selection.js?build=b260b2199a62";
import { renderWishlistPage } from "./page.js?build=b260b2199a62";

export function renderSavedWishlistListsPanel(savedLists, allWishes) {
  const wishesById = new Map(allWishes.map((wish) => [wish.id, wish]));
  const cards = savedLists
    .map((list) => {
      const isActive = _activeWishlistSavedList === list.name;
      const metrics = getWishlistListMetrics(list, wishesById, isActive);
      const items = [...metrics.items].sort((a, b) => {
        const aStocked = wishStatus(a) === "stocked" ? 1 : 0;
        const bStocked = wishStatus(b) === "stocked" ? 1 : 0;
        return aStocked - bStocked;
      });
      const stockedItems = items.filter(
        (wish) => wishStatus(wish) === "stocked",
      );
      const itemRows = items
        .map((wish) => {
          const qty = Number(wish.qty || 0);
          const estimatedPrice = Number(wish.estimatedCost || 0);
          const amount =
            qty > 0 && estimatedPrice > 0 ? fmtN(qty * estimatedPrice) : "";
          const unit = String(wish.unit || "").trim();
          const itemName = wish.name || "Unnamed item";
          const stockedClass =
            wishStatus(wish) === "stocked" ? " is-stocked" : "";
          return (
            '<tr class="wish-saved-list-row' +
            stockedClass +
            '" draggable="true" data-click="openWishlistDetail(' +
            wish.id +
            ')" ondragstart="beginWishlistItemDrag(event,' +
            wish.id +
            ')" ondragover="event.preventDefault()" ondrop="dropWishlistItem(event,' +
            jsArg(list.id) +
            "," +
            wish.id +
            ')"><td class="wish-table-check-cell"><input type="checkbox" class="wish-select-item" value="' +
            wish.id +
            '" aria-label="Select ' +
            escapeHtml(itemName) +
            '"' +
            (_selectedWishlistIds.has(Number(wish.id)) ? " checked" : "") +
            ' data-change="event.stopPropagation();updateWishlistSelection()"></td><td class="wish-table-name"><button type="button" class="wish-saved-list-item-name" data-click="event.stopPropagation();openWishlistDetail(' +
            wish.id +
            ')">' +
            escapeHtml(itemName) +
            "</button></td><td>" +
            (qty > 0 ? qty + (unit ? " " + escapeHtml(unit) : "") : "") +
            '</td><td class="wish-table-amount">' +
            escapeHtml(amount) +
            "</td></tr>"
          );
        })
        .join("");
      const clearStockedButton =
        isActive && stockedItems.length
          ? '<button type="button" class="wish-saved-list-clear-stocked" data-click="clearStockedItemsFromSavedList(' +
            jsArg(list.id) +
            ')"><i class="fa-solid fa-broom"></i> Clear stocked</button>'
          : "";
      const itemPreview = isActive
        ? '<div class="wish-saved-list-items">' +
          (itemRows
            ? '<div class="wish-table-wrap"><table class="wish-table wish-saved-list-table"><thead><tr><th scope="col">Select</th><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Est. amount</th></tr></thead><tbody>' +
              itemRows +
              '</tbody><tfoot><tr><th colspan="2">List totals</th><th>' +
              fmtN(metrics.quantity) +
              "</th><th>" +
              fmtN(metrics.estimated) +
              "</th></tr></tfoot></table></div>"
            : "<span>No items in this list yet.</span>") +
          clearStockedButton +
          "</div>"
        : "";
      const listActions =
        '<div class="wish-saved-list-actions"><button type="button" title="Edit list" aria-label="Edit list ' +
        escapeHtml(list.name) +
        '" data-click="editSavedWishlistList(' +
        jsArg(list.id) +
        ')"><i class="fa-solid fa-pen"></i></button><button type="button" title="Delete list" aria-label="Delete list ' +
        escapeHtml(list.name) +
        '" data-click="deleteSavedWishlistList(' +
        jsArg(list.id) +
        ')"><i class="fa-solid fa-trash"></i></button><button type="button" class="wish-saved-list-whatsapp" title="Share list via WhatsApp" aria-label="Share list ' +
        escapeHtml(list.name) +
        ' via WhatsApp" data-click="shareSavedWishlistListViaWhatsApp(' +
        jsArg(list.id) +
        ')"><i class="fa-brands fa-whatsapp"></i></button></div>';
      const moveOptions = savedLists
        .filter((target) => target.id !== list.id)
        .map(
          (target) =>
            '<option value="' +
            escapeHtml(target.id) +
            '">' +
            escapeHtml(target.name) +
            "</option>",
        )
        .join("");
      const bulkActions = isActive
        ? '<div class="wish-saved-list-bulk-actions" hidden>' +
          '<button type="button" class="wish-saved-list-bulk-btn wish-saved-list-stock-btn" title="Mark selected stocked" aria-label="Mark selected stocked" data-click="markSelectedWishlistItemsStocked()"><i class="fa-solid fa-check"></i><span>Stocked</span></button>' +
          (moveOptions
            ? '<select class="wish-saved-list-bulk-select wish-saved-list-move-select" title="Move selected items" aria-label="Move selected items" data-change="moveWithSelect(\'moveSelectedSavedWishlistItemsToList\', this)"><option value="">Move to...</option>' +
              moveOptions +
              "</select>"
            : "") +
          '<button type="button" class="wish-saved-list-bulk-btn" title="Edit selected" aria-label="Edit selected" data-click="editSelectedWishlistItem()"><i class="fa-solid fa-pen"></i><span>Edit</span></button>' +
          '<button type="button" class="wish-saved-list-bulk-btn danger" title="Delete selected" aria-label="Delete selected" data-click="deleteSelectedWishlistItems()"><i class="fa-solid fa-trash"></i><span>Delete</span></button>' +
          "</div>"
        : "";
      const actionRow = isActive
        ? '<div class="wish-saved-list-actions-row"><div class="wish-saved-list-add-group"><button type="button" class="wish-saved-list-add-items" data-click="showWishlistSection(\'add\')"><i class="fa-solid fa-plus"></i> Add item</button></div>' +
          bulkActions +
          "</div>"
        : "";
      const moveTargets = savedLists
        .filter((target) => target.id !== list.id)
        .map(
          (target) =>
            '<option value="' +
            escapeHtml(target.id) +
            '">' +
            escapeHtml(target.name) +
            "</option>",
        )
        .join("");
      const listTransfer =
        _selectedSavedWishlistListId === list.id && moveTargets
          ? '<div class="wish-saved-list-transfer"><label for="wish-move-target-' +
            escapeHtml(list.id) +
            '">Move to</label><select id="wish-move-target-' +
            escapeHtml(list.id) +
            '" class="wish-saved-list-transfer-select" data-change="toggleSavedWishlistMoveButton(this)"><option value="">Choose list...</option>' +
            moveTargets +
            '</select><button type="button" class="wish-saved-list-transfer-btn" disabled data-click="moveAllItemsFromSavedWishlistList(' +
            jsArg(list.id) +
            ", this.closest('.wish-saved-list-transfer').querySelector('select').value)\">Move all</button></div>"
          : "";
      return (
        '<article class="wish-saved-list-card' +
        (isActive ? " active" : "") +
        '"><div class="wish-saved-list-card-head"><input type="checkbox" class="wish-saved-list-select"' +
        (_selectedSavedWishlistListId === list.id ? " checked" : "") +
        ' aria-label="Select list ' +
        escapeHtml(list.name) +
        '" data-change="event.stopPropagation();toggleSavedWishlistListSelection(' +
        jsArg(list.id) +
        ",this.checked)\">" +
        listActions +
        '<button type="button" class="wish-saved-list-open" data-click="openSavedWishlistList(' +
        jsArg(list.id) +
        ')"><span class="wish-saved-list-icon"><i class="fa-solid fa-list-check"></i></span><span class="wish-saved-list-copy"><strong>' +
        escapeHtml(list.name) +
        "</strong></span></button>" +
        listTransfer +
        "</div>" +
        actionRow +
        itemPreview +
        "</article>"
      );
    })
    .join("");
  return (
    '<div class="wish-saved-lists-panel"><div class="wish-saved-lists-head"><strong><i class="fa-solid fa-list-ul"></i> Wish lists</strong><button type="button" class="wish-filter-btn" data-click="createSavedWishlistList()"><i class="fa-solid fa-plus"></i> Add list</button></div><div class="wish-saved-list-grid">' +
    (cards ||
      '<div class="wish-saved-empty"><i class="fa-solid fa-list"></i><span>No saved lists yet.</span></div>') +
    "</div></div>"
  );
}

function addVisibleWishlistItemsToSavedList(selectedListName) {
  const listName = String(selectedListName || "").trim();
  if (!listName) {
    toast("Choose a saved list first", "info");
    return;
  }
  const visibleIds = [
    ...document.querySelectorAll("#wishlist-list .wish-row[data-wish-id]"),
  ]
    .map((row) => Number(row.dataset.wishId))
    .filter((id) => Number.isFinite(id));
  if (!visibleIds.length) {
    toast("There are no visible wishlist items to add", "info");
    return;
  }
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.name === listName);
  if (!list) {
    toast("Saved list not found", "err");
    return;
  }
  const result = moveWishlistItemsToSavedList(visibleIds, list.id);
  if (!result.ok) return toast(result.reason, "info");
  renderWishlistPage();
  toast(
    visibleIds.length +
      " visible item" +
      (visibleIds.length === 1 ? "" : "s") +
      ' moved to "' +
      listName +
      '"',
    "ok",
  );
}
window.addVisibleWishlistItemsToSavedList = addVisibleWishlistItemsToSavedList;

function toggleWishlistAddMenu(targetListId) {
  const menu = document.getElementById("wish-add-menu-" + targetListId);
  if (menu) menu.hidden = !menu.hidden;
}
window.toggleWishlistAddMenu = toggleWishlistAddMenu;

function beginWishlistAddFromSource(targetListId, sourceListId) {
  const lists = getSavedWishlistLists();
  const target = lists.find((list) => list.id === targetListId);
  if (!target) return toast("Saved list not found", "err");
  setWishlistAddToSavedListId(target.id);
  if (sourceListId === "general") {
    setActiveWishlistView("main");
    setActiveWishlistSavedList("");
    setActiveWishlistSection("list");
    _selectedWishlistIds.clear();
    renderWishlistPage();
    toast("Select General List items, then use Add to current list", "info");
    return;
  }
  const source = lists.find(
    (list) => list.id === sourceListId && list.id !== target.id,
  );
  if (!source) return toast("Source list not found", "err");
  setActiveWishlistView("saved");
  setActiveWishlistSavedList(source.name);
  setActiveWishlistSection("list");
  _selectedWishlistIds.clear();
  renderWishlistPage();
  toast(
    "Select items from " + source.name + ", then use Add to current list",
    "info",
  );
}
window.beginWishlistAddFromSource = beginWishlistAddFromSource;

function addSelectedItemsToPendingWishlistList() {
  if (!_wishlistAddToSavedListId)
    return toast("Choose a destination list first", "info");
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const result = moveWishlistItemsToSavedList(ids, _wishlistAddToSavedListId);
  if (!result.ok) return toast(result.reason, "info");
  setWishlistAddToSavedListId("");
  _selectedWishlistIds.clear();
  setActiveWishlistView("saved");
  setActiveWishlistSavedList(result.target.name);
  renderWishlistPage();
  toast(
    ids.length +
      " item" +
      (ids.length === 1 ? "" : "s") +
      " moved to " +
      result.target.name,
    "ok",
  );
}
window.addSelectedItemsToPendingWishlistList =
  addSelectedItemsToPendingWishlistList;
