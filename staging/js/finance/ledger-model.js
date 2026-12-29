// Ledger accounting rules, balances and stock value.

import { BUSINESS_MONEY_POOL_ACCOUNTS } from "./ledger-config.js";
import { buildBusinessLedgerData } from "./ledger-data.js";

export function businessLedgerEffects(type, amount, adjustmentDirection = "in") {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return null;
  const effects = {
    cash: 0,
    customerDeposits: 0,
    supplierAdvances: 0,
    supplierPayables: 0,
    customerReceivables: 0,
    vouchers: 0,
    loans: 0,
    taxesPayable: 0,
    equipment: 0,
    ownerEquity: 0,
    income: 0,
    expenses: 0,
    stockCostAdjustments: 0,
  };
  const apply = (field, multiplier) => {
    effects[field] = value * multiplier;
  };
  const cashIn = () => apply("cash", 1);
  const cashOut = () => apply("cash", -1);
  switch (type) {
    case "opening_balance":
    case "injection":
    case "investment":
      cashIn();
      if (type !== "opening_balance") apply("ownerEquity", 1);
      break;
    case "loan_received":
      cashIn();
      apply("loans", 1);
      break;
    case "other_income":
      cashIn();
      apply("income", 1);
      break;
    case "expense":
    case "wages":
    case "rent":
    case "damages":
      cashOut();
      apply("expenses", 1);
      break;
    case "withdrawal":
    case "personal_usage":
      cashOut();
      apply("ownerEquity", -1);
      break;
    case "loan_repayment":
      cashOut();
      apply("loans", -1);
      break;
    case "customer_deposit":
      cashIn();
      apply("customerDeposits", 1);
      break;
    case "customer_payment":
      cashIn();
      apply("customerReceivables", -1);
      break;
    case "stock_purchase":
      cashOut();
      break;
    case "customer_deposit_applied":
      apply("customerDeposits", -1);
      apply("customerReceivables", -1);
      break;
    case "customer_deposit_refund":
      cashOut();
      apply("customerDeposits", -1);
      break;
    case "supplier_advance":
      cashOut();
      apply("supplierAdvances", 1);
      break;
    case "supplier_advance_settled":
      apply("supplierAdvances", -1);
      break;
    case "supplier_credit_purchase":
      apply("supplierPayables", 1);
      break;
    case "supplier_payment":
      cashOut();
      apply("supplierPayables", -1);
      break;
    case "supplier_return_refund":
      cashIn();
      break;
    case "supplier_return_credit":
      apply("supplierPayables", -1);
      break;
    case "supplier_rebate":
      cashIn();
      apply("stockCostAdjustments", -1);
      break;
    case "supplier_freight":
      cashOut();
      apply("stockCostAdjustments", 1);
      break;
    case "owner_stock_contribution":
      apply("ownerEquity", 1);
      break;
    case "stock_business_use":
    case "stock_donation":
    case "stock_writeoff":
      apply("expenses", 1);
      break;
    case "owner_stock_withdrawal":
      apply("ownerEquity", -1);
      break;
    case "stock_count_adjustment":
      if (adjustmentDirection === "out") apply("expenses", 1);
      else apply("income", 1);
      break;
    case "stock_transfer":
      break;
    case "bad_debt":
      apply("customerReceivables", -1);
      apply("expenses", 1);
      break;
    case "voucher_sale":
      cashIn();
      apply("vouchers", 1);
      break;
    case "voucher_redemption":
      apply("vouchers", -1);
      apply("customerReceivables", -1);
      break;
    case "customer_deposit_forfeit":
      apply("customerDeposits", -1);
      apply("income", 1);
      break;
    case "tax_collected":
      cashIn();
      apply("taxesPayable", 1);
      break;
    case "tax_remittance":
      cashOut();
      apply("taxesPayable", -1);
      break;
    case "equipment_purchase":
      cashOut();
      apply("equipment", 1);
      break;
    case "equipment_contribution":
      apply("equipment", 1);
      apply("ownerEquity", 1);
      break;
    case "depreciation":
      apply("equipment", -1);
      apply("expenses", 1);
      break;
    case "cash_adjustment":
      apply("cash", adjustmentDirection === "out" ? -1 : 1);
      apply(adjustmentDirection === "out" ? "expenses" : "income", 1);
      break;
    case "account_transfer":
      break;
    default:
      return null;
  }
  return effects;
}

