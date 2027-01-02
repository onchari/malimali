// The rules that came with version 2.5.2, tested on the app's own modules.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import "./helpers/browser-stub.mjs";

const { createMemoryDb } = createRequire(import.meta.url)("./helpers/memory-db.js");
const { setDb, watchChanges } = await import("../js/db/connection.js");
const { dbAll } = await import("../js/db/store.js");
const { amountText, fmt, phoneNumber } = await import("../js/core/format.js");
const { readCalls } = await import("../js/ui/actions.js");
const { readQuestion, yesText } = await import("../js/ui/ask.js");
const { amountIn } = await import("../js/records/import-products.js");
const { isLocked, lockBackup, unlockBackup } = await import("../js/sync/backup-lock.js");
const { ownCustomerFbId, stableCustomerFbId } = await import("../js/sync/identity.js");
const { isDifferentCustomer } = await import("../js/sync/cloud-ids.js");
const { restoreMissingCustomers } = await import("../js/customers/restore-missing.js");
const { saveCustomer } = await import("../js/customers/accounts.js");
const { answerHtml } = await import("../js/inventory/ai-assistant.js");
const { productHtml } = await import("../js/inventory/stock-rows.js");
const { isRealDate } = await import("../js/sales/history-range.js");

function shop(seed = {}) {
  const db = createMemoryDb({ items: [], sales: [], customers: [], customer_txns: [], app_settings: [], ...seed }, {});
  const open = db.transaction.bind(db);
  db.transaction = (...args) => Object.assign(open(...args), { addEventListener: (_, run) => setImmediate(run) });
  setDb(watchChanges(db));
}

test("one phone number, however it is typed", () => {
  for (const typed of ["0722000333", "+254722000333", "254 722 000 333", "+254 (0)722-000-333", "722000333", "00254722000333"]) assert.equal(phoneNumber(typed), "0722000333", typed);
  assert.equal(phoneNumber("0110 123 456"), "0110123456");
  assert.equal(phoneNumber("+44 20 7946 0958"), "+442079460958");
  assert.equal(phoneNumber("020 222 333"), "020222333");
  for (const empty of ["", null, undefined, "none"]) assert.equal(phoneNumber(empty), "");
});

