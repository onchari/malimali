// The stock list of the Inventory page and the tiles of the Sales page.

import { dbAll } from "../db/store.js";
import { UI, toast } from "../ui/dom.js";
import { askYesNo } from "../ui/ask.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { once } from "../ui/once.js";
import { can } from "../auth/access.js";
import { updateHeader } from "../ui/refresh.js";
import { phoneStorage } from "../core/phone-storage.js";
import { allItems, setAllItems, activeItems, types } from "./catalog-state.js";
import { isCategoryActive, _sortTypes } from "./category-tree.js";
import { loadStockQuantities } from "./stock-ledger.js";
import {
  activeTrackingFilter,
  activeTypeFilter,
  itemMatchesTrackingFilter,
  itemMatchesTypeFilter,
  renderTypeChips,
} from "./stock-filters.js";
import { renderStockMonitorSummary } from "./stock-monitor.js";
import { productHtml } from "./stock-rows.js";
import { bulkSetItemCategory, bulkSetRecordMode } from "./stock-transactions.js";
import { _gscScore } from "../search/global-search.js";

// A shop with thousands of products draws the first ones, and more while you scroll.
const STEP = 60;
const INVENTORY_VIEW_KEY = "mg_inventory_item_view";
const SALES_VIEW_KEY = "mg_sales_item_view";
let drawnCount = STEP;
let drawnFor = "";
let listed = null; // { items, allSizes, stock } of the list on the screen
let selectionMode = false;
const selectedItems = new Set();

function requireBulkInventoryAdmin() {
  if (can("staff")) return true;
  toast("Only Onchari, the admin, can make bulk inventory changes", "err");
  return false;
}

/** The products that match the search and the chosen filters, best match first. */
function matchingItems(search, allSizes) {
  const shoeCodes = new Set(allItems.filter((item) => item.isShoe).map((item) => item.code));
  const sizesByCode = new Map();
  if (search)
    for (const size of allSizes) {
      const text = [size.size, shoeCodes.has(size.itemCode) ? "" : size.sizeGroup].filter(Boolean).join(" ");
      sizesByCode.set(size.itemCode, (sizesByCode.get(size.itemCode) || "") + " " + text);
    }
  const matches = [];
  for (const item of allItems) {
    if (!itemMatchesTypeFilter(item, activeTypeFilter) || !itemMatchesTrackingFilter(item, activeTrackingFilter)) continue;
    const score = search ? _gscScore({ ...item, variant: [item.variant, item.size, sizesByCode.get(item.code)].filter(Boolean).join(" ") }, search) : 0;
    if (!search || score > 0) matches.push({ item, score, at: Date.parse(item.createdAt) || 0 });
  }
  return matches.sort((a, b) => b.score - a.score || b.at - a.at).map(({ item }) => item);
}

function emptyList(hasNoItems) {
  return hasNoItems
      ? `<div class="inventory-empty-state inventory-empty-first">
          <div class="inventory-empty-art" aria-hidden="true">
            <i class="fa-solid fa-box-open"></i>
            <span><i class="fa-solid fa-plus"></i></span>
          </div>
          <h2>Your stock list is ready!</h2>
          <p>Search for a product or choose a category,<br class="desktop-break"> or add a new item to get started.</p>
          <div class="inventory-empty-actions">
            <button type="button" class="import-photo-btn inventory-photo-import-btn" data-click="openPhotoImport()">
              <i class="fa-solid fa-camera"></i> Scan to Add
            </button>
            <button type="button" class="inventory-add-item-btn" data-click="showInventoryTab('add')">
              <i class="fa-solid fa-plus"></i> Add Item
            </button>
          </div>
        </div>`
      : `<div class="inventory-empty-state inventory-empty-no-match">
          <div class="inventory-empty-art" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h2>No matching products</h2>
          <p>If there is no match, add the item to your stock list.</p>
          <div class="inventory-empty-actions">
            <button type="button" class="inventory-add-item-btn" data-click="showInventoryTab('add')">
              <i class="fa-solid fa-plus" aria-hidden="true"></i> Add Item
            </button>
          </div>
        </div>`;
}

