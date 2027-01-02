// Stock, sales and purchases, run against an in-memory database.
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { readModule } = require("./helpers/module-source.js");
const { createMemoryDb } = require("./helpers/memory-db.js");

const source = [
  "core/format.js",
  "db/shared-parts.js",
  "db/commit.js",
  "inventory/stock-ledger.js",
  "inventory/stock-worth.js",
  "inventory/stock-transactions.js",
  "sales/sale-values.js",
  "sales/sale-amounts.js",
  "sales/transactions.js",
  "customers/balances.js",
  "customers/accounts.js",
  "finance/ledger-model.js",
  "finance/ledger-config.js",
  "finance/post-entry.js",
]
  .map(readModule)
  .join("\n");

function createShop(seed = {}, client = "phone-a") {
  const db = createMemoryDb(
    {
      items: [], shoe_sizes: [], stock_moves: [], sales: [], finances: [], wishlist: [],
      business_days: [], customers: [], customer_txns: [], app_settings: [], sync_queue: [], sync_meta: [], ...seed,
    },
    { sync_meta: "key" },
  );
  let tick = 0;
  let clock = 0;
  let id = 0;
  const context = vm.createContext({
    console, Intl, db, structuredClone,
    crypto: { randomUUID: () => client + "-" + ++id },
    currency: "KES",
    currentUser: { username: "onchari", role: "super" },
    _appDbReady: true,
    _syncOutboxEnabled: () => true,
    _syncClock: 0,
    _syncClient: () => client,
    _syncUuid: () => client + "-" + ++id,
    _nextHlc: () => ({ wall: 1e12 + ++tick, counter: 0, clientId: client }),
    _hlcCompare: (a, b) => a.wall - b.wall || a.counter - b.counter,
    _SYNCABLE_STORES: ["items", "shoe_sizes", "stock_moves", "sales", "finances", "wishlist", "customers", "customer_txns"],
    _prepareSyncRecord(store, record) {
      record.fbId ||= store + "_" + record.id;
    },
    _syncIdentity: (store, record) => store + "_" + record.id,
    _queueRecord: (collection, record, operation) => ({ collection, recordKey: record.fbId, operation, payload: { ...record }, version: ++clock }),
    _notifySyncLocalChange() {},
    scheduleSync() {},
    types: [],
    _itemNaturalKey: (item) => (item.code ? "std:" + item.code.toLowerCase() : ""),
    stableItemFbId: (item) => "itm_" + item.code.toLowerCase(),
    RECORD_STORE: "app_settings",
    newReference: (prefix) => prefix + "-1",
    newRecordId: (kind) => "rec:" + kind + ":" + ++id,
    putRecord: async (t, record) => (await t.put("app_settings", record), record),
    stableSaleFbId: (sale) => sale.fbId || "sale_" + ++id,
  });
  vm.runInContext(source, context);
  context.commitWithBusinessFunds = (stores, _funding, work) => context.commit(stores, work);
  context.dbAll = async (name) => db.rows(name);
  context.dbGet = async (name, key) => db.rows(name).find((row) => row.id === key);
  return { db, app: context };
}

const line = (overrides) => ({ itemId: 1, sizeId: null, name: "Cup", qty: 1, price: 150, ...overrides });
const cash = (amount) => ({ payments: [{ method: "cash", amount }], businessDate: "2026-12-26" });

async function shopWithCups(qty = 10) {
  const shop = createShop();
  await shop.app.createItem(
    { code: "CUP", name: "Cup", buyPrice: 100, sellPrice: 150, isRecord: false },
    { qty, source: "cash" },
  );
  return shop;
}
const item = (shop, id = 1) => shop.db.rows("items").find((row) => row.id === id);

test("restocking adds to the shown stock and averages the cost", async () => {
  const shop = await shopWithCups(10);
  await shop.app.receiveStock({ itemId: 1, lines: [{ qty: 5, unitBuy: 130 }], source: "mpesa" });
  assert.equal(item(shop).qty, 15);
  assert.equal(await shop.app.readableStockQty(item(shop)), 15);
  assert.equal(item(shop).buyPrice, 110);
  assert.equal(item(shop).profit, 40);
  assert.deepEqual(shop.db.rows("finances").map((entry) => [entry.amount, entry.account]), [
    [1000, "cash"],
    [650, "mpesa"],
  ]);
});

