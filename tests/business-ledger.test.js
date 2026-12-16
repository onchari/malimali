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
  test(`ledger records sales and cash movements in ${path.relative(root, appPath)}`, () => {
    const source = fs.readFileSync(appPath, "utf8");
    const context = vm.createContext({});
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
  });
}
