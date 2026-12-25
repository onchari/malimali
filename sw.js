// ===== MANDELA GENERALS SERVICE WORKER v14 =====
// Strategy:
//   App files   to  Network-first (always try fresh, fallback to cache offline)
//   Firebase SDK  to  Cache-first (static SDK, rarely changes)
//   Firestore API  to  Network-only (never cache live data)

const CACHE_VERSION = "2026.12.17.20";
const CACHE_PREFIX = "mandela-";
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const FIREBASE_CACHE = "firebase-sdk-v1";

const APP_FILES = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./app.js?v=20261217.05",
  "./Sync_Core_plugin/src/sync-engine.js",
  "./Sync_Core_plugin/src/sync-engine.js?v=20261217.05",
  "./Inventory/inventory.html",
  "./Inventory/inventory.html?v=20261217.03",
  "./Inventory/stocklist.html?v=20261217.03",
  "./Inventory/inventory.css",
  "./Inventory/inventory-utils.js",
  "./Inventory/inventory-utils.js?v=20261217.04",
  "./Inventory/stock-ledger.js",
  "./Inventory/stock-ledger.js?v=20261217.04",
  "./Inventory/inventory-assist.js",
  "./Inventory/inventory-assist.js?v=20261217.04",
  "./Inventory/categories.js",
  "./Inventory/categories.js?v=20261217.04",
  "./Inventory/product-photos.js",
  "./Inventory/product-photos.js?v=20261217.04",
  "./Inventory/navigation.js",
  "./Inventory/navigation.js?v=20261217.03",
  "./Inventory/inventory-items.js",
  "./Inventory/inventory-items.js?v=20261217.03",
  "./Inventory/inventory-planning.js",
  "./Inventory/inventory-planning.js?v=20261217.03",
  "./Sales/sales.html",
  "./Sales/sales.css",
  "./Sales/sales.css?v=20261217.03",
  "./Sales/sales.html?v=20261217.03",
  "./Sales/sales.js",
  "./Sales/sales.js?v=20261217.03",
  "./Sync_UI_plugin/src/sync-plugin.js",
  "./Sync_UI_plugin/src/sync-plugin.css",
  "./Sync_UI_plugin/assets/icons/authenticating.svg",
  "./Sync_UI_plugin/assets/icons/blocked.svg",
  "./Sync_UI_plugin/assets/icons/cancelled.svg",
  "./Sync_UI_plugin/assets/icons/checking-connection.svg",
  "./Sync_UI_plugin/assets/icons/completed.svg",
  "./Sync_UI_plugin/assets/icons/conflict.svg",
  "./Sync_UI_plugin/assets/icons/connected.svg",
  "./Sync_UI_plugin/assets/icons/download-queued.svg",
  "./Sync_UI_plugin/assets/icons/downloading.svg",
  "./Sync_UI_plugin/assets/icons/duplicate-detected.svg",
  "./Sync_UI_plugin/assets/icons/finalising.svg",
  "./Sync_UI_plugin/assets/icons/initialising.svg",
  "./Sync_UI_plugin/assets/icons/not-connected.svg",
  "./Sync_UI_plugin/assets/icons/paused.svg",
  "./Sync_UI_plugin/assets/icons/pending.svg",
  "./Sync_UI_plugin/assets/icons/permission-denied.svg",
  "./Sync_UI_plugin/assets/icons/preparing-queue.svg",
  "./Sync_UI_plugin/assets/icons/processing.svg",
  "./Sync_UI_plugin/assets/icons/reconnected.svg",
  "./Sync_UI_plugin/assets/icons/restoring.svg",
  "./Sync_UI_plugin/assets/icons/retrying.svg",
  "./Sync_UI_plugin/assets/icons/saving-locally.svg",
  "./Sync_UI_plugin/assets/icons/sync-error.svg",
  "./Sync_UI_plugin/assets/icons/timeout.svg",
  "./Sync_UI_plugin/assets/icons/upload-queued.svg",
  "./Sync_UI_plugin/assets/icons/uploading.svg",
  "./Sync_UI_plugin/assets/icons/validating.svg",
  "./Sync_UI_plugin/assets/icons/verified.svg",
  "./Sync_UI_plugin/assets/icons/waiting-for-network.svg",
  "./manifest.json",
  "./version.json",
  "./icon-192.png",
  "./icon-512.png",
];

