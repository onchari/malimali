const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

const serviceWorkerSource = fs.readFileSync(
  path.resolve(__dirname, "..", "sw.js"),
  "utf8",
);
const engineSource = readModules("sync");

function extractFunction(source, name) {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(
    source,
  );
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

const TEST_PROJECT = { apiKey: "test-key", projectId: "test-project" };

function createBackgroundSyncContext(fetch) {
  const context = vm.createContext({
    BACKGROUND_FIREBASE_CONFIG: {
      apiKey: "test-key",
      projectId: "test-project",
    },
    fetch,
  });
  vm.runInContext(
    [
      extractFunction(serviceWorkerSource, "compareBackgroundHlc"),
      extractFunction(serviceWorkerSource, "backgroundFirestoreNumber"),
      extractFunction(serviceWorkerSource, "backgroundFirestoreString"),
      extractFunction(serviceWorkerSource, "backgroundSyncMetadata"),
      extractFunction(serviceWorkerSource, "compareBackgroundSyncVersion"),
      extractFunction(serviceWorkerSource, "attachBackgroundForeignIds"),
      extractFunction(serviceWorkerSource, "firestoreRestValue"),
      extractFunction(serviceWorkerSource, "hasUnseenFields"),
      extractFunction(serviceWorkerSource, "needsBackgroundMerge"),
      'const waitsForApp = (entry) => entry.needsApp || entry.collection === "app_settings";',
      extractFunction(serviceWorkerSource, "writeBackgroundSyncDocument"),
    ].join("\n"),
    context,
  );
  return context;
}

function createIndexedDb(queueEntries) {
  const queue = new Map(queueEntries.map((entry) => [entry.id, entry]));
  const metadata = new Map([["cloud_project", { key: "cloud_project", ...TEST_PROJECT }]]);
  const stores = { sync_queue: queue, sync_meta: metadata };
  const database = {
    objectStoreNames: {
      contains: (name) => Object.hasOwn(stores, name),
    },
    transaction(storeName) {
      const transaction = { error: null };
      transaction.objectStore = (name) => {
        const store = stores[name];
        return {
          get(key) {
            const request = {};
            setTimeout(() => {
              request.result = store.get(key);
              request.onsuccess();
              setTimeout(() => transaction.oncomplete?.(), 0);
            }, 0);
            return request;
          },
          getAll() {
            const request = {};
            setTimeout(() => {
              request.result = Array.from(store.values());
              request.onsuccess();
            }, 0);
            return request;
          },
          put(value) {
            store.set(value.id ?? value.key, value);
            setTimeout(() => transaction.oncomplete?.(), 0);
          },
          delete(key) {
            store.delete(key);
            setTimeout(() => transaction.oncomplete?.(), 0);
          },
        };
      };
      return transaction;
    },
    close() {},
  };
  return {
    indexedDB: {
      open: () => {
        const request = {};
        setTimeout(() => {
          request.result = database;
          request.onsuccess();
        }, 0);
        return request;
      },
    },
    queue,
    metadata,
  };
}

function createOutboxContext(fetch, indexedDb) {
  const context = vm.createContext({
    BACKGROUND_FIREBASE_CONFIG: {
      apiKey: "live-key",
      projectId: "live-project",
    },
    BACKGROUND_SYNC_ENVIRONMENTS: {
      production: { database: "InventoryApp", collectionPrefix: "", project: { apiKey: "live-key", projectId: "live-project" } },
      staging: {
        database: "InventoryApp_staging",
        collectionPrefix: "stage_",
      },
    },
    fetch,
    indexedDB: indexedDb.indexedDB,
    self: { crypto: { randomUUID: () => "worker-id" } },
  });
  vm.runInContext(
    [
      extractFunction(serviceWorkerSource, "openBackgroundSyncDatabase"),
      extractFunction(serviceWorkerSource, "readBackgroundSyncStore"),
      extractFunction(serviceWorkerSource, "writeBackgroundSyncEntry"),
      extractFunction(serviceWorkerSource, "deleteBackgroundSyncEntry"),
      extractFunction(serviceWorkerSource, "completeBackgroundSyncEntry"),
      extractFunction(serviceWorkerSource, "writeBackgroundSyncMeta"),
      extractFunction(serviceWorkerSource, "saveBackgroundSyncLog"),
      extractFunction(serviceWorkerSource, "pruneBackgroundSyncLogs"),
      extractFunction(serviceWorkerSource, "deleteBackgroundSyncMeta"),
      extractFunction(serviceWorkerSource, "acquireBackgroundSyncLease"),
      extractFunction(serviceWorkerSource, "releaseBackgroundSyncLease"),
      extractFunction(serviceWorkerSource, "renewBackgroundSyncLease"),
      extractFunction(serviceWorkerSource, "compareBackgroundHlc"),
      extractFunction(serviceWorkerSource, "backgroundFirestoreNumber"),
      extractFunction(serviceWorkerSource, "backgroundFirestoreString"),
      extractFunction(serviceWorkerSource, "backgroundSyncMetadata"),
      extractFunction(serviceWorkerSource, "compareBackgroundSyncVersion"),
      extractFunction(serviceWorkerSource, "attachBackgroundForeignIds"),
      extractFunction(serviceWorkerSource, "firestoreRestValue"),
      extractFunction(serviceWorkerSource, "hasUnseenFields"),
      extractFunction(serviceWorkerSource, "needsBackgroundMerge"),
      'const waitsForApp = (entry) => entry.needsApp || entry.collection === "app_settings";',
      extractFunction(serviceWorkerSource, "writeBackgroundSyncDocument"),
      extractFunction(serviceWorkerSource, "syncBackgroundOutbox"),
    ].join("\n"),
    context,
  );
  return context;
}

function firestoreSyncDocument(wall, clientId, updateTime) {
  return {
    updateTime,
    fields: {
      _syncVersion: { integerValue: String(wall) },
      _syncClient: { stringValue: clientId },
      _syncUpdatedAt: { stringValue: "2026-12-17T10:00:00.000Z" },
      _hlc: {
        mapValue: {
          fields: {
            wall: { integerValue: String(wall) },
            counter: { integerValue: "0" },
            clientId: { stringValue: clientId },
          },
        },
      },
    },
  };
}

test("background uploads add stable item and shoe-size foreign keys", () => {
  const context = createBackgroundSyncContext();
  const payload = context.attachBackgroundForeignIds(
    "stock_moves",
    { itemId: "8", sizeId: "12" },
    [{ id: 8, fbId: "itm-shoe", code: "SHOE" }],
    [{ id: 12, fbId: "sz-shoe-40" }],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    itemId: "8",
    sizeId: "12",
    itemFbId: "itm-shoe",
    sizeFbId: "sz-shoe-40",
    itemCode: "SHOE",
  });

  const syncOutbox = extractFunction(
    serviceWorkerSource,
    "syncBackgroundOutbox",
  );
  assert.match(syncOutbox, /attachBackgroundForeignIds\(/);
});

test("encodes nested outbox values in Firestore REST format", () => {
  const context = createBackgroundSyncContext();
  const actual = vm.runInContext(
    `JSON.stringify(firestoreRestValue({
      count: 42,
      ratio: 1.5,
      large: Number.MAX_SAFE_INTEGER + 2,
      active: true,
      labels: ["stock", null],
      metadata: { source: "app" },
      createdAt: new Date("2026-12-15T00:00:00.000Z"),
      optional: null
    }))`,
    context,
  );

  assert.equal(
    actual,
    JSON.stringify({
      mapValue: {
        fields: {
          count: { integerValue: "42" },
          ratio: { doubleValue: 1.5 },
          large: { doubleValue: Number.MAX_SAFE_INTEGER + 2 },
          active: { booleanValue: true },
          labels: {
            arrayValue: {
              values: [
                { stringValue: "stock" },
                { nullValue: "NULL_VALUE" },
              ],
            },
          },
          metadata: {
            mapValue: { fields: { source: { stringValue: "app" } } },
          },
          createdAt: { timestampValue: "2026-12-15T00:00:00.000Z" },
          optional: { nullValue: "NULL_VALUE" },
        },
      },
    }),
  );
});

test("writes a Firestore document and surfaces rejected uploads", async () => {
  const requests = [];
  const context = createBackgroundSyncContext(async (url, options) => {
    requests.push({ url, options });
    if (options.method === "GET") {
      return {
        ok: false,
        status: 404,
        statusText: "Not Found",
        text: async () => "Document does not exist",
      };
    }
    return { ok: true };
  });
  const result = await context.writeBackgroundSyncDocument(
    TEST_PROJECT,
    "stage_items",
    "itm_12_std",
    { fbId: "itm_12_std" },
  );

  assert.equal(result.uploaded, true);
  assert.equal(requests.length, 2);
  assert.match(
    requests[0].url,
    /databases\/\(default\)\/documents\/stage_items\/itm_12_std/,
  );
  assert.match(requests[0].url, /[?&]key=test-key$/);
  assert.equal(requests[0].options.method, "GET");
  assert.equal(requests[1].options.method, "POST");
  assert.match(requests[1].url, /documents:commit\?key=test-key$/);
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    writes: [
      {
        update: {
          name: "projects/test-project/databases/(default)/documents/stage_items/itm_12_std",
          fields: { fbId: { stringValue: "itm_12_std" } },
        },
        updateMask: { fieldPaths: ["fbId"] },
        updateTransforms: [
          {
            fieldPath: "_serverSyncAt",
            setToServerValue: "REQUEST_TIME",
          },
        ],
        currentDocument: { exists: false },
      },
    ],
  });

  const rejected = createBackgroundSyncContext(async (_url, options) =>
    options.method === "GET"
      ? {
          ok: false,
          status: 404,
          statusText: "Not Found",
          text: async () => "Document does not exist",
        }
      : {
          ok: false,
          status: 403,
          statusText: "Forbidden",
          text: async () => "Permission denied",
        },
  );
  await assert.rejects(
    rejected.writeBackgroundSyncDocument(TEST_PROJECT, "items", "itm_12_std", {
      fbId: "itm_12_std",
    }),
    /Firestore background upload failed \(403\): Permission denied/,
  );
});

