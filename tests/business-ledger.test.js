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
  vm.runInContext(
    [
      extractFunction(historySource, "_historyDateOffset"),
      extractFunction(historySource, "_weekStartDate"),
      extractFunction(historySource, "_historyFilterRange"),
      extractFunction(historySource, "_historySaleDate"),
      extractFunction(historySource, "_saleMatchesHistoryRange"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_ACCOUNTS"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_LABELS"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_CARD_INFO"),
      extractFunction(source, "businessLedgerEffects"),
      extractFunction(source, "businessLedgerFilters"),
      extractFunction(source, "businessLedgerEntryMatchesDirection"),
      extractFunction(source, "businessLedgerEntryMatchesRange"),
      extractFunction(source, "businessLedgerSummaryForFilters"),
      "async " + extractFunction(source, "_businessLedgerTotalsForDay"),
      extractFunction(source, "showBusinessLedgerCardInfo"),
      extractFunction(source, "businessLedgerCardEntryRows"),
      "async " + extractFunction(source, "showBusinessLedgerCardEntries"),
      extractFunction(source, "arrangeBusinessLedgerSummaryCards"),
      extractFunction(source, "normalizeBusinessLedgerAccount"),
      extractFunction(source, "businessLedgerStockValue"),
      extractFunction(source, "buildBusinessLedgerData"),
    ].join("\n"),
    context,
  );
  return context;
}

