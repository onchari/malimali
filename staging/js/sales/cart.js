// The sales cart: several items sold together with one payment and receipt.

import { escapeHtml, fmt, money } from "../core/format.js";
import { db } from "../db/connection.js";
import { dbDelete, dbGet, dbPut } from "../db/store.js";
import { readableStockQty } from "../inventory/stock-ledger.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { showPage } from "../ui/navigation.js";
import { saveCheckout } from "./transactions.js";
import {
  PAYMENT_METHODS,
  checkPayments,
  readCustomer,
  showCustomerFields,
} from "./payment-fields.js";
import { openSellModal } from "./sell-modal.js";
import { openReceipt } from "./receipt.js";
import { afterSaleSaved, refreshSalesAfterSave } from "./sell-page.js";
import { requireCurrentOpenDay } from "../day/business-day.js";
import { can, requirePermission } from "../auth/access.js";
import { checkoutLines, linesForCart, portableLines } from "./cart-lines.js";
import { newReference, saveRecord } from "../records/store.js";
import { openModule } from "../records/pages.js";
import { taxInside, businessDetails } from "../settings/business.js";

const DRAFT_ID = "current";
let cart = [];
let cartExtras = {}; // discount, delivery, and the quotation it came from

const cartSubtotal = () => money(cart.reduce((sum, line) => sum + money(line.qty * line.price), 0));
export const cartTotal = () =>
  money(cartSubtotal() - (cartExtras.discount || 0) + (cartExtras.delivery || 0));

/** Kept on this device, so a reload or a phone call does not lose the cart. */
async function saveDraft() {
  if (!db?.objectStoreNames.contains("sales_cart_drafts")) return;
  if (cart.length) await dbPut("sales_cart_drafts", { id: DRAFT_ID, lines: cart, extras: cartExtras });
  else await dbDelete("sales_cart_drafts", DRAFT_ID);
}

window.restoreSalesCartDraft = async function () {
  const draft = await dbGet("sales_cart_drafts", DRAFT_ID);
  cart = Array.isArray(draft?.lines) ? draft.lines : [];
  cartExtras = (cart.length && draft?.extras) || {};
  renderCartBar();
};

export async function addToCart(line) {
  const same = cart.find(
    (other) =>
      line.itemId != null &&
      other.itemId === line.itemId &&
      other.sizeId === line.sizeId &&
      other.price === line.price,
  );
  if (same) same.qty += line.qty;
  else cart.push(line);
  await saveDraft();
  renderCartBar();
}

/** Pieces of an item already in the cart, so it cannot be sold twice over. */
export const cartQty = (itemId, sizeId = null) =>
  cart
    .filter((line) => line.itemId === itemId && (line.sizeId ?? null) === (sizeId ?? null))
    .reduce((sum, line) => sum + line.qty, 0);

export function renderCartBar() {
  for (const bar of document.querySelectorAll("[data-cart-bar]")) {
    bar.hidden = !cart.length;
    const pieces = cart.reduce((sum, line) => sum + line.qty, 0);
    bar.textContent = "Cart: " + pieces + (pieces === 1 ? " piece" : " pieces") + " - " + fmt(cartTotal());
  }
  renderCart(); // Also shown beside the products on wide screens.
}

function openCart() {
  if (!cart.length) return toast("The cart is empty", "");
  showPage("sell");
  document.getElementById("sales-main-view").hidden = true;
  document.getElementById("quick-sell-page").hidden = true;
  document.getElementById("sales-cart-page").hidden = false;
  renderCart();
  updateCartPayment();
  window.scrollTo(0, 0);
}
window.openCart = openCart;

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
        </div>
        <div class="stepper"><button type="button" onclick="changeCartQty(${index}, -1)" aria-label="One less ${escapeHtml(line.name)}"><i class="fa-solid fa-minus" aria-hidden="true"></i></button><span>${line.qty}</span><button type="button" onclick="changeCartQty(${index}, 1)" aria-label="One more ${escapeHtml(line.name)}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button></div>
        <strong class="cart-line-total">${fmt(money(line.qty * line.price))}</strong>
        <button type="button" class="icon-btn cart-line-remove" onclick="removeFromCart(${index})" aria-label="Remove ${escapeHtml(line.name)}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
      </li>`,
        )
        .join("")
    : '<li class="empty-state"><i class="fa-solid fa-cart-shopping" aria-hidden="true"></i><strong>The cart is empty</strong><span>Tap a product to add it.</span></li>';
  document.getElementById("sales-cart-form").hidden = !cart.length;
  document.getElementById("sales-cart-total").textContent = fmt(cartTotal());
  for (const [id, field] of [["sales-cart-discount", "discount"], ["sales-cart-delivery", "delivery"]]) {
    const input = document.getElementById(id);
    if (document.activeElement !== input) input.value = cartExtras[field] || "";
  }
  const tax = taxInside(cartTotal());
  document.getElementById("sales-cart-sums").innerHTML = [
    ["Products", cartExtras.discount || cartExtras.delivery ? cartSubtotal() : 0],
    ["Discount", -(cartExtras.discount || 0)],
    ["Delivery", cartExtras.delivery || 0],
    ["Includes " + businessDetails().taxName, tax],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><span>${fmt(value)}</span></div>`)
    .join("");
}

/** Stock still free for one more of this line, or Infinity when it is not counted. */
async function freeStock(line) {
  if (line.itemId == null) return line.isRecord ? Infinity : (line.stockQty ?? line.qty) - line.qty;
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
  await addToCart(line);
  toast(line.name + (line.sizeText ? " size " + line.sizeText : "") + " added", "ok");
});

