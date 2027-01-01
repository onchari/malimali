const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const { readModules } = require("./helpers/module-source.js");

const root = path.resolve(__dirname, "..");
const appSource = readModules();
const engineSource = readModules("sync");
const salesSource = readModules("sales");
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);

function extractFunction(source, name) {
  const declaration = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`);
  const match = declaration.exec(source);
  assert.ok(match, `Expected function ${name} to exist`);
  const start = match.index;
  const signatureEnd = source.indexOf(") {", match.index);
  assert.notEqual(signatureEnd, -1, `Expected function ${name} to have a body`);
  const openingBrace = signatureEnd + 2;
  let depth = 0;
  let state = "code";
  let escaped = false;

  for (let index = openingBrace; index < source.length; index += 1) {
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
    if (state === "single" || state === "double" || state === "template") {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (
        (state === "single" && character === "'") ||
        (state === "double" && character === '"') ||
        (state === "template" && character === "`")
      )
        state = "code";
      continue;
    }
    if (character === "/" && next === "/") {
      state = "line-comment";
      index += 1;
    } else if (character === "/" && next === "*") {
      state = "block-comment";
      index += 1;
    } else if (character === "'") state = "single";
    else if (character === '"') state = "double";
    else if (character === "`") state = "template";
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0)
      return source.slice(start, index + 1);
  }
  throw new Error(`Could not find the end of ${name}`);
}

function createContext(functionSources, globals = {}) {
  const context = vm.createContext(globals);
  vm.runInContext(functionSources.join("\n"), context);
  return context;
}

for (const [environment, source] of [
  ["production", engineSource],
]) {
  test(`item natural keys keep different footwear sizes separate in ${environment}`, () => {
    const context = createContext([
      extractFunction(source, "_fbSlug"),
      extractFunction(source, "_codeSlug"),
      extractFunction(source, "stableItemFbId"),
      extractFunction(source, "_itemNaturalKey"),
    ]);
    const size42 = context._itemNaturalKey({
      code: "ABC",
      name: "Runner",
      isShoe: true,
      dedupKey: "shoe:abc:42",
    });
    const size43 = context._itemNaturalKey({
      code: "ABC",
      name: "Runner",
      isShoe: true,
      dedupKey: "shoe:abc:43",
    });
    assert.notEqual(size42, size43);
    assert.equal(
      context.stableItemFbId({
        code: "ABC",
        isShoe: true,
        dedupKey: "shoe:abc:42",
      }),
      "itm_abc_shoe_abc42",
    );
  });
}

test("business-day totals split tender revenue and preserve unknown legacy profit", () => {
  const context = createContext([
    extractFunction(appSource, "_businessDaySalesTotals"),
    extractFunction(appSource, "_saleHasPaymentMethod"),
    extractFunction(appSource, "_businessDayPaymentTotals"),
  ]);
  const sales = [
    {
      qty: 2,
      actualPrice: 50,
      revenue: 100,
      profit: null,
      paymentMethod: "split",
      paymentBreakdown: [
        { method: "cash", amount: 40 },
        { method: "mpesa", amount: 60 },
      ],
    },
    { qty: 1, actualPrice: 20, buyPrice: 8, paymentMethod: "till" },
  ];
  assert.equal(context._businessDayPaymentTotals(sales, "cash").revenue, 40);
  assert.equal(context._businessDayPaymentTotals(sales, "mpesa").revenue, 60);
  assert.equal(context._businessDayPaymentTotals(sales, "till").revenue, 20);
  assert.equal(context._saleHasPaymentMethod(sales[0], "mpesa"), true);
  assert.equal(context._saleHasPaymentMethod(sales[0], "till"), false);
  const totals = context._businessDaySalesTotals(sales);
  assert.equal(totals.revenue, 120);
  assert.equal(totals.profit, 12);
  assert.equal(totals.unknownProfit, 1);

  const trackedSale = {
    itemId: 7,
    itemCode: "RICE-1",
    isRecord: false,
    qty: 3,
    actualPrice: 15,
    buyPrice: 10,
    revenue: 45,
    profit: 15,
    paymentMethod: "cash",
    businessDate: "2026-12-16",
  };
  const trackedTotals = context._businessDaySalesTotals([trackedSale]);
  assert.equal(trackedTotals.revenue, 45);
  assert.equal(trackedTotals.profit, 15);
  assert.equal(trackedTotals.itemsSold, 3);
  assert.equal(
    context._businessDayPaymentTotals([trackedSale], "cash").revenue,
    45,
  );
});

test("history date offset handles year rollover", () => {
  const context = createContext([
    extractFunction(salesSource, "_historyDateOffset"),
  ]);
  assert.equal(context._historyDateOffset("2026-12-31", 1), "2027-01-01");
  assert.equal(context._historyDateOffset("2028-03-01", -1), "2028-02-29");
});

