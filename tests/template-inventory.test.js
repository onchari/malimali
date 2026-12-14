const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

const workflowSource = fs.readFileSync(
  path.join(__dirname, "..", "dreams-pos-main", "malimali-workflows.js"),
  "utf8",
);

function createInventoryHarness(seed, pageLocation) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  let records = new Map();
  let sequences = new Map();
  Object.keys(seed || {}).forEach((storeName) => {
    const store = new Map();
    (seed[storeName] || []).forEach((record) => {
      const key = storeName === "photos" ? record.key : record.id;
      store.set(JSON.stringify(key), clone(record));
    });
    records.set(storeName, store);
    sequences.set(
      storeName,
      Math.max(0, ...(seed[storeName] || []).map((record) => Number(record.id) || 0)) + 1,
    );
  });

  function makeTransaction(targetRecords, targetSequences) {
    function storeFor(storeName) {
      if (!targetRecords.has(storeName)) targetRecords.set(storeName, new Map());
      return targetRecords.get(storeName);
    }
    return {
      getAll(storeName) {
        return Array.from(storeFor(storeName).values(), clone);
      },
      get(storeName, key) {
        const record = storeFor(storeName).get(JSON.stringify(key));
        return record === undefined ? undefined : clone(record);
      },
      add(storeName, record) {
        const stored = clone(record);
        const field = storeName === "photos" ? "key" : "id";
        if (stored[field] == null) {
          stored[field] = targetSequences.get(storeName) || 1;
          targetSequences.set(storeName, stored[field] + 1);
        }
        const key = JSON.stringify(stored[field]);
        if (storeFor(storeName).has(key)) throw new Error("Duplicate key");
        storeFor(storeName).set(key, stored);
        return stored[field];
      },
      put(storeName, record) {
        const stored = clone(record);
        const field = storeName === "photos" ? "key" : "id";
        if (stored[field] == null) throw new Error("Missing test record key");
        storeFor(storeName).set(JSON.stringify(stored[field]), stored);
        return stored[field];
      },
      delete(storeName, key) {
        storeFor(storeName).delete(JSON.stringify(key));
      },
    };
  }

  const api = {
    async initialize() {},
    async getAll(storeName) {
      return makeTransaction(records, sequences).getAll(storeName);
    },
    async get(storeName, key) {
      return makeTransaction(records, sequences).get(storeName, key);
    },
    async runStoreTransaction(callback) {
      const draftRecords = new Map();
      records.forEach((store, name) => {
        draftRecords.set(name, new Map(Array.from(store.entries(), ([key, value]) => [key, clone(value)])));
      });
      const draftSequences = new Map(sequences);
      const result = await callback(makeTransaction(draftRecords, draftSequences));
      records = draftRecords;
      sequences = draftSequences;
      return result;
    },
  };
  const document = { addEventListener() {} };
  const storage = new Map();
  const removedStorageKeys = [];
  const localStorage = {
    getItem(key) { return storage.has(key) ? storage.get(key) : null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) {
      storage.delete(key);
      removedStorageKeys.push(key);
    },
  };
  const window = {
    MaliMaliSQLite: api,
    location: Object.assign({
      pathname: "/index.html",
      search: "",
      hostname: "localhost",
      replace() {},
    }, pageLocation || {}),
    localStorage,
    crypto: webcrypto,
    addEventListener() {},
    setTimeout() {},
    clearTimeout() {},
  };
  const context = {
    window,
    document,
    console,
    URLSearchParams,
    Date,
    Map,
    Set,
    Math,
    Promise,
    Number,
    String,
    Array,
    Object,
    JSON,
    RegExp,
    Error,
    Intl,
    TextEncoder,
  };
  vm.runInNewContext(workflowSource, context, { filename: "malimali-workflows.js" });
  return { api, workflows: window.MaliMaliWorkflows, removedStorageKeys };
}

function startWorkflowAt(pathname, search) {
  let start;
  let redirectedTo = "";
  const window = {
    location: {
      pathname: pathname,
      search: search,
      replace(destination) { redirectedTo = destination; },
    },
    localStorage: {
      getItem() { return null; },
      setItem() {},
      removeItem() {},
    },
    navigator: {},
    addEventListener() {},
  };
  const document = {
    addEventListener(eventName, callback) {
      if (eventName === "DOMContentLoaded") start = callback;
    },
  };
  vm.runInNewContext(workflowSource, {
    window,
    document,
    console,
    URLSearchParams,
  }, { filename: "malimali-workflows.js" });

  start();

  return redirectedTo;
}

