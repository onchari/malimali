const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(
  path.join(root, "Inventory", "footwear.js"),
  "utf8",
);

test("footwear record APIs load after persistence helpers and have one owner", () => {
  const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const inventoryItemsSource = fs.readFileSync(
    path.join(root, "Inventory", "inventory-items.js"),
    "utf8",
  );
  const databaseLoad = indexSource.indexOf('"core/database.js"');
  const transactionLoad = indexSource.indexOf(
    '"src/transactions/transaction-service.js"',
  );
  const footwearLoad = indexSource.indexOf('"Inventory/footwear.js"');
  const stockLedgerLoad = indexSource.indexOf('"Inventory/stock-ledger.js"');
  const inventoryItemsLoad = indexSource.indexOf(
    '"Inventory/inventory-items.js"',
  );
  const salesLoad = indexSource.indexOf('"Sales/sales.js"');
  const appLoad = indexSource.indexOf('"app.js"', salesLoad);

  assert.ok(databaseLoad >= 0);
  assert.ok(transactionLoad > databaseLoad);
  assert.ok(footwearLoad > transactionLoad);
  assert.ok(stockLedgerLoad > footwearLoad);
  assert.ok(stockLedgerLoad < inventoryItemsLoad);
  assert.ok(inventoryItemsLoad > footwearLoad);
  assert.ok(salesLoad > footwearLoad);
  assert.ok(appLoad > salesLoad);
  for (const helper of [
    "getShoeSizes",
    "normalizeShoeSizeValue",
    "findShoeSizeRecord",
    "ensureShoeSizeRecord",
    "upsertShoeSize",
    "persistShoeMutationAtomically",
    "setFootwearTracking",
    "persistFootwearSingleSizeRestock",
    "persistFootwearBulkRestock",
    "resolveFootwearSizeForEdit",
    "deleteFootwearSize",
  ]) {
    assert.ok(source.includes(`function ${helper}(`));
    assert.ok(!appSource.includes(`function ${helper}(`));
    if (helper === "upsertShoeSize")
      assert.ok(!inventoryItemsSource.includes(`function ${helper}(`));
  }
  assert.ok(inventoryItemsSource.includes("function confirmBulkShoeRestock("));
  assert.ok(!appSource.includes("function confirmBulkShoeRestock("));
  const singleRestockStart = appSource.indexOf(
    'if (editIdRaw && editIdRaw.startsWith("shoe_restock_"))',
  );
  const singleRestockEnd = appSource.indexOf(
    'if (editIdRaw && editIdRaw.startsWith("shoe_edit_"))',
    singleRestockStart,
  );
  assert.ok(singleRestockStart >= 0);
  assert.ok(singleRestockEnd > singleRestockStart);
  const singleRestockBranch = appSource.slice(
    singleRestockStart,
    singleRestockEnd,
  );
  assert.ok(singleRestockBranch.includes("persistFootwearSingleSizeRestock"));
  assert.ok(!singleRestockBranch.includes("persistShoeMutationAtomically"));
});

function createContext(overrides = {}) {
  const context = vm.createContext({
    dbAll: async () => [],
    dbAdd: async () => 1,
    dbGet: async () => undefined,
    dbPut: async () => {},
    dbDelete: async () => {},
    isStockRecordOnly: (item, sizeRecord) =>
      sizeRecord?.isRecord != null
        ? Boolean(sizeRecord.isRecord)
        : Boolean(item?.isRecord),
    appendStockMove: async (move) => ({ ...move }),
    persistShoeMutationAtomically: async () => null,
    recomputeDerivedQtyForItem: async () => 0,
    recordStockAudit: async () => null,
    _queueSync: async () => {},
    recordStockInvestment: async () => null,
    fbSyncItem: async () => {},
    fbSyncShoeSize() {},
  });
  vm.runInContext(source, context);
  Object.assign(context, overrides);
  return context;
}

