// App version, storage keys, store names and other fixed constants.

// ===================================================================
// DATABASE SCHEMA  v17 -  Mandela General Stores
// ===================================================================
export const APP_VERSION = "2.6.0";
export const DEV_SEED_DATA_VERSION = "1.1";
export const DEV_SEED_STATE_KEY = "dev_seed_state";
export function _devSeedReleaseId() {
  return "seed:" + APP_VERSION + ":" + DEV_SEED_DATA_VERSION;
}

export const DB_VER = 20;

export const KEY_LEFT = "mg_shop_removed"; // The shop was taken off this phone
export const KEY_DRAFT = "mg_draft:"; // + username + ":" + page
export const KEY_SESSION = "mg_session";
export const KEY_LAST_PAGE = "mg_last_page";
export const KEY_LAST_VIEW = "mg_last_view";
export const KEY_FIREBASE_ENV = "mg_firebase_env";
export const KEY_INSTALLED_PLUGINS = "mgs_installed_plugins_v1";
export const KEY_SYNC_LAST_SUCCESS = "mgs_sync_last_success_at_v1";
export const KEY_SHOE_GROUPS = "mgs_shoe_groups";
export const KEY_DELETED_FIN = "mgs_deleted_finances";
export const KEY_DELETED_SALE = "mgs_deleted_sales";

export const _SYNCABLE_STORES = Object.freeze([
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
  "app_settings",
]);

// ===================================================================
// CODING STANDARDS APPLIED
//
// 1. Class: DB           - IndexedDB abstraction (DRY, SRP)
// 2. Class: UI           - DOM access layer (DRY, encapsulation)
// 3. Class: ShoeState    - shoe form state (SRP, encapsulation)
// 4. Class: SavingOverlay- progress UI (SRP, reusability)
// 5. DRY: refreshUI()   - single refresh chain replaces repeated blocks
// 6. CONST: STORES, CSS  - no magic strings
// ===================================================================

// ── Standard 6: Named constants - no magic strings ─────────────────
export const STORES = Object.freeze({
  ITEMS: "items",
  SALES: "sales",
  SIZES: "shoe_sizes",
  FINANCES: "finances",
  BDAYS: "business_days",
  TYPES: "types",
  WISHLIST: "wishlist",
  PURCHASE_BUDGETS: "purchase_budgets",
  SESSIONS: "day_sessions",
});

// ===== STATE =====
export let currency = "KES";
export function setCurrency(value) {
  currency = String(value || "KES").slice(0, 5);
}

export const _DATA_STORES = [
  "items",
  "sales",
  "stock_moves",
  "types",
  "day_sessions",
  "business_days",
  "shoe_sizes",
  "finances",
  "wishlist",
  "purchase_budgets",
  "photos",
  "customers",
  "customer_txns",
  "sales_cart_drafts",
  "app_settings",
  "sync_queue",
  "sync_meta",
  "sync_dead_letters",
  "sync_audit",
];
export const _FB_COLLECTIONS = _SYNCABLE_STORES;
export const _PRODUCTION_JSON_BACKUP_FORMAT =
  "malimali-production-firestore-backup";

// ══════════════════════════════════════════════════════════════════
// AI ASSISTANT  —  Google Gemini
// ══════════════════════════════════════════════════════════════════
export const KEY_UNITS = "mg_units";
export const KEY_WISHLIST_SUPPLIERS = "mgs_wishlist_suppliers";