const isSales = (list) => !!list.closest("[data-stocklist-sales]");
const viewKey = (list) => isSales(list) ? SALES_VIEW_KEY : INVENTORY_VIEW_KEY;
const stockView = (list) => {
  const saved = phoneStorage.getItem(viewKey(list));
  return saved === "list" || saved === "cards" ? saved : "list";
};
const moreButton = (left) => (left > 0 ? `<button type="button" class="btn list-more" data-click="showMoreStock()">Show more (${left} left)</button>` : "");

/** The HTML of some of the products, for one kind of list. */
const htmlOf = (items, kind) => items
  .map((item) => productHtml(
    item,
    listed.allSizes,
    listed.stock,
    kind === "rows" && selectionMode
      ? { enabled: true, selected: selectedItems.has(Number(item.id)) }
      : null,
  )[kind])
  .join("");

function renderBulkToolbar() {
  const allowed = can("staff");
  if (!allowed) {
    selectionMode = false;
    selectedItems.clear();
  }
  for (const toolbar of document.querySelectorAll("[data-inventory-bulk-toolbar]")) {
    const component = toolbar.closest("[data-stocklist]");
    if (component?.hasAttribute("data-stocklist-sales")) {
      toolbar.innerHTML = "";
      continue;
    }
    if (!allowed) {
      component?.removeAttribute("data-selection-mode");
      toolbar.innerHTML = "";
      continue;
    }
    component?.toggleAttribute("data-selection-mode", selectionMode);
    if (!selectionMode) {
      toolbar.innerHTML = '<button type="button" class="btn inventory-select-mode" data-click="toggleInventorySelectionMode()">Select items</button>';
      continue;
    }
    const selected = allItems.filter((item) => selectedItems.has(Number(item.id)));
    const canTrack = selected.some((item) => item.isRecord);
    const canUntrack = selected.some((item) => !item.isRecord);
    const matches = listed?.items || [];
    toolbar.innerHTML = `<label class="inventory-select-all"><input type="checkbox" data-select-matching data-click="event.stopPropagation()" data-change="event.stopPropagation();selectMatchingInventoryItems(this.checked)"${matches.length && matches.every((item) => selectedItems.has(Number(item.id))) ? " checked" : ""}>Select all matching (${matches.length})</label>
      <span class="inventory-selected-count" role="status">${selectedItems.size} selected</span>
      <button type="button" class="btn" data-click="bulkTrackSelected()"${canTrack ? "" : " disabled"}>Track selected</button>
      <button type="button" class="btn" data-click="bulkUntrackSelected()"${canUntrack ? "" : " disabled"}>Untrack selected</button>
      <button type="button" class="btn" data-click="bulkChangeSelectedCategory()"${selected.length ? "" : " disabled"}>Change category</button>
      <button type="button" class="btn-link" data-click="toggleInventorySelectionMode()">Done</button>`;
    const selectAll = toolbar.querySelector("[data-select-matching]");
    if (selectAll) {
      const selectedMatches = matches.filter((item) => selectedItems.has(Number(item.id))).length;
      selectAll.indeterminate = selectedMatches > 0 && selectedMatches < matches.length;
      selectAll.disabled = !matches.length;
    }
  }
}

function updateBulkToolbar() {
  renderBulkToolbar();
}

function finishBulkSelection() {
  selectedItems.clear();
  selectionMode = false;
}

async function applySelectedCategory(ids, categoryName) {
  if (!requireBulkInventoryAdmin()) return false;
  const category = types.find((type) => type.name === categoryName && isCategoryActive(type));
  if (!category) throw new Error("Choose an active category");
  return bulkSetItemCategory(ids, category.name);
}

async function finishBulkAction(count, action) {
  finishBulkSelection();
  await renderList();
  toast(count + " item" + (count === 1 ? "" : "s") + " " + action, "ok");
}

window.toggleInventorySelectionMode = async function () {
  if (!requireBulkInventoryAdmin()) return;
  selectionMode = !selectionMode;
  if (!selectionMode) selectedItems.clear();
  await renderList();
};

window.toggleInventoryItemSelection = (id, checked) => {
  if (!requireBulkInventoryAdmin()) return;
  if (!selectionMode || !Number.isSafeInteger(Number(id))) return;
  if (checked) selectedItems.add(Number(id));
  else selectedItems.delete(Number(id));
  updateBulkToolbar();
};

