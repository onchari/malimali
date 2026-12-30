// Announces local changes and sync status to other tabs.

import {
  _syncChannel,
  _syncState,
  fbDb,
  fbReady,
  setSyncChannel,
  setSyncState,
} from "./state.js?build=bd037c5a621a";
import { getFirebaseEnv } from "../core/app-environment.js?build=bd037c5a621a";
import { updateSyncDot } from "./status.js?build=bd037c5a621a";
import { scheduleSync } from "./scheduler.js?build=bd037c5a621a";
import { phoneStorage as localStorage, storageKey } from "../core/phone-storage.js?build=bd037c5a621a";
import { hasCloud } from "./environment.js?build=bd037c5a621a";

let _countTimer = null;

export function _notifySyncLocalChange(store) {
  // Show the new number of waiting changes, also without internet.
  clearTimeout(_countTimer);
  _countTimer = setTimeout(updateSyncDot, 300);
  try {
    if (!_syncChannel) {
      setSyncChannel(
        typeof BroadcastChannel === "function"
          ? new BroadcastChannel("mgs-sync-" + getFirebaseEnv())
          : null,
      );
      if (_syncChannel)
        _syncChannel.onmessage = (e) => {
          const msg = e.data || {};
          if (msg.type === "sync-local-change" || msg.type === "sync-request") {
            updateSyncDot();
            if (navigator.onLine && fbReady && fbDb) scheduleSync(100);
          } else if (msg.type === "sync-status") {
            if (msg.state) setSyncState({ ..._syncState, ...msg.state });
            updateSyncDot();
          }
        };
    }
    if (_syncChannel)
      _syncChannel.postMessage({
        type: "sync-local-change",
        store,
        at: Date.now(),
      });
    localStorage.setItem(
      "mgs_sync_signal",
      JSON.stringify({ at: Date.now(), store }),
    );
  } catch (error) {
    console.warn("[SYNC] other tabs were not told:", error.message);
  }
  requestFirebaseBackgroundSync().catch((error) => {
    console.warn("[SYNC] background sync registration failed:", error);
  });
}

export async function requestFirebaseBackgroundSync() {
  if (!("serviceWorker" in navigator)) return Promise.resolve(false);
  const env = getFirebaseEnv();
  if (!hasCloud()) return Promise.resolve(false);
  const registration = await navigator.serviceWorker.ready;
  if (!registration.sync || typeof registration.sync.register !== "function")
    return false;
  await registration.sync.register("firebase-sync-" + env);
  return true;
}

window.addEventListener("storage", (e) => {
  if (e.key !== storageKey("mgs_sync_signal")) return;
  updateSyncDot();
  if (navigator.onLine && fbReady && fbDb) scheduleSync(100);
});

export function _broadcastSyncStatus() {
  try {
    if (_syncChannel)
      _syncChannel.postMessage({
        type: "sync-status",
        state: { ..._syncState },
      });
  } catch (error) {
    console.warn("[SYNC] other tabs were not told:", error.message);
  }
}
