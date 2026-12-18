/* MaliMali Sync Core Plugin
 * Classic-script sync engine. Loaded before app.js; local transactional
 * write primitives remain in the host so business writes stay atomic.
 */
// ===== FIREBASE SYNC =====
let fbApp = null,
  fbDb = null,
  fbUnsub = null;
let fbReady = false;
let _pushFailCount = 0;
let _lastSyncError = null;
let _syncRetryTimer = null;
let _syncRetryAt = 0;
let _syncLock = Promise.resolve();
let _syncDeadLetterLimit = 8;
let _syncProcessing = false;
let _syncLeaseOwner = null;
let _syncChannel = null;
let _syncQuotaRetryAt = 0;
let _syncRealtimeLeader = false;
let _syncRealtimeLeaderEnv = "";
let _syncRealtimeLeaderRenewTimer = null;
let _syncRealtimeLeaderElectionTimer = null;
let _syncRealtimeLeaderResumeTimer = null;
let _syncRealtimeLeaderStart = null;
let _syncRealtimeLeaderStop = null;
let _syncRealtimeLeaderAttempt = false;
let _syncRealtimeLeaderStartFailed = false;
let _syncRealtimeLeaderQuotaPaused = false;
let _syncState = {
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
const SYNC_SERVER_FIELD = "_serverSyncAt";
const SYNC_CLIENT_OVERLAP_MS = 10 * 60 * 1000;
// Retain the client-time pass until older app versions can no longer write
// records without `_serverSyncAt`.
const SYNC_CLIENT_SAFETY_NET = true;
const SYNC_PULL_PAGE = 500;
const SYNC_PUSH_CHUNK = 25;
const SYNC_REF_STORES = ["sales", "shoe_sizes", "stock_moves", "wishlist", "purchase_budgets"];
const SYNC_QUOTA_RETRY_BASE_MS = 5 * 60 * 1000;
const SYNC_QUOTA_RETRY_MAX_MS = 60 * 60 * 1000;
const SYNC_REALTIME_LEASE_MS = 60000;
const SYNC_REALTIME_LEASE_RENEW_MS = 20000;
const SYNC_REALTIME_LEADER_RETRY_MS = 15000;

function _hasServerCursor() {
  const f = window._fbImports;
  return !!(f && typeof f.serverTimestamp === "function" && f.Timestamp);
}

function _cursorKey(env, store, kind) {
  return "cursor2:" + env + ":" + store + ":" + kind;
}

/** Firestore Timestamp (or {seconds,nanoseconds}) -> millis. */
function _tsMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.seconds === "number")
    return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Clock stamp used to order two versions of a record. Records written before
 * HLCs existed fall back to their update *time* (not `_syncVersion`, which is a
 * small counter and made every legacy record lose to every HLC record).
 */
function _syncHlcOf(record) {
  if (record && record._hlc && Number(record._hlc.wall)) return record._hlc;
  return {
    wall: _remoteTimestamp(record),
    counter: Number(record && record._syncVersion) || 0,
    clientId: String((record && record._syncClient) || ""),
  };
}

function _isQuotaError(error) {
  const code = String((error && error.code) || "");
  const message = String((error && error.message) || error || "");
  return (
    /(^|\/)resource-exhausted$/i.test(code) ||
    /quota[\s_-]*(?:exceeded|limit)|resource[\s_-]*exhausted|too many requests/i.test(
      code + " " + message,
    ) ||
    /\b429\b/.test(message)
  );
}

function _syncRetryDelay(error, attempts, ordinaryBaseMs = 2000, ordinaryMaxMs = 30000) {
  if (_isQuotaError(error)) {
    const exponent = Math.min(Math.max(0, (attempts || 1) - 1), 10);
    const delay = Math.min(
      SYNC_QUOTA_RETRY_MAX_MS,
      SYNC_QUOTA_RETRY_BASE_MS * Math.pow(2, exponent),
    );
    return Math.min(
      SYNC_QUOTA_RETRY_MAX_MS,
      Math.floor(delay * (0.8 + Math.random() * 0.4)),
    );
  }
  return Math.min(
    ordinaryMaxMs,
    ordinaryBaseMs * Math.pow(2, Math.min((attempts || 1) - 1, 4)),
  );
}

function _isNetworkError(error) {
  const code = String((error && error.code) || "");
  return (
    !navigator.onLine ||
    _isQuotaError(error) ||
    ["unavailable", "deadline-exceeded", "resource-exhausted", "cancelled", "aborted"].some(
      (c) => code === c || code.endsWith("/" + c),
    ) ||
    /network|offline|failed to fetch/i.test(String((error && error.message) || ""))
  );
}

function _quotaRetryStorageKey() {
  return "mgs_sync_quota_retry_until:" + getFirebaseEnv();
}

function _quotaRetryMetaKey() {
  return "quota-retry-until:" + getFirebaseEnv();
}

async function _persistQuotaRetryAt(retryAt) {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return retryAt;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const store = tx.objectStore("sync_meta");
    const request = store.get(_quotaRetryMetaKey());
    let persisted = retryAt;
    request.onsuccess = () => {
      persisted = Math.max(
        Number(request.result && request.result.retryAt) || 0,
        retryAt,
      );
      store.put({
        key: _quotaRetryMetaKey(),
        retryAt: persisted,
        updatedAt: Date.now(),
      });
    };
    request.onerror = () =>
      reject(request.error || new Error("Could not read quota retry metadata"));
    tx.oncomplete = () => resolve(persisted);
    tx.onerror = () =>
      reject(tx.error || new Error("Could not persist quota retry metadata"));
    tx.onabort = () =>
      reject(tx.error || new Error("Quota retry metadata transaction aborted"));
  });
}

function _activeQuotaRetryAt() {
  let retryAt = _syncQuotaRetryAt;
  try {
    retryAt = Math.max(
      retryAt,
      Number(localStorage.getItem(_quotaRetryStorageKey())) || 0,
    );
  } catch (error) {
    console.warn("[SYNC] Could not read the quota retry time:", error);
  }
  _syncQuotaRetryAt = retryAt > Date.now() ? retryAt : 0;
  window._syncQuotaRetryAt = _syncQuotaRetryAt;
  return _syncQuotaRetryAt;
}

async function _refreshQuotaRetryAt() {
  let retryAt = _activeQuotaRetryAt();
  try {
    if (db && db.objectStoreNames.contains("sync_meta")) {
      const saved = await dbGet("sync_meta", _quotaRetryMetaKey());
      const savedRetryAt = Number(saved && saved.retryAt) || 0;
      const activeRetryAt = Math.max(savedRetryAt, retryAt);
      if (activeRetryAt > Date.now()) {
        retryAt = activeRetryAt;
        if (savedRetryAt < activeRetryAt) {
          try {
            retryAt = await _persistQuotaRetryAt(activeRetryAt);
          } catch (storageError) {
            console.error("[SYNC] Could not synchronize quota retry metadata:", storageError);
          }
        }
        if (retryAt > _syncQuotaRetryAt) {
          _syncQuotaRetryAt = retryAt;
          window._syncQuotaRetryAt = retryAt;
          _lastSyncError = _quotaCooldownError(retryAt).message;
          _syncState = { ..._syncState, phase: "error", lastError: _lastSyncError };
          try {
            localStorage.setItem(_quotaRetryStorageKey(), String(retryAt));
          } catch (storageError) {
            console.warn("[SYNC] Could not restore the quota retry time:", storageError);
          }
          if (_syncChannel) {
            _syncChannel.postMessage({
              type: "sync-quota-cooldown",
              retryAt,
              message: _lastSyncError,
            });
          }
          _pauseRealtimeLeaderForQuota(retryAt).catch((pauseError) => {
            console.error("[SYNC] Could not pause realtime sync during quota backoff:", pauseError);
          });
        }
      }
    }
  } catch (error) {
    console.warn("[SYNC] Could not refresh the persisted quota retry time:", error);
  }
  return retryAt;
}

async function _recordQuotaCooldown(retryAt, error) {
  const key = _quotaRetryStorageKey();
  let stored = 0;
  try {
    stored = Number(localStorage.getItem(key)) || 0;
  } catch (storageError) {
    console.warn("[SYNC] Could not read the saved quota retry time:", storageError);
  }
  _syncQuotaRetryAt = Math.max(_syncQuotaRetryAt, stored, retryAt || 0);
  window._syncQuotaRetryAt = _syncQuotaRetryAt;
  try {
    localStorage.setItem(key, String(_syncQuotaRetryAt));
  } catch (storageError) {
    console.warn("[SYNC] Could not save the quota retry time:", storageError);
  }
  try {
    _syncQuotaRetryAt = await _persistQuotaRetryAt(_syncQuotaRetryAt);
    window._syncQuotaRetryAt = _syncQuotaRetryAt;
  } catch (storageError) {
    console.error("[SYNC] Could not persist the quota retry time:", storageError);
  }
  try {
    localStorage.setItem(key, String(_syncQuotaRetryAt));
  } catch (storageError) {
    console.warn("[SYNC] Could not update the quota retry time:", storageError);
  }
  _lastSyncError = _quotaCooldownError(_syncQuotaRetryAt).message;
  _syncState = { ..._syncState, phase: "error", lastError: _lastSyncError };
  try {
    if (_syncChannel) {
      _syncChannel.postMessage({
        type: "sync-quota-cooldown",
        retryAt: _syncQuotaRetryAt,
        message: String((error && error.message) || error || ""),
      });
    }
  } catch (broadcastError) {
    console.warn("[SYNC] Could not share the quota retry time:", broadcastError);
  }
  _broadcastSyncStatus();
  updateSyncDot();
  _pauseRealtimeLeaderForQuota(_syncQuotaRetryAt).catch((pauseError) => {
    console.error("[SYNC] Could not pause realtime sync during quota backoff:", pauseError);
  });
}

function _quotaCooldownError(retryAt = _activeQuotaRetryAt()) {
  const retryTime = new Date(retryAt).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const error = new Error(
    "Firestore quota limit reached. Changes are saved locally and sync will retry after " +
      retryTime +
      ".",
  );
  error.code = "sync/quota-backoff";
  return error;
}

/**
 * In-memory lookup tables used while a pull or listener batch is applied, so
 * matching an incoming record doesn't re-read a whole IndexedDB store.
 * Active only inside `_withPullIndex`; everything falls back to dbAll otherwise.
 */
let _pullIndex = null;

class _SyncStoreIndex {
  constructor(rows) {
    this.byId = new Map();
    this.keyMaps = new Map(); // name -> { fn, map: Map<key, row[]> }
    for (const row of rows) this.byId.set(String(row.id), row);
  }
  all() {
    return Array.from(this.byId.values());
  }
  _mapFor(name, fn) {
    let entry = this.keyMaps.get(name);
    if (!entry) {
      entry = { fn, map: new Map() };
      for (const row of this.byId.values()) this._addKey(entry, row);
      this.keyMaps.set(name, entry);
    }
    return entry.map;
  }
  _addKey(entry, row) {
    const key = entry.fn(row);
    if (key === undefined || key === null || key === "") return;
    const list = entry.map.get(key);
    if (list) list.push(row);
    else entry.map.set(key, [row]);
  }
  find(name, fn, key) {
    if (key === undefined || key === null || key === "") return [];
    return this._mapFor(name, fn).get(key) || [];
  }
  put(row) {
    this.remove(row.id);
    this.byId.set(String(row.id), row);
    for (const entry of this.keyMaps.values()) this._addKey(entry, row);
  }
  remove(id) {
    const old = this.byId.get(String(id));
    if (!old) return;
    this.byId.delete(String(id));
    for (const entry of this.keyMaps.values()) {
      const key = entry.fn(old);
      const list = entry.map.get(key);
      if (!list) continue;
      const next = list.filter((row) => String(row.id) !== String(id));
      if (next.length) entry.map.set(key, next);
      else entry.map.delete(key);
    }
  }
}

async function _withPullIndex(fn) {
  if (_pullIndex) return fn(); // nested: reuse the outer index
  _pullIndex = { stores: new Map(), queue: null };
  try {
    return await fn();
  } finally {
    _pullIndex = null;
  }
}

async function _indexFor(store) {
  if (!_pullIndex) return null;
  let index = _pullIndex.stores.get(store);
  if (!index) {
    index = new _SyncStoreIndex(await dbAll(store));
    _pullIndex.stores.set(store, index);
  }
  return index;
}

function _indexPut(store, row) {
  const index = _pullIndex && _pullIndex.stores.get(store);
  if (index && row && row.id != null) index.put(row);
}

function _indexRemove(store, id) {
  const index = _pullIndex && _pullIndex.stores.get(store);
  if (index) index.remove(id);
}

function _indexDrop(store) {
  if (_pullIndex) _pullIndex.stores.delete(store);
}

/** Pending outbox entries grouped by "collection|recordKey" (cached during a pull). */
async function _queueEntriesFor(store, recordKey) {
  if (!db.objectStoreNames.contains("sync_queue")) return [];
  const key = store + "|" + String(recordKey);
  if (_pullIndex) {
    if (!_pullIndex.queue) {
      _pullIndex.queue = new Map();
      for (const entry of await dbAll("sync_queue")) {
        const k = entry.collection + "|" + String(entry.recordKey);
        if (!_pullIndex.queue.has(k)) _pullIndex.queue.set(k, []);
        _pullIndex.queue.get(k).push(entry);
      }
    }
    return _pullIndex.queue.get(key) || [];
  }
  return (await dbAll("sync_queue")).filter(
    (entry) => entry.collection === store && entry.recordKey === String(recordKey),
  );
}

function _forgetQueueEntry(store, recordKey, entryId) {
  if (!_pullIndex || !_pullIndex.queue) return;
  const key = store + "|" + String(recordKey);
  const list = (_pullIndex.queue.get(key) || []).filter((e) => e.id !== entryId);
  if (list.length) _pullIndex.queue.set(key, list);
  else _pullIndex.queue.delete(key);
}

async function _localPut(store, record) {
  _syncWriteContext++;
  try {
    await dbPut(store, record);
  } finally {
    _syncWriteContext--;
  }
  _indexPut(store, record);
}

async function _localAdd(store, record) {
  let localId;
  _syncWriteContext++;
  try {
    localId = await dbAdd(store, record);
  } finally {
    _syncWriteContext--;
  }
  _indexPut(store, { ...record, id: localId });
  return localId;
}

async function _localDelete(store, id) {
  _syncWriteContext++;
  try {
    await dbDelete(store, id);
  } finally {
    _syncWriteContext--;
  }
  _indexRemove(store, id);
}

function _notifySyncLocalChange(store) {
  try {
    if (!_syncChannel) {
      _syncChannel =
        typeof BroadcastChannel === "function"
          ? new BroadcastChannel("mgs-sync-" + getFirebaseEnv())
          : null;
      if (_syncChannel)
        _syncChannel.onmessage = (e) => {
          const msg = e.data || {};
          if (msg.type === "sync-local-change" || msg.type === "sync-request") {
            updateSyncDot();
            if (
              _syncRealtimeLeader &&
              navigator.onLine &&
              fbReady &&
              fbDb
            )
              scheduleSync(100);
          } else if (msg.type === "sync-status") {
            if (msg.state) _syncState = { ..._syncState, ...msg.state };
            updateSyncDot();
          } else if (msg.type === "sync-quota-cooldown") {
            _syncQuotaRetryAt = Math.max(
              _syncQuotaRetryAt,
              Number(msg.retryAt) || 0,
            );
            window._syncQuotaRetryAt = _syncQuotaRetryAt;
            _lastSyncError = _quotaCooldownError(_syncQuotaRetryAt).message;
            _syncState = { ..._syncState, phase: "error", lastError: _lastSyncError };
            _pauseRealtimeLeaderForQuota(_syncQuotaRetryAt).catch((error) => {
              console.error("[SYNC] Could not pause realtime sync during quota backoff:", error);
            });
            _broadcastSyncStatus();
            updateSyncDot();
          } else if (msg.type === "sync-remote-change") {
            _refreshAfterRemoteSync(msg.store);
          }
        };
    }
    if (_syncChannel) {
      _syncChannel.postMessage({
        type: "sync-local-change",
        store,
        at: Date.now(),
      });
    } else {
      localStorage.setItem(
        "mgs_sync_signal",
        JSON.stringify({ at: Date.now(), store }),
      );
    }
  } catch (_) {}
  requestFirebaseBackgroundSync().catch((error) => {
    console.warn("[SYNC] background sync registration failed:", error);
  });
}

async function requestFirebaseBackgroundSync() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(false);
  const env = getFirebaseEnv();
  if (env === "development") return Promise.resolve(false);
  const registration = await navigator.serviceWorker.ready;
  if (!registration.sync || typeof registration.sync.register !== "function")
    return false;
  await registration.sync.register("firebase-sync-" + env);
  return true;
}

window.addEventListener("storage", (e) => {
  if (e.key === "mgs_sync_signal") {
    updateSyncDot();
    if (
      _syncRealtimeLeader &&
      navigator.onLine &&
      fbReady &&
      fbDb
    )
      scheduleSync(100);
  } else if (e.key === "mgs_sync_remote_signal") {
    let remoteStore = "remote";
    try {
      remoteStore = JSON.parse(e.newValue || "{}").store || remoteStore;
    } catch (error) {
      console.warn("[SYNC] Could not parse remote update signal:", error);
    }
    _refreshAfterRemoteSync(remoteStore);
  } else if (e.key && e.key.startsWith("mgs_sync_quota_retry_until:")) {
    const retryAt = _activeQuotaRetryAt();
    if (retryAt > Date.now()) {
      _lastSyncError = _quotaCooldownError(retryAt).message;
      _syncState = { ..._syncState, phase: "error", lastError: _lastSyncError };
      _pauseRealtimeLeaderForQuota(retryAt).catch((error) => {
        console.error("[SYNC] Could not pause realtime sync during quota backoff:", error);
      });
      _broadcastSyncStatus();
    }
    updateSyncDot();
  }
});

async function _refreshAfterRemoteSync(store) {
  try {
    await _refreshAllViews();
  } catch (error) {
    console.warn("[SYNC] Could not refresh this tab after a remote update:", error);
  }
  if (
    typeof document !== "undefined" &&
    typeof document.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    document.dispatchEvent(
      new CustomEvent("malimali:sync-remote-change", {
        detail: { store: store || "remote" },
      }),
    );
  }
  updateSyncDot();
}

function _broadcastRemoteSyncChange(store) {
  if (
    typeof document !== "undefined" &&
    typeof document.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    document.dispatchEvent(
      new CustomEvent("malimali:sync-remote-change", { detail: { store } }),
    );
  }
  try {
    if (_syncChannel) {
      _syncChannel.postMessage({
        type: "sync-remote-change",
        store,
        at: Date.now(),
      });
    } else {
      localStorage.setItem(
        "mgs_sync_remote_signal",
        JSON.stringify({ at: Date.now(), store, id: _syncUuid() }),
      );
    }
  } catch (error) {
    console.warn("[SYNC] Could not notify other tabs about a remote update:", error);
  }
}

function _broadcastSyncStatus() {
  try {
    if (_syncChannel)
      _syncChannel.postMessage({
        type: "sync-status",
        state: { ..._syncState },
      });
  } catch (_) {}
}

function _syncMetaGet(key) {
  return dbGet("sync_meta", key);
}

function _syncMetaPut(value) {
  return dbPut("sync_meta", value);
}

const SYNC_LOG_KEY_PREFIX = "sync-log:";
const SYNC_LOG_LIMIT = 500;

function _syncLogDeviceName() {
  return navigator.userAgentData?.platform || navigator.platform || "This device";
}

function _emitSyncLog(entry) {
  if (
    typeof document === "undefined" ||
    typeof document.dispatchEvent !== "function" ||
    typeof CustomEvent !== "function"
  )
    return;
  document.dispatchEvent(new CustomEvent("malimali:sync-log", { detail: entry }));
}

async function _writeSyncLog(entry) {
  try {
    await _syncMetaPut(entry);
    _emitSyncLog(entry);
    return true;
  } catch (error) {
    console.error("[SYNC] Could not save sync history:", error);
    return false;
  }
}

async function _pruneSyncLogs() {
  try {
    const logs = (await dbAll("sync_meta"))
      .filter((entry) => String(entry.key || "").startsWith(SYNC_LOG_KEY_PREFIX))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    for (const entry of logs.slice(SYNC_LOG_LIMIT)) {
      await dbDelete("sync_meta", entry.key);
    }
  } catch (error) {
    console.error("[SYNC] Could not prune sync history:", error);
  }
}

async function _startSyncLog(direction, details = {}) {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return null;
  const startedAt = new Date().toISOString();
  const entry = {
    ...details,
    key: SYNC_LOG_KEY_PREFIX + _syncUuid(),
    direction,
    deviceId: _syncClient(),
    deviceName: _syncLogDeviceName(),
    environment: getFirebaseEnv(),
    status: "in_progress",
    startedAt,
    updatedAt: startedAt,
    finishedAt: null,
    collections: details.collections || [],
    collectionCounts: details.collectionCounts || {},
    recordsTotal: Number(details.recordsTotal) || 0,
    recordsProcessed: 0,
    recordsFailed: 0,
    error: null,
  };
  if (!(await _writeSyncLog(entry))) return null;
  await _pruneSyncLogs();
  return entry.key;
}

