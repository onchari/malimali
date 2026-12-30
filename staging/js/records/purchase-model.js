// What each purchase cost, what was paid and returned, and what is still owed.
// Payments and returns are money records, so nothing is counted in two places.

import { money } from "../core/format.js?build=51b86018488d";
import { dbAll } from "../db/store.js?build=51b86018488d";
import { isLedgerEntryReversed } from "../finance/ledger-model.js?build=51b86018488d";
import { shareOut } from "../inventory/stock-worth.js?build=51b86018488d";
import { listRecords } from "./store.js?build=51b86018488d";

export const PURCHASE_STATUS = { ordered: ["Ordered", "warning"], received: ["Received", "success"], cancelled: ["Cancelled", ""] };

const lineCost = (line) => money(line.qty * line.price);

/** Products, minus the discount, plus delivery and other costs. */
export function purchaseTotal(purchase) {
  const goods = money(purchase.lines.reduce((sum, line) => sum + lineCost(line), 0));
  return { goods, total: money(goods - (purchase.discount || 0) + (purchase.delivery || 0)) };
}

/**
 * Each line's real cost, with the discount and delivery shared by value. The
 * line costs always add up to the purchase total; `unitCost` is only for show.
 */
export function landedLines(purchase) {
  const { goods, total } = purchaseTotal(purchase);
  const shares = goods > 0 ? shareOut(total, purchase.lines.map(lineCost)) : purchase.lines.map(lineCost);
  return purchase.lines.map((line, i) => ({ ...line, value: shares[i], unitCost: line.qty ? money(shares[i] / line.qty) : line.price }));
}

/** The paid and returned amounts of one purchase, from the money records. */
export function purchaseMoney(purchase, finances) {
  const own = finances.filter((entry) => entry.purchaseId === purchase.id && entry.reversalOf == null && !isLedgerEntryReversed(entry, finances));
  const sum = (type) => money(own.filter((entry) => entry.ledgerType === type).reduce((total, entry) => total + Number(entry.amount), 0));
  const { goods, total } = purchaseTotal(purchase);
  const paid = sum("supplier_payment");
  const refunded = sum("supplier_return_refund");
  const returned = money(sum("supplier_return_credit") + refunded);
  // Below zero: two phones paid the same purchase before they synced.
  const left = purchase.status === "received" ? money(total - returned - paid + refunded) : 0;
  return { goods, total, paid, refunded, returned, due: Math.max(0, left), over: Math.max(0, -left), payments: own.filter((entry) => entry.ledgerType === "supplier_payment") };
}

/** How a return is settled: first off what is owed, and only what was paid comes back as money. */
export function splitReturn(amount, { due, paid, refunded }) {
  const offDebt = Math.min(amount, due);
  const back = Math.min(money(amount - offDebt), Math.max(0, money(paid - refunded)));
  return { offDebt, back };
}

export async function loadPurchases() {
  const [purchases, finances] = await Promise.all([listRecords("purchase"), dbAll("finances")]);
  const linked = finances.filter((entry) => entry.purchaseId || entry.reversalOf != null);
  return purchases.map((purchase) => {
    const sums = purchaseMoney(purchase, linked);
    return {
      ...purchase,
      ...sums,
      payState: purchase.status !== "received" ? "" : sums.over > 0 ? "Paid too much" : sums.due <= 0 ? "Paid" : sums.paid > 0 ? "Part paid" : "Not paid",
    };
  });
}

/** Money paid to a supplier before it was needed, and not used yet. */
export function supplierAdvance(supplierId, finances) {
  const own = finances.filter((entry) => entry.supplierId === supplierId && entry.reversalOf == null && !isLedgerEntryReversed(entry, finances));
  return money(own.reduce((sum, entry) => sum + (entry.ledgerType === "supplier_advance" ? Number(entry.amount) : entry.fromAdvance ? -Number(entry.amount) : 0), 0));
}
