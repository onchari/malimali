// Merges downloaded records into the local database.

import { giveOwnCloudId, isDifferentCustomer, isDifferentItem } from "./cloud-ids.js?build=d9bfc86dade7";
import { db } from "../db/connection.js?build=d9bfc86dade7";
import {
  _hlcCompare,
  _observeHlc,
  _syncClient,
  _syncClock,
  _syncUuid,
  setSyncClock,
} from "../db/sync-clock.js?build=d9bfc86dade7";
import { _syncNaturalKey } from "../db/outbox.js?build=d9bfc86dade7";
import { dbAll, dbDelete, dbGet, quietPut } from "../db/store.js?build=d9bfc86dade7";
import {
  recomputeDerivedQtyForItem,
  legacyStockBase,
} from "../inventory/stock-ledger.js?build=d9bfc86dade7";
import { SYNC_REF_STORES, SYNC_SERVER_FIELD } from "./state.js?build=d9bfc86dade7";
import { getFirebaseEnv } from "../core/app-environment.js?build=d9bfc86dade7";
import { stableWishFbId } from "./identity.js?build=d9bfc86dade7";
import {
  _forgetQueueEntry,
  _indexDrop,
  _indexFor,
  _localAdd,
  _localDelete,
  _localPut,
  _queueEntriesFor,
} from "./pull-index.js?build=d9bfc86dade7";
import { _syncHlcOf, _syncMetaGet, _syncMetaPut } from "./meta.js?build=d9bfc86dade7";
import { _withSyncLock } from "./lock.js?build=d9bfc86dade7";
import { _compareSyncVersion, _syncValue } from "./documents.js?build=d9bfc86dade7";
import { isFinalRecord, mergeFields, mergeSharedValue } from "../db/shared-parts.js?build=d9bfc86dade7";
import { _queueSyncUnlocked } from "./queue.js?build=d9bfc86dade7";
import { _sameSaleTimestamp } from "./deduplicate.js?build=d9bfc86dade7";
import { scheduleSync } from "./scheduler.js?build=d9bfc86dade7";

export async function _findLocalByFbId(store, fbId) {
  if (!fbId) return undefined;
  const index = await _indexFor(store);
  if (index) return index.find("fbId", (r) => String(r.fbId || ""), String(fbId))[0];
  return (await dbAll(store)).find((r) => String(r.fbId || "") === String(fbId));
}

export async function _findLocalForRemote(store, data, fbId) {
  const index = await _indexFor(store);
  const rows = index ? null : await dbAll(store);
  const findBy = (name, keyFn, key) =>
    index
      ? index.find(name, keyFn, key)
      : rows.filter((row) => key !== "" && key != null && keyFn(row) === key);

  const docId = String(fbId || data.fbId || "");
  // Deleted records keep only sync fields (no date, code, etc.), so they
  // can only be matched by document ID. Sales tombstones used to never match.
  if (data._syncDeleted) {
    const matches = findBy("fbId", (r) => String(r.fbId || ""), docId);
    return matches[0];
  }
  if (data.dedupKey) {
    const byNaturalKey = findBy("dedupKey", (r) => String(r.dedupKey || ""), String(data.dedupKey)).find(
      (r) =>
        !["items", "shoe_sizes"].includes(store) ||
        !r.fbId ||
        r.fbId === docId ||
        // The same size of the same shoe. Two items that only share a code are
        // stored apart: one may be archived, and real duplicates are merged later.
        (store === "shoe_sizes" && String(r.itemId) === String(data.itemId)),
    );
    if (byNaturalKey) return byNaturalKey;
  }
  if (docId) {
    const byFb = findBy("fbId", (r) => String(r.fbId || ""), docId).find(
      (r) => store !== "sales" || _sameSaleTimestamp(r, data),
    );
    if (byFb) return byFb;
  }
  if (store === "items" && data.code) {
    const variantOf = (r) =>
      r.isShoe ? "shoe" : String(r.variant || r.size || "").trim().toLowerCase() || "std";
    const keyOf = (r) => String(r.code || "").trim().toLowerCase() + "|" + variantOf(r);
    // Only adopt a local item that isn't in the cloud yet. An item that already
    // has a different cloud ID is a separate document: it is stored separately
    // and merged by the duplicate repair, which also marks the extra copy deleted
    // in the cloud, so every device converges on the same item.
    return findBy("codeVariant", keyOf, keyOf(data)).find((r) => !r.fbId || r.fbId === docId);
  }
  if (store === "shoe_sizes" && data.codeSize)
    return findBy("codeSize", (r) => r.codeSize || "", data.codeSize).find(
      (r) => !r.fbId || r.fbId === docId,
    );
  if (store === "business_days") {
    const date = data.businessDate || data.business_date;
    if (date)
      return findBy("businessDate", (r) => r.businessDate || r.business_date || "", date)[0];
  }
  if (store === "wishlist" && typeof stableWishFbId === "function") {
    // Older wishlist documents may use a different Firestore id. Match them
    // by the stable fields so the local record adopts that cloud identity.
    const keyOf = (r) => stableWishFbId({ ...r, fbId: "" });
    return findBy("wishStable", keyOf, keyOf(data))[0];
  }
  if (store === "customers" && data.customerId != null)
    return findBy("customerId", (r) => String(r.customerId ?? ""), String(data.customerId))[0];
  if (store === "customer_txns") {
    const keyOf = (row) =>
      JSON.stringify([
        row.customerId ?? null,
        row.type ?? null,
        Number(row.amount || 0),
        Number(row.qty || 0),
        Number(row.unitPrice || 0),
        Number(row.totalValue || 0),
        row.itemName || "",
        row.paymentMethod || "",
        row.note || "",
        row.date ?? null,
        row.createdAt ?? null,
      ]);
    return findBy("txnSignature", keyOf, keyOf(data))[0];
  }
  return undefined;
}

