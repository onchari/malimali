const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const appCssSource = fs.readFileSync(path.join(root, "app.css"), "utf8");
const salesSource = fs.readFileSync(
  path.join(root, "Sales", "sales.js"),
  "utf8",
);
const inventorySource = fs.readFileSync(
  path.join(root, "Inventory", "inventory-items.js"),
  "utf8",
);
const inventoryHtml = fs.readFileSync(
  path.join(root, "Inventory", "inventory.html"),
  "utf8",
);
const inventoryCss = fs.readFileSync(
  path.join(root, "Inventory", "inventory.css"),
  "utf8",
);
const stocklistHtml = fs.readFileSync(
  path.join(root, "Inventory", "stocklist.html"),
  "utf8",
);
const salesCss = fs.readFileSync(path.join(root, "Sales", "sales.css"), "utf8");
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);
const stagingHtml = fs.readFileSync(
  path.join(root, "staging", "index.html"),
  "utf8",
);
const indexHtml = fs.readFileSync(path.join(root, "index.html"), "utf8");
const serviceWorkerSource = fs.readFileSync(path.join(root, "sw.js"), "utf8");
const StockReconciliation = require("../stock-reconciliation");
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
  const context = vm.createContext({
    FIRST_SYNC_STORES: [
      "items",
      "customers",
      "shoe_sizes",
      "sales",
      "finances",
      "business_days",
      "wishlist",
      "purchase_budgets",
      "stock_moves",
      "customer_txns",
    ],
    _SYNCABLE_STORES: [
      "items",
      "sales",
      "shoe_sizes",
      "stock_moves",
      "finances",
      "business_days",
      "wishlist",
      "purchase_budgets",
      "customers",
      "customer_txns",
    ],
    SYNC_PAYLOAD_SCHEMA_VERSION: 2,
    _syncMetaGet: async () => null,
    _updateLocalDeviceHealth: async () => {},
    ...globals,
  });
  vm.runInContext(
    [
      extractFunction(appSource, "_syncNetworkInfo"),
      extractFunction(appSource, "_initialSyncPageSize"),
      extractFunction(appSource, "_adaptSyncPageSize"),
      extractFunction(appSource, "_validateRemoteSyncRecord"),
      extractFunction(appSource, "_syncParentStageDefinitions"),
      extractFunction(appSource, "_syncWorkflowForSession"),
      extractFunction(appSource, "_syncStagePresentation"),
      extractFunction(appSource, "_syncStageUserMessage"),
      extractFunction(appSource, "_syncParentStageStates"),
      extractFunction(appSource, "_syncSessionStageSummary"),
      ...functionSources,
    ].join("\n"),
    context,
  );
  return context;
}

function createTransactionalDb(seed, options = {}) {
  const records = Object.fromEntries(
    Object.entries(seed).map(([store, rows]) => [
      store,
      rows.map((row) => ({ ...row })),
    ]),
  );
  const transactionCalls = [];
  const counters = {};
  const objectStoreNames = {
    contains: (store) => Object.prototype.hasOwnProperty.call(records, store),
  };

  return {
    records,
    transactionCalls,
    objectStoreNames,
    transaction(names) {
      const stores = Array.isArray(names) ? names : [names];
      transactionCalls.push(stores.slice());
      const working = Object.fromEntries(
        stores.map((store) => [
          store,
          (records[store] || []).map((row) => ({ ...row })),
        ]),
      );
      const callbacks = [];
      let draining = false;
      let scheduled = false;
      let aborted = false;
      let finished = false;
      const tx = {
        error: null,
        objectStore(name) {
          if (!working[name]) throw new Error("Store not in transaction: " + name);
          const keyOf = (value) => (name === "sync_meta" ? value.key : value.id);
          const enqueue = (callback) => {
            callbacks.push(callback);
            if (!scheduled) {
              scheduled = true;
              queueMicrotask(drain);
            }
          };
          return {
            get(key) {
              const request = {};
              enqueue(() => {
                const row = working[name].find((value) => keyOf(value) === key);
                request.result = row ? { ...row } : undefined;
                request.onsuccess?.({ target: request });
              });
              return request;
            },
            add(value) {
              const request = {};
              enqueue(() => {
                if (
                  options.abortOnQueueAdd &&
                  name === "sync_queue"
                ) {
                  tx.error = new Error("Injected IndexedDB abort");
                  tx.abort();
                  return;
                }
                const row = { ...value };
                if (name !== "sync_meta" && row.id == null) {
                  counters[name] = (counters[name] || 0) + 1;
                  row.id = counters[name];
                }
                working[name].push(row);
                request.result = keyOf(row);
                request.onsuccess?.({ target: request });
              });
              return request;
            },
            put(value) {
              const request = {};
              enqueue(() => {
                const row = { ...value };
                if (name !== "sync_meta" && row.id == null) {
                  counters[name] = (counters[name] || 0) + 1;
                  row.id = counters[name];
                }
                const key = keyOf(row);
                const index = working[name].findIndex(
                  (current) => keyOf(current) === key,
                );
                if (index === -1) working[name].push(row);
                else working[name][index] = row;
                request.result = key;
                request.onsuccess?.({ target: request });
              });
              return request;
            },
            delete(key) {
              enqueue(() => {
                working[name] = working[name].filter(
                  (row) => keyOf(row) !== key,
                );
              });
            },
            clear() {
              enqueue(() => {
                working[name] = [];
              });
            },
          };
        },
        abort() {
          if (finished || aborted) return;
          aborted = true;
          if (!scheduled) {
            scheduled = true;
            queueMicrotask(drain);
          }
        },
      };
      function drain() {
        if (draining || finished) return;
        scheduled = false;
        draining = true;
        while (callbacks.length && !aborted) callbacks.shift()();
        draining = false;
        if (aborted) {
          finished = true;
          tx.onabort?.({ target: tx });
          return;
        }
        setTimeout(() => {
          if (callbacks.length) {
            drain();
            return;
          }
          if (finished) return;
          for (const store of stores) records[store] = working[store];
          finished = true;
          tx.oncomplete?.();
        }, 0);
      }
      return tx;
    },
  };
}

function createQueueProcessorHarness(initialQueue, options = {}) {
  const state = {
    queue: initialQueue.map((entry) => ({ ...entry })),
    deadLetters: [],
    writes: [],
    events: [],
    timers: [],
    queueWrites: [],
    leaseChecks: 0,
  };
  const session = {
    id: "queue-test",
    syncRunId: "queue-test",
    workflow: "normal_sync",
    status: "in_progress",
    startedAt: Date.now(),
    uploadedRecords: 0,
    downloadedRecords: 0,
    failedRecords: 0,
    stages: [],
  };
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "_validateSyncQueueEntry"),
      extractFunction(appSource, "_syncDependencyIds"),
      extractFunction(appSource, "_resolveSyncQueueDependencies"),
      extractFunction(appSource, "_classifySyncError"),
      extractFunction(appSource, "_syncRetryDelay"),
      extractFunction(appSource, "processSyncQueue"),
    ],
    {
      _SYNCABLE_STORES: [
        "items",
        "sales",
        "stock_moves",
        "finances",
        "customers",
        "customer_txns",
      ],
      _SYNC_DEPENDENCY_RULES: {
        sales: [{ parent: "items", fields: ["itemId", "itemCode"] }],
        customer_txns: [{ parent: "customers", fields: ["customerId"] }],
      },
      _SYNC_COMPACTABLE_STORES: new Set([
        "items",
        "customers",
        "business_days",
      ]),
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "production",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (work) => work(),
      _acquireSyncLease: async () => {
        state.leaseChecks++;
        return options.acquire
          ? options.acquire(state.leaseChecks, state)
          : true;
      },
      _releaseSyncLease: async () => {},
      _syncProcessing: false,
      _activeSyncSession: session,
      _syncState: {},
      _syncRetryTimer: null,
      _syncDeadLetterLimit: options.deadLetterLimit || 8,
      _pushFailCount: 0,
      _lastSyncError: null,
      _saveSyncSession: async () => true,
      _recordSyncEvent: async (event) => {
        state.events.push(event);
        return true;
      },
      waitForFbImports: async () => ({
        setDoc: async (reference, payload) => {
          state.writes.push({ reference, payload });
          if (options.setDoc) return options.setDoc(reference, payload, state);
        },
      }),
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) =>
        store === "sync_queue"
          ? state.queue.map((entry) => ({ ...entry }))
          : [],
      dbPut: async (store, entry) => {
        if (store !== "sync_queue") return;
        state.queueWrites.push({ ...entry });
        const index = state.queue.findIndex((current) => current.id === entry.id);
        if (index === -1) state.queue.push({ ...entry });
        else state.queue[index] = { ...entry };
      },
      dbDelete: async (store, id) => {
        if (store === "sync_queue")
          state.queue = state.queue.filter((entry) => entry.id !== id);
      },
      _readDeadLetters: async () =>
        state.deadLetters.map((entry) => ({ ...entry })),
      _moveQueueEntryToDeadLetter: async (entry, error) => {
        state.deadLetters.push({
          ...entry,
          id: "dead:" + entry.id,
          errorCode: entry.errorCode || error.code || "unknown",
          errorCategory:
            entry.errorCategory ||
            (error.code === "invalid-argument" ? "validation" : "unknown"),
          retryable: entry.retryable !== false,
          status: "dead-letter",
        });
        state.queue = state.queue.filter((current) => current.id !== entry.id);
      },
      fbDoc: (collection, id) => ({ collection, id }),
      sanitiseForFirestore: (payload) => payload,
      setFbStatus() {},
      _broadcastSyncStatus() {},
      _setSyncProgress() {},
      _scheduleClearSyncProgress() {},
      setTimeout: (callback, delay) => {
        state.timers.push({ callback, delay });
        return state.timers.length;
      },
      clearTimeout() {},
      updateSyncDot() {},
      console: { error() {}, warn() {}, log() {} },
    },
  );
  return { context, session, state };
}

function createPullHarness(options = {}) {
  const state = {
    reads: [],
    applied: [],
    cursorWrites: [],
    stages: [],
    reconciliations: 0,
  };
  const session = {
    id: "pull-test",
    downloadedRecords: 0,
    failedRecords: 0,
    stages: [],
  };
  const documents = options.documents || [];
  const snapshot = {
    size: documents.length,
    docs: documents.map((document) => ({
      id: document.id,
      data: () => ({ ...document.data }),
    })),
  };
  const context = createContext(
    [extractFunction(appSource, "pullFromFirebase")],
    {
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "staging",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (work) => work(),
      _acquireSyncLease: async () => true,
      _releaseSyncLease: async () => {},
      _activeSyncSession: session,
      _saveSyncSession: async () => true,
      _syncMetaGet: async (key) =>
        key === "cursor:staging:items" && options.cursor
          ? { key, value: options.cursor }
          : null,
      _firstSyncState: async () => ({
        startedAt: options.startedAt || "2026-12-12T10:00:00.000Z",
      }),
      _syncMetaPut: async (record) => state.cursorWrites.push(record),
      _recordSyncEvent: async () => true,
      _classifySyncError: (error) => ({
        code: error.code || "unknown",
        category: "unknown",
        message: error.message,
      }),
      _syncState: {},
      _lastSyncError: null,
      _pushFailCount: 0,
      db: {
        objectStoreNames: {
          contains: (store) => ["items", "sync_queue"].includes(store),
        },
      },
      dbAll: async (store) =>
        store === "items" ? options.localRows || [] : options.queue || [],
      _createRemoteLocalCache: (rows) => ({ rows }),
      window: {
        _fbImports: {
          getDocsFromServer: async (target) => {
            state.reads.push(target);
            if (target.isQuery && options.incrementalError)
              throw options.incrementalError;
            return snapshot;
          },
          query: (collection, ...constraints) => ({
            isQuery: true,
            collection,
            constraints,
          }),
          where: (...args) => ({ where: args }),
        },
      },
      fbCol: (store) => ({ collection: store }),
      _isDeletedSaleRemote: () => false,
      _isDeletedFinanceRemote: () => false,
      _applyRemoteRecord: async (...args) => {
        state.applied.push(args);
        if (options.applyError) throw options.applyError;
        return options.applyResult !== false;
      },
      _beginSyncStage: async (_session, descriptor) => {
        const stage = { ...descriptor, status: "running" };
        state.stages.push(stage);
        return stage;
      },
      _finishSyncStage: async (_session, stage, status) => {
        stage.status = status;
      },
      _skipSyncStage: async (_session, descriptor) => {
        state.stages.push({ ...descriptor, status: "skipped" });
      },
      _runStockReconciliation: async () => {
        state.reconciliations++;
      },
      _setSyncProgress() {},
      _scheduleClearSyncProgress() {},
      setFbStatus() {},
      _broadcastSyncStatus() {},
      updateSyncDot() {},
      refreshUI: async () => {},
      toast() {},
    },
  );
  return { context, session, state };
}

function createRemoteMergeHarness(existing, options = {}) {
  const state = {
    events: [],
    writes: [],
    adds: [],
    deletes: [],
    archived: [],
  };
  const context = createContext(
    [
      extractFunction(appSource, "_syncValue"),
      extractFunction(appSource, "_updateRemoteLocalCache"),
      extractFunction(appSource, "_removeRemoteLocalCache"),
      extractFunction(appSource, "_recordSyncConflict"),
      extractFunction(appSource, "_acknowledgeMatchingQueue"),
      extractFunction(appSource, "_applyRemoteRecord"),
    ],
    {
      db: { objectStoreNames: { contains: () => true } },
      _syncClock: 0,
      _syncWriteContext: 0,
      _compareSyncVersion: (left, right) =>
        Number(left?._syncVersion || 0) - Number(right?._syncVersion || 0),
      _findLocalForRemote: async () => existing || null,
      _recordSyncEvent: async (event) => {
        state.events.push(event);
        return true;
      },
      _moveQueueEntryToDeadLetter: async (entry, error) => {
        state.archived.push({ ...entry, errorCode: error.code });
      },
      dbAll: async (store) =>
        store === "sync_queue" ? options.queue || [] : [],
      dbPut: async (_store, record) => state.writes.push({ ...record }),
      dbAdd: async (_store, record) => {
        state.adds.push({ ...record });
        return record.id || 100;
      },
      dbDelete: async (store, id) => state.deletes.push([store, id]),
    },
  );
  return { context, state };
}

test("inventory stock table clamps the page before rendering rows", async () => {
  const context = vm.createContext({
    allItems: [],
    _inventoryPage: 0,
    _INVENTORY_PAGE_SIZE: 20,
    activeTypeFilter: "all",
    dbAll: async () => [],
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    _gscScore: () => 0,
    itemMatchesTypeFilter: () => true,
    renderTypeChips: () => {},
    updateHeader: () => {},
    UI: { el: () => null },
  });
  vm.runInContext(
    extractFunction(inventorySource, "renderInventoryStockTable"),
    context,
  );

  await context.renderInventoryStockTable();
  assert.equal(context._inventoryPage, 1);
});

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

