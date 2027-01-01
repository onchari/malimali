const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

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

function extractConstDeclaration(source, name) {
  const start = source.indexOf(`const ${name} =`);
  assert.notEqual(start, -1, `Expected constant ${name} to exist`);
  const openingBrace = source.indexOf("{", start);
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
      const end = source.indexOf(";", index);
      assert.notEqual(end, -1);
      return source.slice(start, end + 1);
    }
  }
  throw new Error(`Could not find the end of ${name}`);
}

function readFinanceSource() {
  return readModules("finance");
}

test("dashboard money cards show the requested current business figures in order", () => {
  const source = fs.readFileSync(path.join(root, "js", "reports", "dashboard.js"), "utf8");
  const tiles = [];
  const html = {};
  const context = vm.createContext({
    ACCOUNT_LOOK: {
      cash: ["money-bill-wave", "Cash at hand"],
      mpesa: ["mobile-screen", "M-Pesa"],
      till: ["cash-register", "Till"],
      bank: ["building-columns", "Bank"],
    },
    BUSINESS_LEDGER_ACCOUNTS: { cash: {}, mpesa: {}, till: {}, bank: {} },
    fmt: (value) => "KES " + value,
    setHtml: (id, value) => { html[id] = value; },
    statTile: (tile) => {
      tiles.push(JSON.parse(JSON.stringify(tile)));
      return tile.label;
    },
  });
  vm.runInContext(extractFunction(source, "renderMoney"), context);
  context.renderMoney({
    currentBalance: 100,
    netBusinessPosition: 12500,
    stockValue: 4200,
    unknownStockCostCount: 0,
    customerReceivables: 1800,
    sides: { has: 14000, difference: 0 },
    accountBalances: { cash: 50, mpesa: 25, till: 25, bank: 100 },
  }, 0);
  assert.deepEqual(tiles.slice(0, 5).map((tile) => tile.label), [
    "Business Worth",
    "Stock worth",
    "Available funds",
    "Debts owed to us",
    "Assets worth",
  ]);
  const worth = tiles[0];
  assert.equal(worth.value, "KES 12500");
  assert.equal(worth.ledgerBalanced, true);
  assert.match(worth.note, /estimate/i);
  assert.match(worth.note, /not profit/i);
  assert.equal(tiles[1].value, "KES 4200");
  assert.equal(tiles[1].target, "stockValue");
  assert.equal(tiles[2].value, "KES 100");
  assert.equal(tiles[3].value, "KES 1800");
  assert.equal(tiles[3].target, "customers");
  assert.equal(tiles[4].value, "KES 14000");
  assert.match(html["dash-money"], /Business Worth/);
  assert.match(html["dash-accounts"], /Cash at hand/);
  assert.doesNotMatch(html["dash-money"], /Cash at hand/);

  tiles.length = 0;
  context.renderMoney({
    currentBalance: 100,
    netBusinessPosition: 12500,
    stockValue: 4200,
    unknownStockCostCount: 0,
    customerReceivables: 1800,
    sides: { has: 14000, difference: 25 },
    accountBalances: { cash: 50, mpesa: 25, till: 25, bank: 100 },
  }, 0);
  assert.equal(tiles[0].ledgerBalanced, false);
});

