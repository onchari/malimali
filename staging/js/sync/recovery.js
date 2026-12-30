// Restores local data from the cloud and rebuilds the queue.

import { askYesNo } from "../ui/ask.js?build=80e509788720";
import { requirePermission } from "../auth/access.js?build=80e509788720";
import {
  KEY_DELETED_FIN,
  KEY_DELETED_SALE,
  _SYNCABLE_STORES,
} from "../core/config.js?build=80e509788720";
import { db } from "../db/connection.js?build=80e509788720";
import { setSyncClock } from "../db/sync-clock.js?build=80e509788720";
import { dbAll, dbPut } from "../db/store.js?build=80e509788720";
import { toast } from "../ui/dom.js?build=80e509788720";
import { confirmByTyping } from "../ui/form-sheet.js?build=80e509788720";
import { refreshUI } from "../ui/refresh.js?build=80e509788720";
import { fbCol } from "./environment.js?build=80e509788720";
import { fbDb, fbReady, setLastSyncError, setPushFailCount } from "./state.js?build=80e509788720";
import { updateSyncDot } from "./status.js?build=80e509788720";
import { _withSyncLease, _withSyncLock } from "./lock.js?build=80e509788720";
import { _queueSync } from "./queue.js?build=80e509788720";
import { pullFromFirebase } from "./pull.js?build=80e509788720";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=80e509788720";

export async function _clearLocalSyncForRestore() {
  const stores = _SYNCABLE_STORES.filter((store) =>
    db.objectStoreNames.contains(store),
  ).concat(
    ["sync_queue"].filter((store) => db.objectStoreNames.contains(store)),
  );
  const transactionStores = stores.concat(
    ["sync_meta"].filter((store) =>
      db.objectStoreNames.contains(store),
    ),
  );
  await new Promise((resolve, reject) => {
    const tx = db.transaction(transactionStores, "readwrite");
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Local restore was aborted."));
    for (const name of stores) {
      const store = tx.objectStore(name);
      if (name !== "app_settings") {
        store.clear();
        continue;
      }
      // Without the PINs the published starting PINs would work again.
      store.get("pins").onsuccess = ({ target }) => {
        store.clear();
        if (target.result) store.put(target.result);
      };
    }
    if (db.objectStoreNames.contains("sync_meta")) {
      const meta = tx.objectStore("sync_meta");
      const kept = [];
      for (const key of ["lease", "session_key", "cloud_token", "stock_base_v2"])
        meta.get(key).onsuccess = (event) => {
          if (event.target.result) kept.push(event.target.result);
          if (key !== "stock_base_v2") return;
          meta.clear();
          kept.forEach((record) => meta.put(record));
        };
    }
  });
  setSyncClock(0);
  setLastSyncError(null);
  setPushFailCount(0);
  localStorage.removeItem(KEY_DELETED_SALE);
  localStorage.removeItem(KEY_DELETED_FIN);
}

/**
 * Destructive recovery: discard syncable local data and restore the latest
 * cloud snapshot. This intentionally bypasses the outbox so the restore
 * cannot upload deletes back to Firebase.
 */
async function syncRestoreFromCloud(silent = false) {
  if (!fbReady || !fbDb || !navigator.onLine)
    throw new Error("Firebase is not connected");
  await _withSyncLock(() =>
    _withSyncLease(async (assertLease) => {
      // Make sure the cloud answers and has something before emptying this phone.
      const { getDocs, limit, query } = window._fbImports;
      const sample = await getDocs(query(fbCol("items"), limit(1)));
      if (!sample.docs.length)
        throw new Error("The cloud has no items, so this phone's data was kept");
      await _clearLocalSyncForRestore();
      assertLease();
      await pullFromFirebase(true, {
        full: true,
        lockHeld: true,
        assertLease,
      });
      assertLease();
      await refreshUI({ sync: false });
      await updateSyncDot();
    }),
  );
  if (!silent) toast("Local data restored from cloud ✓", "ok");
}
window.syncRestoreFromCloud = syncRestoreFromCloud;

async function restoreLocalFromCloud() {
  if (!requirePermission("cloudTools")) return;
  const waiting = (await dbAll("sync_queue")).length + (await dbAll("sync_dead_letters")).length;
  const agreed = waiting
    ? await confirmByTyping({
        title: "Replace this phone's data",
        note: waiting + " change(s) on this phone were NOT uploaded and will be lost for good. Cancel and sync first if you can.",
        word: "REPLACE",
        button: "Replace",
      })
    : (await askYesNo("Replace this phone's data with the latest cloud copy? All changes on this phone have been uploaded."));
  if (!agreed) return;
  try {
    await syncRestoreFromCloud(false);
  } catch (e) {
    toast("Restore failed: " + e.message, "err");
  }
}
window.restoreLocalFromCloud = restoreLocalFromCloud;

export function _consumeCloudClearRemoval(store, documentId) {
  const suppressed = window._cloudClearSuppressedDocs;
  return (
    !!suppressed &&
    typeof suppressed.delete === "function" &&
    suppressed.delete(String(store) + ":" + String(documentId))
  );
}

/** Recreate pending outbox entries from local records without changing data. */
async function syncRebuildOutbox(silent = false) {
  if (!requirePermission("cloudTools")) return;
  const stores = _SYNCABLE_STORES.filter((s) =>
    db.objectStoreNames.contains(s),
  );
  let queued = 0;
  for (const store of stores) {
    for (const record of await dbAll(store)) {
      if (!record.fbId || !record._syncVersion || !record._syncMutationId) {
        // Re-enter the normal atomic write path so the repaired identity and
        // version are durable in both the record and the outbox.
        await dbPut(store, record);
      } else {
        await _queueSync(store, record, "upsert");
      }
      queued++;
    }
  }
  if (!silent) toast("Queued " + queued + " local record(s) for recovery", "");
  updateSyncDot();
  return queued;
}
window.syncRebuildOutbox = syncRebuildOutbox;
