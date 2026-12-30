// One day's money: what was there, what moved, what was counted. Only
// calculations, from the entries in the books.

import { money } from "../core/format.js?build=39bb78c9011d";
import { COUNTED_ACCOUNTS } from "../finance/ledger-data.js?build=39bb78c9011d";
import { businessLedgerAccountEffect } from "../finance/ledger-model.js?build=39bb78c9011d";

export const DAY_ACCOUNTS = ["cash", "mpesa", "till", "bank"];
const LINES = [
  ["Sales", (entry) => entry.source === "sale" && (entry.cashEffect > 0 || entry.exchange)],
  ["Given back to customers", (entry) => entry.source === "sale"],
  ["Customers paid their debt", (entry) => entry.ledgerType === "customer_payment"],
  ["Customer deposits", (entry) => /^customer_deposit/.test(entry.ledgerType)],
  ["Gift cards sold", (entry) => /^voucher/.test(entry.ledgerType)],
  ["Owner put in", (entry) => ["injection", "investment", "opening_balance"].includes(entry.ledgerType)],
  ["Loans received and repaid", (entry) => /^loan_(received|repayment)$/.test(entry.ledgerType)],
  ["Stock bought", (entry) => ["stock_purchase", "supplier_freight"].includes(entry.ledgerType)],
  ["Paid to suppliers", (entry) => ["supplier_payment", "supplier_advance"].includes(entry.ledgerType)],
  ["Back from suppliers", (entry) => ["supplier_return_refund", "supplier_rebate"].includes(entry.ledgerType)],
  ["Expenses, wages and rent", (entry) => ["expense", "wages", "rent", "damages", "loan_interest"].includes(entry.ledgerType)],
  ["Taken by the owner", (entry) => ["withdrawal", "personal_usage"].includes(entry.ledgerType)],
  ["Moved between accounts", (entry) => entry.ledgerType === "account_transfer"],
  ["Other", () => true],
];

const none = () => Object.fromEntries(DAY_ACCOUNTS.map((account) => [account, 0]));
/** The three accounts that are counted, together. */
export const pool = (amounts) => money(COUNTED_ACCOUNTS.reduce((sum, account) => sum + (amounts?.[account] || 0), 0));

/**
 * { start, lines: [{ label, amounts }], counts, end, opening, closing, since }.
 * `opening` and `closing` are { count, expected, difference }; `since` is what
 * moved after the closing count, or null.
 */
export function dayMoney(books, date) {
  const start = none();
  const counts = none();
  const since = none();
  const end = none();
  const lines = LINES.map(([label]) => ({ label, amounts: none(), count: 0 }));
  const ofDay = books.counts.filter((count) => count.date === date);
  const about = (step) => {
    const count = ofDay.find((entry) => entry.step === step);
    if (!count) return null;
    const difference = Object.fromEntries(COUNTED_ACCOUNTS.map((account) => [account, money(count[account] - count.expected[account])]));
    return { count, expected: count.expected, difference };
  };
  const closing = about("closing");
  for (const entry of books.entries) {
    if (entry.moneyDate > date) continue;
    const change = Object.fromEntries(DAY_ACCOUNTS.map((account) => [account, businessLedgerAccountEffect(entry, account)]));
    if (!Object.values(change).some(Boolean)) continue;
    const add = (target) => {
      for (const account of DAY_ACCOUNTS) target[account] = money(target[account] + change[account]);
    };
    add(end);
    if (entry.moneyDate < date) add(start);
    else if (entry.source === "count") add(counts);
    else {
      const line = lines[LINES.findIndex(([, fits]) => fits(entry))];
      add(line.amounts);
      line.count += 1;
      if (closing && entry.at > closing.count.at) add(since);
    }
  }
  return { start, lines: lines.filter((line) => line.count), counts, end, opening: about("opening"), closing, since: closing ? since : null };
}

/** When one account is over by what another is short: probably a transfer nobody recorded. */
export function missingTransfer(difference) {
  for (const from of COUNTED_ACCOUNTS)
    for (const to of COUNTED_ACCOUNTS) if (difference[from] < 0 && difference[to] > 0 && money(difference[from] + difference[to]) === 0) return { from, to, amount: difference[to] };
  return null;
}
