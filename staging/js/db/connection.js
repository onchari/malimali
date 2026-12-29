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

// Imported variables are read-only, so other modules change these through setters.
export function setDbName(value) {
  DB_NAME = value;
  return value;
}
export function setDb(value) {
  db = value;
  return value;
}
