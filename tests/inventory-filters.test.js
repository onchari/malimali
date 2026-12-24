const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const stockLedgerSource = fs.readFileSync(
  path.join(root, "Inventory", "stock-ledger.js"),
  "utf8",
);
const footwearSource = fs.readFileSync(
  path.join(root, "Inventory", "footwear.js"),
  "utf8",
);

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `Expected function ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", start));
  assert.notEqual(openingBrace, -1);
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = openingBrace; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = "";
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}" && --depth === 0) {
      return source.slice(start, index + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

for (const appPath of [
  path.join(root, "app.js"),
]) {
  test(`tracking filter classifies inventory items in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = vm.createContext({});
    vm.runInContext(
      [
        extractFunction(stockLedgerSource, "isStockRecordOnly"),
        extractFunction(source, "itemMatchesTrackingFilter"),
      ].join("\n"),
      context,
    );

    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: true }, "record"),
      true,
    );
    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: undefined }, "record"),
      false,
    );
    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: false }, "track"),
      true,
    );
    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: true }, "track"),
      false,
    );
    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: false }, "all"),
      true,
    );
    const shoe = { id: 8, code: "SH-1", isShoe: true, isRecord: true };
    const shoeSizes = [
      { itemId: 8, itemCode: "SH-1", isRecord: false },
      { itemId: 8, itemCode: "SH-1", isRecord: true },
    ];
    assert.equal(
      context.itemMatchesTrackingFilter(shoe, "track", shoeSizes),
      true,
    );
    assert.equal(
      context.itemMatchesTrackingFilter(shoe, "record", shoeSizes),
      false,
    );
    assert.equal(
      context.itemMatchesTrackingFilter(
        shoe,
        "record",
        shoeSizes.map((size) => ({ ...size, isRecord: true })),
      ),
      true,
    );
  });

  test("inventory sorting prioritizes tracked items and marks untracked items", () => {
    const source = fs.readFileSync(appPath, "utf8");
    assert.match(
      source,
      /const trackingDifference\s*=[\s\S]*Number\(isTracked\(b\)\)[\s\S]*Number\(isTracked\(a\)\)/,
    );
    assert.match(source, /ic-badge-rec[^]*UNTRACKED/);
    assert.match(source, /stockLabel\s*=[\s\S]*\? "Untracked"/);
  });

  test("selecting footwear keeps Record Only as the default and saves the shoe workflow", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const sharedQtyField = { style: {} };
    const controls = {
      "f-type": { value: "Footwear" },
      "shoe-size-panel": { style: {} },
      "std-pricing-section": { style: {} },
      "f-size-field": { style: {} },
      "item-mode-toggle": { style: { removeProperty() {} } },
      "shoe-shared-qty": { closest: () => sharedQtyField },
      "page-add": {
        classList: {
          toggle() {},
          contains: () => false,
        },
      },
    };
    const context = vm.createContext({
      _addFormIsRecord: true,
      _addFormWasFootwear: false,
      _shoeState: { perSizeMode: false, reset() {} },
      UI: { el: (id) => controls[id] || null },
      document: {
        getElementById: (id) => controls[id] || null,
        querySelectorAll: () => [],
      },
      isAddFormFootwearContext: () => true,
      prepareShoeSizePickerUI() {},
      resetShoeUiPanels() {},
      setItemMode() {
        throw new Error("Selecting footwear must not change tracking mode");
      },
    });
    vm.runInContext(
      [
        extractFunction(source, "applyAddFormFootwearUI"),
        extractFunction(source, "onTypeChange"),
      ].join("\n"),
      context,
    );

    context.onTypeChange();

    assert.equal(context._addFormIsRecord, true);
    assert.equal(controls["shoe-size-panel"].style.display, "block");
    assert.equal(controls["std-pricing-section"].style.display, "none");
    assert.equal(sharedQtyField.style.display, "none");
    assert.match(source, /if \(isFootwearType\(type\) && !editIdRaw\)/);
    assert.match(
      extractFunction(source, "saveShoeItems"),
      /isRecord:\s*recordOnly/,
    );
  });

  test("footwear parent tracking switches every size together", async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const items = new Map([
      [8, { id: 8, code: "SH-1", isShoe: true, isRecord: false, qty: 5 }],
    ]);
    const sizes = new Map([
      [21, { id: 21, itemId: 8, itemCode: "SH-1", size: 40, qty: 3 }],
      [22, { id: 22, itemId: 8, itemCode: "SH-1", size: 41, qty: 2 }],
    ]);
    const context = vm.createContext({
      dbGet: async (store, id) =>
        store === "items" ? { ...items.get(Number(id)) } : null,
      dbPut: async (store, record) => {
        if (store === "items") items.set(Number(record.id), { ...record });
        else sizes.set(Number(record.id), { ...record });
      },
      getShoeSizes: async () => [...sizes.values()].map((size) => ({ ...size })),
      scheduleSync() {},
      renderList: async () => {},
      renderDashboard: async () => {},
      renderSummary: async () => {},
      updateHeader() {},
      toast() {},
      currentUser: null,
    });
    vm.runInContext(
      [
        extractFunction(stockLedgerSource, "isStockRecordOnly"),
        "async " + extractFunction(footwearSource, "setFootwearTracking"),
        "async " + extractFunction(source, "setInventoryItemTracking"),
      ].join("\n"),
      context,
    );

    await context.setInventoryItemTracking(8, false, 21);
    assert.equal(items.get(8).isRecord, false);
    assert.equal(items.get(8).qty, 2);
    assert.deepEqual(
      [...sizes.values()].map((size) => size.isRecord),
      [true, undefined],
    );

    await context.setInventoryItemTracking(8, false);
    assert.equal(items.get(8).isRecord, true);
    assert.equal(items.get(8).qty, 0);
    assert.deepEqual(
      [...sizes.values()].map((size) => size.isRecord),
      [true, true],
    );

    await context.setInventoryItemTracking(8, true);
    assert.equal(items.get(8).isRecord, false);
    assert.equal(items.get(8).qty, 5);
    assert.deepEqual(
      [...sizes.values()].map((size) => size.isRecord),
      [false, false],
    );
  });

  test("restock steppers preview the remaining quantity accurately", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const elements = {
      "f-qty": { value: "4" },
      "restock-view": { dataset: { stock: "7", stockUnit: " pcs" } },
      "rs-after-stock": { textContent: "" },
      "restock-qty": { value: "2" },
      "restock-panel": { dataset: { stock: "3", stockUnit: " pcs" } },
      "restock-after-stock": { textContent: "" },
    };
    let profitPreviewUpdates = 0;
    const context = vm.createContext({
      document: { getElementById: (id) => elements[id] || null },
      fmtN: (value) => String(value),
      updateProfitPreview: () => { profitPreviewUpdates += 1; },
    });
    vm.runInContext(
      [
        extractFunction(source, "updateRestockPreview"),
        extractFunction(source, "adjustRestockQty"),
      ].join("\n"),
      context,
    );

    context.updateRestockPreview();
    assert.equal(elements["rs-after-stock"].textContent, "11 pcs");
    assert.equal(elements["restock-after-stock"].textContent, "5 pcs");
    context.adjustRestockQty("f-qty", 1);
    assert.equal(elements["f-qty"].value, "5");
    assert.equal(elements["rs-after-stock"].textContent, "12 pcs");
    context.adjustRestockQty("restock-qty", -1);
    assert.equal(elements["restock-qty"].value, "1");
    assert.equal(elements["restock-after-stock"].textContent, "4 pcs");
    assert.equal(profitPreviewUpdates, 1);
  });

  test("negative ledger balances display as zero stock", async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = vm.createContext({
      _stockMovesForItem: async () => [
        { sizeId: null },
        { sizeId: "21" },
      ],
      deriveQty: async () => -6,
      dbGet: async () => null,
    });
    vm.runInContext(
      "async " + extractFunction(stockLedgerSource, "readableStockQty"),
      context,
    );

    assert.equal(
      await context.readableStockQty(
        { id: 21, itemId: 8, qty: 0, qtyCache: 0 },
        21,
      ),
      0,
    );
    assert.equal(
      await context.readableStockQty({ id: 8, qty: 0, qtyCache: 0 }),
      0,
    );
  });

  test("stock quantity snapshots prefer ledger balances and sum tracked footwear sizes", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = vm.createContext({});
    vm.runInContext(
      [
        extractFunction(stockLedgerSource, "isStockRecordOnly"),
        extractFunction(stockLedgerSource, "stockQtyKey"),
        extractFunction(stockLedgerSource, "stockSizeQtyKey"),
        extractFunction(stockLedgerSource, "buildStockQuantitySnapshot"),
      ].join("\n"),
      context,
    );
    const items = [
      { id: 1, qty: 8, qtyCache: 8, isRecord: false },
      { id: 2, code: "SH-2", isShoe: true, isRecord: true },
    ];
    const sizes = [
      { id: 21, itemId: 2, itemCode: "SH-2", qty: 5, isRecord: false },
      { id: 22, itemId: 2, itemCode: "SH-2", qty: 7, isRecord: true },
    ];
    const quantities = context.buildStockQuantitySnapshot(items, sizes, [
      { itemId: "1", sizeId: null, delta: 4 },
      { itemId: "2", sizeId: "21", delta: 3 },
    ]);

    assert.equal(quantities.get(context.stockQtyKey(1)), 4);
    assert.equal(quantities.get(context.stockSizeQtyKey(21)), 3);
    assert.equal(quantities.get(context.stockSizeQtyKey(22)), 0);
    assert.equal(quantities.get(context.stockQtyKey(2)), 3);
  });

  test("editing a footwear parent selects a size and restores its saved prices", async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const fields = Object.fromEntries(
      ["edit-id", "f-code", "f-name", "f-notes", "f-size", "f-qty", "f-buy", "f-sell"]
        .map((id) => [id, { value: "" }]),
    );
    const elements = {
      "shoe-size-panel": { style: {} },
      "std-pricing-section": { style: {} },
      "f-size-field": { style: {} },
    };
    const item = { id: 8, code: "SH-1", type: "Footwear", isShoe: true };
    const sizes = [
      {
        id: 21,
        itemId: 8,
        size: 40,
        qty: 0,
        isRecord: true,
        buyPrice: 0,
        sellPrice: 1200,
      },
    ];
    const context = vm.createContext({
      currentDetailId: 8,
      _selectedShoeSize: null,
      dbGet: async () => item,
      getShoeSizes: async () => sizes,
      isStockRecordOnly: (_item, size) => Boolean(size.isRecord),
      findShoeSizeRecord: (records, size) =>
        records.find((record) => String(record.size) === String(size)),
      resolveFootwearSizeForEdit: async (product, selected) => {
        const selectedSize = selected == null ? sizes[0]?.size : selected;
        return {
          requestedSize: selectedSize,
          size:
            sizes.find(
              (record) => String(record.size) === String(selectedSize),
            ) || null,
        };
      },
      closeSheet() {},
      setAddFormType() {},
      renderItemUnitOptions() {},
      setItemMode() {},
      showPage() {},
      setAddTypeLocked() {},
      setSaveBtnLabel() {},
      updateProfitPreview() {},
      getItemPhoto: () => null,
      applyAddFormPhotoPreview() {},
      toast() {},
      UI: { el: (id) => fields[id] || elements[id] || null },
      document: { getElementById: (id) => fields[id] || elements[id] || null },
    });
    vm.runInContext(
      "async " + extractFunction(source, "editItem"),
      context,
    );

    await context.editItem();

    assert.equal(context._selectedShoeSize, 40);
    assert.equal(fields["f-size"].value, 40);
    assert.equal(fields["f-buy"].value, 0);
    assert.equal(fields["f-sell"].value, 1200);
  });

  test("leaving a page closes transient views and invalidates an unfinished detail load", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const classes = new Set(["active", "open"]);
    const detailClasses = {
      remove(...names) {
        names.forEach((name) => classes.delete(name));
      },
    };
    const detailSheet = { classList: detailClasses };
    const restockPanel = { style: { display: "block" } };
    const sellModal = { classList: { remove() {} } };
    const overlay = { classList: detailClasses };
    let closeSellCalled = false;
    const context = vm.createContext({
      _detailOpenGeneration: 7,
      _stockListRenderGeneration: 3,
      _stockMonitorRenderGeneration: 4,
      currentDetailId: 8,
      closeSellModal(suppressNavigation) {
        closeSellCalled = suppressNavigation;
      },
      document: {
        getElementById: (id) =>
          ({
            "detail-sheet": detailSheet,
            "restock-panel": restockPanel,
            "sell-modal": sellModal,
          })[id] || null,
        querySelectorAll: () => [overlay],
      },
    });
    vm.runInContext(
      extractFunction(source, "dismissTransientWindows"),
      context,
    );

    context.dismissTransientWindows("inventory");

    assert.equal(context._detailOpenGeneration, 8);
    assert.equal(context._stockListRenderGeneration, 4);
    assert.equal(context._stockMonitorRenderGeneration, 5);
    assert.equal(context.currentDetailId, null);
    assert.equal(restockPanel.style.display, "none");
    assert.deepEqual([...classes], []);
    assert.equal(closeSellCalled, true);
  });

  test("inventory floating actions mount outside the scrolling stock list", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const actions = {};
    const makePage = () => ({
      classList: { remove() {}, add() {} },
      querySelector: () => actions,
    });
    const stockPage = makePage();
    const wishPage = makePage();
    const addPage = makePage();
    let mountedActions = null;
    const slots = {
      "inventory-stock-slot": { appendChild() {} },
      "inventory-wishlist-slot": { appendChild() {} },
      "inventory-stock-control-slot": {},
      "inventory-add-slot": { appendChild() {} },
      "inventory-duplicates-slot": {},
      "page-list": stockPage,
      "page-wishlist": wishPage,
      "page-add": addPage,
    };
    const context = vm.createContext({
      _inventoryMounted: false,
      document: {
        getElementById: (id) => slots[id] || null,
        body: { appendChild(element) { mountedActions = element; } },
      },
    });
    vm.runInContext(extractFunction(source, "mountInventoryPage"), context);

    context.mountInventoryPage();

    assert.equal(mountedActions, actions);
    assert.equal(context._inventoryMounted, true);
  });

  test("Inventory navigation closes open areas and returns to the stock list", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
    assert.match(
      shell,
      /<button\s+class="nav-btn"\s+onclick="navigateToInventory\(\)"\s+id="tab-inventory"/,
    );
    const classes = new Set(["open", "active"]);
    const closed = [];
    const overlay = {
      classList: {
        remove(name) {
          classes.delete(name);
        },
      },
    };
    const context = vm.createContext({
      _activeInventoryTab: "wishlist",
      _selectedShoeSize: 42,
      _selectedShoeSizes: new Set([42]),
      closeSheet: () => closed.push("detail"),
      closeSellModal: () => closed.push("sale"),
      closeShoeSizeActions: () => closed.push("size"),
      closeBulkShoeRestock: () => closed.push("bulk"),
      closeStockMonitor: () => closed.push("monitor"),
      closeWishlistDetail: () => closed.push("wishlist"),
      closePhotoImport: () => closed.push("photo"),
      closeSaleDetailSheet: () => closed.push("sale-detail"),
      closePastSessionSheet: () => closed.push("past-session"),
      closeDuplicateDecisionDialog: () => closed.push("duplicates"),
      document: { querySelectorAll: () => [overlay] },
      showPage: (page) => closed.push(page),
      window: {},
    });
    vm.runInContext(
      extractFunction(source, "navigateToInventory"),
      context,
    );

    context.navigateToInventory();

    assert.equal(context._activeInventoryTab, "stock");
    assert.equal(context._selectedShoeSize, null);
    assert.equal(context._selectedShoeSizes.size, 0);
    assert.deepEqual([...classes], []);
    assert.equal(closed.includes("inventory"), true);
  });

  test("inventory floating actions omit Sell", () => {
    const inventoryHtml = fs.readFileSync(
      path.join(root, "Inventory", "inventory.html"),
      "utf8",
    );
    assert.match(inventoryHtml, /inventory-floating-action-add/);
    assert.doesNotMatch(inventoryHtml, /inventory-floating-action-scan/);
    assert.doesNotMatch(inventoryHtml, /inventory-floating-action-sell/);
    assert.equal(
      (inventoryHtml.match(/class="inventory-floating-action /g) || []).length,
      1,
    );
  });

  test("inventory floating action sits closer to the bottom navigation", () => {
    const styles = fs.readFileSync(
      path.join(root, "Inventory", "inventory.css"),
      "utf8",
    );
    assert.match(styles, /\.inventory-floating-actions\s*\{[^}]*position:\s*fixed/s);
    assert.match(styles, /\.inventory-floating-actions\s*\{[^}]*bottom:\s*calc\(80px \+ env\(safe-area-inset-bottom\)\)/s);
  });

  test("Add Item floating action uses a translucent background", () => {
    const styles = fs.readFileSync(
      path.join(root, "Inventory", "inventory.css"),
      "utf8",
    );
    assert.match(
      styles,
      /\.inventory-floating-action-add\s*\{[^}]*background:\s*rgba\(0,\s*128,\s*105,\s*0\.78\)/s,
    );
  });

  test("inventory category filters size to their labels with pill-shaped edges", () => {
    const styles = fs.readFileSync(
      path.join(root, "Inventory", "inventory.css"),
      "utf8",
    );
    assert.match(
      styles,
      /\.inventory-category-chip\s*\{[^}]*height:\s*30px[^}]*width:\s*auto[^}]*flex:\s*0 0 auto[^}]*padding:\s*0 12px[^}]*border-radius:\s*999px/s,
    );
  });

  test("opening a footwear size uses the shared item detail sheet", async () => {
    const source = fs.readFileSync(appPath, "utf8");
    let openSheetArgs = null;
    const context = vm.createContext({
      dbAll: async () => [{ id: 8, code: "SH-1", isShoe: true }],
      getShoeSizes: async () => [{ id: 21, size: 42 }],
      findShoeSizeRecord: (sizes, size) =>
        sizes.find((record) => String(record.size) === String(size)),
      document: { getElementById: () => null },
      openSheet: async (...args) => {
        openSheetArgs = args;
      },
      toast() {},
    });
    vm.runInContext(
      "async " + extractFunction(source, "openShoeSizeCard"),
      context,
    );

    await context.openShoeSizeCard("SH-1", 42);

    assert.deepEqual(openSheetArgs, [8, 42]);
  });

  test("deleting a footwear size removes only that size and refreshes tracked total", async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const item = { id: 8, code: "SH-1", name: "Runner", isShoe: true };
    const sizes = [
      { id: 21, itemId: 8, itemCode: "SH-1", size: 41, qty: 4 },
      {
        id: 22,
        itemId: 8,
        itemCode: "SH-1",
        size: 42,
        qty: 6,
        isRecord: true,
      },
    ];
    let persistedItem = null;
    const context = vm.createContext({
      getShoeSizes: async () => sizes,
      findShoeSizeRecord: (records, size) =>
        records.find((record) => String(record.size) === String(size)),
      dbAll: async () => [],
      confirm: () => true,
      cascadeDeleteRecord: async (_store, id) => {
        const index = sizes.findIndex((record) => record.id === id);
        if (index >= 0) sizes.splice(index, 1);
      },
      deleteFootwearSize: async (product, size) => {
        const record = sizes.find(
          (entry) => String(entry.size) === String(size),
        );
        if (!record) throw new Error("Footwear size not found");
        sizes.splice(sizes.indexOf(record), 1);
        product.qty = sizes.reduce(
          (total, entry) =>
            total +
            (entry.isRecord ? 0 : Number(entry.qty || 0)),
          0,
        );
        product.qtyCache = product.qty;
        persistedItem = product;
        await Promise.resolve();
        return { item: product, deletedSize: record };
      },
      isStockRecordOnly: (parent, size) =>
        size?.isRecord != null ? size.isRecord : Boolean(parent.isRecord),
      dbPut: async (_store, record) => {
        persistedItem = record;
      },
      fbSyncItem: async () => {},
      currentDetailId: 8,
      _selectedShoeSize: 42,
      _selectedShoeSizes: new Set([42]),
      closeSheet() {},
      allItems: [item],
      dbAllItems: [item],
      enrichShoeItems: async () => {},
      renderList: async () => {},
      renderDashboard: async () => {},
      renderSummary: async () => {},
      updateHeader() {},
      toast() {},
      console: { error() {} },
    });
    context.dbAll = async (store) => (store === "sales" ? [] : [item]);
    vm.runInContext(
      "async " + extractFunction(source, "deleteShoeSizeDetail"),
      context,
    );

    await context.deleteShoeSizeDetail(item, 42);

    assert.deepEqual(sizes.map((record) => record.size), [41]);
    assert.equal(persistedItem.qty, 4);
    assert.equal(context.currentDetailId, null);
    assert.equal(context._selectedShoeSize, null);
  });

  test("Record Only mode preserves footwear size quantity while editing", () => {
    const source = fs.readFileSync(appPath, "utf8");
    const classes = () => ({ toggle() {} });
    const fields = {
      "edit-id": { value: "shoe_edit_8_41" },
      "f-qty": { value: "5" },
      "f-stock-row": {
        style: { display: "", removeProperty() { this.display = ""; } },
      },
      "page-add": { classList: classes() },
      "mode-toggle-input": { checked: false },
      "item-mode-toggle": { classList: classes() },
      "mode-opt-record": { classList: classes() },
      "mode-opt-track": { classList: classes() },
      "record-mode-note": { classList: classes() },
      "record-mode-message": { textContent: "" },
    };
    const context = vm.createContext({
      UI: { el: (id) => fields[id] || null },
      document: { getElementById: (id) => fields[id] || null },
      renderItemUnitOptions() {},
      applyAddFormFootwearUI() {},
      isAddFormFootwearContext: () => true,
    });
    vm.runInContext(extractFunction(source, "setItemMode"), context);

    context.setItemMode(true);

    assert.equal(fields["f-qty"].value, "5");
    assert.equal(fields["mode-toggle-input"].checked, false);
  });

  test(`inventory filter controls render in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const container = {
      innerHTML: "",
      querySelectorAll: () => [],
    };
    const context = vm.createContext({
      activeTrackingFilter: "all",
      activeTypeFilter: "all",
      allItems: [],
      document: { querySelectorAll: () => [container] },
      escapeHtml: (value) => String(value),
      isCategoryActive: () => true,
      itemMatchesTypeFilter: () => true,
      types: [{ name: "General", emoji: "📦" }],
      _sortTypes: () => 0,
    });
    vm.runInContext(extractFunction(source, "renderTypeChips"), context);
    context.renderTypeChips();

    assert.match(container.innerHTML, /Filter stock by category/);
    assert.match(container.innerHTML, /data-category-scroll="-1"/);
    assert.match(container.innerHTML, /data-category-scroll="1"/);
    assert.match(container.innerHTML, /<span aria-hidden="true">&gt;<\/span>/);
    const pinnedAllItems = container.innerHTML.indexOf(
      'class="inventory-category-chip inventory-category-chip-pinned',
    );
    const backwardScroll = container.innerHTML.indexOf(
      'data-category-scroll="-1"',
    );
    assert.ok(pinnedAllItems >= 0 && pinnedAllItems < backwardScroll);
    const scrollBarStart = container.innerHTML.indexOf(
      '<div class="inventory-filter-bar"',
    );
    const scrollBarEnd = container.innerHTML.indexOf("</div>", scrollBarStart);
    const scrollableMarkup = container.innerHTML.slice(
      scrollBarStart,
      scrollBarEnd,
    );
    assert.doesNotMatch(scrollableMarkup, /data-type-filter="all"/);
    assert.match(scrollableMarkup, /data-type-filter="incomplete"/);
    assert.match(
      container.innerHTML,
      /data-type-filter="General"[^>]*>General<\/button>/,
    );
    assert.doesNotMatch(container.innerHTML, /⚠️|📦/);
    assert.doesNotMatch(container.innerHTML, /Filter stock by tracking mode/);
  });
}

test("duplicate review groups matching code and variant without flagging archived or distinct variants", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(
    extractFunction(source, "findInventoryDuplicateGroups"),
    context,
  );
  const groups = context.findInventoryDuplicateGroups(
    [
      { id: 1, code: "SKU-1", variant: "Blue", name: "Shirt" },
      { id: 2, code: " sku-1 ", variant: " blue ", name: "Shirt copy" },
      { id: 3, code: "SKU-1", variant: "Red", name: "Shirt red" },
      { id: 4, code: "SHOE-1", isShoe: true, sizeSet: "38,39" },
      { id: 5, code: "shoe-1", isShoe: true, sizeSet: "39,38" },
      { id: 6, code: "SHOE-1", isShoe: true, sizeSet: "40" },
      { id: 7, code: "SKU-1", variant: "Blue", archived: true },
    ],
    [],
  );

  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        groups
          .map((group) => group.items.map((item) => item.id))
          .sort((left, right) => left[0] - right[0]),
      ),
    ),
    [[1, 2], [4, 5]],
  );
});

test("duplicate review tab shows extra-record counts and hides when unused", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const elements = {
    "inventory-tab-duplicates": { hidden: true },
    "inventory-duplicates-tab-count": { textContent: "" },
  };
  const context = vm.createContext({
    document: {
      getElementById: (id) => elements[id] || null,
    },
  });
  vm.runInContext(
    extractFunction(source, "updateInventoryDuplicateIndicators"),
    context,
  );

  context.updateInventoryDuplicateIndicators([{ items: [{}, {}] }], 0);
  assert.equal(elements["inventory-tab-duplicates"].hidden, false);
  assert.equal(elements["inventory-duplicates-tab-count"].textContent, "1");

  context.updateInventoryDuplicateIndicators(
    [{ items: [{}, {}, {}] }, { items: [{}, {}] }],
    0,
  );
  assert.equal(elements["inventory-duplicates-tab-count"].textContent, "3");

  context.updateInventoryDuplicateIndicators([], 0);
  assert.equal(elements["inventory-tab-duplicates"].hidden, true);
  assert.equal(elements["inventory-duplicates-tab-count"].textContent, "");
  context.updateInventoryDuplicateIndicators([], 0, 2);
  assert.equal(elements["inventory-tab-duplicates"].hidden, false);
  assert.equal(elements["inventory-duplicates-tab-count"].textContent, "2");
  context.updateInventoryDuplicateIndicators([], 0);
  assert.equal(elements["inventory-tab-duplicates"].hidden, true);
  context.updateInventoryDuplicateIndicators([], 1);
  assert.equal(elements["inventory-tab-duplicates"].hidden, false);
});

test("exact duplicate products remain flagged when Duplicate Manager is disabled", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({
    window: {
      DuplicateManager: { active: false, detectProducts: () => [] },
    },
  });
  vm.runInContext(
    extractFunction(source, "findInventoryDuplicateGroups"),
    context,
  );
  const groups = context.findInventoryDuplicateGroups(
    [
      { id: 1, code: "OFFLINE-1", variant: "Standard" },
      { id: 2, code: "offline-1", variant: " standard " },
    ],
    [],
  );

  assert.deepEqual(
    JSON.parse(JSON.stringify(groups.map((group) => group.items.map((item) => item.id)))),
    [[1, 2]],
  );
  context.window.DuplicateManager.active = true;
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        context
          .findInventoryDuplicateGroups(
            [
              { id: 1, code: "OFFLINE-1", variant: "Standard" },
              { id: 2, code: "offline-1", variant: " standard " },
            ],
            [],
          )
          .map((group) => group.items.map((item) => item.id)),
      ),
    ),
    [[1, 2]],
  );
});

test("inventory recovery panel exposes pending sync and safe manual-recovery status", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const panel = { hidden: true, innerHTML: "" };
  const context = vm.createContext({
    db: { objectStoreNames: { contains: () => true } },
    dbAll: async () => [
      {
        id: "sync-1",
        action: "delete",
        status: "sync_pending",
        error: "<offline>",
      },
      {
        id: "recovery-1",
        action: "stock",
        status: "recovery_required",
      },
    ],
    document: { getElementById: () => panel },
    escapeHtml: (value) =>
      String(value).replace(/[&<>"]/g, (character) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[
          character
        ],
      ),
    window: { DuplicateManager: { active: true } },
  });
  vm.runInContext(
    "async " + extractFunction(source, "renderInventoryOperationRecovery"),
    context,
  );

  await context.renderInventoryOperationRecovery();

  assert.equal(panel.hidden, false);
  assert.match(panel.innerHTML, /Retry pending sync/);
  assert.match(panel.innerHTML, /Manual recovery required/);
  assert.match(panel.innerHTML, /&lt;offline&gt;/);
});

test("duplicate comparison shows item details and sales-use icons", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const stores = {
    items: [
      {
        id: 1,
        code: "SKU-1",
        name: "Blue shirt",
        type: "Clothes",
        variant: "Blue",
        qty: 4,
        buyPrice: 100,
        sellPrice: 200,
      },
      {
        id: 2,
        code: "SKU-1",
        name: "Blue shirt copy",
        type: "Clothes",
        variant: "Blue",
        qty: 2,
        buyPrice: 110,
        sellPrice: 210,
      },
      {
        id: 3,
        code: "SKU-1",
        name: "Blue shirt copy two",
        type: "Clothes",
        variant: "Blue",
        qty: 1,
        buyPrice: 120,
        sellPrice: 220,
      },
    ],
    shoe_sizes: [],
    stock_moves: [],
    sales: [{ itemId: 1 }],
  };
  const elements = {
    "inventory-duplicates-list": { innerHTML: "" },
    "inventory-archived-list": { innerHTML: "" },
    "inventory-tab-duplicates": { hidden: true },
    "inventory-duplicates-tab-count": { textContent: "" },
    "duplicate-comparison-0": { hidden: true },
  };
  const comparisonLabel = { textContent: "Compare details" };
  const comparisonButton = {
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    querySelector: () => comparisonLabel,
  };
  const context = vm.createContext({
    db: {
      objectStoreNames: {
        contains: (store) => Object.prototype.hasOwnProperty.call(stores, store),
      },
    },
    dbAll: async (store) => stores[store] || [],
    _stockMovesForItem: async () => [],
    document: {
      getElementById: (id) => elements[id] || null,
      querySelector: () => comparisonButton,
    },
    escapeHtml: (value) =>
      String(value).replace(/[&<>"']/g, (character) => {
        const entities = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        };
        return entities[character];
      }),
    fmt: (value) => "KES " + value,
    fmtN: String,
    refreshDuplicateTaskNotifications: async () => {},
  });
  vm.runInContext(
    [
      extractFunction(source, "findInventoryDuplicateGroups"),
      extractFunction(stockLedgerSource, "isStockRecordOnly"),
      extractFunction(stockLedgerSource, "stockQtyKey"),
      extractFunction(stockLedgerSource, "stockSizeQtyKey"),
      extractFunction(stockLedgerSource, "buildStockQuantitySnapshot"),
      extractFunction(source, "_duplicateGroupFingerprint"),
      extractFunction(source, "_duplicateItemFingerprint"),
      extractFunction(source, "_duplicatePairReviewKey"),
      extractFunction(source, "_duplicateGroupHasPendingPairs"),
      extractFunction(source, "updateInventoryDuplicateIndicators"),
      extractFunction(source, "toggleDuplicateComparison"),
      "let _pendingInventoryOperationCount = 0;",
      "async " + extractFunction(source, "renderInventoryOperationRecovery"),
      "async " + extractFunction(source, "renderDuplicateReviewPage"),
    ].join("\n"),
    context,
  );

  await context.renderDuplicateReviewPage();
  const markup = elements["inventory-duplicates-list"].innerHTML;
  assert.match(markup, /Compare details/);
  assert.match(markup, /Variant \/ sizes/);
  assert.match(markup, /Buy price/);
  assert.match(markup, /Sell price/);
  assert.match(markup, /Used in sales/);
  assert.match(markup, /<th scope="col">Feature<\/th>/);
  assert.match(markup, /<th scope="col">Item 1<\/th>/);
  assert.match(markup, /<th scope="col">Item 2<\/th>/);
  assert.match(markup, /<th scope="col">Item 3<\/th>/);
  assert.match(markup, /aria-label="Used in sales: 1 records"/);
  assert.match(markup, /aria-label="No sales found"/);
  assert.match(markup, /fa-circle-check/);
  assert.match(markup, /fa-circle-xmark/);
  assert.match(markup, /data-duplicate-item-checkbox/);
  assert.match(markup, /Accept duplicates/);
  assert.match(markup, /Reject duplicates/);
  assert.match(markup, /Select all/);
  assert.match(markup, /data-duplicate-decision="accept" disabled/);
  assert.doesNotMatch(markup, /type="radio"/);
  assert.match(source, /id="duplicate-primary-item"/);
  assert.doesNotMatch(source, /name="duplicate-primary-/);
  assert.doesNotMatch(source, /name="duplicate-resolution"/);
  assert.match(markup, /id="duplicate-comparison-0" class="inventory-duplicate-comparison" hidden/);
  assert.doesNotMatch(markup, />Edit</);
  assert.doesNotMatch(markup, />Archive</);
  assert.doesNotMatch(markup, />Delete</);

  context.toggleDuplicateComparison(0);
  assert.equal(elements["duplicate-comparison-0"].hidden, false);
  assert.equal(comparisonButton.attributes["aria-expanded"], "true");
  assert.equal(comparisonLabel.textContent, "Hide details");
  context.toggleDuplicateComparison(0);
  assert.equal(elements["duplicate-comparison-0"].hidden, true);
  assert.equal(comparisonButton.attributes["aria-expanded"], "false");
  assert.equal(comparisonLabel.textContent, "Compare details");
});

test("duplicate actions enable according to selected record count", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const checkboxes = [{ checked: false }, { checked: false }];
  const buttons = [
    { dataset: { duplicateDecision: "accept" }, disabled: false },
    { dataset: { duplicateDecision: "reject" }, disabled: false },
  ];
  const selectAll = { checked: false, indeterminate: false };
  const hint = { textContent: "" };
  const card = {
    querySelectorAll(selector) {
      if (selector === "[data-duplicate-item-checkbox]") return checkboxes;
      if (selector === "[data-duplicate-decision]") return buttons;
      return [];
    },
    querySelector(selector) {
      if (selector === ".inventory-duplicate-select-all input") return selectAll;
      if (selector === "[data-duplicate-selection-hint]") return hint;
      return null;
    },
  };
  const context = vm.createContext({
    document: { querySelectorAll: () => [card] },
  });
  vm.runInContext(
    extractFunction(source, "updateDuplicateGroupDecisionButtons"),
    context,
  );

  context.updateDuplicateGroupDecisionButtons(0);
  assert.deepEqual(buttons.map((button) => button.disabled), [true, true]);
  assert.match(hint.textContent, /0 selected/);

  checkboxes[0].checked = true;
  context.updateDuplicateGroupDecisionButtons(0);
  assert.deepEqual(buttons.map((button) => button.disabled), [true, false]);
  assert.equal(selectAll.indeterminate, true);

  checkboxes[1].checked = true;
  context.updateDuplicateGroupDecisionButtons(0);
  assert.deepEqual(buttons.map((button) => button.disabled), [false, false]);
  assert.equal(selectAll.checked, true);
  assert.equal(selectAll.indeterminate, false);
  assert.match(hint.textContent, /2 selected/);
});

test("single-item Reject opens with only the editing-task decision enabled", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const dialog = { showModal() { this.opened = true; } };
  const options = { innerHTML: "" };
  const title = { textContent: "" };
  const description = { textContent: "" };
  const elements = {
    "duplicate-decision-dialog": dialog,
    "duplicate-decision-options": options,
    "duplicate-decision-title": title,
    "duplicate-decision-description": description,
  };
  const item = { id: 1, name: "Product", code: "SKU" };
  const card = {
    dataset: { duplicateGroupKey: "sku|" },
    querySelectorAll: () => [{ checked: true, value: "1" }],
  };
  const context = vm.createContext({
    currentUser: { role: "user" },
    db: { objectStoreNames: { contains: () => false } },
    document: {
      querySelectorAll: () => [card],
      getElementById: (id) => elements[id] || null,
    },
    _loadDuplicateGroup: async () => ({ items: [item] }),
    _duplicateDeleteBlockers: async () => [],
    _duplicateEditFieldsMarkup: () => "",
    escapeHtml: String,
    toggleDuplicateEditTaskOptions: () => {},
    toast: () => {},
  });
  vm.runInContext(
    "async " + extractFunction(source, "_openDuplicateDecision"),
    context,
  );

  await context._openDuplicateDecision(0, "reject");

  assert.equal(title.textContent, "Reject duplicates");
  assert.equal(
    description.textContent,
    "Create an editing task for the selected record.",
  );
  assert.match(options.innerHTML, /<option value="edit" selected>/);
  assert.match(options.innerHTML, /<option value="remain_separate" disabled>/);
  assert.match(options.innerHTML, /<option value="ignore" disabled>/);
  assert.match(options.innerHTML, /<option value="review_later" disabled>/);
  assert.equal(dialog.opened, true);
});

test("duplicate review fingerprint is stable by record order and changes with product details", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(extractFunction(source, "_duplicateGroupFingerprint"), context);
  const first = {
    items: [
      { code: "SKU-1", name: "Shirt", type: "Clothes", sellPrice: 200 },
      { code: "SKU-1", name: "Shirt copy", type: "Clothes", sellPrice: 200 },
    ],
  };
  const reordered = { items: [...first.items].reverse() };
  const edited = {
    items: [
      { ...first.items[0], name: "Updated shirt" },
      first.items[1],
    ],
  };

  assert.equal(
    context._duplicateGroupFingerprint(first),
    context._duplicateGroupFingerprint(reordered),
  );
  assert.notEqual(
    context._duplicateGroupFingerprint(first),
    context._duplicateGroupFingerprint(edited),
  );
});

test("rejected duplicate pairs stay hidden until compared details change", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(
    [
      extractFunction(source, "_duplicateItemFingerprint"),
      extractFunction(source, "_duplicatePairReviewKey"),
      extractFunction(source, "_duplicateGroupHasPendingPairs"),
    ].join("\n"),
    context,
  );
  const first = { id: 1, fbId: "item-1", code: "SKU", name: "Alpha" };
  const second = { id: 2, fbId: "item-2", code: "SKU", name: "Beta" };
  const group = { items: [first, second] };
  const rejectedPairs = [
    {
      key: context._duplicatePairReviewKey(first, second),
      fingerprint: [first, second]
        .map((item) => context._duplicateItemFingerprint(item))
        .sort()
        .join("|"),
    },
  ];

  assert.equal(
    context._duplicateGroupHasPendingPairs(group, { rejectedPairs }),
    false,
  );
  assert.equal(
    context._duplicateGroupHasPendingPairs(
      { items: [first, { ...second, name: "Changed Beta" }] },
      { rejectedPairs },
    ),
    true,
  );
});

test("duplicate decision undo removes only the pair suppressions created by that decision", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const previousPair = { key: "a|b", fingerprint: "old" };
  const addedPair = { key: "b|c", fingerprint: "current" };
  const saved = {};
  const context = vm.createContext({
    db: { objectStoreNames: { contains: () => true } },
    dbGet: async (store) =>
      store === "duplicate_reviews"
        ? { id: "review", rejectedPairs: [previousPair], tasks: [], history: [] }
        : undefined,
    dbPut: async (store, value) => {
      saved[store] = value;
    },
    _syncUuid: () => "event-id",
    _syncClient: () => "device-1",
    _duplicateGroupFingerprint: () => "group-fingerprint",
    currentUser: { username: "reviewer" },
  });
  vm.runInContext(
    [
      extractFunction(source, "_duplicateReviewId"),
      "async " + extractFunction(source, "_saveDuplicateReview"),
      extractFunction(source, "_duplicateRejectedPairsAfterUndo"),
    ].join("\n"),
    context,
  );
  await context._saveDuplicateReview(
    { key: "group", code: "SKU", variant: "std", items: [] },
    "rejected_not_duplicates",
    "remain_separate",
    "Confirmed separate.",
    null,
    () => ({ rejectedPairs: [previousPair, addedPair] }),
  );

  assert.deepEqual(saved.duplicate_review_events.addedRejectedPairs, [addedPair]);
  assert.deepEqual(
    context._duplicateRejectedPairsAfterUndo(
      { rejectedPairs: [previousPair, addedPair, { ...addedPair, fingerprint: "newer" }] },
      saved.duplicate_review_events,
    ),
    [previousPair, { ...addedPair, fingerprint: "newer" }],
  );
});

test("undoing a rejected match reopens it and persists the restored pair list", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const removedPair = { key: "a|b", fingerprint: "reviewed" };
  const keptPair = { key: "c|d", fingerprint: "other" };
  const review = {
    id: "review-id",
    groupKey: "group",
    rejectedPairs: [removedPair, keptPair],
  };
  const event = {
    id: "event-id",
    reviewId: review.id,
    action: "remain_separate",
    reversible: true,
    addedRejectedPairs: [removedPair],
  };
  let persistedPairs;
  const context = vm.createContext({
    dbGet: async (store) =>
      store === "duplicate_reviews" ? review : event,
    _loadDuplicateGroup: async () => ({ key: review.groupKey, items: [] }),
    _duplicateRejectedPairsAfterUndo: (current, decision) =>
      current.rejectedPairs.filter(
        (pair) =>
          !decision.addedRejectedPairs.some(
            (added) =>
              added.key === pair.key && added.fingerprint === pair.fingerprint,
          ),
      ),
    _saveDuplicateReview: async (_group, _status, _action, _details, _tasks, updates) => {
      persistedPairs = updates(review).rejectedPairs;
    },
    renderDuplicateReviewPage: async () => {},
    toast: () => {},
  });
  vm.runInContext(
    "async " + extractFunction(source, "undoDuplicateReviewDecision"),
    context,
  );

  await context.undoDuplicateReviewDecision(review.id, event.id);

  assert.deepEqual(persistedPairs, [keptPair]);
});

test("duplicate deletion checks block products referenced by sales and purchase history", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const stores = {
    sales: [{ itemId: 7 }],
    stock_moves: [],
    shoe_sizes: [],
    wishlist: [],
    purchase_budgets: [
      { purchaseHistory: [{ itemId: 8 }] },
    ],
    finances: [],
    customer_txns: [],
  };
  const context = vm.createContext({
    db: {
      objectStoreNames: {
        contains: (store) => Object.prototype.hasOwnProperty.call(stores, store),
      },
    },
    dbAll: async (store) => stores[store] || [],
  });
  vm.runInContext("async " + extractFunction(source, "_duplicateDeleteBlockers"), context);

  assert.deepEqual(
    Array.from(await context._duplicateDeleteBlockers({ id: 7, code: "SKU-7" })),
    ["sales"],
  );
  stores.sales = [];
  assert.deepEqual(
    Array.from(
      await context._duplicateDeleteBlockers({
        id: 8,
        code: "SKU-8",
      }),
    ),
    ["purchase_budgets"],
  );
});

test("item edits preserve old identities as aliases and reject codes owned by another active item", async () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const activeItems = [{ id: 2, code: "SKU-22", status: "active" }];
  const context = vm.createContext({
    window: {
      DuplicateManagerCore: {
        normalizer: {
          normalizeCode: (value) =>
            String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, ""),
        },
      },
    },
    dbAll: async () => activeItems,
  });
  vm.runInContext(
    "async " + extractFunction(source, "_validateItemCodeOwnership"),
    context,
  );
  const item = { id: 1, code: "NEW-11", name: "New name" };
  await context._validateItemCodeOwnership(item, {
    id: 1,
    code: "OLD-11",
    name: "Old name",
  });
  assert.equal(item.aliases[0].name, "Old name");
  assert.equal(item.aliases[0].code, "OLD-11");
  activeItems.push({ id: 3, code: "OLD-11", status: "active" });
  await assert.rejects(
    context._validateItemCodeOwnership({ id: 1, code: "SKU22", name: "Other" }),
    /already belongs to another active product/,
  );
});

test("category scroll arrows enable only when more categories exist that way", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(extractFunction(source, "updateCategoryScrollButtons"), context);

  const scroller = { scrollWidth: 400, clientWidth: 100, scrollLeft: 0 };
  const backward = { disabled: false };
  const forward = { disabled: false };
  const navigation = {
    querySelector(selector) {
      if (selector === "[data-category-filter-scroll]") return scroller;
      if (selector === '[data-category-scroll="-1"]') return backward;
      if (selector === '[data-category-scroll="1"]') return forward;
      return null;
    },
  };

  context.updateCategoryScrollButtons(navigation);
  assert.equal(backward.disabled, true);
  assert.equal(forward.disabled, false);

  scroller.scrollLeft = 150;
  context.updateCategoryScrollButtons(navigation);
  assert.equal(backward.disabled, false);
  assert.equal(forward.disabled, false);

  scroller.scrollLeft = 300;
  context.updateCategoryScrollButtons(navigation);
  assert.equal(backward.disabled, false);
  assert.equal(forward.disabled, true);

  scroller.scrollWidth = 100;
  scroller.scrollLeft = 0;
  context.updateCategoryScrollButtons(navigation);
  assert.equal(backward.disabled, true);
  assert.equal(forward.disabled, true);
});

test("category scroll arrows move in the selected direction", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const context = vm.createContext({});
  vm.runInContext(extractFunction(source, "handleCategoryScrollClick"), context);

  const scrollCalls = [];
  const scroller = {
    clientWidth: 100,
    scrollBy: (options) => scrollCalls.push(options),
  };
  const navigation = {
    querySelector: () => scroller,
  };
  const button = {
    disabled: false,
    dataset: { categoryScroll: "1" },
    closest: () => navigation,
  };
  const event = {
    target: {
      closest: () => button,
    },
  };

  context.handleCategoryScrollClick(event);
  assert.equal(scrollCalls[0].left, 120);
  assert.equal(scrollCalls[0].behavior, "auto");

  button.dataset.categoryScroll = "-1";
  context.handleCategoryScrollClick(event);
  assert.equal(scrollCalls[1].left, -120);

  button.disabled = true;
  context.handleCategoryScrollClick(event);
  assert.equal(scrollCalls.length, 2);
});

test("selected category chips are brought fully into the category rail", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(source, /chip\.dataset\.typeFilter === name/);
  assert.match(source, /scrollTo\(/);
  assert.match(source, /behavior:\s*"smooth"/);
});

test("inventory list reveals products in bounded batches without splitting type groups", () => {
  const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const items = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1,
    type: "Standard",
  }));
  const context = vm.createContext({
    getTypeObj: (type) =>
      ["Shoes", "Footwear"].includes(type) ? { parentId: 7 } : null,
  });
  vm.runInContext(extractFunction(appSource, "getVisibleInventoryItems"), context);

  assert.equal(context.getVisibleInventoryItems(items, 50).length, 50);

  const groupedItems = [
    { id: 1, type: "Standard" },
    { id: 2, type: "Shoes" },
    { id: 3, type: "Footwear" },
    { id: 4, type: "Standard" },
  ];
  assert.deepEqual(
    [...context.getVisibleInventoryItems(groupedItems, 2)].map(
      (item) => item.id,
    ),
    [1, 2, 3],
  );
});

test("loading more inventory advances one batch and rerenders", () => {
  const source = fs.readFileSync(path.join(root, "app.js"), "utf8");
  let renderCount = 0;
  const context = vm.createContext({
    INVENTORY_LIST_PAGE_SIZE: 50,
    _inventoryVisibleItemCount: 50,
    renderList() {
      renderCount += 1;
    },
  });
  vm.runInContext(
    extractFunction(source, "showMoreInventoryItems"),
    context,
  );

  context.showMoreInventoryItems();

  assert.equal(context._inventoryVisibleItemCount, 100);
  assert.equal(renderCount, 1);
});
