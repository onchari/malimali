// The sales cart: several items sold together with one payment and receipt.

import { askYesNo } from "../ui/ask.js?build=39bb78c9011d";
import { escapeHtml, fmt, money } from "../core/format.js?build=39bb78c9011d";
import { db } from "../db/connection.js?build=39bb78c9011d";
import { dbDelete, dbGet, dbPut } from "../db/store.js?build=39bb78c9011d";
import { readableStockQty } from "../inventory/stock-ledger.js?build=39bb78c9011d";
import { toast } from "../ui/dom.js?build=39bb78c9011d";
import { once } from "../ui/once.js?build=39bb78c9011d";
import { showPage } from "../ui/navigation.js?build=39bb78c9011d";
import { saveCheckout } from "./transactions.js?build=39bb78c9011d";
import {
  PAYMENT_METHODS,
  checkPayments,
  mpesaCodeIsNew,
  readCustomer,
  readPaymentDetails,
  resetPaymentBoxes,
  showCustomerFields,
  showPaymentDetails,
} from "./payment-fields.js?build=39bb78c9011d";
import { openSellModal } from "./sell-modal.js?build=39bb78c9011d";
import { openReceipt } from "./receipt.js?build=39bb78c9011d";
import { _normaliseSellName } from "./sale-values.js?build=39bb78c9011d";
import { afterSaleSaved, refreshSalesAfterSave } from "./sell-page.js?build=39bb78c9011d";
import { requireCurrentOpenDay } from "../day/business-day.js?build=39bb78c9011d";
import { approvalOf, approvePrice, approveSale } from "./approval.js?build=39bb78c9011d";
import { askText, showFormSheet } from "../ui/form-sheet.js?build=39bb78c9011d";
import { requirePermission } from "../auth/access.js?build=39bb78c9011d";
import { currentUser } from "../auth/session.js?build=39bb78c9011d";
import { checkoutLines, lineDiscount, linesForCart, portableLines } from "./cart-lines.js?build=39bb78c9011d";
import { getRecord, newReference, saveRecord } from "../records/store.js?build=39bb78c9011d";
import { openModule } from "../records/pages.js?build=39bb78c9011d";
import { quoteWasSold } from "../records/quotations.js?build=39bb78c9011d";
import { taxInside, businessDetails } from "../settings/business.js?build=39bb78c9011d";

const OLD_DRAFT_ID = "current"; // Up to version 2.1.0, one cart for everyone.
const draftId = () => "user:" + currentUser.username;
let cart = [];
let cartExtras = {}; // discount, delivery, the quotation it came from, goods being exchanged

const cartSubtotal = () => money(cart.reduce((sum, line) => sum + money(line.qty * line.price) - lineDiscount(line), 0));
const cartGross = () => money(cart.reduce((sum, line) => sum + money(line.qty * line.price), 0));
export const cartTotal = () =>
  money(cartSubtotal() - (cartExtras.discount || 0) + (cartExtras.delivery || 0));

/** Still to pay after returned goods. Below zero, the shop gives this back. */
const cartDue = () => money(cartTotal() - (cartExtras.exchange?.amount || 0));

/** Kept on this device for each person, so a reload or a phone call does not lose the cart. */
function saveDraft() {
  saving = saving.catch(() => {}).then(async () => {
    if (!currentUser || !db?.objectStoreNames.contains("sales_cart_drafts")) return;
    if (cart.length || cartExtras.exchange) await dbPut("sales_cart_drafts", { id: draftId(), lines: cart, extras: cartExtras });
    else await dbDelete("sales_cart_drafts", draftId());
    otherTabs?.postMessage(draftId());
  });
  return saving;
}
let saving = Promise.resolve();

// The app may be open in two tabs. Both show the same cart, so it is not sold twice.
const otherTabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("mg_cart") : null;
if (otherTabs)
  otherTabs.onmessage = async ({ data }) => {
    if (!currentUser || data !== draftId()) return;
    await window.restoreSalesCartDraft();
    if (!cart.length && !cartExtras.exchange) closeCart();
    else updateCartPayment();
  };

