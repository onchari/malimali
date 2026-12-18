// Runs the real sync-engine.js against a mock Firestore holding the production backup.
"use strict";
require("fake-indexeddb/auto");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createFirestore } = require("./mock-firestore");

const [enginePath, backupPath] = process.argv.slice(2);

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
        "duplicate_reviews", "duplicate_review_events", "sync_queue", "sync_dead_letters",
      ])
        d.createObjectStore(s, {
          keyPath: "id",
          autoIncrement: !["duplicate_reviews", "duplicate_review_events"].includes(s),
        });
      d.createObjectStore("sync_meta", { keyPath: "key" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

vm.runInThisContext(fs.readFileSync(path.join(__dirname, "host-stub.js"), "utf8"), { filename: "host-stub.js" });
vm.runInThisContext(fs.readFileSync(enginePath, "utf8"), { filename: path.basename(enginePath) });
const done = vm.runInThisContext(fs.readFileSync(path.join(__dirname, "tests.js"), "utf8"), { filename: "tests.js" });
done.then(
  (failures) => process.exit(failures ? 1 : 0),
  (e) => {
    console.error("TEST BENCH CRASHED:", e);
    process.exit(2);
  },
);