test("Business Worth shows a right-aligned, accessible ledger balance status", () => {
  const source = fs.readFileSync(path.join(root, "js", "reports", "dashboard.js"), "utf8");
  const context = vm.createContext({ escapeHtml: (value) => String(value) });
  vm.runInContext(extractFunction(source, "statTile"), context);
  const balanced = context.statTile({ icon: "scale-balanced", label: "Business Worth", value: "KES 100", ledgerBalanced: true });
  const unbalanced = context.statTile({ icon: "scale-balanced", label: "Business Worth", value: "KES 100", ledgerBalanced: false });
  assert.match(balanced, /stat-ledger-status is-balanced" role="img" aria-label="Ledger balanced"/);
  assert.match(balanced, /fa-circle-check/);
  assert.match(unbalanced, /stat-ledger-status is-unbalanced" role="img" aria-label="Ledger not balanced"/);
  assert.match(unbalanced, /fa-circle-xmark/);
  assert.match(fs.readFileSync(path.join(root, "styles", "screens.css"), "utf8"), /\.stat-ledger-status \{ margin-inline-start: auto;/);
});

test("dashboard shows the percentage of products set to Track Stock", () => {
  const source = fs.readFileSync(path.join(root, "js", "reports", "dashboard.js"), "utf8");
  const html = {};
  const context = vm.createContext({
    fmtN: String,
    setHtml: (id, value) => { html[id] = value; },
    statTile: ({ label }) => label,
  });
  vm.runInContext(extractFunction(source, "renderStock"), context);
  context.renderStock({ items: [{}, { isRecord: true }, {}], low: [], out: [], sizesOut: 0 }, 0);
  assert.match(html["dash-stock-tracking"], /67% tracked/);
  assert.match(html["dash-stock-tracking"], /2 of 3 products set to Track Stock/);

  context.renderStock({ items: [{ isRecord: true }], low: [], out: [], sizesOut: 0 }, 0);
  assert.match(html["dash-stock-tracking"], /0% tracked/);
  context.renderStock({ items: [], low: [], out: [], sizesOut: 0 }, 0);
  assert.match(html["dash-stock-tracking"], /0% tracked/);
});

test("dashboard recommendations are actionable and only show relevant exceptions", () => {
  const source = fs.readFileSync(path.join(root, "js", "reports", "dashboard.js"), "utf8");
  const context = vm.createContext({ fmtN: String });
  vm.runInContext(extractFunction(source, "dashboardAlerts"), context);
  const alerts = context.dashboardAlerts(
    { out: [{}, {}], low: [{}], sizesOut: 2 },
    { unknownStockCostCount: 7 },
    { status: "CLOSED" },
    { connected: true, state: "pending", title: "Syncing", detail: "3 changes waiting" },
  );
  assert.deepEqual(
    Array.from(alerts, (alert) => [alert.title, alert.action]),
    [
      ["Syncing", "openSyncPanel()"],
      ["Business day is closed", "goDashNav('finances')"],
      ["2 products out of stock", "goDashNav('alerts')"],
      ["1 product low on stock", "goDashNav('alerts')"],
      ["7 pieces have no buying cost", "goDashNav('stockValue')"],
    ],
  );
  assert.deepEqual(
    Array.from(
      context.dashboardAlerts(
        { out: [], low: [], sizesOut: 0 },
        { unknownStockCostCount: 0 },
        { status: "OPEN" },
        { connected: false, state: "local-only" },
      ),
    ),
    [],
  );
});

test("dashboard profit compares with the previous period only when known", () => {
  const source = fs.readFileSync(path.join(root, "js", "reports", "dashboard.js"), "utf8");
  const context = vm.createContext({ _dashPeriod: "month", fmt: (amount) => "KES " + amount });
  vm.runInContext(extractFunction(source, "profitTrend"), context);
  const profit = { afterCosts: 1450 };
  const previous = { afterCosts: 1000 };
  assert.equal(context.profitTrend(profit, previous, 0, 0, 4), "Up KES 450 after costs vs previous period");
  assert.equal(context.profitTrend(profit, previous, 1, 0, 4), "");
  assert.equal(context.profitTrend(profit, previous, 0, 0, 0), "");
  context._dashPeriod = "all";
  assert.equal(context.profitTrend(profit, previous, 0, 0, 4), "");
});

test("dashboard labels current money, scopes the period, groups account balances, and separates the business day", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /Sales, profit and best sellers use today\./);
  assert.match(html, /<summary>Account balances/);
  assert.match(html, /<summary>About these figures/);
  assert.match(html, /id="dash-alerts-section"/);
  assert.match(html, /<h2 class="sec-label dash-section-heading"><span>Stock<\/span><span id="dash-stock-tracking"><\/span><\/h2>[\s\S]*?<h2 class="sec-label">Business day<\/h2>/);
});

function loadLedgerModel(source) {
  const historySource = readModules("sales");
  const financeSource = readFinanceSource();
  const context = vm.createContext({});
  context.fmtN = (value) => String(value);
  vm.runInContext(
    [
      extractFunction(historySource, "_historyDateOffset"),
      extractFunction(historySource, "_weekStartDate"),
      extractFunction(historySource, "_historyFilterRange"),
      extractFunction(historySource, "_historySaleDate"),
      extractFunction(historySource, "_saleMatchesHistoryRange"),
      extractConstDeclaration(financeSource, "BUSINESS_LEDGER_ACCOUNTS"),
      'const BUSINESS_MONEY_POOL_ACCOUNTS = new Set(["cash", "mpesa", "till"]);',
      extractConstDeclaration(financeSource, "BUSINESS_LEDGER_LABELS"),
      extractConstDeclaration(financeSource, "BUSINESS_LEDGER_CARD_INFO"),
      extractFunction(financeSource, "businessLedgerEffects"),
      extractFunction(source, "_businessDaySalesTotals"),
      extractFunction(financeSource, "businessLedgerPoolEffect"),
      extractFunction(financeSource, "businessLedgerAccountEffect"),
      extractFunction(financeSource, "businessLedgerAccountBalance"),
      extractFunction(financeSource, "businessLedgerBalanceAnchors"),
      extractFunction(financeSource, "businessLedgerLatestBalanceAnchor"),
      extractFunction(financeSource, "businessLedgerAvailableFunds"),
      extractFunction(financeSource, "businessLedgerStockPurchaseSummary"),
      extractFunction(financeSource, "businessLedgerFilters"),
      extractFunction(financeSource, "businessLedgerEntryMatchesDirection"),
      extractFunction(financeSource, "businessLedgerEntryMatchesPoolDirection"),
      extractFunction(financeSource, "businessLedgerEntryMatchesRange"),
      extractFunction(financeSource, "businessLedgerDateParts"),
      extractFunction(financeSource, "businessLedgerCashMovementsForDay"),
      extractFunction(financeSource, "businessLedgerCashMovementTotals"),
      extractFunction(financeSource, "businessLedgerSummaryForFilters"),
      "async " + extractFunction(financeSource, "_businessLedgerTotalsForDay"),
      "async " + extractFunction(financeSource, "_businessLedgerCashFlowsForDay"),
      extractFunction(financeSource, "showBusinessLedgerCardInfo"),
      extractFunction(financeSource, "businessLedgerCardEntryRows"),
      "async " + extractFunction(financeSource, "showBusinessLedgerCardEntries"),
      extractFunction(financeSource, "bindBusinessLedgerSummaryActions"),
      extractFunction(financeSource, "normalizeBusinessLedgerAccount"),
      extractFunction(financeSource, "businessLedgerRecordedValue"),
      extractFunction(financeSource, "businessLedgerStockValue"),
      extractFunction(financeSource, "businessLedgerStockRetailValue"),
      extractFunction(financeSource, "buildBusinessLedgerData"),
      "async " + extractFunction(financeSource, "_computeFinanceMovement"),
    ].join("\n"),
    context,
  );
  return context;
}

{
  test(`Finances mounts the hidden cash flow form below the date financial summary`, () => {
    const source = readModules();
    const html = fs.readFileSync(
      path.join(root, "index.html"),
      "utf8",
    );
    const makeNode = (children) => {
      const node = {
        children: children || [],
        classList: { add() {}, remove() {} },
        appendChild(child) {
          if (child.parentNode) {
            const previousIndex = child.parentNode.children.indexOf(child);
            if (previousIndex >= 0)
              child.parentNode.children.splice(previousIndex, 1);
          }
          this.children.push(child);
          child.parentNode = this;
        },
        insertBefore(child, before) {
          if (child.parentNode) {
            const previousIndex = child.parentNode.children.indexOf(child);
            if (previousIndex >= 0)
              child.parentNode.children.splice(previousIndex, 1);
          }
          const index = this.children.indexOf(before);
          this.children.splice(index < 0 ? this.children.length : index, 0, child);
          child.parentNode = this;
        },
      };
      node.children.forEach((child) => {
        child.parentNode = node;
      });
      return node;
    };
    const formSlot = makeNode([]);
    const summary = makeNode([formSlot]);
    const dayStepOpen = {};
    const reconciledSection = {};
    const entryPanel = {};
    const dayPage = makeNode([summary, dayStepOpen, reconciledSection]);
    const ledgerPage = makeNode([entryPanel]);
    const financesSlot = makeNode([]);
    const elements = {
      "ops-finances-slot": financesSlot,
      "page-day": dayPage,
      "page-business-ledger": ledgerPage,
      "ledger-entry-panel": entryPanel,
      "day-cash-flow-form-slot": formSlot,
      "day-step-open": dayStepOpen,
      "day-step-reconciled": reconciledSection,
    };
    const rendered = [];
    const context = vm.createContext({
      _operationsMounted: false,
      document: { getElementById: (id) => elements[id] || null },
      updateDayLiveStats: () => rendered.push("day"),
      renderDaySessionsList: () => {},
      renderDayState: () => {},
      renderBusinessLedger: () => rendered.push("ledger"),
      saveLastView() {},
    });
    vm.runInContext(
      [
        extractFunction(source, "mountOperationsPage"),
        extractFunction(source, "showOperationsTab"),
      ].join("\n"),
      context,
    );

    context.showOperationsTab();

    assert.deepEqual(financesSlot.children, [ledgerPage, dayPage]);
    assert.deepEqual(dayPage.children, [summary, dayStepOpen, reconciledSection]);
    assert.deepEqual(summary.children, [formSlot]);
    assert.deepEqual(formSlot.children, [entryPanel]);
    assert.equal(entryPanel.parentNode, formSlot);
    assert.deepEqual(rendered, ["day", "ledger"]);
    assert.match(html, /<h1 class="page-title">Finances<\/h1>/);
    assert.match(html, /id="ops-finances-slot"/);
    assert.ok(
      html.indexOf('id="ledger-summary-grid"') <
        html.indexOf('id="page-day"'),
    );
    assert.doesNotMatch(html, /class="ops-tabs"/);
  });

  test(`ledger add action opens the entry form`, () => {
    const source = readModules();
    const panel = { hidden: true, closest: () => null };
    const field = {
      focused: false,
      scrolled: false,
      focus() {
        this.focused = true;
      },
      scrollIntoView() {
        this.scrolled = true;
      },
    };
    const context = vm.createContext({
      document: {
        getElementById(id) {
          return id === "ledger-entry-panel"
            ? panel
            : id === "ledger-type"
              ? field
              : null;
        },
      },
      toast() {},
    });
    vm.runInContext(
      extractFunction(readFinanceSource(), "openBusinessLedgerForm"),
      context,
    );

    context.openBusinessLedgerForm();

    assert.equal(panel.hidden, false);
    assert.equal(field.focused, true);
    assert.equal(field.scrolled, true);
  });

  test(`ledger form offers a date and transaction notes`, () => {
    const html = fs.readFileSync(
      path.join(root, "index.html"),
      "utf8",
    );
    const app = readModules();
    const finance = readFinanceSource();
    assert.match(html, /<textarea[\s\S]*?id="ledger-desc"/);
    assert.match(html, /Notes/);
    assert.match(html, /id="ledger-date"/);
    assert.match(html, /Cash flow type \*/);
    assert.doesNotMatch(html, /Accounting treatment|Notes \/ description/);
    assert.doesNotMatch(
      html,
      /Sales, credit payments, and inventory restocks are linked from their modules/,
    );
    assert.doesNotMatch(html, /id="ledger-party"|id="ledger-reference"/);
    assert.doesNotMatch(html, /Supplier \/ customer \/ reference|Receipt \/ reference number/);
    assert.match(html, /id="ops-finances-slot"/);
    assert.match(html, /class="[^"]*day-ledger-entry-panel/);
    assert.doesNotMatch(html, /Add Record|Record another business transaction/);
    assert.doesNotMatch(html, /class="ops-tabs"/);
    assert.doesNotMatch(html, /ops-tab-finance|page-finance|saveFinanceEntry/);
    assert.doesNotMatch(
      app,
      /renderFinancePage|saveFinanceEntry|reconcileFinances|deleteFinanceEntry|filterFinance/,
    );
    assert.match(html, /id="ledger-period-filter"[\s\S]*?data-change="changeBusinessLedgerPeriod/);
    assert.match(html, /id="ledger-custom-from"[\s\S]*?data-change="changeBusinessLedgerCustomRange/);
    assert.match(html, /id="ledger-custom-to"[\s\S]*?data-change="changeBusinessLedgerCustomRange/);
  });

}

// The test expects a full download first, but the app runs an incremental one.
test("Production bulk conversion preserves stock and historical sale modes", async () => {
  const source = readModules("sync");
  const stores = {
    items: [
      { id: 1, isRecord: false, qty: 8, qtyCache: 8 },
      { id: 2, isRecord: false, isShoe: true, qty: 12, qtyCache: 12 },
      { id: 3, isRecord: true, qty: 4, qtyCache: 4 },
    ],
    sales: [
      { id: 11, itemId: 1, qty: 1 },
      { id: 12, itemId: 2, qty: 1, isRecord: false },
      { id: 13, itemId: 999, qty: 1 },
    ],
    shoe_sizes: [{ id: 21, itemId: 2, size: 42, qty: 6 }],
  };
  let pushCount = 0;
  let pullOptions = null;
  const messages = [];
  const context = vm.createContext({
    currentUser: { role: "super", username: "onchari" },
    location: { hostname: "onchari.github.io" },
    navigator: { onLine: true },
    fbReady: true,
    fbDb: {},
    getFirebaseEnv: () => "production",
    askYesNo: () => true,
    toast: (message) => messages.push(message),
    _overlay: { show() {}, hide() {} },
    forcePushToFirebase: async () => {
      pushCount += 1;
    },
    pullFromFirebase: async (_silent, options) => {
      pullOptions = options;
    },
    dbAll: async (store) => stores[store] || [],
    dbPut: async (store, record) => {
      const index = stores[store].findIndex((entry) => entry.id === record.id);
      stores[store][index] = record;
    },
    enrichShoeItems: async () => {},
    renderList() {},
    renderDashboard() {},
    updateHeader() {},
    console: { error() {} },
  });
  vm.runInContext(
    "async " + extractFunction(source, "setAllProductionItemsUntracked"),
    context,
  );

  await context.setAllProductionItemsUntracked();

  assert.equal(pullOptions.full, true);
  assert.equal(pushCount, 2);
  assert.equal(stores.items[0].isRecord, true);
  assert.equal(stores.items[0].qty, 8);
  assert.equal(stores.items[0].qtyCache, 8);
  assert.equal(stores.items[1].isRecord, true);
  assert.equal(stores.items[1].qty, 12);
  assert.deepEqual(stores.shoe_sizes, [{ id: 21, itemId: 2, size: 42, qty: 6 }]);
  assert.equal(stores.sales[0].isRecord, false);
  assert.equal(stores.sales[1].isRecord, false);
  assert.equal(stores.sales[2].isRecord, undefined);
  assert.match(messages[0], /2 items set to Record Only/);
});

test("Production bulk conversion cannot run from local Development", async () => {
  const source = readModules("sync");
  let pushCount = 0;
  const messages = [];
  const context = vm.createContext({
    currentUser: { role: "super", username: "onchari" },
    location: { hostname: "127.0.0.1" },
    navigator: { onLine: true },
    getFirebaseEnv: () => "development",
    toast: (message) => messages.push(message),
    forcePushToFirebase: async () => {
      pushCount += 1;
    },
    console: { error() {} },
  });
  vm.runInContext(
    "async " + extractFunction(source, "setAllProductionItemsUntracked"),
    context,
  );

  await context.setAllProductionItemsUntracked();

  assert.equal(pushCount, 0);
  assert.match(messages[0], /only in the Production deployment/);
});

test("Business Fund Pool draws from the ordered accounts and reports any shortfall", () => {
  const source = readFinanceSource();
  const drawOrder = source.match(/const BUSINESS_FUND_DRAW_ORDER = ([^;]+);/);
  assert.ok(drawOrder);
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
  });
  vm.runInContext(
    "const BUSINESS_FUND_DRAW_ORDER = " + drawOrder[1] + ";\n" +
      extractFunction(source, "allocateBusinessFundPool"),
    context,
  );
  const full = context.allocateBusinessFundPool(180, {
    bank: 100,
    mpesa: 50,
    till: 40,
    cash: 20,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(full)), {
    allocations: [
      { account: "bank", amount: 100 },
      { account: "mpesa", amount: 50 },
      { account: "till", amount: 30 },
    ],
    shortfall: 0,
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        context.allocateBusinessFundPool(220, {
          bank: 100,
          mpesa: 50,
          till: 40,
          cash: 20,
        }),
      ),
    ),
    {
      allocations: [
        { account: "bank", amount: 100 },
        { account: "mpesa", amount: 50 },
        { account: "till", amount: 40 },
        { account: "cash", amount: 20 },
      ],
      shortfall: 10,
    },
  );
});

