// Service worker registration and background sync messages.

import {
  _lastSyncError,
  fbDb,
  fbReady,
  setLastSyncError,
} from "../sync/state.js?build=51b86018488d";
import { requestFirebaseBackgroundSync } from "../sync/notify.js?build=51b86018488d";
import { setFbStatus, updateSyncDot } from "../sync/status.js?build=51b86018488d";
import { forcePushToFirebase } from "../sync/push.js?build=51b86018488d";
import { catchUp, isLive } from "../sync/live.js?build=51b86018488d";
import { renderSyncHistory } from "../settings/sync-history.js?build=51b86018488d";
import { _activeSettingsTab } from "../settings/tabs.js?build=51b86018488d";
import {
  _pendingWorker,
  _setUpdateLastCheck,
  _showUpdateBanner,
  _showUpdateState,
  checkPublishedAppVersion,
  setPendingWorker,
  setUpdateBannerDismissed,
} from "./updates.js?build=51b86018488d";

// ===== SERVICE WORKER + OFFLINE + INSTALL =====
export let swRegistration = null;

// Register service worker
export const _skipServiceWorkerOnLocal =
  location.hostname === "localhost" || location.hostname === "127.0.0.1";
if (
  "serviceWorker" in navigator &&
  !_skipServiceWorkerOnLocal &&
  !location.pathname.replace(/\/+/g, "/").includes("/staging/")
) {
  navigator.serviceWorker
    .register("./sw.js")
    .then((reg) => {
      swRegistration = reg;
      _setUpdateLastCheck();
      checkPublishedAppVersion();
      navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data && e.data.type === "BACKGROUND_SYNC") {
          if (_activeSettingsTab === "sync-logs") renderSyncHistory();
          if (fbReady && fbDb && navigator.onLine)
            forcePushToFirebase(true)
              .then(() => isLive() || catchUp())
              .catch((error) => {
                setLastSyncError(error.message || "Background sync failed");
                setFbStatus("error");
                console.error("[SYNC] background sync failed:", error);
                updateSyncDot();
              });
        } else if (e.data && e.data.type === "BACKGROUND_SYNC_FAILED") {
          if (_activeSettingsTab === "sync-logs") renderSyncHistory();
          setLastSyncError(e.data.error || "Background sync failed");
          setFbStatus("error");
          console.error("[SYNC] background sync failed:", _lastSyncError);
          updateSyncDot();
        }
      });
      function onNewWorker(worker) {
        if (!worker || worker === _pendingWorker) return;
        setPendingWorker(worker);
        setUpdateBannerDismissed(false);
        _showUpdateState("available");
        // Also add red dot on settings tab
        const t = document.getElementById("tab-settings");
        if (t && !document.getElementById("update-dot")) {
          const d = document.createElement("span");
          d.id = "update-dot";
          d.style.cssText =
            "position:absolute;top:4px;right:4px;width:8px;height:8px;background:var(--error);border-radius:50%;";
          t.style.position = "relative";
          t.appendChild(d);
        }
        // Show the big fullscreen update banner
        _showUpdateBanner();
      }
      if (reg.waiting) onNewWorker(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (
            worker.state === "installed" &&
            navigator.serviceWorker.controller
          )
            onNewWorker(worker);
        });
      });
      reg.addEventListener("statechange", () => {
        if (reg.waiting) onNewWorker(reg.waiting);
      });
      setInterval(checkPublishedAppVersion, 30 * 60 * 1000);
    })
    .catch(() => {});
  let _reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (_reloading) return;
    _reloading = true;
    // Update progress bars (both banner + settings card)
    ["update-progress-bar", "upd-progress-bar"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.width = "100%";
    });
    ["update-progress-pct", "upd-progress-pct"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "100%";
    });
    ["update-progress-label", "upd-progress-label"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "Reloading...";
    });
    // Show success state in banner
    const btnArea = document.getElementById("upd-btn-area");
    const progressWrap = document.getElementById("upd-progress-wrap");
    const successEl = document.getElementById("upd-success");
    if (btnArea) btnArea.style.display = "none";
    if (progressWrap) progressWrap.style.display = "none";
    if (successEl) successEl.style.display = "block";
    setTimeout(() => window.location.reload(), 1200);
  });
} else if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) =>
      registrations
        // Staging shares its origin with Production, so leave other scopes alone.
        .filter(
          (registration) =>
            registration.scope === new URL("./", location.href).href,
        )
        .forEach((registration) => registration.unregister()),
    )
    .catch(() => {});
}

// Register background sync when going offline
window.addEventListener("offline", () => {
  requestFirebaseBackgroundSync().catch((error) => {
    console.warn("[SYNC] background sync registration failed:", error);
  });
});
