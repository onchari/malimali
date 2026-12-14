(function (global) {
  "use strict";

  const SEED_VERSION = 1;
  const OPERATIONAL_SEED_VERSION = 1;
  const OPERATIONAL_SEED_STORES = [
    "items",
    "shoe_sizes",
    "sales",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ];
  const SYNCABLE_STORES = new Set([
    "items",
    "sales",
    "shoe_sizes",
    "stock_moves",
    "finances",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
  ]);
  const COMPACTABLE_SYNC_STORES = new Set([
    "items",
    "shoe_sizes",
    "business_days",
    "wishlist",
    "purchase_budgets",
    "customers",
  ]);
  const LEGACY_STORE_NAMES = [
    "items",
    "brands",
    "shoe_sizes",
    "sales",
    "finances",
    "business_days",
    "types",
    "wishlist",
    "photos",
    "sync_queue",
    "sync_meta",
    "sync_dead_letters",
    "sync_sessions",
    "sync_events",
    "stock_moves",
    "purchase_budgets",
    "customers",
    "customer_txns",
    "sync_audit",
    "sales_cart_drafts",
    "restock_monitor",
  ];
  const AUTO_INCREMENT_STORES = new Set([
    "items",
    "brands",
    "shoe_sizes",
    "sales",
    "finances",
    "business_days",
    "types",
    "wishlist",
    "purchase_budgets",
    "customers",
    "customer_txns",
    "sync_queue",
    "sync_dead_letters",
    "sync_events",
    "sync_audit",
    "restock_monitor",
  ]);
  const KEY_FIELDS = Object.freeze({
    photos: "key",
    sync_meta: "key",
  });
  let initialization;
  let sqlInitialization;
  const assetUrls = new Map();

  global.addEventListener("pagehide", function () {
    assetUrls.forEach(function (url) {
      global.URL.revokeObjectURL(url);
    });
    assetUrls.clear();
  });

  function getEnvironment() {
    const host = global.location.hostname;
    const path = global.location.pathname.replace(/\/+/g, "/");
    const local =
      host === "localhost" || host === "127.0.0.1" || host === "";
    let saved = global.localStorage.getItem("mg_firebase_env");

    if (local && saved === "staging") {
      global.localStorage.removeItem("mg_firebase_env");
      saved = null;
    }

    if (!local && (host.indexOf("staging") !== -1 ||
      host.indexOf("stage") !== -1 ||
      path.indexOf("/staging/") !== -1)) {
      return "staging";
    }
    if (["development", "staging", "production"].indexOf(saved) !== -1) {
      return saved;
    }
    return local ? "development" : "production";
  }

  function getDatabaseFileName(environment) {
    return "malimali-" + environment + ".sqlite";
  }

  function getLockName(environment) {
    return "malimali-sqlite-" + environment;
  }

  function withLock(environment, callback) {
    if (!global.navigator.locks || !global.navigator.locks.request) {
      return Promise.reject(
        new Error("This browser must support Web Locks for safe SQLite access."),
      );
    }
    return global.navigator.locks.request(
      getLockName(environment),
      { mode: "exclusive" },
      callback,
    );
  }

  function getSql() {
    if (!sqlInitialization) {
      if (typeof global.initSqlJs !== "function") {
        return Promise.reject(new Error("The SQLite WASM runtime did not load."));
      }
      sqlInitialization = global.initSqlJs({
        locateFile: function (fileName) {
          return new URL("assets/js/" + fileName, document.baseURI).toString();
        },
      });
    }
    return sqlInitialization;
  }

  async function getOpfsRoot() {
    if (!global.navigator.storage ||
      typeof global.navigator.storage.getDirectory !== "function") {
      throw new Error(
        "This browser does not support persistent SQLite storage (OPFS).",
      );
    }
    return global.navigator.storage.getDirectory();
  }

  async function loadDatabase(SQL, root, fileName) {
    let handle;
    try {
      handle = await root.getFileHandle(fileName);
    } catch (error) {
      if (error && error.name === "NotFoundError") {
        return new SQL.Database();
      }
      throw error;
    }
    const file = await handle.getFile();
    return new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  }

  async function saveDatabase(root, fileName, database) {
    const handle = await root.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();
    await writable.write(database.export());
    await writable.close();
  }

  function createSchema(database) {
    database.run(
      "CREATE TABLE IF NOT EXISTS app_meta (" +
        "meta_key TEXT PRIMARY KEY, meta_value TEXT NOT NULL)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS legacy_records (" +
        "source_db TEXT NOT NULL, store_name TEXT NOT NULL, " +
        "record_key TEXT NOT NULL, payload_json TEXT NOT NULL, " +
        "PRIMARY KEY (source_db, store_name, record_key))",
    );
    database.run(
      "CREATE INDEX IF NOT EXISTS idx_legacy_store " +
        "ON legacy_records (source_db, store_name)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS template_seed_records (" +
        "seed_key TEXT PRIMARY KEY, page TEXT NOT NULL, " +
        "record_index INTEGER NOT NULL, data_json TEXT NOT NULL)",
    );
    database.run(
      "CREATE INDEX IF NOT EXISTS idx_template_seed_page " +
        "ON template_seed_records (page, record_index)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS template_seed_assets (" +
        "asset_path TEXT PRIMARY KEY, mime_type TEXT NOT NULL, " +
        "data BLOB NOT NULL)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS import_log (" +
        "source_db TEXT PRIMARY KEY, completed_at TEXT NOT NULL, " +
        "record_count INTEGER NOT NULL)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS app_records (" +
        "store_name TEXT NOT NULL, record_key TEXT NOT NULL, " +
        "payload_json TEXT NOT NULL, " +
        "PRIMARY KEY (store_name, record_key))",
    );
    database.run(
      "CREATE INDEX IF NOT EXISTS idx_app_records_store " +
        "ON app_records (store_name)",
    );
    database.run(
      "CREATE TABLE IF NOT EXISTS app_sequences (" +
        "store_name TEXT PRIMARY KEY, next_id INTEGER NOT NULL)",
    );
  }

  function queryRows(database, sql, parameters) {
    const statement = database.prepare(sql, parameters || []);
    const rows = [];
    try {
      while (statement.step()) rows.push(statement.getAsObject());
    } finally {
      statement.free();
    }
    return rows;
  }

  function queryValue(database, sql, parameters) {
    const rows = queryRows(database, sql, parameters);
    return rows.length ? rows[0] : null;
  }

  function serializeKey(key) {
    if (key instanceof Date) return key.toISOString();
    return Array.isArray(key) || (key && typeof key === "object")
      ? JSON.stringify(key)
      : String(key);
  }

  function serializeRecord(record) {
    const json = JSON.stringify(record);
    if (typeof json !== "string") {
      throw new Error("An IndexedDB record could not be serialized for SQLite.");
    }
    return json;
  }

  function keyField(storeName) {
    return KEY_FIELDS[storeName] || "id";
  }

  function serializeStoreKey(key) {
    const serialized = JSON.stringify(key);
    if (typeof serialized !== "string") {
      throw new Error("A SQLite record key could not be serialized.");
    }
    return serialized;
  }

  function prepareRecord(database, storeName, record, allowGeneratedKey) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new Error("SQLite records must be plain objects.");
    }
    const field = keyField(storeName);
    const storedRecord = Object.assign({}, record);
    let key = storedRecord[field];
    if ((key === undefined || key === null) && allowGeneratedKey) {
      if (!AUTO_INCREMENT_STORES.has(storeName)) {
        throw new Error("A key is required for the " + storeName + " record.");
      }
      const row = queryValue(
        database,
        "SELECT next_id FROM app_sequences WHERE store_name = ?",
        [storeName],
      );
      key = row ? Number(row.next_id) : 1;
      storedRecord[field] = key;
      database.run(
        "INSERT OR REPLACE INTO app_sequences (store_name, next_id) VALUES (?, ?)",
        [storeName, key + 1],
      );
    }
    if (key === undefined || key === null) {
      throw new Error("A key is required for the " + storeName + " record.");
    }
    return { key: key, storedRecord: storedRecord };
  }

  function updateSequence(database, storeName, key) {
    if (!AUTO_INCREMENT_STORES.has(storeName) ||
      typeof key !== "number" || !Number.isSafeInteger(key) || key < 1) {
      return;
    }
    const row = queryValue(
      database,
      "SELECT next_id FROM app_sequences WHERE store_name = ?",
      [storeName],
    );
    const nextId = Math.max(row ? Number(row.next_id) : 1, key + 1);
    database.run(
      "INSERT OR REPLACE INTO app_sequences (store_name, next_id) VALUES (?, ?)",
      [storeName, nextId],
    );
  }

  function writeStoreRecord(database, storeName, record, insertOnly) {
    const prepared = prepareRecord(
      database,
      storeName,
      record,
      insertOnly,
    );
    const key = serializeStoreKey(prepared.key);
    if (insertOnly) {
      database.run(
        "INSERT INTO app_records (store_name, record_key, payload_json) " +
          "VALUES (?, ?, ?)",
        [storeName, key, serializeRecord(prepared.storedRecord)],
      );
    } else {
      database.run(
        "INSERT OR REPLACE INTO app_records " +
          "(store_name, record_key, payload_json) VALUES (?, ?, ?)",
        [storeName, key, serializeRecord(prepared.storedRecord)],
      );
    }
    updateSequence(database, storeName, prepared.key);
    return prepared.key;
  }

  function readStoreAll(database, storeName) {
    return queryRows(
      database,
      "SELECT payload_json FROM app_records WHERE store_name = ? ORDER BY rowid",
      [storeName],
    ).map(function (row) {
      return JSON.parse(row.payload_json);
    });
  }

  function readStoreOne(database, storeName, key) {
    const row = queryValue(
      database,
      "SELECT payload_json FROM app_records " +
        "WHERE store_name = ? AND record_key = ?",
      [storeName, serializeStoreKey(key)],
    );
    return row ? JSON.parse(row.payload_json) : undefined;
  }

  function syncUuid() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  }

  function syncSlug(value, fallback) {
    return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "") ||
      fallback || "x";
  }

  function syncClientId() {
    const key = "mgs_sync_client_id";
    let clientId = null;
    try {
      clientId = global.localStorage.getItem(key);
      if (!clientId) {
        clientId = syncUuid();
        global.localStorage.setItem(key, clientId);
      }
    } catch (error) {
      clientId = syncUuid();
    }
    return clientId;
  }

  function syncIdentity(storeName, record) {
    if (record.fbId) return String(record.fbId);
    if (storeName === "items") {
      return "itm_" + syncSlug(record.code, "x") + "_" +
        (record.isShoe ? "shoe" : syncSlug(record.variant || record.size, "std"));
    }
    if (storeName === "shoe_sizes") {
      return "sz_" + syncSlug(record.codeSize || record.code + "_" + record.size, "sz");
    }
    if (storeName === "business_days") {
      return "bd_" + String(record.businessDate || record.business_date || "unknown")
        .replace(/[^0-9-]/g, "");
    }
    if (storeName === "wishlist") {
      const timestamp = String(record.createdAt || "").replace(/[^0-9]/g, "").slice(0, 14) || "0";
      return "wish_" + timestamp + "_" + syncSlug(record.name, "w").slice(0, 24);
    }
    if (storeName === "customers" && record.customerId != null) {
      return "cust_" + String(record.customerId);
    }
    if (storeName === "sales") {
      const timestamp = String(record.createdAt || record.date || "")
        .replace(/[^0-9]/g, "").slice(0, 17) || "0";
      return "sale_" + timestamp + "_" + syncSlug(record.itemCode, "x") + "_" +
        Math.round(Number(record.revenue || 0) * 100) + "_" +
        String(record.id || syncUuid());
    }
    if (storeName === "finances") return "fin_" + syncUuid();
    if (storeName === "customer_txns") return "ctxn_" + syncUuid();
    return record.id == null ? "" : String(record.id);
  }

  function sanitizeForSync(value) {
    if (Array.isArray(value)) return value.map(sanitizeForSync);
    if (value && typeof value === "object") {
      if (value instanceof Date) return value.toISOString();
      const result = {};
      Object.keys(value).forEach(function (key) {
        if (key !== "id") result[key] = sanitizeForSync(value[key]);
      });
      return result;
    }
    return value === undefined ? null : value;
  }

  function queueSyncMutation(database, mutation) {
    const storeName = mutation.storeName;
    const operation = mutation.operation;
    const record = mutation.record;
    const identity = syncIdentity(storeName, record);
    if (!identity) throw new Error("A stable sync identity is required for " + storeName + ".");
    const now = new Date().toISOString();
    const clientId = syncClientId();
    const meta = readStoreOne(database, "sync_meta", "state") || {
      key: "state",
      clock: 0,
      clientId: clientId,
      hlc: { wall: 0, counter: 0, clientId: clientId },
    };
    const clock = Math.max(Number(meta.clock) || 0, Number(record._syncVersion) || 0) + 1;
    const previousHlc = meta.hlc || { wall: 0, counter: 0, clientId: clientId };
    const wall = Math.max(Date.now(), Number(previousHlc.wall) || 0);
    const hlc = {
      wall: wall,
      counter: wall === Number(previousHlc.wall || 0)
        ? Number(previousHlc.counter || 0) + 1 : 0,
      clientId: clientId,
    };
    record.fbId = identity;
    record._syncMutationId = syncUuid();
    let payload;
    if (operation === "delete") {
      payload = { fbId: identity, _syncDeleted: true };
    } else {
      record._syncVersion = clock;
      record._syncClient = clientId;
      record._syncUpdatedAt = now;
      record._syncDeleted = false;
      const saved = readStoreOne(database, storeName, mutation.key);
      if (!saved) throw new Error("A syncable record disappeared during its transaction.");
      Object.assign(saved, record);
      if (storeName === "stock_moves" && saved.itemId != null && !saved.itemCode) {
        const item = readStoreAll(database, "items").find(function (entry) {
          return String(entry.id) === String(saved.itemId) ||
            String(entry.code || "") === String(saved.itemId);
        });
        if (item) saved.itemCode = item.code || "";
      }
      writeStoreRecord(database, storeName, saved, false);
      payload = sanitizeForSync(saved);
    }
    payload._syncSchemaVersion = 1;
    payload._syncVersion = clock;
    payload._syncClient = clientId;
    payload._syncUpdatedAt = now;
    payload._hlc = hlc;
    payload._syncMutationId = record._syncMutationId;
    const recordKey = String(identity);
    if (COMPACTABLE_SYNC_STORES.has(storeName)) {
      readStoreAll(database, "sync_queue").forEach(function (entry) {
        if (entry.collection === storeName && entry.recordKey === recordKey &&
          ["pending", "retry"].includes(entry.status || "pending")) {
          database.run(
            "DELETE FROM app_records WHERE store_name = ? AND record_key = ?",
            ["sync_queue", serializeStoreKey(entry.id)],
          );
        }
      });
    }
    writeStoreRecord(database, "sync_meta", Object.assign({}, meta, {
      key: "state",
      clock: clock,
      clientId: clientId,
      hlc: hlc,
      updatedAt: now,
    }), false);
    writeStoreRecord(database, "sync_queue", {
      opId: record._syncMutationId + ":" + clock,
      collection: storeName,
      recordKey: recordKey,
      operation: operation,
      payload: payload,
      createdAt: Date.now(),
      nextAttemptAt: 0,
      attempts: 0,
      status: "pending",
    }, true);
  }

  function importLegacyRecordsToStores(database, environment) {
    const sourceName = getSourceDatabase(environment);
    const migrationKey = "legacy_operational_import:" + sourceName;
    if (queryValue(
      database,
      "SELECT meta_key FROM app_meta WHERE meta_key = ?",
      [migrationKey],
    )) {
      return 0;
    }

    const rows = queryRows(
      database,
      "SELECT store_name, record_key, payload_json FROM legacy_records " +
        "WHERE source_db = ? ORDER BY store_name, record_key",
      [sourceName],
    );
    database.run("BEGIN IMMEDIATE");
    try {
      rows.forEach(function (row) {
        const record = JSON.parse(row.payload_json);
        if (!record || typeof record !== "object" || Array.isArray(record)) {
          throw new Error(
            "Legacy " + row.store_name + " record " + row.record_key +
              " is not a valid object.",
          );
        }
        const field = keyField(row.store_name);
        if (record[field] === undefined || record[field] === null) {
          const parsedKey = Number(row.record_key);
          record[field] = row.record_key !== "" && Number.isSafeInteger(parsedKey)
            ? parsedKey
            : row.record_key;
        }
        const prepared = prepareRecord(database, row.store_name, record, false);
        database.run(
          "INSERT OR IGNORE INTO app_records " +
            "(store_name, record_key, payload_json) VALUES (?, ?, ?)",
          [
            row.store_name,
            serializeStoreKey(prepared.key),
            serializeRecord(prepared.storedRecord),
          ],
        );
        updateSequence(database, row.store_name, prepared.key);
      });
      database.run(
        "INSERT OR REPLACE INTO app_meta (meta_key, meta_value) VALUES (?, ?)",
        [migrationKey, new Date().toISOString()],
      );
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
    return rows.length;
  }

  function createStoreTransaction(database, options) {
    const mutations = new Map();
    const suppressSync = options && options.suppressSync === true;
    function recordMutation(storeName, operation, key, record) {
      if (suppressSync || !SYNCABLE_STORES.has(storeName) || !record) return;
      const identity = syncIdentity(storeName, record);
      if (!identity) throw new Error("A stable sync identity is required for " + storeName + ".");
      mutations.set(storeName + ":" + identity, {
        storeName: storeName,
        operation: operation,
        key: key,
        record: record,
      });
    }
    return Object.freeze({
      getAll: function (storeName) {
        return readStoreAll(database, storeName);
      },
      get: function (storeName, key) {
        return readStoreOne(database, storeName, key);
      },
      add: function (storeName, record) {
        const key = writeStoreRecord(database, storeName, record, true);
        recordMutation(storeName, "upsert", key,
          readStoreOne(database, storeName, key));
        return key;
      },
      put: function (storeName, record) {
        const key = writeStoreRecord(database, storeName, record, false);
        recordMutation(storeName, "upsert", key,
          readStoreOne(database, storeName, key));
        return key;
      },
      delete: function (storeName, key) {
        const previous = readStoreOne(database, storeName, key);
        database.run(
          "DELETE FROM app_records WHERE store_name = ? AND record_key = ?",
          [storeName, serializeStoreKey(key)],
        );
        recordMutation(storeName, "delete", key, previous);
      },
      clear: function (storeName) {
        readStoreAll(database, storeName).forEach(function (record) {
          recordMutation(storeName, "delete", record.id, record);
        });
        database.run("DELETE FROM app_records WHERE store_name = ?", [storeName]);
      },
      flushSync: function () {
        mutations.forEach(function (mutation) {
          queueSyncMutation(database, mutation);
        });
        return mutations.size > 0;
      },
    });
  }

  function openLegacyDatabase(name) {
    return new Promise(function (resolve, reject) {
      let missing = false;
      let request;
      try {
        request = global.indexedDB.open(name);
      } catch (error) {
        reject(error);
        return;
      }

      request.onupgradeneeded = function (event) {
        if (event.oldVersion === 0) {
          missing = true;
          event.target.transaction.abort();
        }
      };
      request.onsuccess = function () {
        if (missing) {
          request.result.close();
          resolve(null);
          return;
        }
        resolve(request.result);
      };
      request.onerror = function () {
        if (missing) {
          resolve(null);
        } else {
          reject(request.error || new Error("Could not open the legacy inventory database."));
        }
      };
      request.onblocked = function () {
        reject(new Error("The legacy inventory database is blocked by another tab."));
      };
    });
  }

  function readLegacyLocalPhotos() {
    const records = [];
    for (let index = 0; index < global.localStorage.length; index += 1) {
      const localKey = global.localStorage.key(index);
      if (!localKey) continue;
      const itemPhoto = localKey.indexOf("item_photo_") === 0;
      const wishPhoto = localKey.indexOf("wish_photo_") === 0;
      if (!itemPhoto && !wishPhoto) continue;

      const dataUrl = global.localStorage.getItem(localKey);
      if (!dataUrl) continue;
      const key = (itemPhoto ? "item_" : "wish_") +
        localKey.slice(itemPhoto ? "item_photo_".length : "wish_photo_".length);
      records.push({
        storeName: "photos",
        recordKey: key,
        payload: serializeRecord({
          key: key,
          dataUrl: dataUrl,
          mime: (dataUrl.match(/^data:([^;]+);/) || [])[1] || "image/jpeg",
          updatedAt: new Date().toISOString(),
        }),
      });
    }
    return records;
  }

  async function readLegacyRecords(databaseName) {
    if (!global.indexedDB) {
      throw new Error("IndexedDB is unavailable for importing existing MaliMali records.");
    }
    const source = await openLegacyDatabase(databaseName);
    const localPhotos = readLegacyLocalPhotos();
    if (!source) return localPhotos.length ? localPhotos : null;

    const storeNames = Array.from(source.objectStoreNames);
    if (!storeNames.length) {
      source.close();
      return localPhotos;
    }

    return new Promise(function (resolve, reject) {
      let transaction;
      const records = [];
      let settled = false;

      function fail(error) {
        if (settled) return;
        settled = true;
        source.close();
        reject(error);
      }

      try {
        transaction = source.transaction(storeNames, "readonly");
        storeNames.forEach(function (storeName) {
          const store = transaction.objectStore(storeName);
          const keysRequest = store.getAllKeys();
          const valuesRequest = store.getAll();
          let keys;
          let values;

          function collect() {
            if (!keys || !values) return;
            values.forEach(function (value, index) {
              records.push({
                storeName: storeName,
                recordKey: serializeKey(keys[index]),
                payload: serializeRecord(value),
              });
            });
          }

          keysRequest.onsuccess = function () {
            keys = keysRequest.result || [];
            collect();
          };
          valuesRequest.onsuccess = function () {
            values = valuesRequest.result || [];
            collect();
          };
          keysRequest.onerror = function () {
            fail(keysRequest.error || new Error("Could not read keys from " + storeName + "."));
          };
          valuesRequest.onerror = function () {
            fail(valuesRequest.error || new Error("Could not read records from " + storeName + "."));
          };
        });
      } catch (error) {
        fail(error);
        return;
      }

      transaction.oncomplete = function () {
        if (settled) return;
        settled = true;
        source.close();
        resolve(records.concat(localPhotos));
      };
      transaction.onerror = function () {
        fail(transaction.error || new Error("Could not read the legacy inventory database."));
      };
      transaction.onabort = function () {
        fail(transaction.error || new Error("The legacy inventory read was aborted."));
      };
    });
  }

  function insertLegacyRecords(database, sourceName, records) {
    database.run("BEGIN IMMEDIATE");
    try {
      const statement = database.prepare(
        "INSERT OR IGNORE INTO legacy_records " +
          "(source_db, store_name, record_key, payload_json) VALUES (?, ?, ?, ?)",
      );
      try {
        records.forEach(function (record) {
          statement.run([
            sourceName,
            record.storeName,
            record.recordKey,
            record.payload,
          ]);
        });
      } finally {
        statement.free();
      }
      database.run(
        "INSERT INTO import_log (source_db, completed_at, record_count) " +
          "VALUES (?, ?, ?)",
        [sourceName, new Date().toISOString(), records.length],
      );
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
  }

  async function importLegacyDatabase(database, environment) {
    const sourceName = {
      development: "InventoryApp_dev",
      staging: "InventoryApp_staging",
      production: "InventoryApp",
    }[environment];
    const imported = queryValue(
      database,
      "SELECT source_db FROM import_log WHERE source_db = ?",
      [sourceName],
    );
    if (imported) return 0;

    const records = await readLegacyRecords(sourceName);
    if (!records) return 0;
    insertLegacyRecords(database, sourceName, records);
    return records.length;
  }

  function mimeType(path) {
    const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    return {
      gif: "image/gif",
      jpeg: "image/jpeg",
      jpg: "image/jpeg",
      png: "image/png",
      webp: "image/webp",
    }[extension] || "application/octet-stream";
  }

  async function fetchSeed() {
    const response = await global.fetch("assets/data/template-seed.json");
    if (!response.ok) {
      throw new Error("Could not load template seed data (" + response.status + ").");
    }
    const seed = await response.json();
    if (!seed || seed.version !== SEED_VERSION ||
      !Array.isArray(seed.pages) || !Array.isArray(seed.assets)) {
      throw new Error("The template seed data has an unsupported format or version.");
    }
    return seed;
  }

  async function fetchSeedAssets(paths) {
    return Promise.all(
      paths.map(async function (path) {
        if (
          typeof path !== "string" ||
          !path.startsWith("assets/") ||
          path.indexOf("..") !== -1
        ) {
          throw new Error("The template seed contains an invalid picture path.");
        }
        const response = await global.fetch(path);
        if (!response.ok) {
          throw new Error("Could not load template picture " + path + ".");
        }
        return {
          path: path,
          mime: response.headers.get("content-type") || mimeType(path),
          data: new Uint8Array(await response.arrayBuffer()),
        };
      }),
    );
  }

  function insertTemplateSeed(database, seed, assets) {
    database.run("BEGIN IMMEDIATE");
    try {
      database.run("DELETE FROM template_seed_records");
      database.run("DELETE FROM template_seed_assets");
      const recordStatement = database.prepare(
        "INSERT INTO template_seed_records " +
          "(seed_key, page, record_index, data_json) VALUES (?, ?, ?, ?)",
      );
      try {
        seed.pages.forEach(function (page) {
          if (!page || typeof page.page !== "string" || !Array.isArray(page.records)) {
            throw new Error("The template seed contains an invalid record group.");
          }
          page.records.forEach(function (record, index) {
            recordStatement.run([
              String(record.id),
              page.page,
              index,
              JSON.stringify(record),
            ]);
          });
        });
      } finally {
        recordStatement.free();
      }

      const assetStatement = database.prepare(
        "INSERT INTO template_seed_assets (asset_path, mime_type, data) VALUES (?, ?, ?)",
      );
      try {
        assets.forEach(function (asset) {
          assetStatement.run([asset.path, asset.mime, asset.data]);
        });
      } finally {
        assetStatement.free();
      }

      database.run(
        "INSERT OR REPLACE INTO app_meta (meta_key, meta_value) VALUES (?, ?)",
        ["template_seed_version", String(seed.version)],
      );
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
  }

  async function seedDevelopmentDatabase(database, environment) {
    if (environment !== "development") return 0;
    const row = queryValue(
      database,
      "SELECT meta_value FROM app_meta WHERE meta_key = ?",
      ["template_seed_version"],
    );
    const currentVersion = row ? Number(row.meta_value) : 0;
    if (currentVersion > SEED_VERSION) {
      throw new Error("The local database has a newer template seed version.");
    }
    if (currentVersion === SEED_VERSION) return 0;

    const seed = await fetchSeed();
    const assets = await fetchSeedAssets(seed.assets);
    const recordCount = seed.pages.reduce(function (total, page) {
      return total + page.records.length;
    }, 0);
    insertTemplateSeed(database, seed, assets);
    return recordCount;
  }

  function operationalSeedDate(offsetDays) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Africa/Nairobi",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const values = {};
    parts.forEach(function (part) {
      values[part.type] = part.value;
    });
    return new Date(Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day) + offsetDays,
      12,
    )).toISOString().slice(0, 10);
  }

  function operationalSeedTimestamp(date, time) {
    return new Date(date + "T" + time + ":00+03:00").toISOString();
  }

  function operationalSeedMoney(value) {
    return Math.round(Number(value || 0) * 100) / 100;
  }

  function operationalSeedPhotoUrl(label, color) {
    const safeColor = /^#[0-9a-f]{6}$/i.test(color) ? color : "#475569";
    const safeLabel = String(label).replace(/[&<>"]/g, function (character) {
      return {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
      }[character];
    });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320" viewBox="0 0 480 320">' +
      '<rect width="480" height="320" rx="24" fill="' + safeColor + '"/>' +
      '<circle cx="240" cy="112" r="52" fill="#ffffff" fill-opacity=".18"/>' +
      '<path d="M206 112h68m-34-34v68" stroke="#fff" stroke-width="10" stroke-linecap="round"/>' +
      '<text x="240" y="235" text-anchor="middle" fill="#fff" font-family="Arial,sans-serif" ' +
      'font-size="26" font-weight="700">' + safeLabel + "</text></svg>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }

  async function seedOperationalDatabase(database, environment) {
    if (environment !== "development" && environment !== "staging") return 0;

    const marker = queryValue(
      database,
      "SELECT meta_value FROM app_meta WHERE meta_key = ?",
      ["operational_demo_seed_version"],
    );
    const currentVersion = marker ? Number(marker.meta_value) : 0;
    if (currentVersion > OPERATIONAL_SEED_VERSION) {
      throw new Error("The local database has a newer operational demo seed version.");
    }
    if (currentVersion === OPERATIONAL_SEED_VERSION) return 0;

    const stores = createStoreTransaction(database, { suppressSync: true });
    if (!marker && OPERATIONAL_SEED_STORES.some(function (storeName) {
      return stores.getAll(storeName).length > 0;
    })) {
      return 0;
    }

    const seedUrl = new URL(
      "./assets/data/malimali-operational-seed.json",
      global.location.href,
    ).toString();
    const response = await global.fetch(seedUrl, { cache: "no-cache" });
    if (!response.ok) {
      throw new Error("Could not load operational demo seed: HTTP " + response.status + ".");
    }
    const seed = await response.json();
    if (!seed || seed.version !== OPERATIONAL_SEED_VERSION ||
      !Array.isArray(seed.types) || !Array.isArray(seed.items) ||
      !Array.isArray(seed.customers) ||
      !Array.isArray(seed.sales) || !Array.isArray(seed.finances) ||
      !Array.isArray(seed.businessDays) || !Array.isArray(seed.wishlist) ||
      !Array.isArray(seed.customerTransactions) || !Array.isArray(seed.photos)) {
      throw new Error("The operational demo seed has an unsupported or incomplete format.");
    }

    database.run("BEGIN IMMEDIATE");
    let insertedCount = 0;
    try {
      function existingDemoRecord(storeName, seedKey) {
        return stores.getAll(storeName).find(function (record) {
          return record._demoSeedKey === seedKey;
        }) || null;
      }

      function addDemoRecord(storeName, seedKey, record) {
        const existing = existingDemoRecord(storeName, seedKey);
        if (existing) return existing;
        const tagged = Object.assign({}, record, {
          _demoSeedKey: seedKey,
          _demoSeedVersion: seed.version,
        });
        const id = stores.add(storeName, tagged);
        insertedCount += 1;
        return stores.get(storeName, id);
      }

      function dateForDaysAgo(daysAgo) {
        return operationalSeedDate(-Number(daysAgo || 0));
      }

      seed.types.forEach(function (definition) {
        const existing = stores.getAll("types").some(function (type) {
          return String(type.name || "").toLowerCase() ===
            String(definition.name || "").toLowerCase();
        });
        if (existing) return;
        addDemoRecord("types", "type:" + definition.name.toLowerCase(), {
          name: definition.name,
          emoji: definition.emoji || "📦",
          color: definition.color || "#1e293b",
          active: true,
          parentId: null,
          isFootwear: definition.isFootwear === true,
          sortOrder: Number(definition.sortOrder || 0),
        });
      });

      const itemDefinitions = new Map(seed.items.map(function (item) {
        return [item.key, item];
      }));
      const customers = new Map();
      seed.customers.forEach(function (definition) {
        const record = addDemoRecord("customers", "customer:" + definition.key, {
          customerId: definition.customerId,
          name: definition.name,
          phone: definition.phone || "",
          email: definition.email || "",
          totalTaken: 0,
          totalReturns: 0,
          totalPaid: 0,
          balance: 0,
          createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          createdBy: "sample-seed",
        });
        customers.set(definition.key, record);
      });

      const itemRecords = new Map();
      const sizeRecords = new Map();
      seed.items.forEach(function (definition) {
        if (definition.brand && !stores.getAll("brands").some(function (brand) {
          return String(brand.name || "").toLowerCase() === definition.brand.toLowerCase();
        })) {
          addDemoRecord("brands", "brand:" + definition.brand.toLowerCase(), {
            name: definition.brand,
            active: true,
            createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          });
        }

        const prior = existingDemoRecord("items", "item:" + definition.key);
        if (!prior && stores.getAll("items").some(function (item) {
          return String(item.code || "").toLowerCase() === definition.code.toLowerCase();
        })) {
          throw new Error("Operational demo seed item code already exists: " + definition.code + ".");
        }
        const sizes = Array.isArray(definition.sizes) ? definition.sizes : [];
        const initialQty = definition.mode === "record" ? 0 :
          sizes.length ? sizes.reduce(function (sum, size) {
            return sum + Number(size.qty || 0);
          }, 0) : Number(definition.qty || 0);
        const item = prior || addDemoRecord("items", "item:" + definition.key, {
          code: definition.code,
          name: definition.name,
          type: definition.type,
          category: definition.type,
          brand: definition.brand || "",
          variant: definition.variantType || "",
          variantType: definition.variantType || "",
          unit: definition.unit || "pcs",
          description: definition.description || "",
          buyPrice: Number(definition.buyPrice),
          sellPrice: Number(definition.sellPrice),
          profit: Number(definition.sellPrice) - Number(definition.buyPrice),
          qty: initialQty,
          qtyCache: initialQty,
          minQty: Number(definition.minQty || 0),
          isRecord: definition.mode === "record",
          isShoe: definition.mode === "shoe",
          hasVariants: definition.mode === "variants",
          active: true,
          createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          updatedAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          updatedBy: "sample-seed",
        });
        itemRecords.set(definition.key, item);

        sizes.forEach(function (sizeDefinition) {
          const sizeKey = definition.key + ":" + sizeDefinition.key;
          const existingSize = existingDemoRecord("shoe_sizes", "size:" + sizeKey);
          const sizeRecord = existingSize || addDemoRecord("shoe_sizes", "size:" + sizeKey, {
            itemId: item.id,
            itemCode: item.code,
            codeSize: item.code + "_" + sizeDefinition.label,
            size: definition.mode === "shoe"
              ? Number(sizeDefinition.label) : sizeDefinition.label,
            sizeGroup: definition.mode === "variants" ? sizeDefinition.label : "",
            buyPrice: Number(sizeDefinition.buyPrice == null
              ? definition.buyPrice : sizeDefinition.buyPrice),
            sellPrice: Number(sizeDefinition.sellPrice == null
              ? definition.sellPrice : sizeDefinition.sellPrice),
            qty: Number(sizeDefinition.qty || 0),
            qtyCache: Number(sizeDefinition.qty || 0),
            profit: Number(definition.sellPrice) - Number(definition.buyPrice),
            createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
            updatedAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          });
          sizeRecords.set(sizeKey, sizeRecord);
        });
      });

      seed.photos.forEach(function (photo) {
        const item = itemRecords.get(photo.item);
        if (!item) throw new Error("Operational demo photo refers to an unknown item.");
        const key = "item_" + item.id;
        if (!stores.get("photos", key)) {
          stores.put("photos", {
            key: key,
            dataUrl: operationalSeedPhotoUrl(photo.label || item.name, photo.color),
            mime: "image/svg+xml",
            updatedAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
            _demoSeedKey: "photo:" + photo.item,
            _demoSeedVersion: seed.version,
          });
          insertedCount += 1;
        }
      });

      const saleRecords = [];
      seed.sales.forEach(function (definition) {
        const itemDefinition = itemDefinitions.get(definition.item);
        const item = itemRecords.get(definition.item);
        if (!itemDefinition || !item) {
          throw new Error("Operational demo sale refers to an unknown item.");
        }
        const sizeKey = definition.size == null ? null :
          itemDefinition.key + ":" + String(definition.size);
        const size = sizeKey == null ? null : sizeRecords.get(sizeKey);
        if (definition.size != null && !size) {
          throw new Error("Operational demo sale refers to an unknown size or variant.");
        }
        const customer = definition.customer ? customers.get(definition.customer) : null;
        if (definition.customer && !customer) {
          throw new Error("Operational demo sale refers to an unknown customer.");
        }
        const qty = Number(definition.qty);
        const unitPrice = Number(size ? size.sellPrice : item.sellPrice);
        const buyPrice = Number(size ? size.buyPrice : item.buyPrice);
        const revenue = operationalSeedMoney(qty * unitPrice);
        const payments = (definition.payments || []).map(function (payment) {
          return {
            method: String(payment.method),
            amount: operationalSeedMoney(payment.amount),
          };
        });
        const paid = payments.reduce(function (sum, payment) {
          return sum + payment.amount;
        }, 0);
        if (definition.paymentMethod !== "credit" &&
          operationalSeedMoney(paid) !== revenue) {
          throw new Error("Operational demo payment totals do not match sale revenue.");
        }
        const date = dateForDaysAgo(definition.daysAgo);
        const timestamp = operationalSeedTimestamp(date, definition.time || "10:00");
        const saved = addDemoRecord("sales", "sale:" + definition.key, {
          itemId: item.id,
          itemCode: item.code,
          itemName: item.name + (size ? " · " + size.size : ""),
          sizeId: size ? size.id : null,
          size: size ? size.size : null,
          qty: qty,
          priceUsed: unitPrice,
          buyPrice: buyPrice,
          revenue: revenue,
          profit: operationalSeedMoney(revenue - qty * buyPrice),
          businessDate: date,
          date: timestamp,
          soldBy: "sample-clerk",
          paymentMethod: definition.paymentMethod,
          paymentBreakdown: payments,
          customerId: customer ? String(customer.customerId || customer.id) : null,
          isRecord: item.isRecord === true,
        });
        saleRecords.push(saved);

        if (definition.paymentMethod === "credit" && customer) {
          const transaction = addDemoRecord(
            "customer_txns",
            "credit-sale:" + definition.key,
            {
              customerId: String(customer.customerId || customer.id),
              customerName: customer.name || "",
              type: "item",
              itemName: saved.itemName,
              qty: qty,
              unitPrice: unitPrice,
              totalValue: revenue,
              amount: revenue,
              paymentMethod: "credit",
              date: date,
              note: "Credit sale " + saved.id,
              sourceSaleId: saved.id,
              createdAt: timestamp,
              createdBy: saved.soldBy,
            },
          );
          if (saved.customerTxnId !== transaction.id) {
            saved.customerTxnId = transaction.id;
            stores.put("sales", saved);
          }
        }

        if (itemDefinition.mode !== "record") {
          const moveId = "demo-seed:sale:" + definition.key;
          addDemoRecord("stock_moves", "sale:" + definition.key, {
            id: moveId,
            itemId: String(item.id),
            sizeId: size ? String(size.id) : null,
            delta: -qty,
            reason: "sale",
            refId: "sale:" + saved.id,
            actor: saved.soldBy,
            source: "sample-seed",
            createdAt: timestamp,
          });
        }
      });

      seed.items.forEach(function (definition) {
        const item = itemRecords.get(definition.key);
        if (definition.mode === "record") return;
        const matchingSales = seed.sales.filter(function (sale) {
          return sale.item === definition.key;
        });
        const sizes = Array.isArray(definition.sizes) ? definition.sizes : [];
        if (sizes.length) {
          sizes.forEach(function (sizeDefinition) {
            const size = sizeRecords.get(definition.key + ":" + sizeDefinition.key);
            const sold = matchingSales.filter(function (sale) {
              return String(sale.size) === String(sizeDefinition.label);
            }).reduce(function (sum, sale) { return sum + Number(sale.qty || 0); }, 0);
            const openingQty = Number(size.qty || 0) + sold;
            if (openingQty > 0) {
              addDemoRecord("stock_moves", "opening:" + definition.key + ":" + sizeDefinition.key, {
                id: "demo-seed:opening:" + definition.key + ":" + sizeDefinition.key,
                itemId: String(item.id),
                sizeId: String(size.id),
                delta: openingQty,
                reason: "opening",
                refId: "demo-seed:opening:" + definition.key,
                actor: "sample-seed",
                source: "sample-seed",
                createdAt: operationalSeedTimestamp(
                  operationalSeedDate(-30),
                  "08:00",
                ),
              });
            }
          });
          return;
        }
        const sold = matchingSales.reduce(function (sum, sale) {
          return sum + Number(sale.qty || 0);
        }, 0);
        const openingQty = Number(item.qty || 0) + sold;
        if (openingQty > 0) {
          addDemoRecord("stock_moves", "opening:" + definition.key, {
            id: "demo-seed:opening:" + definition.key,
            itemId: String(item.id),
            sizeId: null,
            delta: openingQty,
            reason: "opening",
            refId: "demo-seed:opening:" + definition.key,
            actor: "sample-seed",
            source: "sample-seed",
            createdAt: operationalSeedTimestamp(
              operationalSeedDate(-30),
              "08:00",
            ),
          });
        }
      });

      const financeRecords = [];
      seed.finances.forEach(function (definition) {
        const date = dateForDaysAgo(definition.daysAgo);
        const timestamp = operationalSeedTimestamp(date, definition.time || "09:00");
        financeRecords.push(addDemoRecord("finances", "finance:" + definition.key, {
          type: definition.type,
          amount: operationalSeedMoney(definition.amount),
          description: definition.description,
          date: timestamp,
          createdBy: "sample-manager",
        }));
      });

      if (seed.budget && !existingDemoRecord("purchase_budgets", "budget:main")) {
        addDemoRecord("purchase_budgets", "budget:main", {
          name: seed.budget.name,
          amount: operationalSeedMoney(seed.budget.amount),
          startDate: operationalSeedDate(0),
          endDate: operationalSeedDate(30),
          status: "active",
          purchaseHistory: [],
          createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          createdBy: "sample-manager",
        });
      }
      const budget = existingDemoRecord("purchase_budgets", "budget:main");
      seed.wishlist.forEach(function (definition) {
        addDemoRecord("wishlist", "wish:" + definition.key, {
          name: definition.name,
          type: definition.type,
          category: definition.type,
          qty: Number(definition.qty),
          unit: "Pcs",
          estimatedCost: operationalSeedMoney(definition.estimatedCost),
          note: definition.note || "",
          status: "planned",
          purchaseBudgetId: budget ? budget.id : null,
          createdAt: operationalSeedTimestamp(operationalSeedDate(0), "08:00"),
          createdBy: "sample-manager",
        });
      });

      seed.customerTransactions.forEach(function (definition) {
        const customer = customers.get(definition.customer);
        if (!customer) throw new Error("Operational account entry refers to an unknown customer.");
        const date = dateForDaysAgo(definition.daysAgo);
        const timestamp = operationalSeedTimestamp(date, definition.time || "12:00");
        const isPayment = definition.type === "payment";
        const quantity = isPayment ? 0 : Number(definition.quantity);
        const unitPrice = isPayment ? 0 : operationalSeedMoney(definition.unitPrice);
        const totalValue = isPayment
          ? 0 : operationalSeedMoney(quantity * unitPrice);
        const amount = isPayment
          ? operationalSeedMoney(definition.amount) : totalValue;
        addDemoRecord("customer_txns", "account:" + definition.key, {
          customerId: String(customer.customerId || customer.id),
          customerName: customer.name || "",
          type: definition.type,
          itemName: isPayment ? "" : definition.description,
          qty: quantity,
          unitPrice: unitPrice,
          totalValue: totalValue,
          amount: amount,
          paymentMethod: isPayment ? definition.paymentMethod || "Cash" : "",
          note: definition.note || "",
          date: date,
          createdAt: timestamp,
          createdBy: "sample-manager",
        });
      });

      customers.forEach(function (customer) {
        const customerId = String(customer.customerId || customer.id);
        const transactions = stores.getAll("customer_txns").filter(function (entry) {
          return String(entry.customerId) === customerId && !entry.voided;
        });
        customer.totalTaken = operationalSeedMoney(transactions
          .filter(function (entry) { return entry.type === "item"; })
          .reduce(function (sum, entry) {
            return sum + Number(entry.totalValue || entry.amount || 0);
          }, 0));
        customer.totalReturns = operationalSeedMoney(transactions
          .filter(function (entry) { return entry.type === "return"; })
          .reduce(function (sum, entry) {
            return sum + Number(entry.totalValue || entry.amount || 0);
          }, 0));
        customer.totalPaid = operationalSeedMoney(transactions
          .filter(function (entry) { return entry.type === "payment"; })
          .reduce(function (sum, entry) { return sum + Number(entry.amount || 0); }, 0));
        customer.balance = operationalSeedMoney(
          customer.totalTaken - customer.totalReturns - customer.totalPaid,
        );
        customer.lastDate = transactions.reduce(function (latest, entry) {
          return String(entry.date || "") > latest ? String(entry.date || "") : latest;
        }, "");
        stores.put("customers", customer);
      });

      seed.businessDays.forEach(function (definition) {
        const date = dateForDaysAgo(definition.daysAgo);
        const opening = {
          cash: operationalSeedMoney(definition.opening.cash),
          till: operationalSeedMoney(definition.opening.till),
          mpesa: operationalSeedMoney(definition.opening.mpesa),
        };
        opening.total = opening.cash + opening.till + opening.mpesa;
        const daySales = saleRecords.filter(function (sale) {
          return sale.businessDate === date;
        });
        const paymentTotals = { cash: 0, till: 0, mpesa: 0 };
        daySales.forEach(function (sale) {
          (sale.paymentBreakdown || []).forEach(function (payment) {
            if (Object.prototype.hasOwnProperty.call(paymentTotals, payment.method)) {
              paymentTotals[payment.method] += Number(payment.amount || 0);
            }
          });
        });
        const financeForDay = financeRecords.filter(function (entry) {
          return String(entry.date || "").slice(0, 10) === date;
        });
        const financeTotals = financeForDay.reduce(function (totals, entry) {
          const amount = Number(entry.amount || 0);
          if (entry.type === "investment") {
            totals.investments += amount;
            totals.injected += amount;
          } else if (entry.type === "expense") totals.expenses += amount;
          else if (entry.type === "withdrawal") totals.withdrawn += amount;
          return totals;
        }, { investments: 0, expenses: 0, withdrawn: 0, injected: 0 });
        const revenue = operationalSeedMoney(daySales.reduce(function (sum, sale) {
          return sum + Number(sale.revenue || 0);
        }, 0));
        const profit = operationalSeedMoney(daySales.reduce(function (sum, sale) {
          return sum + Number(sale.profit || 0);
        }, 0));
        const itemsSold = daySales.reduce(function (sum, sale) {
          return sum + Number(sale.qty || 0);
        }, 0);
        const day = {
          businessDate: date,
          status: definition.status,
          openedBy: "sample-manager",
          opened_at: operationalSeedTimestamp(date, definition.openedAt || "08:00"),
          float: opening.cash,
          openingStockCost: seed.items.reduce(function (sum, itemDefinition) {
            const item = itemRecords.get(itemDefinition.key);
            return sum + Number(item.buyPrice || 0) * Number(item.qty || 0);
          }, 0),
          openingStockRetail: seed.items.reduce(function (sum, itemDefinition) {
            const item = itemRecords.get(itemDefinition.key);
            return sum + Number(item.sellPrice || 0) * Number(item.qty || 0);
          }, 0),
        };
        if (definition.status === "OPEN") {
          day.reconciliation = {
            step: "opening_locked",
            date: date,
            lockedAt: day.opened_at,
            opening: opening,
          };
        } else {
          const received = paymentTotals.cash + paymentTotals.till + paymentTotals.mpesa;
          const closing = {
            injected: operationalSeedMoney(financeTotals.injected),
            cash: operationalSeedMoney(
              opening.cash + paymentTotals.cash + financeTotals.injected -
              financeTotals.expenses - financeTotals.withdrawn,
            ),
            till: operationalSeedMoney(opening.till + paymentTotals.till),
            mpesa: operationalSeedMoney(opening.mpesa + paymentTotals.mpesa),
            expenses: operationalSeedMoney(financeTotals.expenses),
            withdrawn: operationalSeedMoney(financeTotals.withdrawn),
          };
          const expected = operationalSeedMoney(opening.total + received);
          const actual = operationalSeedMoney(closing.injected + closing.cash +
            closing.till + closing.mpesa + closing.expenses + closing.withdrawn);
          const analysis = {
            openingTotal: opening.total,
            expectedTotal: expected,
            actualTotal: actual,
            variance: operationalSeedMoney(actual - expected),
            netMovement: operationalSeedMoney(received + closing.injected -
              closing.expenses - closing.withdrawn),
          };
          day.closedBy = "sample-manager";
          day.closed_at = operationalSeedTimestamp(date, definition.closedAt || "18:00");
          day.salesRevenue = revenue;
          day.salesProfit = profit;
          day.itemsSold = itemsSold;
          day.saleCount = daySales.length;
          day.cashCounted = closing.cash;
          day.expectedCash = operationalSeedMoney(opening.cash + paymentTotals.cash);
          day.cashVariance = operationalSeedMoney(closing.cash - day.expectedCash);
          day.financesSummary = {
            investments: operationalSeedMoney(financeTotals.investments),
            expenses: operationalSeedMoney(financeTotals.expenses),
            withdrawals: operationalSeedMoney(financeTotals.withdrawn),
            injected: operationalSeedMoney(financeTotals.injected),
            withdrawn: operationalSeedMoney(financeTotals.withdrawn),
          };
          day.reconciliation = {
            step: "reconciled",
            date: date,
            lockedAt: day.opened_at,
            reconciledAt: day.closed_at,
            opening: opening,
            closing: closing,
            system: {
              cashRevenue: operationalSeedMoney(paymentTotals.cash),
              mpesaRevenue: operationalSeedMoney(paymentTotals.mpesa),
              tillRevenue: operationalSeedMoney(paymentTotals.till),
              receivedRevenue: operationalSeedMoney(received),
              totalRevenue: revenue,
              totalProfit: profit,
              unknownProfitCount: 0,
              salesCount: daySales.length,
              itemsSold: itemsSold,
              margin: revenue ? profit / revenue * 100 : 0,
            },
            analysis: analysis,
          };
        }
        addDemoRecord("business_days", "business-day:" + definition.key, day);
      });

      database.run(
        "INSERT OR REPLACE INTO app_meta (meta_key, meta_value) VALUES (?, ?)",
        ["operational_demo_seed_version", String(seed.version)],
      );
      database.run("COMMIT");
    } catch (error) {
      database.run("ROLLBACK");
      throw error;
    }
    return insertedCount;
  }

  async function initializeDatabase(environment) {
    const SQL = await getSql();
    const root = await getOpfsRoot();
    const fileName = getDatabaseFileName(environment);
    return withLock(environment, async function () {
      const database = await loadDatabase(SQL, root, fileName);
      try {
        createSchema(database);
        const importedRecords = await importLegacyDatabase(database, environment);
        const operationalRecords = importLegacyRecordsToStores(
          database,
          environment,
        );
        const seededRecords = await seedDevelopmentDatabase(database, environment);
        const operationalSeededRecords = await seedOperationalDatabase(
          database,
          environment,
        );
        await saveDatabase(root, fileName, database);
        return {
          environment: environment,
          databaseFile: fileName,
          importedRecords: importedRecords,
          operationalRecords: operationalRecords,
          seededRecords: seededRecords,
          operationalSeededRecords: operationalSeededRecords,
        };
      } finally {
        database.close();
      }
    });
  }

  function initialize() {
    if (!initialization) {
      const environment = getEnvironment();
      initialization = initializeDatabase(environment).catch(function (error) {
        initialization = null;
        throw error;
      });
    }
    return initialization;
  }

  async function withDatabase(callback) {
    const details = await initialize();
    const SQL = await getSql();
    const root = await getOpfsRoot();
    return withLock(details.environment, async function () {
      const database = await loadDatabase(
        SQL,
        root,
        getDatabaseFileName(details.environment),
      );
      try {
        return callback(database, details);
      } finally {
        database.close();
      }
    });
  }

  function readLegacyStores(storeNames) {
    return withDatabase(function (database, details) {
      const result = {};
      storeNames.forEach(function (storeName) {
        result[storeName] = queryRows(
          database,
          "SELECT payload_json FROM legacy_records " +
            "WHERE source_db = ? AND store_name = ? ORDER BY record_key",
          [getSourceDatabase(details.environment), storeName],
        ).map(function (row) {
          return JSON.parse(row.payload_json);
        });
      });
      return result;
    });
  }

  function getSourceDatabase(environment) {
    return {
      development: "InventoryApp_dev",
      staging: "InventoryApp_staging",
      production: "InventoryApp",
    }[environment];
  }

  function readTemplatePage(pageName) {
    return withDatabase(function (database, details) {
      if (details.environment !== "development") return [];
      return queryRows(
        database,
        "SELECT data_json FROM template_seed_records " +
          "WHERE page = ? ORDER BY record_index",
        [pageName],
      ).map(function (row) {
        return JSON.parse(row.data_json);
      });
    });
  }

  function getSeedAssetUrl(path) {
    if (assetUrls.has(path)) return Promise.resolve(assetUrls.get(path));
    return withDatabase(function (database, details) {
      if (details.environment !== "development") return null;
      const row = queryValue(
        database,
        "SELECT mime_type, data FROM template_seed_assets WHERE asset_path = ?",
        [path],
      );
      if (!row || !row.data) return null;
      const url = URL.createObjectURL(
        new Blob([row.data], { type: row.mime_type }),
      );
      assetUrls.set(path, url);
      return url;
    });
  }

  function readStores(storeNames) {
    if (!Array.isArray(storeNames)) {
      return Promise.reject(new Error("Store names must be provided as an array."));
    }
    return withDatabase(function (database) {
      const result = {};
      storeNames.forEach(function (storeName) {
        result[storeName] = readStoreAll(database, storeName);
      });
      return result;
    });
  }

  function getAll(storeName) {
    return withDatabase(function (database) {
      return readStoreAll(database, storeName);
    });
  }

  function get(storeName, key) {
    return withDatabase(function (database) {
      return readStoreOne(database, storeName, key);
    });
  }

  function add(storeName, record) {
    return runStoreTransaction(function (stores) {
      return stores.add(storeName, record);
    });
  }

  function put(storeName, record) {
    return runStoreTransaction(function (stores) {
      return stores.put(storeName, record);
    });
  }

  function remove(storeName, key) {
    return runStoreTransaction(function (stores) {
      return stores.delete(storeName, key);
    });
  }

  function runStoreTransaction(callback, options) {
    if (typeof callback !== "function") {
      return Promise.reject(new Error("A transaction callback is required."));
    }
    let queuedSync = false;
    return runTransaction(async function (database) {
      const stores = createStoreTransaction(database, options);
      const result = await callback(stores);
      queuedSync = stores.flushSync();
      return result;
    }).then(function (result) {
      if (queuedSync && typeof global.dispatchEvent === "function" &&
        typeof global.CustomEvent === "function") {
        global.dispatchEvent(new global.CustomEvent("malimali-local-change", {
          detail: { environment: getEnvironment() },
        }));
      }
      return result;
    });
  }

  async function runTransaction(callback) {
    const details = await initialize();
    const SQL = await getSql();
    const root = await getOpfsRoot();
    return withLock(details.environment, async function () {
      const database = await loadDatabase(
        SQL,
        root,
        getDatabaseFileName(details.environment),
      );
      database.run("BEGIN IMMEDIATE");
      let transactionOpen = true;
      try {
        const result = await callback(database);
        database.run("COMMIT");
        transactionOpen = false;
        await saveDatabase(
          root,
          getDatabaseFileName(details.environment),
          database,
        );
        return result;
      } catch (error) {
        if (transactionOpen) database.run("ROLLBACK");
        throw error;
      } finally {
        database.close();
      }
    });
  }

  global.MaliMaliSQLite = Object.freeze({
    initialize: initialize,
    readLegacyStores: readLegacyStores,
    readStores: readStores,
    readTemplatePage: readTemplatePage,
    getSeedAssetUrl: getSeedAssetUrl,
    getAll: getAll,
    get: get,
    add: add,
    put: put,
    delete: remove,
    runStoreTransaction: runStoreTransaction,
    runTransaction: runTransaction,
    legacyStores: LEGACY_STORE_NAMES.slice(),
  });
})(window);
