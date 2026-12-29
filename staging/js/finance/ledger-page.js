// Business ledger page.

import { stockElsewhere } from "../records/transfers.js";
import { renderCustomers } from "../customers/page.js";
import { can } from "../auth/access.js";
import { escapeHtml, fmtN, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { buildBusinessLedgerData } from "./ledger-data.js";
import {
  businessLedgerDateParts,
  businessLedgerEntryMatchesDirection,
  businessLedgerEntryMatchesRange,
  businessLedgerFilters,
  businessLedgerSummaryForFilters,
} from "./ledger-summary.js";
import { bindBusinessLedgerSummaryActions } from "./ledger-cards.js";
import { updateBusinessLedgerForm } from "./ledger-form.js";

export let _businessLedgerFilter = "all";

export async function renderBusinessLedger() {
  const [finances, sales, customerTransactions, items, shoeSizes, businessDays] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("items"),
      dbAll("shoe_sizes"),
      dbAll("business_days"),
    ]);
  const data = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    items,
    shoeSizes,
    businessDays,
    await stockElsewhere(),
  );
  const today = todayDateStr();
  const filters = businessLedgerFilters(today);
  const { period, historyRange } = filters;
  const customRange = document.getElementById("ledger-custom-range");
  if (customRange) customRange.hidden = period !== "custom";
  const periodEntries = data.entries.filter((entry) =>
    businessLedgerEntryMatchesRange(
      entry,
      historyRange,
      today,
      period === "all",
    ),
  );
  const asOfEntries = data.entries.filter((entry) =>
    businessLedgerEntryMatchesRange(
      entry,
      { from: null, to: historyRange.to },
      today,
      period === "all",
    ),
  );
  const summary = businessLedgerSummaryForFilters(
    data,
    periodEntries,
    asOfEntries,
    filters.direction,
    historyRange.to || today,
  );
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = fmtN(value);
  };
  setText("ledger-money-in", summary.moneyIn);
  setText("ledger-money-out", summary.moneyOut);
  setText("ledger-net", summary.currentBalance);
  setText("ledger-stock-value", summary.stockValue);
  setText("ledger-supplier-payables", summary.supplierPayables);
  setText("ledger-customer-deposits", summary.customerDeposits);
  setText("ledger-net-position", summary.netBusinessPosition);
  const receivablesKpi = document.getElementById("ledger-receivables-kpi");
  if (receivablesKpi)
    receivablesKpi.className =
      "ledger-summary-row " +
      (summary.customerReceivables >= 0 ? "is-positive" : "is-negative");
  setText("ledger-receivables", Math.abs(summary.customerReceivables));
  const receivablesLabel = document.getElementById(
    "ledger-receivables-label",
  );
  if (receivablesLabel)
    receivablesLabel.textContent =
      summary.customerReceivables < 0
        ? "Customer Credit Held"
        : "Customer Credit (Deni Letu)";
  const netKpi = document.getElementById("ledger-net-kpi");
  if (netKpi)
    netKpi.className =
      "ledger-summary-row " +
      (summary.currentBalance >= 0 ? "is-positive" : "is-negative");
  const netPositionKpi = document.getElementById("ledger-net-position-kpi");
  if (netPositionKpi)
    netPositionKpi.className =
      "ledger-summary-row " +
      (summary.netBusinessPosition >= 0 ? "is-positive" : "is-negative");
  bindBusinessLedgerSummaryActions();

  ["all", "in", "out", "memo"].forEach((filter) => {
    const button = document.getElementById("ledger-filter-" + filter);
    if (button)
      button.classList.toggle("active", filter === _businessLedgerFilter);
  });
  const list = document.getElementById("business-ledger-list");
  renderCustomers();
  if (!list) return;
  const entries =
    filters.direction === "all"
      ? periodEntries
      : periodEntries.filter((entry) =>
          businessLedgerEntryMatchesDirection(entry, filters.direction),
        );
  if (!entries.length) {
    list.innerHTML =
      '<div style="text-align:center;padding:32px 16px;color:var(--on-surface-variant);font-size:var(--text-sm);">' +
      escapeHtml(
        historyRange.message || "No ledger transactions match these filters.",
      ) +
      "</div>";
    return;
  }
  list.innerHTML =
    '<div class="business-ledger-table-wrap"><table class="business-ledger-table" aria-label="Business ledger transactions"><thead><tr><th>Date</th><th>Transaction</th><th class="business-ledger-amount">Amount</th><th class="business-ledger-action">Action</th></tr></thead><tbody>' +
    entries
      .map((entry) => {
        const dateValue = entry.date || "";
        const dateParts = businessLedgerDateParts(dateValue);
        const isIn = entry.direction === "in";
        const isOut = entry.direction === "out";
        const color = isIn
          ? "var(--primary)"
          : isOut
            ? "var(--error)"
            : "var(--on-surface-variant)";
        const sign = isIn ? "+" : isOut ? "−" : "•";
        const method = entry.paymentMethod
          ? " · " + String(entry.paymentMethod)
          : "";
        const transfer = entry.direction === "transfer"
          ? " · " + entry.fromAccount + " → " + entry.toAccount
          : "";
        const nonCash =
          !entry.cashEffect && entry.direction !== "transfer"
          ? " · Non-cash"
          : "";
        const reference = entry.reference
          ? " · Ref " + entry.reference
          : "";
        const stockNote = entry.stockQty
          ? " · " +
            entry.stockQty +
            " pcs" +
            (entry.locationFrom && entry.locationTo
              ? " · " + entry.locationFrom + " → " + entry.locationTo
              : "")
          : "";
        const actor = entry.createdBy ? " · By " + entry.createdBy : "";
        const details =
          entry.label +
          (entry.cashFlowType && entry.description
            ? " · " + entry.description
            : "") +
          method +
          transfer +
          (entry.party ? " · " + entry.party : "") +
          reference +
          stockNote +
          actor +
          nonCash;
        const reversalButton =
          can("money") &&
          (entry.source === "ledger" || entry.source === "finance") &&
          !entry.reversalOf &&
          !entry.reversed
            ? '<button type="button" onclick="reverseBusinessLedgerEntry(' +
              Number(entry.sourceId) +
              ')" class="business-ledger-reverse">Reverse</button>'
            : "";
        return (
          "<tr>" +
          '<td class="business-ledger-date">' +
          (dateParts.weekday
            ? '<span class="business-ledger-weekday">' +
              escapeHtml(dateParts.weekday) +
              "</span>"
            : "") +
          escapeHtml(dateParts.date) +
          "</td>" +
          '<td class="business-ledger-description">' +
          '<div class="business-ledger-title">' +
          escapeHtml(entry.cashFlowType || entry.description || "") +
          "</div>" +
          '<div class="business-ledger-details" title="' +
          escapeHtml(details) +
          '">' +
          escapeHtml(details) +
          "</div>" +
          "</td>" +
          '<td class="business-ledger-amount" style="color:' +
          color +
          ';">' +
          (entry.cashEffect ? sign : "") +
          fmtN(entry.amount) +
          "</td>" +
          '<td class="business-ledger-action">' +
          reversalButton +
          "</td></tr>"
        );
      })
      .join("") +
    "</tbody></table></div>";
  updateBusinessLedgerForm();
}

export async function getBusinessLedgerSnapshot() {
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  return buildBusinessLedgerData(finances, sales, customerTransactions);
}

function filterBusinessLedger(direction) {
  _businessLedgerFilter = ["in", "out", "memo"].includes(direction)
    ? direction
    : "all";
  renderBusinessLedger();
}

window.filterBusinessLedger = filterBusinessLedger;

export function changeBusinessLedgerPeriod(period) {
  const periodFilter = document.getElementById("ledger-period-filter");
  if (periodFilter) periodFilter.value = period;
  const customRange = document.getElementById("ledger-custom-range");
  if (customRange) customRange.hidden = period !== "custom";
  renderBusinessLedger();
}

export function changeBusinessLedgerCustomRange() {
  renderBusinessLedger();
}
