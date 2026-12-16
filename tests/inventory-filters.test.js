const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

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
  path.join(root, "staging2", "app.js"),
]) {
  test(`tracking filter classifies inventory items in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = vm.createContext({});
    vm.runInContext(
      extractFunction(source, "itemMatchesTrackingFilter"),
      context,
    );

    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: true }, "record"),
      true,
    );
    assert.equal(
      context.itemMatchesTrackingFilter({ isRecord: undefined }, "record"),
      true,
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
  });

  test(`tracking filter controls render in ${path.relative(root, appPath)}`, () => {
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
      types: [],
      _sortTypes: () => 0,
    });
    vm.runInContext(extractFunction(source, "renderTypeChips"), context);
    context.renderTypeChips();

    assert.match(container.innerHTML, /Filter stock by tracking mode/);
    assert.match(container.innerHTML, /Record Only/);
    assert.match(container.innerHTML, /Track Stock/);
  });
}
