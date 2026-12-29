// Saves sales, edits, voids and refunds. Stock, the sale and its sync entries
// are always saved together, and stock is checked inside the same transaction.

import { money, todayDateStr } from "../core/format.js";
import { commit } from "../db/commit.js";
import { _syncUuid } from "../db/sync-clock.js";
import { types } from "../inventory/catalog-state.js";
import {
  _categoryHasActiveChildren,
  isCategoryActive,
} from "../inventory/category-tree.js";
import { _saleStockMoveId } from "../inventory/stock-ledger.js";
import { _saleQuantity, _saleUnitPrice } from "./sale-values.js";
import {
  _itemNaturalKey,
  stableItemFbId,
  stableSaleFbId,
} from "../sync/identity.js";
import { stockActor } from "../inventory/stock-transactions.js";

const SALE_STORES = ["items", "shoe_sizes", "stock_moves", "sales", "wishlist", "business_days"];
const sameText = (a, b) =>
  String(a || "").trim().replace(/\s+/g, " ").toLowerCase() ===
  String(b || "").trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Split each payment across the sale lines, in whole cents, so every line knows
 * how it was paid and the parts always add up. Works for refunds (negatives) too.
 */
export function _allocatePayments(lineTotals, payments) {
  const cents = (value) => Math.round(Math.abs(Number(value)) * 100);
  const sign = lineTotals.some((total) => total < 0) ? -1 : 1;
  const left = payments.map((payment) => ({ method: payment.method, cents: cents(payment.amount) }));
  return lineTotals.map((total) => {
    let due = cents(total);
    const parts = [];
    for (const payment of left) {
      const used = Math.min(due, payment.cents);
      if (!used) continue;
      parts.push({ method: payment.method, amount: (sign * used) / 100 });
      payment.cents -= used;
      due -= used;
    }
    return parts;
  });
}

/** Create or complete the item for a sale of something not fully in inventory. */
async function itemForQuickSale(t, line) {
  const items = (await t.all("items")).filter((item) => !item.archived);
  const selected = line.itemId == null ? null : items.find((item) => item.id === line.itemId);
  if (line.itemId != null && !selected?.incomplete)
    throw new Error("This item is no longer incomplete. Search inventory again.");
  const twin = items.find((item) => sameText(item.name, line.name));
  if (selected && twin && twin.id !== selected.id)
    throw new Error("Another inventory item already has that name.");
  if (!selected && twin && !twin.incomplete)
    throw new Error("This item is already in inventory. Search for it and sell it from there.");
  const item = selected || twin || { createdAt: new Date().toISOString(), source: "off-stock-sale", qty: 0 };
  if (!line.isRecord && !(line.stockQty >= line.qty))
    throw new Error("Stock quantity must be at least the quantity being sold.");
  if (line.code) {
    if (items.some((other) => sameText(other.code, line.code) && other.id !== item.id))
      throw new Error("That code is already assigned to another inventory item.");
    item.code = line.code;
  }
  if (line.type) {
    const type = types.find((entry) => entry.name === line.type);
    if (!type || !isCategoryActive(type) || _categoryHasActiveChildren(type.id))
      throw new Error("Choose an active item category.");
    item.type = type.name;
  }
  const buy = line.buyPrice ?? item.buyPrice ?? null;
  Object.assign(item, {
    name: line.name,
    isRecord: !!line.isRecord,
    buyPrice: buy,
    sellPrice: line.price,
    profit: buy == null ? null : money(line.price - buy),
    updatedAt: new Date().toISOString(),
    updatedBy: stockActor(),
  });
  delete item.buy;
  delete item.sell;
  item.missingFields = [
    !item.type && "category",
    !item.code && "code",
    item.buyPrice == null && "buyPrice",
  ].filter(Boolean);
  item.incomplete = item.missingFields.length > 0;
  item.dedupKey = _itemNaturalKey(item);
  if (item.id == null) {
    item.fbId = item.code ? stableItemFbId(item) : "itm_offstock_" + _syncUuid();
    await t.add("items", item);
  } else await t.put("items", item);
  if (!item.isRecord) await t.count({ item, qty: line.stockQty, reason: "receive", actor: stockActor() });
  return item;
}

