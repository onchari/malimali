// Firebase configuration and environment selection.

import {
  APP_VERSION,
  DEV_SEED_DATA_VERSION,
  KEY_FIREBASE_ENV,
} from "../core/config.js";
import { DB_NAME } from "../db/connection.js";
import { _syncUuid } from "../db/sync-clock.js";
import { toast } from "../ui/dom.js";
import { SYNC_SERVER_FIELD, fbDb } from "./state.js";
import { _hasServerCursor } from "./meta.js";
import { currentUser } from "../auth/session.js";

// ===== FIREBASE ENVIRONMENTS =====
export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCCHwRweqKLQeXFOOiqNLbZ2vJAzdZAD2U",
  authDomain: "mandela-generals.firebaseapp.com",
  projectId: "mandela-generals",
  storageBucket: "mandela-generals.firebasestorage.app",
  messagingSenderId: "467998749242",
  appId: "1:467998749242:web:222226a3a0e767eb067b03",
  measurementId: "G-W184ZWRGJH",
};

export function isLocalHost() {
  const host = location.hostname.toLowerCase();
  if (
    host === "" ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local")
  ) {
    return true;
  }
  const octets = host.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return false;
  }
  const [first, second] = octets;
  return (
    first === 0 ||
    first === 10 ||
    first === 127 ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

export const FIREBASE_ENVIRONMENTS = Object.freeze({
  production: Object.freeze({
    label: "Production",
    projectId: "mandela-generals",
    collectionPrefix: "",
    appName: "mandela-prod",
  }),
  staging: Object.freeze({
    label: "Staging",
    projectId: "mandela-generals",
    collectionPrefix: "stage_",
    appName: "mandela-stage",
  }),
  development: Object.freeze({
    label: "Development",
    projectId: "mandela-generals",
    collectionPrefix: "dev_",
    appName: "mandela-dev",
  }),
});

export function getFirebaseEnv() {
  const host = location.hostname;
  const isLocal = isLocalHost();
  const pathname = location.pathname.replace(/\/+/g, "/");
  if (!isLocal) {
    if (host.includes("staging") || host.includes("stage")) return "staging";
    if (pathname.includes("/staging/")) return "staging";
  }
  if (isLocal) {
    const stored = localStorage.getItem(KEY_FIREBASE_ENV);
    if (stored === "staging") return "staging";
    if (stored && stored !== "development")
      localStorage.removeItem(KEY_FIREBASE_ENV);
    return "development";
  }
  const stored = localStorage.getItem(KEY_FIREBASE_ENV);
  if (stored && FIREBASE_ENVIRONMENTS[stored]) return stored;
  return "production";
}

export function getFirebaseEnvConfig() {
  return FIREBASE_ENVIRONMENTS[getFirebaseEnv()];
}

export function fbColName(name) {
  return (getFirebaseEnvConfig().collectionPrefix || "") + name;
}

export function fbCol(name) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.collection(fbDb, fbColName(name));
}

export function fbDoc(name, id) {
  if (!fbDb || !window._fbImports) throw new Error("Firebase not ready");
  return window._fbImports.doc(fbDb, fbColName(name), id);
}

/**
 * Bulk rewrites (restore, deploy, clone) must reach every device through the
 * normal incremental pull. So each written document is stamped as the newest
 * version, and documents that should disappear become tombstones instead of
 * being hard-deleted (a hard delete is invisible to a device that wasn't
 * listening at that moment).
 */
export function _authoritativeCopy(data, clientId, counter) {
  const now = Date.now();
  const copy = {
    ...data,
    _hlc: { wall: now, counter, clientId },
    _syncClient: clientId,
    _syncUpdatedAt: new Date(now).toISOString(),
    _syncMutationId: _syncUuid(),
  };
  if (_hasServerCursor()) copy[SYNC_SERVER_FIELD] = window._fbImports.serverTimestamp();
  else delete copy[SYNC_SERVER_FIELD];
  return copy;
}

export function _tombstoneFor(id, clientId, counter) {
  return _authoritativeCopy({ fbId: id, _syncDeleted: true }, clientId, counter);
}

