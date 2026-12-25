# Application architecture and workflows

This document describes the browser application as implemented in this repository. The app is an offline-first inventory, point-of-sale, and daily-operations tool for Mandela General Stores. It is a static Progressive Web App (PWA): the browser runs the application and stores operational data locally; production data is synchronized with Firebase Cloud Firestore.

## At a glance

```text
index.html
  ├─ mounts inventory and sales HTML fragments
  ├─ mounts the shared stock-list component
  └─ loads classic scripts in order
       Inventory/inventory-utils.js
       Inventory/stock-ledger.js
       Inventory/inventory-assist.js
       Inventory/categories.js
       Inventory/product-photos.js
       Inventory/navigation.js
       Inventory/inventory-items.js
       Inventory/inventory-planning.js
       Sales/sales.js
       app.js
            ├─ IndexedDB (local source of truth while offline)
            ├─ login, dashboard, operations, and shared UI
            ├─ durable sync outbox and sync metadata
            └─ Firebase Firestore (production synchronization)
```

The scripts are classic scripts rather than ES modules. They share browser globals, and HTML event handlers call functions exported on `window`. **Script load order is significant.** Shared inventory helpers and stock persistence load before Inventory and Sales; application bootstrap and generic database/sync services remain in `app.js`.

## Startup and navigation

1. `index.html` loads the app shell and asynchronously fetches the inventory, sales, and stock-list fragments.
2. The shell inserts the fragments into their mount points. It creates separate instances of the shared stock list for inventory browsing and sale search.
3. It loads the feature scripts, then the always-on `Sync_Core_plugin` engine,
   then `app.js`; a load failure displays a boot error in the shell.
4. `app.js` opens the environment-specific IndexedDB database, applies schema upgrades, migrates older records, initializes photos and sync metadata, and bootstraps the active business day and page data.
5. The login screen authenticates against the locally configured user list. A successful login restores the last accessible page. Sessions are kept in `localStorage` and refreshed on use.
6. In production, Firebase initialization attaches Firestore listeners and runs the sync flow. In development, cloud initialization exits early: the app uses a separate local database and does not sync to Firestore.

Top-level navigation is Dashboard, Inventory, Sell, Customers, Operations, and Settings. Inventory and Operations have their own tab/navigation state. Access is restricted in the UI by the user's configured tabs and role.

## Modules

| File | Responsibility |
| --- | --- |
| [index.html](./index.html) | SPA shell, navigation, page mount points, and fragment/script boot sequence. |
| [app.js](./app.js) | IndexedDB schema and generic CRUD; authentication; application routing/bootstrap; dashboard; business-day, finance, and customer workflows; generic local sync persistence adapters and settings. |
| [Sync_Core_plugin/src/sync-engine.js](./Sync_Core_plugin/src/sync-engine.js) | Always-on Firebase sync engine: connection, listeners, outbox processing, push/pull, recovery, and retry orchestration. |
| [app.css](./app.css) | Shared layout, navigation, component, and responsive styles. |
| [Inventory/inventory.html](./Inventory/inventory.html) | Inventory markup/templates, loaded into the shell. |
| [Inventory/navigation.js](./Inventory/navigation.js) | Inventory page mounting and inventory sub-tab navigation. |
| [Inventory/inventory-utils.js](./Inventory/inventory-utils.js) | Shared category hierarchy and footwear-size helpers/state used by Inventory, Sales, and app workflows. |
| [Inventory/stock-ledger.js](./Inventory/stock-ledger.js) | Shared stock movements, atomic stock/footwear persistence, derived quantities, migration, and integrity checks. |
| [Inventory/inventory-assist.js](./Inventory/inventory-assist.js) | Inventory AI assistant, Gemini settings, and inventory assistance actions. |
| [Inventory/categories.js](./Inventory/categories.js) | Category normalization, loading, settings, CRUD, hierarchy selection, and category cascade UI. |
| [Inventory/product-photos.js](./Inventory/product-photos.js) | Local item/wishlist photo compression, persistence, migration, and cache access. |
| [Inventory/inventory-items.js](./Inventory/inventory-items.js) | Item entry/editing, footwear UI, stock list/monitor rendering, filters, detail actions, and item photos. |
| [Inventory/inventory-planning.js](./Inventory/inventory-planning.js) | Wishlist, saved purchase lists/budgets, suppliers/units, stock planning, and photo/screenshot imports. |
| [Inventory/inventory.css](./Inventory/inventory.css) | Inventory-specific layout and styles. |
| [Inventory/stocklist.html](./Inventory/stocklist.html) | Reusable stock-list/search markup used by inventory and sale entry. |
| [Sales/sales.html](./Sales/sales.html) | Sales page and sheet templates, mounted by the shell. |
| [Sales/sales.js](./Sales/sales.js) | Sale search and entry, quick sale, sales history, reporting/export, and sale detail/edit flows. |
| [Sales/sales.css](./Sales/sales.css) | Sales-specific layout and styles. |
| [sw.js](./sw.js) | Offline cache, Firebase SDK caching, and background-sync notification. |
| [manifest.json](./manifest.json) | Installable PWA metadata and icons. |
| [version.json](./version.json) | Published application version checked by the in-app update UI. |

