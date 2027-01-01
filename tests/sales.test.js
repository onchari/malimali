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
const cartLinesSource = fs.readFileSync(
  path.join(root, "js", "sales", "cart-lines.js"),
  "utf8",
);
const salesHtml = fs.readFileSync(
  path.join(root, "Sales", "sales.html"),
  "utf8",
);

test("cart checkout offers four explicit completion choices", () => {
  assert.match(salesHtml, /completeCart\(\)/);
  const shell = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(shell, /Complete Sale/);
  assert.match(shell, /Complete &amp; Print/);
  assert.match(shell, /Complete &amp; WhatsApp/);
  assert.match(shell, /Complete &amp; Email/);
});

test("sales cart no longer offers a delivery charge", () => {
  assert.doesNotMatch(salesHtml, /sales-cart-delivery/);
  assert.doesNotMatch(salesHtml, />Delivery</);
});

test("sales cart has no editable discount controls", () => {
  const cartSource = fs.readFileSync(path.join(root, "js", "sales", "cart.js"), "utf8");
  assert.doesNotMatch(salesHtml, /sales-cart-discount/);
  assert.doesNotMatch(cartSource, /discountCartLine|changeCartExtra/);
  assert.doesNotMatch(cartSource, /Add discount/);
});

test("cart items have an editable actual sale price", async () => {
  assert.match(salesSource, /class="cart-line-price"/);
  assert.match(salesSource, /type="number" min="0\.01" step="0\.01" inputmode="decimal" value="\$\{money\(line\.price\) === money\(line\.listPrice\) \? "" : line\.price\}"/);
  assert.match(salesSource, /setCartPrice\(\$\{index\}, this\.value\)/);
  assert.match(salesSource, /class="cart-line-top"[\s\S]*Buy-Sell: \$\{line\.buyPrice == null \? "unknown" : amountText\(line\.buyPrice\)\} \/ \$\{amountText\(line\.price\)\}/);
  assert.match(salesSource, /value="\$\{money\(line\.price\) === money\(line\.listPrice\) \? "" : line\.price\}" placeholder="Sell Price"/);
  assert.doesNotMatch(extractFunction(salesSource, "renderCart"), /cart-line-total/);
  assert.doesNotMatch(extractFunction(salesSource, "renderCart"), /\bKES\b|fmt\(/);
  assert.match(salesSource, /class="cart-line-bottom"[\s\S]*placeholder="Sell Price"/);
  const context = createContext(
    [extractFunction(salesSource, "setCartPrice")],
    {
      cart: [{ name: "Item", qty: 1, price: 30, listPrice: 30, buyPrice: 20 }],
      money: (value) => Math.round(value * 100) / 100,
      buyCost: (...values) => values.map(Number).find((value) => Number.isFinite(value) && value > 0) || null,
      approvePrice: async ({ price }) => price >= 20 ? { by: "" } : null,
      approvalOf: () => ({}),
      toast: () => {},
      settleDiscounts: () => {},
      saveDraft: async () => {},
      renderCartBar: () => {},
      updateCartPayment: () => {},
      renderCart: () => {},
    },
  );
  await context.setCartPrice(0, "25.50");
  assert.equal(context.cart[0].price, 25.5);
  assert.equal(context.cart[0].okPrice, 25.5);
  await context.setCartPrice(0, "");
  assert.equal(context.cart[0].price, 30, "a blank field uses the system price");
  await context.setCartPrice(0, "25.50");
  assert.equal(context.cart[0].price, 25.5);
  await context.setCartPrice(0, "19");
  assert.equal(context.cart[0].price, 25.5, "a refused below-cost price leaves the old price");
  await context.setCartPrice(0, "-1");
  assert.equal(context.cart[0].price, 25.5);
  await context.setCartPrice(0, "0");
  assert.equal(context.cart[0].price, 25.5);
  await context.setCartPrice(0, "");
  assert.equal(context.cart[0].price, 30);
});

test("successful cart sales clear the search before refreshing sales items", async () => {
  const search = { value: "Demo" };
  const calledWith = [];
  const context = createContext(
    [extractFunction(salesSource, "clearSalesSearch")],
    {
      document: { getElementById: (id) => id === "sell-search" ? search : null },
      onSellSearch: (value) => calledWith.push(value),
    },
  );
  context.clearSalesSearch();
  assert.equal(search.value, "");
  assert.deepEqual(calledWith, [""]);

  const completion = salesSource.slice(
    salesSource.indexOf("const completeCart = once(async function"),
    salesSource.indexOf("window.completeCart = completeCart;"),
  );
  assert.match(completion, /closeCart\(\);[\s\S]*?clearSalesSearch\(\);[\s\S]*?await refreshSalesAfterSave\(\);/);
});

test("quotation cart lines keep the current buy price for display and validation", async () => {
  const context = createContext(
    [extractFunction(cartLinesSource, "linesForCart")],
    {
      loadProducts: async () => [{ itemId: 7, itemFbId: "item-7", sizeId: null, sizeFbId: null, sizeText: "", item: { name: "Item" }, qty: 5, buy: 32, sell: 50, code: "A", type: "", isRecord: false }],
      findProduct: (products) => products[0],
    },
  );
  const { ready } = await context.linesForCart([{ itemFbId: "item-7", itemName: "Item", qty: 1, price: 50 }]);
  assert.equal(ready[0].buyPrice, 32);
});

test("cart checkout keeps customers linked to quotations and exchanges", async () => {
  const context = createContext([extractFunction(salesSource, "cartCustomer")], {
    cartExtras: { customerId: "quote-customer" },
    loadCustomers: async () => [
      { customerId: "quote-customer", name: "Quoted Customer" },
      { customerId: "exchange-customer", name: "Exchange Customer" },
    ],
  });
  let customer = await context.cartCustomer();
  assert.equal(customer.customerId, "quote-customer");
  assert.equal(customer.name, "Quoted Customer");

  context.cartExtras.exchange = { customerId: "exchange-customer" };
  customer = await context.cartCustomer();
  assert.equal(customer.customerId, "exchange-customer");

  context.cartExtras = {};
  assert.equal(await context.cartCustomer(), null);
});

test("the cart can stage a non-stock sale with name and prices", () => {
  assert.match(salesHtml, /cart-offstock-entry/);
  assert.match(salesHtml, /cart-offstock-name/);
  assert.match(salesHtml, /cart-offstock-buy/);
  assert.match(salesHtml, /cart-offstock-sell/);
  const quickSellSource = fs.readFileSync(path.join(root, "js", "sales", "quick-sell.js"), "utf8");
  assert.match(quickSellSource, /if \(!item\) \{\s*openCart\(true\);\s*openOffStockItemForm\(typedName \|\| ""\);/);
});

test("receipt format matches the 80 mm sales receipt layout", () => {
  const receiptSource = fs.readFileSync(path.join(root, "js", "sales", "receipt.js"), "utf8");
  assert.match(receiptSource, /SALES RECEIPT/);
  assert.match(receiptSource, /Receipt No\./);
  assert.match(receiptSource, /<th>Item<\/th><th>Qty<\/th><th>@Price<\/th><th>Total<\/th>/);
  assert.match(receiptSource, /class="receipt-qty"/);
  assert.match(receiptSource, /class="receipt-unit-price"/);
  assert.match(receiptSource, /class="receipt-line-total"/);
  assert.match(receiptSource, /fmtN\(info\.total\)/);
  assert.doesNotMatch(receiptSource, /\bfmt\(/);
  assert.match(receiptSource, /fmtN\(amount\)/);
  assert.match(receiptSource, /toLocaleTimeString\("en-US"/);
  assert.match(receiptSource, /receiptText/);
  const screensCss = fs.readFileSync(path.join(root, "styles", "screens.css"), "utf8");
  assert.match(screensCss, /size: 80mm auto/);
  assert.match(screensCss, /body\.printing-receipt #receipt-sheet \.receipt-slip \{ print-color-adjust: exact; \}/);
  assert.doesNotMatch(screensCss, /body\.printing-receipt #receipt-sheet \.receipt\s*\{/);
  assert.match(
    fs.readFileSync(path.join(root, "js", "settings", "business.js"), "utf8"),
    /Thank you for shopping with us!\\nPlease come again\./,
  );
});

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

test("cart checkout hides payment and customer controls and records cash by default", () => {
  for (const id of [
    "sales-cart-payment",
    "sales-cart-split",
    "sales-cart-details",
    "sales-cart-customer",
  ]) {
    assert.doesNotMatch(salesHtml, new RegExp(`id="${id}"`));
  }
  assert.doesNotMatch(salesHtml, /Pay in two ways|Cash received|Add a customer \(optional\)/);
  const context = createContext([extractFunction(salesSource, "cartPayments")], {
    cartDue: () => 125,
  });
  const [payment] = context.cartPayments();
  assert.equal(payment.method, "cash");
  assert.equal(payment.amount, 125);
  context.cartDue = () => -25;
  assert.equal(context.cartPayments().length, 0);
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
