// Loads sample data into the Development and Staging databases.

import {
  APP_VERSION,
  DEV_SEED_DATA_VERSION,
  DEV_SEED_STATE_KEY,
  KEY_WISHLIST_SUPPLIERS,
  STORES,
  _devSeedReleaseId,
} from "../core/config.js";
import { DB_NAME, db } from "../db/connection.js";
import { DB, dbAdd, dbAll, dbDelete, dbGet, dbPut } from "../db/store.js";
import { commit, STOCK_STORES } from "../db/commit.js";
import { businessLedgerEffects } from "../finance/ledger-model.js";
import { moneyEntry } from "../finance/post-entry.js";
import { toast } from "../ui/dom.js";
import { updateHeader } from "../ui/refresh.js";
import { clearAllPhotoCache } from "../photos/photo-store.js";
import { allItems, setAllItems, setTypes } from "../inventory/catalog-state.js";
import { enrichShoeItems } from "../inventory/shoe-sizes.js";
import { runStockLedgerMigrationCutover } from "../inventory/stock-ledger-migration.js";
import {
  RECEIVE_STORES,
  purchaseEntry,
  receiveInto,
  stockActor,
} from "../inventory/stock-transactions.js";
import {
  RECORD_STORE,
  listRecords,
  putRecord,
  saveRecord,
} from "../records/store.js";
import { customerStatement } from "../customers/accounts.js";
import { salePayments } from "../customers/balances.js";
import { landedLines } from "../records/purchase-model.js";
import { loadTypes } from "../inventory/category-store.js";
import { renderList } from "../inventory/stock-list.js";
import {
  KEY_WISHLIST_SAVED_LISTS,
  _selectedWishlistIds,
  setActiveWishlistView,
  setSelectedPurchaseBudgetId,
} from "../wishlist/state.js";
import { normalizeWishlistStatus, wishStatus } from "../wishlist/wish-model.js";
import { renderWishlistPage } from "../wishlist/page.js";
import { renderPurchaseBudget } from "../wishlist/purchase-budget.js";
import { renderDashboard } from "../reports/dashboard.js";
import { loadActiveDay, setActiveDay } from "../day/business-day.js";
import { renderDaySessionsList } from "../day/past-sessions.js";
import { renderDayState } from "../day/reconciliation.js";
import { getFirebaseEnv } from "../core/app-environment.js";
import { updateSyncDot } from "../sync/status.js";
import { _withSyncLease, _withSyncLock } from "../sync/lock.js";
import { renderSyncHistory } from "../settings/sync-history.js";
import { _clearAllDayReconKeys } from "../settings/data-reset.js";
import {
  DEV_SEED_GENERATED_ITEMS,
  DEV_SEED_SHOE_ITEMS,
  DEV_SEED_STANDARD_ITEMS,
  STAGING_SEED_SHOE_ITEMS,
  STAGING_SEED_STANDARD_ITEMS,
  STAGING_SEED_WISHLIST_NAMES,
} from "./seed-data.js";
import { currentUser } from "../auth/session.js";
import { phoneStorage as localStorage } from "../core/phone-storage.js";

// Local (not UTC) YYYY-MM-DD, matching todayDateStr()'s convention - avoids
// the day drifting by the local UTC offset when building past seed dates.
function _seedLocalDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

function _seedSalesToday(dayOffset, dayOfWeek, isStagingSeed) {
  if (isStagingSeed) return dayOfWeek === 0 || dayOfWeek === 6 ? 3 : 2;
  return 10 + ((dayOffset * 7 + dayOfWeek * 3) % 11);
}

function _seedSalePayment(saleSeq) {
  const account = ["cash", "mpesa", "till", "bank"][saleSeq % 4];
  return {
    moneyAccount: account,
    paymentMethod: account === "bank" ? "till" : account,
  };
}

function _seedDailyExpenses(dayOffset) {
  const expenses = [
    {
      type: "wages",
      category: "Daily wages",
      description: "Casual shop assistance",
      amount: 350 + (dayOffset % 4) * 50,
      account: "cash",
    },
    {
      category: "Transport",
      description: "Local supplier pickup and deliveries",
      amount: 150 + (dayOffset % 6) * 50,
      account: "cash",
    },
    {
      category: "Packaging",
      description: "Carrier bags and wrapping",
      amount: 60 + ((dayOffset * 3) % 5) * 30,
      account: "till",
    },
    {
      category: "Airtime and data",
      description: "Shop phone airtime and mobile data",
      amount: 30 + ((dayOffset * 7) % 4) * 25,
      account: "mpesa",
    },
    {
      category: "Cleaning and water",
      description: "Drinking water and cleaning supplies",
      amount: 50 + ((dayOffset * 5) % 4) * 30,
      account: "cash",
    },
    {
      category: "Shop supplies",
      description: "Receipt paper and daily stationery",
      amount: 80 + ((dayOffset * 2) % 5) * 40,
      account: "till",
    },
    {
      category: "Staff refreshments",
      description: "Tea and drinking water for the shop",
      amount: 60 + ((dayOffset * 3) % 4) * 25,
      account: "cash",
    },
    {
      category: "Customer delivery",
      description: "Local customer delivery fare",
      amount: 100 + ((dayOffset * 4) % 6) * 40,
      account: "mpesa",
    },
  ];
  const start = dayOffset % expenses.length;
  return [0, 2, 4].map((step) => expenses[(start + step) % expenses.length]);
}

async function _clearSeededDevelopmentRecords() {
  for (const row of await dbAll(RECORD_STORE)) {
    if (!String(row.id || "").startsWith("rec:")) continue;
    if (typeof row.json !== "string") continue;
    const record = JSON.parse(row.json);
    if (
      record._devSeedFixture === true ||
      String(record.reason || "").startsWith("Development sample:")
    )
      await dbDelete(RECORD_STORE, row.id);
  }
}

async function _saveSeedRecord(kind, key, values) {
  const id = "rec:" + kind + ":dev-seed-" + key;
  const existing = values.name
    ? (await listRecords(kind)).find(
        (record) =>
          record.id !== id &&
          String(record.name || "").trim().toLowerCase() ===
            String(values.name).trim().toLowerCase(),
      )
    : null;
  if (existing) return existing;
  return saveRecord(kind, { ...values, _devSeedFixture: true }, id);
}

