// Uploads queued changes.

import { db } from "../db/connection.js?build=b260b2199a62";
import { _hlcCompare } from "../db/sync-clock.js?build=b260b2199a62";
import { dbAll, dbDelete, dbPut } from "../db/store.js?build=b260b2199a62";
import { toast } from "../ui/dom.js?build=b260b2199a62";
import {
  SYNC_PUSH_CHUNK,
  _isNetworkError,
  _lastSyncError,
  _pushFailCount,
  _syncDeadLetterLimit,
  _syncProcessing,
  _syncRetryTimer,
  _syncState,
  fbDb,
  fbReady,
  setLastSyncError,
  setPushFailCount,
  setSyncProcessing,
  setSyncRetryAt,
  setSyncRetryTimer,
  setSyncState,
} from "./state.js?build=b260b2199a62";
import { getFirebaseEnv } from "../core/app-environment.js?build=b260b2199a62";
import { fbDoc } from "./environment.js?build=b260b2199a62";
import { _broadcastSyncStatus } from "./notify.js?build=b260b2199a62";
import { _syncHlcOf, _syncMetaGet, _syncMetaPut } from "./meta.js?build=b260b2199a62";
import {
  _finishSyncLog,
  _logBlockedSync,
  _startSyncLog,
  _updateSyncLog,
} from "./log.js?build=b260b2199a62";
import {
  _clearSyncResume,
  _completeSyncQueueEntry,
  _scheduleClearSyncProgress,
  _setSyncProgress,
  _syncResumeKey,
} from "./progress.js?build=b260b2199a62";
import { _moveQueueEntryToDeadLetter } from "./dead-letters.js?build=b260b2199a62";
import { setFbStatus, updateSyncDot } from "./status.js?build=b260b2199a62";
import { _acquireSyncLease, _releaseSyncLease, _withSyncLock } from "./lock.js?build=b260b2199a62";
import { _uploadPayloadFor, _writeSyncDocumentsIfNewer } from "./documents.js?build=b260b2199a62";
import { _applyRemoteRecord } from "./apply-remote.js?build=b260b2199a62";
import { waitForFbImports } from "./connection.js?build=b260b2199a62";
import { scheduleSync } from "./scheduler.js?build=b260b2199a62";
import { noteCloudUse, pauseIfOverLimit } from "./usage.js?build=b260b2199a62";

const DAY = 24 * 60 * 60 * 1000;
/** Wait longer after each failure, and not all phones at the same moment. */
const retryWait = (attempts, longest) =>
  Math.min(longest, 2000 * 2 ** Math.min(Math.max(0, (attempts || 1) - 1), 10)) * (0.8 + Math.random() * 0.4);

/** Let failed uploads try again now, such as when the internet is back. */
export async function makeQueueDue(everything = false) {
  for (const entry of await dbAll("sync_queue")) {
    if (!(entry.nextAttemptAt > Date.now())) continue;
    // Refused by the cloud's rules: only a person can say those have changed.
    if (!everything && entry.nextAttemptAt > Date.now() + DAY / 2) continue;
    entry.nextAttemptAt = 0;
    await dbPut("sync_queue", entry);
  }
}

