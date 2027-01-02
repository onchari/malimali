// Receiving, creating and editing stock. Each function saves the stock, its
// movement and the matching purchase entry together, or saves nothing.

import { money, todayDateStr } from "../core/format.js";
import { commit } from "../db/commit.js";
import { commitWithBusinessFunds } from "../finance/fund-pool.js";
import { businessLedgerEffects } from "../finance/ledger-model.js";
import { BUSINESS_LEDGER_LABELS } from "../finance/ledger-config.js";
import { withAccountAllocations } from "../finance/post-entry.js";
import { _itemNaturalKey, stableItemFbId } from "../sync/identity.js";
import { currentUser } from "../auth/session.js";
import { RECORD_STORE, newRecordId, newReference, putRecord } from "../records/store.js";
import { averageOf, keepStartingCost } from "./stock-worth.js";

export const RECEIVE_STORES = ["items", "shoe_sizes", "stock_moves", "finances", RECORD_STORE];
const MAX_QTY = 999999;

/** Why a quantity is changed when nothing was bought. The value becomes a loss or a gain. */
export const CHANGE_REASONS = Object.freeze({
  count: "The count was wrong",
  damaged: "Damaged",
  lost: "Lost or stolen",
  used: "Used by the shop",
  mistake: "Typing mistake",
});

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
  if (!(value > 0) || !STOCK_SOURCES[source]) return null;
  const ledgerType = { credit: "supplier_credit_purchase", owned: "owner_stock_contribution" }[source] || "stock_purchase";
  const paid = ledgerType === "stock_purchase";
  const effects = businessLedgerEffects(ledgerType, value);
  if (paid) Object.assign(effects, { stock: value, goods: 0 });
  return {
    type: paid ? "stock_purchase" : "ledger_entry",
    ...(!paid && { ledgerType, cashFlowType: BUSINESS_LEDGER_LABELS[ledgerType] }),
    amount: value,
    description: label + ": " + (item.name || item.code || "Item") + (qty ? " x " + qty : ""),
    category: "stock",
    itemCode: item.code || "",
    qty: qty || 0,
    account: paid ? source : "unassigned",
    paymentMethod: paid ? source : "",
    accountingEffects: effects,
    date: todayDateStr(),
    createdAt: new Date().toISOString(),
    createdBy: stockActor(),
    auto: true,
  };
}

/** Save the average cost of what is on the shelf now as the buying price. */
export async function saveAverageCost(t, item, size, now) {
  const target = size || item;
  const average = averageOf(now);
  if (average == null || average === target.buyPrice) return;
  keepStartingCost(target, item.buyPrice ?? item.buy ?? item.defaultBuy);
  target.buyPrice = average;
  await t.put(size ? "shoe_sizes" : "items", target);
}

/** The pieces an entry brought in, so reversing it can take the same ones out. */
const receivedLines = (saved) =>
  saved.filter((line) => line.qty).map(({ item, target, qty, value }) => ({ itemFbId: item.fbId, sizeFbId: target === item ? null : target.fbId, qty, value }));

/**
 * Record what received stock cost. Stock on credit is a purchase from a
 * supplier, so it can be paid and returned like every other one.
 * `supplier`: { id, name }, and `purchaseId` when several items share a purchase.
 */
async function recordPurchase(t, { item, saved, label, source, supplier, extra = {}, funding }) {
  const cost = money(saved.reduce((sum, line) => sum + line.value, 0));
  const pieces = saved.reduce((sum, line) => sum + line.qty, 0);
  const entry = withAccountAllocations(purchaseEntry(item, cost, pieces, label, source), funding?.allocations);
  if (!entry) return null;
  if (source !== "credit") return t.add("finances", { ...entry, ...extra, received: receivedLines(saved) });
  if (!supplier?.id) throw new Error("Choose the supplier you owe for this");
  const id = supplier.purchaseId || newRecordId("purchase");
  const row = await t.get(RECORD_STORE, id);
  const purchase = row
    ? JSON.parse(row.json)
    : { ref: newReference("PO"), supplierId: supplier.id, supplierName: supplier.name, date: entry.date, invoice: "", lines: [], discount: 0, delivery: 0, note: label, status: "received", receivedBy: entry.createdBy };
  for (const { item: owner, target, qty, value } of saved)
    if (qty) purchase.lines.push({ itemFbId: owner.fbId, sizeFbId: target === owner ? null : target.fbId, name: owner.name + (target === owner ? "" : " · " + target.size), code: owner.code || "", qty, price: value / qty });
  await putRecord(t, { ...purchase, id, receivedAt: new Date().toISOString() });
  return t.add("finances", { ...entry, ...extra, description: purchase.ref + ": " + entry.description, purchaseId: id, party: supplier.name });
}

