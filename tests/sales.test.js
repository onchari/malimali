const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const salesSource = fs.readFileSync(
  path.join(root, "Sales", "sales.js"),
  "utf8",
);
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);
const stagingHtml = fs.readFileSync(
  path.join(root, "staging", "index.html"),
  "utf8",
);
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
const stagingPublishWorkflow = fs.readFileSync(
  path.join(root, ".github", "workflows", "publish-staging.yml"),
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
});

test("history date offset handles year rollover", () => {
  const context = createContext([
    extractFunction(salesSource, "_historyDateOffset"),
  ]);
  assert.equal(context._historyDateOffset("2026-12-31", 1), "2027-01-01");
  assert.equal(context._historyDateOffset("2028-03-01", -1), "2028-02-29");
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

test("normal sync stays blocked until first synchronization completes", async () => {
  const context = createContext(
    [extractFunction(appSource, "processSyncQueue")],
    {
      _firstSyncCompleted: false,
      getFirebaseEnv: () => "production",
      navigator: { onLine: true },
    },
  );
  const result = await context.processSyncQueue();
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    processed: 0,
    failed: 0,
    blocked: true,
  });
});

test("first-sync validation matches existing local records without fbIds", () => {
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncDocumentIdentity"),
      extractFunction(appSource, "_firstSyncLocalIndex"),
      extractFunction(appSource, "_firstSyncLocalHasDocument"),
    ],
  );
  const localIndex = context._firstSyncLocalIndex("items", [
    { code: "SKU-1", name: "Local edit", sellPrice: 42 },
  ]);
  const remote = { id: "cloud-id-1", data: () => ({ code: "SKU-1" }) };
  assert.equal(
    context._firstSyncLocalHasDocument("items", localIndex, remote),
    true,
  );
  assert.equal(
    context._firstSyncLocalHasDocument("items", localIndex, {
      id: "cloud-id-2",
      data: () => ({ code: "SKU-2" }),
    }),
    false,
  );
});

test("first-sync resumes an entity from its last saved document cursor", async () => {
  const queryCalls = [];
  const imports = {
    collection: (_db, name) => ({ name }),
    documentId: () => "document-id",
    orderBy: (field) => ({ orderBy: field }),
    startAfter: (documentId) => ({ startAfter: documentId }),
    limit: (size) => ({ limit: size }),
    query: (collection, ...constraints) => ({ collection, constraints }),
    getDocsFromServer: async (query) => {
      queryCalls.push(query);
      return { docs: [], size: 0 };
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncDownloadEntity"),
      extractFunction(appSource, "_firstSyncLocalIndex"),
      extractFunction(appSource, "_firstSyncLocalHasDocument"),
    ],
    {
      window: { _fbImports: imports },
      fbDb: {},
      fbColName: (store) => store,
      navigator: { onLine: true },
      dbAll: async () => [],
      _saveFirstSyncState: async () => {},
      _firstSyncApplyDocument: async () => {},
      _firstSyncIsLiveDocument: () => true,
      FIRST_SYNC_BATCH_SIZE: 250,
    },
  );
  const checkpoint = {
    status: "downloading",
    downloadedCount: 250,
    lastDocumentId: "item-250",
  };
  const state = { entities: { items: { initial: checkpoint } } };
  await context._firstSyncDownloadEntity(state, "items", "initial");
  assert.equal(queryCalls.length, 1);
  assert.ok(
    queryCalls[0].constraints.some(
      (constraint) => constraint.startAfter === "item-250",
    ),
  );
  assert.equal(checkpoint.status, "completed");
  assert.equal(checkpoint.downloadedCount, 250);
});

test("first-sync percentage uses counted cloud records without double-counting catch-up", async () => {
  const counts = { items: 120, sales: 80 };
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncPrepareTotals"),
      extractFunction(appSource, "_firstSyncProgress"),
    ],
    {
      FIRST_SYNC_STORES: ["items", "sales"],
      window: {
        _fbImports: {
          collection: (_db, name) => name,
          getCountFromServer: async (collection) => ({
            data: () => ({ count: counts[collection] }),
          }),
        },
      },
      fbDb: {},
      fbColName: (store) => store,
      _saveFirstSyncState: async () => {},
    },
  );
  const state = {
    status: "in_progress",
    phase: "initial",
    entities: Object.fromEntries(
      ["items", "sales"].map((store) => [
        store,
        {
          initial: { downloadedCount: 0 },
          catchup: { downloadedCount: 0 },
        },
      ]),
    ),
  };

  await context._firstSyncPrepareTotals(state, "initial");
  assert.equal(state.entities.items.initial.totalCount, 120);
  assert.equal(state.entities.sales.initial.totalCount, 80);

  state.entities.items.initial.downloadedCount = 60;
  state.entities.sales.initial.downloadedCount = 20;
  assert.deepEqual(
    JSON.parse(JSON.stringify(context._firstSyncProgress(state))),
    {
      downloadedRecords: 80,
      totalRecords: 200,
      percent: 40,
      totalsReady: true,
    },
  );

  await context._firstSyncPrepareTotals(state, "catchup");
  state.phase = "catchup";
  state.entities.items.initial.downloadedCount = 120;
  state.entities.sales.initial.downloadedCount = 80;
  state.entities.items.catchup.downloadedCount = 40;
  state.entities.sales.catchup.downloadedCount = 20;
  assert.deepEqual(
    JSON.parse(JSON.stringify(context._firstSyncProgress(state))),
    {
      downloadedRecords: 200,
      totalRecords: 200,
      percent: 100,
      totalsReady: true,
    },
  );

  const emptyState = {
    status: "in_progress",
    phase: "initial",
    entities: {
      items: {
        initial: { totalCount: 0, downloadedCount: 0 },
        catchup: { totalCount: 0, downloadedCount: 0 },
      },
    },
  };
  assert.equal(context._firstSyncProgress(emptyState).percent, 0);
  emptyState.status = "completed";
  assert.equal(context._firstSyncProgress(emptyState).percent, 100);
});

