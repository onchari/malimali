const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const pluginRoot = path.join(root, "plugins", "duplicate-management");
const coreFiles = [
  "normalizer.js",
  "variants.js",
  "algorithms.js",
  "candidates.js",
  "scoring.js",
  "detector.js",
];

function createCore() {
  const context = vm.createContext({});
  context.self = context;
  for (const file of coreFiles)
    vm.runInContext(
      fs.readFileSync(path.join(pluginRoot, "core", file), "utf8"),
      context,
      { filename: file },
    );
  return context.DuplicateManagerCore;
}

function createManagerHost(initialStores) {
  const stores = Object.fromEntries(
    Object.entries(initialStores).map(([name, records]) => [
      name,
      records.map((record) => ({ ...record })),
    ]),
  );
  const queued = [];
  let nextId = 0;
  const host = {
    stores,
    queued,
    dbAll: async (store) => (stores[store] || []).map((record) => ({ ...record })),
    dbGet: async (store, id) => {
      const record = (stores[store] || []).find((entry) => entry.id === id);
      return record ? { ...record } : undefined;
    },
    dbPut: async (store, record) => {
      const records = (stores[store] ||= []);
      const index = records.findIndex((entry) => entry.id === record.id);
      if (index >= 0) records[index] = { ...record };
      else records.push({ ...record });
      return record.id;
    },
    dbDelete: async (store, id) => {
      stores[store] = (stores[store] || []).filter((entry) => entry.id !== id);
    },
    hasStore: (store) => Object.prototype.hasOwnProperty.call(stores, store),
    withSyncLock: async (operation) => operation(),
    withSyncWritesSuppressed: async (operation) => operation(),
    queueSyncUnlocked: async (store, record, operation) => {
      queued.push({ store, record: { ...record }, operation });
    },
    can: () => true,
    getSettings: async () => ({}),
    readUnresolvedReferences: async () => [],
    isSyncBusy: async () => false,
    createId: () => `op-${++nextId}`,
    currentUser: () => "reviewer",
    deviceId: () => "device-1",
    ensureItemFbId: async (item) => item.fbId || `item-${item.id}`,
    readableStockQty: async (item) => Number(item.qty || 0),
    createMergeStockMove: ({ itemId, sizeId = null, delta, refId, actor }) => ({
      id: `move-${refId}-${sizeId || "item"}`,
      itemId: String(itemId),
      sizeId: sizeId == null ? null : String(sizeId),
      delta,
      reason: "merge",
      refId,
      actor,
      fbId: `move-${refId}`,
    }),
    createStockMoveRecord: ({
      itemId,
      sizeId = null,
      delta,
      reason,
      refId,
      actor,
    }) => ({
      id: `move-${reason}-${refId}-${sizeId || "item"}`,
      itemId: String(itemId),
      sizeId: sizeId == null ? null : String(sizeId),
      delta,
      reason,
      refId,
      actor,
      fbId: `move-${reason}-${refId}-${sizeId || "item"}`,
    }),
    claimResolution: async (groupKey, resolution) => ({ groupKey, ...resolution }),
    refreshStatus: async () => {},
    scheduleSync: () => {},
    requestBackgroundSync: async () => {},
  };
  return host;
}

async function createManager(host) {
  const context = vm.createContext({
    console,
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  });
  context.self = context;
  context.window = context;
  for (const file of coreFiles)
    vm.runInContext(
      fs.readFileSync(path.join(pluginRoot, "core", file), "utf8"),
      context,
      { filename: file },
    );
  vm.runInContext(
    fs.readFileSync(path.join(pluginRoot, "index.js"), "utf8"),
    context,
    { filename: "index.js" },
  );
  await context.DuplicateManager.init(host);
  return context.DuplicateManager;
}

