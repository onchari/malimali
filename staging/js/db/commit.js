// One transaction for a change that touches several records: stock, sales,
// money and their sync entries are saved together or not at all.

import { db, keptInMemory, storeVersion } from "./connection.js?build=01bb3a137a77";
import { updateMemory } from "./store.js?build=01bb3a137a77";
import {
  _nextHlc,
  _syncClient,
  _syncClock,
  _syncUuid,
  setSyncClock,
} from "./sync-clock.js?build=01bb3a137a77";
import {
  _prepareSyncRecord,
  _queueRecord,
  _syncIdentity,
  _syncOutboxEnabled,
} from "./outbox.js?build=01bb3a137a77";
import { noteFieldChanges } from "./shared-parts.js?build=01bb3a137a77";
import { _SYNCABLE_STORES } from "../core/config.js?build=01bb3a137a77";
import { _stockMoveItemKeys, stockFromMoves } from "../inventory/stock-ledger.js?build=01bb3a137a77";
import { putBack, stockWorth, takeOut } from "../inventory/stock-worth.js?build=01bb3a137a77";
import { _notifySyncLocalChange } from "../sync/notify.js?build=01bb3a137a77";
import { scheduleSync } from "../sync/scheduler.js?build=01bb3a137a77";
import { _appDbReady } from "../app/bootstrap.js?build=01bb3a137a77";

export const STOCK_STORES = ["items", "shoe_sizes", "stock_moves"];

function ask(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Database read failed"));
  });
}

const BOOKKEEPING = /^(_|updatedAt$|updatedBy$|fieldTimes|timesFor$)/;
const contentOf = (record) =>
  JSON.stringify(Object.entries(record).filter(([key, value]) => value !== undefined && !BOOKKEEPING.test(key)).sort(([a], [b]) => (a < b ? -1 : 1)));
const sameContent = (a, b) => contentOf(a) === contentOf(b);

/**
 * Run `work(t)` inside one IndexedDB transaction. Inside `work`, wait only for
 * the helpers on `t`: waiting for anything else ends the transaction early.
 * An error thrown by `work` cancels every write.
 */