async function _seedDevelopmentRecords() {
  const supplierSeeds = [
    { key: "nairobi-wholesale", name: "Nairobi Wholesale", phone: "0712000101", address: "Eastleigh, Nairobi", account: "Wholesale account" },
    { key: "city-traders", name: "City Traders", phone: "0712000102", address: "River Road, Nairobi", account: "Till 845210" },
    { key: "market-centre", name: "Market Centre Supplies", phone: "0712000103", address: "Gikomba, Nairobi" },
  ];
  const suppliers = [];
  for (const supplier of supplierSeeds)
    suppliers.push(await _saveSeedRecord("supplier", supplier.key, supplier));

  const brandSeeds = [
    { key: "ridgeway", name: "Ridgeway", note: "Everyday household and general goods" },
    { key: "schoolmate", name: "Schoolmate", note: "School supplies and uniforms" },
    { key: "mwangaza", name: "Mwangaza", note: "Small electrical goods" },
  ];
  const brands = [];
  for (const brand of brandSeeds)
    brands.push(await _saveSeedRecord("brand", brand.key, brand));

  for (const [index, name] of [
    "Daily wages",
    "Transport",
    "Packaging",
    "Airtime and data",
    "Cleaning and water",
    "Shop supplies",
    "Staff refreshments",
    "Customer delivery",
    "Stock restocking",
    "Rent",
    "Utilities",
  ].entries())
    await _saveSeedRecord("expense_category", "daily-" + index, { name });

  const store = await _saveSeedRecord("store", "town-counter", {
    name: "Mandela Town Counter",
    phone: "0712000110",
    address: "Town market, Kenya",
    keeper: "Brian Otieno",
  });

  const [items, sizes, sales] = await Promise.all([
    dbAll("items"),
    dbAll("shoe_sizes"),
    dbAll("sales"),
  ]);
  const stockItems = items.filter(
    (item) =>
      !item.archived &&
      !item.isRecord &&
      !item.isShoe &&
      String(item.name || "").startsWith("L-") &&
      Number(item.qty) >= 16,
  );
  const purchaseItem = stockItems[0];
  const transferItem = stockItems.find((item) => item.id !== purchaseItem?.id);
  if (!purchaseItem || !transferItem)
    throw new Error("Development seed needs at least two stocked standard items");

  const brandItem = stockItems[2] || stockItems[0];
  brandItem.brand = brands[0].name;
  await dbPut("items", brandItem);

  const productLine = (item, qty, price) => ({
    itemFbId: item.fbId,
    sizeFbId: null,
    name: item.name,
    code: item.code,
    qty,
    price,
  });
  const quoteLine = productLine(
    stockItems[3] || purchaseItem,
    2,
    Number((stockItems[3] || purchaseItem).sellPrice) || 500,
  );
  const shoeItem = items.find(
    (item) => item.isShoe && !item.archived && String(item.name || "").startsWith("L-"),
  );
  const shoeSize = shoeItem && sizes.find(
    (size) => String(size.itemId) === String(shoeItem.id) && Number(size.qty) > 0,
  );
  const quotationLines = [
    quoteLine,
    ...(shoeItem && shoeSize
      ? [{
          itemFbId: shoeItem.fbId,
          sizeFbId: shoeSize.fbId,
          sizeText: String(shoeSize.size),
          name: shoeItem.name + " · Size " + shoeSize.size,
          code: shoeItem.code,
          qty: 1,
          price: Number(shoeSize.sellPrice || shoeItem.sellPrice) || 1200,
        }]
      : []),
  ];
  const today = new Date();
  const dateAgo = (days) => {
    const date = new Date(today);
    date.setDate(date.getDate() - days);
    return _seedLocalDateStr(date);
  };
  const customerNames = [
    ["C-0001", "Amina Wanjiku"],
    ["C-0003", "Chao Kariuki"],
    ["C-0005", "Esther Njeri"],
  ];
  for (const [index, [customerId, customerName]] of customerNames.entries()) {
    const line = index === 1 ? quoteLine : quotationLines[0];
    await _saveSeedRecord("quotation", "quote-" + index, {
      ref: "QT-DEV-" + String(index + 1).padStart(3, "0"),
      date: dateAgo(index + 2),
      validUntil: dateAgo(index === 2 ? 1 : -14),
      status: ["open", "accepted", "expired"][index],
      customerId,
      customerName,
      lines: index === 0 ? quotationLines : [line],
      discount: index === 1 ? 100 : 0,
      delivery: index === 2 ? 150 : 0,
      note: ["Prices held for two weeks", "Customer collecting on Saturday", "Estimate for a nearby delivery"][index],
    });
  }
  await _saveSeedRecord("held", "held-uniform-order", {
    ref: "HOLD-DEV-001",
    name: "School uniform order",
    lines: quotationLines.slice(0, 1).map((line) => ({ ...line, qty: 3 })),
    discount: 0,
    delivery: 0,
    total: quotationLines[0].price * 3,
    customerId: "C-0001",
    customerName: "Amina Wanjiku",
  });

  const countDate = dateAgo(1);
  const staffCash = new Map(
    ["onchari", "vanice", "trevor"].map((user) => [
      user,
      sales
        .filter((sale) => sale.businessDate === countDate && sale.soldBy === user)
        .reduce(
          (total, sale) =>
            total +
            salePayments(sale)
              .filter((part) => part.method === "cash")
              .reduce((sum, part) => sum + part.amount, 0),
          0,
        ),
    ]),
  );
  const countUser =
    [...staffCash].find(([, amount]) => amount >= 50)?.[0] || "onchari";
  const expectedCash = Math.round(staffCash.get(countUser) || 0);
  await _saveSeedRecord("cashcount", "staff-" + countUser, {
    user: countUser,
    date: countDate,
    expected: expectedCash,
    counted: Math.max(0, expectedCash - 50),
    note: "Development sample: small end-of-shift cash shortage",
  });

  const purchaseId = "rec:purchase:dev-seed-received";
  const purchaseQty = 12;
  const unitBuy = Number(purchaseItem.buyPrice) || 100;
  const receivedPurchase = {
    id: purchaseId,
    ref: "PO-DEV-001",
    supplierId: suppliers[0].id,
    supplierName: suppliers[0].name,
    date: dateAgo(9),
    invoice: "NW-INV-1048",
    lines: [productLine(purchaseItem, purchaseQty, unitBuy)],
    discount: 0,
    delivery: 0,
    note: "Top-up order received in full; balance remains on supplier account",
    status: "received",
    receivedAt: new Date(today.getTime() - 8 * 86400000).toISOString(),
    receivedBy: "system",
    _devSeedFixture: true,
  };
  const landed = landedLines(receivedPurchase);
  await commit(RECEIVE_STORES, async (t) => {
    const { item, saved } = await receiveInto(
      t,
      purchaseItem.id,
      landed.map((line) => ({
        sizeId: null,
        qty: line.qty,
        unitBuy: line.unitCost,
        value: line.value,
      })),
      purchaseId.replace(/:/g, "_"),
    );
    const entry = purchaseEntry(
      item,
      saved.reduce((total, line) => total + line.value, 0),
      purchaseQty,
      "Development sample purchase",
      "credit",
    );
    if (!entry) throw new Error("Development sample purchase has no stock value");
    await t.add("finances", {
      ...entry,
      fbId: "dev-seed-purchase-finance",
      date: receivedPurchase.date,
      purchaseId,
      supplierId: suppliers[0].id,
      party: suppliers[0].name,
    });
    await putRecord(t, receivedPurchase);
  });

  const orderedItem = stockItems.find(
    (item) => item.id !== purchaseItem.id && item.id !== transferItem.id,
  ) || transferItem;
  await _saveSeedRecord("purchase", "dev-seed-ordered", {
    ref: "PO-DEV-002",
    supplierId: suppliers[1].id,
    supplierName: suppliers[1].name,
    date: dateAgo(1),
    invoice: "",
    lines: [productLine(orderedItem, 8, Number(orderedItem.buyPrice) || 100)],
    discount: 0,
    delivery: 250,
    note: "Awaiting the next delivery run",
    status: "ordered",
  });

  const returnQty = 2;
  const returnAmount = unitBuy * returnQty;
  const returnId = "rec:purchase_return:dev-seed-return";
  const returnRecord = {
    id: returnId,
    ref: "PR-DEV-001",
    purchaseId,
    purchaseRef: receivedPurchase.ref,
    supplierId: suppliers[0].id,
    supplierName: suppliers[0].name,
    date: dateAgo(2),
    reason: "Two damaged cartons",
    amount: returnAmount,
    offDebt: returnAmount,
    back: 0,
    settle: "credit",
    lines: [{ ...landed[0], qty: returnQty, value: returnAmount }],
    _devSeedFixture: true,
  };
  await commit(RECEIVE_STORES, async (t) => {
    const item = await t.get("items", purchaseItem.id);
    const { moved } = await t.stock({
      item,
      delta: -returnQty,
      reason: "supplier_return",
      refId: returnId,
      actor: stockActor(),
    });
    const effects = businessLedgerEffects("supplier_return_credit", returnAmount);
    const difference = returnAmount - moved.value;
    Object.assign(effects, {
      stock: -moved.value,
      income: Math.max(0, difference),
      expenses: Math.max(0, -difference),
    });
    await t.add("finances", {
      ...moneyEntry("supplier_return_credit", {
        amount: returnAmount,
        account: "unassigned",
        description: returnRecord.ref + ": returned damaged goods",
        date: returnRecord.date,
      }),
      accountingEffects: effects,
      purchaseId,
      supplierId: suppliers[0].id,
      party: suppliers[0].name,
    });
    await putRecord(t, returnRecord);
  });

  const transferQty = 2;
  const transferId = "rec:transfer:dev-seed-town-counter";
  await commit([...STOCK_STORES, RECORD_STORE], async (t) => {
    const item = await t.get("items", transferItem.id);
    const { moved } = await t.stock({
      item,
      delta: -transferQty,
      reason: "transfer",
      refId: transferId,
      actor: stockActor(),
    });
    await putRecord(t, {
      id: transferId,
      ref: "TR-DEV-001",
      date: dateAgo(4),
      from: "",
      to: store.id,
      note: "Small stock top-up for the nearby counter",
      lines: [{
        itemFbId: transferItem.fbId,
        sizeFbId: null,
        name: transferItem.name,
        code: transferItem.code || "",
        qty: transferQty,
        unitCost: Number(transferItem.buyPrice) || 0,
        value: moved.value,
        _devSeedFixture: true,
      }],
      _devSeedFixture: true,
    });
  });

  const financeNow = new Date();
  const txnDate = (days) => dateAgo(days);
  const addedTxns = [
    {
      customerId: "C-0005",
      customerName: "Esther Njeri",
      type: "deposit",
      amount: 1500,
      paymentMethod: "mpesa",
      note: "Advance for school items",
      date: txnDate(2),
      createdAt: new Date(financeNow.getTime() - 2 * 86400000).toISOString(),
      fbId: "dev-seed-customer-deposit",
    },
    {
      customerId: "C-0001",
      customerName: "Amina Wanjiku",
      type: "payment",
      amount: 300,
      paymentMethod: "cash",
      note: "Part payment on account",
      date: txnDate(1),
      createdAt: new Date(financeNow.getTime() - 86400000).toISOString(),
      fbId: "dev-seed-customer-payment",
    },
  ];
  await commit(["customer_txns", "finances"], async (t) => {
    const currentSales = await t.all("sales");
    const currentTxns = await t.all("customer_txns");
    const amina = customerStatement(
      { customerId: "C-0001" },
      currentSales.filter((sale) => sale.customerId === "C-0001"),
      currentTxns.filter((txn) => txn.customerId === "C-0001"),
    );
    if (amina.owes < 300)
      throw new Error("Development sample customer payment exceeds Amina's balance");
    for (const txn of addedTxns) {
      if (currentTxns.some((entry) => entry.fbId === txn.fbId)) continue;
      const ledgerType = txn.type === "deposit" ? "customer_deposit" : "customer_payment";
      await t.add("customer_txns", txn);
      await t.add(
        "finances",
        moneyEntry(ledgerType, {
          amount: txn.amount,
          account: txn.paymentMethod,
          description: txn.note,
          date: txn.date,
          fbId: "dev-seed-ledger-" + txn.fbId,
          customerId: txn.customerId,
          party: txn.customerName,
        }),
      );
    }
  });
}

