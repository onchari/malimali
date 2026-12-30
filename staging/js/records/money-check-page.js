// The Money check page: do the books agree, and what to do where they do not.

import { askYesNo } from "../ui/ask.js?build=3d98d81207b7";
import { escapeHtml, fmt, fmtN, jsArg, money, todayDateStr } from "../core/format.js?build=3d98d81207b7";
import { commit } from "../db/commit.js?build=3d98d81207b7";
import { toast } from "../ui/dom.js?build=3d98d81207b7";
import { showFormSheet } from "../ui/form-sheet.js?build=3d98d81207b7";
import { refreshUI } from "../ui/refresh.js?build=3d98d81207b7";
import { tableDate } from "../ui/data-table.js?build=3d98d81207b7";
import { once } from "../ui/once.js?build=3d98d81207b7";
import { requirePermission } from "../auth/access.js?build=3d98d81207b7";
import { cancelCustomerMoney, saveCustomerMoney } from "../customers/accounts.js?build=3d98d81207b7";
import { enoughMoney } from "../finance/ask-money.js?build=3d98d81207b7";
import { entriesBetween, loadBooks, profitOf } from "../finance/books.js?build=3d98d81207b7";
import { BUSINESS_LEDGER_ACCOUNTS } from "../finance/ledger-config.js?build=3d98d81207b7";
import { CHECKED_KIND, moneyProblems } from "../finance/money-check.js?build=3d98d81207b7";
import { effectsOf } from "../finance/ledger-model.js?build=3d98d81207b7";
import { MONEY_ACCOUNTS, moneyEntry } from "../finance/post-entry.js?build=3d98d81207b7";
import { RECORD_STORE, newRecordId, putRecord, saveRecord } from "./store.js?build=3d98d81207b7";
import { loadPurchases } from "./purchase-model.js?build=3d98d81207b7";
import { paySupplier } from "./supplier-payments.js?build=3d98d81207b7";
import { openModule, showModule } from "./pages.js?build=3d98d81207b7";

const line = (label, value, strong = false) => `<div class="list-row"><span class="list-main">${strong ? `<strong>${label}</strong>` : label}</span><span>${strong ? `<strong>${fmt(value)}</strong>` : fmt(value)}</span></div>`;
const lines = (rows) => rows.filter(([, value]) => value).map(([label, value]) => line(label, value)).join("");

function uncountedDays(books) {
  const today = todayDateStr();
  return books.days
    .filter((day) => day.status === "CLOSED" && (day.businessDate || day.business_date) < today && !day.reconciliation?.closing)
    .map((day) => day.businessDate || day.business_date)
    .sort()
    .slice(-7);
}

export async function renderMoneyCheck(box) {
  const books = await loadBooks();
  const problems = await moneyProblems(books);
  const accounts = Object.entries(BUSINESS_LEDGER_ACCOUNTS).map(([key, name]) => [key === "unassigned" ? "Money in no account" : name, books.accountBalances[key]]);
  const { sides } = books;
  const uncounted = uncountedDays(books);
  const today = todayDateStr();
  const profit = profitOf(entriesBetween(books.entries, { from: today.slice(0, 8) + "01", to: today }));
  box.innerHTML = `
    <section class="card" role="status"><h2 class="card-title">${sides.difference ? "The books do not agree" : problems.length ? "The totals agree, with " + fmtN(problems.length) + " to check" : "Everything agrees"}</h2>
      <p class="page-desc">What the shop has must equal what it owes, plus the owner's money and the profit so far.</p>
      <div class="books-sides"><div><h3>The shop has</h3>${lines([...accounts, ["Stock, at cost", money(books.stock)], ["Goods bought but not counted", books.goods], ["Owed by customers", books.customerReceivables], ["Paid to suppliers in advance", books.supplierAdvances], ["Equipment", books.equipment]])}${line("Together", sides.has, true)}</div>
      <div><h3>It came from</h3>${lines([["Owed to suppliers", books.supplierPayables], ["Customer deposits", books.customerDeposits], ["Gift cards not used yet", books.vouchers], ["Loans", books.loans], ["Tax to pay", books.taxesPayable], ["The owner's money", sides.owner], ["Profit after costs", sides.profit]])}${line("Together", money(sides.owes + sides.owner + sides.profit), true)}</div></div>
      ${books.unknownStockCostCount ? `<p class="page-desc">${fmtN(books.unknownStockCostCount)} pieces in stock have no known buying price, so they are not in these figures. Type their price on the item.</p>` : ""}</section>
    <section class="card"><h2 class="card-title">To check</h2>${
      problems.length
        ? problems
            .map(
              (problem) => `<div class="check-row"><div class="list-main"><strong>${escapeHtml(problem.title)}</strong><small>${escapeHtml(problem.why)}</small></div><div class="check-actions">${problem.actions
                .map(([label, ...call]) => `<button type="button" class="btn" data-click="solveMoneyProblem(${call.map(jsArg).join(", ")})">${escapeHtml(label)}</button>`)
                .join("")}</div></div>`,
            )
            .join("")
        : '<div class="empty-state"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><strong>Nothing to check</strong><span>Every total agrees with the records behind it.</span></div>'
    }</section>
    ${uncounted.length ? `<section class="card"><h2 class="card-title">Days closed without counting the money</h2><p>${uncounted.map((date) => escapeHtml(tableDate(date))).join(", ")}</p><p class="page-desc">The next opening count shows if anything was short.</p></section>` : ""}
    <section class="card"><h2 class="card-title">Profit this month</h2>${line("Sales", profit.sales)}${line("What the goods cost", -profit.cost)}${line("Profit on sales", profit.onSales, true)}${lines([["Other income", profit.otherIncome], ["Expenses, wages, rent and interest", profit.expenses], ["Stock lost, used or found", profit.stock], ["Debts that will not be paid", profit.badDebt], ["Money short or over at counts", profit.counts], ["Other", profit.other]])}${line("Profit after costs", profit.afterCosts, true)}</section>`;
}