test("duplicate normalizers unify product codes, measures, phone numbers, and email", () => {
  const core = createCore();
  assert.equal(core.normalizer.normalizeCode("KY-7071"), "KY7071");
  assert.equal(core.normalizer.normalizeCode("Ky 7071"), "KY7071");
  assert.equal(core.normalizer.normalizeUnits("1 Litre"), "1000ml");
  assert.equal(core.normalizer.normalizeUnits("1000 ml"), "1000ml");
  assert.equal(core.normalizer.normalizePhone("+254 712 345 678"), "254712345678");
  assert.equal(core.normalizer.normalizePhone("0712345678"), "254712345678");
  assert.equal(core.normalizer.normalizeEmail(" Shop@Example.COM "), "shop@example.com");
});

test("pending inventory journals are visible and retryable without replaying recovery-required work", async () => {
  const host = createManagerHost({ dup_journal: [] });
  let scheduled = 0;
  host.scheduleSync = () => {
    scheduled += 1;
  };
  const manager = await createManager(host);
  await host.dbPut("dup_journal", {
    id: "pending-sync",
    action: "delete",
    status: "sync_pending",
    syncWrites: [{ store: "items", record: { id: 8, status: "deleted" } }],
  });
  await host.dbPut("dup_journal", {
    id: "needs-manual-recovery",
    action: "stock",
    status: "recovery_required",
  });

  assert.deepEqual(
    (await manager.getPendingJournals())
      .map((journal) => journal.id)
      .sort(),
    ["needs-manual-recovery", "pending-sync"],
  );
  const remaining = await manager.retryPendingJournals();

  assert.deepEqual(
    remaining.map((journal) => journal.id),
    ["needs-manual-recovery"],
  );
  assert.equal(host.queued.length, 1);
  assert.equal(scheduled, 1);
});

