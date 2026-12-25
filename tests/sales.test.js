const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const engineSource = fs.readFileSync(
  path.join(root, "Sync_Core_plugin", "src", "sync-engine.js"),
  "utf8",
);
const stagingEngineSource = fs.readFileSync(
  path.join(root, "staging", "Sync_Core_plugin", "src", "sync-engine.js"),
  "utf8",
);
const salesSource = fs.readFileSync(
  path.join(root, "Sales", "sales.js"),
  "utf8",
);
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);

function extractFunction(source, name) {
  const declaration = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  assert.ok(match, `Expected function ${name} to exist`);
  const start = match.index;
  const signatureEnd = source.indexOf(") {", match.index);
  assert.notEqual(signatureEnd, -1, `Expected function ${name} to have a body`);
  const openingBrace = signatureEnd + 2;
  let depth = 0;
  let state = "code";
  let escaped = false;

  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (state === "line-comment") {
      if (character === "\n") state = "code";
      continue;
    }
    if (state === "block-comment") {
      if (character === "*" && next === "/") {
        state = "code";
        index += 1;
      }
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (
        (state === "single" && character === "'") ||
        (state === "double" && character === '"') ||
        (state === "template" && character === "`")
      )
        state = "code";
      continue;
    }
    if (character === "/" && next === "/") {
      state = "line-comment";
      index += 1;
    } else if (character === "/" && next === "*") {
      state = "block-comment";
      index += 1;
    } else if (character === "'") state = "single";
    else if (character === '"') state = "double";
    else if (character === "`") state = "template";
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0)
      return source.slice(start, index + 1);
  }
  throw new Error(`Could not find the end of ${name}`);
}

function createContext(functionSources, globals = {}) {
  const context = vm.createContext(globals);
  vm.runInContext(functionSources.join("\n"), context);
  return context;
}

for (const [environment, source] of [
  ["production", engineSource],
  ["Staging", stagingEngineSource],
]) {
  test(`item natural keys keep different footwear sizes separate in ${environment}`, () => {
    const context = createContext([
      extractFunction(source, "_fbSlug"),
      extractFunction(source, "stableItemFbId"),
      extractFunction(source, "_itemNaturalKey"),
    ]);
    const size42 = context._itemNaturalKey({
      code: "ABC",
      name: "Runner",
      isShoe: true,
      dedupKey: "shoe:abc:42",
    });
    const size43 = context._itemNaturalKey({
      code: "ABC",
      name: "Runner",
      isShoe: true,
      dedupKey: "shoe:abc:43",
    });
    assert.notEqual(size42, size43);
    assert.equal(
      context.stableItemFbId({
        code: "ABC",
        isShoe: true,
        dedupKey: "shoe:abc:42",
      }),
      "itm_abc_shoe_abc42",
    );
  });
}

test("split tenders are allocated across cart lines without losing cents", () => {
  const context = createContext([
    extractFunction(salesSource, "_moneyCents"),
    extractFunction(salesSource, "_allocatePayments"),
  ]);
  const result = context._allocatePayments(
    [6, 4],
    [
      { method: "cash", amount: 3 },
      { method: "mpesa", amount: 7 },
    ],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(result)), [
    [
      { method: "cash", amount: 3 },
      { method: "mpesa", amount: 3 },
    ],
    [{ method: "mpesa", amount: 4 }],
  ]);
});

for (const [environment, source] of [
  ["production", salesSource],
]) {
  test(`prepaid ledger tenders validate available and previously applied balances in ${environment}`, async () => {
    let toastMessage = "";
    const context = createContext(
      [extractFunction(source, "_validateLedgerTender")],
      {
        window: {
          getBusinessLedgerSnapshot: async () => ({
            customerDeposits: 30,
            vouchers: 0,
          }),
        },
        toast: (message) => {
          toastMessage = message;
        },
      },
    );

    assert.equal(
      await context._validateLedgerTender("customer_deposit", 40, {
        paymentMethod: "cash",
        revenue: 40,
        paymentBreakdown: [
          { method: "customer_deposit", amount: 10 },
          { method: "cash", amount: 30 },
        ],
      }),
      true,
    );
    assert.equal(
      await context._validateLedgerTender("customer_deposit", 41, {
        paymentMethod: "cash",
        revenue: 41,
        paymentBreakdown: [
          { method: "customer_deposit", amount: 10 },
          { method: "cash", amount: 31 },
        ],
      }),
      false,
    );
    assert.match(toastMessage, /deposits do not cover/i);
  });
}

