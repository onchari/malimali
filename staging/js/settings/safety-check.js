// Safety check: what still leaves the shop's money or records unprotected, with
// a button that fixes each point. For the super user.

import { escapeHtml, fmtN } from "../core/format.js?build=80e509788720";
import { dbAll } from "../db/store.js?build=80e509788720";
import { USERS } from "../auth/users.js?build=80e509788720";
import { usesStartingPin } from "../auth/pins.js?build=80e509788720";
import { getRecord } from "../records/store.js?build=80e509788720";
import { discountLimits } from "../sales/approval.js?build=80e509788720";
import { cloudUser } from "../sync/cloud-account.js?build=80e509788720";
import { cloudProject, fbColName, hasCloud } from "../sync/environment.js?build=80e509788720";
import { BACKUP_ID } from "../sync/production-backup.js?build=80e509788720";
import { fbReady } from "../sync/state.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { showModule } from "../records/pages.js?build=80e509788720";

const BACKUP_EVERY = 7; // days
const people = (users) => users.map((user) => user.name).join(", ");

/** Can a stranger read the shop's cloud data? true, false, or null when it could not be asked. */
export async function cloudIsOpen() {
  const project = cloudProject();
  if (!project || !navigator.onLine) return null;
  // Asks for one record without the shop's sign-in, as anybody on the internet could.
  const answer = await fetch(
    `https://firestore.googleapis.com/v1/projects/${project.projectId}/databases/(default)/documents/${fbColName("sales")}?pageSize=1&mask.fieldPaths=none&key=${project.apiKey}`,
    { credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(8000) },
  ).catch(() => null);
  if (answer?.ok) return true;
  return answer?.status === 401 || answer?.status === 403 ? false : null;
}

/** [{ ok, title, note, button, call }]. Points that need work come first. */
export async function safetyPoints() {
  const points = [];
  const point = (ok, title, note, button = "", call = "") => points.push({ ok, title, note, button: ok ? "" : button, call });

  const starting = [];
  for (const user of USERS) if (!user.disabled && (await usesStartingPin(user.username))) starting.push(user);
  point(
    !starting.length,
    starting.length ? "Starting PINs are still in use" : "Everyone has their own PIN",
    starting.length ? people(starting) + ": anyone can look these PINs up. Set a new one, or disable people who left." : "No PIN from the published files works.",
    "Open Staff",
    "openModule('staff')",
  );

  if (hasCloud()) {
    const signedIn = !!cloudUser();
    const open = await cloudIsOpen();
    if (open !== null)
      point(
        !open,
        open ? "Anyone on the internet can read the shop's cloud data" : "The cloud refuses strangers",
        open
          ? "The app just read a record without signing in. Sign in every phone under Cloud account first, then ask the person who set up the app to publish the closing rules."
          : "The app just tried to read a record without signing in, and was refused.",
        "Cloud account",
        "showPage('settings'); showSettingsTab('general')",
      );
    point(
      signedIn,
      signedIn ? "This phone is signed in to the cloud account" : fbReady ? "This phone is not signed in to the cloud account" : "The cloud was not checked",
      signedIn
        ? ""
        : fbReady
          ? "It syncs without signing in, so others could too. It stops syncing when the closing rules are published, unless it is signed in."
          : "Connect to the internet and open this page again.",
      "Cloud account",
      "showPage('settings'); showSettingsTab('general')",
    );
    const waiting = (await dbAll("sync_queue")).filter((entry) => entry.status !== "done").length;
    point(!waiting, waiting ? fmtN(waiting) + (waiting === 1 ? " change is" : " changes are") + " only on this phone" : "Everything on this phone is uploaded", waiting ? "They are lost if the phone breaks before it syncs." : "", "Sync now", "runForceSync()");
    const backup = await getRecord(BACKUP_ID);
    const days = backup ? Math.floor((Date.now() - Date.parse(backup.at)) / 86400000) : null;
    point(
      days != null && days < BACKUP_EVERY,
      days == null ? "No backup was downloaded yet" : days === 0 ? "Last backup: today" : "Last backup: " + fmtN(days) + (days === 1 ? " day ago" : " days ago"),
      "Download one every week and keep it private. It holds customers and money.",
      "Download backup",
      "backUpNow()",
    );
  }

  const limits = await discountLimits();
  const open = ["clerk", "user"].filter((role) => limits[role] == null || limits[role] === "");
  point(!open.length, open.length ? "Some discounts have no limit" : "Discounts are limited for every role", open.length ? "Staff can give any discount without asking a manager." : "", "Set limits", "openModule('permissions')");

  const kept = await navigator.storage?.persisted?.().catch(() => false);
  point(!!kept, kept ? "The browser keeps this phone's data" : "The browser may delete this phone's data", kept ? "It is not removed when the phone is full." : "This can happen when the phone is full. Install the app on the home screen, then ask again.", "Ask again", "keepPhoneData()");
  return points.sort((a, b) => a.ok - b.ok);
}

export async function renderSafetyCheck(box) {
  const points = await safetyPoints();
  const open = points.filter((entry) => !entry.ok).length;
  box.innerHTML = `<section class="card"><h2 class="card-title">${open ? fmtN(open) + (open === 1 ? " thing" : " things") + " to fix" : "Nothing to fix"}</h2>${points
    .map(
      (entry) => `<div class="list-row safety-row"><i class="fa-solid fa-${entry.ok ? "circle-check is-ok" : "triangle-exclamation is-bad"}" aria-hidden="true"></i>
        <span class="list-main"><strong>${escapeHtml(entry.title)}</strong><small>${escapeHtml(entry.note)}</small></span>${entry.button ? `<button type="button" class="btn btn-tonal" data-click="${escapeHtml(entry.call)}">${escapeHtml(entry.button)}</button>` : ""}</div>`,
    )
    .join("")}</section>`;
}

Object.assign(window, {
  async backUpNow() {
    await window.downloadProductionJsonBackup();
    await showModule();
  },
  async keepPhoneData() {
    const kept = await navigator.storage?.persist?.();
    toast(kept ? "The browser now keeps this phone's data" : "The browser said no. Install the app on the home screen first", kept ? "ok" : "err");
    await showModule();
  },
});
