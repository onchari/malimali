// Builds the one list of ledger entries that every page reads.
//
// Entries come from sales, money records, customer payments, stock movements and
// money counts. Every balance is the sum of these entries and nothing else, so a
// total can always be traced to the lines behind it.

import { kenyaDate, kenyaDayStart, money } from "../core/format.js?build=80e509788720";
import { BUSINESS_LEDGER_ACCOUNTS, BUSINESS_LEDGER_LABELS } from "./ledger-config.js?build=80e509788720";
import {
  EFFECT_FIELDS,
  businessLedgerAccountEffect,
  businessLedgerPoolEffect,
  businessLedgerStockValue,
  effectsOf,
  entryDate,
  isLedgerEntryReversed,
  normalizeBusinessLedgerAccount,
  savedEffects,
  twoSides,
} from "./ledger-model.js?build=80e509788720";
import { _historySaleDate } from "../sales/history-range.js?build=80e509788720";
import { _businessDaySalesTotals } from "../day/day-totals.js?build=80e509788720";
import { allBalances, saleKey, salePayments, txnAmount, txnKey } from "../customers/balances.js?build=80e509788720";
import { worthReader } from "../inventory/stock-worth.js?build=80e509788720";
import { moneyCounts } from "./money-counts.js?build=80e509788720";

const ONE_DAY = 86400000;
export const COUNTED_ACCOUNTS = ["cash", "mpesa", "till"];

/**
 * When the money really moved, in milliseconds. A date typed later than the day
 * itself means the money was already gone then, unless `movedAt` says otherwise.
 */
export function movedAt(entry) {
  const saved = Date.parse(entry.movedAt || entry.createdAt || "");
  if (entry.movedAt && Number.isFinite(saved)) return saved;
  const date = entryDate(entry);
  if (Number.isFinite(saved) && (!date || kenyaDate(saved) === date)) return saved;
  return date ? kenyaDayStart(date) + ONE_DAY - 1 : 0;
}

const SALE_TYPE = { credit: "credit_sale", customer_deposit: "deposit_sale", voucher: "voucher_redemption_sale" };

/** Cost of what was sold, or null when nobody knows it. Damaged returns bring nothing back. */
export function saleCost(sale, totals = _businessDaySalesTotals([sale])) {
  return totals.unknownProfit || totals.unknownRevenue ? null : money(totals.revenue - totals.profit);
}

function saleEntries(sale, itemById, balances) {
  const totals = _businessDaySalesTotals([sale]);
  if (totals.unknownRevenue) return [];
  const cost = saleCost(sale, totals) ?? 0;
  const isRecord = sale.isRecord ?? itemById.get(String(sale.itemId))?.isRecord ?? false;
  const rows = balances.get(sale.customerId)?.byKey;
  return salePayments({ ...sale, revenue: totals.revenue }).map((part, index) => {
    const method = String(part.method || "cash").toLowerCase();
    const effects = effectsOf();
    if (method === "credit" || method === "customer_deposit") {
      const row = rows?.get(saleKey(sale, index));
      effects.customerReceivables = row ? row.owes : method === "credit" ? part.amount : 0;
      effects.customerDeposits = row ? row.deposit : method === "credit" ? 0 : -part.amount;
    } else if (method === "voucher") effects.vouchers = -part.amount;
    else effects.cash = part.amount;
    if (index === 0) {
      effects.income = totals.revenue;
      effects.expenses = cost;
      // Goods that were never counted, or whose cost was only learned later,
      // took nothing out of the counted stock.
      if (sale.costLearned) effects.ownerEquity = cost;
      else effects[isRecord ? "goods" : "stock"] = -cost || 0;
    }
    const ledgerType = SALE_TYPE[method] || "sale";
    return {
      id: "sale_" + sale.id + (index ? "_" + index : ""),
      source: "sale",
      sourceId: sale.id,
      ledgerType,
      label: BUSINESS_LEDGER_LABELS[ledgerType],
      description: (sale.refundOf ? "Refund: " : "") + (sale.itemName || sale.itemCode || "Item") + " x " + Math.abs(sale.qty || 1) + (part.exchange ? " (exchanged)" : ""),
      amount: part.amount,
      exchange: !!part.exchange,
      party: sale.customerName || "",
      costOfGoodsSold: index ? 0 : cost,
      date: _historySaleDate(sale) || "",
      createdAt: sale.date || sale.createdAt || "",
      createdBy: sale.soldBy || "",
      account: normalizeBusinessLedgerAccount(SALE_TYPE[method] ? method : sale.moneyAccount || method),
      paymentMethod: method,
      accountingEffects: effects,
    };
  });
}