/**
 * Add bought pieces inside a running commit(). Returns the cost and what changed;
 * the caller records the money. lines: [{ sizeId, qty, unitBuy, value, sell }];
 * `value` is the exact cost of the line when it is not quantity x price.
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
    const value = money(line.value ?? line.qty * unitBuy);
    const { before, after, now: worth } = await t.stock({
      item,
      size,
      delta: line.qty,
      reason: "receive",
      refId: link,
      // The same movement on every phone, so receiving one purchase twice counts once.
      moveId: link ? "mv_" + link + "_" + target.fbId : undefined,
      actor: stockActor(),
      worth: value > 0 ? { value, noCost: 0 } : { value: 0, noCost: line.qty },
      extra: { unitCost: unitBuy },
    });
    if (after > MAX_QTY) throw new Error("Stock cannot be more than 999,999");
    // Without a price the cost stays as it was, known or not.
    if (value > 0) {
      await saveAverageCost(t, item, size, worth);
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
    cost = money(cost + value);
    pieces += line.qty;
    saved.push({ item, target, before, after, qty: line.qty, value });
  }
  item.updatedAt = now;
  await t.put("items", item);
  return { item, cost, pieces, saved };
}

/** Add bought pieces to an item, or to some of its footwear sizes, and record the money. */
export async function receiveStock({ itemId, lines, source = "cash", supplier = null, extra, funding, label = "Restock" }) {
  return commitWithBusinessFunds(RECEIVE_STORES, funding, async (t) => {
    const { item, saved } = await receiveInto(t, itemId, lines);
    const entry = await recordPurchase(t, { item, saved, label, source, supplier, extra, funding });
    return { item, saved, entry };
  });
}

/** What some pieces cost at a price each, or "nobody knows" without one. */
const worthAt = (qty, unit) => (Number(unit) > 0 ? { value: money(qty * unit), noCost: 0 } : { value: 0, noCost: qty });

/** Save a new item with its opening quantity. */
export async function createItem(item, { qty, source, unitBuy, supplier = null, extra, funding, label = "New stock", openingCount = false, stockCountConfirmed = false }) {
  return commitWithBusinessFunds(RECEIVE_STORES, funding, async (t) => {
    const key = _itemNaturalKey(item);
    const twin = key && (await t.all("items")).find((other) => !other.archived && _itemNaturalKey(other) === key);
    if (twin) throw Object.assign(new Error("Item already exists with this code"), { existing: twin });
    if (openingCount) {
      item.lastStockCountAt = new Date().toISOString();
      item.lastStockCountBy = stockActor();
    }
    item.dedupKey = key;
    item.fbId = item.fbId || stableItemFbId(item);
    item.qty = 0;
    await t.add("items", item);
    if (item.isRecord) return item;
    const worth = worthAt(qty, unitBuy ?? item.buyPrice);
      await t.count({ item, qty, reason: openingCount ? "count" : STOCK_SOURCES[source] ? "receive" : "count", actor: stockActor(), worth });
      if (stockCountConfirmed) {
        item.stockCountConfirmed = true;
        await t.put("items", item);
      }
    // What was really paid is what the pieces cost.
      if (qty && worth.value) await saveAverageCost(t, item, null, { qty, ...worth });
      if (!openingCount)
        await recordPurchase(t, { item, saved: [{ item, target: item, qty, value: worth.value }], label, source, supplier, extra, funding });
    return item;
  });
}

/**
 * A buying price typed on a form. "mistake": the old one was wrong, so the
 * pieces on the shelf change value. "new": it holds from the next purchase on.
 * Pieces nobody knew the cost of get it either way, without calling it profit.
 */
