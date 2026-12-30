// Finds categories and walks the parent and sub-category tree.

import { types } from "./catalog-state.js?build=bd037c5a621a";

export function _legacyFootwearName(typeName) {
  if (!typeName) return false;
  const n = typeName.toLowerCase();
  return (
    n.includes("shoe") ||
    n.includes("footwear") ||
    n.includes("boot") ||
    n.includes("sandal") ||
    n.includes("slipper") ||
    n.includes("sneaker")
  );
}

export function getTypeRecord(name) {
  if (!name) return null;
  return types.find((t) => t.name === name) || null;
}

export function _normTypeId(id) {
  if (id == null || id === "") return null;
  const n = Number(id);
  return Number.isFinite(n) ? n : id;
}

export function getTypeById(id) {
  const nid = _normTypeId(id);
  if (nid == null) return null;
  return types.find((t) => _normTypeId(t.id) === nid) || null;
}

export function _typeParentMatches(typeParentId, parentId) {
  if (parentId == null) return typeParentId == null;
  return _normTypeId(typeParentId) === _normTypeId(parentId);
}

export function getCategoryAncestors(rec) {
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

export function isCategoryActive(rec) {
  if (!rec || rec.active === false) return false;
  return getCategoryAncestors(rec).every((a) => a.active !== false);
}

export function isDescendantOfType(typeRec, ancestorId) {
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

export function walkCategoryTree(visitor) {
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

export function collectCategoryDescendantIds(parentId) {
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

export function isFootwearType(typeName) {
  if (!typeName || !String(typeName).trim()) return false;
  const rec = getTypeRecord(typeName);
  if (rec) {
    if (rec.isFootwear === true) return true;
    if (rec.isFootwear === false) {
      for (const anc of getCategoryAncestors(rec)) {
        if (anc.isFootwear === true) return true;
      }
      return false;
    }
    for (const anc of getCategoryAncestors(rec)) {
      if (anc.isFootwear === true) return true;
    }
  }
  return _legacyFootwearName(typeName);
}

export function categoryRecordIsFootwear(rec) {
  if (!rec) return false;
  if (rec.isFootwear === true) return true;
  if (rec.isFootwear === false) {
    return getCategoryAncestors(rec).some((a) => a.isFootwear === true);
  }
  return isFootwearType(rec.name);
}

export function _sortTypes(a, b) {
  return (
    (a.sortOrder || 0) - (b.sortOrder || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

export function getTypeObj(name) {
  return (
    types.find((t) => t.name === name) || {
      name,
      emoji: "📦",
      color: "#334155",
    }
  );
}

export function _categoryHasActiveChildren(typeId) {
  return _activeChildTypes(typeId).length > 0;
}

export function _activeChildTypes(parentId) {
  return types
    .filter(
      (t) => _typeParentMatches(t.parentId, parentId) && isCategoryActive(t),
    )
    .sort(_sortTypes);
}
