const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appSource = fs.readFileSync(
  path.resolve(__dirname, "..", "app.js"),
  "utf8",
);
const engineSource = fs.readFileSync(
  path.resolve(__dirname, "..", "Sync_Core_plugin", "src", "sync-engine.js"),
  "utf8",
);
const stagingAppSource = fs.readFileSync(
  path.resolve(__dirname, "..", "staging", "app.js"),
  "utf8",
);
const stagingEngineSource = fs.readFileSync(
  path.resolve(
    __dirname,
    "..",
    "staging",
    "Sync_Core_plugin",
    "src",
    "sync-engine.js",
  ),
  "utf8",
);

function extractFunction(source, name) {
  const match = new RegExp(`function\\s+${name}\\s*\\(`).exec(source);
  assert.ok(match, `Expected function ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", match.index));
  assert.notEqual(openingBrace, -1);
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}" && --depth === 0) {
      return source.slice(match.index, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function extractArrayDeclaration(source, name) {
  const match = new RegExp(
    `const\\s+${name}\\s*=\\s*(?:Object\\.freeze\\()?\\s*(\\[[\\s\\S]*?\\])\\s*\\)?;`,
  ).exec(source);
  assert.ok(match, `Expected array declaration ${name} to exist`);
  return vm.runInNewContext(match[1]);
}

function element() {
  return {
    hidden: false,
    dataset: {},
    style: {},
    attributes: {},
    textContent: "",
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
  };
}

function createGlobalStatusContext(state) {
  const ids = [
    "sync-status-bar",
    "sync-status-network",
    "sync-status-title",
    "sync-status-detail",
    "sync-status-icon",
    "sync-status-progress",
    "sync-status-operation",
    "sync-status-percent",
    "sync-status-progress-track",
    "sync-status-progress-fill",
    "sync-status-pending",
    "sync-status-last",
  ];
  const nodes = Object.fromEntries(ids.map((id) => [id, element()]));
  const context = vm.createContext({
    _globalSyncBarState: state,
    _relativeSyncTime: () => "just now",
    document: { getElementById: (id) => nodes[id] || null },
  });
  vm.runInContext(
    extractFunction(appSource, "_renderGlobalSyncStatus"),
    context,
  );
  return { context, nodes };
}

test("sync core loads before the host app and stays in sync across environments", () => {
  assert.equal(engineSource, stagingEngineSource);

  for (const environment of ["", "staging"]) {
    const root = path.resolve(__dirname, "..", environment);
    const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
    const serviceWorkerSource = fs.readFileSync(
      path.join(root, "sw.js"),
      "utf8",
    );
    const engineLoad = indexSource.indexOf(
      '"Sync_Core_plugin/src/sync-engine.js"',
    );
    const appLoad = indexSource.indexOf('"app.js"', engineLoad);

    assert.ok(engineLoad >= 0, `${environment || "production"} loads sync core`);
    assert.ok(
      appLoad > engineLoad,
      `${environment || "production"} loads sync core before app.js`,
    );
    assert.match(
      serviceWorkerSource,
      /"\.\/Sync_Core_plugin\/src\/sync-engine\.js\?v=20261217\.01"/,
      `${environment || "production"} precaches the versioned engine`,
    );
  }
});

test("global progress stays visible across phases and matches the reported percent", () => {
  const { context, nodes } = createGlobalStatusContext({
    network: "online",
    connection: "connected",
    operation: "uploading",
    progress: { percent: 42, processed: 21, total: 50, stage: "Upload" },
    counts: { pendingUploads: 29, pendingDownloads: 0, failed: 0 },
    lastSuccessfulSync: 0,
  });

  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(nodes["sync-status-progress-fill"].style.width, "42%");
  assert.equal(nodes["sync-status-percent"].textContent, "42%");
  assert.equal(
    nodes["sync-status-progress-track"].attributes["aria-valuenow"],
    "42",
  );

  context._globalSyncBarState.operation = "completed";
  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);

  context._globalSyncBarState.operation = "downloading";
  context._globalSyncBarState.progress = {
    percent: 0,
    processed: 0,
    total: 15,
    stage: "Download",
  };
  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(nodes["sync-status-progress-fill"].style.width, "0%");
  assert.equal(nodes["sync-status-percent"].textContent, "0%");
});

test("preparing progress uses an indeterminate bar until totals are known", () => {
  const { context, nodes } = createGlobalStatusContext({
    network: "online",
    connection: "connected",
    operation: "preparing",
    progress: { processed: 0, total: 0, stage: "Preparing" },
    counts: { pendingUploads: 0, pendingDownloads: 0, failed: 0 },
    lastSuccessfulSync: 0,
  });

  context._renderGlobalSyncStatus();
  assert.equal(nodes["sync-status-progress-track"].hidden, false);
  assert.equal(
    nodes["sync-status-progress-track"].dataset.indeterminate,
    "true",
  );
});

test("starting a new phase cancels the delayed progress clear", () => {
  const track = element();
  const progress = element();
  progress.querySelector = () => track;
  const nodes = {
    "sync-progress": progress,
    "sync-progress-fill": element(),
    "sync-progress-label": element(),
    "sync-progress-count": element(),
    "sync-progress-percent": element(),
  };
  let clearedTimer = null;
  const context = vm.createContext({
    _syncProgressClearTimer: 17,
    _syncState: { phase: "push" },
    _broadcastSyncStatus() {},
    _publishSyncPluginState() {},
    clearTimeout(timer) {
      clearedTimer = timer;
    },
    document: { getElementById: (id) => nodes[id] || null },
  });
  vm.runInContext(extractFunction(engineSource, "_setSyncProgress"), context);

  context._setSyncProgress("pull", 1, 4);

  assert.equal(clearedTimer, 17);
  assert.equal(context._syncProgressClearTimer, null);
  assert.equal(nodes["sync-progress-fill"].style.width, "25%");
});

test("pull resume checkpoints and collection cursors are implemented in every environment", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    assert.match(source, /function _syncResumeKey/, name);
    assert.match(source, /function _syncPullCheckpointKey/, name);
    assert.match(source, /checkpointPrefix/, name);
    assert.match(source, /collectionCursor|cursorKey.*value|maxCursor/, name);
  }
});

test("remote stock moves recompute each affected item and size without queuing writes", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const calls = [];
    let writeContext;
    const context = vm.createContext({
      _syncWriteContext: 0,
      db: {
        objectStoreNames: {
          contains: (store) =>
            store === "items" || store === "shoe_sizes" || store === "sync_meta",
        },
      },
      dbAll: async (store) =>
        store === "items"
          ? [
              { id: 10, fbId: "item-10" },
              { id: "20", fbId: "item-20" },
            ]
          : store === "shoe_sizes"
            ? [{ id: 42, fbId: "size-42" }]
            : [],
      dbGet: async () => undefined,
      _syncMetaGet: async () => undefined,
      recomputeDerivedQtyForItem: async (itemId, sizeId) => {
        writeContext = context._syncWriteContext;
        calls.push([itemId, sizeId]);
      },
    });
    vm.runInContext(
      [
        extractFunction(source, "_remoteIdMapKey"),
        "async " + extractFunction(source, "_resolveRemoteLocalRecord"),
        "async " + extractFunction(source, "_recomputeRemoteStockMoveQty"),
      ].join("\n"),
      context,
    );

    await context._recomputeRemoteStockMoveQty([
      { itemId: "2", itemFbId: "item-10", sizeId: null },
      { itemId: "10", itemFbId: "item-10", sizeId: null },
      {
        itemId: "2",
        itemFbId: "item-10",
        sizeId: "9",
        sizeFbId: "size-42",
      },
      { itemId: "10", itemFbId: "item-10", sizeId: 42, sizeFbId: "size-42" },
      { itemId: "3", itemFbId: "item-20", sizeId: "" },
      { itemId: "missing", sizeId: null },
      {},
    ]);

    assert.deepEqual(
      calls,
      [
        [10, null],
        [10, "42"],
        ["20", null],
      ],
      name,
    );
    assert.equal(writeContext, 1, name);
    assert.equal(context._syncWriteContext, 0, name);

    const initFirebase = extractFunction(source, "initFirebase");
    const pull = extractFunction(source, "pullFromFirebase");
    assert.match(
      initFirebase,
      /\["stock_moves", "stock_moves", "stock_moves"\]/,
      name,
    );
    assert.match(
      initFirebase,
      /_recomputeRemoteStockMoveQty\(stockMovesToRecompute\)/,
      name,
    );
    assert.match(
      pull,
      /_recomputeRemoteStockMoveQty\(stockMovesToRecompute\)/,
      name,
    );
    assert.match(initFirebase, /_fbUnsubStockMoves/, name);
  }
});

test("sync foreign keys use stable identities across different local IDs", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const items = [{ id: 80, fbId: "itm-shoe", code: "SHOE", sizeSet: "40" }];
    const shoeSizes = [
      { id: 44, fbId: "sz-shoe-40", itemId: 80, itemCode: "SHOE", size: 40 },
    ];
    const metadata = new Map();
    const context = vm.createContext({
      db: {
        objectStoreNames: {
          contains: (store) =>
            store === "items" || store === "shoe_sizes" || store === "sync_meta",
        },
      },
      dbAll: async (store) =>
        store === "items" ? items : store === "shoe_sizes" ? shoeSizes : [],
      dbGet: async (store, id) =>
        (store === "items" ? items : shoeSizes).find(
          (record) => String(record.id) === String(id),
        ),
      _syncMetaGet: async (key) => metadata.get(key),
      _syncMetaPut: async (value) => metadata.set(value.key, value),
      stableItemFbId: (item) => item.fbId || "itm-" + item.code,
      stableShoeSizeFbId: (size) => size.fbId || "sz-" + size.codeSize,
      _syncWriteContext: 0,
      console: { warn() {} },
    });
    vm.runInContext(
      [
        extractFunction(source, "_remoteIdMapKey"),
        "async " + extractFunction(source, "_rememberRemoteIdMapping"),
        "async " + extractFunction(source, "_resolveRemoteLocalRecord"),
        "async " + extractFunction(source, "_findLegacyRemoteItem"),
        "async " + extractFunction(source, "_normalizeRemoteForeignKeys"),
        "async " + extractFunction(source, "_attachStableForeignIds"),
        "async " + extractFunction(source, "_applyRemoteRecord"),
      ].join("\n"),
      context,
    );

    await context._rememberRemoteIdMapping(
      "items",
      7,
      "device-a",
      items[0],
    );
    await context._rememberRemoteIdMapping(
      "shoe_sizes",
      4,
      "device-a",
      shoeSizes[0],
    );

    const oldSale = { itemId: 7, _syncClient: "device-a" };
    await context._normalizeRemoteForeignKeys("sales", oldSale);
    assert.equal(oldSale.itemId, 80, name);
    assert.equal(oldSale.itemFbId, "itm-shoe", name);

    const move = {
      itemId: 7,
      sizeId: 4,
      _syncClient: "device-a",
    };
    await context._normalizeRemoteForeignKeys("stock_moves", move);
    assert.equal(move.itemId, 80, name);
    assert.equal(move.sizeId, 44, name);

    await assert.rejects(
      context._normalizeRemoteForeignKeys("stock_moves", {
        itemId: 80,
        itemFbId: "itm-not-in-this-database",
        _syncClient: "device-b",
      }),
      /Cannot resolve stock-move item reference/,
      name,
    );

    const updatedMove = await context._attachStableForeignIds("stock_moves", {
      itemId: 80,
      sizeId: 44,
    });
    assert.equal(updatedMove.itemFbId, "itm-shoe", name);
    assert.equal(updatedMove.sizeFbId, "sz-shoe-40", name);
    assert.equal(updatedMove.itemCode, "SHOE", name);

    const applyRemote = extractFunction(source, "_applyRemoteRecord");
    const queueSync = extractFunction(source, "_queueSyncUnlocked");
    const processQueue = extractFunction(source, "processSyncQueue");
    const guardedWrite = extractFunction(source, "_writeSyncDocumentIfNewer");
    assert.match(
      queueSync,
      /await _attachStableForeignIds\(collection, record\)/,
      name,
    );
    assert.match(
      processQueue,
      /await _attachStableForeignIds\(q\.collection, queuedPayload\)/,
      name,
    );
    assert.match(
      processQueue,
      /_writeSyncDocumentIfNewer\(\s*ref,\s*payload,\s*runTransaction/,
      name,
    );
    assert.match(
      processQueue,
      /if\s*\(!writeResult\.uploaded\)\s*\{\s*await _applyRemoteRecord/,
      name,
    );
    assert.match(
      guardedWrite,
      /_compareSyncVersion\(payload, remoteRecord\)/,
      name,
    );
    assert.match(
      applyRemote,
      /await _normalizeRemoteForeignKeys\(store, remote\)/,
      name,
    );
    assert.match(
      applyRemote,
      /_observeHlc\(remoteHlc\)/,
      name,
    );
    assert.ok(
      applyRemote.indexOf("_observeHlc(remoteHlc)") <
        applyRemote.indexOf("_normalizeRemoteForeignKeys"),
      `${name} observes the remote clock before applying its record`,
    );
    assert.match(
      applyRemote,
      /wall:\s*Number\(remote\._syncVersion\)\s*\|\|\s*0/,
      name,
    );
    assert.match(
      applyRemote,
      /_rememberRemoteIdMapping\(\s*store,\s*sourceId/,
      name,
    );
  }
});

test("foreground writes preserve newer Firestore mutations", async () => {
  const context = vm.createContext({ fbDb: {} });
  vm.runInContext(
    [
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(engineSource, "_remoteTimestamp"),
      extractFunction(engineSource, "_compareSyncVersion"),
      extractFunction(engineSource, "_writeSyncDocumentIfNewer"),
    ].join("\n"),
    context,
  );
  const localRecord = {
    qty: 2,
    _syncClient: "device-a",
    _hlc: { wall: 10, counter: 1, clientId: "device-a" },
  };
  const remoteRecord = {
    qty: 3,
    _syncClient: "device-b",
    _hlc: { wall: 11, counter: 0, clientId: "device-b" },
  };
  const writes = [];
  const runTransaction = async (_database, callback) =>
    callback({
      get: async () => ({
        exists: () => true,
        data: () => remoteRecord,
      }),
      set: (reference, value) => writes.push({ reference, value }),
    });

  const result = await context._writeSyncDocumentIfNewer(
    "items/itm-1",
    localRecord,
    runTransaction,
  );

  assert.equal(result.uploaded, false);
  assert.deepEqual(
    JSON.parse(JSON.stringify(result.remoteRecord)),
    remoteRecord,
  );
  assert.deepEqual(writes, []);

  const newerResult = await context._writeSyncDocumentIfNewer(
    "items/itm-1",
    {
      ...localRecord,
      _hlc: { wall: 12, counter: 0, clientId: "device-a" },
    },
    runTransaction,
  );
  assert.equal(newerResult.uploaded, true);
  assert.equal(writes.length, 1);
});

test("observed HLC advances persisted local state before the next mutation", () => {
  const storage = new Map([
    [
      "mgs_hlc_state",
      JSON.stringify({
        wall: 1000,
        counter: 2,
        clientId: "device-local",
      }),
    ],
  ]);
  const context = vm.createContext({
    Date: { now: () => 1000 },
    _syncClient: () => "device-local",
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  vm.runInContext(
    [
      extractFunction(appSource, "_readHlcState"),
      extractFunction(appSource, "_writeHlcState"),
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(appSource, "_observeHlc"),
      extractFunction(appSource, "_nextHlc"),
    ].join("\n"),
    context,
  );

  context._observeHlc({
    wall: 9000,
    counter: 8,
    clientId: "device-remote",
  });
  const nextAfterFutureClock = context._nextHlc();
  assert.deepEqual(
    JSON.parse(JSON.stringify(nextAfterFutureClock)),
    { wall: 9000, counter: 9, clientId: "device-local" },
  );
  assert.ok(
    context._hlcCompare(nextAfterFutureClock, {
      wall: 9000,
      counter: 8,
      clientId: "device-remote",
    }) > 0,
  );

  context._observeHlc({
    wall: 9000,
    counter: 9,
    clientId: "zzzz-remote",
  });
  const nextAfterTie = context._nextHlc();
  assert.deepEqual(
    JSON.parse(JSON.stringify(nextAfterTie)),
    { wall: 9000, counter: 10, clientId: "device-local" },
  );

  context._observeHlc({
    wall: 8000,
    counter: 100,
    clientId: "older-remote",
  });
  const nextAfterOlderClock = context._nextHlc();
  assert.deepEqual(
    JSON.parse(JSON.stringify(nextAfterOlderClock)),
    { wall: 9000, counter: 11, clientId: "device-local" },
  );

  assert.throws(
    () => context._observeHlc({ wall: -1, counter: 0, clientId: "bad" }),
    /Cannot observe an invalid remote sync clock/,
  );

  const failedStorage = vm.createContext({
    _syncClient: () => "device-local",
    localStorage: {
      getItem: () => null,
      setItem: () => {
        throw new Error("storage unavailable");
      },
    },
  });
  vm.runInContext(
    [
      extractFunction(appSource, "_readHlcState"),
      extractFunction(appSource, "_writeHlcState"),
      extractFunction(appSource, "_hlcCompare"),
      extractFunction(appSource, "_observeHlc"),
    ].join("\n"),
    failedStorage,
  );
  assert.throws(
    () =>
      failedStorage._observeHlc({
        wall: 9000,
        counter: 1,
        clientId: "device-remote",
      }),
    /Unable to persist the observed remote sync clock/,
  );
});

test("interrupted sync reconciliation, realtime locking, and atomic acknowledgement are present", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    assert.match(source, /async function _reconcileInterruptedSync/, name);
    assert.match(source, /resetProcessing/, name);
    assert.match(source, /await _withSyncLock\(async \(\) =>/, name);
  }
  assert.match(appSource, /await _reconcileInterruptedSync\(\)/, "production");
  assert.match(stagingAppSource, /await _reconcileInterruptedSync\(\)/, "staging");

  const swSource = fs.readFileSync(
    path.resolve(__dirname, "..", "sw.js"),
    "utf8",
  );
  assert.match(swSource, /function renewBackgroundSyncLease/);
  assert.match(swSource, /function completeBackgroundSyncEntry/);
  assert.match(swSource, /compareBackgroundHlc/);
  assert.match(swSource, /staleBefore/);
  assert.match(swSource, /leaseRenewTimer/);
});

test("business-day realtime changes refresh the active day used by sale guards", async () => {
  for (const [name, app, engine] of [
    ["production", appSource, engineSource],
    ["staging", stagingAppSource, stagingEngineSource],
  ]) {
    let remoteDay = { businessDate: "2026-12-17", status: "CLOSED" };
    let bannerUpdates = 0;
    let liveStatsUpdates = 0;
    let unlockedTabs = 0;
    const context = vm.createContext({
      todayDateStr: () => "2026-12-17",
      getBusinessDay: async () => remoteDay,
      updateDayBanner: () => {
        bannerUpdates += 1;
      },
      updateDayLiveStats: () => {
        liveStatsUpdates += 1;
      },
      clearDayTabLocks: () => {
        unlockedTabs += 1;
      },
      renderDayState() {},
      renderDaySessionsList() {},
    });
    vm.runInContext(
      [
        "let activeDay = { businessDate: '2026-12-17', status: 'OPEN' };",
        extractFunction(app, "isDayOpen"),
        "async " + extractFunction(app, "refreshDayTab"),
      ].join("\n"),
      context,
    );

    await context.refreshDayTab();
    assert.equal(vm.runInContext("activeDay.status", context), "CLOSED", name);
    assert.equal(vm.runInContext("isDayOpen()", context), false, name);
    assert.equal(bannerUpdates, 1, name);

    remoteDay = { businessDate: "2026-12-17", status: "OPEN" };
    await context.refreshDayTab();
    assert.equal(vm.runInContext("isDayOpen()", context), true, name);
    assert.equal(liveStatsUpdates, 1, name);

    remoteDay = null;
    await context.refreshDayTab();
    assert.equal(vm.runInContext("activeDay", context), null, name);
    assert.equal(unlockedTabs, 1, name);

    const initFirebase = extractFunction(engine, "initFirebase");
    assert.match(
      initFirebase,
      /store === "business_days"[\s\S]*?await refreshDayTab\(\)/,
      name,
    );
  }
});

test("shoe dedup preserves distinct size sets before realtime sizes arrive", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const deduplicate = extractFunction(source, "_deduplicateItemsUnlocked");
    const initFirebase = extractFunction(source, "initFirebase");
    const pull = extractFunction(source, "pullFromFirebase");

    assert.match(
      initFirebase,
      /_deduplicateItemsUnlocked\(\{\s*inferLegacyShoeSizeSets:\s*false,\s*\}\)/,
      name,
    );
    assert.match(pull, /await _deduplicateItemsUnlocked\(\)/, name);

    async function runDedup(items, shoeSizes, options) {
      const stores = {
        items,
        shoe_sizes: shoeSizes,
        sync_queue: [],
      };
      const context = vm.createContext({
        db: {
          objectStoreNames: {
            contains: (store) =>
              Object.prototype.hasOwnProperty.call(stores, store),
          },
        },
        dbAll: async (store) => stores[store] || [],
        dbPut: async (store, record) => {
          const records = stores[store];
          const index = records.findIndex((entry) => entry.id === record.id);
          if (index < 0) records.push(record);
          else records[index] = record;
          return record.id;
        },
        dbDelete: async (store, id) => {
          stores[store] = stores[store].filter((record) => record.id !== id);
        },
        stableItemFbId: (item) => "itm_" + item.code + "_" + item.sizeSet,
        _compareSyncVersion: () => 0,
        _queueSyncUnlocked: async () => {},
        _syncUuid: () => "mutation",
        requestFirebaseBackgroundSync: async () => {},
        scheduleSync: () => {},
        _syncWriteContext: 0,
      });
      vm.runInContext("async " + deduplicate, context);
      const repairs = await context._deduplicateItemsUnlocked(options);
      return { repairs, items: stores.items };
    }

    const distinctDeclaredSets = await runDedup(
      [
        {
          id: 1,
          code: "SHOE",
          name: "Shared shoe name",
          isShoe: true,
          buyPrice: 100,
          sellPrice: 200,
          dedupKey: "shoe:shoe:38",
          sizeSet: "38",
        },
        {
          id: 2,
          code: "SHOE",
          name: "Shared shoe name",
          isShoe: true,
          buyPrice: 100,
          sellPrice: 200,
          dedupKey: "shoe:shoe:39",
          sizeSet: "39",
        },
      ],
      [],
      { inferLegacyShoeSizeSets: false },
    );
    assert.equal(distinctDeclaredSets.repairs, 0, name);
    assert.equal(distinctDeclaredSets.items.length, 2, name);

    const sameDeclaredSet = await runDedup(
      [
        {
          id: 1,
          code: "SHOE",
          isShoe: true,
          dedupKey: "shoe:shoe:38,39",
          sizeSet: "38,39",
        },
        {
          id: 2,
          code: "SHOE",
          isShoe: true,
          dedupKey: "shoe:shoe:39,38",
          sizeSet: "39,38",
        },
      ],
      [],
      { inferLegacyShoeSizeSets: false },
    );
    assert.equal(sameDeclaredSet.repairs, 1, name);
    assert.equal(sameDeclaredSet.items.length, 1, name);

    const legacyPartialSets = await runDedup(
      [
        { id: 1, code: "SHOE", isShoe: true },
        { id: 2, code: "SHOE", isShoe: true },
      ],
      [
        { id: 1, itemId: 1, itemCode: "SHOE", size: 38 },
        { id: 2, itemId: 2, itemCode: "SHOE", size: 38 },
      ],
      { inferLegacyShoeSizeSets: false },
    );
    assert.equal(legacyPartialSets.repairs, 0, name);
    assert.equal(legacyPartialSets.items.length, 2, name);

    const legacyDifferentSets = await runDedup(
      [
        { id: 1, code: "SHOE", isShoe: true },
        { id: 2, code: "SHOE", isShoe: true },
      ],
      [
        { id: 1, itemId: 1, itemCode: "SHOE", size: 38 },
        { id: 2, itemId: 2, itemCode: "SHOE", size: 39 },
      ],
    );
    assert.equal(legacyDifferentSets.repairs, 0, name);
    assert.equal(legacyDifferentSets.items.length, 2, name);

    const legacySameSets = await runDedup(
      [
        { id: 1, code: "SHOE", isShoe: true },
        { id: 2, code: "SHOE", isShoe: true },
      ],
      [
        { id: 1, itemId: 1, itemCode: "SHOE", size: 38 },
        { id: 2, itemId: 1, itemCode: "SHOE", size: 39 },
        { id: 3, itemId: 2, itemCode: "SHOE", size: 39 },
        { id: 4, itemId: 2, itemCode: "SHOE", size: 38 },
      ],
    );
    assert.equal(legacySameSets.repairs, 1, name);
    assert.equal(legacySameSets.items.length, 1, name);
  }
});

test("locked pull and realtime handlers use unlocked reconciliation helpers", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const pull = extractFunction(source, "pullFromFirebase");
    const reconcile = extractFunction(source, "_reconcileInterruptedSyncUnlocked");
    const reconcilePublic = extractFunction(source, "_reconcileInterruptedSync");
    const deduplicateItems = extractFunction(source, "deduplicateItems");
    const deduplicateSales = extractFunction(source, "deduplicateSales");
    const initFirebase = extractFunction(source, "initFirebase");

    assert.match(source, /async function _deduplicateItemsUnlocked/, name);
    assert.match(source, /async function _deduplicateSalesUnlocked/, name);
    assert.match(pull, /await _deduplicateItemsUnlocked\(\)/, name);
    assert.match(pull, /await _reconcileInterruptedSyncUnlocked\(\)/, name);
    assert.doesNotMatch(pull, /await deduplicateItems\(\)/, name);
    assert.match(reconcile, /await _deduplicateItemsUnlocked\(\)/, name);
    assert.match(reconcile, /await _deduplicateSalesUnlocked\(\)/, name);
    assert.match(reconcilePublic, /_withSyncLock\(_reconcileInterruptedSyncUnlocked\)/, name);
    assert.match(deduplicateItems, /_withSyncLock\(_deduplicateItemsUnlocked\)/, name);
    assert.match(deduplicateSales, /_withSyncLock\(_deduplicateSalesUnlocked\)/, name);
    assert.match(
      initFirebase,
      /await _withSyncLock\(async \(\) => \{[\s\S]*?await _deduplicateItemsUnlocked\(\{\s*inferLegacyShoeSizeSets:\s*false/,
      name,
    );
  }
});

test("push resume checkpoint includes the atomically acknowledged entry", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const processQueue = extractFunction(source, "processSyncQueue");
    assert.match(
      processQueue,
      /_completeSyncQueueEntry\(q\.id,\s*\{[\s\S]*?done:\s*resumedDone\s*\+\s*processed\s*\+\s*1/,
      name,
    );
  }
});

test("sale movement identity is based on stable sale and event IDs", () => {
  assert.equal(
    extractFunction(engineSource, "stableSaleFbId"),
    extractFunction(stagingEngineSource, "stableSaleFbId"),
  );
  assert.equal(
    extractFunction(appSource, "_saleStockMoveId"),
    extractFunction(stagingAppSource, "_saleStockMoveId"),
  );
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    let uuid = 0;
    const context = vm.createContext({
      _syncUuid: () => `uuid-${++uuid}`,
    });
    vm.runInContext(extractFunction(source, "stableSaleFbId"), context);
    const firstSale = context.stableSaleFbId({ id: 1 });
    const secondSale = context.stableSaleFbId({ id: 1 });
    assert.notEqual(firstSale, secondSale, name);
    assert.equal(
      context.stableSaleFbId({ id: 99, fbId: "stable-existing" }),
      "stable-existing",
      name,
    );
  }

  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const context = vm.createContext({});
    vm.runInContext(extractFunction(source, "_saleStockMoveId"), context);
    const first = context._saleStockMoveId("sale", "sale-device-a-1");
    const retry = context._saleStockMoveId("sale", "sale-device-a-1");
    const otherDevice = context._saleStockMoveId("sale", "sale-device-b-1");
    const edit = context._saleStockMoveId(
      "sale_edit",
      "sale-device-a-1",
      "edit-event-1",
    );

    assert.equal(first, retry, name);
    assert.notEqual(first, otherDevice, name);
    assert.notEqual(first, edit, name);
    assert.throws(
      () => context._saleStockMoveId("sale", ""),
      /stable sale ID/,
      name,
    );
    assert.match(source, /if \(!syncable\) saleStore\.put\(sale\)/, name);
  }

  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    for (const functionName of [
      "persistSaleAtomically",
      "persistSaleEditAtomically",
      "persistSaleVoidAtomically",
    ]) {
      const body = extractFunction(source, functionName);
      assert.match(body, /_saleStockMoveId\(/, `${name}: ${functionName}`);
      assert.match(body, /saleFbId:\s*sale\.fbId/, `${name}: ${functionName}`);
    }
  }
  for (const functionName of [
    "persistSaleAtomically",
    "persistSaleEditAtomically",
    "persistSaleVoidAtomically",
  ]) {
    assert.equal(
      extractFunction(appSource, functionName),
      extractFunction(stagingAppSource, functionName),
      functionName,
    );
  }
});

test("legacy sale movements migrate with resumable old-key tombstones", async () => {
  assert.equal(
    extractFunction(engineSource, "_legacySaleMoveFbId"),
    extractFunction(stagingEngineSource, "_legacySaleMoveFbId"),
  );
  assert.equal(
    extractFunction(engineSource, "_migrateLegacySaleStockMoves"),
    extractFunction(stagingEngineSource, "_migrateLegacySaleStockMoves"),
  );
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const move = {
      id: "sale:sale-7:12:_",
      fbId: "sale:sale-7:12:_",
      reason: "sale",
      itemId: "12",
      saleFbId: "sale-7",
      _syncClient: "origin-device",
      _hlc: { wall: 100, counter: 0, clientId: "origin-device" },
    };
    const moves = [move];
    const queue = [
      {
        collection: "stock_moves",
        recordKey: move.fbId,
        operation: "upsert",
        payload: {
          ...move,
          _syncVersion: 1,
          _hlc: { wall: 1, counter: 0, clientId: "origin-device" },
        },
        status: "pending",
      },
    ];
    let failFirstUpsert = true;
    let queuedClock = 1;
    const context = vm.createContext({
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) => (store === "stock_moves" ? moves : queue),
      dbPut: async (store, record) => {
        if (store === "stock_moves") {
          const index = moves.findIndex((entry) => entry.id === record.id);
          if (index === -1) moves.push({ ...record });
          else moves[index] = { ...record };
        }
      },
      _withSyncLock: async (operation) => operation(),
      _queueSyncUnlocked: async (collection, record, operation) => {
        if (
          operation === "delete" &&
          queue.some(
            (entry) =>
              entry.collection === collection &&
              entry.recordKey === record.fbId &&
              entry.operation === "delete",
          )
        ) {
          return;
        }
        if (operation === "upsert" && failFirstUpsert) {
          failFirstUpsert = false;
          throw new Error("simulated interruption");
        }
        const payload =
          operation === "delete"
            ? {
                fbId: record.fbId,
                _syncDeleted: true,
                _hlc: {
                  wall: ++queuedClock,
                  counter: 0,
                  clientId: "origin-device",
                },
              }
            : { ...record, _syncVersion: ++queuedClock };
        queue.push({
          collection,
          recordKey: record.fbId,
          operation,
          payload,
        });
      },
      _compareSyncVersion: () => 0,
      requestFirebaseBackgroundSync: async () => {},
      scheduleSync: () => {},
      console,
    });
    vm.runInContext(
      [
        extractFunction(source, "_legacySaleMoveFbId"),
        "async " + extractFunction(source, "_migrateLegacySaleStockMoves"),
      ].join("\n"),
      context,
    );

    await assert.rejects(
      context._migrateLegacySaleStockMoves(),
      /simulated interruption/,
      name,
    );
    assert.ok(moves[0]._legacyFbId, `${name}: migration marker retained`);
    assert.equal(queue.length, 2, name);
    assert.equal(await context._migrateLegacySaleStockMoves(), 1, name);
    const migratedId = moves[0].fbId;
    assert.match(migratedId, /^sm2_legacy_/, name);
    assert.equal(moves[0]._legacyFbId, undefined, name);
    assert.deepEqual(
      queue.map((entry) => [entry.operation, entry.recordKey]),
      [
        ["upsert", "sale:sale-7:12:_"],
        ["delete", "sale:sale-7:12:_"],
        ["upsert", migratedId],
      ],
      name,
    );
    assert.equal(queue[1].payload._syncDeleted, true, name);
    assert.ok(queue[1].payload._hlc.wall > queue[0].payload._hlc.wall, name);
    assert.equal(await context._migrateLegacySaleStockMoves(), 0, name);
    assert.equal(queue.length, 3, name);

    const sameOrigin = context._legacySaleMoveFbId(
      move,
      "sale:sale-7:12:_",
    );
    const otherOrigin = context._legacySaleMoveFbId(
      {
        ...move,
        _syncClient: "another-device",
        _hlc: { ...move._hlc, clientId: "another-device" },
      },
      "sale:sale-7:12:_",
    );
    const collidingMove = context._legacySaleMoveFbId(
      { ...move, createdAt: "2026-12-17T10:00:00.001Z" },
      "sale:sale-7:12:_",
    );
    assert.equal(sameOrigin, migratedId, name);
    assert.notEqual(otherOrigin, migratedId, name);
    assert.notEqual(collidingMove, migratedId, name);
  }
});

test("stock-ledger baselines queue atomically before app readiness", async () => {
  for (const functionName of [
    "_queueStockLedgerBaselineRecords",
    "_markStockLedgerOutboxRepair",
    "_repairStockLedgerBaselineOutbox",
    "backfillStockMovesFromCurrentQty",
    "runStockLedgerMigrationCutover",
    "_writeLocal",
  ]) {
    assert.equal(
      extractFunction(appSource, functionName),
      extractFunction(stagingAppSource, functionName),
      functionName,
    );
  }
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const transactions = [];
    const operations = [];
    const stores = new Set(["stock_moves", "sync_queue", "sync_meta"]);
    const context = vm.createContext({
      _dbReady: () => true,
      dbGet: async () => undefined,
      db: {
        objectStoreNames: { contains: (store) => stores.has(store) },
        transaction(transactionStores) {
          transactions.push(transactionStores);
          const tx = {
            objectStore(store) {
              return {
                put(value) {
                  operations.push({ store, operation: "put", value });
                  const request = {};
                  queueMicrotask(() => {
                    request.onsuccess?.({ target: { result: value.id } });
                    setTimeout(() => tx.oncomplete?.(), 0);
                  });
                  return request;
                },
                get(key) {
                  const request = {};
                  queueMicrotask(() => {
                    request.result =
                      key === "state"
                        ? { key: "state", clock: 4, clientId: "test-client" }
                        : undefined;
                    request.onsuccess?.({ target: request });
                  });
                  return request;
                },
                add(value) {
                  operations.push({ store, operation: "add", value });
                  return {};
                },
              };
            },
          };
          return tx;
        },
      },
      _SYNCABLE_STORES: ["stock_moves"],
      _appDbReady: false,
      _syncClock: 0,
      _syncWriteContext: 0,
      _syncClient: () => "test-client",
      _syncUuid: () => "test-mutation",
      _nextHlc: () => ({
        wall: 10,
        counter: 0,
        clientId: "test-client",
      }),
      _prepareSyncRecord: () => {},
      _queueRecord: (collection, record, operation, clock) => ({
        collection,
        recordKey: record.fbId,
        operation,
        payload: { ...record, _syncVersion: clock },
      }),
      _notifySyncLocalChange() {},
    });
    vm.runInContext(
      [
        extractFunction(source, "_syncOutboxEnabled"),
        extractFunction(source, "_writeLocal"),
      ].join("\n"),
      context,
    );

    await context._writeLocal(
      "stock_moves",
      "put",
      {
        id: "migrate:cutover:12:_",
        fbId: "migrate:cutover:12:_",
        reason: "migrate",
        source: "backfill",
      },
      undefined,
      false,
      true,
      true,
    );

    assert.deepEqual(
      Array.from(transactions[0]).sort(),
      ["stock_moves", "sync_meta", "sync_queue"].sort(),
      name,
    );
    assert.ok(
      operations.some(
        (entry) =>
          entry.store === "sync_queue" &&
          entry.operation === "add" &&
          entry.value.operation === "upsert",
      ),
      name,
    );
  }
});

test("initial stock-ledger backfill queues records before marking cutover", async () => {
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const calls = [];
    const context = vm.createContext({
      db: { objectStoreNames: { contains: () => true } },
      STOCK_LEDGER_MIGRATION_HLC: {
        wall: 0,
        counter: 0,
        clientId: "migration",
      },
      dbAll: async (store) =>
        store === "items" ? [{ id: 12, qty: 6 }] : [],
      dbGet: async () => undefined,
      _queueStockLedgerBaselineRecords: async (records) => {
        calls.push({ operation: "queue", records });
        return records.length;
      },
      _markStockLedgerOutboxRepair: async (queued) => {
        calls.push({ operation: "repair-marker", queued });
      },
      markStockLedgerMigrationCutover: async () => {
        calls.push({ operation: "cutover-marker" });
      },
    });
    vm.runInContext(
      "async " + extractFunction(source, "backfillStockMovesFromCurrentQty"),
      context,
    );

    const result = await context.backfillStockMovesFromCurrentQty();
    assert.equal(result.queued, 1, name);
    assert.deepEqual(
      calls.map((call) => call.operation),
      ["queue", "repair-marker", "cutover-marker"],
      name,
    );
    assert.equal(calls[0].records[0].id, "migrate:cutover:12:_", name);
  }
});

test("an applied ledger cutover repairs old unqueued baselines once", async () => {
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const baseline = {
      id: "migrate:cutover:12:_",
      fbId: "migrate:cutover:12:_",
      reason: "migrate",
      source: "backfill",
    };
    const queuedRecords = [];
    const context = vm.createContext({
      db: { objectStoreNames: { contains: () => true } },
      STOCK_LEDGER_OUTBOX_REPAIR_KEY: "stock_ledger_outbox_repair",
      dbGet: async (store, key) =>
        store === "sync_meta" && key === "stock_ledger_migration"
          ? { key, version: 1 }
          : undefined,
      dbAll: async (store) =>
        store === "stock_moves" ? [baseline] : [],
      _queueStockLedgerBaselineRecords: async (records) => {
        queuedRecords.push(...records);
        return records.length;
      },
      _markStockLedgerOutboxRepair: async () => {},
    });
    vm.runInContext(
      [
        "async " + extractFunction(source, "_repairStockLedgerBaselineOutbox"),
        "async " + extractFunction(source, "runStockLedgerMigrationCutover"),
      ].join("\n"),
      context,
    );

    const result = await context.runStockLedgerMigrationCutover();
    assert.equal(result.skipped, true, name);
    assert.equal(result.outboxRepaired, 1, name);
    assert.equal(queuedRecords.length, 1, name);
    assert.equal(queuedRecords[0].fbId, baseline.fbId, name);
  }
});

test("reset clears every syncable collection and local outbox store", async () => {
  assert.deepEqual(
    Array.from(extractArrayDeclaration(appSource, "_SYNCABLE_STORES")),
    Array.from(extractArrayDeclaration(stagingAppSource, "_SYNCABLE_STORES")),
  );
  assert.deepEqual(
    Array.from(extractArrayDeclaration(appSource, "_DATA_STORES")),
    Array.from(extractArrayDeclaration(stagingAppSource, "_DATA_STORES")),
  );
  for (const functionName of [
    "resetAllData",
    "_clearIndexedDbStores",
    "_deleteFirebaseCollections",
    "clearCloudData",
  ]) {
    assert.equal(
      extractFunction(appSource, functionName),
      extractFunction(stagingAppSource, functionName),
      functionName,
    );
  }
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const syncable = extractArrayDeclaration(source, "_SYNCABLE_STORES");
    const localStores = extractArrayDeclaration(source, "_DATA_STORES");
    const context = vm.createContext({});
    vm.runInContext(
      [
        `const _SYNCABLE_STORES = ${JSON.stringify(syncable)};`,
        `const _DATA_STORES = ${JSON.stringify(localStores)};`,
        "const _FB_COLLECTIONS = _SYNCABLE_STORES;",
        "this.cloudCollections = _FB_COLLECTIONS;",
      ].join("\n"),
      context,
    );

    for (const collection of syncable) {
      assert.ok(context.cloudCollections.includes(collection), `${name}: ${collection}`);
    }
    for (const store of [
      "stock_moves",
      "sync_queue",
      "sync_meta",
      "sync_dead_letters",
      "sync_audit",
      "sales_cart_drafts",
    ]) {
      assert.ok(localStores.includes(store), `${name}: ${store}`);
    }
      const clearedStores = [];
      const clearContext = vm.createContext({
        db: {
          objectStoreNames: { contains: () => true },
          transaction(transactionStores) {
            const transaction = {
              objectStore(store) {
                return {
                  clear() {
                    clearedStores.push(store);
                  },
                };
              },
            };
            setTimeout(() => transaction.oncomplete?.(), 0);
            assert.deepEqual(
              Array.from(transactionStores).sort(),
              [...localStores].sort(),
            );
            return transaction;
          },
        },
        allItems: [],
        activeDay: {},
        types: [],
        clearAllPhotoCache() {},
      });
      vm.runInContext(
        [
          `const _DATA_STORES = ${JSON.stringify(localStores)};`,
          "async " + extractFunction(source, "_clearIndexedDbStores"),
        ].join("\n"),
        clearContext,
      );
      await clearContext._clearIndexedDbStores();
      assert.deepEqual(clearedStores.sort(), [...localStores].sort(), name);
    assert.match(
      extractFunction(source, "resetAllData"),
      /await _clearIndexedDbStores\(\)[\s\S]*?_deleteFirebaseCollections\(_FB_COLLECTIONS\)/,
      name,
    );
    assert.match(
      extractFunction(source, "clearCloudData"),
      /_deleteFirebaseCollections\(_FB_COLLECTIONS\)/,
      name,
    );
  }
});

test("intentional cloud clears suppress only matching realtime removals", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    assert.equal(
      extractFunction(engineSource, "_consumeCloudClearRemoval"),
      extractFunction(stagingEngineSource, "_consumeCloudClearRemoval"),
    );
    const context = vm.createContext({
      window: {
        _cloudClearSuppressedDocs: new Set(["stock_moves:move-1"]),
      },
    });
    vm.runInContext(
      extractFunction(source, "_consumeCloudClearRemoval"),
      context,
    );
    assert.equal(
      context._consumeCloudClearRemoval("stock_moves", "move-1"),
      true,
      name,
    );
    assert.equal(
      context._consumeCloudClearRemoval("stock_moves", "move-1"),
      false,
      name,
    );
    assert.match(
      source,
      /change\.type === "removed" &&\s*_consumeCloudClearRemoval\(store, change\.doc\.id\)/,
      name,
    );
  }
});

test("cloud clear keeps the outbox and holds the shared sync lease", async () => {
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const queue = [{ id: "pending-1", collection: "items" }];
    const order = [];
    const context = vm.createContext({
      fbReady: true,
      fbDb: {},
      _FB_COLLECTIONS: ["items"],
      window: {},
      _withSyncLock: async (operation) => {
        order.push("lock");
        return operation();
      },
      _withSyncLease: async (operation) => {
        order.push("lease");
        return operation(() => {});
      },
      waitForFbImports: async () => ({
        getDocs: async () => ({
          empty: false,
          docs: [{ id: "cloud-1" }],
        }),
        writeBatch: () => ({
          delete() {},
          commit: async () => order.push("delete"),
        }),
      }),
      fbCol: (collection) => collection,
      fbDoc: (collection, id) => `${collection}:${id}`,
      updateSyncDot() {},
      toast() {},
      confirm: () => true,
      setTimeout: () => 1,
      clearTimeout() {},
    });
    vm.runInContext(
      [
        "async " + extractFunction(source, "_deleteFirebaseCollections"),
        "async " + extractFunction(source, "clearCloudData"),
      ].join("\n"),
      context,
    );

    await context.clearCloudData(true);
    assert.deepEqual(order, ["lock", "lease", "delete"], name);
    assert.deepEqual(queue, [{ id: "pending-1", collection: "items" }], name);
    assert.match(
      extractFunction(source, "clearCloudData"),
      /pending sync changes are preserved[\s\S]*?may sync back to Firebase/,
      name,
    );
    assert.doesNotMatch(
      extractFunction(source, "clearCloudData"),
      /sync_queue|_pushFailCount\s*=/,
      name,
    );
  }
});

test("restore clears local deletion markers and holds the lease through pull", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const removed = [];
    const storesCleared = [];
    const dataStores = ["items", "sales", "sync_queue", "sync_meta"];
    let lease = { key: "lease", owner: "restore" };
    const transaction = {
      objectStore(store) {
        if (store === "sync_meta") {
          return {
            get: () => {
              const request = {};
              Promise.resolve().then(() => {
                request.result = lease;
                request.onsuccess();
              });
              return request;
            },
            clear: () => {
              lease = undefined;
            },
            put: (value) => {
              lease = value;
            },
          };
        }
        return { clear: () => storesCleared.push(store) };
      },
    };
    const context = vm.createContext({
      _SYNCABLE_STORES: ["items", "sales"],
      KEY_DELETED_SALE: "deleted_sales",
      KEY_DELETED_FIN: "deleted_finances",
      _syncClock: 5,
      _lastSyncError: "stale",
      _pushFailCount: 2,
      db: {
        objectStoreNames: { contains: (store) => dataStores.includes(store) },
        transaction() {
          Promise.resolve().then(() => transaction.oncomplete());
          return transaction;
        },
      },
      localStorage: { removeItem: (key) => removed.push(key) },
    });
    vm.runInContext(
      "async " + extractFunction(source, "_clearLocalSyncForRestore"),
      context,
    );
    await context._clearLocalSyncForRestore();
    assert.deepEqual(storesCleared.sort(), ["items", "sales", "sync_queue"], name);
    assert.deepEqual(removed.sort(), ["deleted_finances", "deleted_sales"], name);
    assert.equal(lease.owner, "restore", name);
    assert.equal(context._syncClock, 0, name);
    assert.equal(context._lastSyncError, null, name);
    assert.equal(context._pushFailCount, 0, name);

    const sequence = [];
    let pullOptions;
    const restoreContext = vm.createContext({
      fbReady: true,
      fbDb: {},
      navigator: { onLine: true },
      window: {},
      _withSyncLock: async (operation) => {
        sequence.push("lock");
        return operation();
      },
      _withSyncLease: async (operation) => {
        sequence.push("lease");
        return operation(() => sequence.push("assert"));
      },
      _clearLocalSyncForRestore: async () => sequence.push("clear"),
      pullFromFirebase: async (silent, options) => {
        sequence.push("pull");
        pullOptions = options;
      },
      refreshUI: async () => sequence.push("refresh"),
      updateSyncDot: async () => {},
      toast() {},
    });
    vm.runInContext(
      "async " + extractFunction(source, "syncRestoreFromCloud"),
      restoreContext,
    );
    await restoreContext.syncRestoreFromCloud(true);
    assert.deepEqual(
      sequence.filter((step) => typeof step === "string"),
      ["lock", "lease", "clear", "assert", "pull", "assert", "refresh"],
      name,
    );
    assert.equal(pullOptions.full, true, name);
    assert.equal(pullOptions.lockHeld, true, name);
    assert.equal(typeof pullOptions.assertLease, "function", name);
  }
});

test("pull rescans legacy records and includes equal-timestamp cursor records", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const metadata = new Map();
    const applied = [];
    const queryClauses = [];
    const recomputedRefs = [];
    const fullDocuments = [
      {
        id: "timestamped",
        data: () => ({
          id: 1,
          _syncUpdatedAt: "2026-01-02T03:04:05.000Z",
        }),
      },
      { id: "legacy", data: () => ({ id: 2, name: "legacy" }) },
    ];
    let queryDocuments = [
      {
        id: "equal-cursor",
        data: () => ({
          id: 3,
          _syncUpdatedAt: "2026-01-02T03:04:05.000Z",
        }),
      },
    ];
    let failLegacyApply = true;
    const context = vm.createContext({
      fbReady: true,
      fbDb: {},
      _pushFailCount: 0,
      _lastSyncError: null,
      _syncState: {},
      LEGACY_SYNC_FULL_SCAN_INTERVAL_MS: 7 * 24 * 60 * 60 * 1000,
      db: {
        objectStoreNames: { contains: (store) => store === "items" },
      },
      window: {
        _fbImports: {
          query: (collection, clause) => ({ collection, clause }),
          where: (field, operator, value) => {
            queryClauses.push([field, operator, value]);
            return { field, operator, value };
          },
          getDocs: async (query) =>
            query && typeof query === "object"
              ? { size: queryDocuments.length, docs: queryDocuments }
              : { size: fullDocuments.length, docs: fullDocuments },
        },
      },
      _syncMetaGet: async (key) => metadata.get(key),
      _syncMetaPut: async (record) => metadata.set(record.key, record),
      _syncResumeKey: (env, direction) => `resume:${env}:${direction}`,
      _syncPullCheckpointKey: (prefix, store, id) =>
        `${prefix}:record:${store}:${encodeURIComponent(id)}`,
      _syncValue: (value) => JSON.stringify(value),
      _syncTimestampValue: (value) => {
        const raw =
          value && (value._syncUpdatedAt || value.updatedAt || value.date);
        const parsed = Date.parse(raw);
        return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
      },
      _clearSyncResume: async (key, clearCheckpoints) => {
        metadata.delete(key);
        if (clearCheckpoints) {
          for (const metaKey of metadata.keys()) {
            if (metaKey.startsWith(`${key}:record:`)) metadata.delete(metaKey);
          }
        }
      },
      getFirebaseEnv: () => "production",
      fbCol: (store) => store,
      _applyRemoteRecord: async (store, record, id) => {
        if (id === "legacy" && failLegacyApply)
          throw new Error("simulated interrupted pull");
        applied.push([store, id, record]);
        return true;
      },
      _recomputeRemoteStockMoveQty: async (refs) =>
        recomputedRefs.push(...refs),
      _deduplicateItemsUnlocked: async () => {},
      refreshUI: async () => {},
      _reconcileInterruptedSyncUnlocked: async () => {},
      _commitCollectionCursor: async (key, value) =>
        metadata.set(key, { key, value }),
      _setSyncProgress() {},
      _clearSyncProgress() {},
      _scheduleClearSyncProgress() {},
      setFbStatus() {},
      updateSyncDot() {},
      _broadcastSyncStatus() {},
      _withSyncLock: async (operation) => operation(),
      console: { warn() {} },
      Date,
    });
    vm.runInContext(
      [
        extractFunction(source, "_remoteStockQtyReference"),
        "async " + extractFunction(source, "pullFromFirebase"),
      ].join("\n"),
      context,
    );
    context._syncMetaGet = async (key) => metadata.get(key);
    context.dbAll = async (store) =>
      store === "sync_meta" ? Array.from(metadata.values()) : [];
    context._isDeletedSaleRemote = () => false;
    context._isDeletedFinanceRemote = () => false;

    await assert.rejects(
      context.pullFromFirebase(true),
      /simulated interrupted pull/,
      name,
    );
    assert.equal(
      metadata.has("legacy-scan:production:items"),
      false,
      `${name}: interrupted collection is not marked scanned`,
    );
    failLegacyApply = false;
    await context.pullFromFirebase(true);
    assert.ok(
      metadata.has("legacy-scan:production:items"),
      `${name}: successful full scan records its completion`,
    );
    assert.ok(
      metadata.has("cursor:production:items"),
      `${name}: timestamped records persist a collection cursor`,
    );
    assert.ok(applied.some(([, id]) => id === "legacy"), `${name}: legacy record applied`);
    assert.ok(
      recomputedRefs.some(
        (reference) =>
          reference.itemId === 1 && reference.itemFbId === "timestamped",
      ),
      `${name}: incoming item snapshots trigger ledger recomputation`,
    );
    assert.deepEqual(queryClauses, [], `${name}: initial pull is a full scan`);

    applied.length = 0;
    await context.pullFromFirebase(true);
    assert.deepEqual(
      queryClauses[0],
      [
        "_syncUpdatedAt",
        ">=",
        "2026-01-02T03:04:05.000Z",
      ],
      name,
    );
    assert.ok(
      applied.some(([, id]) => id === "equal-cursor"),
      `${name}: record at the cursor boundary is pulled`,
    );
    assert.ok(
      recomputedRefs.some(
        (reference) =>
          reference.itemId === 3 && reference.itemFbId === "equal-cursor",
      ),
      `${name}: incremental item snapshots trigger ledger recomputation`,
    );

    applied.length = 0;
    fullDocuments.push({
      id: "late-legacy",
      data: () => ({ name: "added after the prior scan" }),
    });
    metadata.set("legacy-scan:production:items", {
      key: "legacy-scan:production:items",
      scannedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    });
    await context.pullFromFirebase(true);
    assert.ok(
      applied.some(([, id]) => id === "late-legacy"),
      `${name}: a later full scan recovers timestamp-less records`,
    );
    assert.equal(queryClauses.length, 1, `${name}: overdue scan bypasses cursor query`);
  }
});

test("disconnect unsubscribes customer and purchase-budget listeners", () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const calls = [];
    const window = {};
    for (const key of ["_fbUnsubCust", "_fbUnsubCustTxn", "_fbUnsubBudget"]) {
      window[key] = () => calls.push(key);
    }
    const context = vm.createContext({
      window,
      fbUnsub: null,
      fbApp: {},
      fbDb: {},
      fbReady: true,
      localStorage: { removeItem() {} },
      document: { getElementById: () => null },
      setFbStatus() {},
      toast() {},
    });
    vm.runInContext(extractFunction(source, "disconnectFirebase"), context);
    context.disconnectFirebase();
    assert.deepEqual(
      calls.sort(),
      ["_fbUnsubBudget", "_fbUnsubCust", "_fbUnsubCustTxn"].sort(),
      name,
    );
    assert.equal(window._fbUnsubCust, null, name);
    assert.equal(window._fbUnsubCustTxn, null, name);
    assert.equal(window._fbUnsubBudget, null, name);
    assert.equal(context.fbReady, false, name);
  }
});

test("item and shoe-size identity changes tombstone old cloud IDs", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const queued = [];
    const context = vm.createContext({
      fbReady: false,
      dbPut: async () => {},
      _queueSync: async (collection, record, operation = "upsert") => {
        queued.push([collection, record.fbId, operation]);
      },
      updateSyncDot() {},
      console: { error() {} },
    });
    vm.runInContext(
      [
        extractFunction(source, "_fbSlug"),
        extractFunction(source, "stableItemFbId"),
        extractFunction(source, "stableShoeSizeFbId"),
        "async " + extractFunction(source, "ensureItemFbId"),
        "async " + extractFunction(source, "fbDeleteItem"),
        "async " + extractFunction(source, "fbSyncShoeSize"),
      ].join("\n"),
      context,
    );

    const item = {
      id: 1,
      code: "AB-1",
      variant: "large",
      fbId: "itm_ab1_old",
    };
    const nextItemId = await context.ensureItemFbId(item);
    const size = {
      id: 40,
      codeSize: "SHOE_42",
      fbId: "old-shoe-size-42",
      itemId: 1,
      itemFbId: nextItemId,
    };
    await context.fbSyncShoeSize(size);

    assert.deepEqual(
      queued,
      [
        ["items", "itm_ab1_old", "delete"],
        ["items", "itm_ab1_large", "upsert"],
        ["shoe_sizes", "old-shoe-size-42", "delete"],
        ["shoe_sizes", "sz_shoe42", "upsert"],
      ],
      name,
    );
    assert.equal(item.fbId, "itm_ab1_large", name);
    assert.equal(size.fbId, "sz_shoe42", name);
  }
});

test("sync indicator reports persisted dead-letter failures after reload", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const nodes = {
      "sync-bar-dot": { dataset: {}, style: {} },
      "sync-bar-text": { textContent: "", style: {} },
    };
    const pluginStates = [];
    const context = vm.createContext({
      document: { getElementById: (id) => nodes[id] || null },
      navigator: { onLine: true },
      db: { objectStoreNames: { contains: () => true } },
      dbAll: async (store) =>
        store === "items" || store === "sync_queue" ? [] : [],
      _readDeadLetters: async () => [
        { collection: "items", recordKey: "itm-a", lastError: "rejected" },
        { collection: "sales", recordKey: "sale-b", lastError: "timeout" },
      ],
      _publishSyncPluginState: (state) => pluginStates.push(state),
      getFirebaseEnv: () => "production",
      fbReady: true,
      fbDb: {},
      _pushFailCount: 0,
      _lastSyncError: null,
      _syncRetryTimer: null,
      _syncState: { phase: "idle" },
      _scheduleClearSyncProgress() {},
      console: { error() {} },
    });
    vm.runInContext(
      "async " + extractFunction(source, "updateSyncDot"),
      context,
    );
    await context.updateSyncDot();

    assert.equal(nodes["sync-bar-dot"].dataset.state, "error", name);
    assert.match(nodes["sync-bar-text"].textContent, /2 change\(s\).*failed-sync archive/, name);
    assert.ok(
      pluginStates.some(
        (state) => state.counts && state.counts.failed === 2,
      ),
      `${name}: published failure count includes archived records`,
    );
  }
});

test("remote item and shoe-size updates recalculate ledger-derived quantities", async () => {
  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    const items = [{ id: 1, fbId: "itm-shoe" }];
    const sizes = [
      { id: 40, fbId: "sz-shoe-40", itemId: 1, itemFbId: "itm-shoe" },
    ];
    const recomputed = [];
    const context = vm.createContext({
      db: {
        objectStoreNames: {
          contains: (store) => store === "items" || store === "shoe_sizes",
        },
      },
      dbAll: async (store) => (store === "items" ? items : sizes),
      _resolveRemoteLocalRecord: async (store, fbId, clientId, sourceId, rows) =>
        (rows || (store === "items" ? items : sizes)).find(
          (record) =>
            String(record.fbId) === String(fbId) ||
            String(record.id) === String(sourceId),
        ),
      recomputeDerivedQtyForItem: async (itemId, sizeId) =>
        recomputed.push([itemId, sizeId]),
      _syncWriteContext: 0,
    });
    vm.runInContext(
      [
        extractFunction(source, "_remoteStockQtyReference"),
        "async " + extractFunction(source, "_recomputeRemoteStockMoveQty"),
      ].join("\n"),
      context,
    );
    const references = [
      context._remoteStockQtyReference("items", { id: 1 }, "itm-shoe"),
      context._remoteStockQtyReference(
        "shoe_sizes",
        { id: 40, itemId: 1, itemFbId: "itm-shoe" },
        "sz-shoe-40",
      ),
      context._remoteStockQtyReference(
        "shoe_sizes",
        {
          id: 40,
          itemId: 1,
          itemFbId: "itm-shoe",
          _syncDeleted: true,
        },
        "sz-shoe-40",
      ),
    ];
    await context._recomputeRemoteStockMoveQty(references);
    assert.deepEqual(recomputed, [[1, null], [1, "40"]], name);

    assert.match(
      extractFunction(source, "pullFromFirebase"),
      /_remoteStockQtyReference\(store,\s*data,\s*d\.id\)/,
      `${name}: pull`,
    );
    assert.match(
      extractFunction(source, "initFirebase"),
      /_remoteStockQtyReference\(\s*store,\s*data,\s*change\.doc\.id,?\s*\)/,
      `${name}: realtime listener`,
    );
  }
});

test("Development disables and clears the cloud sync outbox", async () => {
  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingAppSource],
  ]) {
    const transactions = [];
    const queuedWrites = [];
    const context = vm.createContext({
      _SYNCABLE_STORES: ["items"],
      _appDbReady: true,
      _syncWriteContext: 0,
      getFirebaseEnv: () => "development",
      _dbReady: () => true,
      _notifySyncLocalChange() {},
      _prepareSyncRecord() {},
      _syncClient: () => "client",
      _syncUuid: () => "mutation",
      _queueRecord: () => ({ id: "queue-entry" }),
      db: {
        objectStoreNames: {
          contains: (store) =>
            ["items", "sync_queue", "sync_meta"].includes(store),
        },
        transaction(stores) {
          transactions.push(Array.from(stores));
          const tx = {
            objectStore(store) {
              return {
                put(record) {
                  if (store === "sync_queue") queuedWrites.push(record);
                  const request = {};
                  queueMicrotask(() => {
                    request.onsuccess?.({ target: { result: record.id } });
                    setTimeout(() => tx.oncomplete?.(), 0);
                  });
                  return request;
                },
              };
            },
          };
          return tx;
        },
      },
    });
    vm.runInContext(
      [
        extractFunction(source, "_syncOutboxEnabled"),
        "async " + extractFunction(source, "_writeLocal"),
      ].join("\n"),
      context,
    );
    await context._writeLocal("items", "put", { id: 7 }, undefined, false, true);
    assert.deepEqual(transactions, [["items"]], name);
    assert.deepEqual(queuedWrites, [], name);

    const persistenceFunctions = [
      "persistSaleAtomically",
      "persistQuickSaleWithoutInventory",
      "persistQuickSellAtomically",
      "persistStockMutationAtomically",
      "persistSaleEditAtomically",
      "persistSaleVoidAtomically",
    ];
    for (const functionName of persistenceFunctions) {
      assert.match(
        extractFunction(source, functionName),
        /const syncable\s*=\s*_appDbReady\s*&&\s*_syncOutboxEnabled\(\)/,
        `${name}: ${functionName}`,
      );
    }

    const cleared = [];
    let completed;
    const clearContext = vm.createContext({
      db: {
        objectStoreNames: {
          contains: (store) =>
            store === "sync_queue" || store === "sync_dead_letters",
        },
        transaction(stores) {
          const tx = {
            objectStore(store) {
              return { clear: () => cleared.push(store) };
            },
          };
          completed = () => tx.oncomplete();
          return tx;
        },
      },
      _pushFailCount: 4,
      _lastSyncError: "old failure",
      _syncState: { phase: "error", failed: 4 },
    });
    vm.runInContext(
      "async " + extractFunction(engineSource, "_clearDevelopmentSyncOutbox"),
      clearContext,
    );
    const clearPromise = clearContext._clearDevelopmentSyncOutbox();
    completed();
    await clearPromise;
    assert.deepEqual(cleared.sort(), ["sync_dead_letters", "sync_queue"], name);
    assert.equal(clearContext._pushFailCount, 0, name);
    assert.equal(clearContext._lastSyncError, null, name);
    assert.match(
      extractFunction(engineSource, "initFirebase"),
      /if \(getFirebaseEnv\(\) === "development"\)\s*\{\s*await waitForAppDb\(\);\s*await _clearDevelopmentSyncOutbox\(\);/,
      `${name}: Development startup removes obsolete cloud outbox entries`,
    );
  }

  for (const [name, source] of [
    ["production", engineSource],
    ["staging", stagingEngineSource],
  ]) {
    let lockCalls = 0;
    const context = vm.createContext({
      getFirebaseEnv: () => "development",
      _withSyncLock: async (operation) => {
        lockCalls++;
        return operation();
      },
    });
    vm.runInContext(
      [
        "async " + extractFunction(source, "_queueSyncUnlocked"),
        "async " + extractFunction(source, "_queueSync"),
      ].join("\n"),
      context,
    );
    await context._queueSyncUnlocked("items", { fbId: "itm-dev" });
    await context._queueSync("items", { fbId: "itm-dev" });
    assert.equal(lockCalls, 0, `${name}: Development never queues cloud work`);
  }
});
