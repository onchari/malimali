// Reports. Each one adds up existing records for the chosen dates; nothing here
// is stored.

import { escapeHtml, fmt, fmtN, money, todayDateStr } from "../core/format.js?build=01bb3a137a77";
import { dbAll } from "../db/store.js?build=01bb3a137a77";
import { renderDataTable, tableDate, tablePeriod } from "../ui/data-table.js?build=01bb3a137a77";
import { LOW_STOCK_LEVEL } from "../inventory/catalog-state.js?build=01bb3a137a77";
import { _historySaleDate } from "../sales/history-range.js?build=01bb3a137a77";
import { _saleProfit, _saleQuantity, countSales } from "../sales/sale-values.js?build=01bb3a137a77";
import { loadCustomers } from "../customers/accounts.js?build=01bb3a137a77";
import { loadInvoices, renderInvoices } from "./invoices.js?build=01bb3a137a77";
import { loadProducts } from "./products.js?build=01bb3a137a77";
import { listRecords } from "./store.js?build=01bb3a137a77";
import { landedLines, loadPurchases } from "./purchase-model.js?build=01bb3a137a77";
import { statusBadge } from "./purchases.js?build=01bb3a137a77";
import { showModule } from "./pages.js?build=01bb3a137a77";

const inPeriod = (date, { from, to }) => date >= from && date <= to;
const nameCell = (row) => `<strong>${escapeHtml(row.name)}</strong>`;

function periodReport(box, key, title, rows, columns, more = {}) {
  renderDataTable(box, key, { title, rows, columns, ownDates: true, period: "month", onPeriod: () => showModule(), ...more });
}

export async function reportSales(box) {
  const period = tablePeriod("rep_sales");
  const [sales, products] = await Promise.all([dbAll("sales"), loadProducts()]);
  const rows = new Map();
  for (const sale of sales) {
    if (!inPeriod(_historySaleDate(sale) || "", period)) continue;
    const name = sale.itemName || sale.itemCode || "Item";
    const key = (sale.itemId ?? name) + "|" + (sale.itemSize || "");
    if (!rows.has(key)) {
      const product = products.find((entry) => entry.itemId === sale.itemId && (!entry.sizeText || entry.sizeText === String(sale.itemSize)));
      rows.set(key, { id: key, name: name + (sale.itemSize ? " · " + sale.itemSize : ""), code: sale.itemCode, type: sale.itemType, brand: product?.brand, left: product?.qty, qty: 0, amount: 0, profit: 0, unknown: 0 });
    }
    const row = rows.get(key);
    const profit = _saleProfit(sale);
    row.qty += _saleQuantity(sale);
    row.amount = money(row.amount + (Number(sale.revenue) || 0));
    if (profit == null) row.unknown += 1;
    else row.profit = money(row.profit + profit);
  }
  periodReport(box, "rep_sales", "Sales report", [...rows.values()], [
    { key: "name", label: "Product", value: (row) => row.name, html: nameCell },
    { key: "code", label: "Code", value: (row) => row.code },
    { key: "type", label: "Category", value: (row) => row.type },
    { key: "brand", label: "Brand", value: (row) => row.brand },
    { key: "qty", label: "Sold", type: "number", total: true, value: (row) => row.qty },
    { key: "amount", label: "Sales", type: "money", total: true, value: (row) => row.amount },
    { key: "profit", label: "Profit on sales", type: "money", total: true, value: (row) => row.profit, html: (row) => (row.unknown ? `${fmt(row.profit)} <small>+ ${fmtN(row.unknown)} without a cost</small>` : fmt(row.profit)) },
    { key: "left", label: "In stock", type: "number", value: (row) => row.left },
  ], {
    sort: { key: "amount", dir: -1 },
    filters: [{ key: "type", label: "Category", value: (row) => row.type }, { key: "brand", label: "Brand", value: (row) => row.brand }],
    empty: { icon: "chart-line", title: "No sales in these dates", note: "Choose other dates above." },
  });
}

