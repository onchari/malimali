// Returns: one piece, chosen lines or a whole receipt, given back as money, off
// a debt, to a deposit or voucher, or used at once for other products.

import { escapeHtml, fmt, money, todayDateStr } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { tableDate } from "../ui/data-table.js";
import { requirePermission } from "../auth/access.js";
import { requireCurrentOpenDay } from "../day/business-day.js";
import { loadCustomers } from "../customers/accounts.js";
import { salePayments } from "../customers/balances.js";
import { PAYMENT_METHODS } from "./payment-fields.js";
import { refundPlan } from "./sale-amounts.js";
import { _saleUnitPrice, receiptNumber } from "./sale-values.js";
import { refundSalesRecord, refundableQty } from "./transactions.js";
import { enoughMoney } from "../finance/ask-money.js";
import { closeSaleDetailSheet } from "./sale-detail.js";
import { startExchange } from "./cart.js";
import { refreshSalesAfterSave } from "./sell-page.js";
import { showModule } from "../records/pages.js";

let returning = []; // the sales on the receipt that is open

/** The way they paid, or the largest part of it. */
function originalMethod(sales) {
  const paid = new Map();
  for (const sale of sales)
    for (const part of salePayments(sale)) if (!part.exchange) paid.set(part.method, (paid.get(part.method) || 0) + part.amount);
  return [...paid].sort((a, b) => b[1] - a[1])[0]?.[0] || "cash";
}

/** `all` starts with everything on the receipt chosen, not only this line. */
export async function openRefund(saleId, { all = false } = {}) {
  if (!requirePermission("voidSale")) return;
  const allSales = await dbAll("sales");
  const sale = allSales.find((entry) => entry.id === Number(saleId));
  if (!sale || sale.refundOf) return toast("This cannot be refunded", "err");
  returning = allSales.filter((entry) => !entry.refundOf && (entry.id === sale.id || (sale.receiptId && entry.receiptId === sale.receiptId)));
  const left = new Map(returning.map((entry) => [entry.id, refundableQty(entry, allSales)]));
  if (![...left.values()].some((qty) => qty > 0)) return toast("Everything in this sale was already refunded", "err");
  if (!all && left.get(sale.id) < 1) return toast("All of this was already refunded", "err");
  returning.sort((a, b) => (b.id === sale.id) - (a.id === sale.id));
  const method = originalMethod(returning);
  const options = ["cash", "mpesa", "till", "voucher"].map((value) => [value, PAYMENT_METHODS[value]]);
  if (sale.customerId) options.push(["customer_deposit", "Keep it as their deposit"], ["credit", "Take it off what they owe"]);
  const chosen = options.some(([value]) => value === method) ? method : "cash";
  const sheet = document.getElementById("refund-sheet");
  sheet.dataset.sale = sale.id;
  document.getElementById("refund-body").innerHTML = `
    <p id="refund-item">Receipt ${escapeHtml(receiptNumber(sale))}, ${escapeHtml(tableDate(sale.businessDate || sale.date))}${sale.customerName ? ", " + escapeHtml(sale.customerName) : ""}</p>
    <ul class="return-lines">${returning
      .map((entry, index) => {
        const most = left.get(entry.id);
        const start = all || entry.id === sale.id ? most : 0;
        return `<li><span><strong>${escapeHtml(entry.itemName || "Item")}${entry.itemSize ? " · " + escapeHtml(entry.itemSize) : ""}</strong><small>${fmt(_saleUnitPrice(entry))} each, ${most ? "up to " + most : "already returned"}</small></span>
        <input id="${index ? "refund-qty-" + entry.id : "refund-qty"}" data-return="${entry.id}" type="number" min="0" max="${most}" step="1" inputmode="numeric" value="${start}" ${most ? "" : "disabled"} data-input="showRefundAmount()" aria-label="How many ${escapeHtml(entry.itemName || "items")} came back" /></li>`;
      })
      .join("")}</ul>
    ${returning.length > 1 ? '<button type="button" class="btn" data-click="returnEverything()">Return everything</button>' : ""}
    <label class="add-field"><span class="add-label">Give the money back by</span>
      <select id="refund-method" class="add-select" data-change="showRefundAmount()">${options.map(([value, text]) => `<option value="${value}"${value === chosen ? " selected" : ""}>${escapeHtml(text)}</option>`).join("")}</select></label>
    <p id="refund-amount" class="settings-hint" role="status"></p>
    <label class="app-check"><input id="refund-stock" type="checkbox" checked /> The goods can be sold again</label>
    <label class="add-field"><span class="add-label">Reason <span class="add-required">*</span></span>
      <input id="refund-reason" class="add-input" maxlength="120" placeholder="Why did it come back?" /></label>
    <button type="button" class="quick-sell-submit app-wide" data-click="confirmRefund()">Return</button>
    <button type="button" class="btn app-wide" data-click="exchangeReturn()"><i class="fa-solid fa-right-left" aria-hidden="true"></i> Exchange for something else</button>`;
  await showRefundAmount();
  sheet.classList.add("open");
}