test("stock already in the shop is not counted as money spent", async () => {
  const shop = createShop();
  const details = { name: "Cup", buyPrice: 100, sellPrice: 150, isRecord: false };
  await shop.app.createItem({ ...details, code: "A" }, { qty: 10, source: "owned" });
  await shop.app.createItem({ ...details, code: "B" }, { qty: 10, source: "credit", supplier: { id: "s", name: "Sup" } });
  const [owned, credit] = shop.db.rows("finances").map((entry) => entry.accountingEffects);
  assert.equal(owned.cash, 0);
  assert.equal(credit.cash, 0);
  assert.equal(credit.supplierPayables, 1000);
});

test("a stock purchase logs each automatic Business Fund Pool allocation", async () => {
  const shop = createShop();
  await shop.app.createItem(
    { code: "BAG", name: "Bag", buyPrice: 100, sellPrice: 150, isRecord: false },
    {
      qty: 1,
      source: "cash",
      funding: { account: "cash", amount: 100, pool: true, allocations: [{ account: "bank", amount: 100 }], maxShortfall: 0 },
    },
  );
  const purchase = shop.db.rows("finances")[0];
  assert.deepEqual(JSON.parse(JSON.stringify(purchase.accountAllocations)), [
    { account: "bank", amount: 100 },
  ]);
  assert.match(purchase.description, /Business Fund Pool allocation: Bank 100/);
});

test("a confirmed opening count adds stock without recording a purchase", async () => {
  const shop = createShop();
  await shop.app.createItem(
    { code: "OPEN", name: "Opening stock", buyPrice: 20, sellPrice: 30, isRecord: false },
    { qty: 6, source: "owned", unitBuy: 20, openingCount: true, stockCountConfirmed: true },
  );
  assert.equal(item(shop).qty, 6);
  assert.equal(item(shop).stockCountConfirmed, true);
  assert.equal(shop.db.rows("finances").length, 0);
  assert.equal(shop.db.rows("stock_moves")[0].reason, "count");
});

test("bulk Track stock requires every physical count and applies them atomically", async () => {
  const shop = createShop();
  const first = await shop.app.createItem(
    { code: "REC1", name: "Record one", buyPrice: 20, sellPrice: 30, isRecord: true },
    { qty: 0, source: "owned" },
  );
  const second = await shop.app.createItem(
    { code: "REC2", name: "Record two", buyPrice: 10, sellPrice: 20, isRecord: true },
    { qty: 0, source: "owned" },
  );
  const ids = [first.id, second.id];
  await assert.rejects(
    shop.app.bulkSetRecordMode(ids, true, { [first.id]: { item: 4 } }),
    /physical count/i,
  );
  assert.ok(ids.every((id) => shop.db.rows("items").find((record) => record.id === id).isRecord));
  assert.equal(shop.db.rows("stock_moves").length, 0);

  assert.equal(
    await shop.app.bulkSetRecordMode(ids, true, {
      [first.id]: { item: 4 },
      [second.id]: { item: 7 },
    }),
    2,
  );
  assert.deepEqual(
    ids.map((id) => {
      const record = shop.db.rows("items").find((entry) => entry.id === id);
      return [record.isRecord, record.qty, record.stockCountConfirmed];
    }),
    [[false, 4, true], [false, 7, true]],
  );
  assert.equal(await shop.app.bulkSetRecordMode(ids, false), 2);
  assert.deepEqual(
    ids.map((id) => {
      const record = shop.db.rows("items").find((entry) => entry.id === id);
      return [record.isRecord, record.qty, record.stockCountConfirmed];
    }),
    [[true, 0, false], [true, 0, false]],
  );
  assert.ok(shop.db.rows("stock_moves").some((move) => move.reason === "uncounted"));
});

test("bulk Track counts every footwear size and bulk category changes update products", async () => {
  const shop = createShop();
  await shop.app.saveFootwear({
    product: { code: "BOOT", name: "Boot", type: "Footwear", isRecord: true },
    rows: [{ size: 40, qty: 0, buy: 100, sell: 200 }, { size: 41, qty: 0, buy: 100, sell: 200 }],
  });
  const shoe = shop.db.rows("items")[0];
  const sizes = shop.db.rows("shoe_sizes");
  assert.equal(
    await shop.app.bulkSetRecordMode([shoe.id], true, {
      [shoe.id]: { sizes: { [sizes[0].id]: 3, [sizes[1].id]: 2 } },
    }),
    1,
  );
  assert.equal(shop.db.rows("items")[0].qty, 5);
  assert.ok(shop.db.rows("shoe_sizes").every((size) => size.stockCountConfirmed));
  assert.equal(await shop.app.bulkSetItemCategory([shoe.id], "Clothes"), 1);
  assert.equal(shop.db.rows("items")[0].type, "Clothes");
});

