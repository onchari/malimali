const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "core", "utilities.js"),
  "utf8",
);
const databaseSource = fs.readFileSync(
  path.join(__dirname, "..", "core", "database.js"),
  "utf8",
);
const transactionServicesSource = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "src",
    "transactions",
    "transaction-service.js",
  ),
  "utf8",
);
const stockLedgerSource = fs.readFileSync(
  path.join(__dirname, "..", "Inventory", "stock-ledger.js"),
  "utf8",
);

function createUtilities(currency = "KES") {
  const context = vm.createContext({ currency });
  vm.runInContext(source, context);
  return context;
}

test("shared HTML escaping handles nulls and encodes markup", () => {
  const utilities = createUtilities();

  assert.equal(utilities.escapeHtml(null), "");
  assert.equal(
    utilities.escapeHtml(`<tag a="b">&'`),
    "&lt;tag a=&quot;b&quot;&gt;&amp;&#39;",
  );
});

test("product code normalization and numeric formatting retain existing behavior", () => {
  const utilities = createUtilities();

  assert.equal(utilities.sanitiseCode(" ab-12 / c "), "AB-12C");
  assert.equal(utilities.fmtN(1500), "1,500");
  assert.equal(utilities.fmt(1500.5), "KES 1,500.5");
});

test("currency formatting uses the configured application currency", () => {
  const utilities = createUtilities("USD");

  assert.equal(utilities.fmt(12), "USD 12");
});

test("core scripts share globals in their configured load order", () => {
  const context = vm.createContext({ window: {} });
  vm.runInContext(databaseSource, context);
  vm.runInContext(transactionServicesSource, context);
  vm.runInContext("const currency = 'KES';", context);
  vm.runInContext(source, context);
  vm.runInContext(stockLedgerSource, context);

  assert.equal(vm.runInContext("APP_VERSION", context), "1.6");
  assert.equal(vm.runInContext("DB_VER", context), 21);
  assert.equal(typeof context.dbAll, "function");
  assert.equal(typeof context.dbGet, "function");
  assert.equal(typeof context._writeLocal, "function");
  assert.equal(typeof context.dbAdd, "function");
  assert.equal(typeof context.dbPut, "function");
  assert.equal(typeof context.dbDelete, "function");
  assert.equal(context.fmt(12), "KES 12");
  assert.equal(typeof context.appendStockMove, "function");
  assert.equal(typeof context.recomputeDerivedQtyForItem, "function");
  assert.equal(typeof context.recordStockAudit, "function");
  assert.equal(context.window.recordStockAudit, context.recordStockAudit);
  assert.equal(
    context._stockMoveId({
      reason: "sale",
      refId: "sale-1",
      itemId: 7,
    }),
    "sale:sale-1:7:_",
  );
  assert.equal(typeof context.buildStockQuantitySnapshot, "function");
  assert.equal(typeof context.window.isStockRecordOnly, "function");
});
