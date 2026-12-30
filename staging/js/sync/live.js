// Live updates: the cloud tells this phone about each change as it happens.
//
// While they work, nothing else is downloaded. Each collection's listener starts
// at the saved cursor, so it also delivers whatever changed while the app was
// closed, and moves the cursor on, so nothing is downloaded twice.

import { SYNC_PULL_ORDER, SYNC_SERVER_FIELD, _syncState, fbDb, fbReady, setLastSyncError, setSyncState } from "./state.js?build=80e509788720";
import { getFirebaseEnv } from "../core/app-environment.js?build=80e509788720";
import { db } from "../db/connection.js?build=80e509788720";
import { _getCursor, _getServerStart, _hasServerCursor, _legacySinceQuery, _setCursor, _syncSinceQuery, _tsKey } from "./meta.js?build=80e509788720";
import { _finishSyncLog, _startSyncLog } from "./log.js?build=80e509788720";
import { _withSyncLock } from "./lock.js?build=80e509788720";
import { _localDelete, _withPullIndex } from "./pull-index.js?build=80e509788720";
import {
  _findLocalByFbId,
  _hasPendingSync,
  _recomputeRemoteStockMoveQty,
  _retryFailedDownloads,
  _retryUnresolvedReferences,
} from "./apply-remote.js?build=80e509788720";
import { _remoteStockQtyReference } from "./identity.js?build=80e509788720";
import { _deduplicateItemsUnlocked } from "./deduplicate.js?build=80e509788720";
import { mergeDuplicateFootwear } from "../inventory/stock-ledger-migration.js?build=80e509788720";
import { applySharedSettings } from "../settings/shared-settings.js?build=80e509788720";
import { refreshDayTab } from "../day/business-day.js?build=80e509788720";
import { _refreshAllViews } from "./refresh-views.js?build=80e509788720";
import { _consumeCloudClearRemoval } from "./recovery.js?build=80e509788720";
import { _saveDownloaded, pullFromFirebase, safetyCheckDue } from "./pull.js?build=80e509788720";
import { cloudLimitUntil, noteCloudUse, pauseIfOverLimit } from "./usage.js?build=80e509788720";
import { setFbStatus, updateSyncDot } from "./status.js?build=80e509788720";

const FIRST_ANSWER = 15000;
const RETRY_FIRST = 5000;
const RETRY_LONGEST = 5 * 60 * 1000;

const listeners = new Map(); // store -> { stop, live }
let failures = 0;
let restartTimer = null;
let catchingUp = null;
const waiting = [];

/** True when every collection is being kept up to date by the cloud. */
export const isLive = () => listeners.size > 0 && [...listeners.values()].every((entry) => entry.live);

/** Why the cloud is not sending changes, or "" when nothing is wrong. */
export const liveProblem = () => [...listeners.values()].find((entry) => entry.failed)?.failed || "";

export function stopLive() {
  clearTimeout(restartTimer);
  restartTimer = null;
  for (const entry of listeners.values()) entry.stop();
  listeners.clear();
  for (const done of waiting.splice(0)) done(false);
}

/** Wait until every collection is up to date. False when that takes too long. */
export function untilLive(limit = FIRST_ANSWER) {
  if (isLive()) return Promise.resolve(true);
  return new Promise((resolve) => {
    waiting.push(resolve);
    setTimeout(() => resolve(isLive()), limit);
  });
}

function setLive(store, entry, live) {
  if (listeners.get(store) !== entry) return;
  entry.live = live;
  entry.failed = "";
  if (!isLive()) return;
  if (failures) setLastSyncError(null);
  failures = 0;
  setFbStatus("on");
  markSynced();
  for (const done of waiting.splice(0)) done(true);
}

/** Everything the cloud has is on this phone as of now. */
export function markSynced() {
  setSyncState({ ..._syncState, lastSuccessAt: Date.now() });
}

/** Connect again later, waiting longer after each failure. */
function restartLater() {
  if (restartTimer) return;
  const paused = cloudLimitUntil();
  const wait = paused
    ? paused - Date.now() + 1000
    : Math.min(RETRY_LONGEST, RETRY_FIRST * 2 ** Math.min(failures++, 10)) * (0.8 + Math.random() * 0.4);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    catchUp().catch((error) => console.warn("[SYNC] could not reconnect:", error.message));
  }, wait);
}

/**
 * Bring this phone up to date and keep it so. A phone with no cursor yet first
 * downloads everything once. Resolves true when live updates are running.
 */
export function catchUp() {
  if (!fbReady || !fbDb || !navigator.onLine || cloudLimitUntil()) return Promise.resolve(false);
  catchingUp ||= (async () => {
    try {
      const env = getFirebaseEnv();
      let baseline = !_hasServerCursor();
      for (const store of SYNC_PULL_ORDER)
        if (db.objectStoreNames.contains(store) && (await _getCursor(env, store, "server")) === null) baseline = true;
      if (baseline) await pullFromFirebase(true);
      else if (await safetyCheckDue()) await pullFromFirebase(true, { safetyOnly: true });
      await _withSyncLock(() => _withPullIndex(_retryFailedDownloads));
      // The ones that still work stay connected: connecting again costs reads.
      for (const store of SYNC_PULL_ORDER)
        if (db.objectStoreNames.contains(store) && !listeners.get(store)?.live) await listen(store);
      if (await untilLive()) return true;
      // Live updates do not get through on this network, so ask instead.
      const refused = [...listeners.values()].some((entry) => entry.failed);
      if (navigator.onLine && listeners.size && !refused && !cloudLimitUntil()) await pullFromFirebase(true);
      return false;
    } catch (error) {
      restartLater();
      throw error;
    } finally {
      catchingUp = null;
    }
  })();
  return catchingUp;
}