test("record-only footwear saves prices and sizes without tracked quantity", async () => {
  const shop = createShop();
  await shop.app.saveFootwear({
    product: { code: "SOFT", name: "Soft shoe", type: "Footwear", isRecord: true },
    rows: [{ size: 40, qty: 7, buy: 100, sell: 200 }],
  });
  assert.equal(item(shop).isRecord, true);
  assert.equal(item(shop).qty, 0);
  assert.equal(shop.db.rows("shoe_sizes")[0].qty, 0);
  assert.equal(shop.db.rows("shoe_sizes")[0].sellPrice, 200);
  assert.equal(shop.db.rows("finances").length, 0);
});

test("a counted footwear opening stock marks each size without a purchase", async () => {
  const shop = createShop();
  await shop.app.saveFootwear({
    product: { code: "BOOT", name: "Boot", type: "Footwear", isRecord: false },
    rows: [{ size: 40, qty: 3, buy: 100, sell: 200 }, { size: 41, qty: 2, buy: 100, sell: 200 }],
    openingCount: true,
  });
  assert.equal(item(shop).qty, 5);
  assert.ok(shop.db.rows("shoe_sizes").every((size) => size.stockCountConfirmed));
  assert.equal(shop.db.rows("finances").length, 0);
});

test("editing an item keeps sales made while the form was open", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 4 })], cash(600));
  await shop.app.saveEditedStock({
    itemId: 1,
    shownQty: 10,
    newQty: 10,
    apply: (target) => {
      target.name = "Mug";
    },
  });
  assert.equal(item(shop).name, "Mug");
  assert.equal(item(shop).qty, 6);
});

test("a sale of more than the stock saves nothing at all", async () => {
  const shop = await shopWithCups(3);
  const queued = shop.db.rows("sync_queue").length;
  await assert.rejects(
    shop.app.saveCheckout([line({ qty: 2 }), line({ qty: 2 })], cash(600)),
    /Only 1 in stock/,
  );
  assert.equal(item(shop).qty, 3);
  assert.equal(shop.db.rows("sales").length, 0);
  assert.equal(shop.db.rows("sync_queue").length, queued);
});

test("a failed write rolls back the sale, stock and sync queue together", async () => {
  const shop = await shopWithCups(3);
  const queued = shop.db.rows("sync_queue").length;
  shop.db.fail = (store) => store === "stock_moves";
  await assert.rejects(shop.app.saveCheckout([line()], cash(150)));
  assert.equal(shop.db.rows("sales").length, 0);
  assert.equal(item(shop).qty, 3);
  assert.equal(shop.db.rows("sync_queue").length, queued);
});

test("movements from another phone count, and a stock count replaces older ones", async () => {
  const { app } = createShop();
  const at = (wall) => ({ wall, counter: 0, clientId: "" });
  const record = { stockBase: { qty: 20, at: at(100) } };
  assert.equal(
    app.stockFromMoves(record, [
      { delta: -5, at: at(90) },
      { delta: -3, at: at(110) },
      { delta: 4, createdAt: new Date(120).toISOString() },
    ]),
    21,
  );
});

test("voiding gives back only what the sale took", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 3 })], cash(450));
  await shop.app.voidSaleRecord(1);
  assert.equal(item(shop).qty, 10);
  assert.equal(shop.db.rows("sales").length, 0);

  // Sold while Record Only, then switched to tracked: there is nothing to give back.
  const other = createShop();
  await other.app.createItem({ code: "R", name: "R", isRecord: true, buyPrice: 5, sellPrice: 9 }, { qty: 0, source: "owned" });
  await other.app.saveCheckout([line({ name: "R", qty: 3, price: 9 })], cash(27));
  await other.app.saveEditedStock({ itemId: 1, shownQty: 0, newQty: 10, apply: (target) => { target.isRecord = false; } });
  await other.app.voidSaleRecord(1);
  assert.equal(item(other).qty, 10);
});

