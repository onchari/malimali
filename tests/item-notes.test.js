const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

const appSource = readModules();
const inventorySource = readModules("inventory");
const inventoryUtilitiesSource = readModules("inventory");
const planningSource = readModules("wishlist");

function extractFunction(source, name) {
  const declaration = new RegExp(`function\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  assert.ok(match, `Expected function ${name} to exist`);
  const signatureEnd = source.indexOf(") {", match.index);
  assert.notEqual(signatureEnd, -1);
  const openingBrace = signatureEnd + 2;
  let depth = 0;
  for (let index = openingBrace; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(match.index, index + 1);
    }
  }
  assert.fail(`Function ${name} has no closing brace`);
}

function extractSeedArray(source, name) {
  const declaration = new RegExp(`const\\s+${name}\\s*=\\s*\\[`);
  const match = declaration.exec(source);
  assert.ok(match, `Expected seed array ${name} to exist`);
  const start = source.indexOf("[", match.index);
  let depth = 0;
  let state = "code";
  let quote = "";
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (state === "line-comment") {
      if (character === "\n") state = "code";
      continue;
    }
    if (state === "block-comment") {
      if (character === "*" && next === "/") {
        state = "code";
        index += 1;
      }
      continue;
    }
    if (state === "string") {
      if (character === "\\" ) index += 1;
      else if (character === quote) state = "code";
      continue;
    }
    if (character === "/" && next === "/") {
      state = "line-comment";
      index += 1;
    } else if (character === "/" && next === "*") {
      state = "block-comment";
      index += 1;
    } else if (character === "'" || character === '"' || character === "`") {
      state = "string";
      quote = character;
    } else if (character === "[") {
      depth += 1;
    } else if (character === "]") {
      depth -= 1;
      if (depth === 0) {
        const expression = source.slice(start, index + 1);
        return vm.runInNewContext(`(${expression})`);
      }
    }
  }
  assert.fail(`Seed array ${name} has no closing bracket`);
}

function readProductNotes(value) {
  const errors = [];
  const context = vm.createContext({
    UI: { el: (id) => (id === "f-notes" ? { value } : null) },
    Validate: {
      fail: (message, id) => errors.push({ message, id }),
    },
  });
  vm.runInContext(extractFunction(inventorySource, "readProductNotes"), context);
  return { notes: context.readProductNotes(), errors };
}

function generatedSeedItems(source) {
  const generated = source.match(
    /const DEV_SEED_GENERATED_ITEMS = ([\s\S]*?);\s*const DEV_SEED_SHOE_ITEMS/,
  );
  assert.ok(generated, "Expected generated Development inventory");
  return vm.runInNewContext(generated[1], {
    DEV_SEED_PRODUCT_FAMILIES: extractSeedArray(
      source,
      "DEV_SEED_PRODUCT_FAMILIES",
    ),
    DEV_SEED_GAS_PRICES: extractSeedArray(source, "DEV_SEED_GAS_PRICES"),
  });
}

test("product notes default to an empty string and are trimmed", () => {
  assert.deepEqual(readProductNotes(undefined), { notes: "", errors: [] });
  assert.deepEqual(readProductNotes("  blue cotton shirt  "), {
    notes: "blue cotton shirt",
    errors: [],
  });
});

test("product notes accept up to 20 words and 150 characters", () => {
  const notes = Array(20).fill("item").join(" ");
  assert.equal(readProductNotes(notes).notes, notes);
  assert.equal(readProductNotes("x".repeat(150)).notes.length, 150);
});

test("product notes reject more than 20 words or 150 characters", () => {
  const tooManyWords = readProductNotes(Array(21).fill("item").join(" "));
  assert.equal(tooManyWords.notes, null);
  assert.match(tooManyWords.errors[0].message, /20 words/);

  const tooLong = readProductNotes("x".repeat(151));
  assert.equal(tooLong.notes, null);
  assert.match(tooLong.errors[0].message, /150 characters/);
});

test("development seed items include valid item descriptions", () => {
  for (const source of [appSource]) {
    const standard = extractSeedArray(source, "DEV_SEED_STANDARD_ITEMS");
    const generated = generatedSeedItems(source);
    const shoes = extractSeedArray(source, "DEV_SEED_SHOE_ITEMS");
    const items = [...standard, ...generated, ...shoes];

    assert.equal(standard.length, 30);
    assert.equal(generated.length, 320);
    assert.equal(shoes.length, 4);
    assert.equal(
      shoes.reduce((total, item) => total + item.sizes.length, 0),
      12,
    );
    const catalog = [...standard, ...generated];
    assert.equal(new Set(catalog.map((item) => item.code)).size, 350);
    assert.equal(new Set(catalog.map((item) => item.name)).size, 350);
    for (const item of items) {
      assert.ok(item.notes, `${item.code} should have a description`);
      assert.ok(
        item.notes.length <= 150,
        `${item.code} description is too long`,
      );
      assert.ok(
        item.notes.split(/\s+/).length <= 20,
        `${item.code} description has too many words`,
      );
    }
  }
});

