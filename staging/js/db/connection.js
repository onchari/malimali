// The open IndexedDB handle and the active database name.

// ===================================================================
// APPLICATION RELEASE
// Keep this separate from DB_VER: code releases do not imply schema changes.
// ===================================================================
export let db;

// DB_NAME is resolved per-environment in initDB().
export let DB_NAME = "InventoryApp";

// Migrate old field names to normalized v9 names
// ── IndexedDB helpers ─────────────────────────────────────────────
export function _dbReady(rej) {
  if (!db) {
    const e = new Error("Database not ready");
    if (rej) rej(e);
    return false;
  }
  return true;
}

// ── Changes to stores that are kept in memory ─────────────────────
// Counts every write to them, so a copy in memory knows when it is old. The
// channel tells other tabs; other phones arrive as ordinary writes here.
const KEPT_IN_MEMORY = ["sales", "stock_moves"];
/** Everything the books are made of. */
const BOOK_STORES = ["finances", "sales", "customer_txns", "items", "shoe_sizes", "business_days", "stock_moves", "app_settings"];
const watchedHandles = new WeakSet();
const versions = new Map();
export const keptInMemory = (store) => KEPT_IN_MEMORY.includes(store);
export const storeVersion = (store) => versions.get(store) || 0;
/** Stays the same while nothing in the books changed, or null when nobody can tell. */
export const booksVersion = () => (db && watchedHandles.has(db) ? DB_NAME + "|" + BOOK_STORES.map(storeVersion).join() : null);
const noteStoreChange = (store) => versions.set(store, storeVersion(store) + 1);

/** Notice each write through this database handle, whoever makes it. */
export function watchChanges(handle) {
  const tabs = typeof BroadcastChannel === "function" ? new BroadcastChannel("malimali-changes-" + handle.name) : null;
  if (tabs) tabs.onmessage = ({ data }) => noteStoreChange(data);
  watchedHandles.add(handle);
  const open = handle.transaction.bind(handle);
  handle.transaction = (stores, mode, options) => {
    const tx = open(stores, mode, options);
    if (mode === "readwrite")
      for (const store of [stores].flat().filter((name) => BOOK_STORES.includes(name))) {
        noteStoreChange(store);
        tx.addEventListener("complete", () => {
          noteStoreChange(store);
          tabs?.postMessage(store);
        });
      }
    return tx;
  };
  return handle;
}

// Imported variables are read-only, so other modules change these through setters.
export function setDbName(value) {
  DB_NAME = value;
  return value;
}
export function setDb(value) {
  db = value;
  return value;
}