async function seedDevDatabase(options = {}) {
  const isStagingSeed = options.profile === "staging";
  if (!isStagingSeed) await _clearSeededDevelopmentRecords();
  const preservedSales = Array.isArray(options.preservedSales)
    ? options.preservedSales
    : [];
  const preservedBusinessDays = Array.isArray(options.preservedBusinessDays)
    ? options.preservedBusinessDays
    : [];
  const preservedBusinessDates = new Set(
    preservedBusinessDays.map((day) => day.businessDate || day.business_date),
  );
  const standardSeedItems = isStagingSeed
    ? STAGING_SEED_STANDARD_ITEMS
    : [...DEV_SEED_STANDARD_ITEMS, ...DEV_SEED_GENERATED_ITEMS];
  const shoeSeedItems = isStagingSeed
    ? STAGING_SEED_SHOE_ITEMS
    : DEV_SEED_SHOE_ITEMS;
  const historyDays = isStagingSeed ? 6 : 365;
  const businessDayHistoryDays = isStagingSeed ? 6 : 30;
  const seedLabel = isStagingSeed ? "Staging sample" : "Development sample";
  const seedNamePrefix = isStagingSeed ? "C-" : "L-";
  const now = new Date();
  const soldItems = []; // flattened sellable lines: standard items + each shoe size
  const seedDate = (daysAgo) => {
    const date = new Date(now);
    date.setDate(date.getDate() - daysAgo);
    return date;
  };
  const purchaseBudgets = {};
  for (const budget of [
    {
      key: "active",
      name: isStagingSeed ? "Staging Quick Restock" : "October Restock Plan",
      amount: isStagingSeed ? 15000 : 85000,
      status: "active",
      startDaysAgo: 3,
      endDaysAhead: 14,
    },
    {
      key: "completed",
      name: isStagingSeed
        ? "Staging Previous Test Order"
        : "Previous Household Order",
      amount: isStagingSeed ? 8000 : 42000,
      status: "completed",
      startDaysAgo: 20,
      endDaysAhead: 0,
    },
    {
      key: "recycled",
      name: isStagingSeed
        ? "Staging Archived Test Plan"
        : "Archived Electronics Plan",
      amount: isStagingSeed ? 5000 : 30000,
      status: "recycled",
      startDaysAgo: 35,
      endDaysAhead: 0,
    },
  ]) {
    const createdAt = seedDate(budget.startDaysAgo).toISOString();
    const record = {
      name: budget.name,
      amount: budget.amount,
      startDate: _seedLocalDateStr(seedDate(budget.startDaysAgo)),
      endDate: _seedLocalDateStr(
        new Date(now.getTime() + budget.endDaysAhead * 86400000),
      ),
      status: budget.status,
      createdAt,
      createdBy: "system",
      ...(budget.status === "completed"
        ? { completedAt: seedDate(2).toISOString() }
        : {}),
      ...(budget.status === "recycled"
        ? { recycledAt: seedDate(12).toISOString() }
        : {}),
      purchaseHistory:
        budget.status === "completed"
          ? [
              {
                wishId: null,
                itemName: "Household essentials",
                qty: 12,
                actualBuyPrice: 1250,
                total: 15000,
                date: seedDate(4).toISOString(),
                createdBy: "system",
              },
            ]
          : [],
    };
    record.id = await dbAdd("purchase_budgets", record);
    purchaseBudgets[budget.key] = record;
  }
  setSelectedPurchaseBudgetId(purchaseBudgets.active.id);

  // ── Standard items ──────────────────────────────────────────────
  for (const s of standardSeedItems) {
    const variants =
      s.hasVariants && Array.isArray(s.variants) ? s.variants : null;
    const itemQty = variants
      ? variants.reduce((total, variant) => total + (Number(variant.qty) || 0), 0)
      : s.qty;
    const profit = s.sell - s.buy;
    const id = await dbAdd("items", {
      type: s.type,
      code: s.code,
      fbId: "seed_item_" + (isStagingSeed ? "staging_" : "development_") + s.code,
      name: seedNamePrefix + s.name,
      notes: s.notes || "",
      variant: s.variant || "",
      ...(s.brand ? { brand: s.brand } : {}),
      ...(Number.isInteger(s.minQty) ? { minQty: s.minQty } : {}),
      ...(s.expiryDays != null
        ? { expiryDate: _seedLocalDateStr(seedDate(-s.expiryDays)) }
        : {}),
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit,
      qty: s.isRecord ? 0 : itemQty,
      isRecord: s.isRecord === true,
      hasVariants: s.hasVariants === true,
      createdAt: now.toISOString(),
    });
    if (variants) {
      for (const variant of variants) {
        const buyPrice = variant.buy ?? s.buy;
        const sellPrice = variant.sell ?? s.sell;
        const variantName = seedNamePrefix + s.name + " (" + variant.size + ")";
        await dbAdd("shoe_sizes", {
          itemCode: s.code,
          itemId: id,
          fbId:
            "seed_size_" +
            (isStagingSeed ? "staging_" : "development_") +
            s.code +
            "_" +
            variant.size,
          size: variant.size,
          sizeGroup: variant.size,
          qty: variant.qty,
          buyPrice,
          sellPrice,
          profit: sellPrice - buyPrice,
          codeSize: s.code + "_" + variant.size,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        });
        if (variant.qty > 0) {
          soldItems.push({
            id,
            code: s.code,
            name: variantName,
            type: s.type,
            buyPrice,
            sellPrice,
            size: variant.size,
          });
        }
      }
    } else if (s.isRecord || s.qty > 0) {
      soldItems.push({
        id,
        code: s.code,
        name: seedNamePrefix + s.name,
        type: s.type,
        buyPrice: s.buy,
        sellPrice: s.sell,
        size: "",
      });
    }
  }

  // ── Footwear items + per-size stock ─────────────────────────────
  for (const s of shoeSeedItems) {
    const totalQty = s.sizes.reduce((t, sz) => t + sz.qty, 0);
    const pid = await dbAdd("items", {
      code: s.code,
      fbId: "seed_item_" + (isStagingSeed ? "staging_" : "development_") + s.code,
      name: seedNamePrefix + s.name,
      type: "Footwear",
      category: "Footwear",
      isShoe: true,
      notes: s.notes || "",
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit: s.sell - s.buy,
      qty: totalQty,
      createdAt: now.toISOString(),
    });
    for (const sz of s.sizes) {
      await dbAdd("shoe_sizes", {
        itemCode: s.code,
        itemId: pid,
        fbId:
          "seed_size_" +
          (isStagingSeed ? "staging_" : "development_") +
          s.code +
          "_" +
          sz.size,
        size: sz.size,
        qty: sz.qty,
        buyPrice: s.buy,
        sellPrice: s.sell,
        profit: s.sell - s.buy,
        codeSize: s.code + "_" + sz.size,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
      if (sz.qty > 0) {
        soldItems.push({
          id: pid,
          code: s.code,
          name: seedNamePrefix + s.name + " (Size " + sz.size + ")",
          type: "Footwear",
          buyPrice: s.buy,
          sellPrice: s.sell,
          size: sz.size,
        });
      }
    }
  }

  // ── Sales history - two years of modest daily activity ───────────
  let saleSeq = 0;
  const salesByBusinessDate = new Map();
  for (const sale of preservedSales) {
    const businessDate =
      sale.businessDate || String(sale.date || "").slice(0, 10);
    if (!businessDate) continue;
    const stats = salesByBusinessDate.get(businessDate) || {
      salesCount: 0,
      revenue: 0,
      profit: 0,
      itemsSold: 0,
    };
    const qty = Number(sale.qty) || 0;
    const price = Number(sale.priceUsed ?? sale.actualPrice ?? sale.sellPrice) || 0;
    const buyPrice = Number(sale.buyPrice) || 0;
    stats.salesCount += 1;
    stats.revenue += Number(sale.revenue) || qty * price;
    stats.profit += Number(sale.profit) || qty * (price - buyPrice);
    stats.itemsSold += qty;
    salesByBusinessDate.set(businessDate, stats);
  }
  for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
    const d = new Date(now);
    d.setDate(d.getDate() - dayOffset);
    const businessDate = _seedLocalDateStr(d);
    if (
      preservedBusinessDates.has(businessDate) ||
      salesByBusinessDate.has(businessDate)
    )
      continue;
    const dow = d.getDay();
    const salesToday = _seedSalesToday(dayOffset, dow, isStagingSeed);

    for (let i = 0; i < salesToday; i++) {
      const pick = soldItems[(saleSeq * 7 + i * 3) % soldItems.length];
      const qty = 1 + (saleSeq % 3);
      const overridden = saleSeq % 5 === 0;
      const actualPrice = overridden
        ? Math.max(
            pick.buyPrice,
            pick.sellPrice - Math.round(pick.sellPrice * 0.1),
          )
        : pick.sellPrice;
      const revenue = qty * actualPrice;
      const profit = qty * (actualPrice - pick.buyPrice);
      const saleTime = new Date(d);
      saleTime.setHours(9 + (i % 9), (i * 17) % 60, 0, 0);
      const payment = _seedSalePayment(saleSeq);
      const customer = Math.floor(i / 2) % 6 === 0
        ? [
            ["C-0001", "Amina Wanjiku"],
            ["C-0002", "Brian Otieno"],
            ["C-0003", "Chao Kariuki"],
            ["C-0004", "Deka Muli"],
            ["C-0005", "Esther Njeri"],
            ["C-0006", "Farah Hassan"],
          ][Math.floor(i / 12) % 6]
        : null;

      const sale = {
        itemId: pick.id,
        itemCode: pick.code,
        fbId: "dev-seed-sale-" + businessDate + "-" + i,
        receiptId:
          "dev-seed-receipt-" +
          businessDate +
          "-" +
          Math.floor(i / 2),
        itemName: pick.name,
        itemType: pick.type,
        itemSize: pick.size || "",
        qty,
        buyPrice: pick.buyPrice,
        sellPrice: pick.sellPrice,
        priceUsed: actualPrice,
        actualPrice,
        revenue,
        profit,
        overridden,
        ...payment,
        soldBy: ["onchari", "vanice", "trevor"][saleSeq % 3],
        businessDate,
        date: saleTime.toISOString(),
        ...(customer && {
          customerId: customer[0],
          customerName: customer[1],
        }),
      };
      await dbAdd("sales", sale);
      const dayStats = salesByBusinessDate.get(businessDate) || {
        salesCount: 0,
        revenue: 0,
        profit: 0,
        itemsSold: 0,
      };
      dayStats.salesCount++;
      dayStats.revenue += revenue;
      dayStats.profit += profit;
      dayStats.itemsSold += qty;
      salesByBusinessDate.set(businessDate, dayStats);
      saleSeq++;
    }
  }

  // ── Recent business-day history with one currently open day ─────
  for (
    let dayOffset = businessDayHistoryDays;
    dayOffset >= 0;
    dayOffset--
  ) {
    const date = seedDate(dayOffset);
    const businessDate = _seedLocalDateStr(date);
    if (preservedBusinessDates.has(businessDate)) continue;
    const isToday = dayOffset === 0;
    const openedAt = isToday ? new Date(now) : new Date(date);
    if (!isToday) openedAt.setHours(8, 0, 0, 0);
    const closedAt = new Date(date);
    closedAt.setHours(18, 0, 0, 0);
    const stats = salesByBusinessDate.get(businessDate) || {
      salesCount: 0,
      revenue: 0,
      profit: 0,
      itemsSold: 0,
    };
    await dbAdd("business_days", {
      businessDate,
      business_date: businessDate,
      status: isToday ? "OPEN" : "LOCKED",
      openedAt: openedAt.toISOString(),
      opened_at: openedAt.toISOString(),
      last_opened_at: openedAt.toISOString(),
      closedAt: isToday ? null : closedAt.toISOString(),
      closed_at: isToday ? null : closedAt.toISOString(),
      final_locked_at: isToday
        ? null
        : new Date(closedAt.getTime() + 60000).toISOString(),
      reopenedCount: 0,
      reopened_count: 0,
      openingCash: 5000,
      openingTill: 8000,
      openingMpesa: 2500,
      cashCounted: isToday ? null : 5000 + Math.round(stats.revenue * 0.4),
      tillCounted: isToday ? null : 8000 + Math.round(stats.revenue * 0.35),
      mpesaCounted: isToday ? null : 2500 + Math.round(stats.revenue * 0.25),
      salesCount: stats.salesCount,
      revenue: stats.revenue,
      profit: stats.profit,
      itemsSold: stats.itemsSold,
      notes: isToday ? seedLabel + " day" : seedLabel + " session",
      createdAt: openedAt.toISOString(),
    });
  }

  // ── Wishlist entries ─────────────────────────────────────────────
  const wishNames = isStagingSeed
    ? STAGING_SEED_WISHLIST_NAMES
    : [
        "Solar Lamp - Rechargeable",
        "School Bag - Junior",
        "Motorcycle Helmet",
        "LED Bulb 12W",
        "Extension Cable 5m",
        "Phone Charger Type C",
        "USB Flash Drive 32GB",
        "Earphones Wired",
        "Water Bottle 1L",
        "Stainless Flask 500ml",
        "Kitchen Knife Set",
        "Plastic Storage Box",
        "Laundry Basket",
        "Bath Towel Large",
        "School Shoes Black",
        "Canvas Sneakers",
        "Plain T-Shirt",
        "Denim Trousers",
        "Rain Jacket",
        "Umbrella Medium",
        "Torch Rechargeable",
        "Power Bank 10000mAh",
        "Bluetooth Speaker",
        "Notebook A5",
        "Ballpoint Pens Pack",
        "School Uniform Shirt",
        "Lunch Box",
        "Rice Cooker 2L",
        "Water Filter Jug",
        "Batteries AA Pack",
        "Cleaning Bucket",
      ];
  const wishNotes = [
    "Add to next stock order",
    "Compare prices before buying",
    "Customer requests this item",
    "Check quality before purchase",
    "Keep a few pieces in reserve",
    "Preferred colour is black",
    "Ask supplier for bulk price",
    "Restock when current stock is low",
    "Confirm warranty before ordering",
    "Check seasonal demand before buying",
  ];
  const wishUnits = ["Pcs", "Boxes", "Bags", "Sets", "Pairs"];
  const wishPriorities = ["urgent", "high", "medium", "low"];
  const wishStatuses = ["planned", "in_progress", "stocked", "cancelled"];
  const wishSuppliers = [
    "Nairobi Wholesale",
    "City Traders",
    "Eastside Supplies",
    "Market Centre",
    "Corner Depot",
  ];
  const wishCategories = [
    "Electronics",
    "Clothes",
    "General",
    "Plastics",
    "Food",
    "Household",
  ];
  const wishSources = ["app", "manual", "sale-monitor", "backfill"];
  const wishSeed = [];

  for (let i = 0; i < (isStagingSeed ? wishNames.length : 60); i++) {
    const baseName = wishNames[i % wishNames.length];
    const name =
      i < wishNames.length
        ? baseName
        : baseName + " #" + (Math.floor(i / wishNames.length) + 1);
    const priority = wishPriorities[i % wishPriorities.length];
    const status = wishStatuses[i % wishStatuses.length];
    const category = wishCategories[i % wishCategories.length];
    const supplierId = wishSuppliers[i % wishSuppliers.length];
    const unit = wishUnits[i % wishUnits.length];
    const qty = 2 + ((i * 3) % 24);
    const requestedQty = qty + (i % 4) * 2;
    const purchasedQty =
      status === "stocked"
        ? requestedQty
        : status === "in_progress"
          ? Math.max(0, Math.floor(requestedQty / 2))
          : 0;
    const estimatedCost = 150 + ((i * 211) % 2600);
    const note = wishNotes[i % wishNotes.length];
    const source = wishSources[i % wishSources.length];
    const purchaseStatus =
      status === "stocked"
        ? "stocked"
        : status === "cancelled"
          ? "cancelled"
          : purchasedQty > 0
            ? "partial"
            : "unstocked";
    const dateOffset = ((i % 9) + 1) * 2;
    const purchaseDate =
      status === "stocked" || status === "in_progress"
        ? new Date(now)
        : new Date(now);
    purchaseDate.setDate(purchaseDate.getDate() - dateOffset);
    const dayPurchaseDate =
      status === "stocked" || status === "in_progress"
        ? _seedLocalDateStr(purchaseDate)
        : null;
    const stockedAt = status === "stocked" ? new Date(now).toISOString() : null;
    const vendorQuotes = [
      {
        supplier: supplierId,
        price: estimatedCost,
        qty: requestedQty,
        currency: "KES",
        updatedAt: now.toISOString(),
      },
      {
        supplier: wishSuppliers[(i + 1) % wishSuppliers.length],
        price: Math.max(120, estimatedCost - 180),
        qty: Math.max(1, requestedQty - 1),
        currency: "KES",
        updatedAt: now.toISOString(),
      },
    ];

    wishSeed.push({
      name,
      unit,
      qty,
      requestedQty,
      purchasedQty,
      estimatedCost,
      note,
      supplierId,
      category,
      status,
      priority,
      source,
      purchaseStatus,
      purchaseBudgetId:
        status === "stocked"
          ? purchaseBudgets.completed.id
          : status === "in_progress" || i % 5 === 0
            ? purchaseBudgets.active.id
            : "",
      type: category,
      dayPurchaseDate,
      stockedAt,
      stockedItemId: null,
      vendorQuotes,
      createdAt: now.toISOString(),
      createdBy: "system",
      updatedAt: now.toISOString(),
      updatedBy: "system",
    });
  }

  const existingWishlist = (await dbAll("wishlist")) || [];
  const existingWishlistByName = new Map(
    existingWishlist
      .filter((item) => item && item.name)
      .map((item) => [String(item.name).trim().toLowerCase(), item]),
  );

  for (let i = 0; i < wishSeed.length; i++) {
    const w = wishSeed[i];
    const normalizedName = String(w.name || "")
      .trim()
      .toLowerCase();
    const match = normalizedName
      ? existingWishlistByName.get(normalizedName)
      : null;
    const seedEntry = {
      ...w,
      name: w.name,
      unit: w.unit || "Pcs",
      qty: w.qty,
      requestedQty: w.requestedQty || w.qty,
      purchasedQty: w.purchasedQty || 0,
      estimatedCost: w.estimatedCost || 150 + (i % 8) * 100,
      note: w.note || "",
      supplierId: w.supplierId || wishSuppliers[i % wishSuppliers.length],
      category: w.category || wishCategories[i % wishCategories.length],
      status: normalizeWishlistStatus(w.status),
      priority: w.priority || wishPriorities[i % wishPriorities.length],
      source: w.source || "app",
      purchaseStatus: w.purchaseStatus || "unstocked",
      purchaseBudgetId: w.purchaseBudgetId || "",
      type: w.type || w.category || "",
      dayPurchaseDate: w.dayPurchaseDate || null,
      stockedAt: w.stockedAt || null,
      stockedItemId: w.stockedItemId || null,
      vendorQuotes: Array.isArray(w.vendorQuotes) ? w.vendorQuotes : [],
      updatedAt: now.toISOString(),
      updatedBy: "system",
    };

    if (match) {
      Object.assign(match, seedEntry, {
        updatedAt: now.toISOString(),
        updatedBy: "system",
      });
      await dbPut("wishlist", match);
      continue;
    }

    await dbAdd("wishlist", {
      ...seedEntry,
      createdAt: now.toISOString(),
      createdBy: "system",
    });
  }

  const seededWishlistItems = await dbAll("wishlist");
  const seededItemsByName = new Map(
    (await dbAll("items")).map((item) => [
      String(item.name || "")
        .trim()
        .toLowerCase(),
      item,
    ]),
  );
  for (const wish of seededWishlistItems) {
    if (wishStatus(wish) !== "stocked") continue;
    const match = seededItemsByName.get(
      String(wish.name || "")
        .trim()
        .toLowerCase(),
    );
    const stockedItemId = match ? match.id : null;
    if (String(wish.stockedItemId ?? "") !== String(stockedItemId ?? "")) {
      wish.stockedItemId = stockedItemId;
      await dbPut("wishlist", wish);
    }
  }
  const seededWishListMaps = {
    Electronics: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "electronics",
    ),
    Clothes: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "clothes",
    ),
    General: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "general",
    ),
    Plastics: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "plastics",
    ),
    Food: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "food",
    ),
    Household: seededWishlistItems.filter(
      (item) => String(item.category || "").toLowerCase() === "household",
    ),
  };

  const savedListSeeds = [
    {
      name: "Electronics Run",
      category: "Electronics",
      supply: "Nairobi Wholesale",
      budget: 60000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 5 * 86400000)),
      itemIds: (seededWishListMaps.Electronics || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Apparel & Accessories",
      category: "Clothes",
      supply: "City Traders",
      budget: 42500,
      status: "ordering",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 7 * 86400000)),
      itemIds: (seededWishListMaps.Clothes || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Household Essentials",
      category: "Household",
      supply: "Market Centre",
      budget: 35000,
      status: "partial",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 9 * 86400000)),
      itemIds: (seededWishListMaps.Household || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "General Supplies",
      category: "General",
      supply: "Eastside Supplies",
      budget: 28000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 10 * 86400000)),
      itemIds: (seededWishListMaps.General || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Plastics & Storage",
      category: "Plastics",
      supply: "Corner Depot",
      budget: 32000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 12 * 86400000)),
      itemIds: (seededWishListMaps.Plastics || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
    {
      name: "Food & Pantry",
      category: "Food",
      supply: "Nairobi Wholesale",
      budget: 26000,
      status: "planned",
      dueDate: _seedLocalDateStr(new Date(now.getTime() + 14 * 86400000)),
      itemIds: (seededWishListMaps.Food || [])
        .slice(0, 10)
        .map((item) => item.id),
    },
  ];
  const savedLists = (
    isStagingSeed ? savedListSeeds.slice(0, 2) : savedListSeeds
  ).map((list) => ({
    ...list,
    id:
      "wish-list-" +
      Date.now() +
      "-" +
      Math.random().toString(36).slice(2, 8) +
      "-" +
      list.category.toLowerCase().replace(/[^a-z]+/g, "-"),
    itemIds: [
      ...new Set(
        (list.itemIds || []).filter((id) => id !== undefined && id !== null),
      ),
    ],
  }));

  localStorage.setItem(KEY_WISHLIST_SAVED_LISTS, JSON.stringify(savedLists));
  localStorage.setItem(KEY_WISHLIST_SUPPLIERS, JSON.stringify(wishSuppliers));

  // ── Finance entries ──────────────────────────────────────────────
  const financeSeed = isStagingSeed
    ? [
        {
          type: "injection",
          amount: 15000,
          description: "Owner capital for demo stock",
          account: "bank",
          daysAgo: 5,
        },
        {
          type: "expense",
          amount: 2400,
          description: "Small restock and shop supplies",
          account: "cash",
          daysAgo: 2,
        },
      ]
    : [];
  if (!isStagingSeed) {
    financeSeed.push({
      type: "injection",
      amount: 100000,
      description: "Opening owner capital",
      account: "bank",
      date: _seedLocalDateStr(
        new Date(now.getFullYear(), now.getMonth() - 23, 1),
      ),
    });
    for (let monthOffset = 23; monthOffset >= 0; monthOffset--) {
      const month = new Date(now.getFullYear(), now.getMonth() - monthOffset, 1);
      const monthKey =
        month.getFullYear() +
        "-" +
        String(month.getMonth() + 1).padStart(2, "0");
      const revenue = [...salesByBusinessDate.entries()]
        .filter(([date]) => date.startsWith(monthKey))
        .reduce((total, [, stats]) => total + stats.revenue, 0);
      const stockRestock = Math.max(
        5000,
        Math.round((revenue * 0.4) / 100) * 100,
      );
      const bankRestock = Math.round((stockRestock * 0.625) / 100) * 100;
      const monthEntries = [
        {
          type: "expense",
          amount: bankRestock,
          expenseCategory: "Stock restocking",
          description: "Monthly stock restock paid from bank",
          account: "bank",
          day: 12,
        },
        {
          type: "expense",
          amount: stockRestock - bankRestock,
          expenseCategory: "Stock restocking",
          description: "Monthly stock restock paid from till",
          account: "till",
          day: 12,
        },
        {
          type: "rent",
          amount: 12000,
          expenseCategory: "Rent",
          description: "Shop rent",
          account: "bank",
          day: 1,
        },
        {
          type: "expense",
          amount: 2000 + (monthOffset % 4) * 250,
          expenseCategory: "Utilities",
          description: "Electricity and water",
          account: "mpesa",
          day: 20,
        },
      ];
      if (monthOffset % 3 === 0) {
        monthEntries.push({
          type: "withdrawal",
          amount: 5000 + (monthOffset % 4) * 1000,
          description: "Owner drawings",
          account: "cash",
          day: 25,
        });
      }
      if (monthOffset === 11) {
        monthEntries.push({
          type: "injection",
          amount: 50000,
          description: "Additional working capital",
          account: "bank",
          day: 5,
        });
      }
      for (const entry of monthEntries) {
        const d = new Date(month);
        d.setDate(entry.day);
        if (d <= now) {
          financeSeed.push({
            type: entry.type,
            amount: entry.amount,
            description: entry.description,
            date: _seedLocalDateStr(d),
          });
        }
      }
    }
    for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
      const date = _seedLocalDateStr(seedDate(dayOffset));
      for (const entry of _seedDailyExpenses(dayOffset)) {
        financeSeed.push({
          type: entry.type || "expense",
          amount: entry.amount,
          description: entry.description,
          expenseCategory: entry.category,
          account: entry.account,
          date,
        });
      }
    }
  }
  for (const f of financeSeed) {
    const d = f.date
      ? new Date(f.date + "T12:00:00")
      : seedDate(f.daysAgo);
    const cat =
      f.type === "injection"
        ? "owner_capital"
        : f.type === "withdrawal"
          ? "cash_drawer"
          : "general";
    await dbAdd("finances", {
      type: f.type,
      amount: f.amount,
      description: f.description,
      category: cat,
      ...(f.expenseCategory ? { expenseCategory: f.expenseCategory } : {}),
      account: f.account || "cash",
      date: f.date || _seedLocalDateStr(d),
      createdAt: d.toISOString(),
      createdBy: "system",
    });
  }

  // ── Customer credit ledger ───────────────────────────────────────
  const customerSeeds = [
    {
      customerId: "C-0001",
      name: "Amina Wanjiku",
      phone: "0700000101",
      transactions: [
        {
          type: "item",
          itemName: "School uniform shirt",
          qty: 2,
          unitPrice: 850,
          daysAgo: 8,
        },
        { type: "payment", amount: 700, paymentMethod: "Cash", daysAgo: 3 },
      ],
    },
    {
      customerId: "C-0002",
      name: "Brian Otieno",
      phone: "0700000102",
      transactions: [
        {
          type: "item",
          itemName: "Cooking oil 1L",
          qty: 4,
          unitPrice: 320,
          daysAgo: 6,
        },
        { type: "payment", amount: 1280, paymentMethod: "M-Pesa", daysAgo: 1 },
      ],
    },
    {
      customerId: "C-0003",
      name: "Chao Kariuki",
      phone: "0700000103",
      transactions: [
        {
          type: "item",
          itemName: "Extension cable",
          qty: 1,
          unitPrice: 650,
          daysAgo: 5,
        },
        {
          type: "return",
          itemName: "Extension cable",
          qty: 1,
          unitPrice: 200,
          daysAgo: 2,
        },
      ],
    },
    {
      customerId: "C-0004",
      name: "Deka Muli",
      phone: "0700000104",
      transactions: [
        {
          type: "item",
          itemName: "Laundry basket",
          qty: 1,
          unitPrice: 380,
          daysAgo: 7,
        },
        { type: "payment", amount: 600, paymentMethod: "Cash", daysAgo: 4 },
      ],
    },
    {
      customerId: "C-0005",
      name: "Esther Njeri",
      phone: "0700000105",
      transactions: [],
    },
    {
      customerId: "C-0006",
      name: "Farah Hassan",
      phone: "0700000106",
      transactions: [
        {
          type: "item",
          itemName: "LED bulbs",
          qty: 5,
          unitPrice: 180,
          daysAgo: 10,
        },
        {
          type: "item",
          itemName: "Notebook A5",
          qty: 3,
          unitPrice: 80,
          daysAgo: 4,
        },
        { type: "payment", amount: 500, paymentMethod: "M-Pesa", daysAgo: 1 },
      ],
    },
  ];
  for (const customerSeed of isStagingSeed
    ? customerSeeds.slice(0, 2)
    : customerSeeds) {
    const createdAt = seedDate(12).toISOString();
    const customer = {
      customerId: customerSeed.customerId,
      name: customerSeed.name,
      phone: customerSeed.phone,
      balance: 0,
      totalTaken: 0,
      totalPaid: 0,
      lastDate: "",
      createdAt,
      updatedAt: now.toISOString(),
      fbId: "",
    };
    customer.id = await dbAdd("customers", customer);

    let totalTaken = 0;
    let totalReturns = 0;
    let totalPaid = 0;
    let lastDate = "";
    for (const entry of customerSeed.transactions) {
      const transactionDate = _seedLocalDateStr(seedDate(entry.daysAgo));
      const isPayment = entry.type === "payment";
      const totalValue = isPayment
        ? 0
        : Number(entry.qty) * Number(entry.unitPrice);
      if (entry.type === "item") totalTaken += totalValue;
      if (entry.type === "return") totalReturns += totalValue;
      if (isPayment) totalPaid += Number(entry.amount);
      if (transactionDate > lastDate) lastDate = transactionDate;
      await dbAdd("customer_txns", {
        customerId: customerSeed.customerId,
        customerName: customerSeed.name,
        type: entry.type,
        itemName: entry.itemName || "",
        variant: "",
        size: "",
        qty: entry.qty || 0,
        unitPrice: entry.unitPrice || 0,
        totalValue,
        amount: isPayment
          ? Number(entry.amount)
          : entry.type === "return"
            ? -totalValue
            : totalValue,
        paymentMethod: entry.paymentMethod || "",
        note: seedLabel + " transaction",
        date: transactionDate,
        createdAt: seedDate(entry.daysAgo).toISOString(),
        fbId: "",
      });
    }
    customer.totalTaken = totalTaken;
    customer.totalPaid = totalPaid;
    customer.balance = totalTaken - totalReturns - totalPaid;
    customer.lastDate = lastDate;
    await dbPut("customers", customer);
  }
}