test("staging directory URL resolves to the app index instead of the unavailable fallback", () => {
  assert.equal(
    startWorkflowAt("/malimali/staging/dreams-pos-main/", ""),
    "index.html?view=signin",
  );
});

test("legacy workflow URLs route into the shared application shell", () => {
  assert.equal(
    startWorkflowAt("/malimali/staging/pos.html", ""),
    "index.html?view=sell",
  );
  assert.equal(
    startWorkflowAt("/malimali/staging/editproduct.html", "?id=42"),
    "index.html?id=42&view=product-form",
  );
});

test("empty unavailable route returns to the app entry", () => {
  assert.equal(
    startWorkflowAt(
      "/malimali/staging/dreams-pos-main/index.html",
      "?view=unavailable&source=",
    ),
    "index.html",
  );
});

test("Dreams POS uses one application document and a static-host fallback", () => {
  const templateRoot = path.join(__dirname, "..", "dreams-pos-main");
  const htmlFiles = fs.readdirSync(templateRoot)
    .filter((name) => name.endsWith(".html"))
    .sort();
  assert.deepEqual(htmlFiles, ["index.html"]);
});

test("legacy static URLs resolve to SPA routes from the 404 document", () => {
  const fallbackHtml = fs.readFileSync(
    path.join(__dirname, "..", "404.html"),
    "utf8",
  );
  const script = fallbackHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, "Expected the static-host fallback router");

  function resolve(pathname, search) {
    let destination = "";
    const message = { textContent: "" };
    vm.runInNewContext(script[1], {
      URLSearchParams,
      document: {
        getElementById(id) {
          assert.equal(id, "not-found-message");
          return message;
        },
      },
      location: {
        pathname,
        search,
        replace(value) { destination = value; },
      },
    });
    return destination;
  }

  assert.equal(
    resolve("/malimali/staging/pos.html", ""),
    "/malimali/staging/index.html?view=sell",
  );
  assert.equal(
    resolve("/malimali/staging/editproduct.html", "?id=42"),
    "/malimali/staging/index.html?id=42&view=product-form",
  );
  assert.equal(
    resolve("/malimali/staging/dreams-pos-main/signin.html", ""),
    "/malimali/staging/index.html?view=signin",
  );
  assert.equal(
    resolve("/malimali/staging/demo-only.html", ""),
    "/malimali/staging/index.html?view=unavailable&source=demo-only.html",
  );
  assert.equal(resolve("/malimali/retired-page.html", ""), "");
});

test("local user accounts migrate defaults and enforce PIN and role rules", async () => {
  const { api, workflows } = createInventoryHarness({});
  const admin = await workflows.authenticateUser("Onchari", "1234");
  assert.equal(admin.role, "super");
  assert.equal(Object.prototype.hasOwnProperty.call(admin, "pinHash"), false);
  assert.equal((await api.getAll("users")).length, 3);

  const created = await workflows.saveUserAccount({
    username: "cashier-1",
    name: "Cashier One",
    role: "clerk",
    pin: "5791",
    active: true,
  });
  assert.equal(created.tabs.includes("settings"), false);
  assert.equal(created.pinHash, undefined);
  assert.equal(await workflows.authenticateUser("cashier-1", "wrong"), null);
  assert.equal((await api.get("users", "cashier-1")).pinHash.length, 64);

  await assert.rejects(
    workflows.saveUserAccount({
      username: "cashier-1",
      editingUsername: "cashier-1",
      name: "Cashier One",
      role: "user",
      pin: "12",
      active: true,
    }),
    /PIN must contain 4–8 digits/,
  );
  await workflows.saveUserAccount({
    username: "cashier-1",
    editingUsername: "cashier-1",
    name: "Cashier One",
    role: "user",
    pin: "2468",
    active: true,
  });
  assert.equal((await workflows.authenticateUser("cashier-1", "5791")), null);
  assert.equal((await workflows.authenticateUser("cashier-1", "2468")).role, "user");
  await assert.rejects(
    workflows.saveUserAccount({
      username: "extra-user",
      name: "Extra User",
      role: "clerk",
      pin: "1357",
      active: true,
    }),
    /Only a super user/,
  );

  await workflows.authenticateUser("onchari", "1234");
  await workflows.setUserActive("cashier-1", false);
  assert.equal(await workflows.authenticateUser("cashier-1", "2468"), null);
  await assert.rejects(
    workflows.setUserActive("onchari", false),
    /cannot deactivate your own account/,
  );
});

