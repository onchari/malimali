// Low-stock and out-of-stock monitor.

import { activeItems } from "./catalog-state.js";
import { escapeHtml, fmt, jsArg } from "../core/format.js";
import { can } from "../auth/access.js";
import { db } from "../db/connection.js";
import { dbAll } from "../db/store.js";
import { enrichShoeItems } from "./shoe-sizes.js";
import { loadStockQuantities, sizesOfItem } from "./stock-ledger.js";

async function getStockMonitorRows() {
  const items = await activeItems();
  const stock = await loadStockQuantities();
  await enrichShoeItems(items);
  const sizes = await dbAll("shoe_sizes");
  const wishlist = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const rows = [];

  for (const item of items) {
    if (item.isShoe) {
      for (const sz of sizesOfItem(item, sizes)) {
        const availableQty = stock.forSize(sz);
        if (availableQty < 0) {
          rows.push({
            kind: "conflict",
            itemId: item.id,
            size: sz.size,
            name: item.name || item.code,
            code: item.code,
            type: item.type || "",
            qty: availableQty,
            buyPrice: sz.buyPrice || item.buyPrice || item.buy || 0,
          });
          continue;
        }
        if (availableQty > 0) continue;
        rows.push({
          kind: "out",
          itemId: item.id,
          size: sz.size,
          name: item.name || item.code,
          code: item.code,
          type: item.type || "",
          qty: 0,
          buyPrice: sz.buyPrice || item.buyPrice || item.buy || 0,
          label: "Out of stock - size " + sz.size,
        });
      }
    } else if (!item.isRecord) {
      const availableQty = stock.forItem(item);
      if (availableQty <= 0) {
        rows.push({
          kind: availableQty < 0 ? "conflict" : "out",
          itemId: item.id,
          name: item.name || item.code,
          code: item.code,
          type: item.type || "",
          qty: availableQty,
          buyPrice: item.buyPrice || item.buy || 0,
          label: availableQty < 0 ? "Negative stock after sync" : "Out of stock",
        });
      }
    }
  }

  wishlist
    .filter((w) => (w.status || "prospective") !== "stocked")
    .forEach((w) =>
      rows.push({
        kind:
          (w.status || "") === "unaccounted" ? "unaccounted" : "prospective",
        wishId: w.id,
        name: w.name || w.code || "Prospective item",
        code: w.code || "",
        type: w.type || "",
        qty: w.qty || 0,
        buyPrice: w.estimatedCost || 0,
        note: w.note || "",
        label:
          (w.status || "") === "unaccounted" ? "Not accounted" : "Prospective",
      }),
    );

  return rows.sort((a, b) => {
    const order = { conflict: 0, out: 1, unaccounted: 2, prospective: 3 };
    if (a.kind !== b.kind) return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
    return (a.name || "").localeCompare(b.name || "");
  });
}

export async function renderStockMonitorSummary() {
  const rows = await getStockMonitorRows();
  const wishCount = rows.filter((r) => r.kind === "prospective").length;
  const wishSub = document.getElementById("wishlist-sub");
  if (wishSub) wishSub.textContent = wishCount + " prospective items";
}

export function closeStockMonitor() {
  const sheet = document.getElementById("stock-monitor-sheet");
  if (sheet) sheet.classList.remove("open");
}

export async function renderStockMonitor() {
  const targets = [
    {
      list: document.getElementById("stock-monitor-list"),
      counts: document.getElementById("stock-monitor-counts"),
      sheetOnly: true,
    },
    {
      list: document.getElementById("inventory-monitor-list"),
      counts: document.getElementById("inventory-monitor-counts"),
      sheetOnly: false,
    },
  ].filter((t) => t.list);
  if (!targets.length) return;
  const allRows = await getStockMonitorRows();
  const rows = allRows.filter(
    (row) => row.kind === "conflict" || row.kind === "out" || row.kind === "unaccounted",
  );
  const conflictCount = rows.filter((row) => row.kind === "conflict").length;
  const outCount = rows.filter((row) => row.kind === "out").length;
  const unaccountedCount = rows.filter(
    (row) => row.kind === "unaccounted",
  ).length;
  const html = rows.length
    ? rows
        .map((row) => {
          const cls = row.kind === "conflict" ? "conflict" : row.kind === "out" ? "out" : "unaccounted";
          const status =
            row.kind === "conflict"
              ? `<span class="tag tag-red">${row.size ? "Size " + escapeHtml(row.size) + " is short by " : "Stock short by "}${Math.abs(row.qty)} after sync</span>`
              : row.kind === "out"
              ? `<span class="tag tag-red">${row.size ? "Size " + escapeHtml(row.size) + " out of stock" : "Out of stock"}</span>`
              : '<span class="tag tag-blue">Not accounted</span>';
          const restockAction =
            row.kind === "conflict"
              ? "countStockConflict(" + row.itemId + "," + (row.size == null ? "null" : jsArg(row.size)) + ")"
              : row.kind === "out"
              ? "restockFromMonitor(" +
                row.itemId +
                (row.size ? "," + row.size : "") +
                ")"
              : "openWishlistDetail(" + row.wishId + ")";
          const deleteBtn =
            row.kind === "unaccounted"
              ? '<button class="icon-btn" data-click="event.stopPropagation();deleteWishlistItem(' +
                row.wishId +
                ')" title="Remove"><i class="fa-solid fa-trash"></i></button>'
              : "";
          return (
            '<div class="stock-monitor-row ' +
            cls +
            '" data-click="' +
            restockAction +
            '" data-enter="' +
            restockAction +
            '" role="button" tabindex="0">' +
            '<div class="stock-monitor-body">' +
            '<div class="stock-monitor-name">' +
            escapeHtml(row.name) +
            "</div>" +
            '<div class="stock-monitor-meta">' +
            escapeHtml(row.code || "No code") +
            (row.type ? " - " + escapeHtml(row.type) : "") +
            (row.kind === "conflict" ? "" : row.qty ? " - target " + row.qty : "") +
            (row.buyPrice && can("seeCost") ? " - " + fmt(row.buyPrice) : "") +
            "</div>" +
            '<div style="margin-top:8px;display:flex;gap:4px;flex-wrap:wrap;">' +
            status +
            (row.note
              ? '<span class="tag tag-gray">' + escapeHtml(row.note) + "</span>"
              : "") +
            "</div>" +
            "</div>" +
            '<div class="stock-monitor-actions">' +
            '<button class="btn btn-tonal" data-click="event.stopPropagation();' +
            restockAction +
            '" title="' +
            (row.kind === "conflict" ? "Count stock" : "Restock") +
            '"><i class="fa-solid fa-boxes-stacked" aria-hidden="true"></i> ' +
            (row.kind === "conflict" ? "Count stock" : "Restock") +
            "</button>" +
            deleteBtn +
            "</div>" +
            "</div>"
          );
        })
        .join("")
    : '<div class="empty-state"><i class="fa-solid fa-circle-check" aria-hidden="true"></i><strong>Everything is in stock</strong><span>Items that run out show here.</span></div>';

  targets.forEach((target) => {
    if (target.counts) {
      target.counts.innerHTML =
        '<div class="stock-monitor-pill red">' +
        conflictCount +
        " Stock conflicts</div>" +
        '<div class="stock-monitor-pill red">' +
        outCount +
        " Out of stock</div>" +
        '<div class="stock-monitor-pill blue">' +
        unaccountedCount +
        " Not accounted</div>";
    }
    target.list.innerHTML = html;
  });
}

