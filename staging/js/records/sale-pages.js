// Pages about sales that already happened: credit still to be paid, the history
// of voids, edits and approvals, and what each person sold and took in cash.

import { escapeHtml, fmt, fmtTime, kenyaDate, money, todayDateStr, jsArg } from "../core/format.js?build=8a9d7e993974";
import { commit } from "../db/commit.js?build=8a9d7e993974";
import { dbAll } from "../db/store.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { showFormSheet } from "../ui/form-sheet.js?build=8a9d7e993974";
import { renderDataTable, tableDate, tablePeriod } from "../ui/data-table.js?build=8a9d7e993974";
import { requirePermission } from "../auth/access.js?build=8a9d7e993974";
import { USERS } from "../auth/users.js?build=8a9d7e993974";
import { salePayments, txnAmount } from "../customers/balances.js?build=8a9d7e993974";
import { businessDetails } from "../settings/business.js?build=8a9d7e993974";
import { PAYMENT_METHODS } from "../sales/payment-fields.js?build=8a9d7e993974";
import { payHereLine } from "../sales/receipt.js?build=8a9d7e993974";
import { _historySaleDate } from "../sales/history-range.js?build=8a9d7e993974";
import { entryDate } from "../finance/ledger-model.js?build=8a9d7e993974";
import { setDueDate } from "../sales/transactions.js?build=8a9d7e993974";
import { debtWithoutInvoice, loadInvoices } from "./invoices.js?build=8a9d7e993974";
import { statusBadge } from "./purchases.js?build=8a9d7e993974";
import { RECORD_STORE, listRecords, putRecord } from "./store.js?build=8a9d7e993974";
import { showModule } from "./pages.js?build=8a9d7e993974";

export const personName = (username) => USERS.find((user) => user.username === username)?.name || username || "";
const sinceDue = (date) => Math.round((Date.parse(todayDateStr()) - Date.parse(date)) / 86400000);

// ----- Credit to collect -----

function dueState(row) {
  if (!row.dueDate) return ["No date", ""];
  const days = sinceDue(row.dueDate);
  if (days > 0) return [days + (days === 1 ? " day late" : " days late"), "error"];
  return days === 0 ? ["Due today", "warning"] : ["Due in " + -days + (days === -1 ? " day" : " days"), "success"];
}

/** Everything customers still owe. It adds up to the total on the Customers page. */
export async function loadUnpaid() {
  const invoices = await loadInvoices();
  const older = (await debtWithoutInvoice(invoices)).map(({ customer, due }) => ({
    id: "",
    number: "Older debt",
    date: "",
    customerId: customer.customerId,
    customer: customer.name,
    phone: customer.phone || "",
    dueDate: "",
    due,
  }));
  return [...invoices.filter((invoice) => invoice.due > 0), ...older];
}
export const isOverdue = (invoice) => !!invoice.dueDate && invoice.dueDate < todayDateStr();

/** 0712 345 678 -> 254712345678, as WhatsApp needs it. "" when it is no phone number. */
export function whatsappNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (/^0[17]\d{8}$/.test(digits)) return "254" + digits.slice(1);
  if (/^[17]\d{8}$/.test(digits)) return "254" + digits;
  return digits.length >= 10 && !digits.startsWith("0") ? digits : "";
}

export async function renderCreditDue(box) {
  renderDataTable(box, "credit_due", {
    title: "Credit to collect",
    rows: await loadUnpaid(),
    // Late first, then the next to come, then those without a date.
    sort: { key: "status", dir: 1 },
    open: "openReceiptForSale",
    columns: [
      { key: "customer", label: "Customer", value: (row) => row.customer, html: (row) => `<strong>${escapeHtml(row.customer)}</strong>` },
      { key: "phone", label: "Phone", value: (row) => row.phone },
      { key: "number", label: "Receipt", value: (row) => row.number },
      { key: "date", label: "Sold", type: "date", value: (row) => row.date },
      { key: "due", label: "Pay by", type: "date", value: (row) => row.dueDate },
      { key: "status", label: "Status", value: (row) => dueState(row)[0], html: (row) => statusBadge(...dueState(row)), sortValue: (row) => row.dueDate || "9999" },
      { key: "owed", label: "Owed", type: "money", total: true, value: (row) => row.due },
    ],
    filters: [{ key: "late", label: "Status", value: (row) => (isOverdue(row) ? "Late" : row.dueDate ? "Not due yet" : "No date") }],
    actions: (row) =>
      (whatsappNumber(row.phone) ? `<button type="button" class="btn btn-tonal" data-click="remindCustomer(${jsArg(row.customerId)})">Remind</button>` : "") +
      (row.id ? `<button type="button" class="btn" data-click="changeDueDate(${Number(row.id)}, ${jsArg(row.dueDate)})">${row.dueDate ? "Change date" : "Set date"}</button>` : ""),
    empty: { icon: "circle-check", title: "Nobody owes you money", note: "Credit sales that are not paid yet appear here." },
  });
}

