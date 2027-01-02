// Validates and saves the item form: new items, edits and restocks.

import { askYesNo } from "../ui/ask.js";
import {
  agreeToReceive,
  askForStockCount,
  askCostChange,
  offerCostToSales,
} from "./stock-questions.js";
import { agreeToday } from "../finance/ask-money.js";
import { readItemExtras } from "./item-extras.js";
import { fmt, money, sanitiseCode } from "../core/format.js";
import { dbGet } from "../db/store.js";
import { UI, toast } from "../ui/dom.js";
import { Validate } from "../ui/validation.js";
import { _overlay } from "../ui/saving-overlay.js";
import { updateHeader } from "../ui/refresh.js";
import { once } from "../ui/once.js";
import { showPage } from "../ui/navigation.js";
import { openSheet } from "./item-detail.js";
import { showSplash } from "../ui/splash.js";
import { removeItemPhoto, setItemPhoto } from "../photos/photo-store.js";
import { activeItems, allItems, setAllItems, types } from "./catalog-state.js";
import { isCategoryActive, isFootwearType } from "./category-tree.js";
import { enrichShoeItems, ensureShoeSizeRecord } from "./shoe-sizes.js";
import {
  STOCK_SOURCES,
  createItem,
  receiveStock,
  saveEditedStock,
  saveItemAttributes,
} from "./stock-transactions.js";
import {
  CODE_MAX_QTY,
  _addFormIsRecord,
  _editingItemId,
  _editShownQty,
} from "./form-state.js";
import {
  clearForm,
  parsePriceInput,
  readProductNotes,
  readStockSource,
  resetInventoryListForNewItem,
} from "./item-form.js";
import {
  exitRestockMode,
  findCodeMatchesForSave,
  showCodeDropdown,
} from "./code-lookup.js";
import { renderList } from "./stock-list.js";
import { renderStockMonitorSummary } from "./stock-monitor.js";
import {
  _addFormPhotoData,
  _addFormPhotoRemoved,
  clearAddFormPhoto,
} from "./item-photo.js";
import { saveShoeItems } from "./save-shoe-items.js";
import {
  _purchaseProcessing,
  _wishStockingFromId,
  setPurchaseProcessing,
  setWishStockingFromId,
} from "../wishlist/state.js";
import { renderWishlistPage } from "../wishlist/page.js";
import {
  markWishlistStockedById,
  markWishlistStockedForItem,
} from "../wishlist/restock.js";
import { _backfillSalesForItem } from "../sales/backfill.js";
import { renderHistoryPage } from "../sales/history-page.js";
import { renderDashboard } from "../reports/dashboard.js";
import { getActiveUnits } from "../settings/units.js";
import { requirePermission } from "../auth/access.js";

async function refreshAfterSave() {
  setAllItems(await activeItems());
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
}

/** Close the wish being stocked, using what was really bought. */
async function finishWish(itemId, qty, unitBuy) {
  if (!_wishStockingFromId) return false;
  await markWishlistStockedById(_wishStockingFromId, itemId, qty, unitBuy);
  setWishStockingFromId(null);
  setPurchaseProcessing(null);
  return true;
}

async function readQtyToAdd() {
  const raw = UI.el("f-qty")?.value || "";
  const qty = Number(raw);
  if (!Validate.restockQty(Number.isInteger(qty) ? qty : NaN, "f-qty")) return null;
  if (qty > CODE_MAX_QTY && !(await askYesNo("Adding " + qty + " units at once. Is that right?"))) return null;
  return qty;
}

function parseSizeId(editId, prefix) {
  const [itemId, size] = editId.replace(prefix, "").split("_");
  return { itemId: Number(itemId), sizeValue: size };
}