const TXN_TYPE = { payment: "customer_payment", deposit: "customer_deposit", deposit_refund: "customer_deposit_refund", write_off: "bad_debt", deposit_used: "customer_deposit_applied", item: "old_customer_debt", return: "old_customer_debt" };
const TXN_CASH = { payment: 1, deposit: 1, deposit_refund: -1 };

function customerEntry(txn, balances) {
  const cancelled = txn.type === "cancelled";
  const type = cancelled ? txn.cancelledType : txn.type;
  const ledgerType = TXN_TYPE[type];
  const amount = txn.type === "item" || txn.type === "return" ? Number(txn.totalValue) || 0 : txnAmount(txn);
  if (!ledgerType || !(amount > 0)) return null;
  const sign = cancelled ? -1 : 1;
  const row = balances.get(txn.customerId)?.byKey.get(txnKey(txn));
  if (cancelled && !row) return null;
  const effects = effectsOf({ cash: sign * (TXN_CASH[type] || 0) * amount || 0 });
  // Without a customer record nothing says how the money split, so it is taken as it was typed.
  effects.customerReceivables = row ? row.owes : { payment: -amount, write_off: -amount, item: amount, return: -amount }[type] || 0;
  effects.customerDeposits = row ? row.deposit : { deposit: amount, deposit_refund: -amount }[type] || 0;
  if (type === "write_off") effects.expenses = sign * amount;
  // The sale behind it was never in the sales list, so it is no profit of today.
  if (ledgerType === "old_customer_debt") effects.ownerEquity = money(effects.customerReceivables - effects.customerDeposits);
  return {
    id: "customer_payment_" + txn.id,
    source: "customer_payment",
    sourceId: txn.id,
    ledgerType,
    label: (cancelled ? "Cancelled: " : "") + BUSINESS_LEDGER_LABELS[ledgerType],
    description: (txn.customerName || "Customer") + (txn.note ? ": " + txn.note : ""),
    amount,
    reversalOf: cancelled ? txn.cancels : null,
    party: txn.customerName || "",
    createdAt: txn.createdAt || "",
    createdBy: txn.createdBy || "",
    date: entryDate(txn),
    account: normalizeBusinessLedgerAccount(txn.paymentMethod || "cash"),
    paymentMethod: txn.paymentMethod || (TXN_CASH[type] ? "cash" : ""),
    accountingEffects: effects,
  };
}

const OLD_TYPES = { injection: "injection", investment: "investment", stock_purchase: "stock_purchase", expense: "expense", other: "expense", withdrawal: "withdrawal" };

/** The ledger type of a finance record, or undefined when it is no money entry. */
export const ledgerTypeOf = (entry) => (entry.type === "ledger_entry" ? entry.ledgerType : OLD_TYPES[entry.type]);

function financeEntry(entry, reversed) {
  const ledgerType = ledgerTypeOf(entry);
  const amount = Number(entry.amount);
  if (!ledgerType || !Number.isFinite(amount) || amount < 0) return null;
  const effects = savedEffects(entry, ledgerType);
  if (!effects) return null;
  const label = BUSINESS_LEDGER_LABELS[ledgerType] || "Business transaction";
  return {
    id: "finance_" + entry.id,
    source: entry.type === "ledger_entry" ? "ledger" : "finance",
    sourceId: entry.id,
    ledgerType,
    label,
    cashFlowType: entry.cashFlowType || "",
    description: entry.description || label,
    amount,
    date: entryDate(entry),
    movedAt: entry.movedAt || "",
    createdAt: entry.createdAt || "",
    createdBy: entry.createdBy || "",
    account: normalizeBusinessLedgerAccount(entry.moneyAccount || entry.account || entry.paymentMethod || "cash"),
    paymentMethod: entry.paymentMethod || entry.account || "",
    reference: entry.reference || "",
    party: entry.party || "",
    purchaseId: entry.purchaseId || "",
    reason: entry.reversalReason || entry.afterClose || "",
    afterClose: entry.afterClose || "",
    reversalOf: entry.reversalOf ?? null,
    reversed,
    fromAccount: entry.fromAccount || "",
    toAccount: entry.toAccount || "",
    locationFrom: entry.locationFrom || "",
    locationTo: entry.locationTo || "",
    stockQty: Number(entry.stockQty || 0),
    accountingEffects: effects,
  };
}

