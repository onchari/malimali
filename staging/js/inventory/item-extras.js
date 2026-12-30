// Brand, minimum quantity and expiry date on the item form.

import { escapeHtml } from "../core/format.js?build=3d98d81207b7";
import { db } from "../db/connection.js?build=3d98d81207b7";
import { listRecords } from "../records/store.js?build=3d98d81207b7";

/** Fill the fields for an item, or empty them for a new one. */
export function showItemExtras(item = {}) {
  const field = (id) => document.getElementById(id);
  if (!field("f-brand")) return;
  field("f-min-qty").value = item.minQty ?? "";
  field("f-expiry").value = item.expiryDate || "";
  field("f-brand").dataset.chosen = item.brand || "";
  field("add-more-details").open = !!(item.brand || item.minQty != null || item.expiryDate);
  fillBrands();
}

async function fillBrands() {
  const select = document.getElementById("f-brand");
  if (!db) return;
  const names = (await listRecords("brand")).map((brand) => brand.name);
  const chosen = select.dataset.chosen;
  if (chosen && !names.includes(chosen)) names.push(chosen);
  select.innerHTML =
    '<option value="">No brand</option>' +
    names.sort((a, b) => a.localeCompare(b)).map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  select.value = chosen;
}

export function readItemExtras() {
  const value = (id) => document.getElementById(id)?.value || "";
  const minimum = Number(value("f-min-qty"));
  return {
    brand: value("f-brand") || undefined,
    minQty: value("f-min-qty") !== "" && Number.isInteger(minimum) && minimum >= 0 ? minimum : undefined,
    expiryDate: value("f-expiry") || undefined,
  };
}