window.selectMatchingInventoryItems = async (checked) => {
  if (!requireBulkInventoryAdmin()) return;
  if (!selectionMode || !listed) return;
  for (const item of listed.items) {
    if (checked) selectedItems.add(Number(item.id));
    else selectedItems.delete(Number(item.id));
  }
  await renderList();
};

window.bulkTrackSelected = once(async function () {
  if (!requireBulkInventoryAdmin()) return;
  const ids = [...selectedItems];
  if (!ids.length) return toast("Select inventory items first", "info");
  const recordOnlyItems = (await activeItems()).filter((item) => ids.includes(Number(item.id)) && item.isRecord);
  if (!recordOnlyItems.length) return toast("All selected items already track stock", "info");
  const allSizes = await dbAll("shoe_sizes");
  const fields = [];
  const targets = [];
  for (const item of recordOnlyItems) {
    const name = item.name || item.code || "Unnamed item";
    if (item.isShoe || item.hasVariants) {
      const sizes = allSizes.filter((size) =>
        String(size.itemId) === String(item.id) ||
        (size.itemId == null && size.itemCode === item.code),
      );
      if (!sizes.length)
        return toast(name + " has no sizes or variants to count", "err");
      for (const size of sizes) {
        const label = name + " · " + (size.sizeGroup || size.size || "variant");
        const field = "count_" + item.id + "_" + size.id;
        fields.push({ name: field, label, type: "number", required: true, wide: true });
        targets.push({ field, itemId: Number(item.id), sizeId: Number(size.id) });
      }
    } else {
      const field = "count_" + item.id;
      fields.push({ name: field, label: name, type: "number", required: true, wide: true });
      targets.push({ field, itemId: Number(item.id), sizeId: null });
    }
  }
  fields.push({
    name: "physicallyCounted",
    label: "I physically counted every quantity listed above",
    type: "checkbox",
    wide: true,
  });
  showFormSheet({
    title: "Count selected stock",
    note: "Enter the on-hand quantity for every selected item and size. Tracking will start from these counts.",
    fields,
    button: "Track selected",
    async save(values) {
      if (!requireBulkInventoryAdmin()) return;
      if (!values.physicallyCounted)
        throw new Error("Confirm that you physically counted every listed quantity");
      const counts = {};
      for (const target of targets) {
        const qty = values[target.field];
        if (!Number.isInteger(qty) || qty < 0 || qty > 999999)
          throw new Error("Counts must be whole numbers from 0 to 999,999");
        if (!counts[target.itemId]) counts[target.itemId] = { sizes: {} };
        if (target.sizeId == null) counts[target.itemId].item = qty;
        else counts[target.itemId].sizes[target.sizeId] = qty;
      }
      const changed = await bulkSetRecordMode(ids, true, counts);
      if (!changed) return toast("No selected items needed tracking changes", "info");
      await finishBulkAction(changed, "now track stock");
    },
  });
});

window.bulkUntrackSelected = once(async function () {
  if (!requireBulkInventoryAdmin()) return;
  const ids = [...selectedItems];
  if (!ids.length) return toast("Select inventory items first", "info");
  const count = allItems.filter((item) => ids.includes(Number(item.id)) && !item.isRecord).length;
  if (!count) return toast("All selected items are already Record Only", "info");
  if (!(await askYesNo("Untrack " + count + " selected item" + (count === 1 ? "" : "s") + "? Their quantities will no longer be tracked until counted again."))) return;
  if (!requireBulkInventoryAdmin()) return;
  const changed = await bulkSetRecordMode(ids, false);
  if (changed) await finishBulkAction(changed, "are now Record Only");
});

window.bulkChangeSelectedCategory = once(async function () {
  if (!requireBulkInventoryAdmin()) return;
  const ids = [...selectedItems];
  if (!ids.length) return toast("Select inventory items first", "info");
  const options = types
    .filter(isCategoryActive)
    .sort(_sortTypes)
    .map((type) => [type.name, type.name]);
  if (!options.length) return toast("There are no active categories", "err");
  showFormSheet({
    title: "Change category",
    note: "This changes the category for all selected products.",
    fields: [{
      name: "category",
      label: "Category",
      type: "select",
      required: true,
      options: [["", "Choose category"], ...options],
      wide: true,
    }],
    button: "Change category",
    async save({ category }) {
      if (!requireBulkInventoryAdmin()) return;
      const changed = await applySelectedCategory(ids, category);
      if (changed === false) return;
      if (!changed) return toast("Selected items already use that category", "info");
      await finishBulkAction(changed, "moved to " + category);
    },
  });
});

