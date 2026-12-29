// The Customers list, their statements, payments and deposits.

import { escapeHtml, fmt, fmtTime } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { loadCustomers, saveCustomer, saveCustomerMoney } from "./accounts.js";
import { renderBusinessLedger } from "../finance/ledger-page.js";
import { updateDayLiveStats } from "../day/day-view.js";
import { requirePermission } from "../auth/access.js";

const day = (date) =>
  date
    ? new Date(date).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    : "";

export async function renderCustomers() {
  const list = document.getElementById("customers-list");
  if (!list) return;
  const search = (document.getElementById("customers-search")?.value || "").trim().toLowerCase();
  const customers = (await loadCustomers()).filter((customer) =>
    (customer.name + " " + (customer.phone || "")).toLowerCase().includes(search),
  );
  const owed = customers.reduce((sum, customer) => sum + Math.max(0, customer.owes), 0);
  const summary = document.getElementById("customers-total");
  if (summary) summary.textContent = customers.length ? "Owed to the shop: " + fmt(owed) : "";
  list.innerHTML = customers.length
    ? customers
        .map(
          (customer) => `<button type="button" class="customer-row" onclick="openCustomer('${escapeHtml(customer.customerId)}')">
            <span><strong>${escapeHtml(customer.name)}</strong><small>${escapeHtml(customer.phone || "No phone")}</small></span>
            <span class="customer-money">${customer.owes > 0 ? `<b class="is-owed">Owes ${fmt(customer.owes)}</b>` : "<b>Nothing owed</b>"}
            ${customer.deposit > 0 ? `<small>Deposit ${fmt(customer.deposit)}</small>` : ""}</span></button>`,
        )
        .join("")
    : `<div class="day-empty">${search ? "No customer matches" : "No customers yet. They are added when you sell on credit, or with the button above."}</div>`;
}
window.renderCustomers = renderCustomers;

async function addCustomer() {
  if (!requirePermission("customers")) return;
  const name = prompt("Customer name");
  if (name === null) return;
  const phone = prompt("Phone number (optional)") || "";
  try {
    const customer = await saveCustomer({ name, phone });
    await renderCustomers();
    openCustomer(customer.customerId);
  } catch (error) {
    toast(error.message, "err");
  }
}
window.addCustomer = addCustomer;

async function openCustomer(customerId) {
  const customer = (await loadCustomers()).find((entry) => entry.customerId === customerId);
  if (!customer) return toast("Customer not found", "err");
  let owes = 0;
  const rows = customer.rows
    .map((row) => {
      owes += row.owes;
      const amount = row.owes || row.deposit;
      return `<tr><td>${day(row.date)}<br><small>${row.date?.includes("T") ? fmtTime(row.date) : ""}</small></td><td>${escapeHtml(row.what)}</td><td>${fmt(amount)}</td><td>${fmt(owes)}</td></tr>`;
    })
    .reverse()
    .join("");
  const sheet = document.getElementById("customer-sheet");
  sheet.dataset.customer = customerId;
  document.getElementById("customer-body").innerHTML = `
    <h2>${escapeHtml(customer.name)}</h2>
    <p>${escapeHtml(customer.phone || "No phone number")}</p>
    <div class="customer-balances"><div><small>Owes the shop</small><strong>${fmt(Math.max(0, customer.owes))}</strong></div>
    <div><small>Deposit left</small><strong>${fmt(customer.deposit)}</strong></div></div>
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
    <button type="button" class="quick-sell-submit customer-save" onclick="saveCustomerEntry()">Save</button>
    <table class="customer-statement"><thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Owes</th></tr></thead>
    <tbody>${rows || '<tr><td colspan="4">Nothing recorded yet</td></tr>'}</tbody></table>`;
  sheet.classList.add("open");
}
window.openCustomer = openCustomer;
window.closeCustomer = () => document.getElementById("customer-sheet").classList.remove("open");

const saveCustomerEntry = once(async function () {
  if (!requirePermission("customers")) return;
  const id = document.getElementById("customer-sheet").dataset.customer;
  try {
    await saveCustomerMoney(id, {
      type: document.getElementById("customer-type").value,
      amount: Number(document.getElementById("customer-amount").value),
      paymentMethod: document.getElementById("customer-account").value,
      note: document.getElementById("customer-note").value.trim(),
    });
    toast("Saved", "ok");
    await openCustomer(id);
    await renderCustomers();
    await renderBusinessLedger();
    await updateDayLiveStats();
  } catch (error) {
    toast(error.message, "err");
  }
});
window.saveCustomerEntry = saveCustomerEntry;
