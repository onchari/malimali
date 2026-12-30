// The full customer list and staff accounts.

import { escapeHtml, jsArg, phoneNumber } from "../core/format.js?build=f2f2b6aaa7da";
import { commit } from "../db/commit.js?build=f2f2b6aaa7da";
import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { renderDataTable, tableDate } from "../ui/data-table.js?build=f2f2b6aaa7da";
import { showFormSheet } from "../ui/form-sheet.js?build=f2f2b6aaa7da";
import { requirePermission } from "../auth/access.js?build=f2f2b6aaa7da";
import { currentUser } from "../auth/session.js?build=f2f2b6aaa7da";
import { USERS } from "../auth/users.js?build=f2f2b6aaa7da";
import { ROLE_NAMES, loadStaff, saveStaff } from "../auth/staff-accounts.js?build=f2f2b6aaa7da";
import { savePin, usesStartingPin } from "../auth/pins.js?build=f2f2b6aaa7da";
import { loadCustomers, saveCustomer } from "../customers/accounts.js?build=f2f2b6aaa7da";
import { renderCustomers } from "../customers/page.js?build=f2f2b6aaa7da";
import { statusBadge } from "./purchases.js?build=f2f2b6aaa7da";
import { showModule } from "./pages.js?build=f2f2b6aaa7da";

export async function renderCustomerList(box) {
  const customers = await loadCustomers();
  const bought = new Map(); // customer -> { total, last }
  for (const sale of await dbAll("sales")) {
    if (!sale.customerId) continue;
    const { total, last } = bought.get(sale.customerId) || { total: 0, last: "" };
    bought.set(sale.customerId, { total: total + (Number(sale.revenue) || 0), last: last > String(sale.date) ? last : String(sale.date) });
  }
  renderDataTable(box, "customer", {
    title: "Customers",
    rows: customers.map((customer) => {
      const { total = 0, last = "" } = bought.get(customer.customerId) || {};
      return { ...customer, id: customer.customerId, bought: total, last };
    }),
    sort: { key: "name", dir: 1 },
    open: "openCustomer",
    columns: [
      { key: "name", label: "Customer", value: (row) => row.name, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` },
      { key: "phone", label: "Phone", value: (row) => row.phone },
      { key: "address", label: "Address", value: (row) => row.address },
      { key: "last", label: "Last bought", type: "date", value: (row) => row.last },
      { key: "bought", label: "Bought", type: "money", total: true, value: (row) => row.bought },
      { key: "owes", label: "Owes", type: "money", total: true, value: (row) => row.owes },
      { key: "deposit", label: "Deposit", type: "money", total: true, value: (row) => row.deposit },
    ],
    filters: [{ key: "state", label: "Account", value: (row) => (row.owes > 0 ? "Owes money" : row.deposit > 0 ? "Has a deposit" : "Clear") }],
    actions: (row) => `<button type="button" class="icon-btn" data-click="editCustomer(${jsArg(row.id)})" aria-label="Change ${escapeHtml(row.name)}"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>`,
    empty: { icon: "users", title: "No customers yet", note: "They are also added when you sell on credit." },
  });
}

const CUSTOMER_FIELDS = [
  { name: "name", label: "Name", required: true, max: 80 },
  { name: "phone", label: "Phone", type: "tel", max: 20 },
  { name: "email", label: "Email", type: "email" },
  { name: "address", label: "Address or town" },
  { name: "creditLimit", label: "Credit limit", type: "money", hint: "Above this a manager must agree. Empty for no limit" },
  { name: "note", label: "Notes", type: "textarea", wide: true },
];

export function addCustomerRecord() {
  if (!requirePermission("customers")) return;
  showFormSheet({
    title: "Add customer",
    fields: CUSTOMER_FIELDS,
    async save(values) {
      const name = values.name.replace(/\s+/g, " ").toLowerCase();
      const phone = phoneNumber(values.phone);
      const twin = (await dbAll("customers")).find((entry) => String(entry.name).toLowerCase() === name && (!phone || phoneNumber(entry.phone) === phone));
      if (twin) throw new Error(twin.name + (twin.phone ? " (" + twin.phone + ")" : "") + " is already in the list. Open them there to change something, or add a phone number if this is somebody else");
      const customer = await saveCustomer(values);
      // Someone without a number may be this person: only what was typed now is added.
      await saveCustomerDetails(customer.customerId, { ...customer, ...Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "" && value != null)) });
      toast(customer.name + " saved", "ok");
      await showModule();
      await renderCustomers();
    },
  });
}
window.addCustomer = addCustomerRecord;

function saveCustomerDetails(customerId, { name, phone, email, address, note, creditLimit }) {
  return commit(["customers"], async (t) => {
    const all = await t.all("customers");
    const record = all.find((entry) => entry.customerId === customerId);
    if (!record) throw new Error("Customer not found");
    const cleanPhone = phoneNumber(phone);
    // Two people saved with one number before this was checked may still be changed.
    const twin = cleanPhone && cleanPhone !== phoneNumber(record.phone) && all.find((entry) => entry !== record && phoneNumber(entry.phone) === cleanPhone);
    if (twin) throw new Error(cleanPhone + " is " + twin.name + "'s number");
    return t.put("customers", Object.assign(record, { name: String(name).replace(/\s+/g, " "), phone: cleanPhone, email: email || "", address: address || "", note: note || "", creditLimit, updatedAt: new Date().toISOString() }));
  });
}

async function editCustomer(customerId) {
  if (!requirePermission("customers")) return;
  const customer = (await dbAll("customers")).find((entry) => entry.customerId === customerId);
  showFormSheet({
    title: customer.name,
    fields: CUSTOMER_FIELDS,
    values: customer,
    async save(values) {
      await saveCustomerDetails(customerId, values);
      toast("Saved", "ok");
      await showModule();
    },
  });
}

export async function renderStaffList(box) {
  await loadStaff();
  const rows = await Promise.all(
    USERS.map(async (user) => ({ ...user, id: user.username, starting: !user.disabled && (await usesStartingPin(user.username)) })),
  );
  renderDataTable(box, "staff", {
    title: "Staff",
    rows,
    sort: { key: "name", dir: 1 },
    open: "editStaff",
    columns: [
      { key: "name", label: "Name", value: (row) => row.name, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` },
      { key: "username", label: "Username", value: (row) => row.username },
      { key: "role", label: "Role", value: (row) => row.roleLabel },
      { key: "phone", label: "Phone", value: (row) => row.phone },
      { key: "added", label: "Added", value: (row) => (row.createdAt ? tableDate(row.createdAt) : "Came with the app") },
      { key: "status", label: "Status", value: (row) => (row.disabled ? "Disabled" : "Active"), html: (row) => statusBadge(row.disabled ? "Disabled" : "Active", row.disabled ? "" : "success") + (row.starting ? " " + statusBadge("Starting PIN", "warning") : "") },
    ],
    actions: (row) => `<button type="button" class="btn" data-click="openPinForm(${jsArg(row.username)})">New PIN</button>`,
  });
}

