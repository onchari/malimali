// Sales history table, sorting and totals.

import { amountText, escapeHtml } from "../core/format.js";
import { allItems } from "../inventory/catalog-state.js";
import {
  _saleBuyPrice,
  _saleQuantity,
  _saleUnitPrice,
  _saleProfit,
  countSales,
} from "./sale-values.js";
import { _histCountLabel, _histPartialTotal } from "./history-range.js";
import { renderHistoryPage } from "./history-page.js";

// Money formatted for a table cell (no currency prefix - shown once in the header instead)
export function _fmtNum(n) {
  return amountText(n);
}

export let _histSort = { key: "date", dir: -1 };

function _histSortArrow(key) {
  if (_histSort.key !== key) return '<span class="hist-sort-arrow">↕</span>';
  return `<span class="hist-sort-arrow hist-sort-arrow-active">${_histSort.dir === 1 ? "↑" : "↓"}</span>`;
}

function _histSortButton(label, key, title = label) {
  return `<button type="button" class="hist-sort-btn" title="${title}" aria-label="${title === label ? "Sort by " + label : label + ": " + title.toLowerCase()}" data-click="sortHistTable('${key}')">${label}${_histSortArrow(key)}</button>`;
}

function sortHistTable(key) {
  if (_histSort.key === key) _histSort.dir *= -1;
  else {
    _histSort.key = key;
    _histSort.dir = key === "item" ? 1 : -1;
  }
  renderHistoryPage();
}
window.sortHistTable = sortHistTable;

export function _histSalesTotals(sales) {
  const totals = sales.reduce(
    (sum, sale) => {
      const qty = _saleQuantity(sale);
      sum.qty += qty;
      const buyPrice = _saleBuyPrice(sale);
      if (buyPrice != null) sum.buy += buyPrice * qty;
      else sum.unknownCost += 1;
      sum.sale += _saleUnitPrice(sale) * qty;
      const profit = _saleProfit(sale);
      if (profit == null) sum.unknownProfit += 1;
      else sum.profit += profit;
      return sum;
    },
    {
      qty: 0,
      buy: 0,
      unknownCost: 0,
      sale: 0,
      profit: 0,
      unknownProfit: 0,
    },
  );
  return { ...totals, transactions: countSales(sales) };
}

function _histTotalsRow(totals) {
  const costTotal =
    _histPartialTotal(_fmtNum(totals.buy), totals.unknownCost);
  const profitTotal =
    _histPartialTotal(_fmtNum(totals.profit), totals.unknownProfit);
  const transactionCount = _histCountLabel(
    totals.transactions,
    "sale",
  );
  const itemCount = _histCountLabel(totals.qty, "item");
  return `<tr class="hist-totals-top">
    <td class="hist-num"></td>
    <td class="hist-name">
      <strong class="hist-total-label">Totals</strong>
      <span class="hist-total-meta">
        <span>${transactionCount}</span>
        <span aria-hidden="true">·</span>
        <span>${itemCount}</span>
      </span>
    </td>
    <td class="cost-only hist-unit"></td>
    <td class="cost-only">${costTotal}</td>
    <td>${_fmtNum(totals.sale)}</td>
    <td class="cost-only ${totals.unknownProfit ? "" : totals.profit >= 0 ? "hp-pos" : "hp-neg"}">${profitTotal}</td>
    <td class="hist-td-chevron"></td>
  </tr>`;
}

