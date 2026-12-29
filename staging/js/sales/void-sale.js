// Voids a sale from today, or refunds one from an earlier day.

import { fmt, todayDateStr } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { refundSaleRecord, refundableQty, voidSaleRecord } from "./transactions.js";
import { PAYMENT_METHODS } from "./payment-fields.js";
import { closeSaleDetailSheet } from "./sale-detail.js";
import { refreshSalesAfterSave } from "./sell-page.js";
import { _saleUnitPrice } from "./sale-values.js";
import { activeDay, requireCurrentOpenDay } from "../day/business-day.js";
import { _rememberDeletedSale } from "../sync/delete-markers.js";
import { can, requirePermission } from "../auth/access.js";

/** True while the sale belongs to the business day that is still open. */
export function isSaleFromOpenDay(sale) {
  if (!activeDay || activeDay.status !== "OPEN") return false;
  const saleDate = sale?.businessDate || sale?.business_date;
  return !saleDate || saleDate === (activeDay.businessDate || activeDay.business_date);
}

export function canMutateSale(sale) {
  return can("voidSale") && isSaleFromOpenDay(sale);
}

export const voidSale = once(async function (saleId) {
  try {
    if (!requirePermission("voidSale")) return;
    const sale = await dbGet("sales", Number(saleId));
    if (!sale) return toast("Sale not found", "err");
    if (!isSaleFromOpenDay(sale)) return openRefund(sale.id);
    const what =
      (sale.itemName || sale.itemCode || "item") + (sale.itemSize ? " (Size " + sale.itemSize + ")" : "");
    if (
      !confirm(
        (sale.refundOf ? "Cancel the refund of " : "Void the sale of ") +
          what + " × " + Math.abs(sale.qty ?? 1) + " for " + fmt(Math.abs(sale.revenue || 0)) +
          "?\n\nIt is removed from today's records" +
          (sale.isRecord ? "." : " and the stock is put back as it was."),
      )
    )
      return;
    const { restored } = await voidSaleRecord(sale.id);
    _rememberDeletedSale(sale);
    closeSaleDetailSheet();
    toast(restored > 0 ? "Sale voided - " + restored + " back in stock" : "Sale voided", "ok");
    await refreshSalesAfterSave();
  } catch (error) {
    console.error("[voidSale]", error);
    toast("Sale could not be voided: " + (error.message || "Unknown error"), "err");
  }
});

async function openRefund(saleId) {
  if (!requirePermission("voidSale")) return;
  const sale = await dbGet("sales", Number(saleId));
  const left = sale ? refundableQty(sale, await dbAll("sales")) : 0;
  if (!sale || sale.refundOf) return toast("This cannot be refunded", "err");
  if (left < 1) return toast("Everything in this sale was already refunded", "err");
  const sheet = document.getElementById("refund-sheet");
  sheet.dataset.sale = sale.id;
  document.getElementById("refund-item").textContent =
    (sale.itemName || "Item") + " at " + fmt(_saleUnitPrice(sale)) + ", sold " + (sale.businessDate || "");
  const qty = document.getElementById("refund-qty");
  qty.max = left;
  qty.value = left;
  document.getElementById("refund-hint").textContent = "Up to " + left + " can be returned";
  const method = document.getElementById("refund-method");
  const options = sale.customerId ? ["cash", "mpesa", "till", "credit"] : ["cash", "mpesa", "till"];
  method.innerHTML = options
    .map(
      (value) =>
        `<option value="${value}">${value === "credit" ? "Take it off what they owe" : PAYMENT_METHODS[value]}</option>`,
    )
    .join("");
  if (sale.paymentMethod === "credit" && sale.customerId) method.value = "credit";
  document.getElementById("refund-reason").value = "";
  document.getElementById("refund-stock").checked = true;
  sheet.classList.add("open");
}
window.openRefund = openRefund;
window.closeRefund = () => document.getElementById("refund-sheet").classList.remove("open");

window.confirmRefund = once(async function () {
  if (!requirePermission("voidSale")) return;
  try {
    if (!(await requireCurrentOpenDay())) return;
    const refund = await refundSaleRecord(Number(document.getElementById("refund-sheet").dataset.sale), {
      qty: Number(document.getElementById("refund-qty").value),
      paymentMethod: document.getElementById("refund-method").value,
      returnToStock: document.getElementById("refund-stock").checked,
      reason: document.getElementById("refund-reason").value.trim(),
    });
    window.closeRefund();
    closeSaleDetailSheet();
    toast("Refunded " + fmt(-refund.revenue) + " on " + todayDateStr(), "ok");
    await refreshSalesAfterSave();
  } catch (error) {
    console.error("[confirmRefund]", error);
    toast("Refund was not saved: " + error.message, "err");
  }
});
