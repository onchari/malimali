// What a changed or refunded sale is worth. Only calculations: nothing is read
// or saved here, so the form and the save step always reach the same amounts.

import { fmt, money } from "../core/format.js?build=8a9d7e993974";
import { salePayments } from "../customers/balances.js?build=8a9d7e993974";
import { _saleQuantity, _saleUnitPrice } from "./sale-values.js?build=8a9d7e993974";

/** What the customer paid for a sale, also for old records without a total. */
export const saleRevenue = (sale) =>
  sale.revenue == null || sale.revenue === "" ? money(_saleQuantity(sale) * _saleUnitPrice(sale)) : Number(sale.revenue) || 0;

/** Refunds of a sale so far: pieces, money and the part taken off a debt. */
export function refundedSoFar(sale, allSales) {
  const refunds = allSales.filter((other) => other.refundOf && other.refundOf === sale.fbId);
  const sum = (value) => money(refunds.reduce((total, refund) => total - value(refund), 0));
  return {
    qty: sum((refund) => Number(refund.qty) || 0),
    value: sum(saleRevenue),
    credit: sum((refund) => creditPart(refund)),
  };
}

const creditPart = (sale) =>
  salePayments(sale).reduce((sum, part) => sum + (part.method === "credit" ? part.amount : 0), 0);

/**
 * What to give back for `qty` pieces. Worked out from the sale's total, so
 * returning the pieces one by one adds up to exactly what was paid. A customer
 * who has not paid yet gets the debt reduced first, and money only for the rest.
 */
export function refundAmounts(sale, qty, allSales, { method, owes = 0 }) {
  const done = refundedSoFar(sale, allSales);
  const amount = money((saleRevenue(sale) * (done.qty + qty)) / _saleQuantity(sale) - done.value);
  const unpaid = Math.max(0, Math.min(owes, money(creditPart(sale) - done.credit)));
  const offDebt = method === "credit" ? amount : Math.min(amount, unpaid);
  return {
    amount,
    offDebt,
    payments: [
      { method: "credit", amount: -offDebt },
      { method, amount: -money(amount - offDebt) },
    ].filter((part) => part.amount),
  };
}

/**
 * What several returned lines come to together. `exchange` is how much of the
 * money is used at once for other products; the rest is given back.
 */
export function refundPlan(lines, allSales, { method, owes = 0, exchange = 0 }) {
  const known = [...allSales];
  const plan = { lines: [], amount: 0, offDebt: 0, exchanged: 0, giveBack: 0 };
  let debt = owes;
  let credit = exchange;
  for (const { sale, qty } of lines) {
    const { amount, offDebt } = refundAmounts(sale, qty, known, { method, owes: debt });
    const paidPart = money(amount - offDebt);
    const exchanged = Math.min(paidPart, credit);
    const giveBack = money(paidPart - exchanged);
    const payments = [
      { method: "credit", amount: -offDebt },
      { method: "cash", amount: -exchanged, exchange: true },
      { method, amount: -giveBack },
    ].filter((part) => part.amount);
    plan.lines.push({ sale, qty, amount, payments });
    known.push({ refundOf: sale.fbId, qty: -qty, revenue: -amount, paymentBreakdown: payments });
    debt = money(Math.max(0, debt - offDebt));
    credit = money(credit - exchanged);
    plan.amount = money(plan.amount + amount);
    plan.offDebt = money(plan.offDebt + offDebt);
    plan.exchanged = money(plan.exchanged + exchanged);
    plan.giveBack = money(plan.giveBack + giveBack);
  }
  return plan;
}

/**
 * A sale after its quantity or price was changed. A price that stays the same
 * keeps the exact total, and a discount follows the quantity and the new price.
 */
export function editedAmounts(sale, { qty, price }) {
  const oldQty = _saleQuantity(sale) || 1;
  const oldPrice = _saleUnitPrice(sale);
  const oldRevenue = saleRevenue(sale);
  const oldDiscount = Number(sale.discount) || 0;
  // A sale saved with a minus total has no price worth keeping.
  if (money(price) === money(oldPrice) && oldRevenue > 0) {
    if (qty === oldQty) return { price: oldPrice, revenue: oldRevenue, discount: oldDiscount };
    const revenue = money((oldRevenue * qty) / oldQty);
    return { price: revenue / qty, revenue, discount: money((oldDiscount * qty) / oldQty) };
  }
  const revenue = money(qty * price);
  const before = (oldRevenue + oldDiscount) / oldQty;
  return { price, revenue, discount: oldDiscount ? Math.max(0, money(qty * before - revenue)) : 0 };
}

/** How a changed sale was paid. "split" keeps the parts; `difference` pays what changed. */
export function editedPayments(sale, total, method, difference) {
  if (method !== "split") return [{ method, amount: total }];
  const parts = salePayments(sale).map((part) => ({ ...part }));
  let change = money(total - parts.reduce((sum, part) => sum + part.amount, 0));
  if (change > 0) {
    // Goods given in exchange keep their value; only money is added or given back.
    const same = parts.find((part) => part.method === difference && !part.exchange);
    if (same) same.amount = money(same.amount + change);
    else parts.push({ method: difference, amount: change });
  } else
    for (const part of [...parts].sort((a, b) => !!a.exchange - !!b.exchange || (b.method === difference) - (a.method === difference))) {
      const back = Math.min(part.amount, -change);
      part.amount = money(part.amount - back);
      change = money(change + back);
    }
  return parts.filter((part) => part.amount > 0);
}