async function _updateSyncLog(key, changes = {}) {
  if (!key) return;
  try {
    const current = await _syncMetaGet(key);
    if (!current) return;
    await _writeSyncLog({
      ...current,
      ...changes,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[SYNC] Could not update sync history:", error);
  }
}

async function _finishSyncLog(key, status, changes = {}) {
  if (!key) return;
  try {
    const current = await _syncMetaGet(key);
    if (!current) return;
    const finishedAt = new Date().toISOString();
    await _updateSyncLog(key, {
      ...changes,
      status,
      finishedAt,
      durationMs: Math.max(0, Date.parse(finishedAt) - Date.parse(current.startedAt)),
    });
  } catch (error) {
    console.error("[SYNC] Could not finish sync history:", error);
  }
}

async function _logBlockedSync(direction, error, records = []) {
  const collectionCounts = {};
  for (const record of records) {
    const collection = record.collection || "unknown";
    collectionCounts[collection] = (collectionCounts[collection] || 0) + 1;
  }
  const logId = await _startSyncLog(direction, {
    collections: Object.keys(collectionCounts),
    collectionCounts,
    recordsTotal: records.length,
  });
  await _finishSyncLog(logId, "blocked", { error });
}

function _syncTimestampValue(record) {
  const raw =
    record &&
    (record._syncUpdatedAt ||
      record.updatedAt ||
      record.createdAt ||
      record.date);
  if (!raw) return "";
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "";
}

async function _getCursor(env, store, kind) {
  const record = await _syncMetaGet(_cursorKey(env, store, kind));
  return record ? record.value : null;
}

async function _setCursor(env, store, kind, value) {
  if (value === null || value === undefined) return;
  const existing = await _getCursor(env, store, kind);
  // Cursors only move forward.
  if (existing !== null) {
    const older =
      kind === "server"
        ? String(value) < String(existing)
        : Date.parse(value) < Date.parse(existing);
    if (older) return;
  }
  await _syncMetaPut({ key: _cursorKey(env, store, kind), value, updatedAt: Date.now() });
}

async function _clearCursors(env) {
  for (const record of await dbAll("sync_meta")) {
    if (
      String(record.key).startsWith("cursor2:" + env + ":") ||
      String(record.key).startsWith("cursor:" + env + ":")
    )
      await dbDelete("sync_meta", record.key);
  }
}

/** Server cursor value: sortable "seconds:nanoseconds" string. */
function _tsKey(ts) {
  if (!ts || typeof ts.seconds !== "number") return null;
  return String(ts.seconds).padStart(12, "0") + ":" + String(ts.nanoseconds || 0).padStart(9, "0");
}

function _tsFromKey(key) {
  const { Timestamp } = window._fbImports;
  if (!key) return new Timestamp(0, 0);
  const [seconds, nanos] = String(key).split(":");
  return new Timestamp(Number(seconds) || 0, Number(nanos) || 0);
}

/** Query for one page of changes, in cursor order. kind: "server" | "client" | "full". */
function _changesQuery(collectionName, kind, since, after) {
  const { query, where, orderBy, startAfter, limit, documentId } = window._fbImports;
  const constraints = [];
  if (kind === "server") {
    constraints.push(
      where(SYNC_SERVER_FIELD, ">", _tsFromKey(since)),
      orderBy(SYNC_SERVER_FIELD),
      orderBy(documentId()),
    );
  } else if (kind === "client") {
    constraints.push(
      where("_syncUpdatedAt", ">=", since),
      orderBy("_syncUpdatedAt"),
      orderBy(documentId()),
    );
  } else {
    constraints.push(orderBy(documentId()));
  }
  if (after) constraints.push(startAfter(after));
  constraints.push(limit(SYNC_PULL_PAGE));
  return query(fbCol(collectionName), ...constraints);
}

/** Realtime listener query: everything written after the saved server cursor. */
function _syncSinceQuery(collectionName, sinceKey) {
  const { query, where, orderBy, Timestamp } = window._fbImports;
  return query(
    fbCol(collectionName),
    where(SYNC_SERVER_FIELD, ">", sinceKey ? _tsFromKey(sinceKey) : Timestamp.now()),
    orderBy(SYNC_SERVER_FIELD),
  );
}

/** Legacy listener query (no server timestamps available in the Firebase imports). */
function _legacySinceQuery(collectionName, sinceIso) {
  const { query, where, orderBy, documentId } = window._fbImports;
  return query(
    fbCol(collectionName),
    where("_syncUpdatedAt", ">=", sinceIso || new Date().toISOString()),
    orderBy("_syncUpdatedAt"),
    orderBy(documentId()),
  );
}

function _completeSyncQueueEntry(queueId, resume) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["sync_queue", "sync_meta"], "readwrite");
    tx.objectStore("sync_queue").delete(queueId);
    tx.objectStore("sync_meta").put(resume);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("Sync transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("Sync transaction aborted"));
  });
}

function _syncResumeKey(env, direction) {
  return "sync_resume:" + encodeURIComponent(env) + ":" + direction;
}

async function _clearSyncResume(key, clearPullCheckpoints = false) {
  if (!db.objectStoreNames.contains("sync_meta")) return;
  if (clearPullCheckpoints) {
    const prefix = key + ":record:";
    for (const record of await dbAll("sync_meta")) {
      if (record.key === key || record.key.startsWith(prefix))
        await dbDelete("sync_meta", record.key);
    }
    return;
  }
  await dbDelete("sync_meta", key);
}

async function _reconcileInterruptedSyncUnlocked() {
  if (!db || !db.objectStoreNames.contains("sync_queue")) return;
  let resetProcessing = 0;
  if (db.objectStoreNames.contains("sync_queue")) {
    const staleBefore = Date.now() - 30 * 1000;
    for (const entry of await dbAll("sync_queue")) {
      if (
        entry.status === "processing" &&
        (entry.processingAt || entry.createdAt || 0) < staleBefore
      ) {
        entry.status = "pending";
        delete entry.processingAt;
        await dbPut("sync_queue", entry);
        resetProcessing++;
      }
    }
  }

  _syncWriteContext++;
  try {
    for (const store of _SYNCABLE_STORES) {
      if (!db.objectStoreNames.contains(store)) continue;
      for (const record of await dbAll(store)) {
        if (!record._syncUpdatedAt) {
          record._syncUpdatedAt =
            _syncTimestampValue(record) ||
            record.updatedAt ||
            record.createdAt ||
            record.date ||
            new Date().toISOString();
          await dbPut(store, record);
        }
      }
    }
  } finally {
    _syncWriteContext--;
  }

  await _deduplicateSalesUnlocked();
  await repairShoeSizeRecords();
  return { resetProcessing };
}
async function _reconcileInterruptedSync() {
  return _withSyncLock(_reconcileInterruptedSyncUnlocked);
}
window.reconcileInterruptedSync = _reconcileInterruptedSync;

function _setSyncProgress(mode, done, total) {
  clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = null;
  _syncState = { ..._syncState, phase: mode, done, total: total || 0 };
  _broadcastSyncStatus();
  const hasProgress = Number(total) > 0;
  const percent = hasProgress
    ? Math.min(100, Math.round((done / total) * 100))
    : 0;
  const operation =
    mode === "pull"
      ? "downloading"
      : mode === "push"
        ? "uploading"
        : "processing";
  const stage =
    mode === "pull"
      ? "Downloading changes"
      : mode === "push"
        ? "Uploading changes"
        : "Synchronizing";
  _publishSyncPluginState({
    operation,
    stage,
    message:
      total > 0
        ? done + " of " + total + " changes"
        : "Preparing synchronization.",
    progress: {
      percent: hasProgress ? percent : undefined,
      processed: done,
      total: hasProgress ? total : 0,
      stage: stage,
    },
    counts:
      mode === "pull"
        ? {
            pendingDownloads: Math.max((total || 0) - done, 0),
            successful: done,
          }
        : {
            pendingUploads: Math.max((total || 0) - done, 0),
            successful: done,
          },
  });
  const el = document.getElementById("sync-progress");
  const fill = document.getElementById("sync-progress-fill");
  const label = document.getElementById("sync-progress-label");
  const count = document.getElementById("sync-progress-count");
  const percentEl = document.getElementById("sync-progress-percent");
  const track = el && el.querySelector(".sync-progress-track");
  if (!el || !fill || !label || !count || !percentEl || !track) return;
  el.hidden = false;
  el.dataset.mode = mode;
  label.textContent =
    mode === "pull" ? "Downloading" : mode === "push" ? "Uploading" : "Syncing";
  count.textContent =
    total > 0 ? done + " of " + total + " changes" : "Preparing...";
  fill.style.width = percent + "%";
  percentEl.textContent = percent + "%";
  track.setAttribute("aria-valuenow", String(percent));
}

function _scheduleClearSyncProgress(delay = 700) {
  clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = setTimeout(() => {
    _syncProgressClearTimer = null;
    _clearSyncProgress();
  }, delay);
}

function _clearSyncProgress(preserveStatus = false) {
  clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = null;
  _publishSyncPluginState({
    operation: preserveStatus ? undefined : "idle",
    message: preserveStatus ? undefined : "No changes waiting to upload.",
    progress: {
      percent: undefined,
      processed: 0,
      total: 0,
      stage: "Idle",
    },
  });
  const el = document.getElementById("sync-progress");
  const fill = document.getElementById("sync-progress-fill");
  const label = document.getElementById("sync-progress-label");
  const count = document.getElementById("sync-progress-count");
  const percent = document.getElementById("sync-progress-percent");
  const track = el && el.querySelector(".sync-progress-track");
  if (!el) return;
  if (preserveStatus) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  el.dataset.mode = "complete";
  if (label) label.textContent = "Up to date";
  if (count) count.textContent = "No changes waiting";
  if (fill) fill.style.width = "100%";
  if (percent) percent.textContent = "100%";
  if (track) track.setAttribute("aria-valuenow", "100");
}

async function _moveQueueEntryToDeadLetter(entry, error) {
  if (!entry || !db.objectStoreNames.contains("sync_dead_letters")) {
    throw new Error(
      "Cannot archive failed sync entry: dead-letter store is unavailable",
    );
  }
  const deadLetter = {
    collection: entry.collection,
    recordKey: entry.recordKey,
    operation: entry.operation,
    payload: entry.payload || {},
    attempts: entry.attempts || 0,
    createdAt: entry.createdAt || Date.now(),
    failedAt: Date.now(),
    lastError: error && (error.message || String(error)),
    status: "dead-letter",
  };
  await dbAdd("sync_dead_letters", deadLetter);
}

async function _readDeadLetters() {
  if (!db || !db.objectStoreNames.contains("sync_dead_letters")) return [];
  return dbAll("sync_dead_letters");
}

window._readDeadLetters = _readDeadLetters;

/** Put archived (dead-letter) changes back in the upload queue. Returns how many. */
async function _retryDeadLetters() {
  if (!db || !db.objectStoreNames.contains("sync_dead_letters")) return 0;
  let requeued = 0;
  await _withSyncLock(async () => {
    for (const letter of await dbAll("sync_dead_letters")) {
      await dbAdd("sync_queue", {
        collection: letter.collection,
        recordKey: letter.recordKey,
        operation: letter.operation || "upsert",
        payload: letter.payload || {},
        status: "pending",
        attempts: 0,
        createdAt: Date.now(),
      });
      await dbDelete("sync_dead_letters", letter.id);
      requeued++;
    }
  });
  if (requeued) {
    _pushFailCount = 0;
    _lastSyncError = null;
    scheduleSync(50);
    updateSyncDot();
  }
  return requeued;
}
window._retryDeadLetters = _retryDeadLetters;

async function _clearDevelopmentSyncOutbox() {
  const stores = ["sync_queue", "sync_dead_letters"].filter((store) =>
    db && db.objectStoreNames.contains(store),
  );
  if (!stores.length) return;
  await new Promise((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    for (const store of stores) tx.objectStore(store).clear();
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error("Could not clear Development sync outbox"));
  });
  _pushFailCount = 0;
  _lastSyncError = null;
  _syncState = { ..._syncState, phase: "idle", failed: 0, lastError: null };
}

// ══════════════════════════════════════════════════════════════════
// SYNC VERSION SYSTEM
// Every Firestore write bumps a global version counter.
// Each device tracks the last version it processed.
// When cloud version > local version (from another device) → auto-pull.
// ══════════════════════════════════════════════════════════════════
/**
 * Refresh local sync state and publish it to the sync status UI.
 * Uses only local state — no Firestore reads needed.
 */
async function updateSyncDot() {
  const barDot = document.getElementById("sync-bar-dot");
  const barText = document.getElementById("sync-bar-text");

  function _applySyncState(state, label, barMsg) {
    if (barDot) barDot.dataset.state = state;
    if (barText) barText.textContent = barMsg;
    const btnPush = document.getElementById("ssb-btn-push");
    const btnPull = document.getElementById("ssb-btn-pull");
    const btnSync = document.getElementById("ssb-btn-sync");
    const btnOffline = document.getElementById("ssb-btn-offline");
    if (btnPush) btnPush.style.display = state === "ahead" ? "flex" : "none";
    if (btnPull) btnPull.style.display = state === "behind" ? "flex" : "none";
    if (btnSync) btnSync.style.display = state !== "offline" ? "flex" : "none";
    if (btnOffline)
      btnOffline.style.display = state === "offline" ? "flex" : "none";
    if (btnSync)
      btnSync.style.borderColor = state === "error" ? "rgba(220,38,38,.6)" : "";
    const localOnly = getFirebaseEnv() === "development";
    const connection =
      localOnly
        ? "disabled"
        : state === "offline"
          ? navigator.onLine
            ? "error"
            : "offline"
          : state === "error"
            ? "error"
            : "connected";
    _publishSyncPluginState({
      connection,
      connectionMessage:
        connection === "disabled"
          ? "Cloud sync is disabled in Development; data remains on this device."
          : connection === "connected"
            ? ""
            : barMsg,
      operation:
        state === "error" || label === "Upload failed"
          ? "failed"
          : state === "offline"
            ? localOnly
              ? "idle"
              : "paused"
            : label === "Retrying"
              ? "retrying"
              : state === "ahead" || state === "synced"
              ? "idle"
              : undefined,
      message: connection === "disabled" ? undefined : barMsg,
    });
  }

  try {
    const localItems =
      db && db.objectStoreNames.contains("items") ? await dbAll("items") : [];
    const unsynced = localItems.filter((i) => i.id && !i.fbId);
    const queue =
      db && db.objectStoreNames.contains("sync_queue")
        ? await dbAll("sync_queue")
        : [];
    const deadLetters = await _readDeadLetters();
    const pendingQueue = queue.filter((q) => q.status !== "done").length;
    const pending = Math.max(unsynced.length, pendingQueue);
    _publishSyncPluginState({
      counts: {
        pendingUploads: pending,
        pendingDownloads: 0,
        failed: _pushFailCount + deadLetters.length,
      },
    });

    if (!navigator.onLine) {
      _applySyncState(
        "offline",
        "Offline",
        "No internet — changes saved locally",
      );
      return;
    }
    if (!fbReady || !fbDb) {
      _applySyncState(
        "offline",
        "Not connected",
        "Firebase not connected — tap Reconnect",
      );
      return;
    }

    const quotaRetryAt = _activeQuotaRetryAt();
    if (quotaRetryAt > Date.now()) {
      const pendingMessage = pending
        ? " · " + pending + " change(s) waiting locally"
        : "";
      _applySyncState(
        "error",
        "Quota limit",
        _quotaCooldownError(quotaRetryAt).message + pendingMessage,
      );
      return;
    }

    // 1. Push failures
    if (_pushFailCount > 0) {
      if (_syncRetryTimer) {
        const retryInSeconds = Math.max(
          1,
          Math.ceil((_syncRetryAt - Date.now()) / 1000),
        );
        const failedLabel =
          _pushFailCount === 1 ? "1 item" : _pushFailCount + " items";
        _applySyncState(
          "ahead",
          "Retrying",
          "Retrying in " +
            retryInSeconds +
            " sec · " +
            failedLabel +
            " failed",
        );
        return;
      }
      const errMsg = _lastSyncError ? _lastSyncError : "unknown error";
      _applySyncState(
        "ahead",
        "Upload failed",
        _pushFailCount +
          " change(s) failed: " +
          errMsg +
          " — tap Upload to retry",
      );
      return;
    }

    // 2. Unsynced local items (no fbId)
    if (unsynced.length) {
      _applySyncState(
        "ahead",
        "Not uploaded",
        unsynced.length +
          " local item(s) need recovery while the app is open",
      );
      return;
    }

    // 3. Pending local operations
    if (pending) {
      const noun = pending === 1 ? "change" : "changes";
      if (_lastSyncError) {
        _applySyncState(
          "error",
          "Sync error",
          pending + " " + noun + " waiting · " + _lastSyncError,
        );
      } else {
        _applySyncState(
          "ahead",
          "Waiting",
          pending +
            " " +
            noun +
            " waiting — background upload is best-effort where supported",
        );
      }
      return;
    }

    if (deadLetters.length) {
      _applySyncState(
        "error",
        "Archived failures",
        deadLetters.length +
          " change(s) remain in the failed-sync archive and need attention",
      );
      return;
    }

    // 4. All known local changes have been acknowledged. Realtime listeners
    // handle live changes; visibility/online recovery catches up incrementally.
    const now = new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
    _applySyncState(
      "synced",
      "Up to date",
      "No changes waiting to upload · " + now,
    );
    if (!["sync", "push", "pull"].includes(_syncState.phase))
      _scheduleClearSyncProgress();
  } catch (e) {
    _lastSyncError = e.message || "Could not read local sync state";
    _applySyncState(
      "error",
      "Sync status unknown",
      "Could not verify sync status — tap Sync to retry",
    );
    console.error("[SYNC] failed to read sync status:", e);
  }
}
window.updateSyncDot = updateSyncDot;

/** Push only — upload local changes to cloud */
async function syncPushOnly() {
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Not connected", "err");
    return;
  }
  setFbStatus("syncing");
  try {
    await forcePushToFirebase(true);
    _pushFailCount = 0;
    _lastSyncError = null;
    setFbStatus("on");
    toast("Changes uploaded ✓", "ok");
  } catch (e) {
    _lastSyncError = e.message || "Upload failed";
    setFbStatus("error");
    toast("Upload failed: " + e.message, "err");
  }
  await updateSyncDot();
}
window.syncPushOnly = syncPushOnly;

/** Pull only — download cloud changes to this device */
async function syncPullOnly() {
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Not connected", "err");
    return;
  }
  setFbStatus("syncing");
  try {
    await pullFromFirebase(true);
    await refreshUI({ sync: false });
    setFbStatus("on");
    toast("Changes downloaded ✓", "ok");
  } catch (e) {
    toast("Download failed: " + e.message, "err");
  }
  await updateSyncDot();
}
window.syncPullOnly = syncPullOnly;

/** Retry Firebase connection when offline */
async function retryConnection() {
  toast("Reconnecting…", "");
  try {
    await initFirebase();
  } catch (e) {
    toast("Connection failed: " + e.message, "err");
  }
}
window.retryConnection = retryConnection;

/** Open the sync panel for programmatic callers. */
function openSyncPanel() {
  const panel = document.getElementById("notif-panel");
  const backdrop = document.getElementById("notif-backdrop");
  if (panel) panel.style.display = "block";
  if (backdrop) backdrop.style.display = "block";
  updateSyncDot();
}
window.openSyncPanel = openSyncPanel;

