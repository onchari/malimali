// Business ledger page.

import { renderCustomers } from "../customers/page.js?build=51b86018488d";
import { can } from "../auth/access.js?build=51b86018488d";
import { escapeHtml, fmt, fmtN, todayDateStr } from "../core/format.js?build=51b86018488d";
import { loadBooks } from "./books.js?build=51b86018488d";
import { changedFigures, moneyProblems } from "./money-check.js?build=51b86018488d";
import {
  businessLedgerDateParts,
  businessLedgerEntryMatchesDirection,
  businessLedgerEntryMatchesRange,
  businessLedgerFilters,
  businessLedgerSummary,
} from "./ledger-summary.js?build=51b86018488d";
import { bindBusinessLedgerSummaryActions } from "./ledger-cards.js?build=51b86018488d";
import { updateBusinessLedgerForm } from "./ledger-form.js?build=51b86018488d";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=51b86018488d";

export let _businessLedgerFilter = "all";

/** One line of the ledger table. */
function ledgerRow(entry) {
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
    !entry.cashEffect && entry.direction !== "transfer" && entry.source !== "stock"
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
  const actor =
    (entry.reason && entry.reason !== entry.description ? " · Reason: " + entry.reason : "") +
    (entry.afterClose ? " · Added after the day was closed" : "") +
    (entry.createdBy ? " · By " + entry.createdBy : "");
  const title = entry.cashFlowType || entry.description || "";
  const details =
    [entry.label, entry.cashFlowType ? entry.description : ""].filter((text, i, all) => text && text !== title && all.indexOf(text) === i).join(" · ") +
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
      ? '<button type="button" data-click="reverseBusinessLedgerEntry(' +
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
    escapeHtml(title) +
    "</div>" +
    '<div class="business-ledger-details" title="' +
    escapeHtml(details.replace(/^ · /, "")) +
    '">' +
    escapeHtml(details.replace(/^ · /, "")) +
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
}

function showLedgerSummary(summary) {
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = value == null ? "Not known for this date" : (value < 0 ? "−" : "") + fmtN(Math.abs(value));
  };
  const tone = (id, value) => {
    const row = document.getElementById(id);
    if (row) row.className = "ledger-summary-row " + (value >= 0 ? "is-positive" : "is-negative");
  };
  setText("ledger-start", summary.flow.start);
  setText("ledger-money-in", summary.flow.in);
  setText("ledger-money-out", summary.flow.out);
  setText("ledger-count-difference", summary.flow.counts);
  setText("ledger-net", summary.flow.end);
  setText("ledger-bank", summary.bank);
  setText("ledger-stock-value", summary.stock);
  setText("ledger-receivables", summary.customerReceivables);
  setText("ledger-customer-deposits", summary.customerDeposits);
  setText("ledger-supplier-payables", summary.supplierPayables);
  setText("ledger-net-position", summary.position);
  setText("ledger-profit-sales", summary.profit.onSales);
  setText("ledger-profit-net", summary.profit.afterCosts);
  tone("ledger-net-kpi", summary.flow.end);
  tone("ledger-receivables-kpi", summary.customerReceivables);
  tone("ledger-net-position-kpi", summary.position ?? 0);
}

export async function renderBusinessLedger() {
  const data = await loadBooks();
  const today = todayDateStr();
  const filters = businessLedgerFilters(today);
  const { period, historyRange } = filters;
  const customRange = document.getElementById("ledger-custom-range");
  if (customRange) customRange.hidden = period !== "custom";
  const periodEntries = data.entries.filter((entry) => businessLedgerEntryMatchesRange(entry, historyRange, today, period === "all"));
  const summary = businessLedgerSummary(data, historyRange, today);
  showLedgerSummary(summary);
  renderLedgerNotes(data);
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
      .map(ledgerRow)
      .join("") +
    "</tbody></table></div>";
  updateBusinessLedgerForm();
}

export const getBusinessLedgerSnapshot = loadBooks;

const SEEN_KEY = "malimali_books_seen_25";

/** What the update changed, once, and how many things in the books need a look. */
async function renderLedgerNotes(books) {
  const box = document.getElementById("ledger-notes");
  if (!box) return;
  let seen = true;
  try {
    seen = !!localStorage.getItem(SEEN_KEY);
  } catch (_) {
    // Without storage the note is left out: it would come back on every visit.
  }
  const changed = seen ? [] : changedFigures(books);
  const problems = await moneyProblems(books);
  box.innerHTML =
    (changed.length
      ? `<section class="card" role="status"><h3 class="card-title">Some figures changed with version 2.5</h3><p>No sale, payment or closed day was changed. These totals are now worked out differently:</p>${changed
          .map((row) => `<div class="list-row"><span class="list-main"><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.why)}</small></span><span>${fmt(row.before)} → ${fmt(row.after)}</span></div>`)
          .join("")}<button type="button" class="btn" data-click="hideChangedFigures()">OK, I have seen this</button></section>`
      : "") +
    (problems.length
      ? `<section class="card" role="status"><div class="list-row"><span class="list-main"><strong>${fmtN(problems.length)} ${problems.length === 1 ? "thing" : "things"} to check in the books</strong><small>${escapeHtml(problems[0].title)}</small></span><button type="button" class="btn btn-tonal" data-click="openModule('money-check')">Open Money check</button></div></section>`
      : "");
}

window.hideChangedFigures = () => {
  localStorage.setItem(SEEN_KEY, new Date().toISOString());
  renderBusinessLedger();
};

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
