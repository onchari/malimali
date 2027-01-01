// Saves sales, edits, voids and refunds. Stock, the sale and its sync entries
// are always saved together, and stock is checked inside the same transaction.

import { money, todayDateStr } from "../core/format.js";
import { commit } from "../db/commit.js";
import { commitWithBusinessFunds } from "../finance/fund-pool.js";
import { dbAll } from "../db/store.js";
import { _syncUuid } from "../db/sync-clock.js";
import { types } from "../inventory/catalog-state.js";
import {
  _categoryHasActiveChildren,
  isCategoryActive,
} from "../inventory/category-tree.js";
import { _saleStockMoveId } from "../inventory/stock-ledger.js";
import { _saleBuyPrice, _saleProfit, _saleQuantity } from "./sale-values.js";
import {
  _itemNaturalKey,
  stableItemFbId,
  stableSaleFbId,
} from "../sync/identity.js";
import { purchaseEntry, stockActor } from "../inventory/stock-transactions.js";
import { keepStartingCost } from "../inventory/stock-worth.js";
import { customerStatement } from "../customers/accounts.js";
import { salePayments } from "../customers/balances.js";
import { RECORD_STORE, newRecordId, putRecord } from "../records/store.js";
import { editedAmounts, refundConflict, refundedSoFar, refundPlan, strandedDelivery } from "./sale-amounts.js";

const SALE_STORES = ["items", "shoe_sizes", "stock_moves", "sales", "wishlist", "business_days"];
/** Stock found on the shelf while selling is recorded as money too. */
const CHECKOUT_STORES = [...SALE_STORES, "finances"];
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
  const left = payments.map((payment) => ({ ...payment, cents: cents(payment.amount) }));
  return lineTotals.map((total) => {
    let due = cents(total);
    const parts = [];
    for (const payment of left) {
      const used = Math.min(due, payment.cents);
      if (!used) continue;
      parts.push({ method: payment.method, amount: (sign * used) / 100, ...(payment.exchange && { exchange: true }) });
      payment.cents -= used;
      due -= used;
    }
    return parts;
  });
}

/** Pieces nobody knew the cost of are worth this from now on. That is no profit. */
async function learnCost(t, item, size, each) {
  const { now } = await t.worth(item, size);
  if (!(each > 0) || !(now.noCost > 0)) return;
  const learned = money(now.noCost * each);
  await t.revalue({ item, size, value: money(now.value + learned), noCost: 0, learned, reason: "cost", actor: stockActor() });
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
  if (item.id != null) keepStartingCost(item, null);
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
  if (!item.isRecord) {
    // The pieces were in the shop already; from now on the books know them too.
    const cost = Number(item.buyPrice) > 0 ? Number(item.buyPrice) : 0;
    const { before } = await t.stock({ item, delta: 0 });
    const found = line.stockQty - before;
    const worth = cost ? { value: money(Math.abs(found) * cost), noCost: 0 } : { value: 0, noCost: Math.abs(found) };
    await t.count({ item, qty: line.stockQty, reason: found > 0 ? "receive" : "count", actor: stockActor(), ...(found > 0 && { worth }) });
    const entry = found > 0 ? purchaseEntry(item, worth.value, found, "Found while selling", "owned") : null;
    if (entry) await t.add("finances", entry);
    await learnCost(t, item, null, cost);
  }
  return item;
}

/** One line for the history of changes, saved together with the change itself. */
const logChange = (t, entry) => putRecord(t, { ...entry, id: newRecordId("salelog") });
const summary = (sale) => ({
  qty: _saleQuantity(sale),
  price: money(Number(sale.revenue || 0) / (_saleQuantity(sale) || 1)),
  total: Number(sale.revenue) || 0,
  paid: salePayments(sale).map((part) => part.method).join("+"),
});
const itemLabel = (sale) => (sale.itemName || sale.itemCode || "Item") + (sale.itemSize ? " · " + sale.itemSize : "");

