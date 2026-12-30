// Shared sync state, limits and the network error check.

// ===== FIREBASE SYNC =====
export let fbApp = null;
export let fbDb = null;
export let fbReady = false;
export let _pushFailCount = 0;
export let _lastSyncError = null;
export let _syncRetryTimer = null;
export let _syncRetryAt = 0;
export let _syncLock = Promise.resolve();
export const _syncDeadLetterLimit = 8;
export let _syncProcessing = false;
export let _syncLeaseOwner = null;
export let _syncChannel = null;
export let _syncState = {
  phase: "idle",
  done: 0,
  total: 0,
  failed: 0,
  lastError: null,
  lastSuccessAt: 0,
};

// ══════════════════════════════════════════════════════════════════
// SYNC CURSORS (v2)
// Primary cursor: `_serverSyncAt`, a Firestore server timestamp written on
// every upload, so device clocks can't hide changes from other devices.
// Secondary cursor: `_syncUpdatedAt` (client time) re-read with a safety
// overlap, so writes that don't carry `_serverSyncAt` yet (records written by
// older app versions or the service-worker background upload) are still picked up.
// ══════════════════════════════════════════════════════════════════
export const SYNC_SERVER_FIELD = "_serverSyncAt";
export const SYNC_CLIENT_OVERLAP_MS = 10 * 60 * 1000;

// Only phones on a very old version write without `_serverSyncAt`, so this check
// runs once a day instead of on every download.
export const SYNC_SAFETY_EVERY_MS = 24 * 60 * 60 * 1000;
// Two writes can share a time, so a cursor is read from slightly before it.
export const SYNC_SERVER_OVERLAP_MS = 2000;
// In this order, a record arrives after the ones it refers to.
export const SYNC_PULL_ORDER = [
  "items",
  "shoe_sizes",
  "customers",
  "sales",
  "stock_moves",
  "customer_txns",
  "finances",
  "business_days",
  "purchase_budgets",
  "wishlist",
  "app_settings",
];
export const SYNC_PULL_PAGE = 500;
export const SYNC_PUSH_CHUNK = 25;
export const SYNC_REF_STORES = ["sales", "shoe_sizes", "stock_moves", "wishlist", "purchase_budgets"];

export function _isNetworkError(error) {
  const code = String((error && error.code) || "");
  return (
    !navigator.onLine ||
    ["unavailable", "deadline-exceeded", "resource-exhausted", "cancelled", "aborted"].some(
      (c) => code === c || code.endsWith("/" + c),
    ) ||
    /network|offline|failed to fetch/i.test(String((error && error.message) || ""))
  );
}

// Imported variables are read-only, so other modules change these through setters.
export function setSyncChannel(value) {
  _syncChannel = value;
  return value;
}
export function setSyncState(value) {
  _syncState = value;
  return value;
}
export function setPushFailCount(value) {
  _pushFailCount = value;
  return value;
}
export function setLastSyncError(value) {
  _lastSyncError = value;
  return value;
}
export function setFbApp(value) {
  fbApp = value;
  return value;
}
export function setFbDb(value) {
  fbDb = value;
  return value;
}
export function setFbReady(value) {
  fbReady = value;
  return value;
}
export function setSyncLock(value) {
  _syncLock = value;
  return value;
}
export function setSyncLeaseOwner(value) {
  _syncLeaseOwner = value;
  return value;
}
export function setSyncProcessing(value) {
  _syncProcessing = value;
  return value;
}
export function setSyncRetryAt(value) {
  _syncRetryAt = value;
  return value;
}
export function setSyncRetryTimer(value) {
  _syncRetryTimer = value;
  return value;
}