test("outflows use the pool order even when the selected account can cover them", async () => {
  const source = readFinanceSource();
  const drawOrder = source.match(/const BUSINESS_FUND_DRAW_ORDER = ([^;]+);/);
  assert.ok(drawOrder);
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
    fmt: (value) => String(value),
    BUSINESS_LEDGER_ACCOUNTS: { cash: "Cash", bank: "Bank" },
    loadBooks: async () => ({
      accountBalances: { bank: 25, mpesa: 25, till: 25, cash: 100 },
    }),
    accountHolds: async () => 100,
    askYesNo: async () => true,
  });
  vm.runInContext(
    "const BUSINESS_FUND_DRAW_ORDER = " + drawOrder[1] + ";\n" +
      extractFunction(source, "allocateBusinessFundPool") +
      "\n" +
      "async " + extractFunction(source, "enoughMoney"),
    context,
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(await context.enoughMoney("cash", 60))),
    {
      account: "cash",
      amount: 60,
      pool: true,
      allocations: [
        { account: "bank", amount: 25 },
        { account: "mpesa", amount: 25 },
        { account: "till", amount: 10 },
      ],
      poolBalance: 175,
      shortfall: 0,
      maxShortfall: 0,
    },
  );
});

test("a confirmed pool allocation is rebuilt from current account balances", () => {
  const source = readFinanceSource();
  const drawOrder = source.match(/const BUSINESS_FUND_DRAW_ORDER = ([^;]+);/);
  assert.ok(drawOrder);
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
  });
  vm.runInContext(
    "const BUSINESS_FUND_DRAW_ORDER = " + drawOrder[1] + ";\n" +
      extractFunction(source, "allocateBusinessFundPool") +
      "\n" +
      extractFunction(source, "refreshBusinessFundAllocation"),
    context,
  );
  const funding = {
    account: "cash",
    amount: 80,
    pool: true,
    allocations: [{ account: "bank", amount: 80 }],
    maxShortfall: 0,
  };
  context.refreshBusinessFundAllocation(funding, { bank: 20, mpesa: 100, till: 0, cash: 0 });
  assert.deepEqual(JSON.parse(JSON.stringify(funding.allocations)), [
    { account: "bank", amount: 20 },
    { account: "mpesa", amount: 60 },
  ]);
});