async function assertUniqueMpesaCode(t, code, ownReceipt, allowDuplicate) {
  if (!code || allowDuplicate) return;
  const key = String(code).replace(/\s+/g, "").toUpperCase();
  const used = (await t.all("sales")).find(
    (sale) =>
      String(sale.mpesaCode || "").replace(/\s+/g, "").toUpperCase() === key &&
      (!ownReceipt || (sale.receiptId || sale.fbId) !== ownReceipt),
  );
  if (used) throw new Error("M-Pesa code " + code + " was used before this sale was saved. Check it before retrying");
}

/**
 * Save one checkout: every line, its stock and its payments, or nothing.
 * lines: [{ itemId, sizeId, name, code, type, qty, price, listPrice, buyPrice,
 *           addToInventory, isRecord, stockQty }]
 * details: mpesaCode, dueDate, cashReceived, and `approval` { by, what } of a manager.
 * exchange: { lines: [{ saleId, qty }], amount, method, reason, returnToStock }
 */
export async function saveCheckout(lines, { payments, customer = null, businessDate, quotationId = "", heldId = "", details = {}, exchange = null }) {
  for (const line of lines) {
    if (!Number.isInteger(line.qty) || line.qty < 1) throw new Error((line.name || "An item") + " needs a whole quantity of 1 or more");
    if (!(line.price >= 0)) throw new Error((line.name || "An item") + " has a price below zero");
  }
  const totals = lines.map((line) => money(line.qty * line.price));
  const total = money(totals.reduce((sum, value) => sum + value, 0));
  if (!(total > 0)) throw new Error("The total must be more than zero");
  const paid = money(payments.reduce((sum, payment) => sum + Number(payment.amount), exchange ? Math.min(total, exchange.amount) : 0));
  if (paid !== total) throw new Error("The payments do not add up to the total");
  const used = exchange ? Math.min(total, exchange.amount) : 0;
  const split = _allocatePayments(totals, [...(used ? [{ method: "cash", amount: used, exchange: true }] : []), ...payments]);
  const receiptId = "r_" + _syncUuid();
  const date = new Date().toISOString();
  const recordsMpesaCode = payments.some(
    (payment) => Number(payment.amount) > 0 && (payment.method === "mpesa" || payment.method === "till"),
  );

  const stores = [...CHECKOUT_STORES];
  if (exchange) stores.push("customer_txns");
  if (details.approval) stores.push(RECORD_STORE);
  return commit(stores, async (t) => {
    if (recordsMpesaCode)
      await assertUniqueMpesaCode(t, details.mpesaCode, "", details.allowDuplicateMpesaCode);
    let returned = null;
    if (exchange) {
      returned = await returnGoods(t, exchange.lines, { ...exchange, exchange: used });
      if (money(returned.exchanged + returned.giveBack) !== exchange.amount)
        throw new Error("The returned sale has changed. Cancel the exchange and start it again");
    }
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
        if (target && item && !item.isRecord) {
          keepStartingCost(target, null);
          await learnCost(t, item, size, buy);
        }
        if (target) {
          target.buyPrice = buy;
          target.profit = money((target.sellPrice || line.price) - buy);
        }
      }
      // A cost of zero was never typed: it means nobody knew it.
      buy = Number(buy) > 0 ? Number(buy) : null;
      if (line.service) buy = 0; // Delivery: nothing left the shelf.
      const parts = split[index];
      const method = parts.length > 1 ? "split" : (parts[0] || payments[0] || { method: "cash" }).method;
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
        ...costOf(totals[index], line.qty, buy == null ? null : money(line.qty * buy)),
        paymentMethod: method,
        soldBy: stockActor(),
        businessDate,
        date,
        receiptId,
      };
      if (parts.length > 1 || parts.some((part) => part.exchange)) sale.paymentBreakdown = parts;
      const paidBy = (...methods) => parts.some((part) => methods.includes(part.method) && !part.exchange);
      if (details.mpesaCode && paidBy("mpesa", "till")) sale.mpesaCode = details.mpesaCode;
      if (details.dueDate && paidBy("credit")) sale.dueDate = details.dueDate;
      if (details.cashReceived && index === 0) sale.cashReceived = details.cashReceived;
      if (details.approval) sale.approvedBy = details.approval.by;
      if (exchange) sale.exchangeOf = returned.refunds.map((refund) => refund.refundOf);
      if (line.discount) Object.assign(sale, { discount: line.discount, priceBefore: line.priceBefore });
      if (quotationId) sale.quotationId = quotationId;
      if (heldId) sale.heldId = heldId;
      if (customer) Object.assign(sale, { customerId: customer.customerId, customerName: customer.name });
      if (quick) Object.assign(sale, { offStock: true, unaccounted: true });
      sale.fbId = stableSaleFbId(sale);
      if (item && !item.isRecord) {
        try {
          const { moved } = await t.stock({
            item,
            size,
            delta: -line.qty,
            reason: "sale",
            refId: "sale:" + sale.fbId,
            moveId: _saleStockMoveId("sale", sale.fbId),
            actor: stockActor(),
            extra: { saleFbId: sale.fbId },
          });
          // The sale carries what its pieces really cost, to the cent, for good.
          Object.assign(sale, costOf(totals[index], line.qty, moved.noCost ? null : moved.value));
          buy = sale.buyPrice;
        } catch (error) {
          throw new Error((item.name || item.code) + ": " + error.message, { cause: error });
        }
      }
      await t.add("sales", sale);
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
    if (details.approval)
      await logChange(t, {
        action: "approval",
        item: sales.map(itemLabel).join(", "),
        receipt: receiptId,
        after: { total },
        reason: details.approval.what,
        approvedBy: details.approval.by,
      });
    return { receiptId, total, payments, customer, sales, date, returned };
  });
}

