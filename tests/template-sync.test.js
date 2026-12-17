const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const StockReconciliation = require("../stock-reconciliation.js");

const syncSource = fs.readFileSync(
  path.join(__dirname, "..", "dreams-pos-main", "malimali-sync.js"),
  "utf8",
);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function createHarness(options) {
  const settings = options || {};
  const storeNames = [
    "items", "customers", "shoe_sizes", "sales", "finances",
    "business_days", "wishlist", "purchase_budgets", "stock_moves",
    "customer_txns", "sync_queue", "sync_meta", "sync_dead_letters",
    "sync_sessions", "sync_events",
  ];
  const stores = new Map(storeNames.map((name) => [name, new Map()]));
  const sequences = new Map();
  const syncable = new Set([
    "items", "customers", "shoe_sizes", "sales", "finances",
    "business_days", "wishlist", "purchase_budgets", "stock_moves",
    "customer_txns",
  ]);
  const keyField = (name) => name === "sync_meta" ? "key" : "id";
  const serializeKey = (key) => String(key);
  const initialItem = {
    id: 1,
    code: "ALPHA",
    name: "Alpha",
    qty: 9,
    fbId: "itm_alpha_std",
    _syncVersion: 3,
    _syncClient: "local",
    _syncUpdatedAt: "2026-01-03T00:00:00.000Z",
    _hlc: { wall: 300, counter: 0, clientId: "local" },
  };
  stores.get("items").set("1", initialItem);
  stores.get("sync_meta").set("state", {
    key: "state",
    clock: 3,
    clientId: "local",
    hlc: { wall: 300, counter: 0, clientId: "local" },
  });
  if (settings.conflictDeadLetter) {
    const deadLetter = Object.assign({
      id: 7,
      collection: "items",
      recordKey: "itm_alpha_std",
      operation: "upsert",
      payload: {
        fbId: "itm_alpha_std",
        code: "ALPHA",
        name: "Alpha",
        qty: 5,
        _syncSchemaVersion: 1,
        _syncVersion: 2,
        _syncClient: "local",
        _syncUpdatedAt: "2026-01-02T00:00:00.000Z",
        _hlc: { wall: 200, counter: 0, clientId: "local" },
      },
      failedAt: "2026-01-04T00:00:00.000Z",
      errorCategory: "sync-conflict",
      error: "A newer remote record superseded this queued local write.",
    }, settings.conflictDeadLetter);
    stores.get("sync_dead_letters").set(String(deadLetter.id), deadLetter);
    sequences.set("sync_dead_letters", Number(deadLetter.id) || 0);
  }
  if (settings.firstSyncCompleted) {
    stores.get("sync_meta").set("first_sync:staging", {
      key: "first_sync:staging",
      status: "completed",
      environment: "staging",
    });
  }
  if (!settings.firstSyncCompleted) stores.get("sync_queue").set("1", {
    id: 1,
    opId: "stale-op",
    collection: "items",
    recordKey: "itm_alpha_std",
    operation: "upsert",
    payload: {
      fbId: "itm_alpha_std",
      code: "ALPHA",
      name: "Alpha",
      qty: 5,
      _syncSchemaVersion: 1,
      _syncVersion: 2,
      _syncClient: "local",
      _syncUpdatedAt: "2026-01-02T00:00:00.000Z",
      _hlc: { wall: 200, counter: 0, clientId: "local" },
      _syncMutationId: "old-mutation",
    },
    status: "pending",
    createdAt: 1,
  });
  if (!settings.firstSyncCompleted) sequences.set("sync_queue", 1);

  function makeTransaction(database, suppressSync) {
    function save(name, record, insertOnly) {
      const field = keyField(name);
      const saved = clone(record);
      let key = saved[field];
      if (key == null && name !== "sync_meta") {
        key = (sequences.get(name) || 0) + 1;
        sequences.set(name, key);
        saved[field] = key;
      }
      if (key == null) throw new Error("Missing record key for " + name);

      if (syncable.has(name) && !suppressSync) {
        const identity = saved.fbId || (name === "items"
          ? "itm_" + String(saved.code || "").toLowerCase() + "_std"
          : String(saved.id));
        const meta = database.get("sync_meta").get("state") || {
          key: "state", clock: 0, hlc: { wall: 0, counter: 0, clientId: "local" },
        };
        const version = Math.max(Number(meta.clock) || 0, Number(saved._syncVersion) || 0) + 1;
        const mutationId = "mutation-" + version;
        saved.fbId = identity;
        saved._syncVersion = version;
        saved._syncClient = "local";
        saved._syncUpdatedAt = new Date().toISOString();
        saved._syncDeleted = false;
        saved._syncMutationId = mutationId;
        saved._syncSchemaVersion = 1;
        saved._hlc = { wall: version * 100, counter: 0, clientId: "local" };
        database.get(name).set(serializeKey(key), saved);
        for (const [queueKey, entry] of database.get("sync_queue")) {
          if (entry.collection === name && entry.recordKey === identity &&
            ["pending", "retry"].includes(entry.status || "pending")) {
            database.get("sync_queue").delete(queueKey);
          }
        }
        const payload = clone(saved);
        delete payload.id;
        const queueId = (sequences.get("sync_queue") || 0) + 1;
        sequences.set("sync_queue", queueId);
        database.get("sync_queue").set(String(queueId), {
          id: queueId,
          opId: mutationId + ":" + version,
          collection: name,
          recordKey: identity,
          operation: "upsert",
          payload,
          createdAt: Date.now(),
          nextAttemptAt: 0,
          attempts: 0,
          status: "pending",
        });
        database.get("sync_meta").set("state", {
          key: "state",
          clock: version,
          clientId: "local",
          hlc: saved._hlc,
        });
      } else {
        database.get(name).set(serializeKey(key), saved);
      }
      return key;
    }

    return {
      getAll(name) {
        return Array.from(database.get(name).values()).map(clone);
      },
      get(name, key) {
        return clone(database.get(name).get(serializeKey(key)));
      },
      add(name, record) {
        return save(name, record, true);
      },
      put(name, record) {
        return save(name, record, false);
      },
      delete(name, key) {
        database.get(name).delete(serializeKey(key));
      },
    };
  }

  const sqlite = {
    async initialize() {
      return { environment: "staging" };
    },
    async getAll(name) {
      return Array.from(stores.get(name).values()).map(clone);
    },
    async get(name, key) {
      return clone(stores.get(name).get(serializeKey(key)));
    },
    async add(name, record) {
      let key;
      await this.runStoreTransaction((tx) => { key = tx.add(name, record); });
      return key;
    },
    async put(name, record) {
      let key;
      await this.runStoreTransaction((tx) => { key = tx.put(name, record); });
      return key;
    },
    async runStoreTransaction(callback, options) {
      const working = new Map(Array.from(stores.entries()).map(([name, records]) => [
        name,
        new Map(Array.from(records.entries()).map(([key, record]) => [key, clone(record)])),
      ]));
      const tx = makeTransaction(working, options && options.suppressSync === true);
      const result = callback(tx);
      for (const [name, records] of working) stores.set(name, records);
      return result;
    },
  };

  const cloud = new Map();
  cloud.set("stage_items", new Map([["itm_alpha_std", settings.remoteTombstone ? {
    fbId: "itm_alpha_std",
    _syncDeleted: true,
    _syncSchemaVersion: 1,
    _syncVersion: 2,
    _syncClient: "remote",
    _syncUpdatedAt: "2026-01-02T00:00:00.000Z",
    _hlc: { wall: 200, counter: 0, clientId: "remote" },
  } : {
    fbId: "itm_alpha_std",
    code: "ALPHA",
    name: "Alpha",
    qty: 4,
    _syncSchemaVersion: 1,
    _syncVersion: 1,
    _syncClient: "remote",
    _syncUpdatedAt: "2026-01-01T00:00:00.000Z",
    _hlc: { wall: 100, counter: 0, clientId: "remote" },
  }]]));
  if (settings.remoteShoeSize) {
    cloud.set("stage_shoe_sizes", new Map([["sz_orphan_41", {
      codeSize: "MISSING_41",
      itemCode: "MISSING",
      size: "41",
      qty: 1,
      _syncSchemaVersion: 1,
      _syncVersion: 1,
      _syncClient: "remote",
      _syncUpdatedAt: "2026-01-01T00:00:00.000Z",
      _hlc: { wall: 100, counter: 0, clientId: "remote" },
    }]]));
  }
  if (settings.remoteCustomerTransaction) {
    cloud.set("stage_customer_txns", new Map([["txn_orphan_1", {
      customerId: "missing-customer",
      amount: 25,
      _syncSchemaVersion: 1,
      _syncVersion: 1,
      _syncClient: "remote",
      _syncUpdatedAt: "2026-01-01T00:00:00.000Z",
      _hlc: { wall: 100, counter: 0, clientId: "remote" },
    }]]));
  }
  if (settings.remoteStockMove) {
    cloud.set("stage_stock_moves", new Map([["move_alpha_1", {
      itemCode: "ALPHA",
      delta: 5,
      _syncSchemaVersion: 1,
      _syncVersion: 1,
      _syncClient: "remote",
      _syncUpdatedAt: "2026-01-01T00:00:00.000Z",
      _hlc: { wall: 100, counter: 0, clientId: "remote" },
    }]]));
  }
  const imports = {
    getApps() { return []; },
    initializeApp(config, name) { return { name }; },
    getFirestore() { return {}; },
    collection(database, name) { return { name }; },
    documentId() { return "__name__"; },
    where(field, operator, value) { return { type: "where", field, operator, value }; },
    orderBy(field) { return { type: "order", field }; },
    limit(count) { return { type: "limit", count }; },
    startAfter(snapshot) { return { type: "after", id: snapshot.id }; },
    query(reference, ...clauses) { return { reference, clauses }; },
    async getDocs(query) {
      const records = cloud.get(query.reference.name) || new Map();
      let docs = Array.from(records.entries()).map(([id, value]) => ({
        id,
        data() { return clone(value); },
      }));
      const where = query.clauses.find((clause) => clause.type === "where");
      if (where) docs = docs.filter((doc) =>
        String(doc.data()[where.field] || "") >= String(where.value));
      const order = query.clauses.find((clause) => clause.type === "order");
      if (order) docs.sort((left, right) =>
        String(left.id).localeCompare(String(right.id)));
      const after = query.clauses.find((clause) => clause.type === "after");
      if (after) docs = docs.filter((doc) => doc.id > after.id);
      const pageSize = query.clauses.find((clause) => clause.type === "limit");
      if (pageSize) docs = docs.slice(0, pageSize.count);
      return { docs };
    },
    doc(database, collection, id) { return { collection, id }; },
    async runTransaction(database, callback) {
      const writes = [];
      const transaction = {
        async get(reference) {
          const records = cloud.get(reference.collection) || new Map();
          const data = records.get(reference.id);
          return {
            exists() { return data !== undefined; },
            data() { return clone(data); },
          };
        },
        set(reference, record) {
          writes.push({ reference, record: clone(record) });
        },
      };
      const result = await callback(transaction);
      writes.forEach(({ reference, record }) => {
        if (!cloud.has(reference.collection)) cloud.set(reference.collection, new Map());
        cloud.get(reference.collection).set(reference.id, record);
      });
      return result;
    },
  };
  const sessionKeysRead = [];
  const listeners = {};
  const window = {
    MaliMaliSQLite: sqlite,
    StockReconciliation,
    _fbImports: imports,
    navigator: {
      onLine: true,
      locks: { request(name, options, callback) { return callback(); } },
    },
    location: Object.assign({
      hostname: "malimali.example",
      pathname: "/dreams-pos-main/",
    }, settings.pageLocation || {}),
    localStorage: {
      getItem(key) {
        sessionKeysRead.push(key);
        return key === settings.sessionKey ? "session" : null;
      },
    },
    console,
    addEventListener(name, callback) { listeners[name] = callback; },
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
    dispatchEvent() {},
    CustomEvent: function CustomEvent() {},
    crypto: { randomUUID() { return "test-uuid"; } },
  };
  vm.runInNewContext(syncSource, { window, console });
  return { window, stores, cloud, sessionKeysRead, listeners };
}

