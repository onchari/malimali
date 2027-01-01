# Application architecture and workflows

This document describes the browser application as implemented in this repository. The app is an offline-first inventory, point-of-sale, and daily-operations tool for Mandela General Stores. It is a static Progressive Web App (PWA): the browser runs the application and stores operational data locally; production data is synchronized with Firebase Cloud Firestore.

## At a glance

```text
index.html
  ├─ js/sync/firebase-sdk.js     Firebase SDK from its CDN
  └─ js/main.js
       ├─ js/app/shell.js        mounts the inventory and sales HTML fragments
       └─ js/app/features.js     loads every feature, then starts the app
            ├─ core, db          constants, IndexedDB, local outbox
            ├─ ui, auth, app     navigation, login, start-up
            ├─ inventory, photos, wishlist, sales, customers
            ├─ day, finance, reports, search
            └─ sync, settings, pwa, dev
```

The app is native ES modules with no build step.

- **Between modules:** `import` and `export`. Importers always see the current value of a shared variable.
- **Changing another module's variable:** through its setter, such as `setActiveDay(day)`. Imported variables are read-only.
- **Actions in the HTML:** `data-click="open(5)"`, also `data-change`, `data-input`, `data-enter` and more; `js/ui/actions.js` runs them. Only calls with plain values: the security policy refuses code in the HTML, so `onclick` does nothing. Modules do not create globals, so a function called there must be listed in `js/app/window-exports.js` or assigned to `window` in its own module. `npm test` checks this.
- **Values in actions:** `data-click="open(${jsArg(id)})"`, without quotes. `escapeHtml` is not safe there. `npm test` checks this.
- **Sales and stock movements in memory:** `dbAll("sales")` and `dbAll("stock_moves")` read the database once and are kept until a write to that store (`js/db/connection.js` watches every transaction, also from other tabs). Each caller gets copies.
- **What the page may contact:** the Content Security Policy at the top of `index.html` lists the allowed addresses. A new outside service must be added there.
- **Circular imports:** features call each other, so some imports are circular. That is safe inside functions. Do not use another feature's value in code that runs while a module loads.

## Startup and navigation

1. `js/main.js` mounts the inventory, sales, and stock-list fragments. The shared stock list is mounted twice, for inventory browsing and sale search.
2. `js/app/features.js` loads every feature module. A failure shows a boot error in the shell.
3. `js/app/start.js` opens the environment-specific IndexedDB database, applies schema upgrades, migrates older records, initializes photos and sync metadata, and loads the active business day.
4. The Sync UI plugin is mounted when it is installed.
5. The login screen authenticates against the locally configured user list. A successful login restores the last accessible page. Sessions are kept in `localStorage` and refreshed on use.
6. In production, Firebase initialization attaches Firestore listeners and runs the sync flow. In development, cloud initialization exits early: the app uses a separate local database and does not sync to Firestore.

Top-level navigation is Dashboard, Inventory, Sell, Customers, Operations, and Settings. Inventory and Operations have their own tab/navigation state. Access is restricted in the UI by the user's configured tabs and role.

## Modules

### `js/`

| Module | Responsibility |
| --- | --- |
| `main.js` | Entry point: mounts the page fragments, then loads the features. |

### `js/app/`

| Module | Responsibility |
| --- | --- |
| `bootstrap.js` | Tracks database readiness and loads the first screens. |
| `dom-init.js` | Set-up that needs the page to be parsed. |
| `error-log.js` | Keeps the latest errors on this phone, without personal details, for the owner to copy. |
| `features.js` | Loads every feature in order. |
| `shell.js` | Loads the inventory and sales HTML fragments into index.html. |
| `start.js` | Starts the database and Firebase. Must load after every feature module. |
| `window-exports.js` | Functions called by actions in the HTML. |

### `js/core/`

| Module | Responsibility |
| --- | --- |
| `csv.js` | Builds and downloads CSV files. |
| `config.js` | App version, storage keys, store names and other fixed constants. |
| `app-environment.js` | Tells if the app runs as Production, Staging or Development. |
| `firebase-projects.js` | The Firebase projects of the live shop and of Staging. |
| `phone-storage.js` | localStorage, kept apart for each environment. |
| `format.js` | Number, money, text, date and time formatting helpers. |