test("syncable CRUD atomically persists local records and matching outbox entries", async (t) => {
  const stores = [
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  for (const store of stores) {
    for (const operation of ["add", "put", "delete"]) {
      await t.test(store + " " + operation, async () => {
        let mutation = 0;
        const existing = {
          id: 1,
          fbId: store + "-remote-1",
          name: "before",
        };
        const db = createTransactionalDb(
          {
            [store]: operation === "add" ? [] : [existing],
            sync_queue: [],
            sync_meta: [{ key: "state", clock: 5, clientId: "test-device" }],
          },
        );
        const notifications = [];
        const context = createContext(
          [
            extractFunction(appSource, "_queueRecord"),
            extractFunction(appSource, "_writeLocal"),
          ],
          {
            SYNC_PAYLOAD_SCHEMA_VERSION: 1,
            db,
            _dbReady: () => true,
            _appDbReady: true,
            _syncClock: 0,
            _syncWriteContext: 0,
            _syncClient: () => "test-device",
            _syncUuid: () => "mutation-" + ++mutation,
            _nextHlc: () => ({
              wall: mutation,
              counter: 0,
              clientId: "test-device",
            }),
            _syncIdentity: (collection, record) =>
              record.fbId || collection + "-remote-" + (record.id || "new"),
            _prepareSyncRecord(collection, record) {
              if (!record.fbId)
                record.fbId = collection + "-remote-" + (record.id || "new");
              if (!record._syncMutationId)
                record._syncMutationId = "mutation-" + ++mutation;
            },
            sanitiseForFirestore: (record) => ({ ...record }),
            _notifySyncLocalChange: (collection) =>
              notifications.push(collection),
          },
        );
        const record = {
          ...(operation === "add" ? {} : existing),
          fbId: store + "-remote-1",
          name: "after",
        };
        const result = await context._writeLocal(
          store,
          operation,
          operation === "delete" ? null : record,
          operation === "add" ? undefined : 1,
        );

        assert.deepEqual(
          JSON.parse(JSON.stringify(db.transactionCalls[0])),
          [store, "sync_queue", "sync_meta"],
        );
        assert.equal(db.records[store].length, operation === "delete" ? 0 : 1);
        assert.equal(db.records.sync_queue.length, 1);
        assert.equal(
          db.records.sync_queue[0].operation,
          operation === "delete" ? "delete" : "upsert",
        );
        assert.equal(db.records.sync_queue[0].payload._syncSchemaVersion, 1);
        assert.equal(db.records.sync_meta[0].clock, 6);
        assert.deepEqual(notifications, [store]);
        if (operation === "delete") {
          assert.equal(db.records.sync_queue[0].payload._syncDeleted, true);
          assert.equal(result, undefined);
        } else {
          assert.equal(db.records[store][0].name, "after");
          assert.equal(db.records[store][0]._syncVersion, 6);
          assert.equal(db.records.sync_queue[0].recordKey, store + "-remote-1");
          assert.equal(result, operation === "add" ? 1 : 1);
        }
      });
    }
  }
});

test("syncable local write abort leaves both business data and outbox unchanged", async () => {
  const original = { id: 1, fbId: "item-1", name: "before" };
  const db = createTransactionalDb(
    {
      items: [original],
      sync_queue: [],
      sync_meta: [{ key: "state", clock: 5, clientId: "test-device" }],
    },
    { abortOnQueueAdd: true },
  );
  const context = createContext(
    [
      extractFunction(appSource, "_queueRecord"),
      extractFunction(appSource, "_writeLocal"),
    ],
    {
      SYNC_PAYLOAD_SCHEMA_VERSION: 1,
      db,
      _dbReady: () => true,
      _appDbReady: true,
      _syncClock: 0,
      _syncWriteContext: 0,
      _syncClient: () => "test-device",
      _syncUuid: () => "mutation-1",
      _nextHlc: () => ({ wall: 1, counter: 0, clientId: "test-device" }),
      _syncIdentity: () => "item-1",
      _prepareSyncRecord(_store, record) {
        record._syncMutationId = "mutation-1";
      },
      sanitiseForFirestore: (record) => ({ ...record }),
      _notifySyncLocalChange() {
        assert.fail("Aborted local writes must not notify sync");
      },
    },
  );

  await assert.rejects(
    context._writeLocal("items", "put", { ...original, name: "after" }, 1),
    /Injected IndexedDB abort/,
  );
  assert.deepEqual(db.records.items, [original]);
  assert.deepEqual(db.records.sync_queue, []);
  assert.equal(db.records.sync_meta[0].clock, 5);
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

test("normal sync rejects an incompatible local database version", async () => {
  const session = { id: "schema-check", stages: [] };
  const context = createContext(
    [extractFunction(appSource, "_executeNormalSync")],
    {
      _activeSyncSession: null,
      _firstSyncCompleted: true,
      _firstSyncRunning: false,
      _beginSyncSession: async () => session,
      _finishSyncSession: async () => {},
      _saveSyncSession: async () => {},
      _runSyncStage: async (_session, _descriptor, work) => work(),
      _skipSyncStage: async () => {},
      _updateLocalDeviceHealth: async () => {},
      _safeSyncLogText: String,
      _setSyncProgress: () => {},
      setFbStatus: () => {},
      updateSyncDot: async () => {},
      getFirebaseEnv: () => "production",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      DB_VER: 19,
      db: { version: 18, objectStoreNames: { contains: () => true } },
    },
  );
  await assert.rejects(
    context._executeNormalSync({
      push: false,
      pull: false,
      silent: true,
      reasons: ["schema-test"],
    }),
    /Local database schema 18 is not compatible with app schema 19/,
  );
});

test("normal sync readiness failures stop before acquiring the shared lock", async (t) => {
  const cases = [
    {
      name: "offline",
      overrides: { navigator: { onLine: false } },
      error: /No internet connection/,
    },
    {
      name: "Firebase unavailable",
      overrides: { fbReady: false },
      error: /Firebase is not connected/,
    },
    {
      name: "First Sync incomplete",
      overrides: { _firstSyncCompleted: false },
      error: /Complete First Sync/,
    },
    {
      name: "First Sync already running",
      overrides: { _firstSyncRunning: true },
      error: /First Sync is active/,
    },
    {
      name: "outbox store missing",
      overrides: {
        db: {
          version: 19,
          objectStoreNames: { contains: (name) => name !== "sync_queue" },
        },
      },
      error: /local sync queue is unavailable/,
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      let lockAttempts = 0;
      const session = { id: "precheck", stages: [] };
      const context = createContext(
        [extractFunction(appSource, "_executeNormalSync")],
        {
          _activeSyncSession: null,
          _firstSyncCompleted: true,
          _firstSyncRunning: false,
          _beginSyncSession: async () => session,
          _finishSyncSession: async () => {},
          _saveSyncSession: async () => true,
          _runSyncStage: async (_session, _descriptor, work) => work(),
          _skipSyncStage: async () => {},
          _updateLocalDeviceHealth: async () => {},
          _safeSyncLogText: String,
          _setSyncProgress() {},
          setFbStatus() {},
          updateSyncDot: async () => {},
          _withSyncLock: async (work) => {
            lockAttempts++;
            return work();
          },
          getFirebaseEnv: () => "production",
          fbReady: true,
          fbDb: {},
          navigator: { onLine: true },
          DB_VER: 19,
          db: {
            version: 19,
            objectStoreNames: { contains: () => true },
          },
          ...scenario.overrides,
        },
      );
      await assert.rejects(
        context._executeNormalSync({
          push: true,
          pull: true,
          silent: true,
          reasons: [scenario.name],
        }),
        scenario.error,
      );
      assert.equal(lockAttempts, 0);
    });
  }
});

test("normal sync validates outbox schemas and orders parent records first", () => {
  const context = createContext(
    [
      extractFunction(appSource, "_validateSyncQueueEntry"),
      extractFunction(appSource, "_syncDependencyIds"),
      extractFunction(appSource, "_resolveSyncQueueDependencies"),
    ],
    {
      _SYNCABLE_STORES: ["items", "sales", "finances"],
      _SYNC_DEPENDENCY_RULES: {
        sales: [{ parent: "items", fields: ["itemId", "itemCode"] }],
      },
    },
  );
  const queue = [
    {
      id: 1,
      collection: "sales",
      recordKey: "sale-1",
      operation: "upsert",
      payload: { fbId: "sale-1", itemCode: "SKU-1" },
    },
    {
      id: 2,
      collection: "finances",
      recordKey: "finance-1",
      operation: "upsert",
      payload: { fbId: "finance-1" },
    },
    {
      id: 3,
      collection: "items",
      recordKey: "item-1",
      operation: "upsert",
      payload: { fbId: "item-1", code: "SKU-1" },
    },
  ];

  assert.equal(context._validateSyncQueueEntry(queue[0]), "");
  assert.equal(
    context._validateSyncQueueEntry({
      ...queue[0],
      payload: { fbId: "sale-1", _syncSchemaVersion: 3 },
    }).includes("unsupported payload schema"),
    true,
  );
  assert.match(
    context._validateSyncQueueEntry({
      ...queue[0],
      payload: { fbId: "some-other-record" },
    }),
    /does not match/,
  );
  const resolved = context._resolveSyncQueueDependencies(queue);

  assert.deepEqual(
    JSON.parse(JSON.stringify(resolved.ordered.map((entry) => entry.id))),
    [2, 3, 1],
  );
  assert.equal(resolved.cycles.length, 0);

  const unavailable = context._resolveSyncQueueDependencies(
    [queue[0]],
    [queue[0], { ...queue[2], id: "dead-letter:3" }],
  );
  assert.equal(unavailable.ordered.length, 0);
  assert.equal(unavailable.cycles[0].id, 1);
});

test("remote payload validation accepts legacy schemas but rejects future versions", () => {
  const context = createContext([], {
    SYNC_PAYLOAD_SCHEMA_VERSION: 2,
  });
  assert.equal(context._validateRemoteSyncRecord("items", {}), true);
  assert.equal(
    context._validateRemoteSyncRecord("items", { _syncSchemaVersion: 2 }),
    true,
  );
  assert.throws(
    () =>
      context._validateRemoteSyncRecord("items", {
        _syncSchemaVersion: 3,
      }),
    /requires schema version 3/,
  );
});

test("new outbox records carry the supported payload schema marker", () => {
  const context = createContext(
    [extractFunction(appSource, "_queueRecord")],
    {
      SYNC_PAYLOAD_SCHEMA_VERSION: 2,
      _nextHlc: () => ({ wall: 10, counter: 1, clientId: "device-1" }),
      _syncClient: () => "device-1",
      _syncUuid: () => "mutation-1",
      _syncIdentity: (_store, record) => record.fbId || "item-1",
      sanitiseForFirestore: (record) => ({ ...record }),
    },
  );
  const entry = context._queueRecord(
    "items",
    { fbId: "item-1", code: "SKU-1" },
    "upsert",
    7,
    "2026-12-13T10:00:00.000Z",
  );
  assert.equal(entry.payload._syncSchemaVersion, 2);
  assert.equal(entry.payload._syncVersion, 7);
  assert.equal(entry.recordKey, "item-1");
});

test("normal sync coalesces overlapping triggers and preserves requested directions", async () => {
  let releaseFirstRun;
  let markStarted;
  const firstRunGate = new Promise((resolve) => {
    releaseFirstRun = resolve;
  });
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const calls = [];
  const context = createContext(
    [
      extractFunction(appSource, "_mergeNormalSyncOptions"),
      extractFunction(appSource, "runNormalSync"),
    ],
    {
      _normalSyncPromise: null,
      _normalSyncRerunOptions: null,
      _executeNormalSync: async (options) => {
        calls.push(options);
        if (calls.length === 1) {
          markStarted();
          await firstRunGate;
          return { status: "partial", pushError: "upload retained" };
        }
        return { status: "completed" };
      },
    },
  );

  const first = context.runNormalSync({
    push: true,
    pull: false,
    reason: "local-change",
  });
  await started;
  const overlapping = context.runNormalSync({
    push: false,
    pull: true,
    reason: "visibility",
  });
  assert.equal(overlapping, first);
  releaseFirstRun();
  const result = await first;

  assert.equal(calls.length, 2);
  assert.equal(calls[0].push, true);
  assert.equal(calls[0].pull, false);
  assert.equal(calls[1].push, false);
  assert.equal(calls[1].pull, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(calls[1].reasons)),
    ["visibility"],
  );
  assert.equal(result.status, "partial");
  assert.equal(result.pushError, "upload retained");
});

test("coalesced normal-sync options retain stronger recovery requests", () => {
  const context = createContext([
    extractFunction(appSource, "_mergeNormalSyncOptions"),
  ]);
  const merged = context._mergeNormalSyncOptions(
    {
      push: true,
      pull: false,
      fullPull: false,
      pushAfterPull: false,
      normalizeAfterPull: false,
      silent: true,
      reasons: ["local-change"],
    },
    {
      push: false,
      pull: true,
      fullPull: true,
      pushAfterPull: true,
      normalizeAfterPull: true,
      silent: false,
      reasons: ["reconnect"],
    },
  );
  assert.equal(merged.push, true);
  assert.equal(merged.pull, true);
  assert.equal(merged.fullPull, true);
  assert.equal(merged.pushAfterPull, true);
  assert.equal(merged.normalizeAfterPull, true);
  assert.equal(merged.silent, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(merged.reasons)),
    ["local-change", "reconnect"],
  );
});

test("sync lease acquisition, renewal and release respect ownership and expiry", async (t) => {
  const createLeaseContext = (lease) => {
    const db = createTransactionalDb({ sync_meta: [lease] });
    const context = createContext(
      [
        extractFunction(appSource, "_acquireSyncLease"),
        extractFunction(appSource, "_renewSyncLease"),
        extractFunction(appSource, "_releaseSyncLease"),
      ],
      { db, _syncLeaseOwner: "current-tab" },
    );
    return { context, db };
  };

  await t.test("active lease held by another tab cannot be acquired", async () => {
    const { context } = createLeaseContext({
      key: "lease",
      owner: "other-tab",
      until: Date.now() + 60_000,
    });
    assert.equal(await context._acquireSyncLease(), false);
  });

  await t.test("expired lease can be acquired by this tab", async () => {
    const { context, db } = createLeaseContext({
      key: "lease",
      owner: "other-tab",
      until: Date.now() - 1,
    });
    assert.equal(await context._acquireSyncLease(), true);
    assert.equal(db.records.sync_meta[0].owner, "current-tab");
  });

  await t.test("renewal and release reject lost ownership", async () => {
    const { context } = createLeaseContext({
      key: "lease",
      owner: "other-tab",
      until: Date.now() + 60_000,
    });
    assert.equal(await context._renewSyncLease(), false);
    await assert.rejects(
      context._releaseSyncLease(),
      /ownership was lost before release/,
    );
  });

  await t.test("current owner releases its lease", async () => {
    const { context, db } = createLeaseContext({
      key: "lease",
      owner: "current-tab",
      until: Date.now() + 60_000,
    });
    await context._releaseSyncLease();
    assert.deepEqual(db.records.sync_meta, []);
  });
});

test("normal sync holds one shared lease across push, pull and checkpoint commit", async () => {
  const events = [];
  const session = { id: "normal-session", stages: [] };
  let pushAttempts = 0;
  let failNextPush = false;
  const context = createContext(
    [extractFunction(appSource, "_executeNormalSync")],
    {
      _activeSyncSession: null,
      _firstSyncCompleted: true,
      _firstSyncRunning: false,
      _beginSyncSession: async () => session,
      _finishSyncSession: async (...args) => events.push(["finish", ...args]),
      _saveSyncSession: async () => true,
      _runSyncStage: async (activeSession, descriptor, work) => {
        const stage = { ...descriptor, status: "running", startedAt: Date.now() };
        activeSession.stages.push(stage);
        const result = await work(stage);
        stage.status = "completed";
        return result;
      },
      _skipSyncStage: async (activeSession, descriptor, reason) => {
        activeSession.stages.push({
          ...descriptor,
          reason,
          status: "skipped",
          startedAt: Date.now(),
        });
      },
      _withSyncLock: async (work) => {
        events.push("lock-enter");
        try {
          return await work();
        } finally {
          events.push("lock-exit");
        }
      },
      _acquireSyncLease: async () => {
        events.push("lease-acquire");
        return true;
      },
      _releaseSyncLease: async () => events.push("lease-release"),
      setInterval: () => 1,
      clearInterval: () => {},
      deduplicateSales: async (options) => {
        events.push(["deduplicate", options.coordinated]);
        return 0;
      },
      forcePushToFirebase: async (_silent, options) => {
        events.push(["push", options.coordinated]);
        if (failNextPush) {
          failNextPush = false;
          throw new Error("forced upload failure");
        }
        if (++pushAttempts === 1) {
          const error = new Error("upload remains queued");
          error.syncPartial = true;
          throw error;
        }
      },
      pullFromFirebase: async (_silent, options) => {
        events.push(["pull", options.coordinated]);
        return {
          changed: 1,
          checkpoints: [{ key: "cursor:production:items", value: "stamp" }],
        };
      },
      _syncMetaPut: async (checkpoint) => events.push(["checkpoint", checkpoint.key]),
      _safeSyncLogText: (value) => String(value),
      _setSyncProgress: () => {},
      _clearSyncProgress: () => events.push("progress-clear"),
      getFirebaseEnv: () => "production",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      DB_VER: 19,
      db: { version: 19, objectStoreNames: { contains: () => true } },
      refreshUI: async () => {},
      updateSyncDot: async () => {},
      setFbStatus: () => {},
      _pushFailCount: 0,
      _lastSyncError: null,
    },
  );

  const result = await context._executeNormalSync({
    push: true,
    pull: true,
    pushAfterPull: true,
    silent: true,
    reasons: ["test"],
  });

  assert.equal(result.status, "completed");
  assert.ok(events.indexOf("lock-enter") < events.indexOf("lease-acquire"));
  assert.ok(events.indexOf("lease-acquire") < events.findIndex((event) => Array.isArray(event) && event[0] === "push"));
  assert.ok(events.findIndex((event) => Array.isArray(event) && event[0] === "push") < events.findIndex((event) => Array.isArray(event) && event[0] === "pull"));
  const pullIndex = events.findIndex((event) => Array.isArray(event) && event[0] === "pull");
  const lastPushIndex = events.map((event) => Array.isArray(event) && event[0] === "push").lastIndexOf(true);
  assert.ok(pullIndex < lastPushIndex);
  assert.ok(lastPushIndex < events.findIndex((event) => Array.isArray(event) && event[0] === "checkpoint"));
  assert.ok(events.indexOf("lease-release") < events.indexOf("lock-exit"));
  assert.ok(session.stages.some((stage) => stage.stageId === "VALIDATE_SYNC_RESULT"));
  assert.ok(session.stages.some((stage) => stage.stageId === "RELEASE_SYNC_LOCK"));

  failNextPush = true;
  await assert.rejects(
    context._executeNormalSync({
      push: true,
      pull: false,
      silent: true,
      reasons: ["failure-test"],
    }),
    /forced upload failure/,
  );
  assert.equal(events.filter((event) => event === "lease-acquire").length, 2);
  assert.equal(events.filter((event) => event === "lease-release").length, 2);
});

test("manual push does not claim success while work remains queued or retained", async () => {
  for (const result of [
    { processed: 0, failed: 0, pending: 1, retained: 0 },
    { processed: 0, failed: 0, pending: 0, retained: 1 },
    { processed: 0, failed: 0, busy: true },
  ]) {
    const messages = [];
    const context = createContext(
      [extractFunction(appSource, "forcePushToFirebase")],
      {
        _firstSyncCompleted: true,
        getFirebaseEnv: () => "production",
        fbReady: true,
        fbDb: {},
        navigator: { onLine: true },
        setFbStatus: () => {},
        deduplicateSales: async () => 0,
        processSyncQueue: async () => result,
        toast: (message, kind) => messages.push({ message, kind }),
      },
    );

    await assert.rejects(context.forcePushToFirebase(), (error) => {
      assert.equal(error.syncPartial, true, error.message);
      return true;
    });
    assert.equal(
      messages.some(({ message }) => message.includes("All local changes pushed")),
      false,
    );
  }
});

