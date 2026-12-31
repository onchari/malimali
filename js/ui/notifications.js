// Notification panel.

// ===== EXPORT =====

export function toggleNotifPanel() {
  const p = document.getElementById("notif-panel");
  const b = document.getElementById("notif-backdrop");
  if (!p) return;
  const open = p.style.display !== "none";
  const nextOpen = !open;
  p.style.display = nextOpen ? "block" : "none";
  if (b) b.style.display = nextOpen ? "block" : "none";
  document
    .getElementById("sync-status-bar")
    ?.setAttribute("aria-expanded", String(nextOpen));
}
