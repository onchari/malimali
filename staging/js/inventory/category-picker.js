// Cascading category picker used by the item and wishlist forms.

import { escapeHtml } from "../core/format.js?build=80e509788720";
import { UI, toast } from "../ui/dom.js?build=80e509788720";
import {
  _activeChildTypes,
  _categoryHasActiveChildren,
  _normTypeId,
  getTypeById,
  getTypeRecord,
  getCategoryAncestors,
} from "./category-tree.js?build=80e509788720";
import { onTypeChange } from "./item-form.js?build=80e509788720";
import {
  handleCategoryScrollClick,
  renderTypeChips,
  updateCategoryScrollButtons,
} from "./stock-filters.js?build=80e509788720";
import {
  applyAddFormFootwearUI,
  isAddFormFootwearContext,
  syncAddCascadeFootwearDataset,
} from "./shoe-form.js?build=80e509788720";

window.closeCategoryPicker = closeCategoryPicker;
window.openCategoryPicker = openCategoryPicker;

window.addEventListener("resize", () => {
  document
    .querySelectorAll(".inventory-category-navigation")
    .forEach(updateCategoryScrollButtons);
});

document.addEventListener("click", handleCategoryScrollClick);

export function getAddCascadePathRecords() {
  return _getCascadePathFromWrap(document.getElementById("f-type-cascade"))
    .map((id) => getTypeById(id))
    .filter(Boolean);
}

export function _getAddCascadePathIds() {
  return _getCascadePathFromWrap(document.getElementById("f-type-cascade"));
}

export function _addTypeBreadcrumbIndicatesFootwear() {
  const el = document.getElementById("f-type-breadcrumb");
  if (!el || el.hidden) return false;
  const t = (el.textContent || "").toLowerCase();
  return /\bfootwear\b/.test(t) || t.includes("👟");
}

function _typePathToRoot(typeName) {
  const rec = getTypeRecord(typeName);
  if (!rec) return [];
  return [...getCategoryAncestors(rec).reverse(), rec];
}

function _typePathFromId(typeId) {
  const rec = getTypeById(typeId);
  if (!rec) return [];
  return [...getCategoryAncestors(rec).reverse(), rec];
}

function _getCascadePathFromWrap(wrap) {
  if (!wrap) return [];
  try {
    return JSON.parse(wrap.dataset.pathIds || "[]")
      .map((n) => _normTypeId(n))
      .filter((id) => id != null);
  } catch (_) {
    return [];
  }
}

function _setCascadePathOnWrap(wrap, ids) {
  if (wrap) wrap.dataset.pathIds = JSON.stringify(ids || []);
}

function _syncCascadeValueEl(config, rec) {
  const el = config.valueEl;
  if (!el || !rec) {
    if (el) el.value = "";
    return;
  }
  const val = config.valueMode === "id" ? String(rec.id) : rec.name;
  if (el.tagName === "SELECT") {
    let opt = Array.from(el.options).find((o) => o.value === val);
    if (!opt) {
      opt = document.createElement("option");
      opt.value = val;
      opt.textContent = val;
      el.appendChild(opt);
    }
    el.value = val;
  } else {
    el.value = val;
  }
}

function _resolveCascadePathIds(config, selectedValue, preservePath) {
  const wrap = config.wrap;
  if (selectedValue) {
    if (config.valueMode === "id") {
      const path = _typePathFromId(_normTypeId(selectedValue));
      const ids = path.map((x) => x.id);
      _setCascadePathOnWrap(wrap, ids);
      return ids;
    }
    const path = _typePathToRoot(selectedValue);
    const ids = path.map((x) => x.id);
    _setCascadePathOnWrap(wrap, ids);
    return ids;
  }
  if (preservePath) return _getCascadePathFromWrap(wrap);
  _setCascadePathOnWrap(wrap, []);
  return [];
}

