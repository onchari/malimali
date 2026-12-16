const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const serviceWorkerSource = fs.readFileSync(
  path.resolve(__dirname, "..", "sw.js"),
  "utf8",
);
const appSource = fs.readFileSync(
  path.resolve(__dirname, "..", "app.js"),
  "utf8",
);
const staging2AppSource = fs.readFileSync(
  path.resolve(__dirname, "..", "staging2", "app.js"),
  "utf8",
);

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
      extractFunction(serviceWorkerSource, "firestoreRestValue"),
      extractFunction(serviceWorkerSource, "writeBackgroundSyncDocument"),
    ].join("\n"),
    context,
  );
  return context;
}

function createIndexedDb(queueEntries) {
  const queue = new Map(queueEntries.map((entry) => [entry.id, entry]));
  const metadata = new Map();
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
              setTimeout(() => transaction.oncomplete(), 0);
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
            setTimeout(() => transaction.oncomplete(), 0);
          },
          delete(key) {
            store.delete(key);
            setTimeout(() => transaction.oncomplete(), 0);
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
      apiKey: "test-key",
      projectId: "test-project",
    },
    BACKGROUND_SYNC_ENVIRONMENTS: {
      production: { database: "InventoryApp", collectionPrefix: "" },
      staging: {
        database: "InventoryApp_staging",
        collectionPrefix: "stage_",
      },
      staging2: {
        database: "InventoryApp_staging2",
        collectionPrefix: "stage2_",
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
      extractFunction(serviceWorkerSource, "acquireBackgroundSyncLease"),
      extractFunction(serviceWorkerSource, "releaseBackgroundSyncLease"),
      extractFunction(serviceWorkerSource, "firestoreRestValue"),
      extractFunction(serviceWorkerSource, "writeBackgroundSyncDocument"),
      extractFunction(serviceWorkerSource, "syncBackgroundOutbox"),
    ].join("\n"),
    context,
  );
  return context;
}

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
  let request;
  const context = createBackgroundSyncContext(async (url, options) => {
    request = { url, options };
    return { ok: true };
  });
  await context.writeBackgroundSyncDocument("stage_items", "itm_12_std", {
    fbId: "itm_12_std",
  });

  assert.match(request.url, /databases\/\(default\)\/documents\/stage_items\/itm_12_std/);
  assert.match(request.url, /[?&]key=test-key$/);
  assert.equal(request.options.method, "PATCH");
  assert.deepEqual(JSON.parse(request.options.body), {
    fields: { fbId: { stringValue: "itm_12_std" } },
  });

  const rejected = createBackgroundSyncContext(async () => ({
    ok: false,
    status: 403,
    statusText: "Forbidden",
    text: async () => "Permission denied",
  }));
  await assert.rejects(
    rejected.writeBackgroundSyncDocument("items", "itm_12_std", {
      fbId: "itm_12_std",
    }),
    /Firestore background upload failed \(403\): Permission denied/,
  );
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
    async (url) => {
      requests.push(url);
      return { ok: true };
    },
    successDb,
  );
  await successContext.syncBackgroundOutbox("staging2");
  assert.equal(successDb.queue.size, 0);
  assert.match(requests[0], /documents\/stage2_items\/itm_12_std/);
  assert.equal(successDb.metadata.has("lease"), false);

  const failedDb = createIndexedDb([{ ...queueEntry }]);
  const failedContext = createOutboxContext(
    async () => ({
      ok: false,
      status: 503,
      statusText: "Unavailable",
      text: async () => "Temporary failure",
    }),
    failedDb,
  );
  await assert.rejects(
    failedContext.syncBackgroundOutbox("staging2"),
    /Firestore background upload failed \(503\): Temporary failure/,
  );
  assert.equal(failedDb.queue.get(1).status, "pending");
  assert.match(failedDb.queue.get(1).lastError, /503/);
  assert.equal(failedDb.metadata.has("lease"), false);
});

test("local sync signature ignores id and sync metadata only", () => {
  for (const source of [appSource, staging2AppSource]) {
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
  for (const source of [appSource, staging2AppSource]) {
    const forcePush = extractFunction(source, "forcePushToFirebase");
    assert.doesNotMatch(forcePush, /deduplicateSales\(/);
    assert.match(forcePush, /processSyncQueue\(true\)/);
  }
});