### `js/db/`

| Module | Responsibility |
| --- | --- |
| `commit.js` | One transaction for a change to several records and their sync entries. |
| `connection.js` | The open IndexedDB handle and the active database name. |
| `migrations.js` | Start-up migrations that normalise older records. |
| `outbox.js` | Builds the sync queue records written alongside every local change. |
| `schema.js` | Opens the database, creates or upgrades its stores, then starts the app. |
| `store.js` | Read, add, update and delete records. Every ordinary write goes through here. |
| `shared-parts.js` | Keeps the newest of each part when two phones change one shared record, and protects received purchases and sold quotations |
| `sync-clock.js` | Device identity and the hybrid logical clock that orders sync changes. |

### `js/auth/`

| Module | Responsibility |
| --- | --- |
| `access.js` | What each role may open and do. |
| `idle-lock.js` | Asks for the PIN again after a time without use. |
| `pins.js` | PIN checks, PIN changes and the wait after wrong tries. |
| `session-seal.js` | Seals the saved sign-in against editing. |
| `session.js` | Login, session restore and logout. |
| `user-menu.js` | User menu and profile sheet. |
| `users.js` | User accounts, roles and PIN checks. |
| `staff-accounts.js` | Staff added in the app, and the permissions of each role |

### `js/ui/`

| Module | Responsibility |
| --- | --- |
| `once.js` | Stops a double tap from saving twice. |
| `dom.js` | DOM access helper and toast messages. |
| `image-picker.js` | Camera, gallery and clipboard image picker. |
| `navigation.js` | Page routing, access guard and last-view memory. |
| `notifications.js` | Notification panel. |
| `photo-viewer.js` | Pan, zoom and full-screen photo viewer. |
| `refresh.js` | Refreshes the shared screens after data changes. |
| `saving-overlay.js` | Progress overlay shown while saving. |
| `sheets.js` | What every pop-up sheet shares: focus, Tab, Escape and a tap outside. A sheet only adds or removes its `open` class. |
| `back-button.js` | The phone's Back button: closes what is open, then goes to the page before. |
| `splash.js` | Success splash after saving an item or a sale. |
| `validation.js` | Form validation and input parsing. |
| `theme.js` | Light, dark or automatic colours, and the sidebar width |
| `notice-menu.js` | The bell: stock, supplier debt, day and update notices |
| `data-table.js` | The one list and report table: search, filters, dates, sorting, pages, CSV, print |
| `actions.js` | Runs what `data-click` and the other `data-` actions in the HTML name. Code in the HTML is refused |
| `screenshot-import.js` | Takes a screenshot made in another app from the clipboard |
| `ask.js` | The yes-or-no question, used instead of the one of the browser |
| `form-sheet.js` | The one pop-up form for adding or changing a record |
| `print.js` | Prints one document without the app around it |

### `js/inventory/`

| Module | Responsibility |
| --- | --- |
| `ai-assistant.js` | Gemini assistant for restocking and stock questions. |
| `catalog-state.js` | The loaded items and categories, and the stock-level limits. |
| `category-picker.js` | Cascading category picker used by the item and wishlist forms. |
| `category-settings.js` | Category management in Settings. |
| `category-store.js` | Default categories and category loading. |
| `category-tree.js` | Finds categories and walks the parent and sub-category tree. |
| `code-lookup.js` | Finds existing items by code while adding stock. |
| `gemini.js` | Sends requests to Google's Gemini AI. |
| `form-state.js` | State shared by the item, restock and footwear forms. |
| `item-detail.js` | Item detail sheet and its restock, sell and delete actions. |
| `item-form.js` | The add and edit item form. |
| `item-photo.js` | Photo controls on the item form and detail sheet. |
| `item-units.js` | Unit choice on the item form. |
| `navigation.js` | Inventory page mounting and tabs. |
| `restock-view.js` | Restock mode of the item form. |
| `save-item.js` | Validates and saves the item form, including restocks. |
| `save-shoe-items.js` | Saves footwear items and their sizes. |
| `shoe-detail.js` | Footwear size cards and selection on the detail sheet. |
| `shoe-form.js` | Footwear size grid and pricing on the item form. |
| `shoe-restock.js` | Restocks and edits footwear sizes. |
| `shoe-sizes.js` | Reads, creates and repairs per-size footwear records. |
| `stock-filters.js` | Category, tracking and text filters for the stock list. |
| `stock-ledger-migration.js` | One-time move to the stock ledger, plus its integrity checks. |
| `stock-ledger.js` | Stock movement identities, history and derived quantities. |
| `stock-worth.js` | What the pieces on the shelf cost, to the cent. |
| `stock-list.js` | The stock list and the Sales tiles. Draws 60 products, and more while you scroll |
| `stock-rows.js` | One product as a table row and as a tile |
| `stock-monitor.js` | Low-stock and out-of-stock monitor. |
| `stock-transactions.js` | Saves stock changes, movements and sync records in one transaction. |
| `stock-questions.js` | Questions before stock is saved: supplier, changed price, earlier sales. |
| `item-extras.js` | Brand, minimum quantity and expiry date on the item form |
| `stock-levels.js` | Which products are out, low or expired |

