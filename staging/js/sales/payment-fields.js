// Payment method, customer and price checks shared by the sell form and cart.

import { escapeHtml, fmt, money } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { loadCustomers, saveCustomer } from "../customers/accounts.js";
import { can } from "../auth/access.js";

export const PAYMENT_METHODS = Object.freeze({
  cash: "Cash",
  mpesa: "M-Pesa",
  till: "Till",
  credit: "Credit (pay later)",
  customer_deposit: "Customer deposit",
  voucher: "Gift card / voucher",
});

export const needsCustomer = (method) => method === "credit" || method === "customer_deposit";

/** Show the customer choice when the payment needs to know who is buying. */
export async function showCustomerFields(boxId, methods) {
  const box = document.getElementById(boxId);
  if (!box) return;
  const needed = methods.some(needsCustomer);
  box.hidden = !needed;
  if (!needed) return;
  const chosen = box.querySelector("select")?.value || "";
  const customers = await loadCustomers();
  const withDeposit = methods.includes("customer_deposit");
  box.innerHTML =
    '<label class="add-field"><span class="add-label">Customer <span class="add-required">*</span></span>' +
    '<select class="add-select" data-customer>' +
    '<option value="">Choose customer...</option><option value="new">+ New customer</option>' +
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
  const select = box.querySelector("select");
  if ([...select.options].some((option) => option.value === chosen)) select.value = chosen;
  const toggle = () => {
    box.querySelector("[data-new-customer]").hidden = select.value !== "new";
  };
  select.onchange = toggle;
  toggle();
}

/** The chosen customer, null when none is needed. Throws a readable message. */
export async function readCustomer(boxId, methods) {
  if (!methods.some(needsCustomer)) return null;
  const box = document.getElementById(boxId);
  const value = box?.querySelector("select")?.value || "";
  if (!value) throw new Error("Choose the customer who is buying");
  if (value === "new")
    return saveCustomer({
      name: box.querySelector("[data-name]").value,
      phone: box.querySelector("[data-phone]").value,
    });
  return (await loadCustomers()).find((customer) => customer.customerId === value);
}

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

/** Ask before selling under the minimum price or at a loss. */
export function approvePrice({ name, qty, price, buyPrice, minPrice }) {
  const buy = Number(buyPrice);
  if (buy > 0 && price < buy) {
    if (!can("sellBelowCost")) {
      toast("Selling below the buy price needs a manager", "err");
      return false;
    }
    return confirm(
      name + " cost " + fmt(buy) + " each. Selling at " + fmt(price) + " loses " +
        fmt(money((buy - price) * qty)) + ". Sell anyway?",
    );
  }
  if (Number(minPrice) > 0 && price < Number(minPrice))
    return confirm(fmt(price) + " is below the minimum price of " + fmt(minPrice) + ". Sell anyway?");
  return true;
}
