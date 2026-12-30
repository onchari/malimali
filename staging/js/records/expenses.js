// Shop expenses with their categories. They are ledger entries, so Finances and
// every balance already include them.

import { escapeHtml, todayDateStr } from "../core/format.js?build=51b86018488d";
import { commit } from "../db/commit.js?build=51b86018488d";
import { dbAll } from "../db/store.js?build=51b86018488d";
import { toast } from "../ui/dom.js?build=51b86018488d";
import { refreshUI } from "../ui/refresh.js?build=51b86018488d";
import { renderDataTable } from "../ui/data-table.js?build=51b86018488d";
import { showFormSheet } from "../ui/form-sheet.js?build=51b86018488d";
import { requirePermission } from "../auth/access.js?build=51b86018488d";
import { BUSINESS_LEDGER_ACCOUNTS, BUSINESS_LEDGER_LABELS, EXPENSE_TYPES } from "../finance/ledger-config.js?build=51b86018488d";
import { isLedgerEntryReversed } from "../finance/ledger-model.js?build=51b86018488d";
import { agreeDate, enoughMoney } from "../finance/ask-money.js?build=51b86018488d";
import { MONEY_ACCOUNTS, moneyEntry } from "../finance/post-entry.js?build=51b86018488d";
import { listRecords } from "./store.js?build=51b86018488d";
import { statusBadge } from "./purchases.js?build=51b86018488d";
import { showModule } from "./pages.js?build=51b86018488d";

export async function loadExpenses() {
  const finances = await dbAll("finances");
  return finances
    .filter((entry) => EXPENSE_TYPES.includes(entry.ledgerType || entry.type) && entry.reversalOf == null)
    .map((entry) => ({
      ...entry,
      amount: Number(entry.amount) || 0,
      kind: entry.expenseCategory || BUSINESS_LEDGER_LABELS[entry.ledgerType || entry.type],
      reversed: isLedgerEntryReversed(entry, finances),
    }));
}

export async function renderExpenses(box) {
  renderDataTable(box, "expense", {
    title: "Expenses",
    rows: (await loadExpenses()).map((entry) => ({ ...entry, counted: entry.reversed ? 0 : entry.amount })),
    date: (row) => row.date,
    sort: { key: "date", dir: -1 },
    columns: [
      { key: "date", label: "Date", type: "date", value: (row) => row.date },
      { key: "kind", label: "Category", value: (row) => row.kind, html: (row) => `<strong>${escapeHtml(row.kind)}</strong>` },
      { key: "description", label: "What for", value: (row) => row.description },
      { key: "reference", label: "Reference", value: (row) => row.reference },
      { key: "account", label: "Paid from", value: (row) => BUSINESS_LEDGER_ACCOUNTS[row.account] || row.account },
      { key: "status", label: "Status", value: (row) => (row.reversed ? "Reversed" : "Paid"), html: (row) => statusBadge(row.reversed ? "Reversed" : "Paid", row.reversed ? "" : "success") },
      { key: "amount", label: "Amount", type: "money", total: true, value: (row) => row.counted },
      { key: "by", label: "By", value: (row) => row.createdBy },
    ],
    filters: [{ key: "kind", label: "Category", value: (row) => row.kind }],
    empty: { icon: "receipt", title: "No expenses yet", note: "Record rent, transport, packing and other running costs." },
  });
}

export async function addExpense() {
  if (!requirePermission("money")) return;
  const categories = (await listRecords("expense_category")).map((record) => record.name).sort();
  showFormSheet({
    title: "Add expense",
    fields: [
      { name: "category", label: "Category", type: "select", options: [["", "Shop expenses"], ["wages", "Daily wage"], ["rent", "Rent"], ...categories.map((name) => ["c:" + name, name])], hint: "Add your own under Expense categories" },
      { name: "amount", label: "Amount", type: "money", required: true },
      { name: "date", label: "Date", type: "date", value: todayDateStr(), required: true },
      { name: "account", label: "Paid from", type: "select", options: MONEY_ACCOUNTS },
      { name: "description", label: "What for", required: true },
      { name: "reference", label: "Reference", hint: "Receipt or M-Pesa code" },
    ],
    async save({ category, amount, date, account, description, reference }) {
      if (!(amount > 0)) throw new Error("Enter an amount greater than zero");
      if (!(await enoughMoney(account, amount))) throw new Error("Not saved. Check the account, or pay from another one");
      const agreed = await agreeDate(date);
      if (!agreed) return toast("Expense not saved", "");
      const own = category.startsWith("c:");
      const entry = moneyEntry(own || !category ? "expense" : category, { amount, account, description, reference, ...agreed });
      if (own) entry.expenseCategory = category.slice(2);
      await commit(["finances"], (t) => t.add("finances", entry));
      toast("Expense saved", "ok");
      await refreshUI({ list: false });
      await showModule();
    },
  });
}
