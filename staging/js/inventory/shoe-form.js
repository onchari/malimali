// Footwear size grid and pricing on the item form.

import { UI } from "../ui/dom.js?build=8a9d7e993974";
import { SHOE_SIZE_RANGE_DEFAULTS } from "./catalog-state.js?build=8a9d7e993974";
import {
  categoryRecordIsFootwear,
  getTypeById,
  isFootwearType,
} from "./category-tree.js?build=8a9d7e993974";
import {
  _addTypeBreadcrumbIndicatesFootwear,
  _getAddCascadePathIds,
  getAddCascadePathRecords,
} from "./category-picker.js?build=8a9d7e993974";
import { _addFormIsRecord } from "./form-state.js?build=8a9d7e993974";
import { setSaveBtnLabel } from "./item-form.js?build=8a9d7e993974";

// ═══════════════════════════════════════════════════════════
// LOW STOCK BADGE IN HEADER
// ═══════════════════════════════════════════════════════════

/* ===== shoe-management.js ===== */
export function renderShoeSizeButtons() {
  const wrap = document.getElementById("shoe-size-picker");
  if (!wrap) return;
  const { min, max } = getShoeSizeRange();
  const container = document.getElementById("shoe-size-picker-buttons");
  if (!container) return;
  wrap.hidden = false;
  const sizes = Array.from({ length: max - min + 1 }, (_, index) => min + index);
  container.replaceChildren();
  container.hidden = false;
  sizes.forEach((size) => {
    const btn = document.createElement("button");
    const isLocked = _shoeState.lockedSizes.has(size);
    const isSelected = _shoeState.sizes.has(size);
    btn.type = "button";
    btn.className =
      "sz-btn" +
      (isSelected ? " sz-active" : "") +
      (isLocked ? " sz-locked" : "");
    btn.id = "sz-" + size;
    btn.textContent = String(size);
    btn.setAttribute("aria-pressed", String(isSelected));
    if (isLocked) {
      btn.disabled = true;
      btn.title = "Already in stock";
    } else {
      btn.onclick = () => toggleShoeSize(size);
    }
    container.appendChild(btn);
  });
}

export function setShoeMode(mode) {
  _shoeState.perSizeMode = mode === "persize";

  const modeToggle = document.getElementById("shoe-mode-toggle");
  if (modeToggle) modeToggle.checked = _shoeState.perSizeMode;
  const sharedLabel = document.getElementById("shoe-mode-shared-label");
  const perSizeLabel = document.getElementById("shoe-mode-persize-label");
  if (sharedLabel)
    sharedLabel.classList.toggle("active", !_shoeState.perSizeMode);
  if (perSizeLabel)
    perSizeLabel.classList.toggle("active", _shoeState.perSizeMode);

  // Show/hide panels
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap)
    sharedWrap.style.display = _shoeState.perSizeMode ? "none" : "block";
  if (perSizeWrap)
    perSizeWrap.style.display = _shoeState.perSizeMode ? "block" : "none";

  // Rebuild per-size rows when switching to per-size
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}
window.setShoeSizePrices = (perSize) => setShoeMode(perSize ? "persize" : "shared");

export function updateShoeCollectiveSummary() {
  renderShoeSummary();
}
window.updateShoeCollectiveSummary = updateShoeCollectiveSummary;