async function listen(store) {
  listeners.get(store)?.stop();
  const env = getFirebaseEnv();
  const since = _hasServerCursor()
    ? _syncSinceQuery(store, await _getServerStart(env, store))
    : _legacySinceQuery(store, await _getCursor(env, store, "client"));
  const entry = { stop: () => {}, live: false };
  listeners.set(store, entry);
  entry.stop = window._fbImports.onSnapshot(
    since,
    // Also says when the connection is lost and when it is back.
    { includeMetadataChanges: true },
    async (snapshot) => {
      if (listeners.get(store) !== entry) return;
      const current = !snapshot.metadata?.fromCache;
      const changes = snapshot.docChanges();
      if (!changes.length) return setLive(store, entry, current);
      try {
        await applyChanges(store, changes);
        setLive(store, entry, current);
      } catch (error) {
        // The cursor has not moved, so a new listener delivers these again.
        console.error("[FB] " + store + " listener:", error.message);
        lost(store, entry, error);
      }
    },
    (error) => {
      // Older security rules do not know shared settings yet. They stay on each
      // phone, and everything else still syncs.
      if (store === "app_settings" && /permission/.test(error.code || error.message)) return setLive(store, entry, true);
      console.error("[FB] " + store + " listener error:", error.message);
      lost(store, entry, error);
    },
  );
}

function lost(store, entry, error) {
  if (listeners.get(store) !== entry) return;
  entry.live = false;
  entry.failed = error.message || String(error);
  pauseIfOverLimit(error);
  setLastSyncError(error.message || String(error));
  setFbStatus("error");
  updateSyncDot();
  restartLater();
}

/** Save the changes of one live update, then move the cursor past them. */
async function applyChanges(store, changes) {
  let received = 0;
  try {
    await _withSyncLock(() =>
      _withPullIndex(async () => {
        const stockMovesToRecompute = [];
        let newest = null;
        for (const change of changes) {
          const id = change.doc.id;
          if (change.type === "removed" && _consumeCloudClearRemoval(store, id)) continue;
          if (change.type !== "removed" && !window._cloudClearInProgress) _consumeCloudClearRemoval(store, id);
          const data = { ...change.doc.data(), fbId: id };
          let reference;
          if (change.type === "removed") {
            // A document leaves this query only when it is physically
            // deleted (restore/deploy tools); normal deletes are tombstones.
            const local = await _findLocalByFbId(store, id);
            if (!local || (await _hasPendingSync(store, id))) continue;
            await _localDelete(store, local.id);
            reference = _remoteStockQtyReference(store, { ...local, _syncDeleted: true }, id);
          } else {
            const written = _tsKey(data[SYNC_SERVER_FIELD]);
            if (written && (!newest || written > newest)) newest = written;
            const saved = await _saveDownloaded(store, data, id);
            if (!saved.changed) continue;
            reference = saved.reference;
          }
          received++;
          if (reference) stockMovesToRecompute.push(reference);
        }
        if (stockMovesToRecompute.length) await _recomputeRemoteStockMoveQty(stockMovesToRecompute);
        if (received) {
          if (["items", "shoe_sizes", "purchase_budgets"].includes(store)) await _retryUnresolvedReferences();
          if (["app_settings", "items", "wishlist"].includes(store)) await applySharedSettings();
          if (store === "business_days") await refreshDayTab();
          if (store === "items") {
            await _deduplicateItemsUnlocked({ inferLegacyShoeSizeSets: false });
            await mergeDuplicateFootwear();
          }
        }
        await _setCursor(getFirebaseEnv(), store, "server", newest);
      }),
    );
  } catch (error) {
    await logUpdate(store, changes.length, received, error);
    throw error;
  }
  // This phone's own uploads come back too; they are not worth a line in the history.
  if (!received) return;
  noteCloudUse("received", received);
  await logUpdate(store, changes.length, received);
  _refreshAllViews();
  setFbStatus("on");
  updateSyncDot();
}

async function logUpdate(store, total, received, error = null) {
  const id = await _startSyncLog("pull", {
    syncType: "realtime",
    collections: [store],
    collectionCounts: { [store]: total },
    recordsTotal: total,
  });
  await _finishSyncLog(
    id,
    error ? "failed" : "passed",
    error
      ? {
          recordsProcessed: received,
          recordsFailed: 1,
          error: error.message || String(error),
          failureDetails: [{ collection: store, operation: "realtime update", error: error.message || String(error) }],
        }
      : { recordsProcessed: received },
  );
}
