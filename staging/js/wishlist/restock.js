// Turns wishlist and monitored items into stock.

import { displayStockQty } from "../inventory/stock-ledger.js?build=51b86018488d";
import { activeItems } from "../inventory/catalog-state.js?build=51b86018488d";
import { db } from "../db/connection.js?build=51b86018488d";
import { dbAll, dbGet, dbPut } from "../db/store.js?build=51b86018488d";
import { UI } from "../ui/dom.js?build=51b86018488d";
import { showPage } from "../ui/navigation.js?build=51b86018488d";
import { getWishPhoto } from "../photos/photo-store.js?build=51b86018488d";
import { setAddFormType } from "../inventory/category-picker.js?build=51b86018488d";
import {
  clearForm,
  setAddFormSubtitle,
  setItemMode,
  setSaveBtnLabel,
  updateProfitPreview,
} from "../inventory/item-form.js?build=51b86018488d";
import { closeStockMonitor } from "../inventory/stock-monitor.js?build=51b86018488d";
import { openSheet, toggleRestock } from "../inventory/item-detail.js?build=51b86018488d";
import {
  applyAddFormPhotoPreview,
  clearAddFormPhoto,
} from "../inventory/item-photo.js?build=51b86018488d";
import {
  hideRestockBanner,
  showRestockView,
} from "../inventory/restock-view.js?build=51b86018488d";
import { openShoeSizeRestock } from "../inventory/shoe-restock.js?build=51b86018488d";
import { _purchaseProcessing, setWishStockingFromId } from "./state.js?build=51b86018488d";
import { wishStatus } from "./wish-model.js?build=51b86018488d";
import { moveWishlistItemsToGeneralList } from "./saved-lists.js?build=51b86018488d";
import { closeWishlistDetail } from "./detail.js?build=51b86018488d";
import { scheduleSync } from "../sync/scheduler.js?build=51b86018488d";
import { currentUser } from "../auth/session.js?build=51b86018488d";

export async function markWishlistStockedById(
  wishId,
  itemId,
  stockedQty,
  actualBuyPrice,
) {
  if (!wishId || !db.objectStoreNames.contains("wishlist")) return;
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const now = new Date().toISOString();
  const requestedQty = Number(wish.requestedQty || wish.qty || stockedQty || 0);
  const purchaseQty = Number(stockedQty || Math.max(0, requestedQty - Number(wish.purchasedQty || 0)));
  const previousPurchased = Number(wish.purchasedQty || 0);
  const totalPurchased = previousPurchased + purchaseQty;
  wish.requestedQty = requestedQty;
  wish.purchasedQty = totalPurchased;
  wish.qty = Math.max(0, requestedQty - totalPurchased);
  wish.status = totalPurchased >= requestedQty ? "stocked" : "planned";
  wish.purchaseStatus = totalPurchased >= requestedQty ? "stocked" : "partial";
  wish.stockedAt =
    totalPurchased >= requestedQty ? now : wish.stockedAt || null;
  if (totalPurchased >= requestedQty) wish.dayPurchaseDate = null;
  wish.stockedItemId = itemId || null;
  if (
    wish.purchaseBudgetId &&
    db.objectStoreNames.contains("purchase_budgets")
  ) {
    const budget = await dbGet("purchase_budgets", wish.purchaseBudgetId);
    if (budget) {
      if (!Array.isArray(budget.purchaseHistory)) budget.purchaseHistory = [];
      budget.purchaseHistory.push({
        wishId: wish.id,
        itemId: itemId || null,
        name: wish.name || wish.code || "Item",
        qty: purchaseQty,
        actualBuyPrice: Number(actualBuyPrice || wish.estimatedCost || 0),
        total: purchaseQty * Number(actualBuyPrice || wish.estimatedCost || 0),
        date: now,
        createdBy: currentUser ? currentUser.username : "system",
      });
      await dbPut("purchase_budgets", budget);
    }
  }
  await dbPut("wishlist", wish);
  scheduleSync();
}

