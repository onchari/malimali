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
    [extractFunction(appSource, "pullFromFirebase")],
    {
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "development",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (callback) => callback(),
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
          getDocs: async () => {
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
      extractFunction(appSource, "_createRemoteLocalCache"),
      extractFunction(appSource, "pullFromFirebase"),
    ],
    {
      _firstSyncCompleted: true,
      getFirebaseEnv: () => "staging",
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      _withSyncLock: (callback) => callback(),
      _activeSyncSession: session,
      _saveSyncSession: async () => true,
      _syncMetaGet: async () => null,
      _syncMetaPut: async () => true,
      _recordSyncEvent: async () => true,
      _classifySyncError: (error) => ({
        code: error.code,
        category: "unknown",
        message: error.message,
      }),
      _syncState: {},
      _lastSyncError: null,
      _pushFailCount: 0,
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) => {
        reads[store] = (reads[store] || 0) + 1;
        return store === "sales" ? localRows : queueRows;
      },
      window: {
        _fbImports: {
          getDocs: async (collection) => ({
            size: collection === "sales" ? 2 : 0,
            docs:
              collection === "sales" ? [deletedSale, liveSale] : [],
          }),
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
  assert.ok(
    progress.some(
      ([mode, done, total]) =>
        mode === "pull" && done === 2 && total === 2,
    ),
  );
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
  assert.equal(context._syncRetryDelay(1, () => 0), 1000);
  assert.equal(context._syncRetryDelay(8, () => 0.5), 120000);
  assert.equal(context._syncRetryDelay(8, () => 1), 120000);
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
      _activeSyncSession: { id: "session-9" },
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
      message:
        "Authorization: Bearer abc123 token=secret-value password=12345",
    }),
    true,
  );
  const record = JSON.parse(JSON.stringify(savedEvent));
  assert.equal(record.sessionId, "session-9");
  assert.equal(record.deviceId, "device-1");
  assert.equal(record.environment, "staging");
  assert.doesNotMatch(record.message, /abc123|secret-value|12345/);
  assert.equal(Object.prototype.hasOwnProperty.call(record, "payload"), false);
});

test("sync management reports actual local state and escapes stored errors", async () => {
  const elements = Object.fromEntries(
    [
      "sync-manager-overview",
      "sync-manager-first-sync",
      "sync-manager-queue",
      "sync-manager-collections",
      "sync-manager-failures",
      "sync-manager-history",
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
      status: "completed",
      startedAt: 100,
      endedAt: 200,
      durationMs: 100,
      uploadedRecords: 3,
      downloadedRecords: 4,
      failedRecords: 0,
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
  assert.match(elements["sync-manager-first-sync"].innerHTML, /4 of 10/);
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
  assert.match(elements["sync-manager-events"].innerHTML, /permission-denied/);
  assert.match(
    elements["sync-manager-events"].innerHTML,
    /&lt;script&gt;alert\(1\)&lt;\/script&gt;/,
  );
  assert.doesNotMatch(elements["sync-manager-events"].innerHTML, /<script>/);
  assert.match(elements["sync-manager-device"].innerHTML, /device-local/);
  assert.match(elements["sync-manager-device"].innerHTML, /1970/);
});

test("sync management page is present in production and isolated staging shells", () => {
  for (const html of [indexHtml, stagingHtml]) {
    assert.match(html, /id="page-sync-management"/);
    assert.match(html, /id="sync-manager-collections"/);
    assert.match(html, /showPage\('sync-management'\)/);
    assert.match(html, /refreshSyncManagementPage\(\)/);
  }
  assert.match(appSource, /if \(id === "sync-management"\) return "settings"/);
});

test("sync status directs retained failures to management instead of retrying upload", async () => {
  const ids = [
    "sync-dot",
    "sync-badge-label",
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
      document: { getElementById: (id) => elements[id] || null },
    },
  );

  await context.updateSyncDot();

  assert.equal(elements["sync-bar-dot"].dataset.state, "error");
  assert.match(elements["sync-bar-text"].textContent, /retained for review/);
  assert.match(elements["sync-bar-text"].textContent, /Sync Management/);
  assert.equal(elements["ssb-btn-push"].style.display, "none");
  assert.equal(elements["ssb-btn-sync"].style.display, "flex");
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

  assert.equal(localReadCount, 2);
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
    /250 of 500 catch-up records/,
  );
  assert.equal(elements["sync-progress-percent"].textContent, "50%");
  assert.equal(track["aria-valuenow"], "50");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Catch-up work across collections: 250 of 500 records \(50%\)/,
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

  assert.equal(elements["sync-progress-percent"].textContent, "50%");
  assert.match(
    elements["sync-progress-activity"].textContent,
    /Catch-up work across collections: 250 of 500 records \(50%\)/,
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
  };
  const context = createContext(
    [extractFunction(appSource, "_validateFirstSync")],
    {
      FIRST_SYNC_STORES: [],
      dbAll: async (store) => stores[store],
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

test("staging deployment uses an isolated app bundle under the staging path", () => {
  assert.match(stagingHtml, /<base href="\.\/"/);
  assert.match(stagingHtml, /id="sync-progress-activity"/);
  assert.match(stagingHtml, /getCountFromServer/);
  assert.match(indexHtml, /getCountFromServer/);
  assert.match(indexHtml, /id="sync-progress-activity"/);
  assert.match(stagingHtml, /"app\.js\?v=__STAGING_BUILD_ID__/);
  assert.match(stagingHtml, /app\.css\?v=__STAGING_BUILD_ID__/);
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
