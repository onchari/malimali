# Mandela General Stores — CLAUDE.md

## Project

Offline-first inventory & point-of-sale PWA for Mandela General Stores (a small retail shop). Tracks stock, records sales, manages daily business-day reconciliation, and syncs to Firebase Firestore. Runs entirely in the browser — no server, no build step.

**Tech stack:** Vanilla JS (ES2020), HTML5, CSS3, IndexedDB v19, Firebase Firestore v10 (modular), Service Worker (Cache API), GitHub Pages hosting.

## Architecture

### File layout
| File | Purpose |
|------|---------|
| `index.html` | Shared SPA shell, navigation, and component mount points |
| `app.js` | Shared application logic and services |
| `stock-reconciliation.js` | Shared local/cloud stock and stock-ledger report logic |
| `app.css` | Shared application styles |
| `Inventory/inventory.html` | Inventory pages and inventory-specific sheets, loaded by the shell |
| `Inventory/navigation.js` | Inventory page and tab navigation |
| `Inventory/inventory-items.js` | Item forms, stock list, item details, and footwear sizes |
| `Inventory/inventory-planning.js` | Wishlist, purchase planning, and photo-based stock import |
| `Inventory/inventory.css` | Inventory tab and page-layout styles |
| `Sales/sales.html` | Sales pages and sales-specific sheets, loaded by the shell |
| `Sales/sales.js` | Sale entry, sales history, exports, and sale record editing |
| `Sales/sales.css` | Sales tab, history, and sale-sheet styles |
| `sw.js` | Service worker — offline caching, background sync |
| `manifest.json` | PWA manifest (name: "Mandela General Stores") |

### IndexedDB v19 — application stores and sync metadata (`DB_NAME = 'InventoryApp'`)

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
| `sync_queue` | Durable, idempotent Firebase outbox |
| `sync_meta` | Lamport clock, cross-tab lease, and incremental pull cursors |
| `sync_dead_letters` | Failed operations retained for diagnosis |
| `sync_sessions` | Bounded local synchronization run/stage history |
| `sync_events` | Bounded, redacted activity log with run/stage correlation |

Development uses a separate DB: `InventoryApp_dev`. Switch via Settings → Firebase Environment.

### Firebase Firestore sync

- **Project:** `mandela-generals`
- **Production collections:** `items`, `sales`, `shoe_sizes`, `finances`, `business_days`, `wishlist`
- **Development collections:** `dev_items`, `dev_sales`, `dev_shoe_sizes`, …  (prefix `dev_`)
- `types` and `photos` are **not** synced to Firestore.
- Local CRUD writes atomically update IndexedDB and the durable `sync_queue`; retries use deterministic document IDs and tombstones. Startup identity normalization never queues uploads.
- Records carry `_syncVersion`, `_syncClient`, `_syncUpdatedAt`, and `_syncMutationId` for conflict-safe merges and idempotent replay.
- Normal synchronization uses `runNormalSync()` to coalesce same-tab triggers and hold `navigator.locks` plus a renewable IndexedDB lease across push/pull, validation, cursor commit and cleanup. Startup, local-change, online/visibility recovery, listener retry, service-worker and manual sync triggers use this coordinator; `forcePushToFirebase()` / `pullFromFirebase()` remain lower-level helpers.
- Coordinated pulls apply remote deletion markers in a separate stage and defer cursor writes until the run validates successfully. Cursor writes remain separate IndexedDB transactions; full entity/business-invariant validation is not yet implemented.
- Pulls use `_syncUpdatedAt` cursors when available and fall back to a full pull when an incremental query fails; legacy documents missing `_syncUpdatedAt` can be excluded by a successful incremental query.
- Dead-letter archival atomically stores a failed operation before removing its outbox entry. Error categories and jittered retries are shown in Sync Management alongside live first-sync, queue, failure, session, and event data.
- First Sync records local device initialization, probes server reads for every supported collection, verifies each persisted page before advancing its cursor, and reports relationship/stock-ledger checks; outbox, pull, and manual full-sync also record their implemented stage attempts. Sync Management shows the current/last stage and completed-stage count plus local-only device health. New queued payloads carry a sync schema version, unsupported future payloads are rejected, and normal sync checks the local IndexedDB version. Pull pages and retry delays adapt to browser network quality; superseded queued writes are retained for review. There is still no remote device/init registry, manual conflict-resolution workflow, or consistent multi-collection snapshot boundary.
- Each successful pull also reads full Firestore snapshots for `items`, `shoe_sizes`, and `stock_moves` and stores a bounded read-only stock comparison in the session history. This adds reads on every pull and does not repair inventory; photos remain local-only by decision.
- Sync history is local to each browser and bounded; no remote device registry, periodic cross-device reconciliation, tombstone garbage collection, or Firebase Storage attachment sync is configured.
- Settings exposes `restoreLocalFromCloud()` (destructive local replacement) and `syncRebuildOutbox()` (explicit non-destructive queue recovery for legacy data).
- `_localWriting` flag prevents echo-back from `onSnapshot` listeners.