function _updateCascadeBreadcrumb(config, pathIds, committed) {
  const breadcrumb = config.breadcrumbEl;
  if (!breadcrumb) return;
  const pathRecs = pathIds.map((id) => getTypeById(id)).filter(Boolean);
  if (committed && pathRecs.length) {
    breadcrumb.hidden = false;
    breadcrumb.textContent = pathRecs
      .map((t) => (t.emoji || "📦") + " " + t.name)
      .join(" > ");
  } else if (pathRecs.length) {
    breadcrumb.hidden = false;
    breadcrumb.textContent =
      pathRecs.map((t) => (t.emoji || "📦") + " " + t.name).join(" > ") +
      " >...";
  } else {
    breadcrumb.hidden = true;
    breadcrumb.textContent = "";
  }
}

function _catPickBtnHtml(placeholder, selected) {
  if (selected && selected.name) {
    return (
      '<span class="cat-pick-val">' +
      (selected.emoji || "📦") +
      " " +
      escapeHtml(selected.name) +
      "</span>" +
      '<span class="cat-pick-chevron" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>'
    );
  }
  return (
    '<span class="cat-pick-ph">' +
    escapeHtml(placeholder) +
    "</span>" +
    '<span class="cat-pick-chevron" aria-hidden="true"><i class="fa-solid fa-chevron-right"></i></span>'
  );
}

function _appendCascadePickButton(
  wrap,
  config,
  depth,
  parentId,
  currentId,
  currentRec,
) {
  const ph0 = config.placeholder || "Choose category...";
  const phN = config.placeholderSub || "Choose sub-category...";
  const placeholder = depth === 0 ? ph0 : phN;
  const children = _activeChildTypes(parentId);
  const useNativeSelect = ["f-type", "off-type"].includes(config.idPrefix);
  const step = document.createElement("div");
  step.className = "add-cascade-step";
  if (depth > 0 && !useNativeSelect) {
    const lbl = document.createElement("span");
    lbl.className = "add-cascade-step-lbl";
    lbl.textContent = depth === 1 ? "Sub-category" : "Sub-category " + depth;
    step.appendChild(lbl);
  }

  const onSelect = (id) => {
    const newPath = _getCascadePathFromWrap(wrap).slice(0, depth);
    if (id) newPath.push(_normTypeId(id));
    _setCascadePathOnWrap(wrap, newPath);
    syncAddCascadeFootwearDataset(newPath);
    const deepest = newPath.length
      ? getTypeById(newPath[newPath.length - 1])
      : null;
    if (
      deepest &&
      (!config.requireLeaf || !_categoryHasActiveChildren(deepest.id))
    ) {
      _syncCascadeValueEl(config, deepest);
    } else if (config.requireLeaf) {
      if (config.valueEl) config.valueEl.value = "";
    }
    if (config.idPrefix === "f-type")
      applyAddFormFootwearUI(isAddFormFootwearContext());
    let rerenderValue = "";
    if (
      config.requireLeaf &&
      deepest &&
      !_categoryHasActiveChildren(deepest.id)
    ) {
      rerenderValue =
        config.valueMode === "id" ? String(deepest.id) : deepest.name;
    } else if (config.valueEl && config.valueEl.value) {
      rerenderValue = config.valueEl.value;
    }
    config.rerender(rerenderValue, { preservePath: true });
    syncAddCascadeFootwearDataset(newPath);
    if (config.idPrefix === "f-type") onTypeChange();
  };

  if (useNativeSelect) {
    const select = document.createElement("select");
    select.className = "add-select cat-pick-native";
    select.id = config.idPrefix + (depth === 0 ? "-parent" : "-sub-" + depth);
    select.setAttribute("data-depth", String(depth));
    select.setAttribute(
      "aria-label",
      depth === 0 ? "Category" : "Sub-category",
    );
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.textContent = placeholder;
    select.appendChild(placeholderOption);
    children.forEach((child) => {
      const option = document.createElement("option");
      option.value = String(child.id);
      option.textContent = (child.emoji || "📦") + " " + child.name;
      select.appendChild(option);
    });
    select.value = currentId != null ? String(currentId) : "";
    select.addEventListener("change", () => onSelect(select.value));
    step.appendChild(select);
  } else {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cat-pick-btn" + (currentRec ? " has-value" : "");
    btn.id = config.idPrefix + (depth === 0 ? "-parent" : "-sub-" + depth);
    btn.setAttribute("data-depth", String(depth));
    btn.innerHTML = currentRec
      ? _catPickBtnHtml("", { name: currentRec.name, emoji: currentRec.emoji })
      : _catPickBtnHtml(placeholder, null);
    btn.addEventListener("click", () => {
      if (!children.length) {
        toast(
          depth === 0 ? "No categories available" : "No sub-categories here",
          "err",
        );
        return;
      }
      let subtitle =
        depth === 0 ? "Pick the main category" : "Pick the next level";
      if (parentId) {
        const parentRec = getTypeById(parentId);
        if (parentRec)
          subtitle =
            "Under: " + (parentRec.emoji || "📦") + " " + parentRec.name;
      }
      openCategoryPicker({
        compact: config.idPrefix === "wish-type",
        title: depth === 0 ? "Choose category" : "Choose sub-category",
        subtitle,
        items: children.map((t) => ({
          id: String(t.id),
          name: t.name,
          emoji: t.emoji || "📦",
          hint: _categoryHasActiveChildren(t.id)
            ? "Has more sub-categories"
            : "Use this category",
          hasChildren: _categoryHasActiveChildren(t.id),
        })),
        currentId: currentId ? String(currentId) : "",
        allowClear: true,
        onSelect,
      });
    });
    step.appendChild(btn);
  }

  wrap.appendChild(step);
}

