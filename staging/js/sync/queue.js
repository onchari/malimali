// Queues local changes for upload.

import { db } from "../db/connection.js?build=39bb78c9011d";
import {
  _syncClient,
  _syncClock,
  _syncUuid,
  setSyncClock,
} from "../db/sync-clock.js?build=39bb78c9011d";
import { _prepareSyncRecord, _queueRecord } from "../db/outbox.js?build=39bb78c9011d";
import { dbAll, dbDelete, dbGet, dbPut, quietPut } from "../db/store.js?build=39bb78c9011d";
import { getFirebaseEnv } from "../core/app-environment.js?build=39bb78c9011d";
import { _attachStableForeignIds, _syncRecordKey } from "./identity.js?build=39bb78c9011d";
import { requestFirebaseBackgroundSync } from "./notify.js?build=39bb78c9011d";
import { _withSyncLock } from "./lock.js?build=39bb78c9011d";
import { scheduleSync } from "./scheduler.js?build=39bb78c9011d";

export async function _queueSyncUnlocked(collection, record, operation = "upsert") {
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
    setSyncClock(clock);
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

export async function _queueSync(collection, record, operation = "upsert") {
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

// Records that are only ever added, so sending one again can never undo a change.
const ADDED_ONLY = ["customers", "sales", "stock_moves", "customer_txns", "finances"];
const RESCUED_KEY = "unsent_rescued_v1";

/**
 * Once after updating: up to version 2.0.3, a sale saved at the very moment a
 * download was being stored was never put in the upload queue. Such a record
 * has no `_syncClient`, which every uploaded or downloaded record has.
 */
export async function queueUnsentRecords() {
  if (getFirebaseEnv() === "development" || (await dbGet("sync_meta", RESCUED_KEY))) return 0;
  let rescued = 0;
  await _withSyncLock(async () => {
    const waiting = new Set((await dbAll("sync_queue")).map((entry) => entry.collection + "|" + entry.recordKey));
    for (const store of ADDED_ONLY)
      for (const record of await dbAll(store)) {
        if (record._syncClient || waiting.has(store + "|" + record.fbId)) continue;
        await _queueSyncUnlocked(store, record);
        await quietPut(store, { ...record, _syncClient: _syncClient(), _syncDeleted: false });
        rescued++;
      }
  });
  await dbPut("sync_meta", { key: RESCUED_KEY, at: new Date().toISOString(), rescued });
  if (rescued) console.log("[SYNC] sending " + rescued + " record(s) that were never uploaded");
  return rescued;
}
