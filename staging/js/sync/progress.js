// Sync progress and recovery of interrupted runs.

import { _SYNCABLE_STORES } from "../core/config.js?build=bd037c5a621a";
import { db } from "../db/connection.js?build=bd037c5a621a";
import { dbAll, dbDelete, dbPut, quietPut } from "../db/store.js?build=bd037c5a621a";
import { repairShoeSizeRecords } from "../inventory/shoe-sizes.js?build=bd037c5a621a";
import {
  _syncState,
  setSyncState,
  _lastSyncError,
  _pushFailCount,
} from "./state.js?build=bd037c5a621a";
import { _broadcastSyncStatus } from "./notify.js?build=bd037c5a621a";
import { _syncTimestampValue } from "./meta.js?build=bd037c5a621a";
import { _withSyncLock } from "./lock.js?build=bd037c5a621a";
import {
  _deduplicateItemsUnlocked,
  _deduplicateSalesUnlocked,
} from "./deduplicate.js?build=bd037c5a621a";
import {
  _publishSyncPluginState,
  _syncProgressClearTimer,
  setSyncProgressClearTimer,
} from "../settings/sync-status.js?build=bd037c5a621a";

export function _completeSyncQueueEntry(queueId, resume) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["sync_queue", "sync_meta"], "readwrite");
    tx.objectStore("sync_queue").delete(queueId);
    tx.objectStore("sync_meta").put(resume);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error || new Error("Sync transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("Sync transaction aborted"));
  });
}

export function _syncResumeKey(env, direction) {
  return "sync_resume:" + encodeURIComponent(env) + ":" + direction;
}

export async function _clearSyncResume(key, clearPullCheckpoints = false) {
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
        await quietPut(store, record);
      }
    }
  }

  await _deduplicateItemsUnlocked();
  await _deduplicateSalesUnlocked();
  await repairShoeSizeRecords();
  return { resetProcessing };
}
export async function _reconcileInterruptedSync() {
  return _withSyncLock(_reconcileInterruptedSyncUnlocked);
}
window.reconcileInterruptedSync = _reconcileInterruptedSync;

/** `part` names the collection being downloaded and how far it is. */
export function _setSyncProgress(mode, done, total, part = null) {
  clearTimeout(_syncProgressClearTimer);
  setSyncProgressClearTimer(null);
  setSyncState({ ..._syncState, phase: mode, done, total: total || 0 });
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
      part,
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

export function _scheduleClearSyncProgress(delay = 700) {
  clearTimeout(_syncProgressClearTimer);
  setSyncProgressClearTimer(setTimeout(() => {
    setSyncProgressClearTimer(null);
    _clearSyncProgress();
  }, delay));
}

export function _clearSyncProgress(preserveStatus = false) {
  clearTimeout(_syncProgressClearTimer);
  setSyncProgressClearTimer(null);
  _publishSyncPluginState({
    operation: preserveStatus || _lastSyncError || _pushFailCount ? undefined : "idle",
    message:
      preserveStatus || _lastSyncError || _pushFailCount
        ? undefined
        : "No changes waiting to upload.",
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