### `js/photos/`

| Module | Responsibility |
| --- | --- |
| `photo-store.js` | Compresses, stores and caches item and wishlist photos. |

### `js/wishlist/`

| Module | Responsibility |
| --- | --- |
| `detail.js` | Wishlist detail sheet. |
| `form.js` | The add and edit wishlist form. |
| `page.js` | Wishlist page. |
| `photo-import.js` | Imports items from a photo of a handwritten stock list. |
| `purchase-budget.js` | Purchase budgets and spending. |
| `purchase-list.js` | Items planned within a purchase list. |
| `restock.js` | Turns wishlist and monitored items into stock. |
| `saved-lists-panel.js` | Saved list panel and adding items to lists. |
| `saved-lists-share.js` | Shares and exports saved lists. |
| `saved-lists.js` | Saved lists: create, edit, move items and drag and drop. |
| `selection.js` | Bulk selection and bulk editing. |
| `state.js` | State shared by the wishlist and purchase screens. |
| `suppliers.js` | Suppliers and units for the wishlist. |
| `sync-backfill.js` | Queues older wishlist records for sync. |
| `table.js` | Wishlist table markup. |
| `wish-model.js` | Wishlist status, dates, vendor quotes and footwear sizes. |

### `js/sales/`

| Module | Responsibility |
| --- | --- |
| `backfill.js` | Links older sales to an item saved later with the same code. |
| `cart.js` | Several items sold together with one payment. |
| `history-export.js` | Sales report export. |
| `history-page.js` | Sales history page and filters. |
| `history-range.js` | Date ranges and labels for sales history. |
| `history-state.js` | Sales history position and navigation. |
| `history-table.js` | Sales history table, sorting and totals. |
| `payment-fields.js` | Payment, customer and price checks shared by the sell form and cart. |
| `quick-sell.js` | Quick sale for items not yet in stock. |
| `receipt.js` | Shows, prints and shares a receipt. |
| `sale-detail.js` | Sale detail sheet, editing and deletion. |
| `sale-values.js` | Reads quantity and prices from current and older sale records. |
| `sell-modal.js` | Sale form for a selected item. |
| `sell-page.js` | Sales page tabs, success message and refresh. |
| `sell-search.js` | Item search on the sell page. |
| `transactions.js` | Saves, edits and voids sales together with stock and sync records in one transaction. |
| `sale-amounts.js` | What an edited or refunded sale is worth, and which saved sales cannot be right. Calculations only, shared by the forms and the save step. |
| `approval.js` | Low prices and discount limits, and the manager PIN that allows them. |
| `return-sheet.js` | Returns of one piece, chosen lines or a whole receipt, and starting an exchange. |
| `sales-check.js` | The "Sales to check" page: double refunds, codes and orders used twice, totals below zero, discounts that do not fit. |
| `void-sale.js` | The void-sale flow: permission, confirmation, stock restore and refresh. |
| `scan.js` | Sells a product by its exact code: typed, from a scanner, or with the camera. |
| `cart-lines.js` | Shares a discount over cart lines; moves lines between phones |

### `js/records/`

Everything under **More**. `pages.js` lists every page; the menu, sidebar links, headings and permissions come from that list, so a new page is one line there plus its render function.