test("pull collection failures surface instead of being reported as a successful partial pull", async () => {
  const session = {
    id: "session-1",
    downloadedRecords: 0,
    failedRecords: 0,
  };
  const missingCollection = Object.assign(new Error("Collection read failed"), {
    code: "not-found",
  });
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "pullFromFirebase"),
    ],
    {
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "development",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (callback) => callback(),
      _acquireSyncLease: async () => true,
      _releaseSyncLease: async () => {},
      _activeSyncSession: session,
      _saveSyncSession: async () => true,
      _syncMetaGet: async () => null,
      _recordSyncEvent: async () => true,
      _classifySyncError: (error) => ({
        code: error.code,
        category: "missing-dependency",
        message: error.message,
      }),
      _syncState: {},
      _lastSyncError: null,
      _pushFailCount: 0,
      _setSyncProgress() {},
      db: { objectStoreNames: { contains: () => true } },
      window: {
        _fbImports: {
          getDocsFromServer: async () => {
            throw missingCollection;
          },
        },
      },
      fbCol: (store) => store,
      setFbStatus() {},
      _broadcastSyncStatus() {},
      _clearSyncProgress() {},
      toast() {},
    },
  );

  await assert.rejects(
    context.pullFromFirebase(true),
    /Collection read failed/,
  );
  assert.equal(session.failedRecords, 1);
  assert.equal(session.stages[0].status, "failed");
});

test("pull reuses local caches and advances progress for skipped tombstones", async () => {
  const session = {
    id: "session-1",
    downloadedRecords: 0,
    failedRecords: 0,
  };
  const localRows = [];
  const queueRows = [];
  const reads = {};
  const applied = [];
  const progress = [];
  const deletedSale = {
    id: "sale-deleted",
    data: () => ({ _syncUpdatedAt: "2026-12-12T10:00:00.000Z" }),
  };
  const liveSale = {
    id: "sale-live",
    data: () => ({ _syncUpdatedAt: "2026-12-12T10:01:00.000Z" }),
  };
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "_runSyncStage"),
      extractFunction(appSource, "_skipSyncStage"),
      extractFunction(appSource, "_createRemoteLocalCache"),
      extractFunction(appSource, "_readFullSyncCollection"),
      extractFunction(appSource, "_runStockReconciliation"),
      extractFunction(appSource, "pullFromFirebase"),
    ],
    {
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "staging",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (callback) => callback(),
      _acquireSyncLease: async () => true,
      _releaseSyncLease: async () => {},
      _activeSyncSession: session,
      _saveSyncSession: async () => true,
      _syncMetaGet: async () => null,
      _syncMetaPut: async () => true,
      _firstSyncState: async () => ({
        startedAt: "2026-12-12T09:00:00.000Z",
      }),
      _recordSyncEvent: async () => true,
      _classifySyncError: (error) => ({
        code: error.code,
        category: "unknown",
        message: error.message,
      }),
      _syncState: {},
      _lastSyncError: null,
      _pushFailCount: 0,
      FIRST_SYNC_BATCH_SIZE: 250,
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) => {
        reads[store] = (reads[store] || 0) + 1;
        return store === "sales" ? localRows : queueRows;
      },
      window: {
        StockReconciliation,
        _fbImports: {
          getDocsFromServer: async (target) => ({
            size: target.collection === "sales" ? 2 : 0,
            docs:
              target.collection === "sales" ? [deletedSale, liveSale] : [],
          }),
          query: (collection, ...constraints) => ({
            collection,
            constraints,
          }),
          where: (...args) => ({ where: args }),
          documentId: () => "_documentId",
          orderBy: () => ({}),
          startAfter: () => ({}),
          limit: () => ({}),
        },
      },
      fbCol: (store) => store,
      _isDeletedSaleRemote: (id) => id === "sale-deleted",
      _isDeletedFinanceRemote: () => false,
      _applyRemoteRecord: async (...args) => {
        applied.push(args);
        return true;
      },
      _setSyncProgress: (...args) => progress.push(args),
      _scheduleClearSyncProgress: () => {},
      setFbStatus() {},
      _broadcastSyncStatus() {},
      updateSyncDot: async () => {},
      refreshUI: async () => {},
      toast() {},
    },
  );

  const result = await context.pullFromFirebase(true);

  assert.equal(result.changed, 1);
  assert.equal(reads.sales, 1);
  assert.equal(reads.sync_queue, 1);
  assert.equal(applied.length, 1);
  assert.equal(applied[0][3].rows, localRows);
  assert.equal(applied[0][4], queueRows);
  assert.equal(session.downloadedRecords, 2);
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        session.stages.map((stage) => [stage.stageId, stage.status]),
      ),
    ),
    [
      ["DOWNLOAD_CHANGES", "completed"],
      ["APPLY_LOCAL_CHANGES", "completed"],
      ["APPLY_DELETIONS", "completed"],
      ["SYNC_ATTACHMENTS", "skipped"],
      ["RECONCILE_DATA", "skipped"],
      ["COMMIT_CHECKPOINTS", "completed"],
    ],
  );
  assert.ok(!progress.some(([, , , activity]) => activity.includes("full cloud")));
  assert.ok(
    progress.some(
      ([mode, done, total]) =>
        mode === "pull" && done === 2 && total === 2,
    ),
  );
});

test("incremental pull failure does not trigger a full collection download", async () => {
  const { context, state } = createPullHarness({
    cursor: "2026-12-12T11:00:00.000Z",
    incrementalError: new Error("index unavailable"),
  });

  await assert.rejects(
    context.pullFromFirebase(true, { coordinated: true }),
    /no full collection download was attempted/,
  );

  assert.equal(state.reads.length, 1);
  assert.equal(state.reads[0].isQuery, true);
  assert.deepEqual(state.cursorWrites, []);
  assert.equal(state.stages[0].status, "failed");
});

test("incremental pull queries the update cursor while full pull bypasses it", async (t) => {
  await t.test("incremental query filters by the saved timestamp", async () => {
    const cursor = "2026-12-12T11:00:00.000Z";
    const { context, state } = createPullHarness({ cursor });
    await context.pullFromFirebase(true, { coordinated: true });
    assert.equal(state.reads.length, 1);
    assert.deepEqual(
      JSON.parse(JSON.stringify(state.reads[0].constraints)),
      [{ where: ["_syncUpdatedAt", ">", cursor] }],
    );
  });

  await t.test("first pull uses the First Sync baseline instead of reading all records", async () => {
    const baseline = "2026-12-12T08:00:00.000Z";
    const { context, state } = createPullHarness({ startedAt: baseline });
    await context.pullFromFirebase(true, { coordinated: true });
    assert.equal(state.reads.length, 1);
    assert.equal(state.reads[0].isQuery, true);
    assert.deepEqual(state.reads[0].constraints, [
      { where: ["_syncUpdatedAt", ">", baseline] },
    ]);
  });

  await t.test("explicit full recovery reads the collection even when a cursor exists", async () => {
    const { context, state } = createPullHarness({
      cursor: "2026-12-12T11:00:00.000Z",
    });
    await context.pullFromFirebase(true, {
      coordinated: true,
      full: true,
    });
    assert.deepEqual(
      JSON.parse(JSON.stringify(state.reads)),
      [{ collection: "items" }],
    );
    assert.equal(state.reconciliations, 1);
  });
});

test("realtime listeners use saved incremental cursors instead of full collections", async () => {
  const context = createContext(
    [extractFunction(appSource, "_realtimeSyncQuery")],
    {
      getFirebaseEnv: () => "staging",
      _syncMetaGet: async (key) =>
        key === "cursor:staging:items"
          ? { key, value: "2026-12-12T11:00:00.000Z" }
          : null,
      _firstSyncState: async () => ({
        startedAt: "2026-12-12T09:00:00.000Z",
      }),
      fbCol: (collection) => ({ collection }),
      window: {
        _fbImports: {
          query: (collection, ...constraints) => ({
            collection,
            constraints,
          }),
          where: (...values) => ({ where: values }),
        },
      },
    },
  );

  const target = await context._realtimeSyncQuery("items");
  assert.deepEqual(
    JSON.parse(JSON.stringify(target)),
    {
      collection: { collection: "items" },
      constraints: [
        { where: ["_syncUpdatedAt", ">", "2026-12-12T11:00:00.000Z"] },
      ],
    },
  );

  let firstSyncState = { startedAt: "2026-12-12T09:00:00.000Z" };
  const baselineContext = createContext(
    [extractFunction(appSource, "_realtimeSyncQuery")],
    {
      getFirebaseEnv: () => "staging",
      _syncMetaGet: async () => null,
      _firstSyncState: async () => firstSyncState,
      fbCol: (collection) => collection,
      window: {
        _fbImports: {
          query: (collection, ...constraints) => ({ collection, constraints }),
          where: (...values) => ({ where: values }),
        },
      },
    },
  );
  const baselineTarget = await baselineContext._realtimeSyncQuery("sales");
  assert.deepEqual(baselineTarget.constraints, [
    { where: ["_syncUpdatedAt", ">", "2026-12-12T09:00:00.000Z"] },
  ]);
  firstSyncState = null;
  await assert.rejects(
    baselineContext._realtimeSyncQuery("customers"),
    /No valid incremental cursor/,
  );
});

test("coordinated pull applies deletion markers in their own stage", async () => {
  const { context, state } = createPullHarness({
    documents: [
      {
        id: "item-live",
        data: { code: "LIVE", _syncUpdatedAt: "2026-12-12T11:00:00.000Z" },
      },
      {
        id: "item-deleted",
        data: {
          code: "DELETED",
          _syncDeleted: true,
          _syncUpdatedAt: "2026-12-12T12:00:00.000Z",
        },
      },
    ],
  });

  const result = await context.pullFromFirebase(true, { coordinated: true });

  assert.equal(result.changed, 2);
  assert.equal(state.applied.length, 2);
  assert.equal(state.applied[0][1].code, "LIVE");
  assert.equal(state.applied[1][1]._syncDeleted, true);
  assert.equal(
    state.stages.find((stage) => stage.stageId === "APPLY_DELETIONS").status,
    "completed",
  );
});

test("coordinated pull does not return a cursor after local application fails", async () => {
  const { context, state } = createPullHarness({
    documents: [
      {
        id: "item-fail",
        data: { code: "FAIL", _syncUpdatedAt: "2026-12-12T12:00:00.000Z" },
      },
    ],
    applyError: new Error("IndexedDB write failed"),
  });

  await assert.rejects(
    context.pullFromFirebase(true, { coordinated: true }),
    /IndexedDB write failed/,
  );
  assert.deepEqual(state.cursorWrites, []);
  assert.equal(state.reconciliations, 0);
});

test("sync progress is indeterminate when the work total is unknown", () => {
  const attributes = {};
  const track = {
    setAttribute: (name, value) => {
      attributes[name] = value;
    },
    removeAttribute: (name) => {
      delete attributes[name];
    },
  };
  const elements = new Map(
    [
      "sync-progress",
      "sync-progress-fill",
      "sync-progress-label",
      "sync-progress-count",
      "sync-progress-percent",
      "sync-progress-activity",
    ].map((id) => [id, { dataset: {}, style: {}, textContent: "" }]),
  );
  elements.get("sync-progress").querySelector = () => track;
  const context = createContext(
    [extractFunction(appSource, "_setSyncProgress")],
    {
      _syncState: {},
      _syncProgressClearTimer: null,
      clearTimeout: () => {},
      _broadcastSyncStatus() {},
      document: { getElementById: (id) => elements.get(id) || null },
    },
  );

  context._setSyncProgress("pull", 3, 4, "Downloading items");
  assert.equal(elements.get("sync-progress-percent").textContent, "75%");
  assert.equal(elements.get("sync-progress-count").textContent, "3 of 4 changes");
  assert.equal(attributes["aria-valuenow"], "75");

  context._setSyncProgress("pull", 0, 0, "Preparing cloud download");
  assert.equal(elements.get("sync-progress").dataset.indeterminate, "true");
  assert.equal(elements.get("sync-progress-percent").textContent, "...");
  assert.equal(elements.get("sync-progress-fill").style.width, "30%");
  assert.equal(attributes["aria-valuenow"], undefined);
  assert.equal(
    attributes["aria-valuetext"],
    "Preparing cloud download",
  );

  context._setSyncProgress("waiting", 0, 0, "3 changes queued");
  assert.equal(elements.get("sync-progress").dataset.mode, "waiting");
  assert.equal(
    elements.get("sync-progress-label").textContent,
    "Waiting to upload",
  );
  assert.equal(
    elements.get("sync-progress-count").textContent,
    "3 changes queued",
  );
  assert.match(
    appCssSource,
    /#sync-bar \.sync-progress\[data-mode="waiting"\] \.sync-progress-row,\s*#sync-bar \.sync-progress\[data-mode="first-sync-counting"\]/,
  );
});

test("sync stage results use persistent inline indicators instead of popups", () => {
  assert.doesNotMatch(
    appSource,
    /_showSyncStageSuccess|_showSyncStageFailure|_showSyncStageSplash|_syncStageSplashTimer/,
  );
  assert.match(appSource, /sync-stage-icon--completed/);
  assert.match(appSource, /sync-stage-icon--failed/);
  assert.match(appSource, /renderStageIcon\(parentStage\.status\)/);
  assert.match(appCssSource, /\.sync-stage-icon--completed\s*\{/);
  assert.match(appCssSource, /\.sync-stage-icon--failed\s*\{/);
  assert.doesNotMatch(appCssSource, /splash-sync-failure/);
  for (const html of [indexHtml, stagingHtml]) {
    assert.match(html, /id="sync-manager-stage-timeline"/);
    assert.doesNotMatch(html, /first-sync-complete-dialog/);
  }
});

test("sync workflows map technical operations into 12 First Sync and 10 Normal Sync stages", () => {
  const context = createContext([]);
  const firstSyncStages = context._syncParentStageDefinitions("first_sync");
  const normalSyncStages = context._syncParentStageDefinitions("normal_sync");

  assert.equal(firstSyncStages.length, 12);
  assert.equal(normalSyncStages.length, 10);
  for (const stages of [firstSyncStages, normalSyncStages]) {
    const operationIds = stages.flatMap((stage) => stage.operationIds);
    assert.equal(new Set(operationIds).size, operationIds.length);
  }
  assert.deepEqual(
    JSON.parse(JSON.stringify(firstSyncStages[11].operationIds)),
    ["HANDOVER_NORMAL_SYNC", "DEVICE_READY_FOR_USE"],
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(normalSyncStages[4].operationIds)),
    ["UPLOAD_CHANGES", "VERIFY_UPLOADS"],
  );
  assert.equal(
    context._syncStagePresentation(
      { type: "first-sync" },
      "DEVICE_READY_FOR_USE",
    ).stageNumber,
    12,
  );
  assert.equal(
    context._syncStagePresentation(
      { workflow: "normal_sync", type: "manual-full" },
      "UPLOAD_CHANGES",
    ).stageNumber,
    5,
  );
  const groupedUpload = context._syncParentStageStates({
    workflow: "normal_sync",
    stages: [
      { stageId: "UPLOAD_CHANGES", status: "completed" },
      { stageId: "VERIFY_UPLOADS", status: "completed" },
    ],
  });
  assert.equal(groupedUpload[4].status, "completed");
});

test("First Sync completion does not block continuation with a popup", () => {
  for (const html of [indexHtml, stagingHtml]) {
    assert.doesNotMatch(html, /first-sync-complete-dialog|first-sync-complete-ok/);
  }
  assert.doesNotMatch(appSource, /showFirstSyncCompletionDialog/);
  assert.match(appSource, /sessionStatus = "completed";/);
});

test("sync stages persist run identity, sequence, counts and failed attempts", async () => {
  const events = [];
  const stagePopupCalls = [];
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "_runSyncStage"),
    ],
    {
      navigator: { onLine: true },
      _saveSyncSession: async () => true,
      _recordSyncEvent: async (event) => {
        events.push(event);
        return true;
      },
      _showSyncStageSuccess: (...args) => stagePopupCalls.push(args),
      _showSyncStageFailure: (...args) => stagePopupCalls.push(args),
    },
  );
  const session = {
    id: "run-1",
    syncRunId: "run-1",
    workflow: "normal_sync",
    stages: [],
  };
  const descriptor = {
    stageId: "UPLOAD_CHANGES",
    name: "Upload queued changes",
    sequence: 6,
  };

  const outcome = await context._runSyncStage(
    session,
    descriptor,
    async () => ({
      processedCount: 3,
      successCount: 3,
      outcome: "All writes acknowledged",
    }),
  );
  assert.equal(outcome.successCount, 3);
  assert.equal(session.currentStageId, null);
  assert.equal(session.stages[0].status, "completed");
  assert.equal(session.stages[0].parentStageId, "NS_UPLOAD_CHANGES");
  assert.equal(session.stages[0].parentStageName, "Upload Changes");
  assert.equal(session.stages[0].stageNumber, 5);
  assert.equal(session.stages[0].totalStages, 10);
  assert.equal(session.stages[0].processedCount, 3);
  assert.equal(events[0].stageId, "UPLOAD_CHANGES");
  assert.equal(events[0].parentStageId, "NS_UPLOAD_CHANGES");
  assert.equal(events[0].stageNumber, 5);
  assert.equal(session.stageSummary.totalStages, 10);
  assert.equal(session.stageSummary.completedStages, 0);
  assert.equal(events[0].syncRunId, "run-1");
  assert.equal(stagePopupCalls.length, 0);

  await assert.rejects(
    context._runSyncStage(session, descriptor, async () => {
      throw new Error("Write failed");
    }),
    /Write failed/,
  );
  assert.equal(session.stages[1].attempt, 2);
  assert.equal(session.stages[1].attemptCount, 2);
  assert.match(session.stages[1].message, /Upload queued changes failed/);
  assert.equal(session.stages[1].status, "failed");
  assert.equal(session.stages[1].errorMessage, "Write failed");
  assert.equal(stagePopupCalls.length, 0);
});