/** Add bought pieces to one footwear size, or to a standard item. */
async function restockFromForm(editId) {
  const footwear = editId.startsWith("shoe_restock_");
  const { itemId, sizeValue } = parseSizeId(editId, footwear ? "shoe_restock_" : "restock_");
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Warning: Item not found", "err");
    if (!footwear) exitRestockMode();
    return;
  }
  const size = footwear ? await ensureShoeSizeRecord(item, sizeValue) : null;
  const target = size || item;
  const qty = await readQtyToAdd();
  if (qty == null) return;
  const typedBuy = parsePriceInput(UI.el("f-buy")?.value);
  const typedSell = parsePriceInput(UI.el("f-sell")?.value);
  const buy = Number.isNaN(typedBuy) ? Number(target.buyPrice || item.buyPrice || item.buy || 0) : typedBuy;
  const sell = Number.isNaN(typedSell) ? Number(target.sellPrice || item.sellPrice || item.sell || 0) : typedSell;
  if (!Validate.price(buy, sell, "f-buy", "f-sell")) return;
  const source = readStockSource();
  if (!source) return;
  const agreed = await agreeToReceive(source, qty * buy);
  if (!agreed) return;
  const { saved } = await receiveStock({
    itemId,
    lines: [{ sizeId: size?.id, qty, unitBuy: buy, sell }],
    source,
    ...agreed,
    label: footwear ? "Shoe restock" : "Restock",
  });
  await finishWish(itemId, qty, buy);
  const total = saved[0].after;
  if (footwear) clearForm();
  else exitRestockMode();
  await refreshAfterSave();
  toast((footwear ? "Size " + sizeValue : item.code || item.name) + ": +" + qty + " to " + total, "ok");
  if (footwear) showPage("list");
}

/** The questions an edit raises. Null when it should not be saved. */
async function agreeToEdit({ name, oldBuy, buy, shownQty, qty, source }) {
  const costChange = await askCostChange({ name, before: oldBuy, after: buy, qty: shownQty });
  if (!costChange) return null;
  if (qty === shownQty) return { costChange };
  const bought = qty > shownQty && STOCK_SOURCES[source];
  if (bought) {
    const agreed = await agreeToReceive(source, (qty - shownQty) * buy);
    return agreed && { costChange, ...agreed };
  }
  const extra = await agreeToday();
  return extra && { costChange, extra };
}

function validateEnteredQuantity(isRecord, qtyRaw, qty) {
  if (isRecord) return true;
  if (
    qtyRaw !== "" &&
    (!Number.isFinite(qty) || !Number.isInteger(qty))
  )
    return Validate.fail("Enter a whole-number quantity", "f-qty");
  if (qty < 0) return Validate.fail("Quantity cannot be negative", "f-qty");
  if (qty > 999999)
    return Validate.fail("Quantity exceeds maximum (999,999)", "f-qty");
  return true;
}

async function saveShoeSizeEdit(editId) {
  const notes = readProductNotes();
  if (notes === null) return;
  const { itemId, sizeValue } = parseSizeId(editId, "shoe_edit_");
  const item = await dbGet("items", itemId);
  const size = item && (await ensureShoeSizeRecord(item, sizeValue));
  if (!size) return toast("Size record not found", "err");
  const isRecord = !!_addFormIsRecord;
  const qtyRaw = UI.el("f-qty")?.value || "";
  let qty = Number(qtyRaw);
  if (qtyRaw === "" || !Number.isInteger(qty) || qty < 0 || qty > 999999)
    return Validate.fail("Enter a valid quantity (0 or more)", "f-qty");
  const buy = money(parsePriceInput(UI.el("f-buy")?.value) || size.buyPrice || 0);
  const sell = money(parsePriceInput(UI.el("f-sell")?.value) || size.sellPrice || 0);
  if (!Validate.price(buy, sell, "f-buy", "f-sell")) return;
  const openingCount = !isRecord && !!item.isRecord;
  let stockCountConfirmed = !isRecord && !!size.stockCountConfirmed;
  if (openingCount) {
    const count = await askForStockCount({
      name: (item.name || item.code) + ", size " + sizeValue,
      counts: [{ label: "How many are on the shelf now?", qty }],
      opening: true,
      saving: true,
    });
    if (!count) return;
    qty = count.quantities[0];
    stockCountConfirmed = true;
  }
  const source = isRecord || item.isRecord ? "owned" : readStockSource();
  if (!source) return;
  const shownQty = item.isRecord ? 0 : (_editShownQty ?? Number(size.qty || 0));
  const oldBuy = Number(size.buyPrice || item.buyPrice || 0);
  const answers = openingCount
    ? { costChange: "mistake" }
    : isRecord
      ? {}
      : await agreeToEdit({ name: (item.name || item.code) + ", size " + sizeValue, oldBuy, buy, shownQty, qty, source });
  if (!answers) return;
  const { learned } = await saveEditedStock({
    itemId,
    sizeId: size.id,
    shownQty,
    newQty: qty,
    source,
    openingCount,
    ...answers,
    apply(target, parent) {
      Object.assign(target, { buyPrice: buy, sellPrice: sell, profit: money(sell - buy) });
      parent.notes = notes;
      Object.assign(parent, readItemExtras());
      parent.isRecord = isRecord;
      if (isRecord) target.stockCountConfirmed = false;
      else target.stockCountConfirmed = !!stockCountConfirmed;
    },
  });
  if (learned) await offerCostToSales(item, buy, String(size.size));
  clearForm();
  await refreshAfterSave();
  toast("Size " + sizeValue + " updated - " + fmt(sell), "ok");
  showPage("list");
}

