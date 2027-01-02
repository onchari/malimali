// One product of the stock list: its table row on the Inventory page and its
// tile on the Sales page.

import { amountText, escapeHtml, fmtN, jsArg } from "../core/format.js";
import { getItemPhoto } from "../photos/photo-store.js";
import { LOW_STOCK_LEVEL } from "./catalog-state.js";
import { getTypeObj } from "./category-tree.js";
import { sizesOfItem } from "./stock-ledger.js";

const getStockState = (quantity, isRecord, item) => {
  if (isRecord) return { label: "Record", className: "record" };
  if (quantity <= 0) return { label: "Out of stock", className: "out" };
  if (quantity <= (item?.minQty ?? LOW_STOCK_LEVEL))
    return { label: "Low stock", className: "low" };
  return { label: "In stock", className: "in" };
};

const thumbnail = (item) => {
  const photo = getItemPhoto(item.id);
  return `<span class="stock-table-thumb">${
    photo
      ? `<img src="${escapeHtml(photo)}" alt="" loading="lazy">`
      : `<span aria-hidden="true">${escapeHtml(getTypeObj(item.type)?.emoji || "📦")}</span>`
  }</span>`;
};

const tileCode = (item) =>
  `<small class="pos-code">${escapeHtml([item.code, String(item.notes || "").trim()].filter(Boolean).join(" · "))}</small>`;

const tileDetails = (item) =>
  `<button type="button" class="icon-btn pos-info" data-click="openSheet(${Number(item.id)})" aria-label="Details of ${escapeHtml(item.name || item.code || "")}" title="Details"><i class="fa-solid fa-info" aria-hidden="true"></i></button>`;

const productCopy = (item, name, counted = !!item.stockCountConfirmed) => {
  const notes = escapeHtml(String(item.notes || "").trim());
  return `<span class="stock-table-product-copy">
            <span class="stock-table-name">${name}</span>
            <span class="stock-table-code">${item.needsCount ? '<span class="tag tag-red">Count needed</span> ' : ""}${counted ? '<span class="tag tag-green">Stock counted</span> ' : ""}${escapeHtml(item.code || "")}${item.brand ? " · " + escapeHtml(item.brand) : ""}${notes ? `<span class="stock-table-notes"> · ${notes}</span>` : ""}</span>
          </span>`;
};

const buyCell = (price) =>
  `<td class="stock-table-number stock-table-buy cost-only" data-label="Buying">${price == null ? "Varies" : Number(price) > 0 ? amountText(price) : "Not known"}</td>`;

function selectionControl(item, selection) {
  if (!selection?.enabled) return "";
  const id = Number(item.id);
  const name = escapeHtml(item.name || item.code || "item");
  return `<label class="inventory-select-item"><input type="checkbox" value="${id}"${selection.selected ? " checked" : ""} aria-label="Select ${name}" data-click="event.stopPropagation()" data-change="event.stopPropagation();toggleInventoryItemSelection(${id}, this.checked)"><span class="is-screen-reader-only">Select ${name}</span></label>`;
}

