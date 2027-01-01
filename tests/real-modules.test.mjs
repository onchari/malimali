// Tests that import the app's own modules, so they check the code that runs in
// the shop. The database is a small one in memory; nothing leaves this process.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import "./helpers/browser-stub.mjs";

const { createMemoryDb } = createRequire(import.meta.url)("./helpers/memory-db.js");
const { setDb, watchChanges } = await import("../js/db/connection.js");
const { dbAll } = await import("../js/db/store.js");
const { jsArg } = await import("../js/core/format.js");
const { DEFAULT_PERMISSIONS, PERMISSION_NAMES, completePermissions } = await import("../js/auth/access.js");
const { approvalOf, discountPercent, sellerAgreedToPrice, stillApproved } = await import("../js/sales/approval.js");
const { countSales } = await import("../js/sales/sale-values.js");
const { _histTable, setHistSort } = await import("../js/sales/history-table.js");
const { refundPlan, salesToCheck } = await import("../js/sales/sale-amounts.js");
const { editSaleRecord, saveCheckout, voidSaleRecord } = await import("../js/sales/transactions.js");
const { loadStaffTotals } = await import("../js/records/sale-pages.js");
const { withoutPrivate } = await import("../js/app/error-log.js");

const DAY = "2026-12-28";
const item = (id, more = {}) => ({ id, fbId: "itm_" + id, code: "P" + id, name: "Item " + id, type: "General", buyPrice: 60, sellPrice: 100, qty: 50, stockBase: { qty: 50, at: "0" }, ...more });
function shop(seed = {}) {
  const db = createMemoryDb(
    { items: [item(1), item(2)], shoe_sizes: [], stock_moves: [], sales: [], wishlist: [], business_days: [], finances: [], customers: [], customer_txns: [], app_settings: [], ...seed },
    {},
  );
  // The app's own watcher expects a real transaction, which can be listened to.
  const open = db.transaction.bind(db);
  db.transaction = (...args) => Object.assign(open(...args), { addEventListener: (_, run) => setImmediate(run) });
  setDb(watchChanges(db));
  return db;
}
const line = (id, qty = 1, more = {}) => ({ itemId: id, sizeId: null, name: "Item " + id, qty, price: 100, listPrice: 100, buyPrice: null, ...more });
const sell = (lines, method, more = {}) =>
  saveCheckout(lines, { payments: [{ method, amount: lines.reduce((sum, entry) => sum + entry.qty * entry.price, 0) }], businessDate: DAY, ...more });

