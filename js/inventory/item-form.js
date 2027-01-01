// The add and edit item form.

import { showItemExtras } from "./item-extras.js";
import { CHANGE_REASONS, STOCK_SOURCES } from "./stock-transactions.js";
import { readableStockQty } from "./stock-ledger.js";
import { escapeHtml, fmt } from "../core/format.js";
import { dbGet } from "../db/store.js";
import { UI, toast } from "../ui/dom.js";
import { Validate } from "../ui/validation.js";
import { showPage } from "../ui/navigation.js";
import { getItemPhoto } from "../photos/photo-store.js";
import { types } from "./catalog-state.js";
import { isCategoryActive } from "./category-tree.js";
import {
  ensureShoeSizeRecord,
  findShoeSizeRecord,
  getShoeSizes,
} from "./shoe-sizes.js";
import { setAddFormType, setAddTypeLocked } from "./category-picker.js";
import { showInventoryTab } from "./navigation.js";
import {
  _addFormIsRecord,
  _addFormWasFootwear,
  _selectedShoeSize,
  setAddFormIsRecord,
  setAddFormWasFootwear,
  setEditingItemId,
  setPreloadShoeCode,
  setShoeCollectionRestockItemId,
  setEditShownQty,
} from "./form-state.js";
import { clearCodeMatchSelect, hideCodeDropdown } from "./code-lookup.js";
import {
  setActiveTrackingFilter,
  setActiveTypeFilter,
} from "./stock-filters.js";
import { closeSheet, currentDetailId, openSheet } from "./item-detail.js";
import { applyAddFormPhotoPreview, clearAddFormPhoto } from "./item-photo.js";
import { renderItemUnitOptions } from "./item-units.js";
import {
  hideRestockView,
  resetShoeUiPanels,
  hideRestockBanner,
} from "./restock-view.js";
import {
  _shoeState,
  applyAddFormFootwearUI,
  isAddFormFootwearContext,
} from "./shoe-form.js";
import { setWishStockingFromId } from "../wishlist/state.js";

export function parsePriceInput(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const parsed = Number(raw.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// ===== SAVE ITEM =====
export function resetInventoryListForNewItem() {
  setActiveTypeFilter("all");
  setActiveTrackingFilter("all");
  const search = UI.el("search");
  if (search) search.value = "";
  const clearSearch = UI.el("search-clear");
  if (clearSearch) clearSearch.style.display = "none";
}

export function readProductNotes() {
  const notes = String(UI.el("f-notes")?.value || "").trim();
  if (notes.length > 150) {
    Validate.fail("Product notes must be 150 characters or fewer", "f-notes");
    return null;
  }
  const wordCount = notes ? notes.split(/\s+/).length : 0;
  if (wordCount > 20) {
    Validate.fail("Product notes must be 20 words or fewer", "f-notes");
    return null;
  }
  return notes;
}

/** Fill the "how did you get this stock" list for adding, restocking or editing. */
export function renderStockSource(mode) {
  const field = UI.el("f-stock-source-field");
  const select = UI.el("f-stock-source");
  const label = UI.el("f-stock-source-label");
  if (!field || !select) return;
  select.dataset.mode = mode;
  field.hidden = mode === "add" || (mode !== "restock" && _addFormIsRecord);
  if (mode === "add") {
    select.innerHTML = "";
    return;
  }
  if (label)
    label.textContent =
      mode === "edit" ? "If you change the quantity, why?" : "How did you get this stock?";
  const first =
    mode === "edit"
      ? Object.entries(CHANGE_REASONS).map(([value, text]) => `<option value="${value}">${text}</option>`).join("")
      : "";
  const sources = Object.entries(STOCK_SOURCES)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");
  select.innerHTML = mode === "edit" ? `<optgroup label="Nothing was bought">${first}</optgroup><optgroup label="More pieces came in">${sources}</optgroup>` : first + sources;
}

/** The chosen source, or null after showing what is missing. */
export function readStockSource() {
  const select = UI.el("f-stock-source");
  if (select?.dataset.mode === "add") return "cash";
  if (!select || select.value) {
    return select ? select.value : "cash";
  }
  Validate.fail("Choose how you got this stock", "f-stock-source");
  return null;
}

export function clearForm() {
  UI.el("edit-id").value = "";
  delete UI.el("edit-id").dataset.originalRecord;
  setEditingItemId(null); // clear JS-side edit tracker
  // Default to General category; fall back to empty if it doesn't exist
  const _defaultType = types.find(
    (t) => t.name === "General" && isCategoryActive(t),
  )
    ? "General"
    : "";
  setAddFormType(_defaultType, { skipTypeChange: true });
  UI.el("f-code").value = "";
  UI.el("f-name").value = "";
  UI.el("f-notes").value = "";
  showItemExtras();
  UI.el("f-size").value = "";
  UI.el("f-qty").value = "";
  UI.el("f-buy").value = "";
  UI.el("f-sell").value = "";
  const _fSellMin = UI.el("f-sell-min");
  if (_fSellMin) _fSellMin.value = "";
  const pp = UI.el("profit-preview");
  if (pp) pp.style.display = "none";
  setSaveBtnLabel("Save & Add New");
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.textContent = "";
    ml.hidden = true;
  }
  setAddFormSubtitle();

  // Re-enable any locked fields
  ["f-code", "f-name", "f-size", "f-qty", "f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "";
      el.style.cursor = "";
    }
  });
  setAddTypeLocked(false);

  _shoeState.reset();
  setShoeCollectionRestockItemId(null);
  resetShoeUiPanels();
  setAddFormWasFootwear(false);
  setAddFormIsRecord(false);
  setPreloadShoeCode("");
  setEditShownQty(null);
  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.remove("footwear-add-mode");
  const cascadeWrap = document.getElementById("f-type-cascade");
  if (cascadeWrap) delete cascadeWrap.dataset.footwearMode;
  ["shoe-shared-qty", "shoe-shared-buy", "shoe-shared-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  hideRestockBanner();
  hideRestockView();
  setWishStockingFromId(null);
  onTypeChange();

  setItemMode(true);
  renderStockSource("add");

  clearCodeMatchSelect();
  hideCodeDropdown();
}


