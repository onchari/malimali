// Makes sure two different records never share one cloud document.

import { dbAll, dbGet } from "../db/store.js?build=bd037c5a621a";
import { _syncUuid } from "../db/sync-clock.js?build=bd037c5a621a";
import { _compareSyncVersion } from "./documents.js?build=bd037c5a621a";
import { _indexDrop, _localPut } from "./pull-index.js?build=bd037c5a621a";
import { _queueSyncUnlocked } from "./queue.js?build=bd037c5a621a";
import { _itemNaturalKey, ownCustomerFbId } from "./identity.js?build=bd037c5a621a";

/** Records that name another record by its cloud ID. */
const LINKS = {
  items: [
    ["sales", "itemId", "itemFbId"],
    ["stock_moves", "itemId", "itemFbId"],
    ["shoe_sizes", "itemId", "itemFbId"],
    ["wishlist", "stockedItemId", "stockedItemFbId"],
  ],
  shoe_sizes: [["stock_moves", "sizeId", "sizeFbId"]],
  purchase_budgets: [["wishlist", "purchaseBudgetId", "purchaseBudgetFbId"]],
  customers: [], // Sales and payments name them by customerId.
};

const send = (store, record) =>
  _queueSyncUnlocked(store, { ...record, _syncMutationId: _syncUuid() });

/**
 * Same cloud ID, but not the same item: an item kept an old code's ID after its
 * code was changed or it was archived, and that code was then used again.
 * One item keeps its creation time whatever is edited.
 */
export function isDifferentItem(local, remote) {
  if (!local.createdAt || !remote.createdAt || local.createdAt === remote.createdAt) return false;
  return !!local.archived !== !!remote.archived || _itemNaturalKey(local) !== _itemNaturalKey(remote);
}

/** Up to version 2.5.1, "+254722..." and "254722..." got the same cloud ID and replaced each other. */
export const isDifferentCustomer = (local, remote) =>
  local.customerId != null && remote.customerId != null && String(local.customerId) !== String(remote.customerId);

/** Give a record its own cloud ID and upload it, with everything that names it. */
export async function giveOwnCloudId(store, record) {
  record.fbId = store === "customers" ? ownCustomerFbId(record.customerId) : record.fbId + "_" + _syncUuid().replace(/-/g, "").slice(0, 8);
  await _localPut(store, record);
  _indexDrop(store); // It is still filed under the old ID.
  await send(store, record);
  for (const [linked, field, fbField] of LINKS[store])
    for (const row of await dbAll(linked)) {
      if (row[field] == null || String(row[field]) !== String(record.id)) continue;
      row[fbField] = record.fbId;
      await _localPut(linked, row);
      await send(linked, row);
    }
}

/** Repair records on this phone that share an ID. The newest keeps it, as the cloud holds that one. */
export async function separateSharedCloudIds() {
  let fixed = 0;
  for (const store of Object.keys(LINKS)) {
    const owners = new Map();
    for (const record of await dbAll(store)) {
      if (!record.fbId) continue;
      if (!owners.has(record.fbId)) owners.set(record.fbId, []);
      owners.get(record.fbId).push(record);
    }
    for (const records of owners.values()) {
      if (records.length < 2) continue;
      records.sort((a, b) => _compareSyncVersion(b, a));
      for (const record of records.slice(1)) {
        await giveOwnCloudId(store, (await dbGet(store, record.id)) || record);
        fixed += 1;
      }
      await send(store, records[0]); // Make sure the cloud holds the one that keeps the ID.
    }
  }
  return fixed;
}