test("shoe size lookup filters by normalized item code and sorts by size", async () => {
  let reads = 0;
  const context = createContext({
    dbAll: async (store) => {
      assert.equal(store, "shoe_sizes");
      reads += 1;
      return [
        { itemCode: "sh-1", size: 42 },
        { itemCode: "other", size: 39 },
        { itemCode: "SH-1", size: 38 },
      ];
    },
  });

  assert.deepEqual(
    Array.from(
      await context.getShoeSizes(" SH-1 "),
      (record) => Number(record.size),
    ),
    [38, 42],
  );
  assert.deepEqual(Array.from(await context.getShoeSizes("")), []);
  assert.equal(reads, 1);
});

test("footwear tracking helper is exported at module scope", () => {
  const context = createContext();
  assert.equal(typeof context.setFootwearTracking, "function");
});

test("footwear mutation IDs parse item and size safely", () => {
  const context = createContext();
  const parsed = context.parseFootwearMutationId(
    "shoe_restock_8_42",
    "shoe_restock",
  );
  assert.equal(parsed.itemId, 8);
  assert.equal(parsed.size, "42");
  assert.equal(
    context.parseFootwearMutationId("shoe_edit_bad_42", "shoe_edit"),
    null,
  );
});

test("footwear edit resolution selects tracked size or falls back", async () => {
  const sizes = [
    { id: 21, itemCode: "SH-1", size: 41, qty: 2, isRecord: true },
    { id: 22, itemCode: "SH-1", size: 42, qty: 4, isRecord: false },
  ];
  const context = createContext({
    dbAll: async (store) =>
      store === "shoe_sizes" ? sizes.map((record) => ({ ...record })) : [],
  });
  const item = { id: 8, code: "SH-1", isShoe: true };

  const resolved = await context.resolveFootwearSizeForEdit(item, null);
  assert.equal(resolved.requestedSize, 42);
  assert.equal(resolved.size.id, 22);

  const selected = await context.resolveFootwearSizeForEdit(item, 41);
  assert.equal(selected.requestedSize, 41);
  assert.equal(selected.size.id, 21);
});

test("footwear size deletion blocks sales and movement history", async () => {
  const item = { id: 8, code: "SH-1", name: "Shoes", isShoe: true, qty: 4 };
  const sizes = [
    { id: 21, itemId: 8, itemCode: "SH-1", size: 42, qty: 4 },
  ];
  let deleted = 0;
  const context = createContext({
    dbAll: async (store) =>
      store === "shoe_sizes"
        ? sizes.map((record) => ({ ...record }))
        : store === "sales"
          ? [{ itemId: 8, itemSize: "42", status: "complete" }]
          : [],
    dbDelete: async () => {
      deleted += 1;
    },
  });
  await assert.rejects(
    context.deleteFootwearSize(item, 42),
    /sales history/,
  );
  assert.equal(deleted, 0);

  const movementContext = createContext({
    dbAll: async (store) =>
      store === "shoe_sizes"
        ? sizes.map((record) => ({ ...record }))
        : store === "stock_moves"
          ? [{ itemId: "8", sizeId: "21", delta: 4 }]
          : [],
    dbDelete: async () => {
      deleted += 1;
    },
  });
  await assert.rejects(
    movementContext.deleteFootwearSize(item, 42),
    /stock-movement history/,
  );
  assert.equal(deleted, 0);
});

