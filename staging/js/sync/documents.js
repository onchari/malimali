// Compares versions and writes cloud documents.

import { _hlcCompare } from "../db/sync-clock.js?build=51b86018488d";
import { SYNC_SERVER_FIELD, fbDb } from "./state.js?build=51b86018488d";
import { _attachStableForeignIds } from "./identity.js?build=51b86018488d";
import { _hasServerCursor, _syncHlcOf } from "./meta.js?build=51b86018488d";
import { sanitiseForFirestore } from "./record-sync.js?build=51b86018488d";
import { _restoreUnresolvedRefs, _mergeSharedParts } from "./apply-remote.js?build=51b86018488d";

export function _remoteTimestamp(record) {
  const v =
    record &&
    (record._syncUpdatedAt ||
      record.updatedAt ||
      record.createdAt ||
      record.date);
  const t = v ? Date.parse(v) : 0;
  return Number.isFinite(t) ? t : 0;
}

export function _compareSyncVersion(a, b) {
  const hlcDelta = _hlcCompare(_syncHlcOf(a), _syncHlcOf(b));
  if (hlcDelta !== 0) return hlcDelta;
  const at = _remoteTimestamp(a),
    bt = _remoteTimestamp(b);
  if (at !== bt) return at - bt;
  const ac = String((a && a._syncClient) || ""),
    bc = String((b && b._syncClient) || "");
  return ac < bc ? -1 : ac > bc ? 1 : 0;
}

/**
 * Write several documents in one transaction. Each one is written only if it
 * is newer than the cloud copy; otherwise the cloud copy is returned so it can
 * be applied locally.
 */
export async function _writeSyncDocumentsIfNewer(writes, runTransaction) {
  return runTransaction(fbDb, async (transaction) => {
    const snapshots = await Promise.all(writes.map((w) => transaction.get(w.ref)));
    return writes.map((write, i) => {
      const remoteRecord = snapshots[i].exists() ? snapshots[i].data() : null;
      if (remoteRecord && _compareSyncVersion(write.payload, remoteRecord) < 0) {
        return { uploaded: false, remoteRecord };
      }
      // Never overwrite a newer stock count or day closing made on another phone.
      if (remoteRecord && write.store) _mergeSharedParts(write.store, remoteRecord, write.payload);
      transaction.set(write.ref, write.payload);
      return { uploaded: true, remoteRecord: null };
    });
  });
}

/** Build the Firestore payload for a queue entry (without changing the entry). */
export async function _uploadPayloadFor(q) {
  const queuedPayload = q.payload || {
    fbId: q.recordKey,
    _syncDeleted: q.operation === "delete",
  };
  if (q.operation !== "delete") {
    await _attachStableForeignIds(q.collection, queuedPayload);
    q.payload = queuedPayload;
  }
  const payload = sanitiseForFirestore(_restoreUnresolvedRefs({ ...queuedPayload }));
  if (_hasServerCursor()) payload[SYNC_SERVER_FIELD] = window._fbImports.serverTimestamp();
  return payload;
}

/**
 * A record as compared with its cloud copy. A counted quantity is worked out on
 * each phone from the stock movements, so it is not a difference.
 */
export function _syncValue(record) {
  const own = record?.stockBase ? ["id", "qtyCache", "qty"] : ["id", "qtyCache"];
  return JSON.stringify(
    Object.keys(record || {})
      .filter((key) => !own.includes(key))
      .sort()
      .reduce((out, key) => {
        out[key] = record[key];
        return out;
      }, {}),
  );
}

export function _localDataValue(record) {
  const syncMetadata = new Set([
    "_syncVersion",
    "_syncMutationId",
    "_syncUpdatedAt",
    "_syncClient",
    "_syncDeleted",
    "_hlc",
  ]);
  return JSON.stringify(
    Object.keys(record || {})
      .filter((key) => key !== "id" && !syncMetadata.has(key))
      .sort()
      .reduce((out, key) => {
        out[key] = record[key];
        return out;
      }, {}),
  );
}