function openSyncPage() {
  const panel = document.getElementById("notif-panel");
  if (panel && panel.style.display !== "none") toggleNotifPanel();
  showPage("settings");
  showSettingsTab("plugins");
  setTimeout(() => {
    document.getElementById("settings-panel-plugins")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 0);
}
window.openSyncPage = openSyncPage;

/** Manual delta sync: pull remote changes before pushing local changes. */
async function runForceSync(silent = false) {
  if (!navigator.onLine) {
    toast("No internet connection", "err");
    return;
  }
  if (!fbReady || !fbDb) {
    toast("Firebase not connected — check Settings", "err");
    return;
  }
  if (!silent) {
    setFbStatus("syncing");
    toast("Syncing…", "");
  }
  try {
    // Repair sale IDs and cancel stale local sale tombstones before draining
    // the outbox, so an old delete cannot remove a sale that still exists.
    const salesRepaired = await deduplicateSales();
    if (salesRepaired > 0)
      console.log(
        "[SYNC] Repaired " + salesRepaired + " sale identity collision(s)",
      );
    await pullFromFirebase(true);
    await forcePushToFirebase(true);
    _pushFailCount = 0;
    _lastSyncError = null;
    await refreshUI({ sync: false });
    setFbStatus("on");
    if (!silent) toast("Sync complete ✓", "ok");
  } catch (e) {
    _lastSyncError = e.message;
    setFbStatus("error");
    if (!silent) toast("Sync failed: " + e.message, "err");
    console.error("[SYNC] runForceSync failed:", e);
  }
  await updateSyncDot();
}
window.runForceSync = runForceSync;

// Debounce timer — prevents rapid-fire re-renders from multiple listener events
let _refreshTimer = null;
let _refreshPending = false;

/**
 * Debounced refresh — waits 600 ms after the last call, then refreshes
 * only what the user can actually see (active page). This eliminates
 * flickering caused by the heartbeat + multiple listeners firing together.
 */
function _refreshAllViews() {
  _refreshPending = true;
  clearTimeout(_refreshTimer);
  _refreshTimer = setTimeout(_doRefresh, 600);
}
window._refreshAllViews = _refreshAllViews;

async function _doRefresh() {
  if (!_refreshPending) return;
  _refreshPending = false;
  try {
    // Always refresh data model
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    // Always refresh lightweight always-visible elements
    try {
      updateHeader();
    } catch (_) {}
    try {
      updateLowStockBadge();
    } catch (_) {}
    try {
      renderDashboard();
    } catch (_) {}
    updateSyncDot();
    // Refresh only the currently visible page to avoid full re-render flicker
    const active = document.querySelector(".page.active");
    const pid = active ? active.id : "";
    if (pid === "page-list" || pid === "page-inventory" || pid === "page-add") {
      try {
        renderList();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "stock-control") {
      try {
        renderStockMonitor();
      } catch (_) {}
    }
    if (pid === "page-sell") {
      try {
        refreshSalesViews();
      } catch (_) {}
      try {
        searchSell();
      } catch (_) {}
    }
    if (pid === "page-operations" || pid === "page-day") {
      try {
        renderDayState();
      } catch (_) {}
      try {
        renderDaySessionsList();
      } catch (_) {}
    }
    if (pid === "page-wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
  } catch (e) {
    console.warn("[SYNC] refresh error:", e.message);
  }
}

/** Called when device comes back online — check version and pull if behind. */
async function _onComeOnline() {
  if (!fbReady || !fbDb) {
    try {
      await initFirebase();
    } catch (_) {}
    return;
  }
  if (!_syncRealtimeLeader) {
    scheduleSync(0);
    await _refreshAfterRemoteSync();
    return;
  }
  setFbStatus("syncing");
  try {
    await pullFromFirebase(true);
    await forcePushToFirebase(true);
    await _refreshAllViews();
    setFbStatus("on");
    toast("Online — sync complete", "ok");
  } catch (e) {
    _lastSyncError = e.message || "Sync failed while reconnecting";
    setFbStatus("error");
  }
}
window.addEventListener("online", () => _onComeOnline());
window.addEventListener("offline", () => {
  toast("Offline — changes saved locally", "");
  updateSyncDot();
});
window.addEventListener("pagehide", () => {
  _stopRealtimeLeaderServices(true).catch((error) => {
    console.error("[SYNC] Could not release the realtime leader lease:", error);
  });
});
window.addEventListener("pageshow", () => {
  if (fbReady && _syncRealtimeLeaderEnv && !_syncRealtimeLeader) {
    _attemptRealtimeLeadership();
  }
});

/** When the app returns from background/screen-off, catch up on missed changes */
async function _onVisibilityChange() {
  if (document.visibilityState !== "visible") return;
  if (!fbReady || !fbDb || !navigator.onLine) return;
  if (!_syncRealtimeLeader) {
    await _refreshAfterRemoteSync();
    return;
  }
  try {
    await pullFromFirebase(true);
    await processSyncQueue(true);
    await _refreshAllViews();
    setFbStatus("on");
  } catch (e) {
    /* non-critical */
  }
}
window._onVisibilityChange = _onVisibilityChange;

function setFbStatus(status) {
  const now = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const envLabel = FIREBASE_ENVIRONMENTS[getFirebaseEnv()]?.label || "";
  const labels = {
    off: "Not connected",
    connecting: "Connecting to Firebase...",
    on: "Synced (" + envLabel + ") · " + now,
    error: "Sync error — pending changes will retry automatically",
    syncing: "Syncing...",
  };
  const localOnly = getFirebaseEnv() === "development";
  const previousStatus = _lastPluginFirebaseStatus;
  const pluginConnection =
    getFirebaseEnv() === "development"
      ? "disabled"
      : status === "error"
        ? "error"
        : status === "off"
          ? navigator.onLine
            ? "error"
            : "offline"
          : status === "connecting"
            ? "connecting"
            : "connected";
  let operation;
  if (status === "connecting" && previousStatus !== "connecting") {
    operation = "checking";
  } else if (status === "syncing" && previousStatus !== "syncing") {
    operation = "preparing";
  } else if (status === "error") {
    operation = "failed";
  } else if (status === "on" && previousStatus === "syncing") {
    operation = "completed";
  } else if (
    status === "on" &&
    ["off", "connecting", "error"].includes(previousStatus)
  ) {
    operation = "idle";
  } else if (status === "off") {
    operation = "idle";
  }
  _publishSyncPluginState({
    connection: pluginConnection,
    connectionMessage:
      pluginConnection === "connected"
        ? "Firebase connection is available in " + envLabel + "."
        : pluginConnection === "disabled"
          ? "Cloud sync is disabled in Development; data remains on this device."
          : labels[status],
    operation,
    message:
      operation === "completed"
        ? "Synchronization completed successfully."
        : operation === "failed"
          ? labels[status]
          : operation === "checking"
            ? labels.connecting
            : operation === "preparing"
              ? labels.syncing
              : undefined,
  });
  _lastPluginFirebaseStatus = status;

  // Reconnect/Disconnect is a single button whose label/action flips with state
  const toggleBtn = document.getElementById("fb-connection-toggle");
  if (toggleBtn) {
    const connected =
      status === "on" || status === "connecting" || status === "syncing";
    toggleBtn.textContent = connected ? "Disconnect" : "Reconnect";
    toggleBtn.classList.toggle("settings-btn--primary", !connected);
    toggleBtn.classList.toggle("settings-btn--ghost", connected);
    toggleBtn.classList.toggle("settings-btn--danger-text", connected);
  }

  if (status === "syncing") _setSyncProgress("sync", 0, 0);
}

// ===== FIREBASE ENVIRONMENTS =====
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
  authDomain: "mandela-generals.firebaseapp.com",
  projectId: "mandela-generals",
  storageBucket: "mandela-generals.firebasestorage.app",
  messagingSenderId: "467998749242",
  appId: "1:467998749242:web:222226a3a0e767eb067b03",
  measurementId: "G-W184ZWRGJH",
};

const FIREBASE_ENVIRONMENTS = Object.freeze({
  production: Object.freeze({
    label: "Production",
    projectId: "mandela-generals",
    collectionPrefix: "",
    appName: "mandela-prod",
  }),
  staging: Object.freeze({
    label: "Staging",
    projectId: "mandela-generals",
    collectionPrefix: "stage_",
    appName: "mandela-stage",
  }),
  development: Object.freeze({
    label: "Development",
    projectId: "mandela-generals",
    collectionPrefix: "dev_",
    appName: "mandela-dev",
  }),
});

function getFirebaseEnv() {
  const host = location.hostname;
  const isLocal =
    host === "localhost" || host === "127.0.0.1" || host === "";
  const pathname = location.pathname.replace(/\/+/g, "/");
  if (!isLocal) {
    if (host.includes("staging") || host.includes("stage")) return "staging";
    if (pathname.includes("/staging/")) return "staging";
  }
  if (isLocal) {
    const stored = localStorage.getItem(KEY_FIREBASE_ENV);
    if (stored === "staging") localStorage.removeItem(KEY_FIREBASE_ENV);
    if (stored && stored !== "staging" && FIREBASE_ENVIRONMENTS[stored])
      return stored;
    return "development";
  }
  const stored = localStorage.getItem(KEY_FIREBASE_ENV);
  if (stored && FIREBASE_ENVIRONMENTS[stored]) return stored;
  return "production";
}

function getFirebaseEnvConfig() {
  return FIREBASE_ENVIRONMENTS[getFirebaseEnv()];
}

function fbColName(name) {
  return (getFirebaseEnvConfig().collectionPrefix || "") + name;
}

function fbCol(name) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.collection(fbDb, fbColName(name));
}

function fbDoc(name, id) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.doc(fbDb, fbColName(name), id);
}

/**
 * Bulk rewrites (restore, deploy, clone) must reach every device through the
 * normal incremental pull. So each written document is stamped as the newest
 * version, and documents that should disappear become tombstones instead of
 * being hard-deleted (a hard delete is invisible to a device that wasn't
 * listening at that moment).
 */
function _authoritativeCopy(data, clientId, counter) {
  const now = Date.now();
  const copy = {
    ...data,
    _hlc: { wall: now, counter, clientId },
    _syncClient: clientId,
    _syncUpdatedAt: new Date(now).toISOString(),
    _syncMutationId: _syncUuid(),
  };
  if (_hasServerCursor()) copy[SYNC_SERVER_FIELD] = window._fbImports.serverTimestamp();
  else delete copy[SYNC_SERVER_FIELD];
  return copy;
}

function _tombstoneFor(id, clientId, counter) {
  return _authoritativeCopy({ fbId: id, _syncDeleted: true }, clientId, counter);
}