| File | Purpose |
|---|---|
| `store.js` | Saves suppliers, purchases, quotations and other records as rows of `app_settings` (`rec:<kind>:<id>`), so they work offline and sync with no new collection |
| `pages.js` | The list of pages, and moving between them |
| `products.js`, `line-editor.js` | Products as document lines, and the editor for those lines |
| `drafts.js` | Keeps an unfinished purchase, quotation or transfer on this phone |
| `masters.js` | Suppliers, brands, stores and expense categories |
| `purchase-model.js`, `purchases.js` | Orders, receiving into stock, paying and returning |
| `supplier-payments.js` | Paying suppliers, advances, and the supplier for stock on credit. |
| `money-check-page.js` | The Money check page and its actions. |
| `quotations.js` | Quotations and held orders |
| `invoices.js` | Sales by receipt, and customer returns |
| `sale-pages.js` | Credit to collect, the history of sale changes, and the staff report with cash counts. |
| `expenses.js`, `transfers.js` | Expense list; stock moved between stores |
| `barcode.js`, `import-products.js` | Code 128 labels; products from a CSV file |
| `people.js`, `settings-pages.js` | Customers and staff; business details and permissions |
| `reports.js` | Reports and the sales calendar |

Rules that keep the numbers right:

- A purchase stores no money totals of its own. Receiving it adds a supplier-credit entry, and every payment or return is a `finances` entry with `purchaseId`. What is owed is worked out from those.
- Receiving uses the same movement and entry IDs on every phone, so two phones receiving one purchase count it once.
- What other stores hold is worked out from transfers. It is added to Stock Cost, because it still belongs to the business.
- Lines name products by `itemFbId` and `sizeFbId`. Local numbers differ between phones.

### `js/customers/`

| Module | Responsibility |
| --- | --- |
| `accounts.js` | Customers and what each owes or has on deposit. |
| `balances.js` | The one calculation of a customer's debt and deposit. |
| `page.js` | Customer list, statements, payments and deposits. |

### `js/day/`

| Module | Responsibility |
| --- | --- |
| `business-day.js` | The active business day: load, open, close and lock. |
| `day-totals.js` | Pure calculations for daily revenue, profit and payment methods. |
| `day-money.js` | One day's money per account, from the books. |
| `day-view.js` | Day banner, live cash-flow figures and transaction list. |
| `past-sessions.js` | Past session list, detail sheet and CSV export. |
| `close-checks.js` | What is unfinished before closing, and the summary to send. |
| `reconciliation.js` | Opening balances, closing count and day reconciliation. |

### `js/finance/`