test("a refund is recorded today and cannot exceed what was sold", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 3 })], cash(450));
  const refund = await shop.app.refundSaleRecord(1, { qty: 2, paymentMethod: "cash" });

  await test("a pooled refund records negative payments against every account that paid it", async () => {
    const shop = await shopWithCups(10);
    await shop.app.saveCheckout([line()], cash(150));
    const result = await shop.app.refundSalesRecord(
      [{ saleId: 1, qty: 1 }],
      {
        method: "cash",
        funding: {
          account: "cash",
          amount: 150,
          pool: true,
          allocations: [
            { account: "bank", amount: 100 },
            { account: "mpesa", amount: 50 },
          ],
          maxShortfall: 0,
        },
      },
    );
    const refund = result.refunds[0];
    assert.equal(refund.paymentMethod, "split");
    assert.deepEqual(JSON.parse(JSON.stringify(refund.paymentBreakdown)), [
      { method: "bank", amount: -100 },
      { method: "mpesa", amount: -50 },
    ]);
  });
  assert.equal(refund.revenue, -300);
  assert.equal(refund.profit, -100);
  assert.equal(item(shop).qty, 9);
  await assert.rejects(shop.app.refundSaleRecord(1, { qty: 2, paymentMethod: "cash" }), /Only 1/);
  await assert.rejects(shop.app.voidSaleRecord(1), /refunded/);
  const broken = await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "cash", returnToStock: false });
  assert.equal(broken.profit, -150);
  assert.equal(item(shop).qty, 9);
});

test("an unknown cost stays unknown and money keeps whole cents", async () => {
  const shop = createShop();
  await shop.app.saveCheckout([line({ itemId: null, name: "Mug", qty: 3, price: 133.33, buyPrice: null })], cash(399.99));
  const [sale] = shop.db.rows("sales");
  assert.equal(sale.profit, null);
  assert.equal(sale.revenue, 399.99);
});

test("split payments cover each cart line exactly", () => {
  const { app } = createShop();
  const parts = app._allocatePayments([6, 4], [{ method: "cash", amount: 3 }, { method: "mpesa", amount: 7 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(parts)), [
    [{ method: "cash", amount: 3 }, { method: "mpesa", amount: 3 }],
    [{ method: "mpesa", amount: 4 }],
  ]);
});

test("one footwear code is one product, and its stock is the sum of its sizes", async () => {
  const shop = createShop();
  const product = { code: "BT9", name: "Boot", type: "Footwear" };
  await shop.app.saveFootwear({ product, rows: [{ size: 40, qty: 5, buy: 100, sell: 200 }, { size: 42, qty: 5, buy: 100, sell: 200 }] });
  await shop.app.saveFootwear({ product, rows: [{ size: 43, qty: 5, buy: 100, sell: 200 }, { size: 40, qty: 5, buy: 200, sell: 300 }] });
  assert.equal(shop.db.rows("items").length, 1);
  assert.equal(item(shop).qty, 20);
  assert.equal(item(shop).sizeSet, "40,42,43");
  assert.deepEqual(shop.db.rows("shoe_sizes").map((size) => [size.size, size.qty, size.buyPrice]), [
    [40, 10, 150],
    [42, 5, 100],
    [43, 5, 100],
  ]);
});

test("a corrected code must be free and keeps the cloud ID", async () => {
  const shop = await shopWithCups(1);
  await shop.app.createItem({ code: "MUG", name: "Mug", buyPrice: 1, sellPrice: 2, isRecord: false }, { qty: 1, source: "owned" });
  const edit = (newCode) => shop.app.saveEditedStock({ itemId: 1, shownQty: 1, newQty: 1, newCode, apply() {} });
  await assert.rejects(edit("MUG"), /already belongs to Mug/);
  await edit("CUP-2");
  assert.equal(item(shop).code, "CUP-2");
  assert.equal(item(shop).fbId, "itm_cup");
});

test("customers owe their credit sales less payments and refunds", async () => {
  const shop = await shopWithCups(10);
  const customer = await shop.app.saveCustomer({ name: " Jane  W ", phone: "0712 345" });
  await shop.app.saveCheckout([line({ qty: 2 })], {
    payments: [{ method: "credit", amount: 300 }],
    customer,
    businessDate: "2026-12-26",
  });
  await assert.rejects(shop.app.saveCustomerMoney(customer.customerId, { type: "payment", amount: 301, paymentMethod: "cash" }), /only owe/);
  await shop.app.saveCustomerMoney(customer.customerId, { type: "payment", amount: 100, paymentMethod: "cash" });
  await shop.app.saveCustomerMoney(customer.customerId, { type: "deposit", amount: 50, paymentMethod: "mpesa" });
  await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "credit" });
  const [jane] = await shop.app.loadCustomers();
  assert.deepEqual([jane.name, jane.phone, jane.owes, jane.deposit], ["Jane W", "0712345", 50, 50]);
});

