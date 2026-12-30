// Manual, online and visibility sync triggers.

import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { refreshUI } from "../ui/refresh.js?build=d9bfc86dade7";
import { showPage } from "../ui/navigation.js?build=d9bfc86dade7";
import { toggleNotifPanel } from "../ui/notifications.js?build=d9bfc86dade7";
import { SYNC_PULL_ORDER, fbDb, fbReady, setLastSyncError, setPushFailCount } from "./state.js?build=d9bfc86dade7";
import { getFirebaseEnv } from "../core/app-environment.js?build=d9bfc86dade7";
import { _settleCursors } from "./meta.js?build=d9bfc86dade7";
import { setFbStatus, updateSyncDot } from "./status.js?build=d9bfc86dade7";
import { _refreshAllViews } from "./refresh-views.js?build=d9bfc86dade7";
import { deduplicateItems, deduplicateSales } from "./deduplicate.js?build=d9bfc86dade7";
import { forcePushToFirebase, makeQueueDue, processSyncQueue } from "./push.js?build=d9bfc86dade7";
import { dbAll } from "../db/store.js?build=d9bfc86dade7";
import { announcePhone } from "./phones.js?build=d9bfc86dade7";
import { catchUp, isLive, markSynced, stopLive, untilLive } from "./live.js?build=d9bfc86dade7";
import { clearCloudLimit, cloudLimitUntil } from "./usage.js?build=d9bfc86dade7";
import { scheduleSync } from "./scheduler.js?build=d9bfc86dade7";
import { pullFromFirebase } from "./pull.js?build=d9bfc86dade7";
import { initFirebase } from "./connection.js?build=d9bfc86dade7";
import { showSettingsTab } from "../settings/tabs.js?build=d9bfc86dade7";

const PAUSE_AFTER = 3 * 60 * 1000;
const FALLBACK_LONGEST = 6; // times 5 minutes

/** Changes on this phone that should be uploaded now. */
async function somethingDue() {
  const now = Date.now();
  return (await dbAll("sync_queue")).some((entry) => entry.status !== "done" && !(entry.nextAttemptAt > now));
}

/**
 * Two light timers. Neither touches the cloud while live updates are working
 * and nothing is waiting to upload.
 */
export function startSyncTimers() {
  stopSyncTimers();
  // Uploads start with each change; this catches one that was left behind.
  window._syncHeartbeat = setInterval(async () => {
    if (!fbReady || !fbDb || !navigator.onLine || cloudLimitUntil()) return;
    if (await somethingDue()) return scheduleSync(0);
    if (!isLive()) return;
    markSynced();
    await _settleCursors(getFirebaseEnv(), SYNC_PULL_ORDER);
    if (document.visibilityState === "visible") await announcePhone();
    updateSyncDot();
  }, 60000);
  let skipped = 0;
  let wait = 1;
  window._syncPollTimer = setInterval(async () => {
    if (isLive()) {
      skipped = 0;
      wait = 1;
      return;
    }
    if (!fbReady || !fbDb || !navigator.onLine || document.visibilityState !== "visible") return;
    if (++skipped < wait) return;
    skipped = 0;
    wait = Math.min(FALLBACK_LONGEST, wait + 1);
    try {
      await catchUp();
    } catch (error) {
      console.warn("[SYNC] regular check failed:", error.message);
    }
  }, 5 * 60 * 1000);
}

export function stopSyncTimers() {
  clearInterval(window._syncHeartbeat);
  clearInterval(window._syncPollTimer);
  window._syncHeartbeat = null;
  window._syncPollTimer = null;
}

/** Push only — upload local changes to cloud */
async function syncPushOnly() {
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Not connected", "err");
    return;
  }
  setFbStatus("syncing");
  try {
    clearCloudLimit();
    await makeQueueDue(true);
    await forcePushToFirebase(true);
    setPushFailCount(0);
    setLastSyncError(null);
    setFbStatus("on");
    toast("Changes uploaded ✓", "ok");
  } catch (e) {
    setLastSyncError(e.message || "Upload failed");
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
    clearCloudLimit();
    if (!isLive() && !(await catchUp())) await pullFromFirebase(true);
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
    const itemsRepaired = await deduplicateItems();
    if (itemsRepaired > 0)
      console.log(
        "[SYNC] Repaired " + itemsRepaired + " duplicate item record(s)",
      );
    // Repair sale IDs and cancel stale local sale tombstones before draining
    // the outbox, so an old delete cannot remove a sale that still exists.
    const salesRepaired = await deduplicateSales();
    if (salesRepaired > 0)
      console.log(
        "[SYNC] Repaired " + salesRepaired + " sale identity collision(s)",
      );
    clearCloudLimit();
    await makeQueueDue(true);
    // Someone who presses the button wants the cloud asked, even while live.
    await pullFromFirebase(true);
    if (!isLive()) await catchUp();
    await forcePushToFirebase(true);
    setPushFailCount(0);
    setLastSyncError(null);
    await refreshUI({ sync: false });
    setFbStatus("on");
    if (!silent) toast("Sync complete ✓", "ok");
  } catch (e) {
    setLastSyncError(e.message);
    setFbStatus("error");
    if (!silent) toast("Sync failed: " + e.message, "err");
    console.error("[SYNC] runForceSync failed:", e);
  }
  await updateSyncDot();
}
window.runForceSync = runForceSync;

/** Called when device comes back online — check version and pull if behind. */
async function _onComeOnline() {
  if (!fbReady || !fbDb) {
    await initFirebase(); // It reports its own problems.
    return;
  }
  setFbStatus("syncing");
  try {
    // Live updates reconnect by themselves after a short break.
    if (!(await untilLive(5000))) await catchUp();
    await makeQueueDue();
    if (!cloudLimitUntil() && (await somethingDue())) await forcePushToFirebase(true);
    _refreshAllViews();
    setFbStatus("on");
  } catch (e) {
    setLastSyncError(e.message || "Sync failed while reconnecting");
    setFbStatus("error");
  }
}
window.addEventListener("online", () => _onComeOnline());
window.addEventListener("offline", () => {
  toast("Offline — changes saved locally", "");
  updateSyncDot();
});

/**
 * In the background, live updates stop after a few minutes. When the app is
 * opened again it catches up on what it missed.
 */
let hiddenAt = 0;
let pauseTimer = null;
export async function _onVisibilityChange() {
  clearTimeout(pauseTimer);
  if (document.visibilityState !== "visible") {
    hiddenAt = Date.now();
    pauseTimer = setTimeout(stopLive, PAUSE_AFTER);
    return;
  }
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  hiddenAt = 0;
  if (!fbReady || !fbDb || !navigator.onLine) return;
  try {
    // A phone can stop the app before the timer above runs, so check the time too.
    if (away >= PAUSE_AFTER) stopLive();
    if (!isLive()) await catchUp();
    if (!cloudLimitUntil() && (await somethingDue())) await processSyncQueue(true);
  } catch (e) {
    /* non-critical */
  }
}
window._onVisibilityChange = _onVisibilityChange;