test("business-day totals split tender revenue and preserve unknown legacy profit", () => {
  const context = createContext([
    extractFunction(appSource, "_businessDaySalesTotals"),
    extractFunction(appSource, "_saleHasPaymentMethod"),
    extractFunction(appSource, "_businessDayPaymentTotals"),
  ]);
  const sales = [
    {
      qty: 2,
      actualPrice: 50,
      revenue: 100,
      profit: null,
      paymentMethod: "split",
      paymentBreakdown: [
        { method: "cash", amount: 40 },
        { method: "mpesa", amount: 60 },
      ],
    },
    { qty: 1, actualPrice: 20, buyPrice: 8, paymentMethod: "till" },
  ];
  assert.equal(context._businessDayPaymentTotals(sales, "cash").revenue, 40);
  assert.equal(context._businessDayPaymentTotals(sales, "mpesa").revenue, 60);
  assert.equal(context._businessDayPaymentTotals(sales, "till").revenue, 20);
  assert.equal(context._saleHasPaymentMethod(sales[0], "mpesa"), true);
  assert.equal(context._saleHasPaymentMethod(sales[0], "till"), false);
  const totals = context._businessDaySalesTotals(sales);
  assert.equal(totals.revenue, 120);
  assert.equal(totals.profit, 12);
  assert.equal(totals.unknownProfit, 1);

  const trackedSale = {
    itemId: 7,
    itemCode: "RICE-1",
    isRecord: false,
    qty: 3,
    actualPrice: 15,
    buyPrice: 10,
    revenue: 45,
    profit: 15,
    paymentMethod: "cash",
    businessDate: "2026-12-16",
  };
  const trackedTotals = context._businessDaySalesTotals([trackedSale]);
  assert.equal(trackedTotals.revenue, 45);
  assert.equal(trackedTotals.profit, 15);
  assert.equal(trackedTotals.itemsSold, 3);
  assert.equal(
    context._businessDayPaymentTotals([trackedSale], "cash").revenue,
    45,
  );
});

test("history date offset handles year rollover", () => {
  const context = createContext([
    extractFunction(salesSource, "_historyDateOffset"),
  ]);
  assert.equal(context._historyDateOffset("2026-12-31", 1), "2027-01-01");
  assert.equal(context._historyDateOffset("2028-03-01", -1), "2028-02-29");
});

test("Onchari can edit any sale and resolve its business day", () => {
  const businessDays = [
    { businessDate: "2020-01-02", status: "LOCKED" },
    { businessDate: "2026-12-14", status: "CLOSED" },
    { businessDate: "2026-12-15", status: "OPEN" },
  ];
  for (const source of [salesSource]) {
    const context = createContext([
      extractFunction(source, "_historySaleDate"),
      extractFunction(source, "_isOnchari"),
      extractFunction(source, "_canEditSale"),
      extractFunction(source, "_onchariSaleBusinessDay"),
    ]);
    const user = { username: "onchari", role: "super" };
    assert.equal(context._isOnchari(user), true);
    assert.equal(
      context._isOnchari({ username: "vanice", role: "super" }),
      false,
    );
    assert.equal(context._canEditSale(user, false), true);
    assert.equal(
      context._canEditSale({ username: "vanice", role: "super" }, true),
      true,
    );
    assert.equal(
      context._canEditSale({ username: "vanice", role: "super" }, false),
      false,
    );
    for (const day of businessDays) {
      const matched = context._onchariSaleBusinessDay(
        { businessDate: day.businessDate },
        user,
        businessDays,
      );
      assert.equal(matched.businessDate, day.businessDate);
    }
    assert.equal(
      context._onchariSaleBusinessDay(
        { businessDate: "2026-12-14" },
        { username: "vanice", role: "super" },
        businessDays,
      ),
      null,
    );
    assert.equal(
      context._onchariSaleBusinessDay(
        { businessDate: "2019-01-01" },
        user,
        businessDays,
      ),
      null,
    );
  }
});

