// Removes duplicate sales and items.

import { recomputeDerivedQtyForItem } from "../inventory/stock-ledger.js?build=3d98d81207b7";
import { db } from "../db/connection.js?build=3d98d81207b7";
import {
  _syncUuid,
} from "../db/sync-clock.js?build=3d98d81207b7";
import { dbAll, dbDelete, dbPut, quietDelete } from "../db/store.js?build=3d98d81207b7";
import { _fbSlug, stableItemFbId } from "./identity.js?build=3d98d81207b7";
import { requestFirebaseBackgroundSync } from "./notify.js?build=3d98d81207b7";
import { _withSyncLock } from "./lock.js?build=3d98d81207b7";
import { _queueSyncUnlocked } from "./queue.js?build=3d98d81207b7";
import { _forgetDeletedSale, _isDeletedSaleRemote } from "./delete-markers.js?build=3d98d81207b7";
import { scheduleSync } from "./scheduler.js?build=3d98d81207b7";

export function _sameSaleTimestamp(left, right) {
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
export async function _deduplicateSalesUnlocked() {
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
    if (repairs.size) {
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return repairs.size;
}
export async function deduplicateSales() {
  return _withSyncLock(_deduplicateSalesUnlocked);
}
window.deduplicateSales = deduplicateSales;

/**
 * Merge duplicate local item records that share the same sync identity.
 * References are remapped so stock, sales and size records keep one canonical item.
 */
export async function _deduplicateItemsUnlocked({
  inferLegacyShoeSizeSets = true,
} = {}) {
    const all = (await dbAll("items")).filter((item) => !item.archived);
    const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
      ? await dbAll("shoe_sizes")
      : [];
    const itemsByCode = new Map();
    for (const item of all) {
      const code = String(item.code || "").trim().toLowerCase();
      if (!code) continue;
      if (!itemsByCode.has(code)) itemsByCode.set(code, []);
      itemsByCode.get(code).push(item);
    }
    const normalizeSizes = (value) =>
      [...new Set(
        String(value || "")
          .split(/[,;]/)
          .map((size) => size.trim().toLowerCase())
          .filter(Boolean),
      )].sort();
    const groups = new Map();
    for (const item of all) {
      const code = String(item.code || "").trim().toLowerCase();
      if (!code) continue;
      let variant;
      if (item.isShoe) {
        const dedupKey = String(item.dedupKey || "").trim().toLowerCase();
        const dedupPrefix = "shoe:" + code + ":";
        const dedupSizes = dedupKey.startsWith(dedupPrefix)
          ? normalizeSizes(dedupKey.slice(dedupPrefix.length))
          : [];
        let sizes = normalizeSizes(item.sizeSet);
        if (
          !sizes.length &&
          dedupSizes.length &&
          !dedupSizes.includes("no-size")
        ) {
          sizes = dedupSizes;
        }

        if (!sizes.length && inferLegacyShoeSizeSets) {
          let matchedSizes = shoeSizes.filter(
            (size) => String(size.itemId) === String(item.id),
          );
          if (
            !matchedSizes.length &&
            (itemsByCode.get(code) || []).length === 1
          ) {
            matchedSizes = shoeSizes.filter(
              (size) =>
                String(size.itemCode || "").trim().toLowerCase() === code,
            );
          }
          sizes = normalizeSizes(
            matchedSizes.map((size) => size.codeSize || size.size).join(","),
          );
        }

        variant = sizes.length
          ? "shoe:" + sizes.join(",")
          : "shoe:unknown:" + String(item.id);
      } else {
        variant =
          "std:" +
          (String(item.variant || item.size || "").trim().toLowerCase() ||
            "no-variant");
      }
      const logicalKey = code + "|" + variant;
      if (!groups.has(logicalKey)) groups.set(logicalKey, []);
      groups.get(logicalKey).push(item);
    }

    let repairs = 0;
    for (const items of groups.values()) {
      if (items.length < 2) continue;

      // Every phone must keep the same one, or each would delete the other's.
      // So choose by what never changes: the first added.
      const ordered = [...items].sort(
        (left, right) =>
          String(left.createdAt || "").localeCompare(String(right.createdAt || "")) ||
          String(left.fbId || "").localeCompare(String(right.fbId || "")),
      );
      const winner = ordered[0];
      // Two phones added the same item separately. Nobody knows whether the
      // counts overlap, so ask for a real count instead of guessing.
      if (
        !winner.isRecord &&
        ordered.some((item) => item.id !== winner.id && Number(item.qty) > 0)
      )
        winner.needsCount = true;
      const loserFbIds = ordered
        .slice(1)
        .map((item) => item.fbId)
        .filter(Boolean);

      // Keep the winner's existing cloud ID; only assign one if it has none.
      if (!winner.fbId) {
        const withId = ordered.find((item) => item.fbId);
        winner.fbId = withId ? withId.fbId : stableItemFbId(winner);
      }
      await dbPut("items", winner);

      for (const loser of ordered.slice(1)) {
        if (loser.id == null) continue;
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

        await quietDelete("items", loser.id);
        if (loser.fbId && loser.fbId !== winner.fbId) {
          await _queueSyncUnlocked("items", { fbId: loser.fbId }, "delete");
        }
        repairs++;
      }
      await recomputeDerivedQtyForItem(winner.id);

      if (db.objectStoreNames.contains("sync_queue")) {
        for (const entry of await dbAll("sync_queue")) {
          if (entry.collection !== "items") continue;
          if (
            (entry.operation || "upsert") !== "delete" &&
            loserFbIds.includes(String(entry.recordKey))
          ) {
            await dbDelete("sync_queue", entry.id);
          }
        }
      }

      await _queueSyncUnlocked("items", {
        ...winner,
        _syncMutationId: _syncUuid(),
      });
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return repairs;
}
export async function deduplicateItems() {
  return _withSyncLock(_deduplicateItemsUnlocked);
}
window.deduplicateItems = deduplicateItems;

