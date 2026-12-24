const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(
  path.join(root, "src", "transactions", "transaction-service.js"),
  "utf8",
);

test("local transaction service loads after database helpers and is precached", () => {
  const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const serviceWorkerSource = fs.readFileSync(
    path.join(root, "sw.js"),
    "utf8",
  );
  const databaseLoad = indexSource.indexOf('"core/database.js"');
  const transactionServiceLoad = indexSource.indexOf(
    '"src/transactions/transaction-service.js"',
  );
  const appLoad = indexSource.indexOf('"app.js"', transactionServiceLoad);

  assert.ok(databaseLoad >= 0);
  assert.ok(transactionServiceLoad > databaseLoad);
  assert.ok(appLoad > transactionServiceLoad);
  assert.match(
    serviceWorkerSource,
    /"\.\/src\/transactions\/transaction-service\.js"/,
  );
  assert.match(
    serviceWorkerSource,
    /"\.\/src\/transactions\/transaction-service\.js\?v=\d{8}\.\d{2}"/,
  );
});

test("local transaction service rejects an aborted IndexedDB write", async () => {
  const context = vm.createContext({
    _SYNCABLE_STORES: [],
    _appDbReady: false,
    _syncWriteContext: 0,
    _dbReady: () => true,
    _notifySyncLocalChange() {},
    db: {
      objectStoreNames: { contains: () => false },
      transaction() {
        const transaction = {
          objectStore() {
            return { put: () => ({}) };
          },
        };
        setTimeout(() => {
          transaction.onabort?.({
            target: { error: new Error("write transaction aborted") },
          });
        }, 0);
        return transaction;
      },
    },
  });
  vm.runInContext(source, context);

  await assert.rejects(
    context.dbPut("items", { id: 1 }),
    /write transaction aborted/,
  );
});