async function saveNewFootwear(code, name, type, keepAdding, isRecord, openingCount) {
  const result = await saveShoeItems(code, name, type, { isRecord, openingCount });
  if (!result) return;
  if (!(await finishWish(result.item.id, result.pieces, result.unitBuy)))
    await markWishlistStockedForItem(result.item, result.pieces);
  clearForm();
  clearAddFormPhoto();
  resetInventoryListForNewItem();
  await refreshAfterSave();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  const message = result.saved + " shoe size(s) saved";
  if (keepAdding) toast(message + ". Add another item.", "ok");
  else {
    showPage("list");
    toast(message + "!", "ok");
  }
}

async function saveItemDetailsFromForm() {
  if (!requirePermission("editStock")) return;
  const itemId = Number(UI.el("edit-id")?.value);
  if (!Number.isSafeInteger(itemId) || itemId <= 0)
    return toast("Item not found.", "err");
  const code = sanitiseCode(UI.el("f-code")?.value || "");
  const name = (UI.el("f-name")?.value || "").trim().replace(/[ \t]+/g, " ");
  if (!name) return Validate.fail("Enter item name", "f-name");
  if (!code) return Validate.fail("Enter item code", "f-code");
  const notes = readProductNotes();
  if (notes === null) return;
  const saved = await saveItemAttributes({ itemId, code, name, notes });
  if (_addFormPhotoRemoved)
    await removeItemPhoto(saved.id, { fbId: saved.fbId });
  else if (_addFormPhotoData)
    await setItemPhoto(saved.id, _addFormPhotoData);
  clearForm();
  clearAddFormPhoto();
  await refreshAfterSave();
  showPage("item-detail");
  await openSheet(saved.id);
  toast("Item details updated", "ok");
}

function validateNumberInputs() {
  for (const field of document.querySelectorAll('#page-add input[type="number"]'))
    if (field.validity.badInput)
      return Validate.fail("Enter numbers only", field.id);
  return true;
}

async function saveSpecialItemForm(editIdRaw) {
  const restocking = /^(shoe_)?restock_/.test(editIdRaw);
  if (!requirePermission(!editIdRaw || restocking ? "addStock" : "editStock"))
    return true;
  if (restocking) {
    await restockFromForm(editIdRaw);
    return true;
  }
  if (editIdRaw.startsWith("shoe_edit_")) {
    await saveShoeSizeEdit(editIdRaw);
    return true;
  }
  return false;
}

