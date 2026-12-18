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
  context.updateInventoryDuplicateIndicators([], 1);
  assert.equal(elements["inventory-tab-duplicates"].hidden, false);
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
      extractFunction(source, "_duplicateGroupFingerprint"),
      extractFunction(source, "_duplicateItemFingerprint"),
      extractFunction(source, "_duplicatePairReviewKey"),
      extractFunction(source, "_duplicateGroupHasPendingPairs"),
      extractFunction(source, "updateInventoryDuplicateIndicators"),
      extractFunction(source, "toggleDuplicateComparison"),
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

test("inventory list renders every filtered item without pagination", async () => {
  const source = fs.readFileSync(
    path.join(root, "Inventory", "inventory-items.js"),
    "utf8",
  );
  const items = Array.from({ length: 51 }, (_, index) => ({
    id: index + 1,
    code: `GEN-${index + 1}`,
    name: `General item ${index + 1}`,
    type: "General",
    createdAt: new Date(2026, 0, index + 1).toISOString(),
    qty: 2,
    buyPrice: 1,
    sellPrice: 2,
  }));
  items.push({
    id: 52,
    code: "SH-1",
    name: "Shoes",
    type: "Shoes",
    createdAt: new Date(2026, 0, 52).toISOString(),
    qty: 3,
    buyPrice: 2,
    sellPrice: 4,
  });
  const list = {
    innerHTML: "",
    style: {},
    querySelectorAll: () => [],
  };
  const context = vm.createContext({
    activeTrackingFilter: "all",
    activeTypeFilter: "General",
    allItems: [],
    dbAll: async (store) => (store === "items" ? items : []),
    document: {
      querySelector: () => null,
      querySelectorAll: (selector) =>
        selector === "[data-stocklist-items]" ? [list] : [],
    },
    displayStockQty: async (item) => item.qty,
    escapeHtml: (value) => String(value || ""),
    fmt: String,
    fmtN: String,
    getItemPhoto: () => "",
    getTypeObj: () => ({ emoji: "📦" }),
    itemMatchesTrackingFilter: () => true,
    itemMatchesTypeFilter: (item, filter) =>
      filter === "all" || item.type === filter,
    LOW_STOCK_LEVEL: 5,
    renderStockMonitorSummary() {},
    renderTypeChips() {},
    readableStockQty: async (size) => size.qty,
    UI: { el: () => null },
    updateHeader() {},
    _gscScore: () => 0,
  });
  vm.runInContext(
    `async ${extractFunction(source, "renderInventoryStockTable")}`,
    context,
  );

  await context.renderInventoryStockTable();

  assert.equal((list.innerHTML.match(/data-item-id="/g) || []).length, 51);
  assert.doesNotMatch(list.innerHTML, /inventory-pagination|Page\s+\d+\s+of/);
  assert.doesNotMatch(list.innerHTML, /SH-1/);
});
