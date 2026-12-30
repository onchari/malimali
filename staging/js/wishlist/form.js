// The add and edit wishlist form.

import { cascadeDeleteRecord, dbAdd, dbGet, dbPut } from "../db/store.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { Input, Validate } from "../ui/validation.js?build=01bb3a137a77";
import { removeWishPhoto } from "../photos/photo-store.js?build=01bb3a137a77";
import { mountWishTypeCascade } from "../inventory/category-picker.js?build=01bb3a137a77";
import {
  renderStockMonitor,
  renderStockMonitorSummary,
} from "../inventory/stock-monitor.js?build=01bb3a137a77";
import {
  _editingWishlistId,
  _wishlistAddToSavedListId,
  setActiveWishlistView,
  setEditingWishlistId,
  setWishlistAddToSavedListId,
} from "./state.js?build=01bb3a137a77";
import { normalizeWishlistStatus, wishStatus } from "./wish-model.js?build=01bb3a137a77";
import {
  assignWishlistItemToSavedList,
  moveWishlistItemsToGeneralList,
} from "./saved-lists.js?build=01bb3a137a77";
import { renderWishlistPage, showWishlistSection } from "./page.js?build=01bb3a137a77";
import { computePurchaseBudget } from "./purchase-budget.js?build=01bb3a137a77";
import {
  renderWishlistSupplierOptions,
  renderWishlistUnitOptions,
} from "./suppliers.js?build=01bb3a137a77";
import { scheduleSync } from "../sync/scheduler.js?build=01bb3a137a77";
import { currentUser } from "../auth/session.js?build=01bb3a137a77";

function setWishCurrentStep(stepName, shouldFocus) {
  document.querySelectorAll(".wish-question-step").forEach((step) => {
    const active = step.dataset.wishStep === stepName;
    step.classList.toggle("is-current", active);
    step.setAttribute("aria-hidden", active ? "false" : "true");
  });
  document.querySelectorAll(".wish-question-step-tab").forEach((tab) => {
    tab.classList.toggle("is-current", tab.dataset.stepTarget === stepName);
    tab.setAttribute(
      "aria-selected",
      tab.dataset.stepTarget === stepName ? "true" : "false",
    );
  });
  if (shouldFocus) {
    const current = document.querySelector(
      '.wish-question-step[data-wish-step="' + stepName + '"]',
    );
    current
      ?.querySelector("input, select, button")
      ?.focus({ preventScroll: true });
  }
}

function updateWishFormProgress() {
  const steps = [
    Boolean(Input.text("wish-name")),
    Boolean(
      Input.text("wish-type") ||
      Input.text("wish-category") ||
      Input.raw("wish-cost"),
    ),
    Boolean(Input.text("wish-supplier")),
    Boolean(Input.text("wish-note")),
  ];
  const answered = steps.filter(Boolean).length;
  const label = document.getElementById("wish-form-progress-label");
  if (label) label.textContent = answered + " of 4 answered";
  const stepEls = Array.from(document.querySelectorAll(".wish-question-step"));
  document.querySelectorAll(".wish-question-step-tab").forEach((tab) => {
    const index = ["item", "target", "plan", "context"].indexOf(
      tab.dataset.stepTarget,
    );
    tab.classList.toggle("is-answered", !!steps[index]);
  });
  stepEls.forEach((step, index) => {
    step.classList.toggle("is-answered", !!steps[index]);
  });
}
window.updateWishFormProgress = updateWishFormProgress;

function focusWishStep(stepName) {
  const step = document.querySelector(
    '.wish-question-step[data-wish-step="' + stepName + '"]',
  );
  if (!step) return;
  setWishCurrentStep(stepName, false);
  step.scrollIntoView({ behavior: "smooth", block: "start" });
  step.querySelector("input, select, button")?.focus({ preventScroll: true });
}
window.focusWishStep = focusWishStep;
export function toggleWishAddMore(forceOpen) {
  const panel = document.getElementById("wish-add-more");
  const btn = document.getElementById("wish-add-more-toggle");
  if (!panel || !btn) return;
  const open = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.classList.toggle("is-open", open);
  const label = btn.querySelector(".wish-add-more-toggle-text");
  if (label)
    label.textContent = open ? "Hide other fields" : "Show other fields";
}
window.toggleWishAddMore = toggleWishAddMore;

