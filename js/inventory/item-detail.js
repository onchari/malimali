// Item detail sheet and its restock, sell and delete actions.

import { askYesNo } from "../ui/ask.js";
import { markWishlistStockedForItem } from "../wishlist/restock.js";
import { can, requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import { commit, STOCK_STORES } from "../db/commit.js";
import { escapeHtml, fmt, money } from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { showFormSheet } from "../ui/form-sheet.js";
import { Input, Validate } from "../ui/validation.js";
import { updateHeader } from "../ui/refresh.js";
import { showPage } from "../ui/navigation.js";
import { showImagePickerSheet } from "../ui/image-picker.js";
import {
  getItemPhoto,
  removeItemPhoto,
  setItemPhoto,
} from "../photos/photo-store.js";
import { allItems, setAllItems, activeItems } from "./catalog-state.js";
import { getTypeObj } from "./category-tree.js";
import { enrichShoeItems, getShoeSizes } from "./shoe-sizes.js";
import { agreeToReceive } from "./stock-questions.js";
import { CHANGE_REASONS, receiveStock, STOCK_SOURCES } from "./stock-transactions.js";
import {
  _stockMovesForItem,
  readableStockQty,
  displayStockQty,
} from "./stock-ledger.js";
import {
  _selectedShoeSize,
  setSelectedShoeSize,
  setSelectedShoeSizes,
} from "./form-state.js";
import { renderList } from "./stock-list.js";
import { renderShoeDetailGrid } from "./shoe-detail.js";
import { openSellModal, openSellShoeModal } from "../sales/sell-modal.js";
import { renderDashboard, renderSummary } from "../reports/dashboard.js";
import { currentUser } from "../auth/session.js";

export function openSellFromSheet() {
  const id = currentDetailId;
  closeSheet();
  setTimeout(async () => {
    const item = await dbGet("items", id);
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    if (item.isShoe) {
      if (!_selectedShoeSize) {
        toast("Warning: Select a size first from the detail sheet", "err");
        setTimeout(() => openSheet(id), 150);
        return;
      }
      openSellShoeModal(id, _selectedShoeSize);
    } else {
      if (!item.isRecord && (await readableStockQty(item)) <= 0) {
        toast("Warning: Out of stock", "err");
        return;
      }
      openSellModal(id);
    }
  }, 120);
}

export function triggerSheetPhotoUpload(event) {
  event.stopPropagation();
  const itemId = currentDetailId;
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      await setItemPhoto(itemId, dataUrl);
      const photoImg = document.getElementById("sh-photo-img");
      const fallback = document.getElementById("sh-photo-fallback");
      const panWrap = document.getElementById("sh-photo-pan");
      const saved = getItemPhoto(itemId);
      if (photoImg && saved) {
        photoImg.src = saved;
      }
      if (panWrap) panWrap.style.display = "block";
      if (fallback) fallback.style.display = "none";
      if (typeof window._resetPhotoPan === "function") {
        requestAnimationFrame(() => window._resetPhotoPan());
      }
      const btn = document.getElementById("sh-photo-btn");
      if (btn) btn.textContent = "Photo";
      renderList();
      toast("Photo saved", "ok");
    },
    onRemove: getItemPhoto(itemId)
      ? async () => {
          if (!(await askYesNo("Remove the photo?\nIt is removed on the other phones too."))) return;
          await removeItemPhoto(itemId);
          await openSheet(itemId);
          renderList();
          toast("Photo removed", "ok");
        }
      : null,
  });
}

export let currentDetailId = null;

/** The photo of the product, or its emoji. */
function showDetailPhoto(photo) {
  const photoImg = document.getElementById("sh-photo-img");
  const photoFallback = document.getElementById("sh-photo-fallback");
  const photoPan =
    document.getElementById("sh-photo-pan") ||
    document.getElementById("sh-photo-area-inner");
  const panHint = document.getElementById("sh-photo-pan-hint");
  if (photo) {
    photoImg.src = photo;
    if (photoPan) {
      const panEl = document.getElementById("sh-photo-pan");
      if (panEl) panEl.style.display = "block";
    }
    if (panHint) panHint.style.display = "block";
    photoFallback.style.display = "none";
  } else {
    if (photoPan) photoPan.style.display = "none";
    if (panHint) panHint.style.display = "none";
    photoFallback.style.display = "flex";
    photoFallback.style.background = "var(--surface-container)";
  }
  if (typeof window._resetPhotoPan === "function") {
    requestAnimationFrame(() => window._resetPhotoPan());
  }
}

