#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

function toNumber(value, fallback = 0) {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') {
    const arr = Object.values(value);
    return Array.isArray(arr) ? arr.flatMap((entry) =>
      Array.isArray(entry) ? entry : [entry],
    ) : [];
  }
  return [];
}

function computeDrift(data) {
  const items = normalizeArray(data.items);
  const shoeSizes = normalizeArray(data.shoe_sizes || data.shoeSizes);
  const stockMoves = normalizeArray(data.stock_moves || data.stockMoves);

  const rows = [];
  for (const item of items) {
    const itemIdRaw = item.id ?? item.itemId ?? item.code;
    const itemKey = String(itemIdRaw ?? 'unknown');
    let currentQty;
    let ledgerQty = null;
    let comparable = false;

    if (item.isShoe) {
      const sizes = shoeSizes.filter((size) => {
        const sizeItemRaw = size.itemId ?? size.item_id ?? size.itemCode ?? size.item_code;
        return String(sizeItemRaw ?? 'unknown') === itemKey;
      });
      const sizeParts = sizes.map((size) => {
        if (size.isRecord === true || item.isRecord === true) {
          return {
            current: 0,
            ledger: 0,
            hasOpening: true,
          };
        }
        const sizeKeys = [
          size.id,
          size.size,
          size.codeSize,
        ].filter((value) => value != null).map((value) => String(value));
        const moves = stockMoves.filter((move) => {
          const moveItemRaw = move.itemId ?? move.item_id ?? move.itemCode ?? move.item_code;
          if (String(moveItemRaw ?? 'unknown') !== itemKey) return false;
          const moveSize = move.sizeId ?? move.size_id ?? move.size;
          return moveSize != null && sizeKeys.includes(String(moveSize));
        });
        return {
          current: toNumber(size.qty, 0),
          ledger: moves.reduce((sum, move) => sum + toNumber(move.delta, 0), 0),
          hasOpening: moves.some((move) => move.reason === 'migrate'),
        };
      });
      comparable = sizes.length > 0 && sizeParts.every((part) => part.hasOpening);
      currentQty = sizeParts.reduce((sum, part) => sum + part.current, 0);
      ledgerQty = comparable
        ? sizeParts.reduce((sum, part) => sum + part.ledger, 0)
        : null;
    } else {
      const moves = stockMoves.filter((move) => {
        const moveItemRaw = move.itemId ?? move.item_id ?? move.itemCode ?? move.item_code;
        const moveSize = move.sizeId ?? move.size_id;
        return String(moveItemRaw ?? 'unknown') === itemKey &&
          (moveSize == null || moveSize === '');
      });
      const hasOpening = moves.some((move) => move.reason === 'migrate');
      currentQty = toNumber(item.qty, 0);
      comparable = hasOpening;
      ledgerQty = comparable
        ? moves.reduce((sum, move) => sum + toNumber(move.delta, 0), 0)
        : null;
    }
    const delta = comparable ? ledgerQty - currentQty : null;
    rows.push({
      itemId: item.id ?? item.itemId ?? item.code ?? itemKey,
      code: item.code || item.name || itemKey,
      name: item.name || item.code || itemKey,
      isShoe: !!item.isShoe,
      currentQty,
      ledgerQty,
      comparable,
      delta,
    });
  }

  const comparableRows = rows.filter((row) => row.comparable);
  const totalDrift =
    comparableRows.length === rows.length
      ? comparableRows.reduce((sum, row) => sum + row.delta, 0)
      : null;
  return {
    rows,
    totalDrift,
    comparable: comparableRows.length,
    notComparable: rows.length - comparableRows.length,
  };
}

function loadDataFromFile(filePath) {
  const abs = path.resolve(filePath);
  const raw = fs.readFileSync(abs, 'utf8');
  return JSON.parse(raw);
}

function printUsage() {
  console.log('Usage: node reconcile.js <firestore-export.json>');
  console.log('If you pass no file, a small demo dataset is used so the script can be validated.');
}

function main() {
  const target = process.argv[2];
  const sample = {
    items: [
      { id: 'i1', code: 'A100', name: 'Alpha', qty: 12 },
      { id: 'i2', code: 'B200', name: 'Beta', qty: 9, isShoe: true },
    ],
    shoe_sizes: [
      { itemId: 'i2', size: 39, qty: 5 },
      { itemId: 'i2', size: 40, qty: 4 },
    ],
    stock_moves: [
      { itemId: 'i1', delta: 12, reason: 'migrate' },
      { itemId: 'i2', sizeId: '39', delta: 5, reason: 'migrate' },
      { itemId: 'i2', sizeId: '40', delta: 4, reason: 'migrate' },
    ],
  };

  const data = target ? loadDataFromFile(target) : sample;
  const result = computeDrift(data);

  console.log('Stock ledger reconciliation (movement totals compared with current stock)');
  console.log(
    'Total variance:',
    result.totalDrift == null ? 'unavailable (some items have no ledger movements)' : result.totalDrift,
  );
  console.log('Rows:');

  if (!result.rows.length) {
    console.log('No item rows found.');
    return;
  }

  for (const row of result.rows) {
    console.log(
      `${row.code} | ledger=${row.ledgerQty == null ? 'unavailable' : row.ledgerQty} | current=${row.currentQty} | variance=${row.delta == null ? 'unavailable' : row.delta} | comparable=${row.comparable ? 'yes' : 'no'} | shoe=${row.isShoe ? 'yes' : 'no'}`,
    );
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error('reconcile.js failed:', error.message);
    printUsage();
    process.exitCode = 1;
  }
}

module.exports = { computeDrift, normalizeArray, toNumber };