test("editing a previous-day sale refreshes its stored sales totals", async () => {
  const records = [
    {
      id: 1,
      businessDate: "2026-12-14",
      qty: 2,
      actualPrice: 30,
      buyPrice: 10,
      revenue: 60,
      profit: 40,
    },
    {
      id: 2,
      businessDate: "2026-12-14",
      qty: 1,
      actualPrice: 50,
      buyPrice: 20,
      revenue: 50,
      profit: 30,
    },
  ];
  for (const source of [salesSource]) {
    const context = createContext(
      [
        extractFunction(appSource, "_businessDaySalesTotals"),
        extractFunction(source, "_historySaleDate"),
        extractFunction(source, "_updatedBusinessDaySalesSummary"),
      ],
      { dbAll: async (store) => (store === "sales" ? records : []) },
    );
    const reconciliation = { step: "reconciled", analysis: { variance: 0 } };
    const updated = await context._updatedBusinessDaySalesSummary(
      {
        id: 14,
        businessDate: "2026-12-14",
        status: "LOCKED",
        reconciliation,
      },
      {
        ...records[0],
        qty: 3,
        actualPrice: 35,
        revenue: 105,
        profit: 75,
      },
    );
    assert.equal(updated.salesCount, 2);
    assert.equal(updated.revenue, 155);
    assert.equal(updated.profit, 105);
    assert.equal(updated.itemsSold, 4);
    assert.equal(updated.unknownRevenueCount, 0);
    assert.equal(updated.unknownProfitCount, 0);
    assert.equal(updated.status, "LOCKED");
    assert.deepEqual(
      JSON.parse(JSON.stringify(updated.reconciliation)),
      reconciliation,
    );
  }
});

test("previous-day sale edits persist day totals with the sale atomically", async () => {
  for (const source of [appSource]) {
    const transactionStores = [];
    const writes = [];
    let syncId = 0;
    const db = {
      objectStoreNames: { contains: () => true },
      transaction(stores) {
        transactionStores.push(stores);
        const tx = {
          objectStore(name) {
            return {
              put(value) {
                writes.push({ store: name, operation: "put", value });
              },
              add(value) {
                writes.push({ store: name, operation: "add", value });
              },
              get(key) {
                const request = {};
                queueMicrotask(() => {
                  request.result =
                    key === "state"
                      ? { key: "state", clock: 4, clientId: "test-client" }
                      : undefined;
                  request.onsuccess?.({ target: request });
                  queueMicrotask(() => tx.oncomplete?.());
                });
                return request;
              },
            };
          },
        };
        return tx;
      },
    };
    const context = createContext(
      [
        extractFunction(engineSource, "stableSaleFbId"),
        extractFunction(source, "persistSaleEditAtomically"),
      ],
      {
        db,
        _dbReady: () => true,
        _appDbReady: true,
        _syncClock: 0,
        _syncOutboxEnabled: () => true,
        _syncClient: () => "test-client",
        _syncUuid: () => `test-mutation-${++syncId}`,
        _prepareSyncRecord(collection, record) {
          record.fbId = record.fbId || `${collection}_${record.id}`;
        },
        _queueRecord(collection, record, operation, clock) {
          return { collection, record: { ...record }, operation, clock };
        },
        _notifySyncLocalChange() {},
      },
    );
    const sale = { id: 21, qty: 2, revenue: 70 };
    const businessDay = {
      id: 14,
      businessDate: "2026-12-14",
      status: "LOCKED",
      salesCount: 1,
      revenue: 70,
    };
    await context.persistSaleEditAtomically({
      sale,
      businessDay,
      delta: 0,
      actor: "onchari",
    });
    assert.deepEqual(
      Array.from(transactionStores[0]).sort(),
      ["business_days", "sales", "sync_meta", "sync_queue"].sort(),
    );
    assert.ok(
      writes.some(
        (write) =>
          write.store === "business_days" &&
          write.operation === "put" &&
          write.value.id === businessDay.id,
      ),
    );
    assert.deepEqual(
      writes
        .filter((write) => write.store === "sync_queue")
        .map((write) => write.value.collection),
      ["sales", "business_days"],
    );
  }
});

