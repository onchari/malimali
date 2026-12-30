// Notification panel.

// ===== EXPORT =====

export function toggleNotifPanel() {
  const p = document.getElementById("notif-panel");
  const b = document.getElementById("notif-backdrop");
  if (!p) return;
  const open = p.style.display !== "none";
  p.style.display = open ? "none" : "block";
  if (b) b.style.display = open ? "none" : "block";
}