export function normalizeBusinessLedgerAccount(account) {
  const value = String(account || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "");
  if (value === "mpesa" || value === "mobilemoney") return "mpesa";
  if (value === "bank") return "bank";
  if (value === "till" || value === "card") return "till";
  if (value === "cash") return "cash";
  return "unassigned";
}

export function businessLedgerPoolEffect(entry) {
  if (entry.ledgerType === "account_transfer") {
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) return 0;
    const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
    const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
    return (
      (BUSINESS_MONEY_POOL_ACCOUNTS.has(toAccount) ? amount : 0) -
      (BUSINESS_MONEY_POOL_ACCOUNTS.has(fromAccount) ? amount : 0)
    );
  }
  const account = normalizeBusinessLedgerAccount(
    entry.account || entry.paymentMethod || "cash",
  );
  return BUSINESS_MONEY_POOL_ACCOUNTS.has(account)
    ? Number(entry.cashEffect || 0)
    : 0;
}

export function businessLedgerAccountEffect(entry, account) {
  const targetAccount = normalizeBusinessLedgerAccount(account);
  if (entry.ledgerType === "account_transfer") {
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) return 0;
    const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
    const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
    return (toAccount === targetAccount ? amount : 0) -
      (fromAccount === targetAccount ? amount : 0);
  }
  return normalizeBusinessLedgerAccount(
    entry.account || entry.paymentMethod || "cash",
  ) === targetAccount
    ? Number(entry.cashEffect || 0)
    : 0;
}

