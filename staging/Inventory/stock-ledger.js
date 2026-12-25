// Shared stock and atomic mutation utilities.
const STOCK_LEDGER_MIGRATION_HLC = Object.freeze({
  wall: 0,
  counter: 0,
  clientId: "migration",
});
const STOCK_LEDGER_OUTBOX_REPAIR_KEY = "stock_ledger_outbox_repair";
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

function persistFootwearMutationAtomically({
  item,
  sizes = [],
  stockDeltas = [],
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    if (!item || !db.objectStoreNames.contains("shoe_sizes")) {
      reject(new Error("Footwear inventory stores are not available"));
      return;
    }

    const hasLedger = db.objectStoreNames.contains("stock_moves");
    const syncable = _syncOutboxEnabled() && _syncWriteContext === 0;
    const stores = ["items", "shoe_sizes"];
    if (hasLedger) stores.push("stock_moves");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const sizeStore = tx.objectStore("shoe_sizes");
      const itemRequest =
        item.id == null ? itemStore.add(item) : itemStore.put(item);
      const changedCollections = new Set(["items", "shoe_sizes"]);
      const pendingSyncRecords = [];
      let syncMeta = null;
      let syncClock = _syncClock;
      let syncMetaReady = !syncable;

      const queueSyncRecord = (collection, record) => {
        if (!syncable) return;
        const queue = () => {
          _prepareSyncRecord(collection, record);
          const now = new Date().toISOString();
          syncClock += 1;
          record._syncMutationId = _syncUuid();
          record._syncVersion = syncClock;
          record._syncClient = _syncClient();
          record._syncUpdatedAt = now;
          record._syncDeleted = false;
          tx.objectStore(collection).put(record);
          tx.objectStore("sync_queue").add(
            _queueRecord(collection, record, "upsert", syncClock, now),
          );
          tx.objectStore("sync_meta").put({
            ...syncMeta,
            key: "state",
            clock: syncClock,
            clientId: _syncClient(),
            updatedAt: now,
          });
        };
        if (syncMetaReady) queue();
        else pendingSyncRecords.push(queue);
      };

      if (syncable) {
        const metaRequest = tx.objectStore("sync_meta").get("state");
        metaRequest.onsuccess = () => {
          try {
            syncMeta = metaRequest.result || {
              key: "state",
              clock: 0,
              clientId: _syncClient(),
            };
            syncClock = Math.max(Number(syncMeta.clock) || 0, _syncClock);
            syncMetaReady = true;
            pendingSyncRecords.splice(0).forEach((queue) => queue());
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
      }

      const writeStockMove = (size, delta, reason, refId) => {
        if (!hasLedger || !Number.isFinite(Number(delta)) || Number(delta) === 0)
          return;
        const moveId = _stockMoveId({
          reason,
          refId,
          itemId: item.id,
          sizeId: size.id,
        });
        const now = new Date().toISOString();
        const move = {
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
        };
        tx.objectStore("stock_moves").put(move);
        changedCollections.add("stock_moves");
        queueSyncRecord("stock_moves", move);
      };

      itemRequest.onsuccess = () => {
        try {
          if (item.id == null) item.id = itemRequest.result;
          queueSyncRecord("items", item);
          const writes = sizes.map((size) => {
            size.itemId = item.id;
            size.itemCode = item.code;
            const request =
              size.id == null ? sizeStore.add(size) : sizeStore.put(size);
            request.onsuccess = () => {
              try {
                if (size.id == null) size.id = request.result;
                queueSyncRecord("shoe_sizes", size);
                const stockDelta = stockDeltas.find(
                  (entry) =>
                    String(entry.codeSize) === String(size.codeSize) ||
                    String(entry.size) === String(size.size),
                );
                if (stockDelta) {
                  writeStockMove(
                    size,
                    stockDelta.delta,
                    stockDelta.reason,
                    stockDelta.refId,
                  );
                }
              } catch (error) {
                tx.abort();
                reject(error);
              }
            };
            return request;
          });
          if (!writes.length && stockDeltas.length) {
            throw new Error("Footwear stock movements require size records");
          }
        } catch (error) {
          tx.abort();
          reject(error);
        }
      };

      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Footwear inventory mutation aborted"));
      tx.oncomplete = () => {
        if (syncable) _syncClock = syncClock;
        for (const collection of changedCollections)
          _notifySyncLocalChange(collection);
        resolve({ item, sizes, stockDeltas });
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

async function runStockLedgerMigrationCutover({
  dryRun = false,
  force = false,
} = {}) {
  if (!db) {
    throw new Error("Database is not ready yet");
  }
  const meta = (await dbGet("sync_meta", "stock_ledger_migration")) || null;
  if (!force && meta && Number(meta.version || 0) >= 1) {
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
