// Loads sample data into the Development and Staging databases.

import {
  APP_VERSION,
  DEV_SEED_DATA_VERSION,
  DEV_SEED_STATE_KEY,
  KEY_WISHLIST_SUPPLIERS,
  STORES,
  _devSeedReleaseId,
} from "../core/config.js?build=01bb3a137a77";
import { DB_NAME, db } from "../db/connection.js?build=01bb3a137a77";
import { DB, dbAdd, dbAll, dbDelete, dbGet, dbPut } from "../db/store.js?build=01bb3a137a77";
import { toast } from "../ui/dom.js?build=01bb3a137a77";
import { updateHeader } from "../ui/refresh.js?build=01bb3a137a77";
import { clearAllPhotoCache } from "../photos/photo-store.js?build=01bb3a137a77";
import { allItems, setAllItems, setTypes } from "../inventory/catalog-state.js?build=01bb3a137a77";
import { enrichShoeItems } from "../inventory/shoe-sizes.js?build=01bb3a137a77";
import {
  runStockLedgerMigrationCutover,
} from "../inventory/stock-ledger-migration.js?build=01bb3a137a77";
import { loadTypes } from "../inventory/category-store.js?build=01bb3a137a77";
import { renderList } from "../inventory/stock-list.js?build=01bb3a137a77";
import {
  KEY_WISHLIST_SAVED_LISTS,
  _selectedWishlistIds,
  setActiveWishlistView,
  setSelectedPurchaseBudgetId,
} from "../wishlist/state.js?build=01bb3a137a77";
import { normalizeWishlistStatus, wishStatus } from "../wishlist/wish-model.js?build=01bb3a137a77";
import { renderWishlistPage } from "../wishlist/page.js?build=01bb3a137a77";
import { renderPurchaseBudget } from "../wishlist/purchase-budget.js?build=01bb3a137a77";
import { renderDashboard } from "../reports/dashboard.js?build=01bb3a137a77";
import { loadActiveDay, setActiveDay } from "../day/business-day.js?build=01bb3a137a77";
import { renderDaySessionsList } from "../day/past-sessions.js?build=01bb3a137a77";
import { renderDayState } from "../day/reconciliation.js?build=01bb3a137a77";
import { getFirebaseEnv } from "../core/app-environment.js?build=01bb3a137a77";
import { updateSyncDot } from "../sync/status.js?build=01bb3a137a77";
import { _withSyncLease, _withSyncLock } from "../sync/lock.js?build=01bb3a137a77";
import { renderSyncHistory } from "../settings/sync-history.js?build=01bb3a137a77";
import { _clearAllDayReconKeys } from "../settings/data-reset.js?build=01bb3a137a77";
import {
  DEV_SEED_SHOE_ITEMS,
  DEV_SEED_STANDARD_ITEMS,
  STAGING_SEED_SHOE_ITEMS,
  STAGING_SEED_STANDARD_ITEMS,
  STAGING_SEED_WISHLIST_NAMES,
} from "./seed-data.js?build=01bb3a137a77";
import { currentUser } from "../auth/session.js?build=01bb3a137a77";
import { phoneStorage as localStorage } from "../core/phone-storage.js?build=01bb3a137a77";

// Local (not UTC) YYYY-MM-DD, matching todayDateStr()'s convention - avoids
// the day drifting by the local UTC offset when building past seed dates.
function _seedLocalDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + day;
}

