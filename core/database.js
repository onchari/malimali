// ===================================================================
// DATABASE SCHEMA  v20 -  Mandela General Stores
// ===================================================================
const APP_VERSION = "1.6";
const DEV_SEED_DATA_VERSION = "1.4";
const DEV_SEED_STATE_KEY = "dev_seed_state";
function _devSeedReleaseId() {
  return "seed:" + APP_VERSION + ":" + DEV_SEED_DATA_VERSION;
}

// ===================================================================
// APPLICATION RELEASE
// Keep this separate from DB_VER: code releases do not imply schema changes.
// ===================================================================
let db;
// DB_NAME is resolved per-environment in initDB().
let DB_NAME = "InventoryApp";
const DB_VER = 21;

const KEY_SESSION = "mg_session";
const KEY_LAST_PAGE = "mg_last_page";
const KEY_LAST_VIEW = "mg_last_view";
const KEY_FIREBASE_ENV = "mg_firebase_env";
const KEY_INSTALLED_PLUGINS = "mgs_installed_plugins_v1";
const KEY_SYNC_LAST_SUCCESS = "mgs_sync_last_success_at_v1";
const KEY_SHOE_GROUPS = "mgs_shoe_groups";
const KEY_DELETED_FIN = "mgs_deleted_finances";
const KEY_DELETED_SALE = "mgs_deleted_sales";
const CODE_MAX_QTY = 9999;
const LOW_STOCK_LEVEL = 1;
const OUT_STOCK_LEVEL = 0;
const SHOE_SIZE_RANGE_DEFAULTS = Object.freeze({ min: 18, max: 45 });

function initDB() {
  // Each environment uses a separate local database.
  const env = getFirebaseEnv();
  DB_NAME =
    env === "development"
      ? "InventoryApp_dev"
      : env === "staging"
        ? "InventoryApp_staging"
        : "InventoryApp";
  const req = indexedDB.open(DB_NAME, DB_VER);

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
    if (!d.objectStoreNames.contains("duplicate_reviews")) {
      const reviews = d.createObjectStore("duplicate_reviews", {
        keyPath: "id",
      });
      reviews.createIndex("idx_status", "status", { unique: false });
      reviews.createIndex("idx_updated_at", "updatedAt", { unique: false });
    }
    if (!d.objectStoreNames.contains("duplicate_review_events")) {
      const events = d.createObjectStore("duplicate_review_events", {
        keyPath: "id",
      });
      events.createIndex("idx_review_id", "reviewId", { unique: false });
      events.createIndex("idx_created_at", "createdAt", { unique: false });
    }
    for (const [name, indexes] of [
      ["dup_settings", [["idx_updated_at", "updatedAt"]]],
      ["dup_exceptions", [["idx_pair_key", "pairKey"], ["idx_status", "status"]]],
      ["dup_groups", [["idx_status", "status"], ["idx_entity", "entity"], ["idx_updated_at", "updatedAt"]]],
      ["dup_decisions", [["idx_group_key", "groupKey"], ["idx_created_at", "createdAt"]]],
      ["dup_tasks", [["idx_status", "status"], ["idx_assigned_to", "assignedTo"]]],
      ["dup_audit", [["idx_group_key", "groupKey"], ["idx_created_at", "createdAt"]]],
      ["dup_journal", [["idx_status", "status"], ["idx_started_at", "startedAt"]]],
    ]) {
      if (d.objectStoreNames.contains(name)) continue;
      const store = d.createObjectStore(name, { keyPath: "id" });
      for (const [indexName, keyPath] of indexes)
        store.createIndex(indexName, keyPath, { unique: false });
    }
    if (old >= 13 && d.objectStoreNames.contains("sync_queue")) {
      const sq = req.transaction.objectStore("sync_queue");
      if (!sq.indexNames.contains("idx_op"))
        sq.createIndex("idx_op", "opId", { unique: false });
      if (!sq.indexNames.contains("idx_next_attempt"))
        sq.createIndex("idx_next_attempt", "nextAttemptAt", { unique: false });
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
    console.error("[DB] Open error:", e.target.error);
    toast("Database error - try refreshing", "err");
    setLoginReady(true);
  };

  req.onblocked = () => {
    // Another tab has the DB open at an older version — ask user to close other tabs
    console.warn("[DB] Upgrade blocked — close other tabs");
    toast("Please close other tabs of this app and refresh", "err");
  };

  req.onsuccess = (e) => {
    db = e.target.result;
    db.onerror = (ev) =>
      console.error("[DB] Unhandled error:", ev.target.error);

    loadTypes()
      .then(async () => {
        updateCurrencyUI();
        await migrateData();
        if (db.objectStoreNames.contains("stock_moves")) {
          try {
            await runStockLedgerMigrationCutover();
          } catch (ledgerError) {
            console.warn(
              "[stock-ledger] startup migration failed:",
              ledgerError.message,
            );
          }
        }
        await initPhotoStore();
        _appDbReady = true;
        // IndexedDB is usable now; optional duplicate/sync/bootstrap work
        // must not leave authentication disabled.
        setLoginReady(true);
        try {
          await initializeDuplicateManager();
        } catch (duplicateManagerError) {
          console.error("[Duplicate Manager] initialization failed:", duplicateManagerError);
          toast("Duplicate Manager could not initialize: " + duplicateManagerError.message, "err");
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
        await bootstrapAppData();
        try {
          await refreshDuplicateTaskNotifications();
        } catch (notificationError) {
          console.warn(
            "[duplicate-review] notification refresh failed:",
            notificationError,
          );
        }
        if (typeof window.restoreSalesCartDraft === "function")
          await window.restoreSalesCartDraft();
        const sessionRestored = checkSession();
        if (sessionRestored && currentUser) {
          restoreLastView();
          _origShowPage(
            resolveLandingPage(
              currentUser,
              localStorage.getItem(KEY_LAST_PAGE),
            ),
          );
        }
      })
      .catch((err) => {
        console.error("[DB] Bootstrap error:", err);
        toast("Database setup failed - refresh the page", "err");
        setLoginReady(true);
      });
  };
}

function _dbReady(reject) {
  if (!db) {
    const error = new Error("Database not ready");
    if (reject) reject(error);
    return false;
  }
  return true;
}

function dbAll(store) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    if (!db.objectStoreNames.contains(store)) {
      resolve([]);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).getAll().onsuccess = (event) =>
        resolve(event.target.result || []);
      tx.onerror = (event) => reject(event.target.error);
    } catch (error) {
      reject(error);
    }
  });
}

function dbGet(store, id) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    if (!db.objectStoreNames.contains(store)) {
      resolve(undefined);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).get(id).onsuccess = (event) =>
        resolve(event.target.result);
      tx.onerror = (event) => reject(event.target.error);
    } catch (error) {
      reject(error);
    }
  });
}