## Main user workflows

### Inventory and stock

- An item is created or edited through the inventory form. The save path validates fields and uses the shared IndexedDB helpers.
- Regular items keep stock quantity on the `items` record. Footwear keeps quantity and prices per size in `shoe_sizes`; the parent item is used for product-level identity and summary.
- Restocks update the relevant item or size and append a stock movement. Stock movement records are the audit trail used by the ledger/integrity features.
- Footwear batch saves and restocks atomically persist the parent item, per-size rows, stock movements, and sync outbox entries; finance and photo updates run after the stock commit.
- The stock list groups footwear and variants and supports product search, detail views, and stock-control/low-stock workflows.
- `isRecord` items are catalogued for recording sales but do not deduct stock.

### Sales and history

1. The Sell page searches the shared stock list and opens a sale form, quick-sale form, or footwear-size sale form.
2. Sale confirmation requires an open business day, validates quantity/prices/stock, calculates revenue and profit, and records the transaction timestamp (`date`) and business date.
3. For tracked items, sale persistence atomically updates the sale, stock/item or shoe-size quantity, stock movement, sync metadata, and outbox. Record-only items skip stock deduction.
4. Sales history reads local records and supports date-period/custom-range filters, payment filters, sorting, daily views, sale details, editing, voiding/deletion, and report export.

The sale `date` is the transaction timestamp; `businessDate` is the trading-day grouping date. Different transaction timestamps represent distinct sales, even if their product, quantity, and price match.

### Wishlist and purchasing

- The wishlist stores prospective stock and supports saved lists, grouping, bulk editing, supplier/unit details, photos, and purchase planning.
- Stock monitoring identifies items needing attention and can start a restock workflow.
- Photo import extracts candidate item rows for review before the user commits them to inventory; imported candidates are not automatically accepted as stock records.
- Wishlist list membership is also kept in local storage, while the wishlist records themselves use the database/sync helpers.

### Customers

Customer records and customer transactions support customer lookup and related account/transaction workflows. These records are local-first and included in the production syncable store set.

### Business day, dashboard, and finances