test("bounded history uses date indexes with a 10,000-sale archive", async () => {
  const from = "2026-10-01";
  const to = "2026-10-03";
  const inRange = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    businessDate: `2026-10-0${1 + (index % 3)}`,
  }));
  const timestampMatches = inRange.slice(20).concat([
    { id: 10001, date: "2026-10-02T15:00:00.000Z" },
  ]);
  const archive = inRange.concat(
    Array.from({ length: 10000 }, (_, index) => ({
      id: index + 20000,
      businessDate: "2025-01-01",
    })),
  );
  const indexReads = [];
  let fullScans = 0;
  const indexData = {
    idx_business_date: inRange,
    idx_date: timestampMatches,
  };
  const db = {
    objectStoreNames: { contains: (name) => name === "sales" },
    transaction() {
      return {
        objectStore() {
          return {
            indexNames: { contains: () => true },
            index(name) {
              return {
                getAll() {
                  indexReads.push(name);
                  const request = { result: indexData[name] };
                  queueMicrotask(() => request.onsuccess());
                  return request;
                },
              };
            },
          };
        },
      };
    },
  };
  const context = createContext(
    [
      extractFunction(salesSource, "_historyDateOffset"),
      extractFunction(salesSource, "_historyDateStartIso"),
      extractFunction(salesSource, "_historySalesForRange"),
    ],
    {
      db,
      IDBKeyRange: {
        bound: (...args) => args,
        upperBound: (...args) => args,
      },
      dbAll: async () => {
        fullScans += 1;
        return archive;
      },
      _saleMatchesHistoryRange(sale, range, today) {
        const date = sale.businessDate || sale.date.slice(0, 10);
        return date >= range.from && date <= range.to && date <= today;
      },
    },
  );
  const result = await context._historySalesForRange(
    { from, to },
    "2026-10-04",
  );
  assert.deepEqual(indexReads.sort(), ["idx_business_date", "idx_date"]);
  assert.equal(fullScans, 0);
  assert.equal(result.length, 41);
});

test("sale migration invariant rejects any financial or quantity change", () => {
  const context = createContext([
    extractFunction(appSource, "_saleNumericFigureSnapshot"),
    extractFunction(appSource, "_assertSaleFiguresPreserved"),
  ]);
  const before = context._saleNumericFigureSnapshot({
    qty: 0,
    buyPrice: 120,
    sellPrice: 200,
    priceUsed: 180,
    actualPrice: 180,
    revenue: 0,
    profit: 60,
  });
  assert.doesNotThrow(() => {
    context._assertSaleFiguresPreserved(before, {
      qty: 0,
      buyPrice: 120,
      sellPrice: 200,
      priceUsed: 180,
      actualPrice: 180,
      revenue: 0,
      profit: 60,
      paymentMethod: "cash",
    });
  });
  assert.throws(
    () =>
      context._assertSaleFiguresPreserved(before, {
        qty: 1,
        buyPrice: 120,
        sellPrice: 200,
        priceUsed: 180,
        actualPrice: 180,
        revenue: 180,
        profit: 60,
      }),
    /Sale migration attempted to change/,
  );
});

test("development rebuild preserves existing sale and business-day snapshots", () => {
  assert.match(
    appSource,
    /const preservedSales = await dbAll\(STORES\.SALES\)/,
  );
  assert.match(
    appSource,
    /const preservedBusinessDays = await dbAll\(STORES\.BDAYS\)/,
  );
  assert.match(appSource, /await seedDevDatabase\(\{ preserveSales: true \}\)/);
});

