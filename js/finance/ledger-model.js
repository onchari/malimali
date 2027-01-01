// Ledger accounting rules, balances and stock value.
//
// Every entry has two equal sides. What the shop has: money, stock, goods bought
// without counting them, what customers owe, supplier advances and equipment.
// Where it came from: what the shop owes, the owner's money, and profit.

import { kenyaDate, money } from "../core/format.js";
import { BUSINESS_MONEY_POOL_ACCOUNTS } from "./ledger-config.js";

const HAS = ["cash", "stock", "goods", "customerReceivables", "supplierAdvances", "equipment"];
const OWES = ["customerDeposits", "supplierPayables", "vouchers", "loans", "taxesPayable"];
export const EFFECT_FIELDS = [...HAS, ...OWES, "ownerEquity", "income", "expenses"];

/** An entry's effects with every field, zero unless given. */
export const effectsOf = (changes = {}) => ({ ...Object.fromEntries(EFFECT_FIELDS.map((field) => [field, 0])), ...changes });

/** The two sides of some effects or totals. `difference` is zero when they agree. */
export function twoSides(effects) {
  const sum = (fields) => money(fields.reduce((total, field) => total + (Number(effects[field]) || 0), 0));
  const has = sum(HAS);
  const owes = sum(OWES);
  const profit = money((Number(effects.income) || 0) - (Number(effects.expenses) || 0));
  const owner = money(effects.ownerEquity);
  return { has, owes, owner, profit, difference: money(has - owes - owner - profit) || 0 };
}

// What each kind of entry does with its amount: + goes up, - goes down.
const RULES = {
  opening_balance: "+cash +ownerEquity",
  injection: "+cash +ownerEquity",
  investment: "+cash +ownerEquity",
  loan_received: "+cash +loans",
  other_income: "+cash +income",
  expense: "-cash +expenses",
  wages: "-cash +expenses",
  rent: "-cash +expenses",
  damages: "-cash +expenses",
  loan_interest: "-cash +expenses",
  withdrawal: "-cash -ownerEquity",
  personal_usage: "-cash -ownerEquity",
  loan_repayment: "-cash -loans",
  customer_deposit: "+cash +customerDeposits",
  customer_payment: "+cash -customerReceivables",
  customer_deposit_applied: "-customerDeposits -customerReceivables",
  customer_deposit_refund: "-cash -customerDeposits",
  customer_deposit_forfeit: "-customerDeposits +income",
  // Goods paid for without adding them to the counted stock.
  stock_purchase: "-cash +goods",
  goods_used: "-goods +expenses",
  supplier_advance: "-cash +supplierAdvances",
  supplier_advance_settled: "-supplierAdvances +stock",
  supplier_credit_purchase: "+stock +supplierPayables",
  supplier_payment: "-cash -supplierPayables",
  supplier_return_refund: "+cash -stock",
  supplier_return_credit: "-supplierPayables -stock",
  // Older entries that belong to no purchase: they change what the goods cost.
  supplier_rebate: "+cash +income",
  supplier_freight: "-cash +expenses",
  owner_stock_contribution: "+stock +ownerEquity",
  owner_stock_withdrawal: "-stock -ownerEquity",
  stock_business_use: "-stock +expenses",
  stock_donation: "-stock +expenses",
  stock_writeoff: "-stock +expenses",
  stock_transfer: "",
  bad_debt: "-customerReceivables +expenses",
  voucher_sale: "+cash +vouchers",
  voucher_redemption: "-vouchers -customerReceivables",
  tax_collected: "+cash +taxesPayable",
  tax_remittance: "-cash -taxesPayable",
  equipment_purchase: "-cash +equipment",
  equipment_contribution: "+equipment +ownerEquity",
  depreciation: "-equipment +expenses",
  account_transfer: "",
};
const IN_OR_OUT = {
  stock_count_adjustment: ["+stock +income", "-stock +expenses"],
  cash_adjustment: ["+cash +income", "-cash +expenses"],
};

