function _stockMoveItemKeys(itemId) {
  const keys = [String(itemId)];
  const numericId = Number(itemId);
  if (Number.isFinite(numericId)) keys.push(numericId);
  return keys;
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
window.recordStockAudit = recordStockAudit;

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
    if (!db) {
      reject(new Error("Database not ready"));
      return;
    }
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
        if (typeof _notifySyncLocalChange === "function")
          _notifySyncLocalChange("items");
        resolve(move);
      };
    } catch (error) {
      reject(error);
    }
  });
}

async function persistStandardItemRestock({
  item,
  quantity,
  buyPrice = null,
  sellPrice = null,
  refId,
  actor = "system",
} = {}) {
  if (!item || item.id == null)
    throw new Error("An inventory item is required for restocking.");
  if (item.isShoe)
    throw new Error("Restock a shoe size from the size list.");
  if (item.isRecord)
    throw new Error("Record Only items cannot be restocked.");
  const delta = Number(quantity);
  if (!Number.isInteger(delta) || delta <= 0)
    throw new Error("Restock quantity must be a positive whole number.");
  if (!String(refId || "").trim())
    throw new Error("Stock restock requires a reference ID.");

  const currentQty = await readableStockQty(item);
  const nextQty = currentQty + delta;
  if (nextQty > 999999)
    throw new Error("Exceeds max 999,999");

  const unitBuy =
    buyPrice !== null
      ? Number(buyPrice)
      : Number(item.buyPrice ?? item.buy ?? 0);
  const unitSell =
    sellPrice !== null
      ? Number(sellPrice)
      : Number(item.sellPrice ?? item.sell ?? 0);
  if (buyPrice !== null) item.buyPrice = unitBuy;
  if (sellPrice !== null) item.sellPrice = unitSell;
  item.qty = nextQty;
  item.qtyCache = nextQty;
  item.profit = unitSell - unitBuy;
  item.updatedAt = new Date().toISOString();

  const move = await persistStockMutationAtomically({
    item,
    delta,
    reason: "receive",
    refId,
    actor,
  });
  await recordStockInvestment(item, delta * unitBuy, delta, "Restock");
  await fbSyncItem(item);
  return { item, move, quantity: delta, unitBuy, unitSell, nextQty };
}

function persistStandardItemSaveAtomically({
  item,
  previous = null,
  delta = 0,
  reason = "adjust",
  refId,
  actor = "system",
} = {}) {
  return new Promise((resolve, reject) => {
    if (!item || item.id == null && previous == null) {
      reject(new Error("Item ID or a previous item is required."));
      return;
    }
    if (!db) {
      reject(new Error("Database not ready"));
      return;
    }
    const hasLedger = db.objectStoreNames.contains("stock_moves");
    const stores = ["items"];
    if (hasLedger) stores.push("stock_moves");
    try {
      const tx = db.transaction(stores, "readwrite");
      const now = new Date().toISOString();
      item.updatedAt = item.updatedAt || now;
      item.qtyCache = Number(item.qty || 0);
      if (item.id == null) {
        const add = tx.objectStore("items").add(item);
        add.onsuccess = () => {
          item.id = add.result;
          item.qtyCache = Number(item.qty || 0);
          tx.objectStore("items").put(item);
          if (hasLedger && Number(delta) !== 0) {
            const move = {
              id: _stockMoveId({
                reason,
                refId: refId || `initial:${item.id}`,
                itemId: item.id,
              }),
              itemId: String(item.id),
              sizeId: null,
              delta: Number(delta),
              reason,
              refId: refId || `initial:${item.id}`,
              actor: String(actor),
              source: "app",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: _stockMoveId({
                reason,
                refId: refId || `initial:${item.id}`,
                itemId: item.id,
              }),
            };
            tx.objectStore("stock_moves").put(move);
            resolveMove = move;
          }
        };
      } else {
        tx.objectStore("items").put(item);
        if (hasLedger && Number(delta) !== 0) {
          const moveId = _stockMoveId({
            reason,
            refId,
            itemId: item.id,
          });
          const move = {
            id: moveId,
            itemId: String(item.id),
            sizeId: null,
            delta: Number(delta),
            reason,
            refId: String(refId || ""),
            actor: String(actor),
            source: "app",
            createdAt: now,
            _hlc: _nextHlc(),
            _serverUpdatedAt: now,
            fbId: moveId,
          };
          tx.objectStore("stock_moves").put(move);
          resolveMove = move;
        }
      }
      let resolveMove = null;
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Inventory item save aborted"));
      tx.oncomplete = () => resolve({ item, move: resolveMove });
    } catch (error) {
      reject(error);
    }
  });
}

function isStockRecordOnly(item, sizeRecord = null) {
  if (sizeRecord?.isRecord != null) return Boolean(sizeRecord.isRecord);
  return Boolean(item?.isRecord);
}
window.isStockRecordOnly = isStockRecordOnly;

async function getAvailableStock(item, sizeId = null) {
  if (!item) return 0;
  if (sizeId != null) {
    const sizes = await dbAll("shoe_sizes");
    const record = sizes.find(
      (size) =>
        String(size.id) === String(sizeId) &&
        (item.isShoe ||
          String(size.itemId) === String(item.id) ||
          String(size.itemCode || "").trim().toLowerCase() ===
            String(item.code || "").trim().toLowerCase()),
    );
    if (isStockRecordOnly(item, record)) return 0;
    return await readableStockQty(record || item, sizeId);
  }
  if (item.isRecord) return 0;
  return await readableStockQty(item);
}
window.getAvailableStock = getAvailableStock;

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
window.markStockLedgerMigrationCutover = markStockLedgerMigrationCutover;
window.runStockLedgerMigrationCutover = runStockLedgerMigrationCutover;
window.verifyDerivedStockSnapshot = verifyDerivedStockSnapshot;
window.deriveQty = deriveQty;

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