### PWA / Service Worker
- **`CACHE_NAME`** must be bumped on every deploy (currently `mandela-v20260903a-robust-sync`).
- App files: network-first with cache fallback.
- Firebase CDN: separate `FIREBASE_CACHE` cache, network-first.
- Background sync tag: `firebase-sync`.

## Key Concepts

### Item modes
- **Track Stock** (default): `isRecord = false` — qty is tracked; stock is deducted on sale.
- **Record Only:** `isRecord = true` — qty always stays 0; sale is recorded but no stock deduction. Used for items priced/tracked externally.

### Item types
- **Standard item:** plain `items` record.
- **Footwear / shoe:** `isShoe = true` — sizes stored in `shoe_sizes`; stock lives there, not on the parent item.
- **Sub-category group:** items that belong to a `type` which itself has a `parentType`; rendered grouped under the parent in the stock list.
- **Has variants:** `hasVariants = true` — non-shoe items with size/variant field; grouped by code in the stock list.

### Users & roles (hardcoded `USERS` array, ~line 8392)

| Username | Role | Tabs |
|----------|------|------|
| onchari | super | dash, inventory, sell, operations, settings |
| vanice | user | dash, inventory, sell, operations |
| trevor | clerk | inventory, sell |

Auth is PIN-based. PINs are SHA-256 hashed for comparison. No external auth service.

### Business Day
States: `OPEN` → `CLOSED` → `LOCKED`

- `openDay()` — creates or reopens the day record; sets `status = 'OPEN'`.
- `closeDay()` — closes the day; triggers reconciliation (cash count, float).
- `lockDay()` — archives the day; no further edits allowed.
- Past days left `OPEN` or `CLOSED` overnight are auto-locked on next app load.

### Session
- Stored in `localStorage` under key `mg_session` as `{ username, ts }`.
- TTL: 30 days (`30 * 24 * 60 * 60 * 1000` ms). Refreshed on every successful auth.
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
`saveItem()` (line ~3173) — validates form, calls `dbPut`/`dbAdd` on `items`.
For footwear: delegates to `saveShoeItems(baseCode, baseName, type)` (line ~10048) which upserts one `shoe_sizes` record per size row.

### Selling an item
`openSellModal(itemId)` (line ~5408) → user confirms qty/price → `confirmSale()` (line ~5508).
- `isRecord` items: sale recorded, stock **not** deducted.
- Shoe items: deducts from the selected `shoe_sizes` record.
- On success: writes to `sales` + syncs to Firestore via `setDoc`.

### Stock list rendering
`renderList()` (line ~3679):
- Shoes: grouped by `code` using enriched `shoe_sizes` totals.
- `hasVariants`: grouped by `code`.
- Sub-category items: grouped under their `parentType`.
- Plain items: listed individually.

### Firebase sync
- `forcePushToFirebase()` — drains the durable outbox; it does not re-upload unchanged records.
- `pullFromFirebase(silent)` (line ~6928) — fetches all Firestore docs, merges into IndexedDB.

## Development Notes

- **Deploy:** `git push origin main` → GitHub Pages auto-deploys to `onchari.github.io/malimali/`.
- **After every deploy:** bump `CACHE_NAME` in `sw.js` (e.g. `mandela-v<date>-<tag>`).
- **No build step** — edit files directly; changes are live immediately in the browser.
- The shell loads `Inventory/inventory.html`, mounts its templates, then loads three inventory classic scripts before `app.js`; modules reuse shared helpers and state.
- **Schema changes:** increment `DB_VER` (currently `19`) and add a migration branch in `initDB()`'s `onupgradeneeded` handler.
- **Environments:** localhost auto-uses `development` env (separate DB + `dev_` Firestore prefix). Production is auto-detected from hostname.
- **`window.xxx` exports** are at the bottom of `app.js` (~line 9165+) — required for `onclick=` handlers in `index.html`.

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
```