export async function _ensureDevSeedDataCurrent() {
  if (getFirebaseEnv() !== "development" || !DB_NAME.endsWith("_dev")) return;
  if (!db.objectStoreNames.contains("sync_meta")) return;

  const releaseId = _devSeedReleaseId();
  const state = await dbGet("sync_meta", DEV_SEED_STATE_KEY);
  if (state && state.releaseId === releaseId) return;

  const preservedSales = await dbAll(STORES.SALES);
  const preservedBusinessDays = await dbAll(STORES.BDAYS);

  await DB.clearAll([
    STORES.ITEMS,
    STORES.SIZES,
    STORES.FINANCES,
    STORES.TYPES,
    STORES.WISHLIST,
    STORES.PURCHASE_BUDGETS,
    "customers",
    "customer_txns",
    "stock_moves",
    "photos",
    "sync_queue",
    "sync_dead_letters",
    "sync_audit",
  ]);

  await loadTypes();
  await seedDevDatabase({
    preservedSales,
    preservedBusinessDays,
  });

  if (preservedSales.length) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("sales", "readwrite");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      preservedSales.forEach((sale) => tx.objectStore("sales").put(sale));
    });
  }
  if (preservedBusinessDays.length) {
    await new Promise((resolve, reject) => {
      const tx = db.transaction("business_days", "readwrite");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      preservedBusinessDays.forEach((day) =>
        tx.objectStore("business_days").put(day),
      );
    });
  }

  await runStockLedgerMigrationCutover();
  await _seedDevelopmentRecords();
  await dbPut("sync_meta", {
    key: DEV_SEED_STATE_KEY,
    releaseId,
    appVersion: APP_VERSION,
    seedDataVersion: DEV_SEED_DATA_VERSION,
    updatedAt: new Date().toISOString(),
  });
  console.log("[DEV SEED] Auto-updated seed data:", releaseId);
}
window.ensureDevSeedDataCurrent = _ensureDevSeedDataCurrent;

