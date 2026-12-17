const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appSource = fs.readFileSync(
  path.join(__dirname, "..", "app.js"),
  "utf8",
);
const staging2AppSource = fs.readFileSync(
  path.join(__dirname, "..", "staging2", "app.js"),
  "utf8",
);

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
  for (const source of [appSource, staging2AppSource]) {
    const standard = extractSeedArray(source, "DEV_SEED_STANDARD_ITEMS");
    const shoes = extractSeedArray(source, "DEV_SEED_SHOE_ITEMS");
    const items = [...standard, ...shoes];

    assert.equal(standard.length, 28);
    assert.equal(shoes.length, 4);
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

test("item deletion closes the detail sheet and awaits inventory refresh", () => {
  const stagingSource = fs.readFileSync(
    path.join(__dirname, "..", "staging", "app.js"),
    "utf8",
  );
  const inventorySource = fs.readFileSync(
    path.join(__dirname, "..", "Inventory", "inventory-items.js"),
    "utf8",
  );

  for (const [name, source] of [
    ["production", appSource],
    ["staging", stagingSource],
    ["staging2", staging2AppSource],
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
    fs.readFileSync(path.join(__dirname, "..", "staging", "Sales", "sales.js"), "utf8"),
    fs.readFileSync(path.join(__dirname, "..", "staging2", "Sales", "sales.js"), "utf8"),
  ];
  for (const source of salesSources) {
    assert.match(source, /async function refreshSalesAfterSave/);
    assert.match(source, /const sheet = document\.getElementById\("sale-detail-sheet"\)/);
  }

  const appSources = [
    appSource,
    fs.readFileSync(path.join(__dirname, "..", "staging", "app.js"), "utf8"),
    fs.readFileSync(path.join(__dirname, "..", "staging2", "app.js"), "utf8"),
  ];
  for (const source of appSources) {
    assert.match(source, /await renderWishlistPage\(\)/);
    assert.match(source, /Item deleted successfully/);
  }
});