const done = async (message) => {
  toast(message, "ok");
  await refreshUI({ list: false });
  await showModule();
};
const markChecked = (about) => saveRecord(CHECKED_KIND, { about });

function chooseAccount({ title, note, save }) {
  showFormSheet({
    title,
    note,
    fields: [{ name: "account", label: "Account", type: "select", options: MONEY_ACCOUNTS }],
    save: async ({ account }) => save(account),
  });
}

const SOLUTIONS = {
  async "accept-stock"() {
    const { unexplainedStock: value } = await loadBooks();
    if (!value || !(await askYesNo("Record " + fmt(Math.abs(value)) + " as stock " + (value > 0 ? "found" : "lost") + " today?"))) return;
    const entry = moneyEntry("stock_count_adjustment", { amount: Math.abs(value), account: "unassigned", description: "Stock change accepted in Money check" });
    entry.adjustmentDirection = value > 0 ? "in" : "out";
    entry.accountingEffects = effectsOf({ stock: value, income: Math.max(0, value), expenses: Math.max(0, -value) });
    await commit(["finances"], (t) => t.add("finances", entry));
    await done("Recorded");
  },
  account(source, id) {
    const store = { sale: "sales", customer_payment: "customer_txns" }[source] || "finances";
    chooseAccount({
      title: "Which account?",
      note: "The record keeps what was typed. Only the account is added.",
      async save(account) {
        await commit([store, RECORD_STORE], async (t) => {
          const record = await t.get(store, Number(id));
          if (!record) throw new Error("This record is gone");
          if (store === "customer_txns") record.paymentMethod = account;
          else record.moneyAccount = account;
          await t.put(store, record);
          await putRecord(t, { id: newRecordId("salelog"), action: "account", item: record.itemName || record.description || record.customerName || "", receipt: record.receiptId || record.fbId, reason: "Account set to " + BUSINESS_LEDGER_ACCOUNTS[account] });
        });
        await done("Account saved");
      },
    });
  },
  async keep(key) {
    await markChecked(key);
    await done("Saved");
  },
  "give-back"(customerId, amount, key) {
    if (!(Number(amount) > 0)) return toast("Their deposit is used already", "err");
    chooseAccount({
      title: "Give back " + fmt(amount),
      note: "",
      async save(account) {
        if (!(await enoughMoney(account, amount))) throw new Error("Not saved. Choose another account");
        await saveCustomerMoney(customerId, { type: "deposit_refund", amount: Number(amount), paymentMethod: account, note: "Paid too much" });
        await markChecked(key);
        await done("Saved");
      },
    });
  },
  async cancel(customerId, key) {
    if (!(await askYesNo("Cancel this payment? Use this only when the money came once and was recorded twice."))) return;
    await cancelCustomerMoney(customerId, key, "Recorded twice");
    await done("One payment cancelled");
  },
  purchase: (id) => openModule("purchase", id),
  pay: () => paySupplier("none"),
  async "use-payment"() {
    const [books, purchases] = await Promise.all([loadBooks(), loadPurchases()]);
    const spare = money(purchases.reduce((sum, purchase) => sum + purchase.due - purchase.over, 0) - books.supplierPayables);
    const open = purchases.filter((purchase) => purchase.due > 0);
    if (!(spare > 0) || !open.length) return toast("No purchase is waiting for a payment", "");
    showFormSheet({
      title: "Which purchase was it for?",
      note: fmt(spare) + " was paid without saying for what. No money moves now.",
      fields: [{ name: "purchase", label: "Purchase", type: "select", options: open.map((purchase) => [purchase.id, purchase.ref + ", " + purchase.supplierName + ", " + fmt(purchase.due)]) }],
      async save({ purchase: id }) {
        const purchase = open.find((entry) => entry.id === id);
        const amount = Math.min(spare, purchase.due);
        // The money left the account back then, so this pair only gives it a purchase.
        const pair = (extra, sign) => ({ ...moneyEntry("supplier_payment", { amount, account: "unassigned", description: "Older payment used for " + purchase.ref, ...extra }), accountingEffects: effectsOf({ supplierPayables: sign * amount }) });
        await commit(["finances"], async (t) => {
          await t.add("finances", pair({ purchaseId: id, supplierId: purchase.supplierId, party: purchase.supplierName }, -1));
          await t.add("finances", pair({}, 1));
        });
        await done("Saved");
      },
    });
  },
  async "goods-used"() {
    const { goods } = await loadBooks();
    if (!(goods > 0) || !(await askYesNo("Take " + fmt(goods) + " of goods off as sold or used? It lowers the profit after costs."))) return;
    await commit(["finances"], (t) => t.add("finances", moneyEntry("goods_used", { amount: goods, account: "unassigned" })));
    await done("Recorded");
  },
};

window.solveMoneyProblem = once(async function (what, ...args) {
  if (!requirePermission("money")) return;
  try {
    await SOLUTIONS[what](...args);
  } catch (error) {
    console.error("[money-check]", error);
    toast(error.message, "err");
  }
});
