// The Customers list, their statements, payments and deposits.

import { escapeHtml, fmt, fmtTime, jsArg } from "../core/format.js?build=01bb3a137a77";
import { dbAll } from "../db/store.js?build=01bb3a137a77";
import { _saleQuantity } from "../sales/sale-values.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { tableDate } from "../ui/data-table.js?build=01bb3a137a77";
import { once } from "../ui/once.js?build=01bb3a137a77";
import { CANCELLABLE, cancelCustomerMoney, loadCustomers, saveCustomerMoney } from "./accounts.js?build=01bb3a137a77";
import { agreeToday, enoughMoney } from "../finance/ask-money.js?build=01bb3a137a77";
import { askText } from "../ui/form-sheet.js?build=01bb3a137a77";
import { renderBusinessLedger } from "../finance/ledger-page.js?build=01bb3a137a77";
import { updateDayLiveStats } from "../day/day-view.js?build=01bb3a137a77";
import { requirePermission } from "../auth/access.js?build=01bb3a137a77";

const day = (date) => (date ? tableDate(date) : "");

export async function renderCustomers() {
  const list = document.getElementById("customers-list");
  if (!list) return;
  const search = (document.getElementById("customers-search")?.value || "").trim().toLowerCase();
  const customers = (await loadCustomers()).filter((customer) =>
    (customer.name + " " + (customer.phone || "")).toLowerCase().includes(search),
  );
  const owed = customers.reduce((sum, customer) => sum + customer.owes, 0);
  const summary = document.getElementById("customers-total");
  if (summary) summary.textContent = customers.length ? "Owed to the shop: " + fmt(owed) : "";
  list.innerHTML = customers.length
    ? customers
        .map(
          (customer) => `<button type="button" class="customer-row" data-click="openCustomer(${jsArg(customer.customerId)})">
            <span><strong>${escapeHtml(customer.name)}</strong><small>${escapeHtml(customer.phone || "No phone")}</small></span>
            <span class="customer-money">${customer.owes > 0 ? `<b class="is-owed">Owes ${fmt(customer.owes)}</b>` : "<b>Nothing owed</b>"}
            ${customer.deposit > 0 ? `<small>Deposit ${fmt(customer.deposit)}</small>` : ""}</span></button>`,
        )
        .join("")
    : `<div class="day-empty">${search ? "No customer matches" : "No customers yet. They are added when you sell on credit, or with the button above."}</div>`;
}
window.renderCustomers = renderCustomers;

/** Everything they bought, however they paid. */
async function purchaseHistory(customerId) {
  const own = (await dbAll("sales")).filter((sale) => sale.customerId === customerId).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!own.length) return "";
  const total = own.reduce((sum, sale) => sum + (Number(sale.revenue) || 0), 0);
  const most = 50;
  return `<h3 class="card-title">Bought: ${fmt(total)}</h3><table class="customer-statement"><thead><tr><th>Date</th><th>Product</th><th>Qty</th><th>Paid</th></tr></thead><tbody>${own
    .slice(0, most)
    .map((sale) => `<tr><td>${day(sale.date)}</td><td>${sale.refundOf ? "Returned: " : ""}${escapeHtml(sale.itemName || "Item")}${sale.itemSize ? " · " + escapeHtml(sale.itemSize) : ""}</td><td>${_saleQuantity(sale)}</td><td>${fmt(sale.revenue || 0)}</td></tr>`)
    .join("")}</tbody></table>${own.length > most ? `<p class="settings-hint">The latest ${most} of ${own.length}. See all under More, Invoices.</p>` : ""}`;
}