test("development and staging user sessions use environment-specific storage keys", () => {
  const development = createInventoryHarness({});
  development.workflows.logout();
  assert.equal(development.removedStorageKeys[0], "mg_session_development");

  const staging = createInventoryHarness({}, {
    hostname: "onchari.github.io",
    pathname: "/malimali/staging/index.html",
  });
  staging.workflows.logout();
  assert.equal(staging.removedStorageKeys[0], "mg_session_staging");
});

test("footwear product creation and stock receipt preserve per-size quantities and ledger", async () => {
  const { api, workflows } = createInventoryHarness({});
  const itemId = await workflows.saveInventoryProduct({
    name: "Everyday shoe",
    code: "SHOE-01",
    category: "Footwear",
    mode: "shoe",
    minQty: 1,
    buyPrice: 100,
    sellPrice: 200,
    sizeRows: [
      { label: "38", qty: 2, buyPrice: 100, sellPrice: 200 },
      { label: "39", qty: 3, buyPrice: 110, sellPrice: 220 },
    ],
  });
  const item = await api.get("items", itemId);
  const sizes = await api.getAll("shoe_sizes");
  assert.equal(item.qty, 5);
  assert.deepEqual(sizes.map((size) => size.qty), [2, 3]);
  assert.equal((await api.getAll("finances"))[0].amount, 530);

  const received = await workflows.mutateInventoryStock({
    itemId,
    sizeId: sizes[0].id,
    action: "receive",
    quantity: "2",
    buyPrice: "120",
    reason: "receive",
  });
  assert.equal(received.previousQty, 2);
  assert.equal(received.qty, 4);
  assert.equal((await api.get("items", itemId)).qty, 7);
  assert.equal((await api.getAll("finances")).reduce((sum, entry) => sum + entry.amount, 0), 770);

  const counted = await workflows.mutateInventoryStock({
    itemId,
    sizeId: sizes[0].id,
    action: "count",
    quantity: "3",
    reason: "damage",
    note: "One unit damaged",
  });
  assert.equal(counted.delta, -1);
  assert.equal((await api.get("items", itemId)).qty, 6);
  assert.equal((await api.getAll("stock_moves")).at(-1).note, "One unit damaged");
});

test("size-based inventory cannot be converted while standard stock remains", async () => {
  const { api, workflows } = createInventoryHarness({});
  const itemId = await workflows.saveInventoryProduct({
    name: "Bottle",
    code: "BOT-01",
    mode: "tracked",
    qty: 4,
    buyPrice: 20,
    sellPrice: 35,
    minQty: 2,
  });

  await assert.rejects(
    workflows.saveInventoryProduct({
      id: itemId,
      name: "Bottle",
      code: "BOT-01",
      mode: "variants",
      qty: 0,
      sizeRows: [{ label: "Large", qty: 1 }],
    }),
    /Set standard stock to zero/,
  );
  assert.equal((await api.get("items", itemId)).qty, 4);
  assert.equal((await api.getAll("shoe_sizes")).length, 0);
});

test("saving a branded product registers one case-insensitive brand record", async () => {
  const { api, workflows } = createInventoryHarness({});
  await workflows.saveInventoryProduct({
    name: "Canvas shoe",
    code: "CAN-01",
    brand: "North Star",
    mode: "tracked",
    qty: 1,
    buyPrice: 10,
    sellPrice: 20,
  });
  await workflows.saveInventoryProduct({
    name: "Canvas shoe 2",
    code: "CAN-02",
    brand: "north star",
    mode: "tracked",
    qty: 1,
    buyPrice: 10,
    sellPrice: 20,
  });

  assert.equal((await api.getAll("brands")).length, 1);
  assert.equal((await api.getAll("brands"))[0].name, "North Star");
});