// ── Rebuild the Development database with fresh sample data ─────────
// Hard-guarded: refuses to run unless the app is actually in the
// Development environment AND the currently-open database is the
// dev-suffixed one - a rebuild here can never reach production data.
async function rebuildDevDatabaseWithSeed() {
  if (getFirebaseEnv() !== "development" || !DB_NAME.endsWith("_dev")) {
    toast(
      "Error: Rebuild with sample data is only available in Development mode",
      "err",
    );
    return;
  }

  const input = prompt(
    "REBUILD DEVELOPMENT DATABASE\n\n" +
      "This wipes the local development database (" +
      DB_NAME +
      ") only and replaces it with a clean, complete sample dataset for inventory, footwear, " +
      "sales, customers, business days, purchase budgets, wishlist, and finance.\n\n" +
      "Your production data lives in a separate database and is never touched by this.\n\n" +
      "Type SEED to confirm:",
  );
  if (input !== "SEED") {
    toast("Rebuild cancelled", "");
    return;
  }

  try {
    toast("Rebuilding development database...", "");

    const preservedSales = await dbAll(STORES.SALES);
    const preservedBusinessDays = await dbAll(STORES.BDAYS);

    await DB.clearAll([
      STORES.ITEMS,
      STORES.SIZES,
      STORES.FINANCES,
      STORES.TYPES,
      STORES.WISHLIST,
      STORES.PURCHASE_BUDGETS,
      "customers",
      "customer_txns",
      "stock_moves",
      "photos",
      "sync_queue",
      "sync_dead_letters",
      "sync_audit",
    ]);
    if (db.objectStoreNames.contains("sync_meta")) {
      await dbDelete("sync_meta", "stock_ledger_migration");
    }

    setAllItems([]);
    setActiveDay(null);
    setTypes([]);
    _selectedWishlistIds.clear();
    setActiveWishlistView("main");
    clearAllPhotoCache();
    _clearAllDayReconKeys();

    await loadTypes();
    await seedDevDatabase({
      preservedSales,
      preservedBusinessDays,
    });

    if (db.objectStoreNames.contains("sales")) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("sales", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("sales");
        preservedSales.forEach((sale) => store.put(sale));
      });
    }
    if (db.objectStoreNames.contains("business_days")) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction("business_days", "readwrite");
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        const store = tx.objectStore("business_days");
        preservedBusinessDays.forEach((day) => store.put(day));
      });
    }
    await runStockLedgerMigrationCutover();
    await _seedDevelopmentRecords();
    await loadActiveDay();
    await dbPut("sync_meta", {
      key: DEV_SEED_STATE_KEY,
      releaseId: _devSeedReleaseId(),
      appVersion: APP_VERSION,
      seedDataVersion: DEV_SEED_DATA_VERSION,
      updatedAt: new Date().toISOString(),
    });

    setAllItems(await dbAll("items"));
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    updateHeader();
    await renderWishlistPage();
    await renderPurchaseBudget();
    renderDayState();
    await renderDaySessionsList();

    toast("Development database rebuilt with sample data!", "ok");
    console.log("[DEV SEED] Rebuild complete on " + DB_NAME);
  } catch (e) {
    toast("Error: Rebuild failed: " + e.message, "err");
    console.error("[DEV SEED]", e);
  }
}
window.rebuildDevDatabaseWithSeed = rebuildDevDatabaseWithSeed;

