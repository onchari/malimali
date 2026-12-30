// Builds the sync queue records written alongside every local change.

import { _SYNCABLE_STORES } from "../core/config.js?build=80e509788720";
import { db } from "./connection.js?build=80e509788720";
import { _nextHlc, _syncClient, _syncUuid } from "./sync-clock.js?build=80e509788720";
import { getFirebaseEnv } from "../core/app-environment.js?build=80e509788720";
import {
  _itemNaturalKey,
  stableBusinessDayFbId,
  stableCustomerFbId,
  stableCustomerTxnFbId,
  stableFinanceFbId,
  stableItemFbId,
  stablePurchaseBudgetFbId,
  stableSaleFbId,
  stableShoeSizeFbId,
  stableWishFbId,
} from "../sync/identity.js?build=80e509788720";
import { sanitiseForFirestore } from "../sync/record-sync.js?build=80e509788720";

export function _syncOutboxEnabled() {
  return (
    (typeof getFirebaseEnv !== "function" ||
      getFirebaseEnv() !== "development") &&
    db.objectStoreNames.contains("sync_queue") &&
    db.objectStoreNames.contains("sync_meta")
  );
}

export function _syncIdentity(store, record) {
  if (!record) return "";
  if (record.fbId) return String(record.fbId);
  if (store === "items" && typeof stableItemFbId === "function")
    return stableItemFbId(record);
  if (store === "shoe_sizes" && typeof stableShoeSizeFbId === "function")
    return stableShoeSizeFbId(record);
  if (store === "business_days" && typeof stableBusinessDayFbId === "function")
    return stableBusinessDayFbId(record);
  if (store === "wishlist" && typeof stableWishFbId === "function")
    return stableWishFbId(record);
  if (store === "purchase_budgets")
    return stablePurchaseBudgetFbId(record);
  if (store === "customers" && record.customerId != null)
    return stableCustomerFbId(record);
  if (store === "customers")
    return stableCustomerFbId(record);
  if (store === "sales") return stableSaleFbId(record);
  if (store === "finances") return stableFinanceFbId(record);
  if (store === "customer_txns") return stableCustomerTxnFbId(record);
  return record.id != null ? String(record.id) : "";
}

export function _prepareSyncRecord(store, data) {
  if (!_SYNCABLE_STORES.includes(store) || !data) return data;
  if (!data.fbId) data.fbId = _syncIdentity(store, data);
  data.dedupKey = _syncNaturalKey(store, data);
  if (!data._syncMutationId) data._syncMutationId = _syncUuid();
  return data;
}

export function _syncNaturalKey(store, record) {
  if (!record) return "";
  if (store === "items") return _itemNaturalKey(record);
  if (store === "shoe_sizes")
    return String(record.codeSize || (record.itemCode || "") + "_" + (record.size || ""));
  if (store === "business_days")
    return "day:" + String(record.businessDate || record.business_date || "");
  if (store === "sales")
    return "sale:" + String(record.fbId || stableSaleFbId(record));
  if (store === "finances")
    return "fin:" + String(record.fbId || stableFinanceFbId(record));
  if (store === "wishlist")
    return "wish:" + String(record.fbId || stableWishFbId(record));
  if (store === "purchase_budgets")
    return "budget:" + String(record.fbId || stablePurchaseBudgetFbId(record));
  if (store === "customers")
    return "cust:" + String(record.customerId || record.fbId || stableCustomerFbId(record));
  if (store === "customer_txns")
    return "txn:" + String(record.fbId || stableCustomerTxnFbId(record));
  return String(record.fbId || record.id || "");
}

export function _queueRecord(store, record, operation, clock, now) {
  const hlc = _nextHlc();
  const payload =
    operation === "delete"
      ? {
          fbId: record.fbId || _syncIdentity(store, record),
          _syncDeleted: true,
        }
      : sanitiseForFirestore({ ...record });
  payload._syncVersion = clock;
  payload._syncClient = _syncClient();
  payload._syncUpdatedAt = now;
  payload._hlc = {
    wall: Number(hlc.wall || 0),
    counter: Number(hlc.counter || 0),
    clientId: String(hlc.clientId || _syncClient()),
  };
  payload._syncMutationId = record._syncMutationId || _syncUuid();
  return {
    opId: payload._syncMutationId + ":" + clock,
    collection: store,
    recordKey: String(payload.fbId || _syncIdentity(store, record)),
    operation,
    payload,
    createdAt: Date.now(),
    nextAttemptAt: 0,
    attempts: 0,
    status: "pending",
  };
}
