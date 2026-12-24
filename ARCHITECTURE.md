# Application architecture and workflows

This document describes the browser application as implemented in this repository. The app is an offline-first inventory, point-of-sale, and daily-operations tool for Mandela General Stores. It is a static Progressive Web App (PWA): the browser runs the application and stores operational data locally; production data is synchronized with Firebase Cloud Firestore.

## At a glance

```text
index.html
  ├─ mounts inventory and sales HTML fragments
  ├─ mounts the shared stock-list component
  └─ loads classic scripts in order
       core/database.js
       src/transactions/transaction-service.js
       core/utilities.js
       Inventory/categories.js
       Inventory/footwear.js
       core/photo-viewer.js
       Inventory/stock-ledger.js
       Inventory/navigation.js
       Inventory/inventory-items.js
       Inventory/inventory-planning.js
       Sales/sales.js
       plugins/sync-core/src/sync-engine.js
       app.js
            ├─ IndexedDB (local source of truth while offline)
            ├─ login, navigation, dashboard, operations, and shared UI
            ├─ durable sync outbox and sync metadata
            └─ Firebase Firestore (production synchronization)
```

The scripts are classic scripts rather than ES modules. They share browser globals, and HTML event handlers call functions exported on `window`. **Script load order is significant.** Some feature implementations also remain in `app.js` alongside the extracted feature scripts; verify behavior in the browser when changing those boundaries.

## Startup and navigation

1. `index.html` loads the app shell and asynchronously fetches the inventory, sales, and stock-list fragments.
2. The shell inserts the fragments into their mount points. It creates separate instances of the shared stock list for inventory browsing and sale search.
3. It loads the shared core, category/footwear and stock-ledger scripts, feature
   scripts, then the always-on `plugins/sync-core` engine and `app.js`; a load
   failure displays a boot error in the shell.
4. `app.js` opens the environment-specific IndexedDB database, applies schema upgrades, migrates older records, initializes photos and sync metadata, and bootstraps the active business day and page data.
5. The login screen authenticates against the locally configured user list. A successful login restores the last accessible page. Sessions are kept in `localStorage` and refreshed on use.
6. In production, Firebase initialization attaches Firestore listeners and runs the sync flow. In development, cloud initialization exits early: the app uses a separate local database and does not sync to Firestore.

Top-level navigation is Dashboard, Inventory, Sell, Customers, Operations, and Settings. Inventory and Operations have their own tab/navigation state. Access is restricted in the UI by the user's configured tabs and role.

## Modules

| File | Responsibility |
| --- | --- |
| [index.html](./index.html) | SPA shell, navigation, page mount points, and fragment/script boot sequence. |
| [src/transactions/transaction-service.js](./src/transactions/transaction-service.js) | Shared local mutation helpers and the durable sync-outbox transaction boundary (`_writeLocal`, `dbAdd`, `dbPut`, `dbDelete`). |
| [core/database.js](./core/database.js) | IndexedDB schema/open logic and read helpers (`dbAll`, `dbGet`). |
| [core/utilities.js](./core/utilities.js) | Shared formatting, HTML escaping, and product-code normalization helpers. |
| [Sales/sales-service.js](./Sales/sales-service.js) | Sale create/edit/void persistence adapters and atomic stock, ledger, finance, sync, and outbox effects. |
| [Inventory/categories.js](./Inventory/categories.js) | Category lookup, hierarchy traversal, active-state checks, dropdown ordering, and type filters. |
| [Inventory/footwear.js](./Inventory/footwear.js) | Footwear classification, shared shoe-size APIs, tracking/restock mutations, size edit resolution, and size deletion guards. Bulk-restock controls stay in `Inventory/inventory-items.js`; the single-size form flow remains in `app.js`. |
| [core/photo-viewer.js](./core/photo-viewer.js) | Shared photo pan/zoom and lightbox behavior used by inventory and wishlist photo views. |
| [Inventory/stock-ledger.js](./Inventory/stock-ledger.js) | Stock movement IDs and writes, atomic standard/restock mutations, stock audit logging, quantity derivation, footwear tracking status, ledger snapshots, migration, and integrity checks. |
| [app.js](./app.js) | Shared state and app-level sync metadata; authentication; page routing; dashboard; business-day and finance operations; customer workflows; atomic domain persistence adapters and settings. |
| [plugins/sync-core/src/sync-engine.js](./plugins/sync-core/src/sync-engine.js) | Always-on Firebase sync engine: connection, listeners, outbox processing, push/pull, recovery, and retry orchestration. |
| [app.css](./app.css) | Shared layout, navigation, component, and responsive styles. |
| [Inventory/inventory.html](./Inventory/inventory.html) | Inventory markup/templates, loaded into the shell. |
| [Inventory/navigation.js](./Inventory/navigation.js) | Inventory page mounting and inventory sub-tab navigation. |
| [Inventory/inventory-items.js](./Inventory/inventory-items.js) | Item entry/editing, footwear size entry and restock controls, stock list rendering, and item details. |
| [Inventory/inventory-planning.js](./Inventory/inventory-planning.js) | Wishlist and saved purchase lists, stock monitoring/restock actions, and photo-based item import. |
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
- The Business Ledger combines POS sales, customer credit payments, inventory restocks, and audited manual ledger entries from the existing `finances` store. It tracks Cash at hand, Till Balance, Pochi la Biashara, MPESA, and Bank balance separately from tracked stock at cost.
- Ledger balances use the latest valid Day opening balances plus subsequent account movements. The Balance Sheet's Add balances action overrides all five recorded balances in one audited update while retaining prior ledger history.
- Stocking reduces available funds and adds the selected tracked quantity at its recorded buy cost. Historical stock reports reconstruct quantities from `stock_moves` where history exists and value them using the latest recorded buy cost; quantities before a migration baseline are flagged as unavailable.
- POS sales can use cash, M-Pesa, Till, credit, or customer deposits. Deposit tenders require a holder name and reduce that holder's recorded deposit balance. Gift vouchers are not used; legacy voucher records are retained but excluded from current liabilities and new-entry workflows.
- Ledger summary cards exclude opening balance from operating Money In/Out but include it in Available Funds, show receivables, payables, deposits, overdrafts, and other supported assets/liabilities, and calculate net business position as recorded assets less recorded liabilities; this position is not profit. Each card's information button opens its calculation and meaning.
- Record Only sales add the received revenue without changing stock value. Tracked stock adjustments (owner contributions/draws, shop use, donations, write-offs, supplier-credit receipts, and count differences) also append a `stock_moves` record; correcting a manual ledger entry creates a reversal instead of deleting its audit history.
- Customer deposits remain liabilities until applied or refunded. Supplier advances and credit purchases remain separate from cash purchases. Equipment purchases/contributions are assets; depreciation is a non-cash expense. Location transfers are recorded as notes because stock quantities are not currently tracked by location.