async function changeCartQty(index, step) {
  const line = cart[index];
  if (!line) return;
  if (step < 0 && line.qty <= 1) return removeFromCart(index);
  if (step > 0 && (await freeStock(line)) < 1) return toast("No more of " + line.name + " in stock", "err");
  line.qty += step;
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.changeCartQty = changeCartQty;

async function changeCartExtra(field, value) {
  const amount = money(value || 0);
  if (!(amount >= 0) || (field === "discount" && amount >= cartSubtotal())) {
    toast(field === "discount" ? "The discount must be less than the total" : "Enter 0 or more", "err");
    cartExtras[field] = 0;
  } else cartExtras[field] = amount;
  await saveDraft();
  renderCartBar();
  updateCartPayment();
}
window.changeCartExtra = changeCartExtra;

async function emptyCart() {
  cart = [];
  cartExtras = {};
  await saveDraft();
  renderCartBar();
}

/** Put saved lines in the cart, for a held order or an accepted quotation. */
export async function fillCart(record, extras = {}) {
  if (cart.length && !confirm("The cart already has items. Replace them?")) return false;
  const { ready, problems } = await linesForCart(record.lines);
  if (!ready.length) throw new Error(problems.join(". ") || "Nothing to sell");
  cart = ready;
  cartExtras = { discount: record.discount || 0, delivery: record.delivery || 0, ...extras };
  await saveDraft();
  renderCartBar();
  openCart();
  if (problems.length) toast(problems.join(". "), "err");
  return true;
}

const holdCart = once(async function () {
  if (!cart.length || !requirePermission("sell")) return;
  const name = prompt("Name for this order, so you can find it again", "");
  if (name === null) return;
  try {
    await saveRecord("held", {
      ref: newReference("HOLD"),
      name: name.trim() || "Order",
      lines: await portableLines(cart),
      discount: cartExtras.discount || 0,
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
  try {
    window._quoteDraft = {
      lines: (await portableLines(cart)).map((line) => ({ ...line, name: line.name + (line.sizeText ? " · Size " + line.sizeText : "") })),
      discount: cartExtras.discount || 0,
      delivery: cartExtras.delivery || 0,
    };
    await openModule("new-quotation", "draft");
  } catch (error) {
    toast(error.message, "err");
  }
});
window.quoteCart = quoteCart;

window.clearCart = async function () {
  if (!confirm("Remove everything from the cart?")) return;
  await emptyCart();
  closeCart();
};

async function removeFromCart(index) {
  cart.splice(index, 1);
  if (!cart.length || (cartExtras.discount || 0) >= cartSubtotal()) cartExtras.discount = 0;
  if (!cart.length) cartExtras = {};
  await saveDraft();
  renderCartBar();
  if (cart.length) {
    renderCart();
    updateCartPayment();
  } else closeCart();
}
window.removeFromCart = removeFromCart;

function cartPayments() {
  const total = cartTotal();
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
  if (!first.options.length)
    first.innerHTML = second.innerHTML = Object.entries(PAYMENT_METHODS)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("");
  const split = document.getElementById("sales-cart-split").checked;
  document.getElementById("sales-cart-split-fields").hidden = !split;
  const amount = Number(document.getElementById("sales-cart-amount-2").value || 0);
  document.getElementById("sales-cart-split-hint").textContent = split
    ? PAYMENT_METHODS[first.value] + " pays the other " + fmt(Math.max(0, cartTotal() - amount))
    : "";
  return showCustomerFields("sales-cart-customer", split ? [first.value, second.value] : [first.value]);
}
window.updateCartPayment = updateCartPayment;

/** A discount can take a product under its cost: that needs the same approval as a low price. */
async function discountAllowed(lines) {
  let loss = 0;
  for (const line of lines) {
    if (!line.discount || line.itemId == null) continue;
    const item = await dbGet("items", line.itemId);
    const size = line.sizeId == null ? null : await dbGet("shoe_sizes", line.sizeId);
    const cost = Number(size?.buyPrice ?? item?.buyPrice ?? item?.buy) || 0;
    if (cost > 0 && line.price < cost) loss += (cost - line.price) * line.qty;
  }
  if (!loss) return true;
  if (!can("sellBelowCost")) {
    toast("This discount sells below the buying price, which needs a manager", "err");
    return false;
  }
  return confirm("With this discount you lose " + fmt(money(loss)) + " on these products. Sell anyway?");
}

const completeCart = once(async function () {
  if (!cart.length || !requirePermission("sell")) return;
  const button = document.getElementById("sales-cart-complete");
  button.disabled = true;
  try {
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const payments = cartPayments();
    const customer = await readCustomer("sales-cart-customer", payments.map((part) => part.method));
    await checkPayments(payments, customer);
    const lines = checkoutLines(cart, cartExtras);
    if (!(await discountAllowed(lines))) return;
    const receipt = await saveCheckout(lines, { payments, customer, businessDate });
    const { quotationId } = cartExtras;
    cart = [];
    cartExtras = {};
    await afterSaleSaved(async () => {
      await saveDraft();
      renderCartBar();
      // The sale itself is saved, so a quotation that changed elsewhere must not stop here.
      if (quotationId)
        await saveRecord("quotation", { status: "sold", receiptId: receipt.sales[0].receiptId }, quotationId).catch(() =>
          toast("This quotation was already sold or deleted on another phone. Check that it was not sold twice", "err"),
        );
      document.getElementById("sales-cart-split").checked = false;
      document.getElementById("sales-cart-amount-2").value = "";
      closeCart();
      toast(fmt(receipt.total) + " - Sale saved", "ok");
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
