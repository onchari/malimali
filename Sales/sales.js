// Sales module logic. Shared database, sync, stock, and business-day services are provided by app.js.

function showSalesTab(tab) {
  _activeSalesTab = tab === "history" ? "history" : "sell";
  ["sell", "history"].forEach((name) => {
    const btn = document.getElementById("sales-tab-" + name);
    const slot = document.getElementById("sales-slot-" + name);
    if (btn) btn.classList.toggle("active", name === _activeSalesTab);
    if (slot) slot.classList.toggle("active", name === _activeSalesTab);
  });
  const sub = document.getElementById("sales-sub");
  if (sub) {
    sub.textContent =
      _activeSalesTab === "history"
        ? "Today and past sales records"
        : "Search inventory to sell an item";
  }
  if (_activeSalesTab === "sell") {
    renderSellPage();
    renderList().catch((error) => {
      console.error("[showSalesTab] stock list failed to render", error);
      toast("Inventory list could not be loaded: " + (error.message || "Unknown error"), "err");
    });
  } else {
    renderHistoryPage();
  }
  saveLastView();
}

function openSalesPage() {
  showSalesTab("sell");
  showPage("sell");
}
window.openSalesPage = openSalesPage;

function getSaleMotivation() {
  const messages = getMotivationMessages();
  if (!messages.length) return "";
  const today = todayDateStr();
  const year = today.slice(0, 4);
  let state = {};
  try {
    state = JSON.parse(localStorage.getItem(MOTIVATION_STATE_KEY) || "{}");
  } catch (_) {}
  if (state.year !== year)
    state = { year, used: [], categoryCounts: {}, lastUsed: {} };
  if (!Array.isArray(state.used)) state.used = [];
  if (!state.categoryCounts || typeof state.categoryCounts !== "object")
    state.categoryCounts = {};
  if (!state.lastUsed || typeof state.lastUsed !== "object")
    state.lastUsed = {};
  const available = messages.filter((m) => !state.used.includes(m.id));
  const pool = available.length ? available : messages;
  if (!available.length) {
    state.used = [];
    state.categoryCounts = {};
  }
  const notToday = pool.filter((m) => state.lastUsed[m.id] !== today);
  const candidates = notToday.length ? notToday : pool;
  const minCount = Math.min(
    ...candidates.map((m) => state.categoryCounts[m.category] || 0),
  );
  const balanced = candidates.filter(
    (m) => (state.categoryCounts[m.category] || 0) === minCount,
  );
  const chosen =
    balanced[Math.floor(Math.random() * balanced.length)] || candidates[0];
  state.used.push(chosen.id);
  state.categoryCounts[chosen.category] =
    (state.categoryCounts[chosen.category] || 0) + 1;
  state.lastUsed[chosen.id] = today;
  localStorage.setItem(MOTIVATION_STATE_KEY, JSON.stringify(state));
  return chosen.category + ": " + chosen.text;
}

function showSaleSuccess(profit) {
  const hasProfit = profit != null && Number.isFinite(Number(profit));
  showSplash("", hasProfit ? Number(profit) : 0, hasProfit ? Number(profit) : null, true);
  const msg = document.getElementById("splash-msg");
  const sub = document.getElementById("splash-sub");
  const label = document.querySelector(
    "#splash-profit-wrap .splash-profit-lbl",
  );
  const motivation = document.getElementById("splash-motivation");
  if (msg) msg.textContent = "Congratulations!";
  if (label) label.textContent = hasProfit ? "Profit earned" : "Profit";
  if (sub) {
    sub.textContent = hasProfit
      ? "You earned " + fmt(Number(profit)) + " from this sale."
      : "Sale recorded. Profit is unavailable because the item cost is unknown.";
  }
  const profitWrap = document.getElementById("splash-profit-wrap");
  if (profitWrap) profitWrap.style.display = hasProfit ? "block" : "none";
  if (motivation) {
    motivation.textContent = getSaleMotivation();
    motivation.style.display = "block";
  }
}

async function refreshSalesAfterSave(refreshDaySessions = false) {
  try {
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    await renderStockMonitor();
    await refreshSalesViews();
    if (refreshDaySessions) await renderDaySessionsList();
    if (activeDay) updateDayLiveStats();
    updateHeader();
    updateLowStockBadge();
    scheduleSync();
  } catch (error) {
    console.error("[refreshSalesAfterSave] sale saved but refresh failed", error);
    toast(
      "Sale saved, but some views could not refresh. Reload to see the latest data.",
      "err",
    );
  }
}

// ===== MAKE A SALE =====
let currentSellItemId = null;
let _isShoeSale = false;
let _sellShoeItem = null;
let _sellShoeSize = null; // full sizeRec object

async function _legacySearchSell() {
  try {
    const q = (document.getElementById("sell-search").value || "")
      .trim()
      .toLowerCase();
    const results = document.getElementById("sell-results");
    if (!q) {
      results.innerHTML = "";
      return;
    }
    if (item.status === "merged") {
      const all = await dbAll("items");
      item =
        all.find(
          (entry) =>
            entry.status !== "merged" &&
            entry.status !== "deleted" &&
            (String(entry.id) === String(item.mergedIntoId || "") ||
              (!!item.mergedInto &&
                String(entry.fbId || "") === String(item.mergedInto))),
        ) || null;
      if (!item) {
        toast("This product was merged but its mother could not be found.", "err");
        return;
      }
      itemId = item.id;
    }
    if (item.status === "deleted") {
      toast("This product is deleted and cannot be sold.", "err");
      return;
    }
    const items = await dbAll("items");
    const matched = items.filter(
      (i) =>
        !i.archived &&
        (String(i.name || "").toLowerCase().includes(q) ||
          String(i.code || "").toLowerCase().includes(q) ||
          String(i.size || "").toLowerCase().includes(q)),
    );
    if (!matched.length) {
      results.innerHTML =
        '<div class="empty" style="padding:24px 0;"><div class="e-icon" style="font-size:36px;"><i class="fa-solid fa-magnifying-glass"></i></div><p>No items found</p></div>';
      return;
    }
    results.innerHTML = matched
      .map((item) => {
        const t = getTypeObj(item.type);
        const outOfStock = item.qty === 0;
        const stockColor = outOfStock
          ? "var(--red)"
          : item.qty <= 3
            ? "var(--amber)"
            : "var(--green)";
        return `<div class="item-card" onclick="${outOfStock ? "" : "openSellModal(" + item.id + ")"}"
      style="margin-bottom:10px;${outOfStock ? "opacity:0.5;pointer-events:none;" : "cursor:pointer;"}">
      <div class="item-top">
        <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
        <div class="item-body">
          <div class="item-code">${item.code}${item.size ? " - " + item.size : ""}</div>
          <div class="item-name">${item.name || ""}</div>
          <div class="item-tags">
            <span class="tag tag-cyan">${item.type}</span>
            <span class="tag" style="background:${outOfStock ? "var(--red-light)" : item.qty <= 3 ? "var(--amber-light)" : "var(--green-light)"};color:${stockColor};">
              ${outOfStock ? "Out of stock" : item.qty + " pcs"}
            </span>
          </div>
        </div>
        <div class="item-right">
          <div style="font-size:18px;font-weight:800;font-family:var(--mono);color:var(--accent2);">${fmt(item.sell)}</div>
          <div style="font-size:11px;color:var(--green);font-family:var(--mono);margin-top:3px;">+${fmt(item.profit)} profit</div>
          ${!outOfStock ? '<div style="margin-top:8px;background:var(--accent);color:white;border-radius:8px;padding:5px 12px;font-size:12px;font-weight:700;text-align:center;">Sell</div>' : ""}
        </div>
      </div>
    </div>`;
      })
      .join("");
  } catch (e) {
    console.error("[searchSell]", e);
    toast("Error: " + e.message, "err");
  }
}

let _sellSearchTimer = null;

async function searchSell() {
  return _renderSellMatches(_sellSearchVersion);
}

let _sellSearchVersion = 0;
let _sellSearchActiveIndex = -1;
let _quickSellSaving = false;
let _quickSellOutsideHandlerBound = false;
let _quickSellIsRecord = true;

function _setSellSearchState(state, message) {
  const input = document.getElementById("sell-search");
  const status = document.getElementById("sell-search-status");
  const results = document.getElementById("sell-results");
  if (!input || !status || !results) return;
  input.classList.remove("is-found", "is-missing");
  if (state === "found") input.classList.add("is-found");
  if (state === "missing") input.classList.add("is-missing");
  status.textContent = message;
  status.className =
    "sell-search-status is-screen-reader-only" + (state ? " is-" + state : "");
}

function _hideSellResults() {
  const results = document.getElementById("sell-results");
  const input = document.getElementById("sell-search");
  if (results) {
    results.hidden = true;
    results.innerHTML = "";
  }
  if (input) {
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }
  _sellSearchActiveIndex = -1;
}

function _bindSellSearchDismissal() {
  if (_quickSellOutsideHandlerBound) return;
  _quickSellOutsideHandlerBound = true;
  document.addEventListener("click", (event) => {
    const container = document.querySelector("[data-stocklist-sales]");
    if (container && !container.contains(event.target)) _hideSellResults();
  });
}

function onSellSearch(val, input = document.getElementById("sell-search")) {
  if (!input || !input.closest("[data-stocklist-sales]")) return;
  const version = ++_sellSearchVersion;
  clearTimeout(_sellSearchTimer);
  _bindSellSearchDismissal();
  const raw = String(val || "").trim();
  if (raw.length < 2) {
    _hideSellResults();
    _setSellSearchState("", "Search item to sell");
    return;
  }
  _setSellSearchState("", "Searching inventory…");
  const results = document.getElementById("sell-results");
  if (results) {
    results.hidden = false;
    results.innerHTML = '<div class="sell-search-loading">Searching inventory…</div>';
  }
  _sellSearchTimer = setTimeout(() => _renderSellMatches(version), 150);
}
window.onSellSearch = onSellSearch;

function clearSellSearch() {
  const inp = document.getElementById("sell-search");
  if (inp) inp.value = "";
  if (inp) onInventorySearch("", inp);
  if (inp) inp.focus();
}
window.clearSellSearch = clearSellSearch;

function onSellSearchKeydown(event, input) {
  if (!input?.closest("[data-stocklist-sales]")) return;
  const results = document.getElementById("sell-results");
  if (!results || results.hidden) {
    if (event.key === "Escape") _hideSellResults();
    return;
  }
  const options = Array.from(results.querySelectorAll('[role="option"]'));
  if (!options.length) return;
  if (event.key === "Escape") {
    event.preventDefault();
    _hideSellResults();
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    const direction = event.key === "ArrowDown" ? 1 : -1;
    _sellSearchActiveIndex =
      (_sellSearchActiveIndex + direction + options.length) % options.length;
    options.forEach((option, index) => {
      const selected = index === _sellSearchActiveIndex;
      option.setAttribute("aria-selected", String(selected));
      option.classList.toggle("is-active", selected);
    });
    const active = options[_sellSearchActiveIndex];
    const input = document.getElementById("sell-search");
    if (input && active) input.setAttribute("aria-activedescendant", active.id);
    if (active) active.scrollIntoView({ block: "nearest" });
    return;
  }
  if (event.key === "Enter" && _sellSearchActiveIndex >= 0) {
    event.preventDefault();
    const active = options[_sellSearchActiveIndex];
    if (active) active.click();
  }
}
window.onSellSearchKeydown = onSellSearchKeydown;

function _normaliseSellName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function _saleQuantity(sale) {
  if (sale.qty == null || sale.qty === "") return 1;
  const quantity = Number(sale.qty);
  return Number.isFinite(quantity) && quantity >= 0 ? quantity : 0;
}

