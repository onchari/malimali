// Receiving, creating and editing stock. Each function saves the stock, its
// movement and the matching purchase entry together, or saves nothing.

import { money, todayDateStr } from "../core/format.js";
import { commit } from "../db/commit.js";
import { businessLedgerEffects } from "../finance/ledger-model.js";
import { BUSINESS_LEDGER_LABELS } from "../finance/ledger-config.js";
import { _itemNaturalKey, stableItemFbId } from "../sync/identity.js";
import { currentUser } from "../auth/session.js";

export const RECEIVE_STORES = ["items", "shoe_sizes", "stock_moves", "finances"];
const MAX_QTY = 999999;

/** How stock was obtained. `money` entries reduce Available Funds. */
export const STOCK_SOURCES = Object.freeze({
  cash: "Bought with cash",
  mpesa: "Bought with M-Pesa",
  till: "Bought from the till",
  bank: "Bought from the bank",
  credit: "Bought on credit (pay supplier later)",
  owned: "Already in the shop (not bought now)",
});

export const stockActor = () => (currentUser ? currentUser.username : "system");

/** The finance record for received stock, or null when no value moved. */
export function purchaseEntry(item, amount, qty, label, source = "cash") {
  const value = money(amount);
  if (!(value > 0) || source === "correction") return null;
  const now = new Date().toISOString();
  const entry = {
    type: "stock_purchase",
    amount: value,
    description: label + ": " + (item.name || item.code || "Item") + (qty ? " x " + qty : ""),
    category: "stock",
    itemCode: item.code || "",
    qty: qty || 0,
    account: source,
    paymentMethod: source,
    date: todayDateStr(),
    createdAt: now,
    createdBy: stockActor(),
    auto: true,
  };
  if (source === "credit" || source === "owned") {
    const ledgerType = source === "credit" ? "supplier_credit_purchase" : "owner_stock_contribution";
    Object.assign(entry, {
      type: "ledger_entry",
      ledgerType,
      cashFlowType: BUSINESS_LEDGER_LABELS[ledgerType],
      account: "unassigned",
      paymentMethod: "",
      accountingEffects: businessLedgerEffects(ledgerType, value),
    });
  }
  return entry;
}

/** Average cost of what is on the shelf after buying more at another price. */
export function averageCost(oldQty, oldCost, addQty, unitCost) {
  if (!(oldQty > 0) || !(Number(oldCost) > 0)) return money(unitCost);
  return money((oldQty * Number(oldCost) + addQty * unitCost) / (oldQty + addQty));
}

/**
 * Add bought pieces inside a running commit(). Returns the cost and what changed;
 * the caller records the money. lines: [{ sizeId, qty, unitBuy, sell }].
 */
export async function receiveInto(t, itemId, lines, link = null) {
  const item = await t.get("items", itemId);
  if (!item) throw new Error("Item not found");
  if (item.isRecord)
    throw new Error((item.name || "This item") + " is Record Only. Switch it to Track Stock before restocking");
  const now = new Date().toISOString();
  let cost = 0;
  let pieces = 0;
  const saved = [];
  for (const line of lines) {
    const size = line.sizeId == null ? null : await t.get("shoe_sizes", line.sizeId);
    if (line.sizeId != null && !size) throw new Error("Shoe size not found");
    const target = size || item;
    const oldCost = target.buyPrice ?? target.buy ?? item.buyPrice ?? item.buy;
    const unitBuy = money(line.unitBuy ?? oldCost ?? 0);
    const { before, after } = await t.stock({
      item,
      size,
      delta: line.qty,
      reason: "receive",
      refId: link,
      // The same movement on every phone, so receiving one purchase twice counts once.
      moveId: link ? "mv_" + link + "_" + target.fbId : undefined,
      actor: stockActor(),
      extra: { unitCost: unitBuy },
    });
    if (after > MAX_QTY) throw new Error("Stock cannot be more than 999,999");
    // Without a price the cost stays as it was, known or not.
    if (unitBuy > 0) {
      target.buyPrice = averageCost(before, oldCost, line.qty, unitBuy);
      target.lastBuyPrice = unitBuy;
    }
    if (line.sell != null) target.sellPrice = money(line.sell);
    const sell = target.sellPrice ?? target.sell ?? item.sellPrice ?? item.sell;
    target.profit = sell == null || !(Number(target.buyPrice) > 0) ? null : money(sell - target.buyPrice);
    delete target.buy;
    if (line.sell != null) delete target.sell;
    target.updatedAt = now;
    target.updatedBy = stockActor();
    await t.put(size ? "shoe_sizes" : "items", target);
    cost += line.qty * unitBuy;
    pieces += line.qty;
    saved.push({ target, before, after });
  }
  item.updatedAt = now;
  await t.put("items", item);
  return { item, cost, pieces, saved };
}

/** Add bought pieces to an item, or to some of its footwear sizes, and record the money. */
export async function receiveStock({ itemId, lines, source = "cash", label = "Restock" }) {
  return commit(RECEIVE_STORES, async (t) => {
    const { item, cost, pieces, saved } = await receiveInto(t, itemId, lines);
    const entry = purchaseEntry(item, cost, pieces, label, source);
    if (entry) await t.add("finances", entry);
    return { item, saved, entry };
  });
}