test("Staging seed is small, separate, and marked for cloud data", () => {
  const standard = extractSeedArray(appSource, "STAGING_SEED_STANDARD_ITEMS");
  const shoes = extractSeedArray(appSource, "STAGING_SEED_SHOE_ITEMS");
  const development = extractSeedArray(appSource, "DEV_SEED_STANDARD_ITEMS");

  assert.equal(standard.length, 5);
  assert.equal(shoes.length, 1);
  assert.ok(standard.every((item) => item.code.startsWith("STG-")));
  assert.ok(shoes.every((item) => item.code.startsWith("STG-")));
  assert.ok(
    standard.every(
      (item) => !development.some((devItem) => devItem.code === item.code),
    ),
  );
  assert.match(appSource, /const seedNamePrefix = isStagingSeed \? "C-" : "L-"/);
  assert.match(appSource, /STAGING_SEED_WISHLIST_NAMES/);
  assert.doesNotMatch(appSource, /PERF-\d{4}|Performance Fixture/);
  assert.match(appSource, /DEV_SEED_GENERATED_ITEMS/);
});

test("development seed data is release-versioned and auto-updates", () => {
  assert.match(appSource, /const DEV_SEED_DATA_VERSION = "1\.7"/);
  assert.equal(
    JSON.parse(
      fs.readFileSync(path.join(__dirname, "..", "version.json"), "utf8"),
    ).seedDataVersion,
    "1.7",
  );
  assert.match(appSource, /const DEV_SEED_STATE_KEY = "dev_seed_state"/);
  assert.match(appSource, /async function _ensureDevSeedDataCurrent\(\)/);
  assert.match(appSource, /preservedSales/);
  assert.match(appSource, /preservedBusinessDays/);
  assert.match(appSource, /await _ensureDevSeedDataCurrent\(\)/);
  assert.match(appSource, /GE-RO-001/);
  assert.match(appSource, /CL-VAR-001/);
  assert.match(appSource, /const historyDays = isStagingSeed \? 6 : 365/);
  assert.match(appSource, /const businessDayHistoryDays = isStagingSeed \? 6 : 30/);
  assert.match(appSource, /Monthly stock restock/);
});

