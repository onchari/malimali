// Start-up migrations that normalise older records.

import { db } from "./connection.js?build=80e509788720";
import { dbAll, dbPut } from "./store.js?build=80e509788720";

function _saleNumericFigureSnapshot(sale) {
  const fields = [
    "qty",
    "buyPrice",
    "sellPrice",
    "priceUsed",
    "actualPrice",
    "revenue",
    "profit",
  ];
  const snapshot = {};
  fields.forEach((field) => {
    snapshot[field] = Object.prototype.hasOwnProperty.call(sale, field)
      ? sale[field]
      : undefined;
  });
  return snapshot;
}

function _assertSaleFiguresPreserved(before, sale) {
  const after = _saleNumericFigureSnapshot(sale);
  for (const field of Object.keys(before)) {
    if (!Object.is(before[field], after[field])) {
      throw new Error(
        `Sale migration attempted to change ${field}: ` +
          `${String(before[field])} -> ${String(after[field])}`,
      );
    }
  }
}

export async function migrateData() {
  // ── v9 migrations ────────────────────────────────────────────────
  // Runs on every startup; idempotent - safe to run multiple times.
  let fixed = 0;

  try {
    // ── 1. items: unify buy/sell fields ────────────────────────────
    // Old: { buy, sell } for standard; { defaultBuy, defaultSell } for shoes
    // New: { buyPrice, sellPrice } for ALL items (unified)
    const items = await dbAll("items");
    for (const item of items) {
      let changed = false;
      const normalizeNumber = (field) => {
        if (item[field] == null || item[field] === "") return;
        const value = Number(item[field]);
        if (Number.isFinite(value) && item[field] !== value) {
          item[field] = value;
          changed = true;
        }
      };
      normalizeNumber("buyPrice");
      normalizeNumber("sellPrice");
      normalizeNumber("qty");

      // Migrate buy to buyPrice
      if (item.buy != null && item.buyPrice == null) {
        item.buyPrice = item.buy;
        changed = true;
      }
      // Migrate defaultBuy to buyPrice (shoes)
      if (item.defaultBuy != null && item.buyPrice == null) {
        item.buyPrice = item.defaultBuy;
        changed = true;
      }
      // Migrate sell to sellPrice
      if (item.sell != null && item.sellPrice == null) {
        item.sellPrice = item.sell;
        changed = true;
      }
      // Migrate defaultSell to sellPrice (shoes)
      if (item.defaultSell != null && item.sellPrice == null) {
        item.sellPrice = item.defaultSell;
        changed = true;
      }
      // Migrate size to variant (avoid confusion with shoe sizes)
      if (item.size != null && item.variant == null) {
        item.variant = item.size;
        changed = true;
      }
      // Older shoe parent records accidentally stored S/M/L in category.
      if (
        item.isShoe &&
        (!item.category || ["S", "M", "L"].includes(item.category))
      ) {
        item.category = item.type || "Footwear";
        changed = true;
      }
      // Ensure profit is computed
      if (item.buyPrice != null && item.sellPrice != null) {
        const expected = item.sellPrice - item.buyPrice;
        if (item.profit !== expected) {
          item.profit = expected;
          changed = true;
        }
      }
      if (Number.isFinite(item.qty) && item.qty < 0) {
        item.qty = 0;
        changed = true;
      }
      if (Number.isFinite(item.qty) && !Number.isInteger(item.qty)) {
        item.qty = Math.floor(item.qty);
        changed = true;
      }
      // Ensure required fields
      if (!item.createdAt) {
        item.createdAt = new Date().toISOString();
        changed = true;
      }
      if (!item.code) continue; // skip corrupt records

      if (changed) {
        await dbPut("items", item);
        fixed++;
      }
    }
    console.log(`[MIGRATE v9] items: ${fixed} updated`);

    // ── 2. shoe_sizes: ensure all required fields ──────────────────
    const sizes = await dbAll("shoe_sizes");
    let szFixed = 0;
    for (const sz of sizes) {
      let changed = false;
      for (const field of ["size", "qty", "buyPrice", "sellPrice"]) {
        if (sz[field] == null || sz[field] === "") continue;
        const value = Number(sz[field]);
        if (Number.isFinite(value) && sz[field] !== value) {
          sz[field] = value;
          changed = true;
        }
      }
      if (Number.isFinite(sz.qty) && sz.qty < 0) {
        sz.qty = 0;
        changed = true;
      }
      if (Number.isFinite(sz.qty) && !Number.isInteger(sz.qty)) {
        sz.qty = Math.floor(sz.qty);
        changed = true;
      }
      if (!sz.codeSize && sz.itemCode && sz.size != null) {
        sz.codeSize = sz.itemCode + "_" + sz.size;
        changed = true;
      }
      // Migrate buyPrice/sellPrice if using old names
      if (sz.buy != null && sz.buyPrice == null) {
        sz.buyPrice = sz.buy;
        changed = true;
      }
      if (sz.sell != null && sz.sellPrice == null) {
        sz.sellPrice = sz.sell;
        changed = true;
      }
      if (!sz.createdAt) {
        sz.createdAt = new Date().toISOString();
        changed = true;
      }
      if (changed) {
        await dbPut("shoe_sizes", sz);
        szFixed++;
      }
    }
    console.log(`[MIGRATE v9] shoe_sizes: ${szFixed} updated`);

    if (db.objectStoreNames.contains("wishlist")) {
      const wishes = await dbAll("wishlist");
      let wFixed = 0;
      for (const w of wishes) {
        if (!Array.isArray(w.vendorQuotes)) {
          w.vendorQuotes = [];
          await dbPut("wishlist", w);
          wFixed++;
        }
      }
      if (wFixed)
        console.log(`[MIGRATE] wishlist vendorQuotes: ${wFixed} initialized`);
    }

    // ── 3. sales: normalize metadata only; never alter financial figures ─
    const sales = await dbAll("sales");
    let sFixed = 0;
    const salesChanges = [];
    for (const s of sales) {
      const figureBefore = _saleNumericFigureSnapshot(s);
      let changed = false;
      // Normalize business_date to businessDate
      if (s.business_date && !s.businessDate) {
        s.businessDate = s.business_date;
        delete s.business_date;
        changed = true;
      }
      // Ensure required fields
      if (!s.paymentMethod) {
        s.paymentMethod = "cash";
        changed = true;
      }
      if (!s.soldBy) {
        s.soldBy = "system";
        changed = true;
      }
      if (!s.itemCode && s.code) {
        s.itemCode = s.code;
        changed = true;
      }
      if (!s.itemName && s.name) {
        s.itemName = s.name;
        changed = true;
      }
      // Do not recalculate or coerce qty, cost, price, revenue, or profit.
      if (changed) {
        _assertSaleFiguresPreserved(figureBefore, s);
        salesChanges.push(s);
        sFixed++;
      }
    }
    if (salesChanges.length) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("sales", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("sales");
        salesChanges.forEach((sale) => store.put(sale));
      });
    }
    console.log(`[MIGRATE v9] sales: ${sFixed} updated`);

    // ── 4. business_days: normalize to camelCase ───────────────────
    const bdays = await dbAll("business_days");
    let bdFixed = 0;
    for (const bd of bdays) {
      let changed = false;
      // business_date to businessDate
      if (bd.business_date && !bd.businessDate) {
        bd.businessDate = bd.business_date;
        // Keep business_date for backward-compat index - it still has that index
        changed = true;
      }
      // opened_at to openedAt
      if (bd.opened_at && !bd.openedAt) {
        bd.openedAt = bd.opened_at;
        changed = true;
      }
      if (bd.closed_at && !bd.closedAt) {
        bd.closedAt = bd.closed_at;
        changed = true;
      }
      if (bd.reopened_count != null && bd.reopenedCount == null) {
        bd.reopenedCount = bd.reopened_count;
        changed = true;
      }
      if (changed) {
        await dbPut("business_days", bd);
        bdFixed++;
      }
    }
    console.log(`[MIGRATE v9] business_days: ${bdFixed} updated`);

    // ── 5. finances: ensure required fields ────────────────────────
    const finances = await dbAll("finances");
    let fFixed = 0;
    for (const f of finances) {
      let changed = false;
      if (f.amount != null && f.amount !== "") {
        const amount = Number(f.amount);
        if (Number.isFinite(amount) && f.amount !== amount) {
          f.amount = amount;
          changed = true;
        }
        if (Number.isFinite(f.amount) && f.amount < 0) {
          f.amount = Math.abs(f.amount);
          changed = true;
        }
      }
      if (!f.createdAt) {
        f.createdAt = new Date().toISOString();
        changed = true;
      }
      if (!f.category) {
        f.category = "other";
        changed = true;
      }
      if (!f.currency) {
        f.currency = "KES";
        changed = true;
      }
      if (changed) {
        await dbPut("finances", f);
        fFixed++;
      }
    }
    console.log(`[MIGRATE v9] finances: ${fFixed} updated`);

    console.log("[MIGRATE v9] Complete");
  } catch (e) {
    console.warn("[MIGRATE v9] Error:", e.message);
  }
}
