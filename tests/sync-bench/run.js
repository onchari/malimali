// Runs the real js/sync modules against a mock Firestore holding a production backup.
//   cd tests/sync-bench && npm install && node run.js <backup.json>
"use strict";
require("fake-indexeddb/auto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createFirestore } = require("./mock-firestore");
const { moduleFiles, readModule } = require("../helpers/module-source.js");

const [backupPath] = process.argv.slice(2);
const engine = moduleFiles("sync")
  .filter((file) => !/(firebase-sdk|scheduler)\.js$/.test(file))
  .map(readModule)
  .join("\n");

// Browser globals
const store = new Map();
Object.assign(globalThis, {
  window: globalThis,
  require,
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  location: { hostname: "shop.example.com", pathname: "/" },
  document: {
    getElementById: () => null,
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
    createElement: () => ({ click() {}, remove() {} }),
    body: { dataset: {}, appendChild() {} },
    visibilityState: "visible",
  },
  confirm: () => true,
  prompt: () => "RESTORE PRODUCTION",
});
Object.defineProperty(globalThis, "navigator", {
  value: { onLine: true },
  configurable: true,
});
globalThis.addEventListener = () => {};

const fsMock = createFirestore();
globalThis._fbImports = fsMock.api;
globalThis.__fs = fsMock;
globalThis.__backup = JSON.parse(fs.readFileSync(backupPath, "utf8"));
globalThis.__openDb = (name) =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of [
        "items", "sales", "shoe_sizes", "stock_moves", "finances",
        "business_days", "wishlist", "purchase_budgets", "customers", "customer_txns",
        "sync_queue", "sync_dead_letters",
      ])
        d.createObjectStore(s, { keyPath: "id", autoIncrement: true });
      d.createObjectStore("sync_meta", { keyPath: "key" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

vm.runInThisContext(fs.readFileSync(path.join(__dirname, "host-stub.js"), "utf8"), { filename: "host-stub.js" });
vm.runInThisContext(engine, { filename: "js/sync" });
const done = vm.runInThisContext(fs.readFileSync(path.join(__dirname, "tests.js"), "utf8"), { filename: "tests.js" });
done.then(
  (failures) => process.exit(failures ? 1 : 0),
  (e) => {
    console.error("TEST BENCH CRASHED:", e);
    process.exit(2);
  },
);
