// Which products are out of stock or running low. Shoe sizes are counted one by one.

import { todayDateStr } from "../core/format.js?build=51b86018488d";
import { dbAll } from "../db/store.js?build=51b86018488d";
import { LOW_STOCK_LEVEL, activeItems } from "./catalog-state.js?build=51b86018488d";
import { loadStockQuantities, sizesOfItem } from "./stock-ledger.js?build=51b86018488d";

export async function loadStockLevels() {
  const [items, stock, allSizes] = await Promise.all([
    activeItems(),
    loadStockQuantities(),
    dbAll("shoe_sizes"),
  ]);
  const levels = { items, out: [], low: [], expired: [], sizesOut: 0 };
  const today = todayDateStr();
  for (const item of items) {
    if (item.isRecord) continue;
    let quantity;
    if (item.isShoe) {
      const sizes = sizesOfItem(item, allSizes).map((size) => stock.forSize(size));
      quantity = sizes.reduce((total, size) => total + size, 0);
      if (quantity > 0) levels.sizesOut += sizes.filter((size) => size <= 0).length;
    } else quantity = stock.forItem(item);
    if (quantity > 0 && item.expiryDate && item.expiryDate < today) levels.expired.push(item);
    if (quantity <= 0) levels.out.push(item);
    else if (quantity <= (item.minQty ?? LOW_STOCK_LEVEL)) levels.low.push(item);
  }
  return levels;
}