/** Why a sale with refunds cannot be changed like this, or "". */
export function refundConflict(sale, { qty, revenue }, allSales) {
  const done = refundedSoFar(sale, allSales);
  if (!done.qty) return "";
  if (qty < done.qty) return done.qty + " of these were already refunded";
  if (money((revenue * done.qty) / qty) < money(done.value - done.qty / 100))
    return fmt(done.value) + " of this sale was already refunded, so its price cannot go below " + fmt(money(done.value / done.qty));
  return "";
}

/** The delivery charge that would be left alone on a receipt when `sale` is voided. */
export function strandedDelivery(sale, allSales) {
  if (sale.refundOf || !sale.receiptId) return [];
  const rest = allSales.filter((other) => other.receiptId === sale.receiptId && other.id !== sale.id && !other.refundOf);
  const isDelivery = (other) => other.itemId == null && other.itemType === "Service" && other.itemName === "Delivery";
  const refunded = rest.some((other) => allSales.some((refund) => refund.refundOf && refund.refundOf === other.fbId));
  return !refunded && rest.every(isDelivery) ? rest : [];
}

/** Refunds that gave back more than was sold, as when two phones refund one sale. */
function extraRefunds(allSales) {
  const originals = new Map(allSales.filter((sale) => !sale.refundOf && sale.fbId).map((sale) => [sale.fbId, sale]));
  const groups = new Map();
  for (const sale of allSales)
    if (originals.has(sale.refundOf)) groups.set(sale.refundOf, [...(groups.get(sale.refundOf) || []), sale]);
  const found = [];
  for (const [fbId, entries] of groups) {
    const original = originals.get(fbId);
    const back = -entries.reduce((sum, entry) => sum + Number(entry.qty || 0), 0);
    const extra = back - _saleQuantity(original);
    if (extra <= 0 || entries.some((entry) => entry.checked)) continue;
    const undone = new Set(entries.map((entry) => entry.undoOf));
    // Every phone picks the same one: the last, and of the right size if it can.
    const open = entries
      .filter((entry) => Number(entry.qty) < 0 && !undone.has(entry.fbId))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.fbId).localeCompare(String(b.fbId)));
    const refund = open.filter((entry) => Number(entry.qty) === -extra).at(-1) || open.at(-1);
    if (refund) found.push({ sale: refund, original, kind: "refund", why: `Refunded ${back}, but only ${_saleQuantity(original)} sold` });
  }
  return found;
}

/** One M-Pesa message, held order or quotation used for more than one receipt, as two offline phones can do. */
function usedTwice(allSales) {
  const returned = new Map();
  for (const sale of allSales) if (sale.refundOf) returned.set(sale.refundOf, (returned.get(sale.refundOf) || 0) - Number(sale.qty || 0));
  const uses = new Map();
  for (const sale of allSales) {
    if (sale.refundOf || (returned.get(sale.fbId) || 0) >= _saleQuantity(sale)) continue;
    for (const [field, kind, what] of [["mpesaCode", "code", "M-Pesa code " + sale.mpesaCode], ["heldId", "twice", "This held order"], ["quotationId", "twice", "This quotation"]]) {
      if (!sale[field]) continue;
      const key = field + sale[field];
      if (!uses.has(key)) uses.set(key, { kind, what, receipts: new Map() });
      const { receipts } = uses.get(key);
      const receipt = sale.receiptId || sale.fbId;
      receipts.set(receipt, [...(receipts.get(receipt) || []), sale]);
    }
  }
  const found = [];
  for (const { kind, what, receipts } of uses.values()) {
    const later = [...receipts.values()].sort((a, b) => String(a[0].date).localeCompare(String(b[0].date))).slice(1);
    for (const lines of later) if (!lines.some((sale) => sale.checked)) found.push({ sale: lines[0], kind, why: what + " was used for " + receipts.size + " receipts" });
  }
  return found;
}

/** Saved sales whose amounts cannot be right. They are only shown, never changed. */
export function salesToCheck(allSales) {
  const wrong = [];
  for (const sale of allSales) {
    if (sale.refundOf || sale.checked) continue;
    const revenue = saleRevenue(sale);
    const qty = _saleQuantity(sale);
    const discount = Number(sale.discount) || 0;
    if (revenue < 0) wrong.push({ sale, kind: "minus", why: "The total is below zero" });
    // Only an edit could leave an old discount behind.
    else if (discount && sale.updatedAt && sale.priceBefore == null && Math.abs(revenue + discount - qty * sale.sellPrice) > 0.02 * qty)
      wrong.push({ sale, kind: "discount", why: `The discount of ${fmt(discount)} does not fit the price` });
  }
  return [...extraRefunds(allSales), ...usedTwice(allSales), ...wrong].sort((a, b) => String(b.sale.date).localeCompare(String(a.sale.date)));
}