/**
 * Save one checkout: every line, its stock and its payments, or nothing.
 * lines: [{ itemId, sizeId, name, code, type, qty, price, listPrice, buyPrice,
 *           addToInventory, isRecord, stockQty }]
 */
export async function saveCheckout(lines, { payments, customer = null, businessDate }) {
  const totals = lines.map((line) => money(line.qty * line.price));
  const total = money(totals.reduce((sum, value) => sum + value, 0));
  const paid = money(payments.reduce((sum, payment) => sum + Number(payment.amount), 0));
  if (paid !== total) throw new Error("The payments do not add up to the total");
  const split = _allocatePayments(totals, payments);
  const receiptId = "r_" + _syncUuid();
  const date = new Date().toISOString();

  return commit(SALE_STORES, async (t) => {
    const sales = [];
    const completed = new Map(); // name -> item this checkout added or completed
    for (const [index, line] of lines.entries()) {
      const name = String(line.name || "").trim().replace(/\s+/g, " ").toLowerCase();
      // The same new item twice in one cart: its stock was counted by the first line.
      const known = line.itemId != null || line.addToInventory ? completed.get(name) : null;
      let item = known ?? (line.itemId == null ? null : await t.get("items", line.itemId));
      if (line.itemId != null && (!item || item.archived))
        throw new Error((line.name || "An item") + " is no longer in inventory");
      const quick = !line.service && (!item || item.incomplete);
      if (quick && !known) item = item || line.addToInventory ? await itemForQuickSale(t, line) : null;
      if (quick && item) completed.set(name, item);
      const size = line.sizeId == null ? null : await t.get("shoe_sizes", line.sizeId);
      if (line.sizeId != null && !size) throw new Error("Shoe size is no longer available");
      const target = size || item;
      let buy = target?.buyPrice ?? target?.buy ?? item?.buyPrice ?? item?.buy ?? null;
      // A cost typed while selling fills in a missing one for next time.
      if (!(Number(buy) > 0) && line.buyPrice != null) {
        buy = line.buyPrice;
        if (target) {
          target.buyPrice = buy;
          target.profit = money((target.sellPrice || line.price) - buy);
        }
      }
      // A cost of zero was never typed: it means nobody knew it.
      buy = Number(buy) > 0 ? Number(buy) : null;
      if (line.service) buy = 0; // Delivery: nothing left the shelf.
      const method = split[index].length > 1 ? "split" : (split[index][0] || payments[0]).method;
      const sale = {
        itemId: item?.id ?? null,
        itemCode: item?.code || line.code || "",
        itemName: item?.name || line.name,
        itemType: item?.type || line.type || "",
        itemSize: size ? String(size.size) : item?.variant || item?.size || "",
        isRecord: item ? !!item.isRecord : true,
        qty: line.qty,
        buyPrice: buy,
        sellPrice: line.listPrice || line.price,
        actualPrice: line.price,
        overridden: !!line.listPrice && line.listPrice !== line.price,
        revenue: totals[index],
        profit: buy == null ? null : money(totals[index] - line.qty * buy),
        paymentMethod: method,
        soldBy: stockActor(),
        businessDate,
        date,
        receiptId,
      };
      if (split[index].length > 1) sale.paymentBreakdown = split[index];
      if (line.discount) sale.discount = line.discount;
      if (customer) Object.assign(sale, { customerId: customer.customerId, customerName: customer.name });
      if (quick) Object.assign(sale, { offStock: true, unaccounted: true });
      sale.fbId = stableSaleFbId(sale);
      await t.add("sales", sale);
      if (item && !item.isRecord) {
        try {
          await t.stock({
            item,
            size,
            delta: -line.qty,
            reason: "sale",
            refId: "sale:" + sale.fbId,
            moveId: _saleStockMoveId("sale", sale.fbId),
            actor: stockActor(),
            extra: { saleFbId: sale.fbId },
          });
        } catch (error) {
          throw new Error((item.name || item.code) + ": " + error.message);
        }
      }
      if (quick && item)
        await t.add("wishlist", {
          monitorId: "sale-monitor:" + sale.fbId,
          fbId: "wish_sale_monitor_" + sale.fbId,
          saleId: sale.id,
          itemId: item.id,
          name: item.name,
          code: item.code || "",
          type: item.type || "",
          qty: line.qty,
          estimatedCost: buy, // for one piece
          note: "Sold before stock count",
          status: "needs-restock",
          source: "sale-monitor",
          createdAt: date,
          createdBy: stockActor(),
        });
      sales.push(sale);
    }
    return { receiptId, total, payments, customer, sales, date };
  });
}

