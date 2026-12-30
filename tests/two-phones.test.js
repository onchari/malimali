// Records that point to each other must stay right when they reach another phone,
// where every numeric ID is different.
const assert = require("node:assert/strict");
const test = require("node:test");
const vm = require("node:vm");
const { readModule, readModules } = require("./helpers/module-source.js");

const app = readModules();
const extractFunction = (source, name) =>
  new RegExp("function " + name + "\\([\\s\\S]*?\\n}\\n").exec(source)[0];
const plain = (value) => JSON.parse(JSON.stringify(value));
const load = (names, sandbox = {}) => {
  const context = vm.createContext(sandbox);
  for (const name of names) vm.runInContext(extractFunction(app, name), context);
  return context;
};

test("a reversal is recognised by cloud ID, whatever the local numbers are", () => {
  const { isLedgerEntryReversed } = load(["isLedgerEntryReversed"]);
  const rent = { id: 7, fbId: "rent", amount: 500, description: "Rent" };
  const other = { id: 3, fbId: "other", amount: 90, description: "Bags" };
  const reversal = { id: 8, fbId: "r", amount: 500, description: "Reversal: Rent", reversalOf: 3, reversalOfFbId: "rent" };
  assert.equal(isLedgerEntryReversed(rent, [rent, other, reversal]), true);
  assert.equal(isLedgerEntryReversed(other, [rent, other, reversal]), false);
  const { reversalOfFbId, ...older } = reversal;
  assert.equal(isLedgerEntryReversed(rent, [rent, other, older]), true);
  assert.equal(isLedgerEntryReversed(other, [rent, other, older]), false);
});

test("reversing a write-off finds the item it was made for", async () => {
  const stores = {
    items: [{ id: 1, fbId: "bee" }, { id: 9, fbId: "ant" }],
    shoe_sizes: [],
    stock_moves: [{ itemId: "9", delta: -5, reason: "ledger_stock_writeoff", createdAt: "2026-12-26T10:00:00.100Z" }],
  };
  const context = load([], { dbAll: async (store) => stores[store] });
  vm.runInContext("async " + extractFunction(app, "findEntryStock"), context);
  const entry = { ledgerType: "stock_writeoff", stockItemId: 1, stockDelta: -5, createdAt: "2026-12-26T10:00:00.000Z" };
  assert.deepEqual(plain(await context.findEntryStock({ ...entry, stockItemFbId: "ant" })), { itemId: 9, sizeId: null });
  assert.deepEqual(plain(await context.findEntryStock(entry)), { itemId: 9, sizeId: null });
  stores.stock_moves = [];
  assert.equal(await context.findEntryStock(entry), null);
});

test("a retired Gemini model falls through to the next one", async () => {
  const tried = [];
  const context = vm.createContext({
    fetch: async (url, options) => {
      tried.push(url);
      assert.equal(options.headers["x-goog-api-key"], "key");
      return tried.length < 2
        ? { ok: false, status: 404, json: async () => ({ error: { message: "gone" } }) }
        : { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "hm", thought: true }, { text: "[]" }] } }] }) };
    },
  });
  vm.runInContext(readModule("inventory/gemini.js"), context);
  assert.equal(await context.askGemini("key", {}), "[]");
  assert.equal(tried.length, 2);
  assert.ok(tried.every((url) => !url.includes("key=")));
});

test("search finds items from two letters and from the middle of a word", () => {
  const { _gscScore } = load(["_gscScore"]);
  const soda = { name: "Coca-Cola 500ml", code: "CC5" };
  assert.ok(_gscScore(soda, "co") > 0);
  assert.ok(_gscScore({ name: "Cocacola" }, "cola") > 0);
  assert.equal(_gscScore(soda, "fanta"), 0);
});

test("CSV cells cannot run as formulas and keep their accents", () => {
  const context = vm.createContext({ URL, Blob });
  vm.runInContext(readModule("core/csv.js").replace("const csvText", "var csvText"), context);
  assert.equal(context.csvText([["=1+1", -5, 'Café "A"']]), '\uFEFF"\'=1+1","-5","Café ""A"""');
});

