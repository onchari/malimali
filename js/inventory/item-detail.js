// Item detail sheet and its restock, sell and delete actions.

import { askYesNo } from "../ui/ask.js";
import { markWishlistStockedForItem } from "../wishlist/restock.js";
import { can, requirePermission } from "../auth/access.js";
import { once } from "../ui/once.js";
import { commit, STOCK_STORES } from "../db/commit.js";
import {
  escapeHtml,
  fmt,
  fmtFullDate,
  fmtTime,
  kenyaDate,
  money,
} from "../core/format.js";
import { dbAll, dbGet } from "../db/store.js";
import { toast } from "../ui/dom.js";
import { askForStockCount } from "./stock-questions.js";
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
import {
  bulkSetRecordMode,
  CHANGE_REASONS,
  receiveStock,
  STOCK_SOURCES,
} from "./stock-transactions.js";
import {
  _stockMovesForItem,
  readableStockQty,
  displayStockQty,
} from "./stock-ledger.js";
import {
  _selectedShoeSizes,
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
let currentDetailSize = null;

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

function showDetailStock(item, selectedSize = null) {
  const outBadge = document.getElementById("sh-out-badge");
  const sellBtn = document.getElementById("sh-sell-btn");
  if (selectedSize != null) {
    const soldOut = item.qty <= 0 && !item.isRecord;
    if (outBadge) outBadge.style.display = soldOut ? "flex" : "none";
    if (sellBtn) {
      sellBtn.disabled = soldOut;
      sellBtn.style.opacity = soldOut ? "0.4" : "1";
      sellBtn.style.cursor = soldOut ? "not-allowed" : "pointer";
      sellBtn.textContent = soldOut
        ? "Size " + selectedSize + " out of stock"
        : "Sell size " + selectedSize;
    }
    return;
  }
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
function showDetailActions(item, selectedSizeRecord = null) {
  const restockPanel = document.getElementById("restock-panel");
  if (restockPanel) restockPanel.style.display = "none";
  updateDetailRestockBtnLabel();

  const shSellBtn = document.getElementById("sh-sell-btn");
  const delBtn = document.querySelector("#detail-sheet .btn-del");
  const editBtn = document.querySelector("#detail-sheet .btn-edit");
  const actionRow = document.getElementById("sh-action-row");
  const countBtn = document.getElementById("sh-count-btn");
  const stockMenu = document.getElementById("stock-actions-menu");
  for (const [button, action] of [
    [delBtn, "removeStock"],
    [editBtn, "editStock"],
    [countBtn, "editStock"],
  ])
    if (button) button.hidden = !can(action);
  if (countBtn) {
    countBtn.hidden = !can("editStock") && !can("addStock");
    countBtn.setAttribute("aria-expanded", "false");
  }
  document.getElementById("stock-details-quantity").textContent =
    item.isRecord ? "Not tracked" : (Number(item.qty) || 0) + " pcs";
  const countRecord = selectedSizeRecord || item;
  const lastCountAt = countRecord.lastStockCountAt
    ? new Date(countRecord.lastStockCountAt)
    : null;
  document.getElementById("stock-details-last-count").textContent =
    lastCountAt && Number.isFinite(lastCountAt.getTime())
      ? fmtFullDate(kenyaDate(lastCountAt.toISOString())) +
        " at " +
        fmtTime(lastCountAt.toISOString())
      : countRecord.stockCountConfirmed
        ? "Date unavailable"
        : "No count recorded";
  document.getElementById("stock-details-last-count-by").textContent =
    countRecord.lastStockCountBy || "Not recorded";
  const trackingToggle = document.getElementById("stock-details-mode-toggle");
  const trackingControl = document.getElementById("stock-details-mode-control");
  trackingToggle.checked = !item.isRecord;
  trackingToggle.disabled = !can("editStock");
  trackingControl.hidden = !can("editStock");
  trackingControl.classList.toggle("record-mode", !!item.isRecord);
  document
    .getElementById("stock-mode-record")
    .classList.toggle("mode-opt-active", !!item.isRecord);
  document
    .getElementById("stock-mode-track")
    .classList.toggle("mode-opt-active", !item.isRecord);
  document.getElementById("stock-details-mode-note").textContent =
    selectedSizeRecord
      ? "This size is shown. Tracking mode applies to all sizes of this product."
      : item.isRecord
        ? "Starting tracking requires a physical count."
        : "Track stock is on. Turn it off to stop tracking.";
  if (stockMenu) {
    stockMenu.querySelector("#stock-action-restock").hidden =
      item.isRecord || !can("addStock");
    stockMenu.querySelector("#stock-action-count").hidden =
      item.isRecord || !can("editStock");
  }
  [shSellBtn].forEach((b) => {
    if (b) {
      b.style.display = "";
      b.style.opacity = "1";
      b.style.pointerEvents = "auto";
    }
  });
  if (actionRow) {
    actionRow.style.display = "";
  }
  if (item.isShoe && restockPanel) restockPanel.style.display = "none";
  const notice = document.getElementById("sh-day-notice");
  if (notice) notice.style.display = "none";
}

export function closeStockActions() {
  const form = document.getElementById("stock-details-form");
  const button = document.getElementById("sh-count-btn");
  if (form) form.hidden = true;
  document.getElementById("detail-sheet")?.classList.remove("stock-management-open");
  button?.setAttribute("aria-expanded", "false");
}

export function toggleStockActions() {
  const form = document.getElementById("stock-details-form");
  const button = document.getElementById("sh-count-btn");
  if (!form || !button) return;
  const open = form.hidden;
  form.hidden = !open;
  document
    .getElementById("detail-sheet")
    ?.classList.toggle("stock-management-open", open);
  button.setAttribute("aria-expanded", String(open));
}

async function refreshStockActions(itemId) {
  const selectedSize = currentDetailSize;
  setAllItems(await activeItems());
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
  await openSheet(itemId, selectedSize);
}

export const startTrackingFromDetail = once(async function () {
  if (!requirePermission("editStock")) return;
  const item = await dbGet("items", currentDetailId);
  if (!item || !item.isRecord) return toast("This item is already tracked", "info");
  const records = item.isShoe || item.hasVariants
    ? (await dbAll("shoe_sizes")).filter(
        (size) =>
          String(size.itemId) === String(item.id) ||
          (size.itemId == null && size.itemCode === item.code),
      )
    : [];
  if ((item.isShoe || item.hasVariants) && !records.length)
    return toast("This item has no sizes or variants to count", "err");
  const counts = records.length
    ? await Promise.all(
        records.map(async (size) => ({
          label: (size.sizeGroup || size.size || "Variant") + " count",
          qty: await readableStockQty(size, size.id),
        })),
      )
    : [{ label: "How many are on the shelf now?", qty: await readableStockQty(item) }];
  const answer = await askForStockCount({
    name: item.name || item.code,
    counts,
    opening: true,
  });
  if (!answer) return;
  const trackingCounts = {
    [item.id]: records.length
      ? {
          sizes: Object.fromEntries(
            records.map((size, index) => [
              String(size.id),
              answer.quantities[index],
            ]),
          ),
        }
      : { item: answer.quantities[0] },
  };
  try {
    await bulkSetRecordMode([item.id], true, trackingCounts);
    closeStockActions();
    await refreshStockActions(item.id);
    toast("Stock tracking started", "ok");
  } catch (error) {
    console.error("[startTrackingFromDetail]", error);
    toast("Could not start stock tracking: " + error.message, "err");
  }
});

export const stopTrackingFromDetail = once(async function () {
  if (!requirePermission("editStock")) return;
  const item = await dbGet("items", currentDetailId);
  if (!item || item.isRecord) return toast("This item is not tracked", "info");
  if (
    !(await askYesNo(
      "Stop tracking stock for " +
        (item.name || item.code) +
        "? Its quantity will no longer be counted.",
    ))
  )
    return;
  try {
    await bulkSetRecordMode([item.id], false);
    closeStockActions();
    await refreshStockActions(item.id);
    toast("Stock tracking stopped", "ok");
  } catch (error) {
    console.error("[stopTrackingFromDetail]", error);
    toast("Could not stop stock tracking: " + error.message, "err");
  }
});

export function restockFromStockActions() {
  if (!requirePermission("addStock")) return;
  const itemId = currentDetailId;
  closeStockActions();
  dbGet("items", itemId)
    .then((item) => {
      if (!item) return toast("Item not found", "err");
      if (!item.isShoe) {
        toggleRestock();
        return;
      }
      if (typeof window.restockSelectedShoeSizes !== "function")
        return toast("Shoe restock is unavailable", "err");
      window.restockSelectedShoeSizes(item.id);
    })
    .catch((error) => {
      console.error("[restockFromStockActions]", error);
      toast("Could not open restock: " + error.message, "err");
    });
}

export function countFromStockActions() {
  closeStockActions();
  return countItemStock(null, null, [..._selectedShoeSizes]);
}

export async function changeStockTrackingFromDetails(trackStock) {
  if (trackStock) await startTrackingFromDetail();
  else await stopTrackingFromDetail();
  const item = await dbGet("items", currentDetailId);
  const toggle = document.getElementById("stock-details-mode-toggle");
  if (item && toggle) toggle.checked = !item.isRecord;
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
  currentDetailSize = null;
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
          ? 'Permanently delete "' + name + '"? This cannot be undone.' +
              (moves.length ? "\n\nIf you recorded money for it, reverse that entry in Finances." : "")
          : 'Archive "' + name + '"? It will be hidden from inventory and sales, but past sales remain in reports.' +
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

async function prepareDetailStock(item, selectedSize, set) {
  const priceCols = document.getElementById("sh-price-cols");
  if (priceCols) priceCols.style.display = "";
  const sizeSec = document.getElementById("sh-shoe-sizes");
  const sizebar = document.getElementById("sh-selected-size-bar");
  setSelectedShoeSize(selectedSize);
  setSelectedShoeSizes(
    selectedSize == null ? new Set() : new Set([selectedSize]),
  );
  let buyPrice = Number(item.buyPrice || item.buy || 0);
  let sizeRecord = null;

  if (item.isShoe) {
    const sizes = await getShoeSizes(item.code);
    sizeRecord =
      selectedSize == null
        ? null
        : sizes.find((size) => Number(size.size) === selectedSize);
    if (selectedSize != null && !sizeRecord) {
      toast("Shoe size not found", "err");
      return null;
    }
    const quantities = await Promise.all(
      sizes.map((size) => readableStockQty(size, size.id)),
    );
    const totalQty = quantities.reduce((total, qty) => total + qty, 0);
    item.qty = sizeRecord
      ? await readableStockQty(sizeRecord, sizeRecord.id)
      : totalQty;
    const range = (field, fallback) => {
      const prices = sizes
        .map((size) => Number(size[field]) || Number(fallback) || 0)
        .filter(Boolean);
      if (!prices.length) return "Not set";
      const [low, high] = [Math.min(...prices), Math.max(...prices)];
      return low === high ? fmt(low) : fmt(low) + " – " + fmt(high);
    };
    if (sizeRecord) {
      buyPrice = Number(
        sizeRecord.buyPrice || item.buyPrice || item.defaultBuy || 0,
      );
      set("sh-buy", fmt(buyPrice));
      set(
        "sh-sell",
        fmt(
          sizeRecord.sellPrice ||
            item.sellPrice ||
            item.defaultSell ||
            0,
        ),
      );
    } else {
      set("sh-buy", range("buyPrice", item.buyPrice || item.defaultBuy));
      set("sh-sell", range("sellPrice", item.sellPrice || item.defaultSell));
    }
    set("sh-qty", item.qty + " pcs");
    if (sizeSec) sizeSec.style.display = "block";
    if (sizebar) {
      sizebar.style.display = "none";
      sizebar.textContent = "";
    }
    await renderShoeDetailGrid(item, selectedSize);
  } else {
    if (selectedSize != null) {
      toast("This product does not have shoe sizes", "err");
      return null;
    }
    item.qty = await readableStockQty(item);
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    if (sizeSec) sizeSec.style.display = "none";
    if (sizebar) sizebar.style.display = "none";
  }
  return { buyPrice, sizeRecord };
}

export async function openSheet(id, sizeOverride = undefined) {
  closeStockActions();
  const selectedSize =
    sizeOverride === undefined && Number(currentDetailId) === Number(id)
      ? currentDetailSize
      : sizeOverride == null
        ? null
        : Number(sizeOverride);
  if (
    selectedSize != null &&
    (!Number.isInteger(selectedSize) || selectedSize <= 0)
  )
    return toast("Invalid shoe size", "err");
  currentDetailSize = selectedSize;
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
  const allItemSales = (await dbAll("sales")).filter(
    (sale) => String(sale.itemId) === String(id),
  );
  const itemSales = selectedSize == null
    ? allItemSales
    : allItemSales.filter(
        (sale) =>
          String(sale.itemSize || sale.size || "") === String(selectedSize),
      );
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
  set(
    "sh-code",
    item.code + (selectedSize != null ? " - Size " + selectedSize : ""),
  );
  set("sh-type", item.type);
  const tbadge = document.getElementById("sh-type-badge");
  if (tbadge) tbadge.textContent = t.emoji + " " + item.type;
  set("sh-size", selectedSize ?? item.size ?? "-");
  set("sh-buy", fmt(item.buyPrice || item.buy || 0));
  set("sh-sell", fmt(item.sellPrice || item.sell || 0));
  set("sh-profit", fmt(item.profit));
  set("sh-qty", item.qty + " pcs");
  set(
    "sh-code-large",
    item.code + (selectedSize != null ? " - Size " + selectedSize : ""),
  );

  const stockDetails = await prepareDetailStock(item, selectedSize, set);
  if (!stockDetails) return;

  showDetailStock(item, selectedSize);
  set("sh-total", fmt(stockDetails.buyPrice * (item.qty || 0)));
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

  showDetailActions(item, stockDetails.sizeRecord);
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
    await openSheet(item.id, currentDetailSize);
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
export async function countItemStock(
  sizeOverride = null,
  childIdOverride = null,
  selectedSizesOverride = null,
) {
  if (!requirePermission("editStock")) return;
  const item = await dbGet("items", currentDetailId);
  if (!item || item.isRecord) return toast("Only tracked items can be counted", "err");
  const childRecords = await dbAll("shoe_sizes");
  const itemChildren = childRecords.filter(
    (record) =>
      String(record.itemId) === String(item.id) ||
      String(record.itemCode || "").toLowerCase() === String(item.code || "").toLowerCase(),
  );
  const selectedSizes = item.isShoe
    ? selectedSizesOverride ??
      (sizeOverride != null
        ? [sizeOverride]
        : _selectedShoeSizes.size
          ? [..._selectedShoeSizes]
          : _selectedShoeSize == null
            ? []
            : [_selectedShoeSize])
    : [];
  const sizeTargets =
    childIdOverride != null
      ? itemChildren.filter(
          (record) => String(record.id) === String(childIdOverride),
        )
      : item.isShoe
        ? itemChildren.filter((record) =>
            selectedSizes.some(
              (selected) => Number(record.size) === Number(selected),
            ),
          )
        : [];
  const sizesToRestore =
    item.isShoe && childIdOverride != null
      ? sizeTargets.map((record) => Number(record.size))
      : selectedSizes;
  if (item.isShoe && !sizeTargets.length)
    return toast("Select a size first", "err");
  if (
    item.isShoe &&
    childIdOverride == null &&
    sizeTargets.length !== new Set(selectedSizes.map(Number)).size
  )
    return toast("One or more selected shoe sizes are no longer available", "err");
  if (childIdOverride != null && !sizeTargets.length)
    return toast("Variant not found", "err");
  const targets = item.isShoe || childIdOverride != null ? sizeTargets : [null];
  const counts = await Promise.all(
    targets.map(async (size) => ({
      label: size
        ? (item.isShoe
            ? "Size " + size.size
            : size.sizeGroup || size.size || "Variant") + " count"
        : "How many are on the shelf now?",
      qty: await readableStockQty(size || item, size?.id),
    })),
  );
  const answer = await askForStockCount({
    name: item.name || item.code,
    counts,
    reasons: Object.entries(CHANGE_REASONS),
  });
  if (!answer) return;
  const why = answer.why;
  try {
    const countedAt = new Date().toISOString();
    const countedBy = currentUser?.username || "system";
    await commit(STOCK_STORES, async (t) => {
      const current = await t.get("items", item.id);
      current.lastStockCountAt = countedAt;
      current.lastStockCountBy = countedBy;
      for (const [index, size] of targets.entries()) {
        const currentSize = size
          ? await t.get("shoe_sizes", size.id)
          : null;
        const target = currentSize || current;
        delete target.needsCount;
        target.stockCountConfirmed = true;
        target.lastStockCountAt = countedAt;
        target.lastStockCountBy = countedBy;
        await t.count({
          item: current,
          size: currentSize,
          qty: answer.quantities[index],
          reason: why,
          actor: countedBy,
        });
        await t.put(currentSize ? "shoe_sizes" : "items", target);
      }
      if (targets.some(Boolean)) await t.put("items", current);
    });
    setAllItems(await activeItems());
    renderList();
    renderDashboard();
    await openSheet(item.id, currentDetailSize);
    const shoeCounts = targets
      .map((size, index) =>
        size ? "size " + size.size + " to " + answer.quantities[index] : null,
      )
      .filter(Boolean);
    if (item.isShoe && currentDetailSize == null && shoeCounts.length) {
      for (const size of sizesToRestore)
        window.toggleDetailShoeSize?.(item.id, Number(size));
    }
    toast(
      shoeCounts.length > 1
        ? "Stock set: " + shoeCounts.join(", ")
        : "Stock set to " + answer.quantities[0],
      "ok",
    );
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
  await openSheet(itemId, item.isShoe ? size : null);
  await countItemStock(size);
}
