// The money rules, run on the app's own modules with a small database in memory.
// Every event must keep both sides of the books equal, to the cent.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import "./helpers/browser-stub.mjs";

globalThis.IDBKeyRange ??= { bound: (from, to) => ({ from, to }) };
const { createMemoryDb } = createRequire(import.meta.url)("./helpers/memory-db.js");
const { setDb, watchChanges } = await import("../js/db/connection.js");
const { dbAll, dbGet } = await import("../js/db/store.js");
const { commit } = await import("../js/db/commit.js");
const { kenyaDate, money, todayDateStr } = await import("../js/core/format.js");
const { loadBooks, moneyBetween, profitOf, startBooks, stockValueOn } = await import("../js/finance/books.js");
const { businessLedgerEffects, twoSides } = await import("../js/finance/ledger-model.js");
const { BUSINESS_LEDGER_LABELS } = await import("../js/finance/ledger-config.js");
const { businessLedgerSummary } = await import("../js/finance/ledger-summary.js");
const { changedFigures, moneyProblems } = await import("../js/finance/money-check.js");
const { moneyEntry } = await import("../js/finance/post-entry.js");
const { cancelCustomerMoney, loadCustomers, saveCustomerMoney } = await import("../js/customers/accounts.js");
const { dayMoney, missingTransfer, pool } = await import("../js/day/day-money.js");
const { dayProfitText } = await import("../js/day/reconciliation.js");
const { createItem, receiveStock, saveEditedStock, saveFootwear } = await import("../js/inventory/stock-transactions.js");
const { shareOut } = await import("../js/inventory/stock-worth.js");
const { debtWithoutInvoice, loadInvoices } = await import("../js/records/invoices.js");
const { landedLines, loadPurchases, splitReturn } = await import("../js/records/purchase-model.js");
const { loadUnpaid } = await import("../js/records/sale-pages.js");
const { saveSupplierPayment, unnamedSupplierDebt } = await import("../js/records/supplier-payments.js");
const { editedPayments } = await import("../js/sales/sale-amounts.js");
const { putRecord } = await import("../js/records/store.js");
const { editSaleRecord, refundSaleRecord, saveCheckout, salesWithoutCost, undoRefundRecord, useCostForSales, voidSaleRecord } = await import("../js/sales/transactions.js");

const TODAY = todayDateStr();
const dayBefore = (days) => new Date(Date.parse(TODAY) - days * 86400000).toISOString().slice(0, 10);
const item = (id, more = {}) => ({ id, fbId: "itm_" + id, code: "P" + id, name: "Item " + id, type: "General", buyPrice: 60, sellPrice: 100, qty: 50, stockBase: { qty: 50, at: { wall: 1, counter: 0, clientId: "" } }, ...more });
const ANN = { customerId: "C1", name: "Ann" };
const SUP = { id: "rec:supplier:sup", name: "Sup" };

function shop(seed = {}) {
  const db = createMemoryDb({ items: [item(1), item(2)], shoe_sizes: [], stock_moves: [], sales: [], wishlist: [], business_days: [], finances: [], customers: [{ id: 1, fbId: "c1", ...ANN }], customer_txns: [], app_settings: [], ...seed }, {});
  const open = db.transaction.bind(db);
  db.transaction = (...args) => {
    const tx = Object.assign(open(...args), { addEventListener: (_, run) => setImmediate(run) });
    const store = tx.objectStore;
    // The records of one kind, as the real database gives them for a key range.
    tx.objectStore = (name) => {
      const found = store(name);
      const all = found.getAll;
      found.getAll = (range) => {
        const request = all();
        if (range?.from) {
          const run = request;
          let done;
          Object.defineProperty(run, "onsuccess", { get: () => done && (() => ((run.result = run.result.filter((row) => row.id >= range.from && row.id <= range.to)), done({ target: run }))), set(value) { done = value; } });
        }
        return request;
      };
      return found;
    };
    return tx;
  };
  setDb(watchChanges(db));
  return db;
}

