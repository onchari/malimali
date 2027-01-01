// Customers and what each one owes the shop or has left as a deposit.

import { fmt, money, phoneNumber, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { commit } from "../db/commit.js";
import { commitWithBusinessFunds } from "../finance/fund-pool.js";
import { _syncUuid } from "../db/sync-clock.js";
import { currentUser } from "../auth/session.js";
import { allBalances, customerBalance, txnAmount, txnKey } from "./balances.js";

/** One customer's activity, oldest first, with what they owe and their deposit. */
export const customerStatement = (customer, sales, txns) => {
  const own = (row) => row.customerId === customer.customerId;
  return customerBalance(sales.filter(own), txns.filter(own));
};

export async function loadCustomers() {
  const [customers, sales, txns] = await Promise.all([dbAll("customers"), dbAll("sales"), dbAll("customer_txns")]);
  const balances = allBalances(sales, txns);
  return customers
    .map((customer) => ({ ...customer, ...(balances.get(customer.customerId) || { rows: [], owes: 0, deposit: 0 }) }))
    .sort((a, b) => b.owes - a.owes || String(a.name).localeCompare(String(b.name)));
}

/** Find a customer by phone or name, or add them. */
export async function saveCustomer({ name, phone }) {
  const cleanName = String(name || "").trim().replace(/\s+/g, " ");
  const cleanPhone = phoneNumber(phone);
  if (!cleanName) throw new Error("Enter the customer's name");
  return commit(["customers"], async (t) => {
    const customers = await t.all("customers");
    const sameName = (customer) => String(customer.name).toLowerCase() === cleanName.toLowerCase();
    const samePhone = cleanPhone && customers.find((customer) => phoneNumber(customer.phone) === cleanPhone);
    if (samePhone && !sameName(samePhone))
      throw new Error(cleanPhone + " is " + samePhone.name + "'s number. Choose them from the list, or check the number");
    if (samePhone) return samePhone;
    const known = customers.find((customer) => sameName(customer) && (!cleanPhone || !customer.phone));
    if (known && !cleanPhone) return known;
    const idFromPhone = "C-" + cleanPhone.replace("+", "00");
    if (known) return t.put("customers", Object.assign(known, { phone: cleanPhone }));
    return t.add("customers", {
      // From the phone number when there is one, so a customer added on two
      // phones is still one customer.
      customerId:
        cleanPhone && !customers.some((customer) => customer.customerId === idFromPhone)
          ? idFromPhone
          : "C-" + _syncUuid().slice(0, 8),
      name: cleanName,
      phone: cleanPhone,
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
    });
  });
}

const LIMIT_TEXT = { owes: "They only owe ", deposit: "Their deposit is only " };
const LIMITS = { payment: ["owes"], write_off: ["owes"], deposit_refund: ["deposit"], deposit_used: ["owes", "deposit"] };

/**
 * type: payment | deposit | deposit_refund | write_off | deposit_used
 * The limit is checked while saving, so two taps or two tabs cannot both use it.
 */
export async function saveCustomerMoney(customerId, { type, amount, paymentMethod, note = "", funding, ...extra }) {
  const value = money(amount);
  if (!(value > 0)) throw new Error("Enter an amount greater than zero");
  return commitWithBusinessFunds(["customer_txns", "customers", "sales"], funding, async (t) => {
    const customer = (await t.all("customers")).find((entry) => entry.customerId === customerId);
    if (!customer) throw new Error("Customer not found");
    const now = customerStatement({ customerId }, await t.all("sales"), await t.all("customer_txns"));
    for (const side of LIMITS[type] || [])
      if (value > now[side]) throw new Error(LIMIT_TEXT[side] + fmt(now[side]));
    const allocations = funding?.allocations;
    const parts = type === "deposit_refund" && allocations?.length
      ? allocations
      : [{ amount: value, account: paymentMethod }];
    const ids = [];
    for (const part of parts) {
      const partAmount = money(part.amount);
      if (!(partAmount > 0)) continue;
      ids.push(await t.add("customer_txns", {
        customerId,
        customerName: customer.name,
        type,
        amount: partAmount,
        paymentMethod: type === "deposit_used" || type === "write_off" ? "" : (part.account || paymentMethod),
        note: allocations?.length
          ? `${note}${note ? " · " : ""}Business Fund Pool: ${part.account} ${partAmount}`
          : note,
        date: todayDateStr(),
        createdAt: new Date().toISOString(),
        createdBy: currentUser ? currentUser.username : "system",
        ...extra,
      }));
    }
    if (money(parts.reduce((sum, part) => sum + Number(part.amount || 0), 0)) !== value)
      throw new Error("Business Fund Pool allocations do not match the refund");
    return ids.length === 1 ? ids[0] : ids;
  });
}

/** Undo a wrong payment, deposit or write-off. Both lines stay in the statement. */
export async function cancelCustomerMoney(customerId, key, reason) {
  return commit(["customer_txns"], async (t) => {
    const txns = await t.all("customer_txns");
    const original = txns.find((txn) => txn.customerId === customerId && txnKey(txn) === key);
    if (!original || !CANCELLABLE.has(original.type)) throw new Error("This line cannot be cancelled here");
    if (txns.some((txn) => txn.type === "cancelled" && txn.cancels === key)) throw new Error("This was already cancelled");
    return t.add("customer_txns", {
      // The same on every phone, so cancelling it on two of them counts once.
      fbId: "txn_cancel_" + (original.fbId || original.id),
      customerId,
      customerName: original.customerName,
      type: "cancelled",
      cancels: key,
      cancelledType: original.type,
      amount: txnAmount(original),
      paymentMethod: original.paymentMethod || "",
      note: reason,
      date: todayDateStr(),
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
    });
  });
}

export const CANCELLABLE = new Set(["payment", "deposit", "deposit_refund", "write_off", "deposit_used"]);
