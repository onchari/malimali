// Stand-ins for the host app (app.js) globals the engine depends on.
// Loaded as a classic script before sync-engine.js, like in the browser.
/* eslint-disable no-unused-vars */
let db = null;
let _syncWriteContext = 0;
let _syncClock = 0;
let _syncProgressClearTimer = null;
let _lastPluginFirebaseStatus = null;
let allItems = [];
let currentUser = { role: "super", username: "test" };
let _activeInventoryTab = "";
const KEY_FIREBASE_ENV = "fb_env";
const KEY_DELETED_SALE = "deleted_sales";
const KEY_DELETED_FIN = "deleted_fin";
const DB_NAME = "test";
const APP_VERSION = "test";
const DEV_SEED_DATA_VERSION = "test";
const _PRODUCTION_JSON_BACKUP_FORMAT = "malimali-production-firestore-backup";
const _SYNCABLE_STORES = [
  "items", "sales", "shoe_sizes", "stock_moves", "finances",
  "business_days", "wishlist", "purchase_budgets", "customers", "customer_txns",
  "duplicate_reviews", "duplicate_review_events",
];

const __device = { name: "", clientId: "device-A", clockOffsetMs: 0, hlc: { wall: 0, counter: 0 } };
function __deviceNow() {
  return Date.now() + __device.clockOffsetMs;
}
function _syncClient() {
  return __device.clientId;
}
function _syncUuid() {
  return require("crypto").randomUUID();
}
function _hlcCompare(a, b) {
  a = a || { wall: 0, counter: 0, clientId: "" };
  b = b || { wall: 0, counter: 0, clientId: "" };
  if ((a.wall || 0) !== (b.wall || 0)) return (a.wall || 0) - (b.wall || 0);
  if ((a.counter || 0) !== (b.counter || 0)) return (a.counter || 0) - (b.counter || 0);
  return String(a.clientId || "") < String(b.clientId || "") ? -1 : String(a.clientId || "") > String(b.clientId || "") ? 1 : 0;
}
function __nextHlc() {
  const wall = __deviceNow();
  if (wall > __device.hlc.wall) __device.hlc = { wall, counter: 0 };
  else __device.hlc = { wall: __device.hlc.wall, counter: __device.hlc.counter + 1 };
  return { ...__device.hlc, clientId: __device.clientId };
}
function _observeHlc(remote) {
  if (remote && remote.wall > __device.hlc.wall) __device.hlc = { wall: remote.wall, counter: remote.counter || 0 };
}
function _syncIdentity(collection, record) {
  return record && record.fbId;
}
function _syncNaturalKey() {
  return "";
}
function _prepareSyncRecord(collection, record) {
  record._hlc = __nextHlc();
  record._syncClient = __device.clientId;
  record._syncUpdatedAt = new Date(__deviceNow()).toISOString();
  record._syncVersion = ++_syncClock;
  record._syncDeleted = false;
}
function _queueRecord(collection, record, operation, clock, now) {
  const payload =
    operation === "delete"
      ? {
          fbId: record.fbId,
          _syncDeleted: true,
          _hlc: __nextHlc(),
          _syncClient: __device.clientId,
          _syncUpdatedAt: new Date(__deviceNow()).toISOString(),
          _syncVersion: clock,
          _syncMutationId: record._syncMutationId || _syncUuid(),
        }
      : { ...record };
  return {
    collection,
    recordKey: _syncRecordKey(collection, record),
    operation,
    payload,
    status: "pending",
    createdAt: Date.now(),
    clock,
  };
}

function __req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function dbAll(store) {
  return __req(db.transaction(store, "readonly").objectStore(store).getAll());
}
function dbGet(store, key) {
  return __req(db.transaction(store, "readonly").objectStore(store).get(key));
}
function dbPut(store, value) {
  return __req(db.transaction(store, "readwrite").objectStore(store).put(value));
}
function dbAdd(store, value) {
  const copy = { ...value };
  if (copy.id === undefined || copy.id === null) delete copy.id;
  return __req(db.transaction(store, "readwrite").objectStore(store).add(copy));
}
function dbDelete(store, key) {
  return __req(db.transaction(store, "readwrite").objectStore(store).delete(key));
}
async function waitForAppDb() {}
async function refreshUI() {}
async function refreshDayTab() {}
async function enrichShoeItems() {}
async function repairShoeSizeRecords() {}
async function recomputeDerivedQtyForItem() {}
async function _recalcBalance() {}
function _publishSyncPluginState() {}
function toast() {}
function scheduleSync() {}
function updateHeader() {}
function updateLowStockBadge() {}
function renderDashboard() {}
function renderList() {}
function showPage() {}
function showSettingsTab() {}
function toggleNotifPanel() {}
const _overlay = { show() {}, hide() {} };
