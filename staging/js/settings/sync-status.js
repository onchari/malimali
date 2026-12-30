// Global sync status bar and the state passed to the Sync UI plugin.

import { KEY_SYNC_LAST_SUCCESS } from "../core/config.js?build=d9bfc86dade7";
import { _lastSyncError, _syncState } from "../sync/state.js?build=d9bfc86dade7";
import { cloudLimitUntil } from "../sync/usage.js?build=d9bfc86dade7";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=d9bfc86dade7";

export let _lastPluginFirebaseStatus = null;
let _lastSuccessfulSyncAt = 0;
export let _syncProgressClearTimer = null;
try {
  const savedLastSuccess = Number(
    localStorage.getItem(KEY_SYNC_LAST_SUCCESS) || 0,
  );
  if (Number.isFinite(savedLastSuccess)) _lastSuccessfulSyncAt = savedLastSuccess;
} catch (error) {
  console.warn("[SYNC] Could not read the last successful sync time:", error);
}
const _globalSyncBarState = {
  limitUntil: 0,
  network: navigator.onLine ? "online" : "offline",
  connection: "connecting",
  operation: "idle",
  message: "",
  connectionMessage: "",
  progress: { percent: undefined, processed: 0, total: 0, stage: "Idle" },
  counts: { pendingUploads: 0, pendingDownloads: 0, failed: 0 },
  lastSuccessfulSync: _lastSuccessfulSyncAt,
};

const COLLECTION_NAMES = {
  items: "Products",
  shoe_sizes: "Shoe sizes",
  customers: "Customers",
  sales: "Sales",
  stock_moves: "Stock changes",
  customer_txns: "Customer payments",
  finances: "Money records",
  business_days: "Business days",
  purchase_budgets: "Budgets",
  wishlist: "Wishlist",
  app_settings: "Settings and purchases",
};
export const collectionName = (store) => COLLECTION_NAMES[store] || store;

/** Why a sync failed, in words that say what to do. */
export function plainSyncError(error) {
  const text = String(error || "");
  if (/resource-exhausted|quota/i.test(text)) return "Today's cloud limit is used up. Everything is safe on this phone";
  if (/permission|unauthenticated|security rules/i.test(text))
    return "The cloud refused this phone. Sign in under Settings > Cloud Account, or check the security rules";
  if (/unavailable|network|offline|failed to fetch|deadline|timeout/i.test(text))
    return "The cloud could not be reached. It will try again by itself";
  if (/quotaexceeded|storage|full/i.test(text)) return "This phone is full. Free some space, then sync again";
  if (/another (sync|device)/i.test(text)) return "Another tab is syncing. It will try again by itself";
  return "Some changes did not sync. They are safe on this phone";
}

function _relativeSyncTime(timestamp) {
  const elapsedMinutes = Math.floor((Date.now() - timestamp) / 60000);
  if (elapsedMinutes < 1) return "just now";
  if (elapsedMinutes < 60) return elapsedMinutes + " min ago";
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return elapsedHours + (elapsedHours === 1 ? " hour ago" : " hours ago");
  const days = Math.floor(elapsedHours / 24);
  return days + (days === 1 ? " day ago" : " days ago");
}