test("the same new item twice in one cart is added once and its stock counted once", async () => {
  const shop = createShop();
  shop.app.types.push({ id: 1, name: "General" });
  shop.app.isCategoryActive = () => true;
  shop.app._categoryHasActiveChildren = () => false;
  const mug = line({ itemId: null, name: "Mug", code: "MUG", type: "General", price: 50, buyPrice: 30, addToInventory: true, isRecord: false, stockQty: 10 });
  await shop.app.saveCheckout([{ ...mug, qty: 2 }, { ...mug, qty: 1 }], cash(150));
  assert.equal(shop.db.rows("items").length, 1);
  assert.equal(item(shop).qty, 7);
  assert.equal(shop.db.rows("wishlist")[0].estimatedCost, 30);
});

test("a cost of zero is unknown, and restocking without a price keeps it so", async () => {
  const shop = createShop();
  await shop.app.createItem({ code: "N", name: "N", buyPrice: 0, sellPrice: 80, isRecord: false }, { qty: 5, source: "owned" });
  await shop.app.saveCheckout([line({ name: "N", price: 80 })], cash(80));
  assert.equal(shop.db.rows("sales")[0].profit, null);
  const cups = await shopWithCups(10);
  await cups.app.receiveStock({ itemId: 1, lines: [{ qty: 5, unitBuy: 0 }], source: "cash" });
  assert.equal(item(cups).buyPrice, 100);
});

test("money paid above a debt is kept as the customer's deposit", async () => {
  const shop = await shopWithCups(10);
  const jane = await shop.app.saveCustomer({ name: "Jane" });
  await shop.app.saveCheckout([line({ qty: 2 })], { payments: [{ method: "credit", amount: 300 }], customer: jane, businessDate: "2026-12-26" });
  await shop.app.saveCustomerMoney(jane.customerId, { type: "payment", amount: 300, paymentMethod: "cash" });
  await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "credit" });
  let [customer] = await shop.app.loadCustomers();
  assert.deepEqual([customer.owes, customer.deposit], [0, 150]);
  await shop.app.saveCustomerMoney(jane.customerId, { type: "deposit_refund", amount: 150, paymentMethod: "cash" });
  [customer] = await shop.app.loadCustomers();
  assert.deepEqual([customer.owes, customer.deposit], [0, 0]);
});

