(function (global) {
  "use strict";

  const SYNCABLE_STORES = [
    "items",
    "customers",
    "shoe_sizes",
    "sales",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "stock_moves",
    "customer_txns",
  ];
  const STORE_ORDER = new Map(SYNCABLE_STORES.map(function (store, index) {
    return [store, index];
  }));
  const COMPACTABLE_STORES = new Set([
    "items",
    "shoe_sizes",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
  ]);
  const PAGE_SIZE = 250;
  const MAX_ATTEMPTS = 8;
  const EVENT_LIMIT = 1000;
  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
    authDomain: "mandela-generals.firebaseapp.com",
    projectId: "mandela-generals",
    storageBucket: "mandela-generals.firebasestorage.app",
    messagingSenderId: "467998749242",
    appId: "1:467998749242:web:222226a3a0e767eb067b03",
    measurementId: "G-W184ZWRGJH",
  };
  const ENVIRONMENTS = {
    development: { prefix: "dev_", appName: "malimali-template-dev" },
    staging: { prefix: "stage_", appName: "malimali-template-stage" },
    production: { prefix: "", appName: "malimali-template-prod" },
  };
  let environment = null;
  let database = null;
  let imports = null;
  let firebaseApp = null;
  let readyPromise = null;
  let importsPromise = null;
  let stockReconciliationPromise = null;
  let syncPromise = null;
  let scheduledSync = null;
  let latestStatus = {
    state: "idle",
    message: "Synchronization has not run on this device.",
    lastError: "",
  };

  function safeText(value) {
    return String(value == null ? "" : value)
      .replace(/(bearer\s+)[^\s]+/gi, "$1[redacted]")
      .replace(/((?:api[_-]?key|token|password)\s*[:=]\s*)[^,\s]+/gi, "$1[redacted]")
      .slice(0, 500);
  }

  function dispatchStatus() {
    if (typeof global.dispatchEvent === "function" &&
      typeof global.CustomEvent === "function") {
      global.dispatchEvent(new global.CustomEvent("malimali-sync-status", {
        detail: Object.assign({}, latestStatus),
      }));
    }
  }

  function setStatus(state, message, error) {
    latestStatus = {
      state: state,
      message: String(message || ""),
      lastError: error ? safeText(error.message || error) : "",
      updatedAt: new Date().toISOString(),
    };
    dispatchStatus();
  }

  function sessionStorageKey() {
    const path = String(global.location.pathname || "").replace(/\/+/g, "/");
    if (/(^|\/)staging(?:\/|$)/.test(path)) return "mg_session_staging";
    if (["localhost", "127.0.0.1", ""].includes(global.location.hostname)) {
      return "mg_session_development";
    }
    return "mg_session";
  }

  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function slug(value, fallback) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "") ||
      fallback || "x";
  }

  function identityFor(store, record) {
    if (!record) return "";
    if (record.fbId) return String(record.fbId);
    if (store === "items") {
      return "itm_" + slug(record.code, "x") + "_" +
        (record.isShoe ? "shoe" : slug(record.variant || record.size, "std"));
    }
    if (store === "shoe_sizes") {
      return "sz_" + slug(record.codeSize || record.code + "_" + record.size, "sz");
    }
    if (store === "business_days") {
      return "bd_" + String(record.businessDate || record.business_date || "unknown")
        .replace(/[^0-9-]/g, "");
    }
    if (store === "wishlist") {
      const created = String(record.createdAt || "").replace(/[^0-9]/g, "").slice(0, 14) || "0";
      return "wish_" + created + "_" + slug(record.name, "w").slice(0, 24);
    }
    if (store === "customers" && record.customerId != null) {
      return "cust_" + String(record.customerId);
    }
    if (store === "sales") {
      const date = String(record.createdAt || record.date || "")
        .replace(/[^0-9]/g, "").slice(0, 17) || "0";
      return "sale_" + date + "_" + slug(record.itemCode, "x") + "_" +
        Math.round(Number(record.revenue || 0) * 100) + "_" +
        String(record.id || "local");
    }
    if (store === "finances") return "fin_" + String(record.id || uuid());
    if (store === "customer_txns") return "ctxn_" + String(record.id || uuid());
    return record.id == null ? "" : String(record.id);
  }

  function compareHlc(left, right) {
    const a = left || { wall: 0, counter: 0, clientId: "" };
    const b = right || { wall: 0, counter: 0, clientId: "" };
    const wall = Number(a.wall || 0) - Number(b.wall || 0);
    if (wall) return wall;
    const counter = Number(a.counter || 0) - Number(b.counter || 0);
    if (counter) return counter;
    return String(a.clientId || "").localeCompare(String(b.clientId || ""));
  }

  function compareVersions(left, right) {
    const leftHasClock = Boolean(left && (left._hlc || left._syncVersion != null));
    const rightHasClock = Boolean(right && (right._hlc || right._syncVersion != null));
    if (!leftHasClock || !rightHasClock) {
      const leftDate = Date.parse(left && (
        left._syncUpdatedAt || left.updatedAt || left.createdAt || left.date
      ) || "") || 0;
      const rightDate = Date.parse(right && (
        right._syncUpdatedAt || right.updatedAt || right.createdAt || right.date
      ) || "") || 0;
      if (leftDate !== rightDate) return leftDate - rightDate;
    }
    const leftHlc = left && (left._hlc || {
      wall: Number(left._syncVersion) || 0,
      counter: 0,
      clientId: left._syncClient || "",
    });
    const rightHlc = right && (right._hlc || {
      wall: Number(right._syncVersion) || 0,
      counter: 0,
      clientId: right._syncClient || "",
    });
    const hlc = compareHlc(leftHlc, rightHlc);
    if (hlc) return hlc;
    const leftDate = Date.parse(left && (
      left._syncUpdatedAt || left.updatedAt || left.createdAt || left.date
    ) || "") || 0;
    const rightDate = Date.parse(right && (
      right._syncUpdatedAt || right.updatedAt || right.createdAt || right.date
    ) || "") || 0;
    return leftDate - rightDate;
  }

  function stableValue(record) {
    return JSON.stringify(Object.keys(record || {})
      .filter(function (key) { return key !== "id"; })
      .sort()
      .reduce(function (result, key) {
        result[key] = record[key];
        return result;
      }, {}));
  }

  function firstLocalMatch(store, remote, rows) {
    const fbId = String(remote.fbId || "");
    let match = rows.find(function (record) {
      return fbId && (String(record.fbId || "") === fbId ||
        identityFor(store, record) === fbId);
    });
    if (match) return match;
    if (store === "items" && remote.code) {
      match = rows.find(function (record) {
        return String(record.code || "") === String(remote.code) &&
          (record.isShoe === true || record.isShoe === 1 || record.isShoe === "true") ===
            (remote.isShoe === true || remote.isShoe === 1 || remote.isShoe === "true") &&
          String(record.variant || record.size || "") ===
            String(remote.variant || remote.size || "");
      });
    } else if (store === "shoe_sizes" && remote.codeSize) {
      match = rows.find(function (record) {
        return String(record.codeSize || "") === String(remote.codeSize);
      });
    } else if (store === "business_days") {
      const date = remote.businessDate || remote.business_date;
      if (date) {
        match = rows.find(function (record) {
          return String(record.businessDate || record.business_date || "") === String(date);
        });
      }
    } else if (store === "customers" && remote.customerId != null) {
      match = rows.find(function (record) {
        return String(record.customerId || "") === String(remote.customerId);
      });
    } else if (store === "stock_moves") {
      match = rows.find(function (record) {
        return String(record.id) === fbId;
      });
    }
    return match;
  }

  function normalizeRemote(store, snapshot, itemByCode) {
    const remote = Object.assign({}, snapshot.data(), { fbId: snapshot.id });
    if (remote._syncSchemaVersion != null &&
      (!Number.isSafeInteger(remote._syncSchemaVersion) ||
        remote._syncSchemaVersion < 1 || remote._syncSchemaVersion > 1)) {
      throw new Error("Remote " + store + " record has an unsupported schema version.");
    }
    if (store === "stock_moves") {
      remote.id = String(snapshot.id);
    } else {
      delete remote.id;
    }
    if (["sales", "shoe_sizes", "stock_moves"].includes(store)) {
      const item = remote.itemCode == null ? null : itemByCode.get(String(remote.itemCode));
      if (item) remote.itemId = store === "stock_moves"
        ? String(item.id) : item.id;
    }
    return remote;
  }

  function isQueueActive(entry) {
    return entry && ["pending", "retry", "processing"].includes(entry.status || "pending");
  }

  function archiveQueueInTransaction(stores, entry, reason, category) {
    stores.add("sync_dead_letters", {
      id: null,
      collection: entry.collection,
      recordKey: entry.recordKey,
      operation: entry.operation,
      payload: entry.payload,
      failedAt: new Date().toISOString(),
      attempts: Number(entry.attempts || 0),
      retryable: false,
      errorCode: category || "sync-conflict",
      errorCategory: category || "conflict",
      error: safeText(reason),
      sourceQueueId: entry.id,
    });
    stores.delete("sync_queue", entry.id);
  }

  function isConflictDeadLetter(entry) {
    return entry && ["conflict", "sync-conflict"].includes(entry.errorCategory);
  }

  function updateSyncClockInTransaction(stores, remote) {
    const current = stores.get("sync_meta", "state") || {
      key: "state",
      clock: 0,
      hlc: { wall: 0, counter: 0, clientId: "" },
    };
    current.clock = Math.max(Number(current.clock) || 0,
      Number(remote._syncVersion) || 0);
    if (compareHlc(remote._hlc, current.hlc) > 0) current.hlc = remote._hlc;
    current.updatedAt = new Date().toISOString();
    stores.put("sync_meta", current);
  }

  async function ensureFirebase() {
    if (!readyPromise) {
      readyPromise = (async function () {
        const details = await global.MaliMaliSQLite.initialize();
        environment = details.environment;
        if (environment === "development") {
          setStatus("local-only", "Development environment is local-only.");
          return false;
        }
        if (!ENVIRONMENTS[environment]) {
          throw new Error("Unsupported Firebase environment: " + environment);
        }
        if (!global._fbImports) {
          if (!importsPromise) importsPromise = import("./malimali-firebase.js");
          await importsPromise;
        }
        imports = global._fbImports;
        if (!imports || !imports.getFirestore || !imports.runTransaction) {
          throw new Error("Firebase SDK imports are incomplete.");
        }
        const config = ENVIRONMENTS[environment];
        const apps = imports.getApps();
        firebaseApp = apps.find(function (app) {
          return app.name === config.appName;
        }) || imports.initializeApp(FIREBASE_CONFIG, config.appName);
        database = imports.getFirestore(firebaseApp);
        setStatus("ready", "Connected to the " + environment + " sync environment.");
        return true;
      })().catch(function (error) {
        readyPromise = null;
        setStatus("error", "Firebase could not be initialized.", error);
        throw error;
      });
    }
    return readyPromise;
  }

  function collectionReference(store) {
    const config = ENVIRONMENTS[environment];
    return imports.collection(database, config.prefix + store);
  }

  async function saveMeta(key, value) {
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      stores.put("sync_meta", Object.assign({}, value, { key: key }));
    }, { suppressSync: true });
  }

  async function recordEvent(type, status, store, recordKey, message) {
    const events = await global.MaliMaliSQLite.getAll("sync_events");
    const entry = {
      type: type,
      status: status,
      collection: store || "",
      recordKey: recordKey == null ? "" : String(recordKey),
      message: safeText(message),
      timestamp: Date.now(),
      environment: environment,
    };
    await global.MaliMaliSQLite.add("sync_events", entry);
    if (events.length >= EVENT_LIMIT) {
      const oldest = events.sort(function (a, b) {
        return Number(a.timestamp || 0) - Number(b.timestamp || 0);
      }).slice(0, events.length - EVENT_LIMIT + 1);
      for (const old of oldest) {
        await global.MaliMaliSQLite.delete("sync_events", old.id);
      }
    }
  }

  async function getMeta(key) {
    return global.MaliMaliSQLite.get("sync_meta", key);
  }

  function loadStockReconciliation() {
    if (global.StockReconciliation &&
      typeof global.StockReconciliation.createLedgerReport === "function") {
      return Promise.resolve(global.StockReconciliation);
    }
    if (!stockReconciliationPromise) {
      const path = String(global.location.pathname || "").replace(/\/+/g, "/");
      const source = /(^|\/)staging(?:\/|$)/.test(path)
        ? "stock-reconciliation.js" : "../stock-reconciliation.js";
      const script = global.document.createElement("script");
      script.src = new global.URL(source, global.document.baseURI).toString();
      script.async = true;
      stockReconciliationPromise = new Promise(function (resolve, reject) {
        script.onload = function () {
          if (global.StockReconciliation &&
            typeof global.StockReconciliation.createLedgerReport === "function") {
            resolve(global.StockReconciliation);
          } else {
            reject(new Error("Stock reconciliation module did not initialize."));
          }
        };
        script.onerror = function () {
          reject(new Error("Stock reconciliation module could not be loaded."));
        };
        global.document.head.appendChild(script);
      }).catch(function (error) {
        stockReconciliationPromise = null;
        throw error;
      });
    }
    return stockReconciliationPromise;
  }

  function createValidationReport(stores, reconciliation) {
    const items = stores.getAll("items");
    const shoeSizes = stores.getAll("shoe_sizes");
    const customers = stores.getAll("customers");
    const customerTransactions = stores.getAll("customer_txns");
    const itemIds = new Set();
    const itemCodes = new Set();
    items.forEach(function (item) {
      [item.id, item.fbId].forEach(function (id) {
        if (id != null && id !== "") itemIds.add(String(id));
      });
      if (item.code != null && item.code !== "") itemCodes.add(String(item.code));
    });
    const orphanShoeSizes = shoeSizes.filter(function (size) {
      const linkedById = size.itemId != null && itemIds.has(String(size.itemId));
      const linkedByCode = size.itemCode != null && itemCodes.has(String(size.itemCode));
      return !linkedById && !linkedByCode;
    });
    const customerIds = new Set();
    customers.forEach(function (customer) {
      [customer.id, customer.customerId, customer.fbId].forEach(function (id) {
        if (id != null && id !== "") customerIds.add(String(id));
      });
    });
    const orphanCustomerTransactions = customerTransactions.filter(function (transaction) {
      return transaction.customerId == null ||
        !customerIds.has(String(transaction.customerId));
    });
    const ledger = reconciliation.createLedgerReport({
      items: items,
      shoe_sizes: shoeSizes,
      stock_moves: stores.getAll("stock_moves"),
    });
    const findings = ledger.rows.filter(function (row) {
      return row.comparable && row.delta !== 0;
    });
    const errors = [];
    if (orphanShoeSizes.length) {
      errors.push("shoe_sizes has " + orphanShoeSizes.length + " missing item link(s)");
    }
    if (orphanCustomerTransactions.length) {
      errors.push("customer_txns has " + orphanCustomerTransactions.length +
        " missing customer link(s)");
    }
    return {
      checkedAt: new Date().toISOString(),
      checkedCounts: {
        items: items.length,
        shoeSizes: shoeSizes.length,
        customers: customers.length,
        customerTransactions: customerTransactions.length,
        stockMoves: stores.getAll("stock_moves").length,
      },
      orphanShoeSizes: orphanShoeSizes.length,
      orphanCustomerTransactions: orphanCustomerTransactions.length,
      errors: errors,
      stockLedger: {
        comparable: ledger.comparable,
        notComparable: ledger.notComparable,
        driftCount: findings.length,
        findings: findings.slice(0, 100),
      },
    };
  }

  async function commitPullCursors(cursorUpdates) {
    const reconciliation = await loadStockReconciliation();
    const validationKey = "validation_report:" + environment;
    let report;
    try {
      await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
        report = createValidationReport(stores, reconciliation);
        if (report.errors.length) {
          const error = new Error("Sync validation failed: " + report.errors.join("; "));
          error.validationReport = report;
          throw error;
        }
        stores.put("sync_meta", Object.assign({}, report, { key: validationKey }));
        cursorUpdates.forEach(function (update) {
          stores.put("sync_meta", update);
        });
      }, { suppressSync: true });
    } catch (error) {
      if (error.validationReport) {
        await saveMeta(validationKey, error.validationReport);
      }
      throw error;
    }
    return report;
  }

  async function allRemotePages(store, options, onPage) {
    const reference = collectionReference(store);
    const clauses = [];
    if (!options.full && options.cursor) {
      clauses.push(imports.where("_syncUpdatedAt", ">=", options.cursor));
      clauses.push(imports.orderBy("_syncUpdatedAt"));
      clauses.push(imports.orderBy(imports.documentId()));
    } else {
      clauses.push(imports.orderBy(imports.documentId()));
    }
    clauses.push(imports.limit(PAGE_SIZE));
    let currentQuery = imports.query(reference, ...clauses);
    let lastSnapshot = null;
    let maximumUpdatedAt = options.cursor || "";
    let processed = 0;
    while (true) {
      const page = await imports.getDocs(currentQuery);
      const docs = page.docs || [];
      if (!docs.length) break;
      await onPage(docs);
      processed += docs.length;
      docs.forEach(function (snapshot) {
        const updatedAt = String(snapshot.data()._syncUpdatedAt || "");
        if (updatedAt > maximumUpdatedAt) maximumUpdatedAt = updatedAt;
      });
      lastSnapshot = docs[docs.length - 1];
      if (docs.length < PAGE_SIZE) break;
      const nextClauses = [];
      if (!options.full && options.cursor) {
        nextClauses.push(imports.where("_syncUpdatedAt", ">=", options.cursor));
        nextClauses.push(imports.orderBy("_syncUpdatedAt"));
        nextClauses.push(imports.orderBy(imports.documentId()));
      } else {
        nextClauses.push(imports.orderBy(imports.documentId()));
      }
      nextClauses.push(imports.startAfter(lastSnapshot));
      nextClauses.push(imports.limit(PAGE_SIZE));
      currentQuery = imports.query(reference, ...nextClauses);
    }
    return { processed: processed, cursor: maximumUpdatedAt };
  }

  async function applyRemotePage(store, snapshots) {
    const localRows = await global.MaliMaliSQLite.getAll(store);
    const itemRows = store === "items"
      ? localRows
      : await global.MaliMaliSQLite.getAll("items");
    const itemByCode = new Map(itemRows.filter(function (item) {
      return item.code != null && item.code !== "";
    }).map(function (item) { return [String(item.code), item]; }));
    const records = snapshots.map(function (snapshot) {
      return normalizeRemote(store, snapshot, itemByCode);
    });
    const localWins = [];
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      records.forEach(function (remote) {
        const rows = stores.getAll(store);
        const existing = firstLocalMatch(store, remote, rows);
        const queued = stores.getAll("sync_queue").filter(function (entry) {
          return entry.collection === store &&
            String(entry.recordKey) === String(remote.fbId) &&
            isQueueActive(entry);
        });
        const localVersion = existing ? compareVersions(existing, remote) : -1;
        const newerQueued = queued.some(function (entry) {
          return compareVersions(entry.payload || {}, remote) >= 0;
        });
        const equalData = existing && stableValue(existing) === stableValue(remote);
        if (existing && equalData && !remote._syncDeleted) {
          const aligned = Object.assign({}, existing, {
            fbId: remote.fbId,
            _syncVersion: remote._syncVersion || existing._syncVersion || 0,
            _syncClient: remote._syncClient || existing._syncClient || "",
            _syncUpdatedAt: remote._syncUpdatedAt || existing._syncUpdatedAt || "",
            _syncMutationId: remote._syncMutationId || existing._syncMutationId || "",
            _hlc: remote._hlc || existing._hlc || null,
          });
          stores.put(store, aligned);
          updateSyncClockInTransaction(stores, remote);
          queued.forEach(function (entry) {
            if (stableValue(entry.payload || {}) === stableValue(remote)) {
              stores.delete("sync_queue", entry.id);
            }
          });
          return;
        }
        if (existing && (localVersion > 0 || newerQueued)) {
          updateSyncClockInTransaction(stores, remote);
          if (remote._syncDeleted) {
            if (newerQueued) {
              queued.filter(function (entry) {
                return compareVersions(entry.payload || {}, remote) < 0;
              }).forEach(function (entry) {
                archiveQueueInTransaction(stores, entry,
                  "An older queued local write was superseded by a remote tombstone.");
              });
            }
            localWins.push({ store: store, record: existing, remote: remote });
          } else {
            localWins.push({ store: store, record: existing, remote: remote });
          }
          return;
        }
        if (existing) {
          queued.forEach(function (entry) {
            archiveQueueInTransaction(stores, entry,
              "A newer remote record superseded this queued local write.");
          });
          if (remote._syncDeleted) stores.delete(store, existing.id);
          else {
            const replacement = Object.assign({}, remote, { id: existing.id });
            stores.put(store, replacement);
          }
        } else if (!remote._syncDeleted) {
          stores.add(store, remote);
        }
        updateSyncClockInTransaction(stores, remote);
      });
    }, { suppressSync: true });
    for (const conflict of localWins) {
      const currentQueue = (await global.MaliMaliSQLite.getAll("sync_queue"))
        .filter(function (entry) {
          return entry.collection === conflict.store &&
            String(entry.recordKey) === String(conflict.remote.fbId) &&
            isQueueActive(entry);
        });
      const currentVersion = currentQueue.some(function (entry) {
        const comparison = compareVersions(entry.payload || {}, conflict.record);
        return comparison > 0 ||
          (comparison === 0 &&
            stableValue(entry.payload || {}) === stableValue(conflict.record));
      });
      if (!currentVersion) {
        await global.MaliMaliSQLite.put(conflict.store, conflict.record);
      }
      await recordEvent("conflict", "local-wins", conflict.store,
        conflict.remote.fbId, "A newer local version was retained.");
    }
  }

  function validQueueEntry(entry) {
    if (!entry || !SYNCABLE_STORES.includes(entry.collection)) {
      return "Unsupported sync collection.";
    }
    if (!["upsert", "delete"].includes(entry.operation)) {
      return "Unsupported sync operation.";
    }
    if (!entry.recordKey || !entry.payload || typeof entry.payload !== "object" ||
      Array.isArray(entry.payload)) {
      return "Sync operation has no stable identity or payload.";
    }
    if (entry.payload._syncSchemaVersion != null &&
      (!Number.isSafeInteger(entry.payload._syncSchemaVersion) ||
        entry.payload._syncSchemaVersion < 1 ||
        entry.payload._syncSchemaVersion > 1)) {
      return "Sync operation uses an unsupported payload schema.";
    }
    if (entry.payload.fbId != null &&
      String(entry.payload.fbId) !== String(entry.recordKey)) {
      return "Sync operation identity does not match its payload.";
    }
    return "";
  }

  function hasInvalidNumber(value) {
    if (typeof value === "number") return !Number.isFinite(value);
    if (Array.isArray(value)) return value.some(hasInvalidNumber);
    if (value && typeof value === "object") {
      return Object.keys(value).some(function (key) {
        return hasInvalidNumber(value[key]);
      });
    }
    return false;
  }

  async function removeQueueEntry(entryId, expectedOpId) {
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const current = stores.get("sync_queue", entryId);
      if (current && current.opId === expectedOpId) {
        stores.delete("sync_queue", entryId);
      }
    }, { suppressSync: true });
  }

  async function archiveQueueEntry(entry, error, category) {
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const current = stores.get("sync_queue", entry.id);
      if (!current || current.opId !== entry.opId) return;
      archiveQueueInTransaction(stores, current, error.message || error, category);
    }, { suppressSync: true });
    await recordEvent("outbox", "dead-letter", entry.collection,
      entry.recordKey, error.message || error);
  }

  async function updateQueueRetry(entry, error) {
    const attempts = Number(entry.attempts || 0) + 1;
    const retryable = !["permission-denied", "invalid-argument",
      "failed-precondition", "not-found"].includes(error.code) &&
      attempts < MAX_ATTEMPTS;
    if (!retryable) {
      await archiveQueueEntry(entry, error, error.code || "permanent");
      return false;
    }
    const delay = Math.min(6 * 60 * 60 * 1000, 1000 * (2 ** attempts));
    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const current = stores.get("sync_queue", entry.id);
      if (!current || current.opId !== entry.opId) return;
      current.attempts = attempts;
      current.status = "retry";
      current.nextAttemptAt = Date.now() + delay;
      current.lastError = safeText(error.message || error);
      current.errorCode = error.code || "network";
      stores.put("sync_queue", current);
    }, { suppressSync: true });
    await recordEvent("outbox", "retry", entry.collection, entry.recordKey,
      error.message || error);
    return true;
  }

  async function pushQueueEntry(entry) {
    const validationError = validQueueEntry(entry);
    if (validationError) {
      const error = new Error(validationError);
      error.code = "invalid-argument";
      await archiveQueueEntry(entry, error, "validation");
      return "dead-letter";
    }
    if (hasInvalidNumber(entry.payload)) {
      const error = new Error("Sync payload contains a non-finite number.");
      error.code = "invalid-argument";
      await archiveQueueEntry(entry, error, "validation");
      return "dead-letter";
    }
    const reference = imports.doc(
      database,
      ENVIRONMENTS[environment].prefix + entry.collection,
      String(entry.recordKey),
    );
    try {
      const result = await imports.runTransaction(database, async function (transaction) {
        const snapshot = await transaction.get(reference);
        const remote = snapshot.exists() ? snapshot.data() : null;
        if (remote && compareVersions(entry.payload, remote) < 0) {
          return { remote: remote, outcome: "remote-wins" };
        }
        transaction.set(reference, entry.payload);
        return { outcome: "uploaded" };
      });
      if (result.outcome === "uploaded") {
        await removeQueueEntry(entry.id, entry.opId);
        await recordEvent("outbox", "uploaded", entry.collection,
          entry.recordKey, "Record uploaded.");
        return "uploaded";
      }
      const pending = (await global.MaliMaliSQLite.getAll("sync_queue"))
        .filter(function (queued) {
          return queued.collection === entry.collection &&
            String(queued.recordKey) === String(entry.recordKey) &&
            isQueueActive(queued) && queued.id !== entry.id &&
            compareVersions(queued.payload || {}, result.remote) >= 0;
        });
      if (pending.length) {
        await archiveQueueEntry(entry,
          new Error("A newer local update is queued; this older operation was retained for review."),
          "sync-conflict");
      } else {
        const synthetic = {
          id: String(entry.recordKey),
          data: function () { return result.remote; },
        };
        await applyRemotePage(entry.collection, [synthetic]);
        const remaining = await global.MaliMaliSQLite.get("sync_queue", entry.id);
        if (remaining && remaining.opId === entry.opId) {
          await archiveQueueEntry(remaining,
            new Error("A newer remote record superseded this local operation."),
            "sync-conflict");
        }
      }
      return "conflict";
    } catch (error) {
      await updateQueueRetry(entry, error);
      return "failed";
    }
  }

  async function pushOutbox() {
    let queue = (await global.MaliMaliSQLite.getAll("sync_queue"))
      .filter(function (entry) {
        return isQueueActive(entry) &&
          Number(entry.nextAttemptAt || 0) <= Date.now();
      });
    queue.sort(function (left, right) {
      const order = (STORE_ORDER.get(left.collection) || 0) -
        (STORE_ORDER.get(right.collection) || 0);
      return order || Number(left.createdAt || 0) - Number(right.createdAt || 0) ||
        Number(left.id || 0) - Number(right.id || 0);
    });
    let uploaded = 0;
    let failed = 0;
    for (const entry of queue) {
      const result = await pushQueueEntry(entry);
      if (result === "uploaded") uploaded += 1;
      if (result === "failed" || result === "dead-letter") failed += 1;
    }
    return { uploaded: uploaded, failed: failed };
  }

  async function pullStore(store, full, deferCursorCommit) {
    const cursorKey = "cursor:" + environment + ":" + store;
    const savedCursor = full ? null : await getMeta(cursorKey);
    const cursor = savedCursor && savedCursor.value || "";
    const result = await allRemotePages(store, {
      full: Boolean(full) || !cursor,
      cursor: cursor,
    }, function (docs) {
      return applyRemotePage(store, docs);
    });
    const cursorUpdate = {
      key: cursorKey,
      value: result.cursor,
      updatedAt: new Date().toISOString(),
      recordCount: result.processed,
    };
    if (!deferCursorCommit) await commitPullCursors([cursorUpdate]);
    return Object.assign({}, result, { cursorUpdate: cursorUpdate });
  }

  async function pullAll(full) {
    let processed = 0;
    const cursorUpdates = [];
    for (const store of SYNCABLE_STORES) {
      const result = await pullStore(store, full, true);
      processed += result.processed;
      cursorUpdates.push(result.cursorUpdate);
      setStatus("syncing", "Pulled " + store + " (" + result.processed + " records).");
    }
    await commitPullCursors(cursorUpdates);
    return processed;
  }

  async function seedOutboxFromLocal() {
    for (const store of SYNCABLE_STORES) {
      const rows = await global.MaliMaliSQLite.getAll(store);
      for (const row of rows) {
        const recordKey = identityFor(store, row);
        if (!recordKey) continue;
        const queue = await global.MaliMaliSQLite.getAll("sync_queue");
        const alreadyQueued = queue.some(function (entry) {
          return entry.collection === store &&
            String(entry.recordKey) === String(recordKey) &&
            isQueueActive(entry);
        });
        if (!alreadyQueued) await global.MaliMaliSQLite.put(store, row);
      }
      setStatus("first-sync", "Prepared local " + store + " records for upload.");
    }
  }

  async function writeSyncRun(type, status, error) {
    await global.MaliMaliSQLite.add("sync_sessions", {
      id: null,
      type: type,
      status: status,
      environment: environment,
      startedAt: new Date().toISOString(),
      completedAt: status === "completed" ? new Date().toISOString() : null,
      error: error ? safeText(error.message || error) : "",
    });
  }

  async function firstSyncState() {
    return getMeta("first_sync:" + environment);
  }

  async function startFirstSync() {
    if (!(await ensureFirebase())) {
      throw new Error("Cloud synchronization is disabled in development.");
    }
    if (syncPromise) return syncPromise;
    syncPromise = withSyncLock(async function () {
      const existing = await firstSyncState();
      if (existing && existing.status === "completed") {
        return existing;
      }
      if (!global.navigator.onLine) throw new Error("Connect to the internet before starting First Sync.");
      const state = Object.assign({}, existing || {}, {
        key: "first_sync:" + environment,
        status: "in_progress",
        environment: environment,
        startedAt: existing && existing.startedAt || new Date().toISOString(),
        completedAt: null,
        error: "",
        completedStores: [],
        currentStore: "",
      });
      await saveMeta(state.key, state);
      const runId = "first-" + uuid();
      await recordEvent("session", "started", "", "", "First Sync started.");
      setStatus("first-sync", "Reading existing cloud records before uploading local data.");
      try {
        const cursorUpdates = [];
        for (const store of SYNCABLE_STORES) {
          state.currentStore = store;
          await saveMeta(state.key, state);
          const result = await pullStore(store, true, true);
          state.completedStores.push(store);
          state.currentStore = "";
          state["count_" + store] = result.processed;
          cursorUpdates.push(result.cursorUpdate);
          await saveMeta(state.key, state);
          setStatus("first-sync", "Merged cloud " + store + " records (" +
            result.processed + ").");
        }
        state.validationReport = await commitPullCursors(cursorUpdates);
        await saveMeta(state.key, state);
        await seedOutboxFromLocal();
        let pushFailures = 0;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const pushed = await pushOutbox();
          pushFailures += pushed.failed;
          if (pushFailures) break;
          await pullAll(false);
          const remaining = (await global.MaliMaliSQLite.getAll("sync_queue"))
            .filter(isQueueActive);
          if (!remaining.length) break;
        }
        const queue = (await global.MaliMaliSQLite.getAll("sync_queue"))
          .filter(isQueueActive);
        if (queue.length || pushFailures) {
          throw new Error(queue.length + " sync operation(s) remain queued; " +
            pushFailures + " failed during First Sync.");
        }
        state.status = "completed";
        state.completedAt = new Date().toISOString();
        state.currentStore = "";
        state.syncRunId = runId;
        state.error = "";
        await saveMeta(state.key, state);
        await saveMeta("last_success:" + environment, {
          at: state.completedAt,
          type: "first-sync",
          runId: runId,
        });
        await writeSyncRun("first-sync", "completed");
        await recordEvent("session", "completed", "", "", "First Sync completed.");
        setStatus("ready", "First Sync completed. Local and cloud records were reconciled.");
        return state;
      } catch (error) {
        state.status = "failed";
        state.currentStore = "";
        state.error = safeText(error.message || error);
        state.syncRunId = runId;
        await saveMeta(state.key, state);
        await writeSyncRun("first-sync", "failed", error);
        await recordEvent("session", "failed", "", "", error.message || error);
        setStatus("error", "First Sync did not complete; progress was saved for retry.", error);
        throw error;
      }
    }).finally(function () {
      syncPromise = null;
    });
    return syncPromise;
  }

  async function withSyncLock(callback) {
    const lockName = "malimali-firestore-sync-" + environment;
    if (!global.navigator.locks || typeof global.navigator.locks.request !== "function") {
      throw new Error("This browser must support Web Locks for safe cloud synchronization.");
    }
    return global.navigator.locks.request(lockName, { mode: "exclusive" }, callback);
  }

  async function syncNow(options) {
    const settings = options || {};
    if (!(await ensureFirebase())) {
      throw new Error("Cloud synchronization is disabled in development.");
    }
    const state = await firstSyncState();
    if (!state || state.status !== "completed") {
      throw new Error("Run First Sync from Settings before starting normal synchronization.");
    }
    if (syncPromise) return syncPromise;
    syncPromise = withSyncLock(async function () {
      if (!global.navigator.onLine) throw new Error("The device is offline.");
      setStatus("syncing", "Reconciling pending changes with Firestore.");
      const startedAt = new Date().toISOString();
      const runId = "sync-" + uuid();
      await recordEvent("session", "started", "", "", "Synchronization started.");
      try {
        await pullAll(Boolean(settings.fullPull));
        const pushed = await pushOutbox();
        await pullAll(false);
        const pending = (await global.MaliMaliSQLite.getAll("sync_queue"))
          .filter(isQueueActive);
        const failed = pending.filter(function (entry) {
          return Number(entry.nextAttemptAt || 0) <= Date.now();
        });
        if (failed.length || pushed.failed) {
          throw new Error(failed.length + " sync operation(s) need attention.");
        }
        const completedAt = new Date().toISOString();
        await saveMeta("last_success:" + environment, {
          at: completedAt,
          type: settings.fullPull ? "full-sync" : "normal-sync",
          runId: runId,
        });
        await writeSyncRun("normal-sync", "completed");
        await recordEvent("session", "completed", "", "",
          "Synchronization completed in " +
            Math.max(0, Date.parse(completedAt) - Date.parse(startedAt)) + " ms.");
        setStatus("ready", "Synchronization completed. " + pushed.uploaded +
          " queued operation(s) uploaded.");
        return { runId: runId, uploaded: pushed.uploaded, completedAt: completedAt };
      } catch (error) {
        await writeSyncRun("normal-sync", "failed", error);
        await recordEvent("session", "failed", "", "", error.message || error);
        setStatus("error", "Synchronization did not complete; queued changes were retained.", error);
        throw error;
      }
    }).finally(function () {
      syncPromise = null;
    });
    return syncPromise;
  }

  async function getStatus() {
    const details = await global.MaliMaliSQLite.initialize();
    environment = details.environment;
    const queue = (await global.MaliMaliSQLite.getAll("sync_queue"))
      .filter(isQueueActive);
    const deadLetters = await global.MaliMaliSQLite.getAll("sync_dead_letters");
    const conflicts = deadLetters.filter(isConflictDeadLetter).map(function (entry) {
      return {
        id: entry.id,
        collection: entry.collection,
        recordKey: entry.recordKey,
        operation: entry.operation,
        failedAt: entry.failedAt || "",
        error: safeText(entry.error || ""),
        canRestoreLocal: entry.operation === "upsert" &&
          entry.payload && entry.payload._syncDeleted !== true,
      };
    });
    const first = await firstSyncState();
    const lastSuccess = await getMeta("last_success:" + environment);
    const validationReport = await getMeta("validation_report:" + environment);
    return {
      environment: environment,
      enabled: environment !== "development",
      state: latestStatus.state,
      message: latestStatus.message,
      lastError: latestStatus.lastError,
      firstSync: first || null,
      pendingCount: queue.length,
      retryCount: queue.filter(function (entry) {
        return Number(entry.nextAttemptAt || 0) > Date.now();
      }).length,
      deadLetterCount: deadLetters.length,
      conflicts: conflicts,
      lastSuccessAt: lastSuccess && lastSuccess.at || "",
      validationReport: validationReport || null,
    };
  }

  async function resolveConflict(conflictId, resolution) {
    const entry = (await global.MaliMaliSQLite.getAll("sync_dead_letters"))
      .find(function (candidate) {
        return String(candidate.id) === String(conflictId);
      });
    if (!isConflictDeadLetter(entry)) {
      throw new Error("The selected sync conflict is no longer available.");
    }
    if (resolution !== "restore-local" && resolution !== "dismiss") {
      throw new Error("Choose whether to restore the archived local version or dismiss it.");
    }
    if (resolution === "restore-local" &&
      (!SYNCABLE_STORES.includes(entry.collection) ||
        entry.operation !== "upsert" || !entry.payload ||
        entry.payload._syncDeleted === true)) {
      throw new Error("This conflict cannot restore a local upsert.");
    }
    const validationError = resolution === "restore-local"
      ? validQueueEntry({
        collection: entry.collection,
        recordKey: entry.recordKey,
        operation: entry.operation,
        payload: entry.payload,
      })
      : "";
    if (validationError || (resolution === "restore-local" &&
      hasInvalidNumber(entry.payload))) {
      throw new Error(validationError || "Archived local data contains an invalid number.");
    }

    await global.MaliMaliSQLite.runStoreTransaction(function (stores) {
      const current = stores.get("sync_dead_letters", entry.id);
      if (!isConflictDeadLetter(current)) {
        throw new Error("The selected sync conflict is no longer available.");
      }
      if (resolution === "restore-local") {
        const currentValidationError = validQueueEntry({
          collection: current.collection,
          recordKey: current.recordKey,
          operation: current.operation,
          payload: current.payload,
        });
        if (currentValidationError || current.operation !== "upsert" ||
          current.payload._syncDeleted === true || hasInvalidNumber(current.payload)) {
          throw new Error(currentValidationError ||
            "Archived local data can no longer be restored safely.");
        }
        const rows = stores.getAll(current.collection);
        const existing = rows.find(function (record) {
          return String(record.fbId || "") === String(current.recordKey) ||
            identityFor(current.collection, record) === String(current.recordKey);
        });
        const record = Object.assign({}, current.payload);
        if (existing) {
          record.id = existing.id;
          stores.put(current.collection, record);
        } else {
          delete record.id;
          stores.add(current.collection, record);
        }
      }
      stores.delete("sync_dead_letters", current.id);
    });
    await recordEvent("conflict", resolution, entry.collection, entry.recordKey,
      resolution === "restore-local"
        ? "Archived local version restored and queued for synchronization."
        : "Conflict dismissed; the current local record was retained.");
    return resolution;
  }

  function scheduleSync() {
    if (scheduledSync) global.clearTimeout(scheduledSync);
    scheduledSync = global.setTimeout(function () {
      scheduledSync = null;
      if (!global.navigator.onLine) return;
      const session = global.localStorage.getItem(sessionStorageKey());
      if (!session) return;
      ensureFirebase().then(function (enabled) {
        return enabled ? firstSyncState() : null;
      }).then(function (state) {
        if (state && state.status === "completed") {
          syncNow().catch(function (error) {
            setStatus("error", "Automatic sync failed; changes remain queued.", error);
          });
        }
      }).catch(function (error) {
        setStatus("error", "Automatic sync could not start.", error);
      });
    }, 1200);
  }

  global.addEventListener("malimali-local-change", scheduleSync);
  global.addEventListener("online", scheduleSync);
  const onVisibilityChange = function () {
    if (global.document.visibilityState === "visible") scheduleSync();
  };
  if (global.document && typeof global.document.addEventListener === "function") {
    global.document.addEventListener("visibilitychange", onVisibilityChange);
  }
  global.MaliMaliSync = Object.freeze({
    getStatus: getStatus,
    resolveConflict: resolveConflict,
    startFirstSync: startFirstSync,
    syncNow: syncNow,
  });
  ensureFirebase().catch(function (error) {
    console.error("[MaliMaliSync] Firebase initialization failed.", error);
  });
})(window);