## Data storage

### IndexedDB

The database is opened at schema version `21` in `app.js`. Production uses `InventoryApp`; development uses `InventoryApp_dev`. They are separate browser databases.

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
| `duplicate_reviews` | Current duplicate-review decisions and outstanding edit tasks; syncable. |
| `duplicate_review_events` | Append-only duplicate-review decision history; syncable across devices. |

Use the `dbAll` and `dbGet` read helpers from `core/database.js`. Local writes use `dbAdd`, `dbPut`, and `dbDelete` from `src/transactions/transaction-service.js`; `_writeLocal` keeps syncable record, Lamport/HLC metadata, and durable outbox writes in one IndexedDB transaction. Sync metadata and preparation callbacks remain classic-script dependencies from `app.js` and sync-core. Specialized sale persistence additionally keeps its stock/sale writes atomic.

### Firestore

The configured project is `mandela-generals`. Production uses the unprefixed collections for syncable stores. Development is deliberately local-only in the current startup path; although a development collection prefix exists in configuration, `initFirebase()` returns before connecting in development.

Syncable data includes items, sales, footwear sizes, stock moves, finances, business days, wishlist entries, purchase budgets, customers, customer transactions, duplicate-review state, and append-only duplicate-review events. Types and photos are local-only. Firestore document IDs are based on each record's `fbId`.

Records carry sync version/client/time/mutation metadata. Local changes enter the durable outbox; queue processing writes deterministic documents and represents deletes as tombstones. Pull applies remote records to IndexedDB, uses per-collection update cursors where available, and falls back to full collection reads when incremental pulls are unavailable. Sync leases coordinate work across tabs; a separate realtime lease elects one tab per browser profile to own listeners and the 15-minute fallback poll. Remote changes are broadcast so other open tabs refresh their views. Firestore quota errors persist a cross-tab cooldown and pause listener/poll traffic while local changes remain queued.

Inventory's Duplicate review groups active records by normalized item code and variant, and explains that match. Each record has a checkbox; accepting requires at least two selected items, while rejecting a match requires two (a single selected item can create an editing task). Accept offers merge, archive, retain-primary, guarded delete, or manual comparison for the selected records; unchecked records remain unchanged. Reject offers remain-separate, ignore, review-later, or a field-specific editing task. Decisions and edit tasks sync across devices; immutable event records keep the audit history. Pending tasks appear in the header notification bell and open the affected product with requested fields highlighted. Merges are never automatic and footwear merges remain disabled until size-level references can be reconciled safely. Permanent deletion is blocked when sales, stock-movement, shoe-size, purchase, wishlist, finance, or customer-transaction references exist.

Settings also exposes explicit recovery operations. **Restoring local data from cloud replaces local syncable data and discards unsynced local changes; it is not a merge or a Firestore backup restore.**

## Offline and update behavior

- The service worker caches application files using a network-first strategy with cached fallback for offline use.
- Firebase SDK scripts use a separate cache-first cache. Firestore and other live Google APIs pass through without being cached.
- Where the browser supports one-off Background Sync, the service worker drains the durable upload queue directly to Firestore, including when no app page is open. Browsers may defer or skip background work; foreground sync remains the fallback, and downloads/realtime updates happen when the app is open.
- `APP_VERSION`, the published `version.json`, script query versions, and service-worker cache names are separate update signals. Keep them consistent when publishing changes; bump the service-worker cache name so clients install the new asset set.

## Maintenance notes

- There is no bundler or build step; the browser runs the checked-in HTML, CSS, and JavaScript directly.
- A schema change requires incrementing `DB_VER` and adding an IndexedDB upgrade/migration path in `core/database.js`'s `initDB()`.
- Changes to a public handler must preserve its `window` export if HTML invokes it with an inline handler.
- Feature scripts and `app.js` share globals. Check both the module file and `app.js` before moving or redefining a feature function.
- Validate sale, stock, outbox, and timestamp behavior together when changing a sale flow; these records are coupled by business rules and sync identity.
