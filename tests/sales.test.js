const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const stagingRoot = path.join(root, "staging");
const hasStagingBuild = fs.existsSync(stagingRoot);
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const stockLedgerSource = fs.readFileSync(
  path.join(root, "Inventory", "stock-ledger.js"),
  "utf8",
);
const engineSource = fs.readFileSync(
  path.join(root, "plugins", "sync-core", "src", "sync-engine.js"),
  "utf8",
);
const stagingEnginePath = path.join(
  stagingRoot,
  "plugins",
  "sync-core",
  "src",
  "sync-engine.js",
);
const stagingEngineSource = hasStagingBuild
  ? fs.readFileSync(stagingEnginePath, "utf8")
  : engineSource;
const salesSource = fs.readFileSync(
  path.join(root, "Sales", "sales.js"),
  "utf8",
);
const salesServiceSource = fs.readFileSync(
  path.join(root, "Sales", "sales-service.js"),
  "utf8",
);
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);
function readStagingOrRoot(relativePath) {
  return fs.readFileSync(
    path.join(hasStagingBuild ? stagingRoot : root, relativePath),
    "utf8",
  );
}

test("opening the Sell tab does not force focus into search", async () => {
  const search = { focusCount: 0, focus() { this.focusCount += 1; } };
  const elements = {
    "sales-tab-sell": { classList: { toggle() {} } },
    "sales-tab-history": { classList: { toggle() {} } },
    "sales-slot-sell": { classList: { toggle() {} } },
    "sales-slot-history": { classList: { toggle() {} } },
    "sales-sub": { textContent: "" },
    "sell-search": search,
  };
  const context = vm.createContext({
    _activeSalesTab: "history",
    document: { getElementById: (id) => elements[id] || null },
    renderSellPage() {},
    renderList: async () => {},
    renderHistoryPage() {},
    saveLastView() {},
    console,
    toast() {},
  });
  vm.runInContext(extractFunction(salesSource, "showSalesTab"), context);

  context.showSalesTab("sell");
  await Promise.resolve();

  assert.equal(search.focusCount, 0);
  assert.equal(context._activeSalesTab, "sell");
});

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

test("sales persistence has one owner in the Sales service", () => {
  for (const name of [
    "persistSaleAtomically",
    "persistQuickSaleWithoutInventory",
    "persistQuickSellAtomically",
    "persistSaleEditAtomically",
    "persistSaleVoidAtomically",
  ]) {
    assert.match(salesServiceSource, new RegExp("function " + name + "\\("));
    assert.doesNotMatch(appSource, new RegExp("function " + name + "\\("));
  }
  const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.ok(
    indexSource.indexOf('"Sales/sales-service.js"') <
      indexSource.indexOf('"Sales/sales.js"'),
  );
});

test("missing sale items can be recovered from sale snapshots without replacing a conflicting product", async () => {
  const context = createContext(
    [extractFunction(appSource, "buildMissingSaleItemRecovery")],
    {
      dbAll: async () => [],
      types: [{ name: "Footwear" }],
      currentUser: { username: "reviewer" },
    },
  );
  const recovered = await context.buildMissingSaleItemRecovery({
    id: 33,
    itemId: 44,
    itemFbId: "item-cloud-44",
    itemCode: "SHOE-44",
    itemName: "Runner",
    itemSize: 42,
    buyPrice: 40,
    priceUsed: 80,
    qty: 1,
  });

  assert.equal(recovered.created, true);
  assert.equal(recovered.item.id, 44);
  assert.equal(recovered.item.code, "SHOE-44");
  assert.equal(recovered.item.type, "Footwear");
  assert.equal(recovered.item.isShoe, true);
  assert.equal(recovered.item.isRecord, false);
  assert.equal(recovered.item.qty, 0);
  assert.equal(recovered.item.buyPrice, 40);
  assert.equal(recovered.item.sellPrice, 80);
  assert.equal(recovered.item.fbId, "item-cloud-44");

  context.dbAll = async () => [{ id: 99, code: "shoe-44" }];
  await assert.rejects(
    context.buildMissingSaleItemRecovery({
      itemId: 44,
      itemCode: "SHOE-44",
      itemName: "Runner",
    }),
    /already uses this product code/,
  );
});

