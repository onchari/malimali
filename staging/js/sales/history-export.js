// Sales report export.

import { downloadCsv } from "../core/csv.js?build=f2f2b6aaa7da";
import { fmtTime, money, todayDateStr } from "../core/format.js?build=f2f2b6aaa7da";
import { can } from "../auth/access.js?build=f2f2b6aaa7da";
import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { salePayments } from "../customers/balances.js?build=f2f2b6aaa7da";
import { _saleBuyPrice, receiptNumber, _saleProfit, _saleQuantity, _saleUnitPrice } from "./sale-values.js?build=f2f2b6aaa7da";
import { PAYMENT_METHODS } from "./payment-fields.js?build=f2f2b6aaa7da";
import { _histFocusedDate } from "./history-state.js?build=f2f2b6aaa7da";
import { _historyFilterRange, _historySaleDate, _saleMatchesHistoryRange } from "./history-range.js?build=f2f2b6aaa7da";

/** One spreadsheet row for each sale, newest first. */
export function salesReportRows(sales, customers = []) {
  const phones = new Map(customers.map((customer) => [customer.customerId, customer.phone || ""]));
  const amount = (value) => (value == null ? "" : money(value));
  const rows = sales
    .slice()
    .sort((a, b) => _historySaleDate(b).localeCompare(_historySaleDate(a)) || String(b.date).localeCompare(String(a.date)))
    .map((sale) => {
      const payments = salePayments(sale);
      return [
        _historySaleDate(sale),
        sale.date ? fmtTime(sale.date) : "",
        (sale.refundOf ? "Refund: " : "") + (sale.itemName || ""),
        sale.itemSize || "",
        sale.itemCode || "",
        _saleQuantity(sale),
        amount(_saleBuyPrice(sale)),
        amount(_saleUnitPrice(sale)),
        amount(sale.revenue ?? _saleUnitPrice(sale) * _saleQuantity(sale)),
        amount(_saleProfit(sale)),
        payments
          .map((part) => (PAYMENT_METHODS[part.method] || part.method) + (payments.length > 1 ? " " + part.amount : ""))
          .join(", "),
        sale.customerName || "",
        sale.soldBy || "",
        receiptNumber(sale),
        amount(Number(sale.discount) || 0),
        phones.get(sale.customerId) || "",
        sale.mpesaCode || "",
      ];
    });
  // Buying price and profit stay out of a file made by someone who may not see them.
  const all = [
    ["Date", "Time", "Item", "Size", "Code", "Qty", "Buy Price", "Sell Price", "Revenue", "Profit", "Payment", "Customer", "Sold by", "Receipt", "Discount", "Customer phone", "M-Pesa code"],
    ...rows,
  ];
  return can("seeCost") ? all : all.map((row) => row.filter((_, column) => column !== 6 && column !== 9));
}

/** Exports the period shown on the page. */
async function exportSalesReport() {
  const value = (id) => document.getElementById(id)?.value || "";
  const period = value("hist-period-filter") || "all";
  const today = todayDateStr();
  const range = _histFocusedDate
    ? { from: _histFocusedDate, to: _histFocusedDate }
    : _historyFilterRange(period, today, value("hist-custom-from"), value("hist-custom-to"));
  const sales = (await dbAll("sales")).filter((sale) => _saleMatchesHistoryRange(sale, range, today));
  downloadCsv("sales-" + (_histFocusedDate || period.replace("_", "-")) + ".csv", salesReportRows(sales, await dbAll("customers")));
  toast(sales.length + " records exported", "ok");
}
window.exportSalesReport = exportSalesReport;