const line = (id, qty = 1, more = {}) => ({ itemId: id, sizeId: null, name: "Item " + id, qty, price: 100, listPrice: 100, buyPrice: null, ...more });
const sell = (lines, method, more = {}) => saveCheckout(lines, { payments: [{ method, amount: lines.reduce((sum, entry) => sum + entry.qty * entry.price, 0) }], businessDate: TODAY, ...more });
const post = (type, amount, more = {}) => commit(["finances"], (t) => t.add("finances", moneyEntry(type, { amount, ...more })));
let tick = 0;
const count = (step, cash, till = 0, mpesa = 0, more = {}) =>
  commit(["app_settings"], (t) => putRecord(t, { id: "rec:moneycount:" + ++tick, step, date: TODAY, cash, till, mpesa, at: new Date().toISOString(), createdAt: new Date().toISOString(), ...more }));
const wait = () => new Promise((resolve) => setTimeout(resolve, 3));
const customer = async () => (await loadCustomers())[0];

/** Both sides equal, and the start of the books known: nothing moved without a record. */
async function agree(message = "") {
  const books = await loadBooks();
  assert.equal(books.sides.difference, 0, message + ": the two sides");
  assert.equal(books.unexplainedStock, 0, message + ": stock without a record");
  return books;
}

async function start(seed) {
  const db = shop(seed);
  await startBooks();
  return db;
}

test("every kind of entry has two equal sides", () => {
  for (const type of Object.keys(BUSINESS_LEDGER_LABELS))
    for (const way of ["in", "out"]) {
      const effects = businessLedgerEffects(type, 100, way);
      if (effects) assert.equal(twoSides(effects).difference, 0, type + " " + way);
    }
});

const buyOnCredit = (qty = 10, unitBuy = 60) => receiveStock({ itemId: 1, lines: [{ sizeId: null, qty, unitBuy }], source: "credit", supplier: SUP });

// What each event changes: [cash, stock, customers owe, deposits, owed to suppliers, owner, profit]
const EVENTS = [
  ["cash sale", () => sell([line(1)], "cash"), [100, -60, 0, 0, 0, 0, 40]],
  ["credit sale", () => sell([line(1)], "credit", { customer: ANN }), [0, -60, 100, 0, 0, 0, 40]],
  ["expense", () => post("expense", 500), [-500, 0, 0, 0, 0, 0, -500]],
  ["loan interest", () => post("loan_interest", 50), [-50, 0, 0, 0, 0, 0, -50]],
  ["owner puts money in", () => post("injection", 1000), [1000, 0, 0, 0, 0, 1000, 0]],
  ["owner takes money", () => post("withdrawal", 300), [-300, 0, 0, 0, 0, -300, 0]],
  ["first money typed in", () => post("opening_balance", 1000), [1000, 0, 0, 0, 0, 1000, 0]],
  ["customer deposit", () => saveCustomerMoney("C1", { type: "deposit", amount: 200, paymentMethod: "cash" }), [200, 0, 0, 200, 0, 0, 0]],
  ["restock paid now", () => receiveStock({ itemId: 1, lines: [{ sizeId: null, qty: 10, unitBuy: 70 }], source: "cash" }), [-700, 700, 0, 0, 0, 0, 0]],
  ["restock on credit", () => buyOnCredit(), [0, 600, 0, 0, 600, 0, 0]],
  ["count finds 10 fewer", () => commit(["items", "shoe_sizes", "stock_moves"], async (t) => t.count({ item: await t.get("items", 1), qty: 40, actor: "x" })), [0, -600, 0, 0, 0, 0, -600]],
  ["form: 10 damaged", () => saveEditedStock({ itemId: 1, shownQty: 50, newQty: 40, source: "damaged", apply() {} }), [0, -600, 0, 0, 0, 0, -600]],
  ["form: buying price was wrong", () => saveEditedStock({ itemId: 1, shownQty: 50, newQty: 50, costChange: "mistake", apply: (target) => (target.buyPrice = 90) }), [0, 1500, 0, 0, 0, 0, 1500]],
  ["form: new buying price from now on", () => saveEditedStock({ itemId: 1, shownQty: 50, newQty: 50, costChange: "new", apply: (target) => (target.buyPrice = 90) }), [0, 0, 0, 0, 0, 0, 0]],
  ["unknown item sold, 5 were on the shelf", () => sell([{ itemId: null, sizeId: null, name: "New thing", qty: 1, price: 100, listPrice: null, buyPrice: 60, addToInventory: true, isRecord: false, stockQty: 5 }], "cash"), [100, 240, 0, 0, 0, 300, 40]],
  ["new item already in the shop", () => createItem({ code: "NEW", name: "New", buyPrice: 20, sellPrice: 30 }, { qty: 5, source: "owned" }), [0, 100, 0, 0, 0, 100, 0]],
];
for (const [name, run, [cash, stock, owe, held, suppliers, owner, profit]] of EVENTS)
  test("event: " + name, async () => {
    await start();
    const before = await agree();
    await run();
    const after = await agree(name);
    const change = (read) => money(read(after) - read(before));
    assert.deepEqual(
      [change((b) => b.accountBalances.cash), change((b) => b.stockValue), change((b) => b.customerReceivables), change((b) => b.customerDeposits), change((b) => b.supplierPayables), change((b) => b.ownerEquity), change((b) => b.sides.profit)],
      [cash, stock, owe, held, suppliers, owner, profit],
    );
  });

