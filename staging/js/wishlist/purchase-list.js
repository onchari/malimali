// Items planned within a purchase list.

import { escapeHtml, fmt } from "../core/format.js?build=d9bfc86dade7";
import { db } from "../db/connection.js?build=d9bfc86dade7";
import { dbAll, dbGet, dbPut } from "../db/store.js?build=d9bfc86dade7";
import { toast } from "../ui/dom.js?build=d9bfc86dade7";
import { askYesNo } from "../ui/ask.js?build=d9bfc86dade7";
import { requirePermission } from "../auth/access.js?build=d9bfc86dade7";
import {
  _selectedPurchaseBudgetId,
  setPurchaseProcessing,
  setSelectedPurchaseBudgetId,
} from "./state.js?build=d9bfc86dade7";
import { wishStatus } from "./wish-model.js?build=d9bfc86dade7";
import { renderWishlistPage } from "./page.js?build=d9bfc86dade7";
import { markWishlistStockedById, startWishlistRestock } from "./restock.js?build=d9bfc86dade7";
import { renderPurchaseBudget } from "./purchase-budget.js?build=d9bfc86dade7";
import { scheduleSync } from "../sync/scheduler.js?build=d9bfc86dade7";

export async function getActivePurchaseBudget() {
  if (!db || !db.objectStoreNames.contains("purchase_budgets")) return null;
  const budgets = await dbAll("purchase_budgets");
  const selected =
    typeof _selectedPurchaseBudgetId !== "undefined"
      ? _selectedPurchaseBudgetId
      : "";
  return (
    budgets
      .filter((budget) => (budget.status || "active") === "active")
      .filter((budget) => !selected || String(budget.id) === String(selected))
      .sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      )[0] || null
  );
}

export async function renderPurchaseListOptions(selectId, selectedId) {
  const select = document.getElementById(selectId);
  if (!select || !db || !db.objectStoreNames.contains("purchase_budgets"))
    return;
  const budgets = (await dbAll("purchase_budgets"))
    .filter((budget) => (budget.status || "active") === "active")
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  select.innerHTML =
    '<option value="">No purchase list</option>' +
    budgets
      .map(
        (budget) =>
          '<option value="' +
          escapeHtml(String(budget.id)) +
          '">' +
          escapeHtml(budget.name || "Purchase list") +
          "</option>",
      )
      .join("");
  select.value = selectedId == null ? "" : String(selectedId);
}

async function selectPurchaseBudget(id) {
  setSelectedPurchaseBudgetId(id || "");
  await renderPurchaseBudget();
}

export async function renderPurchaseListItems(budget) {
  const list = document.getElementById("purchase-list-items");
  const actions = document.querySelector(".purchase-list-actions");
  if (!list) return;
  if (!budget) {
    if (actions) actions.style.display = "none";
    list.innerHTML =
      '<div class="purchase-list-empty">Create a purchase list, then add Wishlist items to it.</div>';
    return;
  }
  if (actions) actions.style.display = "grid";
  const wishes = (await dbAll("wishlist")).filter(
    (wish) => String(wish.purchaseBudgetId || "") === String(budget.id),
  );
  if (!wishes.length) {
    list.innerHTML =
      '<div class="purchase-list-empty">No items in this purchase list yet. Add items from Wishlist.</div>';
    return;
  }
  list.innerHTML =
    '<div class="purchase-list-items-head">Items in this list <span>' +
    wishes.length +
    "</span></div>" +
    wishes
      .map((wish) => {
        const stocked = wishStatus(wish) === "stocked";
        return (
          '<div class="purchase-list-item' +
          (stocked ? " is-stocked" : "") +
          '">' +
          '<div class="purchase-list-item-main"><strong>' +
          escapeHtml(wish.name || wish.code || "Item") +
          "</strong><span>" +
          (wish.qty || 1) +
          " pcs" +
          (wish.estimatedCost
            ? " - " + fmt((wish.estimatedCost || 0) * (wish.qty || 1))
            : "") +
          (stocked ? " - Stocked" : "") +
          "</span></div>" +
          '<div class="purchase-list-item-actions">' +
          (stocked
            ? '<span class="purchase-list-stocked">Stocked</span>'
            : '<input class="purchase-list-actual-qty" id="purchase-qty-' +
              wish.id +
              '" type="number" min="1" max="' +
              (wish.qty || 1) +
              '" placeholder="Qty" aria-label="Actual quantity for ' +
              escapeHtml(wish.name || "item") +
              '"><input class="purchase-list-actual-price" id="purchase-price-' +
              wish.id +
              '" type="number" min="0" placeholder="Actual price" aria-label="Actual buying price for ' +
              escapeHtml(wish.name || "item") +
              '"><button type="button" data-click="beginPurchaseListPurchase(' +
              wish.id +
              ')">Purchase</button><button type="button" data-click="markPurchaseListItemStocked(' +
              wish.id +
              ')">Close as stocked</button>') +
          '<button type="button" data-click="returnPurchaseListItem(' +
          wish.id +
          ')">Return to Wishlist</button>' +
          "</div></div>"
        );
      })
      .join("");
}

