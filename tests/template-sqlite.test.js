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
    assert.equal((await api.getAll("sync_queue")).length, 1);
    assert.ok(api.legacyStores.includes("brands"));
  } finally {
    delete global.window;
    delete global.document;
  }
});

function pathToFileURL(filePath) {
  return require("node:url").pathToFileURL(filePath);
}
