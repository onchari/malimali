// What each purchase cost, what was paid and returned, and what is still owed.
// Payments and returns are money records, so nothing is counted in two places.

import { money } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { isLedgerEntryReversed } from "../finance/ledger-model.js";
import { listRecords } from "./store.js";

export const PURCHASE_STATUS = { ordered: ["Ordered", "warning"], received: ["Received", "success"], cancelled: ["Cancelled", ""] };

/** Products, minus the discount, plus delivery and other costs. */
export function purchaseTotal(purchase) {
  const goods = money(purchase.lines.reduce((sum, line) => sum + money(line.qty * line.price), 0));
  return { goods, total: money(goods - (purchase.discount || 0) + (purchase.delivery || 0)) };
}

export async function loadPurchases() {
  const [purchases, finances] = await Promise.all([listRecords("purchase"), dbAll("finances")]);
  const linked = finances.filter((entry) => entry.purchaseId && !isLedgerEntryReversed(entry, finances));
  return purchases.map((purchase) => {
    const own = linked.filter((entry) => entry.purchaseId === purchase.id);
    const sum = (type) => money(own.filter((entry) => entry.ledgerType === type).reduce((total, entry) => total + Number(entry.amount), 0));
    const { goods, total } = purchaseTotal(purchase);
    const paid = sum("supplier_payment");
    const returned = sum("supplier_return_credit");
    // Two phones can both pay before they sync.
    const over = purchase.status === "received" ? Math.max(0, money(paid + returned - total)) : 0;
    const due = purchase.status === "received" ? Math.max(0, money(total - paid - returned)) : 0;
    return {
      ...purchase,
      goods,
      total,
      paid,
      returned,
      due,
      over,
      payments: own.filter((entry) => entry.ledgerType === "supplier_payment"),
      payState: purchase.status !== "received" ? "" : over > 0 ? "Paid too much" : due <= 0 ? "Paid" : paid > 0 ? "Part paid" : "Not paid",
    };
  });
}
