// Prices and discounts that need a second person: selling below cost, and
// discounts above the limit of the seller's role. A manager approves with
// their own PIN on the seller's phone, also without internet.

import { askYesNo } from "../ui/ask.js?build=3d98d81207b7";
import { escapeHtml, fmt, money, todayDateStr } from "../core/format.js?build=3d98d81207b7";
import { dbGet } from "../db/store.js?build=3d98d81207b7";
import { toast } from "../ui/dom.js?build=3d98d81207b7";
import { showFormSheet } from "../ui/form-sheet.js?build=3d98d81207b7";
import { can } from "../auth/access.js?build=3d98d81207b7";
import { currentUser } from "../auth/session.js?build=3d98d81207b7";
import { USERS } from "../auth/users.js?build=3d98d81207b7";
import { loadStaff } from "../auth/staff-accounts.js?build=3d98d81207b7";
import { clearWrongPins, loginWait, noteWrongPin, pinMatches, usesStartingPin } from "../auth/pins.js?build=3d98d81207b7";
import { loadCustomers } from "../customers/accounts.js?build=3d98d81207b7";
import { tableDate } from "../ui/data-table.js?build=3d98d81207b7";
import { getRecord } from "../records/store.js?build=3d98d81207b7";
import { _saleBuyPrice, _saleUnitPrice } from "./sale-values.js?build=3d98d81207b7";

export const LIMITS_ID = "rec:limits:discount";

/** Largest discount in percent each role may give alone. Empty means no limit. */
export const discountLimits = async () => (await getRecord(LIMITS_ID)) || {};

const limitOf = (user, limits) => (user.role === "super" || limits[user.role] == null || limits[user.role] === "" ? 100 : Number(limits[user.role]));

/** How far a sale is under the normal prices, in percent. Typed prices count too. */
export function discountPercent(lines) {
  let normal = 0;
  let paid = 0;
  for (const line of lines) {
    if (line.service) continue;
    normal += line.qty * Math.max(line.listPrice || 0, line.price);
    paid += line.qty * line.price;
  }
  return normal > 0 ? Math.round((1 - paid / normal) * 10000) / 100 : 0;
}

/** Ask someone who may allow this for their PIN. Their username, or null. */
export async function askManager(what, allowed) {
  await loadStaff();
  const people = USERS.filter((user) => !user.disabled && user.username !== currentUser.username && allowed(user));
  if (!people.length) {
    toast(what + " needs a manager, and nobody else may approve it", "err");
    return null;
  }
  return new Promise((resolve) =>
    showFormSheet({
      title: "Manager approval",
      note: what + ". A manager enters their own PIN to allow it.",
      button: "Approve",
      fields: [
        { name: "approver", label: "Who approves", type: "select", options: people.map((user) => [user.username, user.name]) },
        { name: "pin", label: "Their PIN", type: "password", required: true, max: 12 },
      ],
      async save({ approver, pin }) {
        const wait = loginWait();
        if (wait) throw new Error("Too many wrong PINs. Wait " + Math.ceil(wait / 60) + " minutes");
        if (!(await pinMatches(people.find((user) => user.username === approver), pin))) {
          noteWrongPin();
          throw new Error("Wrong PIN");
        }
        if (await usesStartingPin(approver)) throw new Error("This PIN came with the app, so it cannot approve. They must sign in once and choose their own");
        clearWrongPins();
        resolve(approver);
      },
      cancel: () => resolve(null),
    }),
  );
}

/**
 * Agree to one typed or listed price. Null when it is refused, otherwise
 * { by }: the manager who approved it, or "" when none was needed.
 */
