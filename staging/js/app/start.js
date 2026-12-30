// Starts the database and Firebase. Must load after every feature module.

import { rollOverDay } from "../day/business-day.js?build=b260b2199a62";
import { initDB } from "../db/schema.js?build=b260b2199a62";
import { setItemMode } from "../inventory/item-form.js?build=b260b2199a62";
import { getFirebaseEnv } from "../core/app-environment.js?build=b260b2199a62";
import { updateFirebaseEnvUI } from "../sync/environment.js?build=b260b2199a62";
import { updateSyncDot } from "../sync/status.js?build=b260b2199a62";
import { initFirebase } from "../sync/connection.js?build=b260b2199a62";

// ═══════════════════════════════════════════════════════════
// INITIALISATION
// ═══════════════════════════════════════════════════════════
initDB();
updateFirebaseEnvUI();
setTimeout(initFirebase, 800);
setTimeout(() => setItemMode(false), 0);

// Sample data is only for trying things out, so the shop's phones never load it.
if (getFirebaseEnv() !== "production")
  import("../dev/seed.js?build=b260b2199a62").catch((error) => console.warn("[DEV SEED] not loaded:", error.message));

// Without this the browser may empty the database when the phone is full,
// also when it holds sales that were not uploaded yet.
navigator.storage?.persist?.().catch(() => {});

setInterval(rollOverDay, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) rollOverDay();
});

// Update sync dot 3s after startup — Firebase should be connected by then
setTimeout(updateSyncDot, 3000);
