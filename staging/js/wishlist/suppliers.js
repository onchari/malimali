// Suppliers and units for the wishlist.

import { askYesNo } from "../ui/ask.js?build=01bb3a137a77";
import { publishSetting } from "../settings/shared-settings.js?build=01bb3a137a77";
import { KEY_WISHLIST_SUPPLIERS } from "../core/config.js?build=01bb3a137a77";
import { escapeHtml, jsArg } from "../core/format.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { getActiveUnits } from "../settings/units.js?build=01bb3a137a77";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=01bb3a137a77";

function getWishlistSuppliers() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(KEY_WISHLIST_SUPPLIERS) || "[]",
    );
    return Array.isArray(saved)
      ? saved.filter(Boolean).sort((a, b) => a.localeCompare(b))
      : [];
  } catch (_) {
    return [];
  }
}

export const sharedSupplierNames = getWishlistSuppliers;

/** Add a supplier made on the Suppliers page to the names the wishlist offers. */
export function shareSupplierName(name) {
  const suppliers = getWishlistSuppliers();
  if (suppliers.some((supplier) => supplier.toLowerCase() === name.toLowerCase())) return;
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify([...suppliers, name]));
  publishSetting("suppliers");
}

export function renderWishlistSupplierOptions() {
  const select = document.getElementById("wish-supplier");
  if (!select) return;
  const current = select.value;
  const suppliers = getWishlistSuppliers();
  select.innerHTML =
    '<option value="">From Where?</option>' +
    suppliers
      .map(
        (supplier) =>
          '<option value="' +
          escapeHtml(supplier) +
          '">' +
          escapeHtml(supplier) +
          "</option>",
      )
      .join("");
  select.value = suppliers.includes(current) ? current : "";
}

export function renderWishlistUnitOptions() {
  const picker = document.getElementById("wish-unit-picker");
  const valueInput = document.getElementById("wish-unit");
  if (!picker || !valueInput) return;
  const current = valueInput.value;
  const units = getActiveUnits();
  const selected = units.some((unit) => unit.abbr === current)
    ? current
    : units[0]?.abbr || "";
  valueInput.value = selected;
  picker.innerHTML = units.length
    ? units
        .map(
          (unit) =>
            '<button type="button" class="unit-chip wish-unit-chip' +
            (unit.abbr === selected ? " unit-chip-on" : "") +
            '" role="radio" aria-checked="' +
            (unit.abbr === selected ? "true" : "false") +
            '" data-click="selectWishlistUnit(' +
            jsArg(unit.abbr) +
            ')"><span class="unit-chip-abbr">' +
            escapeHtml(unit.abbr) +
            '</span><span class="unit-chip-name">' +
            escapeHtml(unit.name) +
            "</span></button>",
        )
        .join("")
    : '<span class="wish-unit-empty">No active units</span>';
}

export function selectWishlistUnit(abbr) {
  const valueInput = document.getElementById("wish-unit");
  if (!valueInput) return;
  const activeUnits = getActiveUnits();
  valueInput.value = activeUnits.some((unit) => unit.abbr === abbr)
    ? abbr
    : activeUnits[0]?.abbr || "";
  renderWishlistUnitOptions();
}

export function renderWishlistSuppliers() {
  const list = document.getElementById("wishlist-suppliers-list");
  if (!list) return;
  const suppliers = getWishlistSuppliers();
  list.innerHTML = suppliers.length
    ? suppliers
        .map(
          (supplier) =>
            '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--outline-variant);"><span>' +
            escapeHtml(supplier) +
            '</span><button type="button" class="settings-btn settings-btn--ghost" data-click="removeWishlistSupplier(' +
            jsArg(supplier) +
            ')"><i class="fa-solid fa-trash"></i></button></div>',
        )
        .join("")
    : '<div style="font-size:var(--text-xs);color:var(--on-surface-variant);">No suppliers added yet.</div>';
  renderWishlistSupplierOptions();
}

export function addWishlistSupplier() {
  const input = document.getElementById("supplier-setting-input");
  const name = String(input?.value || "").trim();
  if (!name) return toast("Enter a supplier name", "err");
  const suppliers = getWishlistSuppliers();
  if (
    !suppliers.some((supplier) => supplier.toLowerCase() === name.toLowerCase())
  )
    suppliers.push(name);
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(suppliers));
  publishSetting("suppliers");
  if (input) input.value = "";
  renderWishlistSuppliers();
  toast("Supplier added", "ok");
}

export async function removeWishlistSupplier(name) {
  if (!(await askYesNo("Remove this supplier?\n" + name + " is taken off the list. Items that name them keep the name."))) return;
  const suppliers = getWishlistSuppliers().filter(
    (supplier) => supplier !== name,
  );
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(suppliers));
  publishSetting("suppliers");
  renderWishlistSuppliers();
}