test("Development seed covers linked purchasing, customer and store workflows", () => {
  assert.match(appSource, /async function _seedDevelopmentRecords\(\)/);
  assert.match(appSource, /_saveSeedRecord\("supplier"/);
  assert.match(appSource, /_saveSeedRecord\("quotation"/);
  assert.match(appSource, /_saveSeedRecord\("held"/);
  assert.match(appSource, /_saveSeedRecord\("purchase"/);
  assert.match(appSource, /_saveSeedRecord\("store"/);
  assert.match(appSource, /_saveSeedRecord\("expense_category"/);
  assert.match(appSource, /await receiveInto\(/);
  assert.match(appSource, /reason: "supplier_return"/);
  assert.match(appSource, /reason: "transfer"/);
  assert.match(appSource, /moneyEntry\(ledgerType/);
  assert.match(appSource, /await _seedDevelopmentRecords\(\)/);
  assert.match(appSource, /_devSeedFixture/);
});

test("development inventory covers realistic quantity and item modes", () => {
  const standard = extractSeedArray(appSource, "DEV_SEED_STANDARD_ITEMS");
  const generated = generatedSeedItems(appSource);
  const shoes = extractSeedArray(appSource, "DEV_SEED_SHOE_ITEMS");
  const items = [...standard, ...generated, ...shoes];

  assert.ok(items.every((item) => item.buy >= 0 && item.sell > 0));
  assert.ok(items.every((item) => item.qty === undefined || item.qty <= 60));
  assert.ok(
    standard.some((item) => item.qty === 0) &&
      standard.some((item) => item.qty === 1) &&
      standard.some((item) => item.isRecord) &&
      standard.some((item) => item.hasVariants),
  );
  assert.ok(generated.some((item) => item.qty === 0));
  assert.ok(standard.some((item) => item.brand && item.minQty != null));
  assert.ok(standard.some((item) => item.expiryDays != null));
  const variants = standard.find((item) => item.hasVariants);
  assert.ok(variants.variants.some((variant) => variant.qty === 0));
  assert.match(appSource, /sizeGroup: variant\.size/);
  assert.ok(items.every((item) => !/test|fixture/i.test(item.name)));
});

test("development sales fixtures cover a year at 10 to 20 sales per day", () => {
  const context = vm.createContext({});
  vm.runInContext(extractFunction(appSource, "_seedSalesToday"), context);
  const dailyCounts = [];
  for (let dayOffset = 0; dayOffset < 365; dayOffset += 1) {
    for (let dayOfWeek = 0; dayOfWeek < 7; dayOfWeek += 1) {
      const count = context._seedSalesToday(dayOffset, dayOfWeek, false);
      assert.ok(count >= 10 && count <= 20);
      dailyCounts.push(count);
    }
  }
  assert.equal(Math.min(...dailyCounts), 10);
  assert.equal(Math.max(...dailyCounts), 20);
});

test("seeded sales and finance use all four business accounts", () => {
  const context = vm.createContext({});
  vm.runInContext(extractFunction(appSource, "_seedSalePayment"), context);
  const payment = [0, 1, 2, 3].map((saleSeq) =>
    context._seedSalePayment(saleSeq),
  );

  assert.deepEqual(
    payment.map((entry) => entry.moneyAccount),
    ["cash", "mpesa", "till", "bank"],
  );
  assert.ok(
    payment.every((entry) =>
      ["cash", "mpesa", "till"].includes(entry.paymentMethod),
    ),
  );
  assert.match(appSource, /account: f\.account \|\| "cash"/);
  assert.match(appSource, /Monthly stock restock paid from bank/);
  assert.match(appSource, /Monthly stock restock paid from till/);
});

test("development finance seeds three varied expenses for every seeded day", () => {
  const context = vm.createContext({});
  vm.runInContext(extractFunction(appSource, "_seedDailyExpenses"), context);
  let totalExpenses = 0;
  const categories = new Set();
  for (let dayOffset = 0; dayOffset <= 365; dayOffset += 1) {
    const expenses = context._seedDailyExpenses(dayOffset);
    assert.equal(expenses.length, 3);
    assert.ok(expenses.every((entry) => entry.amount > 0));
    assert.equal(new Set(expenses.map((entry) => entry.category)).size, 3);
    expenses.forEach((entry) => categories.add(entry.category));
    totalExpenses += expenses.length;
  }
  assert.equal(totalExpenses, 366 * 3);
  assert.ok(categories.size >= 5);
  assert.ok(
    Array.from({ length: 366 }, (_, dayOffset) =>
      context._seedDailyExpenses(dayOffset),
    )
      .flat()
      .some((entry) => entry.type === "wages"),
  );
  assert.match(appSource, /type: entry\.type \|\| "expense"/);
  assert.match(appSource, /for \(const entry of _seedDailyExpenses\(dayOffset\)\)/);
  assert.match(appSource, /expenseCategory: f\.expenseCategory/);
});

test("shoe size matching treats numeric strings and numbers as the same size", () => {
  for (const source of [inventoryUtilitiesSource]) {
    const context = vm.createContext({});
    vm.runInContext(
      [
        extractFunction(source, "normalizeShoeSizeValue"),
        extractFunction(source, "findShoeSizeRecord"),
      ].join("\n"),
      context,
    );
    const match = context.findShoeSizeRecord(
      [{ itemCode: "SH-1", size: "42", codeSize: "SH-1_42", qty: 3 }],
      42,
    );
    assert.ok(match);
    assert.equal(context.normalizeShoeSizeValue("042"), "42");
  }
});

test("item deletion closes the detail sheet and awaits inventory refresh", () => {
  const inventorySource = readModules("inventory");

  for (const [name, source] of [
    ["production inventory module", inventorySource],
  ]) {
    assert.match(source, /sheet\.classList\.remove\("active"\)/, name);
    assert.match(source, /await renderList\(\)/, name);
    assert.match(source, /await renderDashboard\(\)/, name);
    assert.match(source, /await renderSummary\(\)/, name);
    assert.match(source, /Item archived/, name);
  }
});

test("CRUD sheets and sales refreshes use null-safe closes and awaited refreshes", () => {
  const salesSources = [
    readModules("sales"),
    readModules("sales"),
  ];
  for (const source of salesSources) {
    assert.match(source, /async function refreshSalesAfterSave/);
    assert.match(source, /const sheet = document\.getElementById\("sale-detail-sheet"\)/);
  }

  const appSources = [
    planningSource,
    readModules(),
  ];
  for (const source of appSources) {
    assert.match(source, /await renderWishlistPage\(\)/);
  }
});