test("First Sync replaces a stale queued mutation with newer local data", async () => {
  const { window, stores, cloud } = createHarness();

  const state = await window.MaliMaliSync.startFirstSync();

  assert.equal(state.status, "completed");
  assert.equal(cloud.get("stage_items").get("itm_alpha_std").qty, 9);
  assert.equal(stores.get("items").get("1").qty, 9);
  assert.equal(stores.get("sync_queue").size, 0);
});

test("normal sync republishes newer local data after a remote tombstone", async () => {
  const { window, stores, cloud } = createHarness({
    firstSyncCompleted: true,
    remoteTombstone: true,
  });

  await window.MaliMaliSync.syncNow();

  assert.equal(cloud.get("stage_items").get("itm_alpha_std")._syncDeleted, false);
  assert.equal(cloud.get("stage_items").get("itm_alpha_std").qty, 9);
  assert.equal(stores.get("items").get("1").qty, 9);
  assert.equal(stores.get("sync_queue").size, 0);
});

test("sync validation blocks cursor advancement when pulled relationships are orphaned", async () => {
  const { window, stores } = createHarness({
    firstSyncCompleted: true,
    remoteShoeSize: true,
    remoteCustomerTransaction: true,
  });

  await assert.rejects(
    window.MaliMaliSync.syncNow(),
    /Sync validation failed: shoe_sizes has 1 missing item link\(s\); customer_txns has 1 missing customer link\(s\)/,
  );
  assert.equal(stores.get("sync_meta").has("cursor:staging:items"), false);
  assert.equal(stores.get("sync_meta").has("cursor:staging:shoe_sizes"), false);
  const report = stores.get("sync_meta").get("validation_report:staging");
  assert.equal(report.orphanShoeSizes, 1);
  assert.equal(report.orphanCustomerTransactions, 1);
});