test("jsArg cannot be left by a value from the cloud", () => {
  for (const attack of ["x');alert(1);('", 'x");alert(1);("', "x\\');alert(1)//", "</script><b>", "&#39;);alert(1);(&#39;", "a\nb"]) {
    const html = jsArg(attack);
    assert.doesNotMatch(html, /["<>']/, "it stays inside the attribute");
    // What the browser does: decode the attribute, then run it as code.
    const code = html.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    assert.equal(new Function("return " + code)(), attack);
  }
});

test("permissions saved before 2.4 keep working, and hide costs from clerks only", () => {
  const old = completePermissions({ user: ["sell", "money"], clerk: ["sell"] });
  assert.deepEqual(old.user, ["sell", "money", "seeCost"]);
  assert.deepEqual(old.clerk, ["sell"]);
  const chosen = completePermissions({ user: ["sell"], clerk: ["sell", "seeCost"], known: Object.keys(PERMISSION_NAMES) });
  assert.deepEqual([chosen.user, chosen.clerk], [["sell"], ["sell", "seeCost"]]);
  assert.deepEqual(completePermissions(null), { ...DEFAULT_PERMISSIONS });
});

test("an approval covers its price, quantity and product only", () => {
  const agreed = { approvedBy: "onchari", approvedQty: 2, okPrice: 50 };
  const sold = { qty: 2, price: 50, listPrice: 100 };
  assert.equal(stillApproved(sold, agreed, {}), true);
  assert.equal(stillApproved({ ...sold, qty: 3 }, agreed, {}), false);
  assert.equal(stillApproved({ ...sold, price: 49 }, agreed, {}), false);
  assert.equal(stillApproved(sold, { okPrice: 50 }, {}), false);
  // Vanice may not give 50% alone, so her approval is not enough.
  assert.equal(stillApproved(sold, { ...agreed, approvedBy: "vanice" }, { user: 10 }), false);
  assert.equal(discountPercent([sold, { qty: 1, price: 100, listPrice: 100 }]), 33.33);
});

test("a seller's below-cost confirmation covers only the quantity they agreed to", () => {
  const agreed = { ...approvalOf({ by: "" }, 1), okPrice: 50 };
  assert.equal(sellerAgreedToPrice({ qty: 1, price: 50 }, agreed), true);
  assert.equal(sellerAgreedToPrice({ qty: 2, price: 50 }, agreed), false);
  assert.equal(approvalOf({ by: "onchari" }, 2).approvedBy, "onchari");
});

test("one receipt is one sale, and a refund is none", () => {
  assert.equal(countSales([{ receiptId: "a" }, { receiptId: "a" }, { fbId: "b" }, { id: 3 }, { receiptId: "c", refundOf: "b" }]), 3);
});

test("sales history numbers rows with the most recently sold item first", () => {
  setHistSort({ key: "date", dir: -1 });
  const sameTime = "2027-01-01T10:00:00.000Z";
  const html = _histTable([
    { id: 1, date: sameTime, itemName: "Earlier", qty: 1, actualPrice: 20 },
    { id: 2, date: sameTime, itemName: "First in receipt", qty: 1, actualPrice: 20 },
    { id: 3, date: sameTime, itemName: "Last in receipt", qty: 1, actualPrice: 20 },
    { id: 4, date: "2027-01-01T10:01:00.000Z", itemName: "Most recent", qty: 1, actualPrice: 20 },
  ]);
  assert.ok(html.indexOf("Most recent") < html.indexOf("Last in receipt"));
  assert.ok(html.indexOf("Last in receipt") < html.indexOf("First in receipt"));
  assert.ok(html.includes('<td class="hist-num">1</td><td class="hist-name">Most recent'));
});

test("a code or held order used for two receipts is pointed out", () => {
  const sale = (id, more) => ({ id, fbId: "s" + id, receiptId: "r" + id, qty: 1, revenue: 100, actualPrice: 100, date: "2026-12-28T0" + id, ...more });
  const found = (sales) => salesToCheck(sales).map((row) => [row.sale.id, row.kind]);
  assert.deepEqual(found([sale(1, { mpesaCode: "ABC" }), sale(2, { mpesaCode: "ABC" })]), [[2, "code"]]);
  assert.deepEqual(found([sale(1, { mpesaCode: "ABC" }), sale(2, { mpesaCode: "ABC", receiptId: "r1" })]), [], "two products on one receipt");
  assert.deepEqual(found([sale(1, { heldId: "h" }), sale(2, { heldId: "h", checked: true })]), [], "a person looked at it");
  assert.deepEqual(found([sale(1, { heldId: "h" }), sale(2, { heldId: "h" }), sale(3, { refundOf: "s2", qty: -1, revenue: -100 })]), [], "one was returned");
});

test("a returned credit sale lowers the debt before money is given back", () => {
  const sale = { id: 1, fbId: "s1", qty: 3, revenue: 100, paymentBreakdown: [{ method: "credit", amount: 100 }] };
  const plan = refundPlan([{ sale, qty: 3 }], [sale], { method: "cash", owes: 40 });
  assert.deepEqual([plan.amount, plan.offDebt, plan.giveBack], [100, 40, 60]);
});

test("a sale is saved with its stock, or not at all", async () => {
  const db = shop();
  await sell([line(1, 2), line(2)], "cash");
  assert.deepEqual(db.rows("items").map((entry) => entry.qty), [48, 49]);
  await assert.rejects(sell([line(1), line(2, 60)], "cash"), /Only 49 in stock/);
  assert.equal(db.rows("sales").length, 2);
  assert.equal(db.rows("items")[0].qty, 48);
});

test("checkout rechecks M-Pesa codes atomically and allows an explicit duplicate confirmation", async () => {
  const db = shop();
  const details = { mpesaCode: "ABC12345" };
  await sell([line(1)], "mpesa", { details });
  await assert.rejects(
    sell([line(2)], "mpesa", { details: { mpesaCode: "abc12345" } }),
    /M-Pesa code abc12345 was used/,
  );
  assert.equal(db.rows("sales").length, 1);
  await sell([line(2)], "mpesa", { details: { ...details, allowDuplicateMpesaCode: true } });
  assert.equal(db.rows("sales").length, 2);
});

test("editing a receipt cannot race a duplicate M-Pesa code into sales", async () => {
  shop();
  const first = await sell([line(1)], "mpesa", { details: { mpesaCode: "FIRST123" } });
  const second = await sell([line(2)], "mpesa", { details: { mpesaCode: "SECOND123" } });
  await assert.rejects(
    editSaleRecord(second.sales[0].id, {
      qty: 1,
      price: 100,
      payments: [{ method: "mpesa", amount: 100 }],
      details: { mpesaCode: "FIRST123" },
      reason: "test",
    }),
    /M-Pesa code FIRST123 was used/,
  );
  assert.equal(first.sales[0].mpesaCode, "FIRST123");
});

test("the customer and code of an edited sale belong to the whole receipt", async () => {
  const db = shop();
  const { sales } = await sell([line(1), line(2)], "mpesa", { details: { mpesaCode: "OLD123" } });
  const edit = (id, more) => editSaleRecord(id, { qty: 1, price: 100, payments: [{ method: "mpesa", amount: 100 }], reason: "test", ...more });
  await edit(sales[0].id, { customer: { customerId: "C-1", name: "Ann" }, details: { mpesaCode: "NEW123" } });
  assert.deepEqual(db.rows("sales").map((sale) => [sale.customerName, sale.mpesaCode, sale.revenue]), [["Ann", "NEW123", 100], ["Ann", "NEW123", 100]]);
  await edit(sales[1].id, { customer: null });
  assert.deepEqual(db.rows("sales").map((sale) => sale.customerId), [undefined, undefined]);
});

test("a customer cannot be removed from a receipt that was sold on credit", async () => {
  shop();
  const ann = { customerId: "C-1", name: "Ann" };
  const { sales } = await saveCheckout([line(1), line(2)], { payments: [{ method: "cash", amount: 100 }, { method: "credit", amount: 100 }], customer: ann, businessDate: DAY });
  await assert.rejects(editSaleRecord(sales[0].id, { qty: 1, price: 100, payments: [{ method: "cash", amount: 100 }], customer: null, reason: "x" }), /sold on credit/);
});

test("a cash count is compared with what was expected when it was counted", async () => {
  shop({ sales: [{ id: 1, fbId: "a", soldBy: "asha", businessDate: DAY, qty: 1, revenue: 100, paymentMethod: "cash" }, { id: 2, fbId: "b", soldBy: "asha", businessDate: DAY, qty: 1, revenue: 70, paymentMethod: "cash" }],
    app_settings: [{ id: "rec:cashcount:x", json: JSON.stringify({ user: "asha", date: DAY, counted: 100, expected: 100 }) }] });
  globalThis.IDBKeyRange = { bound: () => null };
  const [row] = await loadStaffTotals({ from: DAY, to: DAY });
  assert.deepEqual([row.cash, row.counted, row.expected], [170, 100, 100], "KES 70 came in after the count");
});

test("sales kept in memory are read again after every change, and cannot be spoiled", async () => {
  const db = shop();
  let reads = 0;
  const open = db.transaction;
  db.transaction = (stores, mode, ...rest) => {
    if (mode !== "readwrite" && stores === "sales") reads += 1;
    return open(stores, mode, ...rest);
  };
  await sell([line(1)], "cash");
  const first = await dbAll("sales");
  await dbAll("sales");
  assert.equal(reads, 1, "read once");
  first[0].revenue = 1;
  assert.equal((await dbAll("sales"))[0].revenue, 100, "a caller only changes its own copy");
  await sell([line(1)], "cash");
  assert.equal((await dbAll("sales")).length, 2, "a new sale is seen at once");
  await voidSaleRecord((await dbAll("sales"))[0].id, { reason: "x" });
  await editSaleRecord((await dbAll("sales"))[0].id, { qty: 3, price: 90, payments: [{ method: "cash", amount: 270 }], reason: "x" });
  assert.equal(reads, 1, "own changes are filled in, not read again");
  assert.deepEqual(await dbAll("sales"), db.rows("sales"), "and are the same as in the database");
  assert.deepEqual(await dbAll("stock_moves"), db.rows("stock_moves"));
  await new Promise((resolve) => {
    const tx = db.transaction(["sales"], "readwrite");
    tx.objectStore("sales").delete(2);
    tx.oncomplete = () => setImmediate(resolve);
  });
  assert.deepEqual(await dbAll("sales"), [], "a change made elsewhere is read again");
});

test("the error list keeps no numbers, emails or keys", () => {
  const text = withoutPrivate('0712 345 678 is "Mary Wanjiku"\'s number, mary@shop.co.ke AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U');
  for (const secret of ["0712", "Mary", "mary@", "AIza"]) assert.ok(!text.includes(secret), secret);
});