test("quick sale without inventory writes only the sale and its sync record", async () => {
  const transactionStores = [];
  const records = { sales: [], sync_queue: [], sync_meta: [] };
  records.sync_meta.push({
    key: "state",
    clock: 4,
    clientId: "test-client",
  });
  let nextSaleId = 1;
  const db = {
    objectStoreNames: { contains: () => true },
    transaction(names) {
      transactionStores.push(names);
      const callbacks = [];
      let draining = false;
      const tx = {
        objectStore(name) {
          return {
            add(value) {
              const request = {};
              callbacks.push(() => {
                if (!records[name]) records[name] = [];
                const saved = { ...value };
                if (name === "sales") saved.id = nextSaleId++;
                records[name].push(saved);
                request.result = saved.id;
                request.onsuccess?.({ target: request });
              });
              drain();
              return request;
            },
            get(key) {
              const request = {};
              callbacks.push(() => {
                request.result = records[name].find((record) => record.key === key);
                request.onsuccess?.({ target: request });
              });
              drain();
              return request;
            },
            put(value) {
              callbacks.push(() => {
                if (!records[name]) records[name] = [];
                const recordKey = value.key ?? value.id;
                const index = records[name].findIndex(
                  (record) => (record.key ?? record.id) === recordKey,
                );
                if (index >= 0) records[name][index] = { ...value };
                else records[name].push({ ...value });
              });
              drain();
            },
          };
        },
        abort() {
          tx.onabort?.();
        },
      };
      function drain() {
        if (draining) return;
        draining = true;
        queueMicrotask(() => {
          while (callbacks.length) callbacks.shift()();
          tx.oncomplete?.();
          draining = false;
        });
      }
      return tx;
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "persistQuickSaleWithoutInventory"),
      extractFunction(appSource, "persistQuickSellAtomically"),
    ],
    {
      db,
      _dbReady: () => true,
      _appDbReady: true,
      _syncClock: 0,
      _syncOutboxEnabled: () => true,
      _syncClient: () => "test-client",
      _syncUuid: () => "test-mutation",
      _prepareSyncRecord(_store, record) {
        record.fbId = record.fbId || "sale_test";
        record._syncMutationId = record._syncMutationId || "test-mutation";
      },
      _queueRecord(collection, record, operation, clock) {
        return { collection, record: { ...record }, operation, clock };
      },
      stableSaleFbId: (sale) => `sale_${sale.id}`,
      _notifySyncLocalChange() {},
      currentUser: { username: "tester" },
    },
  );
  const sale = {
    itemName: "Unlisted item",
    qty: 1,
    sellPrice: 25,
    revenue: 25,
    businessDate: "2026-11-23",
  };
  const result = await context.persistQuickSellAtomically({
    item: {
      id: null,
      name: "Unlisted item",
      code: "",
      type: "",
      buyPrice: null,
    },
    sale,
    addToInventory: false,
  });
  assert.deepEqual(
    JSON.parse(JSON.stringify(transactionStores)),
    [["sales", "sync_queue", "sync_meta"]],
  );
  assert.equal(records.sales.length, 1);
  assert.equal(records.sales[0].itemId, null);
  assert.equal(records.sales[0].offStock, true);
  assert.equal(records.sales[0].profit, 0);
  assert.equal(records.sync_queue.length, 1);
  assert.equal(records.sync_queue[0].collection, "sales");
  assert.equal(records.wishlist, undefined);
  assert.equal(records.items, undefined);
  assert.equal(result.sale.id, 1);
});

test("sale quantity fields default to one", () => {
  for (const htmlPath of [
    path.join(root, "Sales", "sales.html"),
    path.join(root, "staging", "Sales", "sales.html"),
  ]) {
    const html = fs.readFileSync(htmlPath, "utf8");
    assert.match(
      html,
      /id="quick-sell-qty"[^>]*min="1"[^>]*value="1"/,
    );
    assert.match(html, /id="sm-qty"[^>]*min="1"[^>]*value="1"/);
  }

  for (const source of [
    salesSource,
    fs.readFileSync(path.join(root, "staging", "Sales", "sales.js"), "utf8"),
  ]) {
    assert.match(source, /setValue\("quick-sell-qty", "1"\)/);
  }
});

