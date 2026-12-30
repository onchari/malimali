// Voids sales of the open day. Older sales are refunded instead, so a closed
// day never changes.

import { fmt } from "../core/format.js?build=39bb78c9011d";
import { dbAll, dbGet } from "../db/store.js?build=39bb78c9011d";
import { toast } from "../ui/dom.js?build=39bb78c9011d";
import { once } from "../ui/once.js?build=39bb78c9011d";
import { showFormSheet } from "../ui/form-sheet.js?build=39bb78c9011d";
import { strandedDelivery } from "./sale-amounts.js?build=39bb78c9011d";
import { voidSalesRecord } from "./transactions.js?build=39bb78c9011d";
import { closeSaleDetailSheet } from "./sale-detail.js?build=39bb78c9011d";
import { openRefund } from "./return-sheet.js?build=39bb78c9011d";
import { refreshSalesAfterSave } from "./sell-page.js?build=39bb78c9011d";
import { showModule } from "../records/pages.js?build=39bb78c9011d";
import { activeDay } from "../day/business-day.js?build=39bb78c9011d";
import { _rememberDeletedSale } from "../sync/delete-markers.js?build=39bb78c9011d";
import { can, requirePermission } from "../auth/access.js?build=39bb78c9011d";

/** True while the sale belongs to the business day that is still open. */
export function isSaleFromOpenDay(sale) {
  if (!activeDay || activeDay.status !== "OPEN") return false;
  const saleDate = sale?.businessDate || sale?.business_date;
  return !saleDate || saleDate === (activeDay.businessDate || activeDay.business_date);
}

export function canMutateSale(sale) {
  return can("voidSale") && isSaleFromOpenDay(sale);
}

const describe = (sale) =>
  (sale.itemName || sale.itemCode || "item") + (sale.itemSize ? " (Size " + sale.itemSize + ")" : "") + " × " + Math.abs(sale.qty ?? 1) + ", " + fmt(Math.abs(sale.revenue || 0));

async function voidNow(ids, reason) {
  const { removed, restored } = await voidSalesRecord(ids, { reason });
  for (const sale of removed) _rememberDeletedSale(sale);
  closeSaleDetailSheet();
  toast(restored > 0 ? "Sale voided - " + restored + " back in stock" : "Sale voided", "ok");
  await refreshSalesAfterSave();
  await showModule();
}

/** Ask what to void and why, or do it at once when a reason is given. */
export const voidSale = once(async function (saleId, { reason = "" } = {}) {
  try {
    if (!requirePermission("voidSale")) return;
    const sale = await dbGet("sales", Number(saleId));
    if (!sale) return toast("Sale not found", "err");
    if (!isSaleFromOpenDay(sale)) return await openRefund(sale.id);
    if (reason) return await voidNow([sale.id], reason);
    const allSales = await dbAll("sales");
    // The other lines of the receipt can go in the same step.
    const others = sale.refundOf || !sale.receiptId
      ? []
      : allSales.filter((other) => other.id !== sale.id && other.receiptId === sale.receiptId && !other.refundOf && !allSales.some((refund) => refund.refundOf && refund.refundOf === other.fbId));
    const charge = strandedDelivery(sale, allSales).reduce((sum, line) => sum + line.revenue, 0);
    closeSaleDetailSheet();
    showFormSheet({
      title: sale.refundOf ? "Cancel this refund" : "Void sale",
      note:
        (others.length ? "Choose what to void." : describe(sale) + ".") +
        " It is removed from today's records" + (sale.isRecord ? "." : " and the stock is put back as it was.") +
        (charge ? " The delivery charge of " + fmt(charge) + " is removed too, because nothing else is on this receipt." : ""),
      button: "Void",
      fields: [
        ...(others.length ? [sale, ...others].map((line) => ({ name: "line-" + line.id, label: describe(line), type: "checkbox", value: line.id === sale.id })) : []),
        { name: "reason", label: "Reason", required: true, wide: true, placeholder: "Why is it voided?" },
      ],
      async save(values) {
        const ids = others.length ? [sale, ...others].map((line) => line.id).filter((id) => values["line-" + id]) : [sale.id];
        if (!ids.length) throw new Error("Choose at least one product");
        await voidNow(ids, values.reason);
      },
    });
  } catch (error) {
    console.error("[voidSale]", error);
    toast("Sale could not be voided: " + (error.message || "Unknown error"), "err");
  }
});
