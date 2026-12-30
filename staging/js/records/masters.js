// Simple lists the other records choose from: suppliers, brands, stores and
// expense categories.

import { escapeHtml, jsArg } from "../core/format.js?build=80e509788720";
import { renderDataTable } from "../ui/data-table.js?build=80e509788720";
import { showFormSheet } from "../ui/form-sheet.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { requirePermission } from "../auth/access.js?build=80e509788720";
import { activeItems } from "../inventory/catalog-state.js?build=80e509788720";
import { addNamedRecord, deleteRecord, getRecord, listRecords, saveRecord } from "./store.js?build=80e509788720";
import { loadPurchases } from "./purchase-model.js?build=80e509788720";
import { showModule } from "./pages.js?build=80e509788720";
import { shareSupplierName, sharedSupplierNames } from "../wishlist/suppliers.js?build=80e509788720";

const plainColumn = (key, label, extra = {}) => ({ key, label, value: (row) => row[key], ...extra });

const MASTERS = {
  supplier: {
    title: "Suppliers",
    one: "supplier",
    can: "purchases",
    icon: "truck-field",
    fields: [
      { name: "name", label: "Name", required: true },
      { name: "phone", label: "Phone", type: "tel" },
      { name: "email", label: "Email", type: "email" },
      { name: "address", label: "Address or town" },
      { name: "account", label: "Their till, paybill or account", hint: "Where you send their money" },
      { name: "note", label: "Notes", type: "textarea", wide: true },
    ],
    columns: [
      plainColumn("name", "Supplier"),
      plainColumn("phone", "Phone"),
      plainColumn("address", "Address"),
      plainColumn("purchases", "Purchases", { type: "number" }),
      plainColumn("bought", "Bought", { type: "money", total: true }),
      plainColumn("due", "You owe", { type: "money", total: true }),
    ],
    async rows(records) {
      const purchases = (await loadPurchases()).filter((purchase) => purchase.status === "received");
      return records.map((record) => {
        const own = purchases.filter((purchase) => purchase.supplierId === record.id);
        const sum = (field) => own.reduce((total, purchase) => total + purchase[field], 0);
        return { ...record, purchases: own.length, bought: sum("total"), due: sum("due") };
      });
    },
    async inUse(record) {
      return (await loadPurchases()).some((purchase) => purchase.supplierId === record.id);
    },
    saved: (values) => shareSupplierName(values.name),
  },
  brand: {
    title: "Brands",
    one: "brand",
    can: "editStock",
    icon: "tag",
    fields: [
      { name: "name", label: "Name", required: true },
      { name: "note", label: "Notes", type: "textarea", wide: true },
    ],
    columns: [plainColumn("name", "Brand"), plainColumn("items", "Products", { type: "number" }), plainColumn("note", "Notes")],
    async rows(records) {
      const items = await activeItems();
      return records.map((record) => ({ ...record, items: items.filter((item) => item.brand === record.name).length }));
    },
    async inUse(record) {
      return (await activeItems()).some((item) => item.brand === record.name);
    },
  },
  store: {
    title: "Stores",
    one: "store",
    can: "editStock",
    icon: "store",
    fields: [
      { name: "name", label: "Name", required: true },
      { name: "phone", label: "Phone", type: "tel" },
      { name: "address", label: "Address or town" },
      { name: "keeper", label: "Person in charge" },
    ],
    columns: [
      plainColumn("name", "Store"),
      plainColumn("keeper", "Person in charge"),
      plainColumn("phone", "Phone"),
      plainColumn("address", "Address"),
      plainColumn("pieces", "Pieces there", { type: "number", total: true }),
      plainColumn("value", "Stock cost there", { type: "money", total: true }),
    ],
    async rows(records) {
      const { storeHoldings } = await import("./transfers.js?build=80e509788720");
      const held = await storeHoldings();
      return records.map((record) => ({ ...record, ...(held.get(record.id) || { pieces: 0, value: 0 }) }));
    },
    async inUse(record) {
      return (await listRecords("transfer")).some((transfer) => [transfer.from, transfer.to].includes(record.id));
    },
  },
  expense_category: {
    title: "Expense categories",
    one: "expense category",
    can: "money",
    icon: "folder-tree",
    fields: [
      { name: "name", label: "Name", required: true, placeholder: "For example Transport" },
      { name: "note", label: "Notes", type: "textarea", wide: true },
    ],
    columns: [plainColumn("name", "Category"), plainColumn("spent", "Spent", { type: "money", total: true }), plainColumn("note", "Notes")],
    async rows(records) {
      const { loadExpenses } = await import("./expenses.js?build=80e509788720");
      const expenses = await loadExpenses();
      return records.map((record) => ({
        ...record,
        spent: expenses.filter((entry) => entry.expenseCategory === record.name && !entry.reversed).reduce((sum, entry) => sum + entry.amount, 0),
      }));
    },
    async inUse(record) {
      const { loadExpenses } = await import("./expenses.js?build=80e509788720");
      return (await loadExpenses()).some((entry) => entry.expenseCategory === record.name);
    },
  },
};

