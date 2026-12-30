// Finds everything in the books that does not agree, and says why.

import { fmt, fmtN, money } from "../core/format.js?build=51b86018488d";
import { salePayments, txnAmount } from "../customers/balances.js?build=51b86018488d";
import { listRecords } from "../records/store.js?build=51b86018488d";
import { loadPurchases } from "../records/purchase-model.js?build=51b86018488d";
import { tableDate } from "../ui/data-table.js?build=51b86018488d";

export const CHECKED_KIND = "moneychecked";

/** Payments that brought in more than was owed, so two phones may have recorded one payment. */
export function doublePayments(books, checked = new Set()) {
  const names = new Map(books.txns.map((txn) => [txn.customerId, txn.customerName]));
  const found = [];
  for (const [customerId, balance] of books.balances)
    for (const row of balance.rows)
      if (row.over > 0 && !row.cancelled && !checked.has(row.key) && ["payment", "write_off"].includes(row.txn.type))
        found.push({ customerId, name: names.get(customerId) || "Customer", key: row.key, over: row.over, amount: txnAmount(row.txn), date: row.txn.date, by: row.txn.createdBy, deposit: balance.deposit });
  return found;
}

/** [{ id, title, why, actions: [[label, call]] }] for everything worth a look. `call` is run by the Money check page. */
export async function moneyProblems(books) {
  const [checkedRows, purchases, returns] = await Promise.all([listRecords(CHECKED_KIND), loadPurchases(), listRecords("purchase_return")]);
  const checked = new Set(checkedRows.map((row) => row.about));
  const found = [];
  const add = (id, title, why, actions = []) => {
    if (!checked.has(id)) found.push({ id, title, why, actions });
  };
  if (books.sides.difference)
    add("sides:" + books.sides.difference, "The books are " + fmt(Math.abs(books.sides.difference)) + " apart", "What the shop has is not what it owes plus the owner's money and profit. Send this figure to whoever looks after the app.");
  if (books.unexplainedStock)
    add("stock:" + books.unexplainedStock, "Stock value moved by " + fmt(books.unexplainedStock) + " with no record", "This happens when a phone still has an older version, or when two phones count one item. Count the items you doubt first.", [["Accept as " + (books.unexplainedStock > 0 ? "found" : "lost") + " stock", "accept-stock"]]);
  const noAccount = books.entries.filter((entry) => entry.cashEffect && entry.account === "unassigned");
  for (const entry of noAccount.slice(0, 20))
    add("account:" + entry.id, fmt(Math.abs(entry.cashEffect)) + " is in no account", entry.description + (entry.paymentMethod ? ", paid by " + entry.paymentMethod : "") + ", " + tableDate(entry.date) + ". It is not in Cash, M-Pesa, Till or Bank.", [["Choose the account", "account", entry.source, entry.sourceId]]);
  for (const count of books.counts)
    if (count.notApproved) add("count:" + count.id, "Money short on " + tableDate(count.date) + ", not approved", (count.createdBy ? "Counted by " + count.createdBy + ". " : "") + "Reason given: " + (count.reason || "none"), [["I have seen it", "keep", "count:" + count.id]]);
  for (const payment of doublePayments(books, checked))
    found.push({
      id: payment.key,
      title: payment.name + " paid " + fmt(payment.over) + " more than they owed",
      why: "Recorded " + tableDate(payment.date) + (payment.by ? " by " + payment.by : "") + ". Two phones may have saved the same payment.",
      actions: [["Keep as deposit", "keep", payment.key], ["Give back", "give-back", payment.customerId, Math.min(payment.over, payment.deposit), payment.key], ["Recorded twice, cancel one", "cancel", payment.customerId, payment.key]],
    });
  for (const purchase of purchases) {
    const open = [["Open the purchase", "purchase", purchase.id]];
    if (purchase.over > 0) add("over:" + purchase.id + purchase.over, purchase.ref + " is paid " + fmt(purchase.over) + " too much", purchase.supplierName + ". Two phones may have paid it. Reverse the extra payment in the Business Ledger.", open);
    if (purchase.refunded > purchase.paid) add("refund:" + purchase.id, purchase.ref + ": " + fmt(money(purchase.refunded - purchase.paid)) + " refunded that was never paid", purchase.supplierName + ". Check if the money really came. If not, record it as money taken out.", open);
    const bought = purchase.lines.reduce((sum, line) => sum + line.qty, 0);
    const back = returns.filter((entry) => entry.purchaseId === purchase.id).reduce((sum, entry) => sum + entry.lines.reduce((all, line) => all + line.qty, 0), 0);
    if (back > bought) add("back:" + purchase.id + back, purchase.ref + ": " + fmtN(back) + " returned, but only " + fmtN(bought) + " bought", purchase.supplierName + ". Two phones may have saved the same return.", open);
  }
  const unnamed = money(books.supplierPayables - purchases.reduce((sum, purchase) => sum + purchase.due - purchase.over, 0));
  if (unnamed > 0) add("unnamed:" + unnamed, fmt(unnamed) + " owed to suppliers without a name", "From stock taken on credit before suppliers were asked for.", [["Pay it", "pay"]]);
  if (unnamed < 0) add("unnamed:" + unnamed, fmt(-unnamed) + " paid to suppliers for no purchase", "An older payment did not say which purchase it was for, so that purchase still shows as owed.", [["Use it for a purchase", "use-payment"]]);
  const oldGoods = money(books.entries.reduce((sum, entry) => sum + (entry.ledgerType === "stock_purchase" && !entry.reversed && !entry.reversalOf ? entry.accountingEffects.goods : 0), 0));
  if (oldGoods > 0 && books.goods > 0)
    add("goods:" + books.goods, fmt(books.goods) + " of goods were bought but not added to stock", "Money recorded as stock bought, without counted pieces. If they are sold or used up, take them off.", [["They are sold or used", "goods-used"], ["Still in the shop", "keep", "goods:" + books.goods]]);
  return found;
}