test("a phone number is saved for a known customer and never shared by two", async () => {
  const { app } = createShop();
  await app.saveCustomer({ name: "Ann" });
  assert.equal((await app.saveCustomer({ name: "ann", phone: "0700 111" })).phone, "0700111");
  await assert.rejects(app.saveCustomer({ name: "Peter", phone: "0700111" }), /is Ann's number/);
  assert.equal((await app.loadCustomers()).length, 1);
});

test("a sale uploads the movement, not the item, so it cannot undo a price changed elsewhere", async () => {
  const shop = await shopWithCups(10);
  const queued = shop.db.rows("sync_queue").length;
  await shop.app.saveCheckout([line({ qty: 2 })], cash(300));
  const sent = shop.db.rows("sync_queue").slice(queued).map((entry) => entry.collection);
  assert.deepEqual(sent.sort(), ["sales", "stock_moves"]);
  assert.equal(item(shop).qty, 8);
});

test("a code used again gets its own cloud document", async () => {
  const shop = await shopWithCups(5);
  await shop.app.saveEditedStock({ itemId: 1, shownQty: 5, newQty: 5, newCode: "CUP2", apply() {} });
  await shop.app.createItem({ code: "CUP", name: "New cup", buyPrice: 1, sellPrice: 2, isRecord: false }, { qty: 3, source: "owned" });
  const ids = shop.db.rows("items").map((row) => row.fbId);
  assert.equal(new Set(ids).size, 2);
  assert.equal(ids[0], "itm_cup");
});

test("a customer added on two phones by phone number is one customer", async () => {
  const ids = [];
  for (const client of ["phone-a", "phone-b"])
    ids.push((await createShop({}, client).app.saveCustomer({ name: "Ann", phone: "0700 111" })).customerId);
  assert.equal(ids[0], ids[1]);
});

// ----- Sales bugs fixed in 2.2.0 -----
const sold = (shop) => shop.db.rows("sales");
const parts = (sale) => (sale.paymentBreakdown || []).map((part) => [part.method, part.amount]);

test("a sale with a total or price below zero is never saved", async () => {
  const shop = await shopWithCups(10);
  await assert.rejects(shop.app.saveCheckout([line({ price: -50 })], cash(-50)), /below zero/);
  await assert.rejects(shop.app.saveCheckout([line({ price: 0 })], cash(0)), /more than zero/);
  assert.equal(sold(shop).length, 0);
  assert.equal(item(shop).qty, 10);
});

test("changing the quantity of a split sale keeps how it was paid", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 2, price: 100 })], { payments: [{ method: "cash", amount: 120 }, { method: "mpesa", amount: 80 }], businessDate: "2026-12-26" });
  const edit = async (qty, difference) => {
    const sale = sold(shop)[0];
    const { revenue } = shop.app.editedAmounts(sale, { qty, price: 100 });
    await shop.app.editSaleRecord(sale.id, { qty, price: 100, payments: shop.app.editedPayments(sale, revenue, "split", difference) });
    return parts(sold(shop)[0]);
  };
  assert.deepEqual(await edit(3, "mpesa"), [["cash", 120], ["mpesa", 180]]);
  assert.deepEqual(await edit(2, "cash"), [["cash", 20], ["mpesa", 180]]);
  assert.deepEqual(await edit(1, "cash"), []);
  assert.deepEqual([sold(shop)[0].paymentMethod, sold(shop)[0].revenue, item(shop).qty], ["mpesa", 100, 9]);
});

test("editing a discounted sale keeps its total and moves the discount with the price", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 3, price: 250 / 3, listPrice: 100, priceBefore: 100, discount: 50 })], cash(250));
  const edit = async (qty, price) => {
    const sale = sold(shop)[0];
    const { revenue } = shop.app.editedAmounts(sale, { qty, price });
    await shop.app.editSaleRecord(sale.id, { qty, price, payments: [{ method: "mpesa", amount: revenue }] });
    const now = sold(shop)[0];
    return [now.revenue, now.discount];
  };
  assert.deepEqual(await edit(3, 83.33), [250, 50]);
  assert.deepEqual(await edit(3, 95), [285, 15]);
  assert.deepEqual(await edit(3, 100), [300, undefined]);
});

test("pieces returned one by one add up to what was paid", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 3, price: 250 / 3, discount: 50 })], cash(250));
  for (let i = 0; i < 3; i++) await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "cash" });
  const back = sold(shop).slice(1).map((sale) => sale.revenue);
  assert.deepEqual(back, [-83.33, -83.34, -83.33]);
  assert.equal(shop.app.money(sold(shop).reduce((sum, sale) => sum + sale.revenue, 0)), 0);
  assert.equal(shop.app.money(sold(shop).reduce((sum, sale) => sum + sale.profit, 0)), 0);
});

test("refunding an unpaid credit sale lowers the debt before any money is given back", async () => {
  const shop = await shopWithCups(10);
  const jane = await shop.app.saveCustomer({ name: "Jane" });
  const credit = { payments: [{ method: "credit", amount: 300 }], customer: jane, businessDate: "2026-12-26" };
  await shop.app.saveCheckout([line({ qty: 2 })], credit);
  assert.equal((await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "cash" })).paymentMethod, "credit");
  assert.equal((await shop.app.loadCustomers())[0].owes, 150);
  await shop.app.saveCustomerMoney(jane.customerId, { type: "payment", amount: 100, paymentMethod: "cash" });
  await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "mpesa" });
  assert.deepEqual(parts(sold(shop).at(-1)), [["credit", -50], ["mpesa", -100]]);
  const [customer] = await shop.app.loadCustomers();
  assert.deepEqual([customer.owes, customer.deposit], [0, 0]);
});