const FIREBASE_URLS = [
  "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js",
];

// ── INSTALL ─────────────────────────────────────────────────────────
self.addEventListener("install", (e) => {
  e.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then(async (c) => {
        await Promise.allSettled(
          APP_FILES.map(async (url) => {
            const response = await fetch(url);
            if (response.ok) await c.put(url, response);
          }),
        );
      }),
      caches.open(FIREBASE_CACHE).then((c) =>
        Promise.allSettled(
          FIREBASE_URLS.map((url) =>
            fetch(url)
              .then((res) => c.put(url, res))
              .catch(() => {}),
          ),
        ),
      ),
    ]),
  );
});

// ── ACTIVATE ─────────────────────────────────────────────────────────
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter(
            (k) =>
              k.startsWith(CACHE_PREFIX) &&
              k !== CACHE_NAME &&
              k !== FIREBASE_CACHE,
          )
          .map((k) => {
            console.log("[SW] Deleting old cache:", k);
            return caches.delete(k);
          }),
      ),
    ),
  );
  // Take control of all open pages immediately
  self.clients.claim();
});

// ── FETCH ─────────────────────────────────────────────────────────────
self.addEventListener("fetch", (e) => {
  const url = e.request.url;

  // 1. Firestore / Firebase auth API - always network, never cache
  if (
    url.includes("firestore.googleapis.com") ||
    url.includes("firebase.googleapis.com") ||
    url.includes("identitytoolkit") ||
    url.includes("googleapis.com")
  ) {
    return; // pass through
  }

  // 2. Firebase SDK scripts - cache-first (they never change)
  if (url.includes("gstatic.com/firebasejs")) {
    e.respondWith(
      caches.match(e.request).then((cached) => {
        if (cached) return cached;
        return fetch(e.request).then((res) => {
          caches
            .open(FIREBASE_CACHE)
            .then((c) => c.put(e.request, res.clone()));
          return res;
        });
      }),
    );
    return;
  }

  // 3. App files - NETWORK-FIRST
  //    Try the network first so updates are always seen immediately.
  //    Fall back to cache only when offline.
  if (e.request.method === "GET") {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          // Got a fresh response - update the cache and return it
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(e.request, clone));
          }
          return res;
        })
        .catch(() => {
          // Network failed (offline) - serve from cache
          return caches.match(e.request).then((cached) => {
            if (cached) return cached;
            // Last resort: return cached index.html for navigation
            if (e.request.mode === "navigate") {
              return caches.match("./index.html");
            }
          });
        }),
    );
  }
});

// ── BACKGROUND SYNC ───────────────────────────────────────────────────
const BACKGROUND_FIREBASE_CONFIG = {
  apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
  projectId: "mandela-generals",
};
const BACKGROUND_SYNC_ENVIRONMENTS = {
  production: { database: "InventoryApp", collectionPrefix: "" },
  staging: { database: "InventoryApp_staging", collectionPrefix: "stage_" },
};

function openBackgroundSyncDatabase(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error("Unable to open local sync database"));
  });
}

function readBackgroundSyncStore(database, storeName) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, "readonly");
    const request = transaction.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () =>
      reject(request.error || new Error("Unable to read sync queue"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to read sync queue"));
  });
}

function writeBackgroundSyncEntry(database, entry) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_queue", "readwrite");
    transaction.objectStore("sync_queue").put(entry);
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to update sync queue"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to update sync queue"));
  });
}

function writeBackgroundSyncMeta(database, value) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_meta", "readwrite");
    transaction.objectStore("sync_meta").put(value);
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to update sync metadata"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Sync metadata transaction aborted"));
  });
}

async function saveBackgroundSyncLog(database, entry) {
  try {
    await writeBackgroundSyncMeta(database, entry);
    return true;
  } catch (error) {
    console.error("[SW] Could not save sync history:", error);
    return false;
  }
}

async function pruneBackgroundSyncLogs(database) {
  try {
    const logs = (await readBackgroundSyncStore(database, "sync_meta"))
      .filter((entry) => String(entry.key || "").startsWith("sync-log:"))
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
    for (const entry of logs.slice(500)) {
      await deleteBackgroundSyncMeta(database, entry.key);
    }
  } catch (error) {
    console.error("[SW] Could not prune sync history:", error);
  }
}

