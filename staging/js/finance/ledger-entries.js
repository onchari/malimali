// Saves and reverses ledger entries.

import { loadCustomers } from "../customers/accounts.js";
import { requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import { commit } from "../db/commit.js";
import { fmt, fmtN, todayDateStr, money } from "../core/format.js";
import { _syncUuid } from "../db/sync-clock.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { Validate } from "../ui/validation.js";
import { readableStockQty } from "../inventory/stock-ledger.js";
import {
  BUSINESS_LEDGER_ACCOUNTS,
  BUSINESS_LEDGER_LABELS,
  BUSINESS_LEDGER_STOCK_OUT_TYPES,
  BUSINESS_LEDGER_STOCK_TYPES,
} from "./ledger-config.js";
import {
  businessLedgerAccountFunds,
  businessLedgerEffects,
  isLedgerEntryReversed,
  normalizeBusinessLedgerAccount,
} from "./ledger-model.js";
import { buildBusinessLedgerData } from "./ledger-data.js";
import { renderBusinessLedger } from "./ledger-page.js";
import { updateBusinessLedgerForm } from "./ledger-form.js";
import { renderDashboard } from "../reports/dashboard.js";
import { updateDayLiveStats } from "../day/day-view.js";
import { scheduleSync } from "../sync/scheduler.js";
import { currentUser } from "../auth/session.js";

/** Save a ledger entry together with the stock it moves, if any. */
async function persistBusinessLedgerEntry(entry, stockMutation = null) {
  return commit(["items", "shoe_sizes", "stock_moves", "finances"], async (t) => {
    if (stockMutation) {
      const item = await t.get("items", Number(stockMutation.itemId));
      if (!item) throw new Error("The stock item no longer exists");
      const size = stockMutation.sizeId ? await t.get("shoe_sizes", Number(stockMutation.sizeId)) : null;
      await t.stock({ ...stockMutation, item, size });
    }
    entry.fbId ||= "fin_ledger_" + _syncUuid();
    return t.add("finances", entry);
  });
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
  if (!BUSINESS_LEDGER_LABELS[type])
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
  const [existingFinances, existingSales, existingCustomerTransactions] =
    await Promise.all([
      dbAll("finances"),
      dbAll("sales"),
      dbAll("customer_txns"),
    ]);
  const currentBalances = buildBusinessLedgerData(
    existingFinances,
    existingSales,
    existingCustomerTransactions,
  );
  if (type === "customer_payment" || type === "bad_debt") {
    // Named customers have their own statements; only unnamed debt is left here.
    const named = (await loadCustomers()).reduce((sum, customer) => sum + customer.ledgerOwes, 0);
    currentBalances.customerReceivables = money(currentBalances.customerReceivables - named);
    if (amount > currentBalances.customerReceivables && named > 0)
      return toast("Record this under the customer's name in Customers", "err");
  }
  const balanceConstraints = {
    customer_payment: ["customerReceivables"],
    customer_deposit_applied: ["customerDeposits", "customerReceivables"],
    customer_deposit_refund: ["customerDeposits"],
    customer_deposit_forfeit: ["customerDeposits"],
    supplier_advance_settled: ["supplierAdvances"],
    supplier_payment: ["supplierPayables"],
    supplier_return_credit: ["supplierPayables"],
    voucher_redemption: ["vouchers", "customerReceivables"],
    loan_repayment: ["loans"],
    tax_remittance: ["taxesPayable"],
    bad_debt: ["customerReceivables"],
  };
  for (const requiredBalance of balanceConstraints[type] || []) {
    if (
      amount > Math.max(0, Number(currentBalances[requiredBalance] || 0))
    )
      return toast(
        "This exceeds the recorded balance for " +
          BUSINESS_LEDGER_LABELS[type].toLowerCase(),
        "err",
      );
  }
  const entry = {
    type: "ledger_entry",
    ledgerType: type,
    cashFlowType,
    amount,
    description: description || cashFlowType,
    category: type,
    date,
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
    // A warning only: the records may miss money the shop already had.
    const available = businessLedgerAccountFunds(
      currentBalances.entries,
      await dbAll("business_days"),
      entry.fromAccount,
    );
    if (
      amount > available &&
      !confirm(
        "The records show " + fmt(available) + " in " + BUSINESS_LEDGER_ACCOUNTS[entry.fromAccount] +
          ". Move " + fmt(amount) + " anyway?",
      )
    )
      return;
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
  try {
    await persistBusinessLedgerEntry(entry, stockMutation);
  } catch (error) {
    console.error("[saveBusinessLedgerEntry]", error);
    toast("Could not save ledger entry: " + error.message, "err");
    return;
  }
  [
    "ledger-type",
    "ledger-amount",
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
  scheduleSync();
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

async function _reverseBusinessLedgerEntry(id) {
  if (!requirePermission("money")) return;
  const original = await dbGet("finances", Number(id));
  // Older entries have only a type, which is also their ledger type.
  if (original && original.type !== "ledger_entry") original.ledgerType = original.type;
  if (!original || original.reversalOf)
    return toast("This ledger entry cannot be reversed", "err");
  const finances = await dbAll("finances");
  if (isLedgerEntryReversed(original, finances))
    return toast("This entry has already been reversed", "err");
  const boughtStock = ["stock_purchase", "supplier_credit_purchase", "owner_stock_contribution"];
  if (
    !confirm(
      "Create a reversal for this entry? The original record will remain in the audit history." +
        (boughtStock.includes(original.ledgerType) && !original.stockDelta
          ? "\n\nOnly the money is reversed. Correct the quantity on the item itself."
          : ""),
    )
  )
    return;
  const effects =
    original.accountingEffects ||
    businessLedgerEffects(
      original.ledgerType,
      original.amount,
      original.adjustmentDirection,
    );
  if (!effects) return toast("Could not determine the original entry effects", "err");
  const reversedEffects = Object.fromEntries(
    Object.entries(effects).map(([key, value]) => [key, -Number(value || 0)]),
  );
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
      cashFlowType: original.cashFlowType || "",
      amount: Number(original.amount),
      description: "Reversal: " + (original.description || BUSINESS_LEDGER_LABELS[original.ledgerType] || ""),
      category: original.category || original.ledgerType,
      date: todayDateStr(),
      account: original.account || "cash",
      paymentMethod: original.paymentMethod || original.account || "cash",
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
      stockMutation,
    );
  } catch (error) {
    console.error("[reverseBusinessLedgerEntry]", error);
    toast("Could not reverse ledger entry: " + error.message, "err");
    return;
  }
  await renderBusinessLedger();
  renderDashboard();
  await updateDayLiveStats();
  scheduleSync();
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
