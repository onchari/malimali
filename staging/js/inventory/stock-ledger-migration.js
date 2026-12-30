// One-time upgrade to counted stock (stockBase), and repair of older records.

import { db } from "../db/connection.js?build=f2f2b6aaa7da";
import { _nextHlc } from "../db/sync-clock.js?build=f2f2b6aaa7da";
import { dbAll, dbGet, dbPut, quietPut } from "../db/store.js?build=f2f2b6aaa7da";
import { commit } from "../db/commit.js?build=f2f2b6aaa7da";
import { legacyStockBase, recordStockAudit } from "./stock-ledger.js?build=f2f2b6aaa7da";
import { _itemNaturalKey } from "../sync/identity.js?build=f2f2b6aaa7da";

const DONE_KEY = "stock_base_v2";

/** One shoe code is one product: older versions made a second one per size set. */
export async function mergeDuplicateFootwear() {
  const groups = new Map();
  for (const item of await dbAll("items")) {
    const code = String(item.code || "").trim().toLowerCase();
    if (!item.isShoe || !code || item.archived) continue;
    if (!groups.has(code)) groups.set(code, []);
    groups.get(code).push(item);
  }
  let merged = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => String(a.fbId || a.id).localeCompare(String(b.fbId || b.id)));
    await commit(["items", "shoe_sizes", "stock_moves", "sales", "wishlist"], async (t) => {
      const [keep, ...extra] = group;
      const ids = new Set(extra.map((item) => String(item.id)));
      for (const [store, field] of [
        ["shoe_sizes", "itemId"],
        ["stock_moves", "itemId"],
        ["sales", "itemId"],
        ["wishlist", "stockedItemId"],
      ])
        for (const record of await t.all(store))
          if (ids.has(String(record[field]))) {
            record[field] = store === "stock_moves" ? String(keep.id) : keep.id;
            await t.put(store, record);
          }
      const sizes = (await t.all("shoe_sizes")).filter((size) => String(size.itemId) === String(keep.id));
      keep.sizeSet = sizes.map((size) => size.size).sort((a, b) => a - b).join(",");
      keep.dedupKey = _itemNaturalKey({ ...keep, dedupKey: "" });
      await t.sumSizes(keep);
      for (const item of extra) {
        item.archived = true;
        item.mergedInto = keep.id;
        item.qty = item.qtyCache = 0;
        await t.put("items", item);
      }
    });
    merged += group.length - 1;
  }
  return merged;
}

export async function runStockLedgerMigrationCutover() {
  if (!db) throw new Error("Database is not ready yet");
  const first = !(await dbGet("sync_meta", DONE_KEY));
  const summary = { items: 0, sizes: 0, footwearMerged: 0 };

  // Worked out the same way on every phone, so there is nothing to upload.
  for (const [store, field] of [["items", "items"], ["shoe_sizes", "sizes"]])
    for (const record of await dbAll(store)) {
      if (record.stockBase) continue;
      record.stockBase = record._syncUpdatedAt
        ? legacyStockBase(record)
        : { qty: Number(record.qty) || 0, at: _nextHlc(), legacy: true };
      record.qty = record.qtyCache = record.stockBase.qty;
      await quietPut(store, record);
      summary[field] += 1;
    }
  summary.footwearMerged = await mergeDuplicateFootwear();
  if (!first && !Object.values(summary).some(Boolean)) return summary;
  await dbPut("sync_meta", { key: DONE_KEY, at: new Date().toISOString(), ...summary });
  await recordStockAudit("stock_base_upgrade", summary);
  return summary;
}
