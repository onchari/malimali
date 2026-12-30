// The sums behind discounts, purchases, imports and barcodes.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { readModule } = require("./helpers/module-source.js");

function load(file, sandbox = {}) {
  const context = vm.createContext({ window: {}, Object, Math, Number, String, ...sandbox });
  vm.runInContext(readModule(file).replace(/^(const|let) /gm, "var "), context);
  return context;
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test("a discount is shared over the lines and adds up to the cent", () => {
  const { checkoutLines } = load("sales/cart-lines.js");
  const money = (value) => Math.round(value * 100) / 100;
  for (const [lines, discount] of [
    [[{ qty: 3, price: 200 }, { qty: 1, price: 1500 }], 100],
    [[{ qty: 7, price: 33.33 }, { qty: 3, price: 0.1 }, { qty: 11, price: 19.99 }], 0.07],
    [[{ qty: 3, price: 10 }], 29.99],
  ]) {
    const before = money(lines.reduce((sum, line) => sum + money(line.qty * line.price), 0));
    const shared = checkoutLines(lines, { discount });
    const after = money(shared.reduce((sum, line) => sum + money(line.qty * line.price), 0));
    assert.equal(after, money(before - discount));
    assert.equal(money(shared.reduce((sum, line) => sum + (line.discount || 0), 0)), discount);
    assert.ok(shared.every((line) => line.price >= 0));
  }
});

test("delivery is its own line and keeps the discount out of it", () => {
  const { checkoutLines } = load("sales/cart-lines.js");
  const lines = checkoutLines([{ qty: 1, price: 500 }], { discount: 50, delivery: 150 });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].price, 450);
  assert.deepEqual([lines[1].name, lines[1].price, lines[1].service, lines[1].itemId], ["Delivery", 150, true, null]);
});

test("a purchase shares its discount and delivery over the products", () => {
  const { shareOut } = load("inventory/stock-worth.js");
  const { purchaseTotal, landedLines } = load("records/purchase-model.js", { shareOut });
  const purchase = { lines: [{ qty: 20, price: 90 }, { qty: 2, price: 900 }], discount: 100, delivery: 460 };
  assert.deepEqual(plain(purchaseTotal(purchase)), { goods: 3600, total: 3960 });
  assert.deepEqual(plain(landedLines(purchase)).map((line) => line.unitCost), [99, 990]);
});

test("spreadsheets with quotes, semicolons and blank rows are read correctly", () => {
  const { parseCsv, csvText } = load("core/csv.js");
  assert.deepEqual(plain(parseCsv('\uFEFFCode,Name\r\nA1,"Milk, ""fresh"""\r\n,\r\nB2,"two\nlines"')), [["Code", "Name"], ["A1", 'Milk, "fresh"'], ["B2", "two\nlines"]]);
  assert.deepEqual(plain(parseCsv("Code;Name\nA1;Milk, 1l")), [["Code", "Name"], ["A1", "Milk, 1l"]]);
  assert.deepEqual(plain(parseCsv(csvText([["a", "b,c"], ['d"', "e"]]))), [["a", "b,c"], ['d"', "e"]]);
});

test("every barcode symbol is eleven units wide and unlike the others", () => {
  const { symbolWidths, barcodeSvg } = load("records/barcode.js", { escapeHtml: String });
  const seen = new Set();
  for (let value = 0; value < 106; value++) {
    const widths = symbolWidths(value);
    assert.equal([...widths].reduce((sum, width) => sum + Number(width), 0), 11, "symbol " + value);
    seen.add(widths);
  }
  assert.equal(seen.size, 106);
  assert.match(barcodeSvg("LG1"), /^<svg/);
  assert.equal(barcodeSvg("é"), "");
});

test("only the super user can open staff, whatever permissions are saved", () => {
  const { can, setPermissions } = load("auth/access.js", { currentUser: null, setActiveSalesTab() {}, setActiveInventoryTab() {}, can: undefined });
  setPermissions({ clerk: ["sell", "staff"], user: ["staff"] });
  assert.equal(can("staff", { role: "user" }), false);
  assert.equal(can("staff", { role: "clerk" }), false);
  assert.equal(can("staff", { role: "super" }), true);
  assert.equal(can("sell", { role: "clerk" }), true);
});

test("the pages under More all exist and their buttons are available", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../js/records/pages.js"), "utf8");
  const keys = new Set(Array.from(source.matchAll(/^    "?([\w-]+)"?: page\(/gm), (match) => match[1]));
  for (const folder of ["records", "ui", "sales"])
    for (const file of fs.readdirSync(path.resolve(__dirname, "../js", folder)))
      for (const [, key] of fs.readFileSync(path.resolve(__dirname, "../js", folder, file), "utf8").matchAll(/(?:openModule|go)\(\\?["']([\w-]+)\\?["']/g))
        assert.ok(keys.has(key), `${file} opens ${key}`);
});

test("a discount on one product and one on the whole cart add up to the cent", () => {
  const { checkoutLines, lineDiscount } = load("sales/cart-lines.js");
  const cart = [
    { qty: 3, price: 100, offPercent: 10 },
    { qty: 1, price: 99.99, offAmount: 9.99 },
    { qty: 7, price: 13.33 },
  ];
  assert.deepEqual(cart.map(lineDiscount), [30, 9.99, 0]);
  const lines = checkoutLines(cart, { discount: 33.33 });
  const cents = (value) => Math.round(value * 100);
  assert.equal(lines.reduce((sum, line) => sum + cents(line.qty * line.price), 0), 30000 + 9999 + 9331 - 3000 - 999 - 3333);
  assert.equal(lines.reduce((sum, line) => sum + cents(line.discount), 0), 3000 + 999 + 3333);
  assert.equal(lineDiscount({ qty: 1, price: 50, offAmount: 50 }), 0);
});

test("a discount limit counts typed prices as well, and never delivery", () => {
  const vm = require("node:vm");
  const context = vm.createContext({ window: {} });
  vm.runInContext(readModule("sales/approval.js"), context);
  assert.equal(context.discountPercent([{ qty: 1, price: 80, listPrice: 100 }, { qty: 1, price: 100 }]), 10);
  assert.equal(context.discountPercent([{ qty: 1, price: 100 }, { qty: 1, price: 500, listPrice: 900, service: true }]), 0);
  assert.equal(context.discountPercent([{ qty: 1, price: 120, listPrice: 100 }]), 0);
});

test("phone numbers are written the way WhatsApp needs them, and notes above the amount are offered", () => {
  const vm = require("node:vm");
  const context = vm.createContext({ window: {}, Object: Object });
  vm.runInContext(readModule("records/sale-pages.js"), context);
  assert.deepEqual(["0712 345 678", "+254712345678", "0112345678", "712345678", "12", ""].map(context.whatsappNumber), ["254712345678", "254712345678", "254112345678", "254712345678", "", ""]);
  const pay = vm.createContext({ window: {} });
  vm.runInContext(readModule("sales/payment-fields.js").replace(/^const /gm, "var "), pay);
  assert.deepEqual(Array.from(pay.cashNotes(230)), [250, 300, 400, 500]);
  assert.deepEqual(Array.from(pay.cashNotes(1000)), []);
});