function showDetailStock(item) {
  const outBadge = document.getElementById("sh-out-badge");
  const sellBtn = document.getElementById("sh-sell-btn");
  if (item.qty <= 0 && !item.isShoe && !item.isRecord) {
    if (outBadge) outBadge.style.display = "flex";
    if (sellBtn) {
      sellBtn.disabled = true;
      sellBtn.style.opacity = "0.4";
      sellBtn.style.cursor = "not-allowed";
      sellBtn.textContent = "Out of stock";
    }
  } else {
    if (outBadge) outBadge.style.display = "none";
    if (sellBtn) {
      sellBtn.disabled = false;
      sellBtn.style.opacity = "1";
      sellBtn.style.cursor = "pointer";
      sellBtn.textContent = item.isShoe ? "Choose a size and sell" : "Sell";
    }
  }
}

/** Only the buttons this person may use, and that fit the product. */
function showDetailActions(item) {
  const restockPanel = document.getElementById("restock-panel");
  if (restockPanel) restockPanel.style.display = "none";
  updateDetailRestockBtnLabel();

  const shSellBtn = document.getElementById("sh-sell-btn");
  const delBtn = document.querySelector("#detail-sheet .btn-del");
  const editBtn = document.querySelector("#detail-sheet .btn-edit");
  const restockBtn = document.querySelector(
    "#detail-sheet .detail-action-restock",
  );
  const actionRow = document.getElementById("sh-action-row");
  const countBtn = document.getElementById("sh-count-btn");
  for (const [button, action] of [
    [delBtn, "removeStock"],
    [editBtn, "editStock"],
    [countBtn, "editStock"],
  ])
    if (button) button.hidden = !can(action);
  if (countBtn && item.isRecord) countBtn.hidden = true;
  [shSellBtn].forEach((b) => {
    if (b) {
      b.style.display = "";
      b.style.opacity = "1";
      b.style.pointerEvents = "auto";
    }
  });
  if (restockBtn) {
    const showRestock = !item.isShoe;
    restockBtn.style.display = showRestock ? "" : "none";
    restockBtn.style.opacity = showRestock ? "1" : "0";
    restockBtn.style.pointerEvents = showRestock ? "auto" : "none";
  }
  if (actionRow) {
    actionRow.style.display = "";
  }
  if (item.isShoe && restockPanel) restockPanel.style.display = "none";
  const notice = document.getElementById("sh-day-notice");
  if (notice) notice.style.display = "none";
}

export function closeSheet() {
  const sheet = document.getElementById("detail-sheet");
  if (sheet?.classList.contains("active")) {
    sheet.classList.remove("active");
    sheet.classList.remove("open");
    showPage(window._detailReturnPage || "inventory");
  } else if (sheet) {
    sheet.classList.remove("open");
  }
  const ov = document.getElementById("saving-overlay");
  if (ov) ov.style.display = "none";
}

/**
 * Remove an item from the shop lists. One that was never sold or restocked is
 * deleted; anything with history is archived so old sales and reports stay right.
 */
export async function deleteItem() {
  try {
    if (!requirePermission("removeStock")) return;
    const item = await dbGet("items", currentDetailId);
    if (!item) return toast("Item not found", "err");
    const name = item.name || item.code;
    const sold = (await dbAll("sales")).some((sale) => String(sale.itemId) === String(item.id));
    const moves = await _stockMovesForItem(item.id);
    const isMistake = !sold && moves.length <= 1 && !item.isShoe;
    const inStock = item.isRecord ? 0 : await displayStockQty(item);
    if (
      !(await askYesNo(
        isMistake
          ? 'Delete "' + name + '"? This cannot be undone.' +
              (moves.length ? "\n\nIf you recorded money for it, reverse that entry in Finances." : "")
          : 'Archive "' + name + '"? It disappears from stock and sales, but its past sales stay in your reports.' +
              (inStock > 0 ? "\n\nWarning: " + inStock + " still in stock will no longer be counted." : ""),
      ))
    )
      return;
    if (isMistake) {
      await commit(["items", "stock_moves"], async (t) => {
        for (const move of await t.movesFor(item.id)) await t.remove("stock_moves", move);
        await t.remove("items", await t.get("items", item.id));
      });
      await removeItemPhoto(item.id, { fbId: item.fbId });
    } else await setArchived(item.id, true);
    currentDetailId = null;
    setSelectedShoeSize(null);
    closeSheet();
    setAllItems(await activeItems());
    await renderList();
    await renderDashboard();
    await renderSummary();
    updateHeader();
    toast(isMistake ? "Item deleted" : "Item archived. Restore it in Settings > Stock", "ok");
  } catch (e) {
    console.error("[deleteItem]", e);
    toast("Error: " + e.message, "err");
  }
}

