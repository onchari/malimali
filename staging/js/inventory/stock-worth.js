// What the pieces on the shelf cost, in whole cents. Only calculations.
//
// Every movement since version 2.5 says how much value it moved (`value`), and
// how many of its pieces had no known cost (`noCost`). So the value of the stock
// is the value at the last count plus every movement after it, on any phone, and
// the last piece always takes the remaining cents.

import { money } from "../core/format.js?build=3d98d81207b7";
import { _hlcCompare } from "../db/sync-clock.js?build=3d98d81207b7";
import { _moveStamp } from "./stock-ledger.js?build=3d98d81207b7";

const cost = (value) => (Number(value) > 0 ? Number(value) : null);

/** The cost of one piece before version 2.5 first changed it, or null when nobody knew it. */
function startingCost(record, itemCost) {
  if (record.startCost != null) return cost(record.startCost);
  return cost(record.buyPrice ?? record.buy) ?? cost(itemCost);
}

/** Remember the cost older movements were made at, before the buying price changes. */
export function keepStartingCost(record, itemCost) {
  if (record.startCost != null || record.stockBase?.value != null) return;
  record.startCost = startingCost(record, itemCost) ?? 0;
  record.startCostAt = Date.now();
}

/** { qty, value, noCost } of an item or a footwear size. */
export function stockWorth(record, moves, itemCost) {
  const base = record.stockBase || { qty: record.qty };
  const each = startingCost(record, itemCost);
  let qty = Number(base.qty) || 0;
  let value = 0;
  let noCost = 0;
  if (base.value != null) [value, noCost] = [Number(base.value), Number(base.noCost) || 0];
  else if (each == null) noCost = qty;
  else value = qty * each;
  if (record.stockBase)
    for (const move of moves) {
      if (_hlcCompare(_moveStamp(move), base.at) <= 0) continue;
      const delta = Number(move.delta) || 0;
      qty += delta;
      if (move.value != null) {
        value += Number(move.value) || 0;
        noCost += Number(move.noCost) || 0;
      } else {
        // The average price already has every older restock in it. Only pieces an
        // older version receives after that price was noted count at their own.
        const later = record.startCost != null && _moveStamp(move).wall > (record.startCostAt || 0);
        const unit = (later && cost(move.unitCost)) || each;
        if (unit == null) noCost += delta;
        else value += delta * unit;
      }
    }
  return { qty, value: money(value), noCost };
}

/** The value of `n` pieces leaving. Pieces with a known cost go first. */
export function takeOut(worth, n, fallbackCost) {
  const known = worth.qty - worth.noCost;
  const priced = Math.min(n, Math.max(0, known));
  let value = priced && (priced === known ? worth.value : money((worth.value * priced) / known));
  let noCost = Math.min(n - priced, Math.max(0, worth.noCost));
  // More than there should be: two phones sold the same piece.
  const extra = n - priced - noCost;
  if (extra > 0) {
    if (cost(fallbackCost)) value = money(value + extra * fallbackCost);
    else noCost += extra;
  }
  return { value: money(value), noCost };
}

/** The value of `n` pieces found again, at the average cost of the rest. */
export function putBack(worth, n, fallbackCost) {
  const known = worth.qty - worth.noCost;
  const unit = known > 0 && worth.value > 0 ? worth.value / known : cost(fallbackCost);
  return unit ? { value: money(n * unit), noCost: 0 } : { value: 0, noCost: n };
}

/** The average buying price to show for one piece, or null when it is not known. */
export function averageOf(worth) {
  const known = worth.qty - worth.noCost;
  return known > 0 && worth.value > 0 ? money(worth.value / known) : null;
}

/** Share `total` over amounts in whole cents, so the parts always add up. */
export function shareOut(total, weights) {
  const sum = weights.reduce((all, weight) => all + weight, 0);
  let left = money(total);
  let weightLeft = sum;
  return weights.map((weight) => {
    const part = weightLeft > 0 ? money((left * weight) / weightLeft) : 0;
    left = money(left - part);
    weightLeft -= weight;
    return part;
  });
}

/** worthOf(record, isSize) for many records at once, from all movements. */
export function worthReader(moves, items = []) {
  const byRecord = new Map();
  for (const move of moves) {
    const key = move.itemId + "|" + (move.sizeId ?? "");
    if (!byRecord.has(key)) byRecord.set(key, []);
    byRecord.get(key).push(move);
  }
  const itemById = new Map(items.map((item) => [String(item.id), item]));
  return {
    item: (item) => stockWorth(item, byRecord.get(item.id + "|") || []),
    size: (size) => {
      const item = itemById.get(String(size.itemId));
      return stockWorth(size, byRecord.get(size.itemId + "|" + size.id) || [], item?.buyPrice ?? item?.buy ?? item?.defaultBuy);
    },
  };
}
