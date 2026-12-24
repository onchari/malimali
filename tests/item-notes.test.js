const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appSource = fs.readFileSync(
  path.join(__dirname, "..", "app.js"),
  "utf8",
);
const databaseSource = fs.readFileSync(
  path.join(__dirname, "..", "core", "database.js"),
  "utf8",
);
const root = path.join(__dirname, "..");
const stagingRoot = path.join(root, "staging");
const hasStagingBuild = fs.existsSync(stagingRoot);
function readStagingOrRoot(relativePath) {
  return fs.readFileSync(
    path.join(hasStagingBuild ? stagingRoot : root, relativePath),
    "utf8",
  );
}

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
  vm.runInContext(extractFunction(appSource, "readProductNotes"), context);
  return { notes: context.readProductNotes(), errors };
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
    const shoes = extractSeedArray(source, "DEV_SEED_SHOE_ITEMS");
    const items = [...standard, ...shoes];

    assert.equal(standard.length, 31);
    assert.equal(shoes.length, 4);
    assert.equal(
      standard.filter((item) => item.code === "CL-001").length,
      2,
      "CL-001 intentionally has a duplicate seed record for Inventory review",
    );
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

test("development seed includes 100+ Duplicate Manager fixture items", () => {
  assert.match(
    appSource,
    /Duplicate Manager fixtures \(120 products \+ 30 unlinked sales\)/,
  );
  assert.match(appSource, /for \(let pair = 1; pair <= 60; pair \+= 1\)/);
  assert.match(appSource, /for \(let index = 1; index <= 30; index \+= 1\)/);
  assert.match(appSource, /_unresolvedRefs/);
});

test("development seed data is release-versioned and auto-updates", () => {
  assert.match(databaseSource, /const DEV_SEED_DATA_VERSION = "1\.4"/);
  const releaseMetadata = JSON.parse(
    fs.readFileSync(path.join(root, "version.json"), "utf8"),
  );
  assert.equal(releaseMetadata.seedDataVersion, "1.4");
  assert.match(databaseSource, /const DEV_SEED_STATE_KEY = "dev_seed_state"/);
  assert.match(appSource, /async function _ensureDevSeedDataCurrent\(\)/);
  assert.match(appSource, /preservedSales/);
  assert.match(appSource, /preservedBusinessDays/);
  assert.match(
    appSource + databaseSource,
    /await _ensureDevSeedDataCurrent\(\)/,
  );
  assert.match(appSource, /GE-RO-001/);
  assert.match(appSource, /CL-VAR-001/);
  assert.match(appSource, /index <= 300/);
  assert.doesNotMatch(appSource, /Seed gift voucher \/ card sale/);
});

test("production app version matches the published release metadata", () => {
  const appVersion = databaseSource.match(/const APP_VERSION = "([^"]+)"/);
  assert.ok(appVersion, "core/database.js declares APP_VERSION");
  const releaseMetadata = JSON.parse(
    fs.readFileSync(path.join(root, "version.json"), "utf8"),
  );
  assert.equal(releaseMetadata.version, appVersion[1]);
});

test("shoe size matching treats numeric strings and numbers as the same size", () => {
  const stagingSource = readStagingOrRoot("app.js");
  for (const source of [appSource, stagingSource]) {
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
  const stagingSource = readStagingOrRoot("app.js");
  const inventorySource = fs.readFileSync(
    path.join(__dirname, "..", "Inventory", "inventory-items.js"),
    "utf8",
  );

  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingSource],
    ["inventory script", inventorySource],
  ]) {
    assert.match(source, /sheet\.classList\.remove\("active"\)/, name);
    assert.match(source, /await renderList\(\)/, name);
    assert.match(source, /await renderDashboard\(\)/, name);
    assert.match(source, /await renderSummary\(\)/, name);
    assert.match(source, /Item deleted successfully/, name);
  }
});

test("CRUD sheets and sales refreshes use null-safe closes and awaited refreshes", () => {
  const salesSources = [
    fs.readFileSync(path.join(__dirname, "..", "Sales", "sales.js"), "utf8"),
    readStagingOrRoot(path.join("Sales", "sales.js")),
  ];
  for (const source of salesSources) {
    assert.match(source, /async function refreshSalesAfterSave/);
    assert.match(source, /const sheet = document\.getElementById\("sale-detail-sheet"\)/);
  }

  const appSources = [
    appSource,
    readStagingOrRoot("app.js"),
  ];
  for (const source of appSources) {
    assert.match(source, /await renderWishlistPage\(\)/);
    assert.match(source, /Item deleted successfully/);
  }
});

test("sale void rejects missing quantities instead of restoring a default", () => {
  const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
  assert.match(
    appSource,
    /sale\.qty == null \|\| sale\.qty === ""[\s\S]*recorded quantity is missing/,
  );
  assert.doesNotMatch(appSource, /restoreQty = Number\(sale\.qty == null \? 1 : sale\.qty\)/);
});