async function cloneProductionDataToStaging() {
  if (getFirebaseEnv() !== "staging") {
    toast("This action is available only in Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "Replace all staging cloud data with an exact copy of the production collections?\n\n" +
        "Production will not be changed.",
    )
  )
    return;

  const stores = [
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Cloning production data to staging...");
  const counts = {};
  try {
    for (const store of stores) {
      const source = await getDocs(collection(fbDb, store));
      const targetName = "stage_" + store;
      const target = await getDocs(collection(fbDb, targetName));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      const rewriteClient = "bulk-" + _syncUuid();
      let rewriteCounter = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id) && !snapshot.data()._syncDeleted) {
          batch.set(
            doc(fbDb, targetName, snapshot.id),
            _tombstoneFor(snapshot.id, rewriteClient, rewriteCounter++),
          );
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(
          doc(fbDb, targetName, snapshot.id),
          _authoritativeCopy(snapshot.data(), rewriteClient, rewriteCounter++),
        );
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data cloned exactly from Production", "ok");
    await pullFromFirebase(true, { full: true });
  } catch (error) {
    console.error("[STAGING CLONE]", error);
    toast("Staging clone failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

async function deployStagingDataToProduction() {
  if (getFirebaseEnv() !== "staging") {
    toast("Database deployment is available only from Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "DEPLOY STAGING DATA TO PRODUCTION?\n\n" +
        "This replaces production synced collections with the staging replica.\n" +
        "Production documents not present in staging will be deleted.",
    )
  )
    return;
  if (
    !confirm(
      "Final confirmation: deploy staging to live production now?",
    )
  )
    return;

  const stores = [
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Deploying staging data to production...");
  const counts = {};
  try {
    for (const store of stores) {
      const sourceName = "stage_" + store;
      const source = await getDocs(collection(fbDb, sourceName));
      const target = await getDocs(collection(fbDb, store));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      const rewriteClient = "bulk-" + _syncUuid();
      let rewriteCounter = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id) && !snapshot.data()._syncDeleted) {
          batch.set(
            doc(fbDb, store, snapshot.id),
            _tombstoneFor(snapshot.id, rewriteClient, rewriteCounter++),
          );
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(
          doc(fbDb, store, snapshot.id),
          _authoritativeCopy(snapshot.data(), rewriteClient, rewriteCounter++),
        );
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data deployed to Production", "ok");
  } catch (error) {
    console.error("[STAGING DEPLOY]", error);
    toast("Production deployment failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

async function setAllProductionItemsUntracked() {
  const isLocalHost =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  if (!currentUser || currentUser.role !== "super") {
    toast("Only a super user can change Production tracking modes.", "err");
    return;
  }
  if (isLocalHost || getFirebaseEnv() !== "production") {
    toast("This action is available only in the Production deployment.", "err");
    return;
  }
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Connect to Production Firebase while online, then try again.", "err");
    return;
  }
  if (
    !confirm(
      "Set every Production inventory item to Record Only? Stored quantities and footwear sizes will be preserved, but items will be excluded from tracked stock valuation and stock-based business position. Historical sale tracking modes will be saved first. Back up Production data before continuing.",
    )
  )
    return;

  let updatedItems = 0;
  let savedSaleModes = 0;
  _overlay.show("Preparing Production inventory...");
  try {
    await forcePushToFirebase(true);
    await pullFromFirebase(true);
    if (getFirebaseEnv() !== "production" || !navigator.onLine) {
      throw new Error("Production connection changed before the update began.");
    }

    const [items, sales] = await Promise.all([
      dbAll("items"),
      dbAll("sales"),
    ]);
    const itemById = new Map(items.map((item) => [String(item.id), item]));

    for (const sale of sales) {
      if (sale.isRecord !== undefined && sale.isRecord !== null) continue;
      const item = itemById.get(String(sale.itemId));
      if (!item) continue;
      sale.isRecord = Boolean(item.isRecord);
      await dbPut("sales", sale);
      savedSaleModes += 1;
    }

    for (const item of items) {
      if (item.isRecord === true) continue;
      item.isRecord = true;
      item.updatedAt = new Date().toISOString();
      item.updatedBy = currentUser.username || "system";
      await dbPut("items", item);
      updatedItems += 1;
    }

    await forcePushToFirebase(true);
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    toast(
      `${updatedItems} item${updatedItems === 1 ? "" : "s"} set to Record Only; ${savedSaleModes} historical sale mode${savedSaleModes === 1 ? "" : "s"} preserved.`,
      "ok",
    );
  } catch (error) {
    console.error("[setAllProductionItemsUntracked]", error);
    toast(
      `Production update stopped after ${updatedItems} item${updatedItems === 1 ? "" : "s"} and ${savedSaleModes} sale mode${savedSaleModes === 1 ? "" : "s"} were saved. ${error.message || "Try again after checking the connection."}`,
      "err",
    );
  } finally {
    _overlay.hide();
  }
}

function updateFirebaseEnvUI() {
  const env = getFirebaseEnv();
  const cfg = FIREBASE_ENVIRONMENTS[env];
  const seedVersionEl = document.getElementById("dev-seed-data-version");
  if (seedVersionEl) seedVersionEl.textContent = DEV_SEED_DATA_VERSION;
  const seedAppVersionEl = document.getElementById("dev-seed-app-version");
  if (seedAppVersionEl) seedAppVersionEl.textContent = APP_VERSION;
  const isDev = env === "development";
  const isStaging = env === "staging";
  const isLocal =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  const productionItemsWrap = document.getElementById(
    "production-items-untracked-wrap",
  );
  if (productionItemsWrap) {
    productionItemsWrap.style.display =
      !isLocal && env === "production" && currentUser?.role === "super"
        ? ""
        : "none";
  }
  document.body.dataset.firebaseEnv = env;
  const nameEl = document.getElementById("fb-env-name");
  if (nameEl) nameEl.textContent = cfg.label;
  const projectEl = document.getElementById("fb-env-project");
  if (projectEl)
    projectEl.textContent = isDev
      ? "None - local database only"
      : cfg.projectId;
  const prefixEl = document.getElementById("fb-env-prefix");
  if (prefixEl)
    prefixEl.textContent = isDev
      ? "Collections: none (cloud sync disabled)"
      : isStaging
        ? "Collections: stage_items, stage_sales,..."
        : "Collections: items, sales,...";
  const autosyncEl = document.getElementById("fb-env-autosync");
  if (autosyncEl)
    autosyncEl.textContent = isDev
      ? "Disabled (local database only)"
      : "On every change (when online)";
  const productionButton = document.getElementById("fb-env-prod");
  if (productionButton) {
    productionButton.classList.toggle("active", env === "production");
  }
  const stageButton = document.getElementById("fb-env-stage");
  if (stageButton) {
    stageButton.classList.toggle("active", isStaging);
  }
  const developmentButton = document.getElementById("fb-env-dev");
  if (developmentButton) {
    developmentButton.classList.toggle("active", isDev);
  }

  // Developer tools are only ever visible while actually in Development.
  const devCard = document.getElementById("dev-tools-card");
  if (devCard) devCard.style.display = isDev ? "" : "none";
  const dbNameEl = document.getElementById("dev-tools-dbname");
  if (dbNameEl) dbNameEl.textContent = DB_NAME;

  // Sync actions and diagnostics are inert in Development (cloud is always
  // off there) - hide them so Settings isn't cluttered with dead buttons.
  const syncActions = document.getElementById("fb-sync-actions-wrap");
  if (syncActions) syncActions.style.display = isDev ? "none" : "";
  const diagnostics = document.getElementById("fb-diagnostics-wrap");
  if (diagnostics) diagnostics.style.display = isDev ? "none" : "";
  const stagingClone = document.getElementById("staging-clone-wrap");
  if (stagingClone) stagingClone.style.display = isStaging ? "" : "none";
}

async function setFirebaseEnvironment(env) {
  if (!FIREBASE_ENVIRONMENTS[env]) return;
  const isLocal =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  if (isLocal && env === "staging") {
    toast("Staging is hosted only and is not available locally.", "err");
    return;
  }
  if (getFirebaseEnv() === env) {
    updateFirebaseEnvUI();
    return;
  }
  const label = FIREBASE_ENVIRONMENTS[env].label;
  let msg =
    "Switch to " +
    label +
    "?\n\n" +
    "This uses a separate local IndexedDB database and may reload sync state. The app will reload.";
  if (env === "development") {
    msg =
      "Switch to Development?\n\n" +
      "This moves to the separate local development database with cloud sync disabled. " +
      'Use "Rebuild with sample data" afterward to load test data. The app will reload.';
  } else if (env === "staging") {
    msg =
      "Switch to Staging?\n\n" +
      "This moves to the separate staging database and uses stage_-prefixed collections " +
      "in the Mandela Firebase project. It will not write to production collections. The app will reload.";
  } else {
    msg =
      "Switch to Production?\n\n" +
      "This moves to the live shop database and unprefixed Firestore collections. The app will reload.";
  }
  if (!confirm(msg)) return;
  localStorage.setItem(KEY_FIREBASE_ENV, env);
  location.reload();
}

async function initFirebase() {
  try {
    updateFirebaseEnvUI();
    _notifySyncLocalChange("init");
    // Development never talks to the cloud - it runs entirely on its own
    // local database (see initDB()). This is the single choke point every
    // caller (startup, reconnect, sync debug, env switch) goes through.
    if (getFirebaseEnv() === "development") {
      await waitForAppDb();
      await _clearDevelopmentSyncOutbox();
      fbApp = null;
      fbDb = null;
      fbReady = false;
      setFbStatus("off");
      return;
    }
    // IndexedDB must be ready before listeners and sync can inspect local
    // stores. Startup can reach this function while a schema migration is
    // still running, especially on a slow device.
    await waitForAppDb();
    await _cancelRealtimeLeaderElection();
    await _migrateLegacySaleStockMoves();
    setFbStatus("connecting");
    const { initializeApp, getApps, getFirestore, onSnapshot } =
      await waitForFbImports();

    const envCfg = getFirebaseEnvConfig();
    const apps = getApps();
    fbApp =
      apps.find((a) => a.name === envCfg.appName) ||
      initializeApp(FIREBASE_CONFIG, envCfg.appName);
    fbDb = envCfg.databaseId
      ? getFirestore(fbApp, envCfg.databaseId)
      : getFirestore(fbApp);
    fbReady = true;

    // Unsub old listeners before creating new ones
    if (typeof fbUnsub === "function") {
      fbUnsub();
    }
    if (typeof window._fbUnsubSales === "function") {
      window._fbUnsubSales();
    }
    if (typeof window._fbUnsubFin === "function") {
      window._fbUnsubFin();
    }
    if (typeof window._fbUnsubWish === "function") {
      window._fbUnsubWish();
    }
    if (typeof window._fbUnsubSz === "function") {
      window._fbUnsubSz();
    }
    if (typeof window._fbUnsubStockMoves === "function") {
      window._fbUnsubStockMoves();
    }
    if (typeof window._fbUnsubBd === "function") {
      window._fbUnsubBd();
    }
    if (typeof window._fbUnsubCust === "function") {
      window._fbUnsubCust();
    }
    if (typeof window._fbUnsubCustTxn === "function") {
      window._fbUnsubCustTxn();
    }
    if (typeof window._fbUnsubBudget === "function") {
      window._fbUnsubBudget();
    }
    fbUnsub = null;
    window._fbUnsubSales = null;
    window._fbUnsubFin = null;
    window._fbUnsubWish = null;
    window._fbUnsubSz = null;
    window._fbUnsubStockMoves = null;
    window._fbUnsubBd = null;
    window._fbUnsubCust = null;
    window._fbUnsubCustTxn = null;
    window._fbUnsubBudget = null;

    // ── Single, conflict-aware realtime listener layer ─────────────
    // Every collection uses the same remote-merge rules. A remote snapshot
    // can never overwrite a newer local change that is waiting in the queue.
    const realtimeStores = [
      ["items", "items", "items"],
      ["sales", "sales", "sales"],
      ["shoe_sizes", "shoe_sizes", "shoe_sizes"],
      ["stock_moves", "stock_moves", "stock_moves"],
      ["finances", "finances", "finances"],
      ["business_days", "business_days", "business_days"],
      ["wishlist", "wishlist", "wishlist"],
      ["purchase_budgets", "purchase_budgets", "purchase_budgets"],
      ["customers", "customers", "customers"],
      ["customer_txns", "customer_txns", "customer_txns"],
    ];

    const listenerRefs = {
      items: "fbUnsub",
      sales: "_fbUnsubSales",
      shoe_sizes: "_fbUnsubSz",
      stock_moves: "_fbUnsubStockMoves",
      finances: "_fbUnsubFin",
      business_days: "_fbUnsubBd",
      wishlist: "_fbUnsubWish",
      customers: "_fbUnsubCust",
      customer_txns: "_fbUnsubCustTxn",
      purchase_budgets: "_fbUnsubBudget",
    };
    let startupRepairsComplete = false;

    const startRealtimeListener = async (store, collectionName, key) => {
      if (!db.objectStoreNames.contains(store)) return;
      const old = key === "fbUnsub" ? fbUnsub : window[key];
      if (typeof old === "function") {
        try {
          old();
        } catch (_) {}
      }
      const env = getFirebaseEnv();
      const listenQuery = _hasServerCursor()
        ? _syncSinceQuery(collectionName, await _getCursor(env, store, "server"))
        : _legacySinceQuery(collectionName, await _getCursor(env, store, "client"));
      const unsub = onSnapshot(
        listenQuery,
        async (snap) => {
          try {
            window["_retryCount_" + store] = 0;
            await _withSyncLock(() =>
              _withPullIndex(async () => {
                let changed = false;
                const stockMovesToRecompute = [];
                for (const change of snap.docChanges()) {
                  const isCloudClearSuppressed =
                    change.type === "removed" &&
                    _consumeCloudClearRemoval(store, change.doc.id);
                  if (isCloudClearSuppressed) continue;
                  if (change.type !== "removed" && !window._cloudClearInProgress) {
                    _consumeCloudClearRemoval(store, change.doc.id);
                  }
                  const data = { ...change.doc.data(), fbId: change.doc.id };
                  if (change.type === "removed") {
                    // A document leaves this query only when it is physically
                    // deleted (restore/deploy tools); normal deletes are tombstones.
                    const local = await _findLocalByFbId(store, change.doc.id);
                    const pending = await _hasPendingSync(store, change.doc.id);
                    if (local && !pending) {
                      await _localDelete(store, local.id);
                      changed = true;
                      const reference = _remoteStockQtyReference(
                        store,
                        { ...local, _syncDeleted: true },
                        change.doc.id,
                      );
                      if (reference) stockMovesToRecompute.push(reference);
                    }
                  } else if (await _applyRemoteRecord(store, data, change.doc.id)) {
                    changed = true;
                    const reference = _remoteStockQtyReference(store, data, change.doc.id);
                    if (reference) stockMovesToRecompute.push(reference);
                  }
                }
                if (stockMovesToRecompute.length) {
                  await _recomputeRemoteStockMoveQty(stockMovesToRecompute);
                }
                if (changed) {
                  if (store === "items" || store === "shoe_sizes") {
                    await _retryUnresolvedReferences();
                  }
                  if (store === "business_days") {
                    await refreshDayTab();
                  }
                  if (store === "customer_txns") {
                    const ids = new Set(
                      snap
                        .docChanges()
                        .map((c) => c.doc.data()?.customerId)
                        .filter(Boolean),
                    );
                    for (const id of ids) {
                      try {
                        await _recalcBalance(id);
                      } catch (_) {}
                    }
                  }
                  try {
                    await _refreshAllViews();
                  } catch (_) {}
                  _broadcastRemoteSyncChange(store);
                  setFbStatus("on");
                  updateSyncDot();
                }
              }),
            );
          } catch (e) {
            console.error("[FB] " + store + " listener:", e.message);
            _lastSyncError = e.message || String(e);
            updateSyncDot();
          }
        },
        (err) => {
          console.error("[FB] " + store + " listener error:", err.message);
          setFbStatus("error");
          clearTimeout(window["_retry_" + store]);
          const attempts = (window["_retryCount_" + store] || 0) + 1;
          window["_retryCount_" + store] = attempts;
          const retryDelay = _syncRetryDelay(err, attempts, 3000, 30000);
          if (_isQuotaError(err)) {
            _recordQuotaCooldown(Date.now() + retryDelay, err).catch((error) => {
              console.error("[SYNC] Could not record the quota retry time:", error);
            });
            return;
          }
          window["_retry_" + store] = setTimeout(() => {
            if (_syncRealtimeLeader && fbReady && fbDb) {
              startRealtimeListener(store, collectionName, key);
            }
          }, retryDelay);
        },
      );
      if (key === "fbUnsub") fbUnsub = unsub;
      else window[key] = unsub;
    };

    const stopRealtimeLeader = async () => {
      clearInterval(window._syncHeartbeat);
      clearInterval(window._syncPollTimer);
      window._syncHeartbeat = null;
      window._syncPollTimer = null;
      document.removeEventListener("visibilitychange", _onVisibilityChange);
      for (const [store, , key] of realtimeStores) {
        clearTimeout(window["_retry_" + store]);
        window["_retry_" + store] = null;
        const unsubscribe = key === "fbUnsub" ? fbUnsub : window[key];
        if (typeof unsubscribe === "function") {
          try {
            unsubscribe();
          } catch (error) {
            console.warn("[SYNC] Could not stop " + store + " listener:", error);
          }
        }
        if (key === "fbUnsub") fbUnsub = null;
        else window[key] = null;
      }
    };

    const startRealtimeLeader = async () => {
      const quotaRetryAt = await _refreshQuotaRetryAt();
      if (quotaRetryAt > Date.now()) {
        setFbStatus("error");
        await _pauseRealtimeLeaderForQuota(quotaRetryAt);
        return;
      }

      // These repairs scan local data and should only be run by the elected
      // tab, not once per open tab.
      if (!startupRepairsComplete) {
        await _reconcileInterruptedSync();
        await normalizeSyncIds();
        await _backfillStableForeignIds();
        startupRepairsComplete = true;
      }
      for (const [store, collectionName] of realtimeStores) {
        if (!_syncRealtimeLeader || _syncRealtimeLeaderQuotaPaused) return;
        await startRealtimeListener(store, collectionName, listenerRefs[store]);
      }
      if (!_syncRealtimeLeader || _syncRealtimeLeaderQuotaPaused) return;

      setFbStatus("on");
      toast("Firebase connected (" + getFirebaseEnvConfig().label + ")", "ok");

      // Page visibility, heartbeat and fallback poll are owned by one tab.
      document.removeEventListener("visibilitychange", _onVisibilityChange);
      document.addEventListener("visibilitychange", _onVisibilityChange);
      clearInterval(window._syncHeartbeat);
      clearInterval(window._syncPollTimer);
      window._syncHeartbeat = setInterval(() => {
        if (fbReady && fbDb && navigator.onLine) scheduleSync(0);
      }, 60000);
      window._syncPollTimer = setInterval(async () => {
        if (!fbReady || !fbDb || !navigator.onLine || !_syncRealtimeLeader) return;
        try {
          await pullFromFirebase(true);
          await processSyncQueue(true);
        } catch (error) {
          console.warn("[SYNC] fallback poll failed:", error.message);
        }
      }, 15 * 60 * 1000);

      // The first catch-up pull also resumes any queued writes.
      try {
        await pullFromFirebase(true);
        await forcePushToFirebase(true);
      } catch (error) {
        _lastSyncError = error.message || String(error);
        setFbStatus("error");
        console.error("[SYNC] initial sync failed:", error);
      }
      await updateSyncDot();
    };

    const isLeader = await _startRealtimeLeaderElection(
      getFirebaseEnv(),
      startRealtimeLeader,
      stopRealtimeLeader,
    );
    if (!isLeader && !_syncRealtimeLeaderStartFailed) {
      const quotaRetryAt = await _refreshQuotaRetryAt();
      if (quotaRetryAt > Date.now()) {
        _lastSyncError = _quotaCooldownError(quotaRetryAt).message;
        _syncState = { ..._syncState, phase: "error", lastError: _lastSyncError };
        setFbStatus("error");
      } else {
        setFbStatus("on");
      }
    }
  } catch (e) {
    // Connection setup failed (SDK, config, listeners).
    setFbStatus("error");
    fbReady = false;
    console.error("[FB] initFirebase error:", e);
    toast("Firebase error: " + e.message, "err");
    return;
  }

  await updateSyncDot();
}

function waitForFbImports() {
  return new Promise((res, rej) => {
    let attempts = 0;
    const check = () => {
      if (window._fbImports) {
        res(window._fbImports);
        return;
      }
      if (window._fbImports === null) {
        rej(new Error("Firebase SDK failed to load"));
        return;
      }
      if (++attempts > 150) {
        rej(new Error("Firebase SDK timeout after 15s"));
        return;
      }
      setTimeout(check, 100);
    };
    check();
  });
}

async function saveFirebaseConfig() {
  try {
    // Config is hardcoded - just reconnect
    if (fbUnsub) {
      fbUnsub();
      fbUnsub = null;
    }
    fbApp = null;
    fbDb = null;
    fbReady = false;
    await initFirebase();
  } catch (e) {
    console.error("[saveFirebaseConfig]", e);
    toast("Error: " + e.message, "err");
  }
}

function _fbSlug(s, fallback) {
  const out = String(s || fallback || "x")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return out || fallback || "x";
}

function stableItemFbId(item) {
  const code = _fbSlug(item && item.code, "x");
  if (item && item.isShoe) {
    const sizes =
      item.dedupKey && String(item.dedupKey).startsWith("shoe:")
        ? String(item.dedupKey).slice(5)
        : String(item.sizeSet || item.variant || "shoe")
            .split(",")
            .map((size) => size.trim())
            .filter(Boolean)
            .sort()
            .join("-");
    return "itm_" + code + "_shoe_" + (_fbSlug(sizes, "shoe") || "shoe");
  }
  const variant =
    _fbSlug(item && (item.variant || item.size), "std");
  return "itm_" + code + "_" + variant;
}

function _remoteStockQtyReference(store, record, fbId) {
  if (!record) return null;
  if (store === "items") {
    return { itemId: record.id, itemFbId: fbId };
  }
  if (store === "shoe_sizes") {
    const reference = {
      itemId: record.itemId,
      itemFbId: record.itemFbId,
    };
    if (record._syncDeleted) return reference;
    reference.sizeId = record.id;
    reference.sizeFbId = fbId;
    return reference;
  }
  if (store === "stock_moves") return record;
  return null;
}

function _itemNaturalKey(item) {
  if (!item) return "";
  const code = String(item.code || "").trim().toLowerCase();
  if (!code) return "";
  if (item.isShoe) {
    if (item.dedupKey) return String(item.dedupKey);
    const sizes = String(item.sizeSet || item.shoeSizes || item.variant || "")
      .split(",")
      .map((size) => size.trim())
      .filter(Boolean)
      .sort();
    return "shoe:" + code + ":" + (sizes.length ? sizes.join(",") : "no-size");
  }
  const variant =
    String(item.variant || item.size || "").trim().toLowerCase() || "no-variant";
  return "std:" + code + ":" + variant;
}

function stableWishFbId(wish) {
  if (wish && wish.fbId) return wish.fbId;
  const when =
    ((wish && wish.createdAt) || "").replace(/[^0-9]/g, "").slice(0, 14) || "0";
  const name = _fbSlug(wish && wish.name, "w").slice(0, 24);
  return "wish_" + when + "_" + name;
}

function stableBusinessDayFbId(bd) {
  const d = (
    (bd && (bd.businessDate || bd.business_date)) ||
    "unknown"
  ).replace(/[^0-9-]/g, "");
  return "bd_" + d;
}

function stableShoeSizeFbId(sz) {
  if (sz && sz.codeSize) return "sz_" + _fbSlug(sz.codeSize, "sz");
  return (
    "sz_" +
    _fbSlug(sz && sz.code) +
    "_" +
    String(sz && sz.size != null ? sz.size : 0)
  );
}

function stableSaleFbId(sale) {
  if (sale && sale.fbId) return sale.fbId;
  const identity =
    typeof _syncUuid === "function"
      ? _syncUuid()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  return "sale_" + identity;
}

function stableFinanceFbId(entry) {
  if (entry && entry.fbId) return entry.fbId;
  const ts =
    ((entry && (entry.createdAt || entry.date)) || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 17) || "0";
  const type = _fbSlug(entry && entry.type, "flow");
  const amount = String(Math.round(Number(entry && entry.amount || 0) * 100));
  const lid = entry && entry.id != null ? String(entry.id) : _syncUuid();
  return "fin_" + ts + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}

function stableCustomerFbId(customer) {
  if (customer && customer.fbId) return customer.fbId;
  if (customer && customer.customerId != null)
    return "cust_" + _fbSlug(customer.customerId, "x");
  return "cust_" + _fbSlug(customer && (customer.phone || customer.name), "x");
}

function stableCustomerTxnFbId(txn) {
  if (txn && txn.fbId) return txn.fbId;
  const ts =
    ((txn && (txn.createdAt || txn.date)) || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 17) || "0";
  const customer = _fbSlug(txn && txn.customerId, "x");
  const type = _fbSlug(txn && txn.type, "txn");
  const amount = String(Math.round(Number(txn && txn.amount || 0) * 100));
  const lid = txn && txn.id != null ? String(txn.id) : _syncUuid();
  return "ctxn_" + ts + "_" + customer + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}

function stablePurchaseBudgetFbId(budget) {
  if (budget && budget.fbId) return budget.fbId;
  const date = String(budget && (budget.startDate || budget.createdAt) || "")
    .replace(/[^0-9-]/g, "")
    .slice(0, 10);
  return "budget_" + (date || "x") + "_" + _fbSlug(budget && (budget.name || budget.title), "local");
}

/**
 * Give an item a cloud ID if it has none. An existing ID is never changed:
 * renaming re-uploaded items under new IDs, and items without a code all
 * collided on the same ID (e.g. "itm_x_std") and overwrote each other.
 */
async function _uniqueFbId(store, base) {
  const taken = new Set(
    (await dbAll(store)).map((record) => String(record.fbId || "")).filter(Boolean),
  );
  if (!taken.has(base)) return base;
  const suffix = String(_syncUuid()).replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase();
  return base + "_" + suffix;
}

async function ensureItemFbId(item) {
  if (item.fbId) return item.fbId;
  item.fbId = await _uniqueFbId("items", stableItemFbId(item));
  await dbPut("items", item);
  await _queueSync("items", item);
  return item.fbId;
}

async function normalizeSyncIds() {
  _syncWriteContext++;
  try {
    for (const item of await dbAll("items")) {
      const dedupKey = _itemNaturalKey(item);
      if (item.dedupKey !== dedupKey) {
        item.dedupKey = dedupKey;
        await dbPut("items", item);
      }
    }
  } finally {
    _syncWriteContext--;
  }
  for (const item of await dbAll("items")) {
    if (!item.fbId) await ensureItemFbId(item);
  }
  _syncWriteContext++;
  try {
    for (const sz of await dbAll("shoe_sizes")) {
      if (!sz.fbId) {
        sz.fbId = await _uniqueFbId("shoe_sizes", stableShoeSizeFbId(sz));
        await dbPut("shoe_sizes", sz);
      }
    }
    await repairShoeSizeRecords();
    for (const bd of await dbAll("business_days")) {
      if (!bd.fbId) {
        bd.fbId = stableBusinessDayFbId(bd);
        await dbPut("business_days", bd);
      }
    }
    if (db.objectStoreNames.contains("wishlist")) {
      for (const w of await dbAll("wishlist")) {
        if (!w.fbId) {
          w.fbId = stableWishFbId(w);
          await dbPut("wishlist", w);
        }
      }
    }
  } finally {
    _syncWriteContext--;
  }
}

function _syncRecordKey(collection, record) {
  if (!record) return "";
  return String(
    record.fbId ||
      _syncIdentity(collection, record) ||
      record.id ||
      record.codeSize ||
      record.code ||
      record.customerId ||
      "",
  );
}

async function _attachStableForeignIds(collection, record) {
  if (!record) return record;
  const itemIdField =
    collection === "wishlist"
      ? "stockedItemId"
      : ["sales", "shoe_sizes", "stock_moves"].includes(collection)
        ? "itemId"
        : null;

  if (itemIdField && record[itemIdField] != null) {
    const item = await dbGet("items", Number(record[itemIdField]));
    if (item) {
      const itemFbId =
        item.fbId ||
        (typeof stableItemFbId === "function" ? stableItemFbId(item) : "");
      if (itemFbId) {
        if (collection === "wishlist") record.stockedItemFbId = itemFbId;
        else record.itemFbId = itemFbId;
      }
      if (collection === "stock_moves" && !record.itemCode && item.code) {
        record.itemCode = item.code;
      }
    }
  }

  if (collection === "stock_moves" && record.sizeId != null) {
    const size = await dbGet("shoe_sizes", Number(record.sizeId));
    if (size) {
      const sizeFbId =
        size.fbId ||
        (typeof stableShoeSizeFbId === "function"
          ? stableShoeSizeFbId(size)
          : "");
      if (sizeFbId) record.sizeFbId = sizeFbId;
    }
  }

  if (
    collection === "purchase_budgets" &&
    Array.isArray(record.purchaseHistory)
  ) {
    for (const purchase of record.purchaseHistory) {
      if (!purchase || purchase.itemId == null) continue;
      const item = await dbGet("items", Number(purchase.itemId));
      if (!item) continue;
      const itemFbId =
        item.fbId ||
        (typeof stableItemFbId === "function" ? stableItemFbId(item) : "");
      if (itemFbId) purchase.itemFbId = itemFbId;
      if (!purchase.itemCode && item.code) purchase.itemCode = item.code;
    }
  }
  return record;
}

async function _queueSyncUnlocked(collection, record, operation = "upsert") {
  if (
    typeof getFirebaseEnv === "function" &&
    getFirebaseEnv() === "development"
  )
    return;
  if (!db.objectStoreNames.contains("sync_queue")) return;
  record = record || {};
  if (operation === "upsert") {
    await _attachStableForeignIds(collection, record);
    _prepareSyncRecord(collection, record);
  }
  const key = _syncRecordKey(collection, record);
  if (!key) throw new Error("Cannot queue sync record without an id");
  const queue = await dbAll("sync_queue");
  const same = queue.filter(
    (q) =>
      q.collection === collection &&
      q.recordKey === key &&
      (q.operation || "upsert") === operation,
  );
  if (
    operation === "delete" &&
    same.some((q) => q.operation === "delete" && q.status !== "done")
  )
    return;
  if (
    operation === "upsert" &&
    record._syncMutationId &&
    same.some(
      (q) => q.payload && q.payload._syncMutationId === record._syncMutationId,
    )
  )
    return;
  const tx = db.transaction(["sync_queue", "sync_meta"], "readwrite");
  const metaReq = tx.objectStore("sync_meta").get("state");
  metaReq.onsuccess = () => {
    const meta = metaReq.result || {
      key: "state",
      clock: 0,
      clientId: _syncClient(),
    };
    const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
    _syncClock = clock;
    const now = new Date().toISOString();
    record._syncMutationId = record._syncMutationId || _syncUuid();
    tx.objectStore("sync_meta").put({
      ...meta,
      key: "state",
      clock,
      clientId: _syncClient(),
      updatedAt: now,
    });
    tx.objectStore("sync_queue").add(
      _queueRecord(collection, record, operation, clock, now),
    );
  };
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error("Unable to queue sync operation"));
  });
  if (operation === "upsert" && same.length) {
    for (const pending of same) {
      if (pending.status !== "done") {
        await dbDelete("sync_queue", pending.id);
      }
    }
  }
}

async function _queueSync(collection, record, operation = "upsert") {
  if (
    typeof getFirebaseEnv === "function" &&
    getFirebaseEnv() === "development"
  )
    return;
  await _withSyncLock(() => _queueSyncUnlocked(collection, record, operation));
  requestFirebaseBackgroundSync().catch((error) => {
    console.warn("[SYNC] background sync registration failed:", error);
  });
  scheduleSync(50);
}

function _legacySaleMoveFbId(move, previousFbId) {
  const sourceClient = String(
    (move._hlc && move._hlc.clientId) || move._syncClient || "legacy",
  );
  return (
    "sm2_legacy_" +
    encodeURIComponent(
      JSON.stringify([
        sourceClient,
        String(previousFbId),
        String(move.saleFbId || ""),
        String(move.createdAt || ""),
        String(move.refId || ""),
      ]),
    )
  );
}

async function _migrateLegacySaleStockMoves() {
  if (
    !db ||
    !db.objectStoreNames.contains("stock_moves") ||
    !db.objectStoreNames.contains("sync_queue") ||
    !db.objectStoreNames.contains("sync_meta")
  ) {
    return 0;
  }
  return _withSyncLock(async () => {
    let migratedCount = 0;
    const moves = await dbAll("stock_moves");
    for (const move of moves) {
      if (!["sale", "sale_edit", "void"].includes(move.reason)) continue;
      const markerFbId = move._legacyFbId
        ? String(move._legacyFbId)
        : "";
      const previousFbId = markerFbId || String(move.fbId || move.id || "");
      if (!previousFbId) continue;
      if (!markerFbId && previousFbId.startsWith("sm2_")) continue;

      const nextFbId = markerFbId
        ? String(move.fbId || "")
        : _legacySaleMoveFbId(move, previousFbId);
      if (!nextFbId || (!markerFbId && nextFbId === previousFbId)) continue;
      if (!markerFbId) {
        move._legacyFbId = previousFbId;
        move.fbId = nextFbId;
        await dbPut("stock_moves", move);
      }

      const tombstone = { ...move, fbId: previousFbId };
      delete tombstone._legacyFbId;
      await _queueSyncUnlocked("stock_moves", tombstone, "delete");

      const upload = { ...move };
      delete upload._legacyFbId;
      await _queueSyncUnlocked("stock_moves", upload, "upsert");

      const queue = await dbAll("sync_queue");
      const queuedUpload = queue
        .filter(
          (entry) =>
            entry.collection === "stock_moves" &&
            entry.recordKey === nextFbId &&
            entry.operation === "upsert",
        )
        .sort((left, right) =>
          _compareSyncVersion(right.payload || {}, left.payload || {}),
        )[0];
      if (queuedUpload && queuedUpload.payload) {
        Object.assign(move, queuedUpload.payload);
      }
      delete move._legacyFbId;
      await dbPut("stock_moves", move);
      migratedCount += 1;
    }

    if (migratedCount) {
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return migratedCount;
  });
}

async function saleSaveStatus() {
  if (!db.objectStoreNames.contains("sync_queue")) {
    return { pending: true, label: "saved locally, sync pending" };
  }
  const pending = (await dbAll("sync_queue")).filter(
    (entry) => entry.status !== "done",
  ).length;
  if (pending || !fbReady || !navigator.onLine) {
    return { pending: true, label: "saved locally, sync pending" };
  }
  return { pending: false, label: "synced" };
}

async function withSaleLock(itemId, work) {
  const lockName = "mgs-sale-" + String(itemId);
  if (navigator.locks?.request) {
    return navigator.locks.request(lockName, { mode: "exclusive" }, work);
  }
  if (!db.objectStoreNames.contains("sync_meta")) return work();
  const owner = _syncUuid();
  const key = "sale_lock:" + String(itemId);
  let acquired = false;
  for (let attempt = 0; attempt < 40 && !acquired; attempt += 1) {
    acquired = await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction("sync_meta", "readwrite");
        const store = tx.objectStore("sync_meta");
        const request = store.get(key);
        request.onsuccess = () => {
          const current = request.result;
          if (
            current &&
            current.expiresAt > Date.now() &&
            current.owner !== owner
          ) {
            tx.abort();
            resolve(false);
            return;
          }
          store.put({ key, owner, expiresAt: Date.now() + 10000 });
          resolve(true);
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => resolve(false);
      } catch (error) {
        reject(error);
      }
    });
    if (!acquired) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!acquired) throw new Error("Another sale is being processed");
  try {
    return await work();
  } finally {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction("sync_meta", "readwrite");
        const store = tx.objectStore("sync_meta");
        const request = store.get(key);
        request.onsuccess = () => {
          if (request.result?.owner === owner) store.delete(key);
        };
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = resolve;
      } catch (_) {
        resolve();
      }
    });
  }
}

async function fbSyncItem(item) {
  try {
    await ensureItemFbId(item);
    if (!item._syncVersion || !item._syncMutationId) await dbPut("items", item);
    await _queueSync("items", item);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue item failed:", e);
    updateSyncDot();
  }
}

async function fbSyncShoeSize(sizeRec) {
  try {
    if (!sizeRec || !sizeRec.codeSize) return;
    if (!sizeRec.fbId) {
      sizeRec.fbId = await _uniqueFbId("shoe_sizes", stableShoeSizeFbId(sizeRec));
      if (sizeRec.id) await dbPut("shoe_sizes", sizeRec);
    }
    if (!sizeRec._syncVersion || !sizeRec._syncMutationId)
      await dbPut("shoe_sizes", sizeRec);
    await _queueSync("shoe_sizes", sizeRec);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue shoe size:", e);
    updateSyncDot();
  }
}

async function fbDeleteItem(fbId) {
  if (!fbId) return;
  try {
    await _queueSync("items", { fbId }, "delete");
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue item delete failed:", e);
    updateSyncDot();
  }
}

async function fbSyncSale(sale) {
  try {
    if (!sale.fbId) {
      sale.fbId = stableSaleFbId(sale);
      if (sale.id) await dbPut("sales", sale);
    }
    if (!sale._syncVersion || !sale._syncMutationId) await dbPut("sales", sale);
    await _queueSync("sales", sale);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue sale failed:", e);
    updateSyncDot();
  }
}