export async function _hasPendingSync(store, fbId) {
  return (await _queueEntriesFor(store, fbId)).some(
    (x) => x.status !== "done" && x.operation !== "noop",
  );
}

async function _hasNewerPendingSync(store, fbId, remote) {
  const remoteHlc = _syncHlcOf(remote);
  return (await _queueEntriesFor(store, fbId)).some((entry) => {
    if (entry.status === "done" || entry.operation === "noop") return false;
    return _hlcCompare(_syncHlcOf(entry.payload || {}), remoteHlc) >= 0;
  });
}

async function _acknowledgeMatchingQueue(store, fbId, remote) {
  for (const entry of await _queueEntriesFor(store, fbId)) {
    if (entry.operation !== "upsert") continue;
    if (_syncValue(entry.payload || {}) === _syncValue(remote)) {
      await dbDelete("sync_queue", entry.id);
      _forgetQueueEntry(store, fbId, entry.id);
    }
  }
}

export async function _recomputeRemoteStockMoveQty(moves) {
  if (!Array.isArray(moves) || moves.length === 0) return;
  if (!db.objectStoreNames.contains("items")) return;
  if (typeof recomputeDerivedQtyForItem !== "function") {
    throw new Error("Stock quantity recomputation is unavailable");
  }

  const items = await dbAll("items");
  const shoeSizes = db.objectStoreNames.contains("shoe_sizes")
    ? await dbAll("shoe_sizes")
    : [];
  const affected = new Map();
  for (const move of moves) {
    if (!move || (move.itemId == null && !move.itemFbId)) continue;
    const item = await _resolveRemoteLocalRecord(
      "items",
      move.itemFbId,
      move._syncClient,
      move.itemId,
      items,
    );
    if (!item) continue;
    let sizeId = null;
    if (move.sizeId != null && move.sizeId !== "") {
      const size = await _resolveRemoteLocalRecord(
        "shoe_sizes",
        move.sizeFbId,
        move._syncClient,
        move.sizeId,
        shoeSizes,
      );
      if (!size) continue;
      sizeId = String(size.id);
    }
    affected.set(JSON.stringify([String(item.id), sizeId]), {
      itemId: item.id,
      sizeId,
    });
  }

  if (affected.size === 0) return;
  for (const { itemId, sizeId } of affected.values()) {
    await recomputeDerivedQtyForItem(itemId, sizeId, quietPut);
  }
}