/** Pieces this sale really took out of stock (none for Record Only sales). */
async function stockTaken(t, sale) {
  const moves = (await t.movesFor(sale.itemId)).filter(
    (move) => move.saleFbId && move.saleFbId === sale.fbId,
  );
  if (moves.length) return -moves.reduce((sum, move) => sum + Number(move.delta || 0), 0);
  return sale.isRecord || sale.refundOf ? 0 : _saleQuantity(sale);
}

async function saleStockTarget(t, sale) {
  const item = sale.itemId == null ? null : await t.get("items", sale.itemId);
  if (!item || item.isRecord) return { item: null, size: null, itemRecord: item };
  const sizeText = sale.itemSize || sale.size;
  const size = item.isShoe
    ? (await t.all("shoe_sizes")).find(
        (record) => String(record.itemId) === String(item.id) && String(record.size) === String(sizeText),
      )
    : null;
  if (item.isShoe && !size) throw new Error("The original shoe size is missing");
  return { item, size, itemRecord: item };
}

const monitorRowsFor = async (t, sale) =>
  (await t.all("wishlist")).filter(
    (wish) =>
      wish.source === "sale-monitor" &&
      // `saleId` is only right on the phone that made the sale.
      (wish.monitorId ? wish.monitorId === "sale-monitor:" + sale.fbId : String(wish.saleId) === String(sale.id)),
  );

/** Remove today's sale and give back exactly the stock it took. */
export async function voidSaleRecord(saleId) {
  return commit([...SALE_STORES, "finances"], async (t) => {
    const sale = await t.get("sales", saleId);
    if (!sale) throw new Error("Sale not found");
    if ((await t.all("sales")).some((other) => other.refundOf && other.refundOf === sale.fbId))
      throw new Error("Part of this sale was refunded. Void the refund first");
    const { item, size } = await saleStockTarget(t, sale);
    const restored = item ? await stockTaken(t, sale) : 0;
    if (restored)
      await t.stock({
        item,
        size,
        delta: restored,
        reason: "void",
        refId: "sale:" + sale.fbId,
        moveId: _saleStockMoveId("void", sale.fbId),
        actor: stockActor(),
        extra: { saleFbId: sale.fbId },
        allowNegative: true,
      });
    for (const row of await monitorRowsFor(t, sale)) await t.remove("wishlist", row);
    for (const entry of await t.all("finances"))
      if (entry.type === "revenue" && String(entry.saleId) === String(sale.id))
        await t.remove("finances", entry);
    await t.remove("sales", sale);
    return { sale, restored };
  });
}

