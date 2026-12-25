const SHOE_SIZE_RANGE_DEFAULTS = Object.freeze({ min: 18, max: 45 });
const LOW_STOCK_LEVEL = 1;
const OUT_STOCK_LEVEL = 0;
// Shared inventory-domain helpers used by Inventory, Sales, and app workflows.
let types = [];
let allItems = [];

function _legacyFootwearName(typeName) {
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

function isFootwearType(typeName) {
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

function categoryRecordIsFootwear(rec) {
  if (!rec) return false;
  if (rec.isFootwear === true) return true;
  if (rec.isFootwear === false) {
    return getCategoryAncestors(rec).some((a) => a.isFootwear === true);
  }
  return isFootwearType(rec.name);
}

function _sortTypes(a, b) {
  return (
    (a.sortOrder || 0) - (b.sortOrder || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  );
}

async function getShoeSizes(itemCode) {
  if (!itemCode) return [];
  const all = await dbAll("shoe_sizes");
  const normalizedCode = String(itemCode).trim().toLowerCase();
  return all
    .filter(
      (s) =>
        String(s.itemCode || "")
          .trim()
          .toLowerCase() === normalizedCode,
    )
    .sort((a, b) => Number(a.size) - Number(b.size));
}

function normalizeShoeSizeValue(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) return "";
  const numeric = Number(raw);
  return Number.isFinite(numeric) ? String(numeric) : raw.toLowerCase();
}

function findShoeSizeRecord(sizes, size) {
  const target = normalizeShoeSizeValue(size);
  return (sizes || []).find(
    (record) =>
      normalizeShoeSizeValue(record.size) === target ||
      normalizeShoeSizeValue(
        String(record.codeSize || "").replace(/^[^_]*_/, ""),
      ) === target,
  );
}

async function ensureShoeSizeRecord(item, size) {
  if (!item || !item.isShoe) return null;
  const normalizedSize = normalizeShoeSizeValue(size);
  if (!normalizedSize) return null;
  const sizes = await getShoeSizes(item.code);
  const existing = findShoeSizeRecord(sizes, normalizedSize);
  if (existing) {
    const normalized = {
      ...existing,
      itemId: item.id,
      itemCode: item.code,
      size: Number.isFinite(Number(normalizedSize))
        ? Number(normalizedSize)
        : normalizedSize,
      codeSize: item.code + "_" + normalizedSize,
    };
    if (
      String(existing.itemId) !== String(normalized.itemId) ||
      String(existing.itemCode) !== String(normalized.itemCode) ||
      normalizeShoeSizeValue(existing.size) !== normalizedSize ||
      existing.codeSize !== normalized.codeSize
    ) {
      await dbPut("shoe_sizes", normalized);
      if (typeof fbSyncShoeSize === "function") fbSyncShoeSize(normalized);
    }
    return normalized;
  }

  const record = {
    itemId: item.id,
    itemCode: item.code,
    size: Number.isFinite(Number(normalizedSize))
      ? Number(normalizedSize)
      : normalizedSize,
    codeSize: item.code + "_" + normalizedSize,
    buyPrice: Number(item.buyPrice || item.buy || 0),
    sellPrice: Number(item.sellPrice || item.sell || 0),
    profit:
      Number(item.sellPrice || item.sell || 0) -
      Number(item.buyPrice || item.buy || 0),
    qty: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  record.id = await dbAdd("shoe_sizes", record);
  if (typeof fbSyncShoeSize === "function") fbSyncShoeSize(record);
  return record;
}

async function repairShoeSizeRecords() {
  const items = await dbAll("items");
  const sizes = await dbAll("shoe_sizes");
  const sales = await dbAll("sales");
  let repaired = 0;

  const grouped = new Map();
  for (const size of sizes) {
    const code = String(size.itemCode || "").trim().toLowerCase();
    if (!code) continue;
    const key = code + ":" + normalizeShoeSizeValue(size.size);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(size);
  }

  for (const duplicates of grouped.values()) {
    if (duplicates.length < 2) continue;
    const winner = duplicates[0];
    const qty = duplicates.reduce(
      (total, record) => total + Number(record.qty || 0),
      0,
    );
    winner.qty = qty;
    await dbPut("shoe_sizes", winner);
    for (const loser of duplicates.slice(1))
      await dbDelete("shoe_sizes", loser.id);
    repaired++;
  }

  for (const item of items) {
    if (!item.isShoe) continue;
    const code = String(item.code || "").trim();
    if (!code) continue;
    const current = await getShoeSizes(code);
    const derived = new Set();

    for (const sale of sales) {
      if (
        String(sale.itemCode || "").trim().toLowerCase() === code.toLowerCase() &&
        (sale.itemSize || sale.size)
      ) {
        derived.add(normalizeShoeSizeValue(sale.itemSize || sale.size));
      }
    }

    for (const field of [item.variant, item.size, item.sizeSet]) {
      if (field == null) continue;
      String(field)
        .split(/[,;]/)
        .forEach((value) => {
          const normalized = normalizeShoeSizeValue(value);
          if (normalized) derived.add(normalized);
        });
    }
    if (Array.isArray(item.sizes)) {
      item.sizes.forEach((size) =>
        derived.add(normalizeShoeSizeValue(size.size || size)),
      );
    }
    const range = String(item.name || "").match(/(\d{1,3})\s*[-–]\s*(\d{1,3})/);
    if (range) {
      let low = Number(range[1]);
      let high = Number(range[2]);
      if (low <= high && high - low <= 40) {
        for (let size = low; size <= high; size++) derived.add(String(size));
      }
    }

    if (!current.length) {
      for (const size of derived) await ensureShoeSizeRecord(item, size);
    } else {
      for (const size of current) {
        const normalized = {
          ...size,
          itemId: item.id,
          itemCode: item.code,
          size: normalizeShoeSizeValue(size.size),
          codeSize: item.code + "_" + normalizeShoeSizeValue(size.size),
        };
        normalized.size = Number(normalized.size) || normalized.size;
        await dbPut("shoe_sizes", normalized);
      }
    }
  }
  return repaired;
}

async function enrichShoeItems(items) {
  const allSz = await dbAll("shoe_sizes");
  items.forEach((item) => {
    if (item.isShoe) {
      const code = String(item.code || "").trim().toLowerCase();
      const sizes = allSz.filter(
        (s) =>
          String(s.itemCode || "").trim().toLowerCase() === code,
      );
      item.qty = sizes.reduce((t, s) => t + (s.qty || 0), 0);
    }
  });
}

function getTypeObj(name) {
  return (
    types.find((t) => t.name === name) || {
      name,
      emoji: "📦",
      color: "#334155",
    }
  );
}

function _categoryHasActiveChildren(typeId) {
  return _activeChildTypes(typeId).length > 0;
}

function _activeChildTypes(parentId) {
  return types
    .filter(
      (t) => _typeParentMatches(t.parentId, parentId) && isCategoryActive(t),
    )
    .sort(_sortTypes);
}
