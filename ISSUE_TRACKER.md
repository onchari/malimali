# Issue Tracker

Static code-review findings for the current Dashboard, Inventory, Sales,
Operations, Settings, and shared application services, reviewed on 2026-12-17.
This tracker lists unresolved findings and improvements only; completed entries
have been removed. Some findings still require runtime or configuration verification.

## Sales bugs and risks

Order is a suggested sequence within each table (lower numbers first), not a
release commitment; dependencies take precedence across the two tables.
Dependencies are prerequisite tracker items; `—` means none identified.

| ID | Priority | Order | Depends on | Status | Finding | Areas |
|---|---|---:|---|---|---|---|
| SALES-004 | Medium | 1 | — | Open | Regular and off-stock sales hardcode payment method to cash; the payment selector is not wired into these flows. Confirm whether sales should remain cash-only; if so, remove or clearly label unused payment controls. | `Sales/sales.js` `selectPayment`, `confirmSaleUnlocked`, `confirmOffStockSale`; `Sales/sales.html` |

## Other module issues and risks

Order is a suggested implementation sequence; dependencies take precedence.
Risks that depend on intended behavior or external configuration are labeled.

| ID | Module | Priority | Order | Depends on | Status | Finding | Areas |
|---|---|---|---:|---|---|---|---|
| OPS-001 | Operations | High | 1 | OPS-I001 | Open | Business-day reconciliation details are stored locally and copied to the business-day record asynchronously. Other devices or cleared browser storage may not recover entered details; migration and save completion need verification. | `app.js` `_saveDayRecon`, close-day flow, business-day sync |
| AUTH-001 | Settings / Auth | High (verify) | 2 | CORE-I001 | Open | PINs and role checks are client-side; session restoration trusts a locally stored username and UI navigation restrictions do not enforce authorization. Verify Firestore rules and hosting/data access before relying on roles to protect business data; cloud exposure is unverified. | `app.js` `USERS`, `checkSession`, auth/role checks; Firestore rules |
| AUTH-002 | Settings / Auth | Medium (verify) | 3 | CORE-I001 | Open | The production page displayed dashboard sales totals, stock alerts, and wishlist counts while the sign-in screen was visible. This may be stale/local browser data rather than public cloud access, but business summaries remain visible after logout or before authentication on that browser. Confirm intended behavior and clear or gate sensitive cached UI when signed out. | `app.js` dashboard rendering, sign-in/session initialization, logout |
| CORE-002 | Settings / PWA Sync | Medium (verify) | 4 | PWA-I001 | Implemented | The service worker now drains the durable upload queue directly when Background Sync is available, while retaining changes on failure. Browser scheduling remains best-effort; pulls and realtime updates require the app to be open. | `sw.js` `sync` handler; `app.js` queue registration |
| OPS-002 | Operations / Diagnostics | Medium (verify) | 6 | OPS-I002 | Open | The standalone ledger reconciliation may double-count footwear opening stock: migration can create a parent-item opening movement as well as per-size movements, while the diagnostic sums all movements by item and compares them with size totals. This can report false positive variance. Also confirm behavior for ordinary stock histories before treating the output as drift. | `app.js` `runStockLedgerMigrationCutover`; `reconcile.js` `computeDrift` |
| INV-003 | Inventory | Medium (verify) | 7 | — | Partially addressed | The active stock list and current Business Ledger stock valuation now use ledger-backed quantity snapshots, falling back to stored quantity only when no movement history exists. Remaining legacy quantity reads and delete/void/concurrency paths still need broad regression coverage; no user-facing mismatch has been reproduced. | `app.js` `buildStockQuantitySnapshot`, `renderList`, `businessLedgerStockValue`; legacy `Inventory/inventory-items.js` render/read paths |

## Sync bugs and risks

Static review of the sync engine, host IndexedDB/outbox integration, service
worker, and reset/restore flows. Production and Staging engine copies are kept
in parity. Focused incremental-sync and background-sync tests cover routine
delta pulls, ordering, paging, and retries; they do not cover the guarantees
below.

