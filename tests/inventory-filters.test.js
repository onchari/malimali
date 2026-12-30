const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

const root = path.resolve(__dirname, "..");
const categorySource = readModules("inventory");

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

{
  test(`tracking filter classifies inventory items`, () => {
    const source = readModules("inventory");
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

  test(`inventory filter controls render`, () => {
    const source = readModules("inventory");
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
    assert.match(
      container.innerHTML,
      /data-type-filter="General"[^>]*>General<\/button>/,
    );
    assert.doesNotMatch(container.innerHTML, /⚠️|📦/);
    assert.doesNotMatch(container.innerHTML, /Filter stock by tracking mode/);
  });
}

test("category scroll arrows enable only when more categories exist that way", () => {
  const context = vm.createContext({});
  vm.runInContext(
    extractFunction(categorySource, "updateCategoryScrollButtons"),
    context,
  );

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
  const context = vm.createContext({});
  vm.runInContext(
    extractFunction(categorySource, "handleCategoryScrollClick"),
    context,
  );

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
  const source = readModules("inventory");
  assert.match(source, /chip\.dataset\.typeFilter === name/);
  assert.match(source, /scrollTo\(/);
  assert.match(source, /behavior:\s*"smooth"/);
});