function deleteBackgroundSyncMeta(database, key) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_meta", "readwrite");
    transaction.objectStore("sync_meta").delete(key);
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to clear sync metadata"));
  });
}

function deleteBackgroundSyncEntry(database, id) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_queue", "readwrite");
    transaction.objectStore("sync_queue").delete(id);
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to clear synced change"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to clear synced change"));
  });
}

function completeBackgroundSyncEntry(database, id, resume) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      ["sync_queue", "sync_meta"],
      "readwrite",
    );
    transaction.objectStore("sync_queue").delete(id);
    if (resume) {
      transaction.objectStore("sync_meta").put({
        key: resume.key,
        done: resume.done,
        total: resume.total,
        updatedAt: Date.now(),
      });
    }
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to acknowledge sync"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Sync acknowledgement aborted"));
  });
}

function acquireBackgroundSyncLease(database, owner) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_meta", "readwrite");
    const store = transaction.objectStore("sync_meta");
    const request = store.get("lease");
    let acquired = false;
    request.onsuccess = () => {
      const lease = request.result;
      const now = Date.now();
      if (!lease || lease.until <= now || lease.owner === owner) {
        store.put({ key: "lease", owner, until: now + 120000 });
        acquired = true;
      }
    };
    request.onerror = () =>
      reject(request.error || new Error("Unable to acquire sync lease"));
    transaction.oncomplete = () => resolve(acquired);
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to acquire sync lease"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to acquire sync lease"));
  });
}

function releaseBackgroundSyncLease(database, owner) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_meta", "readwrite");
    const store = transaction.objectStore("sync_meta");
    const request = store.get("lease");
    request.onsuccess = () => {
      if (request.result && request.result.owner === owner)
        store.delete("lease");
    };
    request.onerror = () =>
      reject(request.error || new Error("Unable to release sync lease"));
    transaction.oncomplete = resolve;
    transaction.onerror = () =>
      reject(transaction.error || new Error("Unable to release sync lease"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to release sync lease"));
  });
}

function compareBackgroundHlc(left, right) {
  const leftHlc =
    left && typeof left === "object"
      ? left
      : { wall: Number(left) || 0, counter: 0, clientId: "" };
  const rightHlc =
    right && typeof right === "object"
      ? right
      : { wall: Number(right) || 0, counter: 0, clientId: "" };
  const wallDelta =
    (Number(leftHlc.wall) || 0) - (Number(rightHlc.wall) || 0);
  if (wallDelta !== 0) return wallDelta;
  const counterDelta =
    (Number(leftHlc.counter) || 0) - (Number(rightHlc.counter) || 0);
  if (counterDelta !== 0) return counterDelta;
  const leftClient = String(leftHlc.clientId || "");
  const rightClient = String(rightHlc.clientId || "");
  return leftClient === rightClient ? 0 : leftClient < rightClient ? -1 : 1;
}

function renewBackgroundSyncLease(database, owner) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("sync_meta", "readwrite");
    const store = transaction.objectStore("sync_meta");
    const request = store.get("lease");
    request.onsuccess = () => {
      const lease = request.result;
      if (!lease || lease.owner !== owner) {
        resolve(false);
        return;
      }
      store.put({
        key: "lease",
        owner,
        until: Date.now() + 120000,
      });
    };
    request.onerror = () =>
      reject(request.error || new Error("Unable to renew sync lease"));
    transaction.oncomplete = () => resolve(true);
    transaction.onabort = () =>
      reject(transaction.error || new Error("Unable to renew sync lease"));
  });
}

function firestoreRestValue(value) {
  if (value === null || value === undefined)
    return { nullValue: "NULL_VALUE" };
  if (value instanceof Date)
    return { timestampValue: value.toISOString() };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      return { doubleValue: String(value) };
    return Number.isSafeInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (Array.isArray(value))
    return { arrayValue: { values: value.map(firestoreRestValue) } };
  if (typeof value === "object") {
    const fields = {};
    Object.entries(value).forEach(([key, fieldValue]) => {
      fields[key] = firestoreRestValue(fieldValue);
    });
    return { mapValue: { fields } };
  }
  throw new Error("Unsupported value in background sync payload");
}