test("the price of a sale cannot go below what was already refunded", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 2 })], cash(300));
  await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "cash" });
  const edit = (qty, price) => shop.app.editSaleRecord(1, { qty, price, payments: [{ method: "cash", amount: qty * price }] });
  await assert.rejects(edit(2, 100), /cannot go below KES 150/);
  await assert.rejects(edit(2, 100), /already refunded/);
  await edit(2, 160);
  assert.equal(sold(shop)[0].revenue, 320);
});

test("one sale refunded on two phones is found, and undone once without touching a closed day", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 1 })], cash(150));
  const first = await shop.app.refundSaleRecord(1, { qty: 1, paymentMethod: "cash" });
  assert.deepEqual(shop.app.salesToCheck(sold(shop)).length, 0);
  // The other phone did the same before the two synced.
  const { id: _own, ...copy } = first;
  const other = { ...copy, fbId: "sale_other", date: "2099-01-01T08:00:00Z" };
  await shop.app.commit(["sales"], (t) => t.add("sales", other));
  await shop.app.commit(["items", "stock_moves"], async (t) => t.stock({ item: await t.get("items", 1), delta: 1, reason: "refund", moveId: "mv_other" }));
  assert.equal(item(shop).qty, 11);
  const [found] = shop.app.salesToCheck(sold(shop));
  assert.deepEqual([found.kind, found.sale.fbId], ["refund", "sale_other"]);
  await shop.app.undoRefundRecord(found.sale.id);
  assert.equal(item(shop).qty, 10);
  assert.equal(sold(shop).reduce((sum, sale) => sum + sale.revenue, 0), 0);
  assert.equal(shop.app.salesToCheck(sold(shop)).length, 0);
  await assert.rejects(shop.app.undoRefundRecord(found.sale.id), /already undone/);
});

test("voiding the only product on a receipt removes its delivery charge", async () => {
  const shop = await shopWithCups(10);
  const delivery = line({ itemId: null, name: "Delivery", type: "Service", price: 200, service: true, isRecord: true });
  await shop.app.saveCheckout([line(), line({ price: 100 }), delivery], cash(450));
  assert.equal((await shop.app.voidSaleRecord(1)).delivery.length, 0);
  assert.equal((await shop.app.voidSaleRecord(2)).delivery.length, 1);
  assert.equal(sold(shop).length, 0);
});

test("old sales that do not add up are listed and never changed", () => {
  const { app } = createShop();
  const base = { qty: 1, sellPrice: 100, actualPrice: 100, revenue: 100, date: "2026-12-01" };
  const rows = [
    { ...base, id: 1, fbId: "a" },
    { ...base, id: 2, fbId: "b", actualPrice: -50, revenue: -50, discount: 150 },
    { ...base, id: 3, fbId: "c", qty: 3, actualPrice: 95, revenue: 285, discount: 50, updatedAt: "2026-12-02" },
    { ...base, id: 4, fbId: "d", qty: 3, actualPrice: 250 / 3, revenue: 250, discount: 50 },
    { ...base, id: 5, fbId: "e", revenue: -50, checked: true },
  ];
  assert.deepEqual(Array.from(app.salesToCheck(rows), (row) => [row.sale.id, row.kind]).sort(), [[2, "minus"], [3, "discount"]]);
});

// ----- Returns, exchanges and the history of changes (2.3.0) -----
const history = (shop) => shop.db.rows("app_settings").filter((row) => String(row.id).startsWith("rec:salelog"));
const cashNow = (shop) =>
  shop.app.money(sold(shop).flatMap((sale) => Array.from(shop.app.salePayments(sale))).reduce((sum, part) => sum + (part.method === "cash" ? part.amount : 0), 0));

