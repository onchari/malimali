// Keep local records and their durable outbox mutation in one IndexedDB transaction.
function _writeLocal(
  store,
  operation,
  data,
  id,
  skipQueue = false,
  skipNoopCheck = false,
  forceQueue = false,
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
        if (!syncable || (_syncWriteContext > 0 && !forceQueue)) {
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
          _syncClock = clock;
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
            tx.objectStore(store).put(record);
          }
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          tx.objectStore("sync_queue").add(
            _queueRecord(
              store,
              record,
              isDelete ? "delete" : "upsert",
              clock,
              now,
            ),
          );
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
        _notifySyncLocalChange(store);
        resolve(isDelete ? undefined : result);
      };
    } catch (e) {
      reject(e);
    }
  });
}

function dbAdd(store, data) {
  return _writeLocal(store, "add", data);
}

function dbPut(store, data) {
  return _writeLocal(store, "put", data);
}

function dbDelete(store, id) {
  return _writeLocal(store, "delete", null, id);
}
