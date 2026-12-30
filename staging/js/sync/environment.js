// Firebase configuration and environment selection.

import { askYesNo } from "../ui/ask.js?build=f2f2b6aaa7da";
import {
  APP_VERSION,
  DEV_SEED_DATA_VERSION,
  KEY_FIREBASE_ENV,
} from "../core/config.js?build=f2f2b6aaa7da";
import { DB_NAME } from "../db/connection.js?build=f2f2b6aaa7da";
import { _syncUuid } from "../db/sync-clock.js?build=f2f2b6aaa7da";
import { toast } from "../ui/dom.js?build=f2f2b6aaa7da";
import { SYNC_SERVER_FIELD, fbDb } from "./state.js?build=f2f2b6aaa7da";
import { _hasServerCursor } from "./meta.js?build=f2f2b6aaa7da";
import { currentUser } from "../auth/session.js?build=f2f2b6aaa7da";
import { getFirebaseEnv, isLocalHost, isStagingSite } from "../core/app-environment.js?build=f2f2b6aaa7da";
import { PRODUCTION_PROJECT, STAGING_PROJECT } from "../core/firebase-projects.js?build=f2f2b6aaa7da";

// ===== FIREBASE ENVIRONMENTS =====
export const FIREBASE_ENVIRONMENTS = Object.freeze({
  production: Object.freeze({
    label: "Production",
    project: PRODUCTION_PROJECT,
    collectionPrefix: "",
    appName: "mandela-prod",
  }),
  // The prefix stays, although Staging has its own project: if anything is ever
  // set up wrongly, the names still do not match those of the live shop.
  staging: Object.freeze({
    label: "Staging",
    project: STAGING_PROJECT,
    collectionPrefix: "stage_",
    appName: "mandela-stage",
  }),
  development: Object.freeze({
    label: "Development",
    project: null,
    collectionPrefix: "dev_",
    appName: "mandela-dev",
  }),
});

/** The Firebase project to use, or null for none. Only Production gets the live one. */
export function cloudProject(env = getFirebaseEnv()) {
  const project = FIREBASE_ENVIRONMENTS[env]?.project;
  if (!project?.projectId || !project.apiKey) return null;
  if (env !== "production" && project.projectId === FIREBASE_ENVIRONMENTS.production.project.projectId) return null;
  return project;
}

/** False where records stay on this device: Development, and Staging without its own project. */
export const hasCloud = () => cloudProject() !== null;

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
  const project = cloudProject(env);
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
    projectEl.textContent = project
      ? project.projectId
      : isStaging
        ? "None yet. Staging works on this device only, until it has its own Firebase project"
        : "None - local database only";
  const prefixEl = document.getElementById("fb-env-prefix");
  if (prefixEl)
    prefixEl.textContent = !project
      ? "Collections: none (cloud sync disabled)"
      : isStaging
        ? "Collections: stage_items, stage_sales,..."
        : "Collections: items, sales,...";
  const autosyncEl = document.getElementById("fb-env-autosync");
  if (autosyncEl)
    autosyncEl.textContent = !project
      ? "Disabled (local database only)"
      : "On every change (when online)";
  // The Staging site is always Staging. The choice below belongs to the live app.
  const environmentSwitch = document.getElementById("fb-env-switch");
  if (environmentSwitch) environmentSwitch.style.display = isStagingSite() ? "none" : "";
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

  // Sync actions do nothing without a cloud, so they are hidden there.
  const syncActions = document.getElementById("fb-sync-actions-wrap");
  if (syncActions) syncActions.style.display = !project ? "none" : "";
  const diagnostics = document.getElementById("fb-diagnostics-wrap");
  if (diagnostics) diagnostics.style.display = !project ? "none" : "";
  const stagingSeed = document.getElementById("staging-seed-wrap");
  if (stagingSeed)
    stagingSeed.style.display =
      isStaging && currentUser?.role === "super" ? "" : "none";
}

export async function setFirebaseEnvironment(env) {
  if (!FIREBASE_ENVIRONMENTS[env] || isStagingSite()) return;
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
  let msg;
  if (env === "development") {
    msg =
      "Switch to Development?\n\n" +
      "This moves to the separate local development database with cloud sync disabled. " +
      'Use "Rebuild with sample data" afterward to load test data. The app will reload.';
  } else if (env === "staging") {
    msg =
      "Switch to Staging?\n\n" +
      "This moves to a separate database with test data. It never reads or changes the live shop. " +
      (cloudProject("staging")
        ? "Changes sync with the Staging project, not Production. "
        : "Changes stay on this device. ") +
      "Use test data. The app will reload.";
  } else {
    msg =
      "Switch to Production?\n\n" +
      "This moves to the live shop database and unprefixed Firestore collections. The app will reload.";
  }
  if (!(await askYesNo(msg))) return;
  localStorage.setItem(KEY_FIREBASE_ENV, env);
  location.reload();
}