async function togglePurchaseWishlistChooser() {
  const chooser = document.getElementById("purchase-wishlist-chooser");
  if (!chooser) return;
  chooser.hidden = !chooser.hidden;
  if (!chooser.hidden) await renderPurchaseWishlistChooser();
}

async function renderPurchaseWishlistChooser() {
  const list = document.getElementById("purchase-wishlist-chooser-list");
  const budget = await getActivePurchaseBudget();
  if (!list || !budget) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      wishStatus(wish) !== "stocked" &&
      String(wish.purchaseBudgetId || "") !== String(budget.id),
  );
  list.innerHTML = wishes.length
    ? wishes
        .map(
          (wish) =>
            '<label class="purchase-wishlist-option"><input type="checkbox" value="' +
            wish.id +
            '"><span><strong>' +
            escapeHtml(wish.name || wish.code || "Item") +
            "</strong><small>" +
            (wish.qty || 1) +
            " pcs" +
            (wish.estimatedCost
              ? " - " + fmt((wish.estimatedCost || 0) * (wish.qty || 1))
              : "") +
            "</small></span></label>",
        )
        .join("")
    : '<div class="purchase-list-empty">No unassigned Wishlist items available.</div>';
}

async function assignSelectedWishlistItems() {
  if (!requirePermission("purchases")) return;
  const budget = await getActivePurchaseBudget();
  if (!budget) return toast("Select a purchase list first", "info");
  const selected = Array.from(
    document.querySelectorAll("#purchase-wishlist-chooser-list input:checked"),
  );
  if (!selected.length)
    return toast("Select at least one Wishlist item", "info");
  for (const checkbox of selected)
    await updatePurchaseListItem(Number(checkbox.value), {
      purchaseBudgetId: budget.id,
    });
  const chooser = document.getElementById("purchase-wishlist-chooser");
  if (chooser) chooser.hidden = true;
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast(
    selected.length +
      " item" +
      (selected.length === 1 ? "" : "s") +
      " added to purchase list",
    "ok",
  );
}

async function updatePurchaseListItem(wishId, changes) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return null;
  Object.assign(wish, changes);
  await dbPut("wishlist", wish);
  scheduleSync();
  return wish;
}

export async function beginPurchaseListPurchase(wishId) {
  if (!requirePermission("purchases")) return;
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const qty = parseInt(
    document.getElementById("purchase-qty-" + wishId)?.value || "0",
    10,
  );
  const unitBuy = parseFloat(
    document.getElementById("purchase-price-" + wishId)?.value ||
      wish.estimatedCost ||
      "0",
  );
  const remaining = Number(wish.qty) || 0;
  if (!Number.isInteger(qty) || qty <= 0 || qty > remaining)
    return toast("Enter a quantity up to the remaining amount", "err");
  if (!Number.isFinite(unitBuy) || unitBuy < 0)
    return toast("Enter the actual buying price", "err");
  setPurchaseProcessing({
    wishId,
    qty,
    unitBuy,
    budgetId: wish.purchaseBudgetId || "",
  });
  await startWishlistRestock(wishId);
}

export async function markPurchaseListItemStocked(wishId) {
  if (!requirePermission("purchases")) return;
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  await markWishlistStockedById(
    wishId,
    wish.stockedItemId || null,
    wish.qty || 0,
    wish.estimatedCost || 0,
  );
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Item marked stocked", "ok");
}