/** Stores that other records point to by this phone's own number. */
const HAS_LOCAL_LINKS = ["items", "shoe_sizes", "purchase_budgets"];

function _remoteIdMapKey(collection, clientId, sourceId) {
  return (
    "remote_id:" +
    collection +
    ":" +
    encodeURIComponent(String(clientId)) +
    ":" +
    encodeURIComponent(String(sourceId))
  );
}

async function _rememberRemoteIdMapping(
  collection,
  sourceId,
  sourceClient,
  localRecord,
) {
  if (
    sourceId == null ||
    !sourceClient ||
    !localRecord ||
    !db.objectStoreNames.contains("sync_meta")
  )
    return;

  const key = _remoteIdMapKey(collection, sourceClient, sourceId);
  const fbId = String(localRecord.fbId || "");
  const previous = await _syncMetaGet(key);
  if (previous?.ambiguous) return;
  if (previous?.fbId && fbId && previous.fbId !== fbId) {
    await _syncMetaPut({
      key,
      sourceId: String(sourceId),
      sourceClient: String(sourceClient),
      ambiguous: true,
    });
    console.warn(
      "[SYNC] Ambiguous remote ID mapping",
      collection,
      sourceClient,
      sourceId,
    );
    return;
  }
  if (
    previous &&
    String(previous.localId) === String(localRecord.id) &&
    previous.fbId === fbId
  )
    return;
  await _syncMetaPut({
    key,
    collection,
    sourceId: String(sourceId),
    sourceClient: String(sourceClient),
    localId: localRecord.id,
    fbId,
  });
}

async function _resolveRemoteLocalRecord(
  collection,
  stableId,
  sourceClient,
  sourceId,
  localRows = null,
) {
  if (!db.objectStoreNames.contains(collection)) return undefined;
  if (stableId) {
    const byStableId = localRows
      ? localRows.find((record) => String(record.fbId || "") === String(stableId))
      : await _findLocalByFbId(collection, stableId);
    if (byStableId) return byStableId;
  }
  if (
    sourceId == null ||
    !sourceClient ||
    !db.objectStoreNames.contains("sync_meta")
  )
    return undefined;
  const mapping = await _syncMetaGet(
    _remoteIdMapKey(collection, sourceClient, sourceId),
  );
  if (!mapping || mapping.ambiguous || mapping.localId == null)
    return undefined;
  const localRecord = await dbGet(collection, mapping.localId);
  if (
    localRecord &&
    (!mapping.fbId || String(localRecord.fbId || "") === mapping.fbId)
  )
    return localRecord;
  return undefined;
}

async function _findLegacyRemoteItem(remote, size = null) {
  const code = String(remote.itemCode || remote.stockedItemCode || "")
    .trim()
    .toLowerCase();
  if (!code) return undefined;
  const index = await _indexFor("items");
  const codeOf = (item) => String(item.code || "").trim().toLowerCase();
  const items = index
    ? index.find("code", codeOf, code)
    : (await dbAll("items")).filter((item) => codeOf(item) === code);
  if (items.length === 1) return items[0];
  if (size == null) return undefined;
  const sizeValue = String(size).trim().toLowerCase();
  const matching = items.filter((item) =>
    String(item.sizeSet || "")
      .split(/[,;]/)
      .some((value) => value.trim().toLowerCase() === sizeValue),
  );
  return matching.length === 1 ? matching[0] : undefined;
}