const whatIsSold = (lines, extras) => JSON.stringify([(lines || []).map((line) => [line.itemId ?? line.name, line.sizeId ?? null, line.qty, line.price]), extras?.exchange?.amount || 0]);

/** Is the cart on this screen still the saved one? Another tab may have sold it. */
async function cartIsCurrent() {
  if (!db?.objectStoreNames.contains("sales_cart_drafts")) return true;
  await saving;
  const draft = await dbGet("sales_cart_drafts", draftId());
  return whatIsSold(draft?.lines, draft?.extras) === whatIsSold(cart, cartExtras);
}

/** Discounts follow the cart: a percentage is worked out again, and one as large as the products goes. */
function settleDiscounts() {
  for (const line of cart)
    if ((line.offPercent || line.offAmount) && !lineDiscount(line)) {
      delete line.offPercent;
      delete line.offAmount;
      toast("The discount on " + line.name + " was removed, because it is not less than its price now", "err");
    }
  if (cartExtras.discountPercent) cartExtras.discount = money((cartSubtotal() * cartExtras.discountPercent) / 100);
  if (!cartExtras.discount || cartExtras.discount < cartSubtotal()) return;
  cartExtras.discount = 0;
  if (cart.length) toast("The discount was removed, because it is not less than the products now", "err");
}

/** Every line of the same product, also one that is not in inventory yet. */
const sameProduct = (a, b) =>
  a.itemId != null || b.itemId != null
    ? a.itemId === b.itemId && (a.sizeId ?? null) === (b.sizeId ?? null)
    : !!a.addToInventory && !!b.addToInventory && _normaliseSellName(a.name) === _normaliseSellName(b.name);

window.restoreSalesCartDraft = async function () {
  if (!currentUser) return;
  let draft = await dbGet("sales_cart_drafts", draftId());
  const old = await dbGet("sales_cart_drafts", OLD_DRAFT_ID);
  if (old) {
    // Nobody knows whose it was, so whoever signs in first after the update has it.
    draft ||= old;
    if (draft === old) await dbPut("sales_cart_drafts", { ...old, id: draftId() });
    await dbDelete("sales_cart_drafts", OLD_DRAFT_ID);
  }
  cart = Array.isArray(draft?.lines) ? draft.lines : [];
  cartExtras = ((cart.length || draft?.extras?.exchange) && draft.extras) || {};
  renderCartBar();
};

export async function addToCart(line) {
  // Stock counted for a new item is about all of it, so its newest count is used.
  if (line.counted) for (const other of cart) if (sameProduct(other, line)) other.stockQty = line.stockQty;
  const same = cart.find((other) => sameProduct(other, line) && other.price === line.price);
  if (same) {
    same.qty += line.qty;
    if (line.approvedBy) Object.assign(same, { approvedBy: line.approvedBy, approvedQty: (same.approvedQty || 0) + line.approvedQty });
  }
  else cart.push(line);
  settleDiscounts();
  await saveDraft();
  renderCartBar();
}

/** Pieces of the same product already in the cart, for one that is still being added. */
export const cartQtyLike = (line) =>
  cart.filter((other) => sameProduct(other, line)).reduce((sum, other) => sum + other.qty, 0);

/** Pieces of an item already in the cart, so it cannot be sold twice over. */
export const cartQty = (itemId, sizeId = null) =>
  cart
    .filter((line) => line.itemId === itemId && (line.sizeId ?? null) === (sizeId ?? null))
    .reduce((sum, line) => sum + line.qty, 0);

export function renderCartBar() {
  for (const bar of document.querySelectorAll("[data-cart-bar]")) {
    bar.hidden = !cart.length && !cartExtras.exchange;
    const pieces = cart.reduce((sum, line) => sum + line.qty, 0);
    bar.textContent = !cart.length && cartExtras.exchange ? "Exchange: " + fmt(cartExtras.exchange.amount) + " to use" : "Cart: " + pieces + (pieces === 1 ? " piece" : " pieces") + " - " + fmt(cartTotal());
  }
  renderCart(); // Also shown beside the products on wide screens.
}