function renderCategoryCascade(config, selectedValue, opts) {
  const wrap = config.wrap;
  if (!wrap) return;
  const preservePath = !!(opts && opts.preservePath);
  const pathIds = _resolveCascadePathIds(config, selectedValue, preservePath);

  wrap.innerHTML = "";
  let parentId = null;
  let depth = 0;

  while (depth < pathIds.length) {
    const rec = getTypeById(pathIds[depth]);
    if (!rec) break;
    _appendCascadePickButton(wrap, config, depth, parentId, rec.id, rec);
    parentId = rec.id;
    depth += 1;
  }

  if (_activeChildTypes(parentId).length) {
    _appendCascadePickButton(wrap, config, depth, parentId, null, null);
  }

  const deepestId = pathIds.length ? pathIds[pathIds.length - 1] : null;
  const deepestRec = deepestId ? getTypeById(deepestId) : null;
  const isComplete =
    deepestRec &&
    (!config.requireLeaf || !_categoryHasActiveChildren(deepestId));

  if (isComplete) {
    _syncCascadeValueEl(config, deepestRec);
  } else if (config.requireLeaf && config.valueEl) {
    config.valueEl.value = "";
  }

  _updateCascadeBreadcrumb(
    config,
    pathIds,
    !!(isComplete && config.valueEl && config.valueEl.value),
  );
  wrap.classList.toggle("is-locked", !!config.locked);

  if (config.idPrefix === "f-type") syncAddCascadeFootwearDataset(pathIds);

  if (!(opts && opts.skipChange) && config.onChange) config.onChange();
}

function _makeCascadeConfig(base) {
  const idPrefix = base.idPrefix || "cat";
  const wrap = base.wrap || document.getElementById(idPrefix + "-cascade");
  return {
    wrap,
    valueEl: base.valueEl,
    valueMode: base.valueMode || "name",
    requireLeaf: base.requireLeaf !== false,
    breadcrumbEl:
      base.breadcrumbEl || document.getElementById(idPrefix + "-breadcrumb"),
    idPrefix,
    placeholder: base.placeholder || "Choose category...",
    placeholderSub: base.placeholderSub || "Choose sub-category...",
    locked: !!base.locked,
    onChange: base.onChange || null,
    rerender(selectedValue, opts) {
      renderCategoryCascade(this, selectedValue, opts);
    },
  };
}

