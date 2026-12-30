// Reports unhandled promise failures.

import { toast } from "../ui/dom.js?build=51b86018488d";

// ===== JQUERY ENHANCEMENTS =====

window.addEventListener("unhandledrejection", (e) => {
  console.error("[UNHANDLED]", e.reason);
  if (e.reason && e.reason.message && e.reason.message.includes("Database"))
    toast("Warning: " + e.reason.message, "err");
});
