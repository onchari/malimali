const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "core", "database.js"),
  "utf8",
);

function createDatabaseContext(database) {
  const context = vm.createContext({
    __database: database,
    setTimeout,
  });
  vm.runInContext(source, context);
  vm.runInContext("db = __database", context);
  return context;
}

function createRequest(result) {
  const request = {};
  Object.defineProperty(request, "onsuccess", {
    set(handler) {
      setTimeout(() => handler({ target: { result } }), 0);
    },
  });
  return request;
}

test("database read helpers preserve existing records and missing-store results", async () => {
  const records = [{ id: 1, name: "Runner" }, { id: 2, name: "Boot" }];
  const database = {
    objectStoreNames: {
      contains: (name) => name === "items",
    },
    transaction() {
      return {
        objectStore() {
          return {
            getAll: () => createRequest(records),
            get: (id) => createRequest(records.find((record) => record.id === id)),
          };
        },
      };
    },
  };
  const context = createDatabaseContext(database);

  assert.deepEqual(await context.dbAll("items"), records);
  assert.deepEqual(await context.dbGet("items", 2), records[1]);
  assert.equal((await context.dbAll("future_store")).length, 0);
  assert.equal(await context.dbGet("future_store", 1), undefined);
});

test("database read helpers reject when the database is unavailable or a read throws", async () => {
  const unavailable = createDatabaseContext(null);
  await assert.rejects(unavailable.dbGet("items", 1), /Database not ready/);

  const failing = createDatabaseContext({
    objectStoreNames: { contains: () => true },
    transaction() {
      throw new Error("read transaction failed");
    },
  });
  await assert.rejects(failing.dbAll("items"), /read transaction failed/);
});