/** The cost side of a sale. `cost` is for all pieces; null when nobody knows it. */
const costOf = (revenue, qty, cost) => ({
  cost,
  buyPrice: cost == null ? null : qty ? cost / qty : 0,
  profit: cost == null ? null : money(revenue - cost),
});

/** What the pieces of a sale cost together. Older sales saved only the cost of one. */
function savedCost(sale) {
  if (sale.cost !== undefined) return sale.cost;
  const each = _saleBuyPrice(sale);
  return each == null || (each === 0 && sale.offStock) ? null : money(Math.abs(_saleQuantity(sale)) * each);
}

/** What a sale's pieces are worth when they come back to the shelf. */
const worthBack = (qty, cost) => (cost == null ? { value: 0, noCost: qty } : { value: cost, noCost: 0 });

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

/** Remove one sale inside a running commit and give back exactly the stock it took. */
async function removeSale(t, saleId) {
  const sale = await t.get("sales", saleId);
  if (!sale) throw new Error("Sale not found");
  const allSales = await t.all("sales");
  if (allSales.some((other) => other.refundOf && other.refundOf === sale.fbId))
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
      worth: worthBack(Math.abs(restored), sale.costLearned || savedCost(sale) == null ? null : Math.abs(savedCost(sale))),
    });
  for (const row of await monitorRowsFor(t, sale)) await t.remove("wishlist", row);
  for (const entry of await t.all("finances"))
    if (entry.type === "revenue" && String(entry.saleId) === String(sale.id))
      await t.remove("finances", entry);
  await t.remove("sales", sale);
  // Nothing is left to deliver, so the charge goes too.
  const delivery = strandedDelivery(sale, allSales);
  for (const charge of delivery) await t.remove("sales", charge);
  return { sale, restored, delivery };
}