test("sale migration invariant rejects any financial or quantity change", () => {
  const context = createContext([
    extractFunction(appSource, "_saleNumericFigureSnapshot"),
    extractFunction(appSource, "_assertSaleFiguresPreserved"),
  ]);
  const before = context._saleNumericFigureSnapshot({
    qty: 0,
    buyPrice: 120,
    sellPrice: 200,
    priceUsed: 180,
    actualPrice: 180,
    revenue: 0,
    profit: 60,
  });
  assert.doesNotThrow(() => {
    context._assertSaleFiguresPreserved(before, {
      qty: 0,
      buyPrice: 120,
      sellPrice: 200,
      priceUsed: 180,
      actualPrice: 180,
      revenue: 0,
      profit: 60,
      paymentMethod: "cash",
    });
  });
  assert.throws(
    () =>
      context._assertSaleFiguresPreserved(before, {
        qty: 1,
        buyPrice: 120,
        sellPrice: 200,
        priceUsed: 180,
        actualPrice: 180,
        revenue: 180,
        profit: 60,
      }),
    /Sale migration attempted to change/,
  );
});

test("development rebuild preserves existing sale and business-day snapshots", () => {
  assert.match(
    appSource,
    /const preservedSales = await dbAll\(STORES\.SALES\)/,
  );
  assert.match(
    appSource,
    /const preservedBusinessDays = await dbAll\(STORES\.BDAYS\)/,
  );
  assert.match(
    appSource,
    /await seedDevDatabase\(\{\s*preservedSales,\s*preservedBusinessDays,\s*\}\)/,
  );
});

test("sale quantity fields default to one", () => {
  for (const htmlPath of [
    path.join(root, "Sales", "sales.html"),
  ]) {
    const html = fs.readFileSync(htmlPath, "utf8");
    assert.match(
      html,
      /id="quick-sell-qty"[^>]*min="1"[^>]*value="1"/,
    );
  }

  for (const source of [
    salesSource,
  ]) {
    assert.match(source, /setValue\("quick-sell-qty", "1"\)/);
  }
});

test("cart payment methods are available before checkout initialization", () => {
  const expected = [
    "cash",
    "mpesa",
    "till",
    "credit",
    "customer_deposit",
    "voucher",
  ];

  for (const id of ["sales-cart-payment", "sales-cart-payment-2"]) {
    const select = new RegExp(
      `<select[^>]*id="${id}"[^>]*>([\\s\\S]*?)</select>`,
    ).exec(salesHtml);
    assert.ok(select, `Expected ${id} in sales.html`);
    const options = Array.from(
      select[1].matchAll(/<option\s+value="([^"]+)"([^>]*)>([^<]*)<\/option>/g),
      (match) => ({ value: match[1], attributes: match[2], label: match[3] }),
    );
    assert.deepEqual(options.map((option) => option.value), expected);
    assert.equal(options[0].label, "Cash");
    assert.match(options[0].attributes, /\bselected\b/);
  }
});

test("history totals count missing costs and profits as unavailable", () => {
  const context = createContext(
    [
      extractFunction(salesSource, "_saleProfit"),
      extractFunction(salesSource, "_histSalesTotals"),
      extractFunction(salesSource, "_histUnavailableLabel"),
    ],
    {
      _saleQuantity: (sale) => Number(sale.qty) || 0,
      _saleBuyPrice: (sale) =>
        sale.buyPrice == null || sale.buyPrice === ""
          ? null
          : Number(sale.buyPrice),
      _saleUnitPrice: (sale) => Number(sale.actualPrice) || 0,
      fmtN: String,
    },
  );
  const totals = context._histSalesTotals([
    { qty: 1, actualPrice: 10, buyPrice: null, profit: null },
    { qty: 2, actualPrice: 20, buyPrice: 5, profit: "" },
  ]);

  assert.equal(totals.unknownCost, 1);
  assert.equal(totals.unknownProfit, 2);
  assert.equal(
    context._histUnavailableLabel(totals.unknownProfit),
    "Unavailable for 2 sales",
  );
});

test("part of a refund taken off a debt counts below zero in the day", () => {
  const { readModule: read } = require("./helpers/module-source.js");
  const context = require("node:vm").createContext({});
  require("node:vm").runInContext(read("day/day-totals.js"), context);
  const refund = { refundOf: "x", qty: -1, revenue: -150, paymentMethod: "split", paymentBreakdown: [{ method: "credit", amount: -50 }, { method: "cash", amount: -100 }] };
  assert.equal(context._businessDayPaymentTotals([refund], "cash").revenue, -100);
  assert.equal(context._saleHasPaymentMethod(refund, "credit"), true);
});
