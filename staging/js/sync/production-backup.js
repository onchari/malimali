// Production JSON backup, validation and restore.

import { askYesNo } from "../ui/ask.js?build=d9bfc86dade7";
import { askText, confirmByTyping, showFormSheet } from "../ui/form-sheet.js?build=d9bfc86dade7";
import { isLocked, lockBackup, unlockBackup } from "./backup-lock.js?build=d9bfc86dade7";
import { requirePermission } from "../auth/access.js?build=d9bfc86dade7";
import {
  _PRODUCTION_JSON_BACKUP_FORMAT,
  _SYNCABLE_STORES,
} from "../core/config.js?build=d9bfc86dade7";
import { _syncUuid } from "../db/sync-clock.js?build=d9bfc86dade7";
import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { _overlay } from "../ui/saving-overlay.js?build=d9bfc86dade7";
import { refreshUI } from "../ui/refresh.js?build=d9bfc86dade7";
import { commit } from "../db/commit.js?build=d9bfc86dade7";
import { RECORD_STORE, putRecord } from "../records/store.js?build=d9bfc86dade7";
import { fbDb, fbReady } from "./state.js?build=d9bfc86dade7";
import { getFirebaseEnv } from "../core/app-environment.js?build=d9bfc86dade7";
import { FIREBASE_ENVIRONMENTS, _authoritativeCopy, _tombstoneFor, fbCol, fbDoc } from "./environment.js?build=d9bfc86dade7";
import { updateSyncDot } from "./status.js?build=d9bfc86dade7";
import { _acquireSyncLease, _releaseSyncLease, _withSyncLock } from "./lock.js?build=d9bfc86dade7";
import { pullFromFirebase } from "./pull.js?build=d9bfc86dade7";
import { _clearLocalSyncForRestore } from "./recovery.js?build=d9bfc86dade7";
import { waitForFbImports } from "./connection.js?build=d9bfc86dade7";

/** When somebody last downloaded a backup, from any phone. */
export const BACKUP_ID = "rec:shop:backup";

