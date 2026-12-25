const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const initSqlJs = require("../dreams-pos-main/assets/js/sql-wasm.js");

const rootPath = path.resolve(__dirname, "..");
const sqliteSource = fs.readFileSync(
  path.join(rootPath, "dreams-pos-main", "malimali-sqlite.js"),
  "utf8",
);

test("SQLite imports legacy records and supports atomic store operations", async () => {
  const files = new Map();
  const sqliteFile = {
    async getFileHandle(name, options) {
      if (!files.has(name) && !(options && options.create)) {
        const error = new Error("File not found");
        error.name = "NotFoundError";
        throw error;
      }
      if (!files.has(name)) files.set(name, new Uint8Array());
      return {
        async getFile() {
          const bytes = files.get(name);
          return { async arrayBuffer() { return bytes.slice().buffer; } };
        },
        async createWritable() {
          return {
            async write(bytes) { files.set(name, new Uint8Array(bytes)); },
            async close() {},
          };
        },
      };
    },
  };
  const sourceRecords = {
    items: [
      { id: 4, name: "Shirt", qty: 6 },
      { id: 7, name: "Shoes", qty: 3 },
    ],
    photos: [{ key: "item_4", dataUrl: "data:image/png;base64,AA==" }],
  };
  const indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = {
          objectStoreNames: Object.keys(sourceRecords),
          close() {},
          transaction(storeNames) {
            const transaction = {
              objectStore(storeName) {
                return {
                  getAllKeys() {
                    const request = {};
                    setTimeout(() => {
                      request.result = sourceRecords[storeName].map(
                        (record) => record.id ?? record.key,
                      );
                      request.onsuccess();
                    }, 0);
                    return request;
                  },
                  getAll() {
                    const request = {};
                    setTimeout(() => {
                      request.result = sourceRecords[storeName];
                      request.onsuccess();
                    }, 0);
                    return request;
                  },
                };
              },
            };
            setTimeout(() => transaction.oncomplete(), 10);
            return transaction;
          },
        };
        request.onsuccess();
      });
      return request;
    },
  };
  const localStorage = {
    length: 0,
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    key() { return null; },
  };
  const window = {
    location: { hostname: "malimali.example", pathname: "/dreams-pos-main/" },
    localStorage,
    indexedDB,
    navigator: {
      locks: { request(name, options, callback) { return callback(); } },
      storage: { async getDirectory() { return sqliteFile; } },
    },
    URL,
    Blob,
    addEventListener() {},
    initSqlJs() {
      return initSqlJs({
        locateFile(name) {
          return path.join(rootPath, "dreams-pos-main", "assets", "js", name);
        },
      });
    },
  };
  global.window = window;
  global.document = {
    baseURI: pathToFileURL(
      path.join(rootPath, "dreams-pos-main", "index.html"),
    ).toString(),
  };
  vm.runInThisContext(sqliteSource, { filename: "malimali-sqlite.js" });

  try {
    const api = window.MaliMaliSQLite;
    const initialized = await api.initialize();
    assert.equal(initialized.importedRecords, 3);
    assert.equal(initialized.operationalRecords, 3);
    assert.deepEqual(
      (await api.getAll("items")).map((item) => item.id),
      [4, 7],
    );
    assert.equal((await api.get("photos", "item_4")).key, "item_4");
    assert.equal((await api.getAll("sync_queue")).length, 0);

    const id = await api.add("items", { name: "Hat", qty: 2 });
    assert.equal(id, 8);
    await api.put("items", { id, name: "Hat", qty: 5 });
    assert.equal((await api.get("items", id)).qty, 5);
    let queue = await api.getAll("sync_queue");
    assert.equal(queue.length, 1);
    assert.equal(queue[0].operation, "upsert");
    assert.equal(queue[0].payload.qty, 5);
    assert.equal(queue[0].payload._syncSchemaVersion, 1);

    await api.runStoreTransaction((stores) => {
      stores.put("items", { id, name: "Remote update", qty: 7 });
    }, { suppressSync: true });
    assert.equal((await api.getAll("sync_queue")).length, 1);

    await assert.rejects(
      api.runStoreTransaction((stores) => {
        stores.add("items", { name: "Rolled back", qty: 1 });
        throw new Error("rollback check");
      }),
      /rollback check/,
    );
    assert.equal((await api.getAll("items")).length, 3);
    assert.equal((await api.getAll("sync_queue")).length, 1);

    await api.delete("items", id);
    assert.equal(await api.get("items", id), undefined);
    queue = await api.getAll("sync_queue");
    assert.equal(queue.length, 1);
    assert.equal(queue[0].operation, "delete");
    assert.equal(queue[0].payload._syncDeleted, true);
    const brandId = await api.add("brands", { name: "North Star", active: true });
    assert.equal((await api.get("brands", brandId)).name, "North Star");
    const userId = await api.add("users", {
      id: "local-user",
      username: "local-user",
      pinHash: "hashed-only",
      role: "clerk",
    });
    assert.equal((await api.get("users", userId)).pinHash, "hashed-only");
    assert.equal((await api.getAll("sync_queue")).length, 1);
    assert.equal(api.legacyStores.includes("users"), false);
    assert.ok(api.legacyStores.includes("brands"));
  } finally {
    delete global.window;
    delete global.document;
  }
});