test("footwear size deletion removes the size and recalculates parent stock", async () => {
  const item = { id: 8, code: "SH-1", name: "Shoes", isShoe: true, qty: 9 };
  let sizes = [
    { id: 21, itemId: 8, itemCode: "SH-1", size: 42, qty: 4 },
    { id: 22, itemId: 8, itemCode: "SH-1", size: 43, qty: 5 },
  ];
  const deleted = [];
  const synced = [];
  const context = createContext({
    dbAll: async (store) =>
      store === "shoe_sizes"
        ? sizes.map((record) => ({ ...record }))
        : store === "sales"
          ? []
          : store === "stock_moves"
            ? []
            : [],
    dbDelete: async (store, id) => {
      assert.equal(store, "shoe_sizes");
      deleted.push(id);
      sizes = sizes.filter((record) => record.id !== id);
    },
    dbPut: async (store, record) => {
      assert.equal(store, "items");
      Object.assign(item, record);
    },
    fbSyncItem: async (record) => synced.push({ ...record }),
  });

  const result = await context.deleteFootwearSize(item, 42);
  assert.deepEqual(deleted, [21]);
  assert.equal(result.deletedSize.size, 42);
  assert.equal(item.qty, 5);
  assert.equal(item.qtyCache, 5);
  assert.equal(synced.length, 1);
});

test("missing and legacy size records are normalized and synced", async () => {
  const records = [
    {
      id: 21,
      itemId: 99,
      itemCode: "sh-1",
      size: "42",
      codeSize: "old_42",
      qty: 4,
    },
  ];
  const written = [];
  const synced = [];
  const context = createContext({
    dbAll: async () => records.map((record) => ({ ...record })),
    dbPut: async (store, record) => {
      assert.equal(store, "shoe_sizes");
      written.push({ ...record });
      records[records.findIndex((entry) => entry.id === record.id)] = {
        ...record,
      };
    },
    dbAdd: async (store, record) => {
      assert.equal(store, "shoe_sizes");
      const id = 22;
      records.push({ ...record, id });
      return id;
    },
    fbSyncShoeSize: (record) => synced.push({ ...record }),
  });
  const item = {
    id: 8,
    code: "SH-1",
    isShoe: true,
    buyPrice: 5,
    sellPrice: 10,
  };

  const normalized = await context.ensureShoeSizeRecord(item, 42);
  assert.equal(normalized.itemId, 8);
  assert.equal(normalized.itemCode, "SH-1");
  assert.equal(normalized.size, 42);
  assert.equal(normalized.codeSize, "SH-1_42");
  assert.equal(normalized.qty, 4);
  assert.equal(written.length, 1);
  assert.equal(synced.length, 1);

  await context.ensureShoeSizeRecord(item, "42");
  assert.equal(written.length, 1);

  const created = await context.ensureShoeSizeRecord(item, 43);
  assert.equal(created.id, 22);
  assert.equal(created.qty, 0);
  assert.equal(created.buyPrice, 5);
  assert.equal(created.sellPrice, 10);
  assert.equal(synced.length, 2);
  assert.equal(await context.ensureShoeSizeRecord({ isShoe: false }, 44), null);
});

test("shoe size upsert increments existing stock or creates a new size", async () => {
  const records = [
    { id: 21, itemCode: "SH-1", size: 42, qty: 3, sellPrice: 15 },
  ];
  const synced = [];
  const context = createContext({
    dbAll: async () => records.map((record) => ({ ...record })),
    dbPut: async (_store, record) => {
      records[records.findIndex((entry) => entry.id === record.id)] = {
        ...record,
      };
    },
    dbAdd: async (_store, record) => {
      const id = 22;
      records.push({ ...record, id });
      return id;
    },
    fbSyncShoeSize: (record) => synced.push({ ...record }),
  });

  const updated = await context.upsertShoeSize(
    { itemCode: "sh-1", size: "42", qty: 2 },
    { addQty: true },
  );
  assert.equal(updated.id, 21);
  assert.equal(updated.qty, 5);
  assert.equal(updated.sellPrice, 15);

  const created = await context.upsertShoeSize({
    itemCode: "SH-1",
    size: 43,
    qty: 4,
  });
  assert.equal(created.id, 22);
  assert.equal(created.codeSize, "SH-1_43");
  assert.equal(created.qty, 4);
  assert.equal(synced.length, 2);
});

