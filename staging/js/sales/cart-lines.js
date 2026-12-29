// Turns cart lines into something another phone can open, and back, and shares
// a discount over the lines so every sale records what was really paid.

import { money } from "../core/format.js";
import { findProduct, loadProducts } from "../records/products.js";

/** Lines for a quotation or held order: linked by cloud ID, not by this phone's numbers. */
export async function portableLines(lines) {
  const products = await loadProducts();
  return lines.map(({ itemId, sizeId, ...line }) => {
    const product = itemId == null ? null : products.find((entry) => entry.itemId === itemId && (entry.sizeId ?? null) === (sizeId ?? null));
    if (itemId != null && !product) throw new Error((line.name || "An item") + " is no longer in inventory");
    return product ? { ...line, itemFbId: product.itemFbId, sizeFbId: product.sizeFbId, sizeText: product.sizeText } : line;
  });
}

/** Lines ready for this phone's cart, and what could not be brought back. */
export async function linesForCart(lines) {
  const products = await loadProducts();
  const ready = [];
  const problems = [];
  for (const line of lines) {
    if (!line.itemFbId) {
      ready.push({ ...line, itemId: null, sizeId: null });
      continue;
    }
    const product = findProduct(products, line);
    if (!product) {
      problems.push(line.name + " is no longer in inventory");
      continue;
    }
    if (product.qty != null && product.qty < line.qty) problems.push(line.name + ": only " + Math.max(0, product.qty) + " in stock");
    ready.push({
      ...line,
      itemId: product.itemId,
      sizeId: product.sizeId,
      sizeText: product.sizeText,
      name: product.item.name || product.item.code || line.name,
      code: product.code,
      type: product.type,
      listPrice: product.sell || null,
      isRecord: product.isRecord,
      addToInventory: false,
      buyPrice: null,
    });
  }
  return { ready, problems };
}

/**
 * Share a discount over the lines by value, in whole cents, and add delivery as
 * its own line. Each price is what the customer pays for one piece, so quantity
 * times price adds up to the discounted total exactly.
 */
export function checkoutLines(lines, { discount = 0, delivery = 0 } = {}) {
  const totals = lines.map((line) => money(line.qty * line.price));
  const subtotal = money(totals.reduce((sum, value) => sum + value, 0));
  let left = Math.round(discount * 100);
  const shared = lines.map((line, i) => {
    if (!left) return line;
    const off = i === lines.length - 1 ? left : Math.min(left, Math.round((discount * totals[i] * 100) / subtotal));
    left -= off;
    if (!off) return line;
    return { ...line, price: (Math.round(totals[i] * 100) - off) / 100 / line.qty, listPrice: line.listPrice || line.price, discount: off / 100 };
  });
  if (delivery > 0)
    shared.push({ itemId: null, sizeId: null, name: "Delivery", type: "Service", qty: 1, price: money(delivery), service: true, isRecord: true });
  return shared;
}