async function _normalizeRemoteForeignKeys(store, remote, existing = null) {
  const unresolved = [];
  const leave = (field, fbField, value, fbValue, label) => {
    if (existing && existing[field] != null && (!fbValue || existing[fbField] === fbValue)) {
      // This device already links the record correctly: keep its link.
      remote[field] = existing[field];
      if (existing[fbField]) remote[fbField] = existing[fbField];
      return;
    }
    remote[field] = null;
    unresolved.push({ field, fbField, value: value ?? null, fbValue: fbValue || null, label });
  };

  const itemField =
    store === "wishlist"
      ? "stockedItemId"
      : ["sales", "shoe_sizes", "stock_moves"].includes(store)
        ? "itemId"
        : null;
  const itemFbField = store === "wishlist" ? "stockedItemFbId" : "itemFbId";
  if (itemField && (remote[itemField] != null || remote[itemFbField])) {
    let item = await _resolveRemoteLocalRecord(
      "items",
      remote[itemFbField],
      remote._syncClient,
      remote[itemField],
    );
    if (!item && !remote[itemFbField] && store !== "stock_moves") {
      item = await _findLegacyRemoteItem(
        remote,
        store === "shoe_sizes" ? remote.size : remote.itemSize || remote.size,
      );
    }
    if (item) {
      remote[itemField] = item.id;
      remote[itemFbField] = item.fbId || remote[itemFbField];
    } else {
      leave(itemField, itemFbField, remote[itemField], remote[itemFbField], "item");
    }
  }

  if (store === "stock_moves" && (remote.sizeId != null || remote.sizeFbId)) {
    const size = await _resolveRemoteLocalRecord(
      "shoe_sizes",
      remote.sizeFbId,
      remote._syncClient,
      remote.sizeId,
    );
    if (size) {
      remote.sizeId = size.id;
      remote.sizeFbId = size.fbId;
    } else {
      leave("sizeId", "sizeFbId", remote.sizeId, remote.sizeFbId, "shoe size");
    }
  }

  if (store === "wishlist" && (remote.purchaseBudgetId || remote.purchaseBudgetFbId)) {
    const budget = await _resolveRemoteLocalRecord(
      "purchase_budgets",
      remote.purchaseBudgetFbId,
      remote._syncClient,
      remote.purchaseBudgetId,
    );
    if (budget) {
      remote.purchaseBudgetId = budget.id;
      remote.purchaseBudgetFbId = budget.fbId;
    } else {
      leave("purchaseBudgetId", "purchaseBudgetFbId", remote.purchaseBudgetId, remote.purchaseBudgetFbId, "purchase list");
    }
  }

  if (store === "purchase_budgets" && Array.isArray(remote.purchaseHistory)) {
    for (const purchase of remote.purchaseHistory) {
      if (!purchase || (purchase.itemId == null && !purchase.itemFbId)) continue;
      let item = await _resolveRemoteLocalRecord(
        "items",
        purchase.itemFbId,
        remote._syncClient,
        purchase.itemId,
      );
      if (!item && !purchase.itemFbId) item = await _findLegacyRemoteItem(purchase);
      if (item) {
        purchase.itemId = item.id;
        purchase.itemFbId = item.fbId;
      } else if (purchase.itemId != null) {
        // Keep the original value for upload; it isn't a local ID here.
        purchase._unresolvedItemId = purchase.itemId;
        purchase.itemId = null;
      }
    }
  }
  return unresolved;
}

/** Put back the original reference values before a record is uploaded. */
export function _restoreUnresolvedRefs(payload) {
  if (!payload) return payload;
  const refs = Array.isArray(payload._unresolvedRefs) ? payload._unresolvedRefs : [];
  for (const ref of refs) {
    if (payload[ref.field] == null && ref.value != null) payload[ref.field] = ref.value;
    if (!payload[ref.fbField] && ref.fbValue) payload[ref.fbField] = ref.fbValue;
  }
  delete payload._unresolvedRefs;
  if (Array.isArray(payload.purchaseHistory)) {
    payload.purchaseHistory = payload.purchaseHistory.map((purchase) => {
      if (!purchase || purchase._unresolvedItemId === undefined) return purchase;
      const copy = { ...purchase };
      if (copy.itemId == null) copy.itemId = copy._unresolvedItemId;
      delete copy._unresolvedItemId;
      return copy;
    });
  }
  return payload;
}