async function changeCost(t, item, size, oldCost, newCost, mode) {
  const target = size || item;
  if (!(newCost > 0)) {
    // An emptied price says nothing about what the pieces cost.
    if (oldCost > 0) target.buyPrice = oldCost;
    return false;
  }
  if (money(newCost) === money(oldCost ?? 0) && !(await t.worth(item, size)).now.noCost) return false;
  target.buyPrice = oldCost ?? null;
  keepStartingCost(target, null);
  const { now } = await t.worth(item, size);
  target.buyPrice = money(newCost);
  if (!(now.qty > 0)) return false;
  const known = now.qty - now.noCost;
  const keep = mode === "new" || money(newCost) === money(oldCost ?? 0);
  const learned = money(now.noCost * newCost);
  const value = money((keep ? now.value : known * newCost) + learned);
  await t.revalue({ item, size, value, noCost: 0, learned, reason: "cost", actor: stockActor() });
  if (mode === "new" && known > 0) {
    target.lastBuyPrice = money(newCost);
    target.buyPrice = averageOf({ qty: now.qty, value, noCost: 0 }) ?? target.buyPrice;
  }
  return learned > 0;
}

/**
 * Save an edited item or size. The quantity moves by what the user changed on
 * the form, so sales made while the form was open are kept. `source` says how
 * the stock was obtained, or why the quantity was wrong (see CHANGE_REASONS).
 */
export async function saveEditedStock({ itemId, sizeId = null, apply, shownQty, newQty, newCode, source = "count", costChange = "mistake", supplier = null, extra, openingCount = false }) {
  return commit(RECEIVE_STORES, async (t) => {
    const item = await t.get("items", itemId);
    if (!item) throw new Error("Item not found");
    const size = sizeId == null ? null : await t.get("shoe_sizes", sizeId);
    if (sizeId != null && !size) throw new Error("Shoe size not found");
    const target = size || item;
    const wasRecord = !!item.isRecord;
    const bought = !!STOCK_SOURCES[source];
    const change = item.isRecord && !wasRecord ? 0 : wasRecord ? newQty : newQty - shownQty;
    if (change < 0 && bought) throw new Error("The quantity went down, so choose why: counted, damaged, lost or used");
    if (change > 0 && ["damaged", "lost", "used"].includes(source)) throw new Error("The quantity went up, so choose how you got the pieces");
    if (newCode && newCode !== item.code) await changeCode(t, item, newCode);
    const oldCost = target.buyPrice ?? target.buy ?? (size ? item.buyPrice ?? item.buy : null);
    apply(target, item);
    if (openingCount || (!wasRecord && newQty !== shownQty)) {
      const countedAt = new Date().toISOString();
      const countedBy = stockActor();
      item.lastStockCountAt = countedAt;
      item.lastStockCountBy = countedBy;
      target.lastStockCountAt = countedAt;
      target.lastStockCountBy = countedBy;
    }
    if (!item.isShoe) item.dedupKey = _itemNaturalKey(item);
    target.updatedAt = item.updatedAt = new Date().toISOString();
    item.updatedBy = stockActor();
    if (item.isRecord) {
      // Its pieces are not counted from now on, but the shop still has them.
      if (!wasRecord) {
        item.isRecord = false;
        if (item.isShoe) {
          for (const child of (await t.all("shoe_sizes")).filter(
            (row) => String(row.itemId) === String(item.id),
          )) {
            await t.count({ item, size: child, qty: 0, reason: "uncounted", actor: stockActor() });
            child.stockCountConfirmed = false;
            await t.put("shoe_sizes", child);
          }
          await t.sumSizes(item);
        } else {
          await t.count({ item, size, qty: 0, reason: "uncounted", actor: stockActor() });
        }
        item.isRecord = true;
      }
      item.stockCountConfirmed = false;
      if (size) size.stockCountConfirmed = false;
      await t.put("items", item);
      if (size) await t.put("shoe_sizes", size);
      return { item, size, learned: false };
    }
    const typedCost = target.buyPrice;
    const learned = wasRecord ? false : await changeCost(t, item, size, oldCost, Number(typedCost) || 0, costChange);
    if (openingCount) target.stockCountConfirmed = true;
    await t.put("items", item);
    if (size) await t.put("shoe_sizes", size);
    if (openingCount)
      await t.count({
        item,
        size,
        qty: newQty,
        reason: "count",
        actor: stockActor(),
        worth: worthAt(newQty, typedCost),
      });
    const worth = openingCount ? null : change > 0 ? worthAt(change, typedCost) : null;
    const reason = bought ? "receive" : source;
    const note = !bought && extra?.afterClose ? { note: "After the day was closed: " + extra.afterClose } : {};
    if (!openingCount) {
      if (wasRecord) await t.count({ item, size, qty: newQty, reason, actor: stockActor(), worth, extra: note });
      else if (change) {
        const { now } = await t.stock({ item, size, delta: change, reason, actor: stockActor(), worth, extra: note });
        if (change > 0) await saveAverageCost(t, item, size, now);
      }
    }
    if (!openingCount && change > 0 && bought)
      await recordPurchase(t, { item, saved: [{ item, target, qty: change, value: worth.value }], label: "Stock added", source, supplier, extra });
    return { item, size, learned };
  });
}