async function fbDeleteSale(sale) {
  if (!sale || !sale.fbId) return 0;
  try {
    await _queueSync("sales", sale, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue sale delete:", e);
    updateSyncDot();
    return 0;
  }
}

async function fbDeleteFinanceEntry(entry) {
  if (!entry || !entry.fbId) return 0;
  try {
    await _queueSync("finances", entry, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue finance delete:", e);
    updateSyncDot();
    return 0;
  }
}

async function fbSyncCustomer(customer) {
  try {
    if (!customer.fbId) {
      customer.fbId = "cust_" + customer.customerId;
      await dbPut("customers", customer);
    }
    if (!customer._syncVersion || !customer._syncMutationId)
      await dbPut("customers", customer);
    await _queueSync("customers", customer);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer:", e);
    updateSyncDot();
  }
}

async function fbSyncCustTxn(txn) {
  try {
    if (!txn.fbId) {
      const ts = (txn.createdAt || new Date().toISOString())
        .replace(/[^0-9]/g, "")
        .slice(0, 14);
      txn.fbId =
        "ctxn_" +
        (txn.customerId || "x") +
        "_" +
        ts +
        "_" +
        (txn.id || Math.floor(Math.random() * 9999));
      if (txn.id) await dbPut("customer_txns", txn);
    }
    if (!txn._syncVersion || !txn._syncMutationId)
      await dbPut("customer_txns", txn);
    await _queueSync("customer_txns", txn);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer txn:", e);
    updateSyncDot();
  }
}

async function fbDeleteCustTxn(txn) {
  if (!txn || !txn.fbId) return 0;
  try {
    await _queueSync("customer_txns", txn, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer txn delete:", e);
    updateSyncDot();
    return 0;
  }
}

function sanitiseForFirestore(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "id") continue;
    if (v === undefined) {
      out[k] = null;
      continue;
    }
    if (
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      !(v instanceof Date)
    ) {
      out[k] = sanitiseForFirestore(v);
    } else out[k] = v;
  }
  return out;
}

function _financeDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_FIN) || "[]");
  } catch (_) {
    return [];
  }
}

function _financeSignature(entry) {
  if (!entry) return "";
  return [
    entry.type || "",
    Number(entry.amount || 0).toFixed(2),
    entry.date || "",
    entry.createdAt || "",
    entry.description || "",
    entry.category || "",
    entry.saleId || "",
  ].join("|");
}

function _rememberDeletedFinance(entry) {
  const markers = _financeDeleteMarkers().filter(
    (m) => Date.now() - (m.deletedAt || 0) < 30 * 24 * 60 * 60 * 1000,
  );
  const marker = {
    fbId: entry && entry.fbId ? entry.fbId : "",
    sig: _financeSignature(entry),
    deletedAt: Date.now(),
  };
  if (
    !markers.some(
      (m) =>
        (marker.fbId && m.fbId === marker.fbId) ||
        (marker.sig && m.sig === marker.sig),
    )
  ) {
    markers.push(marker);
  }
  localStorage.setItem(KEY_DELETED_FIN, JSON.stringify(markers.slice(-250)));
}

function _isDeletedFinanceRemote(fbId, entry) {
  const sig = _financeSignature(entry);
  return _financeDeleteMarkers().some(
    (m) =>
      (fbId && m.fbId && m.fbId === fbId) || (sig && m.sig && m.sig === sig),
  );
}

function _financeRecordsMatch(local, remote) {
  if (!local || !remote) return false;
  if (local.fbId && remote.fbId && local.fbId === remote.fbId) return true;
  if (
    local.saleId &&
    remote.saleId &&
    String(local.saleId) === String(remote.saleId)
  )
    return true;
  return _financeSignature(local) === _financeSignature(remote);
}

function _saleDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_SALE) || "[]");
  } catch (_) {
    return [];
  }
}

function _saleSignature(sale) {
  if (!sale) return "";
  return [
    sale.itemCode || "",
    sale.itemSize || sale.size || "",
    Number(sale.qty || 0).toFixed(2),
    Number(sale.revenue || 0).toFixed(2),
    Number(sale.profit || 0).toFixed(2),
    sale.paymentMethod || "",
    sale.businessDate || "",
    sale.date || sale.createdAt || "",
  ].join("|");
}

function _rememberDeletedSale(sale) {
  const markers = _saleDeleteMarkers().filter(
    (m) => Date.now() - (m.deletedAt || 0) < 30 * 24 * 60 * 60 * 1000,
  );
  const marker = {
    fbId: sale && sale.fbId ? sale.fbId : "",
    sig: _saleSignature(sale),
    deletedAt: Date.now(),
  };
  if (
    !markers.some(
      (m) =>
        (marker.fbId && m.fbId === marker.fbId && m.sig === marker.sig) ||
        (marker.sig && m.sig === marker.sig),
    )
  ) {
    markers.push(marker);
  }
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers.slice(-250)));
}

function _isDeletedSaleRemote(fbId, sale) {
  const sig = _saleSignature(sale);
  return _saleDeleteMarkers().some(
    (m) =>
      (fbId && m.fbId && m.fbId === fbId && m.sig === sig) ||
      (sig && m.sig && m.sig === sig),
  );
}

function _forgetDeletedSale(sale) {
  const fbId = sale && sale.fbId;
  const sig = _saleSignature(sale);
  const markers = _saleDeleteMarkers().filter(
    (m) =>
      !((fbId && m.fbId === fbId && m.sig === sig) || (sig && m.sig === sig)),
  );
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers));
}

function _sameSaleTimestamp(left, right) {
  const leftDate = left && (left.date || left.createdAt);
  const rightDate = right && (right.date || right.createdAt);
  if (!leftDate || !rightDate) return !leftDate && !rightDate;
  const leftTime = Date.parse(leftDate);
  const rightTime = Date.parse(rightDate);
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime))
    return leftTime === rightTime;
  return leftDate === rightDate;
}

function _saleTimestampKey(sale) {
  const value = sale && (sale.date || sale.createdAt);
  if (!value) return "";
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? String(timestamp) : String(value);
}

/**
 * Repair colliding sale IDs without deleting any sales. Different timestamps
 * always represent separate transactions and need separate Firestore documents.
 */
async function _deduplicateSalesUnlocked() {
    const all = await dbAll("sales");
    const groups = new Map();
    for (const sale of all) {
      if (!sale.fbId) continue;
      if (!groups.has(sale.fbId)) groups.set(sale.fbId, []);
      groups.get(sale.fbId).push(sale);
    }

    const repairs = new Map();
    const protectedIds = new Set();
    const knownIds = new Set(all.map((sale) => sale.fbId).filter(Boolean));
    for (const sale of all) {
      if (!sale.fbId || !_isDeletedSaleRemote(sale.fbId, sale)) continue;
      _forgetDeletedSale(sale);
      protectedIds.add(sale.fbId);
      repairs.set(String(sale.fbId), sale);
    }

    for (const [fbId, sales] of groups) {
      if (sales.length < 2) continue;
      const orderedSales = [...sales].sort((left, right) => {
        const byTimestamp = _saleTimestampKey(left).localeCompare(
          _saleTimestampKey(right),
        );
        return (
          byTimestamp || (left.id > right.id ? 1 : left.id < right.id ? -1 : 0)
        );
      });
      protectedIds.add(fbId);
      console.warn(
        "[SYNC] Repairing colliding Firestore ID without deleting sales",
        fbId,
      );
      for (const [index, sale] of orderedSales.entries()) {
        _forgetDeletedSale(sale);
        if (index > 0) {
          const timestamp = _fbSlug(_saleTimestampKey(sale), "unknown");
          const itemCode = _fbSlug(sale.itemCode, "x").slice(0, 50);
          const revenue = String(Math.round(Number(sale.revenue || 0) * 100));
          const newIdBase =
            "sale_" +
            _fbSlug(fbId, "legacy").slice(0, 40) +
            "_" +
            timestamp +
            "_" +
            itemCode +
            "_" +
            revenue +
            "_" +
            _fbSlug(sale.id, "local");
          let newFbId = newIdBase;
          let suffix = 1;
          while (knownIds.has(newFbId)) {
            newFbId = newIdBase + "_" + suffix++;
          }
          sale.fbId = newFbId;
          knownIds.add(newFbId);
          await dbPut("sales", sale);
        }
        repairs.set(String(sale.fbId), sale);
      }
    }

    if (db.objectStoreNames.contains("sync_queue")) {
      const salesByFbId = new Map();
      for (const sale of await dbAll("sales")) {
        if (!sale.fbId) continue;
        if (!salesByFbId.has(String(sale.fbId)))
          salesByFbId.set(String(sale.fbId), sale);
      }
      for (const entry of await dbAll("sync_queue")) {
        if (
          entry.collection === "sales" &&
          entry.operation === "delete" &&
          (protectedIds.has(entry.recordKey) ||
            repairs.has(entry.recordKey) ||
            salesByFbId.has(String(entry.recordKey)))
        ) {
          const sale = salesByFbId.get(String(entry.recordKey));
          if (sale) repairs.set(String(sale.fbId), sale);
          await dbDelete("sync_queue", entry.id);
        }
      }
    }

    for (const sale of repairs.values()) {
      await _queueSyncUnlocked("sales", {
        ...sale,
        _syncMutationId: _syncUuid(),
      });
    }
    if (repairs.size) {
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return repairs.size;
}
async function deduplicateSales() {
  return _withSyncLock(_deduplicateSalesUnlocked);
}
window.deduplicateSales = deduplicateSales;

/**
 * Merge duplicate local item records that share the same sync identity.
 * References are remapped so stock, sales and size records keep one canonical item.
 */
async function _deduplicateItemsUnlocked({
  inferLegacyShoeSizeSets = true,
  preferredItemId = null,
  onlyGroupForItemId = null,
  onlyItemIds = null,
} = {}) {
    const all = await dbAll("items");
    const activeItems = all.filter((item) => !item.archived);
    const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
      ? await dbAll("shoe_sizes")
      : [];
    const itemsByCode = new Map();
    for (const item of activeItems) {
      const code = String(item.code || "").trim().toLowerCase();
      if (!code) continue;
      if (!itemsByCode.has(code)) itemsByCode.set(code, []);
      itemsByCode.get(code).push(item);
    }
    const normalizeSizes = (value) =>
      [...new Set(
        String(value || "")
          .split(/[,;]/)
          .map((size) => size.trim().toLowerCase())
          .filter(Boolean),
      )].sort();
    const groups = new Map();
    for (const item of activeItems) {
      const code = String(item.code || "").trim().toLowerCase();
      if (!code) continue;
      let variant = "";
      if (item.isShoe) {
        const dedupKey = String(item.dedupKey || "").trim().toLowerCase();
        const dedupPrefix = "shoe:" + code + ":";
        const dedupSizes = dedupKey.startsWith(dedupPrefix)
          ? normalizeSizes(dedupKey.slice(dedupPrefix.length))
          : [];
        let sizes = normalizeSizes(item.sizeSet);
        if (
          !sizes.length &&
          dedupSizes.length &&
          !dedupSizes.includes("no-size")
        ) {
          sizes = dedupSizes;
        }

        if (!sizes.length && inferLegacyShoeSizeSets) {
          let matchedSizes = shoeSizes.filter(
            (size) => String(size.itemId) === String(item.id),
          );
          if (
            !matchedSizes.length &&
            (itemsByCode.get(code) || []).length === 1
          ) {
            matchedSizes = shoeSizes.filter(
              (size) =>
                String(size.itemCode || "").trim().toLowerCase() === code,
            );
          }
          sizes = normalizeSizes(
            matchedSizes.map((size) => size.codeSize || size.size).join(","),
          );
        }

        variant = sizes.length
          ? "shoe:" + sizes.join(",")
          : "shoe:unknown:" + String(item.id);
      } else {
        variant =
          "std:" +
          (String(item.variant || item.size || "").trim().toLowerCase() ||
            "no-variant");
      }
      const logicalKey = code + "|" + variant;
      if (!groups.has(logicalKey)) groups.set(logicalKey, []);
      groups.get(logicalKey).push(item);
    }

    let repairs = 0;
    for (const items of groups.values()) {
      if (items.length < 2) continue;
      if (
        onlyGroupForItemId != null &&
        !items.some((item) => String(item.id) === String(onlyGroupForItemId))
      )
        continue;
      const selectedItems = Array.isArray(onlyItemIds)
        ? items.filter((item) =>
            onlyItemIds.some((id) => String(id) === String(item.id)),
          )
        : items;
      if (selectedItems.length < 2) continue;

      const ordered = [...selectedItems].sort((left, right) => {
        if (preferredItemId != null) {
          const leftPreferred = String(left.id) === String(preferredItemId);
          const rightPreferred = String(right.id) === String(preferredItemId);
          if (leftPreferred !== rightPreferred) return leftPreferred ? -1 : 1;
        }
        if (typeof _compareSyncVersion === "function") {
          const versionDelta = _compareSyncVersion(left, right);
          if (versionDelta !== 0) return versionDelta > 0 ? -1 : 1;
        }
        return Number(right.updatedAt || right.createdAt || 0) -
          Number(left.updatedAt || left.createdAt || 0);
      });
      const winner = ordered[0];
      const loserIds = ordered.slice(1).map((item) => item.id);
      const loserFbIds = ordered
        .slice(1)
        .map((item) => item.fbId)
        .filter(Boolean);
      const mergedQty = selectedItems.reduce(
        (total, item) => total + Number(item.qty || 0),
        0,
      );

      // Keep the winner's existing cloud ID; only assign one if it has none.
      if (!winner.fbId) {
        const withId = ordered.find((item) => item.fbId);
        winner.fbId = withId ? withId.fbId : stableItemFbId(winner);
      }
      await dbPut("items", winner);

      for (const loser of ordered.slice(1)) {
        if (loser.id == null) continue;
        for (const [store, key] of [
          ["sales", "itemId"],
          ["stock_moves", "itemId"],
          ["shoe_sizes", "itemId"],
          ["wishlist", "stockedItemId"],
        ]) {
          if (!db.objectStoreNames.contains(store)) continue;
          for (const record of await dbAll(store)) {
            if (String(record[key]) !== String(loser.id)) continue;
            record[key] = winner.id;
            if (
              ["sales", "stock_moves", "shoe_sizes"].includes(store) &&
              winner.fbId
            )
              record.itemFbId = winner.fbId;
            if (
              store === "wishlist" &&
              winner.fbId &&
              record.stockedItemId != null
            )
              record.stockedItemFbId = winner.fbId;
            const updatedRecord = {
              ...record,
              _syncMutationId: _syncUuid(),
            };
            if (_SYNCABLE_STORES.includes(store)) {
              await _queueSyncUnlocked(store, updatedRecord);
            }
            await dbPut(store, updatedRecord);
          }
        }

        _syncWriteContext++;
        try {
          await dbDelete("items", loser.id);
        } finally {
          _syncWriteContext--;
        }
        if (loser.fbId && loser.fbId !== winner.fbId) {
          await _queueSyncUnlocked("items", { fbId: loser.fbId }, "delete");
        }
        repairs++;
      }

      if (!winner.isShoe && !winner.isRecord) {
        const stockMoves = db.objectStoreNames.contains("stock_moves")
          ? await dbAll("stock_moves")
          : [];
        const hasLedgerMoves = stockMoves.some(
          (move) => String(move.itemId) === String(winner.id),
        );
        if (hasLedgerMoves && typeof recomputeDerivedQtyForItem === "function") {
          await recomputeDerivedQtyForItem(winner.id, null);
          winner.qty = Number(await deriveQty(winner.id, null));
          await dbPut("items", winner);
        } else {
          winner.qty = mergedQty;
          if (winner.qtyCache != null) winner.qtyCache = mergedQty;
          await dbPut("items", winner);
        }
      }

      if (db.objectStoreNames.contains("sync_queue")) {
        for (const entry of await dbAll("sync_queue")) {
          if (entry.collection !== "items") continue;
          if (
            (entry.operation || "upsert") !== "delete" &&
            loserFbIds.includes(String(entry.recordKey))
          ) {
            await dbDelete("sync_queue", entry.id);
          }
        }
      }

      await _queueSyncUnlocked("items", {
        ...winner,
        _syncMutationId: _syncUuid(),
      });
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return repairs;
}
async function deduplicateItems(options = {}) {
  return _withSyncLock(() => _deduplicateItemsUnlocked(options));
}
window.deduplicateItems = deduplicateItems;

function _salesMatch(local, remote) {
  if (!local || !remote) return false;
  if (local.fbId && remote.fbId && local.fbId === remote.fbId) return true;
  return _saleSignature(local) === _saleSignature(remote);
}

async function _withSyncLock(fn) {
  const run = async () => {
    const previous = _syncLock;
    let release;
    _syncLock = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(
      "malimali-firestore-sync",
      { mode: "exclusive" },
      run,
    );
  }
  return run();
}

function _remoteTimestamp(record) {
  const v =
    record &&
    (record._syncUpdatedAt ||
      record.updatedAt ||
      record.createdAt ||
      record.date);
  const t = v ? Date.parse(v) : 0;
  return Number.isFinite(t) ? t : 0;
}

function _compareSyncVersion(a, b) {
  const hlcDelta = _hlcCompare(_syncHlcOf(a), _syncHlcOf(b));
  if (hlcDelta !== 0) return hlcDelta;
  const at = _remoteTimestamp(a),
    bt = _remoteTimestamp(b);
  if (at !== bt) return at - bt;
  const ac = String((a && a._syncClient) || ""),
    bc = String((b && b._syncClient) || "");
  return ac < bc ? -1 : ac > bc ? 1 : 0;
}

/**
 * Write several documents in one transaction. Each one is written only if it
 * is newer than the cloud copy; otherwise the cloud copy is returned so it can
 * be applied locally.
 */
async function _writeSyncDocumentsIfNewer(writes, runTransaction) {
  return runTransaction(fbDb, async (transaction) => {
    const snapshots = await Promise.all(writes.map((w) => transaction.get(w.ref)));
    return writes.map((write, i) => {
      const remoteRecord = snapshots[i].exists() ? snapshots[i].data() : null;
      if (remoteRecord && _compareSyncVersion(write.payload, remoteRecord) < 0) {
        return { uploaded: false, remoteRecord };
      }
      transaction.set(write.ref, write.payload);
      return { uploaded: true, remoteRecord: null };
    });
  });
}

async function _writeSyncDocumentIfNewer(ref, payload, runTransaction) {
  return (await _writeSyncDocumentsIfNewer([{ ref, payload }], runTransaction))[0];
}

/** Build the Firestore payload for a queue entry (without changing the entry). */
async function _uploadPayloadFor(q) {
  const queuedPayload = q.payload || {
    fbId: q.recordKey,
    _syncDeleted: q.operation === "delete",
  };
  if (q.operation !== "delete") {
    await _attachStableForeignIds(q.collection, queuedPayload);
    q.payload = queuedPayload;
  }
  const payload = sanitiseForFirestore(_restoreUnresolvedRefs({ ...queuedPayload }));
  if (_hasServerCursor()) payload[SYNC_SERVER_FIELD] = window._fbImports.serverTimestamp();
  return payload;
}

function _syncValue(record) {
  return JSON.stringify(
    Object.keys(record || {})
      .filter((key) => key !== "id")
      .sort()
      .reduce((out, key) => {
        out[key] = record[key];
        return out;
      }, {}),
  );
}

function _localDataValue(record) {
  const syncMetadata = new Set([
    "_syncVersion",
    "_syncMutationId",
    "_syncUpdatedAt",
    "_syncClient",
    "_syncDeleted",
    "_hlc",
  ]);
  return JSON.stringify(
    Object.keys(record || {})
      .filter((key) => key !== "id" && !syncMetadata.has(key))
      .sort()
      .reduce((out, key) => {
        out[key] = record[key];
        return out;
      }, {}),
  );
}

async function _findLocalByFbId(store, fbId) {
  if (!fbId) return undefined;
  const index = await _indexFor(store);
  if (index) return index.find("fbId", (r) => String(r.fbId || ""), String(fbId))[0];
  return (await dbAll(store)).find((r) => String(r.fbId || "") === String(fbId));
}

async function _findLocalForRemote(store, data, fbId) {
  const index = await _indexFor(store);
  const rows = index ? null : await dbAll(store);
  const findBy = (name, keyFn, key) =>
    index
      ? index.find(name, keyFn, key)
      : rows.filter((row) => key !== "" && key != null && keyFn(row) === key);

  const docId = String(fbId || data.fbId || "");
  // Deleted records keep only sync fields (no date, code, etc.), so they
  // can only be matched by document ID. Sales tombstones used to never match.
  if (data._syncDeleted) {
    const matches = findBy("fbId", (r) => String(r.fbId || ""), docId);
    return matches[0];
  }
  if (data.dedupKey) {
    const byNaturalKey = findBy("dedupKey", (r) => String(r.dedupKey || ""), String(data.dedupKey))[0];
    if (byNaturalKey) return byNaturalKey;
  }
  if (docId) {
    const byFb = findBy("fbId", (r) => String(r.fbId || ""), docId).find(
      (r) => store !== "sales" || _sameSaleTimestamp(r, data),
    );
    if (byFb) return byFb;
  }
  if (store === "items" && data.code) {
    const variantOf = (r) =>
      r.isShoe ? "shoe" : String(r.variant || r.size || "").trim().toLowerCase() || "std";
    const keyOf = (r) => String(r.code || "").trim().toLowerCase() + "|" + variantOf(r);
    // Only adopt a local item that isn't in the cloud yet. An item that already
    // has a different cloud ID is a separate document: it is stored separately
    // and merged by the duplicate repair, which also marks the extra copy deleted
    // in the cloud, so every device converges on the same item.
    return findBy("codeVariant", keyOf, keyOf(data)).find((r) => !r.fbId || r.fbId === docId);
  }
  if (store === "shoe_sizes" && data.codeSize)
    return findBy("codeSize", (r) => r.codeSize || "", data.codeSize).find(
      (r) => !r.fbId || r.fbId === docId,
    );
  if (store === "business_days") {
    const date = data.businessDate || data.business_date;
    if (date)
      return findBy("businessDate", (r) => r.businessDate || r.business_date || "", date)[0];
  }
  if (store === "wishlist" && typeof stableWishFbId === "function") {
    // Older wishlist documents may use a different Firestore id. Match them
    // by the stable fields so the local record adopts that cloud identity.
    const keyOf = (r) => stableWishFbId({ ...r, fbId: "" });
    return findBy("wishStable", keyOf, keyOf(data))[0];
  }
  if (store === "customers" && data.customerId != null)
    return findBy("customerId", (r) => String(r.customerId ?? ""), String(data.customerId))[0];
  if (store === "customer_txns") {
    const keyOf = (row) =>
      JSON.stringify([
        row.customerId ?? null,
        row.type ?? null,
        Number(row.amount || 0),
        Number(row.qty || 0),
        Number(row.unitPrice || 0),
        Number(row.totalValue || 0),
        row.itemName || "",
        row.paymentMethod || "",
        row.note || "",
        row.date ?? null,
        row.createdAt ?? null,
      ]);
    return findBy("txnSignature", keyOf, keyOf(data))[0];
  }
  return undefined;
}

async function _hasPendingSync(store, fbId) {
  return (await _queueEntriesFor(store, fbId)).some(
    (x) => x.status !== "done" && x.operation !== "noop",
  );
}

async function _hasNewerPendingSync(store, fbId, remote) {
  const remoteHlc = _syncHlcOf(remote);
  return (await _queueEntriesFor(store, fbId)).some((entry) => {
    if (entry.status === "done" || entry.operation === "noop") return false;
    return _hlcCompare(_syncHlcOf(entry.payload || {}), remoteHlc) >= 0;
  });
}

async function _acknowledgeMatchingQueue(store, fbId, remote) {
  for (const entry of await _queueEntriesFor(store, fbId)) {
    if (entry.operation !== "upsert") continue;
    if (_syncValue(entry.payload || {}) === _syncValue(remote)) {
      await dbDelete("sync_queue", entry.id);
      _forgetQueueEntry(store, fbId, entry.id);
    }
  }
}

async function _recomputeRemoteStockMoveQty(moves) {
  if (!Array.isArray(moves) || moves.length === 0) return;
  if (!db.objectStoreNames.contains("items")) return;
  if (typeof recomputeDerivedQtyForItem !== "function") {
    throw new Error("Stock quantity recomputation is unavailable");
  }

  const items = await dbAll("items");
  const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
    ? await dbAll("shoe_sizes")
    : [];
  const affected = new Map();
  for (const move of moves) {
    if (!move || (move.itemId == null && !move.itemFbId)) continue;
    const item = await _resolveRemoteLocalRecord(
      "items",
      move.itemFbId,
      move._syncClient,
      move.itemId,
      items,
    );
    if (!item) continue;
    let sizeId = null;
    if (move.sizeId != null && move.sizeId !== "") {
      const size = await _resolveRemoteLocalRecord(
        "shoe_sizes",
        move.sizeFbId,
        move._syncClient,
        move.sizeId,
        shoeSizes,
      );
      if (!size) continue;
      sizeId = String(size.id);
    }
    affected.set(JSON.stringify([String(item.id), sizeId]), {
      itemId: item.id,
      sizeId,
    });
  }

  if (affected.size === 0) return;
  _syncWriteContext++;
  try {
    for (const { itemId, sizeId } of affected.values()) {
      await recomputeDerivedQtyForItem(itemId, sizeId);
    }
  } finally {
    _syncWriteContext--;
  }
}

function _remoteIdMapKey(collection, clientId, sourceId) {
  return (
    "remote_id:" +
    collection +
    ":" +
    encodeURIComponent(String(clientId)) +
    ":" +
    encodeURIComponent(String(sourceId))
  );
}

async function _rememberRemoteIdMapping(
  collection,
  sourceId,
  sourceClient,
  localRecord,
) {
  if (
    sourceId == null ||
    !sourceClient ||
    !localRecord ||
    !db.objectStoreNames.contains("sync_meta")
  )
    return;

  const key = _remoteIdMapKey(collection, sourceClient, sourceId);
  const fbId = String(localRecord.fbId || "");
  const previous = await _syncMetaGet(key);
  if (previous?.ambiguous) return;
  if (previous?.fbId && fbId && previous.fbId !== fbId) {
    await _syncMetaPut({
      key,
      sourceId: String(sourceId),
      sourceClient: String(sourceClient),
      ambiguous: true,
    });
    console.warn(
      "[SYNC] Ambiguous remote ID mapping",
      collection,
      sourceClient,
      sourceId,
    );
    return;
  }
  if (
    previous &&
    String(previous.localId) === String(localRecord.id) &&
    previous.fbId === fbId
  )
    return;
  await _syncMetaPut({
    key,
    collection,
    sourceId: String(sourceId),
    sourceClient: String(sourceClient),
    localId: localRecord.id,
    fbId,
  });
}

async function _resolveRemoteLocalRecord(
  collection,
  stableId,
  sourceClient,
  sourceId,
  localRows = null,
) {
  if (!db.objectStoreNames.contains(collection)) return undefined;
  if (stableId) {
    const byStableId = localRows
      ? localRows.find((record) => String(record.fbId || "") === String(stableId))
      : await _findLocalByFbId(collection, stableId);
    if (byStableId) return byStableId;
  }
  if (
    sourceId == null ||
    !sourceClient ||
    !db.objectStoreNames.contains("sync_meta")
  )
    return undefined;
  const mapping = await _syncMetaGet(
    _remoteIdMapKey(collection, sourceClient, sourceId),
  );
  if (!mapping || mapping.ambiguous || mapping.localId == null)
    return undefined;
  const localRecord = await dbGet(collection, mapping.localId);
  if (
    localRecord &&
    (!mapping.fbId || String(localRecord.fbId || "") === mapping.fbId)
  )
    return localRecord;
  return undefined;
}

async function _findLegacyRemoteItem(remote, size = null) {
  const code = String(remote.itemCode || remote.stockedItemCode || "")
    .trim()
    .toLowerCase();
  if (!code) return undefined;
  const index = await _indexFor("items");
  const codeOf = (item) => String(item.code || "").trim().toLowerCase();
  const items = index
    ? index.find("code", codeOf, code)
    : (await dbAll("items")).filter((item) => codeOf(item) === code);
  if (items.length === 1) return items[0];
  if (size == null) return undefined;
  const sizeValue = String(size).trim().toLowerCase();
  const matching = items.filter((item) =>
    String(item.sizeSet || "")
      .split(/[,;]/)
      .some((value) => value.trim().toLowerCase() === sizeValue),
  );
  return matching.length === 1 ? matching[0] : undefined;
}

async function _normalizeRemoteForeignKeys(store, remote, existing = null) {
  const unresolved = [];
  const leave = (field, fbField, value, fbValue, label) => {
    if (existing && existing[field] != null && (!fbValue || existing[fbField] === fbValue)) {
      // This device already links the record correctly: keep its link.
      remote[field] = existing[field];
      if (existing[fbField]) remote[fbField] = existing[fbField];
      return;
    }
    remote[field] = null;
    unresolved.push({ field, fbField, value: value ?? null, fbValue: fbValue || null, label });
  };

  const itemField =
    store === "wishlist"
      ? "stockedItemId"
      : ["sales", "shoe_sizes", "stock_moves"].includes(store)
        ? "itemId"
        : null;
  const itemFbField = store === "wishlist" ? "stockedItemFbId" : "itemFbId";
  if (itemField && (remote[itemField] != null || remote[itemFbField])) {
    let item = await _resolveRemoteLocalRecord(
      "items",
      remote[itemFbField],
      remote._syncClient,
      remote[itemField],
    );
    if (!item && !remote[itemFbField] && store !== "stock_moves") {
      item = await _findLegacyRemoteItem(
        remote,
        store === "shoe_sizes" ? remote.size : remote.itemSize || remote.size,
      );
    }
    if (item) {
      remote[itemField] = item.id;
      remote[itemFbField] = item.fbId || remote[itemFbField];
    } else {
      leave(itemField, itemFbField, remote[itemField], remote[itemFbField], "item");
    }
  }

  if (store === "stock_moves" && (remote.sizeId != null || remote.sizeFbId)) {
    const size = await _resolveRemoteLocalRecord(
      "shoe_sizes",
      remote.sizeFbId,
      remote._syncClient,
      remote.sizeId,
    );
    if (size) {
      remote.sizeId = size.id;
      remote.sizeFbId = size.fbId;
    } else {
      leave("sizeId", "sizeFbId", remote.sizeId, remote.sizeFbId, "shoe size");
    }
  }

  if (store === "purchase_budgets" && Array.isArray(remote.purchaseHistory)) {
    for (const purchase of remote.purchaseHistory) {
      if (!purchase || (purchase.itemId == null && !purchase.itemFbId)) continue;
      let item = await _resolveRemoteLocalRecord(
        "items",
        purchase.itemFbId,
        remote._syncClient,
        purchase.itemId,
      );
      if (!item && !purchase.itemFbId) item = await _findLegacyRemoteItem(purchase);
      if (item) {
        purchase.itemId = item.id;
        purchase.itemFbId = item.fbId;
      } else if (purchase.itemId != null) {
        // Keep the original value for upload; it isn't a local ID here.
        purchase._unresolvedItemId = purchase.itemId;
        purchase.itemId = null;
      }
    }
  }
  return unresolved;
}

/** Put back the original reference values before a record is uploaded. */
function _restoreUnresolvedRefs(payload) {
  if (!payload) return payload;
  const refs = Array.isArray(payload._unresolvedRefs) ? payload._unresolvedRefs : [];
  for (const ref of refs) {
    if (payload[ref.field] == null && ref.value != null) payload[ref.field] = ref.value;
    if (!payload[ref.fbField] && ref.fbValue) payload[ref.fbField] = ref.fbValue;
  }
  delete payload._unresolvedRefs;
  if (Array.isArray(payload.purchaseHistory)) {
    payload.purchaseHistory = payload.purchaseHistory.map((purchase) => {
      if (!purchase || purchase._unresolvedItemId === undefined) return purchase;
      const copy = { ...purchase };
      if (copy.itemId == null) copy.itemId = copy._unresolvedItemId;
      delete copy._unresolvedItemId;
      return copy;
    });
  }
  return payload;
}

async function _applyRemoteRecord(store, data, fbId) {
  const remote = { ...data, fbId };
  const sourceId = remote.id;
  delete remote.id;
  // Server cursor timestamps are cloud-only bookkeeping.
  delete remote[SYNC_SERVER_FIELD];
  if (remote._hlc) {
    if (typeof _observeHlc !== "function") {
      throw new Error("Remote sync clock observer is unavailable");
    }
    _observeHlc(remote._hlc);
  }
  _syncClock = Math.max(_syncClock, Number(remote._syncVersion) || 0);

  // Deletions first: a tombstone needs no reference translation.
  if (remote._syncDeleted) {
    const existing = await _findLocalForRemote(store, remote, fbId);
    if (!existing) return false;
    if (_compareSyncVersion(remote, existing) < 0) return false;
    if (await _hasNewerPendingSync(store, String(fbId), remote)) return false;
    await _localDelete(store, existing.id);
    return true;
  }

  // Look the record up by its cloud ID before translating references, so a
  // record this device already has is never blocked by a reference problem.
  let existing = await _findLocalByFbId(store, fbId);
  if (existing && store === "sales" && !_sameSaleTimestamp(existing, remote)) existing = undefined;
  if (existing) existing = (await dbGet(store, existing.id)) || existing;
  if (existing && _compareSyncVersion(remote, existing) < 0) return false;

  const unresolved = await _normalizeRemoteForeignKeys(store, remote, existing);
  if (unresolved.length) remote._unresolvedRefs = unresolved;
  if (!remote.dedupKey) remote.dedupKey = _syncNaturalKey(store, remote);

  if (!existing) {
    existing = await _findLocalForRemote(store, remote, fbId);
    if (existing) existing = (await dbGet(store, existing.id)) || existing;
  }
  if (existing && (store === "items" || store === "shoe_sizes")) {
    await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, existing);
  }
  if (existing && _syncValue(existing) === _syncValue(remote)) {
    await _acknowledgeMatchingQueue(store, fbId, remote);
    return false;
  }
  if (existing && _compareSyncVersion(remote, existing) < 0) return false;
  if (
    existing &&
    _compareSyncVersion(remote, existing) === 0 &&
    (await _hasNewerPendingSync(store, String(fbId), remote))
  )
    return false;
  if (existing) {
    remote.id = existing.id;
    await _localPut(store, remote);
    if (store === "items" || store === "shoe_sizes") {
      await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, remote);
    }
    return true;
  }
  try {
    const localId = await _localAdd(store, remote);
    if (store === "items" || store === "shoe_sizes") {
      await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, {
        ...remote,
        id: localId,
      });
    }
    return true;
  } catch (e) {
    // Unique indexes can race with another snapshot. Re-read and update the match.
    _indexDrop(store);
    const again = await _findLocalForRemote(store, remote, fbId);
    if (again && _compareSyncVersion(remote, again) >= 0) {
      remote.id = again.id;
      await _localPut(store, remote);
      if (store === "items" || store === "shoe_sizes") {
        await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, remote);
      }
      return true;
    }
    return false;
  }
}

