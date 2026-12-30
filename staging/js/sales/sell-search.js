// Item search on the sell page.

import { escapeHtml, fmt } from "../core/format.js?build=b260b2199a62";
import { dbAll } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { allItems, activeItems } from "../inventory/catalog-state.js?build=b260b2199a62";
import {
  displayStockQty,
  readableStockQty,
} from "../inventory/stock-ledger.js?build=b260b2199a62";
import { onInventorySearch } from "../inventory/stock-filters.js?build=b260b2199a62";
import { openSheet } from "../inventory/item-detail.js?build=b260b2199a62";
import { _normaliseSellName } from "./sale-values.js?build=b260b2199a62";
import {
  _quickSellOutsideHandlerBound,
  openQuickSell,
  setQuickSellOutsideHandlerBound,
} from "./quick-sell.js?build=b260b2199a62";
import { openSellModal, openSellShoeModal } from "./sell-modal.js?build=b260b2199a62";
import { sellTypedCode } from "./scan.js?build=b260b2199a62";
import { _gscScore } from "../search/global-search.js?build=b260b2199a62";

let _sellSearchTimer = null;

export async function searchSell() {
  return _renderSellMatches(_sellSearchVersion);
}

let _sellSearchVersion = 0;
let _sellSearchActiveIndex = -1;

function _setSellSearchState(state, message) {
  const input = document.getElementById("sell-search");
  const status = document.getElementById("sell-search-status");
  const results = document.getElementById("sell-results");
  if (!input || !status || !results) return;
  input.classList.remove("is-found", "is-missing");
  if (state === "found") input.classList.add("is-found");
  if (state === "missing") input.classList.add("is-missing");
  status.textContent = message;
  status.className =
    "sell-search-status is-screen-reader-only" + (state ? " is-" + state : "");
}

