// Footwear size cards and selection on the detail sheet.

import { toast } from "../ui/dom.js";
import { LOW_STOCK_LEVEL, activeItems } from "./catalog-state.js";
import { getShoeSizes } from "./shoe-sizes.js";
import { readableStockQty } from "./stock-ledger.js";
import { _selectedShoeSizes, setSelectedShoeSize } from "./form-state.js";
import { closeSheet, openSheet } from "./item-detail.js";
import { openBulkShoeRestockSheet, openShoeSizeRestock } from "./shoe-restock.js";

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
  await openSheet(item.id, Number(size));
}
window.openShoeSizeCard = openShoeSizeCard;

// ===== DETAIL SHEET =====

export async function renderShoeDetailGrid(item, onlySize = null) {
  const wrap = document.getElementById("sh-shoe-sizes");
  if (!wrap || !item) return;

  const allSizes = (await getShoeSizes(item.code))
    .filter((s) => Number.isFinite(Number(s.size)))
    .sort((a, b) => Number(a.size) - Number(b.size));
  const sizes = onlySize == null
    ? allSizes
    : allSizes.filter((size) => Number(size.size) === Number(onlySize));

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
        const content =
          "<strong>" + n + "</strong><small>" +
          (quantity > 0 ? quantity + " pcs" : "Out") +
          "</small>";
        return onlySize == null
          ? '<button type="button" class="sh-detail-size-btn' +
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
              content +
              "</button>"
          : '<div class="sh-detail-size-btn' +
              state +
              ' selected" data-sh-size="' +
              n +
              '">' +
              content +
              "</div>";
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