export function cancelEdit() {
  clearForm();
  clearAddFormPhoto();
  showInventoryTab("stock");
}

export async function editItem() {
  try {
    const item = await dbGet("items", currentDetailId);
    if (!item) {
      toast("Item not found.", "err");
      return;
    }
    closeSheet();

    if (item.isShoe) {
      const size = _selectedShoeSize;
      if (!size) {
        toast("Warning: Select a size first before editing", "err");
        setTimeout(() => openSheet(item.id), 100);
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
      setEditingItemId(null); // shoe edits use shoe_edit_ prefix, not _editingItemId
      UI.el("edit-id").value = "shoe_edit_" + item.id + "_" + size;
      UI.el("edit-id").dataset.originalRecord = String(!!item.isRecord);
      setAddFormType(item.type || "", { skipTypeChange: true });
      renderItemUnitOptions(item.unit || "");
      setItemMode(!!item.isRecord);
      UI.el("stock-count-confirmed").checked = !!sizeRec.stockCountConfirmed;
      UI.el("f-code").value = item.code || "";
      UI.el("f-name").value = item.name || "";
      UI.el("f-notes").value = item.notes || "";
      showItemExtras(item);
      UI.el("f-size").value = size;
      const shownQty = await readableStockQty(sizeRec, sizeRec.id);
      UI.el("f-qty").value = shownQty;
      setEditShownQty(shownQty);
      renderStockSource("edit");
      UI.el("f-buy").value = sizeRec.buyPrice || item.defaultBuy || "";
      UI.el("f-sell").value = sizeRec.sellPrice || item.defaultSell || "";
      showPage("add");
      ["f-code", "f-name", "f-size"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = true;
          el.style.opacity = "0.45";
          el.style.cursor = "not-allowed";
        }
      });
      setAddTypeLocked(true);
      const shoePanel = UI.el("shoe-size-panel");
      const stdPricing = UI.el("std-pricing-section");
      const sizeField = document.getElementById("f-size-field");
      if (shoePanel) shoePanel.style.display = "none";
      if (stdPricing) stdPricing.style.display = "block";
      if (sizeField) sizeField.style.display = "block";
      setSaveBtnLabel("Save size " + size);
      const _ml1 = UI.el("form-mode-label");
      if (_ml1) {
        _ml1.hidden = false;
        _ml1.textContent = "Edit - " + item.code + " Size " + size;
      }
      updateProfitPreview();
      return;
    }

    // ── STANDARD ITEM EDIT ────────────────────────────────────────
    setEditingItemId(item.id); // store reliably in JS variable
    showPage("add");
    UI.el("edit-id").value = item.id;
    UI.el("edit-id").dataset.originalRecord = String(!!item.isRecord);
    setAddFormType(item.type || "", { skipTypeChange: true });
    renderItemUnitOptions(item.unit || "");
    setItemMode(!!item.isRecord);
    UI.el("stock-count-confirmed").checked = !!item.stockCountConfirmed;
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    showItemExtras(item);
    UI.el("f-size").value = item.variant || item.size || ""; // normalized field name
    const shownQty = item.isRecord ? 0 : await readableStockQty(item);
    UI.el("f-qty").value = shownQty;
    setEditShownQty(shownQty);
    renderStockSource("edit");
    UI.el("f-buy").value = item.buyPrice || item.buy || "";
    UI.el("f-sell").value = item.sellPrice || item.sell || "";
    const _editSellMin = UI.el("f-sell-min");
    if (_editSellMin) _editSellMin.value = item.sellPriceMin || "";
    setAddTypeLocked(false);
    setSaveBtnLabel("Save changes");
    const _ml2 = UI.el("form-mode-label");
    if (_ml2) {
      _ml2.hidden = false;
      _ml2.textContent = "Edit - " + (item.name || item.code);
    }
    onTypeChange();
    updateProfitPreview();
    const existingPhoto = getItemPhoto(item.id);
    if (existingPhoto) applyAddFormPhotoPreview(existingPhoto);
  } catch (e) {
    console.error("[editItem]", e);
    toast("Error: " + e.message, "err");
  }
}