test("first-sync validation excludes tombstones from live-record counts", () => {
  const context = createContext(
    [extractFunction(appSource, "_firstSyncIsLiveDocument")],
    {
      _isDeletedSaleRemote: (_id, record) => Boolean(record.saleTombstone),
      _isDeletedFinanceRemote: (_id, record) =>
        Boolean(record.financeTombstone),
    },
  );
  assert.equal(
    context._firstSyncIsLiveDocument("items", {
      id: "deleted",
      data: () => ({ _syncDeleted: true }),
    }),
    false,
  );
  assert.equal(
    context._firstSyncIsLiveDocument("sales", {
      id: "deleted-sale",
      data: () => ({ saleTombstone: true }),
    }),
    false,
  );
});

test("first-sync status explains the active phase and saved progress", () => {
  const track = {
    setAttribute(name, value) {
      this[name] = value;
    },
  };
  const elements = Object.fromEntries(
    [
      "sync-progress",
      "sync-progress-label",
      "sync-progress-count",
      "sync-progress-activity",
      "sync-progress-fill",
      "sync-progress-percent",
      "sync-bar-text",
    ].map((id) => [id, { dataset: {}, style: {}, textContent: "" }]),
  );
  elements["sync-progress"].querySelector = () => track;
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncProgress"),
      extractFunction(appSource, "_updateFirstSyncStatus"),
    ],
    {
      FIRST_SYNC_STORES: ["sales"],
      currentUser: "onchari",
      _firstSyncCompleted: false,
      getFirebaseEnv: () => "staging",
      FIREBASE_ENVIRONMENTS: { staging: { label: "Staging" } },
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "catchup",
    currentEntity: "sales",
    entities: {
      sales: {
        initial: { totalCount: 500, downloadedCount: 0 },
        catchup: { totalCount: 500, downloadedCount: 250 },
      },
    },
  });
  assert.equal(elements["sync-progress"].dataset.mode, "first-sync");
  assert.match(
    elements["sync-progress-label"].textContent,
    /Catch-up download/,
  );
  assert.match(
    elements["sync-progress-count"].textContent,
    /250 of 500 records/,
  );
  assert.equal(elements["sync-progress-percent"].textContent, "50%");
  assert.equal(track["aria-valuenow"], "50");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /checkpointed for resume/,
  );
  assert.match(elements["sync-bar-text"].textContent, /sales/);

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "catchup",
    currentEntity: "sales",
    entities: {
      sales: {
        initial: { totalCount: 500, downloadedCount: 500 },
        catchup: { totalCount: 500, downloadedCount: 250 },
      },
    },
  });
  assert.equal(elements["sync-progress-percent"].textContent, "100%");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Finishing the catch-up pass and verification/,
  );

  context._updateFirstSyncStatus({
    status: "interrupted",
    error: "Connection lost.",
  });
  assert.match(elements["sync-progress-label"].textContent, /paused/);
  assert.match(elements["sync-progress-activity"].textContent, /last saved checkpoint/);
});

test("staging deployment uses an isolated app bundle under the staging path", () => {
  assert.match(stagingHtml, /<base href="\.\/"/);
  assert.match(stagingHtml, /id="sync-progress-activity"/);
  assert.match(stagingHtml, /getCountFromServer/);
  assert.match(indexHtml, /getCountFromServer/);
  assert.match(indexHtml, /id="sync-progress-activity"/);
  assert.match(stagingHtml, /"app\.js\?v=__STAGING_BUILD_ID__/);
  assert.match(
    stagingPublishWorkflow,
    /cp source\/app\.js site\/staging\/app\.js/,
  );
  assert.match(
    stagingPublishWorkflow,
    /cp -R source\/Inventory\/\. site\/staging\/Inventory\//,
  );
  assert.match(
    stagingPublishWorkflow,
    /cp -R source\/Sales\/\. site\/staging\/Sales\//,
  );
  assert.match(
    stagingPublishWorkflow,
    /git add staging\//,
  );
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