export function updateFirebaseEnvUI() {
  const env = getFirebaseEnv();
  const cfg = FIREBASE_ENVIRONMENTS[env];
  const seedVersionEl = document.getElementById("dev-seed-data-version");
  if (seedVersionEl) seedVersionEl.textContent = DEV_SEED_DATA_VERSION;
  const seedAppVersionEl = document.getElementById("dev-seed-app-version");
  if (seedAppVersionEl) seedAppVersionEl.textContent = APP_VERSION;
  const isDev = env === "development";
  const isStaging = env === "staging";
  const isLocal = isLocalHost();
  const productionItemsWrap = document.getElementById(
    "production-items-untracked-wrap",
  );
  if (productionItemsWrap) {
    productionItemsWrap.style.display =
      !isLocal && env === "production" && currentUser?.role === "super"
        ? ""
        : "none";
  }
  document.body.dataset.firebaseEnv = env;
  document.body.dataset.localHost = String(isLocal);
  const nameEl = document.getElementById("fb-env-name");
  if (nameEl) nameEl.textContent = cfg.label;
  const projectEl = document.getElementById("fb-env-project");
  if (projectEl)
    projectEl.textContent = isDev
      ? "None - local database only"
      : cfg.projectId;
  const prefixEl = document.getElementById("fb-env-prefix");
  if (prefixEl)
    prefixEl.textContent = isDev
      ? "Collections: none (cloud sync disabled)"
      : isStaging
        ? "Collections: stage_items, stage_sales,..."
        : "Collections: items, sales,...";
  const autosyncEl = document.getElementById("fb-env-autosync");
  if (autosyncEl)
    autosyncEl.textContent = isDev
      ? "Disabled (local database only)"
      : "On every change (when online)";
  const productionButton = document.getElementById("fb-env-prod");
  if (productionButton) {
    productionButton.classList.toggle("active", env === "production");
    productionButton.style.display = isLocal ? "none" : "";
  }
  const stageButton = document.getElementById("fb-env-stage");
  if (stageButton) {
    stageButton.classList.toggle("active", isStaging);
  }
  const developmentButton = document.getElementById("fb-env-dev");
  if (developmentButton) {
    developmentButton.classList.toggle("active", isDev);
  }

  // Developer tools are only ever visible while actually in Development.
  const devCard = document.getElementById("dev-tools-card");
  if (devCard) devCard.style.display = isDev ? "" : "none";
  const dbNameEl = document.getElementById("dev-tools-dbname");
  if (dbNameEl) dbNameEl.textContent = DB_NAME;

  // Sync actions and diagnostics are inert in Development (cloud is always
  // off there) - hide them so Settings isn't cluttered with dead buttons.
  const syncActions = document.getElementById("fb-sync-actions-wrap");
  if (syncActions) syncActions.style.display = isDev ? "none" : "";
  const diagnostics = document.getElementById("fb-diagnostics-wrap");
  if (diagnostics) diagnostics.style.display = isDev ? "none" : "";
  const stagingClone = document.getElementById("staging-clone-wrap");
  if (stagingClone)
    stagingClone.style.display = isStaging && !isLocal ? "" : "none";
  const stagingSeed = document.getElementById("staging-seed-wrap");
  if (stagingSeed)
    stagingSeed.style.display =
      isStaging && currentUser?.role === "super" ? "" : "none";
}

export async function setFirebaseEnvironment(env) {
  if (!FIREBASE_ENVIRONMENTS[env]) return;
  if (isLocalHost() && env === "production") {
    toast(
      "Production is unavailable locally. Choose Staging to test sync.",
      "err",
    );
    return;
  }
  if (getFirebaseEnv() === env) {
    updateFirebaseEnvUI();
    return;
  }
  const label = FIREBASE_ENVIRONMENTS[env].label;
  let msg =
    "Switch to " +
    label +
    "?\n\n" +
    "This uses a separate local IndexedDB database and may reload sync state. The app will reload.";
  if (env === "development") {
    msg =
      "Switch to Development?\n\n" +
      "This moves to the separate local development database with cloud sync disabled. " +
      'Use "Rebuild with sample data" afterward to load test data. The app will reload.';
  } else if (env === "staging") {
    msg =
      "Switch to Staging?\n\n" +
      "This moves to the separate staging database and uses stage_-prefixed collections " +
      "in the Mandela Firebase project. Changes sync with shared Staging data, not Production. " +
      "Use test data. The app will reload.";
  } else {
    msg =
      "Switch to Production?\n\n" +
      "This moves to the live shop database and unprefixed Firestore collections. The app will reload.";
  }
  if (!confirm(msg)) return;
  localStorage.setItem(KEY_FIREBASE_ENV, env);
  location.reload();
}
