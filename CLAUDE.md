# Mandela General Stores — CLAUDE.md

## Project

Offline-first inventory & point-of-sale PWA for Mandela General Stores (a small retail shop). Tracks stock, records sales, manages daily business-day reconciliation, and syncs to Firebase Firestore. Runs entirely in the browser — no server, no build step.

**Tech stack:** Vanilla JS (ES2020), HTML5, CSS3, IndexedDB v20, Firebase Firestore v10 (modular), Service Worker (Cache API), GitHub Pages hosting.

## Architecture

### File layout
| Path | Purpose |
|------|---------|
| `index.html` | Shared SPA shell and mount points |
| `js/main.js` | Entry point |
| `js/<feature>/` | ES modules by feature. See the module tables in `ARCHITECTURE.md` |
| `Inventory/`, `Sales/` | HTML fragments and styles for those features |
| `styles/` | Design system. Colours only in `styles/tokens.css` |
| `app.css` | Older layout rules, overridden by `styles/` |
| `js/records/` | Everything under More: purchases, quotations, people, reports |
| `Sync_UI_plugin/` | Optional sync panel |
| `sw.js` | Service worker: offline cache and background sync |
| `scripts/` | Release, Staging build, and PIN tools |
| `tests/` | `npm test` (no dependencies). `npm run lint` and `npm run test:browser` need `npm install` first |

### IndexedDB v20 — application stores and sync metadata (`DB_NAME = 'InventoryApp'`)

| Store | Purpose |
|-------|---------|
| `items` | Product catalogue — one record per SKU |
| `shoe_sizes` | Per-size stock for footwear (`itemCode + size` → unique `codeSize`) |
| `sales` | Transaction lines (one record per sale) |
| `finances` | Money flows — investments, expenses, withdrawals |
| `business_days` | Daily session records (one per `businessDate`) |
| `types` | Product categories / sub-categories |
| `wishlist` | Prospective items the shop wants to stock |
| `photos` | Compressed item/wishlist photos (key: `"item_12"` / `"wish_3"`) |
| `stock_moves` | Every change of stock; quantities are worked out from it |
| `customers`, `customer_txns` | Customers, their payments and deposits |
| `app_settings` | Shared settings, and all records under More (`rec:<kind>:<id>`) |
| `sync_queue` | Durable, idempotent Firebase outbox |
| `sync_meta` | Lamport clock, cross-tab lease, and incremental pull cursors |

Development uses a separate DB: `InventoryApp_dev`. Switch via Settings → Firebase Environment.

### Firebase Firestore sync

- **Project:** `mandela-generals`
- **Production collections:** `items`, `sales`, `shoe_sizes`, `finances`, `business_days`, `wishlist`
- **Development collections:** `dev_items`, `dev_sales`, `dev_shoe_sizes`, …  (prefix `dev_`)
- The `types` and `photos` stores are not synced themselves. Categories and item photos travel as rows of `app_settings` (`js/settings/shared-settings.js`).
- Local CRUD writes atomically update IndexedDB and the durable `sync_queue`; retries use deterministic document IDs and tombstones. Startup identity normalization never queues uploads.
- Records carry `_syncVersion`, `_syncClient`, `_syncUpdatedAt`, and `_syncMutationId` for conflict-safe merges and idempotent replay.
- Cross-tab coordination uses `navigator.locks` plus an IndexedDB lease/BroadcastChannel; `forcePushToFirebase()` / `pullFromFirebase()` remain available.
- Pulls use Firestore-server-assigned `_serverSyncAt` cursors; older installations perform a one-time baseline pull to migrate from client-time cursors.
- Settings exposes `restoreLocalFromCloud()` (destructive local replacement) and `syncRebuildOutbox()` (explicit non-destructive queue recovery for legacy data).
- `_localWriting` flag prevents echo-back from `onSnapshot` listeners.

