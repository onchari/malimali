// Products as purchases, quotations, transfers and labels need them: one line
// per item, or per footwear size, with today's quantity and prices.

import { dbAll } from "../db/store.js?build=f2f2b6aaa7da";
import { activeItems } from "../inventory/catalog-state.js?build=f2f2b6aaa7da";
import { loadStockQuantities, sizesOfItem } from "../inventory/stock-ledger.js?build=f2f2b6aaa7da";
import { worthReader } from "../inventory/stock-worth.js?build=f2f2b6aaa7da";

const price = (...values) => values.map(Number).find((value) => Number.isFinite(value) && value > 0) || 0;

export async function loadProducts() {
  const [items, stock, allSizes, moves] = await Promise.all([activeItems(), loadStockQuantities(), dbAll("shoe_sizes"), dbAll("stock_moves")]);
  const worth = worthReader(moves, items);
  const products = [];
  for (const item of items) {
    const base = {
      itemId: item.id,
      itemFbId: item.fbId,
      code: item.code || "",
      type: item.type || "",
      brand: item.brand || "",
      unit: item.unit || "",
      isRecord: !!item.isRecord,
      item,
    };
    const sizes = item.isShoe ? sizesOfItem(item, allSizes) : [];
    if (!sizes.length)
      products.push({
        ...base,
        id: item.fbId,
        sizeId: null,
        sizeFbId: null,
        sizeText: "",
        name: item.name || item.code || "Item",
        qty: item.isRecord ? null : stock.forItem(item),
        worth: item.isRecord ? 0 : worth.item(item).value,
        buy: price(item.buyPrice, item.buy),
        sell: price(item.sellPrice, item.sell),
      });
    for (const size of sizes)
      products.push({
        ...base,
        id: item.fbId + "|" + size.fbId,
        sizeId: size.id,
        sizeFbId: size.fbId,
        sizeText: String(size.size),
        name: (item.name || item.code || "Item") + " · Size " + size.size,
        qty: stock.forSize(size),
        worth: worth.size(size).value,
        buy: price(size.buyPrice, item.buyPrice, item.buy),
        sell: price(size.sellPrice, item.sellPrice, item.sell),
      });
  }
  return products.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** The product a saved line means on this phone (numbers differ between phones). */
export const findProduct = (products, line) =>
  products.find((product) => product.itemFbId === line.itemFbId && (product.sizeFbId || null) === (line.sizeFbId || null));
