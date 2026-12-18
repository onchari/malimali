# Sync Core Plugin

The Sync Core Plugin contains the app's always-on Firebase sync engine. It is
loaded as a classic script before `app.js` in both Production and Staging. It
must remain available regardless of whether the optional sync UI plugin is
enabled.

## Responsibilities

- Firebase initialization, environment-aware collection names, and realtime
  listeners.
- Durable outbox processing, leases, retries, dead-letter handling, push/pull,
  recovery, and sync status.
- Cloud restore, duplicate reconciliation, and sync administration actions
  currently grouped with the engine.

## How a sync works

**Pull (cloud → device).** Collections are pulled in reference order:
items, shoe_sizes, customers, sales, stock_moves, customer_txns, finances,
business_days, purchase_budgets, wishlist, duplicate_reviews,
duplicate_review_events. Each collection keeps two cursors in `sync_meta`:

| Cursor | Field | Purpose |
|---|---|---|
| `cursor2:<env>:<store>:server` | `_serverSyncAt` (Firestore server time) | Main cursor. Server time can't be skewed by a device clock. |
| `cursor2:<env>:<store>:client` | `_syncUpdatedAt` (device time) | Safety net, re-read with a 10-minute overlap. It catches records written without `_serverSyncAt` (older app versions, background uploads) for as long as those still exist. |

The safety net remains enabled until every active device and service-worker
upload is confirmed to write `_serverSyncAt`. Do not switch it off while an
older app tab may still be writing client-time-only records.

Before a collection's first full read, the engine notes the newest server time
already in it and starts its cursor there. A write that lands during the read
is fetched by the next pull.

Changes are read in pages of 500. The cursor is saved after every page, so an
interrupted pull resumes where it stopped. A collection with no cursor yet is
read in full once (first sync, or a restore). After that, only changed records
are read: on the production data, an idle pull reads about 30 documents instead of 6,013.

**Push (device → cloud).** Local writes are queued in `sync_queue` at the
point of change. Uploads go in transactions of up to 25 documents. Each
document is written only if it is newer than the cloud copy; otherwise the
cloud copy is applied locally. Every upload stamps `_serverSyncAt` with
`serverTimestamp()`. A record the server rejects is retried on its own backoff
and doesn't hold up the rest of the queue. A network failure stops the run
without using up every record's attempts. If nothing in a run gets through and
every failure is a rejection (`permission-denied` / `unauthenticated`), for
example security rules that don't allow a field, the problem is treated as
cloud-wide: changes stay queued, no attempts are used up, and the status says
to check the rules. A single record that keeps failing is still archived to
`sync_dead_letters` after 8 attempts. `window._retryDeadLetters()` puts
archived changes back in the queue.

**Realtime.** Each collection has a listener for documents with
`_serverSyncAt` after the saved cursor. One elected tab owns listeners and the
fallback poll; other tabs share local IndexedDB changes and refresh their views
through cross-tab messages. The fallback poll runs every 15 minutes, and the
leader heartbeat drains queued writes every 60 s. Reconnects and returning to
the app catch anything a listener misses. A quota error pauses listener/poll
traffic and background uploads, then retries with a shared IndexedDB,
jittered 5-minute-to-1-hour backoff; pending writes remain in the durable
outbox. Connection setup and the first sync are separate steps, so a sync
error no longer marks Firebase as disconnected.

**Conflicts.** Versions are compared by HLC (`_hlc`). Records written before
HLCs existed fall back to their update time (`_syncUpdatedAt`). The small
`_syncVersion` counter is no longer used as a time, which used to make every
legacy record lose to every HLC record.

**Deletes** are tombstones (`_syncDeleted: true`) holding only sync fields.
Tombstones are matched by document ID only: sale tombstones carry no date, and
the old date check meant deleted sales were never removed on other devices.

## Relationship IDs

IndexedDB auto-increment IDs are local to each device and must not be used as
cross-device foreign keys. Outbound sales, shoe sizes, stock moves, and stocked
wishlist/purchase-history references carry stable item document IDs
(`itemFbId`, or `stockedItemFbId` for wishlist records); stock moves also carry
`sizeFbId`. Pulls translate those stable IDs back to the receiving device's
local IDs.

