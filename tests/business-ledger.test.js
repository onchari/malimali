const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const stockLedgerSource = fs.readFileSync(
  path.join(root, "Inventory", "stock-ledger.js"),
  "utf8",
);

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

function loadLedgerModel(source) {
  const historySource = fs.readFileSync(
    path.join(root, "Sales", "sales.js"),
    "utf8",
  );
  const context = vm.createContext({});
  context.fmtN = (value) => String(value);
  context.todayDateStr = () => "2026-12-23";
  context.toast = () => {};
  context.escapeHtml = (value) => String(value);
  vm.runInContext(
    [
      extractFunction(historySource, "_historyDateOffset"),
      extractFunction(historySource, "_weekStartDate"),
      extractFunction(historySource, "_historyFilterRange"),
      extractFunction(historySource, "_historySaleDate"),
      extractFunction(historySource, "_saleMatchesHistoryRange"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_ACCOUNTS"),
      'const BUSINESS_MONEY_POOL_ACCOUNTS = new Set(["cash", "mpesa", "till", "pochi", "bank"]);',
      extractConstDeclaration(source, "BUSINESS_LEDGER_LABELS"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_CARD_INFO"),
      extractFunction(stockLedgerSource, "isStockRecordOnly"),
      extractFunction(source, "businessLedgerEffects"),
      extractFunction(source, "_businessDaySalesTotals"),
      extractFunction(source, "businessLedgerPoolEffect"),
      extractFunction(source, "businessLedgerAccountEffect"),
      extractFunction(source, "businessLedgerAccountBalance"),
      extractFunction(source, "normalizeBusinessLedgerParty"),
      extractFunction(source, "businessLedgerBalanceAnchors"),
      extractFunction(source, "businessLedgerLatestBalanceAnchor"),
      extractFunction(source, "businessLedgerAvailableFunds"),
      extractFunction(source, "businessLedgerAccountBalances"),
      extractFunction(source, "businessLedgerNetPosition"),
      extractFunction(source, "businessLedgerStockPurchaseSummary"),
      extractFunction(source, "businessLedgerFilters"),
      extractFunction(source, "businessLedgerEntryMatchesDirection"),
      extractFunction(source, "businessLedgerEntryMatchesPoolDirection"),
      extractFunction(source, "businessLedgerEntryMatchesRange"),
      extractFunction(source, "businessLedgerDateParts"),
      extractFunction(source, "businessLedgerCashMovementsForDay"),
      extractFunction(source, "businessLedgerCashMovementTotals"),
      extractFunction(source, "businessLedgerSummaryForFilters"),
      "async " + extractFunction(source, "_businessLedgerTotalsForDay"),
      "async " + extractFunction(source, "_businessLedgerCashFlowsForDay"),
      extractFunction(source, "showBusinessLedgerCardInfo"),
      extractFunction(source, "businessLedgerCardEntryRows"),
      "async " + extractFunction(source, "showBusinessLedgerCardEntries"),
      extractFunction(source, "bindBusinessLedgerSummaryActions"),
      "async " + extractFunction(source, "setBusinessLedgerStockTracking"),
      extractFunction(source, "openBusinessLedgerStockEntry"),
      extractFunction(source, "normalizeBusinessLedgerAccount"),
      extractFunction(source, "businessLedgerRecordedValue"),
      extractFunction(stockLedgerSource, "stockQtyKey"),
      extractFunction(stockLedgerSource, "stockSizeQtyKey"),
      extractFunction(stockLedgerSource, "buildStockQuantitySnapshot"),
      extractFunction(stockLedgerSource, "stockQuantityFromSnapshot"),
      extractFunction(source, "businessLedgerStockValue"),
      extractFunction(source, "businessLedgerStockValuationAtDate"),
      extractFunction(source, "businessLedgerStockRetailValue"),
      extractFunction(source, "buildBusinessLedgerData"),
      "async " + extractFunction(source, "_computeFinanceMovement"),
      "async " + extractFunction(source, "_reverseBusinessLedgerEntry"),
      "async " + extractFunction(source, "saveBusinessLedgerBalances"),
    ].join("\n"),
    context,
  );
  return context;
}

for (const appPath of [
  path.join(root, "app.js"),
]) {
  test(`Ledger dates show weekday and full date in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    assert.deepEqual(
      { ...context.businessLedgerDateParts("2026-12-16") },
      { weekday: "Wed", date: "16 Dec 2026" },
    );
    assert.deepEqual(
      { ...context.businessLedgerDateParts("", "—") },
      { weekday: "", date: "—" },
    );
  });

  test(`Business Ledger mounts the hidden cash flow form below the date financial summary in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const html = fs.readFileSync(
      path.join(root, "index.html"),
      "utf8",
    );
    const makeNode = (children) => {
      const node = {
        children: children || [],
        classList: {
          add() {},
          remove() {},
          toggle() {},
        },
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
    const entrySlot = makeNode([]);
    entrySlot.hidden = true;
    entrySlot.querySelector = () => entryPanel;
    const logSlot = makeNode([]);
    logSlot.hidden = true;
    const elements = {
      "ops-finances-slot": financesSlot,
      "finance-entry-slot": entrySlot,
      "finance-log-slot": logSlot,
      "page-day": dayPage,
      "page-business-ledger": ledgerPage,
      "ledger-entry-panel": entryPanel,
      "day-cash-flow-form-slot": formSlot,
      "day-step-open": dayStepOpen,
      "day-step-reconciled": reconciledSection,
      "finance-tab-ledger": { classList: { toggle() {} }, setAttribute() {} },
      "finance-tab-day": { classList: { toggle() {} }, setAttribute() {} },
      "finance-tab-entry": { classList: { toggle() {} }, setAttribute() {} },
      "finance-tab-log": { classList: { toggle() {} }, setAttribute() {} },
    };
    const rendered = [];
    const context = vm.createContext({
      _operationsMounted: false,
      _activeFinanceTab: "ledger",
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
        extractFunction(source, "showFinanceTab"),
        extractFunction(source, "showOperationsTab"),
      ].join("\n"),
      context,
    );

    context.showOperationsTab();

    assert.deepEqual(financesSlot.children, [ledgerPage, dayPage]);
    assert.deepEqual(dayPage.children, [summary, dayStepOpen, reconciledSection]);
    assert.deepEqual(summary.children, [formSlot]);
    assert.equal(entryPanel.parentNode, entrySlot);
    assert.deepEqual(rendered, ["ledger"]);
    assert.match(html, /<div class="stock-title">Finance<\/div>/);
    assert.match(html, /id="ops-finances-slot"/);
    assert.ok(
      html.indexOf('id="ledger-summary-grid"') <
        html.indexOf('id="page-day"'),
    );
    assert.doesNotMatch(html, /class="ops-tabs"/);
  });

  test(`opening balances populate the collapsed financial summary in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const ids = [
      "day-opening-cash",
      "day-opening-till",
      "day-opening-mpesa",
      "day-opening-total",
    ];
    const elements = new Map(
      ids.map((id) => [id, { textContent: "", value: "" }]),
    );
    const context = vm.createContext({
      document: { getElementById: (id) => elements.get(id) || null },
      fmt: (value) => "KES " + value,
    });
    vm.runInContext(extractFunction(source, "_renderOpeningSummary"), context);

    context._renderOpeningSummary({
      opening: { cash: 500, till: 6000, mpesa: 200, total: 6700 },
    });

    assert.equal(elements.get("day-opening-cash").value, "500");
    assert.equal(elements.get("day-opening-till").value, "6000");
    assert.equal(elements.get("day-opening-mpesa").value, "200");
    assert.equal(elements.get("day-opening-total").textContent, "KES 6700");
  });

  test(`unlocking opening balances preserves editable values and clears closing reconciliation in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const opening = { cash: 500, till: 6000, mpesa: 200, total: 6700 };
    const inputs = new Map(
      [
        "op-cash",
        "op-till",
        "op-mpesa",
        "day-opening-cash",
        "day-opening-till",
        "day-opening-mpesa",
      ].map((id) => [id, { value: "" }]),
    );
    const saved = [];
    const clearedDates = [];
    const toasts = [];
    const context = vm.createContext({
      activeDay: { businessDate: "2026-12-16", status: "OPEN" },
      todayDateStr: () => "2026-12-16",
      document: { getElementById: (id) => inputs.get(id) || null },
      _getDayRecon: () => ({ opening, step: "reconciled", closing: {} }),
      _saveDayRecon: (date, data) => saved.push({ date, data }),
      _clearDayReconciliationEntries: async (date) => clearedDates.push(date),
      _clearClosingInputsOnly() {},
      renderDayState() {},
      loadActiveDay: async () => {},
      confirm: () => true,
      toast: (...args) => toasts.push(args),
    });
    vm.runInContext(
      extractFunction(source, "_clearOpeningInputsOnly") +
        "\n" +
        source.slice(
          source.indexOf("let unlockOpeningBalances;"),
          source.indexOf(
            "window.unlockOpeningBalances = unlockOpeningBalances;",
            source.indexOf("let unlockOpeningBalances;"),
          ),
        ) +
        "\nthis.unlockOpeningBalances = unlockOpeningBalances;",
      context,
    );

    context._clearOpeningInputsOnly(opening);
    await context.unlockOpeningBalances();

    assert.deepEqual(
      ["day-opening-cash", "day-opening-till", "day-opening-mpesa"]
        .map((id) => inputs.get(id).value),
      ["500", "6000", "200"],
    );
    assert.equal(saved[0].date, "2026-12-16");
    assert.equal(saved[0].data.step, "opening_form");
    assert.deepEqual(saved[0].data.opening, opening);
    assert.deepEqual(clearedDates, ["2026-12-16"]);
    assert.ok(toasts.some(([message]) => message.includes("You can edit them now")));
  });

  test(`unlocking opening balances displays inline input fields in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const ids = [
      "day-banner-title",
      "day-banner-sub",
      "day-business-status",
      "day-step-open",
      "day-step-opening-form",
      "day-step-reconciled",
      "day-opening-locked",
      "day-reconcile-fields",
      "day-financial-summary",
      "day-opening-cash",
      "day-opening-till",
      "day-opening-mpesa",
      "day-opening-unlock-btn",
      "day-opening-lock-btn",
    ];
    const elements = new Map(
      ids.map((id) => [
        id,
        { style: { display: "none" }, textContent: "", className: "", disabled: true },
      ]),
    );
    elements.get("day-financial-summary").open = false;
    const opening = { cash: 500, till: 6000, mpesa: 200, total: 6700 };
    let recon = { step: "opening_form", opening };
    const context = vm.createContext({
      activeDay: { businessDate: "2026-12-16", status: "OPEN" },
      todayDateStr: () => "2026-12-16",
      fmtFullDate: (date) => date,
      _getDayRecon: () => recon,
      _renderOpeningSummary() {},
      _renderReconcileInsights() {},
      _clearOpeningInputsOnly: (values) => {
        elements.get("day-opening-cash").value = String(values.cash);
        elements.get("day-opening-till").value = String(values.till);
        elements.get("day-opening-mpesa").value = String(values.mpesa);
      },
      document: { getElementById: (id) => elements.get(id) || null },
    });
    const start = source.indexOf("let renderDayState;");
    const end = source.indexOf("window.renderDayState = renderDayState;", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    vm.runInContext(
      source.slice(start, end) + "\nthis.renderDayState = renderDayState;",
      context,
    );

    context.renderDayState();

    assert.equal(elements.get("day-financial-summary").open, true);
    assert.equal(elements.get("day-opening-locked").style.display, "");
    for (const id of ["day-opening-cash", "day-opening-till", "day-opening-mpesa"])
      assert.equal(elements.get(id).disabled, false);
    assert.equal(elements.get("day-opening-unlock-btn").style.display, "none");
    assert.equal(elements.get("day-opening-lock-btn").style.display, "");
    assert.equal(elements.get("day-opening-cash").value, "500");
    assert.equal(elements.get("day-opening-till").value, "6000");
    assert.equal(elements.get("day-opening-mpesa").value, "200");

    recon = { step: "opening_locked", opening };
    context.renderDayState();
    for (const id of ["day-opening-cash", "day-opening-till", "day-opening-mpesa"])
      assert.equal(elements.get(id).disabled, true);
    assert.equal(elements.get("day-opening-unlock-btn").style.display, "");
    assert.equal(elements.get("day-opening-lock-btn").style.display, "none");
  });

  test(`locking edited opening balances saves values from the inline fields in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const requestedIds = [];
    const saved = [];
    const context = vm.createContext({
      activeDay: { businessDate: "2026-12-16", status: "OPEN" },
      todayDateStr: () => "2026-12-16",
      _getDayRecon: () => ({
        step: "opening_form",
        opening: { cash: 500, till: 6000, mpesa: 200, total: 6700 },
      }),
      Input: {
        money: (id) => {
          requestedIds.push(id);
          return {
            "day-opening-cash": "900",
            "day-opening-till": "6500",
            "day-opening-mpesa": "300",
            "day-opening-pochi": "400",
            "day-opening-bank": "500",
          }[id];
        },
        moneyZero: (cash, till, mpesa, pochi, bank) =>
          [cash, till, mpesa, pochi, bank].map(Number),
      },
      Validate: { dayOpening: () => true },
      _saveDayRecon: (date, data) => saved.push({ date, data }),
      toast() {},
      renderDayState() {},
      getBusinessDay: async () => null,
      createDayRecord: async () => null,
    });
    const start = source.indexOf("let lockOpeningBalances;");
    const end = source.indexOf("window.lockOpeningBalances = lockOpeningBalances;", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    vm.runInContext(
      source.slice(start, end) + "\nthis.lockOpeningBalances = lockOpeningBalances;",
      context,
    );

    await context.lockOpeningBalances();

    assert.deepEqual(requestedIds, [
      "day-opening-cash",
      "day-opening-till",
      "day-opening-mpesa",
      "day-opening-pochi",
      "day-opening-bank",
    ]);
    assert.equal(saved[0].date, "2026-12-16");
    assert.equal(saved[0].data.step, "opening_locked");
    assert.deepEqual(
      JSON.parse(JSON.stringify(saved[0].data.opening)),
      { cash: 900, till: 6500, mpesa: 300, pochi: 400, bank: 500, total: 8600 },
    );
  });

  test(`day reconciliation totals include Business Ledger entries in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    context.dbAll = async () => [
      { type: "injection", amount: 20, date: "2026-12-16" },
      { type: "expense", amount: 10, date: "2026-12-16" },
      { type: "withdrawal", amount: 5, date: "2026-12-16" },
      {
        type: "ledger_entry",
        ledgerType: "investment",
        amount: 30,
        date: "2026-12-16",
        accountingEffects: context.businessLedgerEffects("investment", 30),
      },
      {
        type: "ledger_entry",
        ledgerType: "expense",
        amount: 12,
        date: "2026-12-16",
        accountingEffects: context.businessLedgerEffects("expense", 12),
      },
      {
        type: "ledger_entry",
        ledgerType: "expense",
        amount: 3,
        date: "2026-12-16",
        accountingEffects: { expenses: -3 },
      },
      {
        type: "ledger_entry",
        ledgerType: "withdrawal",
        amount: 8,
        date: "2026-12-16",
        accountingEffects: context.businessLedgerEffects("withdrawal", 8),
      },
      {
        type: "ledger_entry",
        ledgerType: "injection",
        amount: 100,
        date: "2026-12-15",
        accountingEffects: context.businessLedgerEffects("injection", 100),
      },
    ];

    const totals = await context._businessLedgerTotalsForDay("2026-12-16");

    assert.deepEqual(
      { ...totals },
      { injection: 50, expense: 19, withdrawal: 13 },
    );
  });

  test(`day reconciliation uses cash sales and counted Ledger accounts in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const day = "2026-12-16";
    const stores = {
      finances: [
        {
          type: "ledger_entry",
          ledgerType: "injection",
          amount: 20,
          date: day,
          account: "cash",
        },
        { type: "stock_purchase", amount: 30, date: day },
        {
          type: "ledger_entry",
          ledgerType: "expense",
          amount: 10,
          date: day,
          account: "cash",
        },
        {
          type: "ledger_entry",
          ledgerType: "customer_deposit",
          amount: 40,
          date: day,
          account: "cash",
        },
        {
          type: "ledger_entry",
          ledgerType: "other_income",
          amount: 50,
          date: day,
          account: "bank",
        },
        {
          type: "ledger_entry",
          ledgerType: "opening_balance",
          amount: 999,
          date: day,
          account: "cash",
        },
        {
          type: "ledger_entry",
          ledgerType: "account_transfer",
          amount: 15,
          date: day,
          fromAccount: "cash",
          toAccount: "bank",
        },
        {
          type: "ledger_entry",
          ledgerType: "account_transfer",
          amount: 5,
          date: day,
          fromAccount: "bank",
          toAccount: "till",
        },
      ],
      sales: [
        {
          id: 1,
          businessDate: day,
          revenue: 170,
          qty: 1,
          paymentMethod: "cash",
          paymentBreakdown: [
            { method: "cash", amount: 100 },
            { method: "credit", amount: 50 },
            { method: "voucher", amount: 20 },
          ],
        },
      ],
      customer_txns: [
        { id: 1, type: "payment", amount: 30, date: day, paymentMethod: "cash" },
      ],
    };
    context.dbAll = async (store) => stores[store] || [];

    const flows = await context._businessLedgerCashFlowsForDay(day);

    assert.deepEqual(
      { ...flows },
      { moneyIn: 240, moneyOut: 40, net: 200 },
    );
  });

  test(`past-session cash movements include transactions and preserve transfer totals in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const movements = context.businessLedgerCashMovementsForDay(
      [
        {
          date: "2026-12-15",
          ledgerType: "injection",
          cashEffect: 100,
          account: "cash",
        },
        {
          date: "2026-12-15",
          ledgerType: "expense",
          cashEffect: -20,
          account: "mpesa",
        },
        {
          date: "2026-12-15",
          ledgerType: "account_transfer",
          amount: 10,
          fromAccount: "cash",
          toAccount: "till",
        },
        {
          date: "2026-12-15",
          ledgerType: "opening_balance",
          cashEffect: 50,
          account: "cash",
        },
        {
          date: "2026-12-15",
          ledgerType: "credit_sale",
          cashEffect: 0,
          account: "cash",
        },
        {
          date: "2026-12-14",
          ledgerType: "injection",
          cashEffect: 40,
          account: "cash",
        },
      ],
      "2026-12-15",
    );

    assert.equal(movements.length, 3);
    assert.deepEqual(
      { ...context.businessLedgerCashMovementTotals(movements) },
      { moneyIn: 100, moneyOut: 20, net: 80 },
    );
    assert.equal(movements[2].movement, 0);
    assert.equal(movements[2].amount, 10);
  });

  test(`past-session details list cash transactions in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const date = "2026-12-15";
    const content = { innerHTML: "" };
    const sheet = { classList: { add(value) { this.opened = value; } } };
    const exportButton = { onclick: null };
    const elements = {
      "past-session-content": content,
      "past-session-sheet": sheet,
      "export-day-btn": exportButton,
    };
    const stores = {
      finances: [
        {
          id: 1,
          type: "ledger_entry",
          ledgerType: "injection",
          amount: 50,
          date,
          account: "cash",
          description: "Owner cash injection",
        },
        {
          id: 2,
          type: "ledger_entry",
          ledgerType: "expense",
          amount: 12,
          date,
          account: "mpesa",
          description: "Shop supplies",
        },
      ],
      sales: [
        {
          id: 3,
          itemName: "Notebook",
          qty: 1,
          revenue: 80,
          businessDate: date,
          paymentMethod: "cash",
        },
      ],
      customer_txns: [],
    };
    context.document = {
      getElementById: (id) => elements[id] || null,
    };
    context.dbGet = async () => ({
      id: 4,
      businessDate: date,
      status: "LOCKED",
      salesCount: 1,
      revenue: 80,
      profit: 20,
    });
    context.dbAll = async (store) => stores[store] || [];
    context.fmt = (value) => String(value);
    context.fmtFullDate = (value) => value;
    context._unknownSalesLabel = () => "Unknown";
    context.escapeHtml = (value) => String(value);
    context.toast = () => {};
    vm.runInContext(
      "async " +
        extractFunction(source, "_pastSessionCashMovementsForDate") +
        "\nasync " +
        extractFunction(source, "viewPastSession") +
        "\nthis.viewPastSession = viewPastSession;",
      context,
    );

    await context.viewPastSession(4);

    assert.equal(sheet.classList.opened, "open");
    assert.match(content.innerHTML, /Cash movements/);
    assert.match(content.innerHTML, /Owner cash injection/);
    assert.match(content.innerHTML, /Shop supplies/);
    assert.match(content.innerHTML, /Notebook x 1/);
    assert.match(content.innerHTML, /Cash In/);
    assert.match(content.innerHTML, /Cash Out/);
    assert.equal(typeof exportButton.onclick, "function");
  });

  test(`historical sale tracking snapshots override current item mode in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const data = context.buildBusinessLedgerData(
      [],
      [
        {
          id: 1,
          itemId: 1,
          qty: 2,
          revenue: 50,
          buyPrice: 10,
          isRecord: false,
        },
        {
          id: 2,
          itemId: 2,
          qty: 2,
          revenue: 50,
          buyPrice: 10,
          isRecord: true,
        },
      ],
      [],
      [
        { id: 1, isRecord: true, buyPrice: 10 },
        { id: 2, isRecord: false, buyPrice: 10 },
      ],
    );

    assert.deepEqual(
      Array.from(data.entries, (entry) => entry.costOfGoodsSold),
      [20, 0],
    );
  });

  test(`day reconciliation persists without closing the business day in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const start = source.indexOf("let reconcileDay;");
    const end = source.indexOf("window.reconcileDay = reconcileDay;", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const day = "2026-12-16";
    const saved = [];
    const activeDay = { businessDate: day, status: "OPEN" };
    let closeCalls = 0;
    const context = vm.createContext({
      activeDay,
      todayDateStr: () => day,
      _getDayRecon: () => ({
        lockedAt: "opening",
        opening: { cash: 50, till: 0, mpesa: 0 },
      }),
      Input: {
        money: (id) => (id === "cl-cash" ? "62" : "0"),
        moneyZero: (cash, till, mpesa, pochi, bank) =>
          [cash, till, mpesa, pochi, bank].map((value) => Number(value)),
      },
      Validate: { dayClosingPhysical: () => true },
      _businessLedgerTotalsForDay: async () => ({
        injection: 0,
        expense: 0,
        withdrawal: 0,
      }),
      _businessLedgerCashFlowsForDay: async () => ({
        moneyIn: 12,
        moneyOut: 0,
        net: 12,
      }),
      _doCloseDay: async () => {
        closeCalls += 1;
        return true;
      },
      dbAll: async () => [],
      _historySaleDate: () => day,
      _businessDaySalesTotals: () => ({
        revenue: 0,
        profit: 0,
        unknownRevenue: 0,
        unknownProfit: 0,
      }),
      _businessDayPaymentTotals: () => ({ revenue: 0 }),
      _saveDayRecon: (_date, data) => saved.push(data),
      scheduleSync() {},
      toast() {},
      renderDayState() {},
      renderDaySessionsList() {},
      loadActiveDay: async () => {},
    });
    vm.runInContext(
      source.slice(start, end) + "\nthis.reconcileDay = reconcileDay;",
      context,
    );

    await context.reconcileDay();

    assert.equal(activeDay.status, "OPEN");
    assert.equal(closeCalls, 0);
    assert.equal(saved[0].step, "reconciled");
    assert.equal(saved[0].analysis.correctDay, 62);
    assert.equal(saved[0].analysis.actualDay, 62);
    assert.equal(saved[0].analysis.variance, 0);
    assert.equal(saved[0].analysis.ledgerNetMove, 12);
  });

  test(`reconciliation explanation does not count sales twice in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const output = { innerHTML: "" };
    const context = vm.createContext({
      document: { getElementById: () => output },
      fmt: (value) => String(value),
      _unknownSalesLabel: () => "unknown sale values",
    });
    vm.runInContext(
      extractFunction(source, "_renderReconcileInsights"),
      context,
    );

    context._renderReconcileInsights(
      {
        closing: {
          injected: 0,
          cash: 62,
          till: 0,
          mpesa: 0,
          expenses: 0,
          withdrawn: 0,
        },
        system: {
          unknownProfitCount: 0,
          sysTotalProf: 10,
          margin: 10,
          sysTotalRev: 100,
          salesCount: 1,
        },
        analysis: {
          opTotal: 50,
          correctDay: 62,
          actualDay: 62,
          variance: 0,
          netMove: 12,
          ledgerNetMove: 12,
        },
        reconciledAt: "2026-12-16T18:00:00.000Z",
      },
      "2026-12-16",
    );

    assert.match(
      output.innerHTML,
      /class="rc-insight-label">Should Have<\/div><div class="rc-insight-detail">Opening 50 \+ Ledger cash movement \+12<\/div><\/div><strong class="rc-insight-total">62<\/strong>/,
    );
    assert.match(
      output.innerHTML,
      /class="rc-insight-label">Actually Have<\/div><div class="rc-insight-detail">Cash 62 \+ Till 0 \+ M-Pesa 0<\/div><\/div><strong class="rc-insight-total">62<\/strong>/,
    );
    assert.doesNotMatch(
      output.innerHTML,
      /Should have: Opening 50 \+ Sales 100 \+ Ledger cash movement/,
    );
    assert.doesNotMatch(output.innerHTML, /Variance/);
  });

  test(`summary cards expose the entries behind their totals in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const data = {
      entries: [
        {
          ledgerType: "opening_balance",
          cashEffect: 100,
          amount: 100,
          accountingEffects: {},
        },
        {
          ledgerType: "sale",
          cashEffect: 50,
          amount: 50,
          label: "Sale",
          accountingEffects: {},
        },
        {
          ledgerType: "expense",
          cashEffect: -20,
          amount: 20,
          label: "Expense",
          accountingEffects: {},
        },
        {
          ledgerType: "credit_sale",
          cashEffect: 0,
          amount: 30,
          label: "Credit sale",
          accountingEffects: { customerReceivables: 30 },
        },
        {
          ledgerType: "customer_payment",
          cashEffect: 5,
          amount: 10,
          label: "Customer payment",
          accountingEffects: { customerReceivables: -10 },
        },
        {
          ledgerType: "supplier_credit_purchase",
          cashEffect: 0,
          amount: 15,
          label: "Supplier credit",
          accountingEffects: { supplierPayables: 15 },
        },
        {
          ledgerType: "customer_deposit",
          cashEffect: 12,
          amount: 12,
          label: "Customer deposit",
          accountingEffects: { customerDeposits: 12 },
        },
      ],
    };

    const moneyIn = context.businessLedgerCardEntryRows(
      "moneyIn",
      data,
      [],
      [],
    );
    const moneyOut = context.businessLedgerCardEntryRows(
      "moneyOut",
      data,
      [],
      [],
    );
    const customerCredit = context.businessLedgerCardEntryRows(
      "customerCredit",
      data,
      [],
      [],
    );
    const supplierPayables = context.businessLedgerCardEntryRows(
      "supplierPayables",
      data,
      [],
      [],
    );
    const customerDeposits = context.businessLedgerCardEntryRows(
      "customerDeposits",
      data,
      [],
      [],
    );
    const stockCost = context.businessLedgerCardEntryRows(
      "trackedStock",
      data,
      [
        { id: 1, name: "Rice", qty: 4, buyPrice: 10 },
        { id: 2, name: "Record only", qty: 9, buyPrice: 5, isRecord: true },
        { id: 3, name: "Shoes", isShoe: true },
      ],
      [
        { itemId: 3, size: 42, qty: 2, buyPrice: 30 },
        { itemId: 3, size: 43, qty: 5, buyPrice: 30, isRecord: true },
      ],
    );

    assert.equal(moneyIn.length, 3);
    assert.equal(moneyIn[0].amount, 50);
    assert.equal(moneyOut.length, 1);
    assert.equal(moneyOut[0].amount, 20);
    assert.equal(customerCredit.length, 2);
    assert.equal(customerCredit[0].amount, 30);
    assert.equal(customerCredit[1].amount, -10);
    assert.equal(supplierPayables[0].amount, 15);
    assert.equal(customerDeposits[0].amount, 12);
    assert.equal(stockCost.length, 2);
    assert.equal(stockCost[0].amount, 40);
    assert.equal(stockCost[0].itemId, 1);
    assert.equal(stockCost[1].amount, 60);
    assert.equal(stockCost[1].itemId, 3);
  });

  test(`card details respect selected periods and direction where applicable in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (ledgerType, amount, date, effects, label) => ({
      ledgerType,
      amount,
      date,
      label,
      cashEffect: Number(effects.cash || 0),
      accountingEffects: effects,
      direction:
        Number(effects.cash || 0) > 0
          ? "in"
          : Number(effects.cash || 0) < 0
            ? "out"
            : "memo",
    });
    const data = {
      entries: [
        entry("opening_balance", 100, "2026-12-10", { cash: 100 }, "Opening balance"),
        entry("other_income", 25, "2026-12-14", { cash: 25 }, "In-range income"),
        entry("expense", 10, "2026-12-15", { cash: -10 }, "In-range expense"),
        entry(
          "credit_sale",
          30,
          "2026-12-14",
          { customerReceivables: 30 },
          "In-range customer credit",
        ),
        entry(
          "credit_sale",
          50,
          "2026-12-16",
          { customerReceivables: 50 },
          "After-range customer credit",
        ),
      ],
    };
    const filters = {
      period: "custom",
      historyRange: { from: "2026-12-14", to: "2026-12-15" },
      today: "2026-12-16",
      direction: "in",
    };

    const moneyIn = context.businessLedgerCardEntryRows(
      "moneyIn",
      data,
      [],
      [],
      filters,
    );
    const moneyOut = context.businessLedgerCardEntryRows(
      "moneyOut",
      data,
      [],
      [],
      filters,
    );
    const availableFunds = context.businessLedgerCardEntryRows(
      "availableFunds",
      data,
      [],
      [],
      filters,
    );
    const customerCredit = context.businessLedgerCardEntryRows(
      "customerCredit",
      data,
      [],
      [],
      filters,
    );

    assert.deepEqual(moneyIn.map((row) => row.label), ["In-range income"]);
    assert.deepEqual(moneyOut, []);
    assert.deepEqual(
      Array.from(availableFunds, (row) => row.label),
      ["Opening balance", "In-range income", "In-range expense"],
    );
    assert.deepEqual(
      customerCredit.map((row) => row.label),
      ["In-range customer credit"],
    );
  });

  test(`Available Funds groups sales by day in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const saleEntry = (id, date, amount) => ({
      id,
      source: "sale",
      ledgerType: "sale",
      date,
      label: "Sale",
      amount,
      cashEffect: amount,
      poolEffect: amount,
      accountingEffects: { cash: amount },
    });
    const rows = context.businessLedgerCardEntryRows(
      "availableFunds",
      {
        entries: [
          saleEntry("sale-1", "2027-12-26", 2000),
          saleEntry("sale-2", "2027-12-26", 2466),
          saleEntry("sale-3", "2027-12-27", 500),
        ],
        balanceAnchors: [],
      },
      [],
      [],
      {
        period: "all",
        historyRange: { from: null, to: "2027-12-27" },
        today: "2027-12-27",
      },
    );
    assert.deepEqual(
      Array.from(rows, (row) =>
        Array.from([row.date, row.label, row.amount]),
      ),
      [
        ["2027-12-26", "Sales", 4466],
        ["2027-12-27", "Sales", 500],
      ],
    );
  });

  test(`ledger records sales and cash movements in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const data = context.buildBusinessLedgerData(
      [
        { id: 1, type: "injection", amount: 100 },
        { id: 2, type: "stock_purchase", amount: 30 },
        { id: 3, type: "expense", amount: 10 },
        { id: 4, type: "withdrawal", amount: 5 },
        { id: 5, type: "revenue", amount: 200 },
      ],
      [
        { id: 1, itemName: "Soap", qty: 2, revenue: 200 },
        { id: 2, itemName: "Rice", qty: 2, priceUsed: 25 },
      ],
    );

    assert.equal(data.moneyIn, 350);
    assert.equal(data.moneyOut, 45);
    assert.equal(data.entries.length, 6);
    assert.equal(
      data.entries.find((entry) => entry.id === "finance_2").direction,
      "out",
    );
    assert.equal(
      data.entries.find((entry) => entry.id === "sale_2").amount,
      50,
    );
  });

  test(`ledger separates opening funds and calculates net position in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (id, ledgerType, amount) => ({
      id,
      type: "ledger_entry",
      ledgerType,
      amount,
      accountingEffects: context.businessLedgerEffects(ledgerType, amount),
    });
    const data = context.buildBusinessLedgerData(
      [
        entry(1, "opening_balance", 100),
        entry(2, "other_income", 50),
        entry(3, "expense", 20),
        entry(4, "customer_deposit", 15),
        entry(5, "voucher_sale", 5),
        entry(6, "supplier_advance", 10),
        entry(7, "supplier_credit_purchase", 30),
        entry(8, "loan_received", 4),
        entry(9, "tax_collected", 3),
        entry(10, "equipment_contribution", 7),
      ],
      [
        {
          id: 1,
          itemId: 1,
          itemName: "Record-only item",
          qty: 1,
          revenue: 20,
          buyPrice: 0,
          paymentMethod: "credit",
          isRecord: true,
        },
      ],
      [],
      [
        { id: 1, qty: 2, buyPrice: 10 },
        { id: 2, isRecord: true, qty: 10, buyPrice: 100 },
      ],
    );

    assert.equal(data.openingBalance, 100);
    assert.equal(data.moneyIn, 77);
    assert.equal(data.moneyOut, 30);
    assert.equal(data.netCashMovement, 47);
    assert.equal(data.currentBalance, 147);
    assert.equal(data.customerReceivables, 20);
    assert.equal(data.supplierAdvances, 10);
    assert.equal(data.supplierPayables, 30);
    assert.equal(data.customerDeposits, 15);
    assert.equal(data.vouchers, 5);
    assert.equal(data.loans, 4);
    assert.equal(data.taxesPayable, 3);
    assert.equal(data.equipment, 7);
    assert.equal(data.stockValue, 20);
    assert.equal(data.netBusinessPosition, 152);
  });

  test(`Available Funds includes Cash, Till, Pochi, M-Pesa, and Bank and uses day opening balances as anchors in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (id, ledgerType, amount, date, account, extra = {}) => ({
      id,
      type: "ledger_entry",
      ledgerType,
      amount,
      date,
      account,
      accountingEffects: context.businessLedgerEffects(ledgerType, amount),
      ...extra,
    });
    const data = context.buildBusinessLedgerData(
      [
        entry(1, "injection", 100, "2026-12-10", "cash"),
        entry(2, "other_income", 50, "2026-12-14", "cash"),
        entry(3, "other_income", 700, "2026-12-15", "bank"),
        entry(4, "other_income", 25, "2026-12-15", "cash"),
        entry(5, "stock_purchase", 10, "2026-12-16", "till"),
        entry(6, "account_transfer", 5, "2026-12-16", "cash", {
          fromAccount: "cash",
          toAccount: "bank",
        }),
        entry(7, "account_transfer", 8, "2026-12-16", "bank", {
          fromAccount: "bank",
          toAccount: "mpesa",
        }),
      ],
      [],
      [],
      [],
      [],
      [
        {
          businessDate: "2026-12-15",
          reconciliation: {
            opening: { cash: 500, till: 200, mpesa: 300 },
          },
        },
      ],
    );

    assert.equal(data.currentBalance, 1715);
    assert.equal(data.netBusinessPosition, 1715);
    assert.equal(
      context.businessLedgerAvailableFunds(
        [
          {
            ledgerType: "opening_balance",
            amount: 500,
            cashEffect: 500,
            account: "cash",
            date: "2026-12-20",
          },
          {
            ledgerType: "other_income",
            amount: 15,
            cashEffect: 15,
            account: "cash",
            date: "2026-12-14",
          },
        ],
        [],
        "2026-12-15",
      ),
      15,
    );
    const beforeAnchor = data.entries.filter(
      (row) => row.date <= "2026-12-14",
    );
    const summary = context.businessLedgerSummaryForFilters(
      data,
      beforeAnchor,
      beforeAnchor,
      "all",
      "2026-12-14",
    );
    assert.equal(summary.currentBalance, 150);
  });

  test(`Add balances records one audited override across all five accounts in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const values = {
      cash: "150",
      till: "30",
      pochi: "17",
      mpesa: "30",
      bank: "250",
    };
    const inputs = Object.fromEntries(
      Object.entries(values).map(([account, value]) => [
        "bs-balance-" + account,
        { value },
      ]),
    );
    const dialog = {
      open: true,
      close() {
        this.open = false;
      },
    };
    inputs["business-ledger-balances-dialog"] = dialog;
    context.document = { getElementById: (id) => inputs[id] || null };
    context.getBusinessLedgerSnapshot = async () => ({
      accountBalances: {
        cash: 100,
        till: 40,
        pochi: 5,
        mpesa: 30,
        bank: 200,
      },
    });
    context.Validate = {
      fail(message) {
        throw new Error(message);
      },
    };
    context.confirm = () => true;
    context.currentUser = { username: "onchari" };
    context.persistBusinessLedgerEntry = async (entry) => {
      context.savedEntry = entry;
    };
    context.renderBusinessLedger = async () => {};
    context.renderDashboard = () => {};
    context.updateDayLiveStats = async () => {};
    context.scheduleSync = () => {};
    context.toast = () => {};

    await context.saveBusinessLedgerBalances();

    assert.equal(context.savedEntry.ledgerType, "account_balance_update");
    assert.equal(context.savedEntry.amount, 122);
    assert.equal(context.savedEntry.accountingEffects.cash, 102);
    assert.deepEqual(
      JSON.parse(JSON.stringify(context.savedEntry.accountAdjustments)),
      { cash: 50, till: -10, pochi: 12, bank: 50 },
    );
    assert.equal(dialog.open, false);
  });

  test(`reversing a ledger entry negates account adjustments and swaps transfer accounts in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const original = {
      id: 8,
      type: "ledger_entry",
      ledgerType: "account_transfer",
      amount: 20,
      fromAccount: "cash",
      toAccount: "bank",
      accountAdjustments: { cash: -20, bank: 20 },
      accountingEffects: { cash: 0, bank: 0 },
    };
    context.dbGet = async () => original;
    context.dbAll = async () => [original];
    context.confirm = () => true;
    context.currentUser = { username: "onchari" };
    context.todayDateStr = () => "2026-12-23";
    context.persistBusinessLedgerEntry = async (entry) => {
      context.savedEntry = entry;
    };
    context.renderBusinessLedger = async () => {};
    context.renderDashboard = () => {};
    context.updateDayLiveStats = async () => {};
    context.scheduleSync = () => {};
    context.toast = () => {};

    await context._reverseBusinessLedgerEntry(8);

    assert.deepEqual(
      JSON.parse(JSON.stringify(context.savedEntry.accountAdjustments)),
      { cash: 20, bank: -20 },
    );
    assert.equal(context.savedEntry.fromAccount, "bank");
    assert.equal(context.savedEntry.toAccount, "cash");
    assert.equal(context.savedEntry.reversalOf, 8);
  });

  test(`daily stocking totals include restocks and ledger stock purchases in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const totals = context.businessLedgerStockPurchaseSummary(
      [
        { id: 1, type: "stock_purchase", amount: 30, date: "2026-12-16" },
        { id: 2, type: "stock_purchase", amount: 45, date: "2026-12-16" },
        {
          id: 3,
          type: "ledger_entry",
          ledgerType: "supplier_credit_purchase",
          amount: 10,
          date: "2026-12-16",
        },
        {
          id: 4,
          type: "ledger_entry",
          ledgerType: "supplier_freight",
          amount: 5,
          date: "2026-12-16",
        },
        {
          id: 5,
          type: "ledger_entry",
          ledgerType: "supplier_return_credit",
          amount: 4,
          date: "2026-12-16",
        },
        {
          id: 6,
          type: "ledger_entry",
          ledgerType: "supplier_rebate",
          amount: 2,
          date: "2026-12-16",
        },
      ],
      "2026-12-16",
    );

    assert.deepEqual({ ...totals }, { count: 3, value: 84 });
  });

  test(`Dashboard Available Funds uses ledger cash effects instead of legacy profit arithmetic in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const day = "2026-12-16";
    const stores = {
      finances: [
        {
          id: 1,
          type: "ledger_entry",
          ledgerType: "injection",
          amount: 100,
          date: day,
          account: "cash",
        },
        { id: 2, type: "stock_purchase", amount: 30, date: day },
        {
          id: 3,
          type: "ledger_entry",
          ledgerType: "other_income",
          amount: 1000,
          date: day,
          account: "bank",
        },
        {
          id: 4,
          type: "ledger_entry",
          ledgerType: "account_transfer",
          amount: 10,
          date: day,
          fromAccount: "cash",
          toAccount: "bank",
        },
      ],
      sales: [
        {
          id: 1,
          qty: 2,
          revenue: 100,
          buyPrice: 20,
          paymentMethod: "cash",
          date: day,
        },
      ],
      customer_txns: [],
      business_days: [],
    };
    context._cleanupFinanceCoherence = async () => {};
    context.dbAll = async (store) => stores[store] || [];
    context.todayDateStr = () => day;

    const result = await context._computeFinanceMovement();

    assert.equal(result.businessPool, 1170);
    assert.equal(result.salesProfit, 60);
  });

  test(`ledger summary cards display calculated balances in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const finance = [
      ["opening_balance", 100],
      ["other_income", 50],
      ["expense", 20],
      ["customer_deposit", 15],
      ["voucher_sale", 5],
      ["supplier_advance", 10],
      ["supplier_credit_purchase", 30],
      ["loan_received", 4],
      ["tax_collected", 3],
      ["equipment_contribution", 7],
    ].map(([ledgerType, amount], index) => ({
      id: index + 1,
      type: "ledger_entry",
      ledgerType,
      amount,
      accountingEffects: context.businessLedgerEffects(ledgerType, amount),
    }));
    const elements = new Map();
    [
      "ledger-money-in",
      "ledger-money-out",
      "ledger-net",
      "ledger-stock-value",
      "ledger-supplier-payables",
      "ledger-customer-deposits",
      "ledger-net-position",
      "ledger-receivables-kpi",
      "ledger-receivables",
      "ledger-receivables-label",
      "ledger-net-kpi",
      "ledger-net-position-kpi",
      "business-ledger-list",
    ].forEach((id) => elements.set(id, { value: "", textContent: "" }));
    context.document = {
      getElementById: (id) => elements.get(id) || null,
    };
    context.dbAll = async (store) =>
      ({
        finances: finance,
        sales: [
          {
            id: 1,
            itemId: 1,
            itemName: "Record-only item",
            qty: 1,
            revenue: 20,
            buyPrice: 0,
            paymentMethod: "credit",
            isRecord: true,
          },
        ],
        customer_txns: [],
        items: [{ id: 1, qty: 2, buyPrice: 10 }],
        shoe_sizes: [],
      })[store] || [];
    context.todayDateStr = () => "2026-12-16";
    context.fmtN = (value) => String(value);
    context.escapeHtml = String;
    context._businessLedgerFilter = "all";
    context.updateBusinessLedgerForm = async () => {};
    vm.runInContext(
      "async " + extractFunction(source, "renderBusinessLedger"),
      context,
    );

    await context.renderBusinessLedger();

    assert.equal(elements.get("ledger-money-in").textContent, "77");
    assert.equal(elements.get("ledger-money-out").textContent, "30");
    assert.equal(elements.get("ledger-net").textContent, "147");
    assert.equal(elements.get("ledger-stock-value").textContent, "20");
    assert.equal(elements.get("ledger-receivables").textContent, "20");
    assert.equal(
      elements.get("ledger-receivables-label").textContent,
      "Customer Credit (Deni Letu)",
    );
    assert.equal(
      elements.get("ledger-supplier-payables").textContent,
      "30",
    );
    assert.equal(
      elements.get("ledger-customer-deposits").textContent,
      "15",
    );
    assert.equal(elements.get("ledger-net-position").textContent, "152");
  });

  test(`ledger tracks non-cash balances and stock valuation in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (id, ledgerType, amount, adjustmentDirection) => ({
      id,
      type: "ledger_entry",
      ledgerType,
      amount,
      date: "2026-12-10",
      adjustmentDirection,
      accountingEffects: context.businessLedgerEffects(
        ledgerType,
        amount,
        adjustmentDirection,
      ),
    });

    test(`footwear stock valuation honors per-size Record Only mode in ${path.relative(root, appPath)}`, () => {
      const source = fs.readFileSync(appPath, "utf8");
      const context = loadLedgerModel(source);
      const item = {
        id: 8,
        isShoe: true,
        isRecord: true,
        name: "Runner",
        buyPrice: 100,
        sellPrice: 200,
      };
      const shoeSizes = [
        {
          id: 81,
          itemId: 8,
          size: 41,
          isRecord: false,
          qty: 2,
          buyPrice: 50,
          sellPrice: 120,
        },
        {
          id: 82,
          itemId: 8,
          size: 42,
          isRecord: true,
          qty: 3,
          buyPrice: 75,
          sellPrice: 150,
        },
      ];

      assert.deepEqual(
        { ...context.businessLedgerStockValue([item], shoeSizes) },
        { value: 100, unknownCostCount: 0 },
      );
      assert.equal(context.businessLedgerStockRetailValue([item], shoeSizes), 240);
      assert.deepEqual(
        shoeSizes.map((size) =>
          context.isStockRecordOnly(item, size),
        ),
        [false, true],
      );
    });

    test("stock valuation prefers ledger quantities over stale cached quantities", () => {
      const source = fs.readFileSync(appPath, "utf8");
      const context = loadLedgerModel(source);
      const item = {
        id: 12,
        isRecord: false,
        qty: 9,
        qtyCache: 99,
        buyPrice: 4,
        sellPrice: 10,
      };
      const quantities = new Map([[context.stockQtyKey(item.id), 3]]);

      assert.deepEqual(
        { ...context.businessLedgerStockValue([item], []) },
        { value: 36, unknownCostCount: 0 },
      );
      assert.deepEqual(
        {
          ...context.businessLedgerStockValue([item], [], quantities),
        },
        { value: 12, unknownCostCount: 0 },
      );
      assert.equal(
        context.businessLedgerStockRetailValue([item], [], quantities),
        30,
      );
    });

    test("current stock valuation derives quantity from stock movements", () => {
      const source = fs.readFileSync(appPath, "utf8");
      const context = loadLedgerModel(source);
      const item = {
        id: 13,
        name: "Rice",
        isRecord: false,
        qty: 9,
        qtyCache: 9,
        buyPrice: 4,
      };
      const valuation = context.businessLedgerStockValuationAtDate(
        [item],
        [],
        [
          {
            itemId: 13,
            delta: 3,
            reason: "restock",
            businessDate: "2026-12-23",
          },
        ],
        [],
        "2026-12-23",
      );

      assert.equal(valuation.rows[0].quantity, 3);
      assert.equal(valuation.value, 12);
    });

    test(`footwear tracking can be toggled per size without losing quantity in ${path.relative(root, appPath)}`, async () => {
      const source = fs.readFileSync(appPath, "utf8");
      const context = loadLedgerModel(source);
      const item = { id: 8, code: "SHOE-1", isShoe: true, isRecord: false };
      const size = {
        id: 81,
        itemId: 8,
        itemCode: "SHOE-1",
        size: 41,
        isRecord: false,
        qty: 5,
      };
      const records = { items: item, shoe_sizes: size };
      context.dbGet = async (store) => records[store];
      context.dbPut = async (store, record) => {
        records[store] = record;
      };
      context.getShoeSizes = async () => [size];
      context.fbSyncShoeSize = async () => {};
      context.fbSyncItem = async () => {};
      context.scheduleSync = () => {};
      context.renderList = async () => {};
      context.renderDashboard = async () => {};
      context.updateHeader = () => {};
      context.renderBusinessLedger = async () => {};
      context.showBusinessLedgerCardEntries = async () => {};
      context.toast = () => {};
      context.console = { error() {} };
      const toggle = {
        checked: false,
        disabled: false,
        dataset: { stockItemId: "8", stockSizeId: "81" },
      };

      await context.setBusinessLedgerStockTracking(toggle);
      assert.equal(size.isRecord, true);
      assert.equal(size.qty, 5);
      assert.equal(item.isRecord, false);
      assert.equal(item.qty, 0);

      toggle.checked = true;
      await context.setBusinessLedgerStockTracking(toggle);
      assert.equal(size.isRecord, false);
      assert.equal(size.qty, 5);
      assert.equal(item.qty, 5);
    });
    const data = context.buildBusinessLedgerData(
      [
        entry(1, "customer_deposit", 100),
        entry(2, "voucher_sale", 50),
        entry(3, "voucher_redemption", 20),
        entry(4, "supplier_advance", 30),
        entry(5, "supplier_advance_settled", 10),
        entry(6, "supplier_credit_purchase", 60),
        entry(7, "supplier_payment", 25),
        entry(8, "equipment_purchase", 40),
        entry(9, "depreciation", 5),
        entry(10, "bad_debt", 5),
        entry(11, "cash_adjustment", 5, "out"),
      ],
      [
        {
          id: 1,
          itemId: 1,
          itemName: "Credit item",
          qty: 2,
          priceUsed: 30,
          buyPrice: 10,
          paymentMethod: "credit",
        },
      ],
      [{ id: 1, type: "payment", amount: 10, paymentMethod: "mpesa" }],
      [
        { id: 1, qty: 3, buyPrice: 10 },
        { id: 2, isRecord: true, qty: 50, buyPrice: 20 },
        { id: 3, isShoe: true, qty: 2, buyPrice: 12 },
      ],
      [{ id: 5, itemId: 3, qty: 2, buyPrice: 15 }],
    );

    assert.equal(data.moneyIn, 160);
    assert.equal(data.moneyOut, 100);
    assert.equal(data.currentBalance, 60);
    assert.equal(data.customerDeposits, 100);
    assert.equal(data.vouchers, 30);
    assert.equal(data.supplierAdvances, 20);
    assert.equal(data.supplierPayables, 35);
    assert.equal(data.customerReceivables, 25);
    assert.equal(data.equipment, 35);
    assert.equal(data.stockValue, 60);
    assert.equal(data.unknownStockCostCount, 0);
    assert.equal(
      data.entries.find((row) => row.id === "sale_1").direction,
      "memo",
    );
  });

  test(`historical stock valuation reconstructs movements and flags dates before baselines in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const items = [
      {
        id: 1,
        name: "Rice",
        qty: 3,
        buyPrice: 10,
        createdAt: "2026-01-01",
      },
      {
        id: 2,
        name: "Sugar",
        qty: 3,
        buyPrice: 20,
        createdAt: "2026-01-01",
      },
    ];
    const stockMoves = [
      {
        itemId: 1,
        delta: 5,
        reason: "migrate",
        source: "backfill",
        createdAt: "2026-12-01T10:00:00.000Z",
      },
      {
        itemId: 1,
        delta: -2,
        reason: "sale",
        businessDate: "2026-12-10",
        createdAt: "2026-12-10T10:00:00.000Z",
      },
      {
        itemId: 2,
        delta: 3,
        reason: "migrate",
        source: "backfill",
        createdAt: "2026-12-07T10:00:00.000Z",
      },
    ];

    const beforeSugarBaseline = context.businessLedgerStockValuationAtDate(
      items,
      [],
      stockMoves,
      [],
      "2026-12-05",
    );
    assert.equal(beforeSugarBaseline.value, 50);
    assert.equal(beforeSugarBaseline.unknownHistoryCount, 1);
    assert.equal(beforeSugarBaseline.rows[0].quantity, 5);
    assert.equal(beforeSugarBaseline.rows[1].quantity, null);

    const afterBothBaselines = context.businessLedgerStockValuationAtDate(
      items,
      [],
      stockMoves,
      [],
      "2026-12-11",
    );
    assert.equal(afterBothBaselines.value, 90);
    assert.equal(afterBothBaselines.unknownHistoryCount, 0);
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(afterBothBaselines.rows.map((row) => row.quantity)),
      ),
      [3, 3],
    );
  });

  test(`ledger allocates split payments without counting record-only stock in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const transfer = {
      id: 1,
      type: "ledger_entry",
      ledgerType: "account_transfer",
      amount: 20,
      fromAccount: "cash",
      toAccount: "bank",
      accountingEffects: context.businessLedgerEffects(
        "account_transfer",
        20,
      ),
    };
    const data = context.buildBusinessLedgerData(
      [transfer],
      [
        {
          id: 1,
          itemId: 1,
          itemName: "Tracked goods",
          qty: 2,
          revenue: 100,
          buyPrice: 20,
          paymentMethod: "cash",
          paymentBreakdown: [
            { method: "cash", amount: 40 },
            { method: "mpesa", amount: 30 },
            { method: "credit", amount: 30 },
          ],
        },
        {
          id: 2,
          itemId: 2,
          itemName: "Record-only service",
          qty: 1,
          revenue: 50,
          buyPrice: 25,
          paymentMethod: "cash",
        },
      ],
      [],
      [
        { id: 1, qty: 5, buyPrice: 10 },
        { id: 2, isRecord: true, qty: 0, buyPrice: 25 },
      ],
      [],
    );

    assert.equal(data.moneyIn, 120);
    assert.equal(data.moneyOut, 0);
    assert.equal(data.currentBalance, 120);
    assert.equal(data.accountBalances.cash, 70, JSON.stringify(data.accountBalances));
    assert.equal(data.accountBalances.mpesa, 30);
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          data.entries
            .filter((entry) => entry.ledgerType === "account_transfer")
            .map((entry) => ({
              fromAccount: entry.fromAccount,
              toAccount: entry.toAccount,
              amount: entry.amount,
            })),
        ),
      ),
      [{ fromAccount: "cash", toAccount: "bank", amount: 20 }],
    );
    assert.equal(data.stockValue, 50);
    assert.equal(data.customerReceivables, 30);
    assert.equal(data.entries.filter((row) => row.source === "sale").length, 4);
    assert.equal(
      data.entries.find((row) => row.id === "sale_2").costOfGoodsSold,
      0,
    );
  });

  test(`ledger classifies stock drawings, shop use, and cash-count differences in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const stockDraw = context.businessLedgerEffects(
      "owner_stock_withdrawal",
      80,
    );
    const shopUse = context.businessLedgerEffects("stock_business_use", 25);
    const shortage = context.businessLedgerEffects(
      "cash_adjustment",
      7,
      "out",
    );

    assert.equal(stockDraw.cash, 0);
    assert.equal(stockDraw.ownerEquity, -80);
    assert.equal(shopUse.cash, 0);
    assert.equal(shopUse.expenses, 25);
    assert.equal(shortage.cash, -7);
    assert.equal(shortage.expenses, 7);
  });

  test(`ledger treats deposits and vouchers as prepaid sale tenders in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (id, ledgerType, amount) => ({
      id,
      type: "ledger_entry",
      ledgerType,
      amount,
      accountingEffects: context.businessLedgerEffects(ledgerType, amount),
    });
    const data = context.buildBusinessLedgerData(
      [entry(1, "customer_deposit", 100), entry(2, "voucher_sale", 50)],
      [
        {
          id: 1,
          qty: 1,
          revenue: 30,
          buyPrice: 10,
          paymentMethod: "customer_deposit",
        },
        {
          id: 2,
          qty: 1,
          revenue: 20,
          buyPrice: 5,
          paymentMethod: "voucher",
        },
      ],
    );
    const appliedDeposit = context.businessLedgerEffects(
      "customer_deposit_applied",
      15,
    );
    const redeemedVoucher = context.businessLedgerEffects(
      "voucher_redemption",
      10,
    );

    assert.equal(data.moneyIn, 150);
    assert.equal(data.moneyOut, 0);
    assert.equal(data.customerDeposits, 70);
    assert.equal(data.vouchers, 30);
    assert.equal(data.entries.find((row) => row.id === "sale_1").direction, "memo");
    assert.equal(appliedDeposit.cash, 0);
    assert.equal(appliedDeposit.customerDeposits, -15);
    assert.equal(appliedDeposit.customerReceivables, -15);
    assert.equal(redeemedVoucher.vouchers, -10);
    assert.equal(redeemedVoucher.customerReceivables, -10);
  });

  test(`ledger add action opens the entry form in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const panel = { hidden: true };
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
    vm.runInContext(extractFunction(source, "openBusinessLedgerForm"), context);

    context.openBusinessLedgerForm();

    assert.equal(panel.hidden, false);
    assert.equal(field.focused, true);
    assert.equal(field.scrolled, true);
  });

  test(`ledger adjustment options reflect their selected direction in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const options = [
      { value: "cash_adjustment", textContent: "+ Cash-count over / short" },
      {
        value: "stock_count_adjustment",
        textContent: "+ Physical stock-count adjustment",
      },
    ];
    let direction = "out";
    const context = vm.createContext({
      document: {
        getElementById(id) {
          if (id === "ledger-type") return { options };
          if (id === "ledger-adjustment-direction") return { value: direction };
          return null;
        },
      },
    });
    vm.runInContext(
      extractFunction(source, "updateBusinessLedgerOptionSigns"),
      context,
    );

    context.updateBusinessLedgerOptionSigns();
    assert.match(options[0].textContent, /^− /);
    assert.match(options[1].textContent, /^− /);

    direction = "in";
    context.updateBusinessLedgerOptionSigns();
    assert.match(options[0].textContent, /^\+ /);
    assert.match(options[1].textContent, /^\+ /);
  });

  test(`cash flow dropdown contains only the requested categories in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    const selectStart = html.indexOf('id="ledger-type"');
    const selectEnd = html.indexOf("</select>", selectStart);
    assert.notEqual(selectStart, -1);
    assert.notEqual(selectEnd, -1);
    const selectHtml = html.slice(selectStart, selectEnd);
    const options = [
      ...selectHtml.matchAll(
        /<option value="([^"]+)">([^<]+)<\/option>/g,
      ),
    ].filter(([, value]) => value);

    assert.deepEqual(
      options.map(([, value, label]) => [value, label]),
      [
        ["stock_purchase", "− Stocking"],
        ["injection", "+ Cash Injection"],
        ["withdrawal", "− Personal withdrawal"],
        ["wages", "− Daily Wage"],
        ["customer_payment", "+ Customer Debt Payment"],
        ["rent", "− Rent"],
        ["expense", "− Shop Expenses"],
        ["damages", "− Damages"],
        ["personal_usage", "− Personal Usage"],
        ["other_income", "+ Other"],
        ["customer_deposit", "+ Customer deposit received"],
        ["customer_deposit_applied", "− Customer deposit applied"],
        ["customer_deposit_refund", "− Customer deposit refunded"],
        ["equipment_purchase", "− Equipment purchased"],
        ["equipment_contribution", "+ Owner contributed equipment"],
        ["depreciation", "− Equipment depreciation"],
        ["account_transfer", "Account transfer"],
        ["cash_adjustment", "Cash-count adjustment"],
        ["loan_received", "+ Loan received"],
        ["loan_repayment", "− Loan repayment"],
        ["supplier_advance", "− Supplier advance paid"],
        ["supplier_payment", "− Supplier payable paid"],
        ["tax_collected", "+ Tax collected"],
        ["tax_remittance", "− Tax remittance"],
      ],
    );
  });

  test(`requested cash flow categories have matching balance effects in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const effect = (type) => context.businessLedgerEffects(type, 10);

    assert.equal(effect("stock_purchase").cash, -10);
    assert.equal(effect("stock_purchase").ownerEquity, 0);
    assert.equal(effect("injection").cash, 10);
    assert.equal(effect("withdrawal").cash, -10);
    assert.equal(effect("withdrawal").ownerEquity, -10);
    assert.equal(effect("wages").cash, -10);
    assert.equal(effect("wages").expenses, 10);
    assert.equal(effect("customer_payment").cash, 10);
    assert.equal(effect("customer_payment").customerReceivables, -10);
    for (const type of ["rent", "expense", "damages"]) {
      assert.equal(effect(type).cash, -10);
      assert.equal(effect(type).expenses, 10);
    }
    assert.equal(effect("personal_usage").cash, -10);
    assert.equal(effect("personal_usage").ownerEquity, -10);
    assert.equal(effect("other_income").cash, 10);
    assert.equal(effect("other_income").income, 10);
  });

  test(`Available Funds combines Cash, M-Pesa, Till, Pochi, and Bank movements in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const entry = (id, ledgerType, amount, account, extra = {}) => ({
      id,
      type: "ledger_entry",
      ledgerType,
      amount,
      account,
      accountingEffects: context.businessLedgerEffects(ledgerType, amount),
      ...extra,
    });
    const data = context.buildBusinessLedgerData(
      [
        entry(1, "injection", 100, "cash"),
        entry(2, "other_income", 50, "mpesa"),
        entry(3, "other_income", 25, "till"),
        entry(4, "account_transfer", 10, "cash", {
          fromAccount: "cash",
          toAccount: "till",
        }),
      ],
      [],
    );
    const summary = context.businessLedgerSummaryForFilters(
      data,
      data.entries,
      data.entries,
      "all",
    );

    assert.equal(data.accountBalances.cash, 90);
    assert.equal(data.accountBalances.mpesa, 50);
    assert.equal(data.accountBalances.till, 35);
    assert.equal(summary.currentBalance, 175);
  });

  test(`multiple restocks add each purchase to Money Out in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const data = context.buildBusinessLedgerData(
      [
        { id: 1, type: "stock_purchase", amount: 30 },
        { id: 2, type: "stock_purchase", amount: 45 },
      ],
      [],
    );

    assert.equal(data.moneyOut, 75);
    assert.equal(data.currentBalance, -75);
  });

  test(`ledger transactions render in a compact table in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const list = { innerHTML: "" };
    const financeEntry = {
      id: 1,
      type: "ledger_entry",
      ledgerType: "expense",
      amount: 850,
      cashFlowType: "Cleaning supplies",
      description: "Till was short <KES 850>",
      date: "2026-12-13",
      accountingEffects: context.businessLedgerEffects("expense", 850),
    };
    context.dbAll = async (store) =>
      store === "finances" ? [financeEntry] : [];
    context.document = {
      getElementById(id) {
        return id === "business-ledger-list" ? list : null;
      },
    };
    context._businessLedgerFilter = "all";
    context.todayDateStr = () => "2026-12-16";
    context.fmt = (value) => String(value);
    context.fmtN = (value) => String(value);
    context.escapeHtml = (value) =>
      String(value).replace(/[&<>"']/g, (character) => {
        const entities = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        };
        return entities[character];
      });
    context.updateBusinessLedgerForm = () => {};
    vm.runInContext(
      "async " + extractFunction(source, "renderBusinessLedger"),
      context,
    );

    await context.renderBusinessLedger();

    assert.match(list.innerHTML, /<table class="business-ledger-table"/);
    assert.match(list.innerHTML, /<th>Date<\/th>/);
    assert.match(list.innerHTML, /<th>Transaction<\/th>/);
    assert.match(list.innerHTML, /<th class="business-ledger-amount">Amount<\/th>/);
    assert.match(list.innerHTML, /Cleaning supplies/);
    assert.match(list.innerHTML, /Till was short &lt;KES 850&gt;/);
    assert.doesNotMatch(list.innerHTML, /Till was short <KES 850>/);
    assert.match(list.innerHTML, /−850/);
  });

  test(`ledger date and direction filters combine in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const list = { innerHTML: "" };
    const elements = new Map([
      ["business-ledger-list", list],
      ["ledger-period-filter", { value: "custom" }],
      ["ledger-custom-from", { value: "2026-12-14" }],
      ["ledger-custom-to", { value: "2026-12-15" }],
      ["ledger-custom-range", { hidden: false }],
      ["ledger-money-in", { textContent: "" }],
      ["ledger-money-out", { textContent: "" }],
      ["ledger-net", { textContent: "", className: "" }],
      ["ledger-net-position", { textContent: "" }],
      ["ledger-supplier-payables", { textContent: "" }],
      ["ledger-customer-deposits", { textContent: "" }],
    ]);
    const transactions = [
      {
        id: 1,
        type: "ledger_entry",
        ledgerType: "other_income",
        amount: 25,
        cashFlowType: "In-range income",
        date: "2026-12-14",
      },
      {
        id: 2,
        type: "ledger_entry",
        ledgerType: "expense",
        amount: 10,
        cashFlowType: "In-range expense",
        date: "2026-12-15",
      },
      {
        id: 3,
        type: "ledger_entry",
        ledgerType: "other_income",
        amount: 30,
        cashFlowType: "Out-of-range income",
        date: "2026-12-16",
      },
      {
        id: 4,
        type: "ledger_entry",
        ledgerType: "customer_deposit",
        amount: 5,
        cashFlowType: "In-range customer deposit",
        date: "2026-12-14",
      },
      {
        id: 5,
        type: "ledger_entry",
        ledgerType: "customer_deposit",
        amount: 9,
        cashFlowType: "Out-of-range customer deposit",
        date: "2026-12-16",
      },
      {
        id: 6,
        type: "ledger_entry",
        ledgerType: "supplier_credit_purchase",
        amount: 12,
        cashFlowType: "In-range supplier credit",
        date: "2026-12-15",
      },
      {
        id: 7,
        type: "ledger_entry",
        ledgerType: "supplier_credit_purchase",
        amount: 40,
        cashFlowType: "Out-of-range supplier credit",
        date: "2026-12-16",
      },
    ];
    context.dbAll = async (store) =>
      store === "finances" ? transactions : [];
    context.document = {
      getElementById: (id) => elements.get(id) || null,
    };
    context.todayDateStr = () => "2026-12-16";
    context._businessLedgerFilter = "in";
    context.fmt = (value) => String(value);
    context.fmtN = (value) => String(value);
    context.escapeHtml = String;
    context.updateBusinessLedgerForm = () => {};
    vm.runInContext(
      "async " + extractFunction(source, "renderBusinessLedger"),
      context,
    );

    await context.renderBusinessLedger();

    assert.match(list.innerHTML, /In-range income/);
    assert.doesNotMatch(list.innerHTML, /In-range expense|Out-of-range income/);
    assert.equal(elements.get("ledger-custom-range").hidden, false);
    assert.equal(elements.get("ledger-money-in").textContent, "30");
    assert.equal(elements.get("ledger-money-out").textContent, "0");
    assert.equal(elements.get("ledger-net").textContent, "20");
    assert.equal(elements.get("ledger-net-position").textContent, "3");
    assert.equal(elements.get("ledger-supplier-payables").textContent, "12");
    assert.equal(elements.get("ledger-customer-deposits").textContent, "5");
  });

  test(`ledger form uses automatic dates and transaction notes in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    const app = fs.readFileSync(appPath, "utf8");
    assert.match(html, /<textarea[\s\S]*?id="ledger-desc"/);
    assert.match(html, /Notes \*/);
    assert.doesNotMatch(html, /id="ledger-flow-type"|id="ledger-date"/);
    assert.match(html, /Cash flow type \*/);
    assert.doesNotMatch(html, /Accounting treatment|Notes \/ description/);
    assert.doesNotMatch(
      html,
      /Sales, credit payments, and inventory restocks are linked from their modules/,
    );
    assert.match(app, /const date = todayDateStr\(\);/);
    assert.match(html, /id="ledger-party"/);
    assert.match(html, /id="ledger-reference"/);
    assert.match(html, /id="ops-finances-slot"/);
    assert.match(html, /class="[^"]*day-ledger-entry-panel/);
    assert.doesNotMatch(html, /Add Record|Record another business transaction/);
    assert.doesNotMatch(html, /class="ops-tabs"/);
    assert.doesNotMatch(html, /ops-tab-finance|page-finance|saveFinanceEntry/);
    assert.doesNotMatch(
      app,
      /renderFinancePage|saveFinanceEntry|reconcileFinances|deleteFinanceEntry|filterFinance/,
    );
    assert.match(html, /id="ledger-period-filter"[\s\S]*?onchange="changeBusinessLedgerPeriod/);
    assert.match(html, /id="ledger-custom-from"[\s\S]*?onchange="changeBusinessLedgerCustomRange/);
    assert.match(html, /id="ledger-custom-to"[\s\S]*?onchange="changeBusinessLedgerCustomRange/);
  });

  test(`ledger summary presents balances in compact tables in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    const app = fs.readFileSync(appPath, "utf8");
    const filterPosition = html.indexOf('class="ledger-top-filters"');
    const summaryPosition = html.indexOf('class="bs-dashboard"');
    const entryPosition = html.indexOf('id="ledger-entry-panel"');
    assert.ok(filterPosition >= 0);
    assert.ok(summaryPosition >= 0);
    assert.ok(filterPosition < summaryPosition);
    assert.ok(entryPosition >= 0);
    assert.doesNotMatch(html, /<option value="today" selected>Today<\/option>/);
    assert.match(html, /<option value="all" selected>All<\/option>/);
    assert.doesNotMatch(
      html,
      /Transaction history|business-ledger-history-panel|business-ledger-list/,
    );
    assert.doesNotMatch(html, /id="ledger-filter-(?:all|in|out|memo)"/);
    for (const id of [
      "bs-funds",
      "bs-stock",
      "bs-receivables",
      "bs-net-worth",
    ])
      assert.match(html, new RegExp(`id="${id}"`));
    assert.match(html, /Available Funds/);
    assert.match(html, /As at/);
    assert.doesNotMatch(html, /Cash Balance/);
    assert.doesNotMatch(html, /Supplier Payables|Customer Deposits Owed/);
    assert.doesNotMatch(
      html,
      /<th scope="row">Locked<\/th>|id="day-opening-locked-at"/,
    );
    assert.doesNotMatch(html, /class="ledger-add-entry-btn"/);
    assert.match(html, /id="ledger-entry-panel"[^>]*\shidden(?:\s|>)/);
    const css = fs.readFileSync(
      path.join(path.dirname(appPath), "app.css"),
      "utf8",
    );
    assert.match(
      css,
      /\.ledger-history-controls \.add-select \{\s*width:\s*100px;[\s\S]*?height:\s*23px;[\s\S]*?font-size:\s*10px;/,
    );
    assert.match(
      css,
      /\.ledger-custom-range \.add-input \{\s*width:\s*100%;[\s\S]*?height:\s*23px;[\s\S]*?font-size:\s*10px;/,
    );
    assert.match(html, /class="bs-dashboard"/);
    assert.match(html, /1\. Available Funds/);
    assert.match(html, /2\. Inventory \/ Stock Position/);
    assert.match(
      html,
      /<details id="day-financial-summary" class="day-card day-overview-card">/,
    );
    assert.doesNotMatch(
      html,
      /id="day-header-bar"|id="day-business-status"|day-status-pill|Day activities/,
    );
    assert.match(
      html,
      /<div id="day-compat-data" hidden>[\s\S]*?<span id="day-banner-title" style="display: none"><\/span>[\s\S]*?<span id="day-status-badge" style="display: none"><\/span>/,
    );
    assert.match(
      html,
      /<\/details>\s*<!--[\s\S]*?-->\s*<div id="day-step-open"/,
    );
    assert.doesNotMatch(html, /<details id="day-financial-summary"[^>]*\bopen\b/);
    assert.match(html, /<summary>Today's Financial Summary<\/summary>/);
    assert.match(
      html,
      /id="day-opening-locked"[\s\S]*?id="day-opening-cash"[\s\S]*?Sales Revenue[\s\S]*?id="day-revenue"[\s\S]*?id="day-money-in"[\s\S]*?id="day-money-out"/,
    );
    assert.doesNotMatch(html, /<th scope="row">Sales<\/th>/);
    assert.doesNotMatch(html, /id="day-profit"|id="day-margin-pct"/);
    assert.equal((html.match(/<th scope="row">Money In<\/th>/g) || []).length, 1);
    assert.equal((html.match(/<th scope="row">Money Out<\/th>/g) || []).length, 1);
    assert.doesNotMatch(html, /data-ledger-card="moneyIn"|data-ledger-card="moneyOut"/);
    const daySummary = html.match(
      /<details id="day-financial-summary" class="day-card day-overview-card">[\s\S]*?<\/details>/,
    );
    assert.ok(daySummary);
    for (const id of ["day-opening-cash", "day-opening-till", "day-opening-mpesa"])
      assert.match(
        daySummary[0],
        new RegExp(
          `<input id="${id}"[^>]*class="day-recon-input day-summary-input day-opening-summary-input"[^>]*disabled`,
        ),
      );
    const daySummaryTable = daySummary[0].match(
      /<table\b[^>]*id="day-sales-details"[\s\S]*?<\/table>/,
    );
    assert.ok(daySummaryTable);
    assert.doesNotMatch(daySummaryTable[0], /<thead>|scope="col"/);
    assert.match(daySummary[0], /id="day-reconcile-fields" style="display: none"/);
    for (const id of ["cl-cash", "cl-till", "cl-mpesa"])
      assert.match(
        daySummary[0],
        new RegExp(
          `<td><input id="${id}"[^>]*class="day-recon-input day-summary-input"`,
        ),
      );
    assert.match(
      daySummary[0],
      /<th colspan="2" scope="rowgroup">Closing Balances<\/th>[\s\S]*?<button onclick="reconcileDay\(\)" class="day-recon-btn">Reconcile Day<\/button>/,
    );
    assert.match(daySummary[0], /Opening Balances[\s\S]*?Closing Balances/);
    assert.match(
      daySummary[0],
      /class="day-opening-unlock-btn"[\s\S]*?onclick="unlockOpeningBalances\(\)"[\s\S]*?>Unlock<\/button>/,
    );
    assert.match(
      daySummary[0],
      /id="day-opening-lock-btn"[\s\S]*?onclick="lockOpeningBalances\(\)"[\s\S]*?>Lock<\/button>/,
    );
    assert.doesNotMatch(
      daySummary[0],
      /aria-label="Edit sales records"|>Edit<\/button>/,
    );
    assert.match(
      daySummary[0],
      /onclick="openBusinessLedgerForm\(\)" aria-label="Record cash flow">Record Cash Flow <span class="day-summary-action-arrow" aria-hidden="true">↓<\/span><\/button>/,
    );
    const addCashFlowPosition = daySummary[0].indexOf("Record Cash Flow");
    const formSlotPosition = daySummary[0].indexOf('id="day-cash-flow-form-slot"');
    const closingBalancesPosition = daySummary[0].indexOf("Closing Balances");
    assert.ok(addCashFlowPosition >= 0);
    assert.ok(addCashFlowPosition < formSlotPosition);
    assert.ok(formSlotPosition < closingBalancesPosition);
    assert.ok(daySummary[0].indexOf("</table>") < formSlotPosition);
    assert.equal(
      (daySummary[0].match(/onclick="openBusinessLedgerForm\(\)"/g) || []).length,
      1,
    );
    assert.doesNotMatch(
      html,
      /Closing balances locked - business day remains OPEN/,
    );
    assert.match(
      html,
      /<button\s+onclick="dayStartOver\(\)"[\s\S]*?Unlock Closing Balances/,
    );
    assert.match(
      fs.readFileSync(appPath, "utf8"),
      /Unlock today's closing balances and clear the reconciliation/,
    );
    assert.doesNotMatch(html, /id="day-step-close-btn"|id="day-step-closing-form"/);
    assert.match(css, /\.ledger-summary-table\s*\{/);
    assert.match(css, /\.finance-summary-table\s*\{/);
    assert.match(css, /\.day-overview-card\s*\{/);
    assert.match(
      css,
      /\.day-summary-table \.day-overview-section th\s*\{[\s\S]*?border-top:\s*2px solid var\(--accent\)/,
    );
    assert.match(
      css,
      /\.day-summary-table #day-opening-locked \+ tbody > tr:first-child > \*\s*\{\s*border-top:\s*2px solid var\(--accent\)/,
    );
    assert.match(css, /\.day-opening-unlock-btn\s*\{/);
    assert.match(
      css,
      /\.day-opening-summary-input:disabled\s*\{[\s\S]*?background:\s*var\(--surface2\)/,
    );
    assert.match(css, /\.day-summary-action\s*\{/);
    assert.match(
      css,
      /\.day-summary-record-row td\s*\{[\s\S]*?text-align:\s*center/,
    );
    assert.match(css, /\.day-summary-action-arrow\s*\{/);
    assert.match(css, /\.day-ledger-entry-grid\s*\{[\s\S]*?repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(css, /@media \(max-width: 520px\)\s*\{[\s\S]*?\.day-ledger-entry-grid/);
    assert.match(
      css,
      /#day-cash-flow-form-slot > #ledger-entry-panel\s*\{[\s\S]*?position:\s*static[\s\S]*?height:\s*auto[\s\S]*?overflow:\s*visible/,
    );
    assert.match(
      css,
      /\.ledger-summary-table-wrap\s*\{[\s\S]*?border:\s*1px solid var\(--accent-light\)/,
    );
    assert.match(
      css,
      /\.ledger-summary-table thead th\s*\{[\s\S]*?background:\s*var\(--accent-light\)[\s\S]*?color:\s*var\(--accent\)/,
    );
    assert.match(
      css,
      /\.finance-summary-table thead th\s*\{[\s\S]*?background:\s*var\(--accent-light\)[\s\S]*?color:\s*var\(--accent\)/,
    );
    assert.match(
      css,
      /\.day-overview-card > summary\s*\{[\s\S]*?color:\s*var\(--accent\)[\s\S]*?background:\s*var\(--accent-light\)/,
    );
    assert.match(
      css,
      /\.day-card\.day-overview-card\s*\{[\s\S]*?border-color:\s*var\(--accent-light\)/,
    );
    assert.doesNotMatch(css, /#page-business-ledger > #ledger-entry-panel/);
    for (const key of [
      "availableFunds",
      "otherAssets",
      "liabilities",
      "periodMovements",
    ])
      assert.match(
        html,
        new RegExp(`showBusinessLedgerCardInfo\\('${key}'\\)`),
      );
    assert.match(
      html,
      /showBusinessLedgerCardEntries\('trackedStock'\)/,
    );
    assert.match(html, /class="bs-dashboard"/);
    assert.match(html, /class="bs-detail-grid"/);
    assert.match(html, /bs-section-info/);
    assert.match(html, /<dialog id="business-ledger-info-dialog"/);
    assert.match(html, /id="business-ledger-info-calculation"/);
    assert.match(html, /id="business-ledger-info-entries"/);
    assert.match(html, /id="business-ledger-info-view-entries"/);
    assert.match(html, /id="ledger-stock-details-header"/);
    assert.match(html, /Stock Cost details/);
    assert.match(html, /id="ledger-stock-details-total-cost"/);
    assert.match(html, /id="ledger-stock-details-item-count"/);
    assert.match(html, /id="ledger-stock-details-unit-count"/);
    assert.match(
      html,
      /aria-label="Information about Other Assets" onclick="showBusinessLedgerCardInfo\('otherAssets'\)"/,
    );
    assert.match(
      html,
      /aria-label="Information about Liabilities" onclick="showBusinessLedgerCardInfo\('liabilities'\)"/,
    );
    assert.match(
      html,
      /aria-label="Information about Other \/ Period Movements" onclick="showBusinessLedgerCardInfo\('periodMovements'\)"/,
    );
  });

  test(`ledger card info opens the matching explanation in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const openedEntries = [];
    context.showBusinessLedgerCardEntries = (key) => openedEntries.push(key);
    const elements = {
      "business-ledger-info-dialog": {
        open: false,
        showModal() {
          this.open = true;
        },
      },
      "business-ledger-info-title": { textContent: "" },
      "business-ledger-info-calculation": { hidden: true, textContent: "" },
      "business-ledger-info-description": { textContent: "" },
      "business-ledger-info-entries": { hidden: false },
      "business-ledger-info-view-entries": { hidden: true, onclick: null },
    };
    context.document = {
      getElementById: (id) => elements[id] || null,
    };

    const cardInfo = vm.runInContext("BUSINESS_LEDGER_CARD_INFO", context);
    assert.match(cardInfo.otherAssets.calculation, /Customer receivables.*supplier advances.*equipment.*stock-cost adjustments/);
    assert.match(cardInfo.liabilities.calculation, /Supplier debts.*customer deposits.*customer credit held.*loans.*taxes payable.*account overdrafts/);
    assert.match(cardInfo.periodMovements.description, /period totals.*not current balances or profit/);
    for (const [key, info] of Object.entries(cardInfo)) {
      elements["business-ledger-info-dialog"].open = false;
      context.showBusinessLedgerCardInfo(key);
      assert.equal(elements["business-ledger-info-dialog"].open, true);
      assert.equal(elements["business-ledger-info-title"].textContent, info.title);
      assert.equal(
        elements["business-ledger-info-calculation"].textContent,
        info.calculation,
      );
      assert.equal(elements["business-ledger-info-calculation"].hidden, false);
      assert.equal(
        elements["business-ledger-info-description"].textContent,
        info.description,
      );
      assert.equal(elements["business-ledger-info-entries"].hidden, true);
      assert.equal(
        elements["business-ledger-info-view-entries"].hidden,
        false,
      );
      elements["business-ledger-info-view-entries"].onclick();
    }
    assert.deepEqual(openedEntries, Object.keys(cardInfo));

    assert.throws(
      () => context.showBusinessLedgerCardInfo("unknown"),
      /Unknown Business Ledger card information/,
    );
  });

  test(`Available Funds counts split-tender sales once in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const splitTender = (id, income) => ({
      id,
      source: "sale",
      sourceId: 44,
      ledgerType: "sale",
      date: "2027-12-26",
      label: "Sale",
      amount: income ? 4466 : 1000,
      cashEffect: income ? 3466 : 0,
      poolEffect: income ? 3466 : 0,
      accountingEffects: { cash: income ? 3466 : 0, income },
    });
    const rows = context.businessLedgerCardEntryRows(
      "availableFunds",
      {
        entries: [splitTender("sale-44-tender-1", 4466), splitTender("sale-44-tender-2", 0)],
        balanceAnchors: [],
      },
      [],
      [],
      {
        period: "all",
        historyRange: { from: null, to: "2027-12-26" },
        today: "2027-12-26",
      },
    );
    assert.deepEqual(
      Array.from(rows, (row) =>
        Array.from([row.date, row.label, row.amount]),
      ),
      [["2027-12-26", "Sales", 4466]],
    );
  });

  test(`ledger card click details show matching sales safely in ${path.relative(root, appPath)}`, async () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const elements = {
      "business-ledger-info-dialog": {
        open: false,
        showModal() {
          this.open = true;
        },
      },
      "business-ledger-info-title": { textContent: "" },
      "business-ledger-info-calculation": { hidden: false, textContent: "" },
      "business-ledger-info-description": { textContent: "" },
      "business-ledger-info-entries": { hidden: true, innerHTML: "" },
      "business-ledger-info-view-entries": { hidden: false },
    };
    let openCount = 0;
    elements["business-ledger-info-dialog"].showModal = function () {
      this.open = true;
      openCount += 1;
    };
    context.dbAll = async (store) =>
      ({
        finances: [],
        sales: [
          {
            id: 8,
            itemId: 1,
            itemName: "<script>Rice</script>",
            qty: 2,
            buyPrice: 10,
            revenue: 30,
            paymentMethod: "cash",
            businessDate: "2026-12-16",
          },
        ],
        customer_txns: [],
        items: [{ id: 1, name: "Rice", qty: 3, buyPrice: 10 }],
        shoe_sizes: [],
      })[store] || [];
    context.document = {
      getElementById: (id) => elements[id] || null,
    };
    context.todayDateStr = () => "2026-12-16";
    context._businessLedgerFilter = "all";
    context.fmtN = (value) => String(value);
    context.escapeHtml = (value) =>
      String(value).replace(/[&<>"']/g, (character) => {
        const entities = {
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        };
        return entities[character];
      });

    await context.showBusinessLedgerCardEntries("moneyIn");

    assert.equal(elements["business-ledger-info-dialog"].open, true);
    assert.equal(
      elements["business-ledger-info-title"].textContent,
      "Money In details",
    );
    assert.equal(elements["business-ledger-info-calculation"].hidden, true);
    assert.equal(
      elements["business-ledger-info-description"].textContent,
      "1 tracked entry — Transactions matching the selected period and direction.",
    );
    assert.match(elements["business-ledger-info-entries"].innerHTML, /\+30/);
    assert.match(
      elements["business-ledger-info-entries"].innerHTML,
      /&lt;script&gt;Rice&lt;\/script&gt;/,
    );
    assert.doesNotMatch(
      elements["business-ledger-info-entries"].innerHTML,
      /<script>Rice<\/script>/,
    );
    assert.equal(elements["business-ledger-info-view-entries"].hidden, true);
    await context.showBusinessLedgerCardEntries("moneyIn");
    assert.equal(openCount, 1);
  });

  test(`ledger summary table buttons open matching details in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const buttons = ["availableFunds", "netPosition"].map((ledgerCard) => ({
      ledgerCard,
      onclick: null,
    }));
    const rows = buttons.map((button) => ({
      dataset: { ledgerCard: button.ledgerCard },
      querySelector: () => button,
    }));
    const openedCards = [];
    context.showBusinessLedgerCardEntries = (key) => {
      openedCards.push(key);
    };
    context.document = {
      getElementById: () => ({ querySelectorAll: () => rows }),
    };

    context.bindBusinessLedgerSummaryActions();
    buttons.forEach((button) => button.onclick());
    assert.deepEqual(openedCards, ["availableFunds", "netPosition"]);
  });

  test(`stock cost entries open their item details in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const openedIds = [];
    let closed = false;
    context.document = {
      getElementById: () => ({
        open: true,
        close: () => {
          closed = true;
        },
      }),
    };
    context.openSheet = (itemId) => openedIds.push(itemId);

    context.openBusinessLedgerStockEntry("3");

    assert.equal(closed, true);
    assert.deepEqual(openedIds, [3]);
  });
}

test("Production bulk conversion preserves stock and historical sale modes", async () => {
  const source = fs.readFileSync(
    path.join(root, "plugins", "sync-core", "src", "sync-engine.js"),
    "utf8",
  );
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
    confirm: () => true,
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

  assert.equal(pullOptions, undefined);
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
  const source = fs.readFileSync(
    path.join(root, "plugins", "sync-core", "src", "sync-engine.js"),
    "utf8",
  );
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