/** Change several products between tracked and Record Only in one commit. */
export async function bulkSetRecordMode(itemIds, trackStock, counts = {}) {
  const ids = [...new Set((itemIds || []).map(Number))];
  if (!ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
    throw new Error("Select valid products first");
  const actor = stockActor();
  const updatedAt = new Date().toISOString();
  const countFor = (itemId, sizeId = null) => {
    const raw = sizeId == null
      ? counts[String(itemId)]?.item
      : counts[String(itemId)]?.sizes?.[String(sizeId)];
    if (raw === undefined || raw === null || raw === "")
      throw new Error("Enter a physical count for every selected item and size");
    const quantity = Number(raw);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY)
      throw new Error("Stock counts must be whole numbers from 0 to " + MAX_QTY);
    return quantity;
  };
  return commit(["items", "shoe_sizes", "stock_moves"], async (t) => {
    const allSizes = await t.all("shoe_sizes");
    let changed = 0;
    for (const id of ids) {
      const item = await t.get("items", id);
      if (!item) throw new Error("A selected product is no longer available");
      if (!!item.isRecord === !trackStock) continue;
      const hasChildren = !!(item.isShoe || item.hasVariants);
      const children = hasChildren
        ? allSizes.filter((size) =>
            String(size.itemId) === String(item.id) ||
            (size.itemId == null && size.itemCode === item.code),
          )
        : [];
      if (trackStock && hasChildren && !children.length)
        throw new Error((item.name || item.code || "This product") + " has no sizes or variants to count");

      item.updatedAt = updatedAt;
      item.updatedBy = actor;
      if (trackStock) {
        item.isRecord = false;
        item.lastStockCountAt = updatedAt;
        item.lastStockCountBy = actor;
        if (children.length) {
          for (const size of children) {
            size.stockCountConfirmed = true;
            size.lastStockCountAt = updatedAt;
            size.lastStockCountBy = actor;
            size.updatedAt = updatedAt;
            size.updatedBy = actor;
            await t.count({
              item,
              size,
              qty: countFor(id, size.id),
              reason: "count",
              actor,
            });
          }
          item.stockCountConfirmed = children.every((size) => !!size.stockCountConfirmed);
          await t.put("items", item);
        } else {
          item.stockCountConfirmed = true;
          await t.count({ item, qty: countFor(id), reason: "count", actor });
        }
      } else {
        item.isRecord = true;
        item.stockCountConfirmed = false;
        if (children.length) {
          for (const size of children) {
            size.stockCountConfirmed = false;
            size.updatedAt = updatedAt;
            size.updatedBy = actor;
            await t.count({ item, size, qty: 0, reason: "uncounted", actor });
          }
          await t.put("items", item);
        } else {
          await t.count({ item, qty: 0, reason: "uncounted", actor });
        }
      }
      changed += 1;
    }
    return changed;
  });
}

