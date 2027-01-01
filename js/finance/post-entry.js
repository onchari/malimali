// Builds money records for screens other than the ledger form, with the same
// accounting rules.

import { fmtN, money, todayDateStr } from "../core/format.js";
import { currentUser } from "../auth/session.js";
import { BUSINESS_LEDGER_ACCOUNTS, BUSINESS_LEDGER_LABELS } from "./ledger-config.js";
import { businessLedgerEffects } from "./ledger-model.js";

/** One ledger entry, ready for t.add("finances", entry). */
export function moneyEntry(ledgerType, { amount, account = "cash", description, date = todayDateStr(), ...extra }) {
  const value = money(amount);
  if (!(value > 0)) throw new Error("Enter an amount greater than zero");
  if (date > todayDateStr()) throw new Error("The date cannot be in the future");
  return {
    type: "ledger_entry",
    ledgerType,
    cashFlowType: BUSINESS_LEDGER_LABELS[ledgerType],
    amount: value,
    description: description || BUSINESS_LEDGER_LABELS[ledgerType],
    category: ledgerType,
    date,
    account,
    paymentMethod: account,
    accountingEffects: businessLedgerEffects(ledgerType, value),
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
    ...extra,
  };
}

export const MONEY_ACCOUNTS = [
  ["cash", "Cash"],
  ["mpesa", "M-Pesa"],
  ["till", "Till"],
  ["bank", "Bank"],
];

/** Keep a pooled payment as one ledger row while preserving each account's share. */
export function withAccountAllocations(entry, allocations) {
  if (!Array.isArray(allocations) || !allocations.length) return entry;
  const parts = allocations
    .filter((part) => Number(part.amount) > 0)
    .map((part) => ({ account: part.account, amount: money(part.amount) }));
  const total = money(parts.reduce((sum, part) => sum + part.amount, 0));
  if (total !== money(entry.amount)) throw new Error("Business Fund Pool allocations do not match the payment");
  entry.accountAllocations = parts;
  entry.paymentMethod = "Business Fund Pool";
  const breakdown = parts.map((part) => `${BUSINESS_LEDGER_ACCOUNTS[part.account] || part.account} ${fmtN(part.amount)}`).join(", ");
  entry.description += " (Business Fund Pool allocation: " + breakdown + ")";
  return entry;
}