export async function _applyRemoteRecord(store, data, fbId) {
  const remote = { ...data, fbId };
  const sourceId = remote.id;
  delete remote.id;
  // Server cursor timestamps are cloud-only bookkeeping.
  delete remote[SYNC_SERVER_FIELD];
  if (remote._hlc) {
    if (typeof _observeHlc !== "function") {
      throw new Error("Remote sync clock observer is unavailable");
    }
    _observeHlc(remote._hlc);
  }
  setSyncClock(Math.max(_syncClock, Number(remote._syncVersion) || 0));

  // Deletions first: a tombstone needs no reference translation.
  if (remote._syncDeleted) {
    const existing = await _findLocalForRemote(store, remote, fbId);
    if (!existing) return false;
    if (_compareSyncVersion(remote, existing) < 0) return false;
    if (await _hasNewerPendingSync(store, String(fbId), remote)) return false;
    // Its stock and money are already recorded, so put it back in the cloud.
    if (store === "app_settings" && isFinalRecord(existing)) {
      await _sendMerged(store, existing);
      return false;
    }
    await _localDelete(store, existing.id);
    return true;
  }

  // Look the record up by its cloud ID before translating references, so a
  // record this device already has is never blocked by a reference problem.
  let existing = await _findLocalByFbId(store, fbId);
  if (existing && store === "sales" && !_sameSaleTimestamp(existing, remote)) existing = undefined;
  if (existing) existing = (await dbGet(store, existing.id)) || existing;
  if (existing && ((store === "items" && isDifferentItem(existing, remote)) || (store === "customers" && isDifferentCustomer(existing, remote)))) {
    await giveOwnCloudId(store, existing);
    existing = undefined;
  }
  if (existing && _compareSyncVersion(remote, existing) < 0) {
    await _keepNewerParts(store, existing, remote);
    return false;
  }
  if ((store === "items" || store === "shoe_sizes") && !remote.stockBase)
    remote.stockBase = legacyStockBase(remote);

  // Movements keep their own ID: the store does not create one, and without it
  // every movement from another phone failed to save.
  if (store === "stock_moves" && !existing) remote.id = fbId;
  if (store === "app_settings") {
    remote.id = String(fbId).replace(/^set_/, "");
    delete remote.applied;
  }

  const unresolved = await _normalizeRemoteForeignKeys(store, remote, existing);
  if (unresolved.length) remote._unresolvedRefs = unresolved;
  if (!remote.dedupKey) remote.dedupKey = _syncNaturalKey(store, remote);

  if (!existing) {
    existing = await _findLocalForRemote(store, remote, fbId);
    if (existing) existing = (await dbGet(store, existing.id)) || existing;
  }
  if (existing && HAS_LOCAL_LINKS.includes(store)) {
    await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, existing);
  }
  if (existing && _syncValue(existing) === _syncValue(remote)) {
    await _acknowledgeMatchingQueue(store, fbId, remote);
    return false;
  }
  if (existing && _compareSyncVersion(remote, existing) < 0) return false;
  if (
    existing &&
    _compareSyncVersion(remote, existing) === 0 &&
    (await _hasNewerPendingSync(store, String(fbId), remote))
  )
    return false;
  if (existing) {
    remote.id = existing.id;
    const kept = _mergeSharedParts(store, existing, remote);
    await _localPut(store, remote);
    // The cloud copy lacks a newer part this phone has: send it back up.
    if (kept) await _sendMerged(store, remote);
    if (HAS_LOCAL_LINKS.includes(store)) {
      await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, remote);
    }
    return true;
  }
  try {
    const localId = await _localAdd(store, remote);
    if (HAS_LOCAL_LINKS.includes(store)) {
      await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, {
        ...remote,
        id: localId,
      });
    }
    return true;
  } catch (e) {
    // Unique indexes can race with another snapshot. Re-read and update the match.
    _indexDrop(store);
    const again = await _findLocalForRemote(store, remote, fbId);
    if (again && _compareSyncVersion(remote, again) >= 0) {
      remote.id = again.id;
      await _localPut(store, remote);
      if (HAS_LOCAL_LINKS.includes(store)) {
        await _rememberRemoteIdMapping(store, sourceId, remote._syncClient, remote);
      }
      return true;
    }
    // Losing a record silently is how stock went wrong before, so say so.
    console.error("[SYNC] could not save " + store + " " + fbId, e);
    await _localAdd("sync_audit", {
      type: "remote_record_failed",
      createdAt: new Date().toISOString(),
      detail: { store, fbId, error: e.message || String(e) },
    }).catch(() => {});
    // The download position moves on, so keep this one to try again.
    await _syncMetaPut({ key: FAILED_PREFIX + store + ":" + fbId, store, fbId, data: remote, sourceId });
    return false;
  }
}