function _encodeProductionBackupValue(value) {
  if (value instanceof Date)
    return {
      __malimaliBackupType: "date",
      value: value.toISOString(),
    };
  const Timestamp = window._fbImports && window._fbImports.Timestamp;
  if (Timestamp && value instanceof Timestamp)
    return {
      __malimaliBackupType: "timestamp",
      seconds: value.seconds,
      nanoseconds: value.nanoseconds,
    };
  if (typeof value === "number" && !Number.isFinite(value))
    return {
      __malimaliBackupType: "number",
      value: String(value),
    };
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    typeof value === "number"
  )
    return value;
  if (Array.isArray(value))
    return value.map(_encodeProductionBackupValue);
  if (value && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new Error("Backup contains an unsupported Firestore value.");
    const encoded = {};
    for (const [key, nested] of Object.entries(value)) {
      Object.defineProperty(encoded, key, {
        value: _encodeProductionBackupValue(nested),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    return encoded;
  }
  throw new Error("Backup contains an unsupported Firestore value.");
}

function _decodeProductionBackupValue(value) {
  if (Array.isArray(value)) return value.map(_decodeProductionBackupValue);
  if (!value || typeof value !== "object") return value;
  const keys = Object.keys(value);
  if (
    value.__malimaliBackupType === "date" &&
    keys.length === 2 &&
    keys.includes("value") &&
    typeof value.value === "string"
  ) {
    const date = new Date(value.value);
    if (!Number.isFinite(date.getTime()))
      throw new Error("Backup contains an invalid date value.");
    return date;
  }
  if (
    value.__malimaliBackupType === "timestamp" &&
    keys.length === 3 &&
    Number.isSafeInteger(value.seconds) &&
    Number.isInteger(value.nanoseconds) &&
    value.nanoseconds >= 0 &&
    value.nanoseconds < 1000000000
  ) {
    const Timestamp = window._fbImports && window._fbImports.Timestamp;
    if (!Timestamp)
      throw new Error("Firebase Timestamp support is not available.");
    return new Timestamp(value.seconds, value.nanoseconds);
  }
  if (
    value.__malimaliBackupType === "number" &&
    keys.length === 2 &&
    ["NaN", "Infinity", "-Infinity"].includes(value.value)
  )
    return Number(value.value);

  const decoded = {};
  for (const [key, nested] of Object.entries(value)) {
    Object.defineProperty(decoded, key, {
      value: _decodeProductionBackupValue(nested),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return decoded;
}

function validateProductionJsonBackup(
  backup,
  stores = _SYNCABLE_STORES,
  projectId = "mandela-generals",
) {
  if (!backup || typeof backup !== "object" || Array.isArray(backup))
    throw new Error("The selected file is not a valid Malimali backup.");
  if (
    backup.format !== _PRODUCTION_JSON_BACKUP_FORMAT ||
    backup.formatVersion !== 1
  )
    throw new Error("Unsupported backup file format or version.");
  if (backup.environment !== "production" || backup.projectId !== projectId)
    throw new Error("This file is not a backup for this Production project.");
  if (
    typeof backup.createdAt !== "string" ||
    !Number.isFinite(Date.parse(backup.createdAt))
  )
    throw new Error("The backup file has an invalid creation date.");
  if (
    !backup.collections ||
    typeof backup.collections !== "object" ||
    Array.isArray(backup.collections)
  )
    throw new Error("The backup is missing its collection data.");

  const expectedStores = stores.slice().sort();
  const providedStores = Object.keys(backup.collections).sort();
  // Backups made before version 1.5 have no shared settings.
  const required = expectedStores.filter((store) => store !== "app_settings");
  if (
    required.some((store) => !providedStores.includes(store)) ||
    providedStores.some((store) => !expectedStores.includes(store))
  )
    throw new Error("The backup does not contain the expected collections.");

  const collections = {};
  for (const store of stores) {
    if (store === "app_settings" && !backup.collections[store]) continue;
    const records = backup.collections[store];
    if (!Array.isArray(records))
      throw new Error("Backup collection '" + store + "' is invalid.");
    const seenIds = new Set();
    collections[store] = records.map((record) => {
      if (
        !record ||
        typeof record !== "object" ||
        Array.isArray(record) ||
        typeof record.id !== "string" ||
        !record.id.trim() ||
        record.id.includes("/") ||
        !record.data ||
        typeof record.data !== "object" ||
        Array.isArray(record.data)
      )
        throw new Error("Backup collection '" + store + "' has an invalid record.");
      if (seenIds.has(record.id))
        throw new Error("Backup collection '" + store + "' has duplicate IDs.");
      seenIds.add(record.id);
      const data = _decodeProductionBackupValue(record.data);
      if (
        !data ||
        typeof data !== "object" ||
        Array.isArray(data) ||
        (Object.getPrototypeOf(data) !== Object.prototype &&
          Object.getPrototypeOf(data) !== null)
      )
        throw new Error("Backup collection '" + store + "' has invalid document data.");
      return {
        id: record.id,
        data,
      };
    });
  }
  return { ...backup, collections };
}

function _requireProductionFirebase() {
  if (getFirebaseEnv() !== "production")
    throw new Error("JSON backup and restore are available only in Production.");
  if (!navigator.onLine || !fbReady || !fbDb || !window._fbImports)
    throw new Error("Connect to Production Firebase before continuing.");
}

/** The password for a new backup file, "" for none, or null when cancelled. */
function askBackupPassword() {
  return new Promise((resolve) =>
    showFormSheet({
      title: "Protect the backup",
      note: "The file holds your customers, sales and money. With a password only you can open it. Write the password down: without it nobody can open the file, also not us.",
      button: "Download backup",
      fields: [
        { name: "password", label: "Password", type: "password", max: 100, hint: "At least 8 characters. Leave both empty for a file without a password" },
        { name: "again", label: "Password again", type: "password", max: 100 },
      ],
      async save({ password, again }) {
        if (password !== again) throw new Error("The two passwords are not the same");
        if (password && password.length < 8) throw new Error("Use at least 8 characters");
        resolve(password);
      },
      cancel: () => resolve(null),
    }),
  );
}

async function downloadProductionJsonBackup() {
  if (!requirePermission("cloudTools")) return;
  try {
    _requireProductionFirebase();
    const password = await askBackupPassword();
    if (password === null) return;
    _overlay.show("Downloading Production JSON backup...");
    const backup = await _withSyncLock(async () => {
      if (!(await _acquireSyncLease()))
        throw new Error("Another tab is currently synchronizing.");
      try {
        const { getDocs } = await waitForFbImports();
        const collections = {};
        for (const store of _SYNCABLE_STORES) {
          const snapshot = await getDocs(fbCol(store)).catch((error) => {
            if (store === "app_settings") return { docs: [] };
            throw error;
          });
          collections[store] = snapshot.docs
            .map((document) => ({
              id: document.id,
              data: _encodeProductionBackupValue(document.data()),
            }))
            .sort((a, b) => a.id.localeCompare(b.id));
        }
        return {
          format: _PRODUCTION_JSON_BACKUP_FORMAT,
          formatVersion: 1,
          environment: "production",
          projectId: FIREBASE_ENVIRONMENTS.production.project.projectId,
          createdAt: new Date().toISOString(),
          collections,
        };
      } finally {
        await _releaseSyncLease();
      }
    });
    const file = password ? JSON.stringify(await lockBackup(backup, password)) : JSON.stringify(backup, null, 2);
    const blob = new Blob([file], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      "malimali-production-backup-" +
      backup.createdAt.replace(/[:.]/g, "-") +
      ".json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const total = _SYNCABLE_STORES.reduce(
      (count, store) => count + (backup.collections[store]?.length || 0),
      0,
    );
    await commit([RECORD_STORE], (t) => putRecord(t, { id: BACKUP_ID, at: backup.createdAt, records: total }));
    toast("Backup downloaded (" + total + " records). " + (password ? "It opens only with your password" : "Keep the file private"), "ok");
  } catch (error) {
    console.error("[PRODUCTION JSON BACKUP]", error);
    toast("Backup failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
}
window.downloadProductionJsonBackup = downloadProductionJsonBackup;
window.chooseBackupFile = () => document.getElementById("production-json-restore-file").click();

async function restoreProductionJsonBackup(input) {
  if (!requirePermission("cloudTools")) return;
  if (!input || !input.files || !input.files[0]) return;
  let preflightComplete = false;
  let cloudRestoreStarted = false;
  let cloudReplaced = false;
  try {
    _requireProductionFirebase();
    const file = input.files[0];
    let parsed = JSON.parse(await file.text());
    if (isLocked(parsed)) {
      const password = await askText({ title: "Open the backup", label: "Password", type: "password", button: "Open", note: "The one you chose when you downloaded it." });
      if (password === null) return;
      parsed = await unlockBackup(parsed, password);
    }
    const backup = validateProductionJsonBackup(
      parsed,
      _SYNCABLE_STORES,
      FIREBASE_ENVIRONMENTS.production.project.projectId,
    );
    const total = _SYNCABLE_STORES.reduce(
      (count, store) => count + (backup.collections[store]?.length || 0),
      0,
    );
    if (
      !(await askYesNo(
        "Replace ALL Production Firebase data with this backup?\n\n" +
          total +
          " records will be restored. Cloud records created after the backup " +
          "that are not in the file will be marked deleted on every device.",
      ))
    )
      return;
    if (
      !(await confirmByTyping({
        title: "Replace the live cloud data",
        note: "This changes the data of every phone.",
        word: "RESTORE PRODUCTION",
        button: "Replace it",
      }))
    )
      return;

    _overlay.show("Restoring Production Firebase from JSON...");
    await _withSyncLock(async () => {
      if (!(await _acquireSyncLease()))
        throw new Error("Another tab is currently synchronizing.");
      try {
        const { getDocs, writeBatch } = await waitForFbImports();
        const existingByStore = {};
        for (const store of _SYNCABLE_STORES) {
          if (backup.collections[store]) existingByStore[store] = await getDocs(fbCol(store));
        }
        preflightComplete = true;
        cloudRestoreStarted = true;

        for (const store of _SYNCABLE_STORES) {
          const records = backup.collections[store];
          if (!records) continue;
          const keepIds = new Set(records.map((record) => record.id));
          const rewriteClient = "restore-" + _syncUuid();
          let rewriteCounter = 0;
          const operations = [];
          for (const document of existingByStore[store].docs) {
            if (!keepIds.has(document.id) && !document.data()._syncDeleted)
              operations.push({
                type: "set",
                id: document.id,
                data: _tombstoneFor(document.id, rewriteClient, rewriteCounter++),
              });
          }
          for (const record of records)
            operations.push({
              type: "set",
              id: record.id,
              data: _authoritativeCopy(record.data, rewriteClient, rewriteCounter++),
            });

          let batch = writeBatch(fbDb);
          let pending = 0;
          for (const operation of operations) {
            if (operation.type === "delete")
              batch.delete(fbDoc(store, operation.id));
            else batch.set(fbDoc(store, operation.id), operation.data);
            pending++;
            if (pending === 400) {
              await batch.commit();
              batch = writeBatch(fbDb);
              pending = 0;
            }
          }
          if (pending) await batch.commit();
        }
        cloudReplaced = true;
      } finally {
        try {
          if (cloudRestoreStarted) await _clearLocalSyncForRestore();
        } finally {
          await _releaseSyncLease();
        }
      }
    });

    try {
      await pullFromFirebase(true, { full: true });
      await refreshUI({ sync: false });
      await updateSyncDot();
    } catch (refreshError) {
      console.error("[PRODUCTION JSON LOCAL REFRESH]", refreshError);
      toast(
        "Production Firebase was restored, but this device could not reload it: " +
          refreshError.message,
        "err",
      );
      return;
    }
    toast(
      "Production Firebase restored from JSON (" + total + " records)",
      "ok",
    );
  } catch (error) {
    console.error("[PRODUCTION JSON RESTORE]", error);
    if (preflightComplete && cloudRestoreStarted) {
      let refreshMessage = "";
      try {
        await pullFromFirebase(true, { full: true });
        await refreshUI({ sync: false });
      } catch (refreshError) {
        console.error("[PRODUCTION JSON RECOVERY]", refreshError);
        refreshMessage =
          " Local refresh also failed: " + refreshError.message + ".";
      }
      toast(
        (cloudReplaced
          ? "Firebase restore finished, but a subsequent step failed: "
          : "Restore stopped after cloud changes began; Production may be partially replaced: ") +
          error.message +
          refreshMessage,
        "err",
      );
    } else {
      toast("Restore failed: " + error.message, "err");
    }
  } finally {
    _overlay.hide();
    input.value = "";
  }
}
window.restoreProductionJsonBackup = restoreProductionJsonBackup;