test("customer item, return, and payment entries update the ledger balance atomically", async () => {
  const { api, workflows } = createInventoryHarness({
    customers: [{ id: 1, customerId: "C-0001", name: "Customer One" }],
  });
  const debit = await workflows.saveCustomerTransaction({
    customerId: "C-0001",
    type: "item",
    description: "Work boots",
    quantity: "2",
    unitPrice: "100",
    date: "2026-12-10",
  });
  assert.equal(debit.summary.balance, 200);

  const credit = await workflows.saveCustomerTransaction({
    customerId: "C-0001",
    type: "return",
    description: "Boot return",
    quantity: "0.5",
    unitPrice: "100",
    date: "2026-12-11",
  });
  assert.equal(credit.summary.balance, 150);

  const payment = await workflows.saveCustomerTransaction({
    customerId: "C-0001",
    type: "payment",
    amount: "25",
    paymentMethod: "M-Pesa",
    date: "2026-12-12",
  });
  assert.equal(payment.summary.totalTaken, 200);
  assert.equal(payment.summary.totalReturns, 50);
  assert.equal(payment.summary.totalPaid, 25);
  assert.equal(payment.summary.balance, 125);
  assert.equal(payment.summary.lastDate, "2026-12-12");
  assert.equal(payment.summary.transactionCount, 3);
  assert.equal((await api.get("customers", 1)).balance, 125);
  assert.equal((await api.getAll("customer_txns")).length, 3);

  const updated = await workflows.saveCustomerTransaction({
    id: debit.id,
    customerId: "C-0001",
    type: "item",
    description: "Work boots - corrected",
    quantity: "3",
    unitPrice: "100",
    date: "2026-12-13",
  });
  assert.equal(updated.summary.totalTaken, 300);
  assert.equal(updated.summary.balance, 225);
  assert.equal(updated.summary.lastDate, "2026-12-13");
  assert.equal((await api.getAll("customer_txns")).length, 3);
  assert.equal((await api.get("customers", 1)).balance, 225);

  assert.throws(
    () => workflows.saveCustomerTransaction({
      customerId: "C-0001",
      type: "payment",
      amount: "-1",
      date: "2026-12-12",
    }),
    /greater than zero/,
  );
  assert.throws(
    () => workflows.saveCustomerTransaction({
      customerId: "C-0001",
      type: "payment",
      amount: "10",
      date: "2026-02-31",
    }),
    /valid transaction date/,
  );
  assert.equal((await api.getAll("customer_txns")).length, 3);
});