async function rebuildStagingDatabaseWithSeed() {
  if (
    getFirebaseEnv() !== "staging" ||
    DB_NAME !== "InventoryApp_staging" ||
    currentUser?.role !== "super"
  ) {
    toast(
      "Error: Sample data can only be loaded into this device's Staging database by a super user",
      "err",
    );
    return;
  }

  const input = prompt(
    "RESET LOCAL STAGING DATABASE\n\n" +
      "This permanently replaces the local Staging database on this device " +
      "with the lean Staging sample dataset, separate from Development. Unsent local Staging changes " +
      "will be removed.\n\n" +
      "Staging cloud data is not deleted. The sample changes may sync to " +
      "Staging only; Production is blocked.\n\n" +
      "Type SEED to confirm:",
  );
  if (input !== "SEED") {
    toast("Staging seed reset cancelled", "");
    return;
  }

  try {
    toast("Rebuilding local Staging data...", "");
    await _withSyncLock(() =>
      _withSyncLease(async () => {
        await DB.clearAll([
          STORES.ITEMS,
          STORES.SALES,
          STORES.SIZES,
          STORES.FINANCES,
          STORES.BDAYS,
          STORES.TYPES,
          STORES.WISHLIST,
          STORES.PURCHASE_BUDGETS,
          "customers",
          "customer_txns",
          "stock_moves",
          "photos",
          "sync_queue",
          "sync_dead_letters",
          "sync_audit",
          "deleted_sales",
          "deleted_finances",
        ]);
        for (const entry of await dbAll("sync_meta")) {
          if (String(entry.key || "").startsWith("sync-log:"))
            await dbDelete("sync_meta", entry.key);
        }

        setAllItems([]);
        setActiveDay(null);
        setTypes([]);
        _selectedWishlistIds.clear();
        setActiveWishlistView("main");
        clearAllPhotoCache();
        _clearAllDayReconKeys();

        await loadTypes();
        await seedDevDatabase({ profile: "staging" });
        await runStockLedgerMigrationCutover();
        await loadActiveDay();
      }),
    );

    setAllItems(await dbAll("items"));
    await enrichShoeItems(allItems);
    await renderList();
    await renderDashboard();
    updateHeader();
    await renderWishlistPage();
    await renderPurchaseBudget();
    await renderDaySessionsList();
    renderDayState();
    await renderSyncHistory();
    updateSyncDot();
    toast("Local Staging database rebuilt with the lean sample data.", "ok");
  } catch (error) {
    toast("Error: Staging seed reset failed: " + error.message, "err");
    console.error("[STAGING SEED]", error);
  }
}
window.rebuildStagingDatabaseWithSeed = rebuildStagingDatabaseWithSeed;
