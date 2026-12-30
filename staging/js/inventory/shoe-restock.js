// Restocks and edits footwear sizes.

import { requirePermission } from "../auth/access.js?build=d9bfc86dade7";
import { once } from "../ui/once.js?build=d9bfc86dade7";
import { sizesOfItem } from "./stock-ledger.js?build=d9bfc86dade7";
import { dbAll, dbGet } from "../db/store.js?build=d9bfc86dade7";
import { UI, toast } from "../ui/dom.js?build=d9bfc86dade7";
import { Validate } from "../ui/validation.js?build=d9bfc86dade7";
import { updateHeader } from "../ui/refresh.js?build=d9bfc86dade7";
import { showPage } from "../ui/navigation.js?build=d9bfc86dade7";
import { allItems, setAllItems, activeItems } from "./catalog-state.js?build=d9bfc86dade7";
import {
  enrichShoeItems,
  ensureShoeSizeRecord,
  findShoeSizeRecord,
  getShoeSizes,
} from "./shoe-sizes.js?build=d9bfc86dade7";
import { agreeToReceive } from "./stock-questions.js?build=d9bfc86dade7";
import { receiveStock, STOCK_SOURCES } from "./stock-transactions.js?build=d9bfc86dade7";
import { setAddFormType, setAddTypeLocked } from "./category-picker.js?build=d9bfc86dade7";
import {
  _bulkShoeRestock,
  _preloadShoeCode,
  setBulkShoeRestock,
  setPreloadShoeCode,
  setShoeCollectionRestockItemId,
  setEditShownQty,
} from "./form-state.js?build=d9bfc86dade7";
import {
  onTypeChange,
  setSaveBtnLabel,
  updateProfitPreview,
  renderStockSource,
} from "./item-form.js?build=d9bfc86dade7";
import { renderList } from "./stock-list.js?build=d9bfc86dade7";
import { closeSheet, openSheet } from "./item-detail.js?build=d9bfc86dade7";
import { showRestockView } from "./restock-view.js?build=d9bfc86dade7";
import {
  _shoeState,
  getShoeSizeRange,
  isAddFormFootwearContext,
  renderShoeRows,
  renderShoeSizeButtons,
  renderShoeSummary,
  showShoePricingPanel,
  updateShoeCollectiveSummary,
} from "./shoe-form.js?build=d9bfc86dade7";
import { renderDashboard } from "../reports/dashboard.js?build=d9bfc86dade7";

export async function preloadShoeSizesForAdd(code) {
  if (!code || !isAddFormFootwearContext()) return;
  const items = allItems && allItems.length ? allItems : await activeItems();
  const product = items.find((i) => i.code === code && i.isShoe);
  if (!product) return;
  if (_preloadShoeCode === code) return;
  setPreloadShoeCode(code);
  _shoeState.sizes.clear();
  const records = await getShoeSizes(code);
  if (!records.length) return;

  const { min, max } = getShoeSizeRange();
  records.forEach((sz) => {
    if (sz.size >= min && sz.size <= max) _shoeState.sizes.add(sz.size);
  });
  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}