/** Opens WhatsApp with the message ready. The person still presses send. */
async function remindCustomer(customerId) {
  const own = (await loadUnpaid()).filter((invoice) => invoice.customerId === customerId);
  if (!own.length) return toast("This customer owes nothing", "");
  const late = own.filter(isOverdue);
  const list = late.length ? late : own;
  const total = money(list.reduce((sum, invoice) => sum + invoice.due, 0));
  const first = list.map((invoice) => invoice.dueDate).filter(Boolean).sort()[0];
  const text = [
    `Hello ${own[0].customer}, this is ${businessDetails().name}.`,
    `You have ${fmt(total)} to pay` + (first ? (late.length ? `, which was due on ${tableDate(first)}.` : ` by ${tableDate(first)}.`) : "."),
    ...(payHereLine() ? ["Pay by M-Pesa: " + payHereLine()] : []),
    "Thank you.",
  ].join("\n");
  window.open("https://wa.me/" + whatsappNumber(own[0].phone) + "?text=" + encodeURIComponent(text), "_blank", "noopener");
}

function changeDueDate(saleId, date) {
  if (!requirePermission("customers")) return;
  showFormSheet({
    title: "When will it be paid?",
    fields: [{ name: "date", label: "Pay by", type: "date", value: date, required: true }],
    async save(values) {
      await setDueDate(saleId, values.date);
      toast("Saved", "ok");
      await showModule();
    },
  });
}

// ----- Voids, edits and approvals -----

const ACTIONS = { void: ["Voided", "error"], edit: ["Changed", "warning"], approval: ["Approved", "info"], "refund cancelled": ["Refund cancelled", "warning"] };
const paidWords = (paid) => String(paid || "").split("+").map((method) => PAYMENT_METHODS[method] || method).join(" + ");
const saleWords = (state) =>
  state ? [state.qty != null && `${state.qty} x ${fmt(state.price)}`, state.total != null && fmt(state.total), state.paid && paidWords(state.paid)].filter(Boolean).join(", ") : "";

export async function renderSaleChanges(box) {
  renderDataTable(box, "sale_changes", {
    title: "Sale changes",
    rows: await listRecords("salelog"),
    date: (row) => new Date(Date.parse(row.createdAt) + 3 * 3600000).toISOString(),
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "date", label: "When", value: (row) => tableDate(row.createdAt) + ", " + fmtTime(row.createdAt), sortValue: (row) => row.createdAt },
      { key: "action", label: "What", value: (row) => (ACTIONS[row.action] || [row.action])[0], html: (row) => statusBadge(...(ACTIONS[row.action] || [row.action, ""])) },
      { key: "item", label: "Products", value: (row) => row.item },
      { key: "receipt", label: "Receipt", value: (row) => String(row.receipt || "").replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase() },
      { key: "before", label: "Before", value: (row) => saleWords(row.before) },
      { key: "after", label: "After", value: (row) => saleWords(row.after) },
      { key: "reason", label: "Reason", value: (row) => row.reason },
      { key: "by", label: "By", value: (row) => personName(row.createdBy) },
      { key: "approved", label: "Approved by", value: (row) => String(row.approvedBy || "").split(", ").map(personName).join(", ") },
    ],
    filters: [
      { key: "action", label: "What", value: (row) => (ACTIONS[row.action] || [row.action])[0] },
      { key: "by", label: "By", value: (row) => personName(row.createdBy) },
    ],
    empty: { icon: "clock-rotate-left", title: "No changes yet", note: "Every void, edit and manager approval from now on is listed here." },
  });
}

// ----- What each person sold -----

/** Totals per person and day. Cash is what they took in, less what they gave back. */
export async function loadStaffTotals({ from, to }) {
  const [sales, txns, log, counts] = [await dbAll("sales"), await dbAll("customer_txns"), await listRecords("salelog"), await listRecords("cashcount")];
  const days = new Map();
  const at = (user, date) => {
    if (!user || !(date >= from && date <= to)) return null;
    const key = date + "|" + user;
    if (!days.has(key)) days.set(key, { user, date, receipts: new Set(), sold: 0, discount: 0, refunds: 0, voids: 0, voided: 0, cash: 0, counted: null, expected: null });
    return days.get(key);
  };
  for (const sale of sales) {
    const row = at(sale.soldBy, _historySaleDate(sale));
    if (!row) continue;
    const revenue = Number(sale.revenue) || 0;
    if (sale.refundOf) row.refunds = money(row.refunds - revenue);
    else {
      row.receipts.add(sale.receiptId || sale.fbId || sale.id);
      row.sold = money(row.sold + revenue);
      row.discount = money(row.discount + (Number(sale.discount) || 0));
    }
    for (const part of salePayments(sale)) if (part.method === "cash") row.cash = money(row.cash + part.amount);
  }
  for (const txn of txns) {
    const signs = { payment: 1, deposit: 1, deposit_refund: -1 };
    const sign = txn.type === "cancelled" ? -(signs[txn.cancelledType] || 0) : signs[txn.type];
    const row = sign && (txn.paymentMethod || "cash") === "cash" && at(txn.createdBy, entryDate(txn));
    if (row) row.cash = money(row.cash + sign * txnAmount(txn));
  }
  for (const entry of log) {
    if (entry.action !== "void") continue;
    const row = at(entry.createdBy, kenyaDate(entry.createdAt));
    if (!row) continue;
    row.voids += 1;
    row.voided = money(row.voided + (entry.before?.total || 0));
  }
  for (const count of counts) {
    const row = at(count.user, count.date);
    // Compared with what was expected when it was counted, because selling may go on.
    if (row) Object.assign(row, { counted: count.counted, expected: count.expected ?? row.cash });
  }
  return [...days.values()];
}

