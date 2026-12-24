const test = require("node:test");
const assert = require("node:assert/strict");
const { computeDrift } = require("../reconcile");

test("ordinary stock is comparable only when it has a migration opening baseline", () => {
  const complete = computeDrift({
    items: [{ id: "i1", code: "A", qty: 12 }],
    stock_moves: [{ itemId: "i1", delta: 12, reason: "migrate" }],
  });
  assert.equal(complete.rows[0].comparable, true);
  assert.equal(complete.rows[0].delta, 0);

  const incomplete = computeDrift({
    items: [{ id: "i1", code: "A", qty: 12 }],
    stock_moves: [{ itemId: "i1", delta: 12, reason: "sale" }],
  });
  assert.equal(incomplete.rows[0].comparable, false);
  assert.equal(incomplete.rows[0].ledgerQty, null);
});

test("footwear reconciliation is per size and ignores parent aggregate moves", () => {
  const result = computeDrift({
    items: [{ id: "i2", code: "SHOE", isShoe: true, qty: 99 }],
    shoe_sizes: [
      { id: "s39", itemId: "i2", size: "39", qty: 5 },
      { id: "s40", itemId: "i2", size: "40", qty: 4 },
    ],
    stock_moves: [
      { itemId: "i2", delta: 99, reason: "migrate" },
      { itemId: "i2", sizeId: "39", delta: 5, reason: "migrate" },
      { itemId: "i2", sizeId: "40", delta: 4, reason: "migrate" },
    ],
  });

  assert.equal(result.rows[0].comparable, true);
  assert.equal(result.rows[0].currentQty, 9);
  assert.equal(result.rows[0].ledgerQty, 9);
  assert.equal(result.rows[0].delta, 0);
});

test("footwear reconciliation excludes Record Only sizes from drift", () => {
  const result = computeDrift({
    items: [{ id: "i2", code: "SHOE", isShoe: true, isRecord: false, qty: 5 }],
    shoe_sizes: [
      { id: "s39", itemId: "i2", size: "39", qty: 5 },
      { id: "s40", itemId: "i2", size: "40", qty: 0, isRecord: true },
    ],
    stock_moves: [
      { itemId: "i2", sizeId: "39", delta: 5, reason: "migrate" },
    ],
  });

  assert.equal(result.rows[0].comparable, true);
  assert.equal(result.rows[0].currentQty, 5);
  assert.equal(result.rows[0].ledgerQty, 5);
  assert.equal(result.rows[0].delta, 0);
});
