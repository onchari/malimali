// Saves and reverses ledger entries.

import { requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import { commitWithBusinessFunds } from "./fund-pool.js";
import { fmt, fmtN, todayDateStr, money } from "../core/format.js";
import { _syncUuid } from "../db/sync-clock.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { askText } from "../ui/form-sheet.js";
import { Validate } from "../ui/validation.js";
import { readableStockQty } from "../inventory/stock-ledger.js";
import {
  BUSINESS_LEDGER_LABELS,
  BUSINESS_LEDGER_STOCK_OUT_TYPES,
  BUSINESS_LEDGER_STOCK_TYPES,
} from "./ledger-config.js";
import {
  EFFECT_FIELDS,
  businessLedgerEffects,
  isLedgerEntryReversed,
  normalizeBusinessLedgerAccount,
  savedEffects,
} from "./ledger-model.js";
import { agreeDate, agreeToday, enoughMoney, takeBusinessFundAllocations } from "./ask-money.js";
import { loadBooks } from "./books.js";
import { moneyEntry, withAccountAllocations } from "./post-entry.js";
import { ledgerTypeOf } from "./ledger-data.js";
import { renderBusinessLedger } from "./ledger-page.js";
import { updateBusinessLedgerForm } from "./ledger-form.js";
import { renderDashboard } from "../reports/dashboard.js";
import { updateDayLiveStats } from "../day/day-view.js";
import { openModule } from "../records/pages.js";
import { supplierAdvance } from "../records/purchase-model.js";
import { currentUser } from "../auth/session.js";

const LEDGER_STORES = ["items", "shoe_sizes", "stock_moves", "finances"];

async function ledgerFunding(effects, type, from, amount, interest) {
  if (effects.cash >= 0 && type !== "account_transfer") return { required: false };
  const result = await enoughMoney(from, amount, {
    pool: !interest && type !== "account_transfer",
  });
  return { required: true, result };
}

/**
 * Save a ledger entry together with the stock it moves, if any. What the pieces
 * really cost is only known while saving, so the entry gets its stock side here.
 */
async function persistBusinessLedgerEntry(entry, stockMutations = [], also = [], funding) {
  return commitWithBusinessFunds(LEDGER_STORES, funding, async (t) => {
    let stock = 0;
    for (const mutation of stockMutations) {
      const item = await t.get("items", Number(mutation.itemId));
      if (!item) throw new Error("The stock item no longer exists");
      const size = mutation.sizeId ? await t.get("shoe_sizes", Number(mutation.sizeId)) : null;
      const { moved } = await t.stock({ ...mutation, item, size });
      stock = money(stock + Math.sign(mutation.delta) * moved.value);
    }
    if (stockMutations.length) entry = withStockValue(entry, stock);
    entry.fbId ||= "fin_ledger_" + _syncUuid();
    let remainingAllocations = funding?.allocations || [];
    if (funding && funding.pool !== false && entry.accountingEffects?.cash < 0 && entry.amount > 0) {
      const split = takeBusinessFundAllocations(remainingAllocations, entry.amount);
      entry = withAccountAllocations(entry, split.allocations);
      remainingAllocations = split.remaining;
    }
    for (const other of also) {
      if (funding && funding.pool !== false && other.accountingEffects?.cash < 0) {
        const split = takeBusinessFundAllocations(remainingAllocations, other.amount);
        Object.assign(other, withAccountAllocations(other, split.allocations));
        remainingAllocations = split.remaining;
      }
    }
    for (const other of also) await t.add("finances", other);
    return t.add("finances", entry);
  });
}

/** Fit an entry to the value that really moved; money received above or below it is a gain or a loss. */
function withStockValue(entry, stock) {
  const effects = { ...entry.accountingEffects };
  const difference = money(stock - effects.stock);
  effects.stock = stock;
  if (entry.reversalOf != null || entry.ledgerType === "supplier_return_refund") {
    effects.income = money(effects.income + Math.max(0, difference));
    effects.expenses = money(effects.expenses + Math.max(0, -difference));
    return { ...entry, accountingEffects: effects };
  }
  const amount = Math.abs(stock);
  return { ...entry, amount, stockValue: amount, accountingEffects: businessLedgerEffects(entry.ledgerType, amount, entry.adjustmentDirection) };
}

async function _saveBusinessLedgerEntry() {
  if (!requirePermission("money")) return;
  const type = document.getElementById("ledger-type")?.value || "";
  const date = document.getElementById("ledger-date")?.value || todayDateStr();
  const description = String(
    document.getElementById("ledger-desc")?.value || "",
  ).trim();
  const account = normalizeBusinessLedgerAccount(
    document.getElementById("ledger-account")?.value,
  );
  const adjustmentDirection =
    document.getElementById("ledger-adjustment-direction")?.value || "in";
  if (!BUSINESS_LEDGER_LABELS[type] || type === "supplier_payment")
    return Validate.fail("Choose a transaction type", "ledger-type");
  if (description.length > 200)
    return Validate.fail("Notes are too long", "ledger-desc");
  const cashFlowType = BUSINESS_LEDGER_LABELS[type];
  const dateCheck = Validate.financeDate(date, "ledger-date");
  if (dateCheck === false) return;
  if (dateCheck === "future") return Validate.fail("The date cannot be in the future", "ledger-date");

  let amount = money(document.getElementById("ledger-amount")?.value || 0);
  let stockMutation = null;
  let stockDelta = 0;
  let stockUnitCost = 0;
  let stockItemId = null;
  let stockSizeId = null;
  let stockQty = 0;
  if (BUSINESS_LEDGER_STOCK_TYPES.has(type)) {
    const target = String(
      document.getElementById("ledger-stock-item")?.value || "",
    );
    const [itemIdText, sizeIdText] = target.split("::");
    const itemId = Number(itemIdText);
    const item = itemId ? await dbGet("items", itemId) : null;
    if (!item || item.isRecord)
      return Validate.fail("Choose a tracked item", "ledger-stock-item");
    stockSizeId = sizeIdText || null;
    stockItemId = item.id;
    stockQty = Number(
      document.getElementById("ledger-stock-qty")?.value || 0,
    );
    if (!Number.isInteger(stockQty) || stockQty < 1)
      return Validate.fail("Enter a whole quantity", "ledger-stock-qty");
    let cost = Number(item.buyPrice ?? item.buy ?? item.defaultBuy);
    let targetRecord = item;
    if (stockSizeId) {
      const size = await dbGet("shoe_sizes", Number(stockSizeId));
      if (!size || String(size.itemId) !== String(item.id))
        return Validate.fail("Choose a valid shoe size", "ledger-stock-item");
      targetRecord = size;
      cost = Number(size.buyPrice ?? size.buy ?? cost);
    }
    if (!Number.isFinite(cost) || cost < 0)
      return Validate.fail(
        "This tracked item has no valid buy cost",
        "ledger-stock-item",
      );
    const stockValue = cost * stockQty;
    if (!Number.isFinite(stockValue) || stockValue <= 0)
      return Validate.fail("The stock value must be greater than zero", "ledger-stock-qty");
    const manualSupplierReturn =
      type === "supplier_return_refund" || type === "supplier_return_credit";
    if (manualSupplierReturn) {
      if (!Number.isFinite(amount) || amount <= 0)
        return Validate.fail(
          "Enter the actual refund or supplier credit amount",
          "ledger-amount",
        );
    } else amount = stockValue;
    const stockOut = BUSINESS_LEDGER_STOCK_OUT_TYPES.has(type);
    if (type === "stock_transfer")
      stockDelta = 0;
    else if (type === "stock_count_adjustment")
      stockDelta = (adjustmentDirection === "out" ? -1 : 1) * stockQty;
    else stockDelta = stockOut ? -stockQty : stockQty;
    if (stockDelta < 0) {
      const available = await readableStockQty(targetRecord, stockSizeId);
      if (available < Math.abs(stockDelta))
        return Validate.fail(
          "There are only " + available + " in stock",
          "ledger-stock-qty",
        );
    }
    stockMutation = {
      itemId: item.id,
      sizeId: stockSizeId,
      delta: stockDelta,
      reason: "ledger_" + type,
      refId: "ledger:" + _syncUuid(),
      actor: currentUser ? currentUser.username : "system",
      source: "business-ledger",
    };
    stockUnitCost = cost;
    if (!stockDelta) stockMutation = null;
    const amountInput = document.getElementById("ledger-amount");
    if (amountInput) amountInput.value = String(amount);
  } else if (!Number.isFinite(amount) || amount <= 0) {
    return Validate.fail("Enter an amount greater than zero", "ledger-amount");
  }

  if (type === "account_transfer") {
    const fromAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-from")?.value,
    );
    const toAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-to")?.value,
    );
    if (fromAccount === toAccount)
      return Validate.fail("Choose two different accounts", "ledger-transfer-to");
  }
  if (type === "stock_transfer") {
    const from = String(
      document.getElementById("ledger-location-from")?.value || "",
    ).trim();
    const to = String(
      document.getElementById("ledger-location-to")?.value || "",
    ).trim();
    if (!from || !to)
      return Validate.fail("Enter both stock locations", "ledger-location-from");
    if (from.toLowerCase() === to.toLowerCase())
      return Validate.fail("Choose two different locations", "ledger-location-to");
    const targetValue = String(
      document.getElementById("ledger-stock-item")?.value || "",
    );
    const [itemIdText, sizeIdText] = targetValue.split("::");
    const transferItem = itemIdText
      ? await dbGet("items", Number(itemIdText))
      : null;
    const transferTarget = sizeIdText
      ? await dbGet("shoe_sizes", Number(sizeIdText))
      : transferItem;
    const available = await readableStockQty(transferTarget, sizeIdText || null);
    if (available < stockQty)
      return Validate.fail(
        "There are only " + available + " in stock to transfer",
        "ledger-stock-qty",
      );
  }
  const effects = businessLedgerEffects(
    type,
    amount,
    adjustmentDirection,
  );
  if (!effects) return Validate.fail("This transaction is not supported", "ledger-type");
  const interest = type === "loan_repayment" ? money(document.getElementById("ledger-interest")?.value || 0) : 0;
  if (!(interest >= 0) || interest > amount) return Validate.fail("The interest cannot be more than what was paid", "ledger-interest");
  const books = await loadBooks();
  const currentBalances = { ...books };
  if (type === "customer_payment" || type === "bad_debt") {
    // Named customers have their own statements; only unnamed debt is left here.
    const named = [...books.balances.values()].reduce((sum, balance) => sum + balance.owes, 0);
    currentBalances.customerReceivables = money(books.customerReceivables - named);
    if (amount > currentBalances.customerReceivables && named > 0)
      return toast("Record this under the customer's name in Customers", "err");
  }
  const balanceConstraints = {
    customer_payment: ["customerReceivables"],
    customer_deposit_applied: ["customerDeposits", "customerReceivables"],
    customer_deposit_refund: ["customerDeposits"],
    customer_deposit_forfeit: ["customerDeposits"],
    supplier_advance_settled: ["supplierAdvances"],
    supplier_return_credit: ["supplierPayables"],
    voucher_redemption: ["vouchers", "customerReceivables"],
    loan_repayment: ["loans"],
    tax_remittance: ["taxesPayable"],
    bad_debt: ["customerReceivables"],
  };
  for (const requiredBalance of balanceConstraints[type] || []) {
    if (
      money(amount - interest) > Math.max(0, Number(currentBalances[requiredBalance] || 0))
    )
      return toast(
        "This exceeds the recorded balance for " +
          BUSINESS_LEDGER_LABELS[type].toLowerCase(),
        "err",
      );
  }
  const from = type === "account_transfer" ? normalizeBusinessLedgerAccount(document.getElementById("ledger-transfer-from")?.value) : account;
  const funding = await ledgerFunding(effects, type, from, amount, interest);
  if (funding.required && !funding.result) return;
  const agreed = await agreeDate(date, { moves: !!effects.cash || type === "account_transfer" });
  if (!agreed) return;
  const entry = {
    type: "ledger_entry",
    ledgerType: type,
    cashFlowType,
    amount,
    description: description || cashFlowType,
    category: type,
    ...agreed,
    account,
    paymentMethod: account,
    adjustmentDirection,
    accountingEffects: effects,
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  if (type === "account_transfer") {
    entry.fromAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-from")?.value,
    );
    entry.toAccount = normalizeBusinessLedgerAccount(
      document.getElementById("ledger-transfer-to")?.value,
    );
  }
  if (type === "stock_transfer") {
    entry.locationFrom = String(
      document.getElementById("ledger-location-from")?.value || "",
    ).trim();
    entry.locationTo = String(
      document.getElementById("ledger-location-to")?.value || "",
    ).trim();
  }
  if (stockQty) {
    entry.stockItemId = stockItemId;
    entry.stockItemFbId = (await dbGet("items", stockItemId))?.fbId;
    entry.stockSizeId = stockSizeId;
    if (stockSizeId) entry.stockSizeFbId = (await dbGet("shoe_sizes", Number(stockSizeId)))?.fbId;
    entry.stockQty = stockQty;
    entry.stockDelta = stockDelta;
    entry.unitCost = stockUnitCost;
    entry.stockValue = entry.unitCost * stockQty;
  }
  const also = [];
  if (interest) {
    // Interest is a cost; only the rest lowers the loan.
    also.push(moneyEntry("loan_interest", { amount: interest, account, description: "Interest: " + entry.description, ...agreed }));
    entry.amount = money(amount - interest);
    entry.accountingEffects = businessLedgerEffects(type, entry.amount);
  }
  try {
    if (interest && !entry.amount)
      await commitWithBusinessFunds(LEDGER_STORES, funding.result, (t) =>
        t.add("finances", funding.result.pool === false ? also[0] : withAccountAllocations(also[0], funding.result.allocations)),
      );
    else await persistBusinessLedgerEntry(entry, stockMutation ? [stockMutation] : [], also, funding.result);
  } catch (error) {
    console.error("[saveBusinessLedgerEntry]", error);
    toast("Could not save ledger entry: " + error.message, "err");
    return;
  }
  [
    "ledger-type",
    "ledger-amount",
    "ledger-interest",
    "ledger-desc",
    "ledger-stock-item",
    "ledger-stock-qty",
    "ledger-location-from",
    "ledger-location-to",
  ].forEach((id) => {
    const element = document.getElementById(id);
    if (element) element.value = "";
  });
  await updateBusinessLedgerForm();
  await renderBusinessLedger();
  renderDashboard();
  await updateDayLiveStats();
  toast("Ledger entry saved: " + fmtN(amount), "ok");
}

