"use strict";

const CACHE_NAME = "malimali-template-v12-local-user-management";
const PRECACHE = [
  "./productlist.html",
  "./inventoryreport.html",
  "./importproduct.html",
  "./barcode.html",
  "./brandlist.html",
  "./categorylist.html",
  "./signin.html",
  "./index.html",
  "./pos.html",
  "./saleslist.html",
  "./addproduct.html",
  "./editproduct.html",
  "./assets/css/bootstrap.min.css",
  "./assets/css/animate.css",
  "./assets/plugins/select2/css/select2.min.css",
  "./assets/css/dataTables.bootstrap4.min.css",
  "./assets/plugins/fontawesome/css/fontawesome.min.css",
  "./assets/plugins/fontawesome/css/all.min.css",
  "./assets/css/style.css",
  "./assets/js/jquery-3.6.0.min.js",
  "./assets/js/feather.min.js",
  "./assets/js/jquery.slimscroll.min.js",
  "./assets/js/jquery.dataTables.min.js",
  "./assets/js/dataTables.bootstrap4.min.js",
  "./assets/js/bootstrap.bundle.min.js",
  "./assets/plugins/select2/js/select2.min.js",
  "./assets/plugins/sweetalert/sweetalert2.all.min.js",
  "./assets/plugins/sweetalert/sweetalerts.min.js",
  "./assets/js/script.js",
  "./assets/js/sql-wasm.js",
  "./assets/js/sql-wasm.wasm",
  "./assets/data/template-seed.json",
  "./assets/data/malimali-operational-seed.json",
  "./malimali-sqlite.js",
  "./malimali-productlist.js",
  "./malimali-workflows.js",
  "./malimali-sync.js",
  "./malimali-firebase.js",
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(function (cache) {
        return cache.addAll(PRECACHE);
      })
      .then(function () {
        return self.skipWaiting();
      }),
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              return (
                key.indexOf("malimali-template-") === 0 &&
                key !== CACHE_NAME
              );
            })
            .map(function (key) {
              return caches.delete(key);
            }),
        );
      })
      .then(function () {
        return self.clients.claim();
      }),
  );
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then(function (response) {
        if (response.ok && url.pathname.indexOf(new URL("./", self.registration.scope).pathname) === 0) {
          const copy = response.clone();
          event.waitUntil(
            caches.open(CACHE_NAME).then(function (cache) {
              return cache.put(request, copy);
            }),
          );
        }
        return response;
      })
      .catch(async function () {
        const cached = await caches.match(request);
        if (cached) return cached;
        throw new Error("Offline resource is not cached: " + request.url);
      }),
  );
});