function backgroundFirestoreNumber(fields, name) {
  const field = fields[name];
  if (!field) return 0;
  let value;
  if (Object.prototype.hasOwnProperty.call(field, "integerValue")) {
    value = Number(field.integerValue);
  } else if (Object.prototype.hasOwnProperty.call(field, "doubleValue")) {
    value = Number(field.doubleValue);
  } else {
    throw new Error("Invalid Firestore sync number: " + name);
  }
  if (!Number.isFinite(value))
    throw new Error("Invalid Firestore sync number: " + name);
  return value;
}

function backgroundFirestoreString(fields, name) {
  const field = fields[name];
  if (!field) return "";
  if (typeof field.stringValue === "string") return field.stringValue;
  if (typeof field.timestampValue === "string") return field.timestampValue;
  throw new Error("Invalid Firestore sync string: " + name);
}

function backgroundSyncMetadata(document) {
  const fields = document && document.fields;
  if (!fields || typeof fields !== "object")
    throw new Error("Firestore document has invalid fields");
  const metadata = {
    _syncVersion: backgroundFirestoreNumber(fields, "_syncVersion"),
    _syncClient: backgroundFirestoreString(fields, "_syncClient"),
    _syncUpdatedAt: backgroundFirestoreString(fields, "_syncUpdatedAt"),
    updatedAt: backgroundFirestoreString(fields, "updatedAt"),
    createdAt: backgroundFirestoreString(fields, "createdAt"),
    date: backgroundFirestoreString(fields, "date"),
  };
  const hlc = fields._hlc;
  if (hlc) {
    if (!hlc.mapValue || !hlc.mapValue.fields)
      throw new Error("Firestore document has invalid sync clock");
    const hlcFields = hlc.mapValue.fields;
    metadata._hlc = {
      wall: backgroundFirestoreNumber(hlcFields, "wall"),
      counter: backgroundFirestoreNumber(hlcFields, "counter"),
      clientId: backgroundFirestoreString(hlcFields, "clientId"),
    };
  }
  return metadata;
}

function compareBackgroundSyncVersion(left, right) {
  const leftHlc =
    left._hlc || {
      wall: Number(left._syncVersion) || 0,
      counter: 0,
      clientId: left._syncClient || "",
    };
  const rightHlc =
    right._hlc || {
      wall: Number(right._syncVersion) || 0,
      counter: 0,
      clientId: right._syncClient || "",
    };
  const hlcDelta = compareBackgroundHlc(leftHlc, rightHlc);
  if (hlcDelta !== 0) return hlcDelta;
  const leftDate = Date.parse(
    left._syncUpdatedAt || left.updatedAt || left.createdAt || left.date || "",
  );
  const rightDate = Date.parse(
    right._syncUpdatedAt ||
      right.updatedAt ||
      right.createdAt ||
      right.date ||
      "",
  );
  const dateDelta =
    (Number.isFinite(leftDate) ? leftDate : 0) -
    (Number.isFinite(rightDate) ? rightDate : 0);
  if (dateDelta !== 0) return dateDelta;
  const leftClient = String(left._syncClient || "");
  const rightClient = String(right._syncClient || "");
  return leftClient === rightClient ? 0 : leftClient < rightClient ? -1 : 1;
}

function attachBackgroundForeignIds(collection, payload, items, shoeSizes) {
  const itemIdField =
    collection === "wishlist"
      ? "stockedItemId"
      : ["sales", "shoe_sizes", "stock_moves"].includes(collection)
        ? "itemId"
        : null;
  if (itemIdField && payload[itemIdField] != null) {
    const item = items.find(
      (record) => String(record.id) === String(payload[itemIdField]),
    );
    if (item && item.fbId) {
      if (collection === "wishlist") payload.stockedItemFbId = item.fbId;
      else payload.itemFbId = item.fbId;
      if (collection === "stock_moves" && !payload.itemCode)
        payload.itemCode = item.code || "";
    }
  }
  if (collection === "stock_moves" && payload.sizeId != null) {
    const size = shoeSizes.find(
      (record) => String(record.id) === String(payload.sizeId),
    );
    if (size && size.fbId) payload.sizeFbId = size.fbId;
  }
  if (
    collection === "purchase_budgets" &&
    Array.isArray(payload.purchaseHistory)
  ) {
    for (const purchase of payload.purchaseHistory) {
      if (!purchase || purchase.itemId == null) continue;
      const item = items.find(
        (record) => String(record.id) === String(purchase.itemId),
      );
      if (!item || !item.fbId) continue;
      purchase.itemFbId = item.fbId;
      if (!purchase.itemCode) purchase.itemCode = item.code || "";
    }
  }
  return payload;
}

