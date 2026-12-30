// Turns cart lines into something another phone can open, and back, and shares
// a discount over the lines so every sale records what was really paid.

import { money } from "../core/format.js?build=80e509788720";
import { findProduct, loadProducts } from "../records/products.js?build=80e509788720";

/** Lines for a quotation or held order: linked by cloud ID, not by this phone's numbers. */
export async function portableLines(lines) {
  const products = await loadProducts();
  return lines.map(({ itemId, sizeId, okPrice, newPrice, approvedBy, approvedQty, ...line }) => {
    const product = itemId == null ? null : products.find((entry) => entry.itemId === itemId && (entry.sizeId ?? null) === (sizeId ?? null));
    if (itemId != null && !product) throw new Error((line.name || "An item") + " is no longer in inventory");
    return product ? { ...line, itemFbId: product.itemFbId, sizeFbId: product.sizeFbId, sizeText: product.sizeText } : line;
  });
}

/**
 * Lines ready for this phone's cart, and what could not be brought back. The
 * prices of a quotation were `agreed`, so a later price change is not asked about.
 */
export async function linesForCart(lines, { agreed = false } = {}) {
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
    if (product.qty != null && !line.counted && product.qty < line.qty) problems.push(line.name + ": only " + Math.max(0, product.qty) + " in stock");
    ready.push({
      ...line,
      itemId: product.itemId,
      sizeId: product.sizeId,
      sizeText: product.sizeText,
      name: product.item.name || product.item.code || line.name,
      code: product.code,
      type: product.type,
      listPrice: (!agreed && line.listPrice) || product.sell || null,
      isRecord: product.isRecord,
      addToInventory: false,
      buyPrice: null,
    });
  }
  return { ready, problems };
}

/** What the seller took off one line: an amount, or a percentage of it. */
export function lineDiscount(line) {
  const gross = money(line.qty * line.price);
  const off = line.offPercent ? money((gross * line.offPercent) / 100) : money(line.offAmount || 0);
  return off < gross ? off : 0;
}

/**
 * Share a discount over the lines by value, in whole cents, and add delivery as
 * its own line. Each price is what the customer pays for one piece, so quantity
 * times price adds up to the discounted total exactly.
 */
export function checkoutLines(lines, { discount = 0, delivery = 0 } = {}) {
  const own = lines.map(lineDiscount);
  const totals = lines.map((line, i) => money(line.qty * line.price - own[i]));
  const subtotal = money(totals.reduce((sum, value) => sum + value, 0));
  if (discount && !(discount < subtotal)) throw new Error("The discount must be less than the total");
  let before = 0;
  const shareUpTo = (value) => Math.round((discount * value * 100) / subtotal);
  const shared = lines.map((line, i) => {
    // Rounded on the running total, so no line gets more off than it costs.
    const shared = discount ? shareUpTo(before + totals[i]) - shareUpTo(before) : 0;
    const off = shared + Math.round(own[i] * 100);
    before = money(before + totals[i]);
    if (!off) return line;
    return { ...line, price: (Math.round(totals[i] * 100) - shared) / 100 / line.qty, listPrice: line.listPrice || line.price, priceBefore: line.price, discount: off / 100 };
  });
  if (delivery > 0)
    shared.push({ itemId: null, sizeId: null, name: "Delivery", type: "Service", qty: 1, price: money(delivery), service: true, isRecord: true });
  return shared;
}