test("delete journaling retains sync writes and retries are not replayed by manual recovery", async () => {
  const host = createManagerHost({
    items: [{ id: 2, fbId: "item-2", code: "SKU-2", name: "Jug", type: "Household", qty: 0 }],
    sales: [],
    stock_moves: [],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [],
    finances: [],
    business_days: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);
  const result = await manager.deleteItems({
    itemIds: [2],
  });
  const journal = host.stores.dup_journal.find(
    (entry) => entry.id === result.operationId,
  );
  assert.equal(journal.action, "delete");
  assert.equal(journal.status, "complete");
  assert.ok(journal.syncWrites.length >= 2);
  assert.ok(
    journal.syncWrites.some(
      (write) => write.store === "items" && write.record.status === "deleted",
    ),
  );

  await host.dbPut("dup_journal", {
    id: "delete-pending",
    action: "delete",
    status: "sync_pending",
    syncWrites: [
      { store: "items", record: { id: 2, status: "deleted" }, operation: "upsert" },
    ],
  });
  await host.dbPut("dup_journal", {
    id: "delete-recovery",
    action: "delete",
    status: "recovery_required",
  });
  const remaining = await manager.retryPendingJournals();
  assert.deepEqual(
    remaining.map((entry) => entry.id),
    ["delete-recovery"],
  );
  assert.ok(host.queued.some((write) => write.store === "items"));
});

test("variant comparison distinguishes measures, counts, model numbers, colours, and shoe ranges", () => {
  const core = createCore();
  const variants = core.variants;
  assert.equal(
    variants.compareVariantAttributes(
      variants.extractVariantAttributes({ name: "Jug 750ml" }),
      variants.extractVariantAttributes({ name: "Jug 0.75 l" }),
    ).different,
    false,
  );
  assert.equal(
    variants.compareVariantAttributes(
      variants.extractVariantAttributes({ name: "Kenpoly 3 tier" }),
      variants.extractVariantAttributes({ name: "Kenpoly 4 tier" }),
    ).different,
    true,
  );
  assert.equal(
    variants.compareVariantAttributes(
      variants.extractVariantAttributes({ name: "At 637 Adults 37-42" }),
      variants.extractVariantAttributes({ name: "At 637 Kids 28-34" }),
    ).different,
    true,
  );
  assert.equal(
    variants.compareVariantAttributes(
      variants.extractVariantAttributes({ name: "T-shirt black" }),
      variants.extractVariantAttributes({ name: "T-shirt brown" }),
    ).different,
    true,
  );
});

test("product candidate blocking finds code formats and typos but excludes generic shoes", () => {
  const core = createCore();
  const results = core.detector.detectProducts([
    { id: 1, code: "KY-7071", name: "Shoes", type: "Footwear", sellPrice: 290 },
    { id: 2, code: "KY7071", name: "Ky7071 crocks", type: "Footwear", sellPrice: 290 },
    { id: 3, code: "PRT-A", name: "Polo shirt red", type: "Clothes", sellPrice: 200 },
    { id: 4, code: "PRT-B", name: "Polo shirt red", type: "Clothes", sellPrice: 200 },
    { id: 5, code: "AB-1000", name: "Shoes", type: "Footwear", sellPrice: 290 },
  ]);
  assert.ok(results.some((group) => group.exact && group.items.length === 2));
  assert.ok(results.some((group) => !group.exact && group.score >= 50));
  assert.equal(
    results.some((group) => group.items.some((item) => item.id === 5)),
    false,
  );
});

test("duplicate groups enforce buy-price and numeric-name rules and support synonyms", () => {
  const core = createCore();
  const formattedCodeGroup = core.detector.detectProducts([
    { id: 20, code: "KY-7154", name: "Product 7154", buyPrice: 100 },
    { id: 21, code: "7154", name: "Product 7154", buyPrice: 100 },
  ]);
  assert.equal(formattedCodeGroup.length, 1);
  assert.equal(formattedCodeGroup[0].exact, true);
  assert.equal(formattedCodeGroup[0].items.length, 2);

  const groups = core.detector.detectProducts(
    [
      { id: 1, code: "KY-7154", name: "Kitchen Knife 3 litre", buyPrice: 100 },
      { id: 2, code: "ky 7154", name: "Kitchen Knife 3L", buyPrice: 100 },
      { id: 3, name: "Kitchen knives", buyPrice: 50, createdAt: "2020-01-01" },
      { id: 4, name: "Kitchen knife", buyPrice: 50, createdAt: "2021-01-01" },
      { id: 5, name: "Kitchen Kisu", buyPrice: 50 },
      { id: 6, name: "Kitchen Kisu 5 litre", buyPrice: 100 },
    ],
    { synonyms: [["kisu", "knife"]] },
  );
  const codeGroup = groups.find((group) =>
    group.items.some((item) => item.id === 1),
  );
  assert.ok(codeGroup);
  assert.equal(codeGroup.items.length, 2);
  assert.equal(codeGroup.exact, true);

  const nameGroup = groups.find((group) =>
    group.items.some((item) => item.id === 3),
  );
  assert.ok(nameGroup);
  assert.deepEqual(
    Array.from(nameGroup.items, (item) => item.id),
    [3, 4, 5],
  );
  assert.equal(nameGroup.motherId, "3");
  assert.equal(nameGroup.motherSelectionStatus, "check_mother");
  assert.equal(
    groups.some((group) =>
      group.items.some((item) => item.id === 1) &&
      group.items.some((item) => item.id === 6),
    ),
    false,
  );
  assert.equal(
    core.normalizer.normalizeName("Kisu", null, [["kisu", "knife"]]),
    core.normalizer.normalizeName("Knife", null, [["kisu", "knife"]]),
  );
});

test("mother selection scores sales and uses stable tie breakers", () => {
  const core = createCore();
  const group = core.detector.detectProducts(
    [
      { id: 9, code: "A-10", name: "Red Mug", buyPrice: 20 },
      { id: 3, code: "A10", name: "Red Mug", buyPrice: 20 },
    ],
    {
      sales: [
        { itemId: 9, qty: 1 },
        { itemId: 3, qty: 4 },
      ],
    },
  )[0];
  assert.ok(group);
  assert.equal(group.motherId, "3");
  assert.equal(group.motherSelectionStatus, "check_mother");
  assert.ok(group.items.find((item) => String(item.id) === "3").motherScore > 0);
});

test("different variant attributes are never suggested even when code matches", () => {
  const core = createCore();
  const results = core.detector.detectProducts([
    { id: 1, code: "SKU-1", name: "Jug 750ml", variant: "750ml" },
    { id: 2, code: "SKU-1", name: "Jug 1.5l", variant: "1.5l" },
  ]);
  assert.equal(results.length, 0);
});

test("footwear candidates with different available sizes remain size-wise mergeable", () => {
  const core = createCore();
  const groups = core.detector.detectProducts([
    {
      id: 1,
      code: "RUN-1",
      name: "Runner Adults 37-42",
      type: "Footwear",
      isShoe: true,
      sizeSet: "37,38,39",
    },
    {
      id: 2,
      code: "RUN1",
      name: "Runner Adults 37-42",
      type: "Footwear",
      isShoe: true,
      sizeSet: "40,41,42",
    },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 2);
});

test("generic-name settings affect blocking and low-confidence visibility", () => {
  const core = createCore();
  const genericNameItems = [
    { id: 1, code: "X-100", name: "Gloves", type: "Generic" },
    { id: 2, code: "Y-900", name: "Gloves", type: "Generic" },
  ];
  assert.equal(
    core.detector.detectProducts(genericNameItems, { genericNames: ["gloves"] }).length,
    0,
  );

  const lowConfidenceItems = [
    { id: 3, code: "ABC-1", name: "Red storage bucket", type: "Household", sellPrice: 200 },
    { id: 4, code: "ABC-2", name: "Red storage baskets", type: "Household", sellPrice: 10 },
  ];
  assert.equal(core.detector.detectProducts(lowConfidenceItems).length, 0);
  const visible = core.detector.detectProducts(lowConfidenceItems, {
    showLowConfidence: true,
  });
  assert.equal(visible.length, 1);
  assert.equal(visible[0].confidence, "low");
});

test("customer candidate blocking ignores empty contact fields", () => {
  const core = createCore();
  const groups = core.detector.detectCustomers([
    { id: 1, name: "Ada Kamau" },
    { id: 2, name: "Ben Otieno" },
    { id: 3, name: "Grace Njeri", phone: "0712345678" },
    { id: 4, name: "John Otieno", phone: "+254712345678" },
  ]);
  assert.equal(groups.some((group) => group.items.some((item) => item.id === 1)), false);
  assert.ok(groups.some((group) => group.items.some((item) => item.id === 3)));
});

test("unlinked records return ranked candidate items with evidence", () => {
  const core = createCore();
  const suggestions = core.detector.detectUnlinkedReferences(
    [{
      store: "sales",
      id: 1,
      refs: [{ field: "itemId", value: 123, kind: "item" }],
      itemCode: "KY-7071",
      itemName: "Shoes KY7071",
      priceUsed: 290,
      date: "2026-12-17T10:00:00.000Z",
    }],
    [{
      id: 2,
      code: "KY7071",
      name: "Shoes KY-7071",
      sellPrice: 290,
      createdAt: "2026-01-01T00:00:00.000Z",
    }],
  );
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].highConfidence[0].item.id, 2);
  assert.equal(suggestions[0].highConfidence[0].score, 100);
});