- Business-day records use the states `OPEN`, `CLOSED`, and `LOCKED`. Opening creates or reopens the current day; closing summarizes sales and reconciliation values; locking archives the day against further edits.
- The dashboard and day views derive sales, profit, stock, and business-day summaries from local records.
- Finance records represent money flows such as investments, expenses, withdrawals, and reconciliation-related entries. Finance tools provide entry, review, cleanup, and reporting.
- The Business Ledger combines POS sales, customer credit payments, inventory restocks, and audited manual ledger entries from the existing `finances` store. It separates cash by account from tracked stock at cost and tracks deposits, vouchers, supplier advances/payables, receivables, loans, taxes, and equipment balances.
- Ledger summary cards exclude opening balance from operating Money In/Out but include it in Available Funds, show key receivable/payable balances, and calculate net business position as recorded assets less recorded liabilities; this position is not profit. Each card's information button opens its calculation and meaning.
- POS sales can use cash, M-Pesa, Till, credit, customer deposits, or vouchers. Deposit and voucher tenders reduce their recorded liability; manually applying one to a sale already recorded as credit also reduces receivables.
- Deposit and voucher balances are currently pooled across customers; party and reference fields provide notes but do not enforce customer-specific redemption.
- Record Only sales add the received revenue without changing stock value. Tracked stock adjustments (owner contributions/draws, shop use, donations, write-offs, supplier-credit receipts, and count differences) also append a `stock_moves` record; correcting a manual ledger entry creates a reversal instead of deleting its audit history.
- Cash received for customer deposits/vouchers is a liability until applied or redeemed. Supplier advances and credit purchases remain separate from cash purchases. Equipment purchases/contributions are assets; depreciation is a non-cash expense. Location transfers are recorded as notes because stock quantities are not currently tracked by location.

## Data storage

### IndexedDB

The database is opened at schema version `19` in `app.js`. Production uses `InventoryApp`; development uses `InventoryApp_dev`. They are separate browser databases.

| Store | Purpose |
| --- | --- |
| `items` | Product catalogue and product-level stock/price fields. |
| `shoe_sizes` | Per-size footwear stock and pricing. |
| `stock_moves` | Append-only stock deltas and references to stock-affecting events. |
| `sales` | Sale transaction lines, including timestamp and business date. |
| `finances` | Financial entries and reconciliation data. |
| `business_days` | Daily business state, opening/closing information, and summaries. |
| `types` | Product categories and subcategories. |
| `wishlist` | Prospective purchases, monitoring, and related metadata. |
| `purchase_budgets` | Purchase-planning budgets. |
| `photos` | Local item and wishlist photos; not in the Firestore sync set. |
| `customers` | Customer records. |
| `customer_txns` | Customer-related transaction records. |
| `sync_queue` | Durable, retryable outbox for cloud writes and tombstones. |
| `sync_meta` | Sync clock, lease, and pull-cursor metadata. |
| `sync_dead_letters` | Failed sync entries retained for diagnosis/recovery. |
| `sync_audit` | Local sync audit records. |
| `sync_sessions` | Bounded local run history, including stable run IDs and bounded stage attempts. |
| `sync_events` | Bounded local, redacted activity log with run and stage correlation IDs. |

Use the `dbAll`, `dbGet`, `dbAdd`, `dbPut`, and `dbDelete` helpers for ordinary local CRUD. Syncable writes generally update the record, Lamport/HLC metadata, and outbox together. The specialized sale persistence path additionally makes its stock/sale writes atomic.

### Firestore

The configured project is `mandela-generals`. Production uses the unprefixed collections for syncable stores. Development is deliberately local-only in the current startup path; although a development collection prefix exists in configuration, `initFirebase()` returns before connecting in development.

Syncable data includes items, sales, footwear sizes, stock moves, finances, business days, wishlist entries, purchase budgets, customers, and customer transactions. Types and photos are local-only. Firestore document IDs are based on each record's `fbId`.

Records carry sync version/client/time/mutation metadata. Local changes enter the durable outbox; queue processing writes deterministic documents and represents deletes as tombstones. Normal pulls and realtime listeners use per-collection update cursors; incremental pull failures stop instead of falling back to full collection reads. Full reads are reserved for explicit recovery. `runNormalSync()` coalesces same-tab triggers and holds the shared Web Lock and renewable IndexedDB lease across the selected push/pull workflow, result validation, cursor commit and cleanup. Startup, local-change, online/visibility recovery, listener retry, service-worker and manual triggers use this coordinator. Coordinated pulls apply remote deletion markers in a separate stage and defer cursors until validation succeeds.

Settings also exposes explicit recovery operations. **Restoring local data from cloud replaces local syncable data and discards unsynced local changes; it is not a merge or a Firestore backup restore.**

### Sync monitoring and current limits