test("the same person with another way of writing the number is not added twice", async () => {
  shop();
  const first = await saveCustomer({ name: "Peter", phone: "+254722000333" });
  const again = await saveCustomer({ name: "peter", phone: "0722 000 333" });
  assert.equal(again.customerId, first.customerId);
  await assert.rejects(saveCustomer({ name: "Juma", phone: "254722000333" }), /is Peter's number/);
  assert.equal((await dbAll("customers")).length, 1);
});

test("two customers who shared a cloud ID get their own", () => {
  const plus = { customerId: "C-+254722000333" };
  const plain = { customerId: "C-254722000333" };
  assert.equal(stableCustomerFbId(plus), stableCustomerFbId(plain), "the old fault");
  assert.equal(isDifferentCustomer(plus, plain), true);
  assert.equal(isDifferentCustomer(plus, { ...plus }), false);
  assert.notEqual(ownCustomerFbId(plus.customerId), ownCustomerFbId(plain.customerId));
  assert.equal(ownCustomerFbId(plus.customerId), ownCustomerFbId(plus.customerId), "the same on every phone");
});

test("a customer known only from sales is brought back, once, and typed details win", async () => {
  shop({
    customers: [{ id: 1, customerId: "C-254722000333", name: "Juma", fbId: "cust_c254722000333" }],
    sales: [
      { id: 1, customerId: "C-+254722000333", customerName: "Peter", date: "2026-12-01T10:00:00Z", revenue: 300 },
      { id: 2, customerId: "C-+254722000333", customerName: "Peter O", date: "2026-12-05T10:00:00Z", revenue: 50 },
      { id: 3, customerId: "C-254722000333", customerName: "Juma", date: "2026-12-05T10:00:00Z", revenue: 50 },
      { id: 4, date: "2026-12-05T10:00:00Z", revenue: 50 },
    ],
  });
  assert.equal(await restoreMissingCustomers(), 1);
  assert.equal(await restoreMissingCustomers(), 0);
  const back = (await dbAll("customers")).find((customer) => customer.name === "Peter O");
  assert.equal(back.customerId, "C-+254722000333");
  assert.equal(back.phone, "0722000333");
  assert.equal(back.fbId, ownCustomerFbId("C-+254722000333"));
  assert.equal(JSON.parse(back.fieldTimes).base.wall, 0);
  assert.equal(back.fieldTimesFor, back._syncMutationId);
});

test("amounts look the same everywhere", () => {
  assert.equal(fmt(-1040.5), "−KES 1,040.50");
  assert.equal(fmt(1040), "KES 1,040");
  assert.equal(fmt(-0.001), "KES 0");
  assert.equal(fmt(null), "KES 0");
  assert.equal(amountText(-1440.32), "−1,440.32");
});

test("amounts in an imported sheet", () => {
  for (const [text, amount] of [["1,250.50", 1250.5], ["1.250,50", 1250.5], ["1250.5", 1250.5], ["1,250", 1250], ["1,250,000", 1250000], ["1.250.000", 1250000], ["12,5", 12.5], ["KES 1 250", 1250], ["Ksh 60/=", 60], ["", null]]) assert.equal(amountIn(text), amount, text);
  assert.ok(Number.isNaN(amountIn("ten")));
  assert.equal(isRealDate("2027-02-31"), false);
  assert.equal(isRealDate("2028-02-29"), true);
});

test("a question is the heading, and the button says what happens", () => {
  const list = readQuestion("Items in this list will be moved across:\n2 live items to Main list\n\nDelete wishlist \"May\"?");
  assert.equal(list.question, 'Delete wishlist "May"?');
  assert.equal(list.rest.length, 2);
  assert.equal(yesText(list.question), "Delete");
  for (const [question, yes] of [["Remove everything from the cart?", "Remove"], ["The cart already has items. Replace them?", "Replace them"], ["Sign out of Mandela General Stores?", "Sign out"], ["Adding 700 units at once. Is that right?", "Yes"], ["Milk expired. Sell anyway?", "Sell anyway"]]) assert.equal(yesText(question), yes, question);
  assert.equal(readQuestion("Clear it?\n\nFixes outdated screens.").question, "Clear it?");
});

test("actions in the HTML are calls with plain values, never code", () => {
  assert.deepEqual(readCalls("open(5); show('a, b)', \"c;(\\\"d\", this.value, #total)"), [["open", ["5"]], ["show", ["'a, b)'", '"c;(\\"d"', "this.value", "#total"]]]);
  assert.deepEqual(readCalls("\n  event.stopPropagation();\n  go()\n"), [["event.stopPropagation", []], ["go", []]]);
  for (const code of ["a = 1", "alert(1) + 2", "window.x()", "if (a) b()", "(() => 1)()", "a(b(1))", "`x`"]) assert.throws(() => readCalls(code), /Cannot read/, code);
});

test("an answer from outside is shown as text", () => {
  const html = answerHtml('**Best**: <img src=x onerror="alert(1)">\n# Next');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /<strong>Best<\/strong>/);
  assert.match(html, /<div class="ai-section-head">Next<\/div>/);
  assert.match(answerHtml(null), /No answer/);
});

test("a locked backup opens only with its password", async () => {
  const backup = { format: "x", createdAt: "2026-12-29", collections: { sales: [{ id: "1", data: { name: "Ōtieno", much: "a".repeat(90000) } }] } };
  const file = JSON.parse(JSON.stringify(await lockBackup(backup, "long enough")));
  assert.ok(isLocked(file));
  assert.equal(isLocked(backup), false);
  assert.doesNotMatch(JSON.stringify(file), /tieno/);
  assert.deepEqual(await unlockBackup(file, "long enough"), backup);
  await assert.rejects(unlockBackup(file, "wrong one"), /password is not correct/);
});

