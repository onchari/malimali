// Dashboard quick search.

import { escapeHtml, fmt } from "../core/format.js?build=bd037c5a621a";
import { dbAll } from "../db/store.js?build=bd037c5a621a";
import { showPage } from "../ui/navigation.js?build=bd037c5a621a";
import {
  LOW_STOCK_LEVEL,
  allItems,
  activeItems,
} from "../inventory/catalog-state.js?build=bd037c5a621a";
import { getTypeObj } from "../inventory/category-tree.js?build=bd037c5a621a";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=bd037c5a621a";
import { displayStockQty } from "../inventory/stock-ledger.js?build=bd037c5a621a";
import { onInventorySearch } from "../inventory/stock-filters.js?build=bd037c5a621a";
import { openSheet } from "../inventory/item-detail.js?build=bd037c5a621a";

// ══════════════════════════════════════════════════════════════════
// GLOBAL SEARCH  (dashboard quick-find + inventory enhancement)
// ══════════════════════════════════════════════════════════════════

let _gscTimer = null;

/** Score how well an item matches the query (higher = better match) */
export function _gscScore(item, q) {
  if (!q) return 0;
  const normalize = (value) =>
    String(value == null ? "" : value)
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ");
  const normalizedQuery = normalize(q);
  const name = normalize(item.name);
  const code = normalize(item.code);
  const type = normalize(item.type);
  const variant = normalize(item.variant || item.size);
  const fields = [code, name, type, variant, normalize(item.category)];
  let s = 0;
  if (code === normalizedQuery) s += 120;
  if (name === normalizedQuery) s += 100;
  if (code.startsWith(normalizedQuery)) s += 70;
  if (name.startsWith(normalizedQuery)) s += 60;
  if (code.includes(normalizedQuery)) s += 40;
  if (name.includes(normalizedQuery)) s += 35;
  if (variant.includes(normalizedQuery)) s += 20;
  if (type.includes(normalizedQuery)) s += 10;

  const queryTokens = normalizedQuery.match(/[a-z0-9]+/g) || [];
  const fieldTokens = fields.flatMap(
    (field) => field.match(/[a-z0-9]+/g) || [],
  );
  if (!queryTokens.length) return s;

  for (const queryToken of queryTokens) {
    if (fieldTokens.includes(queryToken)) {
      s += 15;
    } else if (
      (queryToken.length >= 2 && fieldTokens.some((token) => token.startsWith(queryToken))) ||
      (queryToken.length >= 3 && fieldTokens.some((token) => token.includes(queryToken)))
    ) {
      s += 10;
    } else {
      return 0;
    }
  }
  return s;
}

/** Wrap matching text in a highlight span */
function _gscHighlight(text, q) {
  if (!q || !text) return escapeHtml(text || "");
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return escapeHtml(text);
  return (
    escapeHtml(text.slice(0, idx)) +
    '<mark class="gsc-hl">' +
    escapeHtml(text.slice(idx, idx + q.length)) +
    "</mark>" +
    escapeHtml(text.slice(idx + q.length))
  );
}