export async function saveWishlistItem() {
  const isEditing = !!_editingWishlistId;
  const name = Input.text("wish-name");
  const unitField = document.getElementById("wish-unit");
  const typeField = document.getElementById("wish-type");
  const noteField = document.getElementById("wish-note");
  const statusField = document.getElementById("wish-status");
  const unit = unitField ? Input.text("wish-unit") || "Pcs" : "Pcs";
  const type = typeField ? Input.text("wish-type") : "";
  const note = noteField ? Input.text("wish-note") : "";
  const status = statusField
    ? normalizeWishlistStatus(Input.text("wish-status"))
    : "planned";
  const qtyRaw = Input.int("wish-qty");
  const estimatedCost = Input.money("wish-cost");
  const supplierId = Input.text("wish-supplier");
  if (!name) return Validate.fail("Enter item name", "wish-name");
  if (!Validate.intOptional(qtyRaw, "wish-qty", "Quantity")) return;
  const qty = qtyRaw === null || qtyRaw <= 0 ? 1 : qtyRaw;

  if (isEditing) {
    const existing = await dbGet("wishlist", _editingWishlistId);
    if (!existing) {
      setEditingWishlistId(null);
      toast("Wishlist item not found", "err");
      return;
    }
    Object.assign(existing, {
      name,
      unit,
      type: typeField ? type : existing.type || existing.category || "",
      category: typeField ? type : existing.category || existing.type || "",
      qty,
      requestedQty: qty + Number(existing.purchasedQty || 0),
      estimatedCost: estimatedCost > 0 ? estimatedCost : 0,
      supplierId,
      note: noteField ? note : existing.note || "",
      status: statusField ? status : existing.status || "planned",
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser ? currentUser.username : "system",
    });
    await dbPut("wishlist", existing);
    if (
      wishStatus(existing) === "stocked" ||
      wishStatus(existing) === "discarded"
    ) {
      moveWishlistItemsToGeneralList([existing.id]);
    }
    setEditingWishlistId(null);
    ["wish-name", "wish-qty", "wish-cost", "wish-supplier"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.value = "";
    });
    scheduleSync();
    showWishlistSection("list");
    await renderWishlistPage();
    await renderStockMonitorSummary();
    toast("Wishlist item updated", "ok");
    return;
  }

  const entry = {
    name,
    unit,
    qty,
    type,
    category: type,
    status,
    estimatedCost: estimatedCost > 0 ? estimatedCost : 0,
    note,
    supplierId,
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
  };
  entry.id = await dbAdd("wishlist", entry);
  const addList = _wishlistAddToSavedListId;
  setWishlistAddToSavedListId("");
  if (addList) assignWishlistItemToSavedList(entry.id, addList);
  ["wish-name", "wish-qty", "wish-cost", "wish-supplier"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  scheduleSync();
  if (addList) setActiveWishlistView("saved");
  showWishlistSection("list");
  await renderWishlistPage();
  await renderStockMonitorSummary();
  const budgetSummary = await computePurchaseBudget();
  toast(
    budgetSummary.unfunded > 0
      ? "Added to wishlist - budget warning"
      : "Added to wishlist",
    budgetSummary.unfunded > 0 ? "info" : "ok",
  );
}

export async function openEditWishlistItem(wishId) {
  const wish = await dbGet("wishlist", wishId);
  if (!wish) {
    toast("Wishlist item not found", "err");
    return;
  }
  setEditingWishlistId(Number(wishId));
  showWishlistSection("add");
  renderWishlistSupplierOptions();
  renderWishlistUnitOptions();
  const typeInput = document.getElementById("wish-type");
  if (typeInput) typeInput.value = wish.type || wish.category || "";
  mountWishTypeCascade();
  [
    ["wish-name", wish.name || ""],
    ["wish-unit", wish.unit || "Pcs"],
    ["wish-qty", Number(wish.qty || 0)],
    ["wish-cost", Number(wish.estimatedCost || 0)],
    ["wish-note", wish.note || ""],
    ["wish-status", normalizeWishlistStatus(wish.status)],
  ].forEach(([id, value]) => {
    const el = document.getElementById(id);
    if (el) el.value = value;
  });
  renderWishlistUnitOptions();
  const supplierEl = document.getElementById("wish-supplier");
  if (supplierEl) supplierEl.value = wish.supplierId || wish.supplier || "";
  const saveBtn = document.querySelector(".wish-save-btn");
  if (saveBtn)
    saveBtn.innerHTML =
      '<i class="fa-solid fa-floppy-disk"></i> Update wishlist item';
  const addTitle = document.querySelector(
    "#wishlist-add-panel .wish-section-title",
  );
  if (addTitle)
    addTitle.innerHTML =
      '<span class="wish-section-icon"><i class="fa-solid fa-pen"></i></span>Edit wishlist item';
  setTimeout(() => document.getElementById("wish-name")?.focus(), 100);
}
window.openEditWishlistItem = openEditWishlistItem;

function cancelWishlistEdit() {
  setEditingWishlistId(null);
  const saveBtn = document.querySelector(".wish-save-btn");
  if (saveBtn)
    saveBtn.innerHTML =
      '<i class="fa-solid fa-floppy-disk"></i> Save to wishlist';
  const addTitle = document.querySelector(
    "#wishlist-add-panel .wish-section-title",
  );
  if (addTitle)
    addTitle.innerHTML =
      '<span class="wish-section-icon"><i class="fa-solid fa-cube"></i></span>What do you want to stock? <span class="add-required">*</span>';
  [
    "wish-name",
    "wish-unit",
    "wish-qty",
    "wish-cost",
    "wish-supplier",
    "wish-note",
    "wish-status",
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  const statusEl = document.getElementById("wish-status");
  if (statusEl) statusEl.value = "planned";
  const typeInput = document.getElementById("wish-type");
  if (typeInput) typeInput.value = "";
  mountWishTypeCascade();
  toggleWishAddMore(false);
  showWishlistSection("list");
}
window.cancelWishlistEdit = cancelWishlistEdit;

export async function deleteWishlistItem(id, skipRender) {
  const wishId = Number(id);
  if (!Number.isInteger(wishId) || wishId < 1) return;
  const wish = await dbGet("wishlist", wishId);
  moveWishlistItemsToGeneralList([wishId]);
  await removeWishPhoto(wishId);
  await cascadeDeleteRecord("wishlist", wishId, wish);
  if (!skipRender) {
    await renderWishlistPage();
    await renderStockMonitor();
    await renderStockMonitorSummary();
  }
}