Order is a suggested sequence; dependencies take precedence. Findings are
static unless explicitly noted.

| ID | Priority | Order | Depends on | Status | Finding | Areas |
|---|---|---:|---|---|---|---|
| SYNC-001 | High | 1 | — | Open | New foreground/background writes use Firestore server-assigned `_serverSyncAt` cursors. Upgrade clients perform a one-time baseline pull; older clients can still write records without the field, so enforce a minimum client version or server-side timestamping before claiming complete compatibility. | `plugins/sync-core/src/sync-engine.js`; `sw.js` background writes; Firebase rules/configuration |
| SYNC-002 | High | 2 | — | Open | Concurrent writes use HLC/version comparison, but conflicts are not recorded in a review queue; `business_days` conflicts are not flagged for the user. | `plugins/sync-core/src/sync-engine.js` `_applyRemoteRecord`, business-day merge |
| SYNC-003 | High | 3 | — | Open | Pulled records are applied one at a time, not as an all-or-nothing IndexedDB batch. Resume checkpoints make retries idempotent, but a failed pull can leave a partially applied batch visible. | `plugins/sync-core/src/sync-engine.js` `pullFromFirebase`, host IndexedDB adapters |
| SYNC-004 | Medium | 4 | — | Open | There is no cloud-enforced app/data version compatibility gate. A stale client can write legacy records that timestamp-filtered sync cannot discover. | `app.js` `APP_VERSION`; Firebase metadata/rules |
| SYNC-005 | Medium | 5 | — | Open | No per-device acknowledgement registry or cloud checksum/count reconciliation exists. Tombstones are retained without a safe all-devices-synced purge protocol. | `sync_meta`, Firestore sync metadata, tombstone handling |

## Improvements

| ID | Priority | Order | Depends on | Status | Improvement |
|---|---|---:|---|---|---|
| SALES-I003 | Medium | 1 | — | Open | Wire payment-method selection into both normal and off-stock sale entry, or remove the unused selector and clearly make the workflows cash-only. |
| SALES-I007 | Medium | 2 | — | Open | Run the added manual regression cases for repeated sale edits, void failures/retries, offline edits of unlinked sales, legacy price fields, zero/missing quantities, and date/timezone boundaries; add automated coverage where practical. Manual cases have been added but not executed. |
| SALES-I008 | Low | 3 | — | Open | Remove or reconcile obsolete helpers and entry points once all callers have been confirmed. |
| SALES-I011 | Low | 4 | — | Open | Benchmark history and report export with realistic sales volumes; add date-indexed queries or pagination if loading all records causes slow filters or exports. |
| SALES-I012 | Low | 5 | — | Open | Measure Sell search with a large catalogue and stock-movement ledger; avoid repeatedly loading/scanning the full ledger for each item or size if profiling confirms this bottleneck. |

### Cross-module improvements

| ID | Priority | Order | Depends on | Status | Improvement |
|---|---|---:|---|---|---|
| CORE-I001 | High | 1 | — | Open | Define the intended authentication and authorization boundary; enforce roles through trusted Firebase security rules or another server-side mechanism rather than client-side UI checks alone. |
| OPS-I001 | High | 2 | — | Open | Store business-day reconciliation inputs/results in the canonical synced business-day record and migrate device-local reconciliation data safely. |
| PWA-I001 | Medium | 3 | CORE-I001 | Open | Specify and test offline queue behavior when no page is open; if background upload is required, implement it with an appropriate supported/authenticated design, otherwise communicate that uploads resume when the app is opened. |
| INV-I003 | Medium | 4 | — | Open | Standardize Inventory quantity reads on one ledger-aware available-stock helper for items and footwear sizes; add migration/restock regression checks. |
| OPS-I002 | Medium | 5 | — | Open | Redesign the stock-drift diagnostic around a valid expected-stock equation that includes opening counts and all stock-changing events, and reconcile shoe-size movements without counting parent and size opening balances twice. Rename or remove the diagnostic if required inputs are unavailable. |