test("background writes use update-time preconditions and preserve newer remote data", async () => {
  const requests = [];
  const context = createBackgroundSyncContext(async (url, options) => {
    requests.push({ url, options });
    if (options.method === "GET") {
      return {
        ok: true,
        status: 200,
        json: async () => firestoreSyncDocument(4, "device-a", "2026-12-17T10:00:00Z"),
      };
    }
    return { ok: true, status: 200 };
  });
  const result = await context.writeBackgroundSyncDocument(
    TEST_PROJECT,
    "items",
    "itm-1",
    {
      fbId: "itm-1",
      _syncVersion: 5,
      _syncClient: "device-b",
      _syncUpdatedAt: "2026-12-17T10:01:00.000Z",
      _hlc: { wall: 5, counter: 0, clientId: "device-b" },
    },
  );
  assert.equal(result.uploaded, true);
  assert.deepEqual(
    JSON.parse(requests[1].options.body).writes[0].currentDocument,
    { updateTime: "2026-12-17T10:00:00Z" },
  );

  let writeCount = 0;
  let readCount = 0;
  const racingContext = createBackgroundSyncContext(
    async (_url, options) => {
      if (options.method === "GET") {
        readCount++;
        return {
          ok: true,
          status: 200,
          json: async () =>
            readCount === 1
              ? firestoreSyncDocument(2, "device-a", "2026-12-17T10:00:00Z")
              : firestoreSyncDocument(6, "device-c", "2026-12-17T10:02:00Z"),
        };
      }
      writeCount++;
      return {
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () =>
          '{"error":{"status":"FAILED_PRECONDITION","message":"update time mismatch"}}',
      };
    },
  );
  const racedResult = await racingContext.writeBackgroundSyncDocument(
    TEST_PROJECT,
    "items",
    "itm-1",
    {
      fbId: "itm-1",
      _syncVersion: 3,
      _syncClient: "device-b",
      _syncUpdatedAt: "2026-12-17T10:01:00.000Z",
      _hlc: { wall: 3, counter: 0, clientId: "device-b" },
    },
  );
  assert.equal(racedResult.uploaded, false);
  assert.equal(readCount, 2);
  assert.equal(writeCount, 1);
});

