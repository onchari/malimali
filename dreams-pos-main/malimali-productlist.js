(function () {
  "use strict";

  let table = null;
  let tbody = null;
  let status = null;
  const noImage = "assets/img/product/noimage.png";
  const seedPhotoUrls = new Map();

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function setStatus(message, kind) {
    if (!status) return;
    status.textContent = message;
    status.className = "alert alert-" + kind + " py-2 mb-2";
    status.hidden = !message;
  }

  function enabled(value) {
    return value === true || value === 1 || value === "true";
  }

  function finiteNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  function formatPrice(value) {
    if (value == null || value === "" || !Number.isFinite(Number(value))) return "-";
    return (
      "KES " +
      Number(value).toLocaleString("en-KE", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    );
  }

  function formatQuantity(value) {
    return finiteNumber(value).toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }

  function indexMoves(moves) {
    const byItem = new Map();
    moves.forEach(function (move) {
      if (!move || move.itemId == null) return;
      const key = String(move.itemId);
      if (!byItem.has(key)) byItem.set(key, new Map());
      const moveKey =
        move.id == null
          ? key + ":" + String(move.sizeId) + ":" + String(move.delta)
          : String(move.id);
      byItem.get(key).set(moveKey, move);
    });
    byItem.forEach(function (byId, key) {
      byItem.set(key, Array.from(byId.values()));
    });
    return byItem;
  }

  function readableStockQty(record, sizeId, movesByItem) {
    if (!record) return 0;
    const itemId = record.itemId == null ? record.id : record.itemId;
    const moves = movesByItem.get(String(itemId)) || [];
    const matchesMove = function (move) {
      return sizeId == null || sizeId === ""
        ? move.sizeId == null || move.sizeId === ""
        : String(move.sizeId) === String(sizeId);
    };
    const hasMatchingMove = moves.some(matchesMove);

    if (record.qtyCache != null && Number.isFinite(Number(record.qtyCache))) {
      return hasMatchingMove
        ? finiteNumber(record.qtyCache)
        : finiteNumber(record.qty);
    }

    if (itemId != null && hasMatchingMove) {
      return moves.filter(matchesMove).reduce(function (total, move) {
        return total + finiteNumber(move.delta);
      }, 0);
    }

    return finiteNumber(record.qty);
  }

  function findShoeSizes(item, sizes) {
    return sizes.filter(function (size) {
      return (
        (size.itemId != null && String(size.itemId) === String(item.id)) ||
        (item.code != null &&
          size.itemCode != null &&
          String(size.itemCode) === String(item.code))
      );
    });
  }

  function makeProductGroups(items) {
    const groups = new Map();
    items.forEach(function (item) {
      if (!item || item.id == null) return;
      const groupedVariant =
        enabled(item.hasVariants) && item.code != null && item.code !== "";
      const key = groupedVariant ? "code:" + String(item.code) : "id:" + String(item.id);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    return Array.from(groups.values());
  }

  function indexPhotos(photos) {
    const byKey = new Map();
    photos.forEach(function (photo) {
      if (photo && photo.key && typeof photo.dataUrl === "string") {
        byKey.set(String(photo.key), photo.dataUrl);
      }
    });
    return byKey;
  }

  function buildInventoryRows(data) {
    const movesByItem = indexMoves(data.stock_moves || []);
    const photosByKey = indexPhotos(data.photos || []);
    const sizes = data.shoe_sizes || [];

    return makeProductGroups(data.items || []).map(function (group) {
      const item = group[0];
      let quantity = "-";

      if (!enabled(item.isRecord)) {
        if (enabled(item.isShoe)) {
          quantity = findShoeSizes(item, sizes).reduce(function (total, size) {
            return total + readableStockQty(size, size.id, movesByItem);
          }, 0);
        } else {
          quantity = group.reduce(function (total, variant) {
            return total + readableStockQty(variant, null, movesByItem);
          }, 0);
        }
      }

      const itemPhotoKey = "item_" + String(item.id);
      const photo =
        photosByKey.get(itemPhotoKey) ||
        localStorage.getItem("item_photo_" + String(item.id)) ||
        noImage;

      return {
        item: item,
        name: String(item.name || "Unnamed item"),
        code: String(item.code || "-"),
        category: String(item.type || item.category || "-"),
        brand: String(item.brand || "-"),
        price: formatPrice(item.sellPrice),
        priceValue: item.sellPrice,
        unit: String(item.unit || "-"),
        quantity: quantity === "-" ? "-" : formatQuantity(quantity),
        createdBy: String(item.createdBy || "-"),
        photo: photo,
      };
    });
  }

  async function getSeedPhoto(path) {
    if (!path) return noImage;
    if (!seedPhotoUrls.has(path)) {
      seedPhotoUrls.set(path, window.MaliMaliSQLite.getSeedAssetUrl(path));
    }
    return (await seedPhotoUrls.get(path)) || noImage;
  }

  async function buildSeedRows(records) {
    return Promise.all(
      records.map(async function (record) {
        const data = record.data || {};
        return {
          item: { id: record.id },
          name: String(data.product_name || "Unnamed item"),
          code: String(data.sku || "-"),
          category: String(data.category || "-"),
          brand: String(data.brand || "-"),
          price: formatPrice(data.price),
          priceValue: data.price,
          unit: String(data.unit || "-"),
          quantity: data.qty == null || data.qty === ""
            ? "-"
            : String(data.qty),
          createdBy: String(data.created_by || "-"),
          photo: await getSeedPhoto(record.pictures && record.pictures[0]),
        };
      }),
    );
  }

  function populateSelect(id, placeholder, options, disabled) {
    const select = document.getElementById(id);
    if (!select) return;
    select.replaceChildren(new Option(placeholder, ""));
    options.forEach(function (option) {
      select.add(new Option(option.label, option.value));
    });
    select.disabled = !!disabled;
    if (window.jQuery) window.jQuery(select).trigger("change.select2");
  }

  function populateFilters(rows) {
    const products = new Map();
    const categories = new Map();
    const brands = new Map();
    const prices = new Map();

    rows.forEach(function (row) {
      products.set(row.name, row.name);
      if (row.category !== "-") categories.set(row.category, row.category);
      if (row.brand !== "-") brands.set(row.brand, row.brand);
      if (row.priceValue != null && row.priceValue !== "" &&
        Number.isFinite(Number(row.priceValue))) {
        prices.set(String(row.priceValue), row.price);
      }
    });

    function sortedOptions(map) {
      return Array.from(map, function (entry) {
        return { value: entry[0], label: entry[1] };
      }).sort(function (a, b) {
        return a.label.localeCompare(b.label);
      });
    }

    populateSelect("mali-product-filter", "Choose Product", sortedOptions(products), false);
    populateSelect("mali-category-filter", "Choose Category", sortedOptions(categories), false);
    populateSelect("mali-subcategory-filter", "Sub Category not tracked", [], true);
    populateSelect(
      "mali-brand-filter",
      brands.size ? "Choose Brand" : "Brand not tracked",
      sortedOptions(brands),
      brands.size === 0,
    );
    populateSelect(
      "mali-price-filter",
      "Price",
      Array.from(prices, function (entry) {
        return { value: entry[0], label: entry[1] };
      }).sort(function (a, b) {
        return Number(a.value) - Number(b.value);
      }),
      false,
    );
  }

  function connectFilters() {
    [
      "mali-product-filter",
      "mali-category-filter",
      "mali-brand-filter",
      "mali-price-filter",
    ].forEach(function (filter) {
      const select = document.getElementById(filter);
      if (select) select.addEventListener("change", applySearch);
    });
  }

  function rowCells(row) {
    const itemId = escapeHtml(row.item.id);
    return [
      '<label class="checkboxs"><input type="checkbox" value="' +
        itemId +
        '"><span class="checkmarks"></span></label>',
      '<div class="productimgname"><a href="javascript:void(0);" class="product-img" aria-hidden="true"><img src="' +
        escapeHtml(row.photo) +
        '" alt="" loading="lazy"></a><span>' +
        escapeHtml(row.name) +
        "</span></div>",
      escapeHtml(row.code),
      escapeHtml(row.category),
      escapeHtml(row.brand),
      escapeHtml(row.price),
      escapeHtml(row.unit),
      escapeHtml(row.quantity),
      escapeHtml(row.createdBy),
      '<a class="me-3" href="editproduct.html?id=' +
        encodeURIComponent(row.item.id) +
        '" aria-label="Edit ' +
        escapeHtml(row.name) +
        '"><img src="assets/img/icons/edit.svg" alt=""></a><a class="confirm-text" href="javascript:void(0);" aria-label="Delete ' +
        escapeHtml(row.name) +
        '"><img src="assets/img/icons/delete.svg" alt=""></a>',
    ];
  }

  function renderRows(rows) {
    const cells = rows.map(rowCells);
    const $ = window.jQuery;
    if ($ && $.fn && $.fn.DataTable && $.fn.DataTable.isDataTable(table)) {
      const dataTable = $(table).DataTable();
      dataTable.clear();
      if (cells.length) dataTable.rows.add(cells);
      dataTable.draw();
      return;
    }
    tbody.innerHTML = cells
      .map(function (row) {
        return (
          "<tr>" +
          row.map(function (cell) {
            return "<td>" + cell + "</td>";
          }).join("") +
          "</tr>"
        );
      })
      .join("");
    applySearch();
  }

  function clearDemoContent() {
    const $ = window.jQuery;
    if ($ && $.fn && $.fn.DataTable && $.fn.DataTable.isDataTable(table)) {
      $(table).DataTable().clear().draw();
    } else {
      tbody.replaceChildren();
    }
    populateSelect("mali-product-filter", "Choose Product", [], false);
    populateSelect("mali-category-filter", "Choose Category", [], false);
    populateSelect("mali-subcategory-filter", "Sub Category not tracked", [], true);
    populateSelect("mali-brand-filter", "Brand not tracked", [], true);
    populateSelect("mali-price-filter", "Price", [], false);
    setStatus("Loading local SQLite inventory...", "info");
  }

  function registerServiceWorker() {
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.register("./sw.js").catch(function (error) {
      console.error("Could not register the template service worker.", error);
    });
  }

  function connectSearch() {
    const search = document.getElementById("mali-product-search");
    if (!search) return;
    search.addEventListener("input", applySearch);
  }

  function applySearch() {
    const search = document.getElementById("mali-product-search");
    if (!search || !tbody) return;
    const query = search.value.trim().toLocaleLowerCase();
    const filters = [
      ["mali-product-filter", 1],
      ["mali-category-filter", 3],
      ["mali-brand-filter", 4],
      ["mali-price-filter", 5],
    ].map(function (filter) {
      const select = document.getElementById(filter[0]);
      return { column: filter[1], value: select ? select.value : "" };
    });
    Array.from(tbody.rows).forEach(function (row) {
      const matchesSearch = !query ||
        row.textContent.toLocaleLowerCase().includes(query);
      const matchesFilters = filters.every(function (filter) {
        return !filter.value ||
          row.cells[filter.column].textContent.trim() === filter.value;
      });
      row.hidden = !matchesSearch || !matchesFilters;
    });
  }

  async function loadProducts() {
    try {
      const initialized = await window.MaliMaliSQLite.initialize();
      const data = await window.MaliMaliSQLite.readStores([
        "items",
        "shoe_sizes",
        "stock_moves",
        "photos",
      ]);
      let rows;
      let showingSeed = false;

      if (data.items.length) {
        rows = buildInventoryRows(data);
      } else {
        rows = await buildSeedRows(
          await window.MaliMaliSQLite.readTemplatePage("productlist"),
        );
        showingSeed = rows.length > 0;
      }

      renderRows(rows);
      populateFilters(rows);

      if (showingSeed) {
        setStatus("Showing development-only template seed records.", "info");
      } else if (rows.length) {
        setStatus("", "info");
      } else {
        setStatus("No products are stored in this local SQLite database.", "secondary");
      }

      if (initialized.importedRecords > 0) {
        console.info(
          "Imported " + initialized.importedRecords +
          " existing MaliMali records into SQLite.",
        );
      }
    } catch (error) {
      console.error("Could not load the MaliMali product list.", error);
      setStatus(
        "Could not load local SQLite inventory. " +
          (error && error.message
            ? error.message
            : "Check the browser console for details."),
        "danger",
      );
    }
  }

  async function start() {
    table = document.querySelector(".datanew");
    tbody = table && table.querySelector("tbody");
    status = document.getElementById("malimali-product-status");
    if (!table || !tbody) {
      throw new Error("The inventory table is missing from the application shell.");
    }
    clearDemoContent();
    connectFilters();
    connectSearch();
    registerServiceWorker();
    await loadProducts();
  }

  window.MaliMaliProductList = Object.freeze({ start: start });
})();
