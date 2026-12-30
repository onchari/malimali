// Opens the database, creates or upgrades its stores, then starts the app.

import { applyBusinessDetails } from "../settings/business.js?build=bd037c5a621a";
import { DB_VER, KEY_LAST_PAGE } from "../core/config.js?build=bd037c5a621a";
import { DB_NAME, db, setDb, setDbName, watchChanges } from "./connection.js?build=bd037c5a621a";
import { migrateData } from "./migrations.js?build=bd037c5a621a";
import { toast } from "../ui/dom.js?build=bd037c5a621a";
import { updateCurrencyUI } from "../ui/refresh.js?build=bd037c5a621a";
import { _origShowPage, restoreLastView } from "../ui/navigation.js?build=bd037c5a621a";
import { initPhotoStore } from "../photos/photo-store.js?build=bd037c5a621a";
import {
  runStockLedgerMigrationCutover,
} from "../inventory/stock-ledger-migration.js?build=bd037c5a621a";
import { loadTypes } from "../inventory/category-store.js?build=bd037c5a621a";
import { backfillWishlistSyncOutbox } from "../wishlist/sync-backfill.js?build=bd037c5a621a";
import { getFirebaseEnv } from "../core/app-environment.js?build=bd037c5a621a";
import { _reconcileInterruptedSync } from "../sync/progress.js?build=bd037c5a621a";
import { resolveLandingPage } from "../auth/access.js?build=bd037c5a621a";
import { startTrail } from "../ui/back-button.js?build=bd037c5a621a";
import { checkSession, currentUser, setLoginReady } from "../auth/session.js?build=bd037c5a621a";
import { bootstrapAppData, setAppDbReady } from "../app/bootstrap.js?build=bd037c5a621a";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=bd037c5a621a";

const OPEN_TRIES = 3;

/** Says on the sign-in page, until it is solved, why the app cannot start. */
function showOpenProblem(message) {
  const box = document.getElementById("login-debug");
  if (!box) return;
  box.textContent = message;
  box.style.display = message ? "block" : "none";
}

