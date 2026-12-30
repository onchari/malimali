// Login, session restore and logout.

import { askYesNo, refuseQuestion } from "../ui/ask.js?build=3d98d81207b7";
import { drawSidebar } from "../records/pages.js?build=3d98d81207b7";
import { loadStaff } from "./staff-accounts.js?build=3d98d81207b7";
import { askFirstPin } from "../settings/staff.js?build=3d98d81207b7";
import { signInToCloud } from "../sync/cloud-account.js?build=3d98d81207b7";
import { initFirebase } from "../sync/connection.js?build=3d98d81207b7";
import { hasShopData } from "../sync/meta.js?build=3d98d81207b7";
import { readSession, saveSession } from "./session-seal.js?build=3d98d81207b7";
import {
  clearWrongPins,
  loginWait,
  noteWrongPin,
  pinMatches,
  pinSetAt,
  pinStillValid,
  usePin,
  usesStartingPin,
} from "./pins.js?build=3d98d81207b7";
import { escapeHtml } from "../core/format.js?build=3d98d81207b7";
import { once } from "../ui/once.js?build=3d98d81207b7";
import { KEY_LAST_PAGE, KEY_LEFT, KEY_SESSION } from "../core/config.js?build=3d98d81207b7";
import { toast } from "../ui/dom.js?build=3d98d81207b7";
import { startTrail } from "../ui/back-button.js?build=3d98d81207b7";
import { _origShowPage, restoreLastView } from "../ui/navigation.js?build=3d98d81207b7";
import { setActiveInventoryTab } from "../inventory/navigation.js?build=3d98d81207b7";
import { clearDayTabLocks } from "../day/business-day.js?build=3d98d81207b7";
import { tidySettingsPage } from "../settings/tabs.js?build=3d98d81207b7";
import { can, permissionsOf, resolveLandingPage, userCanAccessNav } from "./access.js?build=3d98d81207b7";
import { USERS } from "./users.js?build=3d98d81207b7";
import { bootstrapAppData, waitForAppDb } from "../app/bootstrap.js?build=3d98d81207b7";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=3d98d81207b7";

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
  // Each person has their own cart.
  window.restoreSalesCartDraft?.().catch((error) => console.warn("[cart] not restored:", error.message));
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
  // Elements marked cost-only show what the shop paid or earned.
  document.body.classList.toggle("hide-costs", !can("seeCost", user));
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

export async function confirmLogout() {
  if (await askYesNo("Sign out of Mandela General Stores?")) {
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
  if (!(await pinStillValid(currentUser.username))) return lockApp("The PIN was changed. Enter the new one to go on");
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
  if (localStorage.getItem(KEY_LEFT)) {
    document.getElementById("login-setup").open = true;
    return showLoginError("The shop was removed from this phone. Connect it below to use it again");
  }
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
  if (await usesStartingPin(user.username)) {
    // The PINs of this shop may not have reached this phone yet, and choosing
    // one now would replace the PIN this person already uses elsewhere.
    if (!(await hasShopData())) {
      document.getElementById("login-setup").open = navigator.onLine;
      return showLoginError(
        navigator.onLine
          ? "This phone is still getting the shop's data. Wait a minute and try again, or connect it below"
          : "Connect this phone to the internet first, so it gets the shop's data and PINs",
      );
    }
    pinField.value = "";
    document.getElementById("login-error").style.display = "none";
    return askFirstPin(user, () => enterApp(user));
  }
  pinField.value = "";
  await enterApp(user);
});

let lockedUser = null; // whose page waits behind the sign-in page

/** Cover the app with the sign-in page. The page behind it stays as it was. */
export function lockApp(why = "Locked, because nobody used the app for a while. Enter your PIN to go on") {
  if (!currentUser) return;
  refuseQuestion(); // A question stays above everything, so the PIN could not be typed.
  lockedUser = currentUser;
  currentUser = null;
  localStorage.removeItem(KEY_SESSION);
  coverApp(true);
  document.getElementById("login-user").value = lockedUser.username;
  document.getElementById("login-screen").style.display = "flex";
  showLoginError(why);
}

/** Nothing behind the sign-in page can be reached, also not with the keyboard. */
function coverApp(covered) {
  document.body.toggleAttribute("data-locked", covered);
  for (const element of document.body.children) if (!["login-screen", "pin-sheet", "toast"].includes(element.id)) element.inert = covered;
}

async function enterApp(user) {
  usePin(user.username, await pinSetAt(user.username));
  clearWrongPins();
  document.getElementById("login-error").style.display = "none";
  if (lockedUser) {
    const same = lockedUser.username === user.username;
    lockedUser = null;
    await saveSession(user.username);
    // Somebody else starts from a clean page, not from the one left open.
    if (!same) return location.reload();
    currentUser = user;
    coverApp(false);
    document.getElementById("login-screen").style.display = "none";
    return;
  }
  currentUser = user;
  await saveSession(user.username);
  await bootstrapAppData();
  finishAuthUI(user);
  restoreLastView();
  _origShowPage(resolveLandingPage(user, localStorage.getItem(KEY_LAST_PAGE)));
  startTrail(resolveLandingPage(user, localStorage.getItem(KEY_LAST_PAGE)));
  toast("Welcome, " + user.name + "!", "ok");
}

/** A phone that never synced needs the shop's cloud account before anyone can sign in. */
window.connectNewPhone = once(async function () {
  const value = (id) => document.getElementById(id).value;
  try {
    await waitForAppDb();
    if (localStorage.getItem(KEY_LEFT)) {
      localStorage.removeItem(KEY_LEFT);
      await initFirebase();
    }
    await signInToCloud(value("setup-email").trim(), value("setup-password"));
    document.getElementById("setup-password").value = "";
    showLoginError("Connected. Getting the shop's data...");
    await initFirebase();
    showLoginError((await hasShopData()) ? "This phone is ready. Sign in with your own PIN" : "The shop's data did not arrive. Check the internet and try again");
  } catch (error) {
    showLoginError("Not connected: " + error.message);
  }
});

/** Bring back a remembered sign-in. True when someone is signed in. */
export async function checkSession() {
  await loadStaff();
  const username = await readSession();
  const user = USERS.find((entry) => entry.username === username);
  if (!user || user.disabled || (await usesStartingPin(user.username))) {
    localStorage.removeItem(KEY_SESSION);
    document.getElementById("login-screen").style.display = "flex";
    return false;
  }
  currentUser = user;
  usePin(user.username, await pinSetAt(user.username));
  await saveSession(user.username);
  finishAuthUI(user);
  return true;
}
