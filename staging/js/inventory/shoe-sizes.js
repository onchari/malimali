// Reads, creates and repairs per-size footwear records.

import { _nextHlc } from "../db/sync-clock.js?build=bd037c5a621a";
import { dbAdd, dbAll, dbDelete, dbPut } from "../db/store.js?build=bd037c5a621a";
import { fbSyncShoeSize } from "../sync/record-sync.js?build=bd037c5a621a";

export async function getShoeSizes(itemCode) {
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

export function findShoeSizeRecord(sizes, size) {
  const target = normalizeShoeSizeValue(size);
  return (sizes || []).find(
    (record) =>
      normalizeShoeSizeValue(record.size) === target ||
      normalizeShoeSizeValue(
        String(record.codeSize || "").replace(/^[^_]*_/, ""),
      ) === target,
  );
}

export async function ensureShoeSizeRecord(item, size) {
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

export async function repairShoeSizeRecords() {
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
    winner.qty = winner.qtyCache = qty;
    winner.stockBase = { qty, at: _nextHlc() };
    await dbPut("shoe_sizes", winner);
    for (const loser of duplicates.slice(1))
      await dbDelete("shoe_sizes", loser.id);
    repaired++;
  }

  for (const item of items) {
    if (!item.isShoe || item.archived) continue;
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
      const low = Number(range[1]);
      const high = Number(range[2]);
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

export async function enrichShoeItems(items) {
  const allSz = await dbAll("shoe_sizes");
  items.forEach((item) => {
    if (item.isShoe) {
      const sizes = allSz.filter((s) => String(s.itemId) === String(item.id));
      item.qty = sizes.reduce((t, s) => t + (s.qty || 0), 0);
    }
  });
}