async function openCustomer(customerId) {
  const customer = (await loadCustomers()).find((entry) => entry.customerId === customerId);
  if (!customer) return toast("Customer not found", "err");
  const signed = (value) => (value > 0 ? "+" : value < 0 ? "−" : "") + fmt(Math.abs(value));
  const rows = customer.rows
    .map((row) => {
      const cancel = row.txn && CANCELLABLE.has(row.txn.type) && !row.cancelled ? `<br><button type="button" class="link-btn" data-click="cancelCustomerEntry(${jsArg(row.key)})">Cancel</button>` : "";
      const change = [row.owes && signed(row.owes), row.deposit && "deposit " + signed(row.deposit)].filter(Boolean).join(", ") || fmt(0);
      return `<tr${row.cancelled ? ' class="is-cancelled"' : ""}><td>${day(row.date)}<br><small>${row.date?.includes("T") ? fmtTime(row.date) : ""}</small></td><td>${escapeHtml(row.what)}${row.cancelled ? " <small>(cancelled)</small>" : cancel}</td><td>${change}</td><td>${fmt(row.owesAfter)}</td></tr>`;
    })
    .reverse()
    .join("");
  const both = Math.min(customer.owes, customer.deposit);
  const sheet = document.getElementById("customer-sheet");
  sheet.dataset.customer = customerId;
  document.getElementById("customer-body").innerHTML = `
    <h2>${escapeHtml(customer.name)}</h2>
    <p>${escapeHtml(customer.phone || "No phone number")}</p>
    <div class="customer-balances"><div><small>Owes the shop</small><strong>${fmt(customer.owes)}</strong></div>
    <div><small>Deposit left</small><strong>${fmt(customer.deposit)}</strong></div></div>
    ${both > 0 ? `<div class="card" role="status"><p>They owe money and also have a deposit.</p><button type="button" class="btn btn-tonal" data-click="useCustomerDeposit(${both})">Pay ${fmt(both)} from the deposit</button></div>` : ""}
    <label class="add-field"><span class="add-label">Record</span>
      <select class="add-select" id="customer-type">
        <option value="payment">Payment for what they owe</option>
        <option value="deposit">Deposit received</option>
        <option value="deposit_refund">Deposit given back</option>
        <option value="write_off">Debt that will not be paid</option>
      </select></label>
    <div class="customer-form">
      <input class="add-input" id="customer-amount" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Amount *" aria-label="Amount" />
      <select class="add-select" id="customer-account" aria-label="Payment account"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="till">Till</option><option value="bank">Bank</option></select>
    </div>
    <input class="add-input" id="customer-note" maxlength="120" placeholder="Note (optional)" aria-label="Note" />
    <button type="button" class="quick-sell-submit customer-save" data-click="saveCustomerEntry()">Save</button>
    <table class="customer-statement"><thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Owes</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="4">Nothing recorded yet</td></tr>'}</tbody></table>${await purchaseHistory(customerId)}`;
  sheet.classList.add("open");
}
window.openCustomer = openCustomer;
window.closeCustomer = () => document.getElementById("customer-sheet").classList.remove("open");

const saveCustomerEntry = once(async function () {
  if (!requirePermission("customers")) return;
  const type = document.getElementById("customer-type").value;
  const amount = Number(document.getElementById("customer-amount").value);
  const paymentMethod = document.getElementById("customer-account").value;
  const note = document.getElementById("customer-note").value.trim();
  await change(async (id) => {
    if (type === "deposit_refund" && !(await enoughMoney(paymentMethod, amount))) return false;
    const extra = await agreeToday();
    if (!extra) return false;
    await saveCustomerMoney(id, { type, amount, paymentMethod, note, ...extra });
  });
});

/** Run one change to the open customer, then show it everywhere. */
async function change(work) {
  const id = document.getElementById("customer-sheet").dataset.customer;
  try {
    if ((await work(id)) === false) return;
    toast("Saved", "ok");
    await openCustomer(id);
    await renderCustomers();
    await renderBusinessLedger();
    await updateDayLiveStats();
  } catch (error) {
    toast(error.message, "err");
  }
}

const cancelCustomerEntry = once(async function (key) {
  if (!requirePermission("customers") || !requirePermission("money")) return;
  await change(async (id) => {
    const reason = await askText({ title: "Cancel this line?", label: "What was wrong?", note: "Both lines stay in the statement. Money it brought in or paid out goes back today.", button: "Cancel the line" });
    if (reason === null) return false;
    await cancelCustomerMoney(id, key, reason);
  });
});

const useCustomerDeposit = once(async function (amount) {
  if (!requirePermission("customers")) return;
  await change((id) => saveCustomerMoney(id, { type: "deposit_used", amount }));
});

Object.assign(window, {
  saveCustomerEntry,
  cancelCustomerEntry,
  useCustomerDeposit,
});
