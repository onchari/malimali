// In-memory index used while applying downloads.

import { db } from "../db/connection.js?build=39bb78c9011d";
import { dbAll, quietAdd, quietDelete, quietPut } from "../db/store.js?build=39bb78c9011d";

/**
 * In-memory lookup tables used while a pull or listener batch is applied, so
 * matching an incoming record doesn't re-read a whole IndexedDB store.
 * Active only inside `_withPullIndex`; everything falls back to dbAll otherwise.
 */
let _pullIndex = null;

class _SyncStoreIndex {
  constructor(rows) {
    this.byId = new Map();
    this.keyMaps = new Map(); // name -> { fn, map: Map<key, row[]> }
    for (const row of rows) this.byId.set(String(row.id), row);
  }
  all() {
    return Array.from(this.byId.values());
  }
  _mapFor(name, fn) {
    let entry = this.keyMaps.get(name);
    if (!entry) {
      entry = { fn, map: new Map() };
      for (const row of this.byId.values()) this._addKey(entry, row);
      this.keyMaps.set(name, entry);
    }
    return entry.map;
  }
  _addKey(entry, row) {
    const key = entry.fn(row);
    if (key === undefined || key === null || key === "") return;
    const list = entry.map.get(key);
    if (list) list.push(row);
    else entry.map.set(key, [row]);
  }
  find(name, fn, key) {
    if (key === undefined || key === null || key === "") return [];
    return this._mapFor(name, fn).get(key) || [];
  }
  put(row) {
    this.remove(row.id);
    this.byId.set(String(row.id), row);
    for (const entry of this.keyMaps.values()) this._addKey(entry, row);
  }
  remove(id) {
    const old = this.byId.get(String(id));
    if (!old) return;
    this.byId.delete(String(id));
    for (const entry of this.keyMaps.values()) {
      const key = entry.fn(old);
      const list = entry.map.get(key);
      if (!list) continue;
      const next = list.filter((row) => String(row.id) !== String(id));
      if (next.length) entry.map.set(key, next);
      else entry.map.delete(key);
    }
  }
}

export async function _withPullIndex(fn) {
  if (_pullIndex) return fn(); // nested: reuse the outer index
  _pullIndex = { stores: new Map(), queue: null };
  try {
    return await fn();
  } finally {
    _pullIndex = null;
  }
}

export async function _indexFor(store) {
  if (!_pullIndex) return null;
  let index = _pullIndex.stores.get(store);
  if (!index) {
    index = new _SyncStoreIndex(await dbAll(store));
    _pullIndex.stores.set(store, index);
  }
  return index;
}

function _indexPut(store, row) {
  const index = _pullIndex && _pullIndex.stores.get(store);
  if (index && row && row.id != null) index.put(row);
}

function _indexRemove(store, id) {
  const index = _pullIndex && _pullIndex.stores.get(store);
  if (index) index.remove(id);
}

export function _indexDrop(store) {
  if (_pullIndex) _pullIndex.stores.delete(store);
}

/** Pending outbox entries grouped by "collection|recordKey" (cached during a pull). */
export async function _queueEntriesFor(store, recordKey) {
  if (!db.objectStoreNames.contains("sync_queue")) return [];
  const key = store + "|" + String(recordKey);
  if (_pullIndex) {
    if (!_pullIndex.queue) {
      _pullIndex.queue = new Map();
      for (const entry of await dbAll("sync_queue")) {
        const k = entry.collection + "|" + String(entry.recordKey);
        if (!_pullIndex.queue.has(k)) _pullIndex.queue.set(k, []);
        _pullIndex.queue.get(k).push(entry);
      }
    }
    return _pullIndex.queue.get(key) || [];
  }
  return (await dbAll("sync_queue")).filter(
    (entry) => entry.collection === store && entry.recordKey === String(recordKey),
  );
}

export function _forgetQueueEntry(store, recordKey, entryId) {
  if (!_pullIndex || !_pullIndex.queue) return;
  const key = store + "|" + String(recordKey);
  const list = (_pullIndex.queue.get(key) || []).filter((e) => e.id !== entryId);
  if (list.length) _pullIndex.queue.set(key, list);
  else _pullIndex.queue.delete(key);
}

export async function _localPut(store, record) {
  await quietPut(store, record);
  _indexPut(store, record);
}

export async function _localAdd(store, record) {
  const localId = await quietAdd(store, record);
  _indexPut(store, { ...record, id: localId });
  return localId;
}

export async function _localDelete(store, id) {
  await quietDelete(store, id);
  _indexRemove(store, id);
}
