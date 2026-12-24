const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const categoriesSource = fs.readFileSync(
  path.join(root, "Inventory", "categories.js"),
  "utf8",
);
const footwearSource = fs.readFileSync(
  path.join(root, "Inventory", "footwear.js"),
  "utf8",
);

function createCategoryContext(records) {
  const context = vm.createContext({
    escapeHtml: (value) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;"),
  });
  vm.runInContext(categoriesSource, context);
  vm.runInContext(footwearSource, context);
  vm.runInContext(`types = ${JSON.stringify(records)}`, context);
  return context;
}

test("category and footwear scripts load in dependency order and are precached", () => {
  const indexSource = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const serviceWorkerSource = fs.readFileSync(
    path.join(root, "sw.js"),
    "utf8",
  );
  const utilitiesLoad = indexSource.indexOf('"core/utilities.js"');
  const categoriesLoad = indexSource.indexOf('"Inventory/categories.js"');
  const footwearLoad = indexSource.indexOf('"Inventory/footwear.js"');
  const inventoryItemsLoad = indexSource.indexOf(
    '"Inventory/inventory-items.js"',
  );
  const salesLoad = indexSource.indexOf('"Sales/sales.js"');
  const appLoad = indexSource.indexOf('"app.js"', salesLoad);

  assert.ok(utilitiesLoad >= 0);
  assert.ok(categoriesLoad > utilitiesLoad);
  assert.ok(footwearLoad > categoriesLoad);
  assert.ok(inventoryItemsLoad > footwearLoad);
  assert.ok(salesLoad > footwearLoad);
  assert.ok(appLoad > salesLoad);
  for (const asset of ["categories", "footwear"]) {
    assert.ok(serviceWorkerSource.includes(`"./Inventory/${asset}.js"`));
    assert.match(
      serviceWorkerSource,
      new RegExp(`"./Inventory/${asset}\\.js\\?v=\\d{8}\\.\\d{2}"`),
    );
  }
});

test("category helpers preserve hierarchy, active ancestry, and ordering", () => {
  const context = createCategoryContext([
    {
      id: 1,
      name: "Footwear",
      sortOrder: 1,
      isFootwear: true,
      active: true,
    },
    {
      id: 2,
      name: "Sandals",
      sortOrder: 2,
      parentId: "1",
      isFootwear: false,
      active: true,
    },
    {
      id: 3,
      name: "Boots",
      sortOrder: 1,
      parentId: 1,
      active: true,
    },
    {
      id: 4,
      name: "Inactive",
      sortOrder: 3,
      parentId: 1,
      active: false,
    },
    { id: 5, name: "Other", sortOrder: 2, active: true },
  ]);
  const child = context.getTypeById("2");

  assert.equal(child.name, "Sandals");
  assert.deepEqual(
    Array.from(context.getCategoryAncestors(child), (record) => record.name),
    ["Footwear"],
  );
  assert.equal(context.isDescendantOfType(child, "1"), true);
  assert.equal(context.isCategoryActive(child), true);
  assert.equal(context.isCategoryActive(context.getTypeById(4)), false);
  assert.equal(
    context.itemMatchesTypeFilter({ type: "Sandals" }, "Footwear"),
    true,
  );

  const visited = [];
  context.walkCategoryTree((record, depth) =>
    visited.push([record.name, depth]),
  );
  assert.deepEqual(visited, [
    ["Footwear", 0],
    ["Boots", 1],
    ["Sandals", 1],
    ["Inactive", 1],
    ["Other", 0],
  ]);
  assert.deepEqual(
    Array.from(context.getOrderedTypesForDropdown(), (entry) => entry.rec.name),
    ["Footwear", "Boots", "Sandals", "Other"],
  );
});

test("footwear classification honors category ancestry and legacy names", () => {
  const context = createCategoryContext([
    { id: 1, name: "Footwear", isFootwear: true, active: true },
    {
      id: 2,
      name: "Sandals",
      parentId: 1,
      isFootwear: false,
      active: true,
    },
    { id: 3, name: "Shoes", isFootwear: false, active: true },
  ]);

  assert.equal(context.isFootwearType("Sandals"), true);
  assert.equal(context.isFootwearType("Shoes"), false);
  assert.equal(context.isFootwearType("Sneaker"), true);
  assert.equal(context.isFootwearType(""), false);
});
