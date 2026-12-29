// Ledger filters and summary figures.

import {
  _historyFilterRange,
  _saleMatchesHistoryRange,
} from "../sales/history-range.js";
import {
  businessLedgerAccountBalance,
  businessLedgerAvailableFunds,
  businessLedgerLatestBalanceAnchor,
  businessLedgerPoolEffect,
} from "./ledger-model.js";
import { _businessLedgerFilter } from "./ledger-page.js";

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

export function businessLedgerSummaryForFilters(
  data,
  periodEntries,
  asOfEntries,
  direction,
  asOfDate,
) {
  const totals = {
    customerDeposits: 0,
    supplierAdvances: 0,
    supplierPayables: 0,
    customerReceivables: 0,
    vouchers: 0,
    loans: 0,
    taxesPayable: 0,
    equipment: 0,
    ownerEquity: 0,
    income: 0,
    expenses: 0,
    stockCostAdjustments: 0,
  };
  const latestAnchor = businessLedgerLatestBalanceAnchor(
    data.balanceAnchors || [],
    asOfDate,
  );
  const openingBalance = latestAnchor
    ? latestAnchor.total
    : asOfEntries.reduce(
        (total, entry) =>
          total +
          (entry.ledgerType === "opening_balance"
            ? businessLedgerPoolEffect(entry)
            : 0),
        0,
      );
  for (const entry of asOfEntries) {
    for (const key of Object.keys(totals))
      totals[key] += Number(entry.accountingEffects[key] || 0);
  }
  const currentBalance = businessLedgerAvailableFunds(
    asOfEntries,
    data.balanceAnchors || [],
    asOfDate,
  );
  const netBusinessPosition =
    currentBalance +
    businessLedgerAccountBalance(asOfEntries, "bank") +
    data.stockValue +
    totals.customerReceivables +
    totals.supplierAdvances +
    totals.equipment +
    totals.stockCostAdjustments -
    totals.customerDeposits -
    totals.vouchers -
    totals.supplierPayables -
    totals.loans -
    totals.taxesPayable;
  const selectedPeriodEntries = periodEntries.filter((entry) =>
    businessLedgerEntryMatchesPoolDirection(entry, direction),
  );
  const moneyIn = selectedPeriodEntries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, businessLedgerPoolEffect(entry))),
    0,
  );
  const moneyOut = selectedPeriodEntries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, -businessLedgerPoolEffect(entry))),
    0,
  );
  return {
    ...data,
    ...totals,
    openingBalance,
    moneyIn,
    moneyOut,
    netCashMovement: moneyIn - moneyOut,
    currentBalance,
    netBusinessPosition,
  };
}