/** One counted line: an item, or one size or variant of it. */
function addLine(out, { item, variant = "", quantity = 0, buyPrice = item.buyPrice || item.buy || 0, sellPrice = item.sellPrice || item.sell || 0, size = "", sizeId = null, counted = !!item.stockCountConfirmed, tile = true, selection = null }) {
  const isRecord = !!item.isRecord;
  const id = Number(item.id);
  const state = getStockState(quantity, isRecord, item);
  const name = escapeHtml((item.name || item.code || "") + (variant ? " · " + variant : ""));
  const notes = escapeHtml(String(item.notes || "").trim());
  const soldOut = state.className === "out" && !isRecord;
  const sellForm = size !== "" ? `openSellShoeModal(${id}, ${Number(size)})` : `openSellModal(${id})`;
  const open = item.isShoe && size !== ""
    ? `openSheet(${id}, ${Number(size)})`
    : size !== ""
      ? `openShoeSizeCard(${jsArg(item.code)}, ${Number(size)})`
      : `openSheet(${id})`;
  const countButton =
    !isRecord && (!item.isShoe || sizeId != null)
      ? `<button type="button" class="stock-table-count-button" data-click="countInventoryChild(${id}, ${sizeId == null ? "null" : Number(sizeId)})" aria-label="Count ${name}">Count</button>`
      : "";
  if (tile)
    out.cards += `<div class="pos-card${soldOut ? " is-out" : ""}">
        <button type="button" class="pos-add" data-click="addProductToCart(${id}, ${sizeId == null ? "null" : Number(sizeId)})"${soldOut ? " disabled" : ""}>
          <span class="is-screen-reader-only">Add to the cart: </span>${thumbnail(item)}<span class="pos-name">${name}</span>${tileCode(item)}<strong>${Number(sellPrice) > 0 ? amountText(sellPrice) : "Set a price"}</strong>
          <span class="stock-status ${state.className}">${isRecord ? "Not counted" : soldOut ? "Out of stock" : fmtN(quantity) + " in stock"}</span></button>
        ${soldOut ? "" : `<button type="button" class="icon-btn pos-more" data-click="${sellForm}" aria-label="Sell ${name} at another price or quantity" title="Another price or quantity"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>`}
        ${tileDetails(item)}
      </div>`;
  out.rows += `
      <tr class="stock-table-row-${state.className}" data-item-id="${id}"${item.isShoe && size !== "" ? ` data-shoe-size="${Number(size)}"` : ""} data-row="${open}" data-enter="${open}" tabindex="0" aria-label="Open ${name}${notes ? "; notes: " + notes : ""}; status: ${state.label}">
        <td class="stock-table-product"><span class="stock-table-product-content">${selectionControl(item, selection)}${thumbnail(item)}${productCopy(item, name, counted)}</span></td>
        ${buyCell(buyPrice)}
        <td class="stock-table-quantity" data-label="Stock"><span class="stock-table-qty">${isRecord ? "-" : fmtN(quantity) + " pcs"}</span></td>
        <td class="stock-table-status"><span class="stock-status ${state.className}"${isRecord || soldOut ? "" : ` data-qty="${fmtN(quantity)} pcs"`}>${state.label}</span></td>
        <td class="stock-table-number stock-table-selling" data-label="Selling">${Number(sellPrice) > 0 ? amountText(sellPrice) : "Not set"}</td>
        <td class="stock-table-action">${countButton}<button type="button" class="stock-table-sell-button" data-click="${sellForm}" aria-label="Sell ${name}"${soldOut ? " disabled" : ""}>Sell</button></td>
      </tr>`;
}

const sizeLine = (item, size, quantity) => ({
  item,
  size: size.size,
  sizeId: size.id,
  variant: "Size " + size.size,
  quantity,
  buyPrice: size.buyPrice || item.buyPrice || item.buy || 0,
  sellPrice: size.sellPrice || item.sellPrice || item.sell || 0,
  counted: !!size.stockCountConfirmed,
});

function groupPrice(item, children, field, fallback) {
  const prices = [
    ...new Set(
      children.map(
        (child) =>
          parseFloat(child[field]) ||
          parseFloat(item[fallback]) ||
          parseFloat(item[field === "buyPrice" ? "buy" : "sell"]) ||
          0,
      ),
    ),
  ];
  return prices.length === 1 ? prices[0] : null;
}