export async function processSyncQueue(silent = false, onProgress = null) {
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
    setSyncProcessing(true);
    let queue = [];
    let failed = 0;
    let archived = 0;
    let processed = 0;
    let syncLogId = null;
    let collectionCounts = {};
    const failureDetails = [];
    let failureDetailsOmitted = 0;
    const noteFailure = (entry, error) => {
      const detail = {
        collection: String(entry.collection || "sync queue"),
        operation: String(entry.operation || "process"),
        recordKey: entry.recordKey ? String(entry.recordKey).slice(0, 160) : "",
        error: String((error && error.message) || error || "Unknown error").slice(
          0,
          500,
        ),
      };
      if (failureDetails.length < 25) failureDetails.push(detail);
      else failureDetailsOmitted++;
    };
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
        const newer =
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
          syncType: "upload",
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
      setSyncState({
        ..._syncState,
        phase: "push",
        done: resumedDone,
        total: progressTotal,
        failed: 0,
        lastError: null,
      });
      _broadcastSyncStatus();
      if (queue.length)
        _setSyncProgress("push", resumedDone, progressTotal);
      let leaseLost = false;
      let stopAll = false;
      const scheduleRetry = (attempts) => {
        clearTimeout(_syncRetryTimer);
        const retryDelay = retryWait(attempts, 5 * 60 * 1000);
        setSyncRetryAt(Date.now() + retryDelay);
        setSyncRetryTimer(setTimeout(() => {
          setSyncRetryTimer(null);
          setSyncRetryAt(0);
          if (navigator.onLine && fbReady && fbDb) scheduleSync(0);
          else updateSyncDot();
        }, retryDelay));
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
        noteFailure(q, e);
        q.status = "pending";
        delete q.processingAt;
        if (_isNetworkError(e)) {
          pauseIfOverLimit(e);
          failed++;
          q.lastError = e.message || String(e);
          q.nextAttemptAt =
            Date.now() +
            retryWait(q.attempts, 5 * 60 * 1000);
          setLastSyncError(q.lastError);
          scheduleRetry(q.attempts);
          await dbPut("sync_queue", q).catch(() => {});
          stopAll = true;
          return;
        }
        if (q.collection === "app_settings" && isRejection(e)) {
          // Only the owner's cloud account may change staff, permissions, limits,
          // business details and the super user's PIN. Say so, try again tomorrow.
          if (/^set_(pins|permissions|business|rec:(staff|limits):.*)$/.test(q.recordKey))
            toast("Not shared with other phones: change staff, PINs, limits and business details on the owner's phone", "err");
          q.attempts = 0;
          q.nextAttemptAt = Date.now() + DAY;
          failureDetails.pop();
          await dbPut("sync_queue", q).catch(() => {});
          return;
        }
        deferredFailures.push([q, e]);
      };
      const settleFailure = async (q, e) => {
        failed++;
        q.lastError = e.message || String(e);
        q.nextAttemptAt =
          Date.now() +
          retryWait(q.attempts, 5 * 60 * 1000);
        setLastSyncError(q.lastError);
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
          setSyncState({
            ..._syncState,
            phase: "dead-letter",
            failed: Math.max(0, failed - archived),
            lastError: _lastSyncError,
          });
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
          setLastSyncError(
            "The cloud rejected every upload (" +
            (deferredFailures[0][1].message || "permission denied") +
            "). Check the Firestore security rules; changes stay queued.",
          );
          for (const [q] of deferredFailures) {
            q.attempts = Math.max(0, (q.attempts || 1) - 1); // not this record's fault
            q.lastError = _lastSyncError;
            q.nextAttemptAt = Date.now() + 10 * 60 * 1000; // Each try costs reads.
            await dbPut("sync_queue", q).catch(() => {});
          }
          scheduleRetry(9);
          return;
        }
        for (const [q, e] of deferredFailures) await settleFailure(q, e);
      };
      const completeEntry = async (q, outcome) => {
        if (!outcome.uploaded) {
          await _applyRemoteRecord(q.collection, outcome.remoteRecord, q.recordKey);
        } else noteCloudUse("sent");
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
            writes.push({ q, store: q.collection, ref: fbDoc(q.collection, q.recordKey), payload });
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
          failureDetails,
          failureDetailsOmitted,
        });
        return { processed, failed: 0, busy: true };
      }
      setPushFailCount(Math.max(0, failed - archived));
      setSyncState({
        ..._syncState,
        failed: _pushFailCount,
        lastError: _lastSyncError,
      });
      if (!failed) {
        setLastSyncError(null);
        setSyncState({
          ..._syncState,
          failed: 0,
          lastError: null,
          lastSuccessAt: Date.now(),
        });
        setPushFailCount(0);
        clearTimeout(_syncRetryTimer);
        setSyncRetryTimer(null);
        setSyncRetryAt(0);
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
          failureDetails,
          failureDetailsOmitted,
        },
      );
      return { processed, failed };
    } catch (e) {
      if (!failureDetails.length)
        noteFailure({ collection: "sync queue", operation: "process" }, e);
      await _finishSyncLog(syncLogId, "failed", {
        collectionCounts: { ...collectionCounts },
        recordsTotal: queue.length,
        recordsProcessed: processed,
        recordsFailed: Math.max(1, failed),
        error: e.message || String(e),
        failureDetails,
        failureDetailsOmitted,
      });
      setLastSyncError(e.message || String(e));
      setPushFailCount(Math.max(1, _pushFailCount));
      setSyncState({
        ..._syncState,
        phase: "error",
        failed: _pushFailCount,
        lastError: _lastSyncError,
      });
      _broadcastSyncStatus();
      setFbStatus("error");
      console.error("[SYNC] queue processing failed:", e);
      throw e;
    } finally {
      setSyncProcessing(false);
      await _releaseSyncLease();
      updateSyncDot();
      if (!failed && queue.length) _scheduleClearSyncProgress();
    }
  });
}

export async function forcePushToFirebase(silent = false) {
  if (!fbReady || !fbDb) {
    if (!silent) toast("Warning: Connect Firebase first", "err");
    return;
  }
  if (!silent) setFbStatus("syncing");
  // Local writes are queued at the point of change. Do not scan and requeue
  // every local record here, otherwise each manual push creates a full upload.
  const result = await processSyncQueue(true);
  if (result.busy) {
    throw new Error(
      "Another sync process is active; pending changes were not confirmed as uploaded",
    );
  }
  if (result.failed > 0) {
    setLastSyncError(_lastSyncError || `${result.failed} upload(s) failed`);
    throw new Error(
      `${result.failed} change(s) failed to upload; queued changes were kept for retry`,
    );
  }
  if (!silent) {
    toast("All local changes pushed ✓", "ok");
  }
}
