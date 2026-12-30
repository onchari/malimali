// User menu and profile sheet.

import { currentUser } from "./session.js?build=b260b2199a62";

// ===== USER MENU =====
let userMenuOpen = false;

export function toggleUserMenu() {
  userMenuOpen = !userMenuOpen;
  const dd = document.getElementById("user-dropdown");
  if (dd) dd.style.display = userMenuOpen ? "block" : "none";
}

export function closeUserMenu() {
  userMenuOpen = false;
  const dd = document.getElementById("user-dropdown");
  if (dd) dd.style.display = "none";
}

// Close on outside click
document.addEventListener("click", (e) => {
  if (!userMenuOpen) return;
  const wrap = document.getElementById("user-menu-wrap");
  if (wrap && !wrap.contains(e.target)) closeUserMenu();
});

export function showUserProfile() {
  closeUserMenu();
  if (!currentUser) return;
  const roleColors = {
    super: "var(--warning)",
    user: "var(--info)",
    clerk: "var(--primary)",
  };
  const roleLabels = {
    super: "Super user, full access",
    user: "User, standard access",
    clerk: "Clerk, limited access",
  };
  const tabLabels = {
    dash: "Dashboard",
    inventory: "Inventory",
    list: "Stock",
    wishlist: "Wishlist",
    add: "Add item",
    sell: "Sale",
    operations: "Finances",
    settings: "Settings",
  };
  document.getElementById("profile-name").textContent = currentUser.name;
  document.getElementById("profile-username").textContent =
    currentUser.username;
  const roleEl = document.getElementById("profile-role");
  roleEl.textContent = currentUser.roleLabel;
  roleEl.style.color = roleColors[currentUser.role] || "var(--on-surface-variant)";
  document.getElementById("profile-access").textContent =
    roleLabels[currentUser.role] || currentUser.roleLabel;
  document.getElementById("profile-access").style.color =
    roleColors[currentUser.role];
  document.getElementById("profile-tabs").textContent = currentUser.tabs
    .map((t) => tabLabels[t] || t)
    .join(", ");
  document.getElementById("profile-sheet").classList.add("open");
}

export function closeProfileSheet() {
  document.getElementById("profile-sheet").classList.remove("open");
}