test("quick sale validates required inventory fields and explicit unknown cost", () => {
  const context = createContext([
    extractFunction(salesSource, "_quickSellValidationError"),
  ]);
  const validSaleOnly = {
    name: "Unlisted item",
    qty: 2,
    stockQty: 2,
    sellPrice: 25,
    buyPrice: 10,
    buyIsUnknown: false,
    category: "",
    code: "",
    itemIdRaw: "",
    addToInventory: false,
    isRecord: true,
  };
  const validate = context._quickSellValidationError;
  assert.equal(validate(validSaleOnly), null);
  assert.equal(
    validate({ ...validSaleOnly, addToInventory: true }),
    "Choose a category before adding this item to inventory.",
  );
  assert.equal(
    validate({
      ...validSaleOnly,
      addToInventory: true,
      category: "Shoes",
    }),
    "Enter a code before adding this item to inventory.",
  );
  assert.equal(
    validate({
      ...validSaleOnly,
      addToInventory: true,
      category: "Shoes",
      code: "SH-1",
      buyPrice: NaN,
    }),
    "Enter a buy price or mark it as unknown.",
  );
  assert.equal(
    validate({
      ...validSaleOnly,
      addToInventory: true,
      category: "Shoes",
      code: "SH-1",
      buyPrice: null,
      buyIsUnknown: true,
    }),
    null,
  );
  assert.equal(
    validate({ ...validSaleOnly, qty: 1.5 }),
    "Quantity must be a whole number from 1 to 999,999.",
  );
  assert.equal(
    validate({
      ...validSaleOnly,
      addToInventory: true,
      category: "Shoes",
      code: "SH-1",
      isRecord: false,
      stockQty: 1,
    }),
    "Stock quantity must be at least the quantity being sold.",
  );
});

test("quick sale adds a cart line without persisting it", async () => {
  const fields = {
    "quick-sell-name": { value: "Mystery item" },
    "quick-sell-qty": { value: "1" },
    "quick-sell-stock-qty": { value: "0" },
    "quick-sell-price": { value: "25" },
    "quick-sell-buy": { value: "" },
    "quick-sell-buy-unknown": { checked: true },
    "quick-sell-category": { value: "" },
    "quick-sell-code": { value: "" },
    "quick-sell-item-id": { value: "" },
    "quick-sell-error": { hidden: true, textContent: "" },
    "quick-sell-submit": { disabled: false, innerHTML: "" },
  };
  const cart = [];
  let persisted = 0;
  let openedCart = 0;
  const context = createContext(
    [
      extractFunction(salesSource, "_quickSellValidationError"),
      extractFunction(salesSource, "submitQuickSell"),
    ],
    {
      _quickSellSaving: false,
      _quickSellAddToInventory: false,
      _quickSellIsRecord: true,
      _salesCart: cart,
      document: { getElementById: (id) => fields[id] || null },
      sanitiseCode: (code) => code,
      requireCurrentOpenDay: async () => "2026-11-23",
      dbGet: async () => null,
      requestManagerApproval: async () => null,
      renderSalesCart() {},
      closeQuickSell() {},
      openSalesCartPage() {
        openedCart += 1;
      },
      persistQuickSellAtomically() {
        persisted += 1;
      },
      toast() {},
      console,
    },
  );
  await context.submitQuickSell();
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quickSale, true);
  assert.equal(cart[0].addToInventory, false);
  assert.equal(cart[0].sale.profit, 0);
  assert.equal(persisted, 0);
  assert.equal(openedCart, 1);
});

test("cart and receipt steps switch views and receipt printing defaults off", () => {
  const elements = {
    "page-sell": { classList: { contains: () => true } },
    "sales-main-view": { hidden: false },
    "sales-cart-page": { hidden: true },
    "sales-receipt-page": { hidden: true },
    "quick-sell-page": { hidden: true },
  };
  const context = createContext(
    [
      extractFunction(salesSource, "openSalesCartPage"),
      extractFunction(salesSource, "openSalesReceiptPage"),
    ],
    {
      _salesCart: [{ sale: { qty: 1 } }],
      document: { getElementById: (id) => elements[id] || null },
      renderSalesCart() {},
      showPage() {},
      window: { scrollTo() {} },
    },
  );
  context.openSalesCartPage();
  assert.equal(elements["sales-main-view"].hidden, true);
  assert.equal(elements["sales-cart-page"].hidden, false);
  assert.equal(elements["sales-receipt-page"].hidden, true);

  context.openSalesReceiptPage();
  assert.equal(elements["sales-cart-page"].hidden, true);
  assert.equal(elements["sales-receipt-page"].hidden, false);
  assert.match(
    salesHtml,
    /<input id="sales-print-receipt" type="checkbox" \/>/,
  );
});