test("reviewed merge preserves sales and stores merged child and stock history", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, fbId: "item-1", code: "SKU-1", name: "Jug Blue", variant: "Blue", type: "Household", qty: 2 },
      { id: 2, fbId: "item-2", code: "SKU1", name: "Jug Blue", variant: "Blue", type: "Household", qty: 5 },
    ],
    sales: [
      { id: 3, fbId: "sale-3", itemId: 2, itemFbId: "item-2", itemCode: "SKU1", revenue: 25, date: "2026-12-17" },
    ],
    stock_moves: [
      { id: "move-1", itemId: "1", sizeId: null, delta: 2, fbId: "move-1" },
      { id: "move-2", itemId: "2", sizeId: null, delta: 5, fbId: "move-2" },
    ],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);

  const result = await manager.mergeItems({
    groupKey: "SKU-1|std:blue",
    preferredItemId: 1,
    itemIds: [1, 2],
    stockChoice: "add_both",
  });

  assert.deepEqual(result.mergedIds, [2]);
  assert.deepEqual(host.stores.items.map((item) => item.id), [1, 2]);
  assert.equal(host.stores.items[0].qty, 7);
  assert.equal(host.stores.items[0].isMother, true);
  assert.equal(host.stores.items[0].aliases[0].code, "SKU1");
  assert.equal(host.stores.items[1].status, "merged");
  assert.equal(host.stores.items[1].mergedIntoId, 1);
  assert.equal(host.stores.items[1].qty, 0);
  assert.equal(host.stores.sales[0].itemId, 2);
  assert.equal(host.stores.sales[0].itemFbId, "item-2");
  assert.equal(host.stores.sales[0].revenue, 25);
  assert.equal(host.stores.sales[0].date, "2026-12-17");
  assert.equal(host.stores.stock_moves[1].itemId, "1");
  assert.ok(host.stores.stock_moves.some(
    (move) => move.reason === "merge" && move.quantityTransferred === 5,
  ));
  assert.ok(host.queued.some(
    (entry) => entry.store === "items" && entry.operation === "upsert" &&
      entry.record.status === "merged",
  ));
  assert.equal(host.queued.some((entry) => entry.store === "items" && entry.operation === "delete"), false);
  assert.equal(host.stores.dup_journal[0].status, "complete");
});