test("A1: money taken before the count is counted once", async () => {
  await start();
  await sell([line(1)], "cash");
  await wait();
  await count("opening", 5100);
  assert.equal((await agree()).currentBalance, 5100);
  await wait();
  await sell([line(1)], "cash");
  assert.equal((await agree()).currentBalance, 5200);
});

test("A2: missing money is recorded, once, with its reason", async () => {
  await start({ business_days: [{ id: 1, businessDate: dayBefore(1), reconciliation: { opening: { cash: 5000, till: 0, mpesa: 0 } } }] });
  await post("injection", 1000, { date: dayBefore(1) });
  assert.equal((await loadBooks()).currentBalance, 6000);
  await count("opening", 4000, 0, 0, { reason: "Paid the watchman" });
  let books = await agree();
  assert.equal(books.currentBalance, 4000);
  const [short] = books.entries.filter((entry) => entry.source === "count");
  assert.deepEqual([short.label, short.amount, short.description, books.expenses], ["Money short", 2000, "Paid the watchman", 2000]);
  // The count is corrected: the entry follows it and is not doubled.
  const [, made] = books.counts;
  await wait();
  await count("opening", 5500, 0, 0, { at: new Date(made.at).toISOString(), reason: "Counted again" });
  books = await agree();
  assert.deepEqual([books.currentBalance, books.expenses], [5500, 500]);
});

test("A2: a sale from another phone that arrives late lowers the shortage", async () => {
  await start();
  await count("opening", 1000);
  await wait();
  const sold = new Date().toISOString();
  await wait();
  await count("closing", 1100);
  assert.equal((await loadBooks()).countDifference, 100);
  await commit(["sales"], (t) => t.add("sales", { fbId: "late", itemId: null, isRecord: true, itemName: "x", qty: 1, revenue: 100, actualPrice: 100, buyPrice: 60, profit: 40, paymentMethod: "cash", businessDate: TODAY, date: sold }));
  const books = await loadBooks();
  assert.deepEqual([books.countDifference, books.currentBalance], [0, 1100]);
});

test("A3: money that leaves today lowers the balance, whatever date it is for", async () => {
  await start();
  await count("opening", 5000);
  await wait();
  await post("expense", 1000, { date: dayBefore(1), movedAt: new Date().toISOString() });
  assert.equal((await agree()).currentBalance, 4000);
  await post("expense", 1000, { date: dayBefore(1) }); // It was gone before the count.
  assert.equal((await agree()).currentBalance, 4000);
});

test("A5: start + in − out ± counts = end, for every period and account", async () => {
  await start({ finances: [{ id: 1, ...moneyEntry("injection", { amount: 9000 }), date: "2026-01-05", createdAt: "2026-01-05T09:00:00.000Z" }] });
  await count("opening", 5000);
  await wait();
  await sell([line(1)], "cash");
  await post("expense", 30);
  const books = await agree();
  for (const from of [null, "2026-01-01", dayBefore(3), TODAY]) {
    const flow = businessLedgerSummary(books, { from, to: null }, TODAY).flow;
    assert.equal(money(flow.start + flow.in - flow.out + flow.counts), flow.end, "from " + from);
    assert.equal(flow.end, 5070);
  }
  assert.deepEqual(moneyBetween(books.entries, { from: TODAY, to: TODAY }), { start: 5000, in: 100, out: 30, counts: 0, end: 5070 });
});