test("editing and partially returning a credit sale reconciles stock and account ledger atomically", async () => {
  const { api, workflows } = createInventoryHarness({
    items: [{
      id: 1,
      code: "BOOT-01",
      name: "Work boots",
      qty: 3,
      buyPrice: 50,
      sellPrice: 100,
      isRecord: false,
    }],
    sales: [{
      id: 1,
      itemId: 1,
      itemCode: "BOOT-01",
      itemName: "Work boots",
      qty: 2,
      priceUsed: 100,
      buyPrice: 50,
      revenue: 200,
      profit: 100,
      businessDate: "2026-12-10",
      date: "2026-12-10T10:00:00.000Z",
      paymentMethod: "credit",
      paymentBreakdown: [{ method: "credit", amount: 200 }],
      customerId: "C-0001",
      customerTxnId: 1,
      isRecord: false,
    }],
    customers: [{
      id: 1,
      customerId: "C-0001",
      name: "Customer One",
      balance: 200,
    }],
    customer_txns: [{
      id: 1,
      customerId: "C-0001",
      customerName: "Customer One",
      type: "item",
      itemName: "Work boots",
      qty: 2,
      unitPrice: 100,
      totalValue: 200,
      amount: 200,
      sourceSaleId: 1,
      date: "2026-12-10",
    }],
    business_days: [{
      id: 1,
      businessDate: "2026-12-10",
      status: "OPEN",
    }],
  });
  const day = workflows.todayDate();
  const sale = await api.get("sales", 1);
  sale.businessDate = day;
  await api.runStoreTransaction((stores) => stores.put("sales", sale));
  const transaction = await api.get("customer_txns", 1);
  transaction.date = day;
  await api.runStoreTransaction((stores) => stores.put("customer_txns", transaction));
  const businessDay = await api.get("business_days", 1);
  businessDay.businessDate = day;
  await api.runStoreTransaction((stores) => stores.put("business_days", businessDay));

  const edited = await workflows.editSale(1, { quantity: "3", unitPrice: "120" });
  assert.equal(edited.revenue, 360);
  assert.equal(edited.profit, 210);
  assert.equal(edited.paymentBreakdown[0].amount, 360);
  assert.equal((await api.get("items", 1)).qty, 2);
  assert.equal((await api.get("customer_txns", 1)).totalValue, 360);
  assert.equal((await api.get("customers", 1)).balance, 360);
  assert.equal((await api.getAll("stock_moves")).at(-1).delta, -1);

  await assert.rejects(
    workflows.editSale(1, { quantity: "6", unitPrice: "120" }),
    /Not enough stock/,
  );
  assert.equal((await api.get("sales", 1)).qty, 3);
  assert.equal((await api.get("items", 1)).qty, 2);

  const partial = await workflows.returnSale(1, {
    quantity: "1",
    unitPrice: "120",
    paymentMethod: "cash",
  });
  assert.equal(partial.qty, -1);
  assert.equal(partial.revenue, -120);
  assert.equal(partial.profit, -70);
  assert.equal((await api.get("items", 1)).qty, 3);
  assert.equal((await api.get("sales", 1)).returnedQty, 1);
  assert.equal((await api.get("customers", 1)).balance, 240);
  assert.equal((await api.getAll("stock_moves")).at(-1).delta, 1);

  await assert.rejects(
    workflows.returnSale(1, {
      quantity: "3",
      unitPrice: "120",
      paymentMethod: "cash",
    }),
    /exceeds the unreturned/,
  );
  assert.equal((await api.getAll("sales")).length, 2);
  assert.equal((await api.get("items", 1)).qty, 3);

  await workflows.returnSale(1, {
    quantity: "2",
    unitPrice: "120",
    paymentMethod: "cash",
  });
  assert.equal((await api.get("items", 1)).qty, 5);
  assert.equal((await api.get("customers", 1)).balance, 0);
  assert.equal((await api.get("sales", 1)).returnedQty, 3);
  assert.equal((await api.getAll("sales")).length, 3);
});

test("sale edits and returns affect only the recorded footwear size", async () => {
  const { api, workflows } = createInventoryHarness({
    items: [{
      id: 1,
      code: "SHOE-01",
      name: "Everyday shoe",
      qty: 6,
      isShoe: true,
      isRecord: false,
    }],
    shoe_sizes: [
      { id: 10, itemId: 1, itemCode: "SHOE-01", size: "38", qty: 4 },
      { id: 11, itemId: 1, itemCode: "SHOE-01", size: "39", qty: 2 },
    ],
    sales: [{
      id: 1,
      itemId: 1,
      itemCode: "SHOE-01",
      itemName: "Everyday shoe · 38",
      itemSize: "38",
      qty: 1,
      priceUsed: 200,
      buyPrice: 100,
      revenue: 200,
      businessDate: "2026-12-10",
      date: "2026-12-10T10:00:00.000Z",
      paymentMethod: "cash",
      isRecord: false,
    }],
    business_days: [{ id: 1, businessDate: "2026-12-10", status: "OPEN" }],
  });
  const day = workflows.todayDate();
  const sale = await api.get("sales", 1);
  sale.businessDate = day;
  await api.runStoreTransaction((stores) => stores.put("sales", sale));
  const businessDay = await api.get("business_days", 1);
  businessDay.businessDate = day;
  await api.runStoreTransaction((stores) => stores.put("business_days", businessDay));

  await workflows.editSale(1, { quantity: "2", unitPrice: "200" });
  assert.equal((await api.get("shoe_sizes", 10)).qty, 3);
  assert.equal((await api.get("shoe_sizes", 11)).qty, 2);
  assert.equal((await api.get("items", 1)).qty, 5);

  await workflows.returnSale(1, {
    quantity: "1",
    unitPrice: "200",
    paymentMethod: "mpesa",
  });
  assert.equal((await api.get("shoe_sizes", 10)).qty, 4);
  assert.equal((await api.get("shoe_sizes", 11)).qty, 2);
  assert.equal((await api.get("items", 1)).qty, 6);
});

