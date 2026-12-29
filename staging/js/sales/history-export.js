// Sales report export.

import { downloadCsv } from "../core/csv.js";
import { fmtTime, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { salePayments } from "../customers/accounts.js";
import { _saleBuyPrice, _saleProfit, _saleQuantity, _saleUnitPrice } from "./sale-values.js";
import { PAYMENT_METHODS } from "./payment-fields.js";
import { _histFocusedDate } from "./history-state.js";
import { _historyFilterRange, _historySaleDate, _saleMatchesHistoryRange } from "./history-range.js";

/** One spreadsheet row for each sale, newest first. */
export function salesReportRows(sales) {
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
        _saleBuyPrice(sale) ?? "",
        _saleUnitPrice(sale),
        sale.revenue ?? _saleUnitPrice(sale) * _saleQuantity(sale),
        _saleProfit(sale) ?? "",
        payments
          .map((part) => (PAYMENT_METHODS[part.method] || part.method) + (payments.length > 1 ? " " + part.amount : ""))
          .join(", "),
        sale.customerName || "",
        sale.soldBy || "",
      ];
    });
  return [
    ["Date", "Time", "Item", "Size", "Code", "Qty", "Buy Price", "Sell Price", "Revenue", "Profit", "Payment", "Customer", "Sold by"],
    ...rows,
  ];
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
  downloadCsv("sales-" + (_histFocusedDate || period.replace("_", "-")) + ".csv", salesReportRows(sales));
  toast(sales.length + " records exported", "ok");
}
window.exportSalesReport = exportSalesReport;