/**
 * Records whose parent item/size hadn't arrived yet are linked once it does.
 * Runs only after items or shoe sizes changed, and only over records still
 * marked as unresolved.
 */
async function _retryUnresolvedReferences() {
  let fixed = 0;
  for (const store of SYNC_REF_STORES) {
    if (!db.objectStoreNames.contains(store)) continue;
    const index = await _indexFor(store);
    const rows = index
      ? index.find("unresolved", (r) => (r._unresolvedRefs && r._unresolvedRefs.length ? "y" : ""), "y")
      : (await dbAll(store)).filter((r) => r._unresolvedRefs && r._unresolvedRefs.length);
    for (const row of rows.slice()) {
      const candidate = (await dbGet(store, row.id)) || row;
      const probe = { ...candidate };
      for (const ref of probe._unresolvedRefs || []) {
        if (probe[ref.field] == null) probe[ref.field] = ref.value;
        if (!probe[ref.fbField] && ref.fbValue) probe[ref.fbField] = ref.fbValue;
      }
      delete probe._unresolvedRefs;
      const stillUnresolved = await _normalizeRemoteForeignKeys(store, probe, null);
      if (stillUnresolved.length === (candidate._unresolvedRefs || []).length) continue;
      if (stillUnresolved.length) probe._unresolvedRefs = stillUnresolved;
      probe.id = candidate.id;
      await _localPut(store, probe);
      fixed++;
    }
  }
  if (fixed) console.log("[SYNC] linked " + fixed + " record(s) to items that arrived later");
  return fixed;
}

/** Records on this device whose item/size link couldn't be resolved. */
async function _readUnresolvedReferences() {
  const out = [];
  for (const store of SYNC_REF_STORES) {
    if (!db || !db.objectStoreNames.contains(store)) continue;
    for (const row of await dbAll(store)) {
      if (row._unresolvedRefs && row._unresolvedRefs.length)
        out.push({ store, id: row.id, fbId: row.fbId, refs: row._unresolvedRefs });
    }
  }
  return out;
}
window._readUnresolvedReferences = _readUnresolvedReferences;

/**
 * One-time repair for records created on this device before stable
 * references existed: add `itemFbId` / `sizeFbId` / `stockedItemFbId` from
 * this device's own local IDs and upload them, so other devices can link them.
 * Only records this device created are touched (local IDs mean nothing
 * elsewhere), and the local item must agree on code/name when the record has them.
 */
async function _backfillStableForeignIds() {
  if (getFirebaseEnv() === "development") return 0;
  const flagKey = "migration:stable-refs:v1:" + getFirebaseEnv();
  if (await _syncMetaGet(flagKey)) return 0;
  const me = String(_syncClient());
  const norm = (v) => String(v || "").trim().toLowerCase();
  let fixed = 0;
  await _withSyncLock(async () => {
    const items = new Map((await dbAll("items")).map((i) => [String(i.id), i]));
    const sizes = db.objectStoreNames.contains("shoe_sizes")
      ? new Map((await dbAll("shoe_sizes")).map((z) => [String(z.id), z]))
      : new Map();
    const plan = [
      ["sales", "itemId", "itemFbId"],
      ["shoe_sizes", "itemId", "itemFbId"],
      ["stock_moves", "itemId", "itemFbId"],
      ["wishlist", "stockedItemId", "stockedItemFbId"],
    ];
    for (const [store, field, fbField] of plan) {
      if (!db.objectStoreNames.contains(store)) continue;
      for (const record of await dbAll(store)) {
        if (record._syncDeleted) continue;
        if (record._syncClient && String(record._syncClient) !== me) continue;
        let changed = false;
        if (record[field] != null && !record[fbField]) {
          const item = items.get(String(record[field]));
          const codeOk =
            !record.itemCode || !item || norm(record.itemCode) === norm(item.code);
          const nameOk =
            !record.itemName || !item || !item.name || norm(record.itemName) === norm(item.name);
          if (item && item.fbId && codeOk && nameOk) {
            record[fbField] = item.fbId;
            changed = true;
          }
        }
        if (store === "stock_moves" && record.sizeId != null && !record.sizeFbId) {
          const size = sizes.get(String(record.sizeId));
          if (size && size.fbId) {
            record.sizeFbId = size.fbId;
            changed = true;
          }
        }
        if (!changed) continue;
        _syncWriteContext++;
        try {
          await dbPut(store, record);
        } finally {
          _syncWriteContext--;
        }
        await _queueSyncUnlocked(store, { ...record, _syncMutationId: _syncUuid() });
        fixed++;
      }
    }
    await _syncMetaPut({ key: flagKey, at: Date.now(), fixed });
  });
  if (fixed) {
    console.log("[SYNC] added stable item references to " + fixed + " record(s)");
    scheduleSync(50);
  }
  return fixed;
}
window._backfillStableForeignIds = _backfillStableForeignIds;

function _realtimeLeaseKey(env) {
  return "realtime-listener-lease:" + env;
}

async function _acquireRealtimeLease(env) {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return true;
  if (!_syncLeaseOwner) _syncLeaseOwner = _syncUuid();
  const now = Date.now();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const store = tx.objectStore("sync_meta");
    const request = store.get(_realtimeLeaseKey(env));
    let acquired = false;
    request.onsuccess = () => {
      const lease = request.result;
      if (!lease || lease.until <= now || lease.owner === _syncLeaseOwner) {
        store.put({
          key: _realtimeLeaseKey(env),
          owner: _syncLeaseOwner,
          until: now + SYNC_REALTIME_LEASE_MS,
        });
        acquired = true;
      }
    };
    tx.oncomplete = () => resolve(acquired);
    tx.onerror = () => reject(tx.error || new Error("Realtime sync lease failed"));
    tx.onabort = () => reject(tx.error || new Error("Realtime sync lease aborted"));
  });
}

async function _releaseRealtimeLease(env) {
  if (!db || !db.objectStoreNames.contains("sync_meta") || !_syncLeaseOwner) return;
  await new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const store = tx.objectStore("sync_meta");
    const request = store.get(_realtimeLeaseKey(env));
    request.onsuccess = () => {
      if (request.result && request.result.owner === _syncLeaseOwner) {
        store.delete(_realtimeLeaseKey(env));
      }
    };
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("Realtime sync lease release failed"));
    tx.onabort = () => reject(tx.error || new Error("Realtime sync lease release aborted"));
  });
}

async function _stopRealtimeLeaderServices(releaseLease = true) {
  const env = _syncRealtimeLeaderEnv;
  _syncRealtimeLeader = false;
  _syncRealtimeLeaderQuotaPaused = false;
  window._syncRealtimeLeader = false;
  clearInterval(_syncRealtimeLeaderRenewTimer);
  _syncRealtimeLeaderRenewTimer = null;
  clearTimeout(_syncRealtimeLeaderResumeTimer);
  _syncRealtimeLeaderResumeTimer = null;
  if (typeof _syncRealtimeLeaderStop === "function") {
    await _syncRealtimeLeaderStop();
  }
  if (releaseLease && env) await _releaseRealtimeLease(env);
}

async function _pauseRealtimeLeaderForQuota(retryAt) {
  if (!_syncRealtimeLeader || typeof _syncRealtimeLeaderStop !== "function") return;
  clearTimeout(_syncRealtimeLeaderResumeTimer);
  _syncRealtimeLeaderResumeTimer = null;
  if (!_syncRealtimeLeaderQuotaPaused) {
    _syncRealtimeLeaderQuotaPaused = true;
    await _syncRealtimeLeaderStop();
  }
  clearTimeout(_syncRealtimeLeaderResumeTimer);
  const resume = async () => {
    const activeRetryAt = _activeQuotaRetryAt();
    if (activeRetryAt > Date.now()) {
      _syncRealtimeLeaderResumeTimer = setTimeout(
        resume,
        activeRetryAt - Date.now(),
      );
      return;
    }
    if (!_syncRealtimeLeader || typeof _syncRealtimeLeaderStart !== "function") return;
    _syncRealtimeLeaderQuotaPaused = false;
    try {
      await _syncRealtimeLeaderStart();
    } catch (error) {
      console.error("[SYNC] Could not resume realtime sync after quota backoff:", error);
      _syncRealtimeLeaderResumeTimer = setTimeout(
        resume,
        SYNC_REALTIME_LEADER_RETRY_MS,
      );
    }
  };
  _syncRealtimeLeaderResumeTimer = setTimeout(
    resume,
    Math.max(0, retryAt - Date.now()),
  );
}

async function _attemptRealtimeLeadership() {
  if (
    _syncRealtimeLeader ||
    _syncRealtimeLeaderAttempt ||
    !_syncRealtimeLeaderEnv ||
    !fbReady ||
    !fbDb
  )
    return false;
  _syncRealtimeLeaderAttempt = true;
  try {
    const env = _syncRealtimeLeaderEnv;
    if (!(await _acquireRealtimeLease(env))) return false;
    _syncRealtimeLeader = true;
    _syncRealtimeLeaderStartFailed = false;
    window._syncRealtimeLeader = true;
    _syncRealtimeLeaderRenewTimer = setInterval(async () => {
      try {
        if (!(await _acquireRealtimeLease(env))) {
          await _stopRealtimeLeaderServices(false);
        }
      } catch (error) {
        console.error("[SYNC] Realtime leader lease renewal failed:", error);
        try {
          await _stopRealtimeLeaderServices(false);
        } catch (stopError) {
          console.error("[SYNC] Could not stop after losing realtime leadership:", stopError);
        }
      }
    }, SYNC_REALTIME_LEASE_RENEW_MS);
    await _syncRealtimeLeaderStart();
    return true;
  } catch (error) {
    _syncRealtimeLeaderStartFailed = true;
    console.error("[SYNC] Could not start realtime sync leadership:", error);
    try {
      await _stopRealtimeLeaderServices(true);
    } catch (stopError) {
      console.error("[SYNC] Could not clean up failed realtime leadership:", stopError);
    }
    setFbStatus("error");
    return false;
  } finally {
    _syncRealtimeLeaderAttempt = false;
  }
}