export function businessLedgerEffects(type, amount, adjustmentDirection = "in") {
  const value = Number(amount);
  const rule = IN_OR_OUT[type]?.[adjustmentDirection === "out" ? 1 : 0] ?? RULES[type];
  if (!Number.isFinite(value) || value < 0 || rule == null) return null;
  const changes = {};
  for (const word of rule.split(" ").filter(Boolean)) changes[word.slice(1)] = word[0] === "+" ? value : -value;
  return effectsOf(changes);
}

/** What a saved finance record did. Records from before version 2.5 have no stock side saved. */
export function savedEffects(entry, ledgerType) {
  if (entry.accountingEffects?.stock != null) return effectsOf(entry.accountingEffects);
  const effects = businessLedgerEffects(ledgerType, entry.amount, entry.adjustmentDirection);
  if (!effects) return null;
  // Restocking saved this entry by itself, together with the pieces.
  if (ledgerType === "stock_purchase" && (entry.auto || entry.itemCode)) [effects.stock, effects.goods] = [effects.goods, 0];
  if (entry.reversalOf != null) for (const field of EFFECT_FIELDS) effects[field] = -effects[field] || 0;
  return effects;
}

/** The date an entry belongs to. */
export const entryDate = (entry) => String(entry.date || "").slice(0, 10) || kenyaDate(entry.createdAt);

const accountNames = new Map(); // the few ways an account is written, for thousands of entries
export function normalizeBusinessLedgerAccount(account) {
  if (!accountNames.has(account)) {
    if (accountNames.size > 500) accountNames.clear();
    accountNames.set(account, accountNamed(account));
  }
  return accountNames.get(account);
}

function accountNamed(account) {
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
  if (Array.isArray(entry.accountAllocations))
    return money(
      entry.accountAllocations.reduce(
        (sum, part) =>
          sum +
          (BUSINESS_MONEY_POOL_ACCOUNTS.has(
            normalizeBusinessLedgerAccount(part.account),
          )
            ? Math.sign(Number(entry.cashEffect) || 0) * (Number(part.amount) || 0)
            : 0),
        0,
      ),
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
  if (Array.isArray(entry.accountAllocations))
    return money(
      Math.sign(Number(entry.cashEffect) || 0) *
        entry.accountAllocations.reduce(
          (sum, part) =>
            sum +
            (normalizeBusinessLedgerAccount(part.account) === targetAccount
              ? Number(part.amount) || 0
              : 0),
          0,
        ),
    );
  return normalizeBusinessLedgerAccount(
    entry.account || entry.paymentMethod || "cash",
  ) === targetAccount
    ? Number(entry.cashEffect || 0)
    : 0;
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

/** What counted stock cost, from `worthReader`. Pieces without a cost are counted, not guessed. */
export function businessLedgerStockValue(items, shoeSizes, worth) {
  let value = 0;
  let unknownCostCount = 0;
  const byId = new Map(items.map((item) => [String(item.id), item]));
  const add = ({ qty, value: worthNow, noCost }) => {
    value += worthNow;
    if (qty > 0) unknownCostCount += Math.max(0, noCost);
  };
  for (const item of items) if (!item.isRecord && !item.archived && !item.isShoe) add(worth.item(item));
  for (const size of shoeSizes) {
    const item = byId.get(String(size.itemId));
    if (item && item.isShoe && !item.isRecord && !item.archived) add(worth.size(size));
  }
  return { value: money(value), unknownCostCount };
}

/** Stock bought on one date: how many entries, and their cost less returns. */
export function businessLedgerStockPurchaseSummary(entries, date) {
  const bought = new Set(["stock_purchase", "supplier_credit_purchase", "supplier_advance_settled"]);
  const back = new Set(["supplier_return_refund", "supplier_return_credit", "supplier_rebate"]);
  let value = 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.date !== date) continue;
    const sign = bought.has(entry.ledgerType) || entry.ledgerType === "supplier_freight" ? 1 : back.has(entry.ledgerType) ? -1 : 0;
    value += (entry.reversalOf ? -sign : sign) * entry.amount;
    if (bought.has(entry.ledgerType) && !entry.reversalOf && !entry.reversed) count += 1;
  }
  return { count, value: money(value) };
}

export function businessLedgerRecordedValue(...values) {
  const value = values.find((candidate) => candidate != null && candidate !== "");
  return value === undefined ? NaN : Number(value);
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