async function _saveItem(addNew = false) {
  _overlay.show("Saving...");
  try {
    if (document.getElementById("page-add")?.classList.contains("item-details-edit-mode"))
      return await saveItemDetailsFromForm();
    const keepAdding = addNew && !_wishStockingFromId;
    if (!validateNumberInputs()) return;
    // Use hidden input; fall back to JS variable if input got cleared unexpectedly
    const editIdRaw =
      UI.el("edit-id")?.value || (_editingItemId ? String(_editingItemId) : "");
    if (await saveSpecialItemForm(editIdRaw)) return;

    // COMMON FIELDS
    const type = UI.el("f-type")?.value || "";
    const code = sanitiseCode(UI.el("f-code")?.value || "");
    const name = (UI.el("f-name")?.value || "").trim().replace(/[ \t]+/g, " ");
    const editIdNumber = /^\d+$/.test(editIdRaw) ? Number(editIdRaw) : null;
    const originalForEdit = editIdNumber
      ? await dbGet("items", editIdNumber)
      : null;
    if (editIdNumber && !originalForEdit) {
      toast("Warning: Item not found", "err");
      return;
    }
    const isIncompleteEdit = !!originalForEdit?.incomplete;
    if (!name) {
      return Validate.fail("Enter item name", "f-name");
    }
    if (!isIncompleteEdit && !type.trim()) {
      return Validate.fail("Select a category", "f-type");
    }
    if (
      !isIncompleteEdit &&
      !editIdNumber &&
      !types.some(
        (category) => category.name === type && isCategoryActive(category),
      )
    ) {
      return Validate.fail("Select an active category", "f-type");
    }
    if (!code && !isIncompleteEdit) {
      toast("Warning: Enter item code", "err");
      return;
    }
    if (code && code !== (originalForEdit?.code || "")) {
      const codeMatches = await findCodeMatchesForSave(code);
      const existingCode = codeMatches.find(
        (i) => i.code === code && Number(i.id) !== editIdNumber,
      );
      // Footwear: same code is OK when adding/updating sizes on an existing shoe SKU
      const addingShoeSizes =
        existingCode && isFootwearType(type) && existingCode.isShoe;
      if (existingCode && !addingShoeSizes) {
        showCodeDropdown(codeMatches, code);
        toast(
          "Warning: Item code already exists - select it from the dropdown",
          "err",
        );
        UI.el("f-code")?.focus();
        return;
      }
    }

    // Determine Record Only mode early — affects both shoe and standard paths
    const isRecord = !!_addFormIsRecord;
    const notes = readProductNotes();
    if (notes === null) return;

    // Footwear stock is stored on the selected shoe sizes.
    if (isFootwearType(type) && !editIdRaw) {
      const existingShoe = allItems.find(
        (item) => item.isShoe && String(item.code || "").toLowerCase() === code.toLowerCase(),
      );
      const footwearIsRecord = existingShoe ? !!existingShoe.isRecord : isRecord;
      return await saveNewFootwear(
        code,
        name,
        type,
        keepAdding,
        footwearIsRecord,
        !existingShoe && !footwearIsRecord,
      );
    }

    // STANDARD ADD / EDIT
    const size = UI.el("f-size")?.value.trim() || "";
    const qtyRaw = isRecord ? "0" : UI.el("f-qty")?.value || "";
    let qty = qtyRaw === "" ? 0 : Number(qtyRaw);
    const unit = isRecord ? "" : UI.el("f-unit")?.value || "";
    const buyRaw = UI.el("f-buy")?.value || "";
    const sellRaw = UI.el("f-sell")?.value || "";
    const sellMinRaw = UI.el("f-sell-min")?.value || "";
    const buy = buyRaw === "" ? 0 : money(parsePriceInput(buyRaw));
    const sell = sellRaw === "" ? 0 : money(parsePriceInput(sellRaw));
    const sellPriceMin = sellMinRaw === "" ? 0 : parsePriceInput(sellMinRaw);
    if (!isRecord && qtyRaw === "")
      return Validate.fail("Enter quantity", "f-qty");
    if (
      !isRecord &&
      !getActiveUnits().some((activeUnit) => activeUnit.abbr === unit)
    )
      return Validate.fail("Activate a unit in Settings", "f-unit");
    if (!validateEnteredQuantity(isRecord, qtyRaw, qty)) return;
    if (
      !isRecord &&
      qty > CODE_MAX_QTY &&
      !(await askYesNo("Adding " + qty + " units at once. Is that right?"))
    )
      return;
    if (isIncompleteEdit) {
      if (
        !Validate.moneyOptional(
          buyRaw === "" ? null : buy,
          "f-buy",
          "Buy price",
        )
      )
        return;
    } else if (
      !Validate.moneyRequired(
        buyRaw === "" ? null : buy,
        "f-buy",
        "Buy price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellRaw === "" ? null : sell,
        "f-sell",
        "Sell price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellMinRaw === "" ? null : sellPriceMin,
        "f-sell-min",
        "Minimum sell price",
      )
    )
      return;
    if (sellMinRaw !== "" && sellRaw === "") {
      return Validate.fail(
        "Enter a sell price before setting a minimum sell price",
        "f-sell",
      );
    }
    if (sellRaw !== "" && sell <= buy) {
      return Validate.fail(
        "Sell price must be greater than buy price (" + fmt(buy) + ")",
        "f-sell",
      );
    }
    if (sellPriceMin > 0 && sell > 0 && sellPriceMin >= sell) {
      return Validate.fail(
        "Min sell price must be lower than sell price (" + fmt(sell) + ")",
        "f-sell-min",
      );
    }
    if (sellPriceMin > 0 && buy > 0 && sellPriceMin < buy) {
      if (
        !(await askYesNo(
          "Min sell price (" +
            fmt(sellPriceMin) +
            ") is below buy price (" +
            fmt(buy) +
            "). Confirm?",
        ))
      )
        return;
    }
    const source =
      isRecord || !editIdNumber || originalForEdit?.isRecord
        ? "owned"
        : readStockSource();
    if (!source) return;
    const openingCount =
      !isRecord && (!originalForEdit || !!originalForEdit.isRecord);
    let stockCountConfirmed = !isRecord && !!originalForEdit?.stockCountConfirmed;
    if (openingCount) {
      const count = await askForStockCount({
        name,
        counts: [{ label: "How many are on the shelf now?", qty }],
        opening: true,
        saving: true,
      });
      if (!count) return;
      qty = count.quantities[0];
      stockCountConfirmed = true;
    }
    const fields = {
      type,
      code,
      name,
      notes,
      variant: size,
      buyPrice: buy,
      sellPrice: sell,
      sellPriceMin: sellPriceMin || undefined,
      profit: money(sell - buy),
      unit: unit || undefined,
      isRecord,
      stockCountConfirmed: !isRecord && stockCountConfirmed,
      ...readItemExtras(),
    };

    if (editIdNumber)
      return await saveItemEdit(originalForEdit, { fields, qty, source, incomplete: isIncompleteEdit, typed: [buyRaw, sellRaw] });

    const paidPrice =
      _purchaseProcessing && _purchaseProcessing.wishId === _wishStockingFromId
        ? _purchaseProcessing.unitBuy
        : buy;
    const agreed = {};
    const item = await createItem(
      { ...fields, createdAt: new Date().toISOString() },
      {
        qty,
        source,
        unitBuy: paidPrice,
        openingCount: !isRecord,
        stockCountConfirmed: !isRecord && stockCountConfirmed,
        ...agreed,
      },
    );
    if (_addFormPhotoData) await setItemPhoto(item.id, _addFormPhotoData);
    if (!(await finishWish(item.id, qty, paidPrice))) await markWishlistStockedForItem(item, qty);
    // Link any existing sales with this code to the new item ID
    if ((await _backfillSalesForItem(item)) > 0) renderHistoryPage().catch(() => {});
    clearForm();
    clearAddFormPhoto();
    resetInventoryListForNewItem();
    await refreshAfterSave();
    if (keepAdding) toast("Item saved. Add another item.", "ok");
    else {
      showPage("list");
      showSplash(name, sell, fields.profit);
    }
  } catch (err) {
    if (err.name === "ConstraintError" || err.existing) {
      toast("Warning: This code already exists - restock that item instead", "err");
    } else {
      toast("Warning: Save failed: " + (err.message || "Unknown error"), "err");
      console.error("[SAVE]", err);
    }
  } finally {
    _overlay.hide();
  }
}