test("CSV import parses quoted fields and rolls back duplicate SKU rows", async () => {
  const { api, workflows } = createInventoryHarness({});
  const parsed = workflows.parseInventoryCsv(
    'Name,SKU,Qty,Buy Price,Sell Price,Description\r\n"Shirt, blue",SH-1,2,100,180,"Cotton, size M"\r\n',
  );
  assert.equal(parsed[0].name, "Shirt, blue");
  assert.equal(parsed[0].description, "Cotton, size M");
  await workflows.importInventoryRows(parsed);
  assert.equal((await api.getAll("items")).length, 1);
  assert.equal((await api.getAll("items"))[0].qty, 2);

  assert.throws(
    () => workflows.importInventoryRows([
      { name: "A", code: "DUP-1", qty: 1 },
      { name: "B", code: "DUP-1", qty: 2 },
    ]),
    /duplicate SKU/,
  );
  assert.equal((await api.getAll("items")).length, 1);
});

test("business-day reconciliation stores opening, tender, expense, and variance totals", async () => {
  const { api, workflows } = createInventoryHarness({
    business_days: [],
    sales: [],
    finances: [],
  });
  const businessDate = workflows.todayDate();
  await api.runStoreTransaction((stores) => {
    stores.put("business_days", {
      id: 1,
      businessDate,
      status: "OPEN",
      reconciliation: {
        step: "opening_locked",
        opening: { cash: 100, till: 20, mpesa: 30, total: 150 },
      },
    });
    stores.put("sales", {
      id: 1,
      businessDate,
      qty: 2,
      priceUsed: 125,
      buyPrice: 80,
      revenue: 250,
      profit: 90,
      paymentBreakdown: [
        { method: "cash", amount: 100 },
        { method: "mpesa", amount: 150 },
      ],
    });
    stores.put("sales", {
      id: 2,
      businessDate,
      qty: 1,
      priceUsed: 100,
      buyPrice: 70,
      revenue: 100,
      profit: 30,
      paymentMethod: "credit",
      paymentBreakdown: [],
    });
    stores.put("finances", { id: 1, type: "investment", amount: 7, date: businessDate });
    stores.put("finances", { id: 2, type: "expense", amount: 8, date: businessDate });
    stores.put("finances", { id: 3, type: "withdrawal", amount: 1, date: businessDate });
  });

  const day = await workflows.reconcileBusinessDay({
    injected: 10,
    cash: 350,
    till: 20,
    mpesa: 180,
    expenses: 5,
    withdrawn: 2,
  });
  assert.equal(day.status, "CLOSED");
  assert.equal(day.reconciliation.system.totalRevenue, 350);
  assert.equal(day.reconciliation.system.receivedRevenue, 250);
  assert.equal(day.reconciliation.system.cashRevenue, 100);
  assert.equal(day.reconciliation.system.mpesaRevenue, 150);
  assert.equal(day.reconciliation.analysis.expectedTotal, 400);
  assert.equal(day.reconciliation.analysis.actualTotal, 567);
  assert.equal(day.reconciliation.analysis.variance, 167);
  assert.equal(day.reconciliation.analysis.netMovement, 253);
  assert.equal(day.financesSummary.injected, 7);
  assert.equal(day.cashVariance, 150);
});

test("business-day reconciliation refuses sales with unknown revenue without closing the day", async () => {
  const { api, workflows } = createInventoryHarness({
    business_days: [],
    sales: [],
  });
  const businessDate = workflows.todayDate();
  await api.runStoreTransaction((stores) => {
    stores.put("business_days", {
      id: 1,
      businessDate,
      status: "OPEN",
      reconciliation: {
        step: "opening_locked",
        opening: { cash: 0, till: 0, mpesa: 0, total: 0 },
      },
    });
    stores.put("sales", { id: 1, businessDate, qty: 1 });
  });

  await assert.rejects(
    workflows.reconcileBusinessDay({
      injected: 0,
      cash: 0,
      till: 0,
      mpesa: 0,
      expenses: 0,
      withdrawn: 0,
    }),
    /no usable revenue or price/,
  );
  assert.equal((await api.get("business_days", 1)).status, "OPEN");
});
