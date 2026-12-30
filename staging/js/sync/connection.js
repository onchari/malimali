// Connects to Firebase and listens for remote changes.

import { KEY_LEFT } from "../core/config.js?build=01bb3a137a77";
import { separateSharedCloudIds } from "./cloud-ids.js?build=01bb3a137a77";
import { prepareCloudAuth } from "./cloud-account.js?build=01bb3a137a77";
import { shareLocalSettingsOnce } from "../settings/shared-settings.js?build=01bb3a137a77";
import { dbDelete, dbPut } from "../db/store.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { fbApp, fbReady, setFbApp, setFbDb, setFbReady, setLastSyncError } from "./state.js?build=01bb3a137a77";
import { getFirebaseEnv } from "../core/app-environment.js?build=01bb3a137a77";
import { cloudProject, getFirebaseEnvConfig, updateFirebaseEnvUI } from "./environment.js?build=01bb3a137a77";
import { normalizeSyncIds } from "./identity.js?build=01bb3a137a77";
import { _notifySyncLocalChange } from "./notify.js?build=01bb3a137a77";
import { _reconcileInterruptedSync } from "./progress.js?build=01bb3a137a77";
import {
  _clearDevelopmentSyncOutbox,
  _retryDeadLettersOncePerDay,
} from "./dead-letters.js?build=01bb3a137a77";
import { setFbStatus, updateSyncDot } from "./status.js?build=01bb3a137a77";
import { _onVisibilityChange, startSyncTimers, stopSyncTimers } from "./triggers.js?build=01bb3a137a77";
import { _withSyncLock } from "./lock.js?build=01bb3a137a77";
import { _migrateLegacySaleStockMoves } from "./legacy-sales.js?build=01bb3a137a77";
import { restoreMissingCustomers } from "../customers/restore-missing.js?build=01bb3a137a77";
import { _backfillStableForeignIds } from "./apply-remote.js?build=01bb3a137a77";
import { forcePushToFirebase } from "./push.js?build=01bb3a137a77";
import { queueUnsentRecords } from "./queue.js?build=01bb3a137a77";
import { catchUp, stopLive } from "./live.js?build=01bb3a137a77";
import { cloudLimitUntil } from "./usage.js?build=01bb3a137a77";
import { waitForAppDb } from "../app/bootstrap.js?build=01bb3a137a77";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=01bb3a137a77";

export async function initFirebase() {
  try {
    updateFirebaseEnvUI();
    _notifySyncLocalChange("init");
    // Development never talks to the cloud, and Staging only to its own project,
    // never to that of the live shop. This is the single choke point every
    // caller (startup, reconnect, sync debug, env switch) goes through. The same
    // for a phone that the shop was removed from, until it is connected again.
    const project = cloudProject();
    if (!project || localStorage.getItem(KEY_LEFT)) {
      await waitForAppDb();
      if (getFirebaseEnv() === "development") await _clearDevelopmentSyncOutbox();
      await dbDelete("sync_meta", "cloud_project");
      setFbApp(null);
      setFbDb(null);
      setFbReady(false);
      setFbStatus("off");
      return;
    }
    // IndexedDB must be ready before listeners and sync can inspect local
    // stores. Startup can reach this function while a schema migration is
    // still running, especially on a slow device.
    await waitForAppDb();
    await _migrateLegacySaleStockMoves();
    await _withSyncLock(separateSharedCloudIds);
    setFbStatus("connecting");
    const { initializeApp, getApps, getFirestore } =
      await waitForFbImports();

    const envCfg = getFirebaseEnvConfig();
    const apps = getApps();
    setFbApp(
      apps.find((a) => a.name === envCfg.appName) ||
      initializeApp(project, envCfg.appName),
    );
    setFbDb(envCfg.databaseId
      ? getFirestore(fbApp, envCfg.databaseId)
      : getFirestore(fbApp));
    // For background sync, which cannot read the app's modules.
    await dbPut("sync_meta", { key: "cloud_project", projectId: project.projectId, apiKey: project.apiKey });
    await prepareCloudAuth(fbApp);
    setFbReady(true);

    stopLive();

    // Startup-only repairs (duplicate items/sales, shoe sizes, missing sync
    // timestamps). These used to run after every pull and scan every record.
    await _reconcileInterruptedSync();

    // Page visibility and the regular check are set up before the first sync, so
    // a failed sync does not leave them switched off.
    document.removeEventListener("visibilitychange", _onVisibilityChange);
    document.addEventListener("visibilitychange", _onVisibilityChange);
    startSyncTimers();
  } catch (e) {
    // Connection setup failed (SDK, config, listeners).
    setFbStatus("error");
    setFbReady(false);
    console.error("[FB] initFirebase error:", e);
    toast("Firebase error: " + e.message, "err");
    return;
  }

  // First sync after connecting. A failure here is a sync error, not a
  // connection error: Firebase stays connected and retries automatically.
  try {
    await _retryDeadLettersOncePerDay();
    await normalizeSyncIds(); // assigns IDs only where missing; never renames
    await _backfillStableForeignIds();
    await queueUnsentRecords();
    // Downloads what changed since last time, and stays connected for the rest.
    if (await catchUp()) await restoreMissingCustomers();
    await shareLocalSettingsOnce();
    if (!cloudLimitUntil()) await forcePushToFirebase(true);
  } catch (e) {
    setLastSyncError(e.message || String(e));
    setFbStatus("error");
    console.error("[SYNC] initial sync failed:", e);
  }
  await updateSyncDot();
}

export function waitForFbImports() {
  return new Promise((res, rej) => {
    let attempts = 0;
    const check = () => {
      if (window._fbImports) {
        res(window._fbImports);
        return;
      }
      if (window._fbImports === null) {
        rej(new Error("Firebase SDK failed to load"));
        return;
      }
      if (++attempts > 150) {
        rej(new Error("Firebase SDK timeout after 15s"));
        return;
      }
      setTimeout(check, 100);
    };
    check();
  });
}

function disconnectFirebase() {
  stopSyncTimers();
  stopLive();
  setFbApp(null);
  setFbDb(null);
  setFbReady(false);
  localStorage.removeItem("fb_config");
  const cfgInput = document.getElementById("fb-config-input");
  if (cfgInput) cfgInput.value = "";
  setFbStatus("off");
  toast("Firebase disconnected", "");
}

async function reconnectFirebase() {
  toast("Reconnecting...", "");
  await initFirebase();
}

// Single button standing in for the old separate Reconnect/Disconnect pair -
// its label already reflects current state (see setFbStatus()).
async function toggleFirebaseConnection() {
  if (fbReady) {
    disconnectFirebase();
  } else {
    await reconnectFirebase();
  }
}
window.toggleFirebaseConnection = toggleFirebaseConnection;
