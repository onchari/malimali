// Shared Business Fund Pool allocation and transaction-time balance checks.

import { money } from "../core/format.js";
import { commit } from "../db/commit.js";
import { buildBusinessLedgerData } from "./ledger-data.js";
import { BUSINESS_FUND_DRAW_ORDER } from "./ledger-config.js";

const BALANCE_STORES = ["finances", "sales", "customer_txns", "business_days", "app_settings"];

export function allocateBusinessFundPool(amount, balances) {
  let left = money(amount);
  const allocations = [];
  for (const account of BUSINESS_FUND_DRAW_ORDER) {
    const available = Math.max(0, money(Number(balances[account]) || 0));
    const part = money(Math.min(left, available));
    if (part > 0) allocations.push({ account, amount: part });
    left = money(left - part);
    if (!left) break;
  }
  return { allocations, shortfall: left };
}

/** Rebuild a confirmed allocation against the balances inside its write transaction. */
export function refreshBusinessFundAllocation(funding, balances) {
  if (!funding) return null;
  const amount = money(funding.amount);
  let allocations;
  let shortfall;
  if (funding.pool === false) {
    shortfall = money(Math.max(0, amount - Math.max(0, Number(balances[funding.account]) || 0)));
    allocations = [{ account: funding.account, amount }];
  } else {
    ({ allocations, shortfall } = allocateBusinessFundPool(amount, balances));
    if (shortfall > 0) {
      const fallback = allocations.find((part) => part.account === funding.account);
      if (fallback) {
        fallback.amount = money(fallback.amount + shortfall);
        fallback.shortfall = shortfall;
      } else allocations.push({ account: funding.account, amount: shortfall, shortfall });
    }
  }
  if (shortfall > Number(funding.maxShortfall || 0))
    throw new Error("Account balances changed while saving. Check the Business Fund Pool and try again");
  funding.allocations = allocations;
  funding.shortfall = shortfall;
  return funding;
}

/** Validate and refresh the proposed allocation immediately before saving it. */
export function commitWithBusinessFunds(stores, funding, work) {
  return commit([...stores, ...BALANCE_STORES], async (t) => {
    if (funding) {
      const [finances, sales, customerTransactions, businessDays, settings] =
        await Promise.all(BALANCE_STORES.map((store) => t.all(store)));
      const counts = settings
        .filter((row) => String(row.id).startsWith("rec:moneycount:"))
        .map((row) => ({ ...JSON.parse(row.json), id: row.id }));
      const books = buildBusinessLedgerData(
        finances,
        sales,
        customerTransactions,
        [],
        [],
        businessDays,
        0,
        { counts },
      );
      refreshBusinessFundAllocation(funding, books.accountBalances);
    }
    return work(t);
  });
}

