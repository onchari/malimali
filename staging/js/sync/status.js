// Connection status shown in the app.

import { db } from "../db/connection.js?build=f2f2b6aaa7da";
import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import {
  _lastSyncError,
  _pushFailCount,
  _syncRetryAt,
  _syncRetryTimer,
  _syncState,
  fbDb,
  fbReady,
  setLastSyncError,
} from "./state.js?build=f2f2b6aaa7da";
import { getFirebaseEnv } from "../core/app-environment.js?build=f2f2b6aaa7da";
import { FIREBASE_ENVIRONMENTS, hasCloud } from "./environment.js?build=f2f2b6aaa7da";
import { _scheduleClearSyncProgress, _setSyncProgress } from "./progress.js?build=f2f2b6aaa7da";
import { liveProblem } from "./live.js?build=f2f2b6aaa7da";
import { _readDeadLetters } from "./dead-letters.js?build=f2f2b6aaa7da";
import {
  _lastPluginFirebaseStatus,
  _publishSyncPluginState,
  setLastPluginFirebaseStatus,
} from "../settings/sync-status.js?build=f2f2b6aaa7da";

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
export async function updateSyncDot() {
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
      btnSync.style.borderColor = state === "error" ? "var(--error)" : "";
    const localOnly = !hasCloud();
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
          ? "Cloud sync is off here. Records stay on this device."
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

    const problem = liveProblem();
    if (problem) {
      _applySyncState("error", "Sync error", problem);
      return;
    }

    // 4. All known local changes have been acknowledged. Realtime listeners
    // handle live changes; visibility/online recovery catches up incrementally.
    const now = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi",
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
    setLastSyncError(e.message || "Could not read local sync state");
    _applySyncState(
      "error",
      "Sync status unknown",
      "Could not verify sync status — tap Sync to retry",
    );
    console.error("[SYNC] failed to read sync status:", e);
  }
}
window.updateSyncDot = updateSyncDot;

export function setFbStatus(status) {
  const now = new Date().toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const envLabel = FIREBASE_ENVIRONMENTS[getFirebaseEnv()]?.label || "";
  const labels = {
    off: hasCloud() ? "Not connected" : "This device only",
    connecting: "Connecting to Firebase...",
    on: "Synced (" + envLabel + ") · " + now,
    error: _lastSyncError || "Pending changes will retry automatically",
    syncing: "Syncing...",
  };
  const previousStatus = _lastPluginFirebaseStatus;
  const pluginConnection =
    !hasCloud()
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
  setLastPluginFirebaseStatus(status);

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