for (const appPath of [
  path.join(root, "app.js"),
  path.join(root, "staging2", "app.js"),
]) {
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
      [{ itemId: 3, size: 42, qty: 2, buyPrice: 30 }],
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
    assert.equal(stockCost[1].amount, 60);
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
      availableFunds.map((row) => row.label),
      ["Opening balance", "In-range income", "In-range expense"],
    );
    assert.deepEqual(
      customerCredit.map((row) => row.label),
      ["In-range customer credit"],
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
    assert.equal(data.netBusinessPosition, 147);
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
      "ledger-date",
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
    assert.equal(elements.get("ledger-net-position").textContent, "147");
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
    assert.equal(data.accountBalances.cash, 70);
    assert.equal(data.accountBalances.mpesa, 30);
    assert.equal(data.accountBalances.bank, 20);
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
    const panel = { open: false };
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

    assert.equal(panel.open, true);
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

  test(`ledger transaction choices show their impact sign in ${path.relative(root, appPath)}`, () => {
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

    assert.ok(options.length > 0);
    for (const [, value, label] of options)
      assert.match(label, /^[+−±]\s/, `${value} should have an impact sign`);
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

  test(`ledger form separates custom cash flow type and notes in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    const app = fs.readFileSync(appPath, "utf8");
    assert.match(html, /id="ledger-flow-type"/);
    assert.match(html, /Notes \/ description \*/);
    assert.match(html, /<textarea[\s\S]*?id="ledger-desc"/);
    assert.doesNotMatch(html, /id="ledger-party"|id="ledger-reference"/);
    assert.doesNotMatch(html, /Supplier \/ customer \/ reference|Receipt \/ reference number/);
    assert.match(html, /id="ops-tab-business-ledger"/);
    assert.doesNotMatch(html, /ops-tab-finance|page-finance|saveFinanceEntry/);
    assert.doesNotMatch(
      app,
      /renderFinancePage|saveFinanceEntry|reconcileFinances|deleteFinanceEntry|filterFinance/,
    );
    assert.match(html, /id="ledger-period-filter"[\s\S]*?onchange="changeBusinessLedgerPeriod/);
    assert.match(html, /id="ledger-custom-from"[\s\S]*?onchange="changeBusinessLedgerCustomRange/);
    assert.match(html, /id="ledger-custom-to"[\s\S]*?onchange="changeBusinessLedgerCustomRange/);
  });

  test(`ledger summary exposes all balance cards in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    const app = fs.readFileSync(appPath, "utf8");
    const filterPosition = html.indexOf('class="ledger-top-filters"');
    const summaryPosition = html.indexOf('id="ledger-summary-grid"');
    const entryPosition = html.indexOf('id="ledger-entry-panel"');
    assert.ok(filterPosition >= 0);
    assert.ok(filterPosition < summaryPosition);
    assert.ok(filterPosition < entryPosition);
    assert.match(html, /<option value="all" selected>All<\/option>/);
    assert.match(
      html,
      /class="fin-filter-btn active"[\s\S]*?id="ledger-filter-all"/,
    );
    assert.match(app, /let _businessLedgerFilter = "all";/);
    assert.match(html, /class="ledger-filter-note"/);
    const historyPanel = html.match(
      /<details id="business-ledger-history-panel"[^>]*>/,
    );
    assert.ok(historyPanel);
    assert.doesNotMatch(historyPanel[0], /\sopen(?:\s|>)/);
    assert.match(html, /<summary>Transaction history<\/summary>/);
    const cardOrder = [
      "ledger-stock-value",
      "ledger-money-in",
      "ledger-net",
      "ledger-money-out",
      "ledger-net-position",
      "ledger-receivables",
      "ledger-supplier-payables",
      "ledger-customer-deposits",
    ];
    for (const id of cardOrder)
      assert.match(html, new RegExp(`id="${id}"`));
    const cardPositions = cardOrder.map((id) => html.indexOf(`id="${id}"`));
    assert.deepEqual(cardPositions, [...cardPositions].sort((a, b) => a - b));
    assert.match(html, /Available Funds/);
    assert.doesNotMatch(html, /Cash Balance/);
    assert.doesNotMatch(
      html,
      /id="ledger-opening-balance"|Deposits \/ Vouchers Owed/,
    );
    assert.doesNotMatch(html, /class="ledger-add-entry-btn"/);
    assert.match(html, /id="ledger-entry-panel"/);
    const css = fs.readFileSync(
      path.join(path.dirname(appPath), "app.css"),
      "utf8",
    );
    assert.match(css, /min-height:\s*54px/);
    assert.match(css, /white-space:\s*nowrap/);
    assert.match(css, /flex-direction:\s*column/);
    assert.match(
      css,
      /#page-business-ledger > #ledger-entry-panel\s*\{\s*grid-column:\s*2;/,
    );
    for (const key of [
      "moneyIn",
      "moneyOut",
      "availableFunds",
      "trackedStock",
      "customerCredit",
      "supplierPayables",
      "customerDeposits",
      "netPosition",
    ])
      assert.match(
        html,
        new RegExp(`showBusinessLedgerCardInfo\\('${key}'\\)`),
      );
    for (const key of [
      "moneyIn",
      "moneyOut",
      "availableFunds",
      "trackedStock",
      "customerCredit",
      "supplierPayables",
      "customerDeposits",
      "netPosition",
    ])
      assert.match(html, new RegExp(`data-ledger-card="${key}"`));
    assert.match(html, /<dialog id="business-ledger-info-dialog"/);
    assert.match(html, /id="business-ledger-info-calculation"/);
    assert.match(html, /id="business-ledger-info-entries"/);
    assert.match(html, /class="fin-kpi-row fin-kpi-grid ledger-summary-grid"/);
  });

  test(`ledger card info opens the matching explanation in ${path.relative(root, appPath)}`, () => {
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
      "business-ledger-info-calculation": { textContent: "" },
      "business-ledger-info-description": { textContent: "" },
      "business-ledger-info-entries": { hidden: false },
    };
    context.document = {
      getElementById: (id) => elements[id] || null,
    };

    const cardInfo = vm.runInContext("BUSINESS_LEDGER_CARD_INFO", context);
    for (const [key, info] of Object.entries(cardInfo)) {
      elements["business-ledger-info-dialog"].open = false;
      context.showBusinessLedgerCardInfo(key);
      assert.equal(elements["business-ledger-info-dialog"].open, true);
      assert.equal(elements["business-ledger-info-title"].textContent, info.title);
      assert.equal(
        elements["business-ledger-info-calculation"].textContent,
        info.calculation,
      );
      assert.equal(
        elements["business-ledger-info-description"].textContent,
        info.description,
      );
      assert.equal(elements["business-ledger-info-entries"].hidden, true);
    }
    assert.throws(
      () => context.showBusinessLedgerCardInfo("unknown"),
      /Unknown Business Ledger card information/,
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
      "business-ledger-info-calculation": { textContent: "" },
      "business-ledger-info-description": { textContent: "" },
      "business-ledger-info-entries": { hidden: true, innerHTML: "" },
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
      })[store];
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
    assert.equal(elements["business-ledger-info-calculation"].textContent, "1 entry");
    assert.match(elements["business-ledger-info-entries"].innerHTML, /\+30/);
    assert.match(
      elements["business-ledger-info-entries"].innerHTML,
      /&lt;script&gt;Rice&lt;\/script&gt;/,
    );
    assert.doesNotMatch(
      elements["business-ledger-info-entries"].innerHTML,
      /<script>Rice<\/script>/,
    );
  });

  test(`ledger summary groups red and green cards in separate columns in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const cards = ["green", "red", "red", "green"].map((color) => ({
      classList: { contains: (name) => name === color },
      dataset: {},
      style: {},
    }));
    context.document = {
      getElementById: () => ({
        querySelectorAll: () => cards,
      }),
    };

    context.arrangeBusinessLedgerSummaryCards();

    assert.deepEqual(
      cards.map(({ style }) => [style.gridColumn, style.gridRow]),
      [
        ["1", "1"],
        ["2", "1"],
        ["2", "2"],
        ["1", "2"],
      ],
    );
  });

  test(`ledger summary cards open their detail dialog by click or keyboard in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = loadLedgerModel(source);
    const card = {
      dataset: { ledgerCard: "moneyIn" },
      classList: { contains: () => false },
      style: {},
      setAttribute() {},
    };
    let openedCard = "";
    context.showBusinessLedgerCardEntries = (key) => {
      openedCard = key;
    };
    context.document = {
      getElementById: () => ({ querySelectorAll: () => [card] }),
    };

    context.arrangeBusinessLedgerSummaryCards();
    card.onclick({ target: { closest: () => null } });
    assert.equal(openedCard, "moneyIn");

    openedCard = "";
    let prevented = false;
    card.onkeydown({
      target: card,
      key: "Enter",
      preventDefault() {
        prevented = true;
      },
    });
    assert.equal(openedCard, "moneyIn");
    assert.equal(prevented, true);
  });
}