- Sync Management is available from Settings and reads the current IndexedDB outbox, dead letters, first-sync checkpoints, session summaries, and recent events. It does not run a second sync process.
- First Sync and normal-sync coordinator runs record stages in the existing local session/event stores. Normal push/pull share one session, direction-specific skipped stages include reasons, and the history shows the current/last stage and completed-stage count; comprehensive result invariants and independent upload read-back remain unimplemented.
- First Sync records a local per-environment device registration, probes server read access for every supported collection before downloading, verifies local persistence before advancing page cursors, and checks footwear/customer links plus a report-only stock ledger. No remote device/initialization registry or consistent multi-collection snapshot boundary is available in the current client-only design.
- First Sync downloads the full business dataset once, derives its totals from the completed paginated downloads without separate aggregate count reads, then performs a timestamp-based catch-up for records changed since the run began. Subsequent pulls and realtime listeners use per-collection `_syncUpdatedAt` cursors; failed incremental pulls stop visibly rather than falling back to full collection reads. Full stock snapshots and the report-only comparison run only during explicit full recovery, not routine incremental pulls.
- The collection summary shows the latest locally recorded event per collection; it is an activity view, not a remote integrity or device-health check.
- Session history is device-local and bounded to 100 sessions and 1,000 events. Events exclude record payloads and redact common credential-like strings.
- Incremental pull queries use `_syncUpdatedAt`; a successful query does not include legacy documents where that field is missing. A full pull is currently needed to discover those documents.
- Moving an exhausted operation to `sync_dead_letters` and removing it from `sync_queue` uses one IndexedDB transaction. If that archive transaction fails, the operation remains in the queue as a retained dead-letter and is excluded from automatic upload.
- Outbox errors are classified; retryable failures use bounded exponential backoff with jitter adapted for slow/data-saving connections. Pull errors surface instead of being treated as an empty/optional collection.
- New queued payloads carry a sync schema version, unsupported future payloads are rejected, and normal sync checks that the local IndexedDB version matches the app. Unmarked legacy payloads remain accepted. Outbox compaction is limited to mutable records; sales and stock movements are preserved.
- Pull page sizes adapt to browser-reported network quality and measured page latency. Conflict outcomes use the existing HLC policy; queued local writes superseded by newer remote versions are retained in dead letters for review. There is no entity-specific merge policy or manual conflict-resolution workflow.
- Local device health stores this browser profile's last-seen time, last sync status, last successful sync, and latest error in `sync_meta`; Sync Management displays those local values only. It is not a remote device registry or cross-device health check.
- The app has no authenticated remote device registry, periodic cross-device reconciliation, tombstone acknowledgement/garbage collection, or Firebase Storage attachment sync. Do not add remote administrative recovery or destructive cleanup until Firebase authentication, security rules, and retention/conflict policies are designed.
- The management page currently reports this browser only. Individual dead-letter inspection is available; manual per-operation retry, remote-device views, and cross-device integrity repair are not yet implemented.

## Offline and update behavior

- The service worker caches application files using a network-first strategy with cached fallback for offline use.
- Firebase SDK scripts use a separate cache-first cache. Firestore and other live Google APIs pass through without being cached.
- Where the browser supports one-off Background Sync, the service worker drains the durable upload queue directly to Firestore, including when no app page is open. Browsers may defer or skip background work; foreground sync remains the fallback, and downloads/realtime updates happen when the app is open.
- `APP_VERSION`, the published `version.json`, script query versions, and service-worker cache names are separate update signals. Keep them consistent when publishing changes; bump the service-worker cache name so clients install the new asset set.

## Maintenance notes

- There is no bundler or build step; the browser runs the checked-in HTML, CSS, and JavaScript directly.
- A schema change requires incrementing `DB_VER` and adding an IndexedDB upgrade/migration path in `initDB()`.
- Changes to a public handler must preserve its `window` export if HTML invokes it with an inline handler.
- Feature scripts and `app.js` share globals. Check both the module file and `app.js` before moving or redefining a feature function.
- Validate sale, stock, outbox, and timestamp behavior together when changing a sale flow; these records are coupled by business rules and sync identity.