async function writeBackgroundSyncDocument(collectionName, documentId, data) {
  const documentPath =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(BACKGROUND_FIREBASE_CONFIG.projectId) +
    "/databases/(default)/documents/" +
    encodeURIComponent(collectionName) +
    "/" +
    encodeURIComponent(documentId);
  const apiKey =
    "?key=" + encodeURIComponent(BACKGROUND_FIREBASE_CONFIG.apiKey);
  const documentName =
    "projects/" +
    BACKGROUND_FIREBASE_CONFIG.projectId +
    "/databases/(default)/documents/" +
    collectionName +
    "/" +
    documentId;
  const commitUrl =
    "https://firestore.googleapis.com/v1/projects/" +
    encodeURIComponent(BACKGROUND_FIREBASE_CONFIG.projectId) +
    "/databases/(default)/documents:commit" +
    apiKey;
  for (let attempt = 0; attempt < 3; attempt++) {
    const readResponse = await fetch(documentPath + apiKey, {
      method: "GET",
    });
    let remoteDocument = null;
    if (readResponse.status !== 404) {
      if (!readResponse.ok) {
        const detail = await readResponse.text();
        throw new Error(
          "Firestore background read failed (" +
            readResponse.status +
            "): " +
            (detail || readResponse.statusText),
        );
      }
      remoteDocument = await readResponse.json();
      if (!remoteDocument || !remoteDocument.updateTime) {
        throw new Error(
          "Firestore background read returned no document update time",
        );
      }
      const remoteMetadata = backgroundSyncMetadata(remoteDocument);
      if (compareBackgroundSyncVersion(data, remoteMetadata) < 0) {
        return { uploaded: false, remoteNewer: true };
      }
    }

    const currentDocument = remoteDocument
      ? { updateTime: remoteDocument.updateTime }
      : { exists: false };
    const response = await fetch(commitUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: documentName,
              fields: Object.fromEntries(
                Object.entries(data).map(([key, value]) => [
                  key,
                  firestoreRestValue(value),
                ]),
              ),
            },
            updateMask: { fieldPaths: Object.keys(data) },
            updateTransforms: [
              {
                fieldPath: "_serverSyncAt",
                setToServerValue: "REQUEST_TIME",
              },
            ],
            currentDocument,
          },
        ],
      }),
    });
    if (response.ok) return { uploaded: true, remoteNewer: false };

    const detail = await response.text();
    const concurrentWrite =
      response.status === 409 ||
      response.status === 412 ||
      (response.status === 400 &&
        /FAILED_PRECONDITION|ABORTED/i.test(detail));
    if (concurrentWrite && attempt < 2) continue;
    throw new Error(
      "Firestore background upload failed (" +
        response.status +
        "): " +
        (detail || response.statusText),
    );
  }
  throw new Error("Firestore background upload exceeded its retry limit");
}

