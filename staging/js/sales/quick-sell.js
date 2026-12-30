// Quick sale for items not yet in stock.

import { requirePermission } from "../auth/access.js?build=b260b2199a62";
import { closeShoeSizeActions } from "../inventory/shoe-restock.js?build=b260b2199a62";
import { closeSheet } from "../inventory/item-detail.js?build=b260b2199a62";
import { readableStockQty } from "../inventory/stock-ledger.js?build=b260b2199a62";
import { addToCart, cartQty, cartQtyLike } from "./cart.js?build=b260b2199a62";
import {
  checkPayments,
  mpesaCodeIsNew,
  readCustomer,
  readPaymentDetails,
  resetPaymentBoxes,
  showCustomerFields,
  showPaymentDetails,
} from "./payment-fields.js?build=b260b2199a62";
import { approvalOf, approvePrice, approveSale } from "./approval.js?build=b260b2199a62";
import { once } from "../ui/once.js?build=b260b2199a62";
import { escapeHtml, sanitiseCode, fmt, money } from "../core/format.js?build=b260b2199a62";
import { dbGet } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import { forgetTyping, mayLeave } from "../ui/sheets.js?build=b260b2199a62";
import { showPage } from "../ui/navigation.js?build=b260b2199a62";
import {
  _categoryHasActiveChildren,
  isCategoryActive,
  walkCategoryTree,
} from "../inventory/category-tree.js?build=b260b2199a62";
import { saveCheckout } from "./transactions.js?build=b260b2199a62";
import {
  afterSaleSaved,
  refreshSalesAfterSave,
  showSaleSuccess,
  showSalesTab,
} from "./sell-page.js?build=b260b2199a62";
import { onSellSearch } from "./sell-search.js?build=b260b2199a62";
import { requireCurrentOpenDay } from "../day/business-day.js?build=b260b2199a62";

export let _quickSellOutsideHandlerBound = false;
let _quickSellIsRecord = true;

function _showQuickSellPage() {
  const activePage = document.querySelector(".page.active");
  if (!activePage || activePage.id === "page-sell") {
    window._sellFormReturnPage = null;
    return;
  }
  const pageId = activePage.id;
  window._sellFormReturnPage =
    pageId === "detail-sheet"
      ? "item-detail"
      : pageId === "sell-modal"
        ? "sell"
        : pageId.replace(/^page-/, "") || "sell";
  showPage("sell");
}