test("sale void commits a recovered footwear item and size with its stock movement", async () => {
  const operations = [];
  let tx;
  const stores = new Set([
    "items",
    "shoe_sizes",
    "sales",
    "stock_moves",
    "finances",
    "wishlist",
  ]);
  const context = createContext(
    [
      extractFunction(stockLedgerSource, "isStockRecordOnly"),
      "async " + extractFunction(salesServiceSource, "persistSaleVoidAtomically"),
    ],
    {
      _dbReady: () => true,
      _appDbReady: false,
      _syncOutboxEnabled: () => false,
      _syncClock: 0,
      _saleStockMoveId: () => "void-move",
      _nextHlc: () => ({ wallTime: 1, counter: 0, clientId: "test" }),
      _notifySyncLocalChange: () => {},
      stableSaleFbId: () => "sale-cloud-5",
      currentUser: { username: "reviewer" },
      db: {
        objectStoreNames: { contains: (name) => stores.has(name) },
        transaction(names) {
          tx = {
            error: null,
            objectStore(name) {
              return {
                add(record) {
                  operations.push({ type: "add", store: name, record });
                  const request = {};
                  const result = name === "items" ? 44 : 81;
                  queueMicrotask(() => {
                    request.onsuccess?.({ target: { result } });
                  });
                  return request;
                },
                put(record) {
                  operations.push({ type: "put", store: name, record });
                  if (name === "sales") {
                    setTimeout(() => tx.oncomplete?.(), 0);
                  }
                },
                delete(id) {
                  operations.push({ type: "delete", store: name, id });
                },
              };
            },
          };
          tx.storeNames = names;
          return tx;
        },
      },
    },
  );
  const recoveredItem = {
    id: 44,
    code: "SHOE-44",
    isShoe: true,
    isRecord: false,
    qty: 2,
  };
  const recoveredSize = {
    itemId: 44,
    itemCode: "SHOE-44",
    codeSize: "SHOE-44_42",
    size: 42,
    qty: 2,
    isRecord: false,
  };
  const sale = { id: 5, itemId: 44, qty: 2, isRecord: false };

  await context.persistSaleVoidAtomically({
    sale,
    item: recoveredItem,
    createItem: true,
    shoeSize: recoveredSize,
    restoreQty: 2,
  });

  assert.deepEqual(
    operations.slice(0, 2).map(({ type, store }) => [type, store]),
    [
      ["add", "items"],
      ["add", "shoe_sizes"],
    ],
  );
  assert.equal(operations[2].store, "stock_moves");
  assert.equal(operations[2].record.sizeId, "81");
  assert.equal(operations[3].store, "sales");
  assert.equal(sale.status, "cancelled");
  assert.ok(tx.storeNames.includes("items"));
  assert.ok(tx.storeNames.includes("shoe_sizes"));
  assert.ok(tx.storeNames.includes("stock_moves"));
});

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