test("shoe size upsert only recovers a matching unique-key conflict", async () => {
  const legacy = {
    id: 19,
    itemCode: "legacy-code",
    size: "other",
    codeSize: "SH-1_42",
    qty: 1,
  };
  let saved;
  const context = createContext({
    dbAll: async () => [{ ...legacy }],
    dbAdd: async () => {
      const error = new Error("duplicate size");
      error.name = "ConstraintError";
      throw error;
    },
    dbPut: async (store, record) => {
      assert.equal(store, "shoe_sizes");
      saved = { ...record };
    },
  });

  const result = await context.upsertShoeSize({
    itemCode: "SH-1",
    size: 42,
    qty: 3,
  });
  assert.equal(result.id, legacy.id);
  assert.equal(result.codeSize, "SH-1_42");
  assert.equal(saved.id, legacy.id);
});

test("bulk footwear restock updates selected sizes, parent, finance, and ledger once", async () => {
  const item = { id: 8, code: "SH-1", name: "Shoes", isShoe: true, qty: 5 };
  const items = [item];
  const sizes = [
    { id: 21, itemId: 8, itemCode: "SH-1", size: 42, qty: 2, buyPrice: 10 },
    { id: 22, itemId: 8, itemCode: "SH-1", size: 43, qty: 3, buyPrice: 15 },
    { id: 23, itemId: 8, itemCode: "SH-1", size: 44, qty: 7, isRecord: true },
  ];
  const writes = [];
  const moves = [];
  const investments = [];
  const syncedItems = [];
  const syncedSizes = [];
  const context = createContext({
    dbAll: async (store) =>
      store === "shoe_sizes"
        ? sizes.map((record) => ({ ...record }))
        : items.map((record) => ({ ...record })),
    dbGet: async (store, id) => {
      const records = store === "items" ? items : sizes;
      const record = records.find((entry) => entry.id === id);
      return record ? { ...record } : undefined;
    },
    dbPut: async (store, record) => {
      writes.push({ store, id: record.id });
      const records = store === "items" ? items : sizes;
      const index = records.findIndex((entry) => entry.id === record.id);
      if (index >= 0) records[index] = { ...record };
      else records.push({ ...record });
    },
    appendStockMove: async (move) => {
      moves.push({ ...move });
      return { ...move };
    },
    recordStockInvestment: async (...args) => {
      investments.push(args);
    },
    fbSyncItem: async (record) => syncedItems.push({ ...record }),
    fbSyncShoeSize: async (record) => syncedSizes.push({ ...record }),
  });
  const selectedRecords = sizes.slice(0, 2).map((record) => ({ ...record }));

  const result = await context.persistFootwearBulkRestock(
    { ...item },
    selectedRecords,
    2,
    { refId: "bulk-operation-1", actor: "clerk" },
  );

  assert.deepEqual(
    sizes.slice(0, 2).map((record) => record.qty),
    [4, 5],
  );
  assert.equal(items[0].qty, 9);
  assert.deepEqual(
    moves.map(({ itemId, sizeId, delta, reason, refId, actor }) => ({
      itemId,
      sizeId,
      delta,
      reason,
      refId,
      actor,
    })),
    [
      {
        itemId: 8,
        sizeId: 21,
        delta: 2,
        reason: "receive",
        refId: "bulk-operation-1",
        actor: "clerk",
      },
      {
        itemId: 8,
        sizeId: 22,
        delta: 2,
        reason: "receive",
        refId: "bulk-operation-1",
        actor: "clerk",
      },
    ],
  );
  assert.equal(investments.length, 1);
  assert.equal(investments[0][1], 50);
  assert.equal(investments[0][2], 4);
  assert.equal(syncedItems.length, 1);
  assert.deepEqual(
    syncedSizes.map((record) => record.id),
    [21, 22],
  );
  assert.equal(result.changed.length, 2);
  assert.equal(
    writes.filter((write) => write.store === "items").length,
    1,
  );
});

