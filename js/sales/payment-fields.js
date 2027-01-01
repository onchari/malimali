// Payment method, customer and price checks shared by the sell form and cart.

import { askYesNo } from "../ui/ask.js";
import { escapeHtml, fmt, money, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { receiptNumber } from "./sale-values.js";
import { loadCustomers, saveCustomer } from "../customers/accounts.js";

export const PAYMENT_METHODS = Object.freeze({
  cash: "Cash",
  mpesa: "M-Pesa",
  till: "Till",
  credit: "Credit (pay later)",
  customer_deposit: "Customer deposit",
  voucher: "Gift card / voucher",
});

export const needsCustomer = (method) => method === "credit" || method === "customer_deposit";

/**
 * The customer choice. Needed for credit and deposits; for any other payment it
 * stays folded away. What was typed is kept until the kind of payment changes.
 */
export async function showCustomerFields(boxId, methods, preset = "") {
  const box = document.getElementById(boxId);
  if (!box) return;
  const needed = methods.some(needsCustomer);
  const withDeposit = methods.includes("customer_deposit");
  const key = needed + "|" + withDeposit + "|" + preset;
  if (box.dataset.shown === key) return;
  const chosen = box.querySelector("select")?.value || preset;
  const typed = (name) => box.querySelector(`[${name}]`)?.value || "";
  const [name, phone] = [typed("data-name"), typed("data-phone")];
  box.dataset.shown = key;
  const customers = await loadCustomers();
  const fields =
    `<label class="add-field"><span class="add-label">Customer ${needed ? '<span class="add-required">*</span>' : ""}</span>` +
    '<select class="add-select" data-customer>' +
    `<option value="">${needed ? "Choose customer..." : "Walk-in customer"}</option><option value="new">+ New customer</option>` +
    customers
      .map(
        (customer) =>
          `<option value="${escapeHtml(customer.customerId)}">${escapeHtml(customer.name)}` +
          (customer.phone ? " (" + escapeHtml(customer.phone) + ")" : "") +
          (withDeposit ? " - deposit " + fmt(customer.deposit) : customer.owes > 0 ? " - owes " + fmt(customer.owes) : "") +
          "</option>",
      )
      .join("") +
    "</select></label>" +
    '<div data-new-customer hidden><input class="add-input" data-name placeholder="Customer name *" aria-label="Customer name" maxlength="80" />' +
    '<input class="add-input" data-phone placeholder="Phone (optional)" aria-label="Customer phone" type="tel" maxlength="20" /></div>';
  box.hidden = false;
  box.innerHTML = needed ? fields : `<details class="optional-fields"${chosen ? " open" : ""}><summary>Add a customer (optional)</summary>${fields}</details>`;
  const select = box.querySelector("select");
  if ([...select.options].some((option) => option.value === chosen)) select.value = chosen;
  box.querySelector("[data-name]").value = name;
  box.querySelector("[data-phone]").value = phone;
  const toggle = () => {
    box.querySelector("[data-new-customer]").hidden = select.value !== "new";
  };
  select.onchange = toggle;
  toggle();
}

/** Forget what was chosen, after a sale is saved or a form is opened again. */
export function resetPaymentBoxes(...ids) {
  for (const id of ids) {
    const box = document.getElementById(id);
    if (!box) continue;
    delete box.dataset.shown;
    box.innerHTML = "";
  }
}

/** The chosen customer, or null for a walk-in. Throws a readable message. */
export async function readCustomer(boxId, methods) {
  const box = document.getElementById(boxId);
  const value = box?.querySelector("select")?.value || "";
  if (!value) {
    if (methods.some(needsCustomer)) throw new Error("Choose the customer who is buying");
    return null;
  }
  if (value === "new")
    return saveCustomer({
      name: box.querySelector("[data-name]").value,
      phone: box.querySelector("[data-phone]").value,
    });
  return (await loadCustomers()).find((customer) => customer.customerId === value) || null;
}

const paidIn = (payments, ...methods) =>
  money(payments.reduce((sum, part) => sum + (methods.includes(part.method) && !part.exchange ? part.amount : 0), 0));

/** Notes a customer might hand over: the next round amounts above what is due. */
export const cashNotes = (due) =>
  [...new Set([50, 100, 200, 500, 1000].map((note) => Math.ceil(due / note) * note))].filter((amount) => amount > due).sort((a, b) => a - b).slice(0, 4);

/** Cash received, M-Pesa code and the day credit is due: each only when it fits. All optional. */
export function showPaymentDetails(boxId, payments, { change = true, preset = {} } = {}) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const cash = change ? paidIn(payments, "cash") : 0;
  const code = paidIn(payments, "mpesa", "till") > 0;
  const credit = paidIn(payments, "credit") > 0;
  const kept = (name, fallback) => box.querySelector(`[data-pay="${name}"]`)?.value ?? fallback ?? "";
  const values = { cash: kept("cash"), code: kept("code", preset.mpesaCode), due: kept("due", preset.dueDate) };
  const key = [cash, code, credit].join("|");
  if (box.dataset.shown === key) return;
  box.dataset.shown = key;
  box.dataset.cash = cash;
  box.dataset.due = preset.dueDate || "";
  box.hidden = !(cash > 0 || code || credit);
  box.innerHTML =
    (cash > 0
      ? `<label class="add-field"><span class="add-label">Cash received <span class="add-hint">(optional)</span></span><input class="add-input" data-pay="cash" type="number" min="0" step="0.01" inputmode="decimal" placeholder="${cash}" data-input="showChange('${boxId}')" /></label>
        <div class="cash-notes"><button type="button" class="btn" data-click="setCash('${boxId}', ${cash})">Exact</button>${cashNotes(cash).map((amount) => `<button type="button" class="btn" data-click="setCash('${boxId}', ${amount})">${amount.toLocaleString("en-KE")}</button>`).join("")}</div>
        <p class="cash-change" data-change role="status"></p>`
      : "") +
    (code ? '<label class="add-field"><span class="add-label">M-Pesa code <span class="add-hint">(optional)</span></span><input class="add-input add-mono" data-pay="code" maxlength="20" autocomplete="off" autocapitalize="characters" placeholder="For example TLQ4X7Y8ZA" /></label>' : "") +
    (credit ? '<label class="add-field"><span class="add-label">Pay by <span class="add-hint">(optional)</span></span><input class="add-input" data-pay="due" type="date" /></label>' : "");
  for (const [name, value] of Object.entries(values)) {
    const input = box.querySelector(`[data-pay="${name}"]`);
    if (input) input.value = value;
  }
  showChange(boxId);
}

