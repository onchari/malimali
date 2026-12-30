// Category management in Settings.

import { askYesNo } from "../ui/ask.js?build=f2f2b6aaa7da";
import { publishSetting } from "../settings/shared-settings.js?build=f2f2b6aaa7da";
import { escapeHtml } from "../core/format.js?build=f2f2b6aaa7da";
import { dbAdd, dbAll, dbDelete, dbPut } from "../db/store.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { updateHeader } from "../ui/refresh.js?build=f2f2b6aaa7da";
import { setTypes, types, activeItems } from "./catalog-state.js?build=f2f2b6aaa7da";
import {
  _typeParentMatches,
  collectCategoryDescendantIds,
  getTypeById,
  isFootwearType,
  walkCategoryTree,
} from "./category-tree.js?build=f2f2b6aaa7da";
import { _aiUpdateKeyUI, getGeminiKey } from "./ai-assistant.js?build=f2f2b6aaa7da";
import { loadTypes, normalizeTypeRecords } from "./category-store.js?build=f2f2b6aaa7da";
import {
  mountNewSubParentCascade,
  renderAllTypeDropdowns,
} from "./category-picker.js?build=f2f2b6aaa7da";
import { renderList } from "./stock-list.js?build=f2f2b6aaa7da";
import { renderDashboard } from "../reports/dashboard.js?build=f2f2b6aaa7da";


let selectedEmoji = "📦";

export async function renderCategorySettings() {
  try {
    setTypes(await dbAll("types"));
    await normalizeTypeRecords();
    renderAllTypeDropdowns();
    // Populate saved Gemini key status
    const saved = getGeminiKey();
    const keyInp = document.getElementById("gemini-api-key-input");
    if (keyInp) keyInp.value = saved ? saved.slice(0, 8) + "••••••••••••" : "";
    _aiUpdateKeyUI(!!saved);
    const list = document.getElementById("categories-list");
    if (!list) return;
    if (!types.length) {
      list.innerHTML =
        '<div style="color:var(--on-surface-variant);font-size:var(--text-sm);padding:8px;">No categories yet</div>';
      return;
    }
    mountNewSubParentCascade();

    const countDescendants = (id) => collectCategoryDescendantIds(id).length;

    const rowHtml = (t, depth) => {
      const active = t.active !== false;
      const footwear = isFootwearType(t.name);
      const subCount = countDescendants(t.id);
      const pad = 12 + Math.min(depth, 12) * 14;
      return (
        '<div class="cat-row' +
        (depth ? " cat-sub" : "") +
        '" data-id="' +
        t.id +
        '" style="padding-left:' +
        pad +
        'px;">' +
        '<div class="cat-row-main">' +
        '<span class="cat-emoji">' +
        escapeHtml(t.emoji || "📦") +
        "</span>" +
        '<div class="cat-info">' +
        '<div class="cat-name">' +
        escapeHtml(t.name) +
        (depth
          ? ' <span class="cat-subcount">L' + (depth + 1) + "</span>"
          : "") +
        (subCount
          ? ' <span class="cat-subcount">' + subCount + " nested</span>"
          : "") +
        "</div>" +
        '<div class="cat-meta">' +
        (active ? "Active in dropdowns" : "Hidden from dropdowns") +
        (footwear ? " - Size-grid mode" : "") +
        "</div>" +
        "</div>" +
        '<div class="cat-toggles">' +
        '<button type="button" class="cat-toggle' +
        (active ? " on" : "") +
        '" data-click="toggleCategoryActive(' +
        t.id +
        ')" title="Show in dropdowns">' +
        (active ? "ON" : "OFF") +
        "</button>" +
        '<button type="button" class="cat-toggle foot' +
        (footwear ? " on" : "") +
        '" data-click="toggleCategoryFootwear(' +
        t.id +
        ')" title="Use shoe size grid">' +
        "Sizes</button>" +
        '<button type="button" class="type-del" data-click="deleteType(' +
        t.id +
        ')">X</button>' +
        "</div>" +
        "</div>" +
        "</div>"
      );
    };

    let html = "";
    walkCategoryTree((rec, depth) => {
      html += rowHtml(rec, depth);
    });
    list.innerHTML = html;
  } catch (e) {
    console.error("[renderCategorySettings]", e);
    toast("Error loading categories: " + e.message, "err");
  }
}