export async function reportStock(box) {
  const products = await loadProducts();
  const state = (row) => {
    if (row.qty == null) return ["Not counted", ""];
    if (row.qty <= 0) return ["Out of stock", "error"];
    return row.qty <= (row.item.minQty ?? LOW_STOCK_LEVEL) ? ["Low stock", "warning"] : ["In stock", "success"];
  };
  renderDataTable(box, "rep_stock", {
    title: "Stock report",
    rows: products,
    sort: { key: "name", dir: 1 },
    columns: [
      { key: "name", label: "Product", value: (row) => row.name, html: nameCell },
      { key: "code", label: "Code", value: (row) => row.code },
      { key: "type", label: "Category", value: (row) => row.type },
      { key: "brand", label: "Brand", value: (row) => row.brand },
      { key: "qty", label: "In stock", type: "number", total: true, value: (row) => row.qty },
      { key: "min", label: "Minimum", type: "number", value: (row) => row.item.minQty },
      { key: "buy", label: "Buying", type: "money", value: (row) => row.buy },
      { key: "sell", label: "Selling", type: "money", value: (row) => row.sell },
      { key: "cost", label: "Stock cost", type: "money", total: true, value: (row) => row.worth },
      { key: "worth", label: "Worth when sold", type: "money", total: true, value: (row) => money(Math.max(0, row.qty || 0) * row.sell) },
      { key: "state", label: "Status", value: (row) => state(row)[0], html: (row) => statusBadge(...state(row)) },
    ],
    filters: [
      { key: "state", label: "Status", value: (row) => state(row)[0] },
      { key: "type", label: "Category", value: (row) => row.type },
      { key: "brand", label: "Brand", value: (row) => row.brand },
    ],
    empty: { icon: "boxes-stacked", title: "No products yet", note: "" },
  });
}

export async function reportExpiry(box) {
  const today = todayDateStr();
  const soon = new Date(Date.parse(today) + 30 * 86400000).toISOString().slice(0, 10);
  const state = (row) => (row.item.expiryDate < today ? ["Expired", "error"] : row.item.expiryDate <= soon ? ["Within 30 days", "warning"] : ["Later", "success"]);
  renderDataTable(box, "rep_expiry", {
    title: "Expiry dates",
    rows: (await loadProducts()).filter((row) => row.item.expiryDate && !(row.qty <= 0 && row.qty != null)),
    sort: { key: "date", dir: 1 },
    columns: [
      { key: "name", label: "Product", value: (row) => row.name, html: nameCell },
      { key: "code", label: "Code", value: (row) => row.code },
      { key: "type", label: "Category", value: (row) => row.type },
      { key: "qty", label: "In stock", type: "number", value: (row) => row.qty },
      { key: "date", label: "Expires", type: "date", value: (row) => row.item.expiryDate },
      { key: "state", label: "Status", value: (row) => state(row)[0], html: (row) => statusBadge(...state(row)) },
      { key: "cost", label: "Stock cost", type: "money", total: true, value: (row) => row.worth },
    ],
    filters: [{ key: "state", label: "Status", value: (row) => state(row)[0] }],
    empty: { icon: "calendar-xmark", title: "No expiry dates", note: "Add an expiry date on an item to see it here." },
  });
}

export const reportInvoices = renderInvoices;

export async function reportPurchases(box) {
  const period = tablePeriod("rep_purchases");
  const [purchases, products] = [await loadPurchases(), await loadProducts()];
  const rows = new Map();
  for (const purchase of purchases) {
    if (purchase.status !== "received" || !inPeriod(purchase.date, period)) continue;
    for (const line of landedLines(purchase)) {
      const key = line.itemFbId + "|" + (line.sizeFbId || "");
      if (!rows.has(key)) rows.set(key, { id: key, name: line.name, code: line.code, qty: 0, amount: 0, suppliers: new Set(), left: products.find((product) => product.itemFbId === line.itemFbId && (product.sizeFbId || null) === (line.sizeFbId || null))?.qty });
      const row = rows.get(key);
      row.qty += line.qty;
      row.amount = money(row.amount + line.value);
      row.suppliers.add(purchase.supplierName);
    }
  }
  periodReport(box, "rep_purchases", "Purchase report", [...rows.values()], [
    { key: "name", label: "Product", value: (row) => row.name, html: nameCell },
    { key: "code", label: "Code", value: (row) => row.code },
    { key: "suppliers", label: "Suppliers", value: (row) => [...row.suppliers].join(", ") },
    { key: "qty", label: "Bought", type: "number", total: true, value: (row) => row.qty },
    { key: "amount", label: "Cost", type: "money", total: true, value: (row) => row.amount },
    { key: "left", label: "In stock", type: "number", value: (row) => row.left },
  ], { sort: { key: "amount", dir: -1 }, empty: { icon: "truck", title: "Nothing received in these dates", note: "This report counts purchases made on the Purchases page." } });
}