/** Why stock changed without a sale or a purchase, as shown in the ledger. */
export const STOCK_REASONS = {
  count: "Counted",
  adjust: "Quantity corrected",
  mistake: "Typing mistake corrected",
  damaged: "Damaged",
  lost: "Lost or stolen",
  used: "Used by the shop",
  cost: "Buying price corrected",
  archived: "Item archived",
  restored: "Item restored",
  uncounted: "No longer counted",
};

/** A movement with a value that no sale, purchase or ledger entry stands for. */
function stockEntry(move, nameOf) {
  const reason = STOCK_REASONS[move.reason];
  const value = Number(move.value) || 0;
  if (!reason || !value) return null;
  const learned = Number(move.learned) || 0;
  const change = money(value - learned);
  const effects = effectsOf({ stock: value, ownerEquity: learned, income: Math.max(0, change), expenses: Math.max(0, -change) });
  // Kept as goods the shop does not count any more.
  if (move.reason === "uncounted") Object.assign(effects, { goods: -value, income: 0, expenses: 0 });
  const pieces = Number(move.delta) || 0;
  return {
    id: "stock_" + move.id,
    source: "stock",
    sourceId: move.id,
    ledgerType: "stock_count_adjustment",
    label: BUSINESS_LEDGER_LABELS.stock_count_adjustment,
    description: nameOf(move) + (pieces ? " " + (pieces > 0 ? "+" : "−") + Math.abs(pieces) : "") + ": " + reason.toLowerCase(),
    amount: Math.abs(value),
    date: kenyaDate(move.createdAt),
    createdAt: move.createdAt,
    createdBy: move.actor || "",
    account: "unassigned",
    paymentMethod: "",
    reason: move.note || "",
    accountingEffects: effects,
  };
}

/** Money that a count found missing or extra, one entry for each account. */
function countEntries(counts, entries) {
  const made = [];
  let next = 0;
  const have = Object.fromEntries(COUNTED_ACCOUNTS.map((account) => [account, 0]));
  const take = (entry) => {
    for (const account of COUNTED_ACCOUNTS) have[account] += businessLedgerAccountEffect(entry, account);
  };
  counts.forEach((count, order) => {
    while (next < entries.length && entries[next].at < count.at) take(entries[next++]);
    count.expected = {};
    for (const account of COUNTED_ACCOUNTS) {
      count.expected[account] = money(have[account]);
      const difference = money(count[account] - have[account]);
      have[account] = count[account];
      if (!difference) continue;
      // The first count is what the shop started with. Before version 2.5 nobody
      // was asked for a reason, so older differences are not called a loss.
      const first = order === 0;
      count.first = first;
      const old = first || count.old;
      made.push({
        id: "count_" + count.id + "_" + account,
        source: "count",
        sourceId: count.id,
        ledgerType: first ? "opening_balance" : "cash_adjustment",
        label: first ? "Money in the shop at the first count" : difference < 0 ? "Money short" : "Money over",
        description: first ? "" : count.reason || (count.old ? "Opening count, no reason recorded" : "No reason recorded"),
        amount: Math.abs(difference),
        date: count.date,
        at: count.at,
        createdAt: count.createdAt || "",
        createdBy: count.createdBy || "",
        account,
        paymentMethod: account,
        accountingEffects: effectsOf({ cash: difference, ownerEquity: old ? difference : 0, income: old ? 0 : Math.max(0, difference), expenses: old ? 0 : Math.max(0, -difference) }),
      });
    }
  });
  return made;
}

/**
 * `more`: { moves, counts, start }: stock movements, saved money counts, and the
 * record of what the stock was worth when the books started.
 */
