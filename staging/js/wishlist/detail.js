// Wishlist detail sheet.

import { askYesNo } from "../ui/ask.js?build=8a9d7e993974";
import { escapeHtml, fmt } from "../core/format.js?build=8a9d7e993974";
import { dbGet, dbPut } from "../db/store.js?build=8a9d7e993974";
import { toast } from "../ui/dom.js?build=8a9d7e993974";
import { Input, Validate } from "../ui/validation.js?build=8a9d7e993974";
import { _photoViewerRegistry } from "../ui/photo-viewer.js?build=8a9d7e993974";
import { getWishPhoto } from "../photos/photo-store.js?build=8a9d7e993974";
import { renderStockMonitorSummary } from "../inventory/stock-monitor.js?build=8a9d7e993974";
import { _currentWishDetailId, setCurrentWishDetailId } from "./state.js?build=8a9d7e993974";
import {
  buildWishVendorDetailHtml,
  normalizeWishVendorQuotes,
  renderWishShoeOverlay,
  wantAgain,
  wishStatus,
} from "./wish-model.js?build=8a9d7e993974";
import {
  moveWishlistItemsToGeneralList,
  runAtomicWishlistOperation,
} from "./saved-lists.js?build=8a9d7e993974";
import { renderWishlistPage } from "./page.js?build=8a9d7e993974";
import { deleteWishlistItem, openEditWishlistItem } from "./form.js?build=8a9d7e993974";
import { startWishlistRestock } from "./restock.js?build=8a9d7e993974";
import { renderPurchaseListOptions } from "./purchase-list.js?build=8a9d7e993974";
import { scheduleSync } from "../sync/scheduler.js?build=8a9d7e993974";

function renderWishDetailItemInfo(wish) {
  const el = document.getElementById("wd-item-details");
  if (!el) return;
  const rows = [
    { label: "Name", value: wish.name, icon: "fa-tag" },
    {
      label: "Supply",
      value: wish.supplierId || wish.supplier,
      icon: "fa-truck",
    },
    { label: "Quantity", value: wish.qty > 0 ? wish.qty : "", icon: "fa-list" },
    {
      label: "Estimated Price",
      value: wish.estimatedCost > 0 ? fmt(wish.estimatedCost) : "",
      icon: "fa-coins",
      className: "price",
    },
  ];
  const html = rows
    .filter((r) => r.value)
    .map((r) => {
      if (r.className === "price") {
        return (
          '<div class="wish-detail-dl-row price-row">' +
          '<span class="wish-detail-price-icon">KSh</span>' +
          '<div class="wish-detail-price-copy"><dt>' +
          escapeHtml(r.label) +
          "</dt>" +
          "<dd>" +
          escapeHtml(String(r.value)) +
          "</dd></div>" +
          "</div>"
        );
      }
      return (
        '<div class="wish-detail-dl-row">' +
        '<span class="wish-detail-row-icon"><i class="fa-solid ' +
        r.icon +
        '"></i></span>' +
        "<dt>" +
        escapeHtml(r.label) +
        "</dt>" +
        '<dd class="' +
        (r.className || "") +
        '">' +
        escapeHtml(String(r.value)) +
        "</dd>" +
        "</div>"
      );
    })
    .join("");
  el.innerHTML = html || '<p class="wish-vendor-empty">No details</p>';
}

