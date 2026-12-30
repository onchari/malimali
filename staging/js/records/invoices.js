// Sales grouped by receipt, with what was paid and what is still owed, and the
// list of refunds.

import { escapeHtml, fmtTime, money } from "../core/format.js?build=39bb78c9011d";
import { dbAll } from "../db/store.js?build=39bb78c9011d";
import { can } from "../auth/access.js?build=39bb78c9011d";
import { renderDataTable, tableDate } from "../ui/data-table.js?build=39bb78c9011d";
import { allBalances, salePayments } from "../customers/balances.js?build=39bb78c9011d";
import { PAYMENT_METHODS } from "../sales/payment-fields.js?build=39bb78c9011d";
import { _historySaleDate } from "../sales/history-range.js?build=39bb78c9011d";
import { _saleQuantity, receiptNumber } from "../sales/sale-values.js?build=39bb78c9011d";
import { statusBadge } from "./purchases.js?build=39bb78c9011d";

/**
 * One row per receipt. Customers pay their account, not one receipt, so their
 * payments and credit refunds clear their oldest credit first.
 */
export async function loadInvoices() {
  const [sales, txns, customers] = await Promise.all([dbAll("sales"), dbAll("customer_txns"), dbAll("customers")]);
  const phones = new Map(customers.map((customer) => [customer.customerId, customer.phone || ""]));
  const invoices = new Map();
  const credit = new Map(); // customer ID -> all credit they ever took
  for (const sale of sales) {
    const parts = salePayments(sale);
    if (sale.refundOf) continue;
    const key = sale.receiptId || "sale-" + sale.id;
    if (!invoices.has(key))
      invoices.set(key, {
        id: String(sale.id),
        number: receiptNumber(sale),
        date: _historySaleDate(sale) || String(sale.date || "").slice(0, 10),
        time: sale.date,
        customerId: sale.customerId || "",
        customer: sale.customerName || "Walk-in customer",
        phone: phones.get(sale.customerId) || "",
        mpesaCode: "",
        dueDate: "",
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
    invoice.mpesaCode ||= sale.mpesaCode || "";
    invoice.dueDate ||= sale.dueDate || "";
    invoice.products.push(sale.itemName || sale.itemCode || "Item");
    invoice.discount = money(invoice.discount + (Number(sale.discount) || 0));
    invoice.total = money(invoice.total + (Number(sale.revenue) || 0));
    for (const part of parts) {
      invoice.methods.add(part.exchange ? "Returned goods" : PAYMENT_METHODS[part.method] || part.method);
      if (part.method !== "credit") continue;
      invoice.credit = money(invoice.credit + part.amount);
      credit.set(sale.customerId, money((credit.get(sale.customerId) || 0) + part.amount));
    }
  }
  const list = [...invoices.values()].sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
  // What is not owed any more, by the same calculation as the Customers page.
  const balances = allBalances(sales, txns);
  const settled = new Map([...credit].map(([id, taken]) => [id, money(Math.max(0, taken - (balances.get(id)?.owes ?? taken)))]));
  for (const invoice of list) {
    const cleared = Math.min(invoice.credit, settled.get(invoice.customerId) || 0);
    if (cleared) settled.set(invoice.customerId, money(settled.get(invoice.customerId) - cleared));
    invoice.due = money(invoice.credit - cleared);
    invoice.paid = money(invoice.total - invoice.due);
    invoice.status = invoice.due <= 0 ? "Paid" : invoice.paid > 0 ? "Part paid" : "Not paid";
  }
  return list.reverse();
}

/** Debt of each customer that is on no invoice, such as items from the older customer page. */
export async function debtWithoutInvoice(invoices) {
  const [sales, txns, customers] = await Promise.all([dbAll("sales"), dbAll("customer_txns"), dbAll("customers")]);
  const billed = new Map();
  for (const invoice of invoices) billed.set(invoice.customerId, money((billed.get(invoice.customerId) || 0) + invoice.due));
  const balances = allBalances(sales, txns);
  return customers
    .map((customer) => ({ customer, due: money((balances.get(customer.customerId)?.owes || 0) - (billed.get(customer.customerId) || 0)) }))
    .filter((row) => row.due > 0);
}

export async function renderInvoices(box) {
  renderDataTable(box, "invoice", {
    title: "Invoices",
    searchHint: "Receipt, customer, phone or M-Pesa code",
    rows: await loadInvoices(),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    open: "openReceiptForSale",
    columns: [
      { key: "date", label: "Date", value: (row) => tableDate(row.date) + ", " + fmtTime(row.time), sortValue: (row) => String(row.time || row.date) },
      { key: "number", label: "Receipt", value: (row) => row.number, html: (row) => `<strong>${escapeHtml(row.number)}</strong>` },
      { key: "customer", label: "Customer", value: (row) => row.customer },
      { key: "phone", label: "Phone", value: (row) => row.phone },
      { key: "code", label: "M-Pesa code", value: (row) => row.mpesaCode },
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
    actions: can("voidSale")
      ? (row) => `<button type="button" class="btn" data-click="openRefund(${Number(row.id)}, { all: true })">Return</button>`
      : null,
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
      { key: "qty", label: "Returned", type: "number", total: true, value: (row) => -_saleQuantity(row) },
      { key: "method", label: "Refunded by", value: (row) => salePayments(row).map((part) => (part.exchange ? "Exchange" : PAYMENT_METHODS[part.method] || part.method)).join(", ") },
      { key: "reason", label: "Reason", value: (row) => row.refundReason || row.reason || "" },
      { key: "amount", label: "Refunded", type: "money", total: true, value: (row) => -Number(row.revenue || 0) },
      { key: "by", label: "By", value: (row) => row.soldBy },
    ],
    empty: { icon: "rotate-left", title: "No returns from customers", note: "Open a sale in History and choose Refund." },
  });
}
