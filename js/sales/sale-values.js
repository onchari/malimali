// Reads quantity and prices from current and older sale records.

export function _normaliseSellName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The short number on a receipt. */
export const receiptNumber = (sale) =>
  String(sale.receiptId || sale.fbId || sale.id).replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase();

export function _saleQuantity(sale) {
  if (sale.qty == null || sale.qty === "") return 1;
  const quantity = Number(sale.qty);
  if (!Number.isFinite(quantity)) return 0;
  return quantity >= 0 || sale.refundOf ? quantity : 0;
}

export function _saleUnitPrice(sale) {
  for (const value of [sale.actualPrice, sale.priceUsed, sale.sellPrice]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return 0;
}

export function _saleBuyPrice(sale) {
  for (const value of [sale.buyPrice, sale.buy]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return null;
}

/** Profit of a sale, or null when its cost is not known. */
export function _saleProfit(sale) {
  if (sale.profit == null || String(sale.profit).trim() === "" || !Number.isFinite(Number(sale.profit)))
    return null;
  // Older versions saved an unknown cost as zero profit.
  if (sale.offStock && Number(sale.profit) === 0 && _saleBuyPrice(sale) == null) return null;
  return Number(sale.profit);
}

/** How many sales these lines are: one receipt with three products is one sale, and a refund is none. */
export const countSales = (lines) =>
  new Set(lines.filter((sale) => !sale.refundOf).map((sale) => sale.receiptId || sale.fbId || "id" + sale.id)).size;
