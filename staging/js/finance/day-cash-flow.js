// Daily ledger totals and cash movements.

import { money } from "../core/format.js?build=39bb78c9011d";
import { dbAll, dbDelete, dbPut } from "../db/store.js?build=39bb78c9011d";
import {
  businessLedgerEffects,
  normalizeBusinessLedgerAccount,
} from "./ledger-model.js?build=39bb78c9011d";
import { buildBusinessLedgerData } from "./ledger-data.js?build=39bb78c9011d";
import { _businessDaySalesTotals } from "../day/day-totals.js?build=39bb78c9011d";
import { scheduleSync } from "../sync/scheduler.js?build=39bb78c9011d";

// Finance calculations, ledger workflows, and compatibility globals.

export async function _businessLedgerTotalsForDay(today) {
  const fins = await dbAll("finances");
  const day = (today || "").slice(0, 10);
  const sumType = (type) =>
    fins
      .filter(
        (e) =>
          e.type === type &&
          (e.date || (e.createdAt || "").split("T")[0]).slice(0, 10) === day,
      )
      .reduce((s, e) => s + (e.amount || 0), 0);
  const ledgerEntries = fins.filter(
    (entry) =>
      entry.type === "ledger_entry" &&
      (entry.date || (entry.createdAt || "").split("T")[0]).slice(0, 10) ===
        day,
  );
  const sumLedgerEffect = (types, field, multiplier = 1) =>
    ledgerEntries
      .filter((entry) => types.includes(entry.ledgerType))
      .reduce((total, entry) => {
        const effects =
          entry.accountingEffects ||
          businessLedgerEffects(
            entry.ledgerType,
            entry.amount,
            entry.adjustmentDirection,
          );
        return total + multiplier * Number((effects && effects[field]) || 0);
      }, 0);
  return {
    injection:
      sumType("injection") +
      sumLedgerEffect(["injection", "investment"], "cash"),
    expense:
      sumType("expense") +
      sumLedgerEffect(["expense", "wages", "rent", "damages"], "expenses"),
    withdrawal:
      sumType("withdrawal") +
      sumLedgerEffect(["withdrawal", "personal_usage"], "ownerEquity", -1),
  };
}

export function businessLedgerCashMovementsForDay(entries, today) {
  const day = (today || "").slice(0, 10);
  const countedAccounts = new Set(["cash", "mpesa", "till"]);
  return entries
    .filter((entry) => {
      if ((entry.date || "").slice(0, 10) !== day) return false;
      if (entry.ledgerType === "opening_balance") return false;
      if (entry.ledgerType === "account_transfer") {
        const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
        const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
        return countedAccounts.has(fromAccount) || countedAccounts.has(toAccount);
      }
      return countedAccounts.has(entry.account) && Number(entry.cashEffect || 0) !== 0;
    })
    .map((entry) => {
      const isTransfer = entry.ledgerType === "account_transfer";
      if (isTransfer) {
        const amount = Number(entry.amount) || 0;
        const fromAccount = normalizeBusinessLedgerAccount(
          entry.fromAccount,
        );
        const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
        const movement =
          (countedAccounts.has(toAccount) ? amount : 0) -
          (countedAccounts.has(fromAccount) ? amount : 0);
        return { entry, movement, amount };
      }
      const movement = Number(entry.cashEffect || 0);
      return { entry, movement, amount: Math.abs(movement) };
    });
}

export function businessLedgerCashMovementTotals(movements) {
  const totals = movements.reduce(
    (result, { movement }) => {
      if (movement > 0) result.moneyIn += movement;
      else if (movement < 0) result.moneyOut -= movement;
      return result;
    },
    { moneyIn: 0, moneyOut: 0 },
  );
  return {
    ...totals,
    net: totals.moneyIn - totals.moneyOut,
  };
}

export async function _businessLedgerCashFlowsForDay(today) {
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  const entries = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
  ).entries;
  const movements = businessLedgerCashMovementsForDay(entries, today);
  const sum = (wanted) =>
    money(
      movements
        .filter(({ entry }) => wanted(entry))
        .reduce((total, { movement }) => total + movement, 0),
    );
  return {
    ...businessLedgerCashMovementTotals(movements),
    sales: sum((entry) => entry.source === "sale"),
    stock: sum((entry) => entry.ledgerType === "stock_purchase"),
  };
}

// ── Shared business money calculations ────────────────────────────
export async function _cleanupFinanceCoherence(force) {
  if (!force && window._financeCoherenceCleaned) return;
  window._financeCoherenceCleaned = true;
  const entries = await dbAll("finances");
  let changedAny = false;
  for (const e of entries) {
    if (e.type === "reconciliation" || e.type === "revenue") {
      await dbDelete("finances", e.id);
      changedAny = true;
      continue;
    }
    let changed = false;
    if (e.type === "investment") {
      e.type = "injection";
      changed = true;
    }
    if (e.type === "other") {
      e.type = "expense";
      changed = true;
    }
    if (changed) {
      await dbPut("finances", e);
      changedAny = true;
    }
  }
  if (changedAny) scheduleSync();
}

export async function _computeFinanceMovement() {
  await _cleanupFinanceCoherence();
  const [finances, sales, customerTransactions, businessDays] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("business_days"),
    ]);
  const ledger = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    [],
    [],
    businessDays,
  );
  const salesTotals = _businessDaySalesTotals(sales);
  return {
    finances,
    sales,
    salesRevenue: salesTotals.revenue,
    salesProfit: salesTotals.profit,
    businessPool: ledger.currentBalance,
  };
}
