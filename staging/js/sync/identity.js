// Stable cloud IDs for every record type.

import { db } from "../db/connection.js?build=8a9d7e993974";
import {
  _syncUuid,
} from "../db/sync-clock.js?build=8a9d7e993974";
import { _syncIdentity } from "../db/outbox.js?build=8a9d7e993974";
import { dbAll, dbGet, dbPut, quietPut } from "../db/store.js?build=8a9d7e993974";
import { repairShoeSizeRecords } from "../inventory/shoe-sizes.js?build=8a9d7e993974";
import { _queueSync } from "./queue.js?build=8a9d7e993974";

export function _fbSlug(s, fallback) {
  const out = String(s || fallback || "x")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  return out || fallback || "x";
}

/**
 * Slug for a cloud ID. Codes that lose characters (AB-1 and AB1 are both "ab1")
 * get a short fingerprint, so two different codes never share one cloud record.
 */
function _codeSlug(value, fallback) {
  const text = String(value || "").trim().toLowerCase();
  const slug = _fbSlug(text, fallback);
  if (!text || slug === text) return slug;
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1)
    hash = Math.imul(hash ^ text.charCodeAt(i), 16777619) >>> 0;
  return slug + "-" + hash.toString(36);
}

export function stableItemFbId(item) {
  const code = _codeSlug(item && item.code, "x");
  if (item && item.isShoe) {
    const sizes =
      item.dedupKey && String(item.dedupKey).startsWith("shoe:")
        ? String(item.dedupKey).slice(5)
        : String(item.sizeSet || item.variant || "shoe")
            .split(",")
            .map((size) => size.trim())
            .filter(Boolean)
            .sort()
            .join("-");
    return "itm_" + code + "_shoe_" + (_fbSlug(sizes, "shoe") || "shoe");
  }
  const variant =
    _fbSlug(item && (item.variant || item.size), "std");
  return "itm_" + code + "_" + variant;
}

export function _remoteStockQtyReference(store, record, fbId) {
  if (!record) return null;
  if (store === "items") {
    return { itemId: record.id, itemFbId: fbId };
  }
  if (store === "shoe_sizes") {
    const reference = {
      itemId: record.itemId,
      itemFbId: record.itemFbId,
    };
    if (record._syncDeleted) return reference;
    reference.sizeId = record.id;
    reference.sizeFbId = fbId;
    return reference;
  }
  if (store === "stock_moves") return record;
  return null;
}

export function _itemNaturalKey(item) {
  if (!item) return "";
  const code = String(item.code || "").trim().toLowerCase();
  if (!code) return "";
  if (item.isShoe) {
    if (item.dedupKey) return String(item.dedupKey);
    const sizes = String(item.sizeSet || item.shoeSizes || item.variant || "")
      .split(",")
      .map((size) => size.trim())
      .filter(Boolean)
      .sort();
    return "shoe:" + code + ":" + (sizes.length ? sizes.join(",") : "no-size");
  }
  const variant =
    String(item.variant || item.size || "").trim().toLowerCase() || "no-variant";
  return "std:" + code + ":" + variant;
}

export function stableWishFbId(wish) {
  if (wish && wish.fbId) return wish.fbId;
  const when =
    ((wish && wish.createdAt) || "").replace(/[^0-9]/g, "").slice(0, 14) || "0";
  const name = _fbSlug(wish && wish.name, "w").slice(0, 24);
  return "wish_" + when + "_" + name;
}

export function stableBusinessDayFbId(bd) {
  const d = (
    (bd && (bd.businessDate || bd.business_date)) ||
    "unknown"
  ).replace(/[^0-9-]/g, "");
  return "bd_" + d;
}

export function stableShoeSizeFbId(sz) {
  if (sz && sz.itemCode && sz.size != null)
    return "sz_" + _codeSlug(sz.itemCode, "sz") + _fbSlug(sz.size, "0");
  if (sz && sz.codeSize) return "sz_" + _fbSlug(sz.codeSize, "sz");
  return (
    "sz_" +
    _fbSlug(sz && sz.code) +
    "_" +
    String(sz && sz.size != null ? sz.size : 0)
  );
}

export function stableSaleFbId(sale) {
  if (sale && sale.fbId) return sale.fbId;
  const identity =
    typeof _syncUuid === "function"
      ? _syncUuid()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  return "sale_" + identity;
}

export function stableFinanceFbId(entry) {
  if (entry && entry.fbId) return entry.fbId;
  const ts =
    ((entry && (entry.createdAt || entry.date)) || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 17) || "0";
  const type = _fbSlug(entry && entry.type, "flow");
  const amount = String(Math.round(Number(entry && entry.amount || 0) * 100));
  const lid = entry && entry.id != null ? String(entry.id) : _syncUuid();
  return "fin_" + ts + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}

export function stableCustomerFbId(customer) {
  if (customer && customer.fbId) return customer.fbId;
  if (customer && customer.customerId != null)
    return "cust_" + _fbSlug(customer.customerId, "x");
  return "cust_" + _fbSlug(customer && (customer.phone || customer.name), "x");
}

/** For a customer whose usual cloud ID belongs to another one. The same on every phone. */
export function ownCustomerFbId(customerId) {
  let hash = 5381;
  for (const letter of String(customerId)) hash = ((hash * 33) ^ letter.codePointAt(0)) >>> 0;
  return "cust_" + _fbSlug(customerId, "x") + "_" + hash.toString(36);
}

