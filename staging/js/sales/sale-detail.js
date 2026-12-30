// Sale detail sheet, editing and deletion.

import { can } from "../auth/access.js?build=f2f2b6aaa7da";
import { editedAmounts, editedPayments, refundConflict, saleRevenue } from "./sale-amounts.js?build=f2f2b6aaa7da";
import { salePayments } from "../customers/balances.js?build=f2f2b6aaa7da";
import {
  PAYMENT_METHODS,
  checkPayments,
  mpesaCodeIsNew,
  readCustomer,
  readPaymentDetails,
  resetPaymentBoxes,
  showCustomerFields,
  showPaymentDetails,
} from "./payment-fields.js?build=f2f2b6aaa7da";
import { once } from "../ui/once.js?build=f2f2b6aaa7da";
import { fmt, fmtN, money } from "../core/format.js?build=f2f2b6aaa7da";
import { dbAll, dbGet } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { showPage } from "../ui/navigation.js?build=f2f2b6aaa7da";
import { types } from "../inventory/catalog-state.js?build=f2f2b6aaa7da";
import { isCategoryActive } from "../inventory/category-tree.js?build=f2f2b6aaa7da";
import { setAddFormType } from "../inventory/category-picker.js?build=f2f2b6aaa7da";
import { setItemMode, updateProfitPreview } from "../inventory/item-form.js?build=f2f2b6aaa7da";
import {
  _saleBuyPrice,
  _saleQuantity,
  _saleUnitPrice,
  _saleProfit,
  countSales,
} from "./sale-values.js?build=f2f2b6aaa7da";
import { approveEdit } from "./approval.js?build=f2f2b6aaa7da";
import { editSaleRecord } from "./transactions.js?build=f2f2b6aaa7da";
import { canMutateSale, voidSale } from "./void-sale.js?build=f2f2b6aaa7da";
import { refreshSalesAfterSave } from "./sell-page.js?build=f2f2b6aaa7da";
import { _historySaleDate } from "./history-range.js?build=f2f2b6aaa7da";
import { _businessDaySalesTotals } from "../day/day-totals.js?build=f2f2b6aaa7da";
import { currentUser } from "../auth/session.js?build=f2f2b6aaa7da";

// ══════════════════════════════════════════════════════════════════
// SALE DETAIL SHEET
// ══════════════════════════════════════════════════════════════════

