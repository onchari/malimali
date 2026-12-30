#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const StockReconciliation = require('./stock-reconciliation');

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
  return StockReconciliation.createLedgerReport(data);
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
