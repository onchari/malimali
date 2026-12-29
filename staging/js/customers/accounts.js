// Customers and what each one owes the shop or has left as a deposit.

import { money, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { commit } from "../db/commit.js";
import { _syncUuid } from "../db/sync-clock.js";
import { currentUser } from "../auth/session.js";

/** What a sale put on each payment method. */
export function salePayments(sale) {
  if (Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length)
    return sale.paymentBreakdown.map((part) => ({ method: part.method, amount: Number(part.amount) || 0 }));
  return [{ method: sale.paymentMethod || "cash", amount: Number(sale.revenue) || 0 }];
}

/** One customer's activity, oldest first, with what they owe and their deposit. */
export function customerStatement(customer, sales, txns) {
  const rows = [];
  for (const sale of sales) {
    if (sale.customerId !== customer.customerId) continue;
    for (const part of salePayments(sale)) {
      const what = (sale.refundOf ? "Refund: " : "") + (sale.itemName || "Item") + " x " + Math.abs(sale.qty);
      if (part.method === "credit") rows.push({ date: sale.date, what, owes: part.amount, deposit: 0 });
      if (part.method === "customer_deposit")
        rows.push({ date: sale.date, what, owes: 0, deposit: -part.amount });
    }
  }
  for (const txn of txns) {
    if (txn.customerId !== customer.customerId) continue;
    const amount = Number(txn.amount ?? txn.totalValue) || 0;
    const date = txn.createdAt || txn.date;
    const note = txn.note ? " - " + txn.note : "";
    if (txn.type === "payment") rows.push({ date, what: "Paid" + note, owes: -amount, deposit: 0 });
    if (txn.type === "deposit") rows.push({ date, what: "Deposit" + note, owes: 0, deposit: amount });
    if (txn.type === "deposit_refund")
      rows.push({ date, what: "Deposit returned" + note, owes: 0, deposit: -amount });
    if (txn.type === "write_off") rows.push({ date, what: "Debt written off" + note, owes: -amount, deposit: 0 });
    // Records from the older customer screen.
    const value = Number(txn.totalValue) || 0;
    if (txn.type === "item") rows.push({ date, what: txn.itemName || "Item", owes: value, deposit: 0 });
    if (txn.type === "return") rows.push({ date, what: "Return", owes: -value, deposit: 0 });
  }
  rows.sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const sum = (field) => money(rows.reduce((total, row) => total + row[field], 0));
  const ledgerOwes = sum("owes");
  // Money paid above what they owe is theirs: it counts as a deposit, and a
  // deposit spent above what is left counts as debt.
  let owes = ledgerOwes;
  let deposit = sum("deposit");
  if (owes < 0) [owes, deposit] = [0, money(deposit - owes)];
  if (deposit < 0) [owes, deposit] = [money(owes - deposit), 0];
  return { rows, owes, deposit, ledgerOwes };
}

export async function loadCustomers() {
  const [customers, sales, txns] = await Promise.all([
    dbAll("customers"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  return customers
    .map((customer) => ({ ...customer, ...customerStatement(customer, sales, txns) }))
    .sort((a, b) => b.owes - a.owes || String(a.name).localeCompare(String(b.name)));
}

/** Find a customer by phone or name, or add them. */
export async function saveCustomer({ name, phone }) {
  const cleanName = String(name || "").trim().replace(/\s+/g, " ");
  const cleanPhone = String(phone || "").replace(/[^\d+]/g, "");
  if (!cleanName) throw new Error("Enter the customer's name");
  return commit(["customers"], async (t) => {
    const customers = await t.all("customers");
    const sameName = (customer) => String(customer.name).toLowerCase() === cleanName.toLowerCase();
    const samePhone = cleanPhone && customers.find((customer) => customer.phone === cleanPhone);
    if (samePhone && !sameName(samePhone))
      throw new Error(cleanPhone + " is " + samePhone.name + "'s number. Choose them from the list, or check the number");
    if (samePhone) return samePhone;
    const known = customers.find((customer) => sameName(customer) && (!cleanPhone || !customer.phone));
    if (known && !cleanPhone) return known;
    if (known) return t.put("customers", Object.assign(known, { phone: cleanPhone }));
    return t.add("customers", {
      // From the phone number when there is one, so a customer added on two
      // phones is still one customer.
      customerId:
        cleanPhone && !customers.some((customer) => customer.customerId === "C-" + cleanPhone)
          ? "C-" + cleanPhone
          : "C-" + _syncUuid().slice(0, 8),
      name: cleanName,
      phone: cleanPhone,
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
    });
  });
}

/** type: payment | deposit | deposit_refund | write_off */
export async function saveCustomerMoney(customerId, { type, amount, paymentMethod, note = "" }) {
  const value = money(amount);
  if (!(value > 0)) throw new Error("Enter an amount greater than zero");
  const customer = (await loadCustomers()).find((entry) => entry.customerId === customerId);
  if (!customer) throw new Error("Customer not found");
  const limit = { payment: customer.owes, write_off: customer.owes, deposit_refund: customer.deposit }[type];
  if (limit != null && value > limit)
    throw new Error(
      (type === "deposit_refund" ? "Their deposit is only KES " : "They only owe KES ") +
        Math.max(0, limit).toLocaleString(),
    );
  return commit(["customer_txns"], (t) =>
    t.add("customer_txns", {
      customerId,
      customerName: customer.name,
      type,
      amount: value,
      paymentMethod,
      note,
      date: todayDateStr(),
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
    }),
  );
}