test("B1, B2: a debt paid on two phones is one deposit everywhere, and does not pay the next invoice", async () => {
  await start();
  await sell([line(1)], "credit", { customer: ANN });
  await wait();
  const pay = (fbId) => commit(["customer_txns"], (t) => t.add("customer_txns", { ...ANN, fbId, type: "payment", amount: 100, paymentMethod: "cash", date: TODAY, createdAt: new Date().toISOString() }));
  await pay("one");
  await wait();
  await pay("two");
  let books = await agree();
  assert.deepEqual([(await customer()).owes, (await customer()).deposit, books.customerReceivables, books.customerDeposits], [0, 100, 0, 100]);
  const [problem] = await moneyProblems(books);
  assert.match(problem.title, /paid KES 100 more/);
  assert.equal(problem.actions.length, 3);
  await saveCustomerMoney("C1", { type: "deposit_refund", amount: 100, paymentMethod: "cash" });
  await wait();
  await sell([line(1)], "credit", { customer: ANN });
  books = await agree();
  const owed = (rows) => rows.reduce((sum, row) => sum + row.due, 0);
  assert.deepEqual([(await customer()).owes, owed(await loadInvoices()), owed(await loadUnpaid()), books.customerReceivables, books.customerDeposits], [100, 100, 100, 100, 0]);
});

test("B2: the limit is checked while saving", async () => {
  await start();
  await sell([line(1)], "credit", { customer: ANN });
  const pay = () => saveCustomerMoney("C1", { type: "payment", amount: 100, paymentMethod: "cash" });
  await pay();
  await assert.rejects(pay(), /only owe KES 0/);
});

test("B8, B9: a deposit pays a debt on request, and a wrong payment can be cancelled", async () => {
  await start();
  await saveCustomerMoney("C1", { type: "deposit", amount: 500, paymentMethod: "cash" });
  await wait();
  await sell([line(1)], "credit", { customer: ANN });
  await wait();
  await saveCustomerMoney("C1", { type: "deposit_used", amount: 100 });
  let books = await agree();
  assert.deepEqual([(await customer()).owes, (await customer()).deposit, books.accountBalances.cash], [0, 400, 500]);
  const key = (await customer()).rows.at(-1).key;
  await wait();
  await cancelCustomerMoney("C1", key, "Wrong customer");
  await assert.rejects(cancelCustomerMoney("C1", key, "again"), /already cancelled/);
  assert.deepEqual([(await customer()).owes, (await customer()).deposit], [100, 500]);
  await wait();
  await cancelCustomerMoney("C1", (await customer()).rows[0].key, "Never received");
  books = await agree();
  assert.deepEqual([(await customer()).owes, (await customer()).deposit, books.accountBalances.cash], [100, 0, 0]);
});

test("B7: a debt from the older customer page is owed everywhere, and is no profit", async () => {
  await start({ customer_txns: [{ id: 1, fbId: "old", customerId: "C1", type: "item", totalValue: 500, itemName: "Old", createdAt: "2026-01-01T08:00:00Z" }] });
  const books = await agree();
  assert.deepEqual([books.customerReceivables, books.sides.profit, (await loadUnpaid())[0].due], [500, 0, 500]);
  assert.equal((await debtWithoutInvoice(await loadInvoices())).length, 1);
  assert.deepEqual(changedFigures(books).map((row) => row.name), ["Customers owe the shop", "Net business position"]);
});

test("B3: goods that were never paid for bring no money back", () => {
  assert.deepEqual(splitReturn(240, { due: 240, paid: 0, refunded: 0 }), { offDebt: 240, back: 0 });
  assert.deepEqual(splitReturn(240, { due: 140, paid: 100, refunded: 0 }), { offDebt: 140, back: 100 });
  assert.deepEqual(splitReturn(240, { due: 0, paid: 240, refunded: 200 }), { offDebt: 0, back: 40 });
});

test("B4, B6: paying a supplier pays the oldest purchase, and the rest is an advance", async () => {
  await start();
  await buyOnCredit(10);
  await wait();
  await buyOnCredit(5);
  let purchases = await loadPurchases();
  assert.deepEqual(purchases.map((purchase) => purchase.due).sort(), [300, 600]);
  await saveSupplierPayment({ supplier: SUP, amount: 700, account: "cash" });
  purchases = await loadPurchases();
  assert.deepEqual(purchases.map((purchase) => [purchase.total, purchase.due]).sort((a, b) => a[0] - b[0]), [[300, 200], [600, 0]]);
  await saveSupplierPayment({ supplier: SUP, amount: 250, account: "cash" });
  let books = await agree();
  assert.deepEqual([books.supplierPayables, books.supplierAdvances, books.accountBalances.cash, await unnamedSupplierDebt()], [0, 50, -950, 0]);
  await buyOnCredit(1);
  const [open] = (await loadPurchases()).filter((purchase) => purchase.due);
  await assert.rejects(saveSupplierPayment({ supplier: SUP, purchaseId: open.id, amount: 60, account: "advance" }), /advance is only KES 50/);
  await saveSupplierPayment({ supplier: SUP, purchaseId: open.id, amount: 50, account: "advance" });
  books = await agree();
  assert.deepEqual([books.supplierPayables, books.supplierAdvances, books.accountBalances.cash], [10, 0, -950]);
  await assert.rejects(receiveStock({ itemId: 1, lines: [{ sizeId: null, qty: 1, unitBuy: 5 }], source: "credit" }), /Choose the supplier/);
});