test("operational seed is available in development and staging without outbox writes", async () => {
  for (const environment of ["development", "staging"]) {
    const files = new Map();
    const harness = createEmptyHarness(environment, files);
    global.window = harness.window;
    global.document = harness.document;
    vm.runInThisContext(sqliteSource, { filename: "malimali-sqlite.js" });

    try {
      const api = harness.window.MaliMaliSQLite;
      const initialized = await api.initialize();
      assert.ok(initialized.operationalSeededRecords > 0);
      assert.equal((await api.getAll("types")).length, 8);
      assert.equal((await api.getAll("items")).length, 8);
      assert.equal((await api.getAll("sales")).length, 9);
      assert.equal((await api.getAll("customers")).length, 3);
      assert.equal((await api.getAll("sync_queue")).length, 0);

      const items = await api.getAll("items");
      const sizes = await api.getAll("shoe_sizes");
      const sales = await api.getAll("sales");
      const moves = await api.getAll("stock_moves");
      const photos = await api.getAll("photos");
      const itemsById = new Map(items.map((item) => [String(item.id), item]));
      const sizesById = new Map(sizes.map((size) => [String(size.id), size]));
      for (const sale of sales) {
        assert.ok(itemsById.has(String(sale.itemId)));
        if (sale.sizeId != null) {
          assert.equal(
            String(sizesById.get(String(sale.sizeId)).itemId),
            String(sale.itemId),
          );
        }
        if (sale.paymentMethod !== "credit") {
          const paid = sale.paymentBreakdown.reduce(
            (total, payment) => total + payment.amount,
            0,
          );
          assert.equal(paid, sale.revenue);
        }
      }
      assert.equal(photos.length, items.length);
      assert.ok(photos.every((photo) => photo.dataUrl.startsWith("data:image/svg+xml")));
      for (const size of sizes) {
        const quantityInLedger = moves
          .filter((move) => String(move.sizeId) === String(size.id))
          .reduce((total, move) => total + move.delta, 0);
        assert.equal(quantityInLedger, size.qty);
      }
      for (const item of items.filter((entry) => entry.isShoe || entry.hasVariants)) {
        assert.equal(
          sizes.filter((size) => String(size.itemId) === String(item.id))
            .reduce((total, size) => total + size.qty, 0),
          item.qty,
        );
      }

      const customers = await api.getAll("customers");
      assert.equal(customers.find((customer) =>
        customer.customerId === "DEMO-C-001").balance, 350);
      assert.equal(customers.find((customer) =>
        customer.customerId === "DEMO-C-002").balance, 300);
      const days = await api.getAll("business_days");
      assert.equal(days.find((day) => day.status === "OPEN").status, "OPEN");
      const reconciledDay = days.find((day) => day.status === "LOCKED");
      assert.equal(reconciledDay.reconciliation.analysis.variance, 0);

      const item = (await api.getAll("items")).find((entry) =>
        entry.code === "DEMO-CL-001");
      item.name = "Real replacement item";
      await api.put("items", item);

      const reopened = createEmptyHarness(environment, files);
      global.window = reopened.window;
      global.document = reopened.document;
      vm.runInThisContext(sqliteSource, { filename: "malimali-sqlite.js" });
      const reinitialized = await reopened.window.MaliMaliSQLite.initialize();
      assert.equal(reinitialized.operationalSeededRecords, 0);
      assert.equal((await reopened.window.MaliMaliSQLite.getAll("items")).length, 8);
      assert.equal(
        (await reopened.window.MaliMaliSQLite.get("items", item.id)).name,
        "Real replacement item",
      );
      assert.equal(
        (await reopened.window.MaliMaliSQLite.getAll("sync_queue")).length,
        1,
      );
    } finally {
      delete global.window;
      delete global.document;
    }
  }
});

test("operational seed is excluded from production", async () => {
  const harness = createEmptyHarness("production", new Map());
  global.window = harness.window;
  global.document = harness.document;
  vm.runInThisContext(sqliteSource, { filename: "malimali-sqlite.js" });

  try {
    const initialized = await harness.window.MaliMaliSQLite.initialize();
    assert.equal(initialized.operationalSeededRecords, 0);
    assert.equal(harness.fetchCalls(), 0);
    assert.equal((await harness.window.MaliMaliSQLite.getAll("items")).length, 0);
    assert.equal((await harness.window.MaliMaliSQLite.getAll("sales")).length, 0);
  } finally {
    delete global.window;
    delete global.document;
  }
});

