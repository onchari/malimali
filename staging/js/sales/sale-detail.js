// Sale detail sheet, editing and deletion.

import { can } from "../auth/access.js";
import { salePayments } from "../customers/accounts.js";
import {
  approvePrice,
  checkPayments,
  readCustomer,
  showCustomerFields,
} from "./payment-fields.js";
import { once } from "../ui/once.js";
import { fmt, fmtN, money } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { showPage } from "../ui/navigation.js";
import { types } from "../inventory/catalog-state.js";
import { isCategoryActive } from "../inventory/category-tree.js";
import { setAddFormType } from "../inventory/category-picker.js";
import { setItemMode, updateProfitPreview } from "../inventory/item-form.js";
import {
  _saleBuyPrice,
  _saleQuantity,
  _saleUnitPrice,
  _saleProfit,
} from "./sale-values.js";
import { editSaleRecord, refundableQty } from "./transactions.js";
import { canMutateSale, voidSale } from "./void-sale.js";
import { refreshSalesAfterSave } from "./sell-page.js";
import { _historySaleDate } from "./history-range.js";
import { _businessDaySalesTotals } from "../day/day-totals.js";
import { currentUser } from "../auth/session.js";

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
  document.getElementById("sds-customer").textContent = sale.customerName
    ? "Customer: " + sale.customerName
    : "";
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

  document.getElementById("sds-name").textContent = (sale.refundOf ? "Refund: " : "") + (sale.itemName || "—");
  document.getElementById("sds-code").textContent = sale.itemCode || "";
  document.getElementById("sds-qty").textContent = fmtN(qty);
  document.getElementById("sds-price").textContent = fmt(price);
  document.getElementById("sds-revenue").textContent = fmt(qty * price);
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
  document.getElementById("sds-edit-price").value = price;
  const pmSel = document.getElementById("sds-edit-payment");
  if (pmSel) pmSel.value = sale.paymentMethod === "split" ? "cash" : sale.paymentMethod || "cash";
  showCustomerFields("sds-edit-customer", [pmSel?.value || "cash"]).then(() => {
    const picker = document.querySelector("#sds-edit-customer select");
    if (picker && sale.customerId) picker.value = sale.customerId;
  });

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
  }
  if (addButton) {
    addButton.style.display = "flex";
    addButton.disabled = false;
    addButton.title = linkedItem
      ? "This sale is already linked to inventory"
      : "Add this sale to inventory";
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
    salesCount: sales.length,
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
}
window.adjEditedSaleQty = adjEditedSaleQty;

const saveSaleEdit = once(async function () {
  try {
    const id = Number(document.getElementById("sds-id")?.value);
    const sale = await dbGet("sales", id);
    if (!sale) return toast("Sale not found", "err");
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
    const refunded = _saleQuantity(sale) - refundableQty(sale, await dbAll("sales"));
    if (qty < refunded) return toast(refunded + " of these were already refunded", "err");
    const item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    if (
      !approvePrice({
        name: sale.itemName || "This item",
        qty,
        price,
        buyPrice: _saleBuyPrice(sale) ?? item?.buyPrice,
        minPrice: item?.sellPriceMin,
      })
    )
      return;
    const customer = await readCustomer("sds-edit-customer", [method]);
    const used = Object.fromEntries(
      salePayments(sale)
        .filter((part) => !customer || !sale.customerId || sale.customerId === customer.customerId)
        .map((part) => [part.method, part.amount]),
    );
    await checkPayments([{ method, amount: money(qty * price) }], customer, used);
    await editSaleRecord(id, {
      qty,
      price,
      paymentMethod: method,
      customer,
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
window.updateSaleEditPayment = () =>
  showCustomerFields("sds-edit-customer", [document.getElementById("sds-edit-payment").value]);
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
