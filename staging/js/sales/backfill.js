// Links older sales to an item saved later with the same code.

import { dbAll, dbPut } from "../db/store.js?build=80e509788720";
import { fbSyncSale } from "../sync/record-sync.js?build=80e509788720";

/**
 * After a new item is saved, find every sale that shares the same itemCode
 * but hasn't been linked to this item's ID yet, and update them.
 * This makes itemCode the stable cross-system key — itemId is kept in sync.
 */
export async function _backfillSalesForItem(item) {
  if (!item || !item.code || !item.id) return 0;
  const allSales = await dbAll("sales");
  // Leave a sale alone when it already belongs to an item that still exists:
  // codes can be corrected or reused after an item is archived.
  const known = new Set((await dbAll("items")).map((other) => String(other.id)));
  const toFix = allSales.filter(
    (s) => s.itemCode === item.code && (s.itemId == null || !known.has(String(s.itemId))),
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