for (const [environment, source] of [
  ["production", salesSource],
]) {
  test(`prepaid ledger tenders validate available and previously applied balances in ${environment}`, async () => {
    let toastMessage = "";
    const context = createContext(
      [
        extractFunction(source, "_normalizeDepositHolder"),
        extractFunction(source, "_validateLedgerTender"),
      ],
      {
        window: {
          getBusinessLedgerSnapshot: async () => ({
            customerDepositBalancesByParty: { "amina wanjiku": 30 },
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
        customerDepositHolder: "Amina Wanjiku",
        paymentBreakdown: [
          { method: "customer_deposit", amount: 10, party: "Amina Wanjiku" },
          { method: "cash", amount: 30 },
        ],
      }, "Amina Wanjiku"),
      true,
    );
    assert.equal(
      await context._validateLedgerTender("customer_deposit", 41, {
        paymentMethod: "cash",
        revenue: 41,
        customerDepositHolder: "Amina Wanjiku",
        paymentBreakdown: [
          { method: "customer_deposit", amount: 10, party: "Amina Wanjiku" },
          { method: "cash", amount: 31 },
        ],
      }, "Amina Wanjiku"),
      false,
    );
    assert.match(toastMessage, /deposit does not cover/i);
    assert.equal(
      await context._validateLedgerTender(
        "customer_deposit",
        1,
        {
          paymentMethod: "cash",
          revenue: 40,
          customerDepositHolder: "Amina Wanjiku",
          paymentBreakdown: [
            {
              method: "customer_deposit",
              amount: 10,
              party: "Amina Wanjiku",
            },
            { method: "cash", amount: 30 },
          ],
        },
        "Another customer",
      ),
      false,
    );
  });
}

test("sale edits rescale split tenders exactly and retain deposit holders", () => {
  const context = createContext([
    extractFunction(salesSource, "_scaleSalePaymentBreakdown"),
  ]);
  const scaled = context._scaleSalePaymentBreakdown(
    [
      { method: "cash", amount: 1.01 },
      { method: "mpesa", amount: 0.5 },
      {
        method: "customer_deposit",
        amount: 0.5,
        party: "Amina Wanjiku",
      },
    ],
    1,
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(scaled)),
    [
      { method: "cash", amount: 0.5 },
      { method: "mpesa", amount: 0.25 },
      {
        method: "customer_deposit",
        amount: 0.25,
        party: "Amina Wanjiku",
      },
    ],
  );
  assert.equal(scaled.reduce((total, tender) => total + tender.amount, 0), 1);
});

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
  for (const source of [salesServiceSource]) {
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
      extractFunction(salesServiceSource, "persistQuickSaleWithoutInventory"),
      extractFunction(salesServiceSource, "persistQuickSellAtomically"),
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
  const salesHtmlBuilds = [salesHtml];
  if (hasStagingBuild) {
    salesHtmlBuilds.push(readStagingOrRoot(path.join("Sales", "sales.html")));
  }
  for (const html of salesHtmlBuilds) {
    assert.match(html, /id="quick-sell-qty"[^>]*min="1"[^>]*value="1"/);
    assert.match(html, /id="sm-qty"[^>]*min="1"[^>]*value="1"/);
  }

  const salesSources = [salesSource];
  if (hasStagingBuild) {
    salesSources.push(readStagingOrRoot(path.join("Sales", "sales.js")));
  }
  for (const source of salesSources) {
    assert.match(source, /setValue\("quick-sell-qty", "1"\)/);
  }
});