test("background sync drains the environment outbox and retains failed writes", async () => {
  const queueEntry = {
    id: 1,
    collection: "items",
    recordKey: "itm_12_std",
    operation: "upsert",
    payload: { fbId: "itm_12_std", qty: 3 },
    createdAt: 1,
    status: "pending",
  };
  const successDb = createIndexedDb([{ ...queueEntry }]);
  const requests = [];
  const successContext = createOutboxContext(
    async (url, options) => {
      requests.push(url);
      if (options.method === "GET") {
        return {
          ok: false,
          status: 404,
          statusText: "Not Found",
          text: async () => "Document does not exist",
        };
      }
      return { ok: true };
    },
    successDb,
  );
  await successContext.syncBackgroundOutbox("staging");
  assert.equal(successDb.queue.size, 0);
  assert.match(requests[0], /documents\/stage_items\/itm_12_std/);
  assert.ok(requests.every((url) => url.includes("/projects/test-project/") && !url.includes("live")), requests.join());
  assert.equal(successDb.metadata.has("lease"), false);
  const backgroundLog = Array.from(successDb.metadata.values()).find((entry) =>
    String(entry.key || "").startsWith("sync-log:"),
  );
  assert.equal(backgroundLog.direction, "push");
  assert.equal(backgroundLog.syncType, "background_upload");
  assert.equal(backgroundLog.environment, "staging");
  assert.equal(backgroundLog.recordsTotal, 1);
  assert.equal(backgroundLog.recordsProcessed, 1);
  assert.equal(backgroundLog.status, "passed");

  const staleDb = createIndexedDb([{ ...queueEntry }]);
  const staleRequests = [];
  const staleContext = createOutboxContext(
    async (url, options) => {
      staleRequests.push(options.method);
      return {
        ok: true,
        status: 200,
        json: async () =>
          firestoreSyncDocument(10, "device-b", "2026-12-17T10:00:00Z"),
      };
    },
    staleDb,
  );
  await staleContext.syncBackgroundOutbox("staging");
  assert.equal(staleDb.queue.size, 0);
  assert.deepEqual(staleRequests, ["GET"]);

  const failedDb = createIndexedDb([{ ...queueEntry }]);
  const failedContext = createOutboxContext(
    async (_url, options) =>
      options.method === "GET"
        ? {
            ok: false,
            status: 404,
            statusText: "Not Found",
            text: async () => "Document does not exist",
          }
        : {
            ok: false,
            status: 503,
            statusText: "Unavailable",
            text: async () => "Temporary failure",
          },
    failedDb,
  );
  await assert.rejects(
    failedContext.syncBackgroundOutbox("staging"),
    /Firestore background upload failed \(503\): Temporary failure/,
  );
  assert.equal(failedDb.queue.get(1).status, "pending");
  assert.match(failedDb.queue.get(1).lastError, /503/);
  assert.equal(failedDb.metadata.has("lease"), false);
  const failedLog = Array.from(failedDb.metadata.values()).find((entry) =>
    String(entry.key || "").startsWith("sync-log:"),
  );
  assert.equal(failedLog.syncType, "background_upload");
  assert.equal(failedLog.status, "failed");
  assert.equal(failedLog.recordsFailed, 1);
});