/** Footwear in several sizes: one row that opens to show them, and one tile with a button for each. */
function shoeGroup(out, item, sizes, stock, selection) {
  const quantities = sizes.map((size) => stock.forSize(size) || 0);
  const totalQuantity = quantities.reduce((total, quantity) => total + quantity, 0);
  // The group is out of stock only when every size is.
  const stockState = getStockState(totalQuantity, !!item.isRecord, item);
  const available = quantities.filter((quantity) => quantity > 0).length;
  const safeName = escapeHtml(item.name || item.code || "");
  const groupId = `stock-shoe-group-${Number(item.id)}`;
  const children = { rows: "", cards: "" };
  sizes.forEach((size, i) => addLine(children, { ...sizeLine(item, size, quantities[i]), tile: false }));
  const allCounted = sizes.length > 0 && sizes.every((size) => !!size.stockCountConfirmed);
  const commonBuy = groupPrice(item, sizes, "buyPrice", "buy");
  const commonSell = groupPrice(item, sizes, "sellPrice", "sell");
  out.cards += `<div class="pos-card pos-shoe"><div class="pos-add">${thumbnail(item)}<span class="pos-name">${safeName}</span>${tileCode(item)}<strong>${commonSell ? amountText(commonSell) : "Price by size"}</strong>
    <span class="pos-sizes" role="group" aria-label="Sizes">${sizes
      .map((size, i) => `<button type="button" data-click="addProductToCart(${Number(item.id)}, ${Number(size.id)})"${quantities[i] > 0 ? "" : " disabled"} aria-label="${safeName} size ${escapeHtml(String(size.size))}: ${quantities[i] > 0 ? quantities[i] + " in stock, add to the cart" : "out of stock"}">${escapeHtml(String(size.size))}</button>`)
      .join("")}</span></div>${tileDetails(item)}</div>`;
  out.rows += `
    <tr class="stock-table-row-${stockState.className} stock-table-shoe-group" data-item-id="${Number(item.id)}" data-row="openSheet(${Number(item.id)})" data-enter="openSheet(${Number(item.id)})" tabindex="0" aria-label="Open ${safeName} product; ${sizes.length} sizes">
      <td class="stock-table-product"><span class="stock-table-product-content">${selectionControl(item, selection)}${thumbnail(item)}${productCopy(item, safeName, allCounted)}</span></td>
      ${buyCell(commonBuy)}
      <td class="stock-table-quantity" data-label="Stock"><span class="stock-table-qty">${fmtN(totalQuantity)} pcs</span></td>
      <td class="stock-table-status"><span class="stock-status ${available && available < sizes.length ? "low" : stockState.className}" data-qty="${fmtN(totalQuantity)} pcs">${available ? available + " of " + sizes.length + " sizes" : "Out of stock"}</span></td>
      <td class="stock-table-number stock-table-selling" data-label="Selling">${commonSell === null ? "Varies" : commonSell > 0 ? amountText(commonSell) : "Not set"}</td>
      <td class="stock-table-action"><button type="button" class="stock-table-expand btn" data-item-name="${safeName}" data-group-label="sizes" data-click="toggleInventoryGroup(this)" aria-expanded="false" aria-controls="${groupId}" aria-label="Expand ${safeName} sizes">Sizes <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button></td>
    </tr>
    <tr class="stock-table-children stock-table-shoe-children" id="${groupId}" hidden>
      <td colspan="6">
        <table class="inventory-stock-table stock-table-child-table stock-table-shoe-child-table" aria-label="${safeName} sizes">
          <tbody>${children.rows}</tbody>
        </table>
      </td>
    </tr>`;
}

