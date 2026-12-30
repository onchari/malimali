// Purchase budgets and spending.

import { _syncUuid } from "../db/sync-clock.js?build=f2f2b6aaa7da";
import { escapeHtml, fmt } from "../core/format.js?build=f2f2b6aaa7da";
import { db } from "../db/connection.js?build=f2f2b6aaa7da";
import { dbAdd, dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { can, requirePermission } from "../auth/access.js?build=f2f2b6aaa7da";
import { Input, Validate } from "../ui/validation.js?build=f2f2b6aaa7da";
import { setSelectedPurchaseBudgetId } from "./state.js?build=f2f2b6aaa7da";
import { renderWishlistPage } from "./page.js?build=f2f2b6aaa7da";
import {
  getActivePurchaseBudget,
  renderPurchaseListHistory,
  renderPurchaseListItems,
  renderPurchaseListOptions,
} from "./purchase-list.js?build=f2f2b6aaa7da";
import { scheduleSync } from "../sync/scheduler.js?build=f2f2b6aaa7da";
import { currentUser } from "../auth/session.js?build=f2f2b6aaa7da";

function budgetDateInRange(date, budget) {
  if (!date) return true;
  const value = String(date).slice(0, 10);
  if (budget.startDate && value < budget.startDate) return false;
  if (budget.endDate && value > budget.endDate) return false;
  return true;
}

export async function computePurchaseBudget() {
  const budget = await getActivePurchaseBudget();
  if (!budget)
    return {
      budget: null,
      planned: 0,
      purchased: 0,
      remaining: 0,
      unfunded: 0,
      plannedCount: 0,
    };
  const wishes = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const plannedWishes = wishes.filter((wish) => {
    if ((wish.status || "prospective") === "stocked") return false;
    if (String(wish.purchaseBudgetId || "") !== String(budget.id)) return false;
    if (
      wish.plannedPurchaseDate &&
      !budgetDateInRange(wish.plannedPurchaseDate, budget)
    )
      return false;
    return Number(wish.estimatedCost) > 0;
  });
  const planned = plannedWishes.reduce(
    (sum, wish) =>
      sum + (Number(wish.estimatedCost) || 0) * (Number(wish.qty) || 1),
    0,
  );
  const purchased = (budget.purchaseHistory || [])
    .filter((entry) => budgetDateInRange(entry.date || entry.createdAt, budget))
    .reduce((sum, entry) => sum + (Number(entry.total) || 0), 0);
  const amount = Number(budget.amount) || 0;
  return {
    budget,
    planned,
    purchased,
    remaining: amount - purchased,
    // What is planned, above the money that is left.
    unfunded: Math.max(0, planned - Math.max(0, amount - purchased)),
    plannedCount: plannedWishes.length,
  };
}

function purchaseBudgetMetricsHtml(summary) {
  if (!summary.budget)
    return '<div class="purchase-budget-empty">Create a budget to track planned and actual stock spending.</div>';
  const cells = [
    ["Budget", summary.budget.amount],
    ["Planned", summary.planned],
    ["Purchased", summary.purchased],
    ["Remaining", summary.remaining],
    ["Unfunded", summary.unfunded],
  ];
  return cells
    .map(
      ([label, value]) =>
        '<div class="purchase-budget-metric"><span>' +
        label +
        "</span><strong>" +
        fmt(value) +
        "</strong></div>",
    )
    .join("");
}

export async function renderPurchaseBudget() {
  document.getElementById("purchase-budget-panel")?.toggleAttribute("hidden", !can("purchases"));
  const summary = await computePurchaseBudget();
  await renderPurchaseListOptions(
    "purchase-budget-select",
    summary.budget ? summary.budget.id : "",
  );
  const budgetSelect = document.getElementById("purchase-budget-select");
  if (budgetSelect?.options[0])
    budgetSelect.options[0].textContent = "Select purchase list";
  const status = document.getElementById("purchase-budget-status");
  const sub = document.getElementById("purchase-budget-sub");
  const metrics = document.getElementById("purchase-budget-metrics");
  const warning = document.getElementById("purchase-budget-warning");
  if (status) status.textContent = summary.budget ? "Active" : "No budget";
  if (sub)
    sub.textContent = summary.budget
      ? summary.budget.name || "Current budget"
      : "Plan stock spending before you buy.";
  if (metrics) metrics.innerHTML = purchaseBudgetMetricsHtml(summary);
  await renderPurchaseListItems(summary.budget);
  await renderPurchaseListHistory();
  if (warning) {
    const warnings = [];
    if (summary.unfunded > 0)
      warnings.push(
        "The money left does not cover the plan. Missing: " +
          fmt(summary.unfunded) +
          ".",
      );
    if (summary.remaining < 0)
      warnings.push(
        "Actual spending is over budget by " +
          fmt(Math.abs(summary.remaining)) +
          ".",
      );
    warning.hidden = !warnings.length;
    warning.textContent = warnings.join(" ");
  }
  const dash = document.getElementById("dash-budget-metrics");
  if (dash) {
    dash.innerHTML = summary.budget
      ? "<span>" +
        escapeHtml(summary.budget.name || "Active budget") +
        "</span><strong>Budget " +
        fmt(summary.budget.amount) +
        "</strong><strong>Planned " +
        fmt(summary.planned) +
        "</strong><strong>Purchased " +
        fmt(summary.purchased) +
        '</strong><strong class="' +
        (summary.remaining < 0 ? "is-over" : "") +
        '">Remaining ' +
        fmt(summary.remaining) +
        "</strong>"
      : "No active purchase budget";
  }
  return summary;
}

async function savePurchaseBudget() {
  if (!requirePermission("purchases")) return;
  const name = Input.text("budget-name");
  const amount = Input.money("budget-amount");
  const startDate = Input.raw("budget-start-date");
  const endDate = Input.raw("budget-end-date");
  if (!name) return Validate.fail("Enter a budget name", "budget-name");
  if (!Validate.moneyRequired(amount, "budget-amount", "Budget amount")) return;
  if (startDate && endDate && endDate < startDate)
    return Validate.fail(
      "End date must be after start date",
      "budget-end-date",
    );
  const entry = {
    name,
    amount,
    startDate,
    endDate,
    status: "active",
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  entry.fbId = "budget_" + _syncUuid();
  entry.id = await dbAdd("purchase_budgets", entry);
  setSelectedPurchaseBudgetId(entry.id);
  [
    "budget-name",
    "budget-amount",
    "budget-start-date",
    "budget-end-date",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  scheduleSync();
  await renderPurchaseListOptions("wish-purchase-list", "");
  await renderPurchaseListOptions("wd-purchase-list", "");
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase budget set", "ok");
}

Object.assign(window, {
  savePurchaseBudget,
  openPurchaseBudget() {
    document.getElementById("purchase-budget-panel").open = true;
  },
});
