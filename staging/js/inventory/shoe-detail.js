// Footwear size cards and selection on the detail sheet.

import { escapeHtml, fmt } from "../core/format.js?build=d9bfc86dade7";
import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { LOW_STOCK_LEVEL, activeItems } from "./catalog-state.js?build=d9bfc86dade7";
import {
  ensureShoeSizeRecord,
  findShoeSizeRecord,
  getShoeSizes,
} from "./shoe-sizes.js?build=d9bfc86dade7";
import { readableStockQty } from "./stock-ledger.js?build=d9bfc86dade7";
import { _selectedShoeSizes, setSelectedShoeSize } from "./form-state.js?build=d9bfc86dade7";
import { closeSheet } from "./item-detail.js?build=d9bfc86dade7";
import {
  closeShoeSizeActions,
  openBulkShoeRestockSheet,
  openShoeSizeRestock,
} from "./shoe-restock.js?build=d9bfc86dade7";

// ══════════════════════════════════════════════════════════════════
// AI ASSISTANT  —  Google Gemini
// ══════════════════════════════════════════════════════════════════

/* ===== item-details.js ===== */
export async function openShoeSizeCard(itemCode, size) {
  const items = await activeItems();
  const item = items.find((i) => i.code === itemCode && i.isShoe);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  const allSz = await getShoeSizes(itemCode);
  const sizeRec =
    findShoeSizeRecord(allSz, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }

  const price = sizeRec.sellPrice || item.sellPrice || 0;
  const buy = sizeRec.buyPrice || item.buyPrice || 0;
  const profit = price - buy;
  const availableQty = await readableStockQty(sizeRec, sizeRec.id);
  const isOut = availableQty <= 0;
  const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
  const stockCol = isOut ? "var(--error)" : isLow ? "var(--warning)" : "var(--primary)";
  const stockLbl = isOut ? "Out of stock" : availableQty + " pcs in stock";

  let sheet = document.getElementById("shoe-size-action-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "shoe-size-action-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML =
      '<div class="sheet detail-sheet-unified" id="shoe-size-action-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeShoeSizeActions();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("shoe-size-action-inner");
  inner.innerHTML = `
    <div class="sheet-handle"></div>
    <button type="button" class="icon-btn detail-sheet-close" data-click="closeShoeSizeActions()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
    <div class="detail-sheet-hero">
      <div class="shoe-size-badge ${isOut ? "out" : isLow ? "low" : ""}">${size}</div>
      <div class="detail-sheet-hero-text">
        <div class="detail-sheet-title">${escapeHtml(item.name || item.code)}</div>
        <div class="detail-sheet-sub">${escapeHtml(item.code)} - Size ${size}</div>
        <div class="detail-sheet-stock" style="color:${stockCol};">${stockLbl}</div>
      </div>
    </div>
    <div id="sh-price-cols" class="stat-grid detail-stats">
      <div class="stat cost-only"><span class="stat-label">Buying</span><span class="stat-value">${fmt(buy)}</span></div>
      <div class="stat"><span class="stat-label">Selling</span><span class="stat-value">${fmt(price)}</span></div>
      <div class="sh-stat-box accent-bg cost-only"><div class="sh-stat-lbl">Profit</div><div class="sh-stat-val ${profit > 0 ? "green" : "muted"}">${fmt(profit)}</div></div>
      <div class="stat"><span class="stat-label">Stock</span><span class="stat-value">${availableQty} pcs</span></div>
    </div>
    <div class="detail-action-row">
      <button type="button" class="detail-action-btn" data-click="closeShoeSizeActions();openSheet(${item.id})">
        <i class="fa-solid fa-box"></i> Product
      </button>
      <button type="button" class="detail-action-btn detail-action-restock" data-click="closeShoeSizeActions();openShoeSizeRestock(${item.id},${size})">
        <i class="fa-solid fa-boxes-stacked"></i> Restock
      </button>
    </div>
    <div class="detail-sell-wrap">
      ${
        !isOut
          ? `<button type="button" class="detail-sell-btn" data-click="closeShoeSizeActions();closeSheet();openSellShoeModal(${item.id},${size})">Sell size ${size}</button>`
          : `<div class="detail-sell-muted">Out of stock - restock first</div>`
      }
    </div>
    <div class="detail-edit-link">
      <button type="button" class="btn btn-text btn-block" data-click="closeShoeSizeActions();openShoeSizeEdit(${item.id},${size})">Edit prices</button>
    </div>`;

  sheet.classList.add("open");
}
window.openShoeSizeCard = openShoeSizeCard;

// ===== DETAIL SHEET =====

export async function renderShoeDetailGrid(item) {
  const wrap = document.getElementById("sh-shoe-sizes");
  if (!wrap || !item) return;

  const sizes = (await getShoeSizes(item.code))
    .filter((s) => Number.isFinite(Number(s.size)))
    .sort((a, b) => Number(a.size) - Number(b.size));

  if (!sizes.length) {
    wrap.style.display = "none";
    return;
  }

  const quantities = await Promise.all(
    sizes.map((size) => readableStockQty(size, size.id)),
  );

  wrap.style.display = "block";
  wrap.innerHTML =
    '<h2 class="card-title">Sizes</h2><div class="sh-detail-size-grid">' +
    sizes
      .map((s, index) => {
        const n = Number(s.size);
        const selected = _selectedShoeSizes.has(n);
        const quantity = quantities[index];
        const state =
          quantity <= 0 ? " out" : quantity <= LOW_STOCK_LEVEL ? " low" : "";
        return (
          '<button type="button" class="sh-detail-size-btn' +
          state +
          (selected ? " selected" : "") +
          '"' +
          ' data-sh-size="' +
          n +
          '" data-click="toggleDetailShoeSize(' +
          item.id +
          "," +
          n +
          ')">' +
          "<strong>" + n + "</strong><small>" +
          (quantity > 0 ? quantity + " pcs" : "Out") +
          "</small></button>"
        );
      })
      .join("") +
    "</div>";

  _updateDetailShoeSelectionBar(item.id);
}

function toggleDetailShoeSize(itemId, size) {
  size = Number(size);
  if (_selectedShoeSizes.has(size)) _selectedShoeSizes.delete(size);
  else _selectedShoeSizes.add(size);

  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  setSelectedShoeSize(selected.length ? selected[selected.length - 1] : null);

  document.querySelectorAll("#sh-shoe-sizes [data-sh-size]").forEach((btn) => {
    btn.classList.toggle(
      "selected",
      _selectedShoeSizes.has(Number(btn.dataset.shSize)),
    );
  });
  _updateDetailShoeSelectionBar(itemId);
}
window.toggleDetailShoeSize = toggleDetailShoeSize;

function _updateDetailShoeSelectionBar(itemId) {
  const bar = document.getElementById("sh-selected-size-bar");
  if (!bar) return;
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  bar.style.display = "block";
  bar.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">' +
    '<span style="font-family:var(--font);font-size:var(--text-sm);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
    "Chosen: " + selected.join(", ") +
    "</span>" +
    '<button data-click="restockSelectedShoeSizes(' +
    itemId +
    ')" class="btn btn-filled">Restock</button>' +
    "</div>";
}

async function restockSelectedShoeSizes(itemId) {
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    toast("Select size first", "err");
    return;
  }
  if (selected.length === 1) {
    closeSheet();
    openShoeSizeRestock(itemId, selected[0]);
    return;
  }
  openBulkShoeRestockSheet(itemId, selected);
}
window.restockSelectedShoeSizes = restockSelectedShoeSizes;