// ── Tabular sale record renderer ────────────────────────────────────
export function _histTable(sales) {
  const totals = _histSalesTotals(sales);
  const sorted = [...sales].sort((a, b) => {
    const qtyA = _saleQuantity(a),
      qtyB = _saleQuantity(b);
    const values =
      {
        date: [
          new Date(a.date || 0).getTime(),
          new Date(b.date || 0).getTime(),
        ],
        item: [
          (a.itemName || a.itemCode || "Item").toLowerCase(),
          (b.itemName || b.itemCode || "Item").toLowerCase(),
        ],
        unitCost: [_saleBuyPrice(a) ?? -1, _saleBuyPrice(b) ?? -1],
        cost: [
          (_saleBuyPrice(a) ?? 0) * qtyA,
          (_saleBuyPrice(b) ?? 0) * qtyB,
        ],
        revenue: [_saleUnitPrice(a) * qtyA, _saleUnitPrice(b) * qtyB],
        earning: [a.profit || 0, b.profit || 0],
      }[_histSort.key] || [];
    const result = values[0] < values[1] ? -1 : values[0] > values[1] ? 1 : 0;
    if (result === 0 && _histSort.key === "date") {
      const idA = Number(a.id);
      const idB = Number(b.id);
      const tie = Number.isFinite(idA) && Number.isFinite(idB)
        ? idA < idB ? -1 : idA > idB ? 1 : 0
        : String(a.fbId || "").localeCompare(String(b.fbId || ""));
      return tie * _histSort.dir;
    }
    return result * _histSort.dir;
  });

  const detailRows = sorted
    .map((s, i) => {
      const qty = _saleQuantity(s);
      const unitCost = _saleBuyPrice(s);
      const hasCost = unitCost != null;
      const buy = unitCost * qty;
      const sell = _saleUnitPrice(s) * qty;
      const known = _saleProfit(s);
      const hasProfit = known != null;
      const profit = known || 0;
      const rawName =
        (s.refundOf ? "Refund: " : "") +
        (s.itemName || s.itemCode || "Item") +
        (s.itemSize ? " · Sz " + s.itemSize : "") +
        (Math.abs(qty) > 1 ? " ×" + Math.abs(qty) : "");
      const click = s.id ? `data-click="openSaleDetail(${s.id})"` : "";
      const profCls = !hasProfit ? "" : profit >= 0 ? "hp-pos" : "hp-neg";
      const inInv = allItems.some(
        (item) =>
          (s.itemId && item.id === s.itemId) ||
          (s.itemCode && item.code === s.itemCode),
      );
      const invBadge = inInv
        ? '<span class="inv-circle inv-circle-found" title="In inventory">✓</span>'
        : '<span class="inv-circle inv-circle-missing" title="Not in inventory">✕</span>';
      // Row number: 1 = most recent (top), n = oldest (bottom)
      return (
        `<tr class="hist-clickable-row" ${click}>` +
        `<td class="hist-num">${i + 1}</td>` +
        `<td class="hist-name">${escapeHtml(rawName)}${hasCost ? `<small class="hist-each cost-only">${_fmtNum(unitCost)} each</small>` : ""}</td>` +
        `<td class="cost-only hist-unit">${hasCost ? _fmtNum(unitCost) : "N/A"}</td>` +
        `<td class="cost-only">${hasCost ? _fmtNum(buy) : "N/A"}</td>` +
        `<td>${_fmtNum(sell)}</td>` +
        `<td class="cost-only ${profCls}">${hasProfit ? _fmtNum(profit) : "N/A"}</td>` +
        `<td class="hist-td-chevron">${invBadge}</td>` +
        `</tr>`
      );
    })
    .join("");

  return (
    `<div class="hist-table-wrap"><table class="hist-table hist-table-lined">` +
    `<thead>` +
    _histTotalsRow(totals) +
    `<tr>` +
    `<th class="hist-num">#</th>` +
    `<th>${_histSortButton("Item", "item")}</th>` +
    `<th class="cost-only hist-unit">${_histSortButton("Each", "unitCost", "Unit cost per item")}</th>` +
    `<th class="cost-only">${_histSortButton("Buy", "cost")}</th>` +
    `<th>${_histSortButton("Sale", "revenue")}</th>` +
    `<th class="cost-only">${_histSortButton("Profit", "earning")}</th>` +
    `<th class="hist-td-chevron"><span class="is-screen-reader-only">In inventory</span></th>` +
    `</tr>` +
    `</thead>` +
    `<tbody>${detailRows}</tbody>` +
    `</table></div>`
  );
}

// Imported variables are read-only, so other modules change these through setters.
export function setHistSort(value) {
  _histSort = value;
  return value;
}