async function syncBackgroundOutbox(environment) {
  const config = BACKGROUND_SYNC_ENVIRONMENTS[environment];
  if (!config) throw new Error("Unknown background sync environment");
  const database = await openBackgroundSyncDatabase(config.database);
  let leaseOwner = null;
  let leaseRenewTimer = null;
  let syncLog = null;
  try {
    if (
      !database.objectStoreNames.contains("sync_queue") ||
      !database.objectStoreNames.contains("sync_meta")
    )
      return;

    leaseOwner =
      "service-worker-" +
      (self.crypto.randomUUID
        ? self.crypto.randomUUID()
        : Date.now() + "-" + Math.random().toString(36).slice(2));
    if (!(await acquireBackgroundSyncLease(database, leaseOwner)))
      throw new Error("Another sync process is already running");

    const resumeKey =
      "sync_resume:" +
      encodeURIComponent(environment) +
      ":push";

    const allEntries = await readBackgroundSyncStore(database, "sync_queue");
    const staleBefore = Date.now() - 30000;
    for (const entry of allEntries) {
      if (
        entry.status === "processing" &&
        (entry.processingAt || entry.createdAt || 0) < staleBefore
      ) {
        entry.status = "pending";
        delete entry.processingAt;
        await writeBackgroundSyncEntry(database, entry);
      }
    }
    const queuedEntries = (await readBackgroundSyncStore(database, "sync_queue"))
      .filter(
        (entry) =>
          entry.status !== "done" && entry.status !== "dead-letter",
      )
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const newestByRecord = new Map();
    for (const entry of queuedEntries) {
      const key =
        String(entry.collection || "") +
        ":" +
        String(entry.recordKey || "");
      const previous = newestByRecord.get(key);
      if (!previous) {
        newestByRecord.set(key, entry);
      } else {
        const previousVersion =
          previous.payload?._hlc ||
          previous.payload?._syncVersion ||
          previous.createdAt ||
          0;
        const nextVersion =
          entry.payload?._hlc ||
          entry.payload?._syncVersion ||
          entry.createdAt ||
          0;
        if (
          typeof nextVersion === "object" ||
          typeof previousVersion === "object"
            ? compareBackgroundHlc(nextVersion, previousVersion) >= 0
            : Number(nextVersion) >= Number(previousVersion)
        )
          newestByRecord.set(key, entry);
      }
    }
    const entries = Array.from(newestByRecord.values()).sort(
      (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
    );
    if (entries.length) {
      const collectionCounts = {};
      for (const entry of entries) {
        const collection = entry.collection || "unknown";
        collectionCounts[collection] = (collectionCounts[collection] || 0) + 1;
      }
      const startedAt = new Date().toISOString();
      const clientId =
        entries[0].payload?._syncClient ||
        entries[0].clientId ||
        "background-worker";
      const logId =
        self.crypto && self.crypto.randomUUID
          ? self.crypto.randomUUID()
          : Date.now() + "-" + Math.random().toString(36).slice(2);
      syncLog = {
        key: "sync-log:" + logId,
        direction: "push",
        syncType: "background_upload",
        deviceId: clientId,
        deviceName: "Background sync",
        environment,
        status: "in_progress",
        startedAt,
        updatedAt: startedAt,
        finishedAt: null,
        collections: Object.keys(collectionCounts),
        collectionCounts,
        recordsTotal: entries.length,
        recordsProcessed: 0,
        recordsFailed: 0,
        error: null,
      };
      await saveBackgroundSyncLog(database, syncLog);
      await pruneBackgroundSyncLogs(database);
    }
    const needsForeignKeys = entries.some(
      (entry) =>
        entry.operation !== "delete" &&
        ["sales", "shoe_sizes", "stock_moves", "wishlist", "purchase_budgets"].includes(
          entry.collection,
        ),
    );
    const localItems =
      needsForeignKeys && database.objectStoreNames.contains("items")
        ? await readBackgroundSyncStore(database, "items")
        : [];
    const localShoeSizes =
      needsForeignKeys && database.objectStoreNames.contains("shoe_sizes")
        ? await readBackgroundSyncStore(database, "shoe_sizes")
        : [];
    const resumeStore = await readBackgroundSyncStore(database, "sync_meta");
    const existingResume = resumeStore.find(
      (record) => record.key === resumeKey,
    );
    const resumeDone = existingResume
      ? Math.max(0, Number(existingResume.done) || 0)
      : 0;
    await writeBackgroundSyncMeta(database, {
      key: resumeKey,
      done: resumeDone,
      total: Math.max(entries.length, resumeDone + entries.length),
      updatedAt: Date.now(),
    });
    const retainedIds = new Set(entries.map((entry) => entry.id));
    for (const entry of queuedEntries) {
      if (!retainedIds.has(entry.id))
        await deleteBackgroundSyncEntry(database, entry.id);
    }

    if (typeof setInterval === "function") {
      leaseRenewTimer = setInterval(() => {
        renewBackgroundSyncLease(database, leaseOwner).catch(() => {});
      }, 60000);
    }

    let processed = 0;
    for (const entry of entries) {
      if (!(await acquireBackgroundSyncLease(database, leaseOwner)))
        throw new Error("Background sync lease was lost");
      if (!(await renewBackgroundSyncLease(database, leaseOwner)))
        throw new Error("Background sync lease was lost");
      entry.status = "processing";
      entry.processingAt = Date.now();
      entry.attempts = (entry.attempts || 0) + 1;
      await writeBackgroundSyncEntry(database, entry);
      try {
        const collectionName =
          config.collectionPrefix + entry.collection;
        let payload =
          entry.payload ||
          { fbId: entry.recordKey, _syncDeleted: entry.operation === "delete" };
        if (entry.operation !== "delete") {
          payload = attachBackgroundForeignIds(
            entry.collection,
            { ...payload },
            localItems,
            localShoeSizes,
          );
          entry.payload = payload;
          await writeBackgroundSyncEntry(database, entry);
        }
        await writeBackgroundSyncDocument(
          collectionName,
          entry.recordKey,
          payload,
        );
        await completeBackgroundSyncEntry(database, entry.id, {
          key:
            "sync_resume:" +
            encodeURIComponent(environment) +
            ":push",
          done: resumeDone + processed + 1,
          total: Math.max(entries.length, resumeDone + entries.length),
        });
        processed++;
        if (syncLog) syncLog.recordsProcessed = processed;
      } catch (error) {
        entry.status = "pending";
        entry.lastError = error.message || String(error);
        entry.nextAttemptAt = 0;
        delete entry.processingAt;
        await writeBackgroundSyncEntry(database, entry);
        throw error;
      }
    }
    const remaining = await readBackgroundSyncStore(database, "sync_queue");
    const outstanding = remaining.some(
      (entry) =>
        entry.status !== "done" && entry.status !== "dead-letter",
    );
    if (!outstanding) await deleteBackgroundSyncMeta(database, resumeKey);
    if (syncLog) {
      const finishedAt = new Date().toISOString();
      syncLog.status = "passed";
      syncLog.updatedAt = finishedAt;
      syncLog.finishedAt = finishedAt;
      syncLog.durationMs = Math.max(
        0,
        Date.parse(finishedAt) - Date.parse(syncLog.startedAt),
      );
      syncLog.recordsProcessed = processed;
      await saveBackgroundSyncLog(database, syncLog);
    }
    const backgroundSync = self.registration && self.registration.sync;
    if (
      remaining.some(
        (entry) =>
          entry.status !== "done" && entry.status !== "dead-letter",
      ) &&
      backgroundSync &&
      typeof backgroundSync.register === "function"
    )
      await backgroundSync.register("firebase-sync-" + environment);
  } catch (error) {
    if (syncLog) {
      const finishedAt = new Date().toISOString();
      syncLog.status = "failed";
      syncLog.updatedAt = finishedAt;
      syncLog.finishedAt = finishedAt;
      syncLog.durationMs = Math.max(
        0,
        Date.parse(finishedAt) - Date.parse(syncLog.startedAt),
      );
      syncLog.recordsFailed = 1;
      syncLog.error = error.message || String(error);
      await saveBackgroundSyncLog(database, syncLog);
    }
    throw error;
  } finally {
    if (leaseRenewTimer && typeof clearInterval === "function")
      clearInterval(leaseRenewTimer);
    if (leaseOwner) await releaseBackgroundSyncLease(database, leaseOwner);
    database.close();
  }
}

async function notifyBackgroundSyncClients(message) {
  const clients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  clients.forEach((client) => client.postMessage(message));
}

self.addEventListener("sync", (event) => {
  if (event.tag === "firebase-sync") {
    event.waitUntil(notifyBackgroundSyncClients({ type: "BACKGROUND_SYNC" }));
    return;
  }
  const environment = event.tag.replace("firebase-sync-", "");
  if (!Object.prototype.hasOwnProperty.call(
    BACKGROUND_SYNC_ENVIRONMENTS,
    environment,
  ))
    return;
  event.waitUntil(
    syncBackgroundOutbox(environment)
      .then(() =>
        notifyBackgroundSyncClients({ type: "BACKGROUND_SYNC" }),
      )
      .catch(async (error) => {
        await notifyBackgroundSyncClients({
          type: "BACKGROUND_SYNC_FAILED",
          error: error.message || String(error),
        });
        throw error;
      }),
  );
});

// ── MESSAGES ──────────────────────────────────────────────────────────
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
