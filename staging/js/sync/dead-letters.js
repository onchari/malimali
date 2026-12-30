// Changes that repeatedly failed to upload.

import { _syncMetaGet, _syncMetaPut } from "./meta.js?build=01bb3a137a77";
import { db } from "../db/connection.js?build=01bb3a137a77";
import { dbAdd, dbAll, dbDelete } from "../db/store.js?build=01bb3a137a77";
import {
  _syncState,
  setLastSyncError,
  setPushFailCount,
  setSyncState,
} from "./state.js?build=01bb3a137a77";
import { updateSyncDot } from "./status.js?build=01bb3a137a77";
import { _withSyncLock } from "./lock.js?build=01bb3a137a77";
import { scheduleSync } from "./scheduler.js?build=01bb3a137a77";

export async function _moveQueueEntryToDeadLetter(entry, error) {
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

export async function _readDeadLetters() {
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
    setPushFailCount(0);
    setLastSyncError(null);
    scheduleSync(50);
    updateSyncDot();
  }
  return requeued;
}
window._retryDeadLetters = _retryDeadLetters;

/** Give failed uploads another chance each day, so nobody has to notice them. */
export async function _retryDeadLettersOncePerDay() {
  const last = (await _syncMetaGet("dead_letters_retried_at"))?.at || 0;
  if (Date.now() - last < 24 * 60 * 60 * 1000) return 0;
  await _syncMetaPut({ key: "dead_letters_retried_at", at: Date.now() });
  return _retryDeadLetters();
}

export async function _clearDevelopmentSyncOutbox() {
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
  setPushFailCount(0);
  setLastSyncError(null);
  setSyncState({ ..._syncState, phase: "idle", failed: 0, lastError: null });
}