test("background sync signs its requests and leaves other phones' counts to the app", async () => {
  const at = (wall) => ({ wall, counter: 0, clientId: "device" });
  const item = (id, wall) => ({
    id,
    collection: "items",
    recordKey: "itm_" + id,
    operation: "upsert",
    payload: { fbId: "itm_" + id, _hlc: at(50), stockBase: { qty: 5, at: at(wall) } },
    createdAt: id,
    status: "pending",
  });
  const indexedDb = createIndexedDb([item(1, 20), item(2, 30), { ...item(3, 1), collection: "app_settings" }]);
  indexedDb.metadata.set("cloud_token", { key: "cloud_token", token: "abc", until: Date.now() + 60000 });
  const remote = firestoreSyncDocument(10, "device-b", "2026-12-17T10:00:00Z");
  const requests = [];
  const context = createOutboxContext(async (url, options) => {
    requests.push(options);
    if (options.method === "POST") return { ok: true };
    const stockBase = context.firestoreRestValue({ qty: 9, at: at(30) });
    return { ok: true, status: 200, json: async () => ({ ...remote, fields: { ...remote.fields, stockBase } }) };
  }, indexedDb);
  const registered = [];
  context.self.registration = { sync: { register: async (tag) => registered.push(tag) } };
  await context.syncBackgroundOutbox("production");

  assert.deepEqual([...indexedDb.queue.keys()], [1, 3]);
  assert.equal(indexedDb.queue.get(1).needsApp, true);
  assert.ok(requests.every((options) => options.headers.Authorization === "Bearer abc"));
  assert.deepEqual(registered, [], "changes that wait for the app must not wake the worker again");
});

