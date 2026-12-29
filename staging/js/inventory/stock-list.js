// The stock list and its expandable groups.

import { escapeHtml, fmtN } from "../core/format.js";
import { dbAll } from "../db/store.js";
import { UI } from "../ui/dom.js";
import { updateHeader } from "../ui/refresh.js";
import { getItemPhoto } from "../photos/photo-store.js";
import {
  LOW_STOCK_LEVEL,
  allItems,
  setAllItems,
  activeItems,
} from "./catalog-state.js";
import { getTypeObj } from "./category-tree.js";
import { loadStockQuantities, sizesOfItem } from "./stock-ledger.js";
import {
  activeTrackingFilter,
  activeTypeFilter,
  itemMatchesTrackingFilter,
  itemMatchesTypeFilter,
  renderTypeChips,
} from "./stock-filters.js";
import { renderStockMonitorSummary } from "./stock-monitor.js";
import { openSheet } from "./item-detail.js";
import { openShoeSizeCard } from "./shoe-detail.js";
import { openSellModal, openSellShoeModal } from "../sales/sell-modal.js";
import { _gscScore } from "../search/global-search.js";

export async function renderList() {
  setAllItems(await activeItems());
  const search = (
    document.querySelector("[data-stocklist-search]")?.value || ""
  ).toLowerCase();
  const allSizes = await dbAll("shoe_sizes");
  const shoeCodes = new Set(
    allItems.filter((item) => item.isShoe).map((item) => item.code),
  );
  const searchSizesByItemCode = new Map();
  allSizes.forEach((size) => {
    if (!searchSizesByItemCode.has(size.itemCode))
      searchSizesByItemCode.set(size.itemCode, []);
    searchSizesByItemCode
      .get(size.itemCode)
      .push(
        [size.size, shoeCodes.has(size.itemCode) ? "" : size.sizeGroup]
          .filter(Boolean)
          .join(" "),
      );
  });
  const scoreItem = (item) =>
    _gscScore(
      {
        ...item,
        variant: [
          item.variant,
          item.size,
          ...(searchSizesByItemCode.get(item.code) || []),
        ]
          .filter(Boolean)
          .join(" "),
      },
      search,
    );
  renderTypeChips();

  const filtered = allItems
    .filter(
      (item) =>
        (!search || scoreItem(item) > 0) &&
        itemMatchesTypeFilter(item, activeTypeFilter) &&
        itemMatchesTrackingFilter(item, activeTrackingFilter),
    )
    .sort((a, b) => {
      if (search) return scoreItem(b) - scoreItem(a);
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  updateHeader();
  const stockListCount = UI.el("stock-list-count");
  if (stockListCount)
    stockListCount.textContent =
      filtered.length + " of " + allItems.length + " items";

  const lists = document.querySelectorAll("[data-stocklist-items]");
  if (!lists.length) return;

  if (!filtered.length) {
    const hasNoItems =
      allItems.length === 0 &&
      !search &&
      activeTypeFilter === "all" &&
      activeTrackingFilter === "all";
    const emptyMarkup = hasNoItems
      ? `<div class="inventory-empty-state inventory-empty-first">
          <div class="inventory-empty-art" aria-hidden="true">
            <i class="fa-solid fa-box-open"></i>
            <span><i class="fa-solid fa-plus"></i></span>
          </div>
          <h2>Your stock list is ready!</h2>
          <p>Search for a product or choose a category,<br class="desktop-break"> or add a new item to get started.</p>
          <div class="inventory-empty-actions">
            <button type="button" class="import-photo-btn inventory-photo-import-btn" onclick="openPhotoImport()">
              <i class="fa-solid fa-camera"></i> Scan to Add
            </button>
            <button type="button" class="inventory-add-item-btn" onclick="showInventoryTab('add')">
              <i class="fa-solid fa-plus"></i> Add Item
            </button>
          </div>
        </div>`
      : `<div class="inventory-empty-state inventory-empty-no-match">
          <div class="inventory-empty-art" aria-hidden="true"><i class="fa-solid fa-magnifying-glass"></i></div>
          <h2>No matching products</h2>
          <p>If there is no match, add the item to your stock list.</p>
          <div class="inventory-empty-actions">
            <button type="button" class="inventory-add-item-btn" onclick="showInventoryTab('add')">
              <i class="fa-solid fa-plus" aria-hidden="true"></i> Add Item
            </button>
          </div>
        </div>`;
    lists.forEach((list) => {
      list.style.border = "none";
      list.innerHTML = emptyMarkup;
    });
    renderStockMonitorSummary();
    return;
  }

  const stock = await loadStockQuantities();
  const sizeQuantities = new Map(allSizes.map((size) => [size.id, stock.forSize(size)]));
  const itemQuantities = new Map(filtered.map((item) => [item.id, stock.forItem(item)]));

  const formatTablePrice = (price) =>
    (parseFloat(price) || 0).toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  const rows = [];
  const cards = []; // the same products, as tiles for the Sales page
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
    `<button type="button" class="icon-btn pos-info" onclick="openSheet(${Number(item.id)})" aria-label="Details of ${escapeHtml(item.name || item.code || "")}" title="Details"><i class="fa-solid fa-info" aria-hidden="true"></i></button>`;
  const productCopy = (item, name) => {
    const notes = escapeHtml(String(item.notes || "").trim());
    return `<span class="stock-table-product-copy">
              <span class="stock-table-name">${name}</span>
              <span class="stock-table-code">${item.needsCount ? '<span class="tag tag-red">Count needed</span> ' : ""}${escapeHtml(item.code || "")}${item.brand ? " · " + escapeHtml(item.brand) : ""}${notes ? `<span class="stock-table-notes"> · ${notes}</span>` : ""}</span>
            </span>`;
  };
  const buyCell = (price) =>
    `<td class="stock-table-number stock-table-buy" data-label="Buying">${price == null ? "Varies" : Number(price) > 0 ? formatTablePrice(price) : "Not known"}</td>`;
  const addRow = ({
    item,
    variant = "",
    quantity = 0,
    buyPrice = item.buyPrice || item.buy || 0,
    sellPrice = item.sellPrice || item.sell || 0,
    isRecord = !!item.isRecord,
    size = "",
    sizeId = null,
    targetRows = rows,
  }) => {
    const stockState = getStockState(quantity, isRecord, item);
    const safeItemCode = escapeHtml(item.code || "");
    const safeName = escapeHtml(item.name || item.code || "");
    const safeNotes = escapeHtml(String(item.notes || "").trim());
    const safeVariant = escapeHtml(variant || "");
    const displayName = safeVariant ? safeName + " · " + safeVariant : safeName;
    const soldOut = stockState.className === "out" && !isRecord;
    if (targetRows === rows)
      cards.push(`<div class="pos-card${soldOut ? " is-out" : ""}">
        <button type="button" class="pos-add" onclick="addProductToCart(${Number(item.id)}, ${sizeId == null ? "null" : Number(sizeId)})"${soldOut ? " disabled" : ""} aria-label="Add ${displayName} to the cart">
          ${thumbnail(item)}<span class="pos-name">${displayName}</span>${tileCode(item)}<strong>${Number(sellPrice) > 0 ? formatTablePrice(sellPrice) : "Set a price"}</strong>
          <span class="stock-status ${stockState.className}">${isRecord ? "Not counted" : soldOut ? "Out of stock" : fmtN(quantity) + " in stock"}</span></button>
        ${soldOut ? "" : `<button type="button" class="icon-btn pos-more" onclick="${size !== "" ? `openSellShoeModal(${Number(item.id)}, ${escapeHtml(JSON.stringify(size))})` : `openSellModal(${Number(item.id)})`}" aria-label="Sell ${displayName} at another price or quantity" title="Another price or quantity"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>`}
        ${tileDetails(item)}
      </div>`);
    targetRows.push(`
      <tr class="stock-table-row-${stockState.className}" data-item-id="${Number(item.id)}" ${
        size !== "" ? `data-item-code="${safeItemCode}" data-item-size="${escapeHtml(String(size))}"` : ""
      } tabindex="0" role="button" aria-label="Open ${safeName}${variant ? " " + safeVariant : ""}${safeNotes ? "; notes: " + safeNotes : ""}; status: ${stockState.label}">
        <td class="stock-table-product"><span class="stock-table-product-content">${thumbnail(item)}${productCopy(item, displayName)}</span></td>
        ${buyCell(buyPrice)}
        <td class="stock-table-quantity" data-label="Stock"><span class="stock-table-qty">${isRecord ? "-" : fmtN(quantity) + " pcs"}</span></td>
        <td class="stock-table-status"><span class="stock-status ${stockState.className}"${isRecord || soldOut ? "" : ` data-qty="${fmtN(quantity)} pcs"`}>${stockState.label}</span></td>
        <td class="stock-table-number stock-table-selling" data-label="Selling">${Number(sellPrice) > 0 ? formatTablePrice(sellPrice) : "Not set"}</td>
        <td class="stock-table-action"><button type="button" class="stock-table-sell-button" data-sell-item-id="${Number(item.id)}"${size !== "" ? ` data-sell-size="${escapeHtml(String(size))}"` : ""} aria-label="Sell ${displayName}"${soldOut ? " disabled" : ""}>Sell</button></td>
      </tr>`);
  };
  const addShoeGroupRow = (item, sizes) => {
    const quantities = sizes.map((size) => sizeQuantities.get(size.id) || 0);
    const totalQuantity = quantities.reduce((total, quantity) => total + quantity, 0);
    // The group is out of stock only when every size is.
    const stockState = getStockState(totalQuantity, !!item.isRecord, item);
    const available = quantities.filter((quantity) => quantity > 0).length;
    const safeName = escapeHtml(item.name || item.code || "");
    const groupId = `stock-shoe-group-${Number(item.id)}`;
    const childRows = [];
    const groupPrice = (field, fallback) => {
      const prices = [
        ...new Set(
          sizes.map(
            (size) =>
              parseFloat(size[field]) ||
              parseFloat(item[fallback]) ||
              parseFloat(item[field === "buyPrice" ? "buy" : "sell"]) ||
              0,
          ),
        ),
      ];
      return prices.length === 1 ? prices[0] : null;
    };
    sizes.forEach((size) =>
      addRow({
        item,
        size: size.size,
        sizeId: size.id,
        variant: "Size " + size.size,
        quantity: sizeQuantities.get(size.id) || 0,
        buyPrice: size.buyPrice || item.buyPrice || item.buy || 0,
        sellPrice: size.sellPrice || item.sellPrice || item.sell || 0,
        targetRows: childRows,
      }),
    );
    const commonSell = groupPrice("sellPrice", "sell");
    cards.push(`<div class="pos-card pos-shoe"><div class="pos-add">${thumbnail(item)}<span class="pos-name">${safeName}</span>${tileCode(item)}<strong>${commonSell ? formatTablePrice(commonSell) : "Price by size"}</strong>
      <span class="pos-sizes" role="group" aria-label="Sizes">${sizes
        .map((size, i) => `<button type="button" onclick="addProductToCart(${Number(item.id)}, ${Number(size.id)})"${quantities[i] > 0 ? "" : " disabled"} aria-label="${safeName} size ${escapeHtml(String(size.size))}: ${quantities[i] > 0 ? quantities[i] + " in stock, add to the cart" : "out of stock"}">${escapeHtml(String(size.size))}</button>`)
        .join("")}</span></div>${tileDetails(item)}</div>`);
    rows.push(`
      <tr class="stock-table-row-${stockState.className} stock-table-shoe-group">
        <td class="stock-table-product"><span class="stock-table-product-content">${thumbnail(item)}${productCopy(item, safeName)}</span></td>
        ${buyCell(groupPrice("buyPrice", "buy"))}
        <td class="stock-table-quantity" data-label="Stock"><span class="stock-table-qty">${fmtN(totalQuantity)} pcs</span></td>
        <td class="stock-table-status"><span class="stock-status ${available && available < sizes.length ? "low" : stockState.className}" data-qty="${fmtN(totalQuantity)} pcs">${available ? available + " of " + sizes.length + " sizes" : "Out of stock"}</span></td>
        <td class="stock-table-number stock-table-selling" data-label="Selling">${commonSell === null ? "Varies" : commonSell > 0 ? formatTablePrice(commonSell) : "Not set"}</td>
        <td class="stock-table-action"><button type="button" class="stock-table-expand btn" data-item-name="${safeName}" aria-expanded="false" aria-controls="${groupId}" aria-label="Expand ${safeName} sizes">Sizes <i class="fa-solid fa-chevron-down" aria-hidden="true"></i></button></td>
      </tr>
      <tr class="stock-table-shoe-children" id="${groupId}" hidden>
        <td colspan="6">
          <table class="inventory-stock-table stock-table-shoe-child-table" aria-label="${safeName} sizes">
            <tbody>${childRows.join("")}</tbody>
          </table>
        </td>
      </tr>`);
  };

  for (const item of filtered) {
    if (item.isShoe) {
      const sizes = sizesOfItem(item, allSizes);
      if (!sizes.length) {
        addRow({
          item,
          variant: "No sizes",
          quantity: 0,
        });
        continue;
      }
      if (sizes.length > 1) {
        addShoeGroupRow(item, sizes);
        continue;
      }
      sizes.forEach((size) => {
        addRow({
          item,
          size: size.size,
          sizeId: size.id,
          variant: "Size " + size.size,
          quantity: sizeQuantities.get(size.id) || 0,
          buyPrice: size.buyPrice || item.buyPrice || item.buy || 0,
          sellPrice: size.sellPrice || item.sellPrice || item.sell || 0,
        });
      });
      continue;
    }

    if (item.hasVariants) {
      const variants = allSizes
        .filter((size) => size.itemCode === item.code)
        .sort((a, b) =>
          String(a.sizeGroup || "").localeCompare(String(b.sizeGroup || "")),
        );
      if (variants.length) {
        variants.forEach((variant) => {
          addRow({
            item,
            variant:
              variant.sizeGroup || variant.size || item.variantType || "Variant",
            quantity: sizeQuantities.get(variant.id) || 0,
            buyPrice: variant.buyPrice || item.buyPrice || item.buy || 0,
            sellPrice: variant.sellPrice || item.sellPrice || item.sell || 0,
          });
        });
        continue;
      }
    }

    addRow({
      item,
      variant: item.variant || item.size || "",
      quantity: itemQuantities.get(item.id) || 0,
    });
  }

  lists.forEach((list, listIndex) => {
    list.style.border = "";
    if (list.closest("[data-stocklist-sales]")) {
      list.innerHTML = `<div class="pos-grid">${cards.join("")}</div>`;
      return;
    }
    list.innerHTML = `
      <div class="inventory-stock-table-wrap">
        <table class="inventory-stock-table">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col" class="num">Buying</th>
              <th scope="col" class="num">Stock</th>
              <th scope="col">Status</th>
              <th scope="col" class="num">Selling</th>
              <th scope="col"><span class="is-screen-reader-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>${rows.join("")}</tbody>
        </table>
      </div>
      `;

    list.querySelectorAll(".stock-table-expand").forEach((button) => {
      const childRow = button.closest("tr")?.nextElementSibling;
      if (!childRow) return;
      childRow.id += "-" + listIndex;
      button.setAttribute("aria-controls", childRow.id);
      button.addEventListener("click", () => {
        const expanded = button.getAttribute("aria-expanded") === "true";
        button.setAttribute("aria-expanded", String(!expanded));
        childRow.hidden = expanded;
        button.setAttribute(
          "aria-label",
          `${expanded ? "Expand" : "Collapse"} ${button.dataset.itemName} sizes`,
        );
      });
    });

    list.querySelectorAll(".stock-table-sell-button").forEach((button) => {
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        const itemId = Number(button.dataset.sellItemId);
        const size = button.dataset.sellSize;
        if (size) openSellShoeModal(itemId, Number(size));
        else openSellModal(itemId);
      });
    });

    list.querySelectorAll(".inventory-stock-table tbody tr").forEach((row) => {
      if (!row.hasAttribute("data-item-id")) return;
      const openItem = () => {
        const itemId = Number(row.dataset.itemId);
        if (row.dataset.itemSize) {
          openShoeSizeCard(row.dataset.itemCode, Number(row.dataset.itemSize));
        } else {
          openSheet(itemId);
        }
      };
      row.addEventListener("click", openItem);
      row.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openItem();
        }
      });
    });
  });
  renderStockMonitorSummary();
}