test("two items under one cloud ID are told apart, edits of one item are not", () => {
  const { isDifferentItem } = load(["isDifferentItem"], { _itemNaturalKey: (item) => item.code });
  const old = { code: "C2", createdAt: "1" };
  assert.equal(isDifferentItem(old, { code: "C1", createdAt: "2" }), true);
  assert.equal(isDifferentItem(old, { code: "C1", createdAt: "1" }), false);
  assert.equal(isDifferentItem({ ...old, archived: true }, { code: "C2", createdAt: "2" }), true);
  assert.equal(isDifferentItem(old, { code: "C2", createdAt: "2" }), false);
});

test("downloads never treat a dropped connection as an empty cloud", () => {
  const sdk = require("node:fs").readFileSync(require("node:path").join(__dirname, "../js/sync/firebase-sdk.js"), "utf8");
  assert.match(sdk, /getDocs: getDocsFromServer/);
  assert.doesNotMatch(sdk, /^\s+getDocs,$/m);
});

const partsModule = () => {
  let tick = 0;
  const context = vm.createContext({
    _nextHlc: () => ({ wall: ++tick, counter: 0, clientId: "" }),
    _hlcCompare: (a, b) => (a?.wall || 0) - (b?.wall || 0),
  });
  vm.runInContext(readModule("db/shared-parts.js"), context);
  return context;
};

test("changes to different parts of one shared record are both kept", () => {
  const { setSharedValue, mergeSharedValue } = partsModule();
  const start = { id: "rec:supplier:x", _hlc: { wall: 0 } };
  setSharedValue(start, { name: "K" });
  const a = { ...start };
  const b = { ...start };
  setSharedValue(a, { name: "K", phone: "0711" });
  setSharedValue(b, { name: "K", address: "Nyeri" });
  assert.equal(mergeSharedValue(a, b), true);
  assert.deepEqual(JSON.parse(b.json), { name: "K", address: "Nyeri", phone: "0711" });
  assert.equal(mergeSharedValue(a, b), false);

  const list = { id: "suppliers" };
  setSharedValue(list, ["A", "B"]);
  const removed = { ...list };
  const added = { ...list };
  setSharedValue(removed, ["A"]);
  setSharedValue(added, ["A", "B", "C"]);
  mergeSharedValue(removed, added);
  assert.deepEqual(JSON.parse(added.json), ["A", "C"]);
});

test("a received purchase is not changed or reopened by an edit on another phone", () => {
  const { setSharedValue, mergeSharedValue } = partsModule();
  const order = { id: "rec:purchase:x" };
  setSharedValue(order, { status: "ordered", lines: [10] });
  const received = { ...order };
  const edited = { ...order, id: undefined, fbId: "set_rec:purchase:x" };
  setSharedValue(received, { status: "received", receivedAt: "2026-12-27", lines: [10] });
  setSharedValue(edited, { status: "ordered", lines: [3] });
  mergeSharedValue(received, edited);
  assert.deepEqual(JSON.parse(edited.json).lines, [10]);
  assert.equal(mergeSharedValue({ ...order }, received), false);
});

test("a price and a name changed on two phones are both kept", () => {
  const { noteFieldChanges, mergeFields } = partsModule();
  const item = { name: "Soap", sellPrice: 200, buyPrice: 100, qty: 4, _hlc: { wall: 0 } };
  const a = { ...item, sellPrice: 250 };
  const b = { ...item, name: "Bar soap", qty: 9 };
  noteFieldChanges("items", item, a);
  noteFieldChanges("items", item, b);
  assert.equal(mergeFields("items", a, b), true);
  assert.deepEqual([b.name, b.sellPrice, b.profit, b.qty], ["Bar soap", 250, 150, 9]);
  assert.equal(mergeFields("items", a, b), false);
});