async function _cancelRealtimeLeaderElection() {
  clearInterval(_syncRealtimeLeaderElectionTimer);
  _syncRealtimeLeaderElectionTimer = null;
  await _stopRealtimeLeaderServices(true);
  _syncRealtimeLeaderEnv = "";
  _syncRealtimeLeaderStart = null;
  _syncRealtimeLeaderStop = null;
}

async function _startRealtimeLeaderElection(env, start, stop) {
  await _cancelRealtimeLeaderElection();
  _syncRealtimeLeaderStartFailed = false;
  _syncRealtimeLeaderEnv = env;
  _syncRealtimeLeaderStart = start;
  _syncRealtimeLeaderStop = stop;
  _syncRealtimeLeaderElectionTimer = setInterval(
    () => _attemptRealtimeLeadership(),
    SYNC_REALTIME_LEADER_RETRY_MS,
  );
  return _attemptRealtimeLeadership();
}

async function _acquireSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return true;
  if (!_syncLeaseOwner) _syncLeaseOwner = _syncUuid();
  const now = Date.now(),
    until = now + 120000;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    let acquired = false;
    req.onsuccess = () => {
      const lease = req.result;
      if (!lease || lease.until <= now || lease.owner === _syncLeaseOwner) {
        os.put({ key: "lease", owner: _syncLeaseOwner, until });
        acquired = true;
      }
    };
    tx.oncomplete = () => resolve(acquired);
    tx.onerror = () => reject(tx.error);
  });
}

async function _releaseSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return;
  await new Promise((resolve) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    req.onsuccess = () => {
      if (req.result && req.result.owner === _syncLeaseOwner)
        os.delete("lease");
    };
    tx.oncomplete = resolve;
    tx.onerror = tx.onabort = resolve;
  });
}

async function _withSyncLease(operation) {
  if (!(await _acquireSyncLease())) {
    throw new Error("Another sync operation owns the service-worker lease");
  }
  let leaseError = null;
  let renewalInProgress = false;
  let renewalPromise = null;
  const renewalTimer = setInterval(() => {
    if (renewalInProgress || leaseError) return;
    renewalInProgress = true;
    renewalPromise = _acquireSyncLease()
      .then((acquired) => {
        if (!acquired)
          leaseError = new Error("The service-worker sync lease was lost");
      })
      .catch((error) => {
        leaseError =
          error instanceof Error ? error : new Error(String(error));
      })
      .finally(() => {
        renewalInProgress = false;
      });
  }, 30000);
  const assertLease = () => {
    if (leaseError) throw leaseError;
  };
  try {
    const result = await operation(assertLease);
    assertLease();
    return result;
  } finally {
    clearInterval(renewalTimer);
    if (renewalPromise) await renewalPromise;
    await _releaseSyncLease();
  }
}

async function processSyncQueue(silent = false, onProgress = null) {
  if (!fbReady || !fbDb || !navigator.onLine) {
    const queued =
      typeof db !== "undefined" &&
      db &&
      db.objectStoreNames.contains("sync_queue")
        ? await dbAll("sync_queue")
        : [];
    if (queued.length) {
      await _logBlockedSync(
        "push",
        navigator.onLine
          ? "Firebase is not connected"
          : "Device is offline; changes remain queued",
        queued,
      );
    }
    return { processed: 0, failed: 0 };
  }
  const quotaRetryAt = await _refreshQuotaRetryAt();
  if (quotaRetryAt > Date.now()) {
    return {
      processed: 0,
      failed: 0,
      deferred: true,
      retryAt: quotaRetryAt,
    };
  }
  return _withSyncLock(async () => {
    if (_syncProcessing) return { processed: 0, failed: 0 };
    if (!(await _acquireSyncLease())) {
      const queued = await dbAll("sync_queue");
      if (queued.length) {
        await _logBlockedSync(
          "push",
          "Another device tab is processing the sync queue",
          queued,
        );
      }
      return { processed: 0, failed: 0, busy: true };
    }
    _syncProcessing = true;
    let queue = [];
    let failed = 0;
    let archived = 0;
    let processed = 0;
    let syncLogId = null;
    let collectionCounts = {};
    try {
      setFbStatus("syncing");
      const { runTransaction } = await waitForFbImports();
      const allQueue = await dbAll("sync_queue");
      // A tab can be closed after marking an entry processing but before the
      // Firestore write completes. Recover those abandoned entries on retry.
      const staleBefore = Date.now() - 30 * 1000;
      for (const entry of allQueue) {
        if (
          entry.status === "processing" &&
          (entry.processingAt || entry.createdAt || 0) < staleBefore
        ) {
          entry.status = "pending";
          await dbPut("sync_queue", entry);
        }
      }
      queue = (await dbAll("sync_queue"))
        .filter(
          (q) =>
            q.status !== "done" &&
            (!q.nextAttemptAt || q.nextAttemptAt <= Date.now()),
        )
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      // One logical mutation per collection/document: the newest operation
      // supersedes older upserts/deletes for the same Firestore document.
      const logicalNewest = new Map();
      for (const entry of queue) {
        const key =
          String(entry.collection || "") +
          ":" +
          String(entry.recordKey || "");
        const previous = logicalNewest.get(key);
        if (!previous) {
          logicalNewest.set(key, entry);
          continue;
        }
        const previousVersion =
          previous.payload?._hlc ||
          previous.payload?._syncVersion ||
          previous.createdAt ||
          0;
        const nextVersion =
          entry.payload?._hlc ||
          entry.payload?._syncVersion ||
          entry.createdAt ||
          0;
        let newer =
          typeof previousVersion === "object" || typeof nextVersion === "object"
            ? _hlcCompare(nextVersion, previousVersion) >= 0
            : Number(nextVersion) >= Number(previousVersion);
        if (newer) logicalNewest.set(key, entry);
      }
      const logicalIds = new Set(
        Array.from(logicalNewest.values()).map((entry) => entry.id),
      );
      for (const entry of queue) {
        if (!logicalIds.has(entry.id)) await dbDelete("sync_queue", entry.id);
      }
      queue = queue.filter((entry) => logicalIds.has(entry.id));
      // If a record was edited several times while offline, only its newest
      // mutation needs to reach Firestore. Older pending mutations are
      // superseded and would only waste writes.
      const newestByRecord = new Map();
      for (const entry of queue) {
        const key =
          entry.collection +
          ":" +
          entry.recordKey +
          ":" +
          (entry.operation || "upsert");
        const previous = newestByRecord.get(key);
        const prevVersion = _syncHlcOf(previous?.payload || {});
        const nextVersion = _syncHlcOf(entry.payload || {});
        if (!previous || _hlcCompare(nextVersion, prevVersion) >= 0) {
          newestByRecord.set(key, entry);
        }
      }
      const latestQueueIds = new Set(
        Array.from(newestByRecord.values()).map((entry) => entry.id),
      );
      for (const entry of queue) {
        if (!latestQueueIds.has(entry.id) && entry.status !== "processing") {
          await dbDelete("sync_queue", entry.id);
        }
      }
      queue = queue.filter((entry) => latestQueueIds.has(entry.id));
      collectionCounts = {};
      for (const entry of queue) {
        const collection = entry.collection || "unknown";
        collectionCounts[collection] = (collectionCounts[collection] || 0) + 1;
      }
      if (queue.length) {
        syncLogId = await _startSyncLog("push", {
          collections: Object.keys(collectionCounts),
          collectionCounts: { ...collectionCounts },
          recordsTotal: queue.length,
        });
      }
      const resumeKey = _syncResumeKey(getFirebaseEnv(), "push");
      const resume = await _syncMetaGet(resumeKey);
      const resumedDone = queue.length
        ? Math.max(0, Number(resume && resume.done) || 0)
        : 0;
      const progressTotal = Math.max(
        Number(resume && resume.total) || 0,
        resumedDone + queue.length,
      );
      if (queue.length) {
        await _syncMetaPut({
          key: resumeKey,
          done: resumedDone,
          total: progressTotal,
          updatedAt: Date.now(),
        });
      }
      _syncState = {
        ..._syncState,
        phase: "push",
        done: resumedDone,
        total: progressTotal,
        failed: 0,
        lastError: null,
      };
      _broadcastSyncStatus();
      if (queue.length)
        _setSyncProgress("push", resumedDone, progressTotal);
      let leaseLost = false;
      let stopAll = false;
      const scheduleRetry = (attempts, error = null) => {
        clearTimeout(_syncRetryTimer);
        const retryDelay = _syncRetryDelay(error, attempts);
        _syncRetryAt = Date.now() + retryDelay;
        _syncRetryTimer = setTimeout(() => {
          _syncRetryTimer = null;
          _syncRetryAt = 0;
          if (_activeQuotaRetryAt() > Date.now()) {
            updateSyncDot();
            return;
          }
          if (navigator.onLine && fbReady && fbDb) scheduleSync(0);
          else updateSyncDot();
        }, retryDelay);
      };
      // One failing record is retried later on its own schedule; the rest of
      // the queue keeps uploading. A network failure stops the run instead,
      // so offline time doesn't use up every record's attempts.
      const isRejection = (e) => {
        const code = String((e && e.code) || "");
        return /permission-denied|unauthenticated/.test(code);
      };
      // Failures are settled at the end of the run, so a record isn't blamed
      // for a problem that affects every upload (e.g. security rules that
      // reject a field): if nothing got through and every failure was a
      // rejection, nothing is archived and no attempts are used up.
      const deferredFailures = [];
      const failEntry = async (q, e) => {
        q.status = "pending";
        delete q.processingAt;
        if (_isNetworkError(e)) {
          failed++;
          q.lastError = e.message || String(e);
          const retryDelay = _syncRetryDelay(e, q.attempts, 2000, 120000);
          q.nextAttemptAt = Date.now() + retryDelay;
          if (_isQuotaError(e)) {
            await _recordQuotaCooldown(q.nextAttemptAt, e);
          }
          _lastSyncError = _isQuotaError(e)
            ? _quotaCooldownError(_activeQuotaRetryAt()).message
            : q.lastError;
          scheduleRetry(q.attempts, e);
          await dbPut("sync_queue", q).catch(() => {});
          stopAll = true;
          return;
        }
        deferredFailures.push([q, e]);
      };
      const settleFailure = async (q, e) => {
        failed++;
        q.lastError = e.message || String(e);
        q.nextAttemptAt =
          Date.now() +
          Math.min(120000, 2000 * Math.pow(2, Math.min((q.attempts || 1) - 1, 6)));
        _lastSyncError = q.lastError;
        scheduleRetry(q.attempts);
        if ((q.attempts || 0) >= _syncDeadLetterLimit) {
          q.status = "dead-letter";
          try {
            await _moveQueueEntryToDeadLetter(q, q.lastError);
            archived++;
          } catch (archiveError) {
            q.status = "pending";
            q.lastError +=
              " (dead-letter archive failed: " +
              (archiveError.message || String(archiveError)) +
              ")";
            await dbPut("sync_queue", q);
            throw archiveError;
          }
          await dbDelete("sync_queue", q.id).catch(() => {});
          _syncState = {
            ..._syncState,
            phase: "dead-letter",
            failed: Math.max(0, failed - archived),
            lastError: _lastSyncError,
          };
          _broadcastSyncStatus();
          setFbStatus("error");
          if (!silent) {
            toast(
              "Sync dead-letter: " +
                (q.collection || "record") +
                " failed after " +
                (q.attempts || 0) +
                " attempts",
              "err",
            );
          }
          return;
        }
        await dbPut("sync_queue", q).catch(() => {});
      };
      const settleFailures = async () => {
        if (!deferredFailures.length) return;
        const cloudWide =
          processed === 0 && deferredFailures.every(([, e]) => isRejection(e));
        if (cloudWide) {
          failed += deferredFailures.length;
          _lastSyncError =
            "The cloud rejected every upload (" +
            (deferredFailures[0][1].message || "permission denied") +
            "). Check the Firestore security rules; changes stay queued.";
          for (const [q] of deferredFailures) {
            q.attempts = Math.max(0, (q.attempts || 1) - 1); // not this record's fault
            q.lastError = _lastSyncError;
            q.nextAttemptAt = Date.now() + 60000;
            await dbPut("sync_queue", q).catch(() => {});
          }
          scheduleRetry(5);
          return;
        }
        for (const [q, e] of deferredFailures) await settleFailure(q, e);
      };
      const completeEntry = async (q, outcome) => {
        if (!outcome.uploaded) {
          const changed = await _applyRemoteRecord(
            q.collection,
            outcome.remoteRecord,
            q.recordKey,
          );
          if (changed) _broadcastRemoteSyncChange(q.collection);
        }
        await _completeSyncQueueEntry(q.id, {
          key: resumeKey,
          done: resumedDone + processed + 1,
          total: progressTotal,
          updatedAt: Date.now(),
        });
        q.status = "done"; // removed from the queue; must not be reset below
        processed++;
        await _updateSyncLog(syncLogId, {
          collectionCounts: { ...collectionCounts },
          recordsProcessed: processed,
          recordsFailed: failed,
        });
        if (onProgress) onProgress(processed, queue.length);
        else _setSyncProgress("push", resumedDone + processed, progressTotal);
      };

      for (let start = 0; start < queue.length && !stopAll; start += SYNC_PUSH_CHUNK) {
        if (!(await _acquireSyncLease())) {
          leaseLost = true;
          break;
        }
        const chunk = queue.slice(start, start + SYNC_PUSH_CHUNK);
        const writes = [];
        for (const q of chunk) {
          q.status = "processing";
          q.processingAt = Date.now();
          q.attempts = (q.attempts || 0) + 1;
          try {
            const payload = await _uploadPayloadFor(q);
            await dbPut("sync_queue", q);
            writes.push({ q, ref: fbDoc(q.collection, q.recordKey), payload });
          } catch (e) {
            await failEntry(q, e);
          }
        }
        if (!writes.length) continue;
        let outcomes = null;
        try {
          outcomes = await _writeSyncDocumentsIfNewer(writes, runTransaction);
        } catch (chunkError) {
          if (_isNetworkError(chunkError) || writes.length === 1) {
            for (const w of writes) await failEntry(w.q, chunkError);
            continue;
          }
          // Find the record that was rejected: retry this chunk one at a time.
          for (const w of writes) {
            if (stopAll) break;
            try {
              const [outcome] = await _writeSyncDocumentsIfNewer([w], runTransaction);
              await completeEntry(w.q, outcome);
            } catch (e) {
              await failEntry(w.q, e);
            }
          }
          continue;
        }
        for (let i = 0; i < writes.length; i++) {
          try {
            await completeEntry(writes[i].q, outcomes[i]);
          } catch (e) {
            await failEntry(writes[i].q, e);
          }
        }
      }
      await settleFailures();
      for (const q of queue) {
        if (q.status === "processing") {
          q.status = "pending";
          delete q.processingAt;
          await dbPut("sync_queue", q).catch(() => {});
        }
      }
      if (leaseLost) {
        await _finishSyncLog(syncLogId, "blocked", {
          collectionCounts: { ...collectionCounts },
          recordsProcessed: processed,
          recordsFailed: failed,
          error: "Sync lease was lost before the upload finished",
        });
        return { processed, failed: 0, busy: true };
      }
      _pushFailCount = Math.max(0, failed - archived);
      _syncState = {
        ..._syncState,
        failed: _pushFailCount,
        lastError: _lastSyncError,
      };
      if (!failed) {
        _lastSyncError = null;
        _syncState = {
          ..._syncState,
          failed: 0,
          lastError: null,
          lastSuccessAt: Date.now(),
        };
        _pushFailCount = 0;
        clearTimeout(_syncRetryTimer);
        _syncRetryTimer = null;
        _syncRetryAt = 0;
        setFbStatus("on");
        const remainingQueue = await dbAll("sync_queue");
        const outstanding = remainingQueue.some(
          (entry) =>
            entry.status !== "done" && entry.status !== "dead-letter",
        );
        if (!outstanding) {
          if (queue.length && processed === queue.length) {
            await _clearSyncResume(resumeKey);
            _setSyncProgress("push", progressTotal, progressTotal);
          } else if (!queue.length) {
            await _clearSyncResume(resumeKey);
          }
        }
      } else {
        setFbStatus("error");
      }
      if (!silent && !failed)
        toast(
          processed
            ? `Synced ${processed} change(s) ✓`
            : "Already synchronized ✓",
          "ok",
        );
      await _finishSyncLog(
        syncLogId,
        failed ? (processed ? "partial" : "failed") : "passed",
        {
          collectionCounts: { ...collectionCounts },
          recordsTotal: queue.length,
          recordsProcessed: processed,
          recordsFailed: failed,
          error: failed ? _lastSyncError : null,
        },
      );
      return { processed, failed };
    } catch (e) {
      await _finishSyncLog(syncLogId, "failed", {
        collectionCounts: { ...collectionCounts },
        recordsTotal: queue.length,
        recordsProcessed: processed,
        recordsFailed: Math.max(1, failed),
        error: e.message || String(e),
      });
      _lastSyncError = e.message || String(e);
      _pushFailCount = Math.max(1, _pushFailCount);
      _syncState = {
        ..._syncState,
        phase: "error",
        failed: _pushFailCount,
        lastError: _lastSyncError,
      };
      _broadcastSyncStatus();
      setFbStatus("error");
      console.error("[SYNC] queue processing failed:", e);
      throw e;
    } finally {
      _syncProcessing = false;
      await _releaseSyncLease();
      updateSyncDot();
      if (!failed && queue.length) _scheduleClearSyncProgress();
    }
  });
}

async function forcePushToFirebase(silent = false) {
  if (!fbReady || !fbDb) {
    if (!silent) toast("Warning: Connect Firebase first", "err");
    return;
  }
  if (!silent) setFbStatus("syncing");
  // Local writes are queued at the point of change. Do not scan and requeue
  // every local record here, otherwise each manual push creates a full upload.
  const result = await processSyncQueue(true);
  if (result.deferred) {
    throw _quotaCooldownError(result.retryAt);
  }
  if (result.busy) {
    throw new Error(
      "Another sync process is active; pending changes were not confirmed as uploaded",
    );
  }
  if (result.failed > 0) {
    _lastSyncError = _lastSyncError || `${result.failed} upload(s) failed`;
    throw new Error(
      `${result.failed} change(s) failed to upload; queued changes were kept for retry`,
    );
  }
  if (!silent) {
    toast("All local changes pushed ✓", "ok");
  }
}

const SYNC_PULL_ORDER = [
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
  "duplicate_reviews",
  "duplicate_review_events",
];
let _legacyPullStateCleared = false;

/**
 * Pull changes from the cloud, collection by collection in reference order.
 * Only records changed since each collection's cursor are read; a collection
 * with no cursor yet (first sync, or after `options.full`) is read once in full.
 * The cursor is saved after every page, so an interrupted pull resumes where
 * it stopped instead of starting again.
 */