// ── Restock an existing footwear collection - only missing/out-of-stock
// sizes are selectable. Sizes already carrying stock (qty > 0) are locked.
async function preloadShoeSizesForRestock(code) {
  _shoeState.reset();
  const records = await getShoeSizes(code);
  records
    .filter((r) => (r.qty || 0) > 0)
    .forEach((r) => _shoeState.lockedSizes.add(Number(r.size)));
  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.preloadShoeSizesForRestock = preloadShoeSizesForRestock;

// Entry point: "Restock" button on a footwear collection's stock-list header.
async function openShoeCollectionRestock(code) {
  const items = allItems && allItems.length ? allItems : await activeItems();
  const item = items.find((i) => i.code === code && i.isShoe);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  setShoeCollectionRestockItemId(item.id);
  showPage("add");
  setTimeout(async () => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("edit-id").value = "";
    onTypeChange();

    ["f-code", "f-name"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save new sizes");
    const ml = UI.el("form-mode-label");
    if (ml) {
      ml.hidden = false;
      ml.textContent =
        "Restock " + item.code + " - missing & out-of-stock sizes only";
    }
    await preloadShoeSizesForRestock(item.code);
  }, 100);
}
window.openShoeCollectionRestock = openShoeCollectionRestock;

export function openBulkShoeRestockSheet(itemId, sizes) {
  setBulkShoeRestock({ itemId, sizes: [...sizes] });
  let sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "bulk-shoe-restock-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML = '<div class="sheet" id="bulk-shoe-restock-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeBulkShoeRestock();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("bulk-shoe-restock-inner");
  inner.innerHTML =
    '<div class="sheet-handle"></div>' +
    '<div class="sheet-title">Restock sizes</div>' +
    '<div style="font-size:var(--text-md);font-weight:600;font-family:var(--font);color:var(--primary);margin-bottom:12px;">' +
    sizes.join(", ") +
    "</div>" +
    '<input id="bulk-shoe-restock-qty" type="number" min="1" inputmode="numeric" placeholder="Qty to add to each size" ' +
    'style="width:100%;padding:12px 16px;border:1px solid var(--outline-variant);border-radius:var(--radius-md);font-size:var(--text-lg);font-weight:600;font-family:var(--font);background:var(--background);outline:none;margin-bottom:12px;">' +
    '<label class="add-label" for="bulk-shoe-restock-source">Paid with</label>' +
    '<select class="add-select" id="bulk-shoe-restock-source" style="margin-bottom:12px;">' +
    Object.entries(STOCK_SOURCES)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("") +
    "</select>" +
    '<div class="detail-restock-actions">' +
    '<button data-click="confirmBulkShoeRestock()" class="detail-restock-confirm">RESTOCK</button>' +
    '<button data-click="closeBulkShoeRestock()" class="detail-restock-cancel">Cancel</button>' +
    "</div>";

  sheet.classList.add("open");
  setTimeout(
    () => document.getElementById("bulk-shoe-restock-qty")?.focus(),
    80,
  );
}

function closeBulkShoeRestock() {
  const sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeBulkShoeRestock = closeBulkShoeRestock;

const confirmBulkShoeRestock = once(async function () {
  if (!_bulkShoeRestock || !requirePermission("addStock")) return;
  const qty = Number(document.getElementById("bulk-shoe-restock-qty")?.value || 0);
  if (!Validate.restockQty(Number.isInteger(qty) ? qty : NaN, "bulk-shoe-restock-qty")) return;
  const { itemId, sizes } = _bulkShoeRestock;
  try {
    const item = await dbGet("items", itemId);
    if (!item) return toast("Item not found", "err");
    const wanted = new Set(sizes.map(Number));
    const records = sizesOfItem(item, await dbAll("shoe_sizes")).filter((record) =>
      wanted.has(Number(record.size)),
    );
    const source = document.getElementById("bulk-shoe-restock-source")?.value || "cash";
    const agreed = await agreeToReceive(source, records.reduce((sum, record) => sum + qty * Number(record.buyPrice || item.buyPrice || 0), 0));
    if (!agreed) return;
    await receiveStock({
      itemId,
      lines: records.map((record) => ({ sizeId: record.id, qty })),
      source,
      ...agreed,
      label: "Shoe restock",
    });
    closeBulkShoeRestock();
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    toast("Added " + qty + " to " + records.length + " sizes", "ok");
    await openSheet(itemId);
  } catch (error) {
    console.error("[confirmBulkShoeRestock]", error);
    toast("Restock failed: " + error.message, "err");
  }
});
window.confirmBulkShoeRestock = confirmBulkShoeRestock;

// ── Shoe size action handlers ─────────────────────────────────────
export async function openShoeSizeRestock(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  closeShoeSizeActions();
  closeSheet();
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("edit-id").value = "shoe_restock_" + itemId + "_" + size;
    UI.el("f-size").value = size;
    UI.el("f-qty").value = "";
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    setAddTypeLocked(true);
    showRestockView({
      code: item.code,
      name: item.name,
      type: item.type,
      size,
      stock: sizeRec.qty || 0,
      stockUnit: " pcs",
      buy: sizeRec.buyPrice || item.buyPrice || 0,
      sell: sizeRec.sellPrice || item.sellPrice || 0,
    });
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeRestock = openShoeSizeRestock;

async function openShoeSizeEdit(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("f-size").value = size;
    UI.el("f-qty").value = sizeRec.qty ?? "";
    setEditShownQty(Number(sizeRec.qty) || 0);
    renderStockSource("edit");
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    UI.el("edit-id").value = "shoe_edit_" + itemId + "_" + size;
    onTypeChange();
    ["f-code", "f-name", "f-size"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save size " + size);
    const _ml3 = UI.el("form-mode-label");
    if (_ml3) {
      _ml3.hidden = false;
      _ml3.textContent = "Edit size " + size + " - " + item.code;
    }
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeEdit = openShoeSizeEdit;

export async function closeShoeSizeActions() {
  const sheet = document.getElementById("shoe-size-action-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeShoeSizeActions = closeShoeSizeActions;