function updateViewButtons(list, view = stockView(list)) {
  list.closest("[data-stocklist]")?.querySelectorAll("[data-stocklist-view]").forEach((button) => {
    const selected = button.dataset.stocklistView === view;
    button.setAttribute("aria-pressed", String(selected));
  });
}

function drawList(list) {
  const items = listed.items.slice(0, drawnCount);
  const view = stockView(list);
  list.style.border = "";
  updateViewButtons(list, view);
  list.innerHTML =
    (isSales(list)
      ? `<div class="pos-grid${view === "list" ? " is-list" : ""}">${htmlOf(items, "cards")}</div>`
      : `<div class="inventory-stock-table-wrap${view === "cards" ? " is-cards" : ""}">
        <table class="inventory-stock-table">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col" class="num cost-only">Buying</th>
              <th scope="col" class="num">Stock</th>
              <th scope="col">Status</th>
              <th scope="col" class="num">Selling</th>
              <th scope="col"><span class="is-screen-reader-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>${htmlOf(items, "rows")}</tbody>
        </table>
      </div>`) + moreButton(listed.items.length - drawnCount);
  watchEnd(list);
}

function setStockListView(button, view) {
  if (!button?.closest || !["list", "cards"].includes(view))
    throw new Error("Choose a valid item view");
  const component = button.closest("[data-stocklist]");
  const list = component?.querySelector("[data-stocklist-items]");
  if (!list) throw new Error("Item view control is not inside a stock list");
  phoneStorage.setItem(viewKey(list), view);
  updateViewButtons(list, view);
  if (listed?.items.length) drawList(list);
  else renderList();
}
window.setStockListView = setStockListView;

/** Add the next products under the ones that are there, so nothing jumps. */
window.showMoreStock = () => {
  if (!listed || drawnCount >= listed.items.length) return;
  const next = listed.items.slice(drawnCount, drawnCount + STEP);
  drawnCount += STEP;
  for (const list of document.querySelectorAll("[data-stocklist-items]")) {
    const place = list.querySelector(isSales(list) ? ".pos-grid" : "tbody");
    if (!place || !list.checkVisibility()) {
      list.dataset.old = "";
      continue;
    }
    place.insertAdjacentHTML("beforeend", htmlOf(next, isSales(list) ? "cards" : "rows"));
    list.querySelector(".list-more")?.remove();
    list.insertAdjacentHTML("beforeend", moreButton(listed.items.length - drawnCount));
    watchEnd(list);
  }
};

const ends = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && window.showMoreStock(), { rootMargin: "800px" });
function watchEnd(list) {
  ends.disconnect();
  const button = list.querySelector(".list-more");
  if (button) ends.observe(button);
}

// A list that was out of sight when something changed is listed when it is seen.
const whenSeen = new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting && entry.target.dataset.old != null)) renderList();
});

export async function renderList() {
  setAllItems(await activeItems());
  const activeIds = new Set(allItems.map((item) => Number(item.id)));
  for (const id of selectedItems)
    if (!activeIds.has(id)) selectedItems.delete(id);
  const search = (document.querySelector("[data-stocklist-search]")?.value || "").toLowerCase();
  const allSizes = await dbAll("shoe_sizes");
  renderTypeChips();
  const items = matchingItems(search, allSizes);

  updateHeader();
  UI.setText("stock-list-count", items.length + " of " + allItems.length + " items");
  const lists = document.querySelectorAll("[data-stocklist-items]");
  if (!lists.length) return;

  const wanted = [search, activeTypeFilter, activeTrackingFilter].join("|");
  if (wanted !== drawnFor) drawnCount = STEP;
  drawnFor = wanted;
  listed = { items, allSizes, stock: items.length ? await loadStockQuantities() : null };
  renderBulkToolbar();
  for (const list of lists) {
    updateViewButtons(list);
    whenSeen.observe(list);
    if (!list.checkVisibility()) {
      list.dataset.old = "";
      continue;
    }
    delete list.dataset.old;
    if (items.length) drawList(list);
    else {
      list.style.border = "none";
      list.innerHTML = emptyList(!allItems.length && wanted === "|all|all");
    }
  }
  renderStockMonitorSummary();
}