test("sync stage failure remains inline when saving the failed stage exceeds quota", async () => {
  const popupCalls = [];
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_finishSyncStage"),
    ],
    {
      _saveSyncSession: async () => false,
      _recordSyncEvent: async () => true,
      _showSyncStageFailure: (...args) => popupCalls.push(args),
    },
  );
  const session = {
    currentStageId: "DOWNLOAD_CHANGES",
    currentStageName: "Download changes",
    stages: [],
  };
  const stage = {
    stageId: "DOWNLOAD_CHANGES",
    name: "Download changes",
    sequence: 4,
    status: "running",
    startedAt: Date.now(),
  };

  await assert.rejects(
    context._finishSyncStage(session, stage, "failed", {
      errorMessage: "Quota exceeded",
      reason: "Quota exceeded",
    }),
    /Could not persist synchronization stage completion/,
  );
  assert.equal(stage.status, "failed");
  assert.equal(popupCalls.length, 0);
});

test("full cloud reconciliation reports stock drift without mutating records", async () => {
  const reads = [];
  const stageDescriptors = [];
  const localData = {
    items: [{ id: 1, code: "SKU-1", name: "One", qty: 5 }],
    shoe_sizes: [],
    stock_moves: [{ id: "move-1", itemId: "1", delta: 5 }],
  };
  const cloudData = {
    items: [{ id: 1, code: "SKU-1", name: "One", qty: 7 }],
    shoe_sizes: [],
    stock_moves: [{ id: "move-1", itemId: "1", delta: 7 }],
  };
  const context = createContext(
    [
      extractFunction(appSource, "_readFullSyncCollection"),
      extractFunction(appSource, "_runStockReconciliation"),
    ],
    {
      FIRST_SYNC_BATCH_SIZE: 250,
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) => localData[store],
      fbCol: (store) => store,
      window: {
        StockReconciliation,
        _fbImports: {
          getDocsFromServer: async (store) => {
            reads.push(store);
            const docs = cloudData[store];
            return {
              size: docs.length,
              docs: docs.map((data, index) => ({
                id: store + "-" + index,
                data: () => data,
              })),
            };
          },
          query: (collection) => collection,
          documentId: () => "_documentId",
          orderBy: () => ({}),
          startAfter: () => ({}),
          limit: () => ({}),
        },
      },
      _runSyncStage: async (session, descriptor, work) => {
        stageDescriptors.push(descriptor);
        return work();
      },
    },
  );

  const result = await context._runStockReconciliation({ id: "run-1" });
  assert.deepEqual(reads.sort(), ["items", "shoe_sizes", "stock_moves"]);
  assert.equal(stageDescriptors[0].stageId, "RECONCILE_DATA");
  assert.equal(result.report.stockMismatches, 1);
  assert.equal(result.report.noChangesMade, true);
  assert.equal(localData.items[0].qty, 5);
  assert.equal(localData.stock_moves[0].delta, 5);
});

test("stock reconciliation excludes parent-level footwear movements", () => {
  const data = {
    items: [{ id: "shoe-1", code: "SHOE-1", isShoe: true, qty: 9 }],
    shoe_sizes: [
      { id: "size-39", itemId: "shoe-1", qty: 5 },
      { id: "size-40", itemId: "shoe-1", qty: 4 },
    ],
    stock_moves: [
      { id: "parent", itemId: "shoe-1", delta: 9 },
      { id: "move-39", itemId: "shoe-1", sizeId: "size-39", delta: 5 },
      { id: "move-40", itemId: "shoe-1", sizeId: "size-40", delta: 4 },
    ],
  };
  const report = StockReconciliation.createReport(data, data);
  assert.equal(report.summary.localLedgerMismatches, 0);
  assert.equal(report.summary.cloudLedgerMismatches, 0);
  assert.deepEqual(report.findings, []);
});

test("full stock snapshots are read in resumable-size document pages", async () => {
  const cursors = [];
  let page = 0;
  const context = createContext(
    [extractFunction(appSource, "_readFullSyncCollection")],
    {
      FIRST_SYNC_BATCH_SIZE: 2,
      fbCol: (store) => store,
      window: {
        _fbImports: {
          documentId: () => "_documentId",
          getDocsFromServer: async () => {
            const docs =
              page++ === 0
                ? [
                    { id: "doc-1", data: () => ({}) },
                    { id: "doc-2", data: () => ({}) },
                  ]
                : [{ id: "doc-3", data: () => ({}) }];
            return { size: docs.length, docs };
          },
          limit: (size) => ({ limit: size }),
          orderBy: (field) => ({ orderBy: field }),
          query: (collection, ...constraints) => {
            cursors.push(
              constraints.find((constraint) => constraint.cursor)?.cursor ||
                null,
            );
            return collection;
          },
          startAfter: (id) => ({ cursor: id }),
        },
      },
    },
  );
  const rows = await context._readFullSyncCollection("items");
  assert.deepEqual(
    JSON.parse(JSON.stringify(rows.map((row) => row.fbId))),
    ["doc-1", "doc-2", "doc-3"],
  );
  assert.deepEqual(cursors, [null, "doc-2"]);
});

test("outbox compacts mutable records but preserves sales and stock-move operations", async () => {
  const events = [];
  const writes = [];
  const session = {
    id: "run-outbox",
    syncRunId: "run-outbox",
    workflow: "normal_sync",
    status: "in_progress",
    startedAt: Date.now(),
    uploadedRecords: 0,
    downloadedRecords: 0,
    failedRecords: 0,
    stages: [],
  };
  let queue = [
    {
      id: 1,
      collection: "items",
      recordKey: "item-1",
      operation: "upsert",
      payload: {
        fbId: "item-1",
        code: "old",
        _hlc: { wall: 1, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 1,
    },
    {
      id: 2,
      collection: "items",
      recordKey: "item-1",
      operation: "upsert",
      payload: {
        fbId: "item-1",
        code: "new",
        _hlc: { wall: 2, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 2,
    },
    {
      id: 3,
      collection: "sales",
      recordKey: "sale-1",
      operation: "upsert",
      payload: {
        fbId: "sale-1",
        qty: 1,
        _hlc: { wall: 1, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 3,
    },
    {
      id: 4,
      collection: "sales",
      recordKey: "sale-1",
      operation: "upsert",
      payload: {
        fbId: "sale-1",
        qty: 2,
        _hlc: { wall: 2, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 4,
    },
    {
      id: 5,
      collection: "stock_moves",
      recordKey: "move-1",
      operation: "upsert",
      payload: {
        fbId: "move-1",
        delta: 1,
        _hlc: { wall: 1, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 5,
    },
    {
      id: 6,
      collection: "stock_moves",
      recordKey: "move-1",
      operation: "upsert",
      payload: {
        fbId: "move-1",
        delta: 2,
        _hlc: { wall: 2, counter: 0, clientId: "a" },
      },
      status: "pending",
      createdAt: 6,
    },
  ];
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "_validateSyncQueueEntry"),
      extractFunction(appSource, "_syncDependencyIds"),
      extractFunction(appSource, "_resolveSyncQueueDependencies"),
      extractFunction(appSource, "processSyncQueue"),
    ],
    {
      _SYNCABLE_STORES: ["items", "sales", "finances", "stock_moves"],
      _SYNC_DEPENDENCY_RULES: {},
      _SYNC_COMPACTABLE_STORES: new Set(["items"]),
      _firstSyncCompleted: true,
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (work) => work(),
      _acquireSyncLease: async () => true,
      _releaseSyncLease: async () => {},
      _syncProcessing: false,
      _activeSyncSession: session,
      _syncState: {},
      _syncRetryTimer: null,
      _syncDeadLetterLimit: 5,
      _pushFailCount: 0,
      _lastSyncError: null,
      _saveSyncSession: async () => true,
      _recordSyncEvent: async (event) => {
        events.push(event);
        return true;
      },
      waitForFbImports: async () => ({
        setDoc: async (reference, payload) => writes.push({ reference, payload }),
      }),
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) =>
        store === "sync_queue" ? queue.map((entry) => ({ ...entry })) : [],
      dbPut: async (store, record) => {
        if (store === "sync_queue") {
          queue = queue.map((entry) =>
            entry.id === record.id ? { ...record } : entry,
          );
        }
      },
      dbDelete: async (store, id) => {
        if (store === "sync_queue")
          queue = queue.filter((entry) => entry.id !== id);
      },
      _readDeadLetters: async () => [],
      fbDoc: (collection, id) => ({ collection, id }),
      sanitiseForFirestore: (payload) => payload,
      setFbStatus() {},
      _broadcastSyncStatus() {},
      _setSyncProgress() {},
      _scheduleClearSyncProgress() {},
      setTimeout: () => 1,
      clearTimeout() {},
      updateSyncDot() {},
      console: { error() {}, warn() {}, log() {} },
    },
  );

  const result = await context.processSyncQueue(true);

  assert.equal(result.processed, 5);
  assert.equal(queue.length, 0);
  assert.deepEqual(
    writes.map(({ reference }) => reference.id),
    ["item-1", "sale-1", "sale-1", "move-1", "move-1"],
  );
  assert.deepEqual(
    writes.map(({ payload }) => payload.code || payload.qty || payload.delta),
    ["new", 1, 2, 1, 2],
  );
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        session.stages.map((stage) => [stage.stageId, stage.status]),
      ),
    ),
    [
      ["PREPARE_QUEUE", "completed"],
      ["RESOLVE_DEPENDENCIES", "completed"],
      ["UPLOAD_CHANGES", "completed"],
      ["VERIFY_UPLOADS", "completed"],
    ],
  );
  assert.ok(events.some((event) => event.stageId === "VERIFY_UPLOADS"));
});

test("outbox lease loss leaves the processing entry untouched for later recovery", async () => {
  const session = {
    id: "run-lease-loss",
    syncRunId: "run-lease-loss",
    workflow: "normal_sync",
    status: "in_progress",
    startedAt: Date.now(),
    uploadedRecords: 0,
    downloadedRecords: 0,
    failedRecords: 0,
    stages: [],
  };
  let queue = [{
    id: 8,
    collection: "items",
    recordKey: "item-8",
    operation: "upsert",
    payload: { fbId: "item-8", code: "SKU-8" },
    status: "pending",
    createdAt: 1,
  }];
  let leaseChecks = 0;
  const queueWrites = [];
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(appSource, "_beginSyncStage"),
      extractFunction(appSource, "_finishSyncStage"),
      extractFunction(appSource, "_validateSyncQueueEntry"),
      extractFunction(appSource, "_syncDependencyIds"),
      extractFunction(appSource, "_resolveSyncQueueDependencies"),
      extractFunction(appSource, "processSyncQueue"),
    ],
    {
      _SYNCABLE_STORES: ["items", "sales", "finances"],
      _SYNC_DEPENDENCY_RULES: {},
      _SYNC_COMPACTABLE_STORES: new Set(["items"]),
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "production",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (work) => work(),
      _acquireSyncLease: async () => ++leaseChecks < 3,
      _releaseSyncLease: async () => {},
      _syncProcessing: false,
      _activeSyncSession: session,
      _syncState: {},
      _syncRetryTimer: null,
      _syncDeadLetterLimit: 5,
      _pushFailCount: 0,
      _lastSyncError: null,
      _saveSyncSession: async () => true,
      _recordSyncEvent: async () => true,
      waitForFbImports: async () => ({
        setDoc: async () => {},
      }),
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) =>
        store === "sync_queue" ? queue.map((entry) => ({ ...entry })) : [],
      dbPut: async (store, record) => {
        if (store === "sync_queue") {
          queueWrites.push(record.status);
          queue = queue.map((entry) =>
            entry.id === record.id ? { ...record } : entry,
          );
        }
      },
      dbDelete: async (store, id) => {
        if (store === "sync_queue")
          queue = queue.filter((entry) => entry.id !== id);
      },
      _readDeadLetters: async () => [],
      fbDoc: (collection, id) => ({ collection, id }),
      sanitiseForFirestore: (payload) => payload,
      setFbStatus() {},
      _broadcastSyncStatus() {},
      _setSyncProgress() {},
      _scheduleClearSyncProgress() {},
      setTimeout: () => 1,
      clearTimeout() {},
      updateSyncDot() {},
      console: { error() {}, warn() {}, log() {} },
    },
  );

  await assert.rejects(
    context.processSyncQueue(true),
    /lease ownership was lost/i,
  );
  assert.equal(queue.length, 1);
  assert.equal(queue[0].status, "processing");
  assert.deepEqual(queueWrites, ["processing"]);
});

test("outbox recovers abandoned processing entries and ignores delayed retries", async (t) => {
  await t.test("stale processing entry is retried and acknowledged", async () => {
    const { context, state } = createQueueProcessorHarness([
      {
        id: 21,
        collection: "items",
        recordKey: "item-21",
        operation: "upsert",
        payload: { fbId: "item-21", code: "SKU-21" },
        status: "processing",
        processingAt: Date.now() - 3 * 60 * 1000,
      },
    ]);
    const result = await context.processSyncQueue(true);
    assert.equal(result.processed, 1);
    assert.equal(state.queue.length, 0);
    assert.deepEqual(
      state.queueWrites.map((entry) => entry.status),
      ["pending", "processing"],
    );
  });

  await t.test("future retry is not uploaded early", async () => {
    const nextAttemptAt = Date.now() + 60_000;
    const { context, state } = createQueueProcessorHarness([
      {
        id: 22,
        collection: "items",
        recordKey: "item-22",
        operation: "upsert",
        payload: { fbId: "item-22", code: "SKU-22" },
        status: "pending",
        nextAttemptAt,
      },
    ]);
    const result = await context.processSyncQueue(true);
    assert.equal(result.processed, 0);
    assert.equal(state.writes.length, 0);
    assert.equal(state.queue[0].status, "pending");
    assert.ok(state.timers.some((timer) => timer.delay > 0));
  });
});

test("outbox retryable failure persists backoff and non-retryable failure is retained", async (t) => {
  await t.test("temporary network failure remains pending with a scheduled retry", async () => {
    const { context, state } = createQueueProcessorHarness(
      [
        {
          id: 31,
          collection: "items",
          recordKey: "item-31",
          operation: "upsert",
          payload: { fbId: "item-31", code: "SKU-31" },
          status: "pending",
        },
      ],
      {
        setDoc: async () => {
          throw Object.assign(new Error("network down"), {
            code: "unavailable",
          });
        },
      },
    );
    const result = await context.processSyncQueue(true);
    assert.equal(result.failed, 1);
    assert.equal(result.pending, 1);
    assert.equal(state.queue[0].status, "pending");
    assert.equal(state.queue[0].errorCategory, "network");
    assert.equal(state.queue[0].attempts, 1);
    assert.ok(state.queue[0].nextAttemptAt > Date.now());
    assert.ok(state.timers.length > 0);
  });

  await t.test("permission failure is moved to a non-retryable dead letter", async () => {
    const { context, state } = createQueueProcessorHarness(
      [
        {
          id: 32,
          collection: "items",
          recordKey: "item-32",
          operation: "upsert",
          payload: { fbId: "item-32", code: "SKU-32" },
          status: "pending",
        },
      ],
      {
        setDoc: async () => {
          throw Object.assign(new Error("write denied"), {
            code: "permission-denied",
          });
        },
      },
    );
    const result = await context.processSyncQueue(true);
    assert.equal(result.retained, 1);
    assert.equal(state.queue.length, 0);
    assert.equal(state.deadLetters[0].errorCategory, "authorization");
    assert.equal(state.deadLetters[0].retryable, false);
  });
});

test("invalid outbox payload is archived as a permanent validation failure", async () => {
  const { context, state } = createQueueProcessorHarness([
    {
      id: 33,
      collection: "items",
      recordKey: "item-33",
      operation: "upsert",
      payload: { fbId: "different-id", code: "SKU-33" },
      status: "pending",
    },
  ]);
  const result = await context.processSyncQueue(true);
  assert.equal(result.processed, 0);
  assert.equal(result.retained, 1);
  assert.equal(state.writes.length, 0);
  assert.equal(state.deadLetters[0].errorCategory, "validation");
  assert.equal(state.deadLetters[0].retryable, false);
});

test("outbox blocks a child with a dead-lettered parent but uploads independent work", async () => {
  const { context, state } = createQueueProcessorHarness([
    {
      id: 41,
      collection: "sales",
      recordKey: "sale-41",
      operation: "upsert",
      payload: { fbId: "sale-41", itemCode: "SKU-41", qty: 1 },
      status: "pending",
    },
    {
      id: 42,
      collection: "finances",
      recordKey: "finance-42",
      operation: "upsert",
      payload: { fbId: "finance-42", amount: 10 },
      status: "pending",
    },
  ]);
  state.deadLetters.push({
    id: 99,
    collection: "items",
    recordKey: "item-41",
    payload: { fbId: "item-41", code: "SKU-41" },
    status: "dead-letter",
  });

  const result = await context.processSyncQueue(true);

  assert.equal(result.processed, 1);
  assert.equal(result.blocked, 1);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].reference.collection, "finances");
  const blockedChild = state.queue.find((entry) => entry.id === 41);
  assert.equal(blockedChild.status, "blocked");
  assert.deepEqual(blockedChild.blockedBy, ["items:item-41"]);
});

test("outbox uploads queued parent before its dependent operation", async () => {
  const { context, state } = createQueueProcessorHarness([
    {
      id: 51,
      collection: "sales",
      recordKey: "sale-51",
      operation: "upsert",
      payload: { fbId: "sale-51", itemCode: "SKU-51", qty: 1 },
      status: "pending",
    },
    {
      id: 52,
      collection: "items",
      recordKey: "item-51",
      operation: "upsert",
      payload: { fbId: "item-51", code: "SKU-51" },
      status: "pending",
    },
  ]);
  const result = await context.processSyncQueue(true);
  assert.equal(result.processed, 2);
  assert.deepEqual(
    state.writes.map((write) => write.reference.collection),
    ["items", "sales"],
  );
  assert.equal(state.queue.length, 0);
});