/** Count a purchase towards a wish for the same item. A part purchase leaves the rest wanted. */
export async function markWishlistStockedForItem(item, qty) {
  if (!item || !(qty > 0) || !db.objectStoreNames.contains("wishlist")) return;
  const wishlist = await dbAll("wishlist");
  const itemCode = (item.code || "").trim().toLowerCase();
  const itemName = (item.name || "").trim().toLowerCase();
  const codeMatches = wishlist.filter((wish) => {
    if (wishStatus(wish) === "stocked") return false;
    const wishCode = (wish.code || "").trim().toLowerCase();
    return itemCode && wishCode && itemCode === wishCode;
  });
  const nameMatches = wishlist.filter((wish) => {
    if (wishStatus(wish) === "stocked") return false;
    const wishName = (wish.name || "").trim().toLowerCase();
    return itemName && wishName && itemName === wishName;
  });
  const match = (codeMatches.length ? codeMatches : nameMatches).sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
  )[0];
  if (!match) return;
  await markWishlistStockedById(match.id, item.id, qty, item.lastBuyPrice ?? item.buyPrice ?? 0);
  const updated = await dbGet("wishlist", match.id);
  if (wishStatus(updated) === "stocked") moveWishlistItemsToGeneralList([match.id]);
}

export async function restockFromMonitor(itemId, size) {
  closeStockMonitor();
  if (size != null) {
    await openShoeSizeRestock(itemId, size);
    return;
  }
  await openSheet(itemId);
  setTimeout(() => {
    const panel = document.getElementById("restock-panel");
    if (panel && panel.style.display === "none") toggleRestock();
    const qty = document.getElementById("restock-qty");
    if (qty) qty.focus();
  }, 120);
}

export async function startWishlistRestock(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) return;
  const existingItems = await activeItems();
  const existing = existingItems.find(
    (item) =>
      (wish.code &&
        item.code &&
        item.code.toLowerCase() === wish.code.toLowerCase()) ||
      (!wish.code &&
        wish.name &&
        item.name &&
        item.name.toLowerCase() === wish.name.toLowerCase()),
  );
  setWishStockingFromId(wishId);
  closeWishlistDetail();
  closeStockMonitor();
  clearForm();
  setWishStockingFromId(wishId);
  showPage("add");
  const photo = getWishPhoto(wishId);
  setTimeout(async () => {
    setItemMode(false);
    if (existing && !existing.isShoe) {
      UI.el("edit-id").value = "restock_" + existing.id;
      UI.el("f-code").value = existing.code || wish.code || "";
      UI.el("f-name").value = existing.name || wish.name || "";
      UI.el("f-qty").value =
        _purchaseProcessing?.wishId === wishId ? _purchaseProcessing.qty : wish.qty || 1;
      UI.el("f-buy").value =
        _purchaseProcessing?.wishId === wishId
          ? _purchaseProcessing.unitBuy
          : wish.estimatedCost || existing.buyPrice || "";
      UI.el("f-sell").value = existing.sellPrice || "";
      hideRestockBanner();
      showRestockView({
        code: existing.code,
        name: existing.name,
        type: existing.type,
        stock: await displayStockQty(existing),
        buy: existing.buyPrice || wish.estimatedCost || 0,
        sell: existing.sellPrice || 0,
      });
      updateProfitPreview();
      return;
    }
    if (wish.type) setAddFormType(wish.type);
    if (UI.el("f-code")) UI.el("f-code").value = wish.code || "";
    if (UI.el("f-name")) UI.el("f-name").value = wish.name || "";
    if (UI.el("f-qty"))
      UI.el("f-qty").value =
        _purchaseProcessing?.wishId === wishId
          ? _purchaseProcessing.qty
          : wish.qty || 1;
    if (UI.el("f-buy"))
      UI.el("f-buy").value =
        _purchaseProcessing?.wishId === wishId
          ? _purchaseProcessing.unitBuy
          : wish.estimatedCost || "";
    if (photo) applyAddFormPhotoPreview(photo);
    else clearAddFormPhoto();
    setItemMode(false);
    setAddFormSubtitle("");
    setSaveBtnLabel("Save");
    updateProfitPreview();
  }, 80);
}
