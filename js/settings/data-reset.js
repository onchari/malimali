// Clears or rebuilds local and cloud data.

import { askYesNo } from "../ui/ask.js";
import { requirePermission } from "../auth/access.js";
import {
  APP_VERSION,
  DEV_SEED_DATA_VERSION,
  DEV_SEED_STATE_KEY,
  KEY_SESSION,
  KEY_SHOE_GROUPS,
  _DATA_STORES,
  _FB_COLLECTIONS,
  _devSeedReleaseId,
} from "../core/config.js";
import { DB_NAME, db } from "../db/connection.js";
import { dbAll, dbGet, dbPut } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { confirmByTyping } from "../ui/form-sheet.js";
import { updateHeader } from "../ui/refresh.js";
import { clearAllPhotoCache } from "../photos/photo-store.js";
import {
  allItems,
  setAllItems,
  setTypes,
  activeItems,
} from "../inventory/catalog-state.js";
import { enrichShoeItems } from "../inventory/shoe-sizes.js";
import { loadTypes } from "../inventory/category-store.js";
import { renderList } from "../inventory/stock-list.js";
import { renderSellPage } from "../sales/sell-page.js";
import { renderDashboard } from "../reports/dashboard.js";
import { setActiveDay } from "../day/business-day.js";
import { renderDayState } from "../day/reconciliation.js";
import { fbDb, fbReady } from "../sync/state.js";
import { getFirebaseEnv } from "../core/app-environment.js";
import { fbCol, fbDoc, hasCloud } from "../sync/environment.js";
import { updateSyncDot } from "../sync/status.js";
import { _withSyncLease, _withSyncLock } from "../sync/lock.js";
import { waitForFbImports } from "../sync/connection.js";
import { swRegistration } from "../pwa/service-worker.js";
import { phoneStorage as localStorage } from "../core/phone-storage.js";

// ═══════════════════════════════════════════════════════════════
// FULL SCHEMA REBUILD - clears the LOCAL database only and recreates
// it clean. Cloud data (Firebase) is left untouched on purpose, so a
// corrupted local database can always be recovered afterward with
// "Pull cloud to local" in Settings. Only accessible to Super User.
// ═══════════════════════════════════════════════════════════════
async function resetAndRebuildDB() {
  if (!requirePermission("cloudTools")) return;
  if (getFirebaseEnv() === "development") {
    toast(
      "Development reset is disabled: use Rebuild with sample data, which preserves sales.",
      "err",
    );
    return;
  }
  if (!(await mayEmptyPhone())) return;
  if (
    !(await confirmByTyping({
      title: "Rebuild this phone's database",
      note: "Everything on this phone is removed: items, sales, money and days. The cloud is not touched, so use Pull cloud to local afterwards to get it back.",
      word: "RESET",
      button: "Rebuild",
    }))
  )
    return;

  try {
    toast("Rebuilding database...", "");

    // 1. Clear all local IndexedDB data stores (cloud data is untouched)
    await _clearIndexedDbStores();
    console.log("[DB] All local stores cleared");

    // 2. Reset in-memory state
    setAllItems([]);
    setActiveDay(null);
    setTypes([]);

    // 3. Clear relevant localStorage keys (keep session + prefs)
    const keep = {
      [KEY_SESSION]: localStorage.getItem(KEY_SESSION),
      [KEY_SHOE_GROUPS]: localStorage.getItem(KEY_SHOE_GROUPS),
    };
    localStorage.clear();
    Object.entries(keep).forEach(([k, v]) => v && localStorage.setItem(k, v));
    _clearAllDayReconKeys();

    // 4. Reload default types and re-render
    await loadTypes();
    renderList();
    renderDashboard();
    updateHeader();

    toast("Database rebuilt clean - fresh start!", "ok");
  } catch (e) {
    toast("Error: Rebuild failed: " + e.message, "err");
    console.error("[DB]", e);
  }
}
window.resetAndRebuildDB = resetAndRebuildDB;