test("one rejected change does not hold back the others in the background", async () => {
  const entry = (id) => ({
    id, collection: "sales", recordKey: "s" + id, operation: "upsert", status: "pending", createdAt: id,
    payload: { fbId: "s" + id, _hlc: { wall: 50, counter: 0, clientId: "device" } },
  });
  const indexedDb = createIndexedDb([entry(1), entry(2)]);
  const context = createOutboxContext(async (url, options) => {
    if (options.method !== "POST") return { ok: false, status: 404 };
    if (options.body.includes("/s1")) return { ok: false, status: 400, statusText: "Bad", text: async () => "too big" };
    return { ok: true };
  }, indexedDb);
  await assert.rejects(context.syncBackgroundOutbox("production"), /too big/);
  assert.deepEqual([...indexedDb.queue.keys()], [1]);
});

test("local sync signature ignores id and sync metadata only", () => {
  for (const source of [engineSource]) {
    const context = vm.createContext({});
    vm.runInContext(extractFunction(source, "_localDataValue"), context);
    const before = {
      id: 7,
      code: "CL-001",
      name: "Polo",
      notes: "Blue",
      fbId: "itm_cl_001",
      _syncVersion: 3,
      _syncMutationId: "mutation-a",
      _syncUpdatedAt: "2026-12-15T00:00:00.000Z",
      _syncClient: "client-a",
      _syncDeleted: false,
      _hlc: { wall: 3, counter: 0, clientId: "client-a" },
    };
    const metadataOnlyChange = {
      ...before,
      id: 7,
      _syncVersion: 4,
      _syncMutationId: "mutation-b",
      _syncUpdatedAt: "2026-12-15T01:00:00.000Z",
      _syncClient: "client-b",
      _hlc: { wall: 4, counter: 0, clientId: "client-b" },
    };
    const businessChange = {
      ...metadataOnlyChange,
      notes: "Blue cotton polo",
    };

    assert.equal(
      context._localDataValue(before),
      context._localDataValue(metadataOnlyChange),
    );
    assert.notEqual(
      context._localDataValue(before),
      context._localDataValue(businessChange),
    );
  }
});