function createQuickSellGuardContext(businessDate) {
  const fields = {
    "quick-sell-name": { value: "Sample item" },
    "quick-sell-qty": { value: "1" },
    "quick-sell-stock-qty": { value: "1" },
    "quick-sell-price": { value: "10" },
    "quick-sell-buy": { value: "" },
    "quick-sell-buy-unknown": { checked: true },
    "quick-sell-category": { value: "General" },
    "quick-sell-code": { value: "TEST-1" },
    "quick-sell-item-id": { value: "" },
    "quick-sell-error": { hidden: true, textContent: "" },
    "quick-sell-submit": { disabled: false, innerHTML: "" },
    "sell-search": { value: "" },
  };
  let savedSale = null;
  const context = createContext(
    [extractFunction(salesSource, "submitQuickSell")],
    {
      _quickSellSaving: false,
      _quickSellIsRecord: true,
      document: { getElementById: (id) => fields[id] || null },
      requireCurrentOpenDay: async () => businessDate,
      sanitiseCode: (code) => code,
      persistQuickSellAtomically: async ({ sale }) => {
        savedSale = { ...sale };
        return { sale: { ...sale } };
      },
      closeQuickSell() {},
      onSellSearch() {},
      showPage() {},
      toast() {},
      showSaleSuccess() {},
      refreshSalesAfterSave() {},
      console: { error() {} },
    },
  );
  return { context, fields, getSavedSale: () => savedSale };
}

test("quick sale validates the current business day before persistence", async () => {
  const successfulSale = createQuickSellGuardContext("2026-12-14");
  await successfulSale.context.submitQuickSell();
  assert.equal(successfulSale.getSavedSale().businessDate, "2026-12-14");

  const blockedSale = createQuickSellGuardContext(null);
  await blockedSale.context.submitQuickSell();
  assert.equal(blockedSale.getSavedSale(), null);
});

test("regular sale validates the current day and reports lock errors", async () => {
  let itemRead = false;
  let overlayHidden = false;
  const blockedSale = createContext(
    [extractFunction(salesSource, "confirmSaleUnlocked")],
    {
      currentSellItemId: 5,
      document: { getElementById: () => ({}) },
      _overlay: { show() {}, hide() { overlayHidden = true; } },
      requireCurrentOpenDay: async () => null,
      dbGet: async () => {
        itemRead = true;
      },
      console: { error() {} },
      toast() {},
    },
  );
  await blockedSale.confirmSaleUnlocked();
  assert.equal(itemRead, false);
  assert.equal(overlayHidden, true);

  const messages = [];
  const lockFailure = createContext(
    [extractFunction(salesSource, "confirmSale")],
    {
      currentSellItemId: 5,
      withSaleLock: async () => {
        throw new Error("Sale is busy");
      },
      console: { error() {} },
      toast: (message) => messages.push(message),
    },
  );
  await lockFailure.confirmSale();
  assert.match(messages[0], /Sale is busy/);
});

