// Which pages each user may open.

import { toast } from "../ui/dom.js?build=b260b2199a62";
import { currentUser } from "./session.js?build=b260b2199a62";
import { setActiveSalesTab } from "../ui/navigation.js?build=b260b2199a62";
import { setActiveInventoryTab } from "../inventory/navigation.js?build=b260b2199a62";

// What each role may do. Hiding a button is not enough, so the actions
// themselves call requirePermission before changing anything. The super user
// can change this list under More > Permissions, except staff accounts.
export const PERMISSION_NAMES = {
  sell: "Sell and make quotations",
  addStock: "Add items and restock",
  editStock: "Change items, brands and transfers",
  removeStock: "Archive items",
  voidSale: "Cancel and refund sales",
  sellBelowCost: "Sell below the buying price",
  purchases: "Suppliers and purchases",
  money: "Finances, expenses and reports",
  customers: "Customer accounts",
  seeCost: "See buying prices and profit",
};
export const DEFAULT_PERMISSIONS = Object.freeze({
  clerk: ["sell", "addStock"],
  user: Object.keys(PERMISSION_NAMES),
});
// Permissions that saved lists from before version 2.4 say nothing about.
const NEW_PERMISSIONS = ["seeCost"];

/** Saved lists as they are used: a permission they never heard of keeps its default. */
export function completePermissions(saved) {
  const lists = { ...DEFAULT_PERMISSIONS };
  for (const role of Object.keys(DEFAULT_PERMISSIONS))
    if (saved?.[role])
      lists[role] = [...saved[role], ...DEFAULT_PERMISSIONS[role].filter((name) => NEW_PERMISSIONS.includes(name) && !(saved.known || []).includes(name))];
  return lists;
}

let permissionsByRole = DEFAULT_PERMISSIONS;
export function setPermissions(value) {
  permissionsByRole = value;
}
export const permissionsOf = (role) => permissionsByRole[role] || [];

export function can(action, user = currentUser) {
  if (!user) return false;
  return user.role === "super" || (action !== "staff" && permissionsOf(user.role).includes(action));
}

/** True when allowed; otherwise says why nothing happened. */
export function requirePermission(action) {
  if (can(action)) return true;
  toast(
    currentUser
      ? "Your account is not allowed to do this. Ask a manager."
      : "Sign in first",
    "err",
  );
  return false;
}

export function navAccessKey(id) {
  if (id === "item-detail")
    return navAccessKey(window._detailReturnPage || "inventory");
  if (id === "sell-form") return "sell";
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor")
    return "inventory";
  if (id === "day" || id === "finance" || id === "business-ledger")
    return "operations";
  if (id === "history") return "sell";
  return id;
}

export function userCanAccessNav(id, user) {
  const key = navAccessKey(id);
  if (key === "more") return true; // Each page inside checks for itself.
  if (key === "sell" && user.tabs.includes("history")) return true;
  return user.tabs.includes(key);
}

export function resolveLandingPage(user, rawLastPage) {
  let last = rawLastPage || (user.role === "clerk" ? "inventory" : "dash");
  if (last === "day" || last === "finance" || last === "business-ledger") {
    last = "operations";
  }
  if (
    last === "list" ||
    last === "wishlist" ||
    last === "add" ||
    last === "monitor"
  ) {
    setActiveInventoryTab(last === "list" ? "stock" : last);
    last = "inventory";
  }
  if (last === "history") {
    setActiveSalesTab("history");
    last = "sell";
  }
  if (userCanAccessNav(last, user)) return last;
  return user.tabs[0] || "dash";
}