/** Void sales of the open day together: all of them or none. One line in the history. */
export async function voidSalesRecord(saleIds, { reason = "" } = {}) {
  return commit([...SALE_STORES, "finances", RECORD_STORE], async (t) => {
    const removed = [];
    let restored = 0;
    for (const id of saleIds) {
      if (removed.some((sale) => sale.id === id)) continue; // A delivery that went with its product.
      const result = await removeSale(t, id);
      restored += result.restored;
      removed.push(result.sale, ...result.delivery);
    }
    await logChange(t, {
      action: removed[0].refundOf ? "refund cancelled" : "void",
      item: removed.map((sale) => itemLabel(sale) + " x " + Math.abs(_saleQuantity(sale))).join(", "),
      receipt: removed[0].receiptId || removed[0].fbId,
      soldBy: removed[0].soldBy || "",
      saleDate: removed[0].businessDate || "",
      before: { total: money(removed.reduce((sum, sale) => sum + (Number(sale.revenue) || 0), 0)) },
      reason,
    });
    return { removed, restored };
  });
}

export async function voidSaleRecord(saleId, options) {
  const { removed, restored } = await voidSalesRecord([saleId], options);
  return { sale: removed[0], restored, delivery: removed.slice(1) };
}

/** Change a sale's quantity, price (null keeps it) or payments. `day` refreshes a past day's totals. */
export async function editSaleRecord(saleId, { qty, price, payments, customer, details = {}, reason = "", approvedBy = "", refreshDay }) {
  return commit([...SALE_STORES, RECORD_STORE], async (t) => {
    const sale = await t.get("sales", saleId);
    if (!sale) throw new Error("Sale not found");
    if (payments.some((payment) => Number(payment.amount) > 0 && (payment.method === "mpesa" || payment.method === "till")))
      await assertUniqueMpesaCode(t, details.mpesaCode, sale.receiptId || sale.fbId, details.allowDuplicateMpesaCode);
    const before = summary(sale);
    const amounts = editedAmounts(sale, { qty, price });
    const conflict = refundConflict(sale, { qty, revenue: amounts.revenue }, await t.all("sales"));
    if (conflict) throw new Error(conflict);
    if (money(payments.reduce((sum, part) => sum + part.amount, 0)) !== amounts.revenue)
      throw new Error("The payments do not add up to the total. Open the sale again");
    const { item, size, itemRecord } = await saleStockTarget(t, sale);
    const oldQty = _saleQuantity(sale);
    const change = oldQty - qty;
    const oldCost = savedCost(sale);
    let cost = oldCost;
    if (cost == null) {
      const known = size?.buyPrice ?? itemRecord?.buyPrice;
      if (sale.isRecord && Number(known) > 0) cost = money(qty * known);
    } else if (change) cost = money((oldCost * qty) / oldQty);
    if (change && item && !sale.isRecord) {
      const eventId = _syncUuid();
      const back = change > 0 ? worthBack(change, sale.costLearned || oldCost == null ? null : money(oldCost - cost)) : null;
      const { moved } = await t.stock({
        item,
        size,
        delta: change,
        reason: "sale_edit",
        refId: "sale:" + sale.fbId + ":edit:" + eventId,
        moveId: _saleStockMoveId("sale_edit", sale.fbId, eventId),
        actor: stockActor(),
        extra: { saleFbId: sale.fbId },
        ...(back && { worth: back }),
      });
      if (change < 0) cost = oldCost == null || moved.noCost ? null : money(oldCost + moved.value);
    }
    const buy = cost == null ? null : cost / qty;
    Object.assign(sale, {
      qty,
      actualPrice: amounts.price,
      priceUsed: amounts.price,
      sellPrice: sale.sellPrice ?? amounts.price,
      revenue: amounts.revenue,
      ...costOf(amounts.revenue, qty, cost),
      paymentMethod: payments.length > 1 ? "split" : payments[0].method,
      updatedAt: new Date().toISOString(),
      updatedBy: stockActor(),
    });
    sale.overridden = amounts.price !== sale.sellPrice;
    delete sale.paymentBreakdown;
    if (payments.length > 1) sale.paymentBreakdown = payments;
    if (amounts.discount) Object.assign(sale, { discount: amounts.discount, priceBefore: (amounts.revenue + amounts.discount) / qty });
    else {
      delete sale.discount;
      delete sale.priceBefore;
    }
    if (customer) Object.assign(sale, { customerId: customer.customerId, customerName: customer.name });
    else if (customer === null) {
      delete sale.customerId;
      delete sale.customerName;
    }
    for (const field of ["mpesaCode", "dueDate"]) {
      if (details[field]) sale[field] = details[field];
      else delete sale[field];
    }
    if (approvedBy) sale.approvedBy = approvedBy;
    await t.put("sales", sale);
    await updateRestOfReceipt(t, sale, { customer, details });
    await logChange(t, {
      action: "edit",
      item: itemLabel(sale),
      receipt: sale.receiptId || sale.fbId,
      soldBy: sale.soldBy || "",
      saleDate: sale.businessDate || "",
      before,
      after: summary(sale),
      reason,
      ...(approvedBy && { approvedBy }),
    });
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

/** The customer, M-Pesa code and due date belong to the whole receipt, not to one of its lines. */
async function updateRestOfReceipt(t, sale, { customer, details }) {
  if (!sale.receiptId) return;
  const paidBy = (other, ...methods) => salePayments(other).some((part) => methods.includes(part.method));
  const allSales = await t.all("sales");
  for (const other of allSales) {
    if (other.receiptId !== sale.receiptId || other.id === sale.id || other.refundOf) continue;
    const before = JSON.stringify(other);
    if (customer) {
      if (other.customerId && other.customerId !== customer.customerId && allSales.some((refund) => refund.refundOf === other.fbId))
        throw new Error("Part of this receipt was refunded to " + (other.customerName || "another customer") + ", so its customer cannot change");
      Object.assign(other, { customerId: customer.customerId, customerName: customer.name });
    } else if (customer === null) {
      if (paidBy(other, "credit", "customer_deposit")) throw new Error("Another product on this receipt was sold on credit or from a deposit, so it needs a customer");
      delete other.customerId;
      delete other.customerName;
    }
    for (const [field, methods] of [["mpesaCode", ["mpesa", "till"]], ["dueDate", ["credit"]]])
      if (paidBy(other, ...methods) && field in details) other[field] = details[field];
    if (JSON.stringify(other) !== before) await t.put("sales", other);
  }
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
 * Take back goods inside a running commit. The original sales stay as they were;
 * each refund is recorded today, as a negative sale, so past days never change.
 * What the customer still owes for them is taken off first.
 */
async function returnGoods(t, lines, { method, reason = "", returnToStock = true, exchange = 0, funding }) {
  const allSales = await t.all("sales");
  const wanted = [];
  for (const { saleId, qty } of lines) {
    const sale = await t.get("sales", saleId);
    if (!sale) throw new Error("Sale not found");
    if (sale.refundOf) throw new Error("A refund cannot be refunded");
    const available = refundableQty(sale, allSales);
    if (!Number.isInteger(qty) || qty < 1 || qty > available)
      throw new Error("Only " + available + " of " + itemLabel(sale) + " can still be refunded");
    wanted.push({ sale, qty });
  }
  if (!wanted.length) throw new Error("Choose what came back");
  const { customerId } = wanted[0].sale;
  if (["credit", "customer_deposit"].includes(method) && !customerId) throw new Error("This sale has no customer, so choose another way to give the money back");
  const owes = customerId ? customerStatement({ customerId }, allSales, await t.all("customer_txns")).owes : 0;
  const plan = refundPlan(wanted, allSales, { method, owes, exchange });
  const allocations = funding?.allocations || [];
  const remainingAllocations = allocations.map((part) => ({ ...part }));
  const takeAllocations = (amount) => {
    let left = money(amount);
    const parts = [];
    for (const allocation of remainingAllocations) {
      const share = money(Math.min(left, allocation.amount));
      const shortfall = money(Math.min(share, Number(allocation.shortfall) || 0));
      if (share > 0) parts.push({ method: allocation.account, amount: -share, ...(shortfall > 0 && { shortfall: -shortfall }) });
      allocation.amount = money(allocation.amount - share);
      if ("shortfall" in allocation) allocation.shortfall = money((Number(allocation.shortfall) || 0) - shortfall);
      left = money(left - share);
      if (!left) break;
    }
    while (remainingAllocations.length && remainingAllocations[0].amount <= 0) remainingAllocations.shift();
    if (left) throw new Error("Business Fund Pool allocations do not match the refund");
    return parts;
  };
  const receiptId = "r_" + _syncUuid();
  const refunds = [];
  for (const { sale, qty, amount, payments: plannedPayments } of plan.lines) {
    if (!(amount > 0)) throw new Error("Everything paid for " + itemLabel(sale) + " was already given back");
    const payments = allocations.length
      ? plannedPayments.flatMap((part) =>
          part.method === method && !part.exchange
            ? takeAllocations(-part.amount)
            : [part],
        )
      : plannedPayments;
    // Piece by piece, returns bring back exactly what the sale took out.
    const all = savedCost(sale);
    const done = refundedSoFar(sale, [...allSales, ...refunds]).qty;
    const cost = all == null ? null : money(money((all * (done + qty)) / _saleQuantity(sale)) - money((all * done) / _saleQuantity(sale)));
    const buy = cost == null ? null : cost / qty;
    const { item, size } = await saleStockTarget(t, sale);
    const refund = {
      refundOf: sale.fbId,
      refundReason: reason,
      receiptId,
      itemId: sale.itemId,
      itemCode: sale.itemCode,
      itemName: sale.itemName,
      itemType: sale.itemType,
      itemSize: sale.itemSize || sale.size || "",
      isRecord: !!sale.isRecord,
      qty: -qty,
      buyPrice: buy,
      cost: cost == null ? null : returnToStock ? -cost || 0 : 0,
      ...(sale.costLearned && { costLearned: true }),
      sellPrice: sale.sellPrice,
      actualPrice: amount / qty,
      revenue: -amount,
      // Goods that cannot be sold again are a loss of their cost.
      profit: cost == null ? null : -money(returnToStock ? amount - cost : amount),
      returnedToStock: returnToStock,
      paymentMethod: payments.length > 1 ? "split" : payments[0].method,
      customerId: sale.customerId,
      customerName: sale.customerName,
      soldBy: stockActor(),
      businessDate: todayDateStr(),
      date: new Date().toISOString(),
    };
    if (allocations.length || payments.length > 1 || payments[0].exchange)
      refund.paymentBreakdown = payments;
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
        worth: worthBack(qty, sale.costLearned ? null : cost),
      });
    refunds.push(refund);
  }
  if (remainingAllocations.some((part) => part.amount > 0))
    throw new Error("Business Fund Pool allocations do not match the refund");
  return { ...plan, refunds };
}

/** Give money back for one or more lines of a sale: all of them or none. */
export async function refundSalesRecord(lines, options) {
  return commitWithBusinessFunds([...SALE_STORES, "customer_txns"], options.funding, (t) => returnGoods(t, lines, options));
}

export async function refundSaleRecord(saleId, { qty, paymentMethod, returnToStock = true, reason = "" }) {
  return (await refundSalesRecord([{ saleId, qty }], { method: paymentMethod, returnToStock, reason })).refunds[0];
}

/** Agree or change when the credit on a receipt has to be paid. */
export async function setDueDate(saleId, dueDate) {
  return commit(["sales"], async (t) => {
    const first = await t.get("sales", saleId);
    if (!first) throw new Error("Sale not found");
    for (const sale of await t.all("sales")) {
      const same = first.receiptId ? sale.receiptId === first.receiptId : sale.id === first.id;
      if (same && salePayments(sale).some((part) => part.method === "credit")) await t.put("sales", { ...sale, dueDate });
    }
  });
}

/**
 * Cancel a refund from a day that is already closed. That day stays as it was:
 * the money and stock come back today. Its ID comes from the refund, so two
 * phones that do this at once still undo it once.
 */
export async function undoRefundRecord(refundId) {
  return commit(SALE_STORES, async (t) => {
    const refund = await t.get("sales", refundId);
    if (!refund?.refundOf || !(Number(refund.qty) < 0)) throw new Error("Refund not found");
    const { item, size } = await saleStockTarget(t, refund);
    // Undone, and that undoing voided again: the next one needs an ID of its own,
    // or its stock movement would replace the first.
    const moveIds = new Set(item ? (await t.movesFor(item.id)).map((move) => move.id) : []);
    const first = "sale_undo_" + refund.fbId;
    let fbId = first;
    for (let turn = 2; moveIds.has(_saleStockMoveId("void", fbId)); turn++) fbId = first + "_" + turn;
    if ((await t.all("sales")).some((sale) => sale.undoOf === refund.fbId || sale.fbId === fbId)) throw new Error("This refund was already undone");
    const back = {};
    for (const field of ["refundOf", "itemId", "itemCode", "itemName", "itemType", "itemSize", "isRecord", "buyPrice", "sellPrice", "actualPrice", "returnedToStock", "paymentMethod", "customerId", "customerName"])
      back[field] = refund[field];
    Object.assign(back, {
      fbId,
      undoOf: refund.fbId,
      refundReason: "Refund undone",
      qty: -refund.qty,
      revenue: -refund.revenue,
      profit: refund.profit == null ? null : -refund.profit,
      soldBy: stockActor(),
      businessDate: todayDateStr(),
      date: new Date().toISOString(),
    });
    if (refund.cost !== undefined) back.cost = refund.cost == null ? null : -refund.cost || 0;
    if (refund.costLearned) back.costLearned = true;
    if (refund.paymentBreakdown) back.paymentBreakdown = refund.paymentBreakdown.map((part) => ({ ...part, amount: -part.amount }));
    await t.add("sales", back);
    if (refund.returnedToStock && item && !refund.isRecord)
      await t.stock({
        item,
        size,
        delta: refund.qty,
        reason: "sale",
        refId: "sale:" + fbId,
        moveId: _saleStockMoveId("sale", fbId),
        actor: stockActor(),
        extra: { saleFbId: fbId },
        allowNegative: true,
        worth: worthBack(-refund.qty, refund.costLearned || refund.cost == null ? (refund.cost === undefined && refund.buyPrice != null ? money(-refund.qty * refund.buyPrice) : null) : Math.abs(refund.cost)),
      });
    return back;
  });
}

/** A person looked at this sale and says it is right as it is. */
export async function markSaleChecked(saleId) {
  return commit(["sales"], async (t) => {
    const sale = await t.get("sales", saleId);
    if (sale) await t.put("sales", { ...sale, checked: true });
  });
}

/** Earlier sales of an item (and size) whose cost nobody knew. */
export async function salesWithoutCost(itemId, sizeText = "") {
  return (await dbAll("sales")).filter(
    (sale) => String(sale.itemId) === String(itemId) && (!sizeText || String(sale.itemSize || "") === String(sizeText)) && !sale.isRecord && _saleProfit(sale) == null,
  );
}

/**
 * Give earlier sales the cost that is known now. Their pieces were never worth
 * anything in the books, so `costLearned` keeps the stock value as it is.
 */
export async function useCostForSales(saleIds, each) {
  return commit(["sales", RECORD_STORE], async (t) => {
    let changed = 0;
    for (const id of saleIds) {
      const sale = await t.get("sales", id);
      if (!sale || _saleProfit(sale) != null) continue;
      const cost = money(_saleQuantity(sale) * each);
      const back = sale.refundOf && !sale.returnedToStock ? 0 : cost;
      await t.put("sales", { ...sale, buyPrice: each, cost: back, profit: money(Number(sale.revenue) - back), costLearned: true });
      changed += 1;
    }
    if (changed) await logChange(t, { action: "cost added", item: changed + (changed === 1 ? " sale" : " sales"), reason: "Buying price " + each + " used for earlier sales" });
    return changed;
  });
}