test("dead-letter archival stores the failed operation and removes its queue entry atomically", async () => {
  const operations = [];
  const transactionCalls = [];
  const transaction = {
    error: null,
    objectStore(name) {
      return {
        add(record) {
          operations.push({ store: name, operation: "add", record });
        },
        delete(id) {
          operations.push({ store: name, operation: "delete", id });
        },
      };
    },
  };
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction(stores, mode) {
      transactionCalls.push({ stores, mode });
      setTimeout(() => transaction.oncomplete(), 0);
      return transaction;
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_moveQueueEntryToDeadLetter"),
    ],
    { db: fakeDb },
  );
  await context._moveQueueEntryToDeadLetter(
    {
      id: 17,
      opId: "op-17",
      collection: "items",
      recordKey: "item-17",
      operation: "put",
      payload: { name: "Example" },
      attempts: 8,
    },
    new Error("permission-denied"),
  );

  assert.deepEqual(JSON.parse(JSON.stringify(transactionCalls)), [
    { stores: ["sync_dead_letters", "sync_queue"], mode: "readwrite" },
  ]);
  assert.deepEqual(
    JSON.parse(JSON.stringify(operations)).map(({ store, operation, id }) => {
      const result = { store, operation };
      if (id !== undefined) result.id = id;
      return result;
    }),
    [
      { store: "sync_dead_letters", operation: "add" },
      { store: "sync_queue", operation: "delete", id: 17 },
    ],
  );
  const deadLetter = operations[0].record;
  assert.equal(deadLetter.opId, "op-17");
  assert.equal(deadLetter.lastError, "permission-denied");
  assert.equal(deadLetter.recordKey, "item-17");
});

test("dead-letter archival surfaces transaction failures", async () => {
  const transaction = {
    error: new Error("Quota exceeded"),
    objectStore() {
      return { add() {}, delete() {} };
    },
  };
  const fakeDb = {
    objectStoreNames: { contains: () => true },
    transaction() {
      setTimeout(() => transaction.onerror(), 0);
      return transaction;
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_moveQueueEntryToDeadLetter"),
    ],
    { db: fakeDb },
  );

  await assert.rejects(
    context._moveQueueEntryToDeadLetter({ id: 4 }, new Error("failed")),
    /Quota exceeded/,
  );
});

test("sync errors are classified and retry delays use bounded jitter", () => {
  const context = createContext([
    extractFunction(appSource, "_safeSyncLogText"),
    extractFunction(appSource, "_classifySyncError"),
    extractFunction(appSource, "_syncRetryDelay"),
  ]);
  const permissionError = context._classifySyncError({
    code: "firestore/permission-denied",
    message: "Writes are not allowed",
  });
  assert.deepEqual(JSON.parse(JSON.stringify(permissionError)), {
    code: "permission-denied",
    category: "authorization",
    retryable: false,
    blocksQueue: true,
    message: "Writes are not allowed",
  });
  const validationError = context._classifySyncError({
    code: "invalid-argument",
    message: "Invalid record",
  });
  assert.equal(validationError.category, "validation");
  assert.equal(validationError.retryable, false);
  assert.equal(validationError.blocksQueue, false);
  const networkError = context._classifySyncError({
    code: "unavailable",
    message: "Temporarily unavailable",
  });
  assert.equal(networkError.category, "network");
  assert.equal(networkError.retryable, true);
  assert.equal(
    context._classifySyncError({
      code: "sync-conflict",
      message: "Superseded by a remote update",
    }).category,
    "conflict",
  );
  assert.equal(
    context._classifySyncError({
      code: "sync-lease-lost",
      message: "Lease ownership lost",
    }).category,
    "concurrency",
  );
  assert.equal(context._syncRetryDelay(1, () => 0), 1000);
  assert.equal(context._syncRetryDelay(8, () => 0.5), 120000);
  assert.equal(context._syncRetryDelay(8, () => 1), 120000);
  context.navigator = {
    connection: { effectiveType: "2g", saveData: false },
  };
  assert.equal(context._syncRetryDelay(1, () => 0), 1500);
  context.navigator.connection = {
    effectiveType: "4g",
    saveData: true,
  };
  assert.equal(context._syncRetryDelay(1, () => 0), 2000);
});

test("network quality adjusts sync page sizing within its bounds", () => {
  const context = createContext([], {
    navigator: { connection: { effectiveType: "4g", saveData: false } },
  });
  assert.equal(
    context._initialSyncPageSize(250, { effectiveType: "slow-2g" }),
    62,
  );
  assert.equal(
    context._initialSyncPageSize(250, { effectiveType: "2g" }),
    125,
  );
  assert.equal(context._adaptSyncPageSize(100, 6000, 250), 50);
  assert.equal(context._adaptSyncPageSize(100, 500, 250), 125);
  assert.equal(
    context._adaptSyncPageSize(100, 500, 250, {
      effectiveType: "2g",
      saveData: false,
    }),
    100,
  );
});

test("local device health retains last success and records the latest failure", async () => {
  let saved = null;
  const context = createContext(
    [extractFunction(appSource, "_updateLocalDeviceHealth")],
    {
      _syncClient: () => "browser-1",
      getFirebaseEnv: () => "staging",
      _syncMetaGet: async () => saved,
      _syncMetaPut: async (value) => {
        saved = value;
      },
      _safeSyncLogText: (value) => String(value),
    },
  );
  await context._updateLocalDeviceHealth("completed");
  const successfulAt = saved.lastSuccessfulSyncAt;
  await context._updateLocalDeviceHealth(
    "failed",
    Object.assign(new Error("network unavailable"), { code: "unavailable" }),
  );
  assert.equal(saved.key, "first_sync_device:staging:browser-1");
  assert.equal(saved.lastSyncStatus, "failed");
  assert.equal(saved.lastSuccessfulSyncAt, successfulAt);
  assert.equal(saved.lastSyncError.code, "unavailable");
  assert.equal(saved.lastSyncError.message, "network unavailable");
});

test("sync event persistence associates sessions and redacts credential-like text", async () => {
  let savedEvent = null;
  const countRequest = { result: 1 };
  const store = {
    add(event) {
      savedEvent = event;
    },
    count() {
      return countRequest;
    },
  };
  const transaction = {
    objectStore: () => store,
    oncomplete: null,
    onerror: null,
    onabort: null,
  };
  const context = createContext(
    [
      extractFunction(appSource, "_safeSyncLogText"),
      extractFunction(appSource, "_recordSyncEvent"),
    ],
    {
      db: {
        objectStoreNames: { contains: () => true },
        transaction: () => {
          setTimeout(() => {
            countRequest.onsuccess({ target: countRequest });
            transaction.oncomplete();
          }, 0);
          return transaction;
        },
      },
      _activeSyncSession: { id: "session-9", syncRunId: "run-9" },
      _syncClient: () => "device-1",
      _syncEventLimit: 1000,
      getFirebaseEnv: () => "staging",
      _scheduleSyncManagementRefresh() {},
      console,
    },
  );

  assert.equal(
    await context._recordSyncEvent({
      type: "operation",
      status: "failed",
      stageId: "UPLOAD_CHANGES",
      sequence: 6,
      message:
        "Authorization: Bearer abc123 token=secret-value password=12345",
    }),
    true,
  );
  const record = JSON.parse(JSON.stringify(savedEvent));
  assert.equal(record.sessionId, "session-9");
  assert.equal(record.syncRunId, "run-9");
  assert.equal(record.stageId, "UPLOAD_CHANGES");
  assert.equal(record.sequence, 6);
  assert.equal(record.deviceId, "device-1");
  assert.equal(record.environment, "staging");
  assert.doesNotMatch(record.message, /abc123|secret-value|12345/);
  assert.equal(Object.prototype.hasOwnProperty.call(record, "payload"), false);
});