/** Save a new item with its opening quantity. */
export async function createItem(item, { qty, source, unitBuy, label = "New stock" }) {
  return commit(RECEIVE_STORES, async (t) => {
    const key = _itemNaturalKey(item);
    const twin = key && (await t.all("items")).find((other) => !other.archived && _itemNaturalKey(other) === key);
    if (twin) throw Object.assign(new Error("Item already exists with this code"), { existing: twin });
    item.dedupKey = key;
    item.fbId = item.fbId || stableItemFbId(item);
    item.qty = 0;
    await t.add("items", item);
    if (!item.isRecord) await t.count({ item, qty, reason: "receive", actor: stockActor() });
    const entry = item.isRecord
      ? null
      : purchaseEntry(item, qty * (unitBuy ?? item.buyPrice ?? 0), qty, label, source);
    if (entry) await t.add("finances", entry);
    return item;
  });
}

/**
 * Save an edited item or size. The quantity moves by what the user changed on
 * the form, so sales made while the form was open are kept.
 */
export async function saveEditedStock({ itemId, sizeId = null, apply, shownQty, newQty, newCode, source = "correction" }) {
  return commit(RECEIVE_STORES, async (t) => {
    const item = await t.get("items", itemId);
    if (!item) throw new Error("Item not found");
    const size = sizeId == null ? null : await t.get("shoe_sizes", sizeId);
    if (sizeId != null && !size) throw new Error("Shoe size not found");
    const target = size || item;
    const wasRecord = !!item.isRecord;
    if (newCode && newCode !== item.code) await changeCode(t, item, newCode);
    apply(target, item);
    if (!item.isShoe) item.dedupKey = _itemNaturalKey(item);
    target.updatedAt = item.updatedAt = new Date().toISOString();
    item.updatedBy = stockActor();
    await t.put("items", item);
    if (size) await t.put("shoe_sizes", size);
    if (item.isRecord) return { item, size };
    const change = wasRecord ? newQty : newQty - shownQty;
    if (wasRecord) await t.count({ item, size, qty: newQty, actor: stockActor() });
    else if (change)
      await t.stock({
        item,
        size,
        delta: change,
        reason: source === "correction" ? "adjust" : "receive",
        actor: stockActor(),
      });
    if (change > 0) {
      const entry = purchaseEntry(item, change * Number(target.buyPrice || 0), change, "Stock added", source);
      if (entry) await t.add("finances", entry);
    }
    return { item, size };
  });
}

/** Correct an item's code. Its cloud ID stays the same, so history stays linked. */
async function changeCode(t, item, newCode) {
  const wanted = newCode.trim().toLowerCase();
  const taken = (await t.all("items")).find(
    (other) => other.id !== item.id && !other.archived && String(other.code || "").trim().toLowerCase() === wanted,
  );
  if (taken) throw new Error("Code " + newCode + " already belongs to " + (taken.name || "another item"));
  item.code = newCode;
  if (!item.isShoe) return;
  item.dedupKey = "shoe:" + wanted + ":" + (item.sizeSet || "no-size");
  for (const size of await t.all("shoe_sizes"))
    if (String(size.itemId) === String(item.id)) {
      size.itemCode = newCode;
      size.codeSize = newCode + "_" + size.size;
      await t.put("shoe_sizes", size);
    }
}

/** Create a footwear item, or add sizes and pairs to the one with that code. */
export async function saveFootwear({ product, rows, source = "cash", label = "Shoe stock" }) {
  return commit(RECEIVE_STORES, async (t) => {
    const code = String(product.code || "").trim().toLowerCase();
    const existing = (await t.all("items")).find(
      (item) =>
        !item.archived && item.isShoe && String(item.code || "").trim().toLowerCase() === code,
    );
    const item = existing || { createdAt: new Date().toISOString(), ...product, isShoe: true, qty: 0 };
    if (existing) {
      if (product.name) item.name = product.name;
      if (product.notes != null) item.notes = product.notes;
      for (const field of ["brand", "minQty", "expiryDate"])
        if (product[field] !== undefined) item[field] = product[field];
    }
    item.updatedAt = new Date().toISOString();
    item.updatedBy = stockActor();
    const known = existing
      ? (await t.all("shoe_sizes")).filter((size) => String(size.itemId) === String(item.id))
      : [];
    item.sizeSet = [...new Set([...known.map((size) => Number(size.size)), ...rows.map((row) => Number(row.size))])]
      .sort((a, b) => a - b)
      .join(",");
    item.dedupKey = "shoe:" + code + ":" + item.sizeSet;
    if (existing) await t.put("items", item);
    else {
      item.fbId = stableItemFbId(item);
      await t.add("items", item);
    }
    let cost = 0;
    let pieces = 0;
    for (const row of rows) {
      let size = known.find((record) => Number(record.size) === Number(row.size));
      const before = Number(size?.qty) || 0;
      const oldCost = size?.buyPrice;
      if (!size) {
        size = {
          itemId: item.id,
          itemCode: item.code,
          size: row.size,
          codeSize: item.code + "_" + row.size,
          qty: 0,
          createdAt: item.updatedAt,
        };
        await t.add("shoe_sizes", size);
      }
      size.buyPrice = averageCost(before, oldCost, row.qty, row.buy);
      size.lastBuyPrice = row.buy;
      size.sellPrice = row.sell;
      size.profit = money(row.sell - size.buyPrice);
      size.updatedAt = item.updatedAt;
      await t.stock({
        item,
        size,
        delta: row.qty,
        reason: "receive",
        actor: stockActor(),
        extra: { unitCost: row.buy },
      });
      if (size.qty > MAX_QTY) throw new Error("Stock cannot be more than 999,999");
      cost += row.qty * row.buy;
      pieces += row.qty;
    }
    await t.sumSizes(item);
    const entry = purchaseEntry(item, cost, pieces, label, source);
    if (entry) await t.add("finances", entry);
    return { item, created: !existing };
  });
}