window.renderCategorySettings = renderCategorySettings;
window.renderTypes = renderCategorySettings;
window.toggleCategoryActive = toggleCategoryActive;
window.toggleCategoryFootwear = toggleCategoryFootwear;
window.addCategoryOrSub = addCategoryOrSub;

async function toggleCategoryActive(id) {
  const t = types.find((x) => x.id === id);
  if (!t) return;
  t.active = t.active === false;
  await dbPut("types", t);
  await loadTypes();
  publishSetting("categories");
  renderCategorySettings();
}

async function toggleCategoryFootwear(id) {
  const t = types.find((x) => x.id === id);
  if (!t) return;
  t.isFootwear = !t.isFootwear;
  await dbPut("types", t);
  await loadTypes();
  publishSetting("categories");
  renderCategorySettings();
  toast(
    t.isFootwear
      ? "Size-grid mode ON for " + t.name
      : "Size-grid mode OFF for " + t.name,
    "ok",
  );
}
window.toggleCategoryActive = toggleCategoryActive;
window.toggleCategoryFootwear = toggleCategoryFootwear;

export function pickEmoji(el) {
  document.querySelectorAll(".ep").forEach((e) => e.classList.remove("sel"));
  el.classList.add("sel");
  selectedEmoji = el.dataset.e;
}

// Single "Add category" form covers both cases: no parent selected in the
// cascade -> top-level category; parent selected -> sub-category under it
// (replaces the old separate addType()/addSubCategory() + their two forms).
async function addCategoryOrSub() {
  try {
    const name = (document.getElementById("new-type-name")?.value || "").trim();
    if (!name) {
      toast("Enter a category name", "err");
      return;
    }
    if (types.find((t) => t.name.toLowerCase() === name.toLowerCase())) {
      toast("Category already exists", "err");
      return;
    }

    const parentRaw = document.getElementById("new-sub-parent")?.value;
    const parentId = parentRaw ? parseInt(parentRaw, 10) : null;
    const parent = parentId ? getTypeById(parentId) : null;

    const isFootwear = parent
      ? isFootwearType(parent.name)
      : document.getElementById("new-type-footwear")?.checked || false;
    const sortOrder = parentId
      ? types.filter((t) => _typeParentMatches(t.parentId, parentId)).length + 1
      : types.length + 1;

    await dbAdd("types", {
      name,
      emoji: parent?.emoji || selectedEmoji,
      color: parent?.color || "#1e293b",
      active: true,
      parentId,
      isFootwear,
      sortOrder,
    });

    document.getElementById("new-type-name").value = "";
    const ft = document.getElementById("new-type-footwear");
    if (ft) ft.checked = false;

    await loadTypes();
    publishSetting("categories");
    renderCategorySettings();
    toast(parentId ? "Sub-category added" : "Category added", "ok");
  } catch (e) {
    console.error("[addCategoryOrSub]", e);
    toast("Error: " + e.message, "err");
  }
}
window.addCategoryOrSub = addCategoryOrSub;

export async function deleteType(id) {
  try {
    const allItems = await activeItems();
    const typeObj = getTypeById(id);
    const descIds = collectCategoryDescendantIds(id);
    const descRecords = descIds.map((did) => getTypeById(did)).filter(Boolean);
    const namesToCheck = [
      typeObj?.name,
      ...descRecords.map((t) => t.name),
    ].filter(Boolean);
    const inUse = allItems.filter((i) => namesToCheck.includes(i.type)).length;
    let msg = 'Delete "' + (typeObj ? typeObj.name : "this category") + '"?';
    if (descIds.length)
      msg +=
        "\n\nAlso deletes " +
        descIds.length +
        " nested sub-categor" +
        (descIds.length === 1 ? "y" : "ies") +
        ".";
    if (inUse > 0)
      msg +=
        "\n\n" +
        inUse +
        " item(s) still use these names - they will keep the label.";
    if (!(await askYesNo(msg))) return;
    for (const did of descIds) await dbDelete("types", did);
    await dbDelete("types", id);
    await loadTypes();
    publishSetting("categories");
    await renderCategorySettings();
    await renderList();
    await renderDashboard();
    updateHeader();
    toast("Category deleted", "ok");
  } catch (e) {
    console.error("[deleteType]", e);
    toast("Error: " + e.message, "err");
  }
}