function mountCategoryCascadeField(opts) {
  if (!opts || !opts.valueEl) return;
  const idPrefix = opts.idPrefix || opts.valueEl.id;
  let wrap = opts.wrap || document.getElementById(idPrefix + "-cascade");
  if (!wrap && opts.valueEl.parentNode) {
    wrap = document.createElement("div");
    wrap.id = idPrefix + "-cascade";
    wrap.className = "add-cascade";
    opts.valueEl.classList.add("cat-pick-hidden-select");
    opts.valueEl.parentNode.insertBefore(wrap, opts.valueEl);
  }
  opts.valueEl.classList.add("cat-pick-hidden-select");
  opts.valueEl.setAttribute("tabindex", "-1");
  opts.valueEl.setAttribute("aria-hidden", "true");
  const config = _makeCascadeConfig({ ...opts, wrap, idPrefix });
  renderCategoryCascade(config, opts.valueEl.value || "", { skipChange: true });
  return config;
}

export function mountWishTypeCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("wish-type-cascade"),
    valueEl: document.getElementById("wish-type"),
    breadcrumbEl: document.getElementById("wish-type-breadcrumb"),
    idPrefix: "wish-type",
    valueMode: "name",
    requireLeaf: true,
    placeholder: "Category...",
  });
}

export function mountOffTypeCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("off-type-cascade"),
    valueEl: document.getElementById("off-type"),
    idPrefix: "off-type",
    valueMode: "name",
    requireLeaf: true,
    placeholder: "Category?",
    placeholderSub: "Sub-category?",
  });
}

export function mountNewSubParentCascade() {
  mountCategoryCascadeField({
    wrap: document.getElementById("new-sub-parent-cascade"),
    valueEl: document.getElementById("new-sub-parent"),
    breadcrumbEl: document.getElementById("new-sub-parent-breadcrumb"),
    idPrefix: "new-sub-parent",
    valueMode: "id",
    requireLeaf: false,
    placeholder: "Parent category (optional - leave blank for top-level)",
  });
}

function renderAddTypeCascade(selectedTypeName, opts) {
  const hidden = UI.el("f-type");
  if (!hidden) return;
  const config = _makeCascadeConfig({
    wrap: document.getElementById("f-type-cascade"),
    valueEl: hidden,
    valueMode: "name",
    requireLeaf: true,
    breadcrumbEl: document.getElementById("f-type-breadcrumb"),
    idPrefix: "f-type",
    locked: hidden.disabled,
    placeholder: "Category?",
    placeholderSub: "Sub-category?",
    // Do not close over opts.skipTypeChange - config.rerender() reuses this callback after
    // renderTypeSelect({ skipTypeChange: true }), which would block onTypeChange forever.
    onChange: () => onTypeChange(),
  });
  const selectedName =
    selectedTypeName != null ? selectedTypeName : hidden.value || "";
  const cascadeOpts = Object.assign({}, opts || {}, {
    skipChange: !!(opts && opts.skipTypeChange),
  });
  renderCategoryCascade(config, selectedName, cascadeOpts);
}

function closeCategoryPicker() {
  const el = document.getElementById("category-picker-sheet");
  if (el) el.remove();
}