export async function reportStaff(box) {
  const period = tablePeriod("rep_staff", "today");
  const people = new Map();
  const days = await loadStaffTotals(period);
  for (const day of days) {
    if (!people.has(day.user)) people.set(day.user, { id: day.user, name: personName(day.user), receipts: 0, sold: 0, discount: 0, refunds: 0, voids: 0, voided: 0, cash: 0, counted: 0, expected: 0, since: 0, days: 0, countedDays: 0 });
    const row = people.get(day.user);
    row.receipts += day.receipts.size;
    row.voids += day.voids;
    for (const field of ["sold", "discount", "refunds", "voided", "cash"]) row[field] = money(row[field] + day[field]);
    row.days += 1;
    if (day.counted == null) continue;
    row.countedDays += 1;
    row.counted = money(row.counted + day.counted);
    row.expected = money(row.expected + day.expected);
    row.since = money(row.since + day.cash - day.expected);
  }
  const oneDay = period.from && period.from === period.to ? period.from : "";
  const difference = (row) => (row.countedDays ? money(row.counted - row.expected) : null);
  renderDataTable(box, "rep_staff", {
    title: "Staff report",
    rows: [...people.values()],
    ownDates: true,
    period: "today",
    onPeriod: () => showModule(),
    sort: { key: "sold", dir: -1 },
    columns: [
      { key: "name", label: "Name", value: (row) => row.name, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` },
      { key: "receipts", label: "Sales", type: "number", total: true, value: (row) => row.receipts },
      { key: "sold", label: "Sold", type: "money", total: true, value: (row) => row.sold },
      { key: "discount", label: "Discounts", type: "money", total: true, value: (row) => row.discount },
      { key: "refunds", label: "Refunds", type: "money", total: true, value: (row) => row.refunds },
      { key: "voids", label: "Voids", value: (row) => (row.voids ? row.voids + ", " + fmt(row.voided) : "") },
      { key: "cash", label: "Cash expected", type: "money", total: true, value: (row) => row.cash },
      { key: "counted", label: "Cash counted", type: "money", total: true, value: (row) => (row.countedDays ? row.counted : null) },
      {
        key: "difference",
        label: "Difference",
        type: "money",
        value: difference,
        html: (row) => {
          const value = difference(row);
          if (value == null) return "";
          const notes = [row.countedDays < row.days && `${row.countedDays} of ${row.days} days counted`, row.since && fmt(row.since) + " since the count"].filter(Boolean);
          const note = notes.length ? ` <small>(${escapeHtml(notes.join(", "))})</small>` : "";
          return statusBadge(value === 0 ? "Exact" : (value > 0 ? "+" : "") + fmt(value), value === 0 ? "success" : "error") + note;
        },
      },
    ],
    actions: oneDay ? (row) => `<button type="button" class="btn" data-click="countStaffCash(${jsArg(row.id)}, '${oneDay}')">Count cash</button>` : null,
    empty: { icon: "users", title: "No sales in these dates", note: "Choose other dates above." },
  });
}

async function countStaffCash(user, date) {
  if (!requirePermission("money")) return;
  const expected = (await loadStaffTotals({ from: date, to: date })).find((row) => row.user === user);
  if (!expected) return;
  showFormSheet({
    title: "Cash from " + personName(user),
    note: `${tableDate(date)}. Expected ${fmt(expected.cash)}: cash from their sales and customer payments, less cash they gave back. Money they spent for the shop is not included.`,
    fields: [
      { name: "counted", label: "Cash counted", type: "money", required: true, value: expected.counted ?? "" },
      { name: "note", label: "Note", wide: true },
    ],
    async save({ counted, note }) {
      // One count per person and day, also when two phones save it.
      await commit([RECORD_STORE], (t) => putRecord(t, { id: `rec:cashcount:${date}-${user}`, user, date, counted, expected: expected.cash, note }));
      toast("Saved", "ok");
      await showModule();
    },
  });
}

Object.assign(window, {
  remindCustomer,
  changeDueDate,
  countStaffCash,
});
