const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const stockLedgerSource = fs.readFileSync(
  path.join(__dirname, "..", "Inventory", "stock-ledger.js"),
  "utf8",
);

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Expected ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", start));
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
      return source.slice(start, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function createDatabase(seed) {
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const liveStores = new Map();
  const sequences = new Map();
  for (const [name, records] of Object.entries(seed)) {
    const store = new Map();
    records.forEach((record) => {
      const key = name === "sync_meta" ? record.key : record.id;
      store.set(key, clone(record));
    });
    liveStores.set(name, store);
    sequences.set(
      name,
      Math.max(0, ...records.map((record) => Number(record.id) || 0)) + 1,
    );
  }

  const db = {
    objectStoreNames: {
      contains(name) {
        return liveStores.has(name);
      },
    },
    transaction(storeNames) {
      const staged = new Map();
      storeNames.forEach((name) => {
        staged.set(
          name,
          new Map(
            Array.from(liveStores.get(name), ([key, value]) => [
              key,
              clone(value),
            ]),
          ),
        );
      });
      const nextSequences = new Map(sequences);
      let pending = 0;
      let aborted = false;
      let abortNotified = false;
      let completionNotified = false;
      const tx = {
        objectStore(name) {
          const store = staged.get(name);
          const run = (operation) => {
            const request = {};
            pending += 1;
            queueMicrotask(() => {
              if (!aborted) {
                try {
                  request.result = operation();
                  if (request.onsuccess)
                    request.onsuccess({ target: request });
                } catch (error) {
                  request.error = error;
                  aborted = true;
                  if (tx.onerror) tx.onerror({ target: { error } });
                  notifyAbort(error);
                }
              }
              pending -= 1;
              queueMicrotask(() => {
                if (
                  !aborted &&
                  !completionNotified &&
                  pending === 0 &&
                  tx.oncomplete
                ) {
                  completionNotified = true;
                  for (const [storeName, records] of staged)
                    liveStores.set(storeName, records);
                  sequences.clear();
                  nextSequences.forEach((value, key) =>
                    sequences.set(key, value),
                  );
                  tx.oncomplete();
                }
              });
            });
            return request;
          };
          const write = (record, adding) =>
            run(() => {
              const stored = clone(record);
              const keyField = name === "sync_meta" ? "key" : "id";
              if (stored[keyField] == null && name !== "stock_moves") {
                stored[keyField] = nextSequences.get(name) || 1;
                nextSequences.set(name, stored[keyField] + 1);
                record[keyField] = stored[keyField];
              }
              const key = stored[keyField];
              if (adding && store.has(key)) throw new Error("ConstraintError");
              if (name === "shoe_sizes") {
                const duplicate = Array.from(store.values()).some(
                  (current) =>
                    current.codeSize === stored.codeSize &&
                    current.id !== stored.id,
                );
                if (duplicate) throw new Error("ConstraintError");
              }
              store.set(key, stored);
              return key;
            });
          return {
            add(record) {
              return write(record, true);
            },
            put(record) {
              return write(record, false);
            },
            get(key) {
              return run(() => {
                const value = store.get(key);
                return value === undefined ? undefined : clone(value);
              });
            },
          };
        },
        abort() {
          aborted = true;
          notifyAbort(new Error("Transaction aborted"));
        },
      };
      function notifyAbort(error) {
        if (abortNotified) return;
        abortNotified = true;
        queueMicrotask(() => {
          tx.error = error;
          if (tx.onabort) tx.onabort();
        });
      }
      return tx;
    },
  };
  return { db, liveStores };
}

function createContext(seed) {
  const { db, liveStores } = createDatabase(seed);
  const changedCollections = [];
  let uuid = 0;
  const context = vm.createContext({
    db,
    _dbReady: () => true,
    _syncOutboxEnabled: () => true,
    _syncWriteContext: 0,
    _syncClock: 0,
    _syncUuid: () => `mutation-${++uuid}`,
    _syncClient: () => "test-client",
    _prepareSyncRecord(store, record) {
      record.fbId ||= `${store}:${record.id || record.codeSize || "new"}`;
      return record;
    },
    _queueRecord(store, record, operation, clock, now) {
      return {
        collection: store,
        recordKey: record.fbId,
        operation,
        payload: { ...record },
        clock,
        now,
      };
    },
    _stockMoveId({ reason, refId, itemId, sizeId }) {
      return `${reason}:${refId}:${itemId}:${sizeId}`;
    },
    _nextHlc: () => ({ wall: 1, counter: 1, clientId: "test-client" }),
    _notifySyncLocalChange: (store) => changedCollections.push(store),
    console,
    Promise,
    Map,
    Set,
    Number,
    String,
    Math,
    Date,
    Error,
  });
  vm.runInContext(
    extractFunction(stockLedgerSource, "persistFootwearMutationAtomically"),
    context,
  );
  return { context, liveStores, changedCollections };
}

test("footwear item, sizes, stock ledger, and outbox commit together", async () => {
  const { context, liveStores, changedCollections } = createContext({
    items: [{ id: 1, code: "SHOE-1", qty: 2 }],
    shoe_sizes: [{ id: 10, itemId: 1, itemCode: "SHOE-1", size: 38, codeSize: "SHOE-1_38", qty: 2 }],
    stock_moves: [],
    sync_queue: [],
    sync_meta: [{ key: "state", clock: 4, clientId: "test-client" }],
  });

  const item = { id: 1, code: "SHOE-1", qty: 5 };
  const existingSize = {
    id: 10,
    itemId: 1,
    itemCode: "SHOE-1",
    size: 38,
    codeSize: "SHOE-1_38",
    qty: 3,
  };
  const addedSize = {
    itemId: 1,
    itemCode: "SHOE-1",
    size: 39,
    codeSize: "SHOE-1_39",
    qty: 2,
  };

  await context.persistFootwearMutationAtomically({
    item,
    sizes: [existingSize, addedSize],
    stockDeltas: [
      { codeSize: "SHOE-1_38", delta: 1, reason: "receive", refId: "restock-1" },
      { codeSize: "SHOE-1_39", delta: 2, reason: "receive", refId: "restock-2" },
    ],
    actor: "onchari",
  });

  assert.equal(liveStores.get("items").get(1).qty, 5);
  assert.equal(liveStores.get("shoe_sizes").get(10).qty, 3);
  assert.equal(liveStores.get("shoe_sizes").get(11).qty, 2);
  assert.equal(liveStores.get("stock_moves").size, 2);
  assert.equal(liveStores.get("sync_queue").size, 5);
  assert.equal(liveStores.get("sync_meta").get("state").clock, 9);
  assert.deepEqual(changedCollections, ["items", "shoe_sizes", "stock_moves"]);
});

test("a footwear size constraint failure rolls back every related write", async () => {
  const { context, liveStores } = createContext({
    items: [{ id: 1, code: "SHOE-1", qty: 2 }],
    shoe_sizes: [{ id: 10, itemId: 1, itemCode: "SHOE-1", size: 38, codeSize: "SHOE-1_38", qty: 2 }],
    stock_moves: [],
    sync_queue: [],
    sync_meta: [{ key: "state", clock: 4, clientId: "test-client" }],
  });

  await assert.rejects(
    context.persistFootwearMutationAtomically({
      item: { id: 1, code: "SHOE-1", qty: 9 },
      sizes: [{
        itemId: 1,
        itemCode: "SHOE-1",
        size: 38,
        codeSize: "SHOE-1_38",
        qty: 9,
      }],
      stockDeltas: [
        { codeSize: "SHOE-1_38", delta: 7, reason: "receive", refId: "restock-failed" },
      ],
    }),
    /ConstraintError|aborted/i,
  );

  assert.equal(liveStores.get("items").get(1).qty, 2);
  assert.equal(liveStores.get("shoe_sizes").get(10).qty, 2);
  assert.equal(liveStores.get("stock_moves").size, 0);
  assert.equal(liveStores.get("sync_queue").size, 0);
  assert.equal(liveStores.get("sync_meta").get("state").clock, 4);
});