/** Suppliers from the wishlist settings appear here too, ready to complete. */
async function bringSharedSuppliers() {
  const known = new Set((await listRecords("supplier")).map((record) => record.name.toLowerCase()));
  for (const name of sharedSupplierNames()) if (!known.has(name.toLowerCase())) await addNamedRecord("supplier", { name });
}

export async function renderMaster(box, kind) {
  const master = MASTERS[kind];
  if (kind === "supplier") await bringSharedSuppliers();
  renderDataTable(box, kind, {
    title: master.title,
    rows: await master.rows(await listRecords(kind)),
    columns: master.columns.map((column) =>
      column.key === "name" ? { ...column, html: (row) => `<strong>${escapeHtml(row.name)}</strong>` } : column,
    ),
    sort: { key: "name", dir: 1 },
    open: "editMaster",
    actions: kind === "supplier" ? (row) => `<button type="button" class="btn" data-click="paySupplier(${jsArg(row.id)})">Pay</button>` : null,
    empty: { icon: master.icon, title: "No " + master.title.toLowerCase() + " yet", note: "Use the button above to add the first one." },
  });
}

export function addMaster(kind, afterSave) {
  const master = MASTERS[kind];
  if (!requirePermission(master.can)) return;
  showFormSheet({
    title: "Add " + master.one,
    fields: master.fields,
    async save(values) {
      await checkMasterName(kind, values.name);
      const record = await addNamedRecord(kind, values);
      master.saved?.(values);
      toast(values.name + " added", "ok");
      if (afterSave) await afterSave(record);
      else await showModule();
    },
  });
}

async function checkMasterName(kind, name, id = null) {
  const twin = (await listRecords(kind)).find((record) => record.id !== id && record.name.toLowerCase() === name.toLowerCase());
  if (twin) throw new Error(name + " is already in the list");
}

async function editMaster(id) {
  const record = await getRecord(id);
  if (!record) return toast("This record was deleted", "err");
  const kind = id.split(":")[1];
  const master = MASTERS[kind];
  if (!requirePermission(master.can)) return;
  // Products and expenses keep the name itself, so a used name stays as it is.
  const nameFixed = ["brand", "expense_category"].includes(kind) && (await master.inUse(record));
  showFormSheet({
    title: record.name,
    note: nameFixed ? "The name is in use, so it cannot be changed." : "",
    fields: master.fields.map((field) => (field.name === "name" && nameFixed ? { ...field, disabled: true } : field)),
    values: record,
    async save(values) {
      await checkMasterName(kind, values.name, id);
      await saveRecord(kind, values, id);
      toast("Saved", "ok");
      await showModule();
    },
    async remove() {
      if (await master.inUse(record)) throw new Error(record.name + " is in use, so it cannot be deleted");
      await deleteRecord(id);
      await showModule();
    },
  });
}

window.editMaster = editMaster;