test("quick sale rejects fractional quantities before saving", async () => {
  const fields = {
    "quick-sell-name": { value: "Sample item" },
    "quick-sell-qty": { value: "1.5" },
    "quick-sell-stock-qty": { value: "1" },
    "quick-sell-price": { value: "25" },
    "quick-sell-buy": { value: "" },
    "quick-sell-buy-unknown": { checked: true },
    "quick-sell-category": { value: "" },
    "quick-sell-code": { value: "" },
    "quick-sell-item-id": { value: "" },
    "quick-sell-payment": { value: "cash" },
    "quick-sell-error": { hidden: true, textContent: "" },
  };
  let persisted = 0;
  const context = createContext(
    [extractFunction(salesSource, "submitQuickSell")],
    {
      _quickSellSaving: false,
      _quickSellIsRecord: true,
      document: { getElementById: (id) => fields[id] || null },
      sanitiseCode: (code) => code,
      persistQuickSellAtomically() {
        persisted += 1;
      },
      console: { error() {} },
    },
  );
  await context.submitQuickSell();
  assert.equal(
    fields["quick-sell-error"].textContent,
    "Quantity must be a whole number from 1 to 999,999.",
  );
  assert.equal(persisted, 0);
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
      document: {
        getElementById: (id) => fields[id] || null,
        querySelectorAll: () => [],
      },
      window: {},
      requireCurrentOpenDay: async () => businessDate,
      _validateLedgerTender: async () => true,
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
      [
        extractFunction(stockLedgerSource, "isStockRecordOnly"),
        extractFunction(source, "confirmSaleUnlocked"),
      ],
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

test("shoe sale passes the selected size and its stock to quick sell", async () => {
  const item = { id: 8, code: "SHOE-1", name: "Sample shoe" };
  const size = {
    id: 21,
    size: 42,
    sellPrice: 1200,
    sellPriceMin: 800,
    buyPrice: 600,
  };
  let quickSellArgs = null;
  const context = createContext(
    [
      extractFunction(stockLedgerSource, "isStockRecordOnly"),
      extractFunction(salesSource, "openSellShoeModal"),
    ],
    {
      dbGet: async () => item,
      getShoeSizes: async () => [size],
      readableStockQty: async () => 3,
      openQuickSell: (...args) => {
        quickSellArgs = args;
      },
      toast() {},
    },
  );

  await context.openSellShoeModal(8, 42);

  assert.deepEqual(JSON.parse(JSON.stringify(quickSellArgs)), [
    item,
    "",
    size,
    3,
  ]);
});

test("Record Only footwear sales preserve that size's stock", async () => {
  const item = {
    id: 8,
    code: "SHOE-1",
    name: "Sample shoe",
    type: "Footwear",
    isShoe: true,
    isRecord: false,
    qty: 6,
  };
  const size = {
    id: 21,
    itemId: 8,
    itemCode: "SHOE-1",
    size: 42,
    isRecord: true,
    qty: 3,
    sellPrice: 1200,
    buyPrice: 600,
  };
  const fields = {
    "confirm-sale-btn": {},
    "sm-qty": { value: "2" },
    "sm-actual": { value: "" },
    "sm-buy": { value: "" },
    "quick-sell-payment": { value: "cash" },
    "quick-sell-page": { hidden: true },
    "sales-main-view": { hidden: false },
    "sell-search": { value: "" },
    "sell-results": { innerHTML: "" },
  };
  let persisted = null;
  const messages = [];
  const context = createContext(
    [
      extractFunction(stockLedgerSource, "isStockRecordOnly"),
      extractFunction(salesSource, "confirmSaleUnlocked"),
    ],
    {
      currentSellItemId: item.id,
      _isShoeSale: true,
      _sellShoeSize: size,
      _overlay: { show() {}, hide() {} },
      document: { getElementById: (id) => fields[id] || null },
      requireCurrentOpenDay: async () => "2026-12-16",
      dbGet: async () => item,
      getShoeSizes: async () => [size],
      _firstSalePrice: (...values) =>
        values.find(
          (value) =>
            value !== null &&
            value !== undefined &&
            value !== "" &&
            Number.isFinite(Number(value)),
        ),
      readableStockQty: async (currentSize) => currentSize.qty,
      Validate: { fail() {}, stock: () => true },
      _validateLedgerTender: async () => true,
      stableSaleFbId: () => "sale-8",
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
      toast(message) {
        messages.push(message);
      },
      showSaleSuccess() {},
      refreshSalesAfterSave() {},
      console: {
        error(_label, error) {
          messages.push(error?.message || String(error));
        },
      },
    },
  );

  await context.confirmSaleUnlocked();

  assert.ok(persisted, messages.join("; "));
  assert.equal(persisted.sale.isRecord, true);
  assert.equal(persisted.delta, 0);
  assert.equal(persisted.shoeSize, null);
  assert.equal(persisted.item.qty, 6);
  assert.equal(size.qty, 3);
});

test("history totals count missing costs and profits as unavailable", () => {
  const context = createContext(
    [
      extractFunction(salesSource, "_histSalesTotals"),
      extractFunction(salesSource, "_histUnavailableLabel"),
      extractFunction(salesSource, "_saleIsCancelled"),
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
    { qty: 50, actualPrice: 100, buyPrice: 10, profit: 4500, cancelled: true },
  ]);

  assert.equal(totals.unknownCost, 1);
  assert.equal(totals.unknownProfit, 2);
  assert.equal(
    context._histUnavailableLabel(totals.unknownProfit),
    "Unavailable for 2 sales",
  );
});

test("sales history resolves merged child sales to the active mother for reports", () => {
  const context = createContext(
    [extractFunction(salesSource, "_resolveSaleReportItem")],
    {},
  );
  const items = [
    { id: 1, code: "MOTHER", name: "Current item", status: "active" },
    {
      id: 2,
      code: "CHILD",
      name: "Old item name",
      status: "merged",
      mergedIntoId: 1,
    },
  ];

  assert.equal(
    context._resolveSaleReportItem({ itemId: 2, itemCode: "CHILD" }, items).id,
    1,
  );
  assert.equal(
    context._resolveSaleReportItem(
      { itemCode: "OLD-CODE" },
      [{ ...items[0], aliases: [{ code: "OLD-CODE", name: "Old item" }] }],
    ).id,
    1,
  );
});

test("tracked sales reconcile missing baselines and reject overselling atomically", async () => {
  async function persist({ stock, moves, delta }) {
    const writes = [];
    let aborted = false;
    let completionScheduled = false;
    let tx;
    const request = (result) => {
      const current = {};
      queueMicrotask(() =>
        current.onsuccess?.({ target: { result } }),
      );
      return current;
    };
    const store = (name) => ({
      add: () => request(18),
      get: () => request(name === "items" ? { id: 8, qty: stock } : null),
      put(record) {
        writes.push({ store: name, record: { ...record } });
        if (!completionScheduled) {
          completionScheduled = true;
          setTimeout(() => tx.oncomplete?.(), 0);
        }
        return {};
      },
      index: () => ({ getAll: () => request(moves) }),
    });
    const context = vm.createContext({
      _dbReady: () => true,
      _appDbReady: false,
      _syncOutboxEnabled: () => false,
      _stockMoveItemKeys: (itemId) => [String(itemId)],
      _syncClient: () => "test",
      _nextHlc: () => ({ wall: 1, counter: 0, clientId: "test" }),
      _notifySyncLocalChange() {},
      isStockRecordOnly: (item) => Boolean(item?.isRecord),
      console,
      setTimeout,
      queueMicrotask,
      db: {
        objectStoreNames: {
          contains: (name) =>
            ["items", "sales", "stock_moves"].includes(name),
        },
        transaction() {
          tx = {
            objectStore: (name) => store(name),
            abort() {
              aborted = true;
              setTimeout(() => tx.onabort?.(), 0);
            },
          };
          return tx;
        },
      },
    });
    vm.runInContext(
      [
        extractFunction(stockLedgerSource, "_saleStockMoveId"),
        "function stableSaleFbId(sale) { return sale.fbId; }",
        "function _prepareSyncRecord() {}",
        "function _queueRecord() { return {}; }",
        "function _syncUuid() { return 'mutation'; }",
        extractFunction(salesServiceSource, "persistSaleAtomically"),
      ].join("\n"),
      context,
    );

    try {
      await context.persistSaleAtomically({
        item: { id: 8, qty: Math.max(0, stock + delta), isRecord: false },
        sale: { fbId: "sale-test", qty: -delta },
        delta,
      });
      return { writes, aborted, rejected: false };
    } catch (error) {
      return { writes, aborted, rejected: true, error };
    }
  }

  const firstSale = await persist({ stock: 1, moves: [], delta: -1 });
  assert.equal(firstSale.rejected, false);
  assert.equal(
    firstSale.writes.find((entry) => entry.store === "items").record.qty,
    0,
  );
  assert.deepEqual(
    firstSale.writes
      .filter((entry) => entry.store === "stock_moves")
      .map((entry) => entry.record.delta),
    [1, -1],
  );

  const oversell = await persist({
    stock: 1,
    moves: [{ itemId: "8", sizeId: null, delta: 1 }],
    delta: -2,
  });
  assert.equal(oversell.rejected, true);
  assert.equal(oversell.aborted, true);
  assert.match(oversell.error.message, /Only 1 in stock/);
  assert.equal(oversell.writes.length, 0);
});