test("C4, C5: a cost nobody knows is never guessed, and old sales keep theirs", async () => {
  await start({ items: [item(1, { buyPrice: null, qty: 10, stockBase: { qty: 10, at: { wall: 1, counter: 0, clientId: "" } } }), item(2)] });
  await sell([line(1)], "cash");
  let books = await agree();
  assert.deepEqual([books.expenses, books.unknownStockCostCount], [0, 9]);
  await receiveStock({ itemId: 1, lines: [{ sizeId: null, qty: 1, unitBuy: 500 }], source: "cash" });
  books = await agree();
  assert.equal(books.stockValue, 3000 + 500, "item 2 has 50 pieces at 60");
  const { learned } = await saveEditedStock({ itemId: 1, shownQty: 10, newQty: 10, costChange: "new", apply: (target) => (target.buyPrice = 80) });
  assert.equal(learned, true);
  books = await agree();
  assert.deepEqual([books.stockValue, books.expenses, books.unknownStockCostCount], [3000 + 500 + 9 * 80, 0, 0], "the old sale did not change by itself");
  const sales = await salesWithoutCost(1);
  assert.equal(sales.length, 1);
  await useCostForSales(sales.map((sale) => sale.id), 80);
  books = await agree();
  assert.deepEqual([books.expenses, (await dbAll("sales"))[0].profit, books.stockValue], [80, 20, 3000 + 500 + 720]);
});

test("C6: every page has the same profit", async () => {
  await start();
  await sell([line(1)], "credit", { customer: ANN });
  await wait();
  await saveCustomerMoney("C1", { type: "write_off", amount: 100 });
  let profit = profitOf((await agree()).entries);
  assert.deepEqual([profit.onSales, profit.badDebt, profit.afterCosts], [40, -100, -60]);
  assert.deepEqual(dayProfitText(await loadBooks(), TODAY), { onSales: "KES 40", afterCosts: "−KES 60" });
  await start({ items: [item(1), item(2, { isRecord: true, qty: 0 })] });
  await sell([line(2)], "cash");
  profit = profitOf((await agree()).entries);
  assert.deepEqual([profit.onSales, profit.afterCosts], [40, 40]);
});

test("C7: no cent is lost to rounding", async () => {
  await start();
  await receiveStock({ itemId: 1, lines: [{ sizeId: null, qty: 3, unitBuy: 70 }], source: "cash" });
  let books = await agree();
  assert.equal(books.stockValue, 3000 + 3000 + 210);
  for (let i = 0; i < 53; i++) await sell([line(1)], "cash");
  books = await agree();
  assert.equal(books.stockValue, 3000, "the last piece takes what is left");
  assert.equal(profitOf(books.entries).cost, 3210);
  const purchase = { lines: [{ qty: 3, price: 100 }, { qty: 7, price: 33 }], discount: 0, delivery: 100 };
  assert.equal(money(landedLines(purchase).reduce((sum, row) => sum + row.value, 0)), 631);
  assert.deepEqual(shareOut(100, [1, 1, 1]), [33.33, 33.34, 33.33]);
});

test("C8: an older stock value is known since the books started, and never guessed before", async () => {
  await start();
  const books = await loadBooks();
  assert.equal(stockValueOn(books, dayBefore(5)), null);
  assert.equal(businessLedgerSummary(books, { from: null, to: dayBefore(5) }, TODAY).position, null);
  assert.equal(stockValueOn(books, TODAY), 6000);
});

test("C9: supplier transport and discounts do not stay in the net position", async () => {
  await start();
  const before = (await loadBooks()).netBusinessPosition;
  await post("supplier_freight", 1000);
  assert.equal(money((await agree()).netBusinessPosition - before), -1000);
});