export function openQuickSell(item, typedName, sizeRec = null, availableQty = null) {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  if (!page || !salesView) return;
  forgetTyping(page);
  const title = document.getElementById("quick-sell-title");
  const note = document.getElementById("quick-sell-note");
  if (title) title.textContent = "Sell item";
  if (note) {
    note.textContent = item
      ? "Record this sale and update the item's available details."
      : "This sale will be recorded without adding the item to inventory.";
  }
  const setValue = (id, value) => {
    const field = document.getElementById(id);
    if (field) field.value = value == null ? "" : String(value);
  };
  setValue("quick-sell-item-id", item ? item.id : "");
  setValue("quick-sell-item-incomplete", item?.incomplete ? "true" : "false");
  setValue("quick-sell-size-id", sizeRec ? sizeRec.id : "");
  setValue("quick-sell-name", item ? item.name : typedName || "");
  setValue("quick-sell-payment", "cash");
  setValue("quick-sell-qty", "1");
  const startingStockQty = item
    ? availableQty ?? sizeRec?.qty ?? item.qty ?? 0
    : 0;
  setValue(
    "quick-sell-stock-qty",
    startingStockQty,
  );
  const existingSellPrice = item
    ? sizeRec?.sellPrice || item.sellPrice || item.sell || ""
    : "";
  setValue("quick-sell-price", existingSellPrice);
  const existingBuyPrice = item
    ? sizeRec?.buyPrice ?? item.buyPrice ?? item.buy ?? null
    : null;
  setValue("quick-sell-buy", existingBuyPrice ?? "");
  setValue("quick-sell-code", item ? item.code || "" : "");
  const completeInventoryItem = !!item && !item.incomplete;
  const isRecordItem = item
    ? item.incomplete
      ? item.isRecord !== false
      : !!item.isRecord
    : true;
  const saleQuantityField = document.getElementById("quick-sell-qty");
  if (saleQuantityField) {
    saleQuantityField.max =
      completeInventoryItem && !isRecordItem
        ? String(startingStockQty)
        : "999999";
  }
  const setReadOnly = (id, readOnly) => {
    const field = document.getElementById(id);
    if (field) field.readOnly = readOnly;
  };
  setReadOnly("quick-sell-name", completeInventoryItem);
  setReadOnly("quick-sell-code", completeInventoryItem);
  setReadOnly("quick-sell-stock-qty", completeInventoryItem);
  const categoryField = document.getElementById("quick-sell-category");
  if (categoryField) categoryField.disabled = completeInventoryItem;
  setReadOnly(
    "quick-sell-buy",
    completeInventoryItem && Number(existingBuyPrice) > 0,
  );
  const sizeField = document.getElementById("quick-sell-size-field");
  if (sizeField) sizeField.hidden = !sizeRec;
  setValue("quick-sell-size", sizeRec ? sizeRec.size : "");
  const stockHint = document.getElementById("quick-sell-stock-hint");
  if (stockHint)
    stockHint.textContent = completeInventoryItem
      ? "(current stock)"
      : "(starts at 0)";
  const addToInventoryOption = document.getElementById(
    "quick-sell-inventory-option",
  );
  if (addToInventoryOption) addToInventoryOption.hidden = !!item;
  const addToInventoryToggle = document.getElementById(
    "quick-sell-add-to-inventory",
  );
  if (addToInventoryToggle) addToInventoryToggle.checked = false;
  const category = document.getElementById("quick-sell-category");
  if (category) {
    const options = ['<option value="">Choose category...</option>'];
    walkCategoryTree((type, depth) => {
      if (!isCategoryActive(type) || _categoryHasActiveChildren(type.id)) return;
      const prefix = depth ? "\u2003".repeat(depth) + "\u21b3 " : "";
      options.push(
        `<option value="${escapeHtml(type.name)}">${escapeHtml(prefix + (type.emoji || "📦") + " " + type.name)}</option>`,
      );
    });
    category.innerHTML = options.join("");
    if (
      item?.type &&
      !Array.from(category.options).some((option) => option.value === item.type)
    ) {
      const option = document.createElement("option");
      option.value = item.type;
      option.textContent = item.type;
      category.appendChild(option);
    }
    category.value = item?.type || "";
  }
  const buyUnknown = document.getElementById("quick-sell-buy-unknown");
  const buyUnknownLabel = document.getElementById(
    "quick-sell-buy-unknown-label",
  );
  if (buyUnknownLabel)
    buyUnknownLabel.hidden =
      completeInventoryItem && Number(existingBuyPrice) > 0;
  if (buyUnknown) {
    buyUnknown.checked = false;
    toggleQuickSellBuyUnknown(buyUnknown.checked);
  }
  setQuickSellMode(isRecordItem);
  resetPaymentBoxes("quick-sell-customer", "quick-sell-details");
  updateQuickSellPayment();
  const error = document.getElementById("quick-sell-error");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  _showQuickSellPage();
  salesView.hidden = true;
  page.hidden = false;
  window.scrollTo(0, 0);
  setTimeout(() => document.getElementById("quick-sell-name")?.focus(), 240);
}
window.openQuickSell = openQuickSell;

function toggleQuickSellBuyUnknown(isUnknown) {
  const input = document.getElementById("quick-sell-buy");
  if (input) input.disabled = !!isUnknown;
}
window.toggleQuickSellBuyUnknown = toggleQuickSellBuyUnknown;

function closeQuickSell() {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  forgetTyping(page);
  if (page) page.hidden = true;
  if (salesView) salesView.hidden = false;
  const returnPage = window._sellFormReturnPage;
  window._sellFormReturnPage = null;
  if (returnPage) showPage(returnPage);
  else document.getElementById("sell-search")?.focus();
}
window.closeQuickSell = closeQuickSell;
window.leaveQuickSell = async () => {
  if (await mayLeave(document.getElementById("quick-sell-page"))) closeQuickSell();
};