test("sync management reports actual local state and escapes stored errors", async () => {
  const elements = Object.fromEntries(
    [
      "sync-manager-overview",
      "sync-manager-stage-timeline",
      "sync-manager-first-sync",
      "sync-manager-queue",
      "sync-manager-collections",
      "sync-manager-failures",
      "sync-manager-history",
      "sync-manager-reconciliation",
      "sync-manager-events",
      "sync-manager-device",
    ].map((id) => [id, { innerHTML: "" }]),
  );
  const queueRecords = [
    {
      collection: "stage_items",
      status: "pending",
      nextAttemptAt: 0,
    },
    {
      collection: "stage_items",
      status: "processing",
      nextAttemptAt: 123,
    },
  ];
  const deadLetters = [
    {
      collection: "stage_sales",
      recordKey: "<script>",
      attempts: 8,
      failedAt: 123,
      lastError: "<img src=x onerror=alert(1)>",
    },
  ];
  const sessions = [
    {
      id: "session-1",
      type: "manual-full",
      status: "failed",
      startedAt: 100,
      endedAt: 200,
      durationMs: 100,
      uploadedRecords: 3,
      downloadedRecords: 4,
      failedRecords: 0,
      currentStageName: "Apply downloaded changes locally",
      stages: [
        { stageId: "DOWNLOAD_CHANGES", status: "completed" },
        {
          stageId: "APPLY_LOCAL_CHANGES",
          status: "failed",
          reason: "IndexedDB write failed",
          errorCode: "internal",
        },
        {
          stageId: "RECONCILE_DATA",
          status: "completed",
          completedAt: 150,
          report: {
            generatedAt: 150,
            checkedItems: 1,
            stockMismatches: 1,
            localLedgerMismatches: 0,
            cloudLedgerMismatches: 0,
            onlyLocal: 0,
            onlyCloud: 0,
            findings: [
              {
                code: "<script>",
                name: "One",
                localQty: 4,
                cloudQty: 5,
                localLedgerDelta: 0,
                cloudLedgerDelta: 0,
              },
            ],
          },
        },
      ],
    },
  ];
  const events = [
    {
      type: "operation",
      status: "failed",
      direction: "upload",
      timestamp: 123,
      collection: "stage_sales",
      recordKey: "sale-1",
      errorCode: "permission-denied",
      errorCategory: "authorization",
      message: "<script>alert(1)</script>",
    },
  ];
  const context = createContext(
    [extractFunction(appSource, "refreshSyncManagementPage")],
    {
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) =>
        store === "sync_queue"
          ? queueRecords
          : store === "sync_sessions"
            ? sessions
            : events,
      _readDeadLetters: async () => deadLetters,
      _firstSyncState: async () => ({
        status: "in_progress",
        phase: "initial",
        currentEntity: "items",
        entities: {
          items: {
            initial: { totalCount: 10, downloadedCount: 4 },
            catchup: { totalCount: 10, downloadedCount: 0 },
          },
        },
        validationReport: {
          checkedCount: 12,
          orphanShoeSizes: 0,
          orphanCustomerTransactions: 0,
          stockLedger: { driftCount: 2 },
        },
      }),
      _firstSyncProgress: () => ({
        downloadedRecords: 4,
        totalRecords: 10,
        percent: 40,
        totalsReady: true,
      }),
      _firstSyncCompleted: false,
      _activeSyncSession: null,
      _syncState: { phase: "idle", total: 0, done: 0, lastSuccessAt: 0 },
      _lastSyncError: null,
      _syncClient: () => "device-local",
      _syncMetaGet: async (key) => {
        assert.equal(
          key,
          "first_sync_device:staging:device-local",
        );
        return {
          lastSeenAt: "2026-12-13T10:00:00.000Z",
          lastSuccessfulSyncAt: "2026-12-13T09:00:00.000Z",
          lastSyncStatus: "completed",
        };
      },
      escapeHtml: (value) =>
        String(value == null ? "" : value).replace(/[&<>"']/g, (character) => {
          const escaped = {
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          };
          return escaped[character];
        }),
      fmtN: (value) => String(value),
      getFirebaseEnv: () => "staging",
      getFirebaseEnvConfig: () => ({ label: "Staging" }),
      navigator: { onLine: true },
      fbReady: true,
      fbDb: {},
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  await context.refreshSyncManagementPage();

  assert.match(elements["sync-manager-overview"].innerHTML, /Initial synchronization in progress/);
  assert.match(elements["sync-manager-overview"].innerHTML, /40%/);
  assert.match(elements["sync-manager-queue"].innerHTML, /stage_items/);
  assert.match(elements["sync-manager-queue"].innerHTML, /Processing/);
  assert.match(elements["sync-manager-collections"].innerHTML, /stage_sales/);
  assert.match(elements["sync-manager-collections"].innerHTML, /permission-denied/);
  assert.match(elements["sync-manager-first-sync"].innerHTML, /items/);
  assert.match(elements["sync-manager-device"].innerHTML, /Last seen/);
  assert.match(elements["sync-manager-device"].innerHTML, /completed/);
  assert.match(elements["sync-manager-first-sync"].innerHTML, /4 of 10/);
  assert.match(
    elements["sync-manager-first-sync"].innerHTML,
    /2 report-only stock-ledger variance/,
  );
  assert.match(elements["sync-manager-failures"].innerHTML, /&lt;script&gt;/);
  assert.match(
    elements["sync-manager-failures"].innerHTML,
    /&lt;img src=x onerror=alert\(1\)&gt;/,
  );
  assert.doesNotMatch(
    elements["sync-manager-failures"].innerHTML,
    /<script>|<img/,
  );
  assert.match(elements["sync-manager-history"].innerHTML, /session-1/);
  assert.match(elements["sync-manager-history"].innerHTML, /manual-full/);
  assert.match(
    elements["sync-manager-history"].innerHTML,
    /Apply downloaded changes locally/,
  );
  assert.match(elements["sync-manager-history"].innerHTML, /1 of 10 \(0 skipped\)/);
  assert.match(
    elements["sync-manager-reconciliation"].innerHTML,
    /&lt;script&gt;/,
  );
  assert.doesNotMatch(
    elements["sync-manager-reconciliation"].innerHTML,
    /<script>/,
  );
  assert.match(elements["sync-manager-events"].innerHTML, /permission-denied/);
  assert.match(
    elements["sync-manager-events"].innerHTML,
    /&lt;script&gt;alert\(1\)&lt;\/script&gt;/,
  );
  assert.doesNotMatch(elements["sync-manager-events"].innerHTML, /<script>/);
  assert.match(elements["sync-manager-device"].innerHTML, /device-local/);
  assert.match(elements["sync-manager-device"].innerHTML, /Last successful sync/);
  assert.match(
    elements["sync-manager-stage-timeline"].innerHTML,
    /Stage 7 of 10/,
  );
  assert.match(
    elements["sync-manager-stage-timeline"].innerHTML,
    /Apply Changes Locally/,
  );
  assert.match(
    elements["sync-manager-stage-timeline"].innerHTML,
    /sync-stage-icon--completed/,
  );
  assert.match(
    elements["sync-manager-stage-timeline"].innerHTML,
    /sync-stage-icon--failed/,
  );
});

test("sync management page is present in production and isolated staging shells", () => {
  for (const html of [indexHtml, stagingHtml]) {
    assert.match(html, /id="page-sync-management"/);
    assert.match(html, /id="sync-manager-collections"/);
    assert.match(html, /id="sync-manager-stage-timeline"/);
    assert.match(html, /id="sync-manager-reconciliation"/);
    assert.match(html, /showPage\('sync-management'\)/);
    assert.match(html, /refreshSyncManagementPage\(\)/);
    assert.ok(
      html.indexOf("stock-reconciliation.js") <
        html.indexOf('path === "app.js"'),
    );
  }
  assert.match(serviceWorkerSource, /"\.\/stock-reconciliation\.js"/);
  assert.match(
    serviceWorkerSource,
    /\.\/stock-reconciliation\.js\?v=20261212\.01/,
  );
  assert.match(serviceWorkerSource, /\.\/app\.js\?v=20261213\.16/);
  assert.match(indexHtml, /dreams-pos-main\/assets\/css\/style\.css/);
  assert.match(appCssSource, /nav-template-brand[\s\S]*?display:\s*none/);
  assert.match(stagingPublishWorkflow, /stock-reconciliation\.js/);
  assert.match(appSource, /if \(id === "sync-management"\) return "settings"/);
});

test("Dreams POS page adapters stay aligned in production and staging", () => {
  const adaptedPages = [
    "operations",
    "finance",
    "settings",
    "sync-management",
    "day",
    "customers",
    "customer-detail",
  ];

  for (const html of [indexHtml, stagingHtml]) {
    for (const page of adaptedPages) {
      assert.match(
        html,
        new RegExp(
          `<div class="[^"]*dreams-template-page[^"]*" id="page-${page}"`,
        ),
      );
    }
    assert.match(html, /class="page-header ops-header"/);
    assert.match(html, /class="page-header business-template-header"/);
    assert.match(html, /class="day-banner-card card"/);
    assert.match(html, /class="customer-page-header page-header"/);
  }

  assert.match(inventoryHtml, /class="table-top dreams-inventory-toolbar"/);
  assert.match(stocklistHtml, /class="card-body"/);
  assert.match(salesHtml, /class="page-header sales-template-header"/);
  assert.match(inventoryCss, /#page-list \.dreams-inventory-toolbar/);
  assert.match(salesCss, /#page-sell \.dreams-template-stocklist/);
  assert.match(salesCss, /\.sales-flow-page\[hidden\][\s\S]*display:\s*none\s*!important/);
});

test("sync status directs retained failures to management instead of retrying upload", async () => {
  const ids = [
    "sync-dot",
    "sync-badge-label",
    "sync-bar",
    "sync-bar-dot",
    "sync-bar-text",
    "ssb-btn-push",
    "ssb-btn-pull",
    "ssb-btn-sync",
    "ssb-btn-offline",
  ];
  const elements = Object.fromEntries(
    ids.map((id) => [id, { dataset: {}, style: {}, textContent: "" }]),
  );
  const context = createContext(
    [extractFunction(appSource, "updateSyncDot")],
    {
      _scheduleSyncManagementRefresh() {},
      navigator: { onLine: true },
      fbReady: true,
      fbDb: {},
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async () => [],
      _readDeadLetters: async () => [{ id: 1 }],
      _pushFailCount: 0,
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  await context.updateSyncDot();

  assert.equal(elements["sync-bar-dot"].dataset.state, "error");
  assert.equal(elements["sync-bar"].dataset.state, "error");
  assert.match(elements["sync-bar-text"].textContent, /retained for review/);
  assert.match(elements["sync-bar-text"].textContent, /Sync Management/);
  assert.equal(elements["ssb-btn-push"].style.display, "none");
  assert.equal(elements["ssb-btn-sync"].style.display, "flex");
});

test("offline sync banner explains local saving and offers reconnect", async () => {
  const elements = Object.fromEntries(
    [
      "sync-bar",
      "sync-bar-dot",
      "sync-bar-text",
      "sync-dot",
      "sync-badge-label",
      "ssb-btn-push",
      "ssb-btn-pull",
      "ssb-btn-sync",
      "ssb-btn-offline",
    ].map((id) => [id, { dataset: {}, style: {}, textContent: "" }]),
  );
  const context = createContext(
    [extractFunction(appSource, "updateSyncDot")],
    {
      _scheduleSyncManagementRefresh() {},
      navigator: { onLine: false },
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  await context.updateSyncDot();

  assert.equal(elements["sync-bar"].dataset.state, "offline");
  assert.equal(elements["sync-bar-dot"].dataset.state, "offline");
  assert.equal(
    elements["sync-bar-text"].textContent,
    "No internet · changes stay on this device",
  );
  assert.equal(elements["ssb-btn-offline"].style.display, "flex");
  assert.equal(elements["ssb-btn-sync"].style.display, "none");
});

test("upload failures use the error style and keep retry available", async () => {
  const elements = Object.fromEntries(
    [
      "sync-bar",
      "sync-bar-dot",
      "sync-bar-text",
      "sync-dot",
      "sync-badge-label",
      "ssb-btn-push",
      "ssb-btn-pull",
      "ssb-btn-sync",
      "ssb-btn-offline",
    ].map((id) => [id, { dataset: {}, style: {}, textContent: "" }]),
  );
  const context = createContext(
    [extractFunction(appSource, "updateSyncDot")],
    {
      _scheduleSyncManagementRefresh() {},
      navigator: { onLine: true },
      fbReady: true,
      fbDb: {},
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async () => [],
      _readDeadLetters: async () => [],
      _pushFailCount: 2,
      _lastSyncError: "Temporary network error",
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  await context.updateSyncDot();

  assert.equal(elements["sync-bar"].dataset.state, "error");
  assert.match(elements["sync-bar-text"].textContent, /2 changes failed to upload/);
  assert.equal(elements["ssb-btn-push"].style.display, "flex");
  assert.equal(elements["ssb-btn-sync"].style.display, "flex");
});

test("sync banner presents labeled actions and starts without stale progress", () => {
  for (const html of [indexHtml, stagingHtml]) {
    assert.match(html, /class="ssb-btn-label">Upload<\/span>/);
    assert.match(html, /class="ssb-btn-label">Download<\/span>/);
    assert.match(html, /class="ssb-btn-label">Sync<\/span>/);
    assert.match(html, /id="sync-progress"[\s\S]*?hidden/);
  }
  assert.match(appCssSource, /#sync-bar\[data-state="offline"\]/);
  assert.match(appCssSource, /#sync-bar \.ssb-text[\s\S]*?overflow-wrap:\s*anywhere/);
});

test("sync panel toggles from the header and status updates do not open it", () => {
  const panel = { style: { display: "" } };
  const badge = {
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
  };
  let refreshCount = 0;
  const context = createContext(
    [extractFunction(appSource, "openSyncPanel")],
    {
      document: {
        getElementById: (id) =>
          id === "sync-bar" ? panel : id === "sync-dot" ? badge : null,
      },
      updateSyncDot: () => {
        refreshCount += 1;
      },
    },
  );

  context.openSyncPanel();
  assert.equal(panel.style.display, "flex");
  assert.equal(badge.attributes["aria-expanded"], "true");
  assert.equal(refreshCount, 1);

  context.openSyncPanel();
  assert.equal(panel.style.display, "none");
  assert.equal(badge.attributes["aria-expanded"], "false");
  assert.equal(refreshCount, 1);
  assert.doesNotMatch(
    extractFunction(appSource, "setFbStatus"),
    /bar\.style\.display\s*=/,
  );
});

test("profile button uses an accessible icon without the username text", () => {
  const pill = {
    style: {},
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
  };
  const context = createContext(
    [extractFunction(appSource, "finishAuthUI")],
    {
      document: {
        getElementById: (id) =>
          id === "login-screen"
            ? { style: {} }
            : id === "user-pill"
              ? pill
              : { style: {} },
      },
      applyRoleRestrictions() {},
      clearDayTabLocks() {},
    },
  );

  context.finishAuthUI({ name: "Onchari" });

  assert.match(pill.innerHTML, /fa-user/);
  assert.doesNotMatch(pill.innerHTML, /Onchari/);
  assert.equal(pill.attributes["aria-label"], "Open profile menu for Onchari");
  assert.equal(pill.title, "Onchari profile");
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
  const localMoves = context._firstSyncLocalIndex("stock_moves", [
    { id: "receive:initial:568:568:_" },
  ]);
  assert.equal(
    context._firstSyncLocalHasDocument("stock_moves", localMoves, {
      id: "receive:initial:568:568:_",
      data: () => ({ itemId: "568" }),
    }),
    true,
  );
});

test("remote stock moves retain their Firestore ID as the local primary key", async () => {
  const persisted = [];
  const context = createContext(
    [
      extractFunction(appSource, "_updateRemoteLocalCache"),
      extractFunction(appSource, "_findLocalForRemote"),
      extractFunction(appSource, "_applyRemoteRecord"),
    ],
    {
      _syncClock: 0,
      _syncWriteContext: 0,
      _syncValue: (record) =>
        JSON.stringify(
          Object.keys(record)
            .filter((key) => key !== "id")
            .sort()
            .map((key) => [key, record[key]]),
        ),
      _compareSyncVersion: () => 1,
      _hasPendingSync: async () => false,
      _acknowledgeMatchingQueue: async () => {},
      dbAll: async () => persisted,
      dbAdd: async (_store, record) => {
        persisted.push({ ...record });
        return record.id;
      },
      dbPut: async (_store, record) => {
        const index = persisted.findIndex((entry) => entry.id === record.id);
        if (index >= 0) persisted[index] = { ...record };
      },
      dbDelete: async () => {},
    },
  );
  const documentId = "receive:initial:568:568:_";

  await context._applyRemoteRecord(
    "stock_moves",
    { itemId: "568", delta: 1, reason: "receive" },
    documentId,
  );

  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, documentId);
  const legacyRecord = { ...persisted[0], fbId: undefined };
  persisted[0] = legacyRecord;
  assert.equal(
    await context._findLocalForRemote(
      "stock_moves",
      { fbId: documentId },
      documentId,
    ),
    legacyRecord,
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

test("First Sync catch-up queries only records changed after the saved start cursor", async () => {
  const queryCalls = [];
  const remote = {
    id: "item-new",
    data: () => ({
      code: "SKU-NEW",
      _syncUpdatedAt: "2026-12-12T11:00:00.000Z",
    }),
  };
  const context = createContext(
    [extractFunction(appSource, "_firstSyncDownloadEntity")],
    {
      FIRST_SYNC_BATCH_SIZE: 250,
      window: {
        _fbImports: {
          collection: (_db, name) => ({ name }),
          documentId: () => "document-id",
          getDocsFromServer: async (target) => {
            queryCalls.push(target);
            return { docs: [remote], size: 1 };
          },
          limit: (size) => ({ limit: size }),
          orderBy: (field) => ({ orderBy: field }),
          query: (collection, ...constraints) => ({ collection, constraints }),
          startAfter: (...values) => ({ startAfter: values }),
          where: (...values) => ({ where: values }),
        },
      },
      fbDb: {},
      fbColName: (store) => store,
      navigator: { onLine: true },
      db: { objectStoreNames: { contains: () => false } },
      dbAll: async () => [],
      _createRemoteLocalCache: (rows) => ({ rows }),
      _firstSyncApplyDocument: async () => {},
      _firstSyncIsLiveDocument: () => true,
      _firstSyncLocalIndex: () => new Set(),
      _firstSyncLocalHasDocument: () => true,
      _saveFirstSyncState: async () => {},
    },
  );
  const state = {
    startedAt: "2026-12-12T09:00:00.000Z",
    catchupIncrementalOnly: true,
    entities: {
      items: {
        catchup: {
          status: "downloading",
          downloadedCount: 2,
          totalCount: null,
          liveCount: 2,
          validatedCount: 2,
          lastUpdatedAt: "2026-12-12T10:00:00.000Z",
          lastDocumentId: "item-old",
        },
      },
    },
  };

  await context._firstSyncDownloadEntity(state, "items", "catchup");

  const queryConstraints = queryCalls[0].constraints;
  assert.deepEqual(queryConstraints[0], {
    where: ["_syncUpdatedAt", ">", state.startedAt],
  });
  assert.deepEqual(queryConstraints[1], { orderBy: "_syncUpdatedAt" });
  assert.deepEqual(queryConstraints[2], { orderBy: "document-id" });
  assert.deepEqual(queryConstraints[3], {
    startAfter: ["2026-12-12T10:00:00.000Z", "item-old"],
  });
  assert.equal(state.entities.items.catchup.status, "completed");
  assert.equal(state.entities.items.catchup.downloadedCount, 3);
  assert.equal(
    state.entities.items.catchup.lastUpdatedAt,
    "2026-12-12T11:00:00.000Z",
  );
});

test("First Sync upgrades saved catch-up checkpoints to delta-only mode", () => {
  const context = createContext(
    [extractFunction(appSource, "_prepareFirstSyncCatchup")],
    { FIRST_SYNC_STORES: ["items"] },
  );
  const state = {
    entities: {
      items: {
        catchup: {
          status: "completed",
          downloadedCount: 40,
          totalCount: 40,
          liveCount: 40,
          validatedCount: 40,
          lastDocumentId: "legacy-last",
        },
      },
    },
  };

  assert.equal(context._prepareFirstSyncCatchup(state), true);
  assert.equal(state.catchupIncrementalOnly, true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(state.entities.items.catchup)),
    {
      status: "pending",
      downloadedCount: 0,
      totalCount: null,
      liveCount: 0,
      validatedCount: 0,
      lastDocumentId: null,
      lastUpdatedAt: null,
      catchupMode: "incremental",
    },
  );
  assert.equal(context._prepareFirstSyncCatchup(state), false);
});

test("First Sync seeds per-collection cursors for subsequent incremental pulls", async () => {
  const saved = [];
  const context = createContext(
    [extractFunction(appSource, "_commitFirstSyncCursorBaseline")],
    {
      FIRST_SYNC_STORES: ["items", "sales"],
      getFirebaseEnv: () => "staging",
      _syncMetaPut: async (record) => saved.push(record),
    },
  );
  const initialized = await context._commitFirstSyncCursorBaseline({
    startedAt: "2026-12-12T09:00:00.000Z",
  });

  assert.equal(initialized, 2);
  assert.deepEqual(
    JSON.parse(JSON.stringify(saved)),
    [
      { key: "cursor:staging:items", value: "2026-12-12T09:00:00.000Z" },
      { key: "cursor:staging:sales", value: "2026-12-12T09:00:00.000Z" },
    ],
  );
  await assert.rejects(
    context._commitFirstSyncCursorBaseline({ startedAt: null }),
    /no valid baseline/,
  );
});

test("first-sync loads local records once per cloud page", async () => {
  let localReadCount = 0;
  const cachedRows = [];
  const applyArgs = [];
  const documents = ["item-1", "item-2", "item-3"].map((id) => ({
    id,
    data: () => ({ code: id }),
  }));
  const imports = {
    collection: (_db, name) => ({ name }),
    documentId: () => "document-id",
    orderBy: (field) => ({ orderBy: field }),
    startAfter: (documentId) => ({ startAfter: documentId }),
    limit: (size) => ({ limit: size }),
    query: (collection, ...constraints) => ({ collection, constraints }),
    getDocsFromServer: async () => ({ docs: documents, size: documents.length }),
  };
  const context = createContext(
    [
      extractFunction(appSource, "_createRemoteLocalCache"),
      extractFunction(appSource, "_firstSyncDownloadEntity"),
    ],
    {
      window: { _fbImports: imports },
      fbDb: {},
      fbColName: (store) => store,
      navigator: { onLine: true },
      db: { objectStoreNames: { contains: () => false } },
      dbAll: async () => {
        localReadCount += 1;
        return cachedRows;
      },
      _saveFirstSyncState: async () => {},
      _firstSyncApplyDocument: async (...args) => applyArgs.push(args),
      _firstSyncIsLiveDocument: () => true,
      _firstSyncLocalIndex: () => new Set(["all-present"]),
      _firstSyncLocalHasDocument: () => true,
      FIRST_SYNC_BATCH_SIZE: 250,
    },
  );
  const checkpoint = {
    status: "pending",
    downloadedCount: 0,
    totalCount: documents.length,
  };
  const state = { entities: { items: { initial: checkpoint } } };

  await context._firstSyncDownloadEntity(state, "items", "initial");

  assert.equal(localReadCount, 1);
  assert.equal(applyArgs.length, documents.length);
  assert.ok(applyArgs.every((args) => args[2].rows === cachedRows));
  assert.equal(checkpoint.downloadedCount, documents.length);
  assert.equal(checkpoint.status, "completed");
});

test("remote merge reuses and updates the first-sync local row cache", async () => {
  const saved = [];
  const context = createContext(
    [
      extractFunction(appSource, "_syncValue"),
      extractFunction(appSource, "_updateRemoteLocalCache"),
      extractFunction(appSource, "_findLocalForRemote"),
      extractFunction(appSource, "_recordSyncConflict"),
      extractFunction(appSource, "_applyRemoteRecord"),
    ],
    {
      db: { objectStoreNames: { contains: () => false } },
      dbAll: async () => {
        throw new Error("Unexpected full-store read");
      },
      dbPut: async (store, record) => saved.push({ store, record }),
      dbAdd: async () => {
        throw new Error("Unexpected add");
      },
      dbDelete: async () => {},
      _syncClock: 0,
      _syncWriteContext: 0,
      _compareSyncVersion: () => 1,
      _hasPendingSync: async () => false,
      _acknowledgeMatchingQueue: async () => {},
    },
  );
  const localRows = [
    { id: 7, code: "SKU-1", fbId: "item-doc", _syncVersion: 1 },
  ];
  const localCache = {
    rows: localRows,
    byFbId: new Map([["item-doc", localRows[0]]]),
  };

  const changed = await context._applyRemoteRecord(
    "items",
    { code: "SKU-1", _syncVersion: 2 },
    "item-doc",
    localCache,
  );

  assert.equal(changed, true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].record.id, 7);
  assert.equal(localRows[0]._syncVersion, 2);
  assert.equal(localCache.byFbId.get("item-doc"), localRows[0]);
});

test("remote HLC conflicts report outcomes and retain superseded writes", async () => {
  const existing = {
    id: 7,
    fbId: "item-doc",
    code: "local",
    _syncVersion: 1,
  };
  const queue = [
    {
      id: 12,
      collection: "items",
      recordKey: "item-doc",
      operation: "upsert",
      payload: { fbId: "item-doc", code: "queued", _syncVersion: 1 },
      status: "pending",
    },
  ];
  const archived = [];
  const events = [];
  const saved = [];
  const context = createContext(
    [
      extractFunction(appSource, "_recordSyncConflict"),
      extractFunction(appSource, "_applyRemoteRecord"),
    ],
    {
      db: { objectStoreNames: { contains: () => true } },
      _syncClock: 0,
      _syncWriteContext: 0,
      _syncValue: (record) => JSON.stringify(record),
      _compareSyncVersion: (left, right) =>
        Number(left?._syncVersion || 0) - Number(right?._syncVersion || 0),
      _findLocalForRemote: async () => existing,
      _acknowledgeMatchingQueue: async () => {},
      _updateRemoteLocalCache: () => {},
      _recordSyncEvent: async (event) => events.push(event),
      _moveQueueEntryToDeadLetter: async (entry, error) => {
        archived.push({ ...entry, errorCode: error.code });
      },
      dbAll: async () => queue,
      dbPut: async (_store, record) => saved.push(record),
      dbDelete: async () => {},
    },
  );

  const changed = await context._applyRemoteRecord(
    "items",
    { code: "remote", _syncVersion: 2 },
    "item-doc",
    null,
    queue,
  );

  assert.equal(changed, true);
  assert.equal(saved[0].code, "remote");
  assert.equal(archived.length, 1);
  assert.equal(archived[0].errorCode, "sync-conflict");
  assert.equal(queue.length, 0);
  assert.equal(events.at(-1).status, "remote-wins");

  const newerQueue = [
    {
      id: 13,
      collection: "items",
      recordKey: "item-doc",
      operation: "upsert",
      payload: { fbId: "item-doc", code: "newer local", _syncVersion: 3 },
      status: "pending",
    },
  ];
  const before = saved.length;
  const applied = await context._applyRemoteRecord(
    "items",
    { code: "remote", _syncVersion: 2 },
    "item-doc",
    null,
    newerQueue,
  );
  assert.equal(applied, false);
  assert.equal(saved.length, before);
  assert.equal(newerQueue.length, 1);
  assert.equal(events.at(-1).status, "local-pending");
});

test("remote merge preserves newer local state, acknowledges exact matches, and applies deletes", async (t) => {
  await t.test("older remote version does not overwrite local data", async () => {
    const { context, state } = createRemoteMergeHarness({
      id: 5,
      fbId: "item-5",
      code: "LOCAL",
      _syncVersion: 4,
    });
    const changed = await context._applyRemoteRecord(
      "items",
      { code: "REMOTE", _syncVersion: 3 },
      "item-5",
    );
    assert.equal(changed, false);
    assert.equal(state.writes.length, 0);
    assert.equal(state.events[0].status, "local-wins");
  });

  await t.test("identical remote content acknowledges its matching queued write", async () => {
    const payload = {
      fbId: "item-6",
      code: "SAME",
      _syncVersion: 6,
      _syncClient: "device-1",
    };
    const queue = [
      {
        id: 60,
        collection: "items",
        recordKey: "item-6",
        operation: "upsert",
        payload,
        status: "pending",
      },
    ];
    const { context, state } = createRemoteMergeHarness(
      { id: 6, ...payload },
      { queue },
    );
    const changed = await context._applyRemoteRecord(
      "items",
      payload,
      "item-6",
      null,
      queue,
    );
    assert.equal(changed, false);
    assert.deepEqual(state.deletes, [["sync_queue", 60]]);
    assert.equal(queue.length, 0);
  });

  await t.test("remote tombstone deletes an existing row but not a missing row", async () => {
    const remoteTombstone = {
      fbId: "item-7",
      _syncDeleted: true,
      _syncVersion: 2,
    };
    const existing = createRemoteMergeHarness({
      id: 7,
      fbId: "item-7",
      _syncVersion: 1,
    });
    assert.equal(
      await existing.context._applyRemoteRecord(
        "items",
        remoteTombstone,
        "item-7",
      ),
      true,
    );
    assert.deepEqual(existing.state.deletes, [["items", 7]]);

    const missing = createRemoteMergeHarness(null);
    assert.equal(
      await missing.context._applyRemoteRecord(
        "items",
        remoteTombstone,
        "item-7",
      ),
      false,
    );
    assert.deepEqual(missing.state.deletes, []);
  });
});

test("remote persistence failures surface so pull cannot checkpoint them", async () => {
  const context = createContext(
    [
      extractFunction(appSource, "_syncValue"),
      extractFunction(appSource, "_findLocalForRemote"),
      extractFunction(appSource, "_applyRemoteRecord"),
    ],
    {
      db: { objectStoreNames: { contains: () => false } },
      dbAll: async () => [],
      dbAdd: async () => {
        throw new Error("IndexedDB write failed");
      },
      dbPut: async () => {},
      dbDelete: async () => {},
      _syncClock: 0,
      _syncWriteContext: 0,
      _compareSyncVersion: () => 1,
      _hasPendingSync: async () => false,
      _acknowledgeMatchingQueue: async () => {},
    },
  );

  await assert.rejects(
    context._applyRemoteRecord("items", { code: "SKU-1" }, "item-doc"),
    /IndexedDB write failed/,
  );
});

test("first-sync percentage uses page-derived totals without double-counting catch-up", async () => {
  const countRequests = [];
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncPrepareTotals"),
      extractFunction(appSource, "_firstSyncProgress"),
    ],
    {
      FIRST_SYNC_STORES: ["items", "sales"],
      window: {
        _fbImports: {
          getCountFromServer: async (collection) => {
            countRequests.push(collection);
            return { data: () => ({ count: 1 }) };
          },
        },
      },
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

  const preparation = await context._firstSyncPrepareTotals(state, "initial");
  assert.match(preparation.outcome, /derived from paginated download results/);
  assert.deepEqual(countRequests, []);
  assert.equal(state.entities.items.initial.totalCount, null);
  assert.equal(state.entities.sales.initial.totalCount, null);
  state.entities.items.initial.downloadedCount = 60;
  state.entities.sales.initial.downloadedCount = 20;
  assert.deepEqual(
    JSON.parse(JSON.stringify(context._firstSyncProgress(state))),
    {
      downloadedRecords: 80,
      totalRecords: 0,
      percent: 0,
      totalsReady: false,
    },
  );

  state.entities.items.initial.totalCount = 120;
  state.entities.sales.initial.totalCount = 80;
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
      totalsReady: false,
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

  const unknownTotals = {
    status: "in_progress",
    phase: "initial",
    entities: {
      items: {
        initial: { downloadedCount: 5 },
        catchup: { downloadedCount: 0 },
      },
      sales: {
        initial: { downloadedCount: 3 },
        catchup: { downloadedCount: 0 },
      },
    },
  };
  assert.deepEqual(
    JSON.parse(JSON.stringify(context._firstSyncProgress(unknownTotals))),
    {
      downloadedRecords: 8,
      totalRecords: 0,
      percent: 0,
      totalsReady: false,
    },
  );
});

test("first-sync initial totals preparation does not request aggregate cloud counts", async () => {
  const calls = [];
  const savedCounts = [];
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncPrepareTotals"),
    ],
    {
      FIRST_SYNC_STORES: ["items", "sales"],
      window: {
        _fbImports: {
          collection: (_db, name) => name,
          getCountFromServer: async (name) => {
            calls.push(name);
            return { data: () => ({ count: 0 }) };
          },
        },
      },
      fbDb: {},
      fbColName: (store) => store,
      _saveFirstSyncState: async (state) => {
        savedCounts.push({
          items: state.entities.items.initial.totalCount || 0,
          sales: state.entities.sales.initial.totalCount || 0,
          checked: state.countingProgress.checkedCount,
          retryAttempt: state.countingProgress.retryAttempt,
        });
      },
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

  assert.deepEqual(calls, []);
  assert.equal(state.entities.items.initial.totalCount, null);
  assert.equal(state.entities.sales.initial.totalCount, null);
  assert.equal(state.phase, "initial");
  assert.equal(state.countingPhase, null);
  assert.equal(state.countingProgress.checkedCount, 0);
  assert.equal(state.countingProgress.derivedFromDownload, true);
  assert.equal(savedCounts.length, 1);
});

test("first-sync catch-up preparation stays incremental without aggregate counts", async () => {
  const calls = [];
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncPrepareTotals"),
    ],
    {
      FIRST_SYNC_STORES: ["items", "sales"],
      window: {
        _fbImports: {
          collection: (_db, name) => name,
          getCountFromServer: async (name) => {
            calls.push(name);
            const error = new Error("Quota exceeded");
            error.code = "resource-exhausted";
            throw error;
          },
        },
      },
      fbDb: {},
      fbColName: (store) => store,
      navigator: { connection: null },
      setTimeout: (callback) => {
        callback();
        return 1;
      },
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
  assert.deepEqual(calls, []);
  assert.equal(state.countTotalsUnavailable, undefined);
  assert.equal(state.phase, "initial");
  assert.equal(state.countingPhase, null);

  const catchupAssessment = await context._firstSyncPrepareTotals(
    state,
    "catchup",
  );
  assert.deepEqual(calls, []);
  assert.equal(state.phase, "catchup");
  assert.equal(state.countingProgress.incremental, true);
  assert.match(catchupAssessment.outcome, /no full collection count/);
});

test("first-sync derives a missing cloud total from the completed page count", async () => {
  const remote = {
    id: "move-1",
    data: () => ({ itemId: "item-1", delta: 1 }),
  };
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncDocumentIdentity"),
      extractFunction(appSource, "_firstSyncLocalIndex"),
      extractFunction(appSource, "_firstSyncLocalHasDocument"),
      extractFunction(appSource, "_firstSyncIsLiveDocument"),
      extractFunction(appSource, "_firstSyncDownloadEntity"),
    ],
    {
      FIRST_SYNC_BATCH_SIZE: 250,
      window: {
        _fbImports: {
          collection: (_db, name) => name,
          documentId: () => "document-id",
          orderBy: (field) => ({ field }),
          limit: (size) => ({ size }),
          query: (_collection, ...constraints) => constraints,
          getDocsFromServer: async () => ({ docs: [remote], size: 1 }),
        },
      },
      fbDb: {},
      fbColName: (store) => store,
      navigator: { onLine: true },
      db: { objectStoreNames: { contains: () => false } },
      dbAll: async () => [],
      _createRemoteLocalCache: (rows) => ({ rows, byFbId: new Map() }),
      _firstSyncApplyDocument: async (_store, snapshot, cache) => {
        cache.rows.push({
          ...snapshot.data(),
          id: snapshot.id,
          fbId: snapshot.id,
        });
      },
      _saveFirstSyncState: async () => {},
    },
  );
  const state = {
    countTotalsUnavailable: true,
    entities: {
      stock_moves: {
        initial: { status: "pending", downloadedCount: 0, totalCount: null },
      },
    },
  };

  await context._firstSyncDownloadEntity(state, "stock_moves", "initial");
  assert.equal(state.entities.stock_moves.initial.status, "completed");
  assert.equal(state.entities.stock_moves.initial.downloadedCount, 1);
  assert.equal(state.entities.stock_moves.initial.totalCount, 1);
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

test("first-sync device registration is stable and records local completion", async () => {
  const records = new Map();
  const context = createContext(
    [
      extractFunction(appSource, "_registerLocalFirstSyncDevice"),
      extractFunction(appSource, "_markLocalFirstSyncDeviceComplete"),
    ],
    {
      _syncClient: () => "device-1",
      getFirebaseEnv: () => "staging",
      _syncMetaGet: async (key) => records.get(key),
      _syncMetaPut: async (record) => records.set(record.key, record),
      Date,
    },
  );
  const first = await context._registerLocalFirstSyncDevice();
  const second = await context._registerLocalFirstSyncDevice();

  assert.equal(first.deviceId, "device-1");
  assert.equal(second.registeredAt, first.registeredAt);
  assert.notEqual(second.lastSeenAt, undefined);
  await context._markLocalFirstSyncDeviceComplete();
  assert.ok(records.get(first.key).lastFirstSyncCompletedAt);
});

test("first-sync connectivity probes every supported collection and reports failures", async () => {
  const calls = [];
  const progress = [];
  const context = createContext(
    [extractFunction(appSource, "_probeFirstSyncConnectivity")],
    {
      FIRST_SYNC_STORES: ["items", "customers"],
      fbCol: (store) => ({ store }),
      window: {
        _fbImports: {
          getDocsFromServer: async (query) => {
            calls.push(query.store);
            return { docs: [] };
          },
          limit: (count) => ({ count }),
          query: (collection) => collection,
        },
      },
    },
  );

  const result = await context._probeFirstSyncConnectivity((update) =>
    progress.push(update),
  );
  assert.deepEqual(calls, ["items", "customers"]);
  assert.equal(result.successCount, 2);
  assert.deepEqual(
    JSON.parse(JSON.stringify(progress)),
    [
      { checkedCount: 1, totalCount: 2 },
      { checkedCount: 2, totalCount: 2 },
    ],
  );

  context.window._fbImports.getDocsFromServer = async () => {
    throw new Error("permission-denied");
  };
  await assert.rejects(
    context._probeFirstSyncConnectivity(),
    /permission-denied/,
  );
});

test("first-sync gates run before preparation and data downloads", () => {
  const source = extractFunction(appSource, "ensureFirstSync");
  const orderedStages = [
    'stageId: "REGISTER_DEVICE"',
    'stageId: "CHECK_INITIALIZATION"',
    'stageId: "VALIDATE_CONNECTIVITY"',
    'stageId: "PREPARE_INITIAL_SYNC"',
    'stageId: "PERSIST_LOCAL_DATA"',
    'stageId: "VALIDATE_INITIAL_DATA"',
    'stageId: "COMPLETE_INITIALIZATION"',
    'stageId: "HANDOVER_NORMAL_SYNC"',
    'stageId: "DEVICE_READY_FOR_USE"',
  ];
  const positions = orderedStages.map((stage) => source.indexOf(stage));
  assert.ok(positions.every((position) => position >= 0));
  assert.deepEqual(
    positions,
    [...positions].sort((left, right) => left - right),
  );
  assert.doesNotMatch(source, /showFirstSyncCompletionDialog/);
});

test("first-sync requeues legacy completed checkpoints without persistence counts", async () => {
  const context = createContext(
    [extractFunction(appSource, "_firstSyncPrepareTotals")],
    {
      FIRST_SYNC_STORES: ["items"],
      window: { _fbImports: {} },
      _saveFirstSyncState: async () => {},
    },
  );
  const checkpoint = {
    status: "completed",
    totalCount: 1,
    downloadedCount: 1,
    lastDocumentId: "old-last-id",
  };
  const state = {
    entities: {
      items: {
        initial: { ...checkpoint },
        catchup: {
          status: "pending",
          totalCount: 0,
          downloadedCount: 0,
        },
      },
    },
  };

  await context._firstSyncPrepareTotals(state, "initial");

  assert.equal(state.entities.items.initial.status, "pending");
  assert.equal(state.entities.items.initial.downloadedCount, 0);
  assert.equal(state.entities.items.initial.totalCount, null);
  assert.equal(state.entities.items.initial.lastDocumentId, null);
});

test("first-sync persistence gate rejects incomplete or mismatched checkpoints", () => {
  const context = createContext(
    [extractFunction(appSource, "_verifyFirstSyncPersistence")],
    { FIRST_SYNC_STORES: ["items"] },
  );
  const state = {
    entities: {
      items: {
        initial: {
          status: "completed",
          downloadedCount: 3,
          liveCount: 2,
          validatedCount: 2,
        },
        catchup: {
          status: "completed",
          downloadedCount: 1,
          liveCount: 1,
          validatedCount: 1,
        },
      },
    },
  };
  const progress = [];
  const result = context._verifyFirstSyncPersistence(state, (update) =>
    progress.push(update),
  );
  assert.equal(result.processedCount, 2);
  assert.equal(result.successCount, 2);
  assert.equal(result.totalCount, 2);
  assert.equal(progress[progress.length - 1].checkedCount, 2);
  assert.throws(
    () =>
      context._verifyFirstSyncPersistence({
        entities: {
          items: {
            initial: { status: "pending" },
            catchup: {
              status: "completed",
              liveCount: 1,
              validatedCount: 0,
            },
          },
        },
      }),
    /incomplete local persistence/,
  );
});

test("first-sync status explains the active phase and saved progress", () => {
  const track = {
    setAttribute(name, value) {
      this[name] = value;
    },
    removeAttribute(name) {
      delete this[name];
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
  elements["sync-progress"].removeAttribute = () => {};
  const context = createContext(
    [
      extractFunction(appSource, "_firstSyncProgress"),
      extractFunction(appSource, "_updateFirstSyncStatus"),
    ],
    {
      FIRST_SYNC_STORES: ["sales"],
      currentUser: "onchari",
      _firstSyncCompleted: false,
      _syncProgressClearTimer: null,
      clearTimeout: () => {},
      getFirebaseEnv: () => "staging",
      FIREBASE_ENVIRONMENTS: { staging: { label: "Staging" } },
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "preflight",
    preflightProgress: { checkedCount: 2, totalCount: 10 },
  });
  assert.equal(
    elements["sync-progress-count"].textContent,
    "2 of 10 Firestore checks",
  );
  assert.equal(elements["sync-progress-percent"].textContent, "20%");

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "persistence",
    persistenceProgress: { checkedCount: 1, totalCount: 20 },
  });
  assert.equal(
    elements["sync-progress-count"].textContent,
    "1 of 20 checkpoints verified",
  );
  assert.equal(elements["sync-progress-percent"].textContent, "5%");

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "catchup",
    catchupIncrementalOnly: true,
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
    /250 changed records downloaded/,
  );
  assert.equal(elements["sync-progress-percent"].textContent, "...");
  assert.equal(elements["sync-progress"].dataset.indeterminate, "true");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Current collection: sales · 250 changed records downloaded/,
  );
  assert.match(elements["sync-bar-text"].textContent, /sales/);

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "catchup",
    catchupIncrementalOnly: true,
    currentEntity: "sales",
    entities: {
      sales: {
        initial: { totalCount: 500, downloadedCount: 500 },
        catchup: { totalCount: 500, downloadedCount: 250 },
      },
    },
  });

  assert.equal(elements["sync-progress-percent"].textContent, "...");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Current collection: sales · 250 changed records downloaded/,
  );

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "catchup",
    catchupIncrementalOnly: true,
    currentEntity: "sales",
    entities: {
      sales: {
        initial: { totalCount: 500, downloadedCount: 500 },
        catchup: { totalCount: null, downloadedCount: 3 },
      },
    },
  });
  assert.equal(elements["sync-progress-count"].textContent, "3 changed records downloaded since First Sync started");
  assert.equal(elements["sync-progress-percent"].textContent, "...");
  assert.equal(elements["sync-progress"].dataset.indeterminate, "true");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Catch-up is timestamp-cursor based|changed records/,
  );

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "validation",
    currentEntity: "validation",
    validationProgress: {
      status: "in_progress",
      currentStore: "shoe_sizes",
      checkedCount: 2,
      totalCount: 4,
    },
    entities: {
      sales: {
        initial: { totalCount: 500, downloadedCount: 500 },
        catchup: { totalCount: 500, downloadedCount: 500 },
      },
    },
  });
  assert.equal(elements["sync-progress-count"].textContent, "2 of 4 local records verified");
  assert.equal(elements["sync-progress-percent"].textContent, "50%");
  assert.match(elements["sync-progress-activity"].textContent, /shoe sizes: 2 of 4 records/);

  context._updateFirstSyncStatus({
    status: "in_progress",
    phase: "validation",
    currentEntity: "validation",
    validationProgress: { status: "counting", currentStore: "items" },
    entities: {},
  });
  assert.equal(elements["sync-progress-percent"].textContent, "...");
  assert.equal(elements["sync-progress"].dataset.indeterminate, "true");

  context._updateFirstSyncStatus({
    status: "interrupted",
    error: "Connection lost.",
  });
  assert.match(elements["sync-progress-label"].textContent, /paused/);
  assert.match(elements["sync-progress-activity"].textContent, /last saved checkpoint/);
});

test("first-sync validation reports progress over the records it checks", async () => {
  const progress = [];
  const stores = {
    items: [{ code: "SKU-1" }, { code: "SKU-2" }],
    shoe_sizes: [{ itemCode: "SKU-1" }],
    customers: [{ id: "customer-1" }],
    customer_txns: [{ customerId: "customer-1" }],
    stock_moves: [],
  };
  const context = createContext(
    [extractFunction(appSource, "_validateFirstSync")],
    {
      FIRST_SYNC_STORES: [],
      dbAll: async (store) => stores[store],
      window: { StockReconciliation },
    },
  );

  const errors = await context._validateFirstSync({}, (update) =>
    progress.push(update),
  );

  assert.equal(errors.length, 0);
  assert.equal(progress[0].status, "counting");
  assert.equal(progress[0].totalCount, null);
  const measuredProgress = progress.find(
    (update) => update.status === "in_progress",
  );
  assert.equal(measuredProgress.totalCount, 5);
  assert.equal(progress[progress.length - 1].status, "completed");
  assert.equal(progress[progress.length - 1].checkedCount, 5);
  assert.equal(progress[progress.length - 1].totalCount, 5);
});

test("first-sync validation accepts footwear itemId links and reports ledger variance", async () => {
  const stores = {
    items: [{ id: "item-1", code: "SHOE-1", isShoe: true }],
    shoe_sizes: [
      { id: "size-42", itemId: "item-1", size: "42", qty: 6 },
    ],
    customers: [{ id: "customer-1" }],
    customer_txns: [{ customerId: "customer-1" }],
    stock_moves: [
      { itemId: "item-1", sizeId: "size-42", delta: 5 },
    ],
  };
  const context = createContext(
    [extractFunction(appSource, "_validateFirstSync")],
    {
      FIRST_SYNC_STORES: [],
      dbAll: async (store) => stores[store],
      window: { StockReconciliation },
    },
  );
  const state = {};

  const errors = await context._validateFirstSync(state);

  assert.deepEqual(JSON.parse(JSON.stringify(errors)), []);
  assert.equal(state.validationReport.orphanShoeSizes, 0);
  assert.equal(state.validationReport.orphanCustomerTransactions, 0);
  assert.equal(state.validationReport.stockLedger.driftCount, 1);
  assert.equal(
    state.validationReport.stockLedger.findings[0].delta,
    -1,
  );
});

test("dashboard summary cards use the Dreams POS card layout and retain actions", () => {
  const cardMarkup = vm.runInNewContext(
    extractFunction(appSource, "_dashSumCard") +
      '; _dashSumCard("", "5", "Items sold for this period", null, null, "itemsSold")',
  );

  assert.match(cardMarkup, /class="dash-widget"/);
  assert.match(cardMarkup, /class="dash-widgetcontent"/);
  assert.match(cardMarkup, /role="button"/);
  assert.match(cardMarkup, /goDashNav\('itemsSold'\)/);
});

test("staging deployment uses an isolated app bundle under the staging path", () => {
  assert.match(stagingHtml, /<base href="\.\/"/);
  assert.match(stagingHtml, /id="sync-progress-activity"/);
  assert.doesNotMatch(stagingHtml, /getCountFromServer/);
  assert.doesNotMatch(indexHtml, /getCountFromServer/);
  assert.doesNotMatch(appSource, /getCountFromServer/);
  assert.match(indexHtml, /id="sync-progress-activity"/);
  assert.doesNotMatch(indexHtml, /id="gsc-input"/);
  assert.doesNotMatch(indexHtml, /id="gsc-wrap"/);
  assert.doesNotMatch(stagingHtml, /id="gsc-input"/);
  assert.doesNotMatch(stagingHtml, /id="gsc-wrap"/);
  assert.doesNotMatch(inventoryHtml, /Back to App/);
  assert.doesNotMatch(salesHtml, /Back to App/);
  assert.match(indexHtml, /id="tab-dash"[\s\S]*?aria-label="Home"/);
  assert.match(stagingHtml, /id="tab-dash"[\s\S]*?aria-label="Home"/);
  assert.match(indexHtml, /<button[\s\S]*?id="sync-dot"[\s\S]*?aria-controls="sync-bar"/);
  assert.match(stagingHtml, /<button[\s\S]*?id="sync-dot"[\s\S]*?aria-controls="sync-bar"/);
  assert.match(indexHtml, /id="user-pill"[\s\S]*?aria-label="Open profile menu"/);
  assert.match(stagingHtml, /id="user-pill"[\s\S]*?aria-label="Open profile menu"/);
  assert.match(indexHtml, /Smart Stock • Better Business/);
  assert.match(stagingHtml, /Smart Stock • Better Business/);
  assert.match(indexHtml, /class="page-header dreams-dashboard-header"[\s\S]*?<h4>Dashboard<\/h4>/);
  assert.match(stagingHtml, /class="page-header dreams-dashboard-header"[\s\S]*?<h4>Dashboard<\/h4>/);
  assert.match(indexHtml, /class="card dash-summary dreams-dashboard-summary"/);
  assert.match(stagingHtml, /class="card dash-summary dreams-dashboard-summary"/);
  assert.doesNotMatch(indexHtml, /dash-page-heading-meta|dash-profile-dot/);
  assert.doesNotMatch(stagingHtml, /dash-page-heading-meta|dash-profile-dot/);
  assert.doesNotMatch(indexHtml, /dash-page-eyebrow/);
  assert.doesNotMatch(stagingHtml, /dash-page-eyebrow/);
  assert.match(
    appCssSource,
    /\.dash-page-title\s*\{[^}]*position:\s*static;[^}]*clip-path:\s*none;/,
  );
  assert.match(
    appCssSource,
    /\.dash-period-bar\s*\{[^}]*flex-wrap:\s*wrap;[^}]*overflow:\s*visible;/,
  );
  assert.match(
    appCssSource,
    /@media \(min-width: 761px\) and \(max-width: 1199px\)[\s\S]*?#page-dash \.dash-summary-cards\s*\{\s*grid-template-columns: repeat\(2,/,
  );
  assert.match(
    appCssSource,
    /@media \(max-width: 359px\)[\s\S]*?#page-dash \.dash-summary-cards\s*\{\s*grid-template-columns: minmax\(0, 1fr\)/,
  );
  assert.match(appSource, /"Sale lines"/);
  assert.match(appSource, /" per line"/);
  assert.match(appCssSource, /@media \(max-width: 760px\)[\s\S]*?#tab-dash \.nav-label\s*\{\s*display:\s*none;/);
  assert.match(indexHtml, /id="user-pill"[\s\S]*?id="header-settings-btn"[\s\S]*?aria-label="Settings"/);
  assert.match(stagingHtml, /id="user-pill"[\s\S]*?id="header-settings-btn"[\s\S]*?aria-label="Settings"/);
  assert.match(appSource, /headerSettingsButton\.style\.display = user\.tabs\.includes\("settings"\)/);
  assert.doesNotMatch(indexHtml, /id="ai-fab"/);
  assert.doesNotMatch(stagingHtml, /id="ai-fab"/);
  assert.match(appCssSource, /\.nav-btn:not\(\.active\)[\s\S]*?background:\s*var\(--surface\)/);
  assert.match(appCssSource, /\.nav-btn\.active\s*\{[^}]*background:\s*var\(--accent-light\)/);
  assert.doesNotMatch(appCssSource, /\.item-card:nth-child\(even\)|\.type-group-child-row:nth-child\(even\)|\.shoe-size-row:nth-child\((?:even|odd)\)|\.day-txn-row:nth-child\(even\)/);
  assert.doesNotMatch(inventoryCss, /\.inventory-stock-table tbody tr:nth-child\(even\)/);
  assert.match(inventoryCss, /@media \(max-width: 1199px\)[\s\S]*?\.inventory-stock-table-wrap\s*\{[^}]*overflow-x:\s*hidden;/);
  assert.match(inventoryCss, /@media \(max-width: 640px\)[\s\S]*?\.inventory-stock-table th:nth-child\(5\)/);
  assert.match(salesCss, /@media \(max-width: 480px\)[\s\S]*?\.sales-flow-actions\s*\{[^}]*position:\s*sticky;/);
  assert.match(salesCss, /@media \(max-width: 480px\)[\s\S]*?#hist-records-list \.hist-table-wrap[\s\S]*?overflow-x:\s*hidden/);
  assert.match(inventorySource, /<h2>No items to display<\/h2>/);
  assert.match(
    inventorySource,
    /Add items manually or use the Import option to load your stock\./,
  );
  assert.match(inventoryHtml, /class="inventory-filter-toggle"/);
  assert.match(inventoryHtml, /onclick="toggleInventoryFilters\(\)"/);
  assert.match(inventoryHtml, /class="[^"]*inventory-scan-action[^"]*"/);
  assert.match(inventoryHtml, /onclick="openInventoryScan\(\)"/);
  assert.match(inventoryHtml, /id="inventory-scan-dialog"/);
  assert.match(inventorySource, /function openInventoryScan\(\)/);
  assert.match(inventorySource, /BarcodeDetector/);
  assert.match(inventorySource, /function submitInventoryScanCode\(event\)/);
  assert.doesNotMatch(inventorySource, /choose a category/);
  assert.match(stocklistHtml, /placeholder="Search items…"/);
  assert.match(stocklistHtml, /aria-label="Search items by name, code, type or size"/);
  assert.match(indexHtml, /Search items by name, code or category\.\.\./);
  assert.match(stagingHtml, /Search items by name, code or category\.\.\./);
  assert.match(inventoryCss, /inventory-stock-actions \.inventory-photo-import-btn\s*\{[^}]*font-size:\s*11px/);
  assert.match(inventoryCss, /@media \(max-width: 560px\)[\s\S]*?inventory-search-row \.search-wrap\s*\{\s*width:\s*calc\(100% - 24px\)/);
  assert.match(inventoryCss, /@media \(max-width: 420px\)[\s\S]*?inventory-empty-actions\s*\{\s*flex-wrap:\s*nowrap;/);
  assert.match(inventoryCss, /\.inventory-stock-table\s*\{[^}]*font-size:\s*14px/);
  assert.match(salesCss, /#hist-records-list \.hist-table td[\s\S]*?font-size: 14px/);
  assert.match(stagingHtml, /"app\.js"/);
  assert.match(stagingHtml, /"stock-reconciliation\.js"/);
  assert.match(stagingHtml, /path \+ "\?v=__STAGING_BUILD_ID__/);
  assert.match(stagingHtml, /app\.css\?v=__STAGING_BUILD_ID__/);
  assert.match(
    stagingPublishWorkflow,
    /cp source\/app\.js site\/staging\/app\.js/,
  );
  assert.match(
    stagingPublishWorkflow,
    /cp source\/stock-reconciliation\.js site\/staging\/stock-reconciliation\.js/,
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
    /git add staging\/ 404\.html/,
  );
});

test("inventory filters stay collapsed until opened and retain the selection", () => {
  const chips = {
    hidden: true,
    id: "",
    children: [],
    _html: "",
    set innerHTML(value) {
      this._html = value;
      this.children = [];
    },
    get innerHTML() {
      return this._html;
    },
    appendChild(child) {
      this.children.push(child);
    },
  };
  const filterToggle = {
    attributes: {},
    classes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    classList: {
      toggle(name, active) {
        filterToggle.classes[name] = active;
      },
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "renderTypeChips"),
      extractFunction(appSource, "toggleInventoryFilters"),
    ],
    {
      activeTypeFilter: "Footwear",
      _inventoryFiltersOpen: false,
      types: [{ name: "Footwear", active: true }],
      document: {
        querySelectorAll: (selector) => {
          assert.equal(selector, "#page-list [data-stocklist-chips]");
          return [chips];
        },
        querySelector: () => filterToggle,
        createElement: () => ({
          classList: {
            toggle() {},
          },
          addEventListener() {},
        }),
      },
    },
  );

  context.renderTypeChips();

  assert.equal(context.activeTypeFilter, "Footwear");
  assert.equal(chips.hidden, true);
  assert.equal(chips.children.length, 2);
  assert.equal(filterToggle.attributes["aria-expanded"], "false");

  context.toggleInventoryFilters();

  assert.equal(chips.hidden, false);
  assert.equal(context.activeTypeFilter, "Footwear");
  assert.equal(filterToggle.attributes["aria-expanded"], "true");
});

test("inventory scanner submits typed barcode input through inventory search", () => {
  const search = {
    value: "",
    focused: false,
    focus() {
      this.focused = true;
    },
  };
  const codeInput = {
    value: "  SKU-42  ",
    focused: false,
    focus() {
      this.focused = true;
    },
  };
  const submitted = [];
  const context = vm.createContext({
    document: {
      getElementById: (id) =>
        id === "inventory-scan-code" ? codeInput : null,
      querySelector: (selector) => {
        assert.equal(selector, "#page-list [data-stocklist-search]");
        return search;
      },
    },
    onInventorySearch: (code, input) => submitted.push({ code, input }),
    closeInventoryScan: () => submitted.push({ closed: true }),
  });
  vm.runInContext(
    [
      extractFunction(inventorySource, "submitInventoryScanCode"),
      extractFunction(inventorySource, "applyInventoryScannedCode"),
    ].join("\n"),
    context,
  );
  let prevented = false;

  context.submitInventoryScanCode({
    preventDefault() {
      prevented = true;
    },
  });

  assert.equal(prevented, true);
  assert.equal(search.value, "SKU-42");
  assert.equal(search.focused, true);
  assert.equal(submitted[0].code, "SKU-42");
  assert.equal(submitted[0].input, search);
  assert.equal(submitted[1].closed, true);

  codeInput.value = "";
  context.submitInventoryScanCode({ preventDefault() {} });
  assert.equal(codeInput.focused, true);
  assert.equal(submitted.length, 2);
});

test("inventory scanner gives a clear code-entry fallback without BarcodeDetector", async () => {
  const status = { textContent: "" };
  const video = {};
  const context = vm.createContext({
    window: {},
    navigator: {},
    document: {
      getElementById: (id) =>
        id === "inventory-scan-status"
          ? status
          : id === "inventory-scan-video"
            ? video
            : null,
    },
  });
  vm.runInContext(
    extractFunction(inventorySource, "startInventoryBarcodeScan"),
    context,
  );

  await context.startInventoryBarcodeScan();

  assert.match(status.textContent, /not supported/i);
  assert.match(status.textContent, /enter the item code/i);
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

test("mobile More navigation only exposes role-allowed destinations", () => {
  for (const html of [indexHtml, stagingHtml]) {
    assert.match(html, /id="nav-more-button"[\s\S]*?aria-controls="nav-more-menu"/);
    assert.match(html, /id="nav-more-customers"/);
    assert.match(html, /id="nav-more-settings"/);
  }

  const elements = {
    "nav-more-button": {
      hidden: true,
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
    },
    "nav-more-menu": { hidden: false },
    "nav-more-customers": { hidden: true },
    "nav-more-settings": { hidden: true },
  };
  const nav = {
    style: {
      values: {},
      setProperty(name, value) {
        this.values[name] = value;
      },
    },
  };
  const context = createContext(
    [
      extractFunction(appSource, "navAccessKey"),
      extractFunction(appSource, "userCanAccessNav"),
      extractFunction(appSource, "updateMobileMoreMenu"),
    ],
    {
      document: {
        getElementById: (id) => elements[id] || null,
        querySelector: () => nav,
      },
    },
  );

  context.updateMobileMoreMenu({
    tabs: ["dash", "inventory", "sell", "operations", "customers"],
  });
  assert.equal(elements["nav-more-button"].hidden, false);
  assert.equal(elements["nav-more-customers"].hidden, false);
  assert.equal(elements["nav-more-settings"].hidden, true);
  assert.equal(nav.style.values["--mobile-nav-columns"], "5");

  context.updateMobileMoreMenu({ tabs: ["inventory", "sell"] });
  assert.equal(elements["nav-more-button"].hidden, true);
  assert.equal(elements["nav-more-customers"].hidden, true);
  assert.equal(elements["nav-more-settings"].hidden, true);
  assert.equal(elements["nav-more-menu"].hidden, true);
  assert.equal(elements["nav-more-button"].attributes["aria-expanded"], "false");
  assert.equal(nav.style.values["--mobile-nav-columns"], "2");
});

test("More navigation disclosure opens accessibly and returns focus on Escape", () => {
  let itemFocusCount = 0;
  let buttonFocusCount = 0;
  const button = {
    hidden: false,
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    focus() {
      buttonFocusCount += 1;
    },
  };
  const firstItem = { focus: () => (itemFocusCount += 1) };
  const menu = {
    hidden: true,
    querySelector: () => firstItem,
  };
  const context = createContext(
    [extractFunction(appSource, "toggleMoreNavMenu")],
    {
      document: {
        getElementById: (id) =>
          id === "nav-more-button" ? button : id === "nav-more-menu" ? menu : null,
      },
    },
  );

  context.toggleMoreNavMenu();
  assert.equal(menu.hidden, false);
  assert.equal(button.attributes["aria-expanded"], "true");
  assert.equal(itemFocusCount, 1);

  context.toggleMoreNavMenu(false, true);
  assert.equal(menu.hidden, true);
  assert.equal(button.attributes["aria-expanded"], "false");
  assert.equal(buttonFocusCount, 1);
});