/** Change a sale's quantity, price or payment. `day` refreshes a past day's totals. */
export async function editSaleRecord(saleId, { qty, price, paymentMethod, customer, refreshDay }) {
  return commit(SALE_STORES, async (t) => {
    const sale = await t.get("sales", saleId);
    if (!sale) throw new Error("Sale not found");
    const { item, size, itemRecord } = await saleStockTarget(t, sale);
    const change = _saleQuantity(sale) - qty;
    if (change && item && !sale.isRecord) {
      const eventId = _syncUuid();
      await t.stock({
        item,
        size,
        delta: change,
        reason: "sale_edit",
        refId: "sale:" + sale.fbId + ":edit:" + eventId,
        moveId: _saleStockMoveId("sale_edit", sale.fbId, eventId),
        actor: stockActor(),
        extra: { saleFbId: sale.fbId },
      });
    }
    const buy = sale.buyPrice ?? size?.buyPrice ?? itemRecord?.buyPrice ?? null;
    Object.assign(sale, {
      qty,
      buyPrice: buy,
      actualPrice: price,
      priceUsed: price,
      sellPrice: sale.sellPrice ?? price,
      revenue: money(qty * price),
      profit: buy == null ? null : money(qty * (price - buy)),
      paymentMethod,
      updatedAt: new Date().toISOString(),
      updatedBy: stockActor(),
    });
    sale.overridden = price !== sale.sellPrice;
    delete sale.paymentBreakdown;
    if (customer) Object.assign(sale, { customerId: customer.customerId, customerName: customer.name });
    await t.put("sales", sale);
    for (const row of await monitorRowsFor(t, sale))
      await t.put("wishlist", { ...row, qty, estimatedCost: buy });
    if (refreshDay) {
      const day = (await t.all("business_days")).find(
        (record) => (record.businessDate || record.business_date) === (sale.businessDate || sale.business_date),
      );
      if (day) await t.put("business_days", refreshDay(day, await t.all("sales")));
    }
    return sale;
  });
}

/** Pieces of a sale not refunded yet. */
export function refundableQty(sale, allSales) {
  return (
    _saleQuantity(sale) +
    allSales
      .filter((other) => other.refundOf && other.refundOf === sale.fbId)
      .reduce((sum, other) => sum + Number(other.qty || 0), 0)
  );
}

/**
 * Take back goods from an earlier sale. The original sale stays as it was; the
 * refund is recorded today, as a negative sale, so past days never change.
 */
export async function refundSaleRecord(saleId, { qty, paymentMethod, returnToStock = true, reason = "" }) {
  return commit(SALE_STORES, async (t) => {
    const sale = await t.get("sales", saleId);
    if (!sale) throw new Error("Sale not found");
    if (sale.refundOf) throw new Error("A refund cannot be refunded");
    const available = refundableQty(sale, await t.all("sales"));
    if (!Number.isInteger(qty) || qty < 1 || qty > available)
      throw new Error("Only " + available + " can still be refunded");
    const price = _saleUnitPrice(sale);
    const buy = sale.buyPrice ?? sale.buy ?? null;
    const { item, size } = await saleStockTarget(t, sale);
    const refund = {
      refundOf: sale.fbId,
      refundReason: reason,
      itemId: sale.itemId,
      itemCode: sale.itemCode,
      itemName: sale.itemName,
      itemType: sale.itemType,
      itemSize: sale.itemSize || sale.size || "",
      isRecord: !!sale.isRecord,
      qty: -qty,
      buyPrice: buy,
      sellPrice: sale.sellPrice,
      actualPrice: price,
      revenue: -money(qty * price),
      // Goods that cannot be sold again are a loss of their cost.
      profit: buy == null ? null : -money(qty * (returnToStock ? price - buy : price)),
      returnedToStock: returnToStock,
      paymentMethod,
      customerId: sale.customerId,
      customerName: sale.customerName,
      soldBy: stockActor(),
      businessDate: todayDateStr(),
      date: new Date().toISOString(),
    };
    refund.fbId = stableSaleFbId(refund);
    await t.add("sales", refund);
    if (returnToStock && item && !sale.isRecord)
      await t.stock({
        item,
        size,
        delta: qty,
        reason: "refund",
        refId: "sale:" + refund.fbId,
        moveId: _saleStockMoveId("sale", refund.fbId),
        actor: stockActor(),
        extra: { saleFbId: refund.fbId },
        allowNegative: true,
      });
    return refund;
  });
}
