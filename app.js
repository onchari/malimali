// ===================================================================
// DATABASE SCHEMA  v20 -  Mandela General Stores
// ===================================================================
const APP_VERSION = "1.5";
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

// Migrate old field names to normalized v9 names
// ── IndexedDB helpers ─────────────────────────────────────────────
function _dbReady(rej) {
  if (!db) {
    const e = new Error("Database not ready");
    if (rej) rej(e);
    return false;
  }
  return true;
}
const _SYNCABLE_STORES = Object.freeze([
  "items",
  "sales",
  "shoe_sizes",
  "stock_moves",
  "finances",
  "business_days",
  "wishlist",
  "purchase_budgets",
  "customers",
  "customer_txns",
  "duplicate_reviews",
  "duplicate_review_events",
  "dup_settings",
  "dup_exceptions",
  "dup_groups",
  "dup_decisions",
  "dup_tasks",
  "dup_audit",
]);
function _syncOutboxEnabled() {
  return (
    (typeof getFirebaseEnv !== "function" ||
      getFirebaseEnv() !== "development") &&
    db.objectStoreNames.contains("sync_queue") &&
    db.objectStoreNames.contains("sync_meta")
  );
}
let _syncWriteContext = 0;
let _syncClock = 0;

function _syncUuid() {
  try {
    if (crypto && crypto.randomUUID) return crypto.randomUUID();
  } catch (_) {}
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function _syncClient() {
  const key = "mgs_sync_client_id";
  let id = null;
  try {
    id = localStorage.getItem(key);
  } catch (_) {}
  if (!id) {
    id = _syncUuid();
    try {
      localStorage.setItem(key, id);
    } catch (_) {}
  }
  return id;
}

function _readHlcState() {
  try {
    const raw = localStorage.getItem("mgs_hlc_state");
    if (!raw) return { wall: 0, counter: 0, clientId: _syncClient() };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object")
      return {
        wall: Number(parsed.wall || 0),
        counter: Number(parsed.counter || 0),
        clientId: parsed.clientId || _syncClient(),
      };
  } catch (_) {}
  return { wall: 0, counter: 0, clientId: _syncClient() };
}

function _writeHlcState(state) {
  try {
    localStorage.setItem("mgs_hlc_state", JSON.stringify(state));
    return true;
  } catch (_) {}
  return false;
}

async function ensureSyncMetaClientId() {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return _syncClient();
  const existing = (await dbGet("sync_meta", "state")) || {
    key: "state",
    clock: 0,
    clientId: _syncClient(),
  };
  const clientId = existing.clientId || _syncClient();
  existing.key = "state";
  existing.clientId = clientId;
  await dbPut("sync_meta", existing);
  return clientId;
}

const STOCK_LEDGER_MIGRATION_HLC = Object.freeze({
  wall: 0,
  counter: 0,
  clientId: "migration",
});
const STOCK_LEDGER_OUTBOX_REPAIR_KEY = "stock_ledger_outbox_repair";

function _nextHlc() {
  const state = _readHlcState();
  const wall = Math.max(Date.now(), Number(state.wall || 0));
  const counter =
    wall === Number(state.wall || 0) ? Number(state.counter || 0) + 1 : 0;
  const next = { wall, counter, clientId: state.clientId || _syncClient() };
  _writeHlcState(next);
  return next;
}

function _hlcCompare(a, b) {
  const A = a || { wall: 0, counter: 0, clientId: "" };
  const B = b || { wall: 0, counter: 0, clientId: "" };
  const wallDelta = Number(A.wall || 0) - Number(B.wall || 0);
  if (wallDelta !== 0) return wallDelta;
  const counterDelta = Number(A.counter || 0) - Number(B.counter || 0);
  if (counterDelta !== 0) return counterDelta;
  const ac = String(A.clientId || "");
  const bc = String(B.clientId || "");
  if (ac < bc) return -1;
  if (ac > bc) return 1;
  return 0;
}

function _observeHlc(remoteHlc) {
  if (!remoteHlc || typeof remoteHlc !== "object") return;
  const wall = Number(remoteHlc.wall);
  const counter = Number(remoteHlc.counter);
  if (
    !Number.isSafeInteger(wall) ||
    wall < 0 ||
    !Number.isSafeInteger(counter) ||
    counter < 0
  ) {
    throw new Error("Cannot observe an invalid remote sync clock");
  }
  if (
    remoteHlc.clientId != null &&
    typeof remoteHlc.clientId !== "string"
  ) {
    throw new Error("Cannot observe an invalid remote sync client ID");
  }

  const state = _readHlcState();
  const localClientId = String(state.clientId || _syncClient());
  const observed = {
    wall,
    counter,
    clientId: remoteHlc.clientId || "",
  };
  const current = {
    wall: Number(state.wall) || 0,
    counter: Number(state.counter) || 0,
    clientId: localClientId,
  };
  if (_hlcCompare(observed, current) <= 0) return current;

  const next = { wall, counter, clientId: localClientId };
  if (!_writeHlcState(next)) {
    throw new Error("Unable to persist the observed remote sync clock");
  }
  return next;
}

function _stockMoveId({ reason, refId, itemId, sizeId = null }) {
  const safeReason = String(reason || "adjust");
  const safeRef = String(refId || "unknown");
  const safeItem = String(itemId ?? "unknown");
  const safeSize = sizeId == null || sizeId === "" ? "_" : String(sizeId);
  return `${safeReason}:${safeRef}:${safeItem}:${safeSize}`;
}

function _saleStockMoveId(reason, saleFbId, eventId = "") {
  if (!saleFbId) throw new Error("Sale stock movement requires a stable sale ID");
  return (
    "sm2_" +
    encodeURIComponent(
      JSON.stringify([
        String(reason || "sale"),
        String(saleFbId),
        String(eventId || ""),
      ]),
    )
  );
}

async function recordStockAudit(type, detail = {}) {
  if (!db || !db.objectStoreNames.contains("sync_audit")) return null;
  const entry = {
    type: String(type || "unknown"),
    createdAt: new Date().toISOString(),
    detail: detail || {},
  };
  try {
    return await dbAdd("sync_audit", entry);
  } catch (_) {
    return null;
  }
}

async function recomputeDerivedQtyForItem(itemId, sizeId = null) {
  if (!itemId || !db) return 0;
  const duty = sizeId == null || sizeId === "" ? null : String(sizeId);
  const derived = await deriveQty(itemId, duty);
  if (!db.objectStoreNames.contains("items")) return Number(derived || 0);

  const item = await dbGet("items", itemId);
  if (!item) return Number(derived || 0);

  if (duty !== null && db.objectStoreNames.contains("shoe_sizes")) {
    const sizes = await dbAll("shoe_sizes");
    const size = sizes.find(
      (record) =>
        String(record.itemId) === String(itemId) &&
        String(record.id) === String(sizeId),
    );
    if (size) {
      size.qtyCache = Number(derived || 0);
      await dbPut("shoe_sizes", size);
    }
    item.qtyCache = sizes
      .filter((record) => String(record.itemId) === String(itemId))
      .reduce(
        (total, record) => total + Number(record.qtyCache ?? record.qty ?? 0),
        0,
      );
  } else {
    item.qtyCache = Number(derived || 0);
  }
  await dbPut("items", item);
  return Number(derived || 0);
}

async function appendStockMove({
  itemId,
  sizeId = null,
  delta = 0,
  reason = "adjust",
  refId = null,
  actor = _syncClient(),
  source = "app",
} = {}) {
  if (!itemId || !db || !db.objectStoreNames.contains("stock_moves"))
    return null;
  if (!Number.isFinite(Number(delta))) return null;
  const moveId = _stockMoveId({ reason, refId, itemId, sizeId });
  const move = {
    id: moveId,
    itemId: String(itemId),
    sizeId: sizeId == null || sizeId === "" ? null : String(sizeId),
    delta: Number(delta),
    reason: String(reason || "adjust"),
    refId: refId == null ? null : String(refId),
    actor: String(actor || _syncClient()),
    source: String(source || "app"),
    createdAt: new Date().toISOString(),
    _hlc: _nextHlc(),
    _serverUpdatedAt: new Date().toISOString(),
    fbId: moveId,
  };
  await dbPut("stock_moves", move);
  await recomputeDerivedQtyForItem(itemId, sizeId);
  await recordStockAudit("stock_move_written", {
    itemId,
    sizeId,
    delta,
    reason,
    refId,
  });
  await _queueSync("stock_moves", move, "upsert");
  return move;
}

function persistSaleAtomically({
  item,
  shoeSize = null,
  sale,
  delta,
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasShoeSize =
      !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const hasLedger =
      db.objectStoreNames.contains("stock_moves") && Number(delta) !== 0;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["items", "sales"];
    if (hasShoeSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const saleStore = tx.objectStore("sales");
      const ledgerStore = hasLedger ? tx.objectStore("stock_moves") : null;
      const shoeSizeStore = hasShoeSize ? tx.objectStore("shoe_sizes") : null;
      const saleRequest = saleStore.add(sale);
      const itemRequest = itemStore.get(item.id);
      const shoeSizeRequest = hasShoeSize
        ? shoeSizeStore.get(shoeSize.id)
        : null;
      const shoeSizesRequest = hasShoeSize ? shoeSizeStore.getAll() : null;
      const movesRequests = hasLedger
        ? _stockMoveItemKeys(item.id).map((key) =>
            ledgerStore.index("idx_item_id").getAll(key),
          )
        : [];
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let saleId;
      let moves = [];
      let state;
      let persistedItem;
      let persistedShoeSize;
      let persistedShoeSizes = [];
      let itemReady = false;
      let shoeSizeReady = !hasShoeSize;
      let shoeSizesReady = !hasShoeSize;
      let loadedMoveRequests = 0;
      let finalized = false;
      let operationError = null;

      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };

      const finalize = () => {
        if (
          finalized ||
          saleId == null ||
          !itemReady ||
          !shoeSizeReady ||
          !shoeSizesReady ||
          loadedMoveRequests < movesRequests.length ||
          (syncable && state === undefined)
        )
          return;
        finalized = true;
        try {
          if (!persistedItem || (hasShoeSize && !persistedShoeSize)) {
            fail(new Error("Inventory item is no longer available"));
            return;
          }
          const currentStockRecord = hasShoeSize
            ? persistedShoeSize
            : persistedItem;
          const currentQty = Math.max(0, Number(currentStockRecord.qty) || 0);
          const saleDelta = Number(delta);
          if (!Number.isFinite(saleDelta)) {
            fail(new Error("Sale quantity is invalid"));
            return;
          }
          if (saleDelta < 0) {
            if (isStockRecordOnly(persistedItem, persistedShoeSize)) {
              fail(new Error("Stock tracking changed. Reopen the sale and try again."));
              return;
            }
            if (currentQty + saleDelta < 0) {
              fail(
                new Error(
                  "Only " + currentQty + " in stock - cannot sell " + -saleDelta,
                ),
              );
              return;
            }
          }

          sale.id = saleId;
          sale.fbId = sale.fbId || stableSaleFbId(sale);
          const saleRef = `sale:${sale.fbId}`;
          const now = new Date().toISOString();
          const nextQty = Math.max(0, currentQty + saleDelta);
          const persistedItemToSave = { ...persistedItem, ...item };
          let persistedShoeSizeToSave = null;
          if (hasShoeSize) {
            persistedShoeSizeToSave = {
              ...persistedShoeSize,
              ...shoeSize,
              qty: nextQty,
              qtyCache: nextQty,
            };
            const currentSizeId = String(persistedShoeSize.id);
            persistedItemToSave.qty = persistedShoeSizes.reduce(
              (total, size) => {
                if (String(size.itemId) !== String(persistedItem.id)) return total;
                const qty =
                  String(size.id) === currentSizeId
                    ? nextQty
                    : Number(size.qty || 0);
                return (
                  total +
                  (isStockRecordOnly(persistedItemToSave, size) ? 0 : qty)
                );
              },
              0,
            );
            persistedItemToSave.qtyCache = persistedItemToSave.qty;
          } else if (saleDelta < 0) {
            persistedItemToSave.qty = nextQty;
            persistedItemToSave.qtyCache = nextQty;
          }

          const matchingMoves = moves.filter(
            (existing) =>
              String(existing.itemId) === String(persistedItem.id) &&
              (hasShoeSize
                ? String(existing.sizeId) === String(persistedShoeSize.id)
                : existing.sizeId == null || existing.sizeId === ""),
          );
          const ledgerQty = matchingMoves.reduce(
            (total, existing) => total + Number(existing.delta || 0),
            0,
          );
          const balanceDelta = currentQty - ledgerQty;
          let balanceMove = null;
          if (hasLedger && Math.abs(balanceDelta) >= 0.000001) {
            const balanceMoveId = _saleStockMoveId(
              "reconcile",
              sale.fbId,
            );
            balanceMove = {
              id: balanceMoveId,
              itemId: String(persistedItem.id),
              sizeId: hasShoeSize ? String(persistedShoeSize.id) : null,
              saleFbId: sale.fbId,
              delta: balanceDelta,
              reason: "reconcile",
              refId: saleRef + ":balance",
              actor: String(actor || _syncClient()),
              source: "repair",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: balanceMoveId,
            };
          }
          const moveId = _saleStockMoveId("sale", sale.fbId);
          const move = {
            id: moveId,
            itemId: String(persistedItem.id),
            sizeId: hasShoeSize ? String(persistedShoeSize.id) : null,
            saleFbId: sale.fbId,
            delta: saleDelta,
            reason: "sale",
            refId: saleRef,
            actor: String(actor || _syncClient()),
            source: "app",
            createdAt: now,
            _hlc: _nextHlc(),
            _serverUpdatedAt: now,
            fbId: moveId,
          };

          itemStore.put(persistedItemToSave);
          if (hasShoeSize) shoeSizeStore.put(persistedShoeSizeToSave);
          if (!syncable) saleStore.put(sale);
          if (hasLedger) {
            if (balanceMove) ledgerStore.put(balanceMove);
            ledgerStore.put(move);
          }

          if (syncable) {
            const meta = state || {
              key: "state",
              clock: 0,
              clientId: _syncClient(),
            };
            let clock = Math.max(Number(meta.clock) || 0, _syncClock);
            const queue = (store, record) => {
              _prepareSyncRecord(store, record);
              clock += 1;
              record._syncMutationId = _syncUuid();
              record._syncVersion = clock;
              record._syncClient = _syncClient();
              record._syncUpdatedAt = now;
              record._syncDeleted = false;
              tx.objectStore(store).put(record);
              tx.objectStore("sync_queue").add(
                _queueRecord(store, record, "upsert", clock, now),
              );
            };
            queue("items", persistedItemToSave);
            if (hasShoeSize) queue("shoe_sizes", persistedShoeSizeToSave);
            queue("sales", sale);
            if (hasLedger) {
              if (balanceMove) queue("stock_moves", balanceMove);
              queue("stock_moves", move);
            }
            tx.objectStore("sync_meta").put({
              ...meta,
              key: "state",
              clock,
              clientId: _syncClient(),
              updatedAt: now,
            });
            _syncClock = clock;
          }
        } catch (error) {
          fail(error);
        }
      };

      saleRequest.onsuccess = (event) => {
        saleId = event.target.result;
        finalize();
      };
      itemRequest.onsuccess = (event) => {
        persistedItem = event.target.result;
        itemReady = true;
        finalize();
      };
      if (shoeSizeRequest) {
        shoeSizeRequest.onsuccess = (event) => {
          persistedShoeSize = event.target.result;
          shoeSizeReady = true;
          finalize();
        };
        shoeSizesRequest.onsuccess = (event) => {
          persistedShoeSizes = event.target.result || [];
          shoeSizesReady = true;
          finalize();
        };
      }
      for (const movesRequest of movesRequests) {
        movesRequest.onsuccess = (event) => {
          const records = event.target.result || [];
          const byId = new Map(moves.map((move) => [String(move.id), move]));
          for (const move of records) byId.set(String(move.id), move);
          moves = Array.from(byId.values());
          loadedMoveRequests += 1;
          finalize();
        };
      }
      if (!movesRequests.length) finalize();
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          finalize();
        };
      } else {
        state = null;
      }
      tx.onerror = (event) => {
        if (operationError) return;
        reject(event.target.error || tx.error || new Error("Stock read failed"));
      };
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve(sale.id);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistQuickSaleWithoutInventory(sale) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const salesStore = tx.objectStore("sales");
      const saleRequest = salesStore.add(sale);
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let saleId;
      let state;
      let saleReady = false;
      let stateReady = !syncable;
      let finalized = false;
      let operationError = null;
      let result = null;

      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };
      const finalize = () => {
        if (finalized || !saleReady || !stateReady) return;
        finalized = true;
        try {
          sale.id = saleId;
          sale.fbId = stableSaleFbId(sale);
          if (syncable) {
            const meta = state || {
              key: "state",
              clock: 0,
              clientId: _syncClient(),
            };
            const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
            const now = new Date().toISOString();
            _prepareSyncRecord("sales", sale);
            sale._syncMutationId = _syncUuid();
            sale._syncVersion = clock;
            sale._syncClient = _syncClient();
            sale._syncUpdatedAt = now;
            sale._syncDeleted = false;
            tx.objectStore("sync_queue").add(
              _queueRecord("sales", sale, "upsert", clock, now),
            );
            tx.objectStore("sync_meta").put({
              ...meta,
              key: "state",
              clock,
              clientId: _syncClient(),
              updatedAt: now,
            });
            _syncClock = clock;
          }
          salesStore.put(sale);
          result = sale;
        } catch (error) {
          fail(error);
        }
      };

      saleRequest.onsuccess = (event) => {
        saleId = event.target.result;
        saleReady = true;
        finalize();
      };
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || null;
          stateReady = true;
          finalize();
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Quick sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve(result);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistQuickSellAtomically({
  item,
  sale,
  addToInventory = true,
} = {}) {
  if (!addToInventory && item.id == null) {
    Object.assign(sale, {
      itemId: null,
      itemCode: String(item.code || "").trim(),
      itemName: item.name,
      itemType: String(item.type || "").trim(),
      buyPrice: item.buyPrice == null ? null : Number(item.buyPrice),
      profit:
        item.buyPrice == null
          ? 0
          : Number(sale.qty) * (Number(sale.sellPrice) - Number(item.buyPrice)),
      unaccounted: true,
      offStock: true,
      soldBy: currentUser ? currentUser.username : "system",
      businessDate:
        sale.businessDate ||
        (() => {
          const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Africa/Nairobi",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(new Date());
          const values = Object.fromEntries(
            parts.map((part) => [part.type, part.value]),
          );
          return `${values.year}-${values.month}-${values.day}`;
        })(),
      date: new Date().toISOString(),
    });
    return persistQuickSaleWithoutInventory(sale).then((savedSale) => ({
      item: null,
      sale: savedSale,
    }));
  }
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["items", "sales", "wishlist"];
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const itemsRequest = itemStore.getAll();
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let records;
      let state;
      let recordsReady = false;
      let stateReady = !syncable;
      let finalized = false;
      let operationError = null;
      let result = null;
      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };
      const queueSyncRecords = (entries) => {
        if (!syncable) return;
        const meta = state || {
          key: "state",
          clock: 0,
          clientId: _syncClient(),
        };
        let clock = Math.max(Number(meta.clock) || 0, _syncClock);
        const now = new Date().toISOString();
        entries.forEach(([collection, record]) => {
          _prepareSyncRecord(collection, record);
          clock += 1;
          record._syncMutationId = _syncUuid();
          record._syncVersion = clock;
          record._syncClient = _syncClient();
          record._syncUpdatedAt = now;
          record._syncDeleted = false;
          tx.objectStore(collection).put(record);
          tx.objectStore("sync_queue").add(
            _queueRecord(collection, record, "upsert", clock, now),
          );
        });
        tx.objectStore("sync_meta").put({
          ...meta,
          key: "state",
          clock,
          clientId: _syncClient(),
          updatedAt: now,
        });
        _syncClock = clock;
      };
      const finalize = () => {
        if (finalized || !recordsReady || !stateReady) return;
        finalized = true;
        try {
          const normalizeName = (value) =>
            String(value || "")
              .trim()
              .replace(/\s+/g, " ")
              .toLowerCase();
          const selectedId = item.id == null ? null : Number(item.id);
          const selected =
            selectedId == null
              ? null
              : records.find((record) => Number(record.id) === selectedId);
          if (selectedId != null && (!selected || !selected.incomplete))
            throw new Error(
              "This item is no longer incomplete. Search inventory again.",
            );
          const duplicate = records.find(
            (record) => normalizeName(record.name) === normalizeName(item.name),
          );
          if (
            selected &&
            duplicate &&
            Number(duplicate.id) !== Number(selected.id)
          )
            throw new Error("Another inventory item already has that name.");
          if (!selected && duplicate && !duplicate.incomplete)
            throw new Error(
              "This item is already in inventory. Search for it and sell it from there.",
            );
          const finalItem = selected ||
            duplicate || { createdAt: new Date().toISOString() };
          const creating = !selected && !duplicate;
          const updateItem = creating || !!selected || !!duplicate?.incomplete;
          const isRecord = item.isRecord !== false;
          const stockQty = Number(item.stockQty ?? 0);
          const saleQty = Number(sale.qty);
          if (!isRecord && (!Number.isInteger(stockQty) || stockQty < saleQty))
            throw new Error(
              "Stock quantity must be at least the quantity being sold.",
            );
          if (creating) {
            finalItem.name = item.name;
            finalItem.qty = isRecord ? 0 : stockQty - saleQty;
            finalItem.isRecord = isRecord;
            finalItem.source = "off-stock-sale";
          } else if (updateItem) {
            finalItem.name = item.name;
            finalItem.isRecord = isRecord;
            finalItem.qty = isRecord ? 0 : stockQty - saleQty;
          }
          const suppliedCode = String(item.code || "").trim();
          if (suppliedCode) {
            const codeOwner = records.find(
              (record) =>
                record.code === suppliedCode &&
                Number(record.id) !== Number(finalItem.id),
            );
            if (codeOwner)
              throw new Error(
                "That code is already assigned to another inventory item.",
              );
            finalItem.code = suppliedCode;
          } else if (creating) {
            delete finalItem.code;
          }
          const suppliedType = String(item.type || "").trim();
          if (suppliedType) {
            const selectedType = types.find(
              (type) => type.name === suppliedType,
            );
            if (
              !selectedType ||
              !isCategoryActive(selectedType) ||
              _categoryHasActiveChildren(selectedType.id)
            )
              throw new Error("Choose an active item category.");
            finalItem.type = selectedType.name;
          } else if (creating) {
            delete finalItem.type;
          }
          if (item.buyPrice !== null && item.buyPrice !== undefined) {
            finalItem.buyPrice = Number(item.buyPrice);
            finalItem.buy = Number(item.buyPrice);
          } else if (updateItem) {
            finalItem.buyPrice = null;
            finalItem.buy = null;
          }
          if (updateItem) {
            finalItem.sellPrice = Number(item.sellPrice);
            finalItem.sell = Number(item.sellPrice);
            const knownBuy = finalItem.buyPrice ?? finalItem.buy;
            finalItem.profit =
              knownBuy == null ||
              !Number.isFinite(Number(knownBuy)) ||
              Number(knownBuy) < 0
                ? 0
                : Number(item.sellPrice) - Number(knownBuy);
          }
          const knownBuyPrice = finalItem.buyPrice ?? finalItem.buy;
          const knownSellPrice = finalItem.sellPrice ?? finalItem.sell;
          const requiredMissing = [];
          if (!String(finalItem.name || "").trim())
            requiredMissing.push("name");
          if (!String(finalItem.type || "").trim())
            requiredMissing.push("category");
          if (!String(finalItem.code || "").trim())
            requiredMissing.push("code");
          if (
            knownBuyPrice == null ||
            !Number.isFinite(Number(knownBuyPrice)) ||
            Number(knownBuyPrice) < 0
          )
            requiredMissing.push("buyPrice");
          if (
            knownSellPrice == null ||
            !Number.isFinite(Number(knownSellPrice)) ||
            Number(knownSellPrice) < 0
          )
            requiredMissing.push("sellPrice");
          if (updateItem) {
            finalItem.incomplete = requiredMissing.length > 0;
            finalItem.missingFields = requiredMissing;
            finalItem.updatedAt = new Date().toISOString();
            finalItem.updatedBy = currentUser ? currentUser.username : "system";
            finalItem.source = finalItem.source || "off-stock-sale";
            if (!finalItem.fbId) {
              finalItem.fbId = finalItem.code
                ? stableItemFbId(finalItem)
                : "itm_offstock_" + _syncUuid();
            }
          }

          const buyKnown =
            knownBuyPrice != null &&
            Number.isFinite(Number(knownBuyPrice)) &&
            Number(knownBuyPrice) >= 0;
          const saleBuyPrice = buyKnown ? Number(knownBuyPrice) : null;
          Object.assign(sale, {
            itemId: finalItem.id == null ? null : finalItem.id,
            itemCode: finalItem.code || "",
            itemName: finalItem.name || item.name,
            itemType: finalItem.type || "",
            buyPrice: saleBuyPrice,
            profit: buyKnown
              ? Number(sale.qty) * (Number(sale.sellPrice) - saleBuyPrice)
              : 0,
            unaccounted: true,
            offStock: true,
            soldBy: currentUser ? currentUser.username : "system",
            businessDate:
              sale.businessDate ||
              (() => {
                const parts = new Intl.DateTimeFormat("en-CA", {
                  timeZone: "Africa/Nairobi",
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                }).formatToParts(new Date());
                const values = Object.fromEntries(
                  parts.map((part) => [part.type, part.value]),
                );
                return `${values.year}-${values.month}-${values.day}`;
              })(),
            date: new Date().toISOString(),
          });
          const monitorRow = {
            monitorId: null,
            saleId: null,
            itemId: finalItem.id == null ? null : finalItem.id,
            name: finalItem.name || item.name,
            code: finalItem.code || "",
            type: finalItem.type || "",
            qty: Number(sale.qty),
            estimatedCost: buyKnown ? saleBuyPrice * Number(sale.qty) : null,
            note: "Sold before stock count",
            status: "needs-restock",
            source: "sale-monitor",
            createdAt: new Date().toISOString(),
            createdBy: currentUser ? currentUser.username : "system",
          };
          if (creating) {
            const addItemRequest = itemStore.add(finalItem);
            addItemRequest.onsuccess = (event) => {
              finalItem.id = event.target.result;
              sale.itemId = finalItem.id;
              monitorRow.itemId = finalItem.id;
              if (!finalItem.code)
                finalItem.fbId =
                  "itm_offstock_" + String(finalItem.id) + "_" + _syncUuid();
              else finalItem.fbId = stableItemFbId(finalItem);
              itemStore.put(finalItem);
              addSaleAndMonitor(finalItem, monitorRow);
            };
          } else {
            sale.itemId = finalItem.id;
            monitorRow.itemId = finalItem.id;
            if (updateItem) itemStore.put(finalItem);
            addSaleAndMonitor(finalItem, monitorRow, updateItem);
          }
        } catch (error) {
          fail(error);
        }
      };

      const addSaleAndMonitor = (finalItem, monitorRow, includeItem = true) => {
        try {
          const saleRequest = tx.objectStore("sales").add(sale);
          saleRequest.onsuccess = (event) => {
            sale.id = event.target.result;
            sale.fbId = stableSaleFbId(sale);
            monitorRow.saleId = sale.id;
            monitorRow.monitorId = "sale-monitor:" + sale.id;
            monitorRow.fbId = "wish_sale_monitor_" + sale.id;
            const monitorRequest = tx.objectStore("wishlist").add(monitorRow);
            monitorRequest.onsuccess = (monitorEvent) => {
              monitorRow.id = monitorEvent.target.result;
              queueSyncRecords([
                ...(includeItem ? [["items", finalItem]] : []),
                ["sales", sale],
                ["wishlist", monitorRow],
              ]);
              result = { item: finalItem, sale, monitorRow };
            };
          };
        } catch (error) {
          fail(error);
        }
      };

      itemsRequest.onsuccess = (event) => {
        records = event.target.result || [];
        recordsReady = true;
        finalize();
      };
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          stateReady = true;
          finalize();
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Quick sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("items");
        _notifySyncLocalChange("sales");
        _notifySyncLocalChange("wishlist");
        resolve(result);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistStockMutationAtomically({
  item,
  delta,
  reason,
  refId,
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasLedger = db.objectStoreNames.contains("stock_moves");
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["items"];
    if (hasLedger) stores.push("stock_moves");
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const moveId = _stockMoveId({ reason, refId, itemId: item.id });
      const move = {
        id: moveId,
        itemId: String(item.id),
        sizeId: null,
        delta: Number(delta),
        reason: String(reason || "adjust"),
        refId: String(refId || ""),
        actor: String(actor || _syncClient()),
        source: "app",
        createdAt: new Date().toISOString(),
        _hlc: _nextHlc(),
        _serverUpdatedAt: new Date().toISOString(),
        fbId: moveId,
      };
      tx.objectStore("items").put(item);
      if (hasLedger) tx.objectStore("stock_moves").put(move);
      if (syncable) {
        const stateRequest = tx.objectStore("sync_meta").get("state");
        stateRequest.onsuccess = () => {
          const meta = stateRequest.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          let clock = Math.max(Number(meta.clock) || 0, _syncClock);
          const now = new Date().toISOString();
          const queue = (collection, record) => {
            _prepareSyncRecord(collection, record);
            clock += 1;
            record._syncMutationId = _syncUuid();
            record._syncVersion = clock;
            record._syncClient = _syncClient();
            record._syncUpdatedAt = now;
            record._syncDeleted = false;
            tx.objectStore(collection).put(record);
            tx.objectStore("sync_queue").add(
              _queueRecord(collection, record, "upsert", clock, now),
            );
          };
          queue("items", item);
          if (hasLedger) queue("stock_moves", move);
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Stock mutation aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("items");
        resolve(move);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistShoeMutationAtomically({
  item,
  size,
  delta = 0,
  reason = "adjust",
  refId,
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasLedger = db.objectStoreNames.contains("stock_moves");
    const stores = ["items", "shoe_sizes"];
    if (hasLedger) stores.push("stock_moves");
    try {
      const tx = db.transaction(stores, "readwrite");
      const now = new Date().toISOString();
      const moveId = _stockMoveId({
        reason,
        refId,
        itemId: item.id,
        sizeId: size.id,
      });
      const move =
        hasLedger && Number(delta) !== 0
          ? {
              id: moveId,
              itemId: String(item.id),
              sizeId: String(size.id),
              delta: Number(delta),
              reason: String(reason || "adjust"),
              refId: String(refId || ""),
              actor: String(actor || _syncClient()),
              source: "app",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: moveId,
            }
          : null;
      tx.objectStore("shoe_sizes").put(size);
      tx.objectStore("items").put(item);
      if (move) tx.objectStore("stock_moves").put(move);
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Shoe stock mutation aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("items");
        resolve(move);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistNewItemStockAtomically({
  item,
  delta,
  reason = "receive",
  refId,
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasLedger = db.objectStoreNames.contains("stock_moves");
    try {
      const stores = ["items"];
      if (hasLedger) stores.push("stock_moves");
      const tx = db.transaction(stores, "readwrite");
      const now = new Date().toISOString();
      let createdMove = null;
      item.updatedAt = item.updatedAt || now;
      item.qtyCache = Number(delta || 0);
      const addRequest = tx.objectStore("items").add(item);
      addRequest.onsuccess = () => {
        const id = addRequest.result;
        item.id = id;
        item.qtyCache = Number(delta || 0);
        tx.objectStore("items").put(item);
        if (!hasLedger || Number(delta) === 0) return;
        const moveId = _stockMoveId({
          reason,
          refId: refId || `initial:${id}`,
          itemId: id,
        });
        const move = {
          id: moveId,
          itemId: String(id),
          sizeId: null,
          delta: Number(delta),
          reason: String(reason || "receive"),
          refId: refId == null ? `initial:${id}` : String(refId),
          actor: String(actor || _syncClient()),
          source: "app",
          createdAt: now,
          _hlc: _nextHlc(),
          _serverUpdatedAt: now,
          fbId: moveId,
        };
        tx.objectStore("stock_moves").put(move);
        createdMove = move;
      };
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("New inventory transaction aborted"));
      tx.oncomplete = () => {
        resolve({
          id: item.id,
          move: createdMove,
        });
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistSaleEditAtomically({
  item = null,
  shoeSize = null,
  sale,
  delta,
  actor,
  monitorRows = [],
  businessDay = null,
  editEventId = null,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasSize =
      !!item && !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const hasLedger =
      !!item &&
      db.objectStoreNames.contains("stock_moves") &&
      Number(delta) !== 0;
    const hasMonitorRows =
      monitorRows.length > 0 && db.objectStoreNames.contains("wishlist");
    const hasBusinessDay =
      !!businessDay && db.objectStoreNames.contains("business_days");
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (item) stores.push("items");
    if (hasSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (hasMonitorRows) stores.push("wishlist");
    if (hasBusinessDay) stores.push("business_days");
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      sale.fbId = sale.fbId || stableSaleFbId(sale);
      const stableEditEventId =
        editEventId || sale.updatedAt || sale._syncMutationId || sale.fbId;
      const movementRef = `sale:${sale.fbId}:edit:${stableEditEventId}`;
      const moveId = hasLedger
        ? _saleStockMoveId("sale_edit", sale.fbId, stableEditEventId)
        : null;
      const move = hasLedger
        ? {
            id: moveId,
            itemId: String(item.id),
            sizeId: hasSize ? String(shoeSize.id) : null,
            saleFbId: sale.fbId,
            delta: Number(delta),
            reason: "sale_edit",
            refId: movementRef,
            actor: String(actor || _syncClient()),
            source: "app",
            createdAt: new Date().toISOString(),
            _hlc: _nextHlc(),
            _serverUpdatedAt: new Date().toISOString(),
            fbId: moveId,
          }
        : null;
      if (item) tx.objectStore("items").put(item);
      if (hasSize) tx.objectStore("shoe_sizes").put(shoeSize);
      tx.objectStore("sales").put(sale);
      if (hasBusinessDay)
        tx.objectStore("business_days").put(businessDay);
      if (hasMonitorRows)
        for (const row of monitorRows) tx.objectStore("wishlist").put(row);
      if (move) tx.objectStore("stock_moves").put(move);
      if (syncable) {
        const stateRequest = tx.objectStore("sync_meta").get("state");
        stateRequest.onsuccess = () => {
          const meta = stateRequest.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          let clock = Math.max(Number(meta.clock) || 0, _syncClock);
          const now = new Date().toISOString();
          const queue = (collection, record) => {
            _prepareSyncRecord(collection, record);
            clock += 1;
            record._syncMutationId = _syncUuid();
            record._syncVersion = clock;
            record._syncClient = _syncClient();
            record._syncUpdatedAt = now;
            record._syncDeleted = false;
            tx.objectStore(collection).put(record);
            tx.objectStore("sync_queue").add(
              _queueRecord(collection, record, "upsert", clock, now),
            );
          };
          if (item) queue("items", item);
          if (hasSize) queue("shoe_sizes", shoeSize);
          queue("sales", sale);
          if (hasBusinessDay) queue("business_days", businessDay);
          if (hasMonitorRows)
            for (const row of monitorRows) queue("wishlist", row);
          if (move) queue("stock_moves", move);
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Sale edit transaction aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve();
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistSaleVoidAtomically({
  sale,
  item = null,
  createItem = false,
  shoeSize = null,
  restoreQty = 0,
  finances = [],
  monitorRows = [],
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const itemWasAdded = !!createItem && !!item;
    const hasSize = !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const shoeSizeWasAdded = hasSize && shoeSize.id == null;
    const saleRecordOnly =
      sale.isRecord == null
        ? isStockRecordOnly(item, shoeSize)
        : Boolean(sale.isRecord);
    const hasLedger =
      !!item &&
      !saleRecordOnly &&
      Number(restoreQty) > 0 &&
      db.objectStoreNames.contains("stock_moves");
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (item) stores.push("items");
    if (hasSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (db.objectStoreNames.contains("finances")) stores.push("finances");
    if (db.objectStoreNames.contains("wishlist")) stores.push("wishlist");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction([...new Set(stores)], "readwrite");
      const now = new Date().toISOString();
      sale.fbId = sale.fbId || stableSaleFbId(sale);
      const commit = (meta) => {
        const movementRef = `sale:${sale.fbId}`;
        const moveId = hasLedger ? _saleStockMoveId("void", sale.fbId) : null;
        const move = hasLedger
          ? {
              id: moveId,
              itemId: String(item.id),
              sizeId: hasSize ? String(shoeSize.id) : null,
              saleFbId: sale.fbId,
              delta: Number(restoreQty),
              reason: "void",
              refId: movementRef,
              actor: currentUser ? currentUser.username : "system",
              source: "app",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: moveId,
            }
          : null;
        let clock = Math.max(Number(meta?.clock) || 0, _syncClock);
        const queue = (collection, record, operation) => {
          if (operation === "upsert") _prepareSyncRecord(collection, record);
          else if (!record.fbId) return;
          clock += 1;
          record._syncMutationId = _syncUuid();
          record._syncVersion = clock;
          record._syncClient = _syncClient();
          record._syncUpdatedAt = now;
          if (operation === "upsert") record._syncDeleted = false;
          tx.objectStore("sync_queue").add(
            _queueRecord(collection, record, operation, clock, now),
          );
        };

        if (item && !itemWasAdded) tx.objectStore("items").put(item);
        if (hasSize && !shoeSizeWasAdded)
          tx.objectStore("shoe_sizes").put(shoeSize);
        if (move) tx.objectStore("stock_moves").put(move);
        sale.status = "cancelled";
        sale.cancelled = true;
        sale.cancelledAt = now;
        sale.cancelledBy = currentUser ? currentUser.username : "system";
        sale.updatedAt = now;
        tx.objectStore("sales").put(sale);
        for (const finance of finances) {
          if (db.objectStoreNames.contains("finances"))
            tx.objectStore("finances").delete(finance.id);
        }
        for (const row of monitorRows) {
          if (db.objectStoreNames.contains("wishlist"))
            tx.objectStore("wishlist").delete(row.id);
        }

        if (syncable) {
          sale.fbId = sale.fbId || stableSaleFbId(sale);
          queue("sales", sale, "upsert");
          if (item) queue("items", item, "upsert");
          if (hasSize) queue("shoe_sizes", shoeSize, "upsert");
          if (move) queue("stock_moves", move, "upsert");
          for (const finance of finances) queue("finances", finance, "delete");
          for (const row of monitorRows) queue("wishlist", row, "delete");
          tx.objectStore("sync_meta").put({
            ...(meta || {}),
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        }
      };

      let metaReady = !syncable;
      let meta = null;
      let itemReady = !itemWasAdded;
      let sizeReady = !shoeSizeWasAdded;
      let committed = false;
      const tryCommit = () => {
        if (!committed && metaReady && itemReady && sizeReady) {
          committed = true;
          commit(meta);
        }
      };
      if (itemWasAdded) {
        const addRequest = tx.objectStore("items").add(item);
        addRequest.onsuccess = () => {
          itemReady = true;
          tryCommit();
        };
      }
      if (shoeSizeWasAdded) {
        const addRequest = tx.objectStore("shoe_sizes").add(shoeSize);
        addRequest.onsuccess = (event) => {
          shoeSize.id = event.target.result;
          sizeReady = true;
          tryCommit();
        };
      }
      if (syncable) {
        const request = tx.objectStore("sync_meta").get("state");
        request.onsuccess = () => {
          meta = request.result || null;
          metaReady = true;
          tryCommit();
        };
      }
      tryCommit();
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Sale void transaction aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve();
      };
    } catch (error) {
      reject(error);
    }
  });
}

function _stockMoveItemKeys(itemId) {
  const keys = [String(itemId)];
  const numericId = Number(itemId);
  if (Number.isFinite(numericId)) keys.push(numericId);
  return keys;
}

async function _stockMovesForItem(itemId) {
  if (!db || !db.objectStoreNames.contains("stock_moves")) return [];
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction("stock_moves", "readonly");
      const store = tx.objectStore("stock_moves");
      if (!store.indexNames.contains("idx_item_id")) {
        const request = store.getAll();
        request.onsuccess = () => {
          resolve(
            (request.result || []).filter(
              (move) => String(move.itemId) === String(itemId),
            ),
          );
        };
        request.onerror = () => reject(request.error || tx.error);
      } else {
        const index = store.index("idx_item_id");
        const requests = _stockMoveItemKeys(itemId).map((key) =>
          index.getAll(key),
        );
        const byId = new Map();
        let completed = 0;
        for (const request of requests) {
          request.onsuccess = () => {
            for (const move of request.result || [])
              byId.set(String(move.id), move);
            completed += 1;
            if (completed === requests.length)
              resolve(Array.from(byId.values()));
          };
          request.onerror = () => reject(request.error || tx.error);
        }
      }
      tx.onerror = () => reject(tx.error || new Error("Stock read failed"));
    } catch (error) {
      reject(error);
    }
  });
}

async function deriveQty(itemId, sizeId = null) {
  if (!itemId || !db || !db.objectStoreNames.contains("stock_moves")) {
    if (itemId == null) return 0;
    const item = await dbGet("items", itemId);
    if (!item) return 0;
    if (sizeId != null && sizeId !== "") {
      const rec = await dbAll("shoe_sizes");
      const sizeRec = rec.find(
        (s) =>
          String(s.itemId) === String(itemId) &&
          String(s.size ?? s.id) === String(sizeId),
      );
      return Number(sizeRec?.qty || item.qty || 0);
    }
    return Number(item.qty || 0);
  }
  const moves = await _stockMovesForItem(itemId);
  const qty = moves
    .filter((m) =>
      sizeId == null || sizeId === ""
        ? m.sizeId == null
        : String(m.sizeId) === String(sizeId),
    )
    .reduce((sum, move) => sum + Number(move.delta || 0), 0);
  return Number(qty || 0);
}

function isStockRecordOnly(item, sizeRecord = null) {
  if (sizeRecord?.isRecord != null) return Boolean(sizeRecord.isRecord);
  return Boolean(item?.isRecord);
}
window.isStockRecordOnly = isStockRecordOnly;

async function readableStockQty(item, sizeId = null) {
  if (!item) return 0;
  const nonNegativeQty = (qty) => {
    const value = Number(qty);
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  };
  if (sizeId != null && sizeId !== "") {
    let recordOnly = item.isRecord;
    if (recordOnly == null && item.itemId != null) {
      const parent = await dbGet("items", item.itemId);
      recordOnly = parent?.isRecord;
    }
    if (recordOnly) return 0;
    const itemId = item.itemId ?? item.id;
    if (item.qtyCache != null && Number.isFinite(Number(item.qtyCache))) {
      const moves = await _stockMovesForItem(itemId);
      const hasLedgerMoves = moves.some(
        (move) => String(move.sizeId) === String(sizeId),
      );
      if (hasLedgerMoves)
        return nonNegativeQty(await deriveQty(itemId, sizeId));
      return nonNegativeQty(item.qty);
    }
    if (item.id != null || item.itemId != null) {
      const moves = await _stockMovesForItem(itemId);
      const hasLedgerMoves = moves.some(
        (move) => String(move.sizeId) === String(sizeId),
      );
      return hasLedgerMoves
        ? nonNegativeQty(await deriveQty(itemId, sizeId))
        : nonNegativeQty(item.qty);
    }
    return nonNegativeQty(item.qty);
  }
  if (item.isRecord) return 0;
  if (item.qtyCache != null && Number.isFinite(Number(item.qtyCache))) {
    const moves = await _stockMovesForItem(item.id);
    const hasLedgerMoves = moves.some(
      (move) => move.sizeId == null || move.sizeId === "",
    );
    if (hasLedgerMoves)
      return nonNegativeQty(await deriveQty(item.id, null));
    return nonNegativeQty(item.qty);
  }
  if (item.id != null) {
    const moves = await _stockMovesForItem(item.id);
    const hasLedgerMoves = moves.some(
      (move) => move.sizeId == null || move.sizeId === "",
    );
    return hasLedgerMoves
      ? nonNegativeQty(await deriveQty(item.id, null))
      : nonNegativeQty(item.qty);
  }
  return nonNegativeQty(item.qty);
}

function stockQtyKey(itemId, sizeId = null) {
  return (
    String(itemId) +
    "::" +
    (sizeId == null || sizeId === "" ? "_" : String(sizeId))
  );
}

function stockSizeQtyKey(sizeId) {
  return "size::" + String(sizeId);
}

function buildStockQuantitySnapshot(items, shoeSizes, stockMoves) {
  const ledgerBalances = new Map();
  for (const move of stockMoves || []) {
    const key = stockQtyKey(move.itemId, move.sizeId);
    ledgerBalances.set(
      key,
      (ledgerBalances.get(key) || 0) + Number(move.delta || 0),
    );
  }
  const itemsById = new Map(items.map((item) => [String(item.id), item]));
  const itemsByCode = new Map(
    items.map((item) => [String(item.code || ""), item]),
  );
  const sizesByItemId = new Map();
  const sizesByItemCode = new Map();
  for (const size of shoeSizes) {
    const itemKey = String(size.itemId ?? "");
    if (itemKey) {
      if (!sizesByItemId.has(itemKey)) sizesByItemId.set(itemKey, []);
      sizesByItemId.get(itemKey).push(size);
    } else {
      const codeKey = String(size.itemCode || "");
      if (!sizesByItemCode.has(codeKey)) sizesByItemCode.set(codeKey, []);
      sizesByItemCode.get(codeKey).push(size);
    }
  }
  const quantities = new Map();
  const readQty = (record, itemId, sizeId, item) => {
    if (isStockRecordOnly(item, sizeId == null ? null : record)) return 0;
    const key = stockQtyKey(itemId, sizeId);
    const raw = ledgerBalances.has(key) ? ledgerBalances.get(key) : record.qty;
    const quantity = Number(raw);
    return Number.isFinite(quantity) ? Math.max(0, quantity) : 0;
  };

  for (const size of shoeSizes) {
    const item =
      itemsById.get(String(size.itemId)) ||
      itemsByCode.get(String(size.itemCode || ""));
    const itemId = size.itemId ?? item?.id;
    if (itemId == null) continue;
    quantities.set(
      stockQtyKey(itemId, size.id),
      readQty(size, itemId, size.id, item),
    );
    quantities.set(
      stockSizeQtyKey(size.id),
      quantities.get(stockQtyKey(itemId, size.id)),
    );
  }
  for (const item of items) {
    if (item.isShoe) {
      const itemSizes =
        sizesByItemId.get(String(item.id)) ||
        sizesByItemCode.get(String(item.code || "")) ||
        [];
      const total = itemSizes.reduce(
        (sum, size) =>
          sum + (quantities.get(stockQtyKey(item.id, size.id)) || 0),
        0,
      );
      quantities.set(stockQtyKey(item.id), total);
    } else {
      quantities.set(
        stockQtyKey(item.id),
        readQty(item, item.id, null, item),
      );
    }
  }
  return quantities;
}

function stockQuantityFromSnapshot(snapshot, itemId, sizeId, record) {
  if (snapshot?.has(stockQtyKey(itemId, sizeId)))
    return snapshot.get(stockQtyKey(itemId, sizeId));
  const value = Number(record.qty ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

async function displayStockQty(item) {
  if (!item || !item.isShoe) return readableStockQty(item);
  const sizes = (await dbAll("shoe_sizes")).filter(
    (size) =>
      String(size.itemId) === String(item.id) || size.itemCode === item.code,
  );
  const quantities = await Promise.all(
    sizes.map((size) => readableStockQty(size, size.id)),
  );
  return quantities.reduce((total, quantity) => total + quantity, 0);
}

async function resolveMergedInventoryItem(item) {
  if (!item) throw new Error("The referenced inventory item is unavailable.");
  const items = await dbAll("items");
  const byId = new Map(items.map((entry) => [String(entry.id), entry]));
  const visited = new Set();
  let current = item;
  while (current.status === "merged") {
    const currentId = String(current.id);
    if (visited.has(currentId))
      throw new Error("The merged-item relationship contains a cycle.");
    visited.add(currentId);
    const parentKey = String(
      current.mergedIntoId || current.mergedInto || "",
    );
    const parent =
      byId.get(parentKey) ||
      items.find((entry) => String(entry.fbId || "") === parentKey);
    if (!parent || parent.status === "deleted")
      throw new Error("The active mother for this inventory item is missing.");
    current = parent;
  }
  if (current.status === "deleted")
    throw new Error("This inventory item has been deleted.");
  return current;
}
window.resolveMergedInventoryItem = resolveMergedInventoryItem;

async function markStockLedgerMigrationCutover() {
  if (!db || !db.objectStoreNames.contains("sync_meta")) return false;
  const state = (await dbGet("sync_meta", "stock_ledger_migration")) || {
    key: "stock_ledger_migration",
    version: 0,
    cutoverHlc: { ...STOCK_LEDGER_MIGRATION_HLC },
    cutoverAt: new Date().toISOString(),
  };
  state.key = "stock_ledger_migration";
  state.version = 1;
  state.cutoverHlc = { ...STOCK_LEDGER_MIGRATION_HLC };
  state.cutoverAt = new Date().toISOString();
  await dbPut("sync_meta", state);
  return true;
}

async function _queueStockLedgerBaselineRecords(records) {
  if (!records.length) return 0;
  const forceQueue =
    typeof getFirebaseEnv !== "function" ||
    getFirebaseEnv() !== "development";
  if (
    forceQueue &&
    (!db.objectStoreNames.contains("sync_queue") ||
      !db.objectStoreNames.contains("sync_meta"))
  ) {
    throw new Error("Cannot sync stock-ledger baselines without outbox stores");
  }
  for (const record of records) {
    await _writeLocal(
      "stock_moves",
      "put",
      record,
      undefined,
      false,
      true,
      forceQueue,
    );
  }
  return forceQueue ? records.length : 0;
}

async function _markStockLedgerOutboxRepair(queued) {
  await dbPut("sync_meta", {
    key: STOCK_LEDGER_OUTBOX_REPAIR_KEY,
    version: 1,
    queued,
    updatedAt: new Date().toISOString(),
  });
}

async function _repairStockLedgerBaselineOutbox() {
  const state = await dbGet("sync_meta", STOCK_LEDGER_OUTBOX_REPAIR_KEY);
  if (state && Number(state.version || 0) >= 1) return 0;
  const unqueued = (await dbAll("stock_moves")).filter(
    (move) =>
      move.reason === "migrate" &&
      move.source === "backfill" &&
      !move._syncMutationId,
  );
  const queued = await _queueStockLedgerBaselineRecords(unqueued);
  await _markStockLedgerOutboxRepair(queued);
  return queued;
}

async function backfillStockMovesFromCurrentQty({ dryRun = false } = {}) {
  if (!db) return { skipped: true, dryRun, reason: "db unavailable" };
  if (!db.objectStoreNames.contains("items"))
    return { skipped: true, dryRun, reason: "items store missing" };
  if (!db.objectStoreNames.contains("stock_moves")) {
    return { skipped: true, dryRun, reason: "stock_moves store missing" };
  }

  const items = await dbAll("items");
  const sizes = await dbAll("shoe_sizes");
  const records = [];
  const recordsNeedingOutbox = [];

  for (const item of items) {
    if (item.isShoe) continue;
    const qty = Number(item.qty || 0);
    if (qty === 0) continue;
    const key = `migrate:cutover:${item.id}:_`;
    records.push({
      id: key,
      itemId: String(item.id),
      sizeId: null,
      delta: qty,
      reason: "migrate",
      refId: key,
      actor: "migration",
      source: "backfill",
      createdAt: new Date().toISOString(),
      _hlc: { ...STOCK_LEDGER_MIGRATION_HLC },
      _serverUpdatedAt: new Date().toISOString(),
      fbId: key,
    });
  }

  for (const size of sizes) {
    const qty = Number(size.qty || 0);
    if (qty === 0) continue;
    const key = `migrate:cutover:${size.itemId}:${size.id}`;
    records.push({
      id: key,
      itemId: String(size.itemId),
      sizeId: String(size.id),
      delta: qty,
      reason: "migrate",
      refId: key,
      actor: "migration",
      source: "backfill",
      createdAt: new Date().toISOString(),
      _hlc: { ...STOCK_LEDGER_MIGRATION_HLC },
      _serverUpdatedAt: new Date().toISOString(),
      fbId: key,
    });
  }

  if (dryRun) return { dryRun: true, items: records.length, records };

  for (const rec of records) {
    const existing = await dbGet("stock_moves", rec.id);
    const baseline = existing || rec;
    if (!existing || !existing._syncMutationId)
      recordsNeedingOutbox.push(baseline);
  }

  const queued = await _queueStockLedgerBaselineRecords(recordsNeedingOutbox);
  await _markStockLedgerOutboxRepair(queued);
  await markStockLedgerMigrationCutover();
  return { dryRun: false, items: records.length, queued, records };
}

async function reconcileStockLedgerCurrentBalances() {
  const [items, sizes, moves] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("stock_moves"),
  ]);
  const ledgerBalances = new Map();
  for (const move of moves) {
    const key =
      String(move.itemId) +
      "::" +
      (move.sizeId == null || move.sizeId === "" ? "_" : String(move.sizeId));
    ledgerBalances.set(
      key,
      (ledgerBalances.get(key) || 0) + Number(move.delta || 0),
    );
  }

  const repairs = [];
  const addRepair = (itemId, sizeId, qty) => {
    const key =
      String(itemId) +
      "::" +
      (sizeId == null || sizeId === "" ? "_" : String(sizeId));
    const currentQty = ledgerBalances.get(key) || 0;
    const targetQty = Math.max(0, Number(qty) || 0);
    const delta = targetQty - currentQty;
    if (!Number.isFinite(delta) || Math.abs(delta) < 0.000001) return;
    const refId =
      "cutover-v2:" +
      String(itemId) +
      ":" +
      (sizeId == null || sizeId === "" ? "_" : String(sizeId));
    const id = _stockMoveId({ reason: "reconcile", refId, itemId, sizeId });
    repairs.push({
      id,
      itemId: String(itemId),
      sizeId: sizeId == null || sizeId === "" ? null : String(sizeId),
      delta,
      reason: "reconcile",
      refId,
      actor: "migration",
      source: "repair",
      createdAt: new Date().toISOString(),
      _hlc: _nextHlc(),
      _serverUpdatedAt: new Date().toISOString(),
      fbId: id,
    });
    ledgerBalances.set(key, targetQty);
  };

  const itemsById = new Map(items.map((item) => [String(item.id), item]));
  for (const item of items) {
    if (item.isShoe) continue;
    addRepair(item.id, null, item.isRecord ? 0 : item.qty);
  }
  for (const size of sizes) {
    const item = itemsById.get(String(size.itemId));
    addRepair(
      size.itemId,
      size.id,
      isStockRecordOnly(item, size) ? 0 : size.qty,
    );
  }

  await _queueStockLedgerBaselineRecords(repairs);
  return repairs;
}

async function runStockLedgerMigrationCutover({
  dryRun = false,
  force = false,
} = {}) {
  if (!db) {
    throw new Error("Database is not ready yet");
  }
  const meta = (await dbGet("sync_meta", "stock_ledger_migration")) || null;
  if (!force && meta && Number(meta.version || 0) >= 2) {
    const outboxRepaired = await _repairStockLedgerBaselineOutbox();
    return {
      dryRun,
      skipped: true,
      reason: "migration already applied",
      migration: meta,
      outboxRepaired,
    };
  }

  const baseline = await runStockLedgerIntegrityCheck();
  const backfill = await backfillStockMovesFromCurrentQty({ dryRun });

  if (dryRun) {
    return {
      dryRun: true,
      baseline,
      backfill,
      migration: meta,
    };
  }

  const repaired = await reconcileStockLedgerCurrentBalances();
  const items = await dbAll("items");
  const allSizes = await dbAll("shoe_sizes");
  for (const item of items) {
    const derived = await deriveQty(item.id, null);
    item.qtyCache = Number(derived || 0);
    item.updatedAt = new Date().toISOString();
    await dbPut("items", item);
  }

  for (const size of allSizes) {
    const derived = await deriveQty(size.itemId, size.id);
    size.qtyCache = Number(derived || 0);
    size.updatedAt = new Date().toISOString();
    await dbPut("shoe_sizes", size);
  }

  const migration = await dbGet("sync_meta", "stock_ledger_migration");
  if (migration) {
    migration.version = 2;
    migration.updatedAt = new Date().toISOString();
    await dbPut("sync_meta", migration);
  }
  const summary = {
    dryRun: false,
    baseline,
    backfill,
    repaired: repaired.length,
    migration: await dbGet("sync_meta", "stock_ledger_migration"),
    derivedApplied: true,
  };

  await recordStockAudit("ledger_cutover_run", {
    summary,
    startedAt: new Date().toISOString(),
  });

  return summary;
}

async function verifyDerivedStockSnapshot() {
  if (!db || !db.objectStoreNames.contains("items")) {
    return { checked: 0, mismatches: [] };
  }
  const items = await dbAll("items");
  const mismatches = [];
  for (const item of items) {
    const derived = await deriveQty(item.id, null);
    const legacy = Number(item.qty || 0);
    if (Number(derived) !== Number(legacy)) {
      mismatches.push({ itemId: item.id, code: item.code, legacy, derived });
    }
  }
  return { checked: items.length, mismatches };
}

window.backfillStockMovesFromCurrentQty = backfillStockMovesFromCurrentQty;
window.ensureSyncMetaClientId = ensureSyncMetaClientId;
window.markStockLedgerMigrationCutover = markStockLedgerMigrationCutover;
window.runStockLedgerMigrationCutover = runStockLedgerMigrationCutover;
window.verifyDerivedStockSnapshot = verifyDerivedStockSnapshot;
window.deriveQty = deriveQty;
window.recordStockAudit = recordStockAudit;

async function runStockLedgerIntegrityCheck() {
  if (!db || !db.objectStoreNames.contains("items"))
    return { checked: 0, mismatches: [] };
  const items = await dbAll("items");
  const mismatches = [];
  for (const item of items) {
    const derived = await deriveQty(item.id, null);
    const legacy = Number(item.qty || 0);
    if (Number(derived) !== Number(legacy)) {
      mismatches.push({
        itemId: item.id,
        code: item.code,
        legacy,
        derived,
      });
      await recordStockAudit("stock_mismatch", {
        itemId: item.id,
        code: item.code,
        legacy,
        derived,
      });
      console.warn("[stock-ledger] mismatch", {
        itemId: item.id,
        legacy,
        derived,
      });
    }
    await recomputeDerivedQtyForItem(item.id, null);
  }
  return { checked: items.length, mismatches };
}

window.runStockLedgerIntegrityCheck = runStockLedgerIntegrityCheck;

function _syncIdentity(store, record) {
  if (!record) return "";
  if (record.fbId) return String(record.fbId);
  if (store === "items" && typeof stableItemFbId === "function")
    return stableItemFbId(record);
  if (store === "shoe_sizes" && typeof stableShoeSizeFbId === "function")
    return stableShoeSizeFbId(record);
  if (store === "business_days" && typeof stableBusinessDayFbId === "function")
    return stableBusinessDayFbId(record);
  if (store === "wishlist" && typeof stableWishFbId === "function")
    return stableWishFbId(record);
  if (store === "purchase_budgets")
    return stablePurchaseBudgetFbId(record);
  if (store === "customers" && record.customerId != null)
    return stableCustomerFbId(record);
  if (store === "customers")
    return stableCustomerFbId(record);
  if (store === "sales") return stableSaleFbId(record);
  if (store === "finances") return stableFinanceFbId(record);
  if (store === "customer_txns") return stableCustomerTxnFbId(record);
  return record.id != null ? String(record.id) : "";
}

function _prepareSyncRecord(store, data) {
  if (!_SYNCABLE_STORES.includes(store) || !data) return data;
  if (!data.fbId) data.fbId = _syncIdentity(store, data);
  data.dedupKey = _syncNaturalKey(store, data);
  if (!data._syncMutationId) data._syncMutationId = _syncUuid();
  return data;
}

function _syncNaturalKey(store, record) {
  if (!record) return "";
  if (store === "items") return _itemNaturalKey(record);
  if (store === "shoe_sizes")
    return String(record.codeSize || (record.itemCode || "") + "_" + (record.size || ""));
  if (store === "business_days")
    return "day:" + String(record.businessDate || record.business_date || "");
  if (store === "sales")
    return "sale:" + String(record.fbId || stableSaleFbId(record));
  if (store === "finances")
    return "fin:" + String(record.fbId || stableFinanceFbId(record));
  if (store === "wishlist")
    return "wish:" + String(record.fbId || stableWishFbId(record));
  if (store === "purchase_budgets")
    return "budget:" + String(record.fbId || stablePurchaseBudgetFbId(record));
  if (store === "customers")
    return "cust:" + String(record.customerId || record.fbId || stableCustomerFbId(record));
  if (store === "customer_txns")
    return "txn:" + String(record.fbId || stableCustomerTxnFbId(record));
  return String(record.fbId || record.id || "");
}

function _queueRecord(store, record, operation, clock, now) {
  const hlc = _nextHlc();
  const payload =
    operation === "delete"
      ? {
          fbId: record.fbId || _syncIdentity(store, record),
          _syncDeleted: true,
        }
      : sanitiseForFirestore({ ...record });
  payload._syncVersion = clock;
  payload._syncClient = _syncClient();
  payload._syncUpdatedAt = now;
  payload._hlc = {
    wall: Number(hlc.wall || 0),
    counter: Number(hlc.counter || 0),
    clientId: String(hlc.clientId || _syncClient()),
  };
  payload._syncMutationId = record._syncMutationId || _syncUuid();
  return {
    opId: payload._syncMutationId + ":" + clock,
    collection: store,
    recordKey: String(payload.fbId || _syncIdentity(store, record)),
    operation,
    payload,
    createdAt: Date.now(),
    nextAttemptAt: 0,
    attempts: 0,
    status: "pending",
  };
}

function _writeLocal(
  store,
  operation,
  data,
  id,
  skipQueue = false,
  skipNoopCheck = false,
  forceQueue = false,
) {
  if (
    !forceQueue &&
    !skipNoopCheck &&
    operation === "put" &&
    data &&
    data.id != null &&
    _SYNCABLE_STORES.includes(store)
  ) {
    return dbGet(store, data.id).then((existing) => {
      const unchanged =
        existing && _localDataValue(existing) === _localDataValue(data);
      return _writeLocal(store, operation, data, id, unchanged, true);
    });
  }
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    try {
      const hasQueueStores =
        db.objectStoreNames.contains("sync_queue") &&
        db.objectStoreNames.contains("sync_meta");
      const development =
        typeof getFirebaseEnv === "function" &&
        getFirebaseEnv() === "development";
      if (
        forceQueue &&
        (development ||
          skipQueue ||
          !hasQueueStores ||
          !_SYNCABLE_STORES.includes(store))
      ) {
        reject(
          new Error(
            development
              ? "Cannot queue cloud sync mutations in Development"
              : "Cannot force sync without the durable outbox",
          ),
        );
        return;
      }
      const syncable =
        !skipQueue &&
        _SYNCABLE_STORES.includes(store) &&
        _syncOutboxEnabled() &&
        (_appDbReady || forceQueue);
      const txStores = syncable ? [store, "sync_queue", "sync_meta"] : [store];
      const tx = db.transaction(txStores, "readwrite");
      const os = tx.objectStore(store);
      const isDelete = operation === "delete";
      let request;
      if (isDelete) {
        request = os.get(id);
      } else {
        if (syncable) _prepareSyncRecord(store, data);
        request = operation === "add" ? os.add(data) : os.put(data);
      }
      let result;
      request.onsuccess = (e) => {
        result = isDelete ? e.target.result : e.target.result;
        if (operation === "add" && data && data.id == null) data.id = result;
        if (!syncable || (_syncWriteContext > 0 && !forceQueue)) {
          if (isDelete) os.delete(id);
          return;
        }
        const metaReq = tx.objectStore("sync_meta").get("state");
        metaReq.onsuccess = (me) => {
          const meta = me.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
          _syncClock = clock;
          const now = new Date().toISOString();
          if (isDelete && !result) {
            os.delete(id);
            return;
          }
          const record = isDelete ? result : data;
          if (isDelete) {
            if (!record || !record.fbId) {
              const stableId =
                store === "wishlist" && typeof stableWishFbId === "function"
                  ? stableWishFbId(record)
                  : _syncIdentity(store, record);
              if (record && stableId) record.fbId = String(stableId);
            }
            record._syncMutationId = _syncUuid();
            os.delete(id);
          } else {
            record._syncMutationId = _syncUuid();
            record._syncVersion = clock;
            record._syncClient = _syncClient();
            record._syncUpdatedAt = now;
            record._syncDeleted = false;
            tx.objectStore(store).put(record);
          }
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          tx.objectStore("sync_queue").add(
            _queueRecord(
              store,
              record,
              isDelete ? "delete" : "upsert",
              clock,
              now,
            ),
          );
        };
      };
      tx.onerror = (e) => reject(e.target.error || tx.error);
      tx.onabort = (e) =>
        reject(
          e.target.error ||
            tx.error ||
            new Error("IndexedDB transaction aborted"),
        );
      tx.oncomplete = () => {
        if (!isDelete && result === undefined) result = data && data.id;
        _notifySyncLocalChange(store);
        resolve(isDelete ? undefined : result);
      };
    } catch (e) {
      reject(e);
    }
  });
}
function dbAll(store) {
  return new Promise((res, rej) => {
    if (!_dbReady(rej)) return;
    // Guard: return [] for stores that don't exist yet (e.g. new stores not yet migrated)
    if (!db.objectStoreNames.contains(store)) {
      res([]);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).getAll().onsuccess = (e) =>
        res(e.target.result || []);
      tx.onerror = (e) => rej(e.target.error);
    } catch (e) {
      rej(e);
    }
  });
}
function dbGet(store, id) {
  return new Promise((res, rej) => {
    if (!_dbReady(rej)) return;
    if (!db.objectStoreNames.contains(store)) {
      res(undefined);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).get(id).onsuccess = (e) => res(e.target.result);
      tx.onerror = (e) => rej(e.target.error);
    } catch (e) {
      rej(e);
    }
  });
}
function dbAdd(store, data) {
  return _writeLocal(store, "add", data);
}
function dbPut(store, data) {
  return _writeLocal(store, "put", data);
}
function dbDelete(store, id) {
  return _writeLocal(store, "delete", null, id);
}

async function backfillWishlistSyncOutbox() {
  if (getFirebaseEnv() === "development") return 0;
  if (
    !db.objectStoreNames.contains("wishlist") ||
    !db.objectStoreNames.contains("sync_meta")
  )
    return 0;
  if (await dbGet("sync_meta", "wishlist_sync_backfill_v1")) return 0;

  const wishes = await dbAll("wishlist");
  for (const wish of wishes) await _queueSync("wishlist", wish);
  await dbPut("sync_meta", {
    key: "wishlist_sync_backfill_v1",
    completedAt: new Date().toISOString(),
    count: wishes.length,
  });
  return wishes.length;
}

async function cascadeDeleteRecord(store, id, record = null) {
  if (!db.objectStoreNames.contains(store)) return;
  const localRecord = record || (await dbGet(store, id));
  if (!localRecord) return;
  if (store === "items") {
    const moves = await _stockMovesForItem(localRecord.id);
    if (moves.length)
      throw new Error(
        "This item has stock-movement history and cannot be deleted. Keep it in inventory and set its quantity to zero instead.",
      );
  } else if (store === "shoe_sizes" && localRecord.itemId != null) {
    const moves = await _stockMovesForItem(localRecord.itemId);
    if (moves.some((move) => String(move.sizeId) === String(localRecord.id)))
      throw new Error(
        "This shoe size has stock-movement history and cannot be deleted. Keep the size with zero stock instead.",
      );
  }
  const fbKey =
    localRecord.fbId ||
    (store === "wishlist" && typeof stableWishFbId === "function"
      ? stableWishFbId(localRecord)
      : _syncIdentity(store, localRecord));
  if (fbKey) {
    const synced = { ...localRecord, fbId: String(fbKey) };
    if (store === "wishlist" && !localRecord.fbId) {
      synced.fbId = stableWishFbId(synced);
      await dbPut(store, synced);
    }
    await _queueSync(store, synced, "delete");
  }
  await dbDelete(store, id);
  scheduleSync(50);
}

// ===================================================================
// CODING STANDARDS APPLIED
//
// 1. Class: DB           - IndexedDB abstraction (DRY, SRP)
// 2. Class: UI           - DOM access layer (DRY, encapsulation)
// 3. Class: ShoeState    - shoe form state (SRP, encapsulation)
// 4. Class: SavingOverlay- progress UI (SRP, reusability)
// 5. DRY: refreshUI()   - single refresh chain replaces repeated blocks
// 6. CONST: STORES, CSS  - no magic strings
// ===================================================================

// ── Standard 6: Named constants - no magic strings ─────────────────
const STORES = Object.freeze({
  ITEMS: "items",
  SALES: "sales",
  SIZES: "shoe_sizes",
  FINANCES: "finances",
  BDAYS: "business_days",
  TYPES: "types",
  WISHLIST: "wishlist",
  PURCHASE_BUDGETS: "purchase_budgets",
  DUPLICATE_REVIEWS: "duplicate_reviews",
  DUPLICATE_REVIEW_EVENTS: "duplicate_review_events",
  SESSIONS: "day_sessions",
});

const CSS = Object.freeze({
  ACTIVE: "active",
  OPEN: "open",
  SHOW: "show",
  LOW: "low",
  OUT: "out",
  SELECTED: "selected",
  SZ_ACTIVE: "sz-active",
  SG_ACTIVE: "sg-active",
});

// ── Standard 1: DB class - wraps IndexedDB, single place for DB access
class DB {
  static all(store) {
    return dbAll(store);
  }
  static get(store, id) {
    return dbGet(store, id);
  }
  static add(store, data) {
    return dbAdd(store, data);
  }
  static put(store, data) {
    return dbPut(store, data);
  }
  static del(store, id) {
    return dbDelete(store, id);
  }

  // Convenience: all items with shoe enrichment
  static async items() {
    const items = await dbAll(STORES.ITEMS);
    await enrichShoeItems(items);
    return items;
  }

  // Convenience: sales for a given business date
  static async salesForDay(businessDate) {
    const all = await dbAll(STORES.SALES);
    return all.filter(
      (s) => (s.businessDate || s.business_date) === businessDate,
    );
  }

  // Convenience: clear all stores atomically (used by resetAllData)
  static async clearAll(storeNames) {
    return new Promise((res, rej) => {
      const valid = storeNames.filter((s) => db.objectStoreNames.contains(s));
      if (!valid.length) {
        res();
        return;
      }
      const tx = db.transaction(valid, "readwrite");
      tx.onerror = (e) => rej(e.target.error);
      tx.oncomplete = () => res();
      valid.forEach((s) => tx.objectStore(s).clear());
    });
  }
}

// ── Standard 2: UI class - all DOM access in one place ─────────────
class UI {
  // Get element (cached per session, cleared on page transition)
  static el(id) {
    return document.getElementById(id);
  }

  // Set text content safely
  static setText(id, val) {
    const el = this.el(id);
    if (el) el.textContent = val == null ? "" : val;
  }

  // Set input value
  static setVal(id, val) {
    const el = this.el(id);
    if (el) el.value = val == null ? "" : val;
  }

  // Show/hide by display style
  static show(id, display = "block") {
    const el = this.el(id);
    if (el) el.style.display = display;
  }
  static hide(id) {
    const el = this.el(id);
    if (el) el.style.display = "none";
  }

  // Toggle a CSS class
  static toggle(id, cls, force) {
    const el = this.el(id);
    if (el) el.classList.toggle(cls, force);
  }

  // Set/get attribute
  static attr(id, attr, val) {
    const el = this.el(id);
    if (!el) return undefined;
    if (val !== undefined) el.setAttribute(attr, val);
    return el.getAttribute(attr);
  }

  // Get input value trimmed
  static val(id) {
    const el = this.el(id);
    return el ? el.value.trim() : "";
  }

  // Bulk set text - { elementId: value,... }
  static setMany(map) {
    Object.entries(map).forEach(([id, val]) => this.setText(id, val));
  }

  // Enable / disable element
  static setEnabled(id, enabled) {
    const el = this.el(id);
    if (!el) return;
    el.disabled = !enabled;
    el.style.opacity = enabled ? "" : "0.45";
    el.style.cursor = enabled ? "" : "not-allowed";
  }
}

// ── Core shoe helpers - defined early so all functions can use them ─
function _legacyFootwearName(typeName) {
  if (!typeName) return false;
  const n = typeName.toLowerCase();
  return (
    n.includes("shoe") ||
    n.includes("footwear") ||
    n.includes("boot") ||
    n.includes("sandal") ||
    n.includes("slipper") ||
    n.includes("sneaker")
  );
}

function getTypeRecord(name) {
  if (!name) return null;
  return types.find((t) => t.name === name) || null;
}

function _normTypeId(id) {
  if (id == null || id === "") return null;
  const n = Number(id);
  return Number.isFinite(n) ? n : id;
}

function getTypeById(id) {
  const nid = _normTypeId(id);
  if (nid == null) return null;
  return types.find((t) => _normTypeId(t.id) === nid) || null;
}

function _typeParentMatches(typeParentId, parentId) {
  if (parentId == null) return typeParentId == null;
  return _normTypeId(typeParentId) === _normTypeId(parentId);
}

function getCategoryAncestors(rec) {
  const chain = [];
  let cur = rec;
  const seen = new Set();
  while (cur && cur.parentId) {
    if (seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    const parent = getTypeById(cur.parentId);
    if (!parent) break;
    chain.push(parent);
    cur = parent;
  }
  return chain;
}

function isCategoryActive(rec) {
  if (!rec || rec.active === false) return false;
  return getCategoryAncestors(rec).every((a) => a.active !== false);
}

function isDescendantOfType(typeRec, ancestorId) {
  if (!typeRec || ancestorId == null) return false;
  const aid = _normTypeId(ancestorId);
  let cur = typeRec;
  const seen = new Set();
  while (cur && cur.parentId) {
    if (_normTypeId(cur.parentId) === aid) return true;
    if (seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    cur = getTypeById(cur.parentId);
  }
  return false;
}

function walkCategoryTree(visitor) {
  const roots = types.filter((t) => t.parentId == null).sort(_sortTypes);
  function walkChildren(parentId, depth) {
    types
      .filter((t) => _typeParentMatches(t.parentId, parentId))
      .sort(_sortTypes)
      .forEach((child) => {
        visitor(child, depth);
        walkChildren(child.id, depth + 1);
      });
  }
  roots.forEach((r) => {
    visitor(r, 0);
    walkChildren(r.id, 1);
  });
}

function collectCategoryDescendantIds(parentId) {
  const ids = [];
  function walk(pid) {
    types
      .filter((t) => _typeParentMatches(t.parentId, pid))
      .forEach((c) => {
        ids.push(c.id);
        walk(c.id);
      });
  }
  walk(parentId);
  return ids;
}

function populateCategoryParentSelect(selectEl) {
  if (!selectEl) return;
  const cur = selectEl.value;
  let html = '<option value="">Parent category...</option>';
  walkCategoryTree((rec, depth) => {
    const indent = depth ? "\u2003".repeat(depth) + "\u21b3 " : "";
    html +=
      '<option value="' +
      rec.id +
      '">' +
      indent +
      escapeHtml((rec.emoji || "📦") + " " + rec.name) +
      "</option>";
  });
  selectEl.innerHTML = html;
  if (cur) selectEl.value = cur;
}

function isFootwearType(typeName) {
  if (!typeName || !String(typeName).trim()) return false;
  const rec = getTypeRecord(typeName);
  if (rec) {
    if (rec.isFootwear === true) return true;
    if (rec.isFootwear === false) {
      for (const anc of getCategoryAncestors(rec)) {
        if (anc.isFootwear === true) return true;
      }
      return false;
    }
    for (const anc of getCategoryAncestors(rec)) {
      if (anc.isFootwear === true) return true;
    }
  }
  return _legacyFootwearName(typeName);
}

function getAddCascadePathRecords() {
  return _getCascadePathFromWrap(document.getElementById("f-type-cascade"))
    .map((id) => getTypeById(id))
    .filter(Boolean);
}

function _getAddCascadePathIds() {
  return _getCascadePathFromWrap(document.getElementById("f-type-cascade"));
}

/** True when a category row (or its ancestors) is footwear / size-grid mode. */
function categoryRecordIsFootwear(rec) {
  if (!rec) return false;
  if (rec.isFootwear === true) return true;
  if (rec.isFootwear === false) {
    return getCategoryAncestors(rec).some((a) => a.isFootwear === true);
  }
  return isFootwearType(rec.name);
}

function _pathIdsIndicateFootwear(pathIds) {
  if (!pathIds || !pathIds.length) return false;
  return pathIds.some((id) => {
    const rec = getTypeById(id);
    return rec && categoryRecordIsFootwear(rec);
  });
}

function _addTypeBreadcrumbIndicatesFootwear() {
  const el = document.getElementById("f-type-breadcrumb");
  if (!el || el.hidden) return false;
  const t = (el.textContent || "").toLowerCase();
  return /\bfootwear\b/.test(t) || t.includes("👟");
}

/** Keep cascade wrap in sync so footwear mode survives rerenders. */
function syncAddCascadeFootwearDataset(pathIds) {
  const wrap = document.getElementById("f-type-cascade");
  if (!wrap) return;
  const ids = pathIds || _getAddCascadePathIds();
  const typeVal = (UI.el("f-type")?.value || "").trim();
  const footwear = !!(
    (typeVal && isFootwearType(typeVal)) ||
    _pathIdsIndicateFootwear(ids) ||
    _addTypeBreadcrumbIndicatesFootwear()
  );
  if (footwear) wrap.dataset.footwearMode = "1";
  else delete wrap.dataset.footwearMode;
}

/** Footwear UI on Add: committed leaf OR any category picked in the cascade path (e.g. parent Footwear). */
function isAddFormFootwearContext() {
  const wrap = document.getElementById("f-type-cascade");
  if (wrap?.dataset.footwearMode === "1") return true;

  const type = (UI.el("f-type")?.value || "").trim();
  if (type && isFootwearType(type)) return true;

  const pathIds = _getAddCascadePathIds();
  if (_pathIdsIndicateFootwear(pathIds)) return true;

  if (getAddCascadePathRecords().some(categoryRecordIsFootwear)) return true;
  if (_addTypeBreadcrumbIndicatesFootwear()) return true;

  return false;
}

function _isFootwearAddFormActive() {
  return !!document
    .getElementById("page-add")
    ?.classList.contains("footwear-add-mode");
}

/** Keep footwear quantity and pricing visible whenever footwear is active. */
function showShoePricingPanel() {
  if (!_isFootwearAddFormActive()) return;
  const rowsWrap = document.getElementById("shoe-rows-wrap");
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  if (rowsWrap) rowsWrap.style.display = "block";
  if (sharedWrap && !_shoeState.perSizeMode)
    sharedWrap.style.display = "block";
}

/** Render the fixed footwear size list. */
function prepareShoeSizePickerUI() {
  renderShoeSizeButtons();
  showShoePricingPanel();
}

function revealShoeSizePickerUI() {
  prepareShoeSizePickerUI();
}

function applyAddFormFootwearUI(isShoe) {
  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("footwear-add-mode", !!isShoe);
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  const sizeField = document.getElementById("f-size-field");
  const modeToggle = document.getElementById("item-mode-toggle");
  const inRestock = pageAdd?.classList.contains("restock-mode");
  if (inRestock) {
    if (shoePanel) shoePanel.style.display = "none";
    if (stdPricing) stdPricing.style.display = "block";
    if (modeToggle) modeToggle.style.display = "none";
    return;
  }
  if (modeToggle) modeToggle.style.removeProperty("display");
  const showShoePanel = !!isShoe;
  if (shoePanel) shoePanel.style.display = showShoePanel ? "block" : "none";
  if (stdPricing) stdPricing.style.display = showShoePanel ? "none" : "";
  // Hide the text size/variant field for footwear (sizes tracked externally)
  if (sizeField) sizeField.style.display = showShoePanel ? "none" : "";
  const sharedQtyField = document
    .getElementById("shoe-shared-qty")
    ?.closest(".shoe-form-field");
  if (sharedQtyField)
    sharedQtyField.style.display = _addFormIsRecord ? "none" : "";
  if (showShoePanel) {
    prepareShoeSizePickerUI();
    document
      .querySelectorAll('#shoe-rows input[id^="shr-qty-"]')
      .forEach((input) => {
        input.style.display = _addFormIsRecord ? "none" : "";
      });
  }
}

function _sortTypes(a, b) {
  return (
    (a.sortOrder || 0) - (b.sortOrder || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function getOrderedTypesForDropdown() {
  const opts = [];
  walkCategoryTree((rec, depth) => {
    if (isCategoryActive(rec)) opts.push({ rec, depth });
  });
  return opts;
}

function itemMatchesTypeFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "incomplete") return !!item.incomplete;
  if ((item.type || "") === filterName) return true;
  const itemRec = getTypeRecord(item.type);
  const filterRec = getTypeRecord(filterName);
  if (itemRec && filterRec && isDescendantOfType(itemRec, filterRec.id))
    return true;
  return false;
}

function itemMatchesTrackingFilter(item, filterName, shoeSizes = []) {
  if (filterName === "all") return true;
  const sizes = item.isShoe
    ? shoeSizes.filter(
        (size) =>
          String(size.itemId) === String(item.id) ||
          size.itemCode === item.code,
      )
    : [];
  const isRecord = sizes.length
    ? sizes.every((size) => isStockRecordOnly(item, size))
    : Boolean(item.isRecord);
  if (filterName === "record") return isRecord;
  if (filterName === "track") return !isRecord;
  return false;
}

async function getShoeSizes(itemCode) {
  if (!itemCode) return [];
  const all = await dbAll("shoe_sizes");
  const normalizedCode = String(itemCode).trim().toLowerCase();
  return all
    .filter(
      (s) =>
        String(s.itemCode || "")
          .trim()
          .toLowerCase() === normalizedCode,
    )
    .sort((a, b) => Number(a.size) - Number(b.size));
}

function normalizeShoeSizeValue(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? String(numeric) : raw.toLowerCase();
}

function findShoeSizeRecord(sizes, size) {
  const target = normalizeShoeSizeValue(size);
  return (sizes || []).find(
    (record) =>
      normalizeShoeSizeValue(record.size) === target ||
      normalizeShoeSizeValue(
        String(record.codeSize || "").replace(/^[^_]*_/, ""),
      ) === target,
  );
}

async function ensureShoeSizeRecord(item, size) {
  if (!item || !item.isShoe) return null;
  const normalizedSize = normalizeShoeSizeValue(size);
  if (!normalizedSize) return null;
  const sizes = await getShoeSizes(item.code);
  const existing = findShoeSizeRecord(sizes, normalizedSize);
  if (existing) {
    const normalized = {
      ...existing,
      itemId: item.id,
      itemCode: item.code,
      size: Number.isFinite(Number(normalizedSize))
        ? Number(normalizedSize)
        : normalizedSize,
      codeSize: item.code + "_" + normalizedSize,
    };
    if (
      String(existing.itemId) !== String(normalized.itemId) ||
      String(existing.itemCode) !== String(normalized.itemCode) ||
      normalizeShoeSizeValue(existing.size) !== normalizedSize ||
      existing.codeSize !== normalized.codeSize
    ) {
      await dbPut("shoe_sizes", normalized);
      if (typeof fbSyncShoeSize === "function") fbSyncShoeSize(normalized);
    }
    return normalized;
  }

  const record = {
    itemId: item.id,
    itemCode: item.code,
    size: Number.isFinite(Number(normalizedSize))
      ? Number(normalizedSize)
      : normalizedSize,
    codeSize: item.code + "_" + normalizedSize,
    buyPrice: Number(item.buyPrice || item.buy || 0),
    sellPrice: Number(item.sellPrice || item.sell || 0),
    profit:
      Number(item.sellPrice || item.sell || 0) -
      Number(item.buyPrice || item.buy || 0),
    qty: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  record.id = await dbAdd("shoe_sizes", record);
  if (typeof fbSyncShoeSize === "function") fbSyncShoeSize(record);
  return record;
}

async function repairShoeSizeRecords() {
  const items = await dbAll("items");
  const sizes = await dbAll("shoe_sizes");
  const sales = await dbAll("sales");
  let repaired = 0;

  const grouped = new Map();
  for (const size of sizes) {
    const code = String(size.itemCode || "").trim().toLowerCase();
    if (!code) continue;
    const key = code + ":" + normalizeShoeSizeValue(size.size);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(size);
  }

  for (const duplicates of grouped.values()) {
    if (duplicates.length < 2) continue;
    const winner = duplicates[0];
    const qty = duplicates.reduce(
      (total, record) => total + Number(record.qty || 0),
      0,
    );
    winner.qty = qty;
    await dbPut("shoe_sizes", winner);
    for (const loser of duplicates.slice(1))
      await dbDelete("shoe_sizes", loser.id);
    repaired++;
  }

  for (const item of items) {
    if (!item.isShoe) continue;
    const code = String(item.code || "").trim();
    if (!code) continue;
    const current = await getShoeSizes(code);
    const derived = new Set();

    for (const sale of sales) {
      if (
        String(sale.itemCode || "").trim().toLowerCase() === code.toLowerCase() &&
        (sale.itemSize || sale.size)
      ) {
        derived.add(normalizeShoeSizeValue(sale.itemSize || sale.size));
      }
    }

    for (const field of [item.variant, item.size, item.sizeSet]) {
      if (field == null) continue;
      String(field)
        .split(/[,;]/)
        .forEach((value) => {
          const normalized = normalizeShoeSizeValue(value);
          if (normalized) derived.add(normalized);
        });
    }
    if (Array.isArray(item.sizes)) {
      item.sizes.forEach((size) =>
        derived.add(normalizeShoeSizeValue(size.size || size)),
      );
    }
    const range = String(item.name || "").match(/(\d{1,3})\s*[-–]\s*(\d{1,3})/);
    if (range) {
      let low = Number(range[1]);
      let high = Number(range[2]);
      if (low <= high && high - low <= 40) {
        for (let size = low; size <= high; size++) derived.add(String(size));
      }
    }

    if (!current.length) {
      for (const size of derived) await ensureShoeSizeRecord(item, size);
    } else {
      for (const size of current) {
        const normalized = {
          ...size,
          itemId: item.id,
          itemCode: item.code,
          size: normalizeShoeSizeValue(size.size),
          codeSize: item.code + "_" + normalizeShoeSizeValue(size.size),
        };
        normalized.size = Number(normalized.size) || normalized.size;
        await dbPut("shoe_sizes", normalized);
      }
    }
  }
  return repaired;
}
window.repairShoeSizeRecords = repairShoeSizeRecords;

async function enrichShoeItems(items) {
  const allSz = await dbAll("shoe_sizes");
  items.forEach((item) => {
    if (item.isShoe) {
      const code = String(item.code || "").trim().toLowerCase();
      const sizes = allSz.filter(
        (s) =>
          String(s.itemCode || "").trim().toLowerCase() === code,
      );
      item.qty = sizes.reduce((t, s) => t + (s.qty || 0), 0);
    }
  });
}

// ═══════════════════════════════════════════════════════════
// VALIDATION HELPERS
// ═══════════════════════════════════════════════════════════
const Validate = {
  // Highlight a field red and focus it
  _shake(id) {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.classList.contains("cat-pick-hidden-select")) {
      const btn =
        document.getElementById(id + "-parent") ||
        document.querySelector(
          "#" +
            id +
            "-cascade .cat-pick-btn:not(.has-value), #" +
            id +
            "-cascade .cat-pick-btn",
        );
      if (btn) {
        btn.style.outline = "2px solid var(--red)";
        btn.focus();
        setTimeout(() => {
          btn.style.outline = "";
        }, 2000);
        return;
      }
    }
    el.style.borderColor = "var(--red)";
    el.focus();
    setTimeout(() => {
      el.style.borderColor = "";
    }, 2000);
  },
  fail(msg, fieldId) {
    toast("Warning: " + msg, "err");
    if (fieldId) this._shake(fieldId);
    return false;
  },
  // Price rules
  price(buy, sell, buyFieldId, sellFieldId) {
    if (!Number.isFinite(buy))
      return this.fail("Enter a valid buying price", buyFieldId);
    if (!Number.isFinite(sell))
      return this.fail("Enter a valid selling price", sellFieldId);
    if (!buy || buy <= 0)
      return this.fail("Enter buying price (must be > 0)", buyFieldId);
    if (!sell || sell <= 0)
      return this.fail("Enter selling price (must be > 0)", sellFieldId);
    if (buy > 99999999)
      return this.fail("Buying price is too large", buyFieldId);
    if (sell > 99999999)
      return this.fail("Selling price is too large", sellFieldId);
    if (sell <= buy)
      return this.fail(
        "Sell price must be greater than buy price (" +
          fmt(buy) +
          ")",
        sellFieldId,
      );
    return true;
  },
  // Qty rules for new stock
  qty(qty, qtyFieldId) {
    if (qty === "" || qty === null || isNaN(qty))
      return this.fail("Enter a quantity", qtyFieldId);
    if (qty < 0) return this.fail("Quantity cannot be negative", qtyFieldId);
    if (qty === 0)
      return this.fail(
        "Quantity must be at least 1 when adding new stock",
        qtyFieldId,
      );
    if (qty > 999999)
      return this.fail("Quantity exceeds maximum (999,999)", qtyFieldId);
    return true;
  },
  // Qty rules for restock (adding to existing - 0 not allowed)
  restockQty(qty, qtyFieldId) {
    if (!qty || isNaN(qty) || qty <= 0)
      return this.fail(
        "Enter a quantity to add (must be at least 1)",
        qtyFieldId,
      );
    if (qty > 999999)
      return this.fail("Quantity exceeds maximum (999,999)", qtyFieldId);
    return true;
  },
  // Stock available check for selling
  stock(wantQty, inStock, itemName) {
    if (inStock <= 0)
      return this.fail((itemName || "Item") + " is out of stock", null);
    if (wantQty > inStock)
      return this.fail(
        "Only " + inStock + " in stock - cannot sell " + wantQty,
        null,
      );
    if (wantQty <= 0)
      return this.fail("Quantity to sell must be at least 1", null);
    return true;
  },
  // Sale price check
  salePrice(priceUsed, buyPrice, sellPrice) {
    if (!priceUsed || priceUsed <= 0)
      return this.fail("Enter a selling price", null);
    // The saved sell price is only the projected/default price. The actual
    // sale price may be lower after bargaining, even below cost if approved.
    return true;
  },

  /** Required non-empty text */
  text(value, fieldId, label) {
    if (!value || !String(value).trim())
      return this.fail((label || "This field") + " is required", fieldId);
    return true;
  },

  /** Required money > 0 */
  moneyRequired(value, fieldId, label) {
    if (value === null || value === "")
      return this.fail("Enter " + (label || "amount").toLowerCase(), fieldId);
    if (!Number.isFinite(value))
      return this.fail("Enter a valid number", fieldId);
    if (value < 0)
      return this.fail((label || "Amount") + " cannot be negative", fieldId);
    if (value <= 0)
      return this.fail(
        (label || "Amount") + " must be greater than zero",
        fieldId,
      );
    if (value > 99999999)
      return this.fail((label || "Amount") + " is too large", fieldId);
    return true;
  },

  /** Optional money - empty allowed, must be >= 0 if entered */
  moneyOptional(value, fieldId, label) {
    if (value === null) return true;
    if (!Number.isFinite(value))
      return this.fail("Enter a valid number", fieldId);
    if (value < 0)
      return this.fail((label || "Amount") + " cannot be negative", fieldId);
    if (value > 99999999)
      return this.fail((label || "Amount") + " is too large", fieldId);
    return true;
  },

  /** Opening day - at least one pocket entered; empty ≠ zero */
  dayOpening(cash, till, mpesa, pochi, bank) {
    const vals = [cash, till, mpesa, pochi, bank];
    const ids = [
      "op-cash",
      "op-till",
      "op-mpesa",
      "op-pochi",
      "op-bank",
    ];
    if (vals.every((v) => v === null)) {
      return this.fail(
        "Enter opening balances - type 0 if a pocket is empty",
        "op-cash",
      );
    }
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === null) continue;
      if (!Number.isFinite(vals[i]))
        return this.fail("Enter valid numbers only", ids[i]);
      if (vals[i] < 0)
        return this.fail("Opening balance cannot be negative", ids[i]);
    }
    return true;
  },

  /** Closing physical count - cash/till/mpesa required (not all blank) */
  dayClosingPhysical(cash, till, mpesa, pochi, bank) {
    const vals = [cash, till, mpesa, pochi, bank];
    const ids = [
      "cl-cash",
      "cl-till",
      "cl-mpesa",
      "cl-pochi",
      "cl-bank",
    ];
    if (vals.every((v) => v === null)) {
      return this.fail(
        "Enter closing balances - type 0 if a pocket is empty",
        "cl-cash",
      );
    }
    for (let i = 0; i < vals.length; i++) {
      if (vals[i] === null) continue;
      if (!Number.isFinite(vals[i]))
        return this.fail("Enter valid numbers only", ids[i]);
      if (vals[i] < 0)
        return this.fail("Closing amount cannot be negative", ids[i]);
    }
    return true;
  },

  /** Finance entry date */
  financeDate(dateStr, fieldId) {
    if (!dateStr) return this.fail("Select a date", fieldId);
    const today = todayDateStr();
    if (dateStr > today) return "future";
    const min = "2020-01-01";
    if (dateStr < min) return this.fail("Date is too far in the past", fieldId);
    return true;
  },

  /** Integer qty optional (empty to null) */
  intOptional(value, fieldId, label) {
    if (value === null) return true;
    if (!Number.isFinite(value))
      return this.fail("Enter a valid whole number", fieldId);
    if (value < 0)
      return this.fail((label || "Quantity") + " cannot be negative", fieldId);
    return true;
  },
};

/** Unified input parsing - empty field is null, not zero */
const Input = {
  el(id) {
    return document.getElementById(id);
  },
  raw(id) {
    const el = typeof id === "string" ? document.getElementById(id) : id;
    return el ? String(el.value ?? "").trim() : "";
  },
  money(id) {
    const raw = this.raw(id);
    if (raw === "") return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : NaN;
  },
  moneyOrZero(id) {
    const v = this.money(id);
    if (v === null) return 0;
    return Number.isFinite(v) ? v : NaN;
  },
  int(id) {
    const raw = this.raw(id);
    if (raw === "") return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : NaN;
  },
  text(id) {
    return this.raw(id);
  },
  /** Coalesce null pockets to 0 for storage */
  moneyZero(...values) {
    return values.map((v) =>
      v === null || v === "" ? 0 : Number.isFinite(v) ? v : 0,
    );
  },
};

async function _businessLedgerTotalsForDay(today) {
  const fins = await dbAll("finances");
  const day = (today || "").slice(0, 10);
  const sumLegacyTypes = (types) =>
    fins
      .filter(
        (e) =>
          types.includes(e.type) &&
          e.type !== "ledger_entry" &&
          (e.date || (e.createdAt || "").split("T")[0]).slice(0, 10) === day,
      )
      .reduce(
        (sum, entry) =>
          sum + (entry.reversalOf ? -1 : 1) * Number(entry.amount || 0),
        0,
      );
  const ledgerEntries = fins.filter(
    (entry) =>
      entry.type === "ledger_entry" &&
      (entry.date || (entry.createdAt || "").split("T")[0]).slice(0, 10) ===
        day,
  );
  const sumLedgerEffect = (types, field, multiplier = 1) =>
    ledgerEntries
      .filter((entry) => types.includes(entry.ledgerType))
      .reduce((total, entry) => {
        const effects =
          entry.accountingEffects ||
          businessLedgerEffects(
            entry.ledgerType,
            entry.amount,
            entry.adjustmentDirection,
          );
        return total + multiplier * Number((effects && effects[field]) || 0);
      }, 0);
  return {
    injection:
      sumLegacyTypes(["injection", "investment"]) +
      sumLedgerEffect(["injection", "investment"], "cash"),
    expense:
      sumLegacyTypes(["expense", "wages", "rent", "damages"]) +
      sumLedgerEffect(["expense", "wages", "rent", "damages"], "expenses"),
    withdrawal:
      sumLegacyTypes(["withdrawal", "personal_usage"]) +
      sumLedgerEffect(
        ["withdrawal", "personal_usage"],
        "ownerEquity",
        -1,
      ),
  };
}

function businessLedgerCashMovementsForDay(entries, today) {
  const day = (today || "").slice(0, 10);
  const countedAccounts = BUSINESS_MONEY_POOL_ACCOUNTS;
  return entries
    .flatMap((entry) => {
      if ((entry.date || "").slice(0, 10) !== day) return [];
      if (entry.ledgerType === "opening_balance") return [];
      if (entry.accountAdjustments) {
        return Object.entries(entry.accountAdjustments)
          .filter(
            ([account, movement]) =>
              countedAccounts.has(account) && Number(movement || 0) !== 0,
          )
          .map(([account, movement]) => ({
            entry: { ...entry, account },
            movement: Number(movement),
            amount: Math.abs(Number(movement)),
          }));
      }
      if (entry.ledgerType === "account_transfer") {
        const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
        const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
        if (!countedAccounts.has(fromAccount) && !countedAccounts.has(toAccount))
          return [];
        const amount = Number(entry.amount) || 0;
        const movement =
          (countedAccounts.has(toAccount) ? amount : 0) -
          (countedAccounts.has(fromAccount) ? amount : 0);
        return [{ entry, movement, amount }];
      }
      const account = normalizeBusinessLedgerAccount(entry.account);
      if (!countedAccounts.has(account) || Number(entry.cashEffect || 0) === 0)
        return [];
      const movement = Number(entry.cashEffect || 0);
      return [{ entry, movement, amount: Math.abs(movement) }];
    });
}

function businessLedgerCashMovementTotals(movements) {
  const totals = movements.reduce(
    (result, { movement }) => {
      if (movement > 0) result.moneyIn += movement;
      else if (movement < 0) result.moneyOut -= movement;
      return result;
    },
    { moneyIn: 0, moneyOut: 0 },
  );
  return {
    ...totals,
    net: totals.moneyIn - totals.moneyOut,
  };
}

async function _businessLedgerCashFlowsForDay(today) {
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  const entries = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
  ).entries;
  return businessLedgerCashMovementTotals(
    businessLedgerCashMovementsForDay(entries, today),
  );
}

// ── Standard 3: ShoeState class - encapsulates all shoe form state ──
class ShoeState {
  constructor() {
    this.reset();
  }

  reset() {
    this.sizes = new Set(); // selected size numbers
    this.perSizeMode = false; // true = per-size pricing
    this.lockedSizes = new Set(); // sizes already in stock - not selectable (restock-mode)
  }

  // Add or remove a size
  toggleSize(s) {
    if (this.sizes.has(s)) this.sizes.delete(s);
    else this.sizes.add(s);
  }

  // Sorted array of selected sizes
  get sortedSizes() {
    return [...this.sizes].sort((a, b) => a - b);
  }

  // True if at least one size selected
  get hasSelection() {
    return this.sizes.size > 0;
  }
}

// ── Standard 4: SavingOverlay class - progress UI ──────────────────
class SavingOverlay {
  constructor() {
    this._timer = null;
    this._progress = 0;
    this._circumference = 213.6;
    this._targetBtn = null;
  }

  show(label = "Saving...", targetBtn = null) {
    const overlay = UI.el("saving-overlay");
    const arc = UI.el("saving-arc");
    const lbl = UI.el("saving-label");
    // Default to save-btn; caller can pass a different button (e.g. Confirm Sale)
    const btn = targetBtn || UI.el("save-btn");
    this._targetBtn = btn;
    if (!overlay) return;

    if (btn) {
      btn.disabled = true;
      btn.style.opacity = "0.45";
      btn.style.pointerEvents = "none";
    }
    if (arc) arc.style.strokeDashoffset = this._circumference;
    if (lbl) lbl.textContent = label;
    overlay.style.display = "flex";

    this._progress = 0;
    clearInterval(this._timer);
    this._timer = setInterval(() => {
      this._progress = Math.min(this._progress + 85 / 30, 85);
      if (arc)
        arc.style.strokeDashoffset =
          this._circumference * (1 - this._progress / 100);
      if (this._progress >= 85) clearInterval(this._timer);
    }, 50);
  }

  hide() {
    clearInterval(this._timer);
    const arc = UI.el("saving-arc");
    const btn = this._targetBtn || UI.el("save-btn");
    if (arc) arc.style.strokeDashoffset = 0; // snap to 100%

    setTimeout(() => {
      const overlay = UI.el("saving-overlay");
      if (overlay) overlay.style.display = "none";
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = "";
        btn.style.pointerEvents = "";
      }
      this._targetBtn = null;
    }, 350);
  }
}

// ── Singleton instances ─────────────────────────────────────────────
const _overlay = new SavingOverlay();
const _shoeState = new ShoeState();

// ── Standard 5: DRY - single UI refresh chain ──────────────────────
// Replaces 15+ repeated blocks of:
//   allItems = await dbAll('items');
//   await enrichShoeItems(allItems);
//   renderList(); renderDashboard(); updateHeader();
//   scheduleSync();
async function refreshUI(opts = {}) {
  const {
    sync = true,
    dashboard = true,
    list = true,
    header = true,
    badge = true,
  } = opts;
  allItems = await DB.items();
  if (list) renderList();
  if (dashboard) renderDashboard();
  if (header) updateHeader();
  if (badge)
    try {
      updateLowStockBadge();
    } catch (_) {
      /* intentionally ignored */
    }
  if (sync) scheduleSync();
}

function _saleNumericFigureSnapshot(sale) {
  const fields = [
    "qty",
    "buyPrice",
    "sellPrice",
    "priceUsed",
    "actualPrice",
    "revenue",
    "profit",
  ];
  const snapshot = {};
  fields.forEach((field) => {
    snapshot[field] = Object.prototype.hasOwnProperty.call(sale, field)
      ? sale[field]
      : undefined;
  });
  return snapshot;
}

function _assertSaleFiguresPreserved(before, sale) {
  const after = _saleNumericFigureSnapshot(sale);
  for (const field of Object.keys(before)) {
    if (!Object.is(before[field], after[field])) {
      throw new Error(
        `Sale migration attempted to change ${field}: ` +
          `${String(before[field])} -> ${String(after[field])}`,
      );
    }
  }
}

async function migrateData() {
  // ── v9 migrations ────────────────────────────────────────────────
  // Runs on every startup; idempotent - safe to run multiple times.
  let fixed = 0;

  try {
    // ── 1. items: unify buy/sell fields ────────────────────────────
    // Old: { buy, sell } for standard; { defaultBuy, defaultSell } for shoes
    // New: { buyPrice, sellPrice } for ALL items (unified)
    const items = await dbAll("items");
    for (const item of items) {
      let changed = false;
      const normalizeNumber = (field) => {
        if (item[field] == null || item[field] === "") return;
        const value = Number(item[field]);
        if (Number.isFinite(value) && item[field] !== value) {
          item[field] = value;
          changed = true;
        }
      };
      normalizeNumber("buyPrice");
      normalizeNumber("sellPrice");
      normalizeNumber("qty");

      // Migrate buy to buyPrice
      if (item.buy != null && item.buyPrice == null) {
        item.buyPrice = item.buy;
        changed = true;
      }
      // Migrate defaultBuy to buyPrice (shoes)
      if (item.defaultBuy != null && item.buyPrice == null) {
        item.buyPrice = item.defaultBuy;
        changed = true;
      }
      // Migrate sell to sellPrice
      if (item.sell != null && item.sellPrice == null) {
        item.sellPrice = item.sell;
        changed = true;
      }
      // Migrate defaultSell to sellPrice (shoes)
      if (item.defaultSell != null && item.sellPrice == null) {
        item.sellPrice = item.defaultSell;
        changed = true;
      }
      // Migrate size to variant (avoid confusion with shoe sizes)
      if (item.size != null && item.variant == null) {
        item.variant = item.size;
        changed = true;
      }
      // Older shoe parent records accidentally stored S/M/L in category.
      if (
        item.isShoe &&
        (!item.category || ["S", "M", "L"].includes(item.category))
      ) {
        item.category = item.type || "Footwear";
        changed = true;
      }
      // Ensure profit is computed
      if (item.buyPrice != null && item.sellPrice != null) {
        const expected = item.sellPrice - item.buyPrice;
        if (item.profit !== expected) {
          item.profit = expected;
          changed = true;
        }
      }
      if (Number.isFinite(item.qty) && item.qty < 0) {
        item.qty = 0;
        changed = true;
      }
      if (Number.isFinite(item.qty) && !Number.isInteger(item.qty)) {
        item.qty = Math.floor(item.qty);
        changed = true;
      }
      // Ensure required fields
      if (!item.createdAt) {
        item.createdAt = new Date().toISOString();
        changed = true;
      }
      if (!item.code) continue; // skip corrupt records

      if (changed) {
        await dbPut("items", item);
        fixed++;
      }
    }
    console.log(`[MIGRATE v9] items: ${fixed} updated`);

    // ── 2. shoe_sizes: ensure all required fields ──────────────────
    const sizes = await dbAll("shoe_sizes");
    let szFixed = 0;
    for (const sz of sizes) {
      let changed = false;
      for (const field of ["size", "qty", "buyPrice", "sellPrice"]) {
        if (sz[field] == null || sz[field] === "") continue;
        const value = Number(sz[field]);
        if (Number.isFinite(value) && sz[field] !== value) {
          sz[field] = value;
          changed = true;
        }
      }
      if (Number.isFinite(sz.qty) && sz.qty < 0) {
        sz.qty = 0;
        changed = true;
      }
      if (Number.isFinite(sz.qty) && !Number.isInteger(sz.qty)) {
        sz.qty = Math.floor(sz.qty);
        changed = true;
      }
      if (!sz.codeSize && sz.itemCode && sz.size != null) {
        sz.codeSize = sz.itemCode + "_" + sz.size;
        changed = true;
      }
      // Migrate buyPrice/sellPrice if using old names
      if (sz.buy != null && sz.buyPrice == null) {
        sz.buyPrice = sz.buy;
        changed = true;
      }
      if (sz.sell != null && sz.sellPrice == null) {
        sz.sellPrice = sz.sell;
        changed = true;
      }
      if (!sz.createdAt) {
        sz.createdAt = new Date().toISOString();
        changed = true;
      }
      if (changed) {
        await dbPut("shoe_sizes", sz);
        szFixed++;
      }
    }
    console.log(`[MIGRATE v9] shoe_sizes: ${szFixed} updated`);

    if (db.objectStoreNames.contains("wishlist")) {
      const wishes = await dbAll("wishlist");
      let wFixed = 0;
      for (const w of wishes) {
        if (!Array.isArray(w.vendorQuotes)) {
          w.vendorQuotes = [];
          await dbPut("wishlist", w);
          wFixed++;
        }
      }
      if (wFixed)
        console.log(`[MIGRATE] wishlist vendorQuotes: ${wFixed} initialized`);
    }

    // ── 3. sales: normalize metadata only; never alter financial figures ─
    const sales = await dbAll("sales");
    let sFixed = 0;
    const salesChanges = [];
    for (const s of sales) {
      const figureBefore = _saleNumericFigureSnapshot(s);
      let changed = false;
      // Normalize business_date to businessDate
      if (s.business_date && !s.businessDate) {
        s.businessDate = s.business_date;
        delete s.business_date;
        changed = true;
      }
      // Ensure required fields
      if (!s.paymentMethod) {
        s.paymentMethod = "cash";
        changed = true;
      }
      if (!s.soldBy) {
        s.soldBy = "system";
        changed = true;
      }
      if (!s.itemCode && s.code) {
        s.itemCode = s.code;
        changed = true;
      }
      if (!s.itemName && s.name) {
        s.itemName = s.name;
        changed = true;
      }
      // Do not recalculate or coerce qty, cost, price, revenue, or profit.
      if (changed) {
        _assertSaleFiguresPreserved(figureBefore, s);
        salesChanges.push(s);
        sFixed++;
      }
    }
    if (salesChanges.length) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("sales", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("sales");
        salesChanges.forEach((sale) => store.put(sale));
      });
    }
    console.log(`[MIGRATE v9] sales: ${sFixed} updated`);

    // ── 4. business_days: normalize to camelCase ───────────────────
    const bdays = await dbAll("business_days");
    let bdFixed = 0;
    for (const bd of bdays) {
      let changed = false;
      // business_date to businessDate
      if (bd.business_date && !bd.businessDate) {
        bd.businessDate = bd.business_date;
        // Keep business_date for backward-compat index - it still has that index
        changed = true;
      }
      // opened_at to openedAt
      if (bd.opened_at && !bd.openedAt) {
        bd.openedAt = bd.opened_at;
        changed = true;
      }
      if (bd.closed_at && !bd.closedAt) {
        bd.closedAt = bd.closed_at;
        changed = true;
      }
      if (bd.reopened_count != null && bd.reopenedCount == null) {
        bd.reopenedCount = bd.reopened_count;
        changed = true;
      }
      if (changed) {
        await dbPut("business_days", bd);
        bdFixed++;
      }
    }
    console.log(`[MIGRATE v9] business_days: ${bdFixed} updated`);

    // ── 5. finances: ensure required fields ────────────────────────
    const finances = await dbAll("finances");
    let fFixed = 0;
    for (const f of finances) {
      let changed = false;
      if (f.amount != null && f.amount !== "") {
        const amount = Number(f.amount);
        if (Number.isFinite(amount) && f.amount !== amount) {
          f.amount = amount;
          changed = true;
        }
        if (Number.isFinite(f.amount) && f.amount < 0) {
          f.amount = Math.abs(f.amount);
          changed = true;
        }
      }
      if (!f.createdAt) {
        f.createdAt = new Date().toISOString();
        changed = true;
      }
      if (!f.category) {
        f.category = "other";
        changed = true;
      }
      if (!f.currency) {
        f.currency = "KES";
        changed = true;
      }
      if (changed) {
        await dbPut("finances", f);
        fFixed++;
      }
    }
    console.log(`[MIGRATE v9] finances: ${fFixed} updated`);

    console.log("[MIGRATE v9] Complete");
  } catch (e) {
    console.warn("[MIGRATE v9] Error:", e.message);
  }
}

// ===== STATE =====
let types = [];
let allItems = [];
let activeTypeFilter = "all";
let activeTrackingFilter = "all";
let _inventoryVisibleItemCount = 50;
let _inventoryListFilterKey = null;
const INVENTORY_LIST_PAGE_SIZE = 50;
let _pendingInventoryOperationCount = 0;
let selectedEmoji = "📦";
const currency = "KES";
let currentDetailId = null;
let _detailOpenGeneration = 0;
let _restockViewGeneration = 0;
let _stockListRenderGeneration = 0;
let _stockMonitorRenderGeneration = 0;

// ===== HELPERS =====
function fmtN(n) {
  return Number(n || 0).toLocaleString();
}

// ── Core utilities ─────────────────────────────────────────────────
function escapeHtml(s) {
  if (s == null) return "";
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitiseCode(raw) {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\-.]/g, "");
}

function fmt(n) {
  const cur = typeof currency !== "undefined" ? currency : "KES";
  const val = parseFloat(n) || 0;
  return (
    cur +
    " " +
    val.toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    })
  );
}

function toast(msg, type = "") {
  const t = document.getElementById("toast");
  if (!t) return;
  t.textContent = msg;
  t.className = "toast show " + (type || "");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    t.className = "toast";
  }, 2800);
}
function getTypeObj(name) {
  return (
    types.find((t) => t.name === name) || {
      name,
      emoji: "📦",
      color: "#334155",
    }
  );
}

// ===== PAGES =====
let _operationsMounted = false;
let _activeFinanceTab = "ledger";
let _activeFinanceSection = "";
let _financeLogFilter = "all";
let _inventoryMounted = false;
let _activeInventoryTab = "stock";
let _activeSalesTab = "sell";

function saveLastView() {
  try {
    localStorage.setItem(
      KEY_LAST_VIEW,
      JSON.stringify({
        inventoryTab: _activeInventoryTab,
        wishlistSection:
          typeof _activeWishlistSection === "string"
            ? _activeWishlistSection
            : "list",
        salesTab: _activeSalesTab,
      }),
    );
  } catch (_) {}
}

function restoreLastView() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_LAST_VIEW) || "{}");
    if (
      ["stock", "stock-control", "wishlist", "add"].includes(saved.inventoryTab)
    )
      _activeInventoryTab = saved.inventoryTab;
    if (saved.inventoryTab === "monitor") _activeInventoryTab = "stock-control";
    if (
      saved.inventoryTab === "stock-control" &&
      saved.stockControlTab === "monitor"
    )
      _activeInventoryTab = "stock-control";
    else if (
      saved.inventoryTab === "stock-control" &&
      saved.stockControlTab === "wishlist"
    )
      _activeInventoryTab = "wishlist";
    if (saved.wishlistSection === "list") _activeWishlistSection = "list";
    if (["sell", "history"].includes(saved.salesTab))
      _activeSalesTab = saved.salesTab;
  } catch (_) {}
}

function mountInventoryPage() {
  if (_inventoryMounted) return;
  const stockSlot = document.getElementById("inventory-stock-slot");
  const wishSlot = document.getElementById("inventory-wishlist-slot");
  const controlSlot = document.getElementById("inventory-stock-control-slot");
  const addSlot = document.getElementById("inventory-add-slot");
  const duplicatesSlot = document.getElementById("inventory-duplicates-slot");
  const stockPage = document.getElementById("page-list");
  const wishPage = document.getElementById("page-wishlist");
  const addPage = document.getElementById("page-add");
  if (
    !stockSlot ||
    !wishSlot ||
    !controlSlot ||
    !addSlot ||
    !duplicatesSlot ||
    !stockPage ||
    !wishPage ||
    !addPage
  )
    return;

  [stockPage, wishPage, addPage].forEach((page) => {
    page.classList.remove("active");
    page.classList.add("inv-module");
  });
  const stockActions = stockPage.querySelector(".inventory-floating-actions");
  stockSlot.appendChild(stockPage);
  wishSlot.appendChild(wishPage);
  addSlot.appendChild(addPage);
  if (stockActions) document.body.appendChild(stockActions);
  _inventoryMounted = true;
}

function showInventoryTab(tab) {
  const nextTab = [
    "stock",
    "stock-control",
    "wishlist",
    "add",
    "duplicates",
  ].includes(tab)
    ? tab
    : tab === "monitor"
      ? "stock-control"
      : "stock";
  if (nextTab !== _activeInventoryTab)
    dismissTransientWindows("inventory");
  _activeInventoryTab = nextTab;
  mountInventoryPage();
  const selectedTab =
    _activeInventoryTab === "add" ? "stock" : _activeInventoryTab;
  ["stock", "stock-control", "wishlist", "add", "duplicates"].forEach((name) => {
    const btn = document.getElementById("inventory-tab-" + name);
    const slot = document.getElementById("inventory-" + name + "-slot");
    if (btn) btn.classList.toggle("active", name === selectedTab);
    if (slot) slot.classList.toggle("active", name === _activeInventoryTab);
    if (btn) btn.setAttribute("aria-selected", String(name === selectedTab));
  });
  const sub = document.getElementById("inventory-sub");
  if (sub) {
    sub.textContent =
      {
        stock:
          "Browse products currently in stock, check quantities, and update item details.",
        "stock-control":
          "Review items that are out of stock or need attention.",
        wishlist: "Keep a list of products you may want to purchase.",
        add: "Add a new product or record incoming stock.",
        duplicates: "Review matching inventory records and choose how to resolve them.",
      }[_activeInventoryTab] || "";
  }
  if (_activeInventoryTab === "stock") renderList();
  if (
    _activeInventoryTab === "wishlist" &&
    typeof showWishlistSection === "function"
  )
    showWishlistSection("list");
  if (_activeInventoryTab === "stock-control") renderStockMonitor();
  if (_activeInventoryTab === "duplicates") {
    renderDuplicateReviewPage().catch((error) => {
      console.error("[inventory] duplicate review failed to load:", error);
      toast("Could not load duplicate review: " + (error.message || String(error)), "err");
    });
  }
  if (_activeInventoryTab === "add") {
    renderTypeSelect();
    updateProfitPreview();
    onTypeChange();
  }
  saveLastView();
}

function showStockControlTab(tab) {
  showInventoryTab(tab === "wishlist" ? "wishlist" : "stock-control");
}

function mountOperationsPage() {
  if (_operationsMounted) return;
  const financesSlot = document.getElementById("ops-finances-slot");
  const entrySlot = document.getElementById("finance-entry-slot");
  const logSlot = document.getElementById("finance-log-slot");
  const dayPage = document.getElementById("page-day");
  const ledgerPage = document.getElementById("page-business-ledger");
  if (!financesSlot || !entrySlot || !logSlot || !dayPage || !ledgerPage) return;

  dayPage.classList.remove("active");
  ledgerPage.classList.remove("active");
  dayPage.classList.add("op-module");
  ledgerPage.classList.add("op-module");
  financesSlot.appendChild(ledgerPage);
  financesSlot.appendChild(dayPage);
  const ledgerEntryPanel = document.getElementById("ledger-entry-panel");
  if (ledgerEntryPanel) entrySlot.appendChild(ledgerEntryPanel);
  _operationsMounted = true;
}

function showFinanceTab(tab) {
  mountOperationsPage();
  const allowed = ["ledger", "day", "entry", "log"];
  const activeTab = allowed.includes(tab) ? tab : "ledger";
  _activeFinanceTab = activeTab;
  const ledgerPage = document.getElementById("page-business-ledger");
  const dayPage = document.getElementById("page-day");
  const entrySlot = document.getElementById("finance-entry-slot");
  const logSlot = document.getElementById("finance-log-slot");
  if (ledgerPage) ledgerPage.classList.toggle("active", activeTab === "ledger");
  if (dayPage) dayPage.classList.toggle("active", activeTab === "day");
  if (entrySlot) {
    entrySlot.hidden = activeTab !== "entry";
    if (activeTab === "entry") {
      entrySlot.querySelector("#ledger-entry-panel")?.removeAttribute("hidden");
      if (!_activeFinanceSection) filterBalanceSheetEntryTypes(null);
    }
  }
  if (logSlot) logSlot.hidden = activeTab !== "log";
  for (const name of allowed) {
    const button = document.getElementById("finance-tab-" + name);
    if (button) {
      const selected = name === activeTab;
      button.classList.toggle("active", selected);
      button.setAttribute("aria-selected", selected ? "true" : "false");
    }
  }
  if (activeTab === "day") {
    updateDayLiveStats();
    renderDaySessionsList();
    renderDayState();
  } else if (activeTab === "ledger") {
    renderBusinessLedger();
  } else if (activeTab === "log") {
    renderFinanceLog();
  }
  saveLastView();
}

function showOperationsTab() {
  mountOperationsPage();
  showFinanceTab(_activeFinanceTab);
}

function resolvePageRoute(id) {
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor") {
    _activeInventoryTab =
      id === "list" ? "stock" : id === "monitor" ? "stock-control" : id;
    return "inventory";
  }
  if (id === "day" || id === "finance" || id === "business-ledger") {
    return "operations";
  }
  if (id === "history") {
    _activeSalesTab = "history";
    return "sell";
  }
  return id;
}

function showPage(id) {
  id = resolvePageRoute(id);
  document
    .querySelectorAll(".page")
    .forEach((p) => p.classList.remove("active"));
  document
    .querySelectorAll(".nav-btn")
    .forEach((b) => b.classList.remove("active"));
  const pageEl = document.getElementById(
    id === "item-detail"
      ? "detail-sheet"
      : id === "sell-form"
        ? "sell-modal"
        : "page-" + id,
  );
  if (pageEl) pageEl.classList.add("active");
  const tabId =
    id === "item-detail"
      ? navAccessKey(window._detailReturnPage || "inventory")
      : id === "sell-form"
        ? "sell"
        : id;
  const tabEl = document.getElementById("tab-" + tabId);
  if (tabEl) tabEl.classList.add("active");
  if (id === "dash") renderDashboard();
  if (id === "inventory") showInventoryTab(_activeInventoryTab);
  if (id === "operations") showOperationsTab();
  if (id === "day") {
    updateDayLiveStats();
    renderDaySessionsList();
    renderDayState();
  }
  if (id === "sell") showSalesTab(_activeSalesTab);
  if (id === "settings") {
    renderCategorySettings();
    renderUnitsSettings();
    renderMotivationSettings();
    renderWishlistSuppliers();
  }
  if (id === "add") setTimeout(() => setItemMode(_addFormIsRecord), 0);
}

// Guard: wrap showPage to enforce tab access by role
// Defined immediately after showPage so _origShowPage is available at startup
const _origShowPage = showPage;
function dismissTransientWindows(destination) {
  _stockListRenderGeneration += 1;
  _stockMonitorRenderGeneration += 1;
  if (destination !== "item-detail") {
    _detailOpenGeneration += 1;
    document
      .getElementById("detail-sheet")
      ?.classList.remove("active", "open");
    const restockPanel = document.getElementById("restock-panel");
    if (restockPanel) restockPanel.style.display = "none";
    currentDetailId = null;
  }
  if (destination !== "sell-form") {
    if (typeof closeSellModal === "function") closeSellModal(true);
    document
      .getElementById("sell-modal")
      ?.classList.remove("active", "open");
  }
  if (typeof closeInventoryItemMenu === "function")
    closeInventoryItemMenu();
  if (typeof closeShoeSizeActions === "function") closeShoeSizeActions();
  if (typeof closeBulkShoeRestock === "function") closeBulkShoeRestock();
  if (typeof closeStockMonitor === "function") closeStockMonitor();
  if (typeof closeWishlistDetail === "function") closeWishlistDetail();
  if (typeof closePhotoImport === "function") closePhotoImport();
  if (typeof closeSaleDetailSheet === "function") closeSaleDetailSheet();
  if (typeof closePastSessionSheet === "function") closePastSessionSheet();
  if (typeof closeDuplicateDecisionDialog === "function")
    closeDuplicateDecisionDialog();
  document
    .querySelectorAll(".sheet-overlay.open, .sheet-overlay.active")
    .forEach((sheet) => {
      sheet.classList.remove("open", "active");
    });
}

showPage = function (id) {
  if (typeof window.persistSalesCartDraft === "function")
    window.persistSalesCartDraft();
  if (currentUser && !userCanAccessNav(id, currentUser)) {
    toast("Access denied", "err");
    return;
  }
  if (currentUser) localStorage.setItem(KEY_LAST_PAGE, navAccessKey(id));
  clearDayTabLocks();
  dismissTransientWindows(resolvePageRoute(id));
  _origShowPage(id);
};

function navigateToInventory() {
  if (typeof closeSheet === "function") closeSheet();
  if (typeof closeSellModal === "function") closeSellModal();
  if (typeof closeShoeSizeActions === "function") closeShoeSizeActions();
  if (typeof closeBulkShoeRestock === "function") closeBulkShoeRestock();
  if (typeof closeStockMonitor === "function") closeStockMonitor();
  if (typeof closeWishlistDetail === "function") closeWishlistDetail();
  if (typeof closePhotoImport === "function") closePhotoImport();
  if (typeof closeSaleDetailSheet === "function") closeSaleDetailSheet();
  if (typeof closePastSessionSheet === "function") closePastSessionSheet();
  if (typeof closeDuplicateDecisionDialog === "function")
    closeDuplicateDecisionDialog();
  document
    .querySelectorAll(".sheet-overlay.open, .sheet-overlay.active")
    .forEach((sheet) => {
      sheet.classList.remove("open");
      sheet.classList.remove("active");
    });

  _selectedShoeSize = null;
  _selectedShoeSizes.clear();
  _activeInventoryTab = "stock";
  showPage("inventory");
}
window.navigateToInventory = navigateToInventory;

function navigateToStock() {
  goDashNav("stock");
}
window.navigateToStock = navigateToStock;

// ===== TYPES =====
const DEFAULT_TYPES = [
  {
    name: "Footwear",
    emoji: "👟",
    color: "#1e3a5f",
    active: true,
    parentId: null,
    isFootwear: true,
    sortOrder: 1,
  },
  {
    name: "Clothes",
    emoji: "👕",
    color: "#2d1b4e",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 2,
  },
  {
    name: "Plastics",
    emoji: "🪣",
    color: "#1a3a2a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 3,
  },
  {
    name: "Gas",
    emoji: "⛽",
    color: "#1e7a3e",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 4,
  },
  {
    name: "Electronics",
    emoji: "📱",
    color: "#1e2a3a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 5,
  },
  {
    name: "Food",
    emoji: "🍱",
    color: "#3a2a1a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 6,
  },
  {
    name: "Cosmetics",
    emoji: "💄",
    color: "#3a1a2a",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 7,
  },
  {
    name: "General",
    emoji: "📦",
    color: "#1e293b",
    active: true,
    parentId: null,
    isFootwear: false,
    sortOrder: 8,
  },
];

async function normalizeTypeRecords() {
  types = await dbAll("types");
  for (const t of types) {
    let changed = false;
    if (t.active == null) {
      t.active = true;
      changed = true;
    }
    if (t.parentId === undefined || t.parentId === "") {
      if (t.parentId !== null) {
        t.parentId = null;
        changed = true;
      }
    } else {
      const pid = _normTypeId(t.parentId);
      if (pid !== t.parentId) {
        t.parentId = pid;
        changed = true;
      }
    }
    if (t.isFootwear == null) {
      t.isFootwear = _legacyFootwearName(t.name);
      changed = true;
    }
    if (t.sortOrder == null) {
      t.sortOrder = t.id || 0;
      changed = true;
    }
    if (changed) await dbPut("types", t);
  }
  types = await dbAll("types");
}

async function loadTypes() {
  try {
    types = await dbAll("types");
    if (types.length === 0) {
      for (const t of DEFAULT_TYPES) await dbAdd("types", { ...t });
      types = await dbAll("types");
    }
    await normalizeTypeRecords();
    if (!types.some((t) => isFootwearType(t.name))) {
      await dbAdd("types", { ...DEFAULT_TYPES[0] });
      types = await dbAll("types");
      await normalizeTypeRecords();
    }
    renderAllTypeDropdowns();
  } catch (e) {
    console.error("[loadTypes]", e);
    toast("Error: " + e.message, "err");
  }
}

function _categoryHasActiveChildren(typeId) {
  return _activeChildTypes(typeId).length > 0;
}

function _activeChildTypes(parentId) {
  return types
    .filter(
      (t) => _typeParentMatches(t.parentId, parentId) && isCategoryActive(t),
    )
    .sort(_sortTypes);
}

function _typePathToRoot(typeName) {
  const rec = getTypeRecord(typeName);
  if (!rec) return [];
  return [...getCategoryAncestors(rec).reverse(), rec];
}

function _typePathFromId(typeId) {
  const rec = getTypeById(typeId);
  if (!rec) return [];
  return [...getCategoryAncestors(rec).reverse(), rec];
}

function _getCascadePathFromWrap(wrap) {
  if (!wrap) return [];
  try {
    return JSON.parse(wrap.dataset.pathIds || "[]")
      .map((n) => _normTypeId(n))
      .filter((id) => id != null);
  } catch (_) {
    return [];
  }
}

function _setCascadePathOnWrap(wrap, ids) {
  if (wrap) wrap.dataset.pathIds = JSON.stringify(ids || []);
}

function _syncCascadeValueEl(config, rec) {
  const el = config.valueEl;
  if (!el || !rec) {
    if (el) el.value = "";
    return;
  }
  const val = config.valueMode === "id" ? String(rec.id) : rec.name;
  if (el.tagName === "SELECT") {
    let opt = Array.from(el.options).find((o) => o.value === val);
    if (!opt) {
      opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val;
      el.appendChild(opt);
    }
    el.value = val;
  } else {
    el.value = val;
  }
}

/** Committed category from cascade (hidden field or completed path). */
function getCascadeCommittedValue(idPrefix, opts) {
  const requireLeaf = opts?.requireLeaf !== false;
  const valueMode = opts?.valueMode || "name";
  const valueEl = document.getElementById(idPrefix);
  const wrap = document.getElementById(idPrefix + "-cascade");
  const direct = (valueEl?.value || "").trim();
  if (direct) return direct;
  if (!wrap) return "";
  const pathIds = _getCascadePathFromWrap(wrap);
  if (!pathIds.length) return "";
  const deepest = getTypeById(pathIds[pathIds.length - 1]);
  if (!deepest) return "";
  if (requireLeaf && _categoryHasActiveChildren(deepest.id)) return "";
  return valueMode === "id" ? String(deepest.id) : deepest.name;
}

function _resolveCascadePathIds(config, selectedValue, preservePath) {
  const wrap = config.wrap;
  if (selectedValue) {
    if (config.valueMode === "id") {
      const path = _typePathFromId(_normTypeId(selectedValue));
      const ids = path.map((x) => x.id);
      _setCascadePathOnWrap(wrap, ids);
      return ids;
    }
    const path = _typePathToRoot(selectedValue);
    const ids = path.map((x) => x.id);
    _setCascadePathOnWrap(wrap, ids);
    return ids;
  }
  if (preservePath) return _getCascadePathFromWrap(wrap);
  _setCascadePathOnWrap(wrap, []);
  return [];
}

function _updateCascadeBreadcrumb(config, pathIds, committed) {
  const breadcrumb = config.breadcrumbEl;
  if (!breadcrumb) return;
  const pathRecs = pathIds.map((id) => getTypeById(id)).filter(Boolean);
  if (committed && pathRecs.length) {
    breadcrumb.hidden = false;
    breadcrumb.textContent = pathRecs
      .map((t) => (t.emoji || "📦") + " " + t.name)
      .join(" > ");
  } else if (pathRecs.length) {
    breadcrumb.hidden = false;
    breadcrumb.textContent =
      pathRecs.map((t) => (t.emoji || "📦") + " " + t.name).join(" > ") +
      " >...";
  } else {
    breadcrumb.hidden = true;
    breadcrumb.textContent = "";
  }
}

function _catPickBtnHtml(placeholder, selected) {
  if (selected && selected.name) {
    return (
      '<span class="cat-pick-val">' +
      (selected.emoji || "📦") +
      " " +
      escapeHtml(selected.name) +
      "</span>" +
      '<span class="cat-pick-chevron" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>'
    );
  }
  return (
    '<span class="cat-pick-ph">' +
    escapeHtml(placeholder) +
    "</span>" +
    '<span class="cat-pick-chevron" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>'
  );
}

function _appendCascadePickButton(
  wrap,
  config,
  depth,
  parentId,
  currentId,
  currentRec,
) {
  const ph0 = config.placeholder || "Choose category...";
  const phN = config.placeholderSub || "Choose sub-category...";
  const placeholder = depth === 0 ? ph0 : phN;
  const children = _activeChildTypes(parentId);
  const useNativeSelect = ["f-type", "off-type"].includes(config.idPrefix);
  const step = document.createElement("div");
  step.className = "add-cascade-step";
  if (depth > 0 && !useNativeSelect) {
    const lbl = document.createElement("span");
    lbl.className = "add-cascade-step-lbl";
    lbl.textContent = depth === 1 ? "Sub-category" : "Sub-category " + depth;
    step.appendChild(lbl);
  }

  const onSelect = (id) => {
    const newPath = _getCascadePathFromWrap(wrap).slice(0, depth);
    if (id) newPath.push(_normTypeId(id));
    _setCascadePathOnWrap(wrap, newPath);
    syncAddCascadeFootwearDataset(newPath);
    const deepest = newPath.length
      ? getTypeById(newPath[newPath.length - 1])
      : null;
    if (
      deepest &&
      (!config.requireLeaf || !_categoryHasActiveChildren(deepest.id))
    ) {
      _syncCascadeValueEl(config, deepest);
    } else if (config.requireLeaf) {
      if (config.valueEl) config.valueEl.value = "";
    }
    if (config.idPrefix === "f-type")
      applyAddFormFootwearUI(isAddFormFootwearContext());
    let rerenderValue = "";
    if (
      config.requireLeaf &&
      deepest &&
      !_categoryHasActiveChildren(deepest.id)
    ) {
      rerenderValue =
        config.valueMode === "id" ? String(deepest.id) : deepest.name;
    } else if (config.valueEl && config.valueEl.value) {
      rerenderValue = config.valueEl.value;
    }
    config.rerender(rerenderValue, { preservePath: true });
    syncAddCascadeFootwearDataset(newPath);
    if (config.idPrefix === "f-type") onTypeChange();
  };

  if (useNativeSelect) {
    const select = document.createElement("select");
    select.className = "add-select cat-pick-native";
    select.id = config.idPrefix + (depth === 0 ? "-parent" : "-sub-" + depth);
    select.setAttribute("data-depth", String(depth));
    select.setAttribute(
      "aria-label",
      depth === 0 ? "Category" : "Sub-category",
    );
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.textContent = placeholder;
    select.appendChild(placeholderOption);
    children.forEach((child) => {
      const option = document.createElement("option");
      option.value = String(child.id);
      option.textContent = (child.emoji || "📦") + " " + child.name;
      select.appendChild(option);
    });
    select.value = currentId != null ? String(currentId) : "";
    select.addEventListener("change", () => onSelect(select.value));
    step.appendChild(select);
  } else {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-pick-btn" + (currentRec ? " has-value" : "");
    btn.id = config.idPrefix + (depth === 0 ? "-parent" : "-sub-" + depth);
    btn.setAttribute("data-depth", String(depth));
    btn.innerHTML = currentRec
      ? _catPickBtnHtml("", { name: currentRec.name, emoji: currentRec.emoji })
      : _catPickBtnHtml(placeholder, null);
    btn.addEventListener("click", () => {
      if (!children.length) {
        toast(
          depth === 0 ? "No categories available" : "No sub-categories here",
          "err",
        );
        return;
      }
      let subtitle =
        depth === 0 ? "Pick the main category" : "Pick the next level";
      if (parentId) {
        const parentRec = getTypeById(parentId);
        if (parentRec)
          subtitle =
            "Under: " + (parentRec.emoji || "📦") + " " + parentRec.name;
      }
      openCategoryPicker({
        compact: config.idPrefix === "wish-type",
        title: depth === 0 ? "Choose category" : "Choose sub-category",
        subtitle,
        items: children.map((t) => ({
          id: String(t.id),
          name: t.name,
          emoji: t.emoji || "📦",
          hint: _categoryHasActiveChildren(t.id)
            ? "Has more sub-categories"
            : "Use this category",
          hasChildren: _categoryHasActiveChildren(t.id),
        })),
        currentId: currentId ? String(currentId) : "",
        allowClear: true,
        onSelect,
      });
    });
    step.appendChild(btn);
  }

  wrap.appendChild(step);
}

function renderCategoryCascade(config, selectedValue, opts) {
  const wrap = config.wrap;
  if (!wrap) return;
  const preservePath = !!(opts && opts.preservePath);
  const pathIds = _resolveCascadePathIds(config, selectedValue, preservePath);

  wrap.innerHTML = "";
  let parentId = null;
  let depth = 0;

  while (depth < pathIds.length) {
    const rec = getTypeById(pathIds[depth]);
    if (!rec) break;
    _appendCascadePickButton(wrap, config, depth, parentId, rec.id, rec);
    parentId = rec.id;
    depth += 1;
  }

  if (_activeChildTypes(parentId).length) {
    _appendCascadePickButton(wrap, config, depth, parentId, null, null);
  }

  const deepestId = pathIds.length ? pathIds[pathIds.length - 1] : null;
  const deepestRec = deepestId ? getTypeById(deepestId) : null;
  const isComplete =
    deepestRec &&
    (!config.requireLeaf || !_categoryHasActiveChildren(deepestId));

  if (isComplete) {
    _syncCascadeValueEl(config, deepestRec);
  } else if (config.requireLeaf && config.valueEl) {
    config.valueEl.value = "";
  }

  _updateCascadeBreadcrumb(
    config,
    pathIds,
    !!(isComplete && config.valueEl && config.valueEl.value),
  );
  wrap.classList.toggle("is-locked", !!config.locked);

  if (config.idPrefix === "f-type") syncAddCascadeFootwearDataset(pathIds);

  if (!(opts && opts.skipChange) && config.onChange) config.onChange();
}

function _makeCascadeConfig(base) {
  const idPrefix = base.idPrefix || "cat";
  const wrap = base.wrap || document.getElementById(idPrefix + "-cascade");
  return {
    wrap,
    valueEl: base.valueEl,
    valueMode: base.valueMode || "name",
    requireLeaf: base.requireLeaf !== false,
    breadcrumbEl:
      base.breadcrumbEl || document.getElementById(idPrefix + "-breadcrumb"),
    idPrefix,
    placeholder: base.placeholder || "Choose category...",
    placeholderSub: base.placeholderSub || "Choose sub-category...",
    locked: !!base.locked,
    onChange: base.onChange || null,
    rerender(selectedValue, opts) {
      renderCategoryCascade(this, selectedValue, opts);
    },
  };
}

function mountCategoryCascadeField(opts) {
  if (!opts || !opts.valueEl) return;
  const idPrefix = opts.idPrefix || opts.valueEl.id;
  let wrap = opts.wrap || document.getElementById(idPrefix + "-cascade");
  if (!wrap && opts.valueEl.parentNode) {
    wrap = document.createElement("div");
    wrap.id = idPrefix + "-cascade";
    wrap.className = "add-cascade";
    opts.valueEl.classList.add("cat-pick-hidden-select");
    opts.valueEl.parentNode.insertBefore(wrap, opts.valueEl);
  }
  opts.valueEl.classList.add("cat-pick-hidden-select");
  opts.valueEl.setAttribute("tabindex", "-1");
  opts.valueEl.setAttribute("aria-hidden", "true");
  const config = _makeCascadeConfig({ ...opts, wrap, idPrefix });
  renderCategoryCascade(config, opts.valueEl.value || "", { skipChange: true });
  return config;
}

function mountWishTypeCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("wish-type-cascade"),
    valueEl: document.getElementById("wish-type"),
    breadcrumbEl: document.getElementById("wish-type-breadcrumb"),
    idPrefix: "wish-type",
    valueMode: "name",
    requireLeaf: true,
    placeholder: "Category...",
  });
}

function mountOffTypeCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("off-type-cascade"),
    valueEl: document.getElementById("off-type"),
    idPrefix: "off-type",
    valueMode: "name",
    requireLeaf: true,
    placeholder: "Category?",
    placeholderSub: "Sub-category?",
  });
}

function mountNewSubParentCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("new-sub-parent-cascade"),
    valueEl: document.getElementById("new-sub-parent"),
    breadcrumbEl: document.getElementById("new-sub-parent-breadcrumb"),
    idPrefix: "new-sub-parent",
    valueMode: "id",
    requireLeaf: false,
    placeholder: "Parent category (optional - leave blank for top-level)",
  });
}

function renderAddTypeCascade(selectedTypeName, opts) {
  const hidden = UI.el("f-type");
  if (!hidden) return;
  const config = _makeCascadeConfig({
    wrap: document.getElementById("f-type-cascade"),
    valueEl: hidden,
    valueMode: "name",
    requireLeaf: true,
    breadcrumbEl: document.getElementById("f-type-breadcrumb"),
    idPrefix: "f-type",
    locked: hidden.disabled,
    placeholder: "Category?",
    placeholderSub: "Sub-category?",
    // Do not close over opts.skipTypeChange - config.rerender() reuses this callback after
    // renderTypeSelect({ skipTypeChange: true }), which would block onTypeChange forever.
    onChange: () => onTypeChange(),
  });
  const selectedName =
    selectedTypeName != null ? selectedTypeName : hidden.value || "";
  const cascadeOpts = Object.assign({}, opts || {}, {
    skipChange: !!(opts && opts.skipTypeChange),
  });
  renderCategoryCascade(config, selectedName, cascadeOpts);
}

function closeCategoryPicker() {
  const el = document.getElementById("category-picker-sheet");
  if (el) el.remove();
}
window.closeCategoryPicker = closeCategoryPicker;

function openCategoryPicker(opts) {
  closeCategoryPicker();
  const items = (opts && opts.items) || [];
  const sheet = document.createElement("div");
  sheet.id = "category-picker-sheet";
  sheet.className =
    "cat-picker-overlay" + (opts.compact ? " cat-picker-compact" : "");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");

  const renderList = (filter) => {
    const q = (filter || "").trim().toLowerCase();
    const filtered = q
      ? items.filter((it) => (it.name || "").toLowerCase().includes(q))
      : items;
    if (!filtered.length) {
      return '<div class="cat-picker-empty">No categories match your search.</div>';
    }
    return filtered
      .map((it) => {
        const depth = it.depth || 0;
        const pad = depth
          ? ' style="padding-left:' + (12 + depth * 14) + 'px;"'
          : "";
        const sel =
          String(opts.currentId || "") === String(it.id) ? " selected" : "";
        return (
          '<button type="button" class="cat-picker-item' +
          sel +
          '" data-id="' +
          escapeHtml(String(it.id)) +
          '"' +
          pad +
          ">" +
          '<span class="cat-picker-emoji">' +
          (it.emoji || "📦") +
          "</span>" +
          '<span class="cat-picker-body">' +
          '<span class="cat-picker-name">' +
          escapeHtml(it.name || "") +
          "</span>" +
          (it.hint
            ? '<span class="cat-picker-hint">' + escapeHtml(it.hint) + "</span>"
            : "") +
          "</span>" +
          (it.hasChildren ? '<span class="cat-picker-tag">Sub</span>' : "") +
          "</button>"
        );
      })
      .join("");
  };

  sheet.innerHTML =
    '<div class="cat-picker-panel">' +
    '<div class="cat-picker-handle"></div>' +
    '<div class="cat-picker-header">' +
    '<div class="cat-picker-title">' +
    escapeHtml(opts.title || "Choose category") +
    "</div>" +
    (opts.subtitle
      ? '<div class="cat-picker-sub">' + escapeHtml(opts.subtitle) + "</div>"
      : "") +
    "</div>" +
    '<div class="cat-picker-search-wrap">' +
    '<i class="fa-solid fa-magnifying-glass cat-picker-search-icon"></i>' +
    '<input type="search" class="cat-picker-search" placeholder="Search categories..." autocomplete="off" spellcheck="false">' +
    "</div>" +
    '<div class="cat-picker-list">' +
    renderList("") +
    "</div>" +
    (opts.allowClear
      ? '<button type="button" class="cat-picker-clear">Clear selection</button>'
      : "") +
    '<button type="button" class="cat-picker-cancel">Cancel</button>' +
    "</div>";

  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) closeCategoryPicker();
  });
  sheet
    .querySelector(".cat-picker-panel")
    .addEventListener("click", (e) => e.stopPropagation());

  const listEl = sheet.querySelector(".cat-picker-list");
  const searchEl = sheet.querySelector(".cat-picker-search");

  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-picker-item");
    if (!btn) return;
    const id = btn.getAttribute("data-id");
    closeCategoryPicker();
    if (opts.onSelect) opts.onSelect(id || "");
  });

  searchEl.addEventListener("input", () => {
    listEl.innerHTML = renderList(searchEl.value);
  });

  const clearBtn = sheet.querySelector(".cat-picker-clear");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      closeCategoryPicker();
      if (opts.onSelect) opts.onSelect("");
    });
  }
  sheet
    .querySelector(".cat-picker-cancel")
    .addEventListener("click", closeCategoryPicker);

  document.body.appendChild(sheet);
  requestAnimationFrame(() => {
    sheet.classList.add("open");
    if (opts.focusSearch) searchEl.focus();
  });
}
window.openCategoryPicker = openCategoryPicker;

function setAddFormSubtitle(text) {
  const el = document.getElementById("add-form-sub");
  if (!el) return;
  const t = (text || "").trim();
  el.textContent = t;
  el.hidden = !t;
}

function setSaveBtnLabel(label, icon) {
  const sb = UI.el("save-btn");
  if (sb) {
    const ic = icon || "fa-check";
    sb.innerHTML = '<i class="fa-solid ' + ic + '"></i> ' + escapeHtml(label);
  }
  const saveOnlyBtn = UI.el("save-only-btn");
  if (saveOnlyBtn) {
    const editId = UI.el("edit-id")?.value || "";
    saveOnlyBtn.hidden =
      !!editId ||
      label === "Save" ||
      label === "Save new sizes";
  }
}

function setRestockBanner(show, message) {
  const banner = document.getElementById("restock-mode-banner");
  if (!banner) return;
  banner.style.display = "none";
}

const _RESTOCK_PRICING_TITLE =
  '<span class="add-step-badge">3</span> Stock &amp; pricing';
const _RESTOCK_QTY_TITLE = "Add to stock";

function _mountRestockPricingSection() {
  const view = document.getElementById("restock-view");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!view || !stdPricing) return;
  if (!view.contains(stdPricing)) view.appendChild(stdPricing);
  stdPricing.style.display = "block";
  const shoePanel = document.getElementById("shoe-size-panel");
  if (shoePanel) shoePanel.style.display = "none";
}

function _unmountRestockPricingSection() {
  const flow = document.querySelector("#page-add .add-flow");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!flow || !stdPricing) return;
  const entryCard = flow.querySelector(".add-entry-card");
  const view = document.getElementById("restock-view");
  if (entryCard && view?.contains(stdPricing)) {
    const footer = entryCard.querySelector(".add-footer");
    entryCard.insertBefore(stdPricing, footer || null);
  }
  stdPricing.style.removeProperty("display");
}

function showRestockView(meta) {
  const page = document.getElementById("page-add");
  const view = document.getElementById("restock-view");
  const flow = document.querySelector("#page-add .add-flow");
  if (page) page.classList.add("restock-mode");
  if (view) view.hidden = false;
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.display = "none";
        });
    }
  }
  _mountRestockPricingSection();

  const setCell = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val != null && val !== "" ? val : "-";
  };
  setCell("rs-code", meta.code);
  setCell("rs-name", meta.name);
  const typeObj = meta.type ? getTypeObj(meta.type) : null;
  setCell(
    "rs-category",
    typeObj ? (typeObj.emoji || "📦") + " " + meta.type : meta.type,
  );
  const sizeRow = document.getElementById("rs-size-row");
  if (sizeRow) sizeRow.hidden = meta.size == null;
  setCell("rs-size", meta.size != null ? String(meta.size) : "");
  const stockEl = document.getElementById("rs-stock");
  if (stockEl) {
    const stock =
      meta.stock != null && Number.isFinite(Number(meta.stock))
        ? Math.max(0, Number(meta.stock))
        : null;
    const stockUnit = meta.stockUnit || "";
    if (view) {
      view.dataset.stock = stock == null ? "" : String(stock);
      view.dataset.stockUnit = stockUnit;
    }
    stockEl.textContent = stock != null ? fmtN(stock) + stockUnit : "-";
    stockEl.classList.toggle("rs-stock-out", stock === 0);
    stockEl.classList.toggle("rs-stock-ok", stock != null && stock > 0);
  }
  setCell("rs-buy", meta.buy != null ? fmt(meta.buy) : "-");
  setCell("rs-sell", meta.sell != null ? fmt(meta.sell) : "-");

  setRestockBanner(false);
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.hidden = false;
    ml.textContent =
      meta.size != null ? "Restock - Size " + meta.size : "Restock";
  }
  setAddFormSubtitle(
    meta.code ? meta.code + (meta.name ? " - " + meta.name : "") : "",
  );

  const sizeLabel = meta.size != null ? String(meta.size) : "";
  setSaveBtnLabel(
    sizeLabel ? "RESTOCK (" + sizeLabel + ")" : "RESTOCK",
    "fa-boxes-stacked",
  );
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_QTY_TITLE;

  const qtyEl = UI.el("f-qty");
  if (qtyEl) {
    qtyEl.placeholder = "Qty to add *";
    qtyEl.disabled = false;
    qtyEl.style.opacity = "1";
    qtyEl.style.cursor = "";
  }
  ["f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "1";
      el.style.cursor = "";
    }
  });
  updateRestockPreview();
  const generation = ++_restockViewGeneration;
  setTimeout(() => {
    if (
      generation === _restockViewGeneration &&
      document.getElementById("page-add")?.classList.contains("active")
    )
      qtyEl?.focus();
  }, 120);
}

function updateRestockPreview() {
  const update = (inputId, containerId, outputId) => {
    const input = document.getElementById(inputId);
    const container = document.getElementById(containerId);
    const output = document.getElementById(outputId);
    if (!input || !container || !output || container.dataset.stock == null)
      return;
    const current = Math.max(0, Number(container.dataset.stock) || 0);
    const added = Number(input.value);
    const next = current + (Number.isInteger(added) && added > 0 ? added : 0);
    output.textContent = fmtN(next) + (container.dataset.stockUnit || "");
  };
  update("f-qty", "restock-view", "rs-after-stock");
  update("restock-qty", "restock-panel", "restock-after-stock");
}

function adjustRestockQty(inputId, amount) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const current = Number(input.value);
  const next = Math.max(
    0,
    Math.min(
      999999,
      (Number.isInteger(current) && current > 0 ? current : 0) +
        Number(amount || 0),
    ),
  );
  input.value = next > 0 ? String(next) : "";
  updateRestockPreview();
  if (inputId === "f-qty") updateProfitPreview();
}
window.updateRestockPreview = updateRestockPreview;
window.adjustRestockQty = adjustRestockQty;

function hideRestockView() {
  _restockViewGeneration += 1;
  const page = document.getElementById("page-add");
  if (page) page.classList.remove("restock-mode");
  const view = document.getElementById("restock-view");
  if (view) {
    view.hidden = true;
    delete view.dataset.stock;
    delete view.dataset.stockUnit;
  }
  _unmountRestockPricingSection();
  const flow = document.querySelector("#page-add .add-flow");
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.removeProperty("display");
        });
    }
  }
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_PRICING_TITLE;
  const qtyEl = UI.el("f-qty");
  if (qtyEl) qtyEl.placeholder = "How many items are in stock?";
  if (typeof onTypeChange === "function") onTypeChange();
}

function resetShoeUiPanels() {
  _shoeState.perSizeMode = false;
  if (typeof setShoeMode === "function") setShoeMode("shared");
  const picker = document.getElementById("shoe-size-picker");
  if (picker) picker.hidden = true;
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap) sharedWrap.style.display = "block";
  if (perSizeWrap) perSizeWrap.style.display = "none";
  const szWrap = UI.el("shoe-rows-wrap");
  if (!_isFootwearAddFormActive() && szWrap) szWrap.style.display = "none";
  renderShoeSizeButtons();
  showShoePricingPanel();
}

function setAddFormType(typeName, opts) {
  const hidden = UI.el("f-type");
  if (!hidden) return;
  hidden.value = typeName || "";
  renderAddTypeCascade(typeName || "", {
    skipTypeChange: opts && opts.skipTypeChange,
  });
}

function setAddTypeLocked(locked) {
  const hidden = UI.el("f-type");
  if (hidden) hidden.disabled = !!locked;
  const wrap = document.getElementById("f-type-cascade");
  if (wrap) wrap.classList.toggle("is-locked", !!locked);
}

function renderAllTypeDropdowns() {
  renderAddTypeCascade(UI.el("f-type")?.value || "", { skipTypeChange: true });
  mountWishTypeCascade();
  mountOffTypeCascade();
  mountNewSubParentCascade();
  renderTypeChips();
}

function renderTypeSelect() {
  renderAddTypeCascade(UI.el("f-type")?.value || "", { skipTypeChange: true });
}

function updateCategoryScrollButtons(navigation) {
  const scroller = navigation.querySelector("[data-category-filter-scroll]");
  const backwardButton = navigation.querySelector('[data-category-scroll="-1"]');
  const forwardButton = navigation.querySelector('[data-category-scroll="1"]');
  if (!scroller || !backwardButton || !forwardButton) return;

  const maxScrollLeft = Math.max(
    0,
    scroller.scrollWidth - scroller.clientWidth,
  );
  backwardButton.disabled = maxScrollLeft <= 1 || scroller.scrollLeft <= 1;
  forwardButton.disabled =
    maxScrollLeft <= 1 || scroller.scrollLeft >= maxScrollLeft - 1;
}

window.addEventListener("resize", () => {
  document
    .querySelectorAll(".inventory-category-navigation")
    .forEach(updateCategoryScrollButtons);
});

function handleCategoryScrollClick(event) {
  const button = event.target.closest("[data-category-scroll]");
  if (!button || button.disabled) return;
  const navigation = button.closest(".inventory-category-navigation");
  const scroller = navigation?.querySelector("[data-category-filter-scroll]");
  if (!scroller) return;

  const direction = Number(button.dataset.categoryScroll);
  scroller.scrollBy({
    left: direction * Math.max(scroller.clientWidth * 0.8, 120),
    behavior: "auto",
  });
}

document.addEventListener("click", handleCategoryScrollClick);

function renderTypeChips() {
  const chipContainers = document.querySelectorAll("[data-stocklist-chips]");
  if (!chipContainers.length) return;
  const topActive = types
    .filter((t) => t.parentId == null && isCategoryActive(t))
    .sort(_sortTypes);
  const options = [
    { value: "all", label: "All items" },
    {
      value: "incomplete",
      label: "Incomplete",
    },
    ...topActive.map((type) => ({
      value: type.name,
      label: type.name,
    })),
  ];
  const selectedOption =
    options.find((option) => option.value === activeTypeFilter) || options[0];
  const pinnedOption = options[0];
  const scrollableOptions = options.slice(1);
  if (activeTypeFilter !== selectedOption.value)
    activeTypeFilter = selectedOption.value;
  chipContainers.forEach((chips) => {
    chips.innerHTML = `
      <div class="inventory-category-filter-group">
        <div class="inventory-category-navigation">
          <button
            type="button"
            class="inventory-category-chip inventory-category-chip-pinned${activeTypeFilter === pinnedOption.value ? " active" : ""}"
            data-type-filter="${escapeHtml(pinnedOption.value)}"
            aria-pressed="${activeTypeFilter === pinnedOption.value}"
          >${escapeHtml(pinnedOption.label)}</button>
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="-1"
            aria-label="Scroll categories backward"
            title="Previous categories"
            disabled
          ><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
          <div class="inventory-filter-bar" data-category-filter-scroll role="group" aria-label="Filter stock by category">
          ${scrollableOptions
            .map(
              (option) => `
                <button
                  type="button"
                  class="inventory-category-chip${activeTypeFilter === option.value ? " active" : ""}"
                  data-type-filter="${escapeHtml(option.value)}"
                  aria-pressed="${activeTypeFilter === option.value}"
                >${escapeHtml(option.label)}</button>`,
            )
            .join("")}
          </div>
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="1"
            aria-label="Scroll categories forward"
            title="Next categories"
            disabled
          ><span aria-hidden="true">&gt;</span></button>
        </div>
      </div>`;
    chips.querySelectorAll("[data-type-filter]").forEach((button) => {
      button.addEventListener("click", () =>
        setTypeFilter(button.dataset.typeFilter),
      );
    });
    chips
      .querySelectorAll(".inventory-category-navigation")
      .forEach((navigation) => {
        const scroller = navigation.querySelector(
          "[data-category-filter-scroll]",
        );
        scroller.addEventListener(
          "scroll",
          () => updateCategoryScrollButtons(navigation),
          { passive: true },
        );
        updateCategoryScrollButtons(navigation);
      });
  });
}

function setTrackingFilter(name) {
  if (!["all", "record", "track"].includes(name)) return;
  activeTrackingFilter = name;
  renderList();
}

function setTypeFilter(name) {
  activeTypeFilter = name;
  renderList();
  requestAnimationFrame(() => {
    document
      .querySelectorAll('[data-category-filter-scroll]')
      .forEach((scroller) => {
        const button = Array.from(
          scroller.querySelectorAll("[data-type-filter]"),
        ).find(
          (chip) => chip.dataset.typeFilter === name,
        );
        if (!button) return;
        const scrollerRect = scroller.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        if (
          buttonRect.left < scrollerRect.left ||
          buttonRect.right > scrollerRect.right
        ) {
          scroller.scrollTo({
            left:
              scroller.scrollLeft +
              buttonRect.left -
              scrollerRect.left -
              (scrollerRect.width - buttonRect.width) / 2,
            behavior: "smooth",
          });
        }
      });
  });
}

async function renderCategorySettings() {
  try {
    types = await dbAll("types");
    await normalizeTypeRecords();
    renderAllTypeDropdowns();
    // Populate saved Gemini key status
    const saved = getGeminiKey();
    const keyInp = document.getElementById("gemini-api-key-input");
    if (keyInp) keyInp.value = saved ? saved.slice(0, 8) + "••••••••••••" : "";
    _aiUpdateKeyUI(!!saved);
    const list = document.getElementById("categories-list");
    if (!list) return;
    if (!types.length) {
      list.innerHTML =
        '<div style="color:var(--muted);font-size:13px;padding:8px;">No categories yet</div>';
      return;
    }
    mountNewSubParentCascade();

    const countDescendants = (id) => collectCategoryDescendantIds(id).length;

    const rowHtml = (t, depth) => {
      const active = t.active !== false;
      const footwear = isFootwearType(t.name);
      const subCount = countDescendants(t.id);
      const pad = 12 + Math.min(depth, 12) * 14;
      return (
        '<div class="cat-row' +
        (depth ? " cat-sub" : "") +
        '" data-id="' +
        t.id +
        '" style="padding-left:' +
        pad +
        'px;">' +
        '<div class="cat-row-main">' +
        '<span class="cat-emoji">' +
        (t.emoji || "📦") +
        "</span>" +
        '<div class="cat-info">' +
        '<div class="cat-name">' +
        escapeHtml(t.name) +
        (depth
          ? ' <span class="cat-subcount">L' + (depth + 1) + "</span>"
          : "") +
        (subCount
          ? ' <span class="cat-subcount">' + subCount + " nested</span>"
          : "") +
        "</div>" +
        '<div class="cat-meta">' +
        (active ? "Active in dropdowns" : "Hidden from dropdowns") +
        (footwear ? " - Size-grid mode" : "") +
        "</div>" +
        "</div>" +
        '<div class="cat-toggles">' +
        '<button type="button" class="cat-toggle' +
        (active ? " on" : "") +
        '" onclick="toggleCategoryActive(' +
        t.id +
        ')" title="Show in dropdowns">' +
        (active ? "ON" : "OFF") +
        "</button>" +
        '<button type="button" class="cat-toggle foot' +
        (footwear ? " on" : "") +
        '" onclick="toggleCategoryFootwear(' +
        t.id +
        ')" title="Use shoe size grid">' +
        "Sizes</button>" +
        '<button type="button" class="type-del" onclick="deleteType(' +
        t.id +
        ')">X</button>' +
        "</div>" +
        "</div>" +
        "</div>"
      );
    };

    let html = "";
    walkCategoryTree((rec, depth) => {
      html += rowHtml(rec, depth);
    });
    list.innerHTML = html;
  } catch (e) {
    console.error("[renderCategorySettings]", e);
    toast("Error loading categories: " + e.message, "err");
  }
}

window.renderCategorySettings = renderCategorySettings;
window.renderTypes = renderCategorySettings;

async function toggleCategoryActive(id) {
  const t = types.find((x) => x.id === id);
  if (!t) return;
  t.active = t.active === false;
  await dbPut("types", t);
  await loadTypes();
  renderCategorySettings();
}

async function toggleCategoryFootwear(id) {
  const t = types.find((x) => x.id === id);
  if (!t) return;
  t.isFootwear = !t.isFootwear;
  await dbPut("types", t);
  await loadTypes();
  renderCategorySettings();
  toast(
    t.isFootwear
      ? "Size-grid mode ON for " + t.name
      : "Size-grid mode OFF for " + t.name,
    "ok",
  );
}
window.toggleCategoryActive = toggleCategoryActive;
window.toggleCategoryFootwear = toggleCategoryFootwear;

function pickEmoji(el) {
  document.querySelectorAll(".ep").forEach((e) => e.classList.remove("sel"));
  el.classList.add("sel");
  selectedEmoji = el.dataset.e;
}

// Single "Add category" form covers both cases: no parent selected in the
// cascade -> top-level category; parent selected -> sub-category under it
// (replaces the old separate addType()/addSubCategory() + their two forms).
async function addCategoryOrSub() {
  try {
    const name = (document.getElementById("new-type-name")?.value || "").trim();
    if (!name) {
      toast("Enter a category name", "err");
      return;
    }
    if (types.find((t) => t.name.toLowerCase() === name.toLowerCase())) {
      toast("Category already exists", "err");
      return;
    }

    const parentRaw = document.getElementById("new-sub-parent")?.value;
    const parentId = parentRaw ? parseInt(parentRaw, 10) : null;
    const parent = parentId ? getTypeById(parentId) : null;

    const isFootwear = parent
      ? isFootwearType(parent.name)
      : document.getElementById("new-type-footwear")?.checked || false;
    const sortOrder = parentId
      ? types.filter((t) => _typeParentMatches(t.parentId, parentId)).length + 1
      : types.length + 1;

    await dbAdd("types", {
      name,
      emoji: parent?.emoji || selectedEmoji,
      color: parent?.color || "#1e293b",
      active: true,
      parentId,
      isFootwear,
      sortOrder,
    });

    document.getElementById("new-type-name").value = "";
    const ft = document.getElementById("new-type-footwear");
    if (ft) ft.checked = false;

    await loadTypes();
    renderCategorySettings();
    toast(parentId ? "Sub-category added" : "Category added", "ok");
  } catch (e) {
    console.error("[addCategoryOrSub]", e);
    toast("Error: " + e.message, "err");
  }
}
window.addCategoryOrSub = addCategoryOrSub;

async function deleteType(id) {
  try {
    const allItems = await dbAll("items");
    const typeObj = getTypeById(id);
    const descIds = collectCategoryDescendantIds(id);
    const descRecords = descIds.map((did) => getTypeById(did)).filter(Boolean);
    const namesToCheck = [
      typeObj?.name,
      ...descRecords.map((t) => t.name),
    ].filter(Boolean);
    const inUse = allItems.filter((i) => namesToCheck.includes(i.type)).length;
    let msg = 'Delete "' + (typeObj ? typeObj.name : "this category") + '"?';
    if (descIds.length)
      msg +=
        "\n\nAlso deletes " +
        descIds.length +
        " nested sub-categor" +
        (descIds.length === 1 ? "y" : "ies") +
        ".";
    if (inUse > 0)
      msg +=
        "\n\n" +
        inUse +
        " item(s) still use these names - they will keep the label.";
    if (!confirm(msg)) return;
    for (const did of descIds) await dbDelete("types", did);
    await dbDelete("types", id);
    await loadTypes();
    await renderCategorySettings();
    await renderList();
    await renderDashboard();
    updateHeader();
    toast("Category deleted", "ok");
  } catch (e) {
    console.error("[deleteType]", e);
    toast("Error: " + e.message, "err");
  }
}

// ===== PROFIT PREVIEW =====
function updateProfitPreview() {
  const buy = parsePriceInput(UI.el("f-buy")?.value) || 0;
  const sell = parsePriceInput(UI.el("f-sell")?.value) || 0;
  const sellMin = parsePriceInput(UI.el("f-sell-min")?.value) || 0;
  const qty = parseInt(UI.el("f-qty")?.value) || 0;
  const preview = UI.el("profit-preview");
  if (!preview) return;

  if (buy > 0 && sell > 0) {
    const profitMax = sell - buy;
    const profitMin = sellMin > 0 ? sellMin - buy : profitMax;
    const hasRange = sellMin > 0 && sellMin < sell;
    const marginMax = ((profitMax / sell) * 100).toFixed(1);
    const colorMax = profitMax >= 0 ? "var(--green)" : "var(--red)";
    const colorMin = profitMin >= 0 ? "var(--green)" : "var(--red)";

    const ppProfit = document.getElementById("pp-profit");
    const ppMargin = document.getElementById("pp-margin");
    const ppTotal = document.getElementById("pp-total");
    const ppTotalRow = document.getElementById("pp-total-row");

    if (ppProfit) {
      ppProfit.textContent = hasRange
        ? (profitMin >= 0 ? "+" : "") +
          fmt(profitMin) +
          " – " +
          (profitMax >= 0 ? "+" : "") +
          fmt(profitMax)
        : (profitMax >= 0 ? "+" : "") + fmt(profitMax);
      ppProfit.style.color = colorMin;
    }
    if (ppMargin) {
      ppMargin.textContent = marginMax + "%";
      ppMargin.style.color = profitMax >= 0 ? "var(--accent)" : "var(--red)";
    }

    if (qty > 0) {
      if (ppTotal) {
        ppTotal.textContent = hasRange
          ? (profitMin >= 0 ? "+" : "") +
            fmt(profitMin * qty) +
            " – " +
            (profitMax >= 0 ? "+" : "") +
            fmt(profitMax * qty)
          : (profitMax >= 0 ? "+" : "") + fmt(profitMax * qty);
        ppTotal.style.color = colorMin;
      }
      if (ppTotalRow) ppTotalRow.style.display = "";
    } else {
      if (ppTotalRow) ppTotalRow.style.display = "none";
    }

    const ppBuy = document.getElementById("pp-buy");
    const ppSell = document.getElementById("pp-sell");
    if (ppBuy) ppBuy.textContent = fmt(buy);
    if (ppSell)
      ppSell.textContent = hasRange
        ? fmt(sellMin) + " – " + fmt(sell)
        : fmt(sell);

    preview.style.display = "block";
  } else {
    preview.style.display = "none";
  }
}

// ===== PHOTO STORAGE & COMPRESSION =====
// Photos live in IndexedDB ("photos" store) as compressed data URLs (WebP or JPEG).
// An in-memory cache keeps getItemPhoto/getWishPhoto synchronous for list rendering.
const PHOTO_PRESETS = Object.freeze({
  item: Object.freeze({
    maxW: 512,
    maxH: 512,
    maxBytes: 80000,
    minQuality: 0.4,
  }),
  wish: Object.freeze({
    maxW: 480,
    maxH: 480,
    maxBytes: 65000,
    minQuality: 0.4,
  }),
});
const _photoCache = new Map();
let _photoMimeWebp = null;

function _photoKey(kind, id) {
  return kind + "_" + id;
}

function dataUrlByteLength(dataUrl) {
  const base64 = (dataUrl || "").split(",")[1] || "";
  return Math.ceil((base64.length * 3) / 4);
}

function _canvasSupportsMime(mime) {
  if (mime !== "image/webp") return true;
  if (_photoMimeWebp === null) {
    const c = document.createElement("canvas");
    c.width = c.height = 2;
    _photoMimeWebp = c
      .toDataURL("image/webp", 0.5)
      .startsWith("data:image/webp");
  }
  return _photoMimeWebp;
}

function compressImageDataUrl(dataUrl, maxW, maxH, quality, mime) {
  const maxHeight = maxH || maxW;
  const outMime = mime || "image/jpeg";
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const scale = Math.min(1, maxW / img.width, maxHeight / img.height);
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const useMime = _canvasSupportsMime(outMime) ? outMime : "image/jpeg";
      resolve(canvas.toDataURL(useMime, quality));
    };
    img.onerror = () => reject(new Error("Invalid image"));
    img.src = dataUrl;
  });
}

async function compressImageForStorage(source, presetName) {
  const preset = PHOTO_PRESETS[presetName] || PHOTO_PRESETS.item;
  let dataUrl =
    typeof source === "string"
      ? source
      : await compressImageFile(source, Math.max(preset.maxW, 640), 0.82);
  const mimes = _canvasSupportsMime("image/webp")
    ? ["image/webp", "image/jpeg"]
    : ["image/jpeg"];
  let best = dataUrl;
  for (const mime of mimes) {
    let quality = 0.78;
    while (quality >= preset.minQuality) {
      const candidate = await compressImageDataUrl(
        dataUrl,
        preset.maxW,
        preset.maxH,
        quality,
        mime,
      );
      best = candidate;
      if (dataUrlByteLength(candidate) <= preset.maxBytes) return candidate;
      quality -= 0.07;
    }
  }
  return best;
}

function compressImageFile(file, maxW, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (ev) =>
      compressImageDataUrl(ev.target.result, maxW, maxW, quality)
        .then(resolve)
        .catch(reject);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function initPhotoStore() {
  if (!db || !db.objectStoreNames.contains("photos")) return;
  try {
    const rows = await dbAll("photos");
    rows.forEach((r) => {
      if (r && r.key && r.dataUrl) _photoCache.set(r.key, r.dataUrl);
    });
    await _migrateLegacyLocalStoragePhotos();
  } catch (e) {
    console.warn("[initPhotoStore]", e);
  }
}

async function _migrateLegacyLocalStoragePhotos() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith("item_photo_") || k.startsWith("wish_photo_")))
      keys.push(k);
  }
  if (!keys.length) return;
  for (const k of keys) {
    const raw = localStorage.getItem(k);
    if (!raw) {
      localStorage.removeItem(k);
      continue;
    }
    let storeKey = null;
    let preset = "item";
    if (k.startsWith("item_photo_")) {
      storeKey = _photoKey("item", k.slice("item_photo_".length));
    } else {
      storeKey = _photoKey("wish", k.slice("wish_photo_".length));
      preset = "wish";
    }
    if (_photoCache.has(storeKey)) {
      localStorage.removeItem(k);
      continue;
    }
    try {
      await _persistPhoto(storeKey, raw, preset);
    } catch (_) {
      /* keep in localStorage if migrate fails */
    }
    localStorage.removeItem(k);
  }
}

async function _persistPhoto(key, dataUrl, presetName) {
  const compressed = await compressImageForStorage(dataUrl, presetName);
  const mime = (compressed.match(/^data:([^;]+);/) || [])[1] || "image/jpeg";
  const record = {
    key,
    dataUrl: compressed,
    mime,
    bytes: dataUrlByteLength(compressed),
    updatedAt: new Date().toISOString(),
  };
  await dbPut("photos", record);
  _photoCache.set(key, compressed);
  return compressed;
}

function getItemPhoto(itemId) {
  const key = _photoKey("item", itemId);
  if (_photoCache.has(key)) return _photoCache.get(key);
  return localStorage.getItem("item_photo_" + itemId) || null;
}

async function setItemPhoto(itemId, dataUrl) {
  if (!dataUrl) return;
  try {
    await _persistPhoto(_photoKey("item", itemId), dataUrl, "item");
    localStorage.removeItem("item_photo_" + itemId);
  } catch (e) {
    console.warn("[setItemPhoto]", e);
    try {
      const compressed = await compressImageForStorage(dataUrl, "item");
      localStorage.setItem("item_photo_" + itemId, compressed);
      _photoCache.set(_photoKey("item", itemId), compressed);
    } catch (_) {
      toast("Storage full - photo not saved", "err");
    }
  }
}

async function removeItemPhoto(itemId) {
  const key = _photoKey("item", itemId);
  _photoCache.delete(key);
  localStorage.removeItem("item_photo_" + itemId);
  if (db && db.objectStoreNames.contains("photos")) {
    try {
      await dbDelete("photos", key);
    } catch (_) {
      /* intentionally ignored */
    }
  }
}

function getWishPhoto(wishId) {
  const key = _photoKey("wish", wishId);
  if (_photoCache.has(key)) return _photoCache.get(key);
  return localStorage.getItem("wish_photo_" + wishId) || null;
}

async function setWishPhoto(wishId, dataUrl) {
  if (!dataUrl) return;
  try {
    await _persistPhoto(_photoKey("wish", wishId), dataUrl, "wish");
    localStorage.removeItem("wish_photo_" + wishId);
  } catch (e) {
    console.warn("[setWishPhoto]", e);
    try {
      const compressed = await compressImageForStorage(dataUrl, "wish");
      localStorage.setItem("wish_photo_" + wishId, compressed);
      _photoCache.set(_photoKey("wish", wishId), compressed);
    } catch (_) {
      toast("Storage full - photo not saved", "err");
    }
  }
}

async function removeWishPhoto(wishId) {
  const key = _photoKey("wish", wishId);
  _photoCache.delete(key);
  localStorage.removeItem("wish_photo_" + wishId);
  if (db && db.objectStoreNames.contains("photos")) {
    try {
      await dbDelete("photos", key);
    } catch (_) {
      /* intentionally ignored */
    }
  }
}

function clearAllPhotoCache() {
  _photoCache.clear();
}

function _closeImagePickerSheet() {
  const el = document.getElementById("image-picker-sheet");
  if (el) el.remove();
}

let _clipboardPastePending = null;
let _wishlistScreenshotWatchOn = false;

async function _imageBlobToStorage(blob, preset) {
  if (!blob || !blob.size) return null;
  const type = blob.type || "image/png";
  const rough = await compressImageFile(
    new File([blob], "screenshot.jpg", { type }),
    960,
    0.82,
  );
  return compressImageForStorage(rough, preset);
}

async function _readImageFromClipboardItems(items, preset) {
  for (const item of items) {
    const types =
      item.types && item.types.length
        ? [...item.types]
        : ["image/png", "image/jpeg", "image/webp"];
    for (const type of types) {
      if (!type.startsWith("image/")) continue;
      try {
        const blob = await item.getType(type);
        const dataUrl = await _imageBlobToStorage(blob, preset);
        if (dataUrl) return dataUrl;
      } catch (_) {
        /* try next type */
      }
    }
  }
  return null;
}

function _isWishlistVisible() {
  const inv = document.getElementById("page-inventory");
  if (
    inv &&
    inv.classList.contains("active") &&
    _activeInventoryTab === "wishlist"
  )
    return true;
  const wp = document.getElementById("page-wishlist");
  return !!(wp && wp.classList.contains("active"));
}

function cancelClipboardScreenshotWait() {
  if (!_clipboardPastePending) return;
  document.removeEventListener(
    "visibilitychange",
    _clipboardPastePending.onVis,
  );
  window.removeEventListener("focus", _clipboardPastePending.onFocus);
  window.removeEventListener("pageshow", _clipboardPastePending.onPageShow);
  document.removeEventListener("paste", _clipboardPastePending.onPaste, true);
  if (_clipboardPastePending.retryTimers) {
    _clipboardPastePending.retryTimers.forEach((id) => clearTimeout(id));
  }
  if (_clipboardPastePending.timeoutId)
    clearTimeout(_clipboardPastePending.timeoutId);
  const el = document.getElementById("clipboard-wait-overlay");
  if (el) el.remove();
  _clipboardPastePending = null;
}
window.cancelClipboardScreenshotWait = cancelClipboardScreenshotWait;

function _updateClipboardWaitOverlay(state) {
  const el = document.getElementById("clipboard-wait-overlay");
  if (!el) return;
  const importBtn = el.querySelector("#clipboard-wait-import-btn");
  const text = el.querySelector(".clipboard-wait-text");
  if (state === "ready") {
    if (importBtn) importBtn.classList.add("pulse");
    if (text)
      text.textContent =
        "You're back - tap Import now to attach the screenshot.";
  } else if (state === "waiting") {
    if (importBtn) importBtn.classList.remove("pulse");
    if (text)
      text.innerHTML =
        "Open another app, take your screenshot, tap <strong>Done</strong> or <strong>Complete</strong>, then switch back here.";
  }
}

function _showClipboardWaitOverlay() {
  let el = document.getElementById("clipboard-wait-overlay");
  if (el) {
    _updateClipboardWaitOverlay("waiting");
    return el;
  }
  el = document.createElement("div");
  el.id = "clipboard-wait-overlay";
  el.className = "clipboard-wait-overlay";
  el.innerHTML =
    '<div class="clipboard-wait-card">' +
    '<div class="clipboard-wait-icon"><i class="fa-solid fa-paste"></i></div>' +
    '<div class="clipboard-wait-title">Waiting for screenshot</div>' +
    '<p class="clipboard-wait-text">Open another app, take your screenshot, tap <strong>Done</strong> or <strong>Complete</strong>, then switch back here.</p>' +
    '<button type="button" class="clipboard-wait-import" id="clipboard-wait-import-btn">Import now</button>' +
    '<button type="button" class="clipboard-wait-gallery" id="clipboard-wait-gallery-btn">Pick from gallery instead</button>' +
    '<button type="button" class="clipboard-wait-cancel" id="clipboard-wait-cancel-btn">Cancel</button>' +
    "</div>";
  el.querySelector("#clipboard-wait-cancel-btn").addEventListener(
    "click",
    () => {
      cancelClipboardScreenshotWait();
      toast("Screenshot import cancelled", "ok");
    },
  );
  el.querySelector("#clipboard-wait-import-btn").addEventListener(
    "click",
    () => {
      if (_clipboardPastePending && _clipboardPastePending.tryImport) {
        _clipboardPastePending.tryImport(true);
      }
    },
  );
  el.querySelector("#clipboard-wait-gallery-btn").addEventListener(
    "click",
    () => {
      const pending = _clipboardPastePending;
      if (!pending) return;
      const preset = pending.opts.photoPreset || "item";
      const onPick = pending.opts.onPick;
      cancelClipboardScreenshotWait();
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const rough = await compressImageFile(file, 960, 0.82);
          const dataUrl = await compressImageForStorage(rough, preset);
          if (onPick) await onPick(dataUrl);
          toast("Photo attached", "ok");
        } catch (_) {
          toast("Could not load image", "err");
        }
      };
      input.click();
    },
  );
  document.body.appendChild(el);
  return el;
}

async function pasteImageFromClipboard(options) {
  const silent = options && options.silent;
  const preset = (options && options.photoPreset) || "item";

  if (navigator.clipboard && navigator.clipboard.read) {
    try {
      const items = await navigator.clipboard.read();
      const dataUrl = await _readImageFromClipboardItems(items, preset);
      if (dataUrl) return dataUrl;
    } catch (e) {
      console.warn("[clipboard]", e);
      if (!silent) {
        if (e.name === "NotAllowedError") {
          toast("Tap Import now to allow clipboard access", "err");
        } else {
          toast(
            "Could not read clipboard - tap Import now or use Gallery",
            "err",
          );
        }
      }
      return null;
    }
  } else if (!silent) {
    toast(
      "Clipboard not supported - use Gallery and pick your screenshot",
      "err",
    );
  }

  if (!silent) toast("No image in clipboard yet", "err");
  return null;
}
window.pasteImageFromClipboard = pasteImageFromClipboard;

async function _completeScreenshotImport(dataUrl) {
  if (!dataUrl || !_clipboardPastePending) return false;
  const onPick = _clipboardPastePending.opts.onPick;
  cancelClipboardScreenshotWait();
  if (onPick) await onPick(dataUrl);
  toast("Screenshot imported", "ok");
  return true;
}

function startClipboardScreenshotImport(opts) {
  cancelClipboardScreenshotWait();
  const pickOpts = {
    photoPreset: opts.photoPreset || "item",
    onPick: opts.onPick,
  };

  _showClipboardWaitOverlay();

  let importing = false;
  async function tryImport(fromUserTap) {
    if (!_clipboardPastePending || importing) return false;
    importing = true;
    try {
      const dataUrl = await pasteImageFromClipboard({
        silent: !fromUserTap,
        photoPreset: pickOpts.photoPreset,
      });
      if (dataUrl) {
        await _completeScreenshotImport(dataUrl);
        return true;
      }
      if (fromUserTap) {
        toast(
          "No screenshot in clipboard - try Gallery or take the screenshot again",
          "err",
        );
      }
      return false;
    } finally {
      importing = false;
    }
  }

  async function tryImportFromPasteEvent(e) {
    if (!_clipboardPastePending || importing) return;
    const items = e.clipboardData && e.clipboardData.items;
    if (!items || !items.length) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item.type || item.type.indexOf("image") === -1) continue;
      e.preventDefault();
      const file = item.getAsFile();
      if (!file) continue;
      importing = true;
      try {
        const dataUrl = await _imageBlobToStorage(file, pickOpts.photoPreset);
        if (dataUrl) await _completeScreenshotImport(dataUrl);
      } finally {
        importing = false;
      }
      return;
    }
  }

  const retryDelays = [200, 600, 1200, 2200];
  const retryTimers = [];

  const onReturn = () => {
    if (document.visibilityState && document.visibilityState !== "visible")
      return;
    _updateClipboardWaitOverlay("ready");
    retryTimers.forEach((id) => clearTimeout(id));
    retryDelays.forEach((ms) => {
      retryTimers.push(
        setTimeout(() => {
          if (_clipboardPastePending) tryImport(false);
        }, ms),
      );
    });
  };

  const onPaste = (e) => {
    tryImportFromPasteEvent(e);
  };

  _clipboardPastePending = {
    opts: pickOpts,
    tryImport,
    onVis: onReturn,
    onFocus: onReturn,
    onPageShow: onReturn,
    onPaste,
    retryTimers,
    timeoutId: setTimeout(
      () => {
        if (_clipboardPastePending) {
          cancelClipboardScreenshotWait();
          toast("Screenshot import timed out", "err");
        }
      },
      10 * 60 * 1000,
    ),
  };

  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("focus", onReturn);
  window.addEventListener("pageshow", onReturn);
  document.addEventListener("paste", onPaste, true);

  tryImport(false).then((imported) => {
    if (imported || !_clipboardPastePending) return;
    toast("Take screenshot in another app, then return here", "ok");
  });
}
window.startClipboardScreenshotImport = startClipboardScreenshotImport;

function startWishlistScreenshotImport() {
  startClipboardScreenshotImport({
    photoPreset: "wish",
    onPick: async (dataUrl) => {
      _wishFormPhotoData = dataUrl;
      updateWishPhotoPreview();
    },
  });
}
window.startWishlistScreenshotImport = startWishlistScreenshotImport;

function initWishlistScreenshotWatch() {
  if (_wishlistScreenshotWatchOn) return;
  _wishlistScreenshotWatchOn = true;
  const delays = [300, 900, 1800];
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    if (!_isWishlistVisible() || _clipboardPastePending || _wishFormPhotoData)
      return;
    delays.forEach((ms) => {
      setTimeout(async () => {
        if (
          !_isWishlistVisible() ||
          _clipboardPastePending ||
          _wishFormPhotoData
        )
          return;
        const dataUrl = await pasteImageFromClipboard({
          silent: true,
          photoPreset: "wish",
        });
        if (!dataUrl) return;
        _wishFormPhotoData = dataUrl;
        updateWishPhotoPreview();
        toast("Screenshot imported to wishlist", "ok");
      }, ms);
    });
  });
}

function showImagePickerSheet(opts) {
  _closeImagePickerSheet();
  const title = opts.title || "Add photo";
  const sheet = document.createElement("div");
  sheet.id = "image-picker-sheet";
  sheet.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.5);display:flex;align-items:flex-end;justify-content:center;";
  sheet.onclick = (e) => {
    if (e.target === sheet) _closeImagePickerSheet();
  };
  const btnStyle =
    "width:100%;padding:14px;border-radius:var(--r);font-size:15px;font-weight:700;cursor:pointer;font-family:var(--sans);margin-bottom:8px;border:none;";
  sheet.innerHTML =
    '<div style="background:var(--surface);border-radius:20px 20px 0 0;width:100%;max-width:520px;padding:20px 18px 32px;" onclick="event.stopPropagation()">' +
    '<div style="font-size:15px;font-weight:800;color:var(--text);margin-bottom:6px;text-align:center;">' +
    escapeHtml(title) +
    "</div>" +
    '<div style="font-size:11px;color:var(--muted);text-align:center;margin-bottom:14px;line-height:1.4;">Take a photo, pick from gallery, or screenshot in another app and return here to import.</div>' +
    '<button type="button" data-src="camera" style="' +
    btnStyle +
    'background:var(--accent);color:white;">Take photo</button>' +
    '<button type="button" data-src="gallery" style="' +
    btnStyle +
    'background:var(--surface2);color:var(--text);border:1.5px solid var(--border);">Choose from gallery</button>' +
    '<button type="button" data-src="clipboard" style="' +
    btnStyle +
    'background:var(--surface2);color:var(--text);border:1.5px solid var(--border);">Screenshot from another app</button>' +
    '<button type="button" data-src="cancel" style="width:100%;padding:12px;background:transparent;color:var(--muted);border:none;font-size:14px;cursor:pointer;font-family:var(--sans);">Cancel</button>' +
    "</div>";
  sheet.querySelectorAll("button[data-src]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const src = btn.getAttribute("data-src");
      if (src === "cancel") {
        _closeImagePickerSheet();
        return;
      }
      if (src === "clipboard") {
        startClipboardScreenshotImport(opts);
        _closeImagePickerSheet();
        return;
      }
      _closeImagePickerSheet();
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      if (src === "camera") input.capture = "environment";
      input.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const rough = await compressImageFile(file, 960, 0.82);
          const dataUrl = await compressImageForStorage(
            rough,
            opts.photoPreset || "item",
          );
          if (opts.onPick) opts.onPick(dataUrl, { fileName: file.name || "" });
        } catch (err) {
          toast("Could not load image", "err");
        }
      };
      input.click();
    });
  });
  document.body.appendChild(sheet);
}
window.showImagePickerSheet = showImagePickerSheet;

function triggerPhotoUpload(itemId, event) {
  event.stopPropagation();
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      await setItemPhoto(itemId, dataUrl);
      renderList();
      toast("Photo saved", "ok");
    },
  });
}

// ===== ADD FORM PHOTO =====
let _addFormPhotoData = null;

function triggerAddPhotoUpload() {
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      _addFormPhotoData = dataUrl;
      const photoImg = document.getElementById("add-photo-img");
      const placeholder = document.getElementById("add-photo-placeholder");
      const removeBtn = document.getElementById("add-photo-remove");
      if (photoImg) {
        photoImg.src = _addFormPhotoData;
        photoImg.style.display = "block";
      }
      if (placeholder) placeholder.style.display = "none";
      if (removeBtn) removeBtn.style.display = "block";
      const pv = _photoViewerRegistry.get("add");
      if (pv) requestAnimationFrame(() => pv.reset());
      toast("Photo ready", "ok");
    },
  });
}

// ===== WISHLIST PHOTO =====
let _wishFormPhotoData = null;

/** e.g. "YS5981-1 36-42.jpg" to { shoeCode: "YS5981-1", itemName: "YS5981-1 36-42" } */
function parseWishPhotoFileName(fileName) {
  if (!fileName || typeof fileName !== "string") return null;
  const base = fileName
    .trim()
    .replace(/\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i, "")
    .trim();
  if (!base) return null;

  const itemName = base;
  const sizeRangeRe = /\d+\s*[-–-]\s*\d+/;
  const normCode = (s) =>
    String(s || "")
      .trim()
      .toUpperCase();

  // "CODE-1 36-42" or "YS5981 36-42" (space before size range)
  const spaced = base.match(/^(.+?)\s+(\d+\s*[-–-]\s*\d+)\s*$/);
  if (spaced && sizeRangeRe.test(spaced[2])) {
    const shoeCode = normCode(spaced[1]);
    if (shoeCode) return { itemName, shoeCode };
  }

  // "YS5981-1-36-42" or "YS5981-36-42" (hyphen before size range at end)
  const hyphenated = base.match(/^(.+?)[\s\-]+(\d+\s*[-–-]\s*\d+)\s*$/);
  if (hyphenated) {
    const shoeCode = normCode(hyphenated[1].replace(/[\s\-]+$/, ""));
    if (shoeCode) return { itemName, shoeCode };
  }

  // Code-only filename (allows CODE-1 suffix)
  const codeOnly = base.match(/^([A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/);
  return {
    itemName,
    shoeCode: codeOnly ? normCode(codeOnly[1]) : "",
  };
}

function applyWishPhotoFileName(fileName) {
  const parsed = parseWishPhotoFileName(fileName);
  if (!parsed) return false;
  const nameEl = document.getElementById("wish-name");
  if (nameEl) nameEl.value = parsed.itemName;
  return true;
}

function handleWishPhotoPicked(dataUrl, meta) {
  _wishFormPhotoData = dataUrl;
  updateWishPhotoPreview();
  const fromFile = meta?.fileName && applyWishPhotoFileName(meta.fileName);
  toast(fromFile ? "Photo - name from filename" : "Photo attached", "ok");
}

function updateWishPhotoPreview() {
  const photoImg = document.getElementById("wish-photo-img");
  const placeholder = document.getElementById("wish-photo-placeholder");
  const removeBtn = document.getElementById("wish-photo-remove");
  if (_wishFormPhotoData) {
    if (photoImg) {
      photoImg.src = _wishFormPhotoData;
      photoImg.style.display = "block";
    }
    if (placeholder) placeholder.style.display = "none";
    if (removeBtn) removeBtn.style.display = "block";
    const pv = _photoViewerRegistry.get("wish");
    if (pv) requestAnimationFrame(() => pv.reset());
  } else {
    if (photoImg) {
      photoImg.src = "";
      photoImg.style.display = "none";
    }
    if (placeholder) placeholder.style.display = "flex";
    if (removeBtn) removeBtn.style.display = "none";
  }
}

function triggerWishPhotoUpload() {
  showImagePickerSheet({
    title: "Wishlist photo",
    photoPreset: "wish",
    onPick: async (dataUrl, meta) => handleWishPhotoPicked(dataUrl, meta),
  });
}
window.triggerWishPhotoUpload = triggerWishPhotoUpload;

function removeWishFormPhoto(event) {
  if (event) event.stopPropagation();
  _wishFormPhotoData = null;
  updateWishPhotoPreview();
}

function clearWishPhotoForm() {
  _wishFormPhotoData = null;
  updateWishPhotoPreview();
}
window.removeWishFormPhoto = removeWishFormPhoto;

function removeAddPhoto(event) {
  event.stopPropagation();
  _addFormPhotoData = null;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = "";
    photoImg.style.display = "none";
  }
  if (placeholder) placeholder.style.display = "flex";
  if (removeBtn) removeBtn.style.display = "none";
}

function applyAddFormPhotoPreview(dataUrl) {
  if (!dataUrl) {
    clearAddFormPhoto();
    return;
  }
  _addFormPhotoData = dataUrl;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = dataUrl;
    photoImg.style.display = "block";
  }
  if (placeholder) placeholder.style.display = "none";
  if (removeBtn) removeBtn.style.display = "block";
  const pv = _photoViewerRegistry.get("add");
  if (pv) requestAnimationFrame(() => pv.reset());
}

function clearAddFormPhoto() {
  _addFormPhotoData = null;
  const el = document.getElementById("add-photo-img");
  const ph = document.getElementById("add-photo-placeholder");
  const rb = document.getElementById("add-photo-remove");
  if (el) {
    el.src = "";
    el.style.display = "none";
  }
  if (ph) ph.style.display = "flex";
  if (rb) rb.style.display = "none";
}

let _currentWishDetailId = null;
let _wishStockingFromId = null;
let _editingWishlistId = null;
let _activeWishlistSection = "list";
let _activeWishlistView = "saved";
let _activeWishlistSavedList = "";
let _wishlistAddToSavedListId = "";
let _selectedSavedWishlistListId = "";
const KEY_WISHLIST_SAVED_LISTS = "mgs_wishlist_saved_lists";
const _selectedWishlistIds = new Set();

function getSavedWishlistListForAdd() {
  if (_activeWishlistView !== "saved") return null;
  const lists = getSavedWishlistLists();
  return lists.find((list) => list.name === _activeWishlistSavedList) || null;
}

function createSavedWishlistList() {
  const rawName = window.prompt("Name this saved list", "");
  if (rawName === null) return;
  const name = String(rawName).trim();
  if (!name) return toast("Enter a name for the list", "err");
  const lists = getSavedWishlistLists();
  if (lists.some((list) => list.name.toLowerCase() === name.toLowerCase())) {
    return toast('"' + name + '" already exists', "info");
  }
  lists.push({
    id:
      "wish-list-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    name,
    category: "",
    supply: "",
    budget: 0,
    status: "planned",
    dueDate: "",
    itemIds: [],
  });
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast('Stock list "' + name + '" created', "ok");
}
window.createSavedWishlistList = createSavedWishlistList;

function editSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const rawName = window.prompt("Rename saved list", list.name);
  if (rawName === null) return;
  const name = String(rawName).trim();
  if (!name) return toast("Enter a name for the list", "err");
  if (
    lists.some(
      (entry) =>
        entry.id !== listId && entry.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return toast('"' + name + '" already exists', "info");
  }
  const previousName = list.name;
  list.name = name;
  if (_activeWishlistSavedList === previousName)
    _activeWishlistSavedList = name;
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast("Saved list renamed", "ok");
}
window.editSavedWishlistList = editSavedWishlistList;
window.renameSavedWishlistList = editSavedWishlistList;

function duplicateSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const source = lists.find((list) => list.id === listId);
  if (!source) return toast("Saved list not found", "err");
  const copyName = source.name + " copy";
  if (
    lists.some((list) => list.name.toLowerCase() === copyName.toLowerCase())
  ) {
    return toast('"' + copyName + '" already exists', "info");
  }
  lists.push({
    ...source,
    id:
      "wish-list-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
    name: copyName,
    status: "planned",
    itemIds: [...source.itemIds],
  });
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast('Stock list "' + copyName + '" duplicated', "ok");
}
window.duplicateSavedWishlistList = duplicateSavedWishlistList;

async function deleteSavedWishlistList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const liveIds = (list.itemIds || []).filter((id) => {
    const wish = wishes.find((entry) => String(entry.id) === String(id));
    return (
      wish && wishStatus(wish) !== "stocked" && wishStatus(wish) !== "discarded"
    );
  });
  const stockedIds = (list.itemIds || []).filter((id) => {
    const wish = wishes.find((entry) => String(entry.id) === String(id));
    return wish && wishStatus(wish) === "stocked";
  });
  const transferMessage = [
    "Items in this list will be moved across:",
    liveIds.length +
      " live item" +
      (liveIds.length === 1 ? "" : "s") +
      " to Main list",
    stockedIds.length +
      " item" +
      (stockedIds.length === 1 ? "" : "s") +
      " marked as stocked to Stocked list",
  ].join("\n");
  if (!confirm(transferMessage + '\n\nDelete wishlist "' + list.name + '"?'))
    return;
  removeWishlistItemsFromLists(lists, [...liveIds, ...stockedIds]);
  persistSavedWishlistLists(lists.filter((entry) => entry.id !== listId));
  if (_activeWishlistSavedList === list.name) {
    _activeWishlistSavedList = "";
    _activeWishlistView = "saved";
  }
  _selectedWishlistIds.clear();
  await renderWishlistPage();
  await renderStockMonitor();
  await renderStockMonitorSummary();
  const movedSummary = [
    liveIds.length
      ? liveIds.length +
        " live item" +
        (liveIds.length === 1 ? "" : "s") +
        " moved to General List"
      : "",
    stockedIds.length
      ? stockedIds.length +
        " stocked item" +
        (stockedIds.length === 1 ? "" : "s") +
        " kept in Stocked"
      : "",
  ]
    .filter(Boolean)
    .join("; ");
  toast(
    movedSummary ? "Saved list deleted. " + movedSummary : "Saved list deleted",
    "ok",
  );
}
window.deleteSavedWishlistList = deleteSavedWishlistList;

function setWishlistView(view, savedListName) {
  const nextView = ["main", "stocked", "saved"].includes(view) ? view : "main";
  _activeWishlistView = nextView;
  if (nextView === "saved" && savedListName)
    _activeWishlistSavedList = String(savedListName);
  _selectedWishlistIds.clear();
  renderWishlistPage();
}
window.setWishlistView = setWishlistView;

function chooseWishlistSavedList() {
  setWishlistView("saved", _activeWishlistSavedList);
}
window.chooseWishlistSavedList = chooseWishlistSavedList;

function openSavedWishlistList(listId) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  if (_activeWishlistSavedList === list.name) {
    _activeWishlistSavedList = "";
    _selectedWishlistIds.clear();
    renderWishlistPage();
    return;
  }
  setWishlistView("saved", list.name);
}
window.openSavedWishlistList = openSavedWishlistList;

async function toggleSavedWishlistListSelection(listId, checked) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return;
  _selectedSavedWishlistListId = checked ? listId : "";
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const liveIds = wishes
    .filter(
      (wish) =>
        (list.itemIds || []).some((id) => String(id) === String(wish.id)) &&
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "discarded",
    )
    .map((wish) => wish.id);
  liveIds.forEach((id) => {
    if (checked) _selectedWishlistIds.add(id);
    else _selectedWishlistIds.delete(id);
  });
  renderWishlistPage();
}
window.toggleSavedWishlistListSelection = toggleSavedWishlistListSelection;

function toggleSavedWishlistMoveButton(select) {
  const button = select
    ?.closest(".wish-saved-list-transfer")
    ?.querySelector("button");
  if (button) button.disabled = !select.value;
}
window.toggleSavedWishlistMoveButton = toggleSavedWishlistMoveButton;

function moveAllItemsFromSavedWishlistList(sourceListId, targetListId) {
  const lists = getSavedWishlistLists();
  const source = lists.find((list) => list.id === sourceListId);
  const target = lists.find(
    (list) => list.id === targetListId && list.id !== sourceListId,
  );
  if (!source) return toast("Source list not found", "err");
  if (!target) return toast("Choose another active list", "info");
  const sourceIds = [
    ...new Set(
      (source.itemIds || [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id)),
    ),
  ];
  if (!sourceIds.length)
    return toast("There are no items in this list", "info");
  const existingTargetIds = [...(target.itemIds || [])];
  removeWishlistItemsFromLists(lists, sourceIds);
  target.itemIds = [...new Set([...existingTargetIds, ...sourceIds])];
  persistSavedWishlistLists(lists.filter((list) => list.id !== sourceListId));
  _selectedSavedWishlistListId = "";
  _selectedWishlistIds.clear();
  _activeWishlistSavedList = target.name;
  renderWishlistPage();
  toast(
    sourceIds.length +
      " item" +
      (sourceIds.length === 1 ? "" : "s") +
      ' moved to "' +
      target.name +
      '". Empty source list deleted.',
    "ok",
  );
}
window.moveAllItemsFromSavedWishlistList = moveAllItemsFromSavedWishlistList;

async function addActiveWishlistItemsToSavedList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const wishes = await dbAll("wishlist");
  const activeIds = wishes
    .filter(
      (wish) =>
        !isWishlistSaleMonitorEntry(wish) &&
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "cancelled" &&
        wishStatus(wish) !== "discarded",
    )
    .map((wish) => wish.id);
  const existing = new Set(list.itemIds || []);
  const added = activeIds.filter((id) => !existing.has(id));
  for (const other of lists) {
    other.itemIds = (other.itemIds || []).filter(
      (id) => !activeIds.includes(id),
    );
  }
  list.itemIds = [...new Set([...(list.itemIds || []), ...activeIds])];
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast(
    added.length +
      " active item" +
      (added.length === 1 ? "" : "s") +
      ' added to "' +
      list.name +
      '"',
    "ok",
  );
}
window.addActiveWishlistItemsToSavedList = addActiveWishlistItemsToSavedList;
function getWishlistListMetrics(list, wishesById, includeStocked = false) {
  const items = (list.itemIds || [])
    .map((id) => wishesById.get(id))
    .filter(
      (wish) =>
        wish &&
        (includeStocked || wishStatus(wish) !== "stocked") &&
        wishStatus(wish) !== "discarded",
    );
  const quantity = items.reduce((sum, wish) => sum + Number(wish.qty || 0), 0);
  const estimated = items.reduce(
    (sum, wish) =>
      sum + Number(wish.qty || 0) * Number(wish.estimatedCost || 0),
    0,
  );
  return {
    items,
    quantity,
    estimated,
    remaining: Math.max(0, Number(list.budget || 0) - estimated),
    stocked: items.filter((wish) => wishStatus(wish) === "stocked").length,
  };
}

function removeWishlistItemFromSavedList(listId, itemId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return;
  list.itemIds = (list.itemIds || []).filter(
    (id) => String(id) !== String(itemId),
  );
  persistSavedWishlistLists(lists);
  renderWishlistPage();
  toast("Item removed from list", "ok");
}
window.removeWishlistItemFromSavedList = removeWishlistItemFromSavedList;

function clearStockedItemsFromSavedList(listId) {
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  dbAll("wishlist").then((wishes) => {
    const stocked = wishes.filter(
      (wish) =>
        list.itemIds.some((id) => String(id) === String(wish.id)) &&
        wishStatus(wish) === "stocked",
    );
    if (!stocked.length) return toast("No stocked items to clear", "info");
    const ids = new Set(stocked.map((wish) => String(wish.id)));
    list.itemIds = list.itemIds.filter((id) => !ids.has(String(id)));
    persistSavedWishlistLists(lists);
    stocked.forEach((wish) => _selectedWishlistIds.delete(Number(wish.id)));
    renderWishlistPage();
    toast(
      stocked.length +
        " stocked item" +
        (stocked.length === 1 ? "" : "s") +
        " cleared from " +
        list.name,
      "ok",
    );
  });
}
window.clearStockedItemsFromSavedList = clearStockedItemsFromSavedList;

function moveWishlistItemToList(itemId, targetListId, sourceListId) {
  if (!targetListId) return;
  const result = moveWishlistItemsToSavedList([itemId], targetListId);
  if (!result.ok) return toast(result.reason, "info");
  renderWishlistPage();
  toast('Item moved to "' + result.target.name + '"', "ok");
}
window.moveWishlistItemToList = moveWishlistItemToList;

function beginWishlistItemDrag(event, itemId) {
  if (event.dataTransfer)
    event.dataTransfer.setData("text/plain", String(itemId));
}

function dropWishlistItem(event, listId, beforeItemId) {
  event.preventDefault();
  const itemId = event.dataTransfer?.getData("text/plain");
  if (!itemId || itemId === String(beforeItemId)) return;
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.id === listId);
  if (!list) return;
  const current = (list.itemIds || []).find((id) => String(id) === itemId);
  if (current === undefined) return;
  list.itemIds = list.itemIds.filter((id) => String(id) !== itemId);
  const index = list.itemIds.findIndex(
    (id) => String(id) === String(beforeItemId),
  );
  list.itemIds.splice(index < 0 ? list.itemIds.length : index, 0, current);
  persistSavedWishlistLists(lists);
  renderWishlistPage();
}
window.beginWishlistItemDrag = beginWishlistItemDrag;
window.dropWishlistItem = dropWishlistItem;

function chooseWishlistShareOptions() {
  const modal = document.getElementById("wish-share-modal");
  if (!modal) return Promise.resolve(null);
  const close = document.getElementById("wish-share-close");
  const cancel = document.getElementById("wish-share-cancel");
  const submit = document.getElementById("wish-share-submit");
  const prices = document.getElementById("wish-share-include-prices");
  const finish = (result) => {
    modal.hidden = true;
    modal.onkeydown = null;
    return result;
  };
  modal.hidden = false;
  document
    .querySelector('input[name="wish-share-scope"][value="all"]')
    ?.focus();
  return new Promise((resolve) => {
    close.onclick = () => resolve(finish(null));
    cancel.onclick = () => resolve(finish(null));
    modal.onclick = (event) => {
      if (event.target === modal) resolve(finish(null));
    };
    submit.onclick = () => {
      const scope =
        document.querySelector('input[name="wish-share-scope"]:checked')
          ?.value || "all";
      resolve(finish({ scope, includePrices: !!prices?.checked }));
    };
    modal.onkeydown = (event) => {
      if (event.key === "Escape") resolve(finish(null));
    };
  });
}
window.chooseWishlistShareOptions = chooseWishlistShareOptions;

async function shareSavedWishlistListViaWhatsApp(listId) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return toast("Saved list not found", "err");
  const wishesById = new Map(
    (await dbAll("wishlist")).map((wish) => [wish.id, wish]),
  );
  const shareOptions = await chooseWishlistShareOptions();
  if (!shareOptions) return;
  const allItems = (list.itemIds || [])
    .map((id) => wishesById.get(id))
    .filter(Boolean);
  const items = allItems.filter(
    (wish) =>
      shareOptions.scope === "all" ||
      (shareOptions.scope === "stocked" && wishStatus(wish) === "stocked") ||
      (shareOptions.scope === "not-stocked" && wishStatus(wish) !== "stocked"),
  );
  if (!items.length) return toast("There are no items to share", "info");
  const includePrices = shareOptions.includePrices;
  const totalEstimated = items.reduce(
    (sum, wish) =>
      sum + Number(wish.qty || 0) * Number(wish.estimatedCost || 0),
    0,
  );
  const stockedItems = items.filter((wish) => wishStatus(wish) === "stocked");
  const notStockedItems = items.filter(
    (wish) => wishStatus(wish) !== "stocked",
  );
  const dateParts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  const sharedAt = dateParts.dayPeriod
    ? dateParts.weekday +
      " " +
      dateParts.day +
      ", " +
      dateParts.month +
      " " +
      dateParts.year +
      " – " +
      dateParts.hour +
      ":" +
      dateParts.minute +
      dateParts.dayPeriod.toLowerCase()
    : "";
  const itemLine = (wish, index) => {
    const qty = Number(wish.qty || 0);
    const unit = String(wish.unit || "").trim();
    const amount =
      qty > 0 && Number(wish.estimatedCost || 0) > 0
        ? fmt(qty * Number(wish.estimatedCost || 0))
        : "";
    const details = [String(wish.name || "Unnamed item")];
    if (qty > 0) details.push(qty + (unit ? " " + unit : ""));
    if (includePrices && amount) details.push(amount);
    return index + 1 + ". *" + details.join(" — ") + "*";
  };
  const lines = [
    "*🏠 " + String(list.name || "Wishlist").toLocaleUpperCase() + "*",
    "",
  ];
  if (sharedAt) lines.push("*" + sharedAt + "*", "");
  if (stockedItems.length) {
    lines.push("*Items Already Stocked:*", "");
    stockedItems.forEach((wish, index) => lines.push(itemLine(wish, index)));
    lines.push("");
  }
  if (notStockedItems.length) {
    lines.push("*Items Not Yet Stocked:*", "");
    notStockedItems.forEach((wish, index) => lines.push(itemLine(wish, index)));
    lines.push("");
  }
  lines.push("📦 *Total Items:* " + items.length);
  if (includePrices) lines.push("💰 *Estimated Total:* " + fmt(totalEstimated));
  lines.push(
    "✅ *Stocked:* " + stockedItems.length,
    "⏳ *Not Yet Stocked:* " + notStockedItems.length,
  );
  const shareUrl =
    "https://wa.me/?text=" + encodeURIComponent(lines.join("\n"));
  const shareWindow = window.open(shareUrl, "_blank", "noopener,noreferrer");
  if (!shareWindow) toast("Allow popups to share this list", "info");
}
window.shareSavedWishlistListViaWhatsApp = shareSavedWishlistListViaWhatsApp;

function exportSavedWishlistList(listId) {
  const list = getSavedWishlistLists().find((entry) => entry.id === listId);
  if (!list) return;
  dbAll("wishlist").then((wishes) => {
    const byId = new Map(wishes.map((wish) => [wish.id, wish]));
    const rows = [
      [
        "List",
        "Item",
        "Category",
        "Supply",
        "Quantity",
        "Estimated price",
        "Estimated amount",
      ],
    ];
    (list.itemIds || []).forEach((id) => {
      const wish = byId.get(id);
      if (!wish) return;
      const qty = Number(wish.qty || 0);
      const price = Number(wish.estimatedCost || 0);
      rows.push([
        list.name,
        wish.name || "",
        wish.type || "",
        wish.supplierId || wish.supplier || "",
        qty,
        price,
        qty * price,
      ]);
    });
    const csv = rows
      .map((row) =>
        row
          .map((value) => '"' + String(value).replace(/"/g, '""') + '"')
          .join(","),
      )
      .join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    link.download =
      list.name
        .replace(/[^a-z0-9]+/gi, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase() + ".csv";
    link.click();
    URL.revokeObjectURL(link.href);
  });
}
window.exportSavedWishlistList = exportSavedWishlistList;

function renderSavedWishlistListsPanel(savedLists, allWishes) {
  const wishesById = new Map(allWishes.map((wish) => [wish.id, wish]));
  const cards = savedLists
    .map((list) => {
      const isActive = _activeWishlistSavedList === list.name;
      const metrics = getWishlistListMetrics(list, wishesById, isActive);
      const items = [...metrics.items].sort((a, b) => {
        const aStocked = wishStatus(a) === "stocked" ? 1 : 0;
        const bStocked = wishStatus(b) === "stocked" ? 1 : 0;
        return aStocked - bStocked;
      });
      const stockedItems = items.filter(
        (wish) => wishStatus(wish) === "stocked",
      );
      const itemRows = items
        .map((wish) => {
          const qty = Number(wish.qty || 0);
          const estimatedPrice = Number(wish.estimatedCost || 0);
          const amount =
            qty > 0 && estimatedPrice > 0 ? fmtN(qty * estimatedPrice) : "";
          const unit = String(wish.unit || "").trim();
          const itemName = wish.name || "Unnamed item";
          const stockedClass =
            wishStatus(wish) === "stocked" ? " is-stocked" : "";
          return (
            '<tr class="wish-saved-list-row' +
            stockedClass +
            '" draggable="true" onclick="openWishlistDetail(' +
            wish.id +
            ')" ondragstart="beginWishlistItemDrag(event,' +
            wish.id +
            ')" ondragover="event.preventDefault()" ondrop="dropWishlistItem(event,\'' +
            escapeHtml(list.id) +
            "'," +
            wish.id +
            ')"><td class="wish-table-check-cell"><input type="checkbox" class="wish-select-item" value="' +
            wish.id +
            '" aria-label="Select ' +
            escapeHtml(itemName) +
            '"' +
            (_selectedWishlistIds.has(Number(wish.id)) ? " checked" : "") +
            ' onchange="event.stopPropagation();updateWishlistSelection()"></td><td class="wish-table-name"><button type="button" class="wish-saved-list-item-name" onclick="event.stopPropagation();openWishlistDetail(' +
            wish.id +
            ')">' +
            escapeHtml(itemName) +
            "</button></td><td>" +
            (qty > 0 ? qty + (unit ? " " + escapeHtml(unit) : "") : "") +
            '</td><td class="wish-table-amount">' +
            escapeHtml(amount) +
            "</td></tr>"
          );
        })
        .join("");
      const clearStockedButton =
        isActive && stockedItems.length
          ? '<button type="button" class="wish-saved-list-clear-stocked" onclick="clearStockedItemsFromSavedList(\'' +
            escapeHtml(list.id) +
            '\')"><i class="fa-solid fa-broom"></i> Clear stocked</button>'
          : "";
      const itemPreview = isActive
        ? '<div class="wish-saved-list-items">' +
          (itemRows
            ? '<div class="wish-table-wrap"><table class="wish-table wish-saved-list-table"><thead><tr><th scope="col">Select</th><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Est. amount</th></tr></thead><tbody>' +
              itemRows +
              '</tbody><tfoot><tr><th colspan="2">List totals</th><th>' +
              fmtN(metrics.quantity) +
              "</th><th>" +
              fmtN(metrics.estimated) +
              "</th></tr></tfoot></table></div>"
            : "<span>No items in this list yet.</span>") +
          clearStockedButton +
          "</div>"
        : "";
      const listActions =
        '<div class="wish-saved-list-actions"><button type="button" title="Edit list" aria-label="Edit list ' +
        escapeHtml(list.name) +
        '" onclick="editSavedWishlistList(\'' +
        escapeHtml(list.id) +
        '\')"><i class="fa-solid fa-pen"></i></button><button type="button" title="Delete list" aria-label="Delete list ' +
        escapeHtml(list.name) +
        '" onclick="deleteSavedWishlistList(\'' +
        escapeHtml(list.id) +
        '\')"><i class="fa-solid fa-trash"></i></button><button type="button" class="wish-saved-list-whatsapp" title="Share list via WhatsApp" aria-label="Share list ' +
        escapeHtml(list.name) +
        ' via WhatsApp" onclick="shareSavedWishlistListViaWhatsApp(\'' +
        escapeHtml(list.id) +
        '\')"><i class="fa-brands fa-whatsapp"></i></button></div>';
      const moveOptions = savedLists
        .filter((target) => target.id !== list.id)
        .map(
          (target) =>
            '<option value="' +
            escapeHtml(target.id) +
            '">' +
            escapeHtml(target.name) +
            "</option>",
        )
        .join("");
      const bulkActions = isActive
        ? '<div class="wish-saved-list-bulk-actions" hidden>' +
          '<button type="button" class="wish-saved-list-bulk-btn wish-saved-list-stock-btn" title="Mark selected stocked" aria-label="Mark selected stocked" onclick="markSelectedWishlistItemsStocked()"><i class="fa-solid fa-check"></i><span>Stocked</span></button>' +
          (moveOptions
            ? '<select class="wish-saved-list-bulk-select wish-saved-list-move-select" title="Move selected items" aria-label="Move selected items" onchange="if(this.value){moveSelectedSavedWishlistItemsToList(this.value);this.value=\'\';}"><option value="">Move to...</option>' +
              moveOptions +
              "</select>"
            : "") +
          '<button type="button" class="wish-saved-list-bulk-btn" title="Edit selected" aria-label="Edit selected" onclick="editSelectedWishlistItem()"><i class="fa-solid fa-pen"></i><span>Edit</span></button>' +
          '<button type="button" class="wish-saved-list-bulk-btn danger" title="Delete selected" aria-label="Delete selected" onclick="deleteSelectedWishlistItems()"><i class="fa-solid fa-trash"></i><span>Delete</span></button>' +
          "</div>"
        : "";
      const actionRow = isActive
        ? '<div class="wish-saved-list-actions-row"><div class="wish-saved-list-add-group"><button type="button" class="wish-saved-list-add-items" onclick="showWishlistSection(\'add\')"><i class="fa-solid fa-plus"></i> Add item</button></div>' +
          bulkActions +
          "</div>"
        : "";
      const moveTargets = savedLists
        .filter((target) => target.id !== list.id)
        .map(
          (target) =>
            '<option value="' +
            escapeHtml(target.id) +
            '">' +
            escapeHtml(target.name) +
            "</option>",
        )
        .join("");
      const listTransfer =
        _selectedSavedWishlistListId === list.id && moveTargets
          ? '<div class="wish-saved-list-transfer"><label for="wish-move-target-' +
            escapeHtml(list.id) +
            '">Move to</label><select id="wish-move-target-' +
            escapeHtml(list.id) +
            '" class="wish-saved-list-transfer-select" onchange="toggleSavedWishlistMoveButton(this)"><option value="">Choose list...</option>' +
            moveTargets +
            '</select><button type="button" class="wish-saved-list-transfer-btn" disabled onclick="moveAllItemsFromSavedWishlistList(\'' +
            escapeHtml(list.id) +
            "', this.closest('.wish-saved-list-transfer').querySelector('select').value)\">Move all</button></div>"
          : "";
      return (
        '<article class="wish-saved-list-card' +
        (isActive ? " active" : "") +
        '"><div class="wish-saved-list-card-head"><input type="checkbox" class="wish-saved-list-select"' +
        (_selectedSavedWishlistListId === list.id ? " checked" : "") +
        ' aria-label="Select list ' +
        escapeHtml(list.name) +
        '" onchange="event.stopPropagation();toggleSavedWishlistListSelection(\'' +
        escapeHtml(list.id) +
        "',this.checked)\">" +
        listActions +
        '<button type="button" class="wish-saved-list-open" onclick="openSavedWishlistList(\'' +
        escapeHtml(list.id) +
        '\')"><span class="wish-saved-list-icon"><i class="fa-solid fa-list-check"></i></span><span class="wish-saved-list-copy"><strong>' +
        escapeHtml(list.name) +
        "</strong></span></button>" +
        listTransfer +
        "</div>" +
        actionRow +
        itemPreview +
        "</article>"
      );
    })
    .join("");
  return (
    '<div class="wish-saved-lists-panel"><div class="wish-saved-lists-head"><strong><i class="fa-solid fa-list-ul"></i> Wish lists</strong><button type="button" class="wish-filter-btn" onclick="createSavedWishlistList()"><i class="fa-solid fa-plus"></i> Add list</button></div><div class="wish-saved-list-grid">' +
    (cards ||
      '<div class="wish-saved-empty"><i class="fa-solid fa-list"></i><span>No saved lists yet.</span></div>') +
    "</div></div>"
  );
}

function addVisibleWishlistItemsToSavedList(selectedListName) {
  const listName = String(selectedListName || "").trim();
  if (!listName) {
    toast("Choose a saved list first", "info");
    return;
  }
  const visibleIds = [
    ...document.querySelectorAll("#wishlist-list .wish-row[data-wish-id]"),
  ]
    .map((row) => Number(row.dataset.wishId))
    .filter((id) => Number.isFinite(id));
  if (!visibleIds.length) {
    toast("There are no visible wishlist items to add", "info");
    return;
  }
  const lists = getSavedWishlistLists();
  const list = lists.find((entry) => entry.name === listName);
  if (!list) {
    toast("Saved list not found", "err");
    return;
  }
  const result = moveWishlistItemsToSavedList(visibleIds, list.id);
  if (!result.ok) return toast(result.reason, "info");
  renderWishlistPage();
  toast(
    visibleIds.length +
      " visible item" +
      (visibleIds.length === 1 ? "" : "s") +
      ' moved to "' +
      listName +
      '"',
    "ok",
  );
}
window.addVisibleWishlistItemsToSavedList = addVisibleWishlistItemsToSavedList;

function toggleWishlistAddMenu(targetListId) {
  const menu = document.getElementById("wish-add-menu-" + targetListId);
  if (menu) menu.hidden = !menu.hidden;
}
window.toggleWishlistAddMenu = toggleWishlistAddMenu;

function beginWishlistAddFromSource(targetListId, sourceListId) {
  const lists = getSavedWishlistLists();
  const target = lists.find((list) => list.id === targetListId);
  if (!target) return toast("Saved list not found", "err");
  _wishlistAddToSavedListId = target.id;
  if (sourceListId === "general") {
    _activeWishlistView = "main";
    _activeWishlistSavedList = "";
    _activeWishlistSection = "list";
    _selectedWishlistIds.clear();
    renderWishlistPage();
    toast("Select General List items, then use Add to current list", "info");
    return;
  }
  const source = lists.find(
    (list) => list.id === sourceListId && list.id !== target.id,
  );
  if (!source) return toast("Source list not found", "err");
  _activeWishlistView = "saved";
  _activeWishlistSavedList = source.name;
  _activeWishlistSection = "list";
  _selectedWishlistIds.clear();
  renderWishlistPage();
  toast(
    "Select items from " + source.name + ", then use Add to current list",
    "info",
  );
}
window.beginWishlistAddFromSource = beginWishlistAddFromSource;

function addSelectedItemsToPendingWishlistList() {
  if (!_wishlistAddToSavedListId)
    return toast("Choose a destination list first", "info");
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const result = moveWishlistItemsToSavedList(ids, _wishlistAddToSavedListId);
  if (!result.ok) return toast(result.reason, "info");
  _wishlistAddToSavedListId = "";
  _selectedWishlistIds.clear();
  _activeWishlistView = "saved";
  _activeWishlistSavedList = result.target.name;
  renderWishlistPage();
  toast(
    ids.length +
      " item" +
      (ids.length === 1 ? "" : "s") +
      " moved to " +
      result.target.name,
    "ok",
  );
}
window.addSelectedItemsToPendingWishlistList =
  addSelectedItemsToPendingWishlistList;

function getSelectedWishlistIds() {
  const checkedIds = [...document.querySelectorAll(".wish-select-item:checked")]
    .map((checkbox) => Number(checkbox.value))
    .filter((id) => Number.isFinite(id));
  return checkedIds.length
    ? checkedIds
    : [..._selectedWishlistIds].filter((id) => Number.isFinite(id));
}

function updateWishlistSelection() {
  const visible = [...document.querySelectorAll(".wish-select-item")];
  const visibleIds = new Set(
    visible
      .map((checkbox) => Number(checkbox.value))
      .filter((id) => Number.isFinite(id)),
  );
  visible.forEach((checkbox) => {
    const id = Number(checkbox.value);
    if (checkbox.checked) _selectedWishlistIds.add(id);
    else _selectedWishlistIds.delete(id);
  });
  const count = _selectedWishlistIds.size;
  const bar = document.getElementById("wishlist-bulk-actions");
  if (bar) bar.hidden = count === 0;
  const addSelectedButton = document.getElementById(
    "wishlist-add-selected-btn",
  );
  if (addSelectedButton)
    addSelectedButton.hidden = count === 0 || !_wishlistAddToSavedListId;
  const selectedRows = visible
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => checkbox.closest("tr"));
  const hasUnstockedSelection = selectedRows.some(
    (row) => !row?.classList.contains("is-stocked"),
  );
  const hasStockedSelection = selectedRows.some((row) =>
    row?.classList.contains("is-stocked"),
  );
  const stockedAction = document.querySelector(".wish-bulk-stocked");
  const stockedDestination = document.getElementById(
    "wishlist-stocked-destination",
  );
  if (stockedAction) stockedAction.hidden = !hasUnstockedSelection;
  if (stockedDestination) stockedDestination.hidden = !hasStockedSelection;
  const savedListBulkActions = document.querySelector(
    ".wish-saved-list-bulk-actions",
  );
  if (savedListBulkActions) {
    const savedListSelection = [
      ...document.querySelectorAll(
        ".wish-saved-list-table .wish-select-item:checked",
      ),
    ];
    const savedListSelectionCount = savedListSelection.length;
    const hasUnstocked = savedListSelection.some(
      (checkbox) => !checkbox.closest("tr")?.classList.contains("is-stocked"),
    );
    savedListBulkActions.hidden = savedListSelectionCount === 0;
    const stockButton = savedListBulkActions.querySelector(
      ".wish-saved-list-stock-btn",
    );
    const moveSelect = savedListBulkActions.querySelector(
      ".wish-saved-list-move-select",
    );
    if (stockButton) stockButton.hidden = !hasUnstocked;
    if (moveSelect) moveSelect.hidden = savedListSelectionCount === 0;
  }
  const selectAll = document.getElementById("wish-select-all");
  if (selectAll) {
    selectAll.checked =
      visibleIds.size > 0 && visible.every((checkbox) => checkbox.checked);
    selectAll.indeterminate =
      visible.some((checkbox) => checkbox.checked) && !selectAll.checked;
  }
}

function toggleAllWishlistSelection(checked) {
  document.querySelectorAll(".wish-select-item").forEach((checkbox) => {
    checkbox.checked = checked;
  });
  updateWishlistSelection();
}

async function markSelectedWishlistItemsStocked() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      ids,
      (wish) => {
        wish.status = "stocked";
        wish.stockedAt = now;
      },
      () => {},
    );
  } catch (_) {
    return toast("Could not mark the selected items stocked", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast(
    ids.length + " item" + (ids.length === 1 ? "" : "s") + " marked stocked",
    "ok",
  );
}
window.markSelectedWishlistItemsStocked = markSelectedWishlistItemsStocked;

async function moveSelectedWishlistItemsToGeneral() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  const movable = wishes.filter((wish) => wishStatus(wish) !== "discarded");
  if (!movable.length)
    return toast("Discarded items cannot move to the General List", "info");
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      movable.map((wish) => wish.id),
      (wish) => {
        if (wishStatus(wish) === "stocked") {
          wish.status = "planned";
          wish.stockedAt = null;
          wish.stockedItemId = null;
          wish.dayPurchaseDate = null;
          wish.updatedAt = now;
        }
      },
      () => moveWishlistItemsToGeneralList(movable.map((wish) => wish.id)),
    );
  } catch (_) {
    return toast("Could not move the selected items to General List", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    movable.length +
      " item" +
      (movable.length === 1 ? "" : "s") +
      " moved to General List",
    "ok",
  );
}
window.moveSelectedWishlistItemsToGeneral = moveSelectedWishlistItemsToGeneral;

function moveSelectedSavedWishlistItemsToList(targetListId) {
  const ids = [
    ...document.querySelectorAll(
      ".wish-saved-list-table .wish-select-item:checked",
    ),
  ]
    .map((checkbox) => Number(checkbox.value))
    .filter((id) => Number.isInteger(id));
  if (!ids.length) return toast("Select wishlist items first", "info");
  const target = getSavedWishlistLists().find(
    (list) => list.id === targetListId,
  );
  if (!target) return toast("Choose another saved list", "info");
  const result = moveWishlistItemsToSavedList(ids, target.id);
  if (!result.ok) return toast(result.reason, "info");
  _selectedWishlistIds.clear();
  _selectedSavedWishlistListId = "";
  _activeWishlistView = "saved";
  _activeWishlistSavedList = target.name;
  renderWishlistPage();
  toast(
    ids.length +
      " item" +
      (ids.length === 1 ? "" : "s") +
      ' moved to "' +
      target.name +
      '"',
    "ok",
  );
}
window.moveSelectedSavedWishlistItemsToList =
  moveSelectedSavedWishlistItemsToList;

async function moveSelectedStockedItemsToList(targetListId) {
  const ids = getSelectedWishlistIds();
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter((wish) => wish && wishStatus(wish) === "stocked");
  if (!wishes.length) return toast("Select stocked items first", "info");
  const target =
    targetListId === "general"
      ? null
      : getSavedWishlistLists().find((list) => list.id === targetListId);
  if (targetListId !== "general" && !target)
    return toast("Choose an active destination list", "info");
  if (target) {
    const duplicate = wishes.some((wish) =>
      (target.itemIds || []).some((id) => String(id) === String(wish.id)),
    );
    if (duplicate)
      return toast(
        "One or more items already exist in the destination list",
        "info",
      );
  }
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      wishes.map((wish) => wish.id),
      (wish) => {
        wish.status = "planned";
        wish.stockedAt = null;
        wish.stockedItemId = null;
        wish.dayPurchaseDate = null;
        wish.updatedAt = now;
      },
      () => {
        if (target)
          moveWishlistItemsToSavedList(
            wishes.map((wish) => wish.id),
            target.id,
          );
        else moveWishlistItemsToGeneralList(wishes.map((wish) => wish.id));
      },
    );
  } catch (_) {
    return toast("Could not move the stocked items", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    wishes.length +
      " item" +
      (wishes.length === 1 ? "" : "s") +
      " moved to " +
      (target ? target.name : "General List"),
    "ok",
  );
}
window.moveSelectedStockedItemsToList = moveSelectedStockedItemsToList;

async function discardSelectedWishlistItems() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select stocked items first", "info");
  const wishes = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  const stocked = wishes.filter((wish) => wishStatus(wish) === "stocked");
  if (!stocked.length) return toast("Select stocked items to discard", "info");
  if (
    !confirm(
      "Discard " +
        stocked.length +
        " stocked item" +
        (stocked.length === 1 ? "" : "s") +
        "?",
    )
  )
    return;
  const now = new Date().toISOString();
  try {
    await runAtomicWishlistOperation(
      stocked.map((wish) => wish.id),
      (wish) => {
        wish.status = "discarded";
        wish.discardedAt = now;
        wish.updatedAt = now;
      },
      () => moveWishlistItemsToGeneralList(stocked.map((wish) => wish.id)),
    );
  } catch (_) {
    return toast("Could not discard the selected items", "err");
  }
  _selectedWishlistIds.clear();
  scheduleSync();
  await renderWishlistPage();
  toast(
    stocked.length + " item" + (stocked.length === 1 ? "" : "s") + " discarded",
    "ok",
  );
}
window.discardSelectedWishlistItems = discardSelectedWishlistItems;

async function deleteSelectedWishlistItems() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  if (
    !confirm(
      "Delete " +
        ids.length +
        " selected wishlist item" +
        (ids.length === 1 ? "" : "s") +
        "?",
    )
  )
    return;
  for (const id of ids) await deleteWishlistItem(id, true);
  _selectedWishlistIds.clear();
  await renderWishlistPage();
  await renderStockMonitor();
  await renderStockMonitorSummary();
  toast(
    ids.length + " item" + (ids.length === 1 ? "" : "s") + " deleted",
    "ok",
  );
}
window.deleteSelectedWishlistItems = deleteSelectedWishlistItems;

async function editSelectedWishlistItem() {
  const ids = getSelectedWishlistIds();
  if (!ids.length) return toast("Select wishlist items first", "info");
  if (ids.length === 1) return openEditWishlistItem(ids[0]);
  await openWishlistBulkEdit(ids);
}
window.editSelectedWishlistItem = editSelectedWishlistItem;

async function openWishlistBulkEdit(ids) {
  const records = (
    await Promise.all(ids.map((id) => dbGet("wishlist", id)))
  ).filter(Boolean);
  if (!records.length)
    return toast("Selected wishlist items were not found", "err");
  const fields = {
    name: records.map((wish) => String(wish.name || "")),
    unit: records.map((wish) => String(wish.unit || "Pcs")),
    qty: records.map((wish) => String(Number(wish.qty || 0))),
    estimatedCost: records.map((wish) =>
      String(Number(wish.estimatedCost || 0)),
    ),
    status: records.map((wish) => normalizeWishlistStatus(wish.status)),
    category: records.map((wish) => String(wish.type || wish.category || "")),
    supplierId: records.map((wish) =>
      String(wish.supplierId || wish.supplier || ""),
    ),
    note: records.map((wish) => String(wish.note || "")),
  };
  const values = {
    name: document.getElementById("wish-bulk-name"),
    unit: document.getElementById("wish-bulk-unit"),
    qty: document.getElementById("wish-bulk-qty"),
    estimatedCost: document.getElementById("wish-bulk-cost"),
    status: document.getElementById("wish-bulk-status"),
    category: document.getElementById("wish-bulk-category"),
    supplierId: document.getElementById("wish-bulk-supplier"),
    note: document.getElementById("wish-bulk-note"),
  };
  Object.entries(values).forEach(([field, input]) => {
    if (!input) return;
    const first = fields[field][0];
    const common = fields[field].every((value) => value === first);
    input.value = common ? first : "";
    input.placeholder = common ? "" : "Mixed values";
  });
  document.querySelectorAll("[data-bulk-edit-field]").forEach((checkbox) => {
    checkbox.checked = false;
    const input = values[checkbox.dataset.bulkEditField];
    if (input) input.disabled = false;
  });
  const sheet = document.getElementById("wishlist-bulk-edit-sheet");
  if (sheet) sheet.classList.add("open");
}
window.openWishlistBulkEdit = openWishlistBulkEdit;

function closeWishlistBulkEdit() {
  const sheet = document.getElementById("wishlist-bulk-edit-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeWishlistBulkEdit = closeWishlistBulkEdit;

async function saveWishlistBulkEdit() {
  const ids = getSelectedWishlistIds();
  const selectedFields = [
    ...document.querySelectorAll("[data-bulk-edit-field]:checked"),
  ].map((checkbox) => checkbox.dataset.bulkEditField);
  if (!ids.length) return closeWishlistBulkEdit();
  if (!selectedFields.length)
    return toast("Choose at least one field to update", "info");
  const statusRaw = document.getElementById("wish-bulk-status")?.value || "";
  if (selectedFields.includes("status") && !statusRaw)
    return toast("Choose a status before applying it", "info");
  const values = {
    name: Input.text("wish-bulk-name"),
    unit: Input.text("wish-bulk-unit") || "Pcs",
    qty: Number(document.getElementById("wish-bulk-qty")?.value || 0),
    estimatedCost: Number(
      document.getElementById("wish-bulk-cost")?.value || 0,
    ),
    status: normalizeWishlistStatus(statusRaw),
    category: Input.text("wish-bulk-category"),
    supplierId: Input.text("wish-bulk-supplier"),
    note: Input.text("wish-bulk-note"),
  };
  const now = new Date().toISOString();
  let updated = 0;
  for (const id of ids) {
    const wish = await dbGet("wishlist", id);
    if (!wish) continue;
    selectedFields.forEach((field) => {
      if (field === "category") {
        wish.category = values.category;
        wish.type = values.category;
      } else if (field === "supplierId") {
        wish.supplierId = values.supplierId;
      } else if (field === "qty") {
        wish.qty = Math.max(0, values.qty);
      } else if (field === "estimatedCost") {
        wish.estimatedCost = Math.max(0, values.estimatedCost);
      } else {
        wish[field] = values[field];
      }
    });
    wish.updatedAt = now;
    wish.updatedBy = currentUser ? currentUser.username : "system";
    await dbPut("wishlist", wish);
    updated++;
  }
  if (selectedFields.includes("status") && values.status === "stocked") {
    moveWishlistItemsToGeneralList(ids);
  }
  closeWishlistBulkEdit();
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast(
    updated + " wishlist item" + (updated === 1 ? "" : "s") + " updated",
    "ok",
  );
}
window.saveWishlistBulkEdit = saveWishlistBulkEdit;

function addSelectedWishlistItemsToSavedList(selectedListName) {
  const listName = String(selectedListName || "").trim();
  const selectedIds = getSelectedWishlistIds();
  if (!listName) return toast("Choose a saved list first", "info");
  if (!selectedIds.length) return toast("Select wishlist items first", "info");
  const list = getSavedWishlistLists().find((entry) => entry.name === listName);
  if (!list) return toast("Saved list not found", "err");
  const result = moveWishlistItemsToSavedList(selectedIds, list.id);
  if (!result.ok) return toast(result.reason, "info");
  _selectedWishlistIds.clear();
  renderWishlistPage();
  toast(
    selectedIds.length +
      " item" +
      (selectedIds.length === 1 ? "" : "s") +
      ' moved to "' +
      listName +
      '"',
    "ok",
  );
}
window.addSelectedWishlistItemsToSavedList =
  addSelectedWishlistItemsToSavedList;

let _selectedPurchaseBudgetId = "";
let _purchaseProcessing = null;

function normalizeWishlistStatus(value) {
  const status = String(value || "")
    .trim()
    .toLowerCase();
  if (status === "planned" || status === "prospective" || status === "new")
    return "planned";
  if (
    status === "in_progress" ||
    status === "in-progress" ||
    status === "inprogress"
  )
    return "in_progress";
  if (status === "stocked" || status === "completed") return "stocked";
  if (status === "discarded") return "discarded";
  if (status === "cancelled" || status === "canceled") return "cancelled";
  return "planned";
}

function labelWishlistStatus(value) {
  switch (normalizeWishlistStatus(value)) {
    case "planned":
      return "Planned";
    case "in_progress":
      return "In progress";
    case "stocked":
      return "Stocked";
    case "discarded":
      return "Discarded";
    case "cancelled":
      return "Cancelled";
    default:
      return "Planned";
  }
}

function wishStatus(wish) {
  return normalizeWishlistStatus(wish?.status);
}

function isWishlistSaleMonitorEntry(wish) {
  return String(wish?.source || "") === "sale-monitor";
}

function wishDateLabel(value) {
  if (!value) return "";
  const date = new Date(value + (value.length === 10 ? "T00:00:00" : ""));
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
}

async function markWishlistStockedById(
  wishId,
  itemId,
  stockedQty,
  actualBuyPrice,
) {
  if (!wishId || !db.objectStoreNames.contains("wishlist")) return;
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const now = new Date().toISOString();
  const requestedQty = Number(wish.requestedQty || wish.qty || stockedQty || 0);
  const purchaseQty = Number(stockedQty || requestedQty);
  const previousPurchased = Number(wish.purchasedQty || 0);
  const totalPurchased = previousPurchased + purchaseQty;
  wish.requestedQty = requestedQty;
  wish.purchasedQty = totalPurchased;
  wish.qty = Math.max(0, requestedQty - totalPurchased);
  wish.status = totalPurchased >= requestedQty ? "stocked" : "planned";
  wish.purchaseStatus = totalPurchased >= requestedQty ? "stocked" : "partial";
  wish.stockedAt =
    totalPurchased >= requestedQty ? now : wish.stockedAt || null;
  if (totalPurchased >= requestedQty) wish.dayPurchaseDate = null;
  wish.stockedItemId = itemId || null;
  if (
    wish.purchaseBudgetId &&
    db.objectStoreNames.contains("purchase_budgets")
  ) {
    const budget = await dbGet("purchase_budgets", wish.purchaseBudgetId);
    if (budget) {
      if (!Array.isArray(budget.purchaseHistory)) budget.purchaseHistory = [];
      budget.purchaseHistory.push({
        wishId: wish.id,
        itemId: itemId || null,
        name: wish.name || wish.code || "Item",
        qty: purchaseQty,
        actualBuyPrice: Number(actualBuyPrice || wish.estimatedCost || 0),
        total: purchaseQty * Number(actualBuyPrice || wish.estimatedCost || 0),
        date: now,
        createdBy: currentUser ? currentUser.username : "system",
      });
      await dbPut("purchase_budgets", budget);
    }
  }
  await dbPut("wishlist", wish);
  scheduleSync();
  if (totalPurchased >= requestedQty) {
    removeWishFromAllPlanners(wishId);
  }
}

function normalizeWishVendorQuotes(wish) {
  if (!wish || !Array.isArray(wish.vendorQuotes)) return [];
  return wish.vendorQuotes
    .map((q) => ({
      id:
        q.id ||
        "vq_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8),
      vendor: String(q.vendor || "").trim(),
      price: parseFloat(q.price),
      updatedAt: q.updatedAt || q.createdAt || new Date().toISOString(),
    }))
    .filter((q) => q.vendor && Number.isFinite(q.price) && q.price >= 0);
}

function sortWishVendorQuotes(quotes) {
  return [...quotes].sort(
    (a, b) => a.price - b.price || a.vendor.localeCompare(b.vendor),
  );
}

function getCheapestWishVendorQuote(quotes) {
  const sorted = sortWishVendorQuotes(quotes);
  return sorted.length ? sorted[0] : null;
}

/** Parse "... 36-42" from wish name to size numbers for grid. */
function parseWishShoeSizeRange(text) {
  const s = String(text || "");
  const m = s.match(/(\d+)\s*[-–-]\s*(\d+)\s*$/);
  if (!m) return null;
  const min = parseInt(m[1], 10);
  const max = parseInt(m[2], 10);
  if (
    !Number.isFinite(min) ||
    !Number.isFinite(max) ||
    min > max ||
    max - min > 40
  )
    return null;
  const sizes = [];
  for (let i = min; i <= max; i++) sizes.push(i);
  return { min, max, label: min + "–" + max, sizes };
}

function buildWishShoeOverlayHtml(wish) {
  const range =
    parseWishShoeSizeRange(wish?.name || "") ||
    parseWishShoeSizeRange(wish?.code || "");
  if (!range) return "";
  return '<span class="wd-shoe-badge">' + escapeHtml(range.label) + "</span>";
}

function renderWishShoeOverlay(wish) {
  const el = document.getElementById("wd-shoe-overlay");
  if (!el) return;
  const html = buildWishShoeOverlayHtml(wish);
  if (html) {
    el.innerHTML = html;
    el.hidden = false;
  } else {
    el.innerHTML = "";
    el.hidden = true;
  }
}

function buildWishVendorDetailHtml(quotes) {
  const sorted = sortWishVendorQuotes(quotes);
  if (!sorted.length) {
    return '<p class="wish-vendor-empty">No vendor prices yet - add one below, then Save</p>';
  }
  let html =
    '<div class="wd-vendor-table">' +
    '<div class="wd-vendor-row wd-vendor-row-hd"><span>Vendor</span><span>Amount</span></div>';
  sorted.forEach((q, i) => {
    const best = i === 0;
    html +=
      '<div class="wd-vendor-row' +
      (best ? " wd-vendor-row-best" : "") +
      '">' +
      '<span class="wd-vendor-name">' +
      escapeHtml(q.vendor) +
      "</span>" +
      '<span class="wd-vendor-amt">' +
      fmt(q.price) +
      (best ? '<span class="wd-best-tag">Best</span>' : "") +
      "</span>" +
      "</div>";
  });
  return html + "</div>";
}

function renderWishDetailItemInfo(wish) {
  const el = document.getElementById("wd-item-details");
  if (!el) return;
  const rows = [
    { label: "Name", value: wish.name, icon: "fa-tag" },
    {
      label: "Supply",
      value: wish.supplierId || wish.supplier,
      icon: "fa-truck",
    },
    { label: "Quantity", value: wish.qty > 0 ? wish.qty : "", icon: "fa-list" },
    {
      label: "Estimated Price",
      value: wish.estimatedCost > 0 ? fmt(wish.estimatedCost) : "",
      icon: "fa-coins",
      className: "price",
    },
  ];
  const html = rows
    .filter((r) => r.value)
    .map((r) => {
      if (r.className === "price") {
        return (
          '<div class="wish-detail-dl-row price-row">' +
          '<span class="wish-detail-price-icon">KSh</span>' +
          '<div class="wish-detail-price-copy"><dt>' +
          escapeHtml(r.label) +
          "</dt>" +
          "<dd>" +
          escapeHtml(String(r.value)) +
          "</dd></div>" +
          "</div>"
        );
      }
      return (
        '<div class="wish-detail-dl-row">' +
        '<span class="wish-detail-row-icon"><i class="fa-solid ' +
        r.icon +
        '"></i></span>' +
        "<dt>" +
        escapeHtml(r.label) +
        "</dt>" +
        '<dd class="' +
        (r.className || "") +
        '">' +
        escapeHtml(String(r.value)) +
        "</dd>" +
        "</div>"
      );
    })
    .join("");
  el.innerHTML = html || '<p class="wish-vendor-empty">No details</p>';
}

function buildWishTableHtml(rows, wishById) {
  const activeRows = rows.filter(
    (row) => wishStatus(wishById.get(row.wishId) || {}) !== "stocked",
  );
  const totalQty = activeRows.reduce(
    (sum, row) =>
      sum + Number((wishById.get(row.wishId) || {}).qty || row.qty || 0),
    0,
  );
  const totalAmount = activeRows.reduce((sum, row) => {
    const wish = wishById.get(row.wishId) || {};
    return (
      sum + Number(wish.qty || row.qty || 0) * Number(wish.estimatedCost || 0)
    );
  }, 0);
  const stockedMoveOptions = getSavedWishlistLists()
    .map(
      (list) =>
        '<option value="' +
        escapeHtml(list.id) +
        '">' +
        escapeHtml(list.name) +
        "</option>",
    )
    .join("");
  const bulkActions =
    '<div id="wishlist-bulk-actions" class="wishlist-bulk-actions" hidden>' +
    '<button type="button" id="wishlist-add-selected-btn" class="wish-bulk-btn" onclick="addSelectedItemsToPendingWishlistList()" hidden><i class="fa-solid fa-arrow-right"></i> Add to current list</button>' +
    '<button type="button" class="wish-bulk-btn wish-bulk-stocked" onclick="markSelectedWishlistItemsStocked()"><i class="fa-solid fa-check"></i> Mark Stocked</button>' +
    '<button type="button" class="wish-bulk-btn" onclick="moveSelectedWishlistItemsToGeneral()"><i class="fa-solid fa-arrow-left"></i> General List</button>' +
    '<select id="wishlist-stocked-destination" class="wish-bulk-destination" aria-label="Move stocked items to active list" onchange="if(this.value){moveSelectedStockedItemsToList(this.value);this.value=\'\';}"><option value="">Move stocked to...</option><option value="general">General List</option>' +
    stockedMoveOptions +
    "</select>" +
    '<button type="button" class="wish-bulk-btn" onclick="editSelectedWishlistItem()"><i class="fa-solid fa-pen"></i> Edit</button>' +
    '<button type="button" class="wish-bulk-btn" onclick="deleteSelectedWishlistItems()"><i class="fa-solid fa-trash"></i> Delete</button>' +
    "</div>";
  return (
    bulkActions +
    '<div class="wish-table-wrap"><table class="wish-table"><thead><tr><th scope="col" style="width:8%;"><span class="wish-column-label">Sel.</span><input type="checkbox" id="wish-select-all" aria-label="Select all visible wishlist items" onchange="toggleAllWishlistSelection(this.checked)"></th><th scope="col">Item</th><th scope="col">Supplier</th><th scope="col">Qty</th><th scope="col">Est. amount</th></tr></thead><tbody>' +
    rows
      .map((row) => {
        const wish = wishById.get(row.wishId) || {};
        const stocked = wishStatus(wish) === "stocked";
        const itemName = String(row.name || row.code || "").trim();
        const supply = String(wish.supplierId || wish.supplier || "").trim();
        const qty = Number(wish.qty || row.qty || 0);
        const estimatedPrice = Number(wish.estimatedCost || 0);
        const amount =
          qty > 0 && estimatedPrice > 0 ? fmt(qty * estimatedPrice) : "";
        const unit = String(wish.unit || "").trim();
        const statusLabel = labelWishlistStatus(wishStatus(wish));
        const statusClass =
          wishStatus(wish) === "in_progress"
            ? "wish-status-indicator in-progress"
            : wishStatus(wish) === "stocked"
              ? "wish-status-indicator stocked"
              : wishStatus(wish) === "cancelled"
                ? "wish-status-indicator cancelled"
                : "wish-status-indicator planned";
        const statusMarkup =
          wishStatus(wish) === "stocked" || _activeWishlistView === "stocked"
            ? ""
            : '<div class="wish-row-status"><span class="' +
              statusClass +
              '">' +
              escapeHtml(statusLabel) +
              "</span></div>";
        const isSelected = _selectedWishlistIds.has(Number(row.wishId));
        return (
          '<tr class="wish-row' +
          (stocked ? " is-stocked" : "") +
          '" data-wish-id="' +
          row.wishId +
          '" onclick="openWishlistDetail(' +
          row.wishId +
          ')">' +
          '<td class="wish-table-check-cell"><input type="checkbox" class="wish-select-item" value="' +
          row.wishId +
          '" aria-label="Select ' +
          escapeHtml(itemName) +
          '"' +
          (isSelected ? " checked" : "") +
          ' onchange="event.stopPropagation();updateWishlistSelection()"></td>' +
          '<td class="wish-table-name"><div class="wish-table-name-main">' +
          escapeHtml(itemName) +
          "</div>" +
          statusMarkup +
          "</td>" +
          "<td>" +
          escapeHtml(supply) +
          "</td>" +
          "<td>" +
          (qty > 0 ? qty + (unit ? " " + escapeHtml(unit) : "") : "") +
          "</td>" +
          '<td class="wish-table-amount">' +
          escapeHtml(amount) +
          "</td>" +
          "</tr>"
        );
      })
      .join("") +
    '</tbody><tfoot><tr><th colspan="3">Visible totals</th><th>' +
    fmtN(totalQty) +
    "</th><th>" +
    escapeHtml(fmt(totalAmount)) +
    "</th></tr></tfoot></table></div>"
  );
}

function clearWishDetailVendorForm() {
  ["wd-vendor-name", "wd-vendor-price"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

function renderWishVendorSection(wish) {
  const quotes = normalizeWishVendorQuotes(wish);
  const listEl = document.getElementById("wd-vendor-list");
  if (listEl) listEl.innerHTML = buildWishVendorDetailHtml(quotes);
}

async function openWishlistDetail(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  if (!Array.isArray(wish.vendorQuotes)) wish.vendorQuotes = [];
  _currentWishDetailId = wishId;
  const sheet = document.getElementById("wishlist-detail-sheet");
  const photo = getWishPhoto(wishId);
  const photoImg = document.getElementById("wd-photo-img");
  const photoEmpty = document.getElementById("wd-photo-empty");
  if (photo && photoImg) {
    photoImg.src = photo;
    photoImg.style.display = "block";
    if (photoEmpty) photoEmpty.style.display = "none";
    const pv = _photoViewerRegistry.get("wishDetail");
    if (pv) requestAnimationFrame(() => pv.reset());
  } else {
    if (photoImg) {
      photoImg.src = "";
      photoImg.style.display = "none";
    }
    if (photoEmpty) photoEmpty.style.display = "flex";
  }
  const nameEl = document.getElementById("wd-name");
  const noteInput = document.getElementById("wd-note-input");
  if (nameEl) nameEl.textContent = wish.name || wish.code || "Item";
  const revertBtn = document.getElementById("wd-revert-btn");
  if (revertBtn) revertBtn.disabled = wishStatus(wish) !== "stocked";
  renderWishDetailItemInfo(wish);
  renderWishShoeOverlay(wish);
  if (noteInput) noteInput.value = wish.note || "";
  await renderPurchaseListOptions(
    "wd-purchase-list",
    wish.purchaseBudgetId || "",
  );
  [
    ["wd-category", wish.category || ""],
    ["wd-supplier", wish.supplierId || wish.supplier || ""],
  ].forEach(([fieldId, value]) => {
    const field = document.getElementById(fieldId);
    if (field) field.value = value;
  });
  clearWishDetailVendorForm();
  renderWishVendorSection(wish);
  if (sheet) sheet.classList.add("open");
}
window.openWishlistDetail = openWishlistDetail;

async function saveWishlistDetail() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  if (!Array.isArray(wish.vendorQuotes)) wish.vendorQuotes = [];

  const noteInput = document.getElementById("wd-note-input");
  wish.note = noteInput ? String(noteInput.value || "").trim() : "";
  wish.category = Input.text("wd-category");
  wish.supplierId = Input.text("wd-supplier");
  wish.purchaseBudgetId =
    document.getElementById("wd-purchase-list")?.value || "";

  const vendorName = Input.text("wd-vendor-name").trim();
  const vendorPriceRaw = Input.money("wd-vendor-price");
  if (vendorName || vendorPriceRaw > 0) {
    if (!vendorName)
      return Validate.fail("Enter vendor name", "wd-vendor-name");
    if (!Validate.moneyRequired(vendorPriceRaw, "wd-vendor-price", "Amount"))
      return;
    const key = vendorName.toLowerCase();
    const existing = wish.vendorQuotes.find(
      (q) =>
        String(q.vendor || "")
          .trim()
          .toLowerCase() === key,
    );
    const now = new Date().toISOString();
    if (existing) {
      existing.vendor = vendorName;
      existing.price = vendorPriceRaw;
      existing.updatedAt = now;
    } else {
      wish.vendorQuotes.push({
        id: "vq_" + Date.now(),
        vendor: vendorName,
        price: vendorPriceRaw,
        updatedAt: now,
      });
    }
    clearWishDetailVendorForm();
  }

  await dbPut("wishlist", wish);
  scheduleSync();
  renderWishDetailItemInfo(wish);
  renderWishVendorSection(wish);
  closeWishlistDetail();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Saved", "ok");
}
window.saveWishlistDetail = saveWishlistDetail;

function closeWishlistDetail() {
  const sheet = document.getElementById("wishlist-detail-sheet");
  if (sheet) sheet.classList.remove("open");
  _currentWishDetailId = null;
}
window.closeWishlistDetail = closeWishlistDetail;

function wishlistDetailStock() {
  const id = _currentWishDetailId;
  closeWishlistDetail();
  if (id) startWishlistRestock(id);
}
window.wishlistDetailStock = wishlistDetailStock;

async function wishlistDetailRevert() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  if (!wish || wishStatus(wish) !== "stocked") return;
  wish.status = "planned";
  wish.stockedAt = null;
  wish.stockedItemId = null;
  wish.dayPurchaseDate = null;
  await dbPut("wishlist", wish);
  scheduleSync();
  closeWishlistDetail();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Moved back to wishlist", "ok");
}
window.wishlistDetailRevert = wishlistDetailRevert;

async function wishlistDetailEdit() {
  const id = _currentWishDetailId;
  if (!id) return;
  closeWishlistDetail();
  await openEditWishlistItem(id);
}
window.wishlistDetailEdit = wishlistDetailEdit;

async function wishlistDetailDelete() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  const label = wish ? wish.name || wish.code || "this item" : "this item";
  if (wish && wishStatus(wish) === "stocked") {
    if (!confirm('Discard "' + label + '"?')) return;
    const now = new Date().toISOString();
    try {
      await runAtomicWishlistOperation(
        [id],
        (record) => {
          record.status = "discarded";
          record.discardedAt = now;
          record.updatedAt = now;
        },
        () => moveWishlistItemsToGeneralList([id]),
      );
    } catch (_) {
      return toast("Could not discard the item", "err");
    }
    scheduleSync();
    closeWishlistDetail();
    await renderWishlistPage();
    toast("Item discarded", "ok");
    return;
  }
  if (!confirm('Remove "' + label + '" from wishlist?')) return;
  closeWishlistDetail();
  await deleteWishlistItem(id);
}
window.wishlistDetailDelete = wishlistDetailDelete;

function parsePriceInput(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const parsed = Number(raw.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// ===== SAVE ITEM =====
function resetInventoryListForNewItem() {
  activeTypeFilter = "all";
  activeTrackingFilter = "all";
  document.querySelectorAll("[data-stocklist-search]").forEach((search) => {
    search.value = "";
  });
  document
    .querySelectorAll("[data-stocklist-search-clear]")
    .forEach((clearSearch) => {
      clearSearch.style.display = "none";
    });
}

function readProductNotes() {
  const notes = String(UI.el("f-notes")?.value || "").trim();
  if (notes.length > 150) {
    Validate.fail("Product notes must be 150 characters or fewer", "f-notes");
    return null;
  }
  const wordCount = notes ? notes.split(/\s+/).length : 0;
  if (wordCount > 20) {
    Validate.fail("Product notes must be 20 words or fewer", "f-notes");
    return null;
  }
  return notes;
}

async function _validateItemCodeOwnership(item, previous = null) {
  const duplicateCore =
    typeof window !== "undefined" ? window.DuplicateManagerCore : null;
  const normalizeCode =
    duplicateCore?.normalizer?.normalizeCode ||
    ((value) => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const aliases = Array.isArray(item.aliases) ? [...item.aliases] : [];
  if (
    previous &&
    (String(previous.name || "") !== String(item.name || "") ||
      String(previous.code || "") !== String(item.code || ""))
  ) {
    const oldAlias = {
      name: String(previous.name || ""),
      code: String(previous.code || ""),
      itemId: item.id,
      addedAt: new Date().toISOString(),
    };
    const signature =
      normalizeCode(oldAlias.code) + "|" + String(oldAlias.name).trim().toLowerCase();
    const alreadyPresent = aliases.some((alias) => {
      const value = typeof alias === "string" ? { name: alias, code: "" } : alias;
      return (
        normalizeCode(value.code) +
          "|" +
          String(value.name || "").trim().toLowerCase() ===
        signature
      );
    });
    if (!alreadyPresent && (oldAlias.name || oldAlias.code)) aliases.push(oldAlias);
  }
  const ownedCodes = new Set(
    [item.code, ...aliases.map((alias) =>
      typeof alias === "string" ? "" : alias.code,
    )]
      .map(normalizeCode)
      .filter(Boolean),
  );
  const activeItems = (await dbAll("items")).filter(
    (existing) =>
      String(existing.id) !== String(item.id ?? "") &&
      !existing.archived &&
      !["merged", "deleted"].includes(existing.status),
  );
  for (const existing of activeItems) {
    const existingCodes = [
      existing.code,
      ...(Array.isArray(existing.aliases)
        ? existing.aliases.map((alias) =>
            typeof alias === "string" ? "" : alias.code,
          )
        : []),
    ]
      .map(normalizeCode)
      .filter(Boolean);
    if (existingCodes.some((code) => ownedCodes.has(code)))
      throw new Error(
        "That code or alias already belongs to another active product.",
      );
  }
  item.aliases = aliases;
  return item;
}

async function saveItem(addNew = false) {
  if (_inventorySaveInFlight) {
    toast("An inventory save is already in progress", "info");
    return;
  }
  _inventorySaveInFlight = true;
  _overlay.show("Saving...");
  try {
    const keepAdding = addNew && !_wishStockingFromId;
    for (const field of document.querySelectorAll(
      '#page-add input[type="number"]',
    )) {
      if (field.validity.badInput)
        return Validate.fail("Enter numbers only", field.id);
    }
    // Use hidden input; fall back to JS variable if input got cleared unexpectedly
    const editIdRaw =
      UI.el("edit-id")?.value || (_editingItemId ? String(_editingItemId) : "");

    // SHOE SIZE EDIT
    // SHOE SIZE RESTOCK - adds qty to existing, never replaces
    if (editIdRaw && editIdRaw.startsWith("shoe_restock_")) {
      const parsedEditId = /^shoe_restock_(.+?)_(.+)$/.exec(editIdRaw);
      const itemId = parsedEditId ? parseInt(parsedEditId[1], 10) : NaN;
      const size = parsedEditId ? parsedEditId[2] : "";
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec =
        findShoeSizeRecord(allSz, size) ||
        (item ? await ensureShoeSizeRecord(item, size) : null);
      if (!sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      if (item && isStockRecordOnly(item, sizeRec)) {
        toast(
          "Record Only sizes cannot be restocked. Turn on stock tracking first.",
          "err",
        );
        return;
      }
      const addQty = parseInt(UI.el("f-qty")?.value);
      if (isNaN(addQty) || addQty <= 0) {
        toast("Warning: Enter quantity to add", "err");
        return;
      }
      const buy = parsePriceInput(UI.el("f-buy")?.value);
      const sell = parsePriceInput(UI.el("f-sell")?.value);
      const nextBuy = !isNaN(buy)
        ? buy
        : sizeRec.buyPrice || item?.buyPrice || item?.buy || 0;
      const nextSell = !isNaN(sell)
        ? sell
        : sizeRec.sellPrice || item?.sellPrice || item?.sell || 0;
      if (!Validate.price(nextBuy, nextSell, "f-buy", "f-sell")) return;
      const currentQty = await readableStockQty(sizeRec, sizeRec.id);
      const newQty = currentQty + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      sizeRec.qty = newQty;
      sizeRec.buyPrice = nextBuy;
      sizeRec.sellPrice = nextSell;
      sizeRec.profit = nextSell - nextBuy;
      sizeRec.updatedAt = new Date().toISOString();
      sizeRec.qtyCache = Number(newQty);
      if (item) {
        const updSz = (await getShoeSizes(item.code)).map((record) =>
          String(record.id) === String(sizeRec.id) ? sizeRec : record,
        );
        item.qty = updSz.reduce(
          (total, size) =>
            total +
            (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
          0,
        );
        item.buyPrice = nextBuy;
        item.sellPrice = nextSell;
        item.profit = nextSell - nextBuy;
        item.updatedAt = new Date().toISOString();
        item.updatedBy = currentUser ? currentUser.username : "system";
        item.qtyCache = Number(item.qty || 0);
      }
      await persistShoeMutationAtomically({
        item,
        size: sizeRec,
        delta: addQty,
        reason: "receive",
        refId: `restock:${item?.id || sizeRec.itemId}:${sizeRec.id}`,
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncShoeSize(sizeRec);
      if (item) fbSyncItem(item);
      await recordStockInvestment(
        item || sizeRec,
        addQty * nextBuy,
        addQty,
        "Shoe restock",
      );
      fbSyncShoeSize(sizeRec);
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      await renderStockMonitorSummary();
      scheduleSync();
      toast("\U0001f4e6 Size " + size + ": +" + addQty + " to " + newQty, "ok");
      showPage("list");
      return;
    }

    if (editIdRaw && editIdRaw.startsWith("shoe_edit_")) {
      const notes = readProductNotes();
      if (notes === null) return;
      const parsedEditId = /^shoe_edit_(.+?)_(.+)$/.exec(editIdRaw);
      const itemId = parsedEditId ? parseInt(parsedEditId[1], 10) : NaN;
      const size = parsedEditId ? parsedEditId[2] : "";
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec =
        findShoeSizeRecord(allSz, size) ||
        (item ? await ensureShoeSizeRecord(item, size) : null);
      if (!sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      const qty = parseInt(UI.el("f-qty")?.value);
      const previousQty = Number(sizeRec.qty || 0);
      const buy =
        parsePriceInput(UI.el("f-buy")?.value) || sizeRec.buyPrice || 0;
      const sell =
        parsePriceInput(UI.el("f-sell")?.value) || sizeRec.sellPrice || 0;
      if (isNaN(qty) || qty < 0)
        return Validate.fail("Enter a valid quantity (0 or more)", "f-qty");
      if (!Validate.price(buy, sell, "f-buy", "f-sell")) return;
      sizeRec.qty = qty;
      sizeRec.isRecord = !!_addFormIsRecord;
      sizeRec.buyPrice = buy;
      sizeRec.sellPrice = sell;
      sizeRec.profit = sell - buy;
      sizeRec.updatedAt = new Date().toISOString();
      sizeRec.qtyCache = Number(qty);
      if (item) {
        const updSz = (await getShoeSizes(item.code)).map((record) =>
          String(record.id) === String(sizeRec.id) ? sizeRec : record,
        );
        item.qty = updSz.reduce(
          (total, size) =>
            total +
            (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
          0,
        );
        item.buyPrice = buy;
        item.sellPrice = sell;
        item.notes = notes;
        item.updatedAt = new Date().toISOString();
        item.updatedBy = currentUser ? currentUser.username : "system";
        item.qtyCache = Number(item.qty || 0);
      }
      await persistShoeMutationAtomically({
        item,
        size: sizeRec,
        delta: qty !== previousQty ? qty - previousQty : 0,
        reason: "adjust",
        refId: `edit:${item?.id || sizeRec.itemId}:${sizeRec.id}:${sizeRec.updatedAt}`,
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncShoeSize(sizeRec);
      if (item) fbSyncItem(item);
      await _completeActiveDuplicateEditTask(item?.id || itemId);
      ["f-code", "f-name", "f-size"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = false;
          el.style.opacity = "";
          el.style.cursor = "";
        }
      });
      setAddTypeLocked(false);
      setRestockBanner(false);
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      await renderStockMonitorSummary();
      scheduleSync();
      toast("Size " + size + " updated - " + qty + " pcs - " + fmt(sell), "ok");
      showPage("list");
      return;
    }

    // RESTOCK MODE
    if (editIdRaw && editIdRaw.startsWith("restock_")) {
      const existing = await dbGet(
        "items",
        parseInt(editIdRaw.replace("restock_", "")),
      );
      if (!existing) {
        toast("Warning: Item not found", "err");
        exitRestockMode();
        return;
      }
      const qtyEl = UI.el("f-qty");
      const addQty = parseInt(qtyEl ? qtyEl.value.trim() : "0");
      if (!addQty || addQty <= 0) {
        toast("Warning: Enter quantity to add", "err");
        if (qtyEl) qtyEl.focus();
        return;
      }
      if (
        addQty > CODE_MAX_QTY &&
        !confirm("Adding " + addQty + " units - confirm?")
      )
        return;
      const currentQty = await readableStockQty(existing);
      const newQty = currentQty + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      existing.qty = newQty;
      existing.qtyCache = newQty;
      existing.updatedAt = new Date().toISOString();
      await dbPut("items", existing);
      await appendStockMove({
        itemId: existing.id,
        delta: addQty,
        reason: "receive",
        refId: `restock:${existing.id}:${existing.updatedAt}`,
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncItem(existing);
      const actualBuy =
        _purchaseProcessing?.wishId === _wishStockingFromId
          ? _purchaseProcessing.unitBuy
          : existing.buyPrice || existing.buy || 0;
      await recordStockInvestment(
        existing,
        addQty * actualBuy,
        addQty,
        "Restock",
      );
      if (_wishStockingFromId) {
        await markWishlistStockedById(
          _wishStockingFromId,
          existing.id,
          addQty,
          actualBuy,
        );
        _wishStockingFromId = null;
        _purchaseProcessing = null;
      }
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      exitRestockMode();
      toast(
        "\U0001f4e6 " + existing.code + ": +" + addQty + " to " + newQty,
        "ok",
      );
      return;
    }

    // COMMON FIELDS
    const type = UI.el("f-type")?.value || "";
    const code = sanitiseCode(UI.el("f-code")?.value || "");
    const name = (UI.el("f-name")?.value || "").trim().replace(/[ \t]+/g, " ");
    const editIdNumber = /^\d+$/.test(editIdRaw) ? Number(editIdRaw) : null;
    const originalForEdit = editIdNumber
      ? await dbGet("items", editIdNumber)
      : null;
    if (editIdNumber && !originalForEdit) {
      toast("Warning: Item not found", "err");
      return;
    }
    const isIncompleteEdit = !!originalForEdit?.incomplete;
    if (!name) {
      return Validate.fail("Enter item name", "f-name");
    }
    if (!isIncompleteEdit && !type.trim()) {
      return Validate.fail("Select a category", "f-type");
    }
    if (
      !isIncompleteEdit &&
      !editIdNumber &&
      !types.some(
        (category) => category.name === type && isCategoryActive(category),
      )
    ) {
      return Validate.fail("Select an active category", "f-type");
    }
    if (!code && !isIncompleteEdit) {
      toast("Warning: Enter item code", "err");
      return;
    }
    if (code && (!editIdRaw || isIncompleteEdit)) {
      const codeMatches = await findCodeMatchesForSave(code);
      const existingCode = codeMatches.find(
        (i) => i.code === code && Number(i.id) !== editIdNumber,
      );
      // Footwear: same code is OK when adding/updating sizes on an existing shoe SKU
      const addingShoeSizes =
        existingCode && isFootwearType(type) && existingCode.isShoe;
      if (existingCode && !addingShoeSizes) {
        showCodeDropdown(codeMatches, code);
        toast(
          "Warning: Item code already exists - select it from the dropdown",
          "err",
        );
        UI.el("f-code")?.focus();
        return;
      }
    }

    // Determine Record Only mode early — affects both shoe and standard paths
    const isRecord = !!_addFormIsRecord;
    const notes = readProductNotes();
    if (notes === null) return;

    // Footwear stock is stored on the selected shoe sizes.
    if (isFootwearType(type) && !editIdRaw) {
      const savedCount = await saveShoeItems(code, name, type);
      if (!savedCount) return;
      if (_wishStockingFromId) {
        const stocked = (await dbAll("items")).find((i) => i.code === code);
        if (stocked)
          await markWishlistStockedById(_wishStockingFromId, stocked.id);
        _wishStockingFromId = null;
      }
      clearForm();
      clearAddFormPhoto();
      resetInventoryListForNewItem();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      await renderWishlistPage();
      await renderStockMonitorSummary();
      if (keepAdding) {
        toast("" + savedCount + " shoe size(s) saved. Add another item.", "ok");
      } else {
        showPage("list");
        toast("" + savedCount + " shoe size(s) saved!", "ok");
      }
      return;
    }

    // STANDARD ADD / EDIT
    const size = UI.el("f-size")?.value.trim() || "";
    const qtyRaw = isRecord ? "0" : UI.el("f-qty")?.value || "";
    const qty = qtyRaw === "" ? 0 : Number(qtyRaw);
    const unit = isRecord ? "" : UI.el("f-unit")?.value || "";
    const buyRaw = UI.el("f-buy")?.value || "";
    const sellRaw = UI.el("f-sell")?.value || "";
    const sellMinRaw = UI.el("f-sell-min")?.value || "";
    const buy = buyRaw === "" ? 0 : parsePriceInput(buyRaw);
    const sell = sellRaw === "" ? 0 : parsePriceInput(sellRaw);
    const sellPriceMin = sellMinRaw === "" ? 0 : parsePriceInput(sellMinRaw);
    if (!isRecord && qtyRaw === "")
      return Validate.fail("Enter quantity", "f-qty");
    if (
      !isRecord &&
      !getActiveUnits().some((activeUnit) => activeUnit.abbr === unit)
    )
      return Validate.fail("Activate a unit in Settings", "f-unit");
    if (
      !isRecord &&
      qtyRaw !== "" &&
      (!Number.isFinite(qty) || !Number.isInteger(qty))
    )
      return Validate.fail("Enter a whole-number quantity", "f-qty");
    if (!isRecord && qty < 0)
      return Validate.fail("Quantity cannot be negative", "f-qty");
    if (!isRecord && qty > 999999)
      return Validate.fail("Quantity exceeds maximum (999,999)", "f-qty");
    if (
      !isRecord &&
      qty > CODE_MAX_QTY &&
      !confirm("Adding " + qty + " units - confirm?")
    )
      return;
    if (isIncompleteEdit) {
      if (
        !Validate.moneyOptional(
          buyRaw === "" ? null : buy,
          "f-buy",
          "Buy price",
        )
      )
        return;
    } else if (
      !Validate.moneyRequired(
        buyRaw === "" ? null : buy,
        "f-buy",
        "Buy price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellRaw === "" ? null : sell,
        "f-sell",
        "Sell price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellMinRaw === "" ? null : sellPriceMin,
        "f-sell-min",
        "Minimum sell price",
      )
    )
      return;
    if (sellMinRaw !== "" && sellRaw === "") {
      return Validate.fail(
        "Enter a sell price before setting a minimum sell price",
        "f-sell",
      );
    }
    if (sellRaw !== "" && sell <= buy) {
      return Validate.fail(
        "Sell price must be greater than buy price (" + fmt(buy) + ")",
        "f-sell",
      );
    }
    if (sellPriceMin > 0 && sell > 0 && sellPriceMin >= sell) {
      return Validate.fail(
        "Min sell price must be lower than sell price (" + fmt(sell) + ")",
        "f-sell-min",
      );
    }
    if (sellPriceMin > 0 && buy > 0 && sellPriceMin < buy) {
      if (
        !confirm(
          "Min sell price (" +
            fmt(sellPriceMin) +
            ") is below buy price (" +
            fmt(buy) +
            "). Confirm?",
        )
      )
        return;
    }
    const profit = sell - buy;
    const item = {
      type,
      code,
      name,
      notes,
      variant: size,
      buyPrice: buy,
      sellPrice: sell,
      sellPriceMin: sellPriceMin || undefined,
      profit,
      qty,
      unit: unit || undefined,
      isRecord,
      createdAt: new Date().toISOString(),
    };
    if (editIdRaw) {
      const resolvedId = parseInt(editIdRaw);
      if (!resolvedId || isNaN(resolvedId)) {
        toast("Warning: Cannot save: item ID missing", "err");
        return;
      }
      const original = await dbGet("items", resolvedId);
      const previousQty = Number(original?.qty || 0);
      // Merge: start from original to preserve all fields (isShoe, photo refs, etc)
      // then overwrite only what the form controls
      const saved = Object.assign({}, original || {}, {
        id: resolvedId,
        type,
        code,
        name,
        notes,
        variant: size,
        buyPrice: buy,
        sellPrice: sell,
        sellPriceMin: sellPriceMin || undefined,
        profit,
        qty,
        unit: unit || undefined,
        isRecord,
        createdAt: original
          ? original.createdAt || item.createdAt
          : item.createdAt,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser ? currentUser.username : "system",
        fbId: original ? original.fbId : undefined,
      });
      await _validateItemCodeOwnership(saved, original);
      saved.dedupKey = _itemNaturalKey(saved);
      if (isIncompleteEdit) {
        const missingFields = [];
        if (!name) missingFields.push("name");
        if (!type.trim()) missingFields.push("category");
        if (!code) {
          missingFields.push("code");
          delete saved.code;
        }
        if (buyRaw.trim() === "" || !Number.isFinite(buy))
          missingFields.push("buyPrice");
        if (sellRaw.trim() === "" || !Number.isFinite(sell))
          missingFields.push("sellPrice");
        if (buyRaw.trim() === "") {
          delete saved.buyPrice;
          delete saved.buy;
        }
        if (sellRaw.trim() === "") {
          delete saved.sellPrice;
          delete saved.sell;
        }
        saved.incomplete = missingFields.length > 0;
        saved.missingFields = missingFields;
        saved.profit =
          missingFields.includes("buyPrice") ||
          missingFields.includes("sellPrice")
            ? null
            : sell - buy;
        if (!saved.fbId) {
          saved.fbId = saved.code
            ? stableItemFbId(saved)
            : "itm_offstock_" + String(saved.id);
        }
      }
      saved.qtyCache = Number(qty || 0);
      if (!isRecord && qty !== previousQty) {
        await persistStockMutationAtomically({
          item: saved,
          delta: qty - previousQty,
          reason: "adjust",
          refId: `edit:${saved.id}:${saved.updatedAt}`,
          actor: currentUser ? currentUser.username : "system",
        });
      } else {
        await dbPut("items", saved);
      }
      if (_addFormPhotoData) await setItemPhoto(saved.id, _addFormPhotoData);
      fbSyncItem(saved);
      await _backfillSalesForItem(saved); // keep itemId in sync with any code changes
      await _completeActiveDuplicateEditTask(saved.id);
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      try {
        await renderHistoryPage();
      } catch (_) {}
      toast("Item updated!", "ok");
      showPage("list");
    } else {
      // Pre-assign fbId so it's stored in IndexedDB immediately — prevents stale allItems
      const existingItems = await dbAll("items");
      const existingMatch = existingItems.find(
        (existing) => _itemNaturalKey(existing) === _itemNaturalKey(item),
      );
      if (existingMatch) {
        toast(
          "Item already exists with this code" +
            (item.variant ? " and variant" : ""),
          "info",
        );
        clearForm();
        allItems = await dbAll("items");
        await enrichShoeItems(allItems);
        renderList();
        showPage("list");
        return;
      }
      item.dedupKey = _itemNaturalKey(item);
      await _validateItemCodeOwnership(item);
      item.fbId = stableItemFbId(item);
      item.qtyCache = Number(qty || 0);
      const created = await _withSyncLock(async () => {
        const concurrentItems = await dbAll("items");
        const concurrentMatch = concurrentItems.find(
          (existing) => _itemNaturalKey(existing) === _itemNaturalKey(item),
        );
        if (concurrentMatch)
          throw new Error(
            "Item already exists with this code" +
              (item.variant ? " and variant" : ""),
          );
        await _validateItemCodeOwnership(item);
        return persistNewItemStockAtomically({
          item,
          delta: qty,
          reason: "receive",
          actor: currentUser ? currentUser.username : "system",
        });
      });
      const newId = created.id;
      item.id = newId;
      await _queueSync("items", item);
      if (created.move) await _queueSync("stock_moves", created.move);
      if (_addFormPhotoData) await setItemPhoto(newId, _addFormPhotoData);
      const actualBuy =
        _purchaseProcessing?.wishId === _wishStockingFromId
          ? _purchaseProcessing.unitBuy
          : buy;
      if (_wishStockingFromId) {
        await markWishlistStockedById(
          _wishStockingFromId,
          newId,
          qty,
          actualBuy,
        );
        _wishStockingFromId = null;
        _purchaseProcessing = null;
      } else {
        await markWishlistStockedForItem(item);
      }
      await recordStockInvestment(item, qty * actualBuy, qty, "New stock");
      fbSyncItem(item);
      // Link any existing sales with this code to the new item ID
      const _backfilled = await _backfillSalesForItem(item);
      clearForm();
      clearAddFormPhoto();
      resetInventoryListForNewItem();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      if (_backfilled > 0) {
        try {
          await renderHistoryPage();
        } catch (_) {}
      }
      if (keepAdding) {
        toast("Item saved. Add another item.", "ok");
      } else {
        showPage("list");
        showSplash(name, sell, profit);
      }
    }
  } catch (err) {
    if (err.name === "ConstraintError") {
      toast(
        "Warning: Code already exists - select from dropdown to restock",
        "err",
      );
    } else {
      toast("Warning: Save failed: " + (err.message || "Unknown error"), "err");
      console.error("[SAVE]", err);
    }
  } finally {
    _overlay.hide();
    _inventorySaveInFlight = false;
  }
}

function clearForm() {
  const pageAdd = document.getElementById("page-add");
  UI.el("edit-id").value = "";
  _editingItemId = null; // clear JS-side edit tracker
  _lastAddFormType = "";
  // Default to General category; fall back to empty if it doesn't exist
  const _defaultType = types.find(
    (t) => t.name === "General" && isCategoryActive(t),
  )
    ? "General"
    : "";
  setAddFormType(_defaultType, { skipTypeChange: true });
  UI.el("f-code").value = "";
  UI.el("f-name").value = "";
  UI.el("f-notes").value = "";
  UI.el("f-size").value = "";
  UI.el("f-qty").value = "";
  UI.el("f-buy").value = "";
  UI.el("f-sell").value = "";
  const _fSellMin = UI.el("f-sell-min");
  if (_fSellMin) _fSellMin.value = "";
  const pp = UI.el("profit-preview");
  if (pp) pp.style.display = "none";
  setSaveBtnLabel("Save & Add New");
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.textContent = "";
    ml.hidden = true;
  }
  setAddFormSubtitle();
  // Re-enable any locked fields
  ["f-code", "f-name", "f-size", "f-qty", "f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "";
      el.style.cursor = "";
    }
  });
  setAddTypeLocked(false);

  _shoeState.reset();
  resetShoeUiPanels();
  _addFormWasFootwear = false;
  _addFormIsRecord = true;
  _preloadShoeCode = "";
  if (pageAdd) pageAdd.classList.remove("footwear-add-mode");
  const cascadeWrap = document.getElementById("f-type-cascade");
  if (cascadeWrap) delete cascadeWrap.dataset.footwearMode;
  ["shoe-shared-qty", "shoe-shared-buy", "shoe-shared-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  setRestockBanner(false);
  hideRestockView();
  _wishStockingFromId = null;
  onTypeChange();

  // Apply Record Only after onTypeChange so the default stays in sync.
  setItemMode(true);

  clearCodeMatchSelect();
  hideCodeDropdown();
  const saveOnlyBtn = UI.el("save-only-btn");
  if (saveOnlyBtn) saveOnlyBtn.hidden = false;
}

// Code autocomplete helpers
let _codeDropdownActive = false;
let _editOriginItemId = null;
let _editingItemId = null; // tracks current edit ID reliably (backup to hidden input)
let _inventorySaveInFlight = false;
let _lastAddFormType = ""; // last f-type value - avoid wiping shoe sizes on tab switch
let _addFormWasFootwear = false;
let _addFormIsRecord = true; // Record Only is the default mode
let _preloadShoeCode = "";
let _selectedShoeSize = null;
let _selectedShoeSizes = new Set();
let _bulkShoeRestock = null;

async function findCodeMatchesForSave(code) {
  const clean = sanitiseCode(code);
  if (!clean) return [];
  const source = allItems && allItems.length ? allItems : await dbAll("items");
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  return [...exact, ...startsWith, ...contains, ...nameMatch].slice(0, 10);
}

async function onCodeInput() {
  const raw = UI.el("f-code").value;
  const clean = sanitiseCode(raw);
  UI.el("f-code").value = clean;
  if (!clean) {
    clearCodeMatchSelect();
    hideCodeDropdown();
    return;
  }
  const source = allItems && allItems.length ? allItems : await dbAll("items");

  // De-duplicate by code then search: exact to startsWith to contains
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      !seen.has("NAME_" + i.code) &&
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  const matches = [...exact, ...startsWith, ...contains, ...nameMatch].slice(
    0,
    10,
  );

  if (!matches.length) {
    clearCodeMatchSelect("No match");
    hideCodeDropdown();
    return;
  }
  showCodeDropdown(matches, clean);

  const exactMatches = matches.filter((i) => i.code === clean);
  if (
    exactMatches.length === 1 &&
    exactMatches[0].isShoe &&
    isAddFormFootwearContext() &&
    !UI.el("edit-id")?.value
  ) {
    await preloadShoeSizesForAdd(exactMatches[0].code);
  }
}

async function preloadShoeSizesForAdd(code) {
  if (!code || !isAddFormFootwearContext()) return;
  const items = allItems && allItems.length ? allItems : await dbAll("items");
  const product = items.find((i) => i.code === code && i.isShoe);
  if (!product) return;
  if (_preloadShoeCode === code) return;
  _preloadShoeCode = code;
  _shoeState.sizes.clear();
  const records = await getShoeSizes(code);
  if (!records.length) return;

  const { min, max } = getShoeSizeRange();
  records.forEach((sz) => {
    if (sz.size >= min && sz.size <= max) _shoeState.sizes.add(sz.size);
  });
  renderShoeSizeButtons();

  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}

// ── Restock an existing footwear collection - only missing/out-of-stock
// sizes are selectable. Sizes already carrying stock (qty > 0) are locked.
async function preloadShoeSizesForRestock(code) {
  _shoeState.reset();
  const items = allItems && allItems.length ? allItems : await dbAll("items");
  const item = items.find((record) => record.isShoe && record.code === code);
  if (!item) throw new Error("Footwear item not found.");
  const records = await getShoeSizes(code);
  records
    .filter((r) => isStockRecordOnly(item, r) || (r.qty || 0) > 0)
    .forEach((r) => _shoeState.lockedSizes.add(Number(r.size)));
  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.preloadShoeSizesForRestock = preloadShoeSizesForRestock;

// Entry point: "Restock" button on a footwear collection's stock-list header.
async function openShoeCollectionRestock(code) {
  const items = allItems && allItems.length ? allItems : await dbAll("items");
  const item = items.find((i) => i.code === code && i.isShoe);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  showPage("add");
  setTimeout(async () => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("edit-id").value = "";
    onTypeChange();

    ["f-code", "f-name"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save new sizes");
    const ml = UI.el("form-mode-label");
    if (ml) {
      ml.hidden = false;
      ml.textContent =
        "Restock " + item.code + " - missing & out-of-stock sizes only";
    }
    await preloadShoeSizesForRestock(item.code);
  }, 100);
}
window.openShoeCollectionRestock = openShoeCollectionRestock;

function showCodeDropdown(items, typedCode) {
  const select = document.getElementById("code-match-select");
  if (select) {
    select.onchange = () => selectExistingItemFromDropdown(select.value);
    select.disabled = !items.length;
    select.style.opacity = items.length ? "1" : "0.55";
    select.style.cursor = items.length ? "pointer" : "not-allowed";
    select.innerHTML =
      '<option value="">Match existing code...</option>' +
      items
        .map(
          (item) =>
            '<option value="' +
            item.id +
            '">' +
            escapeHtml(item.code) +
            "</option>",
        )
        .join("");
    hideCodeDropdown();
    return;
  }

  let dd = document.getElementById("code-dropdown");
  if (!dd) {
    dd = document.createElement("div");
    dd.id = "code-dropdown";
    dd.className = "code-dd";
    const cf = UI.el("f-code");
    if (cf) cf.parentNode.appendChild(dd);
  }
  dd.innerHTML = items
    .map((item) => {
      const isExact = item.code === typedCode;
      return `<div class="code-dd-item${isExact ? " code-dd-exact" : ""}" onclick="selectExistingItem(${item.id})">
      <div class="code-dd-code">${escapeHtml(item.code)}</div>
    </div>`;
    })
    .join("");
  dd.style.display = "block";
}

function hideCodeDropdown() {
  const dd = document.getElementById("code-dropdown");
  if (dd) dd.style.display = "none";
}

function clearCodeMatchSelect(label = "Match existing code...") {
  const select = document.getElementById("code-match-select");
  if (!select) return;
  select.innerHTML = '<option value="">' + escapeHtml(label) + "</option>";
  select.value = "";
  select.disabled = true;
  select.style.opacity = "0.55";
  select.style.cursor = "not-allowed";
}

function selectExistingItemFromDropdown(value) {
  const id = parseInt(value);
  if (!id) return;
  selectExistingItem(id);
}

async function selectExistingItem(itemId) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      hideCodeDropdown();
      return;
    }
    hideCodeDropdown();

    // If on the Add page: open the item's detail sheet directly
    // This lets the user see, restock, edit or sell without creating a duplicate
    showPage("list");
    setTimeout(async () => {
      await openSheet(itemId);
    }, 80);
  } catch (e) {
    console.error("[selectExistingItem]", e);
    toast("Error: " + e.message, "err");
  }
}

function exitRestockMode() {
  _codeDropdownActive = false;
  clearForm();
}

async function recordStockInvestment(item, amount, qty, sourceLabel) {
  const value = parseFloat(amount) || 0;
  if (value <= 0) return null;
  const entry = {
    type: "stock_purchase",
    amount: value,
    description:
      (sourceLabel || "Stock added") +
      ": " +
      (item.name || item.code || "Item") +
      (qty ? " x " + qty : ""),
    category: "stock",
    itemCode: item.code || "",
    qty: qty || 0,
    date: todayDateStr(),
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
    auto: true,
  };
  entry.id = await dbAdd("finances", entry);
  return entry;
}

function cancelEdit() {
  clearForm();
  clearAddFormPhoto();
  showInventoryTab("stock");
}

function findInventoryDuplicateGroups(items, shoeSizes, sales) {
  let managerGroups = [];
  if (
    typeof window !== "undefined" &&
    window.DuplicateManager?.active
  ) {
    const enrichedItems = items.map((item) => {
      if (!item.isShoe) return item;
      const sizes = shoeSizes
        .filter((size) => String(size.itemId) === String(item.id))
        .map((size) => size.codeSize || size.size)
        .filter((size) => size != null);
      return { ...item, sizeSet: item.sizeSet || sizes.join(",") };
    });
    managerGroups = window.DuplicateManager.detectProducts(enrichedItems, {
      sales,
    }).map((group) => {
      if (!group.exact) return group;
      const item = group.items[0];
      const code = String(item.code || "").trim().toLowerCase();
      const variant = item.isShoe
        ? "shoe:" +
          String(item.sizeSet || "")
            .split(/[,;]/)
            .map((size) => size.trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join(",")
        : "std:" +
          (String(item.variant || item.size || "").trim().toLowerCase() ||
            "no-variant");
      return { ...group, key: code + "|" + variant };
    });
  }
  const shoeCountByCode = new Map();
  for (const item of items) {
    if (!item.isShoe || ["merged", "deleted"].includes(item.status)) continue;
    const code = String(item.code || "").trim().toLowerCase();
    if (code) shoeCountByCode.set(code, (shoeCountByCode.get(code) || 0) + 1);
  }

  const groups = new Map();
  for (const item of items) {
    if (item.archived || ["merged", "deleted"].includes(item.status)) continue;
    const code = String(item.code || "").trim().toLowerCase();
    if (!code) continue;
    let variant;
    if (item.isShoe) {
      const dedupKey = String(item.dedupKey || "").trim().toLowerCase();
      const prefix = "shoe:" + code + ":";
      let sizes = String(item.sizeSet || "")
        .split(/[,;]/)
        .map((size) => size.trim().toLowerCase())
        .filter(Boolean);
      if (!sizes.length && dedupKey.startsWith(prefix)) {
        sizes = dedupKey
          .slice(prefix.length)
          .split(/[,;]/)
          .map((size) => size.trim().toLowerCase())
          .filter(Boolean);
      }
      if (!sizes.length) {
        let matches = shoeSizes.filter(
          (size) => String(size.itemId) === String(item.id),
        );
        if (!matches.length && shoeCountByCode.get(code) === 1) {
          matches = shoeSizes.filter(
            (size) => String(size.itemCode || "").trim().toLowerCase() === code,
          );
        }
        sizes = matches
          .map((size) => String(size.codeSize || size.size || "").toLowerCase())
          .filter(Boolean);
      }
      sizes = [...new Set(sizes)].sort();
      if (!sizes.length || sizes.includes("no-size")) continue;
      variant = "shoe:" + sizes.join(",");
    } else {
      variant =
        "std:" +
        (String(item.variant || item.size || "").trim().toLowerCase() ||
          "no-variant");
    }
    const key = code + "|" + variant;
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        code: item.code,
        variant,
        items: [],
      });
    }
    groups.get(key).items.push(item);
  }
  const exactGroups = [...groups.values()]
    .filter((group) => group.items.length > 1)
    .sort((left, right) =>
      String(left.code || "").localeCompare(String(right.code || "")),
    );
  const completeGroups = [...managerGroups];
  for (const exactGroup of exactGroups) {
    const exactIds = new Set(exactGroup.items.map((item) => String(item.id)));
    const covered = managerGroups.some((group) =>
      [...exactIds].every((id) =>
        group.items.some((item) => String(item.id) === id),
      ),
    );
    if (!covered) completeGroups.push(exactGroup);
  }
  return completeGroups;
}

function updateInventoryDuplicateIndicators(
  groups,
  archivedCount,
  pendingOperationCount = 0,
) {
  const duplicateCount = groups.reduce(
    (total, group) => total + group.items.length - 1,
    0,
  );
  const attentionCount = duplicateCount + pendingOperationCount;
  const tab = document.getElementById("inventory-tab-duplicates");
  const tabCount = document.getElementById("inventory-duplicates-tab-count");
  if (tab)
    tab.hidden = attentionCount === 0 && archivedCount === 0;
  if (tabCount)
    tabCount.textContent = attentionCount ? String(attentionCount) : "";
}

function _duplicateReviewId(groupKey) {
  return "duplicate-review:" + encodeURIComponent(String(groupKey || ""));
}

function _duplicateGroupFingerprint(group) {
  return JSON.stringify(
    group.items
      .map((item) => [
        String(item.code || "").trim().toLowerCase(),
        String(item.name || "").trim().toLowerCase(),
        String(item.type || "").trim().toLowerCase(),
        String(item.variant || item.size || "").trim().toLowerCase(),
        Number(item.buyPrice ?? item.buy ?? 0),
        Number(item.sellPrice ?? item.sell ?? 0),
        !!item.isShoe,
        !!item.isRecord,
      ])
      .map((fields) => JSON.stringify(fields))
      .sort(),
  );
}

function _duplicateItemFingerprint(item) {
  return JSON.stringify([
    String(item.code || "").trim().toLowerCase(),
    String(item.name || "").trim().toLowerCase(),
    String(item.type || "").trim().toLowerCase(),
    String(item.variant || item.size || "").trim().toLowerCase(),
    Number(item.buyPrice ?? item.buy ?? 0),
    Number(item.sellPrice ?? item.sell ?? 0),
    !!item.isShoe,
    !!item.isRecord,
  ]);
}

function _duplicatePairReviewKey(left, right) {
  const identity = (item) =>
    String(item.fbId || (item.id != null ? "local:" + item.id : ""));
  return [identity(left), identity(right)].sort().join("|");
}

function _duplicatePairsFromItems(items) {
  const pairs = [];
  for (let left = 0; left < items.length; left += 1) {
    for (let right = left + 1; right < items.length; right += 1) {
      const first = items[left];
      const second = items[right];
      pairs.push({
        key: _duplicatePairReviewKey(first, second),
        fingerprint: [first, second]
          .map(_duplicateItemFingerprint)
          .sort()
          .join("|"),
      });
    }
  }
  return pairs;
}

function _duplicateGroupHasPendingPairs(group, review) {
  const dismissed = new Set(
    (review?.rejectedPairs || []).map(
      (pair) => pair.key + "|" + pair.fingerprint,
    ),
  );
  for (let left = 0; left < group.items.length; left += 1) {
    for (let right = left + 1; right < group.items.length; right += 1) {
      const first = group.items[left];
      const second = group.items[right];
      const key = _duplicatePairReviewKey(first, second);
      const fingerprint = [first, second].map(_duplicateItemFingerprint).sort().join("|");
      if (!dismissed.has(key + "|" + fingerprint)) return true;
    }
  }
  return false;
}

async function _saveDuplicateReview(
  group,
  status,
  action,
  details,
  taskUpdates,
  reviewUpdates,
) {
  if (!db.objectStoreNames.contains("duplicate_reviews")) {
    throw new Error("Duplicate review storage is unavailable. Refresh the app.");
  }
  const id = _duplicateReviewId(group.key);
  const previous = (await dbGet("duplicate_reviews", id)) || {
    id,
    groupKey: group.key,
    history: [],
    tasks: [],
  };
  const now = new Date().toISOString();
  const extraUpdates =
    typeof reviewUpdates === "function" ? reviewUpdates(previous) : reviewUpdates || {};
  const addedRejectedPairs = (extraUpdates.rejectedPairs || []).filter(
    (pair) =>
      !(previous.rejectedPairs || []).some(
        (existing) =>
          existing.key === pair.key && existing.fingerprint === pair.fingerprint,
      ),
  );
  const eventId = _syncUuid();
  const historyEntry = {
    id: eventId,
    operationId: eventId,
    reviewId: id,
    groupKey: group.key,
    code: String(group.code || ""),
    variant: String(group.variant || ""),
    action,
    status,
    details: String(details || ""),
    actor: currentUser ? currentUser.username : "system",
    user: currentUser ? currentUser.username : "system",
    deviceId: _syncClient(),
    reason: String(details || ""),
    createdAt: now,
    reversible: [
      "remain_separate",
      "ignore",
      "review_later",
      "review_before_merge",
    ].includes(action),
    addedRejectedPairs,
    items: group.items.map((item) => ({
      fbId: String(item.fbId || ""),
      code: String(item.code || ""),
      name: String(item.name || ""),
      variant: String(item.variant || item.size || ""),
    })),
    before: { status: previous.status || "pending_review" },
    after: { status, action },
  };
  if (!db.objectStoreNames.contains("duplicate_review_events")) {
    throw new Error("Duplicate review history storage is unavailable. Refresh the app.");
  }
  await dbPut("duplicate_review_events", historyEntry);
  const record = {
    ...previous,
    ...extraUpdates,
    id,
    groupKey: group.key,
    code: String(group.code || ""),
    variant: String(group.variant || ""),
    fingerprint: _duplicateGroupFingerprint(group),
    status,
    lastAction: action,
    updatedAt: now,
    updatedBy: historyEntry.actor,
    history: [
      ...(Array.isArray(previous.history) ? previous.history : []),
      historyEntry,
    ].slice(-20),
    tasks: taskUpdates
      ? taskUpdates(previous.tasks || [], now)
      : Array.isArray(previous.tasks)
        ? previous.tasks
        : [],
  };
  await dbPut("duplicate_reviews", record);
  if (typeof window !== "undefined" && window.DuplicateManager?.active) {
    await window.DuplicateManager.recordDecision(
      { ...record, previousRejectedPairs: previous.rejectedPairs || [] },
      historyEntry,
    );
  }
  return record;
}

function _duplicateRejectedPairsAfterUndo(review, event) {
  if (!Array.isArray(event.addedRejectedPairs)) return null;
  const removed = new Set(
    event.addedRejectedPairs.map((pair) => pair.key + "|" + pair.fingerprint),
  );
  return (review.rejectedPairs || []).filter(
    (pair) => !removed.has(pair.key + "|" + pair.fingerprint),
  );
}

function filterDuplicateReviewGroups() {
  const value = (id) =>
    String(document.getElementById(id)?.value || "")
      .trim()
      .toLowerCase();
  const name = value("duplicate-filter-name");
  const code = value("duplicate-filter-code");
  const status = value("duplicate-filter-status");
  const category = value("duplicate-filter-category");
  const minRaw = document.getElementById("duplicate-filter-buy-min")?.value;
  const maxRaw = document.getElementById("duplicate-filter-buy-max")?.value;
  const min = minRaw ? Number(minRaw) : NaN;
  const max = maxRaw ? Number(maxRaw) : NaN;
  for (const group of document.querySelectorAll(
    "#inventory-duplicates-list .inventory-duplicate-group",
  )) {
    const groupMin = Number(group.dataset.dupBuyMin);
    const groupMax = Number(group.dataset.dupBuyMax);
    const overlapsMin = !Number.isFinite(min) || groupMax >= min;
    const overlapsMax = !Number.isFinite(max) || groupMin <= max;
    group.hidden = !(
      (!name || group.dataset.dupSearch.includes(name)) &&
      (!code || group.dataset.dupCode.includes(code)) &&
      (!status || group.dataset.dupStatus === status) &&
      (!category || group.dataset.dupCategory.includes(category)) &&
      overlapsMin &&
      overlapsMax
    );
  }
}

async function _loadDuplicateGroup(groupKey) {
  const [items, shoeSizes] = await Promise.all([
    dbAll("items"),
    db.objectStoreNames.contains("shoe_sizes") ? dbAll("shoe_sizes") : [],
  ]);
  if (db.objectStoreNames.contains("dup_groups")) {
    const stored = await dbGet("dup_groups", groupKey);
    if (stored?.items?.length) return stored;
  }
  return findInventoryDuplicateGroups(items, shoeSizes).find(
    (group) => group.key === groupKey,
  );
}

async function renderInventoryOperationRecovery() {
  const panel = document.getElementById("inventory-operation-recovery");
  if (!panel) return;
  if (!db.objectStoreNames.contains("dup_journal")) {
    _pendingInventoryOperationCount = 0;
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  const journals = (await dbAll("dup_journal")).filter((journal) =>
    ["local_applied", "sync_pending", "recovery_required"].includes(
      journal.status,
    ),
  );
  _pendingInventoryOperationCount = journals.length;
  if (!journals.length) {
    panel.hidden = true;
    panel.innerHTML = "";
    return;
  }
  panel.hidden = false;
  const retryable =
    Boolean(window.DuplicateManager?.active) &&
    journals.some((journal) =>
      ["local_applied", "sync_pending"].includes(journal.status),
    );
  panel.innerHTML =
    "<h3>Inventory operations needing attention</h3>" +
    "<p>These changes were saved locally but may need sync or manual recovery.</p>" +
    journals
      .map((journal) => {
        const status =
          journal.status === "recovery_required"
            ? "Manual recovery required"
            : "Cloud sync pending";
        const details = [
          journal.action || "Inventory operation",
          "Journal " + journal.id,
          status,
          journal.error || "",
        ]
          .filter(Boolean)
          .map(escapeHtml)
          .join(" · ");
        return (
          '<article class="inventory-operation-recovery-row">' +
          "<div><strong>" +
          details +
          "</strong><small>" +
          escapeHtml(journal.createdAt || journal.startedAt || "") +
          "</small></div>" +
          (journal.status === "recovery_required"
            ? '<span class="tag tag-red">Do not repeat this operation</span>'
            : "") +
          "</article>"
        );
      })
      .join("") +
    (retryable
      ? '<button type="button" class="inventory-duplicate-action" onclick="retryPendingInventoryJournals()">Retry pending sync</button>'
      : "");
}

async function retryPendingInventoryJournals() {
  const manager = window.DuplicateManager;
  if (
    !manager?.active ||
    typeof manager.retryPendingJournals !== "function"
  ) {
    toast("Inventory recovery service is unavailable", "err");
    return;
  }
  try {
    const pending = await manager.retryPendingJournals();
    await renderInventoryOperationRecovery();
    await renderList();
    if (pending.length) {
      toast(
        "Some inventory operations still need attention. Review the recovery panel.",
        "err",
      );
    } else {
      toast("Pending inventory sync operations were queued", "ok");
    }
  } catch (error) {
    console.error("[retryPendingInventoryJournals]", error);
    await renderInventoryOperationRecovery();
    toast("Could not retry inventory sync: " + error.message, "err");
  }
}

async function renderDuplicateReviewPage() {
  await renderInventoryOperationRecovery();
  const items = await dbAll("items");
  const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
    ? await dbAll("shoe_sizes")
    : [];
  const sales = db.objectStoreNames.contains("sales")
    ? await dbAll("sales")
    : [];
  const salesCountByItemId = new Map();
  const unitsSoldByItemId = new Map();
  const lastSaleByItemId = new Map();
  for (const sale of sales) {
    if (
      sale.itemId == null ||
      sale.cancelled ||
      sale.status === "cancelled"
    )
      continue;
    const itemId = String(sale.itemId);
    salesCountByItemId.set(
      itemId,
      (salesCountByItemId.get(itemId) || 0) + 1,
    );
    unitsSoldByItemId.set(
      itemId,
      (unitsSoldByItemId.get(itemId) || 0) + Number(sale.qty ?? 1),
    );
    const saleDate = sale.date || sale.createdAt || "";
    const previousDate = lastSaleByItemId.get(itemId) || "";
    if (
      saleDate &&
      (!previousDate ||
        (Date.parse(saleDate) || 0) > (Date.parse(previousDate) || 0))
    )
      lastSaleByItemId.set(itemId, saleDate);
  }
  const allGroups = findInventoryDuplicateGroups(items, shoeSizes, sales);
  if (db.objectStoreNames.contains("dup_groups")) {
    const pluginGroups = (await dbAll("dup_groups")).filter(
      (group) =>
        group.entity === "items" &&
        group.status === "pending" &&
        Array.isArray(group.items) &&
        group.items.length > 1,
    );
    const legacyKeys = new Set(
      allGroups.map((group) =>
        group.items.map((item) => String(item.id)).sort().join("|"),
      ),
    );
    for (const group of pluginGroups) {
      const signature = group.items
        .map((item) => String(item.id))
        .sort()
        .join("|");
      if (legacyKeys.has(signature)) continue;
      allGroups.push({
        ...group,
        key: group.key || group.id,
        code: group.code || group.items.map((item) => item.code).find(Boolean) || "",
        variant:
          group.variant ||
          group.items
            .map((item) => item.variant || item.size || "")
            .find(Boolean) ||
          "std:",
      });
      legacyKeys.add(signature);
    }
  }
  const reviews = db.objectStoreNames.contains("duplicate_reviews")
    ? await dbAll("duplicate_reviews")
    : [];
  const reviewEvents = db.objectStoreNames.contains("duplicate_review_events")
    ? await dbAll("duplicate_review_events")
    : [];
  const reviewsByKey = new Map(reviews.map((review) => [review.groupKey, review]));
  const hiddenStatuses = new Set([
    "merged",
    "archived",
    "resolved",
    "rejected_not_duplicates",
    "ignored",
  ]);
  const groups = allGroups.filter((group) => {
    const review = reviewsByKey.get(group.key);
    if (
      review &&
      review.fingerprint === _duplicateGroupFingerprint(group) &&
      hiddenStatuses.has(review.status)
    )
      return false;
    return _duplicateGroupHasPendingPairs(group, review);
  });
  const duplicateItemIds = new Set(
    groups.flatMap((group) => group.items.map((item) => String(item.id))),
  );
  const duplicateItems = items.filter((item) =>
    duplicateItemIds.has(String(item.id)),
  );
  const duplicateSizes = shoeSizes.filter((size) =>
    duplicateItemIds.has(String(size.itemId)),
  );
  const duplicateMoves = await Promise.all(
    duplicateItems.map((item) => _stockMovesForItem(item.id)),
  );
  const duplicateStockQuantities = buildStockQuantitySnapshot(
    duplicateItems,
    duplicateSizes,
    duplicateMoves.flat(),
  );
  const archived = items.filter((item) => item.archived);
  updateInventoryDuplicateIndicators(
    groups,
    archived.length,
    _pendingInventoryOperationCount,
  );

  const list = document.getElementById("inventory-duplicates-list");
  if (list) {
    if (!groups.length) {
      list.innerHTML =
        '<div class="inventory-duplicate-empty">No active duplicate groups found.</div>';
    } else {
      list.innerHTML = groups
        .map((group, groupIndex) => {
          const review = reviewsByKey.get(group.key);
          const reviewStatus =
            review && review.fingerprint === _duplicateGroupFingerprint(group)
              ? review.status
              : "pending_review";
          const confidenceLabel = group.exact !== false
            ? "Very high · exact code and compatible variant"
            : String(group.confidence || "possible")
                .replace(/_/g, " ") +
              " · " +
              Number(group.score || 0) +
              "% match";
          const groupItems = [...group.items].sort((left, right) => {
            if (String(left.id) === String(group.motherId || "")) return -1;
            if (String(right.id) === String(group.motherId || "")) return 1;
            return String(left.id).localeCompare(String(right.id));
          });
          const firstItem = groupItems[0];
          const duplicateCore =
            typeof window !== "undefined" ? window.DuplicateManagerCore : null;
          const compareVariants =
            duplicateCore?.variants?.compareVariantAttributes;
          const extractVariant =
            duplicateCore?.variants?.extractVariantAttributes;
          const canMerge = groupItems.every(
            (item) =>
              !!item.isShoe === !!firstItem.isShoe &&
              item.type === firstItem.type &&
              !!item.isRecord === !!firstItem.isRecord &&
              (!compareVariants ||
                !extractVariant ||
                !compareVariants(
                  extractVariant(firstItem),
                  extractVariant(item),
                ).different),
          );
          const motherSelectionStatus =
            group.motherSelectionStatus ||
            (group.exact ? "auto_selected" : "check_mother");
          const categoryNames = [
            ...new Set(groupItems.map((item) => String(item.type || ""))),
          ];
          const searchText = groupItems
            .flatMap((item) => [item.name || "", item.code || ""])
            .join(" ")
            .toLowerCase();
          const groupCodes = groupItems
            .map((item) => item.code || "")
            .join(" ")
            .toLowerCase();
          const groupQuantities = groupItems.map((item) =>
            item.isShoe
              ? shoeSizes
                  .filter((size) => String(size.itemId) === String(item.id))
                  .reduce(
                    (sum, size) =>
                      sum +
                      Number(
                        duplicateStockQuantities.get(
                          stockQtyKey(item.id, size.id),
                        ) || 0,
                      ),
                    0,
                  )
              : Number(
                  duplicateStockQuantities.get(stockQtyKey(item.id)) || 0,
                ),
          );
          const stockBefore = groupQuantities.reduce(
            (sum, quantity) => sum + quantity,
            0,
          );
          const stockValueBefore = groupItems.reduce(
            (sum, item, index) =>
              sum +
              groupQuantities[index] *
                Number(item.buyPrice ?? item.buy ?? 0),
            0,
          );
          const stockValueAfter =
            stockBefore *
            Number(firstItem.buyPrice ?? firstItem.buy ?? 0);
          const buyPrices = groupItems
            .map((item) => Number(item.buyPrice ?? item.buy))
            .filter(Number.isFinite);
          const minBuyPrice = buyPrices.length
            ? Math.min(...buyPrices)
            : "";
          const maxBuyPrice = buyPrices.length
            ? Math.max(...buyPrices)
            : "";
          const mergeBlockedMessage =
            "Merge is disabled because categories, tracking modes, or product variants differ. Edit the records first, then review again.";
          const itemRows = groupItems
            .map((item) => {
              const itemName = item.name || "Unnamed item";
              const isMother =
                String(item.id) === String(group.motherId || firstItem.id);
              const qty = item.isRecord
                ? "Record Only"
                : fmtN(
                    Number(
                      duplicateStockQuantities.get(stockQtyKey(item.id)) || 0,
                    ),
                  );
              const itemVariant = item.isShoe
                ? group.variant.replace(/^shoe:/, "Sizes ")
                : item.variant || item.size || "Standard";
              const itemMeta =
                "Code " +
                (item.code || "") +
                " · " +
                (item.type || "No category") +
                " · Variant " +
                itemVariant +
                " · " +
                (item.isRecord ? "Record Only" : qty + " in stock");
              const aliases = Array.isArray(item.aliases) ? item.aliases : [];
              const aliasMarkup =
                isMother && aliases.length
                  ? `<div class="inventory-duplicate-item-meta">Aliases: ${aliases
                      .map((alias, aliasIndex) => {
                        const value =
                          typeof alias === "string" ? { name: alias } : alias;
                        return `<span>${escapeHtml(value.name || value.code || "Alias")}
                          <button type="button" class="inventory-duplicate-action" data-remove-duplicate-alias="${aliasIndex}" data-alias-item-id="${Number(item.id)}" title="Remove alias; historical sales may no longer appear under this mother">Remove alias</button></span>`;
                      })
                      .join(" · ")}</div>`
                  : "";
              return `
                <article class="inventory-duplicate-item">
                  <div class="inventory-duplicate-item-main">
                    <label class="inventory-duplicate-select" title="Select this record for group review">
                      <input
                        type="checkbox"
                        data-duplicate-item-checkbox
                        value="${Number(item.id)}"
                        aria-label="Select ${escapeHtml(itemName)} for duplicate review"
                        onchange="updateDuplicateGroupDecisionButtons(${groupIndex})"
                      >
                    </label>
                    <div
                      class="inventory-duplicate-item-details"
                      title="${escapeHtml(itemName + " · " + itemMeta)}"
                    >
                      <div class="inventory-duplicate-item-title"${isMother ? ' style="font-weight:800;"' : ""}>${isMother ? "Mother · " : ""}${escapeHtml(itemName)}</div>
                      <div class="inventory-duplicate-item-meta">${escapeHtml(itemMeta)}</div>
                      ${aliasMarkup}
                    </div>
                  </div>
                  ${
                    isMother
                      ? ""
                      : `<button type="button" class="inventory-duplicate-action" data-set-duplicate-mother="${escapeHtml(group.key)}" data-mother-item-id="${Number(item.id)}">Set as mother</button>`
                  }
                </article>`;
            })
            .join("");
          const comparisonItems = groupItems.map((item) => {
              const saleCount =
                salesCountByItemId.get(String(item.id)) || 0;
              const unitsSold =
                unitsSoldByItemId.get(String(item.id)) || 0;
              const lastSaleValue =
                lastSaleByItemId.get(String(item.id)) || "";
              const lastSaleTime = Date.parse(lastSaleValue);
              const lastSaleLabel = Number.isFinite(lastSaleTime)
                ? new Date(lastSaleTime).toLocaleDateString()
                : "—";
              const stockLabel = item.isRecord
                ? "Record Only"
                : item.isShoe
                  ? shoeSizes
                      .filter(
                        (size) => String(size.itemId) === String(item.id),
                      )
                      .map(
                        (size) =>
                          String(size.size) +
                          ": " +
                          fmtN(
                            Number(
                              duplicateStockQuantities.get(
                                stockQtyKey(item.id, size.id),
                              ) || 0,
                            ),
                          ),
                      )
                      .join(", ") || "No sizes"
                  : fmtN(
                      Number(
                        duplicateStockQuantities.get(stockQtyKey(item.id)) || 0,
                      ),
                    );
              const itemVariant = item.isShoe
                ? group.variant.replace(/^shoe:/, "Sizes ")
                : item.variant || item.size || "Standard";
              const isMother =
                String(item.id) === String(group.motherId || firstItem.id);
              return {
                item,
                isMother,
                stockLabel,
                itemVariant,
                saleCount,
                unitsSold,
                lastSaleLabel,
              };
            });
          const comparisonFeatures = [
            { label: "Item", value: (entry) => (entry.isMother ? "Mother · " : "") + (entry.item.name || "Unnamed item") },
            { label: "ID", value: (entry) => String(entry.item.id) },
            { label: "Code", value: (entry) => entry.item.code || "" },
            { label: "Category", value: (entry) => entry.item.type || "No category" },
            { label: "Variant / sizes", value: (entry) => entry.itemVariant },
            { label: "Stock", value: (entry) => entry.stockLabel },
            { label: "Buy price", value: (entry) => fmt(Number(entry.item.buyPrice ?? entry.item.buy ?? 0)) },
            { label: "Sell price", value: (entry) => fmt(Number(entry.item.sellPrice ?? entry.item.sell ?? 0)) },
            {
              label: "Used in sales",
              html: true,
              value: (entry) =>
                `<span class="inventory-duplicate-sales-indicator${entry.saleCount ? " is-used" : ""}" role="img" aria-label="${entry.saleCount ? "Used in sales: " + entry.saleCount + " records" : "No sales found"}" title="${entry.saleCount ? "Used in sales: " + entry.saleCount + " records" : "No sales found"}"><i class="fa-solid ${entry.saleCount ? "fa-circle-check" : "fa-circle-xmark"}" aria-hidden="true"></i></span>`,
            },
            { label: "Units sold", value: (entry) => fmtN(entry.unitsSold) },
            { label: "Last sale", value: (entry) => entry.lastSaleLabel },
            { label: "Added by", value: (entry) => entry.item.createdBy || entry.item.addedBy || "—" },
            { label: "Score", value: (entry) => String(entry.item.motherScore ?? "—") },
            { label: "Decision", value: (entry) => (entry.isMother ? "Mother" : "Merge") },
          ];
          const comparisonHeader = comparisonItems
            .map((entry, index) => `<th scope="col">Item ${index + 1}</th>`)
            .join("");
          const comparisonRows = comparisonFeatures
            .map(
              (feature) =>
                `<tr><th scope="row">${escapeHtml(feature.label)}</th>${comparisonItems
                  .map((entry) => {
                    const value = feature.value(entry);
                    return `<td>${feature.html ? value : escapeHtml(String(value))}</td>`;
                  })
                  .join("")}</tr>`,
            )
            .join("");
          const mergeBlockedNotice = canMerge
            ? ""
            : `<div class="inventory-duplicate-merge-blocked">${escapeHtml(mergeBlockedMessage)}</div>`;
          const comparisonId = "duplicate-comparison-" + groupIndex;
          return `
            <section class="inventory-duplicate-group${groupIndex % 2 ? " inventory-duplicate-group-alt" : ""}" data-duplicate-group-key="${escapeHtml(group.key)}" data-dup-search="${escapeHtml(searchText)}" data-dup-code="${escapeHtml(groupCodes)}" data-dup-status="${escapeHtml(motherSelectionStatus)}" data-dup-category="${escapeHtml(categoryNames.join(" ").toLowerCase())}" data-dup-buy-min="${minBuyPrice}" data-dup-buy-max="${maxBuyPrice}">
              <div class="inventory-duplicate-group-heading">
                <span>${escapeHtml(group.code)} · ${escapeHtml(group.variant.replace(/^std:/, "").replace(/^shoe:/, "Sizes "))}<span class="inventory-duplicate-status">${escapeHtml(confidenceLabel)}</span><span class="inventory-duplicate-status">${escapeHtml(motherSelectionStatus.replace(/_/g, " "))}</span><span class="inventory-duplicate-status">${escapeHtml((reviewStatus || "pending_review").replace(/_/g, " "))}</span></span>
                <label class="inventory-duplicate-select-all">
                  <input type="checkbox" aria-label="Select all records in ${escapeHtml(group.code)}" onchange="toggleDuplicateGroupSelection(${groupIndex},this.checked)">
                  Select all
                </label>
                <span>${group.items.length} records</span>
              </div>
              <div class="inventory-duplicate-summary">Before: ${group.items.length} items · ${fmtN(stockBefore)} stock · ${fmt(stockValueBefore)} stock value &nbsp;|&nbsp; After merge: 1 mother · ${fmtN(stockBefore)} stock · ${fmt(stockValueAfter)} stock value</div>
              ${
                Array.isArray(group.notes) && group.notes.length
                  ? `<div class="inventory-duplicate-notes">${group.notes
                      .map(
                        (note) =>
                          `<div><strong>${escapeHtml(note.user || "Unknown")}:</strong> ${escapeHtml(note.text || "")}</div>`,
                      )
                      .join("")}</div>`
                  : ""
              }
              ${itemRows}
              <div class="inventory-duplicate-group-actions">
                <button
                  type="button"
                  class="inventory-duplicate-action inventory-duplicate-compare-button"
                  aria-controls="${comparisonId}"
                  aria-expanded="false"
                  onclick="toggleDuplicateComparison(${groupIndex})"
                >
                  <i class="fa-solid fa-table-list" aria-hidden="true"></i>
                  <span data-duplicate-comparison-label>Compare details</span>
                </button>
                <button type="button" class="inventory-duplicate-action" data-add-duplicate-note="${escapeHtml(group.key)}">Add note</button>
                <button type="button" class="inventory-duplicate-action duplicate-decision-button" data-duplicate-decision="accept" disabled onclick="openDuplicateDecision(${groupIndex}, 'accept')">Accept duplicates</button>
                <button type="button" class="inventory-duplicate-action duplicate-reject-button" data-duplicate-decision="reject" disabled onclick="openDuplicateDecision(${groupIndex}, 'reject')">Reject duplicates</button>
              </div>
              <div class="inventory-duplicate-selection-hint" data-duplicate-selection-hint>Select at least two records to Accept, or one to create an edit task.</div>
              ${mergeBlockedNotice}
              <div id="${comparisonId}" class="inventory-duplicate-comparison" hidden>
                <table>
                  <caption>Item comparison</caption>
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      ${comparisonHeader}
                    </tr>
                  </thead>
                  <tbody>${comparisonRows}</tbody>
                </table>
              </div>
            </section>`;
        })
        .join("");
      (list.querySelectorAll
        ? list.querySelectorAll("[data-set-duplicate-mother]")
        : []
      ).forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await setDuplicateReviewMother(
              button.getAttribute("data-set-duplicate-mother"),
              button.getAttribute("data-mother-item-id"),
            );
          } catch (error) {
            toast("Could not change the selected mother: " + error.message, "err");
          }
        });
      });
      (list.querySelectorAll
        ? list.querySelectorAll("[data-add-duplicate-note]")
        : []
      ).forEach((button) => {
        button.addEventListener("click", async () => {
          const note = prompt("Add a note to this duplicate group:");
          if (note == null || !note.trim()) return;
          try {
            await ensureDuplicateReviewGroup(button.dataset.addDuplicateNote);
            await window.DuplicateManager.addGroupNote({
              groupKey: button.dataset.addDuplicateNote,
              note,
            });
            toast("Duplicate group note saved.", "ok");
            await renderDuplicateReviewPage();
          } catch (error) {
            toast("Could not save duplicate group note: " + error.message, "err");
          }
        });
      });
      (list.querySelectorAll
        ? list.querySelectorAll("[data-remove-duplicate-alias]")
        : []
      ).forEach((button) => {
        button.addEventListener("click", async () => {
          try {
            await removeDuplicateAlias(
              button.getAttribute("data-alias-item-id"),
              button.getAttribute("data-remove-duplicate-alias"),
            );
          } catch (error) {
            toast("Could not remove alias: " + error.message, "err");
          }
        });
      });
    }
  }

  const unlinkedList = document.getElementById("inventory-unlinked-list");
  if (unlinkedList) {
    const unlinkedGroups =
      typeof window !== "undefined" &&
      window.DuplicateManager?.active &&
      db.objectStoreNames.contains("dup_groups")
        ? (await dbAll("dup_groups")).filter(
            (group) => group.source === "unlinked" && group.status === "pending",
          )
        : [];
    unlinkedList.innerHTML = unlinkedGroups.length
      ? unlinkedGroups
          .map((group) => {
            const suggestions = (group.suggestions || []).filter(
              (suggestion) =>
                suggestion.item && !suggestion.item.archived,
            );
            const options = suggestions
              .map(
                (suggestion) =>
                  `<option value="${Number(suggestion.item.id)}">${escapeHtml(suggestion.item.name || suggestion.item.code || "Unnamed item")} · ${Number(suggestion.score)}%</option>`,
              )
              .join("");
            const recordName =
              group.itemName || group.name || group.itemCode || group.fbId || group.id;
            return `
              <article class="inventory-unlinked-card">
                <div class="inventory-duplicate-item-title">${escapeHtml(recordName)}</div>
                <div class="inventory-duplicate-item-meta">${escapeHtml(group.store || "record")} · ${suggestions.length} product suggestion${suggestions.length === 1 ? "" : "s"}</div>
                ${
                  suggestions.length
                    ? `<label class="duplicate-decision-option"><span>Link to product
                        <select data-unlinked-target="${escapeHtml(group.id)}">${options}</select>
                      </span></label>
                      <button type="button" class="inventory-duplicate-action" data-link-unresolved="${escapeHtml(group.id)}">Link record</button>`
                    : '<div class="inventory-duplicate-empty">No active product suggestions.</div>'
                }
              </article>`;
          })
          .join("")
      : '<div class="inventory-duplicate-empty">No unresolved product references found.</div>';
    unlinkedList.querySelectorAll("[data-link-unresolved]").forEach((button) => {
      button.addEventListener("click", async () => {
        const groupKey = button.getAttribute("data-link-unresolved");
        const select = [...unlinkedList.querySelectorAll("[data-unlinked-target]")].find(
          (element) => element.getAttribute("data-unlinked-target") === groupKey,
        );
        try {
          await window.DuplicateManager.linkReferences({
            groupKey,
            itemId: Number(select?.value),
          });
          toast("Record linked to the selected product.", "ok");
          await renderDuplicateReviewPage();
        } catch (error) {
          console.error("[Duplicate Manager] could not link record:", error);
          toast("Could not link record: " + error.message, "err");
        }
      });
    });
  }

  const archivedList = document.getElementById("inventory-archived-list");
  if (archivedList) {
    archivedList.innerHTML = archived.length
      ? archived
          .map(
            (item) => `
              <article class="inventory-archived-card">
                <div class="inventory-duplicate-item">
                  <div class="inventory-duplicate-item-main">
                    <div class="inventory-duplicate-item-details">
                      <div class="inventory-duplicate-item-title">${escapeHtml(item.name || item.code || "Unnamed item")}</div>
                      <div class="inventory-duplicate-item-meta">${escapeHtml(item.code || "")} · ${escapeHtml(item.type || "No category")}</div>
                    </div>
                  </div>
                  <div class="inventory-duplicate-item-actions">
                    <button
                      type="button"
                      class="inventory-duplicate-action inventory-duplicate-action-icon"
                      title="Restore ${escapeHtml(item.name || item.code || "item")}"
                      aria-label="Restore ${escapeHtml(item.name || item.code || "item")}"
                      onclick="restoreArchivedInventoryItem(${Number(item.id)})"
                    ><i class="fa-solid fa-rotate-left" aria-hidden="true"></i></button>
                    <button
                      type="button"
                      class="inventory-duplicate-action inventory-duplicate-action-icon inventory-duplicate-action-danger"
                      title="Delete ${escapeHtml(item.name || item.code || "item")}"
                      aria-label="Delete ${escapeHtml(item.name || item.code || "item")}"
                      onclick="deleteDuplicateInventoryItem(${Number(item.id)})"
                    ><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
                  </div>
                </div>
              </article>`,
          )
          .join("")
      : '<div class="inventory-duplicate-empty">No archived items.</div>';
  }

  const historyList = document.getElementById("inventory-duplicate-history-list");
  if (historyList) {
    const history = (reviewEvents.length
      ? reviewEvents
      : reviews.flatMap((review) =>
          (Array.isArray(review.history) ? review.history : []).map((entry) => ({
            ...entry,
            reviewId: review.id,
            groupKey: review.groupKey,
            code: review.code || "",
          })),
        ))
      .sort((left, right) =>
        String(right.createdAt || "").localeCompare(String(left.createdAt || "")),
      )
      .slice(0, 30);
    historyList.innerHTML = history.length
      ? history
          .map((entry) => {
            const names = (entry.items || [])
              .map((item) => item.name || item.code)
              .filter(Boolean)
              .join(", ");
            return `
              <article class="inventory-duplicate-history-entry">
                <strong>${escapeHtml(entry.action || "Review updated")}</strong>
                <span class="inventory-duplicate-status">${escapeHtml(String(entry.status || "").replace(/_/g, " "))}</span>
                <div>${escapeHtml(entry.code)}${names ? " · " + escapeHtml(names) : ""}</div>
                ${entry.details ? `<div>${escapeHtml(entry.details)}</div>` : ""}
                <div class="inventory-duplicate-history-meta">${escapeHtml(entry.actor || "Unknown")} · ${escapeHtml(entry.createdAt || "")}</div>
                ${entry.reversible ? `<button type="button" class="inventory-duplicate-action" onclick="undoDuplicateReviewDecision('${escapeHtml(entry.reviewId || "")}','${escapeHtml(entry.id || "")}')">Undo</button>` : ""}
              </article>`;
          })
          .join("")
      : '<div class="inventory-duplicate-empty">No duplicate decisions recorded yet.</div>';
  }
  await refreshDuplicateTaskNotifications();
}

let _pendingDuplicateDecision = null;
let _activeDuplicateEditTask = null;

function _selectedDuplicatePrimary(group) {
  const selectedId = document.getElementById("duplicate-primary-item")?.value;
  return group.items.find((item) => String(item.id) === String(selectedId)) ||
    group.items[0];
}

async function ensureDuplicateReviewGroup(groupKey) {
  const groups = db.objectStoreNames.contains("dup_groups")
    ? await dbAll("dup_groups")
    : [];
  if (groups.some((group) => String(group.key || group.id) === String(groupKey)))
    return;
  const group = await _loadDuplicateGroup(groupKey);
  if (!group)
    throw new Error("The duplicate group is no longer available.");
  await window.DuplicateManager.markAsDuplicate({
    groupKey,
    itemIds: group.items.map((item) => item.id),
  });
}

async function setDuplicateReviewMother(groupKey, itemId) {
  await ensureDuplicateReviewGroup(groupKey);
  await window.DuplicateManager.setDuplicateMother({ groupKey, itemId });
  toast("Mother item updated.", "ok");
  await renderDuplicateReviewPage();
}

async function removeDuplicateAlias(itemId, aliasIndex) {
  const item = await dbGet("items", Number(itemId));
  const aliases = Array.isArray(item?.aliases) ? item.aliases : [];
  const alias = aliases[Number(aliasIndex)];
  if (!item || !alias)
    throw new Error("The selected alias is no longer available.");
  const value = typeof alias === "string" ? { name: alias } : alias;
  if (
    !confirm(
      "Remove this alias from the mother? " +
        "Sales using it may no longer appear in the mother's report.",
    )
  )
    return;
  const result = await window.DuplicateManager.removeAlias({
    itemId: item.id,
    name: value.name || "",
    code: value.code || "",
  });
  const salesWarning = result.affectedSales
    ? " " + fmtN(result.affectedSales) + " historical sales may be excluded from this mother's report."
    : "";
  toast("Alias removed." + salesWarning, "ok");
  await renderDuplicateReviewPage();
  await renderList();
}

function updateDuplicateGroupDecisionButtons(groupIndex) {
  const card = document.querySelectorAll(".inventory-duplicate-group")[
    Number(groupIndex)
  ];
  if (!card) return;
  const checkboxes = [...card.querySelectorAll("[data-duplicate-item-checkbox]")];
  const selectedCount = checkboxes.filter((input) => input.checked).length;
  card.querySelectorAll("[data-duplicate-decision]").forEach((button) => {
    button.disabled =
      button.dataset.duplicateDecision === "accept"
        ? selectedCount < 2
        : selectedCount < 1;
  });
  const selectAll = card.querySelector(".inventory-duplicate-select-all input");
  if (selectAll) {
    selectAll.checked = selectedCount === checkboxes.length;
    selectAll.indeterminate = selectedCount > 0 && selectedCount < checkboxes.length;
  }
  const hint = card.querySelector("[data-duplicate-selection-hint]");
  if (hint) {
    hint.textContent =
      selectedCount +
      " selected · Accept requires 2; Reject requires 2 (or 1 for an edit task).";
  }
}

function toggleDuplicateGroupSelection(groupIndex, checked) {
  const card = document.querySelectorAll(".inventory-duplicate-group")[
    Number(groupIndex)
  ];
  if (!card) {
    toast("Duplicate group is unavailable. Refresh and try again.", "err");
    return;
  }
  card.querySelectorAll("[data-duplicate-item-checkbox]").forEach((input) => {
    input.checked = !!checked;
  });
  updateDuplicateGroupDecisionButtons(groupIndex);
}

function _duplicateEditFieldsMarkup() {
  return [
    ["name", "Name"],
    ["code", "Code"],
    ["category", "Category"],
    ["buyPrice", "Buy price"],
    ["sellPrice", "Sell price"],
    ["variant", "Variant"],
  ]
    .map(
      ([value, label]) =>
        `<label><input type="checkbox" name="duplicate-edit-field" value="${value}" checked> ${label}</label>`,
    )
    .join("");
}

async function _openDuplicateDecision(groupIndex, decision) {
  const card = document.querySelectorAll(".inventory-duplicate-group")[
    Number(groupIndex)
  ];
  const groupKey = card?.dataset.duplicateGroupKey;
  const group = groupKey ? await _loadDuplicateGroup(groupKey) : null;
  const dialog = document.getElementById("duplicate-decision-dialog");
  const options = document.getElementById("duplicate-decision-options");
  const title = document.getElementById("duplicate-decision-title");
  const description = document.getElementById("duplicate-decision-description");
  if (!group || !dialog || !options || !title || !description) {
    toast("This duplicate group is no longer available. Refresh and try again.", "err");
    return;
  }
  const itemCheckboxes = [...card.querySelectorAll("[data-duplicate-item-checkbox]")];
  const selectedIds = itemCheckboxes
    .filter((checkbox) => checkbox.checked)
    .map((checkbox) => String(checkbox.value));
  const isAccept = decision === "accept";
  if (selectedIds.length < (isAccept ? 2 : 1)) {
    toast(
      isAccept
        ? "Select at least two records to accept them as duplicates."
        : "Select a record to reject the match or create an edit task.",
      "info",
    );
    return;
  }
  const selectedItems = group.items.filter((item) =>
    selectedIds.includes(String(item.id)),
  );
  const primary = selectedItems[0];
  const firstItem = selectedItems[0];
  const duplicateCore =
    typeof window !== "undefined" ? window.DuplicateManagerCore : null;
  const compareVariants =
    duplicateCore?.variants?.compareVariantAttributes;
  const extractVariant =
    duplicateCore?.variants?.extractVariantAttributes;
  const variantsCompatible =
    !compareVariants ||
    !extractVariant ||
    selectedItems.every(
      (item) =>
        !compareVariants(
          extractVariant(firstItem),
          extractVariant(item),
        ).different,
    );
  const canMerge =
    variantsCompatible &&
    selectedItems.every(
      (item) =>
        !!item.isShoe === !!firstItem.isShoe &&
        item.type === firstItem.type &&
        !!item.isRecord === !!firstItem.isRecord,
    );
  const isSuper = currentUser?.role === "super";
  const itemOptions = selectedItems
    .map(
      (item) =>
        `<option value="${Number(item.id)}"${String(item.id) === String(primary.id) ? " selected" : ""}>${escapeHtml(item.name || item.code || "Unnamed item")} · ${escapeHtml(item.code || "")}</option>`,
    )
    .join("");
  const defaultStockSourceId =
    selectedItems.find((item) => String(item.id) !== String(primary.id))?.id;
  const stockSourceOptions = selectedItems
    .map(
      (item) =>
        `<option value="${Number(item.id)}"${String(item.id) === String(defaultStockSourceId) ? " selected" : ""}>${escapeHtml(item.name || item.code || "Unnamed item")} · ${escapeHtml(item.code || "")}</option>`,
    )
    .join("");
  const defaultAcceptAction = canMerge && isSuper ? "merge" : "retain_primary";

  _pendingDuplicateDecision = {
    groupKey,
    decision: isAccept ? "accept" : "reject",
    selectedItemIds: selectedIds,
  };
  if (_pendingDuplicateDecision.decision === "accept") {
    title.textContent = "Accept duplicates";
    description.textContent =
      "Choose how to resolve the " + selectedItems.length +
      " selected records. Unchecked records remain unchanged.";
    options.innerHTML = `
      <label class="duplicate-decision-option"><span>Primary item
        <select id="duplicate-primary-item">${itemOptions}</select>
      </span></label>
      <label class="duplicate-decision-option"><span>Resolution
        <select id="duplicate-resolution-select" onchange="toggleDuplicateEditTaskOptions()">
          <option value="merge"${canMerge && isSuper ? "" : " disabled"}${defaultAcceptAction === "merge" ? " selected" : ""}>Merge into primary${!isSuper ? " (super user only)" : ""}</option>
          <option value="archive_all">Archive selected records</option>
          <option value="retain_primary"${defaultAcceptAction === "retain_primary" ? " selected" : ""}>Retain primary; archive the others</option>
          <option value="delete_redundant"${!isSuper ? " disabled" : ""}>Delete redundant records${!isSuper ? " (super user only)" : ""}</option>
          <option value="move_stock"${!isSuper ? " disabled" : ""}>Move stock to primary${!isSuper ? " (super user only)" : ""}</option>
          <option value="write_off"${!isSuper ? " disabled" : ""}>Write off stock${!isSuper ? " (super user only)" : ""}</option>
          <option value="fix_stock"${!isSuper ? " disabled" : ""}>Fix counted stock${!isSuper ? " (super user only)" : ""}</option>
          <option value="review">Review before merging</option>
        </select>
      </span></label>
      <div id="duplicate-stock-action-options" hidden>
        <label class="duplicate-decision-option"><span>Stock item
          <select id="duplicate-stock-source-item">${stockSourceOptions}</select>
        </span></label>
        <label class="duplicate-decision-option"><span id="duplicate-stock-quantity-label">Quantity
          <input id="duplicate-stock-action-quantity" type="number" min="0" step="1" inputmode="numeric">
        </span></label>
        <label class="duplicate-decision-option"><span>Size (required for footwear)
          <input id="duplicate-stock-action-size" type="text" inputmode="decimal">
        </span></label>
        <label class="duplicate-decision-option"><span>Reason
          <input id="duplicate-stock-action-reason" type="text" maxlength="240" required>
        </span></label>
      </div>
      <p id="duplicate-resolution-description" class="duplicate-decision-note"></p>
      <p class="duplicate-decision-note">No records are merged automatically. Stock is added to the primary, sale records remain unchanged, and the other items are retained as merged records.</p>`;
  } else {
    title.textContent = "Reject duplicates";
    description.textContent =
      selectedItems.length < 2
        ? "Create an editing task for the selected record."
        : "Record a decision for the selected records, or create an edit task.";
    const rejectHasPair = selectedItems.length > 1;
    options.innerHTML = `
      <label class="duplicate-decision-option"><span>Decision
        <select id="duplicate-resolution-select" onchange="toggleDuplicateEditTaskOptions()">
          <option value="remain_separate"${rejectHasPair ? " selected" : " disabled"}>Remain separate</option>
          <option value="ignore"${rejectHasPair ? "" : " disabled"}>Ignore this match</option>
          <option value="review_later"${rejectHasPair ? "" : " disabled"}>Review later</option>
          <option value="edit"${rejectHasPair ? "" : " selected"}>Create an editing task</option>
        </select>
      </span></label>
      <p id="duplicate-resolution-description" class="duplicate-decision-note"></p>
      <div id="duplicate-edit-task-options" hidden>
        <label class="duplicate-decision-option">
          <span>Product to edit
            <select id="duplicate-edit-task-item">${itemOptions}</select>
          </span>
        </label>
        <div class="duplicate-decision-field-list">${_duplicateEditFieldsMarkup()}</div>
      </div>
      <p class="duplicate-decision-note">Rejected matches are remembered across devices and will be suggested again if the compared product details change.</p>`;
  }
  toggleDuplicateEditTaskOptions();
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function openDuplicateDecision(groupIndex, decision) {
  _openDuplicateDecision(groupIndex, decision).catch((error) => {
    console.error("[inventory] could not open duplicate decision:", error);
    toast("Could not open duplicate decision: " + (error.message || String(error)), "err");
  });
}

function toggleDuplicateEditTaskOptions() {
  const selected = document.getElementById("duplicate-resolution-select")?.value;
  const options = document.getElementById("duplicate-edit-task-options");
  if (options) options.hidden = selected !== "edit";
  const stockOptions = document.getElementById("duplicate-stock-action-options");
  if (stockOptions)
    stockOptions.hidden = !["move_stock", "write_off", "fix_stock"].includes(
      selected,
    );
  const quantityLabel = document.getElementById(
    "duplicate-stock-quantity-label",
  );
  if (quantityLabel)
    quantityLabel.firstChild.textContent =
      selected === "fix_stock" ? "Counted quantity" : "Quantity";
  const description = document.getElementById("duplicate-resolution-description");
  if (description) {
    const descriptions = {
      merge: "Merge compatible standard items into the primary. Stock is summed and sale history remains unchanged.",
      archive_all: "Archive all selected duplicate records. They remain recoverable from the archived-items list.",
      retain_primary: "Keep the selected primary active and archive the other selected records.",
      delete_redundant: "Mark redundant items as deleted. Stock must be moved or written off first; sales remain unchanged.",
      move_stock: "Transfer the entered quantity from the selected item to the primary. Footwear transfers require the same size on both items.",
      write_off: "Remove the entered quantity from the selected item and record the reason.",
      fix_stock: "Set the selected item's stock to the counted quantity; the difference is recorded as a stock movement.",
      review: "Leave the group pending and inspect the comparison table before making another decision.",
      remain_separate: "Confirm these are different products and suppress this match until product details change.",
      ignore: "Dismiss this suggestion without changing either product.",
      review_later: "Leave the group pending for a later review.",
      edit: "Create a task for the selected product and chosen fields.",
    };
    description.textContent = descriptions[selected] || "";
  }
}

function closeDuplicateDecisionDialog() {
  const dialog = document.getElementById("duplicate-decision-dialog");
  if (dialog?.open && typeof dialog.close === "function") dialog.close();
  else dialog?.removeAttribute("open");
  _pendingDuplicateDecision = null;
}

async function _archiveDuplicateItems(items) {
  const stockItems = [];
  for (const item of items) {
    if (!item.isRecord && (await readableStockQty(item)) > 0) stockItems.push(item);
  }
  if (
    stockItems.length &&
    !confirm(
      "Some records still have stock. Archive them anyway? Stock will remain recorded, but the items will be hidden from active stock and sales.",
    )
  )
    return false;
  const now = new Date().toISOString();
  for (const item of items) {
    item.archived = true;
    item.archivedAt = now;
    item.updatedAt = now;
    item.updatedBy = currentUser ? currentUser.username : "system";
    await dbPut("items", item);
    await fbSyncItem(item);
  }
  return true;
}

async function _createDuplicateEditTask(group) {
  const itemId = Number(document.getElementById("duplicate-edit-task-item")?.value);
  const item = group.items.find((entry) => Number(entry.id) === itemId);
  const fields = [...document.querySelectorAll('input[name="duplicate-edit-field"]:checked')]
    .map((input) => input.value);
  if (!item || !fields.length) {
    toast("Select a product and at least one field to edit.", "err");
    return false;
  }
  if (!item.fbId && typeof window.ensureItemFbId === "function")
    item.fbId = await window.ensureItemFbId(item);
  const task = {
    id: _syncUuid(),
    groupKey: group.key,
    itemId: item.id,
    itemFbId: String(item.fbId || ""),
    itemCode: String(item.code || ""),
    itemName: String(item.name || ""),
    variant: String(item.variant || item.size || ""),
    clientId: _syncClient(),
    fields,
    status: "pending",
    assignedTo: "",
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  await _saveDuplicateReview(
    group,
    "editing_required",
    "edit_task_created",
    "Editing task created for " + fields.join(", "),
    (tasks) => [...tasks, task],
  );
  return true;
}

async function _confirmDuplicateDecision() {
  if (!_pendingDuplicateDecision) {
    toast("No duplicate decision is open.", "err");
    return;
  }
  const pending = _pendingDuplicateDecision;
  const selected = document.getElementById("duplicate-resolution-select");
  const selectedOption = selected?.selectedOptions?.[0];
  if (!selected || !selected.value || selectedOption?.disabled) {
    toast("Choose an available resolution option.", "err");
    return;
  }
  const group = await _loadDuplicateGroup(pending.groupKey);
  if (!group) {
    closeDuplicateDecisionDialog();
    toast("This group changed. Refresh and review it again.", "err");
    return;
  }
  const action = selected.value;
  try {
    const selectedIds = new Set(pending.selectedItemIds || []);
    const selectedItems = group.items.filter((item) =>
      selectedIds.has(String(item.id)),
    );
    const requiredCount =
      pending.decision === "accept" || action !== "edit" ? 2 : 1;
    if (selectedItems.length < requiredCount) {
      toast(
        requiredCount === 2
          ? "Select at least two records for this decision."
          : "Select a product for the editing task.",
        "info",
      );
      return;
    }
    const decisionGroup = { ...group, items: selectedItems };
    const allGroupItemsSelected = selectedItems.length === group.items.length;
    if (pending.decision === "reject") {
      if (action === "edit") {
        if (!(await _createDuplicateEditTask(decisionGroup))) return;
      } else {
        const statusByAction = {
          remain_separate: "rejected_not_duplicates",
          ignore: "ignored",
          review_later: "review_later",
        };
        const finalStatus = statusByAction[action];
        if (!finalStatus) throw new Error("Unsupported rejection decision.");
        const status = allGroupItemsSelected ? finalStatus : "pending_review";
        const details =
          action === "remain_separate"
            ? "Confirmed selected products as separate."
            : action === "ignore"
              ? "Dismissed the selected match without changing product records."
              : "Deferred review of the selected records.";
        let reviewUpdates;
        if (action === "remain_separate" || action === "ignore") {
          for (const item of selectedItems) {
            if (!item.fbId && typeof window.ensureItemFbId === "function")
              item.fbId = await window.ensureItemFbId(item);
          }
          const rejectedPairs = _duplicatePairsFromItems(selectedItems);
          reviewUpdates = (previous) => ({
            rejectedPairs: [
              ...(previous.rejectedPairs || []),
              ...rejectedPairs.filter(
                (pair) =>
                  !(previous.rejectedPairs || []).some(
                    (existing) =>
                      existing.key === pair.key &&
                      existing.fingerprint === pair.fingerprint,
                  ),
              ),
            ],
          });
        }
        await _saveDuplicateReview(
          decisionGroup,
          status,
          action,
          details,
          null,
          reviewUpdates,
        );
      }
    } else {
      const primary = _selectedDuplicatePrimary(decisionGroup);
      const selectedItemIds = selectedItems.map((item) => item.id);
      if (action === "merge") {
        const merged = await window.DuplicateManager.mergeItems({
          groupKey: group.key,
          preferredItemId: primary.id,
          itemIds: selectedItemIds,
        });
        if (!merged) throw new Error("The group changed or could not be merged safely.");
        const remainingGroup = await _loadDuplicateGroup(group.key);
        await _saveDuplicateReview(
          decisionGroup,
          remainingGroup ? "pending_review" : "merged",
          "merge",
          "Merged selected records into " +
            (primary.name || primary.code || "the selected primary") +
            (remainingGroup ? "; remaining matches are still pending." : "."),
        );
      } else if (action === "archive_all") {
        if (!(await _archiveDuplicateItems(selectedItems))) return;
        const remainingGroup = await _loadDuplicateGroup(group.key);
        await _saveDuplicateReview(
          decisionGroup,
          remainingGroup ? "pending_review" : "archived",
          "archive_all",
          "Archived " + selectedItems.length + " selected record(s).",
        );
      } else if (action === "retain_primary") {
        const redundant = selectedItems.filter(
          (item) => String(item.id) !== String(primary.id),
        );
        if (!(await _archiveDuplicateItems(redundant))) return;
        const remainingGroup = await _loadDuplicateGroup(group.key);
        await _saveDuplicateReview(
          decisionGroup,
          remainingGroup ? "pending_review" : "resolved",
          "retain_primary",
          "Kept " +
            (primary.name || primary.code || "the selected primary") +
            " active; archived " +
            redundant.length +
            " selected record(s)." +
            (remainingGroup ? " Other matches remain pending." : ""),
        );
      } else if (action === "delete_redundant") {
        if (currentUser?.role !== "super")
          throw new Error("Only a super user can delete duplicate products.");
        const redundant = selectedItems.filter(
          (item) => String(item.id) !== String(primary.id),
        );
        const allSales = db.objectStoreNames.contains("sales")
          ? await dbAll("sales")
          : [];
        const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
        const hasRecentSales = redundant.some((item) =>
          allSales.some((sale) => {
            const date = Date.parse(sale.date || sale.createdAt || "");
            const matches =
              String(sale.itemId || "") === String(item.id) ||
              (!!item.fbId && String(sale.itemFbId || "") === String(item.fbId));
            return (
              matches &&
              Number.isFinite(date) &&
              date >= cutoff &&
              !sale.cancelled &&
              sale.status !== "cancelled"
            );
          }),
        );
        const warning = hasRecentSales
          ? "\n\nOne or more items were sold in the last 30 days. Their sales will be kept unchanged."
          : "\n\nSales history will be kept unchanged.";
        if (!confirm("Mark the redundant items as deleted?" + warning))
          return;
        const deleteResult = await window.DuplicateManager.deleteItems({
          itemIds: redundant.map((item) => item.id),
          confirmRecentSales: hasRecentSales,
        });
        if (deleteResult?.syncPending)
          toast("Items deleted locally; cloud sync is pending.", "");
        const remainingGroup = await _loadDuplicateGroup(group.key);
        await _saveDuplicateReview(
          decisionGroup,
          remainingGroup ? "pending_review" : "resolved",
          "delete_redundant",
          "Marked as deleted " +
            redundant.length +
            " selected redundant record(s)." +
            (remainingGroup ? " Other matches remain pending." : ""),
        );
      } else if (
        action === "move_stock" ||
        action === "write_off" ||
        action === "fix_stock"
      ) {
        const quantityInput = document.getElementById(
          "duplicate-stock-action-quantity",
        );
        const stockResult = await window.DuplicateManager.stockAction({
          action,
          sourceItemId: document.getElementById(
            "duplicate-stock-source-item",
          )?.value,
          targetItemId: primary.id,
          qty: quantityInput?.value,
          quantity: quantityInput?.value,
          size: document.getElementById("duplicate-stock-action-size")?.value,
          reason: document.getElementById("duplicate-stock-action-reason")?.value,
        });
        await _saveDuplicateReview(
          decisionGroup,
          "pending_review",
          action,
          action.replace(/_/g, " ") +
            " completed (" +
            fmtN(Math.abs(stockResult.stockAfter - stockResult.stockBefore)) +
            " units changed).",
        );
      } else if (action === "review") {
        await _saveDuplicateReview(
          decisionGroup,
          allGroupItemsSelected ? "confirmed_duplicate" : "pending_review",
          "review_before_merge",
          "Confirmed selected records for manual comparison; no records changed.",
        );
      } else {
        throw new Error("Unsupported duplicate resolution.");
      }
    }
    closeDuplicateDecisionDialog();
    await renderDuplicateReviewPage();
    await renderList();
    toast("Duplicate review decision saved.", "ok");
  } catch (error) {
    console.error("[inventory] duplicate resolution failed:", error);
    toast("Could not resolve duplicates: " + (error.message || String(error)), "err");
  }
}

function confirmDuplicateDecision() {
  _confirmDuplicateDecision().catch((error) => {
    console.error("[inventory] duplicate decision failed:", error);
    toast("Could not resolve duplicates: " + (error.message || String(error)), "err");
  });
}

function _duplicateTaskIsOpen(task) {
  return task.status === "pending" || task.status === "in_progress";
}

async function refreshDuplicateTaskNotifications() {
  const wrap = document.getElementById("duplicate-task-notification-wrap");
  const count = document.getElementById("duplicate-task-notification-count");
  const list = document.getElementById("duplicate-task-notification-list");
  if (!wrap || !count || !list || !db.objectStoreNames.contains("duplicate_reviews"))
    return;
  const reviews = await dbAll("duplicate_reviews");
  const tasks = reviews.flatMap((review) =>
    (review.tasks || [])
      .filter(_duplicateTaskIsOpen)
      .map((task) => ({ review, task })),
  );
  wrap.hidden = tasks.length === 0;
  count.textContent = tasks.length > 99 ? "99+" : String(tasks.length);
  list.innerHTML = tasks.length
    ? tasks
        .map(({ review, task }) => {
          const fieldNames = (task.fields || []).join(", ");
          const reviewers = ["onchari", "vanice", "trevor"];
          return `
            <article class="duplicate-task-card">
              <h3>Product details require editing</h3>
              <p>${escapeHtml(task.itemName || task.itemCode || "Product")} · ${escapeHtml(fieldNames || "Review product details")}</p>
              <div class="duplicate-task-meta">${escapeHtml(task.status.replace(/_/g, " "))} · Duplicate review</div>
              <div class="duplicate-task-meta">Assigned to:
                <select aria-label="Assign reviewer" onchange="assignDuplicateReviewTask('${escapeHtml(review.id)}','${escapeHtml(task.id)}',this.value)">
                  <option value="">Unassigned</option>
                  ${reviewers.map((name) => `<option value="${name}"${task.assignedTo === name ? " selected" : ""}>${name}</option>`).join("")}
                </select>
              </div>
              <div class="duplicate-task-actions">
                <button type="button" onclick="openDuplicateReviewTask('${escapeHtml(review.id)}','${escapeHtml(task.id)}')">Open product</button>
                <button type="button" onclick="completeDuplicateReviewTask('${escapeHtml(review.id)}','${escapeHtml(task.id)}','cancelled')">Cancel task</button>
              </div>
            </article>`;
        })
        .join("")
    : '<div class="inventory-duplicate-empty">No pending duplicate review tasks.</div>';
}

function openDuplicateTaskCenter() {
  const panel = document.getElementById("duplicate-task-panel");
  if (!panel) {
    toast("Notification centre is unavailable.", "err");
    return;
  }
  panel.hidden = false;
  refreshDuplicateTaskNotifications().catch((error) => {
    console.error("[inventory] could not refresh duplicate notifications:", error);
    toast("Could not load notifications: " + (error.message || String(error)), "err");
  });
}

function closeDuplicateTaskCenter() {
  const panel = document.getElementById("duplicate-task-panel");
  if (panel) panel.hidden = true;
}

async function _updateDuplicateReviewTask(reviewId, taskId, taskStatus) {
  const review = await dbGet("duplicate_reviews", reviewId);
  if (!review) throw new Error("Review record not found.");
  const group = await _loadDuplicateGroup(review.groupKey);
  const task = (review.tasks || []).find((entry) => entry.id === taskId);
  if (!task) throw new Error("Editing task not found.");
  const now = new Date().toISOString();
  const tasks = review.tasks.map((entry) =>
    entry.id === taskId
      ? {
          ...entry,
          status: taskStatus,
          updatedAt: now,
          ...(taskStatus === "completed" ? { completedAt: now } : {}),
          ...(taskStatus === "cancelled" ? { cancelledAt: now } : {}),
        }
      : entry,
  );
  const status =
    taskStatus === "in_progress"
      ? "editing_in_progress"
      : group
        ? "pending_review"
        : "resolved";
  const reviewGroup = group || {
    key: review.groupKey,
    code: review.code,
    variant: review.variant,
    items:
      (review.history || []).length
        ? review.history[review.history.length - 1].items || []
        : [],
  };
  const updated = await _saveDuplicateReview(
    reviewGroup,
    status,
    taskStatus === "in_progress" ? "edit_task_started" : "edit_task_" + taskStatus,
    taskStatus === "in_progress"
      ? "Editing started for " + task.itemName + "."
      : "Editing task " + taskStatus + " for " + task.itemName + ".",
    () => tasks,
  );
  return { review: updated, task };
}

async function openDuplicateReviewTask(reviewId, taskId) {
  try {
    const { task } = await _updateDuplicateReviewTask(reviewId, taskId, "in_progress");
    const items = await dbAll("items");
    let item = task.itemFbId
      ? items.find((entry) => String(entry.fbId || "") === String(task.itemFbId))
      : null;
    if (!item && task.clientId === _syncClient())
      item = items.find((entry) => String(entry.id) === String(task.itemId));
    if (!item && task.itemCode) {
      const matches = items.filter(
        (entry) =>
          String(entry.code || "").trim().toLowerCase() ===
            String(task.itemCode).trim().toLowerCase() &&
          String(entry.name || "") === String(task.itemName || ""),
      );
      if (matches.length === 1) item = matches[0];
    }
    if (!item) {
      toast("This product is not available on this device yet.", "err");
      await refreshDuplicateTaskNotifications();
      return;
    }
    _activeDuplicateEditTask = { reviewId, taskId, itemId: item.id };
    closeDuplicateTaskCenter();
    await openSheet(Number(item.id));
    window.setTimeout(() => {
      const fieldIds = {
        name: "f-name",
        code: "f-code",
        category: "f-type",
        buyPrice: "f-buy",
        sellPrice: "f-sell",
        variant: "f-size",
      };
      (task.fields || []).forEach((field) => {
        const input = document.getElementById(fieldIds[field]);
        if (input) input.classList.add("duplicate-task-field-highlight");
      });
    }, 100);
    await refreshDuplicateTaskNotifications();
  } catch (error) {
    console.error("[inventory] could not open duplicate editing task:", error);
    toast("Could not open editing task: " + (error.message || String(error)), "err");
  }
}

async function completeDuplicateReviewTask(reviewId, taskId, status) {
  try {
    await _updateDuplicateReviewTask(
      reviewId,
      taskId,
      status === "cancelled" ? "cancelled" : "completed",
    );
    if (
      _activeDuplicateEditTask?.reviewId === reviewId &&
      _activeDuplicateEditTask?.taskId === taskId
    )
      _activeDuplicateEditTask = null;
    await refreshDuplicateTaskNotifications();
    await renderDuplicateReviewPage();
  } catch (error) {
    console.error("[inventory] could not update duplicate editing task:", error);
    toast("Could not update editing task: " + (error.message || String(error)), "err");
  }
}

async function _completeActiveDuplicateEditTask(itemId) {
  if (
    !_activeDuplicateEditTask ||
    String(_activeDuplicateEditTask.itemId) !== String(itemId)
  )
    return;
  const active = _activeDuplicateEditTask;
  _activeDuplicateEditTask = null;
  document
    .querySelectorAll(".duplicate-task-field-highlight")
    .forEach((field) => field.classList.remove("duplicate-task-field-highlight"));
  await completeDuplicateReviewTask(active.reviewId, active.taskId, "completed");
}

async function assignDuplicateReviewTask(reviewId, taskId, assignedTo) {
  try {
    const review = await dbGet("duplicate_reviews", reviewId);
    if (!review) throw new Error("Review record not found.");
    const group = await _loadDuplicateGroup(review.groupKey) || {
      key: review.groupKey,
      code: review.code,
      variant: review.variant,
      items:
        (review.history || []).length
          ? review.history[review.history.length - 1].items || []
          : [],
    };
    const tasks = (review.tasks || []).map((task) =>
      task.id === taskId ? { ...task, assignedTo: String(assignedTo || "") } : task,
    );
    await _saveDuplicateReview(
      group,
      review.status,
      "edit_task_assigned",
      assignedTo ? "Task assigned to " + assignedTo + "." : "Task unassigned.",
      () => tasks,
    );
    await refreshDuplicateTaskNotifications();
  } catch (error) {
    console.error("[inventory] could not assign duplicate review task:", error);
    toast("Could not assign task: " + (error.message || String(error)), "err");
  }
}

async function undoDuplicateReviewDecision(reviewId, eventId) {
  try {
    const [review, event] = await Promise.all([
      dbGet("duplicate_reviews", reviewId),
      dbGet("duplicate_review_events", eventId),
    ]);
    if (!review || !event || !event.reversible) {
      toast("This decision cannot be undone.", "err");
      return;
    }
    if (event.reviewId !== review.id) {
      toast("This decision does not belong to the selected review.", "err");
      return;
    }
    const undoRejectedPairs = ["remain_separate", "ignore"].includes(event.action)
      ? _duplicateRejectedPairsAfterUndo(review, event)
      : undefined;
    if (undoRejectedPairs === null) {
      toast("This older decision cannot be fully undone. Review it manually.", "err");
      return;
    }
    const group = await _loadDuplicateGroup(review.groupKey);
    if (!group) {
      toast("The original duplicate group no longer exists.", "err");
      return;
    }
    await _saveDuplicateReview(
      group,
      "pending_review",
      "undo_" + event.action,
      "Reopened after undoing the " + event.action + " decision.",
      null,
      undoRejectedPairs === undefined
        ? null
        : () => ({ rejectedPairs: undoRejectedPairs }),
    );
    await renderDuplicateReviewPage();
    toast("Duplicate review reopened.", "ok");
  } catch (error) {
    console.error("[inventory] could not undo duplicate decision:", error);
    toast("Could not undo decision: " + (error.message || String(error)), "err");
  }
}

async function exportDuplicateReviewReport() {
  try {
    const events = db.objectStoreNames.contains("duplicate_review_events")
      ? await dbAll("duplicate_review_events")
      : [];
    const reviews = events.length
      ? events
      : (await dbAll("duplicate_reviews")).flatMap((review) =>
          (review.history || []).map((entry) => ({
            ...entry,
            code: review.code || "",
          })),
        );
    const rows = [["Code", "Action", "Status", "Details", "Reviewer", "Date", "Products"]];
    for (const entry of reviews) {
      rows.push([
        entry.code || "",
        entry.action || "",
        entry.status || "",
        entry.details || "",
        entry.actor || "",
        entry.createdAt || "",
        (entry.items || []).map((item) => item.name || item.code).join("; "),
      ]);
    }
    const csv = rows
      .map((row) =>
        row.map((value) => '"' + String(value).replace(/"/g, '""') + '"').join(","),
      )
      .join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "duplicate-review-history.csv";
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error("[inventory] could not export duplicate review history:", error);
    toast("Could not export review history: " + (error.message || String(error)), "err");
  }
}

function toggleDuplicateComparison(groupIndex) {
  const index = Number(groupIndex);
  const panel = document.getElementById("duplicate-comparison-" + index);
  const button = document.querySelector(
    `[aria-controls="duplicate-comparison-${index}"]`,
  );
  if (!panel || !button) {
    toast("Comparison details are unavailable. Refresh the review page.", "err");
    return;
  }
  panel.hidden = !panel.hidden;
  button.setAttribute("aria-expanded", String(!panel.hidden));
  const label = button.querySelector("[data-duplicate-comparison-label]");
  if (label) label.textContent = panel.hidden ? "Compare details" : "Hide details";
}

async function editDuplicateInventoryItem(itemId) {
  try {
    await openSheet(Number(itemId));
  } catch (error) {
    console.error("[inventory] could not open duplicate item:", error);
    toast("Could not open item: " + (error.message || String(error)), "err");
  }
}

async function archiveDuplicateInventoryItem(itemId) {
  try {
    const item = await dbGet("items", Number(itemId));
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    if (
      !item.isRecord &&
      (await readableStockQty(item)) > 0 &&
      !confirm(
        "This item still has stock. Archive it anyway? It will be hidden from the stock list and sales search, but its records will be kept.",
      )
    )
      return;
    item.archived = true;
    item.archivedAt = new Date().toISOString();
    item.updatedAt = item.archivedAt;
    item.updatedBy = currentUser ? currentUser.username : "system";
    await dbPut("items", item);
    await fbSyncItem(item);
    await renderDuplicateReviewPage();
    await renderList();
    toast("Item archived. You can restore it from Duplicate review.", "ok");
  } catch (error) {
    console.error("[inventory] could not archive item:", error);
    toast("Could not archive item: " + (error.message || String(error)), "err");
  }
}

async function restoreArchivedInventoryItem(itemId) {
  try {
    const item = await dbGet("items", Number(itemId));
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    delete item.archived;
    delete item.archivedAt;
    item.updatedAt = new Date().toISOString();
    item.updatedBy = currentUser ? currentUser.username : "system";
    await dbPut("items", item);
    await fbSyncItem(item);
    await renderDuplicateReviewPage();
    await renderList();
    toast("Item restored to active inventory", "ok");
  } catch (error) {
    console.error("[inventory] could not restore item:", error);
    toast("Could not restore item: " + (error.message || String(error)), "err");
  }
}

async function deleteDuplicateInventoryItem(itemId) {
  try {
    const item = await dbGet("items", Number(itemId));
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    const allSales = db.objectStoreNames.contains("sales")
      ? await dbAll("sales")
      : [];
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const hasRecentSales = allSales.some((sale) => {
      const date = Date.parse(sale.date || sale.createdAt || "");
      const matches =
        String(sale.itemId || "") === String(item.id) ||
        (!!item.fbId && String(sale.itemFbId || "") === String(item.fbId));
      return (
        matches &&
        Number.isFinite(date) &&
        date >= cutoff &&
        !sale.cancelled &&
        sale.status !== "cancelled"
      );
    });
    const warning = hasRecentSales
      ? " This item was sold in the last 30 days; sales history will remain unchanged."
      : " Sales history will remain unchanged.";
    if (!confirm('Mark "' + (item.name || item.code) + '" as deleted?' + warning))
      return;
    const deleteResult = await window.DuplicateManager.deleteItems({
      itemIds: [item.id],
      confirmRecentSales: hasRecentSales,
    });
    if (deleteResult?.syncPending)
      toast("Item deleted locally; cloud sync is pending.", "");
    await renderDuplicateReviewPage();
    await renderList();
    toast("Item deleted from inventory", "ok");
  } catch (error) {
    toast(error.message || "Could not delete item", "err");
  }
}

async function _duplicateDeleteBlockers(item) {
  const itemId = String(item.id);
  const itemFbId = String(item.fbId || "");
  const itemCode = String(item.code || "").trim().toLowerCase();
  const stores = [
    "sales",
    "stock_moves",
    "shoe_sizes",
    "wishlist",
    "purchase_budgets",
    "finances",
    "customer_txns",
  ];
  const blockers = [];
  for (const store of stores) {
    if (!db.objectStoreNames.contains(store)) continue;
    const records = await dbAll(store);
    if (
      records.some((record) => {
        if (store === "sales" && itemCode)
          return (
            String(record.itemId ?? "") === itemId ||
            (!!itemFbId && String(record.itemFbId || "") === itemFbId) ||
            (!record.itemId &&
              String(record.itemCode || "").trim().toLowerCase() === itemCode)
          );
        if (store === "stock_moves" || store === "shoe_sizes")
          return String(record.itemId ?? "") === itemId;
        if (store === "wishlist")
          return (
            String(record.stockedItemId ?? "") === itemId ||
            (!!itemFbId && String(record.stockedItemFbId || "") === itemFbId)
          );
        if (store === "purchase_budgets")
          return (Array.isArray(record.purchaseHistory) ? record.purchaseHistory : []).some(
            (entry) =>
              String(entry.itemId ?? "") === itemId ||
              (!!itemFbId && String(entry.itemFbId || "") === itemFbId) ||
              (!!itemCode &&
                String(entry.itemCode || "").trim().toLowerCase() === itemCode),
          );
        if (store === "finances")
          return (
            record.type === "stock_purchase" &&
            !!itemCode &&
            String(record.itemCode || "").trim().toLowerCase() === itemCode
          );
        return (
          String(record.itemId ?? "") === itemId ||
          (!!itemFbId && String(record.itemFbId || "") === itemFbId) ||
          (Array.isArray(record.items) &&
            record.items.some(
              (entry) =>
                String(entry.itemId ?? "") === itemId ||
                (!!itemFbId && String(entry.itemFbId || "") === itemFbId),
            ))
        );
      })
    )
      blockers.push(store);
  }
  return blockers;
}

async function mergeDuplicateInventoryGroup(groupIndex) {
  await openDuplicateDecision(groupIndex, "accept");
}

// ===== RENDER LIST =====
const _inventoryItemLongPressLists = new WeakSet();

function closeInventoryItemMenu() {
  const menu = document.getElementById("inventory-item-menu");
  if (menu) menu.remove();
}

async function setInventoryItemTracking(itemId, trackStock, sizeId = null) {
  const item = await dbGet("items", itemId);
  if (!item) throw new Error("Inventory item not found.");

  if (item.isShoe) {
    const sizes = await getShoeSizes(item.code);
    const targetSizes =
      sizeId == null
        ? sizes
        : sizes.filter((size) => String(size.id) === String(sizeId));
    if (sizeId != null && !targetSizes.length)
      throw new Error("The footwear size is no longer available.");

    for (const size of targetSizes) {
      size.isRecord = !trackStock;
      size.updatedAt = new Date().toISOString();
      await dbPut("shoe_sizes", size);
    }

    if (sizeId == null) item.isRecord = !trackStock;
    const refreshedSizes = await getShoeSizes(item.code);
    item.qty = refreshedSizes.reduce(
      (total, size) =>
        total +
        (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
      0,
    );
    item.qtyCache = Number(item.qty || 0);
  } else {
    if (sizeId != null) throw new Error("Invalid stock tracking entry.");
    item.isRecord = !trackStock;
    item.updatedBy = currentUser ? currentUser.username : "system";
  }

  item.updatedAt = new Date().toISOString();
  await dbPut("items", item);
  scheduleSync(50);
  await renderList();
  await renderDashboard();
  await renderSummary();
  updateHeader();
  toast(
    trackStock ? "Stock tracking enabled" : "Item set to Record Only",
    "ok",
  );
}

async function openInventoryItemMenu(itemId, sizeId = null) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  let sizes = [];
  let targetSize = null;
  if (item.isShoe) {
    sizes = await getShoeSizes(item.code);
    if (sizeId != null) {
      targetSize = sizes.find(
        (size) => String(size.id) === String(sizeId),
      );
      if (!targetSize) {
        toast("Footwear size not found", "err");
        return;
      }
    }
  }

  const isTracked = item.isShoe
    ? targetSize
      ? !isStockRecordOnly(item, targetSize)
      : sizes.length
        ? sizes.some((size) => !isStockRecordOnly(item, size))
        : !Boolean(item.isRecord)
    : !Boolean(item.isRecord);
  closeInventoryItemMenu();

  const menu = document.createElement("div");
  menu.id = "inventory-item-menu";
  menu.className = "inventory-item-menu-overlay";
  menu.setAttribute("role", "dialog");
  menu.setAttribute("aria-modal", "true");
  menu.setAttribute("aria-label", "Item actions");
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeInventoryItemMenu();
  });
  menu.innerHTML =
    '<div class="inventory-item-menu-panel">' +
    '<div class="inventory-item-menu-handle" aria-hidden="true"></div>' +
    '<div class="inventory-item-menu-heading">' +
    '<strong>' +
    escapeHtml(item.name || item.code || "Inventory item") +
    "</strong>" +
    '<span>' +
    escapeHtml(
      item.code +
        (targetSize ? " · Size " + targetSize.size : ""),
    ) +
    "</span>" +
    "</div>" +
    '<button type="button" class="inventory-item-menu-action" data-menu-action="tracking">' +
    '<i class="fa-solid fa-' +
    (isTracked ? "eye-slash" : "eye") +
    '" aria-hidden="true"></i><span>' +
    (isTracked ? "Untrack" : "Track") +
    "</span></button>" +
    '<button type="button" class="inventory-item-menu-action is-danger" data-menu-action="delete">' +
    '<i class="fa-solid fa-trash" aria-hidden="true"></i><span>Delete</span></button>' +
    '<button type="button" class="inventory-item-menu-cancel">Cancel</button>' +
    "</div>";

  menu.addEventListener("click", (event) => {
    if (event.target === menu) closeInventoryItemMenu();
  });
  menu
    .querySelector(".inventory-item-menu-panel")
    .addEventListener("click", (event) => {
      event.stopPropagation();
    });
  menu.querySelector(".inventory-item-menu-cancel").addEventListener(
    "click",
    closeInventoryItemMenu,
  );
  menu.querySelector('[data-menu-action="tracking"]').addEventListener(
    "click",
    async () => {
      closeInventoryItemMenu();
      try {
        await setInventoryItemTracking(item.id, !isTracked, targetSize?.id);
      } catch (error) {
        console.error("[setInventoryItemTracking]", error);
        toast("Could not update stock tracking: " + error.message, "err");
      }
    },
  );
  menu.querySelector('[data-menu-action="delete"]').addEventListener(
    "click",
    () => {
      closeInventoryItemMenu();
      currentDetailId = item.id;
      _selectedShoeSize = targetSize ? Number(targetSize.size) : null;
      deleteItem();
    },
  );
  document.body.appendChild(menu);
  menu.querySelector(".inventory-item-menu-cancel").focus();
}

function bindInventoryItemLongPress(list) {
  if (_inventoryItemLongPressLists.has(list)) return;
  _inventoryItemLongPressLists.add(list);

  let pressTimer = null;
  let pressData = null;
  let pressStartedAt = 0;
  let suppressClick = false;
  const clearPress = () => {
    if (pressTimer) clearTimeout(pressTimer);
    pressTimer = null;
    pressData = null;
  };

  list.addEventListener("pointerdown", (event) => {
    suppressClick = false;
    if (event.button !== 0 || event.target.closest("button, a, input")) return;
    const row = event.target.closest("[data-inventory-item-id]");
    if (!row || !list.contains(row)) return;
    clearPress();
    pressStartedAt = Date.now();
    pressData = {
      itemId: row.dataset.inventoryItemId,
      sizeId: row.dataset.inventorySizeId || null,
      x: event.clientX,
      y: event.clientY,
    };
    pressTimer = setTimeout(() => {
      if (!pressData) return;
      suppressClick = true;
      openInventoryItemMenu(
        Number(pressData.itemId),
        pressData.sizeId == null ? null : Number(pressData.sizeId),
      ).catch((error) => {
        console.error("[openInventoryItemMenu]", error);
        toast("Could not open item actions: " + error.message, "err");
      });
      clearPress();
    }, 550);
  });

  list.addEventListener("pointermove", (event) => {
    if (
      pressData &&
      (Math.abs(event.clientX - pressData.x) > 10 ||
        Math.abs(event.clientY - pressData.y) > 10)
    )
      clearPress();
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((eventName) =>
    list.addEventListener(eventName, clearPress),
  );
  list.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      suppressClick = false;
      if (Date.now() - pressStartedAt < 2000) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  list.addEventListener("contextmenu", (event) => {
    const row = event.target.closest("[data-inventory-item-id]");
    if (!row || !list.contains(row)) return;
    event.preventDefault();
    openInventoryItemMenu(
      Number(row.dataset.inventoryItemId),
      row.dataset.inventorySizeId
        ? Number(row.dataset.inventorySizeId)
        : null,
    ).catch((error) => {
      console.error("[openInventoryItemMenu]", error);
      toast("Could not open item actions: " + error.message, "err");
    });
  });
}

function getVisibleInventoryItems(filtered, limit) {
  const visible = [];
  const includedTypeGroups = new Set();
  for (const item of filtered) {
    if (item.isShoe) {
      visible.push(item);
    } else {
      const type = getTypeObj(item.type);
      if (type?.parentId) {
        const groupId = String(type.parentId);
        if (includedTypeGroups.has(groupId)) continue;
        includedTypeGroups.add(groupId);
        visible.push(
          ...filtered.filter((candidate) => {
            if (candidate.isShoe) return false;
            const candidateType = getTypeObj(candidate.type);
            return String(candidateType?.parentId || "") === groupId;
          }),
        );
      } else {
        visible.push(item);
      }
    }
    if (visible.length >= limit) break;
  }
  return visible;
}

async function renderList() {
  const renderGeneration = ++_stockListRenderGeneration;
  const allItemRecords = await dbAll("items");
  if (renderGeneration !== _stockListRenderGeneration) return;
  const shoeSizesForDuplicates = db.objectStoreNames.contains("shoe_sizes")
    ? await dbAll("shoe_sizes")
    : [];
  if (renderGeneration !== _stockListRenderGeneration) return;
  const pendingJournals = db.objectStoreNames.contains("dup_journal")
    ? await dbAll("dup_journal")
    : [];
  if (renderGeneration !== _stockListRenderGeneration) return;
  _pendingInventoryOperationCount = pendingJournals.filter((journal) =>
    ["local_applied", "sync_pending", "recovery_required"].includes(
      journal.status,
    ),
  ).length;
  const duplicateGroups = findInventoryDuplicateGroups(
    allItemRecords,
    shoeSizesForDuplicates,
  );
  updateInventoryDuplicateIndicators(
    duplicateGroups,
    allItemRecords.filter((item) => item.archived).length,
    _pendingInventoryOperationCount,
  );
  allItems = allItemRecords.filter(
    (item) => !item.archived && !["merged", "deleted"].includes(item.status),
  );
  const search = (
    document.querySelector("[data-stocklist-search]")?.value || ""
  ).toLowerCase();
  renderTypeChips();

  // Filter — if there's a query, rank by match score; otherwise sort by recency
  const filtered = allItems
    .filter((item) => {
      const matchSearch = !search || _gscScore(item, search) > 0;
      const matchType = itemMatchesTypeFilter(item, activeTypeFilter);
      const matchTracking = itemMatchesTrackingFilter(
        item,
        activeTrackingFilter,
        shoeSizesForDuplicates,
      );
      return matchSearch && matchType && matchTracking;
    })
    .sort((a, b) => {
      const isTracked = (item) => {
        if (!item.isShoe) return !Boolean(item.isRecord);
        const sizes = shoeSizesForDuplicates.filter(
          (size) => String(size.itemCode || "") === String(item.code || ""),
        );
        return sizes.length
          ? sizes.some((size) => !isStockRecordOnly(item, size))
          : !Boolean(item.isRecord);
      };
      const trackingDifference =
        Number(isTracked(b)) - Number(isTracked(a));
      if (trackingDifference !== 0) return trackingDifference;
      if (search) return _gscScore(b, search) - _gscScore(a, search);
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  const filterKey = [search, activeTypeFilter, activeTrackingFilter].join("|");
  if (_inventoryListFilterKey !== filterKey) {
    _inventoryListFilterKey = filterKey;
    _inventoryVisibleItemCount = INVENTORY_LIST_PAGE_SIZE;
  }
  const visibleFiltered = getVisibleInventoryItems(
    filtered,
    _inventoryVisibleItemCount,
  );

  updateHeader();
  const stockListCount = UI.el("stock-list-count");
  if (stockListCount)
    stockListCount.textContent = `Showing ${visibleFiltered.length} of ${filtered.length} matching items`;

  const lists = document.querySelectorAll("[data-stocklist-items]");
  if (!lists.length) return;
  lists.forEach(bindInventoryItemLongPress);

  if (!filtered.length) {
    const hasNoItems =
      allItems.length === 0 &&
      !search &&
      activeTypeFilter === "all" &&
      activeTrackingFilter === "all";
    const emptyMarkup = hasNoItems
      ? `<div class="inventory-empty-state inventory-empty-first">
          <div class="inventory-empty-art" aria-hidden="true">
            <i class="fa-solid fa-box-open"></i>
            <span><i class="fa-solid fa-plus"></i></span>
          </div>
          <h2>Your stock list is ready!</h2>
          <p>Search for a product or choose a category,<br class="desktop-break"> or add a new item to get started.</p>
          <div class="inventory-empty-actions">
            <button type="button" class="import-photo-btn inventory-photo-import-btn" onclick="openPhotoImport()">
              <i class="fa-solid fa-camera"></i> Scan to Add
            </button>
            <button type="button" class="inventory-add-item-btn" onclick="showInventoryTab('add')">
              <i class="fa-solid fa-plus"></i> Add Item
            </button>
          </div>
        </div>`
      : `<div class="inventory-empty-state inventory-empty-no-match">
          <div class="inventory-empty-art" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h2>No matching products</h2>
          <p>Try another search or choose a different category.</p>
        </div>`;
    lists.forEach((list) => {
      list.style.border = "none";
      list.innerHTML = emptyMarkup;
    });
    renderStockMonitorSummary();
    return;
  }

  // Sales index for profit display
  const allSales = await dbAll("sales");
  if (renderGeneration !== _stockListRenderGeneration) return;
  const salesByItem = {};
  const salesBySize = {}; // for shoe sizes: key = "CODE_size"
  allSales.forEach((s) => {
    if (s.cancelled || s.status === "cancelled") return;
    if (!salesByItem[s.itemId]) salesByItem[s.itemId] = { qty: 0 };
    salesByItem[s.itemId].qty += s.qty || 1;
    if (s.itemCode && (s.itemSize || s.size)) {
      const k = s.itemCode + "_" + (s.itemSize || s.size);
      if (!salesBySize[k]) salesBySize[k] = 0;
      salesBySize[k] += s.qty || 1;
    }
  });

  // Load all shoe sizes once
  const allSizes = await dbAll("shoe_sizes");
  if (renderGeneration !== _stockListRenderGeneration) return;
  const visibleItemIds = new Set(visibleFiltered.map((item) => String(item.id)));
  const visibleItemCodes = new Set(
    visibleFiltered.map((item) => String(item.code || "")),
  );
  const visibleSizes = allSizes.filter(
    (size) =>
      visibleItemIds.has(String(size.itemId)) ||
      (size.itemId == null && visibleItemCodes.has(String(size.itemCode || ""))),
  );
  const visibleStockItemIds = [
    ...new Set(visibleFiltered.map((item) => item.id)),
  ];
  const stockMoveGroups = db.objectStoreNames.contains("stock_moves")
    ? await Promise.all(visibleStockItemIds.map(_stockMovesForItem))
    : [];
  if (renderGeneration !== _stockListRenderGeneration) return;
  const stockQuantities = buildStockQuantitySnapshot(
    visibleFiltered,
    visibleSizes,
    stockMoveGroups.flat(),
  );
  const ledgerSizeQty = new Map(
    visibleSizes.map((size) => [
      size.id,
      stockQuantities.get(stockSizeQtyKey(size.id)) || 0,
    ]),
  );
  const ledgerItemQty = new Map(
    visibleFiltered.map((item) => [
      item.id,
      stockQuantities.get(stockQtyKey(item.id)) || 0,
    ]),
  );
  if (renderGeneration !== _stockListRenderGeneration) return;

  const cards = [];

  // Pre-build sub-category type groups (non-shoe items whose type has a parentId)
  const _typeGroupMap = {};
  const _seenTypeGroups = new Set();
  const _groupedItemIds = new Set();
  for (const _gi of visibleFiltered) {
    if (_gi.isShoe) continue;
    const _gtObj = getTypeObj(_gi.type);
    if (_gtObj && _gtObj.parentId) {
      const _gpt = types.find((t) => t.id === _gtObj.parentId);
      if (_gpt) {
        if (!_typeGroupMap[_gpt.id])
          _typeGroupMap[_gpt.id] = { parentType: _gpt, items: [] };
        _typeGroupMap[_gpt.id].items.push(_gi);
        _groupedItemIds.add(_gi.id);
      }
    }
  }

  for (const item of visibleFiltered) {
    const t = getTypeObj(item.type);

    if (item.isShoe) {
      // ── SHOE ITEM - one card per SIZE ─────────────────────────────
      const sizes = allSizes
        .filter((s) => s.itemCode === item.code)
        .sort((a, b) => a.size - b.size);

      if (!sizes.length) {
        // Shoe parent with no sizes yet - show placeholder
        cards.push(`
          <div class="item-card item-card-shoe-header" data-inventory-item-id="${Number(item.id)}" onclick="openSheet(${item.id})">
            <div class="item-top">
              <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
              <div class="item-body">
                <div class="item-code">${escapeHtml(item.code)}</div>
                <div class="item-name">${escapeHtml(item.name || "")}</div>
                <div class="item-tags">
                  <span class="tag tag-cyan">${escapeHtml(item.type)}</span>
                  <span class="tag tag-gray">No sizes added</span>
                </div>
              </div>
            </div>
          </div>`);
        continue;
      }

      // ── Aggregates for the group header ──────────────────────
      const groupTotalPcs = sizes.reduce(
        (s, sz) => s + (ledgerSizeQty.get(sz.id) || 0),
        0,
      );
      const groupSoldPcs = sizes.reduce(
        (s, sz) => s + (salesBySize[item.code + "_" + sz.size] || 0),
        0,
      );
      const groupBuyCost = sizes.reduce(
        (s, sz) =>
          s +
          (isStockRecordOnly(item, sz)
            ? 0
            : (sz.buyPrice || item.buyPrice || item.buy || 0) *
              (ledgerSizeQty.get(sz.id) || 0)),
        0,
      );
      let _grpRevenue = 0;
      allSales
        .filter((s) => s.itemCode === item.code)
        .forEach((s) => {
          _grpRevenue += s.revenue || 0;
        });
      const trackedSizes = sizes.filter(
        (sz) => !isStockRecordOnly(item, sz),
      );
      const allRecordOnly = trackedSizes.length === 0;
      const allOut =
        !allRecordOnly &&
        trackedSizes.every((sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0);
      const hasOut = trackedSizes.some(
        (sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0,
      );
      const isExpanded =
        search.length > 0 ||
        (_expandedShoeGroups && _expandedShoeGroups.has(item.code));

      cards.push(`
        <div class="shoe-group-header" data-inventory-item-id="${Number(item.id)}" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${t.color || "#1e3a5f"};">${t.emoji}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(item.code)}</span>
              ${allRecordOnly ? '<span style="font-size:9px;background:var(--surface2);color:var(--muted);padding:1px 6px;border-radius:10px;font-weight:700;">UNTRACKED</span>' : allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <span class="shoe-group-name">${escapeHtml(item.name || "")}</span>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${groupTotalPcs} pcs</span><span>Sold ${groupSoldPcs}</span>
              <span>${fmt(groupBuyCost)}</span><span style="color:var(--accent2);">${fmt(_grpRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            ${trackedSizes.length ? `<button type="button" class="shoe-group-restock-btn" title="Restock - add missing or out-of-stock sizes"
                    onclick="event.stopPropagation();openShoeCollectionRestock('${escapeHtml(item.code)}')">
              <i class="fa-solid fa-plus"></i>
            </button>` : ""}
            <span class="tag tag-cyan" style="font-size:10px;">${escapeHtml(item.type)}</span>
            <span style="font-size:16px;color:var(--muted);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        sizes.forEach((sz) => {
          const price = sz.sellPrice || item.sellPrice || 0;
          const buy = sz.buyPrice || item.buyPrice || 0;
          const availableQty = ledgerSizeQty.get(sz.id) || 0;
          const recordOnly = isStockRecordOnly(item, sz);
          const isOut = !recordOnly && availableQty <= 0;
          const isLow =
            !recordOnly && !isOut && availableQty <= LOW_STOCK_LEVEL;
          const stockColor = recordOnly
            ? "tag-gray"
            : isOut
            ? "tag-red"
            : isLow
              ? "tag-amber"
              : "tag-green";
          const stockLabel = recordOnly
            ? "Untracked"
            : isOut
              ? "Out"
              : availableQty + " pcs";
          const soldQty = salesBySize[item.code + "_" + sz.size] || 0;
          cards.push(`
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" data-inventory-item-id="${Number(item.id)}" data-inventory-size-id="${Number(sz.id)}" onclick="openShoeSizeCard('${escapeHtml(item.code)}',${sz.size})">
              ${isOut ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="shoe-size-badge ${isOut ? "out" : isLow ? "low" : ""}">${sz.size}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(item.name || item.code)}</div>
                  <div class="item-tags">
                    <span class="tag ${stockColor}">${stockLabel}</span>
                    <span class="tag tag-gray">${soldQty} sold</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent2);">${fmt(price)}</div>
                  <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(buy)}</div>
                </div>
              </div>
            </div>`);
        });
        cards.push('<div style="height:6px;"></div>');
      }
    } else if (item.hasVariants) {
      // ── GENERAL VARIANT ITEM - expandable like footwear ───────────
      const variants = allSizes
        .filter((s) => s.itemCode === item.code)
        .sort((a, b) =>
          String(a.sizeGroup || "").localeCompare(String(b.sizeGroup || "")),
        );

      if (!variants.length) {
        cards.push(`
          <div class="item-card" data-inventory-item-id="${Number(item.id)}" onclick="openSheet(${item.id})">
            <div class="item-top">
              <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
              <div class="item-body">
                <div class="item-code">${escapeHtml(item.code)}</div>
                <div class="item-name">${escapeHtml(item.name || "")}</div>
                <div class="item-tags">
                  <span class="tag tag-cyan">${escapeHtml(item.type)}</span>
                  <span class="tag tag-gray">No variants</span>
                </div>
              </div>
            </div>
          </div>`);
        continue;
      }

      const groupTotalPcs = variants.reduce(
        (s, v) => s + (ledgerSizeQty.get(v.id) || 0),
        0,
      );
      const groupSoldPcs = variants.reduce(
        (s, v) => s + (salesBySize[item.code + "_" + v.sizeGroup] || 0),
        0,
      );
      const groupRevenue = allSales
        .filter((s) => s.itemCode === item.code)
        .reduce((s, x) => s + (x.revenue || 0), 0);
      const allOut = variants.every((v) => (ledgerSizeQty.get(v.id) || 0) <= 0);
      const hasOut = variants.some((v) => (ledgerSizeQty.get(v.id) || 0) <= 0);
      const isExpanded =
        search.length > 0 ||
        (_expandedShoeGroups && _expandedShoeGroups.has(item.code));

      cards.push(`
        <div class="shoe-group-header" data-inventory-item-id="${Number(item.id)}" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${t.color || "#334155"};">${t.emoji}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(item.code)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <span class="shoe-group-name">${escapeHtml(item.name || "")}</span>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${variants.length} ${escapeHtml(item.variantType || "variant")}${variants.length !== 1 ? "s" : ""}</span>
              <span>${groupTotalPcs} pcs</span>
              <span>Sold ${groupSoldPcs}</span>
              <span style="color:var(--accent2);">${fmt(groupRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <span class="tag tag-cyan" style="font-size:10px;">${escapeHtml(item.variantType || "Variants")}</span>
            <span style="font-size:16px;color:var(--muted);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        variants.forEach((v) => {
          const availableQty = ledgerSizeQty.get(v.id) || 0;
          const isOut = availableQty <= 0;
          const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
          const sc = isOut ? "tag-red" : isLow ? "tag-amber" : "tag-green";
          const sl = isOut ? "Out" : availableQty + " pcs";
          const sq = salesBySize[item.code + "_" + v.sizeGroup] || 0;
          const sp = v.sellPrice || item.sellPrice || 0;
          const bp = v.buyPrice || item.buyPrice || 0;
          cards.push(`
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" data-inventory-item-id="${Number(item.id)}" onclick="openSheet(${item.id})">
              ${isOut ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="variant-badge ${isOut ? "out" : isLow ? "low" : ""}">${escapeHtml(v.sizeGroup || "?")}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(item.name || item.code)}</div>
                  <div class="item-tags">
                    <span class="tag tag-gray">${sq} sold</span>
                    <span class="tag ${sc}">${sl}</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent2);">${fmt(sp)}</div>
                  <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(bp)}</div>
                </div>
              </div>
            </div>`);
        });
        cards.push('<div style="height:6px;"></div>');
      }
    } else if (_groupedItemIds.has(item.id)) {
      // ── SUB-CATEGORY GROUP - expandable like footwear ─────────────
      const ptId = getTypeObj(item.type).parentId;
      if (_seenTypeGroups.has(ptId)) continue;
      _seenTypeGroups.add(ptId);

      const { parentType, items: groupItems } = _typeGroupMap[ptId];
      const isExpanded = search.length > 0 || _expandedTypeGroups.has(ptId);
      const groupTotalQty = groupItems.reduce(
        (s, i) => s + (ledgerItemQty.get(i.id) || 0),
        0,
      );
      const groupRevenue = allSales
        .filter((s) => groupItems.some((i) => i.id === s.itemId))
        .reduce((s, x) => s + (x.revenue || 0), 0);
      const allOut = groupItems.every(
        (i) => (ledgerItemQty.get(i.id) || 0) <= 0,
      );
      const hasOut = groupItems.some(
        (i) => (ledgerItemQty.get(i.id) || 0) <= 0,
      );

      cards.push(`
        <div class="type-group-header" onclick="toggleTypeGroup(${ptId})" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${parentType.color || "#334155"};">${parentType.emoji || "📦"}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(parentType.name)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <div style="font-size:10px;color:rgba(255,255,255,.6);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${groupItems.length} item${groupItems.length !== 1 ? "s" : ""}</span>
              <span>${groupTotalQty} pcs</span>
              <span style="color:var(--accent2);">${fmt(groupRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <span style="font-size:16px;color:rgba(255,255,255,.6);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        for (const ci of groupItems) {
          const ct = getTypeObj(ci.type);
          const ciQty = ledgerItemQty.get(ci.id) || 0;
          const sc =
            ciQty === 0
              ? "tag-red"
              : ciQty <= LOW_STOCK_LEVEL
                ? "tag-amber"
                : "tag-green";
          const sl = ciQty === 0 ? "Out" : ciQty + " pcs";
          const sq = (salesByItem[ci.id] || {}).qty || 0;
          const sp = ci.sellPrice || ci.sell || 0;
          const bp = ci.buyPrice || ci.buy || 0;
          cards.push(`
            <div class="item-card type-group-child-row${ciQty <= 0 ? " shoe-out-card" : ""}" data-inventory-item-id="${Number(ci.id)}" onclick="openSheet(${ci.id})">
              ${ciQty <= 0 ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="item-icon" style="background:${ct.color || "var(--surface2)"};">${ct.emoji || "📦"}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(ci.code)}${ci.variant || ci.size ? " - " + escapeHtml(ci.variant || ci.size) : ""}</div>
                  <div class="item-name">${escapeHtml(ci.name || "")}</div>
                  <div class="item-tags">
                    <span class="tag tag-cyan">${escapeHtml(ci.type)}</span>
                    <span class="tag tag-gray">${sq} sold</span>
                    <span class="tag ${sc}">${sl}</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:13px;font-weight:800;font-family:var(--mono);color:var(--accent2);">${fmt(sp)}</div>
                  <div style="font-size:11px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(bp)}</div>
                </div>
              </div>
            </div>`);
        }
        cards.push('<div style="height:6px;"></div>');
      }
    } else {
      // ── STANDARD ITEM - single card ───────────────────────────────
      const isRec = !!item.isRecord;
      const availableQty = ledgerItemQty.get(item.id) || 0;
      const stockColor = isRec
        ? "tag-amber"
        : availableQty === 0
          ? "tag-red"
          : availableQty <= LOW_STOCK_LEVEL
            ? "tag-amber"
            : "tag-green";
      const stockLabel = isRec
        ? "Record"
        : availableQty === 0
          ? "Out"
          : availableQty + " pcs";
      const soldQty = (salesByItem[item.id] || {}).qty || 0;
      const sellPrice = item.sellPrice || item.sell || 0;
      const buyPrice = item.buyPrice || item.buy || 0;

      const stockDot = isRec
        ? "#f59e0b"
        : availableQty === 0
          ? "var(--red)"
          : availableQty <= LOW_STOCK_LEVEL
            ? "#f59e0b"
            : "var(--green)";
      cards.push(`
        <div class="item-card item-card-compact${isRec ? " item-card-record" : availableQty <= 0 ? " shoe-out-card" : ""}" data-inventory-item-id="${Number(item.id)}" onclick="openSheet(${item.id})">
          <div class="item-top">
            <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
            <div class="item-body">
              <div class="ic-row1">
                <span class="ic-code">${escapeHtml(item.code)}${item.variant || item.size ? " · " + escapeHtml(item.variant || item.size) : ""}</span>
                <span class="ic-name">${escapeHtml(item.name || "")}</span>
              </div>
              <div class="ic-row2">
                <span class="ic-type">${escapeHtml(item.type)}</span>
                ${isRec ? '<span class="ic-badge ic-badge-rec">UNTRACKED</span>' : ""}
                ${item.incomplete ? '<span class="ic-badge ic-badge-incomplete">INCOMPLETE</span>' : ""}
                <span class="ic-dot" style="background:${stockDot};"></span>
                <span class="ic-stock">${stockLabel}</span>
                ${soldQty > 0 ? '<span class="ic-sold">· ' + soldQty + " sold</span>" : ""}
              </div>
            </div>
            <div class="item-right">
              <div class="ic-price">${fmt(sellPrice)}</div>
              ${buyPrice > 0 ? '<div class="ic-buy">Buy ' + fmt(buyPrice) + "</div>" : ""}
            </div>
          </div>
        </div>`);
    }
  }

  if (renderGeneration !== _stockListRenderGeneration) return;
  const remainingCount = Math.max(
    0,
    filtered.length - visibleFiltered.length,
  );
  const moreMarkup = remainingCount
    ? `<div class="inventory-load-more"><button type="button" onclick="showMoreInventoryItems()">Load ${Math.min(INVENTORY_LIST_PAGE_SIZE, remainingCount)} more</button><span>Showing ${visibleFiltered.length} of ${filtered.length}</span></div>`
    : "";
  lists.forEach((list) => {
    list.style.border = "";
    list.innerHTML = cards.join("") + moreMarkup;
  });
  renderStockMonitorSummary();
}

function showMoreInventoryItems() {
  _inventoryVisibleItemCount += INVENTORY_LIST_PAGE_SIZE;
  renderList();
}

async function getStockMonitorRows() {
  const items = (await dbAll("items")).filter(
    (item) => !item.archived && !["merged", "deleted"].includes(item.status),
  );
  await enrichShoeItems(items);
  const sizes = await dbAll("shoe_sizes");
  const wishlist = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const rows = [];

  for (const item of items) {
    if (item.isShoe) {
      for (const sz of sizes.filter(
        (record) => record.itemCode === item.code,
      )) {
        if (isStockRecordOnly(item, sz)) continue;
        const availableQty = await readableStockQty(sz, sz.id);
        if (availableQty > 0) continue;
        rows.push({
          kind: "out",
          itemId: item.id,
          size: sz.size,
          name: item.name || item.code,
          code: item.code,
          type: item.type || "",
          qty: 0,
          buyPrice: sz.buyPrice || item.buyPrice || item.buy || 0,
          label: "Out of stock - size " + sz.size,
        });
      }
    } else if (!item.isRecord && (await readableStockQty(item)) <= 0) {
      rows.push({
        kind: "out",
        itemId: item.id,
        name: item.name || item.code,
        code: item.code,
        type: item.type || "",
        qty: 0,
        buyPrice: item.buyPrice || item.buy || 0,
        label: "Out of stock",
      });
    }
  }

  wishlist
    .filter((w) => (w.status || "prospective") !== "stocked")
    .forEach((w) =>
      rows.push({
        kind: ["unaccounted", "needs-restock"].includes(w.status || "")
          ? "unaccounted"
          : "prospective",
        wishId: w.id,
        name: w.name || w.code || "Prospective item",
        code: w.code || "",
        type: w.type || "",
        qty: w.qty || 0,
        buyPrice: w.estimatedCost || 0,
        note: w.note || "",
        label:
          (w.status || "") === "needs-restock"
            ? "Needs restock"
            : (w.status || "") === "unaccounted"
              ? "Not accounted"
              : "Prospective",
      }),
    );

  return rows.sort((a, b) => {
    const order = { out: 0, unaccounted: 1, prospective: 2 };
    if (a.kind !== b.kind) return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
    return (a.name || "").localeCompare(b.name || "");
  });
}

function filterStockRows(rows, kind) {
  return kind ? rows.filter((r) => r.kind === kind) : rows;
}

async function renderStockMonitorSummary() {
  const rows = await getStockMonitorRows();
  const wishCount = rows.filter((r) => r.kind === "prospective").length;
  const wishSub = document.getElementById("wishlist-sub");
  if (wishSub) wishSub.textContent = wishCount + " prospective items";
}

function renderOffstockTypeOptions() {
  mountOffTypeCascade();
}

async function openStockMonitor() {
  await renderStockMonitor();
  const sheet = document.getElementById("stock-monitor-sheet");
  if (sheet) sheet.classList.add("open");
}

function closeStockMonitor() {
  const sheet = document.getElementById("stock-monitor-sheet");
  if (sheet) sheet.classList.remove("open");
}

async function renderStockMonitor() {
  const renderGeneration = ++_stockMonitorRenderGeneration;
  const targets = [
    {
      list: document.getElementById("stock-monitor-list"),
      counts: document.getElementById("stock-monitor-counts"),
      sheetOnly: true,
    },
    {
      list: document.getElementById("inventory-monitor-list"),
      counts: document.getElementById("inventory-monitor-counts"),
      sheetOnly: false,
    },
  ].filter((t) => t.list);
  if (!targets.length) return;
  const allRows = await getStockMonitorRows();
  if (renderGeneration !== _stockMonitorRenderGeneration) return;
  const rows = allRows.filter(
    (row) => row.kind === "out" || row.kind === "unaccounted",
  );
  const outCount = rows.filter((row) => row.kind === "out").length;
  const unaccountedCount = rows.filter(
    (row) => row.kind === "unaccounted",
  ).length;
  const html = rows.length
    ? rows
        .map((row) => {
          const cls = row.kind === "out" ? "out" : "unaccounted";
          const status =
            row.kind === "out"
              ? '<span class="tag tag-red">Out of stock</span>'
              : '<span class="tag tag-blue">Not accounted</span>';
          const restockAction =
            row.kind === "out"
              ? "restockFromMonitor(" +
                row.itemId +
                (row.size ? "," + row.size : "") +
                ")"
              : "openWishlistDetail(" + row.wishId + ")";
          const deleteBtn =
            row.kind !== "out"
              ? '<button class="stock-monitor-action delete" onclick="event.stopPropagation();deleteWishlistItem(' +
                row.wishId +
                ')" title="Remove"><i class="fa-solid fa-trash"></i></button>'
              : "";
          return (
            '<div class="stock-monitor-row ' +
            cls +
            '" onclick="' +
            restockAction +
            '" role="button" tabindex="0">' +
            '<div class="stock-monitor-body">' +
            '<div class="stock-monitor-name">' +
            escapeHtml(row.name) +
            "</div>" +
            '<div class="stock-monitor-meta">' +
            escapeHtml(row.code || "No code") +
            (row.type ? " - " + escapeHtml(row.type) : "") +
            (row.qty ? " - target " + row.qty : "") +
            (row.buyPrice ? " - " + fmt(row.buyPrice) : "") +
            "</div>" +
            '<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;">' +
            status +
            (row.size
              ? '<span class="tag tag-gray">Size ' +
                escapeHtml(row.size) +
                "</span>"
              : "") +
            (row.note
              ? '<span class="tag tag-gray">' + escapeHtml(row.note) + "</span>"
              : "") +
            "</div>" +
            "</div>" +
            '<div class="stock-monitor-actions">' +
            '<button class="stock-monitor-action restock" onclick="event.stopPropagation();' +
            restockAction +
            '" title="Restock"><i class="fa-solid fa-boxes-stacked"></i></button>' +
            deleteBtn +
            "</div>" +
            "</div>"
          );
        })
        .join("")
    : '<div class="empty" style="padding:28px 12px;"><div class="e-icon">OK</div><p>No monitored items.</p></div>';

  targets.forEach((target) => {
    if (target.counts) {
      target.counts.innerHTML =
        '<div class="stock-monitor-pill red">' +
        outCount +
        " Out of stock</div>" +
        '<div class="stock-monitor-pill blue">' +
        unaccountedCount +
        " Not accounted</div>";
    }
    target.list.innerHTML = html;
  });
}

function showWishlistSection(section) {
  const listPanel = document.getElementById("wishlist-list");
  const addPanel = document.getElementById("wishlist-add-panel");
  const controls = document.getElementById("wishlist-controls");
  const normalizedSection =
    section === "day" || section === "stocked"
      ? "list"
      : section === "add"
        ? "add"
        : "list";
  const isAdd = normalizedSection === "add";
  if (isAdd) {
    const currentList = getSavedWishlistListForAdd();
    _wishlistAddToSavedListId = currentList ? currentList.id : "";
    const context = document.getElementById("wish-add-context");
    if (context) {
      context.hidden = !currentList;
      context.innerHTML = currentList
        ? '<i class="fa-solid fa-list-check"></i> Choose the destination list below. Main list is always the master list.'
        : "";
    }
  }
  _activeWishlistSection = normalizedSection;
  saveLastView();
  if (listPanel) listPanel.style.display = isAdd ? "none" : "block";
  if (addPanel) addPanel.style.display = isAdd ? "block" : "none";
  if (controls) controls.style.display = isAdd ? "none" : "block";
  if (isAdd) {
    renderWishlistSupplierOptions();
    renderWishlistUnitOptions();
    const typeInput = document.getElementById("wish-type");
    if (typeInput) typeInput.value = typeInput.value || "";
    mountWishTypeCascade();
    toggleWishAddMore(false);
    setTimeout(() => document.getElementById("wish-name")?.focus(), 80);
  } else if (listPanel) {
    listPanel.scrollTop = 0;
    renderWishlistPage();
  }
}

function setWishCurrentStep(stepName, shouldFocus) {
  document.querySelectorAll(".wish-question-step").forEach((step) => {
    const active = step.dataset.wishStep === stepName;
    step.classList.toggle("is-current", active);
    step.setAttribute("aria-hidden", active ? "false" : "true");
  });
  document.querySelectorAll(".wish-question-step-tab").forEach((tab) => {
    tab.classList.toggle("is-current", tab.dataset.stepTarget === stepName);
    tab.setAttribute(
      "aria-selected",
      tab.dataset.stepTarget === stepName ? "true" : "false",
    );
  });
  if (shouldFocus) {
    const current = document.querySelector(
      '.wish-question-step[data-wish-step="' + stepName + '"]',
    );
    current
      ?.querySelector("input, select, button")
      ?.focus({ preventScroll: true });
  }
}

function updateWishFormProgress() {
  const steps = [
    Boolean(Input.text("wish-name")),
    Boolean(
      Input.text("wish-type") ||
      Input.text("wish-category") ||
      Input.raw("wish-cost"),
    ),
    Boolean(Input.text("wish-supplier")),
    Boolean(Input.text("wish-note") || _wishFormPhotoData),
  ];
  const answered = steps.filter(Boolean).length;
  const label = document.getElementById("wish-form-progress-label");
  if (label) label.textContent = answered + " of 4 answered";
  const stepEls = Array.from(document.querySelectorAll(".wish-question-step"));
  document.querySelectorAll(".wish-question-step-tab").forEach((tab) => {
    const index = ["item", "target", "plan", "context"].indexOf(
      tab.dataset.stepTarget,
    );
    tab.classList.toggle("is-answered", !!steps[index]);
  });
  stepEls.forEach((step, index) => {
    step.classList.toggle("is-answered", !!steps[index]);
  });
}
window.updateWishFormProgress = updateWishFormProgress;

function focusWishStep(stepName) {
  const step = document.querySelector(
    '.wish-question-step[data-wish-step="' + stepName + '"]',
  );
  if (!step) return;
  setWishCurrentStep(stepName, false);
  step.scrollIntoView({ behavior: "smooth", block: "start" });
  step.querySelector("input, select, button")?.focus({ preventScroll: true });
}
window.focusWishStep = focusWishStep;
function toggleWishAddMore(forceOpen) {
  const panel = document.getElementById("wish-add-more");
  const btn = document.getElementById("wish-add-more-toggle");
  if (!panel || !btn) return;
  const open = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.classList.toggle("is-open", open);
  const label = btn.querySelector(".wish-add-more-toggle-text");
  if (label)
    label.textContent = open ? "Hide other fields" : "Show other fields";
}
window.toggleWishAddMore = toggleWishAddMore;

window.showWishlistSection = showWishlistSection;

async function renderWishlistPage() {
  const list = document.getElementById("wishlist-list");
  if (!list) return;
  list.style.display = _activeWishlistView === "saved" ? "none" : "";
  const allWishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const showList = _activeWishlistSection === "list";
  const showAdd = _activeWishlistSection === "add";
  const controls = document.getElementById("wishlist-controls");
  const savedLists = getSavedWishlistLists();
  if (controls) {
    if (showList) {
      controls.innerHTML =
        '<div class="wish-view-tabs" role="tablist" aria-label="Wishlist views">' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "saved" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "saved") +
        '" onclick="chooseWishlistSavedList()"><i class="fa-solid fa-list-ul"></i> Wish lists</button>' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "main" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "main") +
        '" onclick="setWishlistView(\'main\')"><i class="fa-solid fa-layer-group"></i> Main list</button>' +
        '<button type="button" class="wish-view-tab' +
        (_activeWishlistView === "stocked" ? " active" : "") +
        '" role="tab" aria-selected="' +
        (_activeWishlistView === "stocked") +
        '" onclick="setWishlistView(\'stocked\')">Stocked</button>' +
        "</div>" +
        (_activeWishlistView === "saved"
          ? renderSavedWishlistListsPanel(savedLists, allWishes)
          : "") +
        '<div id="wish-list-summary" class="wish-list-summary" aria-live="polite"></div>';
    } else {
      controls.innerHTML = "";
    }
  }
  let filteredWishes = allWishes
    .filter((wish) => !isWishlistSaleMonitorEntry(wish))
    .filter((wish) => {
      if (_activeWishlistView === "stocked")
        return wishStatus(wish) === "stocked";
      if (_activeWishlistView === "saved") {
        const savedList = savedLists.find(
          (list) => list.name === _activeWishlistSavedList,
        );
        return Boolean(
          savedList &&
          savedList.itemIds.includes(wish.id) &&
          wishStatus(wish) !== "stocked" &&
          wishStatus(wish) !== "discarded",
        );
      }
      return (
        wishStatus(wish) !== "stocked" &&
        wishStatus(wish) !== "discarded" &&
        !getWishlistListMembership(wish.id, savedLists)
      );
    })
    .sort((a, b) => {
      const aStocked = wishStatus(a) === "stocked" ? 1 : 0;
      const bStocked = wishStatus(b) === "stocked" ? 1 : 0;
      if (aStocked !== bStocked) return aStocked - bStocked;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
  const wishlistRecords = allWishes.filter(
    (wish) =>
      !isWishlistSaleMonitorEntry(wish) && wishStatus(wish) !== "discarded",
  );
  const activeCount = wishlistRecords.filter(
    (wish) => wishStatus(wish) !== "stocked",
  ).length;
  const stockedCount = wishlistRecords.filter(
    (wish) => wishStatus(wish) === "stocked",
  ).length;
  const visibleActiveWishes = filteredWishes.filter(
    (wish) => wishStatus(wish) !== "stocked",
  );
  const visibleQty = visibleActiveWishes.reduce(
    (sum, wish) => sum + Number(wish.qty || 0),
    0,
  );
  const visibleValue = visibleActiveWishes.reduce(
    (sum, wish) =>
      sum + Number(wish.qty || 0) * Number(wish.estimatedCost || 0),
    0,
  );
  const summary = document.getElementById("wish-list-summary");
  if (summary) {
    summary.style.display = _activeWishlistView === "saved" ? "none" : "";
    if (_activeWishlistView !== "saved") {
      summary.innerHTML =
        "<span><strong>" +
        filteredWishes.length +
        "</strong> shown</span>" +
        "<span><strong>" +
        activeCount +
        "</strong> to buy</span>" +
        "<span><strong>" +
        stockedCount +
        "</strong> stocked</span>" +
        "<span><strong>" +
        fmtN(visibleQty) +
        "</strong> units</span>" +
        "<span><strong>" +
        fmt(visibleValue) +
        "</strong> estimated</span>";
    }
  }
  const rows = filteredWishes.map((wish) => ({
    kind: "prospective",
    wishId: wish.id,
    name: wish.name || "Prospective item",
    type: wish.type || "",
    qty: wish.qty || 0,
  }));
  const wishSub = document.getElementById("wishlist-sub");
  if (wishSub)
    wishSub.textContent = rows.length
      ? rows.length + " item" + (rows.length === 1 ? "" : "s")
      : "Nothing yet";

  if (!rows.length) {
    list.innerHTML =
      '<div class="wish-empty"><div class="wish-empty-icon">+</div><p class="wish-empty-title">No item to display.</p>' +
      (!showAdd
        ? '<button type="button" class="wish-empty-btn" onclick="window.showWishlistSection(\'add\')">Add item</button>'
        : "") +
      "</div>";
    return;
  }

  const wishById = new Map();
  if (db.objectStoreNames.contains("wishlist")) {
    (await dbAll("wishlist")).forEach((w) => wishById.set(w.id, w));
  }
  list.innerHTML = buildWishTableHtml(rows, wishById);
  updateWishlistSelection();
}

async function toggleWishlistStockedState(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const isStocked = wishStatus(wish) === "stocked";
  if (isStocked) {
    const label = wish.name || "this wishlist item";
    if (confirm('Revert "' + label + '" to the wishlist?')) {
      wish.status = "planned";
      wish.stockedAt = null;
      wish.stockedItemId = null;
      wish.dayPurchaseDate = null;
      await dbPut("wishlist", wish);
      scheduleSync();
      await renderWishlistPage();
      await renderStockMonitorSummary();
      toast("Moved back to wishlist", "ok");
      return;
    }
    if (
      confirm(
        'Delete "' + label + '" from the wishlist? This cannot be undone.',
      )
    ) {
      await deleteWishlistItem(wishId);
      toast("Wishlist item deleted", "ok");
      return;
    }
    await renderWishlistPage();
    return;
  }
  wish.status = "stocked";
  wish.stockedAt = new Date().toISOString();
  wish.stockedItemId = null;
  wish.dayPurchaseDate = null;
  try {
    await runAtomicWishlistOperation(
      [wishId],
      (record) => {
        record.status = wish.status;
        record.stockedAt = wish.stockedAt;
        record.stockedItemId = null;
        record.dayPurchaseDate = null;
      },
      () => {},
    );
  } catch (_) {
    return toast("Could not mark the item stocked", "err");
  }
  scheduleSync();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Marked as stocked", "ok");
}
window.toggleWishlistStockedState = toggleWishlistStockedState;

async function saveWishlistItem() {
  const isEditing = !!_editingWishlistId;
  const name = Input.text("wish-name");
  const unitField = document.getElementById("wish-unit");
  const typeField = document.getElementById("wish-type");
  const noteField = document.getElementById("wish-note");
  const statusField = document.getElementById("wish-status");
  const unit = unitField ? Input.text("wish-unit") || "Pcs" : "Pcs";
  const type = typeField ? Input.text("wish-type") : "";
  const note = noteField ? Input.text("wish-note") : "";
  const status = statusField
    ? normalizeWishlistStatus(Input.text("wish-status"))
    : "planned";
  const qtyRaw = Input.int("wish-qty");
  const estimatedCost = Input.money("wish-cost");
  const supplierId = Input.text("wish-supplier");
  if (!name) return Validate.fail("Enter item name", "wish-name");
  if (!Validate.intOptional(qtyRaw, "wish-qty", "Quantity")) return;
  const qty = qtyRaw === null || qtyRaw <= 0 ? 0 : qtyRaw;

  if (isEditing) {
    const existing = await dbGet("wishlist", _editingWishlistId);
    if (!existing) {
      _editingWishlistId = null;
      toast("Wishlist item not found", "err");
      return;
    }
    Object.assign(existing, {
      name,
      unit,
      type: typeField ? type : existing.type || existing.category || "",
      category: typeField ? type : existing.category || existing.type || "",
      qty,
      estimatedCost: estimatedCost > 0 ? estimatedCost : 0,
      supplierId,
      note: noteField ? note : existing.note || "",
      status: statusField ? status : existing.status || "planned",
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser ? currentUser.username : "system",
    });
    delete existing.code;
    delete existing.priority;
    delete existing.plannedPurchaseDate;
    await dbPut("wishlist", existing);
    if (
      wishStatus(existing) === "stocked" ||
      wishStatus(existing) === "discarded"
    ) {
      moveWishlistItemsToGeneralList([existing.id]);
    }
    _editingWishlistId = null;
    clearWishPhotoForm();
    ["wish-name", "wish-qty", "wish-cost", "wish-supplier"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    scheduleSync();
    showWishlistSection("list");
    await renderWishlistPage();
    await renderStockMonitorSummary();
    toast("Wishlist item updated", "ok");
    return;
  }

  const entry = {
    name,
    unit,
    qty,
    type,
    category: type,
    status,
    estimatedCost: estimatedCost > 0 ? estimatedCost : 0,
    note,
    supplierId,
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  entry.id = await dbAdd("wishlist", entry);
  const addList = _wishlistAddToSavedListId;
  _wishlistAddToSavedListId = "";
  if (addList) assignWishlistItemToSavedList(entry.id, addList);
  ["wish-name", "wish-qty", "wish-cost", "wish-supplier"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  clearWishPhotoForm();
  scheduleSync();
  if (addList) _activeWishlistView = "saved";
  showWishlistSection("list");
  await renderWishlistPage();
  await renderStockMonitorSummary();
  const budgetSummary = await computePurchaseBudget();
  toast(
    budgetSummary.unfunded > 0
      ? "Added to wishlist - budget warning"
      : "Added to wishlist",
    budgetSummary.unfunded > 0 ? "info" : "ok",
  );
}

async function openEditWishlistItem(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  _editingWishlistId = Number(wishId);
  showWishlistSection("add");
  renderWishlistSupplierOptions();
  renderWishlistUnitOptions();
  const typeInput = document.getElementById("wish-type");
  if (typeInput) typeInput.value = wish.type || wish.category || "";
  mountWishTypeCascade();
  [
    ["wish-name", wish.name || ""],
    ["wish-unit", wish.unit || "Pcs"],
    ["wish-qty", Number(wish.qty || 0)],
    ["wish-cost", Number(wish.estimatedCost || 0)],
    ["wish-note", wish.note || ""],
    ["wish-status", normalizeWishlistStatus(wish.status)],
  ].forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.value = value;
  });
  renderWishlistUnitOptions();
  const supplierEl = document.getElementById("wish-supplier");
  if (supplierEl) supplierEl.value = wish.supplierId || wish.supplier || "";
  const saveBtn = document.querySelector(".wish-save-btn");
  if (saveBtn)
    saveBtn.innerHTML =
      '<i class="fa-solid fa-floppy-disk"></i> Update wishlist item';
  const addTitle = document.querySelector(
    "#wishlist-add-panel .wish-section-title",
  );
  if (addTitle)
    addTitle.innerHTML =
      '<span class="wish-section-icon"><i class="fa-solid fa-pen"></i></span>Edit wishlist item';
  setTimeout(() => document.getElementById("wish-name")?.focus(), 100);
}
window.openEditWishlistItem = openEditWishlistItem;

function cancelWishlistEdit() {
  _editingWishlistId = null;
  const saveBtn = document.querySelector(".wish-save-btn");
  if (saveBtn)
    saveBtn.innerHTML =
      '<i class="fa-solid fa-floppy-disk"></i> Save to wishlist';
  const addTitle = document.querySelector(
    "#wishlist-add-panel .wish-section-title",
  );
  if (addTitle)
    addTitle.innerHTML =
      '<span class="wish-section-icon"><i class="fa-solid fa-cube"></i></span>What do you want to stock? <span class="add-required">*</span>';
  [
    "wish-name",
    "wish-unit",
    "wish-qty",
    "wish-cost",
    "wish-supplier",
    "wish-note",
    "wish-status",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const statusEl = document.getElementById("wish-status");
  if (statusEl) statusEl.value = "planned";
  const typeInput = document.getElementById("wish-type");
  if (typeInput) typeInput.value = "";
  mountWishTypeCascade();
  toggleWishAddMore(false);
  showWishlistSection("list");
}
window.cancelWishlistEdit = cancelWishlistEdit;

async function deleteWishlistItem(id, skipRender) {
  const wishId = Number(id);
  if (!Number.isInteger(wishId) || wishId < 1) return;
  const wish = await dbGet("wishlist", wishId);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  moveWishlistItemsToGeneralList([wishId]);
  await removeWishPhoto(wishId);
  await cascadeDeleteRecord("wishlist", wishId, wish);
  if (!skipRender) {
    await renderWishlistPage();
    await renderStockMonitor();
    await renderStockMonitorSummary();
  }
}

async function markWishlistStockedForItem(item) {
  if (!item || !db.objectStoreNames.contains("wishlist")) return;
  const wishlist = await dbAll("wishlist");
  const itemCode = (item.code || "").trim().toLowerCase();
  const itemName = (item.name || "").trim().toLowerCase();
  const codeMatches = wishlist.filter((wish) => {
    if (wishStatus(wish) === "stocked") return false;
    const wishCode = (wish.code || "").trim().toLowerCase();
    return itemCode && wishCode && itemCode === wishCode;
  });
  const nameMatches = wishlist.filter((wish) => {
    if (wishStatus(wish) === "stocked") return false;
    const wishName = (wish.name || "").trim().toLowerCase();
    return itemName && wishName && itemName === wishName;
  });
  const match = (codeMatches.length ? codeMatches : nameMatches).sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  )[0];
  if (!match) return;
  match.status = "stocked";
  match.stockedAt = new Date().toISOString();
  match.stockedItemId = item.id || null;
  await dbPut("wishlist", match);
  moveWishlistItemsToGeneralList([match.id]);
}

async function restockFromMonitor(itemId, size) {
  closeStockMonitor();
  if (size != null) {
    await openShoeSizeRestock(itemId, size);
    return;
  }
  await openSheet(itemId);
  setTimeout(() => {
    const panel = document.getElementById("restock-panel");
    if (panel && panel.style.display === "none") toggleRestock();
    const qty = document.getElementById("restock-qty");
    if (qty) qty.focus();
  }, 120);
}

async function startWishlistRestock(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const existingItems = await dbAll("items");
  const existing = existingItems.find(
    (item) =>
      (wish.code &&
        item.code &&
        item.code.toLowerCase() === wish.code.toLowerCase()) ||
      (!wish.code &&
        wish.name &&
        item.name &&
        item.name.toLowerCase() === wish.name.toLowerCase()),
  );
  _wishStockingFromId = wishId;
  closeWishlistDetail();
  closeStockMonitor();
  clearForm();
  _wishStockingFromId = wishId;
  showPage("add");
  const photo = getWishPhoto(wishId);
  setTimeout(async () => {
    setItemMode(false);
    if (existing && _purchaseProcessing?.wishId === wishId) {
      UI.el("edit-id").value = "restock_" + existing.id;
      UI.el("f-code").value = existing.code || wish.code || "";
      UI.el("f-name").value = existing.name || wish.name || "";
      UI.el("f-qty").value = _purchaseProcessing.qty;
      UI.el("f-buy").value = _purchaseProcessing.unitBuy;
      setRestockBanner(false);
      showRestockView({
        code: existing.code,
        name: existing.name,
        type: existing.type,
        stock: await readableStockQty(existing),
        buy: existing.buyPrice || wish.estimatedCost || 0,
        sell: existing.sellPrice || 0,
      });
      updateProfitPreview();
      return;
    }
    if (wish.type) setAddFormType(wish.type);
    if (UI.el("f-code")) UI.el("f-code").value = wish.code || "";
    if (UI.el("f-name")) UI.el("f-name").value = wish.name || "";
    if (UI.el("f-qty"))
      UI.el("f-qty").value =
        _purchaseProcessing?.wishId === wishId
          ? _purchaseProcessing.qty
          : wish.qty || 1;
    if (UI.el("f-buy"))
      UI.el("f-buy").value =
        _purchaseProcessing?.wishId === wishId
          ? _purchaseProcessing.unitBuy
          : wish.estimatedCost || "";
    if (photo) applyAddFormPhotoPreview(photo);
    else clearAddFormPhoto();
    setItemMode(false);
    setAddFormSubtitle("");
    setSaveBtnLabel("Save");
    updateProfitPreview();
  }, 80);
}

// Open a footwear size in the shared item detail sheet.
async function openShoeSizeCard(itemCode, size) {
  const items = await dbAll("items");
  const item = items.find((i) => i.code === itemCode);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  if (document.getElementById("page-sell")?.classList.contains("active")) {
    await openSellShoeModal(item.id, size);
    return;
  }

  const sizeRec = findShoeSizeRecord(await getShoeSizes(itemCode), size);
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  await openSheet(item.id, Number(sizeRec.size));
}
window.openShoeSizeCard = openShoeSizeCard;

// ===== DETAIL SHEET =====

async function renderShoeDetailGrid(item) {
  const wrap = document.getElementById("sh-shoe-sizes");
  if (!wrap || !item) return;

  const sizes = (await getShoeSizes(item.code))
    .filter((s) => Number.isFinite(Number(s.size)))
    .sort((a, b) => Number(a.size) - Number(b.size));

  const addSizeButton =
    '<button type="button" class="sh-detail-size-add" onclick="openShoeCollectionRestock(' +
    escapeHtml(JSON.stringify(item.code || "")) +
    ')"><i class="fa-solid fa-plus" aria-hidden="true"></i> Add size</button>';
  const sizeHeader =
    '<div class="sh-detail-size-heading"><strong>Sizes</strong>' +
    addSizeButton +
    "</div>";
  wrap.style.display = "block";
  if (!sizes.length) {
    wrap.innerHTML =
      sizeHeader +
      '<div class="sh-detail-size-empty">No sizes added yet.</div>';
    _updateDetailShoeSelectionBar(item.id);
    return;
  }

  const quantities = await Promise.all(
    sizes.map((size) => readableStockQty(size, size.id)),
  );
  wrap.innerHTML =
    sizeHeader +
    '<div class="sh-detail-size-grid">' +
    sizes
      .map((s, index) => {
        const n = Number(s.size);
        const selected =
          _selectedShoeSizes.has(n) ||
          (!_selectedShoeSizes.size && Number(_selectedShoeSize) === n);
        const quantity = quantities[index];
        const recordOnly = isStockRecordOnly(item, s);
        const state = recordOnly
          ? " record"
          : quantity <= 0
            ? " out"
            : quantity <= LOW_STOCK_LEVEL
              ? " low"
              : "";
        return (
          '<button type="button" class="sh-detail-size-btn' +
          state +
          (selected ? " selected" : "") +
          '"' +
          (recordOnly ? " disabled" : "") +
          ' data-sh-size="' +
          n +
          '" onclick="toggleDetailShoeSize(' +
          item.id +
          "," +
          n +
          ')">' +
          n +
          "</button>"
        );
      })
      .join("") +
    "</div>";

  _updateDetailShoeSelectionBar(item.id);
}

function toggleDetailShoeSize(itemId, size) {
  size = Number(size);
  if (_selectedShoeSizes.has(size)) _selectedShoeSizes.delete(size);
  else _selectedShoeSizes.add(size);

  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  _selectedShoeSize = selected.length ? selected[selected.length - 1] : null;

  document.querySelectorAll("#sh-shoe-sizes [data-sh-size]").forEach((btn) => {
    btn.classList.toggle(
      "selected",
      _selectedShoeSizes.has(Number(btn.dataset.shSize)),
    );
  });
  _updateDetailShoeSelectionBar(itemId);
}
window.toggleDetailShoeSize = toggleDetailShoeSize;

function _updateDetailShoeSelectionBar(itemId) {
  const bar = document.getElementById("sh-selected-size-bar");
  if (!bar) return;
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  bar.style.display = "block";
  bar.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">' +
    '<span style="font-family:var(--mono);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
    selected.join(", ") +
    "</span>" +
    '<button onclick="restockSelectedShoeSizes(' +
    itemId +
    ')" style="padding:7px 12px;background:var(--green);color:white;border:none;border-radius:var(--r);font-size:12px;font-weight:800;cursor:pointer;font-family:var(--sans);flex-shrink:0;">Restock</button>' +
    "</div>";
}

async function restockSelectedShoeSizes(itemId) {
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    toast("Select size first", "err");
    return;
  }
  if (selected.length === 1) {
    closeSheet();
    openShoeSizeRestock(itemId, selected[0]);
    return;
  }
  openBulkShoeRestockSheet(itemId, selected);
}
window.restockSelectedShoeSizes = restockSelectedShoeSizes;

function openBulkShoeRestockSheet(itemId, sizes) {
  _bulkShoeRestock = { itemId, sizes: [...sizes] };
  let sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "bulk-shoe-restock-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML = '<div class="sheet" id="bulk-shoe-restock-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeBulkShoeRestock();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("bulk-shoe-restock-inner");
  inner.innerHTML =
    '<div class="sheet-handle"></div>' +
    '<div class="sheet-title">Restock sizes</div>' +
    '<div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent);margin-bottom:12px;">' +
    sizes.join(", ") +
    "</div>" +
    '<input id="bulk-shoe-restock-qty" type="number" min="1" inputmode="numeric" placeholder="Qty to add to each size" ' +
    'style="width:100%;padding:13px 14px;border:1.5px solid var(--border);border-radius:var(--r);font-size:16px;font-weight:800;font-family:var(--mono);background:var(--bg);outline:none;margin-bottom:12px;">' +
    '<div class="detail-restock-actions">' +
    '<button onclick="confirmBulkShoeRestock()" class="detail-restock-confirm">RESTOCK</button>' +
    '<button onclick="closeBulkShoeRestock()" class="detail-restock-cancel">Cancel</button>' +
    "</div>";

  sheet.classList.add("open");
  setTimeout(
    () => document.getElementById("bulk-shoe-restock-qty")?.focus(),
    80,
  );
}

function closeBulkShoeRestock() {
  const sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeBulkShoeRestock = closeBulkShoeRestock;

async function confirmBulkShoeRestock() {
  if (!_bulkShoeRestock) return;
  const qty = parseInt(
    document.getElementById("bulk-shoe-restock-qty")?.value || "0",
  );
  if (!Validate.restockQty(qty, "bulk-shoe-restock-qty")) return;

  const { itemId, sizes } = _bulkShoeRestock;
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  const records = await getShoeSizes(item.code);
  const selectedRecords = sizes.map((size) =>
    records.find((record) => Number(record.size) === Number(size)),
  );
  if (
    selectedRecords.some(
      (record) => !record || isStockRecordOnly(item, record),
    )
  ) {
    toast("Record Only sizes cannot be restocked.", "err");
    return;
  }
  const changed = [];
  for (const size of sizes) {
    const rec = records.find((s) => Number(s.size) === Number(size));
    if (!rec) continue;
    rec.qty = (rec.qty || 0) + qty;
    rec.updatedAt = new Date().toISOString();
    await dbPut("shoe_sizes", rec);
    fbSyncShoeSize(rec);
    changed.push(rec);
  }

  const fresh = await getShoeSizes(item.code);
  item.qty = fresh.reduce(
    (total, size) =>
      total +
      (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
    0,
  );
  item.updatedAt = new Date().toISOString();
  await dbPut("items", item);
  await recordStockInvestment(
    item,
    changed.reduce(
      (sum, rec) =>
        sum + qty * (rec.buyPrice || rec.buy || item.buyPrice || item.buy || 0),
      0,
    ),
    qty * changed.length,
    "Shoe restock",
  );
  fbSyncItem(item);

  for (const rec of changed) await fbSyncShoeSize(rec);

  scheduleSync();
  closeBulkShoeRestock();
  allItems = await dbAll("items");
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
  toast("Added " + qty + " to " + changed.length + " sizes", "ok");
  await openSheet(itemId);
}
window.confirmBulkShoeRestock = confirmBulkShoeRestock;

function openSellFromSheet() {
  const id = currentDetailId;
  closeSheet();
  setTimeout(async () => {
    const item = await dbGet("items", id);
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    if (item.isShoe) {
      if (!_selectedShoeSize) {
        toast("Warning: Select a size first from the detail sheet", "err");
        setTimeout(() => openSheet(id), 150);
        return;
      }
      openSellShoeModal(id, _selectedShoeSize);
    } else {
      if (item.qty <= 0 && !item.isRecord) {
        toast("Warning: Out of stock", "err");
        return;
      }
      openSellModal(id);
    }
  }, 120);
}

function triggerSheetPhotoUpload(event) {
  event.stopPropagation();
  const itemId = currentDetailId;
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      await setItemPhoto(itemId, dataUrl);
      const photoImg = document.getElementById("sh-photo-img");
      const fallback = document.getElementById("sh-photo-fallback");
      const panWrap = document.getElementById("sh-photo-pan");
      const saved = getItemPhoto(itemId);
      if (photoImg && saved) {
        photoImg.src = saved;
      }
      if (panWrap) panWrap.style.display = "block";
      if (fallback) fallback.style.display = "none";
      if (typeof window._resetPhotoPan === "function") {
        requestAnimationFrame(() => window._resetPhotoPan());
      }
      const btn = document.getElementById("sh-photo-btn");
      if (btn) btn.textContent = "Photo";
      renderList();
      toast("Photo saved", "ok");
    },
  });
}

async function openSheet(id, shoeSize = null) {
  if (document.getElementById("page-sell")?.classList.contains("active")) {
    const sellItem = await dbGet("items", id);
    if (!sellItem) {
      toast("Item not found", "err");
      return;
    }
    if (sellItem.incomplete) openQuickSell(sellItem);
    else await openSellModal(id);
    return;
  }

  const openGeneration = ++_detailOpenGeneration;
  const detailPage = document.getElementById("detail-sheet");
  if (!detailPage?.classList.contains("active")) {
    const activePage = document.querySelector(".page.active");
    const pageId = activePage?.id.replace(/^page-/, "") || "inventory";
    window._detailReturnPage =
      pageId === "detail-sheet"
        ? "inventory"
        : pageId === "sell-modal"
          ? "sell"
          : pageId;
  }
  currentDetailId = id;
  const item = await dbGet("items", id);
  if (openGeneration !== _detailOpenGeneration) return;
  if (!item) return;
  const t = getTypeObj(item.type);
  const sales = await dbAll("sales");
  if (openGeneration !== _detailOpenGeneration) return;
  let itemSales = sales.filter(
    (sale) =>
      String(sale.itemId) === String(id) &&
      !sale.cancelled &&
      sale.status !== "cancelled",
  );
  let soldQty = itemSales.reduce((a, s) => a + s.qty, 0);
  let revenue = itemSales.reduce((a, s) => a + s.revenue, 0);
  let profitMade = itemSales.reduce((a, s) => a + s.profit, 0);

  // Photo or emoji fallback
  const photo = getItemPhoto(id);
  const photoImg = document.getElementById("sh-photo-img");
  const photoFallback = document.getElementById("sh-photo-fallback");
  const photoPan =
    document.getElementById("sh-photo-pan") ||
    document.getElementById("sh-photo-area-inner");
  const panHint = document.getElementById("sh-photo-pan-hint");
  if (photo) {
    photoImg.src = photo;
    if (photoPan) {
      const panEl = document.getElementById("sh-photo-pan");
      if (panEl) panEl.style.display = "block";
    }
    if (panHint) panHint.style.display = "block";
    photoFallback.style.display = "none";
  } else {
    if (photoPan) photoPan.style.display = "none";
    if (panHint) panHint.style.display = "none";
    photoFallback.style.display = "flex";
    photoFallback.style.background = t.color || "var(--surface2)";
  }
  if (typeof window._resetPhotoPan === "function") {
    requestAnimationFrame(() => window._resetPhotoPan());
  }

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  set("sh-photo-btn", photo ? "Change photo" : "Add photo");
  set("sh-icon", t.emoji);
  set("sh-name", item.name);
  set("sh-code", item.code);
  set("sh-type", item.type);
  const incompleteBadge = document.getElementById("sh-incomplete-badge");
  if (incompleteBadge)
    incompleteBadge.style.display = item.incomplete ? "inline-block" : "none";
  const tbadge = document.getElementById("sh-type-badge");
  if (tbadge) tbadge.textContent = t.emoji + " " + item.type;
  set("sh-size", item.size || "");
  set("sh-buy", fmt(item.buyPrice || item.buy || 0));
  set("sh-sell", fmt(item.sellPrice || item.sell || 0));
  set("sh-profit", fmt(item.profit));
  set("sh-qty", item.qty + " pcs");
  set("sh-code-large", item.code);

  // ── SHOE ITEMS - load fresh sizes, show size grid ─────────────
  const priceCols = document.getElementById("sh-price-cols");
  if (priceCols) priceCols.style.display = "grid";
  const sizeSec = document.getElementById("sh-shoe-sizes");
  const sizebar = document.getElementById("sh-selected-size-bar");
  _selectedShoeSize =
    item.isShoe && shoeSize != null ? Number(shoeSize) : null;
  _selectedShoeSizes = new Set();
  let focusedShoeSize = null;
  let focusedShoeQty = 0;
  let focusedShoeRecordOnly = false;

  if (item.isShoe) {
    const freshSizes = await getShoeSizes(item.code);
    if (openGeneration !== _detailOpenGeneration) return;
    const sizeQtys = await Promise.all(
      freshSizes.map((size) => readableStockQty(size, size.id)),
    );
    const totalQty = sizeQtys.reduce((total, qty) => total + qty, 0);
    item.qty = totalQty;
    const focusedIndex =
      shoeSize == null
        ? -1
        : freshSizes.findIndex(
            (size) => String(size.size) === String(shoeSize),
          );
    if (shoeSize != null && focusedIndex < 0) {
      _selectedShoeSize = null;
      toast("Footwear size not found", "err");
      return;
    }
    if (focusedIndex >= 0) {
      focusedShoeSize = freshSizes[focusedIndex];
      focusedShoeQty = sizeQtys[focusedIndex];
      focusedShoeRecordOnly = isStockRecordOnly(item, focusedShoeSize);
      itemSales = itemSales.filter(
        (sale) =>
          String(sale.itemSize || sale.size || "") ===
          String(focusedShoeSize.size),
      );
      soldQty = itemSales.reduce((total, sale) => total + Number(sale.qty || 0), 0);
      revenue = itemSales.reduce(
        (total, sale) => total + Number(sale.revenue || 0),
        0,
      );
      profitMade = itemSales.reduce(
        (total, sale) => total + Number(sale.profit || 0),
        0,
      );
      set("sh-code", item.code);
      set("sh-size", "Size " + focusedShoeSize.size);
      set(
        "sh-buy",
        fmt(focusedShoeSize.buyPrice || item.defaultBuy || 0),
      );
      set(
        "sh-sell",
        fmt(focusedShoeSize.sellPrice || item.defaultSell || 0),
      );
      set(
        "sh-profit",
        fmt(
          (focusedShoeSize.sellPrice || item.defaultSell || 0) -
            (focusedShoeSize.buyPrice || item.defaultBuy || 0),
        ),
      );
      set(
        "sh-qty",
        focusedShoeRecordOnly
          ? "Record Only"
          : focusedShoeQty + " pcs",
      );
      set("sh-code-large", item.code);
    } else {
      set("sh-buy", fmt(item.buyPrice || item.defaultBuy || 0));
      set("sh-sell", fmt(item.sellPrice || item.defaultSell || 0));
      set("sh-qty", totalQty + " pcs");
      set("sh-size", item.size || "");
      set("sh-code", item.code);
      set("sh-code-large", item.code);
    }
    if (sizeSec) sizeSec.style.display = "block";
    if (sizebar) {
      sizebar.style.display = "none";
      sizebar.textContent = "";
    }
    await renderShoeDetailGrid(item);
  } else {
    item.qty = await readableStockQty(item);
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    if (sizeSec) sizeSec.style.display = "none";
    if (sizebar) sizebar.style.display = "none";
  }

  // Out of stock
  const outBadge = document.getElementById("sh-out-badge");
  const sellBtn = document.getElementById("sh-sell-btn");
  const selectedSizeOut =
    !!focusedShoeSize &&
    !focusedShoeRecordOnly &&
    focusedShoeQty <= 0;
  const recordOnlyStock = focusedShoeSize
    ? focusedShoeRecordOnly
    : !!item.isRecord;
  set(
    "sh-qty",
    recordOnlyStock
      ? "Record Only"
      : (focusedShoeSize ? focusedShoeQty : item.qty) + " pcs in stock",
  );
  if (detailPage) {
    detailPage.classList.toggle("shoe-size-detail", !!focusedShoeSize);
    detailPage.classList.toggle(
      "shoe-product-detail",
      !!item.isShoe && !focusedShoeSize,
    );
  }
  const stockBadge = document.getElementById("sh-stock-badge");
  if (stockBadge) {
    stockBadge.classList.toggle("record-only", recordOnlyStock);
    stockBadge.classList.toggle(
      "out",
      selectedSizeOut || (item.qty <= 0 && !item.isShoe && !item.isRecord),
    );
  }
  if (
    selectedSizeOut ||
    (item.qty <= 0 && !item.isShoe && !item.isRecord)
  ) {
    if (outBadge) outBadge.style.display = "block";
    if (sellBtn) {
      sellBtn.disabled = true;
      sellBtn.style.opacity = "0.4";
      sellBtn.style.cursor = "not-allowed";
      const sellLabel = selectedSizeOut
        ? "SIZE OUT OF STOCK"
        : "OUT OF STOCK";
      const sellLabelEl = document.getElementById("sh-sell-label");
      if (sellLabelEl) sellLabelEl.textContent = sellLabel;
      else sellBtn.textContent = sellLabel;
    }
  } else {
    if (outBadge) outBadge.style.display = "none";
    if (sellBtn) {
      sellBtn.disabled = false;
      sellBtn.style.opacity = "1";
      sellBtn.style.cursor = "pointer";
      const sellLabel = focusedShoeSize
        ? "SELL - SIZE " + focusedShoeSize.size
        : item.isShoe
          ? "SELECT SIZE & SELL"
          : "SELL";
      const sellLabelEl = document.getElementById("sh-sell-label");
      if (sellLabelEl) sellLabelEl.textContent = sellLabel;
      else sellBtn.textContent = sellLabel;
    }
  }
  set(
    "sh-total",
    fmt(
      focusedShoeSize
        ? (focusedShoeSize.buyPrice || item.defaultBuy || 0) *
            (focusedShoeRecordOnly ? 0 : focusedShoeQty)
        : (item.buyPrice || item.buy || 0) * (item.qty || 0),
    ),
  );
  set("sh-sold", soldQty);
  set("sh-revenue", fmt(revenue));
  set("sh-profit-made", fmt(profitMade));

  if (openGeneration !== _detailOpenGeneration) return;
  showPage("item-detail");

  const restockPanel = document.getElementById("restock-panel");
  if (restockPanel) restockPanel.style.display = "none";
  updateDetailRestockBtnLabel();

  const shSellBtn = document.getElementById("sh-sell-btn");
  const delBtn = document.querySelector("#detail-sheet .btn-del");
  const editBtn = document.querySelector("#detail-sheet .btn-edit");
  const focusedSizeLabel = focusedShoeSize
    ? " size " + focusedShoeSize.size
    : "";
  if (editBtn) {
    const editLabel = focusedShoeSize
      ? "Edit size " + focusedShoeSize.size
      : item.incomplete
        ? "Complete item details"
        : "Edit item details";
    editBtn.setAttribute("aria-label", editLabel);
    editBtn.title = editLabel;
  }
  if (delBtn) {
    delBtn.innerHTML = focusedShoeSize
      ? '<i class="fa-solid fa-trash"></i> Delete' + focusedSizeLabel
      : '<i class="fa-solid fa-trash"></i> Delete';
  }
  const restockBtn = document.querySelector(
    "#detail-sheet .detail-action-restock",
  );
  const actionRow = document.getElementById("sh-action-row");
  [shSellBtn, delBtn, editBtn].forEach((b) => {
    if (b) {
      b.style.display = "";
      b.style.opacity = "1";
      b.style.pointerEvents = "auto";
    }
  });
  if (restockBtn) {
    const showRestock =
      !item.isShoe ||
      (!!focusedShoeSize && !focusedShoeRecordOnly);
    restockBtn.style.display = showRestock ? "" : "none";
    restockBtn.style.opacity = showRestock ? "1" : "0";
    restockBtn.style.pointerEvents = showRestock ? "auto" : "none";
    if (focusedShoeSize) {
      restockBtn.innerHTML =
        '<i class="fa-solid fa-boxes-stacked"></i> Restock' +
        focusedSizeLabel;
      restockBtn.onclick = () => {
        const selectedSize = focusedShoeSize.size;
        closeSheet();
        openShoeSizeRestock(item.id, selectedSize);
      };
    } else {
      restockBtn.innerHTML =
        '<i class="fa-solid fa-boxes-stacked"></i> Restock';
      restockBtn.onclick = () => toggleRestock();
    }
  }
  if (actionRow) actionRow.style.display = "";
  if (item.isShoe && restockPanel) restockPanel.style.display = "none";
  const notice = document.getElementById("sh-day-notice");
  if (notice) notice.style.display = "none";
}

function closeSheet() {
  const sheet = document.getElementById("detail-sheet");
  if (sheet?.classList.contains("active")) {
    sheet.classList.remove("active");
    sheet.classList.remove("open");
    showPage(window._detailReturnPage || "inventory");
  } else if (sheet) {
    sheet.classList.remove("open");
  }
  const ov = document.getElementById("saving-overlay");
  if (ov) ov.style.display = "none";
}

async function deleteShoeSizeDetail(item, size) {
  const sizeRecord = findShoeSizeRecord(await getShoeSizes(item.code), size);
  if (!sizeRecord) {
    toast("Footwear size not found", "err");
    return;
  }
  const allSales = await dbAll("sales");
  const hasSales = allSales.some(
    (sale) =>
      !sale.cancelled &&
      sale.status !== "cancelled" &&
      (String(sale.itemId) === String(item.id) ||
        String(sale.itemCode || "").trim().toLowerCase() ===
          String(item.code || "").trim().toLowerCase()) &&
      String(sale.itemSize || sale.size || "") === String(sizeRecord.size),
  );
  if (hasSales) {
    toast(
      "Size " +
        sizeRecord.size +
        " has sales history and cannot be deleted. Keep it with zero stock instead.",
      "err",
    );
    return;
  }
  if (
    !confirm(
      'Delete size "' +
        sizeRecord.size +
        '" from ' +
        (item.name || item.code) +
        "?",
    )
  )
    return;

  await cascadeDeleteRecord("shoe_sizes", sizeRecord.id, sizeRecord);
  const remainingSizes = await getShoeSizes(item.code);
  item.qty = remainingSizes.reduce(
    (total, record) =>
      total +
      (isStockRecordOnly(item, record) ? 0 : Number(record.qty || 0)),
    0,
  );
  item.qtyCache = Number(item.qty || 0);
  item.updatedAt = new Date().toISOString();
  await dbPut("items", item);
  await fbSyncItem(item);

  currentDetailId = null;
  _selectedShoeSize = null;
  _selectedShoeSizes.clear();
  closeSheet();
  allItems = await dbAll("items");
  await enrichShoeItems(allItems);
  await renderList();
  await renderDashboard();
  await renderSummary();
  updateHeader();
  toast("Size " + sizeRecord.size + " deleted", "ok");
}

async function deleteItem() {
  try {
    const toDelete = await dbGet("items", currentDetailId);
    if (!toDelete) {
      toast("Item not found", "err");
      return;
    }
    if (toDelete.isShoe && _selectedShoeSize != null) {
      await deleteShoeSizeDetail(toDelete, _selectedShoeSize);
      return;
    }
    const allSales = await dbAll("sales");
    const recentCutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const hasRecentSales = allSales.some((sale) => {
      const date = Date.parse(sale.date || sale.createdAt || "");
      return (
        !sale.cancelled &&
        sale.status !== "cancelled" &&
        (String(sale.itemId || "") === String(toDelete.id) ||
          (!!toDelete.fbId &&
            String(sale.itemFbId || "") === String(toDelete.fbId))) &&
        Number.isFinite(date) &&
        date >= recentCutoff
      );
    });
    const warning = hasRecentSales
      ? " It was sold in the last 30 days; its sales will remain unchanged."
      : " Its sales history will remain unchanged.";
    if (!confirm('Mark "' + (toDelete.name || toDelete.code) + '" as deleted?' + warning))
      return;
    const deleteResult = await window.DuplicateManager.deleteItems({
      itemIds: [toDelete.id],
      confirmRecentSales: hasRecentSales,
    });
    currentDetailId = null;
    _selectedShoeSize = null;
    closeSheet();
    allItems = await dbAll("items");
    await renderList();
    await renderDashboard();
    await renderSummary();
    updateHeader();
    toast(
      deleteResult?.syncPending
        ? "Item deleted locally; cloud sync is pending."
        : "Item deleted successfully",
      deleteResult?.syncPending ? "" : "ok",
    );
  } catch (e) {
    console.error("[deleteItem]", e);
    toast("Error: " + e.message, "err");
  }
}

async function editItem() {
  try {
    const item = await dbGet("items", currentDetailId);
    if (!item) {
      toast("Item not found.", "err");
      return;
    }
    closeSheet();

    if (item.isShoe) {
      const sizes = await getShoeSizes(item.code);
      const defaultSize =
        sizes.find((sizeRec) => !isStockRecordOnly(item, sizeRec)) ||
        sizes[0];
      const size =
        _selectedShoeSize == null
          ? defaultSize?.size
          : _selectedShoeSize;
      if (size == null) {
        toast("No footwear sizes are available to edit", "err");
        return;
      }
      _selectedShoeSize = Number(size);
      const sizeRec =
        findShoeSizeRecord(sizes, size) ||
        (await ensureShoeSizeRecord(item, size));
      if (!sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      _editingItemId = null; // shoe edits use shoe_edit_ prefix, not _editingItemId
      UI.el("edit-id").value = "shoe_edit_" + item.id + "_" + size;
      setAddFormType(item.type || "", { skipTypeChange: true });
      renderItemUnitOptions(item.unit || "");
      setItemMode(isStockRecordOnly(item, sizeRec));
      UI.el("f-code").value = item.code || "";
      UI.el("f-name").value = item.name || "";
      UI.el("f-notes").value = item.notes || "";
      UI.el("f-size").value = size;
      UI.el("f-qty").value = sizeRec.qty ?? "";
      UI.el("f-buy").value =
        sizeRec.buyPrice ?? item.defaultBuy ?? "";
      UI.el("f-sell").value =
        sizeRec.sellPrice ?? item.defaultSell ?? "";
      showPage("add");
      ["f-code", "f-name", "f-size"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = true;
          el.style.opacity = "0.45";
          el.style.cursor = "not-allowed";
        }
      });
      setAddTypeLocked(true);
      const shoePanel = UI.el("shoe-size-panel");
      const stdPricing = UI.el("std-pricing-section");
      const sizeField = document.getElementById("f-size-field");
      if (shoePanel) shoePanel.style.display = "none";
      if (stdPricing) stdPricing.style.display = "block";
      if (sizeField) sizeField.style.display = "block";
      setSaveBtnLabel("Save size " + size);
      const _ml1 = UI.el("form-mode-label");
      if (_ml1) {
        _ml1.hidden = false;
        _ml1.textContent = "Edit - " + item.code + " Size " + size;
      }
      _editOriginItemId = item.id;
      updateProfitPreview();
      return;
    }

    // ── STANDARD ITEM EDIT ────────────────────────────────────────
    _editingItemId = item.id; // store reliably in JS variable
    showPage("add");
    UI.el("edit-id").value = item.id;
    setAddFormType(item.type || "", { skipTypeChange: true });
    renderItemUnitOptions(item.unit || "");
    setItemMode(!!item.isRecord);
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("f-size").value = item.variant || item.size || ""; // normalized field name
    UI.el("f-qty").value = item.qty ?? "";
    UI.el("f-buy").value = item.buyPrice ?? item.buy ?? "";
    UI.el("f-sell").value = item.sellPrice ?? item.sell ?? "";
    const _editSellMin = UI.el("f-sell-min");
    if (_editSellMin) _editSellMin.value = item.sellPriceMin || "";
    // Lock code and type - identifying fields
    const codeInput = UI.el("f-code");
    if (codeInput) {
      codeInput.disabled = !item.incomplete;
      codeInput.style.opacity = item.incomplete ? "" : "0.45";
      codeInput.style.cursor = item.incomplete ? "" : "not-allowed";
    }
    setAddTypeLocked(!item.incomplete && !!(item.type || item.category));
    setSaveBtnLabel("Save changes");
    const _ml2 = UI.el("form-mode-label");
    if (_ml2) {
      _ml2.hidden = false;
      _ml2.textContent = "Edit - " + (item.name || item.code);
    }
    _editOriginItemId = item.id;
    onTypeChange();
    updateProfitPreview();
    const existingPhoto = getItemPhoto(item.id);
    if (existingPhoto) applyAddFormPhotoPreview(existingPhoto);
  } catch (e) {
    console.error("[editItem]", e);
    toast("Error: " + e.message, "err");
  }
}

// ===== DASHBOARD =====
// ── Dashboard period state ──────────────────────────────────
let _dashPeriod = "today";

function dashSetPeriod(p) {
  _dashPeriod = p;
  document
    .querySelectorAll('[id^="dash-period-"]')
    .forEach((b) => b.classList.remove("active"));
  const btn = document.getElementById("dash-period-" + p);
  if (btn) btn.classList.add("active");
  renderDashboard();
}

function _dashDateRange() {
  const today = todayDateStr();
  if (_dashPeriod === "today") return { from: today, to: today };
  if (_dashPeriod === "week") return _historyFilterRange("week", today, "", "");
  if (_dashPeriod === "month")
    return _historyFilterRange("month", today, "", "");
  return { from: null, to: null };
}

function _dashPeriodLabel() {
  return (
    { today: "Today", week: "This Week", month: "This Month", all: "All Time" }[
      _dashPeriod
    ] || "Period"
  );
}

function _dashPrevDateRange() {
  const today = todayDateStr();
  if (_dashPeriod === "today") {
    const yesterday = _historyDateOffset(today, -1);
    return { from: yesterday, to: yesterday };
  }
  if (_dashPeriod === "week")
    return _historyFilterRange("prev_week", today, "", "");
  if (_dashPeriod === "month")
    return _historyFilterRange("prev_month", today, "", "");
  return { from: null, to: null };
}

function _filterSalesByRange(allSales, range) {
  if (!range || !range.from) return allSales;
  return allSales.filter((s) => {
    const date = _historySaleDate(s);
    return date && date >= range.from && date <= range.to;
  });
}

function _dashSumCard(icon, val, lbl, note, tone, navTarget) {
  const toneStyle = tone ? ` style="color:${tone};"` : "";
  const navAttr = navTarget
    ? ' class="dash-sum-card dash-sum-card-link" role="button" tabindex="0" onclick="goDashNav(\'' +
      navTarget +
      "')\" onkeydown=\"if(event.key==='Enter'||event.key===' '){event.preventDefault();goDashNav('" +
      navTarget +
      "');}\""
    : ' class="dash-sum-card"';
  return (
    "<div" +
    navAttr +
    ">" +
    '<div class="dash-sum-card-icon">' +
    icon +
    "</div>" +
    '<div class="dash-sum-card-val"' +
    toneStyle +
    ">" +
    val +
    "</div>" +
    '<div class="dash-sum-card-lbl">' +
    lbl +
    "</div>" +
    (note ? '<div class="dash-sum-card-note">' + note + "</div>" : "") +
    "</div>"
  );
}

function goDashNav(target) {
  if (target === "stock") {
    showPage("inventory");
    showInventoryTab("stock");
    return;
  }
  if (target === "wishlist") {
    showPage("inventory");
    showInventoryTab("wishlist");
    if (typeof showWishlistSection === "function") showWishlistSection("list");
    return;
  }
  if (target === "itemsSold") {
    const filterEl = document.getElementById("hist-period-filter");
    if (filterEl) filterEl.value = _dashPeriod;
    showPage("sell");
    showSalesTab("history");
  }
}
window.goDashNav = goDashNav;

async function _renderDashSummary(ctx) {
  const setEl = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  const wrap = document.getElementById("d-summary-wrap");
  if (!wrap) return;

  const {
    allSales,
    totalItems,
    totalRevenue,
    totalProfitEarned,
    totalSalesCount,
    totalPiecesSold,
    outStk,
    lowStk,
    margin,
    salesTotals,
    today,
    todayDashSales,
    todayDashProf,
    todayDashTotals,
  } = ctx;

  const periodLbl = _dashPeriodLabel();
  setEl("d-summary-period", periodLbl);
  setEl(
    "d-summary-sub",
    new Date().toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "short",
    }),
  );

  let wishCount = 0;
  try {
    if (db.objectStoreNames.contains("wishlist")) {
      wishCount = (await dbAll("wishlist")).filter(
        (w) => w.status !== "stocked",
      ).length;
    }
  } catch (_) {
    /* intentionally ignored */
  }

  let money = null;
  try {
    money = await _computeFinanceMovement();
  } catch (_) {
    /* intentionally ignored */
  }

  const dayStatus = activeDay ? activeDay.status || "OPEN" : "NONE";
  const dayOpen = dayStatus === "OPEN";
  const dayLabel = !activeDay
    ? "No day opened"
    : dayOpen
      ? "Day open"
      : "Day " + dayStatus.toLowerCase();

  const prevRange = _dashPrevDateRange();
  const prevSales = _filterSalesByRange(allSales, prevRange);
  const prevTotals = _businessDaySalesTotals(prevSales);
  const prevRev = prevTotals.revenue;
  const revenueLabel = salesTotals.unknownRevenue
    ? _unknownSalesLabel(salesTotals.unknownRevenue)
    : fmt(totalRevenue);
  const profitLabel = salesTotals.unknownProfit
    ? _unknownSalesLabel(salesTotals.unknownProfit)
    : fmt(totalProfitEarned);
  const marginLabel = margin == null ? "N/A" : margin.toFixed(1) + "%";
  let trendNote = "";
  if (
    _dashPeriod !== "all" &&
    !prevTotals.unknownRevenue &&
    !salesTotals.unknownRevenue &&
    prevRev > 0
  ) {
    const chg = ((totalRevenue - prevRev) / prevRev) * 100;
    trendNote =
      chg >= 0
        ? "↑ " + chg.toFixed(0) + "% vs prior period"
        : "↓ " + Math.abs(chg).toFixed(0) + "% vs prior period";
  } else if (
    _dashPeriod !== "all" &&
    !prevTotals.unknownRevenue &&
    !salesTotals.unknownRevenue &&
    totalRevenue > 0 &&
    prevRev === 0
  ) {
    trendNote = "Up from prior period";
  }

  const alertCount = outStk.length + lowStk.length;
  const headlineChips = [];
  if (totalItems === 0) {
    headlineChips.push({
      icon: "box-open",
      text: "Add items to start tracking",
      tone: "muted",
    });
  } else {
    if (dayOpen && _dashPeriod === "today") {
      headlineChips.push({
        icon: "circle-dot",
        text: "Day open",
        tone: "open",
      });
    } else if (activeDay) {
      headlineChips.push({
        icon: "circle-pause",
        text: dayLabel,
        tone: "muted",
      });
    }
    if (totalSalesCount > 0) {
      headlineChips.push({
        icon: "chart-line",
        text: fmtN(totalSalesCount) + " sales · " + revenueLabel,
        tone: "sales",
      });
    }
    if (alertCount > 0) {
      headlineChips.push({
        icon: "triangle-exclamation",
        text: alertCount + " stock alert" + (alertCount !== 1 ? "s" : ""),
        tone: "warn",
      });
    } else if (totalItems > 0) {
      headlineChips.push({
        icon: "circle-check",
        text: "Stock healthy",
        tone: "ok",
      });
    }
  }
  const _headlineEl = document.getElementById("d-summary-headline");
  if (_headlineEl) {
    _headlineEl.innerHTML = headlineChips
      .map(
        (c) =>
          '<span class="dash-hchip dash-hchip-' +
          c.tone +
          '"><i class="fa-solid fa-' +
          c.icon +
          '"></i>' +
          c.text +
          "</span>",
      )
      .join("");
  }

  const cards = [];
  cards.push(
    _dashSumCard(
      '<i class="fa-solid fa-chart-line" aria-hidden="true"></i>',
      revenueLabel,
      periodLbl + " revenue",
      trendNote ||
        profitLabel + " profit - " + marginLabel + " margin",
    ),
  );
  cards.push(
    _dashSumCard(
      '<i class="fa-solid fa-boxes-stacked" aria-hidden="true"></i>',
      fmtN(totalPiecesSold),
      "Items sold for this period",
      null,
      null,
      "itemsSold",
    ),
  );
  cards.push(
    _dashSumCard(
      '<i class="fa-solid fa-receipt" aria-hidden="true"></i>',
      fmtN(totalSalesCount),
      "Sales",
      totalSalesCount
        ? salesTotals.unknownRevenue
          ? "Average unavailable"
          : "Avg " + fmt(totalRevenue / totalSalesCount) + " per sale"
        : "No sales in period",
    ),
  );
  cards.push(
    _dashSumCard(
      '<i class="fa-solid fa-calendar-check" aria-hidden="true"></i>',
      dayOpen ? "Open" : activeDay ? activeDay.status : "-",
      "Business day",
      _dashPeriod === "today" && todayDashSales.length
        ? fmtN(todayDashSales.length) +
            " sales - " +
        (todayDashTotals.unknownProfit
          ? _unknownSalesLabel(todayDashTotals.unknownProfit)
          : fmt(todayDashProf)) +
            " profit today"
        : money
          ? "Available funds " + fmt(money.businessPool)
          : dayLabel,
    ),
  );
  if (wishCount > 0) {
    cards.push(
      _dashSumCard(
        '<i class="fa-solid fa-heart" aria-hidden="true"></i>',
        fmtN(wishCount),
        "Wishlist",
        wishCount +
          " item" +
          (wishCount !== 1 ? "s" : "") +
          " to stock - tap to open",
        "var(--accent)",
        "wishlist",
      ),
    );
  }
  if (alertCount > 0) {
    cards.push(
      _dashSumCard(
        '<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>',
        fmtN(alertCount) + " alerts",
        "Needs attention",
        (outStk.length ? outStk.length + " out - " : "") +
          (lowStk.length ? lowStk.length + " low" : ""),
        "var(--amber)",
        "stock",
      ),
    );
  }
  if (money && (money.businessPool || money.salesProfit)) {
    cards.push(
      _dashSumCard(
        '<i class="fa-solid fa-wallet" aria-hidden="true"></i>',
        fmt(money.businessPool),
        "TOTAL AVAILABLE FUNDS",
        "Cash + Till + Pochi + M-Pesa + Bank · not profit",
        money.businessPool >= 0 ? "var(--accent2)" : "var(--red)",
      ),
    );
  }

  const cardsEl = document.getElementById("d-summary-cards");
  if (cardsEl) cardsEl.innerHTML = cards.slice(0, 6).join("");
}

async function renderDashboard() {
  await renderPurchaseBudget();
  const setEl = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  const allItems = await dbAll("items");
  const allShoeSizes = await dbAll("shoe_sizes");
  const allSales = await dbAll("sales");
  const range = _dashDateRange();
  const today = todayDateStr();

  const sales = _filterSalesByRange(allSales, range);

  const totalItems = allItems.length;

  const periodSalesTotals = _businessDaySalesTotals(sales);
  const totalRevenue = periodSalesTotals.revenue;
  const totalProfitEarned = periodSalesTotals.profit;
  const totalPiecesSold = periodSalesTotals.itemsSold;
  const totalSalesCount = sales.length;
  const margin =
    periodSalesTotals.unknownRevenue || periodSalesTotals.unknownProfit
      ? null
      : totalRevenue > 0
        ? (totalProfitEarned / totalRevenue) * 100
        : 0;
  const avgSale = totalSalesCount > 0 ? totalRevenue / totalSalesCount : 0;

  const itemQuantities = await Promise.all(
    allItems.map((item) => displayStockQty(item)),
  );
  const outStk = allItems.filter(
    (item, index) =>
      !itemMatchesTrackingFilter(item, "record", allShoeSizes) &&
      itemQuantities[index] <= 0,
  );
  const lowStk = allItems.filter(
    (item, index) =>
      !itemMatchesTrackingFilter(item, "record", allShoeSizes) &&
      itemQuantities[index] > 0 &&
      itemQuantities[index] <= LOW_STOCK_LEVEL,
  );
  const todayDashSales = allSales.filter(
    (s) => (s.businessDate || (s.date || "").split("T")[0]) === today,
  );
  const todayDashTotals = _businessDaySalesTotals(todayDashSales);
  const todayDashProf = todayDashTotals.profit;

  await _renderDashSummary({
    allSales,
    totalItems,
    totalRevenue,
    totalProfitEarned,
    totalSalesCount,
    totalPiecesSold,
    outStk,
    lowStk,
    margin,
    salesTotals: periodSalesTotals,
    today,
    todayDashSales,
    todayDashProf,
    todayDashTotals,
  });

  // ── 7-day sparkline ───────────────────────────────────────
  const sparkWrap = document.getElementById("d-sparkline-wrap");
  const sparkEl = document.getElementById("d-sparkline");
  const sparkLbls = document.getElementById("d-sparkline-labels");
  if (sparkWrap && sparkEl) {
    const businessToday = todayDateStr();
    const [businessYear, businessMonth, businessDay] = businessToday
      .split("-")
      .map(Number);
    const days7 = Array.from({ length: 7 }, (_, i) => {
      const date = new Date(
        Date.UTC(businessYear, businessMonth - 1, businessDay - (6 - i)),
      );
      return date.toISOString().slice(0, 10);
    });
    const dailySalesTotals = days7.map((date) =>
      _businessDaySalesTotals(
        allSales.filter(
          (sale) =>
            (sale.businessDate || (sale.date || "").split("T")[0]) === date,
        ),
      ),
    );
    const dayRevs = dailySalesTotals.map((totals) => totals.revenue);
    const sparkIncomplete = dailySalesTotals.some(
      (totals) => totals.unknownRevenue > 0,
    );
    const hasData = dayRevs.some((v) => v > 0);
    sparkWrap.style.display = hasData ? "" : "none";
    if (hasData) {
      const maxRev = Math.max(...dayRevs, 1);
      const weekTotal = dayRevs.reduce((s, v) => s + v, 0);
      setEl(
        "d-spark-total",
        fmt(weekTotal) + (sparkIncomplete ? " (partial)" : ""),
      );
      sparkEl.innerHTML = dayRevs
        .map((v, i) => {
          const h = Math.max(3, Math.round((v / maxRev) * 44));
          const isToday = days7[i] === today;
          return `<div style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:48px;">
          <div title="${fmt(v)}" style="width:100%;background:${isToday ? "var(--accent2)" : "var(--accent)"};border-radius:3px 3px 0 0;height:${h}px;opacity:${v > 0 ? 1 : 0.2};"></div>
        </div>`;
        })
        .join("");
      if (sparkLbls)
        sparkLbls.innerHTML = days7
          .map(
            (d, i) =>
              `<div style="flex:1;text-align:center;font-size:9px;color:var(--muted);font-weight:${days7[i] === today ? 800 : 600};">${new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { timeZone: "Africa/Nairobi", weekday: "short" }).slice(0, 2)}</div>`,
          )
          .join("");
    }
  }
}

// renderSummary removed - content merged into renderDashboard
function renderSummary() {
  renderDashboard();
}

// ===== HEADER =====
function updateHeader() {
  // header simplified - no counts displayed
}

// ===== CURRENCY (fixed KES) =====
function updateCurrencyUI() {
  const bp = document.getElementById("bp-cur");
  if (bp) bp.textContent = currency;
  const sp = document.getElementById("sp-cur");
  if (sp) sp.textContent = currency;
  const buyEl = document.getElementById("f-buy");
  const sellEl = document.getElementById("f-sell");
  const sellMinEl = document.getElementById("f-sell-min");
  if (buyEl) buyEl.placeholder = "Buy price? *";
  if (sellEl) sellEl.placeholder = "Sell max?";
  if (sellMinEl) sellMinEl.placeholder = "Sell min?";
  const shBuy = document.getElementById("shoe-shared-buy");
  const shSell = document.getElementById("shoe-shared-sell");
  if (shBuy) shBuy.placeholder = "Buy (" + currency + ") *";
  if (shSell) shSell.placeholder = "Sell (" + currency + ") *";
  const sc = document.getElementById("splash-cur");
  if (sc) sc.textContent = currency;
}

// ===== SPLASH =====
const MOTIVATION_KEY = "mgs_sale_motivations";
const MOTIVATION_STATE_KEY = "mgs_sale_motivation_state";
const MOTIVATION_CATEGORIES = [
  "Keep Going",
  "Customer Relationships",
  "Save Money",
  "Stock Well",
  "Stay Safe",
];
const DEFAULT_SALE_MOTIVATIONS = [
  "Keep Going: Keep moving forward - every sale, every effort, and every small step builds momentum toward lasting success. Persistence is the bridge between today's grind and tomorrow's achievement.",
  "Keep Going: Progress may feel slow, but consistency compounds into greatness. Stay focused, keep pushing, and remember: resilience always pays off in business and in life.",
  "Customer Relationships: Customers are the heartbeat of your business. Treat them with care, build trust, and nurture loyalty - because strong relationships create repeat sales and long-term growth.",
  "Customer Relationships: Every interaction matters. A smile, respect, and genuine service turn one-time buyers into lifelong partners who spread your reputation far beyond your store.",
  "Save Money: Saving today secures tomorrow. Every coin saved strengthens your margins, protects against tough times, and builds the foundation for future expansion.",
  "Save Money: Discipline in spending is silent profit. Cut waste, not quality, and watch your savings grow into resilience and opportunity.",
  "Stock Well: Smart stock management is smart business. Balanced inventory keeps customers satisfied, prevents shortages, and ensures cash flow remains steady.",
  "Stock Well: Stock wisely - quality over quantity. Organized shelves and planned supply make your store reliable, trusted, and ready for every customer need.",
  "Stay Safe: Safety first, always. Protect yourself, your team, and your customers - because a safe business is a sustainable business.",
  "Stay Safe: Secure today to succeed tomorrow. Safety builds confidence, ensures continuity, and keeps your dream alive through every challenge.",
];

function getMotivationMessages() {
  let saved = [];
  try {
    saved = JSON.parse(localStorage.getItem(MOTIVATION_KEY) || "[]");
  } catch (_) {}
  if (!Array.isArray(saved) || !saved.length) {
    saved = DEFAULT_SALE_MOTIVATIONS.map((text, index) => {
      const split = text.indexOf(": ");
      return {
        id: "default_" + index,
        category: split > 0 ? text.slice(0, split) : "Keep Going",
        text: split > 0 ? text.slice(split + 2) : text,
        builtIn: true,
      };
    });
    localStorage.setItem(MOTIVATION_KEY, JSON.stringify(saved));
  }
  return saved.filter(
    (m) =>
      m &&
      MOTIVATION_CATEGORIES.includes(m.category) &&
      String(m.text || "").trim(),
  );
}

function saveMotivationMessages(messages) {
  localStorage.setItem(MOTIVATION_KEY, JSON.stringify(messages));
}

function addMotivationMessage() {
  const category = document.getElementById("motivation-category")?.value || "";
  const input = document.getElementById("motivation-message");
  const text = (input?.value || "").trim();
  if (!text) return Validate.fail("Enter a message", "motivation-message");
  const messages = getMotivationMessages();
  messages.push({
    id: "custom_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7),
    category,
    text,
    builtIn: false,
  });
  saveMotivationMessages(messages);
  if (input) input.value = "";
  renderMotivationSettings();
  toast("Motivation message added", "ok");
}
window.addMotivationMessage = addMotivationMessage;

function removeMotivationMessage(id) {
  const messages = getMotivationMessages();
  if (messages.length <= 1)
    return toast("Keep at least one motivation message", "err");
  saveMotivationMessages(messages.filter((m) => m.id !== id));
  renderMotivationSettings();
  toast("Motivation message removed", "ok");
}
window.removeMotivationMessage = removeMotivationMessage;

function renderMotivationSettings() {
  const list = document.getElementById("motivation-message-list");
  if (!list) return;
  const messages = getMotivationMessages();
  const count = document.getElementById("motivation-message-count");
  if (count)
    count.textContent =
      messages.length + (messages.length === 1 ? " message" : " messages");
  list.innerHTML = MOTIVATION_CATEGORIES.map((category) => {
    const categoryMessages = messages.filter((m) => m.category === category);
    if (!categoryMessages.length) return "";
    return (
      '<div class="motivation-category-group">' +
      '<div class="motivation-category-heading">' +
      escapeHtml(category) +
      "<span>" +
      categoryMessages.length +
      "</span></div>" +
      categoryMessages
        .map(
          (m) =>
            '<div class="motivation-message-item">' +
            '<div class="motivation-message-text">' +
            escapeHtml(m.text) +
            "</div>" +
            '<button type="button" class="motivation-delete-btn" onclick="removeMotivationMessage(\'' +
            escapeHtml(m.id) +
            '\')" aria-label="Remove message" title="Remove message"><i class="fa-solid fa-trash"></i></button>' +
            "</div>",
        )
        .join("") +
      "</div>"
    );
  }).join("");
}

function showSplash(name, sell, profit, persist) {
  const splash = document.getElementById("splash");
  splash.classList.toggle("splash-sale-success", !!persist);
  const circle = document.getElementById("splash-circle");
  const tick = document.getElementById("splash-tick");
  const msg = document.getElementById("splash-msg");
  const sub = document.getElementById("splash-sub");
  const profitWrap = document.getElementById("splash-profit-wrap");
  const profitVal = document.getElementById("splash-val");
  const motivation = document.getElementById("splash-motivation");
  const closeBtn = document.querySelector(".splash-close");
  const saleActions = document.getElementById("splash-sale-actions");

  msg.textContent = "Item Saved!";
  const profitLabel = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  if (profitLabel) profitLabel.textContent = "Selling Price";
  if (closeBtn) closeBtn.style.display = persist ? "block" : "none";
  if (saleActions) saleActions.hidden = !persist;
  sub.textContent = name;
  profitVal.textContent = fmtN(sell);
  // Show profit insight in splash
  const profitLine = document.getElementById("splash-profit-insight");
  if (profitLine) {
    profitLine.textContent =
      "Profit: " +
      (profit >= 0 ? "+" : "") +
      fmt(profit) +
      " (" +
      (sell > 0 ? ((profit / sell) * 100).toFixed(0) : 0) +
      "%)";
    profitLine.style.color = profit >= 0 ? "var(--green)" : "var(--red)";
  }
  profitWrap.style.display = sell > 0 ? "block" : "none";
  if (motivation) {
    motivation.textContent = "";
    motivation.style.display = "none";
  }

  circle.style.transform = "scale(0)";
  tick.style.strokeDashoffset = "65";
  msg.style.opacity = "0";
  sub.style.opacity = "0";
  profitWrap.style.opacity = "0";
  splash.style.opacity = "1";
  splash.style.transition = "";
  splash.style.display = "flex";

  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      circle.style.transform = "scale(1)";
      tick.style.strokeDashoffset = "0";
      msg.style.opacity = "1";
      sub.style.opacity = "1";
      profitWrap.style.opacity = "1";
    }),
  );

  if (persist) return;
  setTimeout(() => {
    splash.style.opacity = "0";
    splash.style.transition = "opacity 0.35s ease";
    setTimeout(() => {
      splash.style.display = "none";
    }, 350);
  }, 2200);
}

function closeSuccessSplash() {
  const splash = document.getElementById("splash");
  if (!splash) return;
  splash.style.opacity = "0";
  splash.style.transition = "opacity 0.25s ease";
  setTimeout(() => {
    splash.style.display = "none";
    splash.style.transition = "";
    splash.classList.remove("splash-sale-success");
  }, 250);
}
window.closeSuccessSplash = closeSuccessSplash;

// ===== EXPORT =====

function addSyncLog() {} // bell removed

function toggleNotifPanel() {
  const p = document.getElementById("notif-panel");
  const b = document.getElementById("notif-backdrop");
  if (!p) return;
  const open = p.style.display !== "none";
  p.style.display = open ? "none" : "block";
  if (b) b.style.display = open ? "none" : "block";
}
function clearNotifs() {
  const l = document.getElementById("notif-list");
  if (l)
    l.innerHTML =
      '<div style="color:var(--muted);font-size:13px;padding:8px;">No events yet</div>';
}
function addNotif(msg) {
  const l = document.getElementById("notif-list");
  if (!l) return;
  const e = document.createElement("div");
  e.style.cssText =
    "padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;";
  e.textContent =
    new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }) +
    " " +
    msg;
  l.insertBefore(e, l.firstChild);
}

const BUNDLED_PLUGIN_CATALOG = Object.freeze([
  Object.freeze({
    id: "sync-ui",
    name: "Sync & Connection UI",
    version: "1.0.0",
    description:
      "Connection health, synchronization progress, queue counts, and event history.",
  }),
  Object.freeze({
    id: "duplicate-management",
    name: "Duplicate Manager",
    version: "1.2",
    description:
      "Find, explain, review, and safely resolve duplicate records and unlinked references.",
  }),
]);
const DEFAULT_INSTALLED_PLUGIN_IDS = Object.freeze([
  "sync-ui",
  "duplicate-management",
]);
let _pluginSettingsError = null;
let _syncPluginLoadError = null;
let _lastPluginFirebaseStatus = null;
let _lastSuccessfulSyncAt = 0;
let _syncProgressClearTimer = null;
try {
  const savedLastSuccess = Number(
    localStorage.getItem(KEY_SYNC_LAST_SUCCESS) || 0,
  );
  if (Number.isFinite(savedLastSuccess)) _lastSuccessfulSyncAt = savedLastSuccess;
} catch (error) {
  console.warn("[SYNC] Could not read the last successful sync time:", error);
}
const _globalSyncBarState = {
  network: navigator.onLine ? "online" : "offline",
  connection: "connecting",
  operation: "idle",
  message: "",
  connectionMessage: "",
  progress: { percent: undefined, processed: 0, total: 0, stage: "Idle" },
  counts: { pendingUploads: 0, pendingDownloads: 0, failed: 0 },
  lastSuccessfulSync: _lastSuccessfulSyncAt,
};

function _readInstalledPluginIds() {
  try {
    const raw = localStorage.getItem(KEY_INSTALLED_PLUGINS);
    _pluginSettingsError = null;
    if (raw === null) return [...DEFAULT_INSTALLED_PLUGIN_IDS];
    const installed = JSON.parse(raw);
    if (!Array.isArray(installed))
      throw new Error("Installed plugin settings must be a list.");
    return [
      ...new Set(
        installed.filter((id) =>
          BUNDLED_PLUGIN_CATALOG.some((plugin) => plugin.id === id),
        ),
      ),
    ];
  } catch (error) {
    _pluginSettingsError = error;
    console.error("[PLUGINS] Unable to read installed plugin settings:", error);
    return [];
  }
}

let _duplicateManagerInitialized = false;
let _duplicateScanController = null;
async function _migrateLegacyDuplicateRecords() {
  const marker = "duplicate-manager:legacy-migration:v1";
  if ((await dbGet("sync_meta", marker))?.done) return;
  const reviews = db.objectStoreNames.contains("duplicate_reviews")
    ? await dbAll("duplicate_reviews")
    : [];
  const events = db.objectStoreNames.contains("duplicate_review_events")
    ? await dbAll("duplicate_review_events")
    : [];
  for (const review of reviews) {
    const group = {
      ...review,
      id: review.groupKey,
      key: review.groupKey,
      entity: "items",
      source: "legacy",
    };
    await dbPut("dup_groups", group);
    for (const task of review.tasks || []) {
      const migratedTask = { ...task, groupKey: review.groupKey };
      await dbPut("dup_tasks", migratedTask);
      await _queueSync("dup_tasks", migratedTask);
    }
    await _queueSync("dup_groups", group);
  }
  for (const event of events) {
    const decision = {
      ...event,
      operationId: event.id,
      deviceId: _syncClient(),
      user: event.actor || "system",
      reason: event.details || "",
      records: event.items || [],
    };
    await dbPut("dup_decisions", decision);
    await dbPut("dup_audit", decision);
    await _queueSync("dup_decisions", decision);
    await _queueSync("dup_audit", decision);
  }
  await dbPut("sync_meta", { key: marker, done: true, at: new Date().toISOString() });
}

async function openDuplicateManagerFromChip() {
  try {
    await window.DuplicateManager.open({ entity: "items" });
  } catch (error) {
    console.error("[Duplicate Manager] could not open review:", error);
    toast("Could not open duplicate review: " + error.message, "err");
  }
}

function _duplicateManagerDefaultSettings() {
  return {
    batchSize: 500,
    incrementalMinutes: 30,
    thresholds: { veryHigh: 95, high: 85, medium: 70, low: 50 },
    weights: { code: 35, name: 30, price: 15, variant: 10, type: 5, notes: 5 },
    genericNames: ["shoes", "the", "new", "product"],
    abbreviations: { watts: "watt", tiers: "tier" },
    synonyms: [],
    colours: [
      "black", "white", "red", "brown", "blue", "green",
      "yellow", "pink", "grey", "gray", "purple", "orange",
    ],
    showLowConfidence: false,
  };
}

async function loadDuplicateManagerSettings(isOpen) {
  if (!isOpen) return;
  const manager = window.DuplicateManager;
  if (currentUser?.role !== "super") {
    toast("Only an administrator can change duplicate settings.", "err");
    const panel = document.getElementById("duplicate-manager-settings-panel");
    if (panel) panel.open = false;
    return;
  }
  if (!manager?.active) {
    toast("Enable Duplicate Manager to change scan settings.", "err");
    const panel = document.getElementById("duplicate-manager-settings-panel");
    if (panel) panel.open = false;
    return;
  }
  try {
    const settings = await manager.getSettings("products");
    const values = {
      "duplicate-setting-batch-size": settings.batchSize,
      "duplicate-setting-interval": settings.incrementalMinutes,
      "duplicate-setting-low": settings.thresholds.low,
      "duplicate-setting-medium": settings.thresholds.medium,
      "duplicate-setting-high": settings.thresholds.high,
      "duplicate-setting-very-high": settings.thresholds.veryHigh,
      "duplicate-setting-weight-code": settings.weights.code,
      "duplicate-setting-weight-name": settings.weights.name,
      "duplicate-setting-weight-price": settings.weights.price,
      "duplicate-setting-weight-variant": settings.weights.variant,
      "duplicate-setting-weight-type": settings.weights.type,
      "duplicate-setting-weight-notes": settings.weights.notes,
      "duplicate-setting-generic-names": settings.genericNames.join(", "),
      "duplicate-setting-abbreviations": Object.entries(settings.abbreviations)
        .map(([word, canonical]) => word + "=" + canonical)
        .join(", "),
      "duplicate-setting-synonyms": (settings.synonyms || [])
        .map((pair) => pair[0] + "=" + pair[1])
        .join(", "),
      "duplicate-setting-colours": settings.colours.join(", "),
    };
    for (const [id, value] of Object.entries(values)) {
      const input = document.getElementById(id);
      if (input) input.value = value;
    }
    const showLow = document.getElementById("duplicate-setting-show-low");
    if (showLow) showLow.checked = !!settings.showLowConfidence;
  } catch (error) {
    console.error("[Duplicate Manager] could not load settings:", error);
    toast("Could not load duplicate settings: " + error.message, "err");
  }
}

function _duplicateManagerParseAbbreviations(value) {
  const abbreviations = {};
  for (const entry of String(value || "").split(",")) {
    if (!entry.trim()) continue;
    const parts = entry.split("=").map((part) => part.trim().toLowerCase());
    if (parts.length !== 2 || !parts[0] || !parts[1])
      throw new Error("Enter abbreviations as word=canonical.");
    abbreviations[parts[0]] = parts[1];
  }
  return abbreviations;
}

function _duplicateManagerParseSynonyms(value) {
  const synonyms = [];
  for (const entry of String(value || "").split(",")) {
    if (!entry.trim()) continue;
    const parts = entry.split("=").map((part) => part.trim().toLowerCase());
    if (
      parts.length !== 2 ||
      !parts[0] ||
      !parts[1] ||
      parts[0] === parts[1]
    )
      throw new Error("Enter synonyms as word=word.");
    synonyms.push(parts);
  }
  return synonyms;
}

async function _saveDuplicateManagerSettings(settings) {
  const manager = window.DuplicateManager;
  if (!manager?.active) throw new Error("Duplicate Manager is disabled.");
  if (_duplicateScanController)
    throw new Error("Wait for the current duplicate scan to finish.");
  await manager.saveSettings("products", settings);
  await renderDuplicateReviewPage();
}

async function saveDuplicateManagerSettings(event) {
  event.preventDefault();
  const number = (id) => Number(document.getElementById(id)?.value);
  try {
    await _saveDuplicateManagerSettings({
      batchSize: number("duplicate-setting-batch-size"),
      incrementalMinutes: number("duplicate-setting-interval"),
      thresholds: {
        low: number("duplicate-setting-low"),
        medium: number("duplicate-setting-medium"),
        high: number("duplicate-setting-high"),
        veryHigh: number("duplicate-setting-very-high"),
      },
      weights: {
        code: number("duplicate-setting-weight-code"),
        name: number("duplicate-setting-weight-name"),
        price: number("duplicate-setting-weight-price"),
        variant: number("duplicate-setting-weight-variant"),
        type: number("duplicate-setting-weight-type"),
        notes: number("duplicate-setting-weight-notes"),
      },
      genericNames: document
        .getElementById("duplicate-setting-generic-names")
        .value.split(",")
        .map((word) => word.trim())
        .filter(Boolean),
      abbreviations: _duplicateManagerParseAbbreviations(
        document.getElementById("duplicate-setting-abbreviations").value,
      ),
      synonyms: _duplicateManagerParseSynonyms(
        document.getElementById("duplicate-setting-synonyms").value,
      ),
      colours: document
        .getElementById("duplicate-setting-colours")
        .value.split(",")
        .map((colour) => colour.trim().toLowerCase())
        .filter(Boolean),
      showLowConfidence: document.getElementById("duplicate-setting-show-low").checked,
    });
    toast("Duplicate settings saved and scan completed.", "ok");
  } catch (error) {
    console.error("[Duplicate Manager] could not save settings:", error);
    toast("Could not save duplicate settings: " + error.message, "err");
  }
}

async function restoreDuplicateManagerDefaults() {
  const defaults = _duplicateManagerDefaultSettings();
  try {
    await _saveDuplicateManagerSettings(defaults);
    await loadDuplicateManagerSettings(true);
    toast("Default duplicate settings restored.", "ok");
  } catch (error) {
    console.error("[Duplicate Manager] could not restore settings:", error);
    toast("Could not restore duplicate settings: " + error.message, "err");
  }
}

async function runDuplicateManagerScan() {
  const manager = window.DuplicateManager;
  const button = document.getElementById("duplicate-manager-scan-button");
  const progress = document.getElementById("duplicate-manager-progress");
  if (_duplicateScanController) {
    _duplicateScanController.abort();
    return;
  }
  if (!manager?.active) {
    toast("Duplicate Manager is disabled. Enable it in Settings → Sync & Plugins.", "err");
    return;
  }
  if (typeof window.getSyncReport !== "function") {
    toast("Sync status is unavailable. Try again after the app finishes loading.", "err");
    return;
  }
  const syncReport = await window.getSyncReport();
  if (syncReport.busy) {
    if (progress) progress.textContent = "Wait for synchronization to finish before scanning.";
    toast("Duplicate scan is unavailable while synchronization is running.", "err");
    return;
  }
  const controller = new AbortController();
  _duplicateScanController = controller;
  if (button) {
    button.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i> Cancel scan';
    button.setAttribute("aria-label", "Cancel duplicate scan");
  }
  if (progress) progress.textContent = "Preparing duplicate scan…";
  try {
    const result = await manager.fullScan({
      source: "manual",
      signal: controller.signal,
      onProgress: (done, total) => {
        if (progress)
          progress.textContent =
            total > 0
              ? "Scanning " + fmtN(done) + " of " + fmtN(total) + " products…"
              : "Preparing duplicate scan…";
      },
    });
    await renderDuplicateReviewPage();
    if (progress)
      progress.textContent =
        "Scanned " + fmtN(result.scanned) + " records. " +
        result.products.length + " product matches and " +
        result.unlinked.length + " unlinked suggestions found.";
  } catch (error) {
    if (error.name === "AbortError") {
      if (progress) progress.textContent = "Duplicate scan cancelled.";
      return;
    }
    console.error("[Duplicate Manager] manual scan failed:", error);
    if (progress) progress.textContent = "Scan failed: " + error.message;
    toast("Duplicate scan failed: " + error.message, "err");
  } finally {
    _duplicateScanController = null;
    if (button) {
      button.innerHTML = '<i class="fa-solid fa-arrows-rotate" aria-hidden="true"></i> Scan now';
      button.setAttribute("aria-label", "Scan for duplicate records");
    }
  }
}

async function initializeDuplicateManager() {
  const manager = window.DuplicateManager;
  if (!manager) throw new Error("Duplicate Manager scripts are unavailable.");
  await manager.init({
    dbAll,
    dbGet,
    dbPut,
    dbDelete,
    hasStore: (store) => db.objectStoreNames.contains(store),
    queueSync: (store, record, operation) => _queueSync(store, record, operation),
    queueSyncUnlocked: (store, record, operation) =>
      _queueSyncUnlocked(store, record, operation),
    withSyncLock: (operation) => _withSyncLock(operation),
    withSyncWritesSuppressed: async (operation) => {
      _syncWriteContext++;
      try {
        return await operation();
      } finally {
        _syncWriteContext--;
      }
    },
    createId: () => _syncUuid(),
    currentUser: () => currentUser?.username || "system",
    deviceId: () => _syncClient(),
    ensureItemFbId: (item) => window.ensureItemFbId(item),
    readableStockQty: (item, sizeId = null) =>
      readableStockQty(item, sizeId),
    createMergeStockMove: ({
      itemId,
      sizeId = null,
      delta,
      refId,
      actor,
    }) => {
      const id = _stockMoveId({ reason: "merge", refId, itemId, sizeId });
      return {
        id,
        itemId: String(itemId),
        sizeId: sizeId == null ? null : String(sizeId),
        delta: Number(delta),
        reason: "merge",
        refId: String(refId),
        actor: String(actor || _syncClient()),
        source: "duplicate-manager",
        createdAt: new Date().toISOString(),
        _hlc: _nextHlc(),
        _serverUpdatedAt: new Date().toISOString(),
        fbId: id,
      };
    },
    createStockMoveRecord: ({
      itemId,
      sizeId = null,
      delta,
      reason,
      refId,
      actor,
    }) => {
      const id = _stockMoveId({ reason, refId, itemId, sizeId });
      return {
        id,
        itemId: String(itemId),
        sizeId: sizeId == null ? null : String(sizeId),
        delta: Number(delta),
        reason: String(reason),
        refId: String(refId),
        actor: String(actor || _syncClient()),
        source: "duplicate-manager",
        createdAt: new Date().toISOString(),
        _hlc: _nextHlc(),
        _serverUpdatedAt: new Date().toISOString(),
        fbId: id,
      };
    },
    claimResolution: (groupKey, resolution) =>
      window.claimDuplicateResolution(groupKey, resolution),
    scheduleSync: (delay) => scheduleSync(delay),
    requestBackgroundSync: () => requestFirebaseBackgroundSync(),
    readUnresolvedReferences: () =>
      typeof window._readUnresolvedReferences === "function"
        ? window._readUnresolvedReferences()
        : Promise.resolve([]),
    isSyncBusy: async () => {
      const report = await window.getSyncReport();
      return !!report.busy;
    },
    getSettings: (entity) => manager.getSettings(entity),
    can: (permission) => {
      if (permission === "view" || permission === "review")
        return !!currentUser;
      if (
        permission === "edit" ||
        permission === "merge" ||
        permission === "link" ||
        permission === "archive"
      )
        return currentUser?.role === "super";
      return currentUser?.role === "super";
    },
    openRecord: async (entity, id, fields) => {
      if (entity !== "items") throw new Error("This record type cannot be opened here.");
      await openSheet(Number(id));
      (fields || []).forEach((field) => {
        const element = document.getElementById(
          { name: "f-name", code: "f-code", category: "f-type", buyPrice: "f-buy", sellPrice: "f-sell", variant: "f-size" }[field],
        );
        if (element) element.classList.add("duplicate-task-field-highlight");
      });
    },
    notify: () => refreshDuplicateTaskNotifications(),
    openManager: () => {
      showPage("list");
      showInventoryTab("duplicates");
    },
  });
  if (!_duplicateManagerInitialized) {
    await _migrateLegacyDuplicateRecords();
    _duplicateManagerInitialized = true;
  }
  if (_readInstalledPluginIds().includes("duplicate-management"))
    manager.activate();
  else manager.deactivate();
  return true;
}

function _relativeSyncTime(timestamp) {
  const elapsedMinutes = Math.floor((Date.now() - timestamp) / 60000);
  if (elapsedMinutes < 1) return "just now";
  if (elapsedMinutes < 60) return elapsedMinutes + " min ago";
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return elapsedHours + " hr ago";
  return Math.floor(elapsedHours / 24) + " days ago";
}

function _renderGlobalSyncStatus() {
  const bar = document.getElementById("sync-status-bar");
  if (!bar) return;

  const state = _globalSyncBarState;
  const pendingUploads = Number(state.counts.pendingUploads) || 0;
  const pendingDownloads = Number(state.counts.pendingDownloads) || 0;
  const pending = pendingUploads + pendingDownloads;
  const failed = Number(state.counts.failed) || 0;
  const total = Number(state.progress.total) || 0;
  const processed = Number(state.progress.processed) || 0;
  const hasProgress = total > 0;
  const operation = state.operation;
  const operationTitles = {
    downloading: "Downloading data ↓",
    uploading: "Uploading changes ↑",
    processing: "Synchronizing",
    preparing: "Synchronizing",
    completed: "Complete",
    checking: "Checking connection…",
    authenticating: "Checking sync access",
    verifying: "Verifying synchronization",
    retrying: "Retrying synchronization",
    paused: "Synchronization paused",
  };
  const activeOperation = [
    "downloading",
    "uploading",
    "processing",
    "preparing",
    "checking",
    "authenticating",
    "verifying",
    "retrying",
  ].includes(operation);

  let title = "Checking connection…";
  let detail = state.connectionMessage || state.message;
  let statusKey = "checking";
  if (state.network === "offline") {
    title = "Working locally";
    statusKey = "offline";
    detail =
      pending > 0
        ? pending + " changes saved locally and waiting to sync"
        : "Offline · changes remain available on this device";
  } else if (state.connection === "disabled") {
    title = "Local only";
    statusKey = "local-only";
    detail = "Cloud sync is disabled in this environment";
  } else if (state.connection === "error" || operation === "failed") {
    title = "Sync Error";
    statusKey = "error";
    detail =
      (state.message || state.connectionMessage || "Synchronization failed") +
      (failed > 0 ? " · " + failed + " items failed" : "");
  } else if (operation === "completed") {
    title = "Sync completed successfully";
    statusKey = "completed";
    detail = state.message || "All changes updated";
  } else if (activeOperation) {
    title = operationTitles[operation] || "Synchronizing";
    statusKey =
      operation === "preparing" || operation === "processing"
        ? "synchronizing"
        : operation;
    detail = hasProgress
      ? processed +
        " of " +
        total +
        " items · " +
        Math.max(total - processed, 0) +
        " remaining"
      : state.message || state.progress.stage || "";
  } else if (operation === "paused") {
    title = "Synchronization paused";
    statusKey = "paused";
  } else if (state.connection === "connecting") {
    title = "Checking connection…";
    statusKey = "checking";
  } else if (pending > 0) {
    title = pending + " changes pending";
    statusKey = "pending";
    detail = state.message || "Waiting to sync";
  } else if (state.connection === "connected") {
    title = state.lastSuccessfulSync ? "All changes synced" : "Connected";
    statusKey = state.lastSuccessfulSync ? "synced" : "connected";
    detail = state.lastSuccessfulSync
      ? "No pending changes"
      : "Firebase is reachable; sync completion is not yet confirmed";
  } else {
    title = state.connectionMessage || "Sync status unavailable";
  }

  const icons = {
    checking: "fa-circle-notch",
    completed: "fa-circle-check",
    downloading: "fa-cloud-arrow-down",
    error: "fa-triangle-exclamation",
    "local-only": "fa-cloud",
    offline: "fa-wifi",
    pending: "fa-clock",
    paused: "fa-circle-pause",
    retrying: "fa-arrows-rotate",
    synchronizing: "fa-arrows-rotate",
    synced: "fa-circle-check",
    uploading: "fa-cloud-arrow-up",
    verifying: "fa-shield",
    authenticating: "fa-key",
  };
  const networkLabel = state.network === "offline" ? "Offline" : "Online";
  bar.dataset.network = state.network;
  bar.dataset.connection = state.connection;
  bar.dataset.operation = operation;
  bar.dataset.state = statusKey;
  document.getElementById("sync-status-network").textContent = networkLabel;
  document.getElementById("sync-status-title").textContent = title;
  document.getElementById("sync-status-detail").textContent = detail;
  const icon = document.getElementById("sync-status-icon");
  icon.className =
    "fa-solid " + (icons[statusKey] || "fa-circle-info") + " global-sync-icon";

  const progress = document.getElementById("sync-status-progress");
  const progressOperation = document.getElementById("sync-status-operation");
  const progressPercent = document.getElementById("sync-status-percent");
  const progressTrack = document.getElementById("sync-status-progress-track");
  const progressFill = document.getElementById("sync-status-progress-fill");
  const activeProgress = [
    "downloading",
    "uploading",
    "processing",
    "preparing",
  ].includes(operation);
  const completedProgress = operation === "completed" && hasProgress;
  progress.hidden =
    !(activeProgress || completedProgress) ||
    state.network === "offline" ||
    ["disabled", "error"].includes(state.connection);
  if (progressTrack) progressTrack.hidden = progress.hidden;
  if (progress.hidden === false) {
    const reportedPercent = Number(state.progress.percent);
    const percent = hasProgress
      ? Number.isFinite(reportedPercent)
        ? Math.max(0, Math.min(100, reportedPercent))
        : Math.max(0, Math.min(100, Math.round((processed / total) * 100)))
      : 0;
    progressOperation.textContent =
      hasProgress
        ? operationTitles[operation] || "Synchronizing"
        : "Preparing";
    progressPercent.textContent = percent + "%";
    progressPercent.setAttribute(
      "aria-label",
      hasProgress
        ? percent + " percent complete"
        : "0 percent complete; preparing synchronization",
    );
    progress.dataset.percent = String(percent);
    if (progressTrack) {
      progressTrack.dataset.indeterminate = String(!hasProgress);
      progressTrack.setAttribute("aria-valuenow", String(percent));
      progressTrack.setAttribute(
        "aria-valuetext",
        hasProgress ? percent + "% complete" : "Preparing synchronization",
      );
    }
    if (progressFill)
      progressFill.style.width = hasProgress ? percent + "%" : "28%";
    progress.title = hasProgress
      ? processed +
        " of " +
        total +
        " items · " +
        Math.max(total - processed, 0) +
        " remaining"
      : "Preparing synchronization; progress updates when the item count is known.";
  }

  const pendingElement = document.getElementById("sync-status-pending");
  pendingElement.hidden = pending < 1;
  pendingElement.textContent = pending + " pending";

  const lastSyncElement = document.getElementById("sync-status-last");
  lastSyncElement.hidden = !state.lastSuccessfulSync;
  lastSyncElement.textContent = state.lastSuccessfulSync
    ? "Last synced: " + _relativeSyncTime(state.lastSuccessfulSync)
    : "";
  const accessibleSummary = [
    networkLabel,
    title,
    detail,
    pending > 0 ? pending + " pending changes" : "",
    state.lastSuccessfulSync
      ? "Last synced " + _relativeSyncTime(state.lastSuccessfulSync)
      : "",
  ]
    .filter(Boolean)
    .join(". ");
  bar.setAttribute(
    "aria-label",
    accessibleSummary + ". Open the Sync & Plugins page.",
  );
}

function _publishSyncPluginState(detail = {}) {
  _globalSyncBarState.network = navigator.onLine ? "online" : "offline";
  if (detail.connection) _globalSyncBarState.connection = detail.connection;
  if (detail.operation) _globalSyncBarState.operation = detail.operation;
  if (detail.message !== undefined)
    _globalSyncBarState.message = detail.message;
  if (detail.connectionMessage !== undefined)
    _globalSyncBarState.connectionMessage = detail.connectionMessage;
  if (detail.progress) {
    _globalSyncBarState.progress = {
      ..._globalSyncBarState.progress,
      ...detail.progress,
    };
  }
  if (detail.counts) {
    _globalSyncBarState.counts = {
      ..._globalSyncBarState.counts,
      ...detail.counts,
    };
  }
  if (detail.operation === "completed") {
    _globalSyncBarState.lastSuccessfulSync = Date.now();
    try {
      localStorage.setItem(
        KEY_SYNC_LAST_SUCCESS,
        String(_globalSyncBarState.lastSuccessfulSync),
      );
    } catch (error) {
      console.warn("[SYNC] Could not save the last successful sync time:", error);
    }
  }
  if (
    typeof _syncState !== "undefined" &&
    _syncState.lastSuccessAt > _globalSyncBarState.lastSuccessfulSync
  ) {
    _globalSyncBarState.lastSuccessfulSync = _syncState.lastSuccessAt;
    try {
      localStorage.setItem(
        KEY_SYNC_LAST_SUCCESS,
        String(_globalSyncBarState.lastSuccessfulSync),
      );
    } catch (error) {
      console.warn("[SYNC] Could not save the last successful sync time:", error);
    }
  }
  _renderGlobalSyncStatus();

  if (window.maliMaliSyncUI || window.maliMaliSyncPageUI) {
    document.dispatchEvent(
      new CustomEvent("malimali:sync-state", {
        detail: {
          ...detail,
          network: _globalSyncBarState.network,
          lastSync: _globalSyncBarState.lastSuccessfulSync
            ? _relativeSyncTime(_globalSyncBarState.lastSuccessfulSync)
            : "",
        },
      }),
    );
  }
}

document.addEventListener("malimali:sync-remote-change", (event) => {
  const store = event.detail?.store;
  if (
    !store ||
    store === "remote" ||
    store === "pull" ||
    store === "duplicate_reviews" ||
    store === "duplicate_review_events"
  ) {
    refreshDuplicateTaskNotifications().catch((error) => {
      console.warn("[duplicate-review] remote notification refresh failed:", error);
    });
  }
});

setInterval(_renderGlobalSyncStatus, 60_000);

function renderBundledPluginManager() {
  const container = document.getElementById("plugin-manager-list");
  if (!container) return;
  container.replaceChildren();
  const installedIds = new Set(_readInstalledPluginIds());

  if (_pluginSettingsError) {
    const error = document.createElement("p");
    error.className = "plugin-manager-error";
    error.setAttribute("role", "alert");
    error.textContent =
      "Saved plugin settings could not be read. Install a bundled plugin to replace them.";
    container.appendChild(error);
  }

  BUNDLED_PLUGIN_CATALOG.forEach((plugin) => {
    const installed = installedIds.has(plugin.id);
    const item = document.createElement("article");
    item.className = "plugin-manager-item";

    const details = document.createElement("div");
    details.className = "plugin-manager-details";
    const title = document.createElement("div");
    title.className = "plugin-manager-title";
    title.textContent = plugin.name;
    const description = document.createElement("p");
    description.className = "plugin-manager-description";
    description.textContent = plugin.description;
    const metadata = document.createElement("div");
    metadata.className = "plugin-manager-meta";
    const version = document.createElement("span");
    version.textContent = "Version " + plugin.version;
    const status = document.createElement("span");
    status.className = "plugin-manager-status";
    if (_syncPluginLoadError && installed) {
      status.classList.add("plugin-manager-status--error");
    } else if (!installed) {
      status.classList.add("plugin-manager-status--missing");
    }
    status.textContent = _syncPluginLoadError && installed
      ? "Failed to load"
      : installed
        ? "Installed"
        : "Not installed";
    metadata.append(version, status);
    details.append(title, description, metadata);

    const action = document.createElement("button");
    action.type = "button";
    action.className =
      "settings-btn " +
      (installed ? "settings-btn--ghost" : "settings-btn--primary");
    action.textContent =
      installed && _syncPluginLoadError
        ? "Retry"
        : installed
          ? "Uninstall"
          : "Install";
    action.setAttribute(
      "aria-label",
      (installed ? "Uninstall " : "Install ") + plugin.name,
    );
    action.addEventListener("click", () => {
      if (installed && _syncPluginLoadError) {
        initializeBundledPlugins();
      } else {
        toggleBundledPlugin(plugin.id);
      }
    });

    item.append(details, action);
    container.appendChild(item);
  });
}

async function initializeBundledPlugins() {
  renderBundledPluginManager();
  if (_appDbReady && window.DuplicateManager) {
    try {
      await initializeDuplicateManager();
    } catch (error) {
      console.error("[PLUGINS] Unable to apply Duplicate Manager state:", error);
      toast("Duplicate Manager could not be initialized: " + error.message, "err");
    }
  }
  const root = document.getElementById("sync-plugin-root");
  const fallback = document.getElementById("sync-plugin-disabled");
  const message = document.getElementById("sync-plugin-disabled-message");
  const pageRoot = document.getElementById("sync-page-plugin-root");
  const pageFallback = document.getElementById(
    "sync-page-plugin-disabled",
  );
  const pageMessage = document.getElementById(
    "sync-page-plugin-disabled-message",
  );
  if (!root || !fallback || !pageRoot || !pageFallback) return false;

  const installed = _readInstalledPluginIds().includes("sync-ui");
  if (!installed) {
    _syncPluginLoadError = null;
    window.maliMaliSyncUI?.destroy();
    window.maliMaliSyncPageUI?.destroy();
    window.maliMaliSyncUI = null;
    window.maliMaliSyncPageUI = null;
    root.hidden = true;
    fallback.hidden = false;
    pageRoot.hidden = true;
    pageFallback.hidden = false;
    if (message) message.textContent = "The Sync UI plugin is not installed.";
    if (pageMessage)
      pageMessage.textContent =
        "Install the Sync & Connection plugin above to manage sync activity here.";
    renderBundledPluginManager();
    return true;
  }

  try {
    if (!window.maliMaliSyncUI || !window.maliMaliSyncPageUI) {
      const moduleUrl = new URL(
        "plugins/sync-ui/src/sync-plugin.js",
        location.href,
      );
      const { MaliMaliSyncPlugin } = await import(moduleUrl.href);
      const pluginOptions = {
        title: "Sync & Connection",
        deviceName: navigator.userAgentData?.platform || navigator.platform,
        iconPath: new URL(
          "plugins/sync-ui/assets/icons/",
          location.href,
        ).href,
        onSyncNow: () => window.runForceSync(),
        onRetry: () => window.syncPushOnly(),
      };
      if (!window.maliMaliSyncUI) {
        window.maliMaliSyncUI = new MaliMaliSyncPlugin({
          ...pluginOptions,
          mountTo: "#sync-plugin-root",
          onClose: () => toggleNotifPanel(),
        }).mount();
      }
      if (!window.maliMaliSyncPageUI) {
        window.maliMaliSyncPageUI = new MaliMaliSyncPlugin({
          ...pluginOptions,
          mountTo: "#sync-page-plugin-root",
          onClose: () => showSettingsTab("general"),
        }).mount();
      }
    }

    _syncPluginLoadError = null;
    root.hidden = false;
    fallback.hidden = true;
    pageRoot.hidden = false;
    pageFallback.hidden = true;
    if (typeof updateSyncDot === "function") await updateSyncDot();
    renderBundledPluginManager();
    return true;
  } catch (error) {
    _syncPluginLoadError = error;
    console.error("[PLUGINS] Unable to load the Sync UI plugin:", error);
    root.hidden = true;
    fallback.hidden = false;
    pageRoot.hidden = true;
    pageFallback.hidden = false;
    if (message)
      message.textContent =
        "The Sync UI plugin could not be loaded: " + error.message;
    if (pageMessage)
      pageMessage.textContent =
        "The Sync UI plugin could not be loaded: " + error.message;
    renderBundledPluginManager();
    toast("Sync UI plugin failed to load: " + error.message, "err");
    return false;
  }
}

async function toggleBundledPlugin(pluginId) {
  const plugin = BUNDLED_PLUGIN_CATALOG.find(
    (entry) => entry.id === pluginId,
  );
  if (!plugin) {
    toast("This plugin is not in the trusted bundled catalog.", "err");
    return;
  }

  const installed = new Set(_readInstalledPluginIds());
  const shouldInstall = !installed.has(plugin.id);
  if (!shouldInstall) {
    const confirmed = confirm(
      "Uninstall " +
        plugin.name +
        " from this device?\n\nYou can reinstall it later from Settings. The app's sync services and data are not removed.",
    );
    if (!confirmed) return;
    installed.delete(plugin.id);
  } else {
    installed.add(plugin.id);
  }

  try {
    localStorage.setItem(
      KEY_INSTALLED_PLUGINS,
      JSON.stringify([...installed]),
    );
    _pluginSettingsError = null;
  } catch (error) {
    console.error("[PLUGINS] Unable to save plugin settings:", error);
    toast("Could not save plugin settings: " + error.message, "err");
    renderBundledPluginManager();
    return;
  }

  const loaded = await initializeBundledPlugins();
  renderBundledPluginManager();
  if (shouldInstall && !loaded) return;
  toast(
    plugin.name + (shouldInstall ? " installed." : " uninstalled."),
    "ok",
  );
}

function openPluginManager() {
  const panel = document.getElementById("notif-panel");
  if (panel && panel.style.display !== "none") toggleNotifPanel();
  showPage("settings");
  showSettingsTab("plugins");
  setTimeout(() => {
    document.getElementById("plugin-manager-card")?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, 0);
}

function _formatSyncHistoryTime(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
}

function _formatSyncHistoryDuration(log) {
  const started = Date.parse(log.startedAt);
  const ended = log.finishedAt ? Date.parse(log.finishedAt) : Date.now();
  if (!Number.isFinite(started) || !Number.isFinite(ended)) return "—";
  const seconds = Math.max(0, Math.floor((ended - started) / 1000));
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

async function renderSyncHistory() {
  const body = document.getElementById("sync-history-rows");
  const summary = document.getElementById("sync-history-summary");
  if (!body || !summary) return;

  try {
    const logs = (await dbAll("sync_meta"))
      .filter((entry) => String(entry.key || "").startsWith("sync-log:"))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
      .slice(0, 500);
    body.replaceChildren();
    const statusCounts = logs.reduce((counts, log) => {
      const status = log.status || "unknown";
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {});
    summary.textContent = logs.length
      ? `Showing ${logs.length} recent attempts on this device` +
        Object.entries(statusCounts)
          .map(([status, count]) => ` · ${status.replace("_", " ")}: ${count}`)
          .join("")
      : "No sync attempts have been logged on this device yet.";

    if (!logs.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 9;
      cell.textContent = "Sync attempts will appear here.";
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    for (const log of logs) {
      const row = document.createElement("tr");
      const addCell = (value, className = "") => {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        cell.textContent = value;
        row.appendChild(cell);
        return cell;
      };
      addCell(_formatSyncHistoryTime(log.startedAt));
      addCell(_formatSyncHistoryTime(log.finishedAt));

      const deviceCell = addCell("");
      deviceCell.className = "sync-history-device";
      const deviceName = document.createElement("strong");
      deviceName.textContent = log.deviceName || "This device";
      const deviceId = document.createElement("small");
      deviceId.textContent = log.deviceId || "Device ID unavailable";
      deviceCell.append(deviceName, deviceId);

      addCell(
        log.direction === "pull"
          ? "Download"
          : log.direction === "push"
            ? "Upload"
            : log.direction || "Unknown",
      );
      const synced = Object.entries(log.collectionCounts || {})
        .filter(([, count]) => Number(count) > 0)
        .map(([collection, count]) => `${collection} (${count})`)
        .join(", ");
      addCell(
        synced ||
          (log.collections && log.collections.length
            ? log.collections.join(", ")
            : "No records changed"),
      );
      const recordSummary =
        log.direction === "pull"
          ? `${Number(log.recordsProcessed) || 0} applied / ${Number(log.recordsTotal) || 0} read`
          : `${Number(log.recordsProcessed) || 0} uploaded / ${Number(log.recordsTotal) || 0} queued`;
      addCell(
        recordSummary +
          (log.recordsFailed ? ` · ${log.recordsFailed} failed` : ""),
      );

      let status = log.status || "unknown";
      const age = Date.now() - Date.parse(log.startedAt);
      if (
        status === "in_progress" &&
        Number.isFinite(age) &&
        age > 15 * 60 * 1000
      )
        status = "interrupted";
      const statusCell = addCell("");
      const badge = document.createElement("span");
      badge.className = "sync-history-status";
      badge.dataset.status = status;
      badge.textContent = status.replace("_", " ");
      statusCell.appendChild(badge);

      addCell(_formatSyncHistoryDuration(log));
      const errorCell = addCell(log.error || "", "sync-history-error");
      if (log.error) errorCell.title = log.error;
      body.appendChild(row);
    }
  } catch (error) {
    console.error("[SYNC] Could not load sync history:", error);
    summary.textContent = "Sync history could not be loaded.";
    toast("Could not load sync history: " + error.message, "err");
  }
}

async function clearSyncHistory() {
  if (!confirm("Clear sync history stored on this device?")) return;
  try {
    const logs = (await dbAll("sync_meta")).filter((entry) =>
      String(entry.key || "").startsWith("sync-log:"),
    );
    for (const log of logs) await dbDelete("sync_meta", log.key);
    await renderSyncHistory();
    toast("Sync history cleared on this device.", "ok");
  } catch (error) {
    console.error("[SYNC] Could not clear sync history:", error);
    toast("Could not clear sync history: " + error.message, "err");
  }
}

let _syncHistoryRefreshTimer = null;
document.addEventListener("malimali:sync-log", () => {
  if (_activeSettingsTab !== "sync-logs") return;
  clearTimeout(_syncHistoryRefreshTimer);
  _syncHistoryRefreshTimer = setTimeout(() => {
    renderSyncHistory();
  }, 150);
});

let _activeSettingsTab = "general";
const SETTINGS_TABS = ["general", "stock", "plugins", "sync-logs"];

function showSettingsTab(tab) {
  _activeSettingsTab = SETTINGS_TABS.includes(tab) ? tab : "general";
  SETTINGS_TABS.forEach((name) => {
    const selected = _activeSettingsTab === name;
    const tabButton = document.getElementById(`settings-tab-${name}`);
    const panel = document.getElementById(`settings-panel-${name}`);
    if (panel) panel.hidden = !selected;
    if (tabButton) {
      tabButton.setAttribute("aria-selected", String(selected));
      tabButton.tabIndex = selected ? 0 : -1;
    }
  });
  if (_activeSettingsTab === "plugins") {
    renderBundledPluginManager();
    updateSyncDot();
  }
  if (_activeSettingsTab === "sync-logs") renderSyncHistory();
}

function handleSettingsTabKey(event) {
  if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
  event.preventDefault();
  const currentIndex = SETTINGS_TABS.indexOf(_activeSettingsTab);
  const nextIndex =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? SETTINGS_TABS.length - 1
        : (currentIndex +
            (event.key === "ArrowRight" ? 1 : -1) +
            SETTINGS_TABS.length) %
          SETTINGS_TABS.length;
  const nextTab = SETTINGS_TABS[nextIndex];
  showSettingsTab(nextTab);
  document.getElementById(`settings-tab-${nextTab}`)?.focus();
}

window.showSettingsTab = showSettingsTab;
window.handleSettingsTabKey = handleSettingsTabKey;
window.renderSyncHistory = renderSyncHistory;
window.clearSyncHistory = clearSyncHistory;
window.initializeBundledPlugins = initializeBundledPlugins;
window.renderBundledPluginManager = renderBundledPluginManager;
window.toggleBundledPlugin = toggleBundledPlugin;
window.openPluginManager = openPluginManager;

function closePastSessionSheet() {
  const s = document.getElementById("past-session-sheet");
  if (s) s.classList.remove("open");
}

// ═══════════════════════════════════════════════════════════════
// FULL SCHEMA REBUILD - clears the LOCAL database only and recreates
// it clean. Cloud data (Firebase) is left untouched on purpose, so a
// corrupted local database can always be recovered afterward with
// "Pull cloud to local" in Settings. Only accessible to Super User.
// ═══════════════════════════════════════════════════════════════
async function resetAndRebuildDB() {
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
    await DB.clearAll([
      STORES.ITEMS,
      STORES.SALES,
      STORES.SIZES,
      STORES.FINANCES,
      STORES.BDAYS,
      STORES.TYPES,
      STORES.WISHLIST,
      STORES.DUPLICATE_REVIEWS,
      STORES.DUPLICATE_REVIEW_EVENTS,
    ]);
    console.log("[DB] All local stores cleared");

    // 2. Reset in-memory state
    allItems = [];
    activeDay = null;
    types = [];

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
    try {
      updateLowStockBadge();
    } catch (_) {
      /* intentionally ignored */
    }

    toast("Database rebuilt clean - fresh start!", "ok");
    console.log("[DB] Rebuild complete v" + DB_VER);
  } catch (e) {
    toast("Error: Rebuild failed: " + e.message, "err");
    console.error("[DB]", e);
  }
}
window.resetAndRebuildDB = resetAndRebuildDB;

// ═══════════════════════════════════════════════════════════════════
// DEVELOPMENT SEED DATA
// Realistic dummy items/sales/wishlist/finance records used ONLY to
// populate the Development environment's own database. Never runs
// against production - see the guards in rebuildDevDatabaseWithSeed().
// ═══════════════════════════════════════════════════════════════════
const DEV_SEED_STANDARD_ITEMS = [
  // Clothes
  {
    type: "Clothes",
    code: "CL-001",
    name: "Men's Polo Shirt - Blue",
    notes: "Blue cotton-blend polo shirt with short sleeves",
    buy: 450,
    sell: 800,
    qty: 22,
  },
  {
    type: "Clothes",
    code: "CL-001",
    name: "Men's Polo Shirt - Blue (duplicate fixture)",
    notes: "Duplicate seed record for testing the Inventory review workflow",
    buy: 450,
    sell: 800,
    qty: 4,
  },
  {
    type: "Clothes",
    code: "CL-002",
    name: "Ladies Maxi Dress - Floral",
    notes: "Floral maxi dress with a flowing comfortable fit",
    buy: 700,
    sell: 1300,
    qty: 8,
  },
  {
    type: "Clothes",
    code: "CL-003",
    name: "Kids Hoodie - Grey",
    notes: "Soft grey hoodie designed for everyday kids wear",
    buy: 500,
    sell: 950,
    qty: 0,
  },
  {
    type: "Clothes",
    code: "CL-004",
    name: "Denim Jeans - Slim Fit",
    notes: "Slim-fit denim jeans with a classic waist",
    buy: 900,
    sell: 1600,
    qty: 15,
  },
  // Plastics
  {
    type: "Plastics",
    code: "PL-001",
    name: "20L Water Bucket",
    notes: "Heavy-duty plastic bucket with 20 litre capacity",
    buy: 250,
    sell: 400,
    qty: 40,
  },
  {
    type: "Plastics",
    code: "PL-002",
    name: "Plastic Chair - White",
    notes: "Durable white plastic chair for indoor or outdoor use",
    buy: 550,
    sell: 900,
    qty: 12,
  },
  {
    type: "Plastics",
    code: "PL-003",
    name: "Storage Basin - Large",
    notes: "Large multipurpose basin for washing and storage",
    buy: 300,
    sell: 550,
    qty: 1,
  },
  {
    type: "Plastics",
    code: "PL-004",
    name: "Laundry Basket",
    notes: "Lightweight laundry basket with easy-grip handles",
    buy: 200,
    sell: 380,
    qty: 18,
  },
  // Gas
  {
    type: "Gas",
    code: "GA-001",
    name: "13kg Gas Cylinder Refill",
    notes: "13kg LPG cylinder refill for household cooking",
    buy: 2200,
    sell: 2850,
    qty: 6,
  },
  {
    type: "Gas",
    code: "GA-002",
    name: "6kg Gas Cylinder Refill",
    notes: "6kg LPG cylinder refill for compact cooking needs",
    buy: 1100,
    sell: 1500,
    qty: 9,
  },
  {
    type: "Gas",
    code: "GA-003",
    name: "Gas Regulator - Standard",
    notes: "Standard gas regulator compatible with common cylinders",
    buy: 600,
    sell: 1000,
    qty: 0,
  },
  {
    type: "Gas",
    code: "GA-004",
    name: "Gas Hose Pipe 2m",
    notes: "Two-metre gas hose pipe for secure cylinder connection",
    buy: 250,
    sell: 450,
    qty: 14,
  },
  // Electronics
  {
    type: "Electronics",
    code: "EL-001",
    name: "LED Bulb 9W",
    notes: "Energy-saving 9W LED bulb for bright home lighting",
    buy: 90,
    sell: 180,
    qty: 60,
  },
  {
    type: "Electronics",
    code: "EL-002",
    name: "Extension Cable 4-Way",
    notes: "Four-way extension cable for multiple electrical devices",
    buy: 350,
    sell: 650,
    qty: 10,
  },
  {
    type: "Electronics",
    code: "EL-003",
    name: "Phone Charger - Type C",
    notes: "USB-C fast charger; cable sold separately",
    buy: 300,
    sell: 600,
    qty: 1,
  },
  {
    type: "Electronics",
    code: "EL-004",
    name: "Bluetooth Speaker - Mini",
    notes: "Compact Bluetooth speaker with portable wireless audio",
    buy: 900,
    sell: 1600,
    qty: 5,
  },
  // Food
  {
    type: "Food",
    code: "FD-001",
    name: "Maize Flour 2kg",
    notes: "Two-kilogram packet of finely milled maize flour",
    buy: 140,
    sell: 175,
    qty: 50,
  },
  {
    type: "Food",
    code: "FD-002",
    name: "Cooking Oil 1L",
    notes: "One-litre cooking oil for everyday meal preparation",
    buy: 260,
    sell: 320,
    qty: 30,
  },
  {
    type: "Food",
    code: "FD-003",
    name: "Sugar 1kg",
    notes: "One-kilogram packet of refined white sugar",
    buy: 130,
    sell: 160,
    qty: 0,
  },
  {
    type: "Food",
    code: "FD-004",
    name: "Rice 2kg - Pishori",
    notes: "Premium aromatic long-grain rice",
    buy: 280,
    sell: 350,
    qty: 25,
  },
  // Cosmetics
  {
    type: "Cosmetics",
    code: "CO-001",
    name: "Vaseline Petroleum Jelly 100ml",
    notes: "100ml petroleum jelly for dry skin moisturising",
    buy: 120,
    sell: 220,
    qty: 20,
  },
  {
    type: "Cosmetics",
    code: "CO-002",
    name: "Body Lotion 400ml",
    notes: "400ml nourishing body lotion for daily skin care",
    buy: 180,
    sell: 320,
    qty: 16,
  },
  {
    type: "Cosmetics",
    code: "CO-003",
    name: "Bar Soap - 800g",
    notes: "800g cleansing bar soap for household use",
    buy: 80,
    sell: 150,
    qty: 1,
  },
  {
    type: "Cosmetics",
    code: "CO-004",
    name: "Hair Relaxer Kit",
    notes: "Complete hair relaxer kit with application essentials",
    buy: 250,
    sell: 450,
    qty: 9,
  },
  // General
  {
    type: "General",
    code: "GE-001",
    name: "Padlock - Medium",
    notes: "Medium-duty padlock with a durable metal body",
    buy: 150,
    sell: 280,
    qty: 24,
  },
  {
    type: "General",
    code: "GE-002",
    name: "Umbrella - Black",
    notes: "Black compact umbrella for daily rain protection",
    buy: 300,
    sell: 550,
    qty: 11,
  },
  {
    type: "General",
    code: "GE-003",
    name: "Torch - Rechargeable",
    notes: "Rechargeable handheld torch with bright LED light",
    buy: 400,
    sell: 750,
    qty: 0,
  },
  {
    type: "General",
    code: "GE-004",
    name: "Broom - Nylon",
    notes: "Durable nylon broom for indoor and outdoor sweeping",
    buy: 100,
    sell: 200,
    qty: 33,
  },
  {
    type: "General",
    code: "GE-RO-001",
    name: "Record Only - External Service",
    notes: "Record-only item used to test sales without inventory",
    buy: 500,
    sell: 900,
    qty: 0,
    isRecord: true,
  },
  {
    type: "Clothes",
    code: "CL-VAR-001",
    name: "Test Variant - XXL",
    notes: "Variant fixture for stock grouping and large quantity limits",
    buy: 950,
    sell: 1800,
    qty: 999999,
    variant: "XXL",
    hasVariants: true,
  },
];

const DEV_SEED_SHOE_ITEMS = [
  {
    code: "SH-001",
    name: "School Shoes - Black",
    notes: "Black leather-look upper with reinforced sole",
    buy: 800,
    sell: 1400,
    sizes: [
      { size: "32", qty: 6 },
      { size: "34", qty: 4 },
      { size: "36", qty: 0 },
    ],
  },
  {
    code: "SH-002",
    name: "Nike Air Max Sneaker",
    notes: "Athletic sneaker with cushioned sole and breathable upper",
    buy: 2500,
    sell: 4200,
    sizes: [
      { size: "40", qty: 3 },
      { size: "42", qty: 5 },
      { size: "44", qty: 2 },
    ],
  },
  {
    code: "SH-003",
    name: "Ladies Sandals - Tan",
    notes: "Tan sandals with adjustable straps",
    buy: 600,
    sell: 1100,
    sizes: [
      { size: "37", qty: 7 },
      { size: "38", qty: 1 },
      { size: "39", qty: 0 },
    ],
  },
  {
    code: "SH-004",
    name: "Men's Official Shoes",
    notes: "Black official shoes with a polished formal finish",
    buy: 1800,
    sell: 3200,
    sizes: [
      { size: "41", qty: 4 },
      { size: "42", qty: 6 },
      { size: "43", qty: 3 },
    ],
  },
];

// Local (not UTC) YYYY-MM-DD, matching todayDateStr()'s convention - avoids
// the day drifting by the local UTC offset when building past seed dates.
function _seedLocalDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

async function seedDevDatabase(options = {}) {
  const preserveSales = options.preserveSales === true;
  const now = new Date();
  const soldItems = []; // flattened sellable lines: standard items + each shoe size
  const seedDate = (daysAgo) => {
    const date = new Date(now);
    date.setDate(date.getDate() - daysAgo);
    return date;
  };
  const purchaseBudgets = {};
  for (const budget of [
    {
      key: "active",
      name: "October Restock Plan",
      amount: 85000,
      status: "active",
      startDaysAgo: 3,
      endDaysAhead: 14,
    },
    {
      key: "completed",
      name: "Previous Household Order",
      amount: 42000,
      status: "completed",
      startDaysAgo: 20,
      endDaysAhead: 0,
    },
    {
      key: "recycled",
      name: "Archived Electronics Plan",
      amount: 30000,
      status: "recycled",
      startDaysAgo: 35,
      endDaysAhead: 0,
    },
  ]) {
    const createdAt = seedDate(budget.startDaysAgo).toISOString();
    const record = {
      name: budget.name,
      amount: budget.amount,
      startDate: _seedLocalDateStr(seedDate(budget.startDaysAgo)),
      endDate: _seedLocalDateStr(
        new Date(now.getTime() + budget.endDaysAhead * 86400000),
      ),
      status: budget.status,
      createdAt,
      createdBy: "system",
      ...(budget.status === "completed"
        ? { completedAt: seedDate(2).toISOString() }
        : {}),
      ...(budget.status === "recycled"
        ? { recycledAt: seedDate(12).toISOString() }
        : {}),
      purchaseHistory:
        budget.status === "completed"
          ? [
              {
                wishId: null,
                itemName: "Household essentials",
                qty: 12,
                actualBuyPrice: 1250,
                total: 15000,
                date: seedDate(4).toISOString(),
                createdBy: "system",
              },
            ]
          : [],
    };
    record.id = await dbAdd("purchase_budgets", record);
    purchaseBudgets[budget.key] = record;
  }
  _selectedPurchaseBudgetId = purchaseBudgets.active.id;

  // ── Standard items ──────────────────────────────────────────────
  for (const s of DEV_SEED_STANDARD_ITEMS) {
    const profit = s.sell - s.buy;
    const id = await dbAdd("items", {
      type: s.type,
      code: s.code,
      name: s.name,
      notes: s.notes || "",
      variant: s.variant || "",
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit,
      qty: s.isRecord ? 0 : s.qty,
      isRecord: s.isRecord === true,
      hasVariants: s.hasVariants === true,
      createdAt: now.toISOString(),
    });
    soldItems.push({
      id,
      code: s.code,
      name: s.name,
      type: s.type,
      buyPrice: s.buy,
      sellPrice: s.sell,
      size: "",
    });
  }

  // ── Performance and boundary fixtures ─────────────────────
  for (let index = 1; index <= 300; index += 1) {
    const quantity =
      index % 20 === 0 ? 999999 : index % 11 === 0 ? 0 : (index * 7) % 120;
    const buy = 50 + ((index * 13) % 1800);
    const sell = buy + 50 + ((index * 29) % 900);
    const code = "PERF-" + String(index).padStart(4, "0");
    await dbAdd("items", {
      type: index % 9 === 0 ? "Electronics" : "General",
      code,
      name: "Performance Fixture " + index,
      notes: "Generated seed item for filtering, sorting, and large-list tests",
      variant: index % 7 === 0 ? "Large" : index % 5 === 0 ? "Small" : "",
      hasVariants: index % 7 === 0 || index % 5 === 0,
      buyPrice: buy,
      sellPrice: sell,
      profit: sell - buy,
      qty: quantity,
      isRecord: index % 37 === 0,
      incomplete: index % 101 === 0,
      missingFields: index % 101 === 0 ? ["sellPrice"] : [],
      createdAt: new Date(now.getTime() - index * 60000).toISOString(),
    });
  }

  // ── Duplicate Manager fixtures (120 products + 30 unlinked sales) ──
  // Development-only families cover exact codes, code formatting, typos,
  // variant differences, and off-stock items for duplicate-review testing.
  for (let pair = 1; pair <= 60; pair += 1) {
    const padded = String(pair).padStart(3, "0");
    const buy = 500 + pair * 7;
    const sell = buy + 180 + (pair % 5) * 20;
    let codeA;
    let codeB;
    let nameA;
    let nameB;
    let variantA = "";
    let variantB = "";
    let isDifferentVariant = false;

    if (pair <= 20) {
      codeA = "DUP-E-" + padded;
      codeB = codeA;
      nameA = "Exact Match Product " + padded;
      nameB = "Exact Match " + padded + " (alternate entry)";
      variantA = pair % 3 === 0 ? "750ml" : "Standard";
      variantB = variantA;
    } else if (pair <= 40) {
      codeA = "DUP-F-" + padded;
      codeB = "DUPF" + padded;
      nameA = "Code Format Product " + padded;
      nameB = "Code Format " + padded;
      variantA = pair % 2 === 0 ? "1l" : "Standard";
      variantB = variantA;
    } else if (pair <= 50) {
      codeA = "DUP-N-" + padded;
      codeB = "DUP-N-" + (pair === 50 ? "051" : String(pair + 1).padStart(3, "0"));
      nameA = "Near Code Product " + padded;
      nameB = "Near Code Product " + padded;
      variantA = "Standard";
      variantB = "Standard";
    } else {
      codeA = "DUP-V-" + padded;
      codeB = codeA;
      nameA = "Variant Jug " + (pair % 2 === 0 ? "750ml" : "3 tier");
      nameB = "Variant Jug " + (pair % 2 === 0 ? "1.5l" : "4 tier");
      variantA = pair % 2 === 0 ? "750ml" : "3 tier";
      variantB = pair % 2 === 0 ? "1.5l" : "4 tier";
      isDifferentVariant = true;
    }

    const common = {
      type: pair <= 20 ? "General" : pair <= 40 ? "Household" : pair <= 50 ? "Plastics" : "Cosmetics",
      notes: "Development duplicate fixture " + padded + " for Duplicate Manager review",
      buyPrice: buy,
      sellPrice: sell,
      profit: sell - buy,
      isRecord: false,
      createdAt: new Date(now.getTime() - pair * 30000).toISOString(),
    };
    const idA = await dbAdd("items", {
      ...common,
      code: codeA,
      name: nameA,
      variant: variantA,
      hasVariants: !!variantA && variantA !== "Standard",
      qty: 4 + (pair % 8),
      source: pair % 6 === 0 ? "off-stock-sale" : "",
    });
    const idB = await dbAdd("items", {
      ...common,
      code: codeB,
      name: nameB,
      variant: variantB,
      hasVariants: !!variantB && variantB !== "Standard",
      qty: pair % 4 === 0 ? 4 + (pair % 8) : 1 + (pair % 6),
      source: "",
      incomplete: isDifferentVariant,
    });

    if (pair <= 30) {
      soldItems.push({
        id: idA,
        code: codeA,
        name: nameA,
        type: common.type,
        buyPrice: buy,
        sellPrice: sell,
        size: variantA,
      });
    }
  }

  for (let index = 1; index <= 30; index += 1) {
    const itemCode = "DUP-E-" + String(((index - 1) % 20) + 1).padStart(3, "0");
    const saleDate = seedDate(index % 12);
    saleDate.setHours(8 + (index % 9), (index * 7) % 60, 0, 0);
    await dbAdd("sales", {
      itemId: null,
      itemFbId: null,
      itemCode,
      itemName: "Unlinked duplicate fixture " + String(index).padStart(3, "0"),
      qty: 1 + (index % 4),
      buyPrice: 500,
      sellPrice: 680,
      priceUsed: 680,
      actualPrice: 680,
      revenue: (1 + (index % 4)) * 680,
      profit: (1 + (index % 4)) * 180,
      overridden: false,
      paymentMethod: index % 2 ? "cash" : "mpesa",
      soldBy: ["onchari", "vanice", "trevor"][index % 3],
      businessDate: _seedLocalDateStr(saleDate),
      date: saleDate.toISOString(),
      _unresolvedRefs: [
        {
          field: "itemId",
          fbField: "itemFbId",
          value: null,
          fbValue: null,
          kind: "item",
          label: "item",
        },
      ],
    });
  }

  // ── Footwear items + per-size stock ─────────────────────────────
  for (const s of DEV_SEED_SHOE_ITEMS) {
    const totalQty = s.sizes.reduce((t, sz) => t + sz.qty, 0);
    const pid = await dbAdd("items", {
      code: s.code,
      name: s.name,
      type: "Footwear",
      category: "Footwear",
      isShoe: true,
      notes: s.notes || "",
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit: s.sell - s.buy,
      qty: totalQty,
      createdAt: now.toISOString(),
    });
    for (const sz of s.sizes) {
      await dbAdd("shoe_sizes", {
        itemCode: s.code,
        itemId: pid,
        size: sz.size,
        qty: sz.qty,
        buyPrice: s.buy,
        sellPrice: s.sell,
        profit: s.sell - s.buy,
        codeSize: s.code + "_" + sz.size,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      soldItems.push({
        id: pid,
        code: s.code,
        name: s.name + " (Size " + sz.size + ")",
        type: "Footwear",
        buyPrice: s.buy,
        sellPrice: s.sell,
        size: sz.size,
      });
    }
  }

  // ── Sales history - last 21 days, varied volume, occasional price overrides ──
  const paymentCycle = ["cash", "cash", "cash", "mpesa"];
  let saleSeq = 0;
  const salesByBusinessDate = new Map();
  if (!preserveSales) for (let dayOffset = 20; dayOffset >= 0; dayOffset--) {
    const d = new Date(now);
    d.setDate(d.getDate() - dayOffset);
    const businessDate = _seedLocalDateStr(d);
    const dow = d.getDay();
    let salesToday = dow === 0 || dow === 6 ? 6 : 3; // busier on weekends
    if (dayOffset === 10) salesToday = 0; // one quiet/no-sale day for realism

    for (let i = 0; i < salesToday; i++) {
      const pick = soldItems[(saleSeq * 7 + i * 3) % soldItems.length];
      const qty = 1 + (saleSeq % 3);
      const overridden = saleSeq % 5 === 0;
      const actualPrice = overridden
        ? Math.max(
            pick.buyPrice,
            pick.sellPrice - Math.round(pick.sellPrice * 0.1),
          )
        : pick.sellPrice;
      const revenue = qty * actualPrice;
      const profit = qty * (actualPrice - pick.buyPrice);
      const saleTime = new Date(d);
      saleTime.setHours(9 + (i % 9), (i * 17) % 60, 0, 0);

      const sale = {
        itemId: pick.id,
        itemCode: pick.code,
        itemName: pick.name,
        itemType: pick.type,
        itemSize: pick.size || "",
        qty,
        buyPrice: pick.buyPrice,
        sellPrice: pick.sellPrice,
        priceUsed: actualPrice,
        actualPrice,
        revenue,
        profit,
        overridden,
        paymentMethod: paymentCycle[saleSeq % paymentCycle.length],
        soldBy: ["onchari", "vanice", "trevor"][saleSeq % 3],
        businessDate,
        date: saleTime.toISOString(),
      };
      await dbAdd("sales", sale);
      const dayStats = salesByBusinessDate.get(businessDate) || {
        salesCount: 0,
        revenue: 0,
        profit: 0,
        itemsSold: 0,
      };
      dayStats.salesCount++;
      dayStats.revenue += revenue;
      dayStats.profit += profit;
      dayStats.itemsSold += qty;
      salesByBusinessDate.set(businessDate, dayStats);
      saleSeq++;
    }
  }

  // ── Business day history with one currently open development day ──
  if (!preserveSales) for (let dayOffset = 20; dayOffset >= 0; dayOffset--) {
    const date = seedDate(dayOffset);
    const businessDate = _seedLocalDateStr(date);
    const isToday = dayOffset === 0;
    const openedAt = isToday ? new Date(now) : new Date(date);
    if (!isToday) openedAt.setHours(8, 0, 0, 0);
    const closedAt = new Date(date);
    closedAt.setHours(18, 0, 0, 0);
    const stats = salesByBusinessDate.get(businessDate) || {
      salesCount: 0,
      revenue: 0,
      profit: 0,
      itemsSold: 0,
    };
    await dbAdd("business_days", {
      businessDate,
      business_date: businessDate,
      status: isToday ? "OPEN" : "LOCKED",
      openedAt: openedAt.toISOString(),
      opened_at: openedAt.toISOString(),
      last_opened_at: openedAt.toISOString(),
      closedAt: isToday ? null : closedAt.toISOString(),
      closed_at: isToday ? null : closedAt.toISOString(),
      final_locked_at: isToday
        ? null
        : new Date(closedAt.getTime() + 60000).toISOString(),
      reopenedCount: 0,
      reopened_count: 0,
      openingCash: 5000,
      openingTill: 8000,
      openingMpesa: 2500,
      cashCounted: isToday ? null : 5000 + Math.round(stats.revenue * 0.4),
      tillCounted: isToday ? null : 8000 + Math.round(stats.revenue * 0.35),
      mpesaCounted: isToday ? null : 2500 + Math.round(stats.revenue * 0.25),
      salesCount: stats.salesCount,
      revenue: stats.revenue,
      profit: stats.profit,
      itemsSold: stats.itemsSold,
      notes: isToday ? "Development sample day" : "Development sample session",
      createdAt: openedAt.toISOString(),
    });
  }

  // ── Wishlist entries ─────────────────────────────────────────────
  const wishNames = [
    "Solar Lamp - Rechargeable",
    "School Bag - Junior",
    "Motorcycle Helmet",
    "LED Bulb 12W",
    "Extension Cable 5m",
    "Phone Charger Type C",
    "USB Flash Drive 32GB",
    "Earphones Wired",
    "Water Bottle 1L",
    "Stainless Flask 500ml",
    "Kitchen Knife Set",
    "Plastic Storage Box",
    "Laundry Basket",
    "Bath Towel Large",
    "School Shoes Black",
    "Canvas Sneakers",
    "Plain T-Shirt",
    "Denim Trousers",
    "Rain Jacket",
    "Umbrella Medium",
    "Torch Rechargeable",
    "Power Bank 10000mAh",
    "Bluetooth Speaker",
    "Notebook A5",
    "Ballpoint Pens Pack",
    "School Uniform Shirt",
    "Lunch Box",
    "Rice Cooker 2L",
    "Water Filter Jug",
    "Batteries AA Pack",
    "Cleaning Bucket",
  ];
  const wishNotes = [
    "Add to next stock order",
    "Compare prices before buying",
    "Customer requests this item",
    "Check quality before purchase",
    "Keep a few pieces in reserve",
    "Preferred colour is black",
    "Ask supplier for bulk price",
    "Restock when current stock is low",
    "Confirm warranty before ordering",
    "Check seasonal demand before buying",
  ];
  const wishUnits = ["Pcs", "Boxes", "Bags", "Sets", "Pairs"];
  const wishPriorities = ["urgent", "high", "medium", "low"];
  const wishStatuses = ["planned", "in_progress", "stocked", "cancelled"];
  const wishSuppliers = [
    "Nairobi Wholesale",
    "City Traders",
    "Eastside Supplies",
    "Market Centre",
    "Corner Depot",
  ];
  const wishCategories = [
    "Electronics",
    "Clothes",
    "General",
    "Plastics",
    "Food",
    "Household",
  ];
  const wishSources = ["app", "manual", "sale-monitor", "backfill"];
  const wishSeed = [];

  for (let i = 0; i < 60; i++) {
    const baseName = wishNames[i % wishNames.length];
    const name =
      i < wishNames.length
        ? baseName
        : baseName + " #" + (Math.floor(i / wishNames.length) + 1);
    const priority = wishPriorities[i % wishPriorities.length];
    const status = wishStatuses[i % wishStatuses.length];
    const category = wishCategories[i % wishCategories.length];
    const supplierId = wishSuppliers[i % wishSuppliers.length];
    const unit = wishUnits[i % wishUnits.length];
    const qty = 2 + ((i * 3) % 24);
    const requestedQty = qty + (i % 4) * 2;
    const purchasedQty =
      status === "stocked"
        ? requestedQty
        : status === "in_progress"
          ? Math.max(0, Math.floor(requestedQty / 2))
          : 0;
    const estimatedCost = 150 + ((i * 211) % 2600);
    const note = wishNotes[i % wishNotes.length];
    const source = wishSources[i % wishSources.length];
    const purchaseStatus =
      status === "stocked"
        ? "stocked"
        : status === "cancelled"
          ? "cancelled"
          : purchasedQty > 0
            ? "partial"
            : "unstocked";
    const dateOffset = ((i % 9) + 1) * 2;
    const purchaseDate =
      status === "stocked" || status === "in_progress"
        ? new Date(now)
        : new Date(now);
    purchaseDate.setDate(purchaseDate.getDate() - dateOffset);
    const dayPurchaseDate =
      status === "stocked" || status === "in_progress"
        ? _seedLocalDateStr(purchaseDate)
        : null;
    const stockedAt = status === "stocked" ? new Date(now).toISOString() : null;
    const vendorQuotes = [
      {
        supplier: supplierId,
        price: estimatedCost,
        qty: requestedQty,
        currency: "KES",
        updatedAt: now.toISOString(),
      },
      {
        supplier: wishSuppliers[(i + 1) % wishSuppliers.length],
        price: Math.max(120, estimatedCost - 180),
        qty: Math.max(1, requestedQty - 1),
        currency: "KES",
        updatedAt: now.toISOString(),
      },
    ];

    wishSeed.push({
      name,
      unit,
      qty,
      requestedQty,
      purchasedQty,
      estimatedCost,
      note,
      supplierId,
      category,
      status,
      priority,
      source,
      purchaseStatus,
      purchaseBudgetId:
        status === "stocked"
          ? purchaseBudgets.completed.id
          : status === "in_progress" || i % 5 === 0
            ? purchaseBudgets.active.id
            : "",
      type: category,
      dayPurchaseDate,
      stockedAt,
      stockedItemId: null,
      vendorQuotes,
      createdAt: now.toISOString(),
      createdBy: "system",
      updatedAt: now.toISOString(),
      updatedBy: "system",
    });
  }

  const existingWishlist = (await dbAll("wishlist")) || [];
  const existingWishlistByName = new Map(
    existingWishlist
      .filter((item) => item && item.name)
      .map((item) => [String(item.name).trim().toLowerCase(), item]),
  );

  for (let i = 0; i < wishSeed.length; i++) {
    const w = wishSeed[i];
    const normalizedName = String(w.name || "")
      .trim()
      .toLowerCase();
    const match = normalizedName
      ? existingWishlistByName.get(normalizedName)
      : null;
    const seedEntry = {
      ...w,
      name: w.name,
      unit: w.unit || "Pcs",
      qty: w.qty,
      requestedQty: w.requestedQty || w.qty,
      purchasedQty: w.purchasedQty || 0,
      estimatedCost: w.estimatedCost || 150 + (i % 8) * 100,
      note: w.note || "",
      supplierId: w.supplierId || wishSuppliers[i % wishSuppliers.length],
      category: w.category || wishCategories[i % wishCategories.length],
      status: normalizeWishlistStatus(w.status),
      priority: w.priority || wishPriorities[i % wishPriorities.length],
      source: w.source || "app",
      purchaseStatus: w.purchaseStatus || "unstocked",
      purchaseBudgetId: w.purchaseBudgetId || "",
      type: w.type || w.category || "",
      dayPurchaseDate: w.dayPurchaseDate || null,
      stockedAt: w.stockedAt || null,
      stockedItemId: w.stockedItemId || null,
      vendorQuotes: Array.isArray(w.vendorQuotes) ? w.vendorQuotes : [],
      updatedAt: now.toISOString(),
      updatedBy: "system",
    };

    if (match) {
      Object.assign(match, seedEntry, {
        updatedAt: now.toISOString(),
        updatedBy: "system",
      });
      await dbPut("wishlist", match);
      continue;
    }

    await dbAdd("wishlist", {
      ...seedEntry,
      createdAt: now.toISOString(),
      createdBy: "system",
    });
  }

  const seededWishlistItems = await dbAll("wishlist");
  const seededItemsByName = new Map(
    (await dbAll("items")).map((item) => [
      String(item.name || "")
        .trim()
        .toLowerCase(),
      item,
    ]),
  );
  for (const wish of seededWishlistItems) {
    if (wishStatus(wish) !== "stocked") continue;
    const match = seededItemsByName.get(
      String(wish.name || "")
        .trim()
        .toLowerCase(),
    );
    const stockedItemId = match ? match.id : null;
    if (String(wish.stockedItemId ?? "") !== String(stockedItemId ?? "")) {
      wish.stockedItemId = stockedItemId;
      await dbPut("wishlist", wish);
    }
  }
  const seededWishListMaps = {
    Electronics: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "electronics",
    ),
    Clothes: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "clothes",
    ),
    General: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "general",
    ),
    Plastics: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "plastics",
    ),
    Food: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "food",
    ),
    Household: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "household",
    ),
  };

  const savedLists = [
    {
      name: "Electronics Run",
      category: "Electronics",
      supply: "Nairobi Wholesale",
      budget: 60000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 5 * 86400000)),
      itemIds: (seededWishListMaps.Electronics || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Apparel & Accessories",
      category: "Clothes",
      supply: "City Traders",
      budget: 42500,
      status: "ordering",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 7 * 86400000)),
      itemIds: (seededWishListMaps.Clothes || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Household Essentials",
      category: "Household",
      supply: "Market Centre",
      budget: 35000,
      status: "partial",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 9 * 86400000)),
      itemIds: (seededWishListMaps.Household || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "General Supplies",
      category: "General",
      supply: "Eastside Supplies",
      budget: 28000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 10 * 86400000)),
      itemIds: (seededWishListMaps.General || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Plastics & Storage",
      category: "Plastics",
      supply: "Corner Depot",
      budget: 32000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 12 * 86400000)),
      itemIds: (seededWishListMaps.Plastics || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Food & Pantry",
      category: "Food",
      supply: "Nairobi Wholesale",
      budget: 26000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 14 * 86400000)),
      itemIds: (seededWishListMaps.Food || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
  ].map((list) => ({
    ...list,
    id:
      "wish-list-" +
      Date.now() +
      "-" +
      Math.random().toString(36).slice(2, 8) +
      "-" +
      list.category.toLowerCase().replace(/[^a-z]+/g, "-"),
    itemIds: [
      ...new Set(
        (list.itemIds || []).filter((id) => id !== undefined && id !== null),
      ),
    ],
  }));

  localStorage.setItem(KEY_WISHLIST_SAVED_LISTS, JSON.stringify(savedLists));
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(wishSuppliers));

  // ── Finance entries ──────────────────────────────────────────────
  const financeSeed = [
    {
      type: "injection",
      amount: 50000,
      description: "Owner capital injection",
      daysAgo: 20,
    },
    {
      type: "expense",
      amount: 3500,
      description: "Shop rent contribution",
      daysAgo: 15,
    },
    {
      type: "expense",
      amount: 1200,
      description: "Transport for restock",
      daysAgo: 9,
    },
    {
      type: "withdrawal",
      amount: 5000,
      description: "Owner withdrawal",
      daysAgo: 4,
    },
    {
      type: "expense",
      amount: 850,
      description: "Cleaning supplies",
      daysAgo: 2,
    },
    {
      type: "injection",
      amount: 12000,
      description: "Restock working capital",
      daysAgo: 1,
    },
    {
      ledgerType: "customer_deposit",
      amount: 3000,
      description: "Seed customer deposit",
      party: "Amina Wanjiku",
      reference: "DEP-AMINA-001",
      daysAgo: 7,
    },
  ];
  for (const f of financeSeed) {
    const d = new Date(now);
    d.setDate(d.getDate() - f.daysAgo);
    const cat =
      f.type === "injection"
        ? "owner_capital"
        : f.type === "withdrawal"
          ? "cash_drawer"
          : "general";
    const ledgerType = f.ledgerType || null;
    await dbAdd("finances", {
      type: ledgerType ? "ledger_entry" : f.type,
      ...(ledgerType ? { ledgerType } : {}),
      ...(ledgerType
        ? { accountingEffects: businessLedgerEffects(ledgerType, f.amount) }
        : {}),
      amount: f.amount,
      description: f.description,
      category: ledgerType ? ledgerType : cat,
      date: _seedLocalDateStr(d),
      createdAt: d.toISOString(),
      createdBy: "system",
      account: "cash",
      paymentMethod: "cash",
      ...(f.party ? { party: f.party } : {}),
      ...(f.reference ? { reference: f.reference } : {}),
    });
  }

  // ── Customer credit ledger ───────────────────────────────────────
  const customerSeeds = [
    {
      customerId: "C-0001",
      name: "Amina Wanjiku",
      phone: "0700000101",
      transactions: [
        {
          type: "item",
          itemName: "School uniform shirt",
          qty: 2,
          unitPrice: 850,
          daysAgo: 8,
        },
        { type: "payment", amount: 700, paymentMethod: "Cash", daysAgo: 3 },
      ],
    },
    {
      customerId: "C-0002",
      name: "Brian Otieno",
      phone: "0700000102",
      transactions: [
        {
          type: "item",
          itemName: "Cooking oil 1L",
          qty: 4,
          unitPrice: 320,
          daysAgo: 6,
        },
        { type: "payment", amount: 1280, paymentMethod: "M-Pesa", daysAgo: 1 },
      ],
    },
    {
      customerId: "C-0003",
      name: "Chao Kariuki",
      phone: "0700000103",
      transactions: [
        {
          type: "item",
          itemName: "Extension cable",
          qty: 1,
          unitPrice: 650,
          daysAgo: 5,
        },
        {
          type: "return",
          itemName: "Extension cable",
          qty: 1,
          unitPrice: 200,
          daysAgo: 2,
        },
      ],
    },
    {
      customerId: "C-0004",
      name: "Deka Muli",
      phone: "0700000104",
      transactions: [
        {
          type: "item",
          itemName: "Laundry basket",
          qty: 1,
          unitPrice: 380,
          daysAgo: 7,
        },
        { type: "payment", amount: 600, paymentMethod: "Cash", daysAgo: 4 },
      ],
    },
    {
      customerId: "C-0005",
      name: "Esther Njeri",
      phone: "0700000105",
      transactions: [],
    },
    {
      customerId: "C-0006",
      name: "Farah Hassan",
      phone: "0700000106",
      transactions: [
        {
          type: "item",
          itemName: "LED bulbs",
          qty: 5,
          unitPrice: 180,
          daysAgo: 10,
        },
        {
          type: "item",
          itemName: "Notebook A5",
          qty: 3,
          unitPrice: 80,
          daysAgo: 4,
        },
        { type: "payment", amount: 500, paymentMethod: "M-Pesa", daysAgo: 1 },
      ],
    },
  ];
  for (const customerSeed of customerSeeds) {
    const createdAt = seedDate(12).toISOString();
    const customer = {
      customerId: customerSeed.customerId,
      name: customerSeed.name,
      phone: customerSeed.phone,
      balance: 0,
      totalTaken: 0,
      totalPaid: 0,
      lastDate: "",
      createdAt,
      updatedAt: now.toISOString(),
      fbId: "",
    };
    customer.id = await dbAdd("customers", customer);

    let totalTaken = 0;
    let totalReturns = 0;
    let totalPaid = 0;
    let lastDate = "";
    for (const entry of customerSeed.transactions) {
      const transactionDate = _seedLocalDateStr(seedDate(entry.daysAgo));
      const isPayment = entry.type === "payment";
      const totalValue = isPayment
        ? 0
        : Number(entry.qty) * Number(entry.unitPrice);
      if (entry.type === "item") totalTaken += totalValue;
      if (entry.type === "return") totalReturns += totalValue;
      if (isPayment) totalPaid += Number(entry.amount);
      if (transactionDate > lastDate) lastDate = transactionDate;
      await dbAdd("customer_txns", {
        customerId: customerSeed.customerId,
        customerName: customerSeed.name,
        type: entry.type,
        itemName: entry.itemName || "",
        variant: "",
        size: "",
        qty: entry.qty || 0,
        unitPrice: entry.unitPrice || 0,
        totalValue,
        amount: isPayment
          ? Number(entry.amount)
          : entry.type === "return"
            ? -totalValue
            : totalValue,
        paymentMethod: entry.paymentMethod || "",
        note: "Development sample transaction",
        date: transactionDate,
        createdAt: seedDate(entry.daysAgo).toISOString(),
        fbId: "",
      });
    }
    customer.totalTaken = totalTaken;
    customer.totalPaid = totalPaid;
    customer.balance = totalTaken - totalReturns - totalPaid;
    customer.lastDate = lastDate;
    await dbPut("customers", customer);
  }
}

async function _ensureDevSeedDataCurrent() {
  if (getFirebaseEnv() !== "development" || !DB_NAME.endsWith("_dev")) return;
  if (!db.objectStoreNames.contains("sync_meta")) return;

  const releaseId = _devSeedReleaseId();
  const state = await dbGet("sync_meta", DEV_SEED_STATE_KEY);
  if (state && state.releaseId === releaseId) return;

  const preservedSales = await dbAll(STORES.SALES);
  const preservedBusinessDays = await dbAll(STORES.BDAYS);

  await DB.clearAll([
    STORES.ITEMS,
    STORES.SIZES,
    STORES.FINANCES,
    STORES.TYPES,
    STORES.WISHLIST,
    STORES.DUPLICATE_REVIEWS,
    STORES.DUPLICATE_REVIEW_EVENTS,
    STORES.PURCHASE_BUDGETS,
    "customers",
    "customer_txns",
    "stock_moves",
    "photos",
    "sync_queue",
    "sync_dead_letters",
    "sync_audit",
    "dup_settings",
    "dup_exceptions",
    "dup_groups",
    "dup_decisions",
    "dup_tasks",
    "dup_audit",
    "dup_journal",
  ]);

  await loadTypes();
  await seedDevDatabase({ preserveSales: true });

  if (preservedSales.length) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("sales", "readwrite");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      preservedSales.forEach((sale) => tx.objectStore("sales").put(sale));
    });
  }
  if (preservedBusinessDays.length) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("business_days", "readwrite");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      preservedBusinessDays.forEach((day) =>
        tx.objectStore("business_days").put(day),
      );
    });
  }

  await runStockLedgerMigrationCutover();
  await dbPut("sync_meta", {
    key: DEV_SEED_STATE_KEY,
    releaseId,
    appVersion: APP_VERSION,
    seedDataVersion: DEV_SEED_DATA_VERSION,
    updatedAt: new Date().toISOString(),
  });
  console.log("[DEV SEED] Auto-updated seed data:", releaseId);
}
window.ensureDevSeedDataCurrent = _ensureDevSeedDataCurrent;

// ── Rebuild the Development database with fresh sample data ─────────
// Hard-guarded: refuses to run unless the app is actually in the
// Development environment AND the currently-open database is the
// dev-suffixed one - a rebuild here can never reach production data.
async function rebuildDevDatabaseWithSeed() {
  if (getFirebaseEnv() !== "development" || !DB_NAME.endsWith("_dev")) {
    toast(
      "Error: Rebuild with sample data is only available in Development mode",
      "err",
    );
    return;
  }

  const input = prompt(
    "REBUILD DEVELOPMENT DATABASE\n\n" +
      "This wipes the local development database (" +
      DB_NAME +
      ") only and replaces it with a clean, complete sample dataset for inventory, footwear, " +
      "sales, customers, business days, purchase budgets, wishlist, and finance.\n\n" +
      "Your production data lives in a separate database and is never touched by this.\n\n" +
      "Type SEED to confirm:",
  );
  if (input !== "SEED") {
    toast("Rebuild cancelled", "");
    return;
  }

  try {
    toast("Rebuilding development database...", "");

    const preservedSales = await dbAll(STORES.SALES);
    const preservedBusinessDays = await dbAll(STORES.BDAYS);

    await DB.clearAll([
      STORES.ITEMS,
      STORES.SIZES,
      STORES.FINANCES,
      STORES.TYPES,
      STORES.WISHLIST,
      STORES.DUPLICATE_REVIEWS,
      STORES.DUPLICATE_REVIEW_EVENTS,
      STORES.PURCHASE_BUDGETS,
      "customers",
      "customer_txns",
      "stock_moves",
      "photos",
      "sync_queue",
      "sync_dead_letters",
      "sync_audit",
      "dup_settings",
      "dup_exceptions",
      "dup_groups",
      "dup_decisions",
      "dup_tasks",
      "dup_audit",
      "dup_journal",
    ]);
    if (db.objectStoreNames.contains("sync_meta")) {
      await dbDelete("sync_meta", "stock_ledger_migration");
    }

    allItems = [];
    activeDay = null;
    types = [];
    _selectedWishlistIds.clear();
    _activeWishlistView = "main";
    clearAllPhotoCache();
    _clearAllDayReconKeys();

    await loadTypes();
    await seedDevDatabase({ preserveSales: true });

    if (db.objectStoreNames.contains("sales")) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("sales", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("sales");
        preservedSales.forEach((sale) => store.put(sale));
      });
    }
    if (db.objectStoreNames.contains("business_days")) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("business_days", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("business_days");
        preservedBusinessDays.forEach((day) => store.put(day));
      });
    }
    await runStockLedgerMigrationCutover();
    await loadActiveDay();
    await dbPut("sync_meta", {
      key: DEV_SEED_STATE_KEY,
      releaseId: _devSeedReleaseId(),
      appVersion: APP_VERSION,
      seedDataVersion: DEV_SEED_DATA_VERSION,
      updatedAt: new Date().toISOString(),
    });

    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    updateHeader();
    await updateLowStockBadge();
    await renderWishlistPage();
    await renderPurchaseBudget();
    renderDayState();
    await renderDaySessionsList();

    toast("Development database rebuilt with sample data!", "ok");
    console.log("[DEV SEED] Rebuild complete on " + DB_NAME);
  } catch (e) {
    toast("Error: Rebuild failed: " + e.message, "err");
    console.error("[DEV SEED]", e);
  }
}
window.rebuildDevDatabaseWithSeed = rebuildDevDatabaseWithSeed;

async function resetAllData() {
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
    allItems = [];
    activeDay = null;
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
      updateLowStockBadge();
    } catch (e) {}

    toast("All data cleared - fresh start!", "ok");
    console.log("[RESET] Complete");
  } catch (e) {
    toast("Error: Reset failed: " + e.message, "err");
    console.error("[RESET] Error:", e);
  }
}

const _DATA_STORES = [
  "items",
  "sales",
  "stock_moves",
  "types",
  "day_sessions",
  "business_days",
  "shoe_sizes",
  "finances",
  "wishlist",
  "purchase_budgets",
  "photos",
  "customers",
  "customer_txns",
  "duplicate_reviews",
  "duplicate_review_events",
  "sales_cart_drafts",
  "sync_queue",
  "sync_meta",
  "sync_dead_letters",
  "sync_audit",
];
const _FB_COLLECTIONS = _SYNCABLE_STORES;
const _PRODUCTION_JSON_BACKUP_FORMAT =
  "malimali-production-firestore-backup";

function _clearAllDayReconKeys() {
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

function _preserveUserPrefs() {
  return {
    [KEY_SESSION]: localStorage.getItem(KEY_SESSION),
    [KEY_FIREBASE_ENV]: localStorage.getItem(KEY_FIREBASE_ENV),
    [KEY_SHOE_GROUPS]: localStorage.getItem(KEY_SHOE_GROUPS),
  };
}

function _restoreUserPrefs(keep) {
  localStorage.clear();
  Object.entries(keep).forEach(([k, v]) => {
    if (v) localStorage.setItem(k, v);
  });
}

async function _clearIndexedDbStores() {
  const stores = _DATA_STORES.filter((s) => db.objectStoreNames.contains(s));
  await new Promise((resolve, reject) => {
    const tx = db.transaction(stores, "readwrite");
    tx.onerror = (e) => reject(e.target.error);
    tx.oncomplete = () => resolve();
    stores.forEach((s) => tx.objectStore(s).clear());
  });
  allItems = [];
  activeDay = null;
  types = [];
  clearAllPhotoCache();
}

async function _refreshAppAfterDataChange() {
  await loadTypes();
  allItems = await dbAll("items");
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

// Firebase sync engine is provided by plugins/sync-core/src/sync-engine.js.

function clearDayTabLocks() {
  document
    .querySelectorAll(".nav-btn")
    .forEach((btn) => btn.classList.remove("disabled"));
  const overlay = document.getElementById("day-closed-overlay");
  if (overlay) overlay.classList.remove("show");
}

// ===================================================================
// BUSINESS DAY MANAGEMENT (Finances > Day Activities)
// ===================================================================

let activeDay = null;
let dayCheckTimer = null;
let _warned1145 = null; // date string of the last 11:45 PM warning shown

// ── DATE / TIME HELPERS ──────────────────────────────────────────────
function todayDateStr() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}
function fmtTime(iso) {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
function fmtFullDate(dateStr) {
  return new Date(dateStr + "T12:00:00").toLocaleDateString("en-GB", {
    weekday: "long",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function isDayOpen() {
  return !!activeDay && activeDay.status === "OPEN";
}
async function requireCurrentOpenDay() {
  const today = todayDateStr();
  const activeDate = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : null;
  if (activeDate !== today) await loadActiveDay();
  if (
    !activeDay ||
    (activeDay.businessDate || activeDay.business_date) !== today ||
    activeDay.status !== "OPEN"
  ) {
    toast("Open today's business day before recording sales", "err");
    return null;
  }
  return today;
}

function _businessDaySalesTotals(sales) {
  const totals = {
    revenue: 0,
    profit: 0,
    itemsSold: 0,
    unknownRevenue: 0,
    unknownProfit: 0,
  };
  for (const sale of sales) {
    if (sale.cancelled || sale.status === "cancelled") continue;
    const rawQty = sale.qty;
    const qty =
      rawQty == null || rawQty === ""
        ? 1
        : Number.isFinite(Number(rawQty)) && Number(rawQty) >= 0
          ? Number(rawQty)
          : 0;
    const unitPrice = [
      sale.actualPrice,
      sale.priceUsed,
      sale.sellPrice,
      sale.sell,
    ]
      .map((value) => (value == null || value === "" ? NaN : Number(value)))
      .find((value) => Number.isFinite(value) && value >= 0);
    const recordedRevenue =
      sale.revenue == null || sale.revenue === "" ? NaN : Number(sale.revenue);
    const revenue = Number.isFinite(recordedRevenue)
      ? recordedRevenue
      : Number.isFinite(unitPrice)
        ? unitPrice * qty
        : NaN;
    if (Number.isFinite(revenue)) totals.revenue += revenue;
    else totals.unknownRevenue++;

    const recordedProfit =
      sale.profit == null || sale.profit === "" ? NaN : Number(sale.profit);
    const rawBuyPrice = sale.buyPrice ?? sale.buy;
    const buyPrice =
      rawBuyPrice == null || rawBuyPrice === "" ? NaN : Number(rawBuyPrice);
    const profit = Number.isFinite(recordedProfit)
      ? recordedProfit
      : Number.isFinite(buyPrice) &&
          buyPrice >= 0 &&
          Number.isFinite(revenue)
        ? revenue - buyPrice * qty
        : Number.isFinite(unitPrice) &&
            Number.isFinite(buyPrice) &&
            buyPrice >= 0
          ? qty * (unitPrice - buyPrice)
        : NaN;
    if (Number.isFinite(profit)) totals.profit += profit;
    else totals.unknownProfit++;
    totals.itemsSold += qty;
  }
  return totals;
}

function _saleHasPaymentMethod(sale, method) {
  if (Array.isArray(sale.paymentBreakdown))
    return sale.paymentBreakdown.some(
      (entry) => entry.method === method && Number(entry.amount) > 0,
    );
  return (sale.paymentMethod || "cash") === method;
}

function _businessDayPaymentTotals(sales, method) {
  const totals = { revenue: 0, unknownRevenue: 0 };
  for (const sale of sales) {
    if (sale.cancelled || sale.status === "cancelled") continue;
    if (Array.isArray(sale.paymentBreakdown)) {
      const amount = sale.paymentBreakdown
        .filter((entry) => entry && entry.method === method)
        .reduce((sum, entry) => {
          const value = Number(entry.amount);
          return Number.isFinite(value) && value >= 0 ? sum + value : sum;
        }, 0);
      totals.revenue += amount;
      continue;
    }
    if ((sale.paymentMethod || "cash") !== method) continue;
    const total = _businessDaySalesTotals([sale]);
    totals.revenue += total.revenue;
    totals.unknownRevenue += total.unknownRevenue;
  }
  return totals;
}

function _unknownSalesLabel(count) {
  return `Unavailable for ${count} sale${count === 1 ? "" : "s"}`;
}

// ── LOAD ACTIVE DAY ON APP START ─────────────────────────────────────
// Called once at startup. Finds or creates today's day record.
// Also locks any past days that were left OPEN or CLOSED overnight.
async function loadActiveDay() {
  // Replaced by automatic date-based tracking
  // activeDay kept for backward-compat but not required
  try {
    const today = todayDateStr();
    let bday = await getBusinessDay(today);
    if (!bday) bday = await createDayRecord(today);
    activeDay = bday;
    clearDayTabLocks();
    updateDayBanner();
  } catch (e) {
    console.warn("[DAY]", e.message);
  }
}

async function refreshDayTab() {
  const today = todayDateStr();
  const bday = await getBusinessDay(today);
  activeDay = bday;
  if (bday) {
    updateDayBanner();
    if (isDayOpen()) updateDayLiveStats();
  } else {
    clearDayTabLocks();
  }
  renderDayState();
  renderDaySessionsList();
}

// ── CREATE A NEW DAY RECORD ──────────────────────────────────────────
async function createDayRecord(dateStr) {
  const id = await dbAdd("business_days", {
    businessDate: dateStr,
    business_date: dateStr, // keep for legacy index
    status: "OPEN",
    openedAt: null,
    closedAt: null,
    reopenedCount: 0,
    salesCount: 0,
    revenue: 0,
    profit: 0,
    itemsSold: 0,
    notes: "",
    createdAt: new Date().toISOString(),
  });
  return await dbGet("business_days", id);
}

// ── GET BUSINESS DAY ─────────────────────────────────────────────────
async function getBusinessDay(dateStr) {
  const all = await dbAll("business_days");
  return (
    all.find((d) => (d.businessDate || d.business_date) === dateStr) || null
  );
}

// ── OPEN DAY ─────────────────────────────────────────────────────────
async function openDay() {
  const today = todayDateStr();
  let bday = await getBusinessDay(today);
  if (!bday) bday = await createDayRecord(today);

  if (bday.status === "OPEN") {
    toast("Day is already open!", "err");
    return;
  }
  if (bday.status === "LOCKED") {
    toast("This day is archived.", "err");
    return;
  }

  const isReopen = bday.status === "CLOSED" && !!bday.opened_at;

  if (!bday.opened_at) {
    // First open of the day - snapshot opening stock value
    const [items, shoeSizes, stockMoves] = await Promise.all([
      dbAll("items"),
      dbAll("shoe_sizes"),
      dbAll("stock_moves"),
    ]);
    const stockQuantitySnapshot = buildStockQuantitySnapshot(
      items,
      shoeSizes,
      stockMoves,
    );
    const openingStock = businessLedgerStockValue(
      items,
      shoeSizes,
      stockQuantitySnapshot,
    );
    bday.openingStockCost = openingStock.value;
    bday.openingStockUnknownCostCount = openingStock.unknownCostCount;
    bday.openingStockRetail = businessLedgerStockRetailValue(
      items,
      shoeSizes,
      stockQuantitySnapshot,
    );
  }

  bday.status = "OPEN";
  bday.opened_at = bday.opened_at || new Date().toISOString();
  bday.last_opened_at = new Date().toISOString();
  if (isReopen) bday.reopened_count = (bday.reopened_count || 0) + 1;

  await dbPut("business_days", bday);
  activeDay = bday;
  clearDayTabLocks();
  updateDayBanner();
  updateDayLiveStats();
  renderDaySessionsList();
  toast(
    isReopen ? "Day reopened. Continue recording." : "Business day opened.",
    "ok",
  );
}

// ── CLOSE DAY ────────────────────────────────────────────────────────
async function closeDay() {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("No open day to close.", "err");
    return;
  }

  const sales = await dbAll("sales");
  const _dayDate = activeDay.businessDate || activeDay.business_date;
  const daySales = sales.filter((s) => _historySaleDate(s) === _dayDate);
  const totals = _businessDaySalesTotals(daySales);
  const revenue = totals.revenue;
  const profit = totals.profit;
  const itemsSold = totals.itemsSold;
  const [items, shoeSizes, finances, stockMoves] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
    dbAll("stock_moves"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const stockQuantitySnapshot = buildStockQuantitySnapshot(
    items,
    shoeSizes,
    stockMoves,
  );
  const closingStock = businessLedgerStockValue(
    items,
    shoeSizes,
    stockQuantitySnapshot,
  );
  const closingStockCost = closingStock.value;
  if (todayDateStr() !== _dayDate) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  const totalsUnavailable =
    totals.unknownRevenue > 0 || totals.unknownProfit > 0;
  const margin = totalsUnavailable
    ? "N/A"
    : revenue > 0
      ? ((profit / revenue) * 100).toFixed(1)
      : "0";
  const avgSale =
    totals.unknownRevenue > 0
      ? null
      : daySales.length > 0
        ? revenue / daySales.length
        : 0;
  const openT = activeDay.opened_at ? fmtTime(activeDay.opened_at) : "?";
  const nowT = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

  // Populate summary sheet
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  set(
    "ds-date",
    fmtFullDate(activeDay.businessDate || activeDay.business_date),
  );
  set("ds-time-range", openT + " to " + nowT);
  set(
    "ds-revenue",
    totals.unknownRevenue
      ? _unknownSalesLabel(totals.unknownRevenue)
      : fmt(revenue),
  );
  set(
    "ds-profit",
    totals.unknownProfit
      ? _unknownSalesLabel(totals.unknownProfit)
      : fmt(profit),
  );
  set("ds-margin", totalsUnavailable ? "N/A" : margin + "%");
  set("ds-avg-sale", avgSale == null ? "N/A" : fmt(avgSale));
  set("ds-sales", daySales.length);
  set("ds-items-sold", itemsSold);
  set("ds-custom-price", daySales.filter((s) => s.overridden).length);
  set(
    "ds-opening-stock",
    activeDay.openingStockUnknownCostCount
      ? "N/A"
      : fmt(activeDay.openingStockCost || 0),
  );
  set(
    "ds-closing-stock",
    closingStock.unknownCostCount ? "N/A" : fmt(closingStockCost),
  );
  set("ds-purchases", purchases.count);
  set("ds-purchases-val", fmt(purchases.value));

  // Stock movement bar
  const opening = activeDay.openingStockCost || 0;
  const pct =
    activeDay.openingStockUnknownCostCount || closingStock.unknownCostCount
      ? null
      : opening > 0
        ? Math.round(((opening - closingStockCost) / opening) * 100)
        : 0;
  const bar = document.getElementById("ds-stock-bar");
  const lbl = document.getElementById("ds-stock-pct-label");
  if (bar) bar.style.width = Math.max(0, Math.min(100, pct || 0)) + "%";
  if (lbl) lbl.textContent = pct == null ? "N/A" : pct + "%";

  // Verdict
  const verdictEl = document.getElementById("ds-verdict");
  if (verdictEl) {
    let verdict = totalsUnavailable
      ? "Profit margin unavailable because some sales lack cost or price data."
      : "Quiet day. " + daySales.length + " sales.";
    let vBg = "var(--surface2)",
      vColor = "var(--muted)";
    if (!totalsUnavailable && daySales.length > 0) {
      const m = parseFloat(margin);
      if (m >= 30) {
        verdict = "Excellent! " + margin + "% margin.";
        vBg = "var(--green-light)";
        vColor = "var(--green)";
      } else if (m >= 15) {
        verdict = "Good day! " + margin + "% margin.";
        vBg = "var(--green-light)";
        vColor = "var(--green)";
      } else {
        verdict = "Decent. " + margin + "% margin.";
        vBg = "var(--amber-light)";
        vColor = "var(--amber)";
      }
    }
    verdictEl.style.cssText =
      "background:" +
      vBg +
      ";color:" +
      vColor +
      ";border:1px solid " +
      vColor +
      ";border-radius:var(--r);padding:14px 16px;margin-bottom:14px;text-align:center;";
    verdictEl.innerHTML =
      '<div style="font-size:16px;font-weight:800;">' + verdict + "</div>";
  }

  // Notes reset
  const notes = document.getElementById("ds-notes");
  if (notes) notes.value = "";

  // Show confirm button, hide pause button
  const confirmBtn = document.getElementById("ds-confirm-btn");
  const pauseBtn = document.getElementById("ds-pause-btn");
  if (confirmBtn) {
    confirmBtn.style.display = "block";
    confirmBtn.textContent = "Confirm Close Day";
  }
  if (pauseBtn) pauseBtn.style.display = "none";

  document.getElementById("day-summary-sheet").classList.add("open");
}

// ── CONFIRM CLOSE ────────────────────────────────────────────────────
async function confirmCloseDay() {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    document.getElementById("day-summary-sheet")?.classList.remove("open");
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  const notes = (document.getElementById("ds-notes") || {}).value || "";
  const now = new Date();
  const sales = await dbAll("sales");
  const _dayDate = activeDay.businessDate || activeDay.business_date;
  const daySales = sales.filter((s) => _historySaleDate(s) === _dayDate);
  const totals = _businessDaySalesTotals(daySales);
  const [items, shoeSizes, finances, stockMoves] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
    dbAll("stock_moves"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const stockQuantitySnapshot = buildStockQuantitySnapshot(
    items,
    shoeSizes,
    stockMoves,
  );
  const closingStock = businessLedgerStockValue(
    items,
    shoeSizes,
    stockQuantitySnapshot,
  );

  if (todayDateStr() !== _dayDate) {
    await loadActiveDay();
    document.getElementById("day-summary-sheet")?.classList.remove("open");
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return;
  }
  activeDay.status = "CLOSED";
  activeDay.closed_at = now.toISOString();
  activeDay.notes = notes;
  activeDay.salesCount = daySales.length;
  activeDay.revenue = totals.revenue;
  activeDay.profit = totals.profit;
  activeDay.itemsSold = totals.itemsSold;
  activeDay.unknownRevenueCount = totals.unknownRevenue;
  activeDay.unknownProfitCount = totals.unknownProfit;
  activeDay.purchasesCount = purchases.count;
  activeDay.purchaseCost = purchases.value;
  activeDay.closingStockCost = closingStock.value;
  activeDay.closingStockUnknownCostCount = closingStock.unknownCostCount;

  await dbPut("business_days", activeDay);
  document.getElementById("day-summary-sheet").classList.remove("open");
  clearDayTabLocks();
  updateDayBanner();
  renderDaySessionsList();
  renderDashboard();
  toast("Day closed. You can reopen it from Finances > Day Activities.", "ok");
  scheduleSync();
}

// cancelCloseDay: handled by day reconciliation flow below

// ── BANNER LIVE CLOCK - refresh duration display every minute ────────
let _bannerClockTimer = null;
function startBannerClock() {
  if (_bannerClockTimer) clearInterval(_bannerClockTimer);
  _bannerClockTimer = setInterval(() => {
    if (isDayOpen()) updateDayBanner(); // refreshes the "Xh Ym running" text
  }, 60000);
}

// ── AUTO SCHEDULER ───────────────────────────────────────────────────
// Checks every 30s for time-triggered actions
// ── VOID SALE ─────────────────────────────────────────────────────
async function _deleteLocalRevenueForSale(saleId) {
  const localFin = await dbAll("finances");
  for (const f of localFin) {
    if (f.type === "revenue" && f.saleId === saleId) {
      await dbDelete("finances", f.id);
    }
  }
}

function canMutateSale(sale) {
  if (!currentUser || !["super", "user"].includes(currentUser.role))
    return false;
  if (!activeDay || activeDay.status !== "OPEN") return false;
  const saleDate = sale?.businessDate || sale?.business_date;
  const activeDate = activeDay.businessDate || activeDay.business_date;
  return !saleDate || saleDate === activeDate;
}

async function deleteSaleMonitorRows(saleId) {
  if (!db.objectStoreNames.contains("wishlist")) return;
  const monitorRows = (await dbAll("wishlist")).filter(
    (wish) =>
      wish.source === "sale-monitor" && String(wish.saleId) === String(saleId),
  );
  for (const row of monitorRows) {
    await cascadeDeleteRecord("wishlist", row.id, row);
  }
}

async function voidSale(saleId) {
  try {
    const sale = await dbGet("sales", saleId);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    if (!canMutateSale(sale)) {
      toast("This sale cannot be voided by your account or on this day", "err");
      return;
    }
    const quantity = Number(sale.qty == null ? 1 : sale.qty);
    const message =
      'Void sale of "' +
      (sale.itemName || sale.itemCode || "item") +
      '"' +
      (sale.itemSize ? " (Size " + sale.itemSize + ")" : "") +
      " × " +
      quantity +
      " for " +
      fmt(sale.revenue || 0) +
      "?\n\nStock will be restored.";
    if (!confirm(message)) return;
    const lockId = sale.itemId == null ? "unlinked:" + sale.id : sale.itemId;
    const saleRevision =
      sale._syncMutationId ||
      sale.updatedAt ||
      JSON.stringify([sale.qty, sale.actualPrice, sale.revenue, sale.itemId]);
    await withSaleLock(lockId, () => _voidSaleUnlocked(saleId, saleRevision));
  } catch (error) {
    console.error("[voidSale]", error);
    toast(
      "Sale could not be voided: " + (error.message || "Unknown error"),
      "err",
    );
  }
}

async function buildMissingSaleItemRecovery(sale) {
  const itemId = Number(sale.itemId);
  if (!Number.isSafeInteger(itemId) || itemId < 1)
    throw new Error("The sale has no valid original item ID to recover.");
  const code = String(sale.itemCode || "").trim();
  if (!code)
    throw new Error(
      "The sale has no product code, so its item cannot be recovered automatically.",
    );
  const items = await dbAll("items");
  const existingIdMatch = items.find(
    (item) => String(item.id) === String(itemId),
  );
  if (existingIdMatch) return { item: existingIdMatch, created: false };
  const duplicateCore =
    typeof window !== "undefined" ? window.DuplicateManagerCore : null;
  const normalizeCode =
    duplicateCore?.normalizer?.normalizeCode ||
    ((value) => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const normalizedCode = normalizeCode(code);
  if (
    items.some(
      (item) =>
        normalizeCode(item.code) === normalizedCode,
    )
  )
    throw new Error(
      "Another item already uses this product code. Resolve the match in Duplicate Manager before voiding.",
    );
  const rawSize = sale.itemSize ?? sale.size;
  const footwearSize =
    rawSize != null &&
    String(rawSize).trim() !== "" &&
    Number.isInteger(Number(rawSize))
      ? Number(rawSize)
      : null;
  const buyPrice = Number(sale.buyPrice);
  const sellPrice = Number(sale.priceUsed ?? sale.sellPrice);
  const now = new Date().toISOString();
  return {
    item: {
      id: itemId,
      code,
      name: String(sale.itemName || code),
      type:
        String(sale.itemType || sale.type || "") ||
        types[0]?.name ||
        "Recovered",
      buyPrice: Number.isFinite(buyPrice) ? Math.max(0, buyPrice) : 0,
      sellPrice: Number.isFinite(sellPrice) ? Math.max(0, sellPrice) : 0,
      qty: 0,
      qtyCache: 0,
      isRecord: Boolean(sale.isRecord),
      isShoe: footwearSize != null,
      hasVariants: false,
      recoveredFromSaleId: sale.id,
      createdAt: sale.date || now,
      updatedAt: now,
      updatedBy: currentUser ? currentUser.username : "system",
      ...(sale.itemFbId ? { fbId: String(sale.itemFbId) } : {}),
    },
    created: true,
  };
}

async function _voidSaleUnlocked(saleId, expectedRevision) {
  let voidCommitted = false;
  try {
    const _voidSale = await dbGet("sales", saleId);
    if (!_voidSale) {
      toast("Sale not found", "err");
      return;
    }
    if (!canMutateSale(_voidSale)) {
      toast("This sale cannot be voided by your account or on this day", "err");
      return;
    }
    const sale = await dbGet("sales", saleId);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    const currentRevision =
      sale._syncMutationId ||
      sale.updatedAt ||
      JSON.stringify([sale.qty, sale.actualPrice, sale.revenue, sale.itemId]);
    if (currentRevision !== expectedRevision) {
      toast("Sale changed while confirming. Reopen it and try again.", "err");
      return;
    }
    if (sale.cancelled || sale.status === "cancelled") {
      toast("This sale is already cancelled.", "info");
      return;
    }
    let item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    let recoveredMissingItem = false;
    if (sale.itemId != null && !item) {
      const restoreMessage = sale.isRecord
        ? "The original inventory item is missing. Recreate it from this sale's saved product details and then void the sale?"
        : "The original inventory item is missing. Recreate it from this sale's saved product details and then void the sale? Stock will be restored to the recovered item.";
      const restoreOriginal = confirm(
        restoreMessage,
      );
      if (!restoreOriginal) {
        toast(
          "Sale was not voided. Restore the original item and try again.",
          "info",
        );
        return;
      }
      const recovery = await buildMissingSaleItemRecovery(sale);
      item = recovery.item;
      recoveredMissingItem = recovery.created;
    }
    if (item?.status === "merged")
      item = await resolveMergedInventoryItem(item);
    let shoeSize = null;
    if (item?.isShoe && (sale.itemSize || sale.size)) {
      const sizes = await getShoeSizes(item.code);
      shoeSize = sizes.find(
        (record) =>
          Number(record.size) === Number(sale.itemSize || sale.size),
      );
      if (!shoeSize) {
        if (!recoveredMissingItem) {
          toast("Cannot void sale: original shoe size is missing", "err");
          return;
        }
        const size = Number(sale.itemSize || sale.size);
        if (!Number.isInteger(size)) {
          toast("Cannot recover sale: footwear size is invalid", "err");
          return;
        }
        const codeSize = item.code + "_" + size;
        const conflictingSize = (await dbAll("shoe_sizes")).find(
          (record) => record.codeSize === codeSize,
        );
        if (conflictingSize) {
          toast(
            "Cannot recover sale: the footwear size code is already in use.",
            "err",
          );
          return;
        }
        shoeSize = {
          itemId: item.id,
          itemCode: item.code,
          codeSize,
          size,
          buyPrice: item.buyPrice,
          sellPrice: item.sellPrice,
          qty: 0,
          qtyCache: 0,
          isRecord: item.isRecord,
        };
      }
    }
    const saleRecordOnly =
      sale.isRecord == null
        ? isStockRecordOnly(item, shoeSize)
        : Boolean(sale.isRecord);
    if (sale.qty == null || sale.qty === "") {
      toast("Cannot void sale: recorded quantity is missing", "err");
      return;
    }
    const restoreQty = Number(sale.qty);
    if (!Number.isInteger(restoreQty) || restoreQty < 1) {
      toast("Cannot void sale: recorded quantity is invalid", "err");
      return;
    }

    let stockItem = recoveredMissingItem ? item : null;
    let stockSize = recoveredMissingItem ? shoeSize : null;
    if (item && !saleRecordOnly) {
      if (shoeSize) {
        const available =
          shoeSize.id == null
            ? 0
            : await readableStockQty(
                { ...shoeSize, isRecord: false },
                shoeSize.id,
              );
        shoeSize.qty = available + restoreQty;
        shoeSize.qtyCache = shoeSize.qty;
        shoeSize.updatedAt = new Date().toISOString();
        const allSizes = await getShoeSizes(item.code);
        if (!allSizes.includes(shoeSize)) allSizes.push(shoeSize);
        item.qty = allSizes.reduce(
          (total, size) =>
            total +
            (size === shoeSize ||
            (shoeSize.id != null &&
              String(size.id) === String(shoeSize.id))
              ? shoeSize.qty
              : isStockRecordOnly(item, size)
                ? 0
                : Number(size.qty || 0)),
          0,
        );
        stockSize = shoeSize;
      } else {
        item.qty = (await readableStockQty(item)) + restoreQty;
      }
      item.qtyCache = Number(item.qty || 0);
      item.updatedAt = new Date().toISOString();
      stockItem = item;
    }

    const finances = db.objectStoreNames.contains("finances")
      ? (await dbAll("finances")).filter(
          (entry) =>
            entry.type === "revenue" &&
            String(entry.saleId) === String(sale.id),
        )
      : [];
    const monitorRows = db.objectStoreNames.contains("wishlist")
      ? (await dbAll("wishlist")).filter(
          (wish) =>
            wish.source === "sale-monitor" &&
            String(wish.saleId) === String(sale.id),
        )
      : [];
    sale.fbId = sale.fbId || stableSaleFbId(sale);
    await persistSaleVoidAtomically({
      sale,
      item: stockItem,
      createItem: recoveredMissingItem,
      shoeSize: stockSize,
      restoreQty,
      finances,
      monitorRows,
    });
    voidCommitted = true;
    scheduleSync();
    closeSaleDetailSheet();
    toast("Sale cancelled - stock restored", "ok");

    // Refresh
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    if (activeDay) updateDayLiveStats();
    try {
      await renderHistoryPage();
    } catch (_) {
      /* intentionally ignored */
    }
  } catch (e) {
    console.error("[voidSale]", e);
    toast(
      voidCommitted
        ? "Sale was voided, but a screen refresh failed: " + e.message
        : "Error: " + e.message,
      "err",
    );
  }
}

function startDayTimer() {
  /* replaced by automatic date tracking */
}
async function lockBusinessDay(bday) {
  bday.status = "LOCKED";
  bday.final_locked_at = new Date().toISOString();
  await dbPut("business_days", bday);
}

// ── DAY BANNER ───────────────────────────────────────────────────────
function updateDayBanner() {
  if (!activeDay) return;
  const {
    status,
    opened_at,
    closed_at,
    last_opened_at,
    auto_closed,
    reopened_count,
  } = activeDay;
  const banner = document.getElementById("day-banner");
  const icon = document.getElementById("day-banner-icon");
  const badge = document.getElementById("day-status-badge");
  const title = document.getElementById("day-banner-title");
  const sub = document.getElementById("day-banner-sub");
  const actionArea = document.getElementById("day-action-area");
  const liveSection = document.getElementById("day-live");
  if (!banner) return;

  const BTN =
    "width:100%;padding:16px;border:none;border-radius:var(--r);font-size:16px;font-weight:800;cursor:pointer;font-family:var(--sans);";

  if (status === "OPEN") {
    const mins = opened_at
      ? Math.floor((Date.now() - new Date(opened_at)) / 60000)
      : 0;
    const dur =
      mins < 60 ? mins + "m" : Math.floor(mins / 60) + "h " + (mins % 60) + "m";
    banner.style.cssText =
      "background:var(--green-light);border:2px solid #a8d8b5;border-radius:var(--r-lg);padding:20px 18px;margin-bottom:14px;text-align:center;";
    if (icon) icon.textContent = "Open";
    badge.textContent = "OPEN";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:#dcfce7;color:#16a34a;";
    title.textContent = "Business Day Open";
    title.style.color = "var(--green)";
    if (sub)
      sub.textContent =
        "Opened " +
        fmtTime(opened_at) +
        " - " +
        dur +
        " running" +
        (reopened_count > 0 ? " - Reopened " + reopened_count + "x" : "");
    if (actionArea) actionArea.innerHTML = ""; // Day tab handles its own buttons now
    clearDayTabLocks();
    updateDayLiveStats();
  } else if (status === "CLOSED") {
    banner.style.cssText =
      "background:#fef3c7;border:2px solid #f5d9a0;border-radius:var(--r-lg);padding:20px 18px;margin-bottom:14px;text-align:center;";
    if (icon) icon.textContent = "Closed";
    badge.textContent = "CLOSED";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:#fef3c7;color:#92400e;";
    title.textContent = "Business Day Closed";
    title.style.color = "#d97706";
    if (sub)
      sub.textContent = closed_at
        ? "Closed at " +
          fmtTime(closed_at) +
          (auto_closed ? " - auto" : "") +
          (reopened_count > 0
            ? " - Opened " + (reopened_count + 1) + "x today"
            : "") +
          " - Tap to reopen"
        : "Tap Open Day to begin - " + fmtFullDate(todayDateStr());
    if (actionArea) actionArea.innerHTML = "";
    clearDayTabLocks();
    updateDayLiveStats();
  } else if (status === "LOCKED") {
    banner.style.cssText =
      "background:var(--surface2);border:2px solid var(--border);border-radius:var(--r-lg);padding:20px 18px;margin-bottom:14px;text-align:center;";
    if (icon) icon.textContent = "Locked";
    badge.textContent = "LOCKED";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:var(--surface2);color:var(--muted);";
    title.textContent = "Archived Day";
    title.style.color = "var(--muted)";
    if (sub)
      sub.textContent =
        fmtFullDate(activeDay.businessDate || activeDay.business_date) +
        " - archived";
    if (actionArea) actionArea.innerHTML = "";
    clearDayTabLocks();
    updateDayLiveStats();
  }
}

// ── LIVE STATS - full cash flow summary ─────────────────────────────
async function updateDayLiveStats() {
  // Always the real calendar date - same as the Dashboard's "Today" filter -
  // so these live figures never drift out of sync with it. (activeDay.businessDate
  // can lag behind if the app stays open across midnight without a reload.)
  const today = todayDateStr();
  const [sales, fins, customerTransactions] = await Promise.all([
    dbAll("sales"),
    dbAll("finances"),
    dbAll("customer_txns"),
  ]);
  const ledgerEntries = buildBusinessLedgerData(
    fins,
    sales,
    customerTransactions,
  ).entries;
  const dayLedgerEntries = ledgerEntries.filter(
    (entry) => (entry.date || "").slice(0, 10) === today,
  );
  const cashFlows = businessLedgerCashMovementTotals(
    businessLedgerCashMovementsForDay(ledgerEntries, today),
  );

  // Filter to today
  const daySales = sales.filter((s) => _historySaleDate(s) === today);
  const dayFins = fins.filter(
    (e) => (e.date || (e.createdAt || "").split("T")[0]).slice(0, 10) === today,
  );

  // ── Sales split by payment method ──────────────────────────
  const cashSales = daySales.filter((s) => _saleHasPaymentMethod(s, "cash"));
  const mpesaSales = daySales.filter((s) => _saleHasPaymentMethod(s, "mpesa"));
  const dayTotals = _businessDaySalesTotals(daySales);
  const cashTotals = _businessDayPaymentTotals(daySales, "cash");
  const mpesaTotals = _businessDayPaymentTotals(daySales, "mpesa");
  const tillTotals = _businessDayPaymentTotals(daySales, "till");
  const tillSales = daySales.filter((s) => _saleHasPaymentMethod(s, "till"));
  const cashRev = cashTotals.revenue;
  const mpesaRev = mpesaTotals.revenue;
  const tillRev = tillTotals.revenue;
  const totalRev = dayTotals.revenue;
  const totalProf = dayTotals.profit;
  const revenueUnavailable = dayTotals.unknownRevenue > 0;
  const profitUnavailable = dayTotals.unknownProfit > 0;
  const margin =
    revenueUnavailable || profitUnavailable
      ? null
      : totalRev > 0
        ? (totalProf / totalRev) * 100
        : 0;
  const salesCount = daySales.length;

  // ── Finance entries today ──────────────────────────────────
  const sumDayTypes = (types) =>
    dayLedgerEntries
      .filter((entry) => types.includes(entry.ledgerType))
      .reduce((total, entry) => total + Math.abs(entry.amount || 0), 0);
  const injected = sumDayTypes(["injection", "investment"]);
  const purchases = businessLedgerStockPurchaseSummary(fins, today);
  const stockBought = purchases.value;
  const expenses = sumDayTypes(["expense", "wages", "rent", "damages"]);
  const withdrawn = sumDayTypes(["withdrawal", "personal_usage"]);

  // ── Cash position ──────────────────────────────────────────
  const opening = _getDayRecon(today)?.opening;
  const cashAtHand =
    opening == null
      ? null
      : Number(opening.cash || 0) +
        dayLedgerEntries.reduce(
          (total, entry) => total + businessLedgerAccountEffect(entry, "cash"),
          0,
        );
  const mpesaBal =
    opening == null
      ? null
      : Number(opening.mpesa || 0) +
        dayLedgerEntries.reduce(
          (total, entry) => total + businessLedgerAccountEffect(entry, "mpesa"),
          0,
        );
  const netFlow = cashFlows.net;
  const totalIn = cashFlows.moneyIn;
  const totalOut = cashFlows.moneyOut;

  // ── Populate UI ────────────────────────────────────────────
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  const setColor = (id, c) => {
    const el = document.getElementById(id);
    if (el) el.style.color = c;
  };

  // Money In
  set(
    "day-cash-sales",
    cashTotals.unknownRevenue
      ? _unknownSalesLabel(cashTotals.unknownRevenue)
      : fmt(cashRev),
  );
  set(
    "day-cash-sales-count",
    cashSales.length + " sale" + (cashSales.length !== 1 ? "s" : ""),
  );
  set(
    "day-mpesa-sales",
    mpesaTotals.unknownRevenue
      ? _unknownSalesLabel(mpesaTotals.unknownRevenue)
      : fmt(mpesaRev),
  );
  set(
    "day-mpesa-sales-count",
    mpesaSales.length + " sale" + (mpesaSales.length !== 1 ? "s" : ""),
  );
  set(
    "day-till-sales",
    tillTotals.unknownRevenue
      ? _unknownSalesLabel(tillTotals.unknownRevenue)
      : fmt(tillRev),
  );
  set(
    "day-till-sales-count",
    tillSales.length + " sale" + (tillSales.length !== 1 ? "s" : ""),
  );
  set("day-injected", fmt(injected));
  const injEntries = dayFins.filter(
    (e) => e.type === "injection" || e.type === "investment",
  );
  set(
    "day-injected-desc",
    injEntries.length
      ? injEntries
          .map((e) => e.description || "Injection")
          .slice(0, 2)
          .join(", ")
      : "no injections today",
  );
  set("day-total-in", fmt(totalIn) + (revenueUnavailable ? " (incomplete)" : ""));
  set("day-money-in", fmt(totalIn) + (revenueUnavailable ? " (incomplete)" : ""));
  set("day-money-out", fmt(totalOut));
  // Money Out
  set("day-stock-purchased", fmt(stockBought));
  set(
    "day-stock-purchased-desc",
    purchases.count
      ? purchases.count +
          " purchase" +
          (purchases.count !== 1 ? "s" : "")
      : "no purchases today",
  );
  set("day-expenses", fmt(expenses));
  const expEntries = dayLedgerEntries.filter((entry) =>
    ["expense", "wages", "rent", "damages"].includes(entry.ledgerType),
  );
  set(
    "day-expenses-desc",
    expEntries.length
      ? expEntries.length + " expense" + (expEntries.length !== 1 ? "s" : "")
      : "no expenses today",
  );
  set("day-withdrawn", fmt(withdrawn));
  const wdEntries = dayLedgerEntries.filter((entry) =>
    ["withdrawal", "personal_usage"].includes(entry.ledgerType),
  );
  set(
    "day-withdrawn-desc",
    wdEntries.length
      ? wdEntries.length + " withdrawal" + (wdEntries.length !== 1 ? "s" : "")
      : "none today",
  );
  set("day-total-out", fmt(totalOut));

  // Cash position
  set(
    "day-cash-at-hand",
    cashAtHand == null
      ? "Record opening balance"
      : (cashAtHand >= 0 ? "" : "-") + fmt(Math.abs(cashAtHand)),
  );
  set(
    "day-mpesa-balance",
    mpesaBal == null ? "Record opening balance" : fmt(mpesaBal),
  );
  set(
    "day-net-flow",
    (netFlow >= 0 ? "+" : "") +
      fmt(netFlow) +
      (revenueUnavailable ? " (incomplete)" : ""),
  );
  setColor(
    "day-cash-at-hand",
    cashAtHand == null
      ? "var(--muted)"
      : cashAtHand >= 0
        ? "var(--accent)"
        : "var(--red)",
  );
  setColor("day-net-flow", netFlow >= 0 ? "var(--green)" : "var(--red)");
  const netEl = document.getElementById("day-net-flow");
  if (netEl && netEl.closest) {
    const wrap = netEl.closest('div[style*="green-light"]');
    if (wrap)
      wrap.style.background =
        netFlow >= 0 ? "var(--green-light)" : "var(--red-light)";
  }

  // Sales breakdown
  set("day-sales-count", salesCount);
  set(
    "day-revenue",
    revenueUnavailable
      ? _unknownSalesLabel(dayTotals.unknownRevenue)
      : fmt(totalRev),
  );
  set(
    "day-profit",
    profitUnavailable
      ? _unknownSalesLabel(dayTotals.unknownProfit)
      : fmt(totalProf),
  );
  set("day-margin-pct", margin == null ? "N/A" : margin.toFixed(1) + "%");
  setColor(
    "day-margin-pct",
    margin == null
      ? "var(--muted)"
      : margin >= 20
        ? "var(--green)"
        : margin >= 10
          ? "#d97706"
          : "var(--red)",
  );

  // ── Sales + Finance transactions list ─────────────────────
  const sl = document.getElementById("day-sales-list");
  if (sl) {
    // Merge sales and finance entries into one timeline
    const txns = [
      ...daySales.map((s) => ({
        time: s.date || s.createdAt,
        type: "sale",
        label:
          (s.itemName || s.itemCode || "Sale") +
          (s.itemSize ? "  - " + s.itemSize : ""),
        sub: (s.qty || 1) + " pc" + ((s.qty || 1) !== 1 ? "s" : ""),
        amt: s.revenue || 0,
        color: "var(--green)",
        sign: "+",
        id: s.id,
        canVoid: true,
      })),
      ...dayFins.map((e) => {
        const isMinus =
          e.type === "expense" ||
          e.type === "withdrawal" ||
          e.type === "stock_purchase";
        const icons = {
          injection: "Inject",
          investment: "Invest",
          stock_purchase: "Stock",
          expense: "Expense",
          withdrawal: "Withdraw",
          other: "Other",
        };
        return {
          time: e.date ? e.date + "T12:00:00" : e.createdAt,
          type: "finance",
          label: icons[e.type] || "Other" + " " + (e.description || e.type),
          sub: e.type.replace("_", " "),
          amt: e.amount || 0,
          color: isMinus ? "var(--red)" : "var(--green)",
          sign: isMinus ? "-" : "+",
          id: e.id,
          canVoid: false,
        };
      }),
    ].sort((a, b) => new Date(b.time) - new Date(a.time));

    if (!txns.length) {
      sl.innerHTML = '<div class="day-empty">No transactions yet today</div>';
    } else {
      sl.innerHTML = txns
        .map(
          (t) =>
            `<div class="day-txn-row">
          <div style="flex:1;min-width:0;">
            <div class="day-txn-label">${escapeHtml(t.label)}</div>
            <div class="day-txn-sub">${t.time ? fmtTime(t.time) : ""} - ${t.sub}</div>
          </div>
          <div class="day-txn-amt" style="color:${t.color};">${t.sign}${fmt(t.amt)}</div>
          ${t.canVoid && isDayOpen() ? `<button onclick="voidSale(${t.id})" style="font-size:9px;padding:3px 8px;background:var(--red-light);color:var(--red);border:1px solid var(--red);border-radius:4px;cursor:pointer;font-weight:700;flex-shrink:0;">Void</button>` : ""}
        </div>`,
        )
        .join("");
    }
  }
}

// ── PAST SESSIONS LIST ────────────────────────────────────────────────
async function renderDaySessionsList() {
  const all = await dbAll("business_days");
  const today = todayDateStr();
  const past = all
    .filter(
      (d) =>
        (d.businessDate || d.business_date) !== today &&
        (d.status === "CLOSED" || d.status === "LOCKED"),
    )
    .sort((a, b) =>
      (b.businessDate || b.business_date || "").localeCompare(
        a.businessDate || a.business_date || "",
      ),
    );

  const list = document.getElementById("day-sessions-list");
  if (!list) return;

  if (!past.length) {
    list.innerHTML =
      '<div style="color:var(--muted);font-size:13px;padding:8px 0;">No past sessions yet</div>';
    return;
  }

  list.innerHTML = past
    .map((s) => {
      const revenueUnavailable =
        s.unknownRevenueCount > 0 ||
        (s.salesCount > 0 &&
          (s.revenue == null || !Number.isFinite(Number(s.revenue))));
      const profitUnavailable =
        s.unknownProfitCount > 0 ||
        (s.salesCount > 0 &&
          (s.profit == null || !Number.isFinite(Number(s.profit))));
      const profitColor = profitUnavailable
        ? "var(--muted)"
        : (s.profit || 0) >= 0
          ? "var(--green)"
          : "var(--red)";
      const revenueLabel = revenueUnavailable
        ? _unknownSalesLabel(s.unknownRevenueCount || 1)
        : fmt(s.revenue || 0);
      const profitLabel = profitUnavailable
        ? _unknownSalesLabel(s.unknownProfitCount || 1)
        : fmt(s.profit || 0);
      const locked = s.status === "LOCKED";
      return (
        '<div class="card" style="margin-bottom:8px;padding:14px;cursor:pointer;" onclick="viewPastSession(' +
        s.id +
        ')">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
        "<div>" +
        '<div style="font-size:14px;font-weight:800;color:var(--text);">' +
        fmtFullDate(s.businessDate || s.business_date) +
        "</div>" +
        '<div style="font-size:11px;color:var(--muted);font-family:var(--mono);margin-top:2px;">' +
        (s.openedAt || s.opened_at ? fmtTime(s.openedAt || s.opened_at) : "-") +
        " to " +
        (s.closedAt || s.closed_at
          ? fmtTime(s.closedAt || s.closed_at)
          : "auto") +
        ((s.reopenedCount || s.reopened_count || 0) > 0
          ? " - Reopened " + (s.reopenedCount || s.reopened_count) + "x"
          : "") +
        "</div>" +
        "</div>" +
        (locked
          ? '<span style="font-size:10px;background:var(--surface2);color:var(--muted);padding:2px 8px;border-radius:20px;font-weight:700;"><i class="fa-solid fa-lock" style="margin-right:3px;"></i>Locked</span>'
          : '<span style="font-size:10px;background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:20px;font-weight:700;"><i class="fa-solid fa-moon" style="margin-right:3px;"></i>Closed</span>') +
        "</div>" +
        '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">' +
        '<div style="text-align:center;background:var(--surface2);border-radius:8px;padding:8px 4px;"><div style="font-size:14px;font-weight:800;font-family:var(--mono);color:var(--accent2);">' +
        revenueLabel +
        '</div><div style="font-size:10px;color:var(--muted);">Revenue</div></div>' +
        '<div style="text-align:center;background:var(--surface2);border-radius:8px;padding:8px 4px;"><div style="font-size:14px;font-weight:800;font-family:var(--mono);color:' +
        profitColor +
        ';">' +
        profitLabel +
        '</div><div style="font-size:10px;color:var(--muted);">Profit</div></div>' +
        '<div style="text-align:center;background:var(--surface2);border-radius:8px;padding:8px 4px;"><div style="font-size:14px;font-weight:800;font-family:var(--mono);color:var(--accent);">' +
        (s.salesCount || 0) +
        '</div><div style="font-size:10px;color:var(--muted);">Sales</div></div>' +
        "</div>" +
        (s.notes
          ? '<div style="margin-top:8px;font-size:12px;color:var(--muted);font-style:italic;">"' +
            s.notes +
            '"</div>'
          : "") +
        "</div>"
      );
    })
    .join("");
}

// ── View past session detail ──────────────────────────────────────────
async function viewPastSession(id) {
  try {
    const bday = await dbGet("business_days", id);
    if (!bday) {
      toast("Session not found", "err");
      return;
    }
    const content = document.getElementById("past-session-content");
    const sheet = document.getElementById("past-session-sheet");
    if (!content || !sheet) {
      toast("Past session details are unavailable", "err");
      return;
    }

    const date = bday.businessDate || bday.business_date || "";
    const movements = await _pastSessionCashMovementsForDate(date);
    const totals = businessLedgerCashMovementTotals(movements);
    const revenueUnavailable =
      bday.unknownRevenueCount > 0 ||
      (bday.salesCount > 0 &&
        (bday.revenue == null || !Number.isFinite(Number(bday.revenue))));
    const profitUnavailable =
      bday.unknownProfitCount > 0 ||
      (bday.salesCount > 0 &&
        (bday.profit == null || !Number.isFinite(Number(bday.profit))));
    const revenue = revenueUnavailable
      ? _unknownSalesLabel(bday.unknownRevenueCount || 1)
      : fmt(bday.revenue || 0);
    const profit = profitUnavailable
      ? _unknownSalesLabel(bday.unknownProfitCount || 1)
      : fmt(bday.profit || 0);
    const transactionRows = movements.length
      ? movements
          .map(({ entry, movement, amount }) => {
            const account =
              entry.ledgerType === "account_transfer"
                ? (BUSINESS_LEDGER_ACCOUNTS[
                    normalizeBusinessLedgerAccount(entry.fromAccount)
                  ] || "Unassigned") +
                  " → " +
                  (BUSINESS_LEDGER_ACCOUNTS[
                    normalizeBusinessLedgerAccount(entry.toAccount)
                  ] || "Unassigned")
                : BUSINESS_LEDGER_ACCOUNTS[entry.account] ||
                  entry.account ||
                  "Unassigned";
            const title = entry.label || "Business transaction";
            const details = [entry.cashFlowType, entry.description]
              .filter(Boolean)
              .join(" · ");
            const sign =
              movement === 0
                ? "↔ "
                : movement > 0
                  ? "+ "
                  : "− ";
            const color =
              movement > 0
                ? "var(--green)"
                : movement < 0
                  ? "var(--red)"
                  : "var(--muted)";
            return (
              '<div style="display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start;padding:9px 0;border-bottom:1px solid var(--border);">' +
              '<div style="min-width:0;"><div style="font-size:12px;font-weight:700;">' +
              escapeHtml(title) +
              '</div><div style="font-size:10px;color:var(--muted);overflow-wrap:anywhere;">' +
              escapeHtml(details || account) +
              (details ? " · " + escapeHtml(account) : "") +
              "</div></div>" +
              '<div style="font-size:12px;font-family:var(--mono);font-weight:800;color:' +
              color +
              ';">' +
              sign +
              fmt(amount) +
              "</div></div>"
            );
          })
          .join("")
      : '<div style="padding:12px 0;color:var(--muted);font-size:12px;">No cash movements recorded for this session.</div>';

    content.innerHTML =
      '<div style="padding:4px 0;">' +
      '<div style="font-size:18px;font-weight:800;margin-bottom:3px;">' +
      escapeHtml(fmtFullDate(date)) +
      "</div>" +
      '<div style="font-size:11px;color:var(--muted);margin-bottom:12px;">' +
      (bday.status === "LOCKED" ? "Locked" : "Closed") +
      " · " +
      (bday.salesCount || 0) +
      " sales · Revenue " +
      escapeHtml(revenue) +
      " · Profit " +
      escapeHtml(profit) +
      "</div>" +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">' +
      '<div style="background:var(--green-light);border-radius:var(--r);padding:10px;text-align:center;"><div style="font-size:15px;font-weight:800;color:var(--green);font-family:var(--mono);">+' +
      fmt(totals.moneyIn) +
      '</div><div style="font-size:10px;color:var(--muted);">Cash In</div></div>' +
      '<div style="background:var(--red-light);border-radius:var(--r);padding:10px;text-align:center;"><div style="font-size:15px;font-weight:800;color:var(--red);font-family:var(--mono);">−' +
      fmt(totals.moneyOut) +
      '</div><div style="font-size:10px;color:var(--muted);">Cash Out</div></div>' +
      "</div>" +
      '<div style="font-size:13px;font-weight:800;margin-bottom:2px;">Cash movements</div>' +
      '<div style="font-size:10px;color:var(--muted);margin-bottom:4px;">Cash, Till, and M-Pesa transactions for this business date.</div>' +
      transactionRows +
      "</div>";

    const exportButton = document.getElementById("export-day-btn");
    if (exportButton)
      exportButton.onclick = () => exportPastSessionTransactions(date);
    sheet.classList.add("open");
  } catch (error) {
    console.error("[viewPastSession]", error);
    toast("Could not load past session: " + error.message, "err");
  }
}
window.viewPastSession = viewPastSession;

async function _pastSessionCashMovementsForDate(date) {
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  const entries = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
  ).entries;
  return businessLedgerCashMovementsForDay(entries, date);
}

async function exportPastSessionTransactions(date) {
  try {
    const movements = await _pastSessionCashMovementsForDate(date);
    const rows = [
      ["Date", "Transaction", "Details", "Account", "Amount", "Pool impact"],
      ...movements.map(({ entry, movement, amount }) => {
        const account =
          entry.ledgerType === "account_transfer"
            ? (BUSINESS_LEDGER_ACCOUNTS[
                normalizeBusinessLedgerAccount(entry.fromAccount)
              ] || "Unassigned") +
              " to " +
              (BUSINESS_LEDGER_ACCOUNTS[
                normalizeBusinessLedgerAccount(entry.toAccount)
              ] || "Unassigned")
            : BUSINESS_LEDGER_ACCOUNTS[entry.account] ||
              entry.account ||
              "Unassigned";
        const details = [entry.cashFlowType, entry.description]
          .filter(Boolean)
          .join(" · ");
        const poolImpact =
          movement === 0 ? "0 (internal transfer)" : String(movement);
        return [
          date,
          entry.label || "Business transaction",
          details,
          account,
          amount,
          poolImpact,
        ];
      }),
    ];
    const csv = rows
      .map((row) =>
        row
          .map((value) => '"' + String(value ?? "").replace(/"/g, '""') + '"')
          .join(","),
      )
      .join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download =
      "past-session-transactions-" +
      String(date || "session").replace(/[^0-9-]/g, "") +
      ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Past session transactions exported", "ok");
  } catch (error) {
    console.error("[exportPastSessionTransactions]", error);
    toast("Could not export past session: " + error.message, "err");
  }
}

// ═══════════════════════════════════════════════════════════
// RESTOCK
// ═══════════════════════════════════════════════════════════
async function toggleRestock() {
  const panel = document.getElementById("restock-panel");
  if (!panel) return;
  const detailId = currentDetailId;
  const item = detailId ? await dbGet("items", detailId) : null;
  if (detailId !== currentDetailId) return;
  if (item?.isShoe) {
    toast("Pick a size from the grid, then restock that size", "err");
    return;
  }
  panel.style.display = panel.style.display === "none" ? "block" : "none";
  if (panel.style.display !== "block") return;
  const stock = item ? await readableStockQty(item) : 0;
  if (detailId !== currentDetailId) return;
  panel.dataset.stock = String(stock);
  panel.dataset.stockUnit = " pcs";
  const currentStockEl = document.getElementById("restock-current-stock");
  if (currentStockEl) currentStockEl.textContent = fmtN(stock) + " pcs";
  const buyEl = document.getElementById("restock-buy");
  const sellEl = document.getElementById("restock-sell");
  const qtyEl = document.getElementById("restock-qty");
  if (item && buyEl)
    buyEl.value = item.buyPrice ?? item.buy ?? item.defaultBuy ?? "";
  if (item && sellEl)
    sellEl.value = item.sellPrice ?? item.sell ?? item.defaultSell ?? "";
  if (qtyEl) qtyEl.value = "";
  updateRestockPreview();
  updateDetailRestockBtnLabel();
  (qtyEl || buyEl)?.focus();
}

function updateDetailRestockBtnLabel() {
  const btn = document.getElementById("detail-restock-btn");
  if (!btn) return;
  const sizeEl = document.getElementById("sh-size");
  const sizeText = sizeEl ? (sizeEl.textContent || "").trim() : "";
  const hasSize = sizeText && sizeText !== "-";
  btn.textContent = hasSize ? "RESTOCK (" + sizeText + ")" : "RESTOCK";
}

async function confirmRestock() {
  const restockBtn = document.getElementById("detail-restock-btn");
  if (restockBtn) {
    restockBtn.disabled = true;
    restockBtn.style.opacity = "0.5";
  }
  try {
    const qty = parseInt(document.getElementById("restock-qty").value);
    if (!Validate.restockQty(qty, "restock-qty")) return;
    const buyRaw = Input.money("restock-buy");
    const sellRaw = Input.money("restock-sell");
    if (buyRaw !== null && buyRaw < 0)
      return Validate.fail("Invalid buy price", "restock-buy");
    if (sellRaw !== null && sellRaw < 0)
      return Validate.fail("Invalid sell price", "restock-sell");
    const item = await dbGet("items", currentDetailId);
    if (!item) {
      toast("Warning: Item not found", "err");
      return;
    }
    if (item.isShoe) {
      toast("Restock a shoe size from the size list", "err");
      return;
    }
    const currentQty = await readableStockQty(item);
    const nextQty = currentQty + qty;
    if (nextQty > 999999) {
      toast("Warning: Exceeds max 999,999", "err");
      return;
    }
    const unitBuy = buyRaw !== null ? buyRaw : item.buyPrice || item.buy || 0;
    if (sellRaw !== null) {
      item.sellPrice = sellRaw;
    }
    if (buyRaw !== null) {
      item.buyPrice = buyRaw;
    }
    item.qty = nextQty;
    item.qtyCache = nextQty;
    item.updatedAt = new Date().toISOString();
    await persistStockMutationAtomically({
      item,
      delta: qty,
      reason: "receive",
      refId: `restock:${item.id}:${item.updatedAt}`,
      actor: currentUser ? currentUser.username : "system",
    });
    await recordStockInvestment(item, qty * unitBuy, qty, "Restock");
    fbSyncItem(item);
    scheduleSync();
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    const currentStockEl = document.getElementById("restock-current-stock");
    if (currentStockEl)
      currentStockEl.textContent = fmtN(item.qty) + " pcs";
    const panelEl = document.getElementById("restock-panel");
    if (panelEl) {
      panelEl.dataset.stock = String(item.qty);
      panelEl.style.display = "none";
    }
    updateRestockPreview();
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    updateLowStockBadge();
    await renderStockMonitorSummary();
    if (_activeInventoryTab === "stock-control")
      await renderStockMonitor();
    toast("Added " + qty + " pcs to " + (item.name || item.code), "ok");
  } catch (e) {
    console.error("[confirmRestock]", e);
    toast("Warning: Restock failed: " + e.message, "err");
  } finally {
    if (restockBtn) {
      restockBtn.disabled = false;
      restockBtn.style.opacity = "";
    }
  }
}

// ═══════════════════════════════════════════════════════════
// LOW STOCK BADGE IN HEADER
// ═══════════════════════════════════════════════════════════
async function updateLowStockBadge() {
  try {
    const items = await dbAll("items");
    const badge = document.getElementById("low-stock-badge");
    // low stock badge removed from header
  } catch (e) {
    console.error("[updateLowStockBadge]", e);
    toast("Error: " + e.message, "err");
  }
}

// ═══════════════════════════════════════════════════════════
// DELETE SALE
// ═══════════════════════════════════════════════════════════
// DAY REPORT EXPORT
// ═══════════════════════════════════════════════════════════

// ===== CLOSE SHEET ON BACKDROP =====
const _wishDetailSheet = document.getElementById("wishlist-detail-sheet");
if (_wishDetailSheet)
  _wishDetailSheet.addEventListener("click", function (e) {
    if (e.target === this) closeWishlistDetail();
  });
const _daySummarySheet = document.getElementById("day-summary-sheet");
if (_daySummarySheet)
  _daySummarySheet.addEventListener("click", function (e) {
    if (e.target === this) cancelCloseDay();
  });
const _pastSessionSheet = document.getElementById("past-session-sheet");
if (_pastSessionSheet)
  _pastSessionSheet.addEventListener("click", function (e) {
    if (e.target === this) closePastSessionSheet();
  });

// ===== SERVICE WORKER + OFFLINE + INSTALL =====
let swRegistration = null;
let deferredInstallPrompt = null;

// Register service worker
const _skipServiceWorkerOnLocal =
  location.hostname === "localhost" || location.hostname === "127.0.0.1";
if (
  "serviceWorker" in navigator &&
  !_skipServiceWorkerOnLocal &&
  !location.pathname.replace(/\/+/g, "/").includes("/staging/")
) {
  navigator.serviceWorker
    .register("./sw.js")
    .then((reg) => {
      swRegistration = reg;
      _setUpdateLastCheck();
      checkPublishedAppVersion();
      navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data && e.data.type === "BACKGROUND_SYNC") {
          if (!fbReady || !fbDb || !navigator.onLine) return;
          if (!_syncRealtimeLeader) {
            _refreshAfterRemoteSync();
            return;
          }
          forcePushToFirebase(true)
            .then(() => pullFromFirebase(true))
            .catch((error) => {
              _lastSyncError = error.message || "Background sync failed";
              setFbStatus("error");
              console.error("[SYNC] background sync failed:", error);
              updateSyncDot();
            });
        } else if (e.data && e.data.type === "BACKGROUND_SYNC_FAILED") {
          const backgroundError = {
            code: e.data.code || "",
            message: e.data.error || "Background sync failed",
          };
          if (_isQuotaError(backgroundError)) {
            const retryAt =
              Number(e.data.retryAt) ||
              Date.now() + _syncRetryDelay(backgroundError, 1);
            _recordQuotaCooldown(retryAt, backgroundError).catch((error) => {
              console.error("[SYNC] Could not record background quota cooldown:", error);
            });
          } else {
            _lastSyncError = backgroundError.message;
          }
          setFbStatus("error");
          console.error("[SYNC] background sync failed:", _lastSyncError);
          updateSyncDot();
        }
      });
      function onNewWorker(worker) {
        if (!worker || worker === _pendingWorker) return;
        _pendingWorker = worker;
        _updateBannerDismissed = false;
        _showUpdateState("available");
        // Also add red dot on settings tab
        const t = document.getElementById("tab-settings");
        if (t && !document.getElementById("update-dot")) {
          const d = document.createElement("span");
          d.id = "update-dot";
          d.style.cssText =
            "position:absolute;top:4px;right:4px;width:8px;height:8px;background:var(--red);border-radius:50%;";
          t.style.position = "relative";
          t.appendChild(d);
        }
        // Show the big fullscreen update banner
        _showUpdateBanner();
      }
      if (reg.waiting) onNewWorker(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (
            worker.state === "installed" &&
            navigator.serviceWorker.controller
          )
            onNewWorker(worker);
        });
      });
      reg.addEventListener("statechange", () => {
        if (reg.waiting) onNewWorker(reg.waiting);
      });
      setInterval(checkPublishedAppVersion, 30 * 60 * 1000);
    })
    .catch(() => {});
  let _reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (_reloading) return;
    _reloading = true;
    // Update progress bars (both banner + settings card)
    ["update-progress-bar", "upd-progress-bar"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.style.width = "100%";
    });
    ["update-progress-pct", "upd-progress-pct"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "100%";
    });
    ["update-progress-label", "upd-progress-label"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "Reloading...";
    });
    // Show success state in banner
    const btnArea = document.getElementById("upd-btn-area");
    const progressWrap = document.getElementById("upd-progress-wrap");
    const successEl = document.getElementById("upd-success");
    if (btnArea) btnArea.style.display = "none";
    if (progressWrap) progressWrap.style.display = "none";
    if (successEl) successEl.style.display = "block";
    setTimeout(() => window.location.reload(), 1200);
  });
} else if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((registrations) =>
      registrations.forEach((registration) => registration.unregister()),
    )
    .catch(() => {});
}

// Register background sync when going offline
window.addEventListener("offline", () => {
  requestFirebaseBackgroundSync().catch((error) => {
    console.warn("[SYNC] background sync registration failed:", error);
  });
});

// ── INSTALL PROMPT (Add to Home Screen) ─────────────────────────────────

function detectBrowser() {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("samsungbrowser")) return "samsung";
  if (ua.includes("firefox") || ua.includes("fxios")) return "firefox";
  if (ua.includes("edg/")) return "edge";
  if (ua.includes("chrome") || ua.includes("crios")) return "chrome";
  if (ua.includes("safari") && !ua.includes("chrome")) return "safari";
  return "chrome"; // default to chrome steps
}

function getInstallSteps() {
  const browser = detectBrowser();
  const steps = {
    samsung: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Add page to"</strong> to <strong>"Home screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    firefox: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Install"</strong> or <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    safari: [
      "1. Tap the <strong>Share button ↑</strong> at the bottom",
      '2. Scroll down to tap <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    chrome: [
      "1. Tap the <strong>⋮ menu</strong> at the top right",
      '2. Tap <strong>"Add to Home screen"</strong> or <strong>"Install app"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    edge: [
      "1. Tap the <strong>... menu</strong> at the bottom",
      '2. Tap <strong>"Add to phone"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
    other: [
      "1. Open your <strong>browser menu</strong>",
      '2. Look for <strong>"Add to Home Screen"</strong>',
      "3. Tap <strong>Add</strong> - done!",
    ],
  };
  return steps[browser] || steps.other;
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (!window.matchMedia("(display-mode: standalone)").matches) {
    setTimeout(showInstallBanner, 2000);
  }
});

window.addEventListener("appinstalled", () => {
  hideInstallBanner();
  toast("App installed on home screen!", "ok");
  deferredInstallPrompt = null;
});

function showInstallBanner() {
  if (_skipServiceWorkerOnLocal) return;
  if (localStorage.getItem("install_dismissed")) return;
  if (window.matchMedia("(display-mode: standalone)").matches) return;
  const banner = document.getElementById("install-banner");
  if (!banner) return;

  // Show native button if Chrome prompt available
  if (deferredInstallPrompt) {
    document.getElementById("install-native").style.display = "block";
  }

  // Always show manual steps for the detected browser
  const steps = getInstallSteps();
  document.getElementById("install-steps-content").innerHTML = steps
    .map((s) => "<div>" + s + "</div>")
    .join("");

  banner.style.display = "block";
}

function hideInstallBanner() {
  const banner = document.getElementById("install-banner");
  if (banner) banner.style.display = "none";
}

async function triggerInstall() {
  try {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result.outcome === "accepted") {
        hideInstallBanner();
        localStorage.setItem("install_dismissed", "1");
      }
      deferredInstallPrompt = null;
    }
  } catch (e) {
    console.error("[triggerInstall]", e);
    toast("Error: " + e.message, "err");
  }
}

function dismissInstall(permanent) {
  hideInstallBanner();
  if (permanent) localStorage.setItem("install_dismissed", "1");
}

// Show install banner on load if not already installed and not dismissed
setTimeout(() => {
  if (
    !window.matchMedia("(display-mode: standalone)").matches &&
    !localStorage.getItem("install_dismissed")
  ) {
    showInstallBanner();
  }
}, 3000);

// ===== USER MENU =====
let userMenuOpen = false;

function toggleUserMenu() {
  userMenuOpen = !userMenuOpen;
  const dd = document.getElementById("user-dropdown");
  if (dd) dd.style.display = userMenuOpen ? "block" : "none";
}

function closeUserMenu() {
  userMenuOpen = false;
  const dd = document.getElementById("user-dropdown");
  if (dd) dd.style.display = "none";
}

// Close on outside click
document.addEventListener("click", (e) => {
  if (!userMenuOpen) return;
  const wrap = document.getElementById("user-menu-wrap");
  if (wrap && !wrap.contains(e.target)) closeUserMenu();
});

function showUserProfile() {
  closeUserMenu();
  if (!currentUser) return;
  const roleColors = {
    super: "#92400e",
    user: "#1d4ed8",
    clerk: "var(--green)",
  };
  const roleLabels = {
    super: "Super User - Full Access",
    user: "User - Standard Access",
    clerk: "Clerk - Limited Access",
  };
  const tabLabels = {
    dash: "Dashboard",
    inventory: "Inventory",
    list: "Stock",
    wishlist: "Wishlist",
    add: "Add Item",
    sell: "Sale",
    operations: "Finance",
    settings: "Settings",
  };
  document.getElementById("profile-name").textContent = currentUser.name;
  document.getElementById("profile-username").textContent =
    currentUser.username;
  const roleEl = document.getElementById("profile-role");
  roleEl.textContent = currentUser.roleLabel;
  roleEl.style.color = roleColors[currentUser.role] || "var(--muted)";
  document.getElementById("profile-access").textContent =
    roleLabels[currentUser.role] || currentUser.roleLabel;
  document.getElementById("profile-access").style.color =
    roleColors[currentUser.role];
  document.getElementById("profile-tabs").textContent = currentUser.tabs
    .map((t) => tabLabels[t] || t)
    .join(", ");
  document.getElementById("profile-sheet").classList.add("open");
}

function closeProfileSheet() {
  document.getElementById("profile-sheet").classList.remove("open");
}

function tidySettingsPage() {
  updateFirebaseEnvUI();
  updateUpgradeStepUI(
    document.getElementById("update-state-available")?.style.display !== "none"
      ? "available"
      : document.getElementById("update-state-installing")?.style.display !==
          "none"
        ? "installing"
        : "current",
  );
}

// backdrop close
function initCleanNumericInputs() {
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT" || el.type !== "number") return;
    const v = (el.value || "").trim();
    if (v === "0" || v === "0.0" || v === "0.00") el.value = "";
    el.dataset.touched = "1";
  });
  document.addEventListener("focusout", (e) => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT" || el.type !== "number") return;
    const v = (el.value || "").trim();
    if (v === "") {
      el.style.borderColor = "";
      return;
    }
    const n = parseFloat(v);
    if (!Number.isFinite(n)) {
      el.style.borderColor = "var(--red)";
      toast("Enter a valid number", "err");
    } else if (n < 0) {
      el.style.borderColor = "var(--red)";
      toast("Amount cannot be negative", "err");
    } else {
      el.style.borderColor = "";
    }
  });
}

// ===== PHOTO VIEWER - pan, pinch-zoom, double-tap fullscreen =====
const _photoViewerRegistry = new Map();

function ensurePhotoLightbox() {
  let lb = document.getElementById("photo-lightbox");
  if (lb) return lb;
  lb = document.createElement("div");
  lb.id = "photo-lightbox";
  lb.className = "photo-lightbox";
  lb.hidden = true;
  lb.innerHTML =
    '<button type="button" class="photo-lightbox-close" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>' +
    '<div class="photo-lightbox-viewport" id="photo-lightbox-viewport">' +
    '<img id="photo-lightbox-img" class="photo-pan-img" alt="">' +
    "</div>";
  lb.querySelector(".photo-lightbox-close").addEventListener(
    "click",
    closePhotoLightbox,
  );
  lb.addEventListener("click", (e) => {
    if (e.target === lb) closePhotoLightbox();
  });
  document.body.appendChild(lb);
  attachPhotoViewer(
    document.getElementById("photo-lightbox-viewport"),
    document.getElementById("photo-lightbox-img"),
    { key: "lightbox", allowFullscreen: false },
  );
  return lb;
}

function openPhotoLightbox(src) {
  if (!src) return;
  const lb = ensurePhotoLightbox();
  const img = document.getElementById("photo-lightbox-img");
  if (!img) return;
  img.src = src;
  lb.hidden = false;
  document.body.classList.add("photo-lightbox-open");
  const viewer = _photoViewerRegistry.get("lightbox");
  if (viewer) requestAnimationFrame(() => viewer.reset());
}
window.openPhotoLightbox = openPhotoLightbox;

function closePhotoLightbox() {
  const lb = document.getElementById("photo-lightbox");
  if (!lb) return;
  lb.hidden = true;
  document.body.classList.remove("photo-lightbox-open");
}
window.closePhotoLightbox = closePhotoLightbox;

function attachPhotoViewer(viewport, img, options) {
  if (!viewport || !img) return null;
  const key =
    (options && options.key) || viewport.id || "pv" + _photoViewerRegistry.size;
  if (_photoViewerRegistry.has(key)) return _photoViewerRegistry.get(key);

  const allowFullscreen = !options || options.allowFullscreen !== false;
  const isActive =
    (options && options.isActive) ||
    (() => !!img.src && img.style.display !== "none");

  viewport.classList.add("photo-viewport");
  img.classList.add("photo-pan-img");

  const state = {
    scale: 1,
    tx: 0,
    ty: 0,
    minScale: 1,
    maxScale: 5,
    pointers: new Map(),
    dragStart: null,
    moved: false,
    lastTap: 0,
    lastTapX: 0,
    lastTapY: 0,
  };

  function metrics() {
    const r = viewport.getBoundingClientRect();
    const iw = img.naturalWidth || 1;
    const ih = img.naturalHeight || 1;
    const cover = Math.max(r.width / iw, r.height / ih);
    return { vw: r.width, vh: r.height, iw, ih, cover };
  }

  function clampPan() {
    const { vw, vh, iw, ih } = metrics();
    const sw = iw * state.scale;
    const sh = ih * state.scale;
    const maxX = Math.max(0, (sw - vw) / 2);
    const maxY = Math.max(0, (sh - vh) / 2);
    state.tx = Math.min(maxX, Math.max(-maxX, state.tx));
    state.ty = Math.min(maxY, Math.max(-maxY, state.ty));
  }

  function applyTransform() {
    const { cover } = metrics();
    state.minScale = cover;
    if (state.scale < state.minScale) state.scale = state.minScale;
    if (state.scale > state.maxScale) state.scale = state.maxScale;
    clampPan();
    img.style.transform =
      "translate(calc(-50% + " +
      state.tx +
      "px), calc(-50% + " +
      state.ty +
      "px)) scale(" +
      state.scale +
      ")";
  }

  function layoutImage() {
    const { iw, ih } = metrics();
    img.style.position = "absolute";
    img.style.left = "50%";
    img.style.top = "50%";
    img.style.width = iw + "px";
    img.style.height = ih + "px";
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
    img.style.objectFit = "none";
    img.style.transformOrigin = "center center";
    img.style.userSelect = "none";
    img.style.webkitUserDrag = "none";
  }

  function reset() {
    if (!isActive()) return;
    const { cover } = metrics();
    state.scale = cover;
    state.tx = 0;
    state.ty = 0;
    layoutImage();
    applyTransform();
  }

  function pointerDist() {
    const pts = [...state.pointers.values()];
    if (pts.length < 2) return 0;
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  function onPointerDown(e) {
    if (!isActive()) return;
    if (
      e.target.closest(
        ".add-photo-remove, .photo-lightbox-close, #sh-photo-btn",
      )
    )
      return;
    viewport.setPointerCapture(e.pointerId);
    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.moved = false;
    if (state.pointers.size === 1) {
      state.dragStart = {
        x: e.clientX,
        y: e.clientY,
        tx: state.tx,
        ty: state.ty,
      };
    } else if (state.pointers.size === 2) {
      state.pinchStartDist = pointerDist();
      state.pinchStartScale = state.scale;
    }
  }

  function onPointerMove(e) {
    if (!state.pointers.has(e.pointerId)) return;
    state.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (state.pointers.size >= 2 && state.pinchStartDist > 0) {
      const dist = pointerDist();
      if (dist > 0) {
        state.scale = state.pinchStartScale * (dist / state.pinchStartDist);
        applyTransform();
        state.moved = true;
      }
      return;
    }
    if (state.pointers.size === 1 && state.dragStart) {
      const dx = e.clientX - state.dragStart.x;
      const dy = e.clientY - state.dragStart.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) state.moved = true;
      state.tx = state.dragStart.tx + dx;
      state.ty = state.dragStart.ty + dy;
      applyTransform();
    }
  }

  function onPointerUp(e) {
    if (!state.pointers.has(e.pointerId)) return;
    state.pointers.delete(e.pointerId);
    try {
      viewport.releasePointerCapture(e.pointerId);
    } catch (_) {
      /* intentionally ignored */
    }

    if (state.pointers.size === 0) {
      if (!state.moved && allowFullscreen) {
        const now = Date.now();
        const dx = e.clientX - state.lastTapX;
        const dy = e.clientY - state.lastTapY;
        if (now - state.lastTap < 380 && dx * dx + dy * dy < 900) {
          openPhotoLightbox(img.src);
          state.lastTap = 0;
        } else {
          state.lastTap = now;
          state.lastTapX = e.clientX;
          state.lastTapY = e.clientY;
        }
      }
      state.dragStart = null;
      state.pinchStartDist = 0;
    } else if (state.pointers.size === 1) {
      state.dragStart = {
        x: [...state.pointers.values()][0].x,
        y: [...state.pointers.values()][0].y,
        tx: state.tx,
        ty: state.ty,
      };
    }
  }

  viewport.addEventListener("pointerdown", onPointerDown);
  viewport.addEventListener("pointermove", onPointerMove);
  viewport.addEventListener("pointerup", onPointerUp);
  viewport.addEventListener("pointercancel", onPointerUp);
  img.addEventListener("dblclick", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (allowFullscreen && isActive()) openPhotoLightbox(img.src);
  });
  img.addEventListener("load", () => requestAnimationFrame(reset));

  const viewer = { reset, key };
  _photoViewerRegistry.set(key, viewer);
  if (key === "detail") window._resetPhotoPan = reset;
  return viewer;
}

function initPhotoViewers() {
  attachPhotoViewer(
    document.getElementById("sh-photo-pan"),
    document.getElementById("sh-photo-img"),
    {
      key: "detail",
      isActive: () => {
        const pan = document.getElementById("sh-photo-pan");
        return (
          pan &&
          pan.style.display !== "none" &&
          !!document.getElementById("sh-photo-img")?.src
        );
      },
    },
  );
  attachPhotoViewer(
    document.getElementById("add-photo-preview"),
    document.getElementById("add-photo-img"),
    {
      key: "add",
      isActive: () =>
        !!_addFormPhotoData &&
        document.getElementById("add-photo-img")?.style.display !== "none",
    },
  );
  attachPhotoViewer(
    document.querySelector(".wish-photo-box"),
    document.getElementById("wish-photo-img"),
    {
      key: "wish",
      isActive: () =>
        !!_wishFormPhotoData &&
        document.getElementById("wish-photo-img")?.style.display !== "none",
    },
  );
  attachPhotoViewer(
    document.getElementById("wd-photo-wrap"),
    document.getElementById("wd-photo-img"),
    {
      key: "wishDetail",
      isActive: () =>
        document.getElementById("wd-photo-img")?.style.display !== "none",
    },
  );
}

function initializeAppDom() {
  setLoginReady(!!_appDbReady);
  initCleanNumericInputs();
  initWishlistScreenshotWatch();
  initPhotoViewers();
  const ps = document.getElementById("profile-sheet");
  if (ps)
    ps.addEventListener("click", (e) => {
      if (e.target === ps) closeProfileSheet();
    });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePhotoLightbox();
  });
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initializeAppDom, {
    once: true,
  });
} else {
  setTimeout(initializeAppDom, 0);
}

// ===== AUTH / LOGIN =====
const USERS = [
  {
    username: "onchari",
    pin: "1234",
    pinHash: "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4",
    name: "Onchari",
    role: "super",
    roleLabel: "Super User",
    // Super: access to everything
    tabs: ["dash", "inventory", "sell", "operations", "settings"],
  },
  {
    username: "vanice",
    pin: "2345",
    pinHash: "38083c7ee9121e17401883566a148aa5c2e2d55dc53bc4a94a026517dbff3c6b",
    name: "Vanice",
    role: "user",
    roleLabel: "User",
    // User: everything except Settings
    tabs: ["dash", "inventory", "sell", "operations"],
  },
  {
    username: "trevor",
    pin: "3456",
    pinHash: "ceaa28bba4caba687dc31b1bbe79eca3c70c33f871f1ce8f528cf9ab5cfd76dd",
    name: "Trevor",
    role: "clerk",
    roleLabel: "Clerk",
    // Clerk: view stock + add stock
    tabs: ["inventory", "sell"],
  },
];

async function hashPin(pin) {
  try {
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(String(pin)),
      );
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
  } catch (e) {}
  return null;
}

async function verifyManagerPin(pin) {
  const hash = await hashPin(pin);
  if (!hash) return null;
  const manager = USERS.find(
    (user) => ["super", "user"].includes(user.role) && user.pinHash === hash,
  );
  return manager ? manager.username : null;
}
window.verifyManagerPin = verifyManagerPin;

let currentUser = null;
let _appDbReady = false;
let _appDataBootstrapped = false;

function navAccessKey(id) {
  if (id === "item-detail")
    return navAccessKey(window._detailReturnPage || "inventory");
  if (id === "sell-form") return "sell";
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor")
    return "inventory";
  if (id === "day" || id === "finance" || id === "business-ledger")
    return "operations";
  if (id === "history") return "sell";
  return id;
}

function userCanAccessNav(id, user) {
  const key = navAccessKey(id);
  if (key === "sell" && user.tabs.includes("history")) return true;
  return user.tabs.includes(key);
}

function resolveLandingPage(user, rawLastPage) {
  if (userCanAccessNav("inventory", user)) {
    _activeInventoryTab = "stock";
    return "inventory";
  }
  let last = rawLastPage || "dash";
  if (last === "day" || last === "finance" || last === "business-ledger") {
    last = "operations";
  }
  if (
    last === "list" ||
    last === "wishlist" ||
    last === "add" ||
    last === "monitor"
  ) {
    _activeInventoryTab = last === "list" ? "stock" : last;
    last = "inventory";
  }
  if (last === "history") {
    _activeSalesTab = "history";
    last = "sell";
  }
  if (userCanAccessNav(last, user)) return last;
  if (user.role === "clerk" && user.tabs.includes("inventory")) {
    _activeInventoryTab = "add";
    return "inventory";
  }
  return user.tabs[0] || "dash";
}

async function waitForAppDb(timeoutMs = 30000) {
  if (db) return;
  const start = Date.now();
  while (!db) {
    if (Date.now() - start > timeoutMs) throw new Error("Database not ready");
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function bootstrapAppData() {
  if (_appDataBootstrapped) return;
  _appDataBootstrapped = true;
  await loadActiveDay();
  try {
    await _cleanupFinanceCoherence(true);
  } catch (_) {
    /* intentionally ignored */
  }
  renderDashboard();
  renderList();
  renderSummary();
  renderSellPage();
  updateLowStockBadge();
}

function setLoginReady(ready) {
  const btn = document.querySelector("#login-screen .login-btn");
  if (!btn) return;
  if (ready) {
    btn.disabled = false;
    if (btn.dataset.loadingLabel) btn.textContent = btn.dataset.loadingLabel;
    delete btn.dataset.loadingLabel;
  } else {
    if (!btn.dataset.loadingLabel) btn.dataset.loadingLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Loading app...";
  }
}

function shakeLogin() {
  const card = document.querySelector("#login-screen .login-card");
  if (!card) return;
  card.classList.remove("login-shake");
  void card.offsetWidth;
  card.classList.add("login-shake");
}

function finishAuthUI(user) {
  document.getElementById("login-screen").style.display = "none";
  applyRoleRestrictions(user);
  clearDayTabLocks();
  const pill = document.getElementById("user-pill");
  if (pill) {
    pill.style.display = "inline-flex";
    pill.innerHTML =
      '<i class="fa-solid fa-user" style="font-size:12px;"></i> ' + user.name;
  }
  const wrap = document.getElementById("user-menu-wrap");
  if (wrap) wrap.style.display = "block";
}

function applyRoleRestrictions(user) {
  tidySettingsPage();
  const allTabs = [
    "dash",
    "inventory",
    "sell",
    "list",
    "wishlist",
    "add",
    "history",
    "operations",
    "day",
    "settings",
  ];
  allTabs.forEach((tab) => {
    const btn = document.getElementById("tab-" + tab);
    if (!btn) return;
    if (tab === "history") {
      btn.style.display = "none";
      return;
    }
    if (tab === "sell") {
      btn.style.display = userCanAccessNav("sell", user) ? "" : "none";
      return;
    }
    if (tab === "list" || tab === "wishlist" || tab === "add") {
      btn.style.display = "none";
      return;
    }
    if (tab === "day") {
      btn.style.display = userCanAccessNav(tab, user) ? "" : "none";
      return;
    }
    btn.style.display = user.tabs.includes(tab) ? "" : "none";
  });

  const header = document.querySelector(".header-title");
  if (header) {
    header.textContent =
      user.role === "clerk" ? "Add Stock - Mandela" : "Mandela General Stores";
  }
  if (user.role === "clerk" && user.tabs.includes("inventory")) {
    _activeInventoryTab = "add";
  }
}

function confirmLogout() {
  if (confirm("Sign out of Mandela General Stores?")) {
    logout();
  }
}

function logout() {
  currentUser = null;
  localStorage.removeItem(KEY_SESSION);
  localStorage.removeItem(KEY_LAST_PAGE);
  // Reset nav tabs visibility
  [
    "dash",
    "inventory",
    "list",
    "wishlist",
    "add",
    "sell",
    "history",
    "operations",
    "day",
    "types",
    "settings",
  ].forEach((tab) => {
    const btn = document.getElementById("tab-" + tab);
    if (btn) btn.style.display = "";
  });
  // Reset header
  const header = document.querySelector(".header-title");
  if (header) header.textContent = "Mandela General Stores";

  const wrap2 = document.getElementById("user-menu-wrap");
  if (wrap2) wrap2.style.display = "none";
  const pill2 = document.getElementById("user-pill");
  if (pill2) pill2.style.display = "none";
  closeUserMenu();
  // Clear inputs and show login
  document.getElementById("login-user").value = "";
  document.getElementById("login-pin").value = "";
  document.getElementById("login-error").style.display = "none";
  document.getElementById("login-screen").style.display = "flex";
}

async function attemptLogin() {
  const username = document
    .getElementById("login-user")
    .value.trim()
    .toLowerCase();
  const pin = document.getElementById("login-pin").value.trim();
  const err = document.getElementById("login-error");

  if (!username || !pin) {
    err.style.display = "block";
    shakeLogin();
    return;
  }

  const hash = await hashPin(pin);
  const user = USERS.find((u) => u.username === username && u.pinHash === hash);
  if (!user) {
    err.style.display = "block";
    document.getElementById("login-pin").value = "";
    document.getElementById("login-pin").focus();
    shakeLogin();
    return;
  }

  err.style.display = "none";
  currentUser = user;
  localStorage.setItem(
    KEY_SESSION,
    JSON.stringify({ username: user.username, ts: Date.now() }),
  );

  try {
    await waitForAppDb();
    await bootstrapAppData();
  } catch (e) {
    currentUser = null;
    localStorage.removeItem(KEY_SESSION);
    toast("App still loading - try again in a moment", "err");
    return;
  }

  finishAuthUI(user);
  _origShowPage(resolveLandingPage(user, localStorage.getItem(KEY_LAST_PAGE)));
  toast("Welcome, " + user.name + "!", "ok");
}

function checkSession() {
  const saved = localStorage.getItem(KEY_SESSION);
  if (!saved) {
    document.getElementById("login-screen").style.display = "flex";
    return false;
  }
  try {
    const data = JSON.parse(saved);
    // Support both old format {username, pin} and new format {username, ts}
    const username = data.username;
    const ts = data.ts || 0;
    const SESSION_TTL = 30 * 24 * 60 * 60 * 1000; // 30 days - never expire on normal use
    const expired = ts > 0 && Date.now() - ts > SESSION_TTL;
    const user = USERS.find((u) => u.username === username);

    if (user && !expired) {
      localStorage.setItem(
        KEY_SESSION,
        JSON.stringify({ username, ts: Date.now() }),
      );
      currentUser = user;
      finishAuthUI(user);
      return true;
    } else {
      localStorage.removeItem(KEY_SESSION);
      document.getElementById("login-screen").style.display = "flex";
      return false;
    }
  } catch (e) {
    localStorage.removeItem(KEY_SESSION);
    document.getElementById("login-screen").style.display = "flex";
    return false;
  }
}

// ===== JQUERY ENHANCEMENTS =====

window.addEventListener("unhandledrejection", (e) => {
  console.error("[UNHANDLED]", e.reason);
  if (e.reason && e.reason.message && e.reason.message.includes("Database"))
    toast("Warning: " + e.reason.message, "err");
});

// ── APP UPDATE SYSTEM ─────────────────────────────────────────────
let _pendingWorker = null;
let _updateBannerDismissed = false;

function _showUpdateState(state) {
  ["current", "available", "installing"].forEach((s) => {
    const el = document.getElementById("update-state-" + s);
    if (el) el.style.display = s === state ? "" : "none";
  });
  updateUpgradeStepUI(state);
}

function updateUpgradeStepUI(state) {
  const installBtn = document.getElementById("update-install-btn");
  const idleNote = document.getElementById("upgrade-step-2-idle");
  const stepIds = ["upgrade-step-1", "upgrade-step-2", "upgrade-step-3"];
  stepIds.forEach((id) =>
    document.getElementById(id)?.classList.remove("settings-step--active"),
  );

  if (state === "available") {
    if (installBtn) installBtn.style.display = "";
    if (idleNote) idleNote.style.display = "none";
    document
      .getElementById("upgrade-step-2")
      ?.classList.add("settings-step--active");
  } else if (state === "installing") {
    if (installBtn) installBtn.style.display = "none";
    if (idleNote) idleNote.style.display = "none";
    document
      .getElementById("upgrade-step-3")
      ?.classList.add("settings-step--active");
  } else {
    if (installBtn) installBtn.style.display = "none";
    if (idleNote) idleNote.style.display = "";
    document
      .getElementById("upgrade-step-1")
      ?.classList.add("settings-step--active");
  }
}

function _setUpdateLastCheck() {
  const el = document.getElementById("update-last-check");
  if (el)
    el.textContent =
      "Version " +
      APP_VERSION +
      " - checked: " +
      new Date().toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      });
  if (typeof updateUpgradeStepUI === "function") {
    const st = document.getElementById("update-state-available");
    const installing = document.getElementById("update-state-installing");
    updateUpgradeStepUI(
      st && st.style.display !== "none"
        ? "available"
        : installing && installing.style.display !== "none"
          ? "installing"
          : "current",
    );
  }
}

async function checkPublishedAppVersion({ refreshWorker = true } = {}) {
  try {
    const response = await fetch("./version.json?" + Date.now(), {
      cache: "no-store",
    });
    if (!response.ok) return false;
    const published = await response.json();
    const version = String(published.version || "");
    if (!version || version === APP_VERSION) {
      _setUpdateLastCheck();
      return false;
    }
    const versionLine = document.getElementById("upd-version-line");
    if (versionLine) {
      versionLine.textContent =
        "Version " + APP_VERSION + " -> " + version + " is ready to install";
    }
    if (
      refreshWorker &&
      swRegistration &&
      typeof swRegistration.update === "function"
    ) {
      await swRegistration.update();
    }
    return true;
  } catch (error) {
    console.warn("[UPDATE] version check failed:", error.message);
    return false;
  }
}

async function checkForAppUpdate() {
  const found = await checkPublishedAppVersion();
  if (_pendingWorker || swRegistration?.waiting) {
    _showUpdateState("available");
    _showUpdateBanner();
    return true;
  }
  if (found) {
    toast("New version detected. Downloading update...", "");
    return true;
  }
  _setUpdateLastCheck();
  toast("App is up to date", "ok");
  return false;
}

function _showUpdateBanner() {
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = false;
  const banner = document.getElementById("app-update-banner");
  if (!banner) return;
  // Reset state
  const progress = document.getElementById("upd-progress-wrap");
  const success = document.getElementById("upd-success");
  const btnArea = document.getElementById("upd-btn-area");
  const installBtn = document.getElementById("upd-install-btn");
  const laterBtn = document.getElementById("upd-later-btn");
  if (progress) progress.style.display = "none";
  if (success) success.style.display = "none";
  if (btnArea) btnArea.style.display = "flex";
  if (installBtn) {
    installBtn.disabled = false;
    installBtn.style.opacity = "1";
    installBtn.textContent = "Install update now";
  }
  if (laterBtn) laterBtn.style.display = "block";
  // Keep the full-screen legacy prompt hidden; the centered bar is the
  // non-blocking update notification shown to users.
  banner.style.display = "none";
}

function dismissAppUpdate() {
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = true;
  const banner = document.getElementById("app-update-banner");
  if (banner) banner.style.display = "none";
  _updateBannerDismissed = true;
  // Keep the dot on settings tab so they can still find it
  toast("Update ready - tap Settings to install when ready", "");
}

function applyAppUpdate() {
  const worker = _pendingWorker || (swRegistration && swRegistration.waiting);
  if (!worker) {
    if (swRegistration && typeof swRegistration.update === "function") {
      swRegistration
        .update()
        .catch((e) => console.warn("[UPDATE] check failed:", e.message));
    }
    toast("Update is not ready yet. Please try again in a moment.", "");
    return;
  }
  _pendingWorker = worker;
  const centerBar = document.getElementById("app-update-center-bar");
  if (centerBar) centerBar.hidden = true;
  const installBtn = document.getElementById("upd-install-btn");
  const laterBtn = document.getElementById("upd-later-btn");
  const progress = document.getElementById("upd-progress-wrap");
  const bar = document.getElementById("upd-progress-bar");
  const pctEl = document.getElementById("upd-progress-pct");
  const lblEl = document.getElementById("upd-progress-label");

  // Hide buttons, show progress
  if (installBtn) {
    installBtn.disabled = true;
    installBtn.style.opacity = "0.4";
  }
  if (laterBtn) laterBtn.style.display = "none";
  if (progress) progress.style.display = "block";

  // Animated progress steps
  const steps = [
    { pct: 15, lbl: "Downloading update...", delay: 0 },
    { pct: 35, lbl: "Verifying files...", delay: 400 },
    { pct: 55, lbl: "Installing...", delay: 700 },
    { pct: 75, lbl: "Clearing old cache...", delay: 1100 },
    { pct: 90, lbl: "Finalising...", delay: 1500 },
  ];
  steps.forEach(({ pct, lbl, delay }) => {
    setTimeout(() => {
      if (bar) bar.style.width = pct + "%";
      if (pctEl) pctEl.textContent = pct + "%";
      if (lblEl) lblEl.textContent = lbl;
    }, delay);
  });

  // Activate only after the user explicitly chooses to install.
  worker.postMessage({ type: "SKIP_WAITING" });
  // controllerchange will fire to reloads page; we also update settings card
  _showUpdateState("installing");
}

// Legacy alias kept for settings page button
function installAppUpdate() {
  applyAppUpdate();
}

// ── Shared business money calculations ────────────────────────────
async function _cleanupFinanceCoherence(force) {
  if (!force && window._financeCoherenceCleaned) return;
  window._financeCoherenceCleaned = true;
  const entries = await dbAll("finances");
  let changedAny = false;
  for (const e of entries) {
    if (e.type === "reconciliation" || e.type === "revenue") {
      await dbDelete("finances", e.id);
      changedAny = true;
      continue;
    }
    let changed = false;
    if (e.type === "investment") {
      e.type = "injection";
      changed = true;
    }
    if (e.type === "other") {
      e.type = "expense";
      changed = true;
    }
    if (changed) {
      await dbPut("finances", e);
      changedAny = true;
    }
  }
  if (changedAny) scheduleSync();
}

async function _computeFinanceMovement() {
  await _cleanupFinanceCoherence();
  const [finances, sales, customerTransactions, businessDays] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("business_days"),
    ]);
  const ledger = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    [],
    [],
    businessDays,
  );
  const salesTotals = _businessDaySalesTotals(sales);
  return {
    finances,
    sales,
    salesRevenue: salesTotals.revenue,
    salesProfit: salesTotals.profit,
    businessPool: ledger.currentBalance,
  };
}

async function getActivePurchaseBudget() {
  if (!db || !db.objectStoreNames.contains("purchase_budgets")) return null;
  const budgets = await dbAll("purchase_budgets");
  const selected =
    typeof _selectedPurchaseBudgetId !== "undefined"
      ? _selectedPurchaseBudgetId
      : "";
  return (
    budgets
      .filter((budget) => (budget.status || "active") === "active")
      .filter((budget) => !selected || String(budget.id) === String(selected))
      .sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      )[0] || null
  );
}

async function renderPurchaseListOptions(selectId, selectedId) {
  const select = document.getElementById(selectId);
  if (!select || !db || !db.objectStoreNames.contains("purchase_budgets"))
    return;
  const budgets = (await dbAll("purchase_budgets"))
    .filter((budget) => (budget.status || "active") === "active")
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  select.innerHTML =
    '<option value="">No purchase list</option>' +
    budgets
      .map(
        (budget) =>
          '<option value="' +
          escapeHtml(String(budget.id)) +
          '">' +
          escapeHtml(budget.name || "Purchase list") +
          "</option>",
      )
      .join("");
  select.value = selectedId == null ? "" : String(selectedId);
}

async function selectPurchaseBudget(id) {
  _selectedPurchaseBudgetId = id || "";
  await renderPurchaseBudget();
}
window.selectPurchaseBudget = selectPurchaseBudget;

async function renderPurchaseListItems(budget) {
  const list = document.getElementById("purchase-list-items");
  const actions = document.querySelector(".purchase-list-actions");
  const moveTarget = document.getElementById("purchase-list-move-target");
  if (!list) return;
  if (!budget) {
    if (actions) actions.style.display = "none";
    list.innerHTML =
      '<div class="purchase-list-empty">Create a purchase list, then add Wishlist items to it.</div>';
    return;
  }
  if (actions) actions.style.display = "grid";
  const budgets = (await dbAll("purchase_budgets")).filter(
    (entry) =>
      (entry.status || "active") === "active" &&
      String(entry.id) !== String(budget.id),
  );
  if (moveTarget) {
    moveTarget.innerHTML =
      '<option value="">Move all to...</option>' +
      budgets
        .map(
          (entry) =>
            '<option value="' +
            escapeHtml(String(entry.id)) +
            '">' +
            escapeHtml(entry.name || "Purchase list") +
            "</option>",
        )
        .join("");
  }
  const wishes = (await dbAll("wishlist")).filter(
    (wish) => String(wish.purchaseBudgetId || "") === String(budget.id),
  );
  if (!wishes.length) {
    list.innerHTML =
      '<div class="purchase-list-empty">No items in this purchase list yet. Add items from Wishlist.</div>';
    return;
  }
  list.innerHTML =
    '<div class="purchase-list-items-head">Items in this list <span>' +
    wishes.length +
    "</span></div>" +
    wishes
      .map((wish) => {
        const stocked = wishStatus(wish) === "stocked";
        return (
          '<div class="purchase-list-item' +
          (stocked ? " is-stocked" : "") +
          '">' +
          '<div class="purchase-list-item-main"><strong>' +
          escapeHtml(wish.name || wish.code || "Item") +
          "</strong><span>" +
          (wish.qty || 1) +
          " pcs" +
          (wish.estimatedCost
            ? " - " + fmt((wish.estimatedCost || 0) * (wish.qty || 1))
            : "") +
          (stocked ? " - Stocked" : "") +
          "</span></div>" +
          '<div class="purchase-list-item-actions">' +
          (stocked
            ? '<span class="purchase-list-stocked">Stocked</span>'
            : '<input class="purchase-list-actual-qty" id="purchase-qty-' +
              wish.id +
              '" type="number" min="1" max="' +
              (wish.qty || 1) +
              '" placeholder="Qty" aria-label="Actual quantity for ' +
              escapeHtml(wish.name || "item") +
              '"><input class="purchase-list-actual-price" id="purchase-price-' +
              wish.id +
              '" type="number" min="0" placeholder="Actual price" aria-label="Actual buying price for ' +
              escapeHtml(wish.name || "item") +
              '"><button type="button" onclick="beginPurchaseListPurchase(' +
              wish.id +
              ')">Purchase</button><button type="button" onclick="markPurchaseListItemStocked(' +
              wish.id +
              ')">Close as stocked</button>') +
          '<button type="button" onclick="returnPurchaseListItem(' +
          wish.id +
          ')">Return to Wishlist</button>' +
          "</div></div>"
        );
      })
      .join("");
}

async function togglePurchaseWishlistChooser() {
  const chooser = document.getElementById("purchase-wishlist-chooser");
  if (!chooser) return;
  chooser.hidden = !chooser.hidden;
  if (!chooser.hidden) await renderPurchaseWishlistChooser();
}
window.togglePurchaseWishlistChooser = togglePurchaseWishlistChooser;

async function renderPurchaseWishlistChooser() {
  const list = document.getElementById("purchase-wishlist-chooser-list");
  const budget = await getActivePurchaseBudget();
  if (!list || !budget) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      wishStatus(wish) !== "stocked" &&
      String(wish.purchaseBudgetId || "") !== String(budget.id),
  );
  list.innerHTML = wishes.length
    ? wishes
        .map(
          (wish) =>
            '<label class="purchase-wishlist-option"><input type="checkbox" value="' +
            wish.id +
            '"><span><strong>' +
            escapeHtml(wish.name || wish.code || "Item") +
            "</strong><small>" +
            (wish.qty || 1) +
            " pcs" +
            (wish.estimatedCost
              ? " - " + fmt((wish.estimatedCost || 0) * (wish.qty || 1))
              : "") +
            "</small></span></label>",
        )
        .join("")
    : '<div class="purchase-list-empty">No unassigned Wishlist items available.</div>';
}

async function assignSelectedWishlistItems() {
  const budget = await getActivePurchaseBudget();
  if (!budget) return toast("Select a purchase list first", "info");
  const selected = Array.from(
    document.querySelectorAll("#purchase-wishlist-chooser-list input:checked"),
  );
  if (!selected.length)
    return toast("Select at least one Wishlist item", "info");
  for (const checkbox of selected)
    await updatePurchaseListItem(Number(checkbox.value), {
      purchaseBudgetId: budget.id,
    });
  const chooser = document.getElementById("purchase-wishlist-chooser");
  if (chooser) chooser.hidden = true;
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast(
    selected.length +
      " item" +
      (selected.length === 1 ? "" : "s") +
      " added to purchase list",
    "ok",
  );
}
window.assignSelectedWishlistItems = assignSelectedWishlistItems;

async function updatePurchaseListItem(wishId, changes) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return null;
  Object.assign(wish, changes);
  await dbPut("wishlist", wish);
  scheduleSync();
  return wish;
}

async function beginPurchaseListPurchase(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const qty = parseInt(
    document.getElementById("purchase-qty-" + wishId)?.value || "0",
    10,
  );
  const unitBuy = parseFloat(
    document.getElementById("purchase-price-" + wishId)?.value ||
      wish.estimatedCost ||
      "0",
  );
  const remaining = Number(wish.qty) || 0;
  if (!Number.isInteger(qty) || qty <= 0 || qty > remaining)
    return toast("Enter a quantity up to the remaining amount", "err");
  if (!Number.isFinite(unitBuy) || unitBuy < 0)
    return toast("Enter the actual buying price", "err");
  _purchaseProcessing = {
    wishId,
    qty,
    unitBuy,
    budgetId: wish.purchaseBudgetId || "",
  };
  await startWishlistRestock(wishId);
}
window.beginPurchaseListPurchase = beginPurchaseListPurchase;

async function markPurchaseListItemStocked(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  await markWishlistStockedById(
    wishId,
    wish.stockedItemId || null,
    wish.qty || 0,
    wish.estimatedCost || 0,
  );
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Item marked stocked", "ok");
}
window.markPurchaseListItemStocked = markPurchaseListItemStocked;

async function returnPurchaseListItem(wishId) {
  await updatePurchaseListItem(wishId, {
    purchaseBudgetId: "",
    purchaseStatus: "unstocked",
    status: "prospective",
  });
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Item returned to Wishlist", "ok");
}
window.returnPurchaseListItem = returnPurchaseListItem;

async function moveAllPurchaseListItems() {
  const budget = await getActivePurchaseBudget();
  const targetId =
    document.getElementById("purchase-list-move-target")?.value || "";
  if (!budget || !targetId)
    return toast("Choose another purchase list", "info");
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  for (const wish of wishes)
    await updatePurchaseListItem(wish.id, { purchaseBudgetId: targetId });
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Items moved to the other list", "ok");
}
window.moveAllPurchaseListItems = moveAllPurchaseListItems;

async function emptyPurchaseList() {
  const budget = await getActivePurchaseBudget();
  if (!budget) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  for (const wish of wishes)
    await updatePurchaseListItem(wish.id, {
      purchaseBudgetId: "",
      purchaseStatus: "unstocked",
      status: "prospective",
    });
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Unstocked items returned to Wishlist", "ok");
}
window.emptyPurchaseList = emptyPurchaseList;

async function recyclePurchaseList() {
  const budget = await getActivePurchaseBudget();
  if (!budget) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  for (const wish of wishes)
    await updatePurchaseListItem(wish.id, {
      purchaseBudgetId: "",
      purchaseStatus: "unstocked",
      status: "prospective",
    });
  budget.status = "recycled";
  budget.recycledAt = new Date().toISOString();
  await dbPut("purchase_budgets", budget);
  scheduleSync();
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase list recycled", "ok");
}
window.recyclePurchaseList = recyclePurchaseList;

async function completePurchaseList() {
  const budget = await getActivePurchaseBudget();
  if (!budget) return;
  const outstanding = (await dbAll("wishlist")).some(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  if (outstanding)
    return toast("Process or return all unstocked items first", "info");
  budget.status = "completed";
  budget.completedAt = new Date().toISOString();
  await dbPut("purchase_budgets", budget);
  _selectedPurchaseBudgetId = "";
  scheduleSync();
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase list completed", "ok");
}
window.completePurchaseList = completePurchaseList;

async function renderPurchaseListHistory() {
  const el = document.getElementById("purchase-list-history");
  if (!el || !db || !db.objectStoreNames.contains("purchase_budgets")) return;
  const history = (await dbAll("purchase_budgets"))
    .filter((budget) => ["completed", "recycled"].includes(budget.status))
    .sort(
      (a, b) =>
        new Date(b.completedAt || b.recycledAt || b.createdAt || 0) -
        new Date(a.completedAt || a.recycledAt || a.createdAt || 0),
    );
  el.innerHTML = history.length
    ? '<div class="purchase-list-history-title">Purchase history</div>' +
      history
        .map((budget) => {
          const total = (budget.purchaseHistory || []).reduce(
            (sum, row) => sum + (Number(row.total) || 0),
            0,
          );
          const items = (budget.purchaseHistory || [])
            .map(
              (row) =>
                escapeHtml(row.name || "Item") +
                " x" +
                row.qty +
                " @ " +
                fmt(row.actualBuyPrice || 0),
            )
            .join(", ");
          return (
            '<div class="purchase-list-history-row"><strong>' +
            escapeHtml(budget.name || "Purchase list") +
            "</strong><span>" +
            (budget.status === "completed" ? "Completed" : "Recycled") +
            " - " +
            escapeHtml(
              String(
                (
                  budget.completedAt ||
                  budget.recycledAt ||
                  budget.createdAt ||
                  ""
                ).slice(0, 10),
              ),
            ) +
            "</span><span>" +
            (items || "No purchases recorded") +
            "</span><b>" +
            fmt(total) +
            "</b></div>"
          );
        })
        .join("")
    : "";
}

function budgetDateInRange(date, budget) {
  if (!date) return true;
  const value = String(date).slice(0, 10);
  if (budget.startDate && value < budget.startDate) return false;
  if (budget.endDate && value > budget.endDate) return false;
  return true;
}

async function computePurchaseBudget() {
  const budget = await getActivePurchaseBudget();
  if (!budget)
    return {
      budget: null,
      planned: 0,
      purchased: 0,
      remaining: 0,
      unfunded: 0,
      plannedCount: 0,
    };
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const plannedWishes = wishes.filter((wish) => {
    if ((wish.status || "prospective") === "stocked") return false;
    if (String(wish.purchaseBudgetId || "") !== String(budget.id)) return false;
    if (
      wish.plannedPurchaseDate &&
      !budgetDateInRange(wish.plannedPurchaseDate, budget)
    )
      return false;
    return Number(wish.estimatedCost) > 0;
  });
  const planned = plannedWishes.reduce(
    (sum, wish) =>
      sum + (Number(wish.estimatedCost) || 0) * (Number(wish.qty) || 1),
    0,
  );
  const purchased = (budget.purchaseHistory || [])
    .filter((entry) => budgetDateInRange(entry.date || entry.createdAt, budget))
    .reduce((sum, entry) => sum + (Number(entry.total) || 0), 0);
  const amount = Number(budget.amount) || 0;
  return {
    budget,
    planned,
    purchased,
    remaining: amount - purchased,
    unfunded: Math.max(0, planned - amount),
    plannedCount: plannedWishes.length,
  };
}

function purchaseBudgetMetricsHtml(summary) {
  if (!summary.budget)
    return '<div class="purchase-budget-empty">Create a budget to track planned and actual stock spending.</div>';
  const cells = [
    ["Budget", summary.budget.amount],
    ["Planned", summary.planned],
    ["Purchased", summary.purchased],
    ["Remaining", summary.remaining],
    ["Unfunded", summary.unfunded],
  ];
  return cells
    .map(
      ([label, value]) =>
        '<div class="purchase-budget-metric"><span>' +
        label +
        "</span><strong>" +
        fmt(value) +
        "</strong></div>",
    )
    .join("");
}

async function renderPurchaseBudget() {
  const summary = await computePurchaseBudget();
  await renderPurchaseListOptions(
    "purchase-budget-select",
    summary.budget ? summary.budget.id : "",
  );
  const budgetSelect = document.getElementById("purchase-budget-select");
  if (budgetSelect?.options[0])
    budgetSelect.options[0].textContent = "Select purchase list";
  const status = document.getElementById("purchase-budget-status");
  const sub = document.getElementById("purchase-budget-sub");
  const metrics = document.getElementById("purchase-budget-metrics");
  const warning = document.getElementById("purchase-budget-warning");
  if (status) status.textContent = summary.budget ? "Active" : "No budget";
  if (sub)
    sub.textContent = summary.budget
      ? summary.budget.name || "Current budget"
      : "Plan stock spending before you buy.";
  if (metrics) metrics.innerHTML = purchaseBudgetMetricsHtml(summary);
  await renderPurchaseListItems(summary.budget);
  await renderPurchaseListHistory();
  if (warning) {
    const warnings = [];
    if (summary.unfunded > 0)
      warnings.push(
        "Planned purchases exceed this budget by " +
          fmt(summary.unfunded) +
          ".",
      );
    if (summary.remaining < 0)
      warnings.push(
        "Actual spending is over budget by " +
          fmt(Math.abs(summary.remaining)) +
          ".",
      );
    warning.hidden = !warnings.length;
    warning.textContent = warnings.join(" ");
  }
  const dash = document.getElementById("dash-budget-metrics");
  if (dash) {
    dash.innerHTML = summary.budget
      ? "<span>" +
        escapeHtml(summary.budget.name || "Active budget") +
        "</span><strong>Budget " +
        fmt(summary.budget.amount) +
        "</strong><strong>Planned " +
        fmt(summary.planned) +
        "</strong><strong>Purchased " +
        fmt(summary.purchased) +
        '</strong><strong class="' +
        (summary.remaining < 0 ? "is-over" : "") +
        '">Remaining ' +
        fmt(summary.remaining) +
        "</strong>"
      : "No active purchase budget";
  }
  return summary;
}

async function savePurchaseBudget() {
  const name = Input.text("budget-name");
  const amount = Input.money("budget-amount");
  const startDate = Input.raw("budget-start-date");
  const endDate = Input.raw("budget-end-date");
  if (!name) return Validate.fail("Enter a budget name", "budget-name");
  if (!Validate.moneyRequired(amount, "budget-amount", "Budget amount")) return;
  if (startDate && endDate && endDate < startDate)
    return Validate.fail(
      "End date must be after start date",
      "budget-end-date",
    );
  const entry = {
    name,
    amount,
    startDate,
    endDate,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  entry.id = await dbAdd("purchase_budgets", entry);
  _selectedPurchaseBudgetId = entry.id;
  [
    "budget-name",
    "budget-amount",
    "budget-start-date",
    "budget-end-date",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  scheduleSync();
  await renderPurchaseListOptions("wish-purchase-list", "");
  await renderPurchaseListOptions("wd-purchase-list", "");
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase budget set", "ok");
}
window.savePurchaseBudget = savePurchaseBudget;
window.renderPurchaseBudget = renderPurchaseBudget;

let _expandedShoeGroups = new Set();
let _expandedTypeGroups = new Set();

function toggleShoeGroup(code) {
  if (_expandedShoeGroups.has(code)) {
    _expandedShoeGroups.delete(code);
  } else {
    _expandedShoeGroups.add(code);
  }
  renderList();
}
window.toggleShoeGroup = toggleShoeGroup;

// ══════════════════════════════════════════════════════════════════
// AI ASSISTANT  —  Google Gemini 2.5 Flash
// ══════════════════════════════════════════════════════════════════
const KEY_GEMINI = "mg_gemini_key";
const KEY_UNITS = "mg_units";
const KEY_WISHLIST_SUPPLIERS = "mgs_wishlist_suppliers";

function getWishlistSuppliers() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(KEY_WISHLIST_SUPPLIERS) || "[]",
    );
    return Array.isArray(saved)
      ? saved.filter(Boolean).sort((a, b) => a.localeCompare(b))
      : [];
  } catch (_) {
    return [];
  }
}

function renderWishlistSupplierOptions() {
  const select = document.getElementById("wish-supplier");
  if (!select) return;
  const current = select.value;
  const suppliers = getWishlistSuppliers();
  select.innerHTML =
    '<option value="">From Where?</option>' +
    suppliers
      .map(
        (supplier) =>
          '<option value="' +
          escapeHtml(supplier) +
          '">' +
          escapeHtml(supplier) +
          "</option>",
      )
      .join("");
  select.value = suppliers.includes(current) ? current : "";
}

function renderWishlistUnitOptions() {
  const picker = document.getElementById("wish-unit-picker");
  const valueInput = document.getElementById("wish-unit");
  if (!picker || !valueInput) return;
  const current = valueInput.value;
  const units = getActiveUnits();
  const selected = units.some((unit) => unit.abbr === current)
    ? current
    : units[0]?.abbr || "";
  valueInput.value = selected;
  picker.innerHTML = units.length
    ? units
        .map(
          (unit) =>
            '<button type="button" class="unit-chip wish-unit-chip' +
            (unit.abbr === selected ? " unit-chip-on" : "") +
            '" role="radio" aria-checked="' +
            (unit.abbr === selected ? "true" : "false") +
            '" onclick="selectWishlistUnit(&quot;' +
            escapeHtml(unit.abbr) +
            '&quot;)"><span class="unit-chip-abbr">' +
            escapeHtml(unit.abbr) +
            '</span><span class="unit-chip-name">' +
            escapeHtml(unit.name) +
            "</span></button>",
        )
        .join("")
    : '<span class="wish-unit-empty">No active units</span>';
}

function selectWishlistUnit(abbr) {
  const valueInput = document.getElementById("wish-unit");
  if (!valueInput) return;
  const activeUnits = getActiveUnits();
  valueInput.value = activeUnits.some((unit) => unit.abbr === abbr)
    ? abbr
    : activeUnits[0]?.abbr || "";
  renderWishlistUnitOptions();
}
window.selectWishlistUnit = selectWishlistUnit;

function renderWishlistSuppliers() {
  const list = document.getElementById("wishlist-suppliers-list");
  if (!list) return;
  const suppliers = getWishlistSuppliers();
  list.innerHTML = suppliers.length
    ? suppliers
        .map(
          (supplier) =>
            '<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--border);"><span>' +
            escapeHtml(supplier) +
            '</span><button type="button" class="settings-btn settings-btn--ghost" onclick="removeWishlistSupplier(' +
            JSON.stringify(supplier).replace(/</g, "\\u003c") +
            ')"><i class="fa-solid fa-trash"></i></button></div>',
        )
        .join("")
    : '<div style="font-size:12px;color:var(--muted);">No suppliers added yet.</div>';
  renderWishlistSupplierOptions();
}

function addWishlistSupplier() {
  const input = document.getElementById("supplier-setting-input");
  const name = String(input?.value || "").trim();
  if (!name) return toast("Enter a supplier name", "err");
  const suppliers = getWishlistSuppliers();
  if (
    !suppliers.some((supplier) => supplier.toLowerCase() === name.toLowerCase())
  )
    suppliers.push(name);
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(suppliers));
  if (input) input.value = "";
  renderWishlistSuppliers();
  toast("Supplier added", "ok");
}
window.addWishlistSupplier = addWishlistSupplier;

function removeWishlistSupplier(name) {
  const suppliers = getWishlistSuppliers().filter(
    (supplier) => supplier !== name,
  );
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(suppliers));
  renderWishlistSuppliers();
}
window.removeWishlistSupplier = removeWishlistSupplier;

// ══════════════════════════════════════════════════════════════════
// UNITS OF MEASUREMENT
// ══════════════════════════════════════════════════════════════════

const DEFAULT_UNITS = [
  { abbr: "Pcs", name: "Pieces", active: true },
  { abbr: "Pkt", name: "Packet", active: true },
  { abbr: "Box", name: "Box", active: true },
  { abbr: "Ctn", name: "Carton", active: true },
  { abbr: "Dzn", name: "Dozen", active: true },
  { abbr: "Pr", name: "Pair", active: true },
  { abbr: "Set", name: "Set", active: true },
  { abbr: "Bdl", name: "Bundle", active: false },
  { abbr: "Roll", name: "Roll", active: false },
  { abbr: "Btl", name: "Bottle", active: true },
  { abbr: "Can", name: "Can", active: false },
  { abbr: "Bag", name: "Bag", active: true },
  { abbr: "Sack", name: "Sack", active: false },
  { abbr: "Kg", name: "Kilogram", active: true },
  { abbr: "g", name: "Gram", active: false },
  { abbr: "L", name: "Litre", active: true },
  { abbr: "ml", name: "Millilitre", active: false },
  { abbr: "m", name: "Metre", active: false },
  { abbr: "cm", name: "Centimetre", active: false },
  { abbr: "m²", name: "Square metre", active: false },
  { abbr: "m³", name: "Cubic metre", active: false },
  { abbr: "Hr", name: "Hour", active: false },
  { abbr: "Day", name: "Day", active: false },
];

/** Returns the current units array (from localStorage, or defaults) */
function getUnits() {
  try {
    const saved = localStorage.getItem(KEY_UNITS);
    return saved ? JSON.parse(saved) : [...DEFAULT_UNITS];
  } catch (_) {
    return [...DEFAULT_UNITS];
  }
}

/** Returns only active units */
function getActiveUnits() {
  return getUnits().filter((u) => u.active);
}
window.getActiveUnits = getActiveUnits;

function _saveUnits(units) {
  localStorage.setItem(KEY_UNITS, JSON.stringify(units));
}

function toggleUnit(abbr) {
  const units = getUnits();
  const u = units.find((x) => x.abbr === abbr);
  if (u) u.active = !u.active;
  _saveUnits(units);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
}
window.toggleUnit = toggleUnit;

function resetUnitsToDefault() {
  if (!confirm("Reset units to the default list?")) return;
  _saveUnits([...DEFAULT_UNITS]);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
  toast("Units reset to defaults", "ok");
}
window.resetUnitsToDefault = resetUnitsToDefault;

function addCustomUnit() {
  const abbr = (document.getElementById("unit-add-abbr")?.value || "").trim();
  const name = (document.getElementById("unit-add-name")?.value || "").trim();
  if (!abbr) {
    toast("Enter abbreviation (e.g. Pkt)", "err");
    return;
  }
  if (!name) {
    toast("Enter full name (e.g. Packet)", "err");
    return;
  }
  const units = getUnits();
  if (units.find((u) => u.abbr.toLowerCase() === abbr.toLowerCase())) {
    toast('"' + abbr + '" already exists', "err");
    return;
  }
  units.push({ abbr, name, active: true, custom: true });
  _saveUnits(units);
  document.getElementById("unit-add-abbr").value = "";
  document.getElementById("unit-add-name").value = "";
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
  toast("Unit added", "ok");
}
window.addCustomUnit = addCustomUnit;

function removeCustomUnit(abbr) {
  if (!confirm('Remove "' + abbr + '" unit?')) return;
  const units = getUnits().filter((u) => u.abbr !== abbr);
  _saveUnits(units);
  renderUnitsSettings();
  if (typeof renderWishlistUnitOptions === "function")
    renderWishlistUnitOptions();
}
window.removeCustomUnit = removeCustomUnit;

function renderUnitsSettings() {
  const container = document.getElementById("units-chip-list");
  if (!container) return;
  const units = getUnits();
  container.innerHTML = units
    .map(
      (u) => `
    <div class="unit-chip ${u.active ? "unit-chip-on" : ""}" onclick="toggleUnit('${escapeHtml(u.abbr)}')">
      <span class="unit-chip-abbr">${escapeHtml(u.abbr)}</span>
      <span class="unit-chip-name">${escapeHtml(u.name)}</span>
      ${u.custom ? `<button type="button" class="unit-chip-del" onclick="event.stopPropagation();removeCustomUnit('${escapeHtml(u.abbr)}')" title="Remove">×</button>` : ""}
    </div>`,
    )
    .join("");
  // Update active count
  const countEl = document.getElementById("units-active-count");
  if (countEl)
    countEl.textContent = units.filter((u) => u.active).length + " active";
}
window.renderUnitsSettings = renderUnitsSettings;

function getGeminiKey() {
  return localStorage.getItem(KEY_GEMINI) || "";
}

function saveGeminiKey() {
  const val = (
    document.getElementById("gemini-api-key-input")?.value || ""
  ).trim();
  if (!val) {
    toast("Paste your Gemini API key first", "err");
    return;
  }
  if (!val.startsWith("AIza")) {
    toast(
      'Key should start with "AIza" — check you copied the full key',
      "err",
    );
    return;
  }
  localStorage.setItem(KEY_GEMINI, val);
  _aiUpdateKeyUI(true);
  _aiShowFab();
  toast("AI key saved — tap ✦ button to use AI", "ok");
}
window.saveGeminiKey = saveGeminiKey;

function clearGeminiKey() {
  if (!confirm("Remove the Gemini API key? AI features will be disabled."))
    return;
  localStorage.removeItem(KEY_GEMINI);
  const inp = document.getElementById("gemini-api-key-input");
  if (inp) inp.value = "";
  _aiUpdateKeyUI(false);
  _aiShowFab();
  toast("API key removed", "");
}
window.clearGeminiKey = clearGeminiKey;

function _aiUpdateKeyUI(hasKey) {
  const st = document.getElementById("gemini-key-status");
  const dot = document.getElementById("gemini-key-dot");
  if (st) {
    st.textContent = hasKey ? "✓ Active — AI Assistant is ready" : "";
    st.style.color = hasKey ? "var(--green)" : "var(--muted)";
  }
  if (dot) {
    dot.className =
      "ai-set-dot " + (hasKey ? "ai-set-dot-on" : "ai-set-dot-off");
  }
}

function _aiShowFab() {
  const fab = document.getElementById("ai-fab");
  if (fab) fab.style.display = getGeminiKey() ? "flex" : "none";
}

/** Calls Gemini Flash and returns the text response */
async function _callGemini(userPrompt, systemPrompt) {
  const key = getGeminiKey();
  if (!key) {
    toast("Add Gemini API key in Settings → AI", "err");
    return null;
  }
  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" +
    key;
  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ parts: [{ text: userPrompt }] }],
    generationConfig: { temperature: 0.4, maxOutputTokens: 1500 },
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data.error)
    throw new Error(
      data.error?.message || "Gemini request failed (HTTP " + res.status + ")",
    );
  return data.candidates?.[0]?.content?.parts?.[0]?.text || "";
}

// ── Panel open/close ───────────────────────────────────────────────
function openAIPanel() {
  const panel = document.getElementById("ai-panel");
  const overlay = document.getElementById("ai-panel-overlay");
  const noKey = document.getElementById("ai-no-key");
  const actions = document.getElementById("ai-actions");
  const chat = document.getElementById("ai-chat");
  if (!panel) return;
  panel.style.display = "flex";
  overlay.style.display = "block";
  chat.style.display = "none";
  const hasKey = !!getGeminiKey();
  if (noKey) noKey.style.display = hasKey ? "none" : "block";
  if (actions) actions.style.display = hasKey ? "flex" : "none";
}
window.openAIPanel = openAIPanel;

function closeAIPanel() {
  document.getElementById("ai-panel").style.display = "none";
  document.getElementById("ai-panel-overlay").style.display = "none";
}
window.closeAIPanel = closeAIPanel;

function aiBack() {
  document.getElementById("ai-chat").style.display = "none";
  document.getElementById("ai-actions").style.display = "flex";
}
window.aiBack = aiBack;

function aiAskMode() {
  document.getElementById("ai-actions").style.display = "none";
  document.getElementById("ai-chat").style.display = "flex";
  document.getElementById("ai-chat-title").textContent = "💬 Ask Anything";
  document.getElementById("ai-ask-input-row").style.display = "flex";
  document.getElementById("ai-chat-body").innerHTML =
    '<div class="ai-msg ai-msg-ai">Ask me anything about your inventory, sales, pricing or business performance. I have access to your data.</div>';
}
window.aiAskMode = aiAskMode;

function _aiShowLoading(title) {
  document.getElementById("ai-actions").style.display = "none";
  document.getElementById("ai-chat").style.display = "flex";
  document.getElementById("ai-chat-title").textContent = title;
  document.getElementById("ai-ask-input-row").style.display = "none";
  document.getElementById("ai-chat-body").innerHTML =
    '<div class="ai-loading"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span> Thinking…</div>';
}

function _aiShowResult(html, showInput) {
  document.getElementById("ai-chat-body").innerHTML = html;
  if (showInput)
    document.getElementById("ai-ask-input-row").style.display = "flex";
}

// ── Build compact context string from current data ─────────────────
async function _aiContext() {
  const items = allItems.length ? allItems : await dbAll("items");
  const sales = await dbAll("sales");
  const today = todayDateStr();

  const topItems = [...items]
    .sort((a, b) => (b.sellPrice || 0) - (a.sellPrice || 0))
    .slice(0, 30);
  const last30sales = sales
    .filter((s) => {
      const d = s.businessDate || (s.date || "").slice(0, 10);
      return d >= today.slice(0, 7) + "-01";
    })
    .slice(-200);

  const itemsSummary = topItems
    .map(
      (i) =>
        `${i.code}|${i.name}|${i.type}|buy:${i.buyPrice || 0}|sell:${i.sellPrice || 0}|qty:${i.qty || 0}|${i.isRecord ? "RECORD" : ""}`,
    )
    .join("\n");

  const salesSummary = last30sales
    .map(
      (s) =>
        `${s.businessDate || s.date?.slice(0, 10)}|${s.itemCode}|${s.itemName}|qty:${s.qty || 1}|rev:${s.revenue || 0}|profit:${s.profit || 0}`,
    )
    .join("\n");

  return `SHOP: Mandela General Stores
TODAY: ${today}
INVENTORY (${items.length} items):\n${itemsSummary}
RECENT SALES (last 30 days):\n${salesSummary}`;
}

// ── Feature 1: Restock Scanner ─────────────────────────────────────
async function aiRestockScan() {
  _aiShowLoading("📦 Restock Scanner");
  try {
    const items = allItems.length ? allItems : await dbAll("items");
    const allSales = await dbAll("sales");
    const itemCodes = new Set(items.map((i) => i.code));

    // Group sales of items NOT in inventory
    const missing = {};
    allSales.forEach((s) => {
      if (!s.itemCode || itemCodes.has(s.itemCode)) return;
      if (!missing[s.itemCode])
        missing[s.itemCode] = {
          code: s.itemCode,
          name: s.itemName || s.itemCode,
          sales: 0,
          revenue: 0,
          lastSold: "",
        };
      missing[s.itemCode].sales += s.qty || 1;
      missing[s.itemCode].revenue += s.revenue || 0;
      if (s.businessDate > missing[s.itemCode].lastSold)
        missing[s.itemCode].lastSold = s.businessDate || "";
    });

    const list = Object.values(missing).sort((a, b) => b.revenue - a.revenue);

    if (!list.length) {
      _aiShowResult(
        '<div class="ai-msg ai-msg-ai">✅ All items sold in your history are already in your inventory. Nothing missing!</div>',
      );
      return;
    }

    const prompt = `You are an inventory advisor for a small retail shop.
Items sold but NOT in inventory (code | name | times sold | revenue):
${list.map((x) => `${x.code} | ${x.name} | ${x.sales}x | KES ${x.revenue}`).join("\n")}

For each item: suggest a short restocking note (1 line). Format as JSON array: [{"code":"..","name":"..","suggestion":".."}]`;

    const sys =
      "You are a concise retail inventory advisor. Respond only with valid JSON.";
    const aiText = await _callGemini(prompt, sys);

    let suggestions = [];
    try {
      suggestions = JSON.parse(
        aiText
          .replace(/```json?/g, "")
          .replace(/```/g, "")
          .trim(),
      );
    } catch (_) {
      suggestions = [];
    }

    const cards = list
      .map((x, i) => {
        const sug =
          suggestions.find((s) => s.code === x.code)?.suggestion || "";
        return `<div class="ai-restock-card">
        <div class="ai-restock-main">
          <div class="ai-restock-name">${escapeHtml(x.name)}</div>
          <div class="ai-restock-code">${escapeHtml(x.code)}</div>
          ${sug ? '<div class="ai-restock-sug">' + escapeHtml(sug) + "</div>" : ""}
        </div>
        <div class="ai-restock-stats">
          <span>${x.sales}× sold</span>
          <span>${fmt(x.revenue)}</span>
        </div>
        <button class="ai-restock-add" onclick="aiAddToInventory('${escapeHtml(x.code)}','${escapeHtml(x.name)}')">
          <i class="fa-solid fa-plus"></i> Add
        </button>
      </div>`;
      })
      .join("");

    _aiShowResult(
      `<div class="ai-msg ai-msg-ai" style="margin-bottom:10px;">Found <strong>${list.length}</strong> items sold but not in inventory. Tap <strong>Add</strong> to add any to your stock.</div>${cards}`,
    );
  } catch (e) {
    _aiShowResult(
      '<div class="ai-msg ai-msg-err">Error: ' +
        escapeHtml(e.message) +
        "</div>",
    );
  }
}
window.aiRestockScan = aiRestockScan;

function aiAddToInventory(code, name) {
  closeAIPanel();
  showPage("add");
  setTimeout(async () => {
    const _defaultType = types.find(
      (t) => t.name === "General" && isCategoryActive(t),
    )
      ? "General"
      : "";
    setAddFormType(_defaultType, { skipTypeChange: false });
    await new Promise((r) => setTimeout(r, 80));
    const el = (id) => document.getElementById(id);
    if (el("f-code")) el("f-code").value = code;
    if (el("f-name")) el("f-name").value = name;
    if (el("f-notes")) el("f-notes").value = "";
    setItemMode(true);
    toast("Pre-filled — add buy price and save", "");
  }, 100);
}
window.aiAddToInventory = aiAddToInventory;

// ── Feature 2: Insights ────────────────────────────────────────────
async function aiInsights() {
  _aiShowLoading("📊 Business Insights");
  try {
    const ctx = await _aiContext();
    const prompt =
      ctx +
      "\n\nAnalyse this business data and give:\n1. Top 3 best-selling items\n2. Top 3 highest-profit items\n3. Items not selling (qty > 0 but 0 sales)\n4. 2-3 actionable recommendations for the shop owner\nKeep it concise and practical.";
    const sys =
      "You are a friendly business advisor for a small Kenyan retail shop. Be concise, use bullet points, mention specific item names and numbers. Use KES for currency.";
    const text = await _callGemini(prompt, sys);
    // Convert markdown-ish to HTML
    const html = text
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\*(.*?)\*/g, "<em>$1</em>")
      .replace(/^#+\s(.+)/gm, '<div class="ai-section-head">$1</div>')
      .replace(/\n/g, "<br>");
    _aiShowResult('<div class="ai-msg ai-msg-ai">' + html + "</div>");
  } catch (e) {
    _aiShowResult(
      '<div class="ai-msg ai-msg-err">Error: ' +
        escapeHtml(e.message) +
        "</div>",
    );
  }
}
window.aiInsights = aiInsights;

// ── Feature 3: Ask anything ────────────────────────────────────────
async function aiSendQuestion() {
  const inp = document.getElementById("ai-ask-input");
  const q = (inp?.value || "").trim();
  if (!q) return;
  if (inp) inp.value = "";

  const body = document.getElementById("ai-chat-body");
  body.innerHTML +=
    '<div class="ai-msg ai-msg-user">' + escapeHtml(q) + "</div>";
  body.innerHTML +=
    '<div class="ai-loading" id="ai-inline-loading"><span class="ai-dot"></span><span class="ai-dot"></span><span class="ai-dot"></span></div>';
  body.scrollTop = body.scrollHeight;

  try {
    const ctx = await _aiContext();
    const prompt = ctx + "\n\nUser question: " + q;
    const sys =
      "You are a helpful business assistant for Mandela General Stores, a small Kenyan retail shop. Use the inventory and sales data provided. Be concise and practical. Use KES for currency.";
    const text = await _callGemini(prompt, sys);
    const el = document.getElementById("ai-inline-loading");
    if (el) el.remove();
    const html = text
      .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
      .replace(/\n/g, "<br>");
    body.innerHTML += '<div class="ai-msg ai-msg-ai">' + html + "</div>";
    body.scrollTop = body.scrollHeight;
  } catch (e) {
    const el = document.getElementById("ai-inline-loading");
    if (el) el.textContent = "Error: " + e.message;
  }
}
window.aiSendQuestion = aiSendQuestion;

// ── Init: always show FAB (dims when no key, active when key set) ──
function _aiShowFab() {
  const fab = document.getElementById("ai-fab");
  if (!fab) return;
  fab.style.display = "flex";
  fab.style.opacity = getGeminiKey() ? "1" : "0.5";
  fab.title = getGeminiKey()
    ? "AI Assistant"
    : "AI Assistant — add API key in Settings";
}
setTimeout(_aiShowFab, 500);

// ══════════════════════════════════════════════════════════════════
// GLOBAL SEARCH  (dashboard quick-find + inventory enhancement)
// ══════════════════════════════════════════════════════════════════

let _gscTimer = null;

/** Score how well an item matches the query (higher = better match) */
function _gscScore(item, q) {
  if (!q) return 0;
  const normalize = (value) =>
    String(value == null ? "" : value)
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ");
  const normalizedQuery = normalize(q);
  const name = normalize(item.name);
  const code = normalize(item.code);
  const type = normalize(item.type);
  const variant = normalize(item.variant || item.size);
  const aliases = Array.isArray(item.aliases) ? item.aliases : [];
  const aliasFields = aliases.flatMap((alias) =>
    typeof alias === "string"
      ? [normalize(alias)]
      : [normalize(alias.name), normalize(alias.code)],
  );
  const fields = [
    code,
    name,
    type,
    variant,
    normalize(item.category),
    ...aliasFields,
  ];
  let s = 0;
  if (
    code === normalizedQuery ||
    aliasFields.some((field) => field && field === normalizedQuery)
  )
    s += 120;
  if (name === normalizedQuery) s += 100;
  if (
    code.startsWith(normalizedQuery) ||
    aliasFields.some((field) => field && field.startsWith(normalizedQuery))
  )
    s += 70;
  if (name.startsWith(normalizedQuery)) s += 60;
  if (
    code.includes(normalizedQuery) ||
    aliasFields.some((field) => field && field.includes(normalizedQuery))
  )
    s += 40;
  if (name.includes(normalizedQuery)) s += 35;
  if (variant.includes(normalizedQuery)) s += 20;
  if (type.includes(normalizedQuery)) s += 10;

  const queryTokens = normalizedQuery.match(/[a-z0-9]+/g) || [];
  const fieldTokens = fields.flatMap(
    (field) => field.match(/[a-z0-9]+/g) || [],
  );
  if (!queryTokens.length) return s;

  for (const queryToken of queryTokens) {
    if (fieldTokens.includes(queryToken)) {
      s += 15;
    } else if (
      queryToken.length >= 3 &&
      fieldTokens.some((token) => token.startsWith(queryToken))
    ) {
      s += 10;
    } else {
      return 0;
    }
  }
  return s;
}

/** Wrap matching text in a highlight span */
function _gscHighlight(text, q) {
  if (!q || !text) return escapeHtml(text || "");
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return escapeHtml(text);
  return (
    escapeHtml(text.slice(0, idx)) +
    '<mark class="gsc-hl">' +
    escapeHtml(text.slice(idx, idx + q.length)) +
    "</mark>" +
    escapeHtml(text.slice(idx + q.length))
  );
}

async function _gscSearch(raw) {
  const q = (raw || "").trim().toLowerCase();
  if (!q) {
    gscHideResults();
    return;
  }

  const items = allItems.length ? allItems : await dbAll("items");
  await enrichShoeItems(items);

  // Score & sort
  const scored = items
    .map((item) => ({ item, score: _gscScore(item, q) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  const container = document.getElementById("gsc-results");
  if (!container) return;

  if (!scored.length) {
    container.innerHTML =
      '<div class="gsc-empty"><i class="fa-solid fa-magnifying-glass"></i> No items match "<strong>' +
      escapeHtml(raw) +
      '</strong>"</div>';
    container.style.display = "block";
    return;
  }

  const allSizes = await dbAll("shoe_sizes");
  const allSales = await dbAll("sales");
  const soldMap = {};
  allSales.forEach((s) => {
    soldMap[s.itemId] = (soldMap[s.itemId] || 0) + (s.qty || 1);
  });

  let html = "";
  for (const { item } of scored) {
    const t = getTypeObj(item.type);
    const sell = item.sellPrice || item.sell || 0;
    const sellMin = item.sellPriceMin || 0;
    const isRec = itemMatchesTrackingFilter(item, "record", allSizes);
    const qty = isRec ? 0 : await displayStockQty(item);
    const sold = soldMap[item.id] || 0;

    const stockCls = isRec
      ? "gsc-badge-rec"
      : qty === 0
        ? "gsc-badge-out"
        : qty <= LOW_STOCK_LEVEL
          ? "gsc-badge-low"
          : "gsc-badge-ok";
    const stockLbl = isRec ? "Record" : qty === 0 ? "Out" : qty + " pcs";
    const priceStr =
      sellMin > 0 && sellMin < sell
        ? fmt(sellMin) + " – " + fmt(sell)
        : sell > 0
          ? fmt(sell)
          : "—";

    html += `<div class="gsc-item" onclick="gscOpenItem(${item.id})" role="button" tabindex="0">
      <div class="gsc-item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
      <div class="gsc-item-body">
        <div class="gsc-item-name">${_gscHighlight(item.name || item.code, raw)}</div>
        <div class="gsc-item-meta">
          <span class="gsc-item-code">${_gscHighlight(item.code, raw)}</span>
          <span class="gsc-item-type">${escapeHtml(item.type || "")}</span>
          ${sold ? '<span class="gsc-item-sold">' + sold + " sold</span>" : ""}
        </div>
      </div>
      <div class="gsc-item-right">
        <div class="gsc-item-price">${priceStr}</div>
        <span class="gsc-badge ${stockCls}">${stockLbl}</span>
      </div>
    </div>`;
  }

  // Footer action
  html += `<div class="gsc-footer">
    <button class="gsc-view-all" onclick="gscViewAll()">
      <i class="fa-solid fa-list"></i>
      View all ${scored.length === 12 ? "12+" : scored.length} results in Inventory
    </button>
  </div>`;

  container.innerHTML = html;
  container.style.display = "block";
  const backdrop = document.getElementById("gsc-backdrop");
  if (backdrop) backdrop.style.display = "block";
}

function gscOnInput(val) {
  const clearBtn = document.getElementById("gsc-clear");
  if (clearBtn) clearBtn.style.display = val ? "flex" : "none";
  clearTimeout(_gscTimer);
  if (!val.trim()) {
    gscHideResults();
    return;
  }
  _gscTimer = setTimeout(() => _gscSearch(val), 120);
}

function gscOnKey(e) {
  if (e.key === "Escape") {
    gscClear();
    return;
  }
  if (e.key === "Enter") {
    const first = document.querySelector(".gsc-item");
    if (first) first.click();
  }
}

function gscHideResults() {
  const r = document.getElementById("gsc-results");
  const b = document.getElementById("gsc-backdrop");
  if (r) r.style.display = "none";
  if (b) b.style.display = "none";
}

function gscClear() {
  const inp = document.getElementById("gsc-input");
  const btn = document.getElementById("gsc-clear");
  if (inp) inp.value = "";
  if (btn) btn.style.display = "none";
  gscHideResults();
}

function gscOpenItem(itemId) {
  gscClear();
  openSheet(itemId);
}

function gscViewAll() {
  const q = (document.getElementById("gsc-input")?.value || "").trim();
  gscClear();
  showPage("list");
  const inv = document.querySelector("[data-stocklist-search]");
  if (inv) {
    inv.value = q;
    onInventorySearch(q, inv);
  }
}

window.gscOnInput = gscOnInput;
window.gscOnKey = gscOnKey;
window.gscClear = gscClear;
window.gscOpenItem = gscOpenItem;
window.gscViewAll = gscViewAll;

// ── Inventory search wrapper (adds clear button, re-uses renderList) ─
function onInventorySearch(val, source) {
  document.querySelectorAll("[data-stocklist]").forEach((component) => {
    const search = component.querySelector("[data-stocklist-search]");
    const clearButton = component.querySelector(
      "[data-stocklist-search-clear]",
    );
    if (search && search !== source) search.value = val;
    if (clearButton) clearButton.style.display = val ? "flex" : "none";
  });
  renderList();
  if (source?.closest("[data-stocklist-sales]")) {
    onSellSearch(val, source);
  }
}

function clearInventorySearch(trigger) {
  const component = trigger?.closest("[data-stocklist]");
  const inp =
    component?.querySelector("[data-stocklist-search]") ||
    document.querySelector("[data-stocklist-search]");
  if (inp) {
    inp.value = "";
    onInventorySearch("", inp);
    inp.focus();
  } else {
    renderList();
  }
}

window.onInventorySearch = onInventorySearch;
window.clearInventorySearch = clearInventorySearch;

function toggleTypeGroup(parentTypeId) {
  if (_expandedTypeGroups.has(parentTypeId)) {
    _expandedTypeGroups.delete(parentTypeId);
  } else {
    _expandedTypeGroups.add(parentTypeId);
  }
  renderList();
}
window.toggleTypeGroup = toggleTypeGroup;

// ══════════════════════════════════════════════════════════════════
// GENERAL VARIANT UI FUNCTIONS
// ══════════════════════════════════════════════════════════════════

function renderItemUnitOptions(preferredUnit) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;

  const activeUnits = getActiveUnits();
  const selectedUnit = preferredUnit || valueInput.value;
  picker.replaceChildren();
  if (!activeUnits.length) {
    valueInput.value = "";
    const empty = document.createElement("span");
    empty.className = "item-unit-empty";
    empty.textContent = "No active units";
    picker.appendChild(empty);
    return;
  }

  const currentUnit = activeUnits.some((unit) => unit.abbr === selectedUnit)
    ? selectedUnit
    : activeUnits[0].abbr;
  valueInput.value = currentUnit;
  activeUnits.forEach((unit) => {
    const card = document.createElement("label");
    const selected = unit.abbr === currentUnit;
    card.className = "item-unit-card" + (selected ? " is-selected" : "");
    card.title = unit.name;

    const radio = document.createElement("input");
    radio.className = "item-unit-radio";
    radio.type = "radio";
    radio.name = "f-unit-option";
    radio.value = unit.abbr;
    radio.checked = selected;
    radio.setAttribute("aria-label", unit.name);
    radio.addEventListener("change", () => selectItemUnit(unit.abbr));

    const abbr = document.createElement("span");
    abbr.textContent = unit.abbr;
    card.append(radio, abbr);
    picker.appendChild(card);
  });
}

function selectItemUnit(abbr) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;
  if (!getActiveUnits().some((unit) => unit.abbr === abbr)) return;

  valueInput.value = abbr;
  picker.querySelectorAll(".item-unit-radio").forEach((radio) => {
    const selected = radio.value === abbr;
    radio.checked = selected;
    radio.closest(".item-unit-card")?.classList.toggle("is-selected", selected);
  });
}

function setItemMode(isRecord) {
  _addFormIsRecord = !!isRecord;

  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("record-only-mode", !!isRecord);

  // Sync checkbox state (called programmatically during clearForm)
  const toggleInput = document.getElementById("mode-toggle-input");
  if (toggleInput) toggleInput.checked = !isRecord;

  // Highlight the active label
  const modeBar = document.getElementById("item-mode-toggle");
  const optRecord = document.getElementById("mode-opt-record");
  const optTrack = document.getElementById("mode-opt-track");
  if (optRecord) optRecord.classList.toggle("mode-opt-active", !!isRecord);
  if (optTrack) optTrack.classList.toggle("mode-opt-active", !isRecord);
  if (modeBar) modeBar.classList.toggle("record-mode", !!isRecord);

  // Show/hide qty and keep the mode guidance beside the switch.
  const qtyField = document.getElementById("f-stock-row");
  renderItemUnitOptions();
  const recordNote = document.getElementById("record-mode-note");
  const recordMessage = document.getElementById("record-mode-message");
  if (recordMessage) {
    recordMessage.textContent = isRecord
      ? "Qty not tracked - item always shows as available for sale."
      : "Qty is tracked - ALWAYS enter the correct item quantities.";
  }
  if (recordNote) recordNote.classList.toggle("track-mode-note", !isRecord);
  if (isRecord) {
    if (qtyField) qtyField.style.display = "none";
    const qtyEl = document.getElementById("f-qty");
    const editId = UI.el("edit-id")?.value || "";
    if (qtyEl && !editId.startsWith("shoe_edit_")) qtyEl.value = "0";
  } else {
    if (qtyField) qtyField.style.removeProperty("display");
  }

  // Re-evaluate shoe panel visibility — toggling mode on a footwear category
  // must show/hide sizes immediately without waiting for onTypeChange
  applyAddFormFootwearUI(isAddFormFootwearContext());
}
window.setItemMode = setItemMode;

// ═══════════════════════════════════════════════════════════
// DAY RECONCILIATION - FLOW CONTROLLER
// Steps keyed by date in localStorage:
//   no data        to step: open  (show Open Day btn)
//   opened_only    to step: opening_form (show opening balances form)
//   opening_locked to step: close_btn (show Close Day btn)
//   closing_form   to step: closing_form (show closing form)
//   reconciled     to step: reconciled (insights only)
// ═══════════════════════════════════════════════════════════

const DAY_RECON_KEY = (date) => "mgs_recon_" + date;
const _dayReconMigrationStarted = new Set();

function _getDayRecon(date) {
  try {
    const dayDate = activeDay?.businessDate || activeDay?.business_date;
    if (dayDate === date && activeDay.reconciliation) {
      try {
        localStorage.setItem(
          DAY_RECON_KEY(date),
          JSON.stringify(activeDay.reconciliation),
        );
      } catch (error) {
        console.warn("[day-reconciliation] local mirror update failed", error);
      }
      return activeDay.reconciliation;
    }
    const local = JSON.parse(
      localStorage.getItem(DAY_RECON_KEY(date)) || "null",
    );
    if (local) {
      if (dayDate === date && !activeDay.reconciliation) {
        activeDay.reconciliation = local;
        if (!_dayReconMigrationStarted.has(date)) {
          _dayReconMigrationStarted.add(date);
          dbPut("business_days", activeDay).catch((error) => {
            console.error("[day-reconciliation] migration failed", error);
            toast(
              "Reconciliation is saved locally; cloud sync migration failed",
              "err",
            );
          });
        }
      }
      return local;
    }
    return dayDate === date ? activeDay.reconciliation || null : null;
  } catch (e) {
    console.error("[day-reconciliation] local state could not be read", e);
    return null;
  }
}
function _saveDayRecon(date, data) {
  try {
    localStorage.setItem(DAY_RECON_KEY(date), JSON.stringify(data));
  } catch (error) {
    console.error("[day-reconciliation] local state could not be saved", error);
    toast("Could not save reconciliation on this device", "err");
    return;
  }
  const dayDate = activeDay?.businessDate || activeDay?.business_date;
  if (dayDate === date) {
    activeDay.reconciliation = data;
    activeDay.reconciliationUpdatedAt = new Date().toISOString();
    dbPut("business_days", activeDay).catch((error) => {
      console.error("[day-reconciliation] cloud queue update failed", error);
      toast("Reconciliation is saved on this device; sync failed", "err");
    });
  }
}
function _clearDayRecon(date) {
  localStorage.removeItem(DAY_RECON_KEY(date));
  const dayDate = activeDay?.businessDate || activeDay?.business_date;
  if (dayDate === date) {
    activeDay.reconciliation = null;
    activeDay.reconciliationUpdatedAt = new Date().toISOString();
    dbPut("business_days", activeDay).catch((error) => {
      console.error("[day-reconciliation] clear sync failed", error);
      toast("Reconciliation was cleared locally; sync failed", "err");
    });
  }
}

async function _clearDayReconciliationEntries(date) {
  const finances = await dbAll("finances");
  for (const entry of finances) {
    if (
      entry.type === "reconciliation" &&
      (entry.date || "").slice(0, 10) === date
    )
      await dbDelete("finances", entry.id);
  }
}

// ── openDay: existing logic + advance to opening form ────────────
// Wrap the existing openDay to also advance the state
const _origOpenDay = openDay;
openDay = async function () {
  await _origOpenDay();
  const today = todayDateStr();
  const data = _getDayRecon(today);
  if (!data) {
    _saveDayRecon(today, { step: "opening_form", date: today });
  }
  renderDayState(); // resets the opening form to 0 as part of showing it
};
window.openDay = openDay;

// ── initCloseDay: show closing form ─────────────────────────────
async function initCloseDay() {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today)
    await loadActiveDay();
  if (
    !activeDay ||
    (activeDay.businessDate || activeDay.business_date) !== today ||
    activeDay.status !== "OPEN"
  ) {
    toast("Today's business day is not open.", "err");
    return;
  }
  const data = _getDayRecon(today) || {};
  _saveDayRecon(today, { ...data, step: "closing_form" });
  _clearClosingInputsOnly();
  renderDayState();
}
window.initCloseDay = initCloseDay;

// ── cancelCloseDay (from closing form Cancel btn) ────────────────
function cancelCloseDay() {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  const data = _getDayRecon(today) || {};
  _saveDayRecon(today, { ...data, step: "opening_locked" });
  renderDayState();
}
window.cancelCloseDay = cancelCloseDay;

// ── Internal: close the business day record ──────────────────────
async function _doCloseDay(expectedDate) {
  if (
    !activeDay ||
    (activeDay.businessDate || activeDay.business_date) !== expectedDate ||
    todayDateStr() !== expectedDate
  ) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return false;
  }
  const now = new Date();
  const today = activeDay.businessDate || activeDay.business_date;
  if (today !== expectedDate) return false;
  const allSales = await dbAll("sales");
  const daySales = allSales.filter((s) => _historySaleDate(s) === today);
  const [items, shoeSizes, finances, stockMoves] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
    dbAll("stock_moves"),
  ]);
  const stockQuantitySnapshot = buildStockQuantitySnapshot(
    items,
    shoeSizes,
    stockMoves,
  );
  const closingStock = businessLedgerStockValue(
    items,
    shoeSizes,
    stockQuantitySnapshot,
  );
  const purchases = businessLedgerStockPurchaseSummary(finances, today);
  if (
    todayDateStr() !== expectedDate ||
    (activeDay.businessDate || activeDay.business_date) !== expectedDate
  ) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's closing details.", "err");
    return false;
  }
  const totals = _businessDaySalesTotals(daySales);
  activeDay.status = "CLOSED";
  activeDay.reconciliation = _getDayRecon(today);
  activeDay.reconciliationUpdatedAt = new Date().toISOString();
  activeDay.closed_at = now.toISOString();
  activeDay.salesCount = daySales.length;
  activeDay.revenue = totals.revenue;
  activeDay.profit = totals.profit;
  activeDay.itemsSold = totals.itemsSold;
  activeDay.unknownRevenueCount = totals.unknownRevenue;
  activeDay.unknownProfitCount = totals.unknownProfit;
  activeDay.closingStockCost = closingStock.value;
  activeDay.closingStockUnknownCostCount = closingStock.unknownCostCount;
  activeDay.purchasesCount = purchases.count;
  activeDay.purchaseCost = purchases.value;
  await dbPut("business_days", activeDay);
  clearDayTabLocks();
  renderDashboard();
  return true;
}

// ── Render locked opening summary ───────────────────────────────
function _renderOpeningSummary(data) {
  if (!data || !data.opening) return;
  const o = data.opening;
  const values = [
    ["day-opening-cash", o.cash || 0],
    ["day-opening-till", o.till || 0],
    ["day-opening-mpesa", o.mpesa || 0],
    ["day-opening-pochi", o.pochi || 0],
    ["day-opening-bank", o.bank || 0],
  ];
  for (const [id, value] of values) {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  }
  const total = document.getElementById("day-opening-total");
  if (total) total.textContent = fmt(o.total || 0);
}

// ── Render reconcile insights ────────────────────────────────────
function _renderReconcileInsights(data, today) {
  const el = document.getElementById("day-reconcile-insights");
  if (!el || !data || !data.closing) return;
  const cl = data.closing;
  const sy = data.system;
  const an = data.analysis || {};
  const usesLedgerNetMove =
    an.ledgerNetMove !== null &&
    an.ledgerNetMove !== undefined &&
    Number.isFinite(Number(an.ledgerNetMove));
  const ledgerNetMove = usesLedgerNetMove ? Number(an.ledgerNetMove) : 0;
  if (an.correctDay == null && an.correct != null) an.correctDay = an.correct;
  if (an.actualDay == null && an.exact != null) an.actualDay = an.exact;
  if (an.variance == null && an.correctDay != null)
    an.variance = (an.actualDay || 0) - (an.correctDay || 0);
  an.netMove = an.netMove ?? 0;
  an.opTotal = an.opTotal ?? 0;

  const absV = Math.abs(an.variance || 0);
  const isOk = absV <= 5;
  const isWn = !isOk && absV <= 300;
  const vc = isOk ? "var(--green)" : isWn ? "#d97706" : "var(--red)";
  const profitLabel = sy.unknownProfitCount
    ? _unknownSalesLabel(sy.unknownProfitCount)
    : fmt(sy.sysTotalProf);
  const marginLabel = sy.margin == null ? "N/A" : sy.margin.toFixed(1) + "%";
  const ins = [];
  const expectedBreakdown =
    "Opening " +
    fmt(an.opTotal) +
    (usesLedgerNetMove
      ? " + Ledger cash movement " +
        (ledgerNetMove >= 0 ? "+" : "") +
        fmt(ledgerNetMove)
      : " + Sales " + fmt(sy.sysTotalRev));
  const actualBreakdown =
    (usesLedgerNetMove
      ? ""
      : "Injected " + fmt(cl.injected) + " + ") +
    "Cash " +
    fmt(cl.cash) +
    " + Till " +
    fmt(cl.till) +
    " + M-Pesa " +
    fmt(cl.mpesa) +
    (usesLedgerNetMove
      ? ""
      : " + Expenses " +
        fmt(cl.expenses) +
        " + Withdrawn " +
        fmt(cl.withdrawn));
  ins.push({
    c: "rc-info",
    t:
      '<div class="rc-insight-breakdown">' +
      '<div class="rc-insight-line"><div><div class="rc-insight-label">Should Have</div><div class="rc-insight-detail">' +
      expectedBreakdown +
      '</div></div><strong class="rc-insight-total">' +
      fmt(an.correctDay) +
      "</strong></div>" +
      '<div class="rc-insight-divider"></div>' +
      '<div class="rc-insight-line"><div><div class="rc-insight-label">Actually Have</div><div class="rc-insight-detail">' +
      actualBreakdown +
      '</div></div><strong class="rc-insight-total">' +
      fmt(an.actualDay) +
      "</strong></div></div>",
  });
  if (isOk) {
    ins.push({
      c: "rc-ok",
      t: "Perfect - every shilling accounted for!",
    });
  } else if (an.variance > 0) {
    ins.push({
      c: "rc-warn",
      t:
        "Surplus of " +
        fmt(an.variance) +
        ". More cash than expected. Check for unrecorded injection, or a deposit not captured.",
    });
  } else {
    ins.push({
      c: "rc-bad",
      t:
        "Short by " +
        fmt(absV) +
        ". Less cash than expected. Check for unrecorded expense, undeclared withdrawal, or theft.",
    });
  }
  if (
    cl.expenses > 0 &&
    sy.sysTotalRev > 0 &&
    cl.expenses > sy.sysTotalRev * 0.35
  )
    ins.push({
      c: "rc-warn",
      t:
        "Expenses (" +
        fmt(cl.expenses) +
        ") are " +
        ((cl.expenses / sy.sysTotalRev) * 100).toFixed(0) +
        "% of revenue - high for today.",
    });
  if (sy.margin != null && sy.margin < 10 && sy.sysTotalRev > 0)
    ins.push({
      c: "rc-warn",
      t: "Low margin: " + sy.margin.toFixed(1) + "%. Review prices or costs.",
    });
  else if (sy.margin != null && sy.margin >= 30 && sy.sysTotalRev > 0)
    ins.push({
      c: "rc-ok",
      t: "Great margin: " + sy.margin.toFixed(1) + "%!",
    });
  if (an.netMove < 0)
    ins.push({
      c: "rc-bad",
      t:
        "Net movement is negative (" +
        fmt(an.netMove) +
        "). More money left counted accounts than entered them today.",
    });
  if (sy.salesCount === 0)
    ins.push({ c: "rc-warn", t: "No sales recorded today." });

  el.innerHTML =
    '<div class="day-section-label">Today Summary</div>' +
    '<div style="border:1.5px solid #a8d8b5;border-radius:var(--r-lg);overflow:hidden;margin-bottom:8px;">' +
    '<div style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;text-align:center;background:var(--surface);">' +
    '<div style="padding:10px 4px;border-right:1px solid var(--border);"><div style="font-size:16px;font-weight:900;font-family:var(--mono);color:var(--green);">' +
    sy.salesCount +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Sales</div></div>' +
    '<div style="padding:10px 4px;border-right:1px solid var(--border);"><div style="font-size:13px;font-weight:900;font-family:var(--mono);color:var(--green);">' +
    fmt(sy.sysTotalRev) +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Revenue</div></div>' +
    '<div style="padding:10px 4px;border-right:1px solid var(--border);"><div style="font-size:13px;font-weight:900;font-family:var(--mono);color:var(--green);">' +
    profitLabel +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Profit</div></div>' +
    '<div style="padding:10px 4px;"><div style="font-size:13px;font-weight:900;font-family:var(--mono);color:var(--accent);">' +
    marginLabel +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Margin</div></div>' +
    "</div>" +
    (cl.injected > 0
      ? '<div style="display:flex;justify-content:space-between;padding:7px 12px;border-top:1px solid var(--border);font-size:11px;background:var(--surface);"><span>Injected</span><span style="font-weight:800;color:var(--green);">+' +
        fmt(cl.injected) +
        "</span></div>"
      : "") +
    (cl.expenses > 0
      ? '<div style="display:flex;justify-content:space-between;padding:7px 12px;border-top:1px solid var(--border);font-size:11px;background:var(--surface);"><span>Expenses</span><span style="font-weight:800;color:var(--red);">-' +
        fmt(cl.expenses) +
        "</span></div>"
      : "") +
    (cl.withdrawn > 0
      ? '<div style="display:flex;justify-content:space-between;padding:7px 12px;border-top:1px solid var(--border);font-size:11px;background:var(--surface);"><span>Withdrawn</span><span style="font-weight:800;color:#d97706;">-' +
        fmt(cl.withdrawn) +
        "</span></div>"
      : "") +
    '<div style="display:flex;justify-content:space-between;padding:9px 12px;border-top:1px solid #a8d8b5;background:#f0faf4;font-size:12px;font-weight:800;">' +
    '<span style="color:var(--green);">Net Cash Movement</span>' +
    '<span style="font-family:var(--mono);color:' +
    (an.netMove >= 0 ? "var(--green)" : "var(--red)") +
    ';">' +
    (an.netMove >= 0 ? "+" : "") +
    fmt(an.netMove) +
    "</span>" +
    "</div>" +
    "</div>" +
    '<div class="day-section-label">Day Money Check</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">' +
    '<div style="background:var(--surface2);border:1.5px solid var(--border);border-radius:var(--r-lg);padding:12px 14px;">' +
    '<div style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Should Have</div>' +
    '<div style="font-size:10px;color:var(--muted);line-height:2;margin-bottom:8px;">' +
    "Opening: <b>" +
    fmt(an.opTotal) +
    "</b>" +
    (usesLedgerNetMove
      ? "<br>+ Ledger cash movement: <b>" +
        (ledgerNetMove >= 0 ? "+" : "") +
        fmt(ledgerNetMove) +
        "</b>"
      : "<br>+ Sales: <b>" + fmt(sy.sysTotalRev) + "</b>") +
    "</div>" +
    '<div style="font-size:18px;font-weight:900;font-family:var(--mono);color:var(--accent);border-top:1px solid var(--border);padding-top:8px;">' +
    fmt(an.correctDay) +
    "</div>" +
    "</div>" +
    '<div style="background:' +
    (isOk ? "var(--green-light)" : isWn ? "#fef3c7" : "var(--red-light)") +
    ";border:1.5px solid " +
    (isOk ? "#a8d8b5" : isWn ? "#f5d9a0" : "#fca5a5") +
    ';border-radius:var(--r-lg);padding:12px 14px;">' +
    '<div style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Actually Have</div>' +
    '<div style="font-size:10px;color:var(--muted);line-height:2;margin-bottom:8px;">' +
    (usesLedgerNetMove
      ? ""
      : cl.injected > 0
        ? "Injected: <b>" + fmt(cl.injected) + "</b><br>"
        : "") +
    "Cash: <b>" +
    fmt(cl.cash) +
    "</b><br>Till: <b>" +
    fmt(cl.till) +
    "</b><br>M-Pesa: <b>" +
    fmt(cl.mpesa) +
    "</b>" +
    (usesLedgerNetMove
      ? ""
      : (cl.expenses > 0
          ? "<br>Expenses: <b>" + fmt(cl.expenses) + "</b>"
          : "") +
        (cl.withdrawn > 0
          ? "<br>Withdrawn: <b>" + fmt(cl.withdrawn) + "</b>"
          : "")) +
    "</div>" +
    '<div style="font-size:18px;font-weight:900;font-family:var(--mono);color:' +
    vc +
    ";border-top:1px solid " +
    (isOk ? "#a8d8b5" : isWn ? "#f5d9a0" : "#fca5a5") +
    ';padding-top:8px;">' +
    fmt(an.actualDay) +
    "</div>" +
    "</div>" +
    "</div>" +
    '<div class="day-section-label">Insights</div>' +
    ins
      .map(
        (i) =>
          '<div class="' +
          i.c +
          ' rc-insight">' +
          i.t +
          "</div>",
      )
      .join("") +
    '<div style="text-align:center;font-size:10px;color:var(--muted);padding:6px 0;">Reconciled at ' +
    new Date(data.reconciledAt || 0).toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    }) +
    "</div>";
}

// ── Auto-close at 11:59 PM ───────────────────────────────────────
function _clearClosingInputsOnly() {
  ["cl-cash", "cl-till", "cl-mpesa", "cl-pochi", "cl-bank"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "0";
  });
}

function _clearOpeningInputsOnly(opening) {
  const values = {
    "op-cash": opening?.cash ?? 0,
    "op-till": opening?.till ?? 0,
    "op-mpesa": opening?.mpesa ?? 0,
    "op-pochi": opening?.pochi ?? 0,
    "op-bank": opening?.bank ?? 0,
    "day-opening-cash": opening?.cash ?? 0,
    "day-opening-till": opening?.till ?? 0,
    "day-opening-mpesa": opening?.mpesa ?? 0,
    "day-opening-pochi": opening?.pochi ?? 0,
    "day-opening-bank": opening?.bank ?? 0,
  };
  for (const [id, value] of Object.entries(values)) {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  }
}

let renderDayState;
renderDayState = function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  const titleEl = document.getElementById("day-banner-title");
  const subEl = document.getElementById("day-banner-sub");
  const statusEl = document.getElementById("day-business-status");
  if (titleEl) titleEl.textContent = fmtFullDate(today);
  if (subEl) subEl.textContent = today;

  const data = _getDayRecon(today);
  const isOpen = activeDay && activeDay.status === "OPEN";
  if (statusEl) {
    const status = activeDay?.status || "NOT OPEN";
    statusEl.textContent = status;
    statusEl.className =
      "day-status-pill" +
      (status === "OPEN" ? " is-open" : status === "CLOSED" ? " is-closed" : "");
  }
  const step = data ? data.step : isOpen ? "opening_form" : "open";
  const isEditingOpening = step === "opening_form" && !!(data && data.opening);

  ["open", "opening-form", "reconciled"].forEach(
    (s) => {
      const el = document.getElementById("day-step-" + s);
      if (el) el.style.display = "none";
    },
  );
  const openLocked = document.getElementById("day-opening-locked");
  if (openLocked) openLocked.style.display = "none";
  for (const id of [
    "day-opening-cash",
    "day-opening-till",
    "day-opening-mpesa",
  ]) {
    const input = document.getElementById(id);
    if (input) input.disabled = !isEditingOpening;
  }
  const unlockButton = document.getElementById("day-opening-unlock-btn");
  if (unlockButton) unlockButton.style.display = isEditingOpening ? "none" : "";
  const lockButton = document.getElementById("day-opening-lock-btn");
  if (lockButton) lockButton.style.display = isEditingOpening ? "" : "none";
  const reconcileFields = document.getElementById("day-reconcile-fields");
  if (reconcileFields) reconcileFields.style.display = "none";

  if (isEditingOpening) {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    _clearOpeningInputsOnly(data.opening);
    const summary = document.getElementById("day-financial-summary");
    if (summary) summary.open = true;
  } else if (step === "reconciled") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    const el = document.getElementById("day-step-reconciled");
    if (el) el.style.display = "";
    _renderReconcileInsights(data, today);
  } else if (step === "closing_form") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    if (reconcileFields) reconcileFields.style.display = "";
  } else if (step === "opening_locked" || (data && data.opening)) {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    if (reconcileFields) reconcileFields.style.display = "";
  } else if (step === "opening_form" || isOpen) {
    const el = document.getElementById("day-step-opening-form");
    if (el) el.style.display = "";
    _clearOpeningInputsOnly(data && data.opening);
  } else {
    const el = document.getElementById("day-step-open");
    if (el) el.style.display = "";
  }
};
window.renderDayState = renderDayState;

let lockOpeningBalances;
lockOpeningBalances = async function () {
  if (!activeDay) {
    const today = todayDateStr();
    let bday = await getBusinessDay(today);
    if (!bday) bday = await createDayRecord(today);
    activeDay = bday;
  }
  const today = activeDay.businessDate || activeDay.business_date;
  const currentRecon = _getDayRecon(today);
  const inputPrefix = currentRecon && currentRecon.opening
    ? "day-opening-"
    : "op-";
  const cashRaw = Input.money(inputPrefix + "cash");
  const tillRaw = Input.money(inputPrefix + "till");
  const mpesaRaw = Input.money(inputPrefix + "mpesa");
  const pochiRaw = Input.money(inputPrefix + "pochi");
  const bankRaw = Input.money(inputPrefix + "bank");
  if (!Validate.dayOpening(cashRaw, tillRaw, mpesaRaw, pochiRaw, bankRaw))
    return;
  const [cash, till, mpesa, pochi, bank] = Input.moneyZero(
    cashRaw,
    tillRaw,
    mpesaRaw,
    pochiRaw,
    bankRaw,
  );
  _saveDayRecon(today, {
    step: "opening_locked",
    date: today,
    lockedAt: new Date().toISOString(),
    opening: {
      cash,
      till,
      mpesa,
      pochi,
      bank,
      total: cash + till + mpesa + pochi + bank,
    },
  });
  toast("Opening balances saved", "ok");
  renderDayState();
};
window.lockOpeningBalances = lockOpeningBalances;

let unlockOpeningBalances;
unlockOpeningBalances = async function () {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast("The business date changed. Review today's opening balances.", "err");
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("Today's business day must be open to unlock opening balances.", "err");
    return;
  }
  const data = _getDayRecon(today);
  if (!data || !data.opening) {
    toast("No locked opening balances to unlock.", "err");
    return;
  }
  if (
    !confirm(
      "Unlock today's opening balances? Any closing reconciliation will be cleared, and the business day will remain open.",
    )
  )
    return;

  _saveDayRecon(today, {
    step: "opening_form",
    date: today,
    opening: data.opening,
  });
  await _clearDayReconciliationEntries(today);
  _clearClosingInputsOnly();
  toast("Opening balances unlocked. You can edit them now.", "ok");
  renderDayState();
};
window.unlockOpeningBalances = unlockOpeningBalances;

let reconcileDay;
reconcileDay = async function () {
  const today = todayDateStr();
  if ((activeDay?.businessDate || activeDay?.business_date) !== today) {
    await loadActiveDay();
    renderDayState();
    toast(
      "The business date changed. Review today's closing details and retry.",
      "err",
    );
    return;
  }
  if (!activeDay || activeDay.status !== "OPEN") {
    toast("Today's business day is not open.", "err");
    return;
  }
  const data = _getDayRecon(today);
  if (!data || !data.opening) {
    toast("Record opening balances first", "err");
    return;
  }

  const cashRaw = Input.money("cl-cash");
  const tillRaw = Input.money("cl-till");
  const mpesaRaw = Input.money("cl-mpesa");
  const pochiRaw = Input.money("cl-pochi");
  const bankRaw = Input.money("cl-bank");

  if (
    !Validate.dayClosingPhysical(
      cashRaw,
      tillRaw,
      mpesaRaw,
      pochiRaw,
      bankRaw,
    )
  )
    return;

  const [cash, till, mpesa, pochi, bank] = Input.moneyZero(
    cashRaw,
    tillRaw,
    mpesaRaw,
    pochiRaw,
    bankRaw,
  );

  const [ledgerTotals, cashFlows] = await Promise.all([
    _businessLedgerTotalsForDay(today),
    _businessLedgerCashFlowsForDay(today),
  ]);
  const injected = ledgerTotals.injection || 0;
  const expenses = ledgerTotals.expense || 0;
  const withdrawn = ledgerTotals.withdrawal || 0;
  const ledgerNetMove = cashFlows.net;

  const allSales = await dbAll("sales");
  const daySales = allSales.filter((s) => _historySaleDate(s) === today);

  const dayTotals = _businessDaySalesTotals(daySales);
  if (dayTotals.unknownRevenue > 0) {
    toast(
      `Cannot reconcile: ${_unknownSalesLabel(dayTotals.unknownRevenue)}. Add a sale price or revenue first.`,
      "err",
    );
    return;
  }
  const sysCashRev = _businessDayPaymentTotals(daySales, "cash").revenue;
  const sysMpesaRev = _businessDayPaymentTotals(daySales, "mpesa").revenue;
  const sysTillRev = _businessDayPaymentTotals(daySales, "till").revenue;
  const sysTotalRev = dayTotals.revenue;
  const sysTotalProf = dayTotals.profit;
  const salesCount = daySales.length;
  const margin =
    dayTotals.unknownProfit > 0
      ? null
      : sysTotalRev > 0
        ? (sysTotalProf / sysTotalRev) * 100
        : 0;

  // Reconciliation checks the
  // day's TOTAL money, not per-pocket - cash/till/mpesa balances shift
  // around between each other during the day (e.g. topping up M-Pesa
  // float), so a per-pocket comparison would flag normal transfers.
  const opTotal =
    (data.opening.cash || 0) +
    (data.opening.till || 0) +
    (data.opening.mpesa || 0) +
    (data.opening.pochi || 0) +
    (data.opening.bank || 0);
  const correctDay = opTotal + ledgerNetMove;
  const actualDay = cash + till + mpesa + pochi + bank;
  const variance = actualDay - correctDay;
  const netMove = ledgerNetMove;

  if (
    todayDateStr() !== today ||
    (activeDay.businessDate || activeDay.business_date) !== today
  ) {
    await loadActiveDay();
    renderDayState();
    toast(
      "The business date changed. Review today's closing details and retry.",
      "err",
    );
    return;
  }
  _saveDayRecon(today, {
    step: "reconciled",
    date: today,
    lockedAt: data.lockedAt,
    opening: data.opening,
    reconciledAt: new Date().toISOString(),
    closing: {
      injected,
      cash,
      till,
      mpesa,
      pochi,
      bank,
      expenses,
      withdrawn,
    },
    system: {
      sysCashRev,
      sysMpesaRev,
      sysTillRev,
      sysTotalRev,
      sysTotalProf,
      unknownProfitCount: dayTotals.unknownProfit,
      salesCount,
      margin,
    },
    analysis: {
      opTotal,
      correctDay,
      actualDay,
      variance,
      netMove,
      ledgerNetMove,
    },
  });

  scheduleSync();
  toast("Day reconciled. The business day remains open.", "ok");
  renderDayState();
  renderDaySessionsList();
};
window.reconcileDay = reconcileDay;

let dayStartOver;
dayStartOver = async function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  if (
    !confirm(
      "Unlock today's closing balances and clear the reconciliation?\n\nOpening balances will be kept and the business day will remain open.",
    )
  )
    return;
  const data = _getDayRecon(today);
  if (data && data.opening) {
    _saveDayRecon(today, {
      step: "closing_form",
      date: today,
      lockedAt: data.lockedAt,
      opening: data.opening,
    });
  } else {
    _clearDayRecon(today);
  }
  await _clearDayReconciliationEntries(today);
  toast("Closing balances unlocked - the business day remains open", "");
  _clearClosingInputsOnly();
  renderDayState();
};
window.dayStartOver = dayStartOver;

// Midnight auto-close removed - day status is for Finances reporting only.

// ═══════════════════════════════════════════════════════════
// INITIALISATION
// ═══════════════════════════════════════════════════════════
initDB();
updateFirebaseEnvUI();
setTimeout(initFirebase, 800);
setTimeout(() => setItemMode(true), 0);
// Update sync dot 3s after startup — Firebase should be connected by then
setTimeout(updateSyncDot, 3000);

// ── Lightweight sync scheduler ───────────────────────────────────
// Local writes are queued persistently. Firebase snapshots handle remote
// changes; this scheduler only drains pending local operations.
let _autoSyncTimer = null;
let _syncRunning = false;
function scheduleSync(delay = 1200) {
  if (!navigator.onLine || !fbReady || !fbDb) return;
  if (Number(window._syncQuotaRetryAt) > Date.now()) return;
  clearTimeout(_autoSyncTimer);
  if (_syncRetryTimer) {
    clearTimeout(_syncRetryTimer);
    _syncRetryTimer = null;
    _syncRetryAt = 0;
  }
  _autoSyncTimer = setTimeout(async () => {
    if (_syncRunning) return;
    _syncRunning = true;
    try {
      await processSyncQueue(true);
    } catch (e) {
      console.warn("[SYNC] scheduled drain failed:", e.message);
    } finally {
      _syncRunning = false;
      updateSyncDot();
    }
  }, delay);
}

// ═══════════════════════════════════════════════════════════
// WINDOW EXPORTS - all onclick= handlers
// ═══════════════════════════════════════════════════════════
window.applyAppUpdate = applyAppUpdate;
window.attemptLogin = attemptLogin;
window.cancelEdit = cancelEdit;
window.clearNotifs = clearNotifs;
window.closePastSessionSheet = closePastSessionSheet;
window.closeProfileSheet = closeProfileSheet;
window.closeSheet = closeSheet;
window.closeUserMenu = closeUserMenu;
window.confirmCloseDay = confirmCloseDay;
window.confirmLogout = confirmLogout;
window.confirmRestock = confirmRestock;
window.dashSetPeriod = dashSetPeriod;
window.deleteItem = deleteItem;
window.deleteType = deleteType;
window.disconnectFirebase = disconnectFirebase;
window.reconnectFirebase = reconnectFirebase;
window.setFirebaseEnvironment = setFirebaseEnvironment;
window.dismissAppUpdate = dismissAppUpdate;
window.dismissInstall = dismissInstall;
window.editItem = editItem;

let _businessLedgerFilter = "all";

const BUSINESS_LEDGER_ACCOUNTS = {
  cash: "Cash at hand",
  mpesa: "MPESA",
  till: "Till Balance",
  pochi: "Pochi la Biashara",
  bank: "Bank balance",
  unassigned: "Unassigned",
};

const BUSINESS_LEDGER_LABELS = {
  opening_balance: "Opening cash balance",
  account_balance_update: "Account balances updated",
  injection: "Cash Injection",
  investment: "Additional investment",
  loan_received: "Loan received",
  other_income: "Other",
  stock_purchase: "Stocking",
  expense: "Shop Expenses",
  wages: "Daily Wage",
  withdrawal: "Personal withdrawal",
  rent: "Rent",
  damages: "Damages",
  personal_usage: "Personal Usage",
  loan_repayment: "Loan principal repaid",
  customer_deposit: "Customer deposit received",
  customer_deposit_applied: "Customer deposit applied to sale",
  customer_deposit_refund: "Customer deposit refunded",
  supplier_advance: "Supplier advance paid",
  supplier_advance_settled: "Supplier advance applied to stock",
  supplier_credit_purchase: "Stock received on supplier credit",
  supplier_payment: "Supplier payable paid",
  supplier_return_refund: "Supplier return refund",
  supplier_return_credit: "Supplier return credit",
  supplier_rebate: "Supplier rebate received",
  supplier_freight: "Stock delivery / landed cost",
  owner_stock_contribution: "Owner added stock",
  stock_business_use: "Stock used by shop",
  stock_donation: "Stock donated / given away",
  owner_stock_withdrawal: "Owner took stock",
  stock_writeoff: "Damaged / lost stock",
  stock_count_adjustment: "Physical stock-count adjustment",
  stock_transfer: "Stock location transfer",
  bad_debt: "Customer debt written off",
  voucher_sale: "Gift card / voucher sold",
  voucher_redemption: "Gift card / voucher redeemed",
  customer_deposit_forfeit: "Customer deposit forfeited",
  tax_collected: "Tax collected",
  tax_remittance: "Tax remitted",
  equipment_purchase: "Equipment purchased",
  equipment_contribution: "Owner contributed equipment",
  depreciation: "Equipment depreciation",
  cash_adjustment: "Cash-count adjustment",
  account_transfer: "Transfer between cash accounts",
  sale: "Sale",
  credit_sale: "Credit sale (not collected)",
  deposit_sale: "Sale paid from customer deposit",
  voucher_redemption_sale: "Sale paid by gift card / voucher",
  customer_payment: "Customer Debt Payment",
};

const BUSINESS_LEDGER_STOCK_TYPES = new Set([
  "stock_purchase",
  "owner_stock_contribution",
  "supplier_credit_purchase",
  "supplier_advance_settled",
  "supplier_return_refund",
  "supplier_return_credit",
  "stock_business_use",
  "stock_donation",
  "owner_stock_withdrawal",
  "stock_writeoff",
  "stock_count_adjustment",
  "stock_transfer",
]);

const BUSINESS_LEDGER_STOCK_OUT_TYPES = new Set([
  "supplier_return_refund",
  "supplier_return_credit",
  "stock_business_use",
  "stock_donation",
  "owner_stock_withdrawal",
  "stock_writeoff",
]);

function businessLedgerEffects(type, amount, adjustmentDirection = "in") {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return null;
  const effects = {
    cash: 0,
    customerDeposits: 0,
    supplierAdvances: 0,
    supplierPayables: 0,
    customerReceivables: 0,
    vouchers: 0,
    loans: 0,
    taxesPayable: 0,
    equipment: 0,
    ownerEquity: 0,
    income: 0,
    expenses: 0,
    stockCostAdjustments: 0,
  };
  const apply = (field, multiplier) => {
    effects[field] = value * multiplier;
  };
  const cashIn = () => apply("cash", 1);
  const cashOut = () => apply("cash", -1);
  switch (type) {
    case "opening_balance":
    case "injection":
    case "investment":
      cashIn();
      if (type !== "opening_balance") apply("ownerEquity", 1);
      break;
    case "account_balance_update":
      break;
    case "loan_received":
      cashIn();
      apply("loans", 1);
      break;
    case "other_income":
      cashIn();
      apply("income", 1);
      break;
    case "expense":
    case "wages":
    case "rent":
    case "damages":
      cashOut();
      apply("expenses", 1);
      break;
    case "withdrawal":
    case "personal_usage":
      cashOut();
      apply("ownerEquity", -1);
      break;
    case "loan_repayment":
      cashOut();
      apply("loans", -1);
      break;
    case "customer_deposit":
      cashIn();
      apply("customerDeposits", 1);
      break;
    case "customer_payment":
      cashIn();
      apply("customerReceivables", -1);
      break;
    case "stock_purchase":
      cashOut();
      break;
    case "customer_deposit_applied":
      apply("customerDeposits", -1);
      apply("customerReceivables", -1);
      break;
    case "customer_deposit_refund":
      cashOut();
      apply("customerDeposits", -1);
      break;
    case "supplier_advance":
      cashOut();
      apply("supplierAdvances", 1);
      break;
    case "supplier_advance_settled":
      apply("supplierAdvances", -1);
      break;
    case "supplier_credit_purchase":
      apply("supplierPayables", 1);
      break;
    case "supplier_payment":
      cashOut();
      apply("supplierPayables", -1);
      break;
    case "supplier_return_refund":
      cashIn();
      break;
    case "supplier_return_credit":
      apply("supplierPayables", -1);
      break;
    case "supplier_rebate":
      cashIn();
      apply("stockCostAdjustments", -1);
      break;
    case "supplier_freight":
      cashOut();
      apply("stockCostAdjustments", 1);
      break;
    case "owner_stock_contribution":
      apply("ownerEquity", 1);
      break;
    case "stock_business_use":
    case "stock_donation":
    case "stock_writeoff":
      apply("expenses", 1);
      break;
    case "owner_stock_withdrawal":
      apply("ownerEquity", -1);
      break;
    case "stock_count_adjustment":
      if (adjustmentDirection === "out") apply("expenses", 1);
      else apply("income", 1);
      break;
    case "stock_transfer":
      break;
    case "bad_debt":
      apply("customerReceivables", -1);
      apply("expenses", 1);
      break;
    case "voucher_sale":
      cashIn();
      apply("vouchers", 1);
      break;
    case "voucher_redemption":
      apply("vouchers", -1);
      apply("customerReceivables", -1);
      break;
    case "customer_deposit_forfeit":
      apply("customerDeposits", -1);
      apply("income", 1);
      break;
    case "tax_collected":
      cashIn();
      apply("taxesPayable", 1);
      break;
    case "tax_remittance":
      cashOut();
      apply("taxesPayable", -1);
      break;
    case "equipment_purchase":
      cashOut();
      apply("equipment", 1);
      break;
    case "equipment_contribution":
      apply("equipment", 1);
      apply("ownerEquity", 1);
      break;
    case "depreciation":
      apply("equipment", -1);
      apply("expenses", 1);
      break;
    case "cash_adjustment":
      apply("cash", adjustmentDirection === "out" ? -1 : 1);
      apply(adjustmentDirection === "out" ? "expenses" : "income", 1);
      break;
    case "account_transfer":
      break;
    default:
      return null;
  }
  return effects;
}

function normalizeBusinessLedgerAccount(account) {
  const value = String(account || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (value === "mpesa" || value === "mobilemoney") return "mpesa";
  if (value === "bank") return "bank";
  if (value === "till" || value === "card") return "till";
  if (value === "pochi") return "pochi";
  if (value === "cash") return "cash";
  return "unassigned";
}

function normalizeBusinessLedgerParty(party) {
  return String(party || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

const BUSINESS_MONEY_POOL_ACCOUNTS = new Set([
  "cash",
  "mpesa",
  "till",
  "pochi",
  "bank",
]);

function businessLedgerPoolEffect(entry) {
  if (entry.accountAdjustments) {
    return [...BUSINESS_MONEY_POOL_ACCOUNTS].reduce(
      (total, account) =>
        total + Number(entry.accountAdjustments[account] || 0),
      0,
    );
  }
  if (entry.ledgerType === "account_transfer") {
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) return 0;
    const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
    const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
    return (
      (BUSINESS_MONEY_POOL_ACCOUNTS.has(toAccount) ? amount : 0) -
      (BUSINESS_MONEY_POOL_ACCOUNTS.has(fromAccount) ? amount : 0)
    );
  }
  const account = normalizeBusinessLedgerAccount(
    entry.account || entry.paymentMethod || "cash",
  );
  return BUSINESS_MONEY_POOL_ACCOUNTS.has(account)
    ? Number(entry.cashEffect || 0)
    : 0;
}

function businessLedgerAccountEffect(entry, account) {
  const targetAccount = normalizeBusinessLedgerAccount(account);
  if (entry.accountAdjustments)
    return Number(entry.accountAdjustments[targetAccount] || 0);
  if (entry.ledgerType === "account_transfer") {
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) return 0;
    const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
    const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
    return (toAccount === targetAccount ? amount : 0) -
      (fromAccount === targetAccount ? amount : 0);
  }
  return normalizeBusinessLedgerAccount(
    entry.account || entry.paymentMethod || "cash",
  ) === targetAccount
    ? Number(entry.cashEffect || 0)
    : 0;
}

function businessLedgerAccountBalance(entries, account) {
  return entries.reduce(
    (total, entry) => total + businessLedgerAccountEffect(entry, account),
    0,
  );
}

function businessLedgerBalanceAnchors(businessDays) {
  return businessDays
    .map((day) => {
      const date = String(day.businessDate || day.business_date || "").slice(
        0,
        10,
      );
      const opening = day.reconciliation?.opening;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !opening) return null;
      const amounts = ["cash", "till", "mpesa", "pochi", "bank"].map((key) => {
        if (key === "pochi" || key === "bank") {
          return opening[key] == null || opening[key] === ""
            ? 0
            : Number(opening[key]);
        }
        return opening[key] == null || opening[key] === ""
          ? NaN
          : Number(opening[key]);
      });
      if (amounts.some((amount) => !Number.isFinite(amount) || amount < 0))
        return null;
      return {
        date,
        total: amounts.reduce((sum, amount) => sum + amount, 0),
        balances: Object.fromEntries(
          ["cash", "till", "mpesa", "pochi", "bank"].map((account, index) => [
            account,
            amounts[index],
          ]),
        ),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function businessLedgerLatestBalanceAnchor(anchors, asOfDate) {
  const eligible = anchors.filter(
    (anchor) => !asOfDate || anchor.date <= asOfDate,
  );
  return eligible.length ? eligible[eligible.length - 1] : null;
}

function businessLedgerAvailableFunds(entries, anchors, asOfDate) {
  const anchor = businessLedgerLatestBalanceAnchor(anchors, asOfDate);
  if (anchor && !anchor.balances) {
    return (entries || []).reduce((balance, entry) => {
      const date = String(entry.date || "").slice(0, 10);
      if (
        !date ||
        date < anchor.date ||
        (asOfDate && date > asOfDate) ||
        (entry.ledgerType === "opening_balance" && date === anchor.date)
      )
        return balance;
      return balance + businessLedgerPoolEffect(entry);
    }, Number(anchor.total || 0));
  }
  const balances = Object.fromEntries(
    [...BUSINESS_MONEY_POOL_ACCOUNTS].map((account) => [
      account,
      Number(anchor?.balances?.[account] || 0),
    ]),
  );
  for (const entry of entries || []) {
    const date = String(entry.date || "").slice(0, 10);
    if (asOfDate && date && date > asOfDate) continue;
    if (anchor) {
      if (!date || date < anchor.date) continue;
      if (entry.ledgerType === "opening_balance" && date === anchor.date)
        continue;
    }
    for (const account of BUSINESS_MONEY_POOL_ACCOUNTS)
      balances[account] += businessLedgerAccountEffect(entry, account);
  }
  return Object.values(balances).reduce((total, amount) => total + amount, 0);
}

function businessLedgerAccountBalances(entries, anchors, asOfDate) {
  const anchor = businessLedgerLatestBalanceAnchor(anchors || [], asOfDate);
  const balances = Object.fromEntries(
    Object.keys(BUSINESS_LEDGER_ACCOUNTS).map((account) => [
      account,
      Number(anchor?.balances?.[account] || 0),
    ]),
  );
  for (const entry of entries || []) {
    const date = String(entry.date || "").slice(0, 10);
    if (asOfDate && date && date > asOfDate) continue;
    if (anchor) {
      if (!date || date < anchor.date) continue;
      if (entry.ledgerType === "opening_balance" && date === anchor.date)
        continue;
    }
    for (const account of Object.keys(balances))
      balances[account] += businessLedgerAccountEffect(entry, account);
  }
  return balances;
}

function businessLedgerNetPosition(accountBalances, totals = {}) {
  const accountValues = [...BUSINESS_MONEY_POOL_ACCOUNTS].map(
    (account) => Number(accountBalances?.[account] || 0),
  );
  const accountAssets = accountValues.reduce(
    (total, value) => total + Math.max(0, Number(value) || 0),
    0,
  );
  const accountLiabilities = accountValues.reduce(
    (total, value) => total + Math.max(0, -Number(value) || 0),
    0,
  );
  const receivables = Number(totals.customerReceivables || 0);
  return (
    accountAssets +
    Number(totals.stockValue || 0) +
    Math.max(0, receivables) +
    Math.max(0, Number(totals.supplierAdvances || 0)) +
    Number(totals.equipment || 0) +
    Number(totals.stockCostAdjustments || 0) -
    accountLiabilities -
    Math.max(0, -receivables) -
    Math.max(0, Number(totals.customerDeposits || 0)) -
    Math.max(0, Number(totals.supplierPayables || 0)) -
    Math.max(0, Number(totals.loans || 0)) -
    Math.max(0, Number(totals.taxesPayable || 0))
  );
}

function businessLedgerRecordedValue(...values) {
  const value = values.find((candidate) => candidate != null && candidate !== "");
  return value === undefined ? NaN : Number(value);
}

function businessLedgerStockValue(items, shoeSizes, stockQuantitySnapshot = null) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  let unknownCostCount = 0;
  for (const item of items) {
    const unitCost = businessLedgerRecordedValue(
      item.buyPrice,
      item.buy,
      item.defaultBuy,
    );
    if (item.isShoe) {
      for (const size of sizesByItem.get(String(item.id)) || []) {
        if (isStockRecordOnly(item, size)) continue;
        const qty = stockQuantityFromSnapshot(
          stockQuantitySnapshot,
          size.itemId,
          size.id,
          size,
        );
        const cost = businessLedgerRecordedValue(
          size.buyPrice,
          size.buy,
          unitCost,
        );
        if (!Number.isFinite(qty) || qty <= 0) continue;
        if (Number.isFinite(cost) && cost >= 0) value += qty * cost;
        else unknownCostCount += 1;
      }
      continue;
    }
    if (item.isRecord) continue;
    const qty = stockQuantityFromSnapshot(
      stockQuantitySnapshot,
      item.id,
      null,
      item,
    );
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (Number.isFinite(unitCost) && unitCost >= 0) value += qty * unitCost;
    else unknownCostCount += 1;
  }
  return { value, unknownCostCount };
}

function businessLedgerStockValuationAtDate(
  items,
  shoeSizes,
  stockMoves,
  sales,
  asOfDate,
) {
  const targetDate = String(asOfDate || todayDateStr()).slice(0, 10);
  const movesByStockKey = new Map();
  const saleById = new Map();
  for (const sale of sales || []) {
    for (const key of [sale.id, sale.fbId]) {
      if (key != null) saleById.set(String(key), sale);
    }
  }
  for (const move of stockMoves || []) {
    const key = stockQtyKey(move.itemId, move.sizeId);
    if (!movesByStockKey.has(key)) movesByStockKey.set(key, []);
    movesByStockKey.get(key).push(move);
  }
  const moveDate = (move) => {
    const sale =
      move.saleFbId == null ? null : saleById.get(String(move.saleFbId));
    return String(
      move.businessDate ||
        sale?.businessDate ||
        sale?.date ||
        move.createdAt ||
        "",
    ).slice(0, 10);
  };
  const stockQuantityAtDate = (item, size, storedQty) => {
    const key = stockQtyKey(item.id, size ? size.id : null);
    const moves = movesByStockKey.get(key) || [];
    const createdDate = String(item.createdAt || "").slice(0, 10);
    if (createdDate && createdDate > targetDate) return { quantity: 0 };

    const baselines = moves
      .filter(
        (move) =>
          move.reason === "migrate" && move.source === "backfill",
      )
      .sort((a, b) =>
        String(a.createdAt || "").localeCompare(String(b.createdAt || "")),
      );
    const baseline = baselines
      .filter((move) =>
        String(move.createdAt || "").slice(0, 10) <= targetDate,
      )
      .slice(-1)[0];
    if (baselines.length && !baseline) return { unavailable: true };

    if (baseline) {
      const baselineDate = String(baseline.createdAt || "").slice(0, 10);
      const baselineCreatedAt = String(baseline.createdAt || "");
      let quantity = Number(baseline.delta || 0);
      for (const move of moves) {
        if (move === baseline || move.reason === "migrate") continue;
        const createdAt = String(move.createdAt || "");
        if (baselineCreatedAt && createdAt && createdAt <= baselineCreatedAt)
          continue;
        let effectiveDate = moveDate(move);
        if (!effectiveDate || effectiveDate < baselineDate)
          effectiveDate = createdAt.slice(0, 10);
        if (effectiveDate && effectiveDate <= targetDate)
          quantity += Number(move.delta || 0);
      }
      return { quantity: Math.max(0, quantity) };
    }

    if (moves.length) {
      if (moves.some((move) => !moveDate(move)))
        return { unavailable: true };
      const firstMoveDate = moves
        .map(moveDate)
        .sort((a, b) => a.localeCompare(b))[0];
      if (firstMoveDate > targetDate) return { unavailable: true };
      return {
        quantity: Math.max(
          0,
          moves
            .filter((move) => moveDate(move) <= targetDate)
            .reduce((total, move) => total + Number(move.delta || 0), 0),
        ),
      };
    }

    if (targetDate >= todayDateStr()) {
      const currentQty = moves.length
        ? moves.reduce((total, move) => total + Number(move.delta || 0), 0)
        : Number(storedQty || 0);
      return {
        quantity: Number.isFinite(currentQty) ? Math.max(0, currentQty) : 0,
      };
    }
    return { unavailable: true };
  };

  const sizesByItem = new Map();
  for (const size of shoeSizes || []) {
    const key = String(size.itemId);
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  const rows = [];
  let value = 0;
  let unknownHistoryCount = 0;
  let unknownCostCount = 0;
  const addRow = (item, size, storedQty) => {
    const quantityResult = stockQuantityAtDate(item, size, storedQty);
    const unitCost = businessLedgerRecordedValue(
      size?.buyPrice,
      size?.buy,
      item.buyPrice,
      item.buy,
      item.defaultBuy,
    );
    if (quantityResult.unavailable) {
      unknownHistoryCount += 1;
      rows.push({ item, size, quantity: null, value: null, unknownHistory: true });
      return;
    }
    const quantity = quantityResult.quantity;
    if (quantity > 0 && (!Number.isFinite(unitCost) || unitCost < 0)) {
      unknownCostCount += 1;
      rows.push({
        item,
        size,
        quantity,
        value: null,
        unknownHistory: false,
        unknownCost: true,
      });
      return;
    }
    const stockValue =
      Number.isFinite(unitCost) && unitCost >= 0 ? quantity * unitCost : 0;
    value += stockValue;
    rows.push({
      item,
      size,
      quantity,
      value: stockValue,
      unknownHistory: false,
      unknownCost: false,
    });
  };

  for (const item of items || []) {
    if (item.isShoe) {
      for (const size of sizesByItem.get(String(item.id)) || []) {
        if (!isStockRecordOnly(item, size))
          addRow(item, size, size.qty);
      }
    } else if (!item.isRecord) {
      addRow(item, null, item.qty);
    }
  }
  return { value, unknownHistoryCount, unknownCostCount, rows };
}

function businessLedgerStockRetailValue(
  items,
  shoeSizes,
  stockQuantitySnapshot = null,
) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  for (const item of items) {
    const unitPrice = businessLedgerRecordedValue(
      item.sellPrice,
      item.sell,
      item.defaultSell,
    );
    if (!item.isShoe && item.isRecord) continue;
    const quantities = item.isShoe
      ? (sizesByItem.get(String(item.id)) || [])
          .filter((size) => !isStockRecordOnly(item, size))
          .map((size) => {
            const rawPrice = size.sellPrice ?? size.sell;
            return {
              qty: stockQuantityFromSnapshot(
                stockQuantitySnapshot,
                size.itemId,
                size.id,
                size,
              ),
              price: businessLedgerRecordedValue(rawPrice, unitPrice),
            };
          })
      : [
          {
            qty: stockQuantityFromSnapshot(
              stockQuantitySnapshot,
              item.id,
              null,
              item,
            ),
            price: unitPrice,
          },
        ];
    for (const stock of quantities) {
      const qty = stock.qty === "" ? NaN : Number(stock.qty);
      const price =
        stock.price == null || stock.price === "" ? NaN : Number(stock.price);
      if (Number.isFinite(qty) && qty > 0 && Number.isFinite(price) && price >= 0)
        value += qty * price;
    }
  }
  return value;
}

function buildBusinessLedgerData(
  finances,
  sales,
  customerTransactions = [],
  items = [],
  shoeSizes = [],
  businessDays = [],
  stockQuantitySnapshot = null,
) {
  const entries = [];
  const totals = {
    customerDeposits: 0,
    supplierAdvances: 0,
    supplierPayables: 0,
    customerReceivables: 0,
    vouchers: 0,
    loans: 0,
    taxesPayable: 0,
    equipment: 0,
    ownerEquity: 0,
    income: 0,
    expenses: 0,
    stockCostAdjustments: 0,
  };
  const itemById = new Map(items.map((item) => [String(item.id), item]));
  const shoeSizeByKey = new Map(
    shoeSizes.map((size) => [
      String(size.itemId) + "::" + String(size.size),
      size,
    ]),
  );
  const addEntry = (entry, effects) => {
    entry.accountingEffects = effects;
    entry.cashEffect = Number(effects.cash || 0);
    entry.poolEffect = businessLedgerPoolEffect(entry);
    entry.direction =
      entry.ledgerType === "account_transfer"
        ? "transfer"
        : entry.cashEffect > 0
          ? "in"
          : entry.cashEffect < 0
            ? "out"
            : "memo";
    entries.push(entry);
  };

  for (const sale of sales) {
    if (sale.cancelled || sale.status === "cancelled") continue;
    const saleTotals = _businessDaySalesTotals([sale]);
    if (saleTotals.unknownRevenue > 0) continue;
    const revenue = saleTotals.revenue;
    const rawQty = sale.qty == null || sale.qty === "" ? 1 : Number(sale.qty);
    const qty = Number.isFinite(rawQty) && rawQty >= 0 ? rawQty : 0;
    const item = itemById.get(String(sale.itemId));
    const shoeSize =
      item?.isShoe && (sale.itemSize || sale.size) != null
        ? shoeSizeByKey.get(
            String(item.id) + "::" + String(sale.itemSize || sale.size),
          )
        : null;
    const isRecord =
      sale.isRecord === undefined || sale.isRecord === null
        ? isStockRecordOnly(item, shoeSize)
        : Boolean(sale.isRecord);
    const rawBuyPrice = sale.buyPrice ?? item?.buyPrice ?? item?.buy;
    const buyPrice =
      rawBuyPrice == null || rawBuyPrice === "" ? NaN : Number(rawBuyPrice);
    const cogs =
      isRecord || !Number.isFinite(buyPrice) || buyPrice < 0
        ? 0
        : buyPrice * qty;
    const defaultMethod = String(sale.paymentMethod || "cash").toLowerCase();
    const savedTenders = Array.isArray(sale.paymentBreakdown)
      ? sale.paymentBreakdown
          .filter(
            (tender) =>
              tender &&
              Number.isFinite(Number(tender.amount)) &&
              Number(tender.amount) > 0,
          )
          .map((tender) => ({
            method: String(tender.method || defaultMethod).toLowerCase(),
            amount: Number(tender.amount),
            party: String(
              tender.party ||
                tender.holder ||
                (String(tender.method || defaultMethod).toLowerCase() ===
                "customer_deposit"
                  ? sale.customerDepositHolder
                  : "") ||
                "",
            ).trim(),
          }))
      : [];
    const tenders = savedTenders.length
      ? savedTenders
      : [
          {
            method: defaultMethod,
            amount: revenue,
            party: String(sale.customerDepositHolder || "").trim(),
          },
        ];
    tenders.forEach((tender, index) => {
      const isCredit = tender.method === "credit";
      const isDeposit = tender.method === "customer_deposit";
      const isVoucher = tender.method === "voucher";
      const effects = businessLedgerEffects("other_income", tender.amount);
      if (!effects) return;
      effects.cash =
        isCredit || isDeposit || isVoucher ? 0 : tender.amount;
      effects.income = index === 0 ? revenue : 0;
      effects.customerReceivables = isCredit ? tender.amount : 0;
      effects.customerDeposits = isDeposit ? -tender.amount : 0;
      effects.vouchers = isVoucher ? -tender.amount : 0;
      effects.expenses = index === 0 ? cogs : 0;
      const ledgerType = isCredit
        ? "credit_sale"
        : isDeposit
          ? "deposit_sale"
          : isVoucher
            ? "voucher_redemption_sale"
            : "sale";
      addEntry(
        {
          id:
            "sale_" +
            sale.id +
            (tenders.length > 1 ? "_tender_" + index : ""),
          source: "sale",
          sourceId: sale.id,
          ledgerType,
          label: BUSINESS_LEDGER_LABELS[ledgerType],
          description:
            (sale.itemName || sale.itemCode || "Item") +
            " x " +
            (sale.qty || 1),
          amount: tender.amount,
          costOfGoodsSold: index === 0 ? cogs : 0,
          date: sale.businessDate || (sale.date || "").split("T")[0],
          createdAt: sale.date || sale.createdAt || "",
          createdBy: sale.soldBy || "",
          account: normalizeBusinessLedgerAccount(tender.method),
          paymentMethod: tender.method,
          party:
            isDeposit
              ? tender.party || String(sale.customerDepositHolder || "").trim()
              : "",
        },
        effects,
      );
    });
  }

  for (const transaction of customerTransactions) {
    const amount = Number(transaction.amount);
    if (transaction.type !== "payment" || !Number.isFinite(amount) || amount <= 0)
      continue;
    const effects = {
      cash: amount,
      customerDeposits: 0,
      supplierAdvances: 0,
      supplierPayables: 0,
      customerReceivables: -amount,
      vouchers: 0,
      loans: 0,
      taxesPayable: 0,
      equipment: 0,
      ownerEquity: 0,
      income: 0,
      expenses: 0,
      stockCostAdjustments: 0,
    };
    addEntry(
      {
        id: "customer_payment_" + transaction.id,
        source: "customer_payment",
        sourceId: transaction.id,
        ledgerType: "customer_payment",
        label: BUSINESS_LEDGER_LABELS.customer_payment,
        description:
          (transaction.customerName || "Customer") +
          " payment" +
          (transaction.note ? ": " + transaction.note : ""),
        amount,
        date: transaction.date || (transaction.createdAt || "").split("T")[0],
        account: normalizeBusinessLedgerAccount(
          transaction.paymentMethod || "cash",
        ),
        paymentMethod: transaction.paymentMethod || "cash",
      },
      effects,
    );
  }

  const legacyTypes = {
    injection: "injection",
    investment: "investment",
    stock_purchase: "stock_purchase",
    expense: "expense",
    other: "expense",
    withdrawal: "withdrawal",
  };
  for (const entry of finances) {
    const ledgerType =
      entry.type === "ledger_entry"
        ? entry.ledgerType
        : legacyTypes[entry.type];
    if (!ledgerType) continue;
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    let effects =
      entry.accountingEffects ||
      (ledgerType === "stock_purchase"
        ? {
            cash: -amount,
            customerDeposits: 0,
            supplierAdvances: 0,
            supplierPayables: 0,
            customerReceivables: 0,
            vouchers: 0,
            loans: 0,
            taxesPayable: 0,
            equipment: 0,
            ownerEquity: 0,
            income: 0,
            expenses: 0,
            stockCostAdjustments: 0,
          }
        : businessLedgerEffects(ledgerType, amount, entry.adjustmentDirection));
    if (!effects) continue;
    const label = BUSINESS_LEDGER_LABELS[ledgerType] || "Business transaction";
    addEntry(
      {
        id: "finance_" + entry.id,
        source: entry.type === "ledger_entry" ? "ledger" : "finance",
        sourceId: entry.id,
        ledgerType,
        label,
        cashFlowType: entry.cashFlowType || "",
        description: entry.description || label,
        amount,
        date: entry.date || (entry.createdAt || "").split("T")[0],
        createdAt: entry.createdAt || "",
        createdBy: entry.createdBy || "",
        account: normalizeBusinessLedgerAccount(
          entry.account || entry.paymentMethod || "cash",
        ),
        paymentMethod: entry.paymentMethod || entry.account || "",
        reference: entry.reference || "",
        party: entry.party || "",
        reversalOf: entry.reversalOf || null,
        accountAdjustments: entry.accountAdjustments || null,
        fromAccount: entry.fromAccount || "",
        toAccount: entry.toAccount || "",
        locationFrom: entry.locationFrom || "",
        locationTo: entry.locationTo || "",
        stockQty: Number(entry.stockQty || 0),
      },
      effects,
    );
  }

  entries.sort(
    (a, b) =>
      new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime() ||
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")),
  );
  const accountBalances = Object.fromEntries(
    Object.keys(BUSINESS_LEDGER_ACCOUNTS).map((account) => [account, 0]),
  );
  const customerDepositBalancesByParty = Object.create(null);
  for (const entry of entries) {
    const effect = entry.accountingEffects;
    for (const account of Object.keys(accountBalances))
      accountBalances[account] += businessLedgerAccountEffect(entry, account);
    for (const key of Object.keys(totals))
      totals[key] += Number(effect[key] || 0);
    if (Number(effect.customerDeposits || 0) !== 0) {
      const partyKey = normalizeBusinessLedgerParty(entry.party);
      customerDepositBalancesByParty[partyKey] =
        Number(customerDepositBalancesByParty[partyKey] || 0) +
        Number(effect.customerDeposits || 0);
    }
    entry.balance = Object.values(accountBalances).reduce(
      (total, value) => total + value,
      0,
    );
  }
  let openingBalance = entries.reduce(
    (total, entry) =>
      entry.ledgerType === "opening_balance"
        ? total + businessLedgerPoolEffect(entry)
        : total,
    0,
  );
  const moneyIn = entries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, businessLedgerPoolEffect(entry))),
    0,
  );
  const moneyOut = entries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, -businessLedgerPoolEffect(entry))),
    0,
  );
  const balanceAnchors = businessLedgerBalanceAnchors(businessDays);
  const currentAsOfDate =
    typeof todayDateStr === "function" ? todayDateStr() : undefined;
  const latestAnchor = businessLedgerLatestBalanceAnchor(
    balanceAnchors,
    currentAsOfDate,
  );
  openingBalance = latestAnchor ? latestAnchor.total : openingBalance;
  const netCashMovement = moneyIn - moneyOut;
  const currentBalance = businessLedgerAvailableFunds(
    entries,
    balanceAnchors,
    currentAsOfDate,
  );
  Object.assign(
    accountBalances,
    customerDepositBalancesByParty,
    businessLedgerAccountBalances(entries, balanceAnchors, currentAsOfDate),
  );
  entries.sort(
    (a, b) =>
      new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime() ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
  const stock = businessLedgerStockValue(
    items,
    shoeSizes,
    stockQuantitySnapshot,
  );
  const netBusinessPosition = businessLedgerNetPosition(accountBalances, {
    ...totals,
    stockValue: stock.value,
  });
  return {
    entries,
    openingBalance,
    moneyIn,
    moneyOut,
    netCashMovement,
    currentBalance,
    balanceAnchors,
    availableFundsOpening: openingBalance,
    accountBalances,
    stockValue: stock.value,
    unknownStockCostCount: stock.unknownCostCount,
    netBusinessPosition,
    ...totals,
  };
}

function businessLedgerStockPurchaseSummary(finances, businessDate) {
  const purchaseTypes = new Set([
    "stock_purchase",
    "supplier_credit_purchase",
    "supplier_advance_settled",
  ]);
  const adjustmentTypes = new Set([
    "supplier_return_refund",
    "supplier_return_credit",
    "supplier_rebate",
  ]);
  const entries = buildBusinessLedgerData(finances, [], []).entries.filter(
    (entry) => (entry.date || "").slice(0, 10) === businessDate,
  );
  const reversedEntryIds = new Set(
    entries
      .filter((entry) => entry.reversalOf != null)
      .map((entry) => String(entry.reversalOf)),
  );
  const purchases = entries.filter(
    (entry) =>
      purchaseTypes.has(entry.ledgerType) &&
      !entry.reversalOf &&
      !reversedEntryIds.has(String(entry.sourceId)),
  );
  const value = entries.reduce((total, entry) => {
    const sign = entry.reversalOf ? -1 : 1;
    if (purchaseTypes.has(entry.ledgerType))
      return total + sign * entry.amount;
    if (entry.ledgerType === "supplier_freight")
      return total + sign * entry.amount;
    if (adjustmentTypes.has(entry.ledgerType))
      return total - sign * entry.amount;
    return total;
  }, 0);
  return { count: purchases.length, value };
}

const BUSINESS_LEDGER_CARD_INFO = Object.freeze({
  moneyIn: {
    title: "Money In",
    calculation:
      "Add positive movements across Cash at hand, Till Balance, Pochi la Biashara, MPESA, and Bank balance.",
    description:
      "Shows money received into any of the five tracked accounts. Transfers between tracked accounts do not count as new money.",
  },
  moneyOut: {
    title: "Money Out",
    calculation:
      "Add the absolute value of negative movements across the five tracked accounts.",
    description:
      "Shows money paid from Cash at hand, Till Balance, Pochi la Biashara, MPESA, or Bank balance. Transfers between tracked accounts do not count as spending.",
  },
  availableFunds: {
    title: "Available Funds",
    calculation:
      "Each account's latest opening balance + later account movements",
    description:
      "Shows each tracked account separately and their net total. Transfers between accounts do not change the total. Add balances overrides the recorded balances and keeps the audit history.",
  },
  trackedStock: {
    title: "Stock Cost",
    calculation:
      "Quantity as at the selected date × the latest recorded buy cost for each tracked item and footwear size.",
    description:
      "Historical quantities are reconstructed from stock movements where history exists. Quantities before a migration baseline may be unavailable; unknown quantities and costs are excluded and flagged. Record Only items are excluded.",
  },
  otherAssets: {
    title: "Other Assets",
    calculation:
      "Customer receivables + supplier advances + equipment + stock-cost adjustments.",
    description:
      "Customer credit held is shown under Liabilities, not as a receivable. Stock-cost adjustments are shown with their recorded positive or negative amount.",
  },
  liabilities: {
    title: "Liabilities",
    calculation:
      "Supplier debts + customer deposits + customer credit held + loans + taxes payable + account overdrafts.",
    description:
      "Shows recorded amounts the business owes. Gift vouchers are not used; stored legacy voucher history is not included in current liabilities.",
  },
  periodMovements: {
    title: "Other / Period Movements",
    calculation:
      "Group recorded movements in the selected period into withdrawals, stock added, assets purchased or contributed, and other movements.",
    description:
      "These are period totals, not current balances or profit. Sales are shown separately as Period Sales.",
  },
  customerCredit: {
    title: "Customer Credit (Deni Letu)",
    calculation:
      "Credit sales − customer payments received +/− credit adjustments.",
    description:
      "Deni letu is money customers owe the shop. If the card says Customer Credit Held, the shop is holding credit for customers.",
  },
  supplierPayables: {
    title: "Supplier Payables",
    calculation:
      "Supplier-credit purchases − supplier payments − supplier credits/returns.",
    description:
      "Shows recorded unpaid balances owed to suppliers.",
  },
  customerDeposits: {
    title: "Customer Deposits Owed",
    calculation: "Customer deposits received − deposits applied or refunded.",
    description:
      "Shows the remaining customer deposits the shop still owes.",
  },
  netPosition: {
    title: "Net Business Position",
    calculation:
      "Positive account balances + stock + receivables + supplier advances + equipment + stock-cost adjustments − overdrafts − customer deposits/credit held − supplier debts − loans − taxes",
    description:
      "Estimates recorded assets minus liabilities. It is not profit, and it depends on the accuracy of recorded stock costs and balances.",
  },
});

function showBusinessLedgerCardInfo(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card information");
  const dialog = document.getElementById("business-ledger-info-dialog");
  const title = document.getElementById("business-ledger-info-title");
  const calculation = document.getElementById(
    "business-ledger-info-calculation",
  );
  const description = document.getElementById(
    "business-ledger-info-description",
  );
  if (
    !dialog ||
    !title ||
    !calculation ||
    !description ||
    typeof dialog.showModal !== "function"
  ) {
    toast("Card information is unavailable", "err");
    return;
  }
  title.textContent = info.title;
  calculation.hidden = false;
  calculation.textContent = info.calculation;
  description.textContent = info.description;
  const entries = document.getElementById("business-ledger-info-entries");
  if (entries) entries.hidden = true;
  const viewEntriesButton = document.getElementById(
    "business-ledger-info-view-entries",
  );
  if (viewEntriesButton) {
    viewEntriesButton.hidden = false;
    viewEntriesButton.onclick = () => showBusinessLedgerCardEntries(cardKey);
  }
  dialog.showModal();
}

function businessLedgerFilters(today) {
  const periodFilter = document.getElementById("ledger-period-filter");
  const period = periodFilter ? periodFilter.value : "all";
  const historyRange = _historyFilterRange(
    period,
    today,
    document.getElementById("ledger-custom-from")?.value || "",
    document.getElementById("ledger-custom-to")?.value || "",
  );
  return { period, historyRange, direction: _businessLedgerFilter };
}

function businessLedgerEntryMatchesDirection(entry, direction) {
  return (
    direction === "all" ||
    entry.direction === direction ||
    (direction === "memo" && entry.direction === "transfer")
  );
}

function businessLedgerEntryMatchesPoolDirection(entry, direction) {
  if (direction === "all") return true;
  const movement = businessLedgerPoolEffect(entry);
  if (direction === "in") return movement > 0;
  if (direction === "out") return movement < 0;
  return (
    movement === 0 &&
    (entry.direction === "memo" || entry.direction === "transfer")
  );
}

function businessLedgerEntryMatchesRange(entry, range, today, includeUndated) {
  if (includeUndated && !entry.date) return true;
  return _saleMatchesHistoryRange(entry, range, today);
}

function businessLedgerDateParts(dateValue, missingLabel = "-") {
  if (!dateValue) return { weekday: "", date: missingLabel };
  const parsedDate = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(dateValue)
      ? dateValue + "T12:00:00"
      : dateValue,
  );
  if (Number.isNaN(parsedDate.getTime()))
    return { weekday: "", date: missingLabel };
  return {
    weekday: parsedDate.toLocaleDateString("en-GB", { weekday: "short" }),
    date: parsedDate.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  };
}

function businessLedgerSummaryForFilters(
  data,
  periodEntries,
  asOfEntries,
  direction,
  asOfDate,
) {
  const totals = {
    customerDeposits: 0,
    supplierAdvances: 0,
    supplierPayables: 0,
    customerReceivables: 0,
    vouchers: 0,
    loans: 0,
    taxesPayable: 0,
    equipment: 0,
    ownerEquity: 0,
    income: 0,
    expenses: 0,
    stockCostAdjustments: 0,
  };
  const latestAnchor = businessLedgerLatestBalanceAnchor(
    data.balanceAnchors || [],
    asOfDate,
  );
  const openingBalance = latestAnchor
    ? latestAnchor.total
    : asOfEntries.reduce(
        (total, entry) =>
          total +
          (entry.ledgerType === "opening_balance"
            ? businessLedgerPoolEffect(entry)
            : 0),
        0,
      );
  for (const entry of asOfEntries) {
    for (const key of Object.keys(totals))
      totals[key] += Number(entry.accountingEffects[key] || 0);
  }
  const currentBalance = businessLedgerAvailableFunds(
    asOfEntries,
    data.balanceAnchors || [],
    asOfDate,
  );
  const accountBalances = businessLedgerAccountBalances(
    asOfEntries,
    data.balanceAnchors || [],
    asOfDate,
  );
  const netBusinessPosition = businessLedgerNetPosition(accountBalances, {
    ...totals,
    stockValue: data.stockValue,
  });
  const selectedPeriodEntries = periodEntries.filter((entry) =>
    businessLedgerEntryMatchesPoolDirection(entry, direction),
  );
  const moneyIn = selectedPeriodEntries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, businessLedgerPoolEffect(entry))),
    0,
  );
  const moneyOut = selectedPeriodEntries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, -businessLedgerPoolEffect(entry))),
    0,
  );
  return {
    ...data,
    ...totals,
    openingBalance,
    moneyIn,
    moneyOut,
    netCashMovement: moneyIn - moneyOut,
    currentBalance,
    accountBalances,
    netBusinessPosition,
  };
}

function businessLedgerCardEntryRows(
  cardKey,
  data,
  items,
  shoeSizes,
  filters = null,
  stockMoves = [],
  sales = [],
) {
  const entries = data.entries || [];
  if (cardKey === "trackedStock") {
    const asOfDate =
      filters?.historyRange?.to || filters?.today || todayDateStr();
    const valuation = businessLedgerStockValuationAtDate(
      items,
      shoeSizes,
      stockMoves,
      sales,
      asOfDate,
    );
    return valuation.rows.map((stock) => {
      const item = stock.item;
      const size = stock.size;
      const cost = businessLedgerRecordedValue(
        size?.buyPrice,
        size?.buy,
        item.buyPrice,
        item.buy,
        item.defaultBuy,
      );
      return {
        date: "",
        label:
          (item.name || item.code || "Unnamed item") +
          (size ? " · size " + (size.size || "?") : ""),
        description: stock.unknownHistory
          ? "Historical quantity unavailable"
          : stock.quantity +
            " in stock × " +
            (Number.isFinite(cost) && cost >= 0
              ? fmtN(cost) + " unit cost"
              : "unit cost not recorded"),
        amount: stock.value,
        itemId: item.id,
        sizeId: size?.id ?? null,
        recordOnly: false,
        unknownHistory: stock.unknownHistory,
      };
    });
  }

  const balanceAnchor =
    cardKey === "availableFunds"
      ? businessLedgerLatestBalanceAnchor(
          data.balanceAnchors || [],
          filters?.historyRange?.to || filters?.today,
        )
      : null;
  const scopedEntries = filters
    ? entries.filter((entry) => {
        if (cardKey === "moneyIn" || cardKey === "moneyOut")
          return (
            businessLedgerEntryMatchesRange(
              entry,
              filters.historyRange,
              filters.today,
              filters.period === "all",
            ) &&
            businessLedgerEntryMatchesPoolDirection(entry, filters.direction)
          );
        return businessLedgerEntryMatchesRange(
          entry,
          { from: null, to: filters.historyRange.to },
          filters.today,
          filters.period === "all",
        );
      })
    : entries;
  const effectFields = {
    customerCredit: "customerReceivables",
    supplierPayables: "supplierPayables",
    customerDeposits: "customerDeposits",
  };
  const filteredEntries = scopedEntries.filter((entry) => {
    const movement = businessLedgerPoolEffect(entry);
    if (cardKey === "moneyIn")
      return entry.ledgerType !== "opening_balance" && movement > 0;
    if (cardKey === "moneyOut")
      return entry.ledgerType !== "opening_balance" && movement < 0;
    if (cardKey === "availableFunds") {
      const date = String(entry.date || "").slice(0, 10);
      if (balanceAnchor && (!date || date < balanceAnchor.date)) return false;
      if (
        balanceAnchor &&
        entry.ledgerType === "opening_balance" &&
        date === balanceAnchor.date
      )
        return false;
      return movement !== 0 || entry.source === "sale";
    }
    if (cardKey === "netPosition") return true;
    const effectField = effectFields[cardKey];
    if (!effectField) throw new Error("Unknown Business Ledger card entries");
    return Number(entry.accountingEffects[effectField] || 0) !== 0;
  });
  let rows = [];
  if (cardKey === "availableFunds") {
    const saleRevenueByDate = new Map();
    const saleRevenueBySource = new Map();
    const saleFallbackBySource = new Map();
    for (const entry of filteredEntries) {
      if (entry.source !== "sale") continue;
      const income = Number(entry.accountingEffects?.income || 0);
      const date = String(entry.date || "").slice(0, 10);
      if (!date) continue;
      const sourceKey = String(entry.sourceId ?? entry.id);
      const revenueKey = date + "::" + sourceKey;
      if (income > 0) saleRevenueBySource.set(revenueKey, income);
      if (!saleFallbackBySource.has(revenueKey))
        saleFallbackBySource.set(revenueKey, Number(entry.amount || 0));
    }
    for (const [revenueKey, fallback] of saleFallbackBySource) {
      const date = revenueKey.slice(0, 10);
      const revenue = saleRevenueBySource.get(revenueKey) || fallback;
      if (!revenue) continue;
      saleRevenueByDate.set(
        date,
        (saleRevenueByDate.get(date) || 0) + revenue,
      );
    }
    for (const [date, amount] of saleRevenueByDate) {
      rows.push({
        date,
        label: "Sales",
        description: "All sales revenue recorded for this day",
        amount,
      });
    }
    rows.push(
      ...filteredEntries
        .filter((entry) => entry.source !== "sale")
        .map((entry) => ({
          date: entry.date || "",
          label: entry.label || "Business transaction",
          description: [entry.cashFlowType, entry.description]
            .filter(Boolean)
            .join(" · "),
          amount: businessLedgerPoolEffect(entry),
        })),
    );
  } else {
    rows = filteredEntries.map((entry) => {
      const effectField = effectFields[cardKey];
      let amount = Number(entry.amount || 0);
      if (cardKey === "moneyIn") amount = businessLedgerPoolEffect(entry);
      if (cardKey === "moneyOut")
        amount = Math.abs(businessLedgerPoolEffect(entry));
      if (effectField)
        amount = Number(entry.accountingEffects[effectField] || 0);
      return {
        date: entry.date || "",
        label: entry.label || "Business transaction",
        description: [entry.cashFlowType, entry.description]
          .filter(Boolean)
          .join(" · "),
        amount,
      };
    });
  }
  if (balanceAnchor)
    rows.unshift({
      date: balanceAnchor.date,
      label: "Opening Cash + Till + Pochi + M-Pesa + Bank",
      description: "Opening funds recorded in Day Money Check",
      amount: balanceAnchor.total,
    });
  return rows;
}

async function showBusinessLedgerCardEntries(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card entries");
  try {
    const [
      finances,
      sales,
      customerTransactions,
      items,
      shoeSizes,
      businessDays,
      stockMoves,
    ] =
      await Promise.all([
        dbAll("finances"),
        dbAll("sales"),
        dbAll("customer_txns"),
        dbAll("items"),
        dbAll("shoe_sizes"),
        dbAll("business_days"),
        dbAll("stock_moves"),
      ]);
    const data = buildBusinessLedgerData(
      finances,
      sales,
      customerTransactions,
      items,
      shoeSizes,
      businessDays,
      buildStockQuantitySnapshot(items, shoeSizes, stockMoves),
    );
    const today = todayDateStr();
    const filters = businessLedgerFilters(today);
    filters.today = today;
    const stockAsOfDate = filters.historyRange.to || today;
    const stockValuation = businessLedgerStockValuationAtDate(
      items,
      shoeSizes,
      stockMoves,
      sales,
      stockAsOfDate,
    );
    data.stockValue = stockValuation.value;
    data.unknownStockHistoryCount = stockValuation.unknownHistoryCount;
    data.unknownStockCostCount = stockValuation.unknownCostCount;
    const rows = businessLedgerCardEntryRows(
      cardKey,
      data,
      items,
      shoeSizes,
      filters,
      stockMoves,
      sales,
    );
    const dialog = document.getElementById("business-ledger-info-dialog");
    const title = document.getElementById("business-ledger-info-title");
    const calculation = document.getElementById(
      "business-ledger-info-calculation",
    );
    const description = document.getElementById(
      "business-ledger-info-description",
    );
    const details = document.getElementById("business-ledger-info-entries");
    const viewEntriesButton = document.getElementById(
      "business-ledger-info-view-entries",
    );
    if (
      !dialog ||
      !title ||
      !calculation ||
      !description ||
      !details ||
      typeof dialog.showModal !== "function"
    ) {
      toast("Card details are unavailable", "err");
      return;
    }
    if (viewEntriesButton) viewEntriesButton.hidden = true;
    if (dialog.dataset) dialog.dataset.businessLedgerCard = cardKey;
    if (
      dialog.dataset &&
      dialog.addEventListener &&
      !dialog.dataset.businessLedgerCloseBound
    ) {
      dialog.dataset.businessLedgerCloseBound = "true";
      dialog.addEventListener("close", () => {
        if (globalThis._businessLedgerStockTogglePending) return;
        if (dialog.dataset.businessLedgerCard === "trackedStock") {
          renderBusinessLedger();
        }
      });
    }
    const stockDetailsHeader = document.getElementById(
      "ledger-stock-details-header",
    );
    const genericHeader =
      typeof dialog.querySelector === "function"
        ? dialog.querySelector(".ledger-info-header")
        : null;
    const genericFooter =
      typeof dialog.querySelector === "function"
        ? dialog.querySelector(".ledger-info-footer")
        : null;
    const isTrackedStock = cardKey === "trackedStock";
    if (stockDetailsHeader) stockDetailsHeader.hidden = !isTrackedStock;
    if (genericHeader) genericHeader.hidden = isTrackedStock;
    if (genericFooter) genericFooter.hidden = isTrackedStock;
    title.textContent = info.title + " details";
    calculation.hidden = true;
    const trackedRowCount = rows.filter((row) => !row.recordOnly).length;
    const recordOnlyRowCount = rows.length - trackedRowCount;
    const entryCount =
      trackedRowCount +
      " tracked entr" +
      (trackedRowCount === 1 ? "y" : "ies") +
      (recordOnlyRowCount
        ? ", " + recordOnlyRowCount + " Record Only"
        : "");
    const entryDescription =
      cardKey === "trackedStock"
        ? "Current tracked inventory quantities and recorded buy costs."
        : cardKey === "moneyIn" || cardKey === "moneyOut"
          ? "Transactions matching the selected period and direction."
          : "All transactions through the selected period end are included; the direction filter does not change balance details.";
    if (isTrackedStock) {
      description.hidden = true;
      const differentItems = new Set(
        rows
          .filter((row) => row.itemId != null)
          .map((row) => String(row.itemId)),
      ).size;
      const unitsInStock = rows.reduce((total, row) => {
        const match = String(row.description || "").match(/^([\d,.]+)\s+in stock/);
        return total +
          (match ? Number(match[1].replace(/,/g, "")) || 0 : 0);
      }, 0);
      const date = new Date(stockAsOfDate + "T00:00:00");
      const dateLabel = Number.isNaN(date.getTime())
        ? today
        : new Intl.DateTimeFormat("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          }).format(date);
      const setStockHeaderText = (id, value) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
      };
      setStockHeaderText("ledger-stock-details-entry-count", entryCount);
      setStockHeaderText("ledger-stock-details-item-count", fmtN(differentItems));
      setStockHeaderText("ledger-stock-details-unit-count", fmtN(unitsInStock));
      setStockHeaderText(
        "ledger-stock-details-total-cost",
        "KSh " + fmt(data.stockValue),
      );
      setStockHeaderText("ledger-stock-details-date", dateLabel);
      const stockDescription = document.getElementById(
        "ledger-stock-details-description",
      );
      if (stockDescription)
        stockDescription.textContent =
          "Quantities as at " +
          dateLabel +
          " × latest recorded buy cost. " +
          stockValuation.unknownHistoryCount +
          " quantities unavailable; " +
          stockValuation.unknownCostCount +
          " costs unavailable.";
    } else {
      description.hidden = false;
      description.textContent = entryCount + " — " + entryDescription;
    }
    details.innerHTML = rows.length
      ? '<div class="ledger-card-detail-table-wrap"><table class="ledger-card-detail-table"><thead><tr>' +
        (cardKey === "trackedStock"
          ? "<th>Entry</th><th class=\"ledger-detail-amount\">Cost</th><th>Track stock</th>"
          : '<th>Date</th><th>Entry</th><th class="ledger-detail-amount">Amount</th>') +
        "</tr></thead><tbody>" +
        rows
          .map((row) => {
            const dateParts = businessLedgerDateParts(row.date, "—");
            const availableFundsDate =
              cardKey === "availableFunds" &&
              /^\d{4}-\d{2}-\d{2}$/.test(String(row.date || "").slice(0, 10))
                ? String(row.date).slice(0, 10).split("-").reverse().join("/")
                : null;
            const amountLabel =
              row.recordOnly
                ? "Not tracked"
                : row.amount === null || !Number.isFinite(Number(row.amount))
                ? "Not recorded"
                : (row.amount > 0 ? "+" : row.amount < 0 ? "−" : "") +
                  fmtN(Math.abs(row.amount));
            return (
              "<tr>" +
              (cardKey === "trackedStock"
                ? ""
                : '<td class="ledger-card-detail-date">' +
                  (availableFundsDate
                    ? escapeHtml(availableFundsDate)
                    : dateParts.weekday
                    ? '<span class="ledger-card-detail-weekday">' +
                      escapeHtml(dateParts.weekday) +
                      "</span>"
                    : "") +
                  (availableFundsDate ? "" : escapeHtml(dateParts.date)) +
                  "</td>") +
              "<td>" +
              (cardKey === "trackedStock" && row.itemId != null
                ? '<button type="button" class="ledger-card-detail-entry-button" data-stock-item-id="' +
                  escapeHtml(String(row.itemId)) +
                  '" onclick="openBusinessLedgerStockEntry(this.dataset.stockItemId)"><strong>' +
                  escapeHtml(row.label) +
                  "</strong></button>"
                : "<strong>" + escapeHtml(row.label) + "</strong>") +
              (row.description
                ? '<span class="ledger-card-detail-description">' +
                  escapeHtml(row.description) +
                  "</span>"
                : "") +
              "</td>" +
              (cardKey === "trackedStock"
                ? '<td class="ledger-detail-amount">' +
                  escapeHtml(amountLabel) +
                  '</td><td><label class="ledger-stock-tracking-control"><span>Tracked</span><input type="checkbox" data-stock-item-id="' +
                  escapeHtml(String(row.itemId)) +
                  '" data-stock-size-id="' +
                  escapeHtml(row.sizeId == null ? "" : String(row.sizeId)) +
                  '" aria-label="Track stock for ' +
                  escapeHtml(row.label) +
                  '"' +
                  (row.recordOnly ? "" : " checked") +
                  ' onchange="setBusinessLedgerStockTracking(this)"><span class="ledger-stock-tracking-switch" aria-hidden="true"></span></label></td>'
                : '<td class="ledger-detail-amount">' +
                  escapeHtml(amountLabel) +
                  "</td>") +
              "</tr>"
            );
          })
          .join("") +
        "</tbody></table></div>"
      : '<div class="ledger-card-detail-empty">No entries are associated with this card yet.</div>';
    details.hidden = false;
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    console.error("[showBusinessLedgerCardEntries]", error);
    toast("Could not load card details: " + error.message, "err");
  }
}

function bindBusinessLedgerSummaryActions() {
  const table = document.getElementById("ledger-summary-grid");
  if (!table) return;
  for (const row of table.querySelectorAll("tr[data-ledger-card]")) {
    const button = row.querySelector(".ledger-summary-detail-button");
    if (button)
      button.onclick = () =>
        showBusinessLedgerCardEntries(row.dataset.ledgerCard);
  }
}

async function setBusinessLedgerStockTracking(toggle) {
  if (!toggle) return;
  const trackStock = Boolean(toggle.checked);
  globalThis._businessLedgerStockTogglePending = true;
  toggle.disabled = true;
  try {
    const itemId = Number(toggle.dataset.stockItemId);
    const item = Number.isFinite(itemId) ? await dbGet("items", itemId) : null;
    if (!item) throw new Error("Inventory item not found.");

    if (item.isShoe) {
      const sizeId = Number(toggle.dataset.stockSizeId);
      const size =
        Number.isFinite(sizeId) && sizeId > 0
          ? await dbGet("shoe_sizes", sizeId)
          : null;
      if (!size || String(size.itemId) !== String(item.id))
        throw new Error("The footwear size is no longer available.");
      size.isRecord = !trackStock;
      size.updatedAt = new Date().toISOString();
      await dbPut("shoe_sizes", size);
      const sizes = await getShoeSizes(item.code);
      item.qty = sizes.reduce(
        (total, record) =>
          total +
          (isStockRecordOnly(item, record) ? 0 : Number(record.qty || 0)),
        0,
      );
      item.qtyCache = Number(item.qty || 0);
      item.updatedAt = new Date().toISOString();
      await dbPut("items", item);
    } else {
      if (toggle.dataset.stockSizeId)
        throw new Error("Invalid stock tracking entry.");
      item.isRecord = !trackStock;
      item.updatedAt = new Date().toISOString();
      item.updatedBy = currentUser ? currentUser.username : "system";
      await dbPut("items", item);
    }

    const persistedItem = await dbGet("items", itemId);
    if (!persistedItem) throw new Error("Inventory item update could not be read.");
    if (item.isShoe) {
      const sizeId = Number(toggle.dataset.stockSizeId);
      const persistedSize =
        Number.isFinite(sizeId) && sizeId > 0
          ? await dbGet("shoe_sizes", sizeId)
          : null;
      if (
        !persistedSize ||
        Boolean(persistedSize.isRecord) !== !trackStock
      )
        throw new Error("Footwear tracking update could not be persisted.");
    } else if (Boolean(persistedItem.isRecord) !== !trackStock) {
      throw new Error("Inventory tracking update could not be persisted.");
    }

    scheduleSync(50);
    toggle.disabled = false;
    if (!trackStock) {
      const row =
        typeof toggle.closest === "function" ? toggle.closest("tr") : null;
      if (row) row.remove();
    }
    await renderBusinessLedger();
    await renderList();
    toast(
      trackStock ? "Stock tracking enabled" : "Item set to Record Only",
      "ok",
    );
  } catch (error) {
    toggle.checked = !trackStock;
    console.error("[setBusinessLedgerStockTracking]", error);
    toast(
        "Could not update stock tracking: " + (error.message || "Unknown error"),
        "err",
    );
  } finally {
    toggle.disabled = false;
    globalThis._businessLedgerStockTogglePending = false;
  }
}
window.setBusinessLedgerStockTracking = setBusinessLedgerStockTracking;

function openBusinessLedgerStockEntry(itemId) {
  const dialog = document.getElementById("business-ledger-info-dialog");
  if (dialog?.open && typeof dialog.close === "function") dialog.close();
  const numericId = Number(itemId);
  const targetId = Number.isFinite(numericId) ? numericId : itemId;
  if (typeof setTimeout === "function") {
    setTimeout(() => openSheet(targetId), 0);
  } else {
    openSheet(targetId);
  }
}
window.openBusinessLedgerStockEntry = openBusinessLedgerStockEntry;

async function renderFinanceLog() {
  const rows = document.getElementById("finance-log-rows");
  if (!rows) return;
  const period = document.getElementById("finance-log-period")?.value || "all";
  const direction = document.getElementById("finance-log-direction")?.value || "all";
  const account = document.getElementById("finance-log-account")?.value || "all";
  const [
    finances,
    sales,
    customerTransactions,
    items,
    shoeSizes,
    businessDays,
  ] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("items"),
      dbAll("shoe_sizes"),
      dbAll("business_days"),
    ]);
  const stockQuantitySnapshot = buildStockQuantitySnapshot(
    items,
    shoeSizes,
    stockMoves,
  );
  const data = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    items,
    shoeSizes,
    businessDays,
    stockQuantitySnapshot,
  );
  const today = todayDateStr();
  const periodStart =
    period === "today"
      ? today
      : period === "week"
        ? (() => {
            const [year, month, dayOfMonth] = today.split("-").map(Number);
            const date = new Date(Date.UTC(year, month - 1, dayOfMonth));
            const day = date.getUTCDay();
            date.setUTCDate(date.getUTCDate() - (day === 0 ? 6 : day - 1));
            return date.toISOString().slice(0, 10);
          })()
        : period === "month"
          ? today.slice(0, 7) + "-01"
          : null;
  const cashRows = (data.entries || []).flatMap((entry) => {
    if (entry.accountAdjustments)
      return Object.entries(entry.accountAdjustments)
        .filter(([, movement]) => Number(movement || 0) !== 0)
        .map(([accountName, movement]) => ({
          ...entry,
          account: accountName,
          cashEffect: Number(movement),
          isAccountBalanceUpdate: true,
        }));
    if (entry.ledgerType === "account_transfer") return [entry];
    return Number(entry.cashEffect || 0) !== 0 ? [entry] : [];
  }).filter((entry) => {
    if (!periodStart) return true;
    const date = String(entry.date || "").slice(0, 10);
    return date >= periodStart && (!today || date <= today);
  }).filter((entry) => {
    if (direction === "transfer")
      return entry.ledgerType === "account_transfer";
    if (direction === "all") return true;
    const effect = Number(entry.cashEffect || 0);
    return direction === "in" ? effect > 0 : effect < 0;
  }).filter((entry) => {
    if (account === "all") return true;
    if (entry.ledgerType === "account_transfer")
      return normalizeBusinessLedgerAccount(entry.fromAccount) === account ||
        normalizeBusinessLedgerAccount(entry.toAccount) === account;
    return normalizeBusinessLedgerAccount(entry.account || entry.paymentMethod) === account;
  });
  if (!cashRows.length) {
    rows.innerHTML = '<tr><td colspan="4">No cash movements for this filter.</td></tr>';
    return;
  }
  rows.innerHTML = cashRows.map((entry) => {
    const transfer = entry.ledgerType === "account_transfer";
    const accountLabel = transfer
      ? `${BUSINESS_LEDGER_ACCOUNTS[normalizeBusinessLedgerAccount(entry.fromAccount)] || entry.fromAccount} → ${BUSINESS_LEDGER_ACCOUNTS[normalizeBusinessLedgerAccount(entry.toAccount)] || entry.toAccount}`
      : BUSINESS_LEDGER_ACCOUNTS[normalizeBusinessLedgerAccount(entry.account || entry.paymentMethod)] || "Cash";
    const amount = transfer
      ? Number(entry.amount || 0)
      : Math.abs(Number(entry.cashEffect || 0));
    const transaction =
      entry.isAccountBalanceUpdate
        ? "Balance update · " +
          (BUSINESS_LEDGER_ACCOUNTS[
            normalizeBusinessLedgerAccount(entry.account)
          ] || entry.account)
        : entry.source === "sale"
        ? "Sale · " + (entry.description || "Item")
        : entry.reversalOf
          ? "Reversal · " + (entry.description || entry.label || "Transaction")
          : [entry.label, entry.description]
              .filter(Boolean)
              .join(" · ");
    const movementLabel = transfer
      ? "Transfer " + fmt(amount)
      : (Number(entry.cashEffect || 0) > 0 ? "+" : "−") + fmt(amount);
    return `<tr><td>${escapeHtml(entry.date || "—")}</td><td>${escapeHtml(transaction || "Cash movement")}</td><td>${escapeHtml(accountLabel)}</td><td>${escapeHtml(movementLabel)}</td></tr>`;
  }).join("");
}

async function renderBusinessLedger() {
  const [
    finances,
    sales,
    customerTransactions,
    items,
    shoeSizes,
    businessDays,
    stockMoves,
  ] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("items"),
      dbAll("shoe_sizes"),
      dbAll("business_days"),
      dbAll("stock_moves"),
    ]);
  const data = buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    items,
    shoeSizes,
    businessDays,
  );
  const today = todayDateStr();
  const filters = businessLedgerFilters(today);
  const { period, historyRange } = filters;
  const asOfDate = historyRange.to || today;
  const stockValuation = businessLedgerStockValuationAtDate(
    items,
    shoeSizes,
    stockMoves,
    sales,
    asOfDate,
  );
  data.stockValue = stockValuation.value;
  data.unknownStockHistoryCount = stockValuation.unknownHistoryCount;
  data.unknownStockCostCount = stockValuation.unknownCostCount;
  const customRange = document.getElementById("ledger-custom-range");
  if (customRange) customRange.hidden = period !== "custom";
  const periodEntries = data.entries.filter((entry) =>
    businessLedgerEntryMatchesRange(
      entry,
      historyRange,
      today,
      period === "all",
    ),
  );
  const asOfEntries = data.entries.filter((entry) =>
    businessLedgerEntryMatchesRange(
      entry,
      { from: null, to: historyRange.to },
      today,
      period === "all",
    ),
  );
  const summary = businessLedgerSummaryForFilters(
    data,
    periodEntries,
    asOfEntries,
    filters.direction,
    historyRange.to || today,
  );
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = fmtN(value);
  };
  setText("ledger-money-in", summary.moneyIn);
  setText("ledger-money-out", summary.moneyOut);
  setText("ledger-net", summary.currentBalance);
  setText("ledger-stock-value", summary.stockValue);
  setText("ledger-supplier-payables", summary.supplierPayables);
  setText("ledger-customer-deposits", summary.customerDeposits);
  setText("ledger-net-position", summary.netBusinessPosition);
  const periodSalesBySource = new Map();
  for (const entry of periodEntries || []) {
    if (entry.source !== "sale") continue;
    const sourceKey =
      entry.sourceId == null ? entry.id : "sale_" + String(entry.sourceId);
    const existing = periodSalesBySource.get(sourceKey);
    if (!existing) {
      periodSalesBySource.set(sourceKey, {
        amount: 0,
        cogs: 0,
      });
    }
    const saleTotal = periodSalesBySource.get(sourceKey);
    saleTotal.amount += Math.max(
      0,
      Number(entry.amount || entry.revenue || 0),
    );
    saleTotal.cogs += Math.max(
      0,
      Number(entry.costOfGoodsSold || 0),
    );
  }
  const periodSales = Array.from(periodSalesBySource.values()).reduce(
    (total, sale) => total + sale.amount,
    0,
  );
  const withdrawalTypes = new Set(["withdrawal", "personal_usage"]);
  const stockMovementTypes = new Set([
    "stock_purchase",
    "owner_stock_contribution",
    "supplier_credit_purchase",
    "supplier_advance_settled",
    "supplier_return_refund",
    "supplier_return_credit",
    "supplier_rebate",
    "supplier_freight",
    "stock_business_use",
    "stock_donation",
    "owner_stock_withdrawal",
    "stock_writeoff",
    "stock_count_adjustment",
  ]);
  const stockReductionTypes = new Set([
    "supplier_return_refund",
    "supplier_return_credit",
    "supplier_rebate",
    "stock_business_use",
    "stock_donation",
    "owner_stock_withdrawal",
    "stock_writeoff",
  ]);
  const assetMovementTypes = new Set([
    "equipment_purchase",
    "equipment_contribution",
    "depreciation",
  ]);
  let periodWithdrawals = 0;
  let periodStockAdded = 0;
  let periodAssetsPurchased = 0;
  let periodOther = 0;
  for (const entry of periodEntries || []) {
    const amount = Math.max(
      0,
      Number(entry.amount || entry.revenue || 0),
    );
    if (withdrawalTypes.has(entry.ledgerType))
      periodWithdrawals +=
        Math.sign(Number(entry.cashEffect || 0)) * amount;
    else if (stockMovementTypes.has(entry.ledgerType)) {
      const stockSign = Number(entry.stockDelta)
        ? Math.sign(Number(entry.stockDelta))
        : stockReductionTypes.has(entry.ledgerType)
          ? -1
          : 1;
      periodStockAdded += stockSign * amount * (entry.reversalOf ? -1 : 1);
    }
    else if (assetMovementTypes.has(entry.ledgerType))
      periodAssetsPurchased +=
        Number(entry.accountingEffects?.equipment || 0);
    else if (
      entry.source !== "sale" &&
      entry.ledgerType !== "opening_balance" &&
      entry.ledgerType !== "account_transfer"
    ) {
      periodOther += Number(entry.cashEffect || 0);
    }
  }
  const accounts = summary.accountBalances || {};
  const balanceSet = (id, value, currency = false) => {
    const el = document.getElementById(id);
    if (el)
      el.textContent = currency
        ? "KSh " + fmtN(Number(value) || 0)
        : fmtN(Number(value) || 0);
  };
  const accountFunds = [...BUSINESS_MONEY_POOL_ACCOUNTS].reduce(
    (total, account) => total + Number(accounts[account] || 0),
    0,
  );
  balanceSet("bs-cash", accounts.cash);
  balanceSet("bs-till", accounts.till);
  balanceSet("bs-pochi", accounts.pochi);
  balanceSet("bs-mpesa", accounts.mpesa);
  balanceSet("bs-bank", accounts.bank);
  balanceSet("bs-funds", accountFunds, true);
  balanceSet("bs-funds-table", accountFunds);
  const canonicalStockValue = Math.max(0, Number(summary.stockValue) || 0);
  balanceSet("bs-stock", canonicalStockValue, true);
  balanceSet("bs-stock-table", canonicalStockValue);
  const stockWarning = document.getElementById("bs-stock-valuation-warning");
  if (stockWarning) {
    const unavailable = [];
    if (stockValuation.unknownHistoryCount)
      unavailable.push(
        stockValuation.unknownHistoryCount +
          " item/size historical quantities unavailable",
      );
    if (stockValuation.unknownCostCount)
      unavailable.push(
        stockValuation.unknownCostCount + " item/size costs not recorded",
      );
    stockWarning.hidden = unavailable.length === 0;
    stockWarning.textContent = unavailable.length
      ? "Stock value is incomplete for this date: " +
        unavailable.join("; ") +
        ". The displayed total excludes those records."
      : "";
  }
  balanceSet("bs-period-sales", periodSales, true);
  balanceSet("bs-period-withdrawals", periodWithdrawals);
  balanceSet("bs-period-stock-added", periodStockAdded);
  balanceSet("bs-period-assets-purchased", periodAssetsPurchased);
  balanceSet("bs-period-other", periodOther);
  balanceSet("bs-receivables", Math.max(0, summary.customerReceivables));
  balanceSet("bs-customer-credit-held", Math.max(0, -summary.customerReceivables));
  balanceSet("bs-equipment", Math.max(0, summary.equipment));
  balanceSet("bs-supplier-advances", summary.supplierAdvances);
  balanceSet("bs-stock-cost-adjustments", summary.stockCostAdjustments);
  balanceSet("bs-payables", summary.supplierPayables);
  balanceSet("bs-customer-deposits", summary.customerDeposits);
  balanceSet("bs-loans", summary.loans);
  balanceSet("bs-taxes", summary.taxesPayable);
  const asAt = document.getElementById("bs-as-at");
  if (asAt) {
    const date = new Date(asOfDate + "T00:00:00");
    asAt.textContent = Number.isNaN(date.getTime())
      ? asOfDate
      : new Intl.DateTimeFormat("en-GB", {
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(date);
  }
  const footwearStock = stockValuation.rows.reduce(
    (total, row) => total + (row.item.isShoe ? Number(row.value) || 0 : 0),
    0,
  );
  const generalStock = stockValuation.rows.reduce(
    (total, row) => total + (!row.item.isShoe ? Number(row.value) || 0 : 0),
    0,
  );
  balanceSet("bs-general-stock", generalStock);
  balanceSet("bs-footwear-stock", footwearStock);
  const stockRowsByItem = new Map();
  for (const row of stockValuation.rows) {
    const key = String(row.item.id);
    if (!stockRowsByItem.has(key)) stockRowsByItem.set(key, []);
    stockRowsByItem.get(key).push(row);
  }
  const outOfStock = (items || []).filter((item) => {
    if (item.isRecord) return false;
    const rows = stockRowsByItem.get(String(item.id)) || [];
    return (
      rows.length > 0 &&
      rows.every((row) => !row.unknownHistory && Number(row.quantity) <= 0)
    );
  }).length;
  const outElement = document.getElementById("bs-out-of-stock");
  if (outElement) outElement.textContent = outOfStock + " items";
  const overdrafts = [...BUSINESS_MONEY_POOL_ACCOUNTS].reduce(
    (total, account) => total + Math.max(0, -Number(accounts[account]) || 0),
    0,
  );
  balanceSet("bs-overdrafts", overdrafts);
  const totalAssets =
    [...BUSINESS_MONEY_POOL_ACCOUNTS].reduce(
      (total, account) =>
        total + Math.max(0, Number(accounts[account]) || 0),
      0,
    ) +
    canonicalStockValue +
    Math.max(0, Number(summary.customerReceivables) || 0) +
    Math.max(0, Number(summary.supplierAdvances) || 0) +
    Math.max(0, Number(summary.equipment) || 0) +
    Number(summary.stockCostAdjustments || 0);
  const totalLiabilities =
    Math.max(0, Number(summary.supplierPayables) || 0) +
    Math.max(0, Number(summary.loans) || 0) +
    Math.max(0, Number(summary.taxesPayable) || 0) +
    Math.max(0, Number(summary.customerDeposits) || 0) +
    Math.max(0, -Number(summary.customerReceivables) || 0) +
    overdrafts +
    Math.max(0, -Number(summary.equipment) || 0);
  const netWorth = totalAssets - totalLiabilities;
  balanceSet("bs-total-assets", totalAssets, true);
  balanceSet("bs-net-worth", netWorth, true);
  const receivablesKpi = document.getElementById("ledger-receivables-kpi");
  if (receivablesKpi)
    receivablesKpi.className =
      "ledger-summary-row " +
      (summary.customerReceivables >= 0 ? "is-positive" : "is-negative");
  setText("ledger-receivables", Math.abs(summary.customerReceivables));
  const receivablesLabel = document.getElementById(
    "ledger-receivables-label",
  );
  if (receivablesLabel)
    receivablesLabel.textContent =
      summary.customerReceivables < 0
        ? "Customer Credit Held"
        : "Customer Credit (Deni Letu)";
  const netKpi = document.getElementById("ledger-net-kpi");
  if (netKpi)
    netKpi.className =
      "ledger-summary-row " +
      (summary.currentBalance >= 0 ? "is-positive" : "is-negative");
  const netPositionKpi = document.getElementById("ledger-net-position-kpi");
  if (netPositionKpi)
    netPositionKpi.className =
      "ledger-summary-row " +
      (summary.netBusinessPosition >= 0 ? "is-positive" : "is-negative");
  bindBusinessLedgerSummaryActions();

  ["all", "in", "out", "memo"].forEach((filter) => {
    const button = document.getElementById("ledger-filter-" + filter);
    if (button)
      button.classList.toggle("active", filter === _businessLedgerFilter);
  });
  const list = document.getElementById("business-ledger-list");
  if (!list) return;
  const entries =
    filters.direction === "all"
      ? periodEntries
      : periodEntries.filter((entry) =>
          businessLedgerEntryMatchesDirection(entry, filters.direction),
        );
  const reversedEntryIds = new Set(
    data.entries
      .filter((entry) => entry.reversalOf != null)
      .map((entry) => String(entry.reversalOf)),
  );
  if (!entries.length) {
    list.innerHTML =
      '<div style="text-align:center;padding:28px 16px;color:var(--muted);font-size:13px;">' +
      escapeHtml(
        historyRange.message || "No ledger transactions match these filters.",
      ) +
      "</div>";
    return;
  }
  list.innerHTML =
    '<div class="business-ledger-table-wrap"><table class="business-ledger-table" aria-label="Business ledger transactions"><thead><tr><th>Date</th><th>Transaction</th><th class="business-ledger-amount">Amount</th><th class="business-ledger-action">Action</th></tr></thead><tbody>' +
    entries
      .map((entry) => {
        const dateValue = entry.date || "";
        const dateParts = businessLedgerDateParts(dateValue);
        const isIn = entry.direction === "in";
        const isOut = entry.direction === "out";
        const color = isIn
          ? "var(--green)"
          : isOut
            ? "var(--red)"
            : "var(--muted)";
        const sign = isIn ? "+" : isOut ? "−" : "•";
        const method = entry.paymentMethod
          ? " · " + String(entry.paymentMethod)
          : "";
        const transfer = entry.direction === "transfer"
          ? " · " + entry.fromAccount + " → " + entry.toAccount
          : "";
        const nonCash =
          !entry.cashEffect && entry.direction !== "transfer"
          ? " · Non-cash"
          : "";
        const reference = entry.reference
          ? " · Ref " + entry.reference
          : "";
        const stockNote = entry.stockQty
          ? " · " +
            entry.stockQty +
            " pcs" +
            (entry.locationFrom && entry.locationTo
              ? " · " + entry.locationFrom + " → " + entry.locationTo
              : "")
          : "";
        const actor = entry.createdBy ? " · By " + entry.createdBy : "";
        const details =
          entry.label +
          (entry.cashFlowType && entry.description
            ? " · " + entry.description
            : "") +
          method +
          transfer +
          (entry.party ? " · " + entry.party : "") +
          reference +
          stockNote +
          actor +
          nonCash;
        const reversalButton =
          entry.source === "ledger" &&
          !entry.reversalOf &&
          !reversedEntryIds.has(String(entry.sourceId))
            ? '<button type="button" onclick="reverseBusinessLedgerEntry(' +
              Number(entry.sourceId) +
              ')" class="business-ledger-reverse">Reverse</button>'
            : "";
        return (
          "<tr>" +
          '<td class="business-ledger-date">' +
          (dateParts.weekday
            ? '<span class="business-ledger-weekday">' +
              escapeHtml(dateParts.weekday) +
              "</span>"
            : "") +
          escapeHtml(dateParts.date) +
          "</td>" +
          '<td class="business-ledger-description">' +
          '<div class="business-ledger-title">' +
          escapeHtml(entry.cashFlowType || entry.description || "") +
          "</div>" +
          '<div class="business-ledger-details" title="' +
          escapeHtml(details) +
          '">' +
          escapeHtml(details) +
          "</div>" +
          "</td>" +
          '<td class="business-ledger-amount" style="color:' +
          color +
          ';">' +
          (entry.cashEffect ? sign : "") +
          fmtN(entry.amount) +
          "</td>" +
          '<td class="business-ledger-action">' +
          reversalButton +
          "</td></tr>"
        );
      })
      .join("") +
    "</tbody></table></div>";
  updateBusinessLedgerForm();
}

async function getBusinessLedgerSnapshot() {
  const [finances, sales, customerTransactions, businessDays] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
    dbAll("business_days"),
  ]);
  return buildBusinessLedgerData(
    finances,
    sales,
    customerTransactions,
    [],
    [],
    businessDays,
  );
}

function updateBusinessLedgerOptionSigns() {
  const typeSelect = document.getElementById("ledger-type");
  if (!typeSelect) return;
  const direction =
    document.getElementById("ledger-adjustment-direction")?.value || "in";
  const sign = direction === "out" ? "−" : "+";
  const labels = {
    cash_adjustment: "Cash-count over / short",
    stock_count_adjustment: "Physical stock-count adjustment",
  };
  Array.from(typeSelect.options).forEach((option) => {
    if (labels[option.value])
      option.textContent = sign + " " + labels[option.value];
  });
}

async function updateBusinessLedgerForm() {
  updateBusinessLedgerOptionSigns();
  const typeSelect = document.getElementById("ledger-type");
  const type = typeSelect?.value || "";
  const amountInput = document.getElementById("ledger-amount");
  const previousType = typeSelect?.dataset.ledgerType || "";
  if (typeSelect && previousType !== type && amountInput)
    amountInput.value = "";
  if (typeSelect) typeSelect.dataset.ledgerType = type;
  const stockFields = document.getElementById("ledger-stock-fields");
  const adjustmentField = document.getElementById("ledger-adjustment-field");
  const transferFields = document.getElementById("ledger-transfer-fields");
  const locationFields = document.getElementById("ledger-location-fields");
  const partyFields = document.getElementById("ledger-party-fields");
  const partyLiabilityTypes = new Set([
    "customer_deposit",
    "customer_deposit_applied",
    "customer_deposit_refund",
  ]);
  const stockRequired = BUSINESS_LEDGER_STOCK_TYPES.has(type);
  const supplierReturn =
    type === "supplier_return_refund" || type === "supplier_return_credit";
  if (amountInput) {
    amountInput.readOnly = stockRequired && !supplierReturn;
    amountInput.placeholder = supplierReturn
      ? "Refund / credit amount *"
      : stockRequired
        ? "Calculated from item cost × quantity"
        : "Amount *";
  }
  if (stockFields) stockFields.hidden = !stockRequired;
  if (adjustmentField)
    adjustmentField.hidden =
      type !== "cash_adjustment" && type !== "stock_count_adjustment";
  if (transferFields) transferFields.hidden = type !== "account_transfer";
  if (locationFields) locationFields.hidden = type !== "stock_transfer";
  if (partyFields) partyFields.hidden = !partyLiabilityTypes.has(type);

  const stockSelect = document.getElementById("ledger-stock-item");
  if (stockSelect && stockRequired) {
    let items;
    let sizes;
    try {
      [items, sizes] = await Promise.all([
        dbAll("items"),
        dbAll("shoe_sizes"),
      ]);
    } catch (error) {
      console.error("[updateBusinessLedgerForm]", error);
      toast("Could not load tracked stock: " + error.message, "err");
      return;
    }
    const options = ['<option value="">Choose tracked item *</option>'];
    items
      .filter((item) =>
        item.isShoe
          ? sizes.some(
              (size) =>
                String(size.itemId) === String(item.id) &&
                !isStockRecordOnly(item, size),
            )
          : !item.isRecord,
      )
      .forEach((item) => {
        if (item.isShoe) {
          sizes
            .filter(
              (size) =>
                String(size.itemId) === String(item.id) &&
                !isStockRecordOnly(item, size),
            )
            .forEach((size) => {
              options.push(
                '<option value="' +
                  escapeHtml(String(item.id) + "::" + String(size.id)) +
                  '">' +
                  escapeHtml(
                    (item.name || item.code || "Shoe") +
                      " · size " +
                      size.size +
                      " (" +
                      String(item.code || "") +
                      ")",
                  ) +
                  "</option>",
              );
            });
        } else {
          options.push(
            '<option value="' +
              escapeHtml(String(item.id) + "::") +
              '">' +
              escapeHtml(
                (item.name || item.code || "Item") +
                  " (" +
                  String(item.code || "") +
                  ")",
              ) +
              "</option>",
          );
        }
      });
    const currentValue = stockSelect.value;
    stockSelect.innerHTML = options.join("");
    if (options.some((option) => option.includes('value="' + currentValue + '"')))
      stockSelect.value = currentValue;
  }
  await previewBusinessLedgerStockValue();
}

async function previewBusinessLedgerStockValue() {
  const type = document.getElementById("ledger-type")?.value || "";
  if (
    !BUSINESS_LEDGER_STOCK_TYPES.has(type) ||
    type === "supplier_return_refund" ||
    type === "supplier_return_credit"
  )
    return;
  const target = String(
    document.getElementById("ledger-stock-item")?.value || "",
  );
  const [itemIdText, sizeIdText] = target.split("::");
  const itemId = Number(itemIdText);
  const qty = Number(document.getElementById("ledger-stock-qty")?.value || 0);
  const amountInput = document.getElementById("ledger-amount");
  if (!amountInput) return;
  if (!itemId || !Number.isInteger(qty) || qty < 1) {
    amountInput.value = "";
    return;
  }
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      amountInput.value = "";
      return;
    }
    let cost = Number(item.buyPrice ?? item.buy ?? item.defaultBuy);
    if (sizeIdText) {
      const size = await dbGet("shoe_sizes", Number(sizeIdText));
      if (!size || String(size.itemId) !== String(item.id)) {
        amountInput.value = "";
        return;
      }
      if (isStockRecordOnly(item, size)) {
        amountInput.value = "";
        return;
      }
      cost = Number(size.buyPrice ?? size.buy ?? cost);
    } else if (item.isRecord) {
      amountInput.value = "";
      return;
    }
    amountInput.value =
      Number.isFinite(cost) && cost >= 0 ? String(cost * qty) : "";
  } catch (error) {
    console.error("[previewBusinessLedgerStockValue]", error);
    toast("Could not calculate stock value: " + error.message, "err");
    amountInput.value = "";
  }
}

async function persistBusinessLedgerEntry(entry, stockMutation = null) {
  let stockMove = null;
  if (stockMutation) {
    stockMove = await appendStockMove(stockMutation);
    if (!stockMove) throw new Error("Could not save the stock movement.");
  }
  try {
    entry.id = await dbAdd("finances", entry);
    entry.fbId = "fin_ledger_" + _syncUuid();
    await dbPut("finances", entry);
    await _queueSync("finances", entry);
  } catch (error) {
    const cleanupErrors = [];
    if (entry.id != null) {
      try {
        await dbDelete("finances", entry.id);
        if (entry.fbId) await _queueSync("finances", entry, "delete");
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError.message);
      }
    }
    if (stockMove && stockMutation) {
      try {
        await appendStockMove({
          ...stockMutation,
          delta: -Number(stockMutation.delta),
          reason: "ledger_rollback",
          refId: "rollback:" + stockMutation.refId,
        });
      } catch (rollbackError) {
        cleanupErrors.push("stock rollback: " + rollbackError.message);
      }
    }
    if (cleanupErrors.length)
      throw new Error(
        "Ledger save failed; cleanup also failed: " +
          cleanupErrors.join("; "),
      );
    throw error;
  }
  return entry;
}

async function _saveBusinessLedgerEntry() {
  const type = document.getElementById("ledger-type")?.value || "";
  const date = todayDateStr();
  const description = String(
    document.getElementById("ledger-desc")?.value || "",
  ).trim();
  const account = normalizeBusinessLedgerAccount(
    document.getElementById("ledger-account")?.value,
  );
  const adjustmentDirection =
    document.getElementById("ledger-adjustment-direction")?.value || "in";
  if (!BUSINESS_LEDGER_LABELS[type])
    return Validate.fail("Choose a transaction type", "ledger-type");
  if (type === "voucher_sale" || type === "voucher_redemption")
    return Validate.fail("Gift vouchers are not used in this business", "ledger-type");
  if (!description)
    return Validate.fail("Enter notes for this transaction", "ledger-desc");
  if (description.length > 200)
    return Validate.fail("Notes are too long", "ledger-desc");
  const partyLiabilityTypes = new Set([
    "customer_deposit",
    "customer_deposit_applied",
    "customer_deposit_refund",
  ]);
  const party = String(
    document.getElementById("ledger-party")?.value || "",
  ).trim();
  const reference = String(
    document.getElementById("ledger-reference")?.value || "",
  ).trim();
  if (partyLiabilityTypes.has(type) && !party)
    return Validate.fail(
      "Enter the customer deposit holder",
      "ledger-party",
    );
  const cashFlowType = BUSINESS_LEDGER_LABELS[type];
  const dateCheck = Validate.financeDate(date, "ledger-date");
  if (dateCheck === false) return;
  if (
    dateCheck === "future" &&
    !confirm("Date is in the future - are you sure?")
  )
    return;

  let amount = Number(document.getElementById("ledger-amount")?.value || 0);
  let stockMutation = null;
  let stockDelta = 0;
  let stockUnitCost = 0;
  let stockItemId = null;
  let stockSizeId = null;
  let stockQty = 0;
  if (BUSINESS_LEDGER_STOCK_TYPES.has(type)) {
    const target = String(
      document.getElementById("ledger-stock-item")?.value || "",
    );
    const [itemIdText, sizeIdText] = target.split("::");
    const itemId = Number(itemIdText);
    const item = itemId ? await dbGet("items", itemId) : null;
    if (!item)
      return Validate.fail("Choose a tracked item", "ledger-stock-item");
    stockSizeId = sizeIdText || null;
    stockItemId = item.id;
    stockQty = Number(
      document.getElementById("ledger-stock-qty")?.value || 0,
    );
    if (!Number.isInteger(stockQty) || stockQty < 1)
      return Validate.fail("Enter a whole quantity", "ledger-stock-qty");
    let cost = Number(item.buyPrice ?? item.buy ?? item.defaultBuy);
    let targetRecord = item;
    if (stockSizeId) {
      const size = await dbGet("shoe_sizes", Number(stockSizeId));
      if (!size || String(size.itemId) !== String(item.id))
        return Validate.fail("Choose a valid shoe size", "ledger-stock-item");
      if (isStockRecordOnly(item, size))
        return Validate.fail("Choose a tracked shoe size", "ledger-stock-item");
      targetRecord = size;
      cost = Number(size.buyPrice ?? size.buy ?? cost);
    } else if (item.isRecord) {
      return Validate.fail("Choose a tracked item", "ledger-stock-item");
    }
    if (!Number.isFinite(cost) || cost < 0)
      return Validate.fail(
        "This tracked item has no valid buy cost",
        "ledger-stock-item",
      );
    const stockValue = cost * stockQty;
    if (!Number.isFinite(stockValue) || stockValue <= 0)
      return Validate.fail("The stock value must be greater than zero", "ledger-stock-qty");
    const manualSupplierReturn =
      type === "supplier_return_refund" || type === "supplier_return_credit";
    if (manualSupplierReturn) {
      if (!Number.isFinite(amount) || amount <= 0)
        return Validate.fail(
          "Enter the actual refund or supplier credit amount",
          "ledger-amount",
        );
    } else amount = stockValue;
    const stockOut = BUSINESS_LEDGER_STOCK_OUT_TYPES.has(type);
    if (type === "stock_transfer")
      stockDelta = 0;
    else if (type === "stock_count_adjustment")
      stockDelta = (adjustmentDirection === "out" ? -1 : 1) * stockQty;
    else stockDelta = stockOut ? -stockQty : stockQty;
    if (stockDelta < 0) {
      const available = await readableStockQty(targetRecord, stockSizeId);
      if (available < Math.abs(stockDelta))
        return Validate.fail(
          "There are only " + available + " in stock",
          "ledger-stock-qty",
        );
    }
    stockMutation = {
      itemId: item.id,
      sizeId: stockSizeId,
      delta: stockDelta,
      reason: "ledger_" + type,
      refId: "ledger:" + _syncUuid(),
      actor: currentUser ? currentUser.username : "system",
      source: "business-ledger",
    };
    stockUnitCost = cost;
    if (!stockDelta) stockMutation = null;
    const amountInput = document.getElementById("ledger-amount");
    if (amountInput) amountInput.value = String(amount);
  } else if (!Number.isFinite(amount) || amount <= 0) {
    return Validate.fail("Enter an amount greater than zero", "ledger-amount");
  }

  if (type === "account_transfer") {
    const fromAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-from")?.value,
    );
    const toAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-to")?.value,
    );
    if (fromAccount === toAccount)
      return Validate.fail("Choose two different accounts", "ledger-transfer-to");
  }
  if (type === "stock_transfer") {
    const from = String(
      document.getElementById("ledger-location-from")?.value || "",
    ).trim();
    const to = String(
      document.getElementById("ledger-location-to")?.value || "",
    ).trim();
    if (!from || !to)
      return Validate.fail("Enter both stock locations", "ledger-location-from");
    if (from.toLowerCase() === to.toLowerCase())
      return Validate.fail("Choose two different locations", "ledger-location-to");
    const targetValue = String(
      document.getElementById("ledger-stock-item")?.value || "",
    );
    const [itemIdText, sizeIdText] = targetValue.split("::");
    const transferItem = itemIdText
      ? await dbGet("items", Number(itemIdText))
      : null;
    const transferTarget = sizeIdText
      ? await dbGet("shoe_sizes", Number(sizeIdText))
      : transferItem;
    const available = await readableStockQty(transferTarget, sizeIdText || null);
    if (available < stockQty)
      return Validate.fail(
        "There are only " + available + " in stock to transfer",
        "ledger-stock-qty",
      );
  }
  const effects = businessLedgerEffects(
    type,
    amount,
    adjustmentDirection,
  );
  if (!effects) return Validate.fail("This transaction is not supported", "ledger-type");
  const [
    existingFinances,
    existingSales,
    existingCustomerTransactions,
    businessDays,
  ] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("business_days"),
    ]);
  const currentBalances = buildBusinessLedgerData(
    existingFinances,
    existingSales,
    existingCustomerTransactions,
    [],
    [],
    businessDays,
  );
  const balanceConstraints = {
    customer_payment: ["customerReceivables"],
    customer_deposit_applied: ["customerDeposits", "customerReceivables"],
    customer_deposit_refund: ["customerDeposits"],
    customer_deposit_forfeit: ["customerDeposits"],
    supplier_advance_settled: ["supplierAdvances"],
    supplier_payment: ["supplierPayables"],
    supplier_return_credit: ["supplierPayables"],
    loan_repayment: ["loans"],
    tax_remittance: ["taxesPayable"],
    bad_debt: ["customerReceivables"],
  };
  for (const requiredBalance of balanceConstraints[type] || []) {
    if (
      amount > Math.max(0, Number(currentBalances[requiredBalance] || 0))
    )
      return toast(
        "This exceeds the recorded balance for " +
          BUSINESS_LEDGER_LABELS[type].toLowerCase(),
        "err",
      );
  }
  const partyLiabilityBalanceTypes = {
    customer_deposit_applied: "customerDeposits",
    customer_deposit_refund: "customerDeposits",
    customer_deposit_forfeit: "customerDeposits",
  };
  const partyLiabilityField = partyLiabilityBalanceTypes[type];
  if (partyLiabilityField) {
    const partyKey = normalizeBusinessLedgerParty(party);
    const partyBalance =
      currentBalances.customerDepositBalancesByParty?.[partyKey] || 0;
    if (amount > Math.max(0, partyBalance)) {
      return toast(
        "This exceeds the recorded deposit balance for " +
          party,
        "err",
      );
    }
  }
  const entry = {
    type: "ledger_entry",
    ledgerType: type,
    cashFlowType,
    amount,
    description,
    category: type,
    date,
    account,
    paymentMethod: account,
    adjustmentDirection,
    accountingEffects: effects,
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  if (party) entry.party = party;
  if (reference) entry.reference = reference;
  if (type === "account_transfer") {
    entry.fromAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-from")?.value,
    );
    entry.toAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-to")?.value,
    );
    if (
      amount >
      Math.max(0, Number(currentBalances.accountBalances[entry.fromAccount] || 0))
    )
      return toast("There is not enough balance in the source account", "err");
  }
  if (type === "stock_transfer") {
    entry.locationFrom = String(
      document.getElementById("ledger-location-from")?.value || "",
    ).trim();
    entry.locationTo = String(
      document.getElementById("ledger-location-to")?.value || "",
    ).trim();
  }
  if (stockQty) {
    entry.stockItemId = stockItemId;
    entry.stockSizeId = stockSizeId;
    entry.stockQty = stockQty;
    entry.stockDelta = stockDelta;
    entry.unitCost = stockUnitCost;
    entry.stockValue = entry.unitCost * stockQty;
  }
  try {
    await persistBusinessLedgerEntry(entry, stockMutation);
  } catch (error) {
    console.error("[saveBusinessLedgerEntry]", error);
    toast("Could not save ledger entry: " + error.message, "err");
    return;
  }
  [
    "ledger-type",
    "ledger-amount",
    "ledger-desc",
    "ledger-party",
    "ledger-reference",
    "ledger-stock-item",
    "ledger-stock-qty",
    "ledger-location-from",
    "ledger-location-to",
  ].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  await updateBusinessLedgerForm();
  await renderBusinessLedger();
  renderDashboard();
  await updateDayLiveStats();
  scheduleSync();
  toast("Ledger entry saved: " + fmtN(amount), "ok");
}

async function saveBusinessLedgerEntry() {
  try {
    await _saveBusinessLedgerEntry();
  } catch (error) {
    console.error("[saveBusinessLedgerEntry]", error);
    toast("Could not save ledger entry: " + error.message, "err");
  }
}

async function _reverseBusinessLedgerEntry(id) {
  const original = await dbGet("finances", Number(id));
  if (!original || original.type !== "ledger_entry" || original.reversalOf)
    return toast("This ledger entry cannot be reversed", "err");
  const finances = await dbAll("finances");
  if (finances.some((entry) => String(entry.reversalOf) === String(original.id)))
    return toast("This entry has already been reversed", "err");
  if (
    !confirm(
      "Create a reversal for this entry? The original record will remain in the audit history.",
    )
  )
    return;
  const effects =
    original.accountingEffects ||
    businessLedgerEffects(
      original.ledgerType,
      original.amount,
      original.adjustmentDirection,
    );
  if (!effects) return toast("Could not determine the original entry effects", "err");
  const reversedEffects = Object.fromEntries(
    Object.entries(effects).map(([key, value]) => [key, -Number(value || 0)]),
  );
  const reversedAccountAdjustments = original.accountAdjustments
    ? Object.fromEntries(
        Object.entries(original.accountAdjustments).map(([account, value]) => [
          account,
          -Number(value || 0),
        ]),
      )
    : null;
  const stockMutation =
    original.stockItemId && Number(original.stockDelta || 0) !== 0
    ? {
        itemId: original.stockItemId,
        sizeId: original.stockSizeId || null,
        delta: -Number(original.stockDelta || 0),
        reason: "ledger_reversal",
        refId: "ledger-reversal:" + original.id,
        actor: currentUser ? currentUser.username : "system",
        source: "business-ledger",
      }
    : null;
  if (stockMutation && stockMutation.delta < 0) {
    const item = await dbGet("items", stockMutation.itemId);
    const target = stockMutation.sizeId
      ? await dbGet("shoe_sizes", Number(stockMutation.sizeId))
      : item;
    const available = await readableStockQty(target, stockMutation.sizeId);
    if (available < Math.abs(stockMutation.delta))
      return toast("Not enough stock to reverse this entry safely", "err");
  }
  try {
    await persistBusinessLedgerEntry(
      {
      type: "ledger_entry",
      ledgerType: original.ledgerType,
      cashFlowType: original.cashFlowType || "",
      amount: Number(original.amount),
      description: "Reversal: " + original.description,
      category: original.category || original.ledgerType,
      date: todayDateStr(),
      account: original.account || "cash",
      paymentMethod: original.paymentMethod || original.account || "cash",
      party: original.party || "",
      reference: original.reference || "",
      adjustmentDirection: original.adjustmentDirection || "in",
      accountingEffects: reversedEffects,
      accountAdjustments: reversedAccountAdjustments,
      reversalOf: original.id,
      fromAccount: original.toAccount || "",
      toAccount: original.fromAccount || "",
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
      },
      stockMutation,
    );
  } catch (error) {
    console.error("[reverseBusinessLedgerEntry]", error);
    toast("Could not reverse ledger entry: " + error.message, "err");
    return;
  }
  await renderBusinessLedger();
  renderDashboard();
  await updateDayLiveStats();
  scheduleSync();
  toast("Reversal recorded", "ok");
}

async function reverseBusinessLedgerEntry(id) {
  try {
    await _reverseBusinessLedgerEntry(id);
  } catch (error) {
    console.error("[reverseBusinessLedgerEntry]", error);
    toast("Could not reverse ledger entry: " + error.message, "err");
  }
}

function filterBusinessLedger(direction) {
  _businessLedgerFilter = ["in", "out", "memo"].includes(direction)
    ? direction
    : "all";
  renderBusinessLedger();
}

function changeBusinessLedgerPeriod(period) {
  const periodFilter = document.getElementById("ledger-period-filter");
  if (periodFilter) periodFilter.value = period;
  const customRange = document.getElementById("ledger-custom-range");
  if (customRange) customRange.hidden = period !== "custom";
  renderBusinessLedger();
}

function changeBusinessLedgerCustomRange() {
  renderBusinessLedger();
}

async function openBusinessLedgerBalances() {
  try {
    const dialog = document.getElementById("business-ledger-balances-dialog");
    if (!dialog || typeof dialog.showModal !== "function")
      throw new Error("The balance form is unavailable.");
    const snapshot = await getBusinessLedgerSnapshot();
    for (const account of BUSINESS_MONEY_POOL_ACCOUNTS) {
      const input = document.getElementById("bs-balance-" + account);
      if (input)
        input.value = (
          Math.round(Number(snapshot.accountBalances[account] || 0) * 100) /
          100
        ).toFixed(2);
    }
    dialog.showModal();
  } catch (error) {
    console.error("[openBusinessLedgerBalances]", error);
    toast("Could not load account balances: " + error.message, "err");
  }
}

async function saveBusinessLedgerBalances() {
  const dialog = document.getElementById("business-ledger-balances-dialog");
  const inputs = {};
  for (const account of BUSINESS_MONEY_POOL_ACCOUNTS) {
    const input = document.getElementById("bs-balance-" + account);
    const value = input?.value ?? "";
    if (value.trim() === "")
      return Validate.fail("Enter a balance for every account", input?.id);
    const parsed = Number(value);
    if (
      !Number.isFinite(parsed) ||
      Math.abs(parsed) > Number.MAX_SAFE_INTEGER / 100 ||
      (account !== "bank" && parsed < 0)
    )
      return Validate.fail("Enter a valid account balance", input?.id);
    inputs[account] = Math.round(parsed * 100) / 100;
  }

  try {
    const snapshot = await getBusinessLedgerSnapshot();
    const accountAdjustments = {};
    for (const account of BUSINESS_MONEY_POOL_ACCOUNTS) {
      const current = Math.round(
        Number(snapshot.accountBalances[account] || 0) * 100,
      );
      const target = Math.round(inputs[account] * 100);
      const deltaCents = target - current;
      if (deltaCents) accountAdjustments[account] = deltaCents / 100;
    }
    const changes = Object.entries(accountAdjustments);
    if (!changes.length) {
      if (dialog?.open) dialog.close();
      toast("Account balances already match", "ok");
      return;
    }
    if (
      !confirm(
        "Override the recorded balances for " +
          changes.map(([account]) => BUSINESS_LEDGER_ACCOUNTS[account]).join(", ") +
          "? Previous ledger history will be kept.",
      )
    )
      return;

    const netAdjustment = Object.values(accountAdjustments).reduce(
      (total, amount) => total + amount,
      0,
    );
    const grossAdjustment = Object.values(accountAdjustments).reduce(
      (total, amount) => total + Math.abs(amount),
      0,
    );
    const effects = businessLedgerEffects("account_balance_update", 0);
    effects.cash = netAdjustment;
    const details = changes
      .map(
        ([account, amount]) =>
          BUSINESS_LEDGER_ACCOUNTS[account] +
          " " +
          (amount > 0 ? "+" : "−") +
          fmtN(Math.abs(amount)),
      )
      .join("; ");
    await persistBusinessLedgerEntry({
      type: "ledger_entry",
      ledgerType: "account_balance_update",
      cashFlowType: "Balance update",
      amount: grossAdjustment,
      description: "Balances overridden: " + details,
      category: "account_balance_update",
      date: todayDateStr(),
      account: "cash",
      paymentMethod: "cash",
      accountingEffects: effects,
      accountAdjustments,
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
    });
    if (dialog?.open) dialog.close();
    await renderBusinessLedger();
    renderDashboard();
    await updateDayLiveStats();
    scheduleSync();
    toast("Account balances updated", "ok");
  } catch (error) {
    console.error("[saveBusinessLedgerBalances]", error);
    toast("Could not update account balances: " + error.message, "err");
  }
}

function openBusinessLedgerForm() {
  const panel = document.getElementById("ledger-entry-panel");
  if (!panel) {
    toast("Ledger entry form is unavailable", "err");
    return;
  }
  if (typeof showFinanceTab === "function") showFinanceTab("entry");
  panel.hidden = false;
  const transactionType = document.getElementById("ledger-type");
  if (transactionType) {
    transactionType.focus();
    transactionType.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function openFinanceAssetEntry() {
  openBalanceSheetEntry("assets");
}

function filterBalanceSheetEntryTypes(section) {
  const select = document.getElementById("ledger-type");
  if (!select) return;
  const mappings = {
    funds: ["injection", "withdrawal", "wages", "customer_payment", "rent", "expense", "damages", "personal_usage", "other_income", "customer_deposit", "customer_deposit_refund", "equipment_purchase", "loan_received", "loan_repayment", "supplier_advance", "supplier_payment", "tax_collected", "tax_remittance", "account_transfer", "cash_adjustment"],
    stock: ["stock_purchase"],
    assets: ["customer_payment", "supplier_advance", "equipment_purchase", "equipment_contribution", "depreciation"],
    liabilities: ["customer_deposit", "customer_deposit_applied", "customer_deposit_refund", "loan_received", "loan_repayment", "supplier_payment", "tax_collected", "tax_remittance"],
    worth: ["injection", "equipment_contribution", "loan_received"],
  };
  const allowed = mappings[section] || null;
  Array.from(select.options).forEach((option) => {
    if (!option.value) {
      option.hidden = false;
      option.disabled = false;
      return;
    }
    const relevant = !allowed || allowed.includes(option.value);
    option.hidden = !relevant;
    option.disabled = !relevant;
  });
  if (allowed) {
    const available = allowed.find((value) =>
      Array.from(select.options).some((option) => option.value === value && !option.disabled),
    );
    if (available) select.value = available;
  } else if (select.value && select.options[select.selectedIndex]?.disabled) {
    select.value = "";
  }
  if (typeof updateBusinessLedgerForm === "function")
    updateBusinessLedgerForm();
}

function openBalanceSheetEntry(section) {
  _activeFinanceSection = section;
  if (typeof showFinanceTab === "function") showFinanceTab("entry");
  const panel = document.getElementById("ledger-entry-panel");
  if (panel) panel.hidden = false;
  filterBalanceSheetEntryTypes(section);
  const amount = document.getElementById("ledger-amount");
  if (amount) {
    amount.focus();
    amount.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

function resetFinanceEntryTab() {
  _activeFinanceSection = "";
  showFinanceTab("entry");
  filterBalanceSheetEntryTypes(null);
}

window.filterBusinessLedger = filterBusinessLedger;
window.openBusinessLedgerForm = openBusinessLedgerForm;
window.openBusinessLedgerBalances = openBusinessLedgerBalances;
window.saveBusinessLedgerBalances = saveBusinessLedgerBalances;
window.openFinanceAssetEntry = openFinanceAssetEntry;
window.openBalanceSheetEntry = openBalanceSheetEntry;
window.filterBalanceSheetEntryTypes = filterBalanceSheetEntryTypes;
window.resetFinanceEntryTab = resetFinanceEntryTab;
window.showBusinessLedgerCardInfo = showBusinessLedgerCardInfo;
window.changeBusinessLedgerPeriod = changeBusinessLedgerPeriod;
window.changeBusinessLedgerCustomRange = changeBusinessLedgerCustomRange;
window.updateBusinessLedgerForm = updateBusinessLedgerForm;
window.saveBusinessLedgerEntry = saveBusinessLedgerEntry;
window.reverseBusinessLedgerEntry = reverseBusinessLedgerEntry;
window.getBusinessLedgerSnapshot = getBusinessLedgerSnapshot;
window.cloneProductionDataToStaging = cloneProductionDataToStaging;
window.deployStagingDataToProduction = deployStagingDataToProduction;
window.forcePushToFirebase = forcePushToFirebase;
window.installAppUpdate = installAppUpdate;
window.checkForAppUpdate = checkForAppUpdate;
window.onCodeInput = onCodeInput;
window.openStockMonitor = openStockMonitor;
window.openSellFromSheet = openSellFromSheet;
window.pickEmoji = pickEmoji;
window.pullFromFirebase = pullFromFirebase;
window.removeAddPhoto = removeAddPhoto;
renderList = renderInventoryStockTable;
window.renderList = renderList;
window.selectExistingItemFromDropdown = selectExistingItemFromDropdown;
window.resetAllData = resetAllData;
window.clearLocalData = clearLocalData;
window.clearCloudData = clearCloudData;
window.clearBothLocalAndCloud = clearBothLocalAndCloud;
window.clearAppCacheAndReload = clearAppCacheAndReload;
window.runSyncDebug = runSyncDebug;
window.saveFirebaseConfig = saveFirebaseConfig;
window.saveItem = saveItem;
window.saveWishlistItem = saveWishlistItem;
window.showPage = showPage;
window.showInventoryTab = showInventoryTab;
window.showStockControlTab = showStockControlTab;
window.renderDuplicateReviewPage = renderDuplicateReviewPage;
window.filterDuplicateReviewGroups = filterDuplicateReviewGroups;
window.editDuplicateInventoryItem = editDuplicateInventoryItem;
window.archiveDuplicateInventoryItem = archiveDuplicateInventoryItem;
window.restoreArchivedInventoryItem = restoreArchivedInventoryItem;
window.deleteDuplicateInventoryItem = deleteDuplicateInventoryItem;
window.toggleDuplicateComparison = toggleDuplicateComparison;
window.mergeDuplicateInventoryGroup = mergeDuplicateInventoryGroup;
window.openDuplicateDecision = openDuplicateDecision;
window.closeDuplicateDecisionDialog = closeDuplicateDecisionDialog;
window.confirmDuplicateDecision = confirmDuplicateDecision;
window.updateDuplicateGroupDecisionButtons = updateDuplicateGroupDecisionButtons;
window.toggleDuplicateGroupSelection = toggleDuplicateGroupSelection;
window.toggleDuplicateEditTaskOptions = toggleDuplicateEditTaskOptions;
window.openDuplicateTaskCenter = openDuplicateTaskCenter;
window.closeDuplicateTaskCenter = closeDuplicateTaskCenter;
window.openDuplicateReviewTask = openDuplicateReviewTask;
window.completeDuplicateReviewTask = completeDuplicateReviewTask;
window.assignDuplicateReviewTask = assignDuplicateReviewTask;
window.undoDuplicateReviewDecision = undoDuplicateReviewDecision;
window.exportDuplicateReviewReport = exportDuplicateReviewReport;
window.loadDuplicateManagerSettings = loadDuplicateManagerSettings;
window.saveDuplicateManagerSettings = saveDuplicateManagerSettings;
window.restoreDuplicateManagerDefaults = restoreDuplicateManagerDefaults;
window.runDuplicateManagerScan = runDuplicateManagerScan;
window.openDuplicateManagerFromChip = openDuplicateManagerFromChip;
window.showOperationsTab = showOperationsTab;
window.showFinanceTab = showFinanceTab;
window.renderFinanceLog = renderFinanceLog;
window.showUserProfile = showUserProfile;
window.toggleNotifPanel = toggleNotifPanel;
window.toggleRestock = toggleRestock;
window.toggleUserMenu = toggleUserMenu;
window.triggerAddPhotoUpload = triggerAddPhotoUpload;
window.triggerInstall = triggerInstall;
window.triggerSheetPhotoUpload = triggerSheetPhotoUpload;
window.updateProfitPreview = updateProfitPreview;
window.closeStockMonitor = closeStockMonitor;
window.deleteWishlistItem = deleteWishlistItem;
window.restockFromMonitor = restockFromMonitor;
window.startWishlistRestock = startWishlistRestock;

function onTypeChange() {
  const typeEl = UI.el("f-type");
  const type = typeEl ? String(typeEl.value || "").trim() : "";
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  if (!shoePanel || !stdPricing) return;

  const isShoe = isAddFormFootwearContext();
  _lastAddFormType = type;

  if (isShoe !== _addFormWasFootwear) {
    _shoeState.reset();
    if (!isShoe) resetShoeUiPanels();
    _preloadShoeCode = "";
  }
  _addFormWasFootwear = isShoe;

  applyAddFormFootwearUI(isShoe);
}
window.onTypeChange = onTypeChange;

/**
 * After a new item is saved, find every sale that shares the same itemCode
 * but hasn't been linked to this item's ID yet, and update them.
 * This makes itemCode the stable cross-system key — itemId is kept in sync.
 */
async function _backfillSalesForItem(item) {
  if (!item || !item.code || !item.id) return 0;
  const allSales = await dbAll("sales");
  const toFix = allSales.filter(
    (s) => s.itemCode === item.code && s.itemId !== item.id,
  );
  if (!toFix.length) return 0;
  for (const sale of toFix) {
    sale.itemId = item.id;
    // Sale descriptions are snapshots; only fill fields missing from legacy records.
    if (!sale.itemName && item.name) sale.itemName = item.name;
    if (!sale.itemType && item.type) sale.itemType = item.type;
    sale.updatedAt = new Date().toISOString();
    await dbPut("sales", sale);
    fbSyncSale(sale);
  }
  console.log(
    `[BACKFILL] Linked ${toFix.length} sale(s) to item ${item.code} (id=${item.id})`,
  );
  return toFix.length;
}

// ── History day drill-down: hide grid, show full day detail ────────
function renderShoeSizeButtons() {
  const wrap = document.getElementById("shoe-size-picker");
  if (!wrap) return;
  const { min, max } = getShoeSizeRange();
  const container = document.getElementById("shoe-size-picker-buttons");
  if (!container) return;
  wrap.hidden = false;
  const sizes = Array.from(
    { length: max - min + 1 },
    (_, index) => min + index,
  );
  container.replaceChildren();
  container.hidden = false;
  sizes.forEach((size) => {
    const btn = document.createElement("button");
    const isLocked = _shoeState.lockedSizes.has(size);
    const isSelected = _shoeState.sizes.has(size);
    btn.type = "button";
    btn.className =
      "sz-btn" +
      (isSelected ? " sz-active" : "") +
      (isLocked ? " sz-locked" : "");
    btn.id = "sz-" + size;
    btn.textContent = String(size);
    btn.setAttribute("aria-pressed", String(isSelected));
    if (isLocked) {
      btn.disabled = true;
      btn.title = "Already in stock";
    } else {
      btn.onclick = () => toggleShoeSize(size);
    }
    container.appendChild(btn);
  });
}

function setShoeMode(mode) {
  _shoeState.perSizeMode = mode === "persize";

  const modeToggle = document.getElementById("shoe-mode-toggle");
  if (modeToggle) modeToggle.checked = _shoeState.perSizeMode;
  const sharedLabel = document.getElementById("shoe-mode-shared-label");
  const perSizeLabel = document.getElementById("shoe-mode-persize-label");
  if (sharedLabel)
    sharedLabel.classList.toggle("active", !_shoeState.perSizeMode);
  if (perSizeLabel)
    perSizeLabel.classList.toggle("active", _shoeState.perSizeMode);

  // Show/hide panels
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap)
    sharedWrap.style.display = _shoeState.perSizeMode ? "none" : "block";
  if (perSizeWrap)
    perSizeWrap.style.display = _shoeState.perSizeMode ? "block" : "none";

  // Rebuild per-size rows when switching to per-size
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}
window.setShoeMode = setShoeMode;

let _shoeCollectiveListenersOn = false;

function initShoeCollectiveSummaryListeners() {
  if (_shoeCollectiveListenersOn) return;
  _shoeCollectiveListenersOn = true;
  ["shoe-shared-qty", "shoe-shared-buy", "shoe-shared-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("input", updateShoeCollectiveSummary);
  });
  const rows = document.getElementById("shoe-rows");
  if (rows) {
    rows.addEventListener("input", (e) => {
      if (
        e.target &&
        e.target.classList &&
        e.target.classList.contains("shoe-cell")
      ) {
        updateShoeCollectiveSummary();
      }
    });
  }
}

function updateShoeCollectiveSummary() {
  renderShoeSummary();
}
window.updateShoeCollectiveSummary = updateShoeCollectiveSummary;

async function upsertShoeSize(record, opts) {
  const addQty = !!(opts && opts.addQty);
  const all = await dbAll("shoe_sizes");
  const codeMatches = all.filter(
    (s) =>
      String(s.itemCode || "").trim().toLowerCase() ===
      String(record.itemCode || "").trim().toLowerCase(),
  );
  const existing = findShoeSizeRecord(codeMatches, record.size);
  if (existing) {
    const incomingQty = record.qty || 0;
    const updated = {
      ...existing,
      ...record,
      qty: addQty ? (existing.qty || 0) + incomingQty : incomingQty,
      id: existing.id,
    };
    await dbPut("shoe_sizes", updated);
    fbSyncShoeSize(updated);
    return updated;
  } else {
    record.codeSize = record.itemCode + "_" + record.size;
    try {
      const id = await dbAdd("shoe_sizes", record);
      record.id = id;
      fbSyncShoeSize(record);
      return record;
    } catch (e) {
      if (e.name === "ConstraintError") {
        // Unique codeSize violation - find and update existing
        const byCS = all.find((s) => s.codeSize === record.codeSize);
        if (byCS) {
          const updated = { ...byCS, ...record, id: byCS.id };
          await dbPut("shoe_sizes", updated);
          fbSyncShoeSize(updated);
          return updated;
        }
      }
      throw e;
    }
  }
}

async function saveShoeItems(baseCode, baseName, type) {
  const productNotes = readProductNotes();
  if (productNotes === null) return false;
  const recordOnly = !!_addFormIsRecord;
  if (_shoeState.sizes.size === 0) {
    toast("Warning: Select at least one size", "err");
    return false;
  }
  const { min, max } = getShoeSizeRange();
  const invalidSize = _shoeState.sortedSizes.find(
    (size) => size < min || size > max,
  );
  if (invalidSize != null) {
    toast(
      "Size " + invalidSize + " is outside the supported range 18 to 45",
      "err",
    );
    return false;
  }

  const sorted = _shoeState.sortedSizes;
  let sharedQty = 0,
    sharedBuy = 0,
    sharedSell = 0;
  const sizeRows = [];
  if (!_shoeState.perSizeMode) {
    const sharedQtyInput = UI.el("shoe-shared-qty");
    const sharedQtyRaw = sharedQtyInput?.value || "";
    sharedQty = recordOnly
      ? 0
      : sharedQtyRaw === ""
        ? 0
        : Number(sharedQtyRaw);
    if (!recordOnly && (
      sharedQtyInput?.validity.badInput ||
      !Number.isInteger(sharedQty) ||
      sharedQty < 0 ||
      sharedQty > 999999
    )) {
      return Validate.fail(
        "Enter a whole-number quantity from 0 to 999,999",
        "shoe-shared-qty",
      );
    }
    const sharedBuyRaw = UI.el("shoe-shared-buy")?.value || "";
    const sharedSellRaw = UI.el("shoe-shared-sell")?.value || "";
    sharedBuy = sharedBuyRaw === "" ? NaN : Number(sharedBuyRaw);
    sharedSell = sharedSellRaw === "" ? NaN : Number(sharedSellRaw);
    if (
      !Validate.price(
        sharedBuy,
        sharedSell,
        "shoe-shared-buy",
        "shoe-shared-sell",
      )
    )
      return false;
    sorted.forEach((size) =>
      sizeRows.push({ size, qty: sharedQty, buy: sharedBuy, sell: sharedSell }),
    );
  } else {
    for (const size of sorted) {
      const qtyInput = UI.el("shr-qty-" + size);
      const qtyRaw = qtyInput?.value || "";
      const qty = recordOnly ? 0 : qtyRaw === "" ? 0 : Number(qtyRaw);
      if (!recordOnly && (
        qtyInput?.validity.badInput ||
        !Number.isInteger(qty) ||
        qty < 0 ||
        qty > 999999
      )) {
        return Validate.fail(
          "Size " + size + ": enter a whole-number quantity from 0 to 999,999",
          "shr-qty-" + size,
        );
      }

      const buyRaw = UI.el("shr-buy-" + size)?.value || "";
      const sellRaw = UI.el("shr-sell-" + size)?.value || "";
      const buy = buyRaw === "" ? NaN : Number(buyRaw);
      const sell = sellRaw === "" ? NaN : Number(sellRaw);
      if (!Validate.price(buy, sell, "shr-buy-" + size, "shr-sell-" + size))
        return false;
      sizeRows.push({ size, qty, buy, sell });
    }
  }

  const allItms = await dbAll("items");
  const dedupKey =
    "shoe:" +
    String(baseCode || "").trim().toLowerCase() +
    ":" +
    sorted.map(String).join(",");
  const existingShoeSizes = await dbAll("shoe_sizes");
  let product = allItms.find((i) => {
    if (!i.isShoe) return false;
    if (i.dedupKey) return i.dedupKey === dedupKey;
    const codeMatches =
      String(i.code || "").trim().toLowerCase() ===
      String(baseCode || "").trim().toLowerCase();
    if (!codeMatches) return false;
    const existingSizeSet = existingShoeSizes
      .filter(
        (size) =>
          String(size.itemId) === String(i.id) ||
          String(size.itemCode || "").trim().toLowerCase() ===
            String(baseCode || "").trim().toLowerCase(),
      )
      .map((size) => String(size.size))
      .filter(Boolean)
      .sort()
      .join(",");
    return existingSizeSet === sorted.map(String).sort().join(",");
  });

  if (!product) {
    const pid = await dbAdd("items", {
      code: baseCode,
      name: baseName || type + " " + baseCode,
      type,
      category: type,
      isShoe: true,
      isRecord: recordOnly,
      dedupKey,
      sizeSet: sorted.map(String).join(","),
      notes: productNotes,
      buyPrice: _shoeState.perSizeMode ? 0 : sharedBuy,
      sellPrice: _shoeState.perSizeMode ? 0 : sharedSell,
      profit: _shoeState.perSizeMode ? 0 : sharedSell - sharedBuy,
      qty: 0,
      createdAt: new Date().toISOString(),
    });
    product = await dbGet("items", pid);
  } else {
    product.notes = productNotes;
    product.dedupKey = dedupKey;
    product.sizeSet = sorted.map(String).join(",");
    if (!_shoeState.perSizeMode) {
      product.buyPrice = sharedBuy;
      product.sellPrice = sharedSell;
      product.profit = sharedSell - sharedBuy;
    }
    await dbPut("items", product);
  }

  let saved = 0;
  let stockCost = 0;
  let stockQty = 0;
  for (const { size, qty, buy, sell } of sizeRows) {
    const existingSize = findShoeSizeRecord(
      existingShoeSizes.filter(
        (record) =>
          String(record.itemId) === String(product.id) ||
          String(record.itemCode || "").trim().toLowerCase() ===
            String(baseCode || "").trim().toLowerCase(),
      ),
      size,
    );
    const sizeIsRecord = existingSize
      ? isStockRecordOnly(product, existingSize)
      : recordOnly;
    const savedSize = await upsertShoeSize(
      {
        itemCode: baseCode,
        itemId: product.id,
        size,
        qty: sizeIsRecord ? 0 : qty,
        isRecord: sizeIsRecord,
        buyPrice: buy,
        sellPrice: sell,
        profit: sell - buy,
        codeSize: baseCode + "_" + size,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { addQty: true },
    );
    if (!sizeIsRecord && qty > 0) {
      await appendStockMove({
        itemId: product.id,
        sizeId: savedSize.id,
        delta: qty,
        reason: "receive",
        refId: `shoe-stock:${savedSize.id}:${savedSize.updatedAt}`,
        actor: currentUser ? currentUser.username : "system",
      });
    }
    saved++;
    if (!sizeIsRecord) {
      stockCost += qty * buy;
      stockQty += qty;
    }
  }

  if (saved === 0) {
    toast("Warning: No sizes saved - check quantity and price values", "err");
    return false;
  }

  const allSz = await getShoeSizes(baseCode);
  product.qty = allSz.reduce(
    (total, size) =>
      total +
      (isStockRecordOnly(product, size) ? 0 : Number(size.qty || 0)),
    0,
  );
  await dbPut("items", product);
  await recordStockInvestment(product, stockCost, stockQty, "Shoe stock");
  await markWishlistStockedForItem(product);
  fbSyncItem(product);

  if (_addFormPhotoData && product?.id) {
    await setItemPhoto(product.id, _addFormPhotoData);
  }

  for (const sz of allSz) await fbSyncShoeSize(sz);
  return saved;
}
window.saveShoeItems = saveShoeItems;

function toggleShoeSize(s) {
  if (_shoeState.lockedSizes.has(s)) return; // already in stock - restock-mode disables these
  if (_shoeState.sizes.has(s)) _shoeState.sizes.delete(s);
  else _shoeState.sizes.add(s);

  renderShoeSizeButtons();
  showShoePricingPanel();

  // If switching to persize and rows already rendered, rebuild them
  if (_shoeState.perSizeMode) renderShoeRows();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.toggleShoeSize = toggleShoeSize;

// ── Shoe size action handlers ─────────────────────────────────────
async function openShoeSizeRestock(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  if (isStockRecordOnly(item, sizeRec)) {
    toast("Record Only sizes cannot be restocked. Turn on stock tracking first.", "err");
    return;
  }
  closeShoeSizeActions();
  closeSheet();
  showPage("add");
  const stock = await readableStockQty(sizeRec, sizeRec.id);
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("edit-id").value = "shoe_restock_" + itemId + "_" + size;
    UI.el("f-size").value = size;
    UI.el("f-qty").value = "";
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    setAddTypeLocked(true);
    showRestockView({
      code: item.code,
      name: item.name,
      type: item.type,
      size,
      stock,
      stockUnit: " pcs",
      buy: sizeRec.buyPrice || item.buyPrice || 0,
      sell: sizeRec.sellPrice || item.sellPrice || 0,
    });
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeRestock = openShoeSizeRestock;

async function openShoeSizeEdit(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("f-size").value = size;
    UI.el("f-qty").value = sizeRec.qty ?? "";
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    UI.el("edit-id").value = "shoe_edit_" + itemId + "_" + size;
    onTypeChange();
    ["f-code", "f-name", "f-size"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save size " + size);
    const _ml3 = UI.el("form-mode-label");
    if (_ml3) {
      _ml3.hidden = false;
      _ml3.textContent = "Edit size " + size + " - " + item.code;
    }
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeEdit = openShoeSizeEdit;

async function closeShoeSizeActions() {
  const sheet = document.getElementById("shoe-size-action-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeShoeSizeActions = closeShoeSizeActions;

// ── Restored missing shoe functions ─────────────────────────────

function getShoeSizeRange() {
  return SHOE_SIZE_RANGE_DEFAULTS;
}
function renderShoeRows() {
  const rows = document.getElementById("shoe-rows");
  if (!rows) return;
  if (!_shoeState.perSizeMode) {
    rows.innerHTML = "";
    return;
  }
  const sorted = _shoeState.sortedSizes;
  rows.innerHTML = sorted
    .map(
      (s) =>
        '<div class="shoe-row">' +
        '<span class="shoe-sz-lbl">' +
        s +
        "</span>" +
        '<input type="number" class="shoe-cell" id="shr-qty-' +
        s +
        '" min="0" inputmode="numeric" placeholder="Qty"' +
        (_addFormIsRecord ? ' style="display:none"' : "") +
        ">" +
        '<input type="number" step="any" class="shoe-cell" id="shr-buy-' +
        s +
        '" min="0" inputmode="decimal" placeholder="BP">' +
        '<input type="number" step="any" class="shoe-cell" id="shr-sell-' +
        s +
        '" min="0" inputmode="decimal" placeholder="SP">' +
        "</div>",
    )
    .join("");
  updateShoeCollectiveSummary();
}
function renderShoeSummary() {
  const sorted = _shoeState.sortedSizes;
  const saveBtn = UI.el("save-btn");
  const panel = UI.el("shoe-size-panel");
  if (saveBtn && panel && panel.style.display !== "none" && sorted.length) {
    setSaveBtnLabel(
      "Save " + sorted.length + " size" + (sorted.length > 1 ? "s" : ""),
    );
  }
}

// ═══════════════════════════════════════════════════════════
// PHOTO IMPORT MODULE — Import inventory from a handwritten stock photo
// ═══════════════════════════════════════════════════════════

var _piExtractedRows = [];
var _piImageDataUrl = "";

function openPhotoImport() {
  _piExtractedRows = [];
  _piImageDataUrl = "";
  var sheet = document.getElementById("photo-import-sheet");
  if (!sheet) return;
  _piShowStep("capture");
  var prevWrap = document.getElementById("pi-preview-wrap");
  if (prevWrap) prevWrap.style.display = "none";
  var img = document.getElementById("pi-image-preview");
  if (img) img.src = "";
  sheet.classList.add("active");
}

function closePhotoImport() {
  var sheet = document.getElementById("photo-import-sheet");
  if (sheet) sheet.classList.remove("active");
}

function _piShowStep(step) {
  var steps = ["capture", "loading", "preview", "importing"];
  for (var i = 0; i < steps.length; i++) {
    var el = document.getElementById("pi-step-" + steps[i]);
    if (el) el.style.display = steps[i] === step ? "" : "none";
  }
}

function onPhotoImportFileSelected(input) {
  if (!input || !input.files || !input.files[0]) return;
  var file = input.files[0];
  var reader = new FileReader();
  reader.onload = function (e) {
    _piImageDataUrl = e.target.result;
    // Show thumbnail briefly on capture step
    var img = document.getElementById("pi-image-preview");
    if (img) {
      img.src = _piImageDataUrl;
      img.style.display = "block";
    }
    // Auto-extract — no extra button tap needed
    extractFromPhoto();
  };
  reader.readAsDataURL(file);
}

async function extractFromPhoto() {
  if (!_piImageDataUrl) {
    toast("Please select an image first", "err");
    return;
  }
  var key = getGeminiKey();
  if (!key) {
    toast("Add your Gemini API key in Settings first", "err");
    return;
  }

  _piShowStep("loading");
  // Show photo thumbnail in loading screen for context
  var thumb = document.getElementById("pi-loading-thumb");
  if (thumb && _piImageDataUrl) {
    thumb.src = _piImageDataUrl;
    thumb.style.display = "block";
  }

  try {
    var base64Match = _piImageDataUrl.match(/^data:([^;]+);base64,(.+)$/);
    if (!base64Match) throw new Error("Invalid image format");
    var mimeType = base64Match[1];
    var base64Data = base64Match[2];

    var prompt =
      "Look at this handwritten stock list image. Extract all inventory items you can see. " +
      "Return ONLY a valid JSON array (no markdown, no code fences, no explanation) where each element has these fields: " +
      '"name" (string, product name), "code" (string, short product code or abbreviation, uppercase, max 12 chars), ' +
      '"category" (string, product category if visible, else empty string), ' +
      '"qty" (number, quantity, default 0 if not visible), ' +
      '"buyPrice" (number, buying/cost price, default 0 if not visible), ' +
      '"sellPrice" (number, selling price, default 0 if not visible). ' +
      "Return an empty array [] if no items are found. Output only the JSON array.";

    var url =
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-latest:generateContent?key=" +
      key;

    var body = {
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 2048 },
    };

    var response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      var errText = await response.text();
      throw new Error(
        "Gemini API error " + response.status + ": " + errText.slice(0, 200),
      );
    }

    var data = await response.json();
    var rawText = "";
    try {
      rawText = data.candidates[0].content.parts[0].text || "";
    } catch (_e) {
      throw new Error("Unexpected Gemini response format");
    }

    // Strip markdown code fences if present
    rawText = rawText.trim();
    rawText = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/, "")
      .trim();

    var parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) throw new Error("AI did not return an array");

    _piExtractedRows = parsed.map(function (r) {
      return {
        name: String(r.name || "").trim(),
        code: String(r.code || "")
          .trim()
          .toUpperCase(),
        category: String(r.category || "").trim(),
        qty: parseFloat(r.qty) || 0,
        buyPrice: parseFloat(r.buyPrice) || 0,
        sellPrice: parseFloat(r.sellPrice) || 0,
      };
    });

    if (_piExtractedRows.length === 0) {
      toast("No items found in image. Try a clearer photo.", "err");
      _piShowStep("capture");
      return;
    }

    _piRenderPreviewTable();
    _piShowStep("preview");
  } catch (err) {
    console.error("[PhotoImport] extractFromPhoto error:", err);
    toast("AI extraction failed: " + (err.message || "Unknown error"), "err");
    _piShowStep("capture");
  }
}

function _piRenderPreviewTable() {
  var tbody = document.getElementById("pi-preview-tbody");
  if (!tbody) return;

  var badge = document.getElementById("pi-count-badge");
  if (badge)
    badge.textContent =
      _piExtractedRows.length +
      " item" +
      (_piExtractedRows.length !== 1 ? "s" : "");

  // Build category options from global types array
  var catOptions = '<option value="">— None —</option>';
  var sortedTypes = (types || []).slice().sort(function (a, b) {
    return (a.name || "").localeCompare(b.name || "");
  });
  for (var ti = 0; ti < sortedTypes.length; ti++) {
    var t = sortedTypes[ti];
    catOptions +=
      '<option value="' +
      escapeHtml(t.name) +
      '">' +
      escapeHtml((t.emoji || "") + " " + t.name) +
      "</option>";
  }

  var html = "";
  for (var i = 0; i < _piExtractedRows.length; i++) {
    var row = _piExtractedRows[i];
    var catSel = catOptions.replace(
      'value="' + escapeHtml(row.category) + '"',
      'value="' + escapeHtml(row.category) + '" selected',
    );
    html +=
      '<tr id="pi-row-' +
      i +
      '">' +
      '<td><input class="pi-cell" type="text" value="' +
      escapeHtml(row.name) +
      '"' +
      ' onchange="_piUpdateRow(' +
      i +
      ',\'name\',this.value)" placeholder="Item name"></td>' +
      '<td><input class="pi-cell pi-mono" type="text" value="' +
      escapeHtml(row.code) +
      '"' +
      ' onchange="_piUpdateRow(' +
      i +
      ',\'code\',this.value)" placeholder="CODE" style="text-transform:uppercase;"></td>' +
      '<td><select class="pi-select" onchange="_piUpdateRow(' +
      i +
      ",'category',this.value)\">" +
      catSel +
      "</select></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.qty +
      '" min="0"' +
      ' onchange="_piUpdateRow(' +
      i +
      ",'qty',this.value)\"></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.buyPrice +
      '" min="0"' +
      ' onchange="_piUpdateRow(' +
      i +
      ",'buyPrice',this.value)\"></td>" +
      '<td class="pi-num"><input class="pi-cell pi-num" type="number" value="' +
      row.sellPrice +
      '" min="0"' +
      ' onchange="_piUpdateRow(' +
      i +
      ",'sellPrice',this.value)\"></td>" +
      '<td><button class="pi-del-btn" onclick="_piDeleteRow(' +
      i +
      ')" title="Remove row">' +
      '<i class="fa-solid fa-trash-can"></i></button></td>' +
      "</tr>";
  }
  tbody.innerHTML = html;
}

function _piUpdateRow(i, field, value) {
  if (!_piExtractedRows[i]) return;
  if (field === "qty" || field === "buyPrice" || field === "sellPrice") {
    _piExtractedRows[i][field] = parseFloat(value) || 0;
  } else {
    _piExtractedRows[i][field] = String(value || "").trim();
  }
}

function _piDeleteRow(i) {
  _piExtractedRows.splice(i, 1);
  _piRenderPreviewTable();
}

function piAddRow() {
  _piExtractedRows.push({
    name: "",
    code: "",
    category: "",
    qty: 0,
    buyPrice: 0,
    sellPrice: 0,
  });
  _piRenderPreviewTable();
  // Scroll to new row
  var tbody = document.getElementById("pi-preview-tbody");
  if (tbody) {
    var rows = tbody.querySelectorAll("tr");
    if (rows.length)
      rows[rows.length - 1].scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
  }
}

async function importPhotoItems() {
  // Collect current input values from DOM (user may have typed without triggering onchange)
  var tbody = document.getElementById("pi-preview-tbody");
  if (tbody) {
    var domRows = tbody.querySelectorAll('tr[id^="pi-row-"]');
    for (var di = 0; di < domRows.length; di++) {
      var inputs = domRows[di].querySelectorAll("input, select");
      var idx = parseInt(domRows[di].id.replace("pi-row-", ""), 10);
      if (isNaN(idx) || !_piExtractedRows[idx]) continue;
      var fields = ["name", "code", "category", "qty", "buyPrice", "sellPrice"];
      for (var fi = 0; fi < inputs.length && fi < fields.length; fi++) {
        var val = inputs[fi].value;
        var fld = fields[fi];
        if (fld === "qty" || fld === "buyPrice" || fld === "sellPrice") {
          _piExtractedRows[idx][fld] = parseFloat(val) || 0;
        } else {
          _piExtractedRows[idx][fld] = String(val || "").trim();
        }
      }
    }
  }

  // Validate rows
  var valid = [];
  var skipped = 0;
  for (var vi = 0; vi < _piExtractedRows.length; vi++) {
    var r = _piExtractedRows[vi];
    if (!r.name || !r.code) {
      skipped++;
      continue;
    }
    valid.push(r);
  }

  if (valid.length === 0) {
    toast("No valid rows (name + code required for each item)", "err");
    return;
  }

  _piShowStep("importing");

  var imported = 0;
  var restocked = 0;
  var errors = 0;

  for (var ii = 0; ii < valid.length; ii++) {
    var row = valid[ii];

    // Update progress UI
    var pct = Math.round(((ii + 1) / valid.length) * 100);
    var fill = document.getElementById("pi-progress-fill");
    var label = document.getElementById("pi-progress-label");
    if (fill) fill.style.width = pct + "%";
    if (label)
      label.textContent =
        "Importing " +
        (ii + 1) +
        " of " +
        valid.length +
        ": " +
        escapeHtml(row.name);

    try {
      var buy = parseFloat(row.buyPrice) || 0;
      var sell = parseFloat(row.sellPrice) || 0;
      var qty = parseFloat(row.qty) || 0;
      var profit = sell - buy;

      // Check if item with this code already exists
      var existing = null;
      for (var ei = 0; ei < allItems.length; ei++) {
        if (
          (allItems[ei].code || "").trim().toUpperCase() ===
          row.code.toUpperCase()
        ) {
          existing = allItems[ei];
          break;
        }
      }

      if (existing) {
        // Restock existing item
        existing.qty = (parseFloat(existing.qty) || 0) + qty;
        if (buy > 0) existing.buyPrice = buy;
        if (sell > 0) existing.sellPrice = sell;
        if (buy > 0 && sell > 0) existing.profit = profit;
        existing.updatedAt = new Date().toISOString();
        await dbPut("items", existing);
        await recordStockInvestment(
          existing,
          qty * buy,
          qty,
          "Photo import restock",
        );
        fbSyncItem(existing);
        restocked++;
      } else {
        // Create new item
        var now = new Date().toISOString();
        var newItem = {
          code: row.code.toUpperCase(),
          name: row.name,
          notes: "",
          type: row.category || "",
          category: row.category || "",
          buyPrice: buy,
          sellPrice: sell,
          profit: profit,
          qty: qty,
          isRecord: false,
          isShoe: false,
          hasVariants: false,
          variant: "",
          createdAt: now,
          updatedAt: now,
        };
        newItem.fbId = stableItemFbId(newItem);
        var newId = await dbAdd("items", newItem);
        newItem.id = newId;
        await markWishlistStockedForItem(newItem);
        await recordStockInvestment(newItem, qty * buy, qty, "Photo import");
        fbSyncItem(newItem);
        imported++;
      }
    } catch (rowErr) {
      console.error("[PhotoImport] Row error for", row.code, rowErr);
      errors++;
    }
  }

  // Refresh app state
  allItems = await dbAll("items");
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
  scheduleSync();

  closePhotoImport();

  var msg = "";
  if (imported > 0)
    msg += imported + " new item" + (imported !== 1 ? "s" : "") + " added. ";
  if (restocked > 0)
    msg += restocked + " item" + (restocked !== 1 ? "s" : "") + " restocked. ";
  if (skipped > 0)
    msg +=
      skipped +
      " row" +
      (skipped !== 1 ? "s" : "") +
      " skipped (missing name/code). ";
  if (errors > 0) msg += errors + " error" + (errors !== 1 ? "s" : "") + ".";

  if (errors > 0 && imported === 0 && restocked === 0) {
    toast(msg.trim() || "Import failed", "err");
  } else {
    toast(msg.trim() || "Import complete", "ok");
  }
}

// Window exports for photo import
window.openPhotoImport = openPhotoImport;
window.closePhotoImport = closePhotoImport;
window.onPhotoImportFileSelected = onPhotoImportFileSelected;
window.extractFromPhoto = extractFromPhoto;
window._piUpdateRow = _piUpdateRow;
window._piDeleteRow = _piDeleteRow;
window.piAddRow = piAddRow;
window.importPhotoItems = importPhotoItems;

// ===================================================================
// Keep customer balances coherent for legacy transaction sync.
async function _recalcBalance(customerId) {
  const txns = await dbAll("customer_txns");
  const custTxns = txns.filter((t) => t.customerId === customerId);
  const totalTaken = custTxns
    .filter((t) => t.type === "item")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const totalReturns = custTxns
    .filter((t) => t.type === "return")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const totalPaid = custTxns
    .filter((t) => t.type === "payment")
    .reduce((s, t) => s + (t.amount || 0), 0);
  const balance = totalTaken - totalReturns - totalPaid;
  const sorted = [...custTxns].sort((a, b) =>
    (b.date || "").localeCompare(a.date || ""),
  );
  const lastDate = sorted[0]?.date || "";

  const all = await dbAll("customers");
  const customer = all.find((c) => c.customerId === customerId);
  if (customer) {
    customer.totalTaken = totalTaken;
    customer.totalPaid = totalPaid;
    customer.balance = balance;
    customer.lastDate = lastDate;
    customer.updatedAt = new Date().toISOString();
    await dbPut("customers", customer);
    fbSyncCustomer(customer);
  }
}
