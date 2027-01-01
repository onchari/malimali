// Shows, prints and shares a sale receipt.

import { escapeHtml, fmtN, money } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { salePayments } from "../customers/balances.js";
import { PAYMENT_METHODS } from "./payment-fields.js";
import { _saleQuantity, receiptNumber } from "./sale-values.js";
import { tableDate } from "../ui/data-table.js";
import { businessDetails, taxInside } from "../settings/business.js";
import { USERS } from "../auth/users.js";

/** Where to pay, when the shop has filled it in. */
export function payHereLine(shop = businessDetails()) {
  return [
    shop.tillNumber && "Till " + shop.tillNumber,
    shop.paybill && "Paybill " + shop.paybill + (shop.paybillAccount ? " (" + shop.paybillAccount + ")" : ""),
  ]
    .filter(Boolean)
    .join(" · ");
}
let shown = [];

/** What a line cost before its share of the discount. */
const beforeDiscount = (sale) => money((Number(sale.revenue) || 0) + (Number(sale.discount) || 0));

function details(sales) {
  const paid = new Map();
  for (const sale of sales)
    for (const part of salePayments(sale)) {
      const name = part.exchange ? "Returned goods" : PAYMENT_METHODS[part.method] || part.method;
      paid.set(name, money((paid.get(name) || 0) + part.amount));
    }
  const first = sales[0];
  const received = Number(first.cashReceived) || 0;
  const change = received ? money(received - (paid.get(PAYMENT_METHODS.cash) || 0)) : 0;
  const soldAt = new Date(first.date);
  const date = soldAt.toLocaleDateString("en-GB", {
    timeZone: "Africa/Nairobi",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const time = soldAt.toLocaleTimeString("en-US", {
    timeZone: "Africa/Nairobi",
    hour: "numeric",
    minute: "2-digit",
  });
  return {
    number: receiptNumber(first),
    when: date + ", " + time,
    seller: USERS.find((user) => user.username === first.soldBy)?.name || first.soldBy || "",
    customer: first.customerName || "",
    total: money(sales.reduce((sum, sale) => sum + Number(sale.revenue || 0), 0)),
    paid: [...paid, ...(change > 0 ? [["Cash received", received], ["Change", change]] : [])],
    notes: [
      sales.find((sale) => sale.mpesaCode) && "M-Pesa code " + sales.find((sale) => sale.mpesaCode).mpesaCode,
      sales.find((sale) => sale.dueDate) && "Pay by " + tableDate(sales.find((sale) => sale.dueDate).dueDate),
    ].filter(Boolean),
  };
}

export function openReceipt(sales) {
  shown = sales;
  const info = details(sales);
  const shop = businessDetails();
  const contact = [shop.address, shop.phone, shop.taxPin && "PIN " + shop.taxPin].filter(Boolean).join(" · ");
  const off = money(sales.reduce((sum, sale) => sum + (Number(sale.discount) || 0), 0));
  const tax = taxInside(Math.abs(info.total));
  document.getElementById("receipt-body").innerHTML =
    `<article class="receipt-slip">` +
    `<header class="receipt-header"><p class="receipt-kicker">SALES RECEIPT</p><h2 class="receipt-shop-name">${escapeHtml(shop.name)}</h2>` +
    (contact ? `<p class="receipt-contact">${escapeHtml(contact)}</p>` : "") +
    `</header><dl class="receipt-meta">` +
    `<div class="receipt-meta-row"><dt>Receipt No.</dt><dd>${escapeHtml(info.number)}</dd></div>` +
    `<div class="receipt-meta-row"><dt>Date</dt><dd>${escapeHtml(info.when)}</dd></div>` +
    `<div class="receipt-meta-row"><dt>Served by</dt><dd>${escapeHtml(info.seller)}</dd></div>` +
    (info.customer ? `<div class="receipt-meta-row"><dt>Customer</dt><dd>${escapeHtml(info.customer)}</dd></div>` : "") +
    `</dl><table class="receipt-items" aria-label="Items sold"><thead><tr><th>Item</th><th>Qty</th><th>@Price</th><th>Total</th></tr></thead><tbody>` +
    sales
      .map(
        (sale) => {
          const qty = _saleQuantity(sale);
          const total = beforeDiscount(sale);
          return `<tr><td><span class="receipt-item-name">${escapeHtml((sale.itemName || "Item") + (sale.itemSize ? " · " + sale.itemSize : ""))}</span></td>` +
            `<td class="receipt-qty">${escapeHtml(qty)}</td>` +
            `<td class="receipt-unit-price">${fmtN(total / (qty || 1))}</td>` +
            `<td class="receipt-line-total">${fmtN(total)}</td></tr>`;
        },
      )
      .join("") +
    `</tbody><tfoot>` +
    (off ? `<tr class="receipt-adjustment"><td colspan="3">Discount</td><td>${fmtN(-off)}</td></tr>` : "") +
    `<tr class="receipt-total"><th colspan="3">${sales[0].undoOf ? "Refund undone" : sales[0].refundOf ? "Refunded" : "Total"}</th><th>${fmtN(info.total)}</th></tr>` +
    (tax ? `<tr class="receipt-tax"><td colspan="3">Includes ${escapeHtml(shop.taxName)} ${shop.taxRate}%</td><td>${fmtN(tax)}</td></tr>` : "") +
    (info.paid.length ? `<tr class="receipt-payment-label"><th colspan="4">Payment</th></tr>` : "") +
    info.paid.map(([method, amount]) => `<tr class="receipt-payment"><td colspan="3">${escapeHtml(method)}</td><td>${fmtN(amount)}</td></tr>`).join("") +
    `</tfoot></table>` +
    (info.notes.length || payHereLine()
      ? `<section class="receipt-notes" aria-label="Payment details">${info.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("")}` +
        (payHereLine() ? `<p>Pay by M-Pesa: ${escapeHtml(payHereLine())}</p>` : "") +
        `</section>`
      : "") +
    `<footer class="receipt-footer"><p>${escapeHtml(shop.receiptNote).replace(/\n/g, "<br>")}</p></footer></article>`;
  document.getElementById("receipt-sheet").classList.add("open");
}

async function openReceiptForSale(saleId) {
  const sale = await dbGet("sales", Number(saleId));
  if (!sale) return;
  openReceipt(
    sale.receiptId ? (await dbAll("sales")).filter((other) => other.receiptId === sale.receiptId) : [sale],
  );
}
window.openReceiptForSale = openReceiptForSale;

window.closeReceipt = () => document.getElementById("receipt-sheet").classList.remove("open");

export function printReceipt() {
  document.body.classList.add("printing-receipt");
  window.addEventListener("afterprint", () => document.body.classList.remove("printing-receipt"), {
    once: true,
  });
  window.print();
}
window.printReceipt = printReceipt;

export function receiptText(sales = shown) {
  const info = details(sales);
  return [
    "SALES RECEIPT",
    "",
    businessDetails().name,
    "",
    "Receipt No. " + info.number,
    "Date " + info.when,
    "Served by " + info.seller,
    "",
    "ITEM",
    "AMOUNT",
    "--------------------------------",
    ...sales.map((sale) => `${sale.itemName}${sale.itemSize ? " size " + sale.itemSize : ""} x ${_saleQuantity(sale)} = ${fmtN(beforeDiscount(sale))}`),
    ...(sales.some((sale) => sale.discount) ? ["Discount: " + fmtN(sales.reduce((sum, sale) => sum + (Number(sale.discount) || 0), 0))] : []),
    "--------------------------------",
    "TOTAL " + fmtN(info.total),
    "",
    "PAYMENT",
    ...info.paid.map(([method, amount]) => method + ": " + fmtN(amount)),
    ...info.notes,
    ...(payHereLine() ? ["Pay by M-Pesa: " + payHereLine()] : []),
    "",
    businessDetails().receiptNote,
  ].join("\n");
}

export function shareReceipt() {
  window.open("https://wa.me/?text=" + encodeURIComponent(receiptText(shown)), "_blank", "noopener");
}
window.shareReceipt = shareReceipt;

export async function emailReceipt() {
  const first = shown[0];
  const info = details(shown);
  let email = "";
  if (first?.customerId) {
    const customers = await dbAll("customers");
    const customer = customers.find((entry) => entry.customerId === first.customerId);
    email = String(customer?.email || "").trim();
  }
  const subject = `${businessDetails().name} receipt ${info.number}`;
  const body = receiptText(shown).replace(/\*/g, "");
  window.location.assign(
    "mailto:" + (email ? encodeURIComponent(email) : "") +
      "?subject=" + encodeURIComponent(subject) +
      "&body=" + encodeURIComponent(body),
  );
}
window.emailReceipt = emailReceipt;