test("D1, D5, D6, D7: the day shows each kind of money, each account, and what came after the count", async () => {
  await start();
  await count("opening", 1000, 500, 0);
  await wait();
  await sell([line(1)], "cash");
  await sell([line(1)], "credit", { customer: ANN });
  await wait();
  await saveCustomerMoney("C1", { type: "payment", amount: 100, paymentMethod: "cash" });
  await post("expense", 700, { account: "bank" });
  await wait();
  await count("closing", 1000, 700, 0, { reason: "?" });
  await wait();
  await sell([line(1)], "cash");
  const day = dayMoney(await agree(), TODAY);
  assert.deepEqual(day.lines.map((entry) => [entry.label, entry.amounts.cash, entry.amounts.bank]), [["Sales", 200, 0], ["Customers paid their debt", 100, 0], ["Expenses, wages and rent", 0, -700]]);
  assert.deepEqual(day.closing.difference, { cash: -200, mpesa: 0, till: 200 });
  assert.deepEqual(missingTransfer(day.closing.difference), { from: "cash", to: "till", amount: 200 });
  assert.equal(pool(day.since), 100);
  assert.equal(pool(day.end), 1800);
});

test("E1: goods exchanged for goods are no money in or out", async () => {
  await start();
  const first = await sell([line(1)], "cash");
  await sell([line(2)], "cash", { payments: [], exchange: { lines: [{ saleId: first.sales[0].id, qty: 1 }], amount: 100, method: "cash", reason: "x", returnToStock: true } });
  let books = await agree();
  assert.deepEqual([books.moneyIn, books.moneyOut, books.currentBalance], [100, 0, 100]);
  // The price goes up afterwards. Version 2.4 added that to the goods' part.
  const sale = (await dbAll("sales")).at(-1);
  assert.deepEqual(editedPayments(sale, 120, "split", "cash"), [{ method: "cash", amount: 100, exchange: true }, { method: "cash", amount: 20 }]);
  await commit(["sales"], (t) => t.put("sales", { ...sale, revenue: 120, profit: 60, paymentBreakdown: [{ method: "cash", amount: 120, exchange: true }] }));
  books = await agree();
  assert.deepEqual([books.moneyIn, books.moneyOut, books.currentBalance], [120, 0, 120]);
});

test("E3: money in no account is listed until somebody says where it is", async () => {
  await start();
  await commit(["sales"], (t) => t.add("sales", { fbId: "q", itemId: null, isRecord: true, itemName: "x", qty: 1, revenue: 100, actualPrice: 100, buyPrice: 0, cost: 0, profit: 100, paymentMethod: "pochi", businessDate: TODAY, date: new Date().toISOString() }));
  let books = await agree();
  assert.equal(books.accountBalances.unassigned, 100);
  assert.match((await moneyProblems(books))[0].title, /in no account/);
  await commit(["sales"], async (t) => t.put("sales", { ...(await t.get("sales", 1)), moneyAccount: "mpesa" }));
  books = await agree();
  assert.deepEqual([books.accountBalances.mpesa, (await moneyProblems(books)).length], [100, 0]);
});

test("moving money between own accounts changes only them, and the bank stays apart", async () => {
  await start();
  await post("injection", 1000);
  await post("account_transfer", 400, { fromAccount: "cash", toAccount: "mpesa" });
  await post("account_transfer", 100, { fromAccount: "cash", toAccount: "bank" });
  const books = await agree();
  assert.deepEqual([books.accountBalances.cash, books.accountBalances.mpesa, books.accountBalances.bank, books.currentBalance, books.moneyIn, books.moneyOut], [500, 400, 100, 900, 1000, 100]);
});

test("a sale keeps whether its item was counted, whatever the item is now", async () => {
  await start({ items: [item(1, { isRecord: true })], sales: [{ id: 1, fbId: "a", itemId: 1, isRecord: false, qty: 1, revenue: 100, buyPrice: 60, profit: 40, paymentMethod: "cash", businessDate: TODAY, date: new Date().toISOString() }] });
  const books = await agree();
  assert.deepEqual([books.goods, books.expenses], [0, 60]);
});