export function initDB(attempt = 1) {
  // Each environment uses a separate local database.
  const env = getFirebaseEnv();
  setDbName(
    env === "development"
      ? "InventoryApp_dev"
      : env === "staging"
        ? "InventoryApp_staging"
        : "InventoryApp",
  );
  const slow = setTimeout(
    () =>
      showOpenProblem(
        "The browser is slow to open the app's data. Keep this page open. If nothing happens in a minute, close every browser window and open the app again. Do not clear the browser's data: records that have not synced would be lost.",
      ),
    15000,
  );
  let req;
  try {
    req = indexedDB.open(DB_NAME, DB_VER);
  } catch (error) {
    clearTimeout(slow);
    console.error("[DB] Open refused:", error);
    showOpenProblem(
      "This browser does not let the app save data (" + error.name + "). Open the app in a normal window, not a private one, and allow site data.",
    );
    return;
  }

  req.onupgradeneeded = (e) => {
    const d = e.target.result;
    const old = e.oldVersion;

    // ── items ──────────────────────────────────────────────────────
    // One record per product SKU.
    // Normalized fields:
    //   buyPrice  (was: buy / defaultBuy)
    //   sellPrice (was: sell / defaultSell)
    //   variant   (was: size - only for non-shoe items)
    //   isShoe    - true to sizes stored in shoe_sizes
    if (!d.objectStoreNames.contains("items")) {
      const s = d.createObjectStore("items", {
        keyPath: "id",
        autoIncrement: true,
      });
      s.createIndex("idx_code", "code", { unique: false });
      s.createIndex("idx_type", "type", { unique: false });
      s.createIndex("idx_fbid", "fbId", { unique: false });
      s.createIndex("idx_is_shoe", "isShoe", { unique: false });
    }

    // ── shoe_sizes ─────────────────────────────────────────────────
    // One record per item_code + size. FK: itemCode to items.code
    if (!d.objectStoreNames.contains("shoe_sizes")) {
      const ss = d.createObjectStore("shoe_sizes", {
        keyPath: "id",
        autoIncrement: true,
      });
      ss.createIndex("idx_item_code", "itemCode", { unique: false });
      ss.createIndex("idx_code_size", "codeSize", { unique: true }); // "CODE_42"
      ss.createIndex("idx_item_id", "itemId", { unique: false });
      ss.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // ── stock_moves ────────────────────────────────────────────────
    // Append-only ledger: each stock-affecting action records a delta.
    // This is the source of truth for derived stock after migration.
    if (!d.objectStoreNames.contains("stock_moves")) {
      const sm = d.createObjectStore("stock_moves", {
        keyPath: "id",
      });
      sm.createIndex("idx_item_id", "itemId", { unique: false });
      sm.createIndex("idx_size_id", "sizeId", { unique: false });
      sm.createIndex("idx_reason", "reason", { unique: false });
      sm.createIndex("idx_ref", "refId", { unique: false });
      sm.createIndex("idx_hlc", "_hlc", { unique: false });
    }

    if (!d.objectStoreNames.contains("sync_audit")) {
      const sa = d.createObjectStore("sync_audit", {
        keyPath: "id",
        autoIncrement: true,
      });
      sa.createIndex("idx_type", "type", { unique: false });
      sa.createIndex("idx_created_at", "createdAt", { unique: false });
    }

    // ── sales ──────────────────────────────────────────────────────
    // One record per transaction line.
    // businessDate (normalized, was: business_date in old records)
    if (!d.objectStoreNames.contains("sales")) {
      const sa = d.createObjectStore("sales", {
        keyPath: "id",
        autoIncrement: true,
      });
      sa.createIndex("idx_item_id", "itemId", { unique: false });
      sa.createIndex("idx_item_code", "itemCode", { unique: false });
      sa.createIndex("idx_business_date", "businessDate", { unique: false });
      sa.createIndex("idx_date", "date", { unique: false });
      sa.createIndex("idx_sold_by", "soldBy", { unique: false });
      sa.createIndex("idx_payment", "paymentMethod", { unique: false });
      sa.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // ── finances ───────────────────────────────────────────────────
    // Money flow: investments, expenses, withdrawals
    if (!d.objectStoreNames.contains("finances")) {
      const fi = d.createObjectStore("finances", {
        keyPath: "id",
        autoIncrement: true,
      });
      fi.createIndex("idx_type", "type", { unique: false });
      fi.createIndex("idx_date", "date", { unique: false });
      fi.createIndex("idx_created_by", "createdBy", { unique: false });
      fi.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // ── business_days ──────────────────────────────────────────────
    // Daily session records. All fields camelCase.
    if (!d.objectStoreNames.contains("business_days")) {
      const bd = d.createObjectStore("business_days", {
        keyPath: "id",
        autoIncrement: true,
      });
      bd.createIndex("idx_business_date", "businessDate", { unique: true }); // one per day
      bd.createIndex("idx_status", "status", { unique: false });
      bd.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // ── types ──────────────────────────────────────────────────────
    if (!d.objectStoreNames.contains("types")) {
      d.createObjectStore("types", { keyPath: "id", autoIncrement: true });
    }

    // Prospective items the business wants to stock later.
    if (!d.objectStoreNames.contains("wishlist")) {
      const wl = d.createObjectStore("wishlist", {
        keyPath: "id",
        autoIncrement: true,
      });
      wl.createIndex("idx_status", "status", { unique: false });
      wl.createIndex("idx_type", "type", { unique: false });
      wl.createIndex("idx_created_at", "createdAt", { unique: false });
      wl.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // Purchase budgets for planned and actual stock spending.
    if (!d.objectStoreNames.contains("purchase_budgets")) {
      const pb = d.createObjectStore("purchase_budgets", {
        keyPath: "id",
        autoIncrement: true,
      });
      pb.createIndex("idx_status", "status", { unique: false });
      pb.createIndex("idx_start_date", "startDate", { unique: false });
      pb.createIndex("idx_fbid", "fbId", { unique: false });
    }

    // Compressed item/wish photos (JPEG/WebP data URLs). key: "item_12" | "wish_3"
    if (!d.objectStoreNames.contains("photos")) {
      d.createObjectStore("photos", { keyPath: "key" });
    }

    // v20: settings shared between phones (categories, units, PINs, photos...).
    if (!d.objectStoreNames.contains("app_settings"))
      d.createObjectStore("app_settings", { keyPath: "id" });

    // Active sales-cart draft. Local-only and not sent to Firebase.
    if (!d.objectStoreNames.contains("sales_cart_drafts")) {
      d.createObjectStore("sales_cart_drafts", { keyPath: "id" });
    }

    // NOTE: day_sessions store (legacy) intentionally NOT created in v9.
    //       Existing data migrated to business_days by migrateData().

    // ── v13: persistent Firebase sync queue ───────────────────────
    if (!d.objectStoreNames.contains("sync_queue")) {
      const sq = d.createObjectStore("sync_queue", {
        keyPath: "id",
        autoIncrement: true,
      });
      sq.createIndex("idx_status", "status", { unique: false });
      sq.createIndex("idx_collection", "collection", { unique: false });
      sq.createIndex("idx_record", "recordKey", { unique: false });
      sq.createIndex("idx_created", "createdAt", { unique: false });
      sq.createIndex("idx_op", "opId", { unique: false });
      sq.createIndex("idx_next_attempt", "nextAttemptAt", { unique: false });
    }

    // ── v14: durable sync metadata and recovery state ─────────────
    if (!d.objectStoreNames.contains("sync_meta")) {
      d.createObjectStore("sync_meta", { keyPath: "key" });
    }
    if (!d.objectStoreNames.contains("sync_dead_letters")) {
      const dl = d.createObjectStore("sync_dead_letters", {
        keyPath: "id",
        autoIncrement: true,
      });
      dl.createIndex("idx_collection", "collection", { unique: false });
      dl.createIndex("idx_record", "recordKey", { unique: false });
      dl.createIndex("idx_created", "createdAt", { unique: false });
      dl.createIndex("idx_failed_at", "failedAt", { unique: false });
    }
    if (old >= 13 && d.objectStoreNames.contains("sync_queue")) {
      const sq = req.transaction.objectStore("sync_queue");
      if (!sq.indexNames.contains("idx_op"))
        sq.createIndex("idx_op", "opId", { unique: false });
      if (!sq.indexNames.contains("idx_next_attempt"))
        sq.createIndex("idx_next_attempt", "nextAttemptAt", { unique: false });
    }

    // ── v12: customers & customer_txns ────────────────────────────
    if (old < 12) {
      if (!d.objectStoreNames.contains("customers")) {
        const cu = d.createObjectStore("customers", {
          keyPath: "id",
          autoIncrement: true,
        });
        cu.createIndex("idx_customerId", "customerId", { unique: true });
        cu.createIndex("idx_name", "name", { unique: false });
        cu.createIndex("idx_fbid", "fbId", { unique: false });
      }
      if (!d.objectStoreNames.contains("customer_txns")) {
        const ct = d.createObjectStore("customer_txns", {
          keyPath: "id",
          autoIncrement: true,
        });
        ct.createIndex("idx_customer", "customerId", { unique: false });
        ct.createIndex("idx_date", "date", { unique: false });
        ct.createIndex("idx_fbid", "fbId", { unique: false });
      }
    }

    // ── v19: natural-key indexes and variant-safe item codes ─────
    if (d.objectStoreNames.contains("items")) {
      const items = req.transaction.objectStore("items");
      if (items.indexNames.contains("idx_code"))
        items.deleteIndex("idx_code");
      if (!items.indexNames.contains("idx_code"))
        items.createIndex("idx_code", "code", { unique: false });
      if (!items.indexNames.contains("idx_dedup_key"))
        items.createIndex("idx_dedup_key", "dedupKey", { unique: false });
    }
    for (const [storeName, indexName] of [
      ["sales", "dedupKey"],
      ["finances", "dedupKey"],
      ["business_days", "dedupKey"],
      ["wishlist", "dedupKey"],
      ["purchase_budgets", "dedupKey"],
      ["customers", "dedupKey"],
      ["customer_txns", "dedupKey"],
    ]) {
      if (d.objectStoreNames.contains(storeName)) {
        const store = req.transaction.objectStore(storeName);
        if (!store.indexNames.contains("idx_dedup_key"))
          store.createIndex("idx_dedup_key", indexName, { unique: false });
      }
    }

    // ── v17: normalize wishlist fields ────────────────────────────
    if (old < 17 && d.objectStoreNames.contains("wishlist")) {
      const wl = req.transaction.objectStore("wishlist");
      wl.openCursor().onsuccess = (event) => {
        const cursor = event.target.result;
        if (!cursor) return;
        const wish = cursor.value;
        if (!wish.unit) wish.unit = "Pcs";
        delete wish.priority;
        cursor.update(wish);
        cursor.continue();
      };
    }
  };

  req.onerror = (e) => {
    clearTimeout(slow);
    const error = e.target.error;
    console.error("[DB] Open error:", error);
    if (error?.name === "VersionError")
      return showOpenProblem(
        "The data in this browser was saved by a newer copy of the app than this one. Open the newest copy. Your data is still here.",
      );
    if (attempt < OPEN_TRIES) return void setTimeout(() => initDB(attempt + 1), attempt * 1000);
    showOpenProblem(
      "The app's data could not be opened (" + (error?.name || "unknown error") + (error?.message ? ": " + error.message : "") +
        "). Check that the device has free space, then close the browser fully and open the app again. Do not clear the browser's data: records that have not synced would be lost.",
    );
  };

  req.onblocked = () => {
    // A tab with an older version holds the database. This request carries on
    // by itself as soon as that tab closes.
    clearTimeout(slow);
    console.warn("[DB] Upgrade blocked by another tab");
    showOpenProblem(
      "MaliMali is open in another tab or window. Close the others, and the installed app if it is open. This page then continues by itself.",
    );
  };

  req.onsuccess = (e) => {
    clearTimeout(slow);
    showOpenProblem("");
    setDb(watchChanges(e.target.result));
    // Another tab is upgrading the database: let go so it can finish.
    db.onversionchange = () => {
      db.close();
      toast("The app was updated in another tab. Reloading...", "");
      setTimeout(() => location.reload(), 1500);
    };
    db.onerror = (ev) =>
      console.error("[DB] Unhandled error:", ev.target.error);

    loadTypes()
      .then(async () => {
        applyBusinessDetails();
        updateCurrencyUI();
        await migrateData();
        await initPhotoStore();
        setAppDbReady(true);
        try {
          await runStockLedgerMigrationCutover();
        } catch (ledgerError) {
          console.error("[stock] upgrade failed; it is retried next time", ledgerError);
          toast("Stock history could not be upgraded. Reload the app.", "err");
        }
        try {
          await _reconcileInterruptedSync();
        } catch (reconcileError) {
          console.warn(
            "[SYNC] interrupted sync reconciliation failed:",
            reconcileError.message,
          );
        }
        if (getFirebaseEnv() === "development") {
          try {
            const { _ensureDevSeedDataCurrent } = await import("../dev/seed.js?build=bd037c5a621a");
            await _ensureDevSeedDataCurrent();
          } catch (seedError) {
            console.warn(
              "[DEV SEED] automatic seed update failed:",
              seedError.message,
            );
          }
        }
        try {
          await backfillWishlistSyncOutbox();
        } catch (syncBackfillError) {
          console.warn(
            "[SYNC] wishlist backfill failed:",
            syncBackfillError.message,
          );
        }
        setLoginReady(true);
        const sessionRestored = await checkSession();
        if (typeof window.restoreSalesCartDraft === "function")
          await window.restoreSalesCartDraft();
        if (sessionRestored && currentUser) {
          await bootstrapAppData();
          restoreLastView();
          _origShowPage(
            resolveLandingPage(
              currentUser,
              localStorage.getItem(KEY_LAST_PAGE),
            ),
          );
          startTrail(resolveLandingPage(currentUser, localStorage.getItem(KEY_LAST_PAGE)));
        }
      })
      .catch((err) => {
        console.error("[DB] Bootstrap error:", err);
        toast("Database setup failed - refresh the page", "err");
        setLoginReady(true);
      });
  };
}
