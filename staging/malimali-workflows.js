(function (global) {
  "use strict";

  const DEFAULT_USERS = [
    {
      username: "onchari",
      pinHash: "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4",
      name: "Onchari",
      role: "super",
      tabs: ["dash", "inventory", "sell", "customers", "operations", "settings"],
    },
    {
      username: "vanice",
      pinHash: "38083c7ee9121e17401883566a148aa5c2e2d55dc53bc4a94a026517dbff3c6b",
      name: "Vanice",
      role: "user",
      tabs: ["dash", "inventory", "sell", "customers", "operations"],
    },
    {
      username: "trevor",
      pinHash: "ceaa28bba4caba687dc31b1bbe79eca3c70c33f871f1ce8f528cf9ab5cfd76dd",
      name: "Trevor",
      role: "clerk",
      tabs: ["inventory", "sell"],
    },
  ];
  const ROLE_TABS = Object.freeze({
    super: ["dash", "inventory", "sell", "customers", "operations", "settings"],
    user: ["dash", "inventory", "sell", "customers", "operations"],
    clerk: ["inventory", "sell"],
  });
  const SESSION_KEY = "mg_session";
  const SESSION_TTL = 30 * 24 * 60 * 60 * 1000;
  const NO_IMAGE = "assets/img/product/noimage.png";
  const DEFAULT_TYPES = [
    { name: "Footwear", emoji: "👟", color: "#1e3a5f", active: true, parentId: null, isFootwear: true, sortOrder: 1 },
    { name: "Clothes", emoji: "👕", color: "#2d1b4e", active: true, parentId: null, isFootwear: false, sortOrder: 2 },
    { name: "Plastics", emoji: "🪣", color: "#1a3a2a", active: true, parentId: null, isFootwear: false, sortOrder: 3 },
    { name: "Gas", emoji: "⛽", color: "#1e7a3e", active: true, parentId: null, isFootwear: false, sortOrder: 4 },
    { name: "Electronics", emoji: "📱", color: "#1e2a3a", active: true, parentId: null, isFootwear: false, sortOrder: 5 },
    { name: "Food", emoji: "🍱", color: "#3a2a1a", active: true, parentId: null, isFootwear: false, sortOrder: 6 },
    { name: "Cosmetics", emoji: "💄", color: "#3a1a2a", active: true, parentId: null, isFootwear: false, sortOrder: 7 },
    { name: "General", emoji: "📦", color: "#1e293b", active: true, parentId: null, isFootwear: false, sortOrder: 8 },
  ];
  let currentUser = null;
  let userAccounts = [];
  let cart = [];
  let itemCache = [];
  let shoeSizeCache = [];
  let customerCache = [];
  let appReady = false;
  let saveInProgress = false;

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function notify(message, type) {
    const old = document.getElementById("malimali-feedback");
    if (old) old.remove();
    const alert = document.createElement("div");
    alert.id = "malimali-feedback";
    alert.className = "alert alert-" + (type || "info") + " position-fixed";
    alert.setAttribute("role", "status");
    alert.style.cssText = "right:16px;top:16px;z-index:2000;max-width:90vw";
    alert.textContent = message;
    document.body.appendChild(alert);
    global.setTimeout(function () { alert.remove(); }, 4000);
  }

  function renderSafely(render, label) {
    Promise.resolve().then(render).catch(function (error) {
      console.error(label + " failed.", error);
      notify(error.message || label + " could not be loaded.", "danger");
    });
  }

  async function hashPin(pin) {
    if (!global.crypto || !global.crypto.subtle) {
      throw new Error("Secure PIN verification requires Web Crypto on HTTPS or localhost.");
    }
    const digest = await global.crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(String(pin)),
    );
    return Array.from(new Uint8Array(digest))
      .map(function (byte) { return byte.toString(16).padStart(2, "0"); })
      .join("");
  }

  function publicUserAccount(user) {
    const account = Object.assign({}, user);
    delete account.pinHash;
    return account;
  }

  async function initializeUserAccounts() {
    await global.MaliMaliSQLite.initialize();
    const existing = await global.MaliMaliSQLite.getAll("users");
    if (!existing.length) {
      await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
        if (stores.getAll("users").length) return;
        const now = new Date().toISOString();
        DEFAULT_USERS.forEach(function (user) {
          stores.add("users", {
            id: user.username,
            username: user.username,
            name: user.name,
            role: user.role,
            tabs: ROLE_TABS[user.role].slice(),
            pinHash: user.pinHash,
            active: true,
            isDefault: true,
            createdAt: now,
            updatedAt: now,
          });
        });
      });
    }
    userAccounts = (await global.MaliMaliSQLite.getAll("users"))
      .filter(function (user) {
        return user && user.id && user.username && ROLE_TABS[user.role];
      }).map(function (user) {
        return Object.assign({}, user, {
          tabs: ROLE_TABS[user.role].slice(),
        });
      });
    return userAccounts;
  }

  async function authenticateUser(username, pin) {
    await initializeUserAccounts();
    const normalizedUsername = String(username || "").trim().toLowerCase();
    const pinHash = await hashPin(pin);
    const user = userAccounts.find(function (account) {
      return account.username === normalizedUsername &&
        account.active !== false && account.pinHash === pinHash;
    });
    if (!user) return null;
    currentUser = user;
    return publicUserAccount(user);
  }

  function goSignin() {
    global.location.replace("index.html?view=signin");
  }

  function currentPageName() {
    const path = global.location.pathname;
    return (path.slice(path.lastIndexOf("/") + 1) || "index.html").toLowerCase();
  }

  function currentView() {
    return new URLSearchParams(global.location.search).get("view") || "dashboard";
  }

  function viewForPage(page, search) {
    const aliases = {
      "add-sales.html": "sell",
      "addproduct.html": "product-form",
      "editproduct.html": "product-form",
      "productlist.html": "inventory",
      "product-details.html": "inventory",
      "pos.html": "sell",
      "sales-details.html": "sales-history",
      "edit-sales.html": "sales-history",
      "saleslist.html": "sales-history",
      "salesreturnlist.html": "sales-history",
      "salesreturnlists.html": "sales-history",
      "createsalesreturn.html": "sales-history",
      "createsalesreturns.html": "sales-history",
      "signin.html": "signin",
      "signup.html": "signin",
      "forgetpassword.html": "signin",
      "addcategory.html": "categories",
      "categorylist.html": "categories",
      "subcategorylist.html": "categories",
      "subaddcategory.html": "categories",
      "brandlist.html": "categories",
      "addbrand.html": "categories",
      "editbrand.html": "categories",
      "expenselist.html": "finance",
      "createexpense.html": "finance",
      "editexpense.html": "finance",
      "expensecategory.html": "finance",
      "purchaselist.html": "wishlist",
      "addpurchase.html": "wishlist",
      "editpurchase.html": "wishlist",
      "purchaseorderreport.html": "wishlist",
      "purchasereport.html": "wishlist",
      "customerlist.html": "customers",
      "addcustomer.html": "customers",
      "editcustomer.html": "customers",
      "customerreport.html": "customers",
      "inventoryreport.html": "inventory-report",
      "importproduct.html": "inventory-import",
      "barcode.html": "scan",
      "salesreport.html": "reports",
      "invoicereport.html": "reports",
      "supplierreport.html": "reports",
      "userlist.html": "users",
      "userlists.html": "users",
      "adduser.html": "users",
      "edituser.html": "users",
      "newuser.html": "users",
      "newuseredit.html": "users",
      "generalsettings.html": "settings",
      "paymentsettings.html": "settings",
      "currencysettings.html": "settings",
      "grouppermissions.html": "settings",
      "purchasereturnlist.html": "wishlist",
      "createpurchasereturn.html": "wishlist",
    };
    const query = new URLSearchParams(search || "");
    return page === "index.html"
      ? query.get("view") || "dashboard"
      : aliases[page] || "unavailable";
  }

  function routeUrl(view, search) {
    const params = new URLSearchParams(search || "");
    params.set("view", view);
    return "index.html?" + params.toString();
  }

  function navigateToView(view, search, replace) {
    const url = routeUrl(view, search);
    if (replace) global.history.replaceState({}, "", url);
    else global.history.pushState({}, "", url);
    renderCurrentView();
  }

  function installSpaNavigation() {
    if (global.__malimaliSpaNavigationInstalled) return;
    global.__malimaliSpaNavigationInstalled = true;
    document.addEventListener("click", function (event) {
      const link = event.target.closest && event.target.closest("a[href]");
      if (!link || link.target || link.hasAttribute("download")) return;
      if (/^(#|javascript:|mailto:|tel:)/i.test(link.getAttribute("href") || "")) return;
      const url = new URL(link.href, global.location.href);
      if (url.origin !== global.location.origin) return;
      if (!appReady) {
        event.preventDefault();
        return;
      }
      const page = url.pathname.slice(url.pathname.lastIndexOf("/") + 1).toLowerCase();
      const view = viewForPage(page, url.search);
      if (view === "unavailable" && page === "index.html") return;
      event.preventDefault();
      navigateToView(view, url.search);
    });
    global.addEventListener("popstate", function () {
      if (appReady) renderCurrentView();
    });
  }

  function sessionStorageKey() {
    const path = global.location.pathname.replace(/\/+/g, "/");
    if (/(^|\/)staging(?:\/|$)/.test(path)) return SESSION_KEY + "_staging";
    if (["localhost", "127.0.0.1", ""].includes(global.location.hostname)) {
      return SESSION_KEY + "_development";
    }
    return SESSION_KEY;
  }

  function restoreSession() {
    let data;
    try {
      data = JSON.parse(global.localStorage.getItem(sessionStorageKey()) || "null");
    } catch (error) {
      console.warn("Discarding an invalid saved session.", error);
    }
    const user = data && userAccounts.find(function (entry) {
      return entry.username === data.username && entry.active !== false;
    });
    if (!user || (data.ts && Date.now() - data.ts > SESSION_TTL)) {
      global.localStorage.removeItem(sessionStorageKey());
      return null;
    }
    global.localStorage.setItem(
      sessionStorageKey(),
      JSON.stringify({ username: user.username, ts: Date.now() }),
    );
    return user;
  }

  function routePermission() {
    const view = currentView();
    if (view === "signin") return "public";
    if (view === "businessday" || view === "finance" || view === "reports") return "operations";
    if (view === "users" || view === "settings") return "settings";
    if (view === "wishlist" || view === "categories" || view === "inventory-report" ||
      view === "stock" || view === "stock-monitor" || view === "inventory-import" ||
      view === "scan" || view === "inventory" || view === "product-form") return "inventory";
    if (view === "customers") return "customers";
    if (view === "sell" || view === "sales-history") return "sell";
    return "dash";
  }

  function redirectTemplateAlias() {
    const page = currentPageName();
    if (page === "index.html") return false;
    global.location.replace(routeUrl(
      viewForPage(page, global.location.search),
      global.location.search,
    ));
    return true;
  }

  function guardRoute() {
    const permission = routePermission();
    if (permission === "public") return true;
    currentUser = restoreSession();
    if (!currentUser) {
      goSignin();
      return false;
    }
    if (!currentUser.tabs.includes(permission)) {
      notify("Your account does not have access to this page.", "danger");
      navigateToView(currentUser.tabs.includes("sell") ? "sell" : "inventory", "", true);
      return false;
    }
    document.querySelectorAll('a[href="signin.html"]').forEach(function (link) {
      link.href = "#";
      link.addEventListener("click", function (event) {
        event.preventDefault();
        logout();
      });
    });
    document.querySelectorAll(".userset .profilesets").forEach(function (label) {
      label.innerHTML = "<h6>" + esc(currentUser.name) + "</h6><h5>" +
        esc(currentUser.role) + "</h5>";
    });
    const sidebar = document.querySelector("#sidebar-menu > ul");
    if (sidebar && !sidebar.querySelector('[data-mali-nav="businessday"]')) {
      const businessDayLink = document.createElement("li");
      businessDayLink.dataset.maliNav = "businessday";
      businessDayLink.innerHTML = '<a href="index.html?view=businessday"><i data-feather="calendar"></i><span>Business day</span></a>';
      sidebar.appendChild(businessDayLink);
      if (currentUser.tabs.includes("operations")) {
        const financeLink = document.createElement("li");
        financeLink.dataset.maliNav = "finance";
        financeLink.innerHTML = '<a href="index.html?view=finance"><i data-feather="dollar-sign"></i><span>Finance</span></a>';
        sidebar.appendChild(financeLink);
      }
      if (currentUser.tabs.includes("inventory")) {
        const wishlistLink = document.createElement("li");
        wishlistLink.dataset.maliNav = "wishlist";
        wishlistLink.innerHTML = '<a href="index.html?view=wishlist"><i data-feather="heart"></i><span>Wishlist</span></a>';
        sidebar.appendChild(wishlistLink);
        const categoriesLink = document.createElement("li");
        categoriesLink.dataset.maliNav = "categories";
        categoriesLink.innerHTML = '<a href="index.html?view=categories"><i data-feather="tag"></i><span>Categories</span></a>';
        sidebar.appendChild(categoriesLink);
      }
    }
    return true;
  }

  async function login() {
    const username = document.getElementById("malimali-username").value.trim().toLowerCase();
    const pin = document.getElementById("malimali-pin").value.trim();
    const error = document.getElementById("malimali-login-error");
    const user = await authenticateUser(username, pin);
    if (!user) {
      error.hidden = false;
      document.getElementById("malimali-pin").value = "";
      document.getElementById("malimali-pin").focus();
      return;
    }
    global.localStorage.setItem(
      sessionStorageKey(),
      JSON.stringify({ username: user.username, ts: Date.now() }),
    );
    await loadSyncIntegration().catch(function (error) {
      console.error("Synchronization module could not be loaded.", error);
    });
    appReady = true;
    navigateToView(user.tabs.includes("dash") ? "dashboard" :
      user.tabs.includes("sell") ? "sell" : "inventory", "", true);
  }

  function logout() {
    global.localStorage.removeItem(sessionStorageKey());
    global.location.replace("index.html?view=signin");
  }

  function localDate() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const value = {};
    parts.forEach(function (part) { value[part.type] = part.value; });
    return value.year + "-" + value.month + "-" + value.day;
  }

  function normalizeCode(value) {
    return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  }

  function labelInput(text) {
    const label = Array.from(document.querySelectorAll(".form-group label"))
      .find(function (node) { return node.textContent.trim().toLowerCase() === text.toLowerCase(); });
    return label && label.parentElement.querySelector("input,select,textarea");
  }

  function setFeedbackContainer() {
    let status = document.getElementById("malimali-workflow-status");
    if (!status) {
      status = document.createElement("div");
      status.id = "malimali-workflow-status";
      status.className = "alert alert-info";
      status.hidden = true;
      const content = document.querySelector(".page-wrapper .content");
      if (content) content.prepend(status);
    }
    return status;
  }

  function status(message, kind) {
    const target = setFeedbackContainer();
    target.textContent = message;
    target.className = "alert alert-" + (kind || "info");
    target.hidden = !message;
  }

  function inventoryMove(stores, itemId, sizeId, delta, reason, refId, actor, date) {
    if (!delta) return;
    stores.add("stock_moves", {
      id: "inventory:" + itemId + ":" + (sizeId == null ? "item" : sizeId) +
        ":" + date + ":" + Math.random().toString(36).slice(2, 8),
      itemId: String(itemId),
      sizeId: sizeId == null ? null : String(sizeId),
      delta: delta,
      reason: reason,
      refId: refId,
      actor: actor || "system",
      source: "template-inventory",
      createdAt: date,
    });
  }

  function inventoryFlag(value) {
    return value === true || value === 1 || value === "true";
  }

  function inventoryPrice(value, fieldName) {
    if (value == null || String(value).trim() === "") return null;
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
      throw new Error(fieldName + " must be a non-negative amount.");
    }
    return Math.round(number * 100) / 100;
  }

  function inventoryLabelKey(value) {
    return String(value || "").trim().toUpperCase().replace(/\s+/g, "_")
      .replace(/[^A-Z0-9_-]/g, "");
  }

  function inventoryStockRows(stores, item) {
    return stores.getAll("shoe_sizes").filter(function (size) {
      return String(size.itemId) === String(item.id) ||
        String(size.itemCode || "") === String(item.code);
    });
  }

  function saveInventoryProduct(input) {
    const name = String(input.name || "").trim().replace(/\s+/g, " ");
    const code = normalizeCode(input.code);
    const mode = input.mode;
    const quantity = Number(input.qty);
    const minQty = Number(input.minQty || 0);
    const buyPrice = inventoryPrice(input.buyPrice, "Buying price");
    const sellPrice = inventoryPrice(input.sellPrice, "Selling price");
    const sellPriceMin = inventoryPrice(input.sellPriceMin, "Minimum selling price");
    const id = Number(input.id || 0);
    const rows = Array.isArray(input.sizeRows) ? input.sizeRows : [];
    if (!name || !code) throw new Error("Product name and SKU are required.");
    if (!["tracked", "record", "shoe", "variants"].includes(mode)) {
      throw new Error("Choose a valid stock mode.");
    }
    if (!Number.isInteger(minQty) || minQty < 0 || minQty > 999999) {
      throw new Error("Minimum quantity must be a whole number from 0 to 999,999.");
    }
    if (mode === "tracked" && (!Number.isInteger(quantity) || quantity < 0 || quantity > 999999)) {
      throw new Error("Stock quantity must be a whole number from 0 to 999,999.");
    }
    if (mode === "record" && (buyPrice == null || buyPrice <= 0)) {
      throw new Error("Record-only items require a buying price greater than zero.");
    }
    if (buyPrice != null && sellPrice != null && sellPrice > 0 && sellPrice < buyPrice) {
      throw new Error("Selling price cannot be below buying price.");
    }
    if (sellPriceMin != null && sellPrice != null && sellPriceMin >= sellPrice) {
      throw new Error("Minimum selling price must be below the selling price.");
    }
    if (["shoe", "variants"].includes(mode) && !rows.length) {
      throw new Error("Add at least one size or variant.");
    }
    const rowKeys = new Set();
    const checkedRows = rows.map(function (row) {
      const label = String(row.label || "").trim();
      const key = inventoryLabelKey(label);
      const qty = Number(row.qty);
      const buy = inventoryPrice(row.buyPrice, "Variant buying price");
      const sell = inventoryPrice(row.sellPrice, "Variant selling price");
      if (!label || !key || (mode === "shoe" && !/^\d+(?:\.\d+)?$/.test(label))) {
        throw new Error(mode === "shoe" ? "Footwear sizes must be numeric." : "Variant labels are required.");
      }
      if (rowKeys.has(key)) throw new Error("Duplicate size or variant: " + label);
      if (!Number.isInteger(qty) || qty < 0 || qty > 999999) {
        throw new Error("Quantity for " + label + " must be a whole number from 0 to 999,999.");
      }
      if (buy != null && sell != null && sell > 0 && sell < buy) {
        throw new Error("Selling price for " + label + " cannot be below its buying price.");
      }
      rowKeys.add(key);
      return { label: label, key: key, qty: qty, buyPrice: buy, sellPrice: sell };
    });
    const date = new Date().toISOString();
    const actor = currentUser ? currentUser.username : "system";
    let savedId = id;

    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const allItems = stores.getAll("items");
      const duplicate = allItems.find(function (item) {
        return normalizeCode(item.code) === code && Number(item.id) !== id;
      });
      if (duplicate) throw new Error("That SKU is already in use.");
      const existing = id ? stores.get("items", id) : null;
      if (id && !existing) throw new Error("Product not found.");
      let openingCost = 0;
      const oldSizes = existing ? inventoryStockRows(stores, existing) : [];
      const nextModeHasSizes = mode === "shoe" || mode === "variants";
      if (existing && !nextModeHasSizes && oldSizes.length) {
        const moves = stores.getAll("stock_moves");
        const sales = stores.getAll("sales");
        oldSizes.forEach(function (size) {
          const hasSizeSales = sales.some(function (sale) {
            return String(sale.itemId) === String(existing.id) &&
              String(sale.sizeId || sale.itemSize || sale.size || "") ===
                String(size.id || size.sizeGroup || size.size);
          });
          const hasSizeMoves = moves.some(function (move) {
            return String(move.itemId) === String(existing.id) &&
              String(move.sizeId || "") === String(size.id || size.codeSize || "");
          });
          if (Number(size.qty || 0) !== 0 || hasSizeSales || hasSizeMoves) {
            throw new Error("Remove size/variant mode only after all child stock is zero and has no history.");
          }
          stores.delete("shoe_sizes", size.id);
        });
      }
      if (existing && nextModeHasSizes && !inventoryFlag(existing.isShoe) &&
        !inventoryFlag(existing.hasVariants) && Number(existing.qty || 0) > 0) {
        throw new Error("Set standard stock to zero before converting it to size-based stock.");
      }
      const record = Object.assign({}, existing || {}, {
        name: name,
        code: code,
        type: String(input.category || "").trim(),
        category: String(input.category || "").trim(),
        brand: String(input.brand || "").trim(),
        unit: String(input.unit || "").trim(),
        description: String(input.description || "").trim(),
        minQty: minQty,
        buyPrice: buyPrice,
        sellPrice: sellPrice,
        sellPriceMin: sellPriceMin,
        profit: buyPrice == null || sellPrice == null ? null : sellPrice - buyPrice,
        isRecord: mode === "record",
        isShoe: mode === "shoe",
        hasVariants: mode === "variants",
        variantType: String(input.variantType || "variant").trim() || "variant",
        active: input.active !== false,
        createdAt: existing ? existing.createdAt : date,
        updatedAt: date,
        updatedBy: actor,
      });
      if (record.brand && !stores.getAll("brands").some(function (entry) {
        return String(entry.name || "").toLowerCase() === record.brand.toLowerCase();
      })) {
        stores.add("brands", {
          name: record.brand,
          active: true,
          createdAt: date,
        });
      }
      if (mode === "record") record.qty = 0;
      else if (nextModeHasSizes) record.qty = 0;
      else record.qty = quantity;
      if (existing) stores.put("items", record);
      else {
        savedId = stores.add("items", record);
        record.id = savedId;
      }

      if (nextModeHasSizes) {
        let total = 0;
        const retainedIds = new Set();
        checkedRows.forEach(function (row) {
          const codeSize = code + "_" + row.key;
          const previous = oldSizes.find(function (size) {
            return String(size.codeSize || "") === codeSize ||
              inventoryLabelKey(inventoryFlag(record.isShoe) ? size.size : size.sizeGroup || size.size) === row.key;
          });
          const previousQty = previous ? Number(previous.qty || 0) : 0;
          const sizeRecord = Object.assign({}, previous || {}, {
            itemId: savedId,
            itemCode: code,
            codeSize: codeSize,
            size: mode === "shoe" ? Number(row.label) : row.label,
            sizeGroup: mode === "variants" ? row.label : "",
            buyPrice: row.buyPrice == null ? buyPrice : row.buyPrice,
            sellPrice: row.sellPrice == null ? sellPrice : row.sellPrice,
            qty: row.qty,
            qtyCache: row.qty,
            updatedAt: date,
          });
          sizeRecord.profit = sizeRecord.buyPrice == null || sizeRecord.sellPrice == null
            ? null : sizeRecord.sellPrice - sizeRecord.buyPrice;
          if (previous) {
            sizeRecord.id = previous.id;
            stores.put("shoe_sizes", sizeRecord);
          } else {
            sizeRecord.id = stores.add("shoe_sizes", sizeRecord);
          }
          retainedIds.add(String(sizeRecord.id));
          total += row.qty;
          if (!existing && row.qty > 0 && sizeRecord.buyPrice != null) {
            openingCost += row.qty * Number(sizeRecord.buyPrice);
          }
          inventoryMove(
            stores, savedId, sizeRecord.id, row.qty - previousQty,
            previous ? "adjust" : "opening", "product:" + savedId, actor, date,
          );
        });
        const omitted = oldSizes.filter(function (size) {
          return !retainedIds.has(String(size.id));
        });
        const moves = stores.getAll("stock_moves");
        const sales = stores.getAll("sales");
        omitted.forEach(function (size) {
          const hasHistory = moves.some(function (move) {
            return String(move.itemId) === String(savedId) &&
              String(move.sizeId || "") === String(size.id);
          }) || sales.some(function (sale) {
            return String(sale.itemId) === String(savedId) &&
              String(sale.sizeId || sale.itemSize || sale.size || "") === String(size.id || size.sizeGroup || size.size);
          });
          if (Number(size.qty || 0) !== 0 || hasHistory) {
            throw new Error("A size or variant with stock or history cannot be removed. Set it to zero and keep it.");
          }
          stores.delete("shoe_sizes", size.id);
        });
        record.qty = total;
        record.qtyCache = total;
        stores.put("items", record);
      } else if (mode !== "record") {
        const previousQty = existing && !inventoryFlag(existing.isRecord)
          ? Number(existing.qty || 0) : 0;
        record.qtyCache = quantity;
        stores.put("items", record);
        if (!existing && quantity > 0 && buyPrice != null) {
          openingCost = quantity * buyPrice;
        }
        inventoryMove(
          stores, savedId, null, quantity - previousQty,
          existing ? "adjust" : "opening", "product:" + savedId, actor, date,
        );
      } else {
        const previousQty = existing && !inventoryFlag(existing.isRecord)
          ? Number(existing.qty || 0) : 0;
        record.qtyCache = 0;
        stores.put("items", record);
        inventoryMove(
          stores, savedId, null, -previousQty, "mode-change",
          "product:" + savedId, actor, date,
        );
      }
      if (openingCost > 0) {
        stores.add("finances", {
          type: "investment",
          amount: Math.round(openingCost * 100) / 100,
          description: "Opening inventory: " + name,
          date: date,
          createdBy: actor,
        });
      }
      if (typeof input.photoData === "string" && input.photoData) {
        stores.put("photos", {
          key: "item_" + savedId,
          dataUrl: input.photoData,
          mime: input.photoData.slice(5, input.photoData.indexOf(";")),
          updatedAt: date,
        });
      }
      return savedId;
    });
  }

  function mutateInventoryStock(input) {
    const itemId = Number(input.itemId);
    const sizeId = input.sizeId == null || input.sizeId === ""
      ? null : Number(input.sizeId);
    const action = input.action;
    const amount = Number(input.quantity);
    const reason = String(input.reason || "").trim();
    const note = String(input.note || "").trim();
    const unitBuyInput = inventoryPrice(input.buyPrice, "Buying price");
    const unitSellInput = inventoryPrice(input.sellPrice, "Selling price");
    if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Error("Choose an inventory item.");
    if (!["receive", "count"].includes(action)) throw new Error("Choose receive stock or set counted stock.");
    if (input.quantity == null || String(input.quantity).trim() === "") {
      throw new Error("Enter a quantity before saving the stock change.");
    }
    if (!Number.isInteger(amount) || amount < (action === "receive" ? 1 : 0) || amount > 999999) {
      throw new Error(action === "receive"
        ? "Received quantity must be from 1 to 999,999."
        : "Counted quantity must be from 0 to 999,999.");
    }
    if (action === "count" && !reason) throw new Error("Enter why the stock count is changing.");
    const date = new Date().toISOString();
    const actor = currentUser ? currentUser.username : "system";
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const item = stores.get("items", itemId);
      if (!item) throw new Error("Inventory item not found.");
      if (inventoryFlag(item.isRecord)) throw new Error("Record-only items do not have stock to receive or count.");
      let stockRecord = item;
      let previousQty = Number(item.qty || 0);
      let moveSizeId = null;
      if (inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants)) {
        if (sizeId == null) throw new Error("Select a size or variant before changing its stock.");
        stockRecord = stores.get("shoe_sizes", sizeId);
        if (!stockRecord || String(stockRecord.itemId) !== String(itemId)) {
          throw new Error("The selected size or variant does not belong to this item.");
        }
        previousQty = Number(stockRecord.qty || 0);
        moveSizeId = stockRecord.id;
      } else if (sizeId != null) {
        throw new Error("This item does not use sizes or variants.");
      }
      const nextQty = action === "receive" ? previousQty + amount : amount;
      if (nextQty > 999999) throw new Error("Stock cannot exceed 999,999 units.");
      const delta = nextQty - previousQty;
      const unitBuy = unitBuyInput == null
        ? stockRecord.buyPrice == null ? item.buyPrice : stockRecord.buyPrice
        : unitBuyInput;
      const unitSell = unitSellInput == null
        ? stockRecord.sellPrice == null ? item.sellPrice : stockRecord.sellPrice
        : unitSellInput;
      if (unitBuy != null && unitSell != null && unitSell > 0 && unitSell < unitBuy) {
        throw new Error("Selling price cannot be below buying price.");
      }
      stockRecord.qty = nextQty;
      stockRecord.qtyCache = nextQty;
      stockRecord.updatedAt = date;
      if (unitBuyInput != null) stockRecord.buyPrice = unitBuyInput;
      if (unitSellInput != null) stockRecord.sellPrice = unitSellInput;
      if (stockRecord.buyPrice != null && stockRecord.sellPrice != null) {
        stockRecord.profit = stockRecord.sellPrice - stockRecord.buyPrice;
      }
      if (moveSizeId == null) stores.put("items", stockRecord);
      else stores.put("shoe_sizes", stockRecord);
      inventoryMove(
        stores, itemId, moveSizeId, delta,
        action === "receive" ? "receive" : reason,
        (action === "receive" ? "receive:" : "count:") + itemId + ":" + date,
        actor, date,
      );
      if (moveSizeId != null) {
        const allSizes = inventoryStockRows(stores, item);
        item.qty = allSizes.reduce(function (sum, size) { return sum + Number(size.qty || 0); }, 0);
        item.qtyCache = item.qty;
        if (unitBuyInput != null) item.buyPrice = unitBuyInput;
        if (unitSellInput != null) item.sellPrice = unitSellInput;
        item.updatedAt = date;
        stores.put("items", item);
      } else {
        item.qty = nextQty;
        item.qtyCache = nextQty;
        item.updatedAt = date;
        stores.put("items", item);
      }
      if (action === "receive" && unitBuy != null && amount * unitBuy > 0) {
        stores.add("finances", {
          type: "investment",
          amount: Math.round(amount * unitBuy * 100) / 100,
          description: "Stock received: " + (item.name || item.code) +
            (moveSizeId == null ? "" : " (" + (stockRecord.sizeGroup || stockRecord.size) + ")"),
          date: date,
          createdBy: actor,
        });
      }
      if (note) {
        const move = stores.getAll("stock_moves").slice(-1)[0];
        if (move && String(move.itemId) === String(itemId) &&
          String(move.createdAt) === date) {
          move.note = note;
          stores.put("stock_moves", move);
        }
      }
      const wishId = Number(input.wishId || 0);
      if (action === "receive" && wishId) {
        const wish = stores.get("wishlist", wishId);
        if (wish) {
          const requested = Number(wish.requestedQty || wish.qty || amount);
          const purchased = Number(wish.purchasedQty || 0) + amount;
          wish.requestedQty = requested;
          wish.purchasedQty = purchased;
          wish.qty = Math.max(0, requested - purchased);
          wish.status = purchased >= requested ? "stocked" : "planned";
          wish.purchaseStatus = purchased >= requested ? "stocked" : "partial";
          wish.stockedItemId = itemId;
          wish.stockedAt = purchased >= requested ? date : wish.stockedAt || null;
          wish.updatedAt = date;
          stores.put("wishlist", wish);
          if (wish.purchaseBudgetId != null) {
            const budget = stores.get("purchase_budgets", wish.purchaseBudgetId);
            if (budget) {
              budget.purchaseHistory = Array.isArray(budget.purchaseHistory)
                ? budget.purchaseHistory : [];
              budget.purchaseHistory.push({
                wishId: wish.id,
                itemId: itemId,
                name: wish.name || item.name || item.code,
                qty: amount,
                actualBuyPrice: unitBuy || 0,
                total: amount * (unitBuy || 0),
                date: date,
                createdBy: actor,
              });
              stores.put("purchase_budgets", budget);
            }
          }
        }
      }
      return { itemId: itemId, sizeId: moveSizeId, previousQty: previousQty,
        qty: nextQty, delta: delta, amount: action === "receive" ? amount : 0 };
    });
  }

  function deleteInventoryProduct(itemId) {
    const id = Number(itemId);
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const item = stores.get("items", id);
      if (!item) throw new Error("Product not found.");
      if (stores.getAll("sales").some(function (sale) {
        return String(sale.itemId) === String(id) ||
          String(sale.itemCode || "") === String(item.code);
      })) {
        throw new Error("This product has sales history. Deactivate it instead of deleting it.");
      }
      if (stores.getAll("stock_moves").some(function (move) {
        return String(move.itemId) === String(id);
      })) {
        throw new Error("This product has stock history. Deactivate it instead of deleting it.");
      }
      const sizes = inventoryStockRows(stores, item);
      if (!inventoryFlag(item.isRecord) &&
        (Number(item.qty || 0) > 0 || sizes.some(function (size) { return Number(size.qty || 0) > 0; }))) {
        throw new Error("This product still has stock on hand. Set it to zero or deactivate it instead of deleting it.");
      }
      sizes.forEach(function (size) {
        stores.delete("shoe_sizes", size.id);
      });
      stores.delete("photos", "item_" + id);
      stores.delete("items", id);
    });
  }

  function importInventoryRows(rows) {
    if (!Array.isArray(rows) || !rows.length) {
      return Promise.reject(new Error("No inventory rows were provided."));
    }
    const seenCodes = new Set();
    const validated = rows.map(function (row, index) {
      const code = normalizeCode(row.code || row.sku);
      const name = String(row.name || "").trim();
      const qty = Number(row.qty == null || row.qty === "" ? 0 : row.qty);
      const minQty = Number(row.minQty || 0);
      const buyPrice = inventoryPrice(row.buyPrice, "Row " + (index + 1) + " buying price");
      const sellPrice = inventoryPrice(row.sellPrice, "Row " + (index + 1) + " selling price");
      if (!code || !name) throw new Error("Row " + (index + 1) + " needs a product name and SKU.");
      if (!Number.isInteger(qty) || qty < 0 || qty > 999999) {
        throw new Error("Row " + (index + 1) + " quantity must be a whole number from 0 to 999,999.");
      }
      if (!Number.isInteger(minQty) || minQty < 0 || minQty > 999999) {
        throw new Error("Row " + (index + 1) + " minimum quantity must be a whole number from 0 to 999,999.");
      }
      if (seenCodes.has(code)) throw new Error("The import contains duplicate SKU " + code + ".");
      if (buyPrice != null && sellPrice != null && sellPrice > 0 && sellPrice < buyPrice) {
        throw new Error("Row " + (index + 1) + " selling price is below its buying price.");
      }
      seenCodes.add(code);
      return {
        code: code,
        name: name,
        qty: qty,
        buyPrice: buyPrice,
        sellPrice: sellPrice,
        category: String(row.category || "").trim(),
        brand: String(row.brand || "").trim(),
        unit: String(row.unit || "pcs").trim(),
        minQty: minQty,
        description: String(row.description || "").trim(),
      };
    });
    const date = new Date().toISOString();
    const actor = currentUser ? currentUser.username : "system";
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const allItems = stores.getAll("items");
      validated.forEach(function (row) {
        if (row.brand && !stores.getAll("brands").some(function (entry) {
          return String(entry.name || "").toLowerCase() === row.brand.toLowerCase();
        })) {
          stores.add("brands", { name: row.brand, active: true, createdAt: date });
        }
        const existing = allItems.find(function (item) {
          return normalizeCode(item.code) === row.code;
        });
        if (existing && (inventoryFlag(existing.isShoe) ||
          inventoryFlag(existing.hasVariants) || inventoryFlag(existing.isRecord))) {
          throw new Error("SKU " + row.code + " is not a standard tracked item. Import its stock through its product editor.");
        }
        if (existing) {
          const previousQty = Number(existing.qty || 0);
          existing.qty = previousQty + row.qty;
          if (row.buyPrice != null) existing.buyPrice = row.buyPrice;
          if (row.sellPrice != null) existing.sellPrice = row.sellPrice;
          if (row.category) existing.type = existing.category = row.category;
          if (row.brand) existing.brand = row.brand;
          if (row.unit) existing.unit = row.unit;
          existing.updatedAt = date;
          existing.updatedBy = actor;
          existing.qtyCache = existing.qty;
          stores.put("items", existing);
          inventoryMove(stores, existing.id, null, row.qty, "receive",
            "import:" + date + ":" + row.code, actor, date);
        } else {
          const item = {
            code: row.code,
            name: row.name,
            type: row.category,
            category: row.category,
            brand: row.brand,
            unit: row.unit,
            description: row.description,
            minQty: row.minQty,
            qty: row.qty,
            qtyCache: row.qty,
            buyPrice: row.buyPrice,
            sellPrice: row.sellPrice,
            profit: row.buyPrice == null || row.sellPrice == null
              ? null : row.sellPrice - row.buyPrice,
            isRecord: false,
            isShoe: false,
            hasVariants: false,
            active: true,
            createdAt: date,
            updatedAt: date,
            createdBy: actor,
          };
          item.id = stores.add("items", item);
          inventoryMove(stores, item.id, null, row.qty, "opening",
            "import:" + date + ":" + row.code, actor, date);
        }
        if (row.qty > 0 && row.buyPrice != null) {
          stores.add("finances", {
            type: "investment",
            amount: Math.round(row.qty * row.buyPrice * 100) / 100,
            description: "Inventory import: " + row.name,
            date: date,
            createdBy: actor,
          });
        }
      });
      return validated.length;
    });
  }

  function parseInventoryCsv(text) {
    const records = [];
    let row = [];
    let cell = "";
    let quoted = false;
    const source = String(text || "").replace(/^\uFEFF/, "");
    for (let index = 0; index < source.length; index += 1) {
      const character = source[index];
      if (quoted) {
        if (character === '"' && source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else if (character === '"') {
          quoted = false;
        } else {
          cell += character;
        }
      } else if (character === '"' && cell === "") {
        quoted = true;
      } else if (character === ",") {
        row.push(cell.trim());
        cell = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && source[index + 1] === "\n") index += 1;
        row.push(cell.trim());
        if (row.some(Boolean)) records.push(row);
        row = [];
        cell = "";
      } else {
        cell += character;
      }
    }
    if (quoted) throw new Error("The CSV contains an unclosed quoted field.");
    row.push(cell.trim());
    if (row.some(Boolean)) records.push(row);
    if (records.length < 2) throw new Error("CSV must include a header row and at least one product.");
    const headers = records.shift().map(function (header) {
      return header.toLowerCase().replace(/[\s_-]+/g, "");
    });
    const aliases = {
      name: ["name", "product", "productname"],
      code: ["sku", "code", "barcode", "itemcode"],
      qty: ["qty", "quantity", "stock"],
      buyPrice: ["buy", "buyprice", "cost", "costprice"],
      sellPrice: ["sell", "sellprice", "price"],
      category: ["category", "type"],
      brand: ["brand"],
      unit: ["unit"],
      minQty: ["minqty", "minimumqty", "lowstock"],
      description: ["description", "notes"],
    };
    const columnFor = {};
    Object.keys(aliases).forEach(function (field) {
      columnFor[field] = headers.findIndex(function (header) {
        return aliases[field].includes(header);
      });
    });
    if (columnFor.name < 0 || columnFor.code < 0) {
      throw new Error("CSV needs at least Name and SKU/Code columns.");
    }
    return records.map(function (values) {
      const rowObject = {};
      Object.keys(columnFor).forEach(function (field) {
        const column = columnFor[field];
        rowObject[field] = column < 0 ? "" : values[column] || "";
      });
      return rowObject;
    });
  }

  function editorField(id, label, value, type, attrs) {
    return '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="' +
      id + '">' + label + '</label><input id="' + id + '" class="form-control" type="' +
      (type || "text") + '" value="' + esc(value == null ? "" : value) + '" ' +
      (attrs || "") + '></div></div>';
  }

  function renderSizeEditorRows(rows, mode) {
    const title = mode === "shoe" ? "Footwear sizes" : "Variants";
    return '<div class="table-responsive"><table class="table table-sm"><thead><tr><th>' +
      title + '</th><th>Qty</th><th>Buy (KES)</th><th>Sell (KES)</th><th></th></tr></thead><tbody>' +
      rows.map(function (row) {
        return '<tr class="malimali-size-row"><td><input class="form-control" data-size-label value="' +
          esc(row.label) + '" placeholder="' + (mode === "shoe" ? "42" : "Small") + '"></td>' +
          '<td><input class="form-control" data-size-qty type="number" min="0" step="1" value="' +
          esc(row.qty || 0) + '"></td><td><input class="form-control" data-size-buy type="number" min="0" step="0.01" value="' +
          esc(row.buyPrice == null ? "" : row.buyPrice) + '"></td><td><input class="form-control" data-size-sell type="number" min="0" step="0.01" value="' +
          esc(row.sellPrice == null ? "" : row.sellPrice) + '"></td><td><button class="btn btn-sm btn-outline-danger" type="button" data-size-remove aria-label="Remove size">Remove</button></td></tr>';
      }).join("") + '</tbody></table></div>';
  }

  async function enhanceProductForm() {
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    const params = new URLSearchParams(global.location.search);
    const id = Number(params.get("id") || 0);
    const item = id ? await global.MaliMaliSQLite.get("items", id) : null;
    if (id && !item) throw new Error("Product not found.");
    const types = (await global.MaliMaliSQLite.getAll("types"))
      .filter(function (type) { return type.active !== false; })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    const items = await global.MaliMaliSQLite.getAll("items");
    const storedBrands = await global.MaliMaliSQLite.getAll("brands");
    const brands = Array.from(new Set(storedBrands.map(function (entry) {
      return String(entry.name || "").trim();
    }).concat(items.map(function (entry) {
      return String(entry.brand || "").trim();
    })).filter(Boolean))).sort();
    const mode = item ? (inventoryFlag(item.isShoe) ? "shoe" :
      inventoryFlag(item.hasVariants) ? "variants" :
        inventoryFlag(item.isRecord) ? "record" : "tracked") : "tracked";
    const sizes = item ? (await global.MaliMaliSQLite.getAll("shoe_sizes"))
      .filter(function (size) {
        return String(size.itemId) === String(item.id) ||
          String(size.itemCode || "") === String(item.code || "");
      }).map(function (size) {
        return {
          label: inventoryFlag(item.isShoe) ? size.size : size.sizeGroup || size.size,
          qty: size.qty,
          buyPrice: size.buyPrice,
          sellPrice: size.sellPrice,
        };
      }) : [];
    const initialRows = sizes.length ? sizes : mode === "shoe"
      ? [{ label: "38", qty: 0 }] : mode === "variants"
        ? [{ label: "S", qty: 0 }] : [];
    const photo = item ? await global.MaliMaliSQLite.get("photos", "item_" + item.id) : null;
    const photoPreview = photo && photo.dataUrl
      ? '<img src="' + esc(photo.dataUrl) + '" alt="Current product photo" style="max-width:120px;max-height:120px">'
      : "";
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>' +
      (item ? "Edit product" : "Add product") + '</h4><h6>Product details, pricing and stock</h6></div><div class="page-btn">' +
      '<a class="btn btn-added me-2" href="productlist.html">Inventory list</a><a class="btn btn-added" href="index.html?view=stock">Stock controls</a></div></div>' +
      '<div id="malimali-workflow-status" class="alert" hidden></div><form id="malimali-product-form" class="card"><div class="card-body"><div class="row">' +
      editorField("malimali-name", "Product name", item && item.name, "text", "required maxlength=\"120\"") +
      editorField("malimali-code", "SKU / barcode", item && item.code || params.get("code"), "text", "required maxlength=\"60\"") +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="malimali-category">Category / subcategory</label><input id="malimali-category" class="form-control" list="malimali-category-options" value="' +
      esc(item && (item.type || item.category) || "") + '"><datalist id="malimali-category-options">' +
      types.map(function (type) { return '<option value="' + esc(type.name) + '"></option>'; }).join("") +
      '</datalist></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="malimali-brand">Brand</label><input id="malimali-brand" class="form-control" list="malimali-brand-options" value="' +
      esc(item && item.brand || "") + '"><datalist id="malimali-brand-options">' +
      brands.map(function (brand) { return '<option value="' + esc(brand) + '"></option>'; }).join("") +
      '</datalist></div></div>' +
      editorField("malimali-unit", "Unit", item && item.unit || "pcs") +
      editorField("malimali-min-qty", "Low-stock threshold", item && item.minQty || 0, "number", "min=\"0\" step=\"1\"") +
      editorField("malimali-qty", "On-hand quantity", item && item.qty || 0, "number", "min=\"0\" step=\"1\"") +
      editorField("malimali-buy", "Buy price (KES)", item && item.buyPrice, "number", "min=\"0\" step=\"0.01\"") +
      editorField("malimali-sell", "Sell price (KES)", item && item.sellPrice, "number", "min=\"0\" step=\"0.01\"") +
      editorField("malimali-sell-min", "Minimum sell price (KES)", item && item.sellPriceMin, "number", "min=\"0\" step=\"0.01\"") +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="malimali-stock-mode">Stock mode</label><select id="malimali-stock-mode" class="form-control">' +
      '<option value="tracked">Track stock</option><option value="record">Record only</option><option value="shoe">Footwear (sizes)</option><option value="variants">Variants</option></select></div></div>' +
      '<div class="col-lg-3 col-md-6" id="malimali-variant-type-wrap"><div class="form-group"><label for="malimali-variant-type">Variant label</label><input id="malimali-variant-type" class="form-control" value="' +
      esc(item && item.variantType || "Size") + '"></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="malimali-active">Availability</label><select id="malimali-active" class="form-control"><option value=\"true\">Active</option><option value=\"false\">Inactive</option></select></div></div>' +
      '<div class="col-12"><div class="form-group"><label for="malimali-description">Description / notes</label><textarea id="malimali-description" class="form-control" rows=\"2\">' +
      esc(item && item.description || "") + '</textarea></div></div></div>' +
      '<div id="malimali-size-editor" class="mb-3"></div><button id="malimali-add-size" class="btn btn-outline-primary mb-3" type="button">Add size / variant</button>' +
      '<div class="form-group"><label for="malimali-photo">Product photo</label><input id="malimali-photo" class="form-control" type="file" accept="image/*"><div id="malimali-photo-preview" class="mt-2">' +
      photoPreview + '</div></div><div class="d-flex gap-2"><button class="btn btn-submit" type="submit">' +
      (item ? "Save changes" : "Create product") + '</button><a class="btn btn-cancel" href="productlist.html">Cancel</a></div></div></form>';
    const form = document.getElementById("malimali-product-form");
    const modeInput = document.getElementById("malimali-stock-mode");
    const qtyInput = document.getElementById("malimali-qty");
    const sizeEditor = document.getElementById("malimali-size-editor");
    modeInput.value = mode;
    document.getElementById("malimali-active").value =
      item && item.active === false ? "false" : "true";
    let sizeRows = initialRows.slice();
    function renderRows() {
      const activeMode = modeInput.value;
      sizeEditor.innerHTML = ["shoe", "variants"].includes(activeMode)
        ? renderSizeEditorRows(sizeRows, activeMode) : "";
      document.getElementById("malimali-add-size").hidden =
        !["shoe", "variants"].includes(activeMode);
      qtyInput.closest(".form-group").parentElement.hidden =
        activeMode !== "tracked";
      document.getElementById("malimali-variant-type-wrap").hidden =
        activeMode !== "variants";
      sizeEditor.querySelectorAll("[data-size-remove]").forEach(function (button) {
        button.addEventListener("click", function () {
          const row = button.closest("tr");
          const index = Array.from(sizeEditor.querySelectorAll("tr")).indexOf(row);
          sizeRows = readSizeRows().filter(function (_, rowIndex) { return rowIndex !== index; });
          renderRows();
        });
      });
    }
    function readSizeRows() {
      return Array.from(sizeEditor.querySelectorAll(".malimali-size-row")).map(function (row) {
        return {
          label: row.querySelector("[data-size-label]").value,
          qty: row.querySelector("[data-size-qty]").value,
          buyPrice: row.querySelector("[data-size-buy]").value,
          sellPrice: row.querySelector("[data-size-sell]").value,
        };
      });
    }
    renderRows();
    modeInput.addEventListener("change", renderRows);
    document.getElementById("malimali-add-size").addEventListener("click", function () {
      sizeRows = readSizeRows();
      sizeRows.push({
        label: modeInput.value === "shoe" ? "" : "",
        qty: 0,
        buyPrice: "",
        sellPrice: "",
      });
      renderRows();
    });
    document.getElementById("malimali-photo").addEventListener("change", function () {
      const file = this.files && this.files[0];
      if (!file) return;
      if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
        this.value = "";
        status("Choose an image no larger than 8 MB.", "danger");
        return;
      }
      const url = URL.createObjectURL(file);
      document.getElementById("malimali-photo-preview").innerHTML =
        '<img src="' + url + '" alt="Selected product photo" style="max-width:120px;max-height:120px">';
    });
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      try {
        const file = document.getElementById("malimali-photo").files[0];
        const photoData = file ? await readPhoto(file) : null;
        const savedId = await saveInventoryProduct({
          id: id,
          name: document.getElementById("malimali-name").value,
          code: document.getElementById("malimali-code").value,
          category: document.getElementById("malimali-category").value,
          brand: document.getElementById("malimali-brand").value,
          unit: document.getElementById("malimali-unit").value,
          minQty: document.getElementById("malimali-min-qty").value,
          qty: document.getElementById("malimali-qty").value,
          buyPrice: document.getElementById("malimali-buy").value,
          sellPrice: document.getElementById("malimali-sell").value,
          sellPriceMin: document.getElementById("malimali-sell-min").value,
          mode: modeInput.value,
          variantType: document.getElementById("malimali-variant-type").value,
          active: document.getElementById("malimali-active").value === "true",
          description: document.getElementById("malimali-description").value,
          sizeRows: readSizeRows(),
          photoData: photoData,
        });
        navigateToView("inventory", "?saved=" + encodeURIComponent(savedId));
      } catch (error) {
        status(error.message || "Product could not be saved.", "danger");
      }
    });
  }

  function readPhoto(file) {
    if (!file.type || !file.type.startsWith("image/")) {
      return Promise.reject(new Error("Choose an image file."));
    }
    if (file.size > 8 * 1024 * 1024) {
      return Promise.reject(new Error("Product photos must be 8 MB or smaller."));
    }
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () {
        if (typeof reader.result !== "string") {
          reject(new Error("The selected photo could not be read."));
          return;
        }
        resolve(reader.result);
      };
      reader.onerror = function () {
        reject(reader.error || new Error("The selected photo could not be read."));
      };
      reader.readAsDataURL(file);
    });
  }

  function enhanceProductList() {
    const table = document.querySelector(".datanew");
    if (!table) return;
    const pageHeader = document.querySelector(".page-wrapper .content .page-header");
    if (pageHeader && !document.getElementById("malimali-inventory-tools")) {
      const tools = document.createElement("div");
      tools.id = "malimali-inventory-tools";
      tools.className = "d-flex flex-wrap gap-2 mb-3";
      tools.innerHTML = '<a class="btn btn-primary" href="index.html?view=stock">Stock controls</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=stock-monitor">Stock alerts</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=categories">Categories</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=wishlist">Purchase planning</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=inventory-import">Import inventory</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=scan">Scan barcode</a>' +
        '<a class="btn btn-outline-primary" href="index.html?view=inventory-report">Stock report</a>';
      pageHeader.insertAdjacentElement("afterend", tools);
    }
    table.addEventListener("click", async function (event) {
      const row = event.target.closest("tr");
      if (!row) return;
      const checkbox = row.querySelector('input[type="checkbox"][value]');
      if (!checkbox) return;
      const itemId = Number(checkbox.value);
      const editLink = event.target.closest('a[href="editproduct.html"]');
      if (editLink) {
        event.preventDefault();
        navigateToView("product-form", "?id=" + encodeURIComponent(itemId));
        return;
      }
      const deleteLink = event.target.closest(".confirm-text");
      if (deleteLink) {
        event.preventDefault();
        if (!global.confirm("Delete this product? This cannot be undone.")) return;
        try {
          await deleteInventoryProduct(itemId);
          global.location.reload();
        } catch (error) {
          notify(error.message, "danger");
        }
      }
    });
  }

  async function loadPos() {
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    itemCache = (await global.MaliMaliSQLite.getAll("items")).filter(function (item) {
      return !item.isDeleted && !item._syncDeleted && item.active !== false;
    });
    shoeSizeCache = await global.MaliMaliSQLite.getAll("shoe_sizes");
    customerCache = (await global.MaliMaliSQLite.getAll("customers"))
      .sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    const savedCart = await global.MaliMaliSQLite.get("sales_cart_drafts", "active");
    cart = savedCart && Array.isArray(savedCart.lines) ? savedCart.lines : [];
    await autoLockPastDays();
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === localDate(); });
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Point of Sale</h4><h6>Offline sales for ' +
      esc(localDate()) + '</h6></div><div><a class="btn btn-added" href="saleslist.html">Sales history</a></div></div>' +
      '<div id="malimali-day-status" class="alert alert-' + (day && day.status === "OPEN" ? 'success' : 'warning') + '">' +
      (day && day.status === "OPEN" ? "Business day is open." : "Open the business day before checkout.") +
      (day && day.status === "LOCKED" ? "" : '<button id="malimali-open-day" class="btn btn-sm btn-primary ms-3">' +
      (day && day.status === "OPEN" ? "Day open" : day ? "Reopen business day" : "Open business day") + "</button>") + '</div>' +
      '<div class="row"><div class="col-lg-7"><div class="card"><div class="card-body">' +
      '<input id="malimali-pos-search" class="form-control mb-3" type="search" placeholder="Search by item name or code" autocomplete="off">' +
      '<div id="malimali-pos-products" class="row"></div></div></div></div>' +
      '<div class="col-lg-5"><div class="card"><div class="card-body"><h5>Current sale</h5>' +
      '<div id="malimali-cart"></div><label for="malimali-payment">Payment method</label>' +
      '<select id="malimali-payment" class="form-control mb-3"><option value="cash">Cash</option><option value="mpesa">M-Pesa</option><option value="till">Till</option><option value="credit">Customer credit</option></select>' +
      '<div id="malimali-credit-customer-wrap" class="form-group" hidden><label for="malimali-credit-customer">Customer account</label><select id="malimali-credit-customer" class="form-control"><option value="">Choose customer</option>' +
      customerCache.map(function (customer) {
        return '<option value="' + esc(customer.customerId || customer.id) + '">' +
          esc(customer.name) + ' · ' + esc(customer.customerId || customer.id) + '</option>';
      }).join("") + '</select><small><a href="index.html?view=customers">Manage customers</a></small></div>' +
      '<div class="form-check mb-2"><input id="malimali-split-payment" type="checkbox" class="form-check-input"><label for="malimali-split-payment" class="form-check-label">Split payment</label></div>' +
      '<div id="malimali-split-fields" class="row mb-3" hidden>' +
      '<div class="col-4"><label for="malimali-pay-cash">Cash</label><input id="malimali-pay-cash" class="form-control" type="number" min="0" step="0.01" value="0"></div>' +
      '<div class="col-4"><label for="malimali-pay-mpesa">M-Pesa</label><input id="malimali-pay-mpesa" class="form-control" type="number" min="0" step="0.01" value="0"></div>' +
      '<div class="col-4"><label for="malimali-pay-till">Till</label><input id="malimali-pay-till" class="form-control" type="number" min="0" step="0.01" value="0"></div></div>' +
      '<div class="d-flex justify-content-between"><strong>Total</strong><strong id="malimali-total">KES 0</strong></div>' +
      '<button id="malimali-checkout" class="btn btn-submit w-100 mt-3">Complete sale</button></div></div></div></div>';
    document.getElementById("malimali-pos-search").addEventListener("input", renderPosProducts);
    const openDayButton = document.getElementById("malimali-open-day");
    if (openDayButton) openDayButton.addEventListener("click", openBusinessDay);
    document.getElementById("malimali-checkout").addEventListener("click", checkout);
    document.getElementById("malimali-payment").addEventListener("change", function (event) {
      const isCredit = event.target.value === "credit";
      const splitInput = document.getElementById("malimali-split-payment");
      splitInput.disabled = isCredit;
      if (isCredit) {
        splitInput.checked = false;
        document.getElementById("malimali-split-fields").hidden = true;
      }
      document.getElementById("malimali-credit-customer-wrap").hidden = !isCredit;
    });
    document.getElementById("malimali-split-payment").addEventListener("change", function (event) {
      const panel = document.getElementById("malimali-split-fields");
      panel.hidden = !event.target.checked;
      if (event.target.checked) {
        const method = document.getElementById("malimali-payment").value;
        const total = cart.reduce(function (sum, line) { return sum + line.qty * line.price; }, 0);
        document.getElementById("malimali-pay-" + method).value = total.toFixed(2);
      }
    });
    renderPosProducts();
    renderCart();
  }

  function renderPosProducts() {
    const query = document.getElementById("malimali-pos-search").value.trim().toLowerCase();
    const products = itemCache.filter(function (item) {
      return (!query || String(item.name + " " + item.code + " " + item.type).toLowerCase().includes(query));
    }).slice(0, 100);
    const target = document.getElementById("malimali-pos-products");
    target.innerHTML = products.map(function (item) {
      const hasSizes = inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants);
      const availableQty = hasSizes
        ? shoeSizeCache.filter(function (size) {
          return String(size.itemId) === String(item.id) ||
            String(size.itemCode || "") === String(item.code || "");
        }).reduce(function (sum, size) { return sum + Number(size.qty || 0); }, 0)
        : Number(item.qty || 0);
      const available = inventoryFlag(item.isRecord) ? "Record only" : "Qty: " + availableQty;
      return '<div class="col-sm-6 mb-3"><button type="button" class="card w-100 text-start h-100 malimali-pos-item" data-item-id="' +
        esc(item.id) + '" style="border:1px solid #e8ebed"><div class="card-body"><h6>' + esc(item.name) +
        '</h6><small>' + esc(item.code) + " · " + esc(item.type || "Uncategorized") + '</small><p class="mb-1 mt-2">' +
        esc(available) + '</p><strong>KES ' + esc(Number(item.sellPrice || 0).toLocaleString("en-KE")) +
        '</strong></div></button></div>';
    }).join("") || '<div class="col-12"><p class="text-muted">No matching products.</p></div>';
    if (query && products.length === 0) {
      target.innerHTML = '<div class="col-12"><button id="malimali-offstock-start" type="button" class="btn btn-outline-danger w-100 text-start">' +
        '<strong>' + esc(document.getElementById("malimali-pos-search").value.trim()) +
        ' is NOT in the inventory.</strong><br>Click to record the sale and add an incomplete item.</button></div>';
      document.getElementById("malimali-offstock-start").addEventListener("click", openOffStockForm);
      return;
    }
    target.querySelectorAll(".malimali-pos-item").forEach(function (button) {
      button.addEventListener("click", function () {
        const item = itemCache.find(function (record) { return String(record.id) === button.dataset.itemId; });
        if (!item) return;
          let selectedVariant = null;
          if (inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants)) {
            const sizes = shoeSizeCache.filter(function (size) {
              return String(size.itemId) === String(item.id) ||
                String(size.itemCode) === String(item.code);
            });
            const labelFor = function (size) {
              return inventoryFlag(item.isShoe) ? size.size : size.sizeGroup || size.size;
            };
            const selected = global.prompt(
              "Choose " + (inventoryFlag(item.isShoe) ? "shoe size" : item.variantType || "variant") +
                " (" + sizes.map(function (size) { return labelFor(size); }).join(", ") + ")",
            );
            if (selected === null) return;
            selectedVariant = sizes.find(function (size) {
              return String(labelFor(size)).toLowerCase() === selected.trim().toLowerCase();
            });
            if (!selectedVariant) return notify("That size or variant is not in this item's list.", "danger");
          }
          const line = cart.find(function (entry) {
            return entry.itemId === item.id &&
              String(entry.sizeId || "") === String(selectedVariant && selectedVariant.id || "");
          });
          if (line) line.qty += 1;
          else cart.push({
            itemId: item.id,
            sizeId: selectedVariant ? selectedVariant.id : null,
            size: selectedVariant ? (selectedVariant.sizeGroup || selectedVariant.size) : null,
            qty: 1,
            price: Number(selectedVariant && selectedVariant.sellPrice != null
              ? selectedVariant.sellPrice : item.sellPrice || 0),
          });
        renderCart();
      });
    });
  }

  function openOffStockForm() {
    const name = document.getElementById("malimali-pos-search").value.trim().replace(/\s+/g, " ");
    const target = document.getElementById("malimali-pos-products");
    target.innerHTML = '<div class="col-12"><div class="card"><div class="card-body">' +
      '<h5>Record sale - add item as incomplete</h5><p class="text-muted">The sale and inventory record are saved together. Stock mode defaults to Record Only.</p>' +
      '<div class="form-group"><label for="malimali-offstock-name">Item name</label><input id="malimali-offstock-name" class="form-control" value="' + esc(name) + '" required></div>' +
      '<div class="form-group"><label for="malimali-offstock-qty">Quantity to sell</label><input id="malimali-offstock-qty" class="form-control" type="number" min="1" step="1" value="1" required></div>' +
      '<div class="form-group"><label for="malimali-offstock-price">Selling price (KES)</label><input id="malimali-offstock-price" class="form-control" type="number" min="0.01" step="0.01" required></div>' +
      '<div class="form-group"><label for="malimali-offstock-buy">Buy price (KES)</label><input id="malimali-offstock-buy" class="form-control" type="number" min="0" step="0.01" value="0"></div>' +
      '<div class="form-check mb-3"><input id="malimali-offstock-unknown" class="form-check-input" type="checkbox"><label class="form-check-label" for="malimali-offstock-unknown">Buy price is unknown</label></div>' +
      '<div class="form-group"><label for="malimali-offstock-category">Category (optional)</label><input id="malimali-offstock-category" class="form-control" list="malimali-category-options"><datalist id="malimali-category-options"></datalist></div>' +
      '<div class="d-flex gap-2"><button id="malimali-offstock-save" type="button" class="btn btn-submit">Record sale</button><button id="malimali-offstock-cancel" type="button" class="btn btn-cancel">Cancel</button></div>' +
      '<p id="malimali-offstock-error" class="text-danger mt-2" role="alert" hidden></p></div></div></div>';
    global.MaliMaliSQLite.getAll("types").then(function (types) {
      const options = document.getElementById("malimali-category-options");
      if (options) options.innerHTML = types.filter(function (type) {
        return type && type.active !== false;
      }).map(function (type) { return '<option value="' + esc(type.name) + '"></option>'; }).join("");
    }).catch(function (error) {
      console.error("Could not load product categories.", error);
    });
    document.getElementById("malimali-offstock-unknown").addEventListener("change", function (event) {
      document.getElementById("malimali-offstock-buy").disabled = event.target.checked;
    });
    document.getElementById("malimali-offstock-cancel").addEventListener("click", renderPosProducts);
    document.getElementById("malimali-offstock-save").addEventListener("click", saveOffStockSale);
  }

  async function saveOffStockSale() {
    const submit = document.getElementById("malimali-offstock-save");
    if (saveInProgress) return;
    saveInProgress = true;
    submit.disabled = true;
    const errorEl = document.getElementById("malimali-offstock-error");
    try {
      const name = document.getElementById("malimali-offstock-name").value.trim().replace(/\s+/g, " ");
      const qty = Number(document.getElementById("malimali-offstock-qty").value);
      const price = Number(document.getElementById("malimali-offstock-price").value);
      const category = document.getElementById("malimali-offstock-category").value.trim();
      const unknownCost = document.getElementById("malimali-offstock-unknown").checked;
      const buyInput = document.getElementById("malimali-offstock-buy").value;
      const buyPrice = unknownCost ? null : Number(buyInput);
      if (!name) throw new Error("Item name is required.");
      if (!Number.isInteger(qty) || qty < 1) throw new Error("Quantity to sell must be at least one.");
      if (!Number.isFinite(price) || price <= 0) throw new Error("Selling price must be greater than zero.");
      if (!unknownCost && (!Number.isFinite(buyPrice) || buyPrice < 0)) throw new Error("Enter a valid buy price or choose unknown.");
      const businessDate = localDate();
      const now = new Date().toISOString();
      const sale = {
        itemId: null,
        itemCode: "",
        itemName: name,
        qty: qty,
        priceUsed: price,
        buyPrice: buyPrice,
        revenue: Math.round(qty * price * 100) / 100,
        profit: buyPrice === null ? null : Math.round(qty * (price - buyPrice) * 100) / 100,
        businessDate: businessDate,
        date: now,
        soldBy: currentUser.username,
        paymentMethod: "cash",
        offStockSale: true,
        isRecord: true,
      };
      await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
        const day = stores.getAll("business_days").find(function (entry) {
          return entry.businessDate === businessDate;
        });
        if (!day || day.status !== "OPEN") throw new Error("Open today's business day before completing a sale.");
        const normalizedName = name.toLocaleLowerCase();
        let item = stores.getAll("items").find(function (candidate) {
          return String(candidate.name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase() === normalizedName;
        });
        if (!item) {
          const missingFields = [];
          if (!category) missingFields.push("category");
          if (buyPrice === null) missingFields.push("buyPrice");
          item = {
            code: "",
            name: name,
            type: category,
            category: category,
            qty: 0,
            buyPrice: buyPrice,
            sellPrice: price,
            profit: buyPrice === null ? null : price - buyPrice,
            isRecord: true,
            isShoe: false,
            isIncomplete: true,
            missingFields: missingFields,
            source: "off-stock-sale",
            createdAt: now,
            updatedAt: now,
          };
          item.id = stores.add("items", item);
        }
        sale.itemId = item.id;
        sale.itemCode = item.code || "";
        sale.itemName = item.name;
        sale.id = stores.add("sales", sale);
        stores.add("restock_monitor", {
          saleId: sale.id,
          itemId: item.id,
          itemName: item.name,
          qty: qty,
          estimatedCost: buyPrice === null ? null : buyPrice * qty,
          status: "pending",
          createdAt: now,
        });
      });
      notify("Sale recorded. Inventory has the incomplete item for later completion.", "success");
      await loadPos();
    } catch (error) {
      errorEl.textContent = error.message || "Sale could not be saved.";
      errorEl.hidden = false;
      submit.disabled = false;
    } finally {
      saveInProgress = false;
    }
  }

  function renderCart() {
    const target = document.getElementById("malimali-cart");
    if (!target) return;
    target.innerHTML = cart.map(function (line, index) {
      const item = itemCache.find(function (entry) { return entry.id === line.itemId; });
      return '<div class="d-flex justify-content-between align-items-center border-bottom py-2"><div>' +
        esc(item ? item.name : "Product") + (line.size == null ? "" : " · Size " + esc(line.size)) + '<br><small>' + line.qty + " × KES " +
        esc(line.price.toFixed(2)) + '</small></div><div><button class="btn btn-sm btn-light" data-cart-change="' +
        index + '" data-delta="-1">−</button> <button class="btn btn-sm btn-light" data-cart-change="' +
        index + '" data-delta="1">+</button> <button class="btn btn-sm btn-danger" data-cart-remove="' +
        index + '">×</button></div></div>';
    }).join("") || '<p class="text-muted">Add items from the list.</p>';
    const total = cart.reduce(function (sum, line) { return sum + line.qty * line.price; }, 0);
    document.getElementById("malimali-total").textContent = "KES " + total.toLocaleString("en-KE", { minimumFractionDigits: 2 });
    persistCartDraft().catch(function (error) {
      console.error("Sales cart draft could not be saved.", error);
    });
    target.querySelectorAll("[data-cart-change]").forEach(function (button) {
      button.addEventListener("click", function () {
        const line = cart[Number(button.dataset.cartChange)];
        line.qty = Math.max(0, line.qty + Number(button.dataset.delta));
        cart = cart.filter(function (entry) { return entry.qty > 0; });
        renderCart();
      });
    });
    target.querySelectorAll("[data-cart-remove]").forEach(function (button) {
      button.addEventListener("click", function () {
        cart.splice(Number(button.dataset.cartRemove), 1);
        renderCart();
      });
    });
  }

  async function persistCartDraft() {
    if (!cart.length) {
      await global.MaliMaliSQLite.delete("sales_cart_drafts", "active");
      return;
    }
    await global.MaliMaliSQLite.put("sales_cart_drafts", {
      id: "active",
      lines: cart,
      updatedAt: new Date().toISOString(),
    });
  }

  function businessDaySalesTotals(sales) {
    const totals = {
      revenue: 0,
      profit: 0,
      itemsSold: 0,
      unknownRevenue: 0,
      unknownProfit: 0,
    };
    sales.forEach(function (sale) {
      const rawQty = sale.qty;
      const qty = rawQty == null || rawQty === "" ? 1 :
        Number.isFinite(Number(rawQty)) && Number(rawQty) >= 0 ? Number(rawQty) : 0;
      const unitPrice = [sale.actualPrice, sale.priceUsed, sale.sellPrice, sale.sell]
        .map(function (value) { return value == null || value === "" ? NaN : Number(value); })
        .find(function (value) { return Number.isFinite(value) && value >= 0; });
      const recordedRevenue = sale.revenue == null || sale.revenue === "" ? NaN : Number(sale.revenue);
      const revenue = Number.isFinite(recordedRevenue) ? recordedRevenue :
        Number.isFinite(unitPrice) ? unitPrice * qty : NaN;
      if (Number.isFinite(revenue)) totals.revenue += revenue;
      else totals.unknownRevenue++;

      const recordedProfit = sale.profit == null || sale.profit === "" ? NaN : Number(sale.profit);
      const rawBuyPrice = sale.buyPrice != null ? sale.buyPrice : sale.buy;
      const buyPrice = rawBuyPrice == null || rawBuyPrice === "" ? NaN : Number(rawBuyPrice);
      const profit = Number.isFinite(recordedProfit) ? recordedProfit :
        Number.isFinite(unitPrice) && Number.isFinite(buyPrice) && buyPrice >= 0 ?
          qty * (unitPrice - buyPrice) : NaN;
      if (Number.isFinite(profit)) totals.profit += profit;
      else totals.unknownProfit++;
      totals.itemsSold += qty;
    });
    return totals;
  }

  function businessDayPaymentTotal(sales, method) {
    return sales.reduce(function (sum, sale, index) {
      if (Array.isArray(sale.paymentBreakdown)) {
        return sum + sale.paymentBreakdown.filter(function (entry) {
          return entry && entry.method === method && Number.isFinite(Number(entry.amount));
        }).reduce(function (amount, entry) { return amount + Number(entry.amount); }, 0);
      }
      if ((sale.paymentMethod || "cash") !== method) return sum;
      const saleRevenue = sale.revenue == null || sale.revenue === "" ?
        (() => {
          const qty = sale.qty == null || sale.qty === "" ? 1 : Number(sale.qty);
          const price = [sale.actualPrice, sale.priceUsed, sale.sellPrice, sale.sell]
            .map(Number).find(function (value) { return Number.isFinite(value) && value >= 0; });
          return Number.isFinite(qty) && Number.isFinite(price) ? qty * price : NaN;
        })() : Number(sale.revenue);
      return sum + (Number.isFinite(saleRevenue) ? saleRevenue : 0);
    }, 0);
  }

  function businessDayFinanceTotals(finances, businessDate) {
    return finances.filter(function (entry) {
      const date = entry.date || String(entry.createdAt || "").slice(0, 10);
      return String(date).slice(0, 10) === businessDate;
    }).reduce(function (totals, entry) {
      const amount = Number(entry.amount || 0);
      if (!Number.isFinite(amount)) return totals;
      if (entry.type === "investment") {
        totals.investments += amount;
        totals.injected += amount;
      } else if (entry.type === "injection") {
        totals.injected += amount;
      } else if (entry.type === "expense") {
        totals.expenses += amount;
      } else if (entry.type === "withdrawal") {
        totals.withdrawn += amount;
      }
      return totals;
    }, { investments: 0, injected: 0, expenses: 0, withdrawn: 0 });
  }

  function readDayMoney(id) {
    const element = document.getElementById(id);
    const raw = element ? String(element.value).trim() : "";
    if (!raw || !Number.isFinite(Number(raw)) || Number(raw) < 0 || Number(raw) > 99999999) {
      throw new Error("Enter a valid non-negative amount for " + id.replace(/^malimali-/, "").replace(/-/g, " ") + ".");
    }
    return Number(raw);
  }

  async function saveBusinessDayOpening() {
    const businessDate = localDate();
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === businessDate; });
    if (!day || day.status !== "OPEN") throw new Error("Open today's business day first.");
    const cash = readDayMoney("malimali-opening-cash");
    const till = readDayMoney("malimali-opening-till");
    const mpesa = readDayMoney("malimali-opening-mpesa");
    const now = new Date().toISOString();
    day.float = cash;
    day.reconciliation = {
      step: "opening_locked",
      date: businessDate,
      lockedAt: now,
      opening: { cash: cash, till: till, mpesa: mpesa, total: cash + till + mpesa },
    };
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.put("business_days", day);
    });
    notify("Opening balances saved.", "success");
    await renderBusinessDay();
  }

  async function openBusinessDay() {
    const businessDate = localDate();
    const items = await global.MaliMaliSQLite.getAll("items");
    const existing = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (day) { return day.businessDate === businessDate; });
    if (existing && existing.status === "LOCKED") {
      return notify("This business day is locked and cannot be reopened.", "danger");
    }
    if (existing && existing.status === "OPEN") return renderBusinessDay();
    const timestamp = new Date().toISOString();
    const day = Object.assign({}, existing || {}, {
      businessDate: businessDate,
      status: "OPEN",
      openedBy: currentUser && currentUser.username || "",
      opened_at: existing && existing.opened_at || timestamp,
      last_opened_at: timestamp,
      reconciliation: existing && existing.reconciliation || {
        step: "opening_form",
        date: businessDate,
      },
      openingStockCost: items.reduce(function (sum, item) {
        return sum + Number(item.buyPrice || 0) * Number(item.qty || 0);
      }, 0),
      openingStockRetail: items.reduce(function (sum, item) {
        return sum + Number(item.sellPrice || 0) * Number(item.qty || 0);
      }, 0),
    });
    if (existing) {
      day.reopenedCount = Number(existing.reopenedCount || 0) + 1;
      await global.MaliMaliSQLite.put("business_days", day);
    } else await global.MaliMaliSQLite.add("business_days", day);
    notify(existing ? "Business day reopened." : "Business day opened.", "success");
    await renderBusinessDay();
  }

  async function autoLockPastDays() {
    const today = localDate();
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.getAll("business_days").forEach(function (day) {
        if (day.businessDate < today && (day.status === "OPEN" || day.status === "CLOSED")) {
          day.status = "LOCKED";
          day.lockedAt = new Date().toISOString();
          day.lockedBy = "system";
          stores.put("business_days", day);
        }
      });
    });
  }

  async function beginBusinessDayClose() {
    const businessDate = localDate();
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === businessDate; });
    if (!day || day.status !== "OPEN") throw new Error("There is no open business day to close.");
    if (!day.reconciliation || !day.reconciliation.opening) {
      throw new Error("Record opening balances before closing the business day.");
    }
    day.reconciliation.step = "closing_form";
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.put("business_days", day);
    });
    await renderBusinessDay();
  }

  async function reconcileBusinessDay(closingInput) {
    const businessDate = localDate();
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === businessDate; });
    if (!day || day.status !== "OPEN") throw new Error("There is no open business day to reconcile.");
    const reconciliation = day.reconciliation || {};
    const opening = reconciliation.opening;
    if (!opening) throw new Error("Record opening balances before closing the business day.");

    const closing = {};
    ["injected", "cash", "till", "mpesa", "expenses", "withdrawn"].forEach(function (field) {
      const raw = closingInput && closingInput[field];
      if (raw == null || String(raw).trim() === "" || !Number.isFinite(Number(raw)) ||
        Number(raw) < 0 || Number(raw) > 99999999) {
        throw new Error("Enter a valid non-negative amount for " + field + ".");
      }
      closing[field] = Number(raw);
    });

    const allSales = await global.MaliMaliSQLite.getAll("sales");
    const sales = allSales.filter(function (sale) {
      return saleBusinessDate(sale) === businessDate && !sale.voided;
    });
    const totals = businessDaySalesTotals(sales);
    if (totals.unknownRevenue > 0) {
      throw new Error("Cannot reconcile: " + totals.unknownRevenue +
        " sale(s) have no usable revenue or price. Fix those sales first.");
    }
    const allFinances = await global.MaliMaliSQLite.getAll("finances");
    const financeTotals = businessDayFinanceTotals(allFinances, businessDate);

    const paymentTotals = {
      cash: businessDayPaymentTotal(sales, "cash"),
      mpesa: businessDayPaymentTotal(sales, "mpesa"),
      till: businessDayPaymentTotal(sales, "till"),
    };
    const receivedRevenue = paymentTotals.cash + paymentTotals.mpesa + paymentTotals.till;
    const openingTotal = Number(opening.cash || 0) + Number(opening.till || 0) + Number(opening.mpesa || 0);
    const expectedTotal = openingTotal + receivedRevenue;
    const actualTotal = closing.injected + closing.cash + closing.till + closing.mpesa +
      closing.expenses + closing.withdrawn;
    const variance = actualTotal - expectedTotal;
    const netMovement = receivedRevenue + closing.injected - closing.expenses - closing.withdrawn;
    if (localDate() !== businessDate) throw new Error("The business date changed. Review today's closing details and retry.");

    const now = new Date().toISOString();
    const margin = totals.unknownProfit > 0 ? null :
      totals.revenue > 0 ? (totals.profit / totals.revenue) * 100 : 0;
    day.status = "CLOSED";
    day.closedBy = currentUser && currentUser.username || "";
    day.closed_at = now;
    day.salesRevenue = totals.revenue;
    day.salesProfit = totals.unknownProfit ? null : totals.profit;
    day.itemsSold = totals.itemsSold;
    day.saleCount = sales.length;
    day.cashCounted = closing.cash;
    day.expectedCash = Number(opening.cash || 0) + paymentTotals.cash;
    day.cashVariance = closing.cash - day.expectedCash;
    day.financesSummary = {
      investments: financeTotals.investments,
      expenses: financeTotals.expenses,
      withdrawals: financeTotals.withdrawn,
      injected: financeTotals.injected,
      withdrawn: financeTotals.withdrawn,
    };
    day.reconciliation = Object.assign({}, reconciliation, {
      step: "reconciled",
      date: businessDate,
      reconciledAt: now,
      closing: closing,
      system: {
        cashRevenue: paymentTotals.cash,
        mpesaRevenue: paymentTotals.mpesa,
        tillRevenue: paymentTotals.till,
        receivedRevenue: receivedRevenue,
        totalRevenue: totals.revenue,
        totalProfit: totals.unknownProfit ? null : totals.profit,
        unknownProfitCount: totals.unknownProfit,
        salesCount: sales.length,
        itemsSold: totals.itemsSold,
        margin: margin,
      },
      analysis: {
        openingTotal: openingTotal,
        expectedTotal: expectedTotal,
        actualTotal: actualTotal,
        variance: variance,
        netMovement: netMovement,
      },
    });
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.put("business_days", day);
    });
    return day;
  }

  async function closeBusinessDay() {
    const values = {
      injected: readDayMoney("malimali-closing-injected"),
      cash: readDayMoney("malimali-closing-cash"),
      till: readDayMoney("malimali-closing-till"),
      mpesa: readDayMoney("malimali-closing-mpesa"),
      expenses: readDayMoney("malimali-closing-expenses"),
      withdrawn: readDayMoney("malimali-closing-withdrawn"),
    };
    const day = await reconcileBusinessDay(values);
    const variance = Number(day.reconciliation.analysis.variance || 0);
    notify("Day reconciled. Total-money variance: KES " + variance.toFixed(2), "success");
    await renderBusinessDay();
  }

  async function resetBusinessDayReconciliation() {
    const businessDate = localDate();
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === businessDate; });
    if (!day || day.status === "LOCKED") throw new Error("This business day cannot be reopened.");
    const opening = day.reconciliation && day.reconciliation.opening;
    if (!opening) throw new Error("Opening balances are missing. Record them before reconciling.");
    day.status = "OPEN";
    day.closed_at = null;
    ["closedBy", "salesRevenue", "salesProfit", "itemsSold", "saleCount",
      "cashCounted", "expectedCash", "cashVariance", "financesSummary"].forEach(function (field) {
      delete day[field];
    });
    day.reconciliation = {
      step: "opening_locked",
      date: businessDate,
      lockedAt: day.reconciliation.lockedAt,
      opening: opening,
    };
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.put("business_days", day);
    });
    notify("Closing details cleared. Opening balances were kept.", "success");
    await renderBusinessDay();
  }

  async function lockBusinessDay() {
    if (currentUser.role !== "super") throw new Error("Only a super user can lock a business day.");
    const businessDate = global.prompt("Enter the business date to lock (YYYY-MM-DD)", localDate());
    if (!businessDate) return;
    const day = (await global.MaliMaliSQLite.getAll("business_days"))
      .find(function (entry) { return entry.businessDate === businessDate; });
    if (!day || day.status !== "CLOSED") throw new Error("Only a closed business day can be locked.");
    day.status = "LOCKED";
    day.lockedAt = new Date().toISOString();
    day.lockedBy = currentUser.username;
    await global.MaliMaliSQLite.put("business_days", day);
    notify("Business day locked.", "success");
    await renderBusinessDay();
  }

  async function renderBusinessDay() {
    const content = document.querySelector(".page-wrapper .content");
    const days = (await global.MaliMaliSQLite.getAll("business_days"))
      .sort(function (a, b) { return b.businessDate.localeCompare(a.businessDate); });
    const today = days.find(function (day) { return day.businessDate === localDate(); });
    const reconciliation = today && today.reconciliation || {};
    const opening = reconciliation.opening;
    const moneyField = function (id, label, value) {
      return '<div class="col-md-4"><label for="' + id + '">' + label + ' (KES)</label>' +
        '<input id="' + id + '" class="form-control" type="number" min="0" max="99999999" step="0.01" value="' +
        esc(value == null ? "0" : value) + '" required></div>';
    };
    const moneyText = function (value) {
      return "KES " + Number(value || 0).toFixed(2);
    };
    let workflowHtml = "";
    if (!today) {
      workflowHtml = '<button id="malimali-open-day" class="btn btn-submit">Open business day</button>';
    } else if (today.status === "OPEN" && !opening) {
      workflowHtml = '<h6>Opening balances</h6><p>Record the opening cash, till and M-Pesa balances before reconciliation.</p>' +
        '<div class="row">' + moneyField("malimali-opening-cash", "Cash", today.float || 0) +
        moneyField("malimali-opening-till", "Till", 0) + moneyField("malimali-opening-mpesa", "M-Pesa", 0) + '</div>' +
        '<button id="malimali-save-opening" class="btn btn-submit mt-3">Save opening balances</button>';
    } else if (today.status === "OPEN" && reconciliation.step === "closing_form") {
      const financeTotals = businessDayFinanceTotals(await global.MaliMaliSQLite.getAll("finances"), localDate());
      const currentSales = (await global.MaliMaliSQLite.getAll("sales")).filter(function (sale) {
        return saleBusinessDate(sale) === localDate() && !sale.voided;
      });
      const currentSalesTotals = businessDaySalesTotals(currentSales);
      const currentReceived = ["cash", "mpesa", "till"].reduce(function (sum, method) {
        return sum + businessDayPaymentTotal(currentSales, method);
      }, 0);
      workflowHtml = '<h6>Closing reconciliation</h6><p>Count each physical balance. Expected total is opening balances plus sales payments received; customer-credit sales are excluded. Include expenses and withdrawals in the actual total.</p>' +
        '<p>Opening: ' + moneyText(opening.total) + ' · Sales: ' + moneyText(currentSalesTotals.revenue) +
        ' · Payments received: ' + moneyText(currentReceived) + '</p>' +
        '<div class="row">' + moneyField("malimali-closing-injected", "Injected", 0) +
        moneyField("malimali-closing-cash", "Cash counted", 0) + moneyField("malimali-closing-till", "Till counted", 0) +
        moneyField("malimali-closing-mpesa", "M-Pesa counted", 0) + moneyField("malimali-closing-expenses", "Expenses", 0) +
        moneyField("malimali-closing-withdrawn", "Withdrawals", 0) + '</div>' +
        '<p class="mt-2">Finance entries today · Injected: ' + moneyText(financeTotals.injected) +
        ' · Expenses: ' + moneyText(financeTotals.expenses) + ' · Withdrawals: ' + moneyText(financeTotals.withdrawn) + '</p>' +
        '<button id="malimali-use-finance-totals" class="btn btn-light">Use finance totals for these entries</button> ' +
        '<button id="malimali-reconcile-day" class="btn btn-submit">Reconcile and close day</button> ' +
        '<button id="malimali-cancel-close-day" class="btn btn-light">Cancel</button>';
    } else if (today.status === "OPEN" && opening && reconciliation.step !== "reconciled") {
      workflowHtml = '<p>Opening balances · Cash: ' + moneyText(opening.cash) + ' · Till: ' + moneyText(opening.till) +
        ' · M-Pesa: ' + moneyText(opening.mpesa) + ' · Total: <strong>' + moneyText(opening.total) + '</strong></p>' +
        '<button id="malimali-close-day" class="btn btn-submit">Continue to closing reconciliation</button>';
    } else if (reconciliation.analysis) {
      const analysis = reconciliation.analysis;
      const system = reconciliation.system || {};
      workflowHtml = '<div class="row"><div class="col-md-4"><h6>Sales summary</h6><p>Sales: ' +
        esc(system.salesCount || 0) + '<br>Items sold: ' + esc(system.itemsSold || 0) +
        '<br>Revenue: ' + moneyText(system.totalRevenue) + '<br>Profit: ' +
        (system.totalProfit == null ? "Unavailable" : moneyText(system.totalProfit)) +
        '<br>Margin: ' + (system.margin == null ? "N/A" : esc(system.margin.toFixed(1)) + "%") + '</p></div>' +
        '<div class="col-md-4"><h6>Day money check</h6><p>Should have: ' + moneyText(analysis.expectedTotal) +
        '<br>Actually have: ' + moneyText(analysis.actualTotal) + '<br>Variance: <strong>' +
        (analysis.variance > 0 ? "+" : "") + moneyText(analysis.variance) +
        '</strong></p></div><div class="col-md-4"><h6>Net movement</h6><p>' +
        moneyText(analysis.netMovement) + '</p></div></div>' +
        (today.status === "CLOSED" ? '<button id="malimali-open-day" class="btn btn-submit">Reopen business day</button> ' : "") +
        (today.status !== "LOCKED" ? '<button id="malimali-redo-close-day" class="btn btn-light">Redo closing reconciliation</button> ' : "") +
        (currentUser && currentUser.role === "super" && today.status === "CLOSED" ?
          '<button id="malimali-lock-day" class="btn btn-danger">Lock business day</button>' : "");
    } else {
      workflowHtml = '<p>Sales: ' + moneyText(today.salesRevenue) + '<br>Cash counted: ' +
        moneyText(today.cashCounted) + '<br>Cash variance: ' + moneyText(today.cashVariance) + '</p>' +
        (today.status === "CLOSED" ? '<button id="malimali-open-day" class="btn btn-submit">Reopen business day</button> ' : "") +
        (currentUser && currentUser.role === "super" && today.status === "CLOSED" ?
          '<button id="malimali-lock-day" class="btn btn-danger">Lock business day</button>' : "");
    }
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Business day</h4><h6>Open, reconcile and archive daily sessions</h6></div><a class="btn btn-added" href="pos.html">Point of Sale</a></div>' +
      '<div class="card"><div class="card-body"><h5>Today · ' + esc(localDate()) + '</h5>' +
      '<p>Status: <strong>' + esc(today && today.status || "NOT OPEN") + '</strong></p>' + workflowHtml +
      '</div></div><div class="card"><div class="card-body"><h5>Business-day history</h5><div class="table-responsive"><table class="table"><thead><tr><th>Date</th><th>Status</th><th>Revenue</th><th>Total variance</th><th>Closed by</th></tr></thead><tbody>' +
      days.map(function (day) {
        const analysis = day.reconciliation && day.reconciliation.analysis;
        return "<tr><td>" + esc(day.businessDate) + "</td><td>" + esc(day.status) +
          "</td><td>" + esc(moneyText(day.salesRevenue)) +
          "</td><td>" + esc(moneyText(analysis ? analysis.variance : day.cashVariance)) +
          "</td><td>" + esc(day.closedBy || "-") + "</td></tr>";
      }).join("") + '</tbody></table></div></div></div>';
    const openButton = document.getElementById("malimali-open-day");
    if (openButton) openButton.addEventListener("click", function () {
      openBusinessDay().catch(function (error) { notify(error.message, "danger"); });
    });
    const openingButton = document.getElementById("malimali-save-opening");
    if (openingButton) openingButton.addEventListener("click", function () {
      saveBusinessDayOpening().catch(function (error) { notify(error.message, "danger"); });
    });
    const closeButton = document.getElementById("malimali-close-day");
    if (closeButton) closeButton.addEventListener("click", function () {
      beginBusinessDayClose().catch(function (error) { notify(error.message, "danger"); });
    });
    const reconcileButton = document.getElementById("malimali-reconcile-day");
    if (reconcileButton) reconcileButton.addEventListener("click", function () {
      closeBusinessDay().catch(function (error) { notify(error.message, "danger"); });
    });
    const financeButton = document.getElementById("malimali-use-finance-totals");
    if (financeButton) financeButton.addEventListener("click", function () {
      global.MaliMaliSQLite.getAll("finances")
        .then(function (finances) {
          return businessDayFinanceTotals(finances, localDate());
        })
        .then(function (totals) {
          document.getElementById("malimali-closing-injected").value = String(totals.injected);
          document.getElementById("malimali-closing-expenses").value = String(totals.expenses);
          document.getElementById("malimali-closing-withdrawn").value = String(totals.withdrawn);
        })
        .catch(function (error) { notify(error.message || "Finance totals could not be loaded.", "danger"); });
    });
    const cancelCloseButton = document.getElementById("malimali-cancel-close-day");
    if (cancelCloseButton) cancelCloseButton.addEventListener("click", async function () {
      try {
        const day = (await global.MaliMaliSQLite.getAll("business_days"))
          .find(function (entry) { return entry.businessDate === localDate(); });
        if (day && day.reconciliation) {
          day.reconciliation.step = "opening_locked";
          await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
            stores.put("business_days", day);
          });
        }
        await renderBusinessDay();
      } catch (error) {
        notify(error.message || "Closing reconciliation could not be canceled.", "danger");
      }
    });
    const redoButton = document.getElementById("malimali-redo-close-day");
    if (redoButton) redoButton.addEventListener("click", function () {
      resetBusinessDayReconciliation().catch(function (error) { notify(error.message, "danger"); });
    });
    const lockButton = document.getElementById("malimali-lock-day");
    if (lockButton) lockButton.addEventListener("click", function () {
      lockBusinessDay().catch(function (error) { notify(error.message, "danger"); });
    });
  }

  async function renderFinance() {
    const content = document.querySelector(".page-wrapper .content");
    const records = (await global.MaliMaliSQLite.getAll("finances"))
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    const totals = records.reduce(function (result, entry) {
      const amount = Number(entry.amount || 0);
      if (entry.type === "investment") result.investments += amount;
      else if (entry.type === "expense") result.expenses += amount;
      else if (entry.type === "withdrawal") result.withdrawals += amount;
      return result;
    }, { investments: 0, expenses: 0, withdrawals: 0 });
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Finance</h4><h6>Track investments, expenses and withdrawals</h6></div><a class="btn btn-added" href="index.html?view=businessday">Business day</a></div>' +
      '<div class="row"><div class="col-md-4"><div class="card"><div class="card-body"><h6>Investments</h6><h4>KES ' +
      esc(totals.investments.toLocaleString("en-KE", { minimumFractionDigits: 2 })) + '</h4></div></div></div>' +
      '<div class="col-md-4"><div class="card"><div class="card-body"><h6>Expenses</h6><h4>KES ' +
      esc(totals.expenses.toLocaleString("en-KE", { minimumFractionDigits: 2 })) + '</h4></div></div></div>' +
      '<div class="col-md-4"><div class="card"><div class="card-body"><h6>Withdrawals</h6><h4>KES ' +
      esc(totals.withdrawals.toLocaleString("en-KE", { minimumFractionDigits: 2 })) + '</h4></div></div></div></div>' +
      '<div class="card"><div class="card-body"><h5>Record a money flow</h5><div class="row">' +
      '<div class="col-md-3"><label for="malimali-finance-type">Type</label><select id="malimali-finance-type" class="form-control"><option value="investment">Investment</option><option value="expense">Expense</option><option value="withdrawal">Withdrawal</option></select></div>' +
      '<div class="col-md-3"><label for="malimali-finance-amount">Amount (KES)</label><input id="malimali-finance-amount" class="form-control" type="number" min="0.01" step="0.01"></div>' +
      '<div class="col-md-4"><label for="malimali-finance-description">Description</label><input id="malimali-finance-description" class="form-control"></div>' +
      '<div class="col-md-2 d-flex align-items-end"><button id="malimali-finance-save" class="btn btn-submit">Save</button></div></div></div></div>' +
      '<div class="card"><div class="card-body"><h5>Finance history</h5><div class="table-responsive"><table class="table"><thead><tr><th>Date</th><th>Type</th><th>Description</th><th>Amount</th><th>Recorded by</th></tr></thead><tbody>' +
      records.map(function (entry) {
        return "<tr><td>" + esc(String(entry.date || "").slice(0, 10)) + "</td><td>" +
          esc(entry.type) + "</td><td>" + esc(entry.description || "-") +
          "</td><td>KES " + esc(Number(entry.amount || 0).toFixed(2)) +
          "</td><td>" + esc(entry.createdBy || "-") + "</td></tr>";
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-finance-save").addEventListener("click", async function () {
      const type = document.getElementById("malimali-finance-type").value;
      const amount = Number(document.getElementById("malimali-finance-amount").value);
      const description = document.getElementById("malimali-finance-description").value.trim();
      if (!Number.isFinite(amount) || amount <= 0) return notify("Enter an amount greater than zero.", "danger");
      if (!description) return notify("Enter a description for this money flow.", "danger");
      await global.MaliMaliSQLite.add("finances", {
        type: type,
        amount: Math.round(amount * 100) / 100,
        description: description,
        date: new Date().toISOString(),
        createdBy: currentUser.username,
      });
      notify("Finance entry saved offline.", "success");
      renderFinance();
    });
  }

  async function ensureDefaultTypes() {
    const types = await global.MaliMaliSQLite.getAll("types");
    if (types.length) return;
    for (const type of DEFAULT_TYPES) {
      await global.MaliMaliSQLite.add("types", Object.assign({}, type));
    }
  }

  async function ensureBrands() {
    const items = await global.MaliMaliSQLite.getAll("items");
    const brands = await global.MaliMaliSQLite.getAll("brands");
    const known = new Set(brands.map(function (brand) {
      return String(brand.name || "").toLowerCase();
    }));
    for (const name of Array.from(new Set(items.map(function (item) {
      return String(item.brand || "").trim();
    }).filter(Boolean)))) {
      if (known.has(name.toLowerCase())) continue;
      await global.MaliMaliSQLite.add("brands", {
        name: name,
        active: true,
        createdAt: new Date().toISOString(),
      });
      known.add(name.toLowerCase());
    }
  }

  async function renderCategories() {
    const content = document.querySelector(".page-wrapper .content");
    const types = (await global.MaliMaliSQLite.getAll("types"))
      .sort(function (a, b) { return Number(a.sortOrder || a.id) - Number(b.sortOrder || b.id); });
    const items = await global.MaliMaliSQLite.getAll("items");
    const brands = (await global.MaliMaliSQLite.getAll("brands"))
      .sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    let editingTypeId = null;
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Product categories</h4><h6>Categories used by inventory and the POS</h6></div><a class="btn btn-added" href="productlist.html">Inventory</a></div>' +
      '<div class="card"><div class="card-body"><div class="row"><div class="col-md-4"><label for="malimali-type-name">Category name</label><input id="malimali-type-name" class="form-control" maxlength="60"></div>' +
      '<div class="col-md-3"><label for="malimali-type-parent">Parent category</label><select id="malimali-type-parent" class="form-control"><option value="">Top-level category</option>' +
      types.filter(function (type) { return !type.parentId; }).map(function (type) { return '<option value="' + esc(type.id) + '">' + esc(type.name) + '</option>'; }).join("") + '</select></div>' +
      '<div class="col-md-3"><label for="malimali-type-emoji">Icon</label><input id="malimali-type-emoji" class="form-control" value="📦" maxlength="8"></div>' +
      '<div class="col-md-2 d-flex align-items-end gap-2"><button id="malimali-type-save" class="btn btn-submit">Add category</button><button id="malimali-type-cancel" class="btn btn-cancel" type="button" hidden>Cancel</button></div></div>' +
      '<div class="form-check mt-2"><input id="malimali-type-footwear" class="form-check-input" type="checkbox"><label class="form-check-label" for="malimali-type-footwear">Footwear category (uses per-size stock)</label></div>' +
      '<div class="table-responsive mt-4"><table class="table"><thead><tr><th>Name</th><th>Parent</th><th>Type</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      types.map(function (type) {
        const parent = types.find(function (entry) { return String(entry.id) === String(type.parentId); });
        return '<tr><td>' + esc(type.emoji || "📦") + " " + esc(type.name) +
          '</td><td>' + esc(parent ? parent.name : "—") + '</td><td>' +
          (type.isFootwear ? "Footwear" : "Standard") + '</td><td>' +
          (type.active === false ? "Inactive" : "Active") + '</td><td>' +
          '<button class="btn btn-sm btn-outline-primary" data-type-edit="' + esc(type.id) + '">Edit</button> ' +
          '<button class="btn btn-sm btn-outline-secondary" data-type-toggle="' + esc(type.id) + '">' +
          (type.active === false ? "Activate" : "Deactivate") + '</button> ' +
          '<button class="btn btn-sm btn-outline-danger" data-type-delete="' + esc(type.id) + '">Delete</button></td></tr>';
      }).join("") + '</tbody></table></div></div></div>' +
      '<div class="card"><div class="card-body"><h5>Brands</h5><div class="row"><div class="col-md-5"><label for="malimali-brand-name">Brand name</label><input id="malimali-brand-name" class="form-control" maxlength="60"></div>' +
      '<div class="col-md-2 d-flex align-items-end"><button id="malimali-brand-add" class="btn btn-submit">Add brand</button></div></div>' +
      '<div class="table-responsive mt-3"><table class="table"><thead><tr><th>Brand</th><th>Products</th><th>Action</th></tr></thead><tbody>' +
      brands.map(function (brand) {
        const productCount = items.filter(function (item) {
          return String(item.brand || "").toLowerCase() === String(brand.name || "").toLowerCase();
        }).length;
        return '<tr><td>' + esc(brand.name) + '</td><td>' + productCount +
          '</td><td><button class="btn btn-sm btn-outline-primary" data-brand-edit="' + esc(brand.id) + '">Rename</button> ' +
          '<button class="btn btn-sm btn-outline-danger" data-brand-delete="' + esc(brand.id) + '">Delete</button></td></tr>';
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-type-save").addEventListener("click", async function () {
      const name = document.getElementById("malimali-type-name").value.trim().replace(/\s+/g, " ");
      const parentId = document.getElementById("malimali-type-parent").value || null;
      const emoji = document.getElementById("malimali-type-emoji").value.trim() || "📦";
      if (!name) return notify("Enter a category name.", "danger");
      if (types.some(function (type) {
        return String(type.id) !== String(editingTypeId || "") &&
          type.name.toLocaleLowerCase() === name.toLocaleLowerCase();
      })) {
        return notify("A category with that name already exists.", "danger");
      }
      if (parentId && Number(parentId) === Number(editingTypeId)) {
        return notify("A category cannot be its own parent.", "danger");
      }
      if (parentId) {
        const parent = types.find(function (type) { return String(type.id) === String(parentId); });
        if (!parent || parent.parentId) {
          return notify("Subcategories can only be one level deep.", "danger");
        }
      }
      const current = types.find(function (type) { return String(type.id) === String(editingTypeId); });
      if (current) {
        const oldName = current.name;
        const updated = Object.assign({}, current, {
          name: name,
          parentId: parentId ? Number(parentId) : null,
          emoji: emoji,
          isFootwear: document.getElementById("malimali-type-footwear").checked,
          updatedAt: new Date().toISOString(),
        });
        await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
          stores.put("types", updated);
          stores.getAll("items").forEach(function (item) {
            if (item.type === oldName) item.type = name;
            if (item.category === oldName) item.category = name;
            stores.put("items", item);
          });
          stores.getAll("wishlist").forEach(function (wish) {
            if (wish.type === oldName) wish.type = name;
            if (wish.category === oldName) wish.category = name;
            stores.put("wishlist", wish);
          });
        });
        notify("Category updated.", "success");
      } else {
        await global.MaliMaliSQLite.add("types", {
          name: name,
          parentId: parentId ? Number(parentId) : null,
          emoji: emoji,
          color: "#1e293b",
          active: true,
          isFootwear: document.getElementById("malimali-type-footwear").checked,
          sortOrder: types.length + 1,
        });
        notify("Category added.", "success");
      }
      renderCategories();
    });
    document.getElementById("malimali-type-cancel").addEventListener("click", function () {
      renderCategories();
    });
    content.querySelectorAll("[data-type-toggle]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const type = types.find(function (entry) { return String(entry.id) === button.dataset.typeToggle; });
        if (!type) return;
        const hasProducts = (await global.MaliMaliSQLite.getAll("items")).some(function (item) {
          return String(item.type || item.category || "").toLowerCase() === type.name.toLowerCase();
        });
        if (type.active !== false && hasProducts) {
          notify("This category is in use; it cannot be deactivated.", "danger");
          return;
        }
        type.active = type.active === false;
        await global.MaliMaliSQLite.put("types", type);
        renderCategories();
      });
    });
    content.querySelectorAll("[data-type-edit]").forEach(function (button) {
      button.addEventListener("click", function () {
        const type = types.find(function (entry) { return String(entry.id) === button.dataset.typeEdit; });
        if (!type) return;
        editingTypeId = type.id;
        document.getElementById("malimali-type-name").value = type.name || "";
        document.getElementById("malimali-type-parent").value = type.parentId || "";
        document.getElementById("malimali-type-emoji").value = type.emoji || "📦";
        document.getElementById("malimali-type-footwear").checked = !!type.isFootwear;
        document.getElementById("malimali-type-save").textContent = "Save category";
        document.getElementById("malimali-type-cancel").hidden = false;
        document.getElementById("malimali-type-name").focus();
      });
    });
    content.querySelectorAll("[data-type-delete]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const type = types.find(function (entry) { return String(entry.id) === button.dataset.typeDelete; });
        if (!type) return;
        const itemsInCategory = (await global.MaliMaliSQLite.getAll("items")).some(function (item) {
          return String(item.type || item.category || "").toLowerCase() === String(type.name).toLowerCase();
        });
        const hasChildren = types.some(function (entry) {
          return String(entry.parentId || "") === String(type.id);
        });
        const wishesInCategory = (await global.MaliMaliSQLite.getAll("wishlist")).some(function (wish) {
          return String(wish.type || wish.category || "").toLowerCase() === String(type.name).toLowerCase();
        });
        if (itemsInCategory || hasChildren || wishesInCategory) {
          return notify("This category is in use by products, planned purchases, or subcategories.", "danger");
        }
        if (!global.confirm('Delete category "' + type.name + '"?')) return;
        await global.MaliMaliSQLite.delete("types", type.id);
        renderCategories();
      });
    });
    document.getElementById("malimali-brand-add").addEventListener("click", async function () {
      const name = document.getElementById("malimali-brand-name").value.trim().replace(/\s+/g, " ");
      if (!name) return notify("Enter a brand name.", "danger");
      if (brands.some(function (brand) {
        return String(brand.name).toLowerCase() === name.toLowerCase();
      })) return notify("That brand already exists.", "danger");
      await global.MaliMaliSQLite.add("brands", {
        name: name,
        active: true,
        createdAt: new Date().toISOString(),
      });
      renderCategories();
    });
    content.querySelectorAll("[data-brand-edit]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const brand = brands.find(function (entry) { return String(entry.id) === button.dataset.brandEdit; });
        if (!brand) return;
        const name = global.prompt("Brand name", brand.name);
        if (name === null) return;
        const cleaned = name.trim().replace(/\s+/g, " ");
        if (!cleaned) return notify("Brand name cannot be empty.", "danger");
        if (brands.some(function (entry) {
          return String(entry.id) !== String(brand.id) &&
            String(entry.name).toLowerCase() === cleaned.toLowerCase();
        })) return notify("That brand already exists.", "danger");
        const oldName = brand.name;
        brand.name = cleaned;
        await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
          stores.put("brands", brand);
          stores.getAll("items").forEach(function (item) {
            if (String(item.brand || "").toLowerCase() === String(oldName).toLowerCase()) {
              item.brand = cleaned;
              stores.put("items", item);
            }
          });
        });
        renderCategories();
      });
    });
    content.querySelectorAll("[data-brand-delete]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const brand = brands.find(function (entry) { return String(entry.id) === button.dataset.brandDelete; });
        if (!brand) return;
        const products = (await global.MaliMaliSQLite.getAll("items")).filter(function (item) {
          return String(item.brand || "").toLowerCase() === String(brand.name).toLowerCase();
        });
        if (products.length) {
          return notify("This brand is assigned to " + products.length + " product(s). Rename or remove it from those products first.", "danger");
        }
        if (!global.confirm('Delete brand "' + brand.name + '"?')) return;
        await global.MaliMaliSQLite.delete("brands", brand.id);
        renderCategories();
      });
    });
  }

  async function renderWishlist() {
    const content = document.querySelector(".page-wrapper .content");
    const wishes = (await global.MaliMaliSQLite.getAll("wishlist"))
      .sort(function (a, b) { return String(b.createdAt || "").localeCompare(String(a.createdAt || "")); });
    const budgets = (await global.MaliMaliSQLite.getAll("purchase_budgets"))
      .filter(function (budget) { return budget.status === "active"; });
    const activeBudget = budgets[0];
    const planned = wishes.filter(function (wish) {
      return wish.status !== "stocked" && wish.status !== "discarded" &&
        (!activeBudget || String(wish.purchaseBudgetId || "") === String(activeBudget.id));
    }).reduce(function (sum, wish) {
      return sum + Number(wish.estimatedCost || 0) *
        Math.max(0, Number(wish.qty == null ? wish.requestedQty || 0 : wish.qty));
    }, 0);
    const used = activeBudget ? (activeBudget.purchaseHistory || []).reduce(function (sum, entry) {
      return sum + Number(entry.total || 0);
    }, 0) : 0;
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Wishlist & purchase planning</h4><h6>Plan upcoming stock and track purchase budgets</h6></div><a class="btn btn-added" href="index.html?view=categories">Categories</a></div>' +
      '<div class="row"><div class="col-md-4"><div class="card"><div class="card-body"><h6>Active budget</h6><h4>' +
      (activeBudget ? "KES " + esc(Number(activeBudget.amount || 0).toFixed(2)) : "No budget") +
      '</h4><p>Planned KES ' + esc(planned.toFixed(2)) + ' · Purchased KES ' +
      esc(used.toFixed(2)) + '</p></div></div></div><div class="col-md-8"><div class="card"><div class="card-body"><h5>Set a purchase budget</h5><div class="row">' +
      '<div class="col-md-4"><label for="malimali-budget-name">Name</label><input id="malimali-budget-name" class="form-control"></div>' +
      '<div class="col-md-3"><label for="malimali-budget-amount">Amount (KES)</label><input id="malimali-budget-amount" class="form-control" type="number" min="0.01" step="0.01"></div>' +
      '<div class="col-md-3"><label for="malimali-budget-end">End date</label><input id="malimali-budget-end" class="form-control" type="date"></div>' +
      '<div class="col-md-2 d-flex align-items-end"><button id="malimali-budget-save" class="btn btn-submit">Set</button></div></div></div></div></div></div>' +
      '<div class="card"><div class="card-body"><h5>Add wishlist item</h5><div class="row">' +
      '<div class="col-md-3"><label for="malimali-wish-name">Item name</label><input id="malimali-wish-name" class="form-control"></div>' +
      '<div class="col-md-2"><label for="malimali-wish-type">Category</label><input id="malimali-wish-type" class="form-control"></div>' +
      '<div class="col-md-2"><label for="malimali-wish-qty">Quantity</label><input id="malimali-wish-qty" class="form-control" type="number" min="0" step="1" value="1"></div>' +
      '<div class="col-md-2"><label for="malimali-wish-cost">Unit cost</label><input id="malimali-wish-cost" class="form-control" type="number" min="0" step="0.01"></div>' +
      '<div class="col-md-3"><label for="malimali-wish-note">Notes</label><input id="malimali-wish-note" class="form-control"></div>' +
      '<div class="col-12 mt-3"><button id="malimali-wish-save" class="btn btn-submit">Add to wishlist</button></div></div></div></div>' +
      '<div class="card"><div class="card-body"><h5>Planned items</h5><div class="table-responsive"><table class="table"><thead><tr><th>Item</th><th>Category</th><th>Qty</th><th>Estimated cost</th><th>Status</th><th>Action</th></tr></thead><tbody>' +
      wishes.map(function (wish) {
        return '<tr><td>' + esc(wish.name) + '<br><small>' + esc(wish.note || "") +
          '</small></td><td>' + esc(wish.type || wish.category || "-") + '</td><td>' +
          esc(Number(wish.qty || 0)) + '</td><td>KES ' +
          esc((Number(wish.estimatedCost || 0) *
            Number(wish.qty == null ? wish.requestedQty || 0 : wish.qty)).toFixed(2)) +
          '</td><td>' + esc(wish.status || "planned") + '</td><td>' +
          (wish.status !== "stocked" && wish.status !== "discarded" ?
            '<button class="btn btn-sm btn-primary" data-wish-stock="' + esc(wish.id) + '">Receive</button> ' +
            '<button class="btn btn-sm btn-outline-primary" data-wish-edit="' + esc(wish.id) + '">Edit</button> ' +
            '<button class="btn btn-sm btn-outline-danger" data-wish-discard="' + esc(wish.id) + '">Discard</button>' : "") +
          (Number(wish.purchasedQty || 0) === 0 && wish.status !== "stocked"
            ? ' <button class="btn btn-sm btn-outline-danger" data-wish-delete="' + esc(wish.id) + '">Delete</button>' : "") +
          '</td></tr>';
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-budget-save").addEventListener("click", async function () {
      const name = document.getElementById("malimali-budget-name").value.trim();
      const amount = Number(document.getElementById("malimali-budget-amount").value);
      const endDate = document.getElementById("malimali-budget-end").value;
      if (!name || !Number.isFinite(amount) || amount <= 0) return notify("Enter a budget name and a positive amount.", "danger");
      await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
        stores.getAll("purchase_budgets").forEach(function (budget) {
          if (budget.status === "active") {
            budget.status = "archived";
            stores.put("purchase_budgets", budget);
          }
        });
        stores.add("purchase_budgets", {
          name: name,
          amount: Math.round(amount * 100) / 100,
          startDate: localDate(),
          endDate: endDate || "",
          status: "active",
          purchaseHistory: [],
          createdAt: new Date().toISOString(),
          createdBy: currentUser.username,
        });
      });
      renderWishlist();
    });
    document.getElementById("malimali-wish-save").addEventListener("click", async function () {
      const name = document.getElementById("malimali-wish-name").value.trim();
      const qty = Number(document.getElementById("malimali-wish-qty").value);
      const cost = Number(document.getElementById("malimali-wish-cost").value || 0);
      if (!name || !Number.isInteger(qty) || qty < 0 || !Number.isFinite(cost) || cost < 0) {
        return notify("Enter a name, whole-number quantity and valid unit cost.", "danger");
      }
      await global.MaliMaliSQLite.add("wishlist", {
        name: name,
        type: document.getElementById("malimali-wish-type").value.trim(),
        category: document.getElementById("malimali-wish-type").value.trim(),
        qty: qty,
        unit: "Pcs",
        estimatedCost: cost,
        note: document.getElementById("malimali-wish-note").value.trim(),
        status: "planned",
        purchaseBudgetId: activeBudget ? activeBudget.id : null,
        createdAt: new Date().toISOString(),
        createdBy: currentUser.username,
      });
      renderWishlist();
    });
    content.querySelectorAll("[data-wish-discard]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const wish = await global.MaliMaliSQLite.get("wishlist", Number(button.dataset.wishDiscard));
        if (!wish) return;
        wish.status = "discarded";
        wish.updatedAt = new Date().toISOString();
        await global.MaliMaliSQLite.put("wishlist", wish);
        renderWishlist();
      });
    });
    content.querySelectorAll("[data-wish-stock]").forEach(function (button) {
      button.addEventListener("click", function () {
        stockWishlistItem(Number(button.dataset.wishStock)).catch(function (error) {
          notify(error.message || "Wishlist stock could not be received.", "danger");
        });
      });
    });
    content.querySelectorAll("[data-wish-edit]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const wish = await global.MaliMaliSQLite.get("wishlist", Number(button.dataset.wishEdit));
        if (!wish) return;
        const name = global.prompt("Wishlist item name", wish.name || "");
        if (name === null) return;
        const qty = global.prompt("Remaining quantity to purchase", String(wish.qty || 0));
        if (qty === null) return;
        const unitCost = global.prompt("Estimated unit cost (KES)", String(wish.estimatedCost || 0));
        if (unitCost === null) return;
        const category = global.prompt("Category", wish.type || wish.category || "");
        if (category === null) return;
        const note = global.prompt("Notes", wish.note || "");
        if (note === null) return;
        const remaining = Number(qty);
        const cost = Number(unitCost);
        const purchased = Number(wish.purchasedQty || 0);
        if (!name.trim() || !Number.isInteger(remaining) || remaining < 0 ||
          remaining + purchased > 999999 || !Number.isFinite(cost) || cost < 0) {
          return notify("Enter a name, valid remaining quantity, and non-negative cost.", "danger");
        }
        wish.name = name.trim();
        wish.qty = remaining;
        wish.requestedQty = remaining + purchased;
        wish.estimatedCost = cost;
        wish.type = category.trim();
        wish.category = category.trim();
        wish.note = note.trim();
        wish.updatedAt = new Date().toISOString();
        await global.MaliMaliSQLite.put("wishlist", wish);
        renderWishlist();
      });
    });
    content.querySelectorAll("[data-wish-delete]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const wish = await global.MaliMaliSQLite.get("wishlist", Number(button.dataset.wishDelete));
        if (!wish || Number(wish.purchasedQty || 0) > 0) return;
        if (!global.confirm('Delete "' + (wish.name || "wishlist item") + '"?')) return;
        await global.MaliMaliSQLite.delete("wishlist", wish.id);
        renderWishlist();
      });
    });
  }

  async function stockWishlistItem(wishId) {
    const wish = await global.MaliMaliSQLite.get("wishlist", wishId);
    if (!wish || wish.status === "stocked") throw new Error("Wishlist item is no longer available.");
    const code = normalizeCode(global.prompt("SKU/code for received item", ""));
    if (!code) throw new Error("A product code is required to receive stock.");
    const qtyInput = global.prompt("Quantity received", String(wish.qty || wish.requestedQty || 1));
    if (qtyInput === null) return;
    const qty = Number(qtyInput);
    const buyInput = global.prompt("Unit buy price (KES)", String(wish.estimatedCost || 0));
    if (buyInput === null) return;
    const buy = Number(buyInput);
    const sellInput = global.prompt("Unit sell price (KES)", String(wish.estimatedCost || 0));
    if (sellInput === null) return;
    const sell = Number(sellInput);
    if (!Number.isInteger(qty) || qty <= 0 || !Number.isFinite(buy) ||
      buy < 0 || !Number.isFinite(sell) || sell <= 0) {
      throw new Error("Enter a positive quantity, valid buy price and selling price.");
    }
    const now = new Date().toISOString();
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const existing = stores.getAll("items").find(function (item) {
        return normalizeCode(item.code) === code;
      });
      let item;
      if (existing) {
        item = existing;
        if (inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants)) {
          throw new Error("Receive size-based stock from Stock controls after selecting its variant.");
        }
        if (inventoryFlag(item.isRecord)) {
          throw new Error("Record-only products cannot receive inventory stock.");
        }
        const previousQty = Number(item.qty || 0);
        item.qty = previousQty + qty;
        item.qtyCache = item.qty;
        item.buyPrice = buy;
        item.sellPrice = sell;
        item.profit = sell - buy;
        item.updatedAt = now;
        stores.put("items", item);
        stores.add("stock_moves", {
          id: "wish-restock:" + wishId + ":" + now,
          itemId: String(item.id),
          sizeId: null,
          delta: qty,
          reason: "receive",
          refId: "wishlist:" + wishId,
          actor: currentUser.username,
          source: "template-planning",
          createdAt: now,
        });
      } else {
        item = {
          code: code,
          name: wish.name,
          type: wish.type || wish.category || "",
          category: wish.type || wish.category || "",
          qty: qty,
          buyPrice: buy,
          sellPrice: sell,
          profit: sell - buy,
          isRecord: false,
          isShoe: false,
          createdAt: now,
          updatedAt: now,
          createdBy: currentUser.username,
        };
        item.id = stores.add("items", item);
        stores.add("stock_moves", {
          id: "wish-opening:" + wishId,
          itemId: String(item.id),
          sizeId: null,
          delta: qty,
          reason: "receive",
          refId: "wishlist:" + wishId,
          actor: currentUser.username,
          source: "template-planning",
          createdAt: now,
        });
      }
      item.qtyCache = Number(item.qty || 0);
      stores.put("items", item);
      const amount = qty * buy;
      stores.add("finances", {
        type: "investment",
        amount: amount,
        description: "Wishlist stock: " + wish.name,
        date: now,
        createdBy: currentUser.username,
      });
      const requestedQty = Number(wish.requestedQty || wish.qty || qty);
      const purchasedQty = Number(wish.purchasedQty || 0) + qty;
      wish.requestedQty = requestedQty;
      wish.purchasedQty = purchasedQty;
      wish.qty = Math.max(0, requestedQty - purchasedQty);
      wish.status = purchasedQty >= requestedQty ? "stocked" : "planned";
      wish.purchaseStatus = purchasedQty >= requestedQty ? "stocked" : "partial";
      wish.itemId = item.id;
      wish.stockedQty = qty;
      wish.actualCost = amount;
      wish.stockedAt = now;
      wish.updatedAt = now;
      stores.put("wishlist", wish);
      if (wish.purchaseBudgetId != null) {
        const budget = stores.get("purchase_budgets", wish.purchaseBudgetId);
        if (budget) {
          budget.purchaseHistory = Array.isArray(budget.purchaseHistory) ? budget.purchaseHistory : [];
          budget.purchaseHistory.push({ date: now, total: amount, itemId: item.id, wishlistId: wish.id });
          stores.put("purchase_budgets", budget);
        }
      }
    });
    notify("Stock received and linked to the wishlist item.", "success");
    renderWishlist();
  }

  async function renderDashboard() {
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    const results = await global.MaliMaliSQLite.readStores([
      "items", "sales", "finances", "business_days", "wishlist",
    ]);
    const today = localDate();
    const todaySales = results.sales.filter(function (sale) {
      return sale.businessDate === today && !sale.voided;
    });
    const revenue = todaySales.reduce(function (sum, sale) {
      return sum + Number(sale.revenue != null ? sale.revenue :
        Number(sale.qty || 0) * Number(sale.priceUsed || 0));
    }, 0);
    const stockValue = results.items.reduce(function (sum, item) {
      return sum + Number(item.qty || 0) * Number(item.buyPrice || 0);
    }, 0);
    const day = results.business_days.find(function (entry) { return entry.businessDate === today; });
    const cards = [
      ["Items in catalogue", results.items.length],
      ["Sales today", todaySales.length],
      ["Revenue today", "KES " + revenue.toLocaleString("en-KE", { minimumFractionDigits: 2 })],
      ["Stock cost value", "KES " + stockValue.toLocaleString("en-KE", { minimumFractionDigits: 2 })],
      ["Wishlist items", results.wishlist.length],
      ["Business day", day ? day.status : "Not open"],
    ];
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Mandela General Stores</h4><h6>Live local business overview · ' +
      esc(today) + '</h6></div><a class="btn btn-added" href="pos.html">Open Point of Sale</a></div>' +
      '<div class="row">' + cards.map(function (card) {
        return '<div class="col-md-4 col-sm-6"><div class="card"><div class="card-body"><h6>' +
          esc(card[0]) + '</h6><h4>' + esc(card[1]) + '</h4></div></div></div>';
      }).join("") + '</div><div class="card"><div class="card-body"><h5>Quick actions</h5>' +
      '<a class="btn btn-primary me-2" href="productlist.html">Manage inventory</a>' +
      '<a class="btn btn-primary me-2" href="saleslist.html">Sales history</a>' +
      (currentUser.tabs.includes("operations") ? '<a class="btn btn-primary me-2" href="index.html?view=businessday">Business day</a><a class="btn btn-primary" href="index.html?view=finance">Finance</a>' : "") +
      '</div></div>';
  }

  function customerTransactionValue(entry) {
    const stored = Number(entry.totalValue);
    if (entry.totalValue != null && Number.isFinite(stored)) return stored;
    const calculated = Number(entry.qty || 1) * Number(entry.unitPrice || 0);
    return calculated || Math.abs(Number(entry.amount || 0));
  }

  function customerAccountSummary(transactions, customerId) {
    const allRecords = transactions.filter(function (entry) {
      return String(entry.customerId) === String(customerId);
    });
    const records = allRecords.filter(function (entry) { return !entry.voided; });
    const totalTaken = records.filter(function (entry) {
      return entry.type === "item";
    }).reduce(function (sum, entry) {
      return sum + customerTransactionValue(entry);
    }, 0);
    const totalReturns = records.filter(function (entry) {
      return entry.type === "return";
    }).reduce(function (sum, entry) {
      return sum + customerTransactionValue(entry);
    }, 0);
    const totalPaid = records.filter(function (entry) {
      return entry.type === "payment";
    }).reduce(function (sum, entry) {
      return sum + Number(entry.amount || 0);
    }, 0);
    const lastDate = records.reduce(function (latest, entry) {
      return String(entry.date || "") > latest ? String(entry.date || "") : latest;
    }, "");
    return {
      totalTaken: Math.round(totalTaken * 100) / 100,
      totalReturns: Math.round(totalReturns * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      balance: Math.round((totalTaken - totalReturns - totalPaid) * 100) / 100,
      lastDate: lastDate,
      transactionCount: allRecords.length,
    };
  }

  function updateCustomerSummary(stores, customerId, now) {
    const customer = stores.getAll("customers").find(function (entry) {
      return String(entry.customerId || entry.id) === String(customerId);
    });
    if (!customer) throw new Error("Customer account was not found.");
    const summary = customerAccountSummary(stores.getAll("customer_txns"), customerId);
    customer.totalTaken = summary.totalTaken;
    customer.totalReturns = summary.totalReturns;
    customer.totalPaid = summary.totalPaid;
    customer.balance = summary.balance;
    customer.lastDate = summary.lastDate;
    customer.updatedAt = now || new Date().toISOString();
    stores.put("customers", customer);
    return summary;
  }

  function saveCustomerTransaction(input) {
    const customerId = String(input.customerId || "").trim();
    const type = String(input.type || "");
    const transactionId = input.id == null || input.id === ""
      ? null : Number(input.id);
    const description = String(input.description || "").trim();
    const date = String(input.date || localDate()).trim();
    const note = String(input.note || "").trim();
    if (!customerId) throw new Error("Choose a customer account.");
    if (!["item", "return", "payment"].includes(type)) {
      throw new Error("Choose an item, return, or payment entry.");
    }
    if (transactionId != null &&
      (!Number.isSafeInteger(transactionId) || transactionId < 1)) {
      throw new Error("Customer transaction was not found.");
    }
    const dateParts = date.split("-").map(Number);
    const calendarDate = dateParts.length === 3 && dateParts.every(Number.isInteger)
      ? new Date(Date.UTC(dateParts[0], dateParts[1] - 1, dateParts[2])) : null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !calendarDate ||
      calendarDate.getUTCFullYear() !== dateParts[0] ||
      calendarDate.getUTCMonth() !== dateParts[1] - 1 ||
      calendarDate.getUTCDate() !== dateParts[2]) {
      throw new Error("Enter a valid transaction date.");
    }

    let quantity = 0;
    let unitPrice = 0;
    let totalValue = 0;
    let amount = 0;
    if (type === "payment") {
      amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error("Payment amount must be greater than zero.");
      }
      amount = Math.round(amount * 100) / 100;
    } else {
      quantity = Number(input.quantity);
      unitPrice = Number(input.unitPrice);
      if (!description) throw new Error("Enter an item description.");
      if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 999999) {
        throw new Error("Quantity must be greater than zero and at most 999,999.");
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        throw new Error("Unit price must be greater than zero.");
      }
      unitPrice = Math.round(unitPrice * 100) / 100;
      totalValue = Math.round(quantity * unitPrice * 100) / 100;
      if (!Number.isFinite(totalValue) || totalValue <= 0) {
        throw new Error("Transaction total must be greater than zero.");
      }
      amount = type === "return" ? -totalValue : totalValue;
    }
    const paymentMethod = type === "payment"
      ? String(input.paymentMethod || "Cash").trim() || "Cash" : "";
    const now = new Date().toISOString();
    const actor = currentUser ? currentUser.username : "system";
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const customer = stores.getAll("customers").find(function (entry) {
        return String(entry.customerId || entry.id) === customerId;
      });
      if (!customer) throw new Error("Customer account was not found.");
      const existing = transactionId == null
        ? null : stores.get("customer_txns", transactionId);
      if (transactionId != null && (!existing ||
        String(existing.customerId) !== customerId)) {
        throw new Error("Customer transaction was not found for this account.");
      }
      if (existing && (existing.sourceSaleId != null ||
        existing.sourceSalesReturnId != null)) {
        throw new Error("Sales-linked account entries must be changed from sales history.");
      }
      const transaction = Object.assign({}, existing || {}, {
        customerId: String(customer.customerId || customer.id),
        customerName: customer.name || "",
        type: type,
        itemName: type === "payment" ? "" : description,
        qty: quantity,
        unitPrice: unitPrice,
        totalValue: totalValue,
        amount: amount,
        paymentMethod: paymentMethod,
        note: note,
        date: date,
        createdAt: existing ? existing.createdAt : now,
        updatedAt: now,
        createdBy: existing ? existing.createdBy || actor : actor,
        updatedBy: actor,
      });
      const savedId = existing
        ? stores.put("customer_txns", transaction)
        : stores.add("customer_txns", transaction);
      const summary = customerAccountSummary(
        stores.getAll("customer_txns"), transaction.customerId,
      );
      customer.totalTaken = summary.totalTaken;
      customer.totalReturns = summary.totalReturns;
      customer.totalPaid = summary.totalPaid;
      customer.balance = summary.balance;
      customer.lastDate = summary.lastDate;
      customer.updatedAt = now;
      stores.put("customers", customer);
      return { id: savedId, customerId: transaction.customerId, summary: summary };
    });
  }

  function deleteCustomerTransaction(transactionId) {
    if (!currentUser || !currentUser.tabs.includes("customers")) {
      throw new Error("You do not have access to customer account history.");
    }
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const transaction = stores.get("customer_txns", Number(transactionId));
      if (!transaction) throw new Error("Customer transaction was not found.");
      if (transaction.sourceSaleId != null || transaction.sourceSalesReturnId != null) {
        throw new Error("Sales-linked account entries cannot be deleted here.");
      }
      stores.delete("customer_txns", transaction.id);
      const customer = stores.getAll("customers").find(function (entry) {
        return String(entry.customerId || entry.id) === String(transaction.customerId);
      });
      if (!customer) throw new Error("Customer account was not found.");
      const summary = customerAccountSummary(
        stores.getAll("customer_txns"), transaction.customerId,
      );
      customer.totalTaken = summary.totalTaken;
      customer.totalReturns = summary.totalReturns;
      customer.totalPaid = summary.totalPaid;
      customer.balance = summary.balance;
      customer.lastDate = summary.lastDate;
      customer.updatedAt = new Date().toISOString();
      stores.put("customers", customer);
      return summary;
    });
  }

  async function renderCustomers() {
    const content = document.querySelector(".page-wrapper .content");
    const customers = (await global.MaliMaliSQLite.getAll("customers"))
      .sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    const transactions = await global.MaliMaliSQLite.getAll("customer_txns");
    const requestedCustomer = new URLSearchParams(global.location.search).get("customerId");
    const selectedCustomer = customers.find(function (customer) {
      return String(customer.customerId || customer.id) === String(requestedCustomer || "");
    });
    const balances = new Map();
    transactions.forEach(function (entry) {
      if (entry.voided) return;
      const key = String(entry.customerId);
      const current = balances.get(key) || 0;
      const value = customerTransactionValue(entry);
      const delta = entry.type === "item" ? value :
        entry.type === "return" || entry.type === "payment" ? -(
          entry.type === "payment" ? Number(entry.amount || 0) : value
        ) : Number(entry.amount || 0);
      balances.set(key, current + delta);
    });
    const selectedTransactions = selectedCustomer
      ? transactions.filter(function (entry) {
        return String(entry.customerId) === String(selectedCustomer.customerId || selectedCustomer.id);
      }).sort(function (a, b) {
        return String(a.date || "").localeCompare(String(b.date || "")) ||
          String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
      }) : [];
    const selectedSummary = selectedCustomer
      ? customerAccountSummary(transactions, selectedCustomer.customerId || selectedCustomer.id) : null;
    const accountHtml = selectedCustomer
      ? '<div class="card"><div class="card-body"><div class="d-flex justify-content-between align-items-center"><div><h5>' +
        esc(selectedCustomer.name) + ' · Account ledger</h5><p>Customer ID ' +
        esc(selectedCustomer.customerId || selectedCustomer.id) + ' · Balance KES ' +
        esc(selectedSummary.balance.toFixed(2)) + ' · Taken KES ' +
        esc(selectedSummary.totalTaken.toFixed(2)) + ' · Returns KES ' +
        esc(selectedSummary.totalReturns.toFixed(2)) + ' · Paid KES ' +
        esc(selectedSummary.totalPaid.toFixed(2)) + '</p></div><a class="btn btn-outline-secondary" href="index.html?view=customers">Close account</a></div>' +
        '<div class="row"><div class="col-lg-4"><h6>Item or return</h6><div class="form-group"><label for="malimali-customer-entry-type">Entry</label><select id="malimali-customer-entry-type" class="form-control"><option value="item">Item taken (debit)</option><option value="return">Return (credit)</option></select></div>' +
        '<div class="form-group"><label for="malimali-customer-entry-description">Description</label><input id="malimali-customer-entry-description" class="form-control" maxlength="160"></div>' +
        '<div class="row"><div class="col-6"><label for="malimali-customer-entry-quantity">Quantity</label><input id="malimali-customer-entry-quantity" class="form-control" type="number" min="0.01" step="0.01" value="1"></div><div class="col-6"><label for="malimali-customer-entry-price">Unit price (KES)</label><input id="malimali-customer-entry-price" class="form-control" type="number" min="0.01" step="0.01"></div></div>' +
        '<div class="form-group mt-2"><label for="malimali-customer-entry-date">Date</label><input id="malimali-customer-entry-date" class="form-control" type="date" value="' + esc(localDate()) + '"></div>' +
        '<div class="form-group"><label for="malimali-customer-entry-note">Note</label><input id="malimali-customer-entry-note" class="form-control" maxlength="160"></div><button id="malimali-customer-entry-save" class="btn btn-submit">Save item / return</button></div>' +
        '<div class="col-lg-4"><h6>Record payment</h6><div class="form-group"><label for="malimali-customer-payment-amount">Amount (KES)</label><input id="malimali-customer-payment-amount" class="form-control" type="number" min="0.01" step="0.01"></div>' +
        '<div class="form-group"><label for="malimali-customer-payment-method">Method</label><select id="malimali-customer-payment-method" class="form-control"><option>Cash</option><option>M-Pesa</option><option>Bank Transfer</option></select></div>' +
        '<div class="form-group"><label for="malimali-customer-payment-date">Date</label><input id="malimali-customer-payment-date" class="form-control" type="date" value="' + esc(localDate()) + '"></div>' +
        '<div class="form-group"><label for="malimali-customer-payment-note">Note</label><input id="malimali-customer-payment-note" class="form-control" maxlength="160"></div><button id="malimali-customer-payment-save" class="btn btn-submit">Record payment</button></div></div>' +
        '<div class="table-responsive mt-4"><table class="table"><thead><tr><th>Date</th><th>Entry</th><th>Details</th><th>Debit</th><th>Credit</th><th>Running balance</th><th></th></tr></thead><tbody>' +
        (function () {
          let runningBalance = 0;
          return selectedTransactions.map(function (entry) {
            const entryValue = customerTransactionValue(entry);
            const debit = !entry.voided && entry.type === "item" ? entryValue : 0;
            const credit = entry.voided ? 0 : entry.type === "payment"
              ? Number(entry.amount || 0) : entry.type === "return" ? entryValue : 0;
            if (!entry.voided) runningBalance += debit - credit;
            return '<tr><td>' + esc(entry.date || "") + '</td><td>' +
              esc(entry.voided ? "Voided" : entry.type === "item" ? "Item" : entry.type === "return" ? "Return" : "Payment") +
              '</td><td>' + esc(entry.itemName || "-") +
              (entry.paymentMethod ? " · " + esc(entry.paymentMethod) : "") +
              (entry.note ? "<br><small>" + esc(entry.note) + "</small>" : "") +
              '</td><td>KES ' + esc(debit.toFixed(2)) + '</td><td>KES ' +
              esc(credit.toFixed(2)) + '</td><td>KES ' +
              esc(runningBalance.toFixed(2)) + '</td><td>' +
              (!(entry.sourceSaleId != null || entry.sourceSalesReturnId != null || entry.voided)
                ? '<button class="btn btn-sm btn-outline-primary" data-customer-txn-edit="' +
                  esc(entry.id) + '">Edit</button> ' : "") +
              (currentUser.tabs.includes("customers") &&
                entry.sourceSaleId == null && entry.sourceSalesReturnId == null && !entry.voided
                ? '<button class="btn btn-sm btn-outline-danger" data-customer-txn-delete="' +
                  esc(entry.id) + '">Delete</button>' : "") + '</td></tr>';
          }).join("");
        })() + '</tbody></table></div></div></div>'
      : "";
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Customers</h4><h6>Contact records and account activity</h6></div><a class="btn btn-added" href="pos.html">Point of Sale</a></div>' +
      '<div class="card"><div class="card-body"><h5>Add customer</h5><div class="row"><div class="col-md-4"><label for="malimali-customer-name">Name</label><input id="malimali-customer-name" class="form-control"></div>' +
      '<div class="col-md-4"><label for="malimali-customer-phone">Phone</label><input id="malimali-customer-phone" class="form-control" type="tel"></div>' +
      '<div class="col-md-4 d-flex align-items-end"><button id="malimali-customer-save" class="btn btn-submit">Save customer</button></div></div></div></div>' +
      accountHtml +
      '<div class="card"><div class="card-body"><h5>Customer list</h5><div class="table-responsive"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Balance</th><th>Action</th></tr></thead><tbody>' +
      customers.map(function (customer) {
        return '<tr><td>' + esc(customer.name) + '</td><td>' + esc(customer.phone || "-") +
          '</td><td>' + esc(customer.email || "-") + '</td><td>KES ' +
          esc(Number(balances.get(String(customer.customerId || customer.id)) || 0).toFixed(2)) +
          '</td><td><a class="btn btn-sm btn-outline-primary" href="index.html?view=customers&customerId=' +
          encodeURIComponent(customer.customerId || customer.id) + '">Account</a> <button class="btn btn-sm btn-outline-danger" data-customer-delete="' +
          esc(customer.id) + '">Delete</button></td></tr>';
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-customer-save").addEventListener("click", async function () {
      const name = document.getElementById("malimali-customer-name").value.trim();
      const phone = document.getElementById("malimali-customer-phone").value.trim();
      if (!name) return notify("Customer name is required.", "danger");
      if (customers.some(function (customer) {
        return phone && String(customer.phone || "").trim() === phone;
      })) return notify("A customer with that phone number already exists.", "danger");
      try {
        await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
          const allCustomers = stores.getAll("customers");
          const customerNumbers = allCustomers.map(function (customer) {
            const match = String(customer.customerId || "").match(/^C-(\d+)$/);
            return match ? Number(match[1]) : 0;
          });
          const customerId = "C-" + String(Math.max(0, ...customerNumbers) + 1).padStart(4, "0");
          if (allCustomers.some(function (customer) {
            return phone && String(customer.phone || "").trim() === phone;
          })) throw new Error("A customer with that phone number already exists.");
          stores.add("customers", {
            customerId: customerId,
            name: name,
            phone: phone,
            balance: 0,
            totalTaken: 0,
            totalPaid: 0,
            lastDate: "",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            createdBy: currentUser.username,
          });
        });
      } catch (error) {
        notify(error.message || "Customer could not be saved.", "danger");
        return;
      }
      notify("Customer saved.", "success");
      renderCustomers();
    });
    const saveAccountEntry = async function (type) {
      try {
        const result = await saveCustomerTransaction(type === "payment" ? {
          customerId: selectedCustomer && (selectedCustomer.customerId || selectedCustomer.id),
          type: "payment",
          amount: document.getElementById("malimali-customer-payment-amount").value,
          paymentMethod: document.getElementById("malimali-customer-payment-method").value,
          date: document.getElementById("malimali-customer-payment-date").value,
          note: document.getElementById("malimali-customer-payment-note").value,
        } : {
          customerId: selectedCustomer && (selectedCustomer.customerId || selectedCustomer.id),
          type: document.getElementById("malimali-customer-entry-type").value,
          description: document.getElementById("malimali-customer-entry-description").value,
          quantity: document.getElementById("malimali-customer-entry-quantity").value,
          unitPrice: document.getElementById("malimali-customer-entry-price").value,
          date: document.getElementById("malimali-customer-entry-date").value,
          note: document.getElementById("malimali-customer-entry-note").value,
        });
        notify("Customer account updated. Balance: KES " +
          result.summary.balance.toFixed(2) + ".", "success");
        renderCustomers();
      } catch (error) {
        notify(error.message || "Customer account could not be updated.", "danger");
      }
    };
    if (selectedCustomer) {
      document.getElementById("malimali-customer-entry-save").addEventListener("click", function () {
        saveAccountEntry("item");
      });
      document.getElementById("malimali-customer-payment-save").addEventListener("click", function () {
        saveAccountEntry("payment");
      });
      content.querySelectorAll("[data-customer-txn-delete]").forEach(function (button) {
        button.addEventListener("click", async function () {
          if (!global.confirm("Delete this customer account entry and recalculate the balance?")) return;
          try {
            await deleteCustomerTransaction(button.dataset.customerTxnDelete);
            renderCustomers();
          } catch (error) {
            notify(error.message || "Customer transaction could not be deleted.", "danger");
          }
        });
      });
      content.querySelectorAll("[data-customer-txn-edit]").forEach(function (button) {
        button.addEventListener("click", async function () {
          const transaction = selectedTransactions.find(function (entry) {
            return String(entry.id) === button.dataset.customerTxnEdit;
          });
          if (!transaction) return;
          const description = transaction.type === "payment" ? "" :
            global.prompt("Item / return description", transaction.itemName || "");
          if (transaction.type !== "payment" && description === null) return;
          const quantity = transaction.type === "payment" ? "" :
            global.prompt("Quantity", String(transaction.qty || 1));
          if (transaction.type !== "payment" && quantity === null) return;
          const amount = global.prompt(
            transaction.type === "payment" ? "Payment amount (KES)" : "Unit price (KES)",
            String(transaction.type === "payment"
              ? transaction.amount || 0 : transaction.unitPrice || 0),
          );
          if (amount === null) return;
          const date = global.prompt("Date (YYYY-MM-DD)", transaction.date || localDate());
          if (date === null) return;
          const note = global.prompt("Note", transaction.note || "");
          if (note === null) return;
          try {
            await saveCustomerTransaction({
              id: transaction.id,
              customerId: selectedCustomer.customerId || selectedCustomer.id,
              type: transaction.type,
              description: description,
              quantity: quantity,
              unitPrice: transaction.type === "payment" ? "" : amount,
              amount: transaction.type === "payment" ? amount : "",
              paymentMethod: transaction.paymentMethod,
              date: date,
              note: note,
            });
            renderCustomers();
          } catch (error) {
            notify(error.message || "Customer transaction could not be updated.", "danger");
          }
        });
      });
    }
    content.querySelectorAll("[data-customer-delete]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const id = Number(button.dataset.customerDelete);
        const customer = await global.MaliMaliSQLite.get("customers", id);
        if (!customer) return;
        if ((await global.MaliMaliSQLite.getAll("customer_txns")).some(function (entry) {
          return String(entry.customerId) === String(customer.customerId || customer.id);
        })) return notify("This customer has account history and cannot be deleted.", "danger");
        await global.MaliMaliSQLite.delete("customers", id);
        renderCustomers();
      });
    });
  }

  function downloadCsv(fileName, rows) {
    const content = rows.map(function (row) {
      return row.map(function (cell) {
        return '"' + String(cell == null ? "" : cell).replace(/"/g, '""') + '"';
      }).join(",");
    }).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF" + content], {
      type: "text/csv;charset=utf-8",
    }));
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    global.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  async function renderReports() {
    const content = document.querySelector(".page-wrapper .content");
    const sales = (await global.MaliMaliSQLite.getAll("sales")).filter(function (sale) {
      return !sale.voided;
    }).sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    const dates = Array.from(new Set(sales.map(function (sale) {
      return sale.businessDate || String(sale.date || "").slice(0, 10);
    }).filter(Boolean))).sort().reverse();
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Sales reports</h4><h6>Sales and revenue from local records</h6></div><a class="btn btn-added" href="saleslist.html">Sales history</a></div>' +
      '<div class="card"><div class="card-body"><div class="d-flex justify-content-between align-items-center"><h5>Daily summary</h5><button id="malimali-report-export" class="btn btn-primary">Export CSV</button></div>' +
      '<div class="table-responsive"><table class="table"><thead><tr><th>Business date</th><th>Transactions</th><th>Items sold</th><th>Revenue</th><th>Profit</th></tr></thead><tbody>' +
      dates.map(function (date) {
        const daySales = sales.filter(function (sale) {
          return (sale.businessDate || String(sale.date || "").slice(0, 10)) === date;
        });
        const revenue = daySales.reduce(function (sum, sale) {
          return sum + Number(sale.revenue != null ? sale.revenue :
            Number(sale.qty || 0) * Number(sale.priceUsed || 0));
        }, 0);
        const items = daySales.reduce(function (sum, sale) { return sum + Number(sale.qty || 0); }, 0);
        const knownProfit = daySales.filter(function (sale) { return sale.profit != null; })
          .reduce(function (sum, sale) { return sum + Number(sale.profit); }, 0);
        const unknown = daySales.some(function (sale) { return sale.profit == null; });
        return "<tr><td>" + esc(date) + "</td><td>" + daySales.length + "</td><td>" +
          items + "</td><td>KES " + esc(revenue.toFixed(2)) + "</td><td>" +
          (unknown ? "Unavailable for some sales" : "KES " + knownProfit.toFixed(2)) + "</td></tr>";
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-report-export").addEventListener("click", function () {
      downloadCsv("malimali-sales-report.csv", [["Business date", "Item", "SKU", "Quantity", "Unit price", "Revenue", "Profit", "Payment", "Sold by"]].concat(
        sales.map(function (sale) {
          return [
            sale.businessDate || String(sale.date || "").slice(0, 10),
            sale.itemName,
            sale.itemCode,
            sale.qty,
            sale.priceUsed,
            sale.revenue,
            sale.profit,
            sale.paymentMethod,
            sale.soldBy,
          ];
        }),
      ));
    });
  }

  async function renderStockManagement() {
    const content = document.querySelector(".page-wrapper .content");
    const params = new URLSearchParams(global.location.search);
    const selectedItemId = params.get("itemId") || "";
    const selectedSizeId = params.get("sizeId") || "";
    const items = (await global.MaliMaliSQLite.getAll("items"))
      .filter(function (item) { return !inventoryFlag(item.isDeleted); })
      .sort(function (a, b) { return String(a.name || "").localeCompare(String(b.name || "")); });
    const sizes = await global.MaliMaliSQLite.getAll("shoe_sizes");
    const sizeLabels = new Map(sizes.map(function (size) {
      return [String(size.id), String(size.sizeGroup || size.size || size.id)];
    }));
    const moves = (await global.MaliMaliSQLite.getAll("stock_moves"))
      .sort(function (a, b) { return String(b.createdAt || "").localeCompare(String(a.createdAt || "")); });
    const selectedItem = items.find(function (item) {
      return String(item.id) === String(selectedItemId);
    });
    const selectedSizes = selectedItem &&
      (inventoryFlag(selectedItem.isShoe) || inventoryFlag(selectedItem.hasVariants))
      ? sizes.filter(function (size) {
        return String(size.itemId) === String(selectedItem.id) ||
          String(size.itemCode || "") === String(selectedItem.code || "");
      }).sort(function (a, b) {
        return String(a.sizeGroup || a.size || "").localeCompare(
          String(b.sizeGroup || b.size || ""), undefined, { numeric: true },
        );
      }) : [];
    const itemNames = new Map(items.map(function (item) {
      return [String(item.id), (item.name || item.code || "Item") + " (" + (item.code || "-") + ")"];
    }));
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Stock controls</h4><h6>Receive deliveries, correct counts, and review the stock ledger</h6></div><div class="page-btn">' +
      '<a class="btn btn-added me-2" href="index.html?view=stock-monitor">Stock alerts</a><a class="btn btn-added" href="productlist.html">Inventory list</a></div></div>' +
      '<div class="row"><div class="col-xl-5"><div class="card"><div class="card-body"><h5>Receive or adjust stock</h5>' +
      '<div class="form-group"><label for="malimali-stock-item">Product</label><select id="malimali-stock-item" class="form-control"><option value="">Select a product</option>' +
      items.map(function (item) {
        return '<option value="' + esc(item.id) + '"' +
          (String(item.id) === String(selectedItemId) ? " selected" : "") + ">" +
          esc(item.name || item.code) + " · " + esc(item.code) +
          (inventoryFlag(item.isRecord) ? " · Record only" : "") + "</option>";
      }).join("") + '</select></div>' +
      '<div class="form-group" id="malimali-stock-size-wrap"><label for="malimali-stock-size">Size / variant</label><select id="malimali-stock-size" class="form-control"><option value="">Whole product</option>' +
      selectedSizes.map(function (size) {
        const label = size.sizeGroup || size.size;
        return '<option value="' + esc(size.id) + '"' +
          (String(size.id) === String(selectedSizeId) ? " selected" : "") + ">" +
          esc(label) + " · " + esc(size.qty || 0) + " on hand</option>";
      }).join("") + '</select></div>' +
      '<div class="form-group"><label for="malimali-stock-action">Operation</label><select id="malimali-stock-action" class="form-control"><option value="receive">Receive delivery (add quantity)</option><option value="count">Set counted quantity</option></select></div>' +
      '<div class="form-group"><label id="malimali-stock-quantity-label" for="malimali-stock-quantity">Quantity received</label><input id="malimali-stock-quantity" class="form-control" type="number" min="1" step="1"></div>' +
      '<div class="row"><div class="col-md-6"><div class="form-group"><label for="malimali-stock-buy">Unit buy price (optional)</label><input id="malimali-stock-buy" class="form-control" type="number" min="0" step="0.01"></div></div>' +
      '<div class="col-md-6"><div class="form-group"><label for="malimali-stock-sell">Unit sell price (optional)</label><input id="malimali-stock-sell" class="form-control" type="number" min="0" step="0.01"></div></div></div>' +
      '<div class="form-group"><label for="malimali-stock-reason">Count adjustment reason</label><select id="malimali-stock-reason" class="form-control"><option value="count">Physical stock count</option><option value="damage">Damaged stock</option><option value="loss">Stock loss</option><option value="correction">Correction</option></select></div>' +
      '<div class="form-group"><label for="malimali-stock-note">Note / reference</label><input id="malimali-stock-note" class="form-control" maxlength="160"></div>' +
      '<button id="malimali-stock-save" class="btn btn-submit">Save stock change</button></div></div></div>' +
      '<div class="col-xl-7"><div class="card"><div class="card-body"><div class="d-flex justify-content-between align-items-center"><h5>Recent stock movements</h5><button id="malimali-stock-export" class="btn btn-outline-primary">Export CSV</button></div>' +
      '<div class="form-group"><label for="malimali-stock-search">Filter ledger</label><input id="malimali-stock-search" class="form-control" type="search" placeholder="Product, SKU, reason, note"></div>' +
      '<div class="table-responsive"><table class="table"><thead><tr><th>Date</th><th>Product</th><th>Reason</th><th>Change</th><th>By</th><th>Note</th></tr></thead><tbody id="malimali-stock-moves">' +
      moves.slice(0, 300).map(function (move) {
        const size = move.sizeId == null ? "" :
          " · " + (sizeLabels.get(String(move.sizeId)) || "variant " + move.sizeId);
        return '<tr data-stock-move><td>' + esc(String(move.createdAt || "").slice(0, 16).replace("T", " ")) +
          '</td><td>' + esc(itemNames.get(String(move.itemId)) || move.itemId) + esc(size) +
          '</td><td>' + esc(move.reason || "-") + '</td><td>' +
          (Number(move.delta) > 0 ? "+" : "") + esc(move.delta) + '</td><td>' +
          esc(move.actor || "-") + '</td><td>' + esc(move.note || move.refId || "-") + '</td></tr>';
      }).join("") + '</tbody></table>' +
      (moves.length > 300 ? '<p class="text-muted">Showing the latest 300 of ' + moves.length + ' movements.</p>' : "") +
      '</div></div></div></div></div>';
    const itemSelect = document.getElementById("malimali-stock-item");
    const sizeSelect = document.getElementById("malimali-stock-size");
    const sizeWrap = document.getElementById("malimali-stock-size-wrap");
    const actionSelect = document.getElementById("malimali-stock-action");
    function updateSizeControl() {
      const currentItem = items.find(function (item) {
        return String(item.id) === String(itemSelect.value);
      });
      const hasSizes = currentItem &&
        (inventoryFlag(currentItem.isShoe) || inventoryFlag(currentItem.hasVariants));
      sizeWrap.hidden = !hasSizes;
      if (hasSizes && !sizeSelect.value) {
        sizeSelect.innerHTML = '<option value="">Select size / variant</option>' +
          sizes.filter(function (size) {
            return String(size.itemId) === String(currentItem.id) ||
              String(size.itemCode || "") === String(currentItem.code || "");
          }).map(function (size) {
            return '<option value="' + esc(size.id) + '">' +
              esc(size.sizeGroup || size.size) + " · " + esc(size.qty || 0) + " on hand</option>";
          }).join("");
      }
    }
    itemSelect.addEventListener("change", function () {
      sizeSelect.value = "";
      updateSizeControl();
    });
    updateSizeControl();
    function updateStockActionFields() {
      const receiving = actionSelect.value === "receive";
      document.getElementById("malimali-stock-quantity-label").textContent =
        receiving ? "Quantity received" : "Counted quantity";
      document.getElementById("malimali-stock-quantity").min = receiving ? "1" : "0";
      document.getElementById("malimali-stock-reason").disabled = receiving;
    }
    actionSelect.addEventListener("change", updateStockActionFields);
    updateStockActionFields();
    document.getElementById("malimali-stock-save").addEventListener("click", async function () {
      try {
        const result = await mutateInventoryStock({
          itemId: itemSelect.value,
          sizeId: sizeSelect.value,
          action: actionSelect.value,
          quantity: document.getElementById("malimali-stock-quantity").value,
          buyPrice: document.getElementById("malimali-stock-buy").value,
          sellPrice: document.getElementById("malimali-stock-sell").value,
          reason: document.getElementById("malimali-stock-reason").value,
          note: document.getElementById("malimali-stock-note").value,
        });
        notify("Stock updated: " + result.previousQty + " → " + result.qty + ".", "success");
        renderStockManagement();
      } catch (error) {
        notify(error.message || "Stock could not be updated.", "danger");
      }
    });
    const search = document.getElementById("malimali-stock-search");
    search.addEventListener("input", function () {
      const query = search.value.trim().toLowerCase();
      document.querySelectorAll("[data-stock-move]").forEach(function (row) {
        row.hidden = query && !row.textContent.toLowerCase().includes(query);
      });
    });
    document.getElementById("malimali-stock-export").addEventListener("click", function () {
      downloadCsv("malimali-stock-movements.csv", [["Date", "Item", "SKU/ID", "Reason", "Delta", "Actor", "Note"]].concat(
        moves.map(function (move) {
          const item = items.find(function (entry) {
            return String(entry.id) === String(move.itemId);
          });
          return [move.createdAt, item && item.name, item && item.code, move.reason,
            move.delta, move.actor, move.note || move.refId];
        }),
      ));
    });
  }

  async function renderStockMonitor() {
    const content = document.querySelector(".page-wrapper .content");
    const items = (await global.MaliMaliSQLite.getAll("items"))
      .filter(function (item) {
        return !inventoryFlag(item.isRecord) && item.active !== false;
      });
    const sizes = await global.MaliMaliSQLite.getAll("shoe_sizes");
    const alerts = [];
    items.forEach(function (item) {
      if (inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants)) {
        sizes.filter(function (size) {
          return String(size.itemId) === String(item.id) ||
            String(size.itemCode || "") === String(item.code || "");
        }).forEach(function (size) {
          const qty = Number(size.qty || 0);
          const threshold = Number(size.minQty == null ? item.minQty || 0 : size.minQty);
          if (qty <= threshold) alerts.push({
            item: item, size: size, qty: qty, threshold: threshold,
          });
        });
      } else {
        const qty = Number(item.qty || 0);
        const threshold = Number(item.minQty || 0);
        if (qty <= threshold) alerts.push({ item: item, size: null, qty: qty, threshold: threshold });
      }
    });
    alerts.sort(function (a, b) {
      return a.qty - b.qty || String(a.item.name).localeCompare(String(b.item.name));
    });
    const wishlist = (await global.MaliMaliSQLite.getAll("wishlist"))
      .filter(function (wish) { return !["stocked", "discarded", "cancelled"].includes(wish.status); });
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Stock alerts</h4><h6>Out-of-stock and below-threshold products</h6></div><div class="page-btn">' +
      '<a class="btn btn-added me-2" href="index.html?view=stock">Stock controls</a><a class="btn btn-added" href="productlist.html">Inventory list</a></div></div>' +
      '<div class="card"><div class="card-body"><h5>Reorder list · ' + alerts.length + '</h5><div class="table-responsive"><table class="table"><thead><tr><th>Product</th><th>SKU</th><th>Variant</th><th>On hand</th><th>Alert at</th><th>Action</th></tr></thead><tbody>' +
      (alerts.length ? alerts.map(function (entry) {
        const label = entry.size ? entry.size.sizeGroup || entry.size.size : "";
        return '<tr><td>' + esc(entry.item.name) + '</td><td>' + esc(entry.item.code) +
          '</td><td>' + esc(label || "-") + '</td><td>' + entry.qty +
          '</td><td>' + entry.threshold + '</td><td><a class="btn btn-sm btn-primary" href="index.html?view=stock&itemId=' +
          encodeURIComponent(entry.item.id) + (entry.size ? "&sizeId=" + encodeURIComponent(entry.size.id) : "") +
          '">Receive stock</a></td></tr>';
      }).join("") : '<tr><td colspan="6">No stock alerts. Set a low-stock threshold on product details to monitor low levels.</td></tr>') +
      '</tbody></table></div></div></div>' +
      '<div class="card"><div class="card-body"><div class="d-flex justify-content-between align-items-center"><h5>Planned purchases · ' +
      wishlist.length + '</h5><a class="btn btn-outline-primary" href="index.html?view=wishlist">Manage purchase plan</a></div><div class="table-responsive"><table class="table"><thead><tr><th>Item</th><th>Category</th><th>Remaining qty</th><th>Estimated unit cost</th><th>Status</th></tr></thead><tbody>' +
      (wishlist.length ? wishlist.map(function (wish) {
        return '<tr><td>' + esc(wish.name || wish.code) + '</td><td>' +
          esc(wish.type || wish.category || "-") + '</td><td>' +
          esc(wish.qty || wish.requestedQty || 0) + '</td><td>KES ' +
          esc(Number(wish.estimatedCost || 0).toFixed(2)) + '</td><td>' +
          esc(wish.status || "planned") + '</td></tr>';
      }).join("") : '<tr><td colspan="5">No open purchase plans.</td></tr>') +
      '</tbody></table></div></div></div>';
  }

  function renderBarcodeScanner() {
    const content = document.querySelector(".page-wrapper .content");
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Scan inventory barcode</h4><h6>Use camera, a USB barcode reader, or type the item code</h6></div><a class="btn btn-added" href="productlist.html">Inventory list</a></div>' +
      '<div class="row"><div class="col-lg-7"><div class="card"><div class="card-body"><video id="malimali-barcode-video" class="w-100" playsinline style="max-height:420px;background:#111" hidden></video>' +
      '<p id="malimali-barcode-status" class="mt-2">Camera scan requires browser camera permission. Manual code entry works with a keyboard barcode reader.</p>' +
      '<button id="malimali-barcode-start" class="btn btn-primary me-2">Start camera</button><button id="malimali-barcode-stop" class="btn btn-outline-secondary" disabled>Stop camera</button></div></div></div>' +
      '<div class="col-lg-5"><div class="card"><div class="card-body"><label for="malimali-barcode-code">Item code / barcode</label><input id="malimali-barcode-code" class="form-control mb-3" autocomplete="off">' +
      '<button id="malimali-barcode-open" class="btn btn-submit">Find item</button></div></div></div></div>';
    const video = document.getElementById("malimali-barcode-video");
    const statusNode = document.getElementById("malimali-barcode-status");
    let stream = null;
    let detector = null;
    let running = false;
    let timer = null;
    async function stopCamera() {
      running = false;
      if (timer) global.clearTimeout(timer);
      if (stream) stream.getTracks().forEach(function (track) { track.stop(); });
      stream = null;
      video.srcObject = null;
      video.hidden = true;
      document.getElementById("malimali-barcode-stop").disabled = true;
    }
    async function openCode(value) {
      const code = normalizeCode(value);
      if (!code) return notify("Enter or scan a barcode.", "danger");
      await stopCamera();
      const item = (await global.MaliMaliSQLite.getAll("items")).find(function (entry) {
        return normalizeCode(entry.code) === code;
      });
      if (item) navigateToView("product-form", "?id=" + encodeURIComponent(item.id));
      else if (global.confirm("No product has SKU " + code + ". Create it now?")) {
        navigateToView("product-form", "?code=" + encodeURIComponent(code));
      }
    }
    async function scanFrame() {
      if (!running || !detector || video.readyState < 2) {
        if (running) timer = global.setTimeout(scanFrame, 250);
        return;
      }
      try {
        const codes = await detector.detect(video);
        if (codes.length && codes[0].rawValue) {
          document.getElementById("malimali-barcode-code").value = codes[0].rawValue;
          await openCode(codes[0].rawValue);
          return;
        }
      } catch (error) {
        statusNode.textContent = "Camera scan failed: " + error.message + ". Enter the code manually.";
      }
      if (running) timer = global.setTimeout(scanFrame, 250);
    }
    document.getElementById("malimali-barcode-start").addEventListener("click", async function () {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia ||
          typeof global.BarcodeDetector !== "function") {
          statusNode.textContent = "Camera barcode scanning is unavailable in this browser. Type the code or use a keyboard barcode reader.";
          return;
        }
        detector = new global.BarcodeDetector();
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
        });
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        running = true;
        document.getElementById("malimali-barcode-stop").disabled = false;
        statusNode.textContent = "Point the camera at a barcode.";
        scanFrame();
      } catch (error) {
        await stopCamera();
        statusNode.textContent = "Camera unavailable: " + error.message + ". Enter the code manually.";
      }
    });
    document.getElementById("malimali-barcode-stop").addEventListener("click", stopCamera);
    document.getElementById("malimali-barcode-open").addEventListener("click", function () {
      openCode(document.getElementById("malimali-barcode-code").value).catch(function (error) {
        notify(error.message || "Barcode lookup failed.", "danger");
      });
    });
    document.getElementById("malimali-barcode-code").addEventListener("keydown", function (event) {
      if (event.key === "Enter") {
        event.preventDefault();
        document.getElementById("malimali-barcode-open").click();
      }
    });
    global.addEventListener("pagehide", stopCamera, { once: true });
  }

  function renderInventoryImport() {
    const content = document.querySelector(".page-wrapper .content");
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Import inventory</h4><h6>Bulk import standard tracked items from CSV; existing SKUs receive additional stock</h6></div><a class="btn btn-added" href="productlist.html">Inventory list</a></div>' +
      '<div class="alert alert-info">CSV columns: Name, SKU, Qty, Buy Price, Sell Price, Category, Brand, Unit, Min Qty, Description. Use a photo as a visual reference and enter or transcribe its rows; image contents are not sent to an external AI service.</div>' +
      '<div class="card"><div class="card-body"><div class="form-group"><label for="malimali-import-file">CSV file</label><input id="malimali-import-file" class="form-control" type="file" accept=".csv,text/csv"></div>' +
      '<div class="form-group"><label for="malimali-import-photo">Optional photo reference</label><input id="malimali-import-photo" class="form-control" type="file" accept="image/*"><div id="malimali-import-photo-preview" class="mt-2"></div></div>' +
      '<div class="form-group"><label for="malimali-import-csv">CSV contents</label><textarea id="malimali-import-csv" class="form-control" rows="10" spellcheck="false">Name,SKU,Qty,Buy Price,Sell Price,Category,Brand,Unit,Min Qty,Description</textarea></div>' +
      '<p id="malimali-import-preview" class="text-muted">Choose a CSV file or paste rows above.</p><button id="malimali-import-run" class="btn btn-submit">Import all rows</button></div></div>';
    const fileInput = document.getElementById("malimali-import-file");
    const textArea = document.getElementById("malimali-import-csv");
    const preview = document.getElementById("malimali-import-preview");
    function validatePreview() {
      try {
        const rows = parseInventoryCsv(textArea.value);
        preview.textContent = rows.length + " row(s) ready. Import runs as one atomic SQLite transaction.";
        preview.className = "text-success";
        return rows;
      } catch (error) {
        preview.textContent = error.message;
        preview.className = "text-danger";
        return null;
      }
    }
    fileInput.addEventListener("change", function () {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        textArea.value = String(reader.result || "");
        validatePreview();
      };
      reader.onerror = function () {
        preview.textContent = "The selected CSV could not be read.";
        preview.className = "text-danger";
      };
      reader.readAsText(file);
    });
    textArea.addEventListener("input", validatePreview);
    document.getElementById("malimali-import-photo").addEventListener("change", function () {
      const file = this.files && this.files[0];
      const target = document.getElementById("malimali-import-photo-preview");
      if (!file) { target.innerHTML = ""; return; }
      if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
        this.value = "";
        target.textContent = "Choose an image no larger than 8 MB.";
        return;
      }
      const url = URL.createObjectURL(file);
      target.innerHTML = '<img src="' + url + '" alt="Photo reference" style="max-width:320px;max-height:220px">';
    });
    document.getElementById("malimali-import-run").addEventListener("click", async function () {
      const rows = validatePreview();
      if (!rows) return;
      try {
        const count = await importInventoryRows(rows);
        notify(count + " inventory row(s) imported. Existing SKUs had stock received.", "success");
        navigateToView("inventory");
      } catch (error) {
        notify(error.message || "Inventory import failed.", "danger");
      }
    });
  }

  async function renderInventoryReport() {
    const content = document.querySelector(".page-wrapper .content");
    const items = (await global.MaliMaliSQLite.getAll("items"))
      .filter(function (item) { return !inventoryFlag(item.isDeleted); });
    const sizes = await global.MaliMaliSQLite.getAll("shoe_sizes");
    const rows = items.filter(function (item) {
      return !inventoryFlag(item.isRecord);
    }).map(function (item) {
      const hasSizes = inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants);
      const itemSizes = hasSizes ? sizes.filter(function (size) {
        return String(size.itemId) === String(item.id) || String(size.itemCode) === String(item.code);
      }) : [];
      const qty = hasSizes ? itemSizes.reduce(function (sum, size) {
        return sum + Number(size.qty || 0);
      }, 0) : Number(item.qty || 0);
      let cost;
      if (hasSizes) {
        cost = itemSizes.reduce(function (sum, size) {
          const sizeQty = Number(size.qty || 0);
          const buyPrice = size.buyPrice == null ? item.buyPrice : size.buyPrice;
          return buyPrice == null && sizeQty > 0 ? null :
            sum == null ? null : sum + sizeQty * Number(buyPrice || 0);
        }, 0);
      } else {
        cost = item.buyPrice == null && qty > 0 ? null : qty * Number(item.buyPrice || 0);
      }
      return {
        item: item,
        qty: qty,
        cost: cost,
      };
    }).sort(function (a, b) { return a.qty - b.qty; });
    const total = rows.reduce(function (sum, row) { return sum + Number(row.cost || 0); }, 0);
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Inventory report</h4><h6>Current local stock position</h6></div><a class="btn btn-added" href="productlist.html">Inventory list</a></div>' +
      '<div class="card"><div class="card-body"><h5>Tracked stock value · KES ' +
      esc(total.toLocaleString("en-KE", { minimumFractionDigits: 2 })) + '</h5><div class="table-responsive"><table class="table"><thead><tr><th>Item</th><th>SKU</th><th>Category</th><th>Qty</th><th>Buy price</th><th>Stock cost</th><th>Alert</th></tr></thead><tbody>' +
      rows.map(function (row) {
        return '<tr><td>' + esc(row.item.name) + '</td><td>' + esc(row.item.code) +
          '</td><td>' + esc(row.item.type || "-") + '</td><td>' + row.qty +
          '</td><td>' + (row.item.buyPrice == null ? "Unknown" : "KES " + Number(row.item.buyPrice).toFixed(2)) +
          '</td><td>' + (row.cost == null ? "Unknown" : "KES " + row.cost.toFixed(2)) +
          '</td><td>' + (row.qty <= 0 ? "Out of stock" :
            row.qty <= Number(row.item.minQty || 0) ? "Low stock" : "—") + '</td></tr>';
      }).join("") + '</tbody></table></div></div></div>';
  }

  function activeSuperUsers(users) {
    return users.filter(function (user) {
      return user.role === "super" && user.active !== false;
    });
  }

  async function saveUserAccount(input) {
    if (!currentUser || currentUser.role !== "super") {
      throw new Error("Only a super user can manage accounts.");
    }
    if (!input || typeof input !== "object") {
      throw new Error("Enter account details before saving.");
    }
    await initializeUserAccounts();
    const username = String(input.username || "").trim().toLowerCase();
    const editingUsername = String(input.editingUsername || "").trim().toLowerCase();
    const existing = editingUsername
      ? userAccounts.find(function (user) { return user.username === editingUsername; })
      : null;
    if (editingUsername && !existing) throw new Error("The selected account no longer exists.");
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
      throw new Error("Username must be 3–32 characters using letters, numbers, dots, dashes, or underscores.");
    }
    if (existing && username !== existing.username) {
      throw new Error("Usernames cannot be changed after an account is created.");
    }
    if (!existing && userAccounts.some(function (user) {
      return user.username === username;
    })) {
      throw new Error("That username is already in use.");
    }
    const name = String(input.name || "").trim();
    if (name.length < 2 || name.length > 80) {
      throw new Error("Enter a name between 2 and 80 characters.");
    }
    const role = String(input.role || "");
    if (!ROLE_TABS[role]) throw new Error("Choose a valid user role.");
    const active = input.active == null
      ? !existing || existing.active !== false
      : input.active === true;
    const pin = String(input.pin || "").trim();
    if ((!existing || pin) && !/^\d{4,8}$/.test(pin)) {
      throw new Error("PIN must contain 4–8 digits.");
    }
    if (existing && existing.username === currentUser.username &&
      (!active || role !== "super")) {
      throw new Error("You cannot deactivate or demote your own super account.");
    }
    const pinHash = pin ? await hashPin(pin) : existing.pinHash;
    const now = new Date().toISOString();
    const record = {
      id: username,
      username: username,
      name: name,
      role: role,
      tabs: ROLE_TABS[role].slice(),
      pinHash: pinHash,
      active: active,
      isDefault: existing ? existing.isDefault === true : false,
      createdAt: existing ? existing.createdAt : now,
      createdBy: existing ? existing.createdBy : currentUser.username,
      updatedAt: now,
      updatedBy: currentUser.username,
    };

    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const actor = stores.get("users", currentUser.username);
      if (!actor || actor.active === false || actor.role !== "super") {
        throw new Error("Only an active super user can manage accounts.");
      }
      const current = stores.get("users", username);
      if (existing && !current) throw new Error("The selected account no longer exists.");
      if (!existing && current) throw new Error("That username is already in use.");
      const accounts = stores.getAll("users").filter(function (user) {
        return user.username !== username;
      }).concat(record);
      if (!activeSuperUsers(accounts).length) {
        throw new Error("At least one active super user must remain.");
      }
      if (existing) stores.put("users", record);
      else stores.add("users", record);
    });
    userAccounts = await global.MaliMaliSQLite.getAll("users");
    const saved = userAccounts.find(function (user) {
      return user.username === username;
    });
    if (currentUser.username === username) currentUser = saved;
    return publicUserAccount(saved);
  }

  async function setUserActive(username, active) {
    if (!currentUser || currentUser.role !== "super") {
      throw new Error("Only a super user can manage accounts.");
    }
    await initializeUserAccounts();
    const normalizedUsername = String(username || "").trim().toLowerCase();
    const existing = userAccounts.find(function (user) {
      return user.username === normalizedUsername;
    });
    if (!existing) throw new Error("The selected account no longer exists.");
    if (existing.username === currentUser.username && active !== true) {
      throw new Error("You cannot deactivate your own account.");
    }

    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const actor = stores.get("users", currentUser.username);
      if (!actor || actor.active === false || actor.role !== "super") {
        throw new Error("Only an active super user can manage accounts.");
      }
      const account = stores.get("users", normalizedUsername);
      if (!account) throw new Error("The selected account no longer exists.");
      account.active = active === true;
      account.updatedAt = new Date().toISOString();
      account.updatedBy = currentUser.username;
      const accounts = stores.getAll("users").filter(function (user) {
        return user.username !== normalizedUsername;
      }).concat(account);
      if (!activeSuperUsers(accounts).length) {
        throw new Error("At least one active super user must remain.");
      }
      stores.put("users", account);
    });
    userAccounts = await global.MaliMaliSQLite.getAll("users");
    return userAccounts.find(function (user) {
      return user.username === normalizedUsername;
    }).active !== false;
  }

  async function renderUsers() {
    if (!currentUser || currentUser.role !== "super") {
      throw new Error("Only a super user can manage accounts.");
    }
    await initializeUserAccounts();
    const users = userAccounts.slice().sort(function (a, b) {
      return a.username.localeCompare(b.username);
    });
    const content = document.querySelector(".page-wrapper .content");
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Users & roles</h4><h6>Manage local shop accounts</h6></div><a class="btn btn-outline-secondary" href="index.html?view=settings">Settings</a></div>' +
      '<div class="alert alert-info">Accounts are stored only in this browser and environment. They are not synchronized or included in business-data backups.</div>' +
      '<div class="card"><div class="card-body"><h5 id="malimali-user-form-title">Create user</h5>' +
      '<form id="malimali-user-form"><div class="row"><div class="col-md-4 form-group"><label for="malimali-user-username">Username</label><input id="malimali-user-username" class="form-control" autocomplete="off" maxlength="32" required></div>' +
      '<div class="col-md-4 form-group"><label for="malimali-user-name">Name</label><input id="malimali-user-name" class="form-control" maxlength="80" required></div>' +
      '<div class="col-md-4 form-group"><label for="malimali-user-role">Role</label><select id="malimali-user-role" class="form-control"><option value="clerk">Clerk</option><option value="user">User</option><option value="super">Super</option></select></div>' +
      '<div class="col-md-4 form-group"><label for="malimali-user-pin">PIN</label><input id="malimali-user-pin" class="form-control" type="password" inputmode="numeric" autocomplete="new-password" minlength="4" maxlength="8" pattern="[0-9]{4,8}" required><small id="malimali-user-pin-help">Use 4–8 digits. The PIN is stored as a hash.</small></div>' +
      '<div class="col-md-4 form-group d-flex align-items-center"><label class="form-check-label"><input id="malimali-user-active" class="form-check-input me-2" type="checkbox" checked>Active account</label></div></div>' +
      '<p id="malimali-user-error" class="text-danger" hidden></p><button id="malimali-user-save" class="btn btn-primary" type="submit">Create user</button> <button id="malimali-user-cancel" class="btn btn-outline-secondary" type="button" hidden>Cancel edit</button></form></div></div>' +
      '<div class="card"><div class="card-body"><div class="table-responsive"><table class="table"><thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Access</th><th>Status</th><th>Actions</th></tr></thead><tbody>' +
      users.map(function (user) {
        return "<tr><td>" + esc(user.username) + "</td><td>" + esc(user.name) +
          "</td><td>" + esc(user.role) + "</td><td>" + esc(user.tabs.join(", ")) +
          "</td><td>" + (user.active === false ? "Inactive" : "Active") +
          '</td><td><button class="btn btn-sm btn-outline-primary me-1" data-user-edit="' +
          esc(user.username) + '">Edit</button><button class="btn btn-sm btn-outline-secondary" data-user-toggle="' +
          esc(user.username) + '" data-active="' + (user.active !== false) + '"' +
          (user.username === currentUser.username && user.active !== false ? " disabled" : "") + ">" +
          (user.active === false ? "Activate" : "Deactivate") + "</button></td></tr>";
      }).join("") + '</tbody></table></div></div></div>';

    const form = document.getElementById("malimali-user-form");
    const usernameInput = document.getElementById("malimali-user-username");
    const nameInput = document.getElementById("malimali-user-name");
    const roleInput = document.getElementById("malimali-user-role");
    const pinInput = document.getElementById("malimali-user-pin");
    const activeInput = document.getElementById("malimali-user-active");
    const saveButton = document.getElementById("malimali-user-save");
    const cancelButton = document.getElementById("malimali-user-cancel");
    const errorTarget = document.getElementById("malimali-user-error");
    function resetUserForm() {
      form.reset();
      form.dataset.editingUsername = "";
      usernameInput.disabled = false;
      pinInput.required = true;
      saveButton.textContent = "Create user";
      document.getElementById("malimali-user-form-title").textContent = "Create user";
      cancelButton.hidden = true;
      errorTarget.hidden = true;
    }
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      errorTarget.hidden = true;
      saveButton.disabled = true;
      try {
        const saved = await saveUserAccount({
          username: usernameInput.value,
          editingUsername: form.dataset.editingUsername,
          name: nameInput.value,
          role: roleInput.value,
          pin: pinInput.value,
          active: activeInput.checked,
        });
        notify("Account " + saved.username + " saved on this device.", "success");
        if (saved.username === currentUser.username) {
          global.location.reload();
          return;
        }
        await renderUsers();
      } catch (error) {
        errorTarget.textContent = error.message || "Account could not be saved.";
        errorTarget.hidden = false;
      } finally {
        saveButton.disabled = false;
      }
    });
    content.querySelectorAll("[data-user-edit]").forEach(function (button) {
      button.addEventListener("click", function () {
        const user = userAccounts.find(function (entry) {
          return entry.username === button.dataset.userEdit;
        });
        if (!user) return;
        form.dataset.editingUsername = user.username;
        usernameInput.value = user.username;
        usernameInput.disabled = true;
        nameInput.value = user.name;
        roleInput.value = user.role;
        pinInput.value = "";
        pinInput.required = false;
        activeInput.checked = user.active !== false;
        saveButton.textContent = "Save changes";
        document.getElementById("malimali-user-form-title").textContent = "Edit " + user.username;
        cancelButton.hidden = false;
        errorTarget.hidden = true;
        nameInput.focus();
      });
    });
    content.querySelectorAll("[data-user-toggle]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const nextActive = button.dataset.active !== "true";
        if (!nextActive && !global.confirm(
          "Deactivate " + button.dataset.userToggle + "? Their account can be reactivated later.",
        )) return;
        button.disabled = true;
        try {
          await setUserActive(button.dataset.userToggle, nextActive);
          notify("Account status updated.", "success");
          await renderUsers();
        } catch (error) {
          notify(error.message || "Account status could not be changed.", "danger");
          button.disabled = false;
        }
      });
    });
    cancelButton.addEventListener("click", resetUserForm);
  }

  async function renderSettings() {
    const content = document.querySelector(".page-wrapper .content");
    const details = await global.MaliMaliSQLite.initialize();
    const stores = global.MaliMaliSQLite.legacyStores;
    const counts = await global.MaliMaliSQLite.readStores(stores);
    const syncStatus = global.MaliMaliSync
      ? await global.MaliMaliSync.getStatus() : null;
    const isLocalHost = ["localhost", "127.0.0.1", ""].includes(global.location.hostname);
    const environmentControls = isLocalHost && currentUser.role === "super"
      ? '<div class="form-group mt-3"><label for="malimali-sync-environment">Sync environment</label><div class="d-flex gap-2"><select id="malimali-sync-environment" class="form-control"><option value="development">Development · local only</option><option value="production">Production · live Firestore</option></select><button id="malimali-save-sync-environment" class="btn btn-outline-primary">Switch environment</button></div><small>Each environment uses a separate SQLite database on this device.</small></div>'
      : "";
    const syncMessage = syncStatus
      ? syncStatus.state === "error"
        ? syncStatus.message + (syncStatus.lastError ? " " + syncStatus.lastError : "")
        : syncStatus.enabled
          ? syncStatus.firstSync && syncStatus.firstSync.status === "completed"
            ? syncStatus.message : "First Sync is required before automatic sync can start."
          : "Development uses local storage only. Cloud sync is disabled."
      : "Synchronization module is loading.";
    const validationReport = syncStatus && syncStatus.validationReport;
    const validationMessage = !validationReport
      ? "Consistency checks have not run yet."
      : validationReport.errors && validationReport.errors.length
        ? "Needs attention: " + validationReport.errors.join("; ")
        : "Relationship checks passed. Stock-ledger drift: " +
          Number(validationReport.stockLedger && validationReport.stockLedger.driftCount || 0) +
          "; not comparable: " +
          Number(validationReport.stockLedger && validationReport.stockLedger.notComparable || 0) + ".";
    const conflicts = syncStatus && Array.isArray(syncStatus.conflicts)
      ? syncStatus.conflicts : [];
    const conflictRows = conflicts.length
      ? conflicts.map(function (conflict) {
        return "<tr><td>" + esc(conflict.collection) + "</td><td>" +
          esc(conflict.recordKey) + "</td><td>" + esc(conflict.operation) +
          "</td><td>" + esc(conflict.failedAt || "Unknown") + "</td><td>" +
          esc(conflict.error || "") + '</td><td>' +
          '<button class="btn btn-sm btn-outline-primary me-1" data-sync-conflict-restore="' +
          esc(conflict.id) + '"' + (conflict.canRestoreLocal ? "" : " disabled") +
          '>Restore local</button><button class="btn btn-sm btn-outline-secondary" data-sync-conflict-dismiss="' +
          esc(conflict.id) + '">Dismiss</button></td></tr>';
      }).join("")
      : '<tr><td colspan="6">No unresolved sync conflicts.</td></tr>';
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Application settings</h4><h6>Local storage and data backup</h6></div><a class="btn btn-outline-primary" href="index.html?view=users">Manage users</a></div>' +
      '<div class="alert alert-info">SQLite is the active local system of record. Local changes are saved offline and queued for synchronization.</div>' +
      '<div class="card"><div class="card-body"><h5>Cloud synchronization</h5><p id="malimali-sync-status" role="status">' + esc(syncMessage) +
      '</p><p id="malimali-sync-counts">Pending: ' + (syncStatus ? syncStatus.pendingCount : "—") +
      ' · Retry waiting: ' + (syncStatus ? syncStatus.retryCount : "—") +
      ' · Dead letters: ' + (syncStatus ? syncStatus.deadLetterCount : "—") +
      (syncStatus && syncStatus.lastSuccessAt ? ' · Last success: ' + esc(syncStatus.lastSuccessAt) : "") +
      '</p><p id="malimali-sync-validation">Data consistency: ' + esc(validationMessage) +
      '</p><h6>Conflict review</h6><p>Restore local queues the archived local upsert again. Dismiss keeps the current local record and clears this review entry.</p>' +
      '<div class="table-responsive"><table class="table"><thead><tr><th>Collection</th><th>Record</th><th>Operation</th><th>Archived</th><th>Reason</th><th>Actions</th></tr></thead><tbody>' +
      conflictRows + '</tbody></table></div>' +
      '<div id="malimali-sync-error" class="alert alert-danger" hidden></div>' +
      '<button id="malimali-start-sync" class="btn btn-primary me-2"' +
      (!syncStatus || !syncStatus.enabled ? " disabled" : "") + '>' +
      (syncStatus && syncStatus.firstSync && syncStatus.firstSync.status === "completed"
        ? "Sync now" : "Start First Sync") + '</button>' +
      '<button id="malimali-full-sync" class="btn btn-outline-primary"' +
      (!syncStatus || !syncStatus.enabled ||
        !(syncStatus.firstSync && syncStatus.firstSync.status === "completed")
        ? " disabled" : "") + '>Full recovery sync</button>' +
      environmentControls + '</div></div>' +
      '<div class="card"><div class="card-body"><h5>Device data</h5><p>Environment: ' + esc(details.environment) +
      '<br>SQLite file: ' + esc(details.databaseFile) + '<br>Authenticated user: ' +
      esc(currentUser.username) + " (" + esc(currentUser.role) + ')</p><button id="malimali-export-backup" class="btn btn-primary">Download local data backup</button></div></div>' +
      '<div class="card"><div class="card-body"><h5>Stored record counts</h5><div class="table-responsive"><table class="table"><thead><tr><th>Data</th><th>Records</th></tr></thead><tbody>' +
      Object.keys(counts).map(function (storeName) {
        return "<tr><td>" + esc(storeName) + "</td><td>" + counts[storeName].length + "</td></tr>";
      }).join("") + '</tbody></table></div></div></div>';
    document.getElementById("malimali-export-backup").addEventListener("click", function () {
      const backup = {
        formatVersion: 1,
        exportedAt: new Date().toISOString(),
        environment: details.environment,
        stores: counts,
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], {
        type: "application/json",
      }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "malimali-local-backup-" + localDate() + ".json";
      link.click();
      global.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
    const environmentSelect = document.getElementById("malimali-sync-environment");
    if (environmentSelect) environmentSelect.value = details.environment;
    const syncButton = document.getElementById("malimali-start-sync");
    if (syncButton && global.MaliMaliSync) {
      syncButton.addEventListener("click", async function () {
        const status = await global.MaliMaliSync.getStatus();
        const firstSyncRequired = !status.firstSync || status.firstSync.status !== "completed";
        const message = firstSyncRequired
          ? "First Sync reads cloud data, merges it with this environment's local database, and uploads local records. Cloud data is not deleted. Continue?"
          : "Synchronize queued local changes with Firestore now?";
        if (!global.confirm(message)) return;
        syncButton.disabled = true;
        try {
          if (firstSyncRequired) await global.MaliMaliSync.startFirstSync();
          else await global.MaliMaliSync.syncNow();
        } catch (error) {
          const errorTarget = document.getElementById("malimali-sync-error");
          errorTarget.textContent = error.message || "Synchronization failed.";
          errorTarget.hidden = false;
          notify(error.message || "Synchronization failed.", "danger");
        } finally {
          syncButton.disabled = false;
          await renderSettings();
        }
      });
    }
    const fullSyncButton = document.getElementById("malimali-full-sync");
    if (fullSyncButton && global.MaliMaliSync) {
      fullSyncButton.addEventListener("click", async function () {
        if (!global.confirm("Read all supported Firestore collections to recover missing local changes? This may use additional reads.")) return;
        fullSyncButton.disabled = true;
        try {
          await global.MaliMaliSync.syncNow({ fullPull: true });
        } catch (error) {
          const errorTarget = document.getElementById("malimali-sync-error");
          errorTarget.textContent = error.message || "Full sync failed.";
          errorTarget.hidden = false;
          notify(error.message || "Full sync failed.", "danger");
        } finally {
          fullSyncButton.disabled = false;
          await renderSettings();
        }
      });
    }
    content.querySelectorAll("[data-sync-conflict-restore]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const conflict = conflicts.find(function (entry) {
          return String(entry.id) === button.dataset.syncConflictRestore;
        });
        if (!conflict || !conflict.canRestoreLocal) return;
        if (!global.confirm(
          "Restore the archived local upsert for " + conflict.collection + "/" +
          conflict.recordKey + "? It will replace the current local record and be queued for sync.",
        )) return;
        button.disabled = true;
        try {
          await global.MaliMaliSync.resolveConflict(conflict.id, "restore-local");
          notify("Archived local version restored and queued for synchronization.", "success");
          await renderSettings();
        } catch (error) {
          notify(error.message || "Conflict could not be restored.", "danger");
          button.disabled = false;
        }
      });
    });
    content.querySelectorAll("[data-sync-conflict-dismiss]").forEach(function (button) {
      button.addEventListener("click", async function () {
        const conflict = conflicts.find(function (entry) {
          return String(entry.id) === button.dataset.syncConflictDismiss;
        });
        if (!conflict) return;
        if (!global.confirm(
          "Dismiss this conflict review? The current local record will be kept.",
        )) return;
        button.disabled = true;
        try {
          await global.MaliMaliSync.resolveConflict(conflict.id, "dismiss");
          notify("Conflict review dismissed; current local data was kept.", "success");
          await renderSettings();
        } catch (error) {
          notify(error.message || "Conflict could not be dismissed.", "danger");
          button.disabled = false;
        }
      });
    });
    const switchEnvironment = document.getElementById("malimali-save-sync-environment");
    if (switchEnvironment) {
      switchEnvironment.addEventListener("click", function () {
        const target = environmentSelect.value;
        if (target === details.environment) return;
        const warning = target === "production"
          ? "This switches to a separate local database and the LIVE production Firestore collections. Verify the shop account and environment before continuing."
          : "This switches to the development-only local database. No cloud data will be accessed.";
        if (!global.confirm(warning)) return;
        global.localStorage.setItem("mg_firebase_env", target);
        global.location.reload();
      });
    }
  }

  let syncIntegrationPromise = null;
  function loadSyncIntegration() {
    if (global.MaliMaliSync) return Promise.resolve(global.MaliMaliSync);
    if (syncIntegrationPromise) return syncIntegrationPromise;
    syncIntegrationPromise = new Promise(function (resolve, reject) {
      const script = document.createElement("script");
      script.src = new URL("malimali-sync.js", document.baseURI).toString();
      script.async = true;
      script.onload = function () {
        if (global.MaliMaliSync) resolve(global.MaliMaliSync);
        else reject(new Error("Synchronization module did not initialize."));
      };
      script.onerror = function () {
        reject(new Error("Synchronization module could not be loaded."));
      };
      document.head.appendChild(script);
    });
    return syncIntegrationPromise;
  }

  function renderUnavailablePage() {
    const content = document.querySelector(".page-wrapper .content");
    const source = new URLSearchParams(global.location.search).get("source") || "unknown";
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Template page not migrated</h4><h6>' +
      esc(source) + '</h6></div></div><div class="alert alert-warning">This Dreams POS demo page does not have a corresponding business workflow in the current MaliMali app. No demo records are shown or saved here.</div>' +
      '<a class="btn btn-primary me-2" href="index.html">Dashboard</a><a class="btn btn-primary me-2" href="productlist.html">Inventory</a><a class="btn btn-primary" href="pos.html">Point of Sale</a>';
  }

  function allocateSalePayments(sales, tenders) {
    const lineCents = sales.map(function (sale) {
      return Math.round(Number(sale.revenue) * 100);
    });
    const tenderCents = tenders.map(function (tender) {
      return Math.round(Number(tender.amount) * 100);
    });
    const totalCents = lineCents.reduce(function (sum, cents) { return sum + cents; }, 0);
    if (tenderCents.reduce(function (sum, cents) { return sum + cents; }, 0) !== totalCents) {
      throw new Error("Payment amounts do not match the sale total.");
    }
    if (!totalCents) throw new Error("Sale total must be greater than zero.");
    const allocations = sales.map(function () {
      return tenders.map(function () { return 0; });
    });
    for (let row = 0; row < sales.length - 1; row += 1) {
      let assigned = 0;
      for (let column = 0; column < tenders.length - 1; column += 1) {
        const cents = Math.floor(lineCents[row] * tenderCents[column] / totalCents);
        allocations[row][column] = cents;
        assigned += cents;
      }
      allocations[row][tenders.length - 1] = lineCents[row] - assigned;
    }
    for (let column = 0; column < tenders.length; column += 1) {
      let assigned = 0;
      for (let row = 0; row < sales.length - 1; row += 1) {
        assigned += allocations[row][column];
      }
      allocations[sales.length - 1][column] = tenderCents[column] - assigned;
    }
    sales.forEach(function (sale, row) {
      sale.paymentBreakdown = tenders.map(function (tender, column) {
        return { method: tender.method, amount: allocations[row][column] / 100 };
      }).filter(function (entry) { return entry.amount > 0; });
    });
  }

  function rescalePaymentBreakdown(breakdown, totalCents, fallbackMethod) {
    const entries = Array.isArray(breakdown) ? breakdown.filter(function (entry) {
      return Number(entry.amount) > 0;
    }) : [];
    if (!entries.length) {
      return [{ method: fallbackMethod || "cash", amount: totalCents / 100 }];
    }
    const originalTotal = entries.reduce(function (sum, entry) {
      return sum + Math.round(Number(entry.amount) * 100);
    }, 0);
    if (!originalTotal) return [{ method: fallbackMethod || "cash", amount: totalCents / 100 }];
    let assigned = 0;
    return entries.map(function (entry, index) {
      const cents = index === entries.length - 1
        ? totalCents - assigned
        : Math.floor(totalCents * Math.round(Number(entry.amount) * 100) / originalTotal);
      assigned += cents;
      return { method: entry.method, amount: cents / 100 };
    }).filter(function (entry) { return entry.amount > 0; });
  }

  function saleQuantity(value) {
    const quantity = Number(value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999999) {
      throw new Error("Quantity must be a whole number from 1 to 999,999.");
    }
    return quantity;
  }

  function saleBusinessDate(sale) {
    return sale.businessDate || sale.business_date || String(sale.date || "").slice(0, 10);
  }

  function assertSalePermission() {
    if (currentUser && !["super", "user"].includes(currentUser.role)) {
      throw new Error("A manager must approve this sale change.");
    }
  }

  function findSaleSize(stores, item, sale) {
    const sizes = inventoryStockRows(stores, item);
    const byId = sale.sizeId == null ? null : sizes.find(function (size) {
      return String(size.id) === String(sale.sizeId);
    });
    if (byId) return byId;
    const label = sale.size != null ? sale.size
      : sale.itemSize != null ? sale.itemSize : sale.sizeGroup;
    return label == null ? null : sizes.find(function (size) {
      return String(size.sizeGroup != null ? size.sizeGroup : size.size) === String(label);
    });
  }

  function updateSaleStock(stores, item, sale, delta, reason, reference, actor, date) {
    if (!item || inventoryFlag(item.isRecord) || inventoryFlag(sale.isRecord) || !delta) return;
    const hasSizes = inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants);
    if (hasSizes) {
      const size = findSaleSize(stores, item, sale);
      if (!size) {
        throw new Error("The original size or variant could not be found.");
      }
      sale.sizeId = size.id;
      sale.size = size.sizeGroup != null ? size.sizeGroup : size.size;
      const nextQty = Number(size.qty || 0) + delta;
      if (nextQty < 0) throw new Error("Not enough stock for the increased sale quantity.");
      size.qty = nextQty;
      size.qtyCache = nextQty;
      size.updatedAt = date;
      stores.put("shoe_sizes", size);
      item.qty = inventoryStockRows(stores, item).reduce(function (sum, row) {
        return sum + Number(row.qty || 0);
      }, 0);
    } else {
      const nextQty = Number(item.qty || 0) + delta;
      if (nextQty < 0) throw new Error("Not enough stock for the increased sale quantity.");
      item.qty = nextQty;
    }
    item.qtyCache = Number(item.qty || 0);
    item.updatedAt = date;
    stores.put("items", item);
    inventoryMove(stores, item.id, hasSizes ? sale.sizeId : null, delta,
      reason, reference, actor, date);
  }

  function recalculateSaleAccount(stores, customerId, now) {
    if (!customerId) return;
    updateCustomerSummary(stores, customerId, now);
  }

  function updateOffStockRestockMonitor(stores, sale, remainingQty, now, cancelled) {
    if (!sale.offStockSale) return;
    stores.getAll("restock_monitor").filter(function (entry) {
      return String(entry.saleId) === String(sale.id);
    }).forEach(function (entry) {
      entry.qty = Math.max(0, remainingQty);
      entry.estimatedCost = sale.buyPrice == null
        ? null : Number(sale.buyPrice) * entry.qty;
      entry.updatedAt = now;
      if (cancelled) entry.status = "cancelled";
      stores.put("restock_monitor", entry);
    });
  }

  async function editSale(saleId, input) {
    assertSalePermission();
    const quantity = saleQuantity(input.quantity);
    const price = Number(input.unitPrice);
    if (!Number.isFinite(price) || price <= 0 || price > 999999999) {
      throw new Error("Unit price must be greater than zero.");
    }
    const unitPrice = Math.round(price * 100) / 100;
    const now = new Date().toISOString();
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const sale = stores.get("sales", Number(saleId));
      if (!sale || sale.voided || sale.returnOfSaleId != null) {
        throw new Error("Sale not found or cannot be edited.");
      }
      const businessDate = saleBusinessDate(sale);
      const day = stores.getAll("business_days").find(function (entry) {
        return entry.businessDate === businessDate;
      });
      if (!day || day.status !== "OPEN" || businessDate !== localDate()) {
        throw new Error("Sales can only be edited while their business day is open.");
      }
      const returnedQty = Number(sale.returnedQty || 0);
      if (quantity < returnedQty) {
        throw new Error("Quantity cannot be less than the quantity already returned.");
      }
      const item = sale.itemId == null ? null : stores.get("items", sale.itemId);
      const hasSizes = item && (inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants));
      const size = hasSizes ? findSaleSize(stores, item, sale) : null;
      if (hasSizes && !size) {
        throw new Error("The original size or variant could not be found.");
      }
      if (size) {
        sale.sizeId = size.id;
        sale.size = size.sizeGroup != null ? size.sizeGroup : size.size;
      }
      const rawCost = sale.buyPrice != null ? sale.buyPrice
        : size && size.buyPrice != null ? size.buyPrice
          : item && item.buyPrice != null ? item.buyPrice : null;
      const cost = rawCost == null ? null : Number(rawCost);
      if (cost != null && Number.isFinite(cost) && unitPrice <= cost) {
        throw new Error("Unit price must be greater than the buy price.");
      }
      const minimumPriceValue = size && size.sellPriceMin != null
        ? Number(size.sellPriceMin) : item && item.sellPriceMin != null
          ? Number(item.sellPriceMin) : 0;
      if (minimumPriceValue > 0 && unitPrice < minimumPriceValue) {
        throw new Error("Unit price is below the item's minimum sale price.");
      }
      const oldQty = saleQuantity(sale.qty);
      const stockDelta = oldQty - quantity;
      updateSaleStock(stores, item, sale, stockDelta, "sale_edit",
        "sale:" + sale.id, currentUser ? currentUser.username : "system", now);
      const revenueCents = Math.round(quantity * unitPrice * 100);
      if (!Number.isSafeInteger(revenueCents) || revenueCents <= 0) {
        throw new Error("Sale total is too large to record.");
      }
      sale.qty = quantity;
      sale.buyPrice = Number.isFinite(cost) ? cost : null;
      sale.priceUsed = unitPrice;
      sale.revenue = revenueCents / 100;
      sale.profit = Number.isFinite(cost)
        ? Math.round((revenueCents - quantity * cost * 100)) / 100 : null;
      sale.paymentBreakdown = rescalePaymentBreakdown(
        sale.paymentBreakdown, revenueCents, sale.paymentMethod,
      );
      sale.updatedAt = now;
      sale.updatedBy = currentUser ? currentUser.username : "system";
      stores.put("sales", sale);
      updateOffStockRestockMonitor(
        stores, sale, quantity - returnedQty, now, false,
      );
      if (sale.customerTxnId != null) {
        const transaction = stores.get("customer_txns", sale.customerTxnId);
        if (!transaction || transaction.voided) {
          throw new Error("Linked customer account entry was not found.");
        }
        transaction.qty = quantity;
        transaction.unitPrice = unitPrice;
        transaction.totalValue = revenueCents / 100;
        transaction.amount = revenueCents / 100;
        transaction.itemName = sale.itemName;
        transaction.date = businessDate;
        transaction.updatedAt = now;
        transaction.updatedBy = sale.updatedBy;
        stores.put("customer_txns", transaction);
        recalculateSaleAccount(stores, sale.customerId, now);
      }
      return sale;
    });
  }

  async function returnSale(saleId, input) {
    assertSalePermission();
    const quantity = saleQuantity(input.quantity);
    const refundPriceValue = Number(input.unitPrice);
    if (!Number.isFinite(refundPriceValue) || refundPriceValue <= 0) {
      throw new Error("Refund unit price must be greater than zero.");
    }
    const refundPrice = Math.round(refundPriceValue * 100) / 100;
    const method = String(input.paymentMethod || "cash");
    if (!["cash", "mpesa", "till", "credit"].includes(method)) {
      throw new Error("Choose a valid refund method.");
    }
    const now = new Date().toISOString();
    const businessDate = localDate();
    return global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const sale = stores.get("sales", Number(saleId));
      if (!sale || sale.voided || sale.returnOfSaleId != null) {
        throw new Error("Sale not found or cannot be returned.");
      }
      const day = stores.getAll("business_days").find(function (entry) {
        return entry.businessDate === businessDate;
      });
      if (!day || day.status !== "OPEN" || saleBusinessDate(sale) !== businessDate) {
        throw new Error("Returns can only be recorded for sales from the open business day.");
      }
      if (method === "credit" && !sale.customerId) {
        throw new Error("A credit refund requires a customer account linked to the sale.");
      }
      if (refundPrice > Number(sale.priceUsed) + 0.000001) {
        throw new Error("Refund price cannot exceed the original sale price.");
      }
      const remaining = saleQuantity(sale.qty) - Number(sale.returnedQty || 0);
      if (quantity > remaining) throw new Error("Return quantity exceeds the unreturned sale quantity.");
      const totalCents = Math.round(quantity * refundPrice * 100);
      if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
        throw new Error("Refund total is too large to record.");
      }
      const item = sale.itemId == null ? null : stores.get("items", sale.itemId);
      updateSaleStock(stores, item, sale, quantity, "sale_return",
        "sale:" + sale.id, currentUser ? currentUser.username : "system", now);
      const cost = sale.buyPrice == null ? null : Number(sale.buyPrice);
      const returned = {
        id: null,
        itemId: sale.itemId,
        itemCode: sale.itemCode,
        itemName: sale.itemName,
        sizeId: sale.sizeId,
        size: sale.size,
        qty: -quantity,
        priceUsed: refundPrice,
        buyPrice: Number.isFinite(cost) ? cost : null,
        revenue: -totalCents / 100,
        profit: Number.isFinite(cost)
          ? Math.round((quantity * (cost - refundPrice)) * 100) / 100 : null,
        businessDate: businessDate,
        date: now,
        soldBy: currentUser ? currentUser.username : "system",
        paymentMethod: method,
        paymentBreakdown: [{ method: method, amount: -totalCents / 100 }],
        isRecord: sale.isRecord === true || sale.isRecord === 1 || sale.isRecord === "true",
        returnOfSaleId: sale.id,
        returnedQty: quantity,
        customerId: sale.customerId || null,
        note: String(input.note || "").trim(),
      };
      const returnId = stores.add("sales", returned);
      returned.id = returnId;
      sale.returnedQty = Number(sale.returnedQty || 0) + quantity;
      sale.updatedAt = now;
      stores.put("sales", sale);
      updateOffStockRestockMonitor(
        stores, sale, Number(sale.qty || 0) - sale.returnedQty, now, false,
      );
      if (sale.customerId) {
        const customer = stores.getAll("customers").find(function (entry) {
          return String(entry.customerId || entry.id) === String(sale.customerId);
        });
        if (!customer) throw new Error("Linked customer account was not found.");
        stores.add("customer_txns", {
          id: null,
          customerId: String(customer.customerId || customer.id),
          customerName: customer.name || "",
          type: "return",
          itemName: sale.itemName,
          qty: quantity,
          unitPrice: refundPrice,
          totalValue: totalCents / 100,
          amount: -totalCents / 100,
          paymentMethod: method,
          date: businessDate,
          note: "Return for sale " + sale.id,
          sourceSaleId: sale.id,
          sourceSalesReturnId: returnId,
          createdAt: now,
          createdBy: currentUser ? currentUser.username : "system",
        });
        recalculateSaleAccount(stores, sale.customerId, now);
      }
      return returned;
    });
  }

  async function renderSalesHistory() {
    const table = document.querySelector(".datanew");
    const body = table && table.querySelector("tbody");
    if (!table || !body) return;
    table.classList.remove("datanew");
    const sales = (await global.MaliMaliSQLite.getAll("sales"))
      .sort(function (a, b) { return String(b.date || "").localeCompare(String(a.date || "")); });
    body.innerHTML = sales.map(function (sale) {
      const total = Number(sale.revenue != null ? sale.revenue :
        Number(sale.qty || 0) * Number(sale.priceUsed || 0));
      const date = String(sale.date || sale.businessDate || "").slice(0, 10);
      const isReturn = sale.returnOfSaleId != null;
      const locked = sale.voided || isReturn;
      return '<tr data-sale-id="' + esc(sale.id) + '"><td>' + esc(sale.id) +
        '</td><td>' + esc(date) + '</td><td>' + esc(sale.itemName) + '</td><td>' +
        esc(sale.itemCode || "-") + '</td><td>' + esc(isReturn
          ? "Return for #" + sale.returnOfSaleId
          : sale.voided ? "Voided" : "Completed") +
        '</td><td>' + esc(sale.paymentMethod || "cash") + '</td><td>KES ' +
        esc(total.toFixed(2)) + '</td><td>KES ' +
        esc(Number(sale.profit || 0).toFixed(2)) + '</td><td>KES 0.00</td><td>' +
        esc(sale.soldBy || "-") + '</td><td>' +
        (!locked ? '<button class="btn btn-sm btn-outline-primary" data-edit-sale="' +
          esc(sale.id) + '">Edit</button> <button class="btn btn-sm btn-outline-warning" data-return-sale="' +
          esc(sale.id) + '">Return</button> ' : "") +
        (!locked ? '<button class="btn btn-sm btn-outline-danger" data-void-sale="' +
          esc(sale.id) + '">Void</button>' : "") + '</td></tr>';
    }).join("");
    table.onclick = function (event) {
      const editButton = event.target.closest("[data-edit-sale]");
      if (editButton) {
        const sale = sales.find(function (entry) {
          return String(entry.id) === editButton.dataset.editSale;
        });
        if (!sale) return;
        const quantity = global.prompt("Quantity", String(sale.qty));
        if (quantity == null) return;
        const unitPrice = global.prompt("Unit sale price (KES)", String(sale.priceUsed));
        if (unitPrice == null) return;
        editSale(Number(sale.id), { quantity: quantity, unitPrice: unitPrice })
          .then(function () {
            notify("Sale updated and stock reconciled.", "success");
            renderSalesHistory();
          }).catch(function (error) {
            notify(error.message || "Sale could not be updated.", "danger");
          });
        return;
      }
      const returnButton = event.target.closest("[data-return-sale]");
      if (returnButton) {
        const sale = sales.find(function (entry) {
          return String(entry.id) === returnButton.dataset.returnSale;
        });
        if (!sale) return;
        const remaining = Number(sale.qty || 0) - Number(sale.returnedQty || 0);
        const quantity = global.prompt("Quantity to return (up to " + remaining + ")", "1");
        if (quantity == null) return;
        const unitPrice = global.prompt("Refund unit price (KES)", String(sale.priceUsed));
        if (unitPrice == null) return;
        const paymentMethod = global.prompt(
          "Refund method: cash, mpesa, till, or credit",
          sale.paymentMethod === "credit" ? "credit" : "cash",
        );
        if (paymentMethod == null) return;
        returnSale(Number(sale.id), {
          quantity: quantity,
          unitPrice: unitPrice,
          paymentMethod: paymentMethod.trim().toLowerCase(),
        }).then(function () {
          notify("Return recorded and tracked stock restored.", "success");
          renderSalesHistory();
        }).catch(function (error) {
          notify(error.message || "Return could not be recorded.", "danger");
        });
        return;
      }
      const button = event.target.closest("[data-void-sale]");
      if (!button) return;
      voidSale(Number(button.dataset.voidSale)).catch(function (error) {
        notify(error.message || "Sale could not be voided.", "danger");
      });
    };
  }

  async function voidSale(saleId) {
    assertSalePermission();
    if (global.confirm && !global.confirm("Void this sale and reverse its stock movement?")) return;
    const now = new Date().toISOString();
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const sale = stores.get("sales", saleId);
      if (!sale || sale.voided || sale.returnOfSaleId != null) {
        throw new Error("Sale not found or already voided.");
      }
      const businessDate = saleBusinessDate(sale);
      const day = stores.getAll("business_days").find(function (entry) {
        return entry.businessDate === businessDate;
      });
      if (!day || day.status !== "OPEN" || businessDate !== localDate()) {
        throw new Error("Sales can only be voided while their business day is open.");
      }
      const item = stores.get("items", sale.itemId);
      const remainingQty = Number(sale.qty || 0) - Number(sale.returnedQty || 0);
      if (remainingQty > 0) {
        updateSaleStock(stores, item, sale, remainingQty, "sale_void",
          "sale:" + sale.id, currentUser ? currentUser.username : "system", now);
      }
      const relatedReturns = stores.getAll("sales").filter(function (entry) {
        return String(entry.returnOfSaleId) === String(sale.id);
      });
      relatedReturns.forEach(function (entry) {
        entry.voided = true;
        entry.voidedAt = now;
        stores.put("sales", entry);
      });
      if (sale.customerId) {
        stores.getAll("customer_txns").forEach(function (entry) {
          if (String(entry.sourceSaleId) === String(sale.id) ||
            relatedReturns.some(function (returnEntry) {
              return String(entry.sourceSalesReturnId) === String(returnEntry.id);
            })) {
            entry.voided = true;
            entry.voidedAt = now;
            stores.put("customer_txns", entry);
          }
        });
        recalculateSaleAccount(stores, sale.customerId, now);
      }
      sale.voided = true;
      sale.voidedAt = now;
      sale.voidedBy = currentUser ? currentUser.username : "system";
      stores.put("sales", sale);
      updateOffStockRestockMonitor(stores, sale, 0, now, true);
    });
    notify("Sale voided and tracked stock restored.", "success");
    renderSalesHistory();
  }

  async function checkout() {
    if (saveInProgress || !cart.length) return;
    saveInProgress = true;
    const button = document.getElementById("malimali-checkout");
    button.disabled = true;
    try {
      const businessDate = localDate();
      const paymentMethod = document.getElementById("malimali-payment").value;
      const split = document.getElementById("malimali-split-payment").checked;
      if (paymentMethod === "credit" && split) {
        throw new Error("Customer credit cannot be combined with split payment.");
      }
      const customerId = paymentMethod === "credit"
        ? document.getElementById("malimali-credit-customer").value : "";
      const creditCustomer = customerId ? customerCache.find(function (customer) {
        return String(customer.customerId || customer.id) === String(customerId);
      }) : null;
      if (paymentMethod === "credit" && !creditCustomer) {
        throw new Error("Choose a customer account for this credit sale.");
      }
      const totalCents = cart.reduce(function (sum, line) {
        return sum + Math.round(line.qty * line.price * 100);
      }, 0);
      const paymentBreakdown = split
        ? ["cash", "mpesa", "till"].map(function (method) {
          const amount = Number(document.getElementById("malimali-pay-" + method).value);
          if (!Number.isFinite(amount) || amount < 0) throw new Error("Split payment amounts must be valid and non-negative.");
          return { method: method, amount: Math.round(amount * 100) / 100 };
        }).filter(function (entry) { return entry.amount > 0; })
        : [{ method: paymentMethod, amount: totalCents / 100 }];
      const paidCents = paymentBreakdown.reduce(function (sum, entry) {
        return sum + Math.round(entry.amount * 100);
      }, 0);
      if (paidCents !== totalCents) throw new Error("Split payment amounts must add up exactly to the sale total.");
      const sales = cart.map(function (line) {
        const item = itemCache.find(function (entry) { return entry.id === line.itemId; });
        if (!item) throw new Error("An item in this sale no longer exists.");
        const revenue = Math.round(line.qty * line.price * 100) / 100;
        const size = line.sizeId == null ? null : shoeSizeCache.find(function (record) {
          return String(record.id) === String(line.sizeId);
        });
        const hasSizes = inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants);
        if (hasSizes && !size) throw new Error("A selected size or variant no longer exists.");
        if (size && String(size.itemId) !== String(item.id)) {
          throw new Error("The selected size or variant belongs to another product.");
        }
        const cost = size && size.buyPrice != null ? size.buyPrice : item.buyPrice;
        const knownCost = cost !== null && cost !== undefined && Number.isFinite(Number(cost));
        return {
          id: null,
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name + (line.size == null ? "" : " · " + line.size),
          sizeId: line.sizeId,
          size: line.size,
          qty: line.qty,
          priceUsed: line.price,
          buyPrice: knownCost ? Number(cost) : null,
          revenue: revenue,
          profit: knownCost ? revenue - line.qty * Number(cost) : null,
          businessDate: businessDate,
          date: new Date().toISOString(),
          soldBy: currentUser.username,
          paymentMethod: split ? "split" : paymentMethod,
          paymentBreakdown: [],
          customerId: creditCustomer
            ? String(creditCustomer.customerId || creditCustomer.id) : null,
          isRecord: item.isRecord === true || item.isRecord === 1 || item.isRecord === "true",
        };
      });
      allocateSalePayments(sales, paymentBreakdown);
      await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
        const day = stores.getAll("business_days").find(function (entry) {
          return entry.businessDate === businessDate;
        });
        if (!day || day.status !== "OPEN") {
          throw new Error("Open today's business day before completing a sale.");
        }
        sales.forEach(function (sale) {
          const item = stores.get("items", sale.itemId);
          if (!item) throw new Error("Product not found: " + sale.itemName);
          sale.id = stores.add("sales", sale);
          if (sale.paymentMethod === "credit") {
            const customer = stores.getAll("customers").find(function (entry) {
              return String(entry.customerId || entry.id) === String(sale.customerId);
            });
            if (!customer) throw new Error("Customer account was not found.");
            const valueCents = Math.round(sale.qty * sale.priceUsed * 100);
            const transactionId = stores.add("customer_txns", {
              id: null,
              customerId: String(customer.customerId || customer.id),
              customerName: customer.name || "",
              type: "item",
              itemName: sale.itemName,
              qty: sale.qty,
              unitPrice: sale.priceUsed,
              totalValue: valueCents / 100,
              amount: valueCents / 100,
              paymentMethod: "credit",
              date: businessDate,
              note: "Credit sale " + sale.id,
              sourceSaleId: sale.id,
              createdAt: sale.date,
              createdBy: sale.soldBy,
            });
            sale.customerTxnId = transactionId;
            stores.put("sales", sale);
            updateCustomerSummary(stores, sale.customerId, sale.date);
          }
          const isRecord = item.isRecord === true || item.isRecord === 1 || item.isRecord === "true";
          const hasSizes = inventoryFlag(item.isShoe) || inventoryFlag(item.hasVariants);
          if (!isRecord) {
              let sizeRecord = null;
              if (hasSizes) {
              sizeRecord = stores.get("shoe_sizes", sale.sizeId);
                if (!sizeRecord || String(sizeRecord.itemId) !== String(item.id)) {
                  throw new Error("Selected size or variant was not found.");
                }
              sizeRecord.qty = Number(sizeRecord.qty || 0) - sale.qty;
                sizeRecord.qtyCache = sizeRecord.qty;
              sizeRecord.updatedAt = new Date().toISOString();
              stores.put("shoe_sizes", sizeRecord);
                item.qty = inventoryStockRows(stores, item).reduce(function (sum, size) {
                  return sum + Number(size.qty || 0);
                }, 0);
                item.qtyCache = item.qty;
                item.updatedAt = new Date().toISOString();
                stores.put("items", item);
            } else {
              item.qty = Number(item.qty || 0) - sale.qty;
                item.qtyCache = item.qty;
              item.updatedAt = new Date().toISOString();
              stores.put("items", item);
            }
            stores.add("stock_moves", {
              id: "sale:" + sale.id,
              itemId: String(item.id),
              sizeId: hasSizes ? String(sale.sizeId) : null,
              delta: -sale.qty,
              reason: "sale",
              refId: "sale:" + sale.id,
              actor: currentUser.username,
              source: "template-pos",
              createdAt: sale.date,
            });
          }
        });
      });
      cart = [];
      await global.MaliMaliSQLite.delete("sales_cart_drafts", "active");
      notify("Sale completed and saved offline.", "success");
      await loadPos();
    } catch (error) {
      notify(error.message || "Sale could not be saved.", "danger");
    } finally {
      saveInProgress = false;
      const checkoutButton = document.getElementById("malimali-checkout");
      if (checkoutButton) checkoutButton.disabled = false;
    }
  }

  function defaultViewForUser(user) {
    return user.tabs.includes("dash") ? "dashboard" :
      user.tabs.includes("sell") ? "sell" : "inventory";
  }

  function renderSignIn() {
    document.body.classList.add("mali-auth-view");
    document.title = "Sign in - Mandela General Stores";
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    content.innerHTML = '<div class="row justify-content-center"><div class="col-12 col-md-6 col-lg-4">' +
      '<div class="card"><div class="card-body"><h3>Sign in</h3><p>Use your shop username and PIN.</p>' +
      '<div class="form-group"><label for="malimali-username">Username</label><input id="malimali-username" class="form-control" autocomplete="username" required></div>' +
      '<div class="form-group"><label for="malimali-pin">PIN</label><input id="malimali-pin" class="form-control" type="password" inputmode="numeric" autocomplete="current-password" required></div>' +
      '<p id="malimali-login-error" class="text-danger" hidden>Username or PIN is incorrect.</p>' +
      '<button id="malimali-login" class="btn btn-primary w-100" type="button">Sign in</button></div></div></div></div>';
    document.getElementById("malimali-login").addEventListener("click", function () {
      login().catch(function (error) {
        console.error("Sign-in failed.", error);
        notify(error.message || "Sign-in failed.", "danger");
      });
    });
    document.getElementById("malimali-pin").addEventListener("keydown", function (event) {
      if (event.key === "Enter") login().catch(function (error) {
        notify(error.message || "Sign-in failed.", "danger");
      });
    });
  }

  function renderInventoryShell() {
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Inventory</h4>' +
      '<h6>Products stored on this device</h6></div><div class="page-btn">' +
      '<a href="index.html?view=product-form" class="btn btn-added">Add product</a></div></div>' +
      '<div class="row"><div class="col-lg-3 col-md-6"><div class="form-group"><label for="mali-product-search">Search inventory</label>' +
      '<input id="mali-product-search" class="form-control" type="search" autocomplete="off"></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="mali-product-filter">Product</label><select id="mali-product-filter" class="form-control"></select></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="mali-category-filter">Category</label><select id="mali-category-filter" class="form-control"></select></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="mali-brand-filter">Brand</label><select id="mali-brand-filter" class="form-control"></select></div></div>' +
      '<div class="col-lg-3 col-md-6"><div class="form-group"><label for="mali-price-filter">Price</label><select id="mali-price-filter" class="form-control"></select></div></div></div>' +
      '<div id="malimali-product-status" class="alert alert-info py-2 mb-2" role="status" aria-live="polite">Loading local inventory...</div>' +
      '<div class="table-responsive"><table class="table datanew"><thead><tr>' +
      '<th>Selection</th><th>Product</th><th>SKU</th><th>Category</th><th>Brand</th>' +
      '<th>Price</th><th>Unit</th><th>Qty</th><th>Created by</th><th>Actions</th>' +
      '</tr></thead><tbody></tbody></table></div>';
  }

  function renderSalesHistoryShell() {
    const content = document.querySelector(".page-wrapper .content");
    if (!content) return;
    content.innerHTML = '<div class="page-header"><div class="page-title"><h4>Sales history</h4>' +
      '<h6>Completed and returned sales saved on this device</h6></div><div class="page-btn">' +
      '<a href="index.html?view=sell" class="btn btn-added">New sale</a></div></div>' +
      '<div class="table-responsive"><table class="table datanew"><thead><tr>' +
      '<th>Sale</th><th>Date</th><th>Item</th><th>SKU</th><th>Status</th><th>Payment</th>' +
      '<th>Total</th><th>Profit</th><th>Paid</th><th>Sold by</th><th>Actions</th>' +
      '</tr></thead><tbody></tbody></table></div>';
  }

  function renderCurrentView() {
    const view = currentView();
    const supportedViews = [
      "dashboard", "signin", "sell", "inventory", "product-form", "sales-history",
      "businessday", "finance", "wishlist", "categories", "customers", "reports",
      "inventory-report", "stock", "stock-monitor", "inventory-import", "scan",
      "users", "settings", "unavailable",
    ];
    if (supportedViews.indexOf(view) === -1) {
      navigateToView("unavailable", "?source=" + encodeURIComponent("index.html?view=" + view), true);
      return;
    }
    if (view === "signin") {
      const restored = restoreSession();
      if (restored) {
        navigateToView(defaultViewForUser(restored), "", true);
        return;
      }
      renderSignIn();
      return;
    }
    document.body.classList.remove("mali-auth-view");
    if (!guardRoute()) return;

    if (view === "inventory") {
      renderInventoryShell();
      enhanceProductList();
      if (global.MaliMaliProductList) {
        renderSafely(global.MaliMaliProductList.start, "Inventory list");
      }
    } else if (view === "product-form") {
      renderSafely(enhanceProductForm, "Product editor");
    } else if (view === "sell") {
      renderSafely(loadPos, "Point of Sale");
    } else if (view === "sales-history") {
      renderSalesHistoryShell();
      renderSafely(renderSalesHistory, "Sales history");
    } else if (view === "businessday") {
      renderSafely(renderBusinessDay, "Business-day view");
    } else if (view === "finance") {
      renderSafely(renderFinance, "Finance view");
    } else if (view === "wishlist") {
      renderSafely(renderWishlist, "Wishlist view");
    } else if (view === "categories") {
      renderSafely(renderCategories, "Categories view");
    } else if (view === "customers") {
      renderSafely(renderCustomers, "Customers view");
    } else if (view === "reports") {
      renderSafely(renderReports, "Reports view");
    } else if (view === "inventory-report") {
      renderSafely(renderInventoryReport, "Inventory report");
    } else if (view === "stock") {
      renderSafely(renderStockManagement, "Stock controls");
    } else if (view === "stock-monitor") {
      renderSafely(renderStockMonitor, "Stock alerts");
    } else if (view === "inventory-import") {
      renderInventoryImport();
    } else if (view === "scan") {
      renderBarcodeScanner();
    } else if (view === "users") {
      renderSafely(renderUsers, "Users view");
    } else if (view === "settings") {
      renderSafely(renderSettings, "Settings view");
    } else if (view === "unavailable") {
      renderUnavailablePage();
    } else {
      renderSafely(renderDashboard, "Dashboard");
    }
    if (global.feather) global.feather.replace();
  }

  function start() {
    installSpaNavigation();
    if (redirectTemplateAlias()) return;
    const params = new URLSearchParams(global.location.search);
    if (currentView() === "unavailable" && !params.get("source")) {
      global.location.replace("index.html");
      return;
    }
    if (currentView() !== "signin" && !global.localStorage.getItem(sessionStorageKey())) {
      goSignin();
      return;
    }
    if (currentView() === "signin") renderSignIn();
    if (global.navigator.serviceWorker) {
      global.navigator.serviceWorker.register("./sw.js").catch(function (error) {
        console.error("Service worker registration failed.", error);
      });
    }
    global.MaliMaliSQLite.initialize()
      .then(ensureDefaultTypes)
      .then(ensureBrands)
      .then(initializeUserAccounts)
      .then(function () {
        if (currentView() === "signin") {
          const restored = restoreSession();
          if (!restored) {
            appReady = true;
            renderSignIn();
            return false;
          }
          global.history.replaceState({}, "", routeUrl(defaultViewForUser(restored)));
        }
        if (!guardRoute()) return false;
        return loadSyncIntegration().catch(function (error) {
          console.error("Synchronization module could not be loaded.", error);
          return null;
        }).then(function () {
          appReady = true;
          return true;
        });
      })
      .then(function (shouldRender) {
        if (shouldRender) renderCurrentView();
      })
      .catch(function (error) {
        console.error("SQLite initialization failed.", error);
        notify(error.message || "Local database could not be opened.", "danger");
      });
  }

  global.MaliMaliWorkflows = Object.freeze({
    logout: logout,
    todayDate: localDate,
    openBusinessDay: openBusinessDay,
    reconcileBusinessDay: reconcileBusinessDay,
    completeSale: checkout,
    editSale: editSale,
    returnSale: returnSale,
    saveInventoryProduct: saveInventoryProduct,
    mutateInventoryStock: mutateInventoryStock,
    deleteInventoryProduct: deleteInventoryProduct,
    authenticateUser: authenticateUser,
    saveUserAccount: saveUserAccount,
    setUserActive: setUserActive,
    saveCustomerTransaction: saveCustomerTransaction,
    importInventoryRows: importInventoryRows,
    parseInventoryCsv: parseInventoryCsv,
  });
  document.addEventListener("DOMContentLoaded", start);
})(window);
