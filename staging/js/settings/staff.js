// Changing PINs, and the shop's cloud account.

import { escapeHtml } from "../core/format.js";
import { toast } from "../ui/dom.js";
import { once } from "../ui/once.js";
import { USERS } from "../auth/users.js";
import { pinMatches, savePin, usesStartingPin } from "../auth/pins.js";
import { currentUser } from "../auth/session.js";
import { closeUserMenu } from "../auth/user-menu.js";
import { signInToCloud, signOutOfCloud, cloudUser } from "../sync/cloud-account.js";
import { initFirebase } from "../sync/connection.js";

/** Open the PIN form for yourself, or for a colleague (super user only). */
export function openPinForm(username = currentUser?.username) {
  const user = USERS.find((entry) => entry.username === username);
  if (!user || !currentUser) return;
  const own = username === currentUser.username;
  if (!own && currentUser.role !== "super") return toast("Only the super user can do this", "err");
  closeUserMenu();
  const sheet = document.getElementById("pin-sheet");
  sheet.dataset.user = username;
  document.getElementById("pin-title").textContent = own ? "Change your PIN" : "New PIN for " + user.name;
  document.getElementById("pin-current-label").textContent = own ? "Your PIN now" : "Your own PIN";
  for (const id of ["pin-current", "pin-new", "pin-again"]) document.getElementById(id).value = "";
  document.getElementById("pin-error").textContent = "";
  sheet.classList.add("open");
}
window.openPinForm = openPinForm;
window.closePinForm = () => document.getElementById("pin-sheet").classList.remove("open");

window.savePinForm = once(async function () {
  const value = (id) => document.getElementById(id).value.trim();
  const error = document.getElementById("pin-error");
  try {
    error.textContent = "";
    if (!(await pinMatches(currentUser, value("pin-current")))) throw new Error("Your PIN is not correct");
    if (value("pin-new") !== value("pin-again")) throw new Error("The two new PINs are not the same");
    if (value("pin-new") === value("pin-current")) throw new Error("Choose a different PIN");
    await savePin(document.getElementById("pin-sheet").dataset.user, value("pin-new"));
    window.closePinForm();
    renderStaff();
    toast("PIN changed. Other phones use it after they sync", "ok");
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
        <button type="button" class="settings-btn settings-btn--ghost" onclick="openPinForm('${escapeHtml(user.username)}')">Change PIN</button></div>`;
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
  if (!confirm("Sign this phone out of the cloud? It stops syncing if the cloud requires sign-in.")) return;
  await signOutOfCloud();
  renderCloudAccount();
};