function _hideSellResults() {
  const results = document.getElementById("sell-results");
  const input = document.getElementById("sell-search");
  if (results) {
    results.hidden = true;
    results.innerHTML = "";
  }
  if (input) {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  _sellSearchActiveIndex = -1;
}

function _bindSellSearchDismissal() {
  if (_quickSellOutsideHandlerBound) return;
  setQuickSellOutsideHandlerBound(true);
  document.addEventListener("click", (event) => {
    const container = document.querySelector("[data-stocklist-sales]");
    if (container && !container.contains(event.target)) _hideSellResults();
  });
}

export function onSellSearch(val, input = document.getElementById("sell-search")) {
  if (!input || !input.closest("[data-stocklist-sales]")) return;
  const version = ++_sellSearchVersion;
  clearTimeout(_sellSearchTimer);
  _bindSellSearchDismissal();
  const raw = String(val || "").trim();
  if (raw.length < 2) {
    _hideSellResults();
    _setSellSearchState("", "Search item to sell");
    return;
  }
  _setSellSearchState("", "Searching inventory…");
  const results = document.getElementById("sell-results");
  if (results) {
    results.hidden = false;
    results.innerHTML = '<div class="sell-search-loading">Searching inventory…</div>';
  }
  _sellSearchTimer = setTimeout(() => _renderSellMatches(version), 150);
}
window.onSellSearch = onSellSearch;

function clearSellSearch() {
  const inp = document.getElementById("sell-search");
  if (inp) inp.value = "";
  if (inp) onInventorySearch("", inp);
  if (inp) inp.focus();
}
window.clearSellSearch = clearSellSearch;

function onSellSearchKeydown(event, input) {
  if (!input?.closest("[data-stocklist-sales]")) return;
  const results = document.getElementById("sell-results");
  // Enter on a code, as a scanner sends it, sells that product at once.
  if (event.key === "Enter" && _sellSearchActiveIndex < 0) {
    event.preventDefault();
    clearTimeout(_sellSearchTimer);
    sellTypedCode(input).then((sold) => sold || _renderSellMatches(_sellSearchVersion));
    return;
  }
  if (!results || results.hidden) {
    if (event.key === "Escape") _hideSellResults();
    return;
  }
  const options = Array.from(results.querySelectorAll('[role="option"]'));
  if (!options.length) return;
  if (event.key === "Escape") {
    event.preventDefault();
    _hideSellResults();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    _sellSearchActiveIndex =
      (_sellSearchActiveIndex + direction + options.length) % options.length;
    options.forEach((option, index) => {
      const selected = index === _sellSearchActiveIndex;
      option.setAttribute("aria-selected", String(selected));
      option.classList.toggle("is-active", selected);
    });
    const active = options[_sellSearchActiveIndex];
    const input = document.getElementById("sell-search");
    if (input && active) input.setAttribute("aria-activedescendant", active.id);
    if (active) active.scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.key === "Enter" && _sellSearchActiveIndex >= 0) {
    event.preventDefault();
    const active = options[_sellSearchActiveIndex];
    if (active) active.click();
  }
}
window.onSellSearchKeydown = onSellSearchKeydown;

async function _renderSellMatches(version) {
  try {
    const input = document.getElementById("sell-search");
    const results = document.getElementById("sell-results");
    if (!input || !results || version !== _sellSearchVersion) return;
    const raw = input.value.trim();
    const query = _normaliseSellName(raw);
    if (query.length < 2) return;
    const items =
      Array.isArray(allItems) && allItems.length ? allItems : await activeItems();
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    const itemScores = new Map();
    const itemById = new Map(items.map((item) => [String(item.id), item]));
    const itemByCode = new Map(items.map((item) => [String(item.code), item]));
    for (const item of items) {
      const score = _gscScore(item, raw);
      if (score > 0) itemScores.set(String(item.id), { item, score });
    }
    const shoeItems = items.filter((item) => item.isShoe);
    if (shoeItems.length) {
      const shoeSizes = await dbAll("shoe_sizes");
      for (const size of shoeSizes) {
        const parent =
          itemById.get(String(size.itemId)) ||
          itemByCode.get(String(size.itemCode));
        if (!parent) continue;
        if (!parent.isShoe) continue;
        const score = _gscScore(
          { ...parent, variant: String(size.size ?? "") },
          raw,
        );
        const key = String(parent.id);
        if (score > 0 && score > (itemScores.get(key)?.score || 0))
          itemScores.set(key, { item: parent, score, matchedSize: size });
      }
    }
    const matchedItems = [...itemScores.values()].sort(
      (a, b) =>
        b.score - a.score ||
        String(a.item.name || "").localeCompare(String(b.item.name || "")),
    );
    const totalMatches = matchedItems.length;
    const maxMatches = matchedItems.slice(0, 8);
    if (!totalMatches) {
      _setSellSearchState("missing", "Item does not exist.");
      results.hidden = false;
      results.innerHTML = `
        <button type="button" class="sell-search-new" role="option" id="sell-option-new">
          <strong>“${escapeHtml(raw)}” is NOT in the inventory.</strong>
          <span>Click to sell it; choose whether to add it to inventory.</span>
        </button>`;
      results.querySelector("#sell-option-new").addEventListener("click", () => {
        const itemName = input.value.trim();
        _hideSellResults();
        openQuickSell(null, itemName);
      });
      input.setAttribute("aria-expanded", "true");
      _sellSearchActiveIndex = 0;
      return;
    }

    _setSellSearchState("found", `${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.`);
    const rows = [];
    for (const { item, matchedSize } of maxMatches) {
      const category = item.type || "No category";
      const price = matchedSize
        ? matchedSize.sellPrice ?? item.sellPrice ?? item.sell ?? null
        : item.sellPrice ?? item.sell ?? null;
      const quantity = item.isRecord
        ? null
        : matchedSize
          ? await readableStockQty(matchedSize, matchedSize.id)
          : await displayStockQty(item);
      rows.push({
        item,
        size: matchedSize?.size,
        sizeRec: matchedSize || null,
        name: item.name || item.code || "Unnamed item",
        code: item.code || "No code",
        category,
        quantity,
        price,
        recordOnly: !!item.isRecord,
      });
    }
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    results.innerHTML = `
      <div class="sell-search-message is-found">Showing ${Math.min(rows.length, 8)} of ${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.</div>
      ${rows.slice(0, 8).map((row, index) => `
        <button type="button" class="sell-search-option" role="option" aria-selected="false" id="sell-option-${index}" data-item-id="${Number(row.item.id)}">
          <span class="sell-search-option-main">
            <span class="sell-search-name">${escapeHtml(row.name)}</span>
            <span class="sell-search-meta">${escapeHtml(row.code)} · ${escapeHtml(row.category)}${row.size == null ? "" : ` · Size ${escapeHtml(row.size)}`}</span>
          </span>
          <span class="sell-search-option-data">
            <span class="sell-search-stock">${row.recordOnly ? "Record only" : `${Number(row.quantity || 0)} in stock`}</span>
            <span class="sell-search-price">${row.price == null ? "Price not set" : fmt(row.price)}</span>
            ${row.item.incomplete ? '<span class="sell-search-badge is-incomplete">Incomplete</span>' : '<span class="sell-search-badge">In inventory</span>'}
          </span>
        </button>`).join("")}
      ${totalMatches > rows.length ? `<div class="sell-search-more">${totalMatches - rows.length} more inventory match${totalMatches - rows.length === 1 ? "" : "es"} not shown</div>` : ""}
    `;
    results.querySelectorAll(".sell-search-option").forEach((button) => {
      button.addEventListener("click", () => {
        const item = items.find((entry) => String(entry.id) === button.dataset.itemId);
        if (!item) {
          toast("This inventory item is no longer available. Search again.", "err");
          return;
        }
        _hideSellResults();
        const row = rows.find(
          (match) => String(match.item.id) === String(item.id),
        );
        if (item.incomplete) {
          openQuickSell(item, "", null, row?.quantity);
        } else if (item.isShoe && row?.sizeRec) {
          openSellShoeModal(item.id, row.sizeRec.size);
        } else if (item.isShoe) {
          openSheet(item.id);
        } else {
          openSellModal(item.id);
        }
      });
    });
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
    _sellSearchActiveIndex = -1;
    _bindSellSearchDismissal();
  } catch (error) {
    console.error("[searchSell]", error);
    const results = document.getElementById("sell-results");
    if (results) {
      results.hidden = false;
      results.innerHTML = '<div class="sell-search-error">Could not search inventory. Please try again.</div>';
    }
    _setSellSearchState("", "Inventory search failed. Please try again.");
    toast("Could not search inventory: " + (error.message || "Unknown error"), "err");
  }
}