async function resetAllData() {
  if (!requirePermission("cloudTools")) return;
  if (getFirebaseEnv() === "development") {
    toast(
      "Development sales data is protected. Use Rebuild with sample data to preserve existing sales.",
      "err",
    );
    return;
  }
  const cloud = hasCloud();
  if (cloud && !(fbReady && fbDb && navigator.onLine))
    return toast("Connect to the cloud first. Nothing was deleted", "err");
  if (
    !(await confirmByTyping({
      title: "Delete everything, on this phone and in the cloud",
      note: "All stock, sales, money, days, customers and lists are deleted for every phone. This cannot be undone. Download a backup first.",
      word: "DELETE EVERYTHING",
      button: "Delete everything",
    }))
  )
    return;

  try {
    // The cloud first: if it fails, this phone still has its records.
    if (cloud) {
      toast("Clearing the cloud...", "");
      await _deleteFirebaseCollections(_FB_COLLECTIONS);
    }
    await _clearIndexedDbStores();

    // ── 3. Reset in-memory state ──────────────────────────────────
    setAllItems([]);
    setActiveDay(null);
    clearAllPhotoCache();

    // ── 4. Reset localStorage (keep session + preferences) ───────
    const keep = {
      [KEY_SESSION]: localStorage.getItem(KEY_SESSION),
      [KEY_SHOE_GROUPS]: localStorage.getItem(KEY_SHOE_GROUPS),
    };
    localStorage.clear();
    Object.entries(keep).forEach(([k, v]) => {
      if (v) localStorage.setItem(k, v);
    });
    _clearAllDayReconKeys();

    // ── 5. Reload default types + refresh UI ─────────────────────
    await loadTypes();
    renderList();
    renderDashboard();
    updateHeader();
    renderSellPage();

    toast("All data cleared - fresh start!", "ok");
    console.log("[RESET] Complete");
  } catch (e) {
    toast("Error: Reset failed: " + e.message, "err");
    console.error("[RESET] Error:", e);
  }
}

export function _clearAllDayReconKeys() {
  const remove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith("mgs_recon_")) remove.push(k);
  }
  for (const key of remove) localStorage.removeItem(key);
}

/** Empties the database but keeps the staff PINs, so the published starting PINs never work again. */
async function _clearIndexedDbStores() {
  const pins = db.objectStoreNames.contains("app_settings") ? await dbGet("app_settings", "pins") : null;
  const signIn = [await dbGet("sync_meta", "session_key"), await dbGet("sync_meta", "cloud_token")];
  const stores = _DATA_STORES.filter((s) => db.objectStoreNames.contains(s));
  await new Promise((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    tx.onerror = (e) => reject(e.target.error);
    tx.oncomplete = () => resolve();
    stores.forEach((s) => tx.objectStore(s).clear());
    if (pins) tx.objectStore("app_settings").put(pins);
    for (const record of signIn) if (record) tx.objectStore("sync_meta").put(record);
  });
  setAllItems([]);
  setActiveDay(null);
  setTypes([]);
  clearAllPhotoCache();
}

async function _refreshAppAfterDataChange() {
  await loadTypes();
  setAllItems(await activeItems());
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  try {
    renderDayState();
  } catch (_) {
    /* intentionally ignored */
  }
  try {
    renderSellPage();
  } catch (_) {
    /* intentionally ignored */
  }
  updateHeader();
}

async function _deleteFirebaseCollections(cols) {
  if (!fbReady || !fbDb) return;
  await _withSyncLock(() =>
    _withSyncLease(async (assertLease) => {
      const { getDocs, writeBatch } = await waitForFbImports();
      const suppressed =
        window._cloudClearSuppressedDocs ||
        (window._cloudClearSuppressedDocs = new Set());
      window._cloudClearInProgress = true;
      try {
        for (const col of cols) {
          assertLease();
          const snap = await getDocs(fbCol(col));
          assertLease();
          if (snap.empty) continue;
          let batch = writeBatch(fbDb);
          let n = 0;
          for (const d of snap.docs) {
            assertLease();
            suppressed.add(String(col) + ":" + String(d.id));
            batch.delete(fbDoc(col, d.id));
            if (++n % 400 === 0) {
              await batch.commit();
              assertLease();
              batch = writeBatch(fbDb);
              n = 0;
            }
          }
          if (n > 0) {
            await batch.commit();
            assertLease();
          }
        }
      } finally {
        window._cloudClearInProgress = false;
        if (window._cloudClearSuppressionTimer)
          clearTimeout(window._cloudClearSuppressionTimer);
        if (suppressed.size) {
          window._cloudClearSuppressionTimer = setTimeout(() => {
            if (window._cloudClearSuppressedDocs === suppressed)
              suppressed.clear();
            window._cloudClearSuppressionTimer = null;
          }, 60000);
        } else {
          window._cloudClearSuppressionTimer = null;
        }
      }
    }),
  );
}

/** A phone with changes that are nowhere else must not be emptied. */
export async function mayEmptyPhone() {
  if (!hasCloud()) return true;
  const waiting = (await dbAll("sync_queue")).filter((entry) => entry.status !== "done").length + (await dbAll("sync_dead_letters")).length;
  if (!waiting) return true;
  toast(waiting + (waiting === 1 ? " change was" : " changes were") + " not uploaded yet and would be lost. Sync first", "err");
  return false;
}

