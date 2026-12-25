const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const inventorySource = fs.readFileSync(
  path.join(__dirname, "..", "Inventory", "inventory-items.js"),
  "utf8",
);

function extractFunction(source, name) {
  const start = source.indexOf(`async function ${name}(`);
  assert.notEqual(start, -1, `Expected ${name} to exist`);
  const openingBrace = source.indexOf("{", source.indexOf(") {", start));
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

test("collection restock updates its existing shoe item through the atomic writer", async () => {
  const item = {
    id: 1,
    code: "SH-1",
    type: "Footwear",
    isShoe: true,
    qty: 3,
    buyPrice: 100,
    sellPrice: 200,
    sizeSet: "38,39",
    dedupKey: "shoe:sh-1:38,39",
  };
  const sizes = [
    {
      id: 10,
      itemId: 1,
      itemCode: "SH-1",
      size: 38,
      codeSize: "SH-1_38",
      qty: 3,
    },
  ];
  let mutation;
  const fields = {
    "shr-qty-40": "2",
    "shr-buy-40": "100",
    "shr-sell-40": "200",
  };
  const context = vm.createContext({
    _shoeCollectionRestockItemId: 1,
    _shoeState: {
      sizes: new Set([40]),
      sortedSizes: [40],
      perSizeMode: true,
    },
    _addFormPhotoData: null,
    currentUser: null,
    allItems: [item],
    UI: {
      el(id) {
        return { value: fields[id] || "", validity: { badInput: false } };
      },
    },
    Validate: { price: () => true, fail: () => false },
    getShoeSizeRange: () => ({ min: 18, max: 45 }),
    readProductNotes: () => "",
    dbAll: async (store) => (store === "items" ? [item] : sizes),
    isFootwearType: () => true,
    findShoeSizeRecord(records, size) {
      return records.find((record) => Number(record.size) === Number(size));
    },
    persistFootwearMutationAtomically: async (value) => {
      mutation = value;
      value.sizes.forEach((record, index) => {
        if (record.id == null) record.id = 20 + index;
        sizes.push({ ...record });
      });
    },
    getShoeSizes: async () => sizes,
    recordStockInvestment: async () => {},
    markWishlistStockedForItem: async () => {},
    fbSyncItem() {},
    fbSyncShoeSize() {},
    setItemPhoto: async () => {},
    toast() {},
    Number,
    String,
    Set,
    Date,
    Math,
    Promise,
  });
  vm.runInContext(extractFunction(inventorySource, "saveShoeItems"), context);

  const saved = await context.saveShoeItems("SH-1", "Everyday shoe", "Footwear");

  assert.equal(saved, 1);
  assert.equal(mutation.item.id, 1);
  assert.equal(mutation.item.qty, 5);
  assert.equal(mutation.item.sizeSet, "38,39");
  assert.equal(mutation.sizes[0].itemId, 1);
  assert.equal(mutation.stockDeltas[0].delta, 2);
  assert.equal(sizes.length, 2);
});