test("reviewed merge accepts explicitly approved different codes and retains the old code as an alias", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, fbId: "item-1", code: "SKU-1", name: "Jug Blue", variant: "Blue", type: "Household", qty: 2 },
      { id: 2, fbId: "item-2", code: "SKU-2", name: "Jug Blue", variant: "Blue", type: "Household", qty: 5 },
    ],
    sales: [],
    stock_moves: [],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);

  await manager.mergeItems({
    groupKey: "candidate",
    preferredItemId: 1,
    itemIds: [1, 2],
  });
  assert.equal(host.stores.items.length, 2);
  assert.equal(host.stores.items[1].status, "merged");
  assert.equal(host.stores.items[0].qty, 7);
  assert.equal(host.stores.items[0].aliases[0].code, "SKU-2");
});

test("footwear merge combines matching sizes and adopts sizes found only on children", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, fbId: "shoe-1", code: "SHOE-1", name: "Runner Adults 37-42", type: "Footwear", isShoe: true, qty: 2 },
      { id: 2, fbId: "shoe-2", code: "SHOE1", name: "Runner Adults 37-42", type: "Footwear", isShoe: true, qty: 7 },
    ],
    shoe_sizes: [
      { id: 11, itemId: 1, itemCode: "SHOE-1", codeSize: "SHOE-1_39", size: 39, qty: 2 },
      { id: 21, itemId: 2, itemCode: "SHOE1", codeSize: "SHOE1_39", size: 39, qty: 3 },
      { id: 22, itemId: 2, itemCode: "SHOE1", codeSize: "SHOE1_40", size: 40, qty: 4 },
    ],
    stock_moves: [
      { id: "shoe-move-1", itemId: "1", sizeId: "11", delta: 2 },
      { id: "shoe-move-2", itemId: "2", sizeId: "21", delta: 3 },
      { id: "shoe-move-3", itemId: "2", sizeId: "22", delta: 4 },
    ],
    sales: [
      { id: 31, itemId: 2, itemCode: "SHOE1", itemSize: "39", qty: 1, revenue: 20 },
    ],
    wishlist: [],
    purchase_budgets: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);
  const salesBefore = JSON.stringify(host.stores.sales);

  await manager.mergeItems({
    groupKey: "shoe-size-merge",
    preferredItemId: 1,
    itemIds: [1, 2],
  });

  assert.equal(host.stores.items[0].qty, 9);
  assert.equal(host.stores.items[1].status, "merged");
  assert.deepEqual(
    host.stores.shoe_sizes
      .filter((size) => String(size.itemId) === "1")
      .map((size) => [size.size, size.qtyCache ?? size.qty])
      .sort((left, right) => left[0] - right[0]),
    [[39, 5], [40, 4]],
  );
  assert.equal(
    host.stores.shoe_sizes.find((size) => size.id === 21).status,
    "merged",
  );
  assert.equal(host.stores.stock_moves.find((move) => move.id === "shoe-move-2").sizeId, "11");
  assert.equal(host.stores.stock_moves.find((move) => move.id === "shoe-move-2").itemId, "1");
  assert.equal(JSON.stringify(host.stores.sales), salesBefore);
});