/** Variants stay separate in sales tiles and expand under one inventory parent. */
function variantGroup(out, item, variants, stock, selection) {
  const quantities = variants.map((variant) => stock.forSize(variant) || 0);
  const totalQuantity = quantities.reduce((total, quantity) => total + quantity, 0);
  const stockState = getStockState(totalQuantity, !!item.isRecord, item);
  const available = quantities.filter((quantity) => quantity > 0).length;
  const safeName = escapeHtml(item.name || item.code || "");
  const groupId = `stock-variant-group-${Number(item.id)}`;
  const children = { rows: "", cards: "" };
  const labelFor = (variant) => variant.sizeGroup || variant.size || item.variantType || "Variant";
  variants.forEach((variant, index) =>
    addLine(children, {
      item,
      variant: labelFor(variant),
      quantity: quantities[index],
      sizeId: variant.id,
      counted: !!variant.stockCountConfirmed,
      buyPrice: variant.buyPrice || item.buyPrice || item.buy || 0,
      sellPrice: variant.sellPrice || item.sellPrice || item.sell || 0,
      tile: false,
    }),
  );
  const allCounted = variants.length > 0 && variants.every((variant) => !!variant.stockCountConfirmed);
  const commonBuy = groupPrice(item, variants, "buyPrice", "buy");
  const commonSell = groupPrice(item, variants, "sellPrice", "sell");
  out.rows += `
    <tr class="stock-table-row-${stockState.className} stock-table-variant-group">
      <td class="stock-table-product"><span class="stock-table-product-content">${selectionControl(item, selection)}${thumbnail(item)}${productCopy(item, safeName, allCounted)}</span></td>
      ${buyCell(commonBuy)}
      <td class="stock-table-quantity" data-label="Stock"><span class="stock-table-qty">${fmtN(totalQuantity)} pcs</span></td>
      <td class="stock-table-status"><span class="stock-status ${available && available < variants.length ? "low" : stockState.className}" data-qty="${fmtN(totalQuantity)} pcs">${available ? available + " of " + variants.length + " variants" : "Out of stock"}</span></td>
      <td class="stock-table-number stock-table-selling" data-label="Selling">${commonSell === null ? "Varies" : commonSell > 0 ? amountText(commonSell) : "Not set"}</td>
      <td class="stock-table-action"><button type="button" class="stock-table-expand btn" data-item-name="${safeName}" data-group-label="variants" data-click="toggleInventoryGroup(this)" aria-expanded="false" aria-controls="${groupId}" aria-label="Expand ${safeName} variants">Variants <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button></td>
    </tr>
    <tr class="stock-table-children stock-table-variant-children" id="${groupId}" hidden>
      <td colspan="6">
        <table class="inventory-stock-table stock-table-child-table" aria-label="${safeName} variants">
          <tbody>${children.rows}</tbody>
        </table>
      </td>
    </tr>`;
}

/** { rows, cards }: the HTML of one product. `stock` is from loadStockQuantities. */
export function productHtml(item, allSizes, stock, selection = null) {
  const out = { rows: "", cards: "" };
  if (item.isShoe) {
    const sizes = sizesOfItem(item, allSizes);
    if (!sizes.length) addLine(out, { item, variant: "No sizes", selection });
    else if (sizes.length > 1) shoeGroup(out, item, sizes, stock, selection);
    else addLine(out, { ...sizeLine(item, sizes[0], stock.forSize(sizes[0]) || 0), selection });
    return out;
  }
  const variants = item.hasVariants
    ? allSizes.filter((size) => size.itemCode === item.code).sort((a, b) => String(a.sizeGroup || "").localeCompare(String(b.sizeGroup || "")))
    : [];
  if (variants.length) {
    variantGroup(out, item, variants, stock, selection);
    variants.forEach((variant) => {
      const tile = { rows: "", cards: "" };
      addLine(tile, {
        item,
        variant: variant.sizeGroup || variant.size || item.variantType || "Variant",
        quantity: stock.forSize(variant) || 0,
        buyPrice: variant.buyPrice || item.buyPrice || item.buy || 0,
        sellPrice: variant.sellPrice || item.sellPrice || item.sell || 0,
      });
      out.cards += tile.cards;
    });
  }
  if (!variants.length) addLine(out, { item, variant: item.variant || item.size || "", quantity: stock.forItem(item) || 0, selection });
  return out;
}

window.toggleInventoryGroup = (button) => {
  const open = button.getAttribute("aria-expanded") === "true";
  button.setAttribute("aria-expanded", String(!open));
  button.closest("tr").nextElementSibling.hidden = open;
  button.setAttribute("aria-label", `${open ? "Expand" : "Collapse"} ${button.dataset.itemName} ${button.dataset.groupLabel}`);
};
window.toggleShoeGroup = window.toggleInventoryGroup;