test("a pool balance change beyond the approved shortfall stops the transaction", () => {
  const source = readFinanceSource();
  const drawOrder = source.match(/const BUSINESS_FUND_DRAW_ORDER = ([^;]+);/);
  assert.ok(drawOrder);
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
  });
  vm.runInContext(
    "const BUSINESS_FUND_DRAW_ORDER = " + drawOrder[1] + ";\n" +
      extractFunction(source, "allocateBusinessFundPool") +
      "\n" +
      extractFunction(source, "refreshBusinessFundAllocation"),
    context,
  );
  assert.throws(
    () =>
      context.refreshBusinessFundAllocation(
        { account: "cash", amount: 100, pool: true, allocations: [], maxShortfall: 10 },
        { bank: 30, mpesa: 30, till: 20, cash: 0 },
      ),
    /balances changed while saving/i,
  );
});

test("the spend check and account-balance reads share one write transaction", async () => {
  const source = readFinanceSource();
  const drawOrder = source.match(/const BUSINESS_FUND_DRAW_ORDER = ([^;]+);/);
  assert.ok(drawOrder);
  const currentBalances = { bank: 25, mpesa: 100, till: 0, cash: 0 };
  let transactionStores = [];
  let saved = false;
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
    buildBusinessLedgerData: () => ({ accountBalances: currentBalances }),
    commit: async (stores, work) => {
      transactionStores = stores;
      return work({ all: async () => [] });
    },
  });
  vm.runInContext(
    "const BUSINESS_FUND_DRAW_ORDER = " + drawOrder[1] + ";\n" +
      'const BALANCE_STORES = ["finances", "sales", "customer_txns", "business_days", "app_settings"];\n' +
      extractFunction(source, "allocateBusinessFundPool") +
      "\n" +
      extractFunction(source, "refreshBusinessFundAllocation") +
      "\n" +
      extractFunction(source, "commitWithBusinessFunds"),
    context,
  );
  const funding = {
    account: "cash",
    amount: 80,
    pool: true,
    allocations: [{ account: "bank", amount: 80 }],
    maxShortfall: 0,
  };
  await context.commitWithBusinessFunds(["finances"], funding, () => {
    saved = true;
    return true;
  });
  assert.equal(saved, true);
  assert.deepEqual([...new Set(transactionStores)].sort(), [
    "app_settings",
    "business_days",
    "customer_txns",
    "finances",
    "sales",
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(funding.allocations)), [
    { account: "bank", amount: 25 },
    { account: "mpesa", amount: 55 },
  ]);
});

