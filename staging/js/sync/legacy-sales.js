// Migrates stock movements from older sales.

import { db } from "../db/connection.js?build=39bb78c9011d";
import { dbAll, dbPut } from "../db/store.js?build=39bb78c9011d";
import { requestFirebaseBackgroundSync } from "./notify.js?build=39bb78c9011d";
import { _withSyncLock } from "./lock.js?build=39bb78c9011d";
import { _compareSyncVersion } from "./documents.js?build=39bb78c9011d";
import { _queueSyncUnlocked } from "./queue.js?build=39bb78c9011d";
import { scheduleSync } from "./scheduler.js?build=39bb78c9011d";

function _legacySaleMoveFbId(move, previousFbId) {
  const sourceClient = String(
    (move._hlc && move._hlc.clientId) || move._syncClient || "legacy",
  );
  return (
    "sm2_legacy_" +
    encodeURIComponent(
      JSON.stringify([
        sourceClient,
        String(previousFbId),
        String(move.saleFbId || ""),
        String(move.createdAt || ""),
        String(move.refId || ""),
      ]),
    )
  );
}

export async function _migrateLegacySaleStockMoves() {
  if (
    !db ||
    !db.objectStoreNames.contains("stock_moves") ||
    !db.objectStoreNames.contains("sync_queue") ||
    !db.objectStoreNames.contains("sync_meta")
  ) {
    return 0;
  }
  return _withSyncLock(async () => {
    let migratedCount = 0;
    const moves = await dbAll("stock_moves");
    for (const move of moves) {
      if (!["sale", "sale_edit", "void"].includes(move.reason)) continue;
      const markerFbId = move._legacyFbId
        ? String(move._legacyFbId)
        : "";
      const previousFbId = markerFbId || String(move.fbId || move.id || "");
      if (!previousFbId) continue;
      if (!markerFbId && previousFbId.startsWith("sm2_")) continue;

      const nextFbId = markerFbId
        ? String(move.fbId || "")
        : _legacySaleMoveFbId(move, previousFbId);
      if (!nextFbId || (!markerFbId && nextFbId === previousFbId)) continue;
      if (!markerFbId) {
        move._legacyFbId = previousFbId;
        move.fbId = nextFbId;
        await dbPut("stock_moves", move);
      }

      const tombstone = { ...move, fbId: previousFbId };
      delete tombstone._legacyFbId;
      await _queueSyncUnlocked("stock_moves", tombstone, "delete");

      const upload = { ...move };
      delete upload._legacyFbId;
      await _queueSyncUnlocked("stock_moves", upload, "upsert");

      const queue = await dbAll("sync_queue");
      const queuedUpload = queue
        .filter(
          (entry) =>
            entry.collection === "stock_moves" &&
            entry.recordKey === nextFbId &&
            entry.operation === "upsert",
        )
        .sort((left, right) =>
          _compareSyncVersion(right.payload || {}, left.payload || {}),
        )[0];
      if (queuedUpload && queuedUpload.payload) {
        Object.assign(move, queuedUpload.payload);
      }
      delete move._legacyFbId;
      await dbPut("stock_moves", move);
      migratedCount += 1;
    }

    if (migratedCount) {
      requestFirebaseBackgroundSync().catch((error) => {
        console.warn("[SYNC] background sync registration failed:", error);
      });
      scheduleSync(50);
    }
    return migratedCount;
  });
}