for (const [environment, source] of [
  ["production", salesSource],
]) {
  test(`tracked-item sale deducts stock and persists cash revenue in ${environment}`, async () => {
    const item = {
      id: 7,
      code: "RICE-1",
      name: "Rice",
      type: "Food",
      isRecord: false,
      qty: 5,
      sellPrice: 15,
      buyPrice: 10,
    };
    const fields = {
      "confirm-sale-btn": {},
      "sm-qty": { value: "3" },
      "sm-actual": { value: "" },
      "sm-buy": { value: "" },
      "quick-sell-payment": { value: "cash" },
      "quick-sell-page": { hidden: true },
      "sales-main-view": { hidden: false },
      "sell-search": { value: "" },
      "sell-results": { innerHTML: "" },
    };
    let persisted = null;
    const context = createContext(
      [extractFunction(source, "confirmSaleUnlocked")],
      {
        currentSellItemId: item.id,
        _isShoeSale: false,
        _sellShoeSize: null,
        _overlay: { show() {}, hide() {} },
        document: { getElementById: (id) => fields[id] || null },
        requireCurrentOpenDay: async () => "2026-12-16",
        dbGet: async () => item,
        _firstSalePrice: (...values) =>
          values.find(
            (value) =>
              value !== null &&
              value !== undefined &&
              value !== "" &&
              Number.isFinite(Number(value)),
          ),
        readableStockQty: async (currentItem) => currentItem.qty,
        Validate: { fail() {}, stock: () => true },
        _validateLedgerTender: async () => true,
        stableSaleFbId: () => "sale-7",
        persistSaleAtomically: async (record) => {
          persisted = {
            ...record,
            item: { ...record.item },
            sale: { ...record.sale },
          };
        },
        currentUser: null,
        window: {},
        closeSellModal() {},
        closeSheet() {},
        closeShoeSizeActions() {},
        showPage() {},
        fmt: String,
        toast() {},
        showSaleSuccess() {},
        refreshSalesAfterSave() {},
        console: { error() {} },
      },
    );

    await context.confirmSaleUnlocked();

    assert.equal(persisted.delta, -3);
    assert.equal(persisted.item.qty, 2);
    assert.equal(persisted.sale.revenue, 45);
    assert.equal(persisted.sale.paymentMethod, "cash");
    assert.equal(persisted.sale.isRecord, false);
    assert.equal(persisted.sale.businessDate, "2026-12-16");
  });
}

test("shoe sale shows the selected size's minimum price", async () => {
  const elements = {};
  [
    "sm-icon",
    "sm-name",
    "sm-meta",
    "sm-stock",
    "sm-sell",
    "sm-price-range",
    "sm-price-min-val",
    "sm-cur",
    "sm-qty",
    "sm-actual",
  ].forEach((id) => {
    elements[id] = { textContent: "", value: "", style: {} };
  });
  const context = createContext(
    [
      extractFunction(salesSource, "_firstSalePrice"),
      extractFunction(salesSource, "openSellShoeModal"),
    ],
    {
      dbGet: async () => ({
        id: 8,
        code: "SHOE-1",
        name: "Sample shoe",
        type: "Footwear",
        sellPrice: 1000,
        sellPriceMin: 900,
        buyPrice: 500,
      }),
      getShoeSizes: async () => [
        {
          id: 21,
          size: 42,
          sellPrice: 1200,
          sellPriceMin: 800,
          buyPrice: 600,
        },
      ],
      readableStockQty: async () => 3,
      getTypeObj: () => ({ emoji: "S", color: "red" }),
      document: { getElementById: (id) => elements[id] || null },
      _toggleSmBuyField() {},
      _showSellFormPage() {},
      updateSellModal() {},
      fmt: (value) => String(value),
      currency: "KES",
    },
  );

  await context.openSellShoeModal(8, 42);

  assert.equal(elements["sm-sell"].textContent, "1200");
  assert.equal(elements["sm-price-min-val"].textContent, "800");
  assert.equal(elements["sm-price-range"].style.display, "block");
});

test("history totals count missing costs and profits as unavailable", () => {
  const context = createContext(
    [
      extractFunction(salesSource, "_histSalesTotals"),
      extractFunction(salesSource, "_histUnavailableLabel"),
    ],
    {
      _saleQuantity: (sale) => Number(sale.qty) || 0,
      _saleBuyPrice: (sale) =>
        sale.buyPrice == null || sale.buyPrice === ""
          ? null
          : Number(sale.buyPrice),
      _saleUnitPrice: (sale) => Number(sale.actualPrice) || 0,
      fmtN: String,
    },
  );
  const totals = context._histSalesTotals([
    { qty: 1, actualPrice: 10, buyPrice: null, profit: null },
    { qty: 2, actualPrice: 20, buyPrice: 5, profit: "" },
  ]);

  assert.equal(totals.unknownCost, 1);
  assert.equal(totals.unknownProfit, 2);
  assert.equal(
    context._histUnavailableLabel(totals.unknownProfit),
    "Unavailable for 2 sales",
  );
});
