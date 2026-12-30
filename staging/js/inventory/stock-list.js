// The stock list of the Inventory page and the tiles of the Sales page.

import { dbAll } from "../db/store.js?build=80e509788720";
import { UI } from "../ui/dom.js?build=80e509788720";
import { updateHeader } from "../ui/refresh.js?build=80e509788720";
import { phoneStorage } from "../core/phone-storage.js?build=80e509788720";
import { allItems, setAllItems, activeItems } from "./catalog-state.js?build=80e509788720";
import { loadStockQuantities } from "./stock-ledger.js?build=80e509788720";
import {
  activeTrackingFilter,
  activeTypeFilter,
  itemMatchesTrackingFilter,
  itemMatchesTypeFilter,
  renderTypeChips,
} from "./stock-filters.js?build=80e509788720";
import { renderStockMonitorSummary } from "./stock-monitor.js?build=80e509788720";
import { productHtml } from "./stock-rows.js?build=80e509788720";
import { _gscScore } from "../search/global-search.js?build=80e509788720";

// A shop with thousands of products draws the first ones, and more while you scroll.
const STEP = 60;
const INVENTORY_VIEW_KEY = "mg_inventory_item_view";
const SALES_VIEW_KEY = "mg_sales_item_view";
let drawnCount = STEP;
let drawnFor = "";
let listed = null; // { items, allSizes, stock } of the list on the screen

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
  return saved === "list" || saved === "cards" ? saved : isSales(list) ? "cards" : "list";
};
const moreButton = (left) => (left > 0 ? `<button type="button" class="btn list-more" data-click="showMoreStock()">Show more (${left} left)</button>` : "");

/** The HTML of some of the products, for one kind of list. */
const htmlOf = (items, kind) => items.map((item) => productHtml(item, listed.allSizes, listed.stock)[kind]).join("");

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