A reference that can't be resolved **never stops a pull**:

- If the device already links the record to an item, that link is kept.
- Otherwise the record is saved with the field set to `null`, and the original
  value is kept in `_unresolvedRefs`. That value is restored when the record
  is uploaded, so nothing is lost in the cloud. These records are linked
  automatically once the missing item or shoe size arrives.
- `window._readUnresolvedReferences()` lists them.

**One-time backfill.** On connect, `_backfillStableForeignIds()` adds
`itemFbId` / `sizeFbId` / `stockedItemFbId` to records **this device created**,
using its own local IDs, and uploads them. A record is only linked when the
local item's code and name agree with the record. It runs once per environment
(flag `migration:stable-refs:v1:<env>` in `sync_meta`). Records from devices no
longer in use stay unlinked; their sale amounts are unaffected.

## Item IDs

An item's cloud ID is assigned once and **never renamed**.
`normalizeSyncIds()` only fills in missing IDs, and new IDs are checked for
collisions: items without a code used to all become `itm_x_std` and overwrite
each other. Inventory now surfaces matching item identities in a Duplicate
review page instead of merging them silently during sync. For eligible
standard items, the user selects the surviving record; related syncable
references are reassigned and the duplicate cloud identity is tombstoned.
Footwear merges are disabled until size-level stock references can be
reconciled safely. Review decisions and edit tasks are stored in the
`duplicate_reviews` collection. Every decision is also written as its own
`duplicate_review_events` document so concurrent device updates don't overwrite
the audit history.

## Restore, deploy and clone

JSON restore, staging → production deploy, and production → staging clone no
longer hard-delete documents. Documents missing from the source become
tombstones, and every written document is stamped as the newest version (new
HLC, `_syncUpdatedAt`, `_serverSyncAt`). Every device therefore picks up the
restore through its normal incremental pull, and a device's older local edits
can't overwrite it. Restored documents are no longer byte-for-byte copies of
the backup; only their sync fields differ.

## Host requirements

The host keeps IndexedDB schema management and the transaction-level local
write adapters. Business writes and their outbox records must remain atomic in
the same IndexedDB transaction. The engine uses the host's DB helpers
(`dbAll`, `dbGet`, `dbPut`, `dbAdd`, `dbDelete`), `_prepareSyncRecord`,
`_queueRecord`, `_hlcCompare`, `_observeHlc`, `_syncClient`, `_syncUuid`,
`scheduleSync` and UI helpers.

**`window._fbImports` must include `serverTimestamp` and `Timestamp`**, in
addition to the functions already used. Without them the engine falls back to
device-time cursors only (the old behaviour, still without the full-pull loop).

**Service-worker background upload:** writes made there must set the same
server-time field, or they're only picked up by the 10-minute device-time
safety net. In a REST `commit`, add to each write:

```json
"updateTransforms": [{ "fieldPath": "_serverSyncAt", "setToServerValue": "REQUEST_TIME" }]
```

## Loading and compatibility

`src/sync-engine.js` is a dependency-free browser classic script. Load it after
the feature scripts but before `app.js`. The existing global functions and
state variables are preserved. New globals: `_readUnresolvedReferences`,
`_backfillStableForeignIds`, `_retryDeadLetters`.

`plugins/sync-ui` remains a separate optional presentation layer. Do not make
the core engine conditional on the UI plugin's enabled state.

Production and Staging must use matching engine files. The service worker
pre-caches both the versioned and unversioned engine URLs; bump its cache
version whenever the app is deployed.

Settings → Sync Logs lists the latest 500 local pull and push attempts,
including the device, environment, timestamps, per-collection record counts,
result, and error. The log stays on that device in IndexedDB and is not
uploaded to Firestore.

**First start after this update:** each device reads every collection once,
because the new cursors don't exist yet. After that, pulls are incremental.
Update all devices together. Until a device is updated, its writes have no
`_serverSyncAt` and are only picked up by the 10-minute safety net.

## Tests

`test/` runs the real engine in Node (fake IndexedDB, in-memory Firestore)
against a production backup, with three simulated devices:

```
cd test && npm install && node run.js ../sync-engine.js <backup.json>
BASELINE=1 node run.js <old-engine.js> <backup.json>   # the same data on another engine
```
