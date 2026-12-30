// Read, add, update and delete records. Every ordinary write goes through here.

import { STORES, _SYNCABLE_STORES } from "../core/config.js?build=51b86018488d";
import { _dbReady, db, keptInMemory, storeVersion } from "./connection.js?build=51b86018488d";
import {
  _syncClient,
  _syncClock,
  _syncUuid,
  setSyncClock,
} from "./sync-clock.js?build=51b86018488d";
import {
  _prepareSyncRecord,
  _queueRecord,
  _syncIdentity,
  _syncOutboxEnabled,
} from "./outbox.js?build=51b86018488d";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=51b86018488d";
import { _stockMovesForItem } from "../inventory/stock-ledger.js?build=51b86018488d";
import { getFirebaseEnv } from "../core/app-environment.js?build=51b86018488d";
import { stableWishFbId } from "../sync/identity.js?build=51b86018488d";
import { _notifySyncLocalChange } from "../sync/notify.js?build=51b86018488d";
import { _localDataValue } from "../sync/documents.js?build=51b86018488d";
import { _queueSync } from "../sync/queue.js?build=51b86018488d";
import { scheduleSync } from "../sync/scheduler.js?build=51b86018488d";
import { _appDbReady } from "../app/bootstrap.js?build=51b86018488d";

export function _writeLocal(
  store,
  operation,
  data,
  id,
  skipQueue = false,
  skipNoopCheck = false,
  forceQueue = false,
  quiet = false,
) {
  if (
    !forceQueue &&
    !skipNoopCheck &&
    operation === "put" &&
    data &&
    data.id != null &&
    _SYNCABLE_STORES.includes(store)
  ) {
    return dbGet(store, data.id).then((existing) => {
      const unchanged =
        existing && _localDataValue(existing) === _localDataValue(data);
      return _writeLocal(store, operation, data, id, unchanged, true);
    });
  }
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    try {
      const hasQueueStores =
        db.objectStoreNames.contains("sync_queue") &&
        db.objectStoreNames.contains("sync_meta");
      const development =
        typeof getFirebaseEnv === "function" &&
        getFirebaseEnv() === "development";
      if (
        forceQueue &&
        (development ||
          skipQueue ||
          !hasQueueStores ||
          !_SYNCABLE_STORES.includes(store))
      ) {
        reject(
          new Error(
            development
              ? "Cannot queue cloud sync mutations in Development"
              : "Cannot force sync without the durable outbox",
          ),
        );
        return;
      }
      const syncable =
        !skipQueue &&
        _SYNCABLE_STORES.includes(store) &&
        _syncOutboxEnabled() &&
        (_appDbReady || forceQueue);
      const txStores = syncable ? [store, "sync_queue", "sync_meta"] : [store];
      const tx = db.transaction(txStores, "readwrite");
      const os = tx.objectStore(store);
      const isDelete = operation === "delete";
      let request;
      if (isDelete) {
        request = os.get(id);
      } else {
        if (syncable) _prepareSyncRecord(store, data);
        request = operation === "add" ? os.add(data) : os.put(data);
      }
      let result;
      request.onsuccess = (e) => {
        result = isDelete ? e.target.result : e.target.result;
        if (operation === "add" && data && data.id == null) data.id = result;
        if (!syncable || quiet) {
          if (isDelete) os.delete(id);
          return;
        }
        const metaReq = tx.objectStore("sync_meta").get("state");
        metaReq.onsuccess = (me) => {
          const meta = me.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
          setSyncClock(clock);
          const now = new Date().toISOString();
          if (isDelete && !result) {
            os.delete(id);
            return;
          }
          const record = isDelete ? result : data;
          if (isDelete) {
            if (!record || !record.fbId) {
              const stableId =
                store === "wishlist" && typeof stableWishFbId === "function"
                  ? stableWishFbId(record)
                  : _syncIdentity(store, record);
              if (record && stableId) record.fbId = String(stableId);
            }
            record._syncMutationId = _syncUuid();
            os.delete(id);
          } else {
            record._syncMutationId = _syncUuid();
            record._syncVersion = clock;
            record._syncClient = _syncClient();
            record._syncUpdatedAt = now;
            record._syncDeleted = false;
          }
          const entry = _queueRecord(store, record, isDelete ? "delete" : "upsert", clock, now);
          if (!isDelete) {
            // The local copy needs the same time, or an older change could replace it.
            record._hlc = entry.payload._hlc;
            tx.objectStore(store).put(record);
          }
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          tx.objectStore("sync_queue").add(entry);
        };
      };
      tx.onerror = (e) => reject(e.target.error || tx.error);
      tx.onabort = (e) =>
        reject(
          e.target.error ||
            tx.error ||
            new Error("IndexedDB transaction aborted"),
        );
      tx.oncomplete = () => {
        if (!isDelete && result === undefined) result = data && data.id;
        if (!quiet) _notifySyncLocalChange(store);
        resolve(isDelete ? undefined : result);
      };
    } catch (e) {
      reject(e);
    }
  });
}
const inMemory = new Map(); // store -> { version, handle, rows: a promise }

/**
 * Every record of a store. Sales and stock movements are read from the database
 * once and kept until one of them changes. Each caller gets its own copies, so
 * changing one never changes what the next caller sees.
 */
export async function dbAll(store) {
  if (!keptInMemory(store)) return readAll(store);
  const version = storeVersion(store);
  let kept = inMemory.get(store);
  if (!kept || kept.version !== version || kept.handle !== db) {
    const fresh = { version, handle: db, rows: readAll(store), list: null };
    kept = fresh;
    inMemory.set(store, fresh);
    fresh.rows.then((list) => (fresh.list = list)).catch(() => inMemory.delete(store));
  }
  return (await kept.rows).map((row) => ({ ...row }));
}

