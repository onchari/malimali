// Loads the books: every record that moves money or stock, as one list of
// entries. Pages use this and never add up sales or money records themselves.

import { money, todayDateStr } from "../core/format.js?build=3d98d81207b7";
import { booksVersion, db } from "../db/connection.js?build=3d98d81207b7";
import { commit } from "../db/commit.js?build=3d98d81207b7";
import { dbAll } from "../db/store.js?build=3d98d81207b7";
import { RECORD_STORE, getRecord, listRecords, putRecord } from "../records/store.js?build=3d98d81207b7";
import { stockElsewhere } from "../records/transfers.js?build=3d98d81207b7";
import { buildBusinessLedgerData } from "./ledger-data.js?build=3d98d81207b7";
import { EXPENSE_TYPES } from "./ledger-config.js?build=3d98d81207b7";

export const START_ID = "rec:bookstart:stock";

let latest = { version: null, handle: null, books: null };

/**
 * The books as they are now. One sale refreshes several pages that all ask for
 * them, so they are worked out again only after something in them changed.
 */
export async function loadBooks() {
  const version = booksVersion();
  if (version === null) return makeBooks();
  if (latest.version !== version || latest.handle !== db) {
    const books = makeBooks();
    latest = { version, handle: db, books };
    books.catch(() => (latest = { version: null, handle: null, books: null }));
  }
  const books = await latest.books;
  // Each caller may sort or filter its own lists.
  return { ...books, entries: [...books.entries], sales: [...books.sales] };
}

async function makeBooks() {
  const [finances, sales, txns, items, sizes, days, moves, counts, elsewhere, start] = await Promise.all([
    dbAll("finances"),
    dbAll("sales"),
    dbAll("customer_txns"),
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("business_days"),
    dbAll("stock_moves"),
    listRecords("moneycount"),
    stockElsewhere(),
    getRecord(START_ID),
  ]);
  const books = buildBusinessLedgerData(finances, sales, txns, items, sizes, days, elsewhere, { moves, counts, start });
  return { ...books, sales, txns, finances, items, sizes, days, start };
}

/**
 * Note once what the stock was worth before the books started. From then on, a
 * stock value that moves with nothing on record behind it can be noticed.
 */
export async function startBooks() {
  if (!db || (await getRecord(START_ID))) return;
  const books = await loadBooks();
  if (!books.items.length) return;
  await commit([RECORD_STORE], async (t) => {
    if (!(await t.get(RECORD_STORE, START_ID))) await putRecord(t, { id: START_ID, stock: books.stockAtStart, at: new Date().toISOString() });
  });
}

/** Entries of a period. Give `field` "moneyDate" to go by when the money moved. */
export const entriesBetween = (entries, { from, to }, field = "date") =>
  entries.filter((entry) => (!from || entry[field] >= from) && (!to || entry[field] <= to || !entry[field]));

/**
 * Profit in the two ways the app shows it: on sales (sales less what the goods
 * cost), and after costs (less running costs, lost stock, unpaid debts and money
 * found short). Every page uses this one.
 */
export function profitOf(entries) {
  const parts = { sales: 0, cost: 0, otherIncome: 0, expenses: 0, badDebt: 0, stock: 0, counts: 0, other: 0 };
  for (const entry of entries) {
    const { income, expenses } = entry.accountingEffects;
    if (!income && !expenses) continue;
    const change = income - expenses;
    if (entry.source === "sale") {
      parts.sales += income;
      parts.cost += expenses;
    } else if (entry.source === "count") parts.counts += change;
    else if (entry.source === "stock" || /^(stock_|goods_used|supplier_return)/.test(entry.ledgerType)) parts.stock += change;
    else if (entry.ledgerType === "bad_debt") parts.badDebt += change;
    else if (EXPENSE_TYPES.includes(entry.ledgerType)) parts.expenses += change;
    else if (entry.ledgerType === "other_income") parts.otherIncome += change;
    else parts.other += change;
  }
  for (const key of Object.keys(parts)) parts[key] = money(parts[key]);
  const onSales = money(parts.sales - parts.cost);
  return { ...parts, onSales, afterCosts: money(onSales + parts.otherIncome + parts.expenses + parts.badDebt + parts.stock + parts.counts + parts.other) };
}

export const isFirstMoney = (entry) => entry.source === "count" && entry.ledgerType === "opening_balance";

/** Money of one period: at the start, in, out, short or over, and at the end. They always add up. */
export function moneyBetween(entries, { from, to }, effect = (entry) => entry.poolEffect) {
  const sums = { start: 0, in: 0, out: 0, counts: 0, end: 0 };
  for (const entry of entries) {
    const change = effect(entry);
    if (!change || (to && entry.moneyDate > to)) continue;
    sums.end += change;
    // The first count is what the shop began with, not money found.
    if (isFirstMoney(entry) || (from && entry.moneyDate < from)) sums.start += change;
    else if (entry.source === "count") sums.counts += change;
    else if (change > 0 || entry.exchange) sums.in += change; // Goods for goods cancel out.
    else sums.out -= change;
  }
  for (const key of Object.keys(sums)) sums[key] = money(sums[key]);
  return sums;
}

/** What one account holds now, by the records. */
export const accountHolds = async (account) => (await loadBooks()).accountBalances[account] ?? 0;

/** What the stock was worth at the end of a date, or null when that cannot be known. */
export function stockValueOn(books, date) {
  if (!date || date >= todayDateStr()) return books.stockValue;
  const started = String(books.start?.at || "").slice(0, 10);
  if (!started || date < started) return null;
  return money(books.stockValue - books.unexplainedStock - books.entries.reduce((sum, entry) => sum + (entry.date > date ? entry.accountingEffects.stock : 0), 0));
}
