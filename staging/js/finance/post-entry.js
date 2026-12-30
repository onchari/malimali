// Builds money records for screens other than the ledger form, with the same
// accounting rules.

import { money, todayDateStr } from "../core/format.js?build=b260b2199a62";
import { currentUser } from "../auth/session.js?build=b260b2199a62";
import { BUSINESS_LEDGER_LABELS } from "./ledger-config.js?build=b260b2199a62";
import { businessLedgerEffects } from "./ledger-model.js?build=b260b2199a62";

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
