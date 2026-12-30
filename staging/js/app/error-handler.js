// Reports unhandled promise failures.

import { toast } from "../ui/dom.js?build=3d98d81207b7";

// ===== JQUERY ENHANCEMENTS =====

window.addEventListener("unhandledrejection", (e) => {
  console.error("[UNHANDLED]", e.reason);
  if (e.reason && e.reason.message && e.reason.message.includes("Database"))
    toast("Warning: " + e.reason.message, "err");
});
