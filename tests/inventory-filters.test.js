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

  test(`inventory filter controls render in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const isStaging2 = path.relative(root, appPath).startsWith("staging2");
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

    if (isStaging2) {
      assert.match(container.innerHTML, /Filter stock by tracking mode/);
      assert.match(container.innerHTML, /Record Only/);
      assert.match(container.innerHTML, /Track Stock/);
    } else {
      assert.match(container.innerHTML, /Filter stock by category/);
      assert.match(container.innerHTML, /data-category-scroll="-1"/);
      assert.match(container.innerHTML, /data-category-scroll="1"/);
      assert.doesNotMatch(container.innerHTML, /Filter stock by tracking mode/);
    }
  });
}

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