function _renderGlobalSyncStatus() {
  const bar = document.getElementById("sync-status-bar");
  if (!bar) return;

  const state = _globalSyncBarState;
  const pendingUploads = Number(state.counts.pendingUploads) || 0;
  const pendingDownloads = Number(state.counts.pendingDownloads) || 0;
  const pending = pendingUploads + pendingDownloads;
  const failed = Number(state.counts.failed) || 0;
  const total = Number(state.progress.total) || 0;
  const processed = Number(state.progress.processed) || 0;
  const hasProgress = total > 0;
  const operation = state.operation;
  const operationTitles = { downloading: "Downloading", uploading: "Uploading" };
  const activeOperation = [
    "downloading",
    "uploading",
    "processing",
    "preparing",
    "checking",
    "authenticating",
    "verifying",
    "retrying",
  ].includes(operation);

  // Four states people can act on, and one for a test copy that never syncs.
  const changes = (count) => count + (count === 1 ? " change" : " changes");
  const waiting = pending ? changes(pending) + " waiting to upload" : "";
  let title = "Up to date";
  let detail = "";
  let statusKey = "synced";
  if (state.connection === "disabled") {
    title = "Local only";
    statusKey = "local-only";
    detail = "This test copy never syncs";
  } else if (state.network === "offline") {
    title = "Waiting for internet";
    statusKey = "offline";
    detail = pending ? changes(pending) + " saved on this phone" : "You can keep working";
  } else if (state.limitUntil > Date.now()) {
    title = "Needs attention";
    statusKey = "paused";
    detail = "Today's cloud limit is used up. Everything is safe on this phone";
  } else if (state.connection === "error" || operation === "failed" || failed) {
    title = "Needs attention";
    statusKey = "error";
    detail = plainSyncError(_lastSyncError || state.message || state.connectionMessage);
  } else if (activeOperation) {
    title = "Syncing";
    statusKey = operationTitles[operation] ? operation : "synchronizing";
    const part = state.progress.part;
    detail =
      part && operation === "downloading"
        ? collectionName(part.store) + ": " + part.done.toLocaleString("en-KE") + " of " + part.total.toLocaleString("en-KE")
        : hasProgress
          ? processed.toLocaleString("en-KE") + " of " + changes(total)
          : "Checking for changes";
  } else if (state.connection === "connecting") {
    title = "Syncing";
    statusKey = "checking";
    detail = "Connecting";
  } else if (pending > 0) {
    title = "Syncing";
    statusKey = "pending";
    detail = waiting;
  }

  const icons = {
    checking: "fa-circle-notch",
    completed: "fa-circle-check",
    downloading: "fa-cloud-arrow-down",
    error: "fa-triangle-exclamation",
    "local-only": "fa-cloud",
    offline: "fa-wifi",
    pending: "fa-clock",
    paused: "fa-circle-pause",
    retrying: "fa-arrows-rotate",
    synchronizing: "fa-arrows-rotate",
    synced: "fa-circle-check",
    uploading: "fa-cloud-arrow-up",
    verifying: "fa-shield",
    authenticating: "fa-key",
  };
  const networkLabel = state.network === "offline" ? "Offline" : "Online";
  bar.dataset.network = state.network;
  bar.dataset.connection = state.connection;
  bar.dataset.operation = operation;
  bar.dataset.state = statusKey;
  document.getElementById("sync-status-network").textContent = networkLabel;
  document.getElementById("sync-status-title").textContent = title;
  document.getElementById("sync-status-detail").textContent = detail;
  const icon = document.getElementById("sync-status-icon");
  icon.className =
    "fa-solid " + (icons[statusKey] || "fa-circle-info") + " global-sync-icon";

  const progress = document.getElementById("sync-status-progress");
  const progressOperation = document.getElementById("sync-status-operation");
  const progressPercent = document.getElementById("sync-status-percent");
  const progressTrack = document.getElementById("sync-status-progress-track");
  const progressFill = document.getElementById("sync-status-progress-fill");
  const activeProgress = [
    "downloading",
    "uploading",
    "processing",
    "preparing",
  ].includes(operation);
  const completedProgress = operation === "completed" && hasProgress;
  progress.hidden =
    !(activeProgress || completedProgress) ||
    state.network === "offline" ||
    ["disabled", "error"].includes(state.connection);
  if (progressTrack) progressTrack.hidden = progress.hidden;
  if (progress.hidden === false) {
    const reportedPercent = Number(state.progress.percent);
    const percent = hasProgress
      ? Number.isFinite(reportedPercent)
        ? Math.max(0, Math.min(100, reportedPercent))
        : Math.max(0, Math.min(100, Math.round((processed / total) * 100)))
      : 0;
    progressOperation.textContent =
      hasProgress
        ? operationTitles[operation] || "Syncing"
        : "Preparing";
    progressPercent.textContent = percent + "%";
    progressPercent.setAttribute(
      "aria-label",
      hasProgress
        ? percent + " percent complete"
        : "0 percent complete; preparing synchronization",
    );
    progress.dataset.percent = String(percent);
    if (progressTrack) {
      progressTrack.dataset.indeterminate = String(!hasProgress);
      progressTrack.setAttribute("aria-valuenow", String(percent));
      progressTrack.setAttribute(
        "aria-valuetext",
        hasProgress ? percent + "% complete" : "Preparing synchronization",
      );
    }
    if (progressFill)
      progressFill.style.width = hasProgress ? percent + "%" : "28%";
    progress.title = hasProgress
      ? processed +
        " of " +
        total +
        " items · " +
        Math.max(total - processed, 0) +
        " remaining"
      : "Preparing synchronization; progress updates when the item count is known.";
  }

  const pendingElement = document.getElementById("sync-status-pending");
  pendingElement.hidden = pending < 1;
  pendingElement.textContent = pending + " waiting";

  const lastSyncElement = document.getElementById("sync-status-last");
  lastSyncElement.hidden = !state.lastSuccessfulSync;
  lastSyncElement.textContent = state.lastSuccessfulSync
    ? "Last synced: " + _relativeSyncTime(state.lastSuccessfulSync)
    : "";
  const accessibleSummary = [
    networkLabel,
    title,
    detail,
    pending > 0 ? pending + " changes waiting" : "",
    state.lastSuccessfulSync
      ? "Last synced " + _relativeSyncTime(state.lastSuccessfulSync)
      : "",
  ]
    .filter(Boolean)
    .join(". ");
  bar.setAttribute(
    "aria-label",
    accessibleSummary + ". Open the Sync & Plugins page.",
  );
}