test("operational seed leaves existing staging business records untouched", async () => {
  const harness = createEmptyHarness("staging", new Map(), {
    items: [{ id: 12, code: "REAL-001", name: "Live product", qty: 6 }],
  });
  global.window = harness.window;
  global.document = harness.document;
  vm.runInThisContext(sqliteSource, { filename: "malimali-sqlite.js" });

  try {
    const initialized = await harness.window.MaliMaliSQLite.initialize();
    const items = await harness.window.MaliMaliSQLite.getAll("items");
    assert.equal(initialized.operationalSeededRecords, 0);
    assert.equal(harness.fetchCalls(), 0);
    assert.deepEqual(items.map((item) => [item.id, item.code, item.qty]), [
      [12, "REAL-001", 6],
    ]);
  } finally {
    delete global.window;
    delete global.document;
  }
});

function createEmptyHarness(environment, files, sourceRecords) {
  const sqliteFile = {
    async getFileHandle(name, options) {
      if (!files.has(name) && !(options && options.create)) {
        const error = new Error("File not found");
        error.name = "NotFoundError";
        throw error;
      }
      if (!files.has(name)) files.set(name, new Uint8Array());
      return {
        async getFile() {
          const bytes = files.get(name);
          return { async arrayBuffer() { return bytes.slice().buffer; } };
        },
        async createWritable() {
          return {
            async write(bytes) { files.set(name, new Uint8Array(bytes)); },
            async close() {},
          };
        },
      };
    },
  };
  const config = {
    development: {
      hostname: "localhost",
      pathname: "/dreams-pos-main/",
      href: "http://localhost/dreams-pos-main/index.html?view=inventory",
    },
    staging: {
      hostname: "onchari.github.io",
      pathname: "/malimali/staging/",
      href: "https://onchari.github.io/malimali/staging/index.html",
    },
    production: {
      hostname: "onchari.github.io",
      pathname: "/malimali/",
      href: "https://onchari.github.io/malimali/index.html",
    },
  }[environment];
  let fetchCalls = 0;
  const indexedDB = {
    open() {
      const request = {};
      if (sourceRecords) {
        setTimeout(() => {
          request.result = {
            objectStoreNames: Object.keys(sourceRecords),
            close() {},
            transaction(storeNames) {
              const transaction = {
                objectStore(storeName) {
                  return {
                    getAllKeys() {
                      const result = {};
                      setTimeout(() => {
                        result.result = sourceRecords[storeName].map(
                          (record) => record.id ?? record.key,
                        );
                        result.onsuccess();
                      }, 0);
                      return result;
                    },
                    getAll() {
                      const result = {};
                      setTimeout(() => {
                        result.result = sourceRecords[storeName];
                        result.onsuccess();
                      }, 0);
                      return result;
                    },
                  };
                },
              };
              setTimeout(() => transaction.oncomplete(), 10);
              return transaction;
            },
          };
          request.onsuccess();
        }, 0);
      } else {
        setTimeout(() => {
          request.onupgradeneeded({
            oldVersion: 0,
            target: { transaction: { abort() {} } },
          });
          request.error = new Error("Database does not exist.");
          request.onerror();
        }, 0);
      }
      return request;
    },
  };
  const localStorage = {
    length: 0,
    getItem() { return null; },
    setItem() {},
    removeItem() {},
    key() { return null; },
  };
  const window = {
    location: config,
    localStorage,
    indexedDB,
    navigator: {
      locks: { request(name, options, callback) { return callback(); } },
      storage: { async getDirectory() { return sqliteFile; } },
    },
    URL,
    Blob,
    addEventListener() {},
    async fetch(url) {
      fetchCalls += 1;
      const requestUrl = String(url);
      const marker = "/assets/";
      const markerIndex = requestUrl.lastIndexOf(marker);
      const assetPath = markerIndex >= 0
        ? requestUrl.slice(markerIndex + marker.length)
        : requestUrl.replace(/^\.?\//, "").replace(/^assets\//, "");
      if (assetPath === "data/template-seed.json") {
        return {
          ok: true,
          status: 200,
          async json() { return { version: 1, pages: [], assets: [] }; },
        };
      }
      const content = fs.readFileSync(
        path.join(rootPath, "dreams-pos-main", "assets", assetPath),
      );
      return {
        ok: true,
        status: 200,
        headers: { get() { return "application/json"; } },
        async json() { return JSON.parse(content.toString("utf8")); },
        async arrayBuffer() {
          return content.buffer.slice(
            content.byteOffset,
            content.byteOffset + content.byteLength,
          );
        },
      };
    },
    initSqlJs() {
      return initSqlJs({
        locateFile(name) {
          return path.join(rootPath, "dreams-pos-main", "assets", "js", name);
        },
      });
    },
  };
  return {
    window,
    document: {
      baseURI: pathToFileURL(
        path.join(rootPath, "dreams-pos-main", "index.html"),
      ).toString(),
    },
    fetchCalls() { return fetchCalls; },
  };
}

function pathToFileURL(filePath) {
  return require("node:url").pathToFileURL(filePath);
}
