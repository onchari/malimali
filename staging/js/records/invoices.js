// Sales grouped by receipt, with what was paid and what is still owed, and the
// list of refunds.

import { escapeHtml, fmtTime, money } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { renderDataTable, tableDate } from "../ui/data-table.js";
import { salePayments } from "../customers/accounts.js";
import { PAYMENT_METHODS } from "../sales/payment-fields.js";
import { _historySaleDate } from "../sales/history-range.js";
import { _saleQuantity } from "../sales/sale-values.js";
import { statusBadge } from "./purchases.js";

const receiptNumber = (sale) => String(sale.receiptId || sale.fbId || sale.id).replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase();

/**
 * One row per receipt. Customers pay their account, not one receipt, so their
 * payments and credit refunds clear their oldest credit first.
 */
export async function loadInvoices() {
  const [sales, txns] = await Promise.all([dbAll("sales"), dbAll("customer_txns")]);
  const invoices = new Map();
  const settled = new Map();
  const settle = (customerId, amount) => settled.set(customerId, (settled.get(customerId) || 0) + amount);
  for (const txn of txns)
    if (["payment", "write_off"].includes(txn.type)) settle(txn.customerId, Number(txn.amount ?? txn.totalValue) || 0);
  for (const sale of sales) {
    const parts = salePayments(sale);
    if (sale.refundOf) {
      for (const part of parts) if (part.method === "credit") settle(sale.customerId, -part.amount);
      continue;
    }
    const key = sale.receiptId || "sale-" + sale.id;
    if (!invoices.has(key))
      invoices.set(key, {
        id: String(sale.id),
        number: receiptNumber(sale),
        date: _historySaleDate(sale) || String(sale.date || "").slice(0, 10),
        time: sale.date,
        customerId: sale.customerId || "",
        customer: sale.customerName || "Walk-in customer",
        by: sale.soldBy || "",
        pieces: 0,
        products: [],
        discount: 0,
        total: 0,
        credit: 0,
        methods: new Set(),
      });
    const invoice = invoices.get(key);
    invoice.pieces += _saleQuantity(sale);
    invoice.products.push(sale.itemName || sale.itemCode || "Item");
    invoice.discount = money(invoice.discount + (Number(sale.discount) || 0));
    invoice.total = money(invoice.total + (Number(sale.revenue) || 0));
    for (const part of parts) {
      invoice.methods.add(PAYMENT_METHODS[part.method] || part.method);
      if (part.method === "credit") invoice.credit = money(invoice.credit + part.amount);
    }
  }
  const list = [...invoices.values()].sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
  for (const invoice of list) {
    const cleared = Math.min(invoice.credit, Math.max(0, settled.get(invoice.customerId) || 0));
    if (cleared) settle(invoice.customerId, -cleared);
    invoice.due = money(invoice.credit - cleared);
    invoice.paid = money(invoice.total - invoice.due);
    invoice.status = invoice.due <= 0 ? "Paid" : invoice.paid > 0 ? "Part paid" : "Not paid";
  }
  return list.reverse();
}

export async function renderInvoices(box) {
  renderDataTable(box, "invoice", {
    title: "Invoices",
    rows: await loadInvoices(),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    open: "openReceiptForSale",
    columns: [
      { key: "date", label: "Date", value: (row) => tableDate(row.date) + ", " + fmtTime(row.time), sortValue: (row) => String(row.time || row.date) },
      { key: "number", label: "Receipt", value: (row) => row.number, html: (row) => `<strong>${escapeHtml(row.number)}</strong>` },
      { key: "customer", label: "Customer", value: (row) => row.customer },
      { key: "products", label: "Products", value: (row) => row.products.join(", ") },
      { key: "method", label: "Paid by", value: (row) => [...row.methods].join(", ") },
      { key: "total", label: "Total", type: "money", total: true, value: (row) => row.total },
      { key: "paid", label: "Paid", type: "money", total: true, value: (row) => row.paid },
      { key: "due", label: "Owed", type: "money", total: true, value: (row) => row.due },
      { key: "status", label: "Status", value: (row) => row.status, html: (row) => statusBadge(row.status, { Paid: "success", "Part paid": "warning", "Not paid": "error" }[row.status]) },
      { key: "by", label: "Sold by", value: (row) => row.by },
    ],
    filters: [
      { key: "status", label: "Status", value: (row) => row.status },
      { key: "by", label: "Sold by", value: (row) => row.by },
    ],
    empty: { icon: "file-invoice", title: "No sales yet", note: "Every sale you record gets a line here." },
  });
}

export async function renderSalesReturns(box) {
  const sales = await dbAll("sales");
  renderDataTable(box, "sales_return", {
    title: "Sales returns",
    rows: sales.filter((sale) => sale.refundOf),
    date: _historySaleDate,
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => _historySaleDate(row), sortValue: (row) => String(row.date) },
      { key: "item", label: "Product", value: (row) => (row.itemName || "Item") + (row.itemSize ? " · " + row.itemSize : ""), html: (row) => `<strong>${escapeHtml(row.itemName || "Item")}</strong>${row.itemSize ? " · " + escapeHtml(row.itemSize) : ""}` },
      { key: "customer", label: "Customer", value: (row) => row.customerName || "Walk-in customer" },
      { key: "qty", label: "Returned", type: "number", total: true, value: (row) => Math.abs(_saleQuantity(row)) },
      { key: "method", label: "Refunded by", value: (row) => salePayments(row).map((part) => PAYMENT_METHODS[part.method] || part.method).join(", ") },
      { key: "reason", label: "Reason", value: (row) => row.refundReason || row.reason || "" },
      { key: "amount", label: "Refunded", type: "money", total: true, value: (row) => -Number(row.revenue || 0) },
      { key: "by", label: "By", value: (row) => row.soldBy },
    ],
    empty: { icon: "rotate-left", title: "No returns from customers", note: "Open a sale in History and choose Refund." },
  });
}