const roleOptions = Object.entries(ROLE_NAMES);

export function addStaff() {
  if (!requirePermission("staff")) return;
  showFormSheet({
    title: "Add staff",
    note: "They can sign in on any phone after it syncs.",
    fields: [
      { name: "name", label: "Name", required: true, max: 40 },
      { name: "username", label: "Username", required: true, max: 20, hint: "Small letters and numbers, no spaces" },
      { name: "role", label: "Role", type: "select", options: roleOptions, value: "clerk" },
      { name: "phone", label: "Phone", type: "tel", max: 20 },
      { name: "pin", label: "PIN", type: "password", required: true, max: 12, hint: "6 to 12 digits" },
      { name: "pinAgain", label: "PIN again", type: "password", required: true, max: 12 },
    ],
    async save({ pin, pinAgain, ...values }) {
      values.username = values.username.toLowerCase();
      if (!/^[a-z0-9]{3,20}$/.test(values.username)) throw new Error("The username needs 3 to 20 small letters or numbers");
      await loadStaff();
      if (USERS.some((user) => user.username === values.username)) throw new Error("That username is taken");
      if (pin !== pinAgain) throw new Error("The two PINs are not the same");
      await savePin(values.username, pin, { isNew: true });
      await saveStaff(values);
      toast(values.name + " can now sign in", "ok");
      await showModule();
    },
  });
}

async function editStaff(username) {
  if (!requirePermission("staff")) return;
  const user = USERS.find((entry) => entry.username === username);
  const self = username === currentUser.username;
  showFormSheet({
    title: user.name,
    note: self ? "You cannot change your own role or disable yourself." : "",
    values: user,
    fields: [
      { name: "name", label: "Name", required: true, max: 40 },
      { name: "phone", label: "Phone", type: "tel", max: 20 },
      { name: "role", label: "Role", type: "select", options: roleOptions, disabled: self },
      { name: "disabled", label: "Disabled: cannot sign in", type: "checkbox", disabled: self },
    ],
    async save(values) {
      await saveStaff({ username, ...values, role: self ? user.role : values.role, disabled: !self && values.disabled });
      toast("Saved. Other phones use it after they sync", "ok");
      await showModule();
    },
  });
}

Object.assign(window, { editCustomer, editStaff });