/**
 * After commit() saved something: put just those records in the copy in memory,
 * so one more sale does not mean reading them all again. `before` is the store's
 * version when that transaction started; anything else in between means no.
 */
export function updateMemory(store, before, saved, removed) {
  const kept = inMemory.get(store);
  // The transaction itself counts twice: when it starts and when it is done.
  if (!kept?.list || kept.handle !== db || kept.version !== before || storeVersion(store) !== before + 2) return;
  const gone = new Set(removed.map((record) => record.id));
  const list = gone.size ? kept.list.filter((row) => !gone.has(row.id)) : [...kept.list];
  for (const record of saved) {
    // The database keeps them in the order of their IDs.
    let at = list.length;
    while (at > 0 && list[at - 1].id > record.id) at -= 1;
    if (at > 0 && list[at - 1].id === record.id) list[at - 1] = structuredClone(record);
    else list.splice(at, 0, structuredClone(record));
  }
  inMemory.set(store, { version: storeVersion(store), handle: db, rows: Promise.resolve(list), list });
}

function readAll(store) {
  return new Promise((res, rej) => {
    if (!_dbReady(rej)) return;
    // Guard: return [] for stores that don't exist yet (e.g. new stores not yet migrated)
    if (!db.objectStoreNames.contains(store)) {
      res([]);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).getAll().onsuccess = (e) =>
        res(e.target.result || []);
      tx.onerror = (e) => rej(e.target.error);
    } catch (e) {
      rej(e);
    }
  });
}
export function dbGet(store, id) {
  return new Promise((res, rej) => {
    if (!_dbReady(rej)) return;
    if (!db.objectStoreNames.contains(store)) {
      res(undefined);
      return;
    }
    try {
      const tx = db.transaction(store, "readonly");
      tx.objectStore(store).get(id).onsuccess = (e) => res(e.target.result);
      tx.onerror = (e) => rej(e.target.error);
    } catch (e) {
      rej(e);
    }
  });
}
export function dbAdd(store, data) {
  return _writeLocal(store, "add", data);
}
export function dbPut(store, data) {
  return _writeLocal(store, "put", data);
}
export function dbDelete(store, id) {
  return _writeLocal(store, "delete", null, id);
}

// For the sync engine's own writes, such as saving a download: these must not be
// uploaded again. Said per write, because people keep selling while it works.
export const quietAdd = (store, data) => _writeLocal(store, "add", data, undefined, false, true, false, true);
export const quietPut = (store, data) => _writeLocal(store, "put", data, undefined, false, true, false, true);
export const quietDelete = (store, id) => _writeLocal(store, "delete", null, id, false, true, false, true);

export async function cascadeDeleteRecord(store, id, record = null) {
  if (!db.objectStoreNames.contains(store)) return;
  const localRecord = record || (await dbGet(store, id));
  if (!localRecord) return;
  if (store === "items") {
    const moves = await _stockMovesForItem(localRecord.id);
    if (moves.length)
      throw new Error(
        "This item has stock-movement history and cannot be deleted. Keep it in inventory and set its quantity to zero instead.",
      );
  } else if (store === "shoe_sizes" && localRecord.itemId != null) {
    const moves = await _stockMovesForItem(localRecord.itemId);
    if (moves.some((move) => String(move.sizeId) === String(localRecord.id)))
      throw new Error(
        "This shoe size has stock-movement history and cannot be deleted. Keep the size with zero stock instead.",
      );
  }
  const fbKey =
    localRecord.fbId ||
    (store === "wishlist" && typeof stableWishFbId === "function"
      ? stableWishFbId(localRecord)
      : _syncIdentity(store, localRecord));
  if (fbKey) {
    const synced = { ...localRecord, fbId: String(fbKey) };
    if (store === "wishlist" && !localRecord.fbId) {
      synced.fbId = stableWishFbId(synced);
      await dbPut(store, synced);
    }
    await _queueSync(store, synced, "delete");
  }
  await dbDelete(store, id);
  scheduleSync(50);
}

// ── Standard 1: DB class - wraps IndexedDB, single place for DB access
export class DB {
  static all(store) {
    return dbAll(store);
  }
  static get(store, id) {
    return dbGet(store, id);
  }
  static add(store, data) {
    return dbAdd(store, data);
  }
  static put(store, data) {
    return dbPut(store, data);
  }
  static del(store, id) {
    return dbDelete(store, id);
  }

  // Convenience: all items with shoe enrichment
  static async items() {
    const items = await dbAll(STORES.ITEMS);
    await enrichShoeItems(items);
    return items;
  }

  // Convenience: sales for a given business date
  static async salesForDay(businessDate) {
    const all = await dbAll(STORES.SALES);
    return all.filter(
      (s) => (s.businessDate || s.business_date) === businessDate,
    );
  }

  // Convenience: clear all stores atomically (used by resetAllData)
  static async clearAll(storeNames) {
    return new Promise((res, rej) => {
      const valid = storeNames.filter((s) => db.objectStoreNames.contains(s));
      if (!valid.length) {
        res();
        return;
      }
      const tx = db.transaction(valid, "readwrite");
      tx.onerror = (e) => rej(e.target.error);
      tx.oncomplete = () => res();
      valid.forEach((s) => tx.objectStore(s).clear());
    });
  }
}