function clearWishDetailVendorForm() {
  ["wd-vendor-name", "wd-vendor-price"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
}

function renderWishVendorSection(wish) {
  const quotes = normalizeWishVendorQuotes(wish);
  const listEl = document.getElementById("wd-vendor-list");
  if (listEl) listEl.innerHTML = buildWishVendorDetailHtml(quotes);
}

async function openWishlistDetail(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  if (!Array.isArray(wish.vendorQuotes)) wish.vendorQuotes = [];
  setCurrentWishDetailId(wishId);
  const sheet = document.getElementById("wishlist-detail-sheet");
  const photo = getWishPhoto(wishId);
  const photoImg = document.getElementById("wd-photo-img");
  const photoEmpty = document.getElementById("wd-photo-empty");
  if (photo && photoImg) {
    photoImg.src = photo;
    photoImg.style.display = "block";
    if (photoEmpty) photoEmpty.style.display = "none";
    const pv = _photoViewerRegistry.get("wishDetail");
    if (pv) requestAnimationFrame(() => pv.reset());
  } else {
    if (photoImg) {
      photoImg.src = "";
      photoImg.style.display = "none";
    }
    if (photoEmpty) photoEmpty.style.display = "flex";
  }
  const nameEl = document.getElementById("wd-name");
  const noteInput = document.getElementById("wd-note-input");
  if (nameEl) nameEl.textContent = wish.name || wish.code || "Item";
  const revertBtn = document.getElementById("wd-revert-btn");
  if (revertBtn) revertBtn.disabled = wishStatus(wish) !== "stocked";
  renderWishDetailItemInfo(wish);
  renderWishShoeOverlay(wish);
  if (noteInput) noteInput.value = wish.note || "";
  await renderPurchaseListOptions(
    "wd-purchase-list",
    wish.purchaseBudgetId || "",
  );
  [
    ["wd-category", wish.category || ""],
    ["wd-supplier", wish.supplierId || wish.supplier || ""],
  ].forEach(([fieldId, value]) => {
    const field = document.getElementById(fieldId);
    if (field) field.value = value;
  });
  clearWishDetailVendorForm();
  renderWishVendorSection(wish);
  if (sheet) sheet.classList.add("open");
}
window.openWishlistDetail = openWishlistDetail;

async function saveWishlistDetail() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  if (!Array.isArray(wish.vendorQuotes)) wish.vendorQuotes = [];

  const noteInput = document.getElementById("wd-note-input");
  wish.note = noteInput ? String(noteInput.value || "").trim() : "";
  wish.category = Input.text("wd-category");
  wish.supplierId = Input.text("wd-supplier");
  wish.purchaseBudgetId =
    document.getElementById("wd-purchase-list")?.value || "";

  const vendorName = Input.text("wd-vendor-name").trim();
  const vendorPriceRaw = Input.money("wd-vendor-price");
  if (vendorName || vendorPriceRaw > 0) {
    if (!vendorName)
      return Validate.fail("Enter vendor name", "wd-vendor-name");
    if (!Validate.moneyRequired(vendorPriceRaw, "wd-vendor-price", "Amount"))
      return;
    const key = vendorName.toLowerCase();
    const existing = wish.vendorQuotes.find(
      (q) =>
        String(q.vendor || "")
          .trim()
          .toLowerCase() === key,
    );
    const now = new Date().toISOString();
    if (existing) {
      existing.vendor = vendorName;
      existing.price = vendorPriceRaw;
      existing.updatedAt = now;
    } else {
      wish.vendorQuotes.push({
        id: "vq_" + Date.now(),
        vendor: vendorName,
        price: vendorPriceRaw,
        updatedAt: now,
      });
    }
    clearWishDetailVendorForm();
  }

  await dbPut("wishlist", wish);
  scheduleSync();
  renderWishDetailItemInfo(wish);
  renderWishVendorSection(wish);
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Saved", "ok");
}
window.saveWishlistDetail = saveWishlistDetail;

export function closeWishlistDetail() {
  const sheet = document.getElementById("wishlist-detail-sheet");
  if (sheet) sheet.classList.remove("open");
  setCurrentWishDetailId(null);
}
window.closeWishlistDetail = closeWishlistDetail;

function wishlistDetailStock() {
  const id = _currentWishDetailId;
  closeWishlistDetail();
  if (id) startWishlistRestock(id);
}
window.wishlistDetailStock = wishlistDetailStock;

async function wishlistDetailRevert() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  if (!wish || wishStatus(wish) !== "stocked") return;
  wantAgain(wish);
  await dbPut("wishlist", wish);
  scheduleSync();
  closeWishlistDetail();
  await renderWishlistPage();
  await renderStockMonitorSummary();
  toast("Moved back to wishlist", "ok");
}
window.wishlistDetailRevert = wishlistDetailRevert;

async function wishlistDetailEdit() {
  const id = _currentWishDetailId;
  if (!id) return;
  closeWishlistDetail();
  await openEditWishlistItem(id);
}
window.wishlistDetailEdit = wishlistDetailEdit;

async function wishlistDetailDelete() {
  const id = _currentWishDetailId;
  if (!id) return;
  const wish = await dbGet("wishlist", id);
  const label = wish ? wish.name || wish.code || "this item" : "this item";
  if (wish && wishStatus(wish) === "stocked") {
    if (!(await askYesNo('Discard "' + label + '"?'))) return;
    const now = new Date().toISOString();
    try {
      await runAtomicWishlistOperation(
        [id],
        (record) => {
          record.status = "discarded";
          record.discardedAt = now;
          record.updatedAt = now;
        },
        () => moveWishlistItemsToGeneralList([id]),
      );
    } catch (_) {
      return toast("Could not discard the item", "err");
    }
    scheduleSync();
    closeWishlistDetail();
    await renderWishlistPage();
    toast("Item discarded", "ok");
    return;
  }
  if (!(await askYesNo('Remove "' + label + '" from wishlist?'))) return;
  closeWishlistDetail();
  await deleteWishlistItem(id);
}
window.wishlistDetailDelete = wishlistDetailDelete;