function openCategoryPicker(opts) {
  closeCategoryPicker();
  const items = (opts && opts.items) || [];
  const sheet = document.createElement("div");
  sheet.id = "category-picker-sheet";
  sheet.className =
    "cat-picker-overlay" + (opts.compact ? " cat-picker-compact" : "");
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");

  const renderList = (filter) => {
    const q = (filter || "").trim().toLowerCase();
    const filtered = q
      ? items.filter((it) => (it.name || "").toLowerCase().includes(q))
      : items;
    if (!filtered.length) {
      return '<div class="cat-picker-empty">No categories match your search.</div>';
    }
    return filtered
      .map((it) => {
        const depth = it.depth || 0;
        const pad = depth
          ? ' style="padding-left:' + (12 + depth * 14) + 'px;"'
          : "";
        const sel =
          String(opts.currentId || "") === String(it.id) ? " selected" : "";
        return (
          '<button type="button" class="cat-picker-item' +
          sel +
          '" data-id="' +
          escapeHtml(String(it.id)) +
          '"' +
          pad +
          ">" +
          '<span class="cat-picker-emoji">' +
          (it.emoji || "📦") +
          "</span>" +
          '<span class="cat-picker-body">' +
          '<span class="cat-picker-name">' +
          escapeHtml(it.name || "") +
          "</span>" +
          (it.hint
            ? '<span class="cat-picker-hint">' + escapeHtml(it.hint) + "</span>"
            : "") +
          "</span>" +
          (it.hasChildren ? '<span class="cat-picker-tag">Sub</span>' : "") +
          "</button>"
        );
      })
      .join("");
  };

  sheet.innerHTML =
    '<div class="cat-picker-panel">' +
    '<div class="cat-picker-handle"></div>' +
    '<div class="cat-picker-header">' +
    '<div class="cat-picker-title">' +
    escapeHtml(opts.title || "Choose category") +
    "</div>" +
    (opts.subtitle
      ? '<div class="cat-picker-sub">' + escapeHtml(opts.subtitle) + "</div>"
      : "") +
    "</div>" +
    '<div class="cat-picker-search-wrap">' +
    '<i class="fa-solid fa-magnifying-glass cat-picker-search-icon"></i>' +
    '<input type="search" class="cat-picker-search" placeholder="Search categories..." autocomplete="off" spellcheck="false">' +
    "</div>" +
    '<div class="cat-picker-list">' +
    renderList("") +
    "</div>" +
    (opts.allowClear
      ? '<button type="button" class="cat-picker-clear">Clear selection</button>'
      : "") +
    '<button type="button" class="cat-picker-cancel">Cancel</button>' +
    "</div>";

  sheet.addEventListener("click", (e) => {
    if (e.target === sheet) closeCategoryPicker();
  });
  sheet
    .querySelector(".cat-picker-panel")
    .addEventListener("click", (e) => e.stopPropagation());

  const listEl = sheet.querySelector(".cat-picker-list");
  const searchEl = sheet.querySelector(".cat-picker-search");

  listEl.addEventListener("click", (e) => {
    const btn = e.target.closest(".cat-picker-item");
    if (!btn) return;
    const id = btn.getAttribute("data-id");
    closeCategoryPicker();
    if (opts.onSelect) opts.onSelect(id || "");
  });

  searchEl.addEventListener("input", () => {
    listEl.innerHTML = renderList(searchEl.value);
  });

  const clearBtn = sheet.querySelector(".cat-picker-clear");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      closeCategoryPicker();
      if (opts.onSelect) opts.onSelect("");
    });
  }
  sheet
    .querySelector(".cat-picker-cancel")
    .addEventListener("click", closeCategoryPicker);

  document.body.appendChild(sheet);
  requestAnimationFrame(() => {
    sheet.classList.add("open");
    if (opts.focusSearch) searchEl.focus();
  });
}

export function setAddFormType(typeName, opts) {
  const hidden = UI.el("f-type");
  if (!hidden) return;
  hidden.value = typeName || "";
  renderAddTypeCascade(typeName || "", {
    skipTypeChange: opts && opts.skipTypeChange,
  });
}

export function setAddTypeLocked(locked) {
  const hidden = UI.el("f-type");
  if (hidden) hidden.disabled = !!locked;
  const wrap = document.getElementById("f-type-cascade");
  if (wrap) wrap.classList.toggle("is-locked", !!locked);
}

export function renderAllTypeDropdowns() {
  renderAddTypeCascade(UI.el("f-type")?.value || "", { skipTypeChange: true });
  mountWishTypeCascade();
  mountOffTypeCascade();
  mountNewSubParentCascade();
  renderTypeChips();
}

export function renderTypeSelect() {
  renderAddTypeCascade(UI.el("f-type")?.value || "", { skipTypeChange: true });
}