export async function commit(stores, work) {
  if (!db) throw new Error("Database not ready");
  const syncable = _appDbReady && _syncOutboxEnabled();
  const names = [...new Set(stores)].filter((name) => db.objectStoreNames.contains(name));
  if (syncable) names.push("sync_queue", "sync_meta");
  const versions = new Map(names.filter(keptInMemory).map((store) => [store, storeVersion(store)]));
  const tx = db.transaction(names, "readwrite");
  const finished = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error("The change was not saved"));
  });
  finished.catch(() => {});

  const saved = new Map(); // "store|id" -> { store, record }
  const removed = [];

  const t = {
    has: (store) => names.includes(store),
    get: (store, id) => ask(tx.objectStore(store).get(id)),
    all: (store) => ask(tx.objectStore(store).getAll()),
    async add(store, record) {
      if (_SYNCABLE_STORES.includes(store)) _prepareSyncRecord(store, record);
      // The ID comes from the code, and an archived or renamed item may still have it.
      if (
        ["items", "shoe_sizes", "customers"].includes(store) &&
        (await ask(tx.objectStore(store).getAll())).some((other) => other.fbId === record.fbId)
      )
        record.fbId += "_" + _syncUuid().replace(/-/g, "").slice(0, 8);
      const id = await ask(tx.objectStore(store).add(record));
      if (record.id == null) record.id = id;
      saved.set(store + "|" + record.id, { store, record });
      return record;
    },
    async put(store, record) {
      const before = record.id == null ? null : await t.get(store, record.id);
      // Saved without a change, such as a form closed with Save: nothing to upload.
      if (before?._syncMutationId && !saved.has(store + "|" + record.id) && sameContent(before, record)) return record;
      noteFieldChanges(store, before, record);
      await ask(tx.objectStore(store).put(record));
      saved.set(store + "|" + record.id, { store, record });
      return record;
    },
    /**
     * Save a quantity on this phone only. Other phones work it out from the
     * movements. Uploading the whole item for it would undo a price or name
     * that someone changed elsewhere in the meantime.
     */
    async keepQty(store, record) {
      if (saved.has(store + "|" + record.id)) return t.put(store, record);
      await ask(tx.objectStore(store).put(record));
      return record;
    },
    async remove(store, record) {
      await ask(tx.objectStore(store).delete(record.id));
      saved.delete(store + "|" + record.id);
      removed.push({ store, record });
    },
    async movesFor(itemId) {
      const index = tx.objectStore("stock_moves").index("idx_item_id");
      const byId = new Map();
      for (const key of _stockMoveItemKeys(itemId))
        for (const move of await ask(index.getAll(key))) byId.set(String(move.id), move);
      return [...byId.values()];
    },

    /** An item's or a size's own movements, and what its pieces are worth. */
    async worth(item, size = null) {
      const target = size || item;
      const moves = (await t.movesFor(item.id)).filter((move) =>
        size ? String(move.sizeId) === String(size.id) : move.sizeId == null || move.sizeId === "",
      );
      const itemCost = item.buyPrice ?? item.buy ?? item.defaultBuy;
      return { moves, itemCost, unit: target.buyPrice ?? target.buy ?? itemCost, now: stockWorth(target, moves, itemCost) };
    },

    async addMove({ item, size, id = "mv_" + _syncUuid(), reason, refId = null, actor, ...rest }) {
      const now = new Date().toISOString();
      const move = {
        id,
        itemId: String(item.id),
        sizeId: size ? String(size.id) : null,
        reason: String(reason || "adjust"),
        refId: refId == null ? null : String(refId),
        actor: String(actor || _syncClient()),
        source: "app",
        createdAt: now,
        at: _nextHlc(),
        _hlc: _nextHlc(),
        _serverUpdatedAt: now,
        fbId: id,
        ...rest,
      };
      if (!move.noCost) delete move.noCost;
      await t.put("stock_moves", move);
      return move;
    },

    /**
     * The only way stock changes. Records the movement, then works the quantity
     * out again from the item's own history, so a stale copy of the item held by
     * a screen or another tab can never overwrite the real count.
     * `worth` is what the pieces cost, when the caller knows it better than the
     * average: { value, noCost }, both without a sign.
     */
    async stock({ item, size = null, delta, reason, refId = null, moveId, actor, worth = null, extra = {}, allowNegative = false }) {
      const target = size || item;
      const store = size ? "shoe_sizes" : "items";
      const current = target.id == null ? null : await t.get(store, target.id);
      const counted = !!current?.stockBase;
      const { moves, unit } = await t.worth(item, size);
      target.stockBase = current?.stockBase || {
        qty: stockFromMoves(current || target, moves),
        at: _nextHlc(),
      };
      const now = stockWorth(target, moves, item.buyPrice ?? item.buy ?? item.defaultBuy);
      const change = Number(delta) || 0;
      const before = stockFromMoves(target, moves);
      if (change < 0 && before + change < 0 && !allowNegative)
        throw new Error("Only " + Math.max(0, before) + " in stock");
      let moved = { value: 0, noCost: 0 };
      if (change) {
        moved = worth || (change < 0 ? takeOut(now, -change, unit) : putBack(now, change, unit));
        const sign = Math.sign(change);
        const move = await t.addMove({
          item, size, reason, refId, actor,
          ...(moveId && { id: moveId }),
          delta: change,
          value: sign * moved.value || 0,
          noCost: sign * (moved.noCost || 0),
          ...extra,
        });
        const index = moves.findIndex((existing) => existing.id === move.id);
        if (index >= 0) moves[index] = move;
        else moves.push(move);
      }
      target.qty = target.qtyCache = stockFromMoves(target, moves);
      await (counted ? t.keepQty : t.put)(store, target);
      if (size) await t.sumSizes(item);
      return { before, after: target.qty, moved, now: stockWorth(target, moves, item.buyPrice ?? item.buy ?? item.defaultBuy) };
    },

    /** Set the counted quantity: earlier movements stop counting from here. */
    async count({ item, size = null, qty, reason = "count", actor, worth = null, extra = {} }) {
      const { before } = await t.stock({ item, size, delta: 0 });
      const target = size || item;
      const difference = Number(qty) - before;
      const { now, unit } = await t.worth(item, size);
      let value = now.value;
      let noCost = now.noCost;
      let moved = { value: 0, noCost: 0 };
      if (difference) {
        moved = worth || (difference < 0 ? takeOut(now, -difference, unit) : putBack(now, difference, unit));
        const sign = Math.sign(difference);
        value += sign * moved.value;
        noCost += sign * (moved.noCost || 0);
        await t.addMove({ item, size, reason, actor, delta: difference, value: sign * moved.value || 0, noCost: sign * (moved.noCost || 0), ...extra });
      }
      target.stockBase = { qty: Number(qty), at: _nextHlc(), value: Math.round(value * 100) / 100, noCost };
      target.qty = target.qtyCache = Number(qty);
      await t.put(size ? "shoe_sizes" : "items", target);
      if (size) await t.sumSizes(item);
      return { before, after: target.qty, moved };
    },

    /** Change what the pieces are worth, not how many there are. `learned` is value nobody had recorded. */
    async revalue({ item, size = null, value, noCost = 0, learned = 0, reason, actor }) {
      const { now } = await t.worth(item, size);
      const change = Math.round((value - now.value) * 100) / 100;
      if (!change && noCost === now.noCost) return null;
      return t.addMove({ item, size, reason, actor, delta: 0, value: change, noCost: noCost - now.noCost, ...(learned && { learned }) });
    },

    /** A footwear item's quantity is always the sum of its sizes. */
    async sumSizes(item) {
      const sizes = (await t.all("shoe_sizes")).filter(
        (record) => String(record.itemId) === String(item.id),
      );
      item.qty = item.qtyCache = sizes.reduce((sum, record) => sum + Number(record.qty || 0), 0);
      await t.keepQty("items", item);
    },
  };

  let result;
  try {
    result = await work(t);
    if (syncable && (saved.size || removed.length)) {
      const meta = (await ask(tx.objectStore("sync_meta").get("state"))) || { key: "state", clock: 0 };
      let clock = Math.max(Number(meta.clock) || 0, _syncClock);
      const now = new Date().toISOString();
      const stamp = (record) => {
        clock += 1;
        const timesKnown = record.fieldTimes && record.fieldTimesFor === (record._syncMutationId || "");
        record._syncMutationId = _syncUuid();
        if (timesKnown) record.fieldTimesFor = record._syncMutationId;
        record._syncVersion = clock;
        record._syncClient = _syncClient();
        record._syncUpdatedAt = now;
      };
      for (const { store, record } of removed) {
        if (!_SYNCABLE_STORES.includes(store)) continue;
        if (!record.fbId) record.fbId = _syncIdentity(store, record);
        if (!record.fbId) continue;
        stamp(record);
        tx.objectStore("sync_queue").add(_queueRecord(store, record, "delete", clock, now));
      }
      for (const { store, record } of saved.values()) {
        if (!_SYNCABLE_STORES.includes(store)) continue;
        _prepareSyncRecord(store, record);
        stamp(record);
        record._syncDeleted = false;
        const entry = _queueRecord(store, record, "upsert", clock, now);
        // The local copy needs the same time, or an older change could replace it.
        record._hlc = entry.payload._hlc;
        tx.objectStore(store).put(record);
        tx.objectStore("sync_queue").add(entry);
      }
      tx.objectStore("sync_meta").put({ ...meta, key: "state", clock, clientId: _syncClient(), updatedAt: now });
      setSyncClock(clock);
    }
  } catch (error) {
    try {
      tx.abort();
    } catch (_) {
      // Already aborted by the database.
    }
    throw error;
  }
  await finished;
  for (const [store, before] of versions) {
    const own = (entries) => entries.filter((entry) => entry.store === store).map((entry) => entry.record);
    updateMemory(store, before, own([...saved.values()]), own(removed));
  }
  for (const store of new Set([...saved.values(), ...removed].map((entry) => entry.store)))
    _notifySyncLocalChange(store);
  scheduleSync();
  return result;
}