function openCart() {
  if (!cart.length && !cartExtras.exchange) return toast("The cart is empty", "");
  showPage("sell");
  document.getElementById("sales-main-view").hidden = true;
  document.getElementById("quick-sell-page").hidden = true;
  document.getElementById("sales-cart-page").hidden = false;
  renderCart();
  updateCartPayment();
  findNewPrices().catch((error) => console.warn("[cart] prices not checked:", error.message));
  window.scrollTo(0, 0);
}
window.openCart = openCart;
window.selectAll = (input) => input.select();

export function closeCart() {
  document.getElementById("sales-cart-page").hidden = true;
  document.getElementById("sales-main-view").hidden = false;
}
window.closeCart = closeCart;

function renderCart() {
  const list = document.getElementById("sales-cart-lines");
  if (!list) return;
  list.innerHTML = cart.length
    ? cart
        .map(
          (line, index) => `<li class="cart-line">
        <div class="cart-line-main">
          <strong>${escapeHtml(line.name)}${line.sizeText ? " · Size " + escapeHtml(line.sizeText) : ""}</strong>
          <span>${fmt(line.price)} each</span>
          ${
            line.newPrice
              ? `<div class="cart-price-change" role="alert"><span>The price is now ${fmt(line.newPrice)}</span><button type="button" class="btn btn-tonal" data-click="chooseCartPrice(${index}, true)">Use ${fmt(line.newPrice)}</button><button type="button" class="btn" data-click="chooseCartPrice(${index}, false)">Keep ${fmt(line.price)}</button></div>`
              : ""
          }
        </div>
        <div class="stepper"><button type="button" data-click="changeCartQty(${index}, -1)" aria-label="One less ${escapeHtml(line.name)}"><i class="fa-solid fa-minus" aria-hidden="true"></i></button><input type="number" min="1" step="1" inputmode="numeric" value="${line.qty}" data-change="setCartQty(${index}, this.value)" data-focus="selectAll(this)" aria-label="Quantity of ${escapeHtml(line.name)}" /><button type="button" data-click="changeCartQty(${index}, 1)" aria-label="One more ${escapeHtml(line.name)}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></div>
        <button type="button" class="cart-line-off" data-click="discountCartLine(${index})">${lineDiscount(line) ? "Discount " + (line.offPercent ? line.offPercent + "%, " : "") + fmt(lineDiscount(line)) : "Add discount"}</button>
        <strong class="cart-line-total">${fmt(money(line.qty * line.price - lineDiscount(line)))}</strong>
        <button type="button" class="icon-btn cart-line-remove" data-click="removeFromCart(${index})" aria-label="Remove ${escapeHtml(line.name)}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      </li>`,
        )
        .join("")
    : '<li class="empty-state"><i class="fa-solid fa-cart-shopping" aria-hidden="true"></i><strong>The cart is empty</strong><span>Tap a product to add it.</span></li>';
  document.getElementById("sales-cart-form").hidden = !cart.length;
  const due = cartDue();
  document.getElementById("sales-cart-total").textContent = fmt(Math.abs(due));
  document.getElementById("sales-cart-total-label").textContent = due < 0 ? "Give back" : cartExtras.exchange ? "To pay" : "Total";
  const { exchange } = cartExtras;
  const banner = document.getElementById("sales-cart-exchange");
  banner.hidden = !exchange;
  banner.innerHTML = exchange
    ? `<span><strong>Exchange</strong><small>Returned: ${escapeHtml(exchange.what)}. ${fmt(exchange.amount)} to use.${cart.length ? "" : " Add what the customer takes instead."}</small></span><button type="button" class="btn" data-click="cancelExchange()">Cancel</button>`
    : "";
  for (const [id, value] of [["sales-cart-discount", cartExtras.discountPercent || cartExtras.discount], ["sales-cart-delivery", cartExtras.delivery]]) {
    const input = document.getElementById(id);
    if (document.activeElement !== input) input.value = value || "";
  }
  const unit = document.getElementById("sales-cart-discount-unit");
  unit.options[0].text = businessDetails().currency;
  // Never left on percent for the next sale.
  if (!cart.length) unit.value = "amount";
  if (cartExtras.discount) unit.value = cartExtras.discountPercent ? "percent" : "amount";
  const off = money(cartGross() - cartSubtotal() + (cartExtras.discount || 0));
  const tax = taxInside(cartTotal());
  document.getElementById("sales-cart-sums").innerHTML = [
    ["Products", off || cartExtras.delivery || exchange ? cartGross() : 0],
    ["Discount", -off],
    ["Delivery", cartExtras.delivery || 0],
    ["Returned goods", -(exchange?.amount || 0)],
    ["Includes " + businessDetails().taxName, tax],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><span>${fmt(value)}</span></div>`)
    .join("");
}

/** Stock still free for one more of this line, or Infinity when it is not counted. */
async function freeStock(line) {
  // Its stock was typed in the sell form and is saved with the sale.
  if (line.counted) return line.stockQty - cartQtyLike(line);
  if (line.itemId == null) return Infinity;
  const item = await dbGet("items", line.itemId);
  if (!item || item.isRecord) return Infinity;
  const size = line.sizeId == null ? null : await dbGet("shoe_sizes", line.sizeId);
  return (await readableStockQty(size || item, line.sizeId)) - cartQty(line.itemId, line.sizeId);
}

/** One tap on a product tile: add one at its normal price. */
window.addProductToCart = once(async function (itemId, sizeId = null) {
  if (!requirePermission("sell")) return;
  const item = await dbGet("items", itemId);
  const size = sizeId == null ? null : await dbGet("shoe_sizes", sizeId);
  if (!item || item.archived) return toast("This item is no longer in inventory", "err");
  const price = Number(size?.sellPrice || item.sellPrice || item.sell) || 0;
  // Something is missing, so the full form has to ask for it.
  if (item.incomplete || !(price > 0)) return size ? window.openSellShoeModal(itemId, size.size) : openSellModal(itemId);
  const line = {
    itemId,
    sizeId,
    sizeText: size ? String(size.size) : "",
    name: item.name || item.code,
    code: item.code || "",
    type: item.type || "",
    qty: 1,
    price: money(price),
    listPrice: price,
    buyPrice: null,
    addToInventory: false,
    isRecord: !!item.isRecord,
  };
  if ((await freeStock(line)) < 1) return toast("No more of " + line.name + " in stock", "err");
  if (!cart.some((other) => sameProduct(other, line) && other.price === line.price)) {
    const buyPrice = size?.buyPrice ?? item.buyPrice ?? item.buy;
    const approved = await approvePrice({ name: line.name, qty: 1, price: line.price, buyPrice, minPrice: size?.sellPriceMin ?? item.sellPriceMin });
    if (!approved) return;
    Object.assign(line, approvalOf(approved, 1));
  }
  line.okPrice = line.price;
  await addToCart(line);
  toast(line.name + (line.sizeText ? " size " + line.sizeText : "") + " added", "ok");
});

async function changeCartQty(index, step) {
  const line = cart[index];
  if (!line) return;
  if (step < 0 && line.qty <= 1) return removeFromCart(index);
  if (step > 0 && (await freeStock(line)) < 1) return toast("No more of " + line.name + " in stock", "err");
  line.qty += step;
  settleDiscounts();
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.changeCartQty = changeCartQty;

/** A typed quantity. The old one stays when there is not enough stock. */
async function setCartQty(index, value) {
  const line = cart[index];
  if (!line) return;
  const qty = Number(value);
  const most = line.qty + (await freeStock(line));
  if (!Number.isInteger(qty) || qty < 1 || qty > 999999) toast("The quantity must be a whole number from 1", "err");
  else if (qty > most) toast("Only " + most + " of " + line.name + " in stock", "err");
  else line.qty = qty;
  settleDiscounts();
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.setCartQty = setCartQty;

function discountCartLine(index) {
  const line = cart[index];
  if (!line) return;
  const gross = money(line.qty * line.price);
  showFormSheet({
    title: "Discount on " + line.name,
    note: "On all " + line.qty + ", worth " + fmt(gross) + ". Leave empty for none.",
    fields: [
      { name: "unit", label: "Discount in", type: "select", options: [["amount", businessDetails().currency], ["percent", "Percent (%)"]], value: line.offPercent ? "percent" : "amount" },
      { name: "value", label: "How much", type: "money", value: line.offPercent || line.offAmount || "" },
    ],
    async save({ unit, value }) {
      const off = unit === "percent" ? money((gross * value) / 100) : money(value || 0);
      if (off >= gross) throw new Error("The discount must be less than " + fmt(gross));
      delete line.offPercent;
      delete line.offAmount;
      if (value) line[unit === "percent" ? "offPercent" : "offAmount"] = Number(value);
      settleDiscounts();
      await saveDraft();
      renderCartBar();
      updateCartPayment();
    },
  });
}
window.discountCartLine = discountCartLine;

async function changeCartExtra(field, value) {
  let amount = money(value || 0);
  if (field === "discount") {
    const percent = document.getElementById("sales-cart-discount-unit").value === "percent" && Number(value);
    delete cartExtras.discountPercent;
    if (percent) amount = money((cartSubtotal() * percent) / 100);
    if (percent > 0 && percent < 100) cartExtras.discountPercent = percent;
  }
  if (!(amount >= 0) || (field === "discount" && amount && amount >= cartSubtotal())) {
    toast(field === "discount" ? "The discount must be less than the total" : "Enter 0 or more", "err");
    cartExtras[field] = 0;
  } else cartExtras[field] = amount;
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.changeCartExtra = changeCartExtra;

/** Notice prices that changed after a product went into the cart. */
async function findNewPrices() {
  let found = false;
  for (const line of cart) {
    delete line.newPrice;
    // A price the seller typed was their own choice.
    if (line.itemId == null || line.price !== money(line.listPrice || 0)) continue;
    const item = await dbGet("items", line.itemId);
    const size = line.sizeId == null ? null : await dbGet("shoe_sizes", line.sizeId);
    const now = money(size?.sellPrice || item?.sellPrice || item?.sell || 0);
    if (!(now > 0) || now === line.price) continue;
    line.newPrice = now;
    found = true;
  }
  renderCart();
  return found;
}

async function chooseCartPrice(index, useNew) {
  const line = cart[index];
  if (!line?.newPrice) return;
  line.listPrice = line.newPrice;
  if (useNew) line.price = line.newPrice;
  delete line.newPrice;
  settleDiscounts();
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.chooseCartPrice = chooseCartPrice;

/** Start an exchange: the returned goods pay for what goes into the cart next. */
export async function startExchange(exchange) {
  if (cartExtras.exchange && !(await askYesNo("Another exchange is not finished. Replace it?"))) return false;
  cartExtras.exchange = exchange;
  await saveDraft();
  resetPaymentBoxes("sales-cart-customer", "sales-cart-details");
  renderCartBar();
  if (cart.length) openCart();
  else {
    showPage("sell");
    closeCart();
  }
  toast(fmt(exchange.amount) + " to use. Add what the customer takes instead", "ok");
  return true;
}

window.cancelExchange = async function () {
  delete cartExtras.exchange;
  await saveDraft();
  renderCartBar();
  updateCartPayment();
  if (!cart.length) closeCart();
  toast("Exchange cancelled. Nothing was returned", "");
};

async function emptyCart() {
  cart = [];
  cartExtras = {};
  resetPaymentBoxes("sales-cart-customer", "sales-cart-details");
  await saveDraft();
  renderCartBar();
}

/** Put saved lines in the cart, for a held order or an accepted quotation. */
export async function fillCart(record, extras = {}) {
  if (cartExtras.exchange) throw new Error("Finish or cancel the exchange in the cart first");
  if (cart.length && !(await askYesNo("The cart already has items. Replace them?"))) return false;
  const { ready, problems } = await linesForCart(record.lines, { agreed: !!extras.quotationId });
  if (!ready.length) throw new Error(problems.join(". ") || "Nothing to sell");
  cart = ready;
  cartExtras = {
    ...(record.discountPercent && { discountPercent: record.discountPercent }),
    customerId: record.customerId || "",
    ...(record.id?.startsWith("rec:held:") && { heldId: record.id }),
    discount: record.discount || 0, delivery: record.delivery || 0, ...extras };
  settleDiscounts();
  await saveDraft();
  renderCartBar();
  openCart();
  if (problems.length) toast(problems.join(". "), "err");
  return true;
}

const holdCart = once(async function () {
  if (!cart.length || !requirePermission("sell")) return;
  if (cartExtras.exchange) return toast("Finish or cancel the exchange first", "err");
  const name = await askText({ title: "Hold this order", label: "Name, so you can find it again", required: false, button: "Hold" });
  if (name === null) return;
  try {
    await saveRecord("held", {
      ref: newReference("HOLD"),
      name: name.trim() || "Order",
      lines: await portableLines(cart),
      discount: cartExtras.discount || 0,
      ...(cartExtras.discountPercent && { discountPercent: cartExtras.discountPercent }),
      delivery: cartExtras.delivery || 0,
      total: cartTotal(),
    });
    await emptyCart();
    closeCart();
    toast("Order held. Find it under Held orders", "ok");
  } catch (error) {
    toast(error.message, "err");
  }
});
window.holdCart = holdCart;

const quoteCart = once(async function () {
  if (!cart.length || !requirePermission("sell")) return;
  if (cartExtras.exchange) return toast("Finish or cancel the exchange first", "err");
  try {
    window._quoteDraft = {
      // A quotation has one discount, for all its products.
      lines: (await portableLines(cart)).map(({ offPercent, offAmount, ...line }) => ({ ...line, name: line.name + (line.sizeText ? " · Size " + line.sizeText : "") })),
      discount: money(cartGross() - cartSubtotal() + (cartExtras.discount || 0)),
      delivery: cartExtras.delivery || 0,
    };
    await openModule("new-quotation", "draft");
  } catch (error) {
    toast(error.message, "err");
  }
});
window.quoteCart = quoteCart;

window.clearCart = async function () {
  if (!(await askYesNo("Remove everything from the cart?"))) return;
  await emptyCart();
  closeCart();
};

async function removeFromCart(index) {
  cart.splice(index, 1);
  if (!cart.length) cartExtras = cartExtras.exchange ? { exchange: cartExtras.exchange } : {};
  settleDiscounts();
  await saveDraft();
  renderCartBar();
  if (cart.length) {
    renderCart();
    updateCartPayment();
  } else closeCart();
}
window.removeFromCart = removeFromCart;

function cartPayments() {
  const total = cartDue();
  if (total <= 0) return []; // The returned goods cover it.
  const method = document.getElementById("sales-cart-payment").value;
  if (!document.getElementById("sales-cart-split").checked) return [{ method, amount: total }];
  const second = document.getElementById("sales-cart-payment-2").value;
  const amount = money(document.getElementById("sales-cart-amount-2").value || 0);
  if (second === method) throw new Error("Choose two different payment methods");
  if (!(amount > 0) || amount >= total)
    throw new Error("The second payment must be more than 0 and less than " + fmt(total));
  return [
    { method, amount: money(total - amount) },
    { method: second, amount },
  ];
}

function updateCartPayment() {
  const first = document.getElementById("sales-cart-payment");
  const second = document.getElementById("sales-cart-payment-2");
  const options = Object.entries(PAYMENT_METHODS)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");
  if (!first.options.length) first.innerHTML = options;
  if (!second.options.length) second.innerHTML = options;
  const due = cartDue();
  document.getElementById("sales-cart-payment-label").textContent = due < 0 ? "Give the difference back by" : "Payment method";
  document.getElementById("sales-cart-split-box").hidden = due <= 0;
  const split = due > 0 && document.getElementById("sales-cart-split").checked;
  document.getElementById("sales-cart-split-fields").hidden = !split;
  const amount = Number(document.getElementById("sales-cart-amount-2").value || 0);
  document.getElementById("sales-cart-split-hint").textContent = split
    ? PAYMENT_METHODS[first.value] + " pays the other " + fmt(Math.max(0, due - amount))
    : "";
  document.getElementById("sales-cart-complete").textContent = due < 0 ? "Complete exchange" : "Complete sale · " + fmt(due) + (split ? "" : " · " + PAYMENT_METHODS[first.value]);
  const parts = due <= 0 ? [] : split ? [{ method: first.value, amount: money(due - amount) }, { method: second.value, amount }] : [{ method: first.value, amount: due }];
  showPaymentDetails("sales-cart-details", parts);
  return showCustomerFields("sales-cart-customer", parts.map((part) => part.method), cartExtras.exchange?.customerId || cartExtras.customerId || "");
}
window.updateCartPayment = updateCartPayment;

const completeCart = once(async function () {
  if (!cart.length || !requirePermission("sell")) return;
  const button = document.getElementById("sales-cart-complete");
  button.disabled = true;
  try {
    if (await findNewPrices()) return toast("A price has changed. Choose which one to use", "err");
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const payments = cartPayments();
    const { exchange } = cartExtras;
    const giveBackBy = document.getElementById("sales-cart-payment").value;
    if (cartDue() < 0 && !["cash", "mpesa", "till"].includes(giveBackBy)) throw new Error("Give the difference back by cash, M-Pesa or till");
    if (exchange && !requirePermission("voidSale")) return;
    const details = readPaymentDetails("sales-cart-details");
    const customer = await readCustomer("sales-cart-customer", payments.map((part) => part.method));
    await checkPayments(payments, customer);
    if (!(await mpesaCodeIsNew(details.mpesaCode))) return;
    const lines = checkoutLines(cart, cartExtras);
    const approval = await approveSale(lines, cart, { customer, payments });
    if (!approval) return;
    if (approval.by) details.approval = approval;
    const { quotationId, heldId = "" } = cartExtras;
    if (quotationId && (await quoteWasSold(quotationId)) && !(await askYesNo("This quotation was already sold. Sell it again?"))) return;
    if (!(await cartIsCurrent())) {
      await window.restoreSalesCartDraft();
      if (!cart.length) closeCart();
      return toast("This cart was changed or sold in another tab. Check it again", "err");
    }
    const receipt = await saveCheckout(lines, { payments, customer, businessDate, quotationId, heldId, details, exchange: exchange ? { ...exchange, method: giveBackBy } : null });
    cart = [];
    cartExtras = {};
    resetPaymentBoxes("sales-cart-customer", "sales-cart-details");
    await afterSaleSaved(async () => {
      await saveDraft();
      renderCartBar();
      // The sale itself is saved, so a quotation that changed elsewhere must not stop here.
      // One sold before keeps its record: whether it is sold follows from its sales.
      if (quotationId && (await getRecord(quotationId))?.status !== "sold")
        await saveRecord("quotation", { status: "sold", receiptId: receipt.sales[0].receiptId }, quotationId).catch(() =>
          toast("This quotation was already sold or deleted on another phone. Check that it was not sold twice", "err"),
        );
      document.getElementById("sales-cart-split").checked = false;
      document.getElementById("sales-cart-amount-2").value = "";
      closeCart();
      toast(
        receipt.returned?.giveBack ? "Exchange saved. Give back " + fmt(receipt.returned.giveBack) : fmt(receipt.total) + (receipt.returned ? " - Exchange saved" : " - Sale saved"),
        "ok",
      );
      openReceipt(receipt.sales);
      await refreshSalesAfterSave();
    });
  } catch (error) {
    console.error("[completeCart]", error);
    toast("Sale was not saved. " + error.message, "err");
  } finally {
    button.disabled = false;
  }
});
window.completeCart = completeCart;