export async function returnPurchaseListItem(wishId) {
  if (!requirePermission("purchases")) return;
  await updatePurchaseListItem(wishId, {
    purchaseBudgetId: "",
    purchaseStatus: "unstocked",
    status: "prospective",
  });
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Item returned to Wishlist", "ok");
}

async function emptyPurchaseList() {
  if (!requirePermission("purchases")) return;
  const budget = await getActivePurchaseBudget();
  if (!budget || !(await askYesNo("Return items to the wishlist?\nEverything not bought yet leaves this purchase list."))) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  for (const wish of wishes)
    await updatePurchaseListItem(wish.id, {
      purchaseBudgetId: "",
      purchaseStatus: "unstocked",
      status: "prospective",
    });
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Unstocked items returned to Wishlist", "ok");
}

async function recyclePurchaseList() {
  if (!requirePermission("purchases")) return;
  const budget = await getActivePurchaseBudget();
  if (!budget || !(await askYesNo(`Discard "${budget.name || "this list"}"?\nItems not bought yet go back to the wishlist. What was bought stays in the history.`))) return;
  const wishes = (await dbAll("wishlist")).filter(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  for (const wish of wishes)
    await updatePurchaseListItem(wish.id, {
      purchaseBudgetId: "",
      purchaseStatus: "unstocked",
      status: "prospective",
    });
  budget.status = "recycled";
  budget.recycledAt = new Date().toISOString();
  await dbPut("purchase_budgets", budget);
  setSelectedPurchaseBudgetId("");
  scheduleSync();
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase list discarded", "ok");
}

async function completePurchaseList() {
  if (!requirePermission("purchases")) return;
  const budget = await getActivePurchaseBudget();
  if (!budget) return;
  const outstanding = (await dbAll("wishlist")).some(
    (wish) =>
      String(wish.purchaseBudgetId || "") === String(budget.id) &&
      wishStatus(wish) !== "stocked",
  );
  if (outstanding)
    return toast("Process or return all unstocked items first", "info");
  budget.status = "completed";
  budget.completedAt = new Date().toISOString();
  await dbPut("purchase_budgets", budget);
  setSelectedPurchaseBudgetId("");
  scheduleSync();
  await renderPurchaseBudget();
  await renderWishlistPage();
  toast("Purchase list completed", "ok");
}

export async function renderPurchaseListHistory() {
  const el = document.getElementById("purchase-list-history");
  if (!el || !db || !db.objectStoreNames.contains("purchase_budgets")) return;
  const history = (await dbAll("purchase_budgets"))
    .filter((budget) => ["completed", "recycled"].includes(budget.status))
    .sort(
      (a, b) =>
        new Date(b.completedAt || b.recycledAt || b.createdAt || 0) -
        new Date(a.completedAt || a.recycledAt || a.createdAt || 0),
    );
  el.innerHTML = history.length
    ? '<div class="purchase-list-history-title">Purchase history</div>' +
      history
        .map((budget) => {
          const total = (budget.purchaseHistory || []).reduce(
            (sum, row) => sum + (Number(row.total) || 0),
            0,
          );
          const items = (budget.purchaseHistory || [])
            .map(
              (row) =>
                escapeHtml(row.name || "Item") +
                " x" +
                row.qty +
                " @ " +
                fmt(row.actualBuyPrice || 0),
            )
            .join(", ");
          return (
            '<div class="purchase-list-history-row"><strong>' +
            escapeHtml(budget.name || "Purchase list") +
            "</strong><span>" +
            (budget.status === "completed" ? "Completed" : "Discarded") +
            " - " +
            escapeHtml(
              String(
                (
                  budget.completedAt ||
                  budget.recycledAt ||
                  budget.createdAt ||
                  ""
                ).slice(0, 10),
              ),
            ) +
            "</span><span>" +
            (items || "No purchases recorded") +
            "</span><b>" +
            fmt(total) +
            "</b></div>"
          );
        })
        .join("")
    : "";
}

Object.assign(window, {
  assignSelectedWishlistItems,
  completePurchaseList,
  emptyPurchaseList,
  recyclePurchaseList,
  selectPurchaseBudget,
  togglePurchaseWishlistChooser,
});