export function stableCustomerTxnFbId(txn) {
  if (txn && txn.fbId) return txn.fbId;
  const ts =
    ((txn && (txn.createdAt || txn.date)) || "")
      .replace(/[^0-9]/g, "")
      .slice(0, 17) || "0";
  const customer = _fbSlug(txn && txn.customerId, "x");
  const type = _fbSlug(txn && txn.type, "txn");
  const amount = String(Math.round(Number(txn && txn.amount || 0) * 100));
  const lid = txn && txn.id != null ? String(txn.id) : _syncUuid();
  return "ctxn_" + ts + "_" + customer + "_" + type + "_" + amount + "_" + _fbSlug(lid, "local");
}

export function stablePurchaseBudgetFbId(budget) {
  if (budget && budget.fbId) return budget.fbId;
  const date = String(budget && (budget.startDate || budget.createdAt) || "")
    .replace(/[^0-9-]/g, "")
    .slice(0, 10);
  return "budget_" + (date || "x") + "_" + _fbSlug(budget && (budget.name || budget.title), "local");
}

/**
 * Give an item a cloud ID if it has none. An existing ID is never changed:
 * renaming re-uploaded items under new IDs, and items without a code all
 * collided on the same ID (e.g. "itm_x_std") and overwrote each other.
 */
export async function _uniqueFbId(store, base) {
  const taken = new Set(
    (await dbAll(store)).map((record) => String(record.fbId || "")).filter(Boolean),
  );
  if (!taken.has(base)) return base;
  const suffix = String(_syncUuid()).replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase();
  return base + "_" + suffix;
}

export async function ensureItemFbId(item) {
  if (item.fbId) return item.fbId;
  item.fbId = await _uniqueFbId("items", stableItemFbId(item));
  await dbPut("items", item);
  await _queueSync("items", item);
  return item.fbId;
}

export async function normalizeSyncIds() {
  for (const item of await dbAll("items")) {
    const dedupKey = _itemNaturalKey(item);
    if (item.dedupKey !== dedupKey) {
      item.dedupKey = dedupKey;
      await quietPut("items", item);
    }
  }
  for (const item of await dbAll("items")) {
    if (!item.fbId) await ensureItemFbId(item);
  }
  for (const sz of await dbAll("shoe_sizes")) {
    if (!sz.fbId) {
      sz.fbId = await _uniqueFbId("shoe_sizes", stableShoeSizeFbId(sz));
      await quietPut("shoe_sizes", sz);
    }
  }
  await repairShoeSizeRecords();
  for (const bd of await dbAll("business_days")) {
    if (!bd.fbId) {
      bd.fbId = stableBusinessDayFbId(bd);
      await quietPut("business_days", bd);
    }
  }
  if (db.objectStoreNames.contains("wishlist")) {
    for (const w of await dbAll("wishlist")) {
      if (!w.fbId) {
        w.fbId = stableWishFbId(w);
        await quietPut("wishlist", w);
      }
    }
  }
}

export function _syncRecordKey(collection, record) {
  if (!record) return "";
  return String(
    record.fbId ||
      _syncIdentity(collection, record) ||
      record.id ||
      record.codeSize ||
      record.code ||
      record.customerId ||
      "",
  );
}

export async function _attachStableForeignIds(collection, record) {
  if (!record) return record;
  const itemIdField =
    collection === "wishlist"
      ? "stockedItemId"
      : ["sales", "shoe_sizes", "stock_moves"].includes(collection)
        ? "itemId"
        : null;

  if (itemIdField && record[itemIdField] != null) {
    const item = await dbGet("items", Number(record[itemIdField]));
    if (item) {
      const itemFbId =
        item.fbId ||
        (typeof stableItemFbId === "function" ? stableItemFbId(item) : "");
      if (itemFbId) {
        if (collection === "wishlist") record.stockedItemFbId = itemFbId;
        else record.itemFbId = itemFbId;
      }
      if (collection === "stock_moves" && !record.itemCode && item.code) {
        record.itemCode = item.code;
      }
    }
  }

  if (collection === "wishlist") {
    if (record.purchaseBudgetId) {
      const budget = await dbGet("purchase_budgets", Number(record.purchaseBudgetId));
      if (budget?.fbId) record.purchaseBudgetFbId = budget.fbId;
    } else delete record.purchaseBudgetFbId;
  }

  if (collection === "stock_moves" && record.sizeId != null) {
    const size = await dbGet("shoe_sizes", Number(record.sizeId));
    if (size) {
      const sizeFbId =
        size.fbId ||
        (typeof stableShoeSizeFbId === "function"
          ? stableShoeSizeFbId(size)
          : "");
      if (sizeFbId) record.sizeFbId = sizeFbId;
    }
  }

  if (
    collection === "purchase_budgets" &&
    Array.isArray(record.purchaseHistory)
  ) {
    for (const purchase of record.purchaseHistory) {
      if (!purchase || purchase.itemId == null) continue;
      const item = await dbGet("items", Number(purchase.itemId));
      if (!item) continue;
      const itemFbId =
        item.fbId ||
        (typeof stableItemFbId === "function" ? stableItemFbId(item) : "");
      if (itemFbId) purchase.itemFbId = itemFbId;
      if (!purchase.itemCode && item.code) purchase.itemCode = item.code;
    }
  }
  return record;
}
