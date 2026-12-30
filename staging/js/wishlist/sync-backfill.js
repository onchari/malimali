// Queues older wishlist records for sync.

import { db } from "../db/connection.js";
import { dbAll, dbGet, dbPut } from "../db/store.js";
import { getFirebaseEnv } from "../core/app-environment.js";
import { _queueSync } from "../sync/queue.js";

export async function backfillWishlistSyncOutbox() {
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
