// What each customer owes and what the shop holds for them. The one place this
// is worked out: Customers, Invoices, Credit to collect, the ledger and the
// reports all use it, so they cannot disagree.

import { money } from "../core/format.js?build=01bb3a137a77";

/** What a sale put on each payment method. */
export function salePayments(sale) {
  if (Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length)
    return sale.paymentBreakdown.map((part) => ({
      method: part.method,
      amount: Number(part.amount) || 0,
      ...(part.exchange && { exchange: true }), // Paid with returned goods, not with money.
    }));
  return [{ method: sale.paymentMethod || "cash", amount: Number(sale.revenue) || 0 }];
}

export const txnAmount = (txn) => Number(txn.amount ?? txn.totalValue) || 0;
export const txnKey = (txn) => "txn:" + (txn.fbId || txn.id);
export const saleKey = (sale, index) => "sale:" + (sale.fbId || sale.id) + ":" + index;

const TEXT = {
  payment: "Paid",
  deposit: "Deposit",
  deposit_refund: "Deposit returned",
  write_off: "Debt written off",
  deposit_used: "Deposit used for the debt",
};

/** Every step of one customer, oldest first: what it does to the debt and to the deposit. */
function stepsOf(sales, txns) {
  const steps = [];
  for (const sale of sales)
    salePayments(sale).forEach((part, index) => {
      if (part.method !== "credit" && part.method !== "customer_deposit") return;
      const what = (sale.refundOf ? "Refund: " : "") + (sale.itemName || "Item") + " x " + Math.abs(sale.qty);
      const credit = part.method === "credit";
      steps.push({ key: saleKey(sale, index), date: sale.date, what, owes: credit ? part.amount : 0, deposit: credit ? 0 : -part.amount });
    });
  for (const txn of txns) {
    const amount = txnAmount(txn);
    const step = { key: txnKey(txn), date: txn.createdAt || txn.date, txn, what: (TEXT[txn.type] || "") + (txn.note ? " - " + txn.note : ""), owes: 0, deposit: 0 };
    if (txn.type === "payment" || txn.type === "write_off") step.owes = -amount;
    else if (txn.type === "deposit") step.deposit = amount;
    else if (txn.type === "deposit_refund") step.deposit = -amount;
    else if (txn.type === "deposit_used") [step.owes, step.deposit] = [-amount, -amount];
    // Records from the older customer screen.
    else if (txn.type === "item") Object.assign(step, { what: txn.itemName || "Item", owes: Number(txn.totalValue) || 0 });
    else if (txn.type === "return") Object.assign(step, { what: "Return", owes: -(Number(txn.totalValue) || 0) });
    else if (txn.type === "cancelled") Object.assign(step, { what: "Cancelled" + (txn.note ? " - " + txn.note : ""), cancels: txn.cancels });
    else continue;
    steps.push(step);
  }
  // At the same moment, what adds to the debt goes before what pays it.
  return steps.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || b.owes - a.owes || String(a.key).localeCompare(String(b.key)));
}

/**
 * One customer's statement. Money paid above the debt is theirs, so it becomes a
 * deposit at that moment; a deposit spent above what is left becomes debt.
 * `rows` have the real change of both, and the debt and deposit after them.
 */
export function customerBalance(sales, txns) {
  let owes = 0;
  let deposit = 0;
  const rows = [];
  const done = new Map();
  for (const step of stepsOf(sales, txns)) {
    let { owes: debtChange, deposit: heldChange } = step;
    if (step.cancels) {
      const original = done.get(step.cancels);
      if (!original) continue; // Its payment has not arrived from the other phone yet.
      [debtChange, heldChange] = [-original.owes, -original.deposit];
    }
    let newOwes = money(owes + debtChange);
    let newDeposit = money(deposit + heldChange);
    if (newOwes < 0) [newOwes, newDeposit] = [0, money(newDeposit - newOwes)];
    if (newDeposit < 0) [newOwes, newDeposit] = [money(newOwes - newDeposit), 0];
    const row = { ...step, owes: money(newOwes - owes), deposit: money(newDeposit - deposit), owesAfter: newOwes, depositAfter: newDeposit };
    // Paid more than was owed: two phones may have recorded the same payment.
    if (step.txn && ["payment", "write_off"].includes(step.txn.type) && row.deposit > 0) row.over = row.deposit;
    [owes, deposit] = [newOwes, newDeposit];
    done.set(step.key, row);
    rows.push(row);
  }
  for (const row of rows) if (row.cancels) done.get(row.cancels).cancelled = true;
  return { rows, owes, deposit };
}

/** Map of customer ID -> balance, for everyone in these records. */
export function allBalances(sales, txns) {
  const groups = new Map();
  const add = (record, list) => {
    if (!record.customerId) return;
    if (!groups.has(record.customerId)) groups.set(record.customerId, { sales: [], txns: [] });
    groups.get(record.customerId)[list].push(record);
  };
  for (const sale of sales) add(sale, "sales");
  for (const txn of txns) add(txn, "txns");
  return new Map([...groups].map(([id, own]) => [id, customerBalance(own.sales, own.txns)]));
}