/** Money recorded in one account: the last opening count plus what moved since. */
export function businessLedgerAccountFunds(entries, businessDays, account) {
  const target = normalizeBusinessLedgerAccount(account);
  const opening = businessDays
    .filter((day) => day.reconciliation?.opening?.[target] != null)
    .map((day) => ({
      date: String(day.businessDate || day.business_date || ""),
      amount: Number(day.reconciliation.opening[target]) || 0,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))[0];
  return entries
    .filter((entry) => !opening || String(entry.date || "").slice(0, 10) >= opening.date)
    .reduce((total, entry) => total + businessLedgerAccountEffect(entry, target), opening?.amount || 0);
}

/**
 * Has this entry been reversed? Record numbers differ on every phone, so the
 * cloud ID decides. Older reversals saved only the number and are matched by
 * what they say.
 */
export function isLedgerEntryReversed(original, finances) {
  const copies = (reversal) =>
    finances.filter(
      (entry) =>
        !entry.reversalOf &&
        reversal.description === "Reversal: " + entry.description &&
        Number(reversal.amount) === Number(entry.amount),
    );
  return finances.some((entry) => {
    if (entry.reversalOf == null) return false;
    if (entry.reversalOfFbId) return entry.reversalOfFbId === original.fbId;
    const matches = copies(entry);
    const exact = matches.find((match) => String(match.id) === String(entry.reversalOf));
    return exact ? exact.id === original.id : matches.some((match) => match.id === original.id);
  });
}

export function businessLedgerAccountBalance(entries, account) {
  return entries.reduce(
    (total, entry) => total + businessLedgerAccountEffect(entry, account),
    0,
  );
}

export function businessLedgerBalanceAnchors(businessDays) {
  return businessDays
    .map((day) => {
      const date = String(day.businessDate || day.business_date || "").slice(
        0,
        10,
      );
      const opening = day.reconciliation?.opening;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !opening) return null;
      const amounts = ["cash", "till", "mpesa"].map((key) =>
        opening[key] == null || opening[key] === ""
          ? NaN
          : Number(opening[key]),
      );
      if (amounts.some((amount) => !Number.isFinite(amount) || amount < 0))
        return null;
      return {
        date,
        total: amounts.reduce((sum, amount) => sum + amount, 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function businessLedgerLatestBalanceAnchor(anchors, asOfDate) {
  const eligible = anchors.filter(
    (anchor) => !asOfDate || anchor.date <= asOfDate,
  );
  return eligible.length ? eligible[eligible.length - 1] : null;
}

export function businessLedgerAvailableFunds(entries, anchors, asOfDate) {
  const anchor = businessLedgerLatestBalanceAnchor(anchors, asOfDate);
  let balance = anchor
    ? anchor.total
    : entries.reduce((total, entry) => {
        if (entry.ledgerType !== "opening_balance") return total;
        const date = String(entry.date || "").slice(0, 10);
        if (asOfDate && date && date > asOfDate) return total;
        return total + businessLedgerPoolEffect(entry);
      }, 0);
  for (const entry of entries) {
    const date = String(entry.date || "").slice(0, 10);
    if (asOfDate && date && date > asOfDate) continue;
    if (anchor) {
      if (!date || date < anchor.date) continue;
      if (entry.ledgerType === "opening_balance" && date === anchor.date)
        continue;
    } else if (entry.ledgerType === "opening_balance") {
      continue;
    }
    balance += businessLedgerPoolEffect(entry);
  }
  return balance;
}

export function businessLedgerRecordedValue(...values) {
  const value = values.find((candidate) => candidate != null && candidate !== "");
  return value === undefined ? NaN : Number(value);
}

export function businessLedgerStockValue(items, shoeSizes) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  let unknownCostCount = 0;
  for (const item of items) {
    if (item.isRecord || item.archived) continue;
    const unitCost = businessLedgerRecordedValue(
      item.buyPrice,
      item.buy,
      item.defaultBuy,
    );
    if (item.isShoe) {
      for (const size of sizesByItem.get(String(item.id)) || []) {
        const rawQty = size.qty ?? 0;
        const qty = rawQty === "" ? NaN : Number(rawQty);
        const cost = businessLedgerRecordedValue(
          size.buyPrice,
          size.buy,
          unitCost,
        );
        if (!Number.isFinite(qty) || qty <= 0) continue;
        if (Number.isFinite(cost) && cost >= 0) value += qty * cost;
        else unknownCostCount += 1;
      }
      continue;
    }
    const rawQty = item.qty ?? 0;
    const qty = rawQty === "" ? NaN : Number(rawQty);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    if (Number.isFinite(unitCost) && unitCost >= 0) value += qty * unitCost;
    else unknownCostCount += 1;
  }
  return { value, unknownCostCount };
}

export function businessLedgerStockRetailValue(items, shoeSizes) {
  const sizesByItem = new Map();
  for (const size of shoeSizes) {
    const key = String(size.itemId || "");
    if (!sizesByItem.has(key)) sizesByItem.set(key, []);
    sizesByItem.get(key).push(size);
  }
  let value = 0;
  for (const item of items) {
    if (item.isRecord || item.archived) continue;
    const unitPrice = businessLedgerRecordedValue(
      item.sellPrice,
      item.sell,
      item.defaultSell,
    );
    const quantities = item.isShoe
      ? (sizesByItem.get(String(item.id)) || []).map((size) => {
          const rawPrice = size.sellPrice ?? size.sell;
          return {
            qty: size.qty ?? 0,
            price: businessLedgerRecordedValue(rawPrice, unitPrice),
          };
        })
      : [{ qty: item.qty ?? 0, price: unitPrice }];
    for (const stock of quantities) {
      const qty = stock.qty === "" ? NaN : Number(stock.qty);
      const price =
        stock.price == null || stock.price === "" ? NaN : Number(stock.price);
      if (Number.isFinite(qty) && qty > 0 && Number.isFinite(price) && price >= 0)
        value += qty * price;
    }
  }
  return value;
}

export function businessLedgerStockPurchaseSummary(finances, businessDate) {
  const purchaseTypes = new Set([
    "stock_purchase",
    "supplier_credit_purchase",
    "supplier_advance_settled",
  ]);
  const adjustmentTypes = new Set([
    "supplier_return_refund",
    "supplier_return_credit",
    "supplier_rebate",
  ]);
  const entries = buildBusinessLedgerData(finances, [], []).entries.filter(
    (entry) => (entry.date || "").slice(0, 10) === businessDate,
  );
  const purchases = entries.filter((entry) =>
    purchaseTypes.has(entry.ledgerType) && !entry.reversalOf,
  );
  const value = entries.reduce((total, entry) => {
    if (purchaseTypes.has(entry.ledgerType))
      return entry.reversalOf ? total - entry.amount : total + entry.amount;
    if (entry.ledgerType === "supplier_freight") return total + entry.amount;
    if (adjustmentTypes.has(entry.ledgerType)) return total - entry.amount;
    return total;
  }, 0);
  return { count: purchases.length, value };
}