export async function openSheet(id) {
  const detailPage = document.getElementById("detail-sheet");
  if (!detailPage?.classList.contains("active")) {
    const activePage = document.querySelector(".page.active");
    const pageId = activePage?.id.replace(/^page-/, "") || "inventory";
    window._detailReturnPage = pageId === "detail-sheet"
      ? "inventory"
      : pageId === "sell-modal"
        ? "sell"
        : pageId;
  }
  currentDetailId = id;
  const item = await dbGet("items", id);
  if (!item) return;
  const t = getTypeObj(item.type);
  const itemSales = (await dbAll("sales")).filter((s) => String(s.itemId) === String(id));
  const soldQty = itemSales.reduce((a, s) => a + s.qty, 0);
  const revenue = itemSales.reduce((a, s) => a + s.revenue, 0);
  const profitMade = itemSales.reduce((a, s) => a + s.profit, 0);

  const photo = getItemPhoto(id);
  showDetailPhoto(photo);

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  set("sh-photo-btn", photo ? "Change photo" : "Add photo");
  set("sh-icon", t.emoji);
  set("sh-title", item.name || item.code || "Item");
  set("sh-name", item.name);
  set("sh-code", item.code + (item.size ? " - " + item.size : ""));
  set("sh-type", item.type);
  const tbadge = document.getElementById("sh-type-badge");
  if (tbadge) tbadge.textContent = t.emoji + " " + item.type;
  set("sh-size", item.size || "-");
  set("sh-buy", fmt(item.buyPrice || item.buy || 0));
  set("sh-sell", fmt(item.sellPrice || item.sell || 0));
  set("sh-profit", fmt(item.profit));
  set("sh-qty", item.qty + " pcs");
  set("sh-code-large", item.code + (item.size ? " - " + item.size : ""));

  // ── SHOE ITEMS - load fresh sizes, show size grid ─────────────
  const priceCols = document.getElementById("sh-price-cols");
  if (priceCols) priceCols.style.display = "";
  const sizeSec = document.getElementById("sh-shoe-sizes");
  const sizebar = document.getElementById("sh-selected-size-bar");
  setSelectedShoeSize(null); // reset selection
  setSelectedShoeSizes(new Set());

  if (item.isShoe) {
    const freshSizes = await getShoeSizes(item.code);
    const sizeQtys = await Promise.all(
      freshSizes.map((size) => readableStockQty(size, size.id)),
    );
    const totalQty = sizeQtys.reduce((total, qty) => total + qty, 0);
    item.qty = totalQty;
    // Show shoe buy/sell from defaults
    // Sizes can have their own prices, so the item shows the range.
    const range = (field, fallback) => {
      const prices = freshSizes.map((size) => Number(size[field]) || Number(fallback) || 0).filter(Boolean);
      if (!prices.length) return "Not set";
      const [low, high] = [Math.min(...prices), Math.max(...prices)];
      return low === high ? fmt(low) : fmt(low) + " – " + fmt(high);
    };
    set("sh-buy", range("buyPrice", item.buyPrice || item.defaultBuy));
    set("sh-sell", range("sellPrice", item.sellPrice || item.defaultSell));
    set("sh-qty", totalQty + " pcs");
    if (sizeSec) sizeSec.style.display = "block";
    if (sizebar) {
      sizebar.style.display = "none";
      sizebar.textContent = "";
    }
    await renderShoeDetailGrid(item);
  } else {
    item.qty = await readableStockQty(item);
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    if (sizeSec) sizeSec.style.display = "none";
    if (sizebar) sizebar.style.display = "none";
  }

  showDetailStock(item);
  set("sh-total", fmt((item.buyPrice || item.buy || 0) * (item.qty || 0)));
  set("sh-sold", soldQty);
  set("sh-revenue", fmt(revenue));
  set("sh-profit-made", fmt(profitMade));

  const more = [
    ["Brand", item.brand],
    ["Unit", item.unit],
    ["Warn when left", item.minQty],
    ["Expires", item.expiryDate],
    ["Notes", item.notes],
  ].filter(([, value]) => value != null && value !== "");
  const moreBox = document.getElementById("sh-more");
  if (moreBox) {
    moreBox.hidden = !more.length;
    moreBox.innerHTML = more.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(String(value))}</dd></div>`).join("");
  }
  showPage("item-detail");

  showDetailActions(item);
}

export async function setArchived(itemId, archived) {
  await commit(STOCK_STORES, async (t) => {
    const item = await t.get("items", itemId);
    if (!item) throw new Error("Item not found");
    // Archived stock is not counted, so its cost leaves the books; restoring brings it back.
    const sizes = item.isShoe ? (await t.all("shoe_sizes")).filter((size) => String(size.itemId) === String(item.id)) : [null];
    for (const size of item.isRecord ? [] : sizes) {
      const { now, unit } = await t.worth(item, size);
      const known = now.qty > 0 && Number(unit) > 0;
      const value = archived || !known ? 0 : money(now.qty * unit);
      await t.revalue({ item, size, value, noCost: known ? 0 : now.noCost, reason: archived ? "archived" : "restored", actor: currentUser ? currentUser.username : "system" });
    }
    item.archived = archived;
    item.archivedAt = archived ? new Date().toISOString() : null;
    item.updatedAt = new Date().toISOString();
    item.updatedBy = currentUser ? currentUser.username : "system";
    await t.put("items", item);
  });
}

export async function toggleRestock() {
  const panel = document.getElementById("restock-panel");
  if (!panel) return;
  const item = currentDetailId ? await dbGet("items", currentDetailId) : null;
  if (item?.isShoe) {
    toast("Pick a size from the grid, then restock that size", "err");
    return;
  }
  panel.style.display = panel.style.display === "none" ? "block" : "none";
  if (panel.style.display !== "block") return;
  const sourceEl = document.getElementById("restock-source");
  if (sourceEl && !sourceEl.options.length)
    sourceEl.innerHTML = Object.entries(STOCK_SOURCES)
      .map(([value, text]) => `<option value="${value}">${text}</option>`)
      .join("");
  const buyEl = document.getElementById("restock-buy");
  const sellEl = document.getElementById("restock-sell");
  const qtyEl = document.getElementById("restock-qty");
  if (item && buyEl)
    buyEl.value = item.buyPrice ?? item.buy ?? item.defaultBuy ?? "";
  if (item && sellEl)
    sellEl.value = item.sellPrice ?? item.sell ?? item.defaultSell ?? "";
  if (qtyEl) qtyEl.value = "";
  updateDetailRestockBtnLabel();
  (qtyEl || buyEl)?.focus({ preventScroll: true });
  // It opens below the buttons, which on a phone is under the bottom menu.
  panel.scrollIntoView({ block: "start" });
}

function updateDetailRestockBtnLabel() {
  const btn = document.getElementById("detail-restock-btn");
  if (!btn) return;
  const sizeEl = document.getElementById("sh-size");
  const sizeText = sizeEl ? (sizeEl.textContent || "").trim() : "";
  const hasSize = sizeText && sizeText !== "-";
  btn.textContent = hasSize ? "Restock (" + sizeText + ")" : "Restock";
}

export const confirmRestock = once(async function () {
  if (!requirePermission("addStock")) return;
  const restockBtn = document.getElementById("detail-restock-btn");
  if (restockBtn) restockBtn.disabled = true;
  try {
    const qty = Number(document.getElementById("restock-qty").value);
    if (!Validate.restockQty(Number.isInteger(qty) ? qty : NaN, "restock-qty")) return;
    const buyRaw = Input.money("restock-buy");
    const sellRaw = Input.money("restock-sell");
    const item = await dbGet("items", currentDetailId);
    if (!item) return toast("Warning: Item not found", "err");
    if (item.isShoe) return toast("Restock a shoe size from the size list", "err");
    const buy = buyRaw ?? Number(item.buyPrice || item.buy || 0);
    const sell = sellRaw ?? Number(item.sellPrice || item.sell || 0);
    if (!Validate.price(buy, sell, "restock-buy", "restock-sell")) return;
    const source = document.getElementById("restock-source")?.value || "cash";
    const agreed = await agreeToReceive(source, qty * buy);
    if (!agreed) return;
    const { item: saved } = await receiveStock({ itemId: item.id, lines: [{ qty, unitBuy: buy, sell }], source, ...agreed });
    await markWishlistStockedForItem(saved, qty);
    setAllItems(await activeItems());
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    await openSheet(item.id);
    toast(
      "Added " + qty + " pcs to " + (item.name || item.code) + ". Now " + saved.qty + " in stock",
      "ok",
    );
  } catch (e) {
    console.error("[confirmRestock]", e);
    toast("Warning: Restock failed: " + e.message, "err");
  } finally {
    if (restockBtn) restockBtn.disabled = false;
  }
});

/** Correct an item's stock to what is really on the shelf. */
export async function countItemStock(sizeOverride = null, childIdOverride = null) {
  if (!requirePermission("editStock")) return;
  const item = await dbGet("items", currentDetailId);
  if (!item || item.isRecord) return toast("Only tracked items can be counted", "err");
  const selectedSize = sizeOverride ?? _selectedShoeSize;
  const childRecords = await dbAll("shoe_sizes");
  const itemChildren = childRecords.filter(
    (record) =>
      String(record.itemId) === String(item.id) ||
      String(record.itemCode || "").toLowerCase() === String(item.code || "").toLowerCase(),
  );
  const size = childIdOverride != null
    ? itemChildren.find((record) => String(record.id) === String(childIdOverride))
    : item.isShoe && selectedSize != null
      ? itemChildren.find((record) => String(record.size) === String(selectedSize))
      : null;
  if (item.isShoe && !size) return toast("Select a size first", "err");
  if (childIdOverride != null && !size) return toast("Variant not found", "err");
  const shown = await readableStockQty(size || item, size?.id);
  const answer = await new Promise((resolve) =>
    showFormSheet({
      title: "Count " + (item.name || item.code) + (size ? ", size " + size.size : ""),
      note: "The app says " + shown + ". If the count is different, its cost is saved as a loss or a gain.",
      fields: [
        { name: "qty", label: "How many are on the shelf now?", type: "number", value: shown, required: true },
        { name: "why", label: "If it is different, why?", type: "select", options: Object.entries(CHANGE_REASONS) },
      ],
      save: async (values) => resolve(values),
      cancel: () => resolve(null),
    }),
  );
  if (!answer) return;
  const { qty, why } = answer;
  if (qty > 999999) return toast("Enter a whole number from 0 to 999,999", "err");
  try {
    await commit(STOCK_STORES, async (t) => {
      const current = await t.get("items", item.id);
      const currentSize = size ? await t.get("shoe_sizes", size.id) : null;
      delete (currentSize || current).needsCount;
      (currentSize || current).stockCountConfirmed = true;
      await t.count({ item: current, size: currentSize, qty, reason: why, actor: currentUser.username });
      await t.put(currentSize ? "shoe_sizes" : "items", currentSize || current);
    });
    setAllItems(await activeItems());
    renderList();
    renderDashboard();
    await openSheet(item.id);
    toast("Stock set to " + qty, "ok");
  } catch (error) {
    console.error("[countItemStock]", error);
    toast("Count was not saved: " + error.message, "err");
  }
}

export const countInventoryChild = once(async (itemId, childId) => {
  const item = await dbGet("items", itemId);
  if (!item || item.archived) return toast("This item is no longer in inventory", "err");
  currentDetailId = item.id;
  await countItemStock(null, childId);
});
window.countInventoryChild = countInventoryChild;

export async function countStockConflict(itemId, size = null) {
  const item = await dbGet("items", itemId);
  if (!item || item.archived) return toast("This item is no longer in inventory", "err");
  await openSheet(itemId);
  await countItemStock(size);
}