function setQuickSellMode(isRecord) {
  _quickSellIsRecord = !!isRecord;
  const toggle = document.getElementById("quick-sell-mode-toggle");
  if (toggle) toggle.checked = !_quickSellIsRecord;
  const modeBar = document.getElementById("quick-sell-item-mode");
  if (modeBar) modeBar.classList.toggle("record-mode", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-record")
    ?.classList.toggle("mode-opt-active", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-track")
    ?.classList.toggle("mode-opt-active", !_quickSellIsRecord);
  const note = document.getElementById("quick-sell-mode-note");
  const message = document.getElementById("quick-sell-mode-message");
  const subtitle = document.getElementById("quick-sell-note");
  const isExistingItem = !!document.getElementById("quick-sell-item-id")?.value;
  const isExistingIncomplete =
    document.getElementById("quick-sell-item-incomplete")?.value === "true";
  const isCompleteInventoryItem =
    isExistingItem && !isExistingIncomplete;
  const addToInventory =
    isExistingItem ||
    !!document.getElementById("quick-sell-add-to-inventory")?.checked;
  const modeControl = document.querySelector(
    "#quick-sell-page .quick-sell-mode-toolbar .add-entry-mode",
  );
  if (modeControl)
    modeControl.hidden =
      !addToInventory || (isExistingItem && !isExistingIncomplete);
  const stockField = document.getElementById("quick-sell-stock-field");
  const showStockField = addToInventory && !_quickSellIsRecord;
  if (stockField) {
    stockField.hidden = !showStockField;
    stockField.style.display = showStockField ? "" : "none";
  }
  if (note) note.classList.toggle("track-mode-note", !_quickSellIsRecord);
  if (message) {
    message.textContent = !addToInventory
      ? "This sale will not change inventory."
      : _quickSellIsRecord
        ? "Qty not tracked - item always shows as available for sale."
        : isCompleteInventoryItem
          ? "Qty is tracked - the quantity sold will be deducted from stock."
          : "Qty is tracked - enter the stock available before this sale.";
  }
  if (subtitle) {
    subtitle.textContent = isExistingItem
      ? isCompleteInventoryItem
        ? _quickSellIsRecord
          ? "Record a sale for this Record Only inventory item."
          : "The quantity sold will be deducted from this item's current stock."
        : _quickSellIsRecord
          ? "Record this sale and update the item's available details."
          : "Record this sale and reduce the item's tracked stock by the quantity sold."
      : !addToInventory
        ? "This sale will be recorded without adding the item to inventory."
        : _quickSellIsRecord
          ? "This item will be added to inventory as Record Only. Stock quantity will not be tracked. Enter item name and sell price; code is optional."
          : "This item will be added to inventory with tracked stock, reduced by the quantity sold. Enter item name, stock quantity, and sell price.";
  }
}
window.setQuickSellMode = setQuickSellMode;

function toggleQuickSellAddToInventory() {
  setQuickSellMode(_quickSellIsRecord);
}
window.toggleQuickSellAddToInventory = toggleQuickSellAddToInventory;

/** Read the sell form into one sale line, or show what is missing. */
async function readSaleLine() {
  const text = (id) => document.getElementById(id)?.value.trim() || "";
  const number = (id) => (text(id) === "" ? NaN : Number(text(id)));
  const fail = (message) => {
    const box = document.getElementById("quick-sell-error");
    box.textContent = message;
    box.hidden = false;
    box.scrollIntoView({ block: "nearest" });
    return null;
  };
  document.getElementById("quick-sell-error").hidden = true;

  const itemId = text("quick-sell-item-id") ? Number(text("quick-sell-item-id")) : null;
  const sizeId = text("quick-sell-size-id") ? Number(text("quick-sell-size-id")) : null;
  const item = itemId == null ? null : await dbGet("items", itemId);
  if (itemId != null && (!item || item.archived))
    return fail("This inventory item is no longer available. Search again.");
  const size = sizeId == null ? null : await dbGet("shoe_sizes", sizeId);
  const known = !!item && !item.incomplete;
  const unknownCost = !!document.getElementById("quick-sell-buy-unknown")?.checked;
  const typedCost = number("quick-sell-buy");
  const line = {
    itemId,
    sizeId,
    sizeText: size ? String(size.size) : "",
    name: known ? item.name || item.code : text("quick-sell-name").replace(/\s+/g, " "),
    code: sanitiseCode(text("quick-sell-code")),
    type: text("quick-sell-category"),
    qty: number("quick-sell-qty"),
    price: money(number("quick-sell-price")),
    listPrice: Number(size?.sellPrice ?? item?.sellPrice ?? item?.sell) || null,
    buyPrice: unknownCost ? null : typedCost,
    addToInventory: !!document.getElementById("quick-sell-add-to-inventory")?.checked,
    isRecord: known ? !!item.isRecord : _quickSellIsRecord,
    stockQty: number("quick-sell-stock-qty"),
  };
  if (!line.name) return fail("Enter an item name.");
  if (!Number.isInteger(line.qty) || line.qty < 1 || line.qty > 999999)
    return fail("Quantity must be a whole number from 1 to 999,999.");
  if (!(line.price > 0) || line.price > 99999999) return fail("Enter a sell price greater than zero.");
  if (!known && !unknownCost && !(typedCost > 0))
    return fail('Enter what the item cost you, or tick "Buy price is unknown".');
  if (known && !unknownCost && Number.isNaN(typedCost)) line.buyPrice = null;
  if (known && typedCost === 0) line.buyPrice = null;
  if (line.buyPrice != null && line.buyPrice < 0) return fail("Buy price must be 0 or more.");
  if (line.buyPrice != null) line.buyPrice = money(line.buyPrice);
  if (known && !item.isRecord) {
    const available = await readableStockQty(size || item, sizeId);
    const inCart = cartQty(itemId, sizeId);
    if (line.qty + inCart > available)
      return fail("Only " + available + " in stock" + (inCart ? " and " + inCart + " already in the cart." : "."));
  }
  const newTracked = !known && !line.isRecord && (line.addToInventory || item);
  line.counted = !!newTracked;
  if (newTracked) {
    const inCart = cartQtyLike(line);
    if (!(Number.isInteger(line.stockQty) && line.stockQty >= line.qty + inCart))
      return fail("Stock quantity must be at least the quantity being sold" + (inCart ? ", and " + inCart + " are already in the cart." : "."));
  }
  const cost = size?.buyPrice ?? item?.buyPrice ?? item?.buy;
  const approved = await approvePrice({
    name: line.name,
    qty: line.qty,
    price: line.price,
    buyPrice: Number(cost) > 0 ? cost : line.buyPrice,
    minPrice: size?.sellPriceMin ?? item?.sellPriceMin,
  });
  if (!approved) return null;
  return { ...line, okPrice: line.price, ...approvalOf(approved, line.qty) };
}

async function withSubmitButtons(work) {
  const buttons = document.querySelectorAll("#quick-sell-page button");
  buttons.forEach((button) => {
    button.disabled = true;
  });
  try {
    return await work();
  } catch (error) {
    console.error("[sell]", error);
    const box = document.getElementById("quick-sell-error");
    box.textContent = "Sale was not saved. " + error.message;
    box.hidden = false;
    toast("Sale was not saved. " + error.message, "err");
  } finally {
    buttons.forEach((button) => {
      button.disabled = false;
    });
  }
}

const submitQuickSell = once(() =>
  withSubmitButtons(async () => {
    if (!requirePermission("sell")) return;
    const line = await readSaleLine();
    if (!line) return;
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const method = document.getElementById("quick-sell-payment")?.value || "cash";
    const payments = [{ method, amount: money(line.qty * line.price) }];
    const details = readPaymentDetails("quick-sell-details");
    const customer = await readCustomer("quick-sell-customer", [method]);
    await checkPayments(payments, customer);
    if (!(await mpesaCodeIsNew(details.mpesaCode))) return;
    const approval = await approveSale([line], [line], { customer, payments });
    if (!approval) return;
    if (approval.by) details.approval = approval;
    const { sales, total } = await saveCheckout([line], { payments, customer, businessDate, details });
    const change = details.cashReceived ? money(details.cashReceived - total) : 0;
    await afterSaleSaved(async () => {
      window._sellFormReturnPage = null;
      closeQuickSell();
      closeSheet();
      closeShoeSizeActions();
      clearSaleSearch();
      showPage("history");
      toast(fmt(total) + " - Sale saved" + (change ? ". Change: " + fmt(change) : ""), "ok");
      showSaleSuccess(sales[0].profit);
      await refreshSalesAfterSave();
    });
  }),
);
window.submitQuickSell = submitQuickSell;

const addQuickSellToCart = once(() =>
  withSubmitButtons(async () => {
    if (!requirePermission("sell")) return;
    const line = await readSaleLine();
    if (!line) return;
    await addToCart(line);
    window._sellFormReturnPage = null;
    closeQuickSell();
    clearSaleSearch();
    showPage("sell");
    showSalesTab("sell");
    toast(line.name + " added to the cart", "ok");
  }),
);
window.addQuickSellToCart = addQuickSellToCart;

function clearSaleSearch() {
  const search = document.getElementById("sell-search");
  if (!search) return;
  search.value = "";
  onSellSearch("");
}

function updateQuickSellPayment() {
  const value = (id) => document.getElementById(id)?.value || "";
  const method = value("quick-sell-payment") || "cash";
  const amount = money((Number(value("quick-sell-qty")) || 0) * (Number(value("quick-sell-price")) || 0));
  showPaymentDetails("quick-sell-details", [{ method, amount }]);
  return showCustomerFields("quick-sell-customer", [method]);
}
window.updateQuickSellPayment = updateQuickSellPayment;

// Imported variables are read-only, so other modules change these through setters.
export function setQuickSellOutsideHandlerBound(value) {
  _quickSellOutsideHandlerBound = value;
  return value;
}
