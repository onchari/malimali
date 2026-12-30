// Takes the shop off a phone that is sold, given back or used by someone who
// left. Signing out alone keeps the records on the phone for the next person.

import { KEY_LEFT } from "../core/config.js?build=8a9d7e993974";
import { currentUser } from "../auth/session.js?build=8a9d7e993974";
import { closeProfileSheet } from "../auth/user-menu.js?build=8a9d7e993974";
import { DB_NAME, db } from "../db/connection.js?build=8a9d7e993974";
import { askManager } from "../sales/approval.js?build=8a9d7e993974";
import { cloudUser, signOutOfCloud } from "../sync/cloud-account.js?build=8a9d7e993974";
import { stopLive } from "../sync/live.js?build=8a9d7e993974";
import { stopSyncTimers } from "../sync/triggers.js?build=8a9d7e993974";
import { confirmByTyping } from "../ui/form-sheet.js?build=8a9d7e993974";
import { once } from "../ui/once.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { mayEmptyPhone } from "./data-reset.js?build=8a9d7e993974";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=8a9d7e993974";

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