One list of entries feeds every total. Each entry has two equal sides: what the
shop has (money, stock, customer credit) and where it came from (debt, the
owner's money, profit). `loadBooks()` builds it from sales, money records,
customer payments, stock movements and money counts. Never add up sales or money
records on a page: read the books. Money short or over is not saved; it follows
from the counts, so sales that arrive late correct it. A stock movement carries
the exact value it moved, and a sale the exact cost of its pieces.

| Module | Responsibility |
| --- | --- |
| `ask-money.js` | Questions before money is saved: old dates, closed days, too little in the account. |
| `books.js` | Loads every record into one list of entries. Every page reads its totals from here. |
| `ledger-cards.js` | Ledger summary cards and their breakdowns. |
| `ledger-config.js` | Ledger accounts, entry types and card explanations. |
| `ledger-data.js` | Builds ledger entries from sales, finances and customer payments. |
| `ledger-entries.js` | Saves and reverses ledger entries. |
| `ledger-form.js` | Ledger entry form. |
| `ledger-model.js` | Ledger accounting rules, balances and stock value. |
| `money-check.js` | Finds what does not agree in the books. |
| `money-counts.js` | Which money counts apply to each day. |
| `ledger-page.js` | Business ledger page. |
| `ledger-summary.js` | Ledger filters and summary figures. |
| `post-entry.js` | Builds ledger entries for screens other than the ledger form |

### `js/reports/`

| Module | Responsibility |
| --- | --- |
| `dashboard.js` | Dashboard summaries. |

### `js/search/`

| Module | Responsibility |
| --- | --- |
| `global-search.js` | Dashboard quick search. |

### `js/sync/`

| Module | Responsibility |
| --- | --- |
| `apply-remote.js` | Merges downloaded records into the local database. |
| `cloud-account.js` | Signs this phone in to the shop's Firebase account. |
| `cloud-ids.js` | Makes sure two different records never share one cloud document. |
| `connection.js` | Connects to Firebase and listens for remote changes. |
| `dead-letters.js` | Changes that repeatedly failed to upload. |
| `debug.js` | Sync diagnostics. |
| `deduplicate.js` | Removes duplicate sales and items. |
| `delete-markers.js` | Remembers deleted sales and finance entries. |
| `documents.js` | Compares versions and writes cloud documents. |
| `environment.js` | Firebase configuration and environment selection. |
| `firebase-sdk.js` | Loads the Firebase SDK. Separate, so a CDN failure cannot stop the app. |
| `identity.js` | Stable cloud IDs for every record type. |
| `legacy-sales.js` | Migrates stock movements from older sales. |
| `lock.js` | Stops two tabs from syncing at once. |
| `log.js` | Sync history records. |
| `meta.js` | Sync metadata and download cursors. |
| `notify.js` | Announces local changes and sync status to other tabs. |
| `production-backup.js` | Production JSON backup, validation and restore. |
| `production-tools.js` | A one-time change to all items of the live shop. |
| `progress.js` | Sync progress and recovery of interrupted runs. |
| `pull-index.js` | In-memory index used while applying downloads. |
| `pull.js` | First download, the daily check and manual sync. Continues where an interrupted first download stopped. |
| `live.js` | Live updates: delivers changes, moves the cursors, reconnects with growing waits. |
| `usage.js` | Counts cloud reads and writes, and pauses when the daily limit is used up. Imports nothing. |
| `phones.js` | Each phone's own line in the list of phones, written at most hourly. |
| `push.js` | Uploads queued changes. |
| `queue.js` | Queues local changes for upload. |
| `record-sync.js` | Queues individual records and cleans data for Firestore. |
| `recovery.js` | Restores local data from the cloud and rebuilds the queue. |
| `refresh-views.js` | Refreshes screens after remote changes. |
| `scheduler.js` | Uploads pending local changes after a short delay. |
| `state.js` | Shared sync state, limits and the network error check. |
| `status.js` | Connection status shown in the app. |
| `triggers.js` | Manual, online and visibility sync triggers. |

### `js/settings/`

| Module | Responsibility |
| --- | --- |
| `data-reset.js` | Clears or rebuilds local and cloud data. |
| `motivation.js` | Motivation messages. |
| `shared-settings.js` | Shares categories, units, suppliers, lists, PINs and item photos between phones. |
| `plugin-manager.js` | Installs, loads and removes bundled plugins. |
| `staff.js` | Staff PINs and the cloud account. |
| `stock-tools.js` | Stock check and repair, and archived items. |
| `sync-history.js` | Sync history table. |
| `sync-status.js` | Global sync status bar and the state passed to the Sync UI plugin. |
| `sync-overview.js` | The Sync page: status, failures, phones, cloud use, and the warning after a day without syncing. |
| `tabs.js` | Settings tabs. |
| `units.js` | Units of measurement. |
| `safety-check.js` | What still leaves money or records unprotected, with a button to fix each point. |
| `business.js` | Shop name, contacts, payment numbers, currency and tax |

### `js/pwa/`

| Module | Responsibility |
| --- | --- |
| `install.js` | Add-to-home-screen banner. |
| `service-worker.js` | Service worker registration and background sync messages. |
| `updates.js` | Detects and applies new app versions. |

### `js/dev/`

| Module | Responsibility |
| --- | --- |
| `seed-data.js` | Sample records for Development and Staging. |
| `seed.js` | Loads sample data into the Development and Staging databases. |

Outside `js/`: `styles/` holds the design system (see DESIGN.md section 3), `Inventory/` and `Sales/` hold HTML fragments and styles, `Sync_UI_plugin/` is the optional sync panel, `sw.js` is the service worker, and `staging/manifest.json` is the only Staging-specific file.

## Main user workflows

### Inventory and stock

- An item is created or edited through the inventory form. The save path validates fields and uses the shared IndexedDB helpers.
- **Stock has one source.** Each item or size has a counted starting point, `stockBase { qty, at }`. Its stock is that count plus every `stock_moves` record after it (`stockFromMoves()` in `stock-ledger.js`). `qty` is a copy for display and is always recalculated; never write it directly.
- A sale saves the item's new quantity with `t.keepQty()`, on this phone only. Uploading the whole item for it would undo a price changed on another phone.
- Counting stock sets a new `stockBase`. Everything else (restock, sale, void, refund, correction) appends a movement, so changes made on two phones add up.
- If separate devices sell the same stock while offline, the synced ledger can go negative. The stock-control monitor flags negative quantities as stock conflicts; count the physical stock to reconcile them.
- Footwear keeps stock and prices per size in `shoe_sizes`. The parent item holds the product details and the total.
- Restocking averages the cost with the stock already there.
- Save anything that touches several records through `commit()` in `js/db/commit.js`. Inside it, await only the helpers it passes in; awaiting anything else ends the transaction.
- Items are archived, not deleted, when they have history. Settings > Stock lists them.
- Footwear batch saves and restocks atomically persist the parent item, per-size rows, stock movements, and sync outbox entries; finance and photo updates run after the stock commit.
- The stock list groups footwear and variants and supports product search, detail views, and stock-control/low-stock workflows.
- `isRecord` items are catalogued for recording sales but do not deduct stock.

### Sales and history

1. The Sell page searches the shared stock list and opens a sale form, quick-sale form, or footwear-size sale form.
2. Sale confirmation requires an open business day, validates quantity/prices/stock, calculates revenue and profit, and records the transaction timestamp (`date`) and business date.
3. `saveCheckout()` saves every cart line, its stock movements, payments and sync entries in one transaction. Record-only items skip stock.
4. Sales history reads local records and supports date-period/custom-range filters, payment filters, sorting, daily views, sale details, editing, voiding/deletion, and report export.

The sale `date` is the transaction timestamp; `businessDate` is the trading-day grouping date. Different transaction timestamps represent distinct sales, even if their product, quantity, and price match.

### Wishlist and purchasing

- The wishlist stores prospective stock and supports saved lists, grouping, bulk editing, supplier/unit details, photos, and purchase planning.
- Stock monitoring identifies items needing attention and can start a restock workflow.
- Photo import extracts candidate item rows for review before the user commits them to inventory; imported candidates are not automatically accepted as stock records.
- Wishlist list membership is also kept in local storage, while the wishlist records themselves use the database/sync helpers.

### Customers

A credit sale needs a customer. What a customer owes is calculated from their credit sales, refunds and payments, never stored. Deposits are held per customer and can pay for a sale.

### Business day, dashboard, and finances

- Business-day records use the states `OPEN`, `CLOSED`, and `LOCKED`. A sale made on a past date is not possible; a refund counts on the day it is given. The current day opens automatically and records its opening stock value once. Opening creates or reopens the current day; closing summarizes sales and reconciliation values; locking archives the day against further edits.
- The dashboard and day views derive sales, profit, stock, and business-day summaries from local records.
- Finance records represent money flows such as investments, expenses, withdrawals, and reconciliation-related entries. Finance tools provide entry, review, cleanup, and reporting.
- The Business Ledger combines POS sales, customer credit payments, inventory restocks, and audited manual ledger entries from the existing `finances` store. It separates cash by account from tracked stock at cost and tracks deposits, vouchers, supplier advances/payables, receivables, loans, taxes, and equipment balances.
- Ledger summary cards exclude opening balance from operating Money In/Out but include it in Available Funds, show key receivable/payable balances, and calculate net business position as recorded assets less recorded liabilities; this position is not profit. Each card's information button opens its calculation and meaning.
- Business Fund Pool is a derived total of Cash, M-Pesa, Till, and Bank, not an extra account. Available Funds still excludes Bank. Every outgoing payment draws from Bank → M-Pesa → Till → Cash in that order, regardless of the account selected on the form. The ledger records the amount taken from each account; if the full pool is short, the selected account is charged for the confirmed shortfall. Account transfers remain limited to their selected source. Outflows recheck balances and refresh allocations inside the same IndexedDB transaction as the write, so concurrent tabs cannot spend a stale balance; a newly larger shortfall must be confirmed again.
- POS sales can use cash, M-Pesa, Till, credit, customer deposits, or vouchers. Deposit and voucher tenders reduce their recorded liability; manually applying one to a sale already recorded as credit also reduces receivables.
- Deposits belong to a customer. Voucher balances are pooled; notes identify them.
- Record Only sales add the received revenue without changing stock value. Tracked stock adjustments (owner contributions/draws, shop use, donations, write-offs, supplier-credit receipts, and count differences) also append a `stock_moves` record; correcting a manual ledger entry creates a reversal instead of deleting its audit history.
- Cash received for customer deposits/vouchers is a liability until applied or redeemed. Supplier advances and credit purchases remain separate from cash purchases. Equipment purchases/contributions are assets; depreciation is a non-cash expense. Location transfers are recorded as notes because stock quantities are not currently tracked by location.

## Data storage

### IndexedDB

The database is opened at schema version `20` in `js/db/schema.js`. Production uses `InventoryApp`; development uses `InventoryApp_dev`. They are separate browser databases.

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
| `app_settings` | Settings shared between phones: categories, units, suppliers, lists, PINs, item photos. |
| `sync_queue` | Durable, retryable outbox for cloud writes and tombstones. |
| `sync_meta` | Sync clock, lease, and pull-cursor metadata. |
| `sync_dead_letters` | Failed sync entries retained for diagnosis/recovery. |
| `sync_audit` | Local sync audit records. |
| `sync_sessions` | Bounded local run history, including stable run IDs and bounded stage attempts. |
| `sync_events` | Bounded local, redacted activity log with run and stage correlation IDs. |

Use the `dbAll`, `dbGet`, `dbAdd`, `dbPut`, and `dbDelete` helpers for ordinary local CRUD. Syncable writes generally update the record, Lamport/HLC metadata, and outbox together. Use `commit()` when several records must change together.

### Firestore

The configured project is `mandela-generals`. Production uses the unprefixed collections for syncable stores. Development is deliberately local-only in the current startup path; although a development collection prefix exists in configuration, `initFirebase()` returns before connecting in development.

Syncable data includes items, sales, footwear sizes, stock moves, finances, business days, wishlist entries, purchase budgets, customers, customer transactions and shared settings (`app_settings`), which carry categories and item photos. The `types` and `photos` stores are this phone's copy. Firestore document IDs are based on each record's `fbId`. The numeric `id` differs on every phone, so a record that points to another one must also store that record's `fbId`, or be mapped in `_normalizeRemoteForeignKeys()`.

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
- The app has no authenticated remote device registry, periodic cross-device reconciliation, tombstone acknowledgement/garbage collection, or Firebase Storage attachment sync.
- The management page currently reports this browser only. Failed changes can be inspected and retried one by one. Remote-device views are not implemented.

### Security

Roles, PINs and the login lockout run in the browser. They stop ordinary misuse, not someone with technical skill. The cloud data is protected only once `firestore.rules` is published; [SECURITY_SETUP.md](SECURITY_SETUP.md) has the steps. The service worker reads the sign-in token from `sync_meta` for background uploads.

## Offline and update behavior

- The service worker serves application files from the cache of its own release, so modules from two releases never mix. A new release is installed in the background and used after the user accepts the update.
- Firebase SDK scripts use a separate cache-first cache. Firestore and other live Google APIs pass through without being cached.
- Where the browser supports one-off Background Sync, the service worker drains the durable upload queue directly to Firestore, including when no app page is open. Browsers may defer or skip background work; foreground sync remains the fallback, and downloads/realtime updates happen when the app is open.
- `node scripts/release.mjs <version>` updates `APP_VERSION`, `version.json`, the cache name, and the offline file list together, then runs the tests and undoes the change if one fails. Run it for every release; without a new cache name, installed devices keep the old version.

## Maintenance notes

- There is no bundler or build step; the browser runs the checked-in HTML, CSS, and JavaScript directly.
- A schema change requires incrementing `DB_VER` and adding an IndexedDB upgrade/migration path in `initDB()`.
- Changes to a public handler must preserve its `window` export if an action in the HTML calls it.
- After adding, moving, or removing a file, run `node scripts/release.mjs` and `npm test`.
- Validate sale, stock, outbox, and timestamp behavior together when changing a sale flow; these records are coupled by business rules and sync identity.
