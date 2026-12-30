// Starts the database and Firebase. Must load after every feature module.

import { rollOverDay } from "../day/business-day.js?build=f2f2b6aaa7da";
import { initDB } from "../db/schema.js?build=f2f2b6aaa7da";
import { setItemMode } from "../inventory/item-form.js?build=f2f2b6aaa7da";
import { getFirebaseEnv } from "../core/app-environment.js?build=f2f2b6aaa7da";
import { updateFirebaseEnvUI } from "../sync/environment.js?build=f2f2b6aaa7da";
import { updateSyncDot } from "../sync/status.js?build=f2f2b6aaa7da";
import { initFirebase } from "../sync/connection.js?build=f2f2b6aaa7da";

// ═══════════════════════════════════════════════════════════
// INITIALISATION
// ═══════════════════════════════════════════════════════════
initDB();
updateFirebaseEnvUI();
setTimeout(initFirebase, 800);
setTimeout(() => setItemMode(false), 0);

// Sample data is only for trying things out, so the shop's phones never load it.
if (getFirebaseEnv() !== "production")
  import("../dev/seed.js?build=f2f2b6aaa7da").catch((error) => console.warn("[DEV SEED] not loaded:", error.message));

// Without this the browser may empty the database when the phone is full,
// also when it holds sales that were not uploaded yet.
navigator.storage?.persist?.().catch(() => {});

setInterval(rollOverDay, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) rollOverDay();
});

// Update sync dot 3s after startup — Firebase should be connected by then
setTimeout(updateSyncDot, 3000);