const chosenLines = () =>
  [...document.querySelectorAll("#refund-body [data-return]")]
    .map((input) => ({ saleId: Number(input.dataset.return), qty: Number(input.value || 0) }))
    .filter((line) => line.qty !== 0);

/** What the chosen lines come to, from the records as they are now. */
async function planReturn(method) {
  const allSales = await dbAll("sales");
  const lines = chosenLines().map(({ saleId, qty }) => ({ sale: allSales.find((sale) => sale.id === saleId), qty }));
  for (const { sale, qty } of lines) {
    const most = sale ? refundableQty(sale, allSales) : 0;
    if (!Number.isInteger(qty) || qty < 1 || qty > most) throw new Error("Return between 0 and " + most + " of " + (sale?.itemName || "this item"));
  }
  if (!lines.length) throw new Error("Choose what came back");
  const { customerId } = lines[0].sale;
  const owes = customerId ? (await loadCustomers()).find((customer) => customer.customerId === customerId)?.owes || 0 : 0;
  return refundPlan(lines, allSales, { method, owes });
}

async function showRefundAmount() {
  const box = document.getElementById("refund-amount");
  const method = document.getElementById("refund-method").value;
  try {
    const { amount, offDebt } = await planReturn(method);
    const name = returning[0].customerName || "The customer";
    box.textContent =
      method === "credit" || !offDebt
        ? "Refund: " + fmt(amount)
        : amount > offDebt
          ? `${name} has not paid all of this sale. ${fmt(offDebt)} comes off their debt, and you give back ${fmt(amount - offDebt)}.`
          : `${name} has not paid for this sale. ${fmt(offDebt)} comes off their debt. Do not give money back.`;
  } catch (error) {
    box.textContent = error.message;
  }
}

function reasonGiven() {
  const input = document.getElementById("refund-reason");
  const reason = input.value.trim();
  if (reason) return reason;
  input.focus();
  toast("Say why it came back", "err");
  return "";
}

const confirmRefund = once(async function () {
  if (!requirePermission("voidSale")) return;
  try {
    const reason = reasonGiven();
    if (!reason || !(await requireCurrentOpenDay())) return;
    const method = document.getElementById("refund-method").value;
    const plan = await planReturn(method);
    const giveBack = money(plan.amount - plan.offDebt);
    const funding = ["cash", "mpesa", "till"].includes(method) && giveBack > 0
      ? await enoughMoney(method, giveBack)
      : null;
    if (["cash", "mpesa", "till"].includes(method) && giveBack > 0 && !funding)
      throw new Error("Refund was not saved. Check the accounts, or choose another way to give the money back");
    const { amount, offDebt } = await refundSalesRecord(chosenLines(), {
      method,
      reason,
      returnToStock: document.getElementById("refund-stock").checked,
      poolAllocations: funding?.allocations,
    });
    closeRefund();
    closeSaleDetailSheet();
    const paid = money(amount - offDebt);
    toast((paid ? "Refunded " + fmt(paid) + " on " + todayDateStr() : "") + (offDebt ? (paid ? ", and " : "") + fmt(offDebt) + " taken off what they owe" : ""), "ok");
    await refreshSalesAfterSave();
    await showModule();
  } catch (error) {
    console.error("[confirmRefund]", error);
    toast("Refund was not saved: " + error.message, "err");
  }
});

const exchangeReturn = once(async function () {
  if (!requirePermission("voidSale")) return;
  try {
    const reason = reasonGiven();
    if (!reason) return;
    const plan = await planReturn("cash");
    const amount = money(plan.amount - plan.offDebt);
    if (!amount) return toast("Nothing was paid for this yet, so return it and make a new sale", "err");
    const sale = await dbGet("sales", chosenLines()[0].saleId);
    const started = await startExchange({
      lines: chosenLines(),
      amount,
      reason,
      returnToStock: document.getElementById("refund-stock").checked,
      what: plan.lines.map((line) => (line.sale.itemName || "Item") + " x " + line.qty).join(", "),
      customerId: sale.customerId || "",
    });
    if (!started) return;
    closeRefund();
    closeSaleDetailSheet();
  } catch (error) {
    toast(error.message, "err");
  }
});

const closeRefund = () => document.getElementById("refund-sheet").classList.remove("open");

Object.assign(window, {
  openRefund,
  closeRefund,
  showRefundAmount,
  confirmRefund,
  exchangeReturn,
  returnEverything() {
    for (const input of document.querySelectorAll("#refund-body [data-return]:not(:disabled)")) input.value = input.max;
    return showRefundAmount();
  },
});