function toggleShoeSize(s) {
  if (_shoeState.lockedSizes.has(s)) return; // already in stock - restock-mode disables these
  if (_shoeState.sizes.has(s)) _shoeState.sizes.delete(s);
  else _shoeState.sizes.add(s);

  renderShoeSizeButtons();
  showShoePricingPanel();

  // If switching to persize and rows already rendered, rebuild them
  if (_shoeState.perSizeMode) renderShoeRows();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.toggleShoeSize = toggleShoeSize;

export function renderShoeRows() {
  const rows = document.getElementById("shoe-rows");
  if (!rows) return;
  if (!_shoeState.perSizeMode) {
    rows.innerHTML = "";
    return;
  }
  const sorted = _shoeState.sortedSizes;
  rows.innerHTML = sorted
    .map(
      (s) =>
        '<div class="shoe-row">' +
        '<span class="shoe-sz-lbl">' +
        s +
        "</span>" +
        '<input type="number" class="shoe-cell" id="shr-qty-' +
        s +
        '" min="0" inputmode="numeric" placeholder="Qty">' +
        '<input type="number" step="any" class="shoe-cell" id="shr-buy-' +
        s +
        '" min="0" inputmode="decimal" placeholder="BP">' +
        '<input type="number" step="any" class="shoe-cell" id="shr-sell-' +
        s +
        '" min="0" inputmode="decimal" placeholder="SP">' +
        "</div>",
    )
    .join("");
  updateShoeCollectiveSummary();
}

export function renderShoeSummary() {
  const sorted = _shoeState.sortedSizes;
  const saveBtn = UI.el("save-btn");
  const panel = UI.el("shoe-size-panel");
  if (saveBtn && panel && panel.style.display !== "none" && sorted.length) {
    setSaveBtnLabel(
      "Save " + sorted.length + " size" + (sorted.length > 1 ? "s" : ""),
    );
  }
}

class ShoeState {
  constructor() {
    this.reset();
  }

  reset() {
    this.sizes = new Set(); // selected size numbers
    this.perSizeMode = false; // true = per-size pricing
    this.lockedSizes = new Set(); // sizes already in stock - not selectable (restock-mode)
  }

  // Add or remove a size
  toggleSize(s) {
    if (this.sizes.has(s)) this.sizes.delete(s);
    else this.sizes.add(s);
  }

  // Sorted array of selected sizes
  get sortedSizes() {
    return [...this.sizes].sort((a, b) => a - b);
  }

  // True if at least one size selected
  get hasSelection() {
    return this.sizes.size > 0;
  }
}

export const _shoeState = new ShoeState();

function _pathIdsIndicateFootwear(pathIds) {
  if (!pathIds || !pathIds.length) return false;
  return pathIds.some((id) => {
    const rec = getTypeById(id);
    return rec && categoryRecordIsFootwear(rec);
  });
}

export function _isFootwearAddFormActive() {
  return !!document
    .getElementById("page-add")
    ?.classList.contains("footwear-add-mode");
}

export function syncAddCascadeFootwearDataset(pathIds) {
  const wrap = document.getElementById("f-type-cascade");
  if (!wrap) return;
  const ids = pathIds || _getAddCascadePathIds();
  const typeVal = (UI.el("f-type")?.value || "").trim();
  const footwear = !!(
    (typeVal && isFootwearType(typeVal)) ||
    _pathIdsIndicateFootwear(ids) ||
    _addTypeBreadcrumbIndicatesFootwear()
  );
  if (footwear) wrap.dataset.footwearMode = "1";
  else delete wrap.dataset.footwearMode;
}

export function isAddFormFootwearContext() {
  const wrap = document.getElementById("f-type-cascade");
  if (wrap?.dataset.footwearMode === "1") return true;

  const type = (UI.el("f-type")?.value || "").trim();
  if (type && isFootwearType(type)) return true;

  const pathIds = _getAddCascadePathIds();
  if (_pathIdsIndicateFootwear(pathIds)) return true;

  if (getAddCascadePathRecords().some(categoryRecordIsFootwear)) return true;
  if (_addTypeBreadcrumbIndicatesFootwear()) return true;

  return false;
}

export function showShoePricingPanel() {
  if (!_isFootwearAddFormActive()) return;
  const rowsWrap = document.getElementById("shoe-rows-wrap");
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  if (rowsWrap) rowsWrap.style.display = "block";
  if (sharedWrap && !_shoeState.perSizeMode)
    sharedWrap.style.display = "block";
}

function prepareShoeSizePickerUI() {
  renderShoeSizeButtons();
  showShoePricingPanel();
}

export function applyAddFormFootwearUI(isShoe) {
  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("footwear-add-mode", !!isShoe);
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  const sizeField = document.getElementById("f-size-field");
  const modeToggle = document.getElementById("item-mode-toggle");
  const inRestock = pageAdd?.classList.contains("restock-mode");
  if (inRestock) {
    if (shoePanel) shoePanel.style.display = "none";
    if (stdPricing) stdPricing.style.display = "block";
    if (modeToggle) modeToggle.style.display = "none";
    return;
  }
  if (modeToggle) modeToggle.style.removeProperty("display");
  const showShoePanel = isShoe && !_addFormIsRecord;
  if (shoePanel) shoePanel.style.display = showShoePanel ? "block" : "none";
  if (stdPricing) stdPricing.style.display = showShoePanel ? "none" : "";
  // Hide the text size/variant field for footwear (sizes tracked externally)
  if (sizeField) sizeField.style.display = showShoePanel ? "none" : "";
  if (showShoePanel) prepareShoeSizePickerUI();
}

export function getShoeSizeRange() {
  return SHOE_SIZE_RANGE_DEFAULTS;
}

