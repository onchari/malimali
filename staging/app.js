// ===================================================================
// DATABASE SCHEMA  v17 -  Mandela General Stores
// ===================================================================
const APP_VERSION = "2026.12.12.06";

// ===================================================================
// APPLICATION RELEASE
// Keep this separate from DB_VER: code releases do not imply schema changes.
// ===================================================================
let db;
// DB_NAME is resolved per-environment in initDB() - production, staging, and
// development use separate local IndexedDB databases.
let DB_NAME = "InventoryApp";
const DB_VER = 20;

const KEY_SESSION = "mg_session";
const KEY_LAST_PAGE = "mg_last_page";
const KEY_LAST_VIEW = "mg_last_view";
const KEY_FIREBASE_ENV = "mg_firebase_env";
const KEY_SHOE_GROUPS = "mgs_shoe_groups";
const KEY_DELETED_FIN = "mgs_deleted_finances";
const KEY_DELETED_SALE = "mgs_deleted_sales";
const CODE_MAX_QTY = 9999;
const LOW_STOCK_LEVEL = 1;
const OUT_STOCK_LEVEL = 0;
const SHOE_SIZE_RANGE_DEFAULTS = Object.freeze({ min: 19, max: 50 });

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
    if (!d.objectStoreNames.contains("sync_sessions")) {
      const sessions = d.createObjectStore("sync_sessions", { keyPath: "id" });
      sessions.createIndex("idx_started_at", "startedAt", { unique: false });
      sessions.createIndex("idx_status", "status", { unique: false });
    }
    if (!d.objectStoreNames.contains("sync_events")) {
      const events = d.createObjectStore("sync_events", {
        keyPath: "id",
        autoIncrement: true,
      });
      events.createIndex("idx_session", "sessionId", { unique: false });
      events.createIndex("idx_timestamp", "timestamp", { unique: false });
      events.createIndex("idx_collection", "collection", { unique: false });
      events.createIndex("idx_status", "status", { unique: false });
    }
    if (old >= 13 && d.objectStoreNames.contains("sync_queue")) {
      const sq = req.transaction.objectStore("sync_queue");
      if (!sq.indexNames.contains("idx_op"))
        sq.createIndex("idx_op", "opId", { unique: false });
      if (!sq.indexNames.contains("idx_next_attempt"))
        sq.createIndex("idx_next_attempt", "nextAttemptAt", { unique: false });
    }

    // ── v20: natural-key indexes and variant-safe item codes ─────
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
      ["sales", "dedupKey"], ["finances", "dedupKey"],
      ["business_days", "dedupKey"], ["wishlist", "dedupKey"],
      ["purchase_budgets", "dedupKey"], ["customers", "dedupKey"],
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
        try {
          await backfillWishlistSyncOutbox();
        } catch (syncBackfillError) {
          console.warn(
            "[SYNC] wishlist backfill failed:",
            syncBackfillError.message,
          );
        }
        setLoginReady(true);
        await bootstrapAppData();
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
          initFirebase().catch((syncError) =>
            console.error("[FIRST SYNC] session restore:", syncError),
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
]);
const _SYNC_DEPENDENCY_RULES = Object.freeze({
  shoe_sizes: [{ parent: "items", fields: ["itemId", "itemCode"] }],
  stock_moves: [{ parent: "items", fields: ["itemId", "itemCode"] }],
  sales: [{ parent: "items", fields: ["itemId", "itemCode"] }],
  customer_txns: [{ parent: "customers", fields: ["customerId"] }],
});
const FIRST_SYNC_STORES = Object.freeze([
  "items",
  "customers",
  "shoe_sizes",
  "sales",
  "finances",
  "business_days",
  "wishlist",
  "purchase_budgets",
  "stock_moves",
  "customer_txns",
]);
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
  } catch (_) {}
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

function _stockMoveId({ reason, refId, itemId, sizeId = null }) {
  const safeReason = String(reason || "adjust");
  const safeRef = String(refId || "unknown");
  const safeItem = String(itemId ?? "unknown");
  const safeSize = sizeId == null || sizeId === "" ? "_" : String(sizeId);
  return `${safeReason}:${safeRef}:${safeItem}:${safeSize}`;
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
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
    const stores = ["items", "sales"];
    if (hasShoeSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const saleStore = tx.objectStore("sales");
      const ledgerStore = hasLedger ? tx.objectStore("stock_moves") : null;
      const saleRequest = saleStore.add(sale);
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
      let loadedMoveRequests = 0;
      let finalized = false;

      const finalize = () => {
        if (
          finalized ||
          saleId == null ||
          loadedMoveRequests < movesRequests.length ||
          (syncable && state === undefined)
        )
          return;
        finalized = true;
        sale.id = saleId;

        const moveId = _stockMoveId({
          reason: "sale",
          refId: `sale:${sale.id}`,
          itemId: item.id,
          sizeId: hasShoeSize ? shoeSize.id : null,
        });
        const move = {
          id: moveId,
          itemId: String(item.id),
          sizeId: hasShoeSize ? String(shoeSize.id) : null,
          delta: Number(delta),
          reason: "sale",
          refId: `sale:${sale.id}`,
          actor: String(actor || _syncClient()),
          source: "app",
          createdAt: new Date().toISOString(),
          _hlc: _nextHlc(),
          _serverUpdatedAt: new Date().toISOString(),
          fbId: moveId,
        };

        const matchingMoves = moves.filter(
          (existing) =>
            String(existing.itemId) === String(item.id) &&
            (hasShoeSize
              ? String(existing.sizeId) === String(shoeSize.id)
              : existing.sizeId == null || existing.sizeId === ""),
        );
        const derivedQty = matchingMoves.length
          ? matchingMoves.reduce(
              (total, existing) => total + Number(existing.delta || 0),
              0,
            ) + Number(delta)
          : Number(hasShoeSize ? shoeSize.qty : item.qty);
        if (hasShoeSize) shoeSize.qtyCache = Number(derivedQty || 0);
        item.qtyCache = hasShoeSize
          ? moves
              .filter((existing) => String(existing.itemId) === String(item.id))
              .reduce(
                (total, existing) => total + Number(existing.delta || 0),
                0,
              ) + Number(delta)
          : Number(item.qty || 0);

        itemStore.put(item);
        if (hasShoeSize) tx.objectStore("shoe_sizes").put(shoeSize);
        if (hasLedger) ledgerStore.put(move);

        if (syncable) {
          const meta = state || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          let clock = Math.max(Number(meta.clock) || 0, _syncClock);
          const now = new Date().toISOString();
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
          queue("items", item);
          if (hasShoeSize) queue("shoe_sizes", shoeSize);
          queue("sales", sale);
          if (hasLedger) queue("stock_moves", move);
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        }
      };

      saleRequest.onsuccess = (event) => {
        saleId = event.target.result;
        finalize();
      };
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
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Sale transaction aborted"));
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
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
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
  addToInventory = false,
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
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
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
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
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

function persistSaleEditAtomically({
  item = null,
  shoeSize = null,
  sale,
  delta,
  actor,
  monitorRows = [],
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
    const syncable =
      _appDbReady &&
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
    const stores = ["sales"];
    if (item) stores.push("items");
    if (hasSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (hasMonitorRows) stores.push("wishlist");
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const movementRef = `sale:${sale.id}:edit:${_syncUuid()}`;
      const moveId = hasLedger
        ? _stockMoveId({
            reason: "sale_edit",
            refId: movementRef,
            itemId: item.id,
            sizeId: hasSize ? shoeSize.id : null,
          })
        : null;
      const move = hasLedger
        ? {
            id: moveId,
            itemId: String(item.id),
            sizeId: hasSize ? String(shoeSize.id) : null,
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
  shoeSize = null,
  restoreQty = 0,
  finances = [],
  monitorRows = [],
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasSize = !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const hasLedger =
      !!item &&
      !item.isRecord &&
      Number(restoreQty) > 0 &&
      db.objectStoreNames.contains("stock_moves");
    const syncable =
      _appDbReady &&
      db.objectStoreNames.contains("sync_queue") &&
      db.objectStoreNames.contains("sync_meta");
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
      const movementRef = `sale:${sale.id}`;
      const moveId = hasLedger
        ? _stockMoveId({
            reason: "void",
            refId: movementRef,
            itemId: item.id,
            sizeId: hasSize ? shoeSize.id : null,
          })
        : null;
      const move = hasLedger
        ? {
            id: moveId,
            itemId: String(item.id),
            sizeId: hasSize ? String(shoeSize.id) : null,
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

      const commit = (meta) => {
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

        if (item) tx.objectStore("items").put(item);
        if (hasSize) tx.objectStore("shoe_sizes").put(shoeSize);
        if (move) tx.objectStore("stock_moves").put(move);
        tx.objectStore("sales").delete(sale.id);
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
          queue("sales", sale, "delete");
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

      if (syncable) {
        const request = tx.objectStore("sync_meta").get("state");
        request.onsuccess = () => commit(request.result || null);
      } else {
        commit(null);
      }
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

async function readableStockQty(item, sizeId = null) {
  if (!item) return 0;
  if (sizeId != null && sizeId !== "") {
    const itemId = item.itemId ?? item.id;
    if (item.qtyCache != null && Number.isFinite(Number(item.qtyCache))) {
      const moves = await _stockMovesForItem(itemId);
      const hasLedgerMoves = moves.some(
        (move) => String(move.sizeId) === String(sizeId),
      );
      if (hasLedgerMoves) return Number(item.qtyCache);
      return Number(item.qty ?? 0);
    }
    if (item.id != null || item.itemId != null) {
      const moves = await _stockMovesForItem(itemId);
      const hasLedgerMoves = moves.some(
        (move) => String(move.sizeId) === String(sizeId),
      );
      return hasLedgerMoves
        ? await deriveQty(itemId, sizeId)
        : Number(item.qty ?? 0);
    }
    return Number(item.qty || 0);
  }
  if (item.qtyCache != null && Number.isFinite(Number(item.qtyCache))) {
    const moves = await _stockMovesForItem(item.id);
    const hasLedgerMoves = moves.some(
      (move) => move.sizeId == null || move.sizeId === "",
    );
    if (hasLedgerMoves) return Number(item.qtyCache);
    return Number(item.qty ?? 0);
  }
  if (item.id != null) {
    const moves = await _stockMovesForItem(item.id);
    const hasLedgerMoves = moves.some(
      (move) => move.sizeId == null || move.sizeId === "",
    );
    return hasLedgerMoves
      ? await deriveQty(item.id, null)
      : Number(item.qty ?? 0);
  }
  return Number(item.qty || 0);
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

async function backfillStockMovesFromCurrentQty({ dryRun = false } = {}) {
  if (!db) return { skipped: true, dryRun, reason: "db unavailable" };
  if (!db.objectStoreNames.contains("items"))
    return { skipped: true, dryRun, reason: "items store missing" };
  if (!db.objectStoreNames.contains("stock_moves")) {
    return { skipped: true, dryRun, reason: "stock_moves store missing" };
  }

  const meta = (await dbGet("sync_meta", "stock_ledger_migration")) || null;
  if (meta && Number(meta.version || 0) >= 1 && !dryRun) {
    return { skipped: true, dryRun, reason: "migration already applied" };
  }

  const items = await dbAll("items");
  const sizes = await dbAll("shoe_sizes");
  const records = [];

  for (const item of items) {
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
    if (!existing) await dbPut("stock_moves", rec);
  }

  await markStockLedgerMigrationCutover();
  return { dryRun: false, items: records.length, records };
}

async function runStockLedgerMigrationCutover({
  dryRun = false,
  force = false,
} = {}) {
  if (!db) {
    throw new Error("Database is not ready yet");
  }
  const meta = (await dbGet("sync_meta", "stock_ledger_migration")) || null;
  if (!force && meta && Number(meta.version || 0) >= 1) {
    return {
      dryRun,
      skipped: true,
      reason: "migration already applied",
      migration: meta,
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

  const summary = {
    dryRun: false,
    baseline,
    backfill,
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
  payload._syncSchemaVersion = SYNC_PAYLOAD_SCHEMA_VERSION;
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

function _writeLocal(store, operation, data, id) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    try {
      const syncable =
        _SYNCABLE_STORES.includes(store) &&
        db.objectStoreNames.contains("sync_queue") &&
        _appDbReady;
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
        if (!syncable || _syncWriteContext > 0) {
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

/** Show footwear quantity and pricing only after a generated size is selected. */
function showShoePricingPanel() {
  if (!_isFootwearAddFormActive()) return;
  const rowsWrap = document.getElementById("shoe-rows-wrap");
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const picker = document.getElementById("shoe-size-picker");
  const { min, max } = getShoeSizeRange();
  const isRestock = document
    .getElementById("page-add")
    ?.classList.contains("restock-mode");
  const rangeIsGenerated =
    isRestock || picker?.dataset.generatedRange === min + "-" + max;
  const hasSelection = _shoeState.sizes.size > 0 && rangeIsGenerated;
  if (rowsWrap) rowsWrap.style.display = hasSelection ? "block" : "none";
  if (sharedWrap && !_shoeState.perSizeMode)
    sharedWrap.style.display = hasSelection ? "block" : "none";
}

/** Render the configured footwear size buttons before the stock-entry form. */
function prepareShoeSizePickerUI() {
  const grid = document.getElementById("sz-grid");
  if (grid) grid.innerHTML = "";
  const szGrid = document.getElementById("shoe-sizes-grid");
  if (szGrid) {
    szGrid.hidden = true;
    szGrid.style.display = "none";
  }
  const minInput = document.getElementById("shoe-add-size-range-min");
  const maxInput = document.getElementById("shoe-add-size-range-max");
  if (minInput && !minInput.value) minInput.value = "0";
  if (maxInput && !maxInput.value) maxInput.value = "0";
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
  const showShoePanel = isShoe && !_addFormIsRecord;
  if (shoePanel) shoePanel.style.display = showShoePanel ? "block" : "none";
  if (stdPricing) stdPricing.style.display = showShoePanel ? "none" : "";
  // Hide the text size/variant field for footwear (sizes tracked externally)
  if (sizeField) sizeField.style.display = showShoePanel ? "none" : "";
  if (showShoePanel) prepareShoeSizePickerUI();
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

async function getShoeSizes(itemCode) {
  if (!itemCode) return [];
  const all = await dbAll("shoe_sizes");
  return all
    .filter((s) => s.itemCode === itemCode)
    .sort((a, b) => a.size - b.size);
}

async function enrichShoeItems(items) {
  const allSz = await dbAll("shoe_sizes");
  items.forEach((item) => {
    if (item.isShoe) {
      const sizes = allSz.filter((s) => s.itemCode === item.code);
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
    if (!buy || buy <= 0)
      return this.fail("Enter buying price (must be > 0)", buyFieldId);
    if (!sell || sell <= 0)
      return this.fail("Enter selling price (must be > 0)", sellFieldId);
    if (sell < buy)
      return this.fail(
        "Selling price (" +
          fmt(sell) +
          ") cannot be less than buying price (" +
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
  dayOpening(cash, till, mpesa) {
    const vals = [cash, till, mpesa];
    const ids = ["op-cash", "op-till", "op-mpesa"];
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
  dayClosingPhysical(cash, till, mpesa) {
    const vals = [cash, till, mpesa];
    const ids = ["cl-cash", "cl-till", "cl-mpesa"];
    if (vals.every((v) => v === null)) {
      return this.fail(
        "Enter closing cash, till, or M-Pesa - type 0 if empty",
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

async function _financeTotalsForDay(today) {
  const fins = await dbAll("finances");
  const day = (today || "").slice(0, 10);
  const sumType = (type) =>
    fins
      .filter(
        (e) =>
          e.type === type &&
          (e.date || (e.createdAt || "").split("T")[0]).slice(0, 10) === day,
      )
      .reduce((s, e) => s + (e.amount || 0), 0);
  return {
    injection: sumType("injection"),
    expense: sumType("expense"),
    withdrawal: sumType("withdrawal"),
  };
}

function _warnFinanceClosingMismatch(finTotals, closing, tolerance) {
  const tol = tolerance ?? 1;
  const lines = [];
  if (
    Math.abs((finTotals.expense || 0) - closing.expenses) > tol &&
    ((finTotals.expense || 0) > 0 || closing.expenses > 0)
  ) {
    lines.push(
      "Business expenses: closing " +
        fmt(closing.expenses) +
        " vs Finance tab " +
        fmt(finTotals.expense || 0),
    );
  }
  if (
    Math.abs((finTotals.withdrawal || 0) - closing.withdrawn) > tol &&
    ((finTotals.withdrawal || 0) > 0 || closing.withdrawn > 0)
  ) {
    lines.push(
      "Personal withdraws: closing " +
        fmt(closing.withdrawn) +
        " vs Finance tab " +
        fmt(finTotals.withdrawal || 0),
    );
  }
  if (
    Math.abs((finTotals.injection || 0) - closing.injected) > tol &&
    ((finTotals.injection || 0) > 0 || closing.injected > 0)
  ) {
    lines.push(
      "Cash to business: closing " +
        fmt(closing.injected) +
        " vs Finance tab " +
        fmt(finTotals.injection || 0),
    );
  }
  return lines;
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
let _inventoryFiltersOpen = false;
let selectedEmoji = "📦";
const currency = "KES";
let currentDetailId = null;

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
let _activeOperationsTab = "day";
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
        operationsTab: _activeOperationsTab,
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
    if (["day", "finance"].includes(saved.operationsTab))
      _activeOperationsTab = saved.operationsTab;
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
  const stockPage = document.getElementById("page-list");
  const wishPage = document.getElementById("page-wishlist");
  const addPage = document.getElementById("page-add");
  if (
    !stockSlot ||
    !wishSlot ||
    !controlSlot ||
    !addSlot ||
    !stockPage ||
    !wishPage ||
    !addPage
  )
    return;

  [stockPage, wishPage, addPage].forEach((page) => {
    page.classList.remove("active");
    page.classList.add("inv-module");
  });
  stockSlot.appendChild(stockPage);
  wishSlot.appendChild(wishPage);
  addSlot.appendChild(addPage);
  _inventoryMounted = true;
}

function showInventoryTab(tab) {
  _activeInventoryTab = ["stock", "stock-control", "wishlist", "add"].includes(
    tab,
  )
    ? tab
    : tab === "monitor"
      ? "stock-control"
      : "stock";
  mountInventoryPage();
  const selectedTab =
    _activeInventoryTab === "add" ? "stock" : _activeInventoryTab;
  ["stock", "stock-control", "wishlist", "add"].forEach((name) => {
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
      }[_activeInventoryTab] || "";
  }
  if (_activeInventoryTab === "stock") renderList();
  if (
    _activeInventoryTab === "wishlist" &&
    typeof showWishlistSection === "function"
  )
    showWishlistSection("list");
  if (_activeInventoryTab === "stock-control") renderStockMonitor();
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
  const daySlot = document.getElementById("ops-day-slot");
  const finSlot = document.getElementById("ops-finance-slot");
  const dayPage = document.getElementById("page-day");
  const finPage = document.getElementById("page-finance");
  if (!daySlot || !finSlot || !dayPage || !finPage) return;

  dayPage.classList.remove("active");
  finPage.classList.remove("active");
  dayPage.classList.add("op-module");
  finPage.classList.add("op-module");
  daySlot.appendChild(dayPage);
  finSlot.appendChild(finPage);
  _operationsMounted = true;
}

function showOperationsTab(tab) {
  _activeOperationsTab = tab === "finance" ? "finance" : "day";
  mountOperationsPage();
  ["day", "finance"].forEach((name) => {
    const btn = document.getElementById("ops-tab-" + name);
    const slot = document.getElementById("ops-" + name + "-slot");
    if (btn) btn.classList.toggle("active", name === _activeOperationsTab);
    if (slot) slot.classList.toggle("active", name === _activeOperationsTab);
  });
  if (_activeOperationsTab === "day") {
    updateDayLiveStats();
    renderDaySessionsList();
    renderDayState();
  } else {
    renderFinancePage();
  }
  saveLastView();
}

function resolvePageRoute(id) {
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor") {
    _activeInventoryTab =
      id === "list" ? "stock" : id === "monitor" ? "stock-control" : id;
    return "inventory";
  }
  if (id === "day" || id === "finance") {
    _activeOperationsTab = id;
    return "operations";
  }
  if (id === "history") {
    _activeSalesTab = "history";
    return "sell";
  }
  // Customer detail requires a selected customer — fall back to list if none
  if (id === "customer-detail" && !_currentCustomerId) {
    return "customers";
  }
  return id;
}

function toggleMoreNavMenu(forceOpen, returnFocus = false) {
  const button = document.getElementById("nav-more-button");
  const menu = document.getElementById("nav-more-menu");
  if (!button || !menu) return;

  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : menu.hidden;
  if (shouldOpen && button.hidden) return;

  menu.hidden = !shouldOpen;
  button.setAttribute("aria-expanded", String(shouldOpen));
  if (shouldOpen) {
    const firstItem = menu.querySelector('button:not([hidden])');
    if (firstItem) firstItem.focus();
  } else if (returnFocus) {
    button.focus();
  }
}

function openMoreNavPage(id) {
  toggleMoreNavMenu(false);
  showPage(id);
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
        : id === "sync-management"
          ? "settings"
        : id;
  const tabEl = document.getElementById("tab-" + tabId);
  if (tabEl) tabEl.classList.add("active");
  const moreNavButton = document.getElementById("nav-more-button");
  if (
    moreNavButton &&
    ["customers", "customer-detail", "settings", "sync-management"].includes(id)
  )
    moreNavButton.classList.add("active");
  if (id === "dash") renderDashboard();
  if (id === "inventory") showInventoryTab(_activeInventoryTab);
  if (id === "operations") showOperationsTab(_activeOperationsTab);
  if (id === "day") {
    updateDayLiveStats();
    renderDaySessionsList();
    renderDayState();
  }
  if (id === "sell") showSalesTab(_activeSalesTab);
  if (id === "finance") {
    renderFinancePage();
  }
  if (id === "settings") {
    renderCategorySettings();
    renderUnitsSettings();
    renderMotivationSettings();
    renderWishlistSuppliers();
  }
  if (id === "add") setTimeout(() => setItemMode(_addFormIsRecord), 0);
  if (id === "customers") {
    renderCustomerList("");
  }
  if (id === "customer-detail") {
    /* content already populated by openCustomerDetail */
  }
  if (id === "sync-management") {
    refreshSyncManagementPage().catch((error) => {
      console.error("[SYNC] management view failed:", error);
      toast("Could not load synchronization details.", "err");
    });
  }
}

// Guard: wrap showPage to enforce tab access by role
// Defined immediately after showPage so _origShowPage is available at startup
const _origShowPage = showPage;
showPage = function (id) {
  if (typeof window.persistSalesCartDraft === "function")
    window.persistSalesCartDraft();
  if (currentUser && !userCanAccessNav(id, currentUser)) {
    toast("Access denied", "err");
    return;
  }
  toggleMoreNavMenu(false);
  if (currentUser) localStorage.setItem(KEY_LAST_PAGE, navAccessKey(id));
  clearDayTabLocks();
  _origShowPage(id);
};

let _syncManagementRefreshTimer = null;

function _scheduleSyncManagementRefresh() {
  const page = document.getElementById("page-sync-management");
  if (!page || !page.classList.contains("active")) return;
  clearTimeout(_syncManagementRefreshTimer);
  _syncManagementRefreshTimer = setTimeout(() => {
    _syncManagementRefreshTimer = null;
    refreshSyncManagementPage().catch((error) => {
      console.error("[SYNC] management refresh failed:", error);
    });
  }, 400);
}

async function refreshSyncManagementPage() {
  const overview = document.getElementById("sync-manager-overview");
  if (!overview) return;
  if (!db) throw new Error("Local database is not ready");

  const [queueRecords, deadLetters, firstSync, sessions, events, deviceHealth] =
    await Promise.all([
    db.objectStoreNames.contains("sync_queue") ? dbAll("sync_queue") : [],
    _readDeadLetters(),
    _firstSyncState(),
    db.objectStoreNames.contains("sync_sessions")
      ? dbAll("sync_sessions")
      : [],
    db.objectStoreNames.contains("sync_events") ? dbAll("sync_events") : [],
    db.objectStoreNames.contains("sync_meta")
      ? _syncMetaGet(
          "first_sync_device:" + getFirebaseEnv() + ":" + _syncClient(),
        )
      : null,
  ]);
  const archiveFailures = queueRecords.filter(
    (record) => record.status === "dead-letter",
  );
  const retainedFailures = deadLetters.concat(archiveFailures);
  const pending = queueRecords.filter(
    (record) =>
      record.status !== "done" && record.status !== "dead-letter",
  );
  const blockedCount = pending.filter(
    (record) => record.status === "blocked",
  ).length;
  const pendingByCollection = new Map();
  for (const record of pending) {
    const collection = record.collection || "Unknown collection";
    const counts = pendingByCollection.get(collection) || {
      pending: 0,
      processing: 0,
      blocked: 0,
      nextAttemptAt: 0,
    };
    if (record.status === "blocked") counts.blocked++;
    else if (record.status === "processing") counts.processing++;
    else counts.pending++;
    if (
      record.nextAttemptAt &&
      (!counts.nextAttemptAt || record.nextAttemptAt < counts.nextAttemptAt)
    )
      counts.nextAttemptAt = record.nextAttemptAt;
    pendingByCollection.set(collection, counts);
  }

  const escape = (value) => escapeHtml(value == null ? "" : String(value));
  const formatTime = (value) => {
    const timestamp =
      typeof value === "number" ? value : Date.parse(String(value || ""));
    return Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp).toLocaleString()
      : "Not recorded";
  };
  const environment = getFirebaseEnv();
  const environmentLabel =
    getFirebaseEnvConfig().label || environment || "Unknown";
  const firstSyncStatus =
    firstSync?.status || (_firstSyncCompleted ? "completed" : "not started");
  const firstSyncProgress = firstSync ? _firstSyncProgress(firstSync) : null;
  const firstSyncCatchupDownloaded = Object.values(firstSync?.entities || {})
    .reduce(
      (total, entity) =>
        total + Number(entity?.catchup?.downloadedCount || 0),
      0,
    );
  const firstSyncComplete =
    firstSyncStatus === "completed" || _firstSyncCompleted;
  const recentSessions = sessions
    .slice()
    .sort((left, right) => (right.startedAt || 0) - (left.startedAt || 0))
    .slice(0, 20);
  const timelineSession = _activeSyncSession || recentSessions[0] || null;
  const recentEvents = events
    .slice()
    .sort((left, right) => (right.timestamp || 0) - (left.timestamp || 0))
    .slice(0, 30);
  const latestReconciliation = sessions
    .flatMap((session) =>
      (session.stages || [])
        .filter((stage) => stage.stageId === "RECONCILE_DATA" && stage.report)
        .map((stage) => ({ session, stage })),
    )
    .sort(
      (left, right) =>
        (right.stage.report.generatedAt || right.stage.completedAt || 0) -
        (left.stage.report.generatedAt || left.stage.completedAt || 0),
    )[0];
  const lastSuccessfulSession = sessions
    .filter((session) => session.status === "completed")
    .sort((left, right) => (right.endedAt || 0) - (left.endedAt || 0))[0];
  const connected =
    environment !== "development" &&
    navigator.onLine &&
    fbReady &&
    Boolean(fbDb);
  const activePhase = ["push", "pull", "sync"].includes(_syncState.phase);
  let overallStatus = "Idle";
  if (environment === "development") {
    overallStatus = "Development mode — cloud sync disabled";
  } else if (!navigator.onLine) {
    overallStatus = "Waiting for network";
  } else if (!fbReady || !fbDb) {
    overallStatus = "Not connected to Firebase";
  } else if (!firstSyncComplete) {
    overallStatus =
      firstSyncStatus === "in_progress"
        ? "Initial synchronization in progress"
        : firstSyncStatus === "interrupted" || firstSyncStatus === "failed"
          ? "Initial synchronization needs attention"
          : "Initial synchronization required";
  } else if (_syncState.phase === "error" || retainedFailures.length) {
    overallStatus = "Needs attention";
  } else if (activePhase) {
    overallStatus = "In progress";
  } else if (pending.length) {
    overallStatus = blockedCount
      ? "Waiting for dependencies"
      : "Waiting to upload";
  } else if (_syncState.lastSuccessAt) {
    overallStatus = "Up to date";
  }

  const progressPercent =
    firstSyncProgress?.totalsReady && !firstSyncComplete
      ? firstSyncProgress.percent
      : _syncState.total > 0 && activePhase
        ? Math.min(
            100,
            Math.floor((_syncState.done / _syncState.total) * 100),
          )
        : firstSyncComplete
          ? 100
          : null;
  const progressLabel =
    environment === "development"
      ? "Not applicable"
      : progressPercent === null
      ? firstSyncStatus === "in_progress"
        ? firstSync?.catchupIncrementalOnly &&
          firstSync.phase === "catchup"
          ? "Incremental catch-up; exact total not counted"
          : "Calculating total from downloaded records"
        : "No measurable transfer is currently running"
      : progressPercent + "%";
  const progressDetails =
    environment === "development"
      ? "Cloud synchronization is disabled in Development"
      : firstSyncProgress?.totalsReady && !firstSyncComplete
      ? firstSyncProgress.downloadedRecords +
        " of " +
        firstSyncProgress.totalRecords +
        " records downloaded"
      : firstSync?.catchupIncrementalOnly &&
          firstSync.phase === "catchup" &&
          !firstSyncComplete
        ? firstSyncCatchupDownloaded +
          " changed record(s) downloaded since First Sync began"
      : firstSyncStatus === "in_progress" &&
         firstSync.phase === "initial" &&
         !firstSyncProgress?.totalsReady &&
         !firstSyncComplete
      ? firstSyncProgress.downloadedRecords +
       " records downloaded; total is calculated from downloaded pages"
      : _syncState.total > 0 && activePhase
        ? _syncState.done + " of " + _syncState.total + " queued changes"
        : firstSyncComplete
          ? "Initial records downloaded and verified"
          : "Progress will appear when the workload is known";
  const syncError =
    firstSync?.error || _syncState.lastError || _lastSyncError || "";

  overview.innerHTML =
    '<div class="sync-manager-stat"><span>Overall status</span><strong>' +
    escape(overallStatus) +
    '</strong></div><div class="sync-manager-stat"><span>Environment</span><strong>' +
    escape(environmentLabel) +
    '</strong></div><div class="sync-manager-stat"><span>Connection</span><strong>' +
    (environment === "development"
      ? "Disabled"
      : navigator.onLine
        ? connected
          ? "Connected"
          : "Not connected"
        : "Offline") +
    '</strong></div><div class="sync-manager-stat"><span>Outstanding changes</span><strong>' +
    pending.length +
    '</strong></div><div class="sync-manager-stat"><span>Blocked operations</span><strong>' +
    blockedCount +
    '</strong></div><div class="sync-manager-stat"><span>Retained failures</span><strong>' +
    retainedFailures.length +
    '</strong></div><div class="sync-manager-stat"><span>Active session</span><strong>' +
    escape(_activeSyncSession?.id || "No session running") +
    '</strong></div><div class="sync-manager-progress"><div class="sync-manager-progress-heading"><strong>' +
    escape(progressLabel) +
    '</strong><span>' +
    escape(progressDetails) +
    '</span></div><div class="sync-manager-progress-track" role="progressbar" aria-label="Synchronization progress"' +
    (progressPercent === null
      ? ' aria-valuetext="Progress not available"'
      : ' aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
        progressPercent +
        '"') +
    '><div style="width:' +
    (progressPercent === null ? 0 : progressPercent) +
    '%"></div></div></div>' +
    (syncError
      ? '<div class="sync-manager-error"><strong>Latest error:</strong> ' +
        escape(syncError) +
        "</div>"
      : "");

  const timelineEl = document.getElementById("sync-manager-stage-timeline");
  if (timelineEl) {
    const renderStageIcon = (status) => {
      if (status === "completed")
        return '<span class="sync-stage-icon sync-stage-icon--completed" role="img" aria-label="Completed">✓</span>';
      if (status === "failed" || status === "interrupted")
        return '<span class="sync-stage-icon sync-stage-icon--failed" role="img" aria-label="Failed">✕</span>';
      return "";
    };
    const workflow = timelineSession
      ? _syncWorkflowForSession(timelineSession)
      : firstSyncComplete
        ? "normal_sync"
        : "first_sync";
    const stageSession = timelineSession || {
      workflow,
      type: workflow === "first_sync" ? "first-sync" : "normal-sync",
      status: "not_started",
      stages: [],
    };
    const parentStages = _syncParentStageStates(stageSession);
    const currentParent =
      parentStages.find(
        (stage) =>
          [
            "running",
            "retrying",
            "failed",
            "interrupted",
            "blocked",
            "warning",
            "cancelled",
          ].includes(stage.status),
      ) ||
      (timelineSession?.status === "in_progress"
        ? parentStages.find((stage) => stage.status === "pending")
        : null) ||
      (timelineSession?.status === "completed"
        ? parentStages[parentStages.length - 1]
        : parentStages.find((stage) => stage.status === "pending"));
    const completedParentStages = parentStages.filter(
      (stage) => stage.status === "completed",
    ).length;
    const skippedParentStages = parentStages.filter(
      (stage) => stage.status === "skipped",
    ).length;
    const failedParentStages = parentStages.filter(
      (stage) => stage.status === "failed" || stage.status === "interrupted",
    ).length;
    const currentStageLabel = currentParent
      ? (timelineSession?.status === "in_progress" &&
        currentParent.status === "running"
          ? "Current stage: "
          : timelineSession
            ? "Latest stage: "
            : "Next stage: ") +
        currentParent.stageNumber +
        " of " +
        currentParent.totalStages +
        " · " +
        currentParent.name
      : completedParentStages +
        " of " +
        parentStages.length +
        " stages completed";
    const parentStageMarkup = parentStages
      .map((parentStage) => {
        const statusClass = [
          "pending",
          "running",
          "retrying",
          "completed",
          "warning",
          "failed",
          "interrupted",
          "blocked",
          "cancelled",
          "skipped",
        ].includes(parentStage.status)
          ? parentStage.status
          : "unknown";
        const reason = parentStage.operations
          .map(
            (operation) =>
              operation.stage?.reason || operation.stage?.errorMessage || "",
          )
          .find(Boolean);
        const operationMarkup = parentStage.operations
          .map((operation) => {
            const stage = operation.stage;
            const attempts = Number(
              stage?.attemptCount || stage?.attempt || 0,
            );
            const status =
              stage?.status === "running" && attempts > 1
                ? "retrying"
                : operation.status;
            const operationStatusClass = [
              "pending",
              "running",
              "retrying",
              "completed",
              "warning",
              "failed",
              "interrupted",
              "blocked",
              "cancelled",
              "skipped",
            ].includes(status)
              ? status
              : "unknown";
            const message =
              stage?.message ||
              _syncStageUserMessage(status, stage?.name || operation.stageId, {
                reason: stage?.reason || stage?.errorMessage || "",
                attempt: attempts,
              });
            const details = [];
            if (attempts > 1) details.push("Attempt " + attempts);
            if (stage?.totalCount > 0) {
              const processed = Number(stage.processedCount || 0);
              details.push(
                "Progress: " +
                  processed +
                  " of " +
                  Number(stage.totalCount) +
                  (stage.progressPercentage != null
                    ? " (" + Number(stage.progressPercentage) + "%)"
                    : ""),
              );
            } else if (stage?.processedCount > 0) {
              details.push(
                "Processed " + Number(stage.processedCount) + " record(s)",
              );
            }
            if (stage?.checkpoint)
              details.push("Checkpoint: " + stage.checkpoint);
            if (stage?.errorCategory)
              details.push("Error category: " + stage.errorCategory);
            if (stage?.errorCode)
              details.push("Error code: " + stage.errorCode);
            if (stage?.retryAt)
              details.push("Retry after: " + formatTime(stage.retryAt));
            if (stage?.startedAt)
              details.push("Started: " + formatTime(stage.startedAt));
            if (stage?.completedAt)
              details.push("Finished: " + formatTime(stage.completedAt));
            if (stage?.durationMs != null)
              details.push("Duration: " + Number(stage.durationMs) + " ms");
            return (
              '<li class="sync-stage-operation sync-stage-operation--' +
              operationStatusClass +
              '"><div class="sync-stage-operation-heading">' +
              renderStageIcon(status) +
              "<strong>" +
              escape(stage?.name || operation.stageId) +
              '</strong><span class="sync-stage-status sync-stage-status--' +
              operationStatusClass +
              '">' +
              escape(status) +
              "</span></div><p>" +
              escape(message) +
              (details.length
                ? '<small>' + escape(details.join(" · ")) + "</small>"
                : "") +
              "</li>"
            );
          })
          .join("");
        return (
          '<details class="sync-stage-group" ' +
          (currentParent?.id === parentStage.id ? "open " : "") +
          '><summary><span class="sync-stage-number">Stage ' +
          parentStage.stageNumber +
          " of " +
          parentStage.totalStages +
          "</span>" +
          renderStageIcon(parentStage.status) +
          "<strong>" +
          escape(parentStage.name) +
          '</strong><span class="sync-stage-status sync-stage-status--' +
          statusClass +
          '">' +
          escape(parentStage.status) +
          "</span></summary><p>" +
          escape(
            _syncStageUserMessage(parentStage.status, parentStage.name, {
              reason,
            }),
          ) +
          "</p><ul class=\"sync-stage-operations\">" +
          operationMarkup +
          "</ul></details>"
        );
      })
      .join("");
    timelineEl.innerHTML =
      '<div class="sync-stage-timeline-heading">' +
      renderStageIcon(timelineSession?.status) +
      "<strong>" +
      escape(workflow === "first_sync" ? "First Sync" : "Normal Sync") +
      (timelineSession?.type ? " · " + escape(timelineSession.type) : "") +
      '</strong><span>' +
      escape(currentStageLabel) +
      " · " +
      completedParentStages +
      " completed · " +
      skippedParentStages +
      " skipped · " +
      failedParentStages +
      " failed or interrupted</span></div>" +
      (!timelineSession
        ? "<p>No session has started. The ordered stages below show the selected workflow.</p>"
        : "") +
      '<div class="sync-stage-groups">' +
      parentStageMarkup +
      "</div>";
  }

  const firstSyncEl = document.getElementById("sync-manager-first-sync");
  if (firstSyncEl && environment === "development") {
    firstSyncEl.innerHTML =
      "<p>Not applicable. Cloud synchronization is disabled in Development.</p>";
  } else if (firstSyncEl) {
    const phase = firstSync?.phase || "not started";
    const currentEntity = firstSync?.currentEntity
      ? " · " + firstSync.currentEntity
      : "";
    const firstSyncCount =
      firstSyncStatus === "in_progress" && firstSync.phase === "preflight"
        ? (firstSync.preflightProgress?.checkedCount || 0) +
          " of " +
          (firstSync.preflightProgress?.totalCount || FIRST_SYNC_STORES.length) +
          " Firestore checks"
        : firstSyncStatus === "in_progress" &&
            firstSync.phase === "persistence"
          ? (firstSync.persistenceProgress?.checkedCount || 0) +
            " of " +
            (firstSync.persistenceProgress?.totalCount ||
              FIRST_SYNC_STORES.length * 2) +
            " checkpoints verified"
          : firstSyncStatus === "in_progress" &&
              firstSync.phase === "validation"
            ? (firstSync.validationProgress?.checkedCount || 0) +
              " of " +
              (firstSync.validationProgress?.totalCount || 0) +
              " local records checked"
            : firstSync?.catchupIncrementalOnly &&
                firstSyncStatus === "in_progress" &&
                firstSync.phase === "catchup"
              ? firstSyncCatchupDownloaded +
                " changed records downloaded since First Sync began"
            : firstSyncStatus === "in_progress" &&
                firstSync.phase === "initial" &&
                !firstSyncProgress?.totalsReady
              ? firstSyncProgress.downloadedRecords +
                " records downloaded; total is calculated from downloaded pages"
              : firstSyncProgress?.totalsReady
      ? firstSyncProgress.downloadedRecords +
        " of " +
        firstSyncProgress.totalRecords +
        " records (" +
        firstSyncProgress.percent +
        "%)"
      : firstSyncStatus === "completed"
        ? "All initial records verified"
        : firstSyncStatus === "in_progress"
          ? "Total is calculated from downloaded pages; percentage appears when the total is known"
          : "No saved first-sync progress";
    const stockLedger = firstSync?.validationReport?.stockLedger;
    const validationSummary = firstSync?.validationReport
      ? "Validated " +
        firstSync.validationReport.checkedCount +
        " local records; " +
        firstSync.validationReport.orphanShoeSizes +
        " footwear link issue(s), " +
        firstSync.validationReport.orphanCustomerTransactions +
        " customer transaction link issue(s), and " +
        (stockLedger?.driftCount || 0) +
        " report-only stock-ledger variance(s)."
      : "";
    const firstSyncRows = Object.entries(firstSync?.entities || {})
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([store, checkpoints]) => {
          const initial = checkpoints.initial || {};
          const catchup = checkpoints.catchup || {};
          const total = Math.max(
            Number(initial.totalCount) || 0,
            Number(catchup.totalCount) || 0,
          );
          const downloaded = Math.min(
            total,
            Math.max(
              Number(initial.downloadedCount) || 0,
              Number(catchup.downloadedCount) || 0,
            ),
          );
          const status =
            firstSyncStatus === "completed"
              ? "Verified"
              : firstSync.currentEntity === store
                ? "Running · " + (firstSync.phase || "download")
                : total > 0 && downloaded >= total
                  ? "Downloaded; verification pending"
                  : total > 0
                    ? "Pending"
                    : "Total from download pages";
          const progress =
            total > 0 ? downloaded + " of " + total : "Total not known";
          return (
            "<tr><td>" +
            escape(store) +
            "</td><td>" +
            escape(status) +
            "</td><td>" +
            escape(progress) +
            "</td></tr>"
          );
      });
    firstSyncEl.innerHTML =
      '<p><strong>Status:</strong> ' +
      escape(firstSyncStatus) +
      '</p><p><strong>Stage:</strong> ' +
      escape(phase + currentEntity) +
      '</p><p><strong>Progress:</strong> ' +
      escape(firstSyncCount) +
      "</p>" +
      (validationSummary
        ? '<p><strong>Validation:</strong> ' +
          escape(validationSummary) +
          "</p>"
        : "") +
      (firstSyncRows.length
        ? '<div class="sync-manager-table-wrap"><table class="sync-manager-table"><thead><tr><th>Collection</th><th>Status</th><th>Records</th></tr></thead><tbody>' +
          firstSyncRows.join("") +
          "</tbody></table></div>"
        : "") +
      (firstSync?.error
        ? '<p class="sync-manager-error">' +
          escape(firstSync.error) +
          "</p>"
        : "");
  }

  const queueEl = document.getElementById("sync-manager-queue");
  if (queueEl) {
    const rows = Array.from(pendingByCollection.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(
        ([collection, counts]) =>
          "<tr><td>" +
          escape(collection) +
          "</td><td>" +
          (counts.pending + counts.processing + counts.blocked) +
          "</td><td>" +
          counts.pending +
          "</td><td>" +
          counts.processing +
          "</td><td>" +
          counts.blocked +
          "</td><td>" +
          (counts.nextAttemptAt ? escape(formatTime(counts.nextAttemptAt)) : "—") +
          "</td></tr>",
      );
    queueEl.innerHTML = rows.length
      ? '<div class="sync-manager-table-wrap"><table class="sync-manager-table"><thead><tr><th>Collection</th><th>Total</th><th>Waiting</th><th>Processing</th><th>Blocked</th><th>Next retry</th></tr></thead><tbody>' +
        rows.join("") +
        "</tbody></table></div>"
      : "<p>No outstanding queue operations.</p>";
  }

  const collectionsEl = document.getElementById("sync-manager-collections");
  if (collectionsEl) {
    const latestByCollection = new Map();
    for (const event of recentEvents) {
      if (!event.collection || latestByCollection.has(event.collection))
        continue;
      latestByCollection.set(event.collection, event);
    }
    const rows = Array.from(latestByCollection.entries())
      .sort(([left], [right]) => left.localeCompare(right))
      .map(
        ([collection, event]) =>
          "<tr><td>" +
          escape(collection) +
          "</td><td>" +
          escape(event.direction || event.stage || "local") +
          "</td><td>" +
          escape(event.status || "unknown") +
          "</td><td>" +
          escape(formatTime(event.timestamp)) +
          "</td><td>" +
          escape(event.errorCode || event.message || "—") +
          "</td></tr>",
      );
    collectionsEl.innerHTML = rows.length
      ? '<div class="sync-manager-table-wrap"><table class="sync-manager-table"><thead><tr><th>Collection</th><th>Direction</th><th>Latest result</th><th>Last activity</th><th>Latest detail</th></tr></thead><tbody>' +
        rows.join("") +
        "</tbody></table></div>"
      : "<p>No collection-level activity has been recorded on this device.</p>";
  }

  const failuresEl = document.getElementById("sync-manager-failures");
  if (failuresEl) {
    const rows = retainedFailures
      .slice()
      .sort((left, right) => (right.failedAt || 0) - (left.failedAt || 0))
      .map((failure) => {
        const retryability =
          failure.retryable === false
            ? "Permanent; review required"
            : failure.retryable === true
              ? "Retry limit reached"
              : "Retryability unknown";
        return (
          '<article class="sync-manager-failure"><div><strong>' +
          escape(failure.collection || "Unknown collection") +
          "</strong> · " +
          escape(failure.recordKey || "Unknown record") +
          "</div><div>Attempts: " +
          Number(failure.attempts || 0) +
          " · Category: " +
          escape(failure.errorCategory || "unknown") +
          " · Code: " +
          escape(failure.errorCode || "unknown") +
          " · " +
          escape(retryability) +
          " · Failed: " +
          escape(formatTime(failure.failedAt)) +
          "</div><p>" +
          escape(failure.lastError || "No error details were saved") +
          "</p>" +
          (failure.archiveError
            ? "<p>Dead-letter store unavailable: " +
              escape(failure.archiveError) +
              ". The operation remains retained in the sync queue.</p>"
            : "") +
          "</article>"
        );
      });
    failuresEl.innerHTML = rows.length
      ? rows.join("")
      : "<p>No failed operations are retained.</p>";
  }

  const deviceEl = document.getElementById("sync-manager-device");
  if (deviceEl) {
    deviceEl.innerHTML =
      "<p><strong>This browser profile:</strong> " +
      escape(_syncClient()) +
      "</p><p><strong>Last seen:</strong> " +
      escape(formatTime(deviceHealth?.lastSeenAt)) +
      "</p><p><strong>Last sync status:</strong> " +
      escape(deviceHealth?.lastSyncStatus || "Not recorded") +
      "</p><p><strong>Last successful sync:</strong> " +
      escape(
        formatTime(
          deviceHealth?.lastSuccessfulSyncAt || lastSuccessfulSession?.endedAt,
        ),
      ) +
      "</p>" +
      (deviceHealth?.lastSyncError
        ? "<p><strong>Last local error:</strong> " +
          escape(deviceHealth.lastSyncError.message || "Unknown error") +
          " · " +
          escape(formatTime(deviceHealth.lastSyncError.at)) +
          "</p>"
        : "") +
      "<p>Only this browser's local health is available. The project does not have a Firebase device registry, so other devices cannot be listed or health-checked.</p>";
  }

  const historyEl = document.getElementById("sync-manager-history");
  if (historyEl) {
    const formatDuration = (milliseconds) => {
      const seconds = Math.floor(Math.max(0, milliseconds || 0) / 1000);
      return seconds < 60
        ? seconds + "s"
        : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
    };
    const rows = recentSessions.map((session) => {
      const elapsed =
        session.durationMs ||
        (session.status === "in_progress"
          ? Date.now() - session.startedAt
          : 0);
      const parentStages = _syncParentStageStates(session);
      const completedParentStages = parentStages.filter(
        (stage) => stage.status === "completed",
      ).length;
      const skippedParentStages = parentStages.filter(
        (stage) => stage.status === "skipped",
      ).length;
      const currentParent =
        parentStages.find(
          (stage) =>
            [
              "running",
              "retrying",
              "failed",
              "interrupted",
              "blocked",
              "warning",
              "cancelled",
            ].includes(stage.status),
        ) ||
        (session.status === "completed"
          ? parentStages[parentStages.length - 1]
          : null);
      const currentStageDescription = [
        currentParent
          ? "Stage " +
            currentParent.stageNumber +
            " of " +
            currentParent.totalStages +
            " · " +
            currentParent.name
          : "",
        session.currentStageName ||
          session.lastStageName ||
          "No stage recorded",
      ]
        .filter(Boolean)
        .join(" — ");
      return (
        "<tr><td>" +
        escape(session.id) +
        "</td><td>" +
        escape(session.type) +
        "</td><td>" +
        escape(session.status) +
        "</td><td>" +
        escape(
          currentStageDescription,
        ) +
        "</td><td>" +
        completedParentStages +
        " of " +
        parentStages.length +
        " (" +
        skippedParentStages +
        " skipped)" +
        "</td><td>" +
        escape(formatTime(session.startedAt)) +
        "</td><td>" +
        escape(formatDuration(elapsed)) +
        "</td><td>" +
        Number(session.uploadedRecords || 0) +
        "</td><td>" +
        Number(session.downloadedRecords || 0) +
        "</td><td>" +
        Number(session.failedRecords || 0) +
        "</td></tr>"
      );
    });
    historyEl.innerHTML = rows.length
      ? '<div class="sync-manager-table-wrap"><table class="sync-manager-table"><thead><tr><th>Session ID</th><th>Type</th><th>Status</th><th>Current / last stage</th><th>Parent stages completed</th><th>Started</th><th>Duration</th><th>Uploaded</th><th>Downloaded</th><th>Failed</th></tr></thead><tbody>' +
        rows.join("") +
        "</tbody></table></div>"
      : "<p>No synchronization sessions have been recorded on this device.</p>";
  }

  const reconciliationEl = document.getElementById(
    "sync-manager-reconciliation",
  );
  if (reconciliationEl) {
    if (!latestReconciliation) {
      reconciliationEl.innerHTML =
        "<p>No stock reconciliation report has been recorded.</p>";
    } else {
      const { session, stage } = latestReconciliation;
      const report = stage.report;
      const findings = report.findings || [];
      const rows = findings
        .map(
          (finding) =>
            "<tr><td>" +
            escape(finding.code) +
            "</td><td>" +
            escape(finding.name) +
            "</td><td>" +
            escape(
              finding.localQty == null ? "Unavailable" : fmtN(finding.localQty),
            ) +
            "</td><td>" +
            escape(
              finding.cloudQty == null ? "Unavailable" : fmtN(finding.cloudQty),
            ) +
            "</td><td>" +
            escape(
              finding.localLedgerDelta == null
                ? "Unavailable"
                : fmtN(finding.localLedgerDelta),
            ) +
            "</td><td>" +
            escape(
              finding.cloudLedgerDelta == null
                ? "Unavailable"
                : fmtN(finding.cloudLedgerDelta),
            ) +
            "</td></tr>",
        )
        .join("");
      const generatedAt = formatTime(report.generatedAt || stage.completedAt);
      reconciliationEl.innerHTML =
        "<p><strong>Run:</strong> " +
        escape(session.id) +
        " · <strong>Generated:</strong> " +
        escape(generatedAt) +
        "</p><p>Checked " +
        Number(report.checkedItems || 0) +
        " items; " +
        Number(report.stockMismatches || 0) +
        " local/cloud stock mismatch(es); " +
        Number(report.localLedgerMismatches || 0) +
        " local and " +
        Number(report.cloudLedgerMismatches || 0) +
        " cloud ledger variance(s); " +
        Number(report.localNotComparable || 0) +
        " local and " +
        Number(report.cloudNotComparable || 0) +
        " cloud ledger comparison(s) unavailable; " +
        Number(report.onlyLocal || 0) +
        " local-only and " +
        Number(report.onlyCloud || 0) +
        " cloud-only item(s). Cloud reads: " +
        Number(report.cloudRecordCounts?.items || 0) +
        " items, " +
        Number(report.cloudRecordCounts?.shoe_sizes || 0) +
        " footwear sizes, " +
        Number(report.cloudRecordCounts?.stock_moves || 0) +
        " stock movements.</p><p>No inventory data was changed. Ledger comparisons are diagnostic; no stock authority or repair policy was applied.</p>" +
        (rows
          ? '<div class="sync-manager-table-wrap"><table class="sync-manager-table"><thead><tr><th>Code</th><th>Item</th><th>Local stock</th><th>Cloud stock</th><th>Local ledger variance</th><th>Cloud ledger variance</th></tr></thead><tbody>' +
            rows +
            "</tbody></table></div>"
          : "<p>No reportable discrepancies found.</p>") +
        (report.findingsTruncated
          ? "<p>Showing the first " +
            findings.length +
            " findings.</p>"
          : "");
    }
  }

  const eventsEl = document.getElementById("sync-manager-events");
  if (eventsEl) {
    const rows = recentEvents.map(
      (event) =>
        '<article class="sync-manager-failure"><div><strong>' +
        escape(event.type) +
        "</strong> · " +
        escape(event.status) +
        " · " +
        escape(event.direction || event.stage || "local") +
        "</div><div>" +
        escape(formatTime(event.timestamp)) +
        (event.collection
          ? " · " + escape(event.collection) + " / " + escape(event.recordKey)
          : "") +
        (event.errorCode
          ? " · " +
            escape(event.errorCategory) +
            " (" +
            escape(event.errorCode) +
            ")"
          : "") +
        "</div><p>" +
        escape(event.message) +
        "</p></article>",
    );
    eventsEl.innerHTML = rows.length
      ? rows.join("")
      : "<p>No synchronization activity has been recorded on this device.</p>";
  }
}
window.refreshSyncManagementPage = refreshSyncManagementPage;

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
  if (!sb) return;
  const ic = icon || "fa-check";
  sb.innerHTML = '<i class="fa-solid ' + ic + '"></i> ' + escapeHtml(label);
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
  if (!flow || !stdPricing || flow.contains(stdPricing)) return;
  const entryCard = flow.querySelector(".add-entry-card");
  if (entryCard) entryCard.appendChild(stdPricing);
  else flow.appendChild(stdPricing);
  stdPricing.style.removeProperty("display");
}

function showRestockView(meta) {
  const page = document.getElementById("page-add");
  const view = document.getElementById("restock-view");
  const flow = document.querySelector("#page-add .add-flow");
  if (page) page.classList.add("restock-mode");
  if (view) view.hidden = false;
  if (flow) {
    flow.querySelectorAll(".add-card").forEach((card) => {
      if (card.id !== "std-pricing-section") card.style.display = "none";
    });
    const shoePanel = document.getElementById("shoe-size-panel");
    if (shoePanel) shoePanel.style.display = "none";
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
    const stock = meta.stock != null ? meta.stock : null;
    stockEl.textContent = stock != null ? stock + (meta.stockUnit || "") : "-";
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
  const footer = document.getElementById("add-footer");
  const cancelBtn = document.getElementById("restock-cancel-btn");
  if (footer) footer.classList.add("has-cancel");
  if (cancelBtn) cancelBtn.hidden = false;
  const headerCancel = UI.el("cancel-edit-btn");
  if (headerCancel) headerCancel.style.display = "none";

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
  setTimeout(() => qtyEl?.focus(), 120);
}

function hideRestockView() {
  const page = document.getElementById("page-add");
  if (page) page.classList.remove("restock-mode");
  const view = document.getElementById("restock-view");
  if (view) view.hidden = true;
  _unmountRestockPricingSection();
  const flow = document.querySelector("#page-add .add-flow");
  if (flow) {
    flow.querySelectorAll(".add-card").forEach((card) => {
      if (card.id === "shoe-size-panel") return;
      card.style.display = "";
    });
  }
  const footer = document.getElementById("add-footer");
  const cancelBtn = document.getElementById("restock-cancel-btn");
  if (footer) footer.classList.remove("has-cancel");
  if (cancelBtn) cancelBtn.hidden = true;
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
  if (picker) {
    delete picker.dataset.generatedRange;
    picker.hidden = true;
  }
  const minInput = document.getElementById("shoe-add-size-range-min");
  const maxInput = document.getElementById("shoe-add-size-range-max");
  if (minInput) minInput.value = "0";
  if (maxInput) maxInput.value = "0";
  const modeShared = document.getElementById("mode-tab-shared");
  const modePerSize = document.getElementById("mode-tab-persize");
  if (modeShared) modeShared.classList.add("active");
  if (modePerSize) modePerSize.classList.remove("active");
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap) sharedWrap.style.display = "block";
  if (perSizeWrap) perSizeWrap.style.display = "none";
  const szGrid = UI.el("shoe-sizes-grid");
  const szWrap = UI.el("shoe-rows-wrap");
  const szInner = UI.el("sz-grid");
  if (szGrid) szGrid.style.display = "none";
  if (!_isFootwearAddFormActive() && szWrap) szWrap.style.display = "none";
  if (szInner) szInner.innerHTML = "";
  const sum = UI.el("shoe-selected-summary");
  if (sum) sum.innerHTML = "";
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

function renderTypeChips() {
  const chipContainers = document.querySelectorAll(
    "#page-list [data-stocklist-chips]",
  );
  chipContainers.forEach((chips) => {
    chips.innerHTML = "";
    chips.id = "inventory-type-filters";
    chips.hidden = !_inventoryFiltersOpen;

    const options = [
      { name: "all", label: "All items" },
      ...(Array.isArray(types)
        ? types
            .filter(
              (type) =>
                type &&
                type.active !== false &&
                typeof type.name === "string" &&
                type.name.trim() &&
                type.name.toLowerCase() !== "all",
            )
            .map((type) => ({ name: type.name, label: type.name }))
        : []),
    ];

    options.forEach(({ name, label }) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.classList.toggle("active", activeTypeFilter === name);
      chip.textContent = label;
      chip.addEventListener("click", () => setTypeFilter(name, chip));
      chips.appendChild(chip);
    });
  });
  const toggle = document.querySelector(".inventory-filter-toggle");
  if (toggle) {
    toggle.setAttribute("aria-expanded", String(_inventoryFiltersOpen));
    toggle.classList.toggle("is-active", activeTypeFilter !== "all");
  }
}

function toggleInventoryFilters() {
  _inventoryFiltersOpen = !_inventoryFiltersOpen;
  renderTypeChips();
}

function setTypeFilter(name, el) {
  activeTypeFilter = name || "all";
  if (typeof _inventoryPage !== "undefined") _inventoryPage = 1;
  document
    .querySelectorAll("#page-list [data-stocklist-chips] .chip")
    .forEach((c) => c.classList.remove("active"));
  if (el) el.classList.add("active");
  renderList();
}

window.toggleInventoryFilters = toggleInventoryFilters;
window.setTypeFilter = setTypeFilter;

async function renderCategorySettings() {
  try {
    types = await dbAll("types");
    await normalizeTypeRecords();
    renderAllTypeDropdowns();
    renderShoeSizeRangeSettings();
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

function renderShoeSizeRangeSettings() {
  const range = getShoeSizeRange();
  const minInput = document.getElementById("shoe-size-range-min");
  const maxInput = document.getElementById("shoe-size-range-max");
  if (minInput) minInput.value = String(range.min);
  if (maxInput) maxInput.value = String(range.max);
}

function generateShoeSizeRange(minValue, maxValue, generatedFromForm = false) {
  const min = Number(
    minValue ?? document.getElementById("shoe-size-range-min")?.value,
  );
  const max = Number(
    maxValue ?? document.getElementById("shoe-size-range-max")?.value,
  );
  if (
    !Number.isInteger(min) ||
    !Number.isInteger(max) ||
    min < 1 ||
    max > 60 ||
    min > max
  ) {
    toast(
      min > max
        ? "Maximum size must be greater than or equal to minimum size"
        : "Enter a valid shoe size range from 1 to 60",
      "err",
    );
    return false;
  }
  try {
    localStorage.setItem(
      KEY_SHOE_GROUPS,
      JSON.stringify({ version: 3, min, max }),
    );
  } catch (e) {
    console.error("[generateShoeSizeRange] Could not save shoe size range", e);
    toast("Could not save shoe size range", "err");
    return false;
  }
  const settingsMinInput = document.getElementById("shoe-size-range-min");
  const settingsMaxInput = document.getElementById("shoe-size-range-max");
  if (settingsMinInput) settingsMinInput.value = String(min);
  if (settingsMaxInput) settingsMaxInput.value = String(max);
  const picker = document.getElementById("shoe-size-picker");
  if (generatedFromForm && picker) {
    picker.dataset.generatedRange = min + "-" + max;
    picker.hidden = false;
  }
  for (const size of _shoeState.sizes) {
    if (size < min || size > max) _shoeState.sizes.delete(size);
  }
  renderShoeSizeButtons();
  renderShoeRows();
  renderShoeSummary();
  updateShoeCollectiveSummary();
  showShoePricingPanel();
  toast("Generated shoe sizes " + min + " to " + max, "ok");
  return true;
}
window.generateShoeSizeRange = generateShoeSizeRange;

function invalidateShoeSizeRange() {
  const picker = document.getElementById("shoe-size-picker");
  if (picker) {
    delete picker.dataset.generatedRange;
    picker.hidden = true;
  }
  _shoeState.sizes.clear();
  renderShoeRows();
  renderShoeSizeButtons();
  renderShoeSummary();
  showShoePricingPanel();
}
window.invalidateShoeSizeRange = invalidateShoeSizeRange;

function generateShoeSizesFromForm() {
  const min = document.getElementById("shoe-add-size-range-min")?.value;
  const max = document.getElementById("shoe-add-size-range-max")?.value;
  generateShoeSizeRange(min, max, true);
}
window.generateShoeSizesFromForm = generateShoeSizesFromForm;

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
  document.querySelectorAll("[data-stocklist-search]").forEach((search) => {
    search.value = "";
  });
  document
    .querySelectorAll("[data-stocklist-search-clear]")
    .forEach((clearSearch) => {
      clearSearch.style.display = "none";
    });
}

async function saveItem() {
  _overlay.show("Saving...");
  try {
    // Use hidden input; fall back to JS variable if input got cleared unexpectedly
    const editIdRaw =
      UI.el("edit-id")?.value || (_editingItemId ? String(_editingItemId) : "");

    // SHOE SIZE EDIT
    // SHOE SIZE RESTOCK - adds qty to existing, never replaces
    if (editIdRaw && editIdRaw.startsWith("shoe_restock_")) {
      const parts = editIdRaw.replace("shoe_restock_", "").split("_");
      const itemId = parseInt(parts[0]);
      const size = parseInt(parts[1]);
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec = allSz.find((s) => s.size === size);
      if (!sizeRec) {
        toast("Size record not found", "err");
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
      const newQty = (sizeRec.qty || 0) + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      sizeRec.qty = newQty;
      sizeRec.buyPrice = nextBuy;
      sizeRec.sellPrice = nextSell;
      sizeRec.profit = nextSell - nextBuy;
      sizeRec.updatedAt = new Date().toISOString();
      await dbPut("shoe_sizes", sizeRec);
      await appendStockMove({
        itemId: item?.id || sizeRec.itemId,
        sizeId: sizeRec.id,
        delta: addQty,
        reason: "receive",
        refId: `restock:${item?.id || sizeRec.itemId}:${sizeRec.id}`,
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncShoeSize(sizeRec);
      if (item) {
        const updSz = await getShoeSizes(item.code);
        item.qty = updSz.reduce((t, s) => t + s.qty, 0);
        item.buyPrice = nextBuy;
        item.sellPrice = nextSell;
        item.profit = nextSell - nextBuy;
        item.updatedAt = new Date().toISOString();
        item.updatedBy = currentUser ? currentUser.username : "system";
        await dbPut("items", item);
        fbSyncItem(item);
      }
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
      scheduleSync();
      toast("\U0001f4e6 Size " + size + ": +" + addQty + " to " + newQty, "ok");
      showPage("list");
      return;
    }

    if (editIdRaw && editIdRaw.startsWith("shoe_edit_")) {
      const parts = editIdRaw.replace("shoe_edit_", "").split("_");
      const itemId = parseInt(parts[0]);
      const size = parseInt(parts[1]);
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec = allSz.find((s) => s.size === size);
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
      sizeRec.buyPrice = buy;
      sizeRec.sellPrice = sell;
      sizeRec.profit = sell - buy;
      sizeRec.updatedAt = new Date().toISOString();
      await dbPut("shoe_sizes", sizeRec);
      if (qty !== previousQty) {
        await appendStockMove({
          itemId: item?.id || sizeRec.itemId,
          sizeId: sizeRec.id,
          delta: qty - previousQty,
          reason: "adjust",
          refId: `edit:${item?.id || sizeRec.itemId}:${sizeRec.id}:${sizeRec.updatedAt}`,
          actor: currentUser ? currentUser.username : "system",
        });
      }
      if (item) {
        const updSz = await getShoeSizes(item.code);
        item.qty = updSz.reduce((t, s) => t + s.qty, 0);
        item.buyPrice = buy;
        item.sellPrice = sell;
        item.updatedAt = new Date().toISOString();
        item.updatedBy = currentUser ? currentUser.username : "system";
        await dbPut("items", item);
        fbSyncItem(item);
      }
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
      const newQty = existing.qty + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      existing.qty = newQty;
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

    // Footwear stock is stored on the selected shoe sizes.
    if (isFootwearType(type) && !editIdRaw && !isRecord) {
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
      showPage("list");
      toast("" + savedCount + " shoe size(s) saved!", "ok");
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
    // Record Only: buy price is the one mandatory pricing field
    if (isRecord && (!buy || buy <= 0))
      return Validate.fail("Buy price is required for Record items", "f-buy");
    if (
      !Validate.moneyOptional(buyRaw === "" ? null : buy, "f-buy", "Buy price")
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
    if (buy > 0 && sell > 0 && sell < buy) {
      return Validate.fail(
        "Selling price (" +
          fmt(sell) +
          ") cannot be less than buying price (" +
          fmt(buy) +
          ")",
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
      await dbPut("items", saved);
      if (!isRecord && qty !== previousQty) {
        await appendStockMove({
          itemId: saved.id,
          delta: qty - previousQty,
          reason: "adjust",
          refId: `edit:${saved.id}:${saved.updatedAt}`,
          actor: currentUser ? currentUser.username : "system",
        });
      }
      if (_addFormPhotoData) await setItemPhoto(saved.id, _addFormPhotoData);
      fbSyncItem(saved);
      await _backfillSalesForItem(saved); // keep itemId in sync with any code changes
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
        renderList();
        showPage("list");
        return;
      }
      item.dedupKey = _itemNaturalKey(item);
      item.fbId = stableItemFbId(item);
      const newId = await dbAdd("items", item);
      item.id = newId;
      await appendStockMove({
        itemId: newId,
        delta: qty,
        reason: "receive",
        refId: `initial:${newId}`,
        actor: currentUser ? currentUser.username : "system",
      });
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
      showPage("list");
      showSplash(name, sell, profit);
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
  UI.el("f-size").value = "";
  UI.el("f-qty").value = "";
  UI.el("f-buy").value = "";
  UI.el("f-sell").value = "";
  const _fSellMin = UI.el("f-sell-min");
  if (_fSellMin) _fSellMin.value = "";
  const pp = UI.el("profit-preview");
  if (pp) pp.style.display = "none";
  setSaveBtnLabel("Save");
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.textContent = "";
    ml.hidden = true;
  }
  setAddFormSubtitle();
  const ce = UI.el("cancel-edit-btn");
  if (ce) ce.style.display = "none";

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
}

// Code autocomplete helpers
let _codeDropdownActive = false;
let _editOriginItemId = null;
let _editingItemId = null; // tracks current edit ID reliably (backup to hidden input)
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
  const grid = UI.el("sz-grid");
  if (grid) grid.innerHTML = "";
  const records = await getShoeSizes(code);
  if (!records.length) return;

  records.forEach((sz) => _shoeState.sizes.add(sz.size));
  renderShoeSizeButtons();

  const szWrap = UI.el("shoe-rows-wrap");
  if (szWrap)
    szWrap.style.display = _shoeState.sizes.size > 0 ? "block" : "none";
  renderShoeSizeButtons();
  renderShoeSummary();
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}

// ── Restock an existing footwear collection - only missing/out-of-stock
// sizes are selectable. Sizes already carrying stock (qty > 0) are locked.
async function preloadShoeSizesForRestock(code) {
  _shoeState.reset();
  const records = await getShoeSizes(code);
  records
    .filter((r) => (r.qty || 0) > 0)
    .forEach((r) => _shoeState.lockedSizes.add(Number(r.size)));
  const grid = UI.el("sz-grid");
  if (grid) grid.innerHTML = "";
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
    UI.el("cancel-edit-btn").style.display = "block";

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
  showPage("list");
}

// ===== RENDER LIST =====
async function renderList() {
  allItems = await dbAll("items");
  const search = (
    document.querySelector("[data-stocklist-search]")?.value || ""
  ).toLowerCase();
  renderTypeChips();

  // Filter — if there's a query, rank by match score; otherwise sort by recency
  const filtered = allItems
    .filter((item) => {
      const matchSearch = !search || _gscScore(item, search) > 0;
      const matchType = itemMatchesTypeFilter(item, activeTypeFilter);
      return matchSearch && matchType;
    })
    .sort((a, b) => {
      if (search) return _gscScore(b, search) - _gscScore(a, search);
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  updateHeader();
  const stockListCount = UI.el("stock-list-count");
  if (stockListCount)
    stockListCount.textContent =
      filtered.length + " of " + allItems.length + " items";

  const lists = document.querySelectorAll("[data-stocklist-items]");
  if (!lists.length) return;

  if (!filtered.length) {
    const hasNoItems =
      allItems.length === 0 && !search && activeTypeFilter === "all";
    const emptyMarkup = hasNoItems
      ? `<div class="inventory-empty-state inventory-empty-first">
          <div class="inventory-empty-art" aria-hidden="true">
            <svg viewBox="0 0 300 190" preserveAspectRatio="none" focusable="false">
              <ellipse cx="150" cy="170" rx="120" ry="10" fill="#c7f1dc"/>
              <g fill="#b9efda" opacity=".62">
                <path d="M48 137h34v23H48zM56 116h18v21H56zM82 144h28v16H82z"/>
                <path d="M218 139h36v21h-36zM224 113h20v26h-20zM192 147h25v13h-25z"/>
              </g>
              <path d="m105 87 46 19v56l-44-21z" fill="#55df55"/>
              <path d="m151 106 48-19-3 54-45 21z" fill="#00a956"/>
              <path d="m105 87 25-29 21 17v31z" fill="#8fe96b"/>
              <path d="m151 106V75l25-17 23 29z" fill="#39c961"/>
              <path d="m130 87 21-12 25 12-25 18z" fill="#148745"/>
              <path d="m105 87 46 19-21 26-53-24z" fill="#a9fa7a"/>
              <path d="m151 106 48-19 29 21-51 26z" fill="#71e752"/>
              <path d="M150 41V24M122 49l-12-14M179 49l12-14" fill="none" stroke="#00b65a" stroke-linecap="round" stroke-width="5"/>
            </svg>
          </div>
          <h2>No items to display</h2>
          <p>Add items manually or use the Import option to load your stock.</p>
        </div>`
      : `<div class="inventory-empty-state inventory-empty-no-match">
          <div class="inventory-empty-art" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h2>No matching products</h2>
          <p>Try another search.</p>
        </div>`;
    lists.forEach((list) => {
      list.innerHTML = emptyMarkup;
    });
    renderStockMonitorSummary();
    return;
  }

  // Sales index for profit display
  const allSales = await dbAll("sales");
  const salesByItem = {};
  const salesBySize = {}; // for shoe sizes: key = "CODE_size"
  allSales.forEach((s) => {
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
  const ledgerSizeQty = new Map(
    await Promise.all(
      allSizes.map(async (size) => [
        size.id,
        await readableStockQty(size, size.id),
      ]),
    ),
  );
  const ledgerItemQty = new Map(
    await Promise.all(
      filtered.map(async (item) => [item.id, await displayStockQty(item)]),
    ),
  );

  const cards = [];

  // Pre-build sub-category type groups (non-shoe items whose type has a parentId)
  const _typeGroupMap = {};
  const _seenTypeGroups = new Set();
  const _groupedItemIds = new Set();
  for (const _gi of filtered) {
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

  for (const item of filtered) {
    const t = getTypeObj(item.type);

    if (item.isShoe) {
      // ── SHOE ITEM - one card per SIZE ─────────────────────────────
      const sizes = allSizes
        .filter((s) => s.itemCode === item.code)
        .sort((a, b) => a.size - b.size);

      if (!sizes.length) {
        // Shoe parent with no sizes yet - show placeholder
        cards.push(`
          <div class="item-card item-card-shoe-header" onclick="openSheet(${item.id})">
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
          s + (sz.buyPrice || item.buyPrice || item.buy || 0) * (sz.qty || 0),
        0,
      );
      let _grpRevenue = 0;
      allSales
        .filter((s) => s.itemCode === item.code)
        .forEach((s) => {
          _grpRevenue += s.revenue || 0;
        });
      const allOut = sizes.every((sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0);
      const hasOut = sizes.some((sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0);
      const isExpanded =
        search.length > 0 ||
        (_expandedShoeGroups && _expandedShoeGroups.has(item.code));

      cards.push(`
        <div class="shoe-group-header" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${t.color || "#1e3a5f"};">${t.emoji}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(item.code)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <span class="shoe-group-name">${escapeHtml(item.name || "")}</span>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${groupTotalPcs} pcs</span><span>Sold ${groupSoldPcs}</span>
              <span>${fmt(groupBuyCost)}</span><span style="color:var(--accent2);">${fmt(_grpRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <button type="button" class="shoe-group-restock-btn" title="Restock - add missing or out-of-stock sizes"
                    onclick="event.stopPropagation();openShoeCollectionRestock('${escapeHtml(item.code)}')">
              <i class="fa-solid fa-plus"></i>
            </button>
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
          const isOut = availableQty <= 0;
          const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
          const stockColor = isOut
            ? "tag-red"
            : isLow
              ? "tag-amber"
              : "tag-green";
          const stockLabel = isOut ? "Out" : availableQty + " pcs";
          const soldQty = salesBySize[item.code + "_" + sz.size] || 0;
          cards.push(`
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" onclick="openShoeSizeCard('${escapeHtml(item.code)}',${sz.size})">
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
          <div class="item-card" onclick="openSheet(${item.id})">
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
        <div class="shoe-group-header" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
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
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" onclick="openSheet(${item.id})">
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
            <div class="item-card type-group-child-row${ciQty <= 0 ? " shoe-out-card" : ""}" onclick="openSheet(${ci.id})">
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
        <div class="item-card item-card-compact${isRec ? " item-card-record" : availableQty <= 0 ? " shoe-out-card" : ""}" onclick="openSheet(${item.id})">
          <div class="item-top">
            <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
            <div class="item-body">
              <div class="ic-row1">
                <span class="ic-code">${escapeHtml(item.code)}${item.variant || item.size ? " · " + escapeHtml(item.variant || item.size) : ""}</span>
                <span class="ic-name">${escapeHtml(item.name || "")}</span>
              </div>
              <div class="ic-row2">
                <span class="ic-type">${escapeHtml(item.type)}</span>
                ${isRec ? '<span class="ic-badge ic-badge-rec">RECORD</span>' : ""}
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

  lists.forEach((list) => {
    list.style.border = "";
    list.innerHTML = cards.join("");
  });
  renderStockMonitorSummary();
}

async function getStockMonitorRows() {
  const items = await dbAll("items");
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
  setTimeout(() => {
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
        stock: existing.qty || 0,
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

// Open a dedicated size detail sheet from the stock list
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

  const allSz = await getShoeSizes(itemCode);
  const sizeRec = allSz.find((s) => s.size === size);
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }

  const price = sizeRec.sellPrice || item.sellPrice || 0;
  const buy = sizeRec.buyPrice || item.buyPrice || 0;
  const profit = price - buy;
  const availableQty = await readableStockQty(sizeRec, sizeRec.id);
  const isOut = availableQty <= 0;
  const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
  const stockCol = isOut ? "var(--red)" : isLow ? "#d97706" : "var(--green)";
  const stockLbl = isOut ? "Out of stock" : availableQty + " pcs in stock";

  let sheet = document.getElementById("shoe-size-action-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "shoe-size-action-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML =
      '<div class="sheet detail-sheet-unified" id="shoe-size-action-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeShoeSizeActions();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("shoe-size-action-inner");
  inner.innerHTML = `
    <div class="sheet-handle"></div>
    <button type="button" class="detail-sheet-close" onclick="closeShoeSizeActions()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
    <div class="detail-sheet-hero">
      <div class="shoe-size-badge ${isOut ? "out" : isLow ? "low" : ""}" style="width:56px;height:56px;font-size:24px;">${size}</div>
      <div class="detail-sheet-hero-text">
        <div class="detail-sheet-title">${escapeHtml(item.name || item.code)}</div>
        <div class="detail-sheet-sub">${escapeHtml(item.code)} - Size ${size}</div>
        <div class="detail-sheet-stock" style="color:${stockCol};">${stockLbl}</div>
      </div>
    </div>
    <div id="sh-price-cols" style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:6px;margin:0 12px 10px;">
      <div class="sh-stat-box"><div class="sh-stat-lbl">Buying</div><div class="sh-stat-val muted">${fmt(buy)}</div></div>
      <div class="sh-stat-box"><div class="sh-stat-lbl">Selling</div><div class="sh-stat-val accent2">${fmt(price)}</div></div>
      <div class="sh-stat-box accent-bg"><div class="sh-stat-lbl">Profit</div><div class="sh-stat-val ${profit > 0 ? "green" : "muted"}">${fmt(profit)}</div></div>
      <div class="sh-stat-box"><div class="sh-stat-lbl">Stock</div><div class="sh-stat-val accent">${availableQty} pcs</div></div>
    </div>
    <div class="detail-action-row">
      <button type="button" class="btn-del detail-action-btn" onclick="closeShoeSizeActions();openSheet(${item.id})">
        <i class="fa-solid fa-box"></i> Product
      </button>
      <button type="button" class="detail-action-btn detail-action-restock" onclick="closeShoeSizeActions();openShoeSizeRestock(${item.id},${size})">
        <i class="fa-solid fa-boxes-stacked"></i> Restock
      </button>
    </div>
    <div class="detail-sell-wrap">
      ${
        !isOut
          ? `<button type="button" class="detail-sell-btn" onclick="closeShoeSizeActions();closeSheet();openSellShoeModal(${item.id},${size})">SELL - Size ${size}</button>`
          : `<div class="detail-sell-muted">Out of stock - restock first</div>`
      }
    </div>
    <div style="padding:0 12px 16px;text-align:center;">
      <button type="button" class="detail-link-btn" onclick="closeShoeSizeActions();openShoeSizeEdit(${item.id},${size})">Edit prices</button>
    </div>`;

  sheet.classList.add("open");
}
window.openShoeSizeCard = openShoeSizeCard;

// ===== DETAIL SHEET =====

async function renderShoeDetailGrid(item) {
  const wrap = document.getElementById("sh-shoe-sizes");
  if (!wrap || !item) return;

  const sizes = (await getShoeSizes(item.code))
    .filter((s) => Number.isFinite(Number(s.size)))
    .sort((a, b) => Number(a.size) - Number(b.size));

  if (!sizes.length) {
    wrap.style.display = "none";
    return;
  }

  const quantities = await Promise.all(
    sizes.map((size) => readableStockQty(size, size.id)),
  );

  wrap.style.display = "block";
  wrap.innerHTML =
    '<div class="sh-detail-size-grid">' +
    sizes
      .map((s, index) => {
        const n = Number(s.size);
        const selected = _selectedShoeSizes.has(n);
        const quantity = quantities[index];
        const state =
          quantity <= 0 ? " out" : quantity <= LOW_STOCK_LEVEL ? " low" : "";
        return (
          '<button type="button" class="sh-detail-size-btn' +
          state +
          (selected ? " selected" : "") +
          '"' +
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
  item.qty = fresh.reduce((t, s) => t + (s.qty || 0), 0);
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

async function openSheet(id) {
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
  if (!item) return;
  const t = getTypeObj(item.type);
  const sales = await dbAll("sales");
  const itemSales = sales.filter((s) => s.itemId === id);
  const soldQty = itemSales.reduce((a, s) => a + s.qty, 0);
  const revenue = itemSales.reduce((a, s) => a + s.revenue, 0);
  const profitMade = itemSales.reduce((a, s) => a + s.profit, 0);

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
  set("sh-code", item.code + (item.size ? " - " + item.size : ""));
  set("sh-type", item.type);
  const incompleteBadge = document.getElementById("sh-incomplete-badge");
  if (incompleteBadge)
    incompleteBadge.style.display = item.incomplete ? "inline-block" : "none";
  const tbadge = document.getElementById("sh-type-badge");
  if (tbadge) tbadge.textContent = t.emoji + " " + item.type;
  set("sh-size", item.size || "-");
  set("sh-buy", fmt(item.buyPrice || item.buy || 0));
  set("sh-sell", fmt(item.sellPrice || item.sell || 0));
  set("sh-profit", fmt(item.profit));
  set("sh-qty", item.qty + " pcs");
  set("sh-code-large", item.code + (item.size ? " - " + item.size : ""));

  // ── SHOE ITEMS - load fresh sizes, show size grid ─────────────
  const priceCols = document.getElementById("sh-price-cols");
  if (priceCols) priceCols.style.display = "grid";
  const sizeSec = document.getElementById("sh-shoe-sizes");
  const sizebar = document.getElementById("sh-selected-size-bar");
  _selectedShoeSize = null; // reset selection
  _selectedShoeSizes = new Set();

  if (item.isShoe) {
    const freshSizes = await getShoeSizes(item.code);
    const sizeQtys = await Promise.all(
      freshSizes.map((size) => readableStockQty(size, size.id)),
    );
    const totalQty = sizeQtys.reduce((total, qty) => total + qty, 0);
    item.qty = totalQty;
    // Show shoe buy/sell from defaults
    set("sh-buy", fmt(item.buyPrice || item.defaultBuy || 0));
    set("sh-sell", fmt(item.sellPrice || item.defaultSell || 0));
    set("sh-qty", totalQty + " pcs");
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
  if (item.qty <= 0 && !item.isShoe && !item.isRecord) {
    if (outBadge) outBadge.style.display = "block";
    if (sellBtn) {
      sellBtn.disabled = true;
      sellBtn.style.opacity = "0.4";
      sellBtn.style.cursor = "not-allowed";
      sellBtn.textContent = "OUT OF STOCK";
    }
  } else {
    if (outBadge) outBadge.style.display = "none";
    if (sellBtn) {
      sellBtn.disabled = false;
      sellBtn.style.opacity = "1";
      sellBtn.style.cursor = "pointer";
      sellBtn.textContent = item.isShoe ? "SELECT SIZE & SELL" : "SELL";
    }
  }
  set("sh-total", fmt((item.buyPrice || item.buy || 0) * (item.qty || 0)));
  set("sh-sold", soldQty);
  set("sh-revenue", fmt(revenue));
  set("sh-profit-made", fmt(profitMade));

  showPage("item-detail");

  const restockPanel = document.getElementById("restock-panel");
  if (restockPanel) restockPanel.style.display = "none";
  updateDetailRestockBtnLabel();

  const shSellBtn = document.getElementById("sh-sell-btn");
  const delBtn = document.querySelector("#detail-sheet .btn-del");
  const editBtn = document.querySelector("#detail-sheet .btn-edit");
  if (editBtn)
    editBtn.textContent = item.incomplete ? "Complete details" : "Edit";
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
    const showRestock = !item.isShoe;
    restockBtn.style.display = showRestock ? "" : "none";
    restockBtn.style.opacity = showRestock ? "1" : "0";
    restockBtn.style.pointerEvents = showRestock ? "auto" : "none";
  }
  if (actionRow) {
    actionRow.style.display = "";
    actionRow.style.justifyContent = item.isShoe
      ? "flex-start"
      : "space-between";
  }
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

async function deleteItem() {
  try {
    const toDelete = await dbGet("items", currentDetailId);
    if (!toDelete) {
      toast("Item not found", "err");
      return;
    }
    const stockMoves = await _stockMovesForItem(toDelete.id);
    if (stockMoves.length) {
      toast(
        "This item has stock-movement history and cannot be deleted. Keep it in inventory and set its quantity to zero instead.",
        "err",
      );
      return;
    }
    // Warn if item has sales history
    const allSales = await dbAll("sales");
    const itemSales = allSales.filter(
      (s) => s.itemId === currentDetailId || s.itemCode === toDelete.code,
    );
    let msg = 'Delete "' + (toDelete.name || toDelete.code) + '"?';
    if (itemSales.length > 0)
      msg +=
        "\n\nWarning: This item has " +
        itemSales.length +
        " sale record(s). The sales history will remain but the item cannot be restocked.";
    if (!confirm(msg)) return;
    if (toDelete.isShoe) {
      const sizes = await getShoeSizes(toDelete.code);
      for (const sz of sizes) {
        await cascadeDeleteRecord("shoe_sizes", sz.id, sz);
      }
    }
    await cascadeDeleteRecord("items", currentDetailId, toDelete);
    await removeItemPhoto(currentDetailId);
    currentDetailId = null;
    _selectedShoeSize = null;
    closeSheet();
    allItems = await dbAll("items");
    await renderList();
    await renderDashboard();
    await renderSummary();
    updateHeader();
    toast("Item deleted successfully", "ok");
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
      const size = _selectedShoeSize;
      if (!size) {
        toast("Warning: Select a size first before editing", "err");
        setTimeout(() => openSheet(item.id), 100);
        return;
      }
      const sizes = await getShoeSizes(item.code);
      const sizeRec = sizes.find((s) => s.size === size);
      if (!sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      _editingItemId = null; // shoe edits use shoe_edit_ prefix, not _editingItemId
      UI.el("edit-id").value = "shoe_edit_" + item.id + "_" + size;
      setAddFormType(item.type || "", { skipTypeChange: true });
      renderItemUnitOptions(item.unit || "");
      setItemMode(!!item.isRecord);
      UI.el("f-code").value = item.code || "";
      UI.el("f-name").value = item.name || "";
      UI.el("f-size").value = size;
      UI.el("f-qty").value = sizeRec.qty ?? "";
      UI.el("f-buy").value = sizeRec.buyPrice || item.defaultBuy || "";
      UI.el("f-sell").value = sizeRec.sellPrice || item.defaultSell || "";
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
      UI.el("cancel-edit-btn").style.display = "block";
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
    setAddTypeLocked(!item.incomplete);
    setSaveBtnLabel("Save changes");
    const _ml2 = UI.el("form-mode-label");
    if (_ml2) {
      _ml2.hidden = false;
      _ml2.textContent = "Edit - " + (item.name || item.code);
    }
    UI.el("cancel-edit-btn").style.display = "block";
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
  const iconClass =
    lbl === "Current business day"
      ? icon === "Open"
        ? "fa-calendar-check"
        : icon === "Locked"
          ? "fa-calendar-xmark"
          : "fa-calendar-day"
      : {
          "Items sold for this period": "fa-boxes-stacked",
          "Sale lines": "fa-receipt",
          Wishlist: "fa-heart",
          "Needs attention": "fa-triangle-exclamation",
          "Business pool": "fa-coins",
        }[lbl] ||
        (lbl.endsWith(" revenue") ? "fa-chart-line" : "fa-chart-column");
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
    '<div class="dash-widget"><div class="dash-widgetimg"><span><i class="fa-solid ' +
    iconClass +
    '" aria-hidden="true"></i></span></div><div class="dash-widgetcontent"><h5 class="dash-sum-card-val"' +
    toneStyle +
    ">" +
    val +
    "</h5>" +
    '<h6 class="dash-sum-card-lbl">' +
    lbl +
    "</h6>" +
    (note ? '<p class="dash-sum-card-note">' + note + "</p>" : "") +
    "</div></div></div>"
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
    today,
    todayDashSales,
    todayDashProf,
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
  const dayNote =
    _dashPeriod === "today" && todayDashSales.length
      ? fmtN(todayDashSales.length) +
        " sale line" +
        (todayDashSales.length === 1 ? "" : "s") +
        " - " +
        fmt(todayDashProf) +
        " profit today"
      : dayLabel;

  const prevRange = _dashPrevDateRange();
  const prevSales = _filterSalesByRange(allSales, prevRange);
  const prevRev = prevSales.reduce((s, x) => s + (x.revenue || 0), 0);
  let trendNote = "";
  if (_dashPeriod !== "all" && prevRev > 0) {
    const chg = ((totalRevenue - prevRev) / prevRev) * 100;
    trendNote =
      chg >= 0
        ? "↑ " + chg.toFixed(0) + "% vs prior period"
        : "↓ " + Math.abs(chg).toFixed(0) + "% vs prior period";
  } else if (_dashPeriod !== "all" && totalRevenue > 0 && prevRev === 0) {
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
        text:
          fmtN(totalSalesCount) +
          " sale line" +
          (totalSalesCount === 1 ? "" : "s") +
          " · " +
          fmt(totalRevenue),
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
      "",
      fmtN(totalPiecesSold),
      "Items sold for this period",
      null,
      null,
      "itemsSold",
    ),
  );
  cards.push(
    _dashSumCard(
      "",
      fmt(totalRevenue),
      periodLbl + " revenue",
      trendNote ||
        fmt(totalProfitEarned) + " profit - " + margin.toFixed(1) + "% margin",
      totalProfitEarned >= 0 ? "var(--green)" : "var(--red)",
    ),
  );
  cards.push(
    _dashSumCard(
      "",
      fmtN(totalSalesCount),
      "Sale lines",
      totalSalesCount
        ? "Avg " + fmt(totalRevenue / totalSalesCount) + " per line"
        : "No sales in period",
    ),
  );
  cards.push(
    _dashSumCard(
      dayOpen ? "Open" : activeDay ? "Locked" : "Paused",
      dayOpen ? "Open" : activeDay ? activeDay.status : "-",
      "Current business day",
      dayNote,
    ),
  );
  if (wishCount > 0) {
    cards.push(
      _dashSumCard(
        "",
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
        "",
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
        "",
        fmt(money.businessPool),
        "Business pool",
        "Profit " +
          fmt(money.salesProfit) +
          " - cost out " +
          fmt(money.salesCostOut),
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
  const allSales = await dbAll("sales");
  const range = _dashDateRange();
  const today = todayDateStr();

  const sales = _filterSalesByRange(allSales, range);

  const totalItems = allItems.length;

  const totalRevenue = sales.reduce((s, x) => s + (x.revenue || 0), 0);
  const totalProfitEarned = sales.reduce((s, x) => s + (x.profit || 0), 0);
  const totalPiecesSold = sales.reduce((s, x) => s + (x.qty || 0), 0);
  const totalSalesCount = sales.length;
  const margin =
    totalRevenue > 0 ? (totalProfitEarned / totalRevenue) * 100 : 0;
  const avgSale = totalSalesCount > 0 ? totalRevenue / totalSalesCount : 0;

  const itemQuantities = await Promise.all(
    allItems.map((item) => displayStockQty(item)),
  );
  const outStk = allItems.filter(
    (item, index) => !item.isRecord && itemQuantities[index] <= 0,
  );
  const lowStk = allItems.filter(
    (item, index) =>
      !item.isRecord &&
      itemQuantities[index] > 0 &&
      itemQuantities[index] <= LOW_STOCK_LEVEL,
  );
  const todayDashSales = allSales.filter(
    (s) => (s.businessDate || (s.date || "").split("T")[0]) === today,
  );
  const todayDashProf = todayDashSales.reduce((s, x) => s + (x.profit || 0), 0);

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
    today,
    todayDashSales,
    todayDashProf,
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
    const dayRevs = days7.map((date) =>
      allSales
        .filter(
          (s) => (s.businessDate || (s.date || "").split("T")[0]) === date,
        )
        .reduce((s, x) => s + (x.revenue || 0), 0),
    );
    const hasData = dayRevs.some((v) => v > 0);
    sparkWrap.style.display = hasData ? "" : "none";
    if (hasData) {
      const maxRev = Math.max(...dayRevs, 1);
      const weekTotal = dayRevs.reduce((s, v) => s + v, 0);
      setEl("d-spark-total", fmt(weekTotal));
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
  const finAmt = document.getElementById("fin-amount");
  if (finAmt) finAmt.placeholder = "Amount (" + currency + ") *";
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

  msg.textContent = "Item Saved!";
  const profitLabel = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  if (profitLabel) profitLabel.textContent = "Selling Price";
  if (closeBtn) closeBtn.style.display = persist ? "block" : "none";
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
    buy: 450,
    sell: 800,
    qty: 22,
  },
  {
    type: "Clothes",
    code: "CL-002",
    name: "Ladies Maxi Dress - Floral",
    buy: 700,
    sell: 1300,
    qty: 8,
  },
  {
    type: "Clothes",
    code: "CL-003",
    name: "Kids Hoodie - Grey",
    buy: 500,
    sell: 950,
    qty: 0,
  },
  {
    type: "Clothes",
    code: "CL-004",
    name: "Denim Jeans - Slim Fit",
    buy: 900,
    sell: 1600,
    qty: 15,
  },
  // Plastics
  {
    type: "Plastics",
    code: "PL-001",
    name: "20L Water Bucket",
    buy: 250,
    sell: 400,
    qty: 40,
  },
  {
    type: "Plastics",
    code: "PL-002",
    name: "Plastic Chair - White",
    buy: 550,
    sell: 900,
    qty: 12,
  },
  {
    type: "Plastics",
    code: "PL-003",
    name: "Storage Basin - Large",
    buy: 300,
    sell: 550,
    qty: 1,
  },
  {
    type: "Plastics",
    code: "PL-004",
    name: "Laundry Basket",
    buy: 200,
    sell: 380,
    qty: 18,
  },
  // Gas
  {
    type: "Gas",
    code: "GA-001",
    name: "13kg Gas Cylinder Refill",
    buy: 2200,
    sell: 2850,
    qty: 6,
  },
  {
    type: "Gas",
    code: "GA-002",
    name: "6kg Gas Cylinder Refill",
    buy: 1100,
    sell: 1500,
    qty: 9,
  },
  {
    type: "Gas",
    code: "GA-003",
    name: "Gas Regulator - Standard",
    buy: 600,
    sell: 1000,
    qty: 0,
  },
  {
    type: "Gas",
    code: "GA-004",
    name: "Gas Hose Pipe 2m",
    buy: 250,
    sell: 450,
    qty: 14,
  },
  // Electronics
  {
    type: "Electronics",
    code: "EL-001",
    name: "LED Bulb 9W",
    buy: 90,
    sell: 180,
    qty: 60,
  },
  {
    type: "Electronics",
    code: "EL-002",
    name: "Extension Cable 4-Way",
    buy: 350,
    sell: 650,
    qty: 10,
  },
  {
    type: "Electronics",
    code: "EL-003",
    name: "Phone Charger - Type C",
    buy: 300,
    sell: 600,
    qty: 1,
  },
  {
    type: "Electronics",
    code: "EL-004",
    name: "Bluetooth Speaker - Mini",
    buy: 900,
    sell: 1600,
    qty: 5,
  },
  // Food
  {
    type: "Food",
    code: "FD-001",
    name: "Maize Flour 2kg",
    buy: 140,
    sell: 175,
    qty: 50,
  },
  {
    type: "Food",
    code: "FD-002",
    name: "Cooking Oil 1L",
    buy: 260,
    sell: 320,
    qty: 30,
  },
  {
    type: "Food",
    code: "FD-003",
    name: "Sugar 1kg",
    buy: 130,
    sell: 160,
    qty: 0,
  },
  {
    type: "Food",
    code: "FD-004",
    name: "Rice 2kg - Pishori",
    buy: 280,
    sell: 350,
    qty: 25,
  },
  // Cosmetics
  {
    type: "Cosmetics",
    code: "CO-001",
    name: "Vaseline Petroleum Jelly 100ml",
    buy: 120,
    sell: 220,
    qty: 20,
  },
  {
    type: "Cosmetics",
    code: "CO-002",
    name: "Body Lotion 400ml",
    buy: 180,
    sell: 320,
    qty: 16,
  },
  {
    type: "Cosmetics",
    code: "CO-003",
    name: "Bar Soap - 800g",
    buy: 80,
    sell: 150,
    qty: 1,
  },
  {
    type: "Cosmetics",
    code: "CO-004",
    name: "Hair Relaxer Kit",
    buy: 250,
    sell: 450,
    qty: 9,
  },
  // General
  {
    type: "General",
    code: "GE-001",
    name: "Padlock - Medium",
    buy: 150,
    sell: 280,
    qty: 24,
  },
  {
    type: "General",
    code: "GE-002",
    name: "Umbrella - Black",
    buy: 300,
    sell: 550,
    qty: 11,
  },
  {
    type: "General",
    code: "GE-003",
    name: "Torch - Rechargeable",
    buy: 400,
    sell: 750,
    qty: 0,
  },
  {
    type: "General",
    code: "GE-004",
    name: "Broom - Nylon",
    buy: 100,
    sell: 200,
    qty: 33,
  },
];

const DEV_SEED_SHOE_ITEMS = [
  {
    code: "SH-001",
    name: "School Shoes - Black",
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
      variant: "",
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit,
      qty: s.qty,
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

  // ── Footwear items + per-size stock ─────────────────────────────
  for (const s of DEV_SEED_SHOE_ITEMS) {
    const totalQty = s.sizes.reduce((t, sz) => t + sz.qty, 0);
    const pid = await dbAdd("items", {
      code: s.code,
      name: s.name,
      type: "Footwear",
      category: "Footwear",
      isShoe: true,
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
    await dbAdd("finances", {
      type: f.type,
      amount: f.amount,
      description: f.description,
      category: cat,
      date: _seedLocalDateStr(d),
      createdAt: d.toISOString(),
      createdBy: "system",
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
      STORES.PURCHASE_BUDGETS,
      "customers",
      "customer_txns",
      "stock_moves",
      "photos",
      "sync_queue",
      "sync_dead_letters",
      "sync_audit",
    ]);
    if (db.objectStoreNames.contains("sync_meta")) {
      await dbDelete("sync_meta", "stock_ledger_migration");
    }

    allItems = [];
    activeDay = null;
    types = [];
    _currentCustomerId = null;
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

    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    updateHeader();
    await updateLowStockBadge();
    await renderWishlistPage();
    await renderPurchaseBudget();
    await renderCustomerList("");
    await renderFinancePage();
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
      "• All inventory items\n" +
      "• All sales records\n" +
      "• All business day records\n" +
      "• All shoe size records\n\n" +
      "Firebase will also be cleared if connected.\n\n" +
      "This CANNOT be undone. Proceed?",
  );
  if (!confirmed) return;

  try {
    toast("Clearing database...", "");

    // ── 1. Clear IndexedDB using store.clear() ────────────────────
    // This is atomic and reliable - clears entire store in one op
    const stores = [
      "items",
      "sales",
      "types",
      "day_sessions",
      "business_days",
      "shoe_sizes",
      "finances",
      "wishlist",
      "purchase_budgets",
      "photos",
    ];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(
        stores.filter((s) => db.objectStoreNames.contains(s)),
        "readwrite",
      );
      tx.onerror = (e) => reject(e.target.error);
      tx.oncomplete = () => resolve();
      stores.forEach((s) => {
        if (db.objectStoreNames.contains(s)) {
          tx.objectStore(s).clear();
        }
      });
    });
    console.log("[RESET] IndexedDB cleared");

    // ── 2. Clear Firebase if connected ────────────────────────────
    if (fbReady && fbDb) {
      try {
        const { collection, getDocs, deleteDoc, doc, writeBatch } =
          await waitForFbImports();
        for (const col of [
          "items",
          "sales",
          "business_days",
          "shoe_sizes",
          "finances",
          "wishlist",
        ]) {
          const snap = await getDocs(fbCol(col));
          if (!snap.empty) {
            // Use batched deletes (max 500 per batch)
            let batch = writeBatch(fbDb);
            let count = 0;
            for (const d of snap.docs) {
              batch.delete(fbDoc(col, d.id));
              count++;
              if (count % 400 === 0) {
                await batch.commit();
                batch = writeBatch(fbDb);
                count = 0;
              }
            }
            if (count > 0) await batch.commit();
          }
        }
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
  "sync_queue",
  "sync_meta",
];
const _FB_COLLECTIONS = [
  "items",
  "sales",
  "business_days",
  "shoe_sizes",
  "finances",
  "wishlist",
  "purchase_budgets",
  "customers",
  "customer_txns",
];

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
    renderFinancePage();
  } catch (_) {
    /* intentionally ignored */
  }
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
  const { collection, getDocs, writeBatch, doc } = await waitForFbImports();
  for (const col of cols) {
    const snap = await getDocs(fbCol(col));
    if (snap.empty) continue;
    let batch = writeBatch(fbDb);
    let n = 0;
    for (const d of snap.docs) {
      batch.delete(fbDoc(col, d.id));
      if (++n % 400 === 0) {
        await batch.commit();
        batch = writeBatch(fbDb);
        n = 0;
      }
    }
    if (n > 0) await batch.commit();
  }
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
      "Delete ALL data in Firebase cloud?\n\nLocal data on this device is not affected. Other devices will lose cloud copies.",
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
    if (db.objectStoreNames.contains("sync_queue")) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("sync_queue", "readwrite");
        tx.objectStore("sync_queue").clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    }
    _pushFailCount = 0;
    _lastSyncError = null;
    toast("Cloud data cleared", "ok");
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

// ===== FIREBASE SYNC =====
let fbApp = null,
  fbDb = null,
  fbUnsub = null;
let fbReady = false;
let _firebaseInitPromise = null;
let _pushFailCount = 0;
let _lastSyncError = null;
let _syncRetryTimer = null;
let _syncLock = Promise.resolve();
let _syncDeadLetterLimit = 8;
let _syncProcessing = false;
let _syncLeaseOwner = _syncUuid();
let _syncChannel = null;
let _syncState = {
  phase: "idle",
  done: 0,
  total: 0,
  failed: 0,
  lastError: null,
  lastSuccessAt: 0,
};
let _syncProgressClearTimer = null;
let _activeSyncSession = null;
let _normalSyncPromise = null;
let _normalSyncRerunOptions = null;
const _syncSessionLimit = 100;
const _syncEventLimit = 1000;
let _firstSyncRunning = false;
let _firstSyncCompleted = false;
const FIRST_SYNC_VERSION = 1;
const FIRST_SYNC_BATCH_SIZE = 250;
const SYNC_PAYLOAD_SCHEMA_VERSION = 1;
const _SYNC_COMPACTABLE_STORES = new Set([
  "items",
  "shoe_sizes",
  "business_days",
  "wishlist",
  "purchase_budgets",
  "customers",
]);

function _safeSyncLogText(value) {
  return String(value == null ? "" : value)
    .replace(/(bearer\s+)[^\s]+/gi, "$1[redacted]")
    .replace(
      /((?:api[_-]?key|token|password)\s*[:=]\s*)[^,\s]+/gi,
      "$1[redacted]",
    )
    .slice(0, 500);
}

async function _recordSyncEvent(event) {
  if (!db || !db.objectStoreNames.contains("sync_events")) {
    console.error("[SYNC] Sync event store is unavailable");
    return false;
  }
  const record = {
    sessionId: (event && event.sessionId) || _activeSyncSession?.id || null,
    syncRunId:
      (event && event.syncRunId) ||
      _activeSyncSession?.syncRunId ||
      _activeSyncSession?.id ||
      null,
    deviceId: _syncClient(),
    environment: getFirebaseEnv(),
    timestamp: Date.now(),
    type: (event && event.type) || "activity",
    status: (event && event.status) || "info",
    stage: (event && event.stage) || "",
    stageId: (event && event.stageId) || "",
    parentStageId: (event && event.parentStageId) || "",
    parentStageName: (event && event.parentStageName) || "",
    stageNumber: Number.isSafeInteger(event && event.stageNumber)
      ? event.stageNumber
      : null,
    totalStages: Number.isSafeInteger(event && event.totalStages)
      ? event.totalStages
      : null,
    sequence: Number.isSafeInteger(event && event.sequence)
      ? event.sequence
      : null,
    direction: (event && event.direction) || "",
    collection: (event && event.collection) || "",
    recordKey:
      event && event.recordKey != null ? String(event.recordKey) : "",
    operation: (event && event.operation) || "",
    errorCode: (event && event.errorCode) || "",
    errorCategory: (event && event.errorCategory) || "",
    message: _safeSyncLogText(event && event.message),
  };
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("sync_events", "readwrite");
      const store = tx.objectStore("sync_events");
      store.add(record);
      const countRequest = store.count();
      countRequest.onsuccess = () => {
        let excess = countRequest.result - _syncEventLimit;
        if (excess <= 0) return;
        const cursorRequest = store.openCursor();
        cursorRequest.onsuccess = (event) => {
          const cursor = event.target.result;
          if (!cursor || excess <= 0) return;
          cursor.delete();
          excess--;
          cursor.continue();
        };
      };
      tx.oncomplete = resolve;
      tx.onerror = () =>
        reject(tx.error || new Error("Could not save synchronization event"));
      tx.onabort = () =>
        reject(tx.error || new Error("Synchronization event transaction aborted"));
    });
    _scheduleSyncManagementRefresh();
    return true;
  } catch (error) {
    console.error("[SYNC] Could not persist synchronization event:", error);
    return false;
  }
}

async function _saveSyncSession(session) {
  if (!session || !db || !db.objectStoreNames.contains("sync_sessions")) {
    console.error("[SYNC] Sync session store is unavailable");
    return false;
  }
  try {
    await dbPut("sync_sessions", session);
    const sessions = (await dbAll("sync_sessions")).sort(
      (left, right) => (left.startedAt || 0) - (right.startedAt || 0),
    );
    for (const oldSession of sessions.slice(
      0,
      Math.max(0, sessions.length - _syncSessionLimit),
    ))
      await dbDelete("sync_sessions", oldSession.id);
    return true;
  } catch (error) {
    console.error("[SYNC] Could not persist synchronization session:", error);
    return false;
  }
}

async function _beginSyncSession(type) {
  const id = _syncUuid();
  const workflow = type.startsWith("first-sync")
    ? "first_sync"
    : "normal_sync";
  const session = {
    id,
    syncRunId: id,
    workflow,
    totalStages: workflow === "first_sync" ? 12 : 10,
    deviceId: _syncClient(),
    environment: getFirebaseEnv(),
    type,
    status: "in_progress",
    startedAt: Date.now(),
    endedAt: 0,
    durationMs: 0,
    uploadedRecords: 0,
    downloadedRecords: 0,
    failedRecords: 0,
    currentStageId: null,
    currentStageName: "",
    stages: [],
  };
  session.stageSummary = _syncSessionStageSummary(session);
  _activeSyncSession = session;
  await _saveSyncSession(session);
  await _recordSyncEvent({
    type: "session-started",
    status: "in_progress",
    stage: type,
    message: "Synchronization session started",
  });
  return session;
}

async function _finishSyncSession(session, status, message = "") {
  if (!session) return;
  session.status = status;
  session.endedAt = Date.now();
  session.durationMs = Math.max(0, session.endedAt - session.startedAt);
  session.stageSummary = _syncSessionStageSummary(session);
  await _saveSyncSession(session);
  await _recordSyncEvent({
    sessionId: session.id,
    type: "session-finished",
    status,
    stage: session.type,
    message: message || "Synchronization session " + status,
  });
  if (_activeSyncSession === session) _activeSyncSession = null;
}

function _syncParentStageDefinitions(workflow) {
  if (workflow === "first_sync") {
    return [
      {
        id: "FS_DEVICE_REGISTRATION",
        name: "Device Registration",
        description: "Register this browser as the device being initialized.",
        operationIds: ["REGISTER_DEVICE"],
      },
      {
        id: "FS_INITIALIZATION_CHECK",
        name: "Initialization Check",
        description: "Check whether this device already has valid initialization data.",
        operationIds: ["CHECK_INITIALIZATION"],
      },
      {
        id: "FS_CONNECTIVITY_VALIDATION",
        name: "Connectivity and Access Validation",
        description: "Verify access to the required Firestore collections.",
        operationIds: ["VALIDATE_CONNECTIVITY"],
      },
      {
        id: "FS_INITIAL_SYNC_PREPARATION",
        name: "Initial Sync Preparation",
        description: "Prepare durable checkpoints for the initial download.",
        operationIds: ["PREPARE_INITIAL_SYNC"],
      },
      {
        id: "FS_INITIAL_DATA_ASSESSMENT",
        name: "Initial Data Assessment",
        description:
          "Prepare the paginated download and derive record totals from its pages without aggregate count reads.",
        operationIds: ["FIRST_SYNC_COUNT_INITIAL"],
      },
      {
        id: "FS_INITIAL_DATA_DOWNLOAD",
        name: "Initial Data Download",
        description: "Download the initial pages for every supported collection.",
        operationIds: FIRST_SYNC_STORES.map(
          (store) => "FIRST_SYNC_INITIAL_" + store.toUpperCase(),
        ),
      },
      {
        id: "FS_CATCHUP_DATA_ASSESSMENT",
        name: "Catch-up Data Assessment",
        description: "Set the First Sync timestamp cursor without recounting collections.",
        operationIds: ["FIRST_SYNC_COUNT_CATCHUP"],
      },
      {
        id: "FS_CATCHUP_DATA_DOWNLOAD",
        name: "Catch-up Data Download",
        description: "Download only records updated since First Sync began.",
        operationIds: FIRST_SYNC_STORES.map(
          (store) => "FIRST_SYNC_CATCHUP_" + store.toUpperCase(),
        ),
      },
      {
        id: "FS_LOCAL_DATA_PERSISTENCE",
        name: "Local Data Persistence",
        description: "Verify downloaded data and its saved checkpoints in IndexedDB.",
        operationIds: ["PERSIST_LOCAL_DATA"],
      },
      {
        id: "FS_DATA_INTEGRITY_VALIDATION",
        name: "Data Integrity Validation",
        description: "Validate local relationships and report stock-ledger differences.",
        operationIds: ["VALIDATE_INITIAL_DATA"],
      },
      {
        id: "FS_INITIALIZATION_COMPLETION",
        name: "Initialization Completion",
        description: "Persist the completed First Sync initialization state.",
        operationIds: ["COMPLETE_INITIALIZATION"],
      },
      {
        id: "FS_NORMAL_SYNC_HANDOVER",
        name: "Normal Sync Handover and Device Ready",
        description: "Hand the initialized device to Normal Sync and mark it ready for use.",
        operationIds: ["HANDOVER_NORMAL_SYNC", "DEVICE_READY_FOR_USE"],
      },
    ];
  }

  return [
    {
      id: "NS_SYNC_REQUEST",
      name: "Sync Request",
      description: "Accept and record the synchronization trigger.",
      operationIds: ["TRIGGER_SYNC"],
    },
    {
      id: "NS_READINESS_CHECK",
      name: "Readiness Check",
      description: "Check network, environment, schema, and sync prerequisites.",
      operationIds: ["PRECHECK_SYNC"],
    },
    {
      id: "NS_LOCK_MANAGEMENT",
      name: "Synchronization Lock Management",
      description: "Acquire the shared device lease before modifying sync state.",
      operationIds: ["ACQUIRE_SYNC_LOCK"],
    },
    {
      id: "NS_UPLOAD_PREPARATION",
      name: "Upload Preparation",
      description: "Prepare queued changes and resolve their record dependencies.",
      operationIds: ["PREPARE_SYNC", "PREPARE_QUEUE", "RESOLVE_DEPENDENCIES"],
    },
    {
      id: "NS_UPLOAD_CHANGES",
      name: "Upload Changes",
      description: "Upload queued changes and verify their acknowledgements.",
      operationIds: ["UPLOAD_CHANGES", "VERIFY_UPLOADS"],
    },
    {
      id: "NS_DOWNLOAD_CHANGES",
      name: "Download Changes",
      description: "Download changes newer than saved cursors; full reads require explicit recovery.",
      operationIds: ["DOWNLOAD_CHANGES"],
    },
    {
      id: "NS_APPLY_LOCAL_CHANGES",
      name: "Apply Changes Locally",
      description: "Apply downloaded records and cloud deletion markers locally.",
      operationIds: ["APPLY_LOCAL_CHANGES", "APPLY_DELETIONS"],
    },
    {
      id: "NS_ATTACHMENTS_RECONCILIATION",
      name: "Attachments and Stock Reconciliation",
      description: "Record the local-only attachment decision and compare stock without repair.",
      operationIds: ["SYNC_ATTACHMENTS", "RECONCILE_DATA"],
    },
    {
      id: "NS_RESULT_VALIDATION",
      name: "Result Validation and Checkpoint Commit",
      description: "Validate stage outcomes before committing incremental cursors.",
      operationIds: ["VALIDATE_SYNC_RESULT", "COMMIT_CHECKPOINTS"],
    },
    {
      id: "NS_COMPLETION_RELEASE",
      name: "Completion and Lock Release",
      description: "Finalize the run and release its synchronization lease.",
      operationIds: ["COMPLETE_SYNC", "RELEASE_SYNC_LOCK"],
    },
  ];
}

function _syncWorkflowForSession(session) {
  return session?.workflow === "first_sync" ||
    String(session?.type || "").startsWith("first-sync")
    ? "first_sync"
    : "normal_sync";
}

function _syncStagePresentation(session, stageId) {
  const workflow = _syncWorkflowForSession(session);
  const definitions = _syncParentStageDefinitions(workflow);
  const index = definitions.findIndex((definition) =>
    definition.operationIds.includes(stageId),
  );
  if (index < 0) return null;
  const definition = definitions[index];
  return {
    workflow,
    parentStageId: definition.id,
    parentStageName: definition.name,
    parentStageDescription: definition.description,
    stageNumber: index + 1,
    totalStages: definitions.length,
  };
}

function _syncStageUserMessage(status, stageName, details = {}) {
  const name = stageName || "Synchronization stage";
  const reason = details.reason || details.errorMessage || details.warning || "";
  if (status === "pending") return "Waiting for " + name + " to start.";
  if (status === "running") return name + " is in progress.";
  if (status === "retrying")
    return "Retrying " + name + " (attempt " + Number(details.attempt || 2) + ").";
  if (status === "completed") return name + " completed successfully.";
  if (status === "warning")
    return [name + " completed with warnings.", reason].filter(Boolean).join(" ");
  if (status === "failed")
    return [name + " failed.", reason].filter(Boolean).join(" ");
  if (status === "interrupted")
    return [
      name + " was interrupted. Saved progress is available to resume.",
      reason,
    ]
      .filter(Boolean)
      .join(" ");
  if (status === "blocked")
    return [name + " is blocked.", reason || "A required dependency is unavailable."]
      .filter(Boolean)
      .join(" ");
  if (status === "cancelled") return name + " was cancelled.";
  if (status === "skipped")
    return [name + " was skipped.", reason].filter(Boolean).join(" ");
  return name + " status is " + status + ".";
}

function _syncParentStageStates(session) {
  const workflow = _syncWorkflowForSession(session);
  const definitions = _syncParentStageDefinitions(workflow);
  const stages = Array.isArray(session?.stages) ? session.stages : [];
  return definitions.map((definition, index) => {
    const operationStages = definition.operationIds.map((operationId) => {
      const attempts = stages.filter((stage) => stage.stageId === operationId);
      return attempts.length ? attempts[attempts.length - 1] : null;
    });
    const statuses = operationStages
      .filter(Boolean)
      .map((stage) => stage.status);
    let status = "pending";
    if (statuses.includes("failed")) status = "failed";
    else if (statuses.includes("interrupted")) status = "interrupted";
    else if (statuses.includes("blocked")) status = "blocked";
    else if (statuses.includes("cancelled")) status = "cancelled";
    else if (statuses.includes("running")) status = "running";
    else if (statuses.includes("retrying")) status = "retrying";
    else if (
      operationStages.length &&
      operationStages.every(
        (stage) =>
          stage &&
          ["completed", "skipped", "warning"].includes(stage.status),
      )
    ) {
      status = statuses.every((stageStatus) => stageStatus === "skipped")
        ? "skipped"
        : statuses.includes("warning")
          ? "warning"
          : "completed";
    }
    return {
      ...definition,
      stageNumber: index + 1,
      totalStages: definitions.length,
      status,
      operations: operationStages.map((stage, operationIndex) => ({
        stageId: definition.operationIds[operationIndex],
        stage: stage || null,
        status: stage?.status || "pending",
      })),
    };
  });
}

function _syncSessionStageSummary(session) {
  const stages = _syncParentStageStates(session);
  const current =
    stages.find((stage) =>
      [
        "running",
        "retrying",
        "failed",
        "interrupted",
        "blocked",
        "warning",
        "cancelled",
      ].includes(stage.status),
    ) ||
    stages.find((stage) => stage.status === "pending") ||
    stages[stages.length - 1] ||
    null;
  return {
    workflow: _syncWorkflowForSession(session),
    totalStages: stages.length,
    completedStages: stages.filter((stage) => stage.status === "completed").length,
    skippedStages: stages.filter((stage) => stage.status === "skipped").length,
    warningStages: stages.filter((stage) => stage.status === "warning").length,
    failedStages: stages.filter((stage) => stage.status === "failed").length,
    interruptedStages: stages.filter((stage) => stage.status === "interrupted")
      .length,
    currentStageNumber: current?.stageNumber || 0,
    currentParentStageId: current?.id || "",
    currentParentStageName: current?.name || "",
    currentParentStageStatus: current?.status || "pending",
  };
}

async function _beginSyncStage(session, descriptor) {
  if (
    !session ||
    !descriptor?.stageId ||
    !descriptor?.name ||
    !Number.isSafeInteger(descriptor.sequence) ||
    descriptor.sequence < 1
  )
    throw new Error(
      "A sync stage requires a session, stable ID, display name and positive sequence",
    );
  if (!Array.isArray(session.stages)) session.stages = [];
  const previousAttempts = session.stages.filter(
    (stage) => stage.stageId === descriptor.stageId,
  ).length;
  const presentation = _syncStagePresentation(session, descriptor.stageId);
  const stage = {
    stageId: descriptor.stageId,
    name: descriptor.name,
    sequence: descriptor.sequence,
    parentStageId: presentation?.parentStageId || "",
    parentStageName: presentation?.parentStageName || "",
    parentStageDescription: presentation?.parentStageDescription || "",
    stageNumber: presentation?.stageNumber || 0,
    totalStages: presentation?.totalStages || 0,
    entity: descriptor.entity || "",
    status: "running",
    attempt: previousAttempts + 1,
    attemptCount: previousAttempts + 1,
    startedAt: Date.now(),
    completedAt: 0,
    totalCount: Number(descriptor.totalCount || 0),
    progressCurrent: 0,
    progressTotal: Number(descriptor.totalCount || 0),
    progressPercentage: null,
    checkpoint: descriptor.checkpoint || "",
    processedCount: 0,
    successCount: 0,
    failedCount: 0,
    errorCode: "",
    errorMessage: "",
    message: _syncStageUserMessage(
      previousAttempts ? "retrying" : "running",
      descriptor.name,
      { attempt: previousAttempts + 1 },
    ),
  };
  if (presentation) {
    session.workflow = presentation.workflow;
    session.totalStages = presentation.totalStages;
  }
  session.stages.push(stage);
  if (session.stages.length > 100)
    session.stages.splice(0, session.stages.length - 100);
  session.currentStageId = stage.stageId;
  session.currentStageName = stage.name;
  session.currentStageStartedAt = stage.startedAt;
  session.stageSummary = _syncSessionStageSummary(session);
  if (!(await _saveSyncSession(session)))
    throw new Error("Could not persist synchronization stage start");
  await _recordSyncEvent({
    sessionId: session.id,
    syncRunId: session.syncRunId,
    type: "stage",
    status: "running",
    stage: stage.name,
    stageId: stage.stageId,
    sequence: stage.sequence,
    parentStageId: stage.parentStageId,
    parentStageName: stage.parentStageName,
    stageNumber: stage.stageNumber,
    totalStages: stage.totalStages,
    collection: stage.entity,
    message: stage.message,
  });
  return stage;
}

async function _finishSyncStage(session, stage, status, details = {}) {
  if (!session || !stage || stage.status !== "running")
    throw new Error("Cannot finish a synchronization stage that is not running");
  if (
    ![
      "completed",
      "warning",
      "failed",
      "interrupted",
      "blocked",
      "cancelled",
      "skipped",
    ].includes(status)
  )
    throw new Error("Invalid synchronization stage status: " + status);
  stage.status = status;
  stage.completedAt = Date.now();
  stage.durationMs = Math.max(0, stage.completedAt - stage.startedAt);
  stage.processedCount = Number(details.processedCount || 0);
  stage.successCount = Number(details.successCount || 0);
  stage.failedCount = Number(details.failedCount || 0);
  stage.outcome = details.outcome || "";
  stage.reason = _safeSyncLogText(details.reason || "");
  stage.errorCode = details.errorCode || "";
  stage.errorMessage = _safeSyncLogText(details.errorMessage || "");
  stage.errorCategory = details.errorCategory || "";
  stage.retryAt = Number(details.retryAt || 0);
  stage.warnings = Array.isArray(details.warnings)
    ? details.warnings.map(_safeSyncLogText)
    : [];
  stage.message = _syncStageUserMessage(status, stage.name, {
    reason: stage.reason,
    errorMessage: stage.errorMessage,
    warning: stage.warnings.join("; "),
  });
  if (details.report) {
    stage.report = details.report;
    stage.totalCount = Number(details.report.checkedItems || stage.totalCount || 0);
    stage.processedCount = Math.max(
      stage.processedCount,
      Number(details.report.checkedItems || 0),
    );
  }
  stage.progressCurrent = stage.processedCount;
  stage.progressTotal = stage.totalCount;
  stage.progressPercentage =
    stage.progressTotal > 0
      ? Math.min(
          100,
          Math.floor((stage.progressCurrent / stage.progressTotal) * 100),
        )
      : null;
  if (session.currentStageId === stage.stageId) {
    session.lastStageId = stage.stageId;
    session.lastStageName = stage.name;
    session.currentStageId = null;
    session.currentStageName = "";
    session.currentStageStartedAt = 0;
  }
  session.stageSummary = _syncSessionStageSummary(session);
  if (!(await _saveSyncSession(session)))
    throw new Error("Could not persist synchronization stage completion");
  await _recordSyncEvent({
    sessionId: session.id,
    syncRunId: session.syncRunId,
    type: "stage",
    status,
    stage: stage.name,
    stageId: stage.stageId,
    sequence: stage.sequence,
    parentStageId: stage.parentStageId,
    parentStageName: stage.parentStageName,
    stageNumber: stage.stageNumber,
    totalStages: stage.totalStages,
    collection: stage.entity,
    errorCode: stage.errorCode,
    errorCategory: stage.errorCategory,
    message: stage.message,
  });
  return stage;
}

async function _runSyncStage(session, descriptor, work) {
  const stage = await _beginSyncStage(session, descriptor);
  let result;
  try {
    result = await work(stage);
  } catch (error) {
    const classifiedError =
      typeof _classifySyncError === "function"
        ? _classifySyncError(error) || {}
        : {};
    try {
      await _finishSyncStage(
        session,
        stage,
        navigator.onLine ? "failed" : "interrupted",
        {
          processedCount: Number(stage.processedCount || 0),
          successCount: Number(stage.successCount || 0),
          failedCount: 1,
          errorCode: classifiedError.code || error.code || "",
          errorCategory: classifiedError.category || "",
          errorMessage:
            classifiedError.message || error.message || String(error),
          reason: classifiedError.message || error.message || String(error),
        },
      );
    } catch (stageError) {
      console.error("[SYNC] Could not persist failed stage:", stageError);
    }
    throw error;
  }
  const status = result?.warning ? "warning" : "completed";
  await _finishSyncStage(session, stage, status, {
    processedCount: Number(
      result?.processedCount ?? result?.downloadedCount ?? 0,
    ),
    successCount: Number(
      result?.successCount ?? result?.downloadedCount ?? 0,
    ),
    failedCount: Number(result?.failedCount || 0),
    outcome: result?.outcome || "",
    reason: result?.reason || "",
    warnings: result?.warning
      ? [result.warning].concat(result.warnings || [])
      : result?.warnings || [],
    report: result?.report || null,
  });
  return result;
}

async function _skipSyncStage(session, descriptor, reason) {
  const stage = await _beginSyncStage(session, descriptor);
  return _finishSyncStage(session, stage, "skipped", { reason });
}

async function _readFullSyncCollection(store) {
  const { documentId, getDocsFromServer, limit, orderBy, query, startAfter } =
    window._fbImports || {};
  if (
    typeof documentId !== "function" ||
    typeof getDocsFromServer !== "function" ||
    typeof limit !== "function" ||
    typeof orderBy !== "function" ||
    typeof query !== "function" ||
    typeof startAfter !== "function"
  )
    throw new Error("Firestore pagination is unavailable for reconciliation");

  const rows = [];
  let lastDocumentId = "";
  let batchSize = _initialSyncPageSize(FIRST_SYNC_BATCH_SIZE);
  while (true) {
    const constraints = [orderBy(documentId())];
    if (lastDocumentId) constraints.push(startAfter(lastDocumentId));
    const pageSize = batchSize;
    const requestStartedAt = Date.now();
    constraints.push(limit(pageSize));
    const snapshot = await getDocsFromServer(
      query(fbCol(store), ...constraints),
    );
    if (!snapshot || !Array.isArray(snapshot.docs))
      throw new Error("Invalid Firestore snapshot for " + store);
    rows.push(
      ...snapshot.docs.map((doc) => ({ ...doc.data(), fbId: doc.id })),
    );
    if (snapshot.size < pageSize) break;
    const lastDocument = snapshot.docs[snapshot.docs.length - 1];
    if (!lastDocument?.id || lastDocument.id === lastDocumentId)
      throw new Error("Firestore reconciliation pagination stalled for " + store);
    lastDocumentId = lastDocument.id;
    batchSize = _adaptSyncPageSize(
      pageSize,
      Date.now() - requestStartedAt,
      FIRST_SYNC_BATCH_SIZE,
    );
  }
  return rows;
}

async function _runStockReconciliation(session) {
  return _runSyncStage(
    session,
    {
      stageId: "RECONCILE_DATA",
      name: "Compare local and cloud stock",
      sequence: 12,
    },
    async () => {
      if (!db || !window.StockReconciliation?.createReport)
        throw new Error("Stock reconciliation service is unavailable");
      const stores = ["items", "shoe_sizes", "stock_moves"];
      const localSnapshots = await Promise.all(stores.map((store) => dbAll(store)));
      const cloudSnapshots = await Promise.all(
        stores.map((store) => _readFullSyncCollection(store)),
      );
      const localData = Object.fromEntries(
        stores.map((store, index) => [store, localSnapshots[index]]),
      );
      const cloudData = Object.fromEntries(
        stores.map((store, index) => [
          store,
          cloudSnapshots[index],
        ]),
      );
      const reconciliation = window.StockReconciliation.createReport(
        localData,
        cloudData,
      );
      const summary = reconciliation.summary;
      const findings = reconciliation.findings || [];
      const report = {
        ...summary,
        cloudRecordCounts: Object.fromEntries(
          stores.map((store, index) => [
            store,
            cloudSnapshots[index].length,
          ]),
        ),
        findings: findings.slice(0, 100),
        findingsTruncated: findings.length > 100,
        generatedAt: Date.now(),
        noChangesMade: true,
      };
      return {
        processedCount: summary.checkedItems,
        successCount: summary.checkedItems,
        outcome:
          summary.stockMismatches +
          summary.localLedgerMismatches +
          summary.cloudLedgerMismatches +
          summary.onlyLocal +
          summary.onlyCloud +
          " stock discrepancy or presence issue(s); " +
          summary.localNotComparable +
          " local and " +
          summary.cloudNotComparable +
          " cloud ledger comparison(s) unavailable; no data was changed",
        report,
      };
    },
  );
}

function _notifySyncLocalChange(store) {
  try {
    if (!_syncChannel) {
      _syncChannel =
        typeof BroadcastChannel === "function"
          ? new BroadcastChannel("mgs-sync-" + getFirebaseEnv())
          : null;
      if (_syncChannel)
        _syncChannel.onmessage = (e) => {
          const msg = e.data || {};
          if (msg.type === "sync-local-change" || msg.type === "sync-request") {
            updateSyncDot();
            if (navigator.onLine && fbReady && fbDb) scheduleSync(100);
          } else if (msg.type === "first-sync-completed") {
            _firstSyncState().then((state) => {
              if (state?.status !== "completed") return;
              _firstSyncCompleted = true;
              updateFirstSyncUI(state);
              if (currentUser && fbReady && fbDb)
                initFirebase().catch((syncError) =>
                  console.error("[FIRST SYNC] cross-tab handoff:", syncError),
                );
            }).catch((syncError) =>
              console.error("[FIRST SYNC] cross-tab state:", syncError),
            );
          } else if (msg.type === "sync-status") {
            if (msg.state) _syncState = { ..._syncState, ...msg.state };
            updateSyncDot();
          }
        };
    }
    if (_syncChannel)
      _syncChannel.postMessage({
        type: "sync-local-change",
        store,
        at: Date.now(),
      });
    localStorage.setItem(
      "mgs_sync_signal",
      JSON.stringify({ at: Date.now(), store }),
    );
  } catch (_) {}
}

window.addEventListener("storage", (e) => {
  if (e.key !== "mgs_sync_signal") return;
  updateSyncDot();
  if (navigator.onLine && fbReady && fbDb) scheduleSync(100);
});

function _broadcastSyncStatus() {
  try {
    if (_syncChannel)
      _syncChannel.postMessage({
        type: "sync-status",
        state: { ..._syncState },
      });
  } catch (_) {}
  _scheduleSyncManagementRefresh();
}

function _syncMetaGet(key) {
  return dbGet("sync_meta", key);
}

function _syncMetaPut(value) {
  return dbPut("sync_meta", value);
}

function _syncResumeKey(env, direction) {
  return "sync_resume:" + encodeURIComponent(env) + ":" + direction;
}

function _syncPullCheckpointKey(prefix, store, documentId) {
  return (
    prefix +
    encodeURIComponent(store) +
    ":" +
    encodeURIComponent(documentId)
  );
}

async function _clearSyncResume(key, clearPullCheckpoints = false) {
  if (!db.objectStoreNames.contains("sync_meta")) return;
  if (clearPullCheckpoints) {
    for (const record of await dbAll("sync_meta")) {
      if (record.key === key || record.key.startsWith(key + ":record:"))
        await dbDelete("sync_meta", record.key);
    }
    return;
  }
  await dbDelete("sync_meta", key);
}

function _firstSyncKey() {
  const env = getFirebaseEnv();
  const businessId =
    getFirebaseEnvConfig().projectId +
    ":" +
    (getFirebaseEnvConfig().collectionPrefix || "production");
  return "first_sync:" + businessId + ":" + env + ":" + _syncClient();
}

async function _firstSyncState() {
  return (await _syncMetaGet(_firstSyncKey())) || null;
}

async function _registerLocalFirstSyncDevice() {
  const deviceId = _syncClient();
  const environment = getFirebaseEnv();
  const key = "first_sync_device:" + environment + ":" + deviceId;
  const existing = await _syncMetaGet(key);
  const now = new Date().toISOString();
  const registration = {
    ...(existing || {}),
    key,
    deviceId,
    environment,
    registeredAt: existing?.registeredAt || now,
    lastSeenAt: now,
  };
  await _syncMetaPut(registration);
  return registration;
}

async function _updateLocalDeviceHealth(status, error = null) {
  const deviceId = _syncClient();
  const environment = getFirebaseEnv();
  const key = "first_sync_device:" + environment + ":" + deviceId;
  const existing = (await _syncMetaGet(key)) || {};
  const now = new Date().toISOString();
  const health = {
    ...existing,
    key,
    deviceId,
    environment,
    registeredAt: existing.registeredAt || now,
    lastSeenAt: now,
    lastSyncStatus: status,
  };
  if (status === "completed") {
    health.lastSuccessfulSyncAt = now;
    delete health.lastSyncError;
  } else if (error) {
    health.lastSyncError = {
      at: now,
      code: error.code || "",
      message: _safeSyncLogText(error.message || String(error)),
    };
  }
  await _syncMetaPut(health);
  return health;
}

async function _markLocalFirstSyncDeviceComplete() {
  const deviceId = _syncClient();
  const key = "first_sync_device:" + getFirebaseEnv() + ":" + deviceId;
  const registration = await _syncMetaGet(key);
  if (!registration)
    throw new Error("Local device registration is missing at completion");
  registration.lastFirstSyncCompletedAt = new Date().toISOString();
  await _syncMetaPut(registration);
}

async function _commitFirstSyncCursorBaseline(state) {
  if (
    typeof state?.startedAt !== "string" ||
    !Number.isFinite(Date.parse(state.startedAt))
  )
    throw new Error("First Sync has no valid baseline for incremental pulls");
  const baseline = state.startedAt;
  const environment = getFirebaseEnv();
  for (const store of FIRST_SYNC_STORES)
    await _syncMetaPut({
      key: "cursor:" + environment + ":" + store,
      value: baseline,
    });
  return FIRST_SYNC_STORES.length;
}

async function _probeFirstSyncConnectivity(onProgress = null) {
  const { getDocsFromServer, limit, query } = window._fbImports || {};
  if (
    typeof getDocsFromServer !== "function" ||
    typeof limit !== "function" ||
    typeof query !== "function"
  )
    throw new Error("Firestore server connectivity probe is unavailable");

  const results = [];
  for (const store of FIRST_SYNC_STORES) {
    const snapshot = await getDocsFromServer(query(fbCol(store), limit(1)));
    if (!snapshot || !Array.isArray(snapshot.docs))
      throw new Error("Invalid connectivity response for " + store);
    results.push(store);
    if (onProgress)
      onProgress({ checkedCount: results.length, totalCount: FIRST_SYNC_STORES.length });
  }
  return {
    processedCount: results.length,
    successCount: results.length,
    outcome:
      "Firestore server read and permission checks passed for " +
      results.length +
      " supported collections",
  };
}

function _verifyFirstSyncPersistence(state, onProgress = null) {
  const incomplete = [];
  let downloadedCount = 0;
  let verifiedCount = 0;
  const totalCount = FIRST_SYNC_STORES.length * 2;
  let checkedCount = 0;
  for (const store of FIRST_SYNC_STORES) {
    for (const phase of ["initial", "catchup"]) {
      const checkpoint = state.entities?.[store]?.[phase] || {};
      downloadedCount += Number(checkpoint.downloadedCount || 0);
      if (checkpoint.status !== "completed")
        incomplete.push(store + " " + phase + " checkpoint");
      if (
        !Number.isSafeInteger(checkpoint.liveCount) ||
        !Number.isSafeInteger(checkpoint.validatedCount)
      ) {
        incomplete.push(store + " " + phase + " local persistence check");
      } else {
        verifiedCount += checkpoint.validatedCount;
        if (checkpoint.validatedCount !== checkpoint.liveCount)
          incomplete.push(store + " " + phase + " local persistence check");
      }
      checkedCount++;
      if (onProgress) onProgress({ checkedCount, totalCount });
    }
  }
  if (incomplete.length)
    throw new Error(
      "First Sync has incomplete local persistence: " +
        incomplete.slice(0, 5).join(", "),
    );
  return {
    processedCount: checkedCount,
    successCount: checkedCount,
    totalCount,
    outcome:
      "Verified " +
      verifiedCount +
      " live records across " +
      checkedCount +
      " completed phase checkpoints (" +
      downloadedCount +
      " downloaded records)",
  };
}

function _updateFirstSyncStatus(state) {
  if (_syncProgressClearTimer) clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = null;
  if (!currentUser || getFirebaseEnv() === "development") return;
  const progress = document.getElementById("sync-progress");
  const label = document.getElementById("sync-progress-label");
  const count = document.getElementById("sync-progress-count");
  const activity = document.getElementById("sync-progress-activity");
  const fill = document.getElementById("sync-progress-fill");
  const percentElement = document.getElementById("sync-progress-percent");
  const track = progress?.querySelector(".sync-progress-track");
  if (!progress || !label || !count || !activity) return;

  const syncProgress = _firstSyncProgress(state);
  const validationProgress = state?.validationProgress || {};
  const preflightProgress = state?.preflightProgress || {};
  const persistenceProgress = state?.persistenceProgress || {};
  const catchupProgress = Object.values(state?.entities || {}).reduce(
    (progress, entity) => {
      const checkpoint = entity.catchup || {};
      progress.downloaded += checkpoint.downloadedCount || 0;
      progress.total += checkpoint.totalCount || 0;
      return progress;
    },
    { downloaded: 0, total: 0 },
  );
  const catchupPercent = state?.catchupIncrementalOnly
    ? null
    : catchupProgress.total > 0
      ? Math.min(
          100,
          Math.floor(
            (catchupProgress.downloaded / catchupProgress.total) * 100,
          ),
        )
      : 100;
  const complete = state?.status === "completed" || _firstSyncCompleted;
  const savedProgress =
    syncProgress.downloadedRecords + " records downloaded so far";
  const counting =
    state?.status === "in_progress" && state.phase === "counting";
  let title = "First Sync required";
  let countText = "Waiting to start";
  let message =
    "Downloading and verifying business data before normal sync starts. Progress is saved for resume.";
  let barText = "First Sync required";

  if (complete) {
    title = "First Sync complete";
    countText = syncProgress.totalRecords
      ? syncProgress.totalRecords + " of " + syncProgress.totalRecords + " records"
      : "All records verified";
    message = "Business data is verified. Normal sync is ready.";
    barText = "First Sync complete";
  } else if (counting) {
    title = "First Sync · Preparing download";
    countText = savedProgress;
    message = "Preparing totals from downloaded pages.";
    barText = "First Sync · Preparing download";
  } else if (state?.status === "in_progress") {
    const entity = (state.currentEntity || "business data").replace(/_/g, " ");
    const phase =
      state.phase === "preflight"
        ? "Readiness checks"
        : state.phase === "catchup"
          ? "Catch-up download"
          : state.phase === "persistence"
            ? "Persistence verification"
            : state.phase === "validation"
              ? "Data validation"
              : "Initial download";
    const checkpoint =
      state.entities?.[state.currentEntity]?.[
        state.phase === "catchup" ? "catchup" : "initial"
      ];
    const downloaded = checkpoint?.downloadedCount || 0;
    title = "First Sync · " + phase;
    if (state.phase === "preflight") {
      countText =
        (preflightProgress.checkedCount || 0) +
        " of " +
        (preflightProgress.totalCount || FIRST_SYNC_STORES.length) +
        " Firestore checks";
      message = "Checking this device and Firestore access before downloading.";
      barText = "First Sync · Readiness checks";
    } else if (state.phase === "persistence") {
      countText =
        (persistenceProgress.checkedCount || 0) +
        " of " +
        (persistenceProgress.totalCount || FIRST_SYNC_STORES.length * 2) +
        " checkpoints verified";
      message = "Verifying downloaded checkpoints are saved on this device.";
      barText = "First Sync · Persistence verification";
    } else if (state.phase === "validation") {
      countText =
        validationProgress.status === "in_progress" ||
        validationProgress.status === "completed"
          ? (validationProgress.checkedCount || 0) +
            " of " +
            (validationProgress.totalCount || 0) +
            " local records verified"
          : "Preparing verification total";
      message =
        validationProgress.status === "in_progress"
          ? "Checking " +
            (validationProgress.currentStore || "local records").replace(
              /_/g,
              " ",
            ) +
            ": " +
            (validationProgress.checkedCount || 0) +
            " of " +
            (validationProgress.totalCount || 0) +
            " records. Normal sync resumes after checks pass."
          : validationProgress.status === "completed"
            ? "Local record and relationship checks are complete."
            : "Preparing the local data checks.";
      barText = "First Sync · Data validation";
    } else if (state.phase === "catchup") {
      countText =
        catchupProgress.downloaded +
        " changed records downloaded since First Sync started";
      message =
        "Downloading records changed since First Sync began. Current collection: " +
        entity +
        " · " +
        downloaded +
        (downloaded === 1 ? " changed record" : " changed records") +
        " downloaded. Normal sync resumes after checks pass.";
      barText = "First Sync · Catch-up: " + entity;
    } else {
      countText = syncProgress.totalsReady
        ? syncProgress.downloadedRecords +
          " of " +
          syncProgress.totalRecords +
          " records"
        : downloaded + " records downloaded so far";
      message =
        "Downloading " +
        entity +
        " · " +
        (FIREBASE_ENVIRONMENTS[getFirebaseEnv()]?.label || "Firebase") +
        " · progress saves automatically for resume.";
      barText = "First Sync · " + phase + ": " + entity;
    }
  } else if (state?.status === "interrupted") {
    title = "First Sync paused";
    countText = syncProgress.totalsReady
      ? syncProgress.downloadedRecords +
        " of " +
        syncProgress.totalRecords +
        " records"
      : savedProgress;
    message =
      (state.error || "Connection interrupted.") +
      " Reconnect to resume from the last saved checkpoint.";
    barText = "First Sync paused · reconnect to resume";
  } else if (state?.status === "failed") {
    title = "First Sync needs attention";
    countText = syncProgress.totalsReady
      ? syncProgress.downloadedRecords +
        " of " +
        syncProgress.totalRecords +
        " records"
      : savedProgress;
    message =
      (state.error || "Download could not be completed.") +
      " Retry to resume from the last saved checkpoint.";
    barText = "First Sync needs attention";
  }

  progress.hidden = false;
  progress.dataset.mode = counting ? "first-sync-counting" : "first-sync";
  label.textContent = title;
  count.textContent = countText;
  activity.textContent = message;
  let percent;
  if (complete) percent = 100;
  else if (state?.phase === "preflight")
    percent =
      preflightProgress.totalCount > 0
        ? Math.min(
            100,
            Math.floor(
              (preflightProgress.checkedCount / preflightProgress.totalCount) *
                100,
            ),
          )
        : null;
  else if (state?.phase === "persistence")
    percent =
      persistenceProgress.totalCount > 0
        ? Math.min(
            100,
            Math.floor(
              (persistenceProgress.checkedCount /
                persistenceProgress.totalCount) *
                100,
            ),
          )
        : null;
  else if (state?.phase === "catchup")
    percent = Number.isFinite(catchupPercent) ? catchupPercent : null;
  else if (state?.phase === "validation")
    percent =
      validationProgress.status === "completed"
        ? 100
        : validationProgress.totalCount > 0
          ? Math.min(
              100,
              Math.floor(
                (validationProgress.checkedCount /
                  validationProgress.totalCount) *
                  100,
              ),
            )
          : null;
  else percent = syncProgress.totalsReady ? syncProgress.percent : null;
  if (percent === null) {
    progress.dataset.indeterminate = "true";
    if (fill) fill.style.width = "30%";
    if (percentElement) percentElement.textContent = "...";
  } else {
    progress.removeAttribute("data-indeterminate");
    if (fill) fill.style.width = percent + "%";
    if (percentElement) percentElement.textContent = percent + "%";
  }
  if (track) {
    if (percent === null) {
      track.removeAttribute("aria-valuenow");
      track.setAttribute("aria-valuetext", message);
    } else {
      track.removeAttribute("aria-valuetext");
      track.setAttribute("aria-valuenow", String(percent));
    }
  }
  const barTextElement = document.getElementById("sync-bar-text");
  if (barTextElement) barTextElement.textContent = barText;
  const bar = document.getElementById("sync-bar");
  const barState = complete
    ? "synced"
    : state?.status === "failed"
      ? "error"
      : state?.status === "interrupted"
        ? "offline"
        : state?.status === "in_progress"
          ? "syncing"
          : "waiting";
  if (bar) bar.dataset.state = barState;
  const barDot = document.getElementById("sync-bar-dot");
  if (barDot) barDot.dataset.state = barState;
}

function updateFirstSyncUI(state = null) {
  _updateFirstSyncStatus(state);
  const panel = document.getElementById("first-sync-panel");
  if (!panel) return;
  const env = getFirebaseEnv();
  const isDev = env === "development";
  panel.style.display = isDev ? "none" : "";
  if (isDev) return;

  const title = document.getElementById("first-sync-title");
  const detail = document.getElementById("first-sync-detail");
  const action = document.getElementById("first-sync-action");
  const complete = state?.status === "completed" || _firstSyncCompleted;
  if (title)
    title.textContent = complete
      ? "Initial synchronization completed"
      : state?.status === "in_progress"
        ? state.phase === "preflight"
          ? "Checking First Sync readiness"
          : state.phase === "persistence" || state.phase === "validation"
            ? "Verifying downloaded business data"
            : "Downloading business data"
        : state?.status === "interrupted"
          ? "Synchronization interrupted"
          : state?.status === "failed"
            ? "Synchronization failed"
            : "Initial synchronization required";

  if (detail) {
    if (complete) {
      detail.textContent =
        "Business data is downloaded and verified on this device. Normal synchronization is active.";
    } else if (state?.phase === "counting") {
      detail.textContent =
        "Initial record totals are calculated from downloaded pages; no separate cloud count is requested.";
    } else if (state?.status === "in_progress") {
      if (state.phase === "preflight") {
        const preflight = state.preflightProgress || {};
        detail.textContent =
          "Checking this device and Firestore access: " +
          (preflight.checkedCount || 0) +
          " of " +
          (preflight.totalCount || FIRST_SYNC_STORES.length) +
          " collections.";
      } else if (state.phase === "persistence") {
        const persistence = state.persistenceProgress || {};
        detail.textContent =
          "Verifying locally saved download checkpoints: " +
          (persistence.checkedCount || 0) +
          " of " +
          (persistence.totalCount || FIRST_SYNC_STORES.length * 2) +
          ".";
      } else if (state.phase === "validation") {
        const validation = state.validationProgress || {};
        detail.textContent =
          validation.status === "in_progress"
            ? "Verifying " +
              (validation.currentStore || "local records").replace(/_/g, " ") +
              ": " +
              (validation.checkedCount || 0) +
              " of " +
              (validation.totalCount || 0) +
              " local records."
            : validation.status === "completed"
              ? "Local record and relationship checks are complete."
              : "Loading local records for verification before showing the percentage.";
      } else {
        const current = state.currentEntity || "preparing";
        const phase = state.phase === "catchup" ? "catch-up" : "initial";
        const checkpoint =
          state.entities?.[current]?.[
            state.phase === "catchup" ? "catchup" : "initial"
          ];
        detail.textContent =
          "Running " +
          phase +
          " download for " +
          current +
          (checkpoint
            ? " (" + (checkpoint.downloadedCount || 0) + " records)"
            : "") +
          ". Progress is saved on this device.";
      }
    } else if (state?.error) {
      detail.textContent =
        (state.currentEntity ? state.currentEntity + ": " : "") +
        state.error +
        " Progress is preserved; retry to resume.";
    } else if (!navigator.onLine) {
      detail.textContent =
        "An internet connection is required before initial synchronization can start.";
    } else {
      detail.textContent =
        "Download and verify the business data from Firebase before normal sync starts.";
    }
  }
  if (action) {
    action.style.display = complete ? "none" : "";
    action.disabled = _firstSyncRunning || !navigator.onLine;
    action.textContent =
      state?.status === "interrupted" || state?.status === "failed"
        ? "Resume / Retry Initial Synchronization"
        : state?.status === "in_progress"
          ? "Resume Initial Synchronization"
          : "Start Initial Synchronization";
  }
}

async function _saveFirstSyncState(state) {
  state.updatedAt = new Date().toISOString();
  await _syncMetaPut({ ...state, key: _firstSyncKey() });
  const progress = _firstSyncProgress(state);
  await _recordSyncEvent({
    type: "checkpoint",
    status: state.status || "in_progress",
    stage: state.phase || "initial",
    direction: "download",
    collection: state.currentEntity || "",
    message: progress.totalsReady
      ? progress.downloadedRecords +
        " of " +
        progress.totalRecords +
        " initial records checkpointed"
      : "Initial-sync checkpoint saved; total record count is not known yet",
  });
  updateFirstSyncUI(state);
}

async function _firstSyncApplyDocument(
  store,
  snapshot,
  localCache,
  matchingQueue,
) {
  const data = { ...snapshot.data(), fbId: snapshot.id };
  if (store === "sales" && _isDeletedSaleRemote(snapshot.id, data))
    return false;
  if (store === "finances" && _isDeletedFinanceRemote(snapshot.id, data))
    return false;
  return _applyRemoteRecord(
    store,
    data,
    snapshot.id,
    localCache,
    matchingQueue,
  );
}

function _firstSyncIsLiveDocument(store, snapshot) {
  const data = snapshot.data();
  if (data._syncDeleted) return false;
  if (store === "sales" && _isDeletedSaleRemote(snapshot.id, data)) return false;
  if (store === "finances" && _isDeletedFinanceRemote(snapshot.id, data))
    return false;
  return true;
}

function _firstSyncDocumentIdentity(store, record) {
  if (store === "items" && record.code) return "code:" + record.code;
  if (store === "shoe_sizes" && record.codeSize)
    return "codeSize:" + record.codeSize;
  if (store === "stock_moves") {
    const moveId = record.fbId || record.id;
    if (moveId != null) return "stockMove:" + moveId;
  }
  if (store === "business_days") {
    const date = record.businessDate || record.business_date;
    if (date) return "businessDate:" + date;
  }
  if (store === "customers" && record.customerId != null)
    return "customerId:" + record.customerId;
  if (store === "wishlist" && typeof stableWishFbId === "function") {
    return "wishlist:" + stableWishFbId({ ...record, fbId: "" });
  }
  if (store === "customer_txns") {
    return (
      "customerTxn:" +
      JSON.stringify([
        record.customerId,
        record.type,
        Number(record.amount || 0),
        Number(record.qty || 0),
        Number(record.unitPrice || 0),
        Number(record.totalValue || 0),
        record.itemName || "",
        record.paymentMethod || "",
        record.note || "",
        record.date,
        record.createdAt,
      ])
    );
  }
  return "";
}

function _firstSyncLocalIndex(store, rows) {
  const identities = new Set();
  for (const record of rows) {
    if (record.fbId) identities.add("fb:" + record.fbId);
    const identity = _firstSyncDocumentIdentity(store, record);
    if (identity) identities.add(identity);
  }
  return identities;
}

function _firstSyncLocalHasDocument(store, identities, snapshot) {
  const data = { ...snapshot.data(), fbId: snapshot.id };
  if (identities.has("fb:" + snapshot.id)) return true;
  const identity = _firstSyncDocumentIdentity(store, data);
  return Boolean(identity && identities.has(identity));
}

function _firstSyncProgress(state) {
  let downloadedRecords = 0;
  let totalRecords = 0;
  for (const store of FIRST_SYNC_STORES) {
    const checkpoints = state?.entities?.[store] || {};
    const initial = checkpoints.initial || {};
    const catchup = checkpoints.catchup || {};
    const entityTotal = Math.max(
      initial.totalCount || 0,
      catchup.totalCount || 0,
    );
    const entityDownloaded = Math.max(
      initial.downloadedCount || 0,
      catchup.downloadedCount || 0,
    );
    const hasEntityTotal =
      Number.isSafeInteger(initial.totalCount) ||
      Number.isSafeInteger(catchup.totalCount);
    totalRecords += entityTotal;
    downloadedRecords += hasEntityTotal
      ? Math.min(entityDownloaded, entityTotal)
      : entityDownloaded;
  }
  const totalsReadyFor = (phase) =>
    FIRST_SYNC_STORES.every((store) =>
      Number.isSafeInteger(state?.entities?.[store]?.[phase]?.totalCount),
    );
  const totalsReady =
    state?.status === "completed" ||
    (state?.phase !== "counting" &&
      totalsReadyFor("initial") &&
      (state?.phase !== "catchup" && state?.phase !== "validation"
        ? true
        : !state?.catchupIncrementalOnly && totalsReadyFor("catchup")));
  const percent =
    totalRecords > 0
      ? Math.min(100, Math.floor((downloadedRecords / totalRecords) * 100))
      : state?.status === "completed"
        ? 100
        : 0;
  return { downloadedRecords, totalRecords, percent, totalsReady };
}

function _prepareFirstSyncCatchup(state) {
  if (state.catchupIncrementalOnly) return false;
  for (const store of FIRST_SYNC_STORES) {
    const checkpoint = state.entities?.[store]?.catchup;
    if (!checkpoint)
      throw new Error("Missing catch-up checkpoint for " + store);
    checkpoint.status = "pending";
    checkpoint.downloadedCount = 0;
    checkpoint.totalCount = null;
    checkpoint.liveCount = 0;
    checkpoint.validatedCount = 0;
    checkpoint.lastDocumentId = null;
    checkpoint.lastUpdatedAt = null;
    checkpoint.catchupMode = "incremental";
  }
  state.catchupIncrementalOnly = true;
  return true;
}

async function _firstSyncPrepareTotals(state, phase) {
  if (phase === "catchup") {
    state.catchupIncrementalOnly = true;
    state.phase = phase;
    state.countingPhase = null;
    state.countingProgress = {
      checkedCount: 0,
      totalCount: 0,
      currentStore: null,
      retryAttempt: 0,
      incremental: true,
    };
    await _saveFirstSyncState(state);
    return {
      outcome:
        "Catch-up is timestamp-cursor based; no full collection count was requested",
    };
  }
  for (const store of FIRST_SYNC_STORES) {
    const checkpoint = state.entities[store][phase];
    if (
      checkpoint.status === "completed" &&
      (!Number.isSafeInteger(checkpoint.downloadedCount) ||
        !Number.isSafeInteger(checkpoint.liveCount) ||
        !Number.isSafeInteger(checkpoint.validatedCount))
    ) {
      checkpoint.status = "pending";
      checkpoint.downloadedCount = 0;
      checkpoint.totalCount = null;
      checkpoint.liveCount = 0;
      checkpoint.validatedCount = 0;
      checkpoint.lastDocumentId = null;
    } else if (checkpoint.status === "completed") {
      checkpoint.totalCount = checkpoint.downloadedCount || 0;
    } else {
      checkpoint.totalCount = null;
    }
  }
  state.phase = phase;
  state.countingPhase = null;
  state.currentEntity = null;
  state.countingProgress = {
    checkedCount: 0,
    totalCount: FIRST_SYNC_STORES.length,
    currentStore: null,
    retryAttempt: 0,
    derivedFromDownload: true,
  };
  delete state.countTotalsUnavailable;
  delete state.countTotalsUnavailableReason;
  await _saveFirstSyncState(state);
  return {
    outcome:
      "Initial record totals will be derived from paginated download results; no separate count query is needed",
  };
}

async function _firstSyncDownloadEntity(state, store, phase) {
  const {
    collection,
    documentId,
    getDocsFromServer,
    limit,
    orderBy,
    query,
    startAfter,
    where,
  } = window._fbImports;
  const collectionName = fbColName(store);
  const collectionRef = collection(fbDb, collectionName);
  const checkpoint = state.entities[store][phase];
  if (
    checkpoint.status === "completed" &&
    (!Number.isSafeInteger(checkpoint.downloadedCount) ||
      !Number.isSafeInteger(checkpoint.liveCount) ||
      !Number.isSafeInteger(checkpoint.validatedCount))
  ) {
    checkpoint.status = "pending";
    checkpoint.downloadedCount = 0;
    checkpoint.totalCount = null;
    checkpoint.liveCount = 0;
    checkpoint.validatedCount = 0;
    checkpoint.lastDocumentId = null;
  }
  if (checkpoint.status === "completed") return checkpoint;

  checkpoint.status = "downloading";
  await _saveFirstSyncState(state);
  let batchSize = _initialSyncPageSize(FIRST_SYNC_BATCH_SIZE);
  while (navigator.onLine) {
    const constraints = [];
    if (phase === "catchup") {
      if (
        !state.catchupIncrementalOnly ||
        typeof where !== "function" ||
        typeof orderBy !== "function" ||
        typeof documentId !== "function" ||
        typeof startAfter !== "function" ||
        typeof query !== "function"
      )
        throw new Error("Incremental First Sync catch-up is unavailable");
      if (
        typeof state.startedAt !== "string" ||
        !Number.isFinite(Date.parse(state.startedAt))
      )
        throw new Error("First Sync has no valid change-tracking cursor");
      constraints.push(where("_syncUpdatedAt", ">", state.startedAt));
      constraints.push(orderBy("_syncUpdatedAt"));
      constraints.push(orderBy(documentId()));
      if (checkpoint.lastUpdatedAt && checkpoint.lastDocumentId)
        constraints.push(
          startAfter(checkpoint.lastUpdatedAt, checkpoint.lastDocumentId),
        );
    } else {
      constraints.push(orderBy(documentId()));
      if (checkpoint.lastDocumentId)
        constraints.push(startAfter(checkpoint.lastDocumentId));
    }
    const pageSize = batchSize;
    const requestStartedAt = Date.now();
    constraints.push(limit(pageSize));
    const snap = await getDocsFromServer(query(collectionRef, ...constraints));
    const localCache = snap.size
      ? _createRemoteLocalCache(await dbAll(store))
      : null;
    const matchingQueue =
      snap.size && db.objectStoreNames.contains("sync_queue")
        ? await dbAll("sync_queue")
        : null;
    for (const remote of snap.docs) {
      await _firstSyncApplyDocument(
        store,
        remote,
        localCache,
        matchingQueue,
      );
    }
    const liveDocs = snap.docs.filter((remote) =>
      _firstSyncIsLiveDocument(store, remote),
    );
    if (liveDocs.length) {
      const localIndex = _firstSyncLocalIndex(store, localCache?.rows || []);
      const missing = liveDocs.find(
        (remote) => !_firstSyncLocalHasDocument(store, localIndex, remote),
      );
      if (missing)
        throw new Error(
          store + " record " + missing.id + " was not persisted locally",
        );
    }
    checkpoint.downloadedCount =
      (checkpoint.downloadedCount || 0) + snap.size;
    checkpoint.liveCount =
      (checkpoint.liveCount || 0) + liveDocs.length;
    checkpoint.validatedCount =
      (checkpoint.validatedCount || 0) + liveDocs.length;
    if (snap.size) {
      const lastDocument = snap.docs[snap.size - 1];
      checkpoint.lastDocumentId = lastDocument.id;
      if (phase === "catchup") {
        const lastUpdatedAt = lastDocument.data()._syncUpdatedAt;
        if (typeof lastUpdatedAt !== "string" || !lastUpdatedAt)
          throw new Error(
            "Catch-up record " +
              lastDocument.id +
              " has no usable update timestamp",
          );
        checkpoint.lastUpdatedAt = lastUpdatedAt;
      }
    }
    if (snap.size < pageSize) {
      checkpoint.status = "completed";
      if (phase !== "catchup")
        checkpoint.totalCount = checkpoint.downloadedCount || 0;
    }
    await _saveFirstSyncState(state);
    if (checkpoint.status === "completed") break;
    batchSize = _adaptSyncPageSize(
      pageSize,
      Date.now() - requestStartedAt,
      FIRST_SYNC_BATCH_SIZE,
    );
  }
  if (!navigator.onLine) throw new Error("Internet connection was lost");
  return checkpoint;
}

async function _validateFirstSync(state, onProgress = null) {
  const errors = [];
  for (const store of FIRST_SYNC_STORES) {
    const checkpoint = state.entities[store].catchup;
    const remoteCount = checkpoint.liveCount || 0;
    if ((checkpoint.validatedCount || 0) !== remoteCount) {
      errors.push(
        store + " count mismatch (cloud " + remoteCount + ", verified locally " +
          (checkpoint.validatedCount || 0) + ")",
      );
    }
  }

  const stores = [
    "items",
    "shoe_sizes",
    "customers",
    "customer_txns",
    "stock_moves",
  ];
  const records = {};
  const progress = {
    status: "counting",
    currentStore: stores[0],
    checkedCount: 0,
    totalCount: null,
  };
  const reportProgress = () => {
    if (onProgress) onProgress({ ...progress });
  };
  for (const store of stores) {
    progress.currentStore = store;
    reportProgress();
    records[store] = await dbAll(store);
  }
  progress.totalCount = stores.reduce(
    (total, store) => total + records[store].length,
    0,
  );
  progress.status = "in_progress";
  progress.currentStore = stores[0];
  reportProgress();
  const reportEvery = Math.max(1, Math.ceil(progress.totalCount / 100));
  const advance = (store) => {
    progress.currentStore = store;
    progress.checkedCount++;
    if (
      progress.checkedCount % reportEvery === 0 ||
      progress.checkedCount === progress.totalCount
    )
      reportProgress();
  };

  const itemCodes = new Set();
  const itemIds = new Set();
  for (const item of records.items) {
    if (item.code != null && item.code !== "")
      itemCodes.add(String(item.code));
    for (const id of [item.id, item.fbId]) {
      if (id != null && id !== "") itemIds.add(String(id));
    }
    advance("items");
  }
  const orphanSizes = [];
  for (const size of records.shoe_sizes) {
    const linkedById =
      size.itemId != null && itemIds.has(String(size.itemId));
    const linkedByCode =
      size.itemCode != null && itemCodes.has(String(size.itemCode));
    if (!linkedById && !linkedByCode)
      orphanSizes.push(size);
    advance("shoe_sizes");
  }
  if (orphanSizes.length)
    errors.push("shoe_sizes has " + orphanSizes.length + " missing item link(s)");

  const customerIds = new Set();
  for (const customer of records.customers) {
    for (const id of [customer.id, customer.customerId, customer.fbId]) {
      if (id != null) customerIds.add(String(id));
    }
    advance("customers");
  }
  const orphanTransactions = [];
  for (const txn of records.customer_txns) {
    if (
      txn.customerId != null &&
      !customerIds.has(String(txn.customerId))
    )
      orphanTransactions.push(txn);
    else if (txn.customerId == null) orphanTransactions.push(txn);
    advance("customer_txns");
  }
  if (orphanTransactions.length)
    errors.push(
      "customer_txns has " +
        orphanTransactions.length +
        " missing customer link(s)",
    );
  const stockReconciliation = window.StockReconciliation;
  if (!stockReconciliation?.createLedgerReport)
    throw new Error("Stock ledger validation is unavailable");
  const ledger = stockReconciliation.createLedgerReport({
    items: records.items,
    shoe_sizes: records.shoe_sizes,
    stock_moves: records.stock_moves,
  });
  const stockFindings = ledger.rows.filter(
    (row) => row.comparable && row.delta !== 0,
  );
  state.validationReport = {
    checkedAt: new Date().toISOString(),
    checkedCount: progress.totalCount,
    shoeSizes: records.shoe_sizes.length,
    orphanShoeSizes: orphanSizes.length,
    customerTransactions: records.customer_txns.length,
    orphanCustomerTransactions: orphanTransactions.length,
    stockLedger: {
      comparable: ledger.comparable,
      notComparable: ledger.notComparable,
      driftCount: stockFindings.length,
      findings: stockFindings.slice(0, 100),
    },
  };
  for (const move of records.stock_moves) advance("stock_moves");
  progress.status = "completed";
  progress.checkedCount = progress.totalCount;
  progress.currentStore = null;
  reportProgress();
  return errors;
}

async function ensureFirstSync() {
  if (getFirebaseEnv() === "development") return true;
  if (!fbReady || !fbDb) return false;
  if (_firstSyncCompleted) return true;
  let state = await _firstSyncState();
  if (state && state.syncVersion !== FIRST_SYNC_VERSION) state = null;
  if (state?.status === "completed") {
    _firstSyncCompleted = true;
    updateFirstSyncUI(state);
    return true;
  }
  if (!navigator.onLine) {
    state = state || {
      deviceId: _syncClient(),
      businessId:
        getFirebaseEnvConfig().projectId +
        ":" +
        (getFirebaseEnvConfig().collectionPrefix || "production"),
      syncVersion: FIRST_SYNC_VERSION,
      entities: Object.fromEntries(
        FIRST_SYNC_STORES.map((store) => [
          store,
          {
            initial: { status: "pending", downloadedCount: 0 },
            catchup: { status: "pending", downloadedCount: 0, liveCount: 0 },
          },
        ]),
      ),
    };
    state.status = "interrupted";
    state.error = "Internet connection is unavailable";
    await _saveFirstSyncState(state);
    return false;
  }

  return _withSyncLock(async () => {
    state = await _firstSyncState();
    if (state && state.syncVersion !== FIRST_SYNC_VERSION) state = null;
    if (state?.status === "completed") {
      _firstSyncCompleted = true;
      updateFirstSyncUI(state);
      return true;
    }
    if (!(await _acquireSyncLease())) {
      state = await _firstSyncState();
      updateFirstSyncUI(state);
      toast("Initial synchronization is active in another tab.", "");
      return false;
    }
    if (!state) {
      state = {
        deviceId: _syncClient(),
        businessId:
          getFirebaseEnvConfig().projectId +
          ":" +
          (getFirebaseEnvConfig().collectionPrefix || "production"),
        syncVersion: FIRST_SYNC_VERSION,
        status: "not_started",
        startedAt: null,
        completedAt: null,
        currentEntity: null,
        entities: Object.fromEntries(
          FIRST_SYNC_STORES.map((store) => [
            store,
            {
              initial: { status: "pending", downloadedCount: 0 },
              catchup: {
                status: "pending",
                downloadedCount: 0,
                liveCount: 0,
              },
            },
          ]),
        ),
      };
    }
    const resumed =
      state.status === "in_progress" ||
      state.status === "interrupted" ||
      state.status === "failed";
    const savedInitializationStatus = state.status;
    const ownsSession = !_activeSyncSession;
    const syncSession =
      _activeSyncSession ||
      (await _beginSyncSession(
        resumed ? "first-sync-resumed" : "first-sync",
      ));
    const downloadedBefore = _firstSyncProgress(state).downloadedRecords;
    let sessionStatus = "failed";
    _firstSyncRunning = true;
    state.status = "in_progress";
    state.error = null;
    state.phase = "preflight";
    state.currentEntity = "readiness";
    state.preflightProgress = { checkedCount: 0, totalCount: FIRST_SYNC_STORES.length };
    state.startedAt = state.startedAt || new Date().toISOString();
    try {
      await _saveFirstSyncState(state);
      updateFirstSyncUI(state);
      setFbStatus("syncing");
      await _runSyncStage(
        syncSession,
        {
          stageId: "REGISTER_DEVICE",
          name: "Register this browser for First Sync",
          sequence: 3,
        },
        async () => {
          const registration = await _registerLocalFirstSyncDevice();
          return {
            processedCount: 1,
            successCount: 1,
            outcome:
              "Stable local device identity " +
              registration.deviceId +
              " is registered for this environment",
          };
        },
      );
      await _runSyncStage(
        syncSession,
        {
          stageId: "CHECK_INITIALIZATION",
          name: "Check local initialization state",
          sequence: 4,
        },
        async () => {
          if (savedInitializationStatus === "completed")
            throw new Error(
              "Initialization completed in another tab; reconnect before retrying",
            );
          return {
            processedCount: 1,
            successCount: 1,
            outcome: resumed
              ? "Saved local First Sync checkpoints will be resumed"
              : "Saved local initialization status is " +
                (savedInitializationStatus || "not started"),
          };
        },
      );
      await _runSyncStage(
        syncSession,
        {
          stageId: "VALIDATE_CONNECTIVITY",
          name: "Verify Firestore access",
          totalCount: FIRST_SYNC_STORES.length,
          sequence: 5,
        },
        () =>
          _probeFirstSyncConnectivity((progress) => {
            state.preflightProgress = progress;
            updateFirstSyncUI(state);
          }),
      );
      await _runSyncStage(
        syncSession,
        {
          stageId: "PREPARE_INITIAL_SYNC",
          name: "Prepare local First Sync checkpoints",
          sequence: 6,
        },
        async () => {
          await _saveFirstSyncState(state);
          return {
            outcome:
              "Local resume checkpoints are ready; Firestore does not provide a consistent multi-collection snapshot through this client workflow",
          };
        },
      );
      const phases = ["initial", "catchup"];
      for (let phaseIndex = 0; phaseIndex < phases.length; phaseIndex++) {
        const phase = phases[phaseIndex];
        if (!navigator.onLine) throw new Error("Internet connection was lost");
        if (phase === "catchup" && _prepareFirstSyncCatchup(state))
          await _saveFirstSyncState(state);
        state.phase = phase;
        state.currentEntity = null;
        await _runSyncStage(
          syncSession,
          {
            stageId: "FIRST_SYNC_COUNT_" + phase.toUpperCase(),
            name:
              phase === "initial"
                ? "Prepare initial download totals"
                : "Prepare incremental catch-up",
            sequence: 7 + phaseIndex * (FIRST_SYNC_STORES.length + 1),
          },
          () => _firstSyncPrepareTotals(state, phase),
        );
        for (
          let storeIndex = 0;
          storeIndex < FIRST_SYNC_STORES.length;
          storeIndex++
        ) {
          const store = FIRST_SYNC_STORES[storeIndex];
          if (!navigator.onLine) throw new Error("Internet connection was lost");
          state.currentEntity = store;
          state.phase = phase;
          await _saveFirstSyncState(state);
          await _runSyncStage(
            syncSession,
            {
              stageId:
                "FIRST_SYNC_" + phase.toUpperCase() + "_" + store.toUpperCase(),
              name:
                (phase === "initial" ? "Initial download · " : "Catch-up · ") +
                store,
              totalCount:
                state.entities[store][phase].totalCount || 0,
              checkpoint:
                state.entities[store][phase].lastDocumentId || "",
              sequence:
                8 +
                phaseIndex * (FIRST_SYNC_STORES.length + 1) +
                storeIndex,
              entity: store,
            },
            async (stage) => {
              const checkpoint = state.entities[store][phase];
              try {
                const result = await _firstSyncDownloadEntity(
                  state,
                  store,
                  phase,
                );
                stage.checkpoint = result.lastDocumentId || "";
                stage.totalCount = result.totalCount || 0;
                stage.processedCount = result.downloadedCount || 0;
                stage.successCount = result.downloadedCount || 0;
                return result;
              } catch (error) {
                stage.checkpoint = checkpoint.lastDocumentId || "";
                stage.totalCount = checkpoint.totalCount || 0;
                stage.processedCount = checkpoint.downloadedCount || 0;
                stage.successCount = checkpoint.downloadedCount || 0;
                throw error;
              }
            },
          );
        }
      }

      state.currentEntity = "persistence";
      state.phase = "persistence";
      state.persistenceProgress = {
        checkedCount: 0,
        totalCount: FIRST_SYNC_STORES.length * 2,
      };
      await _saveFirstSyncState(state);
      await _runSyncStage(
        syncSession,
        {
          stageId: "PERSIST_LOCAL_DATA",
          name: "Verify downloaded data and checkpoints",
          totalCount: FIRST_SYNC_STORES.length * 2,
          sequence: 29,
        },
        async () =>
          _verifyFirstSyncPersistence(state, (progress) => {
            state.persistenceProgress = progress;
            updateFirstSyncUI(state);
          }),
      );

      state.currentEntity = "validation";
      state.phase = "validation";
      await _saveFirstSyncState(state);
      await _runSyncStage(
        syncSession,
        {
          stageId: "VALIDATE_INITIAL_DATA",
          name: "Validate initial data",
          sequence: 30,
        },
        async () => {
          const errors = await _validateFirstSync(state, (progress) => {
            state.validationProgress = progress;
            updateFirstSyncUI(state);
          });
          await _saveFirstSyncState(state);
          if (errors.length) throw new Error(errors.join("; "));
          const stock = state.validationReport?.stockLedger || {};
          return {
            processedCount:
              state.validationProgress?.checkedCount || 0,
            successCount:
              state.validationProgress?.checkedCount || 0,
            outcome:
              "Local records and relationships validated; " +
              (stock.driftCount || 0) +
              " stock-ledger variance(s) reported without changing inventory",
          };
        },
      );

      await _runSyncStage(
        syncSession,
        {
          stageId: "COMPLETE_INITIALIZATION",
          name: "Complete First Sync",
          sequence: 31,
        },
        async () => {
          const initializedCursors =
            await _commitFirstSyncCursorBaseline(state);
          state.status = "completed";
          state.completedAt = new Date().toISOString();
          state.currentEntity = null;
          state.phase = "completed";
          await _saveFirstSyncState(state);
          await _markLocalFirstSyncDeviceComplete();
          return {
            processedCount: initializedCursors,
            successCount: initializedCursors,
            outcome:
              "Verified initialization and incremental pull cursors were saved locally",
          };
        },
      );
      await _runSyncStage(
        syncSession,
        {
          stageId: "HANDOVER_NORMAL_SYNC",
          name: "Enable normal synchronization",
          sequence: 32,
        },
        async () => {
          _firstSyncCompleted = true;
          return {
            outcome:
              "First Sync verified; normal sync is enabled after initialization",
          };
        },
      );
      await _runSyncStage(
        syncSession,
        {
          stageId: "DEVICE_READY_FOR_USE",
          name: "Device ready for use",
          sequence: 33,
        },
        async () => ({
          processedCount: 1,
          successCount: 1,
          outcome:
            "First Sync is verified and normal synchronization is enabled",
        }),
      );
      sessionStatus = "completed";
      if (_syncChannel)
        _syncChannel.postMessage({ type: "first-sync-completed" });
      return true;
    } catch (error) {
      _firstSyncCompleted = false;
      state.status = navigator.onLine ? "failed" : "interrupted";
      sessionStatus = state.status;
      state.error = error.message || String(error);
      await _saveFirstSyncState(state);
      setFbStatus(navigator.onLine ? "error" : "off");
      console.error("[FIRST SYNC]", error);
      return false;
    } finally {
      syncSession.downloadedRecords += Math.max(
        0,
        _firstSyncProgress(state).downloadedRecords - downloadedBefore,
      );
      if (sessionStatus !== "completed") syncSession.failedRecords++;
      _firstSyncRunning = false;
      await _releaseSyncLease();
      if (ownsSession)
        await _finishSyncSession(
          syncSession,
          sessionStatus,
          sessionStatus === "completed" ? "" : state.error || "",
        );
      else await _saveSyncSession(syncSession);
      updateFirstSyncUI(state);
    }
  });
}

async function startFirstSync() {
  if (getFirebaseEnv() === "development") return;
  if (!navigator.onLine) {
    toast("Connect to the internet before starting initial synchronization.", "err");
    updateFirstSyncUI(await _firstSyncState());
    return;
  }
  if (!fbReady || !fbDb) {
    await initFirebase();
    return;
  }
  try {
    const completed = await ensureFirstSync();
    if (completed) await initFirebase();
  } catch (error) {
    console.error("[FIRST SYNC] could not start:", error);
    toast("Initial synchronization could not start: " + error.message, "err");
    updateFirstSyncUI(await _firstSyncState());
  }
}

function _setSyncProgress(mode, done, total, activity = "") {
  if (_syncProgressClearTimer) clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = null;
  const hasTotal = mode !== "waiting" && Number.isFinite(total) && total > 0;
  _syncState = {
    ..._syncState,
    phase: mode,
    done,
    total: hasTotal ? total : 0,
  };
  _broadcastSyncStatus();
  const el = document.getElementById("sync-progress");
  const fill = document.getElementById("sync-progress-fill");
  const label = document.getElementById("sync-progress-label");
  const count = document.getElementById("sync-progress-count");
  const percentEl = document.getElementById("sync-progress-percent");
  const track = el && el.querySelector(".sync-progress-track");
  if (!el || !fill || !label || !count || !percentEl || !track) return;
  const percent = hasTotal
    ? Math.min(100, Math.round((done / total) * 100))
    : null;
  el.hidden = false;
  el.dataset.mode = mode;
  el.dataset.indeterminate = String(percent === null);
  label.textContent =
    mode === "pull"
      ? "Downloading"
      : mode === "push"
        ? "Uploading"
        : mode === "waiting"
          ? "Waiting to upload"
          : mode === "error"
            ? "Sync needs attention"
            : "Syncing";
  count.textContent =
    mode === "waiting"
      ? activity || "Changes queued"
      : percent === null
        ? mode === "error"
          ? "See details below"
          : "In progress"
        : done + " of " + total + " changes";
  fill.style.width = percent === null ? "30%" : percent + "%";
  percentEl.textContent = percent === null ? "..." : percent + "%";
  if (percent === null) {
    track.removeAttribute("aria-valuenow");
    track.setAttribute("aria-valuetext", activity || "Progress is being prepared");
  } else {
    track.removeAttribute("aria-valuetext");
    track.setAttribute("aria-valuenow", String(percent));
  }
  const activityElement = document.getElementById("sync-progress-activity");
  if (activityElement) activityElement.textContent = activity;
}

function _clearSyncProgress() {
  if (_syncProgressClearTimer) clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = null;
  const el = document.getElementById("sync-progress");
  const fill = document.getElementById("sync-progress-fill");
  const label = document.getElementById("sync-progress-label");
  const count = document.getElementById("sync-progress-count");
  const percent = document.getElementById("sync-progress-percent");
  const track = el && el.querySelector(".sync-progress-track");
  if (!el) return;
  el.hidden = false;
  el.dataset.mode = "complete";
  if (label) label.textContent = "Up to date";
  if (count) count.textContent = "No changes waiting";
  if (fill) fill.style.width = "100%";
  if (percent) percent.textContent = "100%";
  el.removeAttribute("data-indeterminate");
  const activity = document.getElementById("sync-progress-activity");
  if (activity) activity.textContent = "";
  if (track) {
    track.removeAttribute("aria-valuetext");
    track.setAttribute("aria-valuenow", "100");
  }
}

function _scheduleClearSyncProgress() {
  if (_syncProgressClearTimer) clearTimeout(_syncProgressClearTimer);
  _syncProgressClearTimer = setTimeout(() => {
    _syncProgressClearTimer = null;
    _clearSyncProgress();
  }, 700);
}

async function _moveQueueEntryToDeadLetter(entry, error) {
  if (
    !entry ||
    !db ||
    !db.objectStoreNames.contains("sync_dead_letters") ||
    !db.objectStoreNames.contains("sync_queue")
  )
    throw new Error("Sync queue or dead-letter storage is unavailable");
  const deadLetter = {
    opId: entry.opId || null,
    collection: entry.collection,
    recordKey: entry.recordKey,
    operation: entry.operation,
    payload: entry.payload || {},
    attempts: entry.attempts || 0,
    createdAt: entry.createdAt || Date.now(),
    failedAt: Date.now(),
    lastError: _safeSyncLogText(error && (error.message || String(error))),
    errorCode: entry.errorCode || (error && error.code) || "unknown",
    errorCategory: entry.errorCategory || "unknown",
    retryable: entry.retryable !== false,
    status: "dead-letter",
  };
  await new Promise((resolve, reject) => {
    const tx = db.transaction(["sync_dead_letters", "sync_queue"], "readwrite");
    tx.objectStore("sync_dead_letters").add(deadLetter);
    tx.objectStore("sync_queue").delete(entry.id);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () =>
      reject(tx.error || new Error("Could not persist failed sync operation"));
    tx.onabort = () =>
      reject(tx.error || new Error("Failed sync operation was not archived"));
  });
}

function _classifySyncError(error) {
  const rawCode = String(
    (error && (error.code || error.name)) || "unknown",
  ).toLowerCase();
  const code = rawCode.replace(/^firestore\//, "");
  const message = _safeSyncLogText(
    (error && error.message) || String(error || "Unknown error"),
  );

  if (
    [
      "unavailable",
      "deadline-exceeded",
      "network-request-failed",
      "timeout",
      "timeouterror",
      "aborted",
      "internal",
    ].includes(code)
  )
    return { code, category: "network", retryable: true, blocksQueue: true, message };
  if (code === "resource-exhausted")
    return { code, category: "quota", retryable: true, blocksQueue: true, message };
  if (code === "permission-denied" || code === "unauthenticated")
    return {
      code,
      category: "authorization",
      retryable: false,
      blocksQueue: true,
      message,
    };
  if (code === "failed-precondition")
    return {
      code,
      category: "schema",
      retryable: false,
      blocksQueue: true,
      message,
    };
  if (code === "sync-conflict")
    return {
      code,
      category: "conflict",
      retryable: false,
      blocksQueue: false,
      message,
    };
  if (code === "sync-lease-lost")
    return {
      code,
      category: "concurrency",
      retryable: true,
      blocksQueue: true,
      message,
    };
  if (
    ["invalid-argument", "dataerror", "datacloneerror"].includes(code)
  )
    return {
      code,
      category: "validation",
      retryable: false,
      blocksQueue: false,
      message,
    };
  if (code === "not-found")
    return {
      code,
      category: "missing-dependency",
      retryable: false,
      blocksQueue: false,
      message,
    };
  if (["already-exists", "constrainterror"].includes(code))
    return {
      code,
      category: "duplicate",
      retryable: false,
      blocksQueue: false,
      message,
    };
  if (["quotaexceedederror", "invalidstateerror"].includes(code))
    return {
      code,
      category: "storage",
      retryable: false,
      blocksQueue: true,
      message,
    };
  return {
    code,
    category: "unknown",
    retryable: true,
    blocksQueue: true,
    message,
  };
}

function _syncRetryDelay(attempt, random = Math.random) {
  const connection =
    typeof navigator !== "undefined" ? navigator.connection : null;
  const base = Math.min(
    120000,
    2000 * Math.pow(2, Math.min(Math.max(Number(attempt) - 1, 0), 6)),
  );
  const multiplier =
    connection?.saveData || connection?.effectiveType === "slow-2g"
      ? 2
      : connection?.effectiveType === "2g"
        ? 1.5
        : 1;
  return Math.min(120000, Math.round(base * multiplier * (0.5 + random())));
}

function _syncNetworkInfo() {
  const connection =
    typeof navigator !== "undefined" ? navigator.connection : null;
  return {
    effectiveType: connection?.effectiveType || "",
    saveData: Boolean(connection?.saveData),
  };
}

function _initialSyncPageSize(maximum, network = _syncNetworkInfo()) {
  let ratio = 1;
  if (network.saveData || network.effectiveType === "2g") ratio = 0.5;
  if (network.effectiveType === "slow-2g") ratio = 0.25;
  if (network.effectiveType === "3g") ratio = Math.min(ratio, 0.75);
  return Math.max(1, Math.floor(maximum * ratio));
}

function _adaptSyncPageSize(current, durationMs, maximum, network = _syncNetworkInfo()) {
  if (durationMs >= 5000) return Math.max(1, Math.floor(current / 2));
  if (
    durationMs < 800 &&
    !network.saveData &&
    !["slow-2g", "2g"].includes(network.effectiveType) &&
    current < maximum
  )
    return Math.min(maximum, current + Math.max(1, Math.floor(current / 4)));
  return current;
}

async function _readDeadLetters() {
  if (!db || !db.objectStoreNames.contains("sync_dead_letters")) return [];
  return dbAll("sync_dead_letters");
}

window._readDeadLetters = _readDeadLetters;

// ══════════════════════════════════════════════════════════════════
// SYNC VERSION SYSTEM
// Every Firestore write bumps a global version counter.
// Each device tracks the last version it processed.
// When cloud version > local version (from another device) → auto-pull.
// ══════════════════════════════════════════════════════════════════
/**
 * Update the sync dot next to the username.
 * Uses only local state — no Firestore reads needed.
 * red=offline  orange=local ahead  yellow=cloud ahead  purple=in sync
 */
async function updateSyncDot() {
  _scheduleSyncManagementRefresh();
  const badge = document.getElementById("sync-dot");
  const badgeLbl = document.getElementById("sync-badge-label");
  const barDot = document.getElementById("sync-bar-dot");
  const barText = document.getElementById("sync-bar-text");
  const bar = document.getElementById("sync-bar");

  // Helper — apply state to all sync UI elements at once
  function _applySyncState(
    state,
    label,
    barMsg,
    allowUploadRetry = state === "ahead",
  ) {
    // Badge next to username
    if (badge) badge.dataset.state = state;
    if (badgeLbl) badgeLbl.textContent = label;
    // Sync bar
    if (bar) bar.dataset.state = state;
    if (barDot) barDot.dataset.state = state;
    if (barText) barText.textContent = barMsg;
    // Context buttons
    const btnPush = document.getElementById("ssb-btn-push");
    const btnPull = document.getElementById("ssb-btn-pull");
    const btnSync = document.getElementById("ssb-btn-sync");
    const btnOffline = document.getElementById("ssb-btn-offline");
    // Sync button remains available whenever Firebase is reachable.
    if (btnPush) btnPush.style.display = allowUploadRetry ? "flex" : "none";
    if (btnPull) btnPull.style.display = state === "behind" ? "flex" : "none";
    if (btnSync) btnSync.style.display = state !== "offline" ? "flex" : "none";
    if (btnOffline)
      btnOffline.style.display = state === "offline" ? "flex" : "none";
    // Highlight Sync in red when there's an error.
    if (btnSync)
      btnSync.style.borderColor = state === "error" ? "rgba(220,38,38,.6)" : "";
  }

  // Offline / not connected
  if (!navigator.onLine) {
    _applySyncState(
      "offline",
      "Offline",
      "No internet · changes stay on this device",
    );
    return;
  }
  if (!fbReady || !fbDb) {
    _applySyncState(
      "offline",
      "Not connected",
      "Firebase unavailable · reconnect to sync",
    );
    return;
  }

  try {
    const deadLetters = await _readDeadLetters();
    const queuedFailures = db.objectStoreNames.contains("sync_queue")
      ? (await dbAll("sync_queue")).filter(
          (entry) => entry.status === "dead-letter",
        )
      : [];
    const retainedFailureCount = deadLetters.length + queuedFailures.length;
    if (retainedFailureCount) {
      _applySyncState(
        "error",
        retainedFailureCount === 1 ? "Failed change" : "Failed changes",
        retainedFailureCount +
          (retainedFailureCount === 1
            ? " failed change retained for review · open Sync Management"
            : " failed changes retained for review · open Sync Management"),
      );
      return;
    }

    // 1. Push failures
    if (_pushFailCount > 0) {
      const noun = _pushFailCount === 1 ? "change" : "changes";
      _applySyncState(
        "error",
        "Upload failed",
        _pushFailCount + " " + noun + " failed to upload · tap Upload to retry",
        true,
      );
      return;
    }

    // 2. Unsynced local items (no fbId)
    const localItems = await dbAll("items");
    const unsynced = localItems.filter((i) => i.id && !i.fbId);
    if (unsynced.length) {
      _applySyncState(
        "ahead",
        "Not uploaded",
        unsynced.length +
          (unsynced.length === 1
            ? " item not uploaded yet · retry while the app is open"
            : " items not uploaded yet · retry while the app is open"),
      );
      return;
    }

    // 3. Pending local operations
    const queuedOperations = db.objectStoreNames.contains("sync_queue")
      ? await dbAll("sync_queue")
      : [];
    const pending = queuedOperations.filter(
      (q) => q.status !== "done",
    ).length;
    const blockedCount = queuedOperations.filter(
      (q) => q.status === "blocked",
    ).length;
    if (pending) {
      const noun = pending === 1 ? "change" : "changes";
      if (blockedCount) {
        _applySyncState(
          "ahead",
          "Waiting for dependency",
          blockedCount +
          (blockedCount === 1
            ? " change is waiting for a required record · see Sync Management"
            : " changes are waiting for required records · see Sync Management"),
        );
      } else if (_lastSyncError) {
        _applySyncState(
          "error",
          "Sync needs attention",
          pending + " " + noun + " waiting · " + _lastSyncError,
        );
      } else {
        _setSyncProgress(
          "waiting",
          0,
          0,
          pending + " " + noun + " queued",
        );
        _applySyncState(
          "ahead",
          "Waiting to upload",
          "Waiting to upload · resumes while the app is open",
        );
      }
      return;
    }

    // 4. All known local changes have been acknowledged. Realtime listeners
    // handle cloud changes; visibility/online recovery performs a full pull.
    const now = new Date().toLocaleTimeString("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
    });
    _applySyncState(
      "synced",
      "Up to date",
      "All changes synced · " + now,
    );
    _clearSyncProgress();
  } catch (e) {
    _lastSyncError = e.message || "Could not read local sync state";
    _applySyncState(
      "error",
      "Sync status unavailable",
      "Could not verify sync status · tap Sync to retry",
    );
    console.error("[SYNC] failed to read sync status:", e);
  }
}
window.updateSyncDot = updateSyncDot;

/** Push only — upload local changes to cloud */
async function syncPushOnly() {
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Not connected", "err");
    return;
  }
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    toast("Complete initial synchronization before uploading changes.", "err");
    return;
  }
  setFbStatus("syncing");
  try {
    const result = await runNormalSync({
      push: true,
      pull: false,
      reason: "manual-push",
      silent: true,
    });
    if (result.status === "partial") throw new Error(result.pushError);
    _pushFailCount = 0;
    _lastSyncError = null;
    setFbStatus("on");
    toast("Changes uploaded ✓", "ok");
  } catch (e) {
    _lastSyncError = e.message || "Upload failed";
    setFbStatus("error");
    toast("Upload failed: " + e.message, "err");
  }
  await updateSyncDot();
}
window.syncPushOnly = syncPushOnly;

/** Pull only — download cloud changes to this device */
async function syncPullOnly() {
  if (!navigator.onLine || !fbReady || !fbDb) {
    toast("Not connected", "err");
    return;
  }
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    toast("Complete initial synchronization before downloading changes.", "err");
    return;
  }
  setFbStatus("syncing");
  try {
    await runNormalSync({
      push: false,
      pull: true,
      reason: "manual-pull",
      silent: true,
    });
    await refreshUI({ sync: false });
    setFbStatus("on");
    toast("Changes downloaded ✓", "ok");
  } catch (e) {
    toast("Download failed: " + e.message, "err");
  }
  await updateSyncDot();
}
window.syncPullOnly = syncPullOnly;

/** Retry Firebase connection when offline */
async function retryConnection() {
  toast("Reconnecting…", "");
  try {
    await initFirebase();
  } catch (e) {
    toast("Connection failed: " + e.message, "err");
  }
}
window.retryConnection = retryConnection;

/** Toggle the sync panel from the header badge. */
function openSyncPanel() {
  const bar = document.getElementById("sync-bar");
  if (!bar) return;
  const isOpening = bar.style.display !== "flex";
  bar.style.display = isOpening ? "flex" : "none";
  const badge = document.getElementById("sync-dot");
  if (badge) badge.setAttribute("aria-expanded", String(isOpening));
  if (isOpening) updateSyncDot();
}
window.openSyncPanel = openSyncPanel;

function _mergeNormalSyncOptions(first, next) {
  if (!first) return { ...next };
  return {
    ...first,
    ...next,
    push: first.push || next.push,
    pull: first.pull || next.pull,
    fullPull: first.fullPull || next.fullPull,
    pushAfterPull: first.pushAfterPull || next.pushAfterPull,
    normalizeAfterPull: first.normalizeAfterPull || next.normalizeAfterPull,
    silent: first.silent && next.silent,
    reasons: Array.from(
      new Set([].concat(first.reasons || [], next.reasons || []).filter(Boolean)),
    ),
  };
}

function runNormalSync(options = {}) {
  const requested = {
    push: options.push !== false,
    pull: options.pull !== false,
    fullPull: options.fullPull === true,
    pushAfterPull: options.pushAfterPull === true,
    normalizeAfterPull: options.normalizeAfterPull === true,
    silent: options.silent !== false,
    reasons: [options.reason || "requested"],
  };
  if (_normalSyncPromise) {
    _normalSyncRerunOptions = _mergeNormalSyncOptions(
      _normalSyncRerunOptions,
      requested,
    );
    return _normalSyncPromise;
  }
  const run = async () => {
    let current = requested;
    let result;
    let unresolvedPartial = null;
    while (current) {
      _normalSyncRerunOptions = null;
      result = await _executeNormalSync(current);
      if (result.status === "partial") unresolvedPartial = result;
      else if (current.push) unresolvedPartial = null;
      current = _normalSyncRerunOptions;
    }
    return unresolvedPartial
      ? { ...result, status: "partial", pushError: unresolvedPartial.pushError }
      : result;
  };
  _normalSyncPromise = run().finally(() => {
    _normalSyncPromise = null;
  });
  return _normalSyncPromise;
}

async function _executeNormalSync(options) {
  const ownsSession = !_activeSyncSession;
  const session =
    _activeSyncSession ||
    (await _beginSyncSession(
      options.push && options.pull ? "normal-full" : options.push ? "normal-push" : "normal-pull",
    ));
  let sessionStatus = "failed";
  let leaseAcquired = false;
  let runError = null;
  let pushIssue = null;
  let pullResult = null;
  let leaseRenewalTimer = null;
  let leaseRenewalPromise = Promise.resolve();
  let leaseRenewalError = null;
  const firstRunStageIndex = (session.stages || []).length;
  let releaseStageRecorded = false;
  const verifyLeaseRenewal = async () => {
    await leaseRenewalPromise;
    if (leaseRenewalError) throw leaseRenewalError;
  };

  if (!options.silent) {
    setFbStatus("syncing");
    toast("Syncing…", "");
  }

  try {
    await _runSyncStage(
      session,
      {
        stageId: "TRIGGER_SYNC",
        name: "Accept synchronization trigger",
        sequence: 1,
      },
      async () => ({
        outcome:
          "Accepted " +
          (options.reasons || ["requested"]).join(", ") +
          " trigger; concurrent requests will be coalesced",
      }),
    );
    await _runSyncStage(
      session,
      {
        stageId: "PRECHECK_SYNC",
        name: "Validate synchronization readiness",
        sequence: 2,
      },
      async () => {
        await _updateLocalDeviceHealth("started");
        if (!navigator.onLine) throw new Error("No internet connection");
        if (!fbReady || !fbDb) throw new Error("Firebase is not connected");
        if (!_firstSyncCompleted && getFirebaseEnv() !== "development")
          throw new Error("Complete First Sync before normal synchronization");
        if (_firstSyncRunning)
          throw new Error("First Sync is active; normal sync must wait");
        if (!db || !db.objectStoreNames.contains("sync_queue"))
          throw new Error("The local sync queue is unavailable");
        if (db.version !== DB_VER)
          throw new Error(
            "Local database schema " +
              db.version +
              " is not compatible with app schema " +
              DB_VER,
          );
        return {
          processedCount: 1,
          successCount: 1,
          outcome:
            "Firebase, local outbox and First Sync state are ready for " +
            (options.push && options.pull
              ? "upload and download"
              : options.push
                ? "upload"
                : "download"),
        };
      },
    );

    await _withSyncLock(async () => {
      try {
        await _runSyncStage(
          session,
          {
            stageId: "ACQUIRE_SYNC_LOCK",
            name: "Acquire shared synchronization lease",
            sequence: 3,
          },
          async () => {
            if (_firstSyncRunning)
              throw new Error("First Sync became active before the lock was acquired");
            if (!(await _acquireSyncLease()))
              throw new Error("Another sync worker owns the device lease");
            leaseAcquired = true;
            leaseRenewalTimer = setInterval(() => {
              if (leaseRenewalError) return;
              leaseRenewalPromise = leaseRenewalPromise
                .then(async () => {
                  if (!(await _renewSyncLease()))
                    throw new Error("Sync lease ownership was lost");
                })
                .catch((error) => {
                  leaseRenewalError = error;
                });
            }, 40000);
            return {
              processedCount: 1,
              successCount: 1,
              outcome: "Exclusive browser lock and device lease are held",
            };
          },
        );

        if (options.push) {
          await _runSyncStage(
            session,
            {
              stageId: "PREPARE_SYNC",
              name: "Prepare queued changes for upload",
              sequence: 4,
            },
            async () => {
              const itemsRepaired = await deduplicateItems({ coordinated: true });
              const repaired = await deduplicateSales({ coordinated: true });
              return {
                processedCount: itemsRepaired + repaired,
                successCount: itemsRepaired + repaired,
                outcome:
                  itemsRepaired + repaired > 0
                    ? "Repaired " + itemsRepaired + " duplicate item(s) and " + repaired + " sale identity collision(s)"
                    : "No local item or sale identity repairs were needed",
              };
            },
          );
          try {
            await forcePushToFirebase(true, {
              coordinated: true,
              itemsPrepared: true,
              salesPrepared: true,
            });
          } catch (error) {
            if (!error.syncPartial) throw error;
            pushIssue = error;
          }
          await verifyLeaseRenewal();
        } else {
          for (const stage of [
            ["PREPARE_SYNC", "Prepare queued changes for upload", 4],
            ["PREPARE_QUEUE", "Prepare upload queue", 4],
            ["RESOLVE_DEPENDENCIES", "Resolve queued dependencies", 5],
            ["UPLOAD_CHANGES", "Upload queued changes", 6],
            ["VERIFY_UPLOADS", "Verify uploaded changes", 7],
          ])
            await _skipSyncStage(
              session,
              { stageId: stage[0], name: stage[1], sequence: stage[2] },
              "This run was requested as download-only",
            );
        }

        if (options.pull) {
          pullResult = await pullFromFirebase(true, {
            coordinated: true,
            full: options.fullPull,
          });
          await verifyLeaseRenewal();
          if (options.normalizeAfterPull) await normalizeSyncIds();
          if (options.pushAfterPull) {
            try {
              await forcePushToFirebase(true, { coordinated: true });
              pushIssue = null;
            } catch (error) {
              if (!error.syncPartial) throw error;
              pushIssue = error;
            }
            await verifyLeaseRenewal();
          }
        } else {
          for (const stage of [
            ["DOWNLOAD_CHANGES", "Download cloud changes", 8],
            ["APPLY_LOCAL_CHANGES", "Apply downloaded changes locally", 9],
            ["APPLY_DELETIONS", "Apply cloud deletion markers", 10],
          ])
            await _skipSyncStage(
              session,
              { stageId: stage[0], name: stage[1], sequence: stage[2] },
              "This run was requested as upload-only",
            );
          await _skipSyncStage(
            session,
            {
              stageId: "SYNC_ATTACHMENTS",
              name: "Synchronize attachments",
              sequence: 11,
            },
            "Photos remain local-only; attachment synchronization is out of scope",
          );
          await _skipSyncStage(
            session,
            {
              stageId: "RECONCILE_DATA",
              name: "Compare local and cloud stock",
              sequence: 12,
            },
            "No cloud download was requested",
          );
        }
        _setSyncProgress("sync", 0, 0, "Validating synchronization result");
        await _runSyncStage(
          session,
          {
            stageId: "VALIDATE_SYNC_RESULT",
            name: "Validate synchronization result",
            sequence: 13,
          },
          async () => {
            if (options.pull && (!pullResult || !Array.isArray(pullResult.checkpoints)))
              throw new Error("Downloaded changes did not return valid checkpoints");
            const failedStages = (session.stages || []).slice(firstRunStageIndex).filter(
              (stage) =>
                ["failed", "interrupted"].includes(stage.status),
            );
            if (failedStages.length && !pushIssue)
              throw new Error(
                "Synchronization has " +
                  failedStages.length +
                  " failed stage(s)",
              );
            return {
              processedCount: 1,
              successCount: pushIssue ? 0 : 1,
              failedCount: pushIssue ? 1 : 0,
              outcome: pushIssue
                ? "Download completed; upload remains partial: " + pushIssue.message
                : "All requested sync directions completed without failed stages",
            };
          },
        );

        await verifyLeaseRenewal();
        if (options.pull) {
          await _runSyncStage(
            session,
            {
              stageId: "COMMIT_CHECKPOINTS",
              name: "Commit download checkpoints",
              sequence: 14,
            },
            async () => {
              for (const checkpoint of pullResult.checkpoints)
                await _syncMetaPut(checkpoint);
              await _clearSyncResume(
                _syncResumeKey(getFirebaseEnv(), "pull"),
                true,
              );
              return {
                processedCount: pullResult.checkpoints.length,
                successCount: pullResult.checkpoints.length,
                outcome:
                  "Saved " +
                  pullResult.checkpoints.length +
                  " validated collection cursor(s)",
              };
            },
          );
        } else {
          await _skipSyncStage(
            session,
            {
              stageId: "COMMIT_CHECKPOINTS",
              name: "Commit download checkpoints",
              sequence: 14,
            },
            "No download was requested",
          );
        }

        await _runSyncStage(
          session,
          {
            stageId: "COMPLETE_SYNC",
            name: "Complete synchronization",
            sequence: 15,
          },
          async () => {
            await refreshUI({ sync: false });
            return {
              outcome: pushIssue
                ? "Download committed; upload work remains queued or retained for review"
                : "All requested synchronization stages completed",
            };
          },
        );
        sessionStatus = pushIssue ? "partial" : "completed";
        _pushFailCount = pushIssue ? Math.max(1, _pushFailCount) : 0;
        _lastSyncError = pushIssue
          ? _safeSyncLogText(pushIssue.message)
          : null;
        setFbStatus(pushIssue ? "error" : "on");
        if (pushIssue)
          _setSyncProgress(
            "error",
            0,
            0,
            "Some local changes remain queued: " + pushIssue.message,
          );
        else _clearSyncProgress();
      } catch (error) {
        runError = error;
        sessionStatus = error.syncPartial ? "partial" : "failed";
      } finally {
        releaseStageRecorded = true;
        try {
          if (leaseRenewalTimer !== null) clearInterval(leaseRenewalTimer);
          await leaseRenewalPromise;
          if (leaseRenewalError && !runError) {
            runError = leaseRenewalError;
            sessionStatus = "failed";
          }
          if (leaseAcquired) {
            await _runSyncStage(
              session,
              {
                stageId: "RELEASE_SYNC_LOCK",
                name: "Release synchronization lease",
                sequence: 16,
              },
              async () => {
                await _releaseSyncLease();
                leaseAcquired = false;
                return {
                  processedCount: 1,
                  successCount: 1,
                  outcome: "Shared lock scope is ending and device lease was released",
                };
              },
            );
          } else {
            await _skipSyncStage(
              session,
              {
                stageId: "RELEASE_SYNC_LOCK",
                name: "Release synchronization lease",
                sequence: 16,
              },
              "This run did not acquire the device lease",
            );
          }
        } catch (releaseError) {
          if (!runError) runError = releaseError;
          sessionStatus = "failed";
          setFbStatus("error");
        }
      }
    });
  } catch (error) {
    runError = runError || error;
    sessionStatus = error.syncPartial ? "partial" : "failed";
  } finally {
    if (!releaseStageRecorded) {
      releaseStageRecorded = true;
      try {
        await _skipSyncStage(
          session,
          {
            stageId: "RELEASE_SYNC_LOCK",
            name: "Release synchronization lease",
            sequence: 16,
          },
          "This run did not acquire the device lease",
        );
      } catch (stageError) {
        if (!runError) runError = stageError;
        sessionStatus = "failed";
      }
    }
    try {
      await _updateLocalDeviceHealth(
        sessionStatus,
        runError || pushIssue,
      );
    } catch (healthError) {
      if (!runError) runError = healthError;
      sessionStatus = "failed";
      setFbStatus("error");
    }
    if (ownsSession)
      await _finishSyncSession(
        session,
        sessionStatus,
        runError
          ? _safeSyncLogText(runError.message || String(runError))
          : _lastSyncError || "",
      );
    else await _saveSyncSession(session);
  }

  await updateSyncDot();
  if (runError) {
    _setSyncProgress(
      "error",
      0,
      0,
      runError.message || "Synchronization failed",
    );
    throw runError;
  }
  return {
    status: sessionStatus,
    pushError: pushIssue ? pushIssue.message : "",
    changed: pullResult ? pullResult.changed : 0,
  };
}

/** Manual full sync: upload local changes, download cloud changes, and validate. */
async function runForceSync(silent = false) {
  try {
    const result = await runNormalSync({
      push: true,
      pull: true,
      reason: "manual",
      silent,
    });
    if (!silent)
      toast(
        result.status === "partial"
          ? "Sync partially completed: " + result.pushError
          : "Sync complete ✓",
        result.status === "partial" ? "err" : "ok",
      );
  } catch (error) {
    _lastSyncError = _safeSyncLogText(error.message || String(error));
    setFbStatus("error");
    if (!silent) toast("Sync failed: " + error.message, "err");
    console.error("[SYNC] runForceSync failed:", error);
  }
}
window.runNormalSync = runNormalSync;
window.runForceSync = runForceSync;

// Debounce timer — prevents rapid-fire re-renders from multiple listener events
let _refreshTimer = null;
let _refreshPending = false;

/**
 * Debounced refresh — waits 600 ms after the last call, then refreshes
 * only what the user can actually see (active page). This eliminates
 * flickering caused by the heartbeat + multiple listeners firing together.
 */
function _refreshAllViews() {
  _refreshPending = true;
  clearTimeout(_refreshTimer);
  _refreshTimer = setTimeout(_doRefresh, 600);
}
window._refreshAllViews = _refreshAllViews;

async function _doRefresh() {
  if (!_refreshPending) return;
  _refreshPending = false;
  try {
    // Always refresh data model
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    // Always refresh lightweight always-visible elements
    try {
      updateHeader();
    } catch (_) {}
    try {
      updateLowStockBadge();
    } catch (_) {}
    try {
      renderDashboard();
    } catch (_) {}
    updateSyncDot();
    // Refresh only the currently visible page to avoid full re-render flicker
    const active = document.querySelector(".page.active");
    const pid = active ? active.id : "";
    if (pid === "page-list" || pid === "page-inventory" || pid === "page-add") {
      try {
        renderList();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
    if (pid === "page-inventory" && _activeInventoryTab === "stock-control") {
      try {
        renderStockMonitor();
      } catch (_) {}
    }
    if (pid === "page-sell") {
      try {
        refreshSalesViews();
      } catch (_) {}
      try {
        searchSell();
      } catch (_) {}
    }
    if (pid === "page-finance") {
      try {
        renderFinancePage();
      } catch (_) {}
    }
    if (pid === "page-operations" || pid === "page-day") {
      try {
        renderDayState();
      } catch (_) {}
      try {
        renderDaySessionsList();
      } catch (_) {}
    }
    if (pid === "page-wishlist") {
      try {
        renderWishlistPage();
      } catch (_) {}
    }
    if (pid === "page-customers") {
      try {
        renderCustomerList("");
      } catch (_) {}
    }
  } catch (e) {
    console.warn("[SYNC] refresh error:", e.message);
  }
}

/** Called when device comes back online — check version and pull if behind. */
async function _onComeOnline() {
  if (!fbReady || !fbDb) {
    try {
      await initFirebase();
    } catch (_) {}
    return;
  }
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    if (!currentUser) return;
    if (await ensureFirstSync()) await initFirebase();
    return;
  }
  setFbStatus("syncing");
  try {
    const result = await runNormalSync({
      push: true,
      pull: true,
      pushAfterPull: true,
      reason: "reconnect",
      silent: true,
    });
    if (result.status === "partial")
      throw new Error("Some local changes remain queued: " + result.pushError);
    await _refreshAllViews();
    setFbStatus("on");
    toast("Online — sync complete", "ok");
  } catch (e) {
    _lastSyncError = e.message || "Sync failed while reconnecting";
    setFbStatus("error");
  }
}
window.addEventListener("online", () => _onComeOnline());
window.addEventListener("offline", () => {
  toast("Offline — changes saved locally", "");
  updateSyncDot();
});

/** When the app returns from background/screen-off, catch up on missed changes */
async function _onVisibilityChange() {
  if (document.visibilityState !== "visible") return;
  if (!fbReady || !fbDb || !navigator.onLine) return;
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    if (currentUser && (await ensureFirstSync())) await initFirebase();
    return;
  }
  try {
    const result = await runNormalSync({
      push: true,
      pull: true,
      reason: "visibility",
      silent: true,
    });
    if (result.status === "partial")
      throw new Error("Some local changes remain queued: " + result.pushError);
    await _refreshAllViews();
    setFbStatus("on");
  } catch (e) {
    _lastSyncError = e.message || "Sync failed while restoring visibility";
    setFbStatus("error");
    console.warn("[SYNC] visibility recovery failed:", e);
  }
}
window._onVisibilityChange = _onVisibilityChange;

function setFbStatus(status) {
  const dot = document.getElementById("fb-status-dot");
  const txt = document.getElementById("fb-status-text");
  const colors = {
    off: "var(--muted)",
    connecting: "var(--amber)",
    on: "var(--green)",
    error: "var(--red)",
    syncing: "#3b82f6",
  };
  const now = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const envLabel = FIREBASE_ENVIRONMENTS[getFirebaseEnv()]?.label || "";
  const labels = {
    off: "Not connected · changes stay on this device",
    connecting: "Connecting to Firebase…",
    on: "Connected to " + (envLabel || "Firebase") + " · " + now.slice(0, 5),
    error: "Sync needs attention · queued changes are safe",
    syncing: "Syncing changes…",
  };
  if (dot) {
    dot.style.background = colors[status];
    dot.style.boxShadow = status === "on" ? "0 0 6px var(--green)" : "none";
  }
  if (txt) txt.textContent = labels[status];

  // Reconnect/Disconnect is a single button whose label/action flips with state
  const toggleBtn = document.getElementById("fb-connection-toggle");
  if (toggleBtn) {
    const connected =
      status === "on" || status === "connecting" || status === "syncing";
    toggleBtn.textContent = connected ? "Disconnect" : "Reconnect";
    toggleBtn.classList.toggle("settings-btn--primary", !connected);
    toggleBtn.classList.toggle("settings-btn--ghost", connected);
    toggleBtn.classList.toggle("settings-btn--danger-text", connected);
  }

  // Update sync bar under header
  const bar = document.getElementById("sync-bar");
  const barDot = document.getElementById("sync-bar-dot");
  const barTxt = document.getElementById("sync-bar-text");
  const barTime = document.getElementById("sync-bar-time");
  if (!bar) return;
  if (status === "syncing")
    _setSyncProgress("sync", 0, 0, "Preparing synchronization");
  if (bar) bar.dataset.state = status;
  if (barDot) barDot.dataset.state = status;
  if (barTxt) barTxt.textContent = labels[status] || status;
  if (barTime && (status === "on" || status === "syncing"))
    barTime.textContent = now;
}

// ===== FIREBASE ENVIRONMENTS =====
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
  authDomain: "mandela-generals.firebaseapp.com",
  projectId: "mandela-generals",
  storageBucket: "mandela-generals.firebasestorage.app",
  messagingSenderId: "467998749242",
  appId: "1:467998749242:web:222226a3a0e767eb067b03",
  measurementId: "G-W184ZWRGJH",
};

const FIREBASE_ENVIRONMENTS = Object.freeze({
  production: Object.freeze({
    label: "Production",
    projectId: "mandela-generals",
    collectionPrefix: "",
    appName: "mandela-prod",
  }),
  staging: Object.freeze({
    label: "Staging",
    projectId: "mandela-generals",
    collectionPrefix: "stage_",
    appName: "mandela-stage",
  }),
  development: Object.freeze({
    label: "Development",
    projectId: "mandela-generals",
    collectionPrefix: "dev_",
    appName: "mandela-dev",
  }),
});

function getFirebaseEnv() {
  const host = location.hostname;
  const isLocal =
    host === "localhost" || host === "127.0.0.1" || host === "";
  const pathname = location.pathname.replace(/\/+/g, "/");
  if (!isLocal) {
    if (host.includes("staging") || host.includes("stage")) return "staging";
    if (pathname.includes("/staging/")) return "staging";
  }
  if (isLocal) {
    const stored = localStorage.getItem(KEY_FIREBASE_ENV);
    if (stored === "staging") localStorage.removeItem(KEY_FIREBASE_ENV);
    if (stored && stored !== "staging" && FIREBASE_ENVIRONMENTS[stored])
      return stored;
    return "development";
  }
  const stored = localStorage.getItem(KEY_FIREBASE_ENV);
  if (stored && FIREBASE_ENVIRONMENTS[stored]) return stored;
  return "production";
}

function getFirebaseEnvConfig() {
  return FIREBASE_ENVIRONMENTS[getFirebaseEnv()];
}

function fbColName(name) {
  return (getFirebaseEnvConfig().collectionPrefix || "") + name;
}

function fbCol(name) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.collection(fbDb, fbColName(name));
}

function fbDoc(name, id) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.doc(fbDb, fbColName(name), id);
}

async function cloneProductionDataToStaging() {
  if (getFirebaseEnv() !== "staging") {
    toast("This action is available only in Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "Replace all staging cloud data with an exact copy of the production collections?\n\n" +
        "Production will not be changed.",
    )
  )
    return;

  const stores = [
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
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Cloning production data to staging...");
  const counts = {};
  try {
    for (const store of stores) {
      const source = await getDocs(collection(fbDb, store));
      const targetName = "stage_" + store;
      const target = await getDocs(collection(fbDb, targetName));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id)) {
          batch.delete(doc(fbDb, targetName, snapshot.id));
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(doc(fbDb, targetName, snapshot.id), snapshot.data());
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data cloned exactly from Production", "ok");
    await runNormalSync({
      push: false,
      pull: true,
      fullPull: true,
      reason: "staging-clone",
      silent: true,
    });
  } catch (error) {
    console.error("[STAGING CLONE]", error);
    toast("Staging clone failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

async function deployStagingDataToProduction() {
  if (getFirebaseEnv() !== "staging") {
    toast("Database deployment is available only from Staging.", "err");
    return;
  }
  if (!fbReady || !fbDb || !window._fbImports) {
    toast("Firebase is not ready.", "err");
    return;
  }
  if (
    !confirm(
      "DEPLOY STAGING DATA TO PRODUCTION?\n\n" +
        "This replaces production synced collections with the staging replica.\n" +
        "Production documents not present in staging will be deleted.",
    )
  )
    return;
  if (
    !confirm(
      "Final confirmation: deploy staging to live production now?",
    )
  )
    return;

  const stores = [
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
  ];
  const { collection, doc, getDocs, writeBatch } = window._fbImports;
  _overlay.show("Deploying staging data to production...");
  const counts = {};
  try {
    for (const store of stores) {
      const sourceName = "stage_" + store;
      const source = await getDocs(collection(fbDb, sourceName));
      const target = await getDocs(collection(fbDb, store));

      const sourceIds = new Set(source.docs.map((snapshot) => snapshot.id));
      let batch = writeBatch(fbDb);
      let pending = 0;
      for (const snapshot of target.docs) {
        if (!sourceIds.has(snapshot.id)) {
          batch.delete(doc(fbDb, store, snapshot.id));
          pending++;
          if (pending === 400) {
            await batch.commit();
            batch = writeBatch(fbDb);
            pending = 0;
          }
        }
      }

      for (const snapshot of source.docs) {
        batch.set(doc(fbDb, store, snapshot.id), snapshot.data());
        pending++;
        if (pending === 400) {
          await batch.commit();
          batch = writeBatch(fbDb);
          pending = 0;
        }
      }
      if (pending > 0) {
        await batch.commit();
      }
      counts[store] = source.size;
    }
    toast("Staging data deployed to Production", "ok");
  } catch (error) {
    console.error("[STAGING DEPLOY]", error);
    toast("Production deployment failed: " + error.message, "err");
  } finally {
    _overlay.hide();
  }
  return counts;
}

function updateFirebaseEnvUI() {
  const env = getFirebaseEnv();
  const cfg = FIREBASE_ENVIRONMENTS[env];
  const isDev = env === "development";
  const isStaging = env === "staging";
  const isLocal =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  document.body.dataset.firebaseEnv = env;
  const nameEl = document.getElementById("fb-env-name");
  if (nameEl) nameEl.textContent = cfg.label;
  const projectEl = document.getElementById("fb-env-project");
  if (projectEl)
    projectEl.textContent = isDev
      ? "None - local database only"
      : cfg.projectId;
  const prefixEl = document.getElementById("fb-env-prefix");
  if (prefixEl)
    prefixEl.textContent = isDev
      ? "Collections: none (cloud sync disabled)"
      : isStaging
        ? "Collections: stage_items, stage_sales,..."
        : "Collections: items, sales,...";
  const autosyncEl = document.getElementById("fb-env-autosync");
  if (autosyncEl)
    autosyncEl.textContent = isDev
      ? "Disabled (local database only)"
      : "On every change (when online)";
  document
    .getElementById("fb-env-prod")
    ?.classList.toggle("active", env === "production");
  const stageButton = document.getElementById("fb-env-stage");
  if (stageButton) {
    stageButton.style.display = isLocal ? "none" : "";
    stageButton.classList.toggle("active", isStaging);
  }
  document.getElementById("fb-env-dev")?.classList.toggle("active", isDev);

  // Developer tools are only ever visible while actually in Development.
  const devCard = document.getElementById("dev-tools-card");
  if (devCard) devCard.style.display = isDev ? "" : "none";
  const dbNameEl = document.getElementById("dev-tools-dbname");
  if (dbNameEl) dbNameEl.textContent = DB_NAME;

  // Sync actions and diagnostics are inert in Development (cloud is always
  // off there) - hide them so Settings isn't cluttered with dead buttons.
  const syncActions = document.getElementById("fb-sync-actions-wrap");
  if (syncActions) syncActions.style.display = isDev ? "none" : "";
  const diagnostics = document.getElementById("fb-diagnostics-wrap");
  if (diagnostics) diagnostics.style.display = isDev ? "none" : "";
  const stagingClone = document.getElementById("staging-clone-wrap");
  if (stagingClone) stagingClone.style.display = isStaging ? "" : "none";
}

async function setFirebaseEnvironment(env) {
  if (!FIREBASE_ENVIRONMENTS[env]) return;
  const isLocal =
    location.hostname === "localhost" ||
    location.hostname === "127.0.0.1" ||
    location.hostname === "";
  if (isLocal && env === "staging") {
    toast("Staging is hosted only and is not available locally.", "err");
    return;
  }
  if (getFirebaseEnv() === env) {
    updateFirebaseEnvUI();
    return;
  }
  const label = FIREBASE_ENVIRONMENTS[env].label;
  let msg =
    "Switch to " +
    label +
    "?\n\n" +
    "This uses a separate local IndexedDB database and may reload sync state. The app will reload.";
  if (env === "development") {
    msg =
      "Switch to Development?\n\n" +
      "This moves to the separate local development database with cloud sync disabled. " +
      'Use "Rebuild with sample data" afterward to load test data. The app will reload.';
  } else if (env === "staging") {
    msg =
      "Switch to Staging?\n\n" +
      "This moves to the separate staging database and uses stage_-prefixed collections " +
      "in the Mandela Firebase project. It will not write to production collections. The app will reload.";
  } else {
    msg =
      "Switch to Production?\n\n" +
      "This moves to the live shop database and unprefixed Firestore collections. The app will reload.";
  }
  if (!confirm(msg)) return;
  localStorage.setItem(KEY_FIREBASE_ENV, env);
  location.reload();
}

async function initFirebase() {
  if (_firebaseInitPromise) return _firebaseInitPromise;
  _firebaseInitPromise = _initFirebase();
  try {
    return await _firebaseInitPromise;
  } finally {
    _firebaseInitPromise = null;
  }
}

async function _realtimeSyncQuery(collectionName) {
  const { query, where } = window._fbImports || {};
  if (typeof query !== "function" || typeof where !== "function")
    throw new Error("Incremental Firestore listeners are unavailable");
  const cursorKey = "cursor:" + getFirebaseEnv() + ":" + collectionName;
  const cursorRecord = await _syncMetaGet(cursorKey);
  let cursor = cursorRecord?.value || "";
  if (!cursor) {
    const firstSync = await _firstSyncState();
    cursor =
      typeof firstSync?.startedAt === "string" &&
      Number.isFinite(Date.parse(firstSync.startedAt))
        ? firstSync.startedAt
        : "";
  }
  if (typeof cursor !== "string" || !Number.isFinite(Date.parse(cursor)))
    throw new Error(
      "No valid incremental cursor is available for " + collectionName,
    );
  return query(
    fbCol(collectionName),
    where("_syncUpdatedAt", ">", cursor),
  );
}

async function _initFirebase() {
  try {
    updateFirebaseEnvUI();
    _notifySyncLocalChange("init");
    // Development never talks to the cloud - it runs entirely on its own
    // local database (see initDB()). This is the single choke point every
    // caller (startup, reconnect, sync debug, env switch) goes through.
    if (getFirebaseEnv() === "development") {
      fbApp = null;
      fbDb = null;
      fbReady = false;
      setFbStatus("off");
      return;
    }
    // IndexedDB must be ready before listeners and sync can inspect local
    // stores. Startup can reach this function while a schema migration is
    // still running, especially on a slow device.
    await waitForAppDb();
    setFbStatus("connecting");
    const { initializeApp, getApps, getFirestore, onSnapshot } =
      await waitForFbImports();

    const envCfg = getFirebaseEnvConfig();
    const apps = getApps();
    fbApp =
      apps.find((a) => a.name === envCfg.appName) ||
      initializeApp(FIREBASE_CONFIG, envCfg.appName);
    fbDb = getFirestore(fbApp);
    fbReady = true;
    if (!currentUser) {
      setFbStatus("off");
      updateFirstSyncUI(await _firstSyncState());
      return;
    }
    if (!(await ensureFirstSync())) return;

    // Unsub old listeners before creating new ones
    if (typeof fbUnsub === "function") {
      fbUnsub();
    }
    if (typeof window._fbUnsubSales === "function") {
      window._fbUnsubSales();
    }
    if (typeof window._fbUnsubFin === "function") {
      window._fbUnsubFin();
    }
    if (typeof window._fbUnsubWish === "function") {
      window._fbUnsubWish();
    }
    if (typeof window._fbUnsubSz === "function") {
      window._fbUnsubSz();
    }
    if (typeof window._fbUnsubBd === "function") {
      window._fbUnsubBd();
    }
    if (typeof window._fbUnsubCust === "function") {
      window._fbUnsubCust();
    }
    if (typeof window._fbUnsubCustTxn === "function") {
      window._fbUnsubCustTxn();
    }
    if (typeof window._fbUnsubBudget === "function") {
      window._fbUnsubBudget();
    }
    fbUnsub = null;
    window._fbUnsubSales = null;
    window._fbUnsubFin = null;
    window._fbUnsubWish = null;
    window._fbUnsubSz = null;
    window._fbUnsubBd = null;
    window._fbUnsubCust = null;
    window._fbUnsubCustTxn = null;
    window._fbUnsubBudget = null;

    // Repair local sale identities and clear stale tombstones before listeners
    // or queue drains can remove a sale that is still present locally.
    await deduplicateItems();
    await deduplicateSales();

    // ── Single, conflict-aware realtime listener layer ─────────────
    // Every collection uses the same remote-merge rules. A remote snapshot
    // can never overwrite a newer local change that is waiting in the queue.
    const realtimeStores = [
      ["items", "items", "items"],
      ["sales", "sales", "sales"],
      ["shoe_sizes", "shoe_sizes", "shoe_sizes"],
      ["finances", "finances", "finances"],
      ["business_days", "business_days", "business_days"],
      ["wishlist", "wishlist", "wishlist"],
      ["purchase_budgets", "purchase_budgets", "purchase_budgets"],
      ["customers", "customers", "customers"],
      ["customer_txns", "customer_txns", "customer_txns"],
    ];

    const listenerRefs = {
      items: "fbUnsub",
      sales: "_fbUnsubSales",
      shoe_sizes: "_fbUnsubSz",
      finances: "_fbUnsubFin",
      business_days: "_fbUnsubBd",
      wishlist: "_fbUnsubWish",
      customers: "_fbUnsubCust",
      customer_txns: "_fbUnsubCustTxn",
      purchase_budgets: "_fbUnsubBudget",
    };

    const startRealtimeListener = async (store, collectionName, key) => {
      if (!db.objectStoreNames.contains(store)) return;
      const old = key === "fbUnsub" ? fbUnsub : window[key];
      if (typeof old === "function") {
        try {
          old();
        } catch (_) {}
      }
      let target;
      try {
        target = await _realtimeSyncQuery(collectionName);
      } catch (error) {
        console.error(
          "[FB] " + store + " incremental listener unavailable:",
          error.message,
        );
        setFbStatus("error");
        updateSyncDot();
        return;
      }
      const unsub = onSnapshot(
        target,
        async (snap) => {
          try {
            let changed = false;
            for (const change of snap.docChanges()) {
              const data = { ...change.doc.data(), fbId: change.doc.id };
              if (change.type === "removed") {
                const local = await _findLocalForRemote(
                  store,
                  data,
                  change.doc.id,
                );
                if (local && !(await _hasPendingSync(store, change.doc.id))) {
                  _syncWriteContext++;
                  try {
                    await dbDelete(store, local.id);
                  } finally {
                    _syncWriteContext--;
                  }
                  changed = true;
                }
              } else if (await _applyRemoteRecord(store, data, change.doc.id)) {
                changed = true;
              }
            }
            if (changed) {
              if (store === "customer_txns") {
                const ids = new Set(
                  snap
                    .docChanges()
                    .map((c) => c.doc.data()?.customerId)
                    .filter(Boolean),
                );
                for (const id of ids) {
                  try {
                    await _recalcBalance(id);
                  } catch (_) {}
                }
              }
              try {
                await _refreshAllViews();
              } catch (_) {}
              try {
                if (store === "customers") renderCustomerList("");
              } catch (_) {}
              setFbStatus("on");
              updateSyncDot();
            }
          } catch (e) {
            console.error("[FB] " + store + " listener:", e.message);
            setFbStatus("error");
            updateSyncDot();
          }
        },
        (err) => {
          console.error("[FB] " + store + " listener error:", err.message);
          setFbStatus("error");
          clearTimeout(window["_retry_" + store]);
          window["_retry_" + store] = setTimeout(() => {
            if (fbReady && fbDb) {
              startRealtimeListener(store, collectionName, key).catch(
                (listenerError) => {
                  console.error(
                    "[FB] " + store + " listener restart:",
                    listenerError.message,
                  );
                  setFbStatus("error");
                  updateSyncDot();
                },
              );
              runNormalSync({
                push: true,
                pull: true,
                reason: "listener-retry",
                silent: true,
              })
                .then((result) => {
                  if (result.status !== "partial") return;
                  _lastSyncError = result.pushError;
                  setFbStatus("error");
                  console.warn("[SYNC] listener recovery remains partial:", result.pushError);
                  updateSyncDot();
                })
                .catch((e) => {
                  _lastSyncError = e.message || String(e);
                  setFbStatus("error");
                  updateSyncDot();
                });
            }
          }, 3000);
        },
      );
      if (key === "fbUnsub") fbUnsub = unsub;
      else window[key] = unsub;
    };

    await Promise.all(
      realtimeStores.map(([store, collectionName, key]) =>
        startRealtimeListener(store, collectionName, listenerRefs[store]),
      ),
    );

    setFbStatus("on");
    toast("Firebase connected (" + getFirebaseEnvConfig().label + ")", "ok");
    const startupSync = await runNormalSync({
      push: true,
      pull: true,
      pushAfterPull: true,
      normalizeAfterPull: true,
      reason: "startup",
      silent: true,
    });
    if (startupSync.status === "partial")
      toast("Connected; some changes remain queued: " + startupSync.pushError, "err");
    await updateSyncDot();

    // Page visibility: when app comes back from background, pull fresh data
    document.removeEventListener("visibilitychange", _onVisibilityChange);
    document.addEventListener("visibilitychange", _onVisibilityChange);

    // Drain queued local changes; realtime listeners handle cloud -> local.
    clearInterval(window._syncHeartbeat);
    window._syncHeartbeat = setInterval(() => {
      if (fbReady && fbDb && navigator.onLine) scheduleSync(0);
    }, 15000);
  } catch (e) {
    setFbStatus("error");
    fbReady = false;
    console.error("[FB] initFirebase error:", e);
    toast("Firebase error: " + e.message, "err");
  }
}

function waitForFbImports() {
  return new Promise((res, rej) => {
    let attempts = 0;
    const check = () => {
      if (window._fbImports) {
        res(window._fbImports);
        return;
      }
      if (window._fbImports === null) {
        rej(new Error("Firebase SDK failed to load"));
        return;
      }
      if (++attempts > 150) {
        rej(new Error("Firebase SDK timeout after 15s"));
        return;
      }
      setTimeout(check, 100);
    };
    check();
  });
}

async function saveFirebaseConfig() {
  try {
    // Config is hardcoded - just reconnect
    if (fbUnsub) {
      fbUnsub();
      fbUnsub = null;
    }
    fbApp = null;
    fbDb = null;
    fbReady = false;
    await initFirebase();
  } catch (e) {
    console.error("[saveFirebaseConfig]", e);
    toast("Error: " + e.message, "err");
  }
}

function _fbSlug(s, fallback) {
  const out = String(s || fallback || "x")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return out || fallback || "x";
}

function stableItemFbId(item) {
  const code = _fbSlug(item && item.code, "x");
  if (item && item.isShoe) {
    const sizes =
      item.dedupKey && String(item.dedupKey).startsWith("shoe:")
        ? String(item.dedupKey).slice(5)
        : String(item.sizeSet || item.variant || "shoe")
            .split(",")
            .map((size) => size.trim())
            .filter(Boolean)
            .sort()
            .join("-");
    return "itm_" + code + "_shoe_" + (_fbSlug(sizes, "shoe") || "shoe");
  }
  const variant =
    _fbSlug(item && (item.variant || item.size), "std");
  return "itm_" + code + "_" + variant;
}

function _itemNaturalKey(item) {
  if (!item) return "";
  const code = String(item.code || "").trim().toLowerCase();
  if (!code) return "";
  if (item.isShoe) {
    if (item.dedupKey) return String(item.dedupKey);
    const sizes = String(item.sizeSet || item.shoeSizes || item.variant || "")
      .split(",")
      .map((size) => size.trim())
      .filter(Boolean)
      .sort();
    return "shoe:" + code + ":" + (sizes.length ? sizes.join(",") : "no-size");
  }
  const variant =
    String(item.variant || item.size || "").trim().toLowerCase() || "no-variant";
  return "std:" + code + ":" + variant;
}

function stableWishFbId(wish) {
  if (wish && wish.fbId) return wish.fbId;
  const when =
    ((wish && wish.createdAt) || "").replace(/[^0-9]/g, "").slice(0, 14) || "0";
  const name = _fbSlug(wish && wish.name, "w").slice(0, 24);
  return "wish_" + when + "_" + name;
}

function stableBusinessDayFbId(bd) {
  const d = (
    (bd && (bd.businessDate || bd.business_date)) ||
    "unknown"
  ).replace(/[^0-9-]/g, "");
  return "bd_" + d;
}

function stableShoeSizeFbId(sz) {
  if (sz && sz.codeSize) return "sz_" + _fbSlug(sz.codeSize, "sz");
  return (
    "sz_" +
    _fbSlug(sz && sz.code) +
    "_" +
    String(sz && sz.size != null ? sz.size : 0)
  );
}

function stableSaleFbId(sale) {
  if (sale && sale.fbId) return sale.fbId;
  const ts =
    ((sale && (sale.createdAt || sale.date)) || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 17) || "0";
  const code = _fbSlug(sale && sale.itemCode, "x");
  const rev = String(Math.round(Number((sale && sale.revenue) || 0) * 100));
  // Include local DB id to prevent collisions when two sales share same second/item/revenue
  const lid =
    sale && sale.id ? String(sale.id) : Math.random().toString(36).slice(2, 7);
  return "sale_" + ts + "_" + code + "_" + rev + "_" + lid;
}

function stableFinanceFbId(entry) {
  if (entry && entry.fbId) return entry.fbId;
  const ts = ((entry && (entry.createdAt || entry.date)) || "").replace(/[^0-9]/g, "").slice(0, 17) || "0";
  const type = _fbSlug(entry && entry.type, "flow");
  const amount = String(Math.round(Number(entry && entry.amount || 0) * 100));
  const lid = entry && entry.id != null ? String(entry.id) : _syncUuid();
  return "fin_" + ts + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}
function stableCustomerFbId(customer) {
  if (customer && customer.fbId) return customer.fbId;
  if (customer && customer.customerId != null)
    return "cust_" + _fbSlug(customer.customerId, "x");
  return "cust_" + _fbSlug(customer && (customer.phone || customer.name), "x");
}
function stableCustomerTxnFbId(txn) {
  if (txn && txn.fbId) return txn.fbId;
  const ts = ((txn && (txn.createdAt || txn.date)) || "").replace(/[^0-9]/g, "").slice(0, 17) || "0";
  const customer = _fbSlug(txn && txn.customerId, "x");
  const type = _fbSlug(txn && txn.type, "txn");
  const amount = String(Math.round(Number(txn && txn.amount || 0) * 100));
  const lid = txn && txn.id != null ? String(txn.id) : _syncUuid();
  return "ctxn_" + ts + "_" + customer + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}
function stablePurchaseBudgetFbId(budget) {
  if (budget && budget.fbId) return budget.fbId;
  const date = String(budget && (budget.startDate || budget.createdAt) || "").replace(/[^0-9-]/g, "").slice(0, 10);
  return "budget_" + (date || "x") + "_" + _fbSlug(budget && (budget.name || budget.title), "local");
}

async function ensureItemFbId(item) {
  const stable = stableItemFbId(item);
  if (item.fbId === stable) return stable;
  const oldId = item.fbId;
  item.fbId = stable;
  await dbPut("items", item);
  if (fbReady && oldId && oldId !== stable && /^item_/.test(oldId)) {
    fbDeleteItem(oldId).catch(() => {});
  }
  return stable;
}

async function normalizeSyncIds() {
  _syncWriteContext++;
  try {
    const items = await dbAll("items");
    for (const item of items) {
      item.dedupKey = _itemNaturalKey(item);
      await ensureItemFbId(item);
    }
    const shoeSizes = await dbAll("shoe_sizes");
    for (const sz of shoeSizes) {
      const stable = stableShoeSizeFbId(sz);
      if (sz.fbId !== stable) {
        sz.fbId = stable;
        await dbPut("shoe_sizes", sz);
      }
    }
    const bdays = await dbAll("business_days");
    for (const bd of bdays) {
      const stable = stableBusinessDayFbId(bd);
      if (bd.fbId !== stable) {
        bd.fbId = stable;
        await dbPut("business_days", bd);
      }
    }
    if (db.objectStoreNames.contains("wishlist")) {
      const wishes = await dbAll("wishlist");
      for (const w of wishes) {
        if (!w.fbId) {
          w.fbId = stableWishFbId(w);
          await dbPut("wishlist", w);
        }
      }
    }
  } finally {
    _syncWriteContext--;
  }
}

function _syncRecordKey(collection, record) {
  if (!record) return "";
  return String(
    record.fbId ||
      _syncIdentity(collection, record) ||
      record.id ||
      record.codeSize ||
      record.code ||
      record.customerId ||
      "",
  );
}

async function _queueSyncUnlocked(collection, record, operation = "upsert") {
  if (!db.objectStoreNames.contains("sync_queue")) return;
  record = record || {};
  if (operation === "upsert") _prepareSyncRecord(collection, record);
  const key = _syncRecordKey(collection, record);
  if (!key) throw new Error("Cannot queue sync record without an id");
  const queue = await dbAll("sync_queue");
  const same = queue.filter(
    (q) =>
      q.collection === collection &&
      q.recordKey === key &&
      (q.operation || "upsert") === operation,
  );
  if (
    operation === "delete" &&
    same.some((q) => q.operation === "delete" && q.status !== "done")
  )
    return;
  if (
    operation === "upsert" &&
    record._syncMutationId &&
    same.some(
      (q) => q.payload && q.payload._syncMutationId === record._syncMutationId,
    )
  )
    return;
  if (operation === "upsert" && same.length) {
    for (const pending of same) {
      if (pending.status !== "done") await dbDelete("sync_queue", pending.id);
    }
  }
  const tx = db.transaction(["sync_queue", "sync_meta"], "readwrite");
  const metaReq = tx.objectStore("sync_meta").get("state");
  metaReq.onsuccess = () => {
    const meta = metaReq.result || {
      key: "state",
      clock: 0,
      clientId: _syncClient(),
    };
    const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
    _syncClock = clock;
    const now = new Date().toISOString();
    record._syncMutationId = record._syncMutationId || _syncUuid();
    tx.objectStore("sync_meta").put({
      ...meta,
      key: "state",
      clock,
      clientId: _syncClient(),
      updatedAt: now,
    });
    tx.objectStore("sync_queue").add(
      _queueRecord(collection, record, operation, clock, now),
    );
  };
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error || new Error("Unable to queue sync operation"));
  });
}

async function _queueSync(collection, record, operation = "upsert") {
  await _withSyncLock(() => _queueSyncUnlocked(collection, record, operation));
  scheduleSync(50);
}

async function saleSaveStatus() {
  if (!db.objectStoreNames.contains("sync_queue")) {
    return { pending: true, label: "saved locally, sync pending" };
  }
  const pending = (await dbAll("sync_queue")).filter(
    (entry) => entry.status !== "done",
  ).length;
  if (pending || !fbReady || !navigator.onLine) {
    return { pending: true, label: "saved locally, sync pending" };
  }
  return { pending: false, label: "synced" };
}

async function withSaleLock(itemId, work) {
  const lockName = "mgs-sale-" + String(itemId);
  if (navigator.locks?.request) {
    return navigator.locks.request(lockName, { mode: "exclusive" }, work);
  }
  if (!db.objectStoreNames.contains("sync_meta")) return work();
  const owner = _syncUuid();
  const key = "sale_lock:" + String(itemId);
  let acquired = false;
  for (let attempt = 0; attempt < 40 && !acquired; attempt += 1) {
    acquired = await new Promise((resolve, reject) => {
      try {
        const tx = db.transaction("sync_meta", "readwrite");
        const store = tx.objectStore("sync_meta");
        const request = store.get(key);
        request.onsuccess = () => {
          const current = request.result;
          if (
            current &&
            current.expiresAt > Date.now() &&
            current.owner !== owner
          ) {
            tx.abort();
            resolve(false);
            return;
          }
          store.put({ key, owner, expiresAt: Date.now() + 10000 });
          resolve(true);
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => resolve(false);
      } catch (error) {
        reject(error);
      }
    });
    if (!acquired) await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!acquired) throw new Error("Another sale is being processed");
  try {
    return await work();
  } finally {
    await new Promise((resolve) => {
      try {
        const tx = db.transaction("sync_meta", "readwrite");
        const store = tx.objectStore("sync_meta");
        const request = store.get(key);
        request.onsuccess = () => {
          if (request.result?.owner === owner) store.delete(key);
        };
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = resolve;
      } catch (_) {
        resolve();
      }
    });
  }
}

async function fbSyncItem(item) {
  try {
    await ensureItemFbId(item);
    if (!item._syncVersion || !item._syncMutationId) await dbPut("items", item);
    await _queueSync("items", item);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue item failed:", e);
    updateSyncDot();
  }
}

async function fbSyncShoeSize(sizeRec) {
  try {
    if (!sizeRec || !sizeRec.codeSize) return;
    const stable = stableShoeSizeFbId(sizeRec);
    if (sizeRec.fbId !== stable) {
      sizeRec.fbId = stable;
      if (sizeRec.id) await dbPut("shoe_sizes", sizeRec);
    }
    if (!sizeRec._syncVersion || !sizeRec._syncMutationId)
      await dbPut("shoe_sizes", sizeRec);
    await _queueSync("shoe_sizes", sizeRec);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue shoe size:", e);
    updateSyncDot();
  }
}

async function fbDeleteItem(fbId) {
  if (!fbId) return;
  try {
    await _queueSync("items", { fbId }, "delete");
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue item delete failed:", e);
    updateSyncDot();
  }
}

async function fbSyncSale(sale) {
  try {
    if (!sale.fbId) {
      sale.fbId = stableSaleFbId(sale);
      if (sale.id) await dbPut("sales", sale);
    }
    if (!sale._syncVersion || !sale._syncMutationId) await dbPut("sales", sale);
    await _queueSync("sales", sale);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue sale failed:", e);
    updateSyncDot();
  }
}

async function fbDeleteSale(sale) {
  if (!sale || !sale.fbId) return 0;
  try {
    await _queueSync("sales", sale, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue sale delete:", e);
    updateSyncDot();
    return 0;
  }
}

async function fbDeleteFinanceEntry(entry) {
  if (!entry || !entry.fbId) return 0;
  try {
    await _queueSync("finances", entry, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue finance delete:", e);
    updateSyncDot();
    return 0;
  }
}

async function fbSyncCustomer(customer) {
  try {
    if (!customer.fbId) {
      customer.fbId = "cust_" + customer.customerId;
      await dbPut("customers", customer);
    }
    if (!customer._syncVersion || !customer._syncMutationId)
      await dbPut("customers", customer);
    await _queueSync("customers", customer);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer:", e);
    updateSyncDot();
  }
}

async function fbSyncCustTxn(txn) {
  try {
    if (!txn.fbId) {
      const ts = (txn.createdAt || new Date().toISOString())
        .replace(/[^0-9]/g, "")
        .slice(0, 14);
      txn.fbId =
        "ctxn_" +
        (txn.customerId || "x") +
        "_" +
        ts +
        "_" +
        (txn.id || Math.floor(Math.random() * 9999));
      if (txn.id) await dbPut("customer_txns", txn);
    }
    if (!txn._syncVersion || !txn._syncMutationId)
      await dbPut("customer_txns", txn);
    await _queueSync("customer_txns", txn);
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer txn:", e);
    updateSyncDot();
  }
}

async function fbDeleteCustTxn(txn) {
  if (!txn || !txn.fbId) return 0;
  try {
    await _queueSync("customer_txns", txn, "delete");
    return 1;
  } catch (e) {
    _lastSyncError = e.message;
    console.error("[SYNC] queue customer txn delete:", e);
    updateSyncDot();
    return 0;
  }
}

function sanitiseForFirestore(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === "id") continue;
    if (v === undefined) {
      out[k] = null;
      continue;
    }
    if (
      v !== null &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      !(v instanceof Date)
    ) {
      out[k] = sanitiseForFirestore(v);
    } else out[k] = v;
  }
  return out;
}

function _financeDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_FIN) || "[]");
  } catch (_) {
    return [];
  }
}

function _financeSignature(entry) {
  if (!entry) return "";
  return [
    entry.type || "",
    Number(entry.amount || 0).toFixed(2),
    entry.date || "",
    entry.createdAt || "",
    entry.description || "",
    entry.category || "",
    entry.saleId || "",
  ].join("|");
}

function _rememberDeletedFinance(entry) {
  const markers = _financeDeleteMarkers().filter(
    (m) => Date.now() - (m.deletedAt || 0) < 30 * 24 * 60 * 60 * 1000,
  );
  const marker = {
    fbId: entry && entry.fbId ? entry.fbId : "",
    sig: _financeSignature(entry),
    deletedAt: Date.now(),
  };
  if (
    !markers.some(
      (m) =>
        (marker.fbId && m.fbId === marker.fbId) ||
        (marker.sig && m.sig === marker.sig),
    )
  ) {
    markers.push(marker);
  }
  localStorage.setItem(KEY_DELETED_FIN, JSON.stringify(markers.slice(-250)));
}

function _isDeletedFinanceRemote(fbId, entry) {
  const sig = _financeSignature(entry);
  return _financeDeleteMarkers().some(
    (m) =>
      (fbId && m.fbId && m.fbId === fbId) || (sig && m.sig && m.sig === sig),
  );
}

function _financeRecordsMatch(local, remote) {
  if (!local || !remote) return false;
  if (local.fbId && remote.fbId && local.fbId === remote.fbId) return true;
  if (
    local.saleId &&
    remote.saleId &&
    String(local.saleId) === String(remote.saleId)
  )
    return true;
  return _financeSignature(local) === _financeSignature(remote);
}

function _saleDeleteMarkers() {
  try {
    return JSON.parse(localStorage.getItem(KEY_DELETED_SALE) || "[]");
  } catch (_) {
    return [];
  }
}

function _saleSignature(sale) {
  if (!sale) return "";
  return [
    sale.itemCode || "",
    sale.itemSize || sale.size || "",
    Number(sale.qty || 0).toFixed(2),
    Number(sale.revenue || 0).toFixed(2),
    Number(sale.profit || 0).toFixed(2),
    sale.paymentMethod || "",
    sale.businessDate || "",
    sale.date || sale.createdAt || "",
  ].join("|");
}

function _rememberDeletedSale(sale) {
  const markers = _saleDeleteMarkers().filter(
    (m) => Date.now() - (m.deletedAt || 0) < 30 * 24 * 60 * 60 * 1000,
  );
  const marker = {
    fbId: sale && sale.fbId ? sale.fbId : "",
    sig: _saleSignature(sale),
    deletedAt: Date.now(),
  };
  if (
    !markers.some(
      (m) =>
        (marker.fbId && m.fbId === marker.fbId && m.sig === marker.sig) ||
        (marker.sig && m.sig === marker.sig),
    )
  ) {
    markers.push(marker);
  }
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers.slice(-250)));
}

function _isDeletedSaleRemote(fbId, sale) {
  const sig = _saleSignature(sale);
  return _saleDeleteMarkers().some(
    (m) =>
      (fbId && m.fbId && m.fbId === fbId && m.sig === sig) ||
      (sig && m.sig && m.sig === sig),
  );
}

function _forgetDeletedSale(sale) {
  const fbId = sale && sale.fbId;
  const sig = _saleSignature(sale);
  const markers = _saleDeleteMarkers().filter(
    (m) =>
      !((fbId && m.fbId === fbId && m.sig === sig) || (sig && m.sig === sig)),
  );
  localStorage.setItem(KEY_DELETED_SALE, JSON.stringify(markers));
}

function _sameSaleTimestamp(left, right) {
  const leftDate = left && (left.date || left.createdAt);
  const rightDate = right && (right.date || right.createdAt);
  if (!leftDate || !rightDate) return !leftDate && !rightDate;
  const leftTime = Date.parse(leftDate);
  const rightTime = Date.parse(rightDate);
  if (Number.isFinite(leftTime) && Number.isFinite(rightTime))
    return leftTime === rightTime;
  return leftDate === rightDate;
}

function _saleTimestampKey(sale) {
  const value = sale && (sale.date || sale.createdAt);
  if (!value) return "";
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? String(timestamp) : String(value);
}

/**
 * Repair colliding sale IDs without deleting any sales. Different timestamps
 * always represent separate transactions and need separate Firestore documents.
 */
async function deduplicateSales(options = {}) {
  const run = async () => {
    const all = await dbAll("sales");
    const groups = new Map();
    for (const sale of all) {
      if (!sale.fbId) continue;
      if (!groups.has(sale.fbId)) groups.set(sale.fbId, []);
      groups.get(sale.fbId).push(sale);
    }

    const repairs = new Map();
    const protectedIds = new Set();
    const knownIds = new Set(all.map((sale) => sale.fbId).filter(Boolean));
    for (const sale of all) {
      if (!sale.fbId || !_isDeletedSaleRemote(sale.fbId, sale)) continue;
      _forgetDeletedSale(sale);
      protectedIds.add(sale.fbId);
      repairs.set(String(sale.fbId), sale);
    }

    for (const [fbId, sales] of groups) {
      if (sales.length < 2) continue;
      const orderedSales = [...sales].sort((left, right) => {
        const byTimestamp = _saleTimestampKey(left).localeCompare(
          _saleTimestampKey(right),
        );
        return (
          byTimestamp || (left.id > right.id ? 1 : left.id < right.id ? -1 : 0)
        );
      });
      protectedIds.add(fbId);
      console.warn(
        "[SYNC] Repairing colliding Firestore ID without deleting sales",
        fbId,
      );
      for (const [index, sale] of orderedSales.entries()) {
        _forgetDeletedSale(sale);
        if (index > 0) {
          const timestamp = _fbSlug(_saleTimestampKey(sale), "unknown");
          const itemCode = _fbSlug(sale.itemCode, "x").slice(0, 50);
          const revenue = String(Math.round(Number(sale.revenue || 0) * 100));
          const newIdBase =
            "sale_" +
            _fbSlug(fbId, "legacy").slice(0, 40) +
            "_" +
            timestamp +
            "_" +
            itemCode +
            "_" +
            revenue +
            "_" +
            _fbSlug(sale.id, "local");
          let newFbId = newIdBase;
          let suffix = 1;
          while (knownIds.has(newFbId)) {
            newFbId = newIdBase + "_" + suffix++;
          }
          sale.fbId = newFbId;
          knownIds.add(newFbId);
          await dbPut("sales", sale);
        }
        repairs.set(String(sale.fbId), sale);
      }
    }

    if (db.objectStoreNames.contains("sync_queue")) {
      const salesByFbId = new Map();
      for (const sale of await dbAll("sales")) {
        if (!sale.fbId) continue;
        if (!salesByFbId.has(String(sale.fbId)))
          salesByFbId.set(String(sale.fbId), sale);
      }
      for (const entry of await dbAll("sync_queue")) {
        if (
          entry.collection === "sales" &&
          entry.operation === "delete" &&
          (protectedIds.has(entry.recordKey) ||
            repairs.has(entry.recordKey) ||
            salesByFbId.has(String(entry.recordKey)))
        ) {
          const sale = salesByFbId.get(String(entry.recordKey));
          if (sale) repairs.set(String(sale.fbId), sale);
          await dbDelete("sync_queue", entry.id);
        }
      }
    }

    for (const sale of repairs.values()) {
      await _queueSyncUnlocked("sales", {
        ...sale,
        _syncMutationId: _syncUuid(),
      });
    }
    if (repairs.size && !options.coordinated) scheduleSync(50);
    return repairs.size;
  };
  return options.coordinated ? run() : _withSyncLock(run);
}
window.deduplicateSales = deduplicateSales;

async function deduplicateItems(options = {}) {
  const run = async () => {
    const all = await dbAll("items");
    const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
      ? await dbAll("shoe_sizes")
      : [];
    const groups = new Map();
    for (const item of all) {
      const code = String(item.code || "").trim().toLowerCase();
      if (!code) continue;
      let variant;
      if (item.isShoe) {
        const byItemId = shoeSizes.filter(
          (size) => String(size.itemId) === String(item.id),
        );
        const matchedSizes = byItemId.length
          ? byItemId
          : shoeSizes.filter(
              (size) =>
                String(size.itemCode || "").trim().toLowerCase() === code,
            );
        const sizes = matchedSizes
          .map((size) =>
            String(size.codeSize || size.size || "")
              .trim()
              .toLowerCase(),
          )
          .filter(Boolean)
          .sort();
        variant =
          "shoe:" + (sizes.length ? [...new Set(sizes)].join(",") : "no-size");
      } else {
        variant =
          "std:" +
          (String(item.variant || item.size || "").trim().toLowerCase() ||
            "no-variant");
      }
      const key = code + "|" + variant;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }

    let repairs = 0;
    for (const items of groups.values()) {
      if (items.length < 2) continue;
      const ordered = [...items].sort((left, right) => {
        if (typeof _compareSyncVersion === "function") {
          const delta = _compareSyncVersion(left, right);
          if (delta !== 0) return delta > 0 ? -1 : 1;
        }
        return Number(right.updatedAt || right.createdAt || 0) -
          Number(left.updatedAt || left.createdAt || 0);
      });
      const winner = ordered[0];
      winner.fbId = stableItemFbId(winner);
      await dbPut("items", winner);
      for (const loser of ordered.slice(1)) {
        for (const [store, key] of [
          ["sales", "itemId"],
          ["stock_moves", "itemId"],
          ["shoe_sizes", "itemId"],
          ["wishlist", "stockedItemId"],
        ]) {
          if (!db.objectStoreNames.contains(store)) continue;
          for (const record of await dbAll(store)) {
            if (String(record[key]) !== String(loser.id)) continue;
            record[key] = winner.id;
            await dbPut(store, record);
          }
        }
        _syncWriteContext++;
        try {
          await dbDelete("items", loser.id);
        } finally {
          _syncWriteContext--;
        }
        if (loser.fbId && loser.fbId !== winner.fbId)
          await _queueSyncUnlocked("items", { fbId: loser.fbId }, "delete");
        repairs++;
      }
      await _queueSyncUnlocked("items", {
        ...winner,
        _syncMutationId: _syncUuid(),
      });
    }
    if (repairs && !options.coordinated) scheduleSync(50);
    return repairs;
  };
  return options.coordinated ? run() : _withSyncLock(run);
}
window.deduplicateItems = deduplicateItems;

function _salesMatch(local, remote) {
  if (!local || !remote) return false;
  if (local.fbId && remote.fbId && local.fbId === remote.fbId) return true;
  return _saleSignature(local) === _saleSignature(remote);
}

async function _withSyncLock(fn) {
  const run = async () => {
    const previous = _syncLock;
    let release;
    _syncLock = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  };
  if (navigator.locks && typeof navigator.locks.request === "function") {
    return navigator.locks.request(
      "malimali-firestore-sync",
      { mode: "exclusive" },
      run,
    );
  }
  return run();
}

function _remoteTimestamp(record) {
  const v =
    record &&
    (record._syncUpdatedAt ||
      record.updatedAt ||
      record.createdAt ||
      record.date);
  const t = v ? Date.parse(v) : 0;
  return Number.isFinite(t) ? t : 0;
}

function _compareSyncVersion(a, b) {
  const aHlc =
    a &&
    (a._hlc || {
      wall: Number(a._syncVersion) || 0,
      counter: 0,
      clientId: a._syncClient || "",
    });
  const bHlc =
    b &&
    (b._hlc || {
      wall: Number(b._syncVersion) || 0,
      counter: 0,
      clientId: b._syncClient || "",
    });
  const hlcDelta = _hlcCompare(aHlc, bHlc);
  if (hlcDelta !== 0) return hlcDelta;
  const at = _remoteTimestamp(a),
    bt = _remoteTimestamp(b);
  if (at !== bt) return at - bt;
  const ac = String((a && a._syncClient) || ""),
    bc = String((b && b._syncClient) || "");
  return ac < bc ? -1 : ac > bc ? 1 : 0;
}

function _syncValue(record) {
  return JSON.stringify(
    Object.keys(record || {})
      .filter((key) => key !== "id")
      .sort()
      .reduce((out, key) => {
        out[key] = record[key];
        return out;
      }, {}),
  );
}

function _createRemoteLocalCache(rows) {
  const cache = { rows, byFbId: new Map() };
  for (const row of rows) {
    if (row.fbId && !cache.byFbId.has(String(row.fbId)))
      cache.byFbId.set(String(row.fbId), row);
  }
  return cache;
}

function _updateRemoteLocalCache(cache, record, previous = null) {
  if (!cache) return;
  const rows = Array.isArray(cache) ? cache : cache.rows;
  const byFbId = Array.isArray(cache) ? null : cache.byFbId;
  if (!Array.isArray(rows)) return;
  if (
    byFbId &&
    previous?.fbId &&
    byFbId.get(String(previous.fbId)) === previous
  )
    byFbId.delete(String(previous.fbId));
  const index = rows.findIndex(
    (row) =>
      row === previous ||
      (record.id != null && String(row.id) === String(record.id)),
  );
  if (index === -1) rows.push(record);
  else rows[index] = record;
  if (byFbId && record.fbId) {
    const key = String(record.fbId);
    if (!byFbId.has(key) || byFbId.get(key) === previous)
      byFbId.set(key, record);
  }
}

function _removeRemoteLocalCache(cache, previous) {
  if (!cache) return;
  const rows = Array.isArray(cache) ? cache : cache.rows;
  const byFbId = Array.isArray(cache) ? null : cache.byFbId;
  if (!Array.isArray(rows)) return;
  if (
    byFbId &&
    previous?.fbId &&
    byFbId.get(String(previous.fbId)) === previous
  )
    byFbId.delete(String(previous.fbId));
  const index = rows.indexOf(previous);
  if (index !== -1) rows.splice(index, 1);
}

async function _findLocalForRemote(store, data, fbId, localCache = null) {
  const rows =
    (Array.isArray(localCache) ? localCache : localCache?.rows) ||
    (await dbAll(store));
  if (data.dedupKey) {
    const byNaturalKey = rows.find(
      (r) => String(r.dedupKey || "") === String(data.dedupKey),
    );
    if (byNaturalKey) return byNaturalKey;
  }
  if (data.fbId || fbId) {
    const remoteFbId = String(fbId || data.fbId || "");
    const cachedByFb =
      !Array.isArray(localCache) && localCache?.byFbId
        ? localCache.byFbId.get(remoteFbId)
        : null;
    if (
      cachedByFb &&
      (store !== "sales" || _sameSaleTimestamp(cachedByFb, data))
    )
      return cachedByFb;
    const byFb = rows.find(
      (r) =>
        String(r.fbId || "") === remoteFbId &&
        (store !== "sales" || _sameSaleTimestamp(r, data)),
    );
    if (byFb) return byFb;
  }
  if (store === "items" && data.code)
    return rows.find((r) => r.code === data.code);
  if (store === "shoe_sizes" && data.codeSize)
    return rows.find((r) => r.codeSize === data.codeSize);
  if (store === "stock_moves") {
    const moveId = String(fbId || data.id || "");
    if (moveId) return rows.find((r) => String(r.id) === moveId);
  }
  if (store === "business_days") {
    const date = data.businessDate || data.business_date;
    if (date)
      return rows.find((r) => (r.businessDate || r.business_date) === date);
  }
  if (store === "wishlist" && typeof stableWishFbId === "function") {
    // Older wishlist documents may use a different Firestore id. Match them
    // by the stable fields so the local record adopts that cloud identity.
    const stableWishId = stableWishFbId({ ...data, fbId: "" });
    return rows.find(
      (r) => stableWishFbId({ ...r, fbId: "" }) === stableWishId,
    );
  }
  if (store === "customers" && data.customerId != null)
    return rows.find((r) => String(r.customerId) === String(data.customerId));
  if (store === "customer_txns") {
    const same = (row) =>
      row.customerId === data.customerId &&
      row.type === data.type &&
      Number(row.amount || 0) === Number(data.amount || 0) &&
      Number(row.qty || 0) === Number(data.qty || 0) &&
      Number(row.unitPrice || 0) === Number(data.unitPrice || 0) &&
      Number(row.totalValue || 0) === Number(data.totalValue || 0) &&
      (row.itemName || "") === (data.itemName || "") &&
      (row.paymentMethod || "") === (data.paymentMethod || "") &&
      (row.note || "") === (data.note || "") &&
      row.date === data.date &&
      row.createdAt === data.createdAt;
    return rows.find(same);
  }
  return undefined;
}

async function _hasPendingSync(store, fbId) {
  if (!db.objectStoreNames.contains("sync_queue")) return false;
  const q = await dbAll("sync_queue");
  return q.some(
    (x) =>
      x.collection === store &&
      x.recordKey === String(fbId) &&
      x.status !== "done" &&
      x.operation !== "noop",
  );
}

async function _acknowledgeMatchingQueue(
  store,
  fbId,
  remote,
  matchingQueue = null,
) {
  if (!db.objectStoreNames.contains("sync_queue")) return;
  const queue = matchingQueue || (await dbAll("sync_queue"));
  for (const entry of queue) {
    if (
      entry.collection !== store ||
      entry.recordKey !== String(fbId) ||
      entry.operation !== "upsert"
    )
      continue;
    if (_syncValue(entry.payload || {}) === _syncValue(remote)) {
      await dbDelete("sync_queue", entry.id);
      if (Array.isArray(matchingQueue)) {
        const index = matchingQueue.findIndex((row) => row.id === entry.id);
        if (index !== -1) matchingQueue.splice(index, 1);
      }
    }
  }
}

async function _recordSyncConflict(store, fbId, outcome, message) {
  if (typeof _recordSyncEvent !== "function") return false;
  return _recordSyncEvent({
    type: "conflict",
    status: outcome,
    stage: "merge",
    direction: "merge",
    collection: store,
    recordKey: fbId,
    errorCategory: "conflict",
    message,
  });
}

async function _applyRemoteRecord(
  store,
  data,
  fbId,
  localCache = null,
  matchingQueue = null,
) {
  _validateRemoteSyncRecord(store, data);
  const remote = { ...data, fbId };
  if (store === "stock_moves") {
    remote.id = String(fbId || data.id || "");
    if (!remote.id)
      throw new Error("Cannot apply a stock move without a stable Firestore ID");
  } else {
    delete remote.id;
  }
  if (!remote.dedupKey) remote.dedupKey = _syncNaturalKey(store, remote);
  _syncClock = Math.max(_syncClock, Number(remote._syncVersion) || 0);
  const existing = await _findLocalForRemote(store, remote, fbId, localCache);
  if (existing && _syncValue(existing) === _syncValue(remote)) {
    await _acknowledgeMatchingQueue(store, fbId, remote, matchingQueue);
    return false;
  }
  const versionComparison = existing
    ? _compareSyncVersion(remote, existing)
    : 1;
  let pendingQueue = [];
  if (existing && db?.objectStoreNames.contains("sync_queue")) {
    pendingQueue = (matchingQueue || (await dbAll("sync_queue"))).filter(
      (entry) =>
        entry.collection === store &&
        entry.recordKey === String(fbId) &&
        entry.status !== "done" &&
        entry.status !== "dead-letter" &&
        entry.operation !== "noop",
    );
  }
  if (existing && versionComparison < 0) {
    await _recordSyncConflict(
      store,
      fbId,
      "local-wins",
      "An older remote version was ignored; the local HLC version was retained",
    );
    return false;
  }
  if (existing && versionComparison === 0 && pendingQueue.length) {
    await _recordSyncConflict(
      store,
      fbId,
      "local-pending",
      "Equal-version content differs while a local operation is queued; local data was retained",
    );
    return false;
  }
  if (existing && pendingQueue.length) {
    const queuedAtOrAfterRemote = pendingQueue.filter(
      (entry) => _compareSyncVersion(entry.payload, remote) >= 0,
    );
    if (queuedAtOrAfterRemote.length) {
      await _recordSyncConflict(
        store,
        fbId,
        "local-pending",
        "A queued local version is not older than the remote version; local data was retained",
      );
      return false;
    }
    const error = new Error(
      "Queued local operation was superseded by a newer remote version",
    );
    error.code = "sync-conflict";
    for (const entry of pendingQueue) {
      entry.errorCode = error.code;
      entry.errorCategory = "conflict";
      entry.retryable = false;
      await _moveQueueEntryToDeadLetter(entry, error);
      if (Array.isArray(matchingQueue)) {
        const index = matchingQueue.findIndex((row) => row.id === entry.id);
        if (index !== -1) matchingQueue.splice(index, 1);
      }
    }
    await _recordSyncConflict(
      store,
      fbId,
      "remote-wins",
      pendingQueue.length +
        " older local operation(s) were retained for review; the newer remote version was applied",
    );
  } else if (existing) {
    await _recordSyncConflict(
      store,
      fbId,
      "remote-wins",
      "The remote version was applied according to the HLC conflict policy",
    );
  }
  if (remote._syncDeleted) {
    if (existing) {
      _syncWriteContext++;
      try {
        await dbDelete(store, existing.id);
      } finally {
        _syncWriteContext--;
      }
      _removeRemoteLocalCache(localCache, existing);
      return true;
    }
    return false;
  }
  if (existing) {
    remote.id = existing.id;
    _syncWriteContext++;
    try {
      await dbPut(store, remote);
    } finally {
      _syncWriteContext--;
    }
    _updateRemoteLocalCache(localCache, remote, existing);
    return true;
  }
  try {
    _syncWriteContext++;
    try {
      const newId = await dbAdd(store, remote);
      _updateRemoteLocalCache(localCache, {
        ...remote,
        id: remote.id == null ? newId : remote.id,
      });
    } finally {
      _syncWriteContext--;
    }
    return true;
  } catch (e) {
    // Unique indexes can race with another snapshot. Re-read and update the match.
    const again = await _findLocalForRemote(store, remote, fbId);
    if (again) {
      remote.id = again.id;
      if (_compareSyncVersion(remote, again) >= 0) {
        remote.id = again.id;
        _syncWriteContext++;
        try {
          await dbPut(store, remote);
        } finally {
          _syncWriteContext--;
        }
        _updateRemoteLocalCache(localCache, remote, again);
        return true;
      }
    }
    throw e;
  }
}

async function _acquireSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return true;
  const now = Date.now(),
    until = now + 120000;
  return new Promise((resolve, reject) => {
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    let acquired = false;
    req.onsuccess = () => {
      const lease = req.result;
      if (!lease || lease.until <= now || lease.owner === _syncLeaseOwner) {
        os.put({ key: "lease", owner: _syncLeaseOwner, until });
        acquired = true;
      }
    };
    tx.oncomplete = () => resolve(acquired);
    tx.onerror = () => reject(tx.error);
  });
}

async function _renewSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return true;
  return new Promise((resolve, reject) => {
    let renewed = false;
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    req.onsuccess = () => {
      if (req.result && req.result.owner === _syncLeaseOwner) {
        os.put({
          ...req.result,
          until: Date.now() + 120000,
        });
        renewed = true;
      }
    };
    tx.oncomplete = () => resolve(renewed);
    tx.onerror = () =>
      reject(tx.error || new Error("Could not renew the sync lease"));
    tx.onabort = () =>
      reject(tx.error || new Error("Sync lease renewal was aborted"));
  });
}

async function _releaseSyncLease() {
  if (!db.objectStoreNames.contains("sync_meta")) return;
  await new Promise((resolve, reject) => {
    let owned = false;
    const tx = db.transaction("sync_meta", "readwrite");
    const os = tx.objectStore("sync_meta");
    const req = os.get("lease");
    req.onsuccess = () => {
      if (req.result && req.result.owner === _syncLeaseOwner) {
        os.delete("lease");
        owned = true;
      }
    };
    tx.oncomplete = () => {
      if (!owned)
        reject(new Error("Sync lease ownership was lost before release"));
      else resolve();
    };
    tx.onerror = () =>
      reject(tx.error || new Error("Could not release the sync lease"));
    tx.onabort = () =>
      reject(tx.error || new Error("Sync lease release was aborted"));
  });
}

function _validateSyncQueueEntry(entry) {
  if (!entry || typeof entry !== "object")
    return "Queue entry is not a record";
  if (!_SYNCABLE_STORES.includes(entry.collection))
    return "Unsupported sync collection";
  if (!["upsert", "delete"].includes(entry.operation || "upsert"))
    return "Unsupported sync operation";
  if (entry.recordKey == null || String(entry.recordKey).trim() === "")
    return "Queue entry has no stable record key";
  if (
    !entry.payload ||
    typeof entry.payload !== "object" ||
    Array.isArray(entry.payload)
  )
    return "Queue entry has no valid payload";
  const schemaVersion = entry.payload._syncSchemaVersion;
  if (
    schemaVersion != null &&
    (!Number.isSafeInteger(schemaVersion) ||
      schemaVersion < 1 ||
      schemaVersion > SYNC_PAYLOAD_SCHEMA_VERSION)
  )
    return "Queue entry has an unsupported payload schema version";
  if (
    entry.payload.fbId != null &&
    String(entry.payload.fbId) !== String(entry.recordKey)
  )
    return "Queue payload identity does not match its record key";
  return "";
}

function _validateRemoteSyncRecord(store, record) {
  if (!_SYNCABLE_STORES.includes(store))
    throw new Error("Unsupported remote sync collection: " + store);
  const version = record && record._syncSchemaVersion;
  if (version == null) return true;
  if (!Number.isSafeInteger(version) || version < 1) {
    const error = new Error("Remote sync record has an invalid schema version");
    error.code = "invalid-argument";
    throw error;
  }
  if (version > SYNC_PAYLOAD_SCHEMA_VERSION) {
    const error = new Error(
      "Remote " +
        store +
        " record requires schema version " +
        version +
        "; this app supports " +
        SYNC_PAYLOAD_SCHEMA_VERSION,
    );
    error.code = "failed-precondition";
    throw error;
  }
  return true;
}

function _syncDependencyIds(entry, queue) {
  const rules = _SYNC_DEPENDENCY_RULES[entry.collection] || [];
  const dependencies = [];
  for (const rule of rules) {
    const references = new Set(
      rule.fields
        .map((field) => entry.payload && entry.payload[field])
        .filter((value) => value != null && value !== "")
        .map(String),
    );
    if (!references.size) continue;
    for (const parent of queue) {
      if (
        parent.id === entry.id ||
        parent.collection !== rule.parent ||
        !["upsert", "delete"].includes(parent.operation || "upsert")
      )
        continue;
      const identities = [
        parent.recordKey,
        parent.payload?.fbId,
        parent.payload?.id,
        parent.payload?.code,
        parent.payload?.itemCode,
      ]
        .filter((value) => value != null && value !== "")
        .map(String);
      if (identities.some((identity) => references.has(identity)))
        dependencies.push(parent.id);
    }
  }
  return Array.from(new Set(dependencies));
}

function _resolveSyncQueueDependencies(queue, dependencyCandidates = queue) {
  const remaining = queue.slice();
  const dependencies = new Map(
    queue.map((entry) => [
      entry.id,
      _syncDependencyIds(entry, dependencyCandidates),
    ]),
  );
  const ordered = [];
  const scheduled = new Set();
  while (remaining.length) {
    const index = remaining.findIndex((entry) =>
      (dependencies.get(entry.id) || []).every((dependencyId) =>
        scheduled.has(dependencyId),
      ),
    );
    if (index === -1) break;
    const [entry] = remaining.splice(index, 1);
    ordered.push(entry);
    scheduled.add(entry.id);
  }
  return {
    ordered,
    dependencies,
    cycles: remaining,
  };
}

async function processSyncQueue(silent = false, onProgress = null, options = {}) {
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development")
    return { processed: 0, failed: 0, blocked: true };
  if (!fbReady || !fbDb || !navigator.onLine)
    return { processed: 0, failed: 0 };
  const run = async () => {
    if (_syncProcessing) return { processed: 0, failed: 0, busy: true };
    if (!options.coordinated && !(await _acquireSyncLease()))
      return { processed: 0, failed: 0, busy: true };
    _syncProcessing = true;
    const ownsSession = !_activeSyncSession;
    let syncSession = _activeSyncSession;
    let queue = [];
    let processed = 0;
    let attempted = 0;
    let failed = 0;
    let blocked = 0;
    let invalidCount = 0;
    let leaseLost = false;
    let activeSyncStage = null;
    const uploadedEntryIds = [];
    const uploadedEntryIdSet = new Set();
    let dependencyState = { dependencies: new Map(), cycles: [] };
    let sessionStatus = "completed";
    try {
      if (!syncSession) syncSession = await _beginSyncSession("outbox");
      setFbStatus("syncing");
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "PREPARE_QUEUE",
        name: "Prepare upload queue",
        sequence: 4,
      });
      const { setDoc } = await waitForFbImports();
      const allQueue = await dbAll("sync_queue");
      // A tab can be closed after marking an entry processing but before the
      // Firestore write completes. Recover those abandoned entries on retry.
      const staleBefore = Date.now() - 2 * 60 * 1000;
      for (const entry of allQueue) {
        if (
          entry.status === "processing" &&
          (entry.processingAt || entry.createdAt || 0) < staleBefore
        ) {
          entry.status = "pending";
          await dbPut("sync_queue", entry);
        }
      }
      const invalidEntries = [];
      for (const entry of allQueue) {
        if (entry.status === "done" || entry.status === "dead-letter") continue;
        const reason = _validateSyncQueueEntry(entry);
        if (!reason) continue;
        const error = new Error(reason);
        error.code = "invalid-argument";
        entry.lastError = _safeSyncLogText(reason);
        entry.errorCode = error.code;
        entry.errorCategory = "validation";
        entry.retryable = false;
        entry.failedAt = Date.now();
        await _moveQueueEntryToDeadLetter(entry, error);
        invalidEntries.push(entry);
        invalidCount++;
        await _recordSyncEvent({
          type: "queue-validation",
          status: "failed",
          stage: "precheck",
          direction: "local",
          collection: entry.collection,
          recordKey: entry.recordKey,
          operation: entry.operation || "upsert",
          errorCode: error.code,
          errorCategory: "validation",
          message: reason,
        });
      }
      queue = (await dbAll("sync_queue"))
        .filter(
          (q) =>
            q.status !== "done" &&
            q.status !== "dead-letter" &&
            (!q.nextAttemptAt || q.nextAttemptAt <= Date.now()),
        )
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      // If a record was edited several times while offline, only its newest
      // mutation needs to reach Firestore. Older pending mutations are
      // superseded and would only waste writes.
      const newestByRecord = new Map();
      for (const entry of queue) {
        if (!_SYNC_COMPACTABLE_STORES.has(entry.collection)) continue;
        const key =
          entry.collection +
          ":" +
          entry.recordKey +
          ":" +
          (entry.operation || "upsert");
        const previous = newestByRecord.get(key);
        const prevVersion = previous?.payload?._hlc || {
          wall: Number(previous?.payload?._syncVersion || 0),
          counter: 0,
          clientId: previous?.payload?._syncClient || "",
        };
        const nextVersion = entry.payload?._hlc || {
          wall: Number(entry.payload?._syncVersion || 0),
          counter: 0,
          clientId: entry.payload?._syncClient || "",
        };
        if (!previous || _hlcCompare(nextVersion, prevVersion) >= 0) {
          newestByRecord.set(key, entry);
        }
      }
      const latestQueueIds = new Set(
        Array.from(newestByRecord.values()).map((entry) => entry.id),
      );
      for (const entry of queue) {
        if (
          _SYNC_COMPACTABLE_STORES.has(entry.collection) &&
          !latestQueueIds.has(entry.id) &&
          entry.status !== "processing"
        ) {
          await dbDelete("sync_queue", entry.id);
        }
      }
      queue = queue.filter(
        (entry) =>
          !_SYNC_COMPACTABLE_STORES.has(entry.collection) ||
          latestQueueIds.has(entry.id),
      );
      await _finishSyncStage(syncSession, activeSyncStage, "completed", {
        processedCount: allQueue.length,
        successCount: queue.length,
        failedCount: invalidCount,
        outcome:
          "Prepared " +
          queue.length +
          " eligible operation(s); retained " +
          invalidCount +
          " invalid operation(s) for review",
      });
      activeSyncStage = null;
      const archivedDependencies = (await _readDeadLetters()).concat(
        allQueue.filter((entry) => entry.status === "dead-letter"),
      );
      const dependencyCandidates = queue
        .concat(invalidEntries)
        .concat(
          archivedDependencies.map((entry, index) => ({
            ...entry,
            id:
              "dead-letter:" +
              String(entry.opId || entry.id || index),
          })),
        );
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "RESOLVE_DEPENDENCIES",
        name: "Resolve queued record dependencies",
        sequence: 5,
      });
      dependencyState = _resolveSyncQueueDependencies(
        queue,
        dependencyCandidates,
      );
      const cycleIds = new Set(
        dependencyState.cycles.map((entry) => entry.id),
      );
      queue = dependencyState.ordered.concat(dependencyState.cycles);
      await _finishSyncStage(syncSession, activeSyncStage, "completed", {
        processedCount: queue.length,
        successCount: dependencyState.ordered.length,
        failedCount: dependencyState.cycles.length,
        outcome:
          dependencyState.cycles.length +
          " operation(s) await a queued dependency; unrelated operations remain eligible",
      });
      activeSyncStage = null;
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "UPLOAD_CHANGES",
        name: "Upload queued changes",
        sequence: 6,
      });
      _syncState = {
        ..._syncState,
        phase: "push",
        done: 0,
        total: queue.length,
        failed: 0,
        lastError: null,
      };
      _broadcastSyncStatus();
      if (queue.length)
        _setSyncProgress(
          "push",
          0,
          queue.length,
          "Preparing " + queue.length + " queued changes",
        );
      for (const q of queue) {
        const dependencyIds = dependencyState.dependencies.get(q.id) || [];
        const unresolvedDependencies = dependencyIds.filter(
          (dependencyId) => !uploadedEntryIdSet.has(dependencyId),
        );
        if (cycleIds.has(q.id) || unresolvedDependencies.length) {
          const blockingIds = new Set(unresolvedDependencies);
          if (cycleIds.has(q.id)) {
            for (const dependencyId of dependencyIds)
              if (cycleIds.has(dependencyId)) blockingIds.add(dependencyId);
          }
          const blockingEntries = dependencyCandidates.filter(
            (entry) => blockingIds.has(entry.id),
          );
          q.status = "blocked";
          q.blockedBy = blockingEntries.map(
            (entry) => entry.collection + ":" + entry.recordKey,
          );
          q.lastError =
            "Waiting for " +
            (q.blockedBy.length
              ? q.blockedBy.join(", ")
              : "an unresolved dependency");
          q.errorCategory = "dependency";
          q.retryable = true;
          q.nextAttemptAt = 0;
          delete q.processingAt;
          await dbPut("sync_queue", q);
          blocked++;
          attempted++;
          await _recordSyncEvent({
            type: "dependency-blocked",
            status: "blocked",
            stage: "resolve-dependencies",
            direction: "local",
            collection: q.collection,
            recordKey: q.recordKey,
            operation: q.operation || "upsert",
            message: q.lastError,
          });
          _setSyncProgress(
            "push",
            attempted,
            queue.length,
            "Waiting for a required record before uploading " +
              q.collection,
          );
          continue;
        }
        try {
          if (!(await _acquireSyncLease())) {
            const error = new Error(
              "Sync lease ownership was lost before upload",
            );
            error.code = "sync-lease-lost";
            throw error;
          }
          q.status = "processing";
          q.processingAt = Date.now();
          delete q.blockedBy;
          delete q.lastError;
          delete q.errorCode;
          delete q.errorCategory;
          q.attempts = (q.attempts || 0) + 1;
          await dbPut("sync_queue", q);
          const ref = fbDoc(q.collection, q.recordKey);
          // Deletes are tombstones, not physical deletes. This preserves
          // delete metadata so an incremental pull cannot resurrect records.
          const payload = sanitiseForFirestore(
            q.payload || {
              fbId: q.recordKey,
              _syncDeleted: q.operation === "delete",
            },
          );
          await _recordSyncEvent({
            type: "operation",
            status: "started",
            stage: "upload",
            direction: "upload",
            collection: q.collection,
            recordKey: q.recordKey,
            operation: q.operation || "upsert",
            message: "Uploading queued change",
          });
          // Deterministic document IDs make retries idempotent. Avoid a
          // read-before-write transaction here: every queued record would
          // otherwise consume an extra BatchGet read and can exhaust the
          // Firestore read quota during recovery or repeated retries.
          await setDoc(ref, payload);
          if (!(await _acquireSyncLease())) {
            const leaseError = new Error(
              "Sync lease ownership was lost; upload acknowledgement remains queued",
            );
            leaseError.code = "sync-lease-lost";
            throw leaseError;
          }
          await dbDelete("sync_queue", q.id);
          uploadedEntryIds.push(q.id);
          uploadedEntryIdSet.add(q.id);
          processed++;
          attempted++;
          await _recordSyncEvent({
            type: "operation",
            status: "completed",
            stage: "upload",
            direction: "upload",
            collection: q.collection,
            recordKey: q.recordKey,
            operation: q.operation || "upsert",
            message: "Queued change uploaded",
          });
          if (onProgress) onProgress(processed, queue.length);
          _setSyncProgress(
            "push",
            attempted,
            queue.length,
            "Uploading " +
              q.collection +
              ": " +
              attempted +
              " of " +
              queue.length +
              " attempted",
          );
        } catch (e) {
          if (e && e.code === "sync-lease-lost") {
            failed++;
            attempted++;
            leaseLost = true;
            _lastSyncError = _safeSyncLogText(e.message || String(e));
            _syncState = {
              ..._syncState,
              phase: "error",
              failed,
              lastError: _lastSyncError,
            };
            _broadcastSyncStatus();
            setFbStatus("error");
            await _recordSyncEvent({
              type: "operation",
              status: "failed",
              stage: "upload",
              direction: "upload",
              collection: q.collection,
              recordKey: q.recordKey,
              operation: q.operation || "upsert",
              errorCode: e.code,
              errorCategory: "concurrency",
              message: _lastSyncError,
            });
            break;
          }
          failed++;
          attempted++;
          q.status = "pending";
          delete q.processingAt;
          const errorInfo = _classifySyncError(e);
          q.lastError = errorInfo.message;
          q.errorCode = errorInfo.code;
          q.errorCategory = errorInfo.category;
          q.retryable = errorInfo.retryable;
          q.nextAttemptAt = Date.now() + _syncRetryDelay(q.attempts || 1);
          _setSyncProgress(
            "push",
            attempted,
            queue.length,
            "Upload attempt failed for " +
              q.collection +
              ": " +
              errorInfo.message,
          );
          await _recordSyncEvent({
            type: "operation",
            status: "failed",
            stage: "upload",
            direction: "upload",
            collection: q.collection,
            recordKey: q.recordKey,
            operation: q.operation || "upsert",
            errorCode: errorInfo.code,
            errorCategory: errorInfo.category,
            message: errorInfo.message,
          });
          if (
            !errorInfo.retryable ||
            (q.attempts || 0) >= _syncDeadLetterLimit
          ) {
            q.status = "dead-letter";
            try {
              await _moveQueueEntryToDeadLetter(q, q.lastError);
            } catch (archiveError) {
              q.status = "dead-letter";
              delete q.processingAt;
              q.archiveError = _safeSyncLogText(
                archiveError.message || String(archiveError),
              );
              q.failedAt = Date.now();
              q.nextAttemptAt = 0;
              await dbPut("sync_queue", q);
              _lastSyncError =
                "Could not retain failed operation: " +
                q.archiveError +
                " (original sync error: " +
                q.lastError +
                ")";
              _syncState = {
                ..._syncState,
                phase: "error",
                failed,
                lastError: _lastSyncError,
              };
              _broadcastSyncStatus();
              setFbStatus("error");
              clearTimeout(_syncRetryTimer);
              console.error(
                "[SYNC] failed operation could not be archived:",
                archiveError,
              );
              await _recordSyncEvent({
                type: "dead-letter-archive",
                status: "failed",
                stage: "recovery",
                direction: "local",
                collection: q.collection,
                recordKey: q.recordKey,
                operation: q.operation || "upsert",
                errorCode: "storage-error",
                errorCategory: "storage",
                message: q.archiveError,
              });
              break;
            }
            await _recordSyncEvent({
              type: "dead-letter",
              status: "retained",
              stage: "recovery",
              direction: "local",
              collection: q.collection,
              recordKey: q.recordKey,
              operation: q.operation || "upsert",
              errorCode: errorInfo.code,
              errorCategory: errorInfo.category,
              message: q.lastError,
            });
            _lastSyncError = q.lastError;
            _syncState = {
              ..._syncState,
              phase: "dead-letter",
              failed: failed,
              lastError: _lastSyncError,
            };
            _broadcastSyncStatus();
            setFbStatus("error");
            if (!silent) {
              toast(
                "Sync dead-letter: " +
                  (q.collection || "record") +
                  " failed after " +
                  (q.attempts || 0) +
                  " attempts",
                "err",
              );
            }
            if (errorInfo.blocksQueue) break;
            continue;
          }
          await dbPut("sync_queue", q);
          _lastSyncError = q.lastError;
          // Keep retrying automatically. Previously a failed queue item was
          // left in `pending` with no guaranteed future drain, so the UI could
          // remain stuck on "Pending" indefinitely.
          clearTimeout(_syncRetryTimer);
          const retryDelay = Math.max(0, q.nextAttemptAt - Date.now());
          await _recordSyncEvent({
            type: "retry-scheduled",
            status: "waiting",
            stage: "upload",
            direction: "upload",
            collection: q.collection,
            recordKey: q.recordKey,
            operation: q.operation || "upsert",
            errorCode: errorInfo.code,
            errorCategory: errorInfo.category,
            message: "Retry scheduled in " + retryDelay + "ms",
          });
          _syncRetryTimer = setTimeout(() => {
            if (navigator.onLine && fbReady && fbDb) scheduleSync(0);
          }, retryDelay);
          if (errorInfo.blocksQueue) break;
        }
      }
      if (leaseLost) {
        const error = new Error(
          "Sync lease ownership was lost; upload acknowledgement remains queued",
        );
        error.code = "sync-lease-lost";
        throw error;
      }
      await _finishSyncStage(
        syncSession,
        activeSyncStage,
        failed
          ? "failed"
          : attempted < queue.length
            ? "interrupted"
            : "completed",
        {
          processedCount: attempted,
          successCount: processed,
          failedCount: failed,
          outcome: failed
            ? "Some operations remain queued or were retained for review"
            : attempted < queue.length
              ? "Processing stopped before the full queue was attempted"
              : blocked
                ? "Uploaded " +
                  processed +
                  " operation(s); " +
                  blocked +
                  " await dependencies"
                : "All attempted uploads were acknowledged",
        },
      );
      activeSyncStage = null;
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "VERIFY_UPLOADS",
        name: "Verify upload acknowledgements",
        sequence: 7,
      });
      const queueAfterSync = await dbAll("sync_queue");
      const uploadedIds = new Set(uploadedEntryIds);
      const remainingUploadedIds = queueAfterSync.filter((entry) =>
        uploadedIds.has(entry.id),
      );
      if (remainingUploadedIds.length)
        throw new Error(
          "Some uploaded operations were not removed from the local queue",
        );
      await _finishSyncStage(
        syncSession,
        activeSyncStage,
        "completed",
        {
          processedCount: uploadedEntryIds.length,
          successCount: uploadedEntryIds.length,
          outcome: "Confirmed successful operations are absent from the outbox",
        },
      );
      activeSyncStage = null;
      const pendingCount = queueAfterSync.filter(
        (entry) =>
          entry.status !== "done" && entry.status !== "dead-letter",
      ).length;
      const retainedCount =
        queueAfterSync.filter((entry) => entry.status === "dead-letter")
          .length + (await _readDeadLetters()).length;
      if (pendingCount || retainedCount || invalidCount) sessionStatus = "partial";
      _pushFailCount = failed;
      _syncState = {
        ..._syncState,
        phase: failed ? "error" : "idle",
        done: attempted,
        total: queue.length,
        failed,
        blocked,
        lastError: _lastSyncError,
      };
      const retryablePending = queueAfterSync.filter(
        (entry) =>
          entry.status !== "done" &&
          entry.status !== "dead-letter" &&
          entry.status !== "blocked",
      );
      if (retryablePending.length) {
        const nextRetryAt = retryablePending
          .reduce(
            (earliest, entry) =>
              Math.min(earliest, entry.nextAttemptAt || Date.now()),
            Infinity,
          );
        clearTimeout(_syncRetryTimer);
        _syncRetryTimer = setTimeout(() => {
          if (navigator.onLine && fbReady && fbDb) scheduleSync(0);
        }, Math.max(0, nextRetryAt - Date.now()));
      } else {
        clearTimeout(_syncRetryTimer);
        _syncRetryTimer = null;
      }
      if (!failed) {
        _lastSyncError = null;
        _syncState = {
          ..._syncState,
          failed: 0,
          blocked,
          lastError: null,
          ...(pendingCount || retainedCount
            ? {}
            : { lastSuccessAt: Date.now() }),
        };
        _pushFailCount = 0;
        setFbStatus("on");
        _setSyncProgress(
          "push",
          queue.length,
          queue.length,
          queue.length ? "Upload complete" : "No changes waiting to upload",
        );
      } else {
        setFbStatus("error");
        _setSyncProgress(
          "error",
          attempted,
          queue.length,
          failed + " upload attempt(s) failed; retry/review details are available in Sync Management",
        );
      }
      if (!silent && !failed && !pendingCount && !retainedCount)
        toast(
          processed
            ? `Synced ${processed} change(s) ✓`
            : "Already synchronized ✓",
          "ok",
        );
      return {
        processed,
        failed,
        blocked,
        pending: pendingCount,
        retained: retainedCount,
      };
    } catch (e) {
      sessionStatus = "failed";
      if (activeSyncStage) {
        try {
          await _finishSyncStage(
            syncSession,
            activeSyncStage,
            navigator.onLine ? "failed" : "interrupted",
            {
              errorCode: e.code || "",
              errorMessage: e.message || String(e),
              reason: e.message || String(e),
            },
          );
        } catch (stageError) {
          console.error("[SYNC] Could not persist failed queue stage:", stageError);
        }
        activeSyncStage = null;
      }
      _lastSyncError = _safeSyncLogText(e.message || String(e));
      _pushFailCount = Math.max(1, _pushFailCount);
      _syncState = {
        ..._syncState,
        phase: "error",
        failed: _pushFailCount,
        lastError: _lastSyncError,
      };
      _broadcastSyncStatus();
      setFbStatus("error");
      _setSyncProgress(
        "error",
        attempted,
        queue.length,
        _lastSyncError,
      );
      console.error("[SYNC] queue processing failed:", e);
      throw e;
    } finally {
      try {
        if (syncSession) {
          syncSession.uploadedRecords += processed;
          syncSession.failedRecords += failed;
          if (ownsSession)
            await _finishSyncSession(
              syncSession,
              failed || sessionStatus === "failed" ? "failed" : sessionStatus,
              _lastSyncError || "",
            );
          else await _saveSyncSession(syncSession);
        }
      } finally {
        _syncProcessing = false;
        if (!options.coordinated) await _releaseSyncLease();
        updateSyncDot();
        if (!failed) _scheduleClearSyncProgress();
      }
    }
  };
  return options.coordinated ? run() : _withSyncLock(run);
}

async function forcePushToFirebase(silent = false, options = {}) {
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    if (!silent)
      toast("Complete initial synchronization before uploading changes.", "err");
    return;
  }
  if (!fbReady || !fbDb) {
    if (!silent) toast("Warning: Connect Firebase first", "err");
    return;
  }
  if (!navigator.onLine) {
    if (!silent) toast("No internet connection — changes remain queued", "err");
    throw new Error("Offline; queued changes were not uploaded");
  }
  if (!options.itemsPrepared) await deduplicateItems(options);
  if (!options.salesPrepared) await deduplicateSales(options);
  if (!silent) setFbStatus("syncing");
  // Local writes are queued at the point of change. Do not scan and requeue
  // every local record here, otherwise each manual push creates a full upload.
  const result = await processSyncQueue(true, null, options);
  if (result.busy) {
    const error = new Error(
      "Another sync worker is active; changes remain queued",
    );
    error.syncPartial = true;
    throw error;
  }
  if (result.failed > 0) {
    _lastSyncError = _lastSyncError || `${result.failed} upload(s) failed`;
    const error = new Error(
      `${result.failed} change(s) failed or were retained for review`,
    );
    error.syncPartial = true;
    if (!silent) toast(error.message + " — open Sync Management", "err");
    throw error;
  }
  if (result.pending > 0 || result.retained > 0) {
    const error = new Error(
      result.pending +
        " change(s) remain queued and " +
        result.retained +
        " failed operation(s) are retained for review" +
        (result.blocked
          ? "; " + result.blocked + " are waiting for required records"
          : ""),
    );
    error.syncPartial = true;
    if (!silent) toast(error.message + " — open Sync Management", "err");
    throw error;
  }
  if (!silent) {
    toast("All local changes pushed ✓", "ok");
  }
}

async function pullFromFirebase(silent = false, options = {}) {
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") {
    if (!silent)
      toast("Complete initial synchronization before downloading changes.", "err");
    return;
  }
  if (!fbReady || !fbDb) {
    if (!silent) toast("Warning: Not connected to Firebase", "err");
    return;
  }
  if (!navigator.onLine) {
    const error = new Error("Offline; cloud changes were not downloaded");
    if (!silent) toast(error.message, "err");
    throw error;
  }
  const run = async () => {
    if (!options.coordinated && !(await _acquireSyncLease())) {
      const error = new Error("Another sync worker is active");
      error.syncPartial = true;
      throw error;
    }
    const ownsSession = !_activeSyncSession;
    let syncSession = _activeSyncSession;
    let sessionStatus = "completed";
    let changed = 0;
    let completed = 0;
    let total = 0;
    let activeSyncStage = null;
    try {
      if (!syncSession) syncSession = await _beginSyncSession("download");
      if (!silent) setFbStatus("syncing");
      _setSyncProgress("pull", 0, 0, "Preparing cloud download");
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "DOWNLOAD_CHANGES",
        name: "Download cloud changes",
        sequence: 8,
      });
      const stores = [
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
      ];
      const env = getFirebaseEnv();
      const { getDocsFromServer, query, where } = window._fbImports || {};
      if (typeof getDocsFromServer !== "function")
        throw new Error("Firestore server download is unavailable");
      const resumeKey = _syncResumeKey(env, "pull");
      let resume = await _syncMetaGet(resumeKey);
      const fullPull = !!options.full || !!(resume && resume.full);
      if (!resume || resume.full !== fullPull) {
        await _clearSyncResume(resumeKey, true);
        resume = { key: resumeKey, full: fullPull, startedAt: Date.now() };
        await _syncMetaPut(resume);
      }
      const checkpointPrefix = resumeKey + ":record:";
      const checkpoints = new Map(
        (await dbAll("sync_meta"))
          .filter((record) => record.key.startsWith(checkpointPrefix))
          .map((record) => [record.key, record.signature]),
      );
      const pullStartedAt = new Date().toISOString();
      const firstSyncState =
        !options.full && env !== "development"
          ? await _firstSyncState()
          : null;
      const bootstrapCursor =
        typeof firstSyncState?.startedAt === "string" &&
        Number.isFinite(Date.parse(firstSyncState.startedAt))
          ? firstSyncState.startedAt
          : "";
      const sizes = {};
      const snapshots = [];
      for (const store of stores) {
        if (!db.objectStoreNames.contains(store)) continue;
        const cursorKey = "cursor:" + env + ":" + store;
        const cursorRec = fullPull ? null : await _syncMetaGet(cursorKey);
        const cursor = (cursorRec && cursorRec.value) || bootstrapCursor;
        const developmentBootstrap =
          env === "development" && !options.full && !cursor;
        const incremental =
          !options.full && !developmentBootstrap && Boolean(cursor);
        let snap;
        if (incremental) {
          if (typeof query !== "function" || typeof where !== "function")
            throw new Error(
              "Incremental Firestore queries are unavailable; refusing a full collection download",
            );
          try {
            snap = await getDocsFromServer(
              query(fbCol(store), where("_syncUpdatedAt", ">", cursor)),
            );
          } catch (incrementalError) {
            const error = new Error(
              "Incremental pull failed for " +
                store +
                "; no full collection download was attempted: " +
                (incrementalError.message || String(incrementalError)),
            );
            error.code = incrementalError.code || "";
            throw error;
          }
        } else {
          if (!options.full && !developmentBootstrap)
            throw new Error(
              "No incremental cursor is available for " +
                store +
                "; run an explicit full recovery to establish one",
            );
          snap = await getDocsFromServer(fbCol(store));
        }
        sizes[store] = snap.size;
        total += snap.size;
        snapshots.push([
          store,
          snap,
          cursorKey,
          cursor,
          developmentBootstrap,
        ]);
      }
      await _finishSyncStage(syncSession, activeSyncStage, "completed", {
        processedCount: total,
        successCount: total,
        outcome: options.full
          ? "Full cloud snapshot fetched for explicit recovery"
          : "Cloud changes fetched using incremental collection cursors",
      });
      activeSyncStage = null;
      _setSyncProgress(
        "pull",
        0,
        total,
        total ? "Preparing downloaded records" : "No new records to download",
      );
      const newCursors = [];
      const pendingDeletions = [];
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "APPLY_LOCAL_CHANGES",
        name: "Apply downloaded changes locally",
        sequence: 9,
      });
      for (const [
        store,
        snap,
        cursorKey,
        cursor,
        developmentBootstrap,
      ] of snapshots) {
        const localCache = snap.size
          ? _createRemoteLocalCache(await dbAll(store))
          : null;
        const matchingQueue =
          snap.size && db.objectStoreNames.contains("sync_queue")
            ? await dbAll("sync_queue")
            : null;
        let maxCursor = "";
        let collectionCompleted = 0;
        let collectionChanged = 0;
        let collectionSkipped = 0;
        for (const d of snap.docs) {
          const data = { ...d.data(), fbId: d.id };
          if (data._syncUpdatedAt && data._syncUpdatedAt > maxCursor)
            maxCursor = data._syncUpdatedAt;
          const checkpointKey = _syncPullCheckpointKey(
            checkpointPrefix,
            store,
            d.id,
          );
          const signature = _syncValue(data);
          if (checkpoints.get(checkpointKey) === signature) {
            collectionCompleted++;
            completed++;
            _setSyncProgress(
              "pull",
              completed,
              total,
              "Resuming " +
                store.replace(/_/g, " ") +
                ": " +
                collectionCompleted +
                " of " +
                snap.size +
                " records",
            );
            continue;
          }
          if (options.coordinated && data._syncDeleted) {
            pendingDeletions.push({
              store,
              data,
              id: d.id,
              localCache,
              matchingQueue,
            });
            continue;
          }
          const skipped =
            (store === "sales" && _isDeletedSaleRemote(d.id, data)) ||
            (store === "finances" && _isDeletedFinanceRemote(d.id, data));
          if (skipped) {
            collectionSkipped++;
          } else if (
            await _applyRemoteRecord(
              store,
              data,
              d.id,
              localCache,
              matchingQueue,
            )
          ) {
            changed++;
            collectionChanged++;
          }
          await _syncMetaPut({
            key: checkpointKey,
            signature,
            updatedAt: Date.now(),
          });
          checkpoints.set(checkpointKey, signature);
          completed++;
          collectionCompleted++;
          _setSyncProgress(
            "pull",
            completed,
            total,
            "Downloading " +
              store.replace(/_/g, " ") +
              ": " +
              collectionCompleted +
              " of " +
              snap.size +
              " records",
          );
        }
        await _recordSyncEvent({
          type: "collection-pull",
          status: "completed",
          stage: "download",
          direction: "download",
          collection: store,
          message:
            collectionCompleted +
            " records inspected; " +
            collectionChanged +
            " local records changed; " +
            collectionSkipped +
            " tombstones skipped",
        });
        const nextCursor = maxCursor || cursor || pullStartedAt;
        if (nextCursor)
          newCursors.push({
            key: cursorKey,
            value:
              developmentBootstrap || options.full
                ? nextCursor > pullStartedAt
                  ? nextCursor
                  : pullStartedAt
                : nextCursor,
          });
        if (nextCursor)
          await _syncMetaPut({
            key: cursorKey,
            value:
              developmentBootstrap || options.full
                ? nextCursor > pullStartedAt
                  ? nextCursor
                  : pullStartedAt
                : nextCursor,
          });
      }
      await _finishSyncStage(syncSession, activeSyncStage, "completed", {
        processedCount: completed,
        successCount: completed,
        outcome: changed + " local record(s) changed",
      });
      activeSyncStage = null;
      activeSyncStage = await _beginSyncStage(syncSession, {
        stageId: "APPLY_DELETIONS",
        name: "Apply cloud deletion markers",
        sequence: 10,
        totalCount: pendingDeletions.length,
      });
      let deleted = 0;
      for (const entry of pendingDeletions) {
        const signature = _syncValue(entry.data);
        const checkpointKey = _syncPullCheckpointKey(
          checkpointPrefix,
          entry.store,
          entry.id,
        );
        if (checkpoints.get(checkpointKey) !== signature && (
          await _applyRemoteRecord(
            entry.store,
            entry.data,
            entry.id,
            entry.localCache,
            entry.matchingQueue,
          )
        )) {
          changed++;
          deleted++;
        }
        await _syncMetaPut({
          key: checkpointKey,
          signature,
          updatedAt: Date.now(),
        });
        checkpoints.set(checkpointKey, signature);
        completed++;
        _setSyncProgress(
          "pull",
          completed,
          total,
          "Applying cloud deletion markers: " +
            deleted +
            " of " +
            pendingDeletions.length +
            " records changed",
        );
      }
      await _finishSyncStage(syncSession, activeSyncStage, "completed", {
        processedCount: pendingDeletions.length,
        successCount: deleted,
        outcome:
          deleted +
          " local record(s) removed from " +
          pendingDeletions.length +
          " cloud deletion marker(s)",
      });
      activeSyncStage = null;
      await _skipSyncStage(
        syncSession,
        {
          stageId: "SYNC_ATTACHMENTS",
          name: "Synchronize attachments",
          sequence: 11,
        },
        "Photos remain local-only; attachment synchronization is out of scope",
      );
      if (options.full) {
        _setSyncProgress(
          "pull",
          0,
          0,
          "Reading full cloud stock snapshots for explicit reconciliation",
        );
        await _runStockReconciliation(syncSession);
      } else {
        await _skipSyncStage(
          syncSession,
          {
            stageId: "RECONCILE_DATA",
            name: "Compare local and cloud stock",
            sequence: 12,
          },
          "Full stock comparison is reserved for explicit recovery; incremental sync avoids full collection reads",
        );
      }
      if (!options.coordinated) {
        activeSyncStage = await _beginSyncStage(syncSession, {
          stageId: "COMMIT_CHECKPOINTS",
          name: "Commit download checkpoints",
          sequence: 14,
        });
        for (const c of newCursors) await _syncMetaPut(c);
        await _clearSyncResume(resumeKey, true);
        await deduplicateItems({ coordinated: !!options.coordinated });
        await _finishSyncStage(syncSession, activeSyncStage, "completed", {
          processedCount: newCursors.length,
          successCount: newCursors.length,
          outcome: "Saved " + newCursors.length + " collection cursor(s)",
        });
        activeSyncStage = null;
      }
      if (!options.coordinated) {
        await refreshUI({ sync: false });
        setFbStatus("on");
        updateSyncDot();
      }
      _setSyncProgress("pull", total, total, "Download complete");
      if (!options.coordinated) _scheduleClearSyncProgress();
      if (!silent) toast(`Pulled ${changed} cloud change(s) ✓`, "ok");
      return {
        changed,
        sizes,
        checkpoints: options.coordinated ? newCursors : [],
      };
    } catch (e) {
      sessionStatus = "failed";
      if (activeSyncStage) {
        try {
          await _finishSyncStage(
            syncSession,
            activeSyncStage,
            navigator.onLine ? "failed" : "interrupted",
            {
              errorCode: e.code || "",
              errorMessage: e.message || String(e),
              reason: e.message || String(e),
            },
          );
        } catch (stageError) {
          console.error("[SYNC] Could not persist failed download stage:", stageError);
        }
        activeSyncStage = null;
      }
      const errorInfo = _classifySyncError(e);
      _lastSyncError = errorInfo.message;
      _pushFailCount = Math.max(1, _pushFailCount);
      _syncState = {
        ..._syncState,
        phase: "error",
        failed: _pushFailCount,
        lastError: _lastSyncError,
      };
      _broadcastSyncStatus();
      setFbStatus("error");
      _setSyncProgress(
        "error",
        completed,
        total,
        "Download failed: " + errorInfo.message,
      );
      await _recordSyncEvent({
        type: "pull",
        status: "failed",
        stage: "download",
        direction: "download",
        errorCode: errorInfo.code,
        errorCategory: errorInfo.category,
        message: errorInfo.message,
      });
      if (!silent) toast("Pull failed: " + e.message, "err");
      throw e;
    } finally {
      try {
        if (syncSession) {
          syncSession.downloadedRecords += completed;
          if (sessionStatus === "failed") syncSession.failedRecords++;
          if (ownsSession)
            await _finishSyncSession(
              syncSession,
              sessionStatus,
              sessionStatus === "failed" ? _lastSyncError || "" : "",
            );
          else await _saveSyncSession(syncSession);
        }
      } finally {
        if (!options.coordinated) await _releaseSyncLease();
      }
    }
  };
  return options.coordinated ? run() : _withSyncLock(run);
}

/**
 * Destructive recovery: discard syncable local data and restore the latest
 * cloud snapshot. This intentionally bypasses the outbox so the restore
 * cannot upload deletes back to Firebase.
 */
async function syncRestoreFromCloud(silent = false) {
  if (!fbReady || !fbDb || !navigator.onLine)
    throw new Error("Firebase is not connected");
  await _withSyncLock(async () => {
    const stores = _SYNCABLE_STORES.filter((s) =>
      db.objectStoreNames.contains(s),
    );
    const all = stores.concat(
      ["sync_queue", "sync_meta"].filter((s) =>
        db.objectStoreNames.contains(s),
      ),
    );
    await new Promise((resolve, reject) => {
      const tx = db.transaction(all, "readwrite");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      all.forEach((s) => tx.objectStore(s).clear());
    });
    _syncClock = 0;
    _lastSyncError = null;
    _pushFailCount = 0;
  });
  await runNormalSync({
    push: false,
    pull: true,
    fullPull: true,
    reason: "cloud-restore",
    silent: true,
  });
  await refreshUI({ sync: false });
  await updateSyncDot();
  if (!silent) toast("Local data restored from cloud ✓", "ok");
}
window.syncRestoreFromCloud = syncRestoreFromCloud;

async function restoreLocalFromCloud() {
  if (
    !confirm(
      "Replace local inventory with the latest cloud snapshot?\n\nUnsynced local changes will be discarded.",
    )
  )
    return;
  try {
    await syncRestoreFromCloud(false);
  } catch (e) {
    toast("Restore failed: " + e.message, "err");
  }
}
window.restoreLocalFromCloud = restoreLocalFromCloud;

/** Recreate pending outbox entries from local records without changing data. */
async function syncRebuildOutbox(silent = false) {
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

function disconnectFirebase() {
  if (fbUnsub) {
    fbUnsub();
    fbUnsub = null;
  }
  if (typeof window._fbUnsubSales === "function") {
    window._fbUnsubSales();
    window._fbUnsubSales = null;
  }
  if (typeof window._fbUnsubFin === "function") {
    window._fbUnsubFin();
    window._fbUnsubFin = null;
  }
  if (typeof window._fbUnsubWish === "function") {
    window._fbUnsubWish();
    window._fbUnsubWish = null;
  }
  if (typeof window._fbUnsubSz === "function") {
    window._fbUnsubSz();
    window._fbUnsubSz = null;
  }
  if (typeof window._fbUnsubBd === "function") {
    window._fbUnsubBd();
    window._fbUnsubBd = null;
  }
  fbApp = null;
  fbDb = null;
  fbReady = false;
  localStorage.removeItem("fb_config");
  const cfgInput = document.getElementById("fb-config-input");
  if (cfgInput) cfgInput.value = "";
  setFbStatus("off");
  toast("Firebase disconnected", "");
}

async function reconnectFirebase() {
  toast("Reconnecting...", "");
  await initFirebase();
}

// Single button standing in for the old separate Reconnect/Disconnect pair -
// its label already reflects current state (see setFbStatus()).
async function toggleFirebaseConnection() {
  if (fbReady) {
    disconnectFirebase();
  } else {
    await reconnectFirebase();
  }
}
window.toggleFirebaseConnection = toggleFirebaseConnection;

async function runSyncDebug() {
  const log = document.getElementById("debug-log");
  const localEl = document.getElementById("debug-local-items");
  const fbEl = document.getElementById("debug-fb-items");
  const addLog = (msg) => {
    if (log) {
      log.textContent += msg + "\n";
      log.scrollTop = log.scrollHeight;
    }
    console.log("[DEBUG]", msg);
  };

  log.textContent = "";
  addLog("Starting sync debug...");
  addLog(
    "Environment: " +
      getFirebaseEnvConfig().label +
      " (" +
      fbColName("items") +
      ",...)",
  );
  addLog(
    "fbReady=" + fbReady + " fbDb=" + !!fbDb + " online=" + navigator.onLine,
  );

  const localItems = await dbAll("items");
  if (localEl) localEl.textContent = localItems.length;
  addLog("Local items: " + localItems.length);
  addLog("Items with fbId: " + localItems.filter((i) => i.fbId).length);

  if (!fbReady || !fbDb) {
    addLog("Error: Firebase not connected! Reconnecting...");
    await initFirebase();
    if (!fbReady) {
      addLog("Error: Reconnect failed");
      return;
    }
    addLog("Reconnected");
  }

  try {
    const { collection, getDocs } = await waitForFbImports();
    const snap = await getDocs(fbCol("items"));
    if (fbEl) fbEl.textContent = snap.size;
    addLog("Firebase items: " + snap.size);

    if (snap.size === 0 && localItems.length > 0) {
      addLog("Firebase empty but local has " + localItems.length + " items");
      addLog("Pushing all local items now...");
      const result = await runNormalSync({
        push: true,
        pull: false,
        reason: "sync-diagnostics",
        silent: true,
      });
      if (result.status === "partial") throw new Error(result.pushError);
      addLog("Push complete");
    } else if (snap.size > 0) {
      addLog("Pulling " + snap.size + " items from Firebase...");
      await runNormalSync({
        push: false,
        pull: true,
        reason: "sync-diagnostics",
        silent: true,
      });
      addLog("Pull complete. Local now: " + (await dbAll("items")).length);
    } else {
      addLog("Both empty. Add items and push.");
    }
  } catch (e) {
    addLog("Error: Error: " + e.message);
    console.error("[DEBUG]", e);
  }
}

// ===================================================================
// Day status is tracked in Operations to Day (reports/reconciliation only).
// It does not lock tabs, sheets, sales, or inventory actions.
// ===================================================================

function clearDayTabLocks() {
  document
    .querySelectorAll(".nav-btn")
    .forEach((btn) => btn.classList.remove("disabled"));
  const overlay = document.getElementById("day-closed-overlay");
  if (overlay) overlay.classList.remove("show");
}

// ===================================================================
// BUSINESS DAY MANAGEMENT (Operations tab - tracking & reconciliation)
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
      : Number.isFinite(unitPrice) && Number.isFinite(buyPrice) && buyPrice >= 0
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
  if (bday) {
    activeDay = bday;
    updateDayBanner();
    if (isDayOpen()) updateDayLiveStats();
  }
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
    const items = await dbAll("items");
    bday.openingStockCost = items.reduce(
      (s, i) => s + (i.buyPrice || i.buy || 0) * (i.qty || 0),
      0,
    );
    bday.openingStockRetail = items.reduce(
      (s, i) => s + (i.sellPrice || i.sell || 0) * (i.qty || 0),
      0,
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
  // Note: tracks NEW items added today (by createdAt).
  // Restocks to existing items are not separately tracked - a future
  // 'stock_events' log store would capture this properly.
  const todayStart =
    (activeDay.businessDate || activeDay.business_date) + "T00:00:00";
  const items = await dbAll("items");
  const purchases = items.filter(
    (i) => i.createdAt && i.createdAt >= todayStart,
  );
  const closingStockCost = items.reduce(
    (s, i) => s + (i.buyPrice || i.buy || 0) * (i.qty || 0),
    0,
  );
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
  set("ds-opening-stock", fmt(activeDay.openingStockCost || 0));
  set("ds-closing-stock", fmt(closingStockCost));
  set("ds-purchases", purchases.length);
  set(
    "ds-purchases-val",
    fmt(purchases.reduce((s, i) => s + i.buy * i.qty, 0)),
  );

  // Stock movement bar
  const opening = activeDay.openingStockCost || 0;
  const pct =
    opening > 0
      ? Math.min(
          100,
          Math.round(((opening - closingStockCost) / opening) * 100),
        )
      : 0;
  const bar = document.getElementById("ds-stock-bar");
  const lbl = document.getElementById("ds-stock-pct-label");
  if (bar) bar.style.width = pct + "%";
  if (lbl) lbl.textContent = pct + "%";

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
  const items = await dbAll("items");
  const todayStart2 =
    (activeDay.businessDate || activeDay.business_date) + "T00:00:00";
  const purchases = items.filter(
    (i) => i.createdAt && i.createdAt >= todayStart2,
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
  activeDay.purchasesCount = purchases.length;
  activeDay.purchaseCost = purchases.reduce(
    (s, i) => s + (i.buyPrice || i.buy || 0) * (i.qty || 0),
    0,
  );
  activeDay.closingStockCost = items.reduce(
    (s, i) => s + (i.buyPrice || i.buy || 0) * (i.qty || 0),
    0,
  );

  await dbPut("business_days", activeDay);
  document.getElementById("day-summary-sheet").classList.remove("open");
  clearDayTabLocks();
  updateDayBanner();
  renderDaySessionsList();
  renderDashboard();
  toast("Day closed. You can reopen it from Operations to Day anytime.", "ok");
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

async function _voidSaleUnlocked(saleId, expectedRevision) {
  let voidCommitted = false;
  let deleteMarkerFailed = false;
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
    const item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    if (sale.itemId != null && !item) {
      toast("Cannot void sale: original inventory item is missing", "err");
      return;
    }
    let shoeSize = null;
    if (item?.isShoe && (sale.itemSize || sale.size)) {
      const sizes = await getShoeSizes(item.code);
      shoeSize = sizes.find(
        (record) => record.size === parseInt(sale.itemSize || sale.size, 10),
      );
      if (!shoeSize) {
        toast("Cannot void sale: original shoe size is missing", "err");
        return;
      }
    }
    const restoreQty = Number(sale.qty == null ? 1 : sale.qty);
    if (!Number.isInteger(restoreQty) || restoreQty < 1) {
      toast("Cannot void sale: recorded quantity is invalid", "err");
      return;
    }

    let stockItem = null;
    let stockSize = null;
    if (item && !item.isRecord) {
      if (shoeSize) {
        const available = await readableStockQty(shoeSize, shoeSize.id);
        shoeSize.qty = available + restoreQty;
        shoeSize.qtyCache = shoeSize.qty;
        shoeSize.updatedAt = new Date().toISOString();
        const allSizes = await getShoeSizes(item.code);
        item.qty = allSizes.reduce(
          (total, size) =>
            total +
            (String(size.id) === String(shoeSize.id)
              ? shoeSize.qty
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
      shoeSize: stockSize,
      restoreQty,
      finances,
      monitorRows,
    });
    voidCommitted = true;
    try {
      _rememberDeletedSale(sale);
    } catch (error) {
      console.error("[voidSale] delete marker could not be stored", error);
      deleteMarkerFailed = true;
    }
    scheduleSync();
    closeSaleDetailSheet();
    toast(
      deleteMarkerFailed
        ? "Sale voided and queued for sync, but its local deletion marker could not be saved"
        : "Sale voided - stock restored",
      deleteMarkerFailed ? "err" : "ok",
    );

    // Refresh
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    if (activeDay) updateDayLiveStats();
    try {
      renderFinancePage();
    } catch (_) {
      /* intentionally ignored */
    }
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
    icon.textContent = "Open";
    badge.textContent = "OPEN";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:#dcfce7;color:#16a34a;";
    title.textContent = "Business Day Open";
    title.style.color = "var(--green)";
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
    icon.textContent = "Closed";
    badge.textContent = "CLOSED";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:#fef3c7;color:#92400e;";
    title.textContent = "Business Day Closed";
    title.style.color = "#d97706";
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
    icon.textContent = "Locked";
    badge.textContent = "LOCKED";
    badge.style.cssText =
      "display:inline-block;font-size:11px;font-weight:800;font-family:var(--mono);padding:4px 12px;border-radius:20px;margin-bottom:8px;letter-spacing:1px;background:var(--surface2);color:var(--muted);";
    title.textContent = "Archived Day";
    title.style.color = "var(--muted)";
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
  if (!activeDay) return;
  // Always the real calendar date - same as the Dashboard's "Today" filter -
  // so these live figures never drift out of sync with it. (activeDay.businessDate
  // can lag behind if the app stays open across midnight without a reload.)
  const today = todayDateStr();
  const sales = await dbAll("sales");
  const fins = await dbAll("finances");

  // Filter to today
  const daySales = sales.filter((s) => _historySaleDate(s) === today);
  const dayFins = fins.filter(
    (e) => (e.date || (e.createdAt || "").split("T")[0]) === today,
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
  const injected = dayFins
    .filter((e) => e.type === "injection" || e.type === "investment")
    .reduce((a, e) => a + (e.amount || 0), 0);
  const stockBought = dayFins
    .filter((e) => e.type === "stock_purchase")
    .reduce((a, e) => a + (e.amount || 0), 0);
  const expenses = dayFins
    .filter((e) => e.type === "expense")
    .reduce((a, e) => a + (e.amount || 0), 0);
  const withdrawn = dayFins
    .filter((e) => e.type === "withdrawal")
    .reduce((a, e) => a + (e.amount || 0), 0);

  // ── Cash position ──────────────────────────────────────────
  // Cash at hand = cash sales + cash injections − withdrawals − cash expenses − stock bought with cash
  const cashAtHand = cashRev + injected - withdrawn - expenses - stockBought;
  const mpesaBal = mpesaRev;
  const netFlow = totalRev + injected - withdrawn - expenses - stockBought;
  const totalIn = cashRev + mpesaRev + tillRev + injected;
  const totalOut = stockBought + expenses + withdrawn;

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
  set(
    "day-total-in",
    revenueUnavailable
      ? _unknownSalesLabel(dayTotals.unknownRevenue)
      : fmt(totalIn),
  );

  // Money Out
  set("day-stock-purchased", fmt(stockBought));
  const stockEntries = dayFins.filter((e) => e.type === "stock_purchase");
  set(
    "day-stock-purchased-desc",
    stockEntries.length
      ? stockEntries.length +
          " purchase" +
          (stockEntries.length !== 1 ? "s" : "")
      : "no purchases today",
  );
  set("day-expenses", fmt(expenses));
  const expEntries = dayFins.filter((e) => e.type === "expense");
  set(
    "day-expenses-desc",
    expEntries.length
      ? expEntries.length + " expense" + (expEntries.length !== 1 ? "s" : "")
      : "no expenses today",
  );
  set("day-withdrawn", fmt(withdrawn));
  const wdEntries = dayFins.filter((e) => e.type === "withdrawal");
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
    revenueUnavailable
      ? _unknownSalesLabel(dayTotals.unknownRevenue)
      : (cashAtHand >= 0 ? "" : "-") + fmt(Math.abs(cashAtHand)),
  );
  set(
    "day-mpesa-balance",
    mpesaTotals.unknownRevenue
      ? _unknownSalesLabel(mpesaTotals.unknownRevenue)
      : fmt(mpesaBal),
  );
  set(
    "day-net-flow",
    revenueUnavailable
      ? _unknownSalesLabel(dayTotals.unknownRevenue)
      : (netFlow >= 0 ? "+" : "") + fmt(netFlow),
  );
  setColor(
    "day-cash-at-hand",
    cashAtHand >= 0 ? "var(--accent)" : "var(--red)",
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
  const bday = await dbGet("business_days", id);
  if (!bday) {
    toast("Session not found", "err");
    return;
  }
  const date = bday.businessDate || bday.business_date || "";
  const revenue = fmt(bday.revenue || 0);
  const profit = fmt(bday.profit || 0);
  const sales = bday.salesCount || 0;
  toast(
    fmtFullDate(date) +
      " — Rev: " +
      revenue +
      ", Profit: " +
      profit +
      ", Sales: " +
      sales,
    "ok",
  );
}
window.viewPastSession = viewPastSession;

// ═══════════════════════════════════════════════════════════
// RESTOCK
// ═══════════════════════════════════════════════════════════
async function toggleRestock() {
  const panel = document.getElementById("restock-panel");
  if (!panel) return;
  const item = currentDetailId ? await dbGet("items", currentDetailId) : null;
  if (item?.isShoe) {
    toast("Pick a size from the grid, then restock that size", "err");
    return;
  }
  panel.style.display = panel.style.display === "none" ? "block" : "none";
  if (panel.style.display !== "block") return;
  const buyEl = document.getElementById("restock-buy");
  const sellEl = document.getElementById("restock-sell");
  const qtyEl = document.getElementById("restock-qty");
  if (item && buyEl)
    buyEl.value = item.buyPrice ?? item.buy ?? item.defaultBuy ?? "";
  if (item && sellEl)
    sellEl.value = item.sellPrice ?? item.sell ?? item.defaultSell ?? "";
  if (qtyEl) qtyEl.value = "";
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
    const unitBuy = buyRaw !== null ? buyRaw : item.buyPrice || item.buy || 0;
    if (sellRaw !== null) {
      item.sellPrice = sellRaw;
    }
    if (buyRaw !== null) {
      item.buyPrice = buyRaw;
    }
    item.qty += qty;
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
    const panel = document.getElementById("restock-panel");
    if (panel) panel.style.display = "none";
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    updateLowStockBadge();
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
          if (fbReady && fbDb && navigator.onLine)
            runNormalSync({
              push: true,
              pull: true,
              reason: "service-worker",
              silent: true,
            })
              .then((result) => {
                if (result.status !== "partial") return;
                _lastSyncError = result.pushError;
                setFbStatus("error");
                console.warn("[SYNC] background sync remains partial:", result.pushError);
                updateSyncDot();
              })
              .catch((error) => {
                _lastSyncError = error.message || "Background sync failed";
                setFbStatus("error");
                console.error("[SYNC] background sync failed:", error);
                updateSyncDot();
              });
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
  if (swRegistration && swRegistration.sync) {
    swRegistration.sync.register("firebase-sync").catch(() => {});
  }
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
    operations: "Operations",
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
    tabs: ["dash", "inventory", "sell", "customers", "operations", "settings"],
  },
  {
    username: "vanice",
    pin: "2345",
    pinHash: "38083c7ee9121e17401883566a148aa5c2e2d55dc53bc4a94a026517dbff3c6b",
    name: "Vanice",
    role: "user",
    roleLabel: "User",
    // User: everything except Settings
    tabs: ["dash", "inventory", "sell", "customers", "operations"],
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
  if (id === "sync-management") return "settings";
  if (id === "sell-form") return "sell";
  if (id === "list" || id === "wishlist" || id === "add" || id === "monitor")
    return "inventory";
  if (id === "day" || id === "finance") return "operations";
  if (id === "history") return "sell";
  return id;
}

function userCanAccessNav(id, user) {
  const key = navAccessKey(id);
  if (key === "sell" && user.tabs.includes("history")) return true;
  return user.tabs.includes(key);
}

function updateMobileMoreMenu(user) {
  const targets = [
    ["customers", "nav-more-customers"],
    ["settings", "nav-more-settings"],
  ];
  let availableTargets = 0;
  targets.forEach(([page, elementId]) => {
    const item = document.getElementById(elementId);
    const allowed = !!user && userCanAccessNav(page, user);
    if (item) item.hidden = !allowed;
    if (allowed) availableTargets += 1;
  });

  const button = document.getElementById("nav-more-button");
  const menu = document.getElementById("nav-more-menu");
  const nav = document.querySelector(".nav");
  if (button) button.hidden = availableTargets === 0;
  if (nav) {
    const primaryCount = user
      ? ["dash", "inventory", "sell", "operations"].filter((page) =>
          userCanAccessNav(page, user),
        ).length
      : 4;
    nav.style.setProperty(
      "--mobile-nav-columns",
      String(Math.max(1, primaryCount + (availableTargets > 0 ? 1 : 0))),
    );
  }
  if (availableTargets === 0 && menu) {
    menu.hidden = true;
    if (button) button.setAttribute("aria-expanded", "false");
  }
}

function resolveLandingPage(user, rawLastPage) {
  if (userCanAccessNav("inventory", user)) {
    _activeInventoryTab = "stock";
    return "inventory";
  }
  let last = rawLastPage || "dash";
  if (last === "day" || last === "finance") {
    _activeOperationsTab = last;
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
    await purgeExpiredRecycledCustomers();
  } catch (error) {
    console.error("[CUST] Startup recycle-bin cleanup failed:", error);
    toast(
      "Could not remove expired recycled customers: " +
        (error.message || "Unknown error"),
      "err",
    );
  }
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
    pill.innerHTML = '<i class="fa-solid fa-user" aria-hidden="true"></i>';
    pill.setAttribute("aria-label", "Open profile menu for " + user.name);
    pill.title = user.name + " profile";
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
    "finance",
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
    if (tab === "finance" || tab === "day") {
      btn.style.display = userCanAccessNav(tab, user) ? "" : "none";
      return;
    }
    btn.style.display = user.tabs.includes(tab) ? "" : "none";
  });

  const headerSettingsButton = document.getElementById("header-settings-btn");
  if (headerSettingsButton)
    headerSettingsButton.style.display = user.tabs.includes("settings")
      ? "inline-flex"
      : "none";
  updateMobileMoreMenu(user);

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
    "finance",
    "day",
    "types",
    "settings",
  ].forEach((tab) => {
    const btn = document.getElementById("tab-" + tab);
    if (btn) btn.style.display = "";
  });
  updateMobileMoreMenu(null);
  // Reset header
  const header = document.querySelector(".header-title");
  if (header) header.textContent = "Mandela General Stores";

  const wrap2 = document.getElementById("user-menu-wrap");
  if (wrap2) wrap2.style.display = "none";
  const pill2 = document.getElementById("user-pill");
  if (pill2) pill2.style.display = "none";
  const headerSettingsButton = document.getElementById("header-settings-btn");
  if (headerSettingsButton) headerSettingsButton.style.display = "none";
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
  initFirebase().catch((syncError) =>
    console.error("[FIRST SYNC] login:", syncError),
  );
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

// ===================================================================
// FINANCE MODULE
// Tracks: investments, expenses, withdrawals, other money flows
// ===================================================================

let _finFilter = "all";

async function deleteFinanceEntry(id) {
  if (!confirm("Delete this transaction? This cannot be undone.")) return;
  const entry = await dbGet("finances", id);
  if (entry) {
    _rememberDeletedFinance(entry);
    await fbDeleteFinanceEntry(entry);
  }
  await dbDelete("finances", id);
  renderFinancePage();
  renderDashboard();
  toast("Transaction deleted", "");
}

function filterFinance(type) {
  _finFilter = type;
  // Only 3 filter buttons: all, investment, expense
  ["all", "investment", "expense"].forEach((t) => {
    const b = document.getElementById("fin-filter-" + t);
    if (b) b.classList.toggle("active", t === type);
  });
  renderFinancePage();
}

function updateFinTypeColor() {
  const sel = document.getElementById("fin-type");
  if (!sel) return;
  const colors = {
    injection: "#dcfce7",
    expense: "#fee2e2",
    withdrawal: "#fef3c7",
  };
  sel.style.background = colors[sel.value] || "";
  const catEl = document.getElementById("fin-category");
  if (catEl) {
    const autoCat = {
      injection: "owner_capital",
      expense: "general",
      withdrawal: "cash_drawer",
    };
    catEl.value = autoCat[sel.value] || "general";
  }
}

// ── Shoe group expand/collapse ────────────────────────────────────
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

async function reconcileFinances() {
  if (
    !confirm(
      "Rebuild finance figures from sales and manual entries?\n\n" +
        "Removes duplicate auto-sale rows and old reconciliation entries.",
    )
  )
    return;
  window._financeCoherenceCleaned = false;
  const sales = await dbAll("sales");
  const saleIds = new Set(sales.map((s) => s.id));
  const finances = await dbAll("finances");
  let removed = 0;
  for (const e of finances) {
    const drop =
      e.type === "reconciliation" ||
      e.type === "revenue" ||
      (e.saleId && !saleIds.has(e.saleId));
    if (!drop) continue;
    if (e.fbId && fbReady && fbDb) {
      try {
        const { doc, deleteDoc } = await waitForFbImports();
        await deleteDoc(fbDoc("finances", e.fbId));
      } catch (_) {
        /* intentionally ignored */
      }
    }
    await dbDelete("finances", e.id);
    removed++;
  }
  await _cleanupFinanceCoherence(true);
  if (fbReady && fbDb) {
    const result = await runNormalSync({
      push: true,
      pull: false,
      reason: "finance-reconciliation",
      silent: true,
    });
    if (result.status === "partial") throw new Error(result.pushError);
  }
  window._finReconcileUnlocked = false;
  _showFinReconcile(false);
  renderFinancePage();
  renderDashboard();
  toast("Finances reconciled - removed " + removed + " duplicate row(s)", "ok");
}
window.reconcileFinances = reconcileFinances;

async function _computeFinanceMovement() {
  await _cleanupFinanceCoherence();
  const finances = await dbAll("finances");
  const sales = await dbAll("sales");
  const cleanFin = finances.filter(
    (e) => e.type !== "reconciliation" && e.type !== "revenue",
  );
  const cashToBusiness = cleanFin
    .filter((e) => e.type === "injection" || e.type === "investment")
    .reduce((s, e) => s + (e.amount || 0), 0);
  const stockAdded = cleanFin
    .filter((e) => e.type === "stock_purchase")
    .reduce((s, e) => s + (e.amount || 0), 0);
  const businessSpend = cleanFin
    .filter((e) => e.type === "expense" || e.type === "other")
    .reduce((s, e) => s + (e.amount || 0), 0);
  const personalWithdraws = cleanFin
    .filter((e) => e.type === "withdrawal")
    .reduce((s, e) => s + (e.amount || 0), 0);
  const salesRevenue = sales.reduce((s, e) => s + (e.revenue || 0), 0);
  const salesProfit = sales.reduce((s, e) => s + (e.profit || 0), 0);
  const salesCostOut = sales.reduce((s, e) => {
    const cost =
      Number.isFinite(e.buyPrice) && e.qty
        ? (e.buyPrice || 0) * (e.qty || 0)
        : (e.revenue || 0) - (e.profit || 0);
    return s + Math.max(0, cost || 0);
  }, 0);
  const businessPool =
    cashToBusiness +
    stockAdded -
    salesCostOut +
    salesProfit -
    businessSpend -
    personalWithdraws;
  return {
    finances: cleanFin,
    sales,
    cashToBusiness,
    stockAdded,
    businessSpend,
    personalWithdraws,
    salesRevenue,
    salesProfit,
    salesCostOut,
    businessPool,
  };
}

function _setFinanceRecordOptions() {
  const sel = document.getElementById("fin-type");
  if (!sel) return;
  const cur = ["injection", "expense", "withdrawal"].includes(sel.value)
    ? sel.value
    : "";
  sel.innerHTML =
    '<option value="">Select...</option>' +
    '<option value="injection">Cash to Business</option>' +
    '<option value="expense">Business Expenses</option>' +
    '<option value="withdrawal">Personal Withdraws</option>';
  sel.value = cur;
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
    if (summary.budget) {
      const metrics = [
        ["Budget", summary.budget.amount],
        ["Planned", summary.planned],
        ["Purchased", summary.purchased],
        ["Remaining", summary.remaining],
      ];
      dash.innerHTML =
        '<span class="dash-budget-name">' +
        escapeHtml(summary.budget.name || "Active budget") +
        "</span>" +
        metrics
          .map(
            ([label, amount]) =>
              '<span class="dash-budget-metric"><span>' +
              label +
              '</span><strong' +
              (label === "Remaining" && summary.remaining < 0
                ? ' class="is-over"'
                : "") +
              ">" +
              fmt(amount) +
              "</strong></span>",
          )
          .join("");
    } else {
      dash.innerHTML =
        '<span class="dash-budget-empty">No active purchase budget</span>';
    }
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

let renderFinancePage;
renderFinancePage = async function () {
  await renderPurchaseBudget();
  const dateEl = document.getElementById("fin-date");
  if (dateEl && !dateEl.value) dateEl.value = todayDateStr();
  _setFinanceRecordOptions();
  const money = await _computeFinanceMovement();
  const setT = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = fmt(v);
  };
  const setLabel = (id, text) => {
    const el = document.getElementById(id);
    const lbl =
      el && el.parentElement
        ? el.parentElement.querySelector(".fin-kpi-lbl")
        : null;
    if (lbl) lbl.textContent = text;
  };
  setLabel("fin-net", "Business Pool");
  setLabel("fin-invested", "Sales Out");
  setLabel("fin-revenue", "Revenue");
  setLabel("fin-profit", "Profit Realized");
  setLabel("fin-expenses", "Business Spend");
  setLabel("fin-withdrawn", "Personal Withdraw");
  setT("fin-net", money.businessPool);
  setT("fin-invested", money.salesCostOut);
  setT("fin-revenue", money.salesRevenue);
  setT("fin-profit", money.salesProfit);
  setT("fin-expenses", money.businessSpend);
  setT("fin-withdrawn", money.personalWithdraws);
  const netEl = document.getElementById("fin-net");
  const netKpi = document.getElementById("fin-net-kpi");
  if (netEl)
    netEl.style.color = money.businessPool >= 0 ? "var(--green)" : "var(--red)";
  if (netKpi)
    netKpi.className = "fin-kpi " + (money.businessPool >= 0 ? "green" : "red");
  const filterInvestment = document.getElementById("fin-filter-investment");
  const filterExpense = document.getElementById("fin-filter-expense");
  if (filterInvestment) filterInvestment.textContent = "Business";
  if (filterExpense) filterExpense.textContent = "Out";

  const saleRows = money.sales.map((s) => ({
    id: "sale_" + s.id,
    type: "sale_out",
    amount: Math.max(0, (s.revenue || 0) - (s.profit || 0)),
    profit: s.profit || 0,
    revenue: s.revenue || 0,
    description:
      "Sale: " + (s.itemName || s.itemCode || "item") + " x " + (s.qty || 1),
    date: s.businessDate || (s.date || "").split("T")[0],
    createdAt: s.date,
    isSaleRow: true,
  }));
  const financeRows = money.finances.filter((e) =>
    ["injection", "stock_purchase", "expense", "withdrawal"].includes(e.type),
  );
  let listEntries = [...financeRows, ...saleRows];
  if (_finFilter === "investment")
    listEntries = listEntries.filter(
      (e) => e.type === "injection" || e.type === "stock_purchase",
    );
  if (_finFilter === "expense")
    listEntries = listEntries.filter(
      (e) =>
        e.type === "expense" ||
        e.type === "withdrawal" ||
        e.type === "sale_out",
    );
  listEntries.sort(
    (a, b) =>
      new Date(b.date || b.createdAt || 0) -
      new Date(a.date || a.createdAt || 0),
  );
  const summaryLine = document.getElementById("fin-summary-line");
  if (summaryLine) {
    summaryLine.textContent =
      "Pool " +
      fmt(money.businessPool) +
      " - Cash in " +
      fmt(money.cashToBusiness) +
      " - Stock added " +
      fmt(money.stockAdded) +
      " - Profit " +
      fmt(money.salesProfit);
  }
  renderFinList(listEntries);
  if (!window._finReconcileUnlocked) _showFinReconcile(false);
};

let renderFinList;
renderFinList = function (entries) {
  const list = document.getElementById("fin-list");
  if (!list) return;
  if (!entries.length) {
    list.innerHTML =
      '<div style="text-align:center;padding:28px 16px;color:var(--muted);font-size:13px;">No transactions yet.</div>';
    return;
  }
  const cfgMap = {
    sale_out: {
      icon: "KES",
      color: "var(--accent2)",
      label: "Sales Out",
      out: true,
    },
    injection: {
      icon: "KES",
      color: "var(--green)",
      label: "Cash to Business",
      out: false,
    },
    stock_purchase: {
      icon: "+",
      color: "#1d4ed8",
      label: "Stock Added",
      out: false,
    },
    expense: {
      icon: "-",
      color: "var(--red)",
      label: "Business Expense",
      out: true,
    },
    withdrawal: {
      icon: "-",
      color: "#d97706",
      label: "Personal Withdraw",
      out: true,
    },
  };
  const groupLabel = (e) =>
    e.type === "sale_out"
      ? "Sales"
      : e.type === "injection" || e.type === "stock_purchase"
        ? "Business In"
        : "Business Out";
  let lastGroup = "";
  const rows = entries.map((e) => {
    const c = cfgMap[e.type] || cfgMap.expense;
    const ds = e.date || (e.createdAt || "").split("T")[0];
    const fd = ds
      ? new Date(ds + "T12:00:00").toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
        })
      : "-";
    const grp = groupLabel(e) + " - " + fd;
    const header =
      grp !== lastGroup
        ? '<div style="background:var(--surface2);padding:7px 12px;font-size:10px;font-weight:900;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;">' +
          grp +
          "</div>"
        : "";
    lastGroup = grp;
    const delBtn =
      !e.isSaleRow && currentUser && currentUser.role === "super"
        ? '<button onclick="deleteFinanceEntry(' +
          e.id +
          ')" style="font-size:10px;color:var(--muted);background:none;border:none;cursor:pointer;padding:2px 4px;flex-shrink:0;">x</button>'
        : "";
    const sub =
      e.type === "sale_out"
        ? "Cost: " + fmt(e.amount || 0) + " - Profit: " + fmt(e.profit || 0)
        : c.label;
    return (
      header +
      '<div style="display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--surface);border-bottom:1px solid var(--border);">' +
      '<span style="font-size:13px;font-weight:900;min-width:24px;text-align:center;color:' +
      c.color +
      ';">' +
      c.icon +
      "</span>" +
      '<div style="flex:1;min-width:0;">' +
      '<div style="font-size:12px;font-weight:800;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
      escapeHtml(e.description || c.label) +
      "</div>" +
      '<div style="font-size:10px;color:var(--muted);margin-top:1px;">' +
      sub +
      "</div>" +
      "</div>" +
      '<div style="font-size:13px;font-weight:900;font-family:var(--mono);color:' +
      c.color +
      ';flex-shrink:0;">' +
      (c.out ? "-" : "+") +
      fmt(e.amount || 0) +
      "</div>" +
      delBtn +
      "</div>"
    );
  });
  list.innerHTML =
    '<div style="border:1.5px solid var(--border);border-radius:var(--r-lg);overflow:hidden;">' +
    rows.join("") +
    "</div>";
};

let saveFinanceEntry;
saveFinanceEntry = async function () {
  const type = document.getElementById("fin-type").value;
  const amount = Input.money("fin-amount");
  const desc = Input.text("fin-desc");
  const date = document.getElementById("fin-date").value || todayDateStr();
  const cat =
    type === "injection"
      ? "owner_capital"
      : type === "withdrawal"
        ? "cash_drawer"
        : "general";
  const validTypes = ["injection", "expense", "withdrawal"];
  if (!type || !validTypes.includes(type))
    return Validate.fail("Select a transaction type", "fin-type");
  if (!Validate.moneyRequired(amount, "fin-amount", "Amount")) return;
  if (!Validate.text(desc, "fin-desc", "Description")) return;
  if (desc.length > 200)
    return Validate.fail(
      "Description too long (max 200 characters)",
      "fin-desc",
    );
  const dateCheck = Validate.financeDate(date, "fin-date");
  if (dateCheck === false) return;
  if (
    dateCheck === "future" &&
    !confirm("Date is in the future - are you sure?")
  )
    return;
  const entry = {
    type,
    amount,
    description: desc,
    category: cat,
    date,
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  entry.id = await dbAdd("finances", entry);
  entry.fbId = "fin_manual_" + Date.now() + "_" + entry.id;
  await dbPut("finances", entry);
  await _queueSync("finances", entry);
  document.getElementById("fin-type").value = "";
  document.getElementById("fin-amount").value = "";
  document.getElementById("fin-desc").value = "";
  document.getElementById("fin-date").value = todayDateStr();
  window._finReconcileUnlocked = true;
  _showFinReconcile(true);
  renderFinancePage();
  renderDashboard();
  scheduleSync();
  toast("Transaction recorded: " + fmt(amount), "ok");
};

function _showFinReconcile(show) {
  const btn = document.getElementById("fin-reconcile-btn");
  const hint = document.getElementById("fin-reconcile-hint");
  if (btn) btn.style.display = show ? "block" : "none";
  if (hint) hint.style.display = show ? "block" : "none";
}
window._showFinReconcile = _showFinReconcile;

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
  const fields = [code, name, type, variant, normalize(item.category)];
  let s = 0;
  if (code === normalizedQuery) s += 120;
  if (name === normalizedQuery) s += 100;
  if (code.startsWith(normalizedQuery)) s += 70;
  if (name.startsWith(normalizedQuery)) s += 60;
  if (code.includes(normalizedQuery)) s += 40;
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
    const isRec = !!item.isRecord;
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
  if (typeof _inventoryPage !== "undefined") _inventoryPage = 1;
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
    if (qtyEl) qtyEl.value = "0";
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
    const local = JSON.parse(
      localStorage.getItem(DAY_RECON_KEY(date)) || "null",
    );
    const dayDate = activeDay?.businessDate || activeDay?.business_date;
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
  renderDayState(); // resets the closing form to 0 as part of showing it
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
  const items = await dbAll("items");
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
  activeDay.closingStockCost = items.reduce(
    (s, i) => s + (i.buyPrice || i.buy || 0) * (i.qty || 0),
    0,
  );
  await dbPut("business_days", activeDay);
  clearDayTabLocks();
  renderDashboard();
  return true;
}

// ── Render locked opening summary ───────────────────────────────
function _renderOpeningSummary(data) {
  const el = document.getElementById("day-opening-summary");
  if (!el || !data || !data.opening) return;
  const o = data.opening;
  const f = (v) => (v ? fmt(v) : "-");
  const t = new Date(data.lockedAt || 0).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  el.innerHTML =
    '<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:8px;">' +
    '<div style="text-align:center;"><div style="font-size:15px;font-weight:900;font-family:var(--mono);">' +
    f(o.cash) +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Cash</div></div>' +
    '<div style="text-align:center;"><div style="font-size:15px;font-weight:900;font-family:var(--mono);">' +
    f(o.till) +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">Till</div></div>' +
    '<div style="text-align:center;"><div style="font-size:15px;font-weight:900;font-family:var(--mono);color:#6366f1;">' +
    f(o.mpesa) +
    '</div><div style="font-size:9px;color:var(--muted);font-weight:700;text-transform:uppercase;margin-top:2px;">M-Pesa</div></div>' +
    "</div>" +
    '<div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid #a8d8b5;padding-top:8px;">' +
    '<span style="font-size:10px;color:var(--muted);">Locked ' +
    t +
    "</span>" +
    '<span style="font-size:13px;font-weight:900;font-family:var(--mono);color:var(--green);">Total: ' +
    fmt(o.total || 0) +
    "</span>" +
    "</div>";
}

// ── Render reconcile insights ────────────────────────────────────
function _renderReconcileInsights(data, today) {
  const el = document.getElementById("day-reconcile-insights");
  if (!el || !data || !data.closing) return;
  const cl = data.closing;
  const sy = data.system;
  const an = data.analysis || {};
  const profitLabel = sy.unknownProfitCount
    ? _unknownSalesLabel(sy.unknownProfitCount)
    : fmt(sy.sysTotalProf);
  const marginLabel = sy.margin == null ? "N/A" : sy.margin.toFixed(1) + "%";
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
  const vi = isOk ? "OK" : an.variance > 0 ? "Up" : "Down";
  const vl = isOk
    ? "Balanced"
    : an.variance > 0
      ? "+" + fmt(an.variance) + " surplus"
      : fmt(absV) + " short";
  // ── Insights ──────────────────────────────────────────
  const ins = [];
  // Show the working behind the verdict, not just the conclusion - one line per calculation.
  ins.push({
    i: "",
    c: "rc-info",
    t:
      "Should have: Opening " +
      fmt(an.opTotal) +
      " + Sales " +
      fmt(sy.sysTotalRev) +
      " = <b>" +
      fmt(an.correctDay) +
      "</b><br>" +
      "Actually have: Injected " +
      fmt(cl.injected) +
      " + Cash " +
      fmt(cl.cash) +
      " + Till " +
      fmt(cl.till) +
      " + M-Pesa " +
      fmt(cl.mpesa) +
      " + Expenses " +
      fmt(cl.expenses) +
      " + Withdrawn " +
      fmt(cl.withdrawn) +
      " = <b>" +
      fmt(an.actualDay) +
      "</b><br>" +
      "Variance: " +
      fmt(an.actualDay) +
      " − " +
      fmt(an.correctDay) +
      " = <b>" +
      (an.variance >= 0 ? "+" : "") +
      fmt(an.variance) +
      "</b>",
  });
  if (isOk) {
    ins.push({
      i: "",
      c: "rc-ok",
      t: "Perfect - every shilling accounted for!",
    });
  } else if (an.variance > 0) {
    ins.push({
      i: "",
      c: "rc-warn",
      t:
        "Surplus of " +
        fmt(an.variance) +
        ". More cash than expected. Check for unrecorded injection, or a deposit not captured.",
    });
  } else {
    ins.push({
      i: "",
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
      i: "",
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
      i: "",
      c: "rc-warn",
      t: "Low margin: " + sy.margin.toFixed(1) + "%. Review prices or costs.",
    });
  else if (sy.margin != null && sy.margin >= 30 && sy.sysTotalRev > 0)
    ins.push({
      i: "",
      c: "rc-ok",
      t: "Great margin: " + sy.margin.toFixed(1) + "%!",
    });
  if (an.netMove < 0)
    ins.push({
      i: "",
      c: "rc-bad",
      t:
        "Net movement is negative (" +
        fmt(an.netMove) +
        "). Business paid out more than it earned today.",
    });
  if (sy.salesCount === 0)
    ins.push({ i: "", c: "rc-warn", t: "No sales recorded today." });

  el.innerHTML =
    // ── Sales summary ──────────────────────────────────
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
    '<span style="color:var(--green);">Net Movement</span>' +
    '<span style="font-family:var(--mono);color:' +
    (an.netMove >= 0 ? "var(--green)" : "var(--red)") +
    ';">' +
    (an.netMove >= 0 ? "+" : "") +
    fmt(an.netMove) +
    "</span>" +
    "</div>" +
    "</div>" +
    // ── The two money totals ────────────────────────────
    '<div class="day-section-label">Day Money Check</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px;">' +
    '<div style="background:var(--surface2);border:1.5px solid var(--border);border-radius:var(--r-lg);padding:12px 14px;">' +
    '<div style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">Should Have</div>' +
    '<div style="font-size:10px;color:var(--muted);line-height:2;margin-bottom:8px;">' +
    "Opening: <b>" +
    fmt(an.opTotal) +
    "</b><br>+ Sales: <b>" +
    fmt(sy.sysTotalRev) +
    "</b>" +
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
    (cl.injected > 0 ? "Injected: <b>" + fmt(cl.injected) + "</b><br>" : "") +
    "Cash: <b>" +
    fmt(cl.cash) +
    "</b><br>Till: <b>" +
    fmt(cl.till) +
    "</b><br>M-Pesa: <b>" +
    fmt(cl.mpesa) +
    "</b>" +
    (cl.expenses > 0 ? "<br>Expenses: <b>" + fmt(cl.expenses) + "</b>" : "") +
    (cl.withdrawn > 0
      ? "<br>Withdrawn: <b>" + fmt(cl.withdrawn) + "</b>"
      : "") +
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
    '<div style="display:flex;justify-content:space-between;align-items:center;padding:12px 14px;background:' +
    (isOk ? "var(--green-light)" : isWn ? "#fef3c7" : "var(--red-light)") +
    ";border:1.5px solid " +
    (isOk ? "#a8d8b5" : isWn ? "#f5d9a0" : "#fca5a5") +
    ';border-radius:var(--r-lg);margin-bottom:8px;">' +
    '<span style="font-size:13px;font-weight:800;color:' +
    vc +
    ';">Variance</span>' +
    '<span style="font-size:20px;font-weight:900;font-family:var(--mono);color:' +
    vc +
    ';">' +
    vi +
    " " +
    vl +
    "</span>" +
    "</div>" +
    // ── Insights ─────────────────────────────────────────
    '<div class="day-section-label">Insights</div>' +
    ins
      .map(
        (i) =>
          '<div class="' +
          i.c +
          '" style="display:flex;align-items:flex-start;gap:10px;padding:9px 12px;border-radius:var(--r);margin-bottom:5px;font-size:12px;font-weight:600;line-height:1.4;"><span style="font-size:16px;flex-shrink:0;">' +
          i.i +
          "</span><span>" +
          i.t +
          "</span></div>",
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
  [
    "cl-injected",
    "cl-cash",
    "cl-till",
    "cl-mpesa",
    "cl-expenses",
    "cl-withdrawn",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "0";
  });
}

function _clearOpeningInputsOnly() {
  ["op-cash", "op-till", "op-mpesa"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "0";
  });
}

function _moveSalesDetailsAfterOpening() {
  const sales = document.getElementById("day-sales-details");
  const openingLocked = document.getElementById("day-opening-locked");
  const openingForm = document.getElementById("day-step-opening-form");
  if (!sales) return;
  if (openingLocked && openingLocked.style.display !== "none")
    openingLocked.insertAdjacentElement("afterend", sales);
  else if (openingForm && openingForm.style.display !== "none")
    openingForm.insertAdjacentElement("afterend", sales);
}

let renderDayState;
renderDayState = function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  const titleEl = document.getElementById("day-banner-title");
  const subEl = document.getElementById("day-banner-sub");
  const iconEl = document.getElementById("day-banner-icon");
  if (titleEl) titleEl.textContent = fmtFullDate(today);
  if (subEl) subEl.textContent = today;
  if (iconEl) iconEl.textContent = "";

  const data = _getDayRecon(today);
  const isOpen = activeDay && activeDay.status === "OPEN";
  const step = data ? data.step : isOpen ? "opening_form" : "open";

  const salesDetails = document.getElementById("day-sales-details");
  if (salesDetails)
    salesDetails.style.display = step === "reconciled" ? "none" : "grid";

  ["open", "opening-form", "close-btn", "closing-form", "reconciled"].forEach(
    (s) => {
      const el = document.getElementById("day-step-" + s);
      if (el) el.style.display = "none";
    },
  );
  const openLocked = document.getElementById("day-opening-locked");
  if (openLocked) openLocked.style.display = "none";

  if (step === "reconciled") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    const el = document.getElementById("day-step-reconciled");
    if (el) el.style.display = "";
    _renderReconcileInsights(data, today);
  } else if (step === "closing_form") {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    const el = document.getElementById("day-step-closing-form");
    if (el) el.style.display = "";
    _clearClosingInputsOnly(); // always 0 on every render of this form - no stale values ever
  } else if (step === "opening_locked" || (data && data.opening)) {
    if (openLocked) openLocked.style.display = "";
    _renderOpeningSummary(data);
    const el = document.getElementById("day-step-close-btn");
    if (el) el.style.display = "";
  } else if (step === "opening_form" || isOpen) {
    const el = document.getElementById("day-step-opening-form");
    if (el) el.style.display = "";
    _clearOpeningInputsOnly(); // always 0 on every render of this form - no stale values ever
  } else {
    const el = document.getElementById("day-step-open");
    if (el) el.style.display = "";
  }
  _moveSalesDetailsAfterOpening();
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
  const cashRaw = Input.money("op-cash");
  const tillRaw = Input.money("op-till");
  const mpesaRaw = Input.money("op-mpesa");
  if (!Validate.dayOpening(cashRaw, tillRaw, mpesaRaw)) return;
  const [cash, till, mpesa] = Input.moneyZero(cashRaw, tillRaw, mpesaRaw);
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  _saveDayRecon(today, {
    step: "opening_locked",
    date: today,
    lockedAt: new Date().toISOString(),
    opening: { cash, till, mpesa, total: cash + till + mpesa },
  });
  toast("Opening balances saved", "ok");
  renderDayState();
};
window.lockOpeningBalances = lockOpeningBalances;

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

  const injectedRaw = Input.money("cl-injected");
  const cashRaw = Input.money("cl-cash");
  const tillRaw = Input.money("cl-till");
  const mpesaRaw = Input.money("cl-mpesa");
  const expensesRaw = Input.money("cl-expenses");
  const withdrawnRaw = Input.money("cl-withdrawn");

  if (!Validate.dayClosingPhysical(cashRaw, tillRaw, mpesaRaw)) return;
  if (!Validate.moneyOptional(injectedRaw, "cl-injected", "Cash to business"))
    return;
  if (!Validate.moneyOptional(expensesRaw, "cl-expenses", "Expenses")) return;
  if (!Validate.moneyOptional(withdrawnRaw, "cl-withdrawn", "Withdrawn"))
    return;

  const [injected, cash, till, mpesa, expenses, withdrawn] = Input.moneyZero(
    injectedRaw,
    cashRaw,
    tillRaw,
    mpesaRaw,
    expensesRaw,
    withdrawnRaw,
  );

  let useInjected = injected;
  let useExpenses = expenses;
  let useWithdrawn = withdrawn;

  const finTotals = await _financeTotalsForDay(today);
  const mismatchLines = _warnFinanceClosingMismatch(finTotals, {
    injected,
    expenses,
    withdrawn,
  });
  if (mismatchLines.length) {
    const useFin = confirm(
      "Closing figures differ from Finance tab records:\n\n" +
        mismatchLines.join("\n") +
        "\n\nUse Finance tab totals instead?",
    );
    if (useFin) {
      useInjected = finTotals.injection || 0;
      useExpenses = finTotals.expense || 0;
      useWithdrawn = finTotals.withdrawal || 0;
      const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = String(v || 0);
      };
      setVal("cl-injected", useInjected);
      setVal("cl-expenses", useExpenses);
      setVal("cl-withdrawn", useWithdrawn);
    } else if (!confirm("Continue with the figures you entered?")) return;
  }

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

  // Expected total = Opening + Revenue only. Reconciliation checks the
  // day's TOTAL money, not per-pocket - cash/till/mpesa balances shift
  // around between each other during the day (e.g. topping up M-Pesa
  // float from cash), so a per-pocket "expected vs physical" check would
  // flag normal transfers as if they were discrepancies.
  const opTotal =
    (data.opening.cash || 0) +
    (data.opening.till || 0) +
    (data.opening.mpesa || 0);
  const correctDay = opTotal + sysTotalRev;
  // Actual/"Day Money" = Injected + Cash + Till + M-Pesa + Expenses + Withdrawn.
  const actualDay =
    useInjected + cash + till + mpesa + useExpenses + useWithdrawn;
  const variance = actualDay - correctDay;
  const netMove = sysTotalRev + useInjected - useExpenses - useWithdrawn;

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
      injected: useInjected,
      cash,
      till,
      mpesa,
      expenses: useExpenses,
      withdrawn: useWithdrawn,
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
    analysis: { opTotal, correctDay, actualDay, variance, netMove },
  });

  if (!(await _doCloseDay(today))) return;
  await _cleanupFinanceCoherence(true);
  scheduleSync();
  toast("Day closed and reconciled", "ok");
  renderDayState();
  renderDaySessionsList();
  renderFinancePage();
};
window.reconcileDay = reconcileDay;

let dayStartOver;
dayStartOver = async function () {
  const today = activeDay
    ? activeDay.businessDate || activeDay.business_date
    : todayDateStr();
  if (
    !confirm(
      "Clear today's closing records only?\n\nOpening balances will be kept.",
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
  const fins = await dbAll("finances");
  for (const e of fins) {
    if (e.type === "reconciliation" && (e.date || "").slice(0, 10) === today)
      await dbDelete("finances", e.id);
  }
  if (activeDay) {
    activeDay.status = "OPEN";
    activeDay.closed_at = null;
    await dbPut("business_days", activeDay);
    clearDayTabLocks();
  }
  toast("Closing cleared - redo end-of-day", "");
  renderDayState(); // resets the closing form to 0 as part of showing it
  renderFinancePage();
};
window.dayStartOver = dayStartOver;

// Midnight auto-close removed - day status is for Operations reporting only.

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
function scheduleSync(delay = 1200) {
  if (!_firstSyncCompleted && getFirebaseEnv() !== "development") return;
  if (!navigator.onLine || !fbReady || !fbDb) return;
  clearTimeout(_autoSyncTimer);
  _autoSyncTimer = setTimeout(async () => {
    try {
      const result = await runNormalSync({
        push: true,
        pull: false,
        reason: "local-change",
        silent: true,
      });
      if (result.status === "partial")
        console.warn("[SYNC] scheduled upload remains partial:", result.pushError);
    } catch (e) {
      console.warn("[SYNC] scheduled drain failed:", e.message);
    } finally {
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
window.filterFinance = filterFinance;
window.cloneProductionDataToStaging = cloneProductionDataToStaging;
window.deployStagingDataToProduction = deployStagingDataToProduction;
window.startFirstSync = startFirstSync;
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
window.saveFinanceEntry = saveFinanceEntry;
window.saveFirebaseConfig = saveFirebaseConfig;
window.saveItem = saveItem;
window.saveWishlistItem = saveWishlistItem;
window.showPage = showPage;
window.showInventoryTab = showInventoryTab;
window.showStockControlTab = showStockControlTab;
window.showOperationsTab = showOperationsTab;
window.showUserProfile = showUserProfile;
window.openMoreNavPage = openMoreNavPage;
window.toggleMoreNavMenu = toggleMoreNavMenu;
window.toggleNotifPanel = toggleNotifPanel;
window.toggleRestock = toggleRestock;
window.toggleUserMenu = toggleUserMenu;
window.triggerAddPhotoUpload = triggerAddPhotoUpload;
window.triggerInstall = triggerInstall;
window.triggerSheetPhotoUpload = triggerSheetPhotoUpload;
window.updateFinTypeColor = updateFinTypeColor;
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
  if (isShoe && _addFormIsRecord && !UI.el("edit-id")?.value) {
    setItemMode(false);
  }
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
  const signature = min + "-" + max;
  const container = document.getElementById("shoe-size-picker-buttons");
  const rangeLabel = document.getElementById("shoe-size-picker-range");
  if (!container) return;
  if (rangeLabel) rangeLabel.textContent = min + "–" + max;
  const isAddForm =
    _isFootwearAddFormActive() &&
    !document.getElementById("page-add")?.classList.contains("restock-mode");
  if (isAddForm && wrap.dataset.generatedRange !== signature) {
    wrap.hidden = true;
    container.replaceChildren();
    container.hidden = true;
    const card = document.getElementById("shoe-size-picker-card");
    if (card) card.classList.remove("shoe-size-picker-active");
    return;
  }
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
  const card = document.getElementById("shoe-size-picker-card");
  if (card)
    card.classList.toggle("shoe-size-picker-active", _shoeState.sizes.size > 0);
}

function setShoeMode(mode) {
  _shoeState.perSizeMode = mode === "persize";

  // Update tab buttons
  document
    .getElementById("mode-tab-shared")
    .classList.toggle("active", !_shoeState.perSizeMode);
  document
    .getElementById("mode-tab-persize")
    .classList.toggle("active", _shoeState.perSizeMode);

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
  const existing = all.find(
    (s) => s.itemCode === record.itemCode && s.size === record.size,
  );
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
  const picker = document.getElementById("shoe-size-picker");
  if (
    _isFootwearAddFormActive() &&
    !document.getElementById("page-add")?.classList.contains("restock-mode")
  ) {
    const { min, max } = getShoeSizeRange();
    if (picker?.dataset.generatedRange !== min + "-" + max) {
      toast("Generate the shoe size range before saving", "err");
      return false;
    }
  }
  if (_shoeState.sizes.size === 0) {
    toast("Warning: Select at least one size", "err");
    return false;
  }
  const { min, max } = getShoeSizeRange();
  const invalidSize = _shoeState.sortedSizes.find(
    (size) => size < min || size > max,
  );
  if (invalidSize != null) {
    toast("Size " + invalidSize + " is outside the generated range", "err");
    return false;
  }

  let sharedQty = 0,
    sharedBuy = 0,
    sharedSell = 0;
  if (!_shoeState.perSizeMode) {
    sharedQty = parseInt(UI.el("shoe-shared-qty")?.value || "0") || 0;
    sharedBuy = parseFloat(UI.el("shoe-shared-buy")?.value || "0") || 0;
    sharedSell = parseFloat(UI.el("shoe-shared-sell")?.value || "0") || 0;
    if (sharedQty < 0) {
      toast("Warning: Quantity cannot be negative", "err");
      return false;
    }
    if (sharedBuy < 0) {
      toast("Warning: Buy price cannot be negative", "err");
      return false;
    }
    if (sharedSell < 0) {
      toast("Warning: Sell price cannot be negative", "err");
      return false;
    }
    if (sharedBuy > 0 && sharedSell > 0 && sharedSell < sharedBuy) {
      toast("Warning: Sell price cannot be less than buy price", "err");
      return false;
    }
  }

  const sorted = _shoeState.sortedSizes;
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
      dedupKey,
      sizeSet: sorted.map(String).join(","),
      buyPrice: _shoeState.perSizeMode ? 0 : sharedBuy,
      sellPrice: _shoeState.perSizeMode ? 0 : sharedSell,
      profit: _shoeState.perSizeMode ? 0 : sharedSell - sharedBuy,
      qty: 0,
      createdAt: new Date().toISOString(),
    });
    product = await dbGet("items", pid);
  } else {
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
  const perSizeErrors = [];
  for (const size of sorted) {
    let qty, buy, sell;
    if (_shoeState.perSizeMode) {
      qty = parseInt(UI.el("shr-qty-" + size)?.value || "0") || 0;
      buy = parseFloat(UI.el("shr-buy-" + size)?.value || "0") || 0;
      sell = parseFloat(UI.el("shr-sell-" + size)?.value || "0") || 0;
      if (qty < 0) {
        perSizeErrors.push("Size " + size + ": quantity cannot be negative");
        continue;
      }
      if (buy < 0) {
        perSizeErrors.push("Size " + size + ": buy price cannot be negative");
        continue;
      }
      if (sell < 0) {
        perSizeErrors.push("Size " + size + ": sell price cannot be negative");
        continue;
      }
      if (buy > 0 && sell > 0 && sell < buy) {
        perSizeErrors.push(
          "Size " + size + ": sell price cannot be less than buy price",
        );
        continue;
      }
    } else {
      qty = sharedQty;
      buy = sharedBuy;
      sell = sharedSell;
    }

    await upsertShoeSize(
      {
        itemCode: baseCode,
        itemId: product.id,
        size,
        qty,
        buyPrice: buy,
        sellPrice: sell,
        profit: sell - buy,
        codeSize: baseCode + "_" + size,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { addQty: true },
    );
    saved++;
    stockCost += qty * buy;
    stockQty += qty;
  }

  if (perSizeErrors.length)
    toast("Warning: Skipped: " + perSizeErrors.join(" - "), "err");
  if (saved === 0) {
    toast("Warning: No sizes saved - check quantity and price values", "err");
    return false;
  }

  const allSz = await getShoeSizes(baseCode);
  product.qty = allSz.reduce((t, s) => t + s.qty, 0);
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
  const sizeRec = sizes.find((s) => s.size === size);
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  closeShoeSizeActions();
  closeSheet();
  showPage("add");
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
      stock: sizeRec.qty || 0,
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
  const sizeRec = sizes.find((s) => s.size === size);
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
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
    UI.el("cancel-edit-btn").style.display = "block";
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
  const defaults = SHOE_SIZE_RANGE_DEFAULTS;
  try {
    const saved = localStorage.getItem(KEY_SHOE_GROUPS);
    if (!saved) return defaults;
    const parsed = JSON.parse(saved);
    let range;
    if (
      parsed?.version === 3 &&
      Number.isInteger(parsed.min) &&
      Number.isInteger(parsed.max)
    ) {
      range = { min: parsed.min, max: parsed.max };
    } else {
      const groupValues =
        parsed?.groups && typeof parsed.groups === "object"
          ? Object.values(parsed.groups)
          : parsed && typeof parsed === "object"
            ? Object.values(parsed)
            : [];
      const validRanges = groupValues
        .map((group) => ({
          min: Number(group?.min),
          max: Number(group?.max),
        }))
        .filter(
          ({ min, max }) =>
            Number.isInteger(min) &&
            Number.isInteger(max) &&
            min >= 1 &&
            max <= 60 &&
            min <= max,
        );
      if (validRanges.length) {
        range = {
          min: Math.min(...validRanges.map((group) => group.min)),
          max: Math.max(...validRanges.map((group) => group.max)),
        };
      }
    }
    return range && range.min >= 1 && range.max <= 60 && range.min <= range.max
      ? range
      : defaults;
  } catch (e) {
    console.warn(
      "[getShoeSizeRange] Invalid saved shoe range; using defaults",
      e,
    );
    return defaults;
  }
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
        '" min="0" inputmode="numeric" placeholder="Qty">' +
        '<input type="number" class="shoe-cell" id="shr-buy-' +
        s +
        '" min="0" inputmode="decimal" placeholder="BP">' +
        '<input type="number" class="shoe-cell" id="shr-sell-' +
        s +
        '" min="0" inputmode="decimal" placeholder="SP">' +
        "</div>",
    )
    .join("");
  updateShoeCollectiveSummary();
}
function renderShoeSummary() {
  const el = UI.el("shoe-selected-summary");
  if (!el) return;
  const sorted = _shoeState.sortedSizes;
  if (!sorted.length) {
    el.innerHTML = '<span class="shoe-selected-chips-empty">-</span>';
  } else {
    el.innerHTML = sorted
      .map((s) => {
        return '<span class="shoe-selected-chip">' + s + "</span>";
      })
      .join("");
  }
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
// CUSTOMERS MODULE  — credit tracking, balances, transaction history
// ===================================================================

let _currentCustomerId = null;

// ── Generate next customer ID: C-0001, C-0002, … ──────────────────
async function _nextCustomerId() {
  const all = await dbAll("customers");
  if (!all.length) return "C-0001";
  const nums = all.map((c) => {
    const m = (c.customerId || "").match(/^C-(\d+)$/);
    return m ? parseInt(m[1], 10) : 0;
  });
  const next = Math.max(...nums) + 1;
  return "C-" + String(next).padStart(4, "0");
}

// ── Add Customer sheet ─────────────────────────────────────────────
async function openAddCustomerSheet() {
  const overlay = document.getElementById("add-customer-sheet");
  if (!overlay) return;
  const n = document.getElementById("cust-form-name");
  const p = document.getElementById("cust-form-phone");
  if (n) n.value = "";
  if (p) p.value = "";
  overlay.classList.add("open");
  setTimeout(() => {
    if (n) n.focus();
  }, 120);
}
window.openAddCustomerSheet = openAddCustomerSheet;

function closeAddCustomerSheet() {
  const sheet = document.getElementById("add-customer-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeAddCustomerSheet = closeAddCustomerSheet;

let _custSaving = false; // prevent double-save on all customer forms

function _custUpdateHeaderBal(bal) {
  const el = document.getElementById("cust-detail-bal");
  const lbl = document.getElementById("cust-detail-bal-lbl");
  if (!el) return;
  if (bal > 0) {
    el.textContent = _fmtNum(bal);
    el.style.color = "#ff6b6b";
    if (lbl) {
      lbl.textContent = "Owes you";
      lbl.style.color = "rgba(255,255,255,.7)";
    }
  } else if (bal < 0) {
    el.textContent = _fmtNum(Math.abs(bal));
    el.style.color = "#6bffb8";
    if (lbl) {
      lbl.textContent = "You owe them";
      lbl.style.color = "rgba(255,255,255,.7)";
    }
  } else {
    el.textContent = "Clear";
    el.style.color = "rgba(255,255,255,.8)";
    if (lbl) {
      lbl.textContent = "No balance";
      lbl.style.color = "rgba(255,255,255,.5)";
    }
  }
}

function onCustItemTypeChange() {
  const type = document.getElementById("cust-item-type")?.value || "item";
  const title = document.querySelector("#cust-item-sheet .sheet-title");
  if (title)
    title.textContent = type === "return" ? "Record Return" : "Add Item";
}
window.onCustItemTypeChange = onCustItemTypeChange;

async function saveNewCustomer() {
  if (_custSaving) return;
  const name = (document.getElementById("cust-form-name")?.value || "").trim();
  const phone = (
    document.getElementById("cust-form-phone")?.value || ""
  ).trim();
  if (!name) {
    toast("Customer name is required", "err");
    return;
  }

  _custSaving = true;
  try {
    const customerId = await _nextCustomerId();
    const now = new Date().toISOString();
    const customer = {
      customerId,
      name,
      phone,
      balance: 0,
      totalTaken: 0,
      totalPaid: 0,
      lastDate: "",
      createdAt: now,
      updatedAt: now,
      fbId: "",
    };
    const id = await dbAdd("customers", customer);
    customer.id = id;
    fbSyncCustomer(customer);
    closeAddCustomerSheet();
    await renderCustomerList("");
    toast("✓ Customer added", "ok");
  } catch (e) {
    toast("Failed to save customer", "err");
    console.error("[CUST]", e);
  } finally {
    _custSaving = false;
  }
}
window.saveNewCustomer = saveNewCustomer;

// ── Customer List ──────────────────────────────────────────────────
const CUSTOMER_RECYCLE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
let _customerRecycleCleanupPromise = null;
let _customerListRenderId = 0;

function customerRecycleExpiry(customer) {
  const deletedAt = Date.parse(customer.deletedAt || customer.updatedAt || "");
  return Number.isFinite(deletedAt)
    ? deletedAt + CUSTOMER_RECYCLE_RETENTION_MS
    : null;
}

async function permanentlyDeleteRecycledCustomer(customer) {
  if (!customer || !customer.isDeleted)
    throw new Error(
      "Only customers in the recycle bin can be permanently deleted",
    );

  const transactions = (await dbAll("customer_txns")).filter(
    (txn) => txn.customerId === customer.customerId,
  );
  for (const txn of transactions) {
    if (!txn.fbId && txn.id != null) {
      const ts = (txn.createdAt || new Date().toISOString())
        .replace(/[^0-9]/g, "")
        .slice(0, 14);
      txn.fbId = "ctxn_" + (txn.customerId || "x") + "_" + ts + "_" + txn.id;
      await dbPut("customer_txns", txn);
    }
    await cascadeDeleteRecord("customer_txns", txn.id, txn);
  }
  await cascadeDeleteRecord("customers", customer.id, customer);
}

async function purgeExpiredRecycledCustomers() {
  if (_customerRecycleCleanupPromise) return _customerRecycleCleanupPromise;
  _customerRecycleCleanupPromise = (async () => {
    const now = Date.now();
    const deleted = (await dbAll("customers")).filter(
      (customer) => customer.isDeleted,
    );
    let purged = 0;
    for (const customer of deleted) {
      const expiresAt = customerRecycleExpiry(customer);
      if (expiresAt == null || expiresAt > now) continue;
      await permanentlyDeleteRecycledCustomer(customer);
      purged++;
    }
    if (purged) {
      console.info(
        "[CUST] Permanently deleted " +
          purged +
          " customer(s) after 30-day recycle-bin retention",
      );
    }
    return purged;
  })();
  try {
    return await _customerRecycleCleanupPromise;
  } finally {
    _customerRecycleCleanupPromise = null;
  }
}

async function renderCustomerList(query) {
  const container = document.getElementById("customer-list");
  if (!container) return;
  const renderId = ++_customerListRenderId;
  try {
    await purgeExpiredRecycledCustomers();
  } catch (error) {
    console.error(
      "[CUST] Could not purge expired recycle-bin customers:",
      error,
    );
    toast(
      "Could not remove expired recycled customers: " +
        (error.message || "Unknown error"),
      "err",
    );
  }
  const allForBin = await dbAll("customers");
  if (renderId !== _customerListRenderId) return;
  let customers = allForBin.filter((c) => !c.isDeleted);
  const q = (query || "").trim().toLowerCase();
  if (q) {
    customers = customers.filter(
      (c) =>
        (c.name || "").toLowerCase().includes(q) ||
        (c.phone || "").toLowerCase().includes(q),
    );
  }
  // Sort by balance descending (highest debtors first), then name
  customers.sort((a, b) => {
    const bd = (b.balance || 0) - (a.balance || 0);
    if (bd !== 0) return bd;
    return (a.name || "").localeCompare(b.name || "");
  });

  let customerListHtml;
  if (!customers.length) {
    customerListHtml = `<div class="empty-state" style="padding:40px 20px;text-align:center;color:var(--muted);">
      <i class="fa-solid fa-users" style="font-size:32px;margin-bottom:10px;display:block;opacity:.3;"></i>
      <div>${q ? "No customers match your search." : "No customers yet. Tap <strong>+ Add Customer</strong> to get started."}</div>
    </div>`;
  } else {
    customerListHtml = customers
      .map((c) => {
        const initials = (c.name || "?")
          .split(" ")
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase();
        const bal = c.balance || 0;
        const balNum = fmt(Math.abs(bal));
        const balColor =
          bal > 0 ? "#dc2626" : bal < 0 ? "#16a34a" : "var(--muted)";
        const balLabel = bal > 0 ? "Owes" : bal < 0 ? "Credit" : "Clear";
        const balVal = bal !== 0 ? balNum : "";
        const avatarBg =
          bal > 0 ? "#dc2626" : bal < 0 ? "#16a34a" : "var(--accent)";
        const lastTxt = c.lastDate ? c.lastDate : "";
        return `<div class="cust-card" onclick="openCustomerDetail('${escapeHtml(c.customerId)}')">
      <div class="cust-avatar" style="background:${avatarBg};">${escapeHtml(initials)}</div>
      <div class="cust-info">
        <div class="cust-name">${escapeHtml(c.name || "")}</div>
        <div class="cust-meta">${escapeHtml(c.phone || "No phone")}${lastTxt ? " · " + lastTxt : ""}</div>
      </div>
      <div class="cust-balance-col">
        ${bal !== 0 ? `<div class="cust-balance-val" style="color:${balColor};">${balVal}</div>` : ""}
        <div class="cust-balance-lbl" style="color:${balColor};font-weight:${bal !== 0 ? "800" : "600"};">${balLabel}</div>
      </div>
      <i class="fa-solid fa-chevron-right" style="color:var(--muted);font-size:10px;margin-left:2px;flex-shrink:0;"></i>
    </div>`;
      })
      .join("");
  }

  // ── Recycle bin section (collapsed by default) ──────────────────
  const deleted = allForBin.filter((c) => c.isDeleted);
  let recycleBinHtml = "";
  if (deleted.length && !q) {
    const binCards = deleted
      .map((c) => {
        const initials = (c.name || "?")
          .split(" ")
          .map((w) => w[0])
          .join("")
          .slice(0, 2)
          .toUpperCase();
        const expiresAt = customerRecycleExpiry(c);
        const daysRemaining =
          expiresAt == null
            ? null
            : Math.max(0, Math.ceil((expiresAt - Date.now()) / 86400000));
        const retentionLabel =
          daysRemaining == null
            ? "Expiry date unavailable"
            : daysRemaining === 0
              ? "Expires today"
              : daysRemaining +
                " day" +
                (daysRemaining === 1 ? "" : "s") +
                " left";
        const expiryDate =
          expiresAt == null
            ? ""
            : " · expires " +
              new Date(expiresAt).toLocaleDateString(undefined, {
                day: "numeric",
                month: "short",
                year: "numeric",
              });
        return `<div class="cust-card" style="opacity:.75;cursor:default;">
        <div class="cust-avatar" style="background:var(--muted);font-size:13px;">${escapeHtml(initials)}</div>
        <div class="cust-info">
          <div class="cust-name">${escapeHtml(c.name || "")}</div>
          <div class="cust-meta">${escapeHtml(c.phone || "No phone")} · ${escapeHtml(retentionLabel + expiryDate)}</div>
        </div>
        <button type="button" class="cust-recycle-action restore" onclick="restoreCustomer('${escapeHtml(c.customerId)}')">Restore</button>
        <button type="button" class="cust-recycle-action delete" onclick="permanentlyDeleteCustomer('${escapeHtml(c.customerId)}')">Delete now</button>
      </div>`;
      })
      .join("");
    recycleBinHtml = `
      <div style="border-top:2px solid var(--border);margin-top:8px;">
        <div onclick="toggleCustRecycleBin()"
             style="display:flex;align-items:center;gap:8px;padding:10px 14px;cursor:pointer;background:var(--bg2);">
          <i class="fa-solid fa-trash" style="font-size:12px;color:var(--muted);"></i>
          <span style="font-size:12px;font-weight:700;color:var(--muted);flex:1;">Recycle Bin (${deleted.length})</span>
          <span id="cust-recycle-chev" style="color:var(--muted);font-size:11px;">▶</span>
        </div>
        <div id="cust-recycle-body" style="display:none;">${binCards}</div>
      </div>`;
  }
  if (renderId === _customerListRenderId) {
    container.innerHTML = customerListHtml + recycleBinHtml;
  }
}
window.renderCustomerList = renderCustomerList;

async function restoreCustomer(customerId) {
  const all = await dbAll("customers");
  const c = all.find((x) => x.customerId === customerId);
  if (!c) return;
  c.isDeleted = false;
  delete c.deletedAt;
  c.updatedAt = new Date().toISOString();
  await dbPut("customers", c);
  fbSyncCustomer(c);
  await renderCustomerList("");
  toast("Customer restored", "ok");
}
window.restoreCustomer = restoreCustomer;

async function permanentlyDeleteCustomer(customerId) {
  const customer = (await dbAll("customers")).find(
    (entry) => entry.customerId === customerId && entry.isDeleted,
  );
  if (!customer) {
    toast("Customer is no longer in the recycle bin", "err");
    return;
  }
  if (
    !confirm(
      'Permanently delete "' +
        (customer.name || "this customer") +
        '" and their transaction history now? This cannot be undone.',
    )
  )
    return;
  try {
    await permanentlyDeleteRecycledCustomer(customer);
    await renderCustomerList("");
    toast("Customer and transaction history permanently deleted", "ok");
  } catch (error) {
    console.error("[CUST] Permanent customer deletion failed:", error);
    toast(
      "Could not permanently delete customer: " +
        (error.message || "Unknown error"),
      "err",
    );
  }
}
window.permanentlyDeleteCustomer = permanentlyDeleteCustomer;

// Show/hide recycle bin section
function toggleCustRecycleBin() {
  const body = document.getElementById("cust-recycle-body");
  const chev = document.getElementById("cust-recycle-chev");
  if (!body) return;
  const open = body.style.display !== "none";
  body.style.display = open ? "none" : "block";
  if (chev) chev.textContent = open ? "▶" : "▼";
}
window.toggleCustRecycleBin = toggleCustRecycleBin;

function onCustomerSearch(val) {
  const btn = document.getElementById("cust-search-clear");
  if (btn) btn.style.display = val ? "flex" : "none";
  renderCustomerList(val);
}
window.onCustomerSearch = onCustomerSearch;

// ── Customer Detail (full page, not popup) ────────────────────────
async function openCustomerDetail(customerId) {
  _currentCustomerId = customerId;
  const customer = (await dbAll("customers")).find(
    (c) => c.customerId === customerId,
  );
  if (!customer) {
    toast("Customer not found", "err");
    return;
  }

  const nameEl = document.getElementById("cust-detail-name");
  const idEl = document.getElementById("cust-detail-id");
  if (nameEl) nameEl.textContent = customer.name || "";
  if (idEl) idEl.textContent = customer.phone || customer.customerId;
  _custUpdateHeaderBal(customer.balance || 0);

  // Navigate to the detail page (full screen, no popup)
  _origShowPage("customer-detail");
  showCustomerTab("ledger");
}
window.openCustomerDetail = openCustomerDetail;

function closeCustomerDetail() {
  _currentCustomerId = null;
  _origShowPage("customers"); // go back to customer list
}
window.closeCustomerDetail = closeCustomerDetail;

// ── Delete customer (soft delete → recycle bin) ────────────────────
async function deleteCustomer() {
  if (!_currentCustomerId) return;
  const all = await dbAll("customers");
  const customer = all.find((c) => c.customerId === _currentCustomerId);
  if (!customer) return;
  if (
    !confirm(
      'Move "' +
        (customer.name || "this customer") +
        '" to recycle bin?\n\nThe customer and transaction history will be kept for 30 days. You can restore the customer or delete it permanently sooner.',
    )
  )
    return;

  customer.isDeleted = true;
  customer.deletedAt = new Date().toISOString();
  customer.updatedAt = new Date().toISOString();
  await dbPut("customers", customer);
  fbSyncCustomer(customer);
  toast("Moved to recycle bin", "");
  closeCustomerDetail();
}
window.deleteCustomer = deleteCustomer;

function showCustomerTab(tab) {
  // Update tab button states
  document.querySelectorAll(".cust-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });
  // Show/hide tab panes
  document.querySelectorAll(".cust-tab-pane").forEach((pane) => {
    pane.style.display = pane.dataset.tab === tab ? "block" : "none";
  });

  // All views now combined in the ledger — just refresh it
  if (!_currentCustomerId) return;
  _renderCustomerLedger(_currentCustomerId);
}
window.showCustomerTab = showCustomerTab;

// ── Summary tab: 4 stat cards ──────────────────────────────────────
async function _renderCustomerOverview(customer) {
  const el = document.getElementById("cust-tab-overview");
  if (!el) return;
  const txns = (await dbAll("customer_txns")).filter(
    (t) => t.customerId === customer.customerId,
  );
  const taken = txns
    .filter((t) => t.type === "item")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const returns = txns
    .filter((t) => t.type === "return")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const paid = txns
    .filter((t) => t.type === "payment")
    .reduce((s, t) => s + (t.amount || 0), 0);
  const bal = taken - returns - paid;
  const balColor = bal > 0 ? "#dc2626" : "#16a34a";

  el.innerHTML = `<div style="padding:12px;">
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;">
      <div style="padding:12px;border-radius:var(--r);background:var(--surface);border:1px solid var(--border);">
        <div style="font-size:9px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:4px;">Total Taken (Dr)</div>
        <div style="font-size:17px;font-weight:900;font-family:var(--mono);color:#dc2626;">Ksh ${fmt(taken)}</div>
      </div>
      <div style="padding:12px;border-radius:var(--r);background:var(--surface);border:1px solid var(--border);">
        <div style="font-size:9px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:4px;">Returns (Cr)</div>
        <div style="font-size:17px;font-weight:900;font-family:var(--mono);color:#f97316;">Ksh ${fmt(returns)}</div>
      </div>
      <div style="padding:12px;border-radius:var(--r);background:var(--surface);border:1px solid var(--border);">
        <div style="font-size:9px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:4px;">Payments (Cr)</div>
        <div style="font-size:17px;font-weight:900;font-family:var(--mono);color:#16a34a;">Ksh ${fmt(paid)}</div>
      </div>
      <div style="padding:12px;border-radius:var(--r);background:${bal > 0 ? "rgba(220,38,38,.06)" : "rgba(22,163,74,.06)"};border:1.5px solid ${balColor};">
        <div style="font-size:9px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:4px;">Balance Owed</div>
        <div style="font-size:17px;font-weight:900;font-family:var(--mono);color:${balColor};">${bal > 0 ? "Ksh " + fmt(bal) : bal < 0 ? "Credit " + fmt(Math.abs(bal)) : "Clear"}</div>
      </div>
    </div>
    ${customer.phone ? `<div style="font-size:12px;color:var(--muted);"><i class="fa-solid fa-phone" style="margin-right:4px;"></i>${escapeHtml(customer.phone)}</div>` : ""}
    <div style="font-size:11px;color:var(--muted);margin-top:6px;">${fmtN(txns.length)} transaction${txns.length !== 1 ? "s" : ""} · Last: ${customer.lastDate || "none"}</div>
  </div>`;
}

// ── Ledger: summary cards on top + balance-sheet table ─────────────
async function _renderCustomerLedger(customerId) {
  const el = document.getElementById("cust-tab-ledger");
  if (!el) return;
  const allCust = await dbAll("customers");
  const customer = allCust.find((c) => c.customerId === customerId);
  const txns = (await dbAll("customer_txns")).filter(
    (t) => t.customerId === customerId,
  );
  // Sort oldest first (running balance flows forward in time)
  txns.sort(
    (a, b) =>
      (a.date || "").localeCompare(b.date || "") ||
      (a.createdAt || "").localeCompare(b.createdAt || ""),
  );

  // ── Summary cards ──────────────────────────────────────────────
  const taken = txns
    .filter((t) => t.type === "item")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const returns = txns
    .filter((t) => t.type === "return")
    .reduce((s, t) => s + (t.totalValue || 0), 0);
  const paid = txns
    .filter((t) => t.type === "payment")
    .reduce((s, t) => s + (t.amount || 0), 0);
  const bal = taken - returns - paid;
  const balColor = bal > 0 ? "#dc2626" : "#16a34a";

  const balLabel = bal > 0 ? "Owes You" : bal < 0 ? "You Owe" : "Clear";
  const summaryHtml = `<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:1px;background:var(--border);border-bottom:2px solid var(--border);">
    <div style="background:var(--surface);padding:9px 7px;text-align:center;">
      <div style="font-size:8px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:3px;">Taken</div>
      <div style="font-size:13px;font-weight:900;font-family:var(--mono);color:#dc2626;">${_fmtNum(taken)}</div>
    </div>
    <div style="background:var(--surface);padding:9px 7px;text-align:center;">
      <div style="font-size:8px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:3px;">Returns</div>
      <div style="font-size:13px;font-weight:900;font-family:var(--mono);color:#f97316;">${_fmtNum(returns)}</div>
    </div>
    <div style="background:var(--surface);padding:9px 7px;text-align:center;">
      <div style="font-size:8px;color:var(--muted);text-transform:uppercase;font-weight:700;margin-bottom:3px;">Paid</div>
      <div style="font-size:13px;font-weight:900;font-family:var(--mono);color:#16a34a;">${_fmtNum(paid)}</div>
    </div>
    <div style="background:${bal > 0 ? "rgba(220,38,38,.08)" : bal < 0 ? "rgba(22,163,74,.08)" : "var(--surface)"};padding:9px 7px;text-align:center;">
      <div style="font-size:8px;color:${balColor};text-transform:uppercase;font-weight:800;margin-bottom:3px;">${balLabel}</div>
      <div style="font-size:13px;font-weight:900;font-family:var(--mono);color:${balColor};">${bal !== 0 ? _fmtNum(Math.abs(bal)) : "—"}</div>
    </div>
  </div>`;

  if (!txns.length) {
    el.innerHTML =
      summaryHtml +
      '<div style="padding:24px;text-align:center;color:var(--muted);font-size:13px;">No transactions yet.</div>';
    return;
  }

  let runningBal = 0;
  const rows = txns
    .map((t) => {
      const isDebit = t.type === "item"; // increases balance
      const isCredit = t.type !== "item"; // payment or return
      const debit = isDebit
        ? t.totalValue || (t.qty || 1) * (t.unitPrice || 0)
        : 0;
      const credit = isCredit
        ? t.type === "payment"
          ? t.amount || 0
          : t.totalValue || (t.qty || 1) * (t.unitPrice || 0)
        : 0;
      runningBal += debit - credit;
      const balColor = runningBal > 0 ? "#dc2626" : "#16a34a";
      const typeLabel =
        t.type === "item"
          ? t.itemName || "Item"
          : t.type === "return"
            ? "Return: " + (t.itemName || "")
            : "Payment" + (t.paymentMethod ? " · " + t.paymentMethod : "");
      // Compact: merge description + date, debit/credit in one Amount column with sign
      const qty = t.qty || 1;
      const price = t.unitPrice || 0;
      const detail =
        t.type !== "payment" && qty > 0 && price > 0
          ? ` ×${qty} @ ${_fmtNum(price)}`
          : "";
      const amtVal =
        debit > 0 ? _fmtNum(debit) : credit > 0 ? _fmtNum(credit) : "";
      const amtColor = debit > 0 ? "#dc2626" : "#16a34a";
      const amtSign = debit > 0 ? "+" : "−";
      const actions = t.id
        ? `
      <div style="display:flex;gap:2px;">
        <button onclick="openEditCustTxn(${t.id})" title="Edit" class="cust-row-btn">
          <i class="fa-solid fa-pen"></i>
        </button>
        <button onclick="deleteCustTxn(${t.id})" title="Delete" class="cust-row-btn cust-row-del">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>`
        : "";
      return `<tr class="cust-ledger-row">
      <td class="cust-ledger-date">${t.date || ""}</td>
      <td class="cust-ledger-desc">
        ${escapeHtml(typeLabel)}${escapeHtml(detail)}
        ${t.note ? '<div class="cust-txn-note">' + escapeHtml(t.note) + "</div>" : ""}
      </td>
      <td class="cust-ledger-num" style="color:${amtColor};white-space:nowrap;">${amtSign}${amtVal}</td>
      <td class="cust-ledger-num" style="color:${balColor};font-weight:900;white-space:nowrap;">${_fmtNum(Math.abs(runningBal))}${runningBal < 0 ? " Cr" : ""}</td>
      <td style="padding:2px;vertical-align:middle;width:52px;">${actions}</td>
    </tr>`;
    })
    .join("");

  const finalBal = runningBal;
  const finalColor = finalBal > 0 ? "#dc2626" : "#16a34a";
  el.innerHTML =
    summaryHtml +
    `<table class="cust-ledger-table cust-ledger-lined" style="table-layout:fixed;width:100%;">
      <colgroup>
        <col style="width:74px;">
        <col style="width:auto;">
        <col style="width:72px;">
        <col style="width:72px;">
        <col style="width:52px;">
      </colgroup>
      <thead><tr>
        <th>Date</th>
        <th>Description</th>
        <th class="cust-ledger-num">Amount</th>
        <th class="cust-ledger-num">Balance</th>
        <th></th>
      </tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr style="border-top:2px solid var(--border);">
        <td colspan="3" style="padding:8px 6px;font-size:10px;font-weight:800;text-transform:uppercase;color:var(--muted);">Balance c/f</td>
        <td class="cust-ledger-num" style="font-weight:900;color:${finalColor};font-size:12px;">${finalBal > 0 ? _fmtNum(finalBal) + " Dr" : finalBal < 0 ? _fmtNum(Math.abs(finalBal)) + " Cr" : "Nil"}</td>
        <td></td>
      </tr></tfoot>
    </table>`;
}

// _renderCustomerHistory replaced by _renderCustomerLedger above

// ── Add Item to Customer ───────────────────────────────────────────
async function openCustItemSheet() {
  ["cust-item-name", "cust-item-price", "cust-item-note"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const qty = document.getElementById("cust-item-qty");
  if (qty) qty.value = "1";
  const date = document.getElementById("cust-item-date");
  if (date) date.value = todayDateStr();
  const type = document.getElementById("cust-item-type");
  if (type) type.value = "item";
  onCustItemTypeChange();
  const overlay = document.getElementById("cust-item-sheet");
  if (overlay) overlay.classList.add("open");
  setTimeout(() => {
    const n = document.getElementById("cust-item-name");
    if (n) n.focus();
  }, 120);
}
window.openCustItemSheet = openCustItemSheet;

function closeCustItemSheet() {
  const sheet = document.getElementById("cust-item-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeCustItemSheet = closeCustItemSheet;

async function saveCustItem() {
  if (!_currentCustomerId) return;
  const g = (id) => document.getElementById(id);
  const type = g("cust-item-type")?.value || "item"; // 'item' or 'return'
  const itemName = (g("cust-item-name")?.value || "").trim();
  const qty = parseFloat(g("cust-item-qty")?.value) || 0;
  const unitPrice = parseFloat(g("cust-item-price")?.value) || 0;
  const note = (g("cust-item-note")?.value || "").trim();
  const date = g("cust-item-date")?.value || todayDateStr();

  if (!itemName) {
    toast("Description is required", "err");
    return;
  }
  if (qty <= 0) {
    toast("Quantity must be greater than 0", "err");
    return;
  }
  if (unitPrice <= 0) {
    toast("Price must be greater than 0", "err");
    return;
  }

  const totalValue = qty * unitPrice;
  const now = new Date().toISOString();
  const customer = (await dbAll("customers")).find(
    (c) => c.customerId === _currentCustomerId,
  );
  if (!customer) {
    toast("Customer not found", "err");
    return;
  }
  const txn = {
    customerId: _currentCustomerId,
    customerName: customer.name || "",
    type, // 'item' = debit, 'return' = credit
    itemName,
    qty,
    unitPrice,
    totalValue,
    amount: type === "return" ? -totalValue : totalValue,
    paymentMethod: "",
    note,
    date,
    createdAt: now,
    fbId: "",
  };
  if (_custSaving) return;
  _custSaving = true;
  try {
    const txnId = await dbAdd("customer_txns", txn);
    txn.id = txnId;
    await _recalcBalance(_currentCustomerId);
    fbSyncCustTxn(txn);
    closeCustItemSheet();
    // Update header balance
    const updated = (await dbAll("customers")).find(
      (c) => c.customerId === _currentCustomerId,
    );
    if (updated) _custUpdateHeaderBal(updated.balance || 0);
    showCustomerTab("ledger");
    toast(type === "return" ? "✓ Return recorded" : "✓ Item saved", "ok");
  } catch (e) {
    toast("Failed to save", "err");
    console.error("[CUST]", e);
  } finally {
    _custSaving = false;
  }
}
window.saveCustItem = saveCustItem;

// ── Record Payment ─────────────────────────────────────────────────
async function openCustPaymentSheet() {
  const a = document.getElementById("cust-pay-amount");
  if (a) a.value = "";
  const m = document.getElementById("cust-pay-method");
  if (m) m.value = "Cash";
  const n = document.getElementById("cust-pay-note");
  if (n) n.value = "";
  const d = document.getElementById("cust-pay-date");
  if (d) d.value = todayDateStr();
  const overlay = document.getElementById("cust-payment-sheet");
  if (overlay) overlay.classList.add("open");
  setTimeout(() => {
    if (a) a.focus();
  }, 120);
}
window.openCustPaymentSheet = openCustPaymentSheet;

function closeCustPaymentSheet() {
  const sheet = document.getElementById("cust-payment-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeCustPaymentSheet = closeCustPaymentSheet;

async function saveCustPayment() {
  if (!_currentCustomerId) return;
  const g = (id) => document.getElementById(id);
  const amount = parseFloat(g("cust-pay-amount")?.value) || 0;
  const paymentMethod = (g("cust-pay-method")?.value || "Cash").trim();
  const note = (g("cust-pay-note")?.value || "").trim();
  const date = g("cust-pay-date")?.value || todayDateStr();

  if (amount <= 0) {
    toast("Amount must be greater than 0", "err");
    return;
  }

  const now = new Date().toISOString();
  const customer = (await dbAll("customers")).find(
    (c) => c.customerId === _currentCustomerId,
  );
  if (!customer) {
    toast("Customer not found", "err");
    return;
  }
  const txn = {
    customerId: _currentCustomerId,
    customerName: customer.name || "",
    type: "payment",
    itemName: "",
    variant: "",
    size: "",
    qty: 0,
    unitPrice: 0,
    totalValue: 0,
    amount,
    paymentMethod,
    note,
    date,
    createdAt: now,
    fbId: "",
  };
  if (_custSaving) return;
  _custSaving = true;
  try {
    const txnId = await dbAdd("customer_txns", txn);
    txn.id = txnId;
    await _recalcBalance(_currentCustomerId);
    fbSyncCustTxn(txn);
    closeCustPaymentSheet();
    const updated = (await dbAll("customers")).find(
      (c) => c.customerId === _currentCustomerId,
    );
    if (updated) _custUpdateHeaderBal(updated.balance || 0);
    showCustomerTab("ledger");
    toast("✓ Payment recorded", "ok");
  } catch (e) {
    toast("Failed to save payment", "err");
    console.error("[CUST]", e);
  } finally {
    _custSaving = false;
  }
}
window.saveCustPayment = saveCustPayment;

// ── Balance recalculation ──────────────────────────────────────────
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

// ── Delete a transaction ───────────────────────────────────────────
// ── Edit transaction ───────────────────────────────────────────────
async function openEditCustTxn(txnId) {
  const txn = (await dbAll("customer_txns")).find((t) => t.id === txnId);
  if (!txn) {
    toast("Transaction not found", "err");
    return;
  }
  const g = (id) => document.getElementById(id);
  if (g("edit-cust-txn-id")) g("edit-cust-txn-id").value = txnId;
  if (g("edit-cust-txn-date"))
    g("edit-cust-txn-date").value = txn.date || todayDateStr();
  if (g("edit-cust-txn-desc"))
    g("edit-cust-txn-desc").value = txn.itemName || "";
  if (g("edit-cust-txn-qty")) g("edit-cust-txn-qty").value = txn.qty || 1;
  if (g("edit-cust-txn-price"))
    g("edit-cust-txn-price").value =
      txn.type === "payment" ? txn.amount || 0 : txn.unitPrice || 0;
  if (g("edit-cust-txn-note")) g("edit-cust-txn-note").value = txn.note || "";
  // Show qty/price row only for item/return types
  const isPayment = txn.type === "payment";
  const qtyRow = g("edit-cust-qty-row");
  if (qtyRow) qtyRow.style.display = isPayment ? "none" : "grid";
  const priceLabel = g("edit-cust-price-lbl");
  if (priceLabel) priceLabel.textContent = isPayment ? "Amount" : "Unit Price";
  const overlay = g("edit-cust-txn-sheet");
  if (overlay) overlay.classList.add("open");
}
window.openEditCustTxn = openEditCustTxn;

function closeEditCustTxn() {
  const o = document.getElementById("edit-cust-txn-sheet");
  if (o) o.classList.remove("open");
}
window.closeEditCustTxn = closeEditCustTxn;

async function saveEditCustTxn() {
  const g = (id) => document.getElementById(id);
  const txnId = parseInt(g("edit-cust-txn-id")?.value) || 0;
  if (!txnId) return;
  const txn = (await dbAll("customer_txns")).find((t) => t.id === txnId);
  if (!txn) {
    toast("Transaction not found", "err");
    return;
  }

  const date = g("edit-cust-txn-date")?.value || todayDateStr();
  const desc = (g("edit-cust-txn-desc")?.value || "").trim();
  const price = parseFloat(g("edit-cust-txn-price")?.value) || 0;
  const qty = parseFloat(g("edit-cust-txn-qty")?.value) || 1;
  const note = (g("edit-cust-txn-note")?.value || "").trim();

  if (txn.type === "payment") {
    if (price <= 0) {
      toast("Amount must be > 0", "err");
      return;
    }
    txn.amount = price;
  } else {
    if (!desc) {
      toast("Description required", "err");
      return;
    }
    if (price <= 0) {
      toast("Price must be > 0", "err");
      return;
    }
    txn.itemName = desc;
    txn.qty = qty;
    txn.unitPrice = price;
    txn.totalValue = qty * price;
    txn.amount = txn.totalValue;
  }
  txn.date = date;
  txn.note = note;
  txn.updatedAt = new Date().toISOString();

  await dbPut("customer_txns", txn);
  await _recalcBalance(txn.customerId);
  fbSyncCustTxn(txn);
  const upd = (await dbAll("customers")).find(
    (c) => c.customerId === txn.customerId,
  );
  if (upd) _custUpdateHeaderBal(upd.balance || 0);
  closeEditCustTxn();
  showCustomerTab("ledger");
  toast("✓ Updated", "ok");
}
window.saveEditCustTxn = saveEditCustTxn;

async function deleteCustTxn(txnId) {
  if (!confirm("Delete this record? The balance will be recalculated.")) return;
  const txns = await dbAll("customer_txns");
  const txn = txns.find((t) => t.id === txnId);
  if (!txn) return;
  await fbDeleteCustTxn(txn);
  await dbDelete("customer_txns", txnId);
  await _recalcBalance(txn.customerId);
  const upd = (await dbAll("customers")).find(
    (c) => c.customerId === txn.customerId,
  );
  if (upd) _custUpdateHeaderBal(upd.balance || 0);
  showCustomerTab("ledger");
  // Refresh header balance
  const all = await dbAll("customers");
  const cust = all.find((c) => c.customerId === txn.customerId);
  if (cust) {
    const balEl = document.getElementById("cust-detail-bal");
    if (balEl) {
      const bal = cust.balance || 0;
      balEl.textContent =
        bal > 0
          ? `Ksh ${fmt(bal)} owed`
          : bal < 0
            ? `Ksh ${fmt(Math.abs(bal))} credit`
            : "Balance clear";
      // color handled by _custUpdateHeaderBal
    }
  }
  toast("Record deleted", "");
}
window.deleteCustTxn = deleteCustTxn;