/** Save the form over an existing item, after the questions the change raises. */
async function saveItemEdit(original, { fields, qty, source, incomplete, typed }) {
  const shownQty = _editShownQty ?? Number(original.qty || 0);
  const oldBuy = Number(original.buyPrice ?? original.buy ?? 0);
  const { buyPrice: buy, name, isRecord } = fields;
  const openingCount = !isRecord && !!original.isRecord;
  const answers = isRecord || openingCount
    ? {}
    : await agreeToEdit({ name, oldBuy, buy, shownQty, qty, source });
  if (!answers) return;
  if (openingCount) {
    answers.costChange = "mistake";
    answers.source = "owned";
  }
  const { item: saved, learned } = await saveEditedStock({
    itemId: original.id,
    shownQty,
    newQty: qty,
    source,
    openingCount,
    ...answers,
    newCode: fields.code,
    apply(item) {
      Object.assign(item, fields);
      delete item.buy;
      delete item.sell;
      if (incomplete) markMissingDetails(item, ...typed);
    },
  });
  if (_addFormPhotoRemoved)
    await removeItemPhoto(saved.id, { fbId: saved.fbId });
  else if (_addFormPhotoData)
    await setItemPhoto(saved.id, _addFormPhotoData);
  if (learned) await offerCostToSales(saved, buy);
  await _backfillSalesForItem(saved); // keep itemId in sync with any code changes
  clearForm();
  await refreshAfterSave();
  renderHistoryPage().catch(() => {});
  toast("Item updated!", "ok");
  showPage("list");
  return;
}

/** Items first recorded during a sale can be saved before every detail is known. */
function markMissingDetails(item, buyRaw, sellRaw) {
  const missing = [];
  if (!item.type?.trim()) missing.push("category");
  if (!item.code) {
    missing.push("code");
    delete item.code;
  }
  if (buyRaw.trim() === "") {
    missing.push("buyPrice");
    item.buyPrice = null;
  }
  if (sellRaw.trim() === "") {
    missing.push("sellPrice");
    item.sellPrice = null;
  }
  item.incomplete = missing.length > 0;
  item.missingFields = missing;
  if (item.buyPrice == null || item.sellPrice == null) item.profit = null;
}

export const saveItem = once(_saveItem);