function showChange(boxId) {
  const box = document.getElementById(boxId);
  const line = box.querySelector("[data-change]");
  if (!line) return;
  const received = Number(box.querySelector('[data-pay="cash"]').value || 0);
  const change = money(received - Number(box.dataset.cash));
  line.textContent = !received ? "" : change < 0 ? fmt(-change) + " is still missing" : "Change to give: " + fmt(change);
  line.classList.toggle("is-short", received > 0 && change < 0);
}

/** { cashReceived, mpesaCode, dueDate } as typed. Throws when something is wrong. */
export function readPaymentDetails(boxId) {
  const box = document.getElementById(boxId);
  const text = (name) => box?.querySelector(`[data-pay="${name}"]`)?.value.trim() || "";
  const details = {};
  if (text("cash")) {
    const received = money(text("cash"));
    if (!(received >= Number(box.dataset.cash))) throw new Error("The cash received is less than " + fmt(Number(box.dataset.cash)));
    details.cashReceived = received;
  }
  if (text("code")) {
    details.mpesaCode = text("code").toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9]{6,20}$/.test(details.mpesaCode)) throw new Error("The M-Pesa code has only letters and numbers, at least 6");
  }
  if (text("due")) {
    details.dueDate = text("due");
    // An agreed date may have passed when an old sale is corrected.
    if (details.dueDate !== box.dataset.due && details.dueDate < todayDateStr()) throw new Error("The day to pay by has already passed");
  }
  return details;
}

/** An M-Pesa message can pay for one sale only, so ask when its code was used before. */
export async function mpesaCodeIsNew(code, ownReceipt = "", details = null) {
  if (!code) return true;
  const key = String(code).replace(/\s+/g, "").toUpperCase();
  const used = (await dbAll("sales")).find(
    (sale) =>
      String(sale.mpesaCode || "").replace(/\s+/g, "").toUpperCase() === key &&
      (!ownReceipt || (sale.receiptId || sale.fbId) !== ownReceipt),
  );
  if (!used) return true;
  const confirmed = await askYesNo(`M-Pesa code ${code} was already used for ${used.itemName || "a sale"} on ${used.businessDate || ""}, receipt ${receiptNumber(used)}. Use it again?`);
  if (confirmed && details) details.allowDuplicateMpesaCode = true;
  return confirmed;
}

Object.assign(window, {
  showChange,
  setCash(boxId, amount) {
    document.querySelector(`#${boxId} [data-pay="cash"]`).value = amount;
    showChange(boxId);
  },
});

/** Stop payments from a deposit or voucher that does not have enough money. */
export async function checkPayments(payments, customer, alreadyUsed = {}) {
  for (const { method, amount } of payments) {
    if (!PAYMENT_METHODS[method]) throw new Error("Choose a payment method");
    if (method === "customer_deposit") {
      const known = (await loadCustomers()).find((entry) => entry.customerId === customer?.customerId);
      const available = money((known?.deposit || 0) + (alreadyUsed.customer_deposit || 0));
      if (amount > available)
        throw new Error((customer?.name || "This customer") + " has only " + fmt(available) + " on deposit");
    }
    if (method === "voucher") {
      const vouchers = Number((await window.getBusinessLedgerSnapshot()).vouchers || 0);
      const available = money(vouchers + (alreadyUsed.voucher || 0));
      if (amount > available) throw new Error("Only " + fmt(available) + " of sold vouchers is left to use");
    }
  }
}