async function clearLocalData(expectedEnvironment = "") {
  if (!requirePermission("cloudTools") || !(await mayEmptyPhone())) return;
  const environment = getFirebaseEnv();
  if (
    (expectedEnvironment && environment !== expectedEnvironment) ||
    (environment === "development" && !DB_NAME.endsWith("_dev")) ||
    (environment === "staging" && !DB_NAME.endsWith("_staging"))
  ) {
    toast("The selected environment and local database do not match", "err");
    return;
  }
  const label =
    environment === "development"
      ? "Development"
      : environment === "staging"
        ? "Staging"
        : "";
  if (
    !(await confirmByTyping({
      title: label ? "Clear local " + label + " data" : "Empty this phone",
      note:
        environment === "development"
          ? "Only this device's Development database is cleared and stays empty. Staging, Production, and cloud data are untouched. Use Rebuild with sample data to restore Development fixtures."
          : environment === "staging"
            ? "Only this device's local Staging database is cleared. Staging cloud data and Production are untouched; Staging cloud records may sync back when Staging is opened online."
            : "Everything the app saved on this phone is removed. The cloud keeps its copy. Sign-in and settings stay.",
      word:
        environment === "development"
          ? "CLEAR DEVELOPMENT"
          : environment === "staging"
            ? "CLEAR STAGING"
            : "DELETE",
      button: label ? "Clear local " + label + " data" : "Empty this phone",
    }))
  )
    return;
  try {
    toast("Clearing local data...", "");
    await _clearIndexedDbStores();
    if (environment === "development") {
      await dbPut("sync_meta", {
        key: DEV_SEED_STATE_KEY,
        releaseId: _devSeedReleaseId(),
        appVersion: APP_VERSION,
        seedDataVersion: DEV_SEED_DATA_VERSION,
        cleared: true,
        updatedAt: new Date().toISOString(),
      });
    }
    _clearAllDayReconKeys();
    window._financeCoherenceCleaned = false;
    await _refreshAppAfterDataChange();
    toast(label ? "Local " + label + " data cleared" : "Local data cleared", "ok");
  } catch (e) {
    toast("Error: Failed: " + e.message, "err");
  }
}

async function clearLocalDevelopmentData() {
  if (getFirebaseEnv() !== "development" || !DB_NAME.endsWith("_dev")) {
    toast("Development data can only be cleared in the local Development database", "err");
    return;
  }
  await clearLocalData("development");
}

async function clearLocalStagingData() {
  if (getFirebaseEnv() !== "staging" || !DB_NAME.endsWith("_staging")) {
    toast("Staging data can only be cleared in the local Staging database", "err");
    return;
  }
  await clearLocalData("staging");
}

async function clearCloudData() {
  if (!requirePermission("cloudTools")) return;
  if (!fbReady || !fbDb) {
    toast("Connect to Firebase first (Settings to Reconnect)", "err");
    return;
  }
  if (
    !(await confirmByTyping({
      title: "Delete the cloud copy",
      note: "Every record in the cloud is deleted, and other phones lose it too. This phone keeps its own copy, and changes still waiting on a phone can upload again. Download a backup first.",
      word: "DELETE",
      button: "Delete the cloud copy",
    }))
  )
    return;
  try {
    toast("Clearing cloud data...", "");
    await _deleteFirebaseCollections(_FB_COLLECTIONS);
    updateSyncDot();
    toast("Cloud cleared; local pending changes were retained", "ok");
  } catch (e) {
    toast("Error: Failed: " + e.message, "err");
  }
}

async function clearAppCacheAndReload() {
  if (
    !(await askYesNo(
      "Clear cached app files and reload?\n\nFixes outdated screens; does not delete your business data.",
    ))
  )
    return;
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if (swRegistration) {
      await swRegistration.update().catch((error) => console.warn("[PWA] update check failed:", error.message));
    }
    toast("Reloading...", "");
    setTimeout(() => window.location.reload(), 400);
  } catch (e) {
    window.location.reload();
  }
}

window.clearLocalData = clearLocalData;
window.clearLocalDevelopmentData = clearLocalDevelopmentData;
window.clearLocalStagingData = clearLocalStagingData;
window.clearCloudData = clearCloudData;
window.clearBothLocalAndCloud = resetAllData;
window.clearAppCacheAndReload = clearAppCacheAndReload;