export const saveBusinessLedgerEntry = once(async function () {
  try {
    await _saveBusinessLedgerEntry();
  } catch (error) {
    console.error("[saveBusinessLedgerEntry]", error);
    toast("Could not save ledger entry: " + error.message, "err");
  }
});

/** The item an entry took or added, wherever the entry was made. */
async function findEntryStock(entry) {
  const [items, sizes] = [await dbAll("items"), await dbAll("shoe_sizes")];
  if (entry.stockItemFbId) {
    const item = items.find((record) => record.fbId === entry.stockItemFbId);
    const size = entry.stockSizeFbId && sizes.find((record) => record.fbId === entry.stockSizeFbId);
    if (!item || (entry.stockSizeFbId && !size)) return null;
    return { itemId: item.id, sizeId: size?.id ?? null };
  }
  // Older entries kept only this phone's own numbers. The stock movement saved
  // with the entry names the right item everywhere.
  const move = (await dbAll("stock_moves")).find(
    (record) =>
      record.reason === "ledger_" + entry.ledgerType &&
      Number(record.delta) === Number(entry.stockDelta) &&
      Math.abs(Date.parse(record.createdAt) - Date.parse(entry.createdAt)) < 10000,
  );
  return move?.itemId == null ? null : { itemId: Number(move.itemId), sizeId: move.sizeId ?? null };
}