test("a day counted with an older version keeps its meaning: the start of that day", async () => {
  await start({ business_days: [{ id: 1, businessDate: dayBefore(2), reconciliation: { opening: { cash: 700, till: 0, mpesa: 50 } } }, { id: 2, businessDate: TODAY, reconciliation: { opening: { cash: 500, till: 0, mpesa: 0 } } }] });
  await sell([line(1)], "cash");
  await post("expense", 30, { date: dayBefore(1) });
  const books = await agree();
  assert.deepEqual([books.currentBalance, books.accountBalances.cash], [600, 600]);
  assert.equal(books.income - books.expenses, 100 - 60 - 30, "older differences are not called a loss");
});

test("E7: a moment before 3 a.m. belongs to its Kenyan date", () => {
  assert.equal(kenyaDate("2026-12-27T22:30:00.000Z"), "2026-12-28");
  assert.equal(kenyaDate(""), "");
});

test("phones with version 2.4 beside this one: their sales, restocks and counts are understood", async () => {
  await start();
  const at = { wall: Date.now(), counter: 0, clientId: "old" };
  const now = new Date().toISOString();
  await commit(["sales", "stock_moves"], async (t) => {
    await t.add("sales", { fbId: "s24", itemId: 1, qty: 2, revenue: 200, actualPrice: 100, buyPrice: 60, profit: 80, paymentMethod: "cash", businessDate: TODAY, date: now });
    await t.put("stock_moves", { id: "m24", fbId: "m24", itemId: "1", sizeId: null, delta: -2, reason: "sale", saleFbId: "s24", createdAt: now, at });
  });
  await commit(["finances", "stock_moves"], async (t) => {
    await t.add("finances", { fbId: "f24", type: "stock_purchase", amount: 600, account: "cash", itemCode: "P1", auto: true, date: TODAY, createdAt: now });
    await t.put("stock_moves", { id: "r24", fbId: "r24", itemId: "1", sizeId: null, delta: 10, unitCost: 60, reason: "receive", createdAt: now, at: { ...at, counter: 1 } });
  });
  const books = await agree("beside 2.4");
  assert.equal(books.stockValue, 6000 - 120 + 600);
  assert.equal(books.currentBalance, -400);
});

test("stock restocked with an older version keeps the value it had there", async () => {
  const at = { wall: 5, counter: 0, clientId: "old" };
  await start({ items: [item(1, { buyPrice: 60.54, qty: 53 }), item(2)], stock_moves: [{ id: "r", fbId: "r", itemId: "1", sizeId: null, delta: 3, unitCost: 70, reason: "receive", createdAt: "2026-01-01T00:00:00Z", at }] });
  assert.equal((await agree()).stockValue, money(53 * 60.54) + 3000);
  await receiveStock({ itemId: 1, lines: [{ sizeId: null, qty: 10, unitBuy: 90 }], source: "cash" });
  assert.equal((await agree()).stockValue, money(53 * 60.54 + 900) + 3000);
});