### PWA / Service Worker
- `node scripts/release.mjs <version>` keeps `APP_VERSION` (`js/core/config.js`), `version.json`, `CACHE_VERSION`, and `APP_FILES` in step. Run it for every release.
- `DEV_SEED_DATA_VERSION` and `version.json.seedDataVersion` version the local Development fixtures. Development auto-rebuilds when `APP_VERSION` or `DEV_SEED_DATA_VERSION` changes. Its sample catalog has about 350 SKUs plus footwear sizes, zero- and low-stock items, variants, brands, minimum quantities, and expiry dates. It includes one year of 10–20 sales and at least three categorized expenses per day, plus monthly restocking, rent, utilities, and owner funding across Cash, M-Pesa, Till, and Bank. Additional Development-only records cover suppliers, received/ordered purchases and supplier returns, quotations, held orders, customer account deposits/payments, expense categories, branded goods, another store, and a stock transfer. Received stock, returns, transfers, and matching ledger effects are created through the normal stock/ledger APIs.
- Settings offers a super-user-only reset to rebuild this device's `InventoryApp_staging` database with a lean Staging-only fixture set. Staging item names use the `C-` prefix; local Development seed items use `L-`. It requires typing `SEED`, clears only local Staging data/outbox and history, preserves existing Staging cloud data, and queues new seed writes to the Staging collections only.
- **Cache name:** must change on every deploy, or installed devices keep the old files. The release script does this.
- App files: served from the cache of the installed release, so modules never mix between releases. `version.json` is always fetched fresh.
- Firebase CDN: separate `FIREBASE_CACHE` cache, network-first.
- Background sync tags: `firebase-sync-production` and `firebase-sync-staging`.
- Background uploads are best-effort because browsers control when service workers run; cloud pulls and realtime updates happen while the app is open.

## Key Concepts

### Item modes
- **Track Stock** (default): `isRecord = false` — qty is tracked; stock is deducted on sale.
- **Record Only:** `isRecord = true` — qty always stays 0; sale is recorded but no stock deduction. Used for items priced/tracked externally.

### Item types
- **Standard item:** plain `items` record.
- **Footwear / shoe:** `isShoe = true` — sizes stored in `shoe_sizes`; stock lives there, not on the parent item.
- **Sub-category group:** items that belong to a `type` which itself has a `parentType`; rendered grouped under the parent in the stock list.
- **Has variants:** `hasVariants = true` — non-shoe items with size/variant field; grouped by code in the stock list.

### Users & roles (`js/auth/users.js`)

| Username | Role | Tabs |
|----------|------|------|
| onchari | super | dash, inventory, sell, operations, settings |
| vanice | user | dash, inventory, sell, operations |
| trevor | clerk | inventory, sell |

What a role may do is in `can()` and `requirePermission()` (`js/auth/access.js`). Check it in the function that saves, not only on the button. Each user changes their PIN in the app (salted, in `js/auth/pins.js`); `node scripts/set-pin.mjs <username>` resets a forgotten one. This runs in the browser, so it is not protection for the cloud data. That needs `firestore.rules`; see `SECURITY_SETUP.md`.

### Business Day
States: `OPEN` → `CLOSED` → `LOCKED`

- Today's day is created as `OPEN` automatically, with its opening time and stock value (`createDayRecord()`). `openDay()` reopens a closed day.
- `closeDay()` — closes the day; triggers reconciliation (cash count, float).
- `lockDay()` — archives the day; no further edits allowed.
- Past days left `OPEN` or `CLOSED` overnight are auto-locked on next app load.

### Session
- Stored in `localStorage` under key `mg_session`, sealed by `js/auth/session-seal.js` so it cannot be edited.
- Asks for the PIN again after 30 minutes without use (changed under More > Permissions), and after 12 hours in any case.
- A starting PIN from `js/auth/users.js` must be replaced before the app opens, and never approves anything.
- `checkSession()` restores the session on load; `logout()` clears it.

## Data Model — Key Fields

**items**
`id`, `code` (unique), `name`, `type`, `variant`, `buyPrice`, `sellPrice`, `profit`, `qty`, `isRecord`, `isShoe`, `hasVariants`, `category`, `fbId`, `createdAt`, `updatedAt`

**shoe_sizes**
`id`, `itemId`, `itemCode`, `codeSize` ("CODE_42"), `size`, `buyPrice`, `sellPrice`, `qty`, `fbId`

**sales**
`id`, `itemId`, `itemCode`, `itemName`, `qty`, `priceUsed`, `buyPrice`, `businessDate`, `date`, `soldBy`, `paymentMethod`, `fbId`

**finances**
`id`, `type` (investment/expense/withdrawal), `amount`, `description`, `date`, `createdBy`, `fbId`