test("a whole receipt is returned in one step, or not at all", async () => {
  const shop = await shopWithCups(10);
  const delivery = line({ itemId: null, name: "Delivery", type: "Service", price: 200, service: true, isRecord: true });
  await shop.app.saveCheckout([line({ qty: 3, price: 250 / 3 }), delivery], cash(450));
  await assert.rejects(shop.app.refundSalesRecord([{ saleId: 1, qty: 1 }, { saleId: 2, qty: 2 }], { method: "cash", reason: "x" }), /Only 1 of Delivery/);
  assert.equal(sold(shop).length, 2);
  assert.equal(item(shop).qty, 7);
  const back = await shop.app.refundSalesRecord([{ saleId: 1, qty: 3 }, { saleId: 2, qty: 1 }], { method: "voucher", reason: "wrong" });
  assert.deepEqual([back.amount, item(shop).qty, cashNow(shop)], [450, 10, 450]);
  assert.deepEqual(sold(shop).slice(2).map((sale) => [sale.paymentMethod, sale.revenue, sale.refundReason]), [["voucher", -250, "wrong"], ["voucher", -200, "wrong"]]);
});

test("an exchange moves only the difference in money", async () => {
  const exchange = async (price, payments) => {
    const shop = await shopWithCups(10);
    await shop.app.saveCheckout([line({ qty: 2 })], cash(300));
    await shop.app.saveCheckout([line({ price })], {
      payments,
      businessDate: "2026-12-26",
      exchange: { lines: [{ saleId: 1, qty: 1 }], amount: 150, method: "cash", reason: "too small", returnToStock: true },
    });
    assert.equal(item(shop).qty, 8); // one back, one out
    return [cashNow(shop), shop.app.money(sold(shop).reduce((sum, sale) => sum + sale.revenue, 0))];
  };
  assert.deepEqual(await exchange(200, [{ method: "cash", amount: 50 }]), [350, 350]);
  assert.deepEqual(await exchange(200, [{ method: "mpesa", amount: 50 }]), [300, 350]);
  assert.deepEqual(await exchange(150, []), [300, 300]);
  assert.deepEqual(await exchange(100, []), [250, 250]); // 50 given back in cash
});

test("an exchange is refused whole when the returned sale changed meanwhile", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line()], cash(150));
  const stale = { lines: [{ saleId: 1, qty: 1 }], amount: 140, method: "cash", reason: "x" };
  await assert.rejects(shop.app.saveCheckout([line({ price: 200 })], { ...cash(60), exchange: stale }), /has changed/);
  assert.deepEqual([sold(shop).length, item(shop).qty], [1, 9]);
});

test("voids, edits and approvals leave one line each in the history", async () => {
  const shop = await shopWithCups(10);
  await shop.app.saveCheckout([line({ qty: 2 }), line({ price: 90 })], { ...cash(390), details: { approval: { by: "boss", what: "A discount of 40%" }, cashReceived: 500, mpesaCode: "ABC1234567" } });
  const [first, second] = sold(shop);
  assert.deepEqual([first.approvedBy, first.cashReceived, second.cashReceived, first.mpesaCode], ["boss", 500, undefined, undefined]);
  await shop.app.editSaleRecord(1, { qty: 1, price: 150, payments: [{ method: "mpesa", amount: 150 }], reason: "typed wrong", details: { mpesaCode: "QWE1234567" } });
  await shop.app.voidSalesRecord([1, 2], { reason: "changed mind" });
  assert.deepEqual([sold(shop).length, item(shop).qty], [0, 10]);
  const log = history(shop);
  assert.deepEqual(log.map((row) => [row.action, row.reason]), [["approval", "A discount of 40%"], ["edit", "typed wrong"], ["void", "changed mind"]]);
  assert.deepEqual({ ...log[1].before }, { qty: 2, price: 150, total: 300, paid: "cash" });
  assert.deepEqual({ ...log[1].after }, { qty: 1, price: 150, total: 150, paid: "mpesa" });
  assert.equal(log[2].before.total, 240);
});

test("the day credit is due is kept only on the credit part of a receipt", async () => {
  const shop = await shopWithCups(10);
  const jane = await shop.app.saveCustomer({ name: "Jane" });
  await shop.app.saveCheckout([line(), line({ price: 100 })], {
    payments: [{ method: "cash", amount: 150 }, { method: "credit", amount: 100 }], customer: jane, businessDate: "2026-12-26", details: { dueDate: "2027-01-05" },
  });
  assert.deepEqual(sold(shop).map((sale) => sale.dueDate), [undefined, "2027-01-05"]);
  await shop.app.setDueDate(1, "2027-02-01");
  assert.deepEqual(sold(shop).map((sale) => sale.dueDate), [undefined, "2027-02-01"]);
});