export async function reportSuppliers(box) {
  const period = tablePeriod("rep_suppliers");
  const purchases = (await loadPurchases()).filter((purchase) => purchase.status === "received" && inPeriod(purchase.date, period));
  const rows = (await listRecords("supplier")).map((supplier) => {
    const own = purchases.filter((purchase) => purchase.supplierId === supplier.id);
    const sum = (field) => money(own.reduce((total, purchase) => total + purchase[field], 0));
    return { id: supplier.id, name: supplier.name, phone: supplier.phone, count: own.length, total: sum("total"), paid: sum("paid"), returned: sum("returned"), due: sum("due") };
  });
  periodReport(box, "rep_suppliers", "Supplier report", rows.filter((row) => row.count), [
    { key: "name", label: "Supplier", value: (row) => row.name, html: nameCell },
    { key: "phone", label: "Phone", value: (row) => row.phone },
    { key: "count", label: "Purchases", type: "number", total: true, value: (row) => row.count },
    { key: "total", label: "Bought", type: "money", total: true, value: (row) => row.total },
    { key: "paid", label: "Paid", type: "money", total: true, value: (row) => row.paid },
    { key: "returned", label: "Returned", type: "money", total: true, value: (row) => row.returned },
    { key: "due", label: "You owe", type: "money", total: true, value: (row) => row.due },
  ], { sort: { key: "total", dir: -1 }, empty: { icon: "truck-field", title: "No purchases in these dates", note: "Choose other dates above." } });
}

export async function reportCustomers(box) {
  const period = tablePeriod("rep_customers");
  const [invoices, customers] = [await loadInvoices(), await loadCustomers()];
  const rows = new Map();
  for (const invoice of invoices) {
    if (!inPeriod(invoice.date, period)) continue;
    const key = invoice.customerId || "walk-in";
    const customer = customers.find((entry) => entry.customerId === key);
    if (!rows.has(key)) rows.set(key, { id: key, name: customer?.name || "Walk-in customers", phone: customer?.phone, owes: customer?.owes || 0, count: 0, total: 0, credit: 0 });
    const row = rows.get(key);
    row.count += 1;
    row.total = money(row.total + invoice.total);
    row.credit = money(row.credit + invoice.credit);
  }
  periodReport(box, "rep_customers", "Customer report", [...rows.values()], [
    { key: "name", label: "Customer", value: (row) => row.name, html: nameCell },
    { key: "phone", label: "Phone", value: (row) => row.phone },
    { key: "count", label: "Sales", type: "number", total: true, value: (row) => row.count },
    { key: "total", label: "Bought", type: "money", total: true, value: (row) => row.total },
    { key: "credit", label: "On credit", type: "money", total: true, value: (row) => row.credit },
    { key: "owes", label: "Owes now", type: "money", total: true, value: (row) => row.owes },
  ], { sort: { key: "total", dir: -1 }, empty: { icon: "users", title: "No sales in these dates", note: "Choose other dates above." } });
}

let calendarMonth = "";

/** A month of sales, one box per day. */
export async function reportCalendar(box) {
  const today = todayDateStr();
  calendarMonth ||= today.slice(0, 7);
  const [year, month] = calendarMonth.split("-").map(Number);
  const days = new Map();
  for (const sale of await dbAll("sales")) {
    const date = _historySaleDate(sale) || "";
    if (!date.startsWith(calendarMonth)) continue;
    const day = days.get(date) || { total: 0, lines: [] };
    day.total = money(day.total + (Number(sale.revenue) || 0));
    day.lines.push(sale);
    days.set(date, day);
  }
  const first = new Date(Date.UTC(year, month - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const highest = Math.max(1, ...[...days.values()].map((day) => day.total));
  const cells = Array.from({ length }, (_, i) => {
    const date = calendarMonth + "-" + String(i + 1).padStart(2, "0");
    const day = days.get(date);
    const text = tableDate(date) + ": " + (day ? fmt(day.total) + " from " + countSales(day.lines) + " sales" : "no sales");
    return `<button type="button" class="calendar-day${date === today ? " is-today" : ""}${day ? "" : " is-quiet"}" ${day ? `data-click="openCalendarDay('${date}')"` : "disabled"} aria-label="${escapeHtml(text)}" title="${escapeHtml(text)}"><span>${i + 1}</span>${day ? `<strong>${fmtN(Math.round(day.total))}</strong><i style="width:${Math.max(6, (day.total / highest) * 100).toFixed(0)}%"></i>` : ""}</button>`;
  });
  const total = [...days.values()].reduce((sum, day) => sum + day.total, 0);
  box.innerHTML = `<section class="card"><div class="panel-head"><button type="button" class="icon-btn" data-click="moveCalendar(-1)" aria-label="Month before"><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
      <h2>${first.toLocaleDateString("en-GB", { timeZone: "UTC", month: "long", year: "numeric" })} · ${fmt(total)}</h2>
      <button type="button" class="icon-btn" data-click="moveCalendar(1)" aria-label="Month after"${calendarMonth >= today.slice(0, 7) ? " disabled" : ""}><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></button></div>
    <div class="calendar"><b>Mon</b><b>Tue</b><b>Wed</b><b>Thu</b><b>Fri</b><b>Sat</b><b>Sun</b>${"<span></span>".repeat(lead)}${cells.join("")}</div></section>`;
}

window.moveCalendar = (step) => {
  const [year, month] = calendarMonth.split("-").map(Number);
  calendarMonth = new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 7);
  showModule();
};
