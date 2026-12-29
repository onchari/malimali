// Starts the database and Firebase. Must load after every feature module.

import { rollOverDay } from "../day/business-day.js";
import { initDB } from "../db/schema.js";
import { setItemMode } from "../inventory/item-form.js";
import { updateFirebaseEnvUI } from "../sync/environment.js";
import { updateSyncDot } from "../sync/status.js";
import { initFirebase } from "../sync/connection.js";

// ═══════════════════════════════════════════════════════════
// INITIALISATION
// ═══════════════════════════════════════════════════════════
initDB();
updateFirebaseEnvUI();
setTimeout(initFirebase, 800);
setTimeout(() => setItemMode(false), 0);

setInterval(rollOverDay, 60000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) rollOverDay();
});

// Update sync dot 3s after startup — Firebase should be connected by then
setTimeout(updateSyncDot, 3000);
