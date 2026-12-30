(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.StockReconciliation = api;
})(globalThis, function () {
  function records(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object") return [];
    return Object.values(value).flatMap((entry) =>
      Array.isArray(entry) ? entry : [entry],
    );
  }

  function isLive(record) {
    return record && record._syncDeleted !== true;
  }

  function quantity(value) {
    if (value == null || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function aliases(record) {
    return [record.id, record.fbId, record.code, record.itemCode]
      .filter((value) => value != null && value !== "")
      .map(String);
  }

  function itemReference(record) {
    const value =
      record.itemId ??
      record.item_id ??
      record.itemCode ??
      record.item_code;
    return value == null || value === "" ? "" : String(value);
  }

  function stockByItem(data) {
    const items = records(data.items).filter(
      (item) => isLive(item) && !item.isRecord,
    );
    const sizes = records(data.shoe_sizes || data.shoeSizes).filter(isLive);
    const moves = records(data.stock_moves || data.stockMoves).filter(isLive);
    const itemKeyByAlias = new Map();
    const itemsByKey = new Map();

    for (const item of items) {
      const key = item.code
        ? "code:" + String(item.code)
        : "id:" + String(item.id ?? item.fbId ?? "unknown");
      itemsByKey.set(key, item);
      for (const alias of aliases(item)) itemKeyByAlias.set(alias, key);
    }

    const resolveItemKey = (record) => {
      const reference = itemReference(record);
      return itemKeyByAlias.get(reference) || "id:" + reference;
    };
    const sizesByItem = new Map();
    for (const size of sizes) {
      const key = resolveItemKey(size);
      const list = sizesByItem.get(key) || [];
      list.push(size);
      sizesByItem.set(key, list);
    }
    const movesByItem = new Map();
    for (const move of moves) {
      const key = resolveItemKey(move);
      const list = movesByItem.get(key) || [];
      list.push(move);
      movesByItem.set(key, list);
    }

    const result = new Map();
    for (const [key, item] of itemsByKey) {
      const isShoe = item.isShoe === true;
      const itemSizes = sizesByItem.get(key) || [];
      let currentQty;
      if (isShoe) {
        const values = itemSizes.map((size) => quantity(size.qty));
        currentQty =
          values.length && values.every((value) => value != null)
            ? values.reduce((sum, value) => sum + value, 0)
            : values.length
              ? null
              : quantity(item.qty);
      } else {
        currentQty = quantity(item.qty);
      }

      const itemMoves = (movesByItem.get(key) || []).filter((move) =>
        isShoe
          ? move.sizeId != null && move.sizeId !== ""
          : move.sizeId == null || move.sizeId === "",
      );
      const deltas = itemMoves.map((move) => quantity(move.delta));
      const ledgerQty =
        deltas.length && deltas.every((value) => value != null)
          ? deltas.reduce((sum, value) => sum + value, 0)
          : null;
      result.set(key, {
        key,
        code: String(item.code || item.name || item.id || item.fbId || key),
        name: String(item.name || item.code || item.id || key),
        isShoe,
        currentQty,
        ledgerQty,
        comparable: currentQty != null && ledgerQty != null,
        ledgerDelta:
          currentQty != null && ledgerQty != null
            ? ledgerQty - currentQty
            : null,
      });
    }
    return result;
  }

  function createReport(localData, cloudData) {
    const local = stockByItem(localData);
    const cloud = stockByItem(cloudData);
    const keys = new Set([...local.keys(), ...cloud.keys()]);
    const findings = [];
    let onlyLocal = 0;
    let onlyCloud = 0;
    let stockMismatches = 0;
    let localLedgerMismatches = 0;
    let cloudLedgerMismatches = 0;
    let localNotComparable = 0;
    let cloudNotComparable = 0;

    for (const key of keys) {
      const localItem = local.get(key) || null;
      const cloudItem = cloud.get(key) || null;
      const stockDelta =
        localItem && cloudItem &&
        localItem.currentQty != null &&
        cloudItem.currentQty != null
          ? cloudItem.currentQty - localItem.currentQty
          : null;
      const localLedgerDelta = localItem?.ledgerDelta ?? null;
      const cloudLedgerDelta = cloudItem?.ledgerDelta ?? null;
      let hasIssue = false;

      if (localItem && !cloudItem) {
        onlyLocal++;
        hasIssue = true;
      } else if (!localItem && cloudItem) {
        onlyCloud++;
        hasIssue = true;
      }
      if (
        localItem &&
        cloudItem &&
        (stockDelta == null || stockDelta !== 0)
      ) {
        stockMismatches++;
        hasIssue = true;
      }
      if (localItem && localLedgerDelta == null) {
        localNotComparable++;
        hasIssue = true;
      } else if (localItem && localLedgerDelta !== 0) {
        localLedgerMismatches++;
        hasIssue = true;
      }
      if (cloudItem && cloudLedgerDelta == null) {
        cloudNotComparable++;
        hasIssue = true;
      } else if (cloudItem && cloudLedgerDelta !== 0) {
        cloudLedgerMismatches++;
        hasIssue = true;
      }
      if (hasIssue) {
        const item = localItem || cloudItem;
        findings.push({
          code: item.code,
          name: item.name,
          localQty: localItem?.currentQty ?? null,
          cloudQty: cloudItem?.currentQty ?? null,
          cloudMinusLocalQty: stockDelta,
          localLedgerDelta,
          cloudLedgerDelta,
          presence:
            localItem && cloudItem
              ? "both"
              : localItem
                ? "local-only"
                : "cloud-only",
        });
      }
    }

    return {
      summary: {
        checkedItems: keys.size,
        localItems: local.size,
        cloudItems: cloud.size,
        onlyLocal,
        onlyCloud,
        stockMismatches,
        localLedgerMismatches,
        cloudLedgerMismatches,
        localNotComparable,
        cloudNotComparable,
      },
      findings,
    };
  }

  function createLedgerReport(data) {
    const rows = Array.from(stockByItem(data).values()).map((item) => ({
      itemId: item.key,
      code: item.code,
      name: item.name,
      isShoe: item.isShoe,
      currentQty: item.currentQty,
      ledgerQty: item.ledgerQty,
      comparable: item.comparable,
      delta: item.ledgerDelta,
    }));
    const comparableRows = rows.filter((row) => row.comparable);
    return {
      rows,
      totalDrift:
        comparableRows.length === rows.length
          ? comparableRows.reduce((sum, row) => sum + row.delta, 0)
          : null,
      comparable: comparableRows.length,
      notComparable: rows.length - comparableRows.length,
    };
  }

  return { createLedgerReport, createReport };
});