async function pullFromFirebase(silent = false, options = {}) {
  if (!fbReady || !fbDb) {
    const logId = await _startSyncLog("pull", { collections: SYNC_PULL_ORDER });
    await _finishSyncLog(logId, "blocked", {
      error: "Firebase is not connected",
    });
    if (!silent) toast("Warning: Not connected to Firebase", "err");
    return;
  }
  const quotaRetryAt = await _refreshQuotaRetryAt();
  if (quotaRetryAt > Date.now()) {
    const error = _quotaCooldownError(quotaRetryAt);
    if (!silent) toast(error.message, "err");
    throw error;
  }
  const runPull = () =>
    _withPullIndex(async () => {
      const logId = await _startSyncLog("pull", { collections: SYNC_PULL_ORDER });
      if (!silent) setFbStatus("syncing");
      _setSyncProgress("pull", 0, 0);
      const env = getFirebaseEnv();
      const useServer = _hasServerCursor();
      let changed = 0;
      let done = 0;
      const sizes = {};
      try {
        if (!_legacyPullStateCleared) {
          // Per-record checkpoints from the old pull: thousands of rows, never needed again.
          await _clearSyncResume(_syncResumeKey(env, "pull"), true);
          _legacyPullStateCleared = true;
        }
        if (options.full) await _clearCursors(env);
        const { getDocs } = window._fbImports;
        const changedStores = new Set();

        for (const store of SYNC_PULL_ORDER) {
          if (!db.objectStoreNames.contains(store)) continue;
          if (options.assertLease) options.assertLease();
          const serverCursor = await _getCursor(env, store, "server");
          const clientCursor = await _getCursor(env, store, "client");
          const passes = [];
          if (serverCursor === null && clientCursor === null) {
            passes.push({ kind: "full" });
          } else {
            if (useServer) passes.push({ kind: "server", since: serverCursor });
            if (!useServer || SYNC_CLIENT_SAFETY_NET) {
              const clientMs = clientCursor ? Date.parse(clientCursor) : 0;
              passes.push({
                kind: "client",
                since: new Date(Math.max(0, clientMs - SYNC_CLIENT_OVERLAP_MS)).toISOString(),
              });
            }
          }
          sizes[store] = 0;
          const seen = new Set();
          let maxServer = null;
          // Before a full read, note the newest server time already in the
          // collection. Anything written during the read is newer and is
          // fetched by the next incremental pull. (Using the newest time seen
          // *during* the read could skip a write that landed on a page
          // already read.)
          let fullReadStart = null;
          if (passes[0].kind === "full" && useServer) {
            const { query, orderBy, limit } = window._fbImports;
            const latest = await getDocs(
              query(fbCol(store), orderBy(SYNC_SERVER_FIELD, "desc"), limit(1)),
            );
            fullReadStart = latest.docs.length
              ? _tsKey(latest.docs[0].data()[SYNC_SERVER_FIELD])
              : null;
          }
          let maxClient = clientCursor;

          for (const pass of passes) {
            let after = null;
            for (;;) {
              if (options.assertLease) options.assertLease();
              const snapshot = await getDocs(_changesQuery(store, pass.kind, pass.since, after));
              const stockMovesToRecompute = [];
              for (const d of snapshot.docs) {
                const raw = d.data();
                const serverKey = _tsKey(raw[SYNC_SERVER_FIELD]);
                if (serverKey && (!maxServer || serverKey > maxServer)) maxServer = serverKey;
                // A device with a fast clock must not push the client cursor into the future.
                const clientStamp =
                  raw._syncUpdatedAt && raw._syncUpdatedAt <= new Date().toISOString()
                    ? raw._syncUpdatedAt
                    : null;
                if (clientStamp && (!maxClient || clientStamp > maxClient)) maxClient = clientStamp;
                if (seen.has(d.id)) continue; // already applied in an earlier pass
                seen.add(d.id);
                sizes[store]++;
                const data = { ...raw, fbId: d.id };
                const deletedHere =
                  (store === "sales" && _isDeletedSaleRemote(d.id, data)) ||
                  (store === "finances" && _isDeletedFinanceRemote(d.id, data));
                if (deletedHere) {
                  const local = await _findLocalForRemote(store, data, d.id);
                  if (local) {
                    await _localDelete(store, local.id);
                    changed++;
                    changedStores.add(store);
                  }
                } else if (await _applyRemoteRecord(store, data, d.id)) {
                  changed++;
                  changedStores.add(store);
                  const reference = _remoteStockQtyReference(store, data, d.id);
                  if (reference) stockMovesToRecompute.push(reference);
                }
                done++;
              }
              if (stockMovesToRecompute.length) {
                await _recomputeRemoteStockMoveQty(stockMovesToRecompute);
              }
              // Save progress after each page of an incremental pass.
              if (pass.kind === "server" && maxServer) await _setCursor(env, store, "server", maxServer);
              if (pass.kind === "client" && maxClient) await _setCursor(env, store, "client", maxClient);
              _setSyncProgress("pull", done, done);
              await _updateSyncLog(logId, {
                collection: store,
                collections: Object.keys(sizes),
                collectionCounts: { ...sizes },
                recordsTotal: done,
                recordsProcessed: changed,
              });
              if (snapshot.size < SYNC_PULL_PAGE) break;
              after = snapshot.docs[snapshot.docs.length - 1];
            }
          }
          if (passes[0].kind === "full") {
            // Everything currently in the collection has been read. From now
            // on only records written after this point are fetched.
            await _setCursor(env, store, "server", fullReadStart || _tsKey({ seconds: 0, nanoseconds: 0 }));
            // Do not seed the overlapping legacy cursor from the newest
            // timestamp in the baseline: a collection whose records share
            // that timestamp would be read in full again on the next pull.
            await _setCursor(env, store, "client", new Date().toISOString());
          }
        }

        if (changedStores.has("items") || changedStores.has("shoe_sizes")) {
          await _retryUnresolvedReferences();
        }
        if (changedStores.has("items")) _indexDrop("items");
        if (changed) {
          await refreshUI({ sync: false });
          _broadcastRemoteSyncChange("pull");
        }
        setFbStatus("on");
        updateSyncDot();
        _setSyncProgress("pull", done, done);
        _scheduleClearSyncProgress();
        if (!silent) toast(`Pulled ${changed} cloud change(s) ✓`, "ok");
        await _finishSyncLog(logId, "passed", {
          collections: Object.keys(sizes),
          collectionCounts: { ...sizes },
          recordsTotal: done,
          recordsProcessed: changed,
        });
        return { changed, sizes };
      } catch (e) {
        let reportedError = e;
        if (_isQuotaError(e)) {
          await _recordQuotaCooldown(
            Date.now() + _syncRetryDelay(e, 1),
            e,
          );
          reportedError = _quotaCooldownError(_activeQuotaRetryAt());
        }
        await _finishSyncLog(logId, "failed", {
          collections: Object.keys(sizes),
          collectionCounts: { ...sizes },
          recordsTotal: done,
          recordsProcessed: changed,
          recordsFailed: 1,
          error: e.message || String(e),
        });
        _lastSyncError = reportedError.message || String(reportedError);
        _pushFailCount = Math.max(1, _pushFailCount);
        _syncState = {
          ..._syncState,
          phase: "error",
          failed: _pushFailCount,
          lastError: _lastSyncError,
        };
        _broadcastSyncStatus();
        setFbStatus("error");
        _clearSyncProgress(true);
        if (!silent) toast("Pull failed: " + _lastSyncError, "err");
        throw reportedError;
      }
    });
  return options.lockHeld ? runPull() : _withSyncLock(runPull);
}

function _encodeProductionBackupValue(value) {
  if (value instanceof Date)
    return {
      __malimaliBackupType: "date",
      value: value.toISOString(),
    };
  const Timestamp = window._fbImports && window._fbImports.Timestamp;
  if (Timestamp && value instanceof Timestamp)
    return {
      __malimaliBackupType: "timestamp",
      seconds: value.seconds,
      nanoseconds: value.nanoseconds,
    };
  if (typeof value === "number" && !Number.isFinite(value))
    return {
      __malimaliBackupType: "number",
      value: String(value),
    };
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  )
    return value;
  if (Array.isArray(value))
    return value.map(_encodeProductionBackupValue);
  if (value && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new Error("Backup contains an unsupported Firestore value.");
    const encoded = {};
    for (const [key, nested] of Object.entries(value)) {
      Object.defineProperty(encoded, key, {
        value: _encodeProductionBackupValue(nested),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return encoded;
  }
  throw new Error("Backup contains an unsupported Firestore value.");
}

function _decodeProductionBackupValue(value) {
  if (Array.isArray(value)) return value.map(_decodeProductionBackupValue);
  if (!value || typeof value !== "object") return value;
  const keys = Object.keys(value);
  if (
    value.__malimaliBackupType === "date" &&
    keys.length === 2 &&
    keys.includes("value") &&
    typeof value.value === "string"
  ) {
    const date = new Date(value.value);
    if (!Number.isFinite(date.getTime()))
      throw new Error("Backup contains an invalid date value.");
    return date;
  }
  if (
    value.__malimaliBackupType === "timestamp" &&
    keys.length === 3 &&
    Number.isSafeInteger(value.seconds) &&
    Number.isInteger(value.nanoseconds) &&
    value.nanoseconds >= 0 &&
    value.nanoseconds < 1000000000
  ) {
    const Timestamp = window._fbImports && window._fbImports.Timestamp;
    if (!Timestamp)
      throw new Error("Firebase Timestamp support is not available.");
    return new Timestamp(value.seconds, value.nanoseconds);
  }
  if (
    value.__malimaliBackupType === "number" &&
    keys.length === 2 &&
    ["NaN", "Infinity", "-Infinity"].includes(value.value)
  )
    return Number(value.value);

  const decoded = {};
  for (const [key, nested] of Object.entries(value)) {
    Object.defineProperty(decoded, key, {
      value: _decodeProductionBackupValue(nested),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return decoded;
}

function validateProductionJsonBackup(
  backup,
  stores = _SYNCABLE_STORES,
  projectId = "mandela-generals",
) {
  if (!backup || typeof backup !== "object" || Array.isArray(backup))
    throw new Error("The selected file is not a valid Malimali backup.");
  if (
    backup.format !== _PRODUCTION_JSON_BACKUP_FORMAT ||
    backup.formatVersion !== 1
  )
    throw new Error("Unsupported backup file format or version.");
  if (backup.environment !== "production" || backup.projectId !== projectId)
    throw new Error("This file is not a backup for this Production project.");
  if (
    typeof backup.createdAt !== "string" ||
    !Number.isFinite(Date.parse(backup.createdAt))
  )
    throw new Error("The backup file has an invalid creation date.");
  if (
    !backup.collections ||
    typeof backup.collections !== "object" ||
    Array.isArray(backup.collections)
  )
    throw new Error("The backup is missing its collection data.");

  const expectedStores = stores.slice().sort();
  const providedStores = Object.keys(backup.collections).sort();
  if (
    expectedStores.length !== providedStores.length ||
    expectedStores.some((store, index) => store !== providedStores[index])
  )
    throw new Error("The backup does not contain the expected collections.");

  const collections = {};
  for (const store of stores) {
    const records = backup.collections[store];
    if (!Array.isArray(records))
      throw new Error("Backup collection '" + store + "' is invalid.");
    const seenIds = new Set();
    collections[store] = records.map((record) => {
      if (
        !record ||
        typeof record !== "object" ||
        Array.isArray(record) ||
        typeof record.id !== "string" ||
        !record.id.trim() ||
        record.id.includes("/") ||
        !record.data ||
        typeof record.data !== "object" ||
        Array.isArray(record.data)
      )
        throw new Error("Backup collection '" + store + "' has an invalid record.");
      if (seenIds.has(record.id))
        throw new Error("Backup collection '" + store + "' has duplicate IDs.");
      seenIds.add(record.id);
      const data = _decodeProductionBackupValue(record.data);
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        (Object.getPrototypeOf(data) !== Object.prototype &&
          Object.getPrototypeOf(data) !== null)
      )
        throw new Error("Backup collection '" + store + "' has invalid document data.");
      return {
        id: record.id,
        data,
      };
    });
  }
  return { ...backup, collections };
}

function _requireProductionFirebase() {
  if (getFirebaseEnv() !== "production")
    throw new Error("JSON backup and restore are available only in Production.");
  if (!navigator.onLine || !fbReady || !fbDb || !window._fbImports)
    throw new Error("Connect to Production Firebase before continuing.");
}

async function downloadProductionJsonBackup() {
  try {
    _requireProductionFirebase();
    _overlay.show("Downloading Production JSON backup...");
    const backup = await _withSyncLock(async () => {
      if (!(await _acquireSyncLease()))
        throw new Error("Another tab is currently synchronizing.");
      try {
        const { getDocs } = await waitForFbImports();
        const collections = {};
        for (const store of _SYNCABLE_STORES) {
          const snapshot = await getDocs(fbCol(store));
          collections[store] = snapshot.docs
            .map((document) => ({
              id: document.id,
              data: _encodeProductionBackupValue(document.data()),
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
        }
        return {
          format: _PRODUCTION_JSON_BACKUP_FORMAT,
          formatVersion: 1,
          environment: "production",
          projectId: FIREBASE_ENVIRONMENTS.production.projectId,
          createdAt: new Date().toISOString(),
          collections,
        };
      } finally {
        await _releaseSyncLease();
      }
    });
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      "malimali-production-backup-" +
      backup.createdAt.replace(/[:.]/g, "-") +
      ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const total = _SYNCABLE_STORES.reduce(
      (count, store) => count + backup.collections[store].length,
      0,
    );
    toast("Production JSON backup downloaded (" + total + " records)", "ok");
  } catch (error) {
    console.error("[PRODUCTION JSON BACKUP]", error);
    toast("Backup failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
}
window.downloadProductionJsonBackup = downloadProductionJsonBackup;

async function _clearLocalSyncForRestore() {
  const stores = _SYNCABLE_STORES.filter((store) =>
    db.objectStoreNames.contains(store),
  ).concat(
    ["sync_queue"].filter((store) => db.objectStoreNames.contains(store)),
  );
  const transactionStores = stores.concat(
    ["sync_meta"].filter((store) =>
      db.objectStoreNames.contains(store),
    ),
  );
  await new Promise((resolve, reject) => {
    const tx = db.transaction(transactionStores, "readwrite");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Local restore was aborted."));
    stores.forEach((store) => tx.objectStore(store).clear());
    if (db.objectStoreNames.contains("sync_meta")) {
      const meta = tx.objectStore("sync_meta");
      const leaseRequest = meta.get("lease");
      leaseRequest.onsuccess = () => {
        const lease = leaseRequest.result;
        meta.clear();
        if (lease) meta.put(lease);
      };
    }
  });
  _syncClock = 0;
  _lastSyncError = null;
  _pushFailCount = 0;
  localStorage.removeItem(KEY_DELETED_SALE);
  localStorage.removeItem(KEY_DELETED_FIN);
}

/**
 * Destructive recovery: discard syncable local data and restore the latest
 * cloud snapshot. This intentionally bypasses the outbox so the restore
 * cannot upload deletes back to Firebase.
 */
async function syncRestoreFromCloud(silent = false) {
  if (!fbReady || !fbDb || !navigator.onLine)
    throw new Error("Firebase is not connected");
  await _withSyncLock(() =>
    _withSyncLease(async (assertLease) => {
      await _clearLocalSyncForRestore();
      assertLease();
      await pullFromFirebase(true, {
        full: true,
        lockHeld: true,
        assertLease,
      });
      assertLease();
      await refreshUI({ sync: false });
      await updateSyncDot();
    }),
  );
  if (!silent) toast("Local data restored from cloud ✓", "ok");
}
window.syncRestoreFromCloud = syncRestoreFromCloud;

async function restoreLocalFromCloud() {
  if (
    !confirm(
      "Replace local inventory with the latest cloud snapshot?\n\nUnsynced local changes will be discarded.",
    )
  )
    return;
  try {
    await syncRestoreFromCloud(false);
  } catch (e) {
    toast("Restore failed: " + e.message, "err");
  }
}
window.restoreLocalFromCloud = restoreLocalFromCloud;

async function restoreProductionJsonBackup(input) {
  if (!input || !input.files || !input.files[0]) return;
  let preflightComplete = false;
  let cloudRestoreStarted = false;
  let cloudReplaced = false;
  try {
    _requireProductionFirebase();
    const file = input.files[0];
    const parsed = JSON.parse(await file.text());
    const backup = validateProductionJsonBackup(
      parsed,
      _SYNCABLE_STORES,
      FIREBASE_ENVIRONMENTS.production.projectId,
    );
    const total = _SYNCABLE_STORES.reduce(
      (count, store) => count + backup.collections[store].length,
      0,
    );
    if (
      !confirm(
        "Replace ALL Production Firebase data with this backup?\n\n" +
          total +
          " records will be restored. Cloud records created after the backup " +
          "that are not in the file will be marked deleted on every device.",
      )
    )
      return;
    if (
      prompt(
        'Type "RESTORE PRODUCTION" to confirm replacing the live cloud data:',
      ) !== "RESTORE PRODUCTION"
    )
      return;

    _overlay.show("Restoring Production Firebase from JSON...");
    await _withSyncLock(async () => {
      if (!(await _acquireSyncLease()))
        throw new Error("Another tab is currently synchronizing.");
      try {
        const { getDocs, writeBatch } = await waitForFbImports();
        const existingByStore = {};
        for (const store of _SYNCABLE_STORES) {
          existingByStore[store] = await getDocs(fbCol(store));
        }
        preflightComplete = true;
        cloudRestoreStarted = true;

        for (const store of _SYNCABLE_STORES) {
          const records = backup.collections[store];
          const keepIds = new Set(records.map((record) => record.id));
          const rewriteClient = "restore-" + _syncUuid();
          let rewriteCounter = 0;
          const operations = [];
          for (const document of existingByStore[store].docs) {
            if (!keepIds.has(document.id) && !document.data()._syncDeleted)
              operations.push({
                type: "set",
                id: document.id,
                data: _tombstoneFor(document.id, rewriteClient, rewriteCounter++),
              });
          }
          for (const record of records)
            operations.push({
              type: "set",
              id: record.id,
              data: _authoritativeCopy(record.data, rewriteClient, rewriteCounter++),
            });

          let batch = writeBatch(fbDb);
          let pending = 0;
          for (const operation of operations) {
            if (operation.type === "delete")
              batch.delete(fbDoc(store, operation.id));
            else batch.set(fbDoc(store, operation.id), operation.data);
            pending++;
            if (pending === 400) {
              await batch.commit();
              batch = writeBatch(fbDb);
              pending = 0;
            }
          }
          if (pending) await batch.commit();
        }
        cloudReplaced = true;
      } finally {
        try {
          if (cloudRestoreStarted) await _clearLocalSyncForRestore();
        } finally {
          await _releaseSyncLease();
        }
      }
    });

    try {
      await pullFromFirebase(true, { full: true });
      await refreshUI({ sync: false });
      await updateSyncDot();
    } catch (refreshError) {
      console.error("[PRODUCTION JSON LOCAL REFRESH]", refreshError);
      toast(
        "Production Firebase was restored, but this device could not reload it: " +
          refreshError.message,
        "err",
      );
      return;
    }
    toast(
      "Production Firebase restored from JSON (" + total + " records)",
      "ok",
    );
  } catch (error) {
    console.error("[PRODUCTION JSON RESTORE]", error);
    if (preflightComplete && cloudRestoreStarted) {
      let refreshMessage = "";
      try {
        await pullFromFirebase(true, { full: true });
        await refreshUI({ sync: false });
      } catch (refreshError) {
        console.error("[PRODUCTION JSON RECOVERY]", refreshError);
        refreshMessage =
          " Local refresh also failed: " + refreshError.message + ".";
      }
      toast(
        (cloudReplaced
          ? "Firebase restore finished, but a subsequent step failed: "
          : "Restore stopped after cloud changes began; Production may be partially replaced: ") +
          error.message +
          refreshMessage,
        "err",
      );
    } else {
      toast("Restore failed: " + error.message, "err");
    }
  } finally {
    _overlay.hide();
    input.value = "";
  }
}
window.restoreProductionJsonBackup = restoreProductionJsonBackup;

function _consumeCloudClearRemoval(store, documentId) {
  const suppressed = window._cloudClearSuppressedDocs;
  return (
    !!suppressed &&
    typeof suppressed.delete === "function" &&
    suppressed.delete(String(store) + ":" + String(documentId))
  );
}

/** Recreate pending outbox entries from local records without changing data. */
async function syncRebuildOutbox(silent = false) {
  const stores = _SYNCABLE_STORES.filter((s) =>
    db.objectStoreNames.contains(s),
  );
  let queued = 0;
  for (const store of stores) {
    for (const record of await dbAll(store)) {
      if (!record.fbId || !record._syncVersion || !record._syncMutationId) {
        // Re-enter the normal atomic write path so the repaired identity and
        // version are durable in both the record and the outbox.
        await dbPut(store, record);
      } else {
        await _queueSync(store, record, "upsert");
      }
      queued++;
    }
  }
  if (!silent) toast("Queued " + queued + " local record(s) for recovery", "");
  updateSyncDot();
  return queued;
}
window.syncRebuildOutbox = syncRebuildOutbox;

function disconnectFirebase() {
  clearInterval(window._syncHeartbeat);
  clearInterval(window._syncPollTimer);
  window._syncHeartbeat = null;
  window._syncPollTimer = null;
  if (fbUnsub) {
    fbUnsub();
    fbUnsub = null;
  }
  if (typeof window._fbUnsubSales === "function") {
    window._fbUnsubSales();
    window._fbUnsubSales = null;
  }
  if (typeof window._fbUnsubFin === "function") {
    window._fbUnsubFin();
    window._fbUnsubFin = null;
  }
  if (typeof window._fbUnsubWish === "function") {
    window._fbUnsubWish();
    window._fbUnsubWish = null;
  }
  if (typeof window._fbUnsubSz === "function") {
    window._fbUnsubSz();
    window._fbUnsubSz = null;
  }
  if (typeof window._fbUnsubStockMoves === "function") {
    window._fbUnsubStockMoves();
    window._fbUnsubStockMoves = null;
  }
  if (typeof window._fbUnsubBd === "function") {
    window._fbUnsubBd();
    window._fbUnsubBd = null;
  }
  if (typeof window._fbUnsubCust === "function") {
    window._fbUnsubCust();
    window._fbUnsubCust = null;
  }
  if (typeof window._fbUnsubCustTxn === "function") {
    window._fbUnsubCustTxn();
    window._fbUnsubCustTxn = null;
  }
  if (typeof window._fbUnsubBudget === "function") {
    window._fbUnsubBudget();
    window._fbUnsubBudget = null;
  }
  fbApp = null;
  fbDb = null;
  fbReady = false;
  localStorage.removeItem("fb_config");
  const cfgInput = document.getElementById("fb-config-input");
  if (cfgInput) cfgInput.value = "";
  setFbStatus("off");
  toast("Firebase disconnected", "");
}

async function reconnectFirebase() {
  toast("Reconnecting...", "");
  await initFirebase();
}

// Single button standing in for the old separate Reconnect/Disconnect pair -
// its label already reflects current state (see setFbStatus()).
async function toggleFirebaseConnection() {
  if (fbReady) {
    disconnectFirebase();
  } else {
    await reconnectFirebase();
  }
}
window.toggleFirebaseConnection = toggleFirebaseConnection;

async function runSyncDebug() {
  const log = document.getElementById("debug-log");
  const localEl = document.getElementById("debug-local-items");
  const fbEl = document.getElementById("debug-fb-items");
  const addLog = (msg) => {
    if (log) {
      log.textContent += msg + "\n";
      log.scrollTop = log.scrollHeight;
    }
    console.log("[DEBUG]", msg);
  };

  log.textContent = "";
  addLog("Starting sync debug...");
  addLog(
    "Environment: " +
      getFirebaseEnvConfig().label +
      " (" +
      fbColName("items") +
      ",...)",
  );
  addLog(
    "fbReady=" + fbReady + " fbDb=" + !!fbDb + " online=" + navigator.onLine,
  );

  const localItems = await dbAll("items");
  if (localEl) localEl.textContent = localItems.length;
  addLog("Local items: " + localItems.length);
  addLog("Items with fbId: " + localItems.filter((i) => i.fbId).length);

  if (!fbReady || !fbDb) {
    addLog("Error: Firebase not connected! Reconnecting...");
    await initFirebase();
    if (!fbReady) {
      addLog("Error: Reconnect failed");
      return;
    }
    addLog("Reconnected");
  }

  try {
    const { collection, getDocs } = await waitForFbImports();
    const snap = await getDocs(fbCol("items"));
    if (fbEl) fbEl.textContent = snap.size;
    addLog("Firebase items: " + snap.size);

    if (snap.size === 0 && localItems.length > 0) {
      addLog("Firebase empty but local has " + localItems.length + " items");
      addLog("Pushing all local items now...");
      await forcePushToFirebase(false);
      addLog("Push complete");
    } else if (snap.size > 0) {
      addLog("Pulling " + snap.size + " items from Firebase...");
      await pullFromFirebase(false);
      addLog("Pull complete. Local now: " + (await dbAll("items")).length);
    } else {
      addLog("Both empty. Add items and push.");
    }
  } catch (e) {
    addLog("Error: Error: " + e.message);
    console.error("[DEBUG]", e);
  }
}

// ===================================================================
// Day status is tracked in Finances > Day Activities (reports only).
// It does not lock tabs, sheets, sales, or inventory actions.
// ===================================================================