export async function approvePrice({ name, qty, price, buyPrice, minPrice }) {
  const buy = Number(buyPrice);
  if (buy > 0 && price < buy) {
    if (can("sellBelowCost")) {
      const loss = name + " cost " + fmt(buy) + " each. Selling at " + fmt(price) + " loses " + fmt(money((buy - price) * qty));
      return (await askYesNo(loss + ". Sell anyway?")) ? { by: "" } : null;
    }
    const by = await askManager("Selling " + qty + " x " + name + " at " + fmt(price) + ", below cost,", (user) => can("sellBelowCost", user));
    return by ? { by } : null;
  }
  if (Number(minPrice) > 0 && price < Number(minPrice))
    return (await askYesNo(fmt(price) + " is below the minimum price of " + fmt(minPrice) + ". Sell anyway?")) ? { by: "" } : null;
  return { by: "" };
}

/** What a cart line remembers about an approval: who, and for how many pieces. */
export const approvalOf = (approved, qty) => (approved.by ? { approvedBy: approved.by, approvedQty: qty } : {});

/**
 * True while a manager's approval still fits the line: not cheaper and not more
 * pieces than they agreed to, and no bigger discount than they may give alone.
 */
export function stillApproved(line, agreed, limits) {
  if (!agreed?.approvedBy || !(line.price >= agreed.okPrice - 0.005) || line.qty > (agreed.approvedQty ?? 0)) return false;
  const manager = USERS.find((user) => user.username === agreed.approvedBy);
  return !!manager && limitOf(manager, limits) >= discountPercent([line]);
}

/** The questions about price for each line: losses and minimum prices. */
async function priceQuestions(lines, cart, approved) {
  const questions = [];
  let loss = 0;
  for (const [index, line] of lines.entries()) {
    if (line.service || approved[index]) continue;
    // The seller agreed to this price when it went in the cart.
    if (!cart[index]?.approvedBy && line.price >= cart[index]?.okPrice - 0.005) continue;
    const item = line.itemId == null ? null : await dbGet("items", line.itemId);
    const size = line.sizeId == null ? null : await dbGet("shoe_sizes", line.sizeId);
    const cost = Number(size?.buyPrice ?? item?.buyPrice ?? item?.buy) || Number(line.buyPrice) || 0;
    const least = Number(size?.sellPriceMin ?? item?.sellPriceMin) || 0;
    if (cost > 0 && line.price < cost) {
      loss += (cost - line.price) * line.qty;
      questions.push(`${line.name}: ${fmt(line.price)} each, but it cost ${fmt(cost)}`);
    } else if (line.price < least) questions.push(`${line.name}: ${fmt(line.price)} each, but the minimum is ${fmt(least)}`);
  }
  return { questions, loss: money(loss) };
}

/** Products past their expiry date, one text each. */
async function expiredProducts(lines) {
  const today = todayDateStr();
  const found = [];
  for (const line of lines) {
    const item = line.itemId == null ? null : await dbGet("items", line.itemId);
    if (item?.expiryDate && item.expiryDate < today) found.push(line.name + " expired on " + tableDate(item.expiryDate));
  }
  return found;
}

/** How far this credit goes over the customer's limit, or "". */
async function creditOverLimit(customer, payments) {
  const credit = money(payments.reduce((sum, part) => sum + (part.method === "credit" ? part.amount : 0), 0));
  if (!customer || !(credit > 0)) return "";
  const known = (await loadCustomers()).find((entry) => entry.customerId === customer.customerId);
  if (known?.creditLimit == null || known.creditLimit === "") return "";
  const owes = money(known.owes + credit);
  return owes > known.creditLimit ? known.name + " would owe " + fmt(owes) + ", above their limit of " + fmt(known.creditLimit) : "";
}

/**
 * The last look at a whole sale before it is saved. `lines` have their final
 * prices; `cart` has what was agreed when each went in, so nothing is asked twice.
 * Null when refused, otherwise { by, what } for the record ("" when not needed).
 */
