// The questions before money is recorded: is the date right, did the money move
// today, is the day already closed, and does the account hold that much. Each
// returns null when the person says no, so nothing is saved.

import { askYesNo } from "../ui/ask.js";
import { fmt, kenyaDayStart, money, todayDateStr } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { can } from "../auth/access.js";
import { currentUser } from "../auth/session.js";
import { getRecord } from "../records/store.js";
import { askManager } from "../sales/approval.js";
import { tableDate } from "../ui/data-table.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { accountHolds, loadBooks } from "./books.js";
import { BUSINESS_FUND_DRAW_ORDER, BUSINESS_LEDGER_ACCOUNTS } from "./ledger-config.js";
import { allocateBusinessFundPool } from "./fund-pool.js";

export const MONEY_LIMITS_ID = "rec:limits:money";
const DEFAULTS = { shortage: 200, askDays: 7, managerDays: 31 };

/** Above which shortage a manager agrees, and how old a date may be. */
export async function moneyLimits() {
  const saved = (await getRecord(MONEY_LIMITS_ID)) || {};
  return Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, saved[key] == null || saved[key] === "" ? value : Number(saved[key])]));
}

/** A manager is anyone who may change the permissions list, or manage money beyond their own till. */
const isManager = (user) => user.role === "super";

/** The approving manager, "" when the person is one, or null when refused. */
export const managerAgrees = async (what) => (isManager(currentUser) ? "" : askManager(what, isManager));

const dayRecord = async (date) => (await dbAll("business_days")).find((day) => (day.businessDate || day.business_date) === date);
export const isClosed = async (date) => ["CLOSED", "LOCKED"].includes((await dayRecord(date))?.status);

const askFields = (options) =>
  new Promise((resolve) => showFormSheet({ ...options, save: async (values) => resolve(options.read(values)), cancel: () => resolve(null) }));

/** A reason to change a closed day, or null. */
const closedReason = (date) =>
  askFields({
    title: tableDate(date) + " is closed",
    note: "Its figures change when you save this, and the day will show it was changed after closing.",
    button: "Save anyway",
    fields: [{ name: "reason", label: "Why now?", required: true, wide: true }],
    read: ({ reason }) => ({ afterClose: reason }),
  });

/** For money and stock recorded with today's date. Null when refused, otherwise what to save with it. */
export async function agreeToday() {
  const today = todayDateStr();
  if (!(await isClosed(today))) return {};
  // Someone who may not open or close days has to ask first.
  if (!can("money")) {
    const by = await askManager("Recording this after the day was closed", (user) => can("money", user));
    return by ? { afterClose: "Approved by " + by } : null;
  }
  return closedReason(today);
}

/**
 * Check a date somebody typed. Null when refused, otherwise { date, movedAt?,
 * afterClose?, approvedBy? } to save with the entry. `moves` is false when no
 * money leaves or enters the drawer.
 */
export async function agreeDate(date, { moves = true } = {}) {
  const today = todayDateStr();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) throw new Error("Enter the date");
  if (date > today) throw new Error("The date cannot be in the future");
  if (date === today) {
    const agreed = await agreeToday();
    return agreed && { date, ...agreed };
  }
  const limits = await moneyLimits();
  const days = Math.round((kenyaDayStart(today) - kenyaDayStart(date)) / 86400000);
  const result = { date };
  if (days > limits.managerDays) {
    const by = await managerAgrees("Recording money " + days + " days back");
    if (by === null) return null;
    if (by) result.approvedBy = by;
  }
  const closed = await isClosed(date);
  const openToday = !(await isClosed(today));
  const fields = [];
  if (moves)
    fields.push({
      name: "moved",
      label: "When did the money move?",
      type: "select",
      wide: true,
      options: [["", "Choose one"], ["today", "Today. It changes what is there now"], ["then", "On that date. It was already in the last count"]],
      required: true,
    });
  if (closed) {
    fields.push({ name: "where", label: "Which day should it count for?", type: "select", wide: true, options: [...(openToday ? [["today", "Today, " + tableDate(today)]] : []), ["then", tableDate(date) + ", which is closed"]] });
    fields.push({ name: "reason", label: "Why was it not recorded then?", wide: true, required: true });
  }
  if (!fields.length && days <= limits.askDays) return result;
  return askFields({
    title: days + (days === 1 ? " day ago" : " days ago"),
    note: "You chose " + tableDate(date) + (days > limits.askDays ? ". Check that this is the right date." : "."),
    button: "Continue",
    fields,
    read({ moved, where, reason }) {
      if (where === "today") return { ...result, date: today, note: reason };
      if (moved === "today") result.movedAt = new Date().toISOString();
      if (closed) result.afterClose = reason;
      return result;
    },
  });
}

