// Clears or rebuilds local and cloud data.

import { requirePermission } from "../auth/access.js";
import {
  DB_VER,
  KEY_FIREBASE_ENV,
  KEY_SESSION,
  KEY_SHOE_GROUPS,
  _DATA_STORES,
  _FB_COLLECTIONS,
} from "../core/config.js";
import { db } from "../db/connection.js";
import { dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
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
import { fbCol, fbDoc, getFirebaseEnv } from "../sync/environment.js";
import { updateSyncDot } from "../sync/status.js";
import { _withSyncLease, _withSyncLock } from "../sync/lock.js";
import { waitForFbImports } from "../sync/connection.js";
import { swRegistration } from "../pwa/service-worker.js";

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
  const msg =
    "FULL SCHEMA REBUILD\n\n" +
    "This will:\n" +
    "• Delete ALL local items, sales, finances, shoe sizes\n" +
    "• Delete ALL local business day records\n" +
    "• Recreate the local database schema clean (v" +
    DB_VER +
    ")\n\n" +
    "Cloud data is NOT touched - if this environment syncs to Firebase, " +
    'use "Pull cloud to local" afterward to restore your data.\n\n' +
    "Your login and preferences are kept.\n" +
    "This CANNOT be undone. Type RESET to confirm:";

  const input = prompt(msg);
  if (input !== "RESET") {
    toast("Reset cancelled", "");
    return;
  }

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
      [KEY_FIREBASE_ENV]: localStorage.getItem(KEY_FIREBASE_ENV),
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
    console.log("[DB] Rebuild complete v" + DB_VER);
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
  const confirmed = confirm(
    "RESET ALL DATA\n\n" +
      "This will permanently delete:\n" +
      "• Inventory, stock history, sales, finances, and business days\n" +
      "• Customers, purchase plans, wishlist, and local sync state\n\n" +
      "All synced Firebase collections will also be cleared if connected.\n\n" +
      "This CANNOT be undone. Proceed?",
  );
  if (!confirmed) return;

  try {
    toast("Clearing database...", "");

    await _clearIndexedDbStores();
    console.log("[RESET] IndexedDB cleared");

    // ── 2. Clear Firebase if connected ────────────────────────────
    if (fbReady && fbDb) {
      try {
        await _deleteFirebaseCollections(_FB_COLLECTIONS);
        console.log("[RESET] Firebase cleared");
      } catch (e) {
        console.warn("[RESET] Firebase partial:", e.message);
        toast(
          "Warning: Firebase may not be fully cleared: " + e.message,
          "err",
        );
      }
    }

    // ── 3. Reset in-memory state ──────────────────────────────────
    setAllItems([]);
    setActiveDay(null);
    clearAllPhotoCache();

    // ── 4. Reset localStorage (keep session + preferences) ───────
    const keep = {
      [KEY_SESSION]: localStorage.getItem(KEY_SESSION),
      [KEY_FIREBASE_ENV]: localStorage.getItem(KEY_FIREBASE_ENV),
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
    try {
      renderSellPage();
    } catch (e) {}
    try {
    } catch (e) {}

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
  remove.forEach((k) => {
    try {
      localStorage.removeItem(k);
    } catch (_) {}
  });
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

async function clearLocalData(skipConfirm = false) {
  if (!requirePermission("cloudTools")) return;
  if (
    !skipConfirm &&
    !confirm(
      "Clear ALL data stored on this device?\n\nCloud data is not affected. Login and settings are kept.",
    )
  )
    return;
  try {
    toast("Clearing local data...", "");
    await _clearIndexedDbStores();
    _clearAllDayReconKeys();
    window._financeCoherenceCleaned = false;
    await _refreshAppAfterDataChange();
    toast("Local data cleared", "ok");
  } catch (e) {
    toast("Error: Failed: " + e.message, "err");
  }
}

async function clearCloudData(skipConfirm = false) {
  if (!requirePermission("cloudTools")) return;
  if (
    !skipConfirm &&
    !confirm(
      "Delete ALL data in Firebase cloud?\n\nLocal data and pending sync changes are preserved. Pending changes may sync back to Firebase. Other devices will lose cloud copies.",
    )
  )
    return;
  if (!fbReady || !fbDb) {
    toast("Connect to Firebase first (Settings to Reconnect)", "err");
    return;
  }
  try {
    toast("Clearing cloud data...", "");
    await _deleteFirebaseCollections(_FB_COLLECTIONS);
    updateSyncDot();
    toast("Cloud cleared; local pending changes were retained", "ok");
  } catch (e) {
    toast("Error: Failed: " + e.message, "err");
  }
}

async function clearBothLocalAndCloud() {
  if (!requirePermission("cloudTools")) return;
  if (
    !confirm(
      "Permanently delete ALL local AND cloud data?\n\nItems, sales, finances, and day records. Cannot be undone.",
    )
  )
    return;
  await resetAllData();
}

async function clearAppCacheAndReload() {
  if (
    !confirm(
      "Clear cached app files and reload?\n\nFixes outdated screens; does not delete your business data.",
    )
  )
    return;
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if (swRegistration) {
      try {
        await swRegistration.update();
      } catch (_) {}
    }
    toast("Reloading...", "");
    setTimeout(() => window.location.reload(), 400);
  } catch (e) {
    window.location.reload();
  }
}

window.clearLocalData = clearLocalData;
window.clearCloudData = clearCloudData;
window.clearBothLocalAndCloud = clearBothLocalAndCloud;
window.clearAppCacheAndReload = clearAppCacheAndReload;
