// Pure calculations for daily revenue, profit and payment methods.

export function _businessDaySalesTotals(sales) {
  const totals = {
    revenue: 0,
    profit: 0,
    itemsSold: 0,
    unknownRevenue: 0,
    unknownProfit: 0,
  };
  for (const sale of sales) {
    const rawQty = sale.qty;
    const qty =
      rawQty == null || rawQty === ""
        ? 1
        : Number.isFinite(Number(rawQty)) && (Number(rawQty) >= 0 || sale.refundOf)
          ? Number(rawQty)
          : 0;
    const unitPrice = [
      sale.actualPrice,
      sale.priceUsed,
      sale.sellPrice,
      sale.sell,
    ]
      .map((value) => (value == null || value === "" ? NaN : Number(value)))
      .find((value) => Number.isFinite(value) && value >= 0);
    const recordedRevenue =
      sale.revenue == null || sale.revenue === "" ? NaN : Number(sale.revenue);
    const revenue = Number.isFinite(recordedRevenue)
      ? recordedRevenue
      : Number.isFinite(unitPrice)
        ? unitPrice * qty
        : NaN;
    if (Number.isFinite(revenue)) totals.revenue += revenue;
    else totals.unknownRevenue++;

    const rawBuyPrice = sale.buyPrice ?? sale.buy;
    const noCost = rawBuyPrice == null || rawBuyPrice === "";
    // Older versions saved an unknown cost as zero profit. Zero profit with no
    // cost recorded means "not known", not "sold at cost".
    const recordedProfit =
      sale.profit == null ||
      sale.profit === "" ||
      (sale.offStock && noCost && Number(sale.profit) === 0)
        ? NaN
        : Number(sale.profit);
    const buyPrice =
      rawBuyPrice == null || rawBuyPrice === "" ? NaN : Number(rawBuyPrice);
    const profit = Number.isFinite(recordedProfit)
      ? recordedProfit
      : Number.isFinite(buyPrice) &&
          buyPrice >= 0 &&
          Number.isFinite(revenue)
        ? revenue - buyPrice * qty
        : Number.isFinite(unitPrice) &&
            Number.isFinite(buyPrice) &&
            buyPrice >= 0
          ? qty * (unitPrice - buyPrice)
        : NaN;
    if (Number.isFinite(profit)) totals.profit += profit;
    else totals.unknownProfit++;
    totals.itemsSold += qty;
  }
  return totals;
}

export function _saleHasPaymentMethod(sale, method) {
  if (Array.isArray(sale.paymentBreakdown))
    return sale.paymentBreakdown.some(
      (entry) => entry.method === method && Number(entry.amount) > 0,
    );
  return (sale.paymentMethod || "cash") === method;
}

export function _businessDayPaymentTotals(sales, method) {
  const totals = { revenue: 0, unknownRevenue: 0 };
  for (const sale of sales) {
    if (Array.isArray(sale.paymentBreakdown)) {
      const amount = sale.paymentBreakdown
        .filter((entry) => entry && entry.method === method)
        .reduce((sum, entry) => {
          const value = Number(entry.amount);
          return Number.isFinite(value) && value >= 0 ? sum + value : sum;
        }, 0);
      totals.revenue += amount;
      continue;
    }
    if ((sale.paymentMethod || "cash") !== method) continue;
    const total = _businessDaySalesTotals([sale]);
    totals.revenue += total.revenue;
    totals.unknownRevenue += total.unknownRevenue;
  }
  return totals;
}

/** Profit text that never hides the part that is not known. */
export function _profitLabel(totals, format) {
  if (!totals.unknownProfit) return format(totals.profit);
  const sales = totals.unknownProfit + (totals.unknownProfit === 1 ? " sale has" : " sales have");
  return format(totals.profit) + " (" + sales + " no cost)";
}

export function _unknownSalesLabel(count) {
  return `Unavailable for ${count} sale${count === 1 ? "" : "s"}`;
}
