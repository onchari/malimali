const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(
  path.join(root, "Inventory", "stock-ledger.js"),
  "utf8",
);

function createContext(overrides = {}) {
  const base = {
    window: {},
    db: null,
    dbAll: async () => [],
    dbGet: async () => undefined,
    dbPut: async () => {},
    dbAdd: async () => 1,
    recordStockInvestment: async () => null,
    fbSyncItem: async () => {},
    _syncClient: () => "client",
  };
  const context = vm.createContext(base);
  vm.runInContext(source, context);
  Object.assign(context, overrides);
  return context;
}

test("standard item restock updates quantity, prices, ledger, finance, and sync", async () => {
  const item = {
    id: 7,
    code: "M-1",
    name: "Milk",
    qty: 3,
    buyPrice: 10,
    sellPrice: 20,
  };
  const investments = [];
  const synced = [];
  let atomicMutation;
  const context = createContext({
    persistStockMutationAtomically: async (mutation) => {
      atomicMutation = mutation;
      return { id: "receive:restock-1:7:", ...mutation };
    },
    recordStockInvestment: async (...args) => investments.push(args),
    fbSyncItem: async (record) => synced.push({ ...record }),
  });

  const result = await context.persistStandardItemRestock({
    item,
    quantity: 4,
    buyPrice: 12,
    sellPrice: 25,
    refId: "restock-1",
    actor: "onchari",
  });

  assert.equal(result.nextQty, 7);
  assert.equal(result.unitBuy, 12);
  assert.equal(result.unitSell, 25);
  assert.equal(item.qty, 7);
  assert.equal(item.qtyCache, 7);
  assert.equal(item.buyPrice, 12);
  assert.equal(item.sellPrice, 25);
  assert.equal(item.profit, 13);
  assert.equal(atomicMutation.delta, 4);
  assert.equal(atomicMutation.reason, "receive");
  assert.equal(atomicMutation.refId, "restock-1");
  assert.equal(atomicMutation.actor, "onchari");
  assert.equal(investments.length, 1);
  assert.equal(investments[0][1], 48);
  assert.equal(investments[0][2], 4);
  assert.equal(synced.length, 1);
});

test("standard item restock rejects footwear and Record Only items", async () => {
  const context = createContext();
  await assert.rejects(
    context.persistStandardItemRestock({
      item: { id: 1, isShoe: true },
      quantity: 1,
      refId: "shoe",
    }),
    /shoe size/,
  );
  await assert.rejects(
    context.persistStandardItemRestock({
      item: { id: 2, isRecord: true },
      quantity: 1,
      refId: "record",
    }),
    /Record Only/,
  );
});

test("standard item restock propagates atomic write failures", async () => {
  const failure = new Error("Stock mutation aborted");
  let investmentCount = 0;
  let syncCount = 0;
  const context = createContext({
    persistStockMutationAtomically: async () => {
      throw failure;
    },
    recordStockInvestment: async () => {
      investmentCount += 1;
    },
    fbSyncItem: async () => {
      syncCount += 1;
    },
  });

  await assert.rejects(
    context.persistStandardItemRestock({
      item: { id: 7, code: "M-1", qty: 1 },
      quantity: 2,
      refId: "restock-failed",
    }),
    (error) => error === failure,
  );
  assert.equal(investmentCount, 0);
  assert.equal(syncCount, 0);
});