test("duplicate stock actions move, write off, and correct stock with ledger entries", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, code: "SKU-1", name: "Primary", qty: 2 },
      { id: 2, code: "SKU-2", name: "Child", qty: 5 },
    ],
    stock_moves: [],
    sales: [{ id: 9, qty: 1, revenue: 20 }],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);

  await manager.stockAction({
    action: "move_stock",
    sourceItemId: 2,
    targetItemId: 1,
    qty: 3,
    reason: "Consolidating duplicate stock",
  });
  assert.equal(host.stores.items.find((item) => item.id === 1).qty, 5);
  assert.equal(host.stores.items.find((item) => item.id === 2).qty, 2);
  assert.deepEqual(
    host.stores.stock_moves.map((move) => move.delta).sort((a, b) => a - b),
    [-3, 3],
  );

  await manager.stockAction({
    action: "write_off",
    sourceItemId: 2,
    qty: 1,
    reason: "Damaged in storage",
  });
  await manager.stockAction({
    action: "fix_stock",
    sourceItemId: 1,
    quantity: 6,
    reason: "Physical count",
  });
  assert.equal(host.stores.items.find((item) => item.id === 2).qty, 1);
  assert.equal(host.stores.items.find((item) => item.id === 1).qty, 6);
  assert.deepEqual(
    host.stores.stock_moves.map((move) => move.reason).sort(),
    ["fix_stock", "move_stock", "move_stock", "write_off"],
  );
  assert.equal(host.stores.sales[0].revenue, 20);
  assert.equal(
    host.stores.dup_journal.filter(
      (entry) =>
        ["move_stock", "write_off", "fix_stock"].includes(entry.action) &&
        entry.status === "complete",
    ).length,
    3,
  );
});

test("duplicate deletion is soft, journaled, and preserves sales", async () => {
  const sale = { id: 21, itemId: 2, qty: 1, priceUsed: 12, date: "2025-01-01" };
  const host = createManagerHost({
    items: [
      { id: 1, code: "SKU-1", name: "Primary", qty: 0 },
      { id: 2, code: "SKU-2", name: "Child", qty: 0 },
    ],
    sales: [sale],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);

  const result = await manager.deleteItems({
    itemIds: [2],
    confirmRecentSales: true,
  });

  assert.equal(result.deletedIds[0], "2");
  assert.equal(host.stores.items.find((item) => item.id === 2).status, "deleted");
  assert.equal(host.stores.items.find((item) => item.id === 2).deleted, true);
  assert.deepEqual(host.stores.sales, [sale]);
  assert.equal(host.stores.dup_audit[0].action, "delete");
  assert.equal(host.stores.dup_journal.find((entry) => entry.action === "delete").status, "complete");
});

test("duplicate deletion rejects stock added after preflight", async () => {
  const host = createManagerHost({
    items: [{ id: 2, code: "SKU-2", name: "Child", qty: 0 }],
    sales: [],
    stock_moves: [],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [],
    finances: [],
    business_days: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);
  let itemReads = 0;
  host.dbAll = async (store) => {
    if (store === "items") {
      itemReads += 1;
      const records = (host.stores.items || []).map((record) => ({ ...record }));
      const item = records.find((entry) => entry.id === 2);
      if (
        item &&
        item.status !== "deleted" &&
        item.qty === 0 &&
        itemReads > 1
      )
        item.qty = 2;
      return records;
    }
    return (host.stores[store] || []).map((record) => ({ ...record }));
  };

  await assert.rejects(
    manager.deleteItems({ itemIds: [2] }),
    /Stock changed before deletion/,
  );
  assert.notEqual(host.stores.items.find((item) => item.id === 2).status, "deleted");
});

test("merge rejects negative stock before modifying any record", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, fbId: "item-1", code: "SKU-1", name: "Jug Blue", type: "Household", qty: 3 },
      { id: 2, fbId: "item-2", code: "SKU-1", name: "Jug Blue", type: "Household", qty: -1 },
    ],
    sales: [],
    stock_moves: [],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);
  await assert.rejects(
    manager.mergeItems({
      groupKey: "negative-stock",
      preferredItemId: 1,
      itemIds: [1, 2],
    }),
    /negative or invalid stock/,
  );
  assert.equal(host.stores.items[1].status, undefined);
  assert.equal(host.queued.length, 0);
});

