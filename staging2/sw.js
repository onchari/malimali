// ===== MANDELA GENERALS SERVICE WORKER v14 =====
// Strategy:
//   App files   to  Network-first (always try fresh, fallback to cache offline)
//   Firebase SDK  to  Cache-first (static SDK, rarely changes)
//   Firestore API  to  Network-only (never cache live data)

const APP_VERSION = "2026.12.15.06";
const IS_STAGING2_DEPLOYMENT = self.location.pathname
  .split("/")
  .includes("staging2");
const CACHE_PREFIX = IS_STAGING2_DEPLOYMENT ? "mgs-staging2-" : "mandela-";
const CACHE_NAME = `${CACHE_PREFIX}${APP_VERSION}`;
const FIREBASE_CACHE = IS_STAGING2_DEPLOYMENT
  ? "firebase-sdk-staging2-v1"
  : "firebase-sdk-v1";

const APP_FILES = [
  "./",
  "./index.html",
  "./app.css",
  "./app.js",
  "./app.js?v=20261215.06",
  "./Inventory/inventory.html",
  "./Inventory/stocklist.html?v=20261215.06",
  "./Inventory/inventory.css",
  "./Inventory/navigation.js",
  "./Inventory/navigation.js?v=20261215.06",
  "./Inventory/inventory-items.js",
  "./Inventory/inventory-items.js?v=20261215.06",
  "./Inventory/inventory-planning.js",
  "./Inventory/inventory-planning.js?v=20261215.06",
  "./Sales/sales.html",
  "./Sales/sales.css",
  "./Sales/sales.css?v=20261215.06",
  "./Sales/sales.html?v=20261215.06",
  "./Sales/sales.js",
  "./Sales/sales.js?v=20261215.06",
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
self.addEventListener("sync", (e) => {
  if (e.tag === "firebase-sync") {
    e.waitUntil(
      self.clients
        .matchAll()
        .then((clients) =>
          clients.forEach((c) => c.postMessage({ type: "BACKGROUND_SYNC" })),
        ),
    );
  }
});

// ── MESSAGES ──────────────────────────────────────────────────────────
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