function _saleUnitPrice(sale) {
  for (const value of [sale.actualPrice, sale.priceUsed, sale.sellPrice]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return 0;
}

function _saleBuyPrice(sale) {
  for (const value of [sale.buyPrice, sale.buy]) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return null;
}

function _firstSalePrice(...values) {
  for (const value of values) {
    if (value == null || value === "") continue;
    const price = Number(value);
    if (Number.isFinite(price) && price >= 0) return price;
  }
  return null;
}

async function _renderSellMatches(version) {
  try {
    const input = document.getElementById("sell-search");
    const results = document.getElementById("sell-results");
    if (!input || !results || version !== _sellSearchVersion) return;
    const raw = input.value.trim();
    const query = _normaliseSellName(raw);
    if (query.length < 2) return;
    const loadedItems =
      Array.isArray(allItems) && allItems.length ? allItems : await dbAll("items");
    const items = loadedItems.filter(
      (item) =>
        !item.archived &&
        !["merged", "deleted"].includes(item.status),
    );
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    const itemScores = new Map();
    const itemById = new Map(items.map((item) => [String(item.id), item]));
    const itemByCode = new Map(items.map((item) => [String(item.code), item]));
    for (const item of items) {
      const score = _gscScore(item, raw);
      if (score > 0) itemScores.set(String(item.id), { item, score });
    }
    const shoeItems = items.filter((item) => item.isShoe);
    if (shoeItems.length) {
      const shoeSizes = await dbAll("shoe_sizes");
      for (const size of shoeSizes) {
        const parent =
          itemById.get(String(size.itemId)) ||
          itemByCode.get(String(size.itemCode));
        if (!parent) continue;
        if (!parent.isShoe) continue;
        const score = _gscScore(
          { ...parent, variant: String(size.size ?? "") },
          raw,
        );
        const key = String(parent.id);
        if (score > 0 && score > (itemScores.get(key)?.score || 0))
          itemScores.set(key, { item: parent, score, matchedSize: size });
      }
    }
    const matchedItems = [...itemScores.values()].sort(
      (a, b) =>
        b.score - a.score ||
        String(a.item.name || "").localeCompare(String(b.item.name || "")),
    );
    const totalMatches = matchedItems.length;
    const maxMatches = matchedItems.slice(0, 8);
    if (!totalMatches) {
      _setSellSearchState("missing", "Item does not exist.");
      results.hidden = false;
      results.innerHTML = `
        <button type="button" class="sell-search-new" role="option" id="sell-option-new">
          <strong>“${escapeHtml(raw)}” is NOT in the inventory.</strong>
          <span>Click to sell it; choose whether to add it to inventory.</span>
        </button>`;
      results.querySelector("#sell-option-new").addEventListener("click", () => {
        const itemName = input.value.trim();
        _hideSellResults();
        openQuickSell(null, itemName);
      });
      input.setAttribute("aria-expanded", "true");
      _sellSearchActiveIndex = 0;
      return;
    }

    _setSellSearchState("found", `${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.`);
    const rows = [];
    for (const { item, matchedSize } of maxMatches) {
      const category = item.type || "No category";
      const price = matchedSize
        ? matchedSize.sellPrice ?? item.sellPrice ?? item.sell ?? null
        : item.sellPrice ?? item.sell ?? null;
      const recordOnly = isStockRecordOnly(item, matchedSize);
      const quantity = recordOnly
        ? null
        : matchedSize
          ? await readableStockQty(matchedSize, matchedSize.id)
          : await displayStockQty(item);
      rows.push({
        item,
        size: matchedSize?.size,
        sizeRec: matchedSize || null,
        name: item.name || item.code || "Unnamed item",
        code: item.code || "No code",
        category,
        quantity,
        price,
        recordOnly,
      });
    }
    if (version !== _sellSearchVersion || input.value.trim() !== raw) return;
    results.innerHTML = `
      <div class="sell-search-message is-found">Showing ${Math.min(rows.length, 8)} of ${totalMatches} match${totalMatches === 1 ? "" : "es"} in inventory. Select one.</div>
      ${rows.slice(0, 8).map((row, index) => `
        <button type="button" class="sell-search-option" role="option" aria-selected="false" id="sell-option-${index}" data-item-id="${Number(row.item.id)}">
          <span class="sell-search-option-main">
            <span class="sell-search-name">${escapeHtml(row.name)}</span>
            <span class="sell-search-meta">${escapeHtml(row.code)} · ${escapeHtml(row.category)}${row.size == null ? "" : ` · Size ${escapeHtml(row.size)}`}</span>
          </span>
          <span class="sell-search-option-data">
            <span class="sell-search-stock">${row.recordOnly ? "Record Only" : `${Number(row.quantity || 0)} in stock`}</span>
            <span class="sell-search-price">${row.price == null ? "Price not set" : fmt(row.price)}</span>
            ${row.item.incomplete ? '<span class="sell-search-badge is-incomplete">Incomplete</span>' : '<span class="sell-search-badge">In inventory</span>'}
          </span>
        </button>`).join("")}
      ${totalMatches > rows.length ? `<div class="sell-search-more">${totalMatches - rows.length} more inventory match${totalMatches - rows.length === 1 ? "" : "es"} not shown</div>` : ""}
    `;
    results.querySelectorAll(".sell-search-option").forEach((button) => {
      button.addEventListener("click", () => {
        const item = items.find((entry) => String(entry.id) === button.dataset.itemId);
        if (!item) {
          toast("This inventory item is no longer available. Search again.", "err");
          return;
        }
        _hideSellResults();
        const row = rows.find(
          (match) => String(match.item.id) === String(item.id),
        );
        if (item.incomplete) {
          openQuickSell(item, "", null, row?.quantity);
        } else if (item.isShoe && row?.sizeRec) {
          openSellShoeModal(item.id, row.sizeRec.size);
        } else if (item.isShoe) {
          openSheet(item.id);
        } else {
          openSellModal(item.id);
        }
      });
    });
    results.hidden = false;
    input.setAttribute("aria-expanded", "true");
    _sellSearchActiveIndex = -1;
    _bindSellSearchDismissal();
  } catch (error) {
    console.error("[searchSell]", error);
    const results = document.getElementById("sell-results");
    if (results) {
      results.hidden = false;
      results.innerHTML = '<div class="sell-search-error">Could not search inventory. Please try again.</div>';
    }
    _setSellSearchState("", "Inventory search failed. Please try again.");
    toast("Could not search inventory: " + (error.message || "Unknown error"), "err");
  }
}

function _showQuickSellPage() {
  const activePage = document.querySelector(".page.active");
  if (!activePage || activePage.id === "page-sell") {
    window._sellFormReturnPage = null;
    return;
  }
  const pageId = activePage.id;
  window._sellFormReturnPage =
    pageId === "detail-sheet"
      ? "item-detail"
      : pageId === "sell-modal"
        ? "sell"
        : pageId.replace(/^page-/, "") || "sell";
  showPage("sell");
}

function openQuickSell(item, typedName, sizeRec = null, availableQty = null) {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  if (!page || !salesView) return;
  const title = document.getElementById("quick-sell-title");
  const note = document.getElementById("quick-sell-note");
  if (title) title.textContent = "Sell item";
  if (note) {
    note.textContent = item
      ? "Record this sale and update the item's available details."
      : "This sale will be recorded without adding the item to inventory.";
  }
  const setValue = (id, value) => {
    const field = document.getElementById(id);
    if (field) field.value = value == null ? "" : String(value);
  };
  setValue("quick-sell-item-id", item ? item.id : "");
  setValue("quick-sell-item-incomplete", item?.incomplete ? "true" : "false");
  setValue("quick-sell-size-id", sizeRec ? sizeRec.id : "");
  setValue("quick-sell-name", item ? item.name : typedName || "");
  setValue("quick-sell-payment", "cash");
  setValue("quick-sell-deposit-holder", "");
  updateQuickSellPaymentFields();
  setValue("quick-sell-qty", "1");
  const startingStockQty = item
    ? availableQty ?? sizeRec?.qty ?? item.qty ?? 0
    : 0;
  setValue(
    "quick-sell-stock-qty",
    startingStockQty,
  );
  const existingSellPrice = item
    ? sizeRec?.sellPrice || item.sellPrice || item.sell || ""
    : "";
  setValue("quick-sell-price", existingSellPrice);
  const existingBuyPrice = item
    ? sizeRec?.buyPrice ?? item.buyPrice ?? item.buy ?? null
    : 0;
  setValue("quick-sell-buy", existingBuyPrice ?? "");
  setValue("quick-sell-code", item ? item.code || "" : "");
  const completeInventoryItem = !!item && !item.incomplete;
  const isRecordItem = item
    ? item.incomplete
      ? item.isRecord !== false
    : isStockRecordOnly(item, sizeRec)
    : true;
  const saleQuantityField = document.getElementById("quick-sell-qty");
  if (saleQuantityField) {
    saleQuantityField.max =
      completeInventoryItem && !isRecordItem
        ? String(startingStockQty)
        : "999999";
  }
  const setReadOnly = (id, readOnly) => {
    const field = document.getElementById(id);
    if (field) field.readOnly = readOnly;
  };
  setReadOnly("quick-sell-name", completeInventoryItem);
  setReadOnly("quick-sell-code", completeInventoryItem);
  setReadOnly("quick-sell-stock-qty", completeInventoryItem);
  const categoryField = document.getElementById("quick-sell-category");
  if (categoryField) categoryField.disabled = completeInventoryItem;
  setReadOnly(
    "quick-sell-buy",
    completeInventoryItem && Number(existingBuyPrice) > 0,
  );
  const sizeField = document.getElementById("quick-sell-size-field");
  if (sizeField) sizeField.hidden = !sizeRec;
  setValue("quick-sell-size", sizeRec ? sizeRec.size : "");
  const stockHint = document.getElementById("quick-sell-stock-hint");
  if (stockHint)
    stockHint.textContent = completeInventoryItem
      ? "(current stock)"
      : "(starts at 0)";
  const addToInventoryOption = document.getElementById(
    "quick-sell-inventory-option",
  );
  if (addToInventoryOption) addToInventoryOption.hidden = !!item;
  const addToInventoryToggle = document.getElementById(
    "quick-sell-add-to-inventory",
  );
  if (addToInventoryToggle) addToInventoryToggle.checked = false;
  const category = document.getElementById("quick-sell-category");
  if (category) {
    const options = ['<option value="">Choose category...</option>'];
    walkCategoryTree((type, depth) => {
      if (!isCategoryActive(type) || _categoryHasActiveChildren(type.id)) return;
      const prefix = depth ? "\u2003".repeat(depth) + "\u21b3 " : "";
      options.push(
        `<option value="${escapeHtml(type.name)}">${escapeHtml(prefix + (type.emoji || "📦") + " " + type.name)}</option>`,
      );
    });
    category.innerHTML = options.join("");
    if (
      item?.type &&
      !Array.from(category.options).some((option) => option.value === item.type)
    ) {
      const option = document.createElement("option");
      option.value = item.type;
      option.textContent = item.type;
      category.appendChild(option);
    }
    category.value = item?.type || "";
  }
  const buyUnknown = document.getElementById("quick-sell-buy-unknown");
  const buyUnknownLabel = document.getElementById(
    "quick-sell-buy-unknown-label",
  );
  if (buyUnknownLabel)
    buyUnknownLabel.hidden =
      completeInventoryItem && Number(existingBuyPrice) > 0;
  if (buyUnknown) {
    buyUnknown.checked = !!item && existingBuyPrice == null;
    toggleQuickSellBuyUnknown(buyUnknown.checked);
  }
  currentSellItemId = null;
  _isShoeSale = false;
  _sellShoeItem = null;
  _sellShoeSize = null;
  setQuickSellMode(isRecordItem);
  _quickSellSaving = false;
  const submit = document.getElementById("quick-sell-submit");
  if (submit) {
    submit.disabled = false;
    submit.innerHTML = '<i class="fa-solid fa-check"></i> Sell item';
  }
  const error = document.getElementById("quick-sell-error");
  if (error) {
    error.hidden = true;
    error.textContent = "";
  }
  _showQuickSellPage();
  salesView.hidden = true;
  page.hidden = false;
  window.scrollTo(0, 0);
  setTimeout(() => document.getElementById("quick-sell-name")?.focus(), 240);
}
window.openQuickSell = openQuickSell;

function toggleQuickSellBuyUnknown(isUnknown) {
  const input = document.getElementById("quick-sell-buy");
  if (input) input.disabled = !!isUnknown;
}
window.toggleQuickSellBuyUnknown = toggleQuickSellBuyUnknown;

function closeQuickSell() {
  const page = document.getElementById("quick-sell-page");
  const salesView = document.getElementById("sales-main-view");
  if (page) page.hidden = true;
  if (salesView) salesView.hidden = false;
  currentSellItemId = null;
  _isShoeSale = false;
  _sellShoeItem = null;
  _sellShoeSize = null;
  const returnPage = window._sellFormReturnPage;
  window._sellFormReturnPage = null;
  if (returnPage) showPage(returnPage);
  else document.getElementById("sell-search")?.focus();
}
window.closeQuickSell = closeQuickSell;

function setQuickSellMode(isRecord) {
  _quickSellIsRecord = !!isRecord;
  const toggle = document.getElementById("quick-sell-mode-toggle");
  if (toggle) toggle.checked = !_quickSellIsRecord;
  const modeBar = document.getElementById("quick-sell-item-mode");
  if (modeBar) modeBar.classList.toggle("record-mode", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-record")
    ?.classList.toggle("mode-opt-active", _quickSellIsRecord);
  document
    .getElementById("quick-sell-mode-track")
    ?.classList.toggle("mode-opt-active", !_quickSellIsRecord);
  const note = document.getElementById("quick-sell-mode-note");
  const message = document.getElementById("quick-sell-mode-message");
  const subtitle = document.getElementById("quick-sell-note");
  const isExistingItem = !!document.getElementById("quick-sell-item-id")?.value;
  const isExistingIncomplete =
    document.getElementById("quick-sell-item-incomplete")?.value === "true";
  const isCompleteInventoryItem =
    isExistingItem && !isExistingIncomplete;
  const addToInventory =
    isExistingItem ||
    !!document.getElementById("quick-sell-add-to-inventory")?.checked;
  const modeControl = document.querySelector(
    "#quick-sell-page .quick-sell-mode-toolbar .add-entry-mode",
  );
  if (modeControl)
    modeControl.hidden =
      !addToInventory || (isExistingItem && !isExistingIncomplete);
  const stockField = document.getElementById("quick-sell-stock-field");
  const showStockField = addToInventory && !_quickSellIsRecord;
  if (stockField) {
    stockField.hidden = !showStockField;
    stockField.style.display = showStockField ? "" : "none";
  }
  if (note) note.classList.toggle("track-mode-note", !_quickSellIsRecord);
  if (message) {
    message.textContent = !addToInventory
      ? "This sale will not change inventory."
      : _quickSellIsRecord
        ? "Qty not tracked - item always shows as available for sale."
        : isCompleteInventoryItem
          ? "Qty is tracked - the quantity sold will be deducted from stock."
          : "Qty is tracked - enter the stock available before this sale.";
  }
  if (subtitle) {
    subtitle.textContent = isExistingItem
      ? isCompleteInventoryItem
        ? _quickSellIsRecord
          ? "Record a sale for this Record Only inventory item."
          : "The quantity sold will be deducted from this item's current stock."
        : _quickSellIsRecord
          ? "Record this sale and update the item's available details."
          : "Record this sale and reduce the item's tracked stock by the quantity sold."
      : !addToInventory
        ? "This sale will be recorded without adding the item to inventory."
        : _quickSellIsRecord
          ? "This item will be added to inventory as Record Only. Stock quantity will not be tracked. Enter item name and sell price; code is optional."
          : "This item will be added to inventory with tracked stock, reduced by the quantity sold. Enter item name, stock quantity, and sell price.";
  }
}
window.setQuickSellMode = setQuickSellMode;

function toggleQuickSellAddToInventory() {
  setQuickSellMode(_quickSellIsRecord);
}
window.toggleQuickSellAddToInventory = toggleQuickSellAddToInventory;

function _normalizeDepositHolder(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function updateQuickSellPaymentFields() {
  const method =
    document.getElementById("quick-sell-payment")?.value || "cash";
  const holderField = document.getElementById(
    "quick-sell-deposit-holder-field",
  );
  if (holderField) holderField.hidden = method !== "customer_deposit";
}
window.updateQuickSellPaymentFields = updateQuickSellPaymentFields;

async function _validateLedgerTender(
  paymentMethod,
  amount,
  currentSale = null,
  depositHolder = "",
) {
  if (!["customer_deposit", "voucher"].includes(paymentMethod)) return true;
  if (paymentMethod === "voucher" && !currentSale) {
    toast("Gift vouchers are not used in this business", "err");
    return false;
  }
  if (
    paymentMethod === "customer_deposit" &&
    !_normalizeDepositHolder(depositHolder)
  ) {
    toast("Enter the customer deposit holder", "err");
    return false;
  }
  if (typeof window.getBusinessLedgerSnapshot !== "function") {
    toast("Ledger balance is unavailable; try again", "err");
    return false;
  }
  const balances = await window.getBusinessLedgerSnapshot();
  const partyKey = _normalizeDepositHolder(depositHolder);
  const balanceKey =
    paymentMethod === "customer_deposit" ? "customerDepositBalancesByParty" : "vouchers";
  let available =
    paymentMethod === "customer_deposit"
      ? Math.max(
          0,
          Number(balances[balanceKey]?.[partyKey] || 0),
        )
      : Math.max(0, Number(balances[balanceKey] || 0));
  if (currentSale) {
    const previousAmount = Array.isArray(currentSale.paymentBreakdown)
      ? currentSale.paymentBreakdown.reduce(
          (total, tender) => {
            if (tender?.method !== paymentMethod) return total;
            if (
              paymentMethod === "customer_deposit" &&
              _normalizeDepositHolder(
                tender.party || tender.holder || currentSale.customerDepositHolder,
              ) !== partyKey
            )
              return total;
            return total + Math.max(0, Number(tender.amount) || 0);
          },
          0,
        )
      : currentSale.paymentMethod === paymentMethod &&
          (paymentMethod !== "customer_deposit" ||
            _normalizeDepositHolder(currentSale.customerDepositHolder) === partyKey)
        ? Number(
            currentSale.revenue ||
              _saleUnitPrice(currentSale) * _saleQuantity(currentSale) ||
              0,
          )
        : 0;
    if (Number.isFinite(previousAmount))
      available += Math.max(0, previousAmount);
  }
  if (Number(amount) > available) {
    toast(
      paymentMethod === "customer_deposit"
        ? "This customer's deposit does not cover this sale"
        : "Gift card / voucher balance does not cover this sale",
      "err",
    );
    return false;
  }
  return true;
}

async function submitQuickSell() {
  if (_quickSellSaving) return;
  const name = document.getElementById("quick-sell-name")?.value.trim().replace(/\s+/g, " ") || "";
  const qtyRaw = document.getElementById("quick-sell-qty")?.value ?? "";
  const qty = Number(qtyRaw);
  const stockQtyRaw = document.getElementById("quick-sell-stock-qty")?.value ?? "0";
  const stockQty = Number(stockQtyRaw);
  const priceRaw = document.getElementById("quick-sell-price")?.value ?? "";
  const sellPrice = priceRaw.trim() === "" ? NaN : Number(priceRaw);
  const buyRaw = document.getElementById("quick-sell-buy")?.value ?? "";
  const buyIsUnknown = !!document.getElementById("quick-sell-buy-unknown")?.checked;
  const buyPrice = buyIsUnknown
    ? null
    : buyRaw.trim() === ""
      ? NaN
      : Number(buyRaw);
  const category = document.getElementById("quick-sell-category")?.value.trim() || "";
  const code = sanitiseCode(document.getElementById("quick-sell-code")?.value || "");
  const itemIdRaw = document.getElementById("quick-sell-item-id")?.value || "";
  const paymentMethod =
    document.getElementById("quick-sell-payment")?.value || "cash";
  const depositHolder = String(
    document.getElementById("quick-sell-deposit-holder")?.value || "",
  ).trim();
  const addToInventory =
    !!itemIdRaw ||
    !!document.getElementById("quick-sell-add-to-inventory")?.checked;
  const isExistingIncomplete =
    document.getElementById("quick-sell-item-incomplete")?.value === "true";
  const isExistingInventoryItem =
    !!itemIdRaw && !isExistingIncomplete;
  const tracksStock = addToInventory && !_quickSellIsRecord;
  const errorBox = document.getElementById("quick-sell-error");
  const showError = (message) => {
    if (errorBox) {
      errorBox.textContent = message;
      errorBox.hidden = false;
    }
  };
  if (!name) return showError("Enter an item name.");
  if (name.length > 120)
    return showError("Item name must be 120 characters or fewer.");
  const saleQty = qty;
  if (!Number.isInteger(saleQty) || saleQty < 1 || saleQty > 999999)
    return showError("Quantity must be a whole number from 1 to 999,999.");
  if (!Number.isFinite(sellPrice) || sellPrice <= 0)
    return showError("Enter a sell price greater than zero.");
  if (
    ![
      "cash",
      "mpesa",
      "till",
      "credit",
      "customer_deposit",
    ].includes(paymentMethod)
  )
    return showError("Choose a valid payment method.");
  if (buyPrice !== null && (!Number.isFinite(buyPrice) || buyPrice < 0))
    return showError("Buy price must be 0 or more.");
  if (tracksStock && !isExistingInventoryItem) {
    if (!Number.isInteger(stockQty) || stockQty < 0 || stockQty > 999999)
      return showError("Stock quantity must be a whole number from 0 to 999,999.");
    if (stockQty < saleQty)
      return showError("Stock quantity must be at least the quantity being sold.");
  }
  if (code && code.length > 40) return showError("Code must be 40 characters or fewer.");
  if (itemIdRaw && (!Number.isInteger(Number(itemIdRaw)) || Number(itemIdRaw) <= 0))
    return showError("This inventory item is invalid. Search again.");

  const item = {
    id: itemIdRaw ? Number(itemIdRaw) : null,
    name,
    code,
    type: category,
    buyPrice,
    sellPrice,
    isRecord: addToInventory ? _quickSellIsRecord : true,
    stockQty: tracksStock ? stockQty : 0,
  };
  const sale = {
    itemName: name,
    qty: saleQty,
    isRecord: addToInventory ? _quickSellIsRecord : true,
    sellPrice,
    actualPrice: sellPrice,
    revenue: saleQty * sellPrice,
    profit: buyPrice == null ? null : saleQty * (sellPrice - buyPrice),
    paymentMethod,
  };
  if (paymentMethod === "customer_deposit") {
    if (!depositHolder) return showError("Enter the customer deposit holder.");
    sale.customerDepositHolder = depositHolder;
  }
  const totalCost = buyPrice == null ? null : saleQty * buyPrice;
  if (
    !Number.isFinite(sale.revenue) ||
    (totalCost != null && !Number.isFinite(totalCost)) ||
    (sale.profit != null && !Number.isFinite(sale.profit))
  ) {
    return showError("Sale totals are too large to record.");
  }
  _quickSellSaving = true;
  if (errorBox) {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }
  const submit = document.getElementById("quick-sell-submit");
  const cancelButtons = document.querySelectorAll(
    "#quick-sell-page .quick-sell-page-header button, #quick-sell-page .quick-sell-cancel",
  );
  if (submit) {
    submit.disabled = true;
    submit.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving…';
  }
  cancelButtons.forEach((button) => {
    button.disabled = true;
  });
  try {
    if (isExistingInventoryItem) {
      const existingItem = await dbGet("items", Number(itemIdRaw));
      if (!existingItem) {
        showError("This inventory item is no longer available. Search again.");
        return;
      }
      currentSellItemId = Number(itemIdRaw);
      _isShoeSale = false;
      _sellShoeItem = null;
      _sellShoeSize = null;
      const sizeId = document.getElementById("quick-sell-size-id")?.value;
      if (sizeId) {
        const sizes = await getShoeSizes(existingItem.code);
        _sellShoeSize = sizes.find(
          (entry) => String(entry.id) === String(sizeId),
        );
        if (!_sellShoeSize) {
          showError("This shoe size is no longer available. Search again.");
          return;
        }
        _isShoeSale = true;
        _sellShoeItem = existingItem;
      }
      const quickSaleValues = [
        ["sm-qty", String(saleQty)],
        ["sm-actual", String(sellPrice)],
        ["sm-buy", buyIsUnknown ? "" : buyRaw.trim()],
      ];
      quickSaleValues.forEach(([id, value]) => {
        const field = document.getElementById(id);
        if (field) field.value = value;
      });
      await confirmSale();
      return;
    }
    if (
      !(await _validateLedgerTender(
        paymentMethod,
        sale.revenue,
        null,
        depositHolder,
      ))
    )
      return;
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    sale.businessDate = businessDate;
    const result = await persistQuickSellAtomically({
      item,
      sale,
      addToInventory,
    });
    window._sellFormReturnPage = null;
    closeQuickSell();
    const search = document.getElementById("sell-search");
    if (search) {
      search.value = "";
      onSellSearch("");
    }
    showPage("history");
    toast("Sale saved", "ok");
    showSaleSuccess(result.sale.profit);
    await refreshSalesAfterSave();
  } catch (saveError) {
    console.error("[submitQuickSell]", saveError);
    showError("Sale was not saved. " + (saveError.message || "Please try again."));
    toast("Could not save sale: " + (saveError.message || "Please try again"), "err");
  } finally {
    _quickSellSaving = false;
    if (submit) {
      submit.disabled = false;
      submit.innerHTML = '<i class="fa-solid fa-rotate-right"></i> Retry Sell item';
    }
    cancelButtons.forEach((button) => {
      button.disabled = false;
    });
  }
}
window.submitQuickSell = submitQuickSell;

// Shows the "enter buy price" field only when the item/size has no cost on record yet.
function _toggleSmBuyField(currentBuy) {
  const field = document.getElementById("sm-buy-field");
  const input = document.getElementById("sm-buy");
  if (input) input.value = "";
  if (field) field.style.display = currentBuy > 0 ? "none" : "";
}

async function openSellModal(itemId) {
  try {
    let item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      return;
    }
    if (item.archived) {
      toast("This item is archived and cannot be sold. Restore it from Duplicate review first.", "err");
      return;
    }
    const availableQty = item.isRecord ? 0 : await readableStockQty(item);
    if (availableQty <= 0 && !item.isRecord) {
      toast(
        "Warning: " +
          (item.name || item.code) +
          " is out of stock - restock first",
        "err",
      );
      return;
    }
    openQuickSell(item, "", null, availableQty);
  } catch (e) {
    console.error("[openSellModal]", e);
    toast("Error: " + e.message, "err");
  }
}

function closeSellModal(suppressNavigation = false) {
  const modal = document.getElementById("sell-modal");
  const wasActive = modal?.classList.contains("active");
  currentSellItemId = null;
  _isShoeSale = false;
  _sellShoeItem = null;
  _sellShoeSize = null;
  if (wasActive && !suppressNavigation)
    showPage(window._sellFormReturnPage || "sell");
}

async function updateSellModal() {
  try {
    if (!currentSellItemId) return;
    const item = await dbGet("items", currentSellItemId);
    // For shoe sales use the specific size record prices & stock
    const basePrice =
      _isShoeSale && _sellShoeSize
        ? _firstSalePrice(_sellShoeSize.sellPrice, item.sellPrice, item.sell) || 0
        : _firstSalePrice(item.sellPrice, item.sell) || 0;
    const buyOnRecord =
      _isShoeSale && _sellShoeSize
        ? _firstSalePrice(
            _sellShoeSize.buyPrice,
            item.buyPrice,
            item.buy,
          )
        : _firstSalePrice(item.buyPrice, item.buy);
    const buyInput = document.getElementById("sm-buy")?.value.trim() || "";
    const buyRaw = buyInput === "" ? null : Number(buyInput);
    const baseBuy =
      buyRaw != null && Number.isFinite(buyRaw) && buyRaw >= 0
        ? buyRaw
        : buyOnRecord;
    const recordOnly = isStockRecordOnly(
      item,
      _isShoeSale ? _sellShoeSize : null,
    );
    const maxStock = recordOnly
      ? 999999
      : await readableStockQty(
          _isShoeSale && _sellShoeSize ? _sellShoeSize : item,
          _isShoeSale && _sellShoeSize ? _sellShoeSize.id : null,
        );
    const qtyEl = document.getElementById("sm-qty");
    const rawQty = qtyEl?.value ?? "";
    let qty = Number(rawQty);
    if (rawQty === "" || !Number.isFinite(qty) || qty < 1) qty = 1;
    if (qty > maxStock) {
      qty = maxStock;
      if (qtyEl) qtyEl.value = String(qty);
      toast("Only " + maxStock + " in stock", "err");
    }
    if (qtyEl) {
      qtyEl.min = 0;
      qtyEl.max = maxStock;
    }
    const actualRaw = parseFloat(document.getElementById("sm-actual").value);
    const priceUsed =
      !isNaN(actualRaw) && actualRaw > 0 ? actualRaw : basePrice;
    const totalRev = qty * priceUsed;
    const totalProfit =
      baseBuy == null ? null : qty * (priceUsed - baseBuy);
    const overridden =
      !isNaN(actualRaw) && actualRaw > 0 && actualRaw !== basePrice;
    document.getElementById("sm-price-used").textContent =
      fmt(priceUsed) + (overridden ? " (custom)" : " (default)");
    document.getElementById("sm-total-rev").textContent = fmt(totalRev);
    document.getElementById("sm-total-profit").textContent =
      totalProfit == null
        ? "N/A"
        : (totalProfit >= 0 ? "+" : "") + fmt(totalProfit);
    document.getElementById("sm-total-profit").style.color =
      totalProfit == null
        ? "var(--muted)"
        : totalProfit >= 0
          ? "var(--green)"
          : "var(--red)";
    document.getElementById("sm-qty").max = maxStock;
    // Update per-item profit display + warn if below cost
    const profitPerItem =
      baseBuy == null ? null : priceUsed - baseBuy;
    const smProfit = document.getElementById("sm-profit");
    if (smProfit) {
      smProfit.textContent =
        profitPerItem == null
          ? "N/A"
          : (profitPerItem >= 0 ? "+" : "") + fmt(profitPerItem);
      smProfit.style.color =
        profitPerItem == null
          ? "var(--muted)"
          : profitPerItem >= 0
            ? "var(--green)"
            : "var(--red)";
    }
    // ── Min-price floor warning ────────────────────────────────────
    const sellMin =
      _isShoeSale && _sellShoeSize
        ? _sellShoeSize.sellPriceMin || 0
        : item.sellPriceMin || 0;
    const minWarn = document.getElementById("sm-min-warn");
    const belowMin = sellMin > 0 && priceUsed > 0 && priceUsed < sellMin;
    if (minWarn) minWarn.style.display = belowMin ? "block" : "none";

    const confirmBtn = document.getElementById("confirm-sale-btn");
    if (confirmBtn) {
      confirmBtn.textContent = belowMin
        ? "⚠ CONFIRM BELOW MIN"
        : "CONFIRM SALE";
      confirmBtn.style.background = belowMin ? "#d97706" : "#1e7a3e";
      confirmBtn.title =
        priceUsed < baseBuy && priceUsed > 0
          ? "Warning: selling below cost price"
          : "";
    }
  } catch (e) {
    console.error("[updateSellModal]", e);
    toast("Error: " + e.message, "err");
  }
}

function adjSellQty(d) {
  const inp = document.getElementById("sm-qty");
  if (!inp) return;
  let v = (parseInt(inp.value) || 1) + d;
  v = Math.max(1, v);
  const parsedMax = parseInt(inp.max, 10);
  const max = Number.isFinite(parsedMax) ? Math.max(0, parsedMax) : 999999;
  if (v > max) {
    toast("Warning: Only " + max + " in stock", "err");
    v = max;
  }
  inp.value = Math.max(0, v);
  updateSellModal();
}

async function confirmSale() {
  if (!currentSellItemId) {
    toast("Select an item before confirming the sale", "err");
    return;
  }
  try {
    await withSaleLock(currentSellItemId, () => confirmSaleUnlocked());
  } catch (error) {
    console.error("[confirmSale] could not acquire sale lock", error);
    toast("Sale failed: " + (error.message || "Unknown error"), "err");
  }
}

async function confirmSaleUnlocked() {
  if (!currentSellItemId) {
    toast("Select an item before confirming the sale", "err");
    return;
  }

  // Gray out confirm button + show progress overlay
  const _confirmBtn = document.getElementById("confirm-sale-btn");
  _overlay.show("Processing Sale...", _confirmBtn);

  try {
    const businessDate = await requireCurrentOpenDay();
    if (!businessDate) return;
    const item = await dbGet("items", currentSellItemId);
    if (!item) {
      toast("Item not found", "err");
      closeSellModal();
      _overlay.hide();
      return;
    }
    if (["merged", "deleted"].includes(item.status)) {
      toast("This product is no longer active. Search for its current mother.", "err");
      closeSellModal();
      _overlay.hide();
      return;
    }
    if (_isShoeSale && _sellShoeSize) {
      const currentSizes = await getShoeSizes(item.code);
      const currentSize = currentSizes.find(
        (size) => String(size.id) === String(_sellShoeSize.id),
      );
      if (!currentSize) {
        toast("Shoe size is no longer available", "err");
        closeSellModal();
        return;
      }
      _sellShoeSize = currentSize;
    }

    // ── Read form values ───────────────────────────────────────────
    const qtyEl = document.getElementById("sm-qty");
    const actualEl = document.getElementById("sm-actual");
    const buyEl = document.getElementById("sm-buy");
    const qty = Number(qtyEl?.value || "1");
    const actualInput = actualEl?.value.trim() || "";
    const buyInput = buyEl?.value.trim() || "";
    const actualRaw = actualInput === "" ? NaN : Number(actualInput);
    const buyEntered = buyInput === "" ? null : Number(buyInput);

    // ── Prices - use normalized sellPrice/buyPrice ─────────────────
    const sellPrice =
      _isShoeSale && _sellShoeSize
        ? _sellShoeSize.sellPrice || item.sellPrice || item.sell || 0
        : item.sellPrice || item.sell || 0;
    const buyOnRecordRaw =
      _isShoeSale && _sellShoeSize
        ? _firstSalePrice(
            _sellShoeSize.buyPrice,
            item.buyPrice,
            item.buy,
          )
        : _firstSalePrice(item.buyPrice, item.buy);
    if (buyEntered !== null && (!Number.isFinite(buyEntered) || buyEntered < 0)) {
      Validate.fail("Buy price must be 0 or more", "sm-buy");
      _overlay.hide();
      return;
    }
    if (!Number.isNaN(actualRaw) && (!Number.isFinite(actualRaw) || actualRaw <= 0)) {
      Validate.fail("Actual sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    // If there was no buy price on record, use whatever the user entered at sell time and save it.
    const buyPriceEntered =
      (buyOnRecordRaw == null || buyOnRecordRaw === 0) &&
      buyEntered !== null;
    const buyPrice = buyPriceEntered ? buyEntered : buyOnRecordRaw;

    const priceUsed =
      Number.isFinite(actualRaw) && actualRaw > 0 ? actualRaw : sellPrice;

    // ── Validate stock ─────────────────────────────────────────────
    const maxQty =
      _isShoeSale && _sellShoeSize
        ? await readableStockQty(_sellShoeSize, _sellShoeSize.id)
        : await readableStockQty(item);
    const itemLabel = item.name || item.code;
    if (!Number.isInteger(qty) || qty < 1 || qty > 999999) {
      Validate.fail("Enter a whole quantity from 1 to 999,999", "sm-qty");
      _overlay.hide();
      return;
    }
    const recordOnly = isStockRecordOnly(
      item,
      _isShoeSale ? _sellShoeSize : null,
    );
    if (!recordOnly) {
      if (qty > maxQty) {
        Validate.fail(
          "Only " + maxQty + " in stock - cannot sell " + qty,
          "sm-qty",
        );
        _overlay.hide();
        return;
      }
      if (!Validate.stock(qty, maxQty, itemLabel)) {
        _overlay.hide();
        return;
      }
    }

    // ── Validate sale price and cost ────────────────────────────────
    if (!Number.isFinite(sellPrice) || sellPrice <= 0) {
      Validate.fail("Sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    if (buyPrice != null && (!Number.isFinite(buyPrice) || buyPrice < 0)) {
      Validate.fail("Buy price must be 0 or more", "sm-buy");
      _overlay.hide();
      return;
    }
    if (!Number.isFinite(priceUsed) || priceUsed <= 0) {
      Validate.fail("Sale price must be greater than zero", "sm-actual");
      _overlay.hide();
      return;
    }
    if (buyPrice != null && buyPrice >= priceUsed) {
      Validate.fail("Buy price must be less than sale price", "sm-buy");
      _overlay.hide();
      return;
    }
    const _sellMin =
      _isShoeSale && _sellShoeSize
        ? _sellShoeSize.sellPriceMin || 0
        : item.sellPriceMin || 0;
    if (_sellMin > 0 && priceUsed < _sellMin) {
      const go = confirm(
        "Price " +
          fmt(priceUsed) +
          " is below minimum " +
          fmt(_sellMin) +
          ".\nSell anyway?",
      );
      if (!go) {
        _overlay.hide();
        return;
      }
    }

    const revenue = qty * priceUsed;
    const profit =
      buyPrice == null ? null : qty * (priceUsed - buyPrice);
    const cost = buyPrice == null ? null : qty * buyPrice;
    if (
      !Number.isFinite(revenue) ||
      (cost != null && !Number.isFinite(cost)) ||
      (profit != null && !Number.isFinite(profit))
    ) {
      Validate.fail("Sale totals are too large to record", "sm-actual");
      _overlay.hide();
      return;
    }

    const paymentMethod =
      document.getElementById("quick-sell-payment")?.value || "cash";
    const depositHolder = String(
      document.getElementById("quick-sell-deposit-holder")?.value || "",
    ).trim();
    if (
      ![
        "cash",
        "mpesa",
        "till",
        "credit",
        "customer_deposit",
      ].includes(paymentMethod)
    ) {
      toast("Invalid payment method", "err");
      _overlay.hide();
      return;
    }
    if (paymentMethod === "customer_deposit" && !depositHolder) {
      toast("Enter the customer deposit holder", "err");
      _overlay.hide();
      return;
    }
    if (
      !(await _validateLedgerTender(
        paymentMethod,
        revenue,
        null,
        depositHolder,
      ))
    ) {
      _overlay.hide();
      return;
    }

    const sale = {
      itemId: item.id,
      itemCode: item.code,
      itemName: item.name || item.code,
      itemType: item.type || "",
      isRecord: recordOnly,
      itemSize:
        _isShoeSale && _sellShoeSize
          ? String(_sellShoeSize.size)
          : item.variant || item.size || "",
      qty,
      buyPrice,
      sellPrice,
      actualPrice: priceUsed,
      revenue,
      profit,
      overridden: !isNaN(actualRaw) && actualRaw > 0 && actualRaw !== sellPrice,
      paymentMethod,
      ...(paymentMethod === "customer_deposit"
        ? { customerDepositHolder: depositHolder }
        : {}),
      soldBy: currentUser ? currentUser.username : "system",
      businessDate,
      date: new Date().toISOString(),
    };

    // ── Persist a newly-entered buy price so future sales use it ────
    if (buyPriceEntered) {
      if (_isShoeSale && _sellShoeSize) {
        _sellShoeSize.buyPrice = buyPrice;
        _sellShoeSize.profit =
          buyPrice == null ? null : sellPrice - buyPrice;
        } else {
          item.buyPrice = buyPrice;
          item.profit = buyPrice == null ? null : sellPrice - buyPrice;
        }
    }

    // ── Deduct stock (skip for record-only items) ─────────────────
    if (!recordOnly) {
      if (_isShoeSale && _sellShoeSize) {
        _sellShoeSize.qty = Math.max(0, (_sellShoeSize.qty || 0) - qty);
        _sellShoeSize.updatedAt = new Date().toISOString();
        const allSz = await getShoeSizes(item.code);
        item.qty = allSz.reduce(
          (total, size) =>
            total +
            (isStockRecordOnly(item, size) ? 0 : Number(size.qty || 0)),
          0,
        );
        _sellShoeSize.qtyCache = Number(_sellShoeSize.qty || 0);
        item.qtyCache = Number(item.qty || 0);
      } else {
        item.qty = Math.max(0, item.qty - qty);
        item.qtyCache = Number(item.qty || 0);
      }
    }

    // ── Record sale ────────────────────────────────────────────────
    // Pre-assign fbId so IndexedDB stores it immediately
    const committedBusinessDate = await requireCurrentOpenDay();
    if (!committedBusinessDate) return;
    sale.businessDate = committedBusinessDate;
    sale.fbId = stableSaleFbId(sale);
    await persistSaleAtomically({
      item,
      shoeSize: !recordOnly && _isShoeSale ? _sellShoeSize : null,
      sale,
      delta: recordOnly ? 0 : -qty,
      actor: currentUser ? currentUser.username : "system",
    });

    // Sales are the source of truth for revenue - no duplicate finance row.
    const quickSellPage = document.getElementById("quick-sell-page");
    const salesView = document.getElementById("sales-main-view");
    if (quickSellPage && !quickSellPage.hidden) {
      quickSellPage.hidden = true;
      if (salesView) salesView.hidden = false;
    }
    window._sellFormReturnPage = null;
    closeSellModal(); // sell modal
    closeSheet(); // detail sheet (if open)
    closeShoeSizeActions(); // size action sheet (if open)
    const sellSearch = document.getElementById("sell-search");
    const sellResults = document.getElementById("sell-results");
    if (sellSearch) sellSearch.value = "";
    if (sellResults) sellResults.innerHTML = "";
    showPage("history");
    toast(fmt(revenue) + " - Sale saved", "ok");
    showSaleSuccess(profit);
    await refreshSalesAfterSave();
  } catch (err) {
    console.error("[confirmSale]", err);
    toast("Warning: Sale failed: " + (err.message || "Unknown error"), "err");
  } finally {
    _overlay.hide();
  }
}

async function renderSellPage() {
  try {
    await renderList();
    await searchSell();
  } catch (e) {
    console.error("[renderSellPage]", e);
    toast("Error: " + e.message, "err");
  }
}

async function refreshSalesViews() {
  try {
    await renderSellPage();
  } catch (_) {
    /* intentionally ignored */
  }
  try {
    await renderHistoryPage();
  } catch (_) {
    /* intentionally ignored */
  }
}

async function deleteSale(saleId) {
  return voidSale(saleId);
}

// ═══════════════════════════════════════════════════════════
// SALES EXPORT BY DATE FILTER
// ═══════════════════════════════════════════════════════════

function filterSalesByPeriod(sales, period) {
  const today = todayDateStr();
  const range = _historyFilterRange(period, today, "", "");
  return sales.filter((sale) => _saleMatchesHistoryRange(sale, range, today));
}

// ═══════════════════════════════════════════════════════════

let _histFocusedDate = null;
let _histNavigationStack = [];
let _histLastRenderedState = null;
let _histRenderGeneration = 0;
let _histScrollToRestore = null;

function _captureHistoryState() {
  return {
    filter: document.getElementById("hist-period-filter")?.value || "today",
    customFrom: document.getElementById("hist-custom-from")?.value || "",
    customTo: document.getElementById("hist-custom-to")?.value || "",
    focusedDate: _histFocusedDate,
    sort: { ..._histSort },
    scrollY: window.scrollY,
  };
}

function _rememberRenderedHistoryState() {
  _histLastRenderedState = _captureHistoryState();
}

function _restoreHistoryScroll() {
  if (_histScrollToRestore == null) return;
  const scrollY = _histScrollToRestore;
  _histScrollToRestore = null;
  requestAnimationFrame(() => {
    window.scrollTo(0, scrollY);
    if (_histLastRenderedState) _histLastRenderedState.scrollY = scrollY;
  });
}

function _updateHistoryNavigation(filterVal, isDayFocused) {
  const controls = document.getElementById("hist-navigation-controls");
  const back = document.getElementById("hist-back-button");
  const home = document.getElementById("hist-home-button");
  const hasPrevious = _histNavigationStack.length > 0;
  const showHome = isDayFocused || filterVal !== "today" || hasPrevious;
  if (controls) controls.hidden = hasPrevious || showHome ? false : true;
  if (back) back.hidden = !hasPrevious;
  if (home) home.hidden = !showHome;
}

function _historyDateOffset(today, offsetDays) {
  const [year, month, day] = today.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function _weekStartDate(dateStr) {
  const daysSinceSunday = new Date(dateStr + "T12:00:00Z").getUTCDay();
  return _historyDateOffset(dateStr, -daysSinceSunday);
}

function _historyFilterRange(filterVal, today, customFrom, customTo) {
  if (filterVal === "today")
    return {
      from: today,
      to: today,
      label: new Date(today + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  if (filterVal === "yesterday") {
    const yesterday = _historyDateOffset(today, -1);
    return {
      from: yesterday,
      to: yesterday,
      label: new Date(yesterday + "T12:00:00Z").toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      }),
    };
  }
  if (filterVal === "prev_week" || filterVal === "last_week") {
    const to = _historyDateOffset(_weekStartDate(today), -1);
    const from = _historyDateOffset(to, -6);
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "week") {
    const from = _weekStartDate(today);
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "month") {
    const from = today.slice(0, 8) + "01";
    return { from, to: today, label: from + " – " + today };
  }
  if (filterVal === "prev_month") {
    const currentMonthStart = today.slice(0, 8) + "01";
    const to = _historyDateOffset(currentMonthStart, -1);
    const from = to.slice(0, 8) + "01";
    return { from, to, label: from + " – " + to };
  }
  if (filterVal === "custom") {
    if (!customFrom || !customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Choose a date range",
        message: "Choose both a start date and an end date.",
      };
    if (customFrom > customTo)
      return {
        from: "9999-12-31",
        to: today,
        label: "Invalid date range",
        message: "Start date must be on or before the end date.",
      };
    return {
      from: customFrom,
      to: customTo,
      label: customFrom + " – " + customTo,
    };
  }
  return { from: null, to: today, label: "All records" };
}

function _saleMatchesHistoryRange(sale, range, today) {
  const date = _historySaleDate(sale);
  if (!date || date > today) return false;
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

function _historySaleDate(sale) {
  const businessDate = sale.businessDate || sale.business_date;
  if (businessDate && /^\d{4}-\d{2}-\d{2}$/.test(businessDate)) {
    const [year, month, day] = businessDate.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    if (
      check.getUTCFullYear() === year &&
      check.getUTCMonth() === month - 1 &&
      check.getUTCDate() === day
    )
      return businessDate;
  }
  if (!sale.date) return null;
  const date = new Date(sale.date);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function _histCountLabel(count, singular) {
  return `${fmtN(count)} ${singular}${count === 1 ? "" : "s"}`;
}

function _histUnavailableLabel(count) {
  return `Unavailable for ${fmtN(count)} sale${count === 1 ? "" : "s"}`;
}

function _saleIsCancelled(sale) {
  return !!sale && (sale.cancelled === true || sale.status === "cancelled");
}

function _resolveSaleReportItem(sale, items) {
  const byId = new Map((items || []).map((item) => [String(item.id), item]));
  let item = sale.itemId == null ? null : byId.get(String(sale.itemId));
  if (!item && sale.itemCode) {
    const code = String(sale.itemCode).toUpperCase().replace(/[^A-Z0-9]/g, "");
    item = (items || []).find((candidate) => {
      if (candidate.archived || ["merged", "deleted"].includes(candidate.status))
        return false;
      const codes = [
        candidate.code,
        ...(Array.isArray(candidate.aliases)
          ? candidate.aliases.map((alias) =>
              typeof alias === "string" ? "" : alias.code,
            )
          : []),
      ]
        .map((value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, ""))
        .filter(Boolean);
      return codes.includes(code);
    });
  }
  const visited = new Set();
  while (item?.status === "merged" && item.mergedIntoId != null) {
    const id = String(item.id);
    if (visited.has(id)) break;
    visited.add(id);
    const parent = byId.get(String(item.mergedIntoId));
    if (!parent || ["merged", "deleted"].includes(parent.status)) break;
    item = parent;
  }
  return item;
}

async function _renderHistoryPage(generation) {
  const today = todayDateStr();
  allItems = await dbAll("items");

  const allSales = await dbAll("sales");
  if (generation !== _histRenderGeneration) return;

  const filterEl = UI.el("hist-period-filter");
  const filterVal = filterEl ? filterEl.value : "today";

  const customRangeEl = document.getElementById("hist-custom-range");
  const customFromEl = document.getElementById("hist-custom-from");
  const customToEl = document.getElementById("hist-custom-to");
  const historyRange = _historyFilterRange(
    filterVal,
    today,
    customFromEl?.value || "",
    customToEl?.value || "",
  );

  const byDate = {};
  allSales.forEach((s) => {
    const d = _historySaleDate(s);
    if (!_saleMatchesHistoryRange(s, historyRange, today)) return;
    if (!byDate[d]) byDate[d] = { sales: [] };
    byDate[d].sales.push(s);
  });
  Object.values(byDate).forEach((day) => {
    const totals = _histSalesTotals(day.sales);
    day.transactionCount = day.sales.filter(
      (sale) => !_saleIsCancelled(sale),
    ).length;
    day.revenue = totals.sale;
    day.profit = totals.profit;
    day.cost = totals.buy;
    day.qty = totals.qty;
    day.unknownCost = totals.unknownCost;
    day.unknownProfit = totals.unknownProfit;
  });

  if (_histFocusedDate && !byDate[_histFocusedDate]) _histFocusedDate = null;
  const isDayFocused = Boolean(_histFocusedDate);
  document
    .getElementById("sales-slot-history")
    ?.classList.toggle("hist-day-focused", isDayFocused);
  if (customRangeEl)
    customRangeEl.style.display =
      filterVal === "custom" ? "flex" : "none";

  const rangeEl = document.getElementById("hist-range-label");
  if (rangeEl) {
    rangeEl.textContent = isDayFocused
      ? new Date(_histFocusedDate + "T12:00:00Z").toLocaleDateString("en-GB", {
          timeZone: "Africa/Nairobi",
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      : historyRange.label;
  }

  const datesSorted = Object.keys(byDate).sort((a, b) => b.localeCompare(a));
  const isSingleDateFilter =
    filterVal === "today" ||
    filterVal === "yesterday" ||
    (filterVal === "custom" && historyRange.from === historyRange.to);
  const recList = UI.el("hist-records-list");
  if (!recList) return;
  _updateHistoryNavigation(filterVal, isDayFocused);

  if (isDayFocused) {
    recList.innerHTML = `
      <div class="hist-focused-context">${escapeHtml(filterEl?.selectedOptions[0]?.textContent.trim() || "Selected period")}</div>
      ${_histTable(byDate[_histFocusedDate].sales)}`;
    window._histByDate = byDate;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }

  if (!datesSorted.length) {
    recList.innerHTML = `
      <div class="hist-empty-state">${escapeHtml(historyRange.message || "No sales recorded for this period.")}</div>
      ${_histTable([])}`;
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  if (isSingleDateFilter) {
    recList.innerHTML = _histTable(byDate[datesSorted[0]].sales);
    _rememberRenderedHistoryState();
    _restoreHistoryScroll();
    return;
  }
  const periodTotals =
    _histSalesTotals(datesSorted.flatMap((date) => byDate[date].sales));

  // Insights are calculated from the records currently included by the filter.
  const bestRevDay = datesSorted.reduce(
    (best, d) => (byDate[d].revenue > (byDate[best]?.revenue || 0) ? d : best),
    datesSorted[0],
  );
  const itemTotals = {};
  Object.values(byDate).forEach((day) =>
    day.sales.forEach((s) => {
      if (_saleIsCancelled(s)) return;
      const reportItem = _resolveSaleReportItem(s, allItems);
      const key = reportItem
        ? "item:" + String(reportItem.id)
        : s.itemCode || s.itemName || "Item";
      if (!itemTotals[key])
        itemTotals[key] = {
          name: reportItem?.name || s.itemName || s.itemCode || "Item",
          qty: 0,
          profit: 0,
        };
      itemTotals[key].qty += _saleQuantity(s);
      itemTotals[key].profit += s.profit || 0;
    }),
  );
  const itemStats = Object.values(itemTotals);
  const bestEarning = itemStats.reduce(
    (best, item) => (item.profit > (best?.profit || -Infinity) ? item : best),
    null,
  );
  const completeBestEarning =
    periodTotals.unknownProfit === 0 ? bestEarning : null;
  const bestSold = itemStats.reduce(
    (best, item) => (item.qty > (best?.qty || 0) ? item : best),
    null,
  );
  const earningInsight =
    periodTotals.unknownProfit > 0
      ? `<div class="pr-insight-line pr-insight-earning"><span class="pr-insight-label">Top earning</span><strong>Unavailable</strong><span>${_histUnavailableLabel(periodTotals.unknownProfit)}</span></div>`
      : completeBestEarning
        ? `<div class="pr-insight-line pr-insight-earning"><span class="pr-insight-label">Top earning</span><strong>${escapeHtml(completeBestEarning.name)}</strong><span>${_fmtNum(completeBestEarning.profit)}</span></div>`
        : '<div class="pr-insight-line pr-insight-earning">No item earnings in this period.</div>';
  const bestSoldInsight = bestSold
    ? `<div class="pr-insight-line pr-insight-sold"><span class="pr-insight-label">Best seller</span><strong>${escapeHtml(bestSold.name)}</strong><span>${fmtN(bestSold.qty)} sold</span></div>`
    : '<div class="pr-insight-line pr-insight-sold">No item sales in this period.</div>';
  const insightText = earningInsight + bestSoldInsight;

  // Store byDate for click access
  window._histByDate = byDate;

  // Day table rows, newest first
  const dayRows = datesSorted
    .map((date) => {
      const day = byDate[date];
      const safeId = date.replace(/-/g, "");
      const dt = new Date(date + "T12:00:00Z");
      const label = dt.toLocaleDateString("en-GB", {
        timeZone: "Africa/Nairobi",
        weekday: "short",
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
      const earningColor = day.unknownProfit
        ? "var(--muted)"
        : day.profit >= 0
          ? "#16a34a"
          : "#dc2626";
      const costTotal = day.unknownCost
        ? _histUnavailableLabel(day.unknownCost)
        : _fmtNum(day.cost);
      const profitTotal = day.unknownProfit
        ? _histUnavailableLabel(day.unknownProfit)
        : _fmtNum(day.profit);
      const isBest = date === bestRevDay && datesSorted.length > 1;
      const isToday = date === today;
      const rowCls = isToday
        ? " hist-row-today"
        : isBest
          ? " hist-row-best"
          : "";
      return `<tr class="hist-day-tr${rowCls}" onclick="expandHistDay('${safeId}')" role="button" tabindex="0" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();expandHistDay('${safeId}');}" style="cursor:pointer;">
      <td class="hdt-date">${label}${isBest ? " ★" : ""}</td>
      <td class="hdt-num">${day.transactionCount ?? day.sales.length}</td>
      <td class="hdt-num">${fmtN(day.qty)}</td>
      <td class="hdt-num">${costTotal}</td>
      <td class="hdt-num">${_fmtNum(day.revenue)}</td>
      <td class="hdt-num" style="color:${earningColor};font-weight:800;">${profitTotal}</td>
      <td class="hdt-chev"><i class="fa-solid fa-chevron-right"></i></td>
    </tr>`;
    })
    .join("");
  const periodCost = periodTotals.unknownCost
    ? _histUnavailableLabel(periodTotals.unknownCost)
    : _fmtNum(periodTotals.buy);
  const periodProfit = periodTotals.unknownProfit
    ? _histUnavailableLabel(periodTotals.unknownProfit)
    : _fmtNum(periodTotals.profit);
  const periodTotalsRow = `<tr class="hist-totals-top hist-days-total-row">
      <td><strong class="hist-total-label">Totals</strong></td>
      <td>${fmtN(periodTotals.transactions)}</td>
      <td><span class="hist-total-meta">${fmtN(periodTotals.qty)} items sold</span></td>
      <td>${periodCost}</td>
      <td>${_fmtNum(periodTotals.sale)}</td>
      <td class="${periodTotals.unknownProfit ? "" : periodTotals.profit >= 0 ? "hp-pos" : "hp-neg"}">${periodProfit}</td>
      <td></td>
    </tr>`;
  const dayCards = `<div class="hist-days-table-wrap"><table class="hist-days-table">
    <thead><tr>
      <th class="hdt-date">Date</th>
      <th class="hdt-num">Transactions</th>
      <th class="hdt-num">Items</th>
      <th class="hdt-num">Buy</th>
      <th class="hdt-num">Sale</th>
      <th class="hdt-num">Profit</th>
      <th class="hdt-chev"></th>
    </tr></thead>
    <tbody>${periodTotalsRow}${dayRows}</tbody>
  </table></div>`;
  recList.innerHTML = `
  <!-- Day list rows -->
  <div class="pr-days-list">${dayCards}</div>

  <!-- Expanded detail area -->
    <div id="hist-expanded-area" class="hist-expanded-area" style="display:none;"></div>

    <!-- Insights + export -->
    <div class="pr-insights">
      <div class="pr-insights-icon"><i class="fa-solid fa-lightbulb"></i></div>
      <div class="pr-insights-body">
        <div class="pr-insights-title">Insights</div>
        <div class="pr-insights-text">${insightText}</div>
      </div>
      <button class="pr-export-btn" onclick="exportSalesReport()">
        <i class="fa-solid fa-download"></i> Export Report
      </button>
    </div>

    </div>`;

  _rememberRenderedHistoryState();
  _restoreHistoryScroll();
}

async function renderHistoryPage() {
  const generation = ++_histRenderGeneration;
  const recList = UI.el("hist-records-list");
  const filterVal =
    document.getElementById("hist-period-filter")?.value || "today";
  _updateHistoryNavigation(filterVal, Boolean(_histFocusedDate));
  window._histByDate = {};
  if (recList)
    recList.innerHTML =
      '<div class="hist-loading-state" role="status">Loading sales…</div>';
  try {
    await _renderHistoryPage(generation);
  } catch (error) {
    if (generation !== _histRenderGeneration) return;
    console.error("[renderHistoryPage]", error);
    if (recList)
      recList.innerHTML = `
        <div class="hist-error-state" role="alert">
          <span>Sales could not be loaded. Check your connection and try again.</span>
          <button type="button" onclick="renderHistoryPage()">Retry</button>
        </div>`;
  }
}

// Money formatted for a table cell (no currency prefix - shown once in the header instead)
function _fmtNum(n) {
  return (parseFloat(n) || 0).toLocaleString("en-KE", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

let _histSort = { key: "date", dir: -1 };

function _histSortArrow(key) {
  if (_histSort.key !== key) return '<span class="hist-sort-arrow">↕</span>';
  return `<span class="hist-sort-arrow hist-sort-arrow-active">${_histSort.dir === 1 ? "↑" : "↓"}</span>`;
}

function _histSortButton(label, key, title = label) {
  return `<button type="button" class="hist-sort-btn" title="${title}" aria-label="${title}" onclick="sortHistTable('${key}')">${label}${_histSortArrow(key)}</button>`;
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

function _histSalesTotals(sales) {
  return sales.reduce(
    (sum, sale) => {
      if (_saleIsCancelled(sale)) return sum;
      const qty = _saleQuantity(sale);
      sum.transactions += 1;
      sum.qty += qty;
      const buyPrice = _saleBuyPrice(sale);
      if (buyPrice != null) sum.buy += buyPrice * qty;
      else sum.unknownCost += 1;
      sum.sale += _saleUnitPrice(sale) * qty;
      if (
        sale.profit == null ||
        (typeof sale.profit === "string" && !sale.profit.trim()) ||
        !Number.isFinite(Number(sale.profit))
      )
        sum.unknownProfit += 1;
      else sum.profit += Number(sale.profit);
      return sum;
    },
    {
      transactions: 0,
      qty: 0,
      buy: 0,
      unknownCost: 0,
      sale: 0,
      profit: 0,
      unknownProfit: 0,
    },
  );
}

function _histTotalsRow(totals) {
  const costTotal =
    totals.unknownCost > 0
      ? _histUnavailableLabel(totals.unknownCost)
      : _fmtNum(totals.buy);
  const profitTotal =
    totals.unknownProfit > 0
      ? _histUnavailableLabel(totals.unknownProfit)
      : _fmtNum(totals.profit);
  const transactionCount = _histCountLabel(
    totals.transactions,
    "transaction",
  );
  const itemCount = _histCountLabel(totals.qty, "item");
  return `<tr class="hist-totals-top">
    <td></td>
    <td>
      <strong class="hist-total-label">Totals</strong>
      <span class="hist-total-meta">
        <span>${transactionCount}</span>
        <span aria-hidden="true">·</span>
        <span>${itemCount}</span>
      </span>
    </td>
    <td></td>
    <td>${costTotal}</td>
    <td>${_fmtNum(totals.sale)}</td>
    <td class="${totals.unknownProfit ? "" : totals.profit >= 0 ? "hp-pos" : "hp-neg"}">${profitTotal}</td>
    <td></td>
  </tr>`;
}

// ── Tabular sale record renderer ────────────────────────────────────
function _histTable(sales) {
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
    return result * _histSort.dir;
  });

  const detailRows = sorted
    .map((s, i) => {
      const cancelled = _saleIsCancelled(s);
      const qty = _saleQuantity(s);
      const unitCost = _saleBuyPrice(s);
      const hasCost = unitCost != null;
      const buy = unitCost * qty;
      const sell = _saleUnitPrice(s) * qty;
      const hasProfit = s.profit != null && Number.isFinite(Number(s.profit));
      const profit = hasProfit ? Number(s.profit) : 0;
      const rawName =
        (s.itemName || s.itemCode || "Item") +
        (s.itemSize ? " · Sz " + s.itemSize : "") +
        (qty > 1 ? " ×" + qty : "") +
        (cancelled ? " · Cancelled" : "");
      const click = s.id ? `onclick="openSaleDetail(${s.id})"` : "";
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
        `<tr class="hist-clickable-row${cancelled ? " hist-cancelled-row" : ""}" ${click}>` +
        `<td class="hist-num">${i + 1}</td>` +
        `<td>${escapeHtml(rawName)}</td>` +
        `<td>${cancelled ? "—" : hasCost ? _fmtNum(unitCost) : "N/A"}</td>` +
        `<td>${cancelled ? "—" : hasCost ? _fmtNum(buy) : "N/A"}</td>` +
        `<td>${cancelled ? "—" : _fmtNum(sell)}</td>` +
        `<td class="${profCls}">${cancelled ? "—" : hasProfit ? _fmtNum(profit) : "N/A"}</td>` +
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
    `<th>${_histSortButton("@", "unitCost", "Unit cost per item")}</th>` +
    `<th>${_histSortButton("Buy", "cost")}</th>` +
    `<th>${_histSortButton("Sale", "revenue")}</th>` +
    `<th>${_histSortButton("Profit", "earning")}</th>` +
    `<th></th>` +
    `</tr>` +
    `</thead>` +
    `<tbody>${detailRows}</tbody>` +
    `</table></div>`
  );
}
window.renderHistoryPage = renderHistoryPage;

function expandHistDay(safeId) {
  const date = safeId.replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
  focusHistoryDay(date);
}
window.expandHistDay = expandHistDay;

function focusHistoryDay(date) {
  if (!(window._histByDate || {})[date]) return;
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.focusedDate !== date)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = date;
  _histScrollToRestore = null;
  renderHistoryPage();
}
window.focusHistoryDay = focusHistoryDay;

function historyBack() {
  const previous = _histNavigationStack.pop();
  if (!previous) {
    _histFocusedDate = null;
    renderHistoryPage();
    return;
  }
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = previous.filter;
  if (customFrom) customFrom.value = previous.customFrom;
  if (customTo) customTo.value = previous.customTo;
  _histFocusedDate = previous.focusedDate;
  _histSort = { ...previous.sort };
  _histScrollToRestore = previous.scrollY;
  renderHistoryPage();
}
window.historyBack = historyBack;
window.returnToHistoryFilter = historyBack;

function showTodaySalesHistory() {
  _histNavigationStack = [];
  _histFocusedDate = null;
  const filter = document.getElementById("hist-period-filter");
  const customFrom = document.getElementById("hist-custom-from");
  const customTo = document.getElementById("hist-custom-to");
  if (filter) filter.value = "today";
  if (customFrom) customFrom.value = "";
  if (customTo) customTo.value = "";
  _histSort = { key: "date", dir: -1 };
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.showTodaySalesHistory = showTodaySalesHistory;

function changeSalesHistoryFilter(filterValue) {
  const previous = _histLastRenderedState || _captureHistoryState();
  if (previous.filter !== filterValue)
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = null;
  const filter = document.getElementById("hist-period-filter");
  if (filter) filter.value = filterValue;
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.changeSalesHistoryFilter = changeSalesHistoryFilter;

function changeSalesCustomRange() {
  const previous = _histLastRenderedState || _captureHistoryState();
  const customFrom = document.getElementById("hist-custom-from")?.value || "";
  const customTo = document.getElementById("hist-custom-to")?.value || "";
  if (
    previous.customFrom !== customFrom ||
    previous.customTo !== customTo
  )
    _histNavigationStack.push({ ...previous, sort: { ...previous.sort } });
  _histFocusedDate = null;
  _histScrollToRestore = 0;
  renderHistoryPage();
}
window.changeSalesCustomRange = changeSalesCustomRange;

async function exportSalesReport() {
  // Export only the currently visible period + filters
  const allSales = await dbAll("sales");
  const filterVal =
    document.getElementById("hist-period-filter")?.value || "all";
  const today = todayDateStr();
  const historyRange = _historyFilterRange(
    filterVal,
    today,
    document.getElementById("hist-custom-from")?.value || "",
    document.getElementById("hist-custom-to")?.value || "",
  );
  const _histPay = window._histPayFilter || "all";
  const _histSearch = (document.getElementById("hist-item-search")?.value || "")
    .toLowerCase()
    .trim();

  const filtered = [...allSales]
    .filter((s) => {
      if (!_saleMatchesHistoryRange(s, historyRange, today)) return false;
      if (
        _histPay !== "all" &&
        String(s.paymentMethod || "cash").toLowerCase() !== _histPay
      )
        return false;
      if (
        _histSearch &&
        !(s.itemName || "").toLowerCase().includes(_histSearch) &&
        !(s.itemCode || "").toLowerCase().includes(_histSearch)
      )
        return false;
      return true;
    })
    .sort((a, b) =>
      _historySaleDate(b).localeCompare(_historySaleDate(a)),
    );

  const periodLabel = filterVal.replace("_", " ");
  const rows = [
    [
      "Date",
      "Item",
      "Code",
      "Qty",
      "Buy Price",
      "Revenue",
      "Profit",
      "Payment",
    ],
  ];
  filtered.forEach((s) =>
    rows.push([
      _historySaleDate(s),
      s.itemName || "",
      s.itemCode || "",
      _saleQuantity(s),
      _saleBuyPrice(s) ?? "",
      _saleUnitPrice(s) * _saleQuantity(s),
      s.profit ?? "",
      s.paymentMethod || "cash",
    ]),
  );
  const csv = rows
    .map((r) =>
      r
        .map((value) => {
          const text = String(value ?? "");
          const safeText =
            typeof value === "string" && /^[\t\r\n ]*[=+\-@]/.test(text)
              ? "'" + text
              : text;
          return '"' + safeText.replace(/"/g, '""') + '"';
        })
        .join(","),
    )
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: "sales-" + periodLabel + ".csv",
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  toast(filtered.length + " records exported", "ok");
}
window.exportSalesReport = exportSalesReport;

/** Payment method chip selector */
function histSetPay(method) {
  window._histPayFilter = method;
  document.querySelectorAll(".hist-pay-chip").forEach((b) => {
    b.classList.toggle("active", b.dataset.pay === method);
  });
  renderHistoryPage();
}
window.histSetPay = histSetPay;

function collapseHistDay() {
  historyBack();
}
window.collapseHistDay = collapseHistDay;

function toggleHistDay(safeId) {
  expandHistDay(safeId);
}
window.toggleHistDay = toggleHistDay;

// ══════════════════════════════════════════════════════════════════
// SALE DETAIL SHEET
// ══════════════════════════════════════════════════════════════════

function updateSaleEditTenderFields() {
  const payment = document.getElementById("sds-edit-payment");
  const isSplit = Boolean(payment?.disabled);
  const holderField = document.getElementById(
    "sds-edit-deposit-holder-field",
  );
  const splitNote = document.getElementById("sds-edit-split-note");
  if (holderField)
    holderField.hidden = isSplit || payment?.value !== "customer_deposit";
  if (splitNote) splitNote.hidden = !isSplit;
}
window.updateSaleEditTenderFields = updateSaleEditTenderFields;

function _scaleSalePaymentBreakdown(breakdown, revenue) {
  if (!Array.isArray(breakdown) || !breakdown.length) return null;
  const targetCents = Math.round(Number(revenue) * 100);
  const tenders = breakdown
    .map((tender, index) => ({
      tender,
      index,
      cents: Math.round(Number(tender?.amount) * 100),
    }))
    .filter(
      ({ tender, cents }) =>
        tender &&
        typeof tender.method === "string" &&
        Number.isSafeInteger(cents) &&
        cents > 0,
    );
  const originalCents = tenders.reduce((total, tender) => total + tender.cents, 0);
  if (
    !Number.isSafeInteger(targetCents) ||
    targetCents <= 0 ||
    !Number.isSafeInteger(originalCents) ||
    originalCents <= 0
  )
    return null;
  const allocations = tenders.map((tender) => {
    const exact = (targetCents * tender.cents) / originalCents;
    return {
      ...tender,
      cents: Math.floor(exact),
      remainder: exact - Math.floor(exact),
    };
  });
  let remaining =
    targetCents - allocations.reduce((total, tender) => total + tender.cents, 0);
  allocations
    .slice()
    .sort(
      (a, b) =>
        b.remainder - a.remainder || a.index - b.index,
    )
    .slice(0, remaining)
    .forEach((tender) => {
      allocations.find((entry) => entry.index === tender.index).cents += 1;
    });
  return allocations
    .filter((tender) => tender.cents > 0)
    .map(({ tender, cents }) => ({
      ...tender,
      method: String(tender.method).toLowerCase(),
      amount: cents / 100,
    }));
}

async function _validateSalePaymentBreakdown(breakdown, currentSale) {
  const groups = new Map();
  for (const tender of breakdown || []) {
    const method = String(tender.method || "").toLowerCase();
    if (!["customer_deposit", "voucher"].includes(method)) continue;
    const party =
      method === "customer_deposit"
        ? String(
            tender.party ||
              tender.holder ||
              currentSale.customerDepositHolder ||
              "",
          ).trim()
        : "";
    const key = method + "::" + _normalizeDepositHolder(party);
    groups.set(key, {
      method,
      party,
      amount:
        Number(groups.get(key)?.amount || 0) + Number(tender.amount || 0),
    });
  }
  for (const tender of groups.values()) {
    if (
      !(await _validateLedgerTender(
        tender.method,
        tender.amount,
        currentSale,
        tender.party,
      ))
    )
      return false;
  }
  return true;
}

async function openSaleDetail(saleId) {
  const sale = await dbGet("sales", saleId);
  if (!sale) {
    toast("Sale not found", "err");
    return;
  }
  const linkedItem =
    sale.itemId == null ? null : await dbGet("items", sale.itemId);

  document.getElementById("sds-id").value = saleId;

  // Populate view
  const qty = _saleQuantity(sale);
  const price = _saleUnitPrice(sale);
  const buy = _saleBuyPrice(sale);
  const hasProfit =
    buy != null && sale.profit != null && Number.isFinite(Number(sale.profit));
  const profit = hasProfit ? Number(sale.profit) : null;
  const dateStr = sale.date
    ? new Date(sale.date).toLocaleString("en-GB", {
        timeZone: "Africa/Nairobi",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : sale.businessDate || "—";

  document.getElementById("sds-name").textContent = sale.itemName || "—";
  document.getElementById("sds-code").textContent = sale.itemCode || "";
  document.getElementById("sds-qty").textContent = fmtN(qty);
  document.getElementById("sds-price").textContent = fmt(price);
  document.getElementById("sds-revenue").textContent = fmt(qty * price);
  const profEl = document.getElementById("sds-profit");
  profEl.textContent = hasProfit
    ? (profit >= 0 ? "+" : "") + fmt(profit)
    : "N/A - cost unknown";
  profEl.style.color = hasProfit
    ? profit >= 0
      ? "var(--green)"
      : "var(--red)"
    : "var(--muted)";
  document.getElementById("sds-date").textContent = dateStr;

  const pm = (
    Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length > 1
      ? "split"
      : sale.paymentMethod || "cash"
  ).toUpperCase();
  const pmBadge = document.getElementById("sds-payment-badge");
  pmBadge.textContent = pm;
  pmBadge.className =
    "sds-item-badge sds-pm-" + (sale.paymentMethod || "cash").toLowerCase();

  // Pre-fill edit form
  document.getElementById("sds-edit-qty").value = qty;
  document.getElementById("sds-edit-price").value = price;
  const pmSel = document.getElementById("sds-edit-payment");
  const savedTenders = Array.isArray(sale.paymentBreakdown)
    ? sale.paymentBreakdown.filter(
        (tender) => tender && Number(tender.amount) > 0,
      )
    : [];
  const isSplitTender = savedTenders.length > 1;
  const hasLegacyVoucher =
    sale.paymentMethod === "voucher" ||
    savedTenders.some((tender) => tender.method === "voucher");
  if (pmSel) {
    const legacyVoucherOption = pmSel.querySelector(
      'option[value="voucher"]',
    );
    if (legacyVoucherOption)
      legacyVoucherOption.hidden = !hasLegacyVoucher;
    pmSel.disabled = isSplitTender;
    pmSel.value =
      isSplitTender && sale.paymentMethod === "split"
        ? savedTenders[0].method
        : sale.paymentMethod || savedTenders[0]?.method || "cash";
  }
  const depositTender = savedTenders.find(
    (tender) => tender.method === "customer_deposit",
  );
  const depositHolderInput = document.getElementById(
    "sds-edit-deposit-holder",
  );
  if (depositHolderInput)
    depositHolderInput.value =
      sale.customerDepositHolder ||
      depositTender?.party ||
      depositTender?.holder ||
      "";
  updateSaleEditTenderFields();

  const isCancelled = _saleIsCancelled(sale);
  const canMutate = !isCancelled && canMutateSale(sale);
  const canEdit = !isCancelled && _canEditSale(currentUser, canMutate);
  const editButton = document.getElementById("sds-edit-btn");
  const deleteButton = document.getElementById("sds-delete-btn");
  const addButton = document.getElementById("sds-add-btn");
  if (editButton) {
    editButton.style.display = "flex";
    editButton.disabled = !canEdit;
    editButton.style.opacity = canEdit ? "1" : "0.5";
    editButton.style.cursor = canEdit ? "pointer" : "not-allowed";
    editButton.title = canEdit
      ? "Edit this sale"
      : isCancelled
        ? "Cancelled sales cannot be edited"
        : "Only Onchari can edit sales outside the open business day";
  }
  if (deleteButton) {
    deleteButton.style.display = "flex";
    deleteButton.disabled = !canMutate;
    deleteButton.style.opacity = canMutate ? "1" : "0.5";
    deleteButton.style.cursor = canMutate ? "pointer" : "not-allowed";
    deleteButton.title = canMutate
      ? "Delete or void this sale"
      : isCancelled
        ? "This sale is already cancelled"
        : "Deletion is restricted until the business day is open and an authorized account is signed in";
  }
  if (addButton) {
    addButton.style.display = "flex";
    addButton.disabled = isCancelled || !!linkedItem;
    addButton.title = isCancelled
      ? "Cancelled sales cannot be added to inventory"
      : linkedItem
      ? "This sale is already linked to inventory"
      : "Add this sale to inventory";
  }

  // Reset to view mode
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-view").style.display = "block";
  document.getElementById("sds-actions").style.display = "flex";

  document.getElementById("sale-detail-sheet").classList.add("open");
}
window.openSaleDetail = openSaleDetail;

function closeSaleDetailSheet() {
  const sheet = document.getElementById("sale-detail-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeSaleDetailSheet = closeSaleDetailSheet;

function _isOnchari(user) {
  return user?.username === "onchari";
}

function _canEditSale(user, canMutateOpenSale) {
  return Boolean(canMutateOpenSale || _isOnchari(user));
}

function _onchariSaleBusinessDay(sale, user, businessDays) {
  if (!_isOnchari(user) || !Array.isArray(businessDays)) return null;
  const saleDate = _historySaleDate(sale);
  if (!saleDate) return null;
  return (
    businessDays.find(
      (day) => (day?.businessDate || day?.business_date) === saleDate,
    ) || null
  );
}

async function _getOnchariSaleBusinessDay(sale) {
  if (!_isOnchari(currentUser)) return null;
  if (!_historySaleDate(sale)) return null;
  return _onchariSaleBusinessDay(
    sale,
    currentUser,
    await dbAll("business_days"),
  );
}

async function _updatedBusinessDaySalesSummary(businessDay, updatedSale) {
  const businessDate =
    businessDay.businessDate || businessDay.business_date;
  const sales = (await dbAll("sales"))
    .filter((sale) => _historySaleDate(sale) === businessDate)
    .map((sale) =>
      String(sale.id) === String(updatedSale.id) ? updatedSale : sale,
    );
  const totals = _businessDaySalesTotals(sales);
  return {
    ...businessDay,
    salesCount: sales.length,
    revenue: totals.revenue,
    profit: totals.profit,
    itemsSold: totals.itemsSold,
    unknownRevenueCount: totals.unknownRevenue,
    unknownProfitCount: totals.unknownProfit,
    updatedAt: new Date().toISOString(),
  };
}

async function toggleSaleEditForm() {
  const saleId = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(saleId) || saleId <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const form = document.getElementById("sds-edit-form");
  const view = document.getElementById("sds-view");
  const acts = document.getElementById("sds-actions");
  const showing = form.style.display !== "none";
  if (!showing) {
    try {
      const sale = await dbGet("sales", saleId);
      if (!sale) {
        toast("Sale not found", "err");
        return;
      }
      if (!_canEditSale(currentUser, canMutateSale(sale))) {
        toast(
          "Only Onchari can edit sales outside the open business day",
          "err",
        );
        return;
      }
    } catch (error) {
      console.error("[toggleSaleEditForm]", error);
      toast(
        "Sale edit permission could not be checked: " +
          (error.message || "Unknown error"),
        "err",
      );
      return;
    }
  }
  form.style.display = showing ? "none" : "block";
  view.style.display = "block";
  // Hide action buttons while editing to reduce clutter
  if (!showing) acts.style.display = "none";
  else acts.style.display = "flex";
}
window.toggleSaleEditForm = toggleSaleEditForm;

function discardSaleEdit() {
  document.getElementById("sds-edit-form").style.display = "none";
  document.getElementById("sds-actions").style.display = "flex";
}
window.discardSaleEdit = discardSaleEdit;
function adjEditedSaleQty(delta) {
  const input = document.getElementById("sds-edit-qty");
  if (!input) return;
  const current = parseInt(input.value, 10) || 1;
  input.value = String(Math.max(1, Math.min(999999, current + delta)));
}
window.adjEditedSaleQty = adjEditedSaleQty;

async function saveSaleEdit() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  try {
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    if (_saleIsCancelled(sale)) {
      toast("Cancelled sales cannot be edited.", "err");
      return;
    }
    const lockId = sale.itemId == null ? "unlinked:" + id : sale.itemId;
    await withSaleLock(lockId, () => _saveSaleEditUnlocked(id));
  } catch (error) {
    console.error("[saveSaleEdit]", error);
    toast("Sale update failed: " + (error.message || "Unknown error"), "err");
  }
}

async function _saveSaleEditUnlocked(id) {
  try {
    if (
      !currentUser ||
      (!_isOnchari(currentUser) &&
        !["super", "user"].includes(currentUser.role))
    ) {
      toast("You do not have permission to edit sales", "err");
      return;
    }
    const qtyInput = document.getElementById("sds-edit-qty").value;
    const priceInput = document.getElementById("sds-edit-price").value;
    const qty = Number(qtyInput);
    const price = Number(priceInput);
    const selectedPm =
      document.getElementById("sds-edit-payment").value || "cash";
    if (!Number.isInteger(id) || id <= 0) {
      toast("Sale record not found", "err");
      return;
    }
    if (!Number.isInteger(qty) || qty < 1 || qty > 999999) {
      toast("Quantity must be a whole number from 1 to 999,999", "err");
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      toast("Price must be greater than zero", "err");
      return;
    }
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    const isSplitTender =
      Array.isArray(sale.paymentBreakdown) && sale.paymentBreakdown.length > 1;
    const pm = isSplitTender
      ? sale.paymentMethod || "split"
      : selectedPm;
    if (
      !isSplitTender &&
      ![
        "cash",
        "mpesa",
        "till",
        "credit",
        "customer_deposit",
        "voucher",
      ].includes(pm)
    ) {
      toast("Invalid payment method", "err");
      return;
    }
    const canEditOpenSale = canMutateSale(sale);
    if (!_canEditSale(currentUser, canEditOpenSale)) {
      toast(
        "Only Onchari can edit sales outside the open business day",
        "err",
      );
      return;
    }
    const businessDay = _isOnchari(currentUser)
      ? await _getOnchariSaleBusinessDay(sale)
      : null;

    let item = sale.itemId == null ? null : await dbGet("items", sale.itemId);
    if (item?.status === "merged") {
      if (typeof window.resolveMergedInventoryItem !== "function")
        throw new Error("The current mother for this sale is unavailable.");
      item = await window.resolveMergedInventoryItem(item);
    }
    const saleSize = sale.itemSize || sale.size;
    const size =
      item?.isShoe && saleSize
        ? (await getShoeSizes(item.code)).find(
            (record) => String(record.size) === String(saleSize),
          )
        : null;
    const buy =
      _saleBuyPrice(sale) ??
      _firstSalePrice(size?.buyPrice, item?.buyPrice, item?.buy);
    const minimumPrice =
      _firstSalePrice(size?.sellPriceMin, item?.sellPriceMin) || 0;
    if (minimumPrice > 0 && price < minimumPrice) {
      toast("Price cannot be below the minimum sale price", "err");
      return;
    }
    if (buy != null && price <= buy) {
      toast("Price must be greater than the buy price", "err");
      return;
    }
    const revenue = qty * price;
    const profit = buy == null ? null : qty * (price - buy);
    const cost = buy == null ? null : qty * buy;
    if (
      !Number.isFinite(revenue) ||
      (cost != null && !Number.isFinite(cost)) ||
      (profit != null && !Number.isFinite(profit))
    ) {
      toast("Sale totals are too large to record", "err");
      return;
    }
    const depositHolder = String(
      document.getElementById("sds-edit-deposit-holder")?.value || "",
    ).trim();
    let scaledBreakdown = null;
    if (isSplitTender) {
      scaledBreakdown = _scaleSalePaymentBreakdown(
        sale.paymentBreakdown,
        revenue,
      );
      if (!scaledBreakdown) {
        toast("The split payment amounts could not be recalculated", "err");
        return;
      }
      scaledBreakdown = scaledBreakdown.map((tender) =>
        tender.method === "customer_deposit" &&
        !tender.party &&
        !tender.holder &&
        sale.customerDepositHolder
          ? { ...tender, party: sale.customerDepositHolder }
          : tender,
      );
      if (!(await _validateSalePaymentBreakdown(scaledBreakdown, sale)))
        return;
    } else {
      if (pm === "customer_deposit" && !depositHolder) {
        toast("Enter the customer deposit holder", "err");
        return;
      }
      if (
        !(await _validateLedgerTender(
          pm,
          revenue,
          sale,
          depositHolder,
        ))
      )
        return;
    }

    const oldQty = _saleQuantity(sale);
    if (!Number.isInteger(oldQty) || oldQty < 1 || oldQty > 999999) {
      toast("The original sale quantity is invalid; it cannot be edited", "err");
      return;
    }
    const stockDelta = oldQty - qty;
    if (stockDelta !== 0 && item?.isShoe && !size) {
      toast("The original shoe size could not be found", "err");
      return;
    }
    const saleRecordOnly =
      sale.isRecord == null
        ? isStockRecordOnly(item, size)
        : Boolean(sale.isRecord);
    if (stockDelta < 0 && item && !saleRecordOnly) {
      const available = size
        ? await readableStockQty({ ...size, isRecord: false }, size.id)
        : await readableStockQty(item);
      if (-stockDelta > available) {
        toast("Not enough stock for the increased sale quantity", "err");
        return;
      }
    }
    if (stockDelta !== 0 && item && !saleRecordOnly) {
      if (size) {
        size.qty = Math.max(0, Number(size.qty || 0) + stockDelta);
        size.qtyCache = Number(size.qty);
        size.updatedAt = new Date().toISOString();
        const allSizes = await getShoeSizes(item.code);
        item.qty = allSizes.reduce(
          (total, record) =>
            total +
            (isStockRecordOnly(item, record) ? 0 : Number(record.qty || 0)),
          0,
        );
      } else {
        item.qty = Math.max(0, Number(item.qty || 0) + stockDelta);
      }
      item.qtyCache = Number(item.qty || 0);
      item.updatedAt = new Date().toISOString();
    }

    const monitorRows = sale.offStock && db.objectStoreNames.contains("wishlist")
      ? (await dbAll("wishlist"))
          .filter(
            (wish) =>
              wish.source === "sale-monitor" &&
              String(wish.saleId) === String(sale.id),
          )
          .map((wish) => ({
            ...wish,
            qty,
            estimatedCost: buy == null ? null : buy * qty,
            updatedAt: new Date().toISOString(),
          }))
      : [];

    sale.qty = qty;
    sale.buyPrice = buy;
    sale.actualPrice = price;
    sale.sellPrice =
      _firstSalePrice(
        sale.sellPrice,
        size?.sellPrice,
        item?.sellPrice,
        item?.sell,
        sale.priceUsed,
      ) ?? price;
    sale.overridden = price !== sale.sellPrice;
    if (isSplitTender) {
      sale.paymentMethod = "split";
      sale.paymentBreakdown = scaledBreakdown;
      const depositParties = new Set(
        scaledBreakdown
          .filter((tender) => tender.method === "customer_deposit")
          .map((tender) =>
            String(
              tender.party || tender.holder || sale.customerDepositHolder || "",
            ).trim(),
          )
          .filter(Boolean),
      );
      if (depositParties.size === 1)
        sale.customerDepositHolder = Array.from(depositParties)[0];
      else if (!depositParties.size) delete sale.customerDepositHolder;
    } else {
      sale.paymentMethod = pm;
      delete sale.paymentBreakdown;
      if (pm === "customer_deposit")
        sale.customerDepositHolder = depositHolder;
      else delete sale.customerDepositHolder;
    }
    sale.priceUsed = price;
    sale.revenue = revenue;
    sale.profit = profit;
    sale.updatedAt = new Date().toISOString();
    sale.updatedBy = currentUser.username;
    const updatedBusinessDay = businessDay
      ? await _updatedBusinessDaySalesSummary(businessDay, sale)
      : null;
    await persistSaleEditAtomically({
      item,
      shoeSize: size && item && !saleRecordOnly ? size : null,
      sale,
      delta: saleRecordOnly ? 0 : stockDelta,
      actor: currentUser.username,
      monitorRows,
      businessDay: updatedBusinessDay,
      editEventId: sale.updatedAt,
    });
    closeSaleDetailSheet();
    toast("Sale updated", "ok");
    await refreshSalesAfterSave(!!updatedBusinessDay);
  } catch (error) {
    console.error("[_saveSaleEditUnlocked]", error);
    toast("Sale update failed: " + (error.message || "Unknown error"), "err");
  }
}
window.saveSaleEdit = saveSaleEdit;

async function deleteSaleFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  await voidSale(id);
}
window.deleteSaleFromDetail = deleteSaleFromDetail;

async function saleAddToInventoryFromDetail() {
  const id = Number(document.getElementById("sds-id")?.value);
  if (!Number.isInteger(id) || id <= 0) {
    toast("Sale record not found", "err");
    return;
  }
  const button = document.getElementById("sds-add-btn");
  if (button) button.disabled = true;
  try {
    const sale = await dbGet("sales", id);
    if (!sale) {
      toast("Sale not found", "err");
      return;
    }
    if (sale.itemId != null && (await dbGet("items", sale.itemId))) {
      toast("This sale is already linked to inventory", "");
      return;
    }
    const buy = _saleBuyPrice(sale);
    const matchType = types.find(
      (type) => type.name === sale.itemType && isCategoryActive(type),
    );
    const useType = matchType
      ? sale.itemType
      : types.find(
          (type) => type.name === "General" && isCategoryActive(type),
        )
        ? "General"
        : "";

    closeSaleDetailSheet();
    showPage("add");
    await new Promise((resolve) => setTimeout(resolve, 100));
    setAddFormType(useType, { skipTypeChange: false });
    await new Promise((resolve) => setTimeout(resolve, 80));
    const el = (fieldId) => document.getElementById(fieldId);
    if (el("f-code")) el("f-code").value = sale.itemCode || "";
    if (el("f-name")) el("f-name").value = sale.itemName || "";
    if (el("f-qty")) el("f-qty").value = _saleQuantity(sale);
    if (el("f-buy")) el("f-buy").value = buy == null ? "" : buy;
    if (el("f-sell")) el("f-sell").value = _saleUnitPrice(sale) || "";
    updateProfitPreview();
    setItemMode(false);
    toast("Pre-filled from sale — save to link across system", "");
  } catch (error) {
    console.error("[saleAddToInventoryFromDetail]", error);
    try {
      showPage("history");
      await openSaleDetail(id);
    } catch (restoreError) {
      console.error("[saleAddToInventoryFromDetail] could not restore detail", restoreError);
    }
    toast(
      "Could not open the inventory form. Sale details are preserved; retry the action.",
      "err",
    );
  } finally {
    if (button?.isConnected) button.disabled = false;
  }
}
window.saleAddToInventoryFromDetail = saleAddToInventoryFromDetail;

async function openSellShoeModal(itemId, size) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    if (item.archived) {
      toast("This item is archived and cannot be sold. Restore it from Duplicate review first.", "err");
      return;
    }
    const sizes = await getShoeSizes(item.code);
    const sizeRec = sizes.find((entry) => String(entry.size) === String(size));
    const availableQty = sizeRec
      ? await readableStockQty(sizeRec, sizeRec.id)
      : 0;
    const recordOnly = isStockRecordOnly(item, sizeRec);
    if (!sizeRec || (!recordOnly && availableQty <= 0)) {
      toast("Size " + size + " is out of stock", "err");
      return;
    }
    openQuickSell(item, "", sizeRec, availableQty);
  } catch (error) {
    console.error("[openSellShoeModal]", error);
    toast("Could not open sale form: " + (error.message || "Unknown error"), "err");
  }
}
window.openSellShoeModal = openSellShoeModal;

window.showSalesTab = showSalesTab;
window.openSellShoeModal = openSellShoeModal;
window.deleteSale = deleteSale;