async function openSaleDetail(saleId) {
  const sale = await dbGet("sales", saleId);
  if (!sale) {
    toast("Sale not found", "err");
    return;
  }
  const linkedItem =
    sale.itemId == null ? null : await dbGet("items", sale.itemId);

  document.getElementById("sds-id").value = saleId;

  // Populate view
  const qty = _saleQuantity(sale);
  const price = _saleUnitPrice(sale);
  const hasProfit = _saleProfit(sale) != null;
  const profit = hasProfit ? Number(sale.profit) : null;
  document.getElementById("sds-customer").textContent = [
    sale.customerName && "Customer: " + sale.customerName,
    sale.mpesaCode && "M-Pesa code: " + sale.mpesaCode,
    sale.dueDate && "Pay by: " + sale.dueDate,
    sale.discount && "Discount: " + fmt(sale.discount),
    sale.approvedBy && "Approved by: " + sale.approvedBy,
    sale.refundReason && "Reason: " + sale.refundReason,
  ]
    .filter(Boolean)
    .join(" · ");
  const dateStr = sale.date
    ? new Date(sale.date).toLocaleString("en-GB", {
        timeZone: "Africa/Nairobi",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : sale.businessDate || "—";

  document.getElementById("sds-name").textContent = (sale.undoOf ? "Refund undone: " : sale.refundOf ? "Refund: " : "") + (sale.itemName || "—");
  document.getElementById("sds-code").textContent = sale.itemCode || "";
  document.getElementById("sds-qty").textContent = fmtN(qty);
  document.getElementById("sds-price").textContent = fmt(price);
  document.getElementById("sds-revenue").textContent = fmt(saleRevenue(sale));
  const profEl = document.getElementById("sds-profit");
  profEl.textContent = hasProfit
    ? (profit >= 0 ? "+" : "") + fmt(profit)
    : "N/A - cost unknown";
  profEl.style.color = hasProfit
    ? profit >= 0
      ? "var(--primary)"
      : "var(--error)"
    : "var(--on-surface-variant)";
  document.getElementById("sds-date").textContent = dateStr;

  const pm = (sale.paymentMethod || "cash").toUpperCase();
  const pmBadge = document.getElementById("sds-payment-badge");
  pmBadge.textContent = pm;
  pmBadge.className =
    "sds-item-badge sds-pm-" + (sale.paymentMethod || "cash").toLowerCase();

  // Pre-fill edit form
  document.getElementById("sds-edit-qty").value = qty;
  document.getElementById("sds-edit-price").value = money(price);
  const pmSel = document.getElementById("sds-edit-payment");
  const parts = salePayments(sale);
  pmSel.querySelector('[value="split"]')?.remove();
  if (parts.length > 1) {
    const kept = parts.map((part) => (PAYMENT_METHODS[part.method] || part.method) + " " + fmt(part.amount)).join(" + ");
    pmSel.add(new Option(kept, "split"), 0);
  }
  pmSel.value = parts.length > 1 ? "split" : parts[0].method;
  document.getElementById("sds-edit-difference").innerHTML = Object.entries(PAYMENT_METHODS)
    .map(([value, text]) => `<option value="${value}">${text}</option>`)
    .join("");
  document.getElementById("sds-edit-reason").value = "";
  resetPaymentBoxes("sds-edit-customer", "sds-edit-details");
  await updateSaleEditPayment();

  const canMutate = canMutateSale(sale);
  const canEdit = _canEditSale(currentUser, canMutate);
  const editButton = document.getElementById("sds-edit-btn");
  const deleteButton = document.getElementById("sds-delete-btn");
  const addButton = document.getElementById("sds-add-btn");
  if (editButton) editButton.hidden = !canEdit || !!sale.refundOf;
  if (deleteButton) {
    deleteButton.hidden = !can("voidSale") || (!canMutate && !!sale.refundOf);
    deleteButton.innerHTML = canMutate
      ? '<i class="fa-solid fa-trash"></i> Void'
      : '<i class="fa-solid fa-rotate-left"></i> Refund';
    // An older sale can only be returned, so one button is enough.
    if (!canMutate) deleteButton.hidden = true;
  }
  document.getElementById("sds-return-btn").hidden = !can("voidSale") || !!sale.refundOf;
  if (addButton) {
    addButton.style.display = linkedItem || sale.refundOf ? "none" : "flex";
    addButton.disabled = false;
  }

  // Reset to view mode
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-view").style.display = "block";
  document.getElementById("sds-actions").style.display = "flex";

  document.getElementById("sale-detail-sheet").classList.add("open");
}
window.openSaleDetail = openSaleDetail;

export function closeSaleDetailSheet() {
  const sheet = document.getElementById("sale-detail-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeSaleDetailSheet = closeSaleDetailSheet;

/** Managers edit sales of the open day; only a super user may change older ones. */
export function _canEditSale(user, canMutateOpenSale) {
  return Boolean(canMutateOpenSale || user?.role === "super");
}

/** A past day's stored totals, worked out again after one of its sales changed. */
export function _refreshDayTotals(businessDay, allSales) {
  const businessDate = businessDay.businessDate || businessDay.business_date;
  const sales = allSales.filter((sale) => _historySaleDate(sale) === businessDate);
  const totals = _businessDaySalesTotals(sales);
  return {
    ...businessDay,
    salesCount: countSales(sales),
    revenue: totals.revenue,
    profit: totals.profit,
    itemsSold: totals.itemsSold,
    unknownRevenueCount: totals.unknownRevenue,
    unknownProfitCount: totals.unknownProfit,
    updatedAt: new Date().toISOString(),
  };
}

async function toggleSaleEditForm() {
  const saleId = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(saleId) || saleId <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const form = document.getElementById("sds-edit-form");
  const view = document.getElementById("sds-view");
  const acts = document.getElementById("sds-actions");
  const showing = form.style.display !== "none";
  if (!showing) {
    try {
      const sale = await dbGet("sales", saleId);
      if (!sale) {
        toast("Sale not found", "err");
        return;
      }
      if (!_canEditSale(currentUser, canMutateSale(sale))) {
        toast(
          "Only the super user can edit sales from earlier days",
          "err",
        );
        return;
      }
    } catch (error) {
      console.error("[toggleSaleEditForm]", error);
      toast(
        "Sale edit permission could not be checked: " +
          (error.message || "Unknown error"),
        "err",
      );
      return;
    }
  }
  form.style.display = showing ? "none" : "block";
  view.style.display = "block";
  // Hide action buttons while editing to reduce clutter
  if (!showing) acts.style.display = "none";
  else acts.style.display = "flex";
}
window.toggleSaleEditForm = toggleSaleEditForm;

function discardSaleEdit() {
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-actions").style.display = "flex";
}
window.discardSaleEdit = discardSaleEdit;
function adjEditedSaleQty(delta) {
  const input = document.getElementById("sds-edit-qty");
  if (!input) return;
  const current = parseInt(input.value, 10) || 1;
  input.value = String(Math.max(1, Math.min(999999, current + delta)));
  updateSaleEditPayment();
}
window.adjEditedSaleQty = adjEditedSaleQty;

const saveSaleEdit = once(async function () {
  try {
    const id = Number(document.getElementById("sds-id")?.value);
    const sale = await dbGet("sales", id);
    if (!sale) return toast("Sale not found", "err");
    const reason = document.getElementById("sds-edit-reason").value.trim();
    if (sale.refundOf) return toast("Void the refund and record it again instead", "err");
    const openSale = canMutateSale(sale);
    if (!_canEditSale(currentUser, openSale))
      return toast("Only the super user can edit sales from earlier days", "err");
    const qty = Number(document.getElementById("sds-edit-qty").value);
    const price = money(Number(document.getElementById("sds-edit-price").value));
    const method = document.getElementById("sds-edit-payment").value || "cash";
    if (!Number.isInteger(qty) || qty < 1 || qty > 999999)
      return toast("Quantity must be a whole number from 1 to 999,999", "err");
    if (!(price > 0)) return toast("Price must be greater than zero", "err");
    if (!reason) {
      document.getElementById("sds-edit-reason").focus();
      return toast("Say why the sale is changed", "err");
    }
    const amounts = editedAmounts(sale, { qty, price });
    const conflict = refundConflict(sale, { qty, revenue: amounts.revenue }, await dbAll("sales"));
    if (conflict) return toast(conflict, "err");
    const payments = editedPayments(sale, amounts.revenue, method, document.getElementById("sds-edit-difference").value);
    const item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    const approved = await approveEdit(sale, { qty, price, item });
    if (!approved) return;
    const details = readPaymentDetails("sds-edit-details");
    const customer = await readCustomer("sds-edit-customer", payments.map((part) => part.method));
    const used = Object.fromEntries(
      salePayments(sale)
        .filter(() => !customer || !sale.customerId || sale.customerId === customer.customerId)
        .map((part) => [part.method, part.amount]),
    );
    await checkPayments(payments, customer, used);
    if (!(await mpesaCodeIsNew(details.mpesaCode, sale.receiptId || sale.fbId))) return;
    await editSaleRecord(id, {
      qty,
      price,
      payments,
      customer,
      details,
      reason,
      approvedBy: approved.by,
      refreshDay: openSale ? null : _refreshDayTotals,
    });
    closeSaleDetailSheet();
    toast("Sale updated", "ok");
    await refreshSalesAfterSave(!openSale);
  } catch (error) {
    console.error("[saveSaleEdit]", error);
    toast("Sale was not updated: " + error.message, "err");
  }
});
/** Ask how a changed total was paid when a split payment is kept. */
async function updateSaleEditPayment() {
  const sale = await dbGet("sales", Number(document.getElementById("sds-id").value));
  if (!sale) return;
  const method = document.getElementById("sds-edit-payment").value;
  const difference = document.getElementById("sds-edit-difference").value;
  const qty = Number(document.getElementById("sds-edit-qty").value) || 1;
  const price = Number(document.getElementById("sds-edit-price").value) || 0;
  const total = editedAmounts(sale, { qty, price }).revenue;
  const change = method === "split" ? money(total - saleRevenue(sale)) : 0;
  document.getElementById("sds-edit-difference-box").hidden = !change;
  document.getElementById("sds-edit-difference-label").textContent =
    change > 0 ? fmt(change) + " more was paid by" : "Give back " + fmt(-change) + " by";
  const payments = editedPayments(sale, total, method, difference);
  showPaymentDetails("sds-edit-details", payments, { change: false, preset: sale });
  await showCustomerFields("sds-edit-customer", payments.map((part) => part.method), sale.customerId || "");
}
window.updateSaleEditPayment = updateSaleEditPayment;
window.saveSaleEdit = saveSaleEdit;

async function deleteSaleFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  await voidSale(id);
}
window.deleteSaleFromDetail = deleteSaleFromDetail;

async function saleAddToInventoryFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const button = document.getElementById("sds-add-btn");
  if (button) button.disabled = true;
  try {
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    if (sale.itemId != null && (await dbGet("items", sale.itemId))) {
      toast("This sale is already linked to inventory", "");
      return;
    }
    const buy = _saleBuyPrice(sale);
    const matchType = types.find(
      (type) => type.name === sale.itemType && isCategoryActive(type),
    );
    const useType = matchType
      ? sale.itemType
      : types.find(
          (type) => type.name === "General" && isCategoryActive(type),
        )
        ? "General"
        : "";

    closeSaleDetailSheet();
    showPage("add");
    await new Promise((resolve) => setTimeout(resolve, 100));
    setAddFormType(useType, { skipTypeChange: false });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const el = (fieldId) => document.getElementById(fieldId);
    if (el("f-code")) el("f-code").value = sale.itemCode || "";
    if (el("f-name")) el("f-name").value = sale.itemName || "";
    if (el("f-qty")) el("f-qty").value = _saleQuantity(sale);
    if (el("f-buy")) el("f-buy").value = buy == null ? "" : buy;
    if (el("f-sell")) el("f-sell").value = _saleUnitPrice(sale) || "";
    updateProfitPreview();
    setItemMode(false);
    toast("Pre-filled from sale — save to link across system", "");
  } catch (error) {
    console.error("[saleAddToInventoryFromDetail]", error);
    try {
      showPage("history");
      await openSaleDetail(id);
    } catch (restoreError) {
      console.error("[saleAddToInventoryFromDetail] could not restore detail", restoreError);
    }
    toast(
      "Could not open the inventory form. Sale details are preserved; retry the action.",
      "err",
    );
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}
window.saleAddToInventoryFromDetail = saleAddToInventoryFromDetail;