async function _gscSearch(raw) {
  const q = (raw || "").trim().toLowerCase();
  if (!q) {
    gscHideResults();
    return;
  }

  const items = allItems.length ? allItems : await activeItems();
  await enrichShoeItems(items);

  // Score & sort
  const scored = items
    .map((item) => ({ item, score: _gscScore(item, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  const container = document.getElementById("gsc-results");
  if (!container) return;

  if (!scored.length) {
    container.innerHTML =
      '<div class="gsc-empty"><i class="fa-solid fa-magnifying-glass"></i> No items match "<strong>' +
      escapeHtml(raw) +
      '</strong>"</div>';
    container.style.display = "block";
    return;
  }

  const allSales = await dbAll("sales");
  const soldMap = {};
  allSales.forEach((s) => {
    soldMap[s.itemId] = (soldMap[s.itemId] || 0) + (s.qty || 1);
  });

  let html = "";
  for (const { item } of scored) {
    const t = getTypeObj(item.type);
    const sell = item.sellPrice || item.sell || 0;
    const sellMin = item.sellPriceMin || 0;
    const isRec = !!item.isRecord;
    const qty = isRec ? 0 : await displayStockQty(item);
    const sold = soldMap[item.id] || 0;

    const stockCls = isRec
      ? "gsc-badge-rec"
      : qty === 0
        ? "gsc-badge-out"
        : qty <= LOW_STOCK_LEVEL
          ? "gsc-badge-low"
          : "gsc-badge-ok";
    const stockLbl = isRec ? "Record" : qty === 0 ? "Out" : qty + " pcs";
    const priceStr =
      sellMin > 0 && sellMin < sell
        ? fmt(sellMin) + " – " + fmt(sell)
        : sell > 0
          ? fmt(sell)
          : "—";

    html += `<div class="gsc-item" data-click="gscOpenItem(${item.id})" data-enter="gscOpenItem(${item.id})" role="button" tabindex="0">
      <div class="gsc-item-icon">${t.emoji}</div>
      <div class="gsc-item-body">
        <div class="gsc-item-name">${_gscHighlight(item.name || item.code, raw)}</div>
        <div class="gsc-item-meta">
          <span class="gsc-item-code">${_gscHighlight(item.code, raw)}</span>
          <span class="gsc-item-type">${escapeHtml(item.type || "")}</span>
          ${sold ? '<span class="gsc-item-sold">' + sold + " sold</span>" : ""}
        </div>
      </div>
      <div class="gsc-item-right">
        <div class="gsc-item-price">${priceStr}</div>
        <span class="gsc-badge ${stockCls}">${stockLbl}</span>
      </div>
    </div>`;
  }

  // Footer action
  html += `<div class="gsc-footer">
    <button class="gsc-view-all" data-click="gscViewAll()">
      <i class="fa-solid fa-list"></i>
      View all ${scored.length === 12 ? "12+" : scored.length} results in Inventory
    </button>
  </div>`;

  container.innerHTML = html;
  container.style.display = "block";
  const backdrop = document.getElementById("gsc-backdrop");
  if (backdrop) backdrop.style.display = "block";
}

function gscOnInput(val) {
  const clearBtn = document.getElementById("gsc-clear");
  if (clearBtn) clearBtn.style.display = val ? "flex" : "none";
  clearTimeout(_gscTimer);
  if (!val.trim()) {
    gscHideResults();
    return;
  }
  _gscTimer = setTimeout(() => _gscSearch(val), 120);
}

function gscOnKey(e) {
  if (e.key === "Escape") {
    gscClear();
    return;
  }
  if (e.key === "Enter") {
    const first = document.querySelector(".gsc-item");
    if (first) first.click();
  }
}

function gscHideResults() {
  const r = document.getElementById("gsc-results");
  const b = document.getElementById("gsc-backdrop");
  if (r) r.style.display = "none";
  if (b) b.style.display = "none";
}

function gscClear() {
  const inp = document.getElementById("gsc-input");
  const btn = document.getElementById("gsc-clear");
  if (inp) inp.value = "";
  if (btn) btn.style.display = "none";
  gscHideResults();
  document.body.classList.remove("search-open");
}

function gscOpenItem(itemId) {
  gscClear();
  openSheet(itemId);
}

function gscViewAll() {
  const q = (document.getElementById("gsc-input")?.value || "").trim();
  gscClear();
  showPage("list");
  const inv = document.querySelector("[data-stocklist-search]");
  if (inv) {
    inv.value = q;
    onInventorySearch(q, inv);
  }
}

window.gscOnInput = gscOnInput;
window.gscOnKey = gscOnKey;
window.gscClear = gscClear;
window.gscOpenItem = gscOpenItem;
window.gscViewAll = gscViewAll;
