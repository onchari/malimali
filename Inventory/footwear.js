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

async function getShoeSizes(itemCode) {
  if (!itemCode) return [];
  const all = await dbAll("shoe_sizes");
  const normalizedCode = String(itemCode).trim().toLowerCase();
  return all
    .filter(
      (size) =>
        String(size.itemCode || "")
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

async function upsertShoeSize(record, opts) {
  const addQty = !!(opts && opts.addQty);
  const all = await dbAll("shoe_sizes");
  const codeMatches = all.filter(
    (size) =>
      String(size.itemCode || "").trim().toLowerCase() ===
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
        const byCodeSize = all.find((size) => size.codeSize === record.codeSize);
        if (byCodeSize) {
          const updated = { ...byCodeSize, ...record, id: byCodeSize.id };
          await dbPut("shoe_sizes", updated);
          fbSyncShoeSize(updated);
          return updated;
        }
      }
      throw e;
    }
  }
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
if (typeof window !== "undefined")
  window.persistShoeMutationAtomically = persistShoeMutationAtomically;

async function setFootwearTracking(item, trackStock, sizeId = null) {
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
      total + (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
    0,
  );
  item.qtyCache = Number(item.qty || 0);
  return item;
}

async function _completeFootwearRestock(item, changed, quantity, amount) {
  await recordStockInvestment(item, amount, quantity, "Shoe restock");
  await fbSyncItem(item);
  for (const record of changed) await fbSyncShoeSize(record);
}

async function persistFootwearSingleSizeRestock({
  item,
  size,
  delta,
  refId,
  actor = "system",
  investmentAmount = 0,
} = {}) {
  if (!item || item.id == null || !size || size.id == null)
    throw new Error("A footwear item and size are required for restocking.");
  if (!Number.isInteger(Number(delta)) || Number(delta) <= 0)
    throw new Error("Restock quantity must be a positive whole number.");
  if (!String(refId || "").trim())
    throw new Error("Footwear restock requires a reference ID.");

  const move = await persistShoeMutationAtomically({
    item,
    size,
    delta: Number(delta),
    reason: "receive",
    refId,
    actor,
  });
  if (move) {
    await recomputeDerivedQtyForItem(item.id, size.id);
    await recordStockAudit("stock_move_written", {
      itemId: item.id,
      sizeId: size.id,
      delta: Number(delta),
      reason: "receive",
      refId,
    });
    await _queueSync("stock_moves", move, "upsert");
  }
  const syncedItem = (await dbGet("items", item.id)) || item;
  const syncedSize = (await dbGet("shoe_sizes", size.id)) || size;
  await _completeFootwearRestock(
    syncedItem,
    [syncedSize],
    Number(delta),
    investmentAmount,
  );
  return { item: syncedItem, size: syncedSize, move };
}

async function persistFootwearBulkRestock(
  item,
  selectedRecords,
  quantity,
  { refId, actor = "system" } = {},
) {
  const addQty = Number(quantity);
  if (!item || !item.isShoe || item.id == null)
    throw new Error("A footwear item is required for restocking.");
  if (!Array.isArray(selectedRecords) || selectedRecords.length === 0)
    throw new Error("Select at least one footwear size to restock.");
  if (!Number.isInteger(addQty) || addQty <= 0)
    throw new Error("Restock quantity must be a positive whole number.");
  if (!String(refId || "").trim())
    throw new Error("Footwear restock requires a reference ID.");
  if (
    selectedRecords.some(
      (record) => !record || record.id == null || isStockRecordOnly(item, record),
    )
  )
    throw new Error("Record Only sizes cannot be restocked.");

  const changed = [];
  for (const record of selectedRecords) {
    record.qty = Number(record.qty || 0) + addQty;
    record.updatedAt = new Date().toISOString();
    await dbPut("shoe_sizes", record);
    changed.push(record);
  }

  const freshSizes = await getShoeSizes(item.code);
  item.qty = freshSizes.reduce(
    (total, size) =>
      total + (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
    0,
  );
  item.updatedAt = new Date().toISOString();
  await dbPut("items", item);

  for (const record of changed) {
    const move = await appendStockMove({
      itemId: item.id,
      sizeId: record.id,
      delta: addQty,
      reason: "receive",
      refId,
      actor,
    });
    if (!move) throw new Error("Unable to record footwear stock movement.");
  }

  const syncedItem = (await dbGet("items", item.id)) || item;
  const refreshedSizes = await getShoeSizes(item.code);
  const syncedSizes = changed.map((record) =>
    findShoeSizeRecord(refreshedSizes, record.size),
  );
  const investmentAmount = syncedSizes.reduce(
    (sum, record) =>
      sum +
      addQty *
        (record.buyPrice ||
          record.buy ||
          syncedItem.buyPrice ||
          syncedItem.buy ||
          0),
    0,
  );
  await _completeFootwearRestock(
    syncedItem,
    syncedSizes,
    addQty * syncedSizes.length,
    investmentAmount,
  );
  return { item: syncedItem, changed: syncedSizes };
}

async function resolveFootwearSizeForEdit(item, selectedSize = null) {
  if (!item || !item.isShoe)
    throw new Error("A footwear item is required.");
  const sizes = await getShoeSizes(item.code);
  const defaultSize =
    sizes.find((record) => !isStockRecordOnly(item, record)) || sizes[0];
  const requested =
    selectedSize == null ? defaultSize?.size : selectedSize;
  if (requested == null)
    throw new Error("No footwear sizes are available to edit");
  const record =
    findShoeSizeRecord(sizes, requested) ||
    (await ensureShoeSizeRecord(item, requested));
  if (!record)
    throw new Error("Size record not found");
  return { size: record, requestedSize: record.size };
}

function parseFootwearMutationId(editId, prefix) {
  if (!editId || typeof editId !== "string") return null;
  const expectedPrefix = prefix + "_";
  if (!editId.startsWith(expectedPrefix)) return null;
  const body = editId.slice(expectedPrefix.length);
  const separator = body.indexOf("_");
  if (separator <= 0) return null;
  const itemId = Number(body.slice(0, separator));
  const size = body.slice(separator + 1);
  if (!Number.isInteger(itemId) || itemId <= 0 || !size) return null;
  return { itemId, size };
}
if (typeof window !== "undefined")
  window.parseFootwearMutationId = parseFootwearMutationId;

async function deleteFootwearSize(item, size) {
  if (!item || !item.isShoe)
    throw new Error("A footwear item is required.");
  const sizeRecord = findShoeSizeRecord(await getShoeSizes(item.code), size);
  if (!sizeRecord)
    throw new Error("Footwear size not found");

  const sales = await dbAll("sales");
  const hasSales = sales.some(
    (sale) =>
      !sale.cancelled &&
      sale.status !== "cancelled" &&
      (String(sale.itemId) === String(item.id) ||
        String(sale.itemCode || "").trim().toLowerCase() ===
          String(item.code || "").trim().toLowerCase()) &&
      String(sale.itemSize || sale.size || "") === String(sizeRecord.size),
  );
  if (hasSales)
    throw new Error(
      "Size " +
        sizeRecord.size +
        " has sales history and cannot be deleted. Keep it with zero stock instead.",
    );

  if (typeof dbAll === "function") {
    const moves = await dbAll("stock_moves").catch(() => []);
    if (
      moves.some(
        (move) => String(move.sizeId) === String(sizeRecord.id),
      )
    )
      throw new Error(
        "This shoe size has stock-movement history and cannot be deleted. Keep the size with zero stock instead.",
      );
  }

  await dbDelete("shoe_sizes", sizeRecord.id);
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
  return { item, deletedSize: sizeRecord };
}

function persistFootwearSaveAtomically({
  item,
  sizeRows = [],
  refId,
  actor = "system",
} = {}) {
  return new Promise((resolve, reject) => {
    if (!item || item.id == null)
      return reject(new Error("Footwear item is required."));
    if (!db)
      return reject(new Error("Database not ready"));
    const hasLedger = db.objectStoreNames.contains("stock_moves");
    const stores = ["items", "shoe_sizes"];
    if (hasLedger) stores.push("stock_moves");
    try {
      const tx = db.transaction(stores, "readwrite");
      const now = new Date().toISOString();
      const savedSizes = [];
      const moves = [];
      const sizeStore = tx.objectStore("shoe_sizes");
      const allRequest = sizeStore.getAll();
      allRequest.onsuccess = () => {
        const all = allRequest.result || [];
        for (const row of sizeRows) {
          const existing = all.find(
            (record) =>
              String(record.itemId) === String(item.id) &&
              normalizeShoeSizeValue(record.size) ===
                normalizeShoeSizeValue(row.size),
          );
          const saved = {
            ...(existing || {}),
            itemId: item.id,
            itemCode: item.code,
            size: row.size,
            codeSize: item.code + "_" + row.size,
            qty: Number(row.qty || 0),
            isRecord: !!row.isRecord,
            buyPrice: Number(row.buy || 0),
            sellPrice: Number(row.sell || 0),
            profit: Number(row.sell || 0) - Number(row.buy || 0),
            qtyCache: Number(row.qty || 0),
            createdAt: existing?.createdAt || now,
            updatedAt: now,
          };
          const putRequest = sizeStore.put(saved);
          putRequest.onsuccess = (event) => {
            saved.id = existing?.id || event.target.result;
            savedSizes.push(saved);
            if (hasLedger && !row.isRecord && Number(row.delta || 0) !== 0) {
              const moveId = _stockMoveId({
                reason: "receive",
                refId: `${refId}:${row.size}`,
                itemId: item.id,
                sizeId: saved.id,
              });
              const move = {
                id: moveId,
                itemId: String(item.id),
                sizeId: String(saved.id),
                delta: Number(row.delta),
                reason: "receive",
                refId: `${refId}:${row.size}`,
                actor: String(actor),
                source: "app",
                createdAt: now,
                _hlc: _nextHlc(),
                _serverUpdatedAt: now,
                fbId: moveId,
              };
              moves.push(move);
              tx.objectStore("stock_moves").put(move);
            }
          };
        }
        item.qtyCache = sizeRows
          .filter((row) => !row.isRecord)
          .reduce((sum, row) => sum + Number(row.qty || 0), 0);
        item.qty = Number(item.qtyCache || 0);
        item.updatedAt = now;
        tx.objectStore("items").put(item);
      };
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Footwear save aborted"));
      tx.oncomplete = () =>
        resolve({ item, sizes: savedSizes, moves });
    } catch (error) {
      reject(error);
    }
  });
}
