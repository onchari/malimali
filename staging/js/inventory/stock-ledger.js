// Stock movement history and the quantities worked out from it.
//
// Every tracked item (and footwear size) carries `stockBase`: the last counted
// quantity and when it was counted. Stock = that count + every movement made
// after it, on any phone. Movements before the count stay as history only.
// Change stock through commit() in db/commit.js, never by writing `qty`.

import { db } from "../db/connection.js?build=b260b2199a62";
import { _hlcCompare } from "../db/sync-clock.js?build=b260b2199a62";
import { dbAdd, dbAll, dbGet, dbPut } from "../db/store.js?build=b260b2199a62";

/** When a movement happened. Movements from older app versions have no `at`. */
export function _moveStamp(move) {
  if (move.at && move.at.wall) return move.at;
  return { wall: Date.parse(move.createdAt) || 0, counter: 0, clientId: "" };
}

/** Quantity from a record's last count plus the movements made after it. */
export function stockFromMoves(record, moves) {
  if (!record) return 0;
  const base = record.stockBase;
  if (!base) return Number(record.qty) || 0;
  return moves.reduce(
    (total, move) =>
      _hlcCompare(_moveStamp(move), base.at) > 0 ? total + (Number(move.delta) || 0) : total,
    Number(base.qty) || 0,
  );
}

/**
 * The starting count for a record saved by an older version. It depends only on
 * the synced record, so every phone works out the same one. Old versions wrote
 * the movement and the item moments apart, hence the short margin.
 */
export function legacyStockBase(record) {
  const saved = Date.parse(record._syncUpdatedAt || record.updatedAt || record.createdAt) || 0;
  return {
    qty: Number(record.qty) || 0,
    at: { wall: saved + 2000, counter: 0, clientId: "" },
    legacy: true,
  };
}

/** Stable movement ID for a sale, so saving the same sale twice counts once. */
export function _saleStockMoveId(reason, saleFbId, eventId = "") {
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

export async function recordStockAudit(type, detail = {}) {
  if (!db || !db.objectStoreNames.contains("sync_audit")) return null;
  try {
    return await dbAdd("sync_audit", {
      type: String(type || "unknown"),
      createdAt: new Date().toISOString(),
      detail: detail || {},
    });
  } catch (_) {
    return null;
  }
}

/** Refresh the saved quantity after movements arrive from another phone. */
export async function recomputeDerivedQtyForItem(itemId, sizeId = null, write = dbPut) {
  if (!itemId || !db) return 0;
  const item = await dbGet("items", itemId);
  if (!item) return 0;
  const moves = await _stockMovesForItem(itemId);
  const save = async (store, record, qty) => {
    if (record.qty === qty && record.qtyCache === qty) return;
    record.qty = record.qtyCache = qty;
    await write(store, record);
  };
  if (!item.isShoe && (sizeId == null || sizeId === "")) {
    const qty = stockFromMoves(item, moves.filter((move) => move.sizeId == null || move.sizeId === ""));
    await save("items", item, qty);
    return qty;
  }
  let total = 0;
  let wanted = 0;
  for (const size of await dbAll("shoe_sizes")) {
    if (String(size.itemId) !== String(itemId)) continue;
    const qty = stockFromMoves(size, moves.filter((move) => String(move.sizeId) === String(size.id)));
    await save("shoe_sizes", size, qty);
    total += qty;
    if (String(size.id) === String(sizeId)) wanted = qty;
  }
  await save("items", item, total);
  return sizeId == null || sizeId === "" ? total : wanted;
}

export function _stockMoveItemKeys(itemId) {
  const keys = [String(itemId)];
  const numericId = Number(itemId);
  if (Number.isFinite(numericId)) keys.push(numericId);
  return keys;
}

export async function _stockMovesForItem(itemId) {
  if (!db || !db.objectStoreNames.contains("stock_moves")) return [];
  return new Promise((resolve, reject) => {
    const tx = db.transaction("stock_moves", "readonly");
    const index = tx.objectStore("stock_moves").index("idx_item_id");
    const byId = new Map();
    for (const key of _stockMoveItemKeys(itemId))
      index.getAll(key).onsuccess = (event) => {
        for (const move of event.target.result) byId.set(String(move.id), move);
      };
    tx.oncomplete = () => resolve([...byId.values()]);
    tx.onerror = () => reject(tx.error || new Error("Stock read failed"));
  });
}

export async function readableStockQty(record, sizeId = null) {
  if (!record) return 0;
  const isSize = sizeId != null && sizeId !== "";
  if (!record.stockBase) return Number(record.qty) || 0;
  const moves = await _stockMovesForItem(isSize ? record.itemId : record.id);
  return stockFromMoves(
    record,
    moves.filter((move) =>
      isSize ? String(move.sizeId) === String(sizeId) : move.sizeId == null || move.sizeId === "",
    ),
  );
}

/** Quantities for many records at once: `forItem(item)` and `forSize(size)`. */
export async function loadStockQuantities() {
  const byItem = new Map();
  for (const move of await dbAll("stock_moves")) {
    const key = String(move.itemId) + "|" + (move.sizeId == null || move.sizeId === "" ? "" : move.sizeId);
    if (!byItem.has(key)) byItem.set(key, []);
    byItem.get(key).push(move);
  }
  return {
    forItem: (item) => stockFromMoves(item, byItem.get(item.id + "|") || []),
    forSize: (size) => stockFromMoves(size, byItem.get(size.itemId + "|" + size.id) || []),
  };
}

/** A footwear item's own size records, whatever else shares its code. */
export function sizesOfItem(item, sizes) {
  return sizes
    .filter((size) => String(size.itemId) === String(item.id))
    .sort((a, b) => Number(a.size) - Number(b.size));
}

export async function displayStockQty(item) {
  if (!item || !item.isShoe) return readableStockQty(item);
  const sizes = sizesOfItem(item, await dbAll("shoe_sizes"));
  const quantities = await Promise.all(sizes.map((size) => readableStockQty(size, size.id)));
  return quantities.reduce((total, quantity) => total + quantity, 0);
}
