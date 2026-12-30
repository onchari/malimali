// Ledger filters and summary figures.

import {
  _historyFilterRange,
  _saleMatchesHistoryRange,
} from "../sales/history-range.js?build=f2f2b6aaa7da";
import { money } from "../core/format.js?build=f2f2b6aaa7da";
import { businessLedgerAccountBalance, businessLedgerPoolEffect } from "./ledger-model.js?build=f2f2b6aaa7da";
import { entriesBetween, moneyBetween, profitOf, stockValueOn } from "./books.js?build=f2f2b6aaa7da";
import { _businessLedgerFilter } from "./ledger-page.js?build=f2f2b6aaa7da";

export function businessLedgerFilters(today) {
  const periodFilter = document.getElementById("ledger-period-filter");
  const period = periodFilter ? periodFilter.value : "all";
  const historyRange = _historyFilterRange(
    period,
    today,
    document.getElementById("ledger-custom-from")?.value || "",
    document.getElementById("ledger-custom-to")?.value || "",
  );
  return { period, historyRange, direction: _businessLedgerFilter };
}

export function businessLedgerEntryMatchesDirection(entry, direction) {
  return (
    direction === "all" ||
    entry.direction === direction ||
    (direction === "memo" && entry.direction === "transfer")
  );
}

export function businessLedgerEntryMatchesPoolDirection(entry, direction) {
  if (direction === "all") return true;
  const movement = businessLedgerPoolEffect(entry);
  if (direction === "in") return movement > 0;
  if (direction === "out") return movement < 0;
  return (
    movement === 0 &&
    (entry.direction === "memo" || entry.direction === "transfer")
  );
}

export function businessLedgerEntryMatchesRange(entry, range, today, includeUndated) {
  if (includeUndated && !entry.date) return true;
  return _saleMatchesHistoryRange(entry, range, today);
}

export function businessLedgerDateParts(dateValue, missingLabel = "-") {
  if (!dateValue) return { weekday: "", date: missingLabel };
  const parsedDate = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(dateValue)
      ? dateValue + "T12:00:00"
      : dateValue,
  );
  if (Number.isNaN(parsedDate.getTime()))
    return { weekday: "", date: missingLabel };
  return {
    weekday: parsedDate.toLocaleDateString("en-GB", { weekday: "short" }),
    date: parsedDate.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  };
}

/**
 * The figures of the ledger page for a period. Money at the start + in − out +
 * short or over is always the money at the end; balances are at the end date.
 */
export function businessLedgerSummary(books, { from, to }, today) {
  const end = to || today;
  const flow = moneyBetween(books.entries, { from, to: end });
  const before = books.entries.filter((entry) => !entry.moneyDate || entry.moneyDate <= end);
  const sum = (field) => money(before.reduce((total, entry) => total + entry.accountingEffects[field], 0));
  const stock = stockValueOn(books, end);
  const bank = money(businessLedgerAccountBalance(before, "bank"));
  const other = money(businessLedgerAccountBalance(before, "unassigned"));
  const totals = Object.fromEntries(["customerReceivables", "customerDeposits", "supplierPayables", "supplierAdvances", "equipment", "vouchers", "loans", "taxesPayable"].map((field) => [field, sum(field)]));
  const position =
    stock == null
      ? null
      : money(flow.end + bank + other + stock + totals.customerReceivables + totals.supplierAdvances + totals.equipment - totals.customerDeposits - totals.vouchers - totals.supplierPayables - totals.loans - totals.taxesPayable);
  return { ...totals, flow, bank, stock, position, profit: profitOf(entriesBetween(books.entries, { from, to: end })) };
}
