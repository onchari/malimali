// ===================================================================
// DATABASE SCHEMA  v17 -  Mandela General Stores
// ===================================================================
const APP_VERSION = "1.3";
const DEV_SEED_DATA_VERSION = "1.1";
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
const DB_VER = 19;

const KEY_SESSION = "mg_session";
const KEY_LAST_PAGE = "mg_last_page";
const KEY_LAST_VIEW = "mg_last_view";
const KEY_FIREBASE_ENV = "mg_firebase_env";
const KEY_INSTALLED_PLUGINS = "mgs_installed_plugins_v1";
const KEY_SYNC_LAST_SUCCESS = "mgs_sync_last_success_at_v1";
const KEY_SHOE_GROUPS = "mgs_shoe_groups";
const KEY_DELETED_FIN = "mgs_deleted_finances";
const KEY_DELETED_SALE = "mgs_deleted_sales";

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
        sale.fbId = sale.fbId || stableSaleFbId(sale);
        if (!syncable) saleStore.put(sale);

        const saleRef = `sale:${sale.fbId}`;
        const moveId = _saleStockMoveId("sale", sale.fbId);
        const move = {
          id: moveId,
          itemId: String(item.id),
          sizeId: hasShoeSize ? String(shoeSize.id) : null,
          saleFbId: sale.fbId,
          delta: Number(delta),
          reason: "sale",
          refId: saleRef,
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





function persistSaleEditAtomically({
  item = null,
  shoeSize = null,
  sale,
  delta,
  actor,
  monitorRows = [],
  businessDay = null,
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
      const editEventId = _syncUuid();
      const movementRef = `sale:${sale.fbId}:edit:${editEventId}`;
      const moveId = hasLedger
        ? _saleStockMoveId("sale_edit", sale.fbId, editEventId)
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
      const movementRef = `sale:${sale.fbId}`;
      const moveId = hasLedger
        ? _saleStockMoveId("void", sale.fbId)
        : null;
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

























window.ensureSyncMetaClientId = ensureSyncMetaClientId;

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




























/** True when a category row (or its ancestors) is footwear / size-grid mode. */


/** Keep cascade wrap in sync so footwear mode survives rerenders. */


/** Footwear UI on Add: committed leaf OR any category picked in the cascade path (e.g. parent Footwear). */


/** Keep footwear quantity and pricing visible whenever footwear is active. */


/** Render the fixed footwear size list. */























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

async function _businessLedgerTotalsForDay(today) {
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
      sumType("injection") +
      sumLedgerEffect(["injection", "investment"], "cash"),
    expense:
      sumType("expense") + sumLedgerEffect(["expense", "wages"], "expenses"),
    withdrawal:
      sumType("withdrawal") +
      sumLedgerEffect(["withdrawal"], "ownerEquity", -1),
  };
}

function businessLedgerCashMovementsForDay(entries, today) {
  const day = (today || "").slice(0, 10);
  const countedAccounts = new Set(["cash", "mpesa", "till"]);
  return entries
    .filter((entry) => {
      if ((entry.date || "").slice(0, 10) !== day) return false;
      if (entry.ledgerType === "opening_balance") return false;
      if (entry.ledgerType === "account_transfer") {
        const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
        const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
        return countedAccounts.has(fromAccount) || countedAccounts.has(toAccount);
      }
      return countedAccounts.has(entry.account) && Number(entry.cashEffect || 0) !== 0;
    })
    .map((entry) => {
      const isTransfer = entry.ledgerType === "account_transfer";
      if (isTransfer) {
        const amount = Number(entry.amount) || 0;
        const fromAccount = normalizeBusinessLedgerAccount(
          entry.fromAccount,
        );
        const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
        const movement =
          (countedAccounts.has(toAccount) ? amount : 0) -
          (countedAccounts.has(fromAccount) ? amount : 0);
        return { entry, movement, amount };
      }
      const movement = Number(entry.cashEffect || 0);
      return { entry, movement, amount: Math.abs(movement) };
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
const currency = "KES";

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


// ===== PAGES =====
let _operationsMounted = false;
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







function mountOperationsPage() {
  if (_operationsMounted) return;
  const financesSlot = document.getElementById("ops-finances-slot");
  const dayPage = document.getElementById("page-day");
  const ledgerPage = document.getElementById("page-business-ledger");
  if (!financesSlot || !dayPage || !ledgerPage) return;

  dayPage.classList.remove("active");
  ledgerPage.classList.remove("active");
  dayPage.classList.add("op-module");
  ledgerPage.classList.add("op-module");
  financesSlot.appendChild(ledgerPage);
  financesSlot.appendChild(dayPage);
  const ledgerEntryPanel = document.getElementById("ledger-entry-panel");
  const cashFlowFormSlot = document.getElementById("day-cash-flow-form-slot");
  if (ledgerEntryPanel && cashFlowFormSlot)
    cashFlowFormSlot.appendChild(ledgerEntryPanel);
  _operationsMounted = true;
}

function showOperationsTab() {
  mountOperationsPage();
  updateDayLiveStats();
  renderDaySessionsList();
  renderDayState();
  renderBusinessLedger();
  saveLastView();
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
showPage = function (id) {
  if (typeof window.persistSalesCartDraft === "function")
    window.persistSalesCartDraft();
  if (currentUser && !userCanAccessNav(id, currentUser)) {
    toast("Access denied", "err");
    return;
  }
  if (currentUser) localStorage.setItem(KEY_LAST_PAGE, navAccessKey(id));
  clearDayTabLocks();
  _origShowPage(id);
};


// ===== TYPES =====




















/** Committed category from cascade (hidden field or completed path). */

























const _RESTOCK_PRICING_TITLE =
  '<span class="add-step-badge">3</span> Stock &amp; pricing';
const _RESTOCK_QTY_TITLE = "Add to stock";





















// Single "Add category" form covers both cases: no parent selected in the
// cascade -> top-level category; parent selected -> sub-category under it
// (replaces the old separate addType()/addSubCategory() + their two forms).

// ===== PROFIT PREVIEW =====








function _closeImagePickerSheet() {
  const el = document.getElementById("image-picker-sheet");
  if (el) el.remove();
}

let _clipboardPastePending = null;
let _wishlistScreenshotWatchOn = false;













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



// ===== ADD FORM PHOTO =====
let _addFormPhotoData = null;



// ===== WISHLIST PHOTO =====
let _wishFormPhotoData = null;

/** e.g. "YS5981-1 36-42.jpg" to { shoeCode: "YS5981-1", itemName: "YS5981-1 36-42" } */




















let _currentWishDetailId = null;
let _editingWishlistId = null;
let _activeWishlistView = "saved";
let _activeWishlistSavedList = "";
let _wishlistAddToSavedListId = "";
let _selectedSavedWishlistListId = "";
const KEY_WISHLIST_SAVED_LISTS = "mgs_wishlist_saved_lists";
const _selectedWishlistIds = new Set();
















































































let _selectedPurchaseBudgetId = "";
let _purchaseProcessing = null;



















/** Parse "... 36-42" from wish name to size numbers for grid. */
































// ===== SAVE ITEM =====








// Code autocomplete helpers
let _codeDropdownActive = false;
let _editOriginItemId = null;
let _editingItemId = null; // tracks current edit ID reliably (backup to hidden input)
let _lastAddFormType = ""; // last f-type value - avoid wiping shoe sizes on tab switch
let _addFormWasFootwear = false;
let _preloadShoeCode = "";
let _selectedShoeSize = null;
let _selectedShoeSizes = new Set();
let _bulkShoeRestock = null;







// ── Restock an existing footwear collection - only missing/out-of-stock
// sizes are selectable. Sizes already carrying stock (qty > 0) are locked.


// Entry point: "Restock" button on a footwear collection's stock-list header.


















// ===== RENDER LIST =====












































// Open a dedicated size detail sheet from the stock list


// ===== DETAIL SHEET =====



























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
        "Available funds",
        "Cash + Till + M-Pesa · not profit",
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
]);
const DEFAULT_INSTALLED_PLUGIN_IDS = Object.freeze(["sync-ui"]);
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
        "Sync_UI_plugin/src/sync-plugin.js",
        location.href,
      );
      const { MaliMaliSyncPlugin } = await import(moduleUrl.href);
      const pluginOptions = {
        title: "Sync & Connection",
        deviceName: navigator.userAgentData?.platform || navigator.platform,
        iconPath: new URL(
          "Sync_UI_plugin/assets/icons/",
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

function _formatSyncHistoryAge(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function _formatSyncHistoryType(log) {
  const labels = {
    incremental_pull: "Incremental download",
    full_pull: "Full download",
    realtime: "Realtime update",
    upload: "Queued upload",
    background_upload: "Background upload",
  };
  if (labels[log.syncType]) return labels[log.syncType];
  return log.direction === "pull"
    ? "Incremental download"
    : log.direction === "push"
      ? "Queued upload"
      : "Unknown";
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
    const needsAttention = ["partial", "blocked", "failed", "interrupted"]
      .reduce((count, status) => count + (statusCounts[status] || 0), 0);
    const recordsProcessed = logs.reduce(
      (count, log) => count + (Number(log.recordsProcessed) || 0),
      0,
    );
    const metrics = [
      ["Attempts", logs.length, "recent on this device"],
      ["Successful", statusCounts.passed || 0, "completed syncs"],
      ["Needs attention", needsAttention, "issues to review"],
      ["Records processed", recordsProcessed, "across these attempts"],
    ];
    summary.replaceChildren();
    for (const [label, value, note] of metrics) {
      const card = document.createElement("div");
      card.className = "sync-history-stat";
      if (label === "Needs attention") card.dataset.tone = "attention";

      const title = document.createElement("span");
      title.className = "sync-history-stat-label";
      title.textContent = label;
      const count = document.createElement("strong");
      count.className = "sync-history-stat-value";
      count.textContent = fmtN(value);
      const detail = document.createElement("small");
      detail.className = "sync-history-stat-note";
      detail.textContent = note;
      card.append(title, count, detail);
      summary.appendChild(card);
    }

    if (!logs.length) {
      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 7;
      cell.className = "sync-history-empty";
      cell.textContent = "Sync attempts will appear here after your first sync.";
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    for (const log of logs) {
      const row = document.createElement("tr");
      const addCell = (value, className = "", label = "") => {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        if (label) cell.dataset.label = label;
        cell.textContent = value;
        row.appendChild(cell);
        return cell;
      };

      const timeCell = addCell("", "sync-history-time", "Time");
      for (const entryData of [
        {
          label: "Started",
          value: log.startedAt
            ? _formatSyncHistoryTime(log.startedAt)
            : "Not recorded",
          dateTime: log.startedAt,
        },
        {
          label: "Finished",
          value: log.finishedAt
            ? _formatSyncHistoryTime(log.finishedAt)
            : log.status === "in_progress"
              ? "In progress"
              : "Not recorded",
          dateTime: log.finishedAt,
        },
        {
          label: "Duration",
          value: _formatSyncHistoryDuration(log),
        },
        {
          label: "How long ago",
          value: _formatSyncHistoryAge(log.finishedAt || log.startedAt),
        },
      ]) {
        const entry = document.createElement("div");
        entry.className = "sync-history-time-entry";
        const caption = document.createElement("span");
        caption.className = "sync-history-time-label";
        caption.textContent = entryData.label;
        const value = document.createElement(
          entryData.dateTime ? "time" : "span",
        );
        value.className = "sync-history-time-value";
        value.textContent = entryData.value;
        if (entryData.dateTime) {
          const parsed = new Date(entryData.dateTime);
          if (Number.isFinite(parsed.getTime()))
            value.dateTime = parsed.toISOString();
        }
        entry.append(caption, value);
        timeCell.appendChild(entry);
      }

      const deviceCell = addCell("", "sync-history-device", "Device");
      const deviceName = document.createElement("strong");
      deviceName.textContent = log.deviceName || "This device";
      const deviceId = document.createElement("small");
      deviceId.textContent = log.deviceId || "Device ID unavailable";
      deviceCell.append(deviceName, deviceId);

      const activityCell = addCell("", "sync-history-activity", "Activity");
      const direction = document.createElement("span");
      direction.className = "sync-history-direction";
      direction.dataset.direction = log.direction || "unknown";
      direction.textContent =
        log.direction === "pull"
          ? "Download"
          : log.direction === "push"
            ? "Upload"
            : log.direction || "Unknown";
      const syncType = document.createElement("small");
      syncType.textContent = _formatSyncHistoryType(log);
      activityCell.append(direction, syncType);

      const synced = Object.entries(log.collectionCounts || {})
        .filter(([, count]) => Number(count) > 0)
        .map(([collection, count]) => `${collection} (${count})`)
        .join(", ");
      addCell(
        synced ||
          (log.collections && log.collections.length
            ? log.collections.join(", ")
            : "No records changed"),
        "sync-history-changed",
        "Data changed",
      );
      const recordCell = addCell("", "sync-history-records", "Records");
      const recordCount = document.createElement("strong");
      recordCount.textContent =
        log.direction === "pull"
          ? `${Number(log.recordsProcessed) || 0} applied`
          : `${Number(log.recordsProcessed) || 0} uploaded`;
      const recordDetail = document.createElement("small");
      recordDetail.textContent =
        log.direction === "pull"
          ? `${Number(log.recordsTotal) || 0} read`
          : `${Number(log.recordsTotal) || 0} queued`;
      recordCell.append(recordCount, recordDetail);
      if (log.recordsFailed) {
        const failed = document.createElement("small");
        failed.className = "sync-history-records-failed";
        failed.textContent = `${log.recordsFailed} failed`;
        recordCell.appendChild(failed);
      }

      let status = log.status || "unknown";
      const age = Date.now() - Date.parse(log.startedAt);
      if (
        status === "in_progress" &&
        Number.isFinite(age) &&
        age > 15 * 60 * 1000
      )
        status = "interrupted";
      const statusCell = addCell("", "sync-history-result", "Result");
      const badge = document.createElement("span");
      badge.className = "sync-history-status";
      badge.dataset.status = status;
      badge.textContent = status.replace(/[_-]+/g, " ");
      const expandable =
        ["partial", "failed", "blocked", "interrupted"].includes(status) ||
        Boolean(log.error) ||
        Number(log.recordsFailed) > 0;
      if (expandable) {
        const details = document.createElement("details");
        details.className = "sync-history-failure";
        const toggle = document.createElement("summary");
        toggle.append(badge);
        const action = document.createElement("span");
        action.className = "sync-history-failure-action";
        action.textContent = "Details";
        toggle.appendChild(action);
        details.appendChild(toggle);

        const content = document.createElement("div");
        content.className = "sync-history-failure-content";
        if (log.error) {
          const error = document.createElement("p");
          error.className = "sync-history-failure-message";
          error.textContent = log.error;
          content.appendChild(error);
        }
        if (Number(log.recordsFailed) > 0) {
          const count = document.createElement("p");
          count.className = "sync-history-failure-count";
          count.textContent = `${Number(log.recordsFailed)} record(s) failed`;
          content.appendChild(count);
        }

        const failures = Array.isArray(log.failureDetails)
          ? log.failureDetails.filter(
              (detail) => detail && typeof detail === "object",
            )
          : [];
        if (failures.length) {
          const list = document.createElement("ul");
          list.className = "sync-history-failure-list";
          for (const failure of failures) {
            const item = document.createElement("li");
            const descriptor = [
              failure.collection,
              failure.operation,
              failure.recordKey,
            ]
              .filter(Boolean)
              .join(" · ");
            if (descriptor) {
              const label = document.createElement("strong");
              label.textContent = descriptor;
              item.appendChild(label);
            }
            if (failure.error) {
              const message = document.createElement("p");
              message.textContent = failure.error;
              item.appendChild(message);
            }
            list.appendChild(item);
          }
          content.appendChild(list);
        }
        if (Number(log.failureDetailsOmitted) > 0) {
          const omitted = document.createElement("p");
          omitted.className = "sync-history-failure-count";
          omitted.textContent = `${Number(log.failureDetailsOmitted)} additional failure(s) not shown`;
          content.appendChild(omitted);
        }
        if (!content.childElementCount) {
          const unavailable = document.createElement("p");
          unavailable.className = "sync-history-failure-message";
          unavailable.textContent =
            "No detailed failure information was recorded for this attempt.";
          content.appendChild(unavailable);
        }
        details.appendChild(content);
        statusCell.appendChild(details);
      } else {
        statusCell.appendChild(badge);
      }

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
// Realistic dummy items/sales/wishlist/finance records used only by the
// isolated Development database or an explicit Staging seed reset.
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

const STAGING_SEED_STANDARD_ITEMS = [
  {
    type: "Clothes",
    code: "STG-CL-001",
    name: "Demo T-Shirt",
    notes: "Lightweight cotton shirt for Staging checks",
    buy: 300,
    sell: 550,
    qty: 8,
  },
  {
    type: "Plastics",
    code: "STG-PL-001",
    name: "Demo Bucket",
    notes: "Small plastic bucket for Staging checks",
    buy: 180,
    sell: 300,
    qty: 5,
  },
  {
    type: "Electronics",
    code: "STG-EL-001",
    name: "Demo LED Bulb",
    notes: "Low-watt LED bulb for Staging checks",
    buy: 120,
    sell: 220,
    qty: 10,
  },
  {
    type: "General",
    code: "STG-GE-001",
    name: "Demo Notebook",
    notes: "A5 notebook for Staging checks",
    buy: 40,
    sell: 80,
    qty: 12,
  },
  {
    type: "Food",
    code: "STG-FD-001",
    name: "Demo Maize Flour",
    notes: "Two-kilogram maize flour for Staging checks",
    buy: 130,
    sell: 170,
    qty: 6,
  },
];

const STAGING_SEED_SHOE_ITEMS = [
  {
    code: "STG-SH-001",
    name: "Demo Canvas Shoes",
    notes: "Basic canvas shoes for Staging checks",
    buy: 650,
    sell: 950,
    sizes: [
      { size: "38", qty: 2 },
      { size: "40", qty: 3 },
      { size: "42", qty: 1 },
    ],
  },
];

const STAGING_SEED_WISHLIST_NAMES = [
  "Staging Demo: Rain Boots",
  "Staging Demo: Reusable Shopping Bag",
  "Staging Demo: USB-C Cable",
  "Staging Demo: Storage Jar",
  "Staging Demo: School Socks",
  "Staging Demo: Rechargeable Torch",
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
  const isStagingSeed = options.profile === "staging";
  const standardSeedItems = isStagingSeed
    ? STAGING_SEED_STANDARD_ITEMS
    : DEV_SEED_STANDARD_ITEMS;
  const shoeSeedItems = isStagingSeed
    ? STAGING_SEED_SHOE_ITEMS
    : DEV_SEED_SHOE_ITEMS;
  const historyDays = isStagingSeed ? 6 : 20;
  const seedLabel = isStagingSeed ? "Staging sample" : "Development sample";
  const seedNamePrefix = isStagingSeed ? "C-" : "L-";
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
      name: isStagingSeed ? "Staging Quick Restock" : "October Restock Plan",
      amount: isStagingSeed ? 15000 : 85000,
      status: "active",
      startDaysAgo: 3,
      endDaysAhead: 14,
    },
    {
      key: "completed",
      name: isStagingSeed
        ? "Staging Previous Test Order"
        : "Previous Household Order",
      amount: isStagingSeed ? 8000 : 42000,
      status: "completed",
      startDaysAgo: 20,
      endDaysAhead: 0,
    },
    {
      key: "recycled",
      name: isStagingSeed
        ? "Staging Archived Test Plan"
        : "Archived Electronics Plan",
      amount: isStagingSeed ? 5000 : 30000,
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
  for (const s of standardSeedItems) {
    const profit = s.sell - s.buy;
    const id = await dbAdd("items", {
      type: s.type,
      code: s.code,
      name: seedNamePrefix + s.name,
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
      name: seedNamePrefix + s.name,
      type: s.type,
      buyPrice: s.buy,
      sellPrice: s.sell,
      size: "",
    });
  }

  // ── Performance and boundary fixtures ─────────────────────
  if (!isStagingSeed) {
    for (let index = 1; index <= 300; index += 1) {
      const quantity =
        index % 20 === 0 ? 999999 : index % 11 === 0 ? 0 : (index * 7) % 120;
      const buy = 50 + ((index * 13) % 1800);
      const sell = buy + 50 + ((index * 29) % 900);
      const code = "PERF-" + String(index).padStart(4, "0");
      await dbAdd("items", {
        type: index % 9 === 0 ? "Electronics" : "General",
        code,
        name: seedNamePrefix + "Performance Fixture " + index,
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
  }

  // ── Footwear items + per-size stock ─────────────────────────────
  for (const s of shoeSeedItems) {
    const totalQty = s.sizes.reduce((t, sz) => t + sz.qty, 0);
    const pid = await dbAdd("items", {
      code: s.code,
      name: seedNamePrefix + s.name,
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
        name: seedNamePrefix + s.name + " (Size " + sz.size + ")",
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
  if (!preserveSales) {
    for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
      const d = new Date(now);
      d.setDate(d.getDate() - dayOffset);
      const businessDate = _seedLocalDateStr(d);
      const dow = d.getDay();
      let salesToday = isStagingSeed
        ? dow === 0 || dow === 6
          ? 3
          : 2
        : dow === 0 || dow === 6
          ? 6
          : 3;
      if (dayOffset === Math.floor(historyDays / 2))
        salesToday = 0; // one quiet/no-sale day for realism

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
  }

  // ── Business day history with one currently open development day ──
  if (!preserveSales) {
    for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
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
        notes: isToday ? seedLabel + " day" : seedLabel + " session",
        createdAt: openedAt.toISOString(),
      });
    }
  }

  // ── Wishlist entries ─────────────────────────────────────────────
  const wishNames = isStagingSeed
    ? STAGING_SEED_WISHLIST_NAMES
    : [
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

  for (let i = 0; i < (isStagingSeed ? wishNames.length : 60); i++) {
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

  const savedListSeeds = [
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
  ];
  const savedLists = (
    isStagingSeed ? savedListSeeds.slice(0, 2) : savedListSeeds
  ).map((list) => ({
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
  for (const f of isStagingSeed ? financeSeed.slice(0, 2) : financeSeed) {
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
  for (const customerSeed of isStagingSeed
    ? customerSeeds.slice(0, 2)
    : customerSeeds) {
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
        note: seedLabel + " transaction",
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
    STORES.PURCHASE_BUDGETS,
    "customers",
    "customer_txns",
    "stock_moves",
    "photos",
    "sync_queue",
    "sync_dead_letters",
    "sync_audit",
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

async function rebuildStagingDatabaseWithSeed() {
  if (
    getFirebaseEnv() !== "staging" ||
    DB_NAME !== "InventoryApp_staging" ||
    currentUser?.role !== "super"
  ) {
    toast(
      "Error: Sample data can only be loaded into this device's Staging database by a super user",
      "err",
    );
    return;
  }

  const input = prompt(
    "RESET LOCAL STAGING DATABASE\n\n" +
      "This permanently replaces the local Staging database on this device " +
      "with the lean Staging sample dataset, separate from Development. Unsent local Staging changes " +
      "will be removed.\n\n" +
      "Staging cloud data is not deleted. The sample changes may sync to " +
      "Staging only; Production is blocked.\n\n" +
      "Type SEED to confirm:",
  );
  if (input !== "SEED") {
    toast("Staging seed reset cancelled", "");
    return;
  }

  try {
    toast("Rebuilding local Staging data...", "");
    await _withSyncLock(() =>
      _withSyncLease(async () => {
        await DB.clearAll([
          STORES.ITEMS,
          STORES.SALES,
          STORES.SIZES,
          STORES.FINANCES,
          STORES.BDAYS,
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
          "deleted_sales",
          "deleted_finances",
        ]);
        for (const entry of await dbAll("sync_meta")) {
          if (String(entry.key || "").startsWith("sync-log:"))
            await dbDelete("sync_meta", entry.key);
        }

        allItems = [];
        activeDay = null;
        types = [];
        _selectedWishlistIds.clear();
        _activeWishlistView = "main";
        clearAllPhotoCache();
        _clearAllDayReconKeys();

        await loadTypes();
        await seedDevDatabase({ profile: "staging" });
        await runStockLedgerMigrationCutover();
        await loadActiveDay();
      }),
    );

    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    updateHeader();
    await updateLowStockBadge();
    await renderWishlistPage();
    await renderPurchaseBudget();
    await renderDaySessionsList();
    renderDayState();
    await renderSyncHistory();
    updateSyncDot();
    toast("Local Staging database rebuilt with the lean sample data.", "ok");
  } catch (error) {
    toast("Error: Staging seed reset failed: " + error.message, "err");
    console.error("[STAGING SEED]", error);
  }
}
window.rebuildStagingDatabaseWithSeed = rebuildStagingDatabaseWithSeed;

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

// Firebase sync engine is provided by Sync_Core_plugin/src/sync-engine.js.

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
    const [items, shoeSizes] = await Promise.all([
      dbAll("items"),
      dbAll("shoe_sizes"),
    ]);
    const openingStock = businessLedgerStockValue(items, shoeSizes);
    bday.openingStockCost = openingStock.value;
    bday.openingStockUnknownCostCount = openingStock.unknownCostCount;
    bday.openingStockRetail = businessLedgerStockRetailValue(items, shoeSizes);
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
  const [items, shoeSizes, finances] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const closingStock = businessLedgerStockValue(items, shoeSizes);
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
  const [items, shoeSizes, finances] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
  ]);
  const purchases = businessLedgerStockPurchaseSummary(finances, _dayDate);
  const closingStock = businessLedgerStockValue(items, shoeSizes);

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






// ═══════════════════════════════════════════════════════════
// LOW STOCK BADGE IN HEADER
// ═══════════════════════════════════════════════════════════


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
          if (_activeSettingsTab === "sync-logs") renderSyncHistory();
          if (fbReady && fbDb && navigator.onLine)
            forcePushToFirebase(true)
              .then(() => pullFromFirebase(true))
              .catch((error) => {
                _lastSyncError = error.message || "Background sync failed";
                setFbStatus("error");
                console.error("[SYNC] background sync failed:", error);
                updateSyncDot();
              });
        } else if (e.data && e.data.type === "BACKGROUND_SYNC_FAILED") {
          if (_activeSettingsTab === "sync-logs") renderSyncHistory();
          _lastSyncError = e.data.error || "Background sync failed";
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
    operations: "Finances",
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











































let _expandedShoeGroups = new Set();
let _expandedTypeGroups = new Set();



// ══════════════════════════════════════════════════════════════════
// AI ASSISTANT  —  Google Gemini 2.5 Flash
// ══════════════════════════════════════════════════════════════════
const KEY_UNITS = "mg_units";
const KEY_WISHLIST_SUPPLIERS = "mgs_wishlist_suppliers";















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







// ══════════════════════════════════════════════════════════════════
// GENERAL VARIANT UI FUNCTIONS
// ══════════════════════════════════════════════════════════════════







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
  const [items, shoeSizes, finances] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("finances"),
  ]);
  const closingStock = businessLedgerStockValue(items, shoeSizes);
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
  ["cl-cash", "cl-till", "cl-mpesa"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "0";
  });
}

function _clearOpeningInputsOnly(opening) {
  const values = {
    "op-cash": opening?.cash ?? 0,
    "op-till": opening?.till ?? 0,
    "op-mpesa": opening?.mpesa ?? 0,
    "day-opening-cash": opening?.cash ?? 0,
    "day-opening-till": opening?.till ?? 0,
    "day-opening-mpesa": opening?.mpesa ?? 0,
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
  if (!Validate.dayOpening(cashRaw, tillRaw, mpesaRaw)) return;
  const [cash, till, mpesa] = Input.moneyZero(cashRaw, tillRaw, mpesaRaw);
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

  if (!Validate.dayClosingPhysical(cashRaw, tillRaw, mpesaRaw)) return;

  const [cash, till, mpesa] = Input.moneyZero(cashRaw, tillRaw, mpesaRaw);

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
    (data.opening.mpesa || 0);
  const correctDay = opTotal + ledgerNetMove;
  const actualDay = cash + till + mpesa;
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
window.clearNotifs = clearNotifs;
window.closePastSessionSheet = closePastSessionSheet;
window.closeProfileSheet = closeProfileSheet;
window.closeUserMenu = closeUserMenu;
window.confirmCloseDay = confirmCloseDay;
window.confirmLogout = confirmLogout;
window.dashSetPeriod = dashSetPeriod;
window.disconnectFirebase = disconnectFirebase;
window.reconnectFirebase = reconnectFirebase;
window.setFirebaseEnvironment = setFirebaseEnvironment;
window.dismissAppUpdate = dismissAppUpdate;
window.dismissInstall = dismissInstall;

let _businessLedgerFilter = "all";

const BUSINESS_LEDGER_ACCOUNTS = {
  cash: "Cash",
  mpesa: "M-Pesa",
  till: "Till",
  bank: "Bank",
  unassigned: "Unassigned",
};

const BUSINESS_LEDGER_LABELS = {
  opening_balance: "Opening cash balance",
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
  if (value === "cash") return "cash";
  return "unassigned";
}

const BUSINESS_MONEY_POOL_ACCOUNTS = new Set(["cash", "mpesa", "till"]);

function businessLedgerPoolEffect(entry) {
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
      const amounts = ["cash", "till", "mpesa"].map((key) =>
        opening[key] == null || opening[key] === ""
          ? NaN
          : Number(opening[key]),
      );
      if (amounts.some((amount) => !Number.isFinite(amount) || amount < 0))
        return null;
      return {
        date,
        total: amounts.reduce((sum, amount) => sum + amount, 0),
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
  let balance = anchor
    ? anchor.total
    : entries.reduce((total, entry) => {
        if (entry.ledgerType !== "opening_balance") return total;
        const date = String(entry.date || "").slice(0, 10);
        if (asOfDate && date && date > asOfDate) return total;
        return total + businessLedgerPoolEffect(entry);
      }, 0);
  for (const entry of entries) {
    const date = String(entry.date || "").slice(0, 10);
    if (asOfDate && date && date > asOfDate) continue;
    if (anchor) {
      if (!date || date < anchor.date) continue;
      if (entry.ledgerType === "opening_balance" && date === anchor.date)
        continue;
    } else if (entry.ledgerType === "opening_balance") {
      continue;
    }
    balance += businessLedgerPoolEffect(entry);
  }
  return balance;
}

function businessLedgerRecordedValue(...values) {
  const value = values.find((candidate) => candidate != null && candidate !== "");
  return value === undefined ? NaN : Number(value);
}

function businessLedgerStockValue(items, shoeSizes) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  let unknownCostCount = 0;
  for (const item of items) {
    if (item.isRecord) continue;
    const unitCost = businessLedgerRecordedValue(
      item.buyPrice,
      item.buy,
      item.defaultBuy,
    );
    if (item.isShoe) {
      for (const size of sizesByItem.get(String(item.id)) || []) {
        const rawQty = size.qtyCache ?? size.qty ?? 0;
        const qty = rawQty === "" ? NaN : Number(rawQty);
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
    const rawQty = item.qtyCache ?? item.qty ?? 0;
    const qty = rawQty === "" ? NaN : Number(rawQty);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (Number.isFinite(unitCost) && unitCost >= 0) value += qty * unitCost;
    else unknownCostCount += 1;
  }
  return { value, unknownCostCount };
}

function businessLedgerStockRetailValue(items, shoeSizes) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  for (const item of items) {
    if (item.isRecord) continue;
    const unitPrice = businessLedgerRecordedValue(
      item.sellPrice,
      item.sell,
      item.defaultSell,
    );
    const quantities = item.isShoe
      ? (sizesByItem.get(String(item.id)) || []).map((size) => {
          const rawPrice = size.sellPrice ?? size.sell;
          return {
            qty: size.qtyCache ?? size.qty ?? 0,
            price: businessLedgerRecordedValue(rawPrice, unitPrice),
          };
        })
      : [{ qty: item.qtyCache ?? item.qty ?? 0, price: unitPrice }];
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
    const saleTotals = _businessDaySalesTotals([sale]);
    if (saleTotals.unknownRevenue > 0) continue;
    const revenue = saleTotals.revenue;
    const rawQty = sale.qty == null || sale.qty === "" ? 1 : Number(sale.qty);
    const qty = Number.isFinite(rawQty) && rawQty >= 0 ? rawQty : 0;
    const item = itemById.get(String(sale.itemId));
    const isRecord =
      sale.isRecord === undefined || sale.isRecord === null
        ? Boolean(item?.isRecord)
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
          }))
      : [];
    const tenders = savedTenders.length
      ? savedTenders
      : [{ method: defaultMethod, amount: revenue }];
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
  for (const entry of entries) {
    const effect = entry.accountingEffects;
    if (entry.ledgerType === "account_transfer") {
      const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
      const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
      accountBalances[fromAccount] -= entry.amount;
      accountBalances[toAccount] += entry.amount;
    } else {
      accountBalances[entry.account] += entry.cashEffect;
    }
    for (const key of Object.keys(totals))
      totals[key] += Number(effect[key] || 0);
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
  entries.sort(
    (a, b) =>
      new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime() ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
  const stock = businessLedgerStockValue(items, shoeSizes);
  const netBusinessPosition =
    currentBalance +
    accountBalances.bank +
    stock.value +
    totals.customerReceivables +
    totals.supplierAdvances +
    totals.equipment +
    totals.stockCostAdjustments -
    totals.customerDeposits -
    totals.vouchers -
    totals.supplierPayables -
    totals.loans -
    totals.taxesPayable;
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
  const purchases = entries.filter((entry) =>
    purchaseTypes.has(entry.ledgerType),
  );
  const value = entries.reduce((total, entry) => {
    if (purchaseTypes.has(entry.ledgerType)) return total + entry.amount;
    if (entry.ledgerType === "supplier_freight") return total + entry.amount;
    if (adjustmentTypes.has(entry.ledgerType)) return total - entry.amount;
    return total;
  }, 0);
  return { count: purchases.length, value };
}

const BUSINESS_LEDGER_CARD_INFO = Object.freeze({
  moneyIn: {
    title: "Money In",
    calculation: "Add positive movements into Cash, Till, and M-Pesa.",
    description:
      "Shows money received into the shop's available Cash, Till, and M-Pesa pool. Bank-only receipts are excluded.",
  },
  moneyOut: {
    title: "Money Out",
    calculation:
      "Add the absolute value of negative movements from Cash, Till, and M-Pesa.",
    description:
      "Shows money paid from the shop's available Cash, Till, and M-Pesa pool. Bank-only payments are excluded.",
  },
  availableFunds: {
    title: "Available Funds",
    calculation: "Opening Cash + Till + M-Pesa + pool movements since opening",
    description:
      "Combines Cash, Till, and M-Pesa. Transfers between these three accounts do not change the total; transfers to or from Bank change it. Bank funds are excluded. This is not profit.",
  },
  trackedStock: {
    title: "Stock Cost",
    calculation:
      "Add (on-hand quantity × recorded buy cost) for each tracked item and footwear size.",
    description:
      "Estimates the cost value of current inventory. Record Only items are excluded.",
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
      "Available Funds + Bank Balance + Tracked Stock + Net Customer Credit + Supplier Advances + Equipment + Stock-Cost Adjustments − Deposits − Vouchers − Supplier Payables − Loans − Taxes",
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
  calculation.textContent = info.calculation;
  description.textContent = info.description;
  const entries = document.getElementById("business-ledger-info-entries");
  if (entries) entries.hidden = true;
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
  const netBusinessPosition =
    currentBalance +
    businessLedgerAccountBalance(asOfEntries, "bank") +
    data.stockValue +
    totals.customerReceivables +
    totals.supplierAdvances +
    totals.equipment +
    totals.stockCostAdjustments -
    totals.customerDeposits -
    totals.vouchers -
    totals.supplierPayables -
    totals.loans -
    totals.taxesPayable;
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
    netBusinessPosition,
  };
}

function businessLedgerCardEntryRows(
  cardKey,
  data,
  items,
  shoeSizes,
  filters = null,
) {
  const entries = data.entries || [];
  if (cardKey === "trackedStock") {
    const sizesByItem = new Map();
    for (const size of shoeSizes) {
      const key = String(size.itemId || "");
      if (!sizesByItem.has(key)) sizesByItem.set(key, []);
      sizesByItem.get(key).push(size);
    }
    const rows = [];
    for (const item of items) {
      if (item.isRecord) continue;
      const itemName = item.name || item.code || "Unnamed item";
      const unitCost = businessLedgerRecordedValue(
        item.buyPrice,
        item.buy,
        item.defaultBuy,
      );
      if (item.isShoe) {
        for (const size of sizesByItem.get(String(item.id)) || []) {
          const quantity = businessLedgerRecordedValue(
            size.qtyCache,
            size.qty,
            0,
          );
          if (!Number.isFinite(quantity) || quantity <= 0) continue;
          const cost = businessLedgerRecordedValue(
            size.buyPrice,
            size.buy,
            unitCost,
          );
          rows.push({
            date: "",
            label: itemName + " · size " + (size.size || "?"),
            description:
              quantity +
              " in stock × " +
              (Number.isFinite(cost) && cost >= 0
                ? fmtN(cost) + " unit cost"
                : "unit cost not recorded"),
            amount:
              Number.isFinite(cost) && cost >= 0 ? quantity * cost : null,
          });
        }
        continue;
      }
      const quantity = businessLedgerRecordedValue(
        item.qtyCache,
        item.qty,
        0,
      );
      if (!Number.isFinite(quantity) || quantity <= 0) continue;
      rows.push({
        date: "",
        label: itemName,
        description:
          quantity +
          " in stock × " +
          (Number.isFinite(unitCost) && unitCost >= 0
            ? fmtN(unitCost) + " unit cost"
            : "unit cost not recorded"),
        amount:
          Number.isFinite(unitCost) && unitCost >= 0
            ? quantity * unitCost
            : null,
      });
    }
    return rows;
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
      return movement !== 0;
    }
    if (cardKey === "netPosition") return true;
    const effectField = effectFields[cardKey];
    if (!effectField) throw new Error("Unknown Business Ledger card entries");
    return Number(entry.accountingEffects[effectField] || 0) !== 0;
  });
  const rows = filteredEntries.map((entry) => {
    const effectField = effectFields[cardKey];
    let amount = Number(entry.amount || 0);
    if (cardKey === "moneyIn") amount = businessLedgerPoolEffect(entry);
    if (cardKey === "moneyOut")
      amount = Math.abs(businessLedgerPoolEffect(entry));
    if (cardKey === "availableFunds") amount = businessLedgerPoolEffect(entry);
    if (effectField) amount = Number(entry.accountingEffects[effectField] || 0);
    return {
      date: entry.date || "",
      label: entry.label || "Business transaction",
      description: [entry.cashFlowType, entry.description]
        .filter(Boolean)
        .join(" · "),
      amount,
    };
  });
  if (balanceAnchor)
    rows.unshift({
      date: balanceAnchor.date,
      label: "Opening Cash + Till + M-Pesa",
      description: "Opening funds recorded in Day Money Check",
      amount: balanceAnchor.total,
    });
  return rows;
}

async function showBusinessLedgerCardEntries(cardKey) {
  const info = BUSINESS_LEDGER_CARD_INFO[cardKey];
  if (!info) throw new Error("Unknown Business Ledger card entries");
  try {
    const [finances, sales, customerTransactions, items, shoeSizes, businessDays] =
      await Promise.all([
        dbAll("finances"),
        dbAll("sales"),
        dbAll("customer_txns"),
        dbAll("items"),
        dbAll("shoe_sizes"),
        dbAll("business_days"),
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
    filters.today = today;
    const rows = businessLedgerCardEntryRows(
      cardKey,
      data,
      items,
      shoeSizes,
      filters,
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
    title.textContent = info.title + " details";
    calculation.textContent =
      rows.length + " entr" + (rows.length === 1 ? "y" : "ies");
    description.textContent =
      cardKey === "trackedStock"
        ? "Current tracked inventory quantities and recorded buy costs."
        : cardKey === "moneyIn" || cardKey === "moneyOut"
          ? "Transactions matching the selected period and direction."
          : "All transactions through the selected period end are included; the direction filter does not change balance details.";
    details.innerHTML = rows.length
      ? '<div class="ledger-card-detail-table-wrap"><table class="ledger-card-detail-table"><thead><tr><th>Date</th><th>Entry</th><th class="ledger-detail-amount">Amount</th></tr></thead><tbody>' +
        rows
          .map((row) => {
            const dateParts = businessLedgerDateParts(row.date, "—");
            const amountLabel =
              row.amount === null || !Number.isFinite(Number(row.amount))
                ? "Not recorded"
                : (row.amount > 0 ? "+" : row.amount < 0 ? "−" : "") +
                  fmtN(Math.abs(row.amount));
            return (
              '<tr><td class="ledger-card-detail-date">' +
              (dateParts.weekday
                ? '<span class="ledger-card-detail-weekday">' +
                  escapeHtml(dateParts.weekday) +
                  "</span>"
                : "") +
              escapeHtml(dateParts.date) +
              "</td><td><strong>" +
              escapeHtml(row.label) +
              "</strong>" +
              (row.description
                ? '<span class="ledger-card-detail-description">' +
                  escapeHtml(row.description) +
                  "</span>"
                : "") +
              "</td><td class=\"ledger-detail-amount\">" +
              escapeHtml(amountLabel) +
              "</td></tr>"
            );
          })
          .join("") +
        "</tbody></table></div>"
      : '<div class="ledger-card-detail-empty">No entries are associated with this card yet.</div>';
    details.hidden = false;
    dialog.showModal();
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

async function renderBusinessLedger() {
  const [finances, sales, customerTransactions, items, shoeSizes, businessDays] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
      dbAll("items"),
      dbAll("shoe_sizes"),
      dbAll("business_days"),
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
  const [finances, sales, customerTransactions] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
  ]);
  return buildBusinessLedgerData(finances, sales, customerTransactions);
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
      .filter((item) => !item.isRecord)
      .forEach((item) => {
        if (item.isShoe) {
          sizes
            .filter((size) => String(size.itemId) === String(item.id))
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
    if (!item || item.isRecord) {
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
      cost = Number(size.buyPrice ?? size.buy ?? cost);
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
  if (!description)
    return Validate.fail("Enter notes for this transaction", "ledger-desc");
  if (description.length > 200)
    return Validate.fail("Notes are too long", "ledger-desc");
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
    if (!item || item.isRecord)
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
      targetRecord = size;
      cost = Number(size.buyPrice ?? size.buy ?? cost);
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
  const [existingFinances, existingSales, existingCustomerTransactions] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
    ]);
  const currentBalances = buildBusinessLedgerData(
    existingFinances,
    existingSales,
    existingCustomerTransactions,
  );
  const balanceConstraints = {
    customer_payment: ["customerReceivables"],
    customer_deposit_applied: ["customerDeposits", "customerReceivables"],
    customer_deposit_refund: ["customerDeposits"],
    customer_deposit_forfeit: ["customerDeposits"],
    supplier_advance_settled: ["supplierAdvances"],
    supplier_payment: ["supplierPayables"],
    supplier_return_credit: ["supplierPayables"],
    voucher_redemption: ["vouchers", "customerReceivables"],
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
      reversalOf: original.id,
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

function openBusinessLedgerForm() {
  const panel = document.getElementById("ledger-entry-panel");
  if (!panel) {
    toast("Ledger entry form is unavailable", "err");
    return;
  }
  panel.hidden = false;
  const transactionType = document.getElementById("ledger-type");
  if (transactionType) {
    transactionType.focus();
    transactionType.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}

window.filterBusinessLedger = filterBusinessLedger;
window.openBusinessLedgerForm = openBusinessLedgerForm;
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
window.pullFromFirebase = pullFromFirebase;
renderList = renderInventoryStockTable;
window.resetAllData = resetAllData;
window.clearLocalData = clearLocalData;
window.clearCloudData = clearCloudData;
window.clearBothLocalAndCloud = clearBothLocalAndCloud;
window.clearAppCacheAndReload = clearAppCacheAndReload;
window.runSyncDebug = runSyncDebug;
window.saveFirebaseConfig = saveFirebaseConfig;
window.showPage = showPage;
window.showOperationsTab = showOperationsTab;
window.showUserProfile = showUserProfile;
window.toggleNotifPanel = toggleNotifPanel;
window.toggleUserMenu = toggleUserMenu;
window.triggerInstall = triggerInstall;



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




let _shoeCollectiveListenersOn = false;











// ── Shoe size action handlers ─────────────────────────────────────






// ── Restored missing shoe functions ─────────────────────────────





// ═══════════════════════════════════════════════════════════
// PHOTO IMPORT MODULE — Import inventory from a handwritten stock photo
// ═══════════════════════════════════════════════════════════

var _piExtractedRows = [];
var _piImageDataUrl = "";





















// Window exports for photo import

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