test("sync reports stock-ledger drift without changing inventory quantities", async () => {
  const { window, stores } = createHarness({
    firstSyncCompleted: true,
    remoteStockMove: true,
  });

  await window.MaliMaliSync.syncNow();

  const report = stores.get("sync_meta").get("validation_report:staging");
  assert.equal(report.stockLedger.driftCount, 1);
  assert.equal(report.stockLedger.findings[0].delta, -4);
  assert.equal(stores.get("items").get("1").qty, 9);
  assert.ok(stores.get("sync_meta").has("cursor:staging:stock_moves"));
});

test("staging automatic sync checks the staging-specific login session", () => {
  const { sessionKeysRead, listeners } = createHarness({
    pageLocation: {
      hostname: "onchari.github.io",
      pathname: "/malimali/staging/index.html",
    },
    sessionKey: "mg_session_staging",
  });

  listeners["malimali-local-change"]();

  assert.deepEqual(sessionKeysRead, ["mg_session_staging"]);
});

test("sync status exposes unresolved conflicts without exposing payloads", async () => {
  const { window } = createHarness({
    firstSyncCompleted: true,
    conflictDeadLetter: true,
  });

  const status = await window.MaliMaliSync.getStatus();

  assert.equal(status.conflicts.length, 1);
  assert.equal(status.conflicts[0].recordKey, "itm_alpha_std");
  assert.equal(status.conflicts[0].canRestoreLocal, true);
  assert.equal(Object.prototype.hasOwnProperty.call(status.conflicts[0], "payload"), false);
});

