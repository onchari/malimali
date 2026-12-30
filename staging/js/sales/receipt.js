// Shows, prints and shares a sale receipt.

import { escapeHtml, fmt, money } from "../core/format.js?build=80e509788720";
import { dbAll, dbGet } from "../db/store.js?build=80e509788720";
import { salePayments } from "../customers/balances.js?build=80e509788720";
import { PAYMENT_METHODS } from "./payment-fields.js?build=80e509788720";
import { _saleQuantity, receiptNumber } from "./sale-values.js?build=80e509788720";
import { tableDate } from "../ui/data-table.js?build=80e509788720";
import { businessDetails, taxInside } from "../settings/business.js?build=80e509788720";
import { USERS } from "../auth/users.js?build=80e509788720";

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
  return {
    number: receiptNumber(first),
    when: new Date(first.date).toLocaleString("en-GB", {
      timeZone: "Africa/Nairobi",
      dateStyle: "medium",
      timeStyle: "short",
    }),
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
    `<header class="receipt-header"><p class="receipt-kicker">Sales receipt</p><h2 class="receipt-shop-name">${escapeHtml(shop.name)}</h2>` +
    (contact ? `<p class="receipt-contact">${escapeHtml(contact)}</p>` : "") +
    `</header><dl class="receipt-meta">` +
    `<div class="receipt-meta-row"><dt>Receipt</dt><dd>${escapeHtml(info.number)}</dd></div>` +
    `<div class="receipt-meta-row"><dt>Date</dt><dd>${escapeHtml(info.when)}</dd></div>` +
    `<div class="receipt-meta-row"><dt>Served by</dt><dd>${escapeHtml(info.seller)}</dd></div>` +
    (info.customer ? `<div class="receipt-meta-row"><dt>Customer</dt><dd>${escapeHtml(info.customer)}</dd></div>` : "") +
    `</dl><table class="receipt-items" aria-label="Items sold"><thead><tr><th>Item</th><th>Amount</th></tr></thead><tbody>` +
    sales
      .map(
        (sale) =>
          `<tr><td><span class="receipt-item-name">${escapeHtml((sale.itemName || "Item") + (sale.itemSize ? " · " + sale.itemSize : ""))}</span>` +
          `<span class="receipt-item-detail">${escapeHtml(_saleQuantity(sale))} × ${fmt(beforeDiscount(sale) / (_saleQuantity(sale) || 1))} each</span></td>` +
          `<td>${fmt(beforeDiscount(sale))}</td></tr>`,
      )
      .join("") +
    `</tbody><tfoot>` +
    (off ? `<tr class="receipt-adjustment"><td>Discount</td><td>${fmt(-off)}</td></tr>` : "") +
    `<tr class="receipt-total"><th>${sales[0].undoOf ? "Refund undone" : sales[0].refundOf ? "Refunded" : "Total"}</th><th>${fmt(info.total)}</th></tr>` +
    (tax ? `<tr class="receipt-tax"><td>Includes ${escapeHtml(shop.taxName)} ${shop.taxRate}%</td><td>${fmt(tax)}</td></tr>` : "") +
    (info.paid.length ? `<tr class="receipt-payment-label"><th colspan="2">Payment</th></tr>` : "") +
    info.paid.map(([method, amount]) => `<tr class="receipt-payment"><td>${escapeHtml(method)}</td><td>${fmt(amount)}</td></tr>`).join("") +
    `</tfoot></table>` +
    (info.notes.length || payHereLine()
      ? `<section class="receipt-notes" aria-label="Payment details">${info.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join("")}` +
        (payHereLine() ? `<p>Pay by M-Pesa: ${escapeHtml(payHereLine())}</p>` : "") +
        `</section>`
      : "") +
    `<footer class="receipt-footer"><p>${escapeHtml(shop.receiptNote)}</p></footer></article>`;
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

window.printReceipt = () => {
  document.body.classList.add("printing-receipt");
  window.addEventListener("afterprint", () => document.body.classList.remove("printing-receipt"), {
    once: true,
  });
  window.print();
};

window.shareReceipt = () => {
  const info = details(shown);
  const text = [
    "*" + businessDetails().name + "*",
    "Receipt " + info.number + ", " + info.when,
    ...shown.map((sale) => `${sale.itemName}${sale.itemSize ? " size " + sale.itemSize : ""} x ${_saleQuantity(sale)} = ${fmt(beforeDiscount(sale))}`),
    ...(shown.some((sale) => sale.discount) ? ["Discount: " + fmt(shown.reduce((sum, sale) => sum + (Number(sale.discount) || 0), 0))] : []),
    "*Total: " + fmt(info.total) + "*",
    ...info.paid.map(([method, amount]) => method + ": " + fmt(amount)),
    ...info.notes,
    ...(payHereLine() ? ["Pay by M-Pesa: " + payHereLine()] : []),
  ].join("\n");
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener");
};