/** Totals that version 2.5 works out differently from before, with the reason. */
export function changedFigures(books) {
  let owed = 0;
  let held = 0;
  for (const sale of books.sales) {
    if (!sale.customerId) continue;
    for (const part of salePayments(sale)) {
      if (part.method === "credit") owed += part.amount;
      if (part.method === "customer_deposit") held -= part.amount;
    }
  }
  for (const txn of books.txns) {
    const amount = Number(txn.amount) || 0;
    if (!txn.customerId) continue;
    const type = txn.type === "cancelled" ? txn.cancelledType : txn.type;
    const sign = txn.type === "cancelled" ? -1 : 1;
    if (["payment", "write_off", "deposit_used"].includes(type)) owed -= sign * amount;
    if (type === "deposit") held += sign * amount;
    if (type === "deposit_refund" || type === "deposit_used") held -= sign * amount;
  }
  const now = [...books.balances.values()].reduce((sum, balance) => ({ owes: sum.owes + balance.owes, deposit: sum.deposit + balance.deposit }), { owes: 0, deposit: 0 });
  const moreOwed = money(now.owes - owed);
  const moreHeld = money(now.deposit - held);
  const freight = money(books.finances.reduce((sum, entry) => sum + ({ supplier_freight: 1, supplier_rebate: -1 }[entry.ledgerType] || 0) * (entry.reversalOf == null ? 1 : -1) * Number(entry.amount), 0));
  const noAccount = books.accountBalances.unassigned || 0;
  const positionBefore = money(books.netBusinessPosition - noAccount - moreOwed + moreHeld + freight);
  return [
    { name: "Customers owe the shop", before: money(books.customerReceivables - moreOwed), after: books.customerReceivables, why: "Money paid above a debt is now a deposit, and older customer debts are included. It is the same total as on the Customers page." },
    { name: "Customer deposits", before: money(books.customerDeposits - moreHeld), after: books.customerDeposits, why: "Includes money customers paid above what they owed." },
    { name: "Net business position", before: positionBefore, after: books.netBusinessPosition, why: "Includes older customer debts and money that was in no account. Supplier transport and discounts no longer stay in it after the goods are sold." },
  ].filter((row) => Math.abs(row.after - row.before) >= 1);
}