export function setAddFormSubtitle(text) {
  const el = document.getElementById("add-form-sub");
  if (!el) return;
  const t = (text || "").trim();
  el.textContent = t;
  el.hidden = !t;
}

export function setSaveBtnLabel(label, icon) {
  const sb = UI.el("save-btn");
  if (sb) {
    const ic = icon || "fa-check";
    sb.innerHTML = '<i class="fa-solid ' + ic + '"></i> ' + escapeHtml(label);
  }
  const saveOnlyBtn = UI.el("save-only-btn");
  if (saveOnlyBtn) {
    const editId = UI.el("edit-id")?.value || "";
    saveOnlyBtn.hidden =
      !!editId ||
      label === "Save" ||
      label === "Save new sizes";
  }
}

export function updateProfitPreview() {
  const buy = parsePriceInput(UI.el("f-buy")?.value) || 0;
  const sell = parsePriceInput(UI.el("f-sell")?.value) || 0;
  const sellMin = parsePriceInput(UI.el("f-sell-min")?.value) || 0;
  const qty = parseInt(UI.el("f-qty")?.value) || 0;
  const preview = UI.el("profit-preview");
  if (!preview) return;

  if (buy > 0 && sell > 0) {
    const profitMax = sell - buy;
    const profitMin = sellMin > 0 ? sellMin - buy : profitMax;
    const hasRange = sellMin > 0 && sellMin < sell;
    const marginMax = ((profitMax / sell) * 100).toFixed(1);
    const colorMin = profitMin >= 0 ? "var(--primary)" : "var(--error)";

    const ppProfit = document.getElementById("pp-profit");
    const ppMargin = document.getElementById("pp-margin");
    const ppTotal = document.getElementById("pp-total");
    const ppTotalRow = document.getElementById("pp-total-row");

    if (ppProfit) {
      ppProfit.textContent = hasRange
        ? (profitMin >= 0 ? "+" : "") +
          fmt(profitMin) +
          " – " +
          (profitMax >= 0 ? "+" : "") +
          fmt(profitMax)
        : (profitMax >= 0 ? "+" : "") + fmt(profitMax);
      ppProfit.style.color = colorMin;
    }
    if (ppMargin) {
      ppMargin.textContent = marginMax + "%";
      ppMargin.style.color = profitMax >= 0 ? "var(--primary)" : "var(--error)";
    }

    if (qty > 0) {
      if (ppTotal) {
        ppTotal.textContent = hasRange
          ? (profitMin >= 0 ? "+" : "") +
            fmt(profitMin * qty) +
            " – " +
            (profitMax >= 0 ? "+" : "") +
            fmt(profitMax * qty)
          : (profitMax >= 0 ? "+" : "") + fmt(profitMax * qty);
        ppTotal.style.color = colorMin;
      }
      if (ppTotalRow) ppTotalRow.style.display = "";
    } else {
      if (ppTotalRow) ppTotalRow.style.display = "none";
    }

    const ppBuy = document.getElementById("pp-buy");
    const ppSell = document.getElementById("pp-sell");
    if (ppBuy) ppBuy.textContent = fmt(buy);
    if (ppSell)
      ppSell.textContent = hasRange
        ? fmt(sellMin) + " – " + fmt(sell)
        : fmt(sell);

    preview.style.display = "block";
  } else {
    preview.style.display = "none";
  }
}

