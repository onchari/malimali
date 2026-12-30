// Changing PINs, and the shop's cloud account.

import { askYesNo } from "../ui/ask.js?build=bd037c5a621a";
import { escapeHtml, jsArg } from "../core/format.js?build=bd037c5a621a";
import { toast } from "../ui/dom.js?build=bd037c5a621a";
import { once } from "../ui/once.js?build=bd037c5a621a";
import { USERS } from "../auth/users.js?build=bd037c5a621a";
import { clearWrongPins, loginWait, noteWrongPin, pinMatches, savePin, usesStartingPin } from "../auth/pins.js?build=bd037c5a621a";
import { currentUser } from "../auth/session.js?build=bd037c5a621a";
import { saveSession } from "../auth/session-seal.js?build=bd037c5a621a";
import { closeUserMenu } from "../auth/user-menu.js?build=bd037c5a621a";
import { signInToCloud, signOutOfCloud, cloudUser } from "../sync/cloud-account.js?build=bd037c5a621a";
import { initFirebase } from "../sync/connection.js?build=bd037c5a621a";

let firstPin = null; // { user, done } while someone replaces a starting PIN

function showPinForm(title, note = "") {
  document.getElementById("pin-title").textContent = title;
  document.getElementById("pin-note").textContent = note;
  document.getElementById("pin-note").hidden = !note;
  document.getElementById("pin-current-field").hidden = !!firstPin;
  for (const id of ["pin-current", "pin-new", "pin-again"]) document.getElementById(id).value = "";
  document.getElementById("pin-error").textContent = "";
  document.getElementById("pin-sheet").classList.toggle("is-first", !!firstPin);
  document.getElementById("pin-sheet").classList.add("open");
}

/** Nobody enters the app with a PIN from the published files: choose one first. */
export function askFirstPin(user, done) {
  firstPin = { user, done };
  showPinForm("Choose your own PIN, " + user.name, "The PIN you just used came with the app, and others can look it up.");
}

/** Open the PIN form for yourself, or for a colleague (super user only). */
export function openPinForm(username = currentUser?.username) {
  const user = USERS.find((entry) => entry.username === username);
  if (!user || !currentUser) return;
  const own = username === currentUser.username;
  if (!own && currentUser.role !== "super") return toast("Only the super user can do this", "err");
  closeUserMenu();
  const sheet = document.getElementById("pin-sheet");
  sheet.dataset.user = username;
  document.getElementById("pin-current-label").textContent = own ? "Your PIN now" : "Your own PIN";
  firstPin = null;
  showPinForm(own ? "Change your PIN" : "New PIN for " + user.name);
}
window.openPinForm = openPinForm;
/** Closing it while a starting PIN is replaced goes back to the sign-in page. */
window.closePinForm = () => {
  firstPin = null;
  document.getElementById("pin-sheet").classList.remove("open");
};

window.savePinForm = once(async function () {
  const value = (id) => document.getElementById(id).value.trim();
  const error = document.getElementById("pin-error");
  try {
    error.textContent = "";
    if (value("pin-new") !== value("pin-again")) throw new Error("The two new PINs are not the same");
    if (firstPin) {
      const { user, done } = firstPin;
      await savePin(user.username, value("pin-new"));
      window.closePinForm();
      return await done();
    }
    const wait = loginWait();
    if (wait) throw new Error("Too many wrong PINs. Try again in " + (wait > 90 ? Math.ceil(wait / 60) + " minutes" : wait + " seconds"));
    if (!(await pinMatches(currentUser, value("pin-current")))) {
      noteWrongPin();
      throw new Error("Your PIN is not correct");
    }
    clearWrongPins();
    if (value("pin-new") === value("pin-current")) throw new Error("Choose a different PIN");
    await savePin(document.getElementById("pin-sheet").dataset.user, value("pin-new"));
    window.closePinForm();
    renderStaff();
    await saveSession(currentUser.username);
    toast("PIN changed. Other phones ask for it after they sync", "ok");
  } catch (problem) {
    error.textContent = problem.message;
  }
});

export async function renderStaff() {
  const list = document.getElementById("staff-list");
  if (!list) return;
  const rows = await Promise.all(
    USERS.map(async (user) => {
      const starting = await usesStartingPin(user.username);
      return `<div class="staff-row"><span><strong>${escapeHtml(user.name)}</strong><small>${escapeHtml(user.roleLabel)}${starting ? ' · <b class="is-owed">still the starting PIN</b>' : ""}</small></span>
        <button type="button" class="settings-btn settings-btn--ghost" data-click="openPinForm(${jsArg(user.username)})">Change PIN</button></div>`;
    }),
  );
  list.innerHTML = rows.join("");
  renderCloudAccount();
}

function renderCloudAccount() {
  const user = cloudUser();
  const status = document.getElementById("cloud-account-status");
  if (!status) return;
  status.textContent = user ? "This phone is signed in as " + user : "This phone is not signed in to the cloud";
  document.getElementById("cloud-account-form").hidden = !!user;
  document.getElementById("cloud-account-out").hidden = !user;
}
window.renderCloudAccount = renderCloudAccount;

window.cloudSignIn = once(async function () {
  try {
    await signInToCloud(
      document.getElementById("cloud-email").value.trim(),
      document.getElementById("cloud-password").value,
    );
    document.getElementById("cloud-password").value = "";
    renderCloudAccount();
    toast("Signed in to the cloud", "ok");
    await initFirebase();
  } catch (error) {
    toast("Could not sign in: " + error.message, "err");
  }
});
window.cloudSignOut = async function () {
  if (!(await askYesNo("Sign this phone out of the cloud? It stops syncing if the cloud requires sign-in."))) return;
  await signOutOfCloud();
  renderCloudAccount();
};
