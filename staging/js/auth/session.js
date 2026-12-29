// Login, session restore and logout.

import { drawSidebar } from "../records/pages.js";
import { loadStaff } from "./staff-accounts.js";
import { openPinForm } from "../settings/staff.js";
import { readSession, saveSession } from "./session-seal.js";
import {
  clearWrongPins,
  loginWait,
  noteWrongPin,
  pinMatches,
  usesStartingPin,
} from "./pins.js";
import { escapeHtml } from "../core/format.js";
import { once } from "../ui/once.js";
import { KEY_LAST_PAGE, KEY_SESSION } from "../core/config.js";
import { toast } from "../ui/dom.js";
import { _origShowPage, restoreLastView } from "../ui/navigation.js";
import { setActiveInventoryTab } from "../inventory/navigation.js";
import { clearDayTabLocks } from "../day/business-day.js";
import { tidySettingsPage } from "../settings/tabs.js";
import { permissionsOf, resolveLandingPage, userCanAccessNav } from "./access.js";
import { USERS } from "./users.js";
import { bootstrapAppData, waitForAppDb } from "../app/bootstrap.js";

export let currentUser = null;

export function setLoginReady(ready) {
  const btn = document.querySelector("#login-screen .login-btn");
  if (!btn) return;
  if (ready) {
    btn.disabled = false;
    if (btn.dataset.loadingLabel) btn.textContent = btn.dataset.loadingLabel;
    delete btn.dataset.loadingLabel;
  } else {
    if (!btn.dataset.loadingLabel) btn.dataset.loadingLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Loading app...";
  }
}

function shakeLogin() {
  const card = document.querySelector("#login-screen .login-card");
  if (!card) return;
  card.classList.remove("login-shake");
  void card.offsetWidth;
  card.classList.add("login-shake");
}

function finishAuthUI(user) {
  document.getElementById("login-screen").style.display = "none";
  applyRoleRestrictions(user);
  clearDayTabLocks();
  const pill = document.getElementById("user-pill");
  if (pill) {
    pill.style.display = "inline-flex";
    pill.innerHTML =
      '<span class="user-avatar" aria-hidden="true">' + escapeHtml(user.name.trim().charAt(0).toUpperCase()) +
      '</span><span class="user-pill-name">' + escapeHtml(user.name) + "</span>";
  }
  const wrap = document.getElementById("user-menu-wrap");
  if (wrap) wrap.style.display = "block";
}

function applyRoleRestrictions(user) {
  tidySettingsPage();
  const allTabs = [
    "dash",
    "inventory",
    "sell",
    "list",
    "wishlist",
    "add",
    "history",
    "operations",
    "day",
    "settings",
  ];
  allTabs.forEach((tab) => {
    const btn = document.getElementById("tab-" + tab);
    if (!btn) return;
    if (tab === "history") {
      btn.style.display = "none";
      return;
    }
    if (tab === "sell") {
      btn.style.display = userCanAccessNav("sell", user) ? "" : "none";
      return;
    }
    if (tab === "list" || tab === "wishlist" || tab === "add") {
      btn.style.display = "none";
      return;
    }
    if (tab === "day") {
      btn.style.display = userCanAccessNav(tab, user) ? "" : "none";
      return;
    }
    btn.style.display = user.tabs.includes(tab) ? "" : "none";
  });

  drawSidebar();
  if (user.role === "clerk" && user.tabs.includes("inventory")) {
    setActiveInventoryTab("add");
  }
}

export function confirmLogout() {
  if (confirm("Sign out of Mandela General Stores?")) {
    logout();
  }
}

function logout() {
  currentUser = null;
  localStorage.removeItem(KEY_SESSION);
  localStorage.removeItem(KEY_LAST_PAGE);
  // Start again from an empty page, so no shop data stays behind the sign-in screen.
  location.reload();
}

// Another phone changed the staff list or permissions: use them straight away,
// not only at the next sign-in.
document.addEventListener("shop-records-changed", async () => {
  if (!currentUser) return;
  const access = () => JSON.stringify([currentUser.role, currentUser.name, permissionsOf(currentUser.role)]);
  const before = access();
  await loadStaff();
  if (!currentUser) return;
  if (currentUser.disabled) return logout();
  if (access() === before) return;
  finishAuthUI(currentUser);
  _origShowPage(resolveLandingPage(currentUser, localStorage.getItem(KEY_LAST_PAGE)));
  toast("A manager changed what your account can do", "ok");
});

function showLoginError(message) {
  const box = document.getElementById("login-error");
  box.textContent = message;
  box.style.display = "block";
  shakeLogin();
}

export const attemptLogin = once(async function () {
  const username = document.getElementById("login-user").value.trim().toLowerCase();
  const pinField = document.getElementById("login-pin");
  const pin = pinField.value.trim();
  if (!username || !pin) return showLoginError("Enter your username and PIN");
  if (!window.crypto?.subtle) return showLoginError("Open the app with https:// to sign in");
  const wait = loginWait();
  if (wait)
    return showLoginError(
      "Too many wrong PINs. Try again in " + (wait > 90 ? Math.ceil(wait / 60) + " minutes" : wait + " seconds"),
    );
  try {
    await waitForAppDb();
  } catch (_) {
    return toast("App still loading - try again in a moment", "err");
  }
  await loadStaff();
  const user = USERS.find((entry) => entry.username === username);
  // Check a PIN either way, so the answer does not reveal which names exist.
  const matches = await pinMatches(user || USERS[0], pin);
  if (user && matches && user.disabled) return showLoginError("This account is disabled. Ask a manager");
  if (!user || !matches) {
    noteWrongPin();
    pinField.value = "";
    pinField.focus();
    return showLoginError("Wrong username or PIN");
  }
  clearWrongPins();
  pinField.value = "";
  document.getElementById("login-error").style.display = "none";
  currentUser = user;
  await saveSession(user.username);
  await bootstrapAppData();
  finishAuthUI(user);
  restoreLastView();
  _origShowPage(resolveLandingPage(user, localStorage.getItem(KEY_LAST_PAGE)));
  toast("Welcome, " + user.name + "!", "ok");
  if (await usesStartingPin(user.username)) {
    openPinForm();
    document.getElementById("pin-error").textContent =
      "You still use the PIN the app came with, which others can look up. Please choose your own.";
  }
});

/** Bring back a remembered sign-in. True when someone is signed in. */
export async function checkSession() {
  await loadStaff();
  const username = await readSession();
  const user = USERS.find((entry) => entry.username === username);
  if (!user || user.disabled) {
    localStorage.removeItem(KEY_SESSION);
    document.getElementById("login-screen").style.display = "flex";
    return false;
  }
  currentUser = user;
  await saveSession(user.username);
  finishAuthUI(user);
  return true;
}
