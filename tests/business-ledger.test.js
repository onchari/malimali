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
  const context = vm.createContext({});
  vm.runInContext(
    [
      extractConstDeclaration(source, "BUSINESS_LEDGER_ACCOUNTS"),
      extractConstDeclaration(source, "BUSINESS_LEDGER_LABELS"),
      extractFunction(source, "businessLedgerEffects"),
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

  test(`ledger form separates custom cash flow type and notes in ${path.relative(root, appPath)}`, () => {
    const html = fs.readFileSync(
      path.join(path.dirname(appPath), "index.html"),
      "utf8",
    );
    assert.match(html, /id="ledger-flow-type"/);
    assert.match(html, /Notes \/ description \*/);
    assert.match(html, /<textarea[\s\S]*?id="ledger-desc"/);
    assert.doesNotMatch(html, /id="ledger-party"|id="ledger-reference"/);
    assert.doesNotMatch(html, /Supplier \/ customer \/ reference|Receipt \/ reference number/);
  });
}