const FAILED_PREFIX = "failed_download:";

/** Try again to save records that this phone could not save, such as when it was full. */
export async function _retryFailedDownloads() {
  for (const failed of await dbAll("sync_meta")) {
    if (!String(failed.key).startsWith(FAILED_PREFIX)) continue;
    await dbDelete("sync_meta", failed.key);
    // Adds the note back if it fails again.
    if (await _applyRemoteRecord(failed.store, { ...failed.data, id: failed.sourceId }, failed.fbId))
      await _recomputeRemoteStockMoveQty([failed.data]);
  }
}

/**
 * Some parts of a record are decided separately from the rest: the last stock
 * count, and a day's cash count or closing. Keep the newer of each, so an older
 * copy on one phone cannot wipe what another phone recorded.
 * Copies the newer parts of `from` into `into` and says whether it did.
 */
export function _mergeSharedParts(store, from, into) {
  let changed = mergeFields(store, from, into);
  if (store === "items" || store === "shoe_sizes") {
    const newer = !from.stockBase
      ? -1
      : !into.stockBase
        ? 1
        : _hlcCompare(from.stockBase.at, into.stockBase.at);
    if (newer > 0) {
      into.stockBase = from.stockBase;
      into.needsCount = from.needsCount;
      changed = true;
    }
    // Two phones added this item separately. Nobody knows whether their counts
    // overlap, so ask for a real count instead of guessing.
    const addedTwice =
      store === "items" && newer !== 0 && !into.isRecord && !into.stockBase?.legacy &&
      from.stockBase && !from.stockBase.legacy &&
      from.createdAt && into.createdAt && from.createdAt !== into.createdAt;
    if (!into.needsCount && (addedTwice || (newer === 0 && from.needsCount))) {
      into.needsCount = true;
      changed = true;
    }
  } else if (store === "app_settings") {
    changed = mergeSharedValue(from, into);
  } else if (store === "business_days") {
    const time = (value) => Date.parse(value || 0) || 0;
    if (from.reconciliation && time(from.reconciliationUpdatedAt) > time(into.reconciliationUpdatedAt)) {
      into.reconciliation = from.reconciliation;
      into.reconciliationUpdatedAt = from.reconciliationUpdatedAt;
      changed = true;
    }
    const decided = (day) => Math.max(time(day.closed_at), time(day.last_opened_at || day.opened_at));
    if (from.status !== into.status && from.closed_at && decided(from) > decided(into)) {
      for (const field of [
        "status", "closed_at", "auto_closed", "notes", "salesCount", "revenue", "profit",
        "itemsSold", "closingStockCost", "purchasesCount", "purchaseCost", "last_opened_at",
      ])
        if (from[field] !== undefined) into[field] = from[field];
      changed = true;
    }
  }
  return changed;
}

/** The local copy is newer overall, but the cloud may hold a newer part. */
async function _keepNewerParts(store, existing, remote) {
  if (!_mergeSharedParts(store, remote, existing)) return;
  await _localPut(store, existing);
  await _sendMerged(store, existing);
}

async function _sendMerged(store, record) {
  const copy = { ...record, _syncMutationId: _syncUuid() };
  // The times still belong to this copy.
  if (record.fieldTimesFor === record._syncMutationId) copy.fieldTimesFor = copy._syncMutationId;
  await _queueSyncUnlocked(store, copy);
  scheduleSync();
}

/**
 * Records whose parent item/size hadn't arrived yet are linked once it does.
 * Runs only after items or shoe sizes changed, and only over records still
 * marked as unresolved.
 */
