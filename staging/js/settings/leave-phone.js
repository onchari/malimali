// Takes the shop off a phone that is sold, given back or used by someone who
// left. Signing out alone keeps the records on the phone for the next person.

import { KEY_LEFT } from "../core/config.js?build=d9bfc86dade7";
import { currentUser } from "../auth/session.js?build=d9bfc86dade7";
import { closeProfileSheet } from "../auth/user-menu.js?build=d9bfc86dade7";
import { DB_NAME, db } from "../db/connection.js?build=d9bfc86dade7";
import { askManager } from "../sales/approval.js?build=d9bfc86dade7";
import { cloudUser, signOutOfCloud } from "../sync/cloud-account.js?build=d9bfc86dade7";
import { stopLive } from "../sync/live.js?build=d9bfc86dade7";
import { stopSyncTimers } from "../sync/triggers.js?build=d9bfc86dade7";
import { confirmByTyping } from "../ui/form-sheet.js?build=d9bfc86dade7";
import { once } from "../ui/once.js?build=d9bfc86dade7";
import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { mayEmptyPhone } from "./data-reset.js?build=d9bfc86dade7";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=d9bfc86dade7";

const deleteDatabase = (name) =>
  new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close the app's other tabs first"));
  });

window.removeShopFromPhone = once(async function () {
  if (!currentUser || !(await mayEmptyPhone())) return;
  closeProfileSheet();
  if (currentUser.role !== "super" && !(await askManager("Removing the shop from this phone", (user) => user.role === "super"))) return;
  const agreed = await confirmByTyping({
    title: "Remove the shop from this phone",
    note: "All records, photos and the cloud sign-in are deleted from this phone. The cloud and other phones keep everything. To use this phone again, connect it with the shop's email and password.",
    word: "REMOVE",
    button: "Remove from this phone",
  });
  if (!agreed) return;
  try {
    stopSyncTimers();
    stopLive();
    if (cloudUser()) await signOutOfCloud();
    db.close();
    await deleteDatabase(DB_NAME);
    localStorage.clear();
    localStorage.setItem(KEY_LEFT, "1"); // Nothing is downloaded again until somebody connects the phone.
    location.reload();
  } catch (error) {
    console.error("[leave-phone]", error);
    toast("Not everything was removed: " + error.message, "err");
  }
});