**business_days**
`id`, `businessDate` (unique, YYYY-MM-DD), `status` (OPEN/CLOSED/LOCKED), `openedBy`, `opened_at`, `closedBy`, `closed_at`, `float`, `cashCounted`, `fbId`

**types**
`id`, `name`, `color`, `emoji`, `isFootwear`, `active`, `parentId` (set for sub-categories)

## Common Tasks

### Adding an item
`saveItem()` (`js/inventory/save-item.js`) — validates form, calls `dbPut`/`dbAdd` on `items`.
For footwear: delegates to `saveShoeItems(baseCode, baseName, type)` (`js/inventory/save-shoe-items.js`) which upserts one `shoe_sizes` record per size row.

### Selling an item
`openSellModal(itemId)` (`js/sales/sell-modal.js`) → sell now or add to the cart (`js/sales/cart.js`) → `saveCheckout()` (`js/sales/transactions.js`).
- `isRecord` items: sale recorded, stock **not** deducted.
- Shoe items: deducts from the selected `shoe_sizes` record.
- Sale, stock movement, payment and sync entry are saved in one transaction.

### Stock list rendering
`renderList()` (`js/inventory/stock-list.js`):
- Shoes: grouped by `code` using enriched `shoe_sizes` totals.
- `hasVariants`: grouped by `code`.
- Sub-category items: grouped under their `parentType`.
- Plain items: listed individually.

### Firebase sync
- `forcePushToFirebase()` — drains the durable outbox; it does not re-upload unchanged records.
- `pullFromFirebase(silent)` (`js/sync/pull.js`) — fetches all Firestore docs, merges into IndexedDB.

## Development Notes

- **Deploy:** `git push origin main` → GitHub Pages auto-deploys to `onchari.github.io/malimali/`.
- **Before every deploy:** `node scripts/release.mjs <version>`. It runs the tests and undoes itself if one fails.
- **No build step** — edit files directly; changes are live immediately in the browser.
- **Modules:** import what you use. Change another module's variable through its setter. Add functions used by inline HTML handlers to `js/app/window-exports.js`.
- **Schema changes:** increment `DB_VER` in `js/core/config.js` (currently `20`) and add a migration branch in `js/db/schema.js`, in `initDB()`'s `onupgradeneeded` handler.
- **Environments:** localhost/private-network addresses default to `development` (`InventoryApp_dev`, cloud sync disabled). Settings can explicitly switch local testing to `staging` (`InventoryApp_staging`); Production is not available locally. The `staging` branch publishes the Staging app at `/staging/`, and that address is always Staging. Staging has its own Firebase project (`STAGING_PROJECT` in `js/core/firebase-projects.js`, see `STAGING_SETUP.md`). While that is empty or names the live project, `cloudProject()` returns null and Staging stays on the device. Never add a tool that copies records between Production and Staging. Import `phoneStorage as localStorage` from `js/core/phone-storage.js`: the two sites share one browser storage.

## Stock rules

- Never write `qty`. Stock is `stockBase` plus later `stock_moves`; see "Inventory and stock" in `ARCHITECTURE.md`.
- Save related records together with `commit()` (`js/db/commit.js`).
- Wrap any function that saves on a tap in `once()` (`js/ui/once.js`).

## Known Patterns

```js
// IndexedDB helpers — always use these, not raw IDB
dbAll('items')           // → Promise<array>
dbGet('items', id)       // → Promise<record|undefined>
dbAdd('items', obj)      // → Promise<newId>
dbPut('items', obj)      // → Promise<id>  (obj must have keyPath 'id')
dbDelete('items', id)    // → Promise<void>

// DOM helpers
UI.el('some-id')         // getElementById with null-safety

// User feedback
toast('Saved!', 'ok')   // green
toast('Error', 'err')   // red
toast('Info')            // neutral

// Async overlay (blocks UI during long ops)
_overlay.show('Saving...')
_overlay.hide()

// Output formatting
fmt(1500)   // → "1,500" (currency integer)
fmtN(42)    // → "42"    (plain integer with locale separator)

// XSS safety — always escape before innerHTML
escapeHtml(userSuppliedString)
// and inside a handler, without quotes: data-click="open(${jsArg(id)})"
jsArg(value)
```