export async function _retryUnresolvedReferences() {
  let fixed = 0;
  for (const store of SYNC_REF_STORES) {
    if (!db.objectStoreNames.contains(store)) continue;
    const index = await _indexFor(store);
    const rows = index
      ? index.find("unresolved", (r) => (r._unresolvedRefs && r._unresolvedRefs.length ? "y" : ""), "y")
      : (await dbAll(store)).filter((r) => r._unresolvedRefs && r._unresolvedRefs.length);
    for (const row of rows.slice()) {
      const candidate = (await dbGet(store, row.id)) || row;
      const probe = { ...candidate };
      for (const ref of probe._unresolvedRefs || []) {
        if (probe[ref.field] == null) probe[ref.field] = ref.value;
        if (!probe[ref.fbField] && ref.fbValue) probe[ref.fbField] = ref.fbValue;
      }
      delete probe._unresolvedRefs;
      const stillUnresolved = await _normalizeRemoteForeignKeys(store, probe, null);
      if (stillUnresolved.length === (candidate._unresolvedRefs || []).length) continue;
      if (stillUnresolved.length) probe._unresolvedRefs = stillUnresolved;
      probe.id = candidate.id;
      await _localPut(store, probe);
      if (store === "stock_moves" || store === "shoe_sizes")
        await _recomputeRemoteStockMoveQty([probe]);
      fixed++;
    }
  }
  if (fixed) console.log("[SYNC] linked " + fixed + " record(s) to items that arrived later");
  return fixed;
}

/** Records on this device whose item/size link couldn't be resolved. */
async function _readUnresolvedReferences() {
  const out = [];
  for (const store of SYNC_REF_STORES) {
    if (!db || !db.objectStoreNames.contains(store)) continue;
    for (const row of await dbAll(store)) {
      if (row._unresolvedRefs && row._unresolvedRefs.length)
        out.push({ store, id: row.id, fbId: row.fbId, refs: row._unresolvedRefs });
    }
  }
  return out;
}
window._readUnresolvedReferences = _readUnresolvedReferences;

/**
 * One-time repair for records created on this device before stable
 * references existed: add `itemFbId` / `sizeFbId` / `stockedItemFbId` from
 * this device's own local IDs and upload them, so other devices can link them.
 * Only records this device created are touched (local IDs mean nothing
 * elsewhere), and the local item must agree on code/name when the record has them.
 */
export async function _backfillStableForeignIds() {
  if (getFirebaseEnv() === "development") return 0;
  const flagKey = "migration:stable-refs:v1:" + getFirebaseEnv();
  if (await _syncMetaGet(flagKey)) return 0;
  const me = String(_syncClient());
  const norm = (v) => String(v || "").trim().toLowerCase();
  let fixed = 0;
  await _withSyncLock(async () => {
    const items = new Map((await dbAll("items")).map((i) => [String(i.id), i]));
    const sizes = db.objectStoreNames.contains("shoe_sizes")
      ? new Map((await dbAll("shoe_sizes")).map((z) => [String(z.id), z]))
      : new Map();
    const plan = [
      ["sales", "itemId", "itemFbId"],
      ["shoe_sizes", "itemId", "itemFbId"],
      ["stock_moves", "itemId", "itemFbId"],
      ["wishlist", "stockedItemId", "stockedItemFbId"],
    ];
    for (const [store, field, fbField] of plan) {
      if (!db.objectStoreNames.contains(store)) continue;
      for (const record of await dbAll(store)) {
        if (record._syncDeleted) continue;
        if (record._syncClient && String(record._syncClient) !== me) continue;
        let changed = false;
        if (record[field] != null && !record[fbField]) {
          const item = items.get(String(record[field]));
          const codeOk =
            !record.itemCode || !item || norm(record.itemCode) === norm(item.code);
          const nameOk =
            !record.itemName || !item || !item.name || norm(record.itemName) === norm(item.name);
          if (item && item.fbId && codeOk && nameOk) {
            record[fbField] = item.fbId;
            changed = true;
          }
        }
        if (store === "stock_moves" && record.sizeId != null && !record.sizeFbId) {
          const size = sizes.get(String(record.sizeId));
          if (size && size.fbId) {
            record.sizeFbId = size.fbId;
            changed = true;
          }
        }
        if (!changed) continue;
        await quietPut(store, record);
        await _sendMerged(store, record);
        fixed++;
      }
    }
    await _syncMetaPut({ key: flagKey, at: Date.now(), fixed });
  });
  if (fixed) {
    console.log("[SYNC] added stable item references to " + fixed + " record(s)");
    scheduleSync(50);
  }
  return fixed;
}
window._backfillStableForeignIds = _backfillStableForeignIds;