test("restoring an archived local conflict atomically requeues its upsert", async () => {
  const { window, stores } = createHarness({
    firstSyncCompleted: true,
    conflictDeadLetter: true,
  });

  await window.MaliMaliSync.resolveConflict(7, "restore-local");

  assert.equal(stores.get("sync_dead_letters").size, 0);
  assert.equal(stores.get("items").get("1").qty, 5);
  assert.equal(stores.get("items").get("1").id, 1);
  const queued = Array.from(stores.get("sync_queue").values());
  assert.equal(queued.length, 1);
  assert.equal(queued[0].payload.qty, 5);
  assert.equal(queued[0].operation, "upsert");
});

test("dismissing a sync conflict keeps current local data and does not enqueue a write", async () => {
  const { window, stores } = createHarness({
    firstSyncCompleted: true,
    conflictDeadLetter: true,
  });

  await window.MaliMaliSync.resolveConflict("7", "dismiss");

  assert.equal(stores.get("sync_dead_letters").size, 0);
  assert.equal(stores.get("items").get("1").qty, 9);
  assert.equal(stores.get("sync_queue").size, 0);
});

test("sync conflict actions reject validation dead letters and delete restores", async () => {
  const { window, stores } = createHarness({
    firstSyncCompleted: true,
    conflictDeadLetter: {
      errorCategory: "validation",
    },
  });

  await assert.rejects(
    window.MaliMaliSync.resolveConflict(7, "dismiss"),
    /no longer available/,
  );
  assert.equal(stores.get("sync_dead_letters").size, 1);

  const deleteConflict = createHarness({
    firstSyncCompleted: true,
    conflictDeadLetter: {
      operation: "delete",
      payload: {
        fbId: "itm_alpha_std",
        _syncDeleted: true,
        _syncSchemaVersion: 1,
        _syncVersion: 4,
      },
    },
  });
  const status = await deleteConflict.window.MaliMaliSync.getStatus();
  assert.equal(status.conflicts[0].canRestoreLocal, false);
  await assert.rejects(
    deleteConflict.window.MaliMaliSync.resolveConflict(7, "restore-local"),
    /cannot restore a local upsert/,
  );
  assert.equal(deleteConflict.stores.get("sync_dead_letters").size, 1);
});