export async function approveSale(lines, cart, { customer = null, payments = [] } = {}) {
  const expired = await expiredProducts(lines);
  if (expired.length && !(await askYesNo(expired.join("\n") + "\n\nSell anyway?"))) return null;

  const limits = await discountLimits();
  const approved = lines.map((line, index) => stillApproved(line, cart[index], limits));
  const { questions, loss } = await priceQuestions(lines, cart, approved);
  // An approval is for its own product: the rest must keep to the limit.
  const percent = discountPercent(lines.filter((line, index) => !approved[index]));
  const mayGive = (user) => limitOf(user, limits) >= percent;
  const overCredit = await creditOverLimit(customer, payments);

  const lossNeedsManager = loss > 0 && !can("sellBelowCost");
  const limitNeedsManager = !mayGive(currentUser);
  const creditNeedsManager = !!overCredit && !can("customers");
  const needs = [];
  if (lossNeedsManager) needs.push("selling below cost" + (can("seeCost") ? ", losing " + fmt(loss) : ""));
  if (limitNeedsManager) needs.push("a discount of " + percent + "% (your limit is " + limitOf(currentUser, limits) + "%)");
  if (creditNeedsManager) needs.push("credit: " + overCredit);
  let by = "";
  if (needs.length) {
    by = await askManager(
      capital(needs.join(" and ")),
      (user) => (!lossNeedsManager || can("sellBelowCost", user)) && (!limitNeedsManager || mayGive(user)) && (!creditNeedsManager || can("customers", user)),
    );
    if (!by) return null;
  }
  if (questions.length && !lossNeedsManager && !(await askYesNo(questions.join("\n") + (loss ? "\n\nYou lose " + fmt(loss) + "." : "") + "\n\nSell anyway?")))
    return null;
  if (overCredit && !creditNeedsManager && !(await askYesNo(overCredit + ". Sell on credit anyway?"))) return null;
  const earlier = lines.some((line, index) => approved[index]) ? cart.filter((line, index) => approved[index]).map((line) => line.approvedBy) : [];
  return {
    by: [...new Set([...earlier, by].filter(Boolean))].join(", "),
    what: capital([...(earlier.length ? ["Price below cost"] : []), ...needs].join("; ")),
  };
}

/**
 * A saved sale gets a lower price: the same rules as for a new one, so editing
 * is no way around the limit. Null when refused, otherwise { by }.
 */
export async function approveEdit(sale, { qty, price, item }) {
  const old = _saleUnitPrice(sale);
  if (money(price) >= money(old)) return { by: "" }; // That price was already agreed to.
  const name = sale.itemName || "This item";
  const agreed = await approvePrice({ name, qty, price, buyPrice: _saleBuyPrice(sale) ?? item?.buyPrice, minPrice: item?.sellPriceMin });
  if (!agreed) return null;
  const limits = await discountLimits();
  const percent = discountPercent([{ qty, price, listPrice: Math.max(old, Number(sale.sellPrice) || 0) }]);
  const mayGive = (user) => limitOf(user, limits) >= percent;
  if (mayGive(currentUser) || USERS.some((user) => user.username === agreed.by && mayGive(user))) return agreed;
  const by = await askManager(`A price of ${fmt(price)} for ${name}, ${percent}% off (your limit is ${limitOf(currentUser, limits)}%)`, mayGive);
  return by ? { by } : null;
}

const capital = (text) => text && text[0].toUpperCase() + text.slice(1);

/** The limits on the Permissions page. */
export async function limitFields(roles, roleNames) {
  const limits = await discountLimits();
  return `<section class="card"><h2 class="card-title">Largest discount without approval</h2><p class="page-desc">Above this, a manager enters their PIN on the seller's phone. A lower price typed by the seller counts too. Leave empty for no limit.</p><div class="form-grid">${roles
    .map((role) => `<div class="form-field"><label class="form-label" for="limit-${role}">${escapeHtml(roleNames[role])} (%)</label><input id="limit-${role}" type="number" min="0" max="100" step="0.5" inputmode="decimal" placeholder="No limit" value="${escapeHtml(String(limits[role] ?? ""))}" /></div>`)
    .join("")}</div></section>`;
}
