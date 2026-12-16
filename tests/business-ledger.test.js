const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");

function extractFunction(source, name) {
  const start = source.lastIndexOf(`function ${name}(`);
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

function extractConst(source, name) {
  const start = source.indexOf(`const ${name} =`);
  assert.notEqual(start, -1, `Expected const ${name} to exist`);
  let braces = 0;
  let brackets = 0;
  let parentheses = 0;
  let quote = "";
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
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
      braces += 1;
    } else if (character === "}") {
      braces -= 1;
    } else if (character === "[") {
      brackets += 1;
    } else if (character === "]") {
      brackets -= 1;
    } else if (character === "(") {
      parentheses += 1;
    } else if (character === ")") {
      parentheses -= 1;
    } else if (
      character === ";" &&
      braces === 0 &&
      brackets === 0 &&
      parentheses === 0
    ) {
      return source.slice(start, index + 1);
    }
  }
  throw new Error(`Could not find the end of const ${name}`);
}

function createLedgerContext(source) {
  const context = vm.createContext({
    todayDateStr: () => "2026-12-16",
  });
  for (const name of [
    "BUSINESS_LEDGER_ACCOUNTS",
    "BUSINESS_LEDGER_CATEGORY_LABELS",
    "BUSINESS_LEDGER_TYPES",
  ]) {
    vm.runInContext(extractConst(source, name), context);
  }
  for (const name of ["normalizeBusinessLedgerAccount", "businessLedgerDate"]) {
    vm.runInContext(extractFunction(source, name), context);
  }
  return context;
}

for (const appPath of [
  path.join(root, "app.js"),
  path.join(root, "staging2", "app.js"),
]) {
  test(`ledger records sales and cash movements in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = createLedgerContext(source);
    vm.runInContext(
      extractFunction(source, "buildBusinessLedgerData"),
      context,
    );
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

    const expanded = context.buildBusinessLedgerData(
      [
        {
          id: 1,
          type: "opening_balance",
          amount: 100,
          account: "cash",
          date: "2026-12-01",
        },
        {
          id: 2,
          type: "loan_received",
          amount: 500,
          account: "mpesa",
          date: "2026-12-02",
        },
        {
          id: 3,
          type: "stock_purchase",
          amount: 80,
          account: "cash",
          date: "2026-12-03",
        },
        {
          id: 4,
          type: "expense",
          amount: 20,
          account: "cash",
          category: "rent",
          date: "2026-12-04",
        },
        {
          id: 5,
          type: "other_income",
          amount: 50,
          account: "cash",
          date: "2026-12-05",
        },
        {
          id: 6,
          type: "transfer",
          amount: 30,
          fromAccount: "cash",
          toAccount: "mpesa",
          date: "2026-12-06",
        },
        {
          id: 7,
          type: "adjustment",
          amount: 5,
          account: "mpesa",
          adjustmentDirection: "out",
          date: "2026-12-07",
        },
      ],
      [
        {
          id: 11,
          itemName: "Soap",
          qty: 2,
          priceUsed: 100,
          buyPrice: 60,
          paymentMethod: "cash",
          businessDate: "2026-12-08",
        },
        {
          id: 12,
          itemName: "Rice",
          qty: 1,
          priceUsed: 50,
          buyPrice: 20,
          paymentMethod: "credit",
          businessDate: "2026-12-09",
        },
      ],
      [
        {
          id: 8,
          type: "payment",
          amount: 40,
          paymentMethod: "M-Pesa",
          customerName: "Amina",
          date: "2026-12-10",
        },
      ],
    );

    assert.equal(expanded.moneyIn, 890);
    assert.equal(expanded.moneyOut, 105);
    assert.equal(expanded.currentBalance, 785);
    assert.equal(expanded.accountBalances.cash, 220);
    assert.equal(expanded.accountBalances.mpesa, 565);
    assert.equal(
      expanded.entries.find((entry) => entry.id === "finance_6").balance,
      550,
    );
    assert.equal(expanded.salesRevenue, 250);
    assert.equal(expanded.costOfGoodsSold, 140);
    assert.equal(expanded.grossProfit, 110);
    assert.equal(expanded.otherIncome, 50);
    assert.equal(expanded.operatingExpenses, 20);
    assert.equal(expanded.netProfit, 140);
    assert.equal(
      expanded.entries.find((entry) => entry.id === "sale_12").moneyIn,
      0,
    );
    assert.equal(
      expanded.entries.find((entry) => entry.id === "customer_payment_8").moneyIn,
      40,
    );
    const splitTender = context.buildBusinessLedgerData(
      [],
      [
        {
          id: 13,
          qty: 2,
          revenue: 100,
          buyPrice: 30,
          paymentMethod: "split",
          paymentBreakdown: [
            { method: "cash", amount: 40 },
            { method: "mpesa", amount: 60 },
          ],
        },
      ],
    );
    assert.equal(splitTender.moneyIn, 100);
    assert.equal(splitTender.accountBalances.cash, 40);
    assert.equal(splitTender.accountBalances.mpesa, 60);
    assert.equal(splitTender.salesRevenue, 100);
    assert.equal(splitTender.costOfGoodsSold, 60);

    const incompleteSale = context.buildBusinessLedgerData(
      [],
      [{ id: 14, qty: 1, priceUsed: 20 }],
    );
    assert.equal(incompleteSale.grossProfit, null);
    assert.equal(incompleteSale.unknownCost, 1);

    vm.runInContext(
      extractFunction(source, "getBusinessLedgerDateRange"),
      context,
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          context.getBusinessLedgerDateRange("week", "", "", "2026-12-16"),
        ),
      ),
      { startDate: "2026-12-14", endDate: "2026-12-20" },
    );
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(
          context.getBusinessLedgerDateRange("custom", "2026-01-02", ""),
        ),
      ),
      { startDate: "2026-01-02", endDate: "" },
    );
  });
}