export function buildBusinessLedgerData(
  finances,
  sales,
  customerTransactions = [],
  items = [],
  shoeSizes = [],
  businessDays = [],
  elsewhereValue = 0, // stock cost held at the business's other stores
  { moves = [], counts: savedCounts = [], start = null } = {},
) {
  const itemById = new Map(items.map((item) => [String(item.id), item]));
  const balances = allBalances(sales, customerTransactions);
  for (const balance of balances.values()) balance.byKey = new Map(balance.rows.map((row) => [row.key, row]));

  const entries = [];
  for (const sale of sales) entries.push(...saleEntries(sale, itemById, balances));
  for (const txn of customerTransactions) entries.push(customerEntry(txn, balances));
  const hasReversals = finances.some((entry) => entry.reversalOf != null);
  for (const entry of finances)
    entries.push(financeEntry(entry, entry.reversalOf == null && hasReversals && isLedgerEntryReversed(entry, finances)));
  const sizeById = new Map(shoeSizes.map((size) => [String(size.id), size]));
  const nameOf = (move) => {
    const item = itemById.get(String(move.itemId));
    const size = move.sizeId ? sizeById.get(String(move.sizeId)) : null;
    return (item?.name || item?.code || "Item") + (size ? ", size " + size.size : "");
  };
  for (const move of moves) entries.push(stockEntry(move, nameOf));

  let list = entries.filter(Boolean);
  for (const entry of list) {
    entry.cashEffect = Number(entry.accountingEffects.cash) || 0;
    entry.at = movedAt(entry);
  }
  const counts = moneyCounts(businessDays, savedCounts);
  // An older "opening balance" typed on the day of a count is what was counted.
  const oldCount = new Map(counts.filter((count) => count.old).map((count) => [count.date, count.at]));
  for (const entry of list) if (entry.ledgerType === "opening_balance" && oldCount.has(entry.date)) entry.at = oldCount.get(entry.date) - 1;
  const byTime = (a, b) => a.at - b.at || String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  list.sort(byTime);
  const differences = countEntries(counts, list);
  for (const entry of differences) entry.cashEffect = entry.accountingEffects.cash;
  if (differences.length) list = [...list, ...differences].sort(byTime);

  // What nothing on record explains is the stock from before the books started.
  const stock = businessLedgerStockValue(items, shoeSizes, worthReader(moves, items));
  stock.value = money(stock.value + elsewhereValue);
  const explained = money(list.reduce((sum, entry) => sum + entry.accountingEffects.stock, 0));
  const before = money(stock.value - explained);
  const startValue = start ? money(start.stock) : before;
  if (startValue)
    list.unshift({
      id: "opening_stock",
      source: "stock",
      sourceId: null,
      ledgerType: "opening_stock",
      label: BUSINESS_LEDGER_LABELS.opening_stock,
      description: "",
      amount: Math.abs(startValue),
      date: "",
      at: 0,
      createdAt: "",
      createdBy: "",
      account: "unassigned",
      paymentMethod: "",
      cashEffect: 0,
      accountingEffects: effectsOf({ stock: startValue, ownerEquity: startValue }),
    });

  const accountBalances = Object.fromEntries(Object.keys(BUSINESS_LEDGER_ACCOUNTS).map((account) => [account, 0]));
  const totals = effectsOf();
  let moneyIn = 0;
  let moneyOut = 0;
  let countDifference = 0;
  for (const entry of list) {
    entry.direction = entry.ledgerType === "account_transfer" ? "transfer" : entry.cashEffect > 0 ? "in" : entry.cashEffect < 0 ? "out" : "memo";
    entry.poolEffect = businessLedgerPoolEffect(entry);
    // The date the money moved; for everything else, the date it belongs to.
    entry.moneyDate = entry.source === "count" ? entry.date : entry.at ? kenyaDate(entry.at) : entry.date;
    for (const account of Object.keys(accountBalances)) accountBalances[account] += businessLedgerAccountEffect(entry, account);
    for (const field of EFFECT_FIELDS) totals[field] += entry.accountingEffects[field] || 0;
    if (entry.source === "count") countDifference += entry.ledgerType === "opening_balance" ? 0 : entry.poolEffect;
    else if (entry.poolEffect > 0 || entry.exchange) moneyIn += entry.poolEffect; // Goods for goods cancel out.
    else moneyOut -= entry.poolEffect;
  }
  for (const account of Object.keys(accountBalances)) accountBalances[account] = money(accountBalances[account]);
  for (const field of EFFECT_FIELDS) totals[field] = money(totals[field]);
  const currentBalance = money(COUNTED_ACCOUNTS.reduce((sum, account) => sum + accountBalances[account], 0));
  const sides = twoSides(totals);
  list.reverse();
  return {
    entries: list,
    counts,
    moneyIn: money(moneyIn),
    moneyOut: money(moneyOut),
    countDifference: money(countDifference),
    currentBalance,
    accountBalances,
    stockValue: stock.value,
    unknownStockCostCount: stock.unknownCostCount,
    /** Stock value that changed since the books started, with nothing on record behind it. */
    unexplainedStock: money(before - startValue) || 0,
    stockAtStart: before,
    sides,
    // Goods that were never counted may be sold already, so they are not relied on here.
    netBusinessPosition: money(sides.has - sides.owes - totals.goods),
    balances,
    ...totals,
  };
}
