/* ===== item-form.js ===== */
const CODE_MAX_QTY = 9999;
let _shoeCollectionRestockItemId = null;

function parsePriceInput(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const parsed = Number(raw.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : NaN;
}

// ===== SAVE ITEM =====
function resetInventoryListForNewItem() {
  activeTypeFilter = "all";
  activeTrackingFilter = "all";
  const search = UI.el("search");
  if (search) search.value = "";
  const clearSearch = UI.el("search-clear");
  if (clearSearch) clearSearch.style.display = "none";
}

function readProductNotes() {
  const notes = String(UI.el("f-notes")?.value || "").trim();
  if (notes.length > 150) {
    Validate.fail("Product notes must be 150 characters or fewer", "f-notes");
    return null;
  }
  const wordCount = notes ? notes.split(/\s+/).length : 0;
  if (wordCount > 20) {
    Validate.fail("Product notes must be 20 words or fewer", "f-notes");
    return null;
  }
  return notes;
}

async function saveItem(addNew = false) {
  _overlay.show("Saving...");
  try {
    const keepAdding = addNew && !_wishStockingFromId;
    for (const field of document.querySelectorAll(
      '#page-add input[type="number"]',
    )) {
      if (field.validity.badInput)
        return Validate.fail("Enter numbers only", field.id);
    }
    // Use hidden input; fall back to JS variable if input got cleared unexpectedly
    const editIdRaw =
      UI.el("edit-id")?.value || (_editingItemId ? String(_editingItemId) : "");

    // SHOE SIZE EDIT
    // SHOE SIZE RESTOCK - adds qty to existing, never replaces
    if (editIdRaw && editIdRaw.startsWith("shoe_restock_")) {
      const parts = editIdRaw.replace("shoe_restock_", "").split("_");
      const itemId = parseInt(parts[0]);
      const size = parseInt(parts[1]);
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec =
        findShoeSizeRecord(allSz, size) ||
        (item
          ? {
              itemId: item.id,
              itemCode: item.code,
              size,
              codeSize: item.code + "_" + size,
              buyPrice: item.buyPrice || item.buy || 0,
              sellPrice: item.sellPrice || item.sell || 0,
              qty: 0,
              createdAt: new Date().toISOString(),
            }
          : null);
      if (!item || !sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      const addQty = parseInt(UI.el("f-qty")?.value);
      if (isNaN(addQty) || addQty <= 0) {
        toast("Warning: Enter quantity to add", "err");
        return;
      }
      const buy = parsePriceInput(UI.el("f-buy")?.value);
      const sell = parsePriceInput(UI.el("f-sell")?.value);
      const nextBuy = !isNaN(buy)
        ? buy
        : sizeRec.buyPrice || item?.buyPrice || item?.buy || 0;
      const nextSell = !isNaN(sell)
        ? sell
        : sizeRec.sellPrice || item?.sellPrice || item?.sell || 0;
      if (!Validate.price(nextBuy, nextSell, "f-buy", "f-sell")) return;
      const newQty = (sizeRec.qty || 0) + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      sizeRec.qty = newQty;
      sizeRec.buyPrice = nextBuy;
      sizeRec.sellPrice = nextSell;
      sizeRec.profit = nextSell - nextBuy;
      const mutationAt = new Date().toISOString();
      sizeRec.updatedAt = mutationAt;
      item.qty =
        allSz.reduce(
          (total, record) =>
            total +
            Number(
              record.id === sizeRec.id ? sizeRec.qty : record.qty || 0,
            ),
          0,
        ) + (allSz.some((record) => record.id === sizeRec.id) ? 0 : sizeRec.qty);
      item.buyPrice = nextBuy;
      item.sellPrice = nextSell;
      item.profit = nextSell - nextBuy;
      item.updatedAt = mutationAt;
      item.updatedBy = currentUser ? currentUser.username : "system";
      await persistFootwearMutationAtomically({
        item,
        sizes: [sizeRec],
        stockDeltas: [
          {
            codeSize: sizeRec.codeSize,
            delta: addQty,
            reason: "receive",
            refId: `restock:${item.id}:${sizeRec.id}:${mutationAt}`,
          },
        ],
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncShoeSize(sizeRec);
      fbSyncItem(item);
      await recordStockInvestment(
        item || sizeRec,
        addQty * nextBuy,
        addQty,
        "Shoe restock",
      );
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      toast("\U0001f4e6 Size " + size + ": +" + addQty + " to " + newQty, "ok");
      showPage("list");
      return;
    }

    if (editIdRaw && editIdRaw.startsWith("shoe_edit_")) {
      const notes = readProductNotes();
      if (notes === null) return;
      const parts = editIdRaw.replace("shoe_edit_", "").split("_");
      const itemId = parseInt(parts[0]);
      const size = parseInt(parts[1]);
      const item = await dbGet("items", itemId);
      const allSz = await getShoeSizes(item ? item.code : "");
      const sizeRec =
        findShoeSizeRecord(allSz, size) ||
        (item
          ? {
              itemId: item.id,
              itemCode: item.code,
              size,
              codeSize: item.code + "_" + size,
              buyPrice: item.buyPrice || item.buy || 0,
              sellPrice: item.sellPrice || item.sell || 0,
              qty: 0,
              createdAt: new Date().toISOString(),
            }
          : null);
      if (!item || !sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      const qty = parseInt(UI.el("f-qty")?.value);
      const previousQty = Number(sizeRec.qty || 0);
      const buy =
        parsePriceInput(UI.el("f-buy")?.value) || sizeRec.buyPrice || 0;
      const sell =
        parsePriceInput(UI.el("f-sell")?.value) || sizeRec.sellPrice || 0;
      if (isNaN(qty) || qty < 0)
        return Validate.fail("Enter a valid quantity (0 or more)", "f-qty");
      if (!Validate.price(buy, sell, "f-buy", "f-sell")) return;
      sizeRec.qty = qty;
      sizeRec.buyPrice = buy;
      sizeRec.sellPrice = sell;
      sizeRec.profit = sell - buy;
      const mutationAt = new Date().toISOString();
      sizeRec.updatedAt = mutationAt;
      item.qty =
        allSz.reduce(
          (total, record) =>
            total +
            Number(
              record.id === sizeRec.id ? sizeRec.qty : record.qty || 0,
            ),
          0,
        ) + (allSz.some((record) => record.id === sizeRec.id) ? 0 : sizeRec.qty);
      item.buyPrice = buy;
      item.sellPrice = sell;
      item.notes = notes;
      item.updatedAt = mutationAt;
      item.updatedBy = currentUser ? currentUser.username : "system";
      await persistFootwearMutationAtomically({
        item,
        sizes: [sizeRec],
        stockDeltas:
          qty !== previousQty
            ? [
                {
                  codeSize: sizeRec.codeSize,
                  delta: qty - previousQty,
                  reason: "adjust",
                  refId: `edit:${item.id}:${sizeRec.id}:${mutationAt}`,
                },
              ]
            : [],
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncShoeSize(sizeRec);
      fbSyncItem(item);
      ["f-code", "f-name", "f-size"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = false;
          el.style.opacity = "";
          el.style.cursor = "";
        }
      });
      setAddTypeLocked(false);
      setRestockBanner(false);
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      toast("Size " + size + " updated - " + qty + " pcs - " + fmt(sell), "ok");
      showPage("list");
      return;
    }

    // RESTOCK MODE
    if (editIdRaw && editIdRaw.startsWith("restock_")) {
      const existing = await dbGet(
        "items",
        parseInt(editIdRaw.replace("restock_", "")),
      );
      if (!existing) {
        toast("Warning: Item not found", "err");
        exitRestockMode();
        return;
      }
      const qtyEl = UI.el("f-qty");
      const addQty = parseInt(qtyEl ? qtyEl.value.trim() : "0");
      if (!addQty || addQty <= 0) {
        toast("Warning: Enter quantity to add", "err");
        if (qtyEl) qtyEl.focus();
        return;
      }
      if (
        addQty > CODE_MAX_QTY &&
        !confirm("Adding " + addQty + " units - confirm?")
      )
        return;
      const newQty = existing.qty + addQty;
      if (newQty > 999999) {
        toast("Warning: Exceeds max 999,999", "err");
        return;
      }
      existing.qty = newQty;
      existing.updatedAt = new Date().toISOString();
      await dbPut("items", existing);
      await appendStockMove({
        itemId: existing.id,
        delta: addQty,
        reason: "receive",
        refId: `restock:${existing.id}:${existing.updatedAt}`,
        actor: currentUser ? currentUser.username : "system",
      });
      fbSyncItem(existing);
      const actualBuy =
        _purchaseProcessing?.wishId === _wishStockingFromId
          ? _purchaseProcessing.unitBuy
          : existing.buyPrice || existing.buy || 0;
      await recordStockInvestment(
        existing,
        addQty * actualBuy,
        addQty,
        "Restock",
      );
      if (_wishStockingFromId) {
        await markWishlistStockedById(
          _wishStockingFromId,
          existing.id,
          addQty,
          actualBuy,
        );
        _wishStockingFromId = null;
        _purchaseProcessing = null;
      }
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      exitRestockMode();
      toast(
        "\U0001f4e6 " + existing.code + ": +" + addQty + " to " + newQty,
        "ok",
      );
      return;
    }

    // COMMON FIELDS
    const type = UI.el("f-type")?.value || "";
    const code = sanitiseCode(UI.el("f-code")?.value || "");
    const name = (UI.el("f-name")?.value || "").trim().replace(/[ \t]+/g, " ");
    const editIdNumber = /^\d+$/.test(editIdRaw) ? Number(editIdRaw) : null;
    const originalForEdit = editIdNumber
      ? await dbGet("items", editIdNumber)
      : null;
    if (editIdNumber && !originalForEdit) {
      toast("Warning: Item not found", "err");
      return;
    }
    const isIncompleteEdit = !!originalForEdit?.incomplete;
    if (!name) {
      return Validate.fail("Enter item name", "f-name");
    }
    if (!isIncompleteEdit && !type.trim()) {
      return Validate.fail("Select a category", "f-type");
    }
    if (
      !isIncompleteEdit &&
      !editIdNumber &&
      !types.some(
        (category) => category.name === type && isCategoryActive(category),
      )
    ) {
      return Validate.fail("Select an active category", "f-type");
    }
    if (!code && !isIncompleteEdit) {
      toast("Warning: Enter item code", "err");
      return;
    }
    if (code && (!editIdRaw || isIncompleteEdit)) {
      const codeMatches = await findCodeMatchesForSave(code);
      const existingCode = codeMatches.find(
        (i) => i.code === code && Number(i.id) !== editIdNumber,
      );
      // Footwear: same code is OK when adding/updating sizes on an existing shoe SKU
      const addingShoeSizes =
        existingCode && isFootwearType(type) && existingCode.isShoe;
      if (existingCode && !addingShoeSizes) {
        showCodeDropdown(codeMatches, code);
        toast(
          "Warning: Item code already exists - select it from the dropdown",
          "err",
        );
        UI.el("f-code")?.focus();
        return;
      }
    }

    // Determine Record Only mode early — affects both shoe and standard paths
    const isRecord = !!_addFormIsRecord;
    const notes = readProductNotes();
    if (notes === null) return;

    // Footwear stock is stored on the selected shoe sizes.
    if (isFootwearType(type) && !editIdRaw && !isRecord) {
      const savedCount = await saveShoeItems(code, name, type);
      if (!savedCount) return;
      if (_wishStockingFromId) {
        const stocked = (await dbAll("items")).find((i) => i.code === code);
        if (stocked)
          await markWishlistStockedById(_wishStockingFromId, stocked.id);
        _wishStockingFromId = null;
      }
      clearForm();
      clearAddFormPhoto();
      resetInventoryListForNewItem();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      await renderWishlistPage();
      await renderStockMonitorSummary();
      if (keepAdding) {
        toast("" + savedCount + " shoe size(s) saved. Add another item.", "ok");
      } else {
        showPage("list");
        toast("" + savedCount + " shoe size(s) saved!", "ok");
      }
      return;
    }

    // STANDARD ADD / EDIT
    const size = UI.el("f-size")?.value.trim() || "";
    const qtyRaw = isRecord ? "0" : UI.el("f-qty")?.value || "";
    const qty = qtyRaw === "" ? 0 : Number(qtyRaw);
    const unit = isRecord ? "" : UI.el("f-unit")?.value || "";
    const buyRaw = UI.el("f-buy")?.value || "";
    const sellRaw = UI.el("f-sell")?.value || "";
    const sellMinRaw = UI.el("f-sell-min")?.value || "";
    const buy = buyRaw === "" ? 0 : parsePriceInput(buyRaw);
    const sell = sellRaw === "" ? 0 : parsePriceInput(sellRaw);
    const sellPriceMin = sellMinRaw === "" ? 0 : parsePriceInput(sellMinRaw);
    if (!isRecord && qtyRaw === "")
      return Validate.fail("Enter quantity", "f-qty");
    if (
      !isRecord &&
      !getActiveUnits().some((activeUnit) => activeUnit.abbr === unit)
    )
      return Validate.fail("Activate a unit in Settings", "f-unit");
    if (
      !isRecord &&
      qtyRaw !== "" &&
      (!Number.isFinite(qty) || !Number.isInteger(qty))
    )
      return Validate.fail("Enter a whole-number quantity", "f-qty");
    if (!isRecord && qty < 0)
      return Validate.fail("Quantity cannot be negative", "f-qty");
    if (!isRecord && qty > 999999)
      return Validate.fail("Quantity exceeds maximum (999,999)", "f-qty");
    if (
      !isRecord &&
      qty > CODE_MAX_QTY &&
      !confirm("Adding " + qty + " units - confirm?")
    )
      return;
    if (isIncompleteEdit) {
      if (
        !Validate.moneyOptional(
          buyRaw === "" ? null : buy,
          "f-buy",
          "Buy price",
        )
      )
        return;
    } else if (
      !Validate.moneyRequired(
        buyRaw === "" ? null : buy,
        "f-buy",
        "Buy price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellRaw === "" ? null : sell,
        "f-sell",
        "Sell price",
      )
    )
      return;
    if (
      !Validate.moneyOptional(
        sellMinRaw === "" ? null : sellPriceMin,
        "f-sell-min",
        "Minimum sell price",
      )
    )
      return;
    if (sellMinRaw !== "" && sellRaw === "") {
      return Validate.fail(
        "Enter a sell price before setting a minimum sell price",
        "f-sell",
      );
    }
    if (sellRaw !== "" && sell <= buy) {
      return Validate.fail(
        "Sell price must be greater than buy price (" + fmt(buy) + ")",
        "f-sell",
      );
    }
    if (sellPriceMin > 0 && sell > 0 && sellPriceMin >= sell) {
      return Validate.fail(
        "Min sell price must be lower than sell price (" + fmt(sell) + ")",
        "f-sell-min",
      );
    }
    if (sellPriceMin > 0 && buy > 0 && sellPriceMin < buy) {
      if (
        !confirm(
          "Min sell price (" +
            fmt(sellPriceMin) +
            ") is below buy price (" +
            fmt(buy) +
            "). Confirm?",
        )
      )
        return;
    }
    const profit = sell - buy;
    const item = {
      type,
      code,
      name,
      notes,
      variant: size,
      buyPrice: buy,
      sellPrice: sell,
      sellPriceMin: sellPriceMin || undefined,
      profit,
      qty,
      unit: unit || undefined,
      isRecord,
      createdAt: new Date().toISOString(),
    };
    if (editIdRaw) {
      const resolvedId = parseInt(editIdRaw);
      if (!resolvedId || isNaN(resolvedId)) {
        toast("Warning: Cannot save: item ID missing", "err");
        return;
      }
      const original = await dbGet("items", resolvedId);
      const previousQty = Number(original?.qty || 0);
      // Merge: start from original to preserve all fields (isShoe, photo refs, etc)
      // then overwrite only what the form controls
      const saved = Object.assign({}, original || {}, {
        id: resolvedId,
        type,
        code,
        name,
        notes,
        variant: size,
        buyPrice: buy,
        sellPrice: sell,
        sellPriceMin: sellPriceMin || undefined,
        profit,
        qty,
        unit: unit || undefined,
        isRecord,
        createdAt: original
          ? original.createdAt || item.createdAt
          : item.createdAt,
        updatedAt: new Date().toISOString(),
        updatedBy: currentUser ? currentUser.username : "system",
        fbId: original ? original.fbId : undefined,
      });
      saved.dedupKey = _itemNaturalKey(saved);
      if (isIncompleteEdit) {
        const missingFields = [];
        if (!name) missingFields.push("name");
        if (!type.trim()) missingFields.push("category");
        if (!code) {
          missingFields.push("code");
          delete saved.code;
        }
        if (buyRaw.trim() === "" || !Number.isFinite(buy))
          missingFields.push("buyPrice");
        if (sellRaw.trim() === "" || !Number.isFinite(sell))
          missingFields.push("sellPrice");
        if (buyRaw.trim() === "") {
          delete saved.buyPrice;
          delete saved.buy;
        }
        if (sellRaw.trim() === "") {
          delete saved.sellPrice;
          delete saved.sell;
        }
        saved.incomplete = missingFields.length > 0;
        saved.missingFields = missingFields;
        saved.profit =
          missingFields.includes("buyPrice") ||
          missingFields.includes("sellPrice")
            ? null
            : sell - buy;
        if (!saved.fbId) {
          saved.fbId = saved.code
            ? stableItemFbId(saved)
            : "itm_offstock_" + String(saved.id);
        }
      }
      await dbPut("items", saved);
      if (!isRecord && qty !== previousQty) {
        await appendStockMove({
          itemId: saved.id,
          delta: qty - previousQty,
          reason: "adjust",
          refId: `edit:${saved.id}:${saved.updatedAt}`,
          actor: currentUser ? currentUser.username : "system",
        });
      }
      if (_addFormPhotoData) await setItemPhoto(saved.id, _addFormPhotoData);
      fbSyncItem(saved);
      await _backfillSalesForItem(saved); // keep itemId in sync with any code changes
      clearForm();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      try {
        await renderHistoryPage();
      } catch (_) {}
      toast("Item updated!", "ok");
      showPage("list");
    } else {
      // Pre-assign fbId so it's stored in IndexedDB immediately — prevents stale allItems
      const existingItems = await dbAll("items");
      const existingMatch = existingItems.find(
        (existing) => _itemNaturalKey(existing) === _itemNaturalKey(item),
      );
      if (existingMatch) {
        toast(
          "Item already exists with this code" +
            (item.variant ? " and variant" : ""),
          "info",
        );
        clearForm();
        allItems = await dbAll("items");
        await enrichShoeItems(allItems);
        renderList();
        showPage("list");
        return;
      }
      item.dedupKey = _itemNaturalKey(item);
      item.fbId = stableItemFbId(item);
      const newId = await dbAdd("items", item);
      item.id = newId;
      await appendStockMove({
        itemId: newId,
        delta: qty,
        reason: "receive",
        refId: `initial:${newId}`,
        actor: currentUser ? currentUser.username : "system",
      });
      if (_addFormPhotoData) await setItemPhoto(newId, _addFormPhotoData);
      const actualBuy =
        _purchaseProcessing?.wishId === _wishStockingFromId
          ? _purchaseProcessing.unitBuy
          : buy;
      if (_wishStockingFromId) {
        await markWishlistStockedById(
          _wishStockingFromId,
          newId,
          qty,
          actualBuy,
        );
        _wishStockingFromId = null;
        _purchaseProcessing = null;
      } else {
        await markWishlistStockedForItem(item);
      }
      await recordStockInvestment(item, qty * actualBuy, qty, "New stock");
      fbSyncItem(item);
      // Link any existing sales with this code to the new item ID
      const _backfilled = await _backfillSalesForItem(item);
      clearForm();
      clearAddFormPhoto();
      resetInventoryListForNewItem();
      allItems = await dbAll("items");
      await enrichShoeItems(allItems);
      renderList();
      renderDashboard();
      updateHeader();
      scheduleSync();
      if (_backfilled > 0) {
        try {
          await renderHistoryPage();
        } catch (_) {}
      }
      if (keepAdding) {
        toast("Item saved. Add another item.", "ok");
      } else {
        showPage("list");
        showSplash(name, sell, profit);
      }
    }
  } catch (err) {
    if (err.name === "ConstraintError") {
      toast(
        "Warning: Code already exists - select from dropdown to restock",
        "err",
      );
    } else {
      toast("Warning: Save failed: " + (err.message || "Unknown error"), "err");
      console.error("[SAVE]", err);
    }
  } finally {
    _overlay.hide();
  }
}

function clearForm() {
  UI.el("edit-id").value = "";
  _editingItemId = null; // clear JS-side edit tracker
  _lastAddFormType = "";
  // Default to General category; fall back to empty if it doesn't exist
  const _defaultType = types.find(
    (t) => t.name === "General" && isCategoryActive(t),
  )
    ? "General"
    : "";
  setAddFormType(_defaultType, { skipTypeChange: true });
  UI.el("f-code").value = "";
  UI.el("f-name").value = "";
  UI.el("f-notes").value = "";
  UI.el("f-size").value = "";
  UI.el("f-qty").value = "";
  UI.el("f-buy").value = "";
  UI.el("f-sell").value = "";
  const _fSellMin = UI.el("f-sell-min");
  if (_fSellMin) _fSellMin.value = "";
  const pp = UI.el("profit-preview");
  if (pp) pp.style.display = "none";
  setSaveBtnLabel("Save & Add New");
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.textContent = "";
    ml.hidden = true;
  }
  setAddFormSubtitle();

  // Re-enable any locked fields
  ["f-code", "f-name", "f-size", "f-qty", "f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "";
      el.style.cursor = "";
    }
  });
  setAddTypeLocked(false);

  _shoeState.reset();
  _shoeCollectionRestockItemId = null;
  resetShoeUiPanels();
  _addFormWasFootwear = false;
  _addFormIsRecord = true;
  _preloadShoeCode = "";
  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.remove("footwear-add-mode");
  const cascadeWrap = document.getElementById("f-type-cascade");
  if (cascadeWrap) delete cascadeWrap.dataset.footwearMode;
  ["shoe-shared-qty", "shoe-shared-buy", "shoe-shared-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  setRestockBanner(false);
  hideRestockView();
  _wishStockingFromId = null;
  onTypeChange();

  // Apply Record Only after onTypeChange so the default stays in sync.
  setItemMode(true);

  clearCodeMatchSelect();
  hideCodeDropdown();
}

// Code autocomplete helpers use the shared state declared by app.js.

async function findCodeMatchesForSave(code) {
  const clean = sanitiseCode(code);
  if (!clean) return [];
  const source = allItems && allItems.length ? allItems : await dbAll("items");
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  return [...exact, ...startsWith, ...contains, ...nameMatch].slice(0, 10);
}

async function onCodeInput() {
  const raw = UI.el("f-code").value;
  const clean = sanitiseCode(raw);
  UI.el("f-code").value = clean;
  if (!clean) {
    clearCodeMatchSelect();
    hideCodeDropdown();
    return;
  }
  const source = allItems && allItems.length ? allItems : await dbAll("items");

  // De-duplicate by code then search: exact to startsWith to contains
  const seen = new Set();
  const unique = [];
  for (const item of source) {
    if (!item.code || seen.has(item.code)) continue;
    seen.add(item.code);
    unique.push(item);
  }
  const exact = unique.filter((i) => i.code === clean);
  const startsWith = unique.filter(
    (i) => i.code !== clean && i.code.startsWith(clean),
  );
  const contains = unique.filter(
    (i) =>
      i.code !== clean && !i.code.startsWith(clean) && i.code.includes(clean),
  );
  const nameMatch = unique.filter(
    (i) =>
      !seen.has("NAME_" + i.code) &&
      i.name &&
      i.name.toUpperCase().includes(clean) &&
      !exact.includes(i) &&
      !startsWith.includes(i) &&
      !contains.includes(i),
  );
  const matches = [...exact, ...startsWith, ...contains, ...nameMatch].slice(
    0,
    10,
  );

  if (!matches.length) {
    clearCodeMatchSelect("No match");
    hideCodeDropdown();
    return;
  }
  showCodeDropdown(matches, clean);

  const exactMatches = matches.filter((i) => i.code === clean);
  if (
    exactMatches.length === 1 &&
    exactMatches[0].isShoe &&
    isAddFormFootwearContext() &&
    !UI.el("edit-id")?.value
  ) {
    await preloadShoeSizesForAdd(exactMatches[0].code);
  }
}

async function preloadShoeSizesForAdd(code) {
  if (!code || !isAddFormFootwearContext()) return;
  const items = allItems && allItems.length ? allItems : await dbAll("items");
  const product = items.find((i) => i.code === code && i.isShoe);
  if (!product) return;
  if (_preloadShoeCode === code) return;
  _preloadShoeCode = code;
  _shoeState.sizes.clear();
  const records = await getShoeSizes(code);
  if (!records.length) return;

  const { min, max } = getShoeSizeRange();
  records.forEach((sz) => {
    if (sz.size >= min && sz.size <= max) _shoeState.sizes.add(sz.size);
  });
  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}

// ── Restock an existing footwear collection - only missing/out-of-stock
// sizes are selectable. Sizes already carrying stock (qty > 0) are locked.
async function preloadShoeSizesForRestock(code) {
  _shoeState.reset();
  const records = await getShoeSizes(code);
  records
    .filter((r) => (r.qty || 0) > 0)
    .forEach((r) => _shoeState.lockedSizes.add(Number(r.size)));
  renderShoeSizeButtons();
  showShoePricingPanel();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.preloadShoeSizesForRestock = preloadShoeSizesForRestock;

// Entry point: "Restock" button on a footwear collection's stock-list header.
async function openShoeCollectionRestock(code) {
  const items = allItems && allItems.length ? allItems : await dbAll("items");
  const item = items.find((i) => i.code === code && i.isShoe);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  _shoeCollectionRestockItemId = item.id;
  showPage("add");
  setTimeout(async () => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("edit-id").value = "";
    onTypeChange();

    ["f-code", "f-name"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save new sizes");
    const ml = UI.el("form-mode-label");
    if (ml) {
      ml.hidden = false;
      ml.textContent =
        "Restock " + item.code + " - missing & out-of-stock sizes only";
    }
    await preloadShoeSizesForRestock(item.code);
  }, 100);
}
window.openShoeCollectionRestock = openShoeCollectionRestock;

function showCodeDropdown(items, typedCode) {
  const select = document.getElementById("code-match-select");
  if (select) {
    select.onchange = () => selectExistingItemFromDropdown(select.value);
    select.disabled = !items.length;
    select.style.opacity = items.length ? "1" : "0.55";
    select.style.cursor = items.length ? "pointer" : "not-allowed";
    select.innerHTML =
      '<option value="">Match existing code...</option>' +
      items
        .map(
          (item) =>
            '<option value="' +
            item.id +
            '">' +
            escapeHtml(item.code) +
            "</option>",
        )
        .join("");
    hideCodeDropdown();
    return;
  }

  let dd = document.getElementById("code-dropdown");
  if (!dd) {
    dd = document.createElement("div");
    dd.id = "code-dropdown";
    dd.className = "code-dd";
    const cf = UI.el("f-code");
    if (cf) cf.parentNode.appendChild(dd);
  }
  dd.innerHTML = items
    .map((item) => {
      const isExact = item.code === typedCode;
      return `<div class="code-dd-item${isExact ? " code-dd-exact" : ""}" onclick="selectExistingItem(${item.id})">
      <div class="code-dd-code">${escapeHtml(item.code)}</div>
    </div>`;
    })
    .join("");
  dd.style.display = "block";
}

function hideCodeDropdown() {
  const dd = document.getElementById("code-dropdown");
  if (dd) dd.style.display = "none";
}

function clearCodeMatchSelect(label = "Match existing code...") {
  const select = document.getElementById("code-match-select");
  if (!select) return;
  select.innerHTML = '<option value="">' + escapeHtml(label) + "</option>";
  select.value = "";
  select.disabled = true;
  select.style.opacity = "0.55";
  select.style.cursor = "not-allowed";
}

function selectExistingItemFromDropdown(value) {
  const id = parseInt(value);
  if (!id) return;
  selectExistingItem(id);
}

async function selectExistingItem(itemId) {
  try {
    const item = await dbGet("items", itemId);
    if (!item) {
      toast("Warning: Item not found", "err");
      hideCodeDropdown();
      return;
    }
    hideCodeDropdown();

    // If on the Add page: open the item's detail sheet directly
    // This lets the user see, restock, edit or sell without creating a duplicate
    showPage("list");
    setTimeout(async () => {
      await openSheet(itemId);
    }, 80);
  } catch (e) {
    console.error("[selectExistingItem]", e);
    toast("Error: " + e.message, "err");
  }
}

function exitRestockMode() {
  _codeDropdownActive = false;
  clearForm();
}

async function recordStockInvestment(item, amount, qty, sourceLabel) {
  const value = parseFloat(amount) || 0;
  if (value <= 0) return null;
  const entry = {
    type: "stock_purchase",
    amount: value,
    description:
      (sourceLabel || "Stock added") +
      ": " +
      (item.name || item.code || "Item") +
      (qty ? " x " + qty : ""),
    category: "stock",
    itemCode: item.code || "",
    qty: qty || 0,
    date: todayDateStr(),
    createdAt: new Date().toISOString(),
    createdBy: currentUser ? currentUser.username : "system",
    auto: true,
  };
  entry.id = await dbAdd("finances", entry);
  return entry;
}

function cancelEdit() {
  clearForm();
  clearAddFormPhoto();
  showInventoryTab("stock");
}

/* ===== stock.js ===== */
// ===== RENDER LIST =====
async function renderList() {
  allItems = await dbAll("items");
  const search = (UI.el("search")?.value || "").toLowerCase();
  renderTypeChips();

  // Filter — if there's a query, rank by match score; otherwise sort by recency
  const filtered = allItems
    .filter((item) => {
      const matchSearch = !search || _gscScore(item, search) > 0;
      const matchType = itemMatchesTypeFilter(item, activeTypeFilter);
      const matchTracking = itemMatchesTrackingFilter(
        item,
        activeTrackingFilter,
      );
      return matchSearch && matchType && matchTracking;
    })
    .sort((a, b) => {
      if (search) return _gscScore(b, search) - _gscScore(a, search);
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });

  updateHeader();
  const stockListCount = UI.el("stock-list-count");
  if (stockListCount)
    stockListCount.textContent =
      filtered.length + " of " + allItems.length + " items";

  const list = UI.el("item-list");
  if (!list) return;

  if (!filtered.length) {
    list.style.border = "none";
    const hasNoItems =
      allItems.length === 0 &&
      !search &&
      activeTypeFilter === "all" &&
      activeTrackingFilter === "all";
    list.innerHTML = hasNoItems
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
    renderStockMonitorSummary();
    return;
  }

  // Sales index for profit display
  const allSales = await dbAll("sales");
  const salesByItem = {};
  const salesBySize = {}; // for shoe sizes: key = "CODE_size"
  allSales.forEach((s) => {
    if (!salesByItem[s.itemId]) salesByItem[s.itemId] = { qty: 0 };
    salesByItem[s.itemId].qty += s.qty || 1;
    if (s.itemCode && (s.itemSize || s.size)) {
      const k = s.itemCode + "_" + (s.itemSize || s.size);
      if (!salesBySize[k]) salesBySize[k] = 0;
      salesBySize[k] += s.qty || 1;
    }
  });

  // Load all shoe sizes once
  const allSizes = await dbAll("shoe_sizes");
  const ledgerSizeQty = new Map(
    await Promise.all(
      allSizes.map(async (size) => [
        size.id,
        await readableStockQty(size, size.id),
      ]),
    ),
  );
  const ledgerItemQty = new Map(
    await Promise.all(
      filtered.map(async (item) => [item.id, await displayStockQty(item)]),
    ),
  );

  const cards = [];

  // Pre-build sub-category type groups (non-shoe items whose type has a parentId)
  const _typeGroupMap = {};
  const _seenTypeGroups = new Set();
  const _groupedItemIds = new Set();
  for (const _gi of filtered) {
    if (_gi.isShoe) continue;
    const _gtObj = getTypeObj(_gi.type);
    if (_gtObj && _gtObj.parentId) {
      const _gpt = types.find((t) => t.id === _gtObj.parentId);
      if (_gpt) {
        if (!_typeGroupMap[_gpt.id])
          _typeGroupMap[_gpt.id] = { parentType: _gpt, items: [] };
        _typeGroupMap[_gpt.id].items.push(_gi);
        _groupedItemIds.add(_gi.id);
      }
    }
  }

  for (const item of filtered) {
    const t = getTypeObj(item.type);

    if (item.isShoe) {
      // ── SHOE ITEM - one card per SIZE ─────────────────────────────
      const sizes = allSizes
        .filter((s) => s.itemCode === item.code)
        .sort((a, b) => a.size - b.size);

      if (!sizes.length) {
        // Shoe parent with no sizes yet - show placeholder
        cards.push(`
          <div class="item-card item-card-shoe-header" onclick="openSheet(${item.id})">
            <div class="item-top">
              <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
              <div class="item-body">
                <div class="item-code">${escapeHtml(item.code)}</div>
                <div class="item-name">${escapeHtml(item.name || "")}</div>
                <div class="item-tags">
                  <span class="tag tag-cyan">${escapeHtml(item.type)}</span>
                  <span class="tag tag-gray">No sizes added</span>
                </div>
              </div>
            </div>
          </div>`);
        continue;
      }

      // ── Aggregates for the group header ──────────────────────
      const groupTotalPcs = sizes.reduce(
        (s, sz) => s + (ledgerSizeQty.get(sz.id) || 0),
        0,
      );
      const groupSoldPcs = sizes.reduce(
        (s, sz) => s + (salesBySize[item.code + "_" + sz.size] || 0),
        0,
      );
      const groupBuyCost = sizes.reduce(
        (s, sz) =>
          s + (sz.buyPrice || item.buyPrice || item.buy || 0) * (sz.qty || 0),
        0,
      );
      let _grpRevenue = 0;
      allSales
        .filter((s) => s.itemCode === item.code)
        .forEach((s) => {
          _grpRevenue += s.revenue || 0;
        });
      const allOut = sizes.every((sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0);
      const hasOut = sizes.some((sz) => (ledgerSizeQty.get(sz.id) || 0) <= 0);
      const isExpanded =
        (UI.el("search")?.value || "").length > 0 ||
        (_expandedShoeGroups && _expandedShoeGroups.has(item.code));

      cards.push(`
        <div class="shoe-group-header" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${t.color || "#1e3a5f"};">${t.emoji}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(item.code)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <span class="shoe-group-name">${escapeHtml(item.name || "")}</span>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${groupTotalPcs} pcs</span><span>Sold ${groupSoldPcs}</span>
              <span>${fmt(groupBuyCost)}</span><span style="color:var(--accent2);">${fmt(_grpRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <button type="button" class="shoe-group-restock-btn" title="Restock - add missing or out-of-stock sizes"
                    onclick="event.stopPropagation();openShoeCollectionRestock('${escapeHtml(item.code)}')">
              <i class="fa-solid fa-plus"></i>
            </button>
            <span class="tag tag-cyan" style="font-size:10px;">${escapeHtml(item.type)}</span>
            <span style="font-size:16px;color:var(--muted);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        sizes.forEach((sz) => {
          const price = sz.sellPrice || item.sellPrice || 0;
          const buy = sz.buyPrice || item.buyPrice || 0;
          const availableQty = ledgerSizeQty.get(sz.id) || 0;
          const isOut = availableQty <= 0;
          const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
          const stockColor = isOut
            ? "tag-red"
            : isLow
              ? "tag-amber"
              : "tag-green";
          const stockLabel = isOut ? "Out" : availableQty + " pcs";
          const soldQty = salesBySize[item.code + "_" + sz.size] || 0;
          cards.push(`
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" onclick="openShoeSizeCard('${escapeHtml(item.code)}',${sz.size})">
              ${isOut ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="shoe-size-badge ${isOut ? "out" : isLow ? "low" : ""}">${sz.size}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(item.name || item.code)}</div>
                  <div class="item-tags">
                    <span class="tag ${stockColor}">${stockLabel}</span>
                    <span class="tag tag-gray">${soldQty} sold</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent2);">${fmt(price)}</div>
                  <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(buy)}</div>
                </div>
              </div>
            </div>`);
        });
        cards.push('<div style="height:6px;"></div>');
      }
    } else if (item.hasVariants) {
      // ── GENERAL VARIANT ITEM - expandable like footwear ───────────
      const variants = allSizes
        .filter((s) => s.itemCode === item.code)
        .sort((a, b) =>
          String(a.sizeGroup || "").localeCompare(String(b.sizeGroup || "")),
        );

      if (!variants.length) {
        cards.push(`
          <div class="item-card" onclick="openSheet(${item.id})">
            <div class="item-top">
              <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
              <div class="item-body">
                <div class="item-code">${escapeHtml(item.code)}</div>
                <div class="item-name">${escapeHtml(item.name || "")}</div>
                <div class="item-tags">
                  <span class="tag tag-cyan">${escapeHtml(item.type)}</span>
                  <span class="tag tag-gray">No variants</span>
                </div>
              </div>
            </div>
          </div>`);
        continue;
      }

      const groupTotalPcs = variants.reduce(
        (s, v) => s + (ledgerSizeQty.get(v.id) || 0),
        0,
      );
      const groupSoldPcs = variants.reduce(
        (s, v) => s + (salesBySize[item.code + "_" + v.sizeGroup] || 0),
        0,
      );
      const groupRevenue = allSales
        .filter((s) => s.itemCode === item.code)
        .reduce((s, x) => s + (x.revenue || 0), 0);
      const allOut = variants.every((v) => (ledgerSizeQty.get(v.id) || 0) <= 0);
      const hasOut = variants.some((v) => (ledgerSizeQty.get(v.id) || 0) <= 0);
      const isExpanded =
        (UI.el("search")?.value || "").length > 0 ||
        (_expandedShoeGroups && _expandedShoeGroups.has(item.code));

      cards.push(`
        <div class="shoe-group-header" onclick="toggleShoeGroup('${escapeHtml(item.code)}')" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${t.color || "#334155"};">${t.emoji}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(item.code)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <span class="shoe-group-name">${escapeHtml(item.name || "")}</span>
            <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${variants.length} ${escapeHtml(item.variantType || "variant")}${variants.length !== 1 ? "s" : ""}</span>
              <span>${groupTotalPcs} pcs</span>
              <span>Sold ${groupSoldPcs}</span>
              <span style="color:var(--accent2);">${fmt(groupRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <span class="tag tag-cyan" style="font-size:10px;">${escapeHtml(item.variantType || "Variants")}</span>
            <span style="font-size:16px;color:var(--muted);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        variants.forEach((v) => {
          const availableQty = ledgerSizeQty.get(v.id) || 0;
          const isOut = availableQty <= 0;
          const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
          const sc = isOut ? "tag-red" : isLow ? "tag-amber" : "tag-green";
          const sl = isOut ? "Out" : availableQty + " pcs";
          const sq = salesBySize[item.code + "_" + v.sizeGroup] || 0;
          const sp = v.sellPrice || item.sellPrice || 0;
          const bp = v.buyPrice || item.buyPrice || 0;
          cards.push(`
            <div class="item-card shoe-size-row${isOut ? " shoe-out-card" : ""}" onclick="openSheet(${item.id})">
              ${isOut ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="variant-badge ${isOut ? "out" : isLow ? "low" : ""}">${escapeHtml(v.sizeGroup || "?")}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(item.name || item.code)}</div>
                  <div class="item-tags">
                    <span class="tag tag-gray">${sq} sold</span>
                    <span class="tag ${sc}">${sl}</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent2);">${fmt(sp)}</div>
                  <div style="font-size:10px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(bp)}</div>
                </div>
              </div>
            </div>`);
        });
        cards.push('<div style="height:6px;"></div>');
      }
    } else if (_groupedItemIds.has(item.id)) {
      // ── SUB-CATEGORY GROUP - expandable like footwear ─────────────
      const ptId = getTypeObj(item.type).parentId;
      if (_seenTypeGroups.has(ptId)) continue;
      _seenTypeGroups.add(ptId);

      const { parentType, items: groupItems } = _typeGroupMap[ptId];
      const isExpanded =
        (UI.el("search")?.value || "").length > 0 ||
        _expandedTypeGroups.has(ptId);
      const groupTotalQty = groupItems.reduce(
        (s, i) => s + (ledgerItemQty.get(i.id) || 0),
        0,
      );
      const groupRevenue = allSales
        .filter((s) => groupItems.some((i) => i.id === s.itemId))
        .reduce((s, x) => s + (x.revenue || 0), 0);
      const allOut = groupItems.every(
        (i) => (ledgerItemQty.get(i.id) || 0) <= 0,
      );
      const hasOut = groupItems.some(
        (i) => (ledgerItemQty.get(i.id) || 0) <= 0,
      );

      cards.push(`
        <div class="type-group-header" onclick="toggleTypeGroup(${ptId})" style="cursor:pointer;">
          <div class="shoe-group-icon" style="background:${parentType.color || "#334155"};">${parentType.emoji || "📦"}</div>
          <div class="shoe-group-info" style="flex:1;min-width:0;">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="shoe-group-code">${escapeHtml(parentType.name)}</span>
              ${allOut ? '<span style="font-size:9px;background:var(--red);color:white;padding:1px 6px;border-radius:10px;font-weight:700;">OUT</span>' : hasOut ? '<span style="font-size:9px;background:#d97706;color:white;padding:1px 6px;border-radius:10px;font-weight:700;">PARTIAL</span>' : ""}
            </div>
            <div style="font-size:10px;color:rgba(255,255,255,.6);font-family:var(--mono);margin-top:3px;display:flex;gap:8px;flex-wrap:wrap;">
              <span>${groupItems.length} item${groupItems.length !== 1 ? "s" : ""}</span>
              <span>${groupTotalQty} pcs</span>
              <span style="color:var(--accent2);">${fmt(groupRevenue)}</span>
            </div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex-shrink:0;">
            <span style="font-size:16px;color:rgba(255,255,255,.6);transition:transform .2s;display:inline-block;transform:rotate(${isExpanded ? 180 : 0}deg);">▼</span>
          </div>
        </div>`);

      if (!isExpanded) {
        cards.push('<div style="height:4px;"></div>');
      } else {
        for (const ci of groupItems) {
          const ct = getTypeObj(ci.type);
          const ciQty = ledgerItemQty.get(ci.id) || 0;
          const sc =
            ciQty === 0
              ? "tag-red"
              : ciQty <= LOW_STOCK_LEVEL
                ? "tag-amber"
                : "tag-green";
          const sl = ciQty === 0 ? "Out" : ciQty + " pcs";
          const sq = (salesByItem[ci.id] || {}).qty || 0;
          const sp = ci.sellPrice || ci.sell || 0;
          const bp = ci.buyPrice || ci.buy || 0;
          cards.push(`
            <div class="item-card type-group-child-row${ciQty <= 0 ? " shoe-out-card" : ""}" onclick="openSheet(${ci.id})">
              ${ciQty <= 0 ? '<div class="out-of-stock-overlay"><span>OUT OF STOCK - RESTOCK</span></div>' : ""}
              <div class="item-top">
                <div class="item-icon" style="background:${ct.color || "var(--surface2)"};">${ct.emoji || "📦"}</div>
                <div class="item-body">
                  <div class="item-code">${escapeHtml(ci.code)}${ci.variant || ci.size ? " - " + escapeHtml(ci.variant || ci.size) : ""}</div>
                  <div class="item-name">${escapeHtml(ci.name || "")}</div>
                  <div class="item-tags">
                    <span class="tag tag-cyan">${escapeHtml(ci.type)}</span>
                    <span class="tag tag-gray">${sq} sold</span>
                    <span class="tag ${sc}">${sl}</span>
                  </div>
                </div>
                <div class="item-right">
                  <div style="font-size:13px;font-weight:800;font-family:var(--mono);color:var(--accent2);">${fmt(sp)}</div>
                  <div style="font-size:11px;color:var(--muted);font-family:var(--mono);margin-top:2px;">Buy: ${fmt(bp)}</div>
                </div>
              </div>
            </div>`);
        }
        cards.push('<div style="height:6px;"></div>');
      }
    } else {
      // ── STANDARD ITEM - single card ───────────────────────────────
      const isRec = !!item.isRecord;
      const availableQty = ledgerItemQty.get(item.id) || 0;
      const stockColor = isRec
        ? "tag-amber"
        : availableQty === 0
          ? "tag-red"
          : availableQty <= LOW_STOCK_LEVEL
            ? "tag-amber"
            : "tag-green";
      const stockLabel = isRec
        ? "Record"
        : availableQty === 0
          ? "Out"
          : availableQty + " pcs";
      const soldQty = (salesByItem[item.id] || {}).qty || 0;
      const sellPrice = item.sellPrice || item.sell || 0;
      const buyPrice = item.buyPrice || item.buy || 0;

      const stockDot = isRec
        ? "#f59e0b"
        : availableQty === 0
          ? "var(--red)"
          : availableQty <= LOW_STOCK_LEVEL
            ? "#f59e0b"
            : "var(--green)";
      cards.push(`
        <div class="item-card item-card-compact${isRec ? " item-card-record" : availableQty <= 0 ? " shoe-out-card" : ""}" onclick="openSheet(${item.id})">
          <div class="item-top">
            <div class="item-icon" style="background:${t.color || "var(--surface2)"};">${t.emoji}</div>
            <div class="item-body">
              <div class="ic-row1">
                <span class="ic-code">${escapeHtml(item.code)}${item.variant || item.size ? " · " + escapeHtml(item.variant || item.size) : ""}</span>
                <span class="ic-name">${escapeHtml(item.name || "")}</span>
              </div>
              <div class="ic-row2">
                <span class="ic-type">${escapeHtml(item.type)}</span>
                ${isRec ? '<span class="ic-badge ic-badge-rec">RECORD</span>' : ""}
                <span class="ic-dot" style="background:${stockDot};"></span>
                <span class="ic-stock">${stockLabel}</span>
                ${soldQty > 0 ? '<span class="ic-sold">· ' + soldQty + " sold</span>" : ""}
              </div>
            </div>
            <div class="item-right">
              <div class="ic-price">${fmt(sellPrice)}</div>
              ${buyPrice > 0 ? '<div class="ic-buy">Buy ' + fmt(buyPrice) + "</div>" : ""}
            </div>
          </div>
        </div>`);
    }
  }

  list.style.border = "";
  list.innerHTML = cards.join("");
  renderStockMonitorSummary();
}

async function renderInventoryStockTable() {
  allItems = await dbAll("items");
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

  const sizeQuantities = new Map(
    await Promise.all(
      allSizes.map(async (size) => [
        size.id,
        await readableStockQty(size, size.id),
      ]),
    ),
  );
  const itemQuantities = new Map(
    await Promise.all(
      filtered.map(async (item) => [item.id, await displayStockQty(item)]),
    ),
  );

  const formatTablePrice = (price) =>
    (parseFloat(price) || 0).toLocaleString("en-KE", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  const rows = [];
  const getStockState = (quantity, isRecord) => {
    if (isRecord) return { label: "Record", className: "record" };
    if (quantity <= 0) return { label: "Out of stock", className: "out" };
    if (quantity <= LOW_STOCK_LEVEL)
      return { label: "Low stock", className: "low" };
    return { label: "In stock", className: "in" };
  };
  const addRow = ({
    item,
    variant = "",
    quantity = 0,
    buyPrice = item.buyPrice || item.buy || 0,
    sellPrice = item.sellPrice || item.sell || 0,
    isRecord = !!item.isRecord,
    size = "",
    targetRows = rows,
  }) => {
    const stockState = getStockState(quantity, isRecord);
    const safeItemCode = escapeHtml(item.code || "");
    const safeName = escapeHtml(item.name || item.code || "");
    const safeNotes = escapeHtml(String(item.notes || "").trim());
    const safeVariant = escapeHtml(variant || "—");
    const itemPhoto = getItemPhoto(item.id);
    const itemEmoji = escapeHtml(getTypeObj(item.type)?.emoji || "📦");
    const displayName =
      variant && variant !== "—"
        ? safeName + " · " + safeVariant
        : safeName;
    targetRows.push(`
      <tr class="stock-table-row-${stockState.className}" data-item-id="${Number(item.id)}" ${
        size !== "" ? `data-item-code="${safeItemCode}" data-item-size="${escapeHtml(String(size))}"` : ""
      } tabindex="0" role="button" aria-label="Open ${safeName}${variant ? " " + safeVariant : ""}${safeNotes ? "; notes: " + safeNotes : ""}; status: ${stockState.label}">
        <td class="stock-table-product">
          <span class="stock-table-product-content">
            <span class="stock-table-thumb">${
              itemPhoto
                ? `<img src="${escapeHtml(itemPhoto)}" alt="" loading="lazy">`
                : `<span aria-hidden="true">${itemEmoji}</span>`
            }</span>
            <span class="stock-table-product-copy">
              <span class="stock-table-name-line">
                <span class="stock-table-name">${displayName}</span>
                <sup class="stock-table-buy-sup">${formatTablePrice(buyPrice)}</sup>
              </span>
              <span class="stock-table-code">${safeItemCode}${safeNotes ? `<span class="stock-table-notes"> · ${safeNotes}</span>` : ""}</span>
            </span>
          </span>
        </td>
        <td class="stock-table-quantity" title="Status: ${stockState.label}">
          <span class="stock-table-qty">${isRecord ? "—" : fmtN(quantity) + " pcs"}</span>
        </td>
        <td class="stock-table-number stock-table-selling">
          <span class="stock-table-sell-control">
            <button type="button" class="stock-table-sell-button" data-sell-item-id="${Number(item.id)}"${size !== "" ? ` data-sell-size="${escapeHtml(String(size))}"` : ""} aria-label="Sell ${safeName}${variant ? " " + safeVariant : ""}"${stockState.className === "out" && !isRecord ? " disabled" : ""}>SALE</button>
            <span>${formatTablePrice(sellPrice)}</span>
          </span>
        </td>
      </tr>`);
  };
  const addShoeGroupRow = (item, sizes) => {
    const totalQuantity = sizes.reduce(
      (total, size) => total + (sizeQuantities.get(size.id) || 0),
      0,
    );
    const stockState = getStockState(totalQuantity, !!item.isRecord);
    const safeItemCode = escapeHtml(item.code || "");
    const safeName = escapeHtml(item.name || item.code || "");
    const safeNotes = escapeHtml(String(item.notes || "").trim());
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
        variant: "Size " + size.size,
        quantity: sizeQuantities.get(size.id) || 0,
        buyPrice: size.buyPrice || item.buyPrice || item.buy || 0,
        sellPrice: size.sellPrice || item.sellPrice || item.sell || 0,
        targetRows: childRows,
      }),
    );
    const itemPhoto = getItemPhoto(item.id);
    const itemEmoji = escapeHtml(getTypeObj(item.type)?.emoji || "📦");
    const commonBuy = groupPrice("buyPrice", "buy");
    const commonSell = groupPrice("sellPrice", "sell");
    rows.push(`
      <tr class="stock-table-row-${stockState.className} stock-table-shoe-group">
        <td class="stock-table-product" colspan="${commonSell === null ? 3 : 2}">
          <span class="stock-table-product-content">
            <span class="stock-table-thumb">${
              itemPhoto
                ? `<img src="${escapeHtml(itemPhoto)}" alt="" loading="lazy">`
                : `<span aria-hidden="true">${itemEmoji}</span>`
            }
              <button type="button" class="stock-table-expand" data-item-name="${safeName}" aria-expanded="false" aria-controls="${groupId}" aria-label="Expand ${safeName} sizes">
                <i class="fa-solid fa-chevron-right" aria-hidden="true"></i>
              </button>
            </span>
            <span class="stock-table-product-copy">
              <span class="stock-table-name-line">
                <span class="stock-table-name">${safeName}</span>
                ${
                  commonBuy === null
                    ? ""
                    : `<sup class="stock-table-buy-sup">${formatTablePrice(commonBuy)}</sup>`
                }
              </span>
              <span class="stock-table-code">${safeItemCode}${safeNotes ? `<span class="stock-table-notes"> · ${safeNotes}</span>` : ""}</span>
            </span>
          </span>
        </td>
        ${
          commonSell === null
            ? ""
                : `<td class="stock-table-number stock-table-selling">${formatTablePrice(commonSell)}</td>`
        }
      </tr>
      <tr class="stock-table-shoe-children" id="${groupId}" hidden>
        <td colspan="3">
          <table class="inventory-stock-table stock-table-shoe-child-table" aria-label="${safeName} sizes">
            <tbody>${childRows.join("")}</tbody>
          </table>
        </td>
      </tr>`);
  };

  for (const item of filtered) {
    if (item.isShoe) {
      const allItemSizes = allSizes
        .filter((size) => size.itemCode === item.code)
        .sort((a, b) => a.size - b.size);
      const sizes = allItemSizes;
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
    list.innerHTML = `
      <div class="inventory-stock-table-wrap">
        <table class="inventory-stock-table">
          <thead>
            <tr>
              <th scope="col">Product</th>
              <th scope="col">Stock</th>
              <th scope="col" title="Sell price">Sell</th>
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

async function getStockMonitorRows() {
  const items = await dbAll("items");
  await enrichShoeItems(items);
  const sizes = await dbAll("shoe_sizes");
  const wishlist = db.objectStoreNames.contains("wishlist")
    ? await dbAll("wishlist")
    : [];
  const rows = [];

  for (const item of items) {
    if (item.isShoe) {
      for (const sz of sizes.filter(
        (record) => record.itemCode === item.code,
      )) {
        const availableQty = await readableStockQty(sz, sz.id);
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
    } else if (!item.isRecord && (await readableStockQty(item)) <= 0) {
      rows.push({
        kind: "out",
        itemId: item.id,
        name: item.name || item.code,
        code: item.code,
        type: item.type || "",
        qty: 0,
        buyPrice: item.buyPrice || item.buy || 0,
        label: "Out of stock",
      });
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
    const order = { out: 0, unaccounted: 1, prospective: 2 };
    if (a.kind !== b.kind) return (order[a.kind] ?? 9) - (order[b.kind] ?? 9);
    return (a.name || "").localeCompare(b.name || "");
  });
}

function filterStockRows(rows, kind) {
  return kind ? rows.filter((r) => r.kind === kind) : rows;
}

async function renderStockMonitorSummary() {
  const rows = await getStockMonitorRows();
  const wishCount = rows.filter((r) => r.kind === "prospective").length;
  const wishSub = document.getElementById("wishlist-sub");
  if (wishSub) wishSub.textContent = wishCount + " prospective items";
}

function renderOffstockTypeOptions() {
  mountOffTypeCascade();
}

async function openStockMonitor() {
  await renderStockMonitor();
  const sheet = document.getElementById("stock-monitor-sheet");
  if (sheet) sheet.classList.add("open");
}

function closeStockMonitor() {
  const sheet = document.getElementById("stock-monitor-sheet");
  if (sheet) sheet.classList.remove("open");
}

async function renderStockMonitor() {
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
    (row) => row.kind === "out" || row.kind === "unaccounted",
  );
  const outCount = rows.filter((row) => row.kind === "out").length;
  const unaccountedCount = rows.filter(
    (row) => row.kind === "unaccounted",
  ).length;
  const html = rows.length
    ? rows
        .map((row) => {
          const cls = row.kind === "out" ? "out" : "unaccounted";
          const status =
            row.kind === "out"
              ? '<span class="tag tag-red">Out of stock</span>'
              : '<span class="tag tag-blue">Not accounted</span>';
          const restockAction =
            row.kind === "out"
              ? "restockFromMonitor(" +
                row.itemId +
                (row.size ? "," + row.size : "") +
                ")"
              : "openWishlistDetail(" + row.wishId + ")";
          const deleteBtn =
            row.kind !== "out"
              ? '<button class="stock-monitor-action delete" onclick="event.stopPropagation();deleteWishlistItem(' +
                row.wishId +
                ')" title="Remove"><i class="fa-solid fa-trash"></i></button>'
              : "";
          return (
            '<div class="stock-monitor-row ' +
            cls +
            '" onclick="' +
            restockAction +
            '" role="button" tabindex="0">' +
            '<div class="stock-monitor-body">' +
            '<div class="stock-monitor-name">' +
            escapeHtml(row.name) +
            "</div>" +
            '<div class="stock-monitor-meta">' +
            escapeHtml(row.code || "No code") +
            (row.type ? " - " + escapeHtml(row.type) : "") +
            (row.qty ? " - target " + row.qty : "") +
            (row.buyPrice ? " - " + fmt(row.buyPrice) : "") +
            "</div>" +
            '<div style="margin-top:6px;display:flex;gap:5px;flex-wrap:wrap;">' +
            status +
            (row.size
              ? '<span class="tag tag-gray">Size ' +
                escapeHtml(row.size) +
                "</span>"
              : "") +
            (row.note
              ? '<span class="tag tag-gray">' + escapeHtml(row.note) + "</span>"
              : "") +
            "</div>" +
            "</div>" +
            '<div class="stock-monitor-actions">' +
            '<button class="stock-monitor-action restock" onclick="event.stopPropagation();' +
            restockAction +
            '" title="Restock"><i class="fa-solid fa-boxes-stacked"></i></button>' +
            deleteBtn +
            "</div>" +
            "</div>"
          );
        })
        .join("")
    : '<div class="empty" style="padding:28px 12px;"><div class="e-icon">OK</div><p>No monitored items.</p></div>';

  targets.forEach((target) => {
    if (target.counts) {
      target.counts.innerHTML =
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


function toggleShoeGroup(code) {
  if (_expandedShoeGroups.has(code)) {
    _expandedShoeGroups.delete(code);
  } else {
    _expandedShoeGroups.add(code);
  }
  renderList();
}
window.toggleShoeGroup = toggleShoeGroup;

// ══════════════════════════════════════════════════════════════════
// AI ASSISTANT  —  Google Gemini 2.5 Flash
// ══════════════════════════════════════════════════════════════════
// Shared settings keys are declared by app.js.

/* ===== item-details.js ===== */
async function openShoeSizeCard(itemCode, size) {
  const items = await dbAll("items");
  const item = items.find((i) => i.code === itemCode);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  const allSz = await getShoeSizes(itemCode);
  const sizeRec =
    findShoeSizeRecord(allSz, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }

  const price = sizeRec.sellPrice || item.sellPrice || 0;
  const buy = sizeRec.buyPrice || item.buyPrice || 0;
  const profit = price - buy;
  const availableQty = await readableStockQty(sizeRec, sizeRec.id);
  const isOut = availableQty <= 0;
  const isLow = !isOut && availableQty <= LOW_STOCK_LEVEL;
  const stockCol = isOut ? "var(--red)" : isLow ? "#d97706" : "var(--green)";
  const stockLbl = isOut ? "Out of stock" : availableQty + " pcs in stock";

  let sheet = document.getElementById("shoe-size-action-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "shoe-size-action-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML =
      '<div class="sheet detail-sheet-unified" id="shoe-size-action-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeShoeSizeActions();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("shoe-size-action-inner");
  inner.innerHTML = `
    <div class="sheet-handle"></div>
    <button type="button" class="detail-sheet-close" onclick="closeShoeSizeActions()" aria-label="Close"><i class="fa-solid fa-xmark"></i></button>
    <div class="detail-sheet-hero">
      <div class="shoe-size-badge ${isOut ? "out" : isLow ? "low" : ""}" style="width:56px;height:56px;font-size:24px;">${size}</div>
      <div class="detail-sheet-hero-text">
        <div class="detail-sheet-title">${escapeHtml(item.name || item.code)}</div>
        <div class="detail-sheet-sub">${escapeHtml(item.code)} - Size ${size}</div>
        <div class="detail-sheet-stock" style="color:${stockCol};">${stockLbl}</div>
      </div>
    </div>
    <div id="sh-price-cols" style="display:grid;grid-template-columns:1fr 1fr 1fr 1fr;gap:6px;margin:0 12px 10px;">
      <div class="sh-stat-box"><div class="sh-stat-lbl">Buying</div><div class="sh-stat-val muted">${fmt(buy)}</div></div>
      <div class="sh-stat-box"><div class="sh-stat-lbl">Selling</div><div class="sh-stat-val accent2">${fmt(price)}</div></div>
      <div class="sh-stat-box accent-bg"><div class="sh-stat-lbl">Profit</div><div class="sh-stat-val ${profit > 0 ? "green" : "muted"}">${fmt(profit)}</div></div>
      <div class="sh-stat-box"><div class="sh-stat-lbl">Stock</div><div class="sh-stat-val accent">${availableQty} pcs</div></div>
    </div>
    <div class="detail-action-row">
      <button type="button" class="btn-del detail-action-btn" onclick="closeShoeSizeActions();openSheet(${item.id})">
        <i class="fa-solid fa-box"></i> Product
      </button>
      <button type="button" class="detail-action-btn detail-action-restock" onclick="closeShoeSizeActions();openShoeSizeRestock(${item.id},${size})">
        <i class="fa-solid fa-boxes-stacked"></i> Restock
      </button>
    </div>
    <div class="detail-sell-wrap">
      ${
        !isOut
          ? `<button type="button" class="detail-sell-btn" onclick="closeShoeSizeActions();closeSheet();openSellShoeModal(${item.id},${size})">SELL - Size ${size}</button>`
          : `<div class="detail-sell-muted">Out of stock - restock first</div>`
      }
    </div>
    <div style="padding:0 12px 16px;text-align:center;">
      <button type="button" class="detail-link-btn" onclick="closeShoeSizeActions();openShoeSizeEdit(${item.id},${size})">Edit prices</button>
    </div>`;

  sheet.classList.add("open");
}
window.openShoeSizeCard = openShoeSizeCard;

// ===== DETAIL SHEET =====

async function renderShoeDetailGrid(item) {
  const wrap = document.getElementById("sh-shoe-sizes");
  if (!wrap || !item) return;

  const sizes = (await getShoeSizes(item.code))
    .filter((s) => Number.isFinite(Number(s.size)))
    .sort((a, b) => Number(a.size) - Number(b.size));

  if (!sizes.length) {
    wrap.style.display = "none";
    return;
  }

  const quantities = await Promise.all(
    sizes.map((size) => readableStockQty(size, size.id)),
  );

  wrap.style.display = "block";
  wrap.innerHTML =
    '<div class="sh-detail-size-grid">' +
    sizes
      .map((s, index) => {
        const n = Number(s.size);
        const selected = _selectedShoeSizes.has(n);
        const quantity = quantities[index];
        const state =
          quantity <= 0 ? " out" : quantity <= LOW_STOCK_LEVEL ? " low" : "";
        return (
          '<button type="button" class="sh-detail-size-btn' +
          state +
          (selected ? " selected" : "") +
          '"' +
          ' data-sh-size="' +
          n +
          '" onclick="toggleDetailShoeSize(' +
          item.id +
          "," +
          n +
          ')">' +
          n +
          "</button>"
        );
      })
      .join("") +
    "</div>";

  _updateDetailShoeSelectionBar(item.id);
}

function toggleDetailShoeSize(itemId, size) {
  size = Number(size);
  if (_selectedShoeSizes.has(size)) _selectedShoeSizes.delete(size);
  else _selectedShoeSizes.add(size);

  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  _selectedShoeSize = selected.length ? selected[selected.length - 1] : null;

  document.querySelectorAll("#sh-shoe-sizes [data-sh-size]").forEach((btn) => {
    btn.classList.toggle(
      "selected",
      _selectedShoeSizes.has(Number(btn.dataset.shSize)),
    );
  });
  _updateDetailShoeSelectionBar(itemId);
}
window.toggleDetailShoeSize = toggleDetailShoeSize;

function _updateDetailShoeSelectionBar(itemId) {
  const bar = document.getElementById("sh-selected-size-bar");
  if (!bar) return;
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    bar.style.display = "none";
    bar.innerHTML = "";
    return;
  }
  bar.style.display = "block";
  bar.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">' +
    '<span style="font-family:var(--mono);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' +
    selected.join(", ") +
    "</span>" +
    '<button onclick="restockSelectedShoeSizes(' +
    itemId +
    ')" style="padding:7px 12px;background:var(--green);color:white;border:none;border-radius:var(--r);font-size:12px;font-weight:800;cursor:pointer;font-family:var(--sans);flex-shrink:0;">Restock</button>' +
    "</div>";
}

async function restockSelectedShoeSizes(itemId) {
  const selected = [..._selectedShoeSizes].sort((a, b) => a - b);
  if (!selected.length) {
    toast("Select size first", "err");
    return;
  }
  if (selected.length === 1) {
    closeSheet();
    openShoeSizeRestock(itemId, selected[0]);
    return;
  }
  openBulkShoeRestockSheet(itemId, selected);
}
window.restockSelectedShoeSizes = restockSelectedShoeSizes;

function openBulkShoeRestockSheet(itemId, sizes) {
  _bulkShoeRestock = { itemId, sizes: [...sizes] };
  let sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "bulk-shoe-restock-sheet";
    sheet.className = "sheet-overlay";
    sheet.innerHTML = '<div class="sheet" id="bulk-shoe-restock-inner"></div>';
    sheet.addEventListener("click", (e) => {
      if (e.target === sheet) closeBulkShoeRestock();
    });
    document.body.appendChild(sheet);
  }

  const inner = document.getElementById("bulk-shoe-restock-inner");
  inner.innerHTML =
    '<div class="sheet-handle"></div>' +
    '<div class="sheet-title">Restock sizes</div>' +
    '<div style="font-size:14px;font-weight:900;font-family:var(--mono);color:var(--accent);margin-bottom:12px;">' +
    sizes.join(", ") +
    "</div>" +
    '<input id="bulk-shoe-restock-qty" type="number" min="1" inputmode="numeric" placeholder="Qty to add to each size" ' +
    'style="width:100%;padding:13px 14px;border:1.5px solid var(--border);border-radius:var(--r);font-size:16px;font-weight:800;font-family:var(--mono);background:var(--bg);outline:none;margin-bottom:12px;">' +
    '<div class="detail-restock-actions">' +
    '<button onclick="confirmBulkShoeRestock()" class="detail-restock-confirm">RESTOCK</button>' +
    '<button onclick="closeBulkShoeRestock()" class="detail-restock-cancel">Cancel</button>' +
    "</div>";

  sheet.classList.add("open");
  setTimeout(
    () => document.getElementById("bulk-shoe-restock-qty")?.focus(),
    80,
  );
}

function closeBulkShoeRestock() {
  const sheet = document.getElementById("bulk-shoe-restock-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeBulkShoeRestock = closeBulkShoeRestock;

async function confirmBulkShoeRestock() {
  if (!_bulkShoeRestock) return;
  const qty = parseInt(
    document.getElementById("bulk-shoe-restock-qty")?.value || "0",
  );
  if (!Validate.restockQty(qty, "bulk-shoe-restock-qty")) return;

  const { itemId, sizes } = _bulkShoeRestock;
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }

  const records = await getShoeSizes(item.code);
  const changed = [];
  const stockDeltas = [];
  const mutationAt = new Date().toISOString();
  for (const size of sizes) {
    const rec = records.find((s) => Number(s.size) === Number(size));
    if (!rec) continue;
    rec.qty = (rec.qty || 0) + qty;
    rec.updatedAt = mutationAt;
    changed.push(rec);
    stockDeltas.push({
      codeSize: rec.codeSize,
      size: rec.size,
      delta: qty,
      reason: "receive",
      refId: `shoe-restock:${item.id}:${rec.id}:${mutationAt}`,
    });
  }

  item.qty = records.reduce((total, record) => {
    const updated = changed.find((size) => size.id === record.id);
    return total + Number((updated || record).qty || 0);
  }, 0);
  item.updatedAt = mutationAt;
  await persistFootwearMutationAtomically({
    item,
    sizes: changed,
    stockDeltas,
    actor: currentUser ? currentUser.username : "system",
  });
  for (const rec of changed) fbSyncShoeSize(rec);
  await recordStockInvestment(
    item,
    changed.reduce(
      (sum, rec) =>
        sum + qty * (rec.buyPrice || rec.buy || item.buyPrice || item.buy || 0),
      0,
    ),
    qty * changed.length,
    "Shoe restock",
  );
  fbSyncItem(item);

  scheduleSync();
  closeBulkShoeRestock();
  allItems = await dbAll("items");
  await enrichShoeItems(allItems);
  renderList();
  renderDashboard();
  updateHeader();
  toast("Added " + qty + " to " + changed.length + " sizes", "ok");
  await openSheet(itemId);
}
window.confirmBulkShoeRestock = confirmBulkShoeRestock;

function openSellFromSheet() {
  const id = currentDetailId;
  closeSheet();
  setTimeout(async () => {
    const item = await dbGet("items", id);
    if (!item) {
      toast("Item not found", "err");
      return;
    }
    if (item.isShoe) {
      if (!_selectedShoeSize) {
        toast("Warning: Select a size first from the detail sheet", "err");
        setTimeout(() => openSheet(id), 150);
        return;
      }
      openSellShoeModal(id, _selectedShoeSize);
    } else {
      if (item.qty <= 0 && !item.isRecord) {
        toast("Warning: Out of stock", "err");
        return;
      }
      openSellModal(id);
    }
  }, 120);
}

function triggerSheetPhotoUpload(event) {
  event.stopPropagation();
  const itemId = currentDetailId;
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      await setItemPhoto(itemId, dataUrl);
      const photoImg = document.getElementById("sh-photo-img");
      const fallback = document.getElementById("sh-photo-fallback");
      const panWrap = document.getElementById("sh-photo-pan");
      const saved = getItemPhoto(itemId);
      if (photoImg && saved) {
        photoImg.src = saved;
      }
      if (panWrap) panWrap.style.display = "block";
      if (fallback) fallback.style.display = "none";
      if (typeof window._resetPhotoPan === "function") {
        requestAnimationFrame(() => window._resetPhotoPan());
      }
      const btn = document.getElementById("sh-photo-btn");
      if (btn) btn.textContent = "Photo";
      renderList();
      toast("Photo saved", "ok");
    },
  });
}

async function openSheet(id) {
  const detailPage = document.getElementById("detail-sheet");
  if (!detailPage?.classList.contains("active")) {
    const activePage = document.querySelector(".page.active");
    const pageId = activePage?.id.replace(/^page-/, "") || "inventory";
    window._detailReturnPage = pageId === "detail-sheet"
      ? "inventory"
      : pageId === "sell-modal"
        ? "sell"
        : pageId;
  }
  currentDetailId = id;
  const item = await dbGet("items", id);
  if (!item) return;
  const t = getTypeObj(item.type);
  const sales = await dbAll("sales");
  const itemSales = sales.filter((s) => s.itemId === id);
  const soldQty = itemSales.reduce((a, s) => a + s.qty, 0);
  const revenue = itemSales.reduce((a, s) => a + s.revenue, 0);
  const profitMade = itemSales.reduce((a, s) => a + s.profit, 0);

  // Photo or emoji fallback
  const photo = getItemPhoto(id);
  const photoImg = document.getElementById("sh-photo-img");
  const photoFallback = document.getElementById("sh-photo-fallback");
  const photoPan =
    document.getElementById("sh-photo-pan") ||
    document.getElementById("sh-photo-area-inner");
  const panHint = document.getElementById("sh-photo-pan-hint");
  if (photo) {
    photoImg.src = photo;
    if (photoPan) {
      const panEl = document.getElementById("sh-photo-pan");
      if (panEl) panEl.style.display = "block";
    }
    if (panHint) panHint.style.display = "block";
    photoFallback.style.display = "none";
  } else {
    if (photoPan) photoPan.style.display = "none";
    if (panHint) panHint.style.display = "none";
    photoFallback.style.display = "flex";
    photoFallback.style.background = t.color || "var(--surface2)";
  }
  if (typeof window._resetPhotoPan === "function") {
    requestAnimationFrame(() => window._resetPhotoPan());
  }

  const set = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };
  set("sh-photo-btn", photo ? "Change photo" : "Add photo");
  set("sh-icon", t.emoji);
  set("sh-name", item.name);
  set("sh-code", item.code + (item.size ? " - " + item.size : ""));
  set("sh-type", item.type);
  const tbadge = document.getElementById("sh-type-badge");
  if (tbadge) tbadge.textContent = t.emoji + " " + item.type;
  set("sh-size", item.size || "-");
  set("sh-buy", fmt(item.buyPrice || item.buy || 0));
  set("sh-sell", fmt(item.sellPrice || item.sell || 0));
  set("sh-profit", fmt(item.profit));
  set("sh-qty", item.qty + " pcs");
  set("sh-code-large", item.code + (item.size ? " - " + item.size : ""));

  // ── SHOE ITEMS - load fresh sizes, show size grid ─────────────
  const priceCols = document.getElementById("sh-price-cols");
  if (priceCols) priceCols.style.display = "grid";
  const sizeSec = document.getElementById("sh-shoe-sizes");
  const sizebar = document.getElementById("sh-selected-size-bar");
  _selectedShoeSize = null; // reset selection
  _selectedShoeSizes = new Set();

  if (item.isShoe) {
    const freshSizes = await getShoeSizes(item.code);
    const sizeQtys = await Promise.all(
      freshSizes.map((size) => readableStockQty(size, size.id)),
    );
    const totalQty = sizeQtys.reduce((total, qty) => total + qty, 0);
    item.qty = totalQty;
    // Show shoe buy/sell from defaults
    set("sh-buy", fmt(item.buyPrice || item.defaultBuy || 0));
    set("sh-sell", fmt(item.sellPrice || item.defaultSell || 0));
    set("sh-qty", totalQty + " pcs");
    if (sizeSec) sizeSec.style.display = "block";
    if (sizebar) {
      sizebar.style.display = "none";
      sizebar.textContent = "";
    }
    await renderShoeDetailGrid(item);
  } else {
    item.qty = await readableStockQty(item);
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    if (sizeSec) sizeSec.style.display = "none";
    if (sizebar) sizebar.style.display = "none";
  }

  // Out of stock
  const outBadge = document.getElementById("sh-out-badge");
  const sellBtn = document.getElementById("sh-sell-btn");
  if (item.qty <= 0 && !item.isShoe && !item.isRecord) {
    if (outBadge) outBadge.style.display = "block";
    if (sellBtn) {
      sellBtn.disabled = true;
      sellBtn.style.opacity = "0.4";
      sellBtn.style.cursor = "not-allowed";
      sellBtn.textContent = "OUT OF STOCK";
    }
  } else {
    if (outBadge) outBadge.style.display = "none";
    if (sellBtn) {
      sellBtn.disabled = false;
      sellBtn.style.opacity = "1";
      sellBtn.style.cursor = "pointer";
      sellBtn.textContent = item.isShoe ? "SELECT SIZE & SELL" : "SELL";
    }
  }
  set("sh-total", fmt((item.buyPrice || item.buy || 0) * (item.qty || 0)));
  set("sh-sold", soldQty);
  set("sh-revenue", fmt(revenue));
  set("sh-profit-made", fmt(profitMade));

  showPage("item-detail");

  const restockPanel = document.getElementById("restock-panel");
  if (restockPanel) restockPanel.style.display = "none";
  updateDetailRestockBtnLabel();

  const shSellBtn = document.getElementById("sh-sell-btn");
  const delBtn = document.querySelector("#detail-sheet .btn-del");
  const editBtn = document.querySelector("#detail-sheet .btn-edit");
  const restockBtn = document.querySelector(
    "#detail-sheet .detail-action-restock",
  );
  const actionRow = document.getElementById("sh-action-row");
  [shSellBtn, delBtn, editBtn].forEach((b) => {
    if (b) {
      b.style.display = "";
      b.style.opacity = "1";
      b.style.pointerEvents = "auto";
    }
  });
  if (restockBtn) {
    const showRestock = !item.isShoe;
    restockBtn.style.display = showRestock ? "" : "none";
    restockBtn.style.opacity = showRestock ? "1" : "0";
    restockBtn.style.pointerEvents = showRestock ? "auto" : "none";
  }
  if (actionRow) {
    actionRow.style.display = "";
    actionRow.style.justifyContent = item.isShoe
      ? "flex-start"
      : "space-between";
  }
  if (item.isShoe && restockPanel) restockPanel.style.display = "none";
  const notice = document.getElementById("sh-day-notice");
  if (notice) notice.style.display = "none";
}

function closeSheet() {
  const sheet = document.getElementById("detail-sheet");
  if (sheet?.classList.contains("active")) {
    sheet.classList.remove("active");
    sheet.classList.remove("open");
    showPage(window._detailReturnPage || "inventory");
  } else if (sheet) {
    sheet.classList.remove("open");
  }
  const ov = document.getElementById("saving-overlay");
  if (ov) ov.style.display = "none";
}

async function deleteItem() {
  try {
    const toDelete = await dbGet("items", currentDetailId);
    if (!toDelete) {
      toast("Item not found", "err");
      return;
    }
    const stockMoves = await _stockMovesForItem(toDelete.id);
    if (stockMoves.length) {
      toast(
        "This item has stock-movement history and cannot be deleted. Keep it in inventory and set its quantity to zero instead.",
        "err",
      );
      return;
    }
    // Warn if item has sales history
    const allSales = await dbAll("sales");
    const itemSales = allSales.filter(
      (s) => s.itemId === currentDetailId || s.itemCode === toDelete.code,
    );
    let msg = 'Delete "' + (toDelete.name || toDelete.code) + '"?';
    if (itemSales.length > 0)
      msg +=
        "\n\nWarning: This item has " +
        itemSales.length +
        " sale record(s). The sales history will remain but the item cannot be restocked.";
    if (!confirm(msg)) return;
    if (toDelete.isShoe) {
      const sizes = await getShoeSizes(toDelete.code);
      for (const sz of sizes) {
        await cascadeDeleteRecord("shoe_sizes", sz.id, sz);
      }
    }
    await cascadeDeleteRecord("items", currentDetailId, toDelete);
    await removeItemPhoto(currentDetailId);
    currentDetailId = null;
    _selectedShoeSize = null;
    closeSheet();
    allItems = await dbAll("items");
    await renderList();
    await renderDashboard();
    await renderSummary();
    updateHeader();
    toast("Item deleted successfully", "ok");
  } catch (e) {
    console.error("[deleteItem]", e);
    toast("Error: " + e.message, "err");
  }
}

async function editItem() {
  try {
    const item = await dbGet("items", currentDetailId);
    if (!item) {
      toast("Item not found.", "err");
      return;
    }
    closeSheet();

    if (item.isShoe) {
      const size = _selectedShoeSize;
      if (!size) {
        toast("Warning: Select a size first before editing", "err");
        setTimeout(() => openSheet(item.id), 100);
        return;
      }
      const sizes = await getShoeSizes(item.code);
      const sizeRec =
        findShoeSizeRecord(sizes, size) ||
        (await ensureShoeSizeRecord(item, size));
      if (!sizeRec) {
        toast("Size record not found", "err");
        return;
      }
      _editingItemId = null; // shoe edits use shoe_edit_ prefix, not _editingItemId
      UI.el("edit-id").value = "shoe_edit_" + item.id + "_" + size;
      setAddFormType(item.type || "", { skipTypeChange: true });
      renderItemUnitOptions(item.unit || "");
      setItemMode(!!item.isRecord);
      UI.el("f-code").value = item.code || "";
      UI.el("f-name").value = item.name || "";
      UI.el("f-notes").value = item.notes || "";
      UI.el("f-size").value = size;
      UI.el("f-qty").value = sizeRec.qty ?? "";
      UI.el("f-buy").value = sizeRec.buyPrice || item.defaultBuy || "";
      UI.el("f-sell").value = sizeRec.sellPrice || item.defaultSell || "";
      showPage("add");
      ["f-code", "f-name", "f-size"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.disabled = true;
          el.style.opacity = "0.45";
          el.style.cursor = "not-allowed";
        }
      });
      setAddTypeLocked(true);
      const shoePanel = UI.el("shoe-size-panel");
      const stdPricing = UI.el("std-pricing-section");
      const sizeField = document.getElementById("f-size-field");
      if (shoePanel) shoePanel.style.display = "none";
      if (stdPricing) stdPricing.style.display = "block";
      if (sizeField) sizeField.style.display = "block";
      setSaveBtnLabel("Save size " + size);
      const _ml1 = UI.el("form-mode-label");
      if (_ml1) {
        _ml1.hidden = false;
        _ml1.textContent = "Edit - " + item.code + " Size " + size;
      }
      _editOriginItemId = item.id;
      updateProfitPreview();
      return;
    }

    // ── STANDARD ITEM EDIT ────────────────────────────────────────
    _editingItemId = item.id; // store reliably in JS variable
    showPage("add");
    UI.el("edit-id").value = item.id;
    setAddFormType(item.type || "", { skipTypeChange: true });
    renderItemUnitOptions(item.unit || "");
    setItemMode(!!item.isRecord);
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("f-size").value = item.variant || item.size || ""; // normalized field name
    UI.el("f-qty").value = item.qty ?? "";
    UI.el("f-buy").value = item.buyPrice || item.buy || "";
    UI.el("f-sell").value = item.sellPrice || item.sell || "";
    const _editSellMin = UI.el("f-sell-min");
    if (_editSellMin) _editSellMin.value = item.sellPriceMin || "";
    // Keep the SKU fixed while allowing the item to be recategorized.
    ["f-code"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(false);
    setSaveBtnLabel("Save changes");
    const _ml2 = UI.el("form-mode-label");
    if (_ml2) {
      _ml2.hidden = false;
      _ml2.textContent = "Edit - " + (item.name || item.code);
    }
    _editOriginItemId = item.id;
    onTypeChange();
    updateProfitPreview();
    const existingPhoto = getItemPhoto(item.id);
    if (existingPhoto) applyAddFormPhotoPreview(existingPhoto);
  } catch (e) {
    console.error("[editItem]", e);
    toast("Error: " + e.message, "err");
  }
}

// ===== DASHBOARD =====
// ── Dashboard period state ──────────────────────────────────


async function toggleRestock() {
  const panel = document.getElementById("restock-panel");
  if (!panel) return;
  const item = currentDetailId ? await dbGet("items", currentDetailId) : null;
  if (item?.isShoe) {
    toast("Pick a size from the grid, then restock that size", "err");
    return;
  }
  panel.style.display = panel.style.display === "none" ? "block" : "none";
  if (panel.style.display !== "block") return;
  const buyEl = document.getElementById("restock-buy");
  const sellEl = document.getElementById("restock-sell");
  const qtyEl = document.getElementById("restock-qty");
  if (item && buyEl)
    buyEl.value = item.buyPrice ?? item.buy ?? item.defaultBuy ?? "";
  if (item && sellEl)
    sellEl.value = item.sellPrice ?? item.sell ?? item.defaultSell ?? "";
  if (qtyEl) qtyEl.value = "";
  updateDetailRestockBtnLabel();
  (qtyEl || buyEl)?.focus();
}

function updateDetailRestockBtnLabel() {
  const btn = document.getElementById("detail-restock-btn");
  if (!btn) return;
  const sizeEl = document.getElementById("sh-size");
  const sizeText = sizeEl ? (sizeEl.textContent || "").trim() : "";
  const hasSize = sizeText && sizeText !== "-";
  btn.textContent = hasSize ? "RESTOCK (" + sizeText + ")" : "RESTOCK";
}

async function confirmRestock() {
  const restockBtn = document.getElementById("detail-restock-btn");
  if (restockBtn) {
    restockBtn.disabled = true;
    restockBtn.style.opacity = "0.5";
  }
  try {
    const qty = parseInt(document.getElementById("restock-qty").value);
    if (!Validate.restockQty(qty, "restock-qty")) return;
    const buyRaw = Input.money("restock-buy");
    const sellRaw = Input.money("restock-sell");
    if (buyRaw !== null && buyRaw < 0)
      return Validate.fail("Invalid buy price", "restock-buy");
    if (sellRaw !== null && sellRaw < 0)
      return Validate.fail("Invalid sell price", "restock-sell");
    const item = await dbGet("items", currentDetailId);
    if (!item) {
      toast("Warning: Item not found", "err");
      return;
    }
    if (item.isShoe) {
      toast("Restock a shoe size from the size list", "err");
      return;
    }
    const unitBuy = buyRaw !== null ? buyRaw : item.buyPrice || item.buy || 0;
    if (sellRaw !== null) {
      item.sellPrice = sellRaw;
    }
    if (buyRaw !== null) {
      item.buyPrice = buyRaw;
    }
    item.qty += qty;
    item.updatedAt = new Date().toISOString();
    await persistStockMutationAtomically({
      item,
      delta: qty,
      reason: "receive",
      refId: `restock:${item.id}:${item.updatedAt}`,
      actor: currentUser ? currentUser.username : "system",
    });
    await recordStockInvestment(item, qty * unitBuy, qty, "Restock");
    fbSyncItem(item);
    scheduleSync();
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("sh-buy", fmt(item.buyPrice || item.buy || 0));
    set("sh-sell", fmt(item.sellPrice || item.sell || 0));
    set("sh-qty", item.qty + " pcs");
    const panel = document.getElementById("restock-panel");
    if (panel) panel.style.display = "none";
    allItems = await dbAll("items");
    await enrichShoeItems(allItems);
    renderList();
    renderDashboard();
    updateHeader();
    updateLowStockBadge();
    toast("Added " + qty + " pcs to " + (item.name || item.code), "ok");
  } catch (e) {
    console.error("[confirmRestock]", e);
    toast("Warning: Restock failed: " + e.message, "err");
  } finally {
    if (restockBtn) {
      restockBtn.disabled = false;
      restockBtn.style.opacity = "";
    }
  }
}

// ═══════════════════════════════════════════════════════════
// LOW STOCK BADGE IN HEADER
// ═══════════════════════════════════════════════════════════

/* ===== shoe-management.js ===== */
function renderShoeSizeButtons() {
  const wrap = document.getElementById("shoe-size-picker");
  if (!wrap) return;
  const { min, max } = getShoeSizeRange();
  const container = document.getElementById("shoe-size-picker-buttons");
  if (!container) return;
  wrap.hidden = false;
  const sizes = Array.from({ length: max - min + 1 }, (_, index) => min + index);
  container.replaceChildren();
  container.hidden = false;
  sizes.forEach((size) => {
    const btn = document.createElement("button");
    const isLocked = _shoeState.lockedSizes.has(size);
    const isSelected = _shoeState.sizes.has(size);
    btn.type = "button";
    btn.className =
      "sz-btn" +
      (isSelected ? " sz-active" : "") +
      (isLocked ? " sz-locked" : "");
    btn.id = "sz-" + size;
    btn.textContent = String(size);
    btn.setAttribute("aria-pressed", String(isSelected));
    if (isLocked) {
      btn.disabled = true;
      btn.title = "Already in stock";
    } else {
      btn.onclick = () => toggleShoeSize(size);
    }
    container.appendChild(btn);
  });
}

function setShoeMode(mode) {
  _shoeState.perSizeMode = mode === "persize";

  const modeToggle = document.getElementById("shoe-mode-toggle");
  if (modeToggle) modeToggle.checked = _shoeState.perSizeMode;
  const sharedLabel = document.getElementById("shoe-mode-shared-label");
  const perSizeLabel = document.getElementById("shoe-mode-persize-label");
  if (sharedLabel)
    sharedLabel.classList.toggle("active", !_shoeState.perSizeMode);
  if (perSizeLabel)
    perSizeLabel.classList.toggle("active", _shoeState.perSizeMode);

  // Show/hide panels
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap)
    sharedWrap.style.display = _shoeState.perSizeMode ? "none" : "block";
  if (perSizeWrap)
    perSizeWrap.style.display = _shoeState.perSizeMode ? "block" : "none";

  // Rebuild per-size rows when switching to per-size
  if (_shoeState.perSizeMode) renderShoeRows();
  updateShoeCollectiveSummary();
}
window.setShoeMode = setShoeMode;

function initShoeCollectiveSummaryListeners() {
  if (_shoeCollectiveListenersOn) return;
  _shoeCollectiveListenersOn = true;
  ["shoe-shared-qty", "shoe-shared-buy", "shoe-shared-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("input", updateShoeCollectiveSummary);
  });
  const rows = document.getElementById("shoe-rows");
  if (rows) {
    rows.addEventListener("input", (e) => {
      if (
        e.target &&
        e.target.classList &&
        e.target.classList.contains("shoe-cell")
      ) {
        updateShoeCollectiveSummary();
      }
    });
  }
}

function updateShoeCollectiveSummary() {
  renderShoeSummary();
}
window.updateShoeCollectiveSummary = updateShoeCollectiveSummary;

async function upsertShoeSize(record, opts) {
  const addQty = !!(opts && opts.addQty);
  const all = await dbAll("shoe_sizes");
  const codeMatches = all.filter(
    (s) =>
      String(s.itemCode || "").trim().toLowerCase() ===
      String(record.itemCode || "").trim().toLowerCase(),
  );
  const existing = findShoeSizeRecord(codeMatches, record.size);
  if (existing) {
    const incomingQty = record.qty || 0;
    const updated = {
      ...existing,
      ...record,
      qty: addQty ? (existing.qty || 0) + incomingQty : incomingQty,
      id: existing.id,
    };
    await dbPut("shoe_sizes", updated);
    fbSyncShoeSize(updated);
    return updated;
  } else {
    record.codeSize = record.itemCode + "_" + record.size;
    try {
      const id = await dbAdd("shoe_sizes", record);
      record.id = id;
      fbSyncShoeSize(record);
      return record;
    } catch (e) {
      if (e.name === "ConstraintError") {
        // Unique codeSize violation - find and update existing
        const byCS = all.find((s) => s.codeSize === record.codeSize);
        if (byCS) {
          const updated = { ...byCS, ...record, id: byCS.id };
          await dbPut("shoe_sizes", updated);
          fbSyncShoeSize(updated);
          return updated;
        }
      }
      throw e;
    }
  }
}

async function saveShoeItems(baseCode, baseName, type) {
  const productNotes = readProductNotes();
  if (productNotes === null) return false;
  if (_shoeState.sizes.size === 0) {
    toast("Warning: Select at least one size", "err");
    return false;
  }
  const { min, max } = getShoeSizeRange();
  const invalidSize = _shoeState.sortedSizes.find(
    (size) => size < min || size > max,
  );
  if (invalidSize != null) {
    toast(
      "Size " + invalidSize + " is outside the supported range 18 to 45",
      "err",
    );
    return false;
  }

  const sorted = _shoeState.sortedSizes;
  let sharedQty = 0,
    sharedBuy = 0,
    sharedSell = 0;
  const sizeRows = [];
  if (!_shoeState.perSizeMode) {
    const sharedQtyInput = UI.el("shoe-shared-qty");
    const sharedQtyRaw = sharedQtyInput?.value || "";
    sharedQty = sharedQtyRaw === "" ? 0 : Number(sharedQtyRaw);
    if (
      sharedQtyInput?.validity.badInput ||
      !Number.isInteger(sharedQty) ||
      sharedQty < 0 ||
      sharedQty > 999999
    ) {
      return Validate.fail(
        "Enter a whole-number quantity from 0 to 999,999",
        "shoe-shared-qty",
      );
    }
    const sharedBuyRaw = UI.el("shoe-shared-buy")?.value || "";
    const sharedSellRaw = UI.el("shoe-shared-sell")?.value || "";
    sharedBuy = sharedBuyRaw === "" ? NaN : Number(sharedBuyRaw);
    sharedSell = sharedSellRaw === "" ? NaN : Number(sharedSellRaw);
    if (
      !Validate.price(
        sharedBuy,
        sharedSell,
        "shoe-shared-buy",
        "shoe-shared-sell",
      )
    )
      return false;
    sorted.forEach((size) =>
      sizeRows.push({ size, qty: sharedQty, buy: sharedBuy, sell: sharedSell }),
    );
  } else {
    for (const size of sorted) {
      const qtyInput = UI.el("shr-qty-" + size);
      const qtyRaw = qtyInput?.value || "";
      const qty = qtyRaw === "" ? 0 : Number(qtyRaw);
      if (
        qtyInput?.validity.badInput ||
        !Number.isInteger(qty) ||
        qty < 0 ||
        qty > 999999
      ) {
        return Validate.fail(
          "Size " + size + ": enter a whole-number quantity from 0 to 999,999",
          "shr-qty-" + size,
        );
      }

      const buyRaw = UI.el("shr-buy-" + size)?.value || "";
      const sellRaw = UI.el("shr-sell-" + size)?.value || "";
      const buy = buyRaw === "" ? NaN : Number(buyRaw);
      const sell = sellRaw === "" ? NaN : Number(sellRaw);
      if (!Validate.price(buy, sell, "shr-buy-" + size, "shr-sell-" + size))
        return false;
      sizeRows.push({ size, qty, buy, sell });
    }
  }

  const allItms = await dbAll("items");
  const dedupKey =
    "shoe:" +
    String(baseCode || "").trim().toLowerCase() +
    ":" +
    sorted.map(String).join(",");
  const existingShoeSizes = await dbAll("shoe_sizes");
  const requestedCollection = allItms.find(
    (item) => String(item.id) === String(_shoeCollectionRestockItemId),
  );
  if (
    _shoeCollectionRestockItemId != null &&
    (!requestedCollection ||
      requestedCollection.code !== baseCode ||
      !isFootwearType(type))
  ) {
    _shoeCollectionRestockItemId = null;
  }
  let product = allItms.find((i) => {
    if (
      _shoeCollectionRestockItemId != null &&
      String(i.id) === String(_shoeCollectionRestockItemId)
    )
      return i.isShoe;
    if (!i.isShoe) return false;
    if (i.dedupKey) return i.dedupKey === dedupKey;
    const codeMatches =
      String(i.code || "").trim().toLowerCase() ===
      String(baseCode || "").trim().toLowerCase();
    if (!codeMatches) return false;
    const existingSizeSet = existingShoeSizes
      .filter(
        (size) =>
          String(size.itemId) === String(i.id) ||
          String(size.itemCode || "").trim().toLowerCase() ===
            String(baseCode || "").trim().toLowerCase(),
      )
      .map((size) => String(size.size))
      .filter(Boolean)
      .sort()
      .join(",");
    return existingSizeSet === sorted.map(String).sort().join(",");
  });

  const mutationAt = new Date().toISOString();
  if (!product) {
    product = {
      code: baseCode,
      name: baseName || type + " " + baseCode,
      type,
      category: type,
      isShoe: true,
      dedupKey,
      sizeSet: sorted.map(String).join(","),
      notes: productNotes,
      buyPrice: _shoeState.perSizeMode ? 0 : sharedBuy,
      sellPrice: _shoeState.perSizeMode ? 0 : sharedSell,
      profit: _shoeState.perSizeMode ? 0 : sharedSell - sharedBuy,
      qty: 0,
      createdAt: mutationAt,
      updatedAt: mutationAt,
    };
  } else {
    if (_shoeCollectionRestockItemId == null) {
      product.notes = productNotes;
      product.dedupKey = dedupKey;
      product.sizeSet = sorted.map(String).join(",");
    }
    product.updatedAt = mutationAt;
    if (_shoeCollectionRestockItemId == null && !_shoeState.perSizeMode) {
      product.buyPrice = sharedBuy;
      product.sellPrice = sharedSell;
      product.profit = sharedSell - sharedBuy;
    }
  }

  let saved = 0;
  let stockCost = 0;
  let stockQty = 0;
  const matchingShoeSizes = existingShoeSizes.filter(
    (size) =>
      String(size.itemCode || "").trim().toLowerCase() ===
        String(baseCode || "").trim().toLowerCase() ||
      (product.id != null && String(size.itemId) === String(product.id)),
  );
  const sizeRecords = [];
  const stockDeltas = [];
  for (const { size, qty, buy, sell } of sizeRows) {
    const codeSize = baseCode + "_" + size;
    const existingSize = findShoeSizeRecord(matchingShoeSizes, size);
    const nextSize = {
      ...(existingSize || {}),
      itemCode: baseCode,
      itemId: product.id,
      size,
      qty: (existingSize?.qty || 0) + qty,
      buyPrice: buy,
      sellPrice: sell,
      profit: sell - buy,
      codeSize,
      createdAt: existingSize?.createdAt || mutationAt,
      updatedAt: mutationAt,
    };
    sizeRecords.push(nextSize);
    stockDeltas.push({
      codeSize,
      size,
      delta: qty,
      reason: "receive",
      refId: `shoe-stock:${baseCode}:${codeSize}:${mutationAt}`,
    });
    saved++;
    stockCost += qty * buy;
    stockQty += qty;
  }

  if (saved === 0) {
    toast("Warning: No sizes saved - check quantity and price values", "err");
    return false;
  }

  const existingTotal = matchingShoeSizes.reduce(
    (total, size) => total + Number(size.qty || 0),
    0,
  );
  product.qty =
    existingTotal + sizeRows.reduce((total, row) => total + row.qty, 0);
  await persistFootwearMutationAtomically({
    item: product,
    sizes: sizeRecords,
    stockDeltas,
    actor: currentUser ? currentUser.username : "system",
  });

  const allSz = await getShoeSizes(baseCode);
  await recordStockInvestment(product, stockCost, stockQty, "Shoe stock");
  await markWishlistStockedForItem(product);
  fbSyncItem(product);

  if (_addFormPhotoData && product?.id) {
    await setItemPhoto(product.id, _addFormPhotoData);
  }

  for (const sz of allSz) await fbSyncShoeSize(sz);
  return saved;
}
window.saveShoeItems = saveShoeItems;

function toggleShoeSize(s) {
  if (_shoeState.lockedSizes.has(s)) return; // already in stock - restock-mode disables these
  if (_shoeState.sizes.has(s)) _shoeState.sizes.delete(s);
  else _shoeState.sizes.add(s);

  renderShoeSizeButtons();
  showShoePricingPanel();

  // If switching to persize and rows already rendered, rebuild them
  if (_shoeState.perSizeMode) renderShoeRows();
  renderShoeSummary();
  updateShoeCollectiveSummary();
}
window.toggleShoeSize = toggleShoeSize;

// ── Shoe size action handlers ─────────────────────────────────────
async function openShoeSizeRestock(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  closeShoeSizeActions();
  closeSheet();
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("edit-id").value = "shoe_restock_" + itemId + "_" + size;
    UI.el("f-size").value = size;
    UI.el("f-qty").value = "";
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    setAddTypeLocked(true);
    showRestockView({
      code: item.code,
      name: item.name,
      type: item.type,
      size,
      stock: sizeRec.qty || 0,
      stockUnit: " pcs",
      buy: sizeRec.buyPrice || item.buyPrice || 0,
      sell: sizeRec.sellPrice || item.sellPrice || 0,
    });
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeRestock = openShoeSizeRestock;

async function openShoeSizeEdit(itemId, size) {
  const item = await dbGet("items", itemId);
  if (!item) {
    toast("Item not found", "err");
    return;
  }
  const sizes = await getShoeSizes(item.code);
  const sizeRec =
    findShoeSizeRecord(sizes, size) ||
    (await ensureShoeSizeRecord(item, size));
  if (!sizeRec) {
    toast("Size record not found", "err");
    return;
  }
  showPage("add");
  setTimeout(() => {
    setAddFormType(item.type || "", { skipTypeChange: true });
    UI.el("f-code").value = item.code || "";
    UI.el("f-name").value = item.name || "";
    UI.el("f-notes").value = item.notes || "";
    UI.el("f-size").value = size;
    UI.el("f-qty").value = sizeRec.qty ?? "";
    UI.el("f-buy").value = sizeRec.buyPrice || "";
    UI.el("f-sell").value = sizeRec.sellPrice || "";
    UI.el("edit-id").value = "shoe_edit_" + itemId + "_" + size;
    onTypeChange();
    ["f-code", "f-name", "f-size"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.disabled = true;
        el.style.opacity = "0.45";
        el.style.cursor = "not-allowed";
      }
    });
    setAddTypeLocked(true);
    setSaveBtnLabel("Save size " + size);
    const _ml3 = UI.el("form-mode-label");
    if (_ml3) {
      _ml3.hidden = false;
      _ml3.textContent = "Edit size " + size + " - " + item.code;
    }
    updateProfitPreview();
  }, 100);
}
window.openShoeSizeEdit = openShoeSizeEdit;

async function closeShoeSizeActions() {
  const sheet = document.getElementById("shoe-size-action-sheet");
  if (sheet) sheet.classList.remove("open");
}
window.closeShoeSizeActions = closeShoeSizeActions;

function renderShoeRows() {
  const rows = document.getElementById("shoe-rows");
  if (!rows) return;
  if (!_shoeState.perSizeMode) {
    rows.innerHTML = "";
    return;
  }
  const sorted = _shoeState.sortedSizes;
  rows.innerHTML = sorted
    .map(
      (s) =>
        '<div class="shoe-row">' +
        '<span class="shoe-sz-lbl">' +
        s +
        "</span>" +
        '<input type="number" class="shoe-cell" id="shr-qty-' +
        s +
        '" min="0" inputmode="numeric" placeholder="Qty">' +
        '<input type="number" step="any" class="shoe-cell" id="shr-buy-' +
        s +
        '" min="0" inputmode="decimal" placeholder="BP">' +
        '<input type="number" step="any" class="shoe-cell" id="shr-sell-' +
        s +
        '" min="0" inputmode="decimal" placeholder="SP">' +
        "</div>",
    )
    .join("");
  updateShoeCollectiveSummary();
}


function renderShoeSummary() {
  const sorted = _shoeState.sortedSizes;
  const saveBtn = UI.el("save-btn");
  const panel = UI.el("shoe-size-panel");
  if (saveBtn && panel && panel.style.display !== "none" && sorted.length) {
    setSaveBtnLabel(
      "Save " + sorted.length + " size" + (sorted.length > 1 ? "s" : ""),
    );
  }
}

class ShoeState {
  constructor() {
    this.reset();
  }

  reset() {
    this.sizes = new Set(); // selected size numbers
    this.perSizeMode = false; // true = per-size pricing
    this.lockedSizes = new Set(); // sizes already in stock - not selectable (restock-mode)
  }

  // Add or remove a size
  toggleSize(s) {
    if (this.sizes.has(s)) this.sizes.delete(s);
    else this.sizes.add(s);
  }

  // Sorted array of selected sizes
  get sortedSizes() {
    return [...this.sizes].sort((a, b) => a - b);
  }

  // True if at least one size selected
  get hasSelection() {
    return this.sizes.size > 0;
  }
}

const _shoeState = new ShoeState();

let activeTypeFilter = "all";
let activeTrackingFilter = "all";
let currentDetailId = null;
let _addFormIsRecord = true; // Record Only is the default mode

function _pathIdsIndicateFootwear(pathIds) {
  if (!pathIds || !pathIds.length) return false;
  return pathIds.some((id) => {
    const rec = getTypeById(id);
    return rec && categoryRecordIsFootwear(rec);
  });
}

function _isFootwearAddFormActive() {
  return !!document
    .getElementById("page-add")
    ?.classList.contains("footwear-add-mode");
}

function syncAddCascadeFootwearDataset(pathIds) {
  const wrap = document.getElementById("f-type-cascade");
  if (!wrap) return;
  const ids = pathIds || _getAddCascadePathIds();
  const typeVal = (UI.el("f-type")?.value || "").trim();
  const footwear = !!(
    (typeVal && isFootwearType(typeVal)) ||
    _pathIdsIndicateFootwear(ids) ||
    _addTypeBreadcrumbIndicatesFootwear()
  );
  if (footwear) wrap.dataset.footwearMode = "1";
  else delete wrap.dataset.footwearMode;
}

function isAddFormFootwearContext() {
  const wrap = document.getElementById("f-type-cascade");
  if (wrap?.dataset.footwearMode === "1") return true;

  const type = (UI.el("f-type")?.value || "").trim();
  if (type && isFootwearType(type)) return true;

  const pathIds = _getAddCascadePathIds();
  if (_pathIdsIndicateFootwear(pathIds)) return true;

  if (getAddCascadePathRecords().some(categoryRecordIsFootwear)) return true;
  if (_addTypeBreadcrumbIndicatesFootwear()) return true;

  return false;
}

function showShoePricingPanel() {
  if (!_isFootwearAddFormActive()) return;
  const rowsWrap = document.getElementById("shoe-rows-wrap");
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  if (rowsWrap) rowsWrap.style.display = "block";
  if (sharedWrap && !_shoeState.perSizeMode)
    sharedWrap.style.display = "block";
}

function prepareShoeSizePickerUI() {
  renderShoeSizeButtons();
  showShoePricingPanel();
}

function revealShoeSizePickerUI() {
  prepareShoeSizePickerUI();
}

function applyAddFormFootwearUI(isShoe) {
  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("footwear-add-mode", !!isShoe);
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  const sizeField = document.getElementById("f-size-field");
  const modeToggle = document.getElementById("item-mode-toggle");
  const inRestock = pageAdd?.classList.contains("restock-mode");
  if (inRestock) {
    if (shoePanel) shoePanel.style.display = "none";
    if (stdPricing) stdPricing.style.display = "block";
    if (modeToggle) modeToggle.style.display = "none";
    return;
  }
  if (modeToggle) modeToggle.style.removeProperty("display");
  const showShoePanel = isShoe && !_addFormIsRecord;
  if (shoePanel) shoePanel.style.display = showShoePanel ? "block" : "none";
  if (stdPricing) stdPricing.style.display = showShoePanel ? "none" : "";
  // Hide the text size/variant field for footwear (sizes tracked externally)
  if (sizeField) sizeField.style.display = showShoePanel ? "none" : "";
  if (showShoePanel) prepareShoeSizePickerUI();
}

function itemMatchesTypeFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "incomplete") return !!item.incomplete;
  if ((item.type || "") === filterName) return true;
  const itemRec = getTypeRecord(item.type);
  const filterRec = getTypeRecord(filterName);
  if (itemRec && filterRec && isDescendantOfType(itemRec, filterRec.id))
    return true;
  return false;
}

function itemMatchesTrackingFilter(item, filterName) {
  if (filterName === "all") return true;
  if (filterName === "record") return item.isRecord !== false;
  if (filterName === "track") return item.isRecord === false;
  return false;
}

function setAddFormSubtitle(text) {
  const el = document.getElementById("add-form-sub");
  if (!el) return;
  const t = (text || "").trim();
  el.textContent = t;
  el.hidden = !t;
}

function setSaveBtnLabel(label, icon) {
  const sb = UI.el("save-btn");
  if (sb) {
    const ic = icon || "fa-check";
    sb.innerHTML = '<i class="fa-solid ' + ic + '"></i> ' + escapeHtml(label);
  }
  const saveOnlyBtn = UI.el("save-only-btn");
  if (saveOnlyBtn) {
    const editId = UI.el("edit-id")?.value || "";
    saveOnlyBtn.hidden =
      !!editId ||
      label === "Save" ||
      label === "Save new sizes";
  }
}

function setRestockBanner(show, message) {
  const banner = document.getElementById("restock-mode-banner");
  if (!banner) return;
  banner.style.display = "none";
}

function _mountRestockPricingSection() {
  const view = document.getElementById("restock-view");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!view || !stdPricing) return;
  if (!view.contains(stdPricing)) view.appendChild(stdPricing);
  stdPricing.style.display = "block";
  const shoePanel = document.getElementById("shoe-size-panel");
  if (shoePanel) shoePanel.style.display = "none";
}

function _unmountRestockPricingSection() {
  const flow = document.querySelector("#page-add .add-flow");
  const stdPricing = document.getElementById("std-pricing-section");
  if (!flow || !stdPricing) return;
  const entryCard = flow.querySelector(".add-entry-card");
  const view = document.getElementById("restock-view");
  if (entryCard && view?.contains(stdPricing)) {
    const footer = entryCard.querySelector(".add-footer");
    entryCard.insertBefore(stdPricing, footer || null);
  }
  stdPricing.style.removeProperty("display");
}

function showRestockView(meta) {
  const page = document.getElementById("page-add");
  const view = document.getElementById("restock-view");
  const flow = document.querySelector("#page-add .add-flow");
  if (page) page.classList.add("restock-mode");
  if (view) view.hidden = false;
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.display = "none";
        });
    }
  }
  _mountRestockPricingSection();

  const setCell = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val != null && val !== "" ? val : "-";
  };
  setCell("rs-code", meta.code);
  setCell("rs-name", meta.name);
  const typeObj = meta.type ? getTypeObj(meta.type) : null;
  setCell(
    "rs-category",
    typeObj ? (typeObj.emoji || "📦") + " " + meta.type : meta.type,
  );
  const sizeRow = document.getElementById("rs-size-row");
  if (sizeRow) sizeRow.hidden = meta.size == null;
  setCell("rs-size", meta.size != null ? String(meta.size) : "");
  const stockEl = document.getElementById("rs-stock");
  if (stockEl) {
    const stock = meta.stock != null ? meta.stock : null;
    stockEl.textContent = stock != null ? stock + (meta.stockUnit || "") : "-";
    stockEl.classList.toggle("rs-stock-out", stock === 0);
    stockEl.classList.toggle("rs-stock-ok", stock != null && stock > 0);
  }
  setCell("rs-buy", meta.buy != null ? fmt(meta.buy) : "-");
  setCell("rs-sell", meta.sell != null ? fmt(meta.sell) : "-");

  setRestockBanner(false);
  const ml = UI.el("form-mode-label");
  if (ml) {
    ml.hidden = false;
    ml.textContent =
      meta.size != null ? "Restock - Size " + meta.size : "Restock";
  }
  setAddFormSubtitle(
    meta.code ? meta.code + (meta.name ? " - " + meta.name : "") : "",
  );

  const sizeLabel = meta.size != null ? String(meta.size) : "";
  setSaveBtnLabel(
    sizeLabel ? "RESTOCK (" + sizeLabel + ")" : "RESTOCK",
    "fa-boxes-stacked",
  );
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_QTY_TITLE;

  const qtyEl = UI.el("f-qty");
  if (qtyEl) {
    qtyEl.placeholder = "Qty to add *";
    qtyEl.disabled = false;
    qtyEl.style.opacity = "1";
    qtyEl.style.cursor = "";
  }
  ["f-buy", "f-sell"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = false;
      el.style.opacity = "1";
      el.style.cursor = "";
    }
  });
  setTimeout(() => qtyEl?.focus(), 120);
}

function hideRestockView() {
  const page = document.getElementById("page-add");
  if (page) page.classList.remove("restock-mode");
  const view = document.getElementById("restock-view");
  if (view) view.hidden = true;
  _unmountRestockPricingSection();
  const flow = document.querySelector("#page-add .add-flow");
  if (flow) {
    const entryCard = flow.querySelector(".add-entry-card");
    if (entryCard) {
      entryCard.style.removeProperty("display");
      entryCard
        .querySelectorAll(".add-entry-toolbar, .add-entry-fields, #shoe-size-panel")
        .forEach((el) => {
          el.style.removeProperty("display");
        });
    }
  }
  const pricingTitle = document.querySelector(
    "#std-pricing-section .add-card-title",
  );
  if (pricingTitle) pricingTitle.innerHTML = _RESTOCK_PRICING_TITLE;
  const qtyEl = UI.el("f-qty");
  if (qtyEl) qtyEl.placeholder = "How many items are in stock?";
  if (typeof onTypeChange === "function") onTypeChange();
}

function resetShoeUiPanels() {
  _shoeState.perSizeMode = false;
  if (typeof setShoeMode === "function") setShoeMode("shared");
  const picker = document.getElementById("shoe-size-picker");
  if (picker) picker.hidden = true;
  const sharedWrap = document.getElementById("shoe-shared-wrap");
  const perSizeWrap = document.getElementById("shoe-per-size-wrap");
  if (sharedWrap) sharedWrap.style.display = "block";
  if (perSizeWrap) perSizeWrap.style.display = "none";
  const szWrap = UI.el("shoe-rows-wrap");
  if (!_isFootwearAddFormActive() && szWrap) szWrap.style.display = "none";
  renderShoeSizeButtons();
  showShoePricingPanel();
}

function renderTypeChips() {
  const chipContainers = document.querySelectorAll("[data-stocklist-chips]");
  if (!chipContainers.length) return;
  const topActive = types
    .filter((t) => t.parentId == null && isCategoryActive(t))
    .sort(_sortTypes);
  const options = [
    { value: "all", label: "All items" },
    {
      value: "incomplete",
      label: "Incomplete",
    },
    ...topActive.map((type) => ({
      value: type.name,
      label: type.name,
    })),
  ];
  const selectedOption =
    options.find((option) => option.value === activeTypeFilter) || options[0];
  if (activeTypeFilter !== selectedOption.value)
    activeTypeFilter = selectedOption.value;
  chipContainers.forEach((chips) => {
    chips.innerHTML = `
      <div class="inventory-category-filter-group">
        <div class="inventory-category-navigation">
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="-1"
            aria-label="Scroll categories backward"
            title="Previous categories"
            disabled
          ><i class="fa-solid fa-chevron-left" aria-hidden="true"></i></button>
          <div class="inventory-filter-bar" data-category-filter-scroll role="group" aria-label="Filter stock by category">
          ${options
            .map(
              (option) => `
                <button
                  type="button"
                  class="inventory-category-chip${activeTypeFilter === option.value ? " active" : ""}"
                  data-type-filter="${escapeHtml(option.value)}"
                  aria-pressed="${activeTypeFilter === option.value}"
                >${escapeHtml(option.label)}</button>`,
            )
            .join("")}
          </div>
          <button
            type="button"
            class="inventory-category-scroll-button"
            data-category-scroll="1"
            aria-label="Scroll categories forward"
            title="Next categories"
            disabled
          ><span aria-hidden="true">&gt;</span></button>
        </div>
      </div>`;
    chips.querySelectorAll("[data-type-filter]").forEach((button) => {
      button.addEventListener("click", () =>
        setTypeFilter(button.dataset.typeFilter),
      );
    });
    chips
      .querySelectorAll(".inventory-category-navigation")
      .forEach((navigation) => {
        const scroller = navigation.querySelector(
          "[data-category-filter-scroll]",
        );
        scroller.addEventListener(
          "scroll",
          () => updateCategoryScrollButtons(navigation),
          { passive: true },
        );
        updateCategoryScrollButtons(navigation);
      });
  });
}

function setTrackingFilter(name) {
  if (!["all", "record", "track"].includes(name)) return;
  activeTrackingFilter = name;
  renderList();
}

function setTypeFilter(name) {
  activeTypeFilter = name;
  renderList();
  requestAnimationFrame(() => {
    document
      .querySelectorAll('[data-category-filter-scroll]')
      .forEach((scroller) => {
        const button = Array.from(
          scroller.querySelectorAll("[data-type-filter]"),
        ).find(
          (chip) => chip.dataset.typeFilter === name,
        );
        if (!button) return;
        const scrollerRect = scroller.getBoundingClientRect();
        const buttonRect = button.getBoundingClientRect();
        if (
          buttonRect.left < scrollerRect.left ||
          buttonRect.right > scrollerRect.right
        ) {
          scroller.scrollTo({
            left:
              scroller.scrollLeft +
              buttonRect.left -
              scrollerRect.left -
              (scrollerRect.width - buttonRect.width) / 2,
            behavior: "smooth",
          });
        }
      });
  });
}

function updateProfitPreview() {
  const buy = parsePriceInput(UI.el("f-buy")?.value) || 0;
  const sell = parsePriceInput(UI.el("f-sell")?.value) || 0;
  const sellMin = parsePriceInput(UI.el("f-sell-min")?.value) || 0;
  const qty = parseInt(UI.el("f-qty")?.value) || 0;
  const preview = UI.el("profit-preview");
  if (!preview) return;

  if (buy > 0 && sell > 0) {
    const profitMax = sell - buy;
    const profitMin = sellMin > 0 ? sellMin - buy : profitMax;
    const hasRange = sellMin > 0 && sellMin < sell;
    const marginMax = ((profitMax / sell) * 100).toFixed(1);
    const colorMax = profitMax >= 0 ? "var(--green)" : "var(--red)";
    const colorMin = profitMin >= 0 ? "var(--green)" : "var(--red)";

    const ppProfit = document.getElementById("pp-profit");
    const ppMargin = document.getElementById("pp-margin");
    const ppTotal = document.getElementById("pp-total");
    const ppTotalRow = document.getElementById("pp-total-row");

    if (ppProfit) {
      ppProfit.textContent = hasRange
        ? (profitMin >= 0 ? "+" : "") +
          fmt(profitMin) +
          " – " +
          (profitMax >= 0 ? "+" : "") +
          fmt(profitMax)
        : (profitMax >= 0 ? "+" : "") + fmt(profitMax);
      ppProfit.style.color = colorMin;
    }
    if (ppMargin) {
      ppMargin.textContent = marginMax + "%";
      ppMargin.style.color = profitMax >= 0 ? "var(--accent)" : "var(--red)";
    }

    if (qty > 0) {
      if (ppTotal) {
        ppTotal.textContent = hasRange
          ? (profitMin >= 0 ? "+" : "") +
            fmt(profitMin * qty) +
            " – " +
            (profitMax >= 0 ? "+" : "") +
            fmt(profitMax * qty)
          : (profitMax >= 0 ? "+" : "") + fmt(profitMax * qty);
        ppTotal.style.color = colorMin;
      }
      if (ppTotalRow) ppTotalRow.style.display = "";
    } else {
      if (ppTotalRow) ppTotalRow.style.display = "none";
    }

    const ppBuy = document.getElementById("pp-buy");
    const ppSell = document.getElementById("pp-sell");
    if (ppBuy) ppBuy.textContent = fmt(buy);
    if (ppSell)
      ppSell.textContent = hasRange
        ? fmt(sellMin) + " – " + fmt(sell)
        : fmt(sell);

    preview.style.display = "block";
  } else {
    preview.style.display = "none";
  }
}

function triggerPhotoUpload(itemId, event) {
  event.stopPropagation();
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      await setItemPhoto(itemId, dataUrl);
      renderList();
      toast("Photo saved", "ok");
    },
  });
}

function triggerAddPhotoUpload() {
  showImagePickerSheet({
    title: "Item photo",
    photoPreset: "item",
    onPick: async (dataUrl) => {
      _addFormPhotoData = dataUrl;
      const photoImg = document.getElementById("add-photo-img");
      const placeholder = document.getElementById("add-photo-placeholder");
      const removeBtn = document.getElementById("add-photo-remove");
      if (photoImg) {
        photoImg.src = _addFormPhotoData;
        photoImg.style.display = "block";
      }
      if (placeholder) placeholder.style.display = "none";
      if (removeBtn) removeBtn.style.display = "block";
      const pv = _photoViewerRegistry.get("add");
      if (pv) requestAnimationFrame(() => pv.reset());
      toast("Photo ready", "ok");
    },
  });
}

function removeAddPhoto(event) {
  event.stopPropagation();
  _addFormPhotoData = null;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = "";
    photoImg.style.display = "none";
  }
  if (placeholder) placeholder.style.display = "flex";
  if (removeBtn) removeBtn.style.display = "none";
}

function applyAddFormPhotoPreview(dataUrl) {
  if (!dataUrl) {
    clearAddFormPhoto();
    return;
  }
  _addFormPhotoData = dataUrl;
  const photoImg = document.getElementById("add-photo-img");
  const placeholder = document.getElementById("add-photo-placeholder");
  const removeBtn = document.getElementById("add-photo-remove");
  if (photoImg) {
    photoImg.src = dataUrl;
    photoImg.style.display = "block";
  }
  if (placeholder) placeholder.style.display = "none";
  if (removeBtn) removeBtn.style.display = "block";
  const pv = _photoViewerRegistry.get("add");
  if (pv) requestAnimationFrame(() => pv.reset());
}

function clearAddFormPhoto() {
  _addFormPhotoData = null;
  const el = document.getElementById("add-photo-img");
  const ph = document.getElementById("add-photo-placeholder");
  const rb = document.getElementById("add-photo-remove");
  if (el) {
    el.src = "";
    el.style.display = "none";
  }
  if (ph) ph.style.display = "flex";
  if (rb) rb.style.display = "none";
}

async function updateLowStockBadge() {
  try {
    const items = await dbAll("items");
    const badge = document.getElementById("low-stock-badge");
    // low stock badge removed from header
  } catch (e) {
    console.error("[updateLowStockBadge]", e);
    toast("Error: " + e.message, "err");
  }
}

function onInventorySearch(val, source) {
  document.querySelectorAll("[data-stocklist]").forEach((component) => {
    const search = component.querySelector("[data-stocklist-search]");
    const clearButton = component.querySelector(
      "[data-stocklist-search-clear]",
    );
    if (search && search !== source) search.value = val;
    if (clearButton) clearButton.style.display = val ? "flex" : "none";
  });
  renderList();
  if (source?.closest("[data-stocklist-sales]")) {
    onSellSearch(val, source);
  }
}

function clearInventorySearch(trigger) {
  const component = trigger?.closest("[data-stocklist]");
  const inp =
    component?.querySelector("[data-stocklist-search]") ||
    document.querySelector("[data-stocklist-search]");
  if (inp) {
    inp.value = "";
    onInventorySearch("", inp);
    inp.focus();
  } else {
    renderList();
  }
}

function toggleTypeGroup(parentTypeId) {
  if (_expandedTypeGroups.has(parentTypeId)) {
    _expandedTypeGroups.delete(parentTypeId);
  } else {
    _expandedTypeGroups.add(parentTypeId);
  }
  renderList();
}

function renderItemUnitOptions(preferredUnit) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;

  const activeUnits = getActiveUnits();
  const selectedUnit = preferredUnit || valueInput.value;
  picker.replaceChildren();
  if (!activeUnits.length) {
    valueInput.value = "";
    const empty = document.createElement("span");
    empty.className = "item-unit-empty";
    empty.textContent = "No active units";
    picker.appendChild(empty);
    return;
  }

  const currentUnit = activeUnits.some((unit) => unit.abbr === selectedUnit)
    ? selectedUnit
    : activeUnits[0].abbr;
  valueInput.value = currentUnit;
  activeUnits.forEach((unit) => {
    const card = document.createElement("label");
    const selected = unit.abbr === currentUnit;
    card.className = "item-unit-card" + (selected ? " is-selected" : "");
    card.title = unit.name;

    const radio = document.createElement("input");
    radio.className = "item-unit-radio";
    radio.type = "radio";
    radio.name = "f-unit-option";
    radio.value = unit.abbr;
    radio.checked = selected;
    radio.setAttribute("aria-label", unit.name);
    radio.addEventListener("change", () => selectItemUnit(unit.abbr));

    const abbr = document.createElement("span");
    abbr.textContent = unit.abbr;
    card.append(radio, abbr);
    picker.appendChild(card);
  });
}

function selectItemUnit(abbr) {
  const valueInput = document.getElementById("f-unit");
  const picker = document.getElementById("f-unit-picker");
  if (!valueInput || !picker) return;
  if (!getActiveUnits().some((unit) => unit.abbr === abbr)) return;

  valueInput.value = abbr;
  picker.querySelectorAll(".item-unit-radio").forEach((radio) => {
    const selected = radio.value === abbr;
    radio.checked = selected;
    radio.closest(".item-unit-card")?.classList.toggle("is-selected", selected);
  });
}

function setItemMode(isRecord) {
  _addFormIsRecord = !!isRecord;

  const pageAdd = document.getElementById("page-add");
  if (pageAdd) pageAdd.classList.toggle("record-only-mode", !!isRecord);

  // Sync checkbox state (called programmatically during clearForm)
  const toggleInput = document.getElementById("mode-toggle-input");
  if (toggleInput) toggleInput.checked = !isRecord;

  // Highlight the active label
  const modeBar = document.getElementById("item-mode-toggle");
  const optRecord = document.getElementById("mode-opt-record");
  const optTrack = document.getElementById("mode-opt-track");
  if (optRecord) optRecord.classList.toggle("mode-opt-active", !!isRecord);
  if (optTrack) optTrack.classList.toggle("mode-opt-active", !isRecord);
  if (modeBar) modeBar.classList.toggle("record-mode", !!isRecord);

  // Show/hide qty and keep the mode guidance beside the switch.
  const qtyField = document.getElementById("f-stock-row");
  renderItemUnitOptions();
  const recordNote = document.getElementById("record-mode-note");
  const recordMessage = document.getElementById("record-mode-message");
  if (recordMessage) {
    recordMessage.textContent = isRecord
      ? "Qty not tracked - item always shows as available for sale."
      : "Qty is tracked - ALWAYS enter the correct item quantities.";
  }
  if (recordNote) recordNote.classList.toggle("track-mode-note", !isRecord);
  if (isRecord) {
    if (qtyField) qtyField.style.display = "none";
    const qtyEl = document.getElementById("f-qty");
    if (qtyEl) qtyEl.value = "0";
  } else {
    if (qtyField) qtyField.style.removeProperty("display");
  }

  // Re-evaluate shoe panel visibility — toggling mode on a footwear category
  // must show/hide sizes immediately without waiting for onTypeChange
  applyAddFormFootwearUI(isAddFormFootwearContext());
}

function onTypeChange() {
  const typeEl = UI.el("f-type");
  const type = typeEl ? String(typeEl.value || "").trim() : "";
  const shoePanel = UI.el("shoe-size-panel");
  const stdPricing = UI.el("std-pricing-section");
  if (!shoePanel || !stdPricing) return;

  const isShoe = isAddFormFootwearContext();
  if (isShoe && _addFormIsRecord && !UI.el("edit-id")?.value) {
    setItemMode(false);
  }
  _lastAddFormType = type;

  if (isShoe !== _addFormWasFootwear) {
    _shoeState.reset();
    if (!isShoe) resetShoeUiPanels();
    _preloadShoeCode = "";
  }
  _addFormWasFootwear = isShoe;

  applyAddFormFootwearUI(isShoe);
}

function getShoeSizeRange() {
  return SHOE_SIZE_RANGE_DEFAULTS;
}