test("import allocation splits are consumed once across consecutive rows", () => {
  const source = readFinanceSource();
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
  });
  vm.runInContext(extractFunction(source, "takeBusinessFundAllocations"), context);
  const first = context.takeBusinessFundAllocations(
    [
      { account: "bank", amount: 100 },
      { account: "mpesa", amount: 50 },
    ],
    70,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(first)), {
    allocations: [{ account: "bank", amount: 70 }],
    remaining: [
      { account: "bank", amount: 30 },
      { account: "mpesa", amount: 50 },
    ],
    shortfall: 0,
  });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        context.takeBusinessFundAllocations(first.remaining, 50),
      ),
    ),
    {
      allocations: [
        { account: "bank", amount: 30 },
        { account: "mpesa", amount: 20 },
      ],
      remaining: [{ account: "mpesa", amount: 30 }],
      shortfall: 0,
    },
  );
  const shortage = context.takeBusinessFundAllocations(
    [
      { account: "bank", amount: 30, shortfall: 20 },
      { account: "mpesa", amount: 70 },
    ],
    40,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(shortage)), {
    allocations: [
      { account: "bank", amount: 30, shortfall: 20 },
      { account: "mpesa", amount: 10 },
    ],
    remaining: [{ account: "mpesa", amount: 60 }],
    shortfall: 20,
  });
});