test("manual force push drains only the durable outbox", () => {
  for (const source of [engineSource]) {
    const forcePush = extractFunction(source, "forcePushToFirebase");
    assert.doesNotMatch(forcePush, /deduplicateSales\(/);
    assert.match(forcePush, /processSyncQueue\(true\)/);
  }
});

test("background push resume progress includes the resumed completed count", () => {
  for (const source of [serviceWorkerSource]) {
    assert.match(
      source,
      /done:\s*resumeDone\s*\+\s*processed\s*\+\s*1/,
    );
  }
});

test("service-worker activation removes only older app caches", async () => {
  const handlers = {};
  const deletedCaches = [];
  let claimed = false;
  const context = vm.createContext({
    URL,
    caches: {
      keys: async () => ["mandela-old", "firebase-sdk-v1", "unrelated-cache"],
      delete: async (name) => {
        deletedCaches.push(name);
      },
    },
    self: {
      location: { href: "https://shop.example/sw.js" },
      addEventListener: (type, handler) => {
        handlers[type] = handler;
      },
      clients: {
        claim() {
          claimed = true;
        },
        matchAll: async () => [],
      },
      crypto: { randomUUID: () => "worker-id" },
    },
  });
  vm.runInContext(serviceWorkerSource, context);

  let activation;
  handlers.activate({ waitUntil: (promise) => (activation = promise) });
  await activation;

  assert.deepEqual(deletedCaches, ["mandela-old"]);
  assert.equal(claimed, true);
});

test("background queue compaction uses HLC before local creation time", async () => {
  const queueEntries = [
    {
      id: 1,
      collection: "items",
      recordKey: "itm_12_std",
      operation: "upsert",
      payload: {
        fbId: "itm_12_std",
        qty: 2,
        _syncVersion: 10,
        _hlc: { wall: 10, counter: 2, clientId: "newer" },
      },
      createdAt: 1,
      status: "pending",
    },
    {
      id: 2,
      collection: "items",
      recordKey: "itm_12_std",
      operation: "upsert",
      payload: {
        fbId: "itm_12_std",
        qty: 1,
        _syncVersion: 10,
        _hlc: { wall: 10, counter: 1, clientId: "older" },
      },
      createdAt: 2,
      status: "pending",
    },
  ];
  const indexedDb = createIndexedDb(queueEntries);
  let uploadedPayload;
  const context = createOutboxContext(
    async (_url, options) => {
      if (options.method === "GET") {
        return {
          ok: false,
          status: 404,
          statusText: "Not Found",
          text: async () => "Document does not exist",
        };
      }
      uploadedPayload = JSON.parse(options.body);
      return { ok: true };
    },
    indexedDb,
  );

  await context.syncBackgroundOutbox("production");

  assert.equal(
    uploadedPayload.writes[0].update.fields.qty.integerValue,
    "2",
    "the HLC-newer mutation must win even when it has an older createdAt",
  );
  assert.equal(indexedDb.queue.size, 0);
});

test("failed dead-letter archival does not silently discard a sync entry", async () => {
  const archive = extractFunction(engineSource, "_moveQueueEntryToDeadLetter");
  const missingStoreContext = vm.createContext({
    db: { objectStoreNames: { contains: () => false } },
    Date,
  });
  vm.runInContext(archive, missingStoreContext);
  await assert.rejects(
    missingStoreContext._moveQueueEntryToDeadLetter({ id: 1 }, "failed"),
    /dead-letter store is unavailable/,
  );

  const failedWriteContext = vm.createContext({
    db: { objectStoreNames: { contains: () => true } },
    dbAdd: async () => {
      throw new Error("quota exceeded");
    },
    Date,
  });
  vm.runInContext(archive, failedWriteContext);
  await assert.rejects(
    failedWriteContext._moveQueueEntryToDeadLetter({ id: 1 }, "failed"),
    /quota exceeded/,
  );
});

test("queue replacement persists the new mutation before pruning the old one", () => {
  for (const [name, source] of [
    ["production", engineSource],
  ]) {
    const queueSync = extractFunction(source, "_queueSyncUnlocked");
    const write = queueSync.indexOf('tx.objectStore("sync_queue").add(');
    const transactionWait = queueSync.indexOf(
      "await new Promise((resolve, reject) =>",
      write,
    );
    const prune = queueSync.indexOf(
      'await dbDelete("sync_queue", pending.id)',
      write,
    );

    assert.ok(write >= 0, `${name}: new queue entry write exists`);
    assert.ok(transactionWait > write, `${name}: wait for the queue transaction`);
    assert.ok(prune > transactionWait, `${name}: prune only after durable write`);
  }
});

test("force push does not report success while another process owns the lease", async () => {
  const context = vm.createContext({
    fbReady: true,
    fbDb: {},
    processSyncQueue: async () => ({
      processed: 0,
      failed: 0,
      busy: true,
    }),
    toast() {},
  });
  vm.runInContext(
    extractFunction(engineSource, "forcePushToFirebase"),
    context,
  );

  await assert.rejects(
    context.forcePushToFirebase(true),
    /Another sync process is active/,
  );
});

test("in the background, Staging never uses the project of the live shop", async () => {
  for (const saved of [null, { apiKey: "live-key", projectId: "live-project" }]) {
    const store = createIndexedDb([{ id: 1, collection: "items", recordKey: "itm_1", operation: "upsert", payload: { fbId: "itm_1" }, createdAt: 1, status: "pending" }]);
    if (saved) store.metadata.set("cloud_project", { key: "cloud_project", ...saved });
    else store.metadata.delete("cloud_project");
    const requests = [];
    const context = createOutboxContext(async (url) => (requests.push(url), { ok: true }), store);
    await context.syncBackgroundOutbox("staging");
    assert.deepEqual(requests, []);
    assert.equal(store.queue.size, 1, "the change waits");
  }
});