test("linking an unlinked reference preserves the transaction and removes unresolved metadata", async () => {
  const host = createManagerHost({
    items: [
      { id: 8, fbId: "item-8", code: "SKU-8", name: "Jug Blue", qty: 3 },
    ],
    sales: [
      {
        id: 12,
        fbId: "sale-12",
        itemId: null,
        itemFbId: null,
        itemCode: "SKU-8",
        revenue: 30,
        date: "2026-12-17T10:00:00Z",
        _unresolvedRefs: [
          { field: "itemId", fbField: "itemFbId", value: 800, fbValue: "gone", label: "item" },
        ],
      },
    ],
    dup_groups: [
      {
        id: "unlinked:sales:sale-12",
        key: "unlinked:sales:sale-12",
        source: "unlinked",
        status: "pending",
        store: "sales",
        referenceId: 12,
        fbId: "sale-12",
      },
    ],
    dup_journal: [],
    dup_audit: [],
  });
  const manager = await createManager(host);

  await manager.linkReferences({
    groupKey: "unlinked:sales:sale-12",
    itemId: 8,
  });

  assert.equal(host.stores.sales[0].itemId, 8);
  assert.equal(host.stores.sales[0].itemFbId, "item-8");
  assert.equal(host.stores.sales[0].revenue, 30);
  assert.equal(host.stores.sales[0].date, "2026-12-17T10:00:00Z");
  assert.equal("_unresolvedRefs" in host.stores.sales[0], false);
  assert.equal(host.stores.dup_groups[0].status, "linked");
  assert.equal(host.stores.dup_journal[0].status, "complete");
});

test("pre-save checks return exact duplicate candidates without mutating inventory", async () => {
  const host = createManagerHost({
    items: [
      { id: 1, fbId: "item-1", code: "SKU-1", name: "Jug Blue", variant: "Blue", type: "Household", sellPrice: 20 },
    ],
    dup_journal: [],
  });
  const manager = await createManager(host);
  manager.activate();

  try {
    const matches = await manager.checkItem({
      code: "sku 1",
      name: "Jug Blue",
      variant: "Blue",
      type: "Household",
      sellPrice: 20,
    });

    assert.equal(matches.length, 1);
    assert.deepEqual(
      Array.from(matches[0].items, (item) => item.name).sort(),
      ["Jug Blue", "Jug Blue"],
    );
    assert.equal(host.stores.items.length, 1);
    assert.equal(host.queued.length, 0);
  } finally {
    manager.deactivate();
  }
});

test("duplicate settings validate thresholds and persist allowed changes", async () => {
  const host = createManagerHost({ dup_settings: [] });
  const manager = await createManager(host);

  const saved = await manager.saveSettings("products", {
    batchSize: 1000,
    incrementalMinutes: 45,
    synonyms: [["kisu", "knife"]],
  });
  assert.equal(saved.batchSize, 1000);
  assert.equal(saved.incrementalMinutes, 45);
  assert.deepEqual(Array.from(saved.synonyms[0]), ["kisu", "knife"]);
  await assert.rejects(
    manager.saveSettings("products", {
      thresholds: { low: 90, medium: 80, high: 85, veryHigh: 95 },
    }),
    /thresholds must increase/,
  );
  assert.equal(host.stores.dup_settings[0].batchSize, 1000);
});
