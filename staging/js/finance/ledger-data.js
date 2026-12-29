// Builds ledger entries from sales, finances and customer payments.

import { todayDateStr } from "../core/format.js";
import {
  BUSINESS_LEDGER_ACCOUNTS,
  BUSINESS_LEDGER_LABELS,
} from "./ledger-config.js";
import {
  businessLedgerAvailableFunds,
  businessLedgerBalanceAnchors,
  businessLedgerEffects,
  businessLedgerLatestBalanceAnchor,
  businessLedgerPoolEffect,
  businessLedgerStockValue,
  isLedgerEntryReversed,
  normalizeBusinessLedgerAccount,
} from "./ledger-model.js";
import { _historySaleDate } from "../sales/history-range.js";
import { _businessDaySalesTotals } from "../day/day-totals.js";

export function buildBusinessLedgerData(
  finances,
  sales,
  customerTransactions = [],
  items = [],
  shoeSizes = [],
  businessDays = [],
  elsewhereValue = 0, // stock cost held at the business's other stores
) {
  const entries = [];
  const totals = {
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
  const itemById = new Map(items.map((item) => [String(item.id), item]));
  const addEntry = (entry, effects) => {
    entry.accountingEffects = effects;
    entry.cashEffect = Number(effects.cash || 0);
    entry.poolEffect = businessLedgerPoolEffect(entry);
    entry.direction =
      entry.ledgerType === "account_transfer"
        ? "transfer"
        : entry.cashEffect > 0
          ? "in"
          : entry.cashEffect < 0
            ? "out"
            : "memo";
    entries.push(entry);
  };

  for (const sale of sales) {
    const saleTotals = _businessDaySalesTotals([sale]);
    if (saleTotals.unknownRevenue > 0) continue;
    const revenue = saleTotals.revenue;
    const rawQty = sale.qty == null || sale.qty === "" ? 1 : Number(sale.qty);
    const qty = Number.isFinite(rawQty) && (rawQty >= 0 || sale.refundOf) ? rawQty : 0;
    const item = itemById.get(String(sale.itemId));
    const isRecord =
      sale.isRecord === undefined || sale.isRecord === null
        ? Boolean(item?.isRecord)
        : Boolean(sale.isRecord);
    const rawBuyPrice = sale.buyPrice ?? item?.buyPrice ?? item?.buy;
    const buyPrice =
      rawBuyPrice == null || rawBuyPrice === "" ? NaN : Number(rawBuyPrice);
    const cogs =
      isRecord || (sale.refundOf && !sale.returnedToStock) || !Number.isFinite(buyPrice) || buyPrice < 0
        ? 0
        : buyPrice * qty;
    const defaultMethod = String(sale.paymentMethod || "cash").toLowerCase();
    const savedTenders = Array.isArray(sale.paymentBreakdown)
      ? sale.paymentBreakdown
          .filter(
            (tender) =>
              tender &&
              Number.isFinite(Number(tender.amount)) &&
              Number(tender.amount) > 0,
          )
          .map((tender) => ({
            method: String(tender.method || defaultMethod).toLowerCase(),
            amount: Number(tender.amount),
          }))
      : [];
    const tenders = savedTenders.length
      ? savedTenders
      : [{ method: defaultMethod, amount: revenue }];
    tenders.forEach((tender, index) => {
      const isCredit = tender.method === "credit";
      const isDeposit = tender.method === "customer_deposit";
      const isVoucher = tender.method === "voucher";
      const effects = businessLedgerEffects("other_income", Math.abs(tender.amount));
      if (!effects) return;
      effects.cash =
        isCredit || isDeposit || isVoucher ? 0 : tender.amount;
      effects.income = index === 0 ? revenue : 0;
      effects.customerReceivables = isCredit ? tender.amount : 0;
      effects.customerDeposits = isDeposit ? -tender.amount : 0;
      effects.vouchers = isVoucher ? -tender.amount : 0;
      effects.expenses = index === 0 ? cogs : 0;
      const ledgerType = isCredit
        ? "credit_sale"
        : isDeposit
          ? "deposit_sale"
          : isVoucher
            ? "voucher_redemption_sale"
            : "sale";
      addEntry(
        {
          id:
            "sale_" +
            sale.id +
            (tenders.length > 1 ? "_tender_" + index : ""),
          source: "sale",
          sourceId: sale.id,
          ledgerType,
          label: BUSINESS_LEDGER_LABELS[ledgerType],
          description:
            (sale.refundOf ? "Refund: " : "") +
            (sale.itemName || sale.itemCode || "Item") +
            " x " +
            Math.abs(sale.qty || 1),
          amount: tender.amount,
          party: sale.customerName || "",
          costOfGoodsSold: index === 0 ? cogs : 0,
          date: _historySaleDate(sale) || "",
          createdAt: sale.date || sale.createdAt || "",
          createdBy: sale.soldBy || "",
          account: normalizeBusinessLedgerAccount(tender.method),
          paymentMethod: tender.method,
        },
        effects,
      );
    });
  }

  for (const transaction of customerTransactions) {
    const amount = Number(transaction.amount);
    // [cash, owed by customers, held as deposits]
    const [cash, owed, held] =
      {
        payment: [1, -1, 0],
        deposit: [1, 0, 1],
        deposit_refund: [-1, 0, -1],
        write_off: [0, -1, 0],
      }[transaction.type] || [];
    if (cash == null || !Number.isFinite(amount) || amount <= 0) continue;
    const ledgerType = {
      payment: "customer_payment",
      deposit: "customer_deposit",
      deposit_refund: "customer_deposit_refund",
      write_off: "bad_debt",
    }[transaction.type];
    const effects = {
      cash: amount * cash,
      customerDeposits: amount * held,
      supplierAdvances: 0,
      supplierPayables: 0,
      customerReceivables: amount * owed,
      vouchers: 0,
      loans: 0,
      taxesPayable: 0,
      equipment: 0,
      ownerEquity: 0,
      income: 0,
      expenses: transaction.type === "write_off" ? amount : 0,
      stockCostAdjustments: 0,
    };
    addEntry(
      {
        id: "customer_payment_" + transaction.id,
        source: "customer_payment",
        sourceId: transaction.id,
        ledgerType,
        label: BUSINESS_LEDGER_LABELS[ledgerType],
        description:
          (transaction.customerName || "Customer") +
          ": " +
          BUSINESS_LEDGER_LABELS[ledgerType] +
          (transaction.note ? ": " + transaction.note : ""),
        amount,
        createdAt: transaction.createdAt || "",
        createdBy: transaction.createdBy || "",
        date: transaction.date || (transaction.createdAt || "").split("T")[0],
        account: normalizeBusinessLedgerAccount(
          transaction.paymentMethod || "cash",
        ),
        paymentMethod: transaction.paymentMethod || "cash",
      },
      effects,
    );
  }

  const legacyTypes = {
    injection: "injection",
    investment: "investment",
    stock_purchase: "stock_purchase",
    expense: "expense",
    other: "expense",
    withdrawal: "withdrawal",
  };
  const hasReversals = finances.some((entry) => entry.reversalOf != null);
  for (const entry of finances) {
    const ledgerType =
      entry.type === "ledger_entry"
        ? entry.ledgerType
        : legacyTypes[entry.type];
    if (!ledgerType) continue;
    const amount = Number(entry.amount);
    if (!Number.isFinite(amount) || amount < 0) continue;
    let effects =
      entry.accountingEffects ||
      (ledgerType === "stock_purchase"
        ? {
            cash: -amount,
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
          }
        : businessLedgerEffects(ledgerType, amount, entry.adjustmentDirection));
    if (!effects) continue;
    const label = BUSINESS_LEDGER_LABELS[ledgerType] || "Business transaction";
    addEntry(
      {
        id: "finance_" + entry.id,
        source: entry.type === "ledger_entry" ? "ledger" : "finance",
        sourceId: entry.id,
        ledgerType,
        label,
        cashFlowType: entry.cashFlowType || "",
        description: entry.description || label,
        amount,
        date: entry.date || (entry.createdAt || "").split("T")[0],
        createdAt: entry.createdAt || "",
        createdBy: entry.createdBy || "",
        account: normalizeBusinessLedgerAccount(
          entry.account || entry.paymentMethod || "cash",
        ),
        paymentMethod: entry.paymentMethod || entry.account || "",
        reference: entry.reference || "",
        party: entry.party || "",
        reversalOf: entry.reversalOf || null,
        reversed: !entry.reversalOf && hasReversals && isLedgerEntryReversed(entry, finances),
        fromAccount: entry.fromAccount || "",
        toAccount: entry.toAccount || "",
        locationFrom: entry.locationFrom || "",
        locationTo: entry.locationTo || "",
        stockQty: Number(entry.stockQty || 0),
      },
      effects,
    );
  }

  entries.sort(
    (a, b) =>
      new Date(a.date || 0).getTime() - new Date(b.date || 0).getTime() ||
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")),
  );
  const accountBalances = Object.fromEntries(
    Object.keys(BUSINESS_LEDGER_ACCOUNTS).map((account) => [account, 0]),
  );
  for (const entry of entries) {
    const effect = entry.accountingEffects;
    if (entry.ledgerType === "account_transfer") {
      const fromAccount = normalizeBusinessLedgerAccount(entry.fromAccount);
      const toAccount = normalizeBusinessLedgerAccount(entry.toAccount);
      accountBalances[fromAccount] -= entry.amount;
      accountBalances[toAccount] += entry.amount;
    } else {
      accountBalances[entry.account] += entry.cashEffect;
    }
    for (const key of Object.keys(totals))
      totals[key] += Number(effect[key] || 0);
    entry.balance = Object.values(accountBalances).reduce(
      (total, value) => total + value,
      0,
    );
  }
  let openingBalance = entries.reduce(
    (total, entry) =>
      entry.ledgerType === "opening_balance"
        ? total + businessLedgerPoolEffect(entry)
        : total,
    0,
  );
  const moneyIn = entries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, businessLedgerPoolEffect(entry))),
    0,
  );
  const moneyOut = entries.reduce(
    (total, entry) =>
      total +
      (entry.ledgerType === "opening_balance"
        ? 0
        : Math.max(0, -businessLedgerPoolEffect(entry))),
    0,
  );
  const balanceAnchors = businessLedgerBalanceAnchors(businessDays);
  const currentAsOfDate =
    typeof todayDateStr === "function" ? todayDateStr() : undefined;
  const latestAnchor = businessLedgerLatestBalanceAnchor(
    balanceAnchors,
    currentAsOfDate,
  );
  openingBalance = latestAnchor ? latestAnchor.total : openingBalance;
  const netCashMovement = moneyIn - moneyOut;
  const currentBalance = businessLedgerAvailableFunds(
    entries,
    balanceAnchors,
    currentAsOfDate,
  );
  entries.sort(
    (a, b) =>
      new Date(b.date || 0).getTime() - new Date(a.date || 0).getTime() ||
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")),
  );
  const stock = businessLedgerStockValue(items, shoeSizes);
  stock.value += elsewhereValue;
  const netBusinessPosition =
    currentBalance +
    accountBalances.bank +
    stock.value +
    totals.customerReceivables +
    totals.supplierAdvances +
    totals.equipment +
    totals.stockCostAdjustments -
    totals.customerDeposits -
    totals.vouchers -
    totals.supplierPayables -
    totals.loans -
    totals.taxesPayable;
  return {
    entries,
    openingBalance,
    moneyIn,
    moneyOut,
    netCashMovement,
    currentBalance,
    balanceAnchors,
    availableFundsOpening: openingBalance,
    accountBalances,
    stockValue: stock.value,
    unknownStockCostCount: stock.unknownCostCount,
    netBusinessPosition,
    ...totals,
  };
}
