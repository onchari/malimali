// Sync diagnostics.

import { dbAll } from "../db/store.js?build=bd037c5a621a";
import { fbDb, fbReady } from "./state.js?build=bd037c5a621a";
import { fbCol, fbColName, getFirebaseEnvConfig } from "./environment.js?build=bd037c5a621a";
import { forcePushToFirebase } from "./push.js?build=bd037c5a621a";
import { pullFromFirebase } from "./pull.js?build=bd037c5a621a";
import { initFirebase, waitForFbImports } from "./connection.js?build=bd037c5a621a";

export async function runSyncDebug() {
  const log = document.getElementById("debug-log");
  const localEl = document.getElementById("debug-local-items");
  const fbEl = document.getElementById("debug-fb-items");
  const addLog = (msg) => {
    if (log) {
      log.textContent += msg + "\n";
      log.scrollTop = log.scrollHeight;
    }
    console.log("[DEBUG]", msg);
  };

  log.textContent = "";
  addLog("Starting sync debug...");
  addLog(
    "Environment: " +
      getFirebaseEnvConfig().label +
      " (" +
      fbColName("items") +
      ",...)",
  );
  addLog(
    "fbReady=" + fbReady + " fbDb=" + !!fbDb + " online=" + navigator.onLine,
  );

  const localItems = await dbAll("items");
  if (localEl) localEl.textContent = localItems.length;
  addLog("Local items: " + localItems.length);
  addLog("Items with fbId: " + localItems.filter((i) => i.fbId).length);

  if (!fbReady || !fbDb) {
    addLog("Error: Firebase not connected! Reconnecting...");
    await initFirebase();
    if (!fbReady) {
      addLog("Error: Reconnect failed");
      return;
    }
    addLog("Reconnected");
  }

  try {
    // A count costs one read; downloading every item would cost one each.
    const { getCountFromServer } = await waitForFbImports();
    const snap = { size: (await getCountFromServer(fbCol("items"))).data().count };
    if (fbEl) fbEl.textContent = snap.size;
    addLog("Firebase items: " + snap.size);

    if (snap.size === 0 && localItems.length > 0) {
      addLog("Firebase empty but local has " + localItems.length + " items");
      addLog("Pushing all local items now...");
      await forcePushToFirebase(false);
      addLog("Push complete");
    } else if (snap.size > 0) {
      addLog("Pulling " + snap.size + " items from Firebase...");
      await pullFromFirebase(false);
      addLog("Pull complete. Local now: " + (await dbAll("items")).length);
    } else {
      addLog("Both empty. Add items and push.");
    }
  } catch (e) {
    addLog("Error: Error: " + e.message);
    console.error("[DEBUG]", e);
  }
}