test("single-size footwear restock uses atomic persistence and shared effects once", async () => {
  const item = { id: 8, code: "SH-1", name: "Shoes", qty: 6 };
  const size = { id: 21, itemId: 8, itemCode: "SH-1", size: 42, qty: 6 };
  let atomicMutation;
  const recomputed = [];
  const audited = [];
  const queued = [];
  const investments = [];
  const syncedItems = [];
  const syncedSizes = [];
  const context = createContext({
    persistShoeMutationAtomically: async (mutation) => {
      atomicMutation = mutation;
      return {
        id: "receive:operation-1:8:21",
        itemId: "8",
        sizeId: "21",
        delta: 2,
        reason: "receive",
        refId: "operation-1",
      };
    },
    recomputeDerivedQtyForItem: async (...args) => recomputed.push(args),
    recordStockAudit: async (...args) => audited.push(args),
    _queueSync: async (...args) => queued.push(args),
    recordStockInvestment: async (...args) => investments.push(args),
    fbSyncItem: async (record) => syncedItems.push({ ...record }),
    fbSyncShoeSize: async (record) => syncedSizes.push({ ...record }),
  });

  const result = await context.persistFootwearSingleSizeRestock({
    item,
    size,
    delta: 2,
    refId: "operation-1",
    actor: "clerk",
    investmentAmount: 30,
  });

  assert.equal(atomicMutation.item, item);
  assert.equal(atomicMutation.size, size);
  assert.equal(atomicMutation.delta, 2);
  assert.equal(atomicMutation.reason, "receive");
  assert.equal(atomicMutation.refId, "operation-1");
  assert.deepEqual(recomputed, [[8, 21]]);
  assert.equal(audited.length, 1);
  assert.equal(queued.length, 1);
  assert.equal(queued[0][0], "stock_moves");
  assert.equal(investments.length, 1);
  assert.equal(investments[0][1], 30);
  assert.equal(investments[0][2], 2);
  assert.equal(syncedItems.length, 1);
  assert.equal(syncedSizes.length, 1);
  assert.equal(result.move.refId, "operation-1");
});

test("single-size footwear restock propagates atomic write failures", async () => {
  const failure = new Error("Atomic footwear write failed");
  let queued = 0;
  const context = createContext({
    persistShoeMutationAtomically: async () => {
      throw failure;
    },
    _queueSync: async () => {
      queued += 1;
    },
  });

  await assert.rejects(
    context.persistFootwearSingleSizeRestock({
      item: { id: 8, code: "SH-1" },
      size: { id: 21, size: 42 },
      delta: 1,
      refId: "operation-2",
    }),
    (error) => error === failure,
  );
  assert.equal(queued, 0);
});

test("bulk footwear restock rejects Record Only sizes before writing", async () => {
  const writes = [];
  const context = createContext({
    dbPut: async (...args) => writes.push(args),
    appendStockMove: async () => {
      throw new Error("must not append a movement");
    },
  });

  await assert.rejects(
    context.persistFootwearBulkRestock(
      { id: 8, code: "SH-1", isShoe: true },
      [{ id: 23, size: 44, qty: 7, isRecord: true }],
      1,
      { refId: "bulk-operation-2" },
    ),
    /Record Only/,
  );
  assert.equal(writes.length, 0);
});

test("bulk footwear restock propagates local write failures", async () => {
  const failure = new Error("IndexedDB write failed");
  let movements = 0;
  let investments = 0;
  const context = createContext({
    dbPut: async () => {
      throw failure;
    },
    appendStockMove: async () => {
      movements += 1;
      return {};
    },
    recordStockInvestment: async () => {
      investments += 1;
    },
  });

  await assert.rejects(
    context.persistFootwearBulkRestock(
      { id: 8, code: "SH-1", isShoe: true },
      [{ id: 21, size: 42, qty: 2 }],
      1,
      { refId: "bulk-operation-3" },
    ),
    (error) => error === failure,
  );
  assert.equal(movements, 0);
  assert.equal(investments, 0);
});
