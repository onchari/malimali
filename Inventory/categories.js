function getTypeRecord(name) {
  if (!name) return null;
  return types.find((t) => t.name === name) || null;
}

function _normTypeId(id) {
  if (id == null || id === "") return null;
  const n = Number(id);
  return Number.isFinite(n) ? n : id;
}

function getTypeById(id) {
  const nid = _normTypeId(id);
  if (nid == null) return null;
  return types.find((t) => _normTypeId(t.id) === nid) || null;
}

function _typeParentMatches(typeParentId, parentId) {
  if (parentId == null) return typeParentId == null;
  return _normTypeId(typeParentId) === _normTypeId(parentId);
}

function getCategoryAncestors(rec) {
  const chain = [];
  let cur = rec;
  const seen = new Set();
  while (cur && cur.parentId) {
    if (seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    const parent = getTypeById(cur.parentId);
    if (!parent) break;
    chain.push(parent);
    cur = parent;
  }
  return chain;
}

function isCategoryActive(rec) {
  if (!rec || rec.active === false) return false;
  return getCategoryAncestors(rec).every((a) => a.active !== false);
}

function isDescendantOfType(typeRec, ancestorId) {
  if (!typeRec || ancestorId == null) return false;
  const aid = _normTypeId(ancestorId);
  let cur = typeRec;
  const seen = new Set();
  while (cur && cur.parentId) {
    if (_normTypeId(cur.parentId) === aid) return true;
    if (seen.has(cur.parentId)) break;
    seen.add(cur.parentId);
    cur = getTypeById(cur.parentId);
  }
  return false;
}

function walkCategoryTree(visitor) {
  const roots = types.filter((t) => t.parentId == null).sort(_sortTypes);
  function walkChildren(parentId, depth) {
    types
      .filter((t) => _typeParentMatches(t.parentId, parentId))
      .sort(_sortTypes)
      .forEach((child) => {
        visitor(child, depth);
        walkChildren(child.id, depth + 1);
      });
  }
  roots.forEach((r) => {
    visitor(r, 0);
    walkChildren(r.id, 1);
  });
}

function collectCategoryDescendantIds(parentId) {
  const ids = [];
  function walk(pid) {
    types
      .filter((t) => _typeParentMatches(t.parentId, pid))
      .forEach((c) => {
        ids.push(c.id);
        walk(c.id);
      });
  }
  walk(parentId);
  return ids;
}

function populateCategoryParentSelect(selectEl) {
  if (!selectEl) return;
  const cur = selectEl.value;
  let html = '<option value="">Parent category...</option>';
  walkCategoryTree((rec, depth) => {
    const indent = depth ? "\u2003".repeat(depth) + "\u21b3 " : "";
    html +=
      '<option value="' +
      rec.id +
      '">' +
      indent +
      escapeHtml((rec.emoji || "📦") + " " + rec.name) +
      "</option>";
  });
  selectEl.innerHTML = html;
  if (cur) selectEl.value = cur;
}

function _sortTypes(a, b) {
  return (
    (a.sortOrder || 0) - (b.sortOrder || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

function getOrderedTypesForDropdown() {
  const opts = [];
  walkCategoryTree((rec, depth) => {
    if (isCategoryActive(rec)) opts.push({ rec, depth });
  });
  return opts;
}

function itemMatchesTypeFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "incomplete") return !!item.incomplete;
  if ((item.type || "") === filterName) return true;
  const itemRec = getTypeRecord(item.type);
  const filterRec = getTypeRecord(filterName);
  if (itemRec && filterRec && isDescendantOfType(itemRec, filterRec.id))
    return true;
  return false;
}
