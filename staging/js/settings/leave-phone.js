// Takes the shop off a phone that is sold, given back or used by someone who
// left. Signing out alone keeps the records on the phone for the next person.

import { KEY_LEFT } from "../core/config.js";
import { currentUser } from "../auth/session.js";
import { closeProfileSheet } from "../auth/user-menu.js";
import { DB_NAME, db } from "../db/connection.js";
import { askManager } from "../sales/approval.js";
import { cloudUser, signOutOfCloud } from "../sync/cloud-account.js";
import { stopLive } from "../sync/live.js";
import { stopSyncTimers } from "../sync/triggers.js";
import { confirmByTyping } from "../ui/form-sheet.js";
import { once } from "../ui/once.js";
import { toast } from "../ui/dom.js";
import { mayEmptyPhone } from "./data-reset.js";
import { phoneStorage as localStorage } from "../core/phone-storage.js";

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
