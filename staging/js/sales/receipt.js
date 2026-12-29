// Shows, prints and shares a sale receipt.

import { escapeHtml, fmt, money } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { salePayments } from "../customers/accounts.js";
import { PAYMENT_METHODS } from "./payment-fields.js";
import { _saleQuantity } from "./sale-values.js";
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
    for (const part of salePayments(sale)) paid.set(part.method, money((paid.get(part.method) || 0) + part.amount));
  const first = sales[0];
  return {
    number: String(first.receiptId || first.fbId || first.id).replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase(),
    when: new Date(first.date).toLocaleString("en-GB", {
      timeZone: "Africa/Nairobi",
      dateStyle: "medium",
      timeStyle: "short",
    }),
    seller: USERS.find((user) => user.username === first.soldBy)?.name || first.soldBy || "",
    customer: first.customerName || "",
    total: money(sales.reduce((sum, sale) => sum + Number(sale.revenue || 0), 0)),
    paid: [...paid].map(([method, amount]) => [PAYMENT_METHODS[method] || method, amount]),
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
    `<h2>${escapeHtml(shop.name)}</h2>${contact ? `<p>${escapeHtml(contact)}</p>` : ""}<p>Receipt ${info.number}<br>${escapeHtml(info.when)}<br>Served by ${escapeHtml(info.seller)}` +
    (info.customer ? "<br>Customer: " + escapeHtml(info.customer) : "") +
    "</p><table><tbody>" +
    sales
      .map(
        (sale) =>
          `<tr><td>${escapeHtml(sale.itemName || "Item")}${sale.itemSize ? " · " + escapeHtml(sale.itemSize) : ""}` +
          `<br><small>${_saleQuantity(sale)} x ${fmt(beforeDiscount(sale) / (_saleQuantity(sale) || 1))}</small></td><td>${fmt(beforeDiscount(sale))}</td></tr>`,
      )
      .join("") +
    (off ? `<tr><td>Discount</td><td>${fmt(-off)}</td></tr>` : "") +
    `</tbody><tfoot><tr><th>${sales[0].refundOf ? "Refunded" : "Total"}</th><th>${fmt(info.total)}</th></tr>` +
    (tax ? `<tr><td>Includes ${escapeHtml(shop.taxName)} ${shop.taxRate}%</td><td>${fmt(tax)}</td></tr>` : "") +
    info.paid.map(([method, amount]) => `<tr><td>${escapeHtml(method)}</td><td>${fmt(amount)}</td></tr>`).join("") +
    "</tfoot></table>" + (payHereLine() ? `<p>Pay by M-Pesa: ${escapeHtml(payHereLine())}</p>` : "") + `<p>${escapeHtml(shop.receiptNote)}</p>`;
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
    ...shown.map((sale) => `${sale.itemName} x ${_saleQuantity(sale)} = ${fmt(beforeDiscount(sale))}`),
    ...(shown.some((sale) => sale.discount) ? ["Discount: " + fmt(shown.reduce((sum, sale) => sum + (Number(sale.discount) || 0), 0))] : []),
    "*Total: " + fmt(info.total) + "*",
    ...info.paid.map(([method, amount]) => method + ": " + fmt(amount)),
    ...(payHereLine() ? ["Pay by M-Pesa: " + payHereLine()] : []),
  ].join("\n");
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank", "noopener");
};
