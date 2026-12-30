// Finds existing items by code while adding stock.

import { escapeHtml, sanitiseCode } from "../core/format.js?build=b260b2199a62";
import { dbGet } from "../db/store.js?build=b260b2199a62";
import { UI, toast } from "../ui/dom.js?build=b260b2199a62";
import { showPage } from "../ui/navigation.js?build=b260b2199a62";
import { allItems, activeItems } from "./catalog-state.js?build=b260b2199a62";
import { clearForm } from "./item-form.js?build=b260b2199a62";
import { openSheet } from "./item-detail.js?build=b260b2199a62";
import { isAddFormFootwearContext } from "./shoe-form.js?build=b260b2199a62";
import { preloadShoeSizesForAdd } from "./shoe-restock.js?build=b260b2199a62";

// Code autocomplete helpers

export async function findCodeMatchesForSave(code) {
  const clean = sanitiseCode(code);
  if (!clean) return [];
  const source = allItems && allItems.length ? allItems : await activeItems();
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  return [...exact, ...startsWith, ...contains, ...nameMatch].slice(0, 10);
}

export async function onCodeInput() {
  const raw = UI.el("f-code").value;
  const clean = sanitiseCode(raw);
  UI.el("f-code").value = clean;
  if (!clean) {
    clearCodeMatchSelect();
    hideCodeDropdown();
    return;
  }
  const source = allItems && allItems.length ? allItems : await activeItems();

  // De-duplicate by code then search: exact to startsWith to contains
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      !seen.has("NAME_" + i.code) &&
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  const matches = [...exact, ...startsWith, ...contains, ...nameMatch].slice(
    0,
    10,
  );

  if (!matches.length) {
    clearCodeMatchSelect("No match");
    hideCodeDropdown();
    return;
  }
  showCodeDropdown(matches, clean);

  const exactMatches = matches.filter((i) => i.code === clean);
  if (
    exactMatches.length === 1 &&
    exactMatches[0].isShoe &&
    isAddFormFootwearContext() &&
    !UI.el("edit-id")?.value
  ) {
    await preloadShoeSizesForAdd(exactMatches[0].code);
  }
}

export function showCodeDropdown(items, typedCode) {
  const select = document.getElementById("code-match-select");
  if (select) {
    select.onchange = () => selectExistingItemFromDropdown(select.value);
    select.disabled = !items.length;
    select.style.opacity = items.length ? "1" : "0.55";
    select.style.cursor = items.length ? "pointer" : "not-allowed";
    select.innerHTML =
      '<option value="">Match existing code...</option>' +
      items
        .map(
          (item) =>
            '<option value="' +
            item.id +
            '">' +
            escapeHtml(item.code) +
            "</option>",
        )
        .join("");
    hideCodeDropdown();
    return;
  }

  let dd = document.getElementById("code-dropdown");
  if (!dd) {
    dd = document.createElement("div");
    dd.id = "code-dropdown";
    dd.className = "code-dd";
    const cf = UI.el("f-code");
    if (cf) cf.parentNode.appendChild(dd);
  }
  dd.innerHTML = items
    .map((item) => {
      const isExact = item.code === typedCode;
      return `<div class="code-dd-item${isExact ? " code-dd-exact" : ""}" data-click="selectExistingItem(${item.id})">
      <div class="code-dd-code">${escapeHtml(item.code)}</div>
    </div>`;
    })
    .join("");
  dd.style.display = "block";
}

export function hideCodeDropdown() {
  const dd = document.getElementById("code-dropdown");
  if (dd) dd.style.display = "none";
}

export function clearCodeMatchSelect(label = "Match existing code...") {
  const select = document.getElementById("code-match-select");
  if (!select) return;
  select.innerHTML = '<option value="">' + escapeHtml(label) + "</option>";
  select.value = "";
  select.disabled = true;
  select.style.opacity = "0.55";
  select.style.cursor = "not-allowed";
}

function selectExistingItemFromDropdown(value) {
  const id = parseInt(value);
  if (!id) return;
  selectExistingItem(id);
}

export async function selectExistingItem(itemId) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      hideCodeDropdown();
      return;
    }
    hideCodeDropdown();

    // If on the Add page: open the item's detail sheet directly
    // This lets the user see, restock, edit or sell without creating a duplicate
    showPage("list");
    setTimeout(async () => {
      await openSheet(itemId);
    }, 80);
  } catch (e) {
    console.error("[selectExistingItem]", e);
    toast("Error: " + e.message, "err");
  }
}

export function exitRestockMode() {
  clearForm();
}
