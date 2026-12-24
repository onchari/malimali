/* ===== sales-service.js ===== */
/* Sale persistence owner. UI/controller functions remain in Sales/sales.js. */

function persistSaleAtomically({
  item,
  shoeSize = null,
  sale,
  delta,
  actor,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasShoeSize =
      !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const hasLedger =
      db.objectStoreNames.contains("stock_moves") && Number(delta) !== 0;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["items", "sales"];
    if (hasShoeSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const saleStore = tx.objectStore("sales");
      const ledgerStore = hasLedger ? tx.objectStore("stock_moves") : null;
      const shoeSizeStore = hasShoeSize ? tx.objectStore("shoe_sizes") : null;
      const saleRequest = saleStore.add(sale);
      const itemRequest = itemStore.get(item.id);
      const shoeSizeRequest = hasShoeSize
        ? shoeSizeStore.get(shoeSize.id)
        : null;
      const shoeSizesRequest = hasShoeSize ? shoeSizeStore.getAll() : null;
      const movesRequests = hasLedger
        ? _stockMoveItemKeys(item.id).map((key) =>
            ledgerStore.index("idx_item_id").getAll(key),
          )
        : [];
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let saleId;
      let moves = [];
      let state;
      let persistedItem;
      let persistedShoeSize;
      let persistedShoeSizes = [];
      let itemReady = false;
      let shoeSizeReady = !hasShoeSize;
      let shoeSizesReady = !hasShoeSize;
      let loadedMoveRequests = 0;
      let finalized = false;
      let operationError = null;

      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };

      const finalize = () => {
        if (
          finalized ||
          saleId == null ||
          !itemReady ||
          !shoeSizeReady ||
          !shoeSizesReady ||
          loadedMoveRequests < movesRequests.length ||
          (syncable && state === undefined)
        )
          return;
        finalized = true;
        try {
          if (!persistedItem || (hasShoeSize && !persistedShoeSize)) {
            fail(new Error("Inventory item is no longer available"));
            return;
          }
          const currentStockRecord = hasShoeSize
            ? persistedShoeSize
            : persistedItem;
          const currentQty = Math.max(0, Number(currentStockRecord.qty) || 0);
          const saleDelta = Number(delta);
          if (!Number.isFinite(saleDelta)) {
            fail(new Error("Sale quantity is invalid"));
            return;
          }
          if (saleDelta < 0) {
            if (isStockRecordOnly(persistedItem, persistedShoeSize)) {
              fail(new Error("Stock tracking changed. Reopen the sale and try again."));
              return;
            }
            if (currentQty + saleDelta < 0) {
              fail(
                new Error(
                  "Only " + currentQty + " in stock - cannot sell " + -saleDelta,
                ),
              );
              return;
            }
          }

          sale.id = saleId;
          sale.fbId = sale.fbId || stableSaleFbId(sale);
          const saleRef = `sale:${sale.fbId}`;
          const now = new Date().toISOString();
          const nextQty = Math.max(0, currentQty + saleDelta);
          const persistedItemToSave = { ...persistedItem, ...item };
          let persistedShoeSizeToSave = null;
          if (hasShoeSize) {
            persistedShoeSizeToSave = {
              ...persistedShoeSize,
              ...shoeSize,
              qty: nextQty,
              qtyCache: nextQty,
            };
            const currentSizeId = String(persistedShoeSize.id);
            persistedItemToSave.qty = persistedShoeSizes.reduce(
              (total, size) => {
                if (String(size.itemId) !== String(persistedItem.id)) return total;
                const qty =
                  String(size.id) === currentSizeId
                    ? nextQty
                    : Number(size.qty || 0);
                return (
                  total +
                  (isStockRecordOnly(persistedItemToSave, size) ? 0 : qty)
                );
              },
              0,
            );
            persistedItemToSave.qtyCache = persistedItemToSave.qty;
          } else if (saleDelta < 0) {
            persistedItemToSave.qty = nextQty;
            persistedItemToSave.qtyCache = nextQty;
          }

          const matchingMoves = moves.filter(
            (existing) =>
              String(existing.itemId) === String(persistedItem.id) &&
              (hasShoeSize
                ? String(existing.sizeId) === String(persistedShoeSize.id)
                : existing.sizeId == null || existing.sizeId === ""),
          );
          const ledgerQty = matchingMoves.reduce(
            (total, existing) => total + Number(existing.delta || 0),
            0,
          );
          const balanceDelta = currentQty - ledgerQty;
          let balanceMove = null;
          if (hasLedger && Math.abs(balanceDelta) >= 0.000001) {
            const balanceMoveId = _saleStockMoveId(
              "reconcile",
              sale.fbId,
            );
            balanceMove = {
              id: balanceMoveId,
              itemId: String(persistedItem.id),
              sizeId: hasShoeSize ? String(persistedShoeSize.id) : null,
              saleFbId: sale.fbId,
              delta: balanceDelta,
              reason: "reconcile",
              refId: saleRef + ":balance",
              actor: String(actor || _syncClient()),
              source: "repair",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: balanceMoveId,
            };
          }
          const moveId = _saleStockMoveId("sale", sale.fbId);
          const move = {
            id: moveId,
            itemId: String(persistedItem.id),
            sizeId: hasShoeSize ? String(persistedShoeSize.id) : null,
            saleFbId: sale.fbId,
            delta: saleDelta,
            reason: "sale",
            refId: saleRef,
            actor: String(actor || _syncClient()),
            source: "app",
            createdAt: now,
            _hlc: _nextHlc(),
            _serverUpdatedAt: now,
            fbId: moveId,
          };

          itemStore.put(persistedItemToSave);
          if (hasShoeSize) shoeSizeStore.put(persistedShoeSizeToSave);
          if (!syncable) saleStore.put(sale);
          if (hasLedger) {
            if (balanceMove) ledgerStore.put(balanceMove);
            ledgerStore.put(move);
          }

          if (syncable) {
            const meta = state || {
              key: "state",
              clock: 0,
              clientId: _syncClient(),
            };
            let clock = Math.max(Number(meta.clock) || 0, _syncClock);
            const queue = (store, record) => {
              _prepareSyncRecord(store, record);
              clock += 1;
              record._syncMutationId = _syncUuid();
              record._syncVersion = clock;
              record._syncClient = _syncClient();
              record._syncUpdatedAt = now;
              record._syncDeleted = false;
              tx.objectStore(store).put(record);
              tx.objectStore("sync_queue").add(
                _queueRecord(store, record, "upsert", clock, now),
              );
            };
            queue("items", persistedItemToSave);
            if (hasShoeSize) queue("shoe_sizes", persistedShoeSizeToSave);
            queue("sales", sale);
            if (hasLedger) {
              if (balanceMove) queue("stock_moves", balanceMove);
              queue("stock_moves", move);
            }
            tx.objectStore("sync_meta").put({
              ...meta,
              key: "state",
              clock,
              clientId: _syncClient(),
              updatedAt: now,
            });
            _syncClock = clock;
          }
        } catch (error) {
          fail(error);
        }
      };

      saleRequest.onsuccess = (event) => {
        saleId = event.target.result;
        finalize();
      };
      itemRequest.onsuccess = (event) => {
        persistedItem = event.target.result;
        itemReady = true;
        finalize();
      };
      if (shoeSizeRequest) {
        shoeSizeRequest.onsuccess = (event) => {
          persistedShoeSize = event.target.result;
          shoeSizeReady = true;
          finalize();
        };
        shoeSizesRequest.onsuccess = (event) => {
          persistedShoeSizes = event.target.result || [];
          shoeSizesReady = true;
          finalize();
        };
      }
      for (const movesRequest of movesRequests) {
        movesRequest.onsuccess = (event) => {
          const records = event.target.result || [];
          const byId = new Map(moves.map((move) => [String(move.id), move]));
          for (const move of records) byId.set(String(move.id), move);
          moves = Array.from(byId.values());
          loadedMoveRequests += 1;
          finalize();
        };
      }
      if (!movesRequests.length) finalize();
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          finalize();
        };
      } else {
        state = null;
      }
      tx.onerror = (event) => {
        if (operationError) return;
        reject(event.target.error || tx.error || new Error("Stock read failed"));
      };
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve(sale.id);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistQuickSaleWithoutInventory(sale) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const salesStore = tx.objectStore("sales");
      const saleRequest = salesStore.add(sale);
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let saleId;
      let state;
      let saleReady = false;
      let stateReady = !syncable;
      let finalized = false;
      let operationError = null;
      let result = null;

      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };
      const finalize = () => {
        if (finalized || !saleReady || !stateReady) return;
        finalized = true;
        try {
          sale.id = saleId;
          sale.fbId = stableSaleFbId(sale);
          if (syncable) {
            const meta = state || {
              key: "state",
              clock: 0,
              clientId: _syncClient(),
            };
            const clock = Math.max(Number(meta.clock) || 0, _syncClock) + 1;
            const now = new Date().toISOString();
            _prepareSyncRecord("sales", sale);
            sale._syncMutationId = _syncUuid();
            sale._syncVersion = clock;
            sale._syncClient = _syncClient();
            sale._syncUpdatedAt = now;
            sale._syncDeleted = false;
            tx.objectStore("sync_queue").add(
              _queueRecord("sales", sale, "upsert", clock, now),
            );
            tx.objectStore("sync_meta").put({
              ...meta,
              key: "state",
              clock,
              clientId: _syncClient(),
              updatedAt: now,
            });
            _syncClock = clock;
          }
          salesStore.put(sale);
          result = sale;
        } catch (error) {
          fail(error);
        }
      };

      saleRequest.onsuccess = (event) => {
        saleId = event.target.result;
        saleReady = true;
        finalize();
      };
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || null;
          stateReady = true;
          finalize();
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Quick sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve(result);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistQuickSellAtomically({
  item,
  sale,
  addToInventory = true,
} = {}) {
  if (!addToInventory && item.id == null) {
    Object.assign(sale, {
      itemId: null,
      itemCode: String(item.code || "").trim(),
      itemName: item.name,
      itemType: String(item.type || "").trim(),
      buyPrice: item.buyPrice == null ? null : Number(item.buyPrice),
      profit:
        item.buyPrice == null
          ? 0
          : Number(sale.qty) * (Number(sale.sellPrice) - Number(item.buyPrice)),
      unaccounted: true,
      offStock: true,
      soldBy: currentUser ? currentUser.username : "system",
      businessDate:
        sale.businessDate ||
        (() => {
          const parts = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Africa/Nairobi",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(new Date());
          const values = Object.fromEntries(
            parts.map((part) => [part.type, part.value]),
          );
          return `${values.year}-${values.month}-${values.day}`;
        })(),
      date: new Date().toISOString(),
    });
    return persistQuickSaleWithoutInventory(sale).then((savedSale) => ({
      item: null,
      sale: savedSale,
    }));
  }
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["items", "sales", "wishlist"];
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      const itemStore = tx.objectStore("items");
      const itemsRequest = itemStore.getAll();
      const stateRequest = syncable
        ? tx.objectStore("sync_meta").get("state")
        : null;
      let records;
      let state;
      let recordsReady = false;
      let stateReady = !syncable;
      let finalized = false;
      let operationError = null;
      let result = null;
      const fail = (error) => {
        operationError =
          error instanceof Error ? error : new Error(String(error));
        try {
          tx.abort();
        } catch (_) {
          reject(operationError);
        }
      };
      const queueSyncRecords = (entries) => {
        if (!syncable) return;
        const meta = state || {
          key: "state",
          clock: 0,
          clientId: _syncClient(),
        };
        let clock = Math.max(Number(meta.clock) || 0, _syncClock);
        const now = new Date().toISOString();
        entries.forEach(([collection, record]) => {
          _prepareSyncRecord(collection, record);
          clock += 1;
          record._syncMutationId = _syncUuid();
          record._syncVersion = clock;
          record._syncClient = _syncClient();
          record._syncUpdatedAt = now;
          record._syncDeleted = false;
          tx.objectStore(collection).put(record);
          tx.objectStore("sync_queue").add(
            _queueRecord(collection, record, "upsert", clock, now),
          );
        });
        tx.objectStore("sync_meta").put({
          ...meta,
          key: "state",
          clock,
          clientId: _syncClient(),
          updatedAt: now,
        });
        _syncClock = clock;
      };
      const finalize = () => {
        if (finalized || !recordsReady || !stateReady) return;
        finalized = true;
        try {
          const normalizeName = (value) =>
            String(value || "")
              .trim()
              .replace(/\s+/g, " ")
              .toLowerCase();
          const selectedId = item.id == null ? null : Number(item.id);
          const selected =
            selectedId == null
              ? null
              : records.find((record) => Number(record.id) === selectedId);
          if (selectedId != null && (!selected || !selected.incomplete))
            throw new Error(
              "This item is no longer incomplete. Search inventory again.",
            );
          const duplicate = records.find(
            (record) => normalizeName(record.name) === normalizeName(item.name),
          );
          if (
            selected &&
            duplicate &&
            Number(duplicate.id) !== Number(selected.id)
          )
            throw new Error("Another inventory item already has that name.");
          if (!selected && duplicate && !duplicate.incomplete)
            throw new Error(
              "This item is already in inventory. Search for it and sell it from there.",
            );
          const finalItem = selected ||
            duplicate || { createdAt: new Date().toISOString() };
          const creating = !selected && !duplicate;
          const updateItem = creating || !!selected || !!duplicate?.incomplete;
          const isRecord = item.isRecord !== false;
          const stockQty = Number(item.stockQty ?? 0);
          const saleQty = Number(sale.qty);
          if (!isRecord && (!Number.isInteger(stockQty) || stockQty < saleQty))
            throw new Error(
              "Stock quantity must be at least the quantity being sold.",
            );
          if (creating) {
            finalItem.name = item.name;
            finalItem.qty = isRecord ? 0 : stockQty - saleQty;
            finalItem.isRecord = isRecord;
            finalItem.source = "off-stock-sale";
          } else if (updateItem) {
            finalItem.name = item.name;
            finalItem.isRecord = isRecord;
            finalItem.qty = isRecord ? 0 : stockQty - saleQty;
          }
          const suppliedCode = String(item.code || "").trim();
          if (suppliedCode) {
            const codeOwner = records.find(
              (record) =>
                record.code === suppliedCode &&
                Number(record.id) !== Number(finalItem.id),
            );
            if (codeOwner)
              throw new Error(
                "That code is already assigned to another inventory item.",
              );
            finalItem.code = suppliedCode;
          } else if (creating) {
            delete finalItem.code;
          }
          const suppliedType = String(item.type || "").trim();
          if (suppliedType) {
            const selectedType = types.find(
              (type) => type.name === suppliedType,
            );
            if (
              !selectedType ||
              !isCategoryActive(selectedType) ||
              _categoryHasActiveChildren(selectedType.id)
            )
              throw new Error("Choose an active item category.");
            finalItem.type = selectedType.name;
          } else if (creating) {
            delete finalItem.type;
          }
          if (item.buyPrice !== null && item.buyPrice !== undefined) {
            finalItem.buyPrice = Number(item.buyPrice);
            finalItem.buy = Number(item.buyPrice);
          } else if (updateItem) {
            finalItem.buyPrice = null;
            finalItem.buy = null;
          }
          if (updateItem) {
            finalItem.sellPrice = Number(item.sellPrice);
            finalItem.sell = Number(item.sellPrice);
            const knownBuy = finalItem.buyPrice ?? finalItem.buy;
            finalItem.profit =
              knownBuy == null ||
              !Number.isFinite(Number(knownBuy)) ||
              Number(knownBuy) < 0
                ? 0
                : Number(item.sellPrice) - Number(knownBuy);
          }
          const knownBuyPrice = finalItem.buyPrice ?? finalItem.buy;
          const knownSellPrice = finalItem.sellPrice ?? finalItem.sell;
          const requiredMissing = [];
          if (!String(finalItem.name || "").trim())
            requiredMissing.push("name");
          if (!String(finalItem.type || "").trim())
            requiredMissing.push("category");
          if (!String(finalItem.code || "").trim())
            requiredMissing.push("code");
          if (
            knownBuyPrice == null ||
            !Number.isFinite(Number(knownBuyPrice)) ||
            Number(knownBuyPrice) < 0
          )
            requiredMissing.push("buyPrice");
          if (
            knownSellPrice == null ||
            !Number.isFinite(Number(knownSellPrice)) ||
            Number(knownSellPrice) < 0
          )
            requiredMissing.push("sellPrice");
          if (updateItem) {
            finalItem.incomplete = requiredMissing.length > 0;
            finalItem.missingFields = requiredMissing;
            finalItem.updatedAt = new Date().toISOString();
            finalItem.updatedBy = currentUser ? currentUser.username : "system";
            finalItem.source = finalItem.source || "off-stock-sale";
            if (!finalItem.fbId) {
              finalItem.fbId = finalItem.code
                ? stableItemFbId(finalItem)
                : "itm_offstock_" + _syncUuid();
            }
          }

          const buyKnown =
            knownBuyPrice != null &&
            Number.isFinite(Number(knownBuyPrice)) &&
            Number(knownBuyPrice) >= 0;
          const saleBuyPrice = buyKnown ? Number(knownBuyPrice) : null;
          Object.assign(sale, {
            itemId: finalItem.id == null ? null : finalItem.id,
            itemCode: finalItem.code || "",
            itemName: finalItem.name || item.name,
            itemType: finalItem.type || "",
            buyPrice: saleBuyPrice,
            profit: buyKnown
              ? Number(sale.qty) * (Number(sale.sellPrice) - saleBuyPrice)
              : 0,
            unaccounted: true,
            offStock: true,
            soldBy: currentUser ? currentUser.username : "system",
            businessDate:
              sale.businessDate ||
              (() => {
                const parts = new Intl.DateTimeFormat("en-CA", {
                  timeZone: "Africa/Nairobi",
                  year: "numeric",
                  month: "2-digit",
                  day: "2-digit",
                }).formatToParts(new Date());
                const values = Object.fromEntries(
                  parts.map((part) => [part.type, part.value]),
                );
                return `${values.year}-${values.month}-${values.day}`;
              })(),
            date: new Date().toISOString(),
          });
          const monitorRow = {
            monitorId: null,
            saleId: null,
            itemId: finalItem.id == null ? null : finalItem.id,
            name: finalItem.name || item.name,
            code: finalItem.code || "",
            type: finalItem.type || "",
            qty: Number(sale.qty),
            estimatedCost: buyKnown ? saleBuyPrice * Number(sale.qty) : null,
            note: "Sold before stock count",
            status: "needs-restock",
            source: "sale-monitor",
            createdAt: new Date().toISOString(),
            createdBy: currentUser ? currentUser.username : "system",
          };
          if (creating) {
            const addItemRequest = itemStore.add(finalItem);
            addItemRequest.onsuccess = (event) => {
              finalItem.id = event.target.result;
              sale.itemId = finalItem.id;
              monitorRow.itemId = finalItem.id;
              if (!finalItem.code)
                finalItem.fbId =
                  "itm_offstock_" + String(finalItem.id) + "_" + _syncUuid();
              else finalItem.fbId = stableItemFbId(finalItem);
              itemStore.put(finalItem);
              addSaleAndMonitor(finalItem, monitorRow);
            };
          } else {
            sale.itemId = finalItem.id;
            monitorRow.itemId = finalItem.id;
            if (updateItem) itemStore.put(finalItem);
            addSaleAndMonitor(finalItem, monitorRow, updateItem);
          }
        } catch (error) {
          fail(error);
        }
      };

      const addSaleAndMonitor = (finalItem, monitorRow, includeItem = true) => {
        try {
          const saleRequest = tx.objectStore("sales").add(sale);
          saleRequest.onsuccess = (event) => {
            sale.id = event.target.result;
            sale.fbId = stableSaleFbId(sale);
            monitorRow.saleId = sale.id;
            monitorRow.monitorId = "sale-monitor:" + sale.id;
            monitorRow.fbId = "wish_sale_monitor_" + sale.id;
            const monitorRequest = tx.objectStore("wishlist").add(monitorRow);
            monitorRequest.onsuccess = (monitorEvent) => {
              monitorRow.id = monitorEvent.target.result;
              queueSyncRecords([
                ...(includeItem ? [["items", finalItem]] : []),
                ["sales", sale],
                ["wishlist", monitorRow],
              ]);
              result = { item: finalItem, sale, monitorRow };
            };
          };
        } catch (error) {
          fail(error);
        }
      };

      itemsRequest.onsuccess = (event) => {
        records = event.target.result || [];
        recordsReady = true;
        finalize();
      };
      if (stateRequest) {
        stateRequest.onsuccess = (event) => {
          state = event.target.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          stateReady = true;
          finalize();
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(
          operationError ||
            tx.error ||
            new Error("Quick sale transaction aborted"),
        );
      tx.oncomplete = () => {
        _notifySyncLocalChange("items");
        _notifySyncLocalChange("sales");
        _notifySyncLocalChange("wishlist");
        resolve(result);
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistSaleEditAtomically({
  item = null,
  shoeSize = null,
  sale,
  delta,
  actor,
  monitorRows = [],
  businessDay = null,
  editEventId = null,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const hasSize =
      !!item && !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const hasLedger =
      !!item &&
      db.objectStoreNames.contains("stock_moves") &&
      Number(delta) !== 0;
    const hasMonitorRows =
      monitorRows.length > 0 && db.objectStoreNames.contains("wishlist");
    const hasBusinessDay =
      !!businessDay && db.objectStoreNames.contains("business_days");
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (item) stores.push("items");
    if (hasSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (hasMonitorRows) stores.push("wishlist");
    if (hasBusinessDay) stores.push("business_days");
    if (syncable) stores.push("sync_queue", "sync_meta");
    try {
      const tx = db.transaction(stores, "readwrite");
      sale.fbId = sale.fbId || stableSaleFbId(sale);
      const stableEditEventId =
        editEventId || sale.updatedAt || sale._syncMutationId || sale.fbId;
      const movementRef = `sale:${sale.fbId}:edit:${stableEditEventId}`;
      const moveId = hasLedger
        ? _saleStockMoveId("sale_edit", sale.fbId, stableEditEventId)
        : null;
      const move = hasLedger
        ? {
            id: moveId,
            itemId: String(item.id),
            sizeId: hasSize ? String(shoeSize.id) : null,
            saleFbId: sale.fbId,
            delta: Number(delta),
            reason: "sale_edit",
            refId: movementRef,
            actor: String(actor || _syncClient()),
            source: "app",
            createdAt: new Date().toISOString(),
            _hlc: _nextHlc(),
            _serverUpdatedAt: new Date().toISOString(),
            fbId: moveId,
          }
        : null;
      if (item) tx.objectStore("items").put(item);
      if (hasSize) tx.objectStore("shoe_sizes").put(shoeSize);
      tx.objectStore("sales").put(sale);
      if (hasBusinessDay)
        tx.objectStore("business_days").put(businessDay);
      if (hasMonitorRows)
        for (const row of monitorRows) tx.objectStore("wishlist").put(row);
      if (move) tx.objectStore("stock_moves").put(move);
      if (syncable) {
        const stateRequest = tx.objectStore("sync_meta").get("state");
        stateRequest.onsuccess = () => {
          const meta = stateRequest.result || {
            key: "state",
            clock: 0,
            clientId: _syncClient(),
          };
          let clock = Math.max(Number(meta.clock) || 0, _syncClock);
          const now = new Date().toISOString();
          const queue = (collection, record) => {
            _prepareSyncRecord(collection, record);
            clock += 1;
            record._syncMutationId = _syncUuid();
            record._syncVersion = clock;
            record._syncClient = _syncClient();
            record._syncUpdatedAt = now;
            record._syncDeleted = false;
            tx.objectStore(collection).put(record);
            tx.objectStore("sync_queue").add(
              _queueRecord(collection, record, "upsert", clock, now),
            );
          };
          if (item) queue("items", item);
          if (hasSize) queue("shoe_sizes", shoeSize);
          queue("sales", sale);
          if (hasBusinessDay) queue("business_days", businessDay);
          if (hasMonitorRows)
            for (const row of monitorRows) queue("wishlist", row);
          if (move) queue("stock_moves", move);
          tx.objectStore("sync_meta").put({
            ...meta,
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        };
      }
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Sale edit transaction aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve();
      };
    } catch (error) {
      reject(error);
    }
  });
}

function persistSaleVoidAtomically({
  sale,
  item = null,
  createItem = false,
  shoeSize = null,
  restoreQty = 0,
  finances = [],
  monitorRows = [],
} = {}) {
  return new Promise((resolve, reject) => {
    if (!_dbReady(reject)) return;
    const itemWasAdded = !!createItem && !!item;
    const hasSize = !!shoeSize && db.objectStoreNames.contains("shoe_sizes");
    const shoeSizeWasAdded = hasSize && shoeSize.id == null;
    const saleRecordOnly =
      sale.isRecord == null
        ? isStockRecordOnly(item, shoeSize)
        : Boolean(sale.isRecord);
    const hasLedger =
      !!item &&
      !saleRecordOnly &&
      Number(restoreQty) > 0 &&
      db.objectStoreNames.contains("stock_moves");
    const syncable =
      _appDbReady &&
      _syncOutboxEnabled();
    const stores = ["sales"];
    if (item) stores.push("items");
    if (hasSize) stores.push("shoe_sizes");
    if (hasLedger) stores.push("stock_moves");
    if (db.objectStoreNames.contains("finances")) stores.push("finances");
    if (db.objectStoreNames.contains("wishlist")) stores.push("wishlist");
    if (syncable) stores.push("sync_queue", "sync_meta");

    try {
      const tx = db.transaction([...new Set(stores)], "readwrite");
      const now = new Date().toISOString();
      sale.fbId = sale.fbId || stableSaleFbId(sale);
      const commit = (meta) => {
        const movementRef = `sale:${sale.fbId}`;
        const moveId = hasLedger ? _saleStockMoveId("void", sale.fbId) : null;
        const move = hasLedger
          ? {
              id: moveId,
              itemId: String(item.id),
              sizeId: hasSize ? String(shoeSize.id) : null,
              saleFbId: sale.fbId,
              delta: Number(restoreQty),
              reason: "void",
              refId: movementRef,
              actor: currentUser ? currentUser.username : "system",
              source: "app",
              createdAt: now,
              _hlc: _nextHlc(),
              _serverUpdatedAt: now,
              fbId: moveId,
            }
          : null;
        let clock = Math.max(Number(meta?.clock) || 0, _syncClock);
        const queue = (collection, record, operation) => {
          if (operation === "upsert") _prepareSyncRecord(collection, record);
          else if (!record.fbId) return;
          clock += 1;
          record._syncMutationId = _syncUuid();
          record._syncVersion = clock;
          record._syncClient = _syncClient();
          record._syncUpdatedAt = now;
          if (operation === "upsert") record._syncDeleted = false;
          tx.objectStore("sync_queue").add(
            _queueRecord(collection, record, operation, clock, now),
          );
        };

        if (item && !itemWasAdded) tx.objectStore("items").put(item);
        if (hasSize && !shoeSizeWasAdded)
          tx.objectStore("shoe_sizes").put(shoeSize);
        if (move) tx.objectStore("stock_moves").put(move);
        sale.status = "cancelled";
        sale.cancelled = true;
        sale.cancelledAt = now;
        sale.cancelledBy = currentUser ? currentUser.username : "system";
        sale.updatedAt = now;
        tx.objectStore("sales").put(sale);
        for (const finance of finances) {
          if (db.objectStoreNames.contains("finances"))
            tx.objectStore("finances").delete(finance.id);
        }
        for (const row of monitorRows) {
          if (db.objectStoreNames.contains("wishlist"))
            tx.objectStore("wishlist").delete(row.id);
        }

        if (syncable) {
          sale.fbId = sale.fbId || stableSaleFbId(sale);
          queue("sales", sale, "upsert");
          if (item) queue("items", item, "upsert");
          if (hasSize) queue("shoe_sizes", shoeSize, "upsert");
          if (move) queue("stock_moves", move, "upsert");
          for (const finance of finances) queue("finances", finance, "delete");
          for (const row of monitorRows) queue("wishlist", row, "delete");
          tx.objectStore("sync_meta").put({
            ...(meta || {}),
            key: "state",
            clock,
            clientId: _syncClient(),
            updatedAt: now,
          });
          _syncClock = clock;
        }
      };

      let metaReady = !syncable;
      let meta = null;
      let itemReady = !itemWasAdded;
      let sizeReady = !shoeSizeWasAdded;
      let committed = false;
      const tryCommit = () => {
        if (!committed && metaReady && itemReady && sizeReady) {
          committed = true;
          commit(meta);
        }
      };
      if (itemWasAdded) {
        const addRequest = tx.objectStore("items").add(item);
        addRequest.onsuccess = () => {
          itemReady = true;
          tryCommit();
        };
      }
      if (shoeSizeWasAdded) {
        const addRequest = tx.objectStore("shoe_sizes").add(shoeSize);
        addRequest.onsuccess = (event) => {
          shoeSize.id = event.target.result;
          sizeReady = true;
          tryCommit();
        };
      }
      if (syncable) {
        const request = tx.objectStore("sync_meta").get("state");
        request.onsuccess = () => {
          meta = request.result || null;
          metaReady = true;
          tryCommit();
        };
      }
      tryCommit();
      tx.onerror = (event) => reject(event.target.error || tx.error);
      tx.onabort = () =>
        reject(tx.error || new Error("Sale void transaction aborted"));
      tx.oncomplete = () => {
        _notifySyncLocalChange("sales");
        resolve();
      };
    } catch (error) {
      reject(error);
    }
  });
}

window.persistSaleAtomically = persistSaleAtomically;
window.persistQuickSaleWithoutInventory = persistQuickSaleWithoutInventory;
window.persistQuickSellAtomically = persistQuickSellAtomically;
window.persistSaleEditAtomically = persistSaleEditAtomically;
window.persistSaleVoidAtomically = persistSaleVoidAtomically;