/** Apply one category to several products, with sync metadata in the same commit. */
export async function bulkSetItemCategory(itemIds, categoryName) {
  const ids = [...new Set((itemIds || []).map(Number))];
  if (!ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0))
    throw new Error("Select valid products first");
  const type = String(categoryName || "").trim();
  if (!type) throw new Error("Choose an active category");
  const updatedAt = new Date().toISOString();
  const updatedBy = stockActor();
  return commit(["items"], async (t) => {
    let changed = 0;
    for (const id of ids) {
      const item = await t.get("items", id);
      if (!item) throw new Error("A selected product is no longer available");
      if (item.type === type) continue;
      item.type = type;
      item.updatedAt = updatedAt;
      item.updatedBy = updatedBy;
      await t.put("items", item);
      changed += 1;
    }
    return changed;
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

/** Update descriptive item fields without touching stock or pricing. */
export async function saveItemAttributes({ itemId, code, name, notes }) {
  return commit(["items", "shoe_sizes"], async (t) => {
    const item = await t.get("items", itemId);
    if (!item) throw new Error("Item not found");
    if (code !== item.code) await changeCode(t, item, code);
    item.name = name;
    item.notes = notes;
    item.updatedAt = new Date().toISOString();
    item.updatedBy = stockActor();
    if (!item.isShoe) item.dedupKey = _itemNaturalKey(item);
    await t.put("items", item);
    return item;
  });
}

/** Create a footwear item, or add sizes and pairs to the one with that code. */
export async function saveFootwear({ product, rows, source = "cash", supplier = null, extra, label = "Shoe stock", openingCount = false }) {
  return commit(RECEIVE_STORES, async (t) => {
    const code = String(product.code || "").trim().toLowerCase();
    const existing = (await t.all("items")).find(
      (item) =>
        !item.archived && item.isShoe && String(item.code || "").trim().toLowerCase() === code,
    );
    const item = existing || { createdAt: new Date().toISOString(), ...product, isShoe: true, qty: 0 };
    if (existing) item.isRecord = !!existing.isRecord;
    if (existing) {
      if (product.name) item.name = product.name;
      if (product.notes != null) item.notes = product.notes;
      for (const field of ["brand", "minQty", "expiryDate"])
        if (product[field] !== undefined) item[field] = product[field];
    }
    item.updatedAt = new Date().toISOString();
    item.updatedBy = stockActor();
    if (openingCount) {
      item.lastStockCountAt = item.updatedAt;
      item.lastStockCountBy = item.updatedBy;
    }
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
    const saved = [];
    for (const row of rows) {
      let size = known.find((record) => Number(record.size) === Number(row.size));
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
      if (item.isRecord) {
        size.buyPrice = row.buy;
        size.sellPrice = row.sell;
        size.profit = money(row.sell - row.buy);
        size.qty = 0;
        size.stockCountConfirmed = false;
        size.updatedAt = item.updatedAt;
        await t.put("shoe_sizes", size);
        saved.push({ item, target: size, qty: 0, value: 0 });
        continue;
      }
      if (openingCount) {
        const worth = worthAt(row.qty, row.buy);
        await t.count({ item, size, qty: row.qty, reason: "count", actor: stockActor(), worth });
        size.lastStockCountAt = item.updatedAt;
        size.lastStockCountBy = item.updatedBy;
        size.buyPrice = row.buy;
        size.sellPrice = row.sell;
        size.profit = money(row.sell - row.buy);
        size.stockCountConfirmed = true;
        size.updatedAt = item.updatedAt;
        await t.put("shoe_sizes", size);
        saved.push({ item, target: size, qty: row.qty, value: worth.value });
        continue;
      }
      const worth = worthAt(row.qty, row.buy);
      const { now } = await t.stock({
        item,
        size,
        delta: row.qty,
        reason: "receive",
        actor: stockActor(),
        worth,
        extra: { unitCost: row.buy },
      });
      if (size.qty > MAX_QTY) throw new Error("Stock cannot be more than 999,999");
      await saveAverageCost(t, item, size, now);
      size.buyPrice ??= row.buy;
      size.lastBuyPrice = row.buy;
      size.sellPrice = row.sell;
      size.profit = money(row.sell - size.buyPrice);
      size.updatedAt = item.updatedAt;
      await t.put("shoe_sizes", size);
      saved.push({ item, target: size, qty: row.qty, value: worth.value });
    }
    await t.sumSizes(item);
    if (!openingCount) await recordPurchase(t, { item, saved, label, source, supplier, extra });
    return { item, created: !existing };
  });
}