test("pooled ledger payments preserve each account's balance and Available Funds share", () => {
  const source = readFinanceSource();
  const context = vm.createContext({
    money: (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100,
  });
  vm.runInContext(
    [
      'const BUSINESS_MONEY_POOL_ACCOUNTS = new Set(["cash", "mpesa", "till"]);',
      "const accountNames = new Map();",
      extractFunction(source, "accountNamed"),
      extractFunction(source, "normalizeBusinessLedgerAccount"),
      extractFunction(source, "businessLedgerPoolEffect"),
      extractFunction(source, "businessLedgerAccountEffect"),
    ].join("\n"),
    context,
  );
  const entry = {
    ledgerType: "expense",
    cashEffect: -35,
    account: "cash",
    accountAllocations: [
      { account: "bank", amount: 20 },
      { account: "mpesa", amount: 10 },
      { account: "till", amount: 5 },
    ],
  };
  assert.equal(context.businessLedgerPoolEffect(entry), -15);
  assert.equal(context.businessLedgerAccountEffect(entry, "bank"), -20);
  assert.equal(context.businessLedgerAccountEffect(entry, "mpesa"), -10);
  assert.equal(context.businessLedgerAccountEffect(entry, "till"), -5);
  assert.equal(context.businessLedgerAccountEffect(entry, "cash"), 0);
});

test("a new business day records its opening time and stock value once", async () => {
  const source = readModules("day");
  const days = [];
  const context = vm.createContext({
    dbAll: async (store) =>
      ({
        items: [{ qty: 4, buyPrice: 50 }],
        shoe_sizes: [],
        business_days: days,
      })[store],
    dbAdd: async (_store, day) => days.push({ ...day, id: days.length + 1 }),
    dbGet: async (_store, id) => days[id - 1],
    loadBooks: async () => ({ stockValue: 200, unknownStockCostCount: 1, items: [], sizes: [] }),
    businessLedgerStockRetailValue: () => 320,
    console: { error() {} },
  });
  vm.runInContext(
    ["_openingStockSnapshot", "getBusinessDay", "createDayRecord"]
      .map((name) => "async " + extractFunction(source, name))
      .join("\n"),
    context,
  );

  const day = await context.createDayRecord("2026-12-26");
  assert.equal(day.status, "OPEN");
  assert.equal(day.openingStockCost, 200);
  assert.equal(day.openingStockUnknownCostCount, 1);
  assert.equal(day.openingStockRetail, 320);
  assert.ok(day.opened_at && day.opened_at === day.openedAt);

  await context.createDayRecord("2026-12-26");
  assert.equal(days.length, 1);

  context.loadBooks = () => {
    throw new Error("bad record");
  };
  const next = await context.createDayRecord("2026-12-27");
  assert.equal(next.status, "OPEN");
  assert.equal(next.openingStockCost, undefined);
});