export function _publishSyncPluginState(detail = {}) {
  _globalSyncBarState.network = navigator.onLine ? "online" : "offline";
  _globalSyncBarState.limitUntil = cloudLimitUntil();
  if (detail.connection) _globalSyncBarState.connection = detail.connection;
  if (detail.operation) _globalSyncBarState.operation = detail.operation;
  if (detail.message !== undefined)
    _globalSyncBarState.message = detail.message;
  if (detail.connectionMessage !== undefined)
    _globalSyncBarState.connectionMessage = detail.connectionMessage;
  if (detail.progress) {
    _globalSyncBarState.progress = {
      ..._globalSyncBarState.progress,
      ...detail.progress,
    };
  }
  if (detail.counts) {
    _globalSyncBarState.counts = {
      ..._globalSyncBarState.counts,
      ...detail.counts,
    };
  }
  if (detail.operation === "completed") {
    _globalSyncBarState.lastSuccessfulSync = Date.now();
    try {
      localStorage.setItem(
        KEY_SYNC_LAST_SUCCESS,
        String(_globalSyncBarState.lastSuccessfulSync),
      );
    } catch (error) {
      console.warn("[SYNC] Could not save the last successful sync time:", error);
    }
  }
  if (
    typeof _syncState !== "undefined" &&
    _syncState.lastSuccessAt > _globalSyncBarState.lastSuccessfulSync
  ) {
    _globalSyncBarState.lastSuccessfulSync = _syncState.lastSuccessAt;
    try {
      localStorage.setItem(
        KEY_SYNC_LAST_SUCCESS,
        String(_globalSyncBarState.lastSuccessfulSync),
      );
    } catch (error) {
      console.warn("[SYNC] Could not save the last successful sync time:", error);
    }
  }
  _renderGlobalSyncStatus();

  if (window.maliMaliSyncUI || window.maliMaliSyncPageUI) {
    document.dispatchEvent(
      new CustomEvent("malimali:sync-state", {
        detail: {
          ...detail,
          network: _globalSyncBarState.network,
          lastSync: _globalSyncBarState.lastSuccessfulSync
            ? _relativeSyncTime(_globalSyncBarState.lastSuccessfulSync)
            : "",
        },
      }),
    );
  }
}

setInterval(_renderGlobalSyncStatus, 60_000);

/** The words and numbers behind the status, for the bell and the Sync page. */
export const syncStatusNow = () => ({
  title: document.getElementById("sync-status-title")?.textContent || "",
  detail: document.getElementById("sync-status-detail")?.textContent || "",
  state: document.getElementById("sync-status-bar")?.dataset.state || "",
  waiting: Number(_globalSyncBarState.counts.pendingUploads) || 0,
  lastSync: _globalSyncBarState.lastSuccessfulSync,
  lastSyncWords: _globalSyncBarState.lastSuccessfulSync ? _relativeSyncTime(_globalSyncBarState.lastSuccessfulSync) : "Never",
  connected: _globalSyncBarState.connection !== "disabled",
});


// Imported variables are read-only, so other modules change these through setters.
export function setSyncProgressClearTimer(value) {
  _syncProgressClearTimer = value;
  return value;
}
export function setLastPluginFirebaseStatus(value) {
  _lastPluginFirebaseStatus = value;
  return value;
}
