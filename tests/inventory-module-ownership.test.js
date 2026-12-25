const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const declares = (source, name) =>
  new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).test(source);
const declaredFunctions = (source) =>
  new Set(
    Array.from(
      source.matchAll(/^(?:async\s+)?function\s+([\w$]+)\s*\(/gm),
      (match) => match[1],
    ),
  );

test("category management is owned by the category module", () => {
  const app = read("app.js");
  const categories = read("Inventory/categories.js");

  assert.match(categories, /const DEFAULT_TYPES = \[/);
  assert.doesNotMatch(app, /const DEFAULT_TYPES = \[/);
  for (const name of [
    "normalizeTypeRecords",
    "loadTypes",
    "renderCategorySettings",
    "toggleCategoryActive",
    "toggleCategoryFootwear",
    "addCategoryOrSub",
    "deleteType",
  ]) {
    assert.equal(declares(categories, name), true, `${name} in categories.js`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
});

test("product photo storage is owned by its inventory module", () => {
  const app = read("app.js");
  const photos = read("Inventory/product-photos.js");

  for (const name of [
    "compressImageForStorage",
    "initPhotoStore",
    "getItemPhoto",
    "setItemPhoto",
    "removeItemPhoto",
    "getWishPhoto",
    "setWishPhoto",
    "removeWishPhoto",
  ]) {
    assert.equal(declares(photos, name), true, `${name} in product-photos.js`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
});

test("photo import has one owner and feature scripts load before app.js", () => {
  const app = read("app.js");
  const planning = read("Inventory/inventory-planning.js");
  const items = read("Inventory/inventory-items.js");
  const index = read("index.html");
  const serviceWorker = read("sw.js");

  for (const name of [
    "openPhotoImport",
    "extractFromPhoto",
    "importPhotoItems",
  ]) {
    assert.equal(declares(planning, name), true, `${name} in planning module`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
  assert.match(planning, /var _piExtractedRows = \[\]/);
  assert.doesNotMatch(items, /_piExtractedRows/);

  const categoriesIndex = index.indexOf('"Inventory/categories.js"');
  const photosIndex = index.indexOf('"Inventory/product-photos.js"');
  const planningIndex = index.indexOf('"Inventory/inventory-planning.js"');
  const appIndex = index.indexOf('"app.js"');
  assert.ok(categoriesIndex >= 0 && photosIndex > categoriesIndex);
  assert.ok(planningIndex > photosIndex && appIndex > planningIndex);
  assert.match(serviceWorker, /"\.\/Inventory\/categories\.js"/);
  assert.match(serviceWorker, /"\.\/Inventory\/product-photos\.js"/);
});

test("footwear restock entry points live in inventory-items and use atomic writes", () => {
  const app = read("app.js");
  const items = read("Inventory/inventory-items.js");
  const stockLedger = read("Inventory/stock-ledger.js");

  for (const name of [
    "openShoeCollectionRestock",
    "preloadShoeSizesForRestock",
    "confirmBulkShoeRestock",
    "saveShoeItems",
  ]) {
    assert.equal(declares(items, name), true, `${name} in inventory-items.js`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
  assert.match(items, /await persistFootwearMutationAtomically\(/);
  assert.doesNotMatch(items, /await upsertShoeSize\(/);
  assert.equal(declares(stockLedger, "persistFootwearMutationAtomically"), true);
  assert.equal(declares(app, "persistFootwearMutationAtomically"), false);
});

test("shared inventory helpers and stock ledger have dedicated owners", () => {
  const app = read("app.js");
  const utilities = read("Inventory/inventory-utils.js");
  const stockLedger = read("Inventory/stock-ledger.js");

  for (const name of [
    "getTypeRecord",
    "walkCategoryTree",
    "isCategoryActive",
    "getShoeSizes",
    "ensureShoeSizeRecord",
    "enrichShoeItems",
  ]) {
    assert.equal(declares(utilities, name), true, `${name} in shared utilities`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
  for (const name of [
    "appendStockMove",
    "persistStockMutationAtomically",
    "deriveQty",
    "recomputeDerivedQtyForItem",
    "runStockLedgerIntegrityCheck",
  ]) {
    assert.equal(declares(stockLedger, name), true, `${name} in stock ledger`);
    assert.equal(declares(app, name), false, `${name} absent from app.js`);
  }
});

test("inventory workflows are feature-owned and app.js has no shadow copies", () => {
  const app = read("app.js");
  const items = read("Inventory/inventory-items.js");
  const planning = read("Inventory/inventory-planning.js");
  const categories = read("Inventory/categories.js");
  const navigation = read("Inventory/navigation.js");
  const assist = read("Inventory/inventory-assist.js");
  const modules = [
    "Inventory/inventory-utils.js",
    "Inventory/stock-ledger.js",
    "Inventory/inventory-assist.js",
    "Inventory/categories.js",
    "Inventory/product-photos.js",
    "Inventory/navigation.js",
    "Inventory/inventory-items.js",
    "Inventory/inventory-planning.js",
  ].map(read);

  for (const name of ["renderCategoryCascade", "getOrderedTypesForDropdown"]) {
    assert.equal(declares(categories, name), true, `${name} in categories.js`);
  }
  for (const name of ["saveItem", "renderList", "onTypeChange", "updateLowStockBadge"]) {
    assert.equal(declares(items, name), true, `${name} in inventory-items.js`);
  }
  for (const name of ["renderWishlistPage", "renderPurchaseBudget", "importPhotoItems"]) {
    assert.equal(declares(planning, name), true, `${name} in inventory-planning.js`);
  }
  assert.equal(declares(navigation, "showInventoryTab"), true);
  assert.equal(declares(assist, "aiRestockScan"), true);

  const appFunctions = declaredFunctions(app);
  const moduleFunctions = new Set(modules.flatMap((source) => [...declaredFunctions(source)]));
  assert.deepEqual(
    [...appFunctions].filter((name) => moduleFunctions.has(name)),
    [],
    "app.js must not redeclare feature-module functions",
  );

  const index = read("index.html");
  const serviceWorker = read("sw.js");
  const order = [
    "Inventory/inventory-utils.js",
    "Inventory/stock-ledger.js",
    "Inventory/inventory-assist.js",
    "Inventory/categories.js",
    "Inventory/product-photos.js",
    "Inventory/navigation.js",
    "Inventory/inventory-items.js",
    "Inventory/inventory-planning.js",
    "Sales/sales.js",
    "app.js",
  ].map((file) => index.indexOf(`"${file}"`));
  assert.ok(order.every((position) => position >= 0));
  assert.ok(order.every((position, index) => index === 0 || position > order[index - 1]));
  for (const file of [
    "inventory-utils.js",
    "stock-ledger.js",
    "inventory-assist.js",
  ]) {
    assert.match(serviceWorker, new RegExp(`"\\.\\/Inventory\\/${file.replace(".", "\\.")}"`));
  }
});