/** Take one import row's share from an already approved pool allocation. */
export function takeBusinessFundAllocations(allocations, amount) {
  let left = money(amount);
  const remaining = (allocations || []).map((part) => ({ ...part }));
  const taken = [];
  for (const part of remaining) {
    const share = money(Math.min(left, part.amount));
    const shortfallShare = money(Math.min(share, Number(part.shortfall) || 0));
    if (share > 0)
      taken.push({
        account: part.account,
        amount: share,
        ...(shortfallShare > 0 && { shortfall: shortfallShare }),
      });
    part.amount = money(part.amount - share);
    if ("shortfall" in part)
      part.shortfall = money((Number(part.shortfall) || 0) - shortfallShare);
    left = money(left - share);
    if (!left) break;
  }
  while (remaining.length && remaining[0].amount <= 0) remaining.shift();
  if (left) throw new Error("Business Fund Pool allocations do not match the import");
  return {
    allocations: taken,
    remaining,
    shortfall: money(taken.reduce((sum, part) => sum + (part.shortfall || 0), 0)),
  };
}

/**
 * Every outflow draws from the Business Fund Pool in priority order. The
 * selected account is used only for a confirmed shortfall.
 */
export async function enoughMoney(account, amount, { pool = true } = {}) {
  const value = money(amount);
  if (!BUSINESS_LEDGER_ACCOUNTS[account])
    return { account, amount: value, pool: false, allocations: [{ account, amount: value }], poolBalance: null, shortfall: 0, maxShortfall: 0 };

  const books = await loadBooks();
  const balances = books.accountBalances;
  if (!pool) {
    if (value <= Math.max(0, money(Number(balances[account]) || 0)))
      return { account, amount: value, pool: false, allocations: [{ account, amount: value }], poolBalance: null, shortfall: 0, maxShortfall: 0 };
    const holds = await accountHolds(account);
    const agreed = await askYesNo(
      `The records show ${fmt(holds)} in ${BUSINESS_LEDGER_ACCOUNTS[account]}, but this takes ${fmt(value)}. Check the account first.\n\nSave it anyway?`,
    );
    return agreed
      ? { account, amount: value, pool: false, allocations: [{ account, amount: value }], poolBalance: null, shortfall: money(value - holds), maxShortfall: money(value - holds) }
      : null;
  }

  const poolBalance = money(
    BUSINESS_FUND_DRAW_ORDER.reduce(
      (total, name) => total + (Number(balances[name]) || 0),
      0,
    ),
  );
  const { allocations, shortfall } = allocateBusinessFundPool(value, balances);
  if (!shortfall) return { account, amount: value, pool: true, allocations, poolBalance, shortfall: 0, maxShortfall: 0 };

  const agreed = await askYesNo(
    `The Business Fund Pool has ${fmt(poolBalance)} across Bank, M-Pesa, Till and Cash, but this takes ${fmt(value)}. The pool would be short by ${fmt(shortfall)}. Check the accounts first.\n\nSave it anyway?`,
  );
  if (!agreed) return null;
  const fallback = allocations.find((part) => part.account === account);
  if (fallback) {
    fallback.amount = money(fallback.amount + shortfall);
    fallback.shortfall = shortfall;
  } else allocations.push({ account, amount: shortfall, shortfall });
  return { account, amount: value, pool: true, allocations, poolBalance, shortfall, maxShortfall: shortfall };
}