test("a thousand mixed events keep the books equal to the cent", async () => {
  let seed = 20261228;
  const random = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  await start({ items: [item(1), item(2), item(3, { buyPrice: null }), item(4, { isRecord: true, qty: 0, buyPrice: 45 })] });
  await saveFootwear({ product: { code: "SHOE", name: "Shoe", type: "Shoes" }, rows: [{ size: 40, qty: 9, buy: 333.33, sell: 500 }, { size: 41, qty: 7, buy: 410, sell: 500 }], source: "owned" });
  const shoe = (await dbAll("items")).at(-1);
  const pick = (list) => list[random(list.length)];
  const METHODS = ["cash", "mpesa", "till", "credit"];
  const price = () => (1 + random(30000)) / 100;
  const tries = {
    async sale() {
      const id = 1 + random(4);
      const qty = 1 + random(4);
      const each = price() + 1;
      const method = pick(METHODS);
      await saveCheckout([line(id, qty, { price: money(each), listPrice: money(each) }), line(2, 1, { price: 33.33 })], { payments: split(money(qty * money(each)) + 33.33, method), customer: ANN, businessDate: TODAY });
    },
    async shoe() {
      const size = pick((await dbAll("shoe_sizes")).filter((row) => row.itemId === shoe.id));
      await saveCheckout([{ ...line(shoe.id, 1 + random(2)), sizeId: size.id }].map((row) => ({ ...row, price: 500 })), { payments: [], businessDate: TODAY }).catch(async () => {
        const qty = 1;
        await saveCheckout([{ ...line(shoe.id, qty), sizeId: size.id, price: 500 }], { payments: [{ method: "cash", amount: 500 }], businessDate: TODAY });
      });
    },
    async restock() {
      const source = pick(["cash", "bank", "owned", "credit"]);
      await receiveStock({ itemId: 1 + random(3), lines: [{ sizeId: null, qty: 1 + random(9), unitBuy: random(5) ? price() : 0 }], source, supplier: SUP });
    },
    async edit() {
      const target = await dbGet("items", 1 + random(3));
      const newQty = Math.max(0, target.qty + random(7) - 3);
      const cost = price();
      await saveEditedStock({ itemId: target.id, shownQty: target.qty, newQty, source: newQty > target.qty ? pick(["count", "cash", "mistake"]) : pick(["count", "damaged", "lost", "used"]), costChange: pick(["new", "mistake"]), apply: (row) => random(2) && (row.buyPrice = cost) });
    },
    async count() {
      await commit(["items", "shoe_sizes", "stock_moves"], async (t) => t.count({ item: await t.get("items", 1 + random(3)), qty: random(60), actor: "x" }));
    },
    async refund() {
      const sale = pick((await dbAll("sales")).filter((row) => !row.refundOf));
      if (sale) await refundSaleRecord(sale.id, { qty: 1, paymentMethod: pick(["cash", "mpesa"]), returnToStock: !!random(3) });
    },
    async undo() {
      const refund = pick((await dbAll("sales")).filter((row) => row.refundOf && row.qty < 0));
      if (refund && random(4) === 0) await undoRefundRecord(refund.id);
    },
    async void() {
      const sale = pick(await dbAll("sales"));
      if (sale) await voidSaleRecord(sale.id);
    },
    async change() {
      const sale = pick((await dbAll("sales")).filter((row) => !row.refundOf && !row.paymentBreakdown));
      if (!sale) return;
      const qty = 1 + random(4);
      const each = price() + 1;
      await editSaleRecord(sale.id, { qty, price: money(each), payments: [{ method: sale.paymentMethod, amount: money(qty * money(each)) }], reason: "x" });
    },
    async customer() {
      const type = pick(["payment", "deposit", "deposit_refund", "write_off", "deposit_used"]);
      await saveCustomerMoney("C1", { type, amount: price(), paymentMethod: "cash" });
    },
    async cancel() {
      const row = pick((await customer()).rows.filter((entry) => entry.txn && entry.txn.type !== "cancelled" && !entry.cancelled));
      if (row) await cancelCustomerMoney("C1", row.key, "x");
    },
    supplier: () => saveSupplierPayment({ supplier: SUP, amount: price(), account: pick(["cash", "bank"]) }),
    async cost() {
      const sales = await salesWithoutCost(3);
      if (sales.length) await useCostForSales([sales[0].id], money(price()));
    },
    money: () => post(pick(["expense", "injection", "withdrawal", "loan_received", "stock_purchase", "tax_collected", "equipment_purchase", "voucher_sale"]), price(), { account: pick(["cash", "bank", "till"]) }),
    async counted() {
      const books = await loadBooks();
      await count(pick(["opening", "closing"]), Math.max(0, money(books.accountBalances.cash - random(3))), Math.max(0, books.accountBalances.till), Math.max(0, books.accountBalances.mpesa));
    },
  };
  function split(total, method) {
    const first = money(total / 3);
    return random(3) ? [{ method, amount: money(total) }] : [{ method, amount: first }, { method: method === "cash" ? "mpesa" : "cash", amount: money(total - first) }];
  }
  const names = Object.keys(tries);
  const ran = {};
  for (let i = 0; i < 1000; i++) {
    const name = pick(names);
    try {
      await tries[name]();
      ran[name] = (ran[name] || 0) + 1;
    } catch (error) {
      // Refused, such as selling more than there is. Nothing may be saved then.
      assert.ok(error instanceof Error && !/undefined|not a function|Cannot read/.test(error.message), name + ": " + error.message);
    }
    if (i % 20 === 0) await agree("after " + (i + 1) + " events, last " + name);
  }
  for (const name of names) assert.ok(ran[name] > 5, name + " ran " + ran[name]);
  const books = await agree("at the end");
  const now = await customer();
  const owed = (rows) => money(rows.reduce((sum, row) => sum + row.due, 0));
  assert.deepEqual([books.customerReceivables, owed(await loadUnpaid()), books.customerDeposits], [now.owes, now.owes, now.deposit]);
  assert.equal(await unnamedSupplierDebt(), 0);
});