export function setItemMode(isRecord) {
  setAddFormIsRecord(!!isRecord);

  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("record-only-mode", !!isRecord);

  // Sync checkbox state (called programmatically during clearForm)
  const toggleInput = document.getElementById("mode-toggle-input");
  if (toggleInput) toggleInput.checked = !isRecord;

  // Highlight the active label
  const modeBar = document.getElementById("item-mode-toggle");
  const optRecord = document.getElementById("mode-opt-record");
  const optTrack = document.getElementById("mode-opt-track");
  if (optRecord) optRecord.classList.toggle("mode-opt-active", !!isRecord);
  if (optTrack) optTrack.classList.toggle("mode-opt-active", !isRecord);
  if (modeBar) modeBar.classList.toggle("record-mode", !!isRecord);

  // Show/hide qty and keep the mode guidance beside the switch.
  const qtyField = document.getElementById("f-stock-row");
  const countRow = document.getElementById("stock-count-confirmation");
  const countCheckbox = document.getElementById("stock-count-confirmed");
  const editId = UI.el("edit-id");
  const needsOpeningCount =
    !isRecord &&
    (!editId?.value || editId.dataset.originalRecord === "true");
  if (countRow) countRow.hidden = !!isRecord;
  if (countCheckbox) {
    countCheckbox.required = needsOpeningCount;
    if (isRecord) countCheckbox.checked = false;
  }
  renderItemUnitOptions();
  const recordNote = document.getElementById("record-mode-note");
  const recordMessage = document.getElementById("record-mode-message");
  if (recordMessage) {
    recordMessage.textContent = isRecord
      ? "Qty not tracked - item always shows as available for sale."
      : "Qty is tracked - ALWAYS enter the correct item quantities.";
  }
  if (recordNote) recordNote.classList.toggle("track-mode-note", !isRecord);
  if (isRecord) {
    if (qtyField) qtyField.style.display = "none";
    const qtyEl = document.getElementById("f-qty");
    if (qtyEl) qtyEl.value = "0";
  } else {
    if (qtyField) qtyField.style.removeProperty("display");
  }

  // Keep the footwear size editor visible across tracking-mode changes.
  applyAddFormFootwearUI(isAddFormFootwearContext());
  const sourceField = UI.el("f-stock-source-field");
  if (sourceField) {
    const sourceMode = UI.el("f-stock-source")?.dataset.mode;
    sourceField.hidden = sourceMode === "add" || (!!isRecord && sourceMode !== "restock");
  }
}

export function onTypeChange() {
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  if (!shoePanel || !stdPricing) return;

  const isShoe = isAddFormFootwearContext();
  if (isShoe !== _addFormWasFootwear) {
    _shoeState.reset();
    if (!isShoe) resetShoeUiPanels();
    setPreloadShoeCode("");
  }
  setAddFormWasFootwear(isShoe);

  applyAddFormFootwearUI(isShoe);
}

export function stockCountQuantityChanged() {
  const checkbox = document.getElementById("stock-count-confirmed");
  if (checkbox) checkbox.checked = false;
  updateProfitPreview();
}
window.stockCountQuantityChanged = stockCountQuantityChanged;
