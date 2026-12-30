// Before a day is closed: what is still unfinished, and the day's summary to
// send to the owner.

import { escapeHtml, fmt, fmtN, money, todayDateStr } from "../core/format.js?build=01bb3a137a77";
import { dbAll } from "../db/store.js?build=01bb3a137a77";
import { can } from "../auth/access.js?build=01bb3a137a77";
import { listRecords } from "../records/store.js?build=01bb3a137a77";
import { isOverdue, loadStaffTotals, loadUnpaid, personName } from "../records/sale-pages.js?build=01bb3a137a77";
import { PAYMENT_METHODS } from "../sales/payment-fields.js?build=01bb3a137a77";
import { _historySaleDate } from "../sales/history-range.js?build=01bb3a137a77";
import { loadBooks } from "../finance/books.js?build=01bb3a137a77";
import { dayMoney, pool } from "./day-money.js?build=01bb3a137a77";
import { dayProfitText } from "./reconciliation.js?build=01bb3a137a77";
import { countSales } from "../sales/sale-values.js?build=01bb3a137a77";
import { businessDetails } from "../settings/business.js?build=01bb3a137a77";
import { tableDate } from "../ui/data-table.js?build=01bb3a137a77";
import { _businessDayPaymentTotals, _businessDaySalesTotals } from "./day-totals.js?build=01bb3a137a77";
import { hasCloud } from "../sync/environment.js?build=01bb3a137a77";

/** [[text, page to open]] for everything worth finishing first. */
export async function unfinishedToday(today = todayDateStr()) {
  const found = [];
  const held = await listRecords("held");
  if (held.length) found.push([fmtN(held.length) + (held.length === 1 ? " held order is" : " held orders are") + " still open", "held"]);
  const notCounted = (await loadStaffTotals({ from: today, to: today })).filter((row) => row.cash && row.counted == null);
  if (notCounted.length) found.push(["Cash not counted: " + notCounted.map((row) => personName(row.user) + " " + fmt(row.cash)).join(", "), "report-staff"]);
  if (can("customers")) {
    const late = (await loadUnpaid()).filter(isOverdue);
    if (late.length) found.push([fmt(money(late.reduce((sum, invoice) => sum + invoice.due, 0))) + " of credit is late", "credit-due"]);
  }
  if (hasCloud()) {
    const waiting = (await dbAll("sync_queue")).filter((entry) => entry.status !== "done").length;
    if (waiting) found.push([fmtN(waiting) + (waiting === 1 ? " change is" : " changes are") + " not uploaded yet, so other phones may have sales that are missing here", ""]);
  }
  return found;
}

export async function showUnfinished() {
  const box = document.getElementById("ds-unfinished");
  const found = await unfinishedToday();
  box.innerHTML = found.length
    ? `<div class="card" role="status"><h3 class="card-title">Still open</h3>${found
        .map(([text, page]) => `<div class="list-row"><span class="list-main">${escapeHtml(text)}</span>${page ? `<button type="button" class="btn" data-click="leaveClosing('${page}')">Open</button>` : ""}</div>`)
        .join("")}</div>`
    : "";
}

/** The day in a few lines, as it is right now. */
export async function daySummaryText(date = todayDateStr()) {
  const sales = (await dbAll("sales")).filter((sale) => _historySaleDate(sale) === date);
  const totals = _businessDaySalesTotals(sales);
  const books = await loadBooks();
  const profit = dayProfitText(books, date);
  const { closing } = dayMoney(books, date);
  const short = closing ? pool(closing.difference) : 0;
  const refunds = money(-sales.filter((sale) => sale.refundOf).reduce((sum, sale) => sum + (Number(sale.revenue) || 0), 0));
  const paid = Object.keys(PAYMENT_METHODS)
    .map((method) => [PAYMENT_METHODS[method], money(_businessDayPaymentTotals(sales, method).revenue)])
    .filter(([, amount]) => amount);
  return [
    "*" + businessDetails().name + "*, " + tableDate(date),
    "Sales: " + fmt(money(totals.revenue)) + " from " + countSales(sales) + " sales",
    ...paid.map(([method, amount]) => method + ": " + fmt(amount)),
    !closing ? "Money not counted" : short ? "Money " + (short < 0 ? "short: " : "over: ") + fmt(Math.abs(short)) + (closing.count.reason ? " (" + closing.count.reason + ")" : "") : "Money counted: exact",
    ...(refunds ? ["Given back: " + fmt(refunds)] : []),
    ...(can("seeCost") ? ["Profit on sales: " + profit.onSales, "Profit after costs: " + profit.afterCosts] : []),
    ...(await unfinishedToday(date)).map(([text]) => "- " + text),
  ].join("\n");
}

async function shareDaySummary() {
  window.open("https://wa.me/?text=" + encodeURIComponent(await daySummaryText()), "_blank", "noopener");
}

function leaveClosing(page) {
  document.getElementById("day-summary-sheet").classList.remove("open");
  window.openModule(page);
}

Object.assign(window, {
  shareDaySummary,
  leaveClosing,
});