/** The pieces a purchase brought in, found on this phone. Null when some of them are gone. */
async function findReceived(entry) {
  const [items, sizes] = [await dbAll("items"), await dbAll("shoe_sizes")];
  const found = [];
  for (const line of entry.received || []) {
    const item = items.find((record) => record.fbId === line.itemFbId && !record.isRecord);
    const size = line.sizeFbId ? sizes.find((record) => record.fbId === line.sizeFbId) : null;
    if (!item || (line.sizeFbId && !size)) return null;
    found.push({ itemId: item.id, sizeId: size?.id ?? null, qty: line.qty });
  }
  return found;
}

/** Entries that belong to a purchase are undone there, together with its stock. */
function belongsToPurchase(entry, type) {
  if (!entry.purchaseId || type === "supplier_payment") return false;
  toast(type === "supplier_credit_purchase" ? "This belongs to a purchase. Use Return products there, so its stock and debt change together" : "This is part of a return to the supplier. Receive the goods again with a new purchase", "err");
  openModule("purchase", entry.purchaseId);
  return true;
}

async function _reverseBusinessLedgerEntry(id) {
  if (!requirePermission("money")) return;
  const original = await dbGet("finances", Number(id));
  // Older entries have only a type, which is also their ledger type.
  if (original) original.ledgerType = ledgerTypeOf(original);
  if (!original || original.reversalOf)
    return toast("This ledger entry cannot be reversed", "err");
  const finances = await dbAll("finances");
  if (isLedgerEntryReversed(original, finances))
    return toast("This entry has already been reversed", "err");
  if (belongsToPurchase(original, original.ledgerType)) return;
  if (original.ledgerType === "supplier_advance" && original.supplierId && Number(original.amount) > supplierAdvance(original.supplierId, finances))
    return toast("Part of this advance already paid for a purchase. Reverse that payment first", "err");
  const boughtStock = ["stock_purchase", "supplier_credit_purchase", "owner_stock_contribution"];
  const received = original.received ? await findReceived(original) : null;
  const itemLeft = !received && original.itemCode && (await dbAll("items")).some((item) => item.code === original.itemCode && !item.archived);
  const note = received?.length
    ? "The pieces it brought in leave the stock again."
    : boughtStock.includes(original.ledgerType) && !original.stockDelta && itemLeft
      ? "Only the money is reversed. Correct the quantity on the item itself."
      : "";
  const reason = await askText({
    title: "Reverse this entry?",
    label: "What was wrong with it?",
    note: (original.description || "") + ", " + fmt(original.amount) + ". The entry stays in the list, with a second one that undoes it. " + note,
    button: "Reverse it",
  });
  if (reason === null) return;
  const agreed = await agreeToday();
  if (!agreed) return;
  const effects = savedEffects(original, original.ledgerType);
  if (!effects) return toast("Could not determine the original entry effects", "err");
  const reversedEffects = Object.fromEntries(EFFECT_FIELDS.map((field) => [field, -effects[field] || 0]));
  // The pieces stay on the shelf until somebody corrects the quantity.
  if (note && !received?.length) Object.assign(reversedEffects, { stock: 0, income: money(reversedEffects.income - reversedEffects.stock) });
  const stock = Number(original.stockDelta || 0) ? await findEntryStock(original) : null;
  if (Number(original.stockDelta || 0) && !stock)
    return toast("The item in this entry was not found on this phone. Correct its stock on the item itself", "err");
  const stockMutation = stock && {
    ...stock,
    delta: -Number(original.stockDelta),
    reason: "ledger_reversal",
    refId: "ledger-reversal:" + (original.fbId || original.id),
    ...(original.fbId && { moveId: "mv_reversal_" + original.fbId }),
    actor: currentUser ? currentUser.username : "system",
    source: "business-ledger",
  };
  const mutations = stockMutation
    ? [stockMutation]
    : (received || []).map((line, index) => ({
        itemId: line.itemId,
        sizeId: line.sizeId,
        delta: -line.qty,
        reason: "ledger_reversal",
        refId: "ledger-reversal:" + original.fbId,
        moveId: "mv_reversal_" + original.fbId + "_" + index,
        actor: currentUser ? currentUser.username : "system",
      }));
  if (stockMutation && stockMutation.delta < 0) {
    const item = await dbGet("items", stockMutation.itemId);
    const target = stockMutation.sizeId
      ? await dbGet("shoe_sizes", Number(stockMutation.sizeId))
      : item;
    const available = await readableStockQty(target, stockMutation.sizeId);
    if (available < Math.abs(stockMutation.delta))
      return toast("Not enough stock to reverse this entry safely", "err");
  }
  try {
    await persistBusinessLedgerEntry(
      {
      // The same ID on every phone, so reversing it on two phones counts once.
      ...(original.fbId && { fbId: "fin_reversal_" + original.fbId }),
      type: "ledger_entry",
      ledgerType: original.ledgerType,
      reversalReason: reason,
      cashFlowType: original.cashFlowType || "",
      amount: Number(original.amount),
      description: "Reversal: " + (original.description || BUSINESS_LEDGER_LABELS[original.ledgerType] || ""),
      category: original.category || original.ledgerType,
      date: todayDateStr(),
      ...agreed,
      ...(original.supplierId && { supplierId: original.supplierId }),
      account: original.account || "cash",
      paymentMethod: original.paymentMethod || original.account || "cash",
      ...(original.accountAllocations && {
        accountAllocations: original.accountAllocations,
      }),
      party: original.party || "",
      reference: original.reference || "",
      adjustmentDirection: original.adjustmentDirection || "in",
      accountingEffects: reversedEffects,
      reversalOf: original.id,
      reversalOfFbId: original.fbId,
      // Undoing a transfer moves the money back the other way.
      ...(original.ledgerType === "account_transfer" && {
        fromAccount: original.toAccount,
        toAccount: original.fromAccount,
      }),
      createdAt: new Date().toISOString(),
      createdBy: currentUser ? currentUser.username : "system",
      },
      mutations,
    );
  } catch (error) {
    console.error("[reverseBusinessLedgerEntry]", error);
    toast("Could not reverse ledger entry: " + error.message, "err");
    return;
  }
  await renderBusinessLedger();
  renderDashboard();
  await updateDayLiveStats();
  toast("Reversal recorded", "ok");
}

export const reverseBusinessLedgerEntry = once(async function (id) {
  try {
    await _reverseBusinessLedgerEntry(id);
  } catch (error) {
    console.error("[reverseBusinessLedgerEntry]", error);
    toast("Could not reverse ledger entry: " + error.message, "err");
  }
});