async function seedDevDatabase(options = {}) {
  const preserveSales = options.preserveSales === true;
  const isStagingSeed = options.profile === "staging";
  const standardSeedItems = isStagingSeed
    ? STAGING_SEED_STANDARD_ITEMS
    : DEV_SEED_STANDARD_ITEMS;
  const shoeSeedItems = isStagingSeed
    ? STAGING_SEED_SHOE_ITEMS
    : DEV_SEED_SHOE_ITEMS;
  const historyDays = isStagingSeed ? 6 : 20;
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
    const profit = s.sell - s.buy;
    const id = await dbAdd("items", {
      type: s.type,
      code: s.code,
      name: seedNamePrefix + s.name,
      notes: s.notes || "",
      variant: s.variant || "",
      buyPrice: s.buy,
      sellPrice: s.sell,
      profit,
      qty: s.isRecord ? 0 : s.qty,
      isRecord: s.isRecord === true,
      hasVariants: s.hasVariants === true,
      createdAt: now.toISOString(),
    });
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

  // ── Performance and boundary fixtures ─────────────────────
  if (!isStagingSeed) {
    for (let index = 1; index <= 300; index += 1) {
      const quantity =
        index % 20 === 0 ? 999999 : index % 11 === 0 ? 0 : (index * 7) % 120;
      const buy = 50 + ((index * 13) % 1800);
      const sell = buy + 50 + ((index * 29) % 900);
      const code = "PERF-" + String(index).padStart(4, "0");
      await dbAdd("items", {
        type: index % 9 === 0 ? "Electronics" : "General",
        code,
        name: seedNamePrefix + "Performance Fixture " + index,
        notes: "Generated seed item for filtering, sorting, and large-list tests",
        variant: index % 7 === 0 ? "Large" : index % 5 === 0 ? "Small" : "",
        hasVariants: index % 7 === 0 || index % 5 === 0,
        buyPrice: buy,
        sellPrice: sell,
        profit: sell - buy,
        qty: quantity,
        isRecord: index % 37 === 0,
        incomplete: index % 101 === 0,
        missingFields: index % 101 === 0 ? ["sellPrice"] : [],
        createdAt: new Date(now.getTime() - index * 60000).toISOString(),
      });
    }
  }

  // ── Footwear items + per-size stock ─────────────────────────────
  for (const s of shoeSeedItems) {
    const totalQty = s.sizes.reduce((t, sz) => t + sz.qty, 0);
    const pid = await dbAdd("items", {
      code: s.code,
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
        size: sz.size,
        qty: sz.qty,
        buyPrice: s.buy,
        sellPrice: s.sell,
        profit: s.sell - s.buy,
        codeSize: s.code + "_" + sz.size,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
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

  // ── Sales history - last 21 days, varied volume, occasional price overrides ──
  const paymentCycle = ["cash", "cash", "cash", "mpesa"];
  let saleSeq = 0;
  const salesByBusinessDate = new Map();
  if (!preserveSales) {
    for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
      const d = new Date(now);
      d.setDate(d.getDate() - dayOffset);
      const businessDate = _seedLocalDateStr(d);
      const dow = d.getDay();
      let salesToday = isStagingSeed
        ? dow === 0 || dow === 6
          ? 3
          : 2
        : dow === 0 || dow === 6
          ? 6
          : 3;
      if (dayOffset === Math.floor(historyDays / 2))
        salesToday = 0; // one quiet/no-sale day for realism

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

        const sale = {
          itemId: pick.id,
          itemCode: pick.code,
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
          paymentMethod: paymentCycle[saleSeq % paymentCycle.length],
          soldBy: ["onchari", "vanice", "trevor"][saleSeq % 3],
          businessDate,
          date: saleTime.toISOString(),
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
  }

  // ── Business day history with one currently open development day ──
  if (!preserveSales) {
    for (let dayOffset = historyDays; dayOffset >= 0; dayOffset--) {
      const date = seedDate(dayOffset);
      const businessDate = _seedLocalDateStr(date);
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
  const financeSeed = [
    {
      type: "injection",
      amount: 50000,
      description: "Owner capital injection",
      daysAgo: 20,
    },
    {
      type: "expense",
      amount: 3500,
      description: "Shop rent contribution",
      daysAgo: 15,
    },
    {
      type: "expense",
      amount: 1200,
      description: "Transport for restock",
      daysAgo: 9,
    },
    {
      type: "withdrawal",
      amount: 5000,
      description: "Owner withdrawal",
      daysAgo: 4,
    },
    {
      type: "expense",
      amount: 850,
      description: "Cleaning supplies",
      daysAgo: 2,
    },
    {
      type: "injection",
      amount: 12000,
      description: "Restock working capital",
      daysAgo: 1,
    },
  ];
  for (const f of isStagingSeed ? financeSeed.slice(0, 2) : financeSeed) {
    const d = new Date(now);
    d.setDate(d.getDate() - f.daysAgo);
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
      date: _seedLocalDateStr(d),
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
  await seedDevDatabase({ preserveSales: true });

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
    await seedDevDatabase({ preserveSales: true });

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