test("products render normally, and shoes and clothing variants expand as groups", () => {
  const stock = { forItem: () => 7, forSize: () => 2 };
  const plain = productHtml({ id: 3, code: "A<1", name: 'Tea "x"', sellPrice: 50, buyPrice: 30 }, [], stock);
  assert.equal(plain.rows.match(/<tr/g).length, 1);
  assert.match(plain.rows, /data-row="openSheet\(3\)"/);
  assert.match(plain.rows, /data-click="countInventoryChild\(3, null\)"/);
  assert.match(plain.cards, /7 in stock/);
  assert.doesNotMatch(plain.rows + plain.cards, /A<1|Tea "x"/);
  const selectable = productHtml(
    { id: 8, code: "SEL", name: "Selectable" },
    [],
    stock,
    { enabled: true, selected: true },
  );
  assert.match(selectable.rows, /inventory-select-item/);
  assert.match(selectable.rows, /toggleInventoryItemSelection\(8, this.checked\)/);
  assert.doesNotMatch(selectable.cards, /inventory-select-item/);
  const sizes = [38, 39].map((size) => ({ id: size, itemId: 4, itemCode: "S", size }));
  const shoe = productHtml({ id: 4, code: "S", name: "Boots", isShoe: true, sellPrice: 50 }, sizes, stock);
  assert.match(shoe.rows, /2 of 2 sizes/);
  assert.equal(shoe.rows.match(/data-item-id="4"/g).length, 3);
  assert.equal((shoe.rows.match(/data-shoe-size=/g) || []).length, 2);
  assert.equal((shoe.rows.match(/countInventoryChild\(4,/g) || []).length, 2);
  assert.equal(shoe.cards.match(/pos-card/g).length, 1);
  const selectableShoe = productHtml(
    { id: 4, code: "S", name: "Boots", isShoe: true, sellPrice: 50 },
    sizes,
    stock,
    { enabled: true, selected: false },
  );
  assert.equal((selectableShoe.rows.match(/inventory-select-item/g) || []).length, 1);

  const clothingSizes = [
    { id: 51, itemId: 5, itemCode: "T", sizeGroup: "S" },
    { id: 52, itemId: 5, itemCode: "T", sizeGroup: "M" },
  ];
  const clothing = productHtml(
    { id: 5, code: "T", name: "T-shirt", hasVariants: true, buyPrice: 30, sellPrice: 60 },
    clothingSizes,
    stock,
  );
  assert.match(clothing.rows, /2 of 2 variants/);
  assert.match(clothing.rows, /stock-table-variant-children[^>]*hidden/);
  assert.match(clothing.rows, /data-click="toggleInventoryGroup\(this\)"/);
  assert.equal(clothing.rows.match(/data-item-id="5"/g).length, 2);
  assert.equal(clothing.cards.match(/pos-card/g).length, 2);
  assert.equal((clothing.rows.match(/countInventoryChild/g) || []).length, 2);

  const recordOnly = productHtml(
    { id: 9, code: "REC", name: "Service", isRecord: true },
    [],
    stock,
  );
  assert.doesNotMatch(recordOnly.rows, /countInventoryChild/);

  const counted = productHtml(
    { id: 6, code: "C", name: "Coat", isShoe: true },
    [38, 39].map((size) => ({ id: size, itemId: 6, itemCode: "C", size, stockCountConfirmed: true })),
    stock,
  );
  assert.match(counted.rows, /Stock counted/);
  const partlyCounted = productHtml(
    { id: 7, code: "P", name: "Pants", isShoe: true },
    [
      { id: 70, itemId: 7, itemCode: "P", size: 38, stockCountConfirmed: true },
      { id: 71, itemId: 7, itemCode: "P", size: 39 },
    ],
    stock,
  );
  assert.doesNotMatch(
    partlyCounted.rows.split("stock-table-children")[0],
    /Stock counted/,
  );

  const childRow = { hidden: true };
  let expanded = "false";
  let label = "";
  const button = {
    dataset: { itemName: "T-shirt", groupLabel: "variants" },
    getAttribute: () => expanded,
    setAttribute: (name, value) => {
      if (name === "aria-expanded") expanded = value;
      if (name === "aria-label") label = value;
    },
    closest: () => ({ nextElementSibling: childRow }),
  };
  window.toggleInventoryGroup(button);
  assert.equal(childRow.hidden, false);
  assert.equal(expanded, "true");
  assert.equal(label, "Collapse T-shirt variants");
  window.toggleInventoryGroup(button);
  assert.equal(childRow.hidden, true);
  assert.equal(expanded, "false");
  assert.equal(label, "Expand T-shirt variants");
});
