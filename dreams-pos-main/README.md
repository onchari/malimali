# MaliMali POS SPA

The Dreams POS design system remains the UI, with all application routes
rendered inside `index.html`. The template demo records are retained in a
development-only SQLite seed; existing MaliMali IndexedDB records are copied
once into SQLite without changing or deleting the IndexedDB database.
The 135 standalone template pages are consolidated into this shell and one
`404.html` fallback for legacy URLs.

## Local run

Serve the repository over `http://localhost` or another secure origin, then open
`dreams-pos-main/index.html`. Workflows use `?view=` routes in this shared shell;
`404.html` redirects legacy page URLs to their matching view. A `file://` URL is
not supported because the browser needs OPFS, Web Locks, and service workers.

The first load for each environment:

1. Creates an environment-specific SQLite database in the browser's Origin
   Private File System.
2. Imports records from `InventoryApp_dev` into `legacy_records` as JSON
   payloads. The source IndexedDB database remains untouched.
3. Copies those records into SQLite's operational `app_records` store. The
   original archive is retained as a recovery source, and repeated
   initialization does not overwrite operational data.
4. Seeds all static data-table rows from the template into
   `template_seed_records`, and stores their referenced pictures as SQLite
   BLOBs.

The Product List displays imported MaliMali items when present; otherwise it
shows the development-only template product seed. Template seed rows are kept
separate from imported operational records. Staging and production databases do
not receive the template demo seed.

Development and staging also receive a separate operational sample dataset:
categories and brands, products and footwear sizes, placeholder product images, inventory movements,
sales and tenders, customer accounts and ledgers, finance entries, an active
purchase budget, wishlist items, and open/reconciled business days. It is
inserted only when the environment has no operational business records, uses
generated SQLite IDs and linked references, and does not create sync outbox
entries. Production is excluded. A persistent seed-version marker prevents
deleted sample rows from being recreated; removing or replacing samples is
therefore safe and does not overwrite real records.

The preserved template seed is stored in `assets/data/template-seed.json`.
Validate its referenced images and refresh the asset list with:

```powershell
python .\dreams-pos-main\tools\build-template-seed.py
```

Update the JSON seed directly when its development-only records need changes.
Update the seed version in `malimali-sqlite.js` when changing its format.

`MaliMaliSQLite` now exposes `getAll`, `get`, `add`, `put`, `delete`, and
`runStoreTransaction` over operational records. Numeric IDs are generated for
the application stores that used IndexedDB auto-increment keys.

## Migrated workflows

The shared `malimali-workflows.js` script routes PIN sign-in and role gating,
inventory, product and footwear-size editing,
inventory lists, stock receiving/count adjustments and a movement ledger,
low-stock monitoring, CSV inventory import, barcode input/scanning, and stock
reports. It also provides POS checkout (including split tenders and
record-only/off-stock sales), business-day open/close/lock, finance entries,
category and brand management, purchase wishlist/budgets, customer account
ledgers for items, returns and payments, customer-credit checkout, transactional
sale edits, partial returns/refunds, sales history, and daily sales reports.
Sale edits and returns reconcile tracked stock and footwear sizes; linked credit
sales update customer balances, and refunds flow into daily revenue and cash
reconciliation. Business-day close records opening cash/till/M-Pesa, closing
balances and adjustments, paid sales tender totals, and the total-money
variance; customer-credit sales are excluded from expected physical funds.
Reconciliation is stored on the syncable business-day record. Legacy URLs for
these workflows route to shared views; unmatched demo-only URLs show an
explicit not-migrated notice instead of presenting template demo data as shop
records.

User administration is available to active super users. The configured shop
accounts are copied into a local SQLite `users` store on first use; super users
can create accounts, change roles and PINs, and deactivate/reactivate accounts.
PINs are hashed, usernames are immutable, and the last active super user cannot
be deactivated or demoted. Accounts are isolated per browser environment, are
not synchronized to Firestore, and are excluded from business-data backups.

Syncable SQLite writes now add durable outbox operations in the same local
transaction. The sync module supports versioned Firestore writes, tombstones,
retry/dead-letter tracking, incremental pulls, and a resumable First Sync that
merges cloud records before uploading local-only or newer records. Development
remains local-only; production/staging sync is started explicitly from Settings.
The staging workflow serves this template at `/malimali/staging/`; that path
selects the separate staging database and `stage_` Firestore collections. It
publishes the staging subtree and a root 404 handler that redirects only
staging requests; other missing production URLs remain on a generic not-found
page.

Automatic sync uses the browser session key for the current environment, so
staging does not depend on a production login. It retries on local changes,
network recovery, and when the app becomes visible.

Before pull cursors are committed, sync now checks that shoe sizes reference
items and customer transactions reference customers. Failed relationship checks
retain the previous cursors and stop the run; local stock-ledger drift is
reported for review without changing inventory. This is a consistency check,
not a multi-collection snapshot or a complete business-invariant validator.
Settings also exposes unresolved sync conflicts: an archived local upsert can
be restored and queued again, or dismissed while retaining the current local
record. Unsupported conflict operations cannot be restored from that screen.

This is not yet a complete cutover. Verify the Firestore rules, production data
mapping, multi-device conflict cases, and authenticated browser workflows before
enabling production sync broadly. Other source-app workflows still need
migration. Keep the original app and its data; do not
remove them until these gaps and the production cutover have been validated.

SQLite runs through the vendored `sql.js` WASM runtime in
`assets\js\sql-wasm.js` and `assets\js\sql-wasm.wasm`; see
`assets\js\SQLJS-LICENSE.txt`. The Product List and shared workflows read and write the operational SQLite
store. The original app remains the source of truth until all business
workflows, synchronization, and cutover checks have been completed.
